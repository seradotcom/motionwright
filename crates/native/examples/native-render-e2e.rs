use motionwright_domain::{
    AlignmentEvidence, BlendMode, CanvasKeyframe, CanvasNode, Change, CoordinateSpace,
    MotionInterpolation, MotionProperty, NodeStyle, RationalTime, RevisionStamp, TranscriptSegment,
};
use motionwright_native::{
    film::{FilmBuildOptions, SceneFilmIntent, build_motion_canvas_segments},
    production::{
        MltAudioArtifact, MltAvMasterRequest, MotionCanvasRenderEvidence, ProductionConnection,
        ProductionCoordinator,
    },
};
use motionwright_service::{StudioService, VoiceImportMetadata};
use semwright_media_time::Rate;
use semwright_motion_authoring::{Archetype, NarrativeRole};
use serde_json::json;
use std::{
    collections::BTreeSet,
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
};
use uuid::Uuid;

mod native_blend_e2e;
mod native_clip_group_e2e;
mod native_geometry_e2e;
mod native_layer_order_e2e;
mod native_saved_mix_e2e;

enum CombinedMaster<'a> {
    FixtureAudio {
        relative: &'a str,
        sha256: &'a str,
        evidence: &'a Path,
    },
    SavedMix {
        evidence: &'a Path,
    },
}

fn usage() -> ! {
    eprintln!(
        "usage: native-render-e2e <blend-source DATABASE STUDIO_JSON STUDIO_SHA256 SOURCE_JSON | clip-seed DATABASE | clip-before/clip-pose-before DATABASE BEFORE_JSON | clip-capture/clip-pose-capture DATABASE BEFORE_JSON STUDIO_JSON STUDIO_SHA256 SOURCE_JSON | clip-readback/clip-pose-readback DATABASE SOURCE_JSON SOURCE_SHA256 REPORT_JSON | layer-order-seed DATABASE | layer-order-before DATABASE BEFORE_JSON | layer-order-capture DATABASE BEFORE_JSON STUDIO_JSON STUDIO_SHA256 SOURCE_JSON | layer-order-readback DATABASE SOURCE_JSON SOURCE_SHA256 REPORT_JSON | geometry-seed DATABASE SOURCE_RECEIPT | geometry-capture-hold DATABASE SOURCE_RECEIPT STUDIO_RECEIPT STUDIO_SHA256 | geometry-readback DATABASE SOURCE_RECEIPT EXPECTED_SHA256 REPORT_JSON | seed DATABASE | film DATABASE FILM_JSON | render DATABASE CONNECTION EVIDENCE_JSON | seed-saved-mix DATABASE SOURCES EVIDENCE | seed-tauri-audio DATABASE PRIVATE_ROOT | tauri-audio-readback DATABASE PRIVATE_ROOT | render-master-saved-mix DATABASE CONNECTION RENDER_EVIDENCE MASTER_EVIDENCE | saved-mix-readback DATABASE EVIDENCE | cycle-snapshot DATABASE DIRECTORY | cycle-edit DATABASE BEFORE_PROJECT DIRECTORY | cycle-render-edited DATABASE CONNECTION EVIDENCE_JSON | cycle-verify-binding FILM_JSON INSPECTION_JSON | master DATABASE CONNECTION MOTION_EVIDENCE AUDIO_RELATIVE AUDIO_SHA256 EVIDENCE_JSON>"
    );
    std::process::exit(2);
}

fn path_arg(args: &mut impl Iterator<Item = std::ffi::OsString>) -> PathBuf {
    args.next().map(PathBuf::from).unwrap_or_else(|| usage())
}

fn text_arg(args: &mut impl Iterator<Item = std::ffi::OsString>) -> String {
    args.next()
        .and_then(|value| value.into_string().ok())
        .unwrap_or_else(|| usage())
}

fn fixed_group() -> CanvasNode {
    CanvasNode {
        id: Uuid::now_v7(),
        name: "Native production frame".into(),
        kind: "group".into(),
        parent_id: None,
        x: 260.0,
        y: 390.0,
        width: 1_400.0,
        height: 300.0,
        rotation_deg: 0.0,
        opacity: 1.0,
        text: None,
        coordinate_space: CoordinateSpace::ProjectPixels,
        z_index: 1,
        style: NodeStyle::default(),
        relations: vec![],
        property_locks: BTreeSet::new(),
        keyframes: vec![],
    }
}

fn text_node(parent_id: Uuid) -> CanvasNode {
    CanvasNode {
        id: Uuid::now_v7(),
        name: "Native production title".into(),
        kind: "text".into(),
        parent_id: Some(parent_id),
        x: 480.0,
        y: 460.0,
        width: 960.0,
        height: 160.0,
        rotation_deg: 0.0,
        opacity: 1.0,
        text: Some("Motionwright native render".into()),
        coordinate_space: CoordinateSpace::ProjectPixels,
        z_index: 1,
        style: NodeStyle {
            fill: Some("#F5F5F2".into()),
            stroke: None,
            stroke_width: 0.0,
            text_runs: Vec::new(),
            font_family: Some("Instrument Sans Variable".into()),
            font_size: Some(64.0),
            font_weight: Some(700),
            line_height: Some(1.05),
            blend_mode: BlendMode::Normal,
        },
        relations: vec![],
        property_locks: BTreeSet::new(),
        keyframes: vec![],
    }
}

/// Visible unparented rectangle: the native Film contract now maps this
/// exact paired source-to-target position transition via a Semwright Settle primitive.
fn real_linear_motion_tile() -> CanvasNode {
    let mut node = CanvasNode {
        id: Uuid::now_v7(),
        name: "Native linear motion tile".into(),
        kind: "rectangle".into(),
        parent_id: None,
        x: 790.0,
        y: 750.0,
        width: 160.0,
        height: 90.0,
        rotation_deg: 0.0,
        opacity: 1.0,
        text: None,
        coordinate_space: CoordinateSpace::ProjectPixels,
        z_index: 2,
        style: NodeStyle {
            fill: Some("#F5F5F2".into()),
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
    };
    for (at, x, y) in [
        (RationalTime::ZERO, 640.0, 750.0),
        (
            RationalTime::new(1, 1).expect("exact frame"),
            node.x,
            node.y,
        ),
    ] {
        node.keyframes.extend([
            CanvasKeyframe {
                at,
                property: MotionProperty::X,
                value: x,
                interpolation: MotionInterpolation::Linear,
            },
            CanvasKeyframe {
                at,
                property: MotionProperty::Y,
                value: y,
                interpolation: MotionInterpolation::Linear,
            },
        ]);
    }
    node
}

/// Application-authored, isolated single-channel opacity fade. This is
/// native Motion Canvas through the pinned Semwright SDK, not an image overlay
/// generated by the acceptance test.
fn real_linear_fade_tile() -> CanvasNode {
    let mut node = CanvasNode {
        id: Uuid::now_v7(),
        name: "Native linear opacity fade tile".into(),
        kind: "rectangle".into(),
        parent_id: None,
        x: 1150.0,
        y: 750.0,
        width: 180.0,
        height: 90.0,
        rotation_deg: 0.0,
        opacity: 1.0,
        text: None,
        coordinate_space: CoordinateSpace::ProjectPixels,
        z_index: 3,
        style: NodeStyle {
            fill: Some("#E85A35".into()),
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
    };
    for (at, value) in [
        (RationalTime::ZERO, 0.0),
        (RationalTime::new(1, 1).expect("exact frame"), 1.0),
    ] {
        node.keyframes.push(CanvasKeyframe {
            at,
            property: MotionProperty::Opacity,
            value,
            interpolation: MotionInterpolation::Linear,
        });
    }
    node
}

/// Real owner-authored cubic-out X/Y source edit; the terminal keys use
/// MotionInterpolation::EaseOutCubic, not a fake prerendered preview tile.
fn real_out_cubic_motion_tile() -> CanvasNode {
    let mut node = real_linear_motion_tile();
    node.id = Uuid::now_v7();
    node.name = "Native exact cubic-out position tile".into();
    node.x = 1510.0;
    node.y = 750.0;
    node.width = 140.0;
    node.height = 90.0;
    node.z_index = 4;
    node.style.fill = Some("#77C6FA".into());
    node.keyframes[0].value = 1410.0;
    // Both axes move: the native pixel oracle must detect either axis freezing.
    node.keyframes[1].value = 620.0;
    node.keyframes[2].value = node.x;
    node.keyframes[3].value = node.y;
    node.keyframes[2].interpolation = MotionInterpolation::EaseOutCubic;
    node.keyframes[3].interpolation = MotionInterpolation::EaseOutCubic;
    node
}

/// Separately visible exact cubic-out FadeIn, final opacity still 1.0.
/// Existing linear opacity fixture stays untouched as its control.
fn real_out_cubic_opacity_tile() -> CanvasNode {
    let mut node = real_linear_fade_tile();
    node.id = Uuid::now_v7();
    node.name = "Native exact cubic-out opacity tile".into();
    node.x = 1500.0;
    node.y = 890.0;
    node.width = 170.0;
    node.height = 90.0;
    node.z_index = 5;
    node.style.fill = Some("#46CBAA".into());
    node.keyframes[1].interpolation = MotionInterpolation::EaseOutCubic;
    node
}

/// Distinct source-authored FadeOut: visible from frame zero, zero alpha at
/// source frame 30. The authored base opacity stays 1.0; the terminal
/// keyframe remains editable and is not approximated by a raster overlay.
fn real_linear_fade_out_tile() -> CanvasNode {
    let mut node = real_linear_fade_tile();
    node.id = Uuid::now_v7();
    node.name = "Native exact linear opacity exit tile".into();
    node.x = 1100.0;
    node.y = 890.0;
    node.z_index = 6;
    node.style.fill = Some("#B77CEF".into());
    node.keyframes[0].value = 1.0;
    node.keyframes[1].value = 0.0;
    node
}

/// Two actually overlapping, source-editable Native rectangles. The front
/// amber rectangle starts behind the blue one and is promoted by a later
/// explicit Studio hierarchy Save. Both remain real semantic Canvas nodes.
fn real_layer_order_tiles() -> [CanvasNode; 2] {
    let mut front = real_linear_motion_tile();
    front.id = Uuid::now_v7();
    front.name = "Native layer order amber foreground".into();
    front.x = 405.0;
    front.y = 820.0;
    front.width = 155.0;
    front.height = 95.0;
    // Below the title Group's layer: Native paints sibling subtrees in
    // nonoverlapping layers, so the amber tile cannot share layer 1 with it.
    front.z_index = 0;
    front.style.fill = Some("#E0A940".into());
    front.keyframes.clear();
    let mut back = real_linear_motion_tile();
    back.id = Uuid::now_v7();
    back.name = "Native layer order blue background".into();
    back.x = 340.0;
    back.y = 790.0;
    back.width = 240.0;
    back.height = 145.0;
    back.z_index = 3;
    back.style.fill = Some("#2569B8".into());
    back.keyframes.clear();
    [front, back]
}

fn seed_project(
    database: &Path,
) -> Result<(StudioService, motionwright_domain::Project), Box<dyn std::error::Error>> {
    let service = StudioService::open(database)?;
    if !service.projects(2)?.is_empty() {
        return Err("native-render-e2e seed database must start empty".into());
    }

    let initial = service.create_project("Native render E2E")?;
    let with_scene = service
        .apply(
            initial.id,
            &RevisionStamp::from(&initial),
            "native-render-seed-scene",
            &Change::AddScene {
                name: "Verified Motion Canvas".into(),
                objective: "Exercise Motionwright through Semwright Driver Host".into(),
                duration_seconds: 2,
            },
        )?
        .project;
    let scene_id = with_scene.scenes[0].id;
    let group = fixed_group();
    let group_id = group.id;
    let with_group = service
        .apply(
            with_scene.id,
            &RevisionStamp::from(&with_scene),
            "native-render-seed-group",
            &Change::AddCanvasNode {
                scene_id,
                node: group,
            },
        )?
        .project;
    let with_title = service
        .apply(
            with_group.id,
            &RevisionStamp::from(&with_group),
            "native-render-seed-title",
            &Change::AddCanvasNode {
                scene_id,
                node: text_node(group_id),
            },
        )?
        .project;
    let with_position = service
        .apply(
            with_title.id,
            &RevisionStamp::from(&with_title),
            "native-render-seed-linear-position",
            &Change::AddCanvasNode {
                scene_id,
                node: real_linear_motion_tile(),
            },
        )?
        .project;
    let with_linear_fade = service
        .apply(
            with_position.id,
            &RevisionStamp::from(&with_position),
            "native-render-seed-linear-opacity",
            &Change::AddCanvasNode {
                scene_id,
                node: real_linear_fade_tile(),
            },
        )?
        .project;
    let with_cubic_move = service
        .apply(
            with_linear_fade.id,
            &RevisionStamp::from(&with_linear_fade),
            "native-render-seed-out-cubic-position",
            &Change::AddCanvasNode {
                scene_id,
                node: real_out_cubic_motion_tile(),
            },
        )?
        .project;
    let with_cubic_fade = service
        .apply(
            with_cubic_move.id,
            &RevisionStamp::from(&with_cubic_move),
            "native-render-seed-out-cubic-opacity",
            &Change::AddCanvasNode {
                scene_id,
                node: real_out_cubic_opacity_tile(),
            },
        )?
        .project;
    let project = service
        .apply(
            with_cubic_fade.id,
            &RevisionStamp::from(&with_cubic_fade),
            "native-render-seed-linear-opacity-exit",
            &Change::AddCanvasNode {
                scene_id,
                node: real_linear_fade_out_tile(),
            },
        )?
        .project;
    Ok((service, project))
}

fn seed_layer_order(database: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let (service, mut project) = seed_project(database)?;
    let scene_id = project.scenes[0].id;
    for (index, node) in real_layer_order_tiles().into_iter().enumerate() {
        project = service
            .apply(
                project.id,
                &RevisionStamp::from(&project),
                &format!("native-layer-order-source-{index}"),
                &Change::AddCanvasNode { scene_id, node },
            )?
            .project;
    }
    native_layer_order_e2e::check_project(&project, false)?;
    service.prepare_read_only_handoff()?;
    drop(service);
    let reader = motionwright_service::StudioServiceReader::open(database)?;
    let saved = reader.project(project.id)?;
    if saved != project {
        return Err("Original z-order seed changed during SQLite writer handoff".into());
    }
    let profile = &project.deliverables[0];
    println!(
        "{}",
        json!({
            "project_id":project.id,"resource":project.resource_key(),
            "generation":project.generation,"revision":project.revision,
            "scene_id":scene_id,"deliverable_id":profile.id,
            "width":profile.width,"height":profile.height,
            "native_execution":false,"layer_order_source":true,
        })
    );
    Ok(())
}

fn seed(database: &Path) -> Result<(), Box<dyn std::error::Error>> {
    seed_with_original_clip_handoff(database, false)
}

fn seed_clip(database: &Path) -> Result<(), Box<dyn std::error::Error>> {
    seed_with_original_clip_handoff(database, true)
}

fn seed_with_original_clip_handoff(
    database: &Path,
    clip_source: bool,
) -> Result<(), Box<dyn std::error::Error>> {
    let (service, project) = seed_project(database)?;
    if clip_source {
        // A source-bound Studio Clip starts with an independent read-only
        // observation. Dropping the writer alone cannot establish SQLite's
        // authorized WAL-to-DELETE handoff or the original managed CAS.
        service.prepare_read_only_handoff()?;
        drop(service);
        let reader = motionwright_service::StudioServiceReader::open(database)?;
        if reader.project(project.id)? != project {
            return Err("Clip source seed differs after original Store writer handoff".into());
        }
    }
    let deliverable = project
        .deliverables
        .first()
        .ok_or("seeded project has no deliverable")?;
    println!(
        "{}",
        json!({
            "project_id": project.id,
            "resource": project.resource_key(),
            "generation": project.generation,
            "revision": project.revision,
            "scene_id": project.scenes[0].id,
            "deliverable_id": deliverable.id,
            "width": deliverable.width,
            "height": deliverable.height,
        })
    );
    Ok(())
}

fn fixture_film_options(
    scene_id: Uuid,
    expected_frames: u64,
) -> Result<FilmBuildOptions, Box<dyn std::error::Error>> {
    if expected_frames != 60 && expected_frames != 180 {
        return Err("no canonical native-render fixture for this frame count".into());
    }
    Ok(FilmBuildOptions {
        frame_rate: Rate::new(30, 1)?,
        font_family: "Instrument Sans Variable".into(),
        mono_font_family: "IBM Plex Mono".into(),
        scene_intents: vec![SceneFilmIntent {
            scene_id,
            role: if expected_frames == 180 {
                NarrativeRole::Reveal
            } else {
                NarrativeRole::Mechanism
            },
            archetype: if expected_frames == 180 {
                Archetype::ObjectSpotlight
            } else {
                Archetype::Statement
            },
        }],
    })
}

/// CI-only source transfer for a direct-driver parity test. This is not a
/// production raw-execution API: the actual app still uses ProductionCoordinator
/// and the pinned Semwright Native SDK. The exported Film is the same owned
/// project revision passed to the mediated renderer, never a guessed mock.
fn export_direct_parity_film(
    database: &Path,
    evidence_path: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    if std::env::var("GITHUB_ACTIONS").as_deref() != Ok("true") {
        return Err("direct Film parity export is restricted to disposable CI".into());
    }
    let service = StudioService::open(database)?;
    let projects = service.projects(2)?;
    if projects.len() != 1 {
        return Err("direct parity fixture requires exactly one project".into());
    }
    let project = &projects[0];
    let expected_frames = expected_fixture_frames(project)?;
    if expected_frames != 60 || project.scenes.len() != 1 {
        return Err("direct parity export only accepts the bounded 60-frame fixture".into());
    }
    let profile = project
        .deliverables
        .first()
        .ok_or("direct parity fixture has no output profile")?;
    if (profile.width, profile.height) != (1920, 1080) {
        return Err("direct parity export requires the exact 1920x1080 source".into());
    }
    let options = fixture_film_options(project.scenes[0].id, expected_frames)?;
    let segments = build_motion_canvas_segments(project, profile.id, &options)?;
    if segments.len() != 1
        || segments[0].frame_count != expected_frames
        || segments[0].scene_ids != vec![project.scenes[0].id]
    {
        return Err("direct parity Film is not the exact source-bound 60-frame segment".into());
    }
    let contents = serde_json::to_vec_pretty(&segments[0].film)?;
    if contents.is_empty() || contents.len() > 2 * 1024 * 1024 {
        return Err("direct parity Film exceeds the controlled source budget".into());
    }
    if !evidence_path.parent().is_some_and(Path::is_dir) {
        return Err("direct parity evidence parent directory is missing".into());
    }
    let mut stream = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(evidence_path)?;
    stream.write_all(&contents)?;
    stream.write_all(b"\n")?;
    stream.sync_all()?;
    println!(
        "{}",
        serde_json::to_string(&json!({
            "direct_parity_source": "PASS",
            "project_id": project.id,
            "generation": project.generation,
            "revision": project.revision,
            "segment_id": segments[0].id,
            "frame_count": expected_frames,
            "bytes": contents.len() + 1
        }))?
    );
    Ok(())
}

fn cycle_project(
    database: &Path,
) -> Result<motionwright_domain::Project, Box<dyn std::error::Error>> {
    let service = StudioService::open(database)?;
    let mut projects = service.projects(2)?;
    if projects.len() != 1 {
        return Err("editable cycle requires one persisted original project".into());
    }
    let project = projects.remove(0);
    if expected_fixture_frames(&project)? != 60 || project.scenes.len() != 1 {
        return Err("editable cycle requires the existing two-second fixture".into());
    }
    let profile = project
        .deliverables
        .first()
        .ok_or("missing cycle profile")?;
    if (profile.width, profile.height) != (1920, 1080) {
        return Err("editable cycle requires the original 1920x1080 profile".into());
    }
    Ok(project)
}

fn cycle_node(
    project: &motionwright_domain::Project,
) -> Result<&CanvasNode, Box<dyn std::error::Error>> {
    let nodes = project.scenes[0]
        .nodes
        .iter()
        .filter(|node| node.name == "Native linear motion tile")
        .collect::<Vec<_>>();
    if nodes.len() != 1
        || nodes[0].kind != "rectangle"
        || nodes[0].opacity != 1.0
        || nodes[0].parent_id.is_some()
    {
        return Err("editable cycle lost the original opaque source rectangle".into());
    }
    Ok(nodes[0])
}

fn cycle_new_json(
    path: &Path,
    value: &impl serde::Serialize,
) -> Result<(), Box<dyn std::error::Error>> {
    let mut stream = OpenOptions::new().write(true).create_new(true).open(path)?;
    stream.write_all(&serde_json::to_vec_pretty(value)?)?;
    stream.write_all(b"\n")?;
    stream.sync_all()?;
    Ok(())
}

fn cycle_snapshot(database: &Path, directory: &Path) -> Result<(), Box<dyn std::error::Error>> {
    if !directory.is_dir() {
        return Err("editable cycle stage directory must already exist".into());
    }
    let project = cycle_project(database)?;
    let node = cycle_node(&project)?;
    let fill = node.style.fill.as_deref().ok_or("cycle fill missing")?;
    if !matches!(fill, "#F5F5F2" | "#E85A35") {
        return Err("editable cycle fill is outside the two original fixture values".into());
    }
    let options = fixture_film_options(project.scenes[0].id, 60)?;
    let segments = build_motion_canvas_segments(&project, project.deliverables[0].id, &options)?;
    if segments.len() != 1 || segments[0].frame_count != 60 {
        return Err("editable cycle Film changed segment shape".into());
    }
    let native_scene_id = format!("scene-{}", project.scenes[0].id.simple());
    let native_node_id = format!("node-{}", node.id.simple());
    let native_scenes = &segments[0].film.sequences;
    if native_scenes.len() != 1 || native_scenes[0].id != native_scene_id {
        return Err(
            "editable cycle scene does not match the actual single-scene compiler output".into(),
        );
    }
    let subjects = native_scenes[0]
        .beats
        .iter()
        .flat_map(|beat| &beat.shots)
        .flat_map(|shot| &shot.subjects)
        .filter(|subject| subject.id == native_node_id)
        .collect::<Vec<_>>();
    if subjects.len() != 1 {
        return Err("editable cycle source rectangle is not a unique native subject".into());
    }
    let subject = serde_json::to_value(subjects[0])?;
    if subject
        .pointer("/content/kind")
        .and_then(serde_json::Value::as_str)
        != Some("rectangle")
        || subject
            .pointer("/content/fill")
            .and_then(serde_json::Value::as_str)
            != Some(fill)
    {
        return Err(
            "editable cycle source fill was not preserved by the actual Film compiler".into(),
        );
    }
    cycle_new_json(&directory.join("project.original.json"), &project)?;
    cycle_new_json(&directory.join("film.original.json"), &segments[0].film)?;
    let identity = json!({"project_id":project.id,"generation":project.generation,
        "revision":project.revision,"resource":project.resource_key(),
        "scene_id":project.scenes[0].id,"node_id":node.id,"fill":fill,
        "native_scene_id":native_scene_id,"native_node_id":native_node_id,
        "frame_count":60,"width":1920,"height":1080,"frame_rate":"30/1"});
    cycle_new_json(&directory.join("source.identity.original.json"), &identity)?;
    println!("{}", serde_json::to_string(&identity)?);
    Ok(())
}

fn cycle_edit(
    database: &Path,
    before_path: &Path,
    directory: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    let current = cycle_project(database)?;
    let before: motionwright_domain::Project = serde_json::from_slice(&fs::read(before_path)?)?;
    if serde_json::to_value(&before)? != serde_json::to_value(&current)? {
        return Err("editable cycle source changed after its independent reopen".into());
    }
    let node = cycle_node(&current)?;
    if node.style.fill.as_deref() != Some("#F5F5F2") {
        return Err("editable cycle refuses a repeated or substituted edit".into());
    }
    let scene_id = current.scenes[0].id;
    let node_id = node.id;
    let mut style = node.style.clone();
    style.fill = Some("#E85A35".into());
    let stamp = RevisionStamp::from(&current);
    cycle_new_json(
        &directory.join("edit.started.original.json"),
        &json!({
        "project_id":current.id,"expected":stamp,"scene_id":scene_id,
        "node_id":node_id,"property":"style.fill","from":"#F5F5F2","to":"#E85A35",
        "automatic_retry":false}),
    )?;
    let service = StudioService::open(database)?;
    let after = service
        .apply(
            current.id,
            &RevisionStamp::from(&current),
            "native-source-cycle-single-fill-edit",
            &Change::UpdateCanvasStyle {
                scene_id,
                node_id,
                style,
            },
        )?
        .project;
    if after.id != current.id
        || after.generation != current.generation
        || after.revision != current.revision + 1
    {
        return Err("editable cycle did not commit one original revision".into());
    }
    drop(service);
    cycle_snapshot(database, directory)
}

fn require_cycle_selection() -> Result<(), Box<dyn std::error::Error>> {
    if std::env::var("GITHUB_ACTIONS").as_deref() != Ok("true")
        || std::env::var("MOTIONWRIGHT_NATIVE_SCOPE").as_deref() != Ok("editable-source-cycle")
    {
        return Err("editable source cycle requires its explicit disposable CI selection".into());
    }
    Ok(())
}

/// The single-pair X/Y selection may snapshot the original Store, but it
/// cannot enter either of the edited-source mutation commands.
fn require_cycle_snapshot_selection() -> Result<(), Box<dyn std::error::Error>> {
    if std::env::var("MOTIONWRIGHT_NATIVE_SCOPE").as_deref() != Ok("out-cubic-xy") {
        return require_cycle_selection();
    }
    let source = std::env::var("GITHUB_SHA")?;
    if std::env::var("GITHUB_ACTIONS").as_deref() != Ok("true")
        || std::env::var("GITHUB_EVENT_NAME").as_deref() != Ok("workflow_dispatch")
        || std::env::var("GITHUB_RUN_ATTEMPT").as_deref() != Ok("1")
        || std::env::var("GITHUB_REPOSITORY").as_deref() != Ok("seradotcom/motionwright")
        || std::env::var("MW_NATIVE_EXPECTED_SOURCE_SHA").as_deref() != Ok(source.as_str())
        || source.len() != 40
        || !source
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        return Err("cubic X/Y snapshot requires its exact manual development context".into());
    }
    Ok(())
}

/// Read-only verification using the selected SDK's actual canonical serializer
/// and deterministic authoring realization. It never starts a provider.
fn cycle_verify_binding(
    film_path: &Path,
    inspection_path: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    use semwright_semantic_composition::{Digest, canonical_digest, strict_decode};
    for path in [film_path, inspection_path] {
        let metadata = fs::symlink_metadata(path)?;
        if !metadata.is_file()
            || metadata.file_type().is_symlink()
            || metadata.len() > 8 * 1024 * 1024
        {
            return Err("editable binding verification requires bounded regular originals".into());
        }
    }
    let film_bytes = fs::read(film_path)?;
    let inspection_bytes = fs::read(inspection_path)?;
    let film: semwright_motion_authoring::Film = strict_decode(&film_bytes)?;
    let inspection: serde_json::Value = strict_decode(&inspection_bytes)?;
    let project = inspection
        .get("project")
        .ok_or("managed inspection project missing")?;
    let binding: semwright_motion_authoring::ManagedBinding = serde_json::from_value(
        project
            .get("authoring")
            .ok_or("actual managed authoring binding missing")?
            .clone(),
    )?;
    binding.validate()?;
    if binding.intent != film {
        return Err("managed authoring intent differs from original Film".into());
    }
    let mut projection = project.clone();
    projection
        .as_object_mut()
        .ok_or("managed project is not an object")?
        .remove("authoring");
    if canonical_digest(&projection)? != binding.projection_digest
        || project.get("id").and_then(serde_json::Value::as_str) != Some(film.id.as_str())
        || project
            .pointer("/settings/width")
            .and_then(serde_json::Value::as_u64)
            != Some(u64::from(film.output.width))
        || project
            .pointer("/settings/height")
            .and_then(serde_json::Value::as_u64)
            != Some(u64::from(film.output.height))
        || project
            .pointer("/settings/fps")
            .and_then(serde_json::Value::as_u64)
            != Some(u64::from(film.output.frame_rate.num))
        || project
            .pointer("/settings/fps_denominator")
            .and_then(serde_json::Value::as_u64)
            .unwrap_or(1)
            != u64::from(film.output.frame_rate.den)
    {
        return Err("managed projection or clock differs from selected SDK binding".into());
    }
    println!(
        "{}",
        serde_json::to_string(&json!({
        "binding_derivation":"VERIFIED_BY_SELECTED_SDK", "native_execution":false,
        "film_sha256":Digest::of_bytes(&film_bytes),"inspection_sha256":Digest::of_bytes(&inspection_bytes),
        "intent_digest":binding.intent_digest,"realization_digest":binding.realization_digest,
        "projection_digest":binding.projection_digest}))?
    );
    Ok(())
}

/// The native production coordinator already restricts renderer failure
/// classes to a closed static allowlist. Map only these known static labels,
/// never echo a driver-supplied message or an opaque job reference to CI.
fn caption_native_closed_diagnostic(message: &str) -> (&'static str, &'static str) {
    const KNOWN: &[&str] = &[
        "arguments",
        "font_evidence",
        "project_stage",
        "vite_build",
        "frame_export",
        "browser_launch",
        "page_load",
        "render_wait",
        "render_wait_timeout",
        "renderer_state_frame_clock",
        "renderer_state_authoring_protocol",
        "renderer_log_authoring_protocol",
        "renderer_state_playback_protocol",
        "renderer_log_playback_protocol",
        "renderer_log_exporter_missing",
        "renderer_log_async_property",
        "renderer_state_webgl_unavailable",
        "renderer_log_webgl_unavailable",
        "renderer_state_model_invariant",
        "renderer_log_model_invariant",
        "renderer_state_authoring_model",
        "renderer_log_authoring_model",
        "renderer_state_invalid_scene",
        "renderer_log_invalid_scene",
        "renderer_state_range_error",
        "renderer_log_range_error",
        "renderer_state_type_error",
        "renderer_log_type_error",
        "renderer_state_semwright_native",
        "renderer_state_semwright_exporter",
        "renderer_state_motion_core",
        "renderer_state_motion_2d",
        "renderer_state_before_first_frame",
        "renderer_state_after_first_frame",
        "renderer_state_error",
        "renderer_log_error",
        "render_result_aborted",
        "render_result_error",
        "render_result_unknown",
        "render_nonzero",
        "runtime_module_load",
        "runtime_syntax",
        "runtime_permission",
        "runtime_oom",
        "runtime_killed",
        "runtime_cpu_limit",
        "runtime_file_size_limit",
        "runtime_signal",
        "observation",
        "finalize",
        "startup",
    ];
    if message.starts_with("Motion Canvas segment ")
        && message.contains(" render failed (category: ")
    {
        for &label in KNOWN {
            if message.ends_with(&format!(" render failed (category: {label})")) {
                return ("render_terminal", label);
            }
        }
        return ("render_terminal", "unclassified");
    }
    if message.contains("native verification")
        || message.contains("composition verification")
        || message.contains("verification findings")
        || message.contains("verification checks")
    {
        return ("native_verification", "unclassified");
    }
    if message.contains("render started but its terminal result is unconfirmed")
        || message.contains("render status")
        || message.contains("render result")
    {
        return ("render_readback", "unclassified");
    }
    if message.contains("composition.apply") || message.contains("composition apply") {
        return ("composition_apply", "unclassified");
    }
    if message.contains("composition.plan") || message.contains("composition plan") {
        return ("composition_plan", "unclassified");
    }
    if message.contains("Film realization") || message.contains("Film projection") {
        return ("film_projection", "unclassified");
    }
    ("unclassified", "unclassified")
}

/// Strict static gate vocabulary mirrored from Motionwright's bounded
/// caption-specific native verification. Do not pass through arbitrary text.
fn caption_native_closed_gate(message: &str) -> &'static str {
    const GATES: &[&str] = &[
        "caption_timing",
        "resolved_cues",
        "frame_coverage",
        "other_rule",
        "unresolved_findings",
        "findings_missing",
        "checks_missing",
        "incomplete",
        "not_native",
        "unclassified",
    ];
    for &gate in GATES {
        if message == format!("Motion Canvas caption native verification rejected (gate: {gate})") {
            return gate;
        }
    }
    "unclassified"
}

/// A deliberately NEW authorized project revision, not a render retry.
/// The single CI-generated stereo tone stands for measured PCM provenance;
/// captions are explicitly written by this fixture, not ASR or a person.
fn prepare_caption_source(
    database: &Path,
    wav_path: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    if std::env::var("GITHUB_ACTIONS").as_deref() != Ok("true") {
        return Err(
            "real caption source fixture is restricted to disposable GitHub runners".into(),
        );
    }
    let service = StudioService::open(database)?;
    let projects = service.projects(2)?;
    if projects.len() != 1 {
        return Err("caption fixture requires exactly one original project".into());
    }
    let original = &projects[0];
    if original.scenes.len() != 1
        || original.scenes[0].duration != RationalTime::new(2, 1)?
        || original.deliverables[0].burn_in_captions
        || !original.audio.voice_tracks.is_empty()
        || !original.audio.transcript.is_empty()
    {
        return Err(
            "caption fixture cannot alter a project with prior voice or caption state".into(),
        );
    }
    let sample_count = 96_000u32;
    let mut stream = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(wav_path)?;
    let data_len = sample_count.checked_mul(4).ok_or("CI WAV size overflow")?;
    stream.write_all(b"RIFF")?;
    stream.write_all(&(data_len + 36).to_le_bytes())?;
    stream.write_all(b"WAVEfmt ")?;
    stream.write_all(&16_u32.to_le_bytes())?;
    stream.write_all(&1_u16.to_le_bytes())?;
    stream.write_all(&2_u16.to_le_bytes())?;
    stream.write_all(&48_000_u32.to_le_bytes())?;
    stream.write_all(&192_000_u32.to_le_bytes())?;
    stream.write_all(&4_u16.to_le_bytes())?;
    stream.write_all(&16_u16.to_le_bytes())?;
    stream.write_all(b"data")?;
    stream.write_all(&data_len.to_le_bytes())?;
    for i in 0..sample_count {
        let left = ((i % 120) as i16 - 60) * 220;
        let right = ((i % 80) as i16 - 40) * 230;
        stream.write_all(&left.to_le_bytes())?;
        stream.write_all(&right.to_le_bytes())?;
    }
    stream.sync_all()?;
    drop(stream);

    let mut changed = service
        .import_voice_file(
            original.id,
            &RevisionStamp::from(original),
            "caption-measured-ci-source-v1",
            wav_path,
            VoiceImportMetadata {
                name: "synthetic-ci-tone.wav".into(),
                media_type: "audio/wav".into(),
                label: "Synthetic non-speech tone; not a narrator".into(),
            },
        )?
        .project;
    let track = changed
        .audio
        .voice_tracks
        .last()
        .ok_or("caption fixture source import did not produce a track")?
        .clone();
    if track.sample_rate_hz != 48_000
        || track.channels != 2
        || track.measured_duration != RationalTime::new(2, 1)?
    {
        return Err("actual PCM voice import did not match measured 48k stereo".into());
    }
    let mut profile = changed.deliverables[0].clone();
    profile.captions = true;
    profile.burn_in_captions = true;
    profile.voice_track_id = Some(track.id);
    changed = service
        .apply(
            changed.id,
            &RevisionStamp::from(&changed),
            "caption-activate-saved-profile",
            &Change::UpsertDeliverable { profile },
        )?
        .project;
    for (index, (start, end, text)) in [
        (
            RationalTime::new(1, 2)?,
            RationalTime::new(1, 1)?,
            "REAL NATIVE CAPTION PROOF",
        ),
        (
            RationalTime::new(6, 5)?,
            RationalTime::new(8, 5)?,
            "SECOND SOURCE-BOUND CUE",
        ),
    ]
    .into_iter()
    .enumerate()
    {
        changed = service
            .apply(
                changed.id,
                &RevisionStamp::from(&changed),
                &format!("caption-source-interval-{index}"),
                &Change::AddTranscriptSegment {
                    segment: TranscriptSegment {
                        emphasis: Vec::new(),
                        id: Uuid::now_v7(),
                        voice_track_id: track.id,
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
    let options = fixture_film_options(changed.scenes[0].id, 60)?;
    let projected = build_motion_canvas_segments(&changed, changed.deliverables[0].id, &options)?;
    if projected.len() != 1
        || projected[0].frame_count != 60
        || projected[0].film.cues.cues.len() != 2
        || !projected[0].film.assets.is_empty()
    {
        return Err("caption Film did not preserve the original source/frames".into());
    }
    let native = projected[0].film.cues.resolve()?;
    if native.len() != 2 {
        return Err("two exact Semwright native cues were not resolved".into());
    }
    println!(
        "{}",
        serde_json::to_string(&json!({
            "caption_source": "PASS",
            "project_id": changed.id,
            "generation": changed.generation,
            "revision": changed.revision,
            "voice_sha256": track.source_sha256,
            "native_cue_count": native.len(),
            "render_count": projected[0].frame_count,
            "first_caption_text": "REAL NATIVE CAPTION PROOF",
            "source": "measured_synthetic_non_speech_voice_CAS"
        }))?
    );
    Ok(())
}

/// One-way fingerprints of a native failure message: the whole text, the
/// text with digits folded, and its first 2..=8 words. Maintainers match
/// them against source literals; no message text leaves the process.
fn message_fingerprints(message: &str) -> serde_json::Value {
    use sha2::{Digest, Sha256};
    let short = |text: &str| hex::encode(&Sha256::digest(text.as_bytes())[..8]);
    let mut folded = String::with_capacity(message.len());
    let mut in_digits = false;
    for c in message.chars() {
        let digit = c.is_ascii_digit();
        if !digit {
            folded.push(c);
        } else if !in_digits {
            folded.push('#');
        }
        in_digits = digit;
    }
    let words: Vec<&str> = message.split_whitespace().collect();
    let prefixes: Vec<String> = (2..=8)
        .filter(|count| *count <= words.len())
        .map(|count| short(&words[..count].join(" ")))
        .collect();
    json!({ "full": short(message), "shape": short(&folded), "prefixes": prefixes })
}

/// One complete typed failure response for the existing AV consumer. Only the
/// original SDK enum and outcome bit define the top-level error. Secondary
/// journal observations never replace them, expose private text, or prove a job.
fn native_failure_envelope(
    error: &semwright_native_sdk::Error,
    receipts: &[motionwright_storage::ProductionReceipt],
    captions: bool,
) -> serde_json::Value {
    let closed_error =
        |code: semwright_native_sdk::ErrorCode, known: Option<bool>, message: &str| {
            let mut value = json!({ "code": code });
            if let Some(known) = known {
                value["outcome_known"] = json!(known);
            }
            if !message.is_empty() {
                value["message_fingerprints"] = message_fingerprints(message);
            }
            if message.contains("Provider capability generation is inactive") {
                // Preserve only this closed category recognized by the existing
                // consumer, never any prefix, suffix, path, job ref or provider log.
                value["message"] = json!("Provider capability generation is inactive");
            }
            value
        };
    let safe_receipts = receipts
        .iter()
        .take(256)
        .filter_map(|receipt| {
            let command = match receipt.command.as_str() {
                "driver.motion-canvas.composition.inspect" => {
                    "driver.motion-canvas.composition.inspect"
                }
                "driver.motion-canvas.composition.plan" => "driver.motion-canvas.composition.plan",
                "driver.motion-canvas.composition.apply" => {
                    "driver.motion-canvas.composition.apply"
                }
                "driver.motion-canvas.composition.verify" => {
                    "driver.motion-canvas.composition.verify"
                }
                "driver.motion-canvas.render.start" => "driver.motion-canvas.render.start",
                "driver.motion-canvas.render.status" => "driver.motion-canvas.render.status",
                "driver.motion-canvas.render.result" => "driver.motion-canvas.render.result",
                "driver.mlt-video.frames.encode" => "driver.mlt-video.frames.encode",
                "driver.mlt-video.av.mux" => "driver.mlt-video.av.mux",
                _ => return None,
            };
            let stage = match receipt.stage.as_str() {
                "dispatching" => "dispatching",
                "completed" => "completed",
                "failed_known" => "failed_known",
                "failed" => "failed",
                "outcome_unknown" => "outcome_unknown",
                _ => "unrecognized",
            };
            let mut payload = json!({});
            // Parse the already-existing SDK enum; do not invent another
            // error roster or forward an arbitrary code from JSON metadata.
            if let Some(observed) = receipt.payload.get("error")
                && let Some(code) = observed.get("code").and_then(|value| {
                    serde_json::from_value::<semwright_native_sdk::ErrorCode>(value.clone()).ok()
                })
            {
                payload["error"] = closed_error(
                    code,
                    observed
                        .get("outcome_known")
                        .and_then(serde_json::Value::as_bool),
                    observed
                        .get("message")
                        .and_then(serde_json::Value::as_str)
                        .unwrap_or(""),
                );
            }
            Some(json!({ "command": command, "stage": stage, "payload": payload }))
        })
        .collect::<Vec<_>>();
    let mut response = json!({
        "error": closed_error(error.code, Some(error.outcome_known), &error.message),
        "receipts": safe_receipts,
        "native_media_verified": false,
        "automatic_mutating_retry": false,
    });
    if captions {
        let (caption_stage, caption_native_class) =
            caption_native_closed_diagnostic(&error.message);
        response["caption_native_pixels"] = json!("NOT_VERIFIED");
        response["caption_stage"] = json!(caption_stage);
        response["caption_native_class"] = json!(caption_native_class);
        response["caption_verification_gate"] = json!(caption_native_closed_gate(&error.message));
        response["retry_authorized"] = json!(false);
    }
    response
}

fn write_native_failure_response(
    stream: &mut impl Write,
    response: &serde_json::Value,
) -> Result<(), Box<dyn std::error::Error>> {
    serde_json::to_writer(&mut *stream, response)?;
    stream.write_all(b"\n")?;
    stream.flush()?;
    Ok(())
}

/// Keep the original SDK/journal diagnostic owner-local. A secondary write
/// failure must never erase or change the already-emitted typed failure.
fn retain_native_failure_diagnostic(path: &Path, diagnostic: &serde_json::Value) {
    let saved = (|| -> Result<(), Box<dyn std::error::Error>> {
        let mut file = OpenOptions::new().write(true).create_new(true).open(path)?;
        serde_json::to_writer_pretty(&mut file, diagnostic)?;
        file.write_all(b"\n")?;
        file.sync_all()?;
        Ok(())
    })();
    if saved.is_err() {
        eprintln!("native-owner-diagnostic=NOT_WRITTEN");
    }
}

async fn render(
    database: &Path,
    connection_path: &Path,
    evidence_path: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    render_requested(database, connection_path, evidence_path, false, None).await
}

async fn render_requested(
    database: &Path,
    connection_path: &Path,
    evidence_path: &Path,
    editable_cycle: bool,
    combined_master: Option<CombinedMaster<'_>>,
) -> Result<(), Box<dyn std::error::Error>> {
    let service = StudioService::open(database)?;
    let projects = service.projects(2)?;
    if projects.len() != 1 {
        return Err("native-render-e2e expected exactly one seeded project".into());
    }
    let project = projects.into_iter().next().expect("length checked");
    let scene = project
        .scenes
        .first()
        .ok_or("seeded project has no scene")?;
    let deliverable = project
        .deliverables
        .first()
        .ok_or("seeded project has no deliverable")?;

    let expected_frames = expected_fixture_frames(&project)?;
    if expected_frames == 60 && (deliverable.width, deliverable.height) != (1920, 1080) {
        return Err("native-render-e2e expected the canonical 1920x1080 master".into());
    }

    let connection = ProductionConnection::load(connection_path)?;
    if connection.resource != project.resource_key() {
        return Err("owner-provisioned connection is not bound to the seeded project".into());
    }
    let request_id = if editable_cycle {
        require_cycle_selection()?;
        if cycle_node(&project)?.style.fill.as_deref() != Some("#E85A35")
            || deliverable.burn_in_captions
        {
            return Err("editable cycle render requires the single committed fill edit".into());
        }
        "native-source-cycle-edited-authorized-render"
    } else if deliverable.burn_in_captions {
        "native-caption-first-authorized-render"
    } else {
        "native-render-real-driver-host"
    };
    if editable_cycle {
        for suffix in ["apply", "render-start"] {
            if service
                .latest_production_receipt(project.id, &format!("{request_id}:motion:0:{suffix}"))?
                .is_some()
            {
                return Err("editable cycle refuses an existing native operation receipt".into());
            }
        }
    }
    let output_root = connection.output_root.clone();
    let coordinator = ProductionCoordinator::new(service.clone(), connection)?;
    let saved_audio = if let Some(CombinedMaster::SavedMix { evidence }) = &combined_master {
        let root = evidence
            .parent()
            .ok_or("SavedMix evidence parent is absent")?;
        Some(native_saved_mix_e2e::prepare(
            &service,
            &project,
            &output_root,
            root,
        )?)
    } else {
        None
    };
    let options = if expected_frames == 540 {
        FilmBuildOptions {
            frame_rate: Rate::new(30, 1)?,
            font_family: "Instrument Sans Variable".into(),
            mono_font_family: "IBM Plex Mono".into(),
            scene_intents: project
                .scenes
                .iter()
                .map(|scene| SceneFilmIntent {
                    scene_id: scene.id,
                    role: NarrativeRole::Mechanism,
                    archetype: Archetype::ObjectSpotlight,
                })
                .collect(),
        }
    } else {
        fixture_film_options(scene.id, expected_frames)?
    };
    let result = match coordinator
        .render_motion_canvas_segments(
            project.id,
            &RevisionStamp::from(&project),
            request_id,
            deliverable.id,
            &options,
        )
        .await
    {
        Ok(result) => result,
        Err(error) => {
            // The original typed error reaches stdout before optional journal
            // retention. No secondary observation can replace UNKNOWN.
            let receipts = coordinator.receipts(project.id, 128).unwrap_or_default();
            let response = native_failure_envelope(&error, &receipts, deliverable.burn_in_captions);
            if write_native_failure_response(&mut std::io::stdout().lock(), &response).is_err() {
                eprintln!("native-failure-response=NOT_WRITTEN");
            }
            let diagnostic = json!({
                "native_render_e2e": "FAIL",
                "project_id": project.id,
                "generation": project.generation,
                "revision": project.revision,
                "error": &error,
                "receipts": &receipts,
            });
            retain_native_failure_diagnostic(
                &evidence_path.with_file_name("motionwright-render-diagnostic.json"),
                &diagnostic,
            );
            if deliverable.burn_in_captions {
                eprintln!(
                    "native-caption-producer=NOT_VERIFIED category={:?} outcome_known={}",
                    error.code, error.outcome_known
                );
                return Err("Source-bound caption render failed; no retry authorized".into());
            }
            eprintln!("native-render-producer=NOT_VERIFIED");
            // Result main may add only this fixed stderr diagnostic. It must
            // never append the provider Error Debug to a JSON response.
            return Err(
                "Native render failed; reconcile the original operation before further effects"
                    .into(),
            );
        }
    };

    if result.generation != project.generation
        || result.revision != project.revision
        || result.segments.len() != 1
        || result.segments[0].frame_count != expected_frames
    {
        return Err("native render evidence is not bound to the expected project revision".into());
    }
    let segment = &result.segments[0];
    if segment
        .artifact
        .get("frame_count")
        .and_then(|value| value.as_u64())
        != Some(expected_frames)
    {
        return Err(
            "native Motion Canvas artifact did not report the fixture's exact expected frame count"
                .into(),
        );
    }
    if segment
        .verification
        .pointer("/report/support_level")
        .and_then(|value| value.as_str())
        != Some("native")
    {
        return Err("native Motion Canvas verification support level was not native".into());
    }

    let parent = evidence_path
        .parent()
        .ok_or("evidence destination has no parent")?;
    if !parent.is_dir() {
        return Err("evidence destination parent must already exist".into());
    }
    let body = serde_json::to_vec_pretty(&result)?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(evidence_path)?;
    file.write_all(&body)?;
    file.write_all(b"\n")?;
    file.sync_all()?;

    let render_response = json!({
        "native_render_e2e": "PASS",
        "project_id": project.id,
        "generation": project.generation,
        "revision": project.revision,
        "segment_id": segment.segment_id,
        "frame_count": segment.frame_count,
        "job_ref": segment.job_ref,
        "artifact": segment.artifact,
        "evidence": evidence_path
    });
    if let Some(combined) = combined_master {
        if editable_cycle {
            return Err("Editable cycle does not admit a combined AV master".into());
        }
        let (audio_relative, audio_sha256, master_evidence_path) = match combined {
            CombinedMaster::FixtureAudio {
                relative,
                sha256,
                evidence,
            } => (relative, sha256, evidence),
            CombinedMaster::SavedMix { evidence } => {
                let audio = saved_audio
                    .as_ref()
                    .ok_or("SavedMix native preparation is absent")?;
                (
                    audio.relative_path.as_str(),
                    audio.sha256.as_str(),
                    evidence,
                )
            }
        };
        // The original Film/root, cumulative debits and producer permissions
        // remain attached to this exact authenticated native coordinator.
        let master_response = master_with_coordinator(
            &coordinator,
            &project,
            &result,
            audio_relative,
            audio_sha256,
            master_evidence_path,
        )
        .await?;
        if saved_audio.is_some() {
            native_saved_mix_e2e::verify_source(
                &service,
                &service.project(project.id)?,
                master_evidence_path
                    .parent()
                    .ok_or("SavedMix evidence parent is absent")?,
            )?;
            drop(coordinator);
            service.prepare_read_only_handoff()?;
        }
        println!(
            "{}",
            serde_json::to_string(&json!({
                "native_render_master_e2e": "PASS",
                "render": render_response,
                "master": master_response
            }))?
        );
    } else {
        if [
            "MOTIONWRIGHT_NATIVE_GEOMETRY_E2E",
            "MOTIONWRIGHT_NATIVE_LAYER_ORDER_E2E",
            "MOTIONWRIGHT_NATIVE_CLIP_E2E",
        ]
        .iter()
        .any(|selection| std::env::var(selection).as_deref() == Ok("1"))
        {
            // The authenticated Host/Coordinator writer finished its effect.
            // Every selected same-Store readback, not only geometry, requires
            // the original WAL-to-DELETE handoff before a *new* read-only
            // StudioServiceReader. No replay, copied database or weaker reader.
            drop(coordinator);
            service.prepare_read_only_handoff()?;
        }
        println!("{}", serde_json::to_string(&render_response)?);
    }
    Ok(())
}

async fn master_with_coordinator(
    coordinator: &ProductionCoordinator,
    project: &motionwright_domain::Project,
    motion: &MotionCanvasRenderEvidence,
    audio_relative: &str,
    audio_sha256: &str,
    evidence_path: &Path,
) -> Result<serde_json::Value, Box<dyn std::error::Error>> {
    let deliverable = project
        .deliverables
        .first()
        .ok_or("seeded project has no deliverable")?;

    let expected_frames = expected_fixture_frames(project)?;
    let audio = MltAudioArtifact {
        relative_path: audio_relative.to_owned(),
        sha256: audio_sha256.to_owned(),
        sample_rate: 48_000,
        channels: 2,
    };

    let result = match coordinator
        .assemble_mlt_av_master(
            project.id,
            &RevisionStamp::from(project),
            MltAvMasterRequest {
                request_id: "native-av-master-real-driver-host",
                deliverable_id: deliverable.id,
                motion,
                audio: &audio,
                sync: None,
            },
        )
        .await
    {
        Ok(result) => result,
        Err(error) => {
            let receipts = coordinator.receipts(project.id, 256).unwrap_or_default();
            let response = native_failure_envelope(&error, &receipts, deliverable.burn_in_captions);
            if write_native_failure_response(&mut std::io::stdout().lock(), &response).is_err() {
                eprintln!("native-failure-response=NOT_WRITTEN");
            }
            let diagnostic = json!({
                "native_av_master_e2e": "FAIL",
                "project_id": project.id,
                "generation": project.generation,
                "revision": project.revision,
                "error": &error,
                "receipts": &receipts,
            });
            retain_native_failure_diagnostic(
                &evidence_path.with_file_name("motionwright-av-master-diagnostic.json"),
                &diagnostic,
            );
            eprintln!("native-av-master-producer=NOT_VERIFIED");
            return Err(
                "Native AV master failed; reconcile the original operation before further effects"
                    .into(),
            );
        }
    };

    if result.generation != project.generation
        || result.revision != project.revision
        || result.deliverable_id != deliverable.id
        || result.frame_count != expected_frames
        || result.frame_rate != Rate::new(30, 1)?
        || result
            .master
            .get("profile")
            .and_then(|value| value.as_str())
            != Some("h264-aac-mp4")
        || result
            .master
            .pointer("/media/video")
            .and_then(|value| value.as_bool())
            != Some(true)
        || result
            .master
            .pointer("/media/audio")
            .and_then(|value| value.as_bool())
            != Some(true)
    {
        return Err("native AV master evidence does not match the certified profile".into());
    }

    let parent = evidence_path
        .parent()
        .ok_or("AV evidence destination has no parent")?;
    if !parent.is_dir() {
        return Err("AV evidence destination parent must already exist".into());
    }
    let body = serde_json::to_vec_pretty(&result)?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(evidence_path)?;
    file.write_all(&body)?;
    file.write_all(b"\n")?;
    file.sync_all()?;

    Ok(json!({
        "native_av_master_e2e": "PASS",
        "project_id": project.id,
        "generation": project.generation,
        "revision": project.revision,
        "frame_count": result.frame_count,
        "profile": result.master.get("profile"),
        "artifact": result.master.get("artifact"),
        "decoded_audio": result.decoded_audio,
        "evidence": evidence_path
    }))
}

async fn master(
    database: &Path,
    connection_path: &Path,
    motion_evidence_path: &Path,
    audio_relative: String,
    audio_sha256: String,
    evidence_path: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    let service = StudioService::open(database)?;
    let projects = service.projects(2)?;
    if projects.len() != 1 {
        return Err("native AV master expected exactly one seeded project".into());
    }
    let project = projects.into_iter().next().expect("length checked");
    let motion_bytes = fs::read(motion_evidence_path)?;
    if motion_bytes.len() > 8 * 1024 * 1024 {
        return Err("Motion Canvas evidence exceeds the acceptance bound".into());
    }
    let motion: MotionCanvasRenderEvidence = serde_json::from_slice(&motion_bytes)?;
    let connection = ProductionConnection::load(connection_path)?;
    if connection.resource != project.resource_key() {
        return Err("owner-provisioned connection is not bound to the seeded project".into());
    }
    let coordinator = ProductionCoordinator::new(service, connection)?;
    let response = master_with_coordinator(
        &coordinator,
        &project,
        &motion,
        &audio_relative,
        &audio_sha256,
        evidence_path,
    )
    .await?;
    println!("{}", serde_json::to_string(&response)?);
    Ok(())
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args_os().skip(1);
    let command = args
        .next()
        .and_then(|value| value.into_string().ok())
        .unwrap_or_else(|| usage());

    match command.as_str() {
        "blend-source" => {
            let database = path_arg(&mut args);
            let studio = path_arg(&mut args);
            let studio_sha256 = text_arg(&mut args);
            let output = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            native_blend_e2e::capture(&database, &studio, &studio_sha256, &output)
        }
        "clip-seed" => {
            let database = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            seed_clip(&database)
        }
        "clip-before" | "clip-pose-before" => {
            let database = path_arg(&mut args);
            let output = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            if command == "clip-pose-before" {
                native_clip_group_e2e::before_pose(&database, &output)
            } else {
                native_clip_group_e2e::before(&database, &output)
            }
        }
        "clip-capture" | "clip-pose-capture" => {
            let database = path_arg(&mut args);
            let before = path_arg(&mut args);
            let studio = path_arg(&mut args);
            let expected = text_arg(&mut args);
            let output = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            if command == "clip-pose-capture" {
                native_clip_group_e2e::capture_pose(&database, &before, &studio, &expected, &output)
            } else {
                native_clip_group_e2e::capture(&database, &before, &studio, &expected, &output)
            }
        }
        "clip-readback" | "clip-pose-readback" => {
            let database = path_arg(&mut args);
            let source = path_arg(&mut args);
            let expected = text_arg(&mut args);
            let output = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            if command == "clip-pose-readback" {
                native_clip_group_e2e::readback_pose(&database, &source, &expected, &output)
            } else {
                native_clip_group_e2e::readback(&database, &source, &expected, &output)
            }
        }
        "layer-order-seed" => {
            let database = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            seed_layer_order(&database)
        }
        "layer-order-before" => {
            let database = path_arg(&mut args);
            let source = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            native_layer_order_e2e::before(&database, &source)
        }
        "layer-order-capture" => {
            let database = path_arg(&mut args);
            let before = path_arg(&mut args);
            let studio = path_arg(&mut args);
            let expected = text_arg(&mut args);
            let output = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            native_layer_order_e2e::capture(&database, &before, &studio, &expected, &output)
        }
        "layer-order-readback" => {
            let database = path_arg(&mut args);
            let source = path_arg(&mut args);
            let expected = text_arg(&mut args);
            let output = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            native_layer_order_e2e::readback(&database, &source, &expected, &output)
        }
        "geometry-seed" => {
            let database = path_arg(&mut args);
            let source_receipt = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            native_geometry_e2e::seed(&database, &source_receipt)
        }
        "geometry-capture-hold" => {
            let database = path_arg(&mut args);
            let source_receipt = path_arg(&mut args);
            let studio_receipt = path_arg(&mut args);
            let expected_studio_sha = text_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            native_geometry_e2e::capture_hold(
                &database,
                &source_receipt,
                &studio_receipt,
                &expected_studio_sha,
            )
        }
        "geometry-readback" => {
            let database = path_arg(&mut args);
            let source_receipt = path_arg(&mut args);
            let expected_sha = text_arg(&mut args);
            let report = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            native_geometry_e2e::readback(&database, &source_receipt, &expected_sha, &report)
        }
        "cycle-verify-binding" => {
            let film = path_arg(&mut args);
            let inspection = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            cycle_verify_binding(&film, &inspection)
        }
        "cycle-snapshot" => {
            require_cycle_snapshot_selection()?;
            let database = path_arg(&mut args);
            let directory = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            cycle_snapshot(&database, &directory)
        }
        "cycle-edit" => {
            require_cycle_selection()?;
            let database = path_arg(&mut args);
            let before = path_arg(&mut args);
            let directory = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            cycle_edit(&database, &before, &directory)
        }
        "cycle-render-edited" => {
            require_cycle_selection()?;
            let database = path_arg(&mut args);
            let connection = path_arg(&mut args);
            let evidence = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            render_requested(&database, &connection, &evidence, true, None).await
        }
        "seed-composition" => {
            let database = path_arg(&mut args);
            let project_json = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            seed_composition(&database, &project_json)
        }
        "seed-procedural" => {
            let database = path_arg(&mut args);
            let mode = text_arg(&mut args);
            let project_json = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            seed_procedural(&database, &mode, &project_json)
        }
        "seed-measured" => {
            let database = path_arg(&mut args);
            let project_json = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            seed_measured(&database, &project_json)
        }
        "seed-stage" => {
            let database = path_arg(&mut args);
            let frame = text_arg(&mut args);
            let project_json = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            seed_stage(&database, &frame, &project_json)
        }
        "seed-hero" => {
            let database = path_arg(&mut args);
            let aspect = text_arg(&mut args);
            let project_json = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            seed_hero(&database, &aspect, &project_json)
        }
        "seed" => {
            let database = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            seed(&database)
        }
        "caption-prepare" => {
            let database = path_arg(&mut args);
            let wav = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            prepare_caption_source(&database, &wav)
        }
        "film" => {
            let database = path_arg(&mut args);
            let evidence = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            export_direct_parity_film(&database, &evidence)
        }
        "render" => {
            let database = path_arg(&mut args);
            let connection = path_arg(&mut args);
            let evidence = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            render(&database, &connection, &evidence).await
        }
        "seed-tauri-audio" => {
            let database = path_arg(&mut args);
            let private_root = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            native_saved_mix_e2e::seed_tauri_audio(&database, &private_root)
        }
        "tauri-audio-readback" => {
            let database = path_arg(&mut args);
            let private_root = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            native_saved_mix_e2e::tauri_audio_readback(&database, &private_root)
        }
        "seed-saved-mix" => {
            let database = path_arg(&mut args);
            let sources = path_arg(&mut args);
            let evidence = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            native_saved_mix_e2e::seed(&database, &sources, &evidence)
        }
        "saved-mix-readback" => {
            let database = path_arg(&mut args);
            let evidence = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            native_saved_mix_e2e::readback(&database, &evidence)
        }
        "render-master-saved-mix" => {
            let database = path_arg(&mut args);
            let connection = path_arg(&mut args);
            let render_evidence = path_arg(&mut args);
            let master_evidence = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            render_requested(
                &database,
                &connection,
                &render_evidence,
                false,
                Some(CombinedMaster::SavedMix {
                    evidence: &master_evidence,
                }),
            )
            .await
        }
        "render-master" => {
            let database = path_arg(&mut args);
            let connection = path_arg(&mut args);
            let render_evidence = path_arg(&mut args);
            let audio_relative = text_arg(&mut args);
            let audio_sha256 = text_arg(&mut args);
            let master_evidence = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            render_requested(
                &database,
                &connection,
                &render_evidence,
                false,
                Some(CombinedMaster::FixtureAudio {
                    relative: &audio_relative,
                    sha256: &audio_sha256,
                    evidence: &master_evidence,
                }),
            )
            .await
        }
        "master" => {
            let database = path_arg(&mut args);
            let connection = path_arg(&mut args);
            let motion_evidence = path_arg(&mut args);
            let audio_relative = text_arg(&mut args);
            let audio_sha256 = text_arg(&mut args);
            let evidence = path_arg(&mut args);
            if args.next().is_some() {
                usage();
            }
            master(
                &database,
                &connection,
                &motion_evidence,
                audio_relative,
                audio_sha256,
                &evidence,
            )
            .await
        }
        _ => usage(),
    }
}

fn seed_hero(
    database: &Path,
    aspect: &str,
    project_json: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    let split = aspect.starts_with("split-");
    let metric = aspect.starts_with("metric-");
    let step = aspect.starts_with("step-");
    let contrast = aspect.starts_with("contrast-");
    let quote = aspect.starts_with("quote-");
    let shape = aspect
        .strip_prefix("split-")
        .or_else(|| aspect.strip_prefix("metric-"))
        .or_else(|| aspect.strip_prefix("step-"))
        .or_else(|| aspect.strip_prefix("contrast-"))
        .or_else(|| aspect.strip_prefix("quote-"))
        .unwrap_or(aspect);
    let (width, height) = match shape {
        "landscape" => (1920, 1080),
        "portrait" => (1080, 1920),
        "square" => (1080, 1080),
        _ => return Err("native composition must have a bounded family/aspect".into()),
    };
    let service = StudioService::open(database)?;
    if !service.projects(2)?.is_empty() {
        return Err("hero seed database must start empty".into());
    }
    let label = if split {
        "SplitExplanation"
    } else if metric {
        "MetricEvidence"
    } else if step {
        "StepSequence"
    } else if contrast {
        "ContrastComparison"
    } else if quote {
        "EditorialQuote"
    } else {
        "ProductHeroReveal"
    };
    let initial = service.create_project(&format!("{label} native acceptance"))?;
    let scene_project = service
        .apply(
            initial.id,
            &initial.stamp(),
            "hero-seed-scene",
            &Change::AddScene {
                name: label.into(),
                objective: "Evaluate native typography, staggered entrances, spatial layout and editable preservation".into(),
                duration_seconds: 6,
            },
        )?
        .project;
    let scene_id = scene_project.scenes[0].id;
    let hero_project = service
        .apply(
            scene_project.id,
            &scene_project.stamp(),
            "hero-seed-component",
            &Change::UpsertProductHero {
                instance_id: Uuid::parse_str("00000000-0000-4000-8000-000000000005")?,
                scene_id,
                config: if contrast {
                    motionwright_domain::HeroConfig {
                        layout: motionwright_domain::HeroLayout::ContrastComparison,
                        eyebrow: "ORIGINAL CREATIVE / CONCEPT STUDY".into(),
                        headline: "A manual first step".into(),
                        body: "A second authored direction with a clear visual purpose".into(),
                        wordmark: "STUDY".into(),
                        accent: "#86C8D1".into(),
                        ..motionwright_domain::HeroConfig::default()
                    }
                } else if quote {
                    motionwright_domain::HeroConfig {
                        layout: motionwright_domain::HeroLayout::EditorialQuote,
                        eyebrow: "ILLUSTRATIVE EDITORIAL / NO ENDORSEMENT".into(),
                        headline: "An idea can change the story".into(),
                        body: "Original editorial context with no fabricated attribution".into(),
                        wordmark: "QUOTE".into(),
                        accent: "#86C8D1".into(),
                        ..motionwright_domain::HeroConfig::default()
                    }
                } else if metric {
                    motionwright_domain::HeroConfig {
                        layout: motionwright_domain::HeroLayout::MetricEvidence,
                        eyebrow: "AUTHOR SUPPLIED / VALIDATION REQUIRED".into(),
                        headline: "42% growth".into(),
                        body: "An editorial statement is not measured evidence until its source is attached and verified.".into(),
                        wordmark: "DATA".into(),
                        accent: "#D9A46E".into(),
                        ..motionwright_domain::HeroConfig::default()
                    }
                } else if step {
                    motionwright_domain::HeroConfig {
                        layout: motionwright_domain::HeroLayout::StepSequence,
                        eyebrow: "WORKFLOW / AUTHOR WRITTEN STEP".into(),
                        headline: "Inspect the result".into(),
                        body: "Review the native source state and confirm what changed before proceeding to the next action.".into(),
                        wordmark: "02".into(),
                        accent: "#D9A46E".into(),
                        ..motionwright_domain::HeroConfig::default()
                    }
                } else if split {
                    motionwright_domain::HeroConfig {
                        layout: motionwright_domain::HeroLayout::SplitExplanation,
                        eyebrow: "MOTIONWRIGHT / EXPLANATION".into(),
                        headline: "The problem\nand the approach".into(),
                        body: "A clear second part explains what changes, without inventing software evidence.".into(),
                        wordmark: "WHY".into(),
                        ..motionwright_domain::HeroConfig::default()
                    }
                } else {
                    motionwright_domain::HeroConfig::default()
                },
            },
        )?
        .project;
    let mut profile = hero_project.deliverables[0].clone();
    profile.width = width;
    profile.height = height;
    profile.name = format!("{label} / {shape}");
    let project = service
        .apply(
            hero_project.id,
            &hero_project.stamp(),
            "hero-seed-aspect",
            &Change::UpsertDeliverable { profile },
        )?
        .project;
    let mut output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(project_json)?;
    output.write_all(&serde_json::to_vec_pretty(&project)?)?;
    output.write_all(b"\n")?;
    output.sync_all()?;
    let deliverable = &project.deliverables[0];
    let expected_layout = motionwright_domain::realize_product_hero(
        project.production_design.heroes[0].id,
        &project.production_design.heroes[0].config,
        width,
        height,
    )?;
    let mut layout_output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(project_json.with_file_name("expected-component-layout.json"))?;
    layout_output.write_all(&serde_json::to_vec_pretty(&json!({
        "schema": "motionwright.component-layout-regions/1",
        "project_id": project.id, "generation": project.generation, "revision": project.revision,
        "width": width, "height": height, "nodes": expected_layout
    }))?)?;
    layout_output.sync_all()?;
    let bundle_path = project_json.with_file_name("hero.motionwright");
    service.export_project_bundle(project.id, &bundle_path)?;
    let validation_root = tempfile::tempdir()?;
    let destination = StudioService::open(validation_root.path().join("import.sqlite3"))?;
    let inspected = destination.inspect_project_bundle(&bundle_path)?;
    let imported = destination.import_project_bundle(&bundle_path)?;
    if !inspected.project.rotates_generation
        || imported.generation == project.generation
        || imported.id != project.id
        || imported.revision != project.revision
        || imported.production_design != project.production_design
        || imported.scenes != project.scenes
    {
        return Err(
            "portable hero round-trip changed authored state or reused source authority".into(),
        );
    }
    if destination
        .apply(
            imported.id,
            &project.stamp(),
            "old-source-authority",
            &Change::RenameProject {
                title: "Must not apply".into(),
            },
        )
        .is_ok()
    {
        return Err("portable hero accepted a stale source generation".into());
    }
    let mut bundle_check = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(project_json.with_file_name("bundle-import-check.json"))?;
    bundle_check.write_all(&serde_json::to_vec_pretty(&json!({
        "schema": "motionwright.creative-bundle-roundtrip/1", "project_id": project.id,
        "source_generation": project.generation, "import_generation": imported.generation,
        "revision": project.revision, "project_schema": imported.schema_version,
        "semantic_state_preserved": true, "generation_rotated": true,
        "old_generation_write_rejected": true, "bundle": "hero.motionwright",
        "event_count": inspected.project.event_count, "blob_count": inspected.blob_count,
        "creative_approval": "required", "renderer_grants_imported": false
    }))?)?;
    bundle_check.sync_all()?;
    println!(
        "{}",
        serde_json::to_string(&json!({
            "fixture": if split { "split-explanation/1" }
                else if metric { "metric-evidence/1" }
                else if step { "step-sequence/1" }
                else if contrast { "contrast-comparison/1" }
                else if quote { "editorial-quote/1" }
                else { "product-hero-reveal/1" }, "project_id": project.id, "resource": project.resource_key(),
            "generation": project.generation, "revision": project.revision, "scene_id": scene_id,
            "deliverable_id": deliverable.id, "width": width, "height": height, "frame_count": 180,
            "creative_approval": "required"
        }))?
    );
    Ok(())
}

/// Two independent GENERIC frame silhouettes. The content is a deliberately
/// original, synthetic semantic UI study, NEVER an authenticated product
/// screenshot or a third-party device/brand representation.
fn seed_stage(
    database: &Path,
    frame: &str,
    project_json: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    use motionwright_domain::{
        ProductStageConfig, STAGE_ROLES, StageFrame, realize_product_stage, stage_node_id,
    };
    let frame_kind = match frame {
        "browser" | "camera" => StageFrame::Browser,
        "handset" => StageFrame::GenericHandset,
        _ => return Err("ProductStage native fixture frame must be browser or handset".into()),
    };
    let service = StudioService::open(database)?;
    if !service.projects(2)?.is_empty() {
        return Err("ProductStage source fixture must use a fresh owner-local database".into());
    }
    let initial = service.create_project("SYNTHETIC original UI / NOT A CAPTURE")?;
    let scene = service
        .apply(
            initial.id,
            &initial.stamp(),
            "stage-scene",
            &Change::AddScene {
                name: format!("Original generic {frame} graphic"),
                objective: "Test native semantic original UI, never real screen capture".into(),
                duration_seconds: 6,
            },
        )?
        .project;
    let scene_id = scene.scenes[0].id;
    let id = Uuid::parse_str("00000000-0000-4000-8000-000000000005")?;
    let first_config=ProductStageConfig {
        frame:frame_kind,
        author_attestation:"I authored the original generic test-only screen design and authorize this technical render.".into(),
        animate_focus:frame != "camera",
        ..ProductStageConfig::default()
    };
    let first = service
        .apply(
            scene.id,
            &scene.stamp(),
            "stage-first-original",
            &Change::UpsertProductStage {
                instance_id: id,
                scene_id,
                config: first_config.clone(),
            },
        )?
        .project;
    let screen_id = stage_node_id(id, "screen");
    let focus_id = stage_node_id(id, "focus_marker");
    let original_screen = first.scenes[0]
        .nodes
        .iter()
        .find(|node| node.id == screen_id)
        .ok_or("missing original stage screen")?
        .clone();
    let original_focus = first.scenes[0]
        .nodes
        .iter()
        .find(|node| node.id == focus_id)
        .ok_or("missing original focus object")?
        .clone();
    let original_camera = first.scenes[0].camera.clone();
    let config = ProductStageConfig {
        screen_heading: "Clear original workflow".into(),
        screen_detail: "Editable original interface".into(),
        action_label: "Continue".into(),
        ..first_config
    };
    let changed = service
        .apply(
            first.id,
            &first.stamp(),
            "stage-replace-authored-copy",
            &Change::UpsertProductStage {
                instance_id: id,
                scene_id,
                config: config.clone(),
            },
        )?
        .project;
    if changed.scenes[0].nodes.len() != STAGE_ROLES.len()
        || changed.scenes[0].camera != original_camera
        || changed.scenes[0]
            .nodes
            .iter()
            .find(|node| node.id == screen_id)
            != Some(&original_screen)
        || changed.scenes[0]
            .nodes
            .iter()
            .find(|node| node.id == focus_id)
            != Some(&original_focus)
        || changed.production_design.stages[0].config != config
    {
        return Err("ProductStage content replacement changed original camera/screen/focus or instance identity".into());
    }
    let mut profile = changed.deliverables[0].clone();
    profile.name = format!("ProductStage / original {frame} 16:9");
    let profiled = service
        .apply(
            changed.id,
            &changed.stamp(),
            "stage-native-profile",
            &Change::UpsertDeliverable { profile },
        )?
        .project;
    let project = if frame == "camera" {
        let reframe = motionwright_domain::CameraReframe {
            id: Uuid::parse_str("00000000-0000-4000-8000-000000000203")?,
            scene_id,
            component_version: motionwright_domain::CAMERA_REFRAME_VERSION,
            start_center_x: 960.0,
            start_center_y: 540.0,
            end_center_x: 978.0,
            end_center_y: 540.0,
            duration_frames: 90,
            detail_return: None,
        };
        service
            .apply(
                profiled.id,
                &profiled.stamp(),
                "camera-original-native",
                &Change::UpsertCameraReframe { reframe },
            )?
            .project
    } else {
        profiled
    };
    let mut output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(project_json)?;
    output.write_all(&serde_json::to_vec_pretty(&project)?)?;
    output.write_all(b"\n")?;
    output.sync_all()?;
    let realized = realize_product_stage(id, &config, 1920, 1080)?;
    if realized != project.production_design.stages[0].baseline {
        return Err(
            "ProductStage native source differs from exact deterministic semantic realization"
                .into(),
        );
    }
    let layout = project_json.with_file_name("expected-stage-layout.json");
    let mut layout_output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&layout)?;
    layout_output.write_all(&serde_json::to_vec_pretty(&json!({
        "schema":"motionwright.product-stage-original-layout/1",
        "project_id":project.id,"generation":project.generation,"revision":project.revision,
        "frame":frame,"width":1920,"height":1080,"nodes":realized,
        "creative_approval":"required",
        "source_rights":"synthetic_original_declared_not_independently_attested",
    }))?)?;
    layout_output.sync_all()?;

    let bundle_path = project_json.with_file_name("stage.motionwright");
    service.export_project_bundle(project.id, &bundle_path)?;
    let import_folder = tempfile::tempdir()?;
    let imported_service = StudioService::open(import_folder.path().join("import.sqlite3"))?;
    let inspected = imported_service.inspect_project_bundle(&bundle_path)?;
    let imported = imported_service.import_project_bundle(&bundle_path)?;
    if !inspected.project.rotates_generation
        || imported.generation == project.generation
        || imported.id != project.id
        || imported.revision != project.revision
        || imported.production_design != project.production_design
        || imported.scenes != project.scenes
    {
        return Err(
            "ProductStage portable bundle changed authored screen or reused generation".into(),
        );
    }
    if imported_service
        .apply(
            imported.id,
            &project.stamp(),
            "stale-stage-bundle-generation",
            &Change::RenameProject {
                title: "Must be rejected".into(),
            },
        )
        .is_ok()
    {
        return Err("ProductStage bundle accepted an old generation write".into());
    }
    let bundle_receipt = project_json.with_file_name("bundle-import-check.json");
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&bundle_receipt)?;
    file.write_all(&serde_json::to_vec_pretty(&json!({
        "schema":"motionwright.original-product-stage-bundle/1",
        "source_generation":project.generation,"import_generation":imported.generation,
        "project_schema":imported.schema_version,
        "semantic_state_preserved":true,"generation_rotated":true,
        "old_generation_write_rejected":true,
        "scene_camera_preserved":true,"screen_focus_preserved":true,
        "bundle":"stage.motionwright","creative_approval":"required",
        "renderer_grants_imported":false,
    }))?)?;
    file.sync_all()?;
    let deliverable = &project.deliverables[0];
    println!(
        "{}",
        serde_json::to_string(&json!({
            "fixture":if frame=="camera" {"camera-reframe/1"} else {"product-stage-original/1"},
            "camera_reframe_id": if frame=="camera" {
                Some(Uuid::parse_str("00000000-0000-4000-8000-000000000203")?)
            } else { None },
            "stage_frame":frame,
            "project_id":project.id,"resource":project.resource_key(),
            "generation":project.generation,"revision":project.revision,
            "scene_id":scene_id,"deliverable_id":deliverable.id,
            "width":deliverable.width,"height":deliverable.height,"frame_count":180,
            "stage_instance_id":id,"screen_id":screen_id,"focus_id":focus_id,
            "original_graphic":true,"real_product_capture":false,
            "synthetic_source_only":true,"rights_verification":"author_declaration_not_audited",
            "creative_approval":"required",
        }))?
    );
    Ok(())
}

/// The source values here are plainly synthetic technical test fixtures,
/// not real product metrics, measured conversions, or marketing claims.
/// Actual versioned JSON source files are ingested into the owner-local CAS.
fn seed_measured(database: &Path, project_json: &Path) -> Result<(), Box<dyn std::error::Error>> {
    use motionwright_domain::{
        MEASURED_DATA_SCHEMA, MeasuredDatum, MeasuredTable, MeasuredUnit, MeasuredView,
    };
    let service = StudioService::open(database)?;
    if !service.projects(2)?.is_empty() {
        return Err("measured native fixture requires empty database".into());
    }
    let mut project = service.create_project("SYNTHETIC measured-data native E2E")?;
    project = service
        .apply(
            project.id,
            &project.stamp(),
            "measured-native-scene",
            &Change::AddScene {
                name: "Synthetic figures / technical fixture".into(),
                objective:
                    "Render source-bound native Canvas shapes, not certified campaign statistics"
                        .into(),
                duration_seconds: 6,
            },
        )?
        .project;
    let scene_id = project.scenes[0].id;

    // The underlying file and its exact digest are owned by the existing
    // StudioService asset importer, not by a new data execution path.
    let source_one = project_json.with_file_name("synthetic-measured-v1.json");
    let source_two = project_json.with_file_name("synthetic-measured-v2.json");
    let input = |milli: i64| -> Vec<MeasuredDatum> {
        vec![MeasuredDatum {
            key: "rate".into(),
            label: "Synthetic rate".into(),
            milli,
            unit: MeasuredUnit::Percent,
        }]
    };
    fs::write(&source_one, serde_json::to_vec(&input(12500))?)?;
    fs::write(&source_two, serde_json::to_vec(&input(37500))?)?;
    project = service
        .import_asset_file(
            project.id,
            &project.stamp(),
            "measured-source-v1",
            &source_one,
            "SYNTHETIC numeric data v1.json".into(),
            "application/json".into(),
        )?
        .project;
    let asset_one = project
        .assets
        .last()
        .ok_or("missing imported source v1")?
        .clone();
    let table_id = Uuid::parse_str("00000000-0000-4000-8000-000000000092")?;
    let table = |version: u32, asset: &motionwright_domain::Asset, milli: i64| MeasuredTable {
        schema: MEASURED_DATA_SCHEMA.into(),
        id: table_id,
        label: "Synthetic data verification".into(),
        version,
        source_asset_id: asset.id,
        source_sha256: asset.content_sha256.clone().unwrap_or_default(),
        rows: input(milli),
    };
    project = service
        .apply(
            project.id,
            &project.stamp(),
            "measured-table-v1",
            &Change::UpsertMeasuredTable {
                table: table(1, &asset_one, 12500),
            },
        )?
        .project;

    let label_id = Uuid::parse_str("00000000-0000-4000-8000-000000000093")?;
    let bar_id = Uuid::parse_str("00000000-0000-4000-8000-000000000094")?;
    let label = CanvasNode {
        id: label_id,
        name: "Source-bound synthetic metric".into(),
        kind: "text".into(),
        parent_id: None,
        x: 340.0,
        y: 240.0,
        width: 1250.0,
        height: 150.0,
        rotation_deg: 0.0,
        opacity: 1.0,
        text: Some("Before source binding".into()),
        coordinate_space: CoordinateSpace::ProjectPixels,
        z_index: 0,
        style: NodeStyle {
            fill: Some("#F2F4F3".into()),
            font_family: Some("Instrument Sans Variable".into()),
            font_size: Some(56.0),
            font_weight: Some(600),
            line_height: Some(1.1),
            ..Default::default()
        },
        relations: vec![],
        property_locks: BTreeSet::new(),
        keyframes: vec![],
    };
    let bar = CanvasNode {
        id: bar_id,
        name: "Explicit 0–100% synthetic bar".into(),
        kind: "rectangle".into(),
        parent_id: None,
        x: 340.0,
        y: 480.0,
        width: 800.0,
        height: 72.0,
        rotation_deg: 0.0,
        opacity: 1.0,
        text: None,
        coordinate_space: CoordinateSpace::ProjectPixels,
        z_index: 0,
        style: NodeStyle {
            fill: Some("#A5C8DF".into()),
            ..Default::default()
        },
        relations: vec![],
        property_locks: BTreeSet::new(),
        keyframes: vec![],
    };
    for (index, node) in [label, bar, real_linear_motion_tile()]
        .into_iter()
        .enumerate()
    {
        project = service
            .apply(
                project.id,
                &project.stamp(),
                &format!("measured-native-canvas-{index}"),
                &Change::AddCanvasNode { scene_id, node },
            )?
            .project;
    }
    project = service
        .apply(
            project.id,
            &project.stamp(),
            "measured-native-label",
            &Change::UpsertMeasuredBinding {
                binding_id: Uuid::parse_str("00000000-0000-4000-8000-000000000096")?,
                scene_id,
                node_id: label_id,
                table_id,
                datum_key: "rate".into(),
                view: MeasuredView::Label { decimals: 1 },
            },
        )?
        .project;
    project = service
        .apply(
            project.id,
            &project.stamp(),
            "measured-native-bar",
            &Change::UpsertMeasuredBinding {
                binding_id: Uuid::parse_str("00000000-0000-4000-8000-000000000097")?,
                scene_id,
                node_id: bar_id,
                table_id,
                datum_key: "rate".into(),
                view: MeasuredView::Bar {
                    axis_min_milli: 0,
                    axis_max_milli: 100000,
                    max_width_px: 800,
                },
            },
        )?
        .project;
    let expected_initial = project.scenes[0]
        .nodes
        .iter()
        .find(|node| node.id == bar_id)
        .ok_or("missing initial measured bar")?
        .width;
    if expected_initial != 100.0 {
        return Err("source v1 projection did not produce 100 pixels".into());
    }

    project = service
        .import_asset_file(
            project.id,
            &project.stamp(),
            "measured-source-v2",
            &source_two,
            "SYNTHETIC numeric data v2.json".into(),
            "application/json".into(),
        )?
        .project;
    let asset_two = project
        .assets
        .last()
        .ok_or("missing imported source v2")?
        .clone();
    project = service
        .apply(
            project.id,
            &project.stamp(),
            "measured-table-v2",
            &Change::UpsertMeasuredTable {
                table: table(2, &asset_two, 37500),
            },
        )?
        .project;
    let projected_label = project.scenes[0]
        .nodes
        .iter()
        .find(|node| node.id == label_id)
        .ok_or("missing projected label")?;
    let projected_bar = project.scenes[0]
        .nodes
        .iter()
        .find(|node| node.id == bar_id)
        .ok_or("missing projected bar")?;
    if projected_label.text.as_deref() != Some("Synthetic rate · 37.5%")
        || projected_bar.width != 300.0
        || project
            .production_design
            .last_measured_impact
            .as_ref()
            .is_none_or(|impact| {
                impact.scene_ids != vec![scene_id] || impact.changed_keys != vec!["rate"]
            })
    {
        return Err("real source change was not projected or invalidated deterministically".into());
    }

    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(project_json)?;
    file.write_all(&serde_json::to_vec_pretty(&project)?)?;
    file.write_all(b"\n")?;
    file.sync_all()?;
    let bundle = project_json.with_file_name("measured.motionwright");
    service.export_project_bundle(project.id, &bundle)?;
    let temp = tempfile::tempdir()?;
    let restored = StudioService::open(temp.path().join("import.sqlite3"))?;
    let inspected = restored.inspect_project_bundle(&bundle)?;
    let imported = restored.import_project_bundle(&bundle)?;
    if !inspected.project.rotates_generation
        || imported.id != project.id
        || imported.revision != project.revision
        || imported.generation == project.generation
        || imported.production_design != project.production_design
        || imported.scenes != project.scenes
    {
        return Err(
            "measured native portable bundle changed sourced Canvas or revision authority".into(),
        );
    }
    let deliverable = &project.deliverables[0];
    println!(
        "{}",
        serde_json::to_string(&json!({
            "fixture":"measured-data/1",
            "project_id":project.id,"resource":project.resource_key(),
            "generation":project.generation,"revision":project.revision,
            "scene_id":scene_id,"deliverable_id":deliverable.id,
            "width":deliverable.width,"height":deliverable.height,
            "frame_count":180,
            "bar_x":projected_bar.x,"bar_y":projected_bar.y,
            "bar_width_px":300,
            "source_v1_sha256":asset_one.content_sha256,
            "source_v2_sha256":asset_two.content_sha256,
            "measured_table_id":table_id,
            "portable_bundle":"measured.motionwright",
            "source_generation_rotated":true,
            "creative_approval":"required",
            "source_truth":"synthetic_fixture_not_real_world_measurement"
        }))?
    );
    Ok(())
}

/// End-to-end source-owned 18-second Film with three real editable scenes:
/// generic ProductStage, procedural original shapes, and measured source
/// graphics. Never assert that synthetic UI/data are real customer evidence.
fn seed_composition(
    database: &Path,
    project_json: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    use motionwright_domain::{
        MEASURED_DATA_SCHEMA, MeasuredDatum, MeasuredTable, MeasuredUnit, MeasuredView,
        ProceduralConfig, ProductStageConfig,
    };
    let service = StudioService::open(database)?;
    if !service.projects(2)?.is_empty() {
        return Err("composition native fixture requires an empty owner-local database".into());
    }
    let mut project =
        service.create_project("SYNTHETIC original composition / NOT CUSTOMER EVIDENCE")?;
    for (index, name) in [
        "Original generic UI",
        "Deterministic native geometry",
        "Exact measured source",
    ]
    .into_iter()
    .enumerate()
    {
        project = service
            .apply(
                project.id,
                &project.stamp(),
                &format!("compose-original-scene-{index}"),
                &Change::AddScene {
                    name: name.into(),
                    objective: format!(
                        "Render bounded original content from {name}, never customer screenshots"
                    ),
                    duration_seconds: 6,
                },
            )?
            .project;
    }
    let scene_ids: Vec<Uuid> = project.scenes.iter().map(|scene| scene.id).collect();
    let stage_id = Uuid::parse_str("00000000-0000-4000-8000-000000000005")?;
    project=service.apply(
        project.id,&project.stamp(),"compose-original-stage",
        &Change::UpsertProductStage {
            instance_id:stage_id,scene_id:scene_ids[0],
            config:ProductStageConfig {
                author_attestation:"I made this original unbranded generic UI solely for a first-party technical composition test".into(),
                animate_focus:true,
                ..Default::default()
            }
        },
    )?.project;
    let field_id = Uuid::parse_str("00000000-0000-4000-8000-000000000095")?;
    project = service
        .apply(
            project.id,
            &project.stamp(),
            "compose-original-procedural",
            &Change::UpsertProceduralField {
                instance_id: field_id,
                scene_id: scene_ids[1],
                config: ProceduralConfig {
                    count: 8,
                    reveal_step_frames: 3,
                    reveal_duration_frames: 12,
                    ..Default::default()
                },
            },
        )?
        .project;
    let datum = MeasuredDatum {
        key: "rate".into(),
        label: "Synthetic rate".into(),
        milli: 37500,
        unit: MeasuredUnit::Percent,
    };
    let source_file = project_json.with_file_name("composition-synthetic-source.json");
    fs::write(&source_file, serde_json::to_vec(&vec![datum.clone()])?)?;
    project = service
        .import_asset_file(
            project.id,
            &project.stamp(),
            "compose-real-asset-import",
            &source_file,
            "Synthetic first-party exact measured source".into(),
            "application/json".into(),
        )?
        .project;
    let source_asset = project
        .assets
        .last()
        .ok_or("missing sourced measured data")?
        .clone();
    let table_id = Uuid::parse_str("00000000-0000-4000-8000-000000000406")?;
    project = service
        .apply(
            project.id,
            &project.stamp(),
            "compose-measured-data",
            &Change::UpsertMeasuredTable {
                table: MeasuredTable {
                    schema: MEASURED_DATA_SCHEMA.into(),
                    id: table_id,
                    label: "Declared synthetic value".into(),
                    version: 1,
                    source_asset_id: source_asset.id,
                    source_sha256: source_asset
                        .content_sha256
                        .clone()
                        .ok_or("missing source hash")?,
                    rows: vec![datum],
                },
            },
        )?
        .project;
    let metric_id = Uuid::parse_str("00000000-0000-4000-8000-000000000407")?;
    let bar_id = Uuid::parse_str("00000000-0000-4000-8000-000000000408")?;
    let metric = CanvasNode {
        id: metric_id,
        name: "Authored synthetic fixed-point metric".into(),
        kind: "text".into(),
        parent_id: None,
        x: 330.0,
        y: 220.0,
        width: 1240.0,
        height: 140.0,
        rotation_deg: 0.0,
        opacity: 1.0,
        text: Some("Original source placeholder".into()),
        coordinate_space: CoordinateSpace::ProjectPixels,
        z_index: 0,
        style: NodeStyle {
            fill: Some("#F2F4F3".into()),
            font_family: Some("Instrument Sans Variable".into()),
            font_size: Some(56.0),
            font_weight: Some(600),
            line_height: Some(1.1),
            ..Default::default()
        },
        relations: vec![],
        property_locks: BTreeSet::new(),
        keyframes: vec![],
    };
    let bar = CanvasNode {
        id: bar_id,
        name: "Original explicit-axis synthetic metric bar".into(),
        kind: "rectangle".into(),
        parent_id: None,
        x: 340.0,
        y: 470.0,
        width: 800.0,
        height: 72.0,
        rotation_deg: 0.0,
        opacity: 1.0,
        text: None,
        coordinate_space: CoordinateSpace::ProjectPixels,
        z_index: 0,
        style: NodeStyle {
            fill: Some("#A5C8DF".into()),
            ..Default::default()
        },
        relations: vec![],
        property_locks: BTreeSet::new(),
        keyframes: vec![],
    };
    for (index, node) in [metric, bar].into_iter().enumerate() {
        project = service
            .apply(
                project.id,
                &project.stamp(),
                &format!("compose-measured-object-{index}"),
                &Change::AddCanvasNode {
                    scene_id: scene_ids[2],
                    node,
                },
            )?
            .project;
    }
    for (index, (node_id, view)) in [
        (metric_id, MeasuredView::Label { decimals: 1 }),
        (
            bar_id,
            MeasuredView::Bar {
                axis_min_milli: 0,
                axis_max_milli: 100000,
                max_width_px: 800,
            },
        ),
    ]
    .into_iter()
    .enumerate()
    {
        project = service
            .apply(
                project.id,
                &project.stamp(),
                &format!("compose-measure-binding-{index}"),
                &Change::UpsertMeasuredBinding {
                    binding_id: Uuid::now_v7(),
                    scene_id: scene_ids[2],
                    node_id,
                    table_id,
                    datum_key: "rate".into(),
                    view,
                },
            )?
            .project;
    }
    if project.scenes.len() != 3
        || project.scenes[0].nodes.len() != motionwright_domain::STAGE_ROLES.len()
        || project.scenes[1].nodes.len() != 8
        || project.scenes[2].nodes.len() != 2
        || project.scenes[2]
            .nodes
            .iter()
            .find(|node| node.id == bar_id)
            .is_none_or(|node| node.width != 300.0)
        || project.scenes[2]
            .nodes
            .iter()
            .find(|node| node.id == metric_id)
            .is_none_or(|node| node.text.as_deref() != Some("Synthetic rate · 37.5%"))
    {
        return Err("multi-scene composition lost source-bound editable objects".into());
    }
    project.validate()?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(project_json)?;
    file.write_all(&serde_json::to_vec_pretty(&project)?)?;
    file.write_all(b"\n")?;
    file.sync_all()?;
    let bundle = project_json.with_file_name("composition.motionwright");
    service.export_project_bundle(project.id, &bundle)?;
    let temporary = tempfile::tempdir()?;
    let imported_service = StudioService::open(temporary.path().join("import.sqlite3"))?;
    let imported = imported_service.import_project_bundle(&bundle)?;
    if imported.id != project.id
        || imported.generation == project.generation
        || imported.revision != project.revision
        || imported.scenes != project.scenes
        || imported.production_design != project.production_design
    {
        return Err(
            "native composition portable bundle lost authored sources or CAS authority".into(),
        );
    }
    let profile = &project.deliverables[0];
    println!(
        "{}",
        serde_json::to_string(&json!({
            "fixture":"composition-stack/1","project_id":project.id,
            "resource":project.resource_key(),"generation":project.generation,
            "revision":project.revision,"scene_ids":scene_ids,
            "deliverable_id":profile.id,"width":profile.width,"height":profile.height,
            "frame_count":540,"stage_id":stage_id,"procedural_id":field_id,
            "source_sha256":source_asset.content_sha256,"measured_table_id":table_id,
            "metric_node_id":metric_id,"bar_node_id":bar_id,
            "portable_bundle":"composition.motionwright",
            "original_ui_not_real_capture":true,
            "data_truth":"synthetic_fixture_not_real_world_metric",
            "creative_approval":"required"
        }))?
    );
    Ok(())
}

/// CI-only design evidence: author a real, portable project and render it using
/// the unchanged owner-owned Semwright Driver Host and Motionwright coordinator.
fn seed_procedural(
    database: &Path,
    mode: &str,
    project_json: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    let animated = match mode {
        "static" => false,
        "motion" | "orbit" => true,
        _ => return Err("procedural fixture mode must be static, motion or orbit".into()),
    };
    let orbit = mode == "orbit";
    let service = StudioService::open(database)?;
    if !service.projects(2)?.is_empty() {
        return Err("procedural native fixture requires empty database".into());
    }
    let initial = service.create_project("Procedural native design acceptance")?;
    let added = service
        .apply(
            initial.id,
            &initial.stamp(),
            "procedural-acceptance-scene",
            &Change::AddScene {
                name: "Bounded geometric motion".into(),
                objective: "Original generated graphic study, not real software footage".into(),
                duration_seconds: 6,
            },
        )?
        .project;
    let scene_id = added.scenes[0].id;
    let config = motionwright_domain::ProceduralConfig {
        seed: 41,
        count: 12,
        columns: 4,
        distribution: if orbit {
            motionwright_domain::FieldDistribution::Radial
        } else {
            motionwright_domain::FieldDistribution::Scatter
        },
        shape: if orbit {
            motionwright_domain::ProceduralShape::Circle
        } else {
            motionwright_domain::ProceduralShape::Square
        },
        origin_x: 260,
        origin_y: 180,
        area_width: 1240,
        area_height: 660,
        size: 88,
        opacity_percent: 100,
        fill: "#A5C8DF".into(),
        reveal_step_frames: if animated { 6 } else { 0 },
        reveal_duration_frames: 18,
        influence: None,
        path: None,
    };
    let project = service
        .apply(
            added.id,
            &added.stamp(),
            "procedural-acceptance-field",
            &Change::UpsertProceduralField {
                instance_id: Uuid::parse_str("00000000-0000-4000-8000-000000000095")?,
                scene_id,
                config: config.clone(),
            },
        )?
        .project;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(project_json)?;
    file.write_all(&serde_json::to_vec_pretty(&project)?)?;
    file.write_all(b"\n")?;
    file.sync_all()?;
    let bundle = project_json.with_file_name("procedural.motionwright");
    service.export_project_bundle(project.id, &bundle)?;
    let temp = tempfile::tempdir()?;
    let destination = StudioService::open(temp.path().join("import.sqlite3"))?;
    let inspected = destination.inspect_project_bundle(&bundle)?;
    let imported = destination.import_project_bundle(&bundle)?;
    if !inspected.project.rotates_generation
        || imported.generation == project.generation
        || imported.id != project.id
        || imported.revision != project.revision
        || imported.production_design != project.production_design
        || imported.scenes != project.scenes
    {
        return Err("procedural portable round-trip changed authored nodes or authority".into());
    }
    if destination
        .apply(
            imported.id,
            &project.stamp(),
            "procedural-stale-authority",
            &Change::RenameProject {
                title: "Forbidden stale write".into(),
            },
        )
        .is_ok()
    {
        return Err("procedural portable import reused source-generation authority".into());
    }
    let deliverable = &project.deliverables[0];
    println!(
        "{}",
        serde_json::to_string(&json!({
            "fixture": if orbit { "procedural-field-orbit/1" } else if animated { "procedural-field-motion/1" } else { "procedural-field-static/1" },
            "project_id": project.id, "resource": project.resource_key(),
            "generation": project.generation, "revision": project.revision,
            "scene_id": scene_id, "deliverable_id": deliverable.id,
            "width": deliverable.width, "height": deliverable.height,
            "frame_count": 180, "procedural_config": config,
            "generator_version": 1,
            "portable_bundle": "procedural.motionwright",
            "source_generation_rotated": true,
            "creative_approval": "required",
        }))?
    );
    Ok(())
}

fn expected_fixture_frames(
    project: &motionwright_domain::Project,
) -> Result<u64, Box<dyn std::error::Error>> {
    if project.scenes.len() == 3
        && project.production_design.stages.len() == 1
        && project.production_design.procedural_fields.len() == 1
        && project.production_design.measured_tables.len() == 1
    {
        if project
            .scenes
            .iter()
            .any(|scene| scene.duration != RationalTime::new(6, 1).expect("fixed source duration"))
            || project.scenes[0].nodes.len() != motionwright_domain::STAGE_ROLES.len()
            || project.scenes[1].nodes.len() != 8
            || project.scenes[2].nodes.len() != 2
            || project.production_design.measured_bindings.len() != 2
            || project.production_design.measured_tables[0].version != 1
            || (
                project.deliverables[0].width,
                project.deliverables[0].height,
            ) != (1920, 1080)
        {
            return Err(
                "native integrated composition differs from the three original bounded scenes"
                    .into(),
            );
        }
        return Ok(540);
    }
    if let [field] = project.production_design.procedural_fields.as_slice() {
        if project.scenes.len() != 1
            || project.scenes[0].duration != RationalTime::new(6, 1)?
            || project.scenes[0].nodes.len() != usize::from(field.config.count)
            || !project.production_design.heroes.is_empty()
            || (
                project.deliverables[0].width,
                project.deliverables[0].height,
            ) != (1920, 1080)
        {
            return Err(
                "procedural native E2E fixture no longer matches its six-second project contract"
                    .into(),
            );
        }
        field.validate()?;
        return Ok(180);
    }
    if let [table] = project.production_design.measured_tables.as_slice() {
        let bindings = &project.production_design.measured_bindings;
        if table.version != 2
            || bindings.len() != 2
            || project.scenes.len() != 1
            || project.scenes[0].duration != RationalTime::new(6, 1)?
            || project.scenes[0].nodes.len() != 3
            || (
                project.deliverables[0].width,
                project.deliverables[0].height,
            ) != (1920, 1080)
        {
            return Err(
                "measured data native fixture drifted from its exact six-second contract".into(),
            );
        }
        return Ok(180);
    }
    if !project.production_design.camera_reframes.is_empty() {
        if project.production_design.camera_reframes.len() != 1
            || project.production_design.stages.len() != 1
            || project.scenes.len() != 1
            || project.scenes[0].duration != RationalTime::new(6, 1)?
            || project.scenes[0].nodes.len() != motionwright_domain::STAGE_ROLES.len()
            || project.scenes[0].camera.center_x != 978.0
            || project.production_design.stages[0].config.animate_focus
        {
            return Err(
                "Original native camera fixture drifted from fixed, six-second source".into(),
            );
        }
        project.production_design.camera_reframes[0].validate(&project.scenes[0])?;
        return Ok(180);
    }
    if !project.production_design.stages.is_empty() {
        if project.production_design.stages.len() != 1
            || !project.production_design.heroes.is_empty()
            || project.scenes.len() != 1
            || project.scenes[0].duration != RationalTime::new(6, 1)?
            || project.scenes[0].nodes.len() != motionwright_domain::STAGE_ROLES.len()
            || (
                project.deliverables[0].width,
                project.deliverables[0].height,
            ) != (1920, 1080)
        {
            return Err("ProductStage source no longer matches the fixed, original six-second semantic fixture".into());
        }
        return Ok(180);
    }
    if project.production_design.heroes.is_empty() {
        return Ok(60);
    }
    if project.production_design.heroes.len() != 1
        || project.scenes.len() != 1
        || project.scenes[0].duration != motionwright_domain::RationalTime::new(6, 1)?
        || project.scenes[0].nodes.len() != 6
        || !matches!(
            (
                project.deliverables[0].width,
                project.deliverables[0].height
            ),
            (1920, 1080) | (1080, 1920) | (1080, 1080)
        )
    {
        return Err(
            "hero fixture no longer matches its explicit native acceptance contract".into(),
        );
    }
    Ok(180)
}

#[cfg(test)]
mod composition_seed_contract_tests {
    use super::*;

    /// Catch source-authoring fixture drift before provisioning a Broker or
    /// issuing any native render mutation. This does not prove native pixels.
    #[test]
    fn three_scene_seed_is_source_bound_and_portable_before_native_execution() {
        let dir = tempfile::tempdir().expect("isolated source-only fixture directory");
        let database = dir.path().join("studio.sqlite3");
        let source = dir.path().join("editable-project.json");

        seed_composition(&database, &source)
            .expect("original joint composition must seed through StudioService CAS");
        let project: motionwright_domain::Project =
            serde_json::from_slice(&std::fs::read(&source).unwrap())
                .expect("exact original editable project JSON");
        project.validate().expect("seeded source domain validation");
        assert_eq!(project.scenes.len(), 3);
        assert_eq!(project.production_design.stages.len(), 1);
        assert_eq!(project.production_design.procedural_fields.len(), 1);
        assert_eq!(project.production_design.measured_tables.len(), 1);
        assert_eq!(project.production_design.measured_bindings.len(), 2);
        assert_eq!(project.scenes[2].nodes.len(), 2);

        let label = project.scenes[2]
            .nodes
            .iter()
            .find(|node| node.kind == "text")
            .and_then(|node| node.text.as_deref());
        assert_eq!(label, Some("Synthetic rate · 37.5%"));
        assert!(source.with_file_name("composition.motionwright").exists());
    }
}

#[cfg(test)]
mod native_caption_closed_gate_tests {
    use super::*;

    #[test]
    fn never_forward_untrusted_driver_or_source_values_as_native_verification_gates() {
        for expected in [
            "caption_timing",
            "resolved_cues",
            "frame_coverage",
            "other_rule",
            "unresolved_findings",
            "findings_missing",
            "checks_missing",
            "incomplete",
            "not_native",
            "unclassified",
        ] {
            assert_eq!(
                caption_native_closed_gate(&format!(
                    "Motion Canvas caption native verification rejected (gate: {expected})"
                )),
                expected,
            );
        }
        for untrusted in [
            "../../private/source.wav",
            "caption_timing) /owner/secret",
            "unknown",
            "caption_timing\nprovider secret",
            "caption_timing) job_ref=secret",
        ] {
            assert_eq!(caption_native_closed_gate(untrusted), "unclassified");
        }
        assert_eq!(
            caption_native_closed_gate("unrelated native owner status"),
            "unclassified",
        );
    }
}

#[cfg(test)]
mod native_failure_stdout_contract_tests {
    use super::*;
    use semwright_native_sdk::{Error, ErrorCode};

    const PRIVATE: &str = "job_ref=private-job ticket=secret /owner/private/source.wav";

    fn receipt(
        command: &str,
        stage: &str,
        payload: serde_json::Value,
    ) -> motionwright_storage::ProductionReceipt {
        // An in-memory negative fixture, never appended to a production journal.
        motionwright_storage::ProductionReceipt {
            id: Uuid::nil(),
            project_id: Uuid::nil(),
            generation: Uuid::nil(),
            revision: 1,
            request_id: PRIVATE.into(),
            request_sha256: "a".repeat(64),
            command: command.into(),
            stage: stage.into(),
            payload,
            created_at: PRIVATE.into(),
        }
    }

    #[test]
    fn stdout_is_one_complete_json_preserving_original_sdk_code_and_unknown() {
        for code in [
            ErrorCode::BackendFailed,
            ErrorCode::InvalidArgument,
            ErrorCode::Unsupported,
            ErrorCode::Timeout,
        ] {
            let mut error = Error::new(code, PRIVATE).uncertain();
            error.candidates.push(PRIVATE.into());
            let response = native_failure_envelope(&error, &[], false);
            let mut stdout = Vec::new();
            write_native_failure_response(&mut stdout, &response).unwrap();
            assert_eq!(stdout.last(), Some(&b'\n'));
            assert_eq!(stdout.iter().filter(|byte| **byte == b'\n').count(), 1);
            let parsed: serde_json::Value = serde_json::from_slice(&stdout).unwrap();
            assert_eq!(parsed["error"]["code"], serde_json::to_value(code).unwrap());
            assert_eq!(parsed["error"]["outcome_known"], false);
            assert_eq!(parsed["native_media_verified"], false);
            assert_eq!(parsed["automatic_mutating_retry"], false);
            assert!(!String::from_utf8(stdout).unwrap().contains(PRIVATE));
        }
    }

    #[test]
    fn secondary_receipts_and_diagnostic_write_failure_cannot_replace_original_error() {
        let error = Error::new(ErrorCode::BackendFailed, PRIVATE).uncertain();
        let receipts = [
            receipt(
                "driver.motion-canvas.render.start",
                "completed",
                json!({ "job_ref": PRIVATE }),
            ),
            receipt(
                "driver.motion-canvas.render.status",
                "failed_known",
                json!({ "error": {
                    "code": "Unavailable", "outcome_known": true,
                    "message": format!("Provider capability generation is inactive {PRIVATE}"),
                }}),
            ),
            receipt(
                PRIVATE,
                PRIVATE,
                json!({ "error": { "code": PRIVATE, "message": PRIVATE } }),
            ),
        ];
        let response = native_failure_envelope(&error, &receipts, false);
        assert_eq!(response["error"]["code"], "BackendFailed");
        assert_eq!(response["error"]["outcome_known"], false);
        assert_eq!(response["receipts"].as_array().unwrap().len(), 2);
        assert_eq!(
            response["receipts"][1]["payload"]["error"]["code"],
            "Unavailable"
        );
        assert!(!serde_json::to_string(&response).unwrap().contains(PRIVATE));
        let mut stdout = Vec::new();
        write_native_failure_response(&mut stdout, &response).unwrap();
        let original_stdout = stdout.clone();
        let temporary = tempfile::tempdir().unwrap();
        retain_native_failure_diagnostic(
            &temporary.path().join("absent-parent/diagnostic.json"),
            &json!({ "error": PRIVATE }),
        );
        assert_eq!(stdout, original_stdout);
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&stdout).unwrap(),
            response
        );
        // Failed optional receipt collection is represented by an empty window.
        let no_receipts = native_failure_envelope(&error, &[], false);
        assert_eq!(no_receipts["error"], response["error"]);
    }

    #[test]
    fn caption_fields_and_gate_are_preserved_in_the_single_failure_envelope() {
        let error = Error::new(
            ErrorCode::BackendFailed,
            "Motion Canvas caption native verification rejected (gate: frame_coverage)",
        );
        let response = native_failure_envelope(&error, &[], true);
        assert_eq!(response["error"]["outcome_known"], true);
        assert_eq!(response["caption_native_pixels"], "NOT_VERIFIED");
        assert_eq!(response["caption_stage"], "native_verification");
        assert_eq!(response["caption_native_class"], "unclassified");
        assert_eq!(response["caption_verification_gate"], "frame_coverage");
        assert_eq!(response["retry_authorized"], false);
    }
}

#[cfg(test)]
mod editable_cycle_source_controls {
    use super::*;

    #[test]
    fn existing_fixture_closes_store_handles_and_commits_only_the_declared_fill() {
        let directory = tempfile::tempdir().unwrap();
        let database = directory.path().join("studio.sqlite3");
        seed(&database).unwrap();
        let original_dir = directory.path().join("original");
        fs::create_dir(&original_dir).unwrap();
        cycle_snapshot(&database, &original_dir).unwrap();
        let before = cycle_project(&database).unwrap();
        let edited_dir = directory.path().join("edited");
        fs::create_dir(&edited_dir).unwrap();
        cycle_edit(
            &database,
            &original_dir.join("project.original.json"),
            &edited_dir,
        )
        .unwrap();
        let after = cycle_project(&database).unwrap();
        let mut expected = serde_json::to_value(&before).unwrap();
        let observed = serde_json::to_value(&after).unwrap();
        expected["revision"] = observed["revision"].clone();
        expected["updated_at"] = observed["updated_at"].clone();
        let active = expected["active_branch"].clone();
        let branch = expected["branches"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|branch| branch["id"] == active)
            .unwrap();
        branch["head_revision"] = json!(after.revision);
        let node_id = cycle_node(&before).unwrap().id.to_string();
        let node = expected["scenes"][0]["nodes"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|node| node["id"] == node_id)
            .unwrap();
        node["style"]["fill"] = json!("#E85A35");
        assert_eq!(
            expected, observed,
            "Store handle closure must preserve all unrelated source state"
        );
        assert_ne!(
            fs::read(original_dir.join("film.original.json")).unwrap(),
            fs::read(edited_dir.join("film.original.json")).unwrap()
        );
        let repeat = directory.path().join("repeat");
        fs::create_dir(&repeat).unwrap();
        assert!(
            cycle_edit(
                &database,
                &edited_dir.join("project.original.json"),
                &repeat
            )
            .is_err()
        );
        assert!(!repeat.join("edit.started.original.json").exists());
        assert_eq!(
            serde_json::to_value(cycle_project(&database).unwrap()).unwrap(),
            observed
        );
    }

    #[test]
    fn substituted_saved_project_is_rejected_before_any_edit_or_revision() {
        let directory = tempfile::tempdir().unwrap();
        let database = directory.path().join("studio.sqlite3");
        seed(&database).unwrap();
        let before = cycle_project(&database).unwrap();
        let mut substituted = serde_json::to_value(&before).unwrap();
        substituted["scenes"][0]["nodes"][0]["name"] = json!("changed outside declared edit");
        let original = directory.path().join("substituted.json");
        cycle_new_json(&original, &substituted).unwrap();
        let output = directory.path().join("edited");
        fs::create_dir(&output).unwrap();
        assert!(cycle_edit(&database, &original, &output).is_err());
        assert!(!output.join("edit.started.original.json").exists());
        assert_eq!(
            serde_json::to_value(cycle_project(&database).unwrap()).unwrap(),
            serde_json::to_value(before).unwrap()
        );
    }
}
