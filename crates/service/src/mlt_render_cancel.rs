//! Authority and observations for one original, budgeted hybrid MLT render.
use motionwright_storage::ProductionReceipt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

pub const MLT_RENDER_CANCEL: &str = "driver.mlt-video.render.cancel";
pub const MLT_RENDER_START: &str = "driver.mlt-video.render.start";
pub const MLT_RENDER_PROVIDER: &str = "driver:mlt-video";
pub const MLT_RENDER_SOURCE: &str = "mlt_render_cancel_source";
pub const MLT_RENDER_SOURCE_SCHEMA: &str = "motionwright.mlt-render-cancel-source/1";
pub(crate) const MLT_CANCEL_PREFIX: &str = "mlt-video.cancel:";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MltRenderCancelSource {
    pub schema: String,
    pub root_id: Uuid,
    pub native_revision: String,
    pub profile: String,
    pub output: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OriginalMltRender {
    pub source: MltRenderCancelSource,
    pub job: String,
    pub provider_generation: u64,
    pub connection: String,
    pub created_at_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MltRenderCancellation {
    Requested,
    Cancelled,
    Finished,
}

fn digest(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

fn identifier(s: &str, max: usize) -> bool {
    !s.is_empty() && s.len() <= max && s.bytes().all(|c| c.is_ascii_graphic())
}

/// The new start marker is written only by the hybrid producer with one
/// cancellation debit reserved. Older receipts remain readable, without
/// exposing the effect on a job whose original reservation is unproven.
pub fn original_mlt_render(
    dispatch: &ProductionReceipt,
    start: &ProductionReceipt,
    job: &str,
) -> Option<OriginalMltRender> {
    if dispatch.command != MLT_RENDER_START
        || start.command != MLT_RENDER_START
        || dispatch.id == start.id
        || dispatch.stage != "dispatching"
        || start.stage != "completed"
        || dispatch.project_id != start.project_id
        || dispatch.generation != start.generation
        || dispatch.revision != start.revision
        || dispatch.request_id != start.request_id
        || dispatch.request_sha256 != start.request_sha256
        || !digest(&start.request_sha256)
        || dispatch.payload["mutation"] != Value::Bool(true)
        || dispatch.payload.get(MLT_RENDER_SOURCE) != start.payload.get(MLT_RENDER_SOURCE)
        || !identifier(job, 80)
    {
        return None;
    }
    let source: MltRenderCancelSource =
        serde_json::from_value(dispatch.payload.get(MLT_RENDER_SOURCE)?.clone()).ok()?;
    // This initial profile is the closed, visual-only part of the existing
    // hybrid workflow. Its output is a single private .mkv basename.
    if source.schema != MLT_RENDER_SOURCE_SCHEMA
        || source.root_id.is_nil()
        || !identifier(&source.native_revision, 64)
        || source.profile != "lossless-video-only"
        || !source.output.ends_with("-visual.mkv")
        || !identifier(&source.output, 256)
        || !source
            .output
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
    {
        return None;
    }
    let connection = dispatch.payload.get("connection")?.as_str()?.to_owned();
    let result = start.payload.get("result")?;
    let provenance = result.pointer("/execution/provenance")?;
    if !digest(&connection)
        || result.get("provenance_checked")?.as_bool() != Some(true)
        || result.pointer("/execution/dry_run")?.as_bool() != Some(false)
        || provenance["provider"].as_str() != Some(MLT_RENDER_PROVIDER)
        || provenance["execution_provider"].as_str() != Some(MLT_RENDER_PROVIDER)
        || provenance["source"].as_str() != Some("driver")
        || !provenance["descriptor_sha256"].as_str().is_some_and(digest)
    {
        return None;
    }
    let provider_generation = provenance["provider_generation"]
        .as_u64()
        .filter(|&n| n != 0)?;
    let data = result.get("data")?;
    let original = OriginalMltRender {
        source,
        job: job.to_owned(),
        provider_generation,
        connection,
        created_at_ms: data["created_at_ms"].as_u64()?,
    };
    if !original.matches_snapshot(data) || !pending_snapshot(data, false) {
        return None;
    }
    Some(original)
}

impl OriginalMltRender {
    fn matches_snapshot(&self, data: &Value) -> bool {
        data["job"].as_str() == Some(self.job.as_str())
            && data["project_revision"].as_str() == Some(self.source.native_revision.as_str())
            && data["profile"].as_str() == Some(self.source.profile.as_str())
            && data["output"].as_str() == Some(self.source.output.as_str())
            && data["created_at_ms"].as_u64() == Some(self.created_at_ms)
            && data
                .get("started_at_ms")
                .is_some_and(|v| v.is_null() || v.as_u64().is_some())
            && data.get("progress").is_some_and(Value::is_null)
    }

    pub(crate) fn matches_observation(&self, data: &Value) -> bool {
        (self.matches_snapshot(data) && pending_snapshot(data, false))
            || self.classify(data).is_some()
    }

    /// The cancel call can encounter a job that finished just before it. It
    /// proves neither publication nor artifact availability. Only a clean,
    /// typed cancelled terminal proves termination by cancellation.
    pub fn classify(&self, data: &Value) -> Option<MltRenderCancellation> {
        if !self.matches_snapshot(data) {
            return None;
        }
        let state = data["state"].as_str()?;
        data["cancellation_requested"].as_bool()?;
        if pending_snapshot(data, true) {
            return Some(MltRenderCancellation::Requested);
        }
        data["completed_at_ms"].as_u64()?;
        match state {
            "succeeded"
                if data.pointer("/artifact/root").and_then(Value::as_str) == Some("output")
                    && data.pointer("/artifact/path").and_then(Value::as_str)
                        == Some(self.source.output.as_str())
                    && data
                        .pointer("/artifact/sha256")
                        .and_then(Value::as_str)
                        .is_some_and(digest)
                    && data
                        .pointer("/artifact/bytes")
                        .and_then(Value::as_u64)
                        .is_some_and(|n| (1..=1024 * 1024 * 1024).contains(&n))
                    && data.pointer("/media/video").and_then(Value::as_bool) == Some(true)
                    && data.pointer("/media/audio").and_then(Value::as_bool) == Some(false)
                    && data.get("error").is_some_and(Value::is_null) =>
            {
                Some(MltRenderCancellation::Finished)
            }
            "failed"
                if no_artifact(data)
                    && data
                        .pointer("/error/outcome_known")
                        .and_then(Value::as_bool)
                        == Some(true)
                    && data
                        .pointer("/error/code")
                        .and_then(Value::as_str)
                        .is_some_and(|code| code != "Cancelled") =>
            {
                Some(MltRenderCancellation::Finished)
            }
            "cancelled"
                if no_artifact(data)
                    && data.pointer("/error/code").and_then(Value::as_str) == Some("Cancelled")
                    && data
                        .pointer("/error/outcome_known")
                        .and_then(Value::as_bool)
                        == Some(true) =>
            {
                Some(MltRenderCancellation::Cancelled)
            }
            _ => None,
        }
    }
}

fn no_artifact(data: &Value) -> bool {
    ["artifact", "media"]
        .iter()
        .all(|key| data.get(*key).is_some_and(Value::is_null))
}

fn pending_snapshot(data: &Value, requested: bool) -> bool {
    matches!(
        data["state"].as_str(),
        Some("queued" | "starting" | "running")
    ) && data["cancellation_requested"].as_bool() == Some(requested)
        && no_artifact(data)
        && data.get("error").is_some_and(Value::is_null)
        && data.get("completed_at_ms").is_some_and(Value::is_null)
}
