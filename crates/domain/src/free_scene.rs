//! Scenes whose picture is authored as source code instead of Canvas objects.
//!
//! The document keeps four things apart, because they have different owners:
//! the source (replaced as a whole, one version at a time), a description of
//! its parts and controls, the values chosen for those controls, and the
//! adjustments a person made directly on the picture. A new version of the
//! source never discards the last two.
//!
//! Nothing here runs. The source only executes inside the render sandbox and
//! the isolated preview frame.
use crate::*;

pub const FREE_SCENE_MAX_FILES: usize = 256;
pub const FREE_SCENE_MAX_FILE_BYTES: usize = 1024 * 1024;
pub const FREE_SCENE_MAX_SOURCE_BYTES: usize = 4 * 1024 * 1024;
/// Earlier versions kept inside the document, on top of the current one.
pub const FREE_SCENE_MAX_VERSIONS: usize = 24;
pub const FREE_SCENE_MAX_HISTORY_BYTES: usize = 4 * 1024 * 1024;
pub const FREE_SCENE_MAX_PROJECT_BYTES: usize = 16 * 1024 * 1024;
pub const FREE_SCENE_MAX_ADJUSTMENTS: usize = 4_096;
/// Files the compiler adds next to the authored ones.
pub const FREE_SCENE_RESERVED_DIRECTORY: &str = "_motionwright";

const MAX_PATH_BYTES: usize = 200;
const MAX_LABEL_CHARS: usize = 120;
const MAX_VALUE_BYTES: usize = 16 * 1024;
const MAX_SELECTOR_BYTES: usize = 2_048;

/// The language of the source. A scene of any engine becomes one clip of the
/// finished video, so a new engine adds a variant here and a compiler for it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FreeSceneEngine {
    #[default]
    Html,
}

impl FreeSceneEngine {
    pub fn renderer(self) -> RendererKind {
        match self {
            Self::Html => RendererKind::Web,
        }
    }

    /// The file every scene of this kind starts from.
    pub fn entry(self) -> &'static str {
        match self {
            Self::Html => "index.html",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FreeSceneAuthor {
    Person,
    Agent,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FreeSceneFile {
    pub path: String,
    pub text: String,
}

/// A project asset the source reads by a relative path.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FreeSceneAsset {
    pub path: String,
    pub asset_id: Uuid,
}

/// A named region of the picture. It helps people and tools talk about the
/// scene; it does not restrict what can be edited.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FreeScenePart {
    pub id: String,
    pub label: String,
    pub target: FreeSceneTarget,
}

/// What an adjustment points at. An element of the page, or an object inside a
/// 3D scene that the source exposed by name.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum FreeSceneTarget {
    Element { selector: String },
    Object3d { scene: String, path: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum FreeSceneValue {
    Toggle(bool),
    Number(f64),
    Text(String),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum FreeSceneControlKind {
    Text,
    Color,
    Number {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        min: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        max: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        step: Option<f64>,
    },
    Toggle,
    Choice {
        options: Vec<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FreeSceneControl {
    pub id: String,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub part: Option<String>,
    pub value: FreeSceneControlKind,
    pub default: FreeSceneValue,
}

/// One manual change made on the picture, kept outside the source.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FreeSceneAdjustment {
    pub target: FreeSceneTarget,
    /// Plain words for the element at the time it was adjusted.
    pub label: String,
    pub property: String,
    pub value: FreeSceneValue,
}

/// Adjustments to take away: one property of a target, or all of them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FreeSceneAdjustmentKey {
    pub target: FreeSceneTarget,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub property: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum FreeSceneRestorePoint {
    /// Saved again as the newest version, so nothing is lost by going back.
    Version { number: u32 },
    /// The scene stays, drawn from its Canvas objects.
    WithoutCode,
    /// The scene leaves the film. Only while nothing else depends on it.
    WithoutScene,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FreeSceneRestore {
    pub scene_id: Uuid,
    pub to: FreeSceneRestorePoint,
    /// The control values it had, when newer code had dropped some.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub values: Option<BTreeMap<String, FreeSceneValue>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration: Option<RationalTime>,
}

/// The replaceable part of a free scene.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FreeSceneSource {
    #[serde(default)]
    pub engine: FreeSceneEngine,
    pub entry: String,
    pub files: Vec<FreeSceneFile>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub assets: Vec<FreeSceneAsset>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub parts: Vec<FreeScenePart>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub controls: Vec<FreeSceneControl>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FreeSceneVersion {
    pub number: u32,
    pub author: FreeSceneAuthor,
    pub note: String,
    pub source: FreeSceneSource,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FreeScene {
    pub scene_id: Uuid,
    pub current: FreeSceneVersion,
    /// Oldest first. The oldest ones leave the document when it grows.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub previous: Vec<FreeSceneVersion>,
    /// Chosen control values. A control without an entry uses its default.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub values: BTreeMap<String, FreeSceneValue>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub adjustments: Vec<FreeSceneAdjustment>,
}

fn invalid(message: impl Into<String>) -> DomainError {
    DomainError::Invalid(format!("Free scene: {}", message.into()))
}

fn valid_identifier(value: &str) -> bool {
    let mut bytes = value.bytes();
    value.len() <= 64
        && bytes
            .next()
            .is_some_and(|byte| byte.is_ascii_alphabetic() || byte == b'_')
        && bytes.all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

fn valid_label(value: &str) -> bool {
    !value.trim().is_empty()
        && value.chars().count() <= MAX_LABEL_CHARS
        && !value.chars().any(char::is_control)
}

/// Relative, portable and free of redirections on every supported system.
pub fn valid_free_scene_path(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_PATH_BYTES
        && value.split('/').all(|part| {
            !part.is_empty()
                && !part.starts_with('.')
                && !part.ends_with('.')
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.'))
        })
        && !value
            .split('/')
            .next()
            .is_some_and(|root| root.eq_ignore_ascii_case(FREE_SCENE_RESERVED_DIRECTORY))
}

impl FreeSceneTarget {
    fn validate(&self) -> Result<()> {
        let valid = |value: &str| {
            !value.trim().is_empty()
                && value.len() <= MAX_SELECTOR_BYTES
                && !value.chars().any(char::is_control)
        };
        let accepted = match self {
            Self::Element { selector } => valid(selector),
            Self::Object3d { scene, path } => valid_identifier(scene) && valid(path),
        };
        if accepted {
            Ok(())
        } else {
            Err(invalid("a part or adjustment points at nothing usable"))
        }
    }
}

impl FreeSceneValue {
    fn validate(&self) -> Result<()> {
        match self {
            Self::Number(value) if !value.is_finite() => Err(invalid("a value is not a number")),
            Self::Text(value) if value.len() > MAX_VALUE_BYTES || value.contains('\0') => {
                Err(invalid("a text value is too long"))
            }
            _ => Ok(()),
        }
    }
}

impl FreeSceneControl {
    pub fn accepts(&self, value: &FreeSceneValue) -> bool {
        if value.validate().is_err() {
            return false;
        }
        match (&self.value, value) {
            (FreeSceneControlKind::Text, FreeSceneValue::Text(_))
            | (FreeSceneControlKind::Toggle, FreeSceneValue::Toggle(_)) => true,
            (FreeSceneControlKind::Color, FreeSceneValue::Text(color)) => {
                !color.trim().is_empty() && color.len() <= 128 && !color.contains([';', '{', '}'])
            }
            (FreeSceneControlKind::Number { min, max, .. }, FreeSceneValue::Number(number)) => {
                min.is_none_or(|min| *number >= min) && max.is_none_or(|max| *number <= max)
            }
            (FreeSceneControlKind::Choice { options }, FreeSceneValue::Text(choice)) => {
                options.contains(choice)
            }
            _ => false,
        }
    }

    fn validate(&self, parts: &BTreeSet<&str>) -> Result<()> {
        if !valid_identifier(&self.id) || !valid_label(&self.label) {
            return Err(invalid(format!("the control '{}' needs a name", self.id)));
        }
        if self
            .part
            .as_deref()
            .is_some_and(|part| !parts.contains(part))
        {
            return Err(invalid(format!(
                "the control '{}' belongs to a part that is not declared",
                self.id
            )));
        }
        match &self.value {
            FreeSceneControlKind::Number { min, max, step } => {
                if [min, max, step]
                    .into_iter()
                    .flatten()
                    .any(|number| !number.is_finite())
                    || step.is_some_and(|step| step <= 0.0)
                    || matches!((min, max), (Some(min), Some(max)) if min > max)
                {
                    return Err(invalid(format!(
                        "the control '{}' has an impossible range",
                        self.id
                    )));
                }
            }
            FreeSceneControlKind::Choice { options }
                if options.is_empty()
                    || options.len() > 256
                    || options.iter().any(|option| !valid_label(option))
                    || options.iter().collect::<BTreeSet<_>>().len() != options.len() =>
            {
                return Err(invalid(format!(
                    "the control '{}' needs distinct options",
                    self.id
                )));
            }
            _ => {}
        }
        if !self.accepts(&self.default) {
            return Err(invalid(format!(
                "the control '{}' starts with a value it does not accept",
                self.id
            )));
        }
        Ok(())
    }
}

impl FreeSceneAdjustment {
    fn validate(&self) -> Result<()> {
        self.target.validate()?;
        self.value.validate()?;
        // The property set stays open on purpose: the picture can use any
        // style, and the runtime reports the ones it could not apply.
        if !valid_label(&self.label)
            || self.property.is_empty()
            || self.property.len() > 64
            || !self.property.bytes().all(|byte| {
                byte.is_ascii_lowercase()
                    || byte.is_ascii_digit()
                    || matches!(byte, b'_' | b'-' | b':')
            })
        {
            return Err(invalid("an adjustment has no usable name or property"));
        }
        Ok(())
    }
}

impl FreeSceneAdjustment {
    /// Whether it leaves the picture exactly as the scene draws it.
    pub fn is_neutral(&self) -> bool {
        match (&self.value, self.property.as_str()) {
            (
                FreeSceneValue::Number(value),
                "x" | "y" | "z" | "start" | "rotation" | "rotation_x" | "rotation_y" | "rotation_z",
            ) => *value == 0.0,
            (FreeSceneValue::Number(value), "scale" | "opacity") => *value == 1.0,
            (FreeSceneValue::Toggle(value), "hidden") => !value,
            _ => false,
        }
    }
}

impl FreeSceneSource {
    pub fn bytes(&self) -> usize {
        self.files.iter().map(|file| file.text.len()).sum()
    }

    /// Everything that can be known without opening the scene.
    pub fn check(&self) -> Result<()> {
        if self.files.is_empty() || self.files.len() + self.assets.len() > FREE_SCENE_MAX_FILES {
            return Err(invalid(format!(
                "use between 1 and {FREE_SCENE_MAX_FILES} files"
            )));
        }
        // Case folded, so the same scene opens on every file system.
        let mut paths = BTreeSet::new();
        for path in self
            .files
            .iter()
            .map(|file| &file.path)
            .chain(self.assets.iter().map(|asset| &asset.path))
        {
            if !valid_free_scene_path(path) {
                return Err(invalid(format!("'{path}' is not a usable file name")));
            }
            if !paths.insert(path.to_ascii_lowercase()) {
                return Err(invalid(format!("'{path}' is used twice")));
            }
        }
        if self.entry != self.engine.entry()
            || !self.files.iter().any(|file| file.path == self.entry)
        {
            return Err(invalid(format!(
                "the main file '{}' is missing or has the wrong type",
                self.entry
            )));
        }
        if let Some(file) = self
            .files
            .iter()
            .find(|file| file.text.len() > FREE_SCENE_MAX_FILE_BYTES || file.text.contains('\0'))
        {
            return Err(invalid(format!(
                "'{}' is too large to keep as code; add it to the project as an asset",
                file.path
            )));
        }
        if self.bytes() > FREE_SCENE_MAX_SOURCE_BYTES {
            return Err(invalid(
                "the code is too large; add big libraries and data as assets",
            ));
        }
        if self.parts.len() > 512 || self.controls.len() > 256 {
            return Err(invalid("too many parts or controls"));
        }
        let mut parts = BTreeSet::new();
        for part in &self.parts {
            part.target.validate()?;
            if !valid_identifier(&part.id)
                || !valid_label(&part.label)
                || !parts.insert(part.id.as_str())
            {
                return Err(invalid(format!(
                    "the part '{}' is unnamed or repeated",
                    part.id
                )));
            }
        }
        let mut controls = BTreeSet::new();
        for control in &self.controls {
            control.validate(&parts)?;
            if !controls.insert(control.id.as_str()) {
                return Err(invalid(format!("the control '{}' is repeated", control.id)));
            }
        }
        Ok(())
    }
}

impl FreeSceneVersion {
    fn validate(&self) -> Result<()> {
        if self.number == 0
            || self.note.chars().count() > 2_000
            || self
                .note
                .chars()
                .any(|character| character.is_control() && character != '\n')
        {
            return Err(invalid("a version has no usable number or note"));
        }
        self.source.check()
    }
}

impl FreeScene {
    /// The value every control has right now, chosen or default.
    pub fn resolved_values(&self) -> BTreeMap<&str, &FreeSceneValue> {
        self.current
            .source
            .controls
            .iter()
            .map(|control| {
                let value = self.values.get(&control.id).unwrap_or(&control.default);
                (control.id.as_str(), value)
            })
            .collect()
    }

    /// Chosen values that a new source would no longer use. Adjustments on the
    /// picture can only be checked by opening the new source.
    pub fn values_lost_with(&self, next: &FreeSceneSource) -> Vec<&FreeSceneControl> {
        self.current
            .source
            .controls
            .iter()
            .filter(|control| {
                self.values.get(&control.id).is_some_and(|value| {
                    !next
                        .controls
                        .iter()
                        .any(|candidate| candidate.id == control.id && candidate.accepts(value))
                })
            })
            .collect()
    }

    fn bytes(&self) -> usize {
        self.current.source.bytes()
            + self
                .previous
                .iter()
                .map(|version| version.source.bytes())
                .sum::<usize>()
    }

    fn validate(&self, scenes: &[Scene], assets: &[Asset]) -> Result<()> {
        let scene = scenes
            .iter()
            .find(|scene| scene.id == self.scene_id)
            .ok_or_else(|| invalid("its scene is no longer in the project"))?;
        if scene.renderer != self.current.source.engine.renderer() {
            return Err(invalid("its scene is set to another kind of picture"));
        }
        if self.previous.len() > FREE_SCENE_MAX_VERSIONS {
            return Err(invalid("too many earlier versions"));
        }
        let mut last = 0;
        for version in self.previous.iter().chain([&self.current]) {
            version.validate()?;
            if version.number <= last {
                return Err(invalid("versions are out of order"));
            }
            last = version.number;
        }
        for asset in &self.current.source.assets {
            if !assets
                .iter()
                .any(|saved| saved.id == asset.asset_id && saved.content_sha256.is_some())
            {
                return Err(invalid(format!(
                    "'{}' uses a file that is not in the project",
                    asset.path
                )));
            }
        }
        for (id, value) in &self.values {
            if !self
                .current
                .source
                .controls
                .iter()
                .any(|control| control.id == *id && control.accepts(value))
            {
                return Err(invalid(format!("'{id}' has a value its control refuses")));
            }
        }
        if self.adjustments.len() > FREE_SCENE_MAX_ADJUSTMENTS {
            return Err(invalid("too many manual adjustments"));
        }
        let mut adjusted = BTreeSet::new();
        for adjustment in &self.adjustments {
            adjustment.validate()?;
            if !adjusted.insert((&adjustment.target, &adjustment.property)) {
                return Err(invalid("the same property is adjusted twice"));
            }
        }
        Ok(())
    }

    fn replace(&mut self, author: FreeSceneAuthor, note: &str, source: &FreeSceneSource) {
        let next = FreeSceneVersion {
            number: self.current.number.saturating_add(1),
            author,
            note: note.into(),
            source: source.clone(),
        };
        self.values.retain(|id, value| {
            source
                .controls
                .iter()
                .any(|control| control.id == *id && control.accepts(value))
        });
        self.previous
            .push(std::mem::replace(&mut self.current, next));
        let mut kept = 0;
        let keep_from = self
            .previous
            .iter()
            .enumerate()
            .rev()
            .take(FREE_SCENE_MAX_VERSIONS)
            .take_while(|(_, version)| {
                kept += version.source.bytes();
                kept <= FREE_SCENE_MAX_HISTORY_BYTES
            })
            .last()
            .map_or(self.previous.len(), |(index, _)| index);
        self.previous.drain(..keep_from);
    }
}

pub(crate) fn validate_free_scenes(
    free_scenes: &[FreeScene],
    scenes: &[Scene],
    assets: &[Asset],
) -> Result<()> {
    let mut seen = BTreeSet::new();
    let mut bytes = 0;
    for free in free_scenes {
        if !seen.insert(free.scene_id) {
            return Err(invalid("a scene has two sources"));
        }
        free.validate(scenes, assets)?;
        bytes += free.bytes();
    }
    if bytes > FREE_SCENE_MAX_PROJECT_BYTES {
        return Err(invalid(
            "the project holds too much code; add big libraries and data as assets",
        ));
    }
    Ok(())
}

impl Project {
    pub fn free_scene(&self, scene_id: Uuid) -> Option<&FreeScene> {
        self.production_design
            .free_scenes
            .iter()
            .find(|free| free.scene_id == scene_id)
    }

    fn ensure_free_scene_unlocked(&self, scene_id: Uuid) -> Result<()> {
        let kinds = [
            LockKind::Content,
            LockKind::Position,
            LockKind::Style,
            LockKind::Timing,
            LockKind::Renderer,
        ];
        self.ensure_unlocked(&self.resource_key(), &kinds)?;
        self.ensure_unlocked(&format!("scene:{scene_id}"), &kinds)
    }

    pub(crate) fn ensure_asset_unused_by_free_scenes(&self, asset_id: Uuid) -> Result<()> {
        let uses = |design: &ProductionDesign| {
            design.free_scenes.iter().any(|free| {
                free.current
                    .source
                    .assets
                    .iter()
                    .any(|asset| asset.asset_id == asset_id)
            })
        };
        if uses(&self.production_design)
            || self.branch_workspaces.iter().any(|workspace| {
                uses(&workspace.base_state.production_design)
                    || uses(&workspace.current_state.production_design)
            })
        {
            return Err(invalid("a scene still uses this file"));
        }
        Ok(())
    }

    fn edit_free_scene(
        &mut self,
        scene_id: Uuid,
        edit: impl FnOnce(&mut Project) -> Result<()>,
    ) -> Result<()> {
        self.ensure_free_scene_unlocked(scene_id)?;
        let mut next = self.clone();
        edit(&mut next)?;
        let scene = next
            .scenes
            .iter_mut()
            .find(|scene| scene.id == scene_id)
            .ok_or_else(|| invalid("choose a saved scene"))?;
        scene.status = SceneStatus::Draft;
        next.validate()?;
        *self = next;
        Ok(())
    }

    fn existing_free_scene(&mut self, scene_id: Uuid) -> Result<&mut FreeScene> {
        self.production_design
            .free_scenes
            .iter_mut()
            .find(|free| free.scene_id == scene_id)
            .ok_or_else(|| invalid("this scene has no code yet"))
    }

    pub(crate) fn set_free_scene_source(
        &mut self,
        scene_id: Uuid,
        author: FreeSceneAuthor,
        note: &str,
        source: &FreeSceneSource,
    ) -> Result<()> {
        self.edit_free_scene(scene_id, |next| {
            let scene = next
                .scenes
                .iter_mut()
                .find(|scene| scene.id == scene_id)
                .ok_or_else(|| invalid("choose a saved scene"))?;
            scene.renderer = source.engine.renderer();
            match next.existing_free_scene(scene_id) {
                Ok(free) => free.replace(author, note, source),
                Err(_) => next.production_design.free_scenes.push(FreeScene {
                    scene_id,
                    current: FreeSceneVersion {
                        number: 1,
                        author,
                        note: note.into(),
                        source: source.clone(),
                    },
                    previous: Vec::new(),
                    values: BTreeMap::new(),
                    adjustments: Vec::new(),
                }),
            }
            Ok(())
        })
    }

    pub(crate) fn set_free_scene_value(
        &mut self,
        scene_id: Uuid,
        control_id: &str,
        value: Option<&FreeSceneValue>,
    ) -> Result<()> {
        self.edit_free_scene(scene_id, |next| {
            let free = next.existing_free_scene(scene_id)?;
            let control = free
                .current
                .source
                .controls
                .iter()
                .find(|control| control.id == control_id)
                .ok_or_else(|| invalid(format!("there is no control named '{control_id}'")))?;
            match value {
                Some(value) if *value != control.default => {
                    free.values.insert(control_id.into(), value.clone());
                }
                _ => {
                    free.values.remove(control_id);
                }
            }
            Ok(())
        })
    }

    /// Every adjustment or none, as one step.
    pub(crate) fn adjust_free_scene(
        &mut self,
        scene_id: Uuid,
        set: &[FreeSceneAdjustment],
        clear: &[FreeSceneAdjustmentKey],
    ) -> Result<()> {
        if set.is_empty() && clear.is_empty() {
            return Err(invalid("there is nothing to adjust"));
        }
        self.edit_free_scene(scene_id, |next| {
            let free = next.existing_free_scene(scene_id)?;
            free.adjustments.retain(|saved| {
                !clear.iter().any(|key| {
                    saved.target == key.target
                        && key
                            .property
                            .as_ref()
                            .is_none_or(|property| saved.property == *property)
                })
            });
            for adjustment in set {
                let position = free.adjustments.iter().position(|saved| {
                    saved.target == adjustment.target && saved.property == adjustment.property
                });
                match (position, adjustment.is_neutral()) {
                    (Some(index), true) => {
                        free.adjustments.remove(index);
                    }
                    (Some(index), false) => free.adjustments[index] = adjustment.clone(),
                    (None, true) => {}
                    (None, false) => free.adjustments.push(adjustment.clone()),
                }
            }
            Ok(())
        })
    }

    /// Takes scenes back to how they were, all of them or none.
    pub(crate) fn restore_free_scenes(&mut self, scenes: &[FreeSceneRestore]) -> Result<()> {
        if scenes.is_empty() {
            return Err(invalid("choose what to bring back"));
        }
        let mut next = self.clone();
        for scene in scenes {
            next.restore_free_scene(scene)?;
        }
        next.validate()?;
        *self = next;
        Ok(())
    }

    fn restore_free_scene(&mut self, restore: &FreeSceneRestore) -> Result<()> {
        let scene_id = restore.scene_id;
        if matches!(restore.to, FreeSceneRestorePoint::WithoutScene) {
            return self.take_out_free_scene(scene_id);
        }
        if let Some(duration) = restore.duration {
            self.apply_change(&Change::SetSceneDuration { scene_id, duration })?;
        }
        let written = self
            .production_design
            .free_scenes
            .iter()
            .any(|free| free.scene_id == scene_id);
        // Undoing an edit that only changed how long the scene lasts.
        if !written && matches!(restore.to, FreeSceneRestorePoint::WithoutCode) {
            return Ok(());
        }
        self.edit_free_scene(scene_id, |next| {
            let free = next.existing_free_scene(scene_id)?;
            let FreeSceneRestorePoint::Version { number } = restore.to else {
                next.production_design
                    .free_scenes
                    .retain(|free| free.scene_id != scene_id);
                if let Some(scene) = next.scenes.iter_mut().find(|scene| scene.id == scene_id) {
                    scene.renderer = RendererKind::MotionCanvas;
                }
                return Ok(());
            };
            if free.current.number != number {
                let earlier = free
                    .previous
                    .iter()
                    .find(|version| version.number == number)
                    .cloned()
                    .ok_or_else(|| invalid("that version is no longer kept in the project"))?;
                free.replace(earlier.author, &earlier.note, &earlier.source);
            }
            if let Some(values) = &restore.values {
                free.values.clone_from(values);
            }
            Ok(())
        })
    }

    /// Only a scene that is nothing but its code: anything else in the project
    /// that points at it keeps it.
    fn take_out_free_scene(&mut self, scene_id: Uuid) -> Result<()> {
        self.ensure_free_scene_unlocked(scene_id)?;
        self.existing_free_scene(scene_id)?;
        let position = self
            .scenes
            .iter()
            .position(|scene| scene.id == scene_id)
            .ok_or_else(|| invalid("choose a saved scene"))?;
        let scene = self.scenes.remove(position);
        self.production_design
            .free_scenes
            .retain(|free| free.scene_id != scene_id);
        let elsewhere = serde_json::to_string(&(
            (&self.scenes, &self.markers, &self.audio, &self.narrative),
            (&self.production_design, &self.deliverables, &self.handoffs),
            (&self.reviews, &self.locks, &self.proposal_sets),
        ))
        .map_err(|error| invalid(error.to_string()))?;
        if !scene.nodes.is_empty()
            || !scene.beats.is_empty()
            || elsewhere.contains(&scene_id.to_string())
        {
            return Err(invalid(format!(
                "'{}' has other work in it; remove that first",
                scene.name
            )));
        }
        self.finish_scene_reorder()
    }
}
