//! Validate the exact Project bytes before writing an immutable handoff.
use motionwright_domain::Project;
use sha2::{Digest, Sha256};
use std::{
    io::{self, Read},
    process::ExitCode,
};

const MAX_PROJECT_BYTES: u64 = 32 * 1024 * 1024;

fn has_current_approval(bytes: &[u8]) -> bool {
    let Ok(project) = serde_json::from_slice::<Project>(bytes) else {
        return false;
    };
    project.validate().is_ok()
        && project
            .production_design
            .plan
            .as_ref()
            .is_some_and(|plan| plan.approval.is_some())
}

fn main() -> ExitCode {
    let mut bytes = Vec::new();
    if io::stdin()
        .lock()
        .take(MAX_PROJECT_BYTES + 1)
        .read_to_end(&mut bytes)
        .is_err()
    {
        return ExitCode::FAILURE;
    }
    if bytes.len() as u64 > MAX_PROJECT_BYTES || !has_current_approval(&bytes) {
        return ExitCode::from(2);
    }
    println!("{:x}", Sha256::digest(&bytes));
    ExitCode::SUCCESS
}

#[cfg(test)]
mod tests {
    use super::*;
    use motionwright_domain::{
        Change, NarrativeEvidenceKind, PlanApproval, PlannedShot, ProductionClock, ProductionPlan,
    };

    #[test]
    fn approval_is_checked_against_the_current_native_plan() {
        let mut project = Project::new("Synthetic handoff source").unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "Introduction".into(),
                objective: "Show the product".into(),
                duration_seconds: 2,
            })
            .unwrap();
        let mut plan = ProductionPlan {
            objective: "Introduce the product".into(),
            audience: "Product owners".into(),
            audience_preferences: None,
            concept: "An editable product study".into(),
            reference_constraints: vec![],
            reference_analyses: vec![],
            exclusions: vec![],
            shots: vec![PlannedShot {
                scene_id: project.scenes[0].id,
                purpose: "Overview".into(),
                claim_ids: vec![],
                asset_ids: vec![],
                evidence_kind: NarrativeEvidenceKind::SyntheticLabeled,
            }],
            clock: ProductionClock::Timeline,
            approval: None,
        };
        project.production_design.plan = Some(plan.clone());
        assert!(project.validate().is_ok());
        assert!(!has_current_approval(
            &serde_json::to_vec(&project).unwrap()
        ));
        plan.approval = Some(PlanApproval {
            reviewer: "Synthetic test reviewer".into(),
            note: "Approval fixture".into(),
            content_sha256: plan.content_digest().unwrap(),
        });
        project.production_design.plan = Some(plan.clone());
        assert!(has_current_approval(&serde_json::to_vec(&project).unwrap()));

        plan.shots[0].purpose = "Changed after approval".into();
        project.production_design.plan = Some(plan.clone());
        assert!(!has_current_approval(
            &serde_json::to_vec(&project).unwrap()
        ));
        plan.approval.as_mut().unwrap().content_sha256 = plan.content_digest().unwrap();
        project.production_design.plan = Some(plan);
        assert!(has_current_approval(&serde_json::to_vec(&project).unwrap()));
    }
}
