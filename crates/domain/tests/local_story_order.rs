use motionwright_domain::{
    Beat, Change, CreativeEdit, LocalStoryOrderSource, Project, Proposal, ProposalScope,
    ProposalSet, RationalTime, SearchBudget,
};
use uuid::Uuid;

fn saved_story_offer() -> (Project, ProposalSet, Uuid, Vec<Uuid>) {
    let mut project = Project::new("Choose an authored story order").unwrap();
    for name in ["Context", "Evidence", "Bridge", "Finding"] {
        project
            .apply_change(&Change::AddScene {
                name: name.into(),
                objective: name.into(),
                duration_seconds: 4,
            })
            .unwrap();
    }
    let [context, evidence, bridge, focus]: [Uuid; 4] = project
        .scenes
        .iter()
        .map(|scene| scene.id)
        .collect::<Vec<_>>()
        .try_into()
        .unwrap();
    let beat_id = Uuid::now_v7();
    project
        .apply_change(&Change::UpsertSceneBeat {
            scene_id: focus,
            beat: Beat {
                id: beat_id,
                label: "Decisive clue".into(),
                objective: "Connect the authored evidence".into(),
                start: RationalTime::new(0, 1).unwrap(),
                duration: RationalTime::new(2, 1).unwrap(),
            },
        })
        .unwrap();
    let orders = [
        vec![focus, context, evidence, bridge],
        vec![context, focus, evidence, bridge],
    ];
    let offer = ProposalSet {
        id: Uuid::now_v7(),
        base_revision: project.revision,
        scope: ProposalScope::Project,
        story_order_source: Some(LocalStoryOrderSource {
            scene_id: focus,
            beat_id,
            context_scene_id: context,
            evidence_scene_id: evidence,
        }),
        search_budget: SearchBudget {
            candidates: 2,
            model_calls: 0,
            max_tokens: 0,
        },
        proposals: orders
            .iter()
            .enumerate()
            .map(|(index, ids)| Proposal {
                id: Uuid::now_v7(),
                title: format!("Story order {}", index + 1),
                rationale: "Use the authored beat and context".into(),
                structure: vec!["Context and evidence".into()],
                edits: vec![CreativeEdit::SceneOrder {
                    scene_ids: ids.clone(),
                }],
            })
            .collect(),
        selected: None,
    };
    let add = Change::AddProposalSet {
        proposal_set: offer.clone(),
    };
    project.apply_change(&add).unwrap();
    project.commit_revision(1, &add).unwrap();
    let selected = offer.proposals[1].id;
    (project, offer, selected, orders[1].clone())
}

fn saved_story_choice() -> (Project, ProposalSet, Uuid, Vec<Uuid>) {
    let (mut project, offer, selected, order) = saved_story_offer();
    let select = Change::SelectProposal {
        proposal_set_id: offer.id,
        proposal_id: selected,
    };
    project.apply_change(&select).unwrap();
    project.commit_revision(2, &select).unwrap();
    (project, offer, selected, order)
}

#[test]
fn a_reasoned_story_choice_is_private_atomic_and_can_still_materialize() {
    let (mut project, offer, chosen, order) = saved_story_offer();
    let decision_id = Uuid::now_v7();
    let rejected = offer.proposals[0].id;
    let command = |declined| Change::SelectStoryOrderWithReason {
        proposal_set_id: offer.id,
        proposal_id: chosen,
        decision_id,
        author: "Fixture editor".into(),
        rationale: "Place the finding after the context establishes the question.".into(),
        rejected: vec![motionwright_domain::StoryOrderRejection {
            proposal_id: declined,
            rationale: "The audience needs context before the finding.".into(),
        }],
    };
    let original = project.clone();
    assert!(project.apply_change(&command(chosen)).is_err());
    assert!(project.apply_change(&command(Uuid::now_v7())).is_err());
    assert_eq!(project, original);

    let select = command(rejected);
    project.apply_change(&select).unwrap();
    project.commit_revision(2, &select).unwrap();
    assert!(project.includes_private_creative_state());
    let choices = serde_json::to_string(&project.proposal_sets).unwrap();
    assert!(!choices.contains("audience needs context"));
    assert!(!choices.contains("context establishes the question"));
    let decision = &project.production_design.project_decisions[0];
    assert_eq!(decision.id, decision_id);
    assert_eq!(
        decision.scene_id,
        offer.story_order_source.as_ref().unwrap().scene_id
    );
    let anchor = decision.story_order_choice.as_ref().unwrap();
    assert_eq!(
        (
            anchor.proposal_set_id,
            anchor.proposal_id,
            anchor.source_revision
        ),
        (offer.id, chosen, 1)
    );
    assert_eq!(anchor.rejected[0].proposal_id, rejected);

    let forged = motionwright_domain::CreativeDecision {
        id: Uuid::now_v7(),
        ..decision.clone()
    };
    let selected = project.clone();
    assert!(
        project
            .apply_change(&Change::RecordCreativeDecision { decision: forged })
            .is_err()
    );
    assert!(project.apply_change(&select).is_err());
    assert_eq!(project, selected);

    let branch_id = Uuid::now_v7();
    let branch = Change::MaterializeStoryOrder {
        proposal_set_id: offer.id,
        proposal_id: chosen,
        candidate_branch_id: branch_id,
        candidate_name: "Choice with context".into(),
    };
    project.apply_change(&branch).unwrap();
    project.commit_revision(3, &branch).unwrap();
    project.validate().unwrap();
    assert_eq!(project.active_branch, selected.active_branch);
    assert_eq!(project.scenes, selected.scenes);
    let candidate = project
        .branch_workspaces
        .iter()
        .find(|value| value.branch_id == branch_id)
        .unwrap();
    assert_eq!(
        candidate
            .current_state
            .scenes
            .iter()
            .map(|scene| scene.id)
            .collect::<Vec<_>>(),
        order
    );
    assert_eq!(
        &candidate.current_state.production_design.project_decisions[0],
        &project.production_design.project_decisions[0]
    );
}

#[test]
fn selected_local_order_materializes_only_to_an_inactive_branch() {
    let (mut project, offer, chosen, order) = saved_story_choice();
    let before = project.clone();
    let branch_id = Uuid::now_v7();
    let materialize = Change::MaterializeStoryOrder {
        proposal_set_id: offer.id,
        proposal_id: chosen,
        candidate_branch_id: branch_id,
        candidate_name: "Evidence follows the finding".into(),
    };
    project.apply_change(&materialize).unwrap();
    project.commit_revision(3, &materialize).unwrap();
    project.validate().unwrap();
    assert_eq!(project.active_branch, before.active_branch);
    assert_eq!(project.scenes, before.scenes);
    assert_eq!(project.audio, before.audio);
    assert_eq!(project.reviews, before.reviews);
    assert_eq!(project.proposal_sets, before.proposal_sets);
    let branch = project
        .branches
        .iter()
        .find(|branch| branch.id == branch_id)
        .unwrap();
    assert_eq!(branch.parent_branch, Some(before.active_branch));
    assert_eq!(branch.base_revision, 2);
    assert_eq!(branch.head_revision, 3);
    let saved = project
        .branch_workspaces
        .iter()
        .find(|workspace| workspace.branch_id == branch_id)
        .unwrap();
    assert_eq!(saved.base_state.scenes, before.scenes);
    assert_eq!(
        saved
            .current_state
            .scenes
            .iter()
            .map(|scene| scene.id)
            .collect::<Vec<_>>(),
        order
    );
    assert_eq!(saved.current_state.audio, before.audio);
    let original = project.clone();
    assert!(project.apply_change(&materialize).is_err());
    assert_eq!(project, original);
}

#[test]
fn local_order_refuses_wrong_selection_stale_source_and_locked_timing_without_creating_a_branch() {
    let (mut project, offer, chosen, _) = saved_story_choice();
    let branch_id = Uuid::now_v7();
    let materialize = |proposal_id| Change::MaterializeStoryOrder {
        proposal_set_id: offer.id,
        proposal_id,
        candidate_branch_id: branch_id,
        candidate_name: "Rejected candidate".into(),
    };
    let original = project.clone();
    assert!(
        project
            .apply_change(&materialize(offer.proposals[0].id))
            .is_err()
    );
    assert_eq!(project, original);

    let lock = Change::SetLock {
        resource: format!(
            "scene:{}",
            offer.story_order_source.as_ref().unwrap().scene_id
        ),
        kind: motionwright_domain::LockKind::Timing,
        note: "Protect the chosen scene timing".into(),
    };
    project.apply_change(&lock).unwrap();
    let locked = project.clone();
    assert!(project.apply_change(&materialize(chosen)).is_err());
    assert_eq!(project, locked);

    let mut advanced = original;
    let newer = Change::UpdateSceneObjective {
        scene_id: advanced.scenes[0].id,
        objective: "Retained newer objective".into(),
    };
    advanced.apply_change(&newer).unwrap();
    advanced.commit_revision(3, &newer).unwrap();
    let stale = advanced.clone();
    assert!(advanced.apply_change(&materialize(chosen)).is_err());
    assert_eq!(advanced, stale);
}
