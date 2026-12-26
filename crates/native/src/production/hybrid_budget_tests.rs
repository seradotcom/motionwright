// These exercise the real StudioService, SQLite root and production dispatch
// boundary. The local CLI is only a transport witness. No test creates native
// render evidence or establishes Host/runtime/G2/human acceptance.
use motionwright_domain::{
    BlendMode, CanvasNode, Change, CoordinateSpace, NodeStyle, RationalTime,
};
use motionwright_service::VoiceImportMetadata;
use semwright_motion_authoring::{Archetype, NarrativeRole};
use semwright_native_sdk::types::{Execution, InvocationProvenance};
use std::{
    collections::BTreeSet,
    os::unix::fs::PermissionsExt,
    sync::atomic::{AtomicBool, Ordering},
};

struct Fixture {
    directory: tempfile::TempDir,
    service: StudioService,
    project: Project,
    options: FilmBuildOptions,
    deliverable: Uuid,
    connection: ProductionConnection,
}

fn change(service: &StudioService, project: &mut Project, label: &str, change: Change) {
    *project = service
        .apply(project.id, &project.stamp(), label, &change)
        .unwrap()
        .project;
}

fn original_test_wave(path: &Path, samples: u32) {
    let mut bytes = Vec::new();
    bytes.extend_from_slice(b"RIFF");
    bytes.extend_from_slice(&(samples * 4 + 36).to_le_bytes());
    bytes.extend_from_slice(b"WAVEfmt ");
    bytes.extend_from_slice(&16_u32.to_le_bytes());
    bytes.extend_from_slice(&1_u16.to_le_bytes());
    bytes.extend_from_slice(&2_u16.to_le_bytes());
    bytes.extend_from_slice(&48_000_u32.to_le_bytes());
    bytes.extend_from_slice(&192_000_u32.to_le_bytes());
    bytes.extend_from_slice(&4_u16.to_le_bytes());
    bytes.extend_from_slice(&16_u16.to_le_bytes());
    bytes.extend_from_slice(b"data");
    bytes.extend_from_slice(&(samples * 4).to_le_bytes());
    bytes.resize(44 + samples as usize * 4, 0);
    fs::write(path, bytes).unwrap();
}

fn connection(directory: &Path, resource: String) -> ProductionConnection {
    let executable = directory.join("hybrid-transport-witness");
    let socket = directory.join("broker.sock");
    let session_file = directory.join("session.json");
    let output_root = directory.join("native-output");
    fs::create_dir(&output_root).unwrap();
    fs::write(&socket, b"").unwrap();
    fs::write(&session_file, b"{}").unwrap();
    let mut script = String::from("#!/bin/sh\ncase \"$7\" in\n");
    for (command, provider) in [
        ("driver.motion-canvas.render.start", "driver:motion-canvas"),
        (
            "driver.manim-community.static.render.start",
            "driver:manim-community",
        ),
        (
            "driver.manim-community.editable.render.start",
            "driver:manim-community",
        ),
        ("driver.mlt-video.frames.encode", "driver:mlt-video"),
    ] {
        let envelope = Envelope {
            ok: true,
            request_id: "budget-transport-witness".into(),
            command: command.into(),
            data: Some(json!({"job_ref":"test-only-native-job","state":"queued"})),
            error: None,
            execution: Execution {
                backend: provider.into(),
                duration_ms: 1,
                policy_decision: "allow".into(),
                fallbacks_attempted: vec![],
                dry_run: false,
                provenance: Some(InvocationProvenance {
                    provider: provider.into(),
                    source: SourceKind::Driver,
                    provider_version: "test".into(),
                    capability_version: "test".into(),
                    descriptor_sha256: "ad".repeat(32),
                    untrusted_metadata: false,
                    catalog_revision: 1,
                    execution_provider: Some(provider.into()),
                    provider_generation: Some(1),
                }),
                route_level: None,
                fidelity: None,
            },
            warnings: vec![],
        };
        let encoded = serde_json::to_string(&envelope)
            .unwrap()
            .replace('\'', "'\\''");
        script.push_str(&format!("  {command}) printf '%s\\n' '{encoded}' ;;\n"));
    }
    script.push_str("  *) exit 2 ;;\nesac\n");
    fs::write(&executable, script).unwrap();
    for (path, mode) in [
        (&executable, 0o700),
        (&socket, 0o600),
        (&session_file, 0o600),
        (&output_root, 0o700),
    ] {
        fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
    }
    ProductionConnection {
        schema: CONNECTION_SCHEMA.into(),
        executable_sha256: sha256_file(&executable).unwrap(),
        executable,
        socket,
        session_file,
        output_root,
        resource,
    }
}

fn fixture() -> Fixture {
    use RendererKind::{ManimCommunity, MotionCanvas};
    fixture_with_layout(&[MotionCanvas, ManimCommunity, MotionCanvas], 2)
}

fn fixture_with_layout(layout: &[RendererKind], scene_seconds: i64) -> Fixture {
    let directory = tempfile::tempdir().unwrap();
    let service = StudioService::open(directory.path().join("hybrid.sqlite3")).unwrap();
    let mut project = service
        .create_project("Hybrid root accounting fixture")
        .unwrap();
    let mut visual_language = project.visual_language.clone();
    for token in &mut visual_language.palette {
        if token.name.eq_ignore_ascii_case("background")
            || token.name.eq_ignore_ascii_case("surface")
        {
            token.name.make_ascii_lowercase();
            token.value = "#000000".into();
        }
    }
    change(
        &service,
        &mut project,
        "fixture-matte",
        Change::SetVisualLanguage { visual_language },
    );
    for (index, renderer) in layout.iter().cloned().enumerate() {
        change(
            &service,
            &mut project,
            &format!("fixture-scene-{index}"),
            Change::AddScene {
                name: format!("Contribution {index}"),
                objective: "Budget-bound native accounting fixture".into(),
                duration_seconds: scene_seconds,
            },
        );
        let scene_id = project.scenes.last().unwrap().id;
        if renderer != RendererKind::MotionCanvas {
            change(
                &service,
                &mut project,
                &format!("fixture-static-manim-{index}"),
                Change::SetSceneRenderer { scene_id, renderer },
            );
        }
        let node = CanvasNode {
            id: Uuid::now_v7(),
            name: format!("Rectangle {index}"),
            kind: "rectangle".into(),
            parent_id: None,
            x: 400.0 + (index % 3) as f64 * 350.0,
            y: 420.0,
            width: 180.0,
            height: 140.0,
            rotation_deg: 0.0,
            opacity: 1.0,
            text: None,
            coordinate_space: CoordinateSpace::ProjectPixels,
            z_index: 0,
            style: NodeStyle {
                fill: Some(["#FF0000", "#00FF00", "#0000FF"][index % 3].into()),
                stroke: None,
                stroke_width: 0.0,
                font_family: None,
                font_size: None,
                font_weight: None,
                line_height: None,
                blend_mode: BlendMode::Normal,
            },
            relations: vec![],
            property_locks: BTreeSet::new(),
            keyframes: vec![],
        };
        change(
            &service,
            &mut project,
            &format!("fixture-node-{index}"),
            Change::AddCanvasNode { scene_id, node },
        );
    }
    let wav = directory.path().join("synthetic-test-only-original.wav");
    original_test_wave(
        &wav,
        u32::try_from(48_000 * scene_seconds * layout.len() as i64).unwrap(),
    );
    project = service
        .import_voice_file(
            project.id,
            &project.stamp(),
            "fixture-voice",
            &wav,
            VoiceImportMetadata {
                name: "test-only.wav".into(),
                media_type: "audio/wav".into(),
                label: "Synthetic test input; no production acceptance".into(),
            },
        )
        .unwrap()
        .project;
    let mut profile = project
        .deliverables
        .iter()
        .find(|row| row.name == "Master 16:9")
        .unwrap()
        .clone();
    let deliverable = profile.id;
    profile.width = 1920;
    profile.height = 1080;
    profile.frame_rate = RationalTime::new(30, 1).unwrap();
    profile.voice_track_id = Some(project.audio.voice_tracks[0].id);
    profile.captions = false;
    profile.burn_in_captions = false;
    change(
        &service,
        &mut project,
        "fixture-master",
        Change::UpsertDeliverable { profile },
    );
    let options = FilmBuildOptions {
        frame_rate: Rate::new(30, 1).unwrap(),
        font_family: crate::film::MOTION_CANVAS_FONT_FAMILY.into(),
        mono_font_family: crate::film::MOTION_CANVAS_MONO_FONT_FAMILY.into(),
        scene_intents: project
            .scenes
            .iter()
            .map(|scene| crate::film::SceneFilmIntent {
                scene_id: scene.id,
                role: NarrativeRole::Evidence,
                archetype: Archetype::Statement,
            })
            .collect(),
    };
    let connection = connection(directory.path(), project.resource_key());
    Fixture {
        directory,
        service,
        project,
        options,
        deliverable,
        connection,
    }
}

fn motion_args() -> Value {
    json!({"expected_fingerprint":"a".repeat(64),"profile":{
        "first_frame":0,"end_frame_exclusive":60,"scale":"full","transparent":false,"timeout_ms":300_000}})
}
fn original_scope(f: &Fixture) -> (ProductionCoordinator, ProductionCoordinator) {
    let owner = ProductionCoordinator::new(f.service.clone(), f.connection.clone()).unwrap();
    let scoped = owner
        .with_native_hybrid_scope(f.project.id, &f.project.stamp(), f.deliverable, &f.options)
        .unwrap();
    (owner, scoped)
}
fn test_mlt_scope(scoped: &ProductionCoordinator) -> ProductionCoordinator {
    let mut continuation = scoped.clone();
    let mut encodes = BTreeMap::new();
    for index in [0, 2] {
        encodes.insert(
            format!("test-only-{index}/artifact-manifest.json"),
            MltEncodeBudget {
                manifest_sha256: "a".repeat(64),
                frames: 60,
                output_path: format!(
                    "{}-mc-{index}.mkv",
                    scoped.active_hybrid_budget.as_ref().unwrap().plan.namespace
                ),
                max_bytes: MEDIA_MAX_BYTES,
            },
        );
    }
    continuation.active_hybrid_budget.as_mut().unwrap().phase =
        HybridPhase::Mlt(HybridMltBinding {
            held_frame: None,
            source_paths: encodes
                .values()
                .map(|row| row.output_path.clone())
                .chain(["test-only-original-manim.mp4".into()])
                .collect(),
            encodes,
        });
    continuation
}

#[test]
fn hybrid_root_reserves_all_real_frame_passes_and_original_observations_before_effects() {
    let f = fixture();
    let (_, scoped) = original_scope(&f);
    let root = scoped.active_hybrid_budget.as_ref().unwrap();
    let stored = f
        .service
        .root_operation_budget(f.project.id, root.root.root_id)
        .unwrap();
    assert_eq!(stored.spent, RootBudgetUnits::default());
    assert_eq!(stored.limits.render_frames, 660); // 120+60+120+180+180, no fake third encode.
    assert_eq!(stored.limits.model_calls, 0);
    assert!(
        f.service
            .production_receipts(f.project.id, 10)
            .unwrap()
            .is_empty()
    );
    assert_eq!(scoped.client.execute_calls.load(Ordering::SeqCst), 0);
    let mut bytes = serde_json::to_vec_pretty(&f.project).unwrap();
    bytes.push(b'\n');
    assert_eq!(root.plan.project_sha256, hex::encode(Sha256::digest(bytes)));
    assert_eq!(
        root.plan.source_plan["contributions"][1]["renderer"],
        "manim_static"
    );
    assert_eq!(
        root.plan.source_plan["contributions"][2]["output_start_frame"],
        120
    );

    let mc = root
        .units_for("driver.motion-canvas.render.start", &motion_args(), true)
        .unwrap();
    let manim_args = json!({"plan":root.plan.manim_plan,"profile":root.plan.manim_profile});
    let manim = root
        .units_for(
            "driver.manim-community.static.render.start",
            &manim_args,
            true,
        )
        .unwrap();
    let continued = test_mlt_scope(&scoped);
    let mlt = continued.active_hybrid_budget.as_ref().unwrap();
    let encode = mlt.units_for("driver.mlt-video.frames.encode", &json!({
        "root":"output","manifest_path":"test-only-0/artifact-manifest.json",
        "expected_manifest_sha256":"a".repeat(64),"output_path":format!("{}-mc-0.mkv", root.plan.namespace),
        "max_bytes":MEDIA_MAX_BYTES}), true).unwrap();
    let timeline = mlt
        .units_for(
            "driver.mlt-video.render.start",
            &json!({
        "profile":"lossless-video-only","output":format!("{}-visual.mkv", root.plan.namespace)}),
            true,
        )
        .unwrap();
    let import = mlt
        .units_for(
            "driver.mlt-video.asset.import",
            &json!({
                "kind":"file", "root":"output", "path":format!("{}-mc-0.mkv", root.plan.namespace),
            }),
            true,
        )
        .unwrap();
    assert_eq!(import.render_frames, 0);
    assert_eq!(import.output_bytes, mlt_import_output_bytes().unwrap());
    let mux = mlt.units_for("driver.mlt-video.av.mux", &json!({
        "video_root":"output","video_path":format!("{}-visual.mkv", root.plan.namespace),
        "audio_root":"output","audio_path":format!("{}-source.wav", root.plan.namespace),
        "audio_sha256":root.plan.source_audio_sha256,"output_path":format!("{}-master.mp4", root.plan.namespace),
        "frame_count":180,"width":1920,"height":1080,"fps_num":30,"fps_den":1,
        "sample_rate":48_000,"channels":2,"profile":"h264-aac-mp4","max_bytes":MASTER_MAX_BYTES}), true).unwrap();
    assert!(
        encode.output_bytes > MEDIA_MAX_BYTES,
        "FFV1 includes its complete original PNG observation"
    );
    assert!(timeline.output_bytes > MLT_MASTER_MAX_BYTES);
    assert!(
        mux.output_bytes > MASTER_MAX_BYTES * 2,
        "MP4, decoded PCM and original PNG observation all count"
    );
    assert_eq!(
        2 * mc.render_frames
            + manim.render_frames
            + 2 * encode.render_frames
            + timeline.render_frames
            + mux.render_frames,
        stored.limits.render_frames
    );
    assert!(
        2 * mc.output_bytes
            + manim.output_bytes
            + 2 * encode.output_bytes
            + 3 * import.output_bytes
            + timeline.output_bytes
            + mux.output_bytes
            <= stored.limits.output_bytes
    );
    assert_eq!(f.service.project(f.project.id).unwrap(), f.project);
}

#[test]
fn sdk_owned_original_roles_are_reserved_even_with_one_byte_or_no_media_publication() {
    // SDK import roster: two complete copies of 256MiB+sentinel, 1MiB JSON,
    // one four-member probe and one three-member Host call, plus the bounded
    // nine-member manifest, failure receipt and ten-role workspace document.
    // This command publishes no rendered media and still consumes disk credit.
    assert_eq!(mlt_import_output_bytes().unwrap(), 541_059_490);
    let one_byte = mlt_encode_output_bytes(1920, 1080, 60, "original.mkv", 1).unwrap();
    let full = mlt_encode_output_bytes(
        1920,
        1080,
        60,
        "original.mkv",
        native_observation::MAX_VIDEO_ARTIFACT_BYTES,
    )
    .unwrap();
    assert_eq!(
        full - one_byte,
        native_observation::MAX_VIDEO_ARTIFACT_BYTES - 1
    );
    assert!(
        one_byte
            > 2 * native_observation::MAX_VIDEO_ARTIFACT_BYTES
                + native_observation::MAX_STAGED_SOURCE_BYTES
    );
    let observation = native_observation::observation_budget(1920, 1080, 60).unwrap();
    assert!(
        one_byte
            > 2 * native_observation::MAX_VIDEO_ARTIFACT_BYTES
                + native_observation::MAX_STAGED_SOURCE_BYTES
                + 2 * 61 * observation.png_bytes_upper_bound
    );
    // Eighteen seconds keep sixteen PNGs, so they need less than two seconds do.
    let long = mlt_encode_output_bytes(1920, 1080, 540, "original.mkv", 1).unwrap();
    assert!(long > 2 * 17 * observation.png_bytes_upper_bound);
    assert!(long < one_byte);
    assert!(
        mlt_encode_output_bytes(
            1920,
            1080,
            60,
            "original.mkv",
            native_observation::MAX_VIDEO_ARTIFACT_BYTES + 1
        )
        .is_err()
    );
    assert!(mlt_timeline_output_bytes(1920, 1080, 60, u64::MAX, "original.mkv").is_err());
    assert!(mlt_mux_output_bytes(1920, 1080, 60, &"x".repeat(4097), MASTER_MAX_BYTES).is_err());
}

#[tokio::test]
async fn hybrid_reuses_one_sqlite_root_across_actual_mc_manim_and_mlt_dispatch_boundaries() {
    let f = fixture();
    let (owner, scoped) = original_scope(&f);
    let root_id = scoped.active_hybrid_budget.as_ref().unwrap().root.root_id;
    let motion_scope = scoped
        .with_motion_scene_boundary_scope(
            &f.project,
            f.deliverable,
            &f.options,
            &[f.project.scenes[0].id, f.project.scenes[2].id],
        )
        .unwrap();
    assert!(motion_scope.active_motion_budget.is_none());
    assert_eq!(
        motion_scope
            .active_hybrid_budget
            .as_ref()
            .unwrap()
            .root
            .root_id,
        root_id
    );
    let first = motion_scope
        .execute(
            f.project.id,
            &f.project.stamp(),
            "test-hybrid-mc-start",
            "driver.motion-canvas.render.start",
            motion_args(),
            true,
        )
        .await
        .unwrap();
    assert_eq!(first["replayed"], false);
    let original = f
        .service
        .root_operation_budget(f.project.id, root_id)
        .unwrap();
    assert_eq!(original.spent.render_frames, 60);
    assert_eq!(original.spent.attempts, 1);
    let replay = motion_scope
        .execute(
            f.project.id,
            &f.project.stamp(),
            "test-hybrid-mc-start",
            "driver.motion-canvas.render.start",
            motion_args(),
            true,
        )
        .await
        .unwrap();
    assert_eq!(replay["replayed"], true);
    assert_eq!(
        f.service
            .root_operation_budget(f.project.id, root_id)
            .unwrap(),
        original
    );

    let manim_scope = scoped
        .with_scene_without_film_options(
            &f.project,
            f.project.scenes[1].id,
            RendererKind::ManimCommunity,
        )
        .unwrap();
    let original_plan = &scoped.active_hybrid_budget.as_ref().unwrap().plan;
    manim_scope
        .execute(
            f.project.id,
            &f.project.stamp(),
            "test-hybrid-manim-start",
            "driver.manim-community.static.render.start",
            json!({"plan":original_plan.manim_plan,"profile":original_plan.manim_profile}),
            true,
        )
        .await
        .unwrap();
    let continued = test_mlt_scope(&scoped);
    continued.execute(f.project.id, &f.project.stamp(), "test-hybrid-encode",
        "driver.mlt-video.frames.encode", json!({"root":"output",
            "manifest_path":"test-only-0/artifact-manifest.json","expected_manifest_sha256":"a".repeat(64),
            "output_path":format!("{}-mc-0.mkv", original_plan.namespace),"max_bytes":MEDIA_MAX_BYTES}), true).await.unwrap();
    let debited = f
        .service
        .root_operation_budget(f.project.id, root_id)
        .unwrap();
    assert_eq!(debited.spent.attempts, 3);
    assert_eq!(debited.spent.render_frames, 180);
    assert_eq!(scoped.client.execute_calls.load(Ordering::SeqCst), 3);
    let receipts = f.service.production_receipts(f.project.id, 20).unwrap();
    assert_eq!(receipts.len(), 6);
    assert!(
        owner
            .execute(
                f.project.id,
                &f.project.stamp(),
                "unscoped-native-side-door",
                "driver.motion-canvas.render.start",
                motion_args(),
                true
            )
            .await
            .is_err()
    );
    assert_eq!(scoped.client.execute_calls.load(Ordering::SeqCst), 3);
    assert_eq!(
        f.service
            .root_operation_budget(f.project.id, root_id)
            .unwrap(),
        debited
    );
    assert_eq!(
        f.service.production_receipts(f.project.id, 20).unwrap(),
        receipts
    );
}

#[test]
fn an_existing_mc_root_cannot_be_replaced_by_a_hybrid_label_or_larger_limits() {
    let f = fixture();
    let owner = ProductionCoordinator::new(f.service.clone(), f.connection.clone()).unwrap();
    let existing = owner
        .with_motion_scene_boundary_scope(
            &f.project,
            f.deliverable,
            &f.options,
            &[f.project.scenes[0].id, f.project.scenes[2].id],
        )
        .unwrap();
    let scope = existing.active_motion_budget.as_ref().unwrap();
    assert_eq!(
        scope.mlt_route, None,
        "The existing all_motion guard remains intact"
    );
    let before = f
        .service
        .root_operation_budget(f.project.id, scope.root_id)
        .unwrap();
    assert!(
        owner
            .with_native_hybrid_scope(f.project.id, &f.project.stamp(), f.deliverable, &f.options)
            .is_err()
    );
    let fresh = ProductionCoordinator::new(f.service.clone(), f.connection.clone()).unwrap();
    assert!(
        fresh
            .with_native_hybrid_scope(f.project.id, &f.project.stamp(), f.deliverable, &f.options)
            .is_err()
    );
    assert_eq!(
        f.service
            .root_operation_budget(f.project.id, scope.root_id)
            .unwrap(),
        before
    );
    assert!(
        f.service
            .production_receipts(f.project.id, 10)
            .unwrap()
            .is_empty()
    );
    assert_eq!(existing.client.execute_calls.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn hybrid_unknown_keeps_spent_capacity_and_original_receipts_after_process_reopen() {
    let mut f = fixture();
    fs::write(&f.connection.executable, "#!/bin/sh\nprintf '{not-json'\n").unwrap();
    f.connection.executable_sha256 = sha256_file(&f.connection.executable).unwrap();
    let (owner, scoped) = original_scope(&f);
    let root_id = scoped.active_hybrid_budget.as_ref().unwrap().root.root_id;
    let error = scoped
        .execute(
            f.project.id,
            &f.project.stamp(),
            "hybrid-unknown-original",
            "driver.motion-canvas.render.start",
            motion_args(),
            true,
        )
        .await
        .unwrap_err();
    assert!(!error.outcome_known);
    let spent = f
        .service
        .root_operation_budget(f.project.id, root_id)
        .unwrap();
    assert_eq!(spent.spent.render_frames, 60);
    let receipts = f.service.production_receipts(f.project.id, 20).unwrap();
    assert!(receipts.iter().any(|row| row.stage == "outcome_unknown"));
    let second = scoped
        .execute(
            f.project.id,
            &f.project.stamp(),
            "hybrid-unknown-original",
            "driver.motion-canvas.render.start",
            motion_args(),
            true,
        )
        .await
        .unwrap_err();
    assert!(!second.outcome_known);
    assert!(
        scoped
            .execute(
                f.project.id,
                &f.project.stamp(),
                "renamed-hybrid-unknown",
                "driver.motion-canvas.render.start",
                motion_args(),
                true
            )
            .await
            .is_err()
    );
    assert_eq!(scoped.client.execute_calls.load(Ordering::SeqCst), 1);
    drop(scoped);
    drop(owner);
    drop(f.service);
    let reopened = StudioService::open(f.directory.path().join("hybrid.sqlite3")).unwrap();
    let fresh = ProductionCoordinator::new(reopened.clone(), f.connection).unwrap();
    assert!(
        fresh
            .with_native_hybrid_scope(f.project.id, &f.project.stamp(), f.deliverable, &f.options)
            .is_err()
    );
    assert_eq!(
        reopened
            .root_operation_budget(f.project.id, root_id)
            .unwrap(),
        spent
    );
    assert_eq!(
        reopened.production_receipts(f.project.id, 20).unwrap(),
        receipts
    );
    assert_eq!(fresh.client.execute_calls.load(Ordering::SeqCst), 0);
}

#[test]
fn hybrid_receipt_review_recovers_the_original_mux_after_reopen() {
    let f = fixture();
    let expected = f.project.stamp();
    let prefix =
        hybrid_request_prefix(&project_digest(&f.project).unwrap(), f.deliverable).unwrap();
    let command = "driver.mlt-video.av.mux";
    let append = |service: &StudioService, request_id: &str, stage: &str| {
        service
            .append_production_receipt(ProductionReceiptInput {
                project_id: f.project.id,
                generation: f.project.generation,
                revision: f.project.revision,
                request_id: request_id.to_owned(),
                request_sha256: request_digest(command, &json!({})).unwrap(),
                command: command.into(),
                stage: stage.into(),
                payload: json!({"mutation":true}),
            })
            .unwrap();
    };
    let review = |service: &StudioService| {
        original_hybrid_receipt_needs_review(service, f.project.id, &expected, f.deliverable)
            .unwrap()
    };
    let unrelated = format!("{prefix}-other:mlt:mux");
    append(&f.service, &unrelated, "dispatching");
    append(&f.service, &unrelated, "outcome_unknown");
    assert!(!review(&f.service));

    let original = format!("{prefix}:mlt:mux");
    append(&f.service, &original, "dispatching");
    append(&f.service, &original, "outcome_unknown");
    let receipts = f.service.production_receipts(f.project.id, 16).unwrap();
    drop(f.service);
    let reopened = StudioService::open(f.directory.path().join("hybrid.sqlite3")).unwrap();
    assert!(review(&reopened));
    assert!(
        original_hybrid_receipt_needs_review(
            &reopened,
            f.project.id,
            &RevisionStamp {
                revision: expected.revision + 1,
                ..expected.clone()
            },
            f.deliverable,
        )
        .is_err()
    );
    assert_eq!(
        reopened.production_receipts(f.project.id, 16).unwrap(),
        receipts
    );

    append(&reopened, &original, "completed");
    assert!(!review(&reopened));
}

#[tokio::test]
async fn hybrid_dispatch_rechecks_a_peer_commit_before_the_durable_debit() {
    let f = fixture();
    let (_, mut scoped) = original_scope(&f);
    let root_id = scoped.active_hybrid_budget.as_ref().unwrap().root.root_id;
    let peer = StudioService::open(f.directory.path().join("hybrid.sqlite3")).unwrap();
    let project = f.project.clone();
    let fired = Arc::new(AtomicBool::new(false));
    let observed = fired.clone();
    scoped.before_dispatch_admission = Some(Arc::new(move || {
        assert!(!observed.swap(true, Ordering::SeqCst));
        peer.apply(
            project.id,
            &project.stamp(),
            "peer-edit-during-hybrid-preflight",
            &Change::RenameProject {
                title: "Changed before native admission".into(),
            },
        )
        .unwrap();
    }));
    assert!(
        scoped
            .execute(
                f.project.id,
                &f.project.stamp(),
                "stale-hybrid-native",
                "driver.motion-canvas.render.start",
                motion_args(),
                true
            )
            .await
            .is_err()
    );
    assert!(fired.load(Ordering::SeqCst));
    assert_eq!(scoped.client.execute_calls.load(Ordering::SeqCst), 0);
    assert_eq!(
        f.service
            .root_operation_budget(f.project.id, root_id)
            .unwrap()
            .spent,
        RootBudgetUnits::default()
    );
    assert!(
        f.service
            .production_receipts(f.project.id, 20)
            .unwrap()
            .is_empty()
    );
}

#[test]
fn hybrid_saved_cut_preserves_unequal_contributions_and_frame_reservations() {
    let mut f = fixture();
    for (index, frames) in [45, 70, 65].into_iter().enumerate() {
        let scene_id = f.project.scenes[index].id;
        change(
            &f.service,
            &mut f.project,
            &format!("authored-duration-{index}"),
            Change::SetSceneDuration {
                scene_id,
                duration: RationalTime::new(frames, 30).unwrap(),
            },
        );
    }

    let owner = ProductionCoordinator::new(f.service.clone(), f.connection.clone()).unwrap();
    let preflight = owner
        .preflight_native_hybrid_sources(
            f.project.id,
            &f.project.stamp(),
            f.deliverable,
            &f.options,
        )
        .unwrap();
    assert_eq!(preflight.frame_count, 180);
    assert!(owner.active_hybrid_budget.is_none());
    let scoped = owner
        .with_native_hybrid_scope(f.project.id, &f.project.stamp(), f.deliverable, &f.options)
        .unwrap();
    let scope = scoped.active_hybrid_budget.as_ref().unwrap();
    let plan = &scope.plan;
    for (index, (start, frames)) in [(0, 45), (45, 70), (115, 65)].into_iter().enumerate() {
        let contribution = &plan.source_plan["contributions"][index];
        assert_eq!(contribution["output_start_frame"], start);
        assert_eq!(contribution["frame_count"], frames);
    }
    assert_eq!(plan.limits.render_frames, 650); // 110 MC + 70 Manim + 110 FFV1 + 180 visual + 180 mux.
    assert_eq!(scoped.client.execute_calls.load(Ordering::SeqCst), 0);
}

#[test]
fn hybrid_two_sources_preserve_renderer_order_and_exact_cut_origin() {
    use RendererKind::{ManimCommunity, MotionCanvas};
    for (layout, expected_renderers, motion_ordinal) in [
        (
            [MotionCanvas, ManimCommunity],
            ["motion_canvas", "manim_static"],
            0,
        ),
        (
            [ManimCommunity, MotionCanvas],
            ["manim_static", "motion_canvas"],
            1,
        ),
    ] {
        let f = fixture_with_layout(&layout, 3);
        let owner = ProductionCoordinator::new(f.service.clone(), f.connection).unwrap();
        let report = owner
            .preflight_native_hybrid_sources(
                f.project.id,
                &f.project.stamp(),
                f.deliverable,
                &f.options,
            )
            .unwrap();
        assert_eq!(report.source_count, 2);
        let scoped = owner
            .with_native_hybrid_scope(f.project.id, &f.project.stamp(), f.deliverable, &f.options)
            .unwrap();
        let scope = scoped.active_hybrid_budget.as_ref().unwrap();
        assert_eq!(scope.plan.segment_ranges, [0..90, 90..180]);
        assert_eq!(scope.plan.manim_ordinal, 1 - motion_ordinal);
        assert_eq!(scope.plan.motion[0].output_ordinal, motion_ordinal);
        assert_eq!(scope.plan.limits.render_frames, 630);
        let intent = motionwright_domain::MltDissolveIntent {
            outgoing_scene_id: f.project.scenes[0].id,
            incoming_scene_id: f.project.scenes[1].id,
            duration_frames: 7,
            mode: motionwright_domain::MltDissolveMode::HoldOutgoingLastFrame,
        };
        let planned = |intent: &motionwright_domain::MltDissolveIntent, ranges: &[Range<u64>]| {
            resolve_hybrid_dissolve(
                intent,
                &scope.plan.motion,
                ranges,
                scope.plan.manim_scene_id,
                scope.plan.manim_ordinal,
            )
        };
        if motion_ordinal == 0 {
            assert_eq!(
                planned(&intent, &scope.plan.segment_ranges).unwrap(),
                HybridHeldDissolve {
                    outgoing_ordinal: 0,
                    range: FrameRange::new(90, 97).unwrap()
                }
            );
            assert!(planned(&intent, &[0..90, 90..96]).is_err());
            assert!(planned(&intent, &[0..90, 91..180]).is_err());
            let mut invalid_intent = intent;
            invalid_intent.duration_frames = 31;
            assert!(planned(&invalid_intent, &scope.plan.segment_ranges).is_err());
        } else {
            assert!(planned(&intent, &scope.plan.segment_ranges).is_err());
        }
        let contributions = scope.plan.source_plan["contributions"].as_array().unwrap();
        assert_eq!(contributions.len(), 2);
        for (index, (contribution, renderer)) in
            contributions.iter().zip(expected_renderers).enumerate()
        {
            assert_eq!(contribution["renderer"], renderer);
            assert_eq!(contribution["output_start_frame"], index * 90);
            assert_eq!(contribution["frame_count"], 90);
        }
        assert_eq!(scoped.client.execute_calls.load(Ordering::SeqCst), 0);
    }
}

#[test]
fn hybrid_groups_adjacent_motion_scenes_without_losing_their_order_or_clock() {
    use RendererKind::{ManimCommunity, MotionCanvas};
    let f = fixture_with_layout(
        &[
            MotionCanvas,
            MotionCanvas,
            ManimCommunity,
            MotionCanvas,
            MotionCanvas,
        ],
        1,
    );
    let owner = ProductionCoordinator::new(f.service.clone(), f.connection).unwrap();
    let report = owner
        .preflight_native_hybrid_sources(
            f.project.id,
            &f.project.stamp(),
            f.deliverable,
            &f.options,
        )
        .unwrap();
    assert_eq!(report.source_count, 3);
    assert_eq!(report.frame_count, 150);
    assert_eq!(owner.client.execute_calls.load(Ordering::SeqCst), 0);

    let scoped = owner
        .with_native_hybrid_scope(f.project.id, &f.project.stamp(), f.deliverable, &f.options)
        .unwrap();
    let plan = &scoped.active_hybrid_budget.as_ref().unwrap().plan;
    let scenes = f
        .project
        .scenes
        .iter()
        .map(|scene| scene.id)
        .collect::<Vec<_>>();
    assert_eq!(plan.segment_ranges, [0..60, 60..90, 90..150]);
    assert_eq!(plan.manim_scene_id, scenes[2]);
    assert_eq!(plan.manim_ordinal, 1);
    assert_eq!(plan.motion[0].scene_ids, scenes[..2]);
    assert_eq!(plan.motion[1].scene_ids, scenes[3..]);
    assert_eq!(plan.limits.render_frames, 570);
    assert_eq!(scoped.client.execute_calls.load(Ordering::SeqCst), 0);
}

#[test]
fn hybrid_refuses_a_second_manim_scene_before_native_dispatch() {
    use RendererKind::{ManimCommunity, MotionCanvas};
    let f = fixture_with_layout(&[ManimCommunity, MotionCanvas, ManimCommunity], 1);
    let owner = ProductionCoordinator::new(f.service.clone(), f.connection).unwrap();
    let error = owner
        .preflight_native_hybrid_sources(
            f.project.id,
            &f.project.stamp(),
            f.deliverable,
            &f.options,
        )
        .unwrap_err();
    assert!(error.to_string().contains("one static Manim scene"));
    assert!(owner.active_hybrid_budget.is_none());
    assert_eq!(owner.client.execute_calls.load(Ordering::SeqCst), 0);
}

fn opaque_blend_fixture() -> Fixture {
    let mut f = fixture();
    let scene = &f.project.scenes[0];
    let node = &scene.nodes[0];
    let mut style = node.style.clone();
    style.blend_mode = BlendMode::Multiply;
    let edit = Change::UpdateCanvasStyle {
        scene_id: scene.id,
        node_id: node.id,
        style,
    };
    change(&f.service, &mut f.project, "fixture-opaque-blend", edit);
    f
}

#[tokio::test]
async fn hybrid_blend_requires_current_film_v2_discovery_before_a_root() {
    let f = opaque_blend_fixture();
    let owner = ProductionCoordinator::new(f.service.clone(), f.connection.clone()).unwrap();
    let expected = f.project.stamp();
    let source = owner
        .preflight_native_hybrid_sources(f.project.id, &expected, f.deliverable, &f.options)
        .unwrap();
    assert_eq!(source.frame_count, 180);
    assert_eq!(source.source_count, 3);
    assert_eq!(owner.client.execute_calls.load(Ordering::SeqCst), 0);

    let plan = HybridBudgetPlan::build(&owner, f.project.id, &expected, f.deliverable, &f.options)
        .unwrap();
    assert!(plan.requires_blend);
    // The transport witness implements no v2 discovery. It must never see a
    // productive command or leave an accounting root behind.
    assert!(owner.discover_hybrid_blend(&plan).await.is_err());
    assert_eq!(owner.client.execute_calls.load(Ordering::SeqCst), 1);
    assert!(owner.activate_hybrid_sources(plan, None).is_err());
    assert!(
        f.service
            .production_receipts(f.project.id, 8)
            .unwrap()
            .is_empty()
    );
    let roots: i64 = rusqlite::Connection::open(f.directory.path().join("hybrid.sqlite3"))
        .unwrap()
        .query_row(
            "SELECT COUNT(*) FROM production_operation_roots",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(roots, 0);
    assert_eq!(fs::read_dir(&f.connection.output_root).unwrap().count(), 0);
}

#[test]
fn hybrid_blend_admission_is_bound_to_the_prepared_owner() {
    let f = opaque_blend_fixture();
    let owner = ProductionCoordinator::new(f.service.clone(), f.connection.clone()).unwrap();
    let plan = || {
        HybridBudgetPlan::build(
            &owner,
            f.project.id,
            &f.project.stamp(),
            f.deliverable,
            &f.options,
        )
        .unwrap()
    };
    let mut admission = MotionBlendAdmission {
        descriptor_sha256: "a".repeat(64),
        provider_generation: 4,
        catalog_revision: 2,
        connection_identity: "different owner".into(),
    };
    assert!(
        owner
            .activate_hybrid_sources(plan(), Some(admission.clone()))
            .is_err()
    );
    admission.connection_identity = plan().connection_identity;
    let scoped = owner
        .activate_hybrid_sources(plan(), Some(admission))
        .unwrap();
    assert_eq!(
        scoped
            .active_hybrid_budget
            .as_ref()
            .unwrap()
            .blend_admission()
            .unwrap()
            .provider_generation,
        4
    );
    assert_eq!(owner.client.execute_calls.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn hybrid_editable_manim_preserves_opacity_and_stages_font_after_charge() {
    use motionwright_domain::{FontRight, RightsStatus};
    const FONT: &[u8] =
        include_bytes!("../../../manim-profile/tests/fixtures/Montserrat-variable.ttf");
    let mut f = fixture();
    let scene_id = f.project.scenes[1].id;
    let authored_font = f.directory.path().join("original.ttf");
    fs::write(&authored_font, FONT).unwrap();
    f.project = f
        .service
        .import_asset_file(
            f.project.id,
            &f.project.stamp(),
            "fixture-import-font",
            &authored_font,
            "original.ttf".into(),
            "font/ttf".into(),
        )
        .unwrap()
        .project;
    let font_id = f.project.assets.last().unwrap().id;
    let font_digest = f
        .project
        .assets
        .last()
        .unwrap()
        .content_sha256
        .clone()
        .unwrap();
    let mut language = f.project.visual_language.clone();
    language.fonts.push(FontRight {
        family: "Montserrat".into(),
        source: format!("asset:{font_id}"),
        rights_status: RightsStatus::Cleared,
    });
    change(
        &f.service,
        &mut f.project,
        "fixture-manim-font-right",
        Change::SetVisualLanguage {
            visual_language: language,
        },
    );
    let mut node = f.project.scenes[1].nodes[0].clone();
    node.id = Uuid::now_v7();
    node.name = "Original editable text".into();
    node.kind = "text".into();
    node.text = Some("Readable original".into());
    node.opacity = 0.5;
    node.rotation_deg = 7.0;
    node.style.font_family = Some("Montserrat".into());
    node.style.font_size = Some(36.0);
    node.style.font_weight = Some(400);
    node.style.line_height = Some(1.2);
    node.width = 550.0;
    node.height = 180.0;
    node.z_index = 1;
    change(
        &f.service,
        &mut f.project,
        "fixture-manim-text",
        Change::AddCanvasNode { scene_id, node },
    );

    let owner = ProductionCoordinator::new(f.service.clone(), f.connection.clone()).unwrap();
    let expected = f.project.stamp();
    let preflight = owner
        .preflight_native_hybrid_sources(f.project.id, &expected, f.deliverable, &f.options)
        .unwrap();
    assert_eq!((preflight.source_count, preflight.frame_count), (3, 180));
    assert_eq!(owner.client.execute_calls.load(Ordering::SeqCst), 0);
    let original_font = f
        .connection
        .output_root
        .join(format!("mw_font_{font_digest}.ttf"));
    assert!(!original_font.exists());
    let scoped = owner
        .with_native_hybrid_scope(f.project.id, &expected, f.deliverable, &f.options)
        .unwrap();
    let scope = scoped.active_hybrid_budget.as_ref().unwrap();
    let plan = &scope.plan;
    let native = plan.editable_manim.as_ref().unwrap();
    let text = native
        .plan
        .nodes
        .iter()
        .find(|node| node.typography.is_some())
        .unwrap();
    assert_eq!((text.opacity, text.rotation_deg), (0.5, 7.0));
    assert_eq!(
        plan.source_plan["contributions"][1]["renderer"],
        "manim_editable"
    );
    let args = json!({"plan":plan.manim_plan, "profile":plan.manim_profile});
    assert!(
        scope
            .units_for("driver.manim-community.static.render.start", &args, true)
            .is_err()
    );
    assert!(!original_font.exists());
    let request = format!("{}-manim:start", plan.request_prefix);
    let output = scoped
        .execute(
            f.project.id,
            &expected,
            &request,
            "driver.manim-community.editable.render.start",
            args,
            true,
        )
        .await
        .unwrap();
    assert_eq!(output["result"]["data"]["state"], "queued");
    assert_eq!(fs::read(original_font).unwrap(), FONT);
    let root = f
        .service
        .root_operation_budget(f.project.id, scope.root.root_id)
        .unwrap();
    assert_eq!((root.spent.attempts, root.spent.render_frames), (1, 60));
    assert_eq!(root.spent.output_bytes, plan.manim_output_bytes);
}

#[test]
fn hybrid_shorter_cut_uses_the_exact_saved_wav_and_budget_clock() {
    use RendererKind::{ManimCommunity, MotionCanvas};
    let f = fixture_with_layout(&[ManimCommunity, MotionCanvas], 2);
    let owner = ProductionCoordinator::new(f.service.clone(), f.connection).unwrap();
    let report = owner
        .preflight_native_hybrid_sources(
            f.project.id,
            &f.project.stamp(),
            f.deliverable,
            &f.options,
        )
        .unwrap();
    assert_eq!(report.frame_count, 120);
    let scoped = owner
        .with_native_hybrid_scope(f.project.id, &f.project.stamp(), f.deliverable, &f.options)
        .unwrap();
    let scope = scoped.active_hybrid_budget.as_ref().unwrap();
    assert_eq!(scope.plan.segment_ranges, [0..60, 60..120]);
    assert_eq!(scope.plan.source_audio_bytes, 44 + 192_000 * 4);
    assert_eq!(scope.plan.limits.render_frames, 420);
    assert_eq!(scoped.client.execute_calls.load(Ordering::SeqCst), 0);
}

#[test]
fn hybrid_preserves_exact_motion_boundary_admission_in_its_mlt_continuation() {
    use motionwright_domain::{
        SceneBoundary, SceneBoundaryArchetype, SceneBoundaryDefinition, SceneBoundaryEndpoint,
        SceneBoundaryFilmOptions, SceneBoundaryInput, SceneBoundaryNarrativeRole,
    };

    let mut f = fixture();
    let scene = &f.project.scenes[0];
    let scene_id = scene.id;
    let endpoint = SceneBoundaryEndpoint {
        nodes: scene.nodes.clone(),
        camera: Some(scene.camera.clone()),
        assets: vec![],
    };
    let source = f
        .project
        .capture_scene_boundary_source(
            scene_id,
            f.deliverable,
            &SceneBoundaryFilmOptions {
                frame_rate: f.options.frame_rate,
                font_family: f.options.font_family.clone(),
                mono_font_family: f.options.mono_font_family.clone(),
                role: SceneBoundaryNarrativeRole::Evidence,
                archetype: SceneBoundaryArchetype::Statement,
            },
        )
        .unwrap();
    change(
        &f.service,
        &mut f.project,
        "save-explicit-motion-boundary",
        Change::UpsertSceneBoundary {
            boundary: Box::new(SceneBoundary {
                version: 1,
                id: Uuid::now_v7(),
                scene_id,
                input: SceneBoundaryInput::SelfContained,
                definition: SceneBoundaryDefinition::Explicit {
                    source,
                    entry: endpoint.clone(),
                    exit: endpoint,
                },
            }),
        },
    );

    let owner = ProductionCoordinator::new(f.service.clone(), f.connection).unwrap();
    let mut changed_options = f.options.clone();
    changed_options.scene_intents[0].role = NarrativeRole::Hook;
    let error = owner
        .preflight_native_hybrid_sources(
            f.project.id,
            &f.project.stamp(),
            f.deliverable,
            &changed_options,
        )
        .unwrap_err();
    assert!(
        error
            .message
            .contains("Native SceneBoundary admission failed"),
        "{error:?}"
    );
    assert!(
        f.service
            .production_receipts(f.project.id, 20)
            .unwrap()
            .is_empty()
    );

    let preflight = owner
        .preflight_native_hybrid_sources(
            f.project.id,
            &f.project.stamp(),
            f.deliverable,
            &f.options,
        )
        .unwrap();
    assert_eq!(preflight.source_count, 3);
    let scoped = owner
        .with_native_hybrid_scope(f.project.id, &f.project.stamp(), f.deliverable, &f.options)
        .unwrap();
    let scope = scoped
        .active_hybrid_budget
        .as_ref()
        .unwrap()
        .plan
        .mlt_boundary_scope()
        .unwrap();
    let command = "driver.mlt-video.frames.encode";
    assert!(
        crate::native_scene_boundary::guard_new_effect(&f.project, command, None, None).is_err()
    );
    crate::native_scene_boundary::guard_new_effect(&f.project, command, Some(&scope), None)
        .unwrap();
    assert_eq!(scoped.client.execute_calls.load(Ordering::SeqCst), 0);
}

#[test]
fn hybrid_refuses_unadmitted_manim_or_incomplete_motion_boundaries_before_a_root() {
    use motionwright_domain::{SceneBoundary, SceneBoundaryDefinition, SceneBoundaryInput};
    for (ordinal, reason) in [(0, "unsourced Draft"), (1, "without actual Film options")] {
        let mut f = fixture();
        let scene_id = f.project.scenes[ordinal].id;
        change(
            &f.service,
            &mut f.project,
            "save-unadmitted-boundary",
            Change::UpsertSceneBoundary {
                boundary: Box::new(SceneBoundary {
                    version: 1,
                    id: Uuid::now_v7(),
                    scene_id,
                    input: SceneBoundaryInput::SelfContained,
                    definition: SceneBoundaryDefinition::DraftIncomplete {
                        source: None,
                        entry: None,
                        exit: None,
                    },
                }),
            },
        );
        let owner = ProductionCoordinator::new(f.service.clone(), f.connection).unwrap();
        let error = owner
            .with_native_hybrid_scope(f.project.id, &f.project.stamp(), f.deliverable, &f.options)
            .err()
            .unwrap();
        assert!(error.message.contains(reason), "{error:?}");
        assert_eq!(owner.client.execute_calls.load(Ordering::SeqCst), 0);
        assert!(
            f.service
                .production_receipts(f.project.id, 20)
                .unwrap()
                .is_empty()
        );
        let db = rusqlite::Connection::open(f.directory.path().join("hybrid.sqlite3")).unwrap();
        let roots: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM production_operation_roots",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(roots, 0);
    }
}

#[test]
fn unsupported_hybrid_clock_and_static_source_are_refused_before_any_root_or_native_effect() {
    let mut f = fixture();
    let scene_id = f.project.scenes[1].id;
    change(
        &f.service,
        &mut f.project,
        "unsupported-short-manim",
        Change::SetSceneDuration {
            scene_id,
            duration: RationalTime::new(1, 1).unwrap(),
        },
    );
    let owner = ProductionCoordinator::new(f.service.clone(), f.connection).unwrap();
    assert!(
        owner
            .with_native_hybrid_scope(f.project.id, &f.project.stamp(), f.deliverable, &f.options)
            .is_err()
    );
    assert_eq!(owner.client.execute_calls.load(Ordering::SeqCst), 0);
    assert!(
        f.service
            .production_receipts(f.project.id, 20)
            .unwrap()
            .is_empty()
    );
    let db = rusqlite::Connection::open(f.directory.path().join("hybrid.sqlite3")).unwrap();
    let count: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM production_operation_roots",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(count, 0);
}

#[test]
fn preexisting_blender_unknown_is_preserved_and_cannot_fund_a_fresh_hybrid_root() {
    let f = fixture();
    let command = "driver.blender.object.create";
    let args = json!({"name":"test-only-retained-product-original"});
    for stage in ["dispatching", "outcome_unknown"] {
        f.service
            .append_production_receipt(ProductionReceiptInput {
                project_id: f.project.id,
                generation: f.project.generation,
                revision: f.project.revision,
                request_id: "test-only-blender-original-unknown".into(),
                request_sha256: request_digest(command, &args).unwrap(),
                command: command.into(),
                stage: stage.into(),
                payload: json!({"mutation":true,
                "synthetic_receipt_fixture":true,"connection":f.connection.identity().unwrap()}),
            })
            .unwrap();
    }
    let receipts = f.service.production_receipts(f.project.id, 20).unwrap();
    let owner = ProductionCoordinator::new(f.service.clone(), f.connection).unwrap();
    assert!(
        owner
            .with_native_hybrid_scope(f.project.id, &f.project.stamp(), f.deliverable, &f.options)
            .is_err()
    );
    assert_eq!(owner.client.execute_calls.load(Ordering::SeqCst), 0);
    assert_eq!(
        f.service.production_receipts(f.project.id, 20).unwrap(),
        receipts
    );
    assert!(receipts.iter().any(|row| row.stage == "outcome_unknown"));
    let db = rusqlite::Connection::open(f.directory.path().join("hybrid.sqlite3")).unwrap();
    let count: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM production_operation_roots",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(count, 0);
}

#[tokio::test]
async fn closed_hybrid_scope_rejects_other_providers_and_altered_manim_plan_before_debit() {
    let f = fixture();
    let (_, scoped) = original_scope(&f);
    let scope = scoped.active_hybrid_budget.as_ref().unwrap();
    let before = f
        .service
        .root_operation_budget(f.project.id, scope.root.root_id)
        .unwrap();
    assert!(
        scoped
            .execute(
                f.project.id,
                &f.project.stamp(),
                "hybrid-arbitrary-provider",
                "driver.blender.object.create",
                json!({"name":"must-not-execute"}),
                true
            )
            .await
            .is_err()
    );
    for (command, mutation) in [
        ("driver.mlt-video.transition.add", true),
        ("driver.mlt-video.transition.list", false),
    ] {
        let error = scoped
            .execute(
                f.project.id,
                &f.project.stamp(),
                "hybrid-transition-without-intent",
                command,
                json!({}),
                mutation,
            )
            .await
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::PermissionDenied);
    }
    let mut forged = json!({"plan":scope.plan.manim_plan,"profile":scope.plan.manim_profile});
    forged["plan"]["clock"]["frame_count"] = json!(600);
    assert!(
        scoped
            .execute(
                f.project.id,
                &f.project.stamp(),
                "hybrid-larger-manim-source",
                "driver.manim-community.static.render.start",
                forged,
                true
            )
            .await
            .is_err()
    );
    assert_eq!(scoped.client.execute_calls.load(Ordering::SeqCst), 0);
    assert_eq!(
        f.service
            .root_operation_budget(f.project.id, scope.root.root_id)
            .unwrap(),
        before
    );
    assert!(
        f.service
            .production_receipts(f.project.id, 20)
            .unwrap()
            .is_empty()
    );
}

#[test]
fn deterministic_hybrid_ids_reuse_the_original_stamp_and_change_only_with_saved_source() {
    let mut f = fixture();
    let owner = ProductionCoordinator::new(f.service.clone(), f.connection.clone()).unwrap();
    let before = HybridBudgetPlan::build(
        &owner,
        f.project.id,
        &f.project.stamp(),
        f.deliverable,
        &f.options,
    )
    .unwrap();
    let repeated = HybridBudgetPlan::build(
        &owner,
        f.project.id,
        &f.project.stamp(),
        f.deliverable,
        &f.options,
    )
    .unwrap();
    assert_eq!(before.request_prefix, repeated.request_prefix);
    assert_eq!(before.source_plan, repeated.source_plan);
    assert_eq!(before.request_prefix.len(), 74);
    assert!(format!("{}-manim", before.request_prefix).len() <= 96);
    assert!(format!("{}-mc:motion:1:font-project-inspect", before.request_prefix).len() <= 256);
    let original = owner
        .with_native_hybrid_scope(f.project.id, &f.project.stamp(), f.deliverable, &f.options)
        .unwrap();
    let original_root = original.active_hybrid_budget.as_ref().unwrap().root.clone();
    assert!(
        owner
            .with_native_hybrid_scope(f.project.id, &f.project.stamp(), f.deliverable, &f.options)
            .is_err()
    );
    change(
        &f.service,
        &mut f.project,
        "explicit-saved-revision-edit",
        Change::RenameProject {
            title: "New saved revision with an unchanged finite native profile".into(),
        },
    );
    let edited = owner
        .with_native_hybrid_scope(f.project.id, &f.project.stamp(), f.deliverable, &f.options)
        .unwrap();
    let next = edited.active_hybrid_budget.as_ref().unwrap();
    assert_ne!(next.plan.request_prefix, before.request_prefix);
    assert_ne!(next.root.operation_key, original_root.operation_key);
    assert_ne!(next.root.root_id, original_root.root_id);
    assert_eq!(next.root.revision, f.project.revision);
    assert_eq!(
        f.service
            .root_operation_budget(f.project.id, original_root.root_id)
            .unwrap(),
        original_root
    );
    assert_eq!(owner.client.execute_calls.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn an_old_unknown_blocks_the_root_of_an_explicit_new_saved_revision() {
    let mut f = fixture();
    fs::write(&f.connection.executable, "#!/bin/sh\nprintf '{not-json'\n").unwrap();
    f.connection.executable_sha256 = sha256_file(&f.connection.executable).unwrap();
    let (owner, scoped) = original_scope(&f);
    let root = scoped.active_hybrid_budget.as_ref().unwrap();
    let root_id = root.root.root_id;
    let first_prefix = root.plan.request_prefix.clone();
    assert!(
        !scoped
            .execute(
                f.project.id,
                &f.project.stamp(),
                "old-revision-hybrid-unknown",
                "driver.motion-canvas.render.start",
                motion_args(),
                true
            )
            .await
            .unwrap_err()
            .outcome_known
    );
    let before = f
        .service
        .root_operation_budget(f.project.id, root_id)
        .unwrap();
    let receipts = f.service.production_receipts(f.project.id, 20).unwrap();
    change(
        &f.service,
        &mut f.project,
        "edit-with-original-unknown-retained",
        Change::RenameProject {
            title: "Saved revision does not resolve an older native UNKNOWN".into(),
        },
    );
    let plan = HybridBudgetPlan::build(
        &owner,
        f.project.id,
        &f.project.stamp(),
        f.deliverable,
        &f.options,
    )
    .unwrap();
    assert_ne!(plan.request_prefix, first_prefix);
    assert!(
        owner
            .with_native_hybrid_scope(f.project.id, &f.project.stamp(), f.deliverable, &f.options)
            .is_err()
    );
    assert_eq!(
        f.service
            .root_operation_budget(f.project.id, root_id)
            .unwrap(),
        before
    );
    assert_eq!(
        f.service.production_receipts(f.project.id, 20).unwrap(),
        receipts
    );
    assert_eq!(scoped.client.execute_calls.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn original_wave_is_charged_before_staging_and_survives_the_first_native_unknown() {
    let mut f = fixture();
    fs::write(&f.connection.executable, "#!/bin/sh\nprintf '{not-json'\n").unwrap();
    f.connection.executable_sha256 = sha256_file(&f.connection.executable).unwrap();
    let (_, scoped) = original_scope(&f);
    let scope = scoped.active_hybrid_budget.as_ref().unwrap();
    let path = f
        .connection
        .output_root
        .join(format!("{}-source.wav", scope.plan.namespace));
    assert!(
        !path.exists(),
        "Creating a root must not copy input before a debit exists"
    );
    let request = format!("{}-mc:motion:0:render-start", scope.plan.request_prefix);
    let base = scope
        .units_for("driver.motion-canvas.render.start", &motion_args(), true)
        .unwrap();
    let error = scoped
        .execute(
            f.project.id,
            &f.project.stamp(),
            &request,
            "driver.motion-canvas.render.start",
            motion_args(),
            true,
        )
        .await
        .unwrap_err();
    assert!(!error.outcome_known);
    let spent = f
        .service
        .root_operation_budget(f.project.id, scope.root.root_id)
        .unwrap();
    assert_eq!(spent.spent.attempts, 1);
    assert_eq!(spent.spent.render_frames, base.render_frames);
    assert_eq!(
        spent.spent.output_bytes,
        base.output_bytes + scope.plan.source_audio_bytes
    );
    let copied = fs::read(&path).unwrap();
    assert_eq!(copied, fs::read(&scope.plan.source_audio_path).unwrap());
    assert_eq!(
        hex::encode(Sha256::digest(&copied)),
        scope.plan.source_audio_sha256
    );
    let receipts = f.service.production_receipts(f.project.id, 20).unwrap();
    assert!(receipts.iter().any(|row| row.stage == "outcome_unknown"));
    assert!(
        !scoped
            .execute(
                f.project.id,
                &f.project.stamp(),
                &request,
                "driver.motion-canvas.render.start",
                motion_args(),
                true
            )
            .await
            .unwrap_err()
            .outcome_known
    );
    assert_eq!(scoped.client.execute_calls.load(Ordering::SeqCst), 1);
    assert_eq!(fs::read(&path).unwrap(), copied);
    assert_eq!(
        f.service
            .root_operation_budget(f.project.id, scope.root.root_id)
            .unwrap(),
        spent
    );
    assert_eq!(
        f.service.production_receipts(f.project.id, 20).unwrap(),
        receipts
    );
}

#[tokio::test]
async fn conflicting_original_wave_is_preserved_and_never_enters_sdk_after_charged_staging() {
    let f = fixture();
    let (_, scoped) = original_scope(&f);
    let scope = scoped.active_hybrid_budget.as_ref().unwrap();
    let path = f
        .connection
        .output_root
        .join(format!("{}-source.wav", scope.plan.namespace));
    let original = b"preserve-this-original-even-if-it-is-not-the-admitted-wave";
    fs::write(&path, original).unwrap();
    let request = format!("{}-mc:motion:0:render-start", scope.plan.request_prefix);
    assert!(
        scoped
            .execute(
                f.project.id,
                &f.project.stamp(),
                &request,
                "driver.motion-canvas.render.start",
                motion_args(),
                true
            )
            .await
            .is_err()
    );
    assert_eq!(fs::read(&path).unwrap(), original);
    assert_eq!(scoped.client.execute_calls.load(Ordering::SeqCst), 0);
    let spent = f
        .service
        .root_operation_budget(f.project.id, scope.root.root_id)
        .unwrap()
        .spent;
    assert_eq!(spent.attempts, 1);
    assert_eq!(spent.render_frames, 60);
    assert!(spent.output_bytes >= scope.plan.source_audio_bytes);
    let receipts = f.service.production_receipts(f.project.id, 20).unwrap();
    assert!(receipts.iter().any(|row| row.stage == "dispatching"));
    assert!(receipts.iter().any(|row| row.stage == "failed_known"));
}

#[test]
fn hybrid_source_preflight_uses_saved_mc_intents_without_root_receipt_or_output() {
    let f = fixture();
    let owner = ProductionCoordinator::new(f.service.clone(), f.connection.clone()).unwrap();
    let mut options = f.options.clone();
    options.scene_intents.retain(|intent| {
        [f.project.scenes[0].id, f.project.scenes[2].id].contains(&intent.scene_id)
    });
    let source = owner
        .preflight_native_hybrid_sources(f.project.id, &f.project.stamp(), f.deliverable, &options)
        .unwrap();
    assert_eq!(source.schema, "motionwright.hybrid-source-preflight/1");
    assert_eq!(source.project_id, f.project.id);
    assert_eq!(source.generation, f.project.generation);
    assert_eq!(source.revision, f.project.revision);
    assert_eq!(source.deliverable_id, f.deliverable);
    assert_eq!(source.source_count, 3);
    assert_eq!(
        (source.width, source.height, source.frame_count),
        (1920, 1080, 180)
    );
    assert_eq!((source.fps_num, source.fps_den), (30, 1));
    assert_eq!(source.project_sha256, project_digest(&f.project).unwrap());
    assert_eq!(
        source.source_audio_sha256,
        f.project.audio.voice_tracks[0].source_sha256
    );
    assert_eq!(f.service.project(f.project.id).unwrap(), f.project);
    assert!(
        f.service
            .production_receipts(f.project.id, 32)
            .unwrap()
            .is_empty()
    );
    assert!(owner.active_hybrid_budget.is_none());
    assert!(owner.hybrid_project_grant.is_none());
    assert_eq!(owner.client.execute_calls.load(Ordering::SeqCst), 0);
    let roots: i64 = rusqlite::Connection::open(f.directory.path().join("hybrid.sqlite3"))
        .unwrap()
        .query_row(
            "SELECT COUNT(*) FROM production_operation_roots",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(roots, 0);
    assert_eq!(fs::read_dir(&f.connection.output_root).unwrap().count(), 0);
    let serialized = serde_json::to_value(source).unwrap();
    assert_eq!(serialized.as_object().unwrap().len(), 13);
    for key in [
        "args",
        "path",
        "output_root",
        "receipt",
        "grant",
        "limits",
        "native_verified",
    ] {
        assert!(serialized.get(key).is_none());
    }
}

#[test]
fn hybrid_source_preflight_rejects_stale_foreign_clock_and_changed_original_without_effects() {
    let f = fixture();
    let owner = ProductionCoordinator::new(f.service.clone(), f.connection.clone()).unwrap();
    for stamp in [
        RevisionStamp {
            revision: f.project.revision + 1,
            ..f.project.stamp()
        },
        RevisionStamp {
            generation: Uuid::new_v4(),
            ..f.project.stamp()
        },
        RevisionStamp {
            resource: "project:foreign".into(),
            ..f.project.stamp()
        },
    ] {
        assert!(
            owner
                .preflight_native_hybrid_sources(f.project.id, &stamp, f.deliverable, &f.options)
                .is_err()
        );
    }
    let mut wrong_clock = f.options.clone();
    wrong_clock.frame_rate = Rate::new(24, 1).unwrap();
    assert!(
        owner
            .preflight_native_hybrid_sources(
                f.project.id,
                &f.project.stamp(),
                f.deliverable,
                &wrong_clock,
            )
            .is_err()
    );
    let original = f
        .service
        .verified_master_voice(
            f.project.id,
            &f.project.stamp(),
            f.project.audio.voice_tracks[0].id,
        )
        .unwrap();
    fs::write(original.path, b"changed original WAV").unwrap();
    assert!(
        owner
            .preflight_native_hybrid_sources(
                f.project.id,
                &f.project.stamp(),
                f.deliverable,
                &f.options,
            )
            .is_err()
    );
    assert!(
        f.service
            .production_receipts(f.project.id, 32)
            .unwrap()
            .is_empty()
    );
    assert_eq!(owner.client.execute_calls.load(Ordering::SeqCst), 0);
    let roots: i64 = rusqlite::Connection::open(f.directory.path().join("hybrid.sqlite3"))
        .unwrap()
        .query_row(
            "SELECT COUNT(*) FROM production_operation_roots",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(roots, 0);
}
