use motionwright_domain::*;
use motionwright_service::StudioService;

fn time(n: i64, d: i64) -> RationalTime {
    RationalTime::new(n, d).unwrap()
}
fn apply(service: &StudioService, project: &Project, request: &str, change: Change) -> Project {
    service
        .apply(project.id, &project.stamp(), request, &change)
        .unwrap()
        .project
}
fn project(service: &StudioService) -> Project {
    let mut project = service
        .create_project("General timing lock SQLite authority")
        .unwrap();
    for (name, duration) in [("A", 7), ("B", 9), ("C", 12)] {
        project = apply(
            service,
            &project,
            &format!("create-{name}"),
            Change::AddScene {
                name: name.into(),
                objective: format!("Explain {name}; preserve the other scenes"),
                duration_seconds: duration,
            },
        );
    }
    project
}

fn preserve_closed_store(
    case: &str,
    source: &std::path::Path,
    project: &Project,
    history: &impl serde::Serialize,
) {
    let Some(root) = std::env::var_os("MOTIONWRIGHT_SCENE_TIMING_EVIDENCE_ROOT") else {
        return;
    };
    let target = std::path::PathBuf::from(root).join(case);
    std::fs::create_dir(&target).expect("each closed-store case has a fresh evidence directory");
    let wal = source.with_file_name(format!(
        "{}-wal",
        source.file_name().unwrap().to_string_lossy()
    ));
    assert!(
        !wal.exists() || wal.metadata().unwrap().len() == 0,
        "all service handles must be closed before preserving the standalone SQLite store"
    );
    std::fs::copy(source, target.join("project.sqlite3")).unwrap();
    std::fs::write(
        target.join("expected-project.json"),
        serde_json::to_vec_pretty(project).unwrap(),
    )
    .unwrap();
    std::fs::write(
        target.join("expected-history.json"),
        serde_json::to_vec_pretty(history).unwrap(),
    )
    .unwrap();
    std::fs::write(
        target.join("capture.json"),
        serde_json::to_vec_pretty(&serde_json::json!({
            "schema": "motionwright.scene-timing-closed-store/1",
            "case": case,
            "project_id": project.id,
            "generation": project.generation,
            "revision": project.revision,
            "captured_after_service_close_and_reopen_assertions": true
        }))
        .unwrap(),
    )
    .unwrap();
}

#[test]
fn complete_scene_order_publishes_one_revision_and_recovers_its_exact_receipt() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("scene-order.sqlite3");
    let service = StudioService::open(&path).unwrap();
    let initial = project(&service);
    let original = apply(
        &service,
        &initial,
        "absolute-marker",
        Change::AddMarker {
            at: time(5, 3),
            label: "Absolute cue".into(),
        },
    );
    let ids: Vec<_> = original.scenes.iter().map(|scene| scene.id).collect();
    let expected = NarrativeEditSource::from(&original);
    let order = vec![ids[2], ids[0], ids[1]];
    let original_history = service.history(original.id, 0, 256).unwrap();

    let duplicate = Change::ReorderScenes {
        expected: expected.clone(),
        scene_ids: vec![ids[2], ids[0], ids[0]],
    };
    assert!(
        service
            .apply(original.id, &original.stamp(), "duplicate", &duplicate)
            .is_err()
    );
    assert_eq!(service.project(original.id).unwrap(), original);
    assert_eq!(
        service.history(original.id, 0, 256).unwrap(),
        original_history
    );

    let request_id = uuid::Uuid::new_v4();
    let saved = apply(
        &service,
        &original,
        &request_id.to_string(),
        Change::ReorderScenes {
            expected: expected.clone(),
            scene_ids: order.clone(),
        },
    );
    assert_eq!(saved.revision, original.revision + 1);
    assert_eq!(
        saved
            .scenes
            .iter()
            .map(|scene| scene.id)
            .collect::<Vec<_>>(),
        order
    );
    assert_eq!(
        saved
            .scenes
            .iter()
            .map(|scene| scene.start)
            .collect::<Vec<_>>(),
        [time(0, 1), time(12, 1), time(19, 1)]
    );
    assert_eq!(saved.markers, original.markers);
    assert_eq!(saved.audio, original.audio);

    drop(service);
    let reopened = StudioService::open(&path).unwrap();
    assert_eq!(reopened.project(original.id).unwrap(), saved);
    let request = serde_json::from_value(serde_json::json!({
        "request_id": request_id, "expected": expected, "scene_ids": order
    }))
    .unwrap();
    assert!(matches!(
        reopened.observe_scene_order_receipt(&request).unwrap(),
        motionwright_service::ApplyReceiptObservation::KnownVerifiedV1 { .. }
    ));
}

fn reject_and_reopen(reorder: bool, project_lock: bool) {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("scene-timing.sqlite3");
    let service = StudioService::open(&path).unwrap();
    let mut project = project(&service);
    let resource = if project_lock {
        format!("project:{}", project.id)
    } else {
        format!("scene:{}", project.scenes[1].id)
    };
    project = apply(
        &service,
        &project,
        "timing-lock",
        Change::SetLock {
            resource,
            kind: LockKind::Timing,
            note: "Approved timing".into(),
        },
    );
    let before = project.clone();
    let history = service.history(project.id, 0, 256).unwrap();
    let mutation = if reorder {
        Change::MoveScene {
            scene_id: project.scenes[0].id,
            to_index: 1,
        }
    } else {
        Change::SetSceneDuration {
            scene_id: project.scenes[0].id,
            duration: time(8, 1),
        }
    };
    let result = service.apply(
        project.id,
        &project.stamp(),
        "refused-timing-change",
        &mutation,
    );
    assert!(
        result.is_err(),
        "General timing must refuse a change to locked times"
    );
    let error = result.unwrap_err().to_string();
    assert!(
        error.contains("locked"),
        "The refusal must be the intended lock, not a fixture/setup failure: {error}"
    );
    assert_eq!(service.project(project.id).unwrap(), before);
    assert_eq!(service.history(project.id, 0, 256).unwrap(), history);
    drop(service);
    let reopened = StudioService::open(&path).unwrap();
    assert_eq!(reopened.project(before.id).unwrap(), before);
    assert_eq!(reopened.history(before.id, 0, 256).unwrap(), history);
    drop(reopened);
    preserve_closed_store(
        &format!(
            "{}-{}",
            if reorder { "reorder" } else { "duration" },
            if project_lock {
                "project-lock"
            } else {
                "downstream-lock"
            }
        ),
        &path,
        &before,
        &history,
    );
}

#[test]
fn duration_downstream_lock_refuses_without_revision_or_journal_then_reopens() {
    reject_and_reopen(false, false);
}
#[test]
fn reorder_downstream_lock_refuses_without_revision_or_journal_then_reopens() {
    reject_and_reopen(true, false);
}
#[test]
fn duration_project_lock_refuses_without_revision_or_journal_then_reopens() {
    reject_and_reopen(false, true);
}
#[test]
fn reorder_project_lock_refuses_without_revision_or_journal_then_reopens() {
    reject_and_reopen(true, true);
}

#[test]
fn unrelated_locked_timing_and_exact_rational_changes_survive_reopen() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("scene-timing-controls.sqlite3");
    let service = StudioService::open(&path).unwrap();
    let mut project = project(&service);
    let suffix = project.scenes[2].clone();
    let first = project.scenes[0].id;
    let second = project.scenes[1].id;
    let mut full = project.deliverables[0].clone();
    full.included_scene_ids = vec![first, second, suffix.id];
    full.protected_scene_ids = vec![suffix.id];
    let mut subset = project.deliverables[1].clone();
    subset.included_scene_ids = vec![first, suffix.id];
    for (request, profile) in [
        ("explicit-full-cut", full.clone()),
        ("subset-cut", subset.clone()),
    ] {
        project = apply(
            &service,
            &project,
            request,
            Change::UpsertDeliverable { profile },
        );
    }
    let implicit = project.deliverables[2].clone();
    project = apply(
        &service,
        &project,
        "suffix-lock",
        Change::SetLock {
            resource: format!("scene:{}", suffix.id),
            kind: LockKind::Timing,
            note: "Unchanged suffix".into(),
        },
    );
    project = apply(
        &service,
        &project,
        "earlier-reorder",
        Change::MoveScene {
            scene_id: project.scenes[0].id,
            to_index: 1,
        },
    );
    assert_eq!(project.scenes[2], suffix);
    full.included_scene_ids = vec![second, first, suffix.id];
    assert_eq!(project.deliverables, [full, subset, implicit]);
    let lock_id = project.locks[0].id;
    project = apply(
        &service,
        &project,
        "explicit-unlock",
        Change::RemoveLock { lock_id },
    );
    let protected_history = service.history(project.id, 0, 256).unwrap();
    let refused = service.apply(
        project.id,
        &project.stamp(),
        "protected-cut-reorder",
        &Change::MoveScene {
            scene_id: suffix.id,
            to_index: 0,
        },
    );
    assert!(
        refused
            .unwrap_err()
            .to_string()
            .contains("protected delivery timing")
    );
    assert_eq!(service.project(project.id).unwrap(), project);
    assert_eq!(
        service.history(project.id, 0, 256).unwrap(),
        protected_history
    );
    let prefix = project.scenes[0].clone();
    project = apply(
        &service,
        &project,
        "prefix-lock",
        Change::SetLock {
            resource: format!("scene:{}", prefix.id),
            kind: LockKind::Timing,
            note: "Unchanged prefix".into(),
        },
    );
    project = apply(
        &service,
        &project,
        "fractional-duration",
        Change::SetSceneDuration {
            scene_id: project.scenes[1].id,
            duration: time(22, 3),
        },
    );
    assert_eq!(project.scenes[0], prefix);
    assert_eq!(project.scenes[2].start, time(49, 3));
    let history = service.history(project.id, 0, 256).unwrap();
    drop(service);
    let reopened = StudioService::open(&path).unwrap();
    assert_eq!(reopened.project(project.id).unwrap(), project);
    assert_eq!(reopened.history(project.id, 0, 256).unwrap(), history);
    drop(reopened);
    preserve_closed_store(
        "unaffected-lock-and-exact-rational",
        &path,
        &project,
        &history,
    );
}

#[test]
fn marker_edits_preserve_identity_locks_and_original_receipts_after_reopen() {
    use motionwright_storage::{APPLY_REQUEST_ENCODING_V1, ApplyReceiptObservation};

    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("markers.sqlite3");
    let service = StudioService::open(&path).unwrap();
    let initial = service.create_project("Editorial markers").unwrap();
    let marked = apply(
        &service,
        &initial,
        "add-editorial-marker",
        Change::AddMarker {
            at: time(1001, 30_000),
            label: "First frame".into(),
        },
    );
    let original = marked.markers[0].clone();
    let locked = apply(
        &service,
        &marked,
        "lock-marker-time",
        Change::SetLock {
            resource: format!("marker:{}", original.id),
            kind: LockKind::Timing,
            note: String::new(),
        },
    );
    let rejected = Change::EditMarker {
        expected: original.clone(),
        at: time(3, 2),
        label: "Timing conflict".into(),
    };
    assert!(
        service
            .apply(locked.id, &locked.stamp(), "blocked-marker-edit", &rejected)
            .is_err()
    );
    assert_eq!(service.project(locked.id).unwrap(), locked);

    let rename = Change::EditMarker {
        expected: original.clone(),
        at: original.at,
        label: "Picture lock".into(),
    };
    let renamed = apply(&service, &locked, "rename-editorial-marker", rename.clone());
    assert_eq!(renamed.markers[0].id, original.id);
    assert_eq!(renamed.markers[0].at, original.at);
    assert!(
        service
            .apply(
                renamed.id,
                &renamed.stamp(),
                "stale-marker-preimage",
                &rename
            )
            .is_err()
    );
    assert_eq!(service.project(renamed.id).unwrap(), renamed);
    let lock_id = renamed.locks[0].id;
    let unlocked = apply(
        &service,
        &renamed,
        "unlock-marker-time",
        Change::RemoveLock { lock_id },
    );
    let moved = apply(
        &service,
        &unlocked,
        "move-editorial-marker",
        Change::EditMarker {
            expected: unlocked.markers[0].clone(),
            at: time(3, 2),
            label: "Picture lock".into(),
        },
    );
    assert_eq!(moved.markers[0].id, original.id);
    let remove = Change::RemoveMarker {
        expected: moved.markers[0].clone(),
    };
    let removed = apply(&service, &moved, "remove-editorial-marker", remove.clone());
    assert!(removed.markers.is_empty());
    assert_eq!(removed.revision, moved.revision + 1);
    drop(service);

    let reopened = StudioService::open(&path).unwrap();
    assert_eq!(reopened.project(removed.id).unwrap(), removed);
    let store = reopened.store();
    let receipt = store
        .lock()
        .observe_apply_receipt_v1(
            moved.id,
            &moved.stamp(),
            "remove-editorial-marker",
            &remove,
            APPLY_REQUEST_ENCODING_V1,
        )
        .unwrap();
    let ApplyReceiptObservation::KnownVerifiedV1 { binding } = receipt else {
        panic!("expected the original marker removal receipt");
    };
    assert_eq!(binding.result_revision, removed.revision.to_string());
    assert_eq!(binding.base_branch, moved.active_branch.to_string());
}

#[test]
fn split_keeps_the_absolute_cut_and_persists_both_halves_in_one_revision() {
    use uuid::Uuid;

    let directory = tempfile::tempdir().unwrap();
    let database = directory.path().join("split.sqlite3");
    let service = StudioService::open(&database).unwrap();
    let mut initial = project(&service);
    let left = initial.scenes[0].id;
    let right = Uuid::new_v4();
    let node = Uuid::new_v4();
    let beat = Uuid::new_v4();
    initial = apply(
        &service,
        &initial,
        "add-static-title",
        Change::AddCanvasNode {
            scene_id: left,
            node: CanvasNode {
                id: node,
                name: "Original title".into(),
                kind: "text".into(),
                parent_id: None,
                x: 10.0,
                y: 20.0,
                width: 300.0,
                height: 80.0,
                rotation_deg: 0.0,
                opacity: 1.0,
                text: Some("Copy on both sides".into()),
                coordinate_space: CoordinateSpace::ProjectPixels,
                z_index: 0,
                style: NodeStyle::default(),
                relations: vec![],
                property_locks: Default::default(),
                keyframes: vec![],
            },
        },
    );
    initial = apply(
        &service,
        &initial,
        "add-later-beat",
        Change::UpsertSceneBeat {
            scene_id: left,
            beat: Beat {
                id: beat,
                label: "Second beat".into(),
                objective: String::new(),
                start: time(2, 1),
                duration: time(1, 1),
            },
        },
    );
    initial = apply(
        &service,
        &initial,
        "add-fixed-marker",
        Change::AddMarker {
            at: time(5, 1),
            label: "Fixed cue".into(),
        },
    );
    let split = Change::SplitScene {
        scene_id: left,
        right_scene_id: right,
        at: time(1001, 1000),
    };
    let locked = apply(
        &service,
        &initial,
        "lock-the-cut",
        Change::SetLock {
            resource: format!("scene:{left}"),
            kind: LockKind::Timing,
            note: String::new(),
        },
    );
    assert!(
        service
            .apply(locked.id, &locked.stamp(), "refuse-locked-split", &split)
            .is_err()
    );
    assert_eq!(service.project(locked.id).unwrap(), locked);
    initial = apply(
        &service,
        &locked,
        "unlock-the-cut",
        Change::RemoveLock {
            lock_id: locked.locks[0].id,
        },
    );
    let crossing = Change::SplitScene {
        scene_id: left,
        right_scene_id: right,
        at: time(5, 2),
    };
    assert!(
        service
            .apply(
                initial.id,
                &initial.stamp(),
                "refuse-crossing-beat",
                &crossing
            )
            .is_err()
    );
    assert!(
        service
            .history(initial.id, initial.revision, 8)
            .unwrap()
            .is_empty()
    );
    let preview = service
        .preview_change(initial.id, &initial.stamp(), &split)
        .unwrap();
    assert_eq!(preview.candidate_scene_count, initial.scenes.len() + 1);
    assert_eq!(service.project(initial.id).unwrap(), initial);

    let saved = apply(&service, &initial, "save-the-cut", split.clone());
    assert_eq!(saved.revision, initial.revision + 1);
    assert_eq!(saved.scenes[0].id, left);
    assert_eq!(saved.scenes[0].duration, time(1001, 1000));
    assert_eq!(saved.scenes[1].id, right);
    assert_eq!(saved.scenes[1].start, time(1001, 1000));
    assert_eq!(saved.scenes[1].duration, time(5999, 1000));
    assert!(saved.scenes[0].beats.is_empty());
    assert_eq!(saved.scenes[1].beats[0].id, beat);
    assert_eq!(saved.scenes[1].beats[0].start, time(999, 1000));
    assert_eq!(saved.scenes[0].nodes[0].id, node);
    let mut right_node = saved.scenes[1].nodes[0].clone();
    assert_ne!(right_node.id, node);
    right_node.id = node;
    assert_eq!(right_node, saved.scenes[0].nodes[0]);
    assert_eq!(&saved.scenes[2..], &initial.scenes[1..]);
    assert_eq!(saved.markers, initial.markers);
    assert_eq!(
        service.history(initial.id, initial.revision, 8).unwrap()[0].change,
        split
    );
    drop(service);
    let reopened = StudioService::open(&database).unwrap();
    assert_eq!(reopened.project(saved.id).unwrap(), saved);
}

#[test]
fn scene_split_rebases_held_motion_without_changing_its_poses_or_sampling_clock() {
    use uuid::Uuid;

    let directory = tempfile::tempdir().unwrap();
    let database = directory.path().join("motion-split.sqlite3");
    let service = StudioService::open(&database).unwrap();
    let initial = project(&service);
    let left = initial.scenes[0].id;
    let right = Uuid::new_v4();
    let node_id = Uuid::new_v4();
    let key = |at, property, value, interpolation| CanvasKeyframe {
        at,
        property,
        value,
        interpolation,
    };
    let hold = MotionInterpolation::Hold;
    let linear = MotionInterpolation::Linear;
    let original = apply(
        &service,
        &initial,
        "author-held-motion",
        Change::AddCanvasNode {
            scene_id: left,
            node: CanvasNode {
                id: node_id,
                name: "Held callout".into(),
                kind: "rectangle".into(),
                parent_id: None,
                x: 90.0,
                y: 20.0,
                width: 300.0,
                height: 80.0,
                rotation_deg: 0.0,
                opacity: 1.0,
                text: None,
                coordinate_space: CoordinateSpace::ProjectPixels,
                z_index: 0,
                style: NodeStyle::default(),
                relations: vec![],
                property_locks: Default::default(),
                keyframes: vec![
                    key(time(0, 1), MotionProperty::X, 10.0, linear),
                    key(time(1, 1), MotionProperty::X, 30.0, linear),
                    key(time(3, 1), MotionProperty::X, 90.0, hold),
                    key(time(0, 1), MotionProperty::Opacity, 0.0, linear),
                    key(time(1, 1), MotionProperty::Opacity, 1.0, linear),
                ],
            },
        },
    );
    let split = |at| Change::SplitScene {
        scene_id: left,
        right_scene_id: right,
        at,
    };
    for (request, at, reason) in [
        ("reject-interpolation-cut", time(1, 2), "crosses a changing"),
        ("reject-off-grid-cut", time(201, 100), "output frame"),
    ] {
        let result = service.apply(original.id, &original.stamp(), request, &split(at));
        assert!(result.unwrap_err().to_string().contains(reason));
    }
    assert_eq!(service.project(original.id).unwrap(), original);
    assert!(
        service
            .history(original.id, original.revision, 4)
            .unwrap()
            .is_empty()
    );

    let saved = apply(&service, &original, "split-held-motion", split(time(2, 1)));
    let a = &saved.scenes[0].nodes[0];
    let b = &saved.scenes[1].nodes[0];
    assert_eq!(a.id, node_id);
    assert_ne!(b.id, node_id);
    assert_eq!(a.x, 30.0);
    assert!(a.keyframes.iter().all(|key| key.at < time(2, 1)));
    assert_eq!(
        b.keyframes,
        vec![
            key(time(0, 1), MotionProperty::X, 30.0, linear),
            key(time(1, 1), MotionProperty::X, 90.0, hold)
        ],
    );
    assert_eq!(b.x, 90.0);
    assert_eq!(b.opacity, 1.0);
    assert_eq!(saved.scenes[1].start, time(2, 1));
    assert_eq!(&saved.scenes[2..], &original.scenes[1..]);
    assert_eq!(
        service
            .history(original.id, original.revision, 4)
            .unwrap()
            .len(),
        1
    );
    drop(service);
    let reopened = StudioService::open(&database).unwrap();
    assert_eq!(reopened.project(saved.id).unwrap(), saved);
}

#[test]
fn scene_split_persists_binary_opacity_at_the_cut() {
    let directory = tempfile::tempdir().unwrap();
    let database = directory.path().join("opacity-split.sqlite3");
    let service = StudioService::open(&database).unwrap();
    let initial = project(&service);
    let source_id = initial.scenes[0].id;
    let continuation_id = uuid::Uuid::new_v4();
    let node_id = uuid::Uuid::new_v4();
    let cut = time(1, 1);
    let pose = |at, value, interpolation| CanvasKeyframe {
        at,
        property: MotionProperty::Opacity,
        value,
        interpolation,
    };
    let linear = MotionInterpolation::Linear;
    let ease = MotionInterpolation::EaseOutCubic;
    let original = apply(
        &service,
        &initial,
        "author-fade",
        Change::AddCanvasNode {
            scene_id: source_id,
            node: CanvasNode {
                id: node_id,
                name: "Fading callout".into(),
                kind: "rectangle".into(),
                parent_id: None,
                x: 90.0,
                y: 20.0,
                width: 300.0,
                height: 80.0,
                rotation_deg: 0.0,
                opacity: 1.0,
                text: None,
                coordinate_space: CoordinateSpace::ProjectPixels,
                z_index: 0,
                style: NodeStyle::default(),
                relations: vec![],
                property_locks: Default::default(),
                keyframes: vec![pose(RationalTime::ZERO, 1.0, linear), pose(cut, 0.0, ease)],
            },
        },
    );
    let preview_at = |at| {
        let request = serde_json::from_value(serde_json::json!({
            "project_id": original.id,
            "generation": original.generation,
            "branch_id": original.active_branch,
            "revision": original.revision,
            "scene_id": source_id,
            "right_scene_id": continuation_id,
            "at": at,
        }))
        .unwrap();
        service.preview_scene_split(&request)
    };
    let rejection = preview_at(time(1, 2)).unwrap_err();
    assert!(
        rejection
            .to_string()
            .contains("crosses a changing motion curve")
    );
    let preview = serde_json::to_value(preview_at(cut).unwrap()).unwrap();
    assert_eq!(
        preview["continuation_visibility"],
        serde_json::json!([{ "node_id": node_id, "visible": false }])
    );
    let later = serde_json::to_value(preview_at(time(2, 1)).unwrap()).unwrap();
    assert!(later.get("continuation_visibility").is_none());
    assert_eq!(service.project(original.id).unwrap(), original);

    let saved = apply(
        &service,
        &original,
        "split-at-fade-end",
        Change::SplitScene {
            scene_id: source_id,
            right_scene_id: continuation_id,
            at: cut,
        },
    );
    let left = &saved.scenes[0];
    let right = &saved.scenes[1];
    assert_eq!(left.duration, cut);
    assert_eq!(right.start, cut);
    assert_eq!(left.nodes[0], original.scenes[0].nodes[0]);
    assert_eq!(right.nodes[0].opacity, 1.0);
    assert_eq!(
        right.nodes[0].keyframes,
        vec![pose(RationalTime::ZERO, 0.0, linear)]
    );
    assert_eq!(
        service
            .history(original.id, original.revision, 4)
            .unwrap()
            .len(),
        1
    );
    drop(service);
    let reopened = StudioService::open(&database).unwrap();
    assert_eq!(reopened.project(saved.id).unwrap(), saved);
}

#[test]
fn scene_split_persists_linear_geometry_through_the_cut() {
    use uuid::Uuid;

    let directory = tempfile::tempdir().unwrap();
    let database = directory.path().join("linear-split.sqlite3");
    let service = StudioService::open(&database).unwrap();
    let initial = project(&service);
    let source_id = initial.scenes[0].id;
    let continuation_id = Uuid::new_v4();
    let node_id = Uuid::new_v4();
    let pose = |at, x| {
        [
            CanvasKeyframe {
                at,
                property: MotionProperty::X,
                value: x,
                interpolation: MotionInterpolation::Linear,
            },
            CanvasKeyframe {
                at,
                property: MotionProperty::Y,
                value: 20.0,
                interpolation: MotionInterpolation::Linear,
            },
        ]
    };
    let original = apply(
        &service,
        &initial,
        "author-linear-motion",
        Change::AddCanvasNode {
            scene_id: source_id,
            node: CanvasNode {
                id: node_id,
                name: "Moving callout".into(),
                kind: "rectangle".into(),
                parent_id: None,
                x: 90.0,
                y: 20.0,
                width: 300.0,
                height: 80.0,
                rotation_deg: 0.0,
                opacity: 1.0,
                text: None,
                coordinate_space: CoordinateSpace::ProjectPixels,
                z_index: 0,
                style: NodeStyle::default(),
                relations: vec![],
                property_locks: Default::default(),
                keyframes: [pose(RationalTime::ZERO, 0.0), pose(time(3, 1), 90.0)].concat(),
            },
        },
    );
    let cut = time(3, 2);
    let request = serde_json::from_value(serde_json::json!({
        "project_id": original.id,
        "generation": original.generation,
        "branch_id": original.active_branch,
        "revision": original.revision,
        "scene_id": source_id,
        "right_scene_id": continuation_id,
        "at": cut,
    }))
    .unwrap();
    let preview = serde_json::to_value(service.preview_scene_split(&request).unwrap()).unwrap();
    assert_eq!(preview["left_duration"], serde_json::to_value(cut).unwrap());
    assert_eq!(preview["animated_objects"], 1);
    assert_eq!(service.project(original.id).unwrap(), original);

    let saved = apply(
        &service,
        &original,
        "split-linear-motion",
        Change::SplitScene {
            scene_id: source_id,
            right_scene_id: continuation_id,
            at: cut,
        },
    );
    let left = &saved.scenes[0];
    let right = &saved.scenes[1];
    assert_eq!(left.duration, cut);
    assert_eq!(right.start, cut);
    assert_eq!(right.id, continuation_id);
    assert_eq!(left.nodes[0].id, node_id);
    assert_ne!(right.nodes[0].id, node_id);
    assert_eq!(left.nodes[0].x, 45.0);
    assert_eq!(right.nodes[0].x, 90.0);
    assert_eq!(
        left.nodes[0].keyframes,
        [pose(RationalTime::ZERO, 0.0), pose(cut, 45.0)].concat(),
    );
    assert_eq!(
        right.nodes[0].keyframes,
        [pose(RationalTime::ZERO, 45.0), pose(cut, 90.0)].concat(),
    );
    assert_eq!(&saved.scenes[2..], &original.scenes[1..]);
    assert_eq!(
        service
            .history(original.id, original.revision, 4)
            .unwrap()
            .len(),
        1
    );

    let bundle = directory.path().join("linear-split.motionwright");
    service.export_project_bundle(saved.id, &bundle).unwrap();
    drop(service);
    let reopened = StudioService::open(&database).unwrap();
    assert_eq!(reopened.project(saved.id).unwrap(), saved);
    let head = reopened.project_projection_head(saved.id).unwrap();
    let left_ref = motionwright_service::SceneRef {
        id: source_id,
        ordinal: 0,
    };
    let objects = reopened
        .project_scene_nodes(&head.identity, &left_ref, None, 1)
        .unwrap();
    assert_eq!(objects.items, left.nodes);
    let restored = StudioService::open(directory.path().join("restored.sqlite3"))
        .unwrap()
        .import_project_bundle(&bundle)
        .unwrap();
    assert_eq!(restored.scenes, saved.scenes);

    let edited = apply(
        &reopened,
        &saved,
        "edit-linear-scene-end",
        Change::SetCanvasKeyframe {
            scene_id: source_id,
            node_id,
            keyframe: pose(cut, 48.0)[0].clone(),
        },
    );
    assert_eq!(edited.scenes[0].nodes[0].x, 48.0);
    assert_eq!(edited.scenes[0].nodes[0].keyframes[2].value, 48.0);
    assert_eq!(edited.scenes[1], saved.scenes[1]);
}

#[test]
fn animated_trim_restores_original_motion_from_its_receipt() {
    let directory = tempfile::tempdir().unwrap();
    let database = directory.path().join("animated-trim.sqlite3");
    let service = StudioService::open(&database).unwrap();
    let initial = project(&service);
    let scene_id = initial.scenes[0].id;
    let node_id = uuid::Uuid::new_v4();
    let cut = time(3, 2);
    let motion = |at, x| {
        [
            CanvasKeyframe {
                at,
                property: MotionProperty::X,
                value: x,
                interpolation: MotionInterpolation::Linear,
            },
            CanvasKeyframe {
                at,
                property: MotionProperty::Y,
                value: 400.0,
                interpolation: MotionInterpolation::Linear,
            },
        ]
    };
    let original = apply(
        &service,
        &initial,
        "author-motion",
        Change::AddCanvasNode {
            scene_id,
            node: CanvasNode {
                id: node_id,
                name: "Moving panel".into(),
                kind: "rectangle".into(),
                parent_id: None,
                x: 720.0,
                y: 400.0,
                width: 300.0,
                height: 80.0,
                rotation_deg: 0.0,
                opacity: 1.0,
                text: None,
                coordinate_space: CoordinateSpace::ProjectPixels,
                z_index: 0,
                style: NodeStyle::default(),
                relations: vec![],
                property_locks: Default::default(),
                keyframes: [motion(RationalTime::ZERO, 600.0), motion(time(3, 1), 720.0)].concat(),
            },
        },
    );
    let request = serde_json::from_value(serde_json::json!({
        "project_id": original.id, "generation": original.generation,
        "branch_id": original.active_branch, "revision": original.revision,
        "scene_id": scene_id, "at": cut,
    }))
    .unwrap();
    let preview = serde_json::to_value(service.preview_scene_trim(&request).unwrap()).unwrap();
    assert_eq!(preview["animated_objects"], 1);
    assert_eq!(service.project(original.id).unwrap(), original);

    let trim_id = uuid::Uuid::new_v4();
    let trimmed = apply(
        &service,
        &original,
        &trim_id.to_string(),
        Change::TrimSceneEnd {
            scene_id,
            at: cut,
            source: Some(SceneTrimSource {
                request_id: trim_id,
                duration: time(7, 1),
            }),
        },
    );
    let node = &trimmed.scenes[0].nodes[0];
    assert_eq!(node.x, 660.0);
    assert_eq!(
        node.keyframes,
        [motion(RationalTime::ZERO, 600.0), motion(cut, 660.0)].concat()
    );
    assert_eq!(trimmed.scenes[1].start, cut);
    let edited = apply(
        &service,
        &trimmed,
        "unrelated-marker",
        Change::AddMarker {
            label: "Keep this reference".into(),
            at: time(11, 1),
        },
    );
    let opacity = CanvasKeyframe {
        at: RationalTime::ZERO,
        property: MotionProperty::Opacity,
        value: 0.0,
        interpolation: MotionInterpolation::Linear,
    };
    let edited = apply(
        &service,
        &edited,
        "add-unrelated-opacity",
        Change::SetCanvasKeyframe {
            scene_id,
            node_id,
            keyframe: opacity.clone(),
        },
    );
    let edited = apply(
        &service,
        &edited,
        "lock-unrelated-opacity",
        Change::SetNodePropertyLock {
            scene_id,
            node_id,
            property: NodeProperty::Opacity,
            locked: true,
        },
    );
    let with_later_opacity = |mut scenes: Vec<Scene>| {
        let node = &mut scenes[0].nodes[0];
        node.keyframes.push(opacity.clone());
        node.keyframes.sort_by_key(|key| (key.at, key.property));
        node.property_locks.insert(NodeProperty::Opacity);
        scenes
    };
    drop(service);

    let service = StudioService::open(&database).unwrap();
    let reverse =
        |source_revision, current_duration, duration, request_id| Change::ReverseSceneTrim {
            scene_id,
            source_revision,
            source: SceneTrimSource {
                request_id,
                duration: current_duration,
            },
            duration,
        };
    let undo_id = uuid::Uuid::new_v4();
    let restored = apply(
        &service,
        &edited,
        &undo_id.to_string(),
        reverse(trimmed.revision, cut, time(7, 1), undo_id),
    );
    assert_eq!(restored.scenes, with_later_opacity(original.scenes));
    assert_eq!(restored.markers, edited.markers);
    let redo_id = uuid::Uuid::new_v4();
    let redone = apply(
        &service,
        &restored,
        &redo_id.to_string(),
        reverse(restored.revision, time(7, 1), cut, redo_id),
    );
    assert_eq!(redone.scenes, with_later_opacity(trimmed.scenes));

    let changed = apply(
        &service,
        &redone,
        "edit-terminal-motion",
        Change::SetCanvasKeyframe {
            scene_id,
            node_id,
            keyframe: motion(cut, 672.0)[0].clone(),
        },
    );
    let undo_id = uuid::Uuid::new_v4();
    let error = service
        .apply(
            changed.id,
            &changed.stamp(),
            &undo_id.to_string(),
            &reverse(redone.revision, cut, time(7, 1), undo_id),
        )
        .unwrap_err();
    assert!(error.to_string().contains("changed after the trim"));
    assert_eq!(service.project(changed.id).unwrap(), changed);
}

#[test]
fn reverse_trim_preserves_later_edits_and_uses_the_original_timing_receipt() {
    let temp = tempfile::tempdir().unwrap();
    let database = temp.path().join("trim-history.sqlite3");
    let service = StudioService::open(&database).unwrap();
    let base = project(&service);
    let scene_id = base.scenes[0].id;
    let trim_id = uuid::Uuid::now_v7();
    let trimmed = apply(
        &service,
        &base,
        &trim_id.to_string(),
        Change::TrimSceneEnd {
            scene_id,
            at: time(5, 1),
            source: Some(SceneTrimSource {
                request_id: trim_id,
                duration: time(7, 1),
            }),
        },
    );
    let edited = apply(
        &service,
        &trimmed,
        "later-marker",
        Change::AddMarker {
            label: "Keep this reference".into(),
            at: time(11, 1),
        },
    );
    drop(service);
    let reopened = StudioService::open(&database).unwrap();
    let undo_id = uuid::Uuid::now_v7();
    let undo = Change::ReverseSceneTrim {
        scene_id,
        source_revision: trimmed.revision,
        source: SceneTrimSource {
            request_id: undo_id,
            duration: time(5, 1),
        },
        duration: time(7, 1),
    };
    let mut forged = undo.clone();
    if let Change::ReverseSceneTrim {
        ref mut duration, ..
    } = forged
    {
        *duration = time(8, 1);
    }
    assert!(
        reopened
            .apply(edited.id, &edited.stamp(), &undo_id.to_string(), &forged)
            .is_err()
    );
    assert_eq!(reopened.project(edited.id).unwrap(), edited);

    let restored = apply(&reopened, &edited, &undo_id.to_string(), undo);
    assert_eq!(restored.scenes, base.scenes);
    assert_eq!(restored.markers, edited.markers);
    assert_eq!(restored.revision, edited.revision + 1);

    let redo_id = uuid::Uuid::now_v7();
    let redone = apply(
        &reopened,
        &restored,
        &redo_id.to_string(),
        Change::ReverseSceneTrim {
            scene_id,
            source_revision: restored.revision,
            source: SceneTrimSource {
                request_id: redo_id,
                duration: time(7, 1),
            },
            duration: time(5, 1),
        },
    );
    assert_eq!(redone.scenes, trimmed.scenes);
    assert_eq!(redone.markers, edited.markers);
    assert_eq!(
        reopened
            .history(edited.id, edited.revision, 8)
            .unwrap()
            .len(),
        2
    );
    drop(reopened);
    assert_eq!(
        StudioService::open(&database)
            .unwrap()
            .project(edited.id)
            .unwrap(),
        redone
    );
}
