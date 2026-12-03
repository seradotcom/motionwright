//! Owner-triggered audition from the persisted delivery recipe. The same
//! native PCM source factory feeds AV mastering; neither route invents speech,
//! loudness certification or human approval.
use crate::{AppState, sanitized};
use motionwright_domain::{Project, RevisionStamp};
use motionwright_native::original_mix::{
    OriginalMixAuditionWindow, PreparedOriginalMix, prepare_saved_original_mix_for_audition,
    prepare_saved_original_mix_window, prepare_saved_original_mix_with_budget,
};
use motionwright_service::{OriginalMixDecodeBudget, StudioService};
use serde::{Deserialize, Deserializer};
use tauri::State;
use uuid::Uuid;

fn current(
    state: &AppState,
    project_id: Uuid,
    generation: Uuid,
    revision: u64,
) -> Result<Project, String> {
    let project = state.service.project(project_id).map_err(sanitized)?;
    if project.generation != generation || project.revision != revision {
        return Err("Original audio mix source project changed before/after decode.".into());
    }
    Ok(project)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NativeOriginalMixPreviewRequest {
    project_id: Uuid,
    generation: Uuid,
    revision: u64,
    deliverable_profile_id: Uuid,
    #[serde(deserialize_with = "required_optional_asset")]
    music_asset_id: Option<Uuid>,
    #[serde(deserialize_with = "required_optional_asset")]
    sfx_asset_id: Option<Uuid>,
    sfx_gain_db: f64,
    duck_attenuation_db: f64,
    duck_attack_samples: u32,
    duck_release_samples: u32,
    owner_attests_preview_rights: bool,
    #[serde(default, deserialize_with = "required_window_if_present")]
    output_window: Option<OriginalMixAuditionWindow>,
}

fn required_window_if_present<'de, D: Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<OriginalMixAuditionWindow>, D::Error> {
    OriginalMixAuditionWindow::deserialize(deserializer).map(Some)
}

fn required_optional_asset<'de, D: Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<Uuid>, D::Error> {
    Option::<Uuid>::deserialize(deserializer)
}

/// Select the conformed duration only after exact saved source binding
/// validation. No effect, no new timing or implicit audio trim.
pub(crate) fn delivery_voice_output_duration(
    project: &Project,
    profile: &motionwright_domain::DeliverableProfile,
    original: motionwright_domain::RationalTime,
) -> Result<motionwright_domain::RationalTime, String> {
    let Some(recipe) = project.production_design.delivery_recipes.get(&profile.id) else {
        return Ok(original);
    };
    if recipe.original_mix.is_none() && recipe.voice_only_cut_sha256.is_none() {
        return Ok(original);
    }
    let cut = motionwright_domain::resolve_original_voice_cut(
        project,
        profile,
        recipe.voice_cut_binding(),
    )
    .map_err(|error| error.to_string())?;
    match cut {
        Some(cut) => motionwright_domain::RationalTime::new(cut.output_frames as i64, 48_000)
            .map_err(|error| error.to_string()),
        None => Ok(original),
    }
}

/// Shared read-only preparation, before a render effect grant is consumed.
/// Existing public requests retain their shape; production intent is saved by
/// the existing SetDeliveryRecipe operation, never by an audition side effect.
pub(crate) async fn saved_mix_for_master(
    owner: crate::desktop_owner::DesktopOwner,
    service: &StudioService,
    project: &Project,
    profile_id: Uuid,
) -> Result<Option<PreparedOriginalMix>, String> {
    saved_mix_with_budget(
        owner,
        service,
        project,
        profile_id,
        OriginalMixDecodeBudget::FullCut180Seconds,
    )
    .await
}

pub(crate) async fn saved_voice_cut_for_master(
    owner: crate::desktop_owner::DesktopOwner,
    service: &StudioService,
    project: &Project,
    profile_id: Uuid,
) -> Result<Option<motionwright_native::mlt_av_audio::PreparedVoiceCut>, String> {
    if !project
        .production_design
        .delivery_recipes
        .get(&profile_id)
        .is_some_and(|recipe| recipe.voice_only_cut_sha256.is_some())
    {
        return Ok(None);
    }
    let service = service.clone();
    let project_id = project.id;
    let expected = project.stamp();
    crate::desktop_owner::spawn_blocking(owner, move || {
        motionwright_native::mlt_av_audio::prepare_saved_voice_cut(
            &service,
            project_id,
            &expected,
            profile_id,
            OriginalMixDecodeBudget::FullCut180Seconds,
        )
        .map(Some)
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "Voice-only cut preparation failed".to_string())?
}

// The existing audition and master share one source factory. Their budgets
// are explicit native policy; WebView cannot widen either through request data.
async fn saved_mix_with_budget(
    owner: crate::desktop_owner::DesktopOwner,
    service: &StudioService,
    project: &Project,
    profile_id: Uuid,
    budget: OriginalMixDecodeBudget,
) -> Result<Option<PreparedOriginalMix>, String> {
    let enabled = project
        .production_design
        .delivery_recipes
        .get(&profile_id)
        .and_then(|recipe| recipe.original_mix.as_ref())
        .is_some();
    if !enabled {
        let consumes_sfx = !project
            .validated_sfx_schedule_for_profile(profile_id)
            .map_err(|error| error.to_string())?
            .is_empty();
        if project.audio.mix.voice_gain_db != 0.0
            || project.audio.mix.target_lufs.is_some()
            || project.audio.mix.target_true_peak_dbfs.is_some()
            || consumes_sfx
        {
            return Err("Save a supported source mix before mastering authored gains/SFX; unmeasured loudness targets remain unsupported.".into());
        }
        return Ok(None);
    }
    let service = service.clone();
    let project_id = project.id;
    let expected = RevisionStamp::from(project);
    crate::desktop_owner::spawn_blocking(owner, move || {
        prepare_saved_original_mix_with_budget(&service, project_id, &expected, profile_id, budget)
            .map(Some)
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| {
        "Saved original mix preparation failed in its bounded native worker.".to_string()
    })?
}

/// Validate the closed audition request against the persisted recipe before
/// any PCM preparation. The command and its source tests share this boundary.
fn validate_saved_audition_request(
    project: &Project,
    request: &NativeOriginalMixPreviewRequest,
) -> Result<(), String> {
    if !request.owner_attests_preview_rights {
        return Err("Original music and SFX require explicit owner-provided preview-use rights attestation.".into());
    }
    let saved = project
        .production_design
        .delivery_recipes
        .get(&request.deliverable_profile_id)
        .and_then(|recipe| recipe.original_mix.as_ref())
        .ok_or("Save the original mix delivery recipe before auditioning.")?;
    if saved.music_asset_id != request.music_asset_id
        || saved.sfx_asset_id != request.sfx_asset_id
        || saved.sfx_gain_db != request.sfx_gain_db
        || saved.duck_attenuation_db != request.duck_attenuation_db
        || saved.duck_attack_samples != request.duck_attack_samples
        || saved.duck_release_samples != request.duck_release_samples
    {
        return Err(
            "Audition choices changed; save the delivery recipe before requesting these samples."
                .into(),
        );
    }
    Ok(())
}

#[tauri::command]
pub async fn native_original_mix_audition(
    mut owner: crate::desktop_owner::OwnerInvocation,
    state: State<'_, AppState>,
    request: NativeOriginalMixPreviewRequest,
) -> Result<tauri::ipc::Response, String> {
    let project = current(
        &state,
        request.project_id,
        request.generation,
        request.revision,
    )?;
    validate_saved_audition_request(&project, &request)?;
    if let Some(window) = request.output_window {
        state
            .development_audition_custody
            .require_whole_mix_for_custody()?;
        let service = state.service.clone();
        let audition_guard = state.semantic_sfx_audition.clone();
        let project_id = project.id;
        let expected = project.stamp();
        let profile = request.deliverable_profile_id;
        let pcm = crate::desktop_owner::spawn_blocking(owner.worker_owner(), move || {
            let _guard = audition_guard
                .lock()
                .map_err(|_| "The original mix audition worker is unavailable.".to_owned())?;
            prepare_saved_original_mix_window(&service, project_id, &expected, profile, window)
                .map_err(|error| error.to_string())
        })
        .await
        .map_err(|_| "The saved mix window could not be prepared.".to_owned())??;
        if pcm.len() as u64 != 44 + window.frame_count * 4 || pcm.len() > 3 * 1024 * 1024 {
            return Err("Unmastered local audition exceeded its source/authority budget.".into());
        }
        owner.begin_phase()?;
        current(
            &state,
            request.project_id,
            request.generation,
            request.revision,
        )?;
        return Ok(tauri::ipc::Response::new(pcm));
    }
    let original_custody = state.development_audition_custody.reserve(
        &state.service,
        &project,
        request.deliverable_profile_id,
        state.workspace_session,
    )?;
    let service = state.service.clone();
    let audition_cache = state.semantic_sfx_audition.clone();
    let project_id = project.id;
    let expected = project.stamp();
    let profile = request.deliverable_profile_id;
    let mix = crate::desktop_owner::spawn_blocking(owner.worker_owner(), move || {
        let mut cache = audition_cache
            .lock()
            .map_err(|_| "The original mix audition cache is unavailable.".to_owned())?;
        prepare_saved_original_mix_for_audition(
            &service, project_id, &expected, profile, &mut cache,
        )
        .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| {
        "Saved original mix preparation failed in its bounded native worker.".to_owned()
    })??;
    if mix.wav_bytes().len() > 3 * 1024 * 1024
        || mix.evidence().owner_release_approved
        || mix.evidence().independently_verified_lufs
        || mix.evidence().independently_verified_true_peak
    {
        return Err("Unmastered local audition exceeded its source/authority budget.".into());
    }
    owner.begin_phase()?;
    let current_project = current(
        &state,
        request.project_id,
        request.generation,
        request.revision,
    )?;
    if let Some(custody) = original_custody {
        custody.publish(
            &state.service,
            &current_project,
            &mix,
            state.workspace_session,
        )?;
    }
    Ok(tauri::ipc::Response::new(mix.wav_bytes().to_vec()))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use motionwright_domain::{
        AlignmentEvidence, Change, DeliveryRecipe, OriginalMixRecipe, RationalTime, SemanticSfxCue,
        SfxAnchor, SfxEvent, TranscriptSegment,
    };
    use motionwright_native::original_mix::prepare_saved_original_mix;
    use motionwright_service::VoiceImportMetadata;
    use std::fs;

    // Actual SQLite/CAS imports from the canonical native fixture; no forged
    // VoiceTrack or deserialized PreparedOriginalMix enters these controls.
    fn fixture_wav(sample: i16, seconds: u32) -> Vec<u8> {
        let frames = seconds.checked_mul(48_000).unwrap();
        let data_bytes = frames * 4;
        let mut out = Vec::new();
        out.extend_from_slice(b"RIFF");
        out.extend_from_slice(&(36 + data_bytes).to_le_bytes());
        out.extend_from_slice(b"WAVEfmt ");
        out.extend_from_slice(&16_u32.to_le_bytes());
        out.extend_from_slice(&1_u16.to_le_bytes());
        out.extend_from_slice(&2_u16.to_le_bytes());
        out.extend_from_slice(&48_000_u32.to_le_bytes());
        out.extend_from_slice(&192_000_u32.to_le_bytes());
        out.extend_from_slice(&4_u16.to_le_bytes());
        out.extend_from_slice(&16_u16.to_le_bytes());
        out.extend_from_slice(b"data");
        out.extend_from_slice(&data_bytes.to_le_bytes());
        for _ in 0..frames * 2 {
            out.extend_from_slice(&sample.to_le_bytes());
        }
        out
    }

    fn apply_fixture_change(
        service: &StudioService,
        project: &mut Project,
        key: &str,
        change: Change,
    ) {
        *project = service
            .apply(project.id, &RevisionStamp::from(&*project), key, &change)
            .unwrap()
            .project;
    }

    pub(crate) fn saved_mix_fixture() -> (tempfile::TempDir, StudioService, Project) {
        saved_mix_fixture_seconds(2)
    }

    fn saved_mix_fixture_seconds(seconds: u32) -> (tempfile::TempDir, StudioService, Project) {
        let root = tempfile::tempdir().unwrap();
        let service = StudioService::open(root.path().join("studio.sqlite3")).unwrap();
        let mut project = service
            .create_project("Synthetic persisted original mix")
            .unwrap();
        apply_fixture_change(
            &service,
            &mut project,
            "scene",
            Change::AddScene {
                name: "Synthetic audio transport".into(),
                objective: "Source closure".into(),
                duration_seconds: i64::from(seconds),
            },
        );
        let path = root.path().join("synthetic-voice.wav");
        fs::write(&path, fixture_wav(2_000, seconds)).unwrap();
        project = service
            .import_voice_file(
                project.id,
                &RevisionStamp::from(&project),
                "voice",
                &path,
                VoiceImportMetadata {
                    name: "synthetic-voice.wav".into(),
                    media_type: "audio/wav".into(),
                    label: "Synthetic PCM proxy; not speech".into(),
                },
            )
            .unwrap()
            .project;
        let voice_id = project.audio.voice_tracks[0].id;
        apply_fixture_change(
            &service,
            &mut project,
            "active",
            Change::SetActiveVoiceTrack { track_id: voice_id },
        );
        let mut source_ids = Vec::new();
        for (label, level) in [("music", 10_000_i16), ("sfx", 1_000_i16)] {
            let path = root.path().join(format!("{label}.wav"));
            fs::write(&path, fixture_wav(level, seconds)).unwrap();
            project = service
                .import_asset_file(
                    project.id,
                    &RevisionStamp::from(&project),
                    label,
                    &path,
                    format!("{label}.wav"),
                    "audio/wav".into(),
                )
                .unwrap()
                .project;
            source_ids.push(
                project
                    .assets
                    .iter()
                    .find(|asset| asset.name == format!("{label}.wav"))
                    .unwrap()
                    .id,
            );
        }
        let mut profile = project.deliverables[0].clone();
        profile.voice_track_id = Some(voice_id);
        profile.language = "en".into();
        let profile_id = profile.id;
        apply_fixture_change(
            &service,
            &mut project,
            "profile",
            Change::UpsertDeliverable { profile },
        );
        apply_fixture_change(
            &service,
            &mut project,
            "manual-window",
            Change::AddTranscriptSegment {
                segment: TranscriptSegment {
                    id: Uuid::new_v4(),
                    voice_track_id: voice_id,
                    start: RationalTime::new(1, 2).unwrap(),
                    end: RationalTime::new(1, 1).unwrap(),
                    text: "Synthetic authored interval; no recognized speech".into(),
                    emphasis: Vec::new(),
                    speaker: None,
                    alignment: AlignmentEvidence::Manual,
                },
            },
        );
        apply_fixture_change(
            &service,
            &mut project,
            "save-mix",
            Change::SetDeliveryRecipe {
                deliverable_profile_id: profile_id,
                recipe: Some(DeliveryRecipe {
                    original_mix: Some(OriginalMixRecipe {
                        music_asset_id: Some(source_ids[0]),
                        sfx_asset_id: Some(source_ids[1]),
                        sfx_gain_db: -8.0,
                        duck_attenuation_db: 14.0,
                        duck_attack_samples: 2_400,
                        duck_release_samples: 4_800,
                        silence_release: None,
                        voice_envelope: Default::default(),
                        music_source_start_sample: None,
                        voice_cut_sha256: None,
                        music_envelope: Default::default(),
                        sfx_envelope: Default::default(),
                    }),
                    ..Default::default()
                }),
            },
        );
        (root, service, project)
    }

    fn preview_request(project: &Project) -> NativeOriginalMixPreviewRequest {
        let profile_id = project.deliverables[0].id;
        let recipe = project.production_design.delivery_recipes[&profile_id]
            .original_mix
            .as_ref()
            .unwrap();
        NativeOriginalMixPreviewRequest {
            project_id: project.id,
            generation: project.generation,
            revision: project.revision,
            deliverable_profile_id: profile_id,
            music_asset_id: recipe.music_asset_id,
            sfx_asset_id: recipe.sfx_asset_id,
            sfx_gain_db: recipe.sfx_gain_db,
            duck_attenuation_db: recipe.duck_attenuation_db,
            duck_attack_samples: recipe.duck_attack_samples,
            duck_release_samples: recipe.duck_release_samples,
            owner_attests_preview_rights: true,
            output_window: None,
        }
    }

    #[test]
    fn shared_master_preparation_returns_exact_saved_factory_mix_without_mutation() {
        let (root, service, project) = saved_mix_fixture();
        let profile_id = project.deliverables[0].id;
        let prepared = tauri::async_runtime::block_on(saved_mix_for_master(
            crate::desktop_owner::source_test_owner(),
            &service,
            &project,
            profile_id,
        ))
        .unwrap()
        .expect("The persisted recipe must use the shared opaque factory.");
        let direct = prepare_saved_original_mix(
            &service,
            project.id,
            &RevisionStamp::from(&project),
            profile_id,
        )
        .unwrap();
        assert_eq!(prepared.wav_bytes(), direct.wav_bytes());
        assert_eq!(prepared.wav_sha256(), direct.wav_sha256());
        assert_eq!(prepared.audio_inputs_sha256(), direct.audio_inputs_sha256());
        assert_ne!(
            prepared.wav_sha256(),
            project.audio.voice_tracks[0].source_sha256
        );
        assert!(!prepared.evidence().owner_release_approved);
        assert!(!prepared.evidence().independently_verified_lufs);
        assert!(!prepared.evidence().independently_verified_true_peak);
        assert_eq!(service.project(project.id).unwrap(), project);
        drop(service);
        let reopened = StudioService::open(root.path().join("studio.sqlite3")).unwrap();
        assert_eq!(reopened.project(project.id).unwrap(), project);
    }

    #[test]
    fn master_full_cut_budget_does_not_widen_the_fifteen_second_audition() {
        let (_root, service, project) = saved_mix_fixture_seconds(16);
        let profile_id = project.deliverables[0].id;
        let master = tauri::async_runtime::block_on(saved_mix_for_master(
            crate::desktop_owner::source_test_owner(),
            &service,
            &project,
            profile_id,
        ))
        .unwrap()
        .unwrap();
        assert_eq!(master.plan().sample_frames, 16 * 48_000);
        let direct = prepare_saved_original_mix_with_budget(
            &service,
            project.id,
            &project.stamp(),
            profile_id,
            OriginalMixDecodeBudget::FullCut180Seconds,
        )
        .unwrap();
        assert_eq!(master.wav_bytes(), direct.wav_bytes());
        assert_eq!(master.wav_sha256(), direct.wav_sha256());
        assert!(
            tauri::async_runtime::block_on(saved_mix_with_budget(
                crate::desktop_owner::source_test_owner(),
                &service,
                &project,
                profile_id,
                OriginalMixDecodeBudget::Audition15Seconds,
            ))
            .is_err()
        );
        assert!(
            prepare_saved_original_mix(&service, project.id, &project.stamp(), profile_id).is_err()
        );
        assert_eq!(service.project(project.id).unwrap(), project);
    }

    #[test]
    fn no_saved_recipe_preserves_only_supported_voice_path() {
        let (root, service, mut project) = saved_mix_fixture();
        let profile_id = project.deliverables[0].id;
        apply_fixture_change(
            &service,
            &mut project,
            "remove-mix-for-voice-only",
            Change::SetDeliveryRecipe {
                deliverable_profile_id: profile_id,
                recipe: None,
            },
        );
        assert!(
            tauri::async_runtime::block_on(saved_mix_for_master(
                crate::desktop_owner::source_test_owner(),
                &service,
                &project,
                profile_id
            ))
            .unwrap()
            .is_none()
        );
        let neutral = project.audio.mix.clone();
        for index in 0..3 {
            let mut mix = neutral.clone();
            match index {
                0 => mix.voice_gain_db = -3.0,
                1 => mix.target_lufs = Some(-16.0),
                2 => mix.target_true_peak_dbfs = Some(-1.0),
                _ => unreachable!(),
            }
            apply_fixture_change(
                &service,
                &mut project,
                &format!("unsupported-voice-only-{index}"),
                Change::SetMixIntent { mix },
            );
            let error = tauri::async_runtime::block_on(saved_mix_for_master(
                crate::desktop_owner::source_test_owner(),
                &service,
                &project,
                profile_id,
            ))
            .err()
            .expect("An authored gain or target cannot silently become voice-only audio.");
            assert_eq!(
                error,
                "Save a supported source mix before mastering authored gains/SFX; unmeasured loudness targets remain unsupported."
            );
            assert_eq!(service.project(project.id).unwrap(), project);
        }
        apply_fixture_change(
            &service,
            &mut project,
            "restore-neutral-voice-only",
            Change::SetMixIntent { mix: neutral },
        );
        let asset = project
            .assets
            .iter()
            .find(|asset| asset.name == "sfx.wav")
            .unwrap();
        let cue = SemanticSfxCue {
            schema: motionwright_domain::SFX_CUE_SCHEMA.into(),
            id: Uuid::new_v4(),
            scene_id: project.scenes[0].id,
            event: SfxEvent::SceneReveal,
            anchor: SfxAnchor::SceneStart,
            offset_frames: 0,
            source_asset_id: asset.id,
            source_sha256: asset.content_sha256.clone().unwrap(),
            source_frames: 60,
            gain_milli_db: -8_000,
            attack_frames: 0,
            release_frames: 0,
            tail_policy: Default::default(),
            original_source_attestation: "Synthetic fixture; not a rights approval.".into(),
        };
        apply_fixture_change(
            &service,
            &mut project,
            "persist-unsupported-voice-only-cue",
            Change::UpsertSemanticSfx { cue },
        );
        let error = tauri::async_runtime::block_on(saved_mix_for_master(
            crate::desktop_owner::source_test_owner(),
            &service,
            &project,
            profile_id,
        ))
        .err()
        .expect("A saved cue must not disappear through the voice-only path.");
        assert_eq!(
            error,
            "Save a supported source mix before mastering authored gains/SFX; unmeasured loudness targets remain unsupported."
        );
        assert_eq!(service.project(project.id).unwrap(), project);
        // Only the profile's selected cues require the derived source bus.
        apply_fixture_change(
            &service,
            &mut project,
            "add-excluded-cue-cut",
            Change::AddScene {
                name: "Selected voice-only cut".into(),
                objective: "Excluded cues must not block an unrelated cut".into(),
                duration_seconds: 2,
            },
        );
        let mut profile = project.deliverables[0].clone();
        profile.included_scene_ids = vec![project.scenes[1].id];
        apply_fixture_change(
            &service,
            &mut project,
            "select-cut-without-cue",
            Change::UpsertDeliverable { profile },
        );
        assert!(
            tauri::async_runtime::block_on(saved_mix_for_master(
                crate::desktop_owner::source_test_owner(),
                &service,
                &project,
                profile_id
            ))
            .unwrap()
            .is_none()
        );
        assert_eq!(service.project(project.id).unwrap(), project);
        drop(service);
        let reopened = StudioService::open(root.path().join("studio.sqlite3")).unwrap();
        assert_eq!(reopened.project(project.id).unwrap(), project);
    }

    #[test]
    fn shared_master_preparation_rejects_real_stale_revision() {
        let (root, service, mut project) = saved_mix_fixture();
        let profile_id = project.deliverables[0].id;
        let captured = project.clone();
        let mut recipe = project.production_design.delivery_recipes[&profile_id].clone();
        recipe.original_mix.as_mut().unwrap().duck_attenuation_db = 6.0;
        apply_fixture_change(
            &service,
            &mut project,
            "actual-revision-after-capture",
            Change::SetDeliveryRecipe {
                deliverable_profile_id: profile_id,
                recipe: Some(recipe),
            },
        );
        assert!(project.revision > captured.revision);
        let error = tauri::async_runtime::block_on(saved_mix_for_master(
            crate::desktop_owner::source_test_owner(),
            &service,
            &captured,
            profile_id,
        ))
        .err()
        .expect("A captured stale Project cannot select newly persisted mix inputs.");
        assert_eq!(error, "Saved mix source revision or generation changed");
        assert_eq!(service.project(project.id).unwrap(), project);
        drop(service);
        let reopened = StudioService::open(root.path().join("studio.sqlite3")).unwrap();
        assert_eq!(reopened.project(project.id).unwrap(), project);
    }

    #[test]
    fn audition_keeps_the_closed_scalar_dto_with_required_nullable_sfx() {
        let raw = serde_json::json!({
            "project_id": Uuid::new_v4(),
            "generation": Uuid::new_v4(),
            "revision": 3,
            "deliverable_profile_id": Uuid::new_v4(),
            "music_asset_id": Uuid::new_v4(),
            "sfx_asset_id": null,
            "sfx_gain_db": -8.0,
            "duck_attenuation_db": 14.0,
            "duck_attack_samples": 2400,
            "duck_release_samples": 4800,
            "owner_attests_preview_rights": true
        });
        let parsed: NativeOriginalMixPreviewRequest = serde_json::from_value(raw.clone()).unwrap();
        assert!(parsed.sfx_asset_id.is_none());
        assert!(parsed.output_window.is_none());
        let mut range = raw.clone();
        range["output_window"] = serde_json::json!({"start_frame": 720_000, "frame_count": 777});
        let parsed: NativeOriginalMixPreviewRequest =
            serde_json::from_value(range.clone()).unwrap();
        assert_eq!(
            parsed.output_window,
            Some(OriginalMixAuditionWindow {
                start_frame: 720_000,
                frame_count: 777,
            })
        );
        range["output_window"]["whole_mix"] = serde_json::Value::Bool(true);
        assert!(serde_json::from_value::<NativeOriginalMixPreviewRequest>(range.clone()).is_err());
        range["output_window"] = serde_json::Value::Null;
        assert!(serde_json::from_value::<NativeOriginalMixPreviewRequest>(range).is_err());
        let mut no_music = raw.clone();
        no_music["music_asset_id"] = serde_json::Value::Null;
        let parsed: NativeOriginalMixPreviewRequest = serde_json::from_value(no_music).unwrap();
        assert!(parsed.music_asset_id.is_none());
        for field in ["music_asset_id", "sfx_asset_id"] {
            let mut omitted = raw.clone();
            omitted.as_object_mut().unwrap().remove(field);
            assert!(serde_json::from_value::<NativeOriginalMixPreviewRequest>(omitted).is_err());
        }
        let mut with_frontend_envelope = raw;
        with_frontend_envelope["sfx_envelope"] = serde_json::json!({
            "muted": true, "fade_in_samples": 0, "fade_out_samples": 0
        });
        assert!(
            serde_json::from_value::<NativeOriginalMixPreviewRequest>(with_frontend_envelope)
                .is_err()
        );
    }

    #[test]
    fn saved_semantic_only_sfx_uses_the_same_nullable_audition_request() {
        let (root, service, mut project) = saved_mix_fixture();
        let profile_id = project.deliverables[0].id;
        let cue_path = root.path().join("audition-source-cue.wav");
        fs::write(&cue_path, fixture_wav(3_000, 1)).unwrap();
        project = service
            .import_asset_file(
                project.id,
                &project.stamp(),
                "audition-short-source",
                &cue_path,
                "audition-source-cue.wav".into(),
                "audio/wav".into(),
            )
            .unwrap()
            .project;
        let asset = project
            .assets
            .iter()
            .find(|asset| asset.name == "audition-source-cue.wav")
            .unwrap();
        let cue = SemanticSfxCue {
            schema: motionwright_domain::SFX_CUE_SCHEMA.into(),
            id: Uuid::new_v4(),
            scene_id: project.scenes[0].id,
            event: SfxEvent::SceneReveal,
            anchor: SfxAnchor::SceneStart,
            offset_frames: 5,
            source_asset_id: asset.id,
            source_sha256: asset.content_sha256.clone().unwrap(),
            source_frames: 30,
            gain_milli_db: -8_000,
            attack_frames: 0,
            release_frames: 0,
            tail_policy: Default::default(),
            original_source_attestation: "Synthetic fixture; not a rights approval.".into(),
        };
        apply_fixture_change(
            &service,
            &mut project,
            "nullable-audition-cue",
            Change::UpsertSemanticSfx { cue },
        );
        let mut recipe = project.production_design.delivery_recipes[&profile_id].clone();
        recipe.original_mix.as_mut().unwrap().sfx_asset_id = None;
        apply_fixture_change(
            &service,
            &mut project,
            "nullable-audition-recipe",
            Change::SetDeliveryRecipe {
                deliverable_profile_id: profile_id,
                recipe: Some(recipe),
            },
        );
        let request = preview_request(&project);
        assert!(request.sfx_asset_id.is_none());
        validate_saved_audition_request(&project, &request).unwrap();
        let prepared = tauri::async_runtime::block_on(saved_mix_with_budget(
            crate::desktop_owner::source_test_owner(),
            &service,
            &project,
            profile_id,
            OriginalMixDecodeBudget::Audition15Seconds,
        ))
        .unwrap()
        .unwrap();
        assert!(prepared.plan().original_sfx.semantic_bus().is_some());
        assert!(prepared.plan().original_sfx.imported_asset_id().is_none());
        let mut cache = motionwright_native::sfx_mix::SemanticSfxAuditionCache::default();
        let cold = prepare_saved_original_mix_for_audition(
            &service,
            project.id,
            &project.stamp(),
            profile_id,
            &mut cache,
        )
        .unwrap();
        assert_eq!(prepared.wav_bytes(), cold.wav_bytes());
        assert_eq!(cache.last_work().unwrap().synthesized_sample_frames, 96_000);
        let mut edited_cue = project.audio.sfx_cues[0].clone();
        edited_cue.gain_milli_db = -14_000;
        apply_fixture_change(
            &service,
            &mut project,
            "audition-cached-cue-gain",
            Change::UpsertSemanticSfx { cue: edited_cue },
        );
        let reopened = StudioService::open(root.path().join("studio.sqlite3")).unwrap();
        let stamped = project.stamp();
        let incremental_started = std::time::Instant::now();
        let changed = prepare_saved_original_mix_for_audition(
            &reopened, project.id, &stamped, profile_id, &mut cache,
        )
        .unwrap();
        let incremental_micros = u64::try_from(incremental_started.elapsed().as_micros()).unwrap();
        let mut empty_cache = motionwright_native::sfx_mix::SemanticSfxAuditionCache::default();
        let complete_started = std::time::Instant::now();
        let full = prepare_saved_original_mix_for_audition(
            &reopened,
            project.id,
            &stamped,
            profile_id,
            &mut empty_cache,
        )
        .unwrap();
        let complete_micros = u64::try_from(complete_started.elapsed().as_micros()).unwrap();
        let incremental_work = cache.last_work().unwrap();
        let complete_work = empty_cache.last_work().unwrap();
        assert_eq!(incremental_work.synthesized_sample_frames, 48_000);
        assert_eq!(incremental_work.reused_sample_frames, 48_000);
        assert_eq!(complete_work.synthesized_sample_frames, 96_000);
        assert_eq!(complete_work.reused_sample_frames, 0);
        for work in [incremental_work, complete_work] {
            assert_eq!(work.cas_source_bytes_read, Some(192_044));
            assert_eq!(work.source_bytes_verified, 192_044);
            assert_eq!(work.pcm_bytes_encoded, work.synthesized_sample_frames * 4);
            assert_eq!(work.complete_wav_bytes_hashed, 384_044);
            assert!(work.cas_read_and_verify_micros.is_some());
        }
        assert_eq!(reopened.project(project.id).unwrap(), project);
        assert_eq!(changed.wav_bytes(), full.wav_bytes());
        assert_eq!(changed.wav_sha256(), full.wav_sha256());
        assert_ne!(changed.wav_sha256(), cold.wav_sha256());

        let observed = |work: &motionwright_native::sfx_mix::SemanticSfxMixWork,
                        preparation_micros: u64| {
            serde_json::json!({
                "semantic_sfx_synthesized_sample_frames": work.synthesized_sample_frames,
                "semantic_sfx_reused_sample_frames": work.reused_sample_frames,
                "semantic_sfx_cas_bytes_read": work.cas_source_bytes_read,
                "semantic_sfx_cas_read_and_verify_micros": work.cas_read_and_verify_micros,
                "semantic_sfx_mixer_source_bytes_verified": work.source_bytes_verified,
                "semantic_sfx_mixer_validation_micros": work.validation_micros,
                "semantic_sfx_pcm_bytes_encoded": work.pcm_bytes_encoded,
                "semantic_sfx_synthesis_and_encoding_micros": work.synthesis_and_encoding_micros,
                "semantic_sfx_complete_wav_pack_micros": work.complete_wav_pack_micros,
                "semantic_sfx_complete_wav_bytes_hashed": work.complete_wav_bytes_hashed,
                "semantic_sfx_complete_wav_hash_micros": work.complete_wav_hash_micros,
                "audition_source_preparation_micros": preparation_micros,
            })
        };
        println!(
            "Audition work {}",
            serde_json::json!({
                "fixture": "two_second_semantic_sfx_audition_gain_edit",
                "observation": "one_pair_on_reopened_sqlite",
                "sample_rate_hz": 48_000,
                "channels": 2,
                "complete": observed(complete_work, complete_micros),
                "incremental": observed(incremental_work, incremental_micros),
            })
        );
        assert_eq!(service.project(project.id).unwrap(), project);
    }

    #[test]
    fn audition_request_must_equal_current_saved_recipe_before_mixing() {
        let (root, service, mut project) = saved_mix_fixture();
        let request = preview_request(&project);
        assert!(validate_saved_audition_request(&project, &request).is_ok());
        for field in 0..7 {
            let mut changed = preview_request(&project);
            match field {
                0 => changed.music_asset_id = Some(project.audio.voice_tracks[0].asset_id),
                1 => changed.sfx_asset_id = Some(project.audio.voice_tracks[0].asset_id),
                2 => changed.sfx_gain_db += 1.0,
                3 => changed.duck_attenuation_db += 1.0,
                4 => changed.duck_attack_samples += 1,
                5 => changed.duck_release_samples += 1,
                6 => changed.music_asset_id = None,
                _ => unreachable!(),
            }
            assert_eq!(
                validate_saved_audition_request(&project, &changed).unwrap_err(),
                "Audition choices changed; save the delivery recipe before requesting these samples."
            );
        }
        let mut no_rights = preview_request(&project);
        no_rights.owner_attests_preview_rights = false;
        assert_eq!(
            validate_saved_audition_request(&project, &no_rights).unwrap_err(),
            "Original music and SFX require explicit owner-provided preview-use rights attestation."
        );
        let mut missing_profile = preview_request(&project);
        missing_profile.deliverable_profile_id = Uuid::new_v4();
        assert_eq!(
            validate_saved_audition_request(&project, &missing_profile).unwrap_err(),
            "Save the original mix delivery recipe before auditioning."
        );
        assert_eq!(service.project(project.id).unwrap(), project);
        let profile_id = project.deliverables[0].id;
        let mut disabled_request = preview_request(&project);
        apply_fixture_change(
            &service,
            &mut project,
            "disable-recipe-before-audition",
            Change::SetDeliveryRecipe {
                deliverable_profile_id: profile_id,
                recipe: None,
            },
        );
        disabled_request.revision = project.revision;
        assert_eq!(
            validate_saved_audition_request(&project, &disabled_request).unwrap_err(),
            "Save the original mix delivery recipe before auditioning."
        );
        drop(service);
        let reopened = StudioService::open(root.path().join("studio.sqlite3")).unwrap();
        assert_eq!(reopened.project(project.id).unwrap(), project);
    }
}
