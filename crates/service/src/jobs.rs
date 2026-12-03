#[path = "hyperframes_job_observation.rs"]
mod hyperframes_job_observation;

use crate::mlt_render_cancel::{
    MLT_CANCEL_PREFIX, MLT_RENDER_CANCEL, MLT_RENDER_PROVIDER, MltRenderCancellation,
    OriginalMltRender, original_mlt_render,
};
use motionwright_storage::ProductionReceipt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProductionJobState {
    Queued,
    Running,
    CancelRequested,
    Succeeded,
    Failed,
    Cancelled,
    OutcomeUnknown,
}

impl ProductionJobState {
    fn definitive_terminal(self) -> bool {
        matches!(self, Self::Succeeded | Self::Failed | Self::Cancelled)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProductionJobApplicability {
    Current,
    Stale,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProductionObservationState {
    Observed,
    FailedKnown,
    OutcomeUnknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProductionJobProgress {
    pub completed: u64,
    pub total: Option<u64>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProductionJobProjection {
    pub job_ref: String,
    pub provider: String,
    pub root_request_id: String,
    pub generation: Uuid,
    pub revision: u64,
    pub state: ProductionJobState,
    pub cancellation_requested: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub motion_cancellation_attempted: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub manim_cancellation_attempted: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub mlt_cancellation_attempted: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub mlt_cancellation_eligible: bool,
    pub applicability: ProductionJobApplicability,
    pub last_command: String,
    pub created_at: String,
    pub last_observed_at: String,
    pub local_observations: u64,
    pub provider_generation: Option<u64>,
    pub progress: Option<ProductionJobProgress>,
    pub artifact_available: bool,
    pub result_available: bool,
    pub last_observation: ProductionObservationState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mlt_closure: Option<crate::MltClosureProjection>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RenderCommand {
    Start,
    Status,
    Cancel,
    Result,
}

fn classify(command: &str) -> Option<(&'static str, RenderCommand)> {
    let provider = if command.starts_with("driver.motion-canvas.render.") {
        "driver:motion-canvas"
    } else if matches!(
        command,
        "driver.manim-community.render.start"
            | "driver.manim-community.static.render.start"
            | "driver.manim-community.editable.render.start"
            | "driver.manim-community.camera.render.start"
            | "driver.manim-community.graph.render.start"
            | "driver.manim-community.render.status"
            | "driver.manim-community.render.cancel"
            | "driver.manim-community.render.result"
    ) {
        "driver:manim-community"
    } else if command.starts_with("driver.hyperframes.render.") {
        "driver:hyperframes"
    } else if command.starts_with("driver.mlt-video.render.") {
        "driver:mlt-video"
    } else {
        return None;
    };
    let kind = if command.ends_with(".render.start") {
        RenderCommand::Start
    } else if command.ends_with(".render.status") {
        RenderCommand::Status
    } else if command.ends_with(".render.cancel") {
        RenderCommand::Cancel
    } else if command.ends_with(".render.result") {
        RenderCommand::Result
    } else {
        return None;
    };
    Some((provider, kind))
}

const MOTION_CANCEL: &str = "driver.motion-canvas.render.cancel";
const MOTION_START: &str = "driver.motion-canvas.render.start";
const MOTION_CANCEL_PREFIX: &str = "motion-canvas.cancel:";

const MANIM_CANCEL: &str = "driver.manim-community.render.cancel";
const MANIM_CANCEL_PREFIX: &str = "manim-community.cancel:";

fn is_bound_cancel_attempt(
    attempt: &ProductionReceipt,
    start: &ProductionReceipt,
    dispatch: &ProductionReceipt,
    job_ref: &str,
    provider: &str,
) -> bool {
    let prefix = match (provider, attempt.command.as_str()) {
        ("driver:motion-canvas", MOTION_CANCEL) if start.command == MOTION_START => {
            MOTION_CANCEL_PREFIX
        }
        ("driver:manim-community", MANIM_CANCEL)
            if classify(&start.command) == Some((provider, RenderCommand::Start)) =>
        {
            MANIM_CANCEL_PREFIX
        }
        (MLT_RENDER_PROVIDER, MLT_RENDER_CANCEL) => MLT_CANCEL_PREFIX,
        _ => return false,
    };
    let binding = &attempt.payload["provider_binding"];
    if provider == MLT_RENDER_PROVIDER {
        let Some(origin) = original_mlt_render(dispatch, start, job_ref) else {
            return false;
        };
        if binding["schema"].as_str() != Some("motionwright.provider-bound-mlt-render-cancel/1")
            || binding["provider"].as_str() != Some(provider)
            || serde_json::to_value(origin).ok().as_ref()
                != attempt.payload.get("mlt_cancel_origin")
        {
            return false;
        }
    }
    if provider == "driver:manim-community"
        && (binding["schema"].as_str() != Some("motionwright.provider-bound-manim-cancel/1")
            || binding["provider"].as_str() != Some(provider))
    {
        return false;
    }
    dispatch.command == start.command
        && dispatch.request_id == start.request_id
        && dispatch.request_sha256 == start.request_sha256
        && [attempt, dispatch].iter().all(|receipt| {
            receipt.project_id == start.project_id
                && receipt.generation == start.generation
                && receipt.revision == start.revision
        })
        && attempt.request_id == format!("{prefix}{}", dispatch.id)
        && attempt.payload.get("start_dispatch") == Some(&serde_json::json!(dispatch.id))
        && attempt.payload.get("start_request").and_then(Value::as_str)
            == Some(start.request_id.as_str())
        && attempt.payload.get("job_ref").and_then(Value::as_str) == Some(job_ref)
        && attempt.payload.get("mutation").and_then(Value::as_bool) == Some(true)
        && attempt.payload["connection"]
            .as_str()
            .is_some_and(|connection| {
                dispatch.payload["connection"].as_str() == Some(connection)
                    && attempt.payload["provider_binding"]["connection_identity"].as_str()
                        == Some(connection)
            })
        && start
            .payload
            .pointer("/result/execution/provenance/provider_generation")
            .and_then(Value::as_u64)
            .is_some_and(|generation| {
                attempt.payload["provider_binding"]["provider_generation"].as_u64()
                    == Some(generation)
            })
}

fn bound_cancel_outcome(
    receipt: &ProductionReceipt,
    intent: Option<&ProductionReceipt>,
    provider: &str,
) -> Result<bool, ()> {
    let intent = intent.ok_or(())?;
    if receipt.project_id != intent.project_id
        || receipt.generation != intent.generation
        || receipt.revision != intent.revision
        || receipt.request_sha256 != intent.request_sha256
        || [
            "job_ref",
            "provider_binding",
            "start_dispatch",
            "start_request",
            "connection",
            "mutation",
            "mlt_cancel_origin",
        ]
        .iter()
        .any(|key| receipt.payload.get(*key) != intent.payload.get(*key))
    {
        return Err(());
    }
    if receipt.stage != "completed" {
        return Ok(false);
    }
    let result = &receipt.payload["result"];
    let binding = &intent.payload["provider_binding"];
    if result["provenance_checked"].as_bool() != Some(true)
        || result
            .pointer("/execution/provenance/source")
            .and_then(Value::as_str)
            != Some("driver")
        || result
            .pointer("/execution/provenance/execution_provider")
            .and_then(Value::as_str)
            != Some(provider)
        || result
            .pointer("/execution/dry_run")
            .and_then(Value::as_bool)
            != Some(false)
        || !binding["binding_ref"].as_str().is_some_and(|reference| {
            result
                .pointer("/provider_bound/original/data/binding_ref")
                .and_then(Value::as_str)
                == Some(reference)
        })
    {
        return Err(());
    }
    if provider == MLT_RENDER_PROVIDER {
        let origin: OriginalMltRender =
            serde_json::from_value(intent.payload["mlt_cancel_origin"].clone()).map_err(|_| ())?;
        return match (
            receipt.payload["cancellation"].as_str(),
            origin.classify(&result["data"]),
        ) {
            (Some("requested"), Some(MltRenderCancellation::Requested)) => Ok(true),
            (Some("cancelled"), Some(MltRenderCancellation::Cancelled))
            | (Some("finished"), Some(MltRenderCancellation::Finished)) => Ok(false),
            _ => Err(()),
        };
    }
    let state = result.pointer("/data/state").and_then(Value::as_str);
    if provider == "driver:manim-community"
        && matches!(state, Some("cancelling" | "cancelled"))
        && result.pointer("/data/artifact") != Some(&Value::Null)
    {
        return Err(());
    }
    match (receipt.payload["cancellation"].as_str(), state) {
        (Some("requested"), Some("cancelling")) if provider == "driver:manim-community" => Ok(true),
        (Some("requested"), Some("queued" | "starting" | "rendering"))
            if provider == "driver:motion-canvas" =>
        {
            Ok(true)
        }
        (Some("cancelled"), Some("cancelled"))
        | (Some("finished"), Some("succeeded" | "failed")) => Ok(false),
        _ => Err(()),
    }
}

fn completed_wrapper(receipt: &ProductionReceipt) -> Option<&Value> {
    if receipt.stage != "completed" {
        return None;
    }
    receipt.payload.get("result")
}

fn driver_data(wrapper: &Value) -> &Value {
    wrapper.get("data").unwrap_or(wrapper)
}

fn job_ref_from_data(value: &Value) -> Option<&str> {
    value
        .get("job_ref")
        .and_then(Value::as_str)
        .or_else(|| value.get("job").and_then(Value::as_str))
        .or_else(|| value.pointer("/job/id").and_then(Value::as_str))
}

fn job_ref_from_receipt(receipt: &ProductionReceipt) -> Option<&str> {
    receipt
        .payload
        .get("job_ref")
        .and_then(Value::as_str)
        .or_else(|| {
            completed_wrapper(receipt)
                .map(driver_data)
                .and_then(job_ref_from_data)
        })
}

fn provider_job_ref<'a>(provider: &str, data: &'a Value) -> Option<&'a str> {
    if provider == "driver:mlt-video" {
        job_ref_from_data(data)
    } else {
        data.get("job_ref").and_then(Value::as_str)
    }
}

fn receipt_provider_matches(provider: &str, wrapper: Option<&Value>) -> bool {
    let observed = wrapper
        .and_then(|value| value.pointer("/execution/provenance/provider"))
        .and_then(Value::as_str);
    match provider {
        "driver:manim-community" | "driver:hyperframes" => observed == Some(provider),
        "driver:mlt-video" => observed.is_none_or(|value| value == provider),
        _ => true,
    }
}

fn state_from_data(value: &Value) -> Option<ProductionJobState> {
    let state = value
        .get("state")
        .and_then(Value::as_str)
        .or_else(|| value.pointer("/job/state").and_then(Value::as_str))?;
    match state {
        "queued" => Some(ProductionJobState::Queued),
        "starting" | "rendering" | "running" => Some(ProductionJobState::Running),
        "succeeded" | "completed" => Some(ProductionJobState::Succeeded),
        "failed" => Some(ProductionJobState::Failed),
        "cancelled" | "canceled" => Some(ProductionJobState::Cancelled),
        "unknown" | "outcome_unknown" => Some(ProductionJobState::OutcomeUnknown),
        _ => None,
    }
}

fn progress_from_data(value: &Value) -> Option<ProductionJobProgress> {
    let progress = value.get("progress")?;
    if progress.is_null() {
        return None;
    }
    let completed = progress.get("completed")?.as_u64()?;
    let total = progress.get("total").and_then(Value::as_u64);
    let message = progress
        .get("message")
        .and_then(Value::as_str)
        .map(str::to_owned);
    Some(ProductionJobProgress {
        completed,
        total,
        message,
    })
}

fn artifact_available(value: &Value) -> bool {
    value
        .get("artifact")
        .is_some_and(|artifact| !artifact.is_null())
        || value
            .get("artifacts")
            .and_then(Value::as_array)
            .is_some_and(|artifacts| !artifacts.is_empty())
}

fn provider_generation(wrapper: &Value) -> Option<u64> {
    wrapper
        .pointer("/execution/provenance/provider_generation")
        .and_then(Value::as_u64)
}

fn apply_observed_state(
    current: ProductionJobState,
    observed: ProductionJobState,
    cancellation_requested: bool,
) -> ProductionJobState {
    if current.definitive_terminal() {
        return current;
    }
    if observed.definitive_terminal() {
        return observed;
    }
    if observed == ProductionJobState::OutcomeUnknown {
        return ProductionJobState::OutcomeUnknown;
    }
    // A recovered read does not withdraw an acknowledged pending cancellation.
    if cancellation_requested || current == ProductionJobState::CancelRequested {
        ProductionJobState::CancelRequested
    } else {
        observed
    }
}

#[cfg(test)]
pub(crate) fn derive_production_jobs(
    receipts: &[ProductionReceipt],
    current_generation: Uuid,
    current_revision: u64,
    limit: usize,
) -> Vec<ProductionJobProjection> {
    let mut jobs = derive_production_jobs_all(receipts, current_generation, current_revision);
    jobs.truncate(limit.clamp(1, 64));
    jobs
}

/// Full locally persisted projection for snapshot-consistent Native SDK
/// enumeration, separate from the unchanged bounded latest-window UI API.
/// The caller supplies the complete snapshot in ascending durable commit order.
/// UUIDs and display timestamps never establish observation authority.
pub(crate) fn derive_production_jobs_all(
    receipts_in_commit_order: &[ProductionReceipt],
    current_generation: Uuid,
    current_revision: u64,
) -> Vec<ProductionJobProjection> {
    // The original acknowledged start is an authority boundary. Each
    // provider/stamp/reference gets one original; a second start makes that
    // lineage ambiguous. Old 256-row UI windows are not authority.
    type JobScope = (String, String, Uuid, u64);
    let mut acknowledged_starts: BTreeMap<JobScope, Vec<(Option<u64>, &ProductionReceipt)>> =
        BTreeMap::new();
    for receipt in receipts_in_commit_order {
        let Some((provider, RenderCommand::Start)) = classify(&receipt.command) else {
            continue;
        };
        if receipt.stage != "completed" {
            continue;
        }
        let Some(wrapper) = completed_wrapper(receipt) else {
            continue;
        };
        let Some(job_ref) =
            provider_job_ref(provider, driver_data(wrapper)).filter(|value| !value.is_empty())
        else {
            continue;
        };
        // Require the observed provider generation for MLT, Manim and
        // HyperFrames. Legacy MLT receipts can omit the provider name.
        if !receipt_provider_matches(provider, Some(wrapper))
            || (provider != "driver:motion-canvas" && provider_generation(wrapper).is_none())
        {
            continue;
        }
        acknowledged_starts
            .entry((
                provider.to_owned(),
                job_ref.to_owned(),
                receipt.generation,
                receipt.revision,
            ))
            .or_default()
            .push((provider_generation(wrapper), receipt));
    }

    let original_observations =
        hyperframes_job_observation::OriginalObservations::new(receipts_in_commit_order);
    let mut jobs: BTreeMap<(String, Uuid, u64, String), (usize, ProductionJobProjection)> =
        BTreeMap::new();
    let mut observed_starts = BTreeSet::new();
    let mut render_start_intents = BTreeMap::new();
    let mut acknowledged_mlt_pairs = BTreeMap::new();
    let mut render_cancel_intents = BTreeMap::new();
    for (position, receipt) in receipts_in_commit_order.iter().enumerate() {
        let Some((provider, kind)) = classify(&receipt.command) else {
            continue;
        };
        let typed_cancel = (receipt.command == MOTION_CANCEL
            && receipt.request_id.starts_with(MOTION_CANCEL_PREFIX))
            || (receipt.command == MANIM_CANCEL
                && receipt.request_id.starts_with(MANIM_CANCEL_PREFIX))
            || (receipt.command == MLT_RENDER_CANCEL
                && receipt.request_id.starts_with(MLT_CANCEL_PREFIX));
        if receipt.stage == "dispatching" {
            if matches!(
                provider,
                "driver:motion-canvas" | "driver:manim-community" | MLT_RENDER_PROVIDER
            ) && matches!(kind, RenderCommand::Start)
            {
                render_start_intents
                    .insert((receipt.project_id, receipt.request_id.as_str()), receipt);
            } else if typed_cancel
                && let Some(job_ref) = job_ref_from_receipt(receipt)
                && let Some(start) = acknowledged_starts
                    .get(&(
                        provider.to_owned(),
                        job_ref.to_owned(),
                        receipt.generation,
                        receipt.revision,
                    ))
                    .filter(|roots| roots.len() == 1)
                    .map(|roots| roots[0].1)
                && (provider != MLT_RENDER_PROVIDER
                    || acknowledged_mlt_pairs.contains_key(&start.id))
                && let Some(dispatch) =
                    render_start_intents.get(&(start.project_id, start.request_id.as_str()))
                && let Some((_, job)) = jobs.get_mut(&(
                    provider.to_owned(),
                    receipt.generation,
                    receipt.revision,
                    job_ref.to_owned(),
                ))
                && job.root_request_id == start.request_id
                && is_bound_cancel_attempt(receipt, start, dispatch, job_ref, provider)
            {
                if provider == "driver:manim-community" {
                    job.manim_cancellation_attempted = true;
                } else if provider == MLT_RENDER_PROVIDER {
                    job.mlt_cancellation_attempted = true;
                } else {
                    job.motion_cancellation_attempted = true;
                }
                job.last_observation = ProductionObservationState::OutcomeUnknown;
                if !job.state.definitive_terminal() {
                    job.state = ProductionJobState::OutcomeUnknown;
                }
                render_cancel_intents
                    .insert((receipt.project_id, receipt.request_id.as_str()), receipt);
            }
            continue;
        }
        let Some(job_ref) = job_ref_from_receipt(receipt).map(str::to_owned) else {
            continue;
        };
        if provider == MLT_RENDER_PROVIDER
            && matches!(kind, RenderCommand::Start)
            && let Some(dispatch) =
                render_start_intents.get(&(receipt.project_id, receipt.request_id.as_str()))
            && let Some(origin) = original_mlt_render(dispatch, receipt, &job_ref)
        {
            acknowledged_mlt_pairs.insert(receipt.id, origin);
        }

        let observation_source = original_observations.source_revision(receipt, position);
        let source_revision = match observation_source {
            Some(Ok(revision)) => revision,
            _ => receipt.revision,
        };
        let wrapper = completed_wrapper(receipt);
        let data = wrapper.map(driver_data);
        // An explicitly bound read keeps its original source revision. Other
        // observations still require the exact original provider and stamp.
        let original = acknowledged_starts.get(&(
            provider.to_owned(),
            job_ref.clone(),
            receipt.generation,
            source_revision,
        ));
        let ambiguous_original = original.is_none_or(|roots| roots.len() != 1);
        let original_start = original
            .filter(|roots| roots.len() == 1)
            .and_then(|roots| roots.first())
            .map(|(_, start)| *start);
        let requested = receipt.payload.get("job_ref");
        let requested_matches = match requested {
            Some(value) => value.as_str() == Some(job_ref.as_str()),
            // Older MLT receipts retain the returned job without this redundant
            // field. They still need the acknowledged start and its generation.
            None => provider == "driver:mlt-video",
        };
        let foreign_returned_job = receipt.stage == "completed"
            && !matches!(kind, RenderCommand::Start)
            && (!requested_matches
                || data.and_then(|view| provider_job_ref(provider, view))
                    != Some(job_ref.as_str()));
        let foreign_provider =
            receipt.stage == "completed" && !receipt_provider_matches(provider, wrapper);
        let provider_generation_drift = receipt.stage == "completed"
            && original
                .and_then(|roots| roots.first())
                .and_then(|(generation, _)| *generation)
                .is_some_and(|expected| wrapper.and_then(provider_generation) != Some(expected));
        let foreign_manim_plan = provider == "driver:manim-community"
            && receipt.stage == "completed"
            && !matches!(kind, RenderCommand::Start)
            && original_start
                .and_then(completed_wrapper)
                .map(driver_data)
                .is_some_and(|start| {
                    ["plan_sha256", "profile", "source_file"]
                        .into_iter()
                        .any(|key| {
                            start.get(key).is_some_and(|expected| {
                                data.and_then(|value| value.get(key)) != Some(expected)
                            })
                        })
                });
        let foreign_mlt_observation = provider == MLT_RENDER_PROVIDER
            && receipt.stage == "completed"
            && matches!(kind, RenderCommand::Status | RenderCommand::Result)
            && original_start
                .and_then(|start| acknowledged_mlt_pairs.get(&start.id))
                .is_some_and(|origin| {
                    !data.is_some_and(|observed| origin.matches_observation(observed))
                });
        let bound_cancellation = if typed_cancel {
            bound_cancel_outcome(
                receipt,
                render_cancel_intents
                    .get(&(receipt.project_id, receipt.request_id.as_str()))
                    .copied(),
                provider,
            )
        } else {
            Ok(false)
        };
        let unbound_observation = bound_cancellation.is_err()
            || matches!(observation_source, Some(Err(())))
            || ambiguous_original
            || foreign_returned_job
            || foreign_provider
            || foreign_manim_plan
            || foreign_mlt_observation
            || provider_generation_drift;
        let manim_cancelling = provider == "driver:manim-community"
            && data
                .and_then(|value| value.get("state"))
                .and_then(Value::as_str)
                == Some("cancelling");
        let cancellation_requested = !unbound_observation
            && (bound_cancellation == Ok(true)
                || manim_cancelling
                || data
                    .and_then(|value| value.get("cancellation_requested"))
                    .and_then(Value::as_bool)
                    .unwrap_or(false));
        let observed_state = if unbound_observation {
            Some(ProductionJobState::OutcomeUnknown)
        } else if manim_cancelling {
            Some(ProductionJobState::CancelRequested)
        } else {
            data.and_then(state_from_data).or_else(|| {
                if receipt.stage == "outcome_unknown" {
                    Some(ProductionJobState::OutcomeUnknown)
                } else {
                    None
                }
            })
        };

        // A status/result can be persisted before the original start ACK.
        // Its request must never become the root of the admitted mutation.
        let root_receipt = original_start.unwrap_or(receipt);
        let late_start_ack = matches!(kind, RenderCommand::Start)
            && original_start.is_some_and(|start| observed_starts.contains(&start.id));
        if !matches!(kind, RenderCommand::Start)
            && let Some(start) = original_start
        {
            observed_starts.insert(start.id);
        }

        let (last_position, entry) = jobs
            .entry((
                provider.to_owned(),
                receipt.generation,
                source_revision,
                job_ref.clone(),
            ))
            .or_insert_with(|| {
                let initial_state = observed_state.unwrap_or(ProductionJobState::OutcomeUnknown);
                (
                    position,
                    ProductionJobProjection {
                        job_ref: job_ref.clone(),
                        provider: provider.to_owned(),
                        root_request_id: root_receipt.request_id.clone(),
                        generation: receipt.generation,
                        revision: source_revision,
                        state: initial_state,
                        cancellation_requested,
                        motion_cancellation_attempted: false,
                        manim_cancellation_attempted: false,
                        mlt_cancellation_attempted: false,
                        mlt_cancellation_eligible: false,
                        applicability: ProductionJobApplicability::Current,
                        last_command: receipt.command.clone(),
                        created_at: root_receipt.created_at.clone(),
                        last_observed_at: receipt.created_at.clone(),
                        local_observations: 0,
                        provider_generation: None,
                        progress: None,
                        artifact_available: false,
                        result_available: false,
                        last_observation: ProductionObservationState::Observed,
                        mlt_closure: None,
                    },
                )
            });

        // Rank by the same accepted observation that updates metadata below,
        // including observations deliberately recorded as uncertain.
        *last_position = position;
        entry.last_command = receipt.command.clone();
        entry.last_observed_at = receipt.created_at.clone();
        entry.local_observations = entry.local_observations.saturating_add(1);
        if unbound_observation {
            entry.last_observation = ProductionObservationState::OutcomeUnknown;
            if !entry.state.definitive_terminal() {
                entry.state = ProductionJobState::OutcomeUnknown;
            }
            // Do not transfer the forged status, progress, generation,
            // cancellation or artifact flags into a verified job projection.
            continue;
        }

        match receipt.stage.as_str() {
            "completed" => {
                entry.last_observation = ProductionObservationState::Observed;
                entry.cancellation_requested |= cancellation_requested;
                if let Some(state) = observed_state {
                    let state = if matches!(kind, RenderCommand::Cancel)
                        && cancellation_requested
                        && !state.definitive_terminal()
                    {
                        ProductionJobState::CancelRequested
                    } else {
                        state
                    };
                    // A delayed admission ACK is not a fresh status read.
                    // Valid terminal evidence may close an active/unknown job.
                    if !late_start_ack || state.definitive_terminal() {
                        entry.state =
                            apply_observed_state(entry.state, state, entry.cancellation_requested);
                    }
                }
                if let Some(wrapper) = wrapper {
                    entry.provider_generation =
                        provider_generation(wrapper).or(entry.provider_generation);
                }
                if let Some(data) = data {
                    if !late_start_ack || entry.progress.is_none() {
                        entry.progress =
                            progress_from_data(data).or_else(|| entry.progress.clone());
                    }
                    // A cancellation may race a successful render. Require an
                    // original status/result to advertise artifact availability.
                    if !matches!(provider, "driver:manim-community" | MLT_RENDER_PROVIDER)
                        || kind != RenderCommand::Cancel
                    {
                        entry.artifact_available |= artifact_available(data);
                    }
                }
                if matches!(kind, RenderCommand::Result)
                    || (provider == "driver:hyperframes"
                        && kind == RenderCommand::Status
                        && data.is_some_and(|data| {
                            hyperframes_job_observation::terminal_status_has_result(receipt, data)
                        }))
                {
                    entry.result_available = true;
                }
            }
            "failed_known" => {
                entry.last_observation = ProductionObservationState::FailedKnown;
                // A failed read-only status/result call proves only that the
                // *observation* failed. It cannot prove a previously started
                // render has stopped. In particular, an inactive provider
                // generation must never leave a stale "running" label as
                // a confirmed current job state, or invent FAILED/SUCCESS.
                if matches!(kind, RenderCommand::Status | RenderCommand::Result)
                    && !entry.state.definitive_terminal()
                {
                    entry.state = ProductionJobState::OutcomeUnknown;
                }
            }
            "outcome_unknown" => {
                entry.last_observation = ProductionObservationState::OutcomeUnknown;
                entry.state = if entry.state.definitive_terminal() {
                    entry.state
                } else {
                    ProductionJobState::OutcomeUnknown
                };
            }
            _ => continue,
        }
    }

    let mlt_closures = crate::mlt_cleanup::MltClosures::new(receipts_in_commit_order);
    for (_, job) in jobs.values_mut() {
        job.mlt_closure = mlt_closures.for_job(job);
        if job.provider == MLT_RENDER_PROVIDER
            && job.generation == current_generation
            && job.revision == current_revision
            && !job.mlt_cancellation_attempted
            && !job.cancellation_requested
            && matches!(
                job.state,
                ProductionJobState::Queued | ProductionJobState::Running
            )
        {
            job.mlt_cancellation_eligible = acknowledged_starts
                .get(&(
                    job.provider.clone(),
                    job.job_ref.clone(),
                    job.generation,
                    job.revision,
                ))
                .filter(|starts| starts.len() == 1)
                .and_then(|starts| starts.first())
                .map(|(_, start)| *start)
                .is_some_and(|start| {
                    start.request_id == job.root_request_id
                        && acknowledged_mlt_pairs.contains_key(&start.id)
                });
        }
        job.applicability =
            if job.generation == current_generation && job.revision == current_revision {
                ProductionJobApplicability::Current
            } else {
                ProductionJobApplicability::Stale
            };
    }

    let mut jobs: Vec<_> = jobs.into_values().collect();
    jobs.sort_by_key(|(position, _)| std::cmp::Reverse(*position));
    jobs.into_iter().map(|(_, job)| job).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn receipt(
        generation: Uuid,
        revision: u64,
        request_id: &str,
        command: &str,
        stage: &str,
        payload: Value,
        created_at: &str,
    ) -> ProductionReceipt {
        ProductionReceipt {
            id: Uuid::now_v7(),
            project_id: Uuid::nil(),
            generation,
            revision,
            request_id: request_id.into(),
            request_sha256: "ab".repeat(32),
            command: command.into(),
            stage: stage.into(),
            payload,
            created_at: created_at.into(),
        }
    }

    fn wrapped_job(job: &str, state: &str, cancellation_requested: bool) -> Value {
        json!({
            "result": {
                "data": {
                    "job": job,
                    "state": state,
                    "cancellation_requested": cancellation_requested
                },
                "execution": {
                    "provenance": {
                        "provider_generation": 7
                    }
                }
            }
        })
    }

    #[test]
    fn mlt_closure_restores_only_the_original_attempt_in_commit_order() {
        use crate::MltCloseDisposition;
        use sha2::{Digest, Sha256};
        let generation = Uuid::now_v7();
        let revision = 7;
        let time = "2026-10-12T18:00:00Z";
        let start_request = "take:mlt:render-start";
        let result_request = "take:mlt:render-result";
        let start_command = "driver.mlt-video.render.start";
        let result_command = "driver.mlt-video.render.result";
        let source = json!({
            "schema":"motionwright.mlt-timeline-source/1",
            "connection_identity":"d".repeat(64),"project_ref":format!("video:{}", "a".repeat(32)),
            "job":"render:take","provider_generation":7,"profile":"lossless-video-only",
            "semantic_revision":"a".repeat(64), "output":"original.mkv",
        });
        let start_intent = receipt(
            generation,
            revision,
            start_request,
            start_command,
            "dispatching",
            json!({"connection":source["connection_identity"],"mutation":true}),
            time,
        );
        let mut response = wrapped_job("render:take", "running", false);
        response["result"]["data"]["project_revision"] = source["semantic_revision"].clone();
        response["result"]["data"]["output"] = source["output"].clone();
        response["result"]["data"]["profile"] = source["profile"].clone();
        response["result"]["provenance_checked"] = json!(true);
        response["result"]["execution"] = json!({
            "dry_run":false,"backend":"driver:mlt-video","provenance":{
                "provider":"driver:mlt-video","execution_provider":"driver:mlt-video",
                "source":"driver","untrusted_metadata":true,"provider_generation":7,"descriptor_sha256":"b".repeat(64),
            },
        });
        let start = receipt(
            generation,
            revision,
            start_request,
            start_command,
            "completed",
            response.clone(),
            time,
        );
        let mut result_intent = receipt(
            generation,
            revision,
            result_request,
            result_command,
            "dispatching",
            json!({"connection":source["connection_identity"],"job_ref":"render:take",
                "mlt_timeline_source":source,"mutation":false}),
            time,
        );
        result_intent.request_sha256 = hex::encode(Sha256::digest(
            serde_json::to_vec(&(result_command, json!({"job":"render:take"}))).unwrap(),
        ));
        let mut result = result_intent.clone();
        result.id = Uuid::now_v7();
        result.stage = "completed".into();
        response["result"]["data"]["state"] = json!("succeeded");
        response["result"]["data"]["error"] = Value::Null;
        response["result"]["data"]["artifact"] = json!({
            "root":"output","path":"original.mkv","sha256":"c".repeat(64),"bytes":14,
        });
        result.payload["result"] = response["result"].clone();

        let stamp = motionwright_domain::RevisionStamp {
            resource: format!("project:{}", Uuid::nil()),
            generation,
            revision,
        };
        let canonical = crate::retained_mlt_close(
            Uuid::nil(),
            &stamp,
            start_request,
            &[&start_intent, &start],
            &[&result_intent, &result],
        )
        .unwrap();
        let mut intent = receipt(
            generation,
            revision,
            &canonical.request_id,
            "driver.mlt-video.project.close",
            "dispatching",
            json!({
                "mutation":true,"result_receipt":result.id,"start_request":start_request,"native_source":source,
            }),
            time,
        );
        intent.request_sha256 = canonical.request_sha256;
        intent.payload["provider_binding"] =
            json!({"provider_generation":7,"binding_ref":"fixture-binding"});
        let mut done = intent.clone();
        done.id = Uuid::nil(); // The terminal follows the intent only in SQLite order.
        done.stage = "completed".into();
        let core_exec = json!({"policy_decision":"allow_after_confirmation","dry_run":false});
        let driver_exec = json!({"policy_decision":"allow_after_confirmation","dry_run":false,
            "provenance":{"provider":"driver:mlt-video","provider_generation":7}});
        let outer_id = "a".repeat(32);
        let inner_id = "b".repeat(32);
        let core_data = json!({"binding_ref":"fixture-binding","result":{
            "request_id":inner_id,"ok":true,"command":"driver.mlt-video.project.close",
            "data":{"closed":true},"execution":driver_exec,
        }});
        done.payload["result"] = json!({
            "data":{"closed":true},"execution":driver_exec,"provenance_checked":true,
            "provider_bound":{"outer_request_id":outer_id,"inner_request_id":inner_id,"original":{
                "data":core_data,"execution":core_exec,"provenance_checked":true,
                "original_envelope":{"request_id":outer_id,"command":"providers.execute_bound","ok":true,
                    "data":core_data,"execution":core_exec}
            }},
        });

        let incomplete =
            derive_production_jobs_all(&[start.clone(), result.clone()], generation, revision);
        assert!(incomplete[0].mlt_closure.is_none());
        let prefix = [start_intent, start, result_intent, result];
        let mut project = motionwright_domain::Project::new("MLT lifetime fixture").unwrap();
        project.id = Uuid::nil();
        project.generation = generation;
        project.revision = revision;
        let inventory = |log: &[ProductionReceipt], project: &motionwright_domain::Project| {
            let watermark = motionwright_storage::ProductionReceiptWatermark {
                count: log.len() as u64,
                latest_id: log.last().map(|receipt| receipt.id),
            };
            serde_json::to_value(
                crate::mlt_cleanup::derive_mlt_cleanup_inventory(project, &watermark, log).unwrap(),
            )
            .unwrap()
        };
        let status = |tail: &[ProductionReceipt]| {
            let log = prefix.iter().chain(tail).cloned().collect::<Vec<_>>();
            let disposition = derive_production_jobs_all(&log, generation, revision)[0]
                .mlt_closure
                .unwrap()
                .disposition;
            let report = inventory(&log, &project);
            let closed = disposition == Some(MltCloseDisposition::Closed);
            assert_eq!(report["foreground_cleanup_consent_obtained"], closed);
            assert_eq!(report["verified_native_project_cleanup"], closed);
            assert_eq!(report["native_provider_liveness_verified"], false);
            assert_eq!(report["automatic_destructive_cleanup_allowed"], false);
            if closed {
                assert_eq!(
                    report["confirmed_foreground_closures"],
                    json!({
                        "current_revision":1, "historical":0
                    })
                );
            } else {
                assert!(report.get("confirmed_foreground_closures").is_none());
            }
            disposition
        };
        assert_eq!(status(&[]), None);
        assert_eq!(
            status(std::slice::from_ref(&intent)),
            Some(MltCloseDisposition::OutcomeUnknown)
        );
        assert_eq!(
            status(std::slice::from_ref(&done)),
            Some(MltCloseDisposition::OutcomeUnknown)
        );
        assert_eq!(
            status(&[intent.clone(), done.clone()]),
            Some(MltCloseDisposition::Closed)
        );
        let historical_log = prefix
            .iter()
            .chain([&intent, &done])
            .cloned()
            .collect::<Vec<_>>();
        let mut later = project.clone();
        later.revision += 1;
        let historical = inventory(&historical_log, &later);
        assert_eq!(
            historical["confirmed_foreground_closures"],
            json!({"current_revision":0, "historical":1})
        );
        // Reopening SQLite must recover the same proof in durable commit order.
        let directory = tempfile::tempdir().unwrap();
        let db = directory.path().join("mlt-confirmed-close.sqlite3");
        let service = crate::StudioService::open(&db).unwrap();
        let saved = service.create_project("Retained close").unwrap();
        let append = |row: &ProductionReceipt| {
            service
                .append_production_receipt(motionwright_storage::ProductionReceiptInput {
                    project_id: saved.id,
                    generation: saved.generation,
                    revision: saved.revision,
                    request_id: row.request_id.clone(),
                    request_sha256: row.request_sha256.clone(),
                    command: row.command.clone(),
                    stage: row.stage.clone(),
                    payload: row.payload.clone(),
                })
                .unwrap()
        };
        let [
            saved_start_intent,
            saved_start,
            saved_result_intent,
            saved_result,
        ] = prefix.each_ref().map(append);
        let retained = crate::retained_mlt_close(
            saved.id,
            &saved.stamp(),
            start_request,
            &[&saved_start_intent, &saved_start],
            &[&saved_result_intent, &saved_result],
        )
        .unwrap();
        for row in [&intent, &done] {
            let mut rebound = row.clone();
            rebound.request_id.clone_from(&retained.request_id);
            rebound.request_sha256.clone_from(&retained.request_sha256);
            rebound.payload["result_receipt"] = json!(saved_result.id);
            append(&rebound);
        }
        drop(service);
        let reopened = crate::StudioService::open(&db).unwrap();
        let report = reopened
            .mlt_cleanup_inventory_snapshot(saved.id, saved.generation, saved.revision)
            .unwrap();
        assert_eq!(
            report.confirmed_foreground_closures,
            Some(crate::MltConfirmedClosures {
                current_revision: 1,
                historical: 0
            })
        );

        let mut retryable_intent = intent.clone();
        let mut unavailable = done.clone();
        unavailable.stage = "failed_known".into();
        unavailable.payload["error"] = json!({"code":"ConsentRequired"});
        unavailable
            .payload
            .as_object_mut()
            .unwrap()
            .remove("result");
        let attempt_id = Uuid::now_v7();
        for receipt in [&mut retryable_intent, &mut unavailable] {
            receipt.payload["closure_attempt_id"] = json!(attempt_id);
        }
        let observe = |terminal: &ProductionReceipt| {
            let log = prefix
                .iter()
                .chain([&retryable_intent, terminal])
                .cloned()
                .collect::<Vec<_>>();
            derive_production_jobs_all(&log, generation, revision)[0]
                .mlt_closure
                .unwrap()
        };
        let retryable = observe(&unavailable);
        assert_eq!(
            retryable.disposition,
            Some(MltCloseDisposition::ConfirmationUnavailable)
        );
        assert_eq!(retryable.retryable_attempt_id, Some(attempt_id));
        let mut other_binding = unavailable.clone();
        other_binding.payload["provider_binding"]["binding_ref"] = json!("other-binding");
        let foreign_binding = observe(&other_binding);
        assert_eq!(
            foreign_binding.disposition,
            Some(MltCloseDisposition::OutcomeUnknown)
        );
        assert_eq!(foreign_binding.retryable_attempt_id, None);

        unavailable.payload["closure_attempt_id"] = json!(Uuid::now_v7());
        let foreign_terminal = observe(&unavailable);
        assert_eq!(
            foreign_terminal.disposition,
            Some(MltCloseDisposition::OutcomeUnknown)
        );
        assert_eq!(foreign_terminal.retryable_attempt_id, None);

        let mut different_binding = intent.clone();
        different_binding.payload["provider_binding"]["binding_ref"] = json!("other-binding");
        assert_eq!(
            status(&[different_binding, done.clone()]),
            Some(MltCloseDisposition::OutcomeUnknown)
        );

        let mut contradictory = done.clone();
        contradictory.payload["result"]["provider_bound"]["original"]["data"]["result"]["ok"] =
            json!(false);
        assert_eq!(
            status(&[intent.clone(), contradictory]),
            Some(MltCloseDisposition::OutcomeUnknown)
        );
        let mut duplicate = done.clone();
        duplicate.id = Uuid::now_v7();
        assert_eq!(
            status(&[intent.clone(), done.clone(), duplicate]),
            Some(MltCloseDisposition::OutcomeUnknown)
        );
        let mut refused = done.clone();
        refused.stage = "failed_known".into();
        refused.payload["error"] = json!({"code":"PolicyDenied","operator_refused":true});
        let mut unauthorized_retry = intent.clone();
        unauthorized_retry.request_id = format!("{}:after:{}", intent.request_id, refused.id);
        assert_eq!(
            status(&[intent.clone(), refused, unauthorized_retry]),
            Some(MltCloseDisposition::Refused)
        );
        let mut arbitrary = done.clone();
        arbitrary.request_id = "foreign-close-request".into();
        assert_eq!(status(std::slice::from_ref(&arbitrary)), None);
        let mut foreign = done.clone();
        foreign.payload["native_source"]["job"] = json!("render:foreign");
        assert_eq!(
            status(&[intent.clone(), foreign]),
            Some(MltCloseDisposition::OutcomeUnknown)
        );
        done.payload["result"]["provider_bound"]["original"]["execution"]["policy_decision"] =
            json!("allow");
        assert_eq!(
            status(&[intent, done]),
            Some(MltCloseDisposition::OutcomeUnknown)
        );
    }

    #[test]
    fn provider_generation_loss_after_timeout_must_not_report_running_failed_or_success() {
        let generation = Uuid::now_v7();
        let receipts = vec![
            receipt(
                generation,
                7,
                "original-render-start",
                "driver.motion-canvas.render.start",
                "completed",
                json!({"result": {"data": {"job_ref":"mc:original","state":"queued"}}}),
                "2026-10-09T01:00:00Z",
            ),
            receipt(
                generation,
                7,
                "status-observed-running",
                "driver.motion-canvas.render.status",
                "completed",
                json!({"job_ref":"mc:original","result": {"data": {"job_ref":"mc:original","state":"rendering"}}}),
                "2026-10-09T01:00:02Z",
            ),
            receipt(
                generation,
                7,
                "status-timeout",
                "driver.motion-canvas.render.status",
                "outcome_unknown",
                json!({"job_ref":"mc:original","error":{"code":"Timeout","outcome_known":false}}),
                "2026-10-09T01:00:04Z",
            ),
            receipt(
                generation,
                7,
                "status-provider-inactive",
                "driver.motion-canvas.render.status",
                "failed_known",
                json!({"job_ref":"mc:original","error":{"code":"Unavailable","message":"Provider capability generation is inactive","outcome_known":true}}),
                "2026-10-09T01:00:05Z",
            ),
        ];
        let jobs = derive_production_jobs(&receipts, generation, 7, 10);
        assert_eq!(jobs.len(), 1);
        let job = &jobs[0];
        assert_eq!(job.job_ref, "mc:original");
        assert_eq!(job.state, ProductionJobState::OutcomeUnknown);
        assert_eq!(
            job.last_observation,
            ProductionObservationState::FailedKnown
        );
        assert!(!job.artifact_available);
        assert!(!job.result_available);
        assert_eq!(job.local_observations, 4);
        assert_eq!(job.root_request_id, "original-render-start");

        let no_timeout = derive_production_jobs(
            &[
                receipts[0].clone(),
                receipts[1].clone(),
                receipts[3].clone(),
            ],
            generation,
            7,
            10,
        );
        assert_eq!(no_timeout[0].state, ProductionJobState::OutcomeUnknown);

        // Only an actual, later canonical job-result observation can prove
        // native SUCCESS; a status timeout/provider crash never can.
        let mut recovered = receipts;
        recovered.push(receipt(
            generation,
            7,
            "original-render-result",
            "driver.motion-canvas.render.result",
            "completed",
            json!({"job_ref":"mc:original","result": {"data": {"job_ref":"mc:original","state":"succeeded",
                "artifact":{"manifest":"verified-canonical-frame-manifest"}}}}),
            "2026-10-09T01:00:06Z",
        ));
        let reconciled = derive_production_jobs(&recovered, generation, 7, 10);
        assert_eq!(reconciled[0].state, ProductionJobState::Succeeded);
        assert_eq!(
            reconciled[0].last_observation,
            ProductionObservationState::Observed
        );
        assert!(reconciled[0].result_available);
    }

    #[test]
    fn mlt_jobs_require_the_original_start_and_provider_generation() {
        let generation = Uuid::now_v7();
        let time = "2026-10-05T01:00:00Z";
        let start = receipt(
            generation,
            4,
            "original-start",
            "driver.mlt-video.render.start",
            "completed",
            wrapped_job("render:original", "running", false),
            time,
        );
        let mut completed = wrapped_job("render:original", "succeeded", false);
        completed["job_ref"] = json!("render:original");
        completed["result"]["data"]["artifact"] = json!({"path": "original.mkv"});
        let result = receipt(
            generation,
            4,
            "read-original-result",
            "driver.mlt-video.render.result",
            "completed",
            completed,
            time,
        );
        let mut later_generation = result.clone();
        later_generation.payload["result"]["execution"]["provenance"]["provider_generation"] =
            json!(8);
        let mut foreign_job = result.clone();
        foreign_job.payload["result"]["data"]["job"] = json!("render:foreign");
        let mut unqualified_start = start.clone();
        unqualified_start.payload["result"]["execution"]["provenance"] = json!({});
        for receipts in [
            vec![result.clone()],
            vec![start.clone(), later_generation],
            vec![start.clone(), foreign_job],
            vec![unqualified_start, result.clone()],
        ] {
            let jobs = derive_production_jobs(&receipts, generation, 4, 16);
            assert_eq!(jobs.len(), 1);
            assert_eq!(jobs[0].state, ProductionJobState::OutcomeUnknown);
            assert!(!jobs[0].artifact_available);
            assert!(!jobs[0].result_available);
        }

        let jobs = derive_production_jobs(&[start, result], generation, 4, 16);
        assert_eq!(jobs[0].root_request_id, "original-start");
        assert_eq!(jobs[0].state, ProductionJobState::Succeeded);
        assert!(jobs[0].result_available);
    }

    #[test]
    fn cancellation_request_is_not_reported_as_confirmed_cancellation() {
        let generation = Uuid::now_v7();
        let receipts = vec![
            receipt(
                generation,
                4,
                "start",
                "driver.mlt-video.render.start",
                "completed",
                wrapped_job("job-1", "running", false),
                "2026-10-05T01:00:00Z",
            ),
            receipt(
                generation,
                4,
                "cancel",
                "driver.mlt-video.render.cancel",
                "completed",
                wrapped_job("job-1", "running", true),
                "2026-10-05T01:00:01Z",
            ),
        ];
        let jobs = derive_production_jobs(&receipts, generation, 4, 16);
        assert_eq!(jobs[0].state, ProductionJobState::CancelRequested);
        assert!(jobs[0].cancellation_requested);
        assert_eq!(jobs[0].provider_generation, Some(7));
        assert_eq!(jobs[0].applicability, ProductionJobApplicability::Current);
    }

    #[test]
    fn definitive_terminal_state_cannot_be_resurrected_by_late_running_observation() {
        let generation = Uuid::now_v7();
        let receipts = vec![
            receipt(
                generation,
                3,
                "start",
                "driver.motion-canvas.render.start",
                "completed",
                json!({"result":{"data":{"job_ref":"mc-1","state":"running"}}}),
                "2026-10-05T01:00:00Z",
            ),
            receipt(
                generation,
                3,
                "result",
                "driver.motion-canvas.render.result",
                "completed",
                json!({"job_ref":"mc-1","result":{"data":{"job_ref":"mc-1","state":"succeeded","artifact":{"manifest":"frames.json"}}}}),
                "2026-10-05T01:00:02Z",
            ),
            receipt(
                generation,
                3,
                "late-status",
                "driver.motion-canvas.render.status",
                "completed",
                json!({"job_ref":"mc-1","result":{"data":{"job_ref":"mc-1","state":"running"}}}),
                "2026-10-05T01:00:03Z",
            ),
        ];
        let jobs = derive_production_jobs(&receipts, generation, 4, 16);
        assert_eq!(jobs[0].state, ProductionJobState::Succeeded);
        assert_eq!(jobs[0].applicability, ProductionJobApplicability::Stale);
        assert!(jobs[0].result_available);
        assert!(jobs[0].artifact_available);
    }

    #[test]
    fn orphan_motion_result_cannot_prove_success_without_acknowledged_start() {
        let generation = Uuid::now_v7();
        let result = receipt(
            generation,
            8,
            "orphan-result",
            "driver.motion-canvas.render.result",
            "completed",
            json!({"job_ref":"mc:orphan","result":{"data":{
                "job_ref":"mc:orphan","state":"succeeded",
                "artifact":{"manifest":"unbound-source"},
                "progress":{"completed":60,"total":60}
            }}}),
            "2026-10-09T01:00:03Z",
        );
        let orphan = derive_production_jobs(std::slice::from_ref(&result), generation, 8, 10);
        assert_eq!(orphan.len(), 1, "retain visibility of partial history");
        assert_eq!(orphan[0].state, ProductionJobState::OutcomeUnknown);
        assert_eq!(
            orphan[0].last_observation,
            ProductionObservationState::OutcomeUnknown
        );
        assert_eq!(orphan[0].local_observations, 1);
        assert!(!orphan[0].artifact_available);
        assert!(!orphan[0].result_available);
        assert!(orphan[0].progress.is_none());

        for unrelated in [
            receipt(
                generation,
                9,
                "wrong-revision",
                "driver.motion-canvas.render.start",
                "completed",
                json!({"result":{"data":{"job_ref":"mc:orphan","state":"queued"}}}),
                "2026-10-09T01:00:00Z",
            ),
            receipt(
                Uuid::now_v7(),
                8,
                "wrong-generation",
                "driver.motion-canvas.render.start",
                "completed",
                json!({"result":{"data":{"job_ref":"mc:orphan","state":"queued"}}}),
                "2026-10-09T01:00:00Z",
            ),
            receipt(
                generation,
                8,
                "never-acknowledged",
                "driver.motion-canvas.render.start",
                "outcome_unknown",
                json!({"job_ref":"mc:orphan"}),
                "2026-10-09T01:00:00Z",
            ),
            receipt(
                generation,
                8,
                "different-job",
                "driver.motion-canvas.render.start",
                "completed",
                json!({"result":{"data":{"job_ref":"mc:other","state":"queued"}}}),
                "2026-10-09T01:00:00Z",
            ),
        ] {
            let jobs = derive_production_jobs(&[unrelated, result.clone()], generation, 8, 10);
            let orphan = jobs.iter().find(|job| job.job_ref == "mc:orphan").unwrap();
            assert_eq!(orphan.state, ProductionJobState::OutcomeUnknown);
            assert!(!orphan.artifact_available);
            assert!(!orphan.result_available);
        }

        let start = receipt(
            generation,
            8,
            "real-start",
            "driver.motion-canvas.render.start",
            "completed",
            json!({"result":{"data":{"job_ref":"mc:orphan","state":"queued"}}}),
            "2026-10-09T01:00:00Z",
        );
        let valid = derive_production_jobs(&[start, result], generation, 8, 10);
        assert_eq!(valid.len(), 1);
        assert_eq!(valid[0].state, ProductionJobState::Succeeded);
        assert!(valid[0].artifact_available);
        assert!(valid[0].result_available);
    }

    #[test]
    fn foreign_motion_status_or_result_is_unknown_in_studio_and_sdk_job_projection() {
        let generation = Uuid::now_v7();
        let start = receipt(
            generation,
            8,
            "render-start",
            "driver.motion-canvas.render.start",
            "completed",
            json!({"result":{"data":{"job_ref":"mc:original","state":"queued"}}}),
            "2026-10-09T01:00:00Z",
        );
        for (command, returned_id, include_request) in [
            (
                "driver.motion-canvas.render.status",
                Some("mc:foreign"),
                true,
            ),
            ("driver.motion-canvas.render.status", None, true),
            (
                "driver.motion-canvas.render.result",
                Some("mc:foreign"),
                true,
            ),
            ("driver.motion-canvas.render.result", None, true),
            (
                "driver.motion-canvas.render.result",
                Some("mc:original"),
                false,
            ),
        ] {
            let response = receipt(
                generation,
                8,
                "untrusted-readback",
                command,
                "completed",
                json!({
                    "job_ref": if include_request { Some("mc:original") } else { None },
                    "result": {"data": {
                        "job_ref": returned_id,
                        "state": "succeeded",
                        "artifact": {"manifest":"must-never-appear-as-verified"},
                        "progress": {"completed": 60,"total":60}
                    },
                    "execution": {"provenance":{"provider_generation":900}}}
                }),
                "2026-10-09T01:00:01Z",
            );
            let jobs = derive_production_jobs(&[start.clone(), response], generation, 8, 10);
            assert_eq!(
                jobs.len(),
                1,
                "foreign/missing data may not create another source job"
            );
            assert_eq!(jobs[0].job_ref, "mc:original");
            assert_eq!(jobs[0].state, ProductionJobState::OutcomeUnknown);
            assert_eq!(
                jobs[0].last_observation,
                ProductionObservationState::OutcomeUnknown
            );
            assert!(!jobs[0].artifact_available);
            assert!(!jobs[0].result_available);
            assert!(jobs[0].progress.is_none());
            assert!(jobs[0].provider_generation.is_none());
        }

        // Legacy/foreign aliases are not authoritative Motion Canvas JobView
        // fields, even if an alias happens to equal the requested opaque ref.
        // The native coordinator itself requires the exact canonical job_ref.
        for alias in [
            json!({"job":"mc:original","state":"succeeded",
                "artifact":{"manifest":"alias-must-not-grant-success"}}),
            json!({"job":{"id":"mc:original"},"state":"succeeded",
                "artifact":{"manifest":"alias-must-not-grant-success"}}),
        ] {
            let aliased = receipt(
                generation,
                8,
                "alias-result",
                "driver.motion-canvas.render.result",
                "completed",
                json!({"job_ref":"mc:original","result":{"data":alias}}),
                "2026-10-09T01:00:01Z",
            );
            let jobs = derive_production_jobs(&[start.clone(), aliased], generation, 8, 10);
            assert_eq!(jobs.len(), 1);
            assert_eq!(jobs[0].state, ProductionJobState::OutcomeUnknown);
            assert!(!jobs[0].artifact_available);
            assert!(!jobs[0].result_available);
        }

        // A later canonical result with the *matching* original job is the
        // only receipt allowed to reconcile a previous status identity fault.
        let forged = receipt(
            generation,
            8,
            "bad-status",
            "driver.motion-canvas.render.status",
            "completed",
            json!({"job_ref":"mc:original","result":{"data":{
                "job_ref":"mc:foreign","state":"succeeded","artifact":{"manifest":"untrusted"}
            }}}),
            "2026-10-09T01:00:01Z",
        );
        let later = receipt(
            generation,
            8,
            "good-result",
            "driver.motion-canvas.render.result",
            "completed",
            json!({"job_ref":"mc:original","result":{"data":{
                "job_ref":"mc:original","state":"succeeded",
                "artifact":{"manifest":"bound-to-original-job"}
            }}}),
            "2026-10-09T01:00:02Z",
        );
        let jobs = derive_production_jobs(&[start, forged, later], generation, 8, 10);
        assert_eq!(jobs.len(), 1);
        assert_eq!(jobs[0].state, ProductionJobState::Succeeded);
        assert!(jobs[0].artifact_available);
        assert!(jobs[0].result_available);
    }

    #[test]
    fn uncertain_cancel_can_be_reconciled_by_later_canonical_observation() {
        let generation = Uuid::now_v7();
        let receipts = vec![
            receipt(
                generation,
                8,
                "start",
                "driver.mlt-video.render.start",
                "completed",
                wrapped_job("job-9", "running", false),
                "2026-10-05T01:00:00Z",
            ),
            receipt(
                generation,
                8,
                "cancel",
                "driver.mlt-video.render.cancel",
                "outcome_unknown",
                json!({"job_ref":"job-9"}),
                "2026-10-05T01:00:01Z",
            ),
            receipt(
                generation,
                8,
                "status",
                "driver.mlt-video.render.status",
                "completed",
                wrapped_job("job-9", "cancelled", true),
                "2026-10-05T01:00:02Z",
            ),
        ];
        let jobs = derive_production_jobs(&receipts, generation, 8, 16);
        assert_eq!(jobs[0].state, ProductionJobState::Cancelled);
        assert_eq!(
            jobs[0].last_observation,
            ProductionObservationState::Observed
        );
    }
    #[test]
    fn exact_manim_render_commands_do_not_admit_similar_names() {
        for (command, kind) in [
            ("driver.manim-community.render.start", RenderCommand::Start),
            (
                "driver.manim-community.static.render.start",
                RenderCommand::Start,
            ),
            (
                "driver.manim-community.editable.render.start",
                RenderCommand::Start,
            ),
            (
                "driver.manim-community.camera.render.start",
                RenderCommand::Start,
            ),
            (
                "driver.manim-community.graph.render.start",
                RenderCommand::Start,
            ),
            (
                "driver.manim-community.render.status",
                RenderCommand::Status,
            ),
            (
                "driver.manim-community.render.cancel",
                RenderCommand::Cancel,
            ),
            (
                "driver.manim-community.render.result",
                RenderCommand::Result,
            ),
        ] {
            assert_eq!(classify(command), Some(("driver:manim-community", kind)));
        }
        for command in [
            "driver.manim-community.camera.render.status",
            "driver.manim-community.camera.render.cancel",
            "driver.manim-community.camera.render.result",
            "driver.manim-community.camera.other.render.start",
            "driver.manim-community.camera.render.start.extra",
            "driver.manim-community.render.camera.render.start",
            "driver.manim-community.static.render.cancel",
            "driver.manim-community.editable.render.status",
            "driver.manim-community.graph.render.result",
        ] {
            assert_eq!(classify(command), None);
        }
    }

    fn camera_job_payload(job: &str, state: &str) -> Value {
        json!({
            "job_ref": job,
            "result": {
                "data": {"job_ref": job, "state": state},
                "execution": {"provenance": {
                    "provider": "driver:manim-community",
                    "provider_generation": 17
                }}
            }
        })
    }

    #[test]
    fn camera_start_retains_original_lineage_through_legacy_result_command() {
        let generation = Uuid::now_v7();
        let start = receipt(
            generation,
            7,
            "camera-original:start",
            "driver.manim-community.camera.render.start",
            "completed",
            camera_job_payload("manim-original", "rendering"),
            "2026-10-20T01:00:00Z",
        );
        let mut completed = camera_job_payload("manim-original", "succeeded");
        completed["result"]["data"]["artifact"] = json!({"fixture_only": true});
        let result = receipt(
            generation,
            7,
            "camera-original:result",
            "driver.manim-community.render.result",
            "completed",
            completed,
            "2026-10-20T01:00:01Z",
        );
        let jobs = derive_production_jobs(&[start.clone(), result.clone()], generation, 7, 16);
        assert_eq!(jobs.len(), 1);
        assert_eq!(jobs[0].provider, "driver:manim-community");
        assert_eq!(jobs[0].job_ref, "manim-original");
        assert_eq!(jobs[0].root_request_id, "camera-original:start");
        assert_eq!(jobs[0].provider_generation, Some(17));
        assert_eq!(jobs[0].state, ProductionJobState::Succeeded);
        assert!(jobs[0].artifact_available && jobs[0].result_available);

        let orphan = derive_production_jobs(std::slice::from_ref(&result), generation, 7, 16);
        assert_eq!(orphan[0].state, ProductionJobState::OutcomeUnknown);
        assert!(!orphan[0].artifact_available && !orphan[0].result_available);

        let mut duplicate = start.clone();
        duplicate.id = Uuid::now_v7();
        duplicate.request_id = "unrelated-second-start".into();
        let ambiguous = derive_production_jobs(&[start, duplicate, result], generation, 7, 16);
        assert_eq!(ambiguous[0].state, ProductionJobState::OutcomeUnknown);
        assert!(!ambiguous[0].artifact_available && !ambiguous[0].result_available);
    }

    #[test]
    fn manim_source_jobs_keep_the_original_plan_and_confirm_cancellation_from_status() {
        let generation = Uuid::now_v7();
        for command in [
            "driver.manim-community.static.render.start",
            "driver.manim-community.editable.render.start",
            "driver.manim-community.graph.render.start",
        ] {
            let payload = |state| {
                let mut value = camera_job_payload("manim-original", state);
                value["result"]["data"]["plan_sha256"] = json!("a".repeat(64));
                value["result"]["data"]["profile"] = json!({"rate":30,"frame_count":2});
                value
            };
            let start = receipt(
                generation,
                7,
                "hybrid-manim:start",
                command,
                "completed",
                payload("rendering"),
                "2026-10-20T01:00:00Z",
            );
            let status = |id, value| {
                receipt(
                    generation,
                    7,
                    id,
                    "driver.manim-community.render.status",
                    "completed",
                    value,
                    "2026-10-20T01:00:01Z",
                )
            };
            let requesting = status("hybrid-manim:status:1", payload("cancelling"));
            let jobs =
                derive_production_jobs(&[start.clone(), requesting.clone()], generation, 7, 16);
            assert_eq!(jobs.len(), 1);
            assert_eq!(jobs[0].root_request_id, start.request_id);
            assert_eq!(jobs[0].state, ProductionJobState::CancelRequested);
            assert!(jobs[0].cancellation_requested);
            assert!(!jobs[0].artifact_available && !jobs[0].result_available);

            for field in ["plan_sha256", "profile"] {
                let mut wrong = payload("cancelled");
                wrong["result"]["data"][field] = Value::Null;
                let jobs = derive_production_jobs(
                    &[
                        start.clone(),
                        requesting.clone(),
                        status("hybrid-manim:status:2", wrong),
                    ],
                    generation,
                    7,
                    16,
                );
                assert_eq!(jobs[0].state, ProductionJobState::OutcomeUnknown);
                assert!(!jobs[0].artifact_available && !jobs[0].result_available);
            }
            let jobs = derive_production_jobs(
                &[
                    start,
                    requesting,
                    status("hybrid-manim:status:2", payload("cancelled")),
                ],
                generation,
                7,
                16,
            );
            assert_eq!(jobs[0].state, ProductionJobState::Cancelled);
        }
    }

    #[test]
    fn bound_mlt_cancellation_requires_original_budget_marker_and_correct_snapshot() {
        use crate::{MLT_RENDER_SOURCE, MLT_RENDER_SOURCE_SCHEMA, MLT_RENDER_START};
        let generation = Uuid::now_v7();
        let connection = "a".repeat(64);
        let when = "2026-10-20T01:00:00Z";
        let source = json!({
            "schema":MLT_RENDER_SOURCE_SCHEMA,"root_id":Uuid::now_v7(),"native_revision":"r19",
            "profile":"lossless-video-only","output":"fixture-visual.mkv"
        });
        let snapshot = json!({
            "job":"original-mlt","project_revision":"r19","profile":"lossless-video-only",
            "output":"fixture-visual.mkv","state":"running","cancellation_requested":false,
            "created_at_ms":100,"started_at_ms":101,"completed_at_ms":null,"progress":null,
            "artifact":null,"media":null,"error":null
        });
        let wrapper = json!({
            "data":snapshot,"provenance_checked":true,
            "execution":{"dry_run":false,"provenance":{
                "provider":MLT_RENDER_PROVIDER,"execution_provider":MLT_RENDER_PROVIDER,"source":"driver",
                "descriptor_sha256":"a".repeat(64),"provider_generation":9
            }}
        });
        let mut dispatch = receipt(
            generation,
            7,
            "original-mlt-start",
            MLT_RENDER_START,
            "dispatching",
            json!({"mutation":true,"connection":connection}),
            when,
        );
        dispatch.payload[MLT_RENDER_SOURCE] = source;
        let mut start = dispatch.clone();
        start.id = Uuid::now_v7();
        start.stage = "completed".into();
        start.payload["result"] = wrapper.clone();
        let project =
            |rows: &[ProductionReceipt]| derive_production_jobs(rows, generation, 7, 16).remove(0);
        assert!(project(&[dispatch.clone(), start.clone()]).mlt_cancellation_eligible);
        assert!(!project(&[start.clone()]).mlt_cancellation_eligible);
        assert!(!project(&[start.clone(), dispatch.clone()]).mlt_cancellation_eligible);
        let mut legacy = start.clone();
        legacy
            .payload
            .as_object_mut()
            .unwrap()
            .remove(MLT_RENDER_SOURCE);
        assert!(!project(&[dispatch.clone(), legacy]).mlt_cancellation_eligible);

        let original = original_mlt_render(&dispatch, &start, "original-mlt").unwrap();
        let request = format!("{MLT_CANCEL_PREFIX}{}", dispatch.id);
        let attempt = receipt(
            generation,
            7,
            &request,
            MLT_RENDER_CANCEL,
            "dispatching",
            json!({
                "job_ref":"original-mlt","mutation":true,"connection":connection,
                "start_dispatch":dispatch.id,"start_request":start.request_id,"mlt_cancel_origin":original,
                "provider_binding":{
                    "schema":"motionwright.provider-bound-mlt-render-cancel/1","binding_ref":"binding",
                    "provider":MLT_RENDER_PROVIDER,"provider_generation":9,"connection_identity":connection
                }
            }),
            when,
        );
        let mut terminal = attempt.clone();
        terminal.id = Uuid::now_v7();
        terminal.stage = "completed".into();
        terminal.payload["cancellation"] = json!("requested");
        terminal.payload["result"] = wrapper;
        terminal.payload["result"]["data"]["cancellation_requested"] = json!(true);
        terminal.payload["result"]["provider_bound"] =
            json!({"original":{"data":{"binding_ref":"binding"}}});

        let attempted = project(&[dispatch.clone(), start.clone(), attempt.clone()]);
        assert!(attempted.mlt_cancellation_attempted && !attempted.mlt_cancellation_eligible);
        assert_eq!(attempted.state, ProductionJobState::OutcomeUnknown);
        let orphan = project(&[dispatch.clone(), start.clone(), terminal.clone()]);
        assert_eq!(orphan.state, ProductionJobState::OutcomeUnknown);
        assert!(!orphan.cancellation_requested);
        let requested = project(&[
            dispatch.clone(),
            start.clone(),
            attempt.clone(),
            terminal.clone(),
        ]);
        assert_eq!(requested.state, ProductionJobState::CancelRequested);
        for (field, value) in [
            ("cancellation_requested", json!(false)),
            ("project_revision", json!("r20")),
            ("profile", json!("lossless")),
            ("output", json!("other-visual.mkv")),
            ("created_at_ms", json!(200)),
        ] {
            let mut different = terminal.clone();
            different.payload["result"]["data"][field] = value;
            let job = project(&[dispatch.clone(), start.clone(), attempt.clone(), different]);
            assert_eq!(job.state, ProductionJobState::OutcomeUnknown, "{field}");
            assert!(job.mlt_cancellation_attempted && !job.mlt_cancellation_eligible);
        }

        let mut cancelled = terminal.clone();
        cancelled.payload["cancellation"] = json!("cancelled");
        let data = &mut cancelled.payload["result"]["data"];
        data["state"] = json!("cancelled");
        data["completed_at_ms"] = json!(200);
        data["error"] = json!({"code":"Cancelled","outcome_known":true});
        let job = project(&[
            dispatch.clone(),
            start.clone(),
            attempt.clone(),
            cancelled.clone(),
        ]);
        assert_eq!(job.state, ProductionJobState::Cancelled);
        let mut status = receipt(
            generation,
            7,
            "original-mlt-status",
            "driver.mlt-video.render.status",
            "completed",
            json!({"job_ref":"original-mlt","result":cancelled.payload["result"]}),
            when,
        );
        let job = project(&[
            dispatch.clone(),
            start.clone(),
            attempt.clone(),
            status.clone(),
        ]);
        assert_eq!(job.state, ProductionJobState::Cancelled);
        // The pinned Driver can observe a Host cancellation before it ever
        // reports a cancellation request in its own snapshot.
        status.payload["result"]["data"]["cancellation_requested"] = json!(false);
        let job = project(&[dispatch.clone(), start.clone(), status.clone()]);
        assert_eq!(job.state, ProductionJobState::Cancelled);
        assert!(!job.cancellation_requested);
        status.payload["result"]["data"]["project_revision"] = json!("r20");
        let job = project(&[dispatch.clone(), start.clone(), attempt.clone(), status]);
        assert_eq!(job.state, ProductionJobState::OutcomeUnknown);
        cancelled.payload["result"]["data"]["error"]["outcome_known"] = json!(false);
        let job = project(&[dispatch.clone(), start.clone(), attempt.clone(), cancelled]);
        assert_eq!(job.state, ProductionJobState::OutcomeUnknown);

        terminal.payload["cancellation"] = json!("finished");
        let data = &mut terminal.payload["result"]["data"];
        data["state"] = json!("succeeded");
        data["completed_at_ms"] = json!(200);
        data["artifact"] =
            json!({"root":"output","path":"fixture-visual.mkv","sha256":"c".repeat(64),"bytes":42});
        data["media"] = json!({"frames":2,"video":true,"audio":false});
        let mut foreign_artifact = terminal.clone();
        foreign_artifact.payload["result"]["data"]["artifact"]["path"] = json!("other-visual.mkv");
        let job = project(&[
            dispatch.clone(),
            start.clone(),
            attempt.clone(),
            foreign_artifact,
        ]);
        assert_eq!(job.state, ProductionJobState::OutcomeUnknown);
        let job = project(&[dispatch, start, attempt, terminal]);
        assert_eq!(job.state, ProductionJobState::Succeeded);
        assert!(!job.artifact_available && !job.result_available);
    }

    #[test]
    fn bound_manim_cancellation_separates_attempt_request_and_terminal() {
        let generation = Uuid::now_v7();
        let connection = "a".repeat(64);
        let source = "hybrid-manim:start";
        let start = receipt(
            generation,
            7,
            source,
            "driver.manim-community.editable.render.start",
            "completed",
            camera_job_payload("manim-original", "rendering"),
            "2026-10-20T01:00:00Z",
        );
        let mut dispatch = start.clone();
        dispatch.id = Uuid::now_v7();
        dispatch.stage = "dispatching".into();
        dispatch.payload = json!({"mutation":true,"connection":connection});
        let request = format!("{MANIM_CANCEL_PREFIX}{}", dispatch.id);
        let attempt = receipt(
            generation,
            7,
            &request,
            MANIM_CANCEL,
            "dispatching",
            json!({
                "job_ref":"manim-original","mutation":true,"connection":connection,
                "start_dispatch":dispatch.id,"start_request":source,"provider_binding":{
                    "schema":"motionwright.provider-bound-manim-cancel/1","binding_ref":"binding",
                    "provider":"driver:manim-community","provider_generation":17,"connection_identity":connection,
                }
            }),
            "2026-10-20T01:00:01Z",
        );
        let mut terminal = attempt.clone();
        terminal.id = Uuid::now_v7();
        terminal.stage = "completed".into();
        terminal.payload["cancellation"] = json!("requested");
        terminal.payload["result"] =
            camera_job_payload("manim-original", "cancelling")["result"].clone();
        terminal.payload["result"]["data"]["artifact"] = Value::Null;
        terminal.payload["result"]["execution"]["dry_run"] = json!(false);
        terminal.payload["result"]["execution"]["provenance"]["source"] = json!("driver");
        terminal.payload["result"]["execution"]["provenance"]["execution_provider"] =
            json!("driver:manim-community");
        terminal.payload["result"]["provenance_checked"] = json!(true);
        terminal.payload["result"]["provider_bound"] =
            json!({"original":{"data":{"binding_ref":"binding"}}});

        let project =
            |rows: &[ProductionReceipt]| derive_production_jobs(rows, generation, 7, 16).remove(0);
        let unknown = project(&[dispatch.clone(), start.clone(), attempt.clone()]);
        assert!(unknown.manim_cancellation_attempted && !unknown.motion_cancellation_attempted);
        assert_eq!(unknown.state, ProductionJobState::OutcomeUnknown);
        let orphan = project(&[dispatch.clone(), start.clone(), terminal.clone()]);
        assert!(!orphan.manim_cancellation_attempted);
        assert_eq!(orphan.state, ProductionJobState::OutcomeUnknown);
        let requested = project(&[
            dispatch.clone(),
            start.clone(),
            attempt.clone(),
            terminal.clone(),
        ]);
        assert!(requested.manim_cancellation_attempted && requested.cancellation_requested);
        assert_eq!(requested.state, ProductionJobState::CancelRequested);
        assert!(!requested.artifact_available && !requested.result_available);
        terminal.payload["provider_binding"]["binding_ref"] = json!("foreign");
        let foreign = project(&[dispatch, start, attempt, terminal]);
        assert_eq!(foreign.state, ProductionJobState::OutcomeUnknown);
        assert!(!foreign.cancellation_requested && !foreign.artifact_available);
    }

    #[test]
    fn camera_observations_keep_unknown_for_foreign_identity_and_generation() {
        let generation = Uuid::now_v7();
        let start = receipt(
            generation,
            7,
            "camera-original:start",
            "driver.manim-community.camera.render.start",
            "completed",
            camera_job_payload("manim-original", "rendering"),
            "2026-10-20T01:00:00Z",
        );
        for command in [
            "driver.manim-community.render.status",
            "driver.manim-community.render.result",
        ] {
            for (pointer, replacement) in [
                ("/result/data/job_ref", json!("manim-foreign")),
                ("/result/data/job_ref", Value::Null),
                (
                    "/result/execution/provenance/provider_generation",
                    json!(18),
                ),
                (
                    "/result/execution/provenance/provider_generation",
                    Value::Null,
                ),
                (
                    "/result/execution/provenance/provider",
                    json!("driver:other"),
                ),
            ] {
                let mut payload = camera_job_payload("manim-original", "succeeded");
                payload["result"]["data"]["artifact"] = json!({"fixture_only": true});
                *payload.pointer_mut(pointer).unwrap() = replacement;
                let observed = receipt(
                    generation,
                    7,
                    "camera-original:read",
                    command,
                    "completed",
                    payload,
                    "2026-10-20T01:00:01Z",
                );
                let jobs = derive_production_jobs(&[start.clone(), observed], generation, 7, 16);
                assert_eq!(jobs.len(), 1);
                assert_eq!(jobs[0].root_request_id, "camera-original:start");
                assert_eq!(jobs[0].state, ProductionJobState::OutcomeUnknown);
                assert!(!jobs[0].artifact_available && !jobs[0].result_available);
            }
        }
    }

    #[test]
    fn later_hyperframes_reads_require_the_original_request_and_connection() {
        use sha2::{Digest, Sha256};
        for altered in [
            "none",
            "origin",
            "connection",
            "digest",
            "missing_dispatch",
            "duplicate_start",
            "provider_generation",
            "job",
            "order",
        ] {
            let generation = Uuid::new_v4();
            let base = "original-hyperframes";
            let job = format!("hf-{}", "9".repeat(64));
            let payload = |state: &str| {
                json!({"job_ref":job,
                "result":{"data":{"job_ref":job,"state":state},
                    "execution":{"provenance":{"provider":"driver:hyperframes","provider_generation":3}}}})
            };
            let start = receipt(
                generation,
                7,
                &format!("{base}:render-start"),
                "driver.hyperframes.render.start",
                "completed",
                payload("running"),
                "2026-11-24T12:00:00Z",
            );
            let mut start_dispatch = start.clone();
            start_dispatch.id = Uuid::new_v4();
            start_dispatch.stage = "dispatching".into();
            start_dispatch.payload =
                json!({"connection":"2".repeat(64),"mutation":true,"job_ref":null});
            let origin = if altered == "origin" {
                "7".repeat(64)
            } else {
                hex::encode(Sha256::digest(base.as_bytes()))
            };
            let request = format!("hf-observe-{origin}-{}:result", Uuid::new_v4());
            let command = "driver.hyperframes.render.result";
            let mut observed = receipt(
                generation,
                8,
                &request,
                command,
                "completed",
                payload("succeeded"),
                "2026-11-24T11:00:00Z",
            );
            observed.request_sha256 = hex::encode(Sha256::digest(
                serde_json::to_vec(&(command, json!({"job_ref":job}))).unwrap(),
            ));
            if altered == "digest" {
                observed.request_sha256 = "6".repeat(64);
            }
            if altered == "provider_generation" {
                observed.payload["result"]["execution"]["provenance"]["provider_generation"] =
                    json!(4);
            }
            if altered == "job" {
                observed.payload["result"]["data"]["job_ref"] = json!("foreign");
            }
            let mut read_dispatch = observed.clone();
            read_dispatch.id = Uuid::new_v4();
            read_dispatch.stage = "dispatching".into();
            read_dispatch.payload = json!({"connection":if altered=="connection" {"3".repeat(64)} else {"2".repeat(64)},
                "mutation":false,"job_ref":job});
            let mut receipts = vec![start_dispatch, start.clone()];
            if altered == "duplicate_start" {
                receipts.push(start);
            }
            if altered != "missing_dispatch" {
                receipts.push(read_dispatch);
            }
            receipts.push(observed);
            if altered == "order" {
                receipts.swap(1, 2);
            }
            let before = receipts.clone();
            let jobs = derive_production_jobs(&receipts, generation, 8, 16);
            if altered == "none" {
                assert_eq!(jobs.len(), 1);
                assert_eq!(jobs[0].revision, 7);
                assert_eq!(jobs[0].root_request_id, format!("{base}:render-start"));
                assert_eq!(jobs[0].state, ProductionJobState::Succeeded);
            } else {
                assert!(
                    jobs.iter()
                        .all(|job| job.state != ProductionJobState::Succeeded),
                    "{altered}"
                );
            }
            assert_eq!(receipts, before);
        }
    }

    #[test]
    fn camera_known_observation_failure_does_not_establish_render_failure() {
        let generation = Uuid::now_v7();
        let start = receipt(
            generation,
            7,
            "camera-original:start",
            "driver.manim-community.camera.render.start",
            "completed",
            camera_job_payload("manim-original", "rendering"),
            "2026-10-20T01:00:00Z",
        );
        let failed_read = receipt(
            generation,
            7,
            "camera-original:status",
            "driver.manim-community.render.status",
            "failed_known",
            json!({"job_ref": "manim-original", "error": {
                "code": "Unavailable", "outcome_known": true
            }}),
            "2026-10-20T01:00:01Z",
        );
        let jobs = derive_production_jobs(&[start, failed_read], generation, 7, 16);
        assert_eq!(jobs.len(), 1);
        assert_eq!(jobs[0].root_request_id, "camera-original:start");
        assert_eq!(
            jobs[0].last_observation,
            ProductionObservationState::FailedKnown
        );
        assert_eq!(jobs[0].state, ProductionJobState::OutcomeUnknown);
        assert!(!jobs[0].artifact_available && !jobs[0].result_available);
    }
}
