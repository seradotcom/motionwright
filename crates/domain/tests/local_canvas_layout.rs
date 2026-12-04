use motionwright_domain::{
    Beat, CanvasLayout, CanvasLayoutTemplate, CanvasNode, Change, CreativeBranchOrigin,
    CreativeEdit, NodeProperty, Project, Proposal, ProposalScope, ProposalSet, RationalTime,
    SearchBudget,
};
use uuid::Uuid;

fn layout_source() -> (Project, CanvasLayout) {
    let mut project = Project::new("Compare visual strategies").unwrap();
    project
        .apply_change(&Change::AddScene {
            name: "Evidence".into(),
            objective: "Distinguish three authored signals".into(),
            duration_seconds: 4,
        })
        .unwrap();
    let scene_id = project.scenes[0].id;
    let beat_id = Uuid::now_v7();
    project
        .apply_change(&Change::UpsertSceneBeat {
            scene_id,
            beat: Beat {
                id: beat_id,
                label: "Finding".into(),
                objective: "Structure the authored comparison".into(),
                start: RationalTime::new(1, 1).unwrap(),
                duration: RationalTime::new(2, 1).unwrap(),
            },
        })
        .unwrap();
    let mut node_ids = [Uuid::nil(); 3];
    for (index, id) in node_ids.iter_mut().enumerate() {
        *id = Uuid::now_v7();
        let node: CanvasNode = serde_json::from_value(serde_json::json!({
            "id":id,"name":format!("Authored object {index}"),"kind":"rectangle","parent_id":null,
            "x":80+index*80,"y":120,"width":120,"height":100,"rotation_deg":0,"opacity":1,"text":null
        })).unwrap();
        project
            .apply_change(&Change::AddCanvasNode { scene_id, node })
            .unwrap();
    }
    (
        project,
        CanvasLayout {
            scene_id,
            beat_id,
            node_ids,
            template: CanvasLayoutTemplate::Comparison,
        },
    )
}

fn offer(project: &Project, base: &CanvasLayout) -> ProposalSet {
    let proposals = [
        CanvasLayoutTemplate::Comparison,
        CanvasLayoutTemplate::Sequence,
        CanvasLayoutTemplate::Focus,
    ]
    .into_iter()
    .map(|template| Proposal {
        id: Uuid::now_v7(),
        title: format!("{template:?}"),
        rationale: "Give the authored objects a different hierarchy".into(),
        structure: vec![format!("{template:?}")],
        edits: vec![CreativeEdit::CanvasLayout {
            layout: CanvasLayout {
                template,
                ..base.clone()
            },
        }],
    })
    .collect();
    ProposalSet {
        id: Uuid::now_v7(),
        base_revision: project.revision,
        scope: ProposalScope::Scene {
            scene_id: base.scene_id,
        },
        search_budget: SearchBudget {
            candidates: 3,
            model_calls: 0,
            max_tokens: 0,
        },
        proposals,
        selected: None,
        story_order_source: None,
    }
}

#[test]
fn visual_alternatives_materialize_three_distinct_editable_compositions() {
    let (mut project, layout) = layout_source();
    let proposal_set = offer(&project, &layout);
    let add = Change::AddProposalSet {
        proposal_set: proposal_set.clone(),
    };
    project.apply_change(&add).unwrap();
    project.commit_revision(1, &add).unwrap();
    let mut exact_placements = Vec::new();
    for proposal in &proposal_set.proposals {
        let mut projected = project.clone();
        let choose = Change::SelectProposal {
            proposal_set_id: proposal_set.id,
            proposal_id: proposal.id,
        };
        projected.apply_change(&choose).unwrap();
        projected.commit_revision(2, &choose).unwrap();
        let branch_id = Uuid::now_v7();
        let branch = Change::MaterializeCanvasLayout {
            proposal_set_id: proposal_set.id,
            proposal_id: proposal.id,
            candidate_branch_id: branch_id,
            candidate_name: proposal.title.clone(),
        };
        projected.apply_change(&branch).unwrap();
        projected.commit_revision(3, &branch).unwrap();
        projected.validate().unwrap();
        assert_eq!(projected.active_branch, project.active_branch);
        assert_eq!(projected.scenes, project.scenes);
        assert_eq!(projected.audio, project.audio);
        let saved_branch = projected
            .branches
            .iter()
            .find(|item| item.id == branch_id)
            .unwrap();
        assert_eq!(
            saved_branch.creative_origin,
            Some(CreativeBranchOrigin::SelectedProposal {
                proposal_set_id: proposal_set.id,
                proposal_id: proposal.id,
            })
        );
        let mut wrong = projected.clone();
        wrong
            .branches
            .iter_mut()
            .find(|item| item.id == branch_id)
            .unwrap()
            .creative_origin = Some(CreativeBranchOrigin::SelectedProposal {
            proposal_set_id: proposal_set.id,
            proposal_id: Uuid::now_v7(),
        });
        assert!(wrong.validate().is_err());
        let candidate = projected
            .branch_workspaces
            .iter()
            .find(|item| item.branch_id == branch_id)
            .unwrap();
        let scene = &candidate.current_state.scenes[0];
        assert_eq!(scene.beats, project.scenes[0].beats);
        assert_eq!(scene.start, project.scenes[0].start);
        assert_eq!(scene.duration, project.scenes[0].duration);
        assert_eq!(
            scene.nodes.iter().map(|node| node.id).collect::<Vec<_>>(),
            layout.node_ids
        );
        assert_eq!(candidate.current_state.audio, project.audio);
        exact_placements.push(
            scene
                .nodes
                .iter()
                .map(|node| (node.x, node.y, node.width, node.height))
                .collect::<Vec<_>>(),
        );
    }
    assert_eq!(
        exact_placements
            .iter()
            .map(|slots| slots[0].0)
            .collect::<Vec<_>>(),
        [106.0, 100.0, 146.0]
    );
    assert_eq!(
        exact_placements
            .iter()
            .map(|slots| slots[0].2)
            .collect::<Vec<_>>(),
        [768.0, 480.0, 1008.0]
    );
    assert_ne!(exact_placements[0], exact_placements[1]);
    assert_ne!(exact_placements[0], exact_placements[2]);
    assert_ne!(exact_placements[1], exact_placements[2]);
}

#[test]
fn visual_offers_reject_a_foreign_beat_a_relabelled_template_and_a_position_lock() {
    let (mut project, layout) = layout_source();
    let bad_beat = CanvasLayout {
        beat_id: Uuid::now_v7(),
        ..layout.clone()
    };
    let add = |proposal_set| Change::AddProposalSet { proposal_set };
    let original = project.clone();
    let wrong_beat = offer(&project, &bad_beat);
    assert!(project.apply_change(&add(wrong_beat)).is_err());
    let mut repeated = offer(&project, &layout);
    repeated.proposals[1].edits = repeated.proposals[0].edits.clone();
    assert!(project.apply_change(&add(repeated)).is_err());
    assert_eq!(project, original);
    project
        .apply_change(&Change::SetNodePropertyLock {
            scene_id: layout.scene_id,
            node_id: layout.node_ids[0],
            property: NodeProperty::Position,
            locked: true,
        })
        .unwrap();
    let locked = project.clone();
    let blocked = offer(&project, &layout);
    assert!(project.apply_change(&add(blocked)).is_err());
    assert_eq!(project, locked);
}

#[test]
fn visual_choice_saves_only_explicit_reasons_with_the_current_offer() {
    let (mut project, layout) = layout_source();
    let set = offer(&project, &layout);
    let add = Change::AddProposalSet {
        proposal_set: set.clone(),
    };
    project.apply_change(&add).unwrap();
    project.commit_revision(1, &add).unwrap();
    let choice = |rejected_id| Change::SelectCanvasLayoutWithReason {
        proposal_set_id: set.id,
        proposal_id: set.proposals[2].id,
        decision_id: Uuid::now_v7(),
        author: "Owner".into(),
        rationale: "Keep the main signal at the center of attention".into(),
        rejected: vec![motionwright_domain::StoryOrderRejection {
            proposal_id: rejected_id,
            rationale: "The supporting entries should carry less weight".into(),
        }],
    };
    let original = project.clone();
    assert!(project.apply_change(&choice(Uuid::now_v7())).is_err());
    assert_eq!(project, original);

    let command = choice(set.proposals[0].id);
    let mut stale = project.clone();
    stale.commit_revision(2, &add).unwrap();
    let stale_original = stale.clone();
    assert!(stale.apply_change(&command).is_err());
    assert_eq!(stale, stale_original);

    project.apply_change(&command).unwrap();
    project.commit_revision(2, &command).unwrap();
    assert_eq!(
        project.proposal_sets.last().unwrap().selected,
        Some(set.proposals[2].id)
    );
    let decision = &project.production_design.project_decisions[0];
    let anchor = decision.canvas_layout_choice.as_ref().unwrap();
    assert!(decision.story_order_choice.is_none());
    assert_eq!(decision.scene_id, layout.scene_id);
    assert_eq!(anchor.proposal_set_id, set.id);
    assert_eq!(anchor.proposal_id, set.proposals[2].id);
    assert_eq!(anchor.source_revision, 1);
    assert_eq!(anchor.rejected[0].proposal_id, set.proposals[0].id);
    assert_eq!(
        anchor.rejected[0].rationale,
        "The supporting entries should carry less weight"
    );
    let restored: Project =
        serde_json::from_value(serde_json::to_value(&project).unwrap()).unwrap();
    assert_eq!(restored, project);
    let settled = project.clone();
    assert!(project.apply_change(&command).is_err());
    assert_eq!(project, settled);
}
