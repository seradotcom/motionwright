use motionwright_service::{CodeExperimentDescriptor, PreparedCodeExperiment};
use serde::Deserialize;
use std::sync::{Arc, Mutex};
use uuid::Uuid;

#[derive(Clone, Default)]
pub(super) struct CodeExperiments(Arc<Mutex<Plans>>);

#[derive(Default)]
struct Plans {
    pending: Option<PreparedCodeExperiment>,
    running: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RunRequest {
    plan_id: Uuid,
    source_sha256: String,
}

pub(super) struct RunLease(CodeExperiments);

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

    pub(super) fn discard(&self, plan_id: Uuid) -> Result<(), String> {
        let mut plans = self.0.lock().map_err(|_| UNAVAILABLE)?;
        if plans
            .pending
            .as_ref()
            .is_some_and(|prepared| prepared.descriptor().plan_id == plan_id)
        {
            plans.pending = None;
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
        let report = service.run_code_experiment(prepared).unwrap();
        assert!(!report.installed && !report.gate_eligible);
        assert_eq!(report.observations[0].scene_id, scene_id);
        assert_eq!(report.observations[0].value.as_deref(), Some("0"));
        assert_eq!(
            service.project(project.id).unwrap().stamp(),
            project.stamp()
        );
        drop(lease);
        assert!(registry.take(take(plan.source_sha256)).is_err());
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
