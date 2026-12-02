//! One canonical revision for a multi-operation reviewed OTIO edit.
//! No NLE executable, relinker, media file or paid provider is invoked.
use motionwright_domain::{
    Change, OTIO_PREVIEW_SCHEMA, OtioEditPreview, OtioNativeCut, OtioOwnerCutReview,
    OtioPropertyFidelity, Project, RationalTime,
};
use motionwright_service::StudioService;

fn source(service: &StudioService) -> Project {
    let mut project = service
        .create_project("Owner source edited in an external NLE")
        .unwrap();
    for (index, name) in ["Hook", "Proof", "Close"].iter().enumerate() {
        project = service
            .apply(
                project.id,
                &project.stamp(),
                &format!("otio:scene:{index}"),
                &Change::AddScene {
                    name: (*name).into(),
                    objective: "Preserve editable semantics".into(),
                    duration_seconds: 4,
                },
            )
            .unwrap()
            .project;
    }
    project
}
fn review(project: &Project) -> OtioOwnerCutReview {
    let ids = project.scenes.iter().map(|s| s.id).collect::<Vec<_>>();
    let properties = [
        ("scene_order", "editable_otio", "bounded_proposal_only"),
        (
            "scene_duration",
            "editable_otio",
            "bounded_frame_exact_end_trim_only",
        ),
        (
            "source_video_media",
            "verified_external_reference",
            "source_sha_revalidated_no_new_media",
        ),
        (
            "media_source_in_point",
            "represented_in_otio",
            "not_supported_native_scene_offset",
        ),
        (
            "unbound_scene_media",
            "missing_reference",
            "cannot_invent_media",
        ),
        (
            "native_object_geometry_hierarchy_text_masks",
            "source_project_only",
            "not_supported",
        ),
        (
            "camera_keyframes_effects_and_procedural_controls",
            "source_project_only",
            "not_supported",
        ),
        (
            "source_audio_and_voice_cues",
            "source_project_only",
            "not_roundtripped_as_nle_audio",
        ),
        (
            "captions_transcripts_alignment",
            "source_project_only",
            "not_roundtripped",
        ),
        (
            "human_locks_creative_reviews_branches",
            "source_project_only",
            "not_roundtripped",
        ),
        (
            "runtime_render_authority",
            "not_exported",
            "requires_separate_owner_grant",
        ),
        (
            "publication_rights",
            "not_granted",
            "requires_separate_owner_approval",
        ),
    ];
    OtioOwnerCutReview {
        preview: Box::new(OtioEditPreview {
            schema: OTIO_PREVIEW_SCHEMA.into(),
            source_project_sha256: "a".repeat(64),
            project_id: project.id,
            generation: project.generation,
            expected_project_revision: project.revision,
            original_scene_order: ids.clone(),
            proposed_scene_order: vec![ids[2], ids[0], ids[1]],
            native_change_proposals: vec![
                OtioNativeCut::MoveScene {
                    scene_id: ids[2],
                    to_index: 0,
                },
                OtioNativeCut::SetSceneDuration {
                    scene_id: ids[0],
                    duration: RationalTime::new(3, 1).unwrap(),
                },
            ],
            media_refs_verified: 0,
            missing_references_retained: 3,
            loss_report: vec!["Other NLE audio/effects remain untransferred".into()],
            property_fidelity: properties
                .into_iter()
                .map(|(a, b, c)| OtioPropertyFidelity {
                    property: a.into(),
                    status: b.into(),
                    import_state: c.into(),
                    missing_count: (a == "unbound_scene_media").then_some(3),
                })
                .collect(),
            edit_imported: false,
            source_media_relinked: false,
            owner_revision_commit_required: true,
            human_review_required: true,
            rendering_performed: false,
            semantic_native_roundtrip: "NOT_SUPPORTED".into(),
            nle_receiver_acceptance: "NOT_VERIFIED".into(),
            publication_approved: false,
        }),
        reviewer_declaration: "Owner (self-declared)".into(),
        rationale: "I reviewed the cut order and tail trim; no external media or effects imported"
            .into(),
        acknowledges_property_losses: true,
        acknowledges_absolute_audio_marker_positions: false,
        confirms_single_revision_change: true,
    }
}

#[test]
fn otio_ignores_only_unscoped_reviews_of_inactive_retired_claims() {
    use motionwright_domain::{ClaimEditableFields, ReviewKind, SourceReference};

    let temp = tempfile::tempdir().unwrap();
    let store = StudioService::open(temp.path().join("retired-claim-otio.sqlite3")).unwrap();
    let mut project = source(&store);
    let apply = |project: &Project, request, change| {
        store
            .apply(project.id, &project.stamp(), request, &change)
            .unwrap()
            .project
    };
    project = apply(
        &project,
        "retired-otio:claim",
        Change::AddClaim {
            text: "The old documentation references the feature".into(),
            source: Some(SourceReference::ManualNote {
                label: "Archived manual".into(),
            }),
            context: "Original description".into(),
            source_revision: Some("manual-r1".into()),
        },
    );
    let claim = project.brief.claims[0].clone();
    project = apply(
        &project,
        "retired-otio:review",
        Change::AddReview {
            kind: ReviewKind::Editorial,
            resource: format!("claim:{}", claim.id),
            body: "Check the original documentation".into(),
            start: None,
            end: None,
            locale: None,
            profile_id: None,
        },
    );
    let open = project.reviews[0].clone();
    let blocked = Change::ApplyOtioOwnerCutReview {
        review: Box::new(review(&project)),
    };
    let error = store
        .apply(
            project.id,
            &project.stamp(),
            "retired-otio:active-blocked",
            &blocked,
        )
        .unwrap_err();
    assert!(error.to_string().contains("unresolved project review"));
    assert_eq!(store.project(project.id).unwrap(), project);
    let retire = Change::RetireClaim {
        claim_id: claim.id,
        expected: ClaimEditableFields::from(&claim),
        reason: "Feature removed".into(),
    };
    let mut scoped = project.clone();
    scoped.reviews[0].kind = ReviewKind::Technical;
    let before = scoped.clone();
    let error = scoped.apply_change(&retire).unwrap_err();
    assert!(
        error
            .to_string()
            .contains("Resolve the pending claim review before retiring")
    );
    assert_eq!(scoped, before);
    scoped
        .apply_change(&Change::ResolveReview {
            review_id: open.id,
            resolution: "The original technical note was resolved".into(),
        })
        .unwrap();
    let resolved = scoped.reviews.clone();
    scoped.apply_change(&retire).unwrap();
    assert_eq!(scoped.reviews, resolved);
    project = apply(&project, "retired-otio:retirement", retire);
    assert_eq!(project.reviews, vec![open.clone()]);
    let valid = review(&project);
    for case in ["locale", "technical", "project", "unbound"] {
        let mut protected = project.clone();
        let anchor = &mut protected.reviews[0];
        match case {
            "locale" => anchor.anchor.locale = Some("es-MX".into()),
            "technical" => anchor.kind = ReviewKind::Technical,
            "project" => anchor.anchor.resource = format!("project:{}", project.id),
            "unbound" => anchor.anchor.claim_binding_sha256 = None,
            _ => unreachable!(),
        }
        let before = protected.clone();
        let error = protected.apply_otio_owner_cut_review(&valid).unwrap_err();
        assert!(
            error.to_string().contains("unresolved project review"),
            "{case}"
        );
        assert_eq!(protected, before);
    }
    let accepted = apply(
        &project,
        "retired-otio:reviewed-cut",
        Change::ApplyOtioOwnerCutReview {
            review: Box::new(valid),
        },
    );
    assert_eq!(accepted.revision, project.revision + 1);
    assert_eq!(accepted.scenes[0].id, project.scenes[2].id);
    assert_eq!(accepted.brief, project.brief);
    assert_eq!(accepted.reviews, vec![open]);
}

#[test]
fn owner_replaces_an_obsolete_claim_review_with_an_exact_resolved_review() {
    use motionwright_domain::{ClaimEditableFields, ReviewKind, ReviewStatus, SourceReference};

    let temp = tempfile::tempdir().unwrap();
    let db = temp.path().join("replace-claim-review.sqlite3");
    let service = StudioService::open(&db).unwrap();
    let mut project = source(&service);
    let apply = |project: &Project, id, change| {
        service
            .apply(project.id, &project.stamp(), id, &change)
            .unwrap()
            .project
    };
    project = apply(
        &project,
        "review-chain:claim",
        Change::AddClaim {
            text: "Documented feature".into(),
            source: Some(SourceReference::ManualNote {
                label: "Earlier manual".into(),
            }),
            context: "Original documentation".into(),
            source_revision: Some("v1".into()),
        },
    );
    let claim = &project.brief.claims[0];
    let resource = format!("claim:{}", claim.id);
    let expected = ClaimEditableFields::from(claim);
    let update = Change::UpdateClaim {
        claim_id: claim.id,
        expected: expected.clone(),
        replacement: ClaimEditableFields {
            source_revision: Some("v2".into()),
            ..expected
        },
    };
    let add_review = |kind| Change::AddReview {
        kind,
        resource: resource.clone(),
        body: "Verify documentation".into(),
        start: None,
        end: None,
        locale: Some("es-MX".into()),
        profile_id: None,
    };
    project = apply(
        &project,
        "review-chain:original",
        add_review(ReviewKind::Technical),
    );
    let old_id = project.reviews[0].id;
    let resolve = |review_id| Change::ResolveReview {
        review_id,
        resolution: "Checked the exact source".into(),
    };
    project = apply(&project, "review-chain:resolve-v1", resolve(old_id));
    project = apply(&project, "review-chain:new-source", update);
    project = apply(
        &project,
        "review-chain:current",
        add_review(ReviewKind::Technical),
    );
    let replacement = project.reviews[1].id;
    let supersede = Change::SupersedeClaimReview {
        review_id: old_id,
        replacement_review_id: replacement,
    };
    let rejected = service.apply(
        project.id,
        &project.stamp(),
        "review-chain:unresolved",
        &supersede,
    );
    assert!(
        rejected
            .unwrap_err()
            .to_string()
            .contains("same review scope")
    );
    assert_eq!(service.project(project.id).unwrap(), project);
    project = apply(&project, "review-chain:resolve-v2", resolve(replacement));
    let cut = Change::ApplyOtioOwnerCutReview {
        review: Box::new(review(&project)),
    };
    assert!(
        service
            .apply(
                project.id,
                &project.stamp(),
                "review-chain:blocked-cut",
                &cut
            )
            .unwrap_err()
            .to_string()
            .contains("unresolved project review")
    );
    let before = project.reviews.clone();
    project = apply(&project, "review-chain:supersede", supersede);
    let mut retained = before;
    retained[0].status = ReviewStatus::Dismissed;
    retained[0].superseded_by = Some(replacement);
    assert_eq!(project.reviews, retained);
    let cut = Change::ApplyOtioOwnerCutReview {
        review: Box::new(review(&project)),
    };
    project = apply(&project, "review-chain:reviewed-cut", cut);
    assert_eq!(project.reviews[0], retained[0]);
    drop(service);
    let reopened = StudioService::open(&db).unwrap();
    assert_eq!(reopened.project(project.id).unwrap(), project);
}

#[test]
fn one_owner_authorized_review_commits_both_cut_operations_with_one_sqlite_cas() {
    let temp = tempfile::tempdir().unwrap();
    let db = temp.path().join("owner-reviewed-otio.sqlite3");
    let store = StudioService::open(&db).unwrap();
    let original = source(&store);
    let change = Change::ApplyOtioOwnerCutReview {
        review: Box::new(review(&original)),
    };
    let result = store
        .apply(
            original.id,
            &original.stamp(),
            "review:original-nle-cut",
            &change,
        )
        .unwrap();
    let final_project = result.project;
    assert_eq!(final_project.revision, original.revision + 1);
    assert_eq!(
        final_project
            .scenes
            .iter()
            .map(|s| s.id)
            .collect::<Vec<_>>(),
        vec![
            original.scenes[2].id,
            original.scenes[0].id,
            original.scenes[1].id
        ]
    );
    assert_eq!(
        final_project.scenes[1].duration,
        RationalTime::new(3, 1).unwrap()
    );
    assert_eq!(
        final_project.scenes[2].start,
        RationalTime::new(7, 1).unwrap()
    );
    assert_eq!(final_project.assets, original.assets);
    let replay = store
        .apply(
            original.id,
            &original.stamp(),
            "review:original-nle-cut",
            &change,
        )
        .unwrap();
    assert!(replay.replayed);
    assert_eq!(replay.project, final_project);
    assert!(
        store
            .apply(
                original.id,
                &original.stamp(),
                "review:stale-other",
                &change
            )
            .is_err()
    );
    assert_eq!(store.project(original.id).unwrap(), final_project);
    drop(store);
    assert_eq!(
        StudioService::open(&db)
            .unwrap()
            .project(original.id)
            .unwrap(),
        final_project
    );
}
#[test]
fn failed_later_trim_must_not_commit_earlier_reorder_or_create_a_history_event() {
    let temp = tempfile::tempdir().unwrap();
    let store = StudioService::open(temp.path().join("failed-otio.sqlite3")).unwrap();
    let mut original = source(&store);
    original = store
        .apply(
            original.id,
            &original.stamp(),
            "lock:tail",
            &Change::SetLock {
                resource: format!("scene:{}", original.scenes[0].id),
                kind: motionwright_domain::LockKind::Timing,
                note: "Owner-approved source timing".into(),
            },
        )
        .unwrap()
        .project;
    let change = Change::ApplyOtioOwnerCutReview {
        review: Box::new(review(&original)),
    };
    assert!(
        store
            .apply(original.id, &original.stamp(), "review:locked-cut", &change)
            .is_err()
    );
    assert_eq!(store.project(original.id).unwrap(), original);
}
#[test]
fn imported_original_project_has_a_fresh_generation_and_cannot_accept_stale_preview() {
    let temp = tempfile::tempdir().unwrap();
    let sender = StudioService::open(temp.path().join("otio-send.sqlite3")).unwrap();
    let original = source(&sender);
    let previous = review(&original);
    let backup = sender.export_project(original.id).unwrap();
    let receiver = StudioService::open(temp.path().join("otio-receiver.sqlite3")).unwrap();
    let imported = receiver.import_project(&backup).unwrap();
    assert_ne!(imported.generation, original.generation);
    let mut attempted = imported.clone();
    assert!(
        attempted
            .apply_change(&Change::ApplyOtioOwnerCutReview {
                review: Box::new(previous)
            })
            .is_err()
    );
    assert_eq!(attempted, imported);
    assert_eq!(receiver.project(imported.id).unwrap(), imported);
}
