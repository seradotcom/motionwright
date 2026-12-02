//! Cancel one acknowledged Motion Canvas render through its original provider.
use super::{provider_binding::MOTION_CANCEL, *};
use crate::owner_reconciliation::{AuthorizedMotionStatusOrigin, authorize_original_motion_cancel};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MotionCancelDisposition {
    Requested,
    Cancelled,
    Finished,
    NotApplied,
    OutcomeUnknown,
}

pub struct PreparedMotionCancel {
    project: Uuid,
    stamp: RevisionStamp,
    start_request: String,
    start_dispatch: Uuid,
    origin: AuthorizedMotionStatusOrigin,
    root_id: Uuid,
    request_id: String,
    request_sha256: String,
}

fn classify_cancel_reply(
    origin: &AuthorizedMotionStatusOrigin,
    result: &Value,
) -> NativeResult<MotionCancelDisposition> {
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

impl ProductionCoordinator {
    pub fn prepare_motion_cancel(
        &self,
        project_id: Uuid,
        stamp: &RevisionStamp,
        start_request: &str,
        job_ref: &str,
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
                    && job.provider == "driver:motion-canvas"
                    && job.generation == stamp.generation
                    && job.revision == stamp.revision
            })
            .ok_or_else(|| invalid("Select one acknowledged original Motion Canvas render"))?;
        let pair = self
            .service
            .original_production_receipt_pair(project_id, start_request)
            .map_err(storage_error)?;
        let origin = authorize_original_motion_cancel(&project, stamp, job_ref, job, &pair)?;
        if origin.connection_identity != self.client.connection().identity()? {
            return Err(invalid(
                "The original Motion Canvas production connection changed",
            ));
        }
        let [dispatch, start] = pair.as_slice() else {
            return Err(invalid("The original Motion Canvas start pair changed"));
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
        let request_id = format!("motion-canvas.cancel:{}", dispatch.id);
        let request_sha256 = request_digest(
            MOTION_CANCEL,
            &json!({
                "project_id": project_id,
                "stamp": stamp,
                "start_dispatch": dispatch.id,
                "start_request": start_request,
                "start_digest": dispatch.request_sha256,
                "job_ref": origin.job_ref,
                "provider_generation": origin.start_provider_generation,
                "connection": origin.connection_identity,
            }),
        )?;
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
        let binding = self
            .client
            .bind_motion_cancel(prepared.origin.start_provider_generation)
            .await?;
        let current = self.prepare_motion_cancel(
            prepared.project,
            &prepared.stamp,
            &prepared.start_request,
            &prepared.origin.job_ref,
        )?;
        if current.request_sha256 != prepared.request_sha256 || current.root_id != prepared.root_id
        {
            return Err(invalid(
                "Original render authority changed before cancellation",
            ));
        }
        let job_ref = &prepared.origin.job_ref;
        let mut custody = self.receipt_custody.reserve(
            true,
            &prepared.request_id,
            MOTION_CANCEL,
            Some(job_ref),
        )?;
        let mut receipt = ProductionReceiptInput {
            project_id: prepared.project,
            generation: prepared.stamp.generation,
            revision: prepared.stamp.revision,
            request_id: prepared.request_id,
            request_sha256: prepared.request_sha256,
            command: MOTION_CANCEL.into(),
            stage: "dispatching".into(),
            payload: json!({
                "mutation": true,
                "job_ref": job_ref,
                "connection": prepared.origin.connection_identity,
                "provider_binding": binding.receipt_context(),
                "start_dispatch": prepared.start_dispatch,
                "start_request": prepared.start_request,
            }),
        };
        authorize_dispatch()?;
        let debit = self
            .service
            .admit_root_operation_dispatch(RootDispatchBudgetInput {
                root_id: prepared.root_id,
                receipt: receipt.clone(),
                units: RootBudgetUnits {
                    attempts: 1,
                    output_bytes: MOTION_ROOT_FRAME_RESERVE_MIN_BYTES,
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
        let transport = self
            .client
            .execute_bound_media_transport(
                &binding,
                MOTION_CANCEL,
                json!({"job_ref": job_ref}),
                true,
            )
            .await;
        let disposition = match transport {
            Ok(observed) => match binding
                .qualify_result(&observed, MOTION_CANCEL, true)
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
            },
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

    #[test]
    fn cancellation_ack_distinguishes_active_terminal_and_wrong_job() {
        let origin = AuthorizedMotionStatusOrigin::from_cancel_fixture("exact-job", 7);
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
