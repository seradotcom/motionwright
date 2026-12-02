use motionwright_domain::{
    CanvasNode, Change, Concept, ConceptAppearance, ConceptContinuity, ConceptRepresentation,
    CoordinateSpace, DomainError, LockKind, NarrativeEdit, NarrativeEditSource, Project,
};
use uuid::Uuid;

fn apply(project: &mut Project, change: Change) {
    let next = project.revision + 1;
    project.apply_change(&change).unwrap();
    project.commit_revision(next, &change).unwrap();
}

fn change(project: &Project, continuity: ConceptContinuity) -> Change {
    Change::EditNarrative {
        expected: NarrativeEditSource::from(project),
        edit: Box::new(NarrativeEdit::SetConceptContinuity { continuity }),
    }
}

fn node(name: &str, kind: &str) -> CanvasNode {
    CanvasNode {
        id: Uuid::now_v7(),
        name: name.into(),
        kind: kind.into(),
        parent_id: None,
        x: 0.0,
        y: 0.0,
        width: 120.0,
        height: 70.0,
        rotation_deg: 0.0,
        opacity: 1.0,
        text: (kind == "text").then(|| "Editable statement".into()),
        coordinate_space: CoordinateSpace::ProjectPixels,
        z_index: 0,
        style: Default::default(),
        relations: vec![],
        property_locks: Default::default(),
        keyframes: vec![],
    }
}

#[test]
fn two_scenes_share_a_concept_when_one_changes_representation() {
    let mut project = Project::new("Semantic sequence").unwrap();
    for name in ["Evidence", "Conclusion"] {
        apply(
            &mut project,
            Change::AddScene {
                name: name.into(),
                objective: "Explain why provenance matters".into(),
                duration_seconds: 4,
            },
        );
    }
    let legacy = serde_json::to_vec(&project).unwrap();
    assert!(
        !std::str::from_utf8(&legacy)
            .unwrap()
            .contains("\"concept_continuity\"")
    );
    assert_eq!(
        serde_json::to_vec(&serde_json::from_slice::<Project>(&legacy).unwrap()).unwrap(),
        legacy
    );
    let scenes = [project.scenes[0].id, project.scenes[1].id];
    let shape = node("Linked entities", "shape");
    let text = node("Quoted source", "text");
    let conclusion = node("Conclusion proof", "shape");
    for (scene_id, node) in [
        (scenes[0], shape.clone()),
        (scenes[0], text.clone()),
        (scenes[1], conclusion.clone()),
    ] {
        apply(&mut project, Change::AddCanvasNode { scene_id, node });
    }

    let concept = Concept {
        id: Uuid::now_v7(),
        meaning: "A conclusion remains attached to evidence".into(),
    };
    let diagram = ConceptRepresentation {
        id: Uuid::now_v7(),
        concept_id: concept.id,
        label: "Provenance diagram".into(),
    };
    let quotation = ConceptRepresentation {
        id: Uuid::now_v7(),
        concept_id: concept.id,
        label: "Source quotation".into(),
    };
    let appearances = vec![
        ConceptAppearance {
            id: Uuid::now_v7(),
            concept_id: concept.id,
            representation_id: diagram.id,
            scene_id: scenes[0],
            node_id: shape.id,
        },
        ConceptAppearance {
            id: Uuid::now_v7(),
            concept_id: concept.id,
            representation_id: diagram.id,
            scene_id: scenes[1],
            node_id: conclusion.id,
        },
    ];
    let original = ConceptContinuity {
        concepts: vec![concept],
        representations: vec![diagram, quotation.clone()],
        appearances,
    };
    let attach = change(&project, original.clone());
    apply(&mut project, attach);
    let mut selected = original.clone();
    selected.appearances[0].node_id = text.id;
    selected.appearances[0].representation_id = quotation.id;
    let update = change(&project, selected.clone());
    let mut wrong_node = selected.clone();
    wrong_node.appearances[0].node_id = conclusion.id;
    let mut invalid = project.clone();
    let invalid_change = change(&invalid, wrong_node);
    assert!(invalid.apply_change(&invalid_change).is_err());
    assert_eq!(invalid, project);
    let mut forbidden = project.clone();
    apply(
        &mut forbidden,
        Change::SetLock {
            resource: format!("scene:{}", scenes[0]),
            kind: LockKind::Content,
            note: "Keep the reviewed depiction".into(),
        },
    );
    let locked = change(&forbidden, selected.clone());
    assert!(matches!(
        forbidden.apply_change(&locked),
        Err(DomainError::Locked(_))
    ));
    assert!(forbidden.apply_change(&update).is_err());

    let canvas = project.scenes.clone();
    apply(&mut project, update);
    assert_eq!(project.scenes, canvas);
    let restored: Project = serde_json::from_slice(&serde_json::to_vec(&project).unwrap()).unwrap();
    restored.validate().unwrap();
    assert_eq!(
        restored.narrative.concept_continuity.as_ref(),
        Some(&selected)
    );
    assert_eq!(selected.appearances[0].id, original.appearances[0].id);
    assert_eq!(
        selected.appearances[0].concept_id,
        original.appearances[1].concept_id
    );
    assert_ne!(selected.appearances[0].id, selected.appearances[1].id);
    let mut unsafe_delete = restored.clone();
    assert!(
        unsafe_delete
            .apply_change(&Change::RemoveCanvasNode {
                scene_id: scenes[0],
                node_id: text.id
            })
            .is_err()
    );
    assert_eq!(unsafe_delete, restored);

    let mut target = restored.clone();
    let main = target.active_branch;
    apply(
        &mut target,
        Change::CreateBranch {
            name: "Alternate depiction".into(),
        },
    );
    let branch_id = target.branches.last().unwrap().id;
    apply(&mut target, Change::CheckoutBranch { branch_id });
    let alternate = change(&target, original);
    apply(&mut target, alternate);
    apply(&mut target, Change::CheckoutBranch { branch_id: main });
    apply(
        &mut target,
        Change::SetLock {
            resource: format!("scene:{}", scenes[0]),
            kind: LockKind::Content,
            note: "Keep the reviewed depiction".into(),
        },
    );
    let before_merge = target.clone();
    assert!(matches!(
        target.apply_change(&Change::MergeBranch {
            source_branch_id: branch_id
        }),
        Err(DomainError::Locked(_))
    ));
    assert_eq!(target, before_merge);
}
