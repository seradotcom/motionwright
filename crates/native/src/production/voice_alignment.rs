//! Backend-only voice alignment qualification and one-shot atomic application.
#[cfg(all(test, unix))]
mod caller_tests;
mod evidence;
#[cfg(all(test, unix))]
mod test_fixture;
#[cfg(test)]
mod tests;

use super::{
    AuthenticatedSdkResult, BrokerResult, ProductionCoordinator, ReceiptDispatchContext,
    bound_request_digest,
    provider_binding::{
        BoundMediaContext, VOICE_RECEIPT_CONTEXT as RECEIPT_CONTEXT, qualify_retained_voice_result,
    },
    request_digest, storage_error,
};
use motionwright_domain::{
    AlignmentEvidence, Change, MAX_RETAINED_VOICE_ALIGNMENT_RESULTS, Project, RationalTime,
    RevisionStamp, TranscriptSegment, VoiceAlignmentApplication, VoiceAlignmentReceiptRef,
    VoiceAlignmentScriptRef,
};
use motionwright_storage::{
    APPLY_REQUEST_ENCODING_V1, ApplyReceiptObservation, ProductionReceipt,
    voice_alignment_receipt_sha256_v1,
};
use semwright_native_sdk::{
    Error, ErrorCode, Result as NativeResult, Value, json, types::SourceKind,
};
use semwright_platform_api::filesystem::{ScopedFilesystem, ScopedRoot};
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};
use uuid::Uuid;

pub(super) const COMMAND: &str = "driver.audio-analysis.voice.align";
pub(super) const PROVIDER: &str = "driver:audio-analysis";
const TOOL: &str = "audio-alignment-launcher";
const ENGINE: &str = "WAV2VEC2_ASR_BASE_960H/torchaudio-2.8.0+cpu/acc007-en-ctc-1";

/// User intent, never execution evidence or permission to install Measured data.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VoiceAlignmentIntent {
    pub request_id: Uuid,
    pub voice_track_id: Uuid,
    pub transcript_version: u64,
    pub transcript_text: String,
}

impl VoiceAlignmentIntent {
    /// Derive the exact script and selected voice for a bounded alignment attempt.
    /// Runtime admission and verification of the original PCM are separate.
    pub fn from_saved_project(project: &Project, request_id: Uuid) -> NativeResult<Self> {
        checked(
            !request_id.is_nil(),
            "Voice alignment requires an exact request ID",
        )?;
        let script = project
            .narrative
            .editing
            .as_ref()
            .and_then(|editing| editing.script.as_ref())
            .ok_or_else(|| rejected("Approve the saved editorial script before measuring voice"))?;
        project
            .approved_voice_alignment_script(script.version, &script.text)
            .map_err(|_| rejected("Approve the saved editorial script before measuring voice"))?;
        checked(
            (1..=motionwright_domain::MAX_VOICE_ALIGNMENT_TRANSCRIPT_VERSION)
                .contains(&script.version)
                && evidence::transcript_is_supported(&script.text),
            "This alignment profile requires a short English script using its supported word format",
        )?;
        let track = project
            .audio
            .voice_tracks
            .iter()
            .find(|track| Some(track.id) == project.audio.active_voice_track_id)
            .ok_or_else(|| rejected("Select the original voice take to measure"))?;
        checked(
            track.sample_rate_hz == 16_000
                && track.channels == 1
                && track.measured_duration >= rational(1, 40)?
                && track.measured_duration <= rational(8, 1)?,
            "This alignment profile requires a 16 kHz mono original between 25 ms and 8 seconds",
        )?;
        checked(
            project.audio.voice_alignment_results.len() < MAX_RETAINED_VOICE_ALIGNMENT_RESULTS,
            "This audio state has reached its retained alignment result limit",
        )?;
        checked(
            !project.locks.iter().any(|lock| {
                lock.resource == project.resource_key()
                    && matches!(
                        lock.kind,
                        motionwright_domain::LockKind::Content
                            | motionwright_domain::LockKind::Timing
                    )
            }),
            "Release the project content or timing lock before measuring voice",
        )?;
        Ok(Self {
            request_id,
            voice_track_id: track.id,
            transcript_version: script.version,
            transcript_text: script.text.clone(),
        })
    }
}

/// A qualified result backed by the original local receipt. Caller JSON cannot mint it.
pub struct QualifiedVoiceAlignment {
    project_id: Uuid,
    expected: RevisionStamp,
    apply_request_id: String,
    change: Change,
    apply_attempted: bool,
    cancelled: bool,
    runtime_job_id: String,
    candidate_sha256: String,
    execution_sha256: String,
    runtime_stdout_sha256: String,
    runtime_stdout_bytes: usize,
    admission_binding_sha256: Option<String>,
}

impl QualifiedVoiceAlignment {
    /// Returns the identity of the completed receipt this result would adopt.
    pub fn receipt_ref(&self) -> Option<&VoiceAlignmentReceiptRef> {
        match &self.change {
            Change::ApplyVoiceAlignment { application } => Some(&application.receipt),
            _ => None,
        }
    }

    pub fn original_revision(&self) -> Option<u64> {
        match &self.change {
            Change::ApplyVoiceAlignment { application } => application.original_revision,
            _ => None,
        }
    }
}

/// The owner-configured writer for the same input root the Broker admits read-only.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VoiceAlignmentWorkspace {
    pub input_root: PathBuf,
    pub source_commit: String,
}

/// A fresh owner connection observation, backed by the original Host registration.
pub struct AdmittedVoiceAlignment(ObservedAlignmentAdmission);

impl AdmittedVoiceAlignment {
    pub fn identity(&self) -> &str {
        &self.0.admission_binding_sha256
    }
}

struct ObservedAlignmentAdmission {
    binding: Option<BoundMediaContext>,
    connection_identity: String,
    provider_generation: u64,
    catalog_revision: u64,
    descriptor_sha256: String,
    provider_version: String,
    capability_version: String,
    source_commit: String,
    admission_binding_sha256: String,
    native_input: AlignmentInput,
}

// The mounted path only joins a separate owner-authorized write capability to the
// provider input. A broker path or instance identifier alone cannot create a writer.
struct AlignmentInput {
    mount_path: PathBuf,
    owner: Box<dyn ScopedRoot>,
}

impl AlignmentInput {
    fn observe_mount(&self) -> NativeResult<Box<dyn ScopedRoot>> {
        semwright_platform_services::filesystem().open_root_with_identity(
            &self.mount_path,
            true,
            false,
            &self.owner.root_instance_identity()?,
        )
    }
}

pub(super) struct VoiceAlignmentStaging<'a> {
    input: &'a AlignmentInput,
    file_name: &'a str,
    wav: &'a [u8],
    cancelled: &'a AtomicBool,
}

impl VoiceAlignmentStaging<'_> {
    pub(super) fn stage_after_admission(&self) -> NativeResult<()> {
        checked(
            !self.cancelled.load(Ordering::SeqCst),
            "Voice alignment was cancelled before staging",
        )?;
        stage_source(self.input, self.file_name, self.wav)?;
        checked(
            !self.cancelled.load(Ordering::SeqCst),
            "Voice alignment was cancelled before dispatch",
        )
    }
}

struct PreparedAlignment {
    project_id: Uuid,
    expected: RevisionStamp,
    intent: VoiceAlignmentIntent,
    approved_script: VoiceAlignmentScriptRef,
    asset_id: Uuid,
    request: Value,
    args: Value,
    source: evidence::SourceEvidence,
}

fn rejected(message: &str) -> Error {
    Error::new(ErrorCode::Conflict, message)
}

fn checked(condition: bool, message: &str) -> NativeResult<()> {
    if condition {
        Ok(())
    } else {
        Err(rejected(message))
    }
}

fn closed(value: &Value, keys: &[&str]) -> NativeResult<()> {
    let object = value
        .as_object()
        .ok_or_else(|| rejected("Expected closed alignment object"))?;
    checked(
        object.len() == keys.len() && keys.iter().all(|key| object.contains_key(*key)),
        "Unexpected or missing alignment field",
    )
}

fn token(value: &Value) -> NativeResult<&str> {
    let value = value
        .as_str()
        .ok_or_else(|| rejected("Expected native identifier"))?;
    checked(
        !value.is_empty() && value.len() <= 256 && !value.chars().any(char::is_control),
        "Native identifier is invalid",
    )?;
    Ok(value)
}

fn rational(numerator: u64, denominator: u64) -> NativeResult<RationalTime> {
    let numerator = i64::try_from(numerator)
        .map_err(|_| rejected("Reconstructed rational numerator exceeds the domain range"))?;
    let denominator = i64::try_from(denominator)
        .map_err(|_| rejected("Reconstructed rational denominator exceeds the domain range"))?;
    // Reconstructed integer frame/sample counts use the domain constructor.
    // The public string wire format is not an evidence ingress here.
    RationalTime::new(numerator, denominator)
        .map_err(|_| rejected("Reconstructed rational time is invalid"))
}

fn current_project(project: &Project, expected: &RevisionStamp) -> NativeResult<()> {
    checked(
        expected.resource == project.resource_key()
            && expected.generation == project.generation
            && expected.revision == project.revision,
        "Voice alignment source revision changed",
    )
}

impl ProductionCoordinator {
    /// Observe the current Host registration without staging audio or starting a job.
    pub async fn admit_voice_alignment(&self) -> NativeResult<AdmittedVoiceAlignment> {
        let connection = self.client.connection();
        let workspace = connection.voice_alignment.as_ref().ok_or_else(|| {
            Error::new(
                ErrorCode::Unsupported,
                "The owner has not configured the native voice alignment workspace",
            )
        })?;
        checked(
            workspace.input_root.is_absolute() && evidence::is_hex(&workspace.source_commit, 40),
            "The owner voice alignment workspace is invalid",
        )?;
        let owner = semwright_platform_services::filesystem().open_root(
            &workspace.input_root,
            true,
            true,
        )?;
        let owner_instance = owner.root_instance_identity()?;
        let binding = self
            .client
            .bind_voice_alignment(&workspace.input_root)
            .await?;
        let (registration, generation, provider_connection) = binding.voice_registration()?;
        let connection_identity = connection.identity()?;
        let native_input = AlignmentInput {
            mount_path: workspace.input_root.clone(),
            owner,
        };
        native_input.observe_mount()?;
        let identity = json!({
            "schema":"motionwright.voice-alignment-admission/1",
            "connection_identity":connection_identity,"provider_connection":provider_connection,
            "provider_generation":generation,"registration":registration,
            "input_instance":owner_instance,"source_commit":workspace.source_commit
        });
        let admission = ObservedAlignmentAdmission {
            connection_identity,
            provider_generation: generation,
            catalog_revision: registration.catalog_revision,
            descriptor_sha256: registration.descriptor_sha256.clone(),
            provider_version: registration.provider_version.clone(),
            capability_version: registration.capability_version.clone(),
            source_commit: workspace.source_commit.clone(),
            admission_binding_sha256: evidence::digest(
                &serde_json::to_vec(&identity)
                    .map_err(|_| rejected("Voice alignment admission could not be encoded"))?,
            ),
            native_input,
            binding: Some(binding),
        };
        admission.check_connection(self)?;
        Ok(AdmittedVoiceAlignment(admission))
    }

    /// Verify the saved WAV and script before offering runtime measurement.
    /// This reads the original CAS bytes without staging or contacting the Broker.
    pub fn verify_voice_alignment_source(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        intent: VoiceAlignmentIntent,
    ) -> NativeResult<()> {
        let workspace = self
            .client
            .connection()
            .voice_alignment
            .as_ref()
            .ok_or_else(|| rejected("The owner voice alignment workspace is not configured"))?;
        self.prepare_voice_source(
            project_id,
            expected,
            expected.revision,
            intent,
            &workspace.source_commit,
        )?;
        Ok(())
    }

    /// Prepare only under the same admission that was inspected and authorized.
    pub async fn prepare_voice_alignment_for_admission(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        intent: VoiceAlignmentIntent,
        admission: AdmittedVoiceAlignment,
        cancelled: &AtomicBool,
    ) -> NativeResult<QualifiedVoiceAlignment> {
        self.prepare_voice_alignment_with_admission(
            project_id,
            expected,
            intent,
            admission.0,
            cancelled,
        )
        .await
    }

    /// Prepare a backend-only result; this does not install transcript segments.
    pub async fn prepare_voice_alignment(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        intent: VoiceAlignmentIntent,
        cancelled: &AtomicBool,
    ) -> NativeResult<QualifiedVoiceAlignment> {
        let admission = self.admit_voice_alignment().await?;
        self.prepare_voice_alignment_for_admission(
            project_id, expected, intent, admission, cancelled,
        )
        .await
    }

    async fn prepare_voice_alignment_with_admission(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        intent: VoiceAlignmentIntent,
        admission: ObservedAlignmentAdmission,
        cancelled: &AtomicBool,
    ) -> NativeResult<QualifiedVoiceAlignment> {
        checked(
            !cancelled.load(Ordering::SeqCst),
            "Voice alignment was cancelled before dispatch",
        )?;
        admission.check_connection(self)?;
        let (prepared, wav) = self.prepare_voice_source(
            project_id,
            expected,
            expected.revision,
            intent,
            &admission.source_commit,
        )?;
        let production_request = prepared.intent.request_id.to_string();
        checked(
            self.service
                .latest_production_receipt(project_id, &production_request)
                .map_err(storage_error)?
                .is_none(),
            "Existing production attempt requires observation; it cannot be dispatched again",
        )?;
        checked(
            !cancelled.load(Ordering::SeqCst),
            "Voice alignment was cancelled before staging",
        )?;
        let staging = VoiceAlignmentStaging {
            input: &admission.native_input,
            file_name: token(&prepared.args["file_name"])?,
            wav: &wav,
            cancelled,
        };
        // Creating a retained runtime job is an external mutation. Preserve
        // uncertainty and receipt custody even though the Project is unchanged.
        let outcome = self
            .execute_with_receipt_origin_context(
                project_id,
                expected,
                &production_request,
                (COMMAND, true),
                prepared.args.clone(),
                Some(ReceiptDispatchContext::VoiceAlignment {
                    staging,
                    binding: admission.binding.as_ref(),
                }),
            )
            .await?;
        let observed = outcome.into_authenticated_result().ok_or_else(|| {
            rejected("A completed receipt replay cannot qualify a fresh alignment")
        })?;
        checked(
            !cancelled.load(Ordering::SeqCst),
            "Voice alignment completed after cancellation; evidence is retained but not applied",
        )?;
        self.qualify_voice_alignment(*observed, prepared, &admission)
    }
    fn prepare_voice_source(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        original_revision: u64,
        intent: VoiceAlignmentIntent,
        source_commit: &str,
    ) -> NativeResult<(PreparedAlignment, Vec<u8>)> {
        checked(
            !intent.request_id.is_nil()
                && !intent.voice_track_id.is_nil()
                && (1..=9_007_199_254_740_991).contains(&intent.transcript_version)
                && evidence::transcript_is_supported(&intent.transcript_text),
            "Voice alignment intent is outside the admitted bounded profile",
        )?;
        let (project, wav) = {
            let handle = self.service.store();
            let mut store = handle.lock();
            let head = store.load_project(project_id).map_err(storage_error)?;
            current_project(&head, expected)?;
            let project = if original_revision == head.revision {
                head
            } else {
                store
                    .historical_project(project_id, expected, original_revision)
                    .map_err(storage_error)?
                    .ok_or_else(|| {
                        rejected("The original alignment project revision is unavailable")
                    })?
            };
            checked(
                project.audio.voice_alignment_results.len() < MAX_RETAINED_VOICE_ALIGNMENT_RESULTS,
                "This audio state has reached its retained alignment result limit",
            )?;
            let track = project
                .audio
                .voice_tracks
                .iter()
                .find(|track| track.id == intent.voice_track_id)
                .ok_or_else(|| rejected("Selected voice is absent"))?;
            checked(
                project.audio.active_voice_track_id == Some(track.id)
                    && track.sample_rate_hz == 16_000
                    && track.channels == 1,
                "Select an original 16 kHz mono voice for this profile",
            )?;
            checked(
                project.assets.iter().any(|asset| {
                    asset.id == track.asset_id
                        && asset.content_sha256.as_deref() == Some(track.source_sha256.as_str())
                        && matches!(
                            asset.media_type.as_str(),
                            "audio/wav" | "audio/wave" | "audio/x-wav"
                        )
                }),
                "Selected voice does not match its original WAV asset",
            )?;
            let wav = store
                .read_blob(&track.source_sha256, evidence::MAX_SOURCE_BYTES as u64)
                .map_err(storage_error)?;
            (project, wav)
        };
        // The Store mutex is released before filesystem staging or any await.
        let source = evidence::inspect_source(&wav).map_err(rejected)?;
        let track = project
            .audio
            .voice_tracks
            .iter()
            .find(|track| track.id == intent.voice_track_id)
            .ok_or_else(|| rejected("Selected voice is absent"))?;
        checked(
            track.source_sha256 == source.sha256
                && track.measured_duration == rational(source.sample_frames as u64, 16_000)?,
            "Original voice bytes and measured duration differ",
        )?;
        let request = json!({
            "schema":"motionwright.alignment-request/1","request_id":intent.request_id,
            "project_id":project.id,"project_generation":project.generation,
            "project_revision":project.revision,"voice_track_id":track.id,"asset_id":track.asset_id,
            "source_commit":source_commit,"language":"en",
            "transcript":{"version":intent.transcript_version,"text":intent.transcript_text,
                "sha256":evidence::digest(intent.transcript_text.as_bytes())},
            "source":{"sha256":source.sha256,"size_bytes":source.size_bytes,
                "sample_rate_hz":16000,"channels":1,"sample_frames":source.sample_frames},
            "runtime":evidence::runtime_request(),
        });
        evidence::validate_request(&request, &source).map_err(rejected)?;
        let approved_script = project
            .approved_voice_alignment_script(intent.transcript_version, &intent.transcript_text)
            .map_err(|error| rejected(&error.to_string()))?;
        let file_name = format!("{}.wav", intent.request_id);
        let args = json!({"file_name":file_name,"request":request});
        let prepared = PreparedAlignment {
            project_id,
            expected: project.stamp(),
            intent,
            approved_script,
            asset_id: track.asset_id,
            request: args["request"].clone(),
            args,
            source,
        };
        Ok((prepared, wav))
    }

    /// A durable refusal is retryable only before the original transport was invoked.
    pub fn voice_alignment_refused_before_launch(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        request_id: Uuid,
    ) -> NativeResult<bool> {
        let head = self.service.project(project_id).map_err(storage_error)?;
        current_project(&head, expected)?;
        let request_id = request_id.to_string();
        let receipts = self
            .service
            .original_production_receipt_pair(project_id, &request_id)
            .map_err(storage_error)?;
        let Some(dispatch) = receipts.first().filter(|row| row.revision <= head.revision) else {
            return Ok(false);
        };
        let original = original_voice_receipts(
            &receipts,
            project_id,
            head.generation,
            dispatch.revision,
            &request_id,
            &self.client.connection().identity()?,
        );
        Ok(original.is_ok_and(|(_, terminal)| {
            terminal.stage == "failed_known"
                && terminal.payload["voice_launch_not_started"] == json!(true)
                && terminal.payload["error"]["outcome_known"] == json!(true)
        }))
    }

    /// Reconstruct and validate an original successful observation from SQLite.
    /// This path only reads the original source and never stages or executes it.
    pub fn recover_voice_alignment(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        intent: VoiceAlignmentIntent,
    ) -> NativeResult<QualifiedVoiceAlignment> {
        let connection = self.client.connection();
        let source_commit = &connection
            .voice_alignment
            .as_ref()
            .ok_or_else(|| rejected("The owner voice alignment workspace is not configured"))?
            .source_commit;
        let request = intent.request_id.to_string();
        let receipts = self
            .service
            .original_production_receipt_pair(project_id, &request)
            .map_err(storage_error)?;
        let original_revision = receipts
            .first()
            .filter(|dispatch| dispatch.revision <= expected.revision)
            .map(|dispatch| dispatch.revision)
            .ok_or_else(|| {
                rejected("The original alignment does not have a confirmed dispatch and terminal")
            })?;
        let (context, terminal) = original_voice_receipts(
            &receipts,
            project_id,
            expected.generation,
            original_revision,
            &request,
            &connection.identity()?,
        )?;
        checked(
            terminal.stage == "completed"
                && matches!(
                    terminal.payload["voice_alignment_qualification"].as_str(),
                    Some("admitted" | "historical")
                ),
            "The original alignment does not have a qualified completed terminal",
        )?;
        let mut result = qualify_retained_voice_result(connection, context, &terminal.payload)?;
        if let Some(result) = result.as_object_mut() {
            result.remove("provider_bound");
        }
        check_policy_and_shape(&result)?;
        let (prepared, _) = self.prepare_voice_source(
            project_id,
            expected,
            original_revision,
            intent,
            source_commit,
        )?;
        self.qualify_voice_receipt(
            terminal,
            prepared,
            &result,
            Some((RECEIPT_CONTEXT, context)),
            None,
            Some(expected),
        )
    }
}

fn original_voice_receipts<'a>(
    rows: &'a [ProductionReceipt],
    project_id: Uuid,
    generation: Uuid,
    revision: u64,
    request_id: &str,
    connection_identity: &str,
) -> NativeResult<(&'a Value, &'a ProductionReceipt)> {
    let [dispatch, terminal] = rows else {
        return Err(rejected(
            "The original alignment does not have a confirmed dispatch and terminal",
        ));
    };
    checked(
        dispatch.stage == "dispatching"
            && !dispatch.id.is_nil()
            && !terminal.id.is_nil()
            && dispatch.id != terminal.id
            && dispatch.request_sha256 == terminal.request_sha256
            && dispatch.payload["connection"] == connection_identity
            && rows.iter().all(|receipt| {
                receipt.project_id == project_id
                    && receipt.generation == generation
                    && receipt.revision == revision
                    && receipt.request_id == request_id
                    && receipt.command == COMMAND
                    && receipt.payload["mutation"] == true
            }),
        "The original alignment is uncertain or differs from this project revision and connection",
    )?;
    let context = dispatch
        .payload
        .get(RECEIPT_CONTEXT)
        .filter(|context| context.is_object())
        .ok_or_else(|| rejected("The original alignment binding is missing"))?;
    checked(
        terminal.payload.get(RECEIPT_CONTEXT) == Some(context),
        "The terminal differs from the original alignment binding",
    )?;
    Ok((context, terminal))
}

impl ObservedAlignmentAdmission {
    fn check_connection(&self, coordinator: &ProductionCoordinator) -> NativeResult<()> {
        checked(
            self.connection_identity == coordinator.client.connection().identity()?
                && self.provider_generation > 0
                && self.catalog_revision > 0
                && evidence::is_hex(&self.descriptor_sha256, 64)
                && evidence::is_hex(&self.admission_binding_sha256, 64)
                && evidence::is_hex(&self.source_commit, 40)
                && !self.provider_version.is_empty()
                && self.provider_version.len() <= 256
                && !self.capability_version.is_empty()
                && self.capability_version.len() <= 256,
            "Authenticated alignment admission is not bound to this connection",
        )
    }

    fn check_result(&self, result: &Value) -> NativeResult<()> {
        check_policy_and_shape(result)?;
        let provenance = &result["execution"]["provenance"];
        checked(
            provenance["provider"] == json!(PROVIDER)
                && provenance["source"] == json!(SourceKind::Driver)
                && provenance["provider_version"] == json!(self.provider_version)
                && provenance["capability_version"] == json!(self.capability_version)
                && provenance["descriptor_sha256"] == json!(self.descriptor_sha256)
                && provenance["catalog_revision"] == json!(self.catalog_revision)
                && provenance["execution_provider"] == json!(PROVIDER)
                && provenance["provider_generation"] == json!(self.provider_generation),
            "Result is not from the authenticated current alignment registration",
        )
    }
}

fn check_policy_and_shape(result: &Value) -> NativeResult<()> {
    closed(
        result,
        &["data", "execution", "warnings", "provenance_checked"],
    )?;
    checked(
        result["provenance_checked"] == json!(true) && result["warnings"] == json!([]),
        "Native result has unchecked provenance or warnings",
    )?;
    let execution = &result["execution"];
    checked(
        execution["backend"] == json!(PROVIDER)
            && execution["dry_run"] == json!(false)
            && execution["policy_decision"] == json!("allow")
            && execution["fallbacks_attempted"] == json!([]),
        "Alignment did not execute through the admitted provider policy",
    )?;
    let provenance = &execution["provenance"];
    closed(
        provenance,
        &[
            "provider",
            "source",
            "provider_version",
            "capability_version",
            "descriptor_sha256",
            "untrusted_metadata",
            "catalog_revision",
            "execution_provider",
            "provider_generation",
        ],
    )?;
    // Descriptor metadata is untrusted even when the transport authenticates its producer.
    checked(
        provenance["untrusted_metadata"] == true,
        "Voice result has no authenticated external-driver provenance",
    )
}

fn check_request_receipt(
    observed_digest: &str,
    payload: &Value,
    args: &Value,
    binding: Option<(&str, &Value)>,
) -> NativeResult<()> {
    let expected = if let Some((key, context)) = binding {
        checked(
            payload.get(key) == Some(context),
            "Original native receipt is bound to a different provider observation",
        )?;
        bound_request_digest(COMMAND, args, |mut request| {
            request[key] = context.clone();
            request
        })?
    } else {
        request_digest(COMMAND, args)?
    };
    checked(
        observed_digest == expected,
        "Original native receipt is bound to different alignment input",
    )
}

impl ProductionCoordinator {
    fn qualify_voice_alignment(
        &self,
        observed: AuthenticatedSdkResult,
        prepared: PreparedAlignment,
        admission: &ObservedAlignmentAdmission,
    ) -> NativeResult<QualifiedVoiceAlignment> {
        admission.check_connection(self)?;
        let receipt = &observed.completed_receipt;
        checked(
            observed.mutation,
            "The original alignment dispatch was not a mutation",
        )?;
        let broker_request_id = token(&receipt.payload["broker_request_id"])?;
        let result = match &admission.binding {
            Some(binding) => {
                let mut checked = binding.qualify_result(
                    &BrokerResult {
                        value: receipt.payload["result"].clone(),
                        request_id: broker_request_id.to_owned(),
                    },
                    COMMAND,
                    true,
                )?;
                if let Some(value) = checked.as_object_mut() {
                    value.remove("provider_bound");
                }
                checked
            }
            None if cfg!(all(test, unix)) => receipt.payload["result"].clone(),
            None => return Err(rejected("The original voice execution binding is absent")),
        };
        admission.check_result(&result)?;
        let context = admission
            .binding
            .as_ref()
            .map(|binding| (binding.receipt_key(), binding.receipt_context()));
        self.qualify_voice_receipt(
            receipt,
            prepared,
            &result,
            context.as_ref().map(|(key, value)| (*key, value)),
            Some(&admission.admission_binding_sha256),
            None,
        )
    }

    fn qualify_voice_receipt(
        &self,
        receipt: &ProductionReceipt,
        prepared: PreparedAlignment,
        result: &Value,
        context: Option<(&str, &Value)>,
        admission_sha256: Option<&str>,
        adoption: Option<&RevisionStamp>,
    ) -> NativeResult<QualifiedVoiceAlignment> {
        checked(
            receipt.stage == "completed"
                && !receipt.id.is_nil()
                && receipt.project_id == prepared.project_id
                && receipt.generation == prepared.expected.generation
                && receipt.revision == prepared.expected.revision
                && receipt.request_id == prepared.intent.request_id.to_string()
                && receipt.command == COMMAND,
            "Original native receipt is bound to different alignment input",
        )?;
        check_request_receipt(
            &receipt.request_sha256,
            &receipt.payload,
            &prepared.args,
            context,
        )?;
        let data = &result["data"];
        closed(data, &["runtime_output", "runtime_job"])?;
        let output = evidence::decode_runtime_output(&data["runtime_output"]).map_err(rejected)?;
        let checked_evidence =
            evidence::validate(&prepared.request, &prepared.source, &output.envelope)
                .map_err(rejected)?;
        let job = &data["runtime_job"];
        closed(
            job,
            &[
                "id",
                "status",
                "tool_name",
                "request_id",
                "request_sha256",
                "candidate_sha256",
                "execution_sha256",
            ],
        )?;
        let job_id = token(&job["id"])?;
        checked(
            job_id.len() <= 128
                && job_id
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-'),
            "Runtime job identifier is outside the admitted SDK contract",
        )?;
        checked(
            job["status"] == json!("succeeded")
                && job["tool_name"] == json!(TOOL)
                && job["request_id"] == json!(prepared.intent.request_id)
                && job["request_sha256"] == json!(checked_evidence.request_sha256)
                && job["candidate_sha256"] == json!(checked_evidence.candidate_sha256)
                && job["execution_sha256"] == json!(checked_evidence.execution_sha256),
            "Terminal runtime job is bound to different source or output",
        )?;
        // The producer may report succeeded only after wait Ok and exit_code 0.
        // Its ability to make that claim is established by admission + the fresh
        // native invocation, never by execution.json or a stored receipt.

        let current = self
            .service
            .project(prepared.project_id)
            .map_err(storage_error)?;
        let adoption = adoption.unwrap_or(&prepared.expected);
        current_project(&current, adoption)?;
        checked(
            current.audio.active_voice_track_id == Some(prepared.intent.voice_track_id)
                && current.audio.voice_tracks.iter().any(|track| {
                    track.id == prepared.intent.voice_track_id
                        && track.asset_id == prepared.asset_id
                        && track.source_sha256 == prepared.source.sha256
                }),
            "The active voice take changed while qualifying alignment",
        )?;
        checked(
            current
                .approved_voice_alignment_script(
                    prepared.intent.transcript_version,
                    &prepared.intent.transcript_text,
                )
                .map_err(|error| rejected(&error.to_string()))?
                == prepared.approved_script,
            "Editorial script approval changed while qualifying alignment",
        )?;
        let receipt_ref = VoiceAlignmentReceiptRef {
            id: receipt.id,
            request_id: receipt.request_id.clone(),
            request_sha256: receipt.request_sha256.clone(),
            command: receipt.command.clone(),
            receipt_sha256: voice_alignment_receipt_sha256_v1(receipt).map_err(storage_error)?,
        };
        let mut segments = Vec::with_capacity(
            checked_evidence.words.len() - checked_evidence.unresolved_word_count,
        );
        let mut unresolved_word_indices =
            Vec::with_capacity(checked_evidence.unresolved_word_count);
        for (index, word) in checked_evidence.words.into_iter().enumerate() {
            let Some((start, end)) = word.frames else {
                unresolved_word_indices.push(u16::try_from(index).map_err(|_| {
                    rejected("Unresolved alignment word exceeds the script word budget")
                })?);
                continue;
            };
            segments.push(TranscriptSegment {
                emphasis: Vec::new(),
                id: Uuid::now_v7(),
                voice_track_id: prepared.intent.voice_track_id,
                start: rational(start as u64, 50)?,
                end: rational(end as u64, 50)?,
                text: word.text,
                speaker: None,
                alignment: AlignmentEvidence::Measured {
                    engine: ENGINE.into(),
                    source_sha256: prepared.source.sha256.clone(),
                    confidence_millis: None,
                },
            });
        }
        let application = VoiceAlignmentApplication {
            original_revision: (prepared.expected.revision < adoption.revision)
                .then_some(prepared.expected.revision),
            profile: evidence::CONTRACT.into(),
            voice_track_id: prepared.intent.voice_track_id,
            asset_id: prepared.asset_id,
            source_sha256: prepared.source.sha256,
            transcript_version: prepared.intent.transcript_version,
            transcript_sha256: evidence::digest(prepared.intent.transcript_text.as_bytes()),
            transcript_text: prepared.intent.transcript_text,
            approved_script: Some(prepared.approved_script),
            unresolved_word_indices,
            receipt: receipt_ref,
            segments,
            // No cue ownership has been granted by this initial profile.
            cues: Vec::new(),
        };
        Ok(QualifiedVoiceAlignment {
            project_id: prepared.project_id,
            expected: adoption.clone(),
            apply_request_id: format!("voice-alignment-apply:{}", prepared.intent.request_id),
            change: Change::ApplyVoiceAlignment { application },
            apply_attempted: false,
            cancelled: false,
            runtime_job_id: job_id.to_owned(),
            candidate_sha256: checked_evidence.candidate_sha256,
            execution_sha256: checked_evidence.execution_sha256,
            runtime_stdout_sha256: output.sha256,
            runtime_stdout_bytes: output.size_bytes,
            admission_binding_sha256: admission_sha256.map(str::to_owned),
        })
    }

    /// Apply one already-qualified native object. A second uncertain attempt is
    /// never issued. Cancellation is checked until the atomic Store handoff;
    /// a commit already observed is returned even if cancellation arrived later.
    pub fn apply_qualified_voice_alignment(
        &self,
        alignment: &mut QualifiedVoiceAlignment,
        cancelled: &AtomicBool,
    ) -> NativeResult<Value> {
        let observation = self
            .service
            .store()
            .lock()
            .observe_apply_receipt_v1(
                alignment.project_id,
                &alignment.expected,
                &alignment.apply_request_id,
                &alignment.change,
                APPLY_REQUEST_ENCODING_V1,
            )
            .map_err(storage_error)?;
        match observation {
            ApplyReceiptObservation::KnownVerifiedV1 { binding } => {
                return Ok(json!({
                    "status":"ALREADY_APPLIED","replayed":true,"binding":binding,
                    "runtime_job_id":alignment.runtime_job_id,
                    "candidate_sha256":alignment.candidate_sha256,
                    "execution_sha256":alignment.execution_sha256,
                    "runtime_stdout_sha256":alignment.runtime_stdout_sha256,
                    "runtime_stdout_bytes":alignment.runtime_stdout_bytes,
                    "admission_binding_sha256":alignment.admission_binding_sha256,
                    "human_acceptance":false,
                }));
            }
            ApplyReceiptObservation::NotFound => {}
            _ => {
                return Err(rejected(
                    "Alignment apply receipt is not a verified commit; reconcile without retrying",
                ));
            }
        }
        alignment.cancelled |= cancelled.load(Ordering::SeqCst);
        checked(
            !alignment.cancelled,
            "Qualified voice alignment was cancelled before application",
        )?;
        if alignment.apply_attempted {
            return Err(rejected("An alignment apply was already attempted; missing evidence does not authorize retry")
                .uncertain());
        }
        // Mark before the fallible mutation. Even storage errors cannot reset it.
        alignment.apply_attempted = true;
        alignment.cancelled |= cancelled.load(Ordering::SeqCst);
        checked(
            !alignment.cancelled,
            "Qualified voice alignment was cancelled before application",
        )?;
        let outcome = self
            .service
            .apply(
                alignment.project_id,
                &alignment.expected,
                &alignment.apply_request_id,
                &alignment.change,
            )
            .map_err(storage_error)?;
        Ok(json!({
            "status":"APPLIED","replayed":outcome.replayed,"outcome":outcome,
            "runtime_job_id":alignment.runtime_job_id,
            "candidate_sha256":alignment.candidate_sha256,
            "execution_sha256":alignment.execution_sha256,
            "runtime_stdout_sha256":alignment.runtime_stdout_sha256,
            "runtime_stdout_bytes":alignment.runtime_stdout_bytes,
            "admission_binding_sha256":alignment.admission_binding_sha256,
            "human_acceptance":false,
        }))
    }
}

fn stage_source(input: &AlignmentInput, file_name: &str, bytes: &[u8]) -> NativeResult<()> {
    checked(
        !file_name.is_empty()
            && file_name.len() <= 200
            && file_name.is_ascii()
            && file_name.ends_with(".wav")
            && !file_name.starts_with('.')
            && !file_name.contains("..")
            && !file_name.contains('/')
            && !file_name.contains('\\')
            && bytes.len() <= evidence::MAX_SOURCE_BYTES,
        "Invalid bounded alignment source staging input",
    )?;
    let relative = Path::new(file_name);
    input.observe_mount()?;
    input.owner.write_new_atomic(relative, bytes)?;
    let written = input.owner.observe_file(relative, bytes.len())?;
    let mounted = input.observe_mount()?.observe_file(relative, bytes.len())?;
    checked(
        written.bytes == bytes
            && mounted.bytes == bytes
            && written.instance_identity == mounted.instance_identity,
        "Mounted voice input does not match its original staged source",
    )
}
