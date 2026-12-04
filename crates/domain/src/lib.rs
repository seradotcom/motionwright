mod branch_combination;
mod brand_campaign;
mod brand_governance;
mod camera_reframe;
mod canvas;
mod canvas_alignment;
mod canvas_follow;
mod canvas_opacity;
mod capture_board;
mod capture_source;
mod claim_source_edit;
mod component_distillation;
mod concept_continuity;
mod creative;
mod creative_evaluator;
mod creative_revisions;
mod delivery;
mod delivery_family;
mod delivery_recipe;
mod extensions;
mod font_portability;
mod hero;
mod history;
mod identity_origin;
mod integrations;
mod local_canvas_layout;
mod local_story_order;
mod measured_data;
mod music_clock;
mod music_conform;
mod narration_impact;
mod narration_lock;
mod narrative_editing;
mod native_capsule_source;
mod otio_cut_review;
mod paid_generation;
mod procedural;
mod product_stage;
mod production_design;
mod project_template;
mod render_tail_impact;
mod scene_beat_timeline;
mod scene_boundary;
mod scene_timing_guard;
mod semantic_graph;
mod semantic_sfx;
mod stage_capture;
mod utc_timestamp;
mod voice_alignment;
mod voice_cut;
pub use branch_combination::*;
pub use brand_campaign::*;
pub use brand_governance::*;
pub use camera_reframe::*;
pub use canvas::*;
pub use canvas_alignment::*;
pub use canvas_follow::*;
pub use canvas_opacity::*;
pub use capture_board::*;
pub use capture_source::*;
pub use claim_source_edit::ClaimEditableFields;
pub use component_distillation::*;
pub use concept_continuity::*;
pub use creative::*;
pub use creative_evaluator::*;
pub use creative_revisions::*;
pub use delivery::*;
pub use delivery_family::*;
pub use delivery_recipe::*;
pub use extensions::*;
pub use font_portability::*;
pub use hero::*;
pub use history::*;
pub use identity_origin::*;
pub use integrations::*;
pub use local_canvas_layout::{CanvasLayout, CanvasLayoutTemplate};
pub use measured_data::*;
pub use music_clock::*;
pub use music_conform::*;
pub use narration_impact::*;
pub use narration_lock::*;
pub use narrative_editing::*;
pub use native_capsule_source::*;
pub use otio_cut_review::*;
pub use paid_generation::*;
pub use procedural::*;
pub use product_stage::*;
pub use production_design::*;
pub use project_template::ProjectTemplate;
pub use render_tail_impact::*;
pub use scene_boundary::*;
pub use semantic_graph::*;
pub use semantic_sfx::*;
pub use stage_capture::*;

pub use voice_alignment::*;
pub use voice_cut::*;

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashSet};
use thiserror::Error;
pub use utc_timestamp::UtcTimestamp;
use uuid::Uuid;

pub const PROJECT_SCHEMA_VERSION: u32 = 2;
pub const LEGACY_PROJECT_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum DomainError {
    #[error("invalid project: {0}")]
    Invalid(String),
    #[error("resource is locked: {0}")]
    Locked(String),
    #[error("resource not found: {0}")]
    NotFound(String),
}

pub type Result<T> = std::result::Result<T, DomainError>;

pub use semwright_media_time::Rational as RationalTime;

fn whole_seconds(value: i64) -> RationalTime {
    RationalTime { num: value, den: 1 }
}

fn non_negative(value: RationalTime) -> bool {
    value.validate().is_ok() && value >= RationalTime::ZERO
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProjectState {
    Current,
    Stale,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SceneStatus {
    Draft,
    Review,
    Approved,
    NeedsWork,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum RendererKind {
    MotionCanvas,
    Mlt,
    Blender,
    ManimCommunity,
    Remotion,
    ManimGl,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LockKind {
    Content,
    Timing,
    Position,
    Style,
    Renderer,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProjectLock {
    pub id: Uuid,
    #[serde(deserialize_with = "crate::semantic_graph::deserialize_semantic_graph_resource")]
    pub resource: String,
    pub kind: LockKind,
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Beat {
    pub id: Uuid,
    pub label: String,
    pub objective: String,
    pub start: RationalTime,
    pub duration: RationalTime,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CanvasNode {
    pub id: Uuid,
    pub name: String,
    pub kind: String,
    pub parent_id: Option<Uuid>,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub rotation_deg: f64,
    pub opacity: f64,
    pub text: Option<String>,
    #[serde(default)]
    pub coordinate_space: CoordinateSpace,
    #[serde(default)]
    pub z_index: i32,
    #[serde(default)]
    pub style: NodeStyle,
    #[serde(default)]
    pub relations: Vec<NodeRelation>,
    #[serde(default)]
    pub property_locks: BTreeSet<NodeProperty>,
    #[serde(default)]
    pub keyframes: Vec<CanvasKeyframe>,
}

impl CanvasNode {
    fn ensure_removable(&self) -> Result<()> {
        if !self.property_locks.is_empty() {
            return Err(DomainError::Locked(format!(
                "node:{} has locked properties; unlock them before removal",
                self.id
            )));
        }
        Ok(())
    }

    /// Share exact field and property-lock validation between standalone moves
    /// and a scoped transform + complete track replacement.
    fn apply_transform(&mut self, transform: &CanvasTransform) -> Result<()> {
        transform.validate()?;
        let mut affected = Vec::new();
        if self.x != transform.x || self.y != transform.y {
            affected.push(NodeProperty::Position);
        }
        if self.width != transform.width || self.height != transform.height {
            affected.push(NodeProperty::Size);
        }
        if self.rotation_deg != transform.rotation_deg {
            affected.push(NodeProperty::Rotation);
        }
        if self.opacity != transform.opacity {
            affected.push(NodeProperty::Opacity);
        }
        if property_locked(&self.property_locks, &affected) {
            return Err(DomainError::Locked(format!(
                "node:{} has a locked transform property",
                self.id
            )));
        }
        self.x = transform.x;
        self.y = transform.y;
        self.width = transform.width;
        self.height = transform.height;
        self.rotation_deg = transform.rotation_deg;
        self.opacity = transform.opacity;
        Ok(())
    }

    /// Validate node fields; scene membership and graph constraints require the full scene.
    pub fn validate(&self) -> Result<()> {
        if self.name.trim().is_empty() || self.name.len() > 160 {
            return Err(DomainError::Invalid(
                "canvas node name is out of bounds".into(),
            ));
        }
        if self.kind.trim().is_empty() || self.kind.len() > 128 {
            return Err(DomainError::Invalid(
                "canvas node kind is out of bounds".into(),
            ));
        }
        CanvasTransform {
            x: self.x,
            y: self.y,
            width: self.width,
            height: self.height,
            rotation_deg: self.rotation_deg,
            opacity: self.opacity,
        }
        .validate()?;
        self.style.validate()?;
        self.style
            .validate_text_run_source(&self.kind, self.text.as_deref())?;
        if self
            .text
            .as_ref()
            .is_some_and(|value| value.len() > 100_000)
            || self.relations.len() > 128
            || self.property_locks.len() > 8
            || self.keyframes.len() > 128
        {
            return Err(DomainError::Invalid(
                "canvas node content exceeds bounded limits".into(),
            ));
        }
        for (index, keyframe) in self.keyframes.iter().enumerate() {
            keyframe.validate()?;
            if self.keyframes[..index].iter().any(|existing| {
                existing.at == keyframe.at && existing.property == keyframe.property
            }) {
                return Err(DomainError::Invalid(
                    "duplicate canvas keyframe time/property".into(),
                ));
            }
        }
        let mut relation_ids = HashSet::new();
        for relation in &self.relations {
            if relation.target_id == self.id || !relation_ids.insert(relation.id) {
                return Err(DomainError::Invalid(
                    "canvas relation is self-referential or duplicated".into(),
                ));
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Scene {
    pub id: Uuid,
    pub name: String,
    pub objective: String,
    pub start: RationalTime,
    pub duration: RationalTime,
    pub renderer: RendererKind,
    pub status: SceneStatus,
    pub beats: Vec<Beat>,
    pub nodes: Vec<CanvasNode>,
    #[serde(default)]
    pub camera: CameraState,
}

impl Scene {
    /// A populated scene can look different when another engine realizes the same authored values.
    fn requires_renderer_fidelity_review(
        &self,
        renderer: &RendererKind,
        capsules: &[NativeCapsule],
    ) -> bool {
        self.renderer != *renderer
            && (self.renderer == RendererKind::ManimCommunity
                || *renderer == RendererKind::ManimCommunity)
            && (!self.nodes.is_empty()
                || !self.beats.is_empty()
                || self.camera != CameraState::default()
                || capsules.iter().any(|capsule| capsule.scene_id == self.id))
    }

    fn validate(&self) -> Result<()> {
        if self.name.trim().is_empty() || self.name.len() > 160 {
            return Err(DomainError::Invalid("scene name is out of bounds".into()));
        }
        if !non_negative(self.start) || self.duration.num <= 0 || self.duration.den <= 0 {
            return Err(DomainError::Invalid(format!(
                "scene {} has invalid time",
                self.id
            )));
        }
        let mut ids = HashSet::new();
        for node in &self.nodes {
            node.validate()?;
            if self.renderer != RendererKind::MotionCanvas && !node.style.text_runs.is_empty() {
                return Err(DomainError::Invalid(
                    "Canvas inline formatting requires the Motion Canvas renderer".into(),
                ));
            }
            if node
                .keyframes
                .iter()
                .any(|keyframe| keyframe.at >= self.duration)
            {
                return Err(DomainError::Invalid(
                    "canvas keyframe must stay inside the half-open scene interval".into(),
                ));
            }
            if !ids.insert(node.id) {
                return Err(DomainError::Invalid("duplicate canvas node id".into()));
            }
        }
        for node in &self.nodes {
            if let Some(parent) = node.parent_id
                && (parent == node.id || !ids.contains(&parent))
            {
                return Err(DomainError::Invalid(
                    "canvas hierarchy contains an invalid parent".into(),
                ));
            }
            if node
                .relations
                .iter()
                .any(|relation| !ids.contains(&relation.target_id))
            {
                return Err(DomainError::Invalid(
                    "canvas relation target is outside the scene".into(),
                ));
            }

            let mut parent = node.parent_id;
            let mut visited = HashSet::new();
            for _ in 0..self.nodes.len() {
                let Some(parent_id) = parent else {
                    break;
                };
                if !visited.insert(parent_id) {
                    return Err(DomainError::Invalid(
                        "canvas hierarchy contains a cycle".into(),
                    ));
                }
                parent = self
                    .nodes
                    .iter()
                    .find(|candidate| candidate.id == parent_id)
                    .and_then(|candidate| candidate.parent_id);
            }
            if parent.is_some() {
                return Err(DomainError::Invalid(
                    "canvas hierarchy exceeds bounded traversal".into(),
                ));
            }
        }
        self.camera.validate()?;
        if self.beats.len() > 32 {
            return Err(DomainError::Invalid(
                "scene has more than 32 authored beats".into(),
            ));
        }
        let mut beat_ids = HashSet::new();
        let mut previous: Option<(RationalTime, Uuid)> = None;
        for beat in &self.beats {
            if !beat_ids.insert(beat.id)
                || beat.label.trim().is_empty()
                || beat.label.len() > 160
                || beat.objective.len() > 4_000
                || beat.duration.num <= 0
                || !non_negative(beat.start)
            {
                return Err(DomainError::Invalid("invalid or duplicate beat".into()));
            }
            let end = beat
                .start
                .checked_add(beat.duration)
                .map_err(|error| DomainError::Invalid(format!("beat time overflow: {error}")))?;
            if end > self.duration {
                return Err(DomainError::Invalid(
                    "scene beat extends beyond the scene duration".into(),
                ));
            }
            let key = (beat.start, beat.id);
            if previous.is_some_and(|prior| prior > key) {
                return Err(DomainError::Invalid(
                    "scene beats must use deterministic timeline order".into(),
                ));
            }
            previous = Some(key);
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Marker {
    pub id: Uuid,
    pub at: RationalTime,
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Asset {
    pub id: Uuid,
    pub name: String,
    pub media_type: String,
    pub content_sha256: Option<String>,
    pub source_revision: Option<String>,
}

impl Asset {
    /// Validate the saved metadata without opening the original media.
    pub fn validate(&self) -> Result<()> {
        if self.name.trim().is_empty() || self.name.len() > 512 {
            return Err(DomainError::Invalid("asset name is out of bounds".into()));
        }
        if self.media_type.trim().is_empty()
            || self.media_type.len() > 255
            || self.media_type.chars().any(char::is_whitespace)
        {
            return Err(DomainError::Invalid(
                "asset media type is out of bounds".into(),
            ));
        }
        if let Some(digest) = &self.content_sha256
            && (digest.len() != 64
                || !digest
                    .bytes()
                    .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)))
        {
            return Err(DomainError::Invalid("asset digest is invalid".into()));
        }
        if self
            .source_revision
            .as_ref()
            .is_some_and(|value| value.len() > 512 || value.chars().any(char::is_control))
        {
            return Err(DomainError::Invalid(
                "asset source revision is out of bounds".into(),
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Branch {
    pub id: Uuid,
    pub name: String,
    #[serde(default)]
    pub parent_branch: Option<Uuid>,
    pub base_revision: u64,
    #[serde(default)]
    pub head_revision: u64,
    #[serde(default)]
    pub protected: bool,
    pub created_at: UtcTimestamp,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub creative_origin: Option<CreativeBranchOrigin>,
}

/// Original authoring inputs of a newly materialized creative branch.
/// The branch parent and base revision identify the primary source.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum CreativeBranchOrigin {
    SelectedProposal {
        proposal_set_id: Uuid,
        proposal_id: Uuid,
    },
    Combined {
        donor_branch_id: Uuid,
        donor_head_revision: u64,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DeliverableProfile {
    pub id: Uuid,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub language: String,
    pub captions: bool,
    #[serde(default)]
    pub caption_format: CaptionFormat,
    #[serde(default)]
    pub video_codec: VideoCodec,
    #[serde(default)]
    pub audio_codec: AudioCodec,
    #[serde(default = "default_audio_sample_rate_hz")]
    pub audio_sample_rate_hz: u32,
    #[serde(default)]
    pub brand_profile: Option<String>,
    #[serde(default)]
    pub cut_label: Option<String>,
    #[serde(default)]
    pub parent_profile_id: Option<Uuid>,
    #[serde(default)]
    pub source_revision: Option<u64>,
    #[serde(default)]
    pub framing_strategy: FramingStrategy,
    #[serde(default)]
    pub crop_approved: bool,
    #[serde(default)]
    pub timing_locked: bool,
    #[serde(default)]
    pub voice_track_id: Option<Uuid>,
    #[serde(default)]
    pub text_overrides: BTreeMap<Uuid, String>,
    /// A present entry owns the inline formatting of the exact local copy.
    /// An empty entry explicitly uses the object's base text style.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub text_run_overrides: BTreeMap<Uuid, Vec<CanvasTextRun>>,
    #[serde(default)]
    pub included_scene_ids: Vec<Uuid>,
    #[serde(default)]
    pub protected_scene_ids: Vec<Uuid>,
    #[serde(default)]
    pub burn_in_captions: bool,
    #[serde(default = "default_frame_rate")]
    pub frame_rate: RationalTime,
    #[serde(default)]
    pub color_space: OutputColorSpace,
    #[serde(default)]
    pub container: OutputContainer,
    #[serde(default)]
    pub adaptation_notes: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Project {
    pub schema_version: u32,
    pub id: Uuid,
    pub generation: Uuid,
    pub revision: u64,
    pub title: String,
    pub state: ProjectState,
    pub active_branch: Uuid,
    pub branches: Vec<Branch>,
    #[serde(default)]
    pub branch_workspaces: Vec<BranchWorkspace>,
    #[serde(default)]
    pub reviews: Vec<CreativeReview>,
    #[serde(default)]
    pub merges: Vec<MergeRecord>,
    pub scenes: Vec<Scene>,
    pub markers: Vec<Marker>,
    pub assets: Vec<Asset>,
    pub locks: Vec<ProjectLock>,
    pub deliverables: Vec<DeliverableProfile>,
    #[serde(default)]
    pub brief: Brief,
    #[serde(default)]
    pub narrative: Narrative,
    #[serde(default)]
    pub audio: AudioState,
    #[serde(default)]
    pub visual_language: VisualLanguage,
    #[serde(default)]
    pub proposal_sets: Vec<ProposalSet>,
    #[serde(default)]
    pub model_invocations: Vec<ModelInvocationReceipt>,
    #[serde(default)]
    pub extensions: Vec<ExtensionProfile>,
    #[serde(default)]
    pub handoffs: Vec<HandoffBinding>,
    #[serde(default)]
    pub production_design: ProductionDesign,
    /// Project-wide append-only declarations. Never restored from creative branches.
    #[serde(default, skip_serializing_if = "PaidGenerationLedger::is_empty")]
    pub paid_generation: PaidGenerationLedger,
    pub updated_at: UtcTimestamp,
}

impl Project {
    pub fn new(title: impl Into<String>) -> Result<Self> {
        let title = title.into();
        if title.trim().is_empty() || title.len() > 200 {
            return Err(DomainError::Invalid(
                "project title is out of bounds".into(),
            ));
        }
        let branch_id = Uuid::now_v7();
        let now = UtcTimestamp::now();
        let project = Self {
            schema_version: PROJECT_SCHEMA_VERSION,
            id: Uuid::now_v7(),
            generation: Uuid::now_v7(),
            revision: 0,
            title,
            state: ProjectState::Current,
            active_branch: branch_id,
            branches: vec![Branch {
                id: branch_id,
                name: "main".into(),
                parent_branch: None,
                base_revision: 0,
                head_revision: 0,
                protected: false,
                created_at: now,
                creative_origin: None,
            }],
            branch_workspaces: vec![],
            reviews: vec![],
            merges: vec![],
            scenes: vec![],
            markers: vec![],
            assets: vec![],
            locks: vec![],
            deliverables: vec![
                DeliverableProfile {
                    id: Uuid::now_v7(),
                    name: "Master 16:9".into(),
                    width: 1920,
                    height: 1080,
                    language: "en".into(),
                    captions: true,
                    caption_format: CaptionFormat::WebVtt,
                    video_codec: VideoCodec::H264,
                    audio_codec: AudioCodec::Aac,
                    audio_sample_rate_hz: default_audio_sample_rate_hz(),
                    brand_profile: None,
                    cut_label: None,
                    parent_profile_id: None,
                    source_revision: None,
                    framing_strategy: FramingStrategy::Replan,
                    crop_approved: false,
                    timing_locked: false,
                    voice_track_id: None,
                    text_overrides: BTreeMap::new(),
                    text_run_overrides: BTreeMap::new(),
                    included_scene_ids: vec![],
                    protected_scene_ids: vec![],
                    burn_in_captions: false,
                    frame_rate: default_frame_rate(),
                    color_space: OutputColorSpace::Rec709,
                    container: OutputContainer::Mp4,
                    adaptation_notes: vec![],
                },
                DeliverableProfile {
                    id: Uuid::now_v7(),
                    name: "Vertical 9:16".into(),
                    width: 1080,
                    height: 1920,
                    language: "en".into(),
                    captions: true,
                    caption_format: CaptionFormat::WebVtt,
                    video_codec: VideoCodec::H264,
                    audio_codec: AudioCodec::Aac,
                    audio_sample_rate_hz: default_audio_sample_rate_hz(),
                    brand_profile: None,
                    cut_label: None,
                    parent_profile_id: None,
                    source_revision: None,
                    framing_strategy: FramingStrategy::Replan,
                    crop_approved: false,
                    timing_locked: false,
                    voice_track_id: None,
                    text_overrides: BTreeMap::new(),
                    text_run_overrides: BTreeMap::new(),
                    included_scene_ids: vec![],
                    protected_scene_ids: vec![],
                    burn_in_captions: false,
                    frame_rate: default_frame_rate(),
                    color_space: OutputColorSpace::Rec709,
                    container: OutputContainer::Mp4,
                    adaptation_notes: vec![],
                },
                DeliverableProfile {
                    id: Uuid::now_v7(),
                    name: "Square 1:1".into(),
                    width: 1080,
                    height: 1080,
                    language: "en".into(),
                    captions: true,
                    caption_format: CaptionFormat::WebVtt,
                    video_codec: VideoCodec::H264,
                    audio_codec: AudioCodec::Aac,
                    audio_sample_rate_hz: default_audio_sample_rate_hz(),
                    brand_profile: None,
                    cut_label: None,
                    parent_profile_id: None,
                    source_revision: None,
                    framing_strategy: FramingStrategy::Replan,
                    crop_approved: false,
                    timing_locked: false,
                    voice_track_id: None,
                    text_overrides: BTreeMap::new(),
                    text_run_overrides: BTreeMap::new(),
                    included_scene_ids: vec![],
                    protected_scene_ids: vec![],
                    burn_in_captions: false,
                    frame_rate: default_frame_rate(),
                    color_space: OutputColorSpace::Rec709,
                    container: OutputContainer::Mp4,
                    adaptation_notes: vec![],
                },
            ],
            brief: Brief::default(),
            narrative: Narrative::default(),
            audio: AudioState::default(),
            visual_language: VisualLanguage::default(),
            proposal_sets: vec![],
            model_invocations: vec![],
            extensions: vec![],
            handoffs: vec![],
            production_design: ProductionDesign::default(),
            paid_generation: PaidGenerationLedger::default(),
            updated_at: now,
        };
        project.validate()?;
        Ok(project)
    }

    pub fn resource_key(&self) -> String {
        format!("project:{}", self.id)
    }

    pub fn stamp(&self) -> RevisionStamp {
        RevisionStamp {
            resource: self.resource_key(),
            generation: self.generation,
            revision: self.revision,
        }
    }

    pub fn validate(&self) -> Result<()> {
        if ![LEGACY_PROJECT_SCHEMA_VERSION, PROJECT_SCHEMA_VERSION].contains(&self.schema_version) {
            return Err(DomainError::Invalid("unsupported project schema".into()));
        }
        if self.schema_version == LEGACY_PROJECT_SCHEMA_VERSION {
            let empty = ProductionDesign::default();
            if self.narrative.editing.is_some()
                || self.branch_workspaces.iter().any(|workspace| {
                    workspace.base_state.narrative.editing.is_some()
                        || workspace.current_state.narrative.editing.is_some()
                })
                || !self.paid_generation.is_empty()
                || self.production_design != empty
                || self.branch_workspaces.iter().any(|workspace| {
                    workspace.base_state.production_design != empty
                        || workspace.current_state.production_design != empty
                })
            {
                return Err(DomainError::Invalid("creative production state requires project schema 2; legacy writers must not silently discard it".into()));
            }
        }
        if self.title.trim().is_empty() || self.title.len() > 200 {
            return Err(DomainError::Invalid(
                "project title is out of bounds".into(),
            ));
        }
        let branch_ids: HashSet<_> = self.branches.iter().map(|b| b.id).collect();
        if branch_ids.len() != self.branches.len() || !branch_ids.contains(&self.active_branch) {
            return Err(DomainError::Invalid("invalid branch set".into()));
        }
        self.validate_scene_boundary_budget()?;
        self.validate_history()?;
        self.production_design
            .validate(&self.scenes, &self.assets, &self.brief, &self.audio)?;
        self.production_design.validate_delivery_recipes(
            &self.scenes,
            &self.assets,
            &self.deliverables,
        )?;
        self.production_design
            .validate_semantic_graphs(&self.scenes, &self.deliverables)?;
        validate_semantic_graph_lock_resources(&self.locks)?;
        if self
            .production_design
            .narration_take_lock
            .as_ref()
            .is_some_and(|lock| lock.source_project_revision > self.revision)
        {
            return Err(DomainError::Invalid(
                "Recorded narration source references a future project revision".into(),
            ));
        }
        self.production_design.validate_capture_sources(self)?;
        self.production_design
            .validate_camera_reframes(&self.scenes, &self.deliverables)?;
        self.production_design
            .validate_creative_evaluators(self.revision)?;
        self.production_design.validate_identity_origins(self)?;
        self.production_design.validate_distillations(self)?;
        self.validate_stage_capture_cards()?;
        self.validate_capture_boards()?;
        self.paid_generation.validate(self)?;
        let mut scene_ids = HashSet::new();
        let mut resource_beat_ids = HashSet::new();
        for scene in &self.scenes {
            scene.validate()?;
            if !scene_ids.insert(scene.id) {
                return Err(DomainError::Invalid("duplicate scene id".into()));
            }
            for beat in &scene.beats {
                if !resource_beat_ids.insert(beat.id) {
                    return Err(DomainError::Invalid(
                        "duplicate beat id across project resources".into(),
                    ));
                }
            }
        }
        let mut marker_ids = HashSet::new();
        for marker in &self.markers {
            if !marker_ids.insert(marker.id) || !non_negative(marker.at) || marker.label.len() > 160
            {
                return Err(DomainError::Invalid("invalid marker".into()));
            }
        }
        let mut asset_ids = HashSet::new();
        for asset in &self.assets {
            asset.validate()?;
            if !asset_ids.insert(asset.id) {
                return Err(DomainError::Invalid("duplicate asset id".into()));
            }
        }
        let mut lock_ids = BTreeSet::new();
        for lock in &self.locks {
            if !lock_ids.insert(lock.id) || lock.resource.is_empty() || lock.note.len() > 500 {
                return Err(DomainError::Invalid("invalid lock".into()));
            }
        }
        validate_deliverables(&self.deliverables)?;
        validate_deliverable_context(self)?;
        self.brief.validate()?;
        self.narrative.validate()?;
        validate_narrative_realizations(&self.narrative, &self.scenes)?;
        for beat in &self.narrative.beats {
            if !resource_beat_ids.insert(beat.id) {
                return Err(DomainError::Invalid(
                    "duplicate beat id across project resources".into(),
                ));
            }
        }
        let claim_ids: HashSet<_> = self.brief.claims.iter().map(|claim| claim.id).collect();
        if self
            .narrative
            .beats
            .iter()
            .flat_map(|beat| beat.claim_ids.iter())
            .any(|claim_id| !claim_ids.contains(claim_id))
        {
            return Err(DomainError::Invalid(
                "narrative beat references an unknown claim".into(),
            ));
        }
        self.audio.validate()?;
        self.validated_sfx_schedule()?;
        for track in &self.audio.voice_tracks {
            let asset = self
                .assets
                .iter()
                .find(|asset| asset.id == track.asset_id)
                .ok_or_else(|| {
                    DomainError::Invalid("voice track references an unknown asset".into())
                })?;
            if !asset.media_type.starts_with("audio/")
                || asset.content_sha256.as_deref() != Some(track.source_sha256.as_str())
            {
                return Err(DomainError::Invalid(
                    "voice track does not match its exact audio asset".into(),
                ));
            }
        }
        self.visual_language.validate()?;
        if self.proposal_sets.len() > 512 || self.model_invocations.len() > 10_000 {
            return Err(DomainError::Invalid(
                "creative project collection is too large".into(),
            ));
        }
        let mut proposal_set_ids = BTreeSet::new();
        for set in &self.proposal_sets {
            if !proposal_set_ids.insert(set.id) {
                return Err(DomainError::Invalid("duplicate proposal set id".into()));
            }
            // A retained order keeps the roster of its source revision.
            self.validate_proposal_set_targets(set, false)?;
        }
        let mut model_receipt_ids = BTreeSet::new();
        for receipt in &self.model_invocations {
            if !model_receipt_ids.insert(receipt.id) || receipt.base_revision > self.revision {
                return Err(DomainError::Invalid(
                    "invalid model invocation history".into(),
                ));
            }
            receipt.validate()?;
        }
        if self.extensions.len() > 128 {
            return Err(DomainError::Invalid("too many project extensions".into()));
        }
        let mut extension_ids = BTreeSet::new();
        let mut extension_kinds = BTreeSet::new();
        for extension in &self.extensions {
            extension.validate()?;
            if !extension_ids.insert(extension.id) {
                return Err(DomainError::Invalid("duplicate extension id".into()));
            }
            let kind = serde_json::to_string(&extension.kind)
                .map_err(|_| DomainError::Invalid("extension kind is invalid".into()))?;
            if extension.enabled && !extension_kinds.insert(kind) {
                return Err(DomainError::Invalid(
                    "only one enabled extension is allowed per extension kind".into(),
                ));
            }
        }
        if self.handoffs.len() > 1_024 {
            return Err(DomainError::Invalid("too many handoff bindings".into()));
        }
        let mut handoff_ids = BTreeSet::new();
        for binding in &self.handoffs {
            binding.validate()?;
            if !handoff_ids.insert(binding.id) {
                return Err(DomainError::Invalid("duplicate handoff binding id".into()));
            }
            if !self.resource_ref_exists(&binding.local_resource) {
                return Err(DomainError::Invalid(
                    "handoff references an unknown local resource".into(),
                ));
            }
        }
        Ok(())
    }

    fn resource_ref_exists(&self, resource: &str) -> bool {
        if resource == self.resource_key() {
            return true;
        }
        let parsed = |prefix: &str| {
            resource
                .strip_prefix(prefix)
                .and_then(|value| Uuid::parse_str(value).ok())
        };
        if let Some(id) = parsed("scene:") {
            return self.scenes.iter().any(|scene| scene.id == id);
        }
        if let Some(id) = parsed("asset:") {
            return self.assets.iter().any(|asset| asset.id == id);
        }
        if let Some(id) = parsed("marker:") {
            return self.markers.iter().any(|marker| marker.id == id);
        }
        if let Some(id) = parsed("claim:") {
            return self.brief.claims.iter().any(|claim| claim.id == id);
        }
        if let Some(id) = parsed("beat:").or_else(|| parsed("narrative-beat:")) {
            return self.narrative.beats.iter().any(|beat| beat.id == id)
                || self
                    .scenes
                    .iter()
                    .any(|scene| scene.beats.iter().any(|beat| beat.id == id));
        }
        if let Some(id) = parsed("node:").or_else(|| parsed("canvas-node:")) {
            return self
                .scenes
                .iter()
                .any(|scene| scene.nodes.iter().any(|node| node.id == id));
        }
        if let Some(id) = parsed("voice-track:") {
            return self.audio.voice_tracks.iter().any(|track| track.id == id);
        }
        if let Some(id) = parsed("transcript:").or_else(|| parsed("transcript-segment:")) {
            return self.audio.transcript.iter().any(|segment| segment.id == id);
        }
        if let Some(id) = parsed("audio-cue:") {
            return self.audio.cues.iter().any(|cue| cue.id == id);
        }
        if let Some(id) = parsed("deliverable:") {
            return self.deliverables.iter().any(|profile| profile.id == id);
        }
        if let Some(id) = parsed("branch:") {
            return self.branches.iter().any(|branch| branch.id == id);
        }
        if let Some(id) = parsed("review:") {
            return self.reviews.iter().any(|review| review.id == id);
        }
        if let Some(id) = parsed("proposal-set:") {
            return self.proposal_sets.iter().any(|set| set.id == id);
        }
        if let Some(id) = parsed("lock:") {
            return self.locks.iter().any(|lock| lock.id == id);
        }
        semantic_graph_resource_exists(&self.production_design.semantic_graphs, resource)
    }

    fn proposal_scope_allows_scene(&self, scope: &ProposalScope, scene_id: Uuid) -> bool {
        match scope {
            ProposalScope::Project => true,
            ProposalScope::Scene { scene_id: scoped } => *scoped == scene_id,
            ProposalScope::Selection { resource_refs } => {
                let reference = format!("scene:{scene_id}");
                resource_refs.iter().any(|resource| resource == &reference)
            }
        }
    }

    fn proposal_scope_allows_beat(
        &self,
        scope: &ProposalScope,
        beat_id: Uuid,
        owner_scene: Option<Uuid>,
    ) -> bool {
        match scope {
            ProposalScope::Project => true,
            ProposalScope::Scene { scene_id } => owner_scene == Some(*scene_id),
            ProposalScope::Selection { resource_refs } => {
                let short = format!("beat:{beat_id}");
                let narrative = format!("narrative-beat:{beat_id}");
                resource_refs
                    .iter()
                    .any(|resource| resource == &short || resource == &narrative)
            }
        }
    }

    fn validate_proposal_set_targets(
        &self,
        proposal_set: &ProposalSet,
        require_current_scene_order: bool,
    ) -> Result<()> {
        proposal_set.validate()?;
        if !require_current_scene_order && proposal_set.canvas_layout().is_some() {
            // The saved layout still names its original scene, beat and objects.
            return Ok(());
        }
        match &proposal_set.scope {
            ProposalScope::Project => {}
            ProposalScope::Scene { scene_id } => {
                if !self.scenes.iter().any(|scene| scene.id == *scene_id) {
                    return Err(DomainError::Invalid(
                        "proposal scope references an unknown scene".into(),
                    ));
                }
            }
            ProposalScope::Selection { resource_refs } => {
                if resource_refs
                    .iter()
                    .any(|resource| !self.resource_ref_exists(resource))
                {
                    return Err(DomainError::Invalid(
                        "proposal scope references an unknown resource".into(),
                    ));
                }
            }
        }

        let project_scene_ids: HashSet<_> = self.scenes.iter().map(|scene| scene.id).collect();
        for proposal in &proposal_set.proposals {
            for edit in &proposal.edits {
                match edit {
                    CreativeEdit::SceneObjective { scene_id, .. } => {
                        if !project_scene_ids.contains(scene_id)
                            || !self.proposal_scope_allows_scene(&proposal_set.scope, *scene_id)
                        {
                            return Err(DomainError::Invalid(
                                "proposal scene edit escapes its validated scope".into(),
                            ));
                        }
                    }
                    CreativeEdit::RendererChoice { scene_id, renderer } => {
                        if !project_scene_ids.contains(scene_id)
                            || !self.proposal_scope_allows_scene(&proposal_set.scope, *scene_id)
                        {
                            return Err(DomainError::Invalid(
                                "proposal renderer edit escapes its validated scope".into(),
                            ));
                        }
                        if !matches!(
                            renderer.as_str(),
                            "motion-canvas"
                                | "mlt"
                                | "blender"
                                | "manim-community"
                                | "remotion"
                                | "manim-gl"
                        ) {
                            return Err(DomainError::Invalid(
                                "proposal renderer choice is unsupported".into(),
                            ));
                        }
                    }
                    CreativeEdit::SceneOrder { scene_ids } => {
                        let candidate: HashSet<_> = scene_ids.iter().copied().collect();
                        if !matches!(&proposal_set.scope, ProposalScope::Project)
                            || candidate.len() != scene_ids.len()
                            || (require_current_scene_order && candidate != project_scene_ids)
                        {
                            return Err(DomainError::Invalid(
                                "proposal scene order must be a complete project permutation"
                                    .into(),
                            ));
                        }
                    }
                    CreativeEdit::CanvasLayout { .. } => {
                        if require_current_scene_order {
                            // Only a validated visual layout round may contain this edit.
                            self.admit_canvas_layouts(proposal_set)?;
                            return Ok(());
                        }
                    }
                    CreativeEdit::BeatRewrite { beat_id, .. } => {
                        let owner_scene = self
                            .scenes
                            .iter()
                            .find(|scene| scene.beats.iter().any(|beat| beat.id == *beat_id))
                            .map(|scene| scene.id);
                        let exists = owner_scene.is_some()
                            || self.narrative.beats.iter().any(|beat| beat.id == *beat_id);
                        if !exists
                            || !self.proposal_scope_allows_beat(
                                &proposal_set.scope,
                                *beat_id,
                                owner_scene,
                            )
                        {
                            return Err(DomainError::Invalid(
                                "proposal beat edit escapes its validated scope".into(),
                            ));
                        }
                    }
                }
            }
        }
        Ok(())
    }

    fn select_saved_proposal(&mut self, set_id: Uuid, proposal_id: Uuid) -> Result<()> {
        let set_index = self
            .proposal_sets
            .iter()
            .position(|set| set.id == set_id)
            .ok_or_else(|| DomainError::NotFound(format!("proposal-set:{set_id}")))?;
        let set = &self.proposal_sets[set_index];
        if set.base_revision.checked_add(1) != Some(self.revision) {
            return Err(DomainError::Invalid(
                "proposal set is stale for the current project revision".into(),
            ));
        }
        if !set
            .proposals
            .iter()
            .any(|proposal| proposal.id == proposal_id)
        {
            return Err(DomainError::NotFound(format!("proposal:{proposal_id}")));
        }
        self.validate_proposal_set_targets(set, true)?;
        self.proposal_sets[set_index].selected = Some(proposal_id);
        Ok(())
    }

    fn validate_model_invocation_targets(&self, receipt: &ModelInvocationReceipt) -> Result<()> {
        receipt.validate()?;
        if receipt.base_revision != self.revision {
            return Err(DomainError::Invalid(
                "model invocation base must match the current project revision".into(),
            ));
        }
        if receipt
            .resource_refs
            .iter()
            .any(|resource| !self.resource_ref_exists(resource))
        {
            return Err(DomainError::Invalid(
                "model invocation references an unknown resource".into(),
            ));
        }
        Ok(())
    }

    fn ensure_unlocked(&self, resource: &str, kinds: &[LockKind]) -> Result<()> {
        if let Some(lock) = self
            .locks
            .iter()
            .find(|lock| lock.resource == resource && kinds.iter().any(|kind| kind == &lock.kind))
        {
            return Err(DomainError::Locked(format!(
                "{} ({:?})",
                resource, lock.kind
            )));
        }
        Ok(())
    }

    fn apply_canvas_motion(
        &mut self,
        scene_id: Uuid,
        node_id: Uuid,
        keyframes: &[CanvasKeyframe],
        transform: Option<&CanvasTransform>,
    ) -> Result<()> {
        let resource = format!("scene:{scene_id}");
        self.ensure_unlocked(&resource, &[LockKind::Position, LockKind::Timing])?;
        if keyframes.len() > 128 {
            return Err(DomainError::Invalid(
                "motion edit permits at most 128 keyframes".into(),
            ));
        }
        let mut slots = std::collections::BTreeSet::new();
        for key in keyframes {
            key.validate()?;
            if !slots.insert((key.at, key.property)) {
                return Err(DomainError::Invalid(
                    "motion edit has duplicate time/property slots".into(),
                ));
            }
        }
        let scene = self
            .scenes
            .iter_mut()
            .find(|scene| scene.id == scene_id)
            .ok_or(DomainError::NotFound(resource))?;
        if keyframes.iter().any(|key| key.at >= scene.duration) {
            return Err(DomainError::Invalid(
                "motion edit must stay inside the half-open scene".into(),
            ));
        }
        let node = scene
            .nodes
            .iter_mut()
            .find(|node| node.id == node_id)
            .ok_or_else(|| DomainError::NotFound(format!("node:{node_id}")))?;
        if keyframes
            .iter()
            .any(|key| node.property_locks.contains(&key.property.node_property()))
        {
            return Err(DomainError::Locked(format!(
                "node:{node_id} motion property"
            )));
        }
        // Replacement also removes channels, so their locks apply even
        // when the incoming pose deliberately omits those properties.
        if node
            .keyframes
            .iter()
            .any(|key| node.property_locks.contains(&key.property.node_property()))
        {
            return Err(DomainError::Locked(format!(
                "node:{node_id} motion property"
            )));
        }
        // Validate the whole replacement before its first write. A
        // retime cannot leave obsolete endpoint keys behind; journal,
        // CAS and undo still see one ordinary creative Change.
        if let Some(transform) = transform {
            node.apply_transform(transform)?;
        }
        node.keyframes = keyframes.to_vec();
        node.keyframes.sort_by(|left, right| {
            left.at
                .cmp(&right.at)
                .then(left.property.cmp(&right.property))
        });
        Ok(())
    }

    pub fn apply_change(&mut self, change: &Change) -> Result<()> {
        // Graph locks use one canonical spelling. Reject invalid aliases before
        // the unchanged generic SetLock path can mutate even an empty Project.
        if let Change::SetLock { resource, .. } = change {
            validate_semantic_graph_resource_spelling(resource)?;
        }
        // Reparenting, Graph and boundary edits preserve their scene/profile dependencies
        // preserve the entire document on rejection outside Store as well.
        // Keep the existing Narrative and timing guards inside this boundary.
        if matches!(
            change,
            Change::UpsertSemanticGraph { .. }
                | Change::EditSceneBeatTimeline { .. }
                | Change::RemoveSemanticGraph { .. }
                | Change::ReparentCanvasNode { .. }
                | Change::UpsertSceneBoundary { .. }
                | Change::RemoveSceneBoundary { .. }
                | Change::InstantiateComponentDistillation { .. }
        ) || self.has_scene_boundary_state()
            || !self.production_design.semantic_graphs.is_empty()
            || self.branch_workspaces.iter().any(|workspace| {
                !workspace
                    .base_state
                    .production_design
                    .semantic_graphs
                    .is_empty()
                    || !workspace
                        .current_state
                        .production_design
                        .semantic_graphs
                        .is_empty()
            })
        {
            let mut candidate = self.clone();
            candidate.apply_change_with_existing_graph_guards(change)?;
            *self = candidate;
            return Ok(());
        }
        self.apply_change_with_existing_graph_guards(change)
    }

    fn apply_change_with_existing_graph_guards(&mut self, change: &Change) -> Result<()> {
        // Preserve the existing domain guards inside the original implementation.
        // This outer transaction also protects editorial metadata through branch
        // checkout/merge and existing SceneBeat changes.
        if self.narrative.editing.is_some()
            || self
                .narrative
                .concept_continuity
                .as_ref()
                .is_some_and(|state| !state.appearances.is_empty())
            || !self.narrative.protected_sections.is_empty()
            || matches!(change, Change::EditNarrative { .. })
        {
            let mut candidate = self.clone();
            candidate.apply_change_with_domain_guards(change)?;
            preserve_approved_editorial_script(self, &candidate, change)?;
            preserve_protected_editorial_beats(self, &candidate, change)?;
            preserve_narrative_minimum_holds(self, &candidate)?;
            candidate.validate()?;
            *self = candidate;
            return Ok(());
        }
        self.apply_change_with_domain_guards(change)
    }

    fn apply_change_with_domain_guards(&mut self, change: &Change) -> Result<()> {
        if matches!(
            change,
            Change::MoveScene { .. } | Change::SetSceneDuration { .. }
        ) {
            return self.apply_general_scene_timing(change);
        }
        if matches!(
            change,
            Change::SetDeliveryRecipe { .. }
                | Change::UpsertDeliverable { .. }
                | Change::PropagateDeliverySetting { .. }
                | Change::RemoveAsset { .. }
                | Change::ImportNativeCapsuleSource { .. }
                | Change::RelinkNativeCapsuleSource { .. }
                | Change::RemoveDeliverable { .. }
                | Change::ApplyVoiceAlignment { .. }
                | Change::ImportMeasuredVoice { .. }
                | Change::AddVoiceTrack { .. }
                | Change::SetActiveVoiceTrack { .. }
                | Change::AddTranscriptSegment { .. }
                | Change::UpsertTranscriptSegment { .. }
                | Change::RemoveTranscriptSegment { .. }
                | Change::AddAudioCue { .. }
                | Change::UpsertAudioCue { .. }
                | Change::RemoveAudioCue { .. }
                | Change::SetMixIntent { .. }
                | Change::UpsertSemanticSfx { .. }
                | Change::RemoveSemanticSfx { .. }
        ) || !self.audio.sfx_cues.is_empty()
            || self
                .production_design
                .delivery_recipes
                .values()
                .any(|recipe| {
                    recipe
                        .original_mix
                        .as_ref()
                        .is_some_and(OriginalMixRecipe::has_fades)
                })
        {
            // A dependency edit may invalidate an existing source tail or fade.
            // Keep the entire document intact on failure, outside Store as well.
            let mut candidate = self.clone();
            candidate.apply_change_in_place(change)?;
            if let Change::UpsertDeliverable { profile } = change {
                delivery::validate_localized_voice_authority(&candidate, profile)?;
                delivery::validate_authored_narrative_cut(
                    &candidate.narrative,
                    &candidate.scenes,
                    profile,
                )?;
                delivery::validate_delivery_text_sources(&candidate, profile)?;
            }
            *self = candidate;
            return Ok(());
        }
        self.apply_change_in_place(change)
    }

    fn apply_change_in_place(&mut self, change: &Change) -> Result<()> {
        // Read schema 1 without changing its authority or revision. The first
        // successful write upgrades its format inside the same transaction.
        if self.schema_version == LEGACY_PROJECT_SCHEMA_VERSION {
            self.validate()?;
            let mut candidate = self.clone();
            candidate.schema_version = PROJECT_SCHEMA_VERSION;
            candidate.apply_change(change)?;
            *self = candidate;
            return Ok(());
        }
        if self.schema_version != PROJECT_SCHEMA_VERSION {
            return Err(DomainError::Invalid("unsupported project schema".into()));
        }
        // A complete branch checkout/merge could restore unprotected audio.
        // No owner or agent may bypass recorded voice source by switching an
        // older branch without first explicitly releasing the original take.
        if self.production_design.narration_take_lock.is_some()
            && matches!(
                change,
                Change::CheckoutBranch { .. }
                    | Change::MergeBranch { .. }
                    | Change::ApplyVoiceAlignment { .. }
                    | Change::ImportMeasuredVoice { .. }
                    | Change::AddVoiceTrack { .. }
                    | Change::SetActiveVoiceTrack { .. }
                    | Change::AddTranscriptSegment { .. }
                    | Change::UpsertTranscriptSegment { .. }
                    | Change::RemoveTranscriptSegment { .. }
                    | Change::AddAudioCue { .. }
                    | Change::UpsertAudioCue { .. }
                    | Change::RemoveAudioCue { .. }
            )
        {
            return Err(DomainError::Locked(
                "Recorded narration source: release the exact original take before modifying voice, words, cues or checking out branches".into()
            ));
        }
        match change {
            Change::CombineCreativeBranches { input } => self.combine_creative_branches(input)?,
            Change::MaterializeCanvasLayout {
                proposal_set_id,
                proposal_id,
                candidate_branch_id,
                candidate_name,
            } => self.materialize_canvas_layout(
                *proposal_set_id,
                *proposal_id,
                *candidate_branch_id,
                candidate_name,
            )?,
            Change::MaterializeStoryOrder {
                proposal_set_id,
                proposal_id,
                candidate_branch_id,
                candidate_name,
            } => self.materialize_story_order(
                *proposal_set_id,
                *proposal_id,
                *candidate_branch_id,
                candidate_name,
            )?,
            Change::UpsertSceneBoundary { boundary } => self.upsert_scene_boundary(boundary)?,
            Change::RemoveSceneBoundary { boundary_id } => {
                self.remove_scene_boundary(*boundary_id)?;
            }
            Change::UpsertSemanticGraph { graph } => self.upsert_semantic_graph(graph)?,
            Change::RemoveSemanticGraph {
                graph_id,
                scene_id,
                source_snapshot,
            } => {
                self.remove_semantic_graph(*graph_id, *scene_id, source_snapshot)?;
            }
            Change::RecordNarrationTake {
                expected_source_sha256,
                expected_project_revision,
                reviewer,
                reason,
            } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content, LockKind::Timing])?;
                if self.production_design.narration_take_lock.is_some()
                    || *expected_project_revision != self.revision
                {
                    return Err(DomainError::Invalid(
                        "Narration source is already recorded or its project revision changed"
                            .into(),
                    ));
                }
                let lock = NarrationTakeLock::record(
                    &self.audio,
                    &self.assets,
                    self.revision,
                    expected_source_sha256,
                    reviewer,
                    reason,
                )?;
                self.production_design.narration_take_lock = Some(lock);
            }
            Change::ReleaseNarrationTake {
                expected_source_sha256,
                reviewer,
                reason,
            } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                if !valid_narration_sha(expected_source_sha256)
                    || reviewer.trim().is_empty()
                    || reviewer.len() > 200
                    || reviewer.chars().any(char::is_control)
                    || reason.trim().is_empty()
                    || reason.len() > 2000
                    || reason.chars().any(|ch| ch.is_control() && ch != '\n')
                {
                    return Err(DomainError::Invalid(
                        "Source release requires exact SHA-256, reviewer and recorded reason"
                            .into(),
                    ));
                }
                let saved = self
                    .production_design
                    .narration_take_lock
                    .as_ref()
                    .ok_or_else(|| DomainError::NotFound("no recorded narration source".into()))?;
                if saved.source_content_sha256 != *expected_source_sha256 {
                    return Err(DomainError::Invalid(
                        "Cannot release a different narration source digest".into(),
                    ));
                }
                self.production_design.narration_take_lock = None;
            }
            Change::UndoCreativePatch { patch_id } => self.undo_creative_patch(*patch_id)?,
            Change::ApplyBrandCampaign { rollout } => self.apply_brand_campaign(rollout)?,
            Change::UpsertProductHero {
                instance_id,
                scene_id,
                config,
            } => self.upsert_product_hero(*instance_id, *scene_id, config, None)?,
            Change::UpsertVersionedProductHero {
                instance_id,
                scene_id,
                component_version,
                config,
            } => {
                self.upsert_product_hero(*instance_id, *scene_id, config, Some(*component_version))?
            }
            Change::UpsertProductStage {
                instance_id,
                scene_id,
                config,
            } => self.upsert_product_stage(*instance_id, *scene_id, config)?,
            Change::DetachProductStage { instance_id } => {
                self.detach_product_stage(*instance_id)?
            }
            Change::BindStageCapture {
                stage_id,
                capture_id,
            } => self.bind_stage_capture(*stage_id, *capture_id)?,
            Change::DetachStageCapture { stage_id } => self.detach_stage_capture(*stage_id)?,
            Change::UpsertCaptureBoard { board } => self.upsert_capture_board(board)?,
            Change::RemoveCaptureBoard { scene_id, board_id } => {
                self.remove_capture_board(*scene_id, *board_id)?
            }
            Change::UpsertProceduralField {
                instance_id,
                scene_id,
                config,
            } => {
                self.upsert_procedural_field(*instance_id, *scene_id, config)?;
            }
            Change::DetachProceduralField { instance_id } => {
                self.detach_procedural_field(*instance_id)?;
            }
            Change::UpsertCameraReframe { reframe } => self.upsert_camera_reframe(reframe)?,
            Change::DetachCameraReframe { id } => self.detach_camera_reframe(*id)?,
            Change::ProposeComponentDistillation { input } => {
                self.propose_component_distillation(input)?;
            }
            Change::ReviewComponentDistillation { id, review } => {
                self.review_component_distillation(*id, review)?;
            }
            Change::InstantiateComponentDistillation { instance } => {
                self.instantiate_component_distillation(instance)?;
            }
            Change::SetProductionPlan { plan } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                if let Some(plan) = plan {
                    plan.validate(&self.scenes, &self.assets, &self.brief, &self.audio)?;
                }
                self.production_design.plan = plan.clone();
            }
            Change::SetDeliveryRecipe {
                deliverable_profile_id,
                recipe,
            } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                self.ensure_delivery_profile_unlocked(*deliverable_profile_id)?;
                if !self
                    .deliverables
                    .iter()
                    .any(|profile| profile.id == *deliverable_profile_id)
                {
                    return Err(DomainError::NotFound(format!(
                        "deliverable:{deliverable_profile_id}"
                    )));
                }
                if let Some(recipe) = recipe {
                    recipe.validate(&self.scenes, &self.assets)?;
                    let previous = self
                        .production_design
                        .delivery_recipes
                        .get(deliverable_profile_id);
                    let binding = recipe.voice_cut_binding();
                    if let Some(binding) = binding.filter(|binding| {
                        Some(*binding) != previous.and_then(DeliveryRecipe::voice_cut_binding)
                            || previous.is_some_and(|old| {
                                old.original_mix.is_some() != recipe.original_mix.is_some()
                            })
                    }) {
                        let profile = self
                            .deliverables
                            .iter()
                            .find(|profile| profile.id == *deliverable_profile_id)
                            .expect("profile existence checked above");
                        delivery::validate_localized_voice_authority(self, profile)?;
                        resolve_original_voice_cut(self, profile, Some(binding))?;
                    }
                    if let Some(mix) = recipe.original_mix.as_ref()
                        && mix.silence_release.is_some()
                    {
                        let profile = self
                            .deliverables
                            .iter()
                            .find(|profile| profile.id == *deliverable_profile_id)
                            .expect("profile existence checked above");
                        mix.validate_silence_release_source(self, profile)?;
                    }
                    self.production_design
                        .delivery_recipes
                        .insert(*deliverable_profile_id, recipe.clone());
                } else {
                    self.production_design
                        .delivery_recipes
                        .remove(deliverable_profile_id);
                }
            }
            Change::UpsertMeasuredTable { table } => self.upsert_measured_table(table)?,
            Change::UpsertMeasuredBinding {
                binding_id,
                scene_id,
                node_id,
                table_id,
                datum_key,
                view,
            } => self.upsert_measured_binding(
                *binding_id,
                *scene_id,
                *node_id,
                *table_id,
                datum_key,
                view,
            )?,
            Change::DetachMeasuredBinding { binding_id } => {
                self.detach_measured_binding(*binding_id)?
            }
            Change::SetBrandGovernance {
                profile,
                exceptions,
            } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                if matches!(
                    (&self.production_design.brand_profile, profile),
                    (Some(old), Some(new))
                        if old.id == new.id && old != new && new.version <= old.version
                ) {
                    return Err(DomainError::Invalid(
                        "changed brand policy must increase version".into(),
                    ));
                }
                self.production_design.brand_profile = profile.clone();
                self.production_design.brand_exceptions = exceptions.clone();
            }
            Change::SetTasteProfile { profile } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                self.production_design.taste_profile = profile.clone();
            }
            Change::RecordCreativeDecision { decision } => {
                if decision.story_order_choice.is_some() || decision.canvas_layout_choice.is_some()
                {
                    return Err(DomainError::Invalid(
                        "record a story choice with its selection".into(),
                    ));
                }
                self.append_creative_decision(decision)?;
            }
            Change::RegisterCaptureSource { record } => self.register_capture_source(record)?,
            Change::RegisterCreativeEvaluator { bundle } => {
                self.register_creative_evaluator(bundle)?
            }
            Change::EvaluateCreativeScene {
                evaluator_id,
                evaluator_version,
                scene_id,
            } => self.evaluate_creative_scene(*evaluator_id, *evaluator_version, *scene_id)?,
            Change::EditPaidGeneration { edit } => self.edit_paid_generation(edit)?,
            Change::RegisterIdentityOrigin { record } => self.register_identity_origin(record)?,
            Change::RevokeIdentityOrigin { revocation } => {
                self.revoke_identity_origin(revocation)?
            }
            Change::ImportNativeCapsuleSource { asset, capsule } => {
                self.import_native_capsule_source(asset, capsule)?;
            }
            Change::RelinkNativeCapsuleSource { relink } => {
                self.relink_native_capsule_source(relink)?;
            }
            Change::UpsertNativeCapsule { capsule } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                self.ensure_unlocked(&format!("scene:{}", capsule.scene_id), &[LockKind::Content])?;
                capsule.validate(&self.scenes, &self.assets)?;
                if let Some(index) = self
                    .production_design
                    .capsules
                    .iter()
                    .position(|item| item.id == capsule.id)
                {
                    let original_scene = self.production_design.capsules[index].scene_id;
                    if original_scene != capsule.scene_id {
                        self.ensure_unlocked(
                            &format!("scene:{original_scene}"),
                            &[LockKind::Content],
                        )?;
                    }
                    self.production_design.capsules[index] = capsule.clone();
                } else {
                    if self.production_design.capsules.len() >= 256 {
                        return Err(DomainError::Invalid("capsule budget exceeded".into()));
                    }
                    self.production_design.capsules.push(capsule.clone());
                }
            }
            Change::ApplyCreativePatch { patch } => self.apply_creative_patch(patch)?,
            Change::DetachProductHero { instance_id } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                let hero = self
                    .production_design
                    .heroes
                    .iter()
                    .find(|hero| hero.id == *instance_id)
                    .ok_or_else(|| DomainError::NotFound(format!("component:{instance_id}")))?;
                self.ensure_unlocked(&format!("scene:{}", hero.scene_id), &[LockKind::Content])?;
                self.production_design
                    .heroes
                    .retain(|hero| hero.id != *instance_id);
            }
            Change::RenameProject { title } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                if title.trim().is_empty() || title.len() > 200 {
                    return Err(DomainError::Invalid(
                        "project title is out of bounds".into(),
                    ));
                }
                self.title = title.clone();
            }
            Change::SetBrief {
                objective,
                audience,
                constraints,
                exclusions,
            } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                self.brief.objective = objective.clone();
                self.brief.audience = audience.clone();
                self.brief.constraints = constraints.clone();
                self.brief.exclusions = exclusions.clone();
                self.brief.validate()?;
            }
            Change::AddClaim {
                text,
                source,
                context,
                source_revision,
            } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                self.brief.claims.push(Claim {
                    id: Uuid::now_v7(),
                    text: text.clone(),
                    source: source.clone(),
                    context: context.clone(),
                    source_revision: source_revision.clone(),
                });
                self.brief.validate()?;
            }
            Change::UpdateClaim {
                claim_id,
                expected,
                replacement,
            } => {
                self.update_claim_source(*claim_id, expected, replacement)?;
            }
            Change::RetireClaim {
                claim_id,
                expected,
                reason,
            } => {
                self.retire_claim(*claim_id, expected, reason)?;
            }
            Change::EditNarrative { expected, edit } => {
                self.apply_narrative_edit(expected, edit)?
            }
            Change::SetNarrativePremise { premise } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                self.narrative.premise = premise.clone();
                self.narrative.validate()?;
            }
            Change::AddNarrativeBeat {
                label,
                objective,
                audience_takeaway,
                claim_ids,
                preferred_duration,
            } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content, LockKind::Timing])?;
                self.narrative.beats.push(NarrativeBeat {
                    id: Uuid::now_v7(),
                    label: label.clone(),
                    objective: objective.clone(),
                    audience_takeaway: audience_takeaway.clone(),
                    claim_ids: claim_ids.clone(),
                    preferred_duration: *preferred_duration,
                });
            }
            Change::AddScene {
                name,
                objective,
                duration_seconds,
            } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content, LockKind::Timing])?;
                if *duration_seconds <= 0 || *duration_seconds > 86_400 {
                    return Err(DomainError::Invalid(
                        "scene duration is out of bounds".into(),
                    ));
                }
                let timing_error =
                    |error| DomainError::Invalid(format!("scene time overflow: {error}"));
                let start = self
                    .scenes
                    .last()
                    .map(|scene| scene.start.checked_add(scene.duration))
                    .transpose()
                    .map_err(timing_error)?
                    .unwrap_or(RationalTime::ZERO);
                let duration = whole_seconds(*duration_seconds);
                start.checked_add(duration).map_err(timing_error)?;
                self.scenes.push(Scene {
                    id: Uuid::now_v7(),
                    name: name.clone(),
                    objective: objective.clone(),
                    start,
                    duration,
                    renderer: RendererKind::MotionCanvas,
                    status: SceneStatus::Draft,
                    beats: vec![],
                    nodes: vec![],
                    camera: CameraState::default(),
                });
            }
            Change::ApplyOtioOwnerCutReview { review } => {
                self.apply_otio_owner_cut_review(review)?
            }
            Change::MoveScene { scene_id, to_index } => {
                let resource = format!("scene:{scene_id}");
                self.ensure_unlocked(&resource, &[LockKind::Content, LockKind::Timing])?;
                let from = self
                    .scenes
                    .iter()
                    .position(|s| s.id == *scene_id)
                    .ok_or_else(|| DomainError::NotFound(resource.clone()))?;
                if *to_index >= self.scenes.len() {
                    return Err(DomainError::Invalid(
                        "scene destination index is out of bounds".into(),
                    ));
                }
                scene_timing_guard::move_scene_in_saved_clock(&mut self.scenes, from, *to_index)?;
            }
            Change::UpdateSceneObjective {
                scene_id,
                objective,
            } => {
                let resource = format!("scene:{scene_id}");
                self.ensure_unlocked(&resource, &[LockKind::Content])?;
                let scene = self
                    .scenes
                    .iter_mut()
                    .find(|s| s.id == *scene_id)
                    .ok_or(DomainError::NotFound(resource))?;
                if objective.len() > 4000 {
                    return Err(DomainError::Invalid("scene objective is too long".into()));
                }
                scene.objective = objective.clone();
            }
            Change::SetSceneRenderer { scene_id, renderer }
            | Change::SetReviewedSceneRenderer {
                scene_id, renderer, ..
            } => {
                let resource = format!("scene:{scene_id}");
                self.ensure_unlocked(&resource, &[LockKind::Renderer])?;
                if !renderer_extension_enabled(renderer, &self.extensions) {
                    return Err(DomainError::Invalid(
                        "renderer requires an explicitly enabled project extension".into(),
                    ));
                }
                let stamp = RevisionStamp::from(&*self);
                let scene = self
                    .scenes
                    .iter_mut()
                    .find(|s| s.id == *scene_id)
                    .ok_or(DomainError::NotFound(resource))?;
                match change {
                    Change::SetReviewedSceneRenderer {
                        expected,
                        previous_renderer,
                        ..
                    } if *expected != stamp || *previous_renderer != scene.renderer => {
                        return Err(DomainError::Invalid(
                            "renderer fidelity review is stale".into(),
                        ));
                    }
                    Change::SetSceneRenderer { .. }
                        if scene.requires_renderer_fidelity_review(
                            renderer,
                            &self.production_design.capsules,
                        ) =>
                    {
                        return Err(DomainError::Invalid(
                            "review the scene renderer fidelity before changing it".into(),
                        ));
                    }
                    _ => {}
                }
                if *renderer != RendererKind::MotionCanvas
                    && scene
                        .nodes
                        .iter()
                        .any(|node| !node.style.text_runs.is_empty())
                {
                    return Err(DomainError::Invalid(
                        "Clear Canvas inline formatting before switching this scene's renderer"
                            .into(),
                    ));
                }
                scene.renderer = renderer.clone();
            }
            Change::SetSceneStatus { scene_id, status } => {
                let resource = format!("scene:{scene_id}");
                self.ensure_unlocked(&resource, &[LockKind::Content])?;
                let scene = self
                    .scenes
                    .iter_mut()
                    .find(|scene| scene.id == *scene_id)
                    .ok_or(DomainError::NotFound(resource))?;
                scene.status = status.clone();
            }
            Change::EditSceneBeatTimeline {
                expected,
                scene_id,
                expected_duration,
                expected_beats,
                beats,
                rationale,
            } => {
                self.edit_scene_beat_timeline(
                    expected,
                    *scene_id,
                    *expected_duration,
                    expected_beats,
                    beats,
                    rationale,
                )?;
            }
            Change::UpsertSceneBeat { scene_id, beat } => {
                let resource = format!("scene:{scene_id}");
                self.ensure_unlocked(&resource, &[LockKind::Content, LockKind::Timing])?;
                if self
                    .narrative
                    .beats
                    .iter()
                    .any(|candidate| candidate.id == beat.id)
                    || self.scenes.iter().any(|candidate| {
                        candidate.id != *scene_id
                            && candidate
                                .beats
                                .iter()
                                .any(|existing| existing.id == beat.id)
                    })
                {
                    return Err(DomainError::Invalid(
                        "beat identity already belongs to another project resource".into(),
                    ));
                }
                let scene_index = self
                    .scenes
                    .iter()
                    .position(|scene| scene.id == *scene_id)
                    .ok_or_else(|| DomainError::NotFound(resource.clone()))?;
                let existing = self.scenes[scene_index]
                    .beats
                    .iter()
                    .find(|candidate| candidate.id == beat.id);
                self.ensure_scene_beat_edit_unlocked(beat.id, existing, Some(beat))?;
                let scene = &mut self.scenes[scene_index];
                let end = beat.start.checked_add(beat.duration).map_err(|error| {
                    DomainError::Invalid(format!("beat time overflow: {error}"))
                })?;
                if beat.label.trim().is_empty()
                    || beat.label.len() > 160
                    || beat.objective.len() > 4_000
                    || beat.duration.num <= 0
                    || !non_negative(beat.start)
                    || end > scene.duration
                {
                    return Err(DomainError::Invalid(
                        "scene beat is outside editable bounds".into(),
                    ));
                }
                if let Some(existing) = scene
                    .beats
                    .iter_mut()
                    .find(|candidate| candidate.id == beat.id)
                {
                    *existing = beat.clone();
                } else {
                    if scene.beats.len() >= 32 {
                        return Err(DomainError::Invalid(
                            "scene has more than 32 authored beats".into(),
                        ));
                    }
                    scene.beats.push(beat.clone());
                }
                scene.beats.sort_by(|left, right| {
                    left.start.cmp(&right.start).then(left.id.cmp(&right.id))
                });
            }
            Change::RemoveSceneBeat { scene_id, beat_id } => {
                let resource = format!("scene:{scene_id}");
                self.ensure_unlocked(&resource, &[LockKind::Content, LockKind::Timing])?;
                let scene_index = self
                    .scenes
                    .iter()
                    .position(|scene| scene.id == *scene_id)
                    .ok_or(DomainError::NotFound(resource))?;
                let beats = &self.scenes[scene_index].beats;
                let position = beats
                    .iter()
                    .position(|beat| beat.id == *beat_id)
                    .ok_or_else(|| DomainError::NotFound(format!("beat:{beat_id}")))?;
                self.ensure_scene_beat_edit_unlocked(*beat_id, Some(&beats[position]), None)?;
                self.scenes[scene_index].beats.remove(position);
            }
            Change::ConformScenesToMusic {
                targets,
                source_sha256,
                base_revision,
                acknowledge_absolute_anchors,
            } => self.conform_scenes_to_music(
                targets,
                source_sha256,
                *base_revision,
                *acknowledge_absolute_anchors,
            )?,
            Change::SnapSceneCutToMusic {
                scene_id,
                beat_index,
                source_sha256,
                base_revision,
                acknowledge_absolute_anchors,
            } => self.snap_scene_cut_to_music(
                *scene_id,
                *beat_index,
                source_sha256,
                *base_revision,
                *acknowledge_absolute_anchors,
            )?,
            Change::SetSceneDuration { scene_id, duration } => {
                let resource = format!("scene:{scene_id}");
                self.ensure_unlocked(&resource, &[LockKind::Timing])?;
                if duration.num <= 0 || *duration > whole_seconds(86_400) {
                    return Err(DomainError::Invalid(
                        "scene duration is out of bounds".into(),
                    ));
                }
                let index = self
                    .scenes
                    .iter()
                    .position(|scene| scene.id == *scene_id)
                    .ok_or(DomainError::NotFound(resource))?;
                let scene = &self.scenes[index];
                if scene
                    .nodes
                    .iter()
                    .flat_map(|node| &node.keyframes)
                    .any(|keyframe| keyframe.at >= *duration)
                {
                    return Err(DomainError::Invalid(
                        "scene duration would strand an authored keyframe".into(),
                    ));
                }
                if scene.beats.iter().any(|beat| {
                    beat.start
                        .checked_add(beat.duration)
                        .map_or(true, |end| end > *duration)
                }) {
                    return Err(DomainError::Invalid(
                        "scene duration would strand an authored beat".into(),
                    ));
                }
                scene.start.checked_add(*duration).map_err(|error| {
                    DomainError::Invalid(format!("scene time overflow: {error}"))
                })?;
                let ripple = duration.checked_sub(scene.duration).map_err(|error| {
                    DomainError::Invalid(format!("scene time overflow: {error}"))
                })?;
                let starts =
                    scene_timing_guard::shifted_scene_starts(&self.scenes[index + 1..], ripple)?;
                self.scenes[index].duration = *duration;
                for (scene, start) in self.scenes[index + 1..].iter_mut().zip(starts) {
                    scene.start = start;
                }
            }
            Change::AddCanvasNode { scene_id, node } => {
                let resource = format!("scene:{scene_id}");
                self.ensure_unlocked(&resource, &[LockKind::Content, LockKind::Position])?;
                if !node.keyframes.is_empty() {
                    self.ensure_unlocked(&resource, &[LockKind::Timing])?;
                }
                node.validate()?;
                let scene = self
                    .scenes
                    .iter_mut()
                    .find(|scene| scene.id == *scene_id)
                    .ok_or(DomainError::NotFound(resource))?;
                if node
                    .keyframes
                    .iter()
                    .any(|keyframe| keyframe.at >= scene.duration)
                {
                    return Err(DomainError::Invalid(
                        "canvas keyframe must stay inside the half-open scene interval".into(),
                    ));
                }
                if scene.renderer != RendererKind::MotionCanvas && !node.style.text_runs.is_empty()
                {
                    return Err(DomainError::Invalid(
                        "Canvas inline formatting requires the Motion Canvas renderer".into(),
                    ));
                }
                if scene.nodes.iter().any(|existing| existing.id == node.id) {
                    return Err(DomainError::Invalid(
                        "canvas node identity already exists in scene".into(),
                    ));
                }
                scene.nodes.push(node.clone());
            }
            Change::RemoveCanvasNode { scene_id, node_id } => {
                let resource = format!("scene:{scene_id}");
                self.ensure_unlocked(&resource, &[LockKind::Content, LockKind::Position])?;
                let index = self
                    .scenes
                    .iter()
                    .position(|scene| scene.id == *scene_id)
                    .ok_or_else(|| DomainError::NotFound(resource.clone()))?;
                let scene = &self.scenes[index];
                let node = scene
                    .nodes
                    .iter()
                    .find(|node| node.id == *node_id)
                    .ok_or_else(|| DomainError::NotFound(format!("node:{node_id}")))?;
                node.ensure_removable()?;
                if !node.keyframes.is_empty() {
                    self.ensure_unlocked(&resource, &[LockKind::Timing])?;
                }
                if scene
                    .nodes
                    .iter()
                    .any(|node| node.parent_id == Some(*node_id))
                {
                    return Err(DomainError::Invalid(
                        "canvas node still has children; reparent them before removal".into(),
                    ));
                }
                if scene.nodes.iter().any(|node| {
                    node.relations
                        .iter()
                        .any(|relation| relation.target_id == *node_id)
                }) {
                    return Err(DomainError::Invalid(
                        "canvas node still has incoming relations; remove them before removal"
                            .into(),
                    ));
                }
                self.scenes[index].nodes.retain(|node| node.id != *node_id);
            }
            Change::TransformCanvasNode {
                scene_id,
                node_id,
                transform,
            } => {
                let resource = format!("scene:{scene_id}");
                self.ensure_unlocked(&resource, &[LockKind::Position])?;
                let scene = self
                    .scenes
                    .iter_mut()
                    .find(|scene| scene.id == *scene_id)
                    .ok_or(DomainError::NotFound(resource))?;
                let node = scene
                    .nodes
                    .iter_mut()
                    .find(|node| node.id == *node_id)
                    .ok_or_else(|| DomainError::NotFound(format!("node:{node_id}")))?;
                node.apply_transform(transform)?;
            }
            Change::SetCanvasKeyframe {
                scene_id,
                node_id,
                keyframe,
            } => {
                let resource = format!("scene:{scene_id}");
                self.ensure_unlocked(&resource, &[LockKind::Position, LockKind::Timing])?;
                keyframe.validate()?;
                let scene = self
                    .scenes
                    .iter_mut()
                    .find(|scene| scene.id == *scene_id)
                    .ok_or(DomainError::NotFound(resource))?;
                if keyframe.at >= scene.duration {
                    return Err(DomainError::Invalid(
                        "canvas keyframe must stay inside the half-open scene interval".into(),
                    ));
                }
                let node = scene
                    .nodes
                    .iter_mut()
                    .find(|node| node.id == *node_id)
                    .ok_or_else(|| DomainError::NotFound(format!("node:{node_id}")))?;
                let locked = keyframe.property.node_property();
                if node.property_locks.contains(&locked) {
                    return Err(DomainError::Locked(format!(
                        "node:{node_id} motion property"
                    )));
                }
                if let Some(existing) = node.keyframes.iter_mut().find(|existing| {
                    existing.at == keyframe.at && existing.property == keyframe.property
                }) {
                    *existing = keyframe.clone();
                } else {
                    if node.keyframes.len() >= 128 {
                        return Err(DomainError::Invalid(
                            "canvas keyframe budget exceeded".into(),
                        ));
                    }
                    node.keyframes.push(keyframe.clone());
                }
                node.keyframes.sort_by(|left, right| {
                    left.at
                        .cmp(&right.at)
                        .then(left.property.cmp(&right.property))
                });
            }
            Change::SetCanvasMotionKeyframes {
                scene_id,
                node_id,
                keyframes,
            } => {
                self.apply_canvas_motion(*scene_id, *node_id, keyframes, None)?;
            }
            Change::SetCanvasPositionKeyframe {
                scene_id,
                node_id,
                at,
                x,
                y,
                interpolation,
            } => {
                let resource = format!("scene:{scene_id}");
                self.ensure_unlocked(&resource, &[LockKind::Position, LockKind::Timing])?;
                let keys = [
                    CanvasKeyframe {
                        at: *at,
                        property: MotionProperty::X,
                        value: *x,
                        interpolation: *interpolation,
                    },
                    CanvasKeyframe {
                        at: *at,
                        property: MotionProperty::Y,
                        value: *y,
                        interpolation: *interpolation,
                    },
                ];
                for key in &keys {
                    key.validate()?;
                }
                let scene = self
                    .scenes
                    .iter_mut()
                    .find(|scene| scene.id == *scene_id)
                    .ok_or(DomainError::NotFound(resource))?;
                if *at >= scene.duration {
                    return Err(DomainError::Invalid(
                        "atomic position keys must stay inside the half-open scene".into(),
                    ));
                }
                let node = scene
                    .nodes
                    .iter_mut()
                    .find(|node| node.id == *node_id)
                    .ok_or_else(|| DomainError::NotFound(format!("node:{node_id}")))?;
                if node.property_locks.contains(&NodeProperty::Position) {
                    return Err(DomainError::Locked(format!(
                        "node:{node_id} position motion property"
                    )));
                }
                let existing = keys
                    .iter()
                    .filter(|key| {
                        node.keyframes
                            .iter()
                            .any(|item| item.at == key.at && item.property == key.property)
                    })
                    .count();
                if node.keyframes.len() + 2 - existing > 128 {
                    return Err(DomainError::Invalid(
                        "atomic position keyframes exceed node keyframe budget".into(),
                    ));
                }
                // All validation is complete before either axis is mutated:
                // this remains one committed Change/undo/revision, never two
                // independently interleaved X/Y edits from a drag gesture.
                for key in keys {
                    if let Some(previous) = node
                        .keyframes
                        .iter_mut()
                        .find(|item| item.at == key.at && item.property == key.property)
                    {
                        *previous = key;
                    } else {
                        node.keyframes.push(key);
                    }
                }
                node.keyframes.sort_by(|left, right| {
                    left.at
                        .cmp(&right.at)
                        .then(left.property.cmp(&right.property))
                });
            }
            Change::SetCanvasLinearPositionMotion {
                scene_id,
                node_id,
                deliverable_id,
                start_x,
                start_y,
                end_frame,
            }
            | Change::SetCanvasOutCubicPositionMotion {
                scene_id,
                node_id,
                deliverable_id,
                start_x,
                start_y,
                end_frame,
            } => {
                // One semantic edit with two admitted native easing contracts.
                // The linear variant remains byte-for-byte backward compatible.
                let terminal_curve =
                    if matches!(change, Change::SetCanvasOutCubicPositionMotion { .. }) {
                        MotionInterpolation::EaseOutCubic
                    } else {
                        MotionInterpolation::Linear
                    };
                let resource = format!("scene:{scene_id}");
                self.ensure_unlocked(&resource, &[LockKind::Position, LockKind::Timing])?;
                MotionProperty::X.validate_value(*start_x)?;
                MotionProperty::Y.validate_value(*start_y)?;
                if *end_frame == 0 || *end_frame > 36_000 {
                    return Err(DomainError::Invalid(
                        "native linear position motion frame count must be 1..36000".into(),
                    ));
                }
                let profile = self
                    .deliverables
                    .iter()
                    .find(|profile| profile.id == *deliverable_id)
                    .ok_or_else(|| {
                        DomainError::NotFound(format!("deliverable:{deliverable_id}"))
                    })?;
                if profile.frame_rate.num <= 0 || profile.frame_rate.den <= 0 {
                    return Err(DomainError::Invalid(
                        "native linear position motion requires a valid saved FPS".into(),
                    ));
                }
                let numerator = i64::from(*end_frame)
                    .checked_mul(profile.frame_rate.den)
                    .ok_or_else(|| {
                        DomainError::Invalid(
                            "native motion frame/rate multiplication overflow".into(),
                        )
                    })?;
                let end_at =
                    RationalTime::new(numerator, profile.frame_rate.num).map_err(|_| {
                        DomainError::Invalid(
                            "native motion endpoint is not a representable rational time".into(),
                        )
                    })?;
                let scene = self
                    .scenes
                    .iter_mut()
                    .find(|scene| scene.id == *scene_id)
                    .ok_or(DomainError::NotFound(resource))?;
                if scene.renderer != RendererKind::MotionCanvas || end_at >= scene.duration {
                    return Err(DomainError::Invalid(
                        "native linear position move requires a Motion Canvas scene and an endpoint inside its duration".into(),
                    ));
                }
                let index = scene
                    .nodes
                    .iter()
                    .position(|node| node.id == *node_id)
                    .ok_or_else(|| DomainError::NotFound(format!("node:{node_id}")))?;
                // Preserve the exact authored world position under a static
                // native root Group or Clip; no source coordinates change.
                let direct_static_group =
                    static_native_group_parent(&scene.nodes[index], scene).is_some();
                if (scene.nodes[index].parent_id.is_some() && !direct_static_group)
                    || matches!(scene.nodes[index].kind.as_str(), "group" | "clip_group")
                    || scene
                        .nodes
                        .iter()
                        .any(|node| node.parent_id == Some(*node_id))
                {
                    return Err(DomainError::Invalid(
                        "native linear position move requires an unparented drawable or a direct child of one static root Clip or Group".into(),
                    ));
                }
                let node = &mut scene.nodes[index];
                if node.property_locks.contains(&NodeProperty::Position) {
                    return Err(DomainError::Locked(format!(
                        "node:{node_id} position motion property"
                    )));
                }
                if !node.keyframes.is_empty() {
                    return Err(DomainError::Invalid(
                        "native linear position move never overwrites existing keyframes".into(),
                    ));
                }
                if *start_x == node.x && *start_y == node.y {
                    return Err(DomainError::Invalid(
                        "native linear position move requires a visible starting offset".into(),
                    ));
                }
                let keys = [
                    CanvasKeyframe {
                        at: RationalTime::ZERO,
                        property: MotionProperty::X,
                        value: *start_x,
                        interpolation: MotionInterpolation::Linear,
                    },
                    CanvasKeyframe {
                        at: RationalTime::ZERO,
                        property: MotionProperty::Y,
                        value: *start_y,
                        interpolation: MotionInterpolation::Linear,
                    },
                    CanvasKeyframe {
                        at: end_at,
                        property: MotionProperty::X,
                        value: node.x,
                        interpolation: terminal_curve,
                    },
                    CanvasKeyframe {
                        at: end_at,
                        property: MotionProperty::Y,
                        value: node.y,
                        interpolation: terminal_curve,
                    },
                ];
                for key in &keys {
                    key.validate()?;
                }
                // A single transaction commits all four source-bound keys;
                // no partial X/Y keyframes and no hidden base-pose overwrite.
                node.keyframes.extend(keys);
            }
            Change::RemoveCanvasKeyframe {
                scene_id,
                node_id,
                at,
                property,
            } => {
                let resource = format!("scene:{scene_id}");
                self.ensure_unlocked(&resource, &[LockKind::Position, LockKind::Timing])?;
                if at.validate().is_err() || *at < RationalTime::ZERO {
                    return Err(DomainError::Invalid(
                        "canvas keyframe time is invalid".into(),
                    ));
                }
                let scene = self
                    .scenes
                    .iter_mut()
                    .find(|scene| scene.id == *scene_id)
                    .ok_or(DomainError::NotFound(resource))?;
                let node = scene
                    .nodes
                    .iter_mut()
                    .find(|node| node.id == *node_id)
                    .ok_or_else(|| DomainError::NotFound(format!("node:{node_id}")))?;
                if node.property_locks.contains(&property.node_property()) {
                    return Err(DomainError::Locked(format!(
                        "node:{node_id} motion property"
                    )));
                }
                let index = node
                    .keyframes
                    .iter()
                    .position(|keyframe| keyframe.at == *at && keyframe.property == *property)
                    .ok_or_else(|| {
                        DomainError::NotFound(format!(
                            "keyframe:{node_id}:{:?}:{}/{}",
                            property, at.num, at.den
                        ))
                    })?;
                node.keyframes.remove(index);
            }
            Change::UpdateCanvasText {
                scene_id,
                node_id,
                text,
            } => {
                let resource = format!("scene:{scene_id}");
                self.ensure_unlocked(&resource, &[LockKind::Content])?;
                if text.as_ref().is_some_and(|value| value.len() > 100_000) {
                    return Err(DomainError::Invalid("canvas text is too long".into()));
                }
                let scene = self
                    .scenes
                    .iter_mut()
                    .find(|scene| scene.id == *scene_id)
                    .ok_or(DomainError::NotFound(resource))?;
                let node = scene
                    .nodes
                    .iter_mut()
                    .find(|node| node.id == *node_id)
                    .ok_or_else(|| DomainError::NotFound(format!("node:{node_id}")))?;
                if node.property_locks.contains(&NodeProperty::Text) {
                    return Err(DomainError::Locked(format!("node:{node_id} text")));
                }
                node.style
                    .validate_text_run_source(&node.kind, text.as_deref())?;
                node.text = text.clone();
            }
            Change::UpdateCanvasStyle {
                scene_id,
                node_id,
                style,
            } => {
                let resource = format!("scene:{scene_id}");
                self.ensure_unlocked(&resource, &[LockKind::Style])?;
                style.validate()?;
                let scene = self
                    .scenes
                    .iter_mut()
                    .find(|scene| scene.id == *scene_id)
                    .ok_or(DomainError::NotFound(resource))?;
                let node = scene
                    .nodes
                    .iter_mut()
                    .find(|node| node.id == *node_id)
                    .ok_or_else(|| DomainError::NotFound(format!("node:{node_id}")))?;
                if node.property_locks.contains(&NodeProperty::Style) {
                    return Err(DomainError::Locked(format!("node:{node_id} style")));
                }
                if scene.renderer != RendererKind::MotionCanvas && !style.text_runs.is_empty() {
                    return Err(DomainError::Invalid(
                        "Canvas inline formatting requires the Motion Canvas renderer".into(),
                    ));
                }
                style.validate_text_run_source(&node.kind, node.text.as_deref())?;
                node.style = style.clone();
            }
            Change::ReparentCanvasNode {
                scene_id,
                node_id,
                parent_id,
                z_index,
                preserve,
            } => {
                let resource = format!("scene:{scene_id}");
                self.ensure_unlocked(&resource, &[LockKind::Content, LockKind::Position])?;
                let scene = self
                    .scenes
                    .iter_mut()
                    .find(|scene| scene.id == *scene_id)
                    .ok_or(DomainError::NotFound(resource))?;
                let (index, transform) =
                    prepare_canvas_reparent(scene, *node_id, *parent_id, *preserve)?;
                let node = &mut scene.nodes[index];
                node.parent_id = *parent_id;
                node.z_index = *z_index;
                node.x = transform.x;
                node.y = transform.y;
                node.rotation_deg = transform.rotation_deg;
            }
            Change::SetCanvasRelations {
                scene_id,
                node_id,
                relations,
            } => {
                let resource = format!("scene:{scene_id}");
                self.ensure_unlocked(&resource, &[LockKind::Position])?;
                if relations.len() > 128 {
                    return Err(DomainError::Invalid("too many canvas relations".into()));
                }
                let scene = self
                    .scenes
                    .iter_mut()
                    .find(|scene| scene.id == *scene_id)
                    .ok_or(DomainError::NotFound(resource))?;
                let ids: HashSet<_> = scene.nodes.iter().map(|node| node.id).collect();
                if relations.iter().any(|relation| {
                    relation.target_id == *node_id || !ids.contains(&relation.target_id)
                }) {
                    return Err(DomainError::Invalid(
                        "canvas relation target is invalid".into(),
                    ));
                }
                let node = scene
                    .nodes
                    .iter_mut()
                    .find(|node| node.id == *node_id)
                    .ok_or_else(|| DomainError::NotFound(format!("node:{node_id}")))?;
                if node.property_locks.contains(&NodeProperty::Position) {
                    return Err(DomainError::Locked(format!("node:{node_id} relations")));
                }
                node.relations = relations.clone();
            }
            Change::SetNodePropertyLock {
                scene_id,
                node_id,
                property,
                locked,
            } => {
                let resource = format!("scene:{scene_id}");
                self.ensure_unlocked(&resource, &[LockKind::Content])?;
                let scene = self
                    .scenes
                    .iter_mut()
                    .find(|scene| scene.id == *scene_id)
                    .ok_or(DomainError::NotFound(resource))?;
                let node = scene
                    .nodes
                    .iter_mut()
                    .find(|node| node.id == *node_id)
                    .ok_or_else(|| DomainError::NotFound(format!("node:{node_id}")))?;
                if *locked {
                    node.property_locks.insert(*property);
                } else {
                    node.property_locks.remove(property);
                }
            }
            Change::SetCamera { scene_id, camera } => {
                let resource = format!("scene:{scene_id}");
                self.ensure_unlocked(&resource, &[LockKind::Position])?;
                camera.validate()?;
                let scene = self
                    .scenes
                    .iter_mut()
                    .find(|scene| scene.id == *scene_id)
                    .ok_or(DomainError::NotFound(resource))?;
                scene.camera = camera.clone();
            }
            Change::AddMarker { at, label } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Timing])?;
                if !non_negative(*at) || label.trim().is_empty() || label.len() > 160 {
                    return Err(DomainError::Invalid("invalid marker".into()));
                }
                self.markers.push(Marker {
                    id: Uuid::now_v7(),
                    at: *at,
                    label: label.clone(),
                });
            }
            Change::AddAsset { asset } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                asset.validate()?;
                if self.assets.iter().any(|candidate| candidate.id == asset.id) {
                    return Err(DomainError::Invalid("duplicate asset id".into()));
                }
                self.assets.push(asset.clone());
            }
            Change::RemoveAsset { asset_id } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                let referenced = |design: &ProductionDesign| {
                    design
                        .plan
                        .as_ref()
                        .is_some_and(|plan| plan.references_analysis_source(*asset_id))
                };
                if referenced(&self.production_design)
                    || self.branch_workspaces.iter().any(|workspace| {
                        referenced(&workspace.base_state.production_design)
                            || (workspace.branch_id != self.active_branch
                                && referenced(&workspace.current_state.production_design))
                    })
                {
                    return Err(DomainError::Invalid(
                        "asset remains attached to a reference analysis".into(),
                    ));
                }
                if self
                    .production_design
                    .delivery_recipe_references_asset(*asset_id)
                    || self.branch_workspaces.iter().any(|workspace| {
                        workspace
                            .base_state
                            .production_design
                            .delivery_recipe_references_asset(*asset_id)
                            || workspace
                                .current_state
                                .production_design
                                .delivery_recipe_references_asset(*asset_id)
                    })
                {
                    return Err(DomainError::Invalid(
                        "asset remains referenced by a delivery recipe in the project or a retained branch; clear or migrate references before deletion".into(),
                    ));
                }
                if self
                    .production_design
                    .identity_origins
                    .iter()
                    .any(|record| {
                        record.provenance_asset_id == *asset_id
                            || record.consent_asset_id == Some(*asset_id)
                    })
                {
                    return Err(DomainError::Invalid(
                        "immutable identity consent/provenance assets cannot be removed while referenced".into(),
                    ));
                }
                if self.production_design.captures.iter().any(|record| {
                    record.screenshot_asset_id == *asset_id
                        || record.manifest_asset_id == *asset_id
                        || record.fixture_state_asset_id == *asset_id
                }) {
                    return Err(DomainError::Invalid(
                        "asset remains referenced by a source capture; retain its provenance"
                            .into(),
                    ));
                }
                if self
                    .production_design
                    .measured_tables
                    .iter()
                    .any(|table| table.source_asset_id == *asset_id)
                {
                    return Err(DomainError::Invalid("asset remains bound to a measured table; relink data before deleting source".into()));
                }
                let references_sfx_asset = |audio: &AudioState| {
                    audio
                        .sfx_cues
                        .iter()
                        .any(|cue| cue.source_asset_id == *asset_id)
                };
                // The active workspace's saved head is replaced at checkout.
                if references_sfx_asset(&self.audio)
                    || self.branch_workspaces.iter().any(|workspace| {
                        references_sfx_asset(&workspace.base_state.audio)
                            || (workspace.branch_id != self.active_branch
                                && references_sfx_asset(&workspace.current_state.audio))
                    })
                {
                    return Err(DomainError::Invalid(
                        "asset is referenced by an authored SFX cue; detach before deleting source"
                            .into(),
                    ));
                }
                if self
                    .audio
                    .voice_tracks
                    .iter()
                    .any(|track| track.asset_id == *asset_id)
                    || self.brief.all_claims().any(|claim| {
                        matches!(
                            claim.source.as_ref(),
                            Some(SourceReference::Asset { asset_id: referenced }) if referenced == asset_id
                        )
                    })
                {
                    return Err(DomainError::Invalid(
                        "asset is still referenced by project state".into(),
                    ));
                }
                let before = self.assets.len();
                self.assets.retain(|asset| asset.id != *asset_id);
                if self.assets.len() == before {
                    return Err(DomainError::NotFound(format!("asset:{asset_id}")));
                }
            }
            Change::UpsertDeliverable { profile } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                self.ensure_delivery_profile_unlocked(profile.id)?;
                profile.validate()?;
                let existing = self
                    .deliverables
                    .iter_mut()
                    .find(|candidate| candidate.id == profile.id);
                if profile.burn_in_captions
                    && !profile.captions
                    && existing
                        .as_ref()
                        .is_none_or(|previous| !previous.burn_in_captions || previous.captions)
                {
                    return Err(DomainError::Invalid(
                        "Burn-in requires captions to be enabled".into(),
                    ));
                }
                if let Some(existing) = existing {
                    *existing = profile.clone();
                } else {
                    if self.deliverables.len() >= MAX_DELIVERABLE_PROFILES {
                        return Err(DomainError::Invalid("too many deliverable profiles".into()));
                    }
                    self.deliverables.push(profile.clone());
                }
                validate_deliverables(&self.deliverables)?;
            }
            Change::PropagateDeliverySetting { propagation } => {
                self.propagate_delivery_setting(propagation)?;
            }
            Change::RemoveDeliverable { profile_id } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                self.ensure_delivery_profile_unlocked(*profile_id)?;
                if self
                    .production_design
                    .delivery_recipes
                    .contains_key(profile_id)
                {
                    return Err(DomainError::Invalid(
                        "deliverable profile has an authored delivery recipe; clear it before deletion"
                            .into(),
                    ));
                }
                if self.deliverables.len() <= 1 {
                    return Err(DomainError::Invalid(
                        "a project must keep at least one deliverable profile".into(),
                    ));
                }
                if self
                    .reviews
                    .iter()
                    .any(|review| review.anchor.profile_id == Some(*profile_id))
                {
                    return Err(DomainError::Invalid(
                        "deliverable profile is referenced by review history".into(),
                    ));
                }
                let before = self.deliverables.len();
                self.deliverables
                    .retain(|profile| profile.id != *profile_id);
                if before == self.deliverables.len() {
                    return Err(DomainError::NotFound(format!("deliverable:{profile_id}")));
                }
            }
            Change::ApplyVoiceAlignment { application } => {
                self.apply_voice_alignment_in_place(application)?;
            }
            Change::ImportMeasuredVoice { asset, track } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content, LockKind::Timing])?;
                asset.validate()?;
                if !asset.media_type.starts_with("audio/")
                    || asset.content_sha256.as_deref() != Some(track.source_sha256.as_str())
                    || track.asset_id != asset.id
                {
                    return Err(DomainError::Invalid(
                        "measured voice must bind to the exact imported audio asset".into(),
                    ));
                }
                if self.assets.iter().any(|candidate| candidate.id == asset.id)
                    || self
                        .audio
                        .voice_tracks
                        .iter()
                        .any(|candidate| candidate.id == track.id)
                {
                    return Err(DomainError::Invalid(
                        "measured voice import contains a duplicate id".into(),
                    ));
                }
                self.assets.push(asset.clone());
                self.audio.voice_tracks.push(track.clone());
                self.audio.active_voice_track_id = Some(track.id);
                self.audio.validate()?;
            }
            Change::AddVoiceTrack { track } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content, LockKind::Timing])?;
                self.audio.voice_tracks.push(track.clone());
                self.audio.validate()?;
            }
            Change::SetActiveVoiceTrack { track_id } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                if !self
                    .audio
                    .voice_tracks
                    .iter()
                    .any(|track| track.id == *track_id)
                {
                    return Err(DomainError::NotFound(format!("voice-track:{track_id}")));
                }
                self.audio.active_voice_track_id = Some(*track_id);
            }
            Change::AddTranscriptSegment { segment } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content, LockKind::Timing])?;
                self.audio.transcript.push(segment.clone());
                self.audio.validate()?;
            }
            Change::UpsertTranscriptSegment { segment } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content, LockKind::Timing])?;
                if let Some(existing) = self
                    .audio
                    .transcript
                    .iter_mut()
                    .find(|candidate| candidate.id == segment.id)
                {
                    if !existing.same_alignment_basis(segment) {
                        for cue in &mut self.audio.cues {
                            if cue.source_segment_id == Some(segment.id)
                                && cue.evidence == CueEvidence::TranscriptAligned
                            {
                                cue.evidence = CueEvidence::Unknown;
                            }
                        }
                    }
                    *existing = segment.clone();
                } else {
                    self.audio.transcript.push(segment.clone());
                }
                self.audio.validate()?;
            }
            Change::RemoveTranscriptSegment { segment_id } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content, LockKind::Timing])?;
                if self
                    .audio
                    .cues
                    .iter()
                    .any(|cue| cue.source_segment_id == Some(*segment_id))
                {
                    return Err(DomainError::Invalid(
                        "transcript segment is referenced by an audio cue".into(),
                    ));
                }
                let before = self.audio.transcript.len();
                self.audio
                    .transcript
                    .retain(|segment| segment.id != *segment_id);
                if before == self.audio.transcript.len() {
                    return Err(DomainError::NotFound(format!(
                        "transcript-segment:{segment_id}"
                    )));
                }
            }
            Change::AddAudioCue { cue } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Timing])?;
                self.audio.cues.push(cue.clone());
                self.audio.validate()?;
            }
            Change::UpsertAudioCue { cue } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Timing])?;
                if let Some(existing) = self
                    .audio
                    .cues
                    .iter_mut()
                    .find(|candidate| candidate.id == cue.id)
                {
                    *existing = cue.clone();
                } else {
                    self.audio.cues.push(cue.clone());
                }
                self.audio.validate()?;
            }
            Change::RemoveAudioCue { cue_id } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Timing])?;
                let before = self.audio.cues.len();
                self.audio.cues.retain(|cue| cue.id != *cue_id);
                if before == self.audio.cues.len() {
                    return Err(DomainError::NotFound(format!("audio-cue:{cue_id}")));
                }
            }
            Change::UpsertSemanticSfx { cue } => self.upsert_semantic_sfx(cue)?,
            Change::RemoveSemanticSfx { cue_id } => self.remove_semantic_sfx(*cue_id)?,
            Change::SetMixIntent { mix } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                self.audio.mix = mix.clone();
                self.audio.validate()?;
            }
            Change::UpsertFontPortableCopy { declaration } => {
                self.upsert_font_portable_copy(declaration)?
            }
            Change::RemoveFontPortableCopy { asset_id } => {
                self.remove_font_portable_copy(*asset_id)?
            }
            Change::SetVisualLanguage { visual_language } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Style])?;
                visual_language.validate()?;
                self.visual_language = visual_language.clone();
            }
            Change::AddProposalSet { proposal_set } => {
                if proposal_set.base_revision != self.revision {
                    return Err(DomainError::Invalid(
                        "proposal set base does not match the current project revision".into(),
                    ));
                }
                self.validate_proposal_set_targets(proposal_set, true)?;
                // Apply candidate admission only when offering a new set; saved sets stay readable.
                proposal_set.validate_new_candidates()?;
                self.admit_local_story_orders(proposal_set)?;
                self.proposal_sets.push(proposal_set.clone());
            }
            Change::SelectProposal {
                proposal_set_id,
                proposal_id,
            } => self.select_saved_proposal(*proposal_set_id, *proposal_id)?,
            Change::SelectStoryOrderWithReason {
                proposal_set_id,
                proposal_id,
                decision_id,
                author,
                rationale,
                rejected,
            }
            | Change::SelectCanvasLayoutWithReason {
                proposal_set_id,
                proposal_id,
                decision_id,
                author,
                rationale,
                rejected,
            } => self.select_local_proposal_with_reason(
                matches!(change, Change::SelectCanvasLayoutWithReason { .. }),
                StoryOrderChoice {
                    proposal_set_id: *proposal_set_id,
                    proposal_id: *proposal_id,
                    source_revision: self.revision,
                    rejected: rejected.clone(),
                },
                *decision_id,
                author,
                rationale,
            )?,
            Change::UpsertExtension { extension } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                extension.validate()?;
                if !extension.enabled
                    && let Some(renderer) = extension.kind.renderer()
                    && self.scenes.iter().any(|scene| scene.renderer == renderer)
                {
                    return Err(DomainError::Invalid(
                        "extension cannot be disabled while its renderer is in use".into(),
                    ));
                }
                if extension.enabled
                    && self.extensions.iter().any(|candidate| {
                        candidate.id != extension.id
                            && candidate.enabled
                            && candidate.kind == extension.kind
                    })
                {
                    return Err(DomainError::Invalid(
                        "another extension of this kind is already enabled".into(),
                    ));
                }
                if let Some(existing) = self
                    .extensions
                    .iter_mut()
                    .find(|candidate| candidate.id == extension.id)
                {
                    *existing = extension.clone();
                } else {
                    self.extensions.push(extension.clone());
                }
            }
            Change::UpsertHandoff { binding } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                binding.validate()?;
                if !self.resource_ref_exists(&binding.local_resource) {
                    return Err(DomainError::Invalid(
                        "handoff references an unknown local resource".into(),
                    ));
                }
                if let Some(existing) = self
                    .handoffs
                    .iter_mut()
                    .find(|candidate| candidate.id == binding.id)
                {
                    *existing = binding.clone();
                } else {
                    if self.handoffs.len() >= 1_024 {
                        return Err(DomainError::Invalid("too many handoff bindings".into()));
                    }
                    self.handoffs.push(binding.clone());
                }
            }
            Change::RemoveHandoff { binding_id } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                let before = self.handoffs.len();
                self.handoffs
                    .retain(|candidate| candidate.id != *binding_id);
                if before == self.handoffs.len() {
                    return Err(DomainError::NotFound(format!("handoff:{binding_id}")));
                }
            }
            Change::RemoveExtension { extension_id } => {
                self.ensure_unlocked(&self.resource_key(), &[LockKind::Content])?;
                let extension = self
                    .extensions
                    .iter()
                    .find(|candidate| candidate.id == *extension_id)
                    .ok_or_else(|| DomainError::NotFound(format!("extension:{extension_id}")))?;
                if let Some(renderer) = extension.kind.renderer()
                    && self.scenes.iter().any(|scene| scene.renderer == renderer)
                {
                    return Err(DomainError::Invalid(
                        "extension cannot be removed while its renderer is in use".into(),
                    ));
                }
                self.extensions
                    .retain(|candidate| candidate.id != *extension_id);
            }
            Change::RecordModelInvocation { receipt } => {
                self.validate_model_invocation_targets(receipt)?;
                if self
                    .model_invocations
                    .iter()
                    .any(|existing| existing.id == receipt.id)
                {
                    return Err(DomainError::Invalid(
                        "duplicate model invocation receipt id".into(),
                    ));
                }
                self.model_invocations.push(receipt.clone());
            }
            Change::CreateBranch { .. }
            | Change::CheckoutBranch { .. }
            | Change::MergeBranch { .. }
            | Change::AddReview { .. }
            | Change::ResolveReview { .. }
            | Change::ReopenReview { .. }
            | Change::SupersedeClaimReview { .. } => {
                self.apply_history_change(change)?;
            }
            Change::SetLock {
                resource,
                kind,
                note,
            } => {
                if resource.is_empty() || note.len() > 500 {
                    return Err(DomainError::Invalid("invalid lock".into()));
                }
                if !self
                    .locks
                    .iter()
                    .any(|lock| lock.resource == *resource && lock.kind == *kind)
                {
                    self.locks.push(ProjectLock {
                        id: Uuid::now_v7(),
                        resource: resource.clone(),
                        kind: kind.clone(),
                        note: note.clone(),
                    });
                }
            }
            Change::RemoveLock { lock_id } => {
                let before = self.locks.len();
                self.locks.retain(|lock| lock.id != *lock_id);
                if before == self.locks.len() {
                    return Err(DomainError::NotFound(format!("lock:{lock_id}")));
                }
            }
        }
        self.updated_at = UtcTimestamp::now();
        self.validate()?;
        self.validate_metric_source_notices()
    }

    /// A source-unverified metric study must keep its authored disclosure
    /// while it remains a managed semantic component. This runs on writes,
    /// not on historical reads, so an older project is never erased on load.
    /// Explicit detachment remains a separate human authoring choice.
    pub fn validate_metric_source_notices(&self) -> Result<()> {
        for hero in &self.production_design.heroes {
            if hero.config.layout != HeroLayout::MetricEvidence {
                continue;
            }
            let expected = hero
                .baseline
                .iter()
                .find(|node| node.id == hero_node_id(hero.id, "disclosure"))
                .ok_or_else(|| {
                    DomainError::Invalid(
                        "MetricEvidence baseline is missing its source disclosure".into(),
                    )
                })?;
            let observed = self
                .scenes
                .iter()
                .find(|scene| scene.id == hero.scene_id)
                .and_then(|scene| scene.nodes.iter().find(|node| node.id == expected.id))
                .ok_or_else(|| {
                    DomainError::Locked(
                        "MetricEvidence source-not-verified disclosure cannot be deleted".into(),
                    )
                })?;
            // Property locks affect edit rights but not visual appearance.
            // All other fields, including motion, opacity, geometry, text,
            // paint and z-order, must match the exact generated source.
            let mut normalized = observed.clone();
            normalized.property_locks = expected.property_locks.clone();
            if normalized != *expected {
                return Err(DomainError::Locked(
                    "MetricEvidence source-not-verified disclosure is immutable while attached"
                        .into(),
                ));
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum Change {
    CombineCreativeBranches {
        input: Box<BranchCombination>,
    },
    UpsertSceneBoundary {
        boundary: Box<SceneBoundary>,
    },
    RemoveSceneBoundary {
        boundary_id: Uuid,
    },
    UpsertFontPortableCopy {
        declaration: FontPortableCopyDeclaration,
    },
    RemoveFontPortableCopy {
        asset_id: Uuid,
    },
    UpsertSemanticGraph {
        graph: Box<SemanticGraph>,
    },
    RemoveSemanticGraph {
        graph_id: Uuid,
        scene_id: Uuid,
        source_snapshot: GraphSourceSnapshot,
    },
    RecordNarrationTake {
        expected_source_sha256: String,
        expected_project_revision: u64,
        reviewer: String,
        reason: String,
    },
    ReleaseNarrationTake {
        expected_source_sha256: String,
        reviewer: String,
        reason: String,
    },
    UndoCreativePatch {
        patch_id: Uuid,
    },
    ApplyBrandCampaign {
        rollout: Box<BrandCampaignRollout>,
    },
    UpsertProductHero {
        instance_id: Uuid,
        scene_id: Uuid,
        config: HeroConfig,
    },
    UpsertVersionedProductHero {
        instance_id: Uuid,
        scene_id: Uuid,
        component_version: u32,
        config: HeroConfig,
    },
    DetachProductHero {
        instance_id: Uuid,
    },
    UpsertProductStage {
        instance_id: Uuid,
        scene_id: Uuid,
        config: ProductStageConfig,
    },
    DetachProductStage {
        instance_id: Uuid,
    },
    UpsertCameraReframe {
        reframe: CameraReframe,
    },
    DetachCameraReframe {
        id: Uuid,
    },
    ProposeComponentDistillation {
        input: ComponentDistillationInput,
    },
    ReviewComponentDistillation {
        id: Uuid,
        review: DistillationReview,
    },
    InstantiateComponentDistillation {
        instance: DistilledComponentInstance,
    },
    BindStageCapture {
        stage_id: Uuid,
        capture_id: Uuid,
    },
    DetachStageCapture {
        stage_id: Uuid,
    },
    UpsertCaptureBoard {
        board: CaptureBoard,
    },
    RemoveCaptureBoard {
        scene_id: Uuid,
        board_id: Uuid,
    },
    SetProductionPlan {
        plan: Option<ProductionPlan>,
    },
    SetDeliveryRecipe {
        deliverable_profile_id: Uuid,
        recipe: Option<DeliveryRecipe>,
    },
    UpsertMeasuredTable {
        table: MeasuredTable,
    },
    UpsertMeasuredBinding {
        binding_id: Uuid,
        scene_id: Uuid,
        node_id: Uuid,
        table_id: Uuid,
        datum_key: String,
        view: MeasuredView,
    },
    DetachMeasuredBinding {
        binding_id: Uuid,
    },
    UpsertProceduralField {
        instance_id: Uuid,
        scene_id: Uuid,
        config: ProceduralConfig,
    },
    DetachProceduralField {
        instance_id: Uuid,
    },
    SetBrandGovernance {
        profile: Option<BrandProfile>,
        exceptions: Vec<BrandException>,
    },
    SetTasteProfile {
        profile: Option<TasteProfile>,
    },
    RecordCreativeDecision {
        decision: CreativeDecision,
    },
    RegisterCreativeEvaluator {
        bundle: CreativeEvaluatorBundle,
    },
    EvaluateCreativeScene {
        evaluator_id: Uuid,
        evaluator_version: u32,
        scene_id: Uuid,
    },
    RegisterCaptureSource {
        record: CaptureSourceRecord,
    },
    EditPaidGeneration {
        edit: PaidGenerationEdit,
    },
    RegisterIdentityOrigin {
        record: IdentityOriginRecord,
    },
    RevokeIdentityOrigin {
        revocation: IdentityRevocation,
    },
    ImportNativeCapsuleSource {
        asset: Asset,
        capsule: NativeCapsule,
    },
    UpsertNativeCapsule {
        capsule: NativeCapsule,
    },
    RelinkNativeCapsuleSource {
        relink: NativeCapsuleSourceRelink,
    },
    ApplyCreativePatch {
        patch: CreativePatch,
    },
    RenameProject {
        title: String,
    },
    SetBrief {
        objective: String,
        audience: String,
        constraints: Vec<String>,
        exclusions: Vec<String>,
    },
    AddClaim {
        text: String,
        source: Option<SourceReference>,
        context: String,
        source_revision: Option<String>,
    },
    UpdateClaim {
        claim_id: Uuid,
        expected: ClaimEditableFields,
        replacement: ClaimEditableFields,
    },
    RetireClaim {
        claim_id: Uuid,
        expected: ClaimEditableFields,
        reason: String,
    },
    EditNarrative {
        expected: NarrativeEditSource,
        edit: Box<NarrativeEdit>,
    },
    SetNarrativePremise {
        premise: String,
    },
    AddNarrativeBeat {
        label: String,
        objective: String,
        audience_takeaway: String,
        claim_ids: Vec<Uuid>,
        preferred_duration: Option<RationalTime>,
    },
    AddScene {
        name: String,
        objective: String,
        duration_seconds: i64,
    },
    ApplyOtioOwnerCutReview {
        review: Box<OtioOwnerCutReview>,
    },
    MoveScene {
        scene_id: Uuid,
        to_index: usize,
    },
    UpdateSceneObjective {
        scene_id: Uuid,
        objective: String,
    },
    SetSceneRenderer {
        scene_id: Uuid,
        renderer: RendererKind,
    },
    /// Explicit approval of the proposed realization for one observed scene revision.
    SetReviewedSceneRenderer {
        scene_id: Uuid,
        renderer: RendererKind,
        previous_renderer: RendererKind,
        expected: RevisionStamp,
    },
    SetSceneStatus {
        scene_id: Uuid,
        status: SceneStatus,
    },
    SetSceneDuration {
        scene_id: Uuid,
        duration: RationalTime,
    },
    /// Exactly one bounded CAS revision for 2–16 author-mapped music cuts.
    /// All affected scenes are revalidated before any source mutation.
    ConformScenesToMusic {
        targets: Vec<MusicConformTarget>,
        source_sha256: String,
        base_revision: u64,
        acknowledge_absolute_anchors: bool,
    },
    /// Explicit edit of a single cut against the persisted, owner-marked
    /// music grid; never move existing absolute audio/marker timestamps.
    SnapSceneCutToMusic {
        scene_id: Uuid,
        beat_index: usize,
        source_sha256: String,
        base_revision: u64,
        acknowledge_absolute_anchors: bool,
    },
    /// One conditional, reversible scene-beat timeline transaction.
    EditSceneBeatTimeline {
        expected: NarrativeEditSource,
        scene_id: Uuid,
        expected_duration: RationalTime,
        expected_beats: Vec<Beat>,
        beats: Vec<Beat>,
        rationale: String,
    },
    UpsertSceneBeat {
        scene_id: Uuid,
        beat: Beat,
    },
    RemoveSceneBeat {
        scene_id: Uuid,
        beat_id: Uuid,
    },
    AddCanvasNode {
        scene_id: Uuid,
        node: CanvasNode,
    },
    RemoveCanvasNode {
        scene_id: Uuid,
        node_id: Uuid,
    },
    TransformCanvasNode {
        scene_id: Uuid,
        node_id: Uuid,
        transform: CanvasTransform,
    },
    SetCanvasKeyframe {
        scene_id: Uuid,
        node_id: Uuid,
        keyframe: CanvasKeyframe,
    },
    /// Atomically replace an object's complete bounded motion key set.
    /// Omitting a channel removes its keys and requires its property unlocked.
    SetCanvasMotionKeyframes {
        scene_id: Uuid,
        node_id: Uuid,
        keyframes: Vec<CanvasKeyframe>,
    },
    /// Two scene-local position axes in one verified creative transaction.
    /// Used by explicit Canvas Auto-key and available to Native SDK agents.
    SetCanvasPositionKeyframe {
        scene_id: Uuid,
        node_id: Uuid,
        at: RationalTime,
        x: f64,
        y: f64,
        interpolation: MotionInterpolation,
    },
    /// Exactly four native-compatible paired X/Y linear keys, authored in
    /// one revision and frame-quantized against one saved delivery profile.
    SetCanvasLinearPositionMotion {
        scene_id: Uuid,
        node_id: Uuid,
        deliverable_id: Uuid,
        start_x: f64,
        start_y: f64,
        end_frame: u32,
    },
    /// Exact cubic-out progression (1-(1-t)^3) from a source pose to the
    /// unchanged authored base; four paired keys in one locked/CAS edit.
    SetCanvasOutCubicPositionMotion {
        scene_id: Uuid,
        node_id: Uuid,
        deliverable_id: Uuid,
        start_x: f64,
        start_y: f64,
        end_frame: u32,
    },
    RemoveCanvasKeyframe {
        scene_id: Uuid,
        node_id: Uuid,
        at: RationalTime,
        property: MotionProperty,
    },
    UpdateCanvasText {
        scene_id: Uuid,
        node_id: Uuid,
        text: Option<String>,
    },
    UpdateCanvasStyle {
        scene_id: Uuid,
        node_id: Uuid,
        style: NodeStyle,
    },
    ReparentCanvasNode {
        scene_id: Uuid,
        node_id: Uuid,
        parent_id: Option<Uuid>,
        z_index: i32,
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "crate::canvas::deserialize_reparent_coordinate_policy"
        )]
        preserve: Option<ReparentCoordinatePolicy>,
    },
    SetCanvasRelations {
        scene_id: Uuid,
        node_id: Uuid,
        relations: Vec<NodeRelation>,
    },
    SetNodePropertyLock {
        scene_id: Uuid,
        node_id: Uuid,
        property: NodeProperty,
        locked: bool,
    },
    SetCamera {
        scene_id: Uuid,
        camera: CameraState,
    },
    AddMarker {
        at: RationalTime,
        label: String,
    },
    AddAsset {
        asset: Asset,
    },
    RemoveAsset {
        asset_id: Uuid,
    },
    UpsertDeliverable {
        profile: DeliverableProfile,
    },
    PropagateDeliverySetting {
        propagation: DeliverySettingPropagation,
    },
    RemoveDeliverable {
        profile_id: Uuid,
    },
    ApplyVoiceAlignment {
        application: VoiceAlignmentApplication,
    },
    ImportMeasuredVoice {
        asset: Asset,
        track: VoiceTrack,
    },
    AddVoiceTrack {
        track: VoiceTrack,
    },
    SetActiveVoiceTrack {
        track_id: Uuid,
    },
    AddTranscriptSegment {
        segment: TranscriptSegment,
    },
    UpsertTranscriptSegment {
        segment: TranscriptSegment,
    },
    RemoveTranscriptSegment {
        segment_id: Uuid,
    },
    AddAudioCue {
        cue: AudioCue,
    },
    UpsertAudioCue {
        cue: AudioCue,
    },
    RemoveAudioCue {
        cue_id: Uuid,
    },
    UpsertSemanticSfx {
        cue: SemanticSfxCue,
    },
    RemoveSemanticSfx {
        cue_id: Uuid,
    },
    SetMixIntent {
        mix: MixIntent,
    },
    SetVisualLanguage {
        visual_language: VisualLanguage,
    },
    AddProposalSet {
        proposal_set: ProposalSet,
    },
    SelectProposal {
        proposal_set_id: Uuid,
        proposal_id: Uuid,
    },
    SelectStoryOrderWithReason {
        proposal_set_id: Uuid,
        proposal_id: Uuid,
        decision_id: Uuid,
        author: String,
        rationale: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        rejected: Vec<StoryOrderRejection>,
    },
    SelectCanvasLayoutWithReason {
        proposal_set_id: Uuid,
        proposal_id: Uuid,
        decision_id: Uuid,
        author: String,
        rationale: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        rejected: Vec<StoryOrderRejection>,
    },
    MaterializeCanvasLayout {
        proposal_set_id: Uuid,
        proposal_id: Uuid,
        candidate_branch_id: Uuid,
        candidate_name: String,
    },
    MaterializeStoryOrder {
        proposal_set_id: Uuid,
        proposal_id: Uuid,
        candidate_branch_id: Uuid,
        candidate_name: String,
    },
    UpsertExtension {
        extension: ExtensionProfile,
    },
    RemoveExtension {
        extension_id: Uuid,
    },
    UpsertHandoff {
        binding: HandoffBinding,
    },
    RemoveHandoff {
        binding_id: Uuid,
    },
    RecordModelInvocation {
        receipt: ModelInvocationReceipt,
    },
    CreateBranch {
        name: String,
    },
    CheckoutBranch {
        branch_id: Uuid,
    },
    MergeBranch {
        source_branch_id: Uuid,
    },
    AddReview {
        kind: ReviewKind,
        resource: String,
        body: String,
        start: Option<RationalTime>,
        end: Option<RationalTime>,
        locale: Option<String>,
        profile_id: Option<Uuid>,
    },
    ResolveReview {
        review_id: Uuid,
        resolution: String,
    },
    ReopenReview {
        review_id: Uuid,
    },
    SupersedeClaimReview {
        review_id: Uuid,
        replacement_review_id: Uuid,
    },
    SetLock {
        resource: String,
        kind: LockKind,
        note: String,
    },
    RemoveLock {
        lock_id: Uuid,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RevisionStamp {
    pub resource: String,
    pub generation: Uuid,
    pub revision: u64,
}

impl From<&Project> for RevisionStamp {
    fn from(project: &Project) -> Self {
        Self {
            resource: project.resource_key(),
            generation: project.generation,
            revision: project.revision,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn canvas_node(name: &str) -> CanvasNode {
        CanvasNode {
            id: Uuid::now_v7(),
            name: name.into(),
            kind: "shape".into(),
            parent_id: None,
            x: 0.0,
            y: 0.0,
            width: 100.0,
            height: 100.0,
            rotation_deg: 0.0,
            opacity: 1.0,
            text: None,
            coordinate_space: CoordinateSpace::ProjectPixels,
            z_index: 0,
            style: NodeStyle::default(),
            relations: vec![],
            property_locks: BTreeSet::new(),
            keyframes: vec![],
        }
    }

    #[test]
    fn rational_time_is_reduced() {
        assert_eq!(RationalTime::new(48, 24).unwrap(), whole_seconds(2));
        assert_eq!(
            RationalTime::new(-10, -20).unwrap(),
            RationalTime::new(1, 2).unwrap()
        );
    }

    #[test]
    fn scene_reorder_reflows_time() {
        let mut project = Project::new("Demo").unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "A".into(),
                objective: "A".into(),
                duration_seconds: 2,
            })
            .unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "B".into(),
                objective: "B".into(),
                duration_seconds: 3,
            })
            .unwrap();
        let b = project.scenes[1].id;
        project
            .apply_change(&Change::MoveScene {
                scene_id: b,
                to_index: 0,
            })
            .unwrap();
        assert_eq!(project.scenes[0].name, "B");
        assert_eq!(project.scenes[0].start, RationalTime::ZERO);
        assert_eq!(project.scenes[1].start, whole_seconds(3));
    }

    #[test]
    fn locks_survive_and_block_matching_change() {
        let mut project = Project::new("Demo").unwrap();
        project
            .apply_change(&Change::SetLock {
                resource: project.resource_key(),
                kind: LockKind::Content,
                note: "Do not rename".into(),
            })
            .unwrap();
        let error = project
            .apply_change(&Change::RenameProject {
                title: "Other".into(),
            })
            .unwrap_err();
        assert!(matches!(error, DomainError::Locked(_)));
    }
    #[test]
    fn canvas_removal_requires_reference_cleanup() {
        let mut project = Project::new("Canvas").unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "Scene".into(),
                objective: "edit".into(),
                duration_seconds: 5,
            })
            .unwrap();
        let scene_id = project.scenes[0].id;
        let parent = canvas_node("Parent");
        let child = canvas_node("Child");
        let parent_id = parent.id;
        let child_id = child.id;
        project
            .apply_change(&Change::AddCanvasNode {
                scene_id,
                node: parent,
            })
            .unwrap();
        project
            .apply_change(&Change::AddCanvasNode {
                scene_id,
                node: child,
            })
            .unwrap();
        project
            .apply_change(&Change::ReparentCanvasNode {
                scene_id,
                node_id: child_id,
                parent_id: Some(parent_id),
                z_index: 2,
                preserve: None,
            })
            .unwrap();

        let error = project
            .apply_change(&Change::RemoveCanvasNode {
                scene_id,
                node_id: parent_id,
            })
            .unwrap_err();
        assert!(matches!(error, DomainError::Invalid(_)));

        project
            .apply_change(&Change::ReparentCanvasNode {
                scene_id,
                node_id: child_id,
                parent_id: None,
                z_index: 2,
                preserve: None,
            })
            .unwrap();
        project
            .apply_change(&Change::SetCanvasRelations {
                scene_id,
                node_id: child_id,
                relations: vec![NodeRelation {
                    id: Uuid::now_v7(),
                    kind: RelationKind::Follow,
                    target_id: parent_id,
                }],
            })
            .unwrap();
        assert!(
            project
                .apply_change(&Change::RemoveCanvasNode {
                    scene_id,
                    node_id: parent_id,
                })
                .is_err()
        );

        project
            .apply_change(&Change::SetCanvasRelations {
                scene_id,
                node_id: child_id,
                relations: vec![],
            })
            .unwrap();
        project
            .apply_change(&Change::RemoveCanvasNode {
                scene_id,
                node_id: parent_id,
            })
            .unwrap();
        assert!(
            project.scenes[0]
                .nodes
                .iter()
                .all(|node| node.id != parent_id)
        );
    }

    #[test]
    fn composed_motion_keyframes_are_one_atomic_validated_edit() {
        let mut source = Project::new("Complete editable pose").unwrap();
        source
            .apply_change(&Change::AddScene {
                name: "Pose".into(),
                objective: "Compose all motion properties".into(),
                duration_seconds: 3,
            })
            .unwrap();
        let scene_id = source.scenes[0].id;
        let node = canvas_node("Editable pose");
        let node_id = node.id;
        source
            .apply_change(&Change::AddCanvasNode { scene_id, node })
            .unwrap();
        let original = source.scenes[0].nodes[0].clone();
        let mut keys = Vec::new();
        for (property, initial, terminal) in [
            (MotionProperty::X, original.x - 20.0, original.x),
            (MotionProperty::Y, original.y - 10.0, original.y),
            (MotionProperty::Width, 120.0, original.width),
            (MotionProperty::Height, 80.0, original.height),
            (MotionProperty::RotationDeg, -15.0, 0.0),
            (MotionProperty::Opacity, 1.0, 0.0),
        ] {
            keys.push(CanvasKeyframe {
                at: RationalTime::ZERO,
                property,
                value: initial,
                interpolation: MotionInterpolation::Linear,
            });
            keys.push(CanvasKeyframe {
                at: RationalTime::ONE,
                property,
                value: terminal,
                interpolation: MotionInterpolation::EaseOutCubic,
            });
        }
        let change = Change::SetCanvasMotionKeyframes {
            scene_id,
            node_id,
            keyframes: keys.clone(),
        };
        let json = serde_json::to_value(&change).unwrap();
        assert_eq!(json["type"], "set_canvas_motion_keyframes");
        let decoded: Change = serde_json::from_value(json).unwrap();
        let mut edited = source.clone();
        edited.apply_change(&decoded).unwrap();
        let saved = &edited.scenes[0].nodes[0];
        assert_eq!(saved.keyframes.len(), 12);
        let mut unchanged = saved.clone();
        unchanged.keyframes.clear();
        assert_eq!(unchanged, original);
        assert_eq!(edited.revision, source.revision);
        edited.apply_change(&change).unwrap();
        assert_eq!(edited.scenes[0].nodes[0].keyframes.len(), 12);
        let mut retimed = keys.clone();
        for key in &mut retimed {
            if key.at != RationalTime::ZERO {
                key.at = RationalTime::new(3, 2).unwrap();
            }
        }
        edited
            .apply_change(&Change::SetCanvasMotionKeyframes {
                scene_id,
                node_id,
                keyframes: retimed.clone(),
            })
            .unwrap();
        assert_eq!(edited.scenes[0].nodes[0].keyframes.len(), 12);
        assert!(
            !edited.scenes[0].nodes[0]
                .keyframes
                .iter()
                .any(|key| key.at == RationalTime::ONE)
        );
        let geometry = retimed
            .into_iter()
            .filter(|key| key.property != MotionProperty::Opacity)
            .collect::<Vec<_>>();
        edited.scenes[0].nodes[0]
            .property_locks
            .insert(NodeProperty::Opacity);
        let locked_source = edited.scenes[0].nodes[0].clone();
        assert!(
            edited
                .apply_change(&Change::SetCanvasMotionKeyframes {
                    scene_id,
                    node_id,
                    keyframes: geometry.clone(),
                })
                .is_err()
        );
        assert_eq!(edited.scenes[0].nodes[0], locked_source);
        edited.scenes[0].nodes[0].property_locks.clear();
        edited
            .apply_change(&Change::SetCanvasMotionKeyframes {
                scene_id,
                node_id,
                keyframes: geometry,
            })
            .unwrap();
        assert_eq!(edited.scenes[0].nodes[0].keyframes.len(), 10);

        for invalid in 0..5 {
            let mut rejected = source.clone();
            let mut draft = keys.clone();
            match invalid {
                0 => draft.push(draft[0].clone()),
                1 => draft[11].at = rejected.scenes[0].duration,
                2 => draft[11].value = 1.1,
                3 => {
                    rejected.scenes[0].nodes[0]
                        .property_locks
                        .insert(NodeProperty::Opacity);
                }
                4 => draft = vec![draft[0].clone(); 129],
                _ => unreachable!(),
            }
            let before = rejected.scenes[0].nodes[0].clone();
            assert!(
                rejected
                    .apply_change(&Change::SetCanvasMotionKeyframes {
                        scene_id,
                        node_id,
                        keyframes: draft
                    })
                    .is_err(),
                "case {invalid}"
            );
            assert_eq!(
                rejected.scenes[0].nodes[0], before,
                "no partial pose write in case {invalid}"
            );
        }
    }

    #[test]
    fn native_linear_position_motion_is_four_exact_keys_in_one_revision() {
        let mut project = Project::new("One native linear move").unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "Keyed scene".into(),
                objective: "Author exact native movement".into(),
                duration_seconds: 3,
            })
            .unwrap();
        let scene_id = project.scenes[0].id;
        let node = canvas_node("Native move");
        let node_id = node.id;
        let (base_x, base_y) = (node.x, node.y);
        project
            .apply_change(&Change::AddCanvasNode { scene_id, node })
            .unwrap();
        let deliverable_id = project.deliverables[0].id;
        let previous = project.revision;
        let change = Change::SetCanvasLinearPositionMotion {
            scene_id,
            node_id,
            deliverable_id,
            start_x: base_x - 50.0,
            start_y: base_y + 20.0,
            end_frame: 30,
        };
        let serialized = serde_json::to_value(&change).unwrap();
        assert_eq!(serialized["type"], "set_canvas_linear_position_motion");
        project.apply_change(&change).unwrap();
        // Domain mutation is transaction-neutral; StudioService commits the
        // single Change and increments revision after storage CAS.
        assert_eq!(project.revision, previous);
        let node = &project.scenes[0].nodes[0];
        assert_eq!((node.x, node.y), (base_x, base_y));
        assert_eq!(node.keyframes.len(), 4);
        assert_eq!(node.keyframes[0].at, RationalTime::ZERO);
        assert_eq!(node.keyframes[0].property, MotionProperty::X);
        assert_eq!(node.keyframes[0].value, base_x - 50.0);
        assert_eq!(node.keyframes[1].value, base_y + 20.0);
        assert_eq!(node.keyframes[2].at, RationalTime::new(1, 1).unwrap());
        assert_eq!(node.keyframes[2].value, base_x);
        assert_eq!(node.keyframes[3].value, base_y);
        assert!(
            node.keyframes
                .iter()
                .all(|key| { key.interpolation == MotionInterpolation::Linear })
        );
        assert!(project.apply_change(&change).is_err());
        assert_eq!(project.scenes[0].nodes[0].keyframes.len(), 4);
    }

    #[test]
    fn exact_native_position_move_inside_static_clip_saves_four_editable_keys_once() {
        let mut baseline = Project::new("One authored clipped movement").unwrap();
        baseline
            .apply_change(&Change::AddScene {
                name: "Clipped scene".into(),
                objective: "Reveal one saved child inside a source Clip".into(),
                duration_seconds: 2,
            })
            .unwrap();
        let scene_id = baseline.scenes[0].id;
        let mut group = canvas_node("Clip plane");
        group.kind = "clip_group".into();
        group.x = 640.0;
        group.y = 360.0;
        group.width = 640.0;
        group.height = 360.0;
        let group_id = group.id;
        let mut child = canvas_node("Clipped moving shape");
        child.parent_id = Some(group_id);
        child.x = 1100.0;
        child.y = 430.0;
        child.width = 360.0;
        child.height = 220.0;
        let child_id = child.id;
        for object in [group.clone(), child.clone()] {
            baseline
                .apply_change(&Change::AddCanvasNode {
                    scene_id,
                    node: object,
                })
                .unwrap();
        }
        let deliverable_id = baseline.deliverables[0].id;
        for cubic in [false, true] {
            let mut project = baseline.clone();
            let change = if cubic {
                Change::SetCanvasOutCubicPositionMotion {
                    scene_id,
                    node_id: child_id,
                    deliverable_id,
                    start_x: 1400.0,
                    start_y: 430.0,
                    end_frame: 30,
                }
            } else {
                Change::SetCanvasLinearPositionMotion {
                    scene_id,
                    node_id: child_id,
                    deliverable_id,
                    start_x: 1400.0,
                    start_y: 430.0,
                    end_frame: 30,
                }
            };
            let original_revision = project.revision;
            project.apply_change(&change).unwrap();
            assert_eq!(project.revision, original_revision);
            assert_eq!(project.scenes[0].nodes[0], group, "Clip plane is immutable");
            let saved = &project.scenes[0].nodes[1];
            assert_eq!(saved.parent_id, Some(group_id));
            assert_eq!((saved.x, saved.y), (1100.0, 430.0));
            assert_eq!(saved.keyframes.len(), 4);
            assert_eq!(saved.keyframes[0].at, RationalTime::ZERO);
            assert_eq!(saved.keyframes[0].value, 1400.0);
            assert_eq!(saved.keyframes[1].value, 430.0);
            assert_eq!(saved.keyframes[2].at, RationalTime::new(1, 1).unwrap());
            assert_eq!(saved.keyframes[2].value, 1100.0);
            assert_eq!(saved.keyframes[3].value, 430.0);
            let easing = if cubic {
                MotionInterpolation::EaseOutCubic
            } else {
                MotionInterpolation::Linear
            };
            assert_eq!(saved.keyframes[2].interpolation, easing);
            assert_eq!(saved.keyframes[3].interpolation, easing);
            assert!(
                project.apply_change(&change).is_err(),
                "Existing keys cannot be overwritten"
            );
            assert_eq!(project.scenes[0].nodes[1].keyframes.len(), 4);
        }

        let request = Change::SetCanvasLinearPositionMotion {
            scene_id,
            node_id: child_id,
            deliverable_id,
            start_x: 1400.0,
            start_y: 430.0,
            end_frame: 30,
        };
        let mut ordinary_group = baseline.clone();
        ordinary_group.scenes[0].nodes[0].kind = "group".into();
        ordinary_group.apply_change(&request).unwrap();
        assert_eq!(ordinary_group.scenes[0].nodes[1].keyframes.len(), 4);
        assert_eq!(ordinary_group.scenes[0].nodes[1].parent_id, Some(group_id));
        let mut rotated = baseline.clone();
        rotated.scenes[0].nodes[0].rotation_deg = 7.0;
        assert!(rotated.apply_change(&request).is_err());
        let mut moving_parent = baseline.clone();
        moving_parent.scenes[0].nodes[0]
            .keyframes
            .push(CanvasKeyframe {
                at: RationalTime::ZERO,
                property: MotionProperty::Opacity,
                value: 0.5,
                interpolation: MotionInterpolation::Linear,
            });
        assert!(moving_parent.apply_change(&request).is_err());
        let mut non_project_pixels = baseline.clone();
        non_project_pixels.scenes[0].nodes[1].coordinate_space = CoordinateSpace::SceneLocal;
        assert!(non_project_pixels.apply_change(&request).is_err());
        let parent_move = Change::SetCanvasLinearPositionMotion {
            scene_id,
            node_id: group_id,
            deliverable_id,
            start_x: 1400.0,
            start_y: 430.0,
            end_frame: 30,
        };
        let mut moving_group = baseline;
        assert!(
            moving_group.apply_change(&parent_move).is_err(),
            "Clip plane itself cannot be silently animated through this API"
        );
    }

    #[test]
    fn native_out_cubic_position_motion_is_one_atomic_and_editable_source_change() {
        let mut project = Project::new("Cubic motion source").unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "Unparented moving subject".into(),
                objective: "Maintain the original drawable and its identity".into(),
                duration_seconds: 3,
            })
            .unwrap();
        let scene_id = project.scenes[0].id;
        let mut node = canvas_node("Exact cubic subject");
        node.x = 310.0;
        node.y = 240.0;
        let node_id = node.id;
        project
            .apply_change(&Change::AddCanvasNode { scene_id, node })
            .unwrap();
        let base = project.clone();
        let profile = project.deliverables[0].id;
        let change = Change::SetCanvasOutCubicPositionMotion {
            scene_id,
            node_id,
            deliverable_id: profile,
            start_x: 170.0,
            start_y: 210.0,
            end_frame: 30,
        };
        let json = serde_json::to_value(&change).unwrap();
        assert_eq!(json["type"], "set_canvas_out_cubic_position_motion");
        project.apply_change(&change).unwrap();
        let n = &project.scenes[0].nodes[0];
        assert_eq!((n.x, n.y), (310.0, 240.0));
        assert_eq!(n.keyframes.len(), 4);
        assert_eq!(n.keyframes[0].at, RationalTime::ZERO);
        assert_eq!(n.keyframes[1].interpolation, MotionInterpolation::Linear);
        assert_eq!(n.keyframes[2].at, RationalTime::new(1, 1).unwrap());
        assert_eq!(
            n.keyframes[2].interpolation,
            MotionInterpolation::EaseOutCubic
        );
        assert_eq!(
            n.keyframes[3].interpolation,
            MotionInterpolation::EaseOutCubic
        );
        assert_eq!(project.revision, base.revision);
        assert!(
            project.apply_change(&change).is_err(),
            "the same atomic change must not overwrite its previous keys"
        );
        assert_eq!(project.scenes[0].nodes[0].keyframes.len(), 4);
        let reopened: Change = serde_json::from_value(json).unwrap();
        assert_eq!(
            serde_json::to_value(reopened).unwrap(),
            serde_json::to_value(change).unwrap()
        );
    }

    #[test]
    fn native_out_cubic_move_rejects_invalid_frames_locks_and_unsafe_source_edits() {
        let mut project = Project::new("No silent source overwrite").unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "Short".into(),
                objective: "Bounded fractional native motion".into(),
                duration_seconds: 2,
            })
            .unwrap();
        let scene_id = project.scenes[0].id;
        let mut node = canvas_node("Protected");
        node.x = 260.0;
        node.y = 240.0;
        let node_id = node.id;
        project
            .apply_change(&Change::AddCanvasNode { scene_id, node })
            .unwrap();
        let profile = project.deliverables[0].id;
        let make = |end_frame, start_x| Change::SetCanvasOutCubicPositionMotion {
            scene_id,
            node_id,
            deliverable_id: profile,
            start_x,
            start_y: 240.0,
            end_frame,
        };
        for invalid in [
            make(0, 210.0),
            make(60, 210.0),
            make(30, f64::NAN),
            make(30, 260.0),
        ] {
            assert!(project.apply_change(&invalid).is_err());
        }
        assert!(project.scenes[0].nodes[0].keyframes.is_empty());
        project
            .apply_change(&Change::SetNodePropertyLock {
                scene_id,
                node_id,
                property: NodeProperty::Position,
                locked: true,
            })
            .unwrap();
        assert!(project.apply_change(&make(30, 210.0)).is_err());
        assert!(project.scenes[0].nodes[0].keyframes.is_empty());
    }

    #[test]
    fn native_linear_position_motion_rejects_frame_invalid_lock_and_noop() {
        let mut project = Project::new("Reject unsafe native motion").unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "Short scene".into(),
                objective: "Check atomic refusal".into(),
                duration_seconds: 2,
            })
            .unwrap();
        let scene_id = project.scenes[0].id;
        let node = canvas_node("Target");
        let node_id = node.id;
        let base = node.x;
        project
            .apply_change(&Change::AddCanvasNode { scene_id, node })
            .unwrap();
        let profile = project.deliverables[0].id;
        let base_y = project.scenes[0].nodes[0].y;
        let change = |end_frame, start_x| Change::SetCanvasLinearPositionMotion {
            scene_id,
            node_id,
            deliverable_id: profile,
            start_x,
            start_y: base_y,
            end_frame,
        };
        assert!(project.apply_change(&change(0, base - 10.0)).is_err());
        assert!(project.apply_change(&change(60, base - 10.0)).is_err());
        assert!(project.apply_change(&change(30, f64::NAN)).is_err());
        assert!(project.apply_change(&change(30, base)).is_err());
        assert!(project.scenes[0].nodes[0].keyframes.is_empty());
        project
            .apply_change(&Change::SetNodePropertyLock {
                scene_id,
                node_id,
                property: NodeProperty::Position,
                locked: true,
            })
            .unwrap();
        assert!(
            project
                .apply_change(&Change::SetCanvasLinearPositionMotion {
                    scene_id,
                    node_id,
                    deliverable_id: profile,
                    start_x: base - 20.0,
                    start_y: 100.0,
                    end_frame: 30,
                })
                .is_err()
        );
        assert!(project.scenes[0].nodes[0].keyframes.is_empty());
    }

    #[test]
    fn atomic_position_keyframe_writes_both_axes_once_without_changing_base_transform() {
        let mut project = Project::new("Atomic Canvas motion").unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "Position animated".into(),
                objective: "animate both axes".into(),
                duration_seconds: 5,
            })
            .unwrap();
        let scene_id = project.scenes[0].id;
        let node = canvas_node("Move me");
        let initial_x = node.x;
        let initial_y = node.y;
        let node_id = node.id;
        project
            .apply_change(&Change::AddCanvasNode { scene_id, node })
            .unwrap();

        let change = Change::SetCanvasPositionKeyframe {
            scene_id,
            node_id,
            at: whole_seconds(2),
            x: 320.0,
            y: 210.0,
            interpolation: MotionInterpolation::EaseInOut,
        };
        let serialized = serde_json::to_value(&change).unwrap();
        assert_eq!(serialized["type"], "set_canvas_position_keyframe");
        project.apply_change(&change).unwrap();
        let object = &project.scenes[0].nodes[0];
        assert_eq!(object.x, initial_x);
        assert_eq!(object.y, initial_y);
        assert_eq!(object.keyframes.len(), 2);
        assert_eq!(object.keyframes[0].property, MotionProperty::X);
        assert_eq!(object.keyframes[1].property, MotionProperty::Y);
        assert_eq!(object.keyframes[0].at, whole_seconds(2));
        assert_eq!(object.keyframes[1].value, 210.0);

        // One replacement updates both axes without accumulating duplicates.
        project
            .apply_change(&Change::SetCanvasPositionKeyframe {
                scene_id,
                node_id,
                at: whole_seconds(2),
                x: 480.0,
                y: 290.0,
                interpolation: MotionInterpolation::Hold,
            })
            .unwrap();
        let keys = &project.scenes[0].nodes[0].keyframes;
        assert_eq!(keys.len(), 2);
        assert_eq!(keys[0].value, 480.0);
        assert_eq!(keys[1].value, 290.0);
        assert_eq!(keys[0].interpolation, MotionInterpolation::Hold);
    }

    #[test]
    fn atomic_position_keyframe_rejects_invalid_axis_or_lock_without_partial_edits() {
        let mut project = Project::new("Atomic Canvas lock").unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "Locked".into(),
                objective: "protect position".into(),
                duration_seconds: 4,
            })
            .unwrap();
        let scene_id = project.scenes[0].id;
        let node = canvas_node("Locked motion");
        let node_id = node.id;
        project
            .apply_change(&Change::AddCanvasNode { scene_id, node })
            .unwrap();
        let valid = Change::SetCanvasPositionKeyframe {
            scene_id,
            node_id,
            at: whole_seconds(1),
            x: 12.0,
            y: 24.0,
            interpolation: MotionInterpolation::Linear,
        };
        assert!(
            project
                .apply_change(&Change::SetCanvasPositionKeyframe {
                    scene_id,
                    node_id,
                    at: whole_seconds(1),
                    x: 12.0,
                    y: f64::NAN,
                    interpolation: MotionInterpolation::Linear,
                })
                .is_err()
        );
        assert!(project.scenes[0].nodes[0].keyframes.is_empty());
        assert!(
            project
                .apply_change(&Change::SetCanvasPositionKeyframe {
                    scene_id,
                    node_id,
                    at: whole_seconds(4),
                    x: 12.0,
                    y: 24.0,
                    interpolation: MotionInterpolation::Linear,
                })
                .is_err()
        );
        assert!(project.scenes[0].nodes[0].keyframes.is_empty());
        project
            .apply_change(&Change::SetNodePropertyLock {
                scene_id,
                node_id,
                property: NodeProperty::Position,
                locked: true,
            })
            .unwrap();
        assert!(project.apply_change(&valid).is_err());
        assert!(project.scenes[0].nodes[0].keyframes.is_empty());
    }

    #[test]
    fn typed_keyframes_replace_sort_and_remove_deterministically() {
        let mut project = Project::new("Motion").unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "Scene".into(),
                objective: "animate".into(),
                duration_seconds: 5,
            })
            .unwrap();
        let scene_id = project.scenes[0].id;
        let node = canvas_node("Animated");
        let node_id = node.id;
        project
            .apply_change(&Change::AddCanvasNode { scene_id, node })
            .unwrap();

        for keyframe in [
            CanvasKeyframe {
                at: whole_seconds(3),
                property: MotionProperty::X,
                value: 300.0,
                interpolation: MotionInterpolation::Linear,
            },
            CanvasKeyframe {
                at: whole_seconds(1),
                property: MotionProperty::X,
                value: 100.0,
                interpolation: MotionInterpolation::EaseInOut,
            },
            CanvasKeyframe {
                at: whole_seconds(1),
                property: MotionProperty::X,
                value: 125.0,
                interpolation: MotionInterpolation::Hold,
            },
        ] {
            project
                .apply_change(&Change::SetCanvasKeyframe {
                    scene_id,
                    node_id,
                    keyframe,
                })
                .unwrap();
        }

        let keyframes = &project.scenes[0].nodes[0].keyframes;
        assert_eq!(keyframes.len(), 2);
        assert_eq!(keyframes[0].at, whole_seconds(1));
        assert_eq!(keyframes[0].value, 125.0);
        assert_eq!(keyframes[0].interpolation, MotionInterpolation::Hold);
        assert_eq!(keyframes[1].at, whole_seconds(3));

        project
            .apply_change(&Change::RemoveCanvasKeyframe {
                scene_id,
                node_id,
                at: whole_seconds(1),
                property: MotionProperty::X,
            })
            .unwrap();
        assert_eq!(project.scenes[0].nodes[0].keyframes.len(), 1);
    }

    #[test]
    fn keyframes_respect_property_locks_and_scene_bounds() {
        let mut project = Project::new("Motion locks").unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "Scene".into(),
                objective: "animate".into(),
                duration_seconds: 5,
            })
            .unwrap();
        let scene_id = project.scenes[0].id;
        let node = canvas_node("Animated");
        let node_id = node.id;
        project
            .apply_change(&Change::AddCanvasNode { scene_id, node })
            .unwrap();
        project
            .apply_change(&Change::SetNodePropertyLock {
                scene_id,
                node_id,
                property: NodeProperty::Opacity,
                locked: true,
            })
            .unwrap();

        let locked = project
            .apply_change(&Change::SetCanvasKeyframe {
                scene_id,
                node_id,
                keyframe: CanvasKeyframe {
                    at: whole_seconds(1),
                    property: MotionProperty::Opacity,
                    value: 0.5,
                    interpolation: MotionInterpolation::Linear,
                },
            })
            .unwrap_err();
        assert!(matches!(locked, DomainError::Locked(_)));

        let outside = project
            .apply_change(&Change::SetCanvasKeyframe {
                scene_id,
                node_id,
                keyframe: CanvasKeyframe {
                    at: whole_seconds(5),
                    property: MotionProperty::X,
                    value: 100.0,
                    interpolation: MotionInterpolation::Linear,
                },
            })
            .unwrap_err();
        assert!(matches!(outside, DomainError::Invalid(_)));
    }

    #[test]
    fn scene_timing_lock_blocks_all_canvas_keyframe_writes() {
        let mut project = Project::new("Keep motion timing").unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "Scene".into(),
                objective: "Animate an object".into(),
                duration_seconds: 5,
            })
            .unwrap();
        let scene_id = project.scenes[0].id;
        let deliverable_id = project.deliverables[0].id;
        let node = canvas_node("Animated");
        let node_id = node.id;
        project
            .apply_change(&Change::AddCanvasNode { scene_id, node })
            .unwrap();
        let at = whole_seconds(1);
        let keyframe = CanvasKeyframe {
            at,
            property: MotionProperty::X,
            value: 25.0,
            interpolation: MotionInterpolation::Linear,
        };
        let single = Change::SetCanvasKeyframe {
            scene_id,
            node_id,
            keyframe: keyframe.clone(),
        };
        let position = Change::SetCanvasPositionKeyframe {
            scene_id,
            node_id,
            at,
            x: 25.0,
            y: 30.0,
            interpolation: MotionInterpolation::Hold,
        };
        let linear = Change::SetCanvasLinearPositionMotion {
            scene_id,
            node_id,
            deliverable_id,
            start_x: 25.0,
            start_y: 30.0,
            end_frame: 30,
        };
        let ease_out = Change::SetCanvasOutCubicPositionMotion {
            scene_id,
            node_id,
            deliverable_id,
            start_x: 25.0,
            start_y: 30.0,
            end_frame: 30,
        };
        let replace_track = Change::SetCanvasMotionKeyframes {
            scene_id,
            node_id,
            keyframes: vec![keyframe.clone()],
        };
        let add_keyed = Change::AddCanvasNode {
            scene_id,
            node: CanvasNode {
                keyframes: vec![keyframe],
                ..canvas_node("Another animated object")
            },
        };
        let remove_keyed = Change::RemoveCanvasNode { scene_id, node_id };
        let remove = Change::RemoveCanvasKeyframe {
            scene_id,
            node_id,
            at,
            property: MotionProperty::X,
        };
        let mut keyed = project.clone();
        keyed.apply_change(&single).unwrap();
        for (before, change) in [
            (&project, &single),
            (&project, &position),
            (&project, &linear),
            (&project, &ease_out),
            (&project, &replace_track),
            (&keyed, &remove),
            (&project, &add_keyed),
            (&keyed, &remove_keyed),
        ] {
            let mut unlocked = before.clone();
            unlocked.apply_change(change).unwrap();
            assert_ne!(unlocked.scenes[0].nodes, before.scenes[0].nodes);
            let mut locked = before.clone();
            locked
                .apply_change(&Change::SetLock {
                    resource: format!("scene:{scene_id}"),
                    kind: LockKind::Timing,
                    note: "Preserve the animation clock".into(),
                })
                .unwrap();
            let snapshot = locked.clone();
            assert!(
                matches!(locked.apply_change(change), Err(DomainError::Locked(_))),
                "{change:?}"
            );
            assert_eq!(locked, snapshot);
            locked
                .apply_change(&Change::TransformCanvasNode {
                    scene_id,
                    node_id,
                    transform: CanvasTransform {
                        x: 12.0,
                        y: 0.0,
                        width: 100.0,
                        height: 100.0,
                        rotation_deg: 0.0,
                        opacity: 1.0,
                    },
                })
                .unwrap();
            assert_eq!(locked.scenes[0].nodes[0].x, 12.0);
            assert_eq!(
                locked.scenes[0].nodes[0].keyframes,
                snapshot.scenes[0].nodes[0].keyframes
            );
        }
    }

    #[test]
    fn duration_cannot_strand_existing_keyframes() {
        let mut project = Project::new("Motion duration").unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "Scene".into(),
                objective: "animate".into(),
                duration_seconds: 5,
            })
            .unwrap();
        let scene_id = project.scenes[0].id;
        let node = canvas_node("Animated");
        let node_id = node.id;
        project
            .apply_change(&Change::AddCanvasNode { scene_id, node })
            .unwrap();
        project
            .apply_change(&Change::SetCanvasKeyframe {
                scene_id,
                node_id,
                keyframe: CanvasKeyframe {
                    at: whole_seconds(4),
                    property: MotionProperty::Y,
                    value: 220.0,
                    interpolation: MotionInterpolation::EaseInOut,
                },
            })
            .unwrap();

        let error = project
            .apply_change(&Change::SetSceneDuration {
                scene_id,
                duration: whole_seconds(4),
            })
            .unwrap_err();
        assert!(matches!(error, DomainError::Invalid(_)));
        assert_eq!(project.scenes[0].duration, whole_seconds(5));
    }

    #[test]
    fn scene_beats_upsert_sort_remove_and_stay_inside_scene_bounds() {
        let mut project = Project::new("Scene beats").unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "Scene".into(),
                objective: "Edit beats".into(),
                duration_seconds: 5,
            })
            .unwrap();
        let scene_id = project.scenes[0].id;
        let late_id = Uuid::now_v7();
        let early_id = Uuid::now_v7();

        project
            .apply_change(&Change::UpsertSceneBeat {
                scene_id,
                beat: Beat {
                    id: late_id,
                    label: "Late".into(),
                    objective: "Close".into(),
                    start: whole_seconds(3),
                    duration: whole_seconds(2),
                },
            })
            .unwrap();
        project
            .apply_change(&Change::UpsertSceneBeat {
                scene_id,
                beat: Beat {
                    id: early_id,
                    label: "Early".into(),
                    objective: "Open".into(),
                    start: RationalTime::ZERO,
                    duration: whole_seconds(2),
                },
            })
            .unwrap();

        assert_eq!(
            project.scenes[0]
                .beats
                .iter()
                .map(|beat| beat.id)
                .collect::<Vec<_>>(),
            vec![early_id, late_id]
        );

        project
            .apply_change(&Change::UpsertSceneBeat {
                scene_id,
                beat: Beat {
                    id: late_id,
                    label: "Late revised".into(),
                    objective: "Close precisely".into(),
                    start: whole_seconds(2),
                    duration: whole_seconds(3),
                },
            })
            .unwrap();
        assert_eq!(project.scenes[0].beats[1].label, "Late revised");

        let outside = project
            .apply_change(&Change::UpsertSceneBeat {
                scene_id,
                beat: Beat {
                    id: Uuid::now_v7(),
                    label: "Outside".into(),
                    objective: "Invalid".into(),
                    start: whole_seconds(4),
                    duration: whole_seconds(2),
                },
            })
            .unwrap_err();
        assert!(matches!(outside, DomainError::Invalid(_)));
        assert_eq!(project.scenes[0].beats.len(), 2);

        project
            .apply_change(&Change::RemoveSceneBeat {
                scene_id,
                beat_id: early_id,
            })
            .unwrap();
        assert_eq!(project.scenes[0].beats.len(), 1);
        assert_eq!(project.scenes[0].beats[0].id, late_id);
    }

    #[test]
    fn scene_beat_timing_respects_locks_and_duration_changes() {
        let mut project = Project::new("Scene beat locks").unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "Scene".into(),
                objective: "Edit beats".into(),
                duration_seconds: 5,
            })
            .unwrap();
        let scene_id = project.scenes[0].id;
        let beat_id = Uuid::now_v7();
        project
            .apply_change(&Change::UpsertSceneBeat {
                scene_id,
                beat: Beat {
                    id: beat_id,
                    label: "Ending".into(),
                    objective: "Hold the ending".into(),
                    start: whole_seconds(3),
                    duration: whole_seconds(2),
                },
            })
            .unwrap();

        let duration_error = project
            .apply_change(&Change::SetSceneDuration {
                scene_id,
                duration: whole_seconds(4),
            })
            .unwrap_err();
        assert!(matches!(duration_error, DomainError::Invalid(_)));
        assert_eq!(project.scenes[0].duration, whole_seconds(5));

        project
            .apply_change(&Change::SetLock {
                resource: format!("scene:{scene_id}"),
                kind: LockKind::Timing,
                note: "Timing approved".into(),
            })
            .unwrap();
        let locked = project
            .apply_change(&Change::RemoveSceneBeat { scene_id, beat_id })
            .unwrap_err();
        assert!(matches!(locked, DomainError::Locked(_)));
        assert_eq!(project.scenes[0].beats.len(), 1);
    }

    #[test]
    fn asset_registration_validates_digest_and_protects_references() {
        let mut project = Project::new("Assets").unwrap();
        let asset_id = Uuid::now_v7();
        project
            .apply_change(&Change::AddAsset {
                asset: Asset {
                    id: asset_id,
                    name: "voice.wav".into(),
                    media_type: "audio/wav".into(),
                    content_sha256: Some("ab".repeat(32)),
                    source_revision: Some("import-r1".into()),
                },
            })
            .unwrap();
        project
            .apply_change(&Change::AddClaim {
                text: "Claim".into(),
                source: Some(SourceReference::Asset { asset_id }),
                context: "asset-backed".into(),
                source_revision: None,
            })
            .unwrap();
        let error = project
            .apply_change(&Change::RemoveAsset { asset_id })
            .unwrap_err();
        assert!(matches!(error, DomainError::Invalid(_)));

        let invalid = Change::AddAsset {
            asset: Asset {
                id: Uuid::now_v7(),
                name: "bad.bin".into(),
                media_type: "application/octet-stream".into(),
                content_sha256: Some("NOT-A-DIGEST".into()),
                source_revision: None,
            },
        };
        assert!(matches!(
            project.apply_change(&invalid),
            Err(DomainError::Invalid(_))
        ));
    }

    #[test]
    fn duration_change_ripples_following_scene_starts() {
        let mut project = Project::new("Ripple").unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "A".into(),
                objective: "a".into(),
                duration_seconds: 4,
            })
            .unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "B".into(),
                objective: "b".into(),
                duration_seconds: 6,
            })
            .unwrap();
        let first = project.scenes[0].id;
        project
            .apply_change(&Change::SetSceneDuration {
                scene_id: first,
                duration: whole_seconds(7),
            })
            .unwrap();
        assert_eq!(project.scenes[0].duration, whole_seconds(7));
        assert_eq!(project.scenes[1].start, whole_seconds(7));
    }
}
