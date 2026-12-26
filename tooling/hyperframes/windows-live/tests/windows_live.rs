#![cfg(target_os = "windows")]
//! Real HyperFrames render through the Windows Driver Host sandbox
//! (AppContainer/LPAC + Job): sealed driver, Host-mediated Node tool, pinned
//! runtime closure with Chromium and FFmpeg, PNG frames in the granted output.
//! Then a video made of free scenes: one page written as code over footage, one
//! of Canvas objects, a dissolve and music, joined into one MP4.
use motionwright_domain::{
    Asset, CanvasNode, Change, CoordinateSpace, FreeSceneAsset, FreeSceneAuthor, FreeSceneEngine,
    FreeSceneFile, FreeSceneSource, NodeStyle, Project,
};
use motionwright_driver_hyperframes::{
    model::{
        self,
        web::{SOURCES, WebJobView, WebReceipt, WebState},
    },
    store,
};
use motionwright_web_scene::{Moments, compile_cut, compile_look};
use semwright_backend_api::{Context, ProvidedCapability, Provider};
use semwright_driver_host::DriverProvider;
use semwright_driver_sdk::Manifest;
use semwright_policy::FilesystemGrant;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

fn digest(path: &Path) -> String {
    hex::encode(Sha256::digest(std::fs::read(path).unwrap()))
}

/// The Host refuses executables whose DACL lets other principals change them.
/// One inherited owner entry over the whole tree keeps the sandbox grant that
/// the Host adds later; a per-file `/inheritance:r` would drop it.
fn harden(path: &Path) {
    let user = std::env::var("USERNAME").expect("Windows USERNAME");
    let principal = match std::env::var("USERDOMAIN") {
        Ok(domain) if !domain.is_empty() => format!(r"{domain}\{user}"),
        _ => user,
    };
    let inherit = if path.is_dir() { "(OI)(CI)(F)" } else { "(F)" };
    let status = std::process::Command::new("icacls")
        .arg(path)
        .arg("/inheritance:r")
        .arg("/grant:r")
        .arg(format!("{principal}:{inherit}"))
        .status()
        .expect("run icacls");
    assert!(status.success(), "executable DACL hardening must succeed");
}

fn grant(name: &str, path: &Path, write: bool) -> FilesystemGrant {
    FilesystemGrant {
        name: name.into(),
        path: store::canonical(path).unwrap(),
        read: true,
        write,
    }
}

fn manifest(executable: &Path, node_sha256: &str) -> Manifest {
    serde_json::from_value(json!({
        "manifest_version":1,"protocol":7,"id":"hyperframes","version":"0.1.0",
        "publisher":"motionwright","executable":executable,
        "sha256":digest(executable),
        "application":{"desktop_id":null,"process_names":["node"],
            "supported_versions":["HyperFrames 0.8.181 (owner installed)"]},
        "transport":"stdio_v1",
        "mounts":[
            {"root":"runtime","read_only":true,"execute":true},
            {"root":"project","read_only":false,"execute":false},
            {"root":"output","read_only":false,"execute":false}],
        "system_config":[],"secrets":[],
        "tools":[{"root":"hyperframes-node-tool","name":"hyperframes-node",
            "sha256":node_sha256,"mounts":["runtime","project","output"],
            "system_config":[],"dependencies":["hyperframes-node-child"],
            "windows_lpac":["registry_read","com_activation"]},
            {"root":"hyperframes-node-child-tool","name":"hyperframes-node-child",
            "sha256":node_sha256,"mounts":[],"system_config":[],"dependencies":[]}],
        "network":false,"nvidia_gpu":false,"loopback_port":null,
        "resources":{"open_files":512,"processes":256,"cpu_seconds":300,
            "operation_cpu_seconds":0,"address_space_bytes":4294967296u64,
            "file_size_bytes":1073741824u64},
        "request_timeout_ms":300000,
        "interfaces":{"dynamic_capabilities":false,"cooperative_cancellation":false,
            "events":false,"health":true,"progress":false,"artifacts":false,
            "native_refs":false,"host_tools":true}}))
    .expect("HyperFrames Windows manifest")
}

async fn call(
    provider: &DriverProvider,
    caps: &[ProvidedCapability],
    name: &str,
    args: Value,
) -> semwright_types::Result<Value> {
    let capability = caps
        .iter()
        .find(|cap| cap.descriptor.name == name)
        .unwrap_or_else(|| panic!("missing capability {name}"));
    Provider::execute(
        provider,
        &Context {
            session: "hyperframes-windows-live".into(),
            request_id: semwright_types::unique_id(),
            cancellation: CancellationToken::new(),
        },
        &capability.descriptor,
        &args,
    )
    .await
}

fn composition() -> Value {
    let clips = [
        (0, 30, 40, 40, 240, 120, "#E53935", 1000, 0),
        (0, 30, 100, 70, 120, 60, "#FFFFFF", 500, 1),
        (30, 60, 320, 180, 240, 120, "#1E88E5", 1000, 0),
        (30, 60, 380, 210, 120, 60, "#FFFFFF", 500, 1),
    ]
    .into_iter()
    .enumerate()
    .map(|(i, (start, end, x, y, width, height, fill, opacity, z))| {
        json!({"id":format!("node-{:032x}",i+1),"start_frame":start,
            "end_frame_exclusive":end,"x":x,"y":y,"width":width,"height":height,
            "fill":fill,"opacity_milli":opacity,"z_index":z})
    })
    .collect::<Vec<_>>();
    json!({"schema":"semwright.hyperframes.composition/1",
        "binding":{"project_resource":"project:00000000-0000-4000-8000-000000000001",
            "generation":"00000000-0000-4000-8000-000000000002",
            "revision":4,"deliverable_id":"00000000-0000-4000-8000-000000000003"},
        "width":640,"height":360,"fps":30,"frame_count":60,
        "background":"#101820","clips":clips})
}

/// Copy the attempt's own records (never the frames) for the workflow artifact.
fn keep_evidence(output: &Path) {
    let Some(target) = std::env::var_os("MOTIONWRIGHT_TEST_HYPERFRAMES_EVIDENCE") else {
        return;
    };
    let target = PathBuf::from(target);
    std::fs::create_dir_all(&target).unwrap();
    for attempt in std::fs::read_dir(output).into_iter().flatten().flatten() {
        for entry in std::fs::read_dir(attempt.path())
            .into_iter()
            .flatten()
            .flatten()
        {
            let path = entry.path();
            if path.is_file() {
                let name = format!(
                    "{}-{}",
                    attempt.file_name().to_string_lossy(),
                    entry.file_name().to_string_lossy()
                );
                let _ = std::fs::copy(&path, target.join(name.as_str()));
                // Small records and logs go to the job log too, so a failed
                // attempt can be read without downloading the artifact.
                if let Ok(bytes) = std::fs::read(&path)
                    && bytes.len() <= 16 * 1024
                {
                    println!(
                        "--- evidence {name} ({} bytes)\n{}",
                        bytes.len(),
                        String::from_utf8_lossy(&bytes)
                    );
                }
            }
        }
    }
}

/// The installed driver, connected through the Host with its own folders.
struct Live {
    provider: Arc<DriverProvider>,
    caps: Vec<ProvidedCapability>,
    lock_sha256: String,
    output: tempfile::TempDir,
    _kept: [tempfile::TempDir; 3],
}

async fn connect() -> Live {
    let runtime = PathBuf::from(
        std::env::var_os("MOTIONWRIGHT_TEST_HYPERFRAMES_RUNTIME").expect("runtime root env"),
    );
    let node = PathBuf::from(
        std::env::var_os("MOTIONWRIGHT_TEST_HYPERFRAMES_NODE").expect("Node tool env"),
    );
    harden(&node);
    harden(&runtime);
    let lock_sha256 = digest(&runtime.join("runtime-lock.json"));
    let binary = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    let output = tempfile::tempdir().unwrap();
    let state = tempfile::tempdir().unwrap();
    let executable = binary.path().join("semwright-hyperframes-driver.exe");
    std::fs::copy(
        PathBuf::from(
            std::env::var_os("MOTIONWRIGHT_TEST_HYPERFRAMES_DRIVER").expect("driver binary env"),
        ),
        &executable,
    )
    .unwrap();
    harden(&executable);
    // The CLI child runs from its own sealed copy of the same Node: a Windows Host tool
    // cannot read or start its own image.
    let node_child = binary.path().join("hyperframes-node-child.exe");
    std::fs::copy(&node, &node_child).unwrap();
    harden(&node_child);

    let grants = vec![
        grant("project", project.path(), true),
        grant("output", output.path(), true),
        grant("runtime", &runtime, false),
        grant("hyperframes-node-tool", &node, false),
        grant("hyperframes-node-child-tool", &node_child, false),
    ];
    let helper = std::env::current_exe().expect("current test executable");
    let provider = DriverProvider::connect(
        manifest(&executable, &digest(&node)),
        state.path(),
        &helper,
        &grants,
        false,
    )
    .await
    .expect("Windows Driver Host connection");
    let caps = Provider::capabilities(provider.as_ref()).await.unwrap();
    Live {
        provider,
        caps,
        lock_sha256,
        output,
        _kept: [binary, project, state],
    }
}

#[tokio::test]
#[ignore = "requires the pinned HyperFrames runtime closure on a Windows host"]
async fn real_hyperframes_render_runs_inside_windows_sandbox() {
    let Live {
        provider,
        caps,
        lock_sha256,
        output,
        _kept,
    } = connect().await;
    let doctor = call(
        provider.as_ref(),
        &caps,
        "driver.hyperframes.doctor",
        json!({"runtime_lock_sha256":lock_sha256}),
    )
    .await
    .expect("doctor");
    println!("doctor: {doctor:#}");
    assert_eq!(doctor["runtime_lock_sha256"], lock_sha256);

    let composition = composition();
    let expected = model::compile(&serde_json::from_value(composition.clone()).unwrap())
        .unwrap()
        .inventory();
    let applied = call(
        provider.as_ref(),
        &caps,
        "driver.hyperframes.project.apply",
        json!({"composition":composition,"expected_fingerprint":null,"dry_run":false}),
    )
    .await
    .expect("apply");
    assert_eq!(applied["source"], serde_json::to_value(&expected).unwrap());

    let attempt = format!("windows-live-{}", &expected.fingerprint[..16]);
    let started = call(
        provider.as_ref(),
        &caps,
        "driver.hyperframes.render.start",
        json!({"fingerprint":expected.fingerprint,"runtime_lock_sha256":lock_sha256,
            "attempt_id":attempt}),
    )
    .await
    .expect("render start");
    let job = started["job_ref"].as_str().unwrap().to_owned();
    let deadline = Instant::now() + Duration::from_secs(360);
    let terminal = loop {
        assert!(Instant::now() < deadline, "HyperFrames job deadline");
        let status = call(
            provider.as_ref(),
            &caps,
            "driver.hyperframes.render.status",
            json!({"job_ref":job}),
        )
        .await;
        match status {
            Ok(status) if status["state"] == "running" || status["state"] == "cancelling" => {
                tokio::time::sleep(Duration::from_secs(1)).await
            }
            other => break other,
        }
    };
    keep_evidence(output.path());
    println!("terminal: {terminal:#?}");
    let terminal = terminal.expect("render status");
    assert_eq!(terminal["state"], "succeeded", "terminal: {terminal:#}");
    let frames = std::fs::read_dir(
        output
            .path()
            .join(format!("render-{attempt}"))
            .join("frames"),
    )
    .unwrap()
    .count();
    assert_eq!(frames, 60, "one PNG per frame");
    Provider::shutdown(provider.as_ref()).await.unwrap();
}

fn text_scene(footage: Uuid) -> FreeSceneSource {
    FreeSceneSource {
        engine: FreeSceneEngine::Html,
        entry: "index.html".into(),
        files: vec![FreeSceneFile {
            path: "index.html".into(),
            text: r##"<!doctype html><html><head><style>
  body { display: grid; place-items: center; background: #101820; }
  video { position: absolute; left: 0; top: 0; width: 1920px; height: 400px; object-fit: cover; }
  h1 { color: #F2F4F3; font-size: 160px; }
</style></head><body><video src="media/clip.mp4" data-start="0" data-duration="1" muted playsinline></video><h1 id="title">Made on Windows</h1><script>
  mw.animate("#title", { opacity: [0, 1], transform: ["translateY(90px)", "none"] }, { at: 0, duration: 0.6 });
</script></body></html>"##
                .into(),
        }],
        assets: vec![FreeSceneAsset {
            path: "media/clip.mp4".into(),
            asset_id: footage,
        }],
        parts: Vec::new(),
        controls: Vec::new(),
    }
}

fn square() -> CanvasNode {
    CanvasNode {
        id: Uuid::now_v7(),
        name: "Square".into(),
        kind: "rectangle".into(),
        parent_id: None,
        x: 760.0,
        y: 340.0,
        width: 400.0,
        height: 400.0,
        rotation_deg: 0.0,
        opacity: 1.0,
        text: None,
        coordinate_space: CoordinateSpace::ProjectPixels,
        z_index: 1,
        style: NodeStyle {
            fill: Some("#E9A23B".into()),
            ..NodeStyle::default()
        },
        relations: Vec::new(),
        property_locks: Default::default(),
        keyframes: Vec::new(),
    }
}

/// Two seconds of a quiet 440 Hz tone, as a 48 kHz mono WAV file.
fn tone() -> Vec<u8> {
    let samples = (0..96_000).flat_map(|index| {
        let angle = f64::from(index) * 440.0 * std::f64::consts::TAU / 48_000.0;
        ((angle.sin() * 6_000.0) as i16).to_le_bytes()
    });
    let data = samples.collect::<Vec<u8>>();
    let size = data.len() as u32;
    let mut wav = b"RIFF".to_vec();
    wav.extend((36 + size).to_le_bytes());
    wav.extend(b"WAVEfmt ");
    wav.extend(16u32.to_le_bytes());
    for value in [1u16, 1] {
        wav.extend(value.to_le_bytes());
    }
    wav.extend(48_000u32.to_le_bytes());
    wav.extend(96_000u32.to_le_bytes());
    for value in [2u16, 16] {
        wav.extend(value.to_le_bytes());
    }
    wav.extend(b"data");
    wav.extend(size.to_le_bytes());
    wav.extend(data);
    wav
}

/// One second of a moving test picture, made with the runtime's own FFmpeg.
fn footage(path: &Path) {
    let runtime = std::env::var_os("MOTIONWRIGHT_TEST_HYPERFRAMES_RUNTIME").unwrap();
    let ffmpeg = Path::new(&runtime).join("tools").join("ffmpeg.exe");
    let made = std::process::Command::new(ffmpeg)
        .args(["-v", "error", "-nostdin", "-f", "lavfi", "-i"])
        .arg("testsrc2=size=640x360:rate=30:duration=1")
        .args(["-c:v", "libx264", "-pix_fmt", "yuv420p"])
        .arg(path)
        .status()
        .expect("run FFmpeg");
    assert!(made.success(), "the test footage must be made");
}

fn film(music_sha256: &str, footage_sha256: &str) -> Project {
    let mut project = Project::new("Windows").unwrap();
    let (music, clip) = (Uuid::now_v7(), Uuid::now_v7());
    let mut change = |change: Change| project.apply_change(&change).unwrap();
    for (id, name, media_type, sha256) in [
        (music, "tone.wav", "audio/wav", music_sha256),
        (clip, "clip.mp4", "video/mp4", footage_sha256),
    ] {
        change(Change::AddAsset {
            asset: Asset {
                id,
                name: name.into(),
                media_type: media_type.into(),
                content_sha256: Some(sha256.into()),
                source_revision: None,
            },
        });
    }
    for name in ["Words", "Objects"] {
        change(Change::AddScene {
            name: name.into(),
            objective: String::new(),
            duration_seconds: 1,
        });
    }
    let (words, objects) = (project.scenes[0].id, project.scenes[1].id);
    let profile = project.deliverables[0].id;
    let mut change = |change: Change| project.apply_change(&change).unwrap();
    change(Change::SetFreeSceneSource {
        scene_id: words,
        author: FreeSceneAuthor::Person,
        note: String::new(),
        source: Box::new(text_scene(clip)),
    });
    change(Change::AddCanvasNode {
        scene_id: objects,
        node: square(),
    });
    let recipe = json!({
        "schema": "motionwright.delivery-recipe/1", "scene_intents": [],
        "original_mix": {
            "music_asset_id": music, "sfx_asset_id": null,
            "sfx_gain_db": 0.0, "duck_attenuation_db": 0.0,
            "duck_attack_samples": 1, "duck_release_samples": 1,
            "music_envelope": {"muted": false, "fade_in_samples": 4800, "fade_out_samples": 4800}},
        "mlt_dissolve": {"outgoing_scene_id": words, "incoming_scene_id": objects,
            "duration_frames": 10, "mode": "hold_outgoing_last_frame"}});
    change(Change::SetDeliveryRecipe {
        deliverable_profile_id: profile,
        recipe: Some(serde_json::from_value(recipe).unwrap()),
    });
    project
}

/// Does one piece of web work and copies what it made into the evidence.
async fn make(live: &Live, work: &str, directory: &str, manifest: &str) -> WebJobView {
    let folder = store::join_relative(live.output.path(), SOURCES).join(directory);
    let fingerprint = directory.strip_prefix(&format!("{work}-")).unwrap();
    let began = Instant::now();
    let started = call(
        live.provider.as_ref(),
        &live.caps,
        "driver.hyperframes.web.start",
        json!({"work":work,"fingerprint":fingerprint,
            "manifest_sha256":digest(&folder.join(manifest)),
            "runtime_lock_sha256":live.lock_sha256,
            "attempt_id":format!("{work}-{}", &fingerprint[..16])}),
    )
    .await
    .expect("web work start");
    let mut view: WebJobView = serde_json::from_value(started).unwrap();
    while view.state == WebState::Running {
        assert!(
            began.elapsed() < Duration::from_secs(900),
            "{work} deadline: {view:?}"
        );
        tokio::time::sleep(Duration::from_secs(1)).await;
        let status = call(
            live.provider.as_ref(),
            &live.caps,
            "driver.hyperframes.web.status",
            json!({"job_ref":view.job_ref}),
        )
        .await
        .expect("web work status");
        view = serde_json::from_value(status).unwrap();
    }
    println!("{work} after {:.1?}: {view:#?}", began.elapsed());
    if let Some(receipt) = &view.receipt
        && let Some(target) = std::env::var_os("MOTIONWRIGHT_TEST_HYPERFRAMES_EVIDENCE")
    {
        std::fs::create_dir_all(&target).unwrap();
        let made = store::join_relative(live.output.path(), view.directory.as_deref().unwrap());
        for file in &receipt.files {
            let name = format!("{work}-{}-{}", &fingerprint[..8], file.path);
            std::fs::copy(made.join(&file.path), Path::new(&target).join(name)).unwrap();
        }
    }
    view
}

fn finished(view: WebJobView) -> WebReceipt {
    assert_eq!(view.state, WebState::Succeeded, "{:?}", view.problem);
    view.receipt.unwrap()
}

#[tokio::test]
#[ignore = "requires the pinned HyperFrames runtime closure on a Windows host"]
async fn free_scenes_become_one_video_inside_windows_sandbox() {
    let live = connect().await;
    let sources = store::join_relative(live.output.path(), SOURCES);
    std::fs::create_dir_all(&sources).unwrap();
    let music = live.output.path().join("tone.wav");
    std::fs::write(&music, tone()).unwrap();
    let clip = live.output.path().join("clip.mp4");
    footage(&clip);
    let (music_sha256, clip_sha256) = (digest(&music), digest(&clip));
    let project = film(&music_sha256, &clip_sha256);
    let open =
        |sha256: &str| std::fs::File::open(if sha256 == clip_sha256 { &clip } else { &music });
    let profile = project.deliverables[0].id;

    let look = compile_look(&project, profile, project.scenes[0].id, Moments::Even(2)).unwrap();
    look.write(&sources, open).unwrap();
    let cut = compile_cut(&project, profile).unwrap();
    cut.write(&sources, open).unwrap();
    // All of this is made before any of it is judged, so one run tells everything.
    let seen = make(&live, "look", &look.directory(), "motionwright-look.json").await;
    let mut clips = Vec::new();
    for scene in &cut.scenes {
        let directory = scene.directory();
        clips.push(make(&live, "scene", &directory, "motionwright-scene.json").await);
    }
    let receipt = finished(seen);
    assert_eq!((receipt.files.len(), receipt.problems.len()), (2, 0));
    for clip in clips {
        assert_eq!(finished(clip).frames, 30);
    }

    let video = make(
        &live,
        "cut",
        &cut.directory().unwrap(),
        "motionwright-cut.json",
    )
    .await;
    let receipt = finished(video);
    assert_eq!((receipt.frames, receipt.has_sound), (60, true));
    assert_eq!(receipt.files.len(), 1, "one finished video");
    Provider::shutdown(live.provider.as_ref()).await.unwrap();
}
