use motionwright_domain::{
    Change, CreativeEdit, DataClass, InvocationBudget, InvocationOutcome, ModelInvocationReceipt,
    Project, Proposal, ProposalScope, ProposalSet, SearchBudget,
};
use uuid::Uuid;

fn proposal(id: Uuid, edit: CreativeEdit) -> Proposal {
    Proposal {
        id,
        title: "Bounded alternative".into(),
        rationale: "Exercise proposal target admission.".into(),
        structure: vec!["intent".into(), "typed edit".into()],
        edits: vec![edit],
    }
}

fn two_proposals(edit: CreativeEdit) -> Vec<Proposal> {
    vec![
        proposal(Uuid::now_v7(), edit.clone()),
        proposal(Uuid::now_v7(), edit),
    ]
}

#[test]
fn proposal_scope_cannot_reference_an_unknown_scene() {
    let mut project = Project::new("Proposal safety").unwrap();
    let unknown = Uuid::now_v7();
    let set = ProposalSet {
        id: Uuid::now_v7(),
        base_revision: project.revision,
        scope: ProposalScope::Scene { scene_id: unknown },
        search_budget: SearchBudget {
            candidates: 2,
            model_calls: 0,
            max_tokens: 0,
        },
        proposals: two_proposals(CreativeEdit::SceneObjective {
            scene_id: unknown,
            objective: "escape".into(),
        }),
        selected: None,
        story_order_source: None,
    };
    assert!(
        project
            .apply_change(&Change::AddProposalSet { proposal_set: set })
            .is_err()
    );
}

#[test]
fn renderer_proposal_is_closed_to_supported_renderer_identifiers() {
    let mut project = Project::new("Renderer safety").unwrap();
    project
        .apply_change(&Change::AddScene {
            name: "Scene".into(),
            objective: "Objective".into(),
            duration_seconds: 4,
        })
        .unwrap();
    let scene_id = project.scenes[0].id;
    let set = ProposalSet {
        id: Uuid::now_v7(),
        base_revision: project.revision,
        scope: ProposalScope::Scene { scene_id },
        search_budget: SearchBudget {
            candidates: 2,
            model_calls: 1,
            max_tokens: 100,
        },
        proposals: two_proposals(CreativeEdit::RendererChoice {
            scene_id,
            renderer: "arbitrary-python".into(),
        }),
        selected: None,
        story_order_source: None,
    };
    assert!(
        project
            .apply_change(&Change::AddProposalSet { proposal_set: set })
            .is_err()
    );
}

#[test]
fn model_receipt_requires_exact_base_and_known_resources() {
    let mut project = Project::new("Model receipt safety").unwrap();
    project
        .apply_change(&Change::AddScene {
            name: "Scene".into(),
            objective: "Objective".into(),
            duration_seconds: 4,
        })
        .unwrap();
    let scene_id = project.scenes[0].id;
    let mut receipt = ModelInvocationReceipt {
        id: Uuid::now_v7(),
        provider: "manual".into(),
        model: "human-planner".into(),
        provider_version: None,
        base_revision: project.revision + 1,
        resource_refs: vec![format!("scene:{scene_id}")],
        data_classes: vec![DataClass::Text],
        budget: InvocationBudget {
            max_calls: 1,
            max_tokens: 100,
            max_cost_microunits: None,
        },
        outcome: InvocationOutcome::Succeeded,
    };
    assert!(
        project
            .apply_change(&Change::RecordModelInvocation {
                receipt: receipt.clone(),
            })
            .is_err()
    );

    receipt.base_revision = project.revision;
    receipt.resource_refs = vec![format!("scene:{}", Uuid::now_v7())];
    assert!(
        project
            .apply_change(&Change::RecordModelInvocation {
                receipt: receipt.clone(),
            })
            .is_err()
    );

    receipt.resource_refs = vec![format!("scene:{scene_id}")];
    project
        .apply_change(&Change::RecordModelInvocation { receipt })
        .unwrap();
    assert_eq!(project.model_invocations.len(), 1);
}

fn authored_set() -> (Project, ProposalSet) {
    let mut project = Project::new("Proposal admission").unwrap();
    project
        .apply_change(&Change::AddScene {
            name: "Scene".into(),
            objective: "Explain propagation".into(),
            duration_seconds: 4,
        })
        .unwrap();
    let scene_id = project.scenes[0].id;
    let proposals = ["Trace a branching tree", "Compare two wavefronts"]
        .into_iter()
        .map(|objective| Proposal {
            structure: vec![objective.into()],
            ..proposal(
                Uuid::now_v7(),
                CreativeEdit::SceneObjective {
                    scene_id,
                    objective: objective.into(),
                },
            )
        })
        .collect();
    let set = ProposalSet {
        id: Uuid::now_v7(),
        base_revision: project.revision,
        scope: ProposalScope::Scene { scene_id },
        search_budget: SearchBudget {
            candidates: 2,
            model_calls: 0,
            max_tokens: 0,
        },
        proposals,
        selected: None,
        story_order_source: None,
    };
    (project, set)
}

#[test]
fn new_proposal_sets_cannot_exceed_the_candidate_budget() {
    let (mut project, set) = authored_set();
    let mut excess = set.clone();
    let extra = Proposal {
        structure: vec!["Start from a counterexample".into()],
        ..proposal(Uuid::now_v7(), set.proposals[0].edits[0].clone())
    };
    excess.proposals.push(extra);
    let original = project.clone();
    let error = project
        .apply_change(&Change::AddProposalSet {
            proposal_set: excess,
        })
        .unwrap_err();
    assert!(error.to_string().contains("candidate budget"));
    assert_eq!(project, original);

    project
        .apply_change(&Change::AddProposalSet {
            proposal_set: set.clone(),
        })
        .unwrap();
    assert_eq!(project.proposal_sets, [set]);
}

#[test]
fn new_offers_cannot_preselect_a_candidate_but_old_selections_reopen() {
    let (mut project, set) = authored_set();
    let selection = set.proposals[1].id;
    let preselected = ProposalSet {
        selected: Some(selection),
        ..set.clone()
    };
    let original = project.clone();
    let error = project
        .apply_change(&Change::AddProposalSet {
            proposal_set: preselected.clone(),
        })
        .unwrap_err();
    assert!(error.to_string().contains("unselected"));
    assert_eq!(project, original);

    let mut historical = original.clone();
    historical.proposal_sets.push(preselected);
    let bytes = serde_json::to_vec(&historical).unwrap();
    let reopened: Project = serde_json::from_slice(&bytes).unwrap();
    reopened.validate().unwrap();
    assert_eq!(reopened.proposal_sets[0].selected, Some(selection));
}

#[test]
fn historical_scene_orders_keep_their_original_roster_after_scene_edits() {
    let (mut project, mut set) = authored_set();
    let extra_scene = Change::AddScene {
        name: "Context".into(),
        objective: "Show the context".into(),
        duration_seconds: 4,
    };
    project.apply_change(&extra_scene).unwrap();
    let current: Vec<_> = project.scenes.iter().map(|scene| scene.id).collect();
    let reversed: Vec<_> = current.iter().copied().rev().collect();
    set.scope = ProposalScope::Project;
    set.proposals[0].edits = vec![CreativeEdit::SceneOrder {
        scene_ids: current.clone(),
    }];
    set.proposals[1].edits = vec![CreativeEdit::SceneOrder {
        scene_ids: reversed,
    }];
    let offered = Change::AddProposalSet {
        proposal_set: set.clone(),
    };
    project.apply_change(&offered).unwrap();
    project.commit_revision(1, &offered).unwrap();
    let mut cannot_select = project.clone();
    cannot_select.apply_change(&extra_scene).unwrap();
    assert!(
        cannot_select
            .apply_change(&Change::SelectProposal {
                proposal_set_id: set.id,
                proposal_id: set.proposals[1].id,
            })
            .is_err()
    );

    project.apply_change(&extra_scene).unwrap();
    project.commit_revision(2, &extra_scene).unwrap();
    let bytes = serde_json::to_vec(&project).unwrap();
    let reopened: Project = serde_json::from_slice(&bytes).unwrap();
    reopened.validate().unwrap();
    assert_eq!(reopened.scenes.len(), 3);
    assert_eq!(reopened.proposal_sets, [set.clone()]);

    let mut invalid_offer = set;
    invalid_offer.id = Uuid::now_v7();
    invalid_offer.base_revision = project.revision;
    assert!(
        project
            .apply_change(&Change::AddProposalSet {
                proposal_set: invalid_offer,
            })
            .is_err()
    );
}

#[test]
fn new_proposal_sets_reject_relabelled_strategies_without_invalidating_history() {
    let (mut project, mut set) = authored_set();
    set.proposals[1] = Proposal {
        id: set.proposals[1].id,
        title: "A renamed candidate".into(),
        rationale: "A different label for the same approach".into(),
        ..set.proposals[0].clone()
    };
    let original = project.clone();
    let error = project
        .apply_change(&Change::AddProposalSet {
            proposal_set: set.clone(),
        })
        .unwrap_err();
    assert!(error.to_string().contains("same structure and edits"));
    assert_eq!(project, original);

    project.proposal_sets.push(set.clone());
    let bytes = serde_json::to_vec(&project).unwrap();
    let reopened: Project = serde_json::from_slice(&bytes).unwrap();
    reopened.validate().unwrap();
    assert_eq!(reopened.proposal_sets, [set]);
}
