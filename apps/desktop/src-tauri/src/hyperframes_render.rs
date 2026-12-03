//! Desktop admission and read-only recovery for the existing HyperFrames producer.
//! Original SQLite receipts are authoritative; recovery cannot dispatch a provider.
use super::effect_grants::{EffectGrantRegistry, EffectKind, EffectScope};
use super::hyperframes_source::{SourceRequest, inspect_source};
use motionwright_domain::Project;
use motionwright_native::{
    hyperframes::compile_hyperframes_source,
    production::{
        HyperframesJobObservation, HyperframesJobReadback, HyperframesJobState,
        HyperframesOriginalJob, HyperframesSourceEvidence,
        read_original_hyperframes_terminal_status, read_recorded_hyperframes_job_observation,
    },
};
use motionwright_service::{ProductionReceipt, ProductionReceiptInput, StudioService};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    sync::{Arc, Mutex},
};
use uuid::Uuid;

const COMMAND: &str = "motionwright.hyperframes.desktop-render";
const SCHEMA: &str = "motionwright.hyperframes-desktop-intent/1";
const UNCONFIRMED: &str = "The original HyperFrames operation is unconfirmed. Read its retained result before another render.";

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RenderRequest {
    pub source: SourceRequest,
    pub expected_fingerprint: String,
    pub runtime_lock_sha256: String,
    pub request_id: String,
    pub effect_grant: Uuid,
}
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct OriginalIntent {
    pub schema: String,
    pub source: SourceRequest,
    pub fingerprint: String,
    pub runtime_lock_sha256: String,
    pub request_id: String,
    pub connection_identity: String,
    pub project: Project,
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReadRequest {
    pub project_id: Uuid,
    pub generation: Uuid,
    pub request_id: String,
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HistoryRequest {
    pub project_id: Uuid,
    pub generation: Uuid,
    pub revision: u64,
    pub before: Option<Uuid>,
}

#[derive(Debug, Serialize)]
pub struct HistoryItem {
    request_id: String,
    source: SourceRequest,
    fingerprint: String,
    runtime_lock_sha256: String,
    retention: &'static str,
}

#[derive(Debug, Serialize)]
pub struct RenderHistory {
    schema: &'static str,
    project_id: Uuid,
    generation: Uuid,
    revision: u64,
    items: Vec<HistoryItem>,
    next: Option<Uuid>,
}

#[derive(Debug, Serialize)]
pub struct AttemptView {
    pub schema: &'static str,
    pub request_id: String,
    pub source: Option<SourceRequest>,
    pub fingerprint: Option<String>,
    pub runtime_lock_sha256: Option<String>,
    pub state: &'static str,
    pub source_current: bool,
    pub job_ref: Option<String>,
    pub frame_count: Option<u32>,
    pub project_modified: bool,
    pub automatic_retry: bool,
}
pub struct Recovery {
    pub view: AttemptView,
    pub evidence: Option<HyperframesSourceEvidence>,
    pub original_project: Option<Project>,
    pub connection_identity: Option<String>,
}
#[derive(Clone, Default)]
pub struct RenderRegistry(Arc<Mutex<BTreeSet<Uuid>>>);
pub struct RenderLease {
    registry: RenderRegistry,
    project_id: Uuid,
}
impl Drop for RenderLease {
    fn drop(&mut self) {
        if let Ok(mut active) = self.registry.0.lock() {
            active.remove(&self.project_id);
        }
    }
}
impl RenderRegistry {
    pub fn acquire(&self, project_id: Uuid) -> Result<RenderLease, String> {
        let mut active = self.0.lock().map_err(|_| UNCONFIRMED)?;
        if !active.insert(project_id) {
            return Err("A native render operation is already active for this project.".into());
        }
        Ok(RenderLease {
            registry: self.clone(),
            project_id,
        })
    }
}
fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn is_sha(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn request_identity(value: &str) -> Result<(), String> {
    let id = value
        .strip_prefix("hf-ui-")
        .and_then(|s| Uuid::parse_str(s).ok())
        .filter(|id| !id.is_nil() && format!("hf-ui-{id}") == value);
    if id.is_none() {
        return Err("HyperFrames request identity is invalid.".into());
    }
    Ok(())
}
pub fn subject(request: &RenderRequest) -> String {
    format!(
        "hyperframes-render|{}|{}|{}|{}|{}",
        request.source.active_branch,
        request.source.deliverable_id,
        request.expected_fingerprint,
        request.runtime_lock_sha256,
        request.request_id
    )
}
fn digest(intent: &OriginalIntent) -> Result<String, String> {
    serde_json::to_vec(intent)
        .map(|bytes| sha(&bytes))
        .map_err(|_| "HyperFrames intent cannot be encoded.".into())
}
fn append(
    service: &StudioService,
    intent: &OriginalIntent,
    stage: &str,
    outcome: Value,
) -> Result<(), String> {
    service
        .append_production_receipt(ProductionReceiptInput {
            project_id: intent.source.project_id,
            generation: intent.source.generation,
            revision: intent.source.revision,
            request_id: intent.request_id.clone(),
            request_sha256: digest(intent)?,
            command: COMMAND.into(),
            stage: stage.into(),
            payload: json!({"intent":intent, "mutation":true, "outcome":outcome}),
        })
        .map(|_| ())
        .map_err(|_| UNCONFIRMED.into())
}
fn original_from_receipt(receipt: &ProductionReceipt) -> Result<OriginalIntent, String> {
    let intent: OriginalIntent =
        serde_json::from_value(receipt.payload.get("intent").cloned().ok_or(UNCONFIRMED)?)
            .map_err(|_| UNCONFIRMED)?;
    request_identity(&intent.request_id)?;
    if intent.schema != SCHEMA
        || receipt.command != COMMAND
        || receipt.request_id != intent.request_id
        || receipt.project_id != intent.source.project_id
        || receipt.generation != intent.source.generation
        || receipt.revision != intent.source.revision
        || receipt.request_sha256 != digest(&intent)?
        || !is_sha(&intent.runtime_lock_sha256)
        || !is_sha(&intent.connection_identity)
        || intent.project.id != intent.source.project_id
        || intent.project.generation != intent.source.generation
        || intent.project.revision != intent.source.revision
        || intent.project.active_branch != intent.source.active_branch
    {
        return Err(UNCONFIRMED.into());
    }
    let inventory = compile_hyperframes_source(&intent.project, intent.source.deliverable_id)
        .map_err(|_| UNCONFIRMED)?
        .inventory();
    if inventory.fingerprint != intent.fingerprint {
        return Err(UNCONFIRMED.into());
    }
    Ok(intent)
}
fn original_job(intent: &OriginalIntent) -> String {
    format!(
        "hf-{}",
        sha(format!(
            "{}\n{}\n{}",
            intent.request_id, intent.fingerprint, intent.runtime_lock_sha256
        )
        .as_bytes())
    )
}
fn wrapper_data(value: &Value) -> &Value {
    value.get("data").unwrap_or(value)
}
/// The actual producer retains connection identity on dispatch, not on the
/// completed envelope. Match both original intents to their immutable terminal
/// bindings, across the complete receipt stream rather than a recent suffix.
fn require_original_dispatches(
    service: &StudioService,
    intent: &OriginalIntent,
    start: &ProductionReceipt,
    result: &ProductionReceipt,
) -> Result<(), String> {
    let watermark = service
        .production_receipt_watermark(intent.project.id)
        .map_err(|_| UNCONFIRMED)?;
    let mut found = BTreeSet::new();
    let mut before = None;
    let mut inspected = 0_u64;
    while inspected < watermark.count && found.len() < 2 {
        let page = service
            .production_receipts_snapshot_page(intent.project.id, &watermark, before, 256)
            .map_err(|_| UNCONFIRMED)?;
        if page.is_empty() {
            return Err(UNCONFIRMED.into());
        }
        inspected += page.len() as u64;
        before = page.last().map(|row| row.id);
        for original in page {
            if original.stage != "dispatching" {
                continue;
            }
            for terminal in [start, result] {
                if original.request_id != terminal.request_id {
                    continue;
                }
                if !found.insert(original.request_id.clone())
                    || original.request_sha256 != terminal.request_sha256
                    || original.command != terminal.command
                    || original.generation != terminal.generation
                    || original.revision != terminal.revision
                    || original.project_id != terminal.project_id
                    || original.payload.get("connection").and_then(Value::as_str)
                        != Some(intent.connection_identity.as_str())
                    || original.payload.get("mutation").and_then(Value::as_bool)
                        != Some(terminal.command.ends_with(".start"))
                {
                    return Err(UNCONFIRMED.into());
                }
            }
        }
    }
    if found.len() != 2
        || service
            .production_receipt_watermark(intent.project.id)
            .map_err(|_| UNCONFIRMED)?
            != watermark
    {
        return Err(UNCONFIRMED.into());
    }
    Ok(())
}

fn original_result(
    service: &StudioService,
    intent: &OriginalIntent,
) -> Result<Option<HyperframesSourceEvidence>, String> {
    let result = service
        .latest_production_receipt(
            intent.project.id,
            &format!("{}:render-result", intent.request_id),
        )
        .map_err(|_| UNCONFIRMED)?;
    let Some(result) = result.filter(|row| row.stage == "completed") else {
        let evidence = read_original_hyperframes_terminal_status(service, &job_binding(intent))
            .map_err(|_| UNCONFIRMED)?;
        if let Some(evidence) = &evidence {
            validate_evidence(intent, evidence)?;
        }
        return Ok(evidence);
    };
    let start = service
        .latest_production_receipt(
            intent.project.id,
            &format!("{}:render-start", intent.request_id),
        )
        .map_err(|_| UNCONFIRMED)?
        .ok_or(UNCONFIRMED)?;
    require_original_dispatches(service, intent, &start, &result)?;
    let mut generation = None;
    for (receipt, command) in [
        (&start, "driver.hyperframes.render.start"),
        (&result, "driver.hyperframes.render.result"),
    ] {
        if receipt.stage != "completed"
            || receipt.command != command
            || receipt.generation != intent.source.generation
            || receipt.revision != intent.source.revision
            || receipt.project_id != intent.project.id
        {
            return Err(UNCONFIRMED.into());
        }
        let wrapper = receipt.payload.get("result").ok_or(UNCONFIRMED)?;
        if wrapper
            .pointer("/execution/provenance/provider")
            .and_then(Value::as_str)
            != Some("driver:hyperframes")
        {
            return Err(UNCONFIRMED.into());
        }
        let observed = wrapper
            .pointer("/execution/provenance/provider_generation")
            .and_then(Value::as_u64)
            .ok_or(UNCONFIRMED)?;
        if generation.is_some_and(|prior| prior != observed) {
            return Err(UNCONFIRMED.into());
        }
        generation = Some(observed);
        let data = wrapper_data(wrapper);
        if data.get("job_ref").and_then(Value::as_str) != Some(original_job(intent).as_str()) {
            return Err(UNCONFIRMED.into());
        }
    }
    let data = wrapper_data(result.payload.get("result").ok_or(UNCONFIRMED)?);
    let source = compile_hyperframes_source(&intent.project, intent.source.deliverable_id)
        .map_err(|_| UNCONFIRMED)?
        .inventory();
    let evidence = HyperframesSourceEvidence {
        project_resource: intent.project.resource_key(),
        generation: intent.source.generation,
        revision: intent.source.revision,
        deliverable_id: intent.source.deliverable_id,
        source,
        runtime_lock_sha256: intent.runtime_lock_sha256.clone(),
        job_ref: original_job(intent),
        result: data.clone(),
        output_kind: "native_png_sequence_intermediate".into(),
        human_acceptance: false,
    };
    validate_evidence(intent, &evidence)?;
    Ok(Some(evidence))
}
pub fn validate_evidence(
    intent: &OriginalIntent,
    evidence: &HyperframesSourceEvidence,
) -> Result<(), String> {
    let inventory = compile_hyperframes_source(&intent.project, intent.source.deliverable_id)
        .map_err(|_| UNCONFIRMED)?
        .inventory();
    let result = &evidence.result;
    let receipt = result.get("receipt").ok_or(UNCONFIRMED)?;
    if evidence.project_resource != intent.project.resource_key()
        || evidence.generation != intent.source.generation
        || evidence.revision != intent.source.revision
        || evidence.deliverable_id != intent.source.deliverable_id
        || serde_json::to_value(&evidence.source).map_err(|_| UNCONFIRMED)?
            != serde_json::to_value(&inventory).map_err(|_| UNCONFIRMED)?
        || evidence.runtime_lock_sha256 != intent.runtime_lock_sha256
        || evidence.job_ref != original_job(intent)
        || evidence.human_acceptance
        || evidence.output_kind != "native_png_sequence_intermediate"
        || result.get("state").and_then(Value::as_str) != Some("succeeded")
        || result.get("job_ref").and_then(Value::as_str) != Some(evidence.job_ref.as_str())
        || result.get("directory").and_then(Value::as_str)
            != Some(format!("render-{}", evidence.job_ref).as_str())
        || result.get("runtime_lock_sha256").and_then(Value::as_str)
            != Some(intent.runtime_lock_sha256.as_str())
        || receipt.get("fingerprint").and_then(Value::as_str) != Some(intent.fingerprint.as_str())
        || receipt.get("source_sha256").and_then(Value::as_str)
            != Some(inventory.source_sha256.as_str())
        || receipt.get("html_sha256").and_then(Value::as_str)
            != Some(inventory.html_sha256.as_str())
        || receipt.get("attempt_id").and_then(Value::as_str) != Some(evidence.job_ref.as_str())
        || receipt.get("runtime_lock_sha256").and_then(Value::as_str)
            != Some(intent.runtime_lock_sha256.as_str())
        || receipt.get("frame_count").and_then(Value::as_u64)
            != Some(u64::from(inventory.composition.frame_count))
        || receipt.get("source_unchanged") != Some(&Value::Bool(true))
        || receipt.get("automatic_retry") != Some(&Value::Bool(false))
    {
        return Err(UNCONFIRMED.into());
    }
    Ok(())
}
/// Exact saved source, one grant and one durable intent precede all Native work.
pub fn begin(
    service: &StudioService,
    grants: &EffectGrantRegistry,
    request: &RenderRequest,
    connection_identity: &str,
) -> Result<OriginalIntent, String> {
    request_identity(&request.request_id)?;
    if !is_sha(&request.expected_fingerprint)
        || !is_sha(&request.runtime_lock_sha256)
        || !is_sha(connection_identity)
    {
        return Err("Inspect the saved source and choose its exact runtime lock.".into());
    }
    let snapshot = inspect_source(service, request.source.clone())?;
    if snapshot.fingerprint != request.expected_fingerprint {
        return Err("The inspected HyperFrames source changed.".into());
    }
    if service
        .latest_production_receipt(request.source.project_id, &request.request_id)
        .map_err(|_| UNCONFIRMED)?
        .is_some()
    {
        return Err(
            "This original HyperFrames request already exists. Read it without replay.".into(),
        );
    }
    // Complete, watermark-bound scan; an old UNKNOWN cannot fall out of a UI window.
    let watermark = service
        .production_receipt_watermark(request.source.project_id)
        .map_err(|_| UNCONFIRMED)?;
    let mut before = None;
    let mut inspected = 0_u64;
    let mut seen = BTreeSet::new();
    while inspected < watermark.count {
        let page = service
            .production_receipts_snapshot_page(request.source.project_id, &watermark, before, 256)
            .map_err(|_| UNCONFIRMED)?;
        if page.is_empty() {
            return Err(UNCONFIRMED.into());
        }
        inspected += page.len() as u64;
        before = page.last().map(|receipt| receipt.id);
        for receipt in page {
            if receipt.command == COMMAND
                && seen.insert(receipt.request_id.clone())
                && matches!(receipt.stage.as_str(), "dispatching" | "outcome_unknown")
            {
                let original = original_from_receipt(&receipt)?;
                if original_result(service, &original)?.is_none() {
                    return Err(UNCONFIRMED.into());
                }
            }
        }
    }
    if service
        .production_receipt_watermark(request.source.project_id)
        .map_err(|_| UNCONFIRMED)?
        != watermark
        || service
            .project(snapshot.project.id)
            .map_err(|_| UNCONFIRMED)?
            != snapshot.project
    {
        return Err("Saved source or operation history changed; inspect before rendering.".into());
    }
    grants.consume(
        request.effect_grant,
        EffectKind::RenderLocal,
        EffectScope::project(
            request.source.project_id,
            request.source.generation,
            request.source.revision,
        ),
        &subject(request),
    )?;
    let intent = OriginalIntent {
        schema: SCHEMA.into(),
        source: request.source.clone(),
        fingerprint: request.expected_fingerprint.clone(),
        runtime_lock_sha256: request.runtime_lock_sha256.clone(),
        request_id: request.request_id.clone(),
        connection_identity: connection_identity.into(),
        project: snapshot.project,
    };
    append(service, &intent, "dispatching", Value::Null)?;
    Ok(intent)
}
pub fn finish(
    service: &StudioService,
    intent: &OriginalIntent,
    result: &Result<HyperframesSourceEvidence, semwright_native_sdk::Error>,
) -> Result<(), String> {
    match result {
        Ok(evidence) => {
            validate_evidence(intent, evidence)?;
            append(
                service,
                intent,
                "completed",
                json!({"native_result_retained":true}),
            )
        }
        Err(error) => append(
            service,
            intent,
            if error.outcome_known {
                "failed_known"
            } else {
                "outcome_unknown"
            },
            json!({"code":format!("{:?}", error.code), "outcome_known":error.outcome_known}),
        ),
    }
}
/// List bounded original request identities without reading or starting provider jobs.
pub fn read_render_history(
    service: &StudioService,
    request: &HistoryRequest,
) -> Result<RenderHistory, String> {
    const PAGE_SIZE: usize = 32;
    let current = service
        .project(request.project_id)
        .map_err(|_| UNCONFIRMED)?;
    if current.generation != request.generation || current.revision != request.revision {
        return Err("The saved HyperFrames project changed. Refresh its history.".into());
    }
    let watermark = service
        .production_receipt_watermark(request.project_id)
        .map_err(|_| UNCONFIRMED)?;
    let page = service
        .production_receipts_snapshot_page(
            request.project_id,
            &watermark,
            request.before,
            PAGE_SIZE + 1,
        )
        .map_err(|_| UNCONFIRMED)?;
    let next = if page.len() > PAGE_SIZE {
        Some(page[PAGE_SIZE - 1].id)
    } else {
        None
    };
    let mut items = Vec::new();
    for receipt in page.into_iter().take(PAGE_SIZE) {
        if receipt.command != COMMAND
            || receipt.stage != "dispatching"
            || receipt.generation != request.generation
        {
            continue;
        }
        let original = original_from_receipt(&receipt)?;
        items.push(HistoryItem {
            request_id: original.request_id,
            source: original.source,
            fingerprint: original.fingerprint,
            runtime_lock_sha256: original.runtime_lock_sha256,
            retention: "dispatched",
        });
    }
    if service.project(current.id).map_err(|_| UNCONFIRMED)? != current
        || service
            .production_receipt_watermark(request.project_id)
            .map_err(|_| UNCONFIRMED)?
            != watermark
    {
        return Err("Saved source or operation history changed. Read it again.".into());
    }
    Ok(RenderHistory {
        schema: "motionwright.hyperframes-render-history/1",
        project_id: request.project_id,
        generation: request.generation,
        revision: request.revision,
        items,
        next,
    })
}

pub fn read_attempt(service: &StudioService, request: &ReadRequest) -> Result<Recovery, String> {
    request_identity(&request.request_id)?;
    let current = service
        .project(request.project_id)
        .map_err(|_| UNCONFIRMED)?;
    if current.generation != request.generation {
        return Err("The original project generation is unavailable.".into());
    }
    let mut view = AttemptView {
        schema: "motionwright.hyperframes-desktop-attempt/1",
        request_id: request.request_id.clone(),
        source: None,
        fingerprint: None,
        runtime_lock_sha256: None,
        state: "not_found",
        source_current: false,
        job_ref: None,
        frame_count: None,
        project_modified: false,
        automatic_retry: false,
    };
    let watermark = service
        .production_receipt_watermark(request.project_id)
        .map_err(|_| UNCONFIRMED)?;
    let Some(receipt) = service
        .latest_production_receipt(request.project_id, &request.request_id)
        .map_err(|_| UNCONFIRMED)?
    else {
        return Ok(Recovery {
            view,
            evidence: None,
            original_project: None,
            connection_identity: None,
        });
    };
    let intent = original_from_receipt(&receipt)?;
    if intent.source.generation != request.generation {
        return Err(UNCONFIRMED.into());
    }
    let canonical = original_result(service, &intent)?;
    let observed = if canonical.is_none() {
        retained_job_observation(service, &intent)?.0
    } else {
        None
    };
    let observed_state = observed.as_ref().map(|result| result.observation.state);
    let observed_job = observed
        .as_ref()
        .map(|result| result.observation.job_ref.clone());
    let evidence = canonical.or_else(|| observed.and_then(|result| result.evidence));
    view.state = if evidence.is_some() {
        "completed"
    } else if receipt.stage == "failed_known"
        || matches!(
            observed_state,
            Some(HyperframesJobState::Failed | HyperframesJobState::Cancelled)
        )
    {
        "failed_known"
    } else {
        match observed_state {
            Some(HyperframesJobState::Running) => "running",
            Some(HyperframesJobState::Cancelling) => "cancelling",
            _ => "outcome_unknown",
        }
    };
    view.job_ref = observed_job;
    view.source_current = current == intent.project;
    view.source = Some(intent.source.clone());
    view.fingerprint = Some(intent.fingerprint);
    view.runtime_lock_sha256 = Some(intent.runtime_lock_sha256);
    if let Some(evidence) = &evidence {
        view.job_ref = Some(evidence.job_ref.clone());
        view.frame_count = Some(evidence.source.composition.frame_count);
    }
    if service
        .production_receipt_watermark(request.project_id)
        .map_err(|_| UNCONFIRMED)?
        != watermark
    {
        return Err("Original operation history changed during recovery; read it again.".into());
    }
    Ok(Recovery {
        view,
        evidence,
        original_project: Some(intent.project),
        connection_identity: Some(intent.connection_identity),
    })
}

pub fn job_binding(intent: &OriginalIntent) -> HyperframesOriginalJob {
    HyperframesOriginalJob {
        project: intent.project.clone(),
        request_id: intent.request_id.clone(),
        deliverable_id: intent.source.deliverable_id,
        runtime_lock_sha256: intent.runtime_lock_sha256.clone(),
        connection_identity: intent.connection_identity.clone(),
    }
}
fn observation_stage(state: HyperframesJobState) -> &'static str {
    match state {
        HyperframesJobState::Succeeded => "completed",
        HyperframesJobState::Failed | HyperframesJobState::Cancelled => "failed_known",
        HyperframesJobState::Running | HyperframesJobState::Cancelling => "outcome_unknown",
    }
}
fn retained_owner_terminal(
    row: &ProductionReceipt,
    intent: &OriginalIntent,
    prefix: &str,
    job_ref: &str,
) -> Result<Option<HyperframesJobObservation>, String> {
    if row.command != "driver.hyperframes.render.status"
        || row.stage != "completed"
        || row.generation != intent.source.generation
    {
        return Ok(None);
    }
    let Some(nonce) = row
        .request_id
        .strip_prefix(prefix)
        .and_then(|request| request.strip_suffix(":status"))
    else {
        return Ok(None);
    };
    let Some(data) = row.payload.pointer("/result/data") else {
        return Ok(None);
    };
    if data.get("state").and_then(Value::as_str) != Some("succeeded")
        || data.get("receipt").is_none_or(Value::is_null)
    {
        return Ok(None);
    }
    let observation_id = Uuid::parse_str(nonce).map_err(|_| UNCONFIRMED)?;
    if observation_id.is_nil()
        || observation_id.to_string() != nonce
        || data.get("job_ref").and_then(Value::as_str) != Some(job_ref)
    {
        return Err(UNCONFIRMED.into());
    }
    let provider_generation = row
        .payload
        .pointer("/result/execution/provenance/provider_generation")
        .and_then(Value::as_u64)
        .ok_or(UNCONFIRMED)?;
    // This is only a candidate. Native readback checks the ordered dispatch,
    // original start, provider/connection identity and complete receipt.
    Ok(Some(HyperframesJobObservation {
        schema: "motionwright.hyperframes-job-observation/1".into(),
        observation_id,
        original_request_id: intent.request_id.clone(),
        generation: row.generation,
        observed_revision: row.revision,
        job_ref: job_ref.into(),
        provider_generation,
        state: HyperframesJobState::Succeeded,
    }))
}

/// Inspect the bounded original history once, then authenticate only the chosen
/// observation against its SDK dispatch and completion records. A terminal
/// result cannot be hidden by a later nonterminal observation.
fn retained_job_observation(
    service: &StudioService,
    intent: &OriginalIntent,
) -> Result<(Option<HyperframesJobReadback>, BTreeSet<Uuid>), String> {
    let watermark = service
        .production_receipt_watermark(intent.project.id)
        .map_err(|_| UNCONFIRMED)?;
    if watermark.count > 20_000 {
        return Err("The original observation history exceeds its inspection budget.".into());
    }
    let encoded = serde_json::to_value(intent).map_err(|_| UNCONFIRMED)?;
    let request_sha = digest(intent)?;
    let prefix = format!("hf-observe-{}-", sha(intent.request_id.as_bytes()));
    let job_ref = original_job(intent);
    let mut recorded = BTreeSet::new();
    let mut observations = std::collections::BTreeMap::<Uuid, HyperframesJobObservation>::new();
    let mut recent = None;
    let mut terminal: Option<HyperframesJobObservation> = None;
    let mut before = None;
    let mut inspected = 0_u64;
    while inspected < watermark.count {
        let page = service
            .production_receipts_snapshot_page(intent.project.id, &watermark, before, 256)
            .map_err(|_| UNCONFIRMED)?;
        if page.is_empty() {
            return Err(UNCONFIRMED.into());
        }
        inspected += page.len() as u64;
        before = page.last().map(|row| row.id);
        for row in page {
            let observed = if row.request_id == intent.request_id && row.command == COMMAND {
                let Some(raw) = row.payload.pointer("/outcome/job_observation") else {
                    continue;
                };
                if row.request_sha256 != request_sha
                    || row.project_id != intent.project.id
                    || row.generation != intent.source.generation
                    || row.revision != intent.source.revision
                    || row.payload.get("intent") != Some(&encoded)
                    || row.payload.get("mutation") != Some(&Value::Bool(true))
                {
                    return Err(UNCONFIRMED.into());
                }
                let observed: HyperframesJobObservation =
                    serde_json::from_value(raw.clone()).map_err(|_| UNCONFIRMED)?;
                if observed.schema != "motionwright.hyperframes-job-observation/1"
                    || observed.observation_id.is_nil()
                    || observed.original_request_id != intent.request_id
                    || observed.generation != intent.source.generation
                    || observed.observed_revision < intent.source.revision
                    || observed.job_ref != job_ref
                    || row.stage != observation_stage(observed.state)
                {
                    return Err(UNCONFIRMED.into());
                }
                recorded.insert(observed.observation_id);
                observed
            } else {
                let Some(observed) = retained_owner_terminal(&row, intent, &prefix, &job_ref)?
                else {
                    continue;
                };
                observed
            };
            if let Some(previous) = observations.insert(observed.observation_id, observed.clone())
                && previous != observed
            {
                return Err(UNCONFIRMED.into());
            }
            if observations.len() > 64 {
                return Err("The original job observation budget is exhausted.".into());
            }
            if recent.is_none() {
                recent = Some(observed.clone());
            }
            if observed.state.terminal() {
                if let Some(prior) = &terminal {
                    if prior.state != observed.state
                        || prior.provider_generation != observed.provider_generation
                    {
                        return Err(
                            "The original job contains conflicting terminal observations.".into(),
                        );
                    }
                } else {
                    terminal = Some(observed);
                }
            }
        }
    }
    let readback = terminal
        .or(recent)
        .map(|observed| {
            read_recorded_hyperframes_job_observation(service, &job_binding(intent), &observed)
                .map_err(|_| UNCONFIRMED.to_string())
        })
        .transpose()?;
    if service
        .production_receipt_watermark(intent.project.id)
        .map_err(|_| UNCONFIRMED)?
        != watermark
    {
        return Err("Original observation history changed during readback.".into());
    }
    Ok((readback, recorded))
}
/// A completed retained result is returned locally. An absent/unacknowledged
/// Native start is never replaced with another render.
pub fn prepare_job_observation(
    service: &StudioService,
    request: &ReadRequest,
) -> Result<Option<OriginalIntent>, String> {
    let recovered = read_attempt(service, request)?;
    if matches!(recovered.view.state, "completed" | "failed_known") {
        return Ok(None);
    }
    let receipt = service
        .latest_production_receipt(request.project_id, &request.request_id)
        .map_err(|_| UNCONFIRMED)?
        .ok_or(UNCONFIRMED)?;
    let intent = original_from_receipt(&receipt)?;
    let (_, ids) = retained_job_observation(service, &intent)?;
    if ids.len() >= 64 {
        return Err("The original job observation budget is exhausted. Retained source and results remain readable.".into());
    }
    Ok(Some(intent))
}
pub fn record_job_observation(
    service: &StudioService,
    intent: &OriginalIntent,
    readback: &HyperframesJobReadback,
) -> Result<(), String> {
    let confirmed = read_recorded_hyperframes_job_observation(
        service,
        &job_binding(intent),
        &readback.observation,
    )
    .map_err(|_| UNCONFIRMED)?;
    if let Some(evidence) = &confirmed.evidence {
        validate_evidence(intent, evidence)?;
    }
    let (prior, ids) = retained_job_observation(service, intent)?;
    if ids.contains(&confirmed.observation.observation_id) {
        return Ok(());
    }
    if let Some(prior) = prior
        && prior.observation.state.terminal()
        && prior.observation.observation_id != confirmed.observation.observation_id
    {
        if confirmed.observation.state.terminal()
            && confirmed.observation.state != prior.observation.state
        {
            return Err("The original job contains conflicting terminal observations.".into());
        }
        return Ok(());
    }
    if ids.len() >= 64 {
        return Err("The original job observation budget is exhausted.".into());
    }
    append(
        service,
        intent,
        observation_stage(confirmed.observation.state),
        json!({"job_observation":confirmed.observation}),
    )
}
