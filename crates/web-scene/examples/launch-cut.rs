//! Writes the folders of a complete 36 second video with music and no voice:
//! moving type, a product page, a 3D scene, footage and Canvas objects.
//!
//! `cargo run -p motionwright-web-scene --example launch-cut -- <media> <output>`
//! where `<media>` holds photo.jpg, clip.mp4 and music.wav. Add `preview` to
//! write the pages the Studio plays, or `look` for still pictures of each scene
//! and of one with mistakes.
use motionwright_domain::*;
use motionwright_web_scene::{Moments, compile_cut, compile_look, compile_preview};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, error::Error, fs, path::PathBuf};
use uuid::Uuid;

type Result<T> = std::result::Result<T, Box<dyn Error>>;

struct Media {
    root: PathBuf,
    by_digest: BTreeMap<String, PathBuf>,
}

fn asset(project: &mut Project, media: &mut Media, name: &str, media_type: &str) -> Result<Uuid> {
    let path = media.root.join(name);
    let sha256 = hex::encode(Sha256::digest(fs::read(&path)?));
    media.by_digest.insert(sha256.clone(), path);
    let id = Uuid::now_v7();
    project.apply_change(&Change::AddAsset {
        asset: Asset {
            id,
            name: name.into(),
            media_type: media_type.into(),
            content_sha256: Some(sha256),
            source_revision: None,
        },
    })?;
    Ok(id)
}

fn scene(project: &mut Project, name: &str, seconds: i64) -> Result<Uuid> {
    project.apply_change(&Change::AddScene {
        name: name.into(),
        objective: String::new(),
        duration_seconds: seconds,
    })?;
    Ok(project.scenes[project.scenes.len() - 1].id)
}

fn write(
    project: &mut Project,
    scene_id: Uuid,
    page: &str,
    assets: Vec<FreeSceneAsset>,
    controls: Vec<FreeSceneControl>,
) -> Result<()> {
    project.apply_change(&Change::SetFreeSceneSource {
        scene_id,
        author: FreeSceneAuthor::Person,
        note: String::new(),
        source: Box::new(FreeSceneSource {
            engine: FreeSceneEngine::Html,
            entry: "index.html".into(),
            files: vec![FreeSceneFile {
                path: "index.html".into(),
                text: page.into(),
            }],
            assets,
            parts: Vec::new(),
            controls,
        }),
    })?;
    Ok(())
}

fn words(title: &str, accent: &str) -> Vec<FreeSceneControl> {
    let control = |id: &str, label: &str, value, default: &str| FreeSceneControl {
        id: id.into(),
        label: label.into(),
        part: None,
        value,
        default: FreeSceneValue::Text(default.into()),
    };
    vec![
        control("title", "Title", FreeSceneControlKind::Text, title),
        control("accent", "Accent", FreeSceneControlKind::Color, accent),
    ]
}

fn node(name: &str, kind: &str, area: [f64; 4], fill: &str, z_index: i32) -> CanvasNode {
    CanvasNode {
        id: Uuid::now_v7(),
        name: name.into(),
        kind: kind.into(),
        parent_id: None,
        x: area[0],
        y: area[1],
        width: area[2],
        height: area[3],
        rotation_deg: 0.0,
        opacity: 1.0,
        text: None,
        coordinate_space: CoordinateSpace::ProjectPixels,
        z_index,
        style: NodeStyle {
            fill: Some(fill.into()),
            ..NodeStyle::default()
        },
        relations: Vec::new(),
        property_locks: Default::default(),
        keyframes: Vec::new(),
    }
}

fn keys(
    property: MotionProperty,
    interpolation: MotionInterpolation,
    values: &[(i64, f64)],
) -> Vec<CanvasKeyframe> {
    values
        .iter()
        .map(|(tenths, value)| CanvasKeyframe {
            at: RationalTime::new(*tenths, 10).expect("tenths of a second"),
            property,
            value: *value,
            interpolation,
        })
        .collect()
}

/// Objects that wait, change size, turn and fade halfway: ordinary Canvas work.
fn canvas_nodes() -> Vec<CanvasNode> {
    use MotionInterpolation::{EaseInOut, EaseOutCubic};
    let mut nodes = vec![node(
        "Background",
        "rectangle",
        [0.0, 0.0, 1920.0, 1080.0],
        "#10222F",
        0,
    )];
    for (index, color) in ["#5FB3D9", "#E9A23B", "#D9E3EA"].into_iter().enumerate() {
        let start = 5 + 4 * index as i64;
        let mut bar = node(
            &format!("Bar {}", index + 1),
            "rectangle",
            [220.0, 560.0 + 110.0 * index as f64, 1480.0, 74.0],
            color,
            1,
        );
        let end = 620.0 + 400.0 * index as f64;
        bar.width = end;
        bar.keyframes = keys(
            MotionProperty::Width,
            EaseInOut,
            &[
                (0, 0.0),
                (start, 0.0),
                (start + 12, end * 1.06),
                (start + 18, end),
            ],
        );
        nodes.push(bar);
    }
    let mut disc = node(
        "Disc",
        "circle",
        [1430.0, 180.0, 260.0, 260.0],
        "#E9A23B",
        2,
    );
    disc.keyframes = keys(
        MotionProperty::Opacity,
        EaseOutCubic,
        &[(0, 0.0), (8, 0.5), (30, 0.5), (36, 1.0)],
    );
    disc.keyframes.extend(keys(
        MotionProperty::Y,
        EaseInOut,
        &[(0, 260.0), (20, 150.0), (40, 180.0)],
    ));
    nodes.push(disc);
    let mut title = node("Title", "text", [220.0, 210.0, 1200.0, 260.0], "#F2F4F3", 3);
    title.text = Some("Every object\nstill editable".into());
    title.style.font_size = Some(118.0);
    title.style.font_weight = Some(600);
    title.keyframes = keys(
        MotionProperty::X,
        EaseOutCubic,
        &[(0, 120.0), (4, 120.0), (14, 220.0)],
    );
    title.keyframes.extend(keys(
        MotionProperty::Opacity,
        EaseOutCubic,
        &[(0, 0.0), (4, 0.0), (12, 1.0)],
    ));
    nodes.push(title);
    nodes
}

fn main() -> Result<()> {
    let mut arguments = std::env::args_os().skip(1).map(PathBuf::from);
    let (Some(root), Some(output)) = (arguments.next(), arguments.next()) else {
        return Err("usage: launch-cut <media> <output>".into());
    };
    let mut media = Media {
        root,
        by_digest: BTreeMap::new(),
    };
    let mut project = Project::new("Launch")?;
    let photo = asset(&mut project, &mut media, "photo.jpg", "image/jpeg")?;
    let clip = asset(&mut project, &mut media, "clip.mp4", "video/mp4")?;
    let music = asset(&mut project, &mut media, "music.wav", "audio/wav")?;

    let opening = scene(&mut project, "Opening", 6)?;
    write(
        &mut project,
        opening,
        include_str!("launch/01-words.html"),
        vec![],
        words("Any video you can describe", "#E9A23B"),
    )?;
    let product = scene(&mut project, "Product", 7)?;
    let file = |path: &str, asset_id| {
        vec![FreeSceneAsset {
            path: path.into(),
            asset_id,
        }]
    };
    write(
        &mut project,
        product,
        include_str!("launch/02-product.html"),
        file("media/photo.jpg", photo),
        vec![],
    )?;
    let space = scene(&mut project, "Space", 7)?;
    write(
        &mut project,
        space,
        include_str!("launch/03-space.html"),
        vec![],
        vec![],
    )?;
    let footage = scene(&mut project, "Footage", 6)?;
    write(
        &mut project,
        footage,
        include_str!("launch/04-footage.html"),
        file("media/clip.mp4", clip),
        vec![],
    )?;
    let objects = scene(&mut project, "Objects", 5)?;
    for node in canvas_nodes() {
        project.apply_change(&Change::AddCanvasNode {
            scene_id: objects,
            node,
        })?;
    }
    let closing = scene(&mut project, "Closing", 5)?;
    write(
        &mut project,
        closing,
        include_str!("launch/01-words.html"),
        vec![],
        words("Made in one place", "#5FB3D9"),
    )?;
    // What a person changed by hand, kept apart from the code.
    let changed = |property: &str, value| FreeSceneAdjustment {
        target: FreeSceneTarget::Element {
            selector: "#title".into(),
        },
        label: "Title".into(),
        property: property.into(),
        value,
    };
    project.apply_change(&Change::AdjustFreeScene {
        scene_id: closing,
        set: vec![
            changed("color", FreeSceneValue::Text("#5FB3D9".into())),
            changed("y", FreeSceneValue::Number(-60.0)),
        ],
        clear: vec![],
    })?;

    let profile = project.deliverables[0].id;
    let recipe = serde_json::json!({
        "schema": "motionwright.delivery-recipe/1",
        "scene_intents": [],
        "original_mix": {
            "music_asset_id": music, "sfx_asset_id": null,
            "sfx_gain_db": 0.0, "duck_attenuation_db": 0.0,
            "duck_attack_samples": 1, "duck_release_samples": 1,
            "music_envelope": { "muted": false, "fade_in_samples": 24000, "fade_out_samples": 96000 },
        },
        "mlt_dissolve": {
            "outgoing_scene_id": space, "incoming_scene_id": footage,
            "duration_frames": 20, "mode": "hold_outgoing_last_frame",
        },
    });
    project.apply_change(&Change::SetDeliveryRecipe {
        deliverable_profile_id: profile,
        recipe: Some(serde_json::from_value(recipe)?),
    })?;
    project.validate()?;

    fs::create_dir_all(&output)?;
    if std::env::args().nth(3).as_deref() == Some("preview") {
        for scene in &project.scenes {
            let page = compile_preview(&project, profile, scene.id)?;
            page.write(&output, |sha256| fs::File::open(&media.by_digest[sha256]))?;
            println!("{} {}", scene.name, page.directory());
        }
        return Ok(());
    }
    if std::env::args().nth(3).as_deref() == Some("look") {
        let broken = scene(&mut project, "Broken", 3)?;
        write(
            &mut project,
            broken,
            r#"<h1>Shown</h1><img src="media/none.jpg"><script>undefinedTitle.show()</script>"#,
            vec![],
            vec![],
        )?;
        for scene in &project.scenes {
            let look = compile_look(&project, profile, scene.id, Moments::Even(4))?;
            look.write(&output, |sha256| fs::File::open(&media.by_digest[sha256]))?;
            println!("{} {}", scene.name, look.directory());
        }
        return Ok(());
    }
    let cut = compile_cut(&project, profile)?;
    cut.write(&output, |sha256| fs::File::open(&media.by_digest[sha256]))?;
    println!("{}", cut.directory()?);
    Ok(())
}
