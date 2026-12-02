//! v0.1 owner-initiated, read-only reconciliation of an *acknowledged* job.
//! Never dispatch render.start, retry a native job or treat status as media proof.
use crate::production::ProductionClient;
use motionwright_domain::{Project, RevisionStamp};
use motionwright_service::{
    ProductionJobApplicability, ProductionJobProjection, ProductionJobState,
};
use motionwright_storage::ProductionReceipt;
use semwright_native_sdk::{Error, ErrorCode, Result as NativeResult, Value};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuthorizedMotionStatusOrigin {
    pub(crate) job_ref: String,
    pub(crate) start_provider_generation: u64,
    resource: String,
    pub(crate) connection_identity: String,
}

#[cfg(test)]
impl AuthorizedMotionStatusOrigin {
    pub(crate) fn from_cancel_fixture(job_ref: &str, generation: u64) -> Self {
        Self {
            job_ref: job_ref.to_owned(),
            start_provider_generation: generation,
            resource: "project:test".into(),
            connection_identity: "a".repeat(64),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct OwnerMotionStatusObservation {
    pub schema: String,
    pub job_ref: String,
    /// UNKNOWN never upgrades a local receipt to SUCCESS or FAILED.
    pub provider_state: String,
    pub diagnostic: String,
    pub provider_generation_matches_original_start: bool,
    pub source_authority_checked: bool,
    pub broker_observed: bool,
    pub read_only: bool,
    pub native_result_verified: bool,
    pub output_bytes_verified: bool,
    pub automatic_retry_permitted: bool,
}

fn deny(message: &'static str) -> Error {
    Error::new(ErrorCode::StaleReference, message)
}

/// Authorize this *read* from existing application-owned source receipts,
/// not from a user-supplied job name, screenshot or arbitrary driver file.
/// Full jobs enumeration must be against the same receipt watermark.
pub fn authorize_original_motion_status(
    project: &Project,
    expected: &RevisionStamp,
    requested_ref: &str,
    job: &ProductionJobProjection,
    original_pair: &[ProductionReceipt],
) -> NativeResult<AuthorizedMotionStatusOrigin> {
    let unresolved = matches!(
        job.state,
        ProductionJobState::OutcomeUnknown | ProductionJobState::CancelRequested
    ) || (job.motion_cancellation_attempted
        && matches!(
            job.state,
            ProductionJobState::Queued | ProductionJobState::Running
        ));
    if !unresolved {
        return Err(deny("This job has no unresolved status to observe"));
    }
    authorize_original_motion_start(project, expected, requested_ref, job, original_pair)
}

/// Cancellation requires an acknowledged active job. An uncertain cancellation
/// may be observed through the separate status operation, never resubmitted here.
pub(crate) fn authorize_original_motion_cancel(
    project: &Project,
    expected: &RevisionStamp,
    requested_ref: &str,
    job: &ProductionJobProjection,
    original_pair: &[ProductionReceipt],
) -> NativeResult<AuthorizedMotionStatusOrigin> {
    if job.cancellation_requested
        || job.motion_cancellation_attempted
        || !matches!(
            job.state,
            ProductionJobState::Queued | ProductionJobState::Running
        )
    {
        return Err(deny(
            "Only an acknowledged active original render can be cancelled",
        ));
    }
    authorize_original_motion_start(project, expected, requested_ref, job, original_pair)
}

fn authorize_original_motion_start(
    project: &Project,
    expected: &RevisionStamp,
    requested_ref: &str,
    job: &ProductionJobProjection,
    original_pair: &[ProductionReceipt],
) -> NativeResult<AuthorizedMotionStatusOrigin> {
    let [dispatch, acknowledged_start] = original_pair else {
        return Err(deny(
            "Original native render dispatch and acknowledgement are required",
        ));
    };
    if expected.resource != project.resource_key()
        || expected.generation != project.generation
        || expected.revision != project.revision
        || requested_ref.is_empty()
        || requested_ref.len() > 512
        || !requested_ref.bytes().all(|b| b.is_ascii_graphic())
    {
        return Err(deny("Owner native job observation is not source-bound"));
    }
    if job.job_ref != requested_ref
        || job.provider != "driver:motion-canvas"
        || job.generation != project.generation
        || job.revision != project.revision
        || job.applicability != ProductionJobApplicability::Current
        || job.root_request_id != acknowledged_start.request_id
        || dispatch.request_id != acknowledged_start.request_id
        || dispatch.request_sha256 != acknowledged_start.request_sha256
        || !lowercase_sha256(&dispatch.request_sha256)
        || dispatch.id == acknowledged_start.id
        || dispatch.project_id != project.id
        || dispatch.generation != project.generation
        || dispatch.revision != project.revision
        || dispatch.command != acknowledged_start.command
        || dispatch.stage != "dispatching"
        || dispatch.payload.get("mutation").and_then(Value::as_bool) != Some(true)
        || acknowledged_start.project_id != project.id
        || acknowledged_start.generation != project.generation
        || acknowledged_start.revision != project.revision
        || acknowledged_start.command != "driver.motion-canvas.render.start"
        || acknowledged_start.stage != "completed"
        || acknowledged_start
            .payload
            .pointer("/result/provenance_checked")
            .and_then(Value::as_bool)
            != Some(true)
        || acknowledged_start
            .payload
            .pointer("/result/execution/dry_run")
            .and_then(Value::as_bool)
            != Some(false)
        || acknowledged_start
            .payload
            .pointer("/result/data/job_ref")
            .and_then(Value::as_str)
            != Some(requested_ref)
        || acknowledged_start
            .payload
            .pointer("/result/execution/provenance/provider")
            .and_then(Value::as_str)
            != Some("driver:motion-canvas")
        || acknowledged_start
            .payload
            .pointer("/result/execution/provenance/execution_provider")
            .and_then(Value::as_str)
            != Some("driver:motion-canvas")
        || acknowledged_start
            .payload
            .pointer("/result/execution/provenance/source")
            .and_then(Value::as_str)
            != Some("driver")
        || !acknowledged_start
            .payload
            .pointer("/result/execution/provenance/descriptor_sha256")
            .and_then(Value::as_str)
            .is_some_and(lowercase_sha256)
    {
        return Err(deny(
            "The requested native job has no matching acknowledged original start",
        ));
    }
    let original_generation = acknowledged_start
        .payload
        .pointer("/result/execution/provenance/provider_generation")
        .and_then(Value::as_u64)
        .ok_or_else(|| deny("Original native render provider generation is not proven"))?;
    if job.provider_generation != Some(original_generation) {
        return Err(deny(
            "The saved job history does not identify a unique original provider generation",
        ));
    }
    let connection_identity = dispatch
        .payload
        .get("connection")
        .and_then(Value::as_str)
        .filter(|digest| lowercase_sha256(digest))
        .ok_or_else(|| deny("Original native render connection is not proven"))?;
    Ok(AuthorizedMotionStatusOrigin {
        job_ref: requested_ref.to_owned(),
        start_provider_generation: original_generation,
        resource: expected.resource.clone(),
        connection_identity: connection_identity.to_owned(),
    })
}

fn lowercase_sha256(digest: &str) -> bool {
    digest.len() == 64
        && digest
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

impl ProductionClient {
    pub async fn observe_original_motion_status(
        &self,
        origin: &AuthorizedMotionStatusOrigin,
    ) -> NativeResult<OwnerMotionStatusObservation> {
        if self.connection().resource != origin.resource
            || self.connection().identity()? != origin.connection_identity
        {
            return Ok(response(
                origin,
                "unknown",
                "original_connection_changed",
                false,
                false,
            ));
        }
        let reply = self
            .execute(
                "driver.motion-canvas.render.status",
                serde_json::json!({"job_ref": origin.job_ref}),
                false,
            )
            .await;
        Ok(classify_original_motion_status(
            origin,
            reply.as_ref().ok().map(|reply| &reply.value),
        ))
    }
}

fn response(
    origin: &AuthorizedMotionStatusOrigin,
    state: &'static str,
    diagnostic: &'static str,
    generation_matches: bool,
    broker_observed: bool,
) -> OwnerMotionStatusObservation {
    original_status_response(
        &origin.job_ref,
        state,
        diagnostic,
        generation_matches,
        broker_observed,
    )
}

pub(crate) fn original_status_response(
    job_ref: &str,
    state: &str,
    diagnostic: &str,
    generation_matches: bool,
    broker_observed: bool,
) -> OwnerMotionStatusObservation {
    OwnerMotionStatusObservation {
        schema: "motionwright.v01-owner-native-status/1".into(),
        job_ref: job_ref.into(),
        provider_state: state.into(),
        diagnostic: diagnostic.into(),
        provider_generation_matches_original_start: generation_matches,
        source_authority_checked: true,
        broker_observed,
        read_only: true,
        native_result_verified: false,
        output_bytes_verified: false,
        automatic_retry_permitted: false,
    }
}

/// Classify a single read-only canonical Broker status response. No data
/// from an unknown generation or job_ref can promote an original job.
/// Messages are closed, constant labels; private provider text never enters UI.
fn classify_original_motion_status(
    origin: &AuthorizedMotionStatusOrigin,
    broker_response: Option<&Value>,
) -> OwnerMotionStatusObservation {
    let Some(reply) = broker_response else {
        return response(origin, "unknown", "broker_status_unavailable", false, false);
    };
    let observed_ref = reply.pointer("/data/job_ref").and_then(Value::as_str);
    let observed_provider = reply
        .pointer("/execution/provenance/provider")
        .and_then(Value::as_str);
    let observed_generation = reply
        .pointer("/execution/provenance/provider_generation")
        .and_then(Value::as_u64);
    if observed_ref != Some(origin.job_ref.as_str())
        || observed_provider != Some("driver:motion-canvas")
    {
        return response(
            origin,
            "unknown",
            "native_job_identity_unconfirmed",
            false,
            false,
        );
    }
    if observed_generation != Some(origin.start_provider_generation) {
        return response(
            origin,
            "unknown",
            "provider_generation_changed",
            false,
            false,
        );
    }
    let Some(state) = reply.pointer("/data/state").and_then(Value::as_str) else {
        return response(origin, "unknown", "native_state_missing", true, false);
    };
    if !matches!(
        state,
        "queued" | "starting" | "rendering" | "succeeded" | "failed" | "cancelled"
    ) {
        return response(origin, "unknown", "native_state_unrecognized", true, false);
    }
    // Even a native SUCCEEDED status is only a status observation, not
    // render.result + composition.verify + decoded-media proof.
    response(
        origin,
        match state {
            "queued" => "queued",
            "starting" => "starting",
            "rendering" => "rendering",
            "succeeded" => "succeeded_unverified",
            "failed" => "failed_unverified",
            "cancelled" => "cancelled_unverified",
            _ => unreachable!(),
        },
        "original_native_job_status_read_only",
        true,
        true,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use motionwright_service::ProductionJobProgress;
    use motionwright_storage::ProductionReceipt;
    use serde_json::json;
    use uuid::Uuid;

    fn scenario() -> (Project, ProductionJobProjection, ProductionReceipt) {
        let project = Project::new("Original owner native render").unwrap();
        let job_ref = "original-job:one".to_string();
        let start = ProductionReceipt {
            id: Uuid::now_v7(),
            project_id: project.id,
            generation: project.generation,
            revision: project.revision,
            request_id: "owner-first-original-start".into(),
            request_sha256: "a".repeat(64),
            command: "driver.motion-canvas.render.start".into(),
            stage: "completed".into(),
            payload: json!({"result": {
                "data":{"job_ref": job_ref},
                "provenance_checked":true,
                "execution":{"dry_run":false,"provenance":{
                    "provider":"driver:motion-canvas","provider_generation":7,
                    "source":"driver","execution_provider":"driver:motion-canvas","descriptor_sha256":"c".repeat(64)
                }}
            }}),
            created_at: "2026-10-12T07:00:00Z".into(),
        };
        let job = ProductionJobProjection {
            job_ref,
            provider: "driver:motion-canvas".into(),
            root_request_id: start.request_id.clone(),
            generation: project.generation,
            revision: project.revision,
            state: ProductionJobState::OutcomeUnknown,
            cancellation_requested: false,
            motion_cancellation_attempted: false,
            manim_cancellation_attempted: false,
            mlt_cancellation_attempted: false,
            mlt_cancellation_eligible: false,
            applicability: ProductionJobApplicability::Current,
            last_command: "driver.motion-canvas.render.status".into(),
            created_at: start.created_at.clone(),
            last_observed_at: start.created_at.clone(),
            local_observations: 2,
            provider_generation: Some(7),
            progress: None::<ProductionJobProgress>,
            artifact_available: false,
            result_available: false,
            last_observation: motionwright_service::ProductionObservationState::OutcomeUnknown,
            mlt_closure: None,
        };
        (project, job, start)
    }

    fn pair(start: &ProductionReceipt) -> [ProductionReceipt; 2] {
        let mut original = start.clone();
        original.id = Uuid::now_v7();
        original.stage = "dispatching".into();
        original.payload = json!({"mutation":true,"connection":"b".repeat(64)});
        [original, start.clone()]
    }

    #[test]
    fn exact_acknowledged_start_authorizes_only_one_read() {
        let (project, job, start) = scenario();
        let origin = authorize_original_motion_status(
            &project,
            &RevisionStamp::from(&project),
            &job.job_ref,
            &job,
            &pair(&start),
        )
        .unwrap();
        assert_eq!(origin.start_provider_generation, 7);
    }

    #[test]
    fn foreign_job_generation_and_unacknowledged_or_unscoped_start_rejected() {
        let (project, job, start) = scenario();
        let mut bad = job.clone();
        bad.job_ref = "foreign-job".into();
        assert!(
            authorize_original_motion_status(
                &project,
                &RevisionStamp::from(&project),
                &bad.job_ref,
                &bad,
                &pair(&start)
            )
            .is_err()
        );
        bad = job.clone();
        bad.generation = Uuid::new_v4();
        assert!(
            authorize_original_motion_status(
                &project,
                &RevisionStamp::from(&project),
                &bad.job_ref,
                &bad,
                &pair(&start)
            )
            .is_err()
        );
        let mut bad_start = start.clone();
        bad_start.stage = "dispatching".into();
        assert!(
            authorize_original_motion_status(
                &project,
                &RevisionStamp::from(&project),
                &job.job_ref,
                &job,
                &pair(&bad_start)
            )
            .is_err()
        );
        bad_start = start.clone();
        bad_start.payload = json!({"result":{"data":{"job_ref":"foreign"}}});
        assert!(
            authorize_original_motion_status(
                &project,
                &RevisionStamp::from(&project),
                &job.job_ref,
                &job,
                &pair(&bad_start)
            )
            .is_err()
        );
    }

    #[test]
    fn current_successful_or_stale_jobs_cannot_be_used_as_unknown_recovery() {
        let (project, mut job, start) = scenario();
        job.state = ProductionJobState::Succeeded;
        assert!(
            authorize_original_motion_status(
                &project,
                &RevisionStamp::from(&project),
                &job.job_ref,
                &job,
                &pair(&start)
            )
            .is_err()
        );
        job.state = ProductionJobState::CancelRequested;
        job.applicability = ProductionJobApplicability::Stale;
        assert!(
            authorize_original_motion_status(
                &project,
                &RevisionStamp::from(&project),
                &job.job_ref,
                &job,
                &pair(&start)
            )
            .is_err()
        );
    }

    #[test]
    fn only_the_active_acknowledged_original_can_authorize_cancellation() {
        let (project, mut job, start) = scenario();
        let stamp = project.stamp();
        let original = pair(&start);
        let authorize = |job: &ProductionJobProjection, pair: &[ProductionReceipt]| {
            authorize_original_motion_cancel(
                &project,
                &stamp,
                start.payload["result"]["data"]["job_ref"].as_str().unwrap(),
                job,
                pair,
            )
        };
        assert!(authorize(&job, &original).is_err());
        job.state = ProductionJobState::Queued;
        assert!(authorize(&job, &original).is_ok());
        job.state = ProductionJobState::Running;
        assert!(authorize(&job, &original).is_ok());
        assert!(authorize(&job, &original[1..]).is_err());
        job.cancellation_requested = true;
        assert!(authorize(&job, &original).is_err());
        job.cancellation_requested = false;
        job.provider_generation = Some(8);
        assert!(authorize(&job, &original).is_err());
    }

    #[test]
    fn successful_status_is_never_media_result_verification() {
        let (project, job, start) = scenario();
        let origin = authorize_original_motion_status(
            &project,
            &RevisionStamp::from(&project),
            &job.job_ref,
            &job,
            &pair(&start),
        )
        .unwrap();
        let reply = json!({"data":{"job_ref":origin.job_ref,"state":"succeeded","artifact":{"frame_count":60}},
            "execution":{"provenance":{"provider":"driver:motion-canvas","provider_generation":7}}});
        let observed = classify_original_motion_status(&origin, Some(&reply));
        assert_eq!(observed.provider_state, "succeeded_unverified");
        assert!(observed.broker_observed);
        assert!(!observed.native_result_verified);
        assert!(!observed.output_bytes_verified);
        assert!(!observed.automatic_retry_permitted);
    }

    #[test]
    fn provider_generation_change_foreign_result_and_timeout_fail_closed() {
        let (project, job, start) = scenario();
        let origin = authorize_original_motion_status(
            &project,
            &RevisionStamp::from(&project),
            &job.job_ref,
            &job,
            &pair(&start),
        )
        .unwrap();
        for bad in [
            json!({"data":{"job_ref":job.job_ref,"state":"succeeded"},
                "execution":{"provenance":{"provider":"driver:motion-canvas","provider_generation":8}}}),
            json!({"data":{"job_ref":"another-job","state":"succeeded"},
                "execution":{"provenance":{"provider":"driver:motion-canvas","provider_generation":7}}}),
            json!({"data":{"job_ref":job.job_ref,"state":"arbitrary_terminal"},
                "execution":{"provenance":{"provider":"driver:motion-canvas","provider_generation":7}}}),
        ] {
            let observed = classify_original_motion_status(&origin, Some(&bad));
            assert_eq!(observed.provider_state, "unknown");
            assert!(!observed.native_result_verified);
            assert!(!observed.broker_observed);
        }
        let unavailable = classify_original_motion_status(&origin, None);
        assert_eq!(unavailable.provider_state, "unknown");
        assert!(!unavailable.broker_observed);
    }
}
