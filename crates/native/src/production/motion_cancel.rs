//! Cancel one acknowledged render through its original provider.
use super::{
    provider_binding::{MANIM_CANCEL, MOTION_CANCEL},
    *,
};
use crate::owner_reconciliation::{
    AuthorizedMotionStatusOrigin, OwnerMotionStatusObservation, authorize_original_motion_cancel,
    original_status_response,
};
use motionwright_domain::Project;
use motionwright_service::{
    MLT_RENDER_CANCEL, MLT_RENDER_PROVIDER, MltRenderCancellation, OriginalMltRender,
    ProductionJobApplicability, ProductionJobProjection, ProductionJobState, original_mlt_render,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MotionCancelDisposition {
    Requested,
    Cancelled,
    Finished,
    NotApplied,
    OutcomeUnknown,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum CancelRenderer {
    MotionCanvas,
    Manim,
    Mlt,
}

impl CancelRenderer {
    fn command(self) -> &'static str {
        match self {
            Self::MotionCanvas => MOTION_CANCEL,
            Self::Manim => MANIM_CANCEL,
            Self::Mlt => MLT_RENDER_CANCEL,
        }
    }

    fn provider(self) -> &'static str {
        match self {
            Self::MotionCanvas => "driver:motion-canvas",
            Self::Manim => "driver:manim-community",
            Self::Mlt => MLT_RENDER_PROVIDER,
        }
    }

    fn request_prefix(self) -> &'static str {
        match self {
            Self::MotionCanvas => "motion-canvas.cancel",
            Self::Manim => "manim-community.cancel",
            Self::Mlt => "mlt-video.cancel",
        }
    }
}

struct ManimCancelOrigin {
    plan_sha256: String,
    profile: Value,
    source_file: String,
}

struct CancelOrigin {
    job_ref: String,
    generation: u64,
    connection: String,
    manim: Option<ManimCancelOrigin>,
    mlt: Option<OriginalMltRender>,
}

impl From<AuthorizedMotionStatusOrigin> for CancelOrigin {
    fn from(origin: AuthorizedMotionStatusOrigin) -> Self {
        Self {
            job_ref: origin.job_ref,
            generation: origin.start_provider_generation,
            connection: origin.connection_identity,
            manim: None,
            mlt: None,
        }
    }
}

pub struct PreparedMotionCancel {
    project: Uuid,
    stamp: RevisionStamp,
    start_request: String,
    start_dispatch: Uuid,
    renderer: CancelRenderer,
    origin: CancelOrigin,
    root_id: Uuid,
    request_id: String,
    request_sha256: String,
}

fn matching_manim_data<'a>(origin: &CancelOrigin, result: &'a Value) -> Option<&'a Value> {
    let manim = origin.manim.as_ref()?;
    let data = result.get("data")?;
    (result
        .pointer("/execution/dry_run")
        .and_then(Value::as_bool)
        == Some(false)
        && result
            .pointer("/execution/provenance/provider_generation")
            .and_then(Value::as_u64)
            == Some(origin.generation)
        && data.get("job_ref").and_then(Value::as_str) == Some(origin.job_ref.as_str())
        && data.get("plan_sha256").and_then(Value::as_str) == Some(manim.plan_sha256.as_str())
        && data.get("profile") == Some(&manim.profile)
        && data.get("source_file").and_then(Value::as_str) == Some(manim.source_file.as_str()))
    .then_some(data)
}

fn classify_cancel_reply(
    origin: &CancelOrigin,
    result: &Value,
) -> NativeResult<MotionCancelDisposition> {
    if let Some(mlt) = &origin.mlt {
        return match mlt.classify(&result["data"]) {
            Some(MltRenderCancellation::Requested) => Ok(MotionCancelDisposition::Requested),
            Some(MltRenderCancellation::Cancelled) => Ok(MotionCancelDisposition::Cancelled),
            Some(MltRenderCancellation::Finished) => Ok(MotionCancelDisposition::Finished),
            None => Err(backend(
                "MLT cancellation outcome is not confirmed for the original render",
            )
            .uncertain()),
        };
    }
    if origin.manim.is_some() {
        let data = matching_manim_data(origin, result).ok_or_else(|| {
            backend("Manim cancellation does not identify the original execution").uncertain()
        })?;
        let without_artifact = data.get("artifact") == Some(&Value::Null);
        return match data.get("state").and_then(Value::as_str) {
            Some("cancelling") if without_artifact => Ok(MotionCancelDisposition::Requested),
            Some("cancelled")
                if without_artifact && data.get("original_error") == Some(&Value::Null) =>
            {
                Ok(MotionCancelDisposition::Cancelled)
            }
            Some("succeeded" | "failed") => Ok(MotionCancelDisposition::Finished),
            _ => Err(backend("Manim cancellation outcome is not confirmed").uncertain()),
        };
    }
    if result.pointer("/data/job_ref").and_then(Value::as_str) != Some(origin.job_ref.as_str()) {
        return Err(backend("Motion Canvas cancellation returned a different job").uncertain());
    }
    match result.pointer("/data/state").and_then(Value::as_str) {
        // The pinned Driver reports both Running and Cancelling as rendering.
        // The acknowledged command proves a request, not process termination.
        Some("queued" | "starting" | "rendering") => Ok(MotionCancelDisposition::Requested),
        Some("cancelled") => Ok(MotionCancelDisposition::Cancelled),
        Some("succeeded" | "failed") => Ok(MotionCancelDisposition::Finished),
        _ => Err(backend("Motion Canvas cancellation returned an unknown job state").uncertain()),
    }
}

fn authorize_original_manim_job(
    project: &Project,
    job: &ProductionJobProjection,
    pair: &[ProductionReceipt],
) -> NativeResult<CancelOrigin> {
    const STARTS: &[&str] = &[
        "driver.manim-community.render.start",
        "driver.manim-community.static.render.start",
        "driver.manim-community.editable.render.start",
        "driver.manim-community.camera.render.start",
        "driver.manim-community.graph.render.start",
    ];
    let [intent, start] = pair else {
        return Err(invalid("The original Manim start pair is missing"));
    };
    if !STARTS.contains(&start.command.as_str()) {
        return Err(invalid("The selected job is not a Manim render start"));
    }
    let result = start.payload.get("result").unwrap_or(&Value::Null);
    let provider = CancelRenderer::Manim.provider();
    let reference = job.job_ref.strip_prefix("manim-");
    if !reference.is_some_and(|id| id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit()))
        || job.applicability != ProductionJobApplicability::Current
        || job.provider != provider
        || job.generation != project.generation
        || job.revision != project.revision
        || job.root_request_id != start.request_id
        || intent.id == start.id
        || intent.command != start.command
        || intent.stage != "dispatching"
        || start.stage != "completed"
        || intent.payload.get("mutation").and_then(Value::as_bool) != Some(true)
        || intent.request_id != start.request_id
        || intent.request_sha256 != start.request_sha256
        || !is_sha256(&start.request_sha256)
        || [intent, start].iter().any(|receipt| {
            receipt.project_id != project.id
                || receipt.generation != project.generation
                || receipt.revision != project.revision
        })
        || result.get("provenance_checked").and_then(Value::as_bool) != Some(true)
        || result
            .pointer("/execution/dry_run")
            .and_then(Value::as_bool)
            != Some(false)
        || result
            .pointer("/execution/provenance/provider")
            .and_then(Value::as_str)
            != Some(provider)
        || result
            .pointer("/execution/provenance/execution_provider")
            .and_then(Value::as_str)
            != Some(provider)
        || result
            .pointer("/execution/provenance/source")
            .and_then(Value::as_str)
            != Some("driver")
        || !result
            .pointer("/execution/provenance/descriptor_sha256")
            .and_then(Value::as_str)
            .is_some_and(is_sha256)
        || result.pointer("/data/job_ref").and_then(Value::as_str) != Some(job.job_ref.as_str())
        || result.pointer("/data/state").and_then(Value::as_str) != Some("rendering")
    {
        return Err(invalid("Select one authenticated original Manim render"));
    }
    let generation = result
        .pointer("/execution/provenance/provider_generation")
        .and_then(Value::as_u64)
        .filter(|&v| v != 0 && Some(v) == job.provider_generation)
        .ok_or_else(|| invalid("The original Manim provider generation is unavailable"))?;
    let plan_sha256 = result
        .pointer("/data/plan_sha256")
        .and_then(Value::as_str)
        .filter(|sha| is_sha256(sha))
        .ok_or_else(|| invalid("The original Manim plan digest is missing"))?;
    let profile = result
        .pointer("/data/profile")
        .filter(|profile| profile.is_object())
        .ok_or_else(|| invalid("The original Manim profile is missing"))?;
    let source_file = result
        .pointer("/data/source_file")
        .and_then(Value::as_str)
        .filter(|file| !file.is_empty() && file.len() <= 512 && !file.chars().any(char::is_control))
        .ok_or_else(|| invalid("The original Manim source file is missing"))?;
    let connection = intent
        .payload
        .get("connection")
        .and_then(Value::as_str)
        .filter(|sha| is_sha256(sha))
        .ok_or_else(|| invalid("The original Manim connection identity is missing"))?;
    Ok(CancelOrigin {
        job_ref: job.job_ref.clone(),
        generation,
        connection: connection.to_owned(),
        mlt: None,
        manim: Some(ManimCancelOrigin {
            plan_sha256: plan_sha256.to_owned(),
            profile: profile.clone(),
            source_file: source_file.to_owned(),
        }),
    })
}

pub struct AuthorizedManimStatusOrigin {
    resource: String,
    job: CancelOrigin,
}

pub fn authorize_original_manim_status(
    project: &Project,
    expected: &RevisionStamp,
    requested_ref: &str,
    job: &ProductionJobProjection,
    original_pair: &[ProductionReceipt],
) -> NativeResult<AuthorizedManimStatusOrigin> {
    let unresolved = matches!(
        job.state,
        ProductionJobState::OutcomeUnknown | ProductionJobState::CancelRequested
    ) || (job.manim_cancellation_attempted
        && matches!(
            job.state,
            ProductionJobState::Queued | ProductionJobState::Running
        ));
    if project.stamp() != *expected || requested_ref != job.job_ref.as_str() || !unresolved {
        return Err(invalid("Select one unresolved original Manim render"));
    }
    Ok(AuthorizedManimStatusOrigin {
        resource: expected.resource.clone(),
        job: authorize_original_manim_job(project, job, original_pair)?,
    })
}

impl ProductionClient {
    pub async fn observe_original_manim_status(
        &self,
        origin: &AuthorizedManimStatusOrigin,
    ) -> NativeResult<OwnerMotionStatusObservation> {
        if self.connection().resource != origin.resource
            || self.connection().identity()? != origin.job.connection
        {
            return Ok(original_status_response(
                &origin.job.job_ref,
                "unknown",
                "original_connection_changed",
                false,
                false,
            ));
        }
        let reply = self
            .execute(
                "driver.manim-community.render.status",
                json!({"job_ref": origin.job.job_ref}),
                false,
            )
            .await;
        Ok(classify_original_manim_status(
            &origin.job,
            reply.as_ref().ok().map(|reply| &reply.value),
        ))
    }
}

fn classify_original_manim_status(
    origin: &CancelOrigin,
    reply: Option<&Value>,
) -> OwnerMotionStatusObservation {
    let unknown = |diagnostic, generation_matches| {
        original_status_response(
            &origin.job_ref,
            "unknown",
            diagnostic,
            generation_matches,
            false,
        )
    };
    let Some(reply) = reply else {
        return unknown("broker_status_unavailable", false);
    };
    if reply.get("provenance_checked").and_then(Value::as_bool) != Some(true)
        || reply
            .pointer("/execution/provenance/provider")
            .and_then(Value::as_str)
            != Some(CancelRenderer::Manim.provider())
    {
        return unknown("native_job_identity_unconfirmed", false);
    }
    let Some(data) = matching_manim_data(origin, reply) else {
        return unknown("native_job_identity_unconfirmed", false);
    };
    let state = match data.get("state").and_then(Value::as_str) {
        Some("rendering") => "rendering",
        Some("cancelling") if data.get("artifact") == Some(&Value::Null) => "cancelling",
        Some("succeeded") => "succeeded_unverified",
        Some("failed") => "failed_unverified",
        Some("cancelled")
            if data.get("artifact") == Some(&Value::Null)
                && data.get("original_error") == Some(&Value::Null) =>
        {
            "cancelled_unverified"
        }
        _ => return unknown("native_state_unrecognized", true),
    };
    original_status_response(
        &origin.job_ref,
        state,
        "original_native_job_status_read_only",
        true,
        true,
    )
}

impl ProductionCoordinator {
    pub fn prepare_motion_cancel(
        &self,
        project_id: Uuid,
        stamp: &RevisionStamp,
        start_request: &str,
        job_ref: &str,
    ) -> NativeResult<PreparedMotionCancel> {
        self.prepare_cancel(
            project_id,
            stamp,
            start_request,
            job_ref,
            CancelRenderer::MotionCanvas,
        )
    }

    pub fn prepare_manim_cancel(
        &self,
        project_id: Uuid,
        stamp: &RevisionStamp,
        start_request: &str,
        job_ref: &str,
    ) -> NativeResult<PreparedMotionCancel> {
        self.prepare_cancel(
            project_id,
            stamp,
            start_request,
            job_ref,
            CancelRenderer::Manim,
        )
    }

    pub fn prepare_mlt_render_cancel(
        &self,
        project_id: Uuid,
        stamp: &RevisionStamp,
        start_request: &str,
        job_ref: &str,
    ) -> NativeResult<PreparedMotionCancel> {
        self.prepare_cancel(
            project_id,
            stamp,
            start_request,
            job_ref,
            CancelRenderer::Mlt,
        )
    }

    fn prepare_cancel(
        &self,
        project_id: Uuid,
        stamp: &RevisionStamp,
        start_request: &str,
        job_ref: &str,
        renderer: CancelRenderer,
    ) -> NativeResult<PreparedMotionCancel> {
        let project = self.service.project(project_id).map_err(storage_error)?;
        if project.stamp() != *stamp || self.client.connection().resource != stamp.resource {
            return Err(invalid("Cancellation belongs to a different saved project"));
        }
        let watermark = self
            .service
            .production_receipt_watermark(project_id)
            .map_err(storage_error)?;
        let jobs = self
            .service
            .production_jobs_snapshot(project_id, &watermark)
            .map_err(storage_error)?;
        let job = jobs
            .iter()
            .find(|job| {
                job.root_request_id == start_request
                    && job.job_ref == job_ref
                    && job.provider == renderer.provider()
                    && job.generation == stamp.generation
                    && job.revision == stamp.revision
            })
            .ok_or_else(|| invalid("Select one acknowledged original native render"))?;
        let pair = self
            .service
            .original_production_receipt_pair(project_id, start_request)
            .map_err(storage_error)?;
        let origin = match renderer {
            CancelRenderer::MotionCanvas => {
                authorize_original_motion_cancel(&project, stamp, job_ref, job, &pair)?.into()
            }
            CancelRenderer::Manim => {
                if job.manim_cancellation_attempted
                    || job.cancellation_requested
                    || !matches!(
                        job.state,
                        ProductionJobState::Queued | ProductionJobState::Running
                    )
                {
                    return Err(invalid(
                        "Only an active original Manim render can be cancelled",
                    ));
                }
                authorize_original_manim_job(&project, job, &pair)?
            }
            CancelRenderer::Mlt => {
                if !job.mlt_cancellation_eligible
                    || job.mlt_cancellation_attempted
                    || job.cancellation_requested
                    || job.applicability != ProductionJobApplicability::Current
                    || !matches!(
                        job.state,
                        ProductionJobState::Queued | ProductionJobState::Running
                    )
                {
                    return Err(invalid(
                        "Only an active, original budgeted hybrid MLT render can be cancelled",
                    ));
                }
                let [dispatch, start] = pair.as_slice() else {
                    return Err(invalid("The original MLT start pair is missing"));
                };
                let mlt = original_mlt_render(dispatch, start, job_ref)
                    .filter(|original| {
                        Some(original.provider_generation) == job.provider_generation
                    })
                    .ok_or_else(|| {
                        invalid("The original MLT render lost its source or provider binding")
                    })?;
                CancelOrigin {
                    job_ref: mlt.job.clone(),
                    generation: mlt.provider_generation,
                    connection: mlt.connection.clone(),
                    manim: None,
                    mlt: Some(mlt),
                }
            }
        };
        if origin.connection != self.client.connection().identity()? {
            return Err(invalid("The original production connection changed"));
        }
        let [dispatch, start] = pair.as_slice() else {
            return Err(invalid("The original native start pair changed"));
        };
        let budget = self
            .service
            .root_operation_budget_for_dispatch(dispatch)
            .map_err(storage_error)?
            .ok_or_else(|| invalid("The original render has no retained budget debit"))?;
        if budget.generation != stamp.generation
            || budget.revision != stamp.revision
            || !self
                .service
                .production_receipt_committed_before(project_id, dispatch.id, start.id)
                .map_err(storage_error)?
        {
            return Err(invalid(
                "Cancellation cannot prove the original render budget and order",
            ));
        }
        if let Some(mlt) = &origin.mlt
            && (mlt.source.root_id != budget.root_id
                || budget.limits.attempts.saturating_sub(budget.spent.attempts)
                    < super::hybrid_budget::MLT_RENDER_CANCEL_ATTEMPTS)
        {
            return Err(invalid("Original MLT cancellation budget is unavailable"));
        }
        let request_id = format!("{}:{}", renderer.request_prefix(), dispatch.id);
        let mut source = json!({
            "project_id": project_id,
            "stamp": stamp,
            "start_dispatch": dispatch.id,
            "start_request": start_request,
            "start_digest": dispatch.request_sha256,
            "job_ref": origin.job_ref,
            "provider_generation": origin.generation,
            "connection": origin.connection,
        });
        if let Some(manim) = &origin.manim {
            source["plan_sha256"] = json!(manim.plan_sha256);
            source["profile"] = manim.profile.clone();
            source["source_file"] = json!(manim.source_file);
        }
        if let Some(mlt) = &origin.mlt {
            source["mlt_cancel_origin"] = json!(mlt);
        }
        let request_sha256 = request_digest(renderer.command(), &source)?;
        if self
            .service
            .production_receipt_watermark(project_id)
            .map_err(storage_error)?
            != watermark
        {
            return Err(invalid(
                "Original render observations changed during preparation",
            ));
        }
        Ok(PreparedMotionCancel {
            project: project_id,
            stamp: stamp.clone(),
            start_request: start_request.to_owned(),
            start_dispatch: dispatch.id,
            renderer,
            origin,
            root_id: budget.root_id,
            request_id,
            request_sha256,
        })
    }

    /// The caller must re-admit the current owner immediately before the debit.
    /// Receipt custody remains active until the response is durably recorded.
    pub async fn cancel_prepared_motion(
        &self,
        prepared: PreparedMotionCancel,
        authorize_dispatch: impl FnOnce() -> NativeResult<()>,
    ) -> NativeResult<MotionCancelDisposition> {
        if prepared.renderer != CancelRenderer::MotionCanvas {
            return Err(invalid("Cancellation belongs to another renderer"));
        }
        self.cancel_prepared_render(prepared, authorize_dispatch)
            .await
    }

    pub async fn cancel_prepared_manim(
        &self,
        prepared: PreparedMotionCancel,
        authorize_dispatch: impl FnOnce() -> NativeResult<()>,
    ) -> NativeResult<MotionCancelDisposition> {
        if prepared.renderer != CancelRenderer::Manim {
            return Err(invalid("Cancellation belongs to another renderer"));
        }
        self.cancel_prepared_render(prepared, authorize_dispatch)
            .await
    }

    pub async fn cancel_prepared_mlt_render(
        &self,
        prepared: PreparedMotionCancel,
        authorize_dispatch: impl FnOnce() -> NativeResult<()>,
    ) -> NativeResult<MotionCancelDisposition> {
        if prepared.renderer != CancelRenderer::Mlt {
            return Err(invalid("Cancellation belongs to another renderer"));
        }
        self.cancel_prepared_render(prepared, authorize_dispatch)
            .await
    }

    async fn cancel_prepared_render(
        &self,
        prepared: PreparedMotionCancel,
        authorize_dispatch: impl FnOnce() -> NativeResult<()>,
    ) -> NativeResult<MotionCancelDisposition> {
        // Any earlier cancellation attempt retains its identity, even if its
        // response was lost or another invocation is still waiting for it.
        if self
            .service
            .latest_production_receipt(prepared.project, &prepared.request_id)
            .map_err(storage_error)?
            .is_some()
        {
            return Ok(MotionCancelDisposition::OutcomeUnknown);
        }
        let binding = match prepared.renderer {
            CancelRenderer::MotionCanvas => {
                self.client
                    .bind_motion_cancel(prepared.origin.generation)
                    .await?
            }
            CancelRenderer::Manim => {
                self.client
                    .bind_manim_cancel(prepared.origin.generation)
                    .await?
            }
            CancelRenderer::Mlt => {
                self.client
                    .bind_mlt_render_cancel(prepared.origin.generation)
                    .await?
            }
        };
        let current = self.prepare_cancel(
            prepared.project,
            &prepared.stamp,
            &prepared.start_request,
            &prepared.origin.job_ref,
            prepared.renderer,
        )?;
        if current.request_sha256 != prepared.request_sha256 || current.root_id != prepared.root_id
        {
            return Err(invalid(
                "Original render authority changed before cancellation",
            ));
        }
        let job_ref = &prepared.origin.job_ref;
        let command = prepared.renderer.command();
        let mut custody =
            self.receipt_custody
                .reserve(true, &prepared.request_id, command, Some(job_ref))?;
        let mut receipt = ProductionReceiptInput {
            project_id: prepared.project,
            generation: prepared.stamp.generation,
            revision: prepared.stamp.revision,
            request_id: prepared.request_id,
            request_sha256: prepared.request_sha256,
            command: command.into(),
            stage: "dispatching".into(),
            payload: json!({
                "mutation": true,
                "job_ref": job_ref,
                "connection": prepared.origin.connection,
                "provider_binding": binding.receipt_context(),
                "start_dispatch": prepared.start_dispatch,
                "start_request": prepared.start_request,
            }),
        };
        if let Some(mlt) = &prepared.origin.mlt {
            receipt.payload["mlt_cancel_origin"] = json!(mlt);
        }
        authorize_dispatch()?;
        let debit = self
            .service
            .admit_root_operation_dispatch(RootDispatchBudgetInput {
                root_id: prepared.root_id,
                receipt: receipt.clone(),
                units: RootBudgetUnits {
                    attempts: match prepared.renderer {
                        CancelRenderer::Mlt => super::hybrid_budget::MLT_RENDER_CANCEL_ATTEMPTS,
                        _ => 1,
                    },
                    output_bytes: match prepared.renderer {
                        CancelRenderer::MotionCanvas => MOTION_ROOT_FRAME_RESERVE_MIN_BYTES,
                        CancelRenderer::Manim | CancelRenderer::Mlt => 0,
                    },
                    ..RootBudgetUnits::default()
                },
            });
        match debit {
            Ok(RootDispatchBudgetOutcome::Admitted(_)) => {}
            Ok(RootDispatchBudgetOutcome::AlreadyCompleted(_))
            | Err(motionwright_storage::StorageError::RequestReuse) => {
                return Ok(MotionCancelDisposition::OutcomeUnknown);
            }
            Err(error) => return Err(storage_error(error)),
        }
        let args = match prepared.renderer {
            CancelRenderer::Mlt => json!({"job": job_ref}),
            _ => json!({"job_ref": job_ref}),
        };
        let transport = self
            .client
            .execute_bound_media_transport(&binding, command, args, true)
            .await;
        let disposition = match transport {
            Ok(observed) => {
                match binding
                    .qualify_result(&observed, command, true)
                    .and_then(|result| {
                        classify_cancel_reply(&prepared.origin, &result)
                            .map(|disposition| (disposition, result))
                    }) {
                    Ok((disposition, result)) => {
                        receipt.stage = "completed".into();
                        receipt.payload["result"] = result;
                        receipt.payload["cancellation"] = json!(disposition);
                        disposition
                    }
                    Err(error) => {
                        receipt.stage = "outcome_unknown".into();
                        receipt.payload["result"] = observed.value;
                        receipt.payload["error"] = json!({"code":error.code});
                        MotionCancelDisposition::OutcomeUnknown
                    }
                }
            }
            Err(error) => {
                receipt.payload["error"] = json!({"code":error.code});
                if error.outcome_known
                    && matches!(
                        error.code,
                        ErrorCode::PolicyDenied | ErrorCode::ConsentRequired
                    )
                {
                    receipt.stage = "failed_known".into();
                    MotionCancelDisposition::NotApplied
                } else {
                    receipt.stage = "outcome_unknown".into();
                    MotionCancelDisposition::OutcomeUnknown
                }
            }
        };
        custody.observe(receipt);
        match self
            .service
            .append_production_receipt(custody.attempted_receipt())
        {
            Ok(_) => {
                custody.confirmed();
                Ok(disposition)
            }
            Err(error) => {
                custody.failed(error);
                Ok(MotionCancelDisposition::OutcomeUnknown)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manim_reply_fixture() -> (CancelOrigin, Value) {
        let origin = CancelOrigin {
            job_ref: "manim-0123456789abcdef0123456789abcdef".into(),
            generation: 7,
            connection: "b".repeat(64),
            mlt: None,
            manim: Some(ManimCancelOrigin {
                plan_sha256: "a".repeat(64),
                profile: json!({"frame_rate":30,"first_frame":0,"end_frame_exclusive":10}),
                source_file: "source.py".into(),
            }),
        };
        let manim = origin.manim.as_ref().unwrap();
        let requested = json!({
            "data":{
                "job_ref":origin.job_ref,"state":"cancelling","artifact":null,"original_error":null,
                "plan_sha256":manim.plan_sha256,"profile":manim.profile,"source_file":manim.source_file,
            },
            "provenance_checked":true,
            "execution":{"dry_run":false,"provenance":{"provider":"driver:manim-community","provider_generation":origin.generation}},
        });
        (origin, requested)
    }

    #[test]
    fn manim_cancel_ack_requires_the_same_source_plan_profile_and_generation() {
        let (origin, requested) = manim_reply_fixture();
        assert_eq!(
            classify_cancel_reply(&origin, &requested).unwrap(),
            MotionCancelDisposition::Requested
        );
        let mut cancelled = requested.clone();
        cancelled["data"]["state"] = json!("cancelled");
        assert_eq!(
            classify_cancel_reply(&origin, &cancelled).unwrap(),
            MotionCancelDisposition::Cancelled
        );
        let mut finished = requested;
        finished["data"]["state"] = json!("succeeded");
        assert_eq!(
            classify_cancel_reply(&origin, &finished).unwrap(),
            MotionCancelDisposition::Finished
        );
        for (pointer, replacement) in [
            ("/data/job_ref", json!("another-job")),
            ("/data/source_file", json!("another.py")),
            ("/data/plan_sha256", json!("c".repeat(64))),
            ("/data/profile", json!({"mode":"other"})),
            ("/execution/provenance/provider_generation", json!(9)),
            ("/execution/dry_run", json!(true)),
            ("/data/artifact", json!({"not_null":true})),
            ("/data/original_error", json!({"not_null":true})),
            ("/data/state", json!("rendering")),
        ] {
            let mut rejected = cancelled.clone();
            *rejected.pointer_mut(pointer).unwrap() = replacement;
            assert!(
                !classify_cancel_reply(&origin, &rejected)
                    .unwrap_err()
                    .outcome_known
            );
        }
    }

    #[test]
    fn manim_status_read_keeps_foreign_observations_unknown_and_verifies_no_artifact() {
        let (origin, mut reply) = manim_reply_fixture();
        assert_eq!(
            classify_original_manim_status(&origin, Some(&reply)).provider_state,
            "cancelling"
        );
        reply["data"]["state"] = json!("cancelled");
        let status = classify_original_manim_status(&origin, Some(&reply));
        assert_eq!(status.job_ref, origin.job_ref);
        assert_eq!(status.provider_state, "cancelled_unverified");
        assert!(
            status.read_only
                && status.broker_observed
                && status.provider_generation_matches_original_start
        );
        assert!(
            !status.native_result_verified
                && !status.output_bytes_verified
                && !status.automatic_retry_permitted
        );
        for (pointer, replacement) in [
            ("/execution/provenance/provider_generation", json!(8)),
            (
                "/execution/provenance/provider",
                json!("driver:motion-canvas"),
            ),
            ("/provenance_checked", json!(false)),
            ("/data/profile", json!({})),
            ("/data/source_file", json!("other.py")),
            ("/data/artifact", json!({"forged":true})),
        ] {
            let mut foreign = reply.clone();
            *foreign.pointer_mut(pointer).unwrap() = replacement;
            let status = classify_original_manim_status(&origin, Some(&foreign));
            assert_eq!(status.provider_state, "unknown");
            assert!(
                !status.broker_observed
                    && !status.native_result_verified
                    && !status.output_bytes_verified
            );
        }
    }

    #[test]
    fn cancellation_ack_distinguishes_active_terminal_and_wrong_job() {
        let origin = AuthorizedMotionStatusOrigin::from_cancel_fixture("exact-job", 7).into();
        let outcome = |job: &str, state: &str| {
            classify_cancel_reply(&origin, &json!({"data":{"job_ref":job,"state":state}}))
        };
        assert_eq!(
            outcome("exact-job", "rendering").unwrap(),
            MotionCancelDisposition::Requested
        );
        assert_eq!(
            outcome("exact-job", "cancelled").unwrap(),
            MotionCancelDisposition::Cancelled
        );
        assert_eq!(
            outcome("exact-job", "succeeded").unwrap(),
            MotionCancelDisposition::Finished
        );
        assert_eq!(
            outcome("exact-job", "failed").unwrap(),
            MotionCancelDisposition::Finished
        );
        assert!(!outcome("wrong-job", "cancelled").unwrap_err().outcome_known);
        assert!(
            !outcome("exact-job", "unfamiliar")
                .unwrap_err()
                .outcome_known
        );
    }
}
