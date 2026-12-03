//! Explicit observation of an acknowledged original job. This route has only
//! status/result commands; it cannot plan, apply, start, cancel or retry a render.
use super::*;
use motionwright_domain::Project;
use motionwright_service::{ProductionReceipt, StudioService};
use std::collections::BTreeSet;

const OBSERVATION_SCHEMA: &str = "motionwright.hyperframes-job-observation/1";
const MAX_RECEIPTS: u64 = 20_000;

#[derive(Debug, Clone)]
pub struct HyperframesOriginalJob {
    pub project: Project,
    pub request_id: String,
    pub deliverable_id: Uuid,
    pub runtime_lock_sha256: String,
    pub connection_identity: String,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HyperframesJobState {
    Running,
    Cancelling,
    Succeeded,
    Failed,
    Cancelled,
}
impl HyperframesJobState {
    pub fn terminal(self) -> bool {
        matches!(self, Self::Succeeded | Self::Failed | Self::Cancelled)
    }
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HyperframesJobObservation {
    pub schema: String,
    pub observation_id: Uuid,
    pub original_request_id: String,
    pub generation: Uuid,
    pub observed_revision: u64,
    pub job_ref: String,
    pub provider_generation: u64,
    pub state: HyperframesJobState,
}
pub struct HyperframesJobReadback {
    pub observation: HyperframesJobObservation,
    pub evidence: Option<HyperframesSourceEvidence>,
}
fn uncertain() -> Error {
    backend(
        "The original HyperFrames job observation cannot be authenticated; no render was restarted",
    )
    .uncertain()
}
fn observed_state(data: &Value) -> NativeResult<HyperframesJobState> {
    serde_json::from_value(data.get("state").cloned().ok_or_else(uncertain)?)
        .map_err(|_| uncertain())
}
fn observation_prefix(original: &HyperframesOriginalJob, id: Uuid) -> String {
    // <=118 bytes including command suffix, independent of the original
    // request length. The complete digest binds Jobs to the original start.
    format!(
        "hf-observe-{}-{id}",
        model::sha(original.request_id.as_bytes())
    )
}
fn recorded_observation_prefix(
    service: &StudioService,
    original: &HyperframesOriginalJob,
    id: Uuid,
) -> NativeResult<String> {
    let current = observation_prefix(original, id);
    let legacy = format!("hf-observe-{id}");
    let exists = |prefix: &str| {
        service
            .latest_production_receipt(original.project.id, &format!("{prefix}:status"))
            .map(|row| row.is_some())
            .map_err(storage_error)
    };
    match (exists(&current)?, exists(&legacy)?) {
        (true, false) => Ok(current),
        (false, true) => Ok(legacy),
        _ => Err(uncertain()),
    }
}
fn original_job_id(original: &HyperframesOriginalJob, source: &SourceInventory) -> String {
    format!(
        "hf-{}",
        model::sha(
            format!(
                "{}\n{}\n{}",
                original.request_id, source.fingerprint, original.runtime_lock_sha256
            )
            .as_bytes()
        )
    )
}
fn receipt_generation(receipt: &ProductionReceipt) -> NativeResult<u64> {
    let wrapper = receipt.payload.get("result").ok_or_else(uncertain)?;
    if wrapper
        .pointer("/execution/provenance/provider")
        .and_then(Value::as_str)
        != Some("driver:hyperframes")
    {
        return Err(uncertain());
    }
    wrapper
        .pointer("/execution/provenance/provider_generation")
        .and_then(Value::as_u64)
        .ok_or_else(uncertain)
}
fn receipt_data(receipt: &ProductionReceipt) -> NativeResult<&Value> {
    // ProductionCoordinator retains the complete response under payload:
    // { result: { data, execution, ... }, ... }. response_data owns the
    // single result boundary; unwrapping it here again loses valid data.
    response_data(&receipt.payload).map_err(Error::uncertain)
}
fn completed(
    service: &StudioService,
    original: &HyperframesOriginalJob,
    revision: u64,
    request: &str,
    command: &str,
    args: Value,
) -> NativeResult<ProductionReceipt> {
    let receipt = service
        .latest_production_receipt(original.project.id, request)
        .map_err(storage_error)?
        .ok_or_else(uncertain)?;
    if receipt.stage != "completed"
        || receipt.command != command
        || receipt.request_id != request
        || receipt.project_id != original.project.id
        || receipt.generation != original.project.generation
        || receipt.revision != revision
        || receipt.request_sha256 != request_digest(command, &args)?
    {
        return Err(uncertain());
    }
    Ok(receipt)
}
fn original_start(
    service: &StudioService,
    original: &HyperframesOriginalJob,
) -> NativeResult<(SourceInventory, String, ProductionReceipt)> {
    let current = service
        .project(original.project.id)
        .map_err(storage_error)?;
    if original.request_id.is_empty()
        || original.request_id.len() > 96
        || original.request_id.chars().any(char::is_control)
        || !model::sha_valid(&original.runtime_lock_sha256)
        || !model::sha_valid(&original.connection_identity)
        || current.generation != original.project.generation
        || current.revision < original.project.revision
    {
        return Err(uncertain());
    }
    let source = crate::hyperframes::rebuild_saved_hyperframes_source(
        &original.project,
        original.deliverable_id,
    )?
    .inventory();
    let job = original_job_id(original, &source);
    let start = completed(
        service,
        original,
        original.project.revision,
        &format!("{}:render-start", original.request_id),
        "driver.hyperframes.render.start",
        json!({"fingerprint":source.fingerprint, "runtime_lock_sha256":original.runtime_lock_sha256, "attempt_id":job}),
    )?;
    if receipt_data(&start)?.get("job_ref").and_then(Value::as_str) != Some(job.as_str()) {
        return Err(uncertain());
    }
    receipt_generation(&start)?;
    Ok((source, job, start))
}
fn require_dispatches(
    service: &StudioService,
    original: &HyperframesOriginalJob,
    job: &str,
    terminals: &[&ProductionReceipt],
) -> NativeResult<()> {
    let watermark = service
        .production_receipt_watermark(original.project.id)
        .map_err(storage_error)?;
    if watermark.count > MAX_RECEIPTS {
        return Err(uncertain());
    }
    let mut found = BTreeSet::new();
    let mut before = None;
    let mut inspected = 0_u64;
    while inspected < watermark.count && found.len() < terminals.len() {
        let page = service
            .production_receipts_snapshot_page(original.project.id, &watermark, before, 256)
            .map_err(storage_error)?;
        if page.is_empty() {
            return Err(uncertain());
        }
        inspected += page.len() as u64;
        before = page.last().map(|row| row.id);
        for row in page {
            if row.stage != "dispatching" {
                continue;
            }
            for terminal in terminals {
                if row.request_id != terminal.request_id {
                    continue;
                }
                let mutation = terminal.command == "driver.hyperframes.render.start";
                if !found.insert(row.request_id.clone())
                    || row.command != terminal.command
                    || row.request_sha256 != terminal.request_sha256
                    || row.project_id != terminal.project_id
                    || row.generation != terminal.generation
                    || row.revision != terminal.revision
                    || row.payload.get("connection").and_then(Value::as_str)
                        != Some(original.connection_identity.as_str())
                    || row.payload.get("mutation").and_then(Value::as_bool) != Some(mutation)
                    || row.payload.get("job_ref")
                        != Some(&if mutation { Value::Null } else { json!(job) })
                {
                    return Err(uncertain());
                }
            }
        }
    }
    if found.len() != terminals.len()
        || service
            .production_receipt_watermark(original.project.id)
            .map_err(storage_error)?
            != watermark
    {
        return Err(uncertain());
    }
    Ok(())
}
fn terminal_evidence(
    original: &HyperframesOriginalJob,
    source: SourceInventory,
    job: String,
    data: &Value,
) -> NativeResult<HyperframesSourceEvidence> {
    let receipt = data.get("receipt").ok_or_else(uncertain)?;
    if observed_state(data)? != HyperframesJobState::Succeeded
        || receipt.get("schema").and_then(Value::as_str)
            != Some("semwright.hyperframes.native-render/1")
        || receipt.get("status").and_then(Value::as_str) != Some("completed")
        || !receipt
            .get("frames")
            .and_then(Value::as_array)
            .is_some_and(|frames| frames.len() == source.composition.frame_count as usize)
        || receipt
            .pointer("/native_command/exit_code")
            .and_then(Value::as_i64)
            != Some(0)
        || receipt.pointer("/native_command/signal") != Some(&Value::Null)
        || receipt
            .pointer("/native_command/capture_complete")
            .and_then(Value::as_bool)
            != Some(true)
        || data.get("job_ref").and_then(Value::as_str) != Some(job.as_str())
        || data.get("directory").and_then(Value::as_str) != Some(format!("render-{job}").as_str())
        || data.get("runtime_lock_sha256").and_then(Value::as_str)
            != Some(original.runtime_lock_sha256.as_str())
        || receipt.get("fingerprint").and_then(Value::as_str) != Some(source.fingerprint.as_str())
        || receipt.get("source_sha256").and_then(Value::as_str)
            != Some(source.source_sha256.as_str())
        || receipt.get("html_sha256").and_then(Value::as_str) != Some(source.html_sha256.as_str())
        || receipt.get("attempt_id").and_then(Value::as_str) != Some(job.as_str())
        || receipt.get("runtime_lock_sha256").and_then(Value::as_str)
            != Some(original.runtime_lock_sha256.as_str())
        || receipt.get("frame_count").and_then(Value::as_u64)
            != Some(u64::from(source.composition.frame_count))
        || receipt.get("source_unchanged") != Some(&Value::Bool(true))
        || receipt.get("automatic_retry") != Some(&Value::Bool(false))
    {
        return Err(uncertain());
    }
    Ok(HyperframesSourceEvidence {
        project_resource: original.project.resource_key(),
        generation: original.project.generation,
        revision: original.project.revision,
        deliverable_id: original.deliverable_id,
        source,
        runtime_lock_sha256: original.runtime_lock_sha256.clone(),
        job_ref: job,
        result: data.clone(),
        output_kind: "native_png_sequence_intermediate".into(),
        human_acceptance: false,
    })
}

fn paired_dispatch(
    service: &StudioService,
    original: &HyperframesOriginalJob,
    terminal: &ProductionReceipt,
    job: &str,
    mutation: bool,
) -> NativeResult<ProductionReceipt> {
    let rows = service
        .original_production_receipt_pair(original.project.id, &terminal.request_id)
        .map_err(storage_error)?;
    let [dispatch, completed] = rows.as_slice() else {
        return Err(uncertain());
    };
    if completed != terminal
        || dispatch.stage != "dispatching"
        || dispatch.command != terminal.command
        || dispatch.request_sha256 != terminal.request_sha256
        || dispatch.project_id != terminal.project_id
        || dispatch.generation != terminal.generation
        || dispatch.revision != terminal.revision
        || dispatch.payload.get("connection").and_then(Value::as_str)
            != Some(original.connection_identity.as_str())
        || dispatch.payload.get("mutation").and_then(Value::as_bool) != Some(mutation)
        || dispatch.payload.get("job_ref") != Some(&if mutation { Value::Null } else { json!(job) })
    {
        return Err(uncertain());
    }
    Ok(dispatch.clone())
}

/// A successful status from the original render already contains its result.
/// On the pinned Host, reading a terminal status removes that job entry.
pub fn read_original_hyperframes_terminal_status(
    service: &StudioService,
    original: &HyperframesOriginalJob,
) -> NativeResult<Option<HyperframesSourceEvidence>> {
    if !service
        .latest_production_receipt(
            original.project.id,
            &format!("{}:render-start", original.request_id),
        )
        .map_err(storage_error)?
        .is_some_and(|receipt| receipt.stage == "completed")
    {
        return Ok(None);
    }
    let watermark = service
        .production_receipt_watermark(original.project.id)
        .map_err(storage_error)?;
    let prefix = format!("{}:render-status:", original.request_id);
    let mut terminal = None;
    audio_analysis::receipt_history::visit_history(service, original.project.id, true, |row| {
        let Some(poll) = row.request_id.strip_prefix(&prefix) else {
            return Ok(());
        };
        if !poll
            .parse::<u32>()
            .is_ok_and(|number| number.to_string() == poll)
            || row.stage != "completed"
            || row.command != "driver.hyperframes.render.status"
            || receipt_data(row)
                .ok()
                .and_then(|data| data.get("state"))
                .and_then(Value::as_str)
                != Some("succeeded")
        {
            return Ok(());
        }
        if terminal.replace(row.clone()).is_some() {
            return Err(uncertain());
        }
        Ok(())
    })?;
    let Some(status) = terminal else {
        return Ok(None);
    };
    let (source, job, start) = original_start(service, original)?;
    let wrapper = status.payload.get("result").ok_or_else(uncertain)?;
    if wrapper.get("provenance_checked").and_then(Value::as_bool) != Some(true)
        || wrapper
            .pointer("/execution/dry_run")
            .and_then(Value::as_bool)
            != Some(false)
        || wrapper
            .pointer("/execution/provenance/source")
            .and_then(Value::as_str)
            != Some("driver")
        || !wrapper
            .pointer("/execution/provenance/descriptor_sha256")
            .and_then(Value::as_str)
            .is_some_and(model::sha_valid)
        || status.generation != original.project.generation
        || status.revision != original.project.revision
        || status.request_sha256 != request_digest(&status.command, &json!({"job_ref":job}))?
        || status.payload.get("job_ref").and_then(Value::as_str) != Some(job.as_str())
        || receipt_generation(&status)? != receipt_generation(&start)?
    {
        return Err(uncertain());
    }
    paired_dispatch(service, original, &start, &job, true)?;
    let dispatch = paired_dispatch(service, original, &status, &job, false)?;
    if !service
        .production_receipt_committed_before(original.project.id, start.id, dispatch.id)
        .map_err(storage_error)?
    {
        return Err(uncertain());
    }
    let data = receipt_data(&status)?;
    if data.get("fingerprint").and_then(Value::as_str) != Some(source.fingerprint.as_str()) {
        return Err(uncertain());
    }
    let evidence = terminal_evidence(original, source, job, data)?;
    if service
        .production_receipt_watermark(original.project.id)
        .map_err(storage_error)?
        != watermark
    {
        return Err(uncertain());
    }
    Ok(Some(evidence))
}

/// Reads original SDK receipts only. No process, connection, permission or
/// provider command is created by reopening a recorded observation.
pub fn read_recorded_hyperframes_job_observation(
    service: &StudioService,
    original: &HyperframesOriginalJob,
    observation: &HyperframesJobObservation,
) -> NativeResult<HyperframesJobReadback> {
    let watermark = service
        .production_receipt_watermark(original.project.id)
        .map_err(storage_error)?;
    let (source, job, start) = original_start(service, original)?;
    let provider_generation = receipt_generation(&start)?;
    if observation.schema != OBSERVATION_SCHEMA
        || observation.observation_id.is_nil()
        || observation.original_request_id != original.request_id
        || observation.generation != original.project.generation
        || observation.observed_revision < original.project.revision
        || observation.observed_revision
            > service
                .project(original.project.id)
                .map_err(storage_error)?
                .revision
        || observation.job_ref != job
        || observation.provider_generation != provider_generation
    {
        return Err(uncertain());
    }
    let prefix = recorded_observation_prefix(service, original, observation.observation_id)?;
    let status = completed(
        service,
        original,
        observation.observed_revision,
        &format!("{prefix}:status"),
        "driver.hyperframes.render.status",
        json!({"job_ref":job}),
    )?;
    let data = receipt_data(&status)?;
    if receipt_generation(&status)? != provider_generation
        || observed_state(data)? != observation.state
        || data.get("job_ref").and_then(Value::as_str) != Some(job.as_str())
        || data.get("fingerprint").and_then(Value::as_str) != Some(source.fingerprint.as_str())
    {
        return Err(uncertain());
    }
    let result = if observation.state == HyperframesJobState::Succeeded {
        Some(completed(
            service,
            original,
            observation.observed_revision,
            &format!("{prefix}:result"),
            "driver.hyperframes.render.result",
            json!({"job_ref":job}),
        )?)
    } else {
        None
    };
    let mut terminals = vec![&start, &status];
    if let Some(result) = &result {
        terminals.push(result);
    }
    require_dispatches(service, original, &job, &terminals)?;
    let evidence = if let Some(result) = &result {
        let data = receipt_data(result)?;
        if receipt_generation(result)? != provider_generation {
            return Err(uncertain());
        }
        Some(terminal_evidence(original, source, job, data)?)
    } else {
        None
    };
    if service
        .production_receipt_watermark(original.project.id)
        .map_err(storage_error)?
        != watermark
    {
        return Err(uncertain());
    }
    Ok(HyperframesJobReadback {
        observation: observation.clone(),
        evidence,
    })
}
impl ProductionCoordinator {
    /// One explicit observation, bounded to one status and (only after success)
    /// one result read. An unacknowledged start or changed provider stays unknown.
    pub async fn observe_original_hyperframes_job(
        &self,
        expected: &RevisionStamp,
        original: &HyperframesOriginalJob,
    ) -> NativeResult<HyperframesJobReadback> {
        let (source, job, start) = original_start(&self.service, original)?;
        if expected.resource != original.project.resource_key()
            || expected.generation != original.project.generation
            || self.client.connection().identity()? != original.connection_identity
        {
            return Err(uncertain());
        }
        require_dispatches(&self.service, original, &job, &[&start])?;
        let provider_generation = receipt_generation(&start)?;
        let id = Uuid::new_v4();
        let prefix = observation_prefix(original, id);
        let observed = self
            .execute(
                original.project.id,
                expected,
                &format!("{prefix}:status"),
                "driver.hyperframes.render.status",
                json!({"job_ref":job}),
                false,
            )
            .await
            .map_err(Error::uncertain)?;
        let data = response_data(&observed).map_err(Error::uncertain)?;
        if data.get("job_ref").and_then(Value::as_str) != Some(job.as_str())
            || data.get("fingerprint").and_then(Value::as_str) != Some(source.fingerprint.as_str())
        {
            return Err(uncertain());
        }
        let state = observed_state(data)?;
        // Validate the retained status provider before asking even for a result.
        let status = completed(
            &self.service,
            original,
            expected.revision,
            &format!("{prefix}:status"),
            "driver.hyperframes.render.status",
            json!({"job_ref":job}),
        )?;
        if receipt_generation(&status)? != provider_generation {
            return Err(uncertain());
        }
        if state == HyperframesJobState::Succeeded {
            self.execute(
                original.project.id,
                expected,
                &format!("{prefix}:result"),
                "driver.hyperframes.render.result",
                json!({"job_ref":job}),
                false,
            )
            .await
            .map_err(Error::uncertain)?;
        }
        read_recorded_hyperframes_job_observation(
            &self.service,
            original,
            &HyperframesJobObservation {
                schema: OBSERVATION_SCHEMA.into(),
                observation_id: id,
                original_request_id: original.request_id.clone(),
                generation: original.project.generation,
                observed_revision: expected.revision,
                job_ref: job,
                provider_generation,
                state,
            },
        )
    }
}
