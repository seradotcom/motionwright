use motionwright_domain::{
    Change, ClaimEditableFields, DomainError, LockKind, Project, ReviewKind, SourceReference,
};

fn apply(project: &mut Project, change: Change) {
    let next = project.revision + 1;
    project.apply_change(&change).unwrap();
    project.commit_revision(next, &change).unwrap();
}

#[test]
fn retirement_detaches_an_active_claim_and_preserves_its_provenance_and_review() {
    let mut project = Project::new("Revised product explanation").unwrap();
    for label in ["Legacy feature", "Current feature"] {
        apply(
            &mut project,
            Change::AddClaim {
                text: format!("{label} is documented"),
                source: Some(SourceReference::ManualNote {
                    label: label.into(),
                }),
                context: "Source-checked editorial statement".into(),
                source_revision: Some("brief-v2".into()),
            },
        );
    }
    let old = project.brief.claims[0].clone();
    let retained = project.brief.claims[1].clone();
    apply(
        &mut project,
        Change::AddNarrativeBeat {
            label: "Show a supported feature".into(),
            objective: "Explain the product without inflating the claim".into(),
            audience_takeaway: "Only documented behavior is supported".into(),
            claim_ids: vec![old.id, retained.id],
            preferred_duration: None,
        },
    );
    let beat_id = project.narrative.beats[0].id;
    let resource = format!("claim:{}", old.id);
    apply(
        &mut project,
        Change::AddReview {
            kind: ReviewKind::Editorial,
            resource: resource.clone(),
            body: "Verified against the original brief".into(),
            start: None,
            end: None,
            locale: None,
            profile_id: None,
        },
    );
    let review_id = project.reviews[0].id;
    apply(
        &mut project,
        Change::ResolveReview {
            review_id,
            resolution: "Supported at the original revision".into(),
        },
    );
    let review = project.reviews[0].clone();
    apply(
        &mut project,
        Change::CreateBranch {
            name: "Earlier reviewed narrative".into(),
        },
    );
    let earlier = project.branches.last().unwrap().id;
    let initial = project.clone();
    let mut expected = ClaimEditableFields::from(&old);
    expected.source_revision = Some("different-preimage".into());
    let stale = Change::RetireClaim {
        claim_id: old.id,
        expected,
        reason: "Product removed the feature".into(),
    };
    assert!(project.apply_change(&stale).is_err());
    assert_eq!(project, initial);

    let retire = Change::RetireClaim {
        claim_id: old.id,
        expected: ClaimEditableFields::from(&old),
        reason: "Product removed the feature".into(),
    };
    for locked in [resource, format!("narrative-beat:{beat_id}")] {
        let mut protected = project.clone();
        apply(
            &mut protected,
            Change::SetLock {
                resource: locked,
                kind: LockKind::Content,
                note: "Keep the current authored fact".into(),
            },
        );
        let before = protected.clone();
        assert!(matches!(
            protected.apply_change(&retire),
            Err(DomainError::Locked(_))
        ));
        assert_eq!(protected, before);
    }

    apply(&mut project, retire.clone());
    assert_eq!(project.brief.claims, vec![retained.clone()]);
    assert_eq!(project.brief.retired_claims[0].claim, old);
    assert_eq!(
        project.brief.retired_claims[0].reason,
        "Product removed the feature"
    );
    assert_eq!(project.narrative.beats[0].claim_ids, vec![retained.id]);
    assert_eq!(project.reviews[0], review);
    let retired = project.clone();
    assert!(project.apply_change(&retire).is_err());
    let resolve = Change::ResolveReview {
        review_id,
        resolution: "Invalid new authority".into(),
    };
    assert!(project.apply_change(&resolve).is_err());
    assert_eq!(project, retired);
    assert!(
        project
            .apply_change(&Change::ReopenReview { review_id })
            .is_err()
    );
    apply(
        &mut project,
        Change::RenameProject {
            title: "The updated explanation".into(),
        },
    );
    assert_eq!(project.reviews[0], review);
    let saved = serde_json::to_vec(&project).unwrap();
    let mut reopened: Project = serde_json::from_slice(&saved).unwrap();
    reopened.validate().unwrap();
    assert_eq!(reopened, project);
    apply(&mut reopened, Change::CheckoutBranch { branch_id: earlier });
    assert_eq!(reopened.brief.claims, initial.brief.claims);
    assert_eq!(reopened.narrative.beats, initial.narrative.beats);
    assert!(reopened.brief.retired_claims.is_empty());

    // A new target review still has authority when the retirement is imported
    // from a branch which never observed that review.
    let mut target = initial;
    let main = target.active_branch;
    apply(&mut target, Change::CheckoutBranch { branch_id: earlier });
    apply(&mut target, retire);
    apply(&mut target, Change::CheckoutBranch { branch_id: main });
    apply(
        &mut target,
        Change::AddReview {
            kind: ReviewKind::Technical,
            resource: format!("claim:{}", old.id),
            body: "Resolve this open technical issue while the claim is active".into(),
            start: None,
            end: None,
            locale: None,
            profile_id: None,
        },
    );
    let merge = Change::MergeBranch {
        source_branch_id: earlier,
    };
    let before = target.clone();
    let error = target.apply_change(&merge).unwrap_err();
    assert!(
        error
            .to_string()
            .contains("Resolve the pending claim review before retiring")
    );
    assert_eq!(target, before);
    let review_id = target.reviews.last().unwrap().id;
    apply(
        &mut target,
        Change::ResolveReview {
            review_id,
            resolution: "Resolved at the current source".into(),
        },
    );
    let reviews = target.reviews.clone();
    apply(&mut target, merge);
    assert_eq!(target.brief.retired_claims[0].claim, old);
    assert_eq!(target.reviews, reviews);
}

#[test]
fn retired_claim_keeps_its_original_asset_reachable() {
    use motionwright_domain::Asset;
    use uuid::Uuid;

    let mut project = Project::new("Retain the original source").unwrap();
    let asset = Asset {
        id: Uuid::now_v7(),
        name: "Editorial source".into(),
        media_type: "application/json".into(),
        content_sha256: Some("1".repeat(64)),
        source_revision: None,
    };
    apply(
        &mut project,
        Change::AddAsset {
            asset: asset.clone(),
        },
    );
    apply(
        &mut project,
        Change::AddClaim {
            text: "The public wording was correct for the older feature".into(),
            source: Some(SourceReference::Asset { asset_id: asset.id }),
            context: "Older release".into(),
            source_revision: Some("release-v1".into()),
        },
    );
    let original = project.brief.claims[0].clone();
    apply(
        &mut project,
        Change::RetireClaim {
            claim_id: original.id,
            expected: ClaimEditableFields::from(&original),
            reason: "Feature removed".into(),
        },
    );
    assert!(project.brief.claims.is_empty());
    assert_eq!(project.brief.retired_claims[0].claim, original);
    let before = project.clone();
    assert!(
        project
            .apply_change(&Change::RemoveAsset { asset_id: asset.id })
            .is_err()
    );
    assert_eq!(project, before);
}
