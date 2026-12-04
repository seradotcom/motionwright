use super::{
    AppState, EffectKind, EffectScope, ProductionConnection, ProductionCoordinator,
    desktop_owner::OwnerInvocation, runtime_doctor, selected_connection_path,
};
use motionwright_domain::Project;
use motionwright_native::production::{
    AdmittedVoiceAlignment, QualifiedVoiceAlignment, VoiceAlignmentIntent,
};
use serde::{Deserialize, Serialize};
use std::sync::atomic::AtomicBool;
use uuid::Uuid;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Selection {
    project_id: Uuid,
    generation: Uuid,
    revision: u64,
    request_id: Uuid,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Plan {
    selection: Selection,
    voice_track_id: Uuid,
    source_sha256: String,
    script_id: Uuid,
    approval_id: Uuid,
    script_sha256: String,
    connection_identity: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    admission_sha256: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    recovery_receipt: Option<RecoveryReceipt>,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct RecoveryReceipt {
    id: Uuid,
    sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    original_revision: Option<u64>,
}

impl Plan {
    fn subject(&self) -> String {
        let source = format!(
            "{}|{}|{}|{}|{}|{}|{}",
            self.selection.request_id,
            self.voice_track_id,
            self.source_sha256,
            self.script_id,
            self.approval_id,
            self.script_sha256,
            self.connection_identity,
        );
        match &self.recovery_receipt {
            Some(receipt) => {
                let mut subject = format!(
                    "voice-alignment-save/1|{source}|{}|{}",
                    receipt.id, receipt.sha256,
                );
                if let Some(revision) = receipt.original_revision {
                    subject.push('|');
                    subject.push_str(&revision.to_string());
                }
                subject
            }
            None => format!(
                "voice-alignment/1|{source}|{}",
                self.admission_sha256.as_deref().unwrap_or_default(),
            ),
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RunRequest {
    expected: Plan,
    measurement_grant: Option<Uuid>,
    save_grant: Uuid,
}

#[derive(Serialize)]
pub(super) struct RunFailure {
    schema: &'static str,
    request_id: Uuid,
    certainty: &'static str,
    message: String,
}

#[derive(Serialize)]
#[serde(untagged)]
pub(super) enum PreflightFailure {
    Message(String),
    Refused(RunFailure),
}

fn staging_refused(selection: Selection) -> RunFailure {
    RunFailure {
        schema: "motionwright.voice-alignment-failure/1",
        request_id: selection.request_id,
        certainty: "not_started",
        message: "The original voice could not be staged. Measurement never started.".into(),
    }
}

fn current_project(state: &AppState, selection: Selection) -> Result<Project, String> {
    let project = state
        .service
        .project(selection.project_id)
        .map_err(|_| "The project is unavailable for voice alignment.".to_owned())?;
    if project.generation != selection.generation || project.revision != selection.revision {
        return Err("Refresh the saved project before measuring a different revision.".into());
    }
    Ok(project)
}

struct AlignmentContext {
    project: Project,
    connection: ProductionConnection,
    coordinator: ProductionCoordinator,
    intent: VoiceAlignmentIntent,
    plan: Plan,
}

fn context(state: &AppState, selection: Selection) -> Result<AlignmentContext, String> {
    let project = current_project(state, selection)?;
    let intent = VoiceAlignmentIntent::from_saved_project(&project, selection.request_id)
        .map_err(|error| error.message)?;
    let approval = project
        .approved_voice_alignment_script(intent.transcript_version, &intent.transcript_text)
        .map_err(|error| error.to_string())?;
    let track = project
        .audio
        .voice_tracks
        .iter()
        .find(|track| track.id == intent.voice_track_id)
        .ok_or_else(|| "The original voice take is unavailable.".to_owned())?;
    let path = selected_connection_path(state, project.id)?.ok_or_else(|| {
        "Select an owner-provisioned Semwright connection before measuring voice.".to_owned()
    })?;
    let connection = ProductionConnection::load(path)
        .map_err(|_| "The selected Semwright connection could not be verified.".to_owned())?;
    if connection.resource != project.resource_key() {
        return Err("The selected Semwright connection belongs to another project.".into());
    }
    let coordinator = ProductionCoordinator::with_receipt_custody(
        state.service.clone(),
        connection.clone(),
        &state.production_receipt_custody,
    )
    .map_err(|_| "The selected Semwright connection could not be admitted.".to_owned())?;
    let plan = Plan {
        selection,
        admission_sha256: None,
        recovery_receipt: None,
        voice_track_id: intent.voice_track_id,
        source_sha256: track.source_sha256.clone(),
        script_id: approval.script_id,
        approval_id: approval.approval_id,
        script_sha256: motionwright_domain::script_sha256(&intent.transcript_text),
        connection_identity: connection.identity().map_err(|_| {
            "The selected Semwright connection identity could not be verified.".to_owned()
        })?,
    };
    Ok(AlignmentContext {
        project,
        connection,
        coordinator,
        intent,
        plan,
    })
}

async fn admitted_context(
    owner: &mut OwnerInvocation,
    state: &AppState,
    selection: Selection,
) -> Result<(AlignmentContext, AdmittedVoiceAlignment), String> {
    let mut original = context(state, selection)?;
    let coordinator = original.coordinator.clone();
    let expected = original.project.stamp();
    let intent = original.intent.clone();
    crate::desktop_owner::spawn_blocking(owner.worker_owner(), move || {
        coordinator.verify_voice_alignment_source(selection.project_id, &expected, intent)
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.message)?;
    let admission = original.coordinator.admit_voice_alignment().await;
    owner.begin_phase()?;
    let current = current_project(state, selection)?;
    runtime_doctor::require_cli_connection(
        &state.runtime_connections,
        &current,
        &original.connection,
    )?;
    let admission = admission.map_err(|error| error.message)?;
    original.plan.admission_sha256 = Some(admission.identity().into());
    Ok((original, admission))
}

fn recovery_context(
    state: &AppState,
    mut original: AlignmentContext,
) -> Result<(AlignmentContext, QualifiedVoiceAlignment), String> {
    runtime_doctor::require_cli_connection(
        &state.runtime_connections,
        &original.project,
        &original.connection,
    )?;
    let result = original
        .coordinator
        .recover_voice_alignment(
            original.project.id,
            &original.project.stamp(),
            original.intent.clone(),
        )
        .map_err(|error| error.message)?;
    let receipt = result
        .receipt_ref()
        .ok_or_else(|| "The original alignment receipt is unavailable.".to_owned())?;
    original.plan.recovery_receipt = Some(RecoveryReceipt {
        id: receipt.id,
        sha256: receipt.receipt_sha256.clone(),
        original_revision: result.original_revision(),
    });
    Ok((original, result))
}

pub(super) async fn preflight(
    mut owner: OwnerInvocation,
    state: &AppState,
    selection: Selection,
    recover: bool,
) -> Result<Plan, PreflightFailure> {
    if recover {
        let original = context(state, selection).map_err(PreflightFailure::Message)?;
        if original
            .coordinator
            .voice_alignment_refused_before_launch(
                original.project.id,
                &original.project.stamp(),
                selection.request_id,
            )
            .map_err(|error| PreflightFailure::Message(error.message))?
        {
            return Err(PreflightFailure::Refused(staging_refused(selection)));
        }
        return recovery_context(state, original)
            .map(|(original, _)| original.plan)
            .map_err(PreflightFailure::Message);
    }
    admitted_context(&mut owner, state, selection)
        .await
        .map(|(ready, _)| ready.plan)
        .map_err(PreflightFailure::Message)
}

pub(super) async fn run(
    mut owner: OwnerInvocation,
    state: &AppState,
    request: RunRequest,
) -> Result<(), RunFailure> {
    let selection = request.expected.selection;
    let not_started = |message| RunFailure {
        schema: "motionwright.voice-alignment-failure/1",
        request_id: selection.request_id,
        certainty: "not_started",
        message,
    };
    let unconfirmed = || RunFailure {
        schema: "motionwright.voice-alignment-failure/1",
        request_id: selection.request_id,
        certainty: "outcome_unknown",
        message:
            "Voice alignment could not be confirmed. Refresh and inspect the original request."
                .into(),
    };
    if request.expected.recovery_receipt.is_some() {
        if request.measurement_grant.is_some() {
            return Err(not_started(
                "Saving an original alignment accepts only an edit grant.".into(),
            ));
        }
        let original = context(state, selection).map_err(not_started)?;
        let (original, mut result) = recovery_context(state, original).map_err(not_started)?;
        if request.expected != original.plan {
            return Err(not_started(
                "The original alignment or saved voice changed after inspection.".into(),
            ));
        }
        let project = &original.project;
        state
            .effect_grants
            .consume(
                request.save_grant,
                EffectKind::ProjectEdit,
                EffectScope::project(project.id, project.generation, project.revision),
                &original.plan.subject(),
            )
            .map_err(not_started)?;
        original
            .coordinator
            .apply_qualified_voice_alignment(&mut result, &AtomicBool::new(false))
            .map_err(|_| unconfirmed())?;
        return Ok(());
    }

    let measurement_grant = request
        .measurement_grant
        .ok_or_else(|| not_started("Measuring voice requires a measurement grant.".into()))?;
    let (original, admission) = admitted_context(&mut owner, state, selection)
        .await
        .map_err(not_started)?;
    let AlignmentContext {
        project,
        connection,
        coordinator,
        intent,
        plan,
    } = original;
    if request.expected != plan {
        return Err(not_started(
            "The voice, approval or runtime changed after inspection.".into(),
        ));
    }
    runtime_doctor::require_cli_connection(&state.runtime_connections, &project, &connection)
        .map_err(not_started)?;
    let scope = EffectScope::project(project.id, project.generation, project.revision);
    let subject = plan.subject();
    state
        .effect_grants
        .consume(measurement_grant, EffectKind::RenderLocal, scope, &subject)
        .map_err(not_started)?;
    state
        .effect_grants
        .consume(request.save_grant, EffectKind::ProjectEdit, scope, &subject)
        .map_err(not_started)?;
    let cancelled = AtomicBool::new(false);
    let mut result = coordinator
        .prepare_voice_alignment_for_admission(
            project.id,
            &project.stamp(),
            intent,
            admission,
            &cancelled,
        )
        .await
        .map_err(|error| {
            if error.outcome_known
                && coordinator
                    .voice_alignment_refused_before_launch(
                        project.id,
                        &project.stamp(),
                        selection.request_id,
                    )
                    .unwrap_or(false)
            {
                staging_refused(selection)
            } else {
                unconfirmed()
            }
        })?;
    owner.finish_phase();
    let current_admission = coordinator.admit_voice_alignment().await;
    owner.begin_phase().map_err(|_| unconfirmed())?;
    let current = current_project(state, selection).map_err(|_| unconfirmed())?;
    runtime_doctor::require_cli_connection(&state.runtime_connections, &current, &connection)
        .map_err(|_| unconfirmed())?;
    if Some(current_admission.map_err(|_| unconfirmed())?.identity())
        != plan.admission_sha256.as_deref()
    {
        return Err(unconfirmed());
    }
    coordinator
        .apply_qualified_voice_alignment(&mut result, &cancelled)
        .map_err(|_| unconfirmed())?;
    Ok(())
}
