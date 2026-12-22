//! Canvas objects as data for the page, with every relation already resolved.
use crate::{Error, Result};
use motionwright_domain::*;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

const CANVAS_WIDTH: f64 = 1920.0;
const CANVAS_HEIGHT: f64 = 1080.0;
const REFRAME_FPS: f64 = 30.0;
const SANS: &str = "\"Instrument Sans Variable\", ui-sans-serif, system-ui, sans-serif";
const MONO: &str = "\"IBM Plex Mono\", ui-monospace, monospace";

#[derive(Debug, Clone, Copy, Serialize)]
pub(crate) struct Projection {
    x: f64,
    y: f64,
    object: f64,
    left: f64,
    top: f64,
}

#[derive(Debug, Serialize)]
struct Key {
    at: f64,
    value: f64,
    curve: MotionInterpolation,
}

type Tracks = BTreeMap<&'static str, Vec<Key>>;

#[derive(Debug, Serialize)]
struct Node {
    id: Uuid,
    kind: &'static str,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    rotation_deg: f64,
    opacity: f64,
    tracks: Tracks,
    text: String,
    fill: String,
    stroke: String,
    stroke_width: f64,
    font_family: String,
    font_size: f64,
    font_weight: u16,
    line_height: f64,
    blend: &'static str,
    clips: Vec<Uuid>,
}

#[derive(Debug, Serialize)]
struct Camera {
    x: f64,
    y: f64,
    zoom: f64,
    rotation_deg: f64,
    tracks: Tracks,
}

#[derive(Debug, Serialize)]
pub(crate) struct Canvas {
    projection: Projection,
    camera: Option<Camera>,
    nodes: Vec<Node>,
    blends: bool,
}

pub(crate) fn seconds(time: RationalTime) -> f64 {
    time.num as f64 / time.den as f64
}

/// The same placement the delivery profile uses everywhere else: replan moves
/// centers with the frame, crop fills it.
fn projection(profile: &DeliverableProfile, width: f64, height: f64) -> Projection {
    let (x, y) = (width / CANVAS_WIDTH, height / CANVAS_HEIGHT);
    match profile.framing_strategy {
        FramingStrategy::Replan => Projection {
            x,
            y,
            object: x.min(y),
            left: 0.0,
            top: 0.0,
        },
        FramingStrategy::Crop => {
            let scale = x.max(y);
            Projection {
                x: scale,
                y: scale,
                object: scale,
                left: (width - CANVAS_WIDTH * scale) / 2.0,
                top: (height - CANVAS_HEIGHT * scale) / 2.0,
            }
        }
    }
}

fn property_name(property: MotionProperty) -> &'static str {
    match property {
        MotionProperty::X => "x",
        MotionProperty::Y => "y",
        MotionProperty::Width => "width",
        MotionProperty::Height => "height",
        MotionProperty::RotationDeg => "rotation_deg",
        MotionProperty::Opacity => "opacity",
    }
}

fn tracks(keyframes: &[CanvasKeyframe]) -> Tracks {
    let mut tracks = Tracks::new();
    for key in keyframes {
        tracks
            .entry(property_name(key.property))
            .or_default()
            .push(Key {
                at: seconds(key.at),
                value: key.value,
                curve: key.interpolation,
            });
    }
    for keys in tracks.values_mut() {
        keys.sort_by(|left, right| left.at.total_cmp(&right.at));
    }
    tracks
}

fn paint(value: Option<&str>, fallback: &str) -> String {
    value
        .filter(|color| {
            matches!(color.len(), 7 | 9)
                && color.starts_with('#')
                && color[1..].bytes().all(|byte| byte.is_ascii_hexdigit())
        })
        .unwrap_or(fallback)
        .into()
}

pub(crate) fn palette(project: &Project, names: [&str; 2]) -> Option<String> {
    project
        .visual_language
        .palette
        .iter()
        .find(|token| {
            names
                .iter()
                .any(|name| token.name.eq_ignore_ascii_case(name))
        })
        .map(|token| token.value.clone())
}

fn camera(project: &Project, scene: &Scene, fps: f64) -> Option<Camera> {
    let still = Camera {
        x: scene.camera.center_x,
        y: scene.camera.center_y,
        zoom: scene.camera.zoom,
        rotation_deg: scene.camera.rotation_deg,
        tracks: Tracks::new(),
    };
    let Some(reframe) = project
        .production_design
        .camera_reframes
        .iter()
        .find(|reframe| reframe.scene_id == scene.id)
    else {
        let moved = CameraState::default();
        return (scene.camera.center_x != moved.center_x
            || scene.camera.center_y != moved.center_y
            || scene.camera.zoom != moved.zoom
            || scene.camera.rotation_deg != moved.rotation_deg)
            .then_some(still);
    };
    let key = |at: f64, value: f64| Key {
        at,
        value,
        curve: MotionInterpolation::Linear,
    };
    let length = f64::from(reframe.duration_frames) / REFRAME_FPS;
    let mut tracks = Tracks::new();
    if let Some(detail) = reframe.detail_return {
        // Position and scale move together, so the center follows a curve:
        // one key per frame keeps it exact.
        let samples = (length * fps).ceil() as u32;
        for sample in 0..=samples {
            let at = f64::from(sample) / fps;
            let frame = at * REFRAME_FPS;
            let approach = f64::from(detail.approach_frames);
            let back = approach + f64::from(detail.hold_frames);
            let end = f64::from(reframe.duration_frames);
            let progress = if frame <= approach {
                frame / approach
            } else if frame <= back {
                1.0
            } else {
                ((end - frame) / (end - back)).max(0.0)
            };
            let zoom = 1.0 + (detail.zoom - 1.0) * progress;
            let weight = progress * detail.zoom / zoom;
            for (name, value) in [
                (
                    "x",
                    reframe.start_center_x + (detail.center_x - reframe.start_center_x) * weight,
                ),
                (
                    "y",
                    reframe.start_center_y + (detail.center_y - reframe.start_center_y) * weight,
                ),
                ("zoom", zoom),
            ] {
                tracks.entry(name).or_default().push(key(at, value));
            }
        }
    } else {
        tracks.insert(
            "x",
            vec![
                key(0.0, reframe.start_center_x),
                key(length, reframe.end_center_x),
            ],
        );
        tracks.insert(
            "y",
            vec![
                key(0.0, reframe.start_center_y),
                key(length, reframe.end_center_y),
            ],
        );
    }
    Some(Camera {
        zoom: if reframe.detail_return.is_some() {
            still.zoom
        } else {
            1.0
        },
        tracks,
        ..still
    })
}

pub(crate) fn compile(
    project: &Project,
    profile: &DeliverableProfile,
    scene: &Scene,
    width: u32,
    height: u32,
) -> Result<Option<Canvas>> {
    if scene.nodes.is_empty() {
        return Ok(None);
    }
    let refuse = |why: String| Error::Scene {
        name: scene.name.clone(),
        why,
    };
    let projection = projection(profile, f64::from(width), f64::from(height));
    let follow = resolve_canvas_follow_tracks(scene, profile.frame_rate, false)
        .map_err(|error| refuse(error.to_string()))?;
    let aligned = resolve_canvas_alignments(
        scene,
        AlignmentScale {
            x: projection.x,
            y: projection.y,
            object: projection.object,
        },
        false,
    )
    .map_err(|error| refuse(error.to_string()))?;
    let by_id = scene
        .nodes
        .iter()
        .map(|node| (node.id, node))
        .collect::<BTreeMap<_, _>>();
    let ink = palette(project, ["text", "ink"]);
    let mut nodes = Vec::with_capacity(scene.nodes.len());
    for node in &scene.nodes {
        let kind = match node.kind.as_str() {
            "text" => "text",
            "circle" => "circle",
            "shape" | "rectangle" => "rectangle",
            "group" => "group",
            "clip_group" => "clip_group",
            other => {
                return Err(refuse(format!(
                    "the object '{}' has a kind this version cannot draw ({other})",
                    node.name
                )));
            }
        };
        if node.coordinate_space != CoordinateSpace::ProjectPixels {
            return Err(refuse(format!(
                "the object '{}' does not use scene coordinates",
                node.name
            )));
        }
        let mut clips = Vec::new();
        let mut parent = node.parent_id;
        let mut seen = BTreeSet::new();
        while let Some(id) = parent {
            let Some(group) = by_id.get(&id).filter(|_| seen.insert(id)) else {
                break;
            };
            if group.kind == "clip_group" {
                clips.push(id);
            }
            parent = group.parent_id;
        }
        let (x, y) = aligned
            .get(&node.id)
            .map_or((node.x, node.y), |position| (position.x, position.y));
        nodes.push(Node {
            id: node.id,
            kind,
            x,
            y,
            width: node.width,
            height: node.height,
            rotation_deg: node.rotation_deg,
            opacity: node.opacity,
            tracks: tracks(follow.get(&node.id).unwrap_or(&node.keyframes)),
            text: profile
                .text_overrides
                .get(&node.id)
                .or(node.text.as_ref())
                .cloned()
                .unwrap_or_default(),
            fill: match (kind, &node.style.fill) {
                ("text", None) => paint(ink.as_deref(), "#F2F4F3"),
                ("text", Some(fill)) => paint(Some(fill), "#F2F4F3"),
                (_, fill) => paint(fill.as_deref(), "none"),
            },
            stroke: paint(node.style.stroke.as_deref(), "none"),
            stroke_width: node.style.stroke_width,
            font_family: match node.style.font_family.as_deref() {
                None | Some("Instrument Sans Variable") => SANS.into(),
                Some("IBM Plex Mono") => MONO.into(),
                Some(family) => format!("\"{}\", {SANS}", family.replace(['"', '\\'], "")),
            },
            font_size: node.style.font_size.unwrap_or(30.0),
            font_weight: node.style.font_weight.unwrap_or(400),
            line_height: node.style.line_height.unwrap_or(1.12),
            blend: match node.style.blend_mode {
                BlendMode::Normal => "normal",
                BlendMode::Multiply => "multiply",
                BlendMode::Screen => "screen",
                BlendMode::Add => "plus-lighter",
            },
            clips,
        });
    }
    let order = scene
        .nodes
        .iter()
        .map(|node| (node.id, node.z_index))
        .collect::<BTreeMap<_, _>>();
    nodes.sort_by_key(|node| order[&node.id]);
    Ok(Some(Canvas {
        projection,
        camera: camera(project, scene, seconds(profile.frame_rate)),
        blends: nodes.iter().any(|node| node.blend != "normal"),
        nodes,
    }))
}
