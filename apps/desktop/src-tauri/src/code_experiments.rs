use motionwright_service::{
    CodeExperimentDescriptor, CodeExperimentReport, CompletedCodeExperiment, PreparedCodeExperiment,
};
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};
use uuid::Uuid;

#[derive(Clone, Default)]
pub(super) struct CodeExperiments(Arc<Mutex<Plans>>);

#[derive(Default)]
struct Plans {
    pending: Option<PreparedCodeExperiment>,
    completed: Option<CompletedCodeExperiment>,
    running: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RunRequest {
    plan_id: Uuid,
    source_sha256: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct InstallRequest {
    plan_id: Uuid,
    source_sha256: String,
    result_sha256: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ReadInstallationRequest {
    pub project_id: Uuid,
    pub expected: motionwright_domain::RevisionStamp,
    pub installation_id: Uuid,
}

#[derive(Serialize)]
pub(super) struct ExperimentRunResponse {
    #[serde(flatten)]
    report: CodeExperimentReport,
    installation_candidate: Option<InstallationCandidate>,
}

#[derive(Serialize)]
struct InstallationCandidate {
    result_sha256: String,
}

pub(super) struct RunLease(CodeExperiments);

impl RunLease {
    pub(super) fn finish(
        self,
        completed: CompletedCodeExperiment,
    ) -> Result<ExperimentRunResponse, String> {
        let report = completed.report().clone();
        let installation_candidate = completed
            .installation_result_sha256()
            .map(|result_sha256| InstallationCandidate { result_sha256 });
        if installation_candidate.is_some() {
            self.0.0.lock().map_err(|_| UNAVAILABLE)?.completed = Some(completed);
        }
        Ok(ExperimentRunResponse {
            report,
            installation_candidate,
        })
    }
}

impl Drop for RunLease {
    fn drop(&mut self) {
        if let Ok(mut plans) = self.0.0.lock() {
            plans.running = false;
        }
    }
}

const UNAVAILABLE: &str = "The code experiment is unavailable. Inspect the current source again.";

impl CodeExperiments {
    pub(super) fn retain(
        &self,
        prepared: PreparedCodeExperiment,
    ) -> Result<CodeExperimentDescriptor, String> {
        let mut plans = self.0.lock().map_err(|_| UNAVAILABLE)?;
        if plans.running {
            return Err("A code experiment is already awaiting confirmation or running.".into());
        }
        let descriptor = prepared.descriptor().clone();
        plans.pending = Some(prepared);
        plans.completed = None;
        Ok(descriptor)
    }

    pub(super) fn take(
        &self,
        request: RunRequest,
    ) -> Result<(PreparedCodeExperiment, RunLease), String> {
        let mut plans = self.0.lock().map_err(|_| UNAVAILABLE)?;
        let Some(prepared) = plans.pending.as_ref() else {
            return Err(UNAVAILABLE.into());
        };
        let descriptor = prepared.descriptor();
        if plans.running
            || descriptor.plan_id != request.plan_id
            || descriptor.source_sha256 != request.source_sha256
        {
            return Err(UNAVAILABLE.into());
        }
        let prepared = plans.pending.take().ok_or(UNAVAILABLE)?;
        plans.running = true;
        Ok((prepared, RunLease(self.clone())))
    }

    pub(super) fn take_installation(
        &self,
        request: InstallRequest,
    ) -> Result<(CompletedCodeExperiment, RunLease), String> {
        let mut plans = self.0.lock().map_err(|_| UNAVAILABLE)?;
        let Some(completed) = plans.completed.as_ref() else {
            return Err(UNAVAILABLE.into());
        };
        let descriptor = &completed.report().descriptor;
        if plans.running
            || descriptor.plan_id != request.plan_id
            || descriptor.source_sha256 != request.source_sha256
            || completed.installation_result_sha256().as_deref() != Some(&request.result_sha256)
        {
            return Err(UNAVAILABLE.into());
        }
        let completed = plans.completed.take().ok_or(UNAVAILABLE)?;
        plans.running = true;
        Ok((completed, RunLease(self.clone())))
    }

    pub(super) fn discard(&self, plan_id: Uuid) -> Result<(), String> {
        let mut plans = self.0.lock().map_err(|_| UNAVAILABLE)?;
        if plans
            .pending
            .as_ref()
            .is_some_and(|prepared| prepared.descriptor().plan_id == plan_id)
        {
            plans.pending = None;
        }
        if plans
            .completed
            .as_ref()
            .is_some_and(|completed| completed.report().descriptor.plan_id == plan_id)
        {
            plans.completed = None;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use motionwright_domain::Change;
    use motionwright_service::{CodeExperimentRequest, CodeExperimentSource, StudioService};

    #[test]
    fn retained_experiment_survives_a_wrong_digest_but_consumes_exact_consent_once() {
        let tmp = tempfile::tempdir().unwrap();
        let service = StudioService::open(tmp.path().join("original.sqlite3")).unwrap();
        let base = service.create_project("Saved scene counts").unwrap();
        let project = service
            .apply(
                base.id,
                &base.stamp(),
                "add-experiment-scene",
                &Change::AddScene {
                    name: "Counted scene".into(),
                    objective: "Observe the original selected scene".into(),
                    duration_seconds: 6,
                },
            )
            .unwrap()
            .project;
        let scene_id = project.scenes.last().unwrap().id;
        let request = CodeExperimentRequest {
            project_id: project.id,
            expected: project.stamp(),
            scene_ids: vec![scene_id],
            source: CodeExperimentSource {
                method: "Measure saved scene".into(),
                version: 1,
                units: "nodes".into(),
                coverage: "Selected saved scene counts".into(),
                limitations: vec!["Does not inspect raster output.".into()],
                wat: r#"(module (func (export "measure") (param i64 i64 i64) (result i64) local.get 0))"#.into(),
            },
        };
        let registry = CodeExperiments::default();
        let plan = registry
            .retain(service.prepare_code_experiment(request.clone()).unwrap())
            .unwrap();
        let take = |source_sha256| RunRequest {
            plan_id: plan.plan_id,
            source_sha256,
        };
        assert!(registry.take(take("a".repeat(64))).is_err());
        registry.discard(Uuid::now_v7()).unwrap();
        let (prepared, lease) = registry.take(take(plan.source_sha256.clone())).unwrap();
        assert!(registry.take(take(plan.source_sha256.clone())).is_err());
        assert!(
            registry
                .retain(service.prepare_code_experiment(request.clone()).unwrap())
                .is_err()
        );
        let completed = service.complete_code_experiment(prepared).unwrap();
        let report = completed.report();
        assert!(!report.installed && !report.gate_eligible);
        assert_eq!(report.observations[0].scene_id, scene_id);
        assert_eq!(report.observations[0].value.as_deref(), Some("0"));
        let result_sha256 = lease
            .finish(completed)
            .unwrap()
            .installation_candidate
            .unwrap()
            .result_sha256;
        assert!(
            service
                .read_code_installation(project.id, &project.stamp(), plan.plan_id)
                .unwrap()
                .is_none()
        );
        let install = |result_sha256| InstallRequest {
            plan_id: plan.plan_id,
            source_sha256: plan.source_sha256.clone(),
            result_sha256,
        };
        assert!(registry.take_installation(install("b".repeat(64))).is_err());
        let (approved, installation_lease) = registry
            .take_installation(install(result_sha256.clone()))
            .unwrap();
        assert!(
            registry
                .take_installation(install(result_sha256.clone()))
                .is_err()
        );
        let receipt = service.install_code_experiment(approved).unwrap();
        assert_eq!(receipt.plan_id, plan.plan_id);
        assert_eq!(receipt.source_sha256, plan.source_sha256);
        assert_eq!(receipt.result_sha256, result_sha256);
        drop(installation_lease);
        let reopened = StudioService::open(tmp.path().join("original.sqlite3")).unwrap();
        assert_eq!(
            reopened.project(project.id).unwrap().stamp(),
            project.stamp()
        );
        assert_eq!(
            reopened
                .read_code_installation(project.id, &project.stamp(), receipt.installation_id)
                .unwrap(),
            Some(receipt.clone())
        );
        let duplicate = service
            .complete_code_experiment(service.prepare_code_experiment(request.clone()).unwrap())
            .unwrap();
        assert_eq!(
            service.install_code_experiment(duplicate).unwrap_err(),
            motionwright_service::CodeExperimentFailure::InstallationVersionExists
        );
        let mut stopped = request.clone();
        stopped.source.wat =
            r#"(module (func (export "measure") (param i64 i64 i64) (result i64) unreachable))"#
                .into();
        let stopped = service
            .complete_code_experiment(service.prepare_code_experiment(stopped).unwrap())
            .unwrap();
        assert!(stopped.report().observations[0].stopped);
        assert_eq!(
            service.install_code_experiment(stopped).unwrap_err(),
            motionwright_service::CodeExperimentFailure::InstallationUnavailable
        );
        let stale = service
            .complete_code_experiment(service.prepare_code_experiment(request.clone()).unwrap())
            .unwrap();
        let updated = service
            .apply(
                project.id,
                &project.stamp(),
                "next-scene",
                &Change::AddScene {
                    name: "Newer scene".into(),
                    objective: "Advance the revision".into(),
                    duration_seconds: 6,
                },
            )
            .unwrap()
            .project;
        assert_eq!(
            service.install_code_experiment(stale).unwrap_err(),
            motionwright_service::CodeExperimentFailure::StaleProject
        );
        assert_eq!(
            reopened
                .read_code_installation(project.id, &updated.stamp(), receipt.installation_id)
                .unwrap(),
            Some(receipt.clone())
        );
        let local_use = reopened
            .prepare_installed_code_experiment(
                motionwright_service::InstalledCodeExperimentRequest {
                    project_id: project.id,
                    expected: updated.stamp(),
                    scene_ids: vec![scene_id],
                    installation_id: receipt.installation_id,
                },
            )
            .unwrap();
        assert_eq!(local_use.descriptor().source_sha256, plan.source_sha256);
        assert_eq!(
            local_use.descriptor().source_installation_id,
            Some(plan.plan_id)
        );
        assert_ne!(local_use.descriptor().plan_id, plan.plan_id);
        let reused = reopened.complete_code_experiment(local_use).unwrap();
        assert_eq!(reused.report().observations[0].value.as_deref(), Some("0"));
        assert!(reused.installation_result_sha256().is_none());
        assert_eq!(
            reopened.install_code_experiment(reused).unwrap_err(),
            motionwright_service::CodeExperimentFailure::InstallationUnavailable
        );
        let installed_request = motionwright_service::InstalledCodeExperimentRequest {
            project_id: project.id,
            expected: updated.stamp(),
            scene_ids: vec![scene_id],
            installation_id: receipt.installation_id,
        };
        let before_revocation = reopened
            .prepare_installed_code_experiment(installed_request.clone())
            .unwrap();
        let revoked = service
            .revoke_code_installation(&updated.stamp(), receipt.clone())
            .unwrap();
        assert!(revoked.revoked);
        assert_eq!(revoked.receipt, receipt);
        assert_eq!(
            reopened.complete_code_experiment(before_revocation).err(),
            Some(motionwright_service::CodeExperimentFailure::InstallationRevoked)
        );
        assert_eq!(
            reopened
                .prepare_installed_code_experiment(installed_request)
                .err(),
            Some(motionwright_service::CodeExperimentFailure::InstallationRevoked)
        );
        assert_eq!(
            reopened
                .code_installation_status(project.id, &updated.stamp(), receipt.installation_id)
                .unwrap(),
            Some(revoked)
        );
        assert!(registry.take(take(plan.source_sha256)).is_err());
        let request = CodeExperimentRequest {
            expected: updated.stamp(),
            ..request
        };
        let other = registry
            .retain(service.prepare_code_experiment(request).unwrap())
            .unwrap();
        assert_ne!(other.plan_id, plan.plan_id);
        registry.discard(other.plan_id).unwrap();
        assert!(
            registry
                .take(RunRequest {
                    plan_id: other.plan_id,
                    source_sha256: other.source_sha256
                })
                .is_err()
        );
    }
}
