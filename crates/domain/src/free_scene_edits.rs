//! Several scenes written or corrected at once, as one step the person can
//! undo. New code usually arrives this way: a film is a handful of scenes that
//! only make sense together, and a correction touches a few lines of one.
use crate::*;

pub const FREE_SCENE_MAX_EDITS: usize = 200;
const MAX_TEXT_EDITS: usize = 512;
const MAX_REFERENCE_BYTES: usize = 64;

/// Replaces one exact piece of a file. `find` has to appear once.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FreeSceneTextEdit {
    pub path: String,
    pub find: String,
    pub replace: String,
}

/// What changes in a scene's code. Everything left out stays as it is.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FreeSceneCodeEdit {
    /// The kind of code, for a scene that has none yet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub engine: Option<FreeSceneEngine>,
    /// Whole files, new or replaced.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub files: Vec<FreeSceneFile>,
    /// Small corrections, made after the files above are in place.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub edits: Vec<FreeSceneTextEdit>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub remove_files: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub assets: Option<Vec<FreeSceneAsset>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parts: Option<Vec<FreeScenePart>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub controls: Option<Vec<FreeSceneControl>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewFreeScene {
    pub name: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub objective: String,
    /// A name for this scene inside the same list, so a later one can follow it.
    #[serde(default, rename = "ref", skip_serializing_if = "Option::is_none")]
    pub reference: Option<String>,
    /// The scene it follows: a saved id, the `ref` of an earlier new scene, or
    /// `start`. Without it the scene goes at the end.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FreeSceneEdit {
    /// The saved scene to change. Give this or `new`, not both.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scene_id: Option<Uuid>,
    /// The version of its code this was written from. None when it had no code.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub new: Option<NewFreeScene>,
    /// How long the scene lasts. A new scene needs it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seconds: Option<f64>,
    /// What changed, in plain words. It names the version.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub note: String,
    #[serde(default)]
    pub code: FreeSceneCodeEdit,
}

fn refuse(message: impl Into<String>) -> DomainError {
    DomainError::Invalid(message.into())
}

/// Seconds as a time the project can store, to the millisecond.
fn duration(seconds: f64) -> Result<RationalTime> {
    if !seconds.is_finite() || !(0.001..=86_400.0).contains(&seconds) {
        return Err(refuse("a scene lasts between 0.001 and 86400 seconds"));
    }
    RationalTime::new((seconds * 1_000.0).round() as i64, 1_000)
        .map_err(|error| refuse(error.to_string()))
}

impl FreeSceneCodeEdit {
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    /// The complete code after this change.
    pub fn apply(&self, current: Option<&FreeSceneSource>) -> Result<FreeSceneSource> {
        let engine = self
            .engine
            .or(current.map(|source| source.engine))
            .unwrap_or_default();
        let mut next = current.cloned().unwrap_or_else(|| FreeSceneSource {
            engine,
            entry: engine.entry().into(),
            files: Vec::new(),
            assets: Vec::new(),
            parts: Vec::new(),
            controls: Vec::new(),
        });
        if next.engine != engine {
            return Err(refuse(
                "this scene is already drawn by another kind of code; make a new scene instead",
            ));
        }
        for path in &self.remove_files {
            let count = next.files.len();
            next.files.retain(|file| file.path != *path);
            if next.files.len() == count {
                return Err(refuse(format!("there is no file '{path}' to remove")));
            }
        }
        for file in &self.files {
            match next.files.iter_mut().find(|saved| saved.path == file.path) {
                Some(saved) => saved.text.clone_from(&file.text),
                None => next.files.push(file.clone()),
            }
        }
        if self.edits.len() > MAX_TEXT_EDITS {
            return Err(refuse("send whole files instead of so many small edits"));
        }
        for edit in &self.edits {
            let file = next
                .files
                .iter_mut()
                .find(|file| file.path == edit.path)
                .ok_or_else(|| refuse(format!("there is no file '{}' to edit", edit.path)))?;
            let found = if edit.find.is_empty() {
                0
            } else {
                file.text.matches(&edit.find).count()
            };
            if found != 1 {
                return Err(refuse(format!(
                    "in '{}', the text to replace appears {found} times and has to appear once: {}",
                    edit.path,
                    edit.find.chars().take(80).collect::<String>()
                )));
            }
            file.text = file.text.replacen(&edit.find, &edit.replace, 1);
        }
        if let Some(assets) = &self.assets {
            next.assets.clone_from(assets);
        }
        if let Some(parts) = &self.parts {
            next.parts.clone_from(parts);
        }
        if let Some(controls) = &self.controls {
            next.controls.clone_from(controls);
        }
        next.check()?;
        Ok(next)
    }
}

impl Project {
    /// The project as these edits would leave it, and the scenes they touch in
    /// the same order. Nothing here changes.
    pub fn with_free_scene_edits(
        &self,
        author: FreeSceneAuthor,
        edits: &[FreeSceneEdit],
    ) -> Result<(Self, Vec<Uuid>)> {
        let mut next = self.clone();
        let touched = next.edit_free_scenes(author, edits)?;
        next.validate()?;
        Ok((next, touched))
    }

    /// Applies every edit or none. Returns the scenes in the order of the edits.
    pub(crate) fn edit_free_scenes(
        &mut self,
        author: FreeSceneAuthor,
        edits: &[FreeSceneEdit],
    ) -> Result<Vec<Uuid>> {
        if edits.is_empty() || edits.len() > FREE_SCENE_MAX_EDITS {
            return Err(refuse(format!(
                "write between 1 and {FREE_SCENE_MAX_EDITS} scenes at once"
            )));
        }
        let mut next = self.clone();
        let mut references = BTreeMap::new();
        let mut done = Vec::with_capacity(edits.len());
        for edit in edits {
            let scene_id = match (&edit.scene_id, &edit.new) {
                (Some(scene_id), None) => {
                    if done.contains(scene_id) {
                        return Err(refuse("the same scene is listed twice"));
                    }
                    if edit.code.is_empty() && edit.seconds.is_none() {
                        return Err(refuse("one of the scenes has nothing to change"));
                    }
                    *scene_id
                }
                (None, Some(new)) => next.add_free_scene(new, edit.seconds, &mut references)?,
                _ => {
                    return Err(refuse(
                        "each entry names a saved scene or describes a new one",
                    ));
                }
            };
            let name = next
                .scenes
                .iter()
                .find(|scene| scene.id == scene_id)
                .map(|scene| scene.name.clone())
                .ok_or_else(|| refuse("one of the scenes is no longer in the project"))?;
            let named = |error: DomainError| refuse(format!("{name}: {error}"));
            if edit.version != next.free_scene(scene_id).map(|free| free.current.number) {
                return Err(named(refuse(
                    "its code is no longer the version this was written from",
                )));
            }
            if let (Some(seconds), Some(_)) = (edit.seconds, edit.scene_id) {
                next.apply_change(&Change::SetSceneDuration {
                    scene_id,
                    duration: duration(seconds)?,
                })
                .map_err(named)?;
            }
            if edit.new.is_some() || !edit.code.is_empty() {
                let current = next
                    .free_scene(scene_id)
                    .map(|free| free.current.source.clone());
                let source = edit.code.apply(current.as_ref()).map_err(named)?;
                next.set_free_scene_source(scene_id, author, &edit.note, &source)
                    .map_err(named)?;
            }
            done.push(scene_id);
        }
        *self = next;
        Ok(done)
    }

    fn add_free_scene(
        &mut self,
        new: &NewFreeScene,
        seconds: Option<f64>,
        references: &mut BTreeMap<String, Uuid>,
    ) -> Result<Uuid> {
        let name = new.name.trim();
        if name.contains(['\r', '\n']) {
            return Err(refuse("a scene name is one line"));
        }
        let seconds =
            seconds.ok_or_else(|| refuse(format!("say how many seconds '{name}' lasts")))?;
        let length = duration(seconds)?;
        let index = match new.after.as_deref() {
            None => None,
            Some("start") => Some(0),
            Some(after) => {
                let id = references
                    .get(after)
                    .copied()
                    .or_else(|| after.parse().ok())
                    .ok_or_else(|| {
                        refuse(format!("'{name}' follows a scene that does not exist"))
                    })?;
                let position = self
                    .scenes
                    .iter()
                    .position(|scene| scene.id == id)
                    .ok_or_else(|| {
                        refuse(format!("'{name}' follows a scene that does not exist"))
                    })?;
                Some(position + 1)
            }
        };
        self.apply_change(&Change::AddScene {
            name: name.into(),
            objective: new.objective.clone(),
            duration_seconds: 1,
        })?;
        let scene_id = self
            .scenes
            .last()
            .map(|scene| scene.id)
            .ok_or_else(|| refuse("the scene could not be added"))?;
        self.apply_change(&Change::SetSceneDuration {
            scene_id,
            duration: length,
        })?;
        if let Some(index) = index.filter(|index| *index + 1 < self.scenes.len()) {
            self.apply_change(&Change::MoveScene {
                scene_id,
                to_index: index,
            })?;
        }
        if let Some(reference) = &new.reference
            && (reference.trim().is_empty()
                || reference.len() > MAX_REFERENCE_BYTES
                || reference == "start"
                || reference.parse::<Uuid>().is_ok()
                || references.insert(reference.clone(), scene_id).is_some())
        {
            return Err(refuse("each new scene needs its own short ref"));
        }
        Ok(scene_id)
    }
}
