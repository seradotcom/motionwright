//! Scenes written as code: what an agent reads about them, and the check a
//! proposal passes before it reaches the person.
//!
//! The check is a rehearsal. It applies the proposal to a stand-in project with
//! the same scenes, so an agent hears the same objection it would meet later.

use crate::error::{BridgeError, ErrorCode, Result};
use crate::store::ProjectContext;
use motionwright_domain::{
    Asset, CameraState, Change, FreeScene, FreeSceneAuthor, FreeSceneEdit, FreeSceneSource,
    FreeSceneVersion, Project, RationalTime, RendererKind, Scene, SceneStatus,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use uuid::Uuid;

/// Everything an agent needs to know to write one. The Studio sends the same
/// text with a request.
pub const GUIDE: &str = include_str!("../../../apps/studio/src/agent/scene-code-guide.md");

const SOURCE_FIELDS: [&str; 6] = ["engine", "entry", "files", "assets", "parts", "controls"];

/// A scene as the proposal's check knows it.
#[derive(Debug, Clone, PartialEq)]
pub struct KnownScene {
    pub id: Uuid,
    pub name: String,
    /// The version of its code, and the code when it was shared.
    pub code: Option<(u32, Option<FreeSceneSource>)>,
}

/// Where new scenes may go.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NewScenes {
    #[default]
    Any,
    /// Only after the last scene.
    End,
    None,
}

/// What the person asked to leave alone. Without limits the agent is free.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Limits {
    /// The only scenes that may change.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scenes: Option<Vec<Uuid>>,
    /// Scenes that keep how long they last.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fixed_seconds: Vec<Uuid>,
    #[serde(default)]
    pub new_scenes: NewScenes,
}

impl Limits {
    /// A request whose limits cannot be read is not answered as if it had none.
    pub fn of(request: &Value) -> Result<Option<Self>> {
        request
            .get("limits")
            .map(|limits| {
                serde_json::from_value(limits.clone()).map_err(|_| {
                    BridgeError::invalid("The limits of this request cannot be read.")
                        .hint("Ask the person to send the request again.")
                })
            })
            .transpose()
    }

    fn check(&self, edits: &[FreeSceneEdit], scenes: &[KnownScene]) -> Result<()> {
        let refuse = |name: &str, why: &str| {
            Err(BridgeError::new(
                ErrorCode::NotAllowed,
                format!("{name}: outside the limits the person set. {why}"),
            )
            .hint("Read limits in the request and send a proposal that stays inside them."))
        };
        for edit in edits {
            if let Some(new) = &edit.new {
                match self.new_scenes {
                    NewScenes::Any => {}
                    NewScenes::End if new.after.is_none() => {}
                    NewScenes::End => {
                        return refuse(&new.name, "New scenes may only go at the end.");
                    }
                    NewScenes::None => return refuse(&new.name, "It cannot add scenes."),
                }
            }
            let Some(id) = edit.scene_id else { continue };
            let name = scenes
                .iter()
                .find(|scene| scene.id == id)
                .map_or("Scene", |scene| scene.name.as_str());
            if self.scenes.as_ref().is_some_and(|own| !own.contains(&id)) {
                return refuse(name, "It is not one of the scenes that may change.");
            }
            if edit.seconds.is_some() && self.fixed_seconds.contains(&id) {
                return refuse(name, "It keeps its length: leave seconds out.");
            }
        }
        Ok(())
    }
}

/// The current code of a scene with what the person changed on top of it.
pub fn describe(free: &FreeScene) -> Value {
    let mut code = serde_json::to_value(&free.current.source).unwrap_or_default();
    code["version"] = json!(free.current.number);
    code["note"] = json!(free.current.note);
    code["values"] = json!(free.values);
    code["adjustments"] = json!(free.adjustments);
    code
}

/// The same without the text of its files.
pub fn summary(code: &Value) -> Value {
    let mut short = code.clone();
    if let Some(files) = short.get_mut("files").and_then(Value::as_array_mut) {
        for file in files {
            let bytes = file.get("text").and_then(Value::as_str).map_or(0, str::len);
            *file = json!({ "path": file.get("path"), "bytes": bytes });
        }
    }
    short
}

fn seconds(time: RationalTime) -> f64 {
    let exact = time.num as f64 / time.den as f64;
    (exact * 1_000.0).round() / 1_000.0
}

/// When a scene starts and how long it lasts.
pub fn timing(scene: &Scene) -> (f64, f64) {
    (seconds(scene.start), seconds(scene.duration))
}

/// Phrases of the current voice heard during a scene, from its own start.
pub fn spoken(project: &Project, scene: &Scene) -> Vec<Value> {
    let (start, length) = timing(scene);
    let Some(track) = project.audio.active_voice_track_id else {
        return Vec::new();
    };
    project
        .audio
        .transcript
        .iter()
        .filter(|segment| segment.voice_track_id == track)
        .map(|segment| {
            (
                seconds(segment.start) - start,
                seconds(segment.end) - start,
                segment,
            )
        })
        .filter(|(from, to, _)| *from < length && *to > 0.0)
        .map(|(from, to, segment)| {
            let round = |value: f64| (value * 1_000.0).round() / 1_000.0;
            json!({ "start": round(from), "end": round(to), "text": segment.text })
        })
        .collect()
}

/// The stage of every video format, the main one first.
pub fn film(project: &Project) -> Value {
    let formats: Vec<Value> = project
        .deliverables
        .iter()
        .map(|profile| {
            let (width, height) = profile.stage_size();
            json!({
                "name": profile.name,
                "width": width,
                "height": height,
                "fps": seconds(profile.frame_rate),
                "captions_on_picture": profile.captions && profile.burn_in_captions,
            })
        })
        .collect();
    let length: f64 = project.scenes.iter().map(|scene| timing(scene).1).sum();
    json!({ "formats": formats, "seconds": (length * 1_000.0).round() / 1_000.0 })
}

fn known(scene: &Value) -> Option<KnownScene> {
    let code = scene.get("code").and_then(Value::as_object).map(|code| {
        let source: Map<String, Value> = code
            .iter()
            .filter(|(key, _)| SOURCE_FIELDS.contains(&key.as_str()))
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect();
        let version = code.get("version").and_then(Value::as_u64).unwrap_or(0);
        (
            u32::try_from(version).unwrap_or(0),
            serde_json::from_value(Value::Object(source)).ok(),
        )
    });
    Some(KnownScene {
        id: scene.get("id")?.as_str()?.parse().ok()?,
        name: scene
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("Scene")
            .to_owned(),
        code,
    })
}

pub fn scenes_in_request(request: &Value) -> Vec<KnownScene> {
    request
        .get("scenes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(known)
        .collect()
}

pub fn scenes_in_context(context: &ProjectContext) -> Vec<KnownScene> {
    context
        .scenes
        .iter()
        .filter_map(|scene| {
            known(&json!({ "id": scene.id, "name": scene.name, "code": scene.code }))
        })
        .collect()
}

/// Ids of the media an agent was told about.
pub fn media_ids<'a>(lists: impl IntoIterator<Item = Option<&'a Value>>) -> Vec<Uuid> {
    lists
        .into_iter()
        .flatten()
        .filter_map(Value::as_array)
        .flatten()
        .filter_map(|asset| {
            asset
                .get("id")
                .or_else(|| asset.get("asset_id"))?
                .as_str()?
                .parse()
                .ok()
        })
        .collect()
}

fn stand_in(scenes: &[KnownScene], media: &[Uuid]) -> motionwright_domain::Result<Project> {
    let mut project = Project::new("Rehearsal")?;
    let second = RationalTime::ONE;
    let mut start = RationalTime::ZERO;
    let mut assets = media.to_vec();
    for known in scenes {
        project.scenes.push(Scene {
            id: known.id,
            name: known.name.clone(),
            objective: String::new(),
            start,
            duration: second,
            renderer: RendererKind::MotionCanvas,
            status: SceneStatus::Draft,
            beats: Vec::new(),
            nodes: Vec::new(),
            camera: CameraState::default(),
        });
        start = start
            .checked_add(second)
            .map_err(|error| motionwright_domain::DomainError::Invalid(error.to_string()))?;
        let Some((number, source)) = &known.code else {
            continue;
        };
        let source = source.clone().unwrap_or_else(|| FreeSceneSource {
            engine: Default::default(),
            entry: "index.html".into(),
            files: vec![motionwright_domain::FreeSceneFile {
                path: "index.html".into(),
                text: String::new(),
            }],
            assets: Vec::new(),
            parts: Vec::new(),
            controls: Vec::new(),
        });
        assets.extend(source.assets.iter().map(|asset| asset.asset_id));
        if let Some(scene) = project.scenes.last_mut() {
            scene.renderer = source.engine.renderer();
        }
        project.production_design.free_scenes.push(FreeScene {
            scene_id: known.id,
            current: FreeSceneVersion {
                number: *number,
                author: FreeSceneAuthor::Agent,
                note: String::new(),
                source,
            },
            previous: Vec::new(),
            values: Default::default(),
            adjustments: Vec::new(),
        });
    }
    assets.sort_unstable();
    assets.dedup();
    project.assets = assets
        .into_iter()
        .map(|id| Asset {
            id,
            name: id.to_string(),
            media_type: "application/octet-stream".into(),
            content_sha256: Some("0".repeat(64)),
            source_revision: None,
        })
        .collect();
    Ok(project)
}

/// Checks the scenes of a proposal. Returns how many it writes.
pub fn check(
    raw: Option<&Value>,
    scenes: &[KnownScene],
    media: &[Uuid],
    limits: Option<&Limits>,
) -> Result<usize> {
    let edits: Vec<FreeSceneEdit> = serde_json::from_value(raw.cloned().unwrap_or_default())
        .map_err(|error| {
            BridgeError::invalid(format!("The list of scenes is not usable: {error}."))
                .hint("Call get_proposal_contract with kind scene-code for the exact shape.")
        })?;
    if edits.is_empty() {
        return Err(BridgeError::invalid("Write at least one scene."));
    }
    for edit in &edits {
        let Some(id) = edit.scene_id else { continue };
        let scene = scenes.iter().find(|scene| scene.id == id).ok_or_else(|| {
            BridgeError::new(
                ErrorCode::NotFound,
                "One of the scenes is not in the request or project context.",
            )
        })?;
        let whole = edit.code.files.iter().any(|file| file.path == "index.html");
        if matches!(scene.code, Some((_, None))) && !edit.code.is_empty() && !whole {
            return Err(BridgeError::invalid(format!(
                "{}: its current code was not shared, so send every file.",
                scene.name
            ))
            .hint(
                "With Whole project access, read it with get_project_context and include code.",
            ));
        }
    }
    if let Some(limits) = limits {
        limits.check(&edits, scenes)?;
    }
    let unusable = |error: motionwright_domain::DomainError| {
        BridgeError::invalid(format!("The scenes cannot be used: {error}."))
    };
    let mut project = stand_in(scenes, media).map_err(unusable)?;
    let count = edits.len();
    project
        .apply_change(&Change::EditFreeScenes {
            author: FreeSceneAuthor::Agent,
            scenes: edits,
        })
        .map_err(unusable)?;
    Ok(count)
}

/// Things that load or run in a browser but would not show in the film. The
/// proposal still goes through: the person sees the picture, and these are
/// only hints for the next version.
pub fn warnings(raw: Option<&Value>) -> Vec<String> {
    let text_of = |value: &Value, list: &str, field: &str| -> Vec<(String, String)> {
        value
            .get("code")
            .and_then(|code| code.get(list))
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|item| {
                Some((
                    item.get("path")?.as_str()?.to_owned(),
                    item.get(field)?.as_str()?.to_owned(),
                ))
            })
            .collect()
    };
    const TIMERS: [&str; 5] = [
        "requestAnimationFrame",
        "setInterval(",
        "setTimeout(",
        "Date.now(",
        "performance.now(",
    ];
    const REMOTE: [&str; 6] = [
        "src=\"http",
        "src='http",
        "href=\"http",
        "url(http",
        "url(\"http",
        "from \"http",
    ];
    let mut found = Vec::new();
    for scene in raw.and_then(Value::as_array).into_iter().flatten() {
        let texts = text_of(scene, "files", "text")
            .into_iter()
            .chain(text_of(scene, "edits", "replace"));
        for (path, text) in texts {
            if REMOTE.iter().any(|needle| text.contains(needle)) {
                found.push(format!(
                    "{path}: something loads from the network, and scenes have none. Use project media or draw it."
                ));
            }
            if let Some(timer) = TIMERS.iter().find(|needle| text.contains(**needle)) {
                found.push(format!(
                    "{path}: {} does not follow the film's clock. Use mw.onFrame or mw.animate.",
                    timer.trim_end_matches('(')
                ));
            }
            if text.contains("gsap.") {
                found.push(format!(
                    "{path}: GSAP is not available. Use mw.animate, mw.split and mw.spring."
                ));
            }
        }
    }
    found.sort();
    found.dedup();
    found.truncate(20);
    found
}
