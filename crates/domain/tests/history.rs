use motionwright_domain::{
    Asset, Beat, CanvasNode, Change, DomainError, Fidelity, FidelityReport, LockKind,
    NativeCapsule, Project, RendererKind, ReviewKind, ReviewStatus,
};
use uuid::Uuid;

fn apply(project: &mut Project, change: Change) {
    let next = project.revision + 1;
    project.apply_change(&change).unwrap();
    project.commit_revision(next, &change).unwrap();
}

#[test]
fn branch_merge_preserves_current_brief_and_claim_source_locks() {
    use motionwright_domain::{ClaimEditableFields, SourceReference};

    let mut seed = Project::new("Reviewed claim source").unwrap();
    for text in ["First measured statement", "Second measured statement"] {
        apply(
            &mut seed,
            Change::AddClaim {
                text: text.into(),
                source: Some(SourceReference::ManualNote {
                    label: "Original editorial source".into(),
                }),
                context: "Statement draft".into(),
                source_revision: None,
            },
        );
    }
    let [claim, other] = seed.brief.claims.as_slice() else {
        panic!("two original claims");
    };
    let claim_resource = format!("claim:{}", claim.id);
    let expected = ClaimEditableFields::from(claim);
    let claim_edit = Change::UpdateClaim {
        claim_id: claim.id,
        expected: expected.clone(),
        replacement: ClaimEditableFields {
            source: Some(SourceReference::ManualNote {
                label: "Reattributed editorial source".into(),
            }),
            ..expected
        },
    };
    let brief_edit = Change::SetBrief {
        objective: "Earlier alternate objective".into(),
        audience: seed.brief.audience.clone(),
        constraints: seed.brief.constraints.clone(),
        exclusions: seed.brief.exclusions.clone(),
    };
    for (edit, resource, allowed) in [
        (&claim_edit, claim_resource.clone(), false),
        (&claim_edit, format!("claim:{}", other.id), true),
        (&brief_edit, seed.resource_key(), false),
    ] {
        let mut target = seed.clone();
        apply(
            &mut target,
            Change::CreateBranch {
                name: "Alternative claim source".into(),
            },
        );
        let source_branch_id = target.branches.last().unwrap().id;
        apply(
            &mut target,
            Change::CheckoutBranch {
                branch_id: source_branch_id,
            },
        );
        apply(&mut target, edit.clone());
        let authored = target.brief.clone();
        apply(
            &mut target,
            Change::CheckoutBranch {
                branch_id: seed.active_branch,
            },
        );
        apply(
            &mut target,
            Change::AddReview {
                kind: ReviewKind::Editorial,
                resource: claim_resource.clone(),
                body: "Review the current claim source".into(),
                start: None,
                end: None,
                locale: None,
                profile_id: None,
            },
        );
        let review_id = target.reviews[0].id;
        apply(
            &mut target,
            Change::ResolveReview {
                review_id,
                resolution: "Original source reviewed".into(),
            },
        );
        let expected_error = format!("{resource} (Content)");
        apply(
            &mut target,
            Change::SetLock {
                resource,
                kind: LockKind::Content,
                note: "Retain reviewed source".into(),
            },
        );
        let merge = Change::MergeBranch { source_branch_id };
        let before = target.clone();
        if allowed {
            apply(&mut target, merge);
            assert_eq!(target.brief, authored);
            assert_eq!(&target.brief.claims[1], other);
            assert_eq!(target.locks, before.locks);
            assert_eq!(target.reviews[0].status, ReviewStatus::NeedsRecheck);
            assert!(target.reviews[0].resolution.is_none());
        } else {
            let mut direct = before.clone();
            assert!(
                matches!(direct.apply_change(edit), Err(DomainError::Locked(message)) if message == expected_error)
            );
            assert!(
                matches!(target.apply_change(&merge), Err(DomainError::Locked(message)) if message == expected_error)
            );
            assert_eq!(target, before);
        }
    }
}

#[test]
fn branch_merge_respects_target_native_source_content_locks() {
    use motionwright_domain::{Asset, NativeCapsuleSourceRelink, NativeCapsuleSourceSpec};
    use uuid::Uuid;

    let mut seed = Project::new("Retained native source").unwrap();
    for name in ["Protected scene", "Other scene"] {
        apply(
            &mut seed,
            Change::AddScene {
                name: name.into(),
                objective: "Preserve the authored native source".into(),
                duration_seconds: 3,
            },
        );
    }
    let scene_id = seed.scenes[0].id;
    let source = Asset {
        id: Uuid::new_v4(),
        name: "Reviewed original".into(),
        media_type: "application/json".into(),
        content_sha256: Some("1".repeat(64)),
        source_revision: Some("native-capsule-source-import".into()),
    };
    let capsule = NativeCapsuleSourceSpec {
        name: source.name.clone(),
        media_type: source.media_type.clone(),
        capsule_id: Uuid::new_v4(),
        scene_id,
        label: "Preserved editable source".into(),
        editable_parameters: vec!["label".into()],
        native_editor_hint: "Original editor".into(),
    }
    .bind_asset(&source)
    .unwrap();
    apply(
        &mut seed,
        Change::ImportNativeCapsuleSource {
            asset: source,
            capsule: capsule.clone(),
        },
    );
    let replacement = Asset {
        id: Uuid::new_v4(),
        name: "Retained replacement".into(),
        media_type: "application/json".into(),
        content_sha256: Some("2".repeat(64)),
        source_revision: None,
    };
    apply(
        &mut seed,
        Change::AddAsset {
            asset: replacement.clone(),
        },
    );
    let relink = Change::RelinkNativeCapsuleSource {
        relink: NativeCapsuleSourceRelink {
            capsule_id: capsule.id,
            scene_id,
            expected_source_asset_id: capsule.source_asset_id,
            expected_source_sha256: capsule.source_sha256,
            source_asset_id: replacement.id,
            source_sha256: replacement.content_sha256.unwrap(),
        },
    };
    let main = seed.active_branch;
    apply(
        &mut seed,
        Change::CreateBranch {
            name: "Alternate native source".into(),
        },
    );
    let branch_id = seed.branches.last().unwrap().id;
    apply(&mut seed, Change::CheckoutBranch { branch_id });
    apply(&mut seed, relink.clone());
    let authored = seed.production_design.capsules.clone();
    apply(&mut seed, Change::CheckoutBranch { branch_id: main });
    let merge = Change::MergeBranch {
        source_branch_id: branch_id,
    };
    for (resource, allowed) in [
        (seed.resource_key(), false),
        (format!("scene:{scene_id}"), false),
        (format!("scene:{}", seed.scenes[1].id), true),
    ] {
        let mut target = seed.clone();
        let error = DomainError::Locked(format!("{resource} (Content)"));
        apply(
            &mut target,
            Change::SetLock {
                resource,
                kind: LockKind::Content,
                note: "Retain the reviewed native source".into(),
            },
        );
        let before = target.clone();
        if allowed {
            apply(&mut target, merge.clone());
            assert_eq!(target.production_design.capsules, authored);
            assert_eq!(target.assets, before.assets);
            assert_eq!(target.locks, before.locks);
        } else {
            let mut direct = before.clone();
            assert_eq!(direct.apply_change(&relink).unwrap_err(), error);
            assert_eq!(target.apply_change(&merge).unwrap_err(), error);
            assert_eq!(target, before);
        }
    }
}

#[test]
fn branch_merge_respects_target_visual_language_and_governance_locks() {
    use motionwright_domain::{
        BrandException, BrandProfile, BrandRule, CreativeDecision, TastePreference, TasteProfile,
    };

    let mut seed = Project::new("Protected visual treatment").unwrap();
    apply(
        &mut seed,
        Change::AddScene {
            name: "Editorial quote".into(),
            objective: "Explain the source".into(),
            duration_seconds: 5,
        },
    );
    let scene_id = seed.scenes[0].id;
    let rule_id = Uuid::now_v7();
    let profile = BrandProfile {
        id: Uuid::now_v7(),
        label: "Brand guard".into(),
        version: 1,
        rules: vec![BrandRule::ForbiddenPhrase {
            id: rule_id,
            phrase: "Unsubstantiated superlative".into(),
        }],
    };
    let source_sha256 = profile.content_digest().unwrap();
    apply(
        &mut seed,
        Change::SetBrandGovernance {
            profile: Some(profile.clone()),
            exceptions: Vec::new(),
        },
    );
    let main = seed.active_branch;
    let mut visual_language = seed.visual_language.clone();
    visual_language.version += 1;
    visual_language.palette[0].value = "#123456".into();
    let palette = Change::SetVisualLanguage { visual_language };
    let remove_brand = Change::SetBrandGovernance {
        profile: None,
        exceptions: Vec::new(),
    };
    let waive_rule = Change::SetBrandGovernance {
        profile: Some(profile),
        exceptions: vec![BrandException {
            id: Uuid::now_v7(),
            rule_id,
            scene_id,
            brand_sha256: source_sha256,
            campaign: "Quote pilot".into(),
            author: "Editor".into(),
            rationale: "Allow an original quote in this saved scene".into(),
        }],
    };
    let taste = Change::SetTasteProfile {
        profile: Some(TasteProfile {
            id: Uuid::now_v7(),
            label: "Treatment".into(),
            preferences: vec![TastePreference {
                axis: "tone".into(),
                preference: "Restrained".into(),
                inferred: false,
            }],
        }),
    };
    let decision = Change::RecordCreativeDecision {
        decision: CreativeDecision {
            id: Uuid::now_v7(),
            scene_id,
            author: "Editor".into(),
            decision: "Prefer longer headline holds".into(),
            rationale: "Allow time for the source note".into(),
            story_order_choice: None,
            canvas_layout_choice: None,
        },
    };
    for (edit, kind, allowed) in [
        (&palette, LockKind::Style, false),
        (&palette, LockKind::Content, true),
        (&remove_brand, LockKind::Content, false),
        (&remove_brand, LockKind::Style, true),
        (&waive_rule, LockKind::Content, false),
        (&taste, LockKind::Content, false),
        (&decision, LockKind::Content, false),
    ] {
        let mut target = seed.clone();
        apply(
            &mut target,
            Change::CreateBranch {
                name: "Alternate treatment".into(),
            },
        );
        let source_branch_id = target.branches.last().unwrap().id;
        apply(
            &mut target,
            Change::CheckoutBranch {
                branch_id: source_branch_id,
            },
        );
        apply(&mut target, edit.clone());
        apply(&mut target, Change::CheckoutBranch { branch_id: main });

        let resource = target.resource_key();
        let expected = format!("{resource} ({kind:?})");
        apply(
            &mut target,
            Change::SetLock {
                resource,
                kind,
                note: "Current owner review".into(),
            },
        );
        let merge = Change::MergeBranch { source_branch_id };
        let mut direct = target.clone();
        if allowed {
            apply(&mut direct, edit.clone());
            let locks = target.locks.clone();
            apply(&mut target, merge);
            assert_eq!(target.visual_language, direct.visual_language);
            assert_eq!(target.production_design, direct.production_design);
            assert_eq!(target.locks, locks);
        } else {
            let before = target.clone();
            assert!(
                matches!(direct.apply_change(edit), Err(DomainError::Locked(message)) if message == expected)
            );
            assert!(
                matches!(target.apply_change(&merge), Err(DomainError::Locked(message)) if message == expected)
            );
            assert_eq!(target, before);
        }
    }
}

#[test]
fn branch_merge_respects_target_audio_locks() {
    use motionwright_domain::{
        AlignmentEvidence, AudioCue, CueEvidence, RationalTime, SFX_CUE_SCHEMA, SemanticSfxCue,
        SfxAnchor, SfxEvent, TranscriptSegment, VoiceTrack,
    };

    let mut seed = Project::new("Protected audio").unwrap();
    for name in ["Opening", "Closing"] {
        apply(
            &mut seed,
            Change::AddScene {
                name: name.into(),
                objective: "An editorial point".into(),
                duration_seconds: 6,
            },
        );
    }
    let asset = Asset {
        id: Uuid::now_v7(),
        name: "Original voice.wav".into(),
        media_type: "audio/wav".into(),
        content_sha256: Some("a".repeat(64)),
        source_revision: None,
    };
    let track = VoiceTrack {
        id: Uuid::now_v7(),
        asset_id: asset.id,
        label: asset.name.clone(),
        sample_rate_hz: 48_000,
        channels: 2,
        measured_duration: RationalTime::new(12, 1).unwrap(),
        source_sha256: asset.content_sha256.clone().unwrap(),
        loudness_lufs: None,
        true_peak_dbfs: None,
    };
    apply(
        &mut seed,
        Change::ImportMeasuredVoice {
            asset,
            track: track.clone(),
        },
    );
    let active_branch = seed.active_branch;
    let project_resource = seed.resource_key();
    let opening = seed.scenes[0].id;
    let closing = seed.scenes[1].id;
    let transcript = Change::UpsertTranscriptSegment {
        segment: TranscriptSegment {
            id: Uuid::now_v7(),
            voice_track_id: track.id,
            start: RationalTime::ZERO,
            end: RationalTime::new(1, 1).unwrap(),
            text: "Alternate voice wording".into(),
            speaker: None,
            alignment: AlignmentEvidence::Manual,
            emphasis: Vec::new(),
        },
    };
    let cue = Change::UpsertAudioCue {
        cue: AudioCue {
            id: Uuid::now_v7(),
            label: "Alternate cue".into(),
            at: RationalTime::new(1, 1).unwrap(),
            source_segment_id: None,
            evidence: CueEvidence::Manual,
        },
    };
    let mut mix = seed.audio.mix.clone();
    mix.voice_gain_db = 3.0;
    let mix = Change::SetMixIntent { mix };
    let sfx = SemanticSfxCue {
        schema: SFX_CUE_SCHEMA.into(),
        id: Uuid::now_v7(),
        scene_id: opening,
        event: SfxEvent::UiFocus,
        anchor: SfxAnchor::SceneStart,
        offset_frames: 0,
        source_asset_id: track.asset_id,
        source_sha256: track.source_sha256,
        source_frames: 30,
        gain_milli_db: -12000,
        attack_frames: 3,
        release_frames: 8,
        tail_policy: Default::default(),
        original_source_attestation: "I authored the fixture sound".into(),
    };
    let place_sfx = Change::UpsertSemanticSfx { cue: sfx.clone() };
    let remove_sfx = Change::RemoveSemanticSfx { cue_id: sfx.id };
    for (edit, scene, kind, allowed) in [
        (&transcript, None, LockKind::Content, false),
        (&transcript, None, LockKind::Timing, false),
        (&cue, None, LockKind::Timing, false),
        (&cue, None, LockKind::Content, true),
        (&mix, None, LockKind::Content, false),
        (&mix, None, LockKind::Timing, true),
        (&place_sfx, Some(opening), LockKind::Timing, false),
        (&remove_sfx, Some(opening), LockKind::Content, false),
        (&place_sfx, Some(closing), LockKind::Timing, true),
    ] {
        let resource = scene.map_or_else(|| project_resource.clone(), |id| format!("scene:{id}"));
        let mut target = seed.clone();
        if matches!(edit, Change::RemoveSemanticSfx { .. }) {
            apply(&mut target, place_sfx.clone());
        }
        apply(
            &mut target,
            Change::CreateBranch {
                name: "Alternate audio".into(),
            },
        );
        let source_branch_id = target.branches.last().unwrap().id;
        apply(
            &mut target,
            Change::CheckoutBranch {
                branch_id: source_branch_id,
            },
        );
        apply(&mut target, edit.clone());
        apply(
            &mut target,
            Change::CheckoutBranch {
                branch_id: active_branch,
            },
        );
        let error_resource = format!("{resource} ({kind:?})");
        apply(
            &mut target,
            Change::SetLock {
                resource,
                kind,
                note: "Reviewed audio".into(),
            },
        );
        let merge = Change::MergeBranch { source_branch_id };
        let mut direct = target.clone();
        if allowed {
            apply(&mut direct, edit.clone());
            let locks = target.locks.clone();
            apply(&mut target, merge);
            assert_eq!(target.audio, direct.audio);
            assert_eq!(target.locks, locks);
        } else {
            let before = target.clone();
            assert!(
                matches!(direct.apply_change(edit), Err(DomainError::Locked(message)) if message == error_resource)
            );
            assert!(
                matches!(target.apply_change(&merge), Err(DomainError::Locked(message)) if message == error_resource)
            );
            assert_eq!(target, before);
        }
    }
}

#[test]
fn branch_merge_rejects_localized_timing_conflict_with_target_voice() {
    use motionwright_domain::{RationalTime, VoiceTrack, validate_deliverable_voice_authority};

    let mut project = Project::new("Localized branch").unwrap();
    let target_id = project.active_branch;
    let mut voice_ids = Vec::new();
    for (index, seconds) in [9, 6, 6].into_iter().enumerate() {
        let asset_id = Uuid::now_v7();
        let voice_id = Uuid::now_v7();
        let source_sha256 = format!("{:064x}", index + 1);
        apply(
            &mut project,
            Change::ImportMeasuredVoice {
                asset: Asset {
                    id: asset_id,
                    name: format!("voice-{index}.wav"),
                    media_type: "audio/wav".into(),
                    content_sha256: Some(source_sha256.clone()),
                    source_revision: None,
                },
                track: VoiceTrack {
                    id: voice_id,
                    asset_id,
                    label: format!("Measured voice {index}"),
                    sample_rate_hz: 48_000,
                    channels: 2,
                    measured_duration: RationalTime::new(seconds, 1).unwrap(),
                    source_sha256,
                    loudness_lufs: None,
                    true_peak_dbfs: None,
                },
            },
        );
        voice_ids.push(voice_id);
    }
    let parent = project.deliverables[0].clone();
    assert_eq!(parent.voice_track_id, None);
    assert_eq!(project.audio.active_voice_track_id, Some(voice_ids[2]));
    apply(
        &mut project,
        Change::CreateBranch {
            name: "Localized cut".into(),
        },
    );
    let source_branch_id = project.branches.last().unwrap().id;
    apply(
        &mut project,
        Change::CheckoutBranch {
            branch_id: source_branch_id,
        },
    );
    let mut localized = parent.clone();
    localized.id = Uuid::now_v7();
    localized.name = "Localized output".into();
    localized.language = "es-MX".into();
    localized.voice_track_id = Some(voice_ids[1]);
    localized.parent_profile_id = Some(parent.id);
    localized.source_revision = Some(project.revision);
    localized.adaptation_notes = vec!["Separate measured take".into()];
    localized.timing_locked = true;
    apply(
        &mut project,
        Change::UpsertDeliverable {
            profile: localized.clone(),
        },
    );
    validate_deliverable_voice_authority(&project, localized.id).unwrap();
    apply(
        &mut project,
        Change::CheckoutBranch {
            branch_id: target_id,
        },
    );

    let mut same_authority = project.clone();
    apply(
        &mut same_authority,
        Change::MergeBranch { source_branch_id },
    );
    assert!(same_authority.deliverables.contains(&localized));

    apply(
        &mut project,
        Change::SetActiveVoiceTrack {
            track_id: voice_ids[0],
        },
    );
    let target = project.clone();
    assert!(matches!(
        project.apply_change(&Change::MergeBranch { source_branch_id }),
        Err(DomainError::Invalid(message)) if message.contains("cannot keep source timing")
    ));
    assert_eq!(project, target);

    // An older project may already contain this unresolved timing conflict.
    // It must still reopen, and an unrelated gain edit must remain mergeable.
    let mut historical = same_authority;
    apply(
        &mut historical,
        Change::SetActiveVoiceTrack {
            track_id: voice_ids[0],
        },
    );
    let historical = serde_json::to_vec(&historical).unwrap();
    let mut historical: Project = serde_json::from_slice(&historical).unwrap();
    historical.validate().unwrap();
    assert!(validate_deliverable_voice_authority(&historical, localized.id).is_err());
    apply(
        &mut historical,
        Change::CreateBranch {
            name: "Separate gain decision".into(),
        },
    );
    let gain_branch_id = historical.branches.last().unwrap().id;
    apply(
        &mut historical,
        Change::CheckoutBranch {
            branch_id: gain_branch_id,
        },
    );
    let mut mix = historical.audio.mix.clone();
    mix.voice_gain_db = -3.0;
    apply(&mut historical, Change::SetMixIntent { mix });
    apply(
        &mut historical,
        Change::CheckoutBranch {
            branch_id: target_id,
        },
    );
    apply(
        &mut historical,
        Change::MergeBranch {
            source_branch_id: gain_branch_id,
        },
    );
    assert_eq!(historical.audio.mix.voice_gain_db, -3.0);
    assert!(historical.deliverables.contains(&localized));
}

#[test]
fn creative_branch_checkout_isolates_state_and_three_way_merge_applies_child_change() {
    let mut project = Project::new("Branching").unwrap();
    apply(
        &mut project,
        Change::AddScene {
            name: "Opening".into(),
            objective: "Original objective".into(),
            duration_seconds: 5,
        },
    );
    let scene_id = project.scenes[0].id;
    let main_id = project.active_branch;

    apply(
        &mut project,
        Change::CreateBranch {
            name: "alternate-opening".into(),
        },
    );
    let alternate_id = project
        .branches
        .iter()
        .find(|branch| branch.name == "alternate-opening")
        .unwrap()
        .id;

    apply(
        &mut project,
        Change::CheckoutBranch {
            branch_id: alternate_id,
        },
    );
    apply(
        &mut project,
        Change::UpdateSceneObjective {
            scene_id,
            objective: "Alternate objective".into(),
        },
    );
    assert_eq!(project.scenes[0].objective, "Alternate objective");

    apply(&mut project, Change::CheckoutBranch { branch_id: main_id });
    assert_eq!(project.scenes[0].objective, "Original objective");

    apply(
        &mut project,
        Change::MergeBranch {
            source_branch_id: alternate_id,
        },
    );
    assert_eq!(project.scenes[0].objective, "Alternate objective");
    assert_eq!(project.merges.len(), 1);
    assert_eq!(project.merges[0].source_branch, alternate_id);
    assert_eq!(project.merges[0].target_branch, main_id);
    assert_eq!(project.merges[0].committed_revision, Some(project.revision));
}

#[test]
fn three_way_merge_rejects_same_field_divergence_without_overwriting_target() {
    let mut project = Project::new("Conflict").unwrap();
    apply(
        &mut project,
        Change::AddScene {
            name: "Opening".into(),
            objective: "Base".into(),
            duration_seconds: 5,
        },
    );
    let scene_id = project.scenes[0].id;
    let main_id = project.active_branch;

    apply(
        &mut project,
        Change::CreateBranch {
            name: "variant".into(),
        },
    );
    let variant_id = project
        .branches
        .iter()
        .find(|branch| branch.name == "variant")
        .unwrap()
        .id;

    apply(
        &mut project,
        Change::CheckoutBranch {
            branch_id: variant_id,
        },
    );
    apply(
        &mut project,
        Change::UpdateSceneObjective {
            scene_id,
            objective: "Variant".into(),
        },
    );
    apply(&mut project, Change::CheckoutBranch { branch_id: main_id });
    apply(
        &mut project,
        Change::UpdateSceneObjective {
            scene_id,
            objective: "Main edit".into(),
        },
    );

    let merge = Change::MergeBranch {
        source_branch_id: variant_id,
    };
    let error = project.apply_change(&merge).unwrap_err();
    assert!(error.to_string().contains("semantic merge conflict"));
    assert_eq!(project.scenes[0].objective, "Main edit");
    assert!(project.merges.is_empty());
}

#[test]
fn resolved_review_becomes_needs_recheck_after_later_content_revision() {
    let mut project = Project::new("Review").unwrap();
    apply(
        &mut project,
        Change::AddScene {
            name: "Scene".into(),
            objective: "Initial".into(),
            duration_seconds: 5,
        },
    );
    let scene_id = project.scenes[0].id;

    apply(
        &mut project,
        Change::AddReview {
            kind: ReviewKind::Creative,
            resource: format!("scene:{scene_id}"),
            body: "Composition is approved for this revision.".into(),
            start: None,
            end: None,
            locale: Some("en-US".into()),
            profile_id: None,
        },
    );
    let review_id = project.reviews[0].id;
    apply(
        &mut project,
        Change::ResolveReview {
            review_id,
            resolution: "Approved after review.".into(),
        },
    );
    assert_eq!(project.reviews[0].status, ReviewStatus::Resolved);

    apply(
        &mut project,
        Change::UpdateSceneObjective {
            scene_id,
            objective: "Changed after approval".into(),
        },
    );
    assert_eq!(project.reviews[0].status, ReviewStatus::NeedsRecheck);
    assert!(project.reviews[0].resolution.is_none());
    assert!(project.reviews[0].resolved_at.is_none());
}

#[test]
fn merge_preserves_disjoint_scene_objectives_in_editorial_order() {
    let mut project = Project::new("Separate scene edits").unwrap();
    for name in ["Opening", "Conclusion"] {
        apply(
            &mut project,
            Change::AddScene {
                name: name.into(),
                objective: "Base objective".into(),
                duration_seconds: 5,
            },
        );
    }
    let first = project.scenes[0].id;
    let second = project.scenes[1].id;
    let main = project.active_branch;
    let original_timeline: Vec<_> = project
        .scenes
        .iter()
        .map(|scene| (scene.id, scene.start, scene.duration))
        .collect();
    apply(
        &mut project,
        Change::CreateBranch {
            name: "alternate".into(),
        },
    );
    let alternate = project.branches.last().unwrap().id;
    apply(
        &mut project,
        Change::CheckoutBranch {
            branch_id: alternate,
        },
    );
    apply(
        &mut project,
        Change::UpdateSceneObjective {
            scene_id: first,
            objective: "Branch opening".into(),
        },
    );
    apply(&mut project, Change::CheckoutBranch { branch_id: main });
    apply(
        &mut project,
        Change::UpdateSceneObjective {
            scene_id: second,
            objective: "Main conclusion".into(),
        },
    );

    apply(
        &mut project,
        Change::MergeBranch {
            source_branch_id: alternate,
        },
    );

    assert_eq!(project.scenes[0].objective, "Branch opening");
    assert_eq!(project.scenes[1].objective, "Main conclusion");
    assert_eq!(
        project
            .scenes
            .iter()
            .map(|scene| (scene.id, scene.start, scene.duration))
            .collect::<Vec<_>>(),
        original_timeline
    );
    assert_eq!(
        project.merges.last().unwrap().committed_revision,
        Some(project.revision)
    );
}

#[test]
fn branch_merge_preserves_a_project_content_lock_over_narrative() {
    let mut project = Project::new("Protected narrative").unwrap();
    apply(
        &mut project,
        Change::SetNarrativePremise {
            premise: "Current premise".into(),
        },
    );
    let main = project.active_branch;
    apply(
        &mut project,
        Change::CreateBranch {
            name: "alternate".into(),
        },
    );
    let alternate = project.branches.last().unwrap().id;
    apply(
        &mut project,
        Change::CheckoutBranch {
            branch_id: alternate,
        },
    );
    apply(
        &mut project,
        Change::SetNarrativePremise {
            premise: "Earlier alternate premise".into(),
        },
    );
    apply(&mut project, Change::CheckoutBranch { branch_id: main });
    let resource = project.resource_key();
    apply(
        &mut project,
        Change::SetLock {
            resource: resource.clone(),
            kind: LockKind::Content,
            note: "Preserve the authored premise".into(),
        },
    );
    let lock_id = project
        .locks
        .iter()
        .find(|lock| lock.resource == resource && lock.kind == LockKind::Content)
        .unwrap()
        .id;
    let previous = serde_json::to_value(&project).unwrap();
    let merge = Change::MergeBranch {
        source_branch_id: alternate,
    };
    assert!(matches!(
        project.apply_change(&merge),
        Err(DomainError::Locked(_))
    ));
    assert_eq!(serde_json::to_value(&project).unwrap(), previous);

    apply(&mut project, Change::RemoveLock { lock_id });
    apply(&mut project, merge);
    assert_eq!(project.active_branch, main);
    assert_eq!(project.narrative.premise, "Earlier alternate premise");
}

#[test]
fn branch_merge_rejects_an_objective_protected_after_fork() {
    let mut project = Project::new("Independent content protection").unwrap();
    apply(
        &mut project,
        Change::AddScene {
            name: "Opening".into(),
            objective: "Protected original".into(),
            duration_seconds: 5,
        },
    );
    let scene_id = project.scenes[0].id;
    let main = project.active_branch;
    apply(
        &mut project,
        Change::CreateBranch {
            name: "alternate".into(),
        },
    );
    let alternate = project.branches.last().unwrap().id;
    apply(
        &mut project,
        Change::CheckoutBranch {
            branch_id: alternate,
        },
    );
    apply(
        &mut project,
        Change::UpdateSceneObjective {
            scene_id,
            objective: "Old branch objective".into(),
        },
    );
    apply(&mut project, Change::CheckoutBranch { branch_id: main });
    apply(
        &mut project,
        Change::SetLock {
            resource: format!("scene:{scene_id}"),
            kind: LockKind::Content,
            note: "Retain approved wording".into(),
        },
    );
    let previous_revision = project.revision;
    let previous_locks = project.locks.clone();

    let error = project
        .apply_change(&Change::MergeBranch {
            source_branch_id: alternate,
        })
        .unwrap_err();

    assert!(error.to_string().contains("locked"), "{error}");
    assert_eq!(project.revision, previous_revision);
    assert_eq!(project.locks, previous_locks);
    assert_eq!(project.scenes[0].objective, "Protected original");
    assert!(project.merges.is_empty());
}

#[test]
fn branch_merge_preserves_timing_locks_added_after_fork() {
    let mut project = Project::new("Retimed alternate").unwrap();
    for name in ["Opening", "Conclusion"] {
        apply(
            &mut project,
            Change::AddScene {
                name: name.into(),
                objective: "Original objective".into(),
                duration_seconds: 5,
            },
        );
    }
    let first = project.scenes[0].id;
    let second = project.scenes[1].id;
    let main = project.active_branch;
    apply(
        &mut project,
        Change::CreateBranch {
            name: "alternate".into(),
        },
    );
    let alternate = project.branches.last().unwrap().id;
    apply(
        &mut project,
        Change::CheckoutBranch {
            branch_id: alternate,
        },
    );
    apply(
        &mut project,
        Change::SetSceneDuration {
            scene_id: first,
            duration: motionwright_domain::RationalTime { num: 6, den: 1 },
        },
    );
    let proposed = project.scenes.clone();
    apply(&mut project, Change::CheckoutBranch { branch_id: main });
    let merge = Change::MergeBranch {
        source_branch_id: alternate,
    };

    for resource in [
        format!("scene:{first}"),
        format!("scene:{second}"),
        format!("project:{}", project.id),
    ] {
        let mut locked = project.clone();
        apply(
            &mut locked,
            Change::SetLock {
                resource: resource.clone(),
                kind: LockKind::Timing,
                note: "Approved timing".into(),
            },
        );
        let before = serde_json::to_value(&locked).unwrap();

        let error = locked.apply_change(&merge).unwrap_err();

        assert_eq!(error, DomainError::Locked(format!("{resource} (Timing)")));
        assert_eq!(serde_json::to_value(&locked).unwrap(), before);
    }
    apply(&mut project, merge);
    assert_eq!(project.scenes, proposed);
}

fn canvas_title() -> CanvasNode {
    serde_json::from_value(serde_json::json!({
        "id": "01800000-0000-7000-8000-000000000001",
        "name": "Title", "kind": "text", "x": 0, "y": 0, "width": 200, "height": 75,
        "rotation_deg": 0, "opacity": 1, "text": "Original title"
    }))
    .unwrap()
}

#[test]
fn branch_merge_keeps_locked_canvas_geometry_and_allows_text_edits() {
    let mut project = Project::new("Protected canvas").unwrap();
    apply(
        &mut project,
        Change::AddScene {
            name: "Opening".into(),
            objective: "Original objective".into(),
            duration_seconds: 5,
        },
    );
    let scene_id = project.scenes[0].id;
    let main = project.active_branch;
    let node = canvas_title();
    let node_id = node.id;
    apply(
        &mut project,
        Change::AddCanvasNode {
            scene_id,
            node: node.clone(),
        },
    );
    apply(
        &mut project,
        Change::CreateBranch {
            name: "alternate".into(),
        },
    );
    let alternate = project.branches.last().unwrap().id;
    apply(
        &mut project,
        Change::CheckoutBranch {
            branch_id: alternate,
        },
    );
    let pose = motionwright_domain::CanvasTransform {
        x: node.x,
        y: node.y,
        width: node.width,
        height: node.height,
        rotation_deg: node.rotation_deg,
        opacity: node.opacity,
    };
    apply(
        &mut project,
        Change::TransformCanvasNode {
            scene_id,
            node_id,
            transform: motionwright_domain::CanvasTransform {
                x: 40.0,
                width: 210.0,
                ..pose
            },
        },
    );
    apply(&mut project, Change::CheckoutBranch { branch_id: main });
    let resource = format!("scene:{scene_id}");
    apply(
        &mut project,
        Change::SetLock {
            resource: resource.clone(),
            kind: LockKind::Position,
            note: "Approved geometry".into(),
        },
    );
    let before = serde_json::to_value(&project).unwrap();
    let merge = Change::MergeBranch {
        source_branch_id: alternate,
    };

    assert_eq!(
        project.apply_change(&merge).unwrap_err(),
        DomainError::Locked(format!("{resource} (Position)"))
    );
    assert_eq!(serde_json::to_value(&project).unwrap(), before);

    apply(
        &mut project,
        Change::CheckoutBranch {
            branch_id: alternate,
        },
    );
    apply(
        &mut project,
        Change::TransformCanvasNode {
            scene_id,
            node_id,
            transform: pose,
        },
    );
    let text = Some("Revised title".to_owned());
    apply(
        &mut project,
        Change::UpdateCanvasText {
            scene_id,
            node_id,
            text: text.clone(),
        },
    );
    apply(&mut project, Change::CheckoutBranch { branch_id: main });
    apply(&mut project, merge);
    assert_eq!(
        project.scenes[0].nodes,
        vec![motionwright_domain::CanvasNode { text, ..node }]
    );
    assert_eq!(project.locks.len(), 1);
    assert_eq!(project.locks[0].kind, LockKind::Position);
}

#[test]
fn branch_merge_preserves_canvas_tracks_under_target_timing_lock() {
    use motionwright_domain::{
        CanvasKeyframe, CanvasTransform, MotionInterpolation, MotionProperty, RationalTime,
    };
    let mut original = Project::new("Keep the selected animation timing").unwrap();
    apply(
        &mut original,
        Change::AddScene {
            name: "Scene".into(),
            objective: "Compare edits from the alternate".into(),
            duration_seconds: 5,
        },
    );
    let scene_id = original.scenes[0].id;
    let main = original.active_branch;
    let key = CanvasKeyframe {
        at: RationalTime::new(1, 1).unwrap(),
        property: MotionProperty::Opacity,
        value: 0.75,
        interpolation: MotionInterpolation::Hold,
    };
    let node = CanvasNode {
        keyframes: vec![key.clone()],
        ..canvas_title()
    };
    let node_id = node.id;
    apply(
        &mut original,
        Change::AddCanvasNode {
            scene_id,
            node: node.clone(),
        },
    );
    let x = node.x + 20.0;
    for (change, expected_x) in [
        (
            Change::SetCanvasKeyframe {
                scene_id,
                node_id,
                keyframe: CanvasKeyframe {
                    value: 0.6,
                    ..key.clone()
                },
            },
            None,
        ),
        (
            Change::AddCanvasNode {
                scene_id,
                node: CanvasNode {
                    id: Uuid::now_v7(),
                    ..node.clone()
                },
            },
            None,
        ),
        (Change::RemoveCanvasNode { scene_id, node_id }, None),
        (
            Change::TransformCanvasNode {
                scene_id,
                node_id,
                transform: CanvasTransform {
                    x,
                    y: node.y,
                    width: node.width,
                    height: node.height,
                    rotation_deg: node.rotation_deg,
                    opacity: node.opacity,
                },
            },
            Some(x),
        ),
    ] {
        let mut project = original.clone();
        apply(
            &mut project,
            Change::CreateBranch {
                name: "Alternate timing".into(),
            },
        );
        let alternate = project.branches.last().unwrap().id;
        apply(
            &mut project,
            Change::CheckoutBranch {
                branch_id: alternate,
            },
        );
        apply(&mut project, change);
        apply(&mut project, Change::CheckoutBranch { branch_id: main });
        let resource = format!("scene:{scene_id}");
        apply(
            &mut project,
            Change::SetLock {
                resource: resource.clone(),
                kind: LockKind::Timing,
                note: "Retain the source animation clock".into(),
            },
        );
        let before = project.clone();
        let merge = Change::MergeBranch {
            source_branch_id: alternate,
        };
        if let Some(expected_x) = expected_x {
            apply(&mut project, merge);
            assert_eq!(project.scenes[0].nodes[0].x, expected_x);
            assert_eq!(project.scenes[0].nodes[0].keyframes, node.keyframes);
            assert_eq!(project.locks, before.locks);
        } else {
            assert_eq!(
                project.apply_change(&merge).unwrap_err(),
                DomainError::Locked(format!("{resource} (Timing)"))
            );
            assert_eq!(project, before);
        }
    }
}

#[test]
fn branch_merge_requires_renderer_review_for_native_source_added_after_fork() {
    let mut project = Project::new("Review the alternate renderer").unwrap();
    apply(
        &mut project,
        Change::AddScene {
            name: "Opening".into(),
            objective: "Original objective".into(),
            duration_seconds: 5,
        },
    );
    let scene_id = project.scenes[0].id;
    let main = project.active_branch;
    apply(
        &mut project,
        Change::CreateBranch {
            name: "alternate".into(),
        },
    );
    let alternate = project.branches.last().unwrap().id;
    apply(
        &mut project,
        Change::CheckoutBranch {
            branch_id: alternate,
        },
    );
    apply(
        &mut project,
        Change::SetSceneRenderer {
            scene_id,
            renderer: RendererKind::ManimCommunity,
        },
    );
    apply(&mut project, Change::CheckoutBranch { branch_id: main });
    let merge = Change::MergeBranch {
        source_branch_id: alternate,
    };
    let mut empty = project.clone();
    apply(&mut empty, merge.clone());
    assert_eq!(empty.scenes[0].renderer, RendererKind::ManimCommunity);

    let mut locked = project.clone();
    let resource = format!("scene:{scene_id}");
    apply(
        &mut locked,
        Change::SetLock {
            resource: resource.clone(),
            kind: LockKind::Renderer,
            note: "Approved renderer".into(),
        },
    );
    assert_eq!(
        locked.apply_change(&merge).unwrap_err(),
        DomainError::Locked(format!("{resource} (Renderer)"))
    );

    let source_asset_id = Uuid::now_v7();
    let source_sha256 = "a0".repeat(32);
    apply(
        &mut project,
        Change::AddAsset {
            asset: Asset {
                id: source_asset_id,
                name: "authored.glb".into(),
                media_type: "model/gltf-binary".into(),
                content_sha256: Some(source_sha256.clone()),
                source_revision: None,
            },
        },
    );
    let capsule = NativeCapsule {
        id: Uuid::now_v7(),
        scene_id,
        source_asset_id,
        source_sha256,
        label: "Retained authored object".into(),
        native_editor_hint: "Use the original source editor".into(),
        editable_parameters: Vec::new(),
        property_fidelity: Vec::new(),
        fidelity: FidelityReport {
            renderer: "blender".into(),
            renderer_version: "unverified".into(),
            structural: Fidelity::Native,
            visual: Fidelity::Unavailable,
            temporal: Fidelity::Unavailable,
            editable: Fidelity::Unavailable,
            losses: vec!["Source has parameters unavailable in Studio".into()],
            evidence_sha256: None,
        },
    };
    apply(
        &mut project,
        Change::UpsertNativeCapsule {
            capsule: capsule.clone(),
        },
    );
    let before = serde_json::to_value(&project).unwrap();
    let error = project.apply_change(&merge).unwrap_err();
    assert!(
        error
            .to_string()
            .contains("review the scene renderer fidelity")
    );
    assert_eq!(serde_json::to_value(&project).unwrap(), before);

    let expected = project.stamp();
    apply(
        &mut project,
        Change::SetReviewedSceneRenderer {
            expected,
            scene_id,
            renderer: RendererKind::ManimCommunity,
            previous_renderer: RendererKind::MotionCanvas,
        },
    );
    apply(&mut project, merge);
    assert_eq!(project.scenes[0].renderer, RendererKind::ManimCommunity);
    assert_eq!(project.production_design.capsules, vec![capsule]);
}

#[test]
fn removing_a_locked_canvas_node_requires_unlocking_the_target() {
    use motionwright_domain::NodeProperty;

    let mut project = Project::new("Protected title").unwrap();
    apply(
        &mut project,
        Change::AddScene {
            name: "Opening".into(),
            objective: "Keep the approved title".into(),
            duration_seconds: 5,
        },
    );
    let scene_id = project.scenes[0].id;
    let node = canvas_title();
    let node_id = node.id;
    let target = project.active_branch;
    apply(&mut project, Change::AddCanvasNode { scene_id, node });
    let lock = |locked| Change::SetNodePropertyLock {
        scene_id,
        node_id,
        property: NodeProperty::Text,
        locked,
    };
    apply(&mut project, lock(true));
    let remove = Change::RemoveCanvasNode { scene_id, node_id };
    let before = project.clone();
    let direct = project.apply_change(&remove);
    assert!(
        matches!(direct, Err(DomainError::Locked(message)) if message.contains(&node_id.to_string()))
    );
    assert_eq!(project, before);

    apply(
        &mut project,
        Change::CreateBranch {
            name: "Cut without title".into(),
        },
    );
    let source_branch_id = project.branches.last().unwrap().id;
    apply(
        &mut project,
        Change::CheckoutBranch {
            branch_id: source_branch_id,
        },
    );
    apply(&mut project, lock(false));
    apply(&mut project, remove.clone());
    assert!(project.scenes[0].nodes.is_empty());
    apply(&mut project, Change::CheckoutBranch { branch_id: target });
    let before = project.clone();
    let result = project.apply_change(&Change::MergeBranch { source_branch_id });
    assert!(
        matches!(result, Err(DomainError::Locked(message)) if message.contains(&node_id.to_string()))
    );
    assert_eq!(project, before);
    apply(&mut project, lock(false));
    apply(&mut project, remove);
    assert!(project.scenes[0].nodes.is_empty());
}

#[test]
fn merge_cannot_unlock_or_replace_a_protected_node_property() {
    use motionwright_domain::{
        CanvasKeyframe, MotionInterpolation, MotionProperty, NodeProperty, RationalTime,
    };

    let mut project = Project::new("Protected object motion").unwrap();
    apply(
        &mut project,
        Change::AddScene {
            name: "Opening".into(),
            objective: "Preserve authorised placement".into(),
            duration_seconds: 5,
        },
    );
    let scene_id = project.scenes[0].id;
    let node = canvas_title();
    let node_id = node.id;
    let target = project.active_branch;
    apply(&mut project, Change::AddCanvasNode { scene_id, node });
    let lock = |locked| Change::SetNodePropertyLock {
        scene_id,
        node_id,
        property: NodeProperty::Position,
        locked,
    };
    apply(&mut project, lock(true));

    for field in ["unlock only", "animated position", "text"] {
        let mut candidate = project.clone();
        apply(
            &mut candidate,
            Change::CreateBranch {
                name: "Alternate".into(),
            },
        );
        let branch = candidate.branches.last().unwrap().id;
        apply(&mut candidate, Change::CheckoutBranch { branch_id: branch });
        if field != "text" {
            apply(&mut candidate, lock(false));
        }
        if field == "animated position" {
            apply(
                &mut candidate,
                Change::SetCanvasKeyframe {
                    scene_id,
                    node_id,
                    keyframe: CanvasKeyframe {
                        at: RationalTime::ZERO,
                        property: MotionProperty::X,
                        value: 12.0,
                        interpolation: MotionInterpolation::Linear,
                    },
                },
            );
            apply(&mut candidate, lock(true));
        }
        if field == "text" {
            apply(
                &mut candidate,
                Change::UpdateCanvasText {
                    scene_id,
                    node_id,
                    text: Some("Allowed text change".into()),
                },
            );
        }
        apply(&mut candidate, Change::CheckoutBranch { branch_id: target });
        let before = candidate.clone();
        let merge = Change::MergeBranch {
            source_branch_id: branch,
        };
        if field == "text" {
            apply(&mut candidate, merge);
            let node = &candidate.scenes[0].nodes[0];
            assert_eq!(node.text.as_deref(), Some("Allowed text change"));
            assert_eq!(
                node.property_locks,
                before.scenes[0].nodes[0].property_locks
            );
        } else {
            let result = candidate.apply_change(&merge);
            assert!(
                matches!(result, Err(DomainError::Locked(message)) if message.contains(&node_id.to_string()) && message.contains("Position"))
            );
            assert_eq!(candidate, before);
        }
    }
}

#[test]
fn branch_merge_respects_canvas_content_style_and_beat_timing_locks() {
    let mut project = Project::new("Protected editorial treatment").unwrap();
    apply(
        &mut project,
        Change::AddScene {
            name: "Opening".into(),
            objective: "Original objective".into(),
            duration_seconds: 5,
        },
    );
    let scene_id = project.scenes[0].id;
    let node = canvas_title();
    let node_id = node.id;
    let style = motionwright_domain::NodeStyle {
        font_size: Some(48.0),
        ..node.style.clone()
    };
    apply(&mut project, Change::AddCanvasNode { scene_id, node });
    let main = project.active_branch;

    for (kind, change) in [
        (
            LockKind::Content,
            Change::UpdateCanvasText {
                scene_id,
                node_id,
                text: Some("New title".into()),
            },
        ),
        (
            LockKind::Style,
            Change::UpdateCanvasStyle {
                scene_id,
                node_id,
                style,
            },
        ),
        (
            LockKind::Timing,
            Change::UpsertSceneBeat {
                scene_id,
                beat: Beat {
                    id: Uuid::now_v7(),
                    label: "A timed beat".into(),
                    objective: "Explain the title".into(),
                    start: motionwright_domain::RationalTime::ZERO,
                    duration: motionwright_domain::RationalTime { num: 2, den: 1 },
                },
            },
        ),
    ] {
        let mut target = project.clone();
        apply(
            &mut target,
            Change::CreateBranch {
                name: "alternate".into(),
            },
        );
        let alternate = target.branches.last().unwrap().id;
        apply(
            &mut target,
            Change::CheckoutBranch {
                branch_id: alternate,
            },
        );
        apply(&mut target, change);
        let proposed = target.scenes.clone();
        apply(&mut target, Change::CheckoutBranch { branch_id: main });
        let merge = Change::MergeBranch {
            source_branch_id: alternate,
        };
        let resource = format!("scene:{scene_id}");
        let mut locked = target.clone();
        apply(
            &mut locked,
            Change::SetLock {
                resource: resource.clone(),
                kind: kind.clone(),
                note: "Approved treatment".into(),
            },
        );
        let before = serde_json::to_value(&locked).unwrap();

        assert_eq!(
            locked.apply_change(&merge).unwrap_err(),
            DomainError::Locked(format!("{resource} ({kind:?})"))
        );
        assert_eq!(serde_json::to_value(&locked).unwrap(), before);

        apply(&mut target, merge);
        assert_eq!(target.scenes, proposed);
    }
}
