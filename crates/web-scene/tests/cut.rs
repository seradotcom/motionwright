use motionwright_domain::*;
use motionwright_web_scene::*;
use uuid::Uuid;

fn time(num: i64, den: i64) -> RationalTime {
    RationalTime { num, den }
}

fn project(seconds: &[i64]) -> Project {
    let mut project = Project::new("Launch").unwrap();
    for (index, duration_seconds) in seconds.iter().enumerate() {
        project
            .apply_change(&Change::AddScene {
                name: format!("Scene {index}"),
                objective: String::new(),
                duration_seconds: *duration_seconds,
            })
            .unwrap();
    }
    project
}

fn speak(project: &mut Project, segments: &[(i64, i64, &str)]) {
    let (asset_id, track_id, sha256) = (Uuid::now_v7(), Uuid::now_v7(), "ab".repeat(32));
    project.assets.push(Asset {
        id: asset_id,
        name: "voice.wav".into(),
        media_type: "audio/wav".into(),
        content_sha256: Some(sha256.clone()),
        source_revision: None,
    });
    project.audio.voice_tracks.push(VoiceTrack {
        id: track_id,
        asset_id,
        label: "Voice".into(),
        sample_rate_hz: 48_000,
        channels: 2,
        measured_duration: time(4, 1),
        source_sha256: sha256,
        loudness_lufs: None,
        true_peak_dbfs: None,
    });
    project.audio.active_voice_track_id = Some(track_id);
    for (start, end, text) in segments {
        project.audio.transcript.push(TranscriptSegment {
            emphasis: Vec::new(),
            id: Uuid::now_v7(),
            voice_track_id: track_id,
            start: time(*start, 2),
            end: time(*end, 2),
            text: (*text).into(),
            speaker: None,
            alignment: AlignmentEvidence::Manual,
        });
    }
}

fn page(bundle: &SceneBundle, path: &str) -> Option<String> {
    match bundle.contents.get(path)? {
        SceneContent::Bytes(bytes) => Some(String::from_utf8(bytes.to_vec()).unwrap()),
        SceneContent::Asset { .. } => None,
    }
}

fn cues(bundle: &SceneBundle) -> serde_json::Value {
    let text = page(bundle, "_motionwright/scene.js")
        .or_else(|| page(bundle, &format!("{FREE_SCENE_RESERVED_DIRECTORY}/scene.js")))
        .unwrap();
    let json = text
        .strip_prefix("window.__motionwright=")
        .and_then(|text| text.strip_suffix(';'))
        .unwrap();
    serde_json::from_str::<serde_json::Value>(json).unwrap()["captions"]["cues"].clone()
}

#[test]
fn an_hour_without_voice_is_an_ordinary_video() {
    let project = project(&[1800, 1800]);
    let cut = compile_cut(&project, project.deliverables[0].id).unwrap();
    let rate = u64::from(cut.plan.fps_num) / u64::from(cut.plan.fps_den);
    assert_eq!(cut.plan.frames, 3600 * rate);
    assert!(cut.plan.sounds.is_empty());
}

#[test]
fn cuts_never_drift_from_the_saved_times() {
    // A third of a second is 7.99 frames at 23.976.
    let frames = clip_frames(&[time(1, 3); 300], time(24_000, 1001)).unwrap();
    assert_eq!(frames.iter().sum::<u64>(), 2398);
    assert!(frames.iter().all(|frames| (7..=8).contains(frames)));
}

#[test]
fn captions_follow_the_voice_across_a_cut() {
    let mut project = project(&[2, 2]);
    speak(&mut project, &[(1, 5, "Across the cut"), (6, 7, "Later")]);
    let id = project.deliverables[0].id;
    let plain = compile_cut(&project, id).unwrap();
    assert!(cues(&plain.scenes[0]).is_null());

    project.deliverables[0].captions = true;
    project.deliverables[0].burn_in_captions = true;
    let cut = compile_cut(&project, id).unwrap();
    let runs = |text: &str| serde_json::json!([[text, false]]);
    assert_eq!(
        cues(&cut.scenes[0]),
        serde_json::json!([{"start": 0.5, "end": 2.0, "runs": runs("Across the cut")}])
    );
    assert_eq!(
        cues(&cut.scenes[1]),
        serde_json::json!([
            {"start": 0.0, "end": 0.5, "runs": runs("Across the cut")},
            {"start": 1.0, "end": 1.5, "runs": runs("Later")},
        ])
    );
    assert_ne!(plain.scenes[0].fingerprint, cut.scenes[0].fingerprint);
}

#[test]
fn captions_without_a_transcript_say_what_is_missing() {
    let mut project = project(&[2]);
    project.deliverables[0].captions = true;
    project.deliverables[0].burn_in_captions = true;
    let error = compile_cut(&project, project.deliverables[0].id).unwrap_err();
    assert!(error.to_string().contains("transcript"));
}
