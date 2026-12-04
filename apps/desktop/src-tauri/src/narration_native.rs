//! Original measured narration snapshots and conservative impact review.
//! Existing StudioService is sole source; no ASR, renderer or approval is run.
use crate::{AppState, sanitized};
use motionwright_domain::{
    NarrationSourceSnapshot, Project, RevisionStamp, assess_narration_timeline_dependents,
    measured_narration_content, narration_source_snapshot, propose_narration_replacement,
};
use motionwright_service::StudioService;
use serde::Deserialize;
use serde_json::{Value, json};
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
        return Err(
            "Original narration source changed; inspect the current project revision again".into(),
        );
    }
    Ok(project)
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NarrationSourceScope {
    project_id: Uuid,
    generation: Uuid,
    revision: u64,
    #[serde(default, deserialize_with = "present_narration_revision")]
    source_revision: Option<u64>,
}

fn present_narration_revision<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<u64>, D::Error> {
    u64::deserialize(deserializer).map(Some)
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VoiceAuditionScope {
    project_id: Uuid,
    generation: Uuid,
    revision: u64,
    track_id: Uuid,
    source_sha256: String,
    owner_attests_preview_rights: bool,
    #[serde(default, deserialize_with = "present_voice_cut_profile")]
    deliverable_profile_id: Option<Uuid>,
    #[serde(default, deserialize_with = "present_original_voice_window")]
    source_window: Option<motionwright_native::mlt_av_audio::OriginalVoiceWindow>,
    #[serde(default, deserialize_with = "present_voice_cut_output_window")]
    output_window: Option<motionwright_native::original_mix::OriginalMixAuditionWindow>,
}

fn present_voice_cut_output_window<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<motionwright_native::original_mix::OriginalMixAuditionWindow>, D::Error> {
    motionwright_native::original_mix::OriginalMixAuditionWindow::deserialize(deserializer)
        .map(Some)
}

fn present_original_voice_window<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<motionwright_native::mlt_av_audio::OriginalVoiceWindow>, D::Error> {
    motionwright_native::mlt_av_audio::OriginalVoiceWindow::deserialize(deserializer).map(Some)
}

fn present_voice_cut_profile<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<Uuid>, D::Error> {
    Uuid::deserialize(deserializer).map(Some)
}

#[tauri::command]
pub async fn read_original_voice_audition(
    mut owner: crate::desktop_owner::OwnerInvocation,
    state: State<'_, AppState>,
    request: VoiceAuditionScope,
) -> Result<tauri::ipc::Response, String> {
    if !request.owner_attests_preview_rights {
        return Err("Confirm permission to listen to this exact original take locally.".into());
    }
    let project = current(
        &state,
        request.project_id,
        request.generation,
        request.revision,
    )?;
    let expected = project.stamp();
    let service = state.service.clone();
    let project_id = request.project_id;
    let track_id = request.track_id;
    let source_sha256 = request.source_sha256;
    let profile_id = request.deliverable_profile_id;
    let window = request.source_window;
    let output_window = request.output_window;
    if profile_id.is_some() && window.is_some() {
        return Err("Choose a saved delivery cut or an original voice window.".into());
    }
    if profile_id.is_none() && output_window.is_some() {
        return Err("A voice cut output window requires its saved delivery profile.".into());
    }
    let bytes = crate::desktop_owner::spawn_blocking(owner.worker_owner(), move || {
        if let Some(window) = window {
            return motionwright_native::mlt_av_audio::read_measured_voice_window(
                &service,
                project_id,
                &expected,
                track_id,
                &source_sha256,
                &window,
            )
            .map_err(|error| error.to_string());
        }
        if let Some(profile_id) = profile_id {
            if let Some(output_window) = output_window {
                return motionwright_native::mlt_av_audio::read_saved_voice_cut_window(
                    &service,
                    project_id,
                    &expected,
                    profile_id,
                    track_id,
                    &source_sha256,
                    output_window,
                )
                .map_err(|error| error.to_string());
            }
            let cut = motionwright_native::mlt_av_audio::prepare_saved_voice_cut(
                &service,
                project_id,
                &expected,
                profile_id,
                motionwright_service::OriginalMixDecodeBudget::Audition15Seconds,
            )
            .map_err(|e| e.to_string())?;
            if cut.track_id() != track_id || cut.source_sha256() != source_sha256 {
                return Err(
                    "Voice-only audition source differs from the explicitly selected take".into(),
                );
            }
            return Ok(cut.wav_bytes().to_vec());
        }
        motionwright_native::mlt_av_audio::read_measured_voice_audition(
            &service,
            project_id,
            &expected,
            track_id,
            &source_sha256,
        )
        .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| "Original voice listening read failed.".to_string())??;
    owner.begin_phase()?;
    current(&state, project_id, request.generation, request.revision)?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NarrationCompareScope {
    project_id: Uuid,
    generation: Uuid,
    revision: u64,
    original: NarrationSourceSnapshot,
    expected_original_sha256: String,
}
fn historical_narration_source(
    service: &StudioService,
    project_id: Uuid,
    head: &RevisionStamp,
    source_revision: u64,
) -> Result<NarrationSourceSnapshot, String> {
    let original = service
        .store()
        .lock()
        .historical_project(project_id, head, source_revision)
        .map_err(sanitized)?
        .ok_or("No verified saved original for that narration revision.")?;
    narration_source_snapshot(&original).map_err(|error| error.to_string())
}

fn verify_narration_baseline(
    service: &StudioService,
    head: &Project,
    requested: &NarrationSourceSnapshot,
    expected_sha256: &str,
) -> Result<NarrationSourceSnapshot, String> {
    if requested.project_id != head.id
        || requested.generation != head.generation
        || requested.revision >= head.revision
        || requested.exact_content_sha256 != expected_sha256
    {
        return Err("Narration baseline no longer matches the selected project.".into());
    }
    let original =
        historical_narration_source(service, head.id, &head.stamp(), requested.revision)?;
    if original != *requested {
        return Err("Narration baseline differs from the verified saved original.".into());
    }
    Ok(original)
}

#[tauri::command]
pub async fn native_narration_take_snapshot(
    mut owner: crate::desktop_owner::OwnerInvocation,
    state: State<'_, AppState>,
    request: NarrationSourceScope,
) -> Result<Value, String> {
    let p = current(
        &state,
        request.project_id,
        request.generation,
        request.revision,
    )?;
    let (source, recordable) = if let Some(source_revision) = request.source_revision {
        let service = state.service.clone();
        let project_id = p.id;
        let head = p.stamp();
        let original = crate::desktop_owner::spawn_blocking(owner.worker_owner(), move || {
            historical_narration_source(&service, project_id, &head, source_revision)
        })
        .await
        .map_err(|_| "Historical narration read failed".to_string())??;
        (original, None)
    } else {
        let original = narration_source_snapshot(&p).map_err(|error| error.to_string())?;
        let recordable = measured_narration_content(&p.audio, &p.assets)
            .ok()
            .map(|(_, _, _, sha)| sha);
        (original, recordable)
    };
    // The read-only receipt never declares a legal signature or verified ASR.
    let result = json!({
        "schema":"motionwright.narration-source-preview/1",
        "source":source,"project_revision":p.revision,
        "recordable_content_sha256":recordable,
        "recordable_source_verified":recordable.is_some(),
        "recorded_take":p.production_design.narration_take_lock,
        "read_only":true,"lock_authenticated":false,
        "media_decoded":false,"creative_approval":"REQUIRES_HUMAN_REVIEW"
    });
    owner.begin_phase()?;
    current(
        &state,
        request.project_id,
        request.generation,
        request.revision,
    )?;
    Ok(result)
}
#[tauri::command]
pub async fn native_narration_replacement_impact(
    mut owner: crate::desktop_owner::OwnerInvocation,
    state: State<'_, AppState>,
    request: NarrationCompareScope,
) -> Result<Value, String> {
    let project = current(
        &state,
        request.project_id,
        request.generation,
        request.revision,
    )?;
    let service = state.service.clone();
    let requested = request.original;
    let expected_sha = request.expected_original_sha256;
    let (impact, timeline) =
        crate::desktop_owner::spawn_blocking(owner.worker_owner(), move || {
            let original =
                verify_narration_baseline(&service, &project, &requested, &expected_sha)?;
            let impact = propose_narration_replacement(&original, &expected_sha, &project)
                .map_err(|e| e.to_string())?;
            let timeline = assess_narration_timeline_dependents(&original, &expected_sha, &project)
                .map_err(|e| e.to_string())?;
            Ok::<_, String>((impact, timeline))
        })
        .await
        .map_err(|_| "Narration impact calculation failed".to_string())??;
    owner.begin_phase()?;
    current(
        &state,
        request.project_id,
        request.generation,
        request.revision,
    )?;
    Ok(json!({
        "schema":"motionwright.narration-impact-preview/1",
        "impact":impact,"timeline_review":timeline,
        "applied":false,"source_locked":false,
        "owner_approval":"REQUIRED","media_or_captions_rendered":false
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use motionwright_domain::{AlignmentEvidence, Change, RationalTime, TranscriptSegment};
    use motionwright_service::VoiceImportMetadata;

    #[test]
    fn compares_only_the_saved_narration_original_after_sqlite_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let database = dir.path().join("studio.sqlite3");
        let voice = dir.path().join("synthetic.wav");
        let pcm_bytes = 48_000 * 2 * 2;
        let mut wav = Vec::with_capacity(44 + pcm_bytes as usize);
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&(36_u32 + pcm_bytes).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16_u32.to_le_bytes());
        wav.extend_from_slice(&1_u16.to_le_bytes());
        wav.extend_from_slice(&1_u16.to_le_bytes());
        wav.extend_from_slice(&48_000_u32.to_le_bytes());
        wav.extend_from_slice(&96_000_u32.to_le_bytes());
        wav.extend_from_slice(&2_u16.to_le_bytes());
        wav.extend_from_slice(&16_u16.to_le_bytes());
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&pcm_bytes.to_le_bytes());
        wav.resize(44 + pcm_bytes as usize, 0);
        std::fs::write(&voice, wav).unwrap();

        let service = StudioService::open(&database).unwrap();
        let mut project = service
            .create_project("Reopen the original narration")
            .unwrap();
        project = service
            .apply(
                project.id,
                &project.stamp(),
                "create-narration-scene",
                &Change::AddScene {
                    name: "Opening".into(),
                    objective: "Narrate the source".into(),
                    duration_seconds: 2,
                },
            )
            .unwrap()
            .project;
        project = service
            .import_voice_file(
                project.id,
                &project.stamp(),
                "measure-narration-original",
                &voice,
                VoiceImportMetadata {
                    name: "synthetic.wav".into(),
                    media_type: "audio/wav".into(),
                    label: "Measured synthetic narration".into(),
                },
            )
            .unwrap()
            .project;
        let mut segment = TranscriptSegment {
            id: Uuid::new_v4(),
            voice_track_id: project.audio.active_voice_track_id.unwrap(),
            start: RationalTime::ZERO,
            end: RationalTime::new(1, 1).unwrap(),
            text: "Original words".into(),
            speaker: None,
            emphasis: Vec::new(),
            alignment: AlignmentEvidence::Manual,
        };
        let original_project = service
            .apply(
                project.id,
                &project.stamp(),
                "save-original-narration-words",
                &Change::AddTranscriptSegment {
                    segment: segment.clone(),
                },
            )
            .unwrap()
            .project;
        let original = narration_source_snapshot(&original_project).unwrap();
        segment.text = "Changed words".into();
        let current = service
            .apply(
                project.id,
                &original_project.stamp(),
                "revise-narration-words",
                &Change::UpsertTranscriptSegment {
                    segment: segment.clone(),
                },
            )
            .unwrap()
            .project;
        drop(service);

        let reopened = StudioService::open(&database).unwrap();
        let saved =
            historical_narration_source(&reopened, current.id, &current.stamp(), original.revision)
                .unwrap();
        assert_eq!(saved, original);
        let accepted =
            verify_narration_baseline(&reopened, &current, &saved, &saved.exact_content_sha256)
                .unwrap();
        let impact =
            propose_narration_replacement(&accepted, &saved.exact_content_sha256, &current)
                .unwrap();
        assert_eq!(impact.changed_segment_ids, [segment.id]);
        let dependencies =
            assess_narration_timeline_dependents(&accepted, &saved.exact_content_sha256, &current)
                .unwrap();
        assert_eq!(
            dependencies.locally_overlapping_scene_ids,
            [current.scenes[0].id]
        );
        assert_eq!(
            dependencies.scene_ids_requiring_broll_review,
            [current.scenes[0].id]
        );

        let mut altered = original_project.clone();
        altered.audio.transcript[0].text = "Unsaved baseline".into();
        let altered = narration_source_snapshot(&altered).unwrap();
        assert!(verify_narration_baseline(
            &reopened,
            &current,
            &altered,
            &altered.exact_content_sha256,
        )
        .is_err());
        let mut foreign = original;
        foreign.generation = Uuid::new_v4();
        assert!(verify_narration_baseline(
            &reopened,
            &current,
            &foreign,
            &foreign.exact_content_sha256,
        )
        .is_err());
        assert!(
            historical_narration_source(&reopened, current.id, &current.stamp(), current.revision)
                .is_err()
        );
        assert!(
            historical_narration_source(&reopened, current.id, &original_project.stamp(), 0)
                .is_err()
        );
        assert_eq!(reopened.project(current.id).unwrap(), current);
    }
}
