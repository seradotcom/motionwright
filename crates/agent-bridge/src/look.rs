//! Pictures an agent asks for to see how its scenes look.
//!
//! The agent process only writes what it wants to see. The Studio draws it in
//! the render sandbox, if the person lets this agent see frames, and leaves the
//! pictures next to the question. Nothing is saved in a project.

use crate::error::{BridgeError, ErrorCode, Result};
use motionwright_domain::FreeSceneEdit;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

/// Pictures in one answer, over all of its scenes.
pub const MAX_PICTURES: usize = 12;
/// Scenes opened for one answer.
pub const MAX_SCENES: usize = 6;
/// A question nobody took in this long is forgotten.
pub const FORGET_AFTER_MS: u64 = 15 * 60 * 1_000;

/// Whether an agent may see frames of the film. They show the person's media.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FrameAccess {
    /// The Studio asks the person the first time.
    #[default]
    Ask,
    Allowed,
    Refused,
}

/// Moments of one scene.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Shot {
    pub scene: SceneRef,
    /// From the start of the scene. Empty spreads `count` over it.
    #[serde(default)]
    pub seconds: Vec<f64>,
    #[serde(default)]
    pub count: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum SceneRef {
    /// Its place in the scenes the agent wrote, from 0.
    Written(usize),
    /// A saved scene.
    Saved(Uuid),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Look {
    pub look_id: Uuid,
    pub connection_id: Uuid,
    pub client: String,
    pub project_id: Uuid,
    pub generation: Uuid,
    pub branch_id: String,
    pub created_at_ms: u64,
    /// What the agent wrote and has not proposed yet.
    #[serde(default)]
    pub edits: Vec<FreeSceneEdit>,
    pub shots: Vec<Shot>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LookState {
    /// The person has not decided whether this agent may see frames.
    Asking,
    Working,
    Ready,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Picture {
    pub seconds: f64,
    /// A JPEG in base64.
    pub jpeg: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SceneLook {
    pub scene: SceneRef,
    pub name: String,
    pub seconds: f64,
    pub pictures: Vec<Picture>,
    /// What the page itself reported: script errors and files that are missing.
    pub problems: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LookAnswer {
    pub state: LookState,
    /// Why there are no pictures.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(default)]
    pub scenes: Vec<SceneLook>,
}

impl LookAnswer {
    pub fn state(state: LookState) -> Self {
        Self {
            state,
            message: None,
            scenes: Vec::new(),
        }
    }

    pub fn failed(message: impl Into<String>) -> Self {
        Self {
            message: Some(message.into()),
            ..Self::state(LookState::Failed)
        }
    }

    pub fn is_final(&self) -> bool {
        matches!(self.state, LookState::Ready | LookState::Failed)
    }
}

fn unusable(message: impl Into<String>) -> BridgeError {
    BridgeError::new(ErrorCode::InvalidInput, message)
}

/// Reads which moments the agent wants, or spreads pictures over the scenes.
pub fn shots(raw: Option<&Value>, written: usize, saved: &[Uuid]) -> Result<Vec<Shot>> {
    let scenes = (0..written)
        .map(SceneRef::Written)
        .chain(saved.iter().copied().map(SceneRef::Saved))
        .collect::<Vec<_>>();
    let Some(raw) = raw.filter(|raw| !raw.is_null()) else {
        let shown = scenes.len().min(MAX_SCENES);
        let count = (MAX_PICTURES / shown.max(1)).clamp(1, 4);
        return Ok(scenes
            .into_iter()
            .take(shown)
            .map(|scene| Shot {
                scene,
                seconds: Vec::new(),
                count,
            })
            .collect());
    };
    let shots: Vec<Shot> = serde_json::from_value(raw.clone()).map_err(|_| {
        unusable("Write shots as a list of { scene, seconds }.")
            .hint("scene is its place in proposal.scenes, from 0, or the id of a saved scene. seconds is a list of moments from its start.")
    })?;
    if shots.is_empty() || shots.len() > MAX_SCENES {
        return Err(unusable(format!(
            "Look at 1 to {MAX_SCENES} scenes at a time."
        )));
    }
    if shots.iter().any(|shot| shot.count > 0) {
        return Err(unusable("Each shot has scene and seconds only."));
    }
    if shots.iter().any(|shot| {
        shot.seconds.is_empty() || shot.seconds.iter().any(|at| !at.is_finite() || *at < 0.0)
    }) {
        return Err(unusable("Give each shot one or more seconds from 0."));
    }
    if shots.iter().map(|shot| shot.seconds.len()).sum::<usize>() > MAX_PICTURES {
        return Err(unusable(format!(
            "Ask for {MAX_PICTURES} pictures or fewer at a time."
        )));
    }
    for (index, shot) in shots.iter().enumerate() {
        if !scenes.contains(&shot.scene) {
            return Err(unusable(
                "One of the shots names a scene that is not in this look.",
            ));
        }
        if shots[..index].iter().any(|other| other.scene == shot.scene) {
            return Err(unusable("Put all the seconds of a scene in one shot."));
        }
    }
    Ok(shots)
}
