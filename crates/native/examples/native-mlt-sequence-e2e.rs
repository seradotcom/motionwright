//! Real pinned Broker/Driver Host two-segment timeline smoke test.
//! Never run on the developer workstation; the workflow provisions the
//! Semwright and Motion Canvas/MLT sandbox in a disposable CI runner.
use motionwright_domain::{
    AlignmentEvidence, BlendMode, CanvasNode, Change, CoordinateSpace, NodeStyle, RationalTime,
    RevisionStamp, TranscriptSegment,
};
use motionwright_native::{
    film::{FilmBuildOptions, SceneFilmIntent, build_motion_canvas_segments},
    production::{
        MltAudioArtifact, MltMultisegmentAvMasterRequest, ProductionConnection,
        ProductionCoordinator,
    },
};
use motionwright_service::{StudioService, VoiceImportMetadata};
use semwright_media_time::Rate;
use semwright_motion_authoring::{Archetype, NarrativeRole};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs::{self, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;

#[path = "native_mlt_sequence_hybrid/mod.rs"]
mod hybrid;

fn arg(args: &mut impl Iterator<Item = std::ffi::OsString>) -> PathBuf {
    args.next().map(PathBuf::from).unwrap_or_else(|| {
        eprintln!(
            "usage: native-mlt-sequence-e2e seed DATABASE | assemble DATABASE CONNECTION EVIDENCE | \
             seed-hybrid|seed-hybrid-dissolve FRESH_DATABASE ORIGINAL_FILM180_WAV WAV_SHA256 WAV_BYTES NEW_PROJECT_JSON | \
             seed-installed-aac31 FRESH_DATABASE ORIGINAL_WAV WAV_SHA256 | \
             assemble-hybrid|assemble-hybrid-dissolve EXISTING_DATABASE OWNED_CONNECTION ORIGINAL_PROJECT_SHA256 NEW_EVIDENCE_DIRECTORY"
        );
        std::process::exit(2);
    })
}
fn node(scene_number: usize) -> CanvasNode {
    CanvasNode {
        id: Uuid::now_v7(),
        name: format!("Native segment tile {scene_number:02}"),
        kind: "rectangle".into(),
        parent_id: None,
        x: 420.0,
        y: 320.0,
        width: 200.0,
        height: 100.0,
        rotation_deg: 0.0,
        opacity: 1.0,
        text: None,
        coordinate_space: CoordinateSpace::ProjectPixels,
        z_index: 1,
        style: NodeStyle {
            fill: Some(if scene_number.is_multiple_of(2) {
                "#F5F5F2".into()
            } else {
                "#8FCEDB".into()
            }),
            stroke: None,
            stroke_width: 0.0,
            text_runs: Vec::new(),
            font_family: None,
            font_size: None,
            font_weight: None,
            line_height: None,
            blend_mode: BlendMode::Normal,
        },
        relations: vec![],
        property_locks: BTreeSet::new(),
        keyframes: vec![],
    }
}
/// Synthetic source tone used only in GitHub Actions to verify actual mux
/// clocks; this is not a real voice take or human-approved sound design.
fn write_synthetic_stereo_wav(path: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let sample_count = 52_800_u32; // 33 real frames / 30 fps at exactly 48 kHz
    let pcm_bytes = sample_count * 4;
    let mut output = OpenOptions::new().write(true).create_new(true).open(path)?;
    output.write_all(b"RIFF")?;
    output.write_all(&(pcm_bytes + 36).to_le_bytes())?;
    output.write_all(b"WAVEfmt ")?;
    output.write_all(&16_u32.to_le_bytes())?;
    output.write_all(&1_u16.to_le_bytes())?;
    output.write_all(&2_u16.to_le_bytes())?;
    output.write_all(&48_000_u32.to_le_bytes())?;
    output.write_all(&192_000_u32.to_le_bytes())?;
    output.write_all(&4_u16.to_le_bytes())?;
    output.write_all(&16_u16.to_le_bytes())?;
    output.write_all(b"data")?;
    output.write_all(&pcm_bytes.to_le_bytes())?;
    for index in 0..sample_count {
        // Real 48 kHz stereo import; distinct bounded left-400Hz and
        // right-600Hz source signatures expose swapped, silent, and
        // unintended channel merges after the native AAC mux.
        // One period is exactly 120 / 80 samples respectively.
        let left = (((index % 120) as i16) - 60) * 250;
        let right = (((index % 80) as i16) - 40) * 260;
        output.write_all(&left.to_le_bytes())?;
        output.write_all(&right.to_le_bytes())?;
    }
    output.sync_all()?;
    Ok(())
}

const ORIGINAL_CI_WAV_SHA256: &str =
    "66aeaa3aa6fff53834ab4003671ce79068bcbd6f631609f0f988b3ac9744ebe9";

fn copy_original_stereo_wav(
    source: &Path,
    destination: &Path,
    expected_sha256: &str,
) -> Result<(), Box<dyn std::error::Error>> {
    if expected_sha256 != ORIGINAL_CI_WAV_SHA256
        || !source.is_absolute()
        || source.ancestors().any(|path| {
            fs::symlink_metadata(path)
                .map(|metadata| metadata.file_type().is_symlink())
                .unwrap_or(true)
        })
    {
        return Err("Original CI WAV reference is not the locked regular source".into());
    }
    let mut input = fs::File::open(source)?;
    let metadata = input.metadata()?;
    if !metadata.is_file() || metadata.len() != 211_244 {
        return Err("Original CI WAV exceeded the fixed source profile".into());
    }
    let mut bytes = Vec::with_capacity(211_244);
    (&mut input).take(211_245).read_to_end(&mut bytes)?;
    if bytes.len() != 211_244 || hex::encode(Sha256::digest(&bytes)) != expected_sha256 {
        return Err("Original CI WAV bytes differ from the admitted artifact".into());
    }
    let mut output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(destination)?;
    output.write_all(&bytes)?;
    output.sync_all()?;
    if fs::read(destination)? != bytes {
        return Err("Original CI WAV staging readback changed".into());
    }
    Ok(())
}

fn selected_original_wav() -> Result<Option<(PathBuf, String)>, Box<dyn std::error::Error>> {
    let source = std::env::var_os("MOTIONWRIGHT_MLT_ORIGINAL_WAV");
    let digest = std::env::var_os("MOTIONWRIGHT_MLT_ORIGINAL_WAV_SHA256");
    match (source, digest) {
        (None, None) => Ok(None),
        (Some(source), Some(digest)) => {
            if std::env::var("MOTIONWRIGHT_MLT_MODE").as_deref() != Ok("final-mp4")
                || std::env::var("MOTIONWRIGHT_APPROVED_MLT_G2").as_deref() != Ok("1")
                || std::env::var("GITHUB_ACTIONS").as_deref() != Ok("true")
                || std::env::var("RUNNER_OS").as_deref() != Ok("Linux")
            {
                return Err("An original CI source requires the explicit Linux G2 envelope".into());
            }
            Ok(Some((
                PathBuf::from(source),
                digest
                    .into_string()
                    .map_err(|_| "Original CI WAV digest is not UTF-8")?,
            )))
        }
        _ => Err("Original CI WAV path and digest must be supplied together".into()),
    }
}

fn seeded_database(path: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let original_wav = selected_original_wav()?;
    let service = StudioService::open(path)?;
    if !service.projects(2)?.is_empty() {
        return Err("Native multi-segment test DB must start empty".into());
    }
    let mut project = service.create_project("Source-bound two-segment actual MLT E2E")?;
    // Projects start with three legitimate aspect profiles. Keep all of them;
    // mutate the existing master instead of silently changing the fixture model.
    let mut profile = project
        .deliverables
        .iter()
        .find(|candidate| candidate.name == "Master 16:9")
        .ok_or("Default master deliverable is missing")?
        .clone();
    profile.width = 1280;
    profile.height = 720;
    // Keep the pinned Motion Canvas browser at its proven native 30 fps.
    // Each of the 33 semantic scenes is one *exact* 1/30-second frame:
    // the 32 + 1 segment boundary stays exercised without 990 rendered PNGs.
    profile.frame_rate = RationalTime::new(30, 1)?;
    project = service
        .apply(
            project.id,
            &RevisionStamp::from(&project),
            "native-multisegment-720p-30fps-profile",
            &Change::UpsertDeliverable { profile },
        )?
        .project;
    for number in 0..33 {
        project = service
            .apply(
                project.id,
                &RevisionStamp::from(&project),
                &format!("native-multisegment-scene-{number:02}"),
                &Change::AddScene {
                    name: format!("Native source scene {number:02}"),
                    objective: format!("Pinned Motion Canvas scene {}", number + 1),
                    duration_seconds: 1,
                },
            )?
            .project;
        let scene_id = project.scenes.last().ok_or("new scene was missing")?.id;
        project = service
            .apply(
                project.id,
                &RevisionStamp::from(&project),
                &format!("native-multisegment-frame-duration-{number:02}"),
                &Change::SetSceneDuration {
                    scene_id,
                    duration: RationalTime::new(1, 30)?,
                },
            )?
            .project;
        project = service
            .apply(
                project.id,
                &RevisionStamp::from(&project),
                &format!("native-multisegment-object-{number:02}"),
                &Change::AddCanvasNode {
                    scene_id,
                    node: node(number),
                },
            )?
            .project;
    }
    if matches!(
        std::env::var("MOTIONWRIGHT_MLT_MODE").as_deref(),
        Ok("final-mp4" | "captioned-mp4")
    ) {
        let wav = path.with_extension("synthetic-owner-voice.wav");
        if let Some((source, expected_sha256)) = original_wav.as_ref() {
            copy_original_stereo_wav(source, &wav, expected_sha256)?;
        } else {
            write_synthetic_stereo_wav(&wav)?;
        }
        project = service
            .import_voice_file(
                project.id,
                &RevisionStamp::from(&project),
                "native-multisegment-measured-voice",
                &wav,
                VoiceImportMetadata {
                    name: "synthetic-owner-voice.wav".into(),
                    media_type: "audio/wav".into(),
                    label: "CI source tone, no creative approval".into(),
                },
            )?
            .project;
        let track = project
            .audio
            .voice_tracks
            .last()
            .ok_or("Actual imported WAV did not produce a measured voice track")?;
        if track.sample_rate_hz != 48_000
            || track.channels != 2
            || track.measured_duration != RationalTime::new(11, 10)?
        {
            return Err("Native 33-frame test voice lost exact measured duration".into());
        }
        let track_id = track.id;
        let mut profile = project
            .deliverables
            .iter()
            .find(|candidate| candidate.name == "Master 16:9")
            .ok_or("Master profile lost after voice import")?
            .clone();
        profile.voice_track_id = Some(track_id);
        let captioned = std::env::var("MOTIONWRIGHT_MLT_MODE").as_deref() == Ok("captioned-mp4");
        if captioned {
            profile.captions = true;
            profile.burn_in_captions = true;
        }
        project = service
            .apply(
                project.id,
                &RevisionStamp::from(&project),
                "native-multisegment-selected-measured-voice",
                &Change::UpsertDeliverable { profile },
            )?
            .project;
        if captioned {
            // Native 32+1-frame segmentation means captions must be contained
            // in an exact single 1/30s shot. No invented scene crossing,
            // silent frame rounding, voice synthesis or audio mastering.
            for (index, (start, end, text)) in [
                (
                    RationalTime::new(15, 30)?,
                    RationalTime::new(16, 30)?,
                    "SOURCE CAPTION 15",
                ),
                (
                    RationalTime::new(32, 30)?,
                    RationalTime::new(33, 30)?,
                    "SOURCE CAPTION 32",
                ),
            ]
            .into_iter()
            .enumerate()
            {
                project = service
                    .apply(
                        project.id,
                        &RevisionStamp::from(&project),
                        &format!("native-captioned-master-cue-{index}"),
                        &Change::AddTranscriptSegment {
                            segment: TranscriptSegment {
                                emphasis: Vec::new(),
                                id: Uuid::now_v7(),
                                voice_track_id: track_id,
                                start,
                                end,
                                text: text.into(),
                                speaker: None,
                                alignment: AlignmentEvidence::Manual,
                            },
                        },
                    )?
                    .project;
            }
        }
    }
    let profile = project
        .deliverables
        .iter()
        .find(|candidate| candidate.name == "Master 16:9")
        .ok_or("Master deliverable was lost after source seeding")?;
    println!(
        "{}",
        serde_json::to_string(&json!({
            "project_id":project.id,"generation":project.generation,
            "revision":project.revision,"resource":project.resource_key(),
            "width":profile.width,"height":profile.height,
            "fps_num":profile.frame_rate.num,"fps_den":profile.frame_rate.den,
            "scene_count":project.scenes.len(),
            "deliverable_count":project.deliverables.len(),
            "master_profile_id":profile.id,
        }))?
    );
    Ok(())
}
async fn assemble(
    database: &Path,
    connection_path: &Path,
    evidence_path: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    let service = StudioService::open(database)?;
    let projects = service.projects(2)?;
    if projects.len() != 1 {
        return Err("Expected one application-owned source project".into());
    }
    let project = projects.into_iter().next().ok_or("project absent")?;
    if project.scenes.len() != 33 || project.deliverables.len() != 3 {
        return Err(format!(
            "Native test project shape changed: expected 33 scenes and three default deliverables; found {} scenes and {} deliverables",
            project.scenes.len(),
            project.deliverables.len(),
        ).into());
    }
    let profile = project
        .deliverables
        .iter()
        .find(|candidate| candidate.name == "Master 16:9")
        .ok_or("Native test master profile was removed")?;
    if (
        profile.width,
        profile.height,
        profile.frame_rate.num,
        profile.frame_rate.den,
    ) != (1280, 720, 30, 1)
    {
        return Err("Native multi-segment project profile changed".into());
    }
    // Reopened SQLite must preserve exact one-frame timing across scenes.
    // The earlier 1 fps fixture failed at native observation before MLT.
    for (index, scene) in project.scenes.iter().enumerate() {
        let start = RationalTime::new(index as i64, 30)?;
        if scene.start != start || scene.duration != RationalTime::new(1, 30)? {
            return Err("Native two-segment fixture lost its exact 30 fps timebase".into());
        }
    }
    let connection = ProductionConnection::load(connection_path)?;
    if connection.resource != project.resource_key() {
        return Err("Semwright owner connection belongs to a foreign resource".into());
    }
    eprintln!("mlt-e2e-stage: source-loaded");
    let final_master_mode = matches!(
        std::env::var("MOTIONWRIGHT_MLT_MODE").as_deref(),
        Ok("final-mp4" | "captioned-mp4")
    );
    let captioned_mode = std::env::var("MOTIONWRIGHT_MLT_MODE").as_deref() == Ok("captioned-mp4");
    let staged_audio = if final_master_mode {
        let track_id = profile
            .voice_track_id
            .ok_or("Final multisegment test lacks an explicitly selected voice take")?;
        let verified =
            service.verified_master_voice(project.id, &RevisionStamp::from(&project), track_id)?;
        if verified.sha256.len() != 64 {
            return Err("Actual measured voice digest is malformed".into());
        }
        let name = format!("mw-ci-source-{}.wav", &verified.sha256[..16]);
        let bytes = fs::read(&verified.path)?;
        if bytes.len() as u64 != verified.size_bytes
            || hex::encode(Sha256::digest(&bytes)) != verified.sha256
        {
            return Err("Actual measured voice CAS bytes did not match trusted source".into());
        }
        let mut staged = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(connection.output_root.join(&name))?;
        staged.write_all(&bytes)?;
        staged.sync_all()?;
        Some(MltAudioArtifact {
            relative_path: name,
            sha256: verified.sha256,
            sample_rate: 48_000,
            channels: 2,
        })
    } else {
        None
    };
    eprintln!("mlt-e2e-stage: audio-staged");
    let owner_output_root = connection.output_root.clone();
    let coordinator = ProductionCoordinator::new(service, connection)?;
    let options = FilmBuildOptions {
        frame_rate: Rate::new(30, 1)?,
        font_family: "Instrument Sans Variable".into(),
        mono_font_family: "IBM Plex Mono".into(),
        scene_intents: project
            .scenes
            .iter()
            .map(|scene| SceneFilmIntent {
                scene_id: scene.id,
                role: NarrativeRole::Mechanism,
                archetype: Archetype::Statement,
            })
            .collect(),
    };
    if captioned_mode {
        // Recompute the canonical native Film from the reopened owner source,
        // rather than inferring captions merely from a saved checkbox.
        let projected = build_motion_canvas_segments(&project, profile.id, &options)?;
        let cue_count: usize = projected
            .iter()
            .map(|segment| segment.film.cues.cues.len())
            .sum();
        let shot_count: usize = projected
            .iter()
            .flat_map(|segment| &segment.film.sequences)
            .flat_map(|sequence| &sequence.beats)
            .flat_map(|beat| &beat.shots)
            .map(|shot| shot.captions.len())
            .sum();
        if projected.len() != 2 || cue_count != 2 || shot_count != 2 {
            return Err("Captioned source was not two exact Semwright native Film cues".into());
        }
    }
    eprintln!("mlt-e2e-stage: motion-render-start");
    let render = coordinator
        .render_motion_canvas_segments(
            project.id,
            &RevisionStamp::from(&project),
            "real-native-cut-33-scenes",
            profile.id,
            &options,
        )
        .await?;
    eprintln!("mlt-e2e-stage: motion-render-complete");
    if render.segments.len() != 2
        || render.segments[0].frame_count != 32
        || render.segments[1].frame_count != 1
    {
        return Err("Actual native Film did not produce expected 32+1 partition".into());
    }
    let video_only = matches!(
        std::env::var("MOTIONWRIGHT_MLT_MODE").as_deref(),
        Ok("video-only" | "final-mp4" | "captioned-mp4")
    );
    // Closed destinations from the existing canonical preflight/recipe, saved
    // before the first FFV1 call. This is not reconstructed Host stdin.
    let checked = motionwright_native::assembly::preflight_multi_segment_mlt(
        &project,
        profile.id,
        &options,
        &render,
        &owner_output_root,
    )?;
    let recipe = motionwright_native::mlt_edit_plan::mlt_native_video_recipe(&checked)?;
    if recipe.clips.len() != 2 || recipe.total_frames != 33 {
        return Err("Original FFV1 diagnostic recipe changed its closed two-slot shape".into());
    }
    let slots: Vec<_> = recipe
        .clips
        .iter()
        .enumerate()
        .map(|(index, clip)| {
            json!({
                "slot":index,"frame_count":clip.source_out_exclusive,
                "args":{"root":"output","manifest_path":clip.source_manifest_path,
                    "expected_manifest_sha256":clip.source_manifest_sha256,
                    "output_path":clip.ffv1_output_path,"max_bytes":clip.ffv1_max_bytes}
            })
        })
        .collect();
    let plan = serde_json::to_vec_pretty(&json!({
        "schema":"motionwright.native.ffv1-stage-plan/1",
        "project_resource":recipe.project_resource,"generation":recipe.generation,
        "revision":recipe.revision,"deliverable_id":recipe.deliverable_id,
        "input_sha256":recipe.input_sha256,"owner_output_namespace":recipe.owner_output_namespace,
        "total_frames":recipe.total_frames,"slots":slots,
        "scope":"canonical-preflight-destinations-before-original-FFV1-call",
        "original_host_stdin":false,"FFV1_call_started":false,
        "native_operation_retried":false,"physical_acceptance":false
    }))?;
    if plan.len() > 65_536 {
        return Err("Original FFV1 diagnostic plan exceeds its closed bound".into());
    }
    let mut plan_file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(evidence_path.with_file_name("native-ffv1-stage-plan.original.json"))?;
    plan_file.write_all(&plan)?;
    plan_file.sync_all()?;
    eprintln!("mlt-e2e-stage: semantic-mlt-start");
    let evidence = if video_only {
        coordinator
            .assemble_native_mlt_video_only_timeline(
                project.id,
                &RevisionStamp::from(&project),
                "real-mlt-video-only-33",
                profile.id,
                &options,
                &render,
            )
            .await?
    } else {
        coordinator
            .assemble_native_mlt_video_timeline(
                project.id,
                &RevisionStamp::from(&project),
                "real-mlt-timeline-33",
                profile.id,
                &options,
                &render,
            )
            .await?
    };
    eprintln!("mlt-e2e-stage: semantic-mlt-complete");
    let profile_expected = if video_only {
        "lossless-video-only"
    } else {
        "lossless"
    };
    let scope_expected = if video_only {
        "actual-native-mlt-ffv1-no-audio-exact-decoded-frames-not-final-master"
    } else {
        "actual-native-mlt-ffv1-pcm-intermediate-not-approved-sound-or-master"
    };
    if evidence.frame_count != 33
        || evidence.transport_pcm_audio == video_only
        || evidence.native_render_profile != profile_expected
        || evidence.provider_project_cleanup != "not_requested_requires_foreground_broker_consent"
        || (video_only && evidence.native_frame_count_observed != Some(33))
        || evidence
            .native_frame_count_observed
            .is_some_and(|observed| observed != 33)
        || evidence.source.verified_video_segments.len() != 2
        || evidence.evidence_scope != scope_expected
    {
        return Err(
            "Native MLT timeline did not return the two-segment lossless intermediary".into(),
        );
    }
    let body = serde_json::to_vec_pretty(&evidence)?;
    let mut output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(evidence_path)?;
    output.write_all(&body)?;
    output.sync_all()?;
    if !fs::metadata(evidence_path)?.is_file() {
        return Err("Native MLT evidence was not saved".into());
    }
    eprintln!("mlt-e2e-stage: final-mux-start");
    let av_master = if let Some(audio) = staged_audio.as_ref() {
        let evidence = coordinator
            .assemble_native_mlt_multisegment_av_master(
                project.id,
                &RevisionStamp::from(&project),
                MltMultisegmentAvMasterRequest {
                    request_id: "real-mlt-multisegment-av-33",
                    deliverable_id: profile.id,
                    options: &options,
                    rendered: &render,
                    visual: &evidence,
                    audio,
                },
            )
            .await?;
        let expected_master_scope = if captioned_mode {
            "actual-native-mlt-h264-aac-native-caption-source-not-decoded-pixel-or-human-approved"
        } else {
            "actual-native-source-bound-multisegment-h264-aac-measured-voice-not-human-approved"
        };
        if evidence.frame_count != 33
            || evidence.measured_voice.audio_pcm_frames != 52_800
            || evidence.measured_voice.caption_cue_count != captioned_mode.then_some(2)
            || evidence.evidence_scope != expected_master_scope
        {
            return Err(
                "Actual native MP4 did not certify the source cut and measured audio".into(),
            );
        }
        let av_path = evidence_path.with_file_name("native-multisegment-av-master-evidence.json");
        let mut save = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(av_path)?;
        save.write_all(&serde_json::to_vec_pretty(&evidence)?)?;
        save.sync_all()?;
        Some(evidence)
    } else {
        None
    };
    // Cross-check the real native create(s) against the *persisted*
    // application receipt stream, not a synthetic mock or the provider's
    // in-memory project list. An owner-forward MLT close remains prohibited.
    let reopened = StudioService::open(database)?;
    let lifecycle = reopened.mlt_cleanup_inventory_snapshot(
        project.id,
        project.generation,
        project.revision,
    )?;
    if lifecycle.confirmed_native_creations_current_revision == 0
        || lifecycle.confirmed_native_creations_current_revision > 4
        || lifecycle.unconfirmed_or_invalid_creation_requests != 0
        || lifecycle.observed_close_request_identities != 0
        || lifecycle.source_receipts_scanned == 0
        || !lifecycle.complete_source_receipt_snapshot
        || lifecycle.native_provider_liveness_verified
        || lifecycle.foreground_cleanup_consent_obtained
        || lifecycle.verified_native_project_cleanup
        || lifecycle.automatic_destructive_cleanup_allowed
    {
        return Err(
            "Real native MLT receipts did not establish a bounded, honest project lifecycle".into(),
        );
    }
    let lifecycle_path = evidence_path.with_file_name("native-mlt-lifetime-inventory.json");
    let lifecycle_bytes = serde_json::to_vec_pretty(&lifecycle)?;
    let lifecycle_sha256 = hex::encode(Sha256::digest(&lifecycle_bytes));
    let mut lifecycle_output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&lifecycle_path)?;
    lifecycle_output.write_all(&lifecycle_bytes)?;
    lifecycle_output.sync_all()?;
    eprintln!("mlt-e2e-stage: native-lifetime-receipt-verified");

    println!(
        "{}",
        serde_json::to_string(&json!({
            "native_mlt_multisegment_e2e":"PASS",
            "native_mlt_lifetime_inventory_sha256": lifecycle_sha256,
            "native_mlt_lifetime_receipts_scanned": lifecycle.source_receipts_scanned,
            "native_mlt_lifetime_confirmed_current_creations": lifecycle.confirmed_native_creations_current_revision,
            "native_mlt_lifetime_close_requests_observed": lifecycle.observed_close_request_identities,
            "native_mlt_cleanup_verified": false,
            "project_id":project.id,
            "frame_count":evidence.frame_count,
            "segment_count":evidence.source.verified_video_segments.len(),
            "artifact_path":evidence.artifact_path,
            "artifact_sha256":evidence.artifact_sha256,
            "artifact_bytes":evidence.artifact_bytes,
            "transport_pcm_audio":evidence.transport_pcm_audio,
            "native_render_profile":evidence.native_render_profile,
            "provider_project_cleanup":evidence.provider_project_cleanup,
            "native_frame_count_observed":evidence.native_frame_count_observed,
            "evidence_scope":evidence.evidence_scope,
            "master_artifact_path":av_master.as_ref()
                .and_then(|e| e.master.pointer("/artifact/path")),
            "master_artifact_sha256":av_master.as_ref()
                .and_then(|e| e.master.pointer("/artifact/sha256")),
            "master_artifact_bytes":av_master.as_ref()
                .and_then(|e| e.master.pointer("/artifact/bytes")),
            "master_audio_sha256":av_master.as_ref()
                .map(|e| &e.measured_voice.audio_sha256),
            "master_decoded_audio_sha256":av_master.as_ref()
                .and_then(|e| e.master.pointer("/decoded_audio/sha256")),
            "master_evidence_scope":av_master.as_ref().map(|e| &e.evidence_scope),
            "native_captioned_master_requested":captioned_mode,
            "source_bound_caption_cue_count":av_master.as_ref()
                .and_then(|e| e.measured_voice.caption_cue_count),
        }))?
    );
    Ok(())
}
#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args_os().skip(1);
    let action = args.next().ok_or("Missing command")?;
    let database = arg(&mut args);
    match action.to_str().ok_or("Non UTF-8 action")? {
        command @ ("seed-hybrid" | "seed-hybrid-dissolve") => {
            let cut = if command == "seed-hybrid-dissolve" {
                hybrid::FixtureCut::FirstCutDissolve
            } else {
                hybrid::FixtureCut::HardCuts
            };
            let source = arg(&mut args);
            let sha256 = args
                .next()
                .ok_or("Missing original hybrid WAV digest")?
                .into_string()
                .map_err(|_| "Non UTF-8 original hybrid WAV digest")?;
            let bytes = args
                .next()
                .ok_or("Missing original hybrid WAV byte count")?
                .into_string()
                .map_err(|_| "Non UTF-8 original hybrid WAV byte count")?
                .parse::<u64>()?;
            let source_project = arg(&mut args);
            if args.next().is_some() {
                return Err("Unexpected seed-hybrid argument".into());
            }
            hybrid::seed(&database, &source, &sha256, bytes, &source_project, cut)
        }
        "seed-installed-aac31" => {
            let source = arg(&mut args);
            let sha256 = args.next().ok_or("Missing original AAC31 WAV digest")?;
            let sha256 = sha256
                .to_str()
                .ok_or("Non UTF-8 original AAC31 WAV digest")?;
            if args.next().is_some() {
                return Err("Unexpected seed-installed-aac31 argument".into());
            }
            hybrid::seed_installed_aac31(&database, &source, sha256)
        }
        command @ ("assemble-hybrid" | "assemble-hybrid-dissolve") => {
            let cut = if command == "assemble-hybrid-dissolve" {
                hybrid::FixtureCut::FirstCutDissolve
            } else {
                hybrid::FixtureCut::HardCuts
            };
            let connection = arg(&mut args);
            let project_sha256 = args
                .next()
                .ok_or("Missing original hybrid project digest")?
                .into_string()
                .map_err(|_| "Non UTF-8 original hybrid project digest")?;
            let output = arg(&mut args);
            if args.next().is_some() {
                return Err("Unexpected assemble-hybrid argument".into());
            }
            hybrid::assemble(&database, &connection, &project_sha256, &output, cut).await
        }
        "seed" => seeded_database(&database),
        "assemble" => {
            let connection = arg(&mut args);
            let output = arg(&mut args);
            assemble(&database, &connection, &output).await
        }
        _ => Err("Unknown native MLT E2E command".into()),
    }
}

#[cfg(test)]
mod original_source_tests {
    use super::*;

    fn source(directory: &Path) -> PathBuf {
        let path = directory.join("retained-original.wav");
        write_synthetic_stereo_wav(&path).expect("deterministic source fixture");
        assert_eq!(
            hex::encode(Sha256::digest(fs::read(&path).unwrap())),
            ORIGINAL_CI_WAV_SHA256
        );
        path
    }

    #[test]
    fn copies_exact_admitted_bytes_without_regenerating_or_replacing_the_source() {
        let root = tempfile::tempdir().unwrap();
        let original = source(root.path());
        let before = fs::read(&original).unwrap();
        let destination = root.path().join("staged.wav");
        copy_original_stereo_wav(&original, &destination, ORIGINAL_CI_WAV_SHA256).unwrap();
        assert_eq!(fs::read(&destination).unwrap(), before);
        assert_eq!(fs::read(&original).unwrap(), before);
    }

    #[test]
    fn wrong_source_digest_cannot_create_staging_output() {
        let root = tempfile::tempdir().unwrap();
        let original = source(root.path());
        let destination = root.path().join("staged.wav");
        assert!(copy_original_stereo_wav(&original, &destination, &"0".repeat(64)).is_err());
        assert!(!destination.exists());
    }

    #[test]
    fn changed_original_bytes_cannot_create_staging_output() {
        let root = tempfile::tempdir().unwrap();
        let original = source(root.path());
        let mut changed = fs::read(&original).unwrap();
        changed[211_243] ^= 1;
        fs::write(&original, &changed).unwrap();
        let destination = root.path().join("staged.wav");
        assert!(copy_original_stereo_wav(&original, &destination, ORIGINAL_CI_WAV_SHA256).is_err());
        assert!(!destination.exists());
        assert_eq!(fs::read(&original).unwrap(), changed);
    }

    #[test]
    fn missing_reference_cannot_fall_back_to_generated_source() {
        let root = tempfile::tempdir().unwrap();
        let destination = root.path().join("staged.wav");
        assert!(
            copy_original_stereo_wav(
                &root.path().join("missing.wav"),
                &destination,
                ORIGINAL_CI_WAV_SHA256,
            )
            .is_err()
        );
        assert!(!destination.exists());
    }

    #[test]
    fn existing_destination_is_preserved() {
        let root = tempfile::tempdir().unwrap();
        let original = source(root.path());
        let destination = root.path().join("staged.wav");
        fs::write(&destination, b"previous retained bytes").unwrap();
        assert!(copy_original_stereo_wav(&original, &destination, ORIGINAL_CI_WAV_SHA256).is_err());
        assert_eq!(fs::read(destination).unwrap(), b"previous retained bytes");
    }
}
