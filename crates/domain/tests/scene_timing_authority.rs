use motionwright_domain::*;

fn time(n: i64, d: i64) -> RationalTime {
    RationalTime::new(n, d).unwrap()
}

fn project() -> Project {
    let mut project = Project::new("General scene timing authority").unwrap();
    for (name, duration) in [("A", 7), ("B", 9), ("C", 12)] {
        project
            .apply_change(&Change::AddScene {
                name: name.into(),
                objective: format!("Explain {name} without changing other scenes"),
                duration_seconds: duration,
            })
            .unwrap();
    }
    project
}

fn change(project: &Project, reorder: bool) -> Change {
    if reorder {
        Change::MoveScene {
            scene_id: project.scenes[0].id,
            to_index: 1,
        }
    } else {
        Change::SetSceneDuration {
            scene_id: project.scenes[0].id,
            duration: time(8, 1),
        }
    }
}

fn rejected_change_preserves_every_field(reorder: bool, project_lock: bool) {
    let mut project = project();
    let resource = if project_lock {
        format!("project:{}", project.id)
    } else {
        format!("scene:{}", project.scenes[1].id)
    };
    project
        .apply_change(&Change::SetLock {
            resource,
            kind: LockKind::Timing,
            note: "Approved timing".into(),
        })
        .unwrap();
    let before = project.clone();
    let result = project.apply_change(&change(&before, reorder));
    assert!(
        matches!(result, Err(DomainError::Locked(_))),
        "Expected a timing-lock refusal, got {result:?}"
    );
    assert_eq!(
        project, before,
        "A refused change must preserve the complete caller document"
    );
}

#[test]
fn duration_cannot_shift_a_downstream_timing_lock() {
    rejected_change_preserves_every_field(false, false);
}
#[test]
fn reorder_cannot_shift_a_downstream_timing_lock() {
    rejected_change_preserves_every_field(true, false);
}
#[test]
fn duration_cannot_bypass_a_project_timing_lock() {
    rejected_change_preserves_every_field(false, true);
}
#[test]
fn reorder_cannot_bypass_a_project_timing_lock() {
    rejected_change_preserves_every_field(true, true);
}

#[test]
fn unchanged_locked_prefix_allows_an_unlocked_later_duration() {
    let mut project = project();
    project
        .apply_change(&Change::SetLock {
            resource: format!("scene:{}", project.scenes[0].id),
            kind: LockKind::Timing,
            note: "Prefix".into(),
        })
        .unwrap();
    let prefix = project.scenes[0].clone();
    project
        .apply_change(&Change::SetSceneDuration {
            scene_id: project.scenes[1].id,
            duration: time(10, 1),
        })
        .unwrap();
    assert_eq!(project.scenes[0], prefix);
    assert_eq!(project.scenes[2].start, time(17, 1));
}

#[test]
fn append_scene_rejects_an_unrepresentable_preceding_or_new_end() {
    for start in [i64::MAX, i64::MAX - 1] {
        let mut project = project();
        let last = project.scenes.last_mut().unwrap();
        last.start = time(start, 1);
        last.duration = time(1, 1);
        let before = project.clone();
        let result = project.apply_change(&Change::AddScene {
            name: "Closing".into(),
            objective: "Keep the saved clock".into(),
            duration_seconds: 1,
        });
        assert!(matches!(result, Err(DomainError::Invalid(_))), "{result:?}");
        assert_eq!(project, before);
    }
}

#[test]
fn direct_duration_preview_and_save_keep_authored_gaps_around_a_locked_prefix() {
    let mut project = project();
    project.scenes[0].start = time(1, 2);
    project.scenes[1].start = time(9, 1);
    project.scenes[2].start = time(20, 1);
    let prefix_id = project.scenes[0].id;
    let target = project.scenes[1].id;
    let downstream = project.scenes[2].id;
    project
        .apply_change(&Change::SetLock {
            resource: format!("scene:{prefix_id}"),
            kind: LockKind::Timing,
            note: "Keep the original lead-in".into(),
        })
        .unwrap();
    let before = project.clone();
    let duration = time(19, 2);
    let preview = project
        .inspect_narrative_duration(target, duration)
        .unwrap();
    assert!(preview.command_allowed, "{:?}", preview.rejection);
    assert_eq!(project, before);
    assert_eq!(
        preview
            .scene_changes
            .iter()
            .map(|change| change.scene_id)
            .collect::<Vec<_>>(),
        vec![target, downstream],
    );
    project
        .apply_change(&Change::SetSceneDuration {
            scene_id: target,
            duration,
        })
        .unwrap();
    assert_eq!(project.scenes[0], before.scenes[0]);
    assert_eq!(project.scenes[1].start, time(9, 1));
    assert_eq!(project.scenes[1].duration, duration);
    assert_eq!(project.scenes[2].start, time(41, 2));
    assert_eq!(project.audio, before.audio);
    assert_eq!(project.locks, before.locks);
    let reopened: Project = serde_json::from_slice(&serde_json::to_vec(&project).unwrap()).unwrap();
    reopened.validate().unwrap();
    assert_eq!(reopened, project);
}

#[test]
fn unchanged_locked_suffix_allows_an_earlier_reorder() {
    let mut project = project();
    project
        .apply_change(&Change::SetLock {
            resource: format!("scene:{}", project.scenes[2].id),
            kind: LockKind::Timing,
            note: "Suffix".into(),
        })
        .unwrap();
    let before = project.clone();
    project.apply_change(&change(&before, true)).unwrap();
    assert_eq!(
        project
            .scenes
            .iter()
            .map(|scene| scene.id)
            .collect::<Vec<_>>(),
        vec![
            before.scenes[1].id,
            before.scenes[0].id,
            before.scenes[2].id
        ]
    );
    assert_eq!(project.scenes[2], before.scenes[2]);
}

#[test]
fn reorder_preserves_rational_gaps_and_unchanged_locked_neighbors() {
    let mut project = project();
    project
        .apply_change(&Change::AddScene {
            name: "D".into(),
            objective: "A protected closing scene".into(),
            duration_seconds: 8,
        })
        .unwrap();
    for (scene, start) in
        project
            .scenes
            .iter_mut()
            .zip([time(1, 2), time(9, 1), time(41, 2), time(34, 1)])
    {
        scene.start = start;
    }
    for id in [project.scenes[0].id, project.scenes[3].id] {
        project
            .apply_change(&Change::SetLock {
                resource: format!("scene:{id}"),
                kind: LockKind::Timing,
                note: "Keep adjacent scope".into(),
            })
            .unwrap();
    }
    let before = project.clone();
    let moved = before.scenes[1].id;
    project
        .apply_change(&Change::MoveScene {
            scene_id: moved,
            to_index: 2,
        })
        .unwrap();
    for (scene, index, start) in [
        (0, 0, time(1, 2)),
        (1, 2, time(9, 1)),
        (2, 1, time(47, 2)),
        (3, 3, time(34, 1)),
    ] {
        let mut original = before.scenes[index].clone();
        original.start = start;
        assert_eq!(project.scenes[scene], original);
    }
    assert_eq!(project.locks, before.locks);
    let mut reopened: Project =
        serde_json::from_slice(&serde_json::to_vec(&project).unwrap()).unwrap();
    reopened.validate().unwrap();
    reopened
        .apply_change(&Change::MoveScene {
            scene_id: moved,
            to_index: 1,
        })
        .unwrap();
    assert_eq!(reopened.scenes, before.scenes);
}

#[test]
fn fractional_duration_and_reorder_keep_exact_starts() {
    let mut project = project();
    project
        .apply_change(&Change::SetSceneDuration {
            scene_id: project.scenes[0].id,
            duration: time(22, 3),
        })
        .unwrap();
    assert_eq!(project.scenes[1].start, time(22, 3));
    assert_eq!(project.scenes[2].start, time(49, 3));
    let mutation = change(&project, true);
    project.apply_change(&mutation).unwrap();
    assert_eq!(project.scenes[1].start, time(9, 1));
    assert_eq!(project.scenes[2].start, time(49, 3));
}
