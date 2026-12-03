use crate::{AlignmentEvidence, DeliverableProfile, DomainError, Project, RationalTime, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use uuid::Uuid;

pub const MAX_DELIVERABLE_PROFILES: usize = 128;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum CaptionFormat {
    #[default]
    WebVtt,
    #[serde(rename = "srt")]
    SubRip,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum VideoCodec {
    #[default]
    H264,
    Hevc,
    #[serde(rename = "prores_422_hq")]
    ProRes422Hq,
    Vp9,
    Av1,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum AudioCodec {
    #[default]
    Aac,
    PcmS16Le,
    Opus,
}

pub const fn default_audio_sample_rate_hz() -> u32 {
    48_000
}

pub const fn default_frame_rate() -> RationalTime {
    RationalTime { num: 30, den: 1 }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum FramingStrategy {
    #[default]
    Replan,
    Crop,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum OutputColorSpace {
    #[default]
    Rec709,
    DisplayP3,
    Rec2020,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum OutputContainer {
    #[default]
    Mp4,
    Mov,
    Webm,
    Mkv,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VariantDependencyFingerprint {
    pub profile_id: Uuid,
    pub project_generation: Uuid,
    pub project_revision: u64,
    pub frame_inputs_sha256: String,
    pub caption_inputs_sha256: String,
    pub audio_inputs_sha256: String,
    pub master_inputs_sha256: String,
    pub profile_sha256: String,
}

impl DeliverableProfile {
    pub(crate) fn validate(&self) -> Result<()> {
        if self.name.trim().is_empty() || self.name.len() > 160 {
            return Err(DomainError::Invalid(
                "deliverable profile name is out of bounds".into(),
            ));
        }
        if self.width == 0 || self.height == 0 || self.width > 16_384 || self.height > 16_384 {
            return Err(DomainError::Invalid(
                "deliverable dimensions are out of bounds".into(),
            ));
        }
        if self.language.trim().is_empty() || self.language.len() > 64 {
            return Err(DomainError::Invalid(
                "deliverable language is out of bounds".into(),
            ));
        }
        if !matches!(self.audio_sample_rate_hz, 44_100 | 48_000 | 96_000) {
            return Err(DomainError::Invalid(
                "deliverable audio sample rate is unsupported".into(),
            ));
        }
        for (label, value) in [
            ("brand profile", self.brand_profile.as_deref()),
            ("cut label", self.cut_label.as_deref()),
        ] {
            if value.is_some_and(|value| value.trim().is_empty() || value.len() > 256) {
                return Err(DomainError::Invalid(format!(
                    "deliverable {label} is out of bounds"
                )));
            }
        }
        if self.frame_rate.validate().is_err()
            || self.frame_rate.num <= 0
            || i128::from(self.frame_rate.num) > i128::from(self.frame_rate.den) * 240
        {
            return Err(DomainError::Invalid(
                "deliverable frame rate is outside supported bounds".into(),
            ));
        }
        if self.parent_profile_id == Some(self.id) {
            return Err(DomainError::Invalid(
                "deliverable profile cannot derive from itself".into(),
            ));
        }
        if self.parent_profile_id.is_some() != self.source_revision.is_some() {
            return Err(DomainError::Invalid(
                "derived deliverable profiles require both parent and source revision".into(),
            ));
        }
        if self.parent_profile_id.is_some() && self.adaptation_notes.is_empty() {
            return Err(DomainError::Invalid(
                "derived deliverable profile requires at least one adaptation note".into(),
            ));
        }
        if self.framing_strategy == FramingStrategy::Crop && !self.crop_approved {
            return Err(DomainError::Invalid(
                "crop framing requires explicit approval".into(),
            ));
        }
        if self.text_overrides.len() > 4_096
            || self.included_scene_ids.len() > 4_096
            || self.protected_scene_ids.len() > 4_096
            || self.adaptation_notes.len() > 64
        {
            return Err(DomainError::Invalid(
                "deliverable variant metadata collection is too large".into(),
            ));
        }
        if self
            .text_overrides
            .values()
            .any(|value| value.trim().is_empty() || value.len() > 16_384)
        {
            return Err(DomainError::Invalid(
                "localized text override is out of bounds".into(),
            ));
        }
        for (node_id, runs) in &self.text_run_overrides {
            let copy = self.text_overrides.get(node_id).ok_or_else(|| {
                DomainError::Invalid(
                    "Delivery inline formatting requires explicit local text".into(),
                )
            })?;
            let style = crate::NodeStyle {
                text_runs: runs.clone(),
                ..Default::default()
            };
            style.validate()?;
            style.validate_text_run_source("text", Some(copy))?;
        }
        if self
            .adaptation_notes
            .iter()
            .any(|value| value.trim().is_empty() || value.len() > 1_000)
        {
            return Err(DomainError::Invalid(
                "deliverable adaptation note is out of bounds".into(),
            ));
        }
        let included: HashSet<_> = self.included_scene_ids.iter().copied().collect();
        if included.len() != self.included_scene_ids.len() {
            return Err(DomainError::Invalid(
                "deliverable cut contains duplicate scene ids".into(),
            ));
        }
        let protected: HashSet<_> = self.protected_scene_ids.iter().copied().collect();
        if protected.len() != self.protected_scene_ids.len() {
            return Err(DomainError::Invalid(
                "deliverable protected-scene list contains duplicates".into(),
            ));
        }
        Ok(())
    }
}

pub(crate) fn validate_deliverables(profiles: &[DeliverableProfile]) -> Result<()> {
    if profiles.is_empty() || profiles.len() > MAX_DELIVERABLE_PROFILES {
        return Err(DomainError::Invalid(
            "deliverable profile collection is out of bounds".into(),
        ));
    }
    let mut ids = HashSet::new();
    let mut names = HashSet::new();
    for profile in profiles {
        profile.validate()?;
        if !ids.insert(profile.id) {
            return Err(DomainError::Invalid(
                "duplicate deliverable profile id".into(),
            ));
        }
        if !names.insert(profile.name.trim().to_lowercase()) {
            return Err(DomainError::Invalid(
                "duplicate deliverable profile name".into(),
            ));
        }
    }
    Ok(())
}

/// Delivery-local copy cannot replace independently bound source values or
/// the original attached component's evidence-status wording. Historical
/// profiles remain readable; a stale override is a conflict on save/render,
/// not an instruction to rewrite a measured datum or erase an old project.
pub fn protected_delivery_text<'a>(
    project: &'a Project,
    scene: &'a crate::Scene,
    node_id: Uuid,
) -> Option<(&'a str, &'static str)> {
    if project
        .production_design
        .capture_boards
        .iter()
        .any(|board| board.scene_id == scene.id)
        && let Some(text) = scene
            .nodes
            .iter()
            .find(|node| node.id == node_id && node.kind == "text")
            .and_then(|node| node.text.as_deref())
    {
        return Some((
            text,
            "Capture board source labels and synthetic disclosure must retain exact wording",
        ));
    }
    let hero = project
        .production_design
        .heroes
        .iter()
        .find(|hero| hero.scene_id == scene.id);
    if let Some(hero) = hero
        && matches!(
            hero.config.layout,
            crate::HeroLayout::MetricEvidence
                | crate::HeroLayout::StepSequence
                | crate::HeroLayout::ContrastComparison
                | crate::HeroLayout::EditorialQuote
        )
        && node_id == crate::hero_node_id(hero.id, "disclosure")
    {
        return hero
            .baseline
            .iter()
            .find(|node| node.id == node_id)
            .and_then(|node| node.text.as_deref())
            .map(|text| {
                (
                    text,
                    "Attached component evidence disclosure must retain its original wording",
                )
            });
    }
    if let Some(binding) = project
        .production_design
        .measured_bindings
        .iter()
        .find(|binding| binding.scene_id == scene.id && binding.node_id == node_id)
        && let crate::MeasuredOutput::Text { value } = &binding.baseline
    {
        return Some((
            value.as_str(),
            "Measured text must retain its bound value and units",
        ));
    }
    if let Some(hero) = hero
        && hero.config.layout == crate::HeroLayout::StepSequence
        && node_id == crate::hero_node_id(hero.id, "wordmark")
    {
        return scene
            .nodes
            .iter()
            .find(|node| node.id == node_id)
            .and_then(|node| node.text.as_deref())
            .map(|text| {
                (
                    text,
                    "Step index must retain the current authored sequence label",
                )
            });
    }
    None
}

/// Read-only scoped admission used by both the saved profile write and native
/// output projection. An explicit identical value is allowed for localized
/// derivatives; absence continues to inherit the current source.
pub fn validate_delivery_text_sources_for_scene(
    project: &Project,
    scene: &crate::Scene,
    profile: &DeliverableProfile,
) -> Result<()> {
    if let Some(hero) = project
        .production_design
        .heroes
        .iter()
        .find(|hero| hero.scene_id == scene.id)
        && matches!(
            hero.config.layout,
            crate::HeroLayout::MetricEvidence
                | crate::HeroLayout::StepSequence
                | crate::HeroLayout::ContrastComparison
                | crate::HeroLayout::EditorialQuote
        )
    {
        let id = crate::hero_node_id(hero.id, "disclosure");
        let expected = hero.baseline.iter().find(|node| node.id == id);
        let actual = scene.nodes.iter().find(|node| node.id == id);
        if !matches!((expected, actual), (Some(base), Some(node)) if {
            let mut normalized = node.clone();
            normalized.property_locks = base.property_locks.clone();
            base.kind == "text" && normalized == *base
        }) {
            return Err(DomainError::Invalid("Attached component evidence disclosure differs from its original source; restore it or explicitly detach before output".into()));
        }
    }
    for node in &scene.nodes {
        if scene.renderer != crate::RendererKind::MotionCanvas
            && profile
                .text_run_overrides
                .get(&node.id)
                .is_some_and(|runs| !runs.is_empty())
        {
            return Err(DomainError::Invalid(
                "Delivery inline formatting requires Motion Canvas".into(),
            ));
        }
        if let Some(raw) = profile.text_overrides.get(&node.id)
            && let Some((expected, reason)) = protected_delivery_text(project, scene, node.id)
            && raw != expected
        {
            return Err(DomainError::Invalid(format!(
                "{reason}: {}. Restore the exact source wording or detach the binding before authoring a replacement.",
                node.name
            )));
        }
    }
    Ok(())
}

/// Reject a cut only when all known realizations of a protected beat are omitted.
pub fn validate_protected_narrative_cut(
    narrative: &crate::Narrative,
    profile: &DeliverableProfile,
) -> Result<()> {
    let Some(editing) = &narrative.editing else {
        return Ok(());
    };
    if profile.included_scene_ids.is_empty() || narrative.protected_sections.is_empty() {
        return Ok(());
    }
    let included: HashSet<_> = profile.included_scene_ids.iter().copied().collect();
    let mut bound = HashSet::new();
    let mut retained = HashSet::new();
    for binding in &editing.bindings {
        bound.insert(binding.beat_id);
        if included.contains(&binding.target.scene_id()) {
            retained.insert(binding.beat_id);
        }
    }
    if let Some(section) = narrative
        .protected_sections
        .iter()
        .find(|section| bound.contains(&section.beat_id) && !retained.contains(&section.beat_id))
    {
        return Err(DomainError::Locked(format!(
            "this cut omits every scene bound to protected narrative beat {}",
            section.beat_id
        )));
    }
    Ok(())
}

/// Qualify a new use of a cut against its protected editorial bindings.
pub fn validate_authored_narrative_cut(
    narrative: &crate::Narrative,
    scenes: &[crate::Scene],
    profile: &DeliverableProfile,
) -> Result<()> {
    validate_protected_narrative_cut(narrative, profile)?;
    if let Some(relation) = crate::narrative_editing::reversed_protected_cut_relation(
        narrative,
        scenes,
        &profile.included_scene_ids,
    )? {
        return Err(DomainError::Locked(format!(
            "A protected narrative premise follows its dependent beat in this cut (relation {}).",
            relation.id
        )));
    }
    Ok(())
}

pub fn validate_delivery_text_sources(
    project: &Project,
    profile: &DeliverableProfile,
) -> Result<()> {
    for scene in &project.scenes {
        if profile.included_scene_ids.is_empty() || profile.included_scene_ids.contains(&scene.id) {
            validate_delivery_text_sources_for_scene(project, scene, profile)?;
        }
    }
    Ok(())
}

pub(crate) fn validate_deliverable_context(project: &Project) -> Result<()> {
    let profile_ids: HashSet<_> = project
        .deliverables
        .iter()
        .map(|profile| profile.id)
        .collect();
    let scene_ids: HashSet<_> = project.scenes.iter().map(|scene| scene.id).collect();
    let voice_ids: HashSet<_> = project
        .audio
        .voice_tracks
        .iter()
        .map(|track| track.id)
        .collect();
    let all_text_node_ids: HashSet<_> = project
        .scenes
        .iter()
        .flat_map(|scene| scene.nodes.iter())
        .filter(|node| node.kind == "text")
        .map(|node| node.id)
        .collect();

    for profile in &project.deliverables {
        if profile
            .source_revision
            .is_some_and(|revision| revision > project.revision)
        {
            return Err(DomainError::Invalid(
                "deliverable source revision is newer than project state".into(),
            ));
        }
        if let Some(parent_id) = profile.parent_profile_id {
            let parent = project
                .deliverables
                .iter()
                .find(|candidate| candidate.id == parent_id)
                .ok_or_else(|| {
                    DomainError::Invalid("deliverable parent profile does not exist".into())
                })?;
            if profile.language != parent.language {
                if parent.voice_track_id.is_some()
                    && profile.voice_track_id == parent.voice_track_id
                {
                    return Err(DomainError::Invalid(
                        "localized deliverable cannot reuse the parent language voice track".into(),
                    ));
                }
                let localized_scene_ids: HashSet<_> = if profile.included_scene_ids.is_empty() {
                    scene_ids.clone()
                } else {
                    profile.included_scene_ids.iter().copied().collect()
                };
                let localized_text_node_ids = project
                    .scenes
                    .iter()
                    .filter(|scene| localized_scene_ids.contains(&scene.id))
                    .flat_map(|scene| scene.nodes.iter())
                    .filter(|node| node.kind == "text")
                    .map(|node| node.id)
                    .collect::<Vec<_>>();
                if localized_text_node_ids
                    .iter()
                    .any(|node_id| !profile.text_overrides.contains_key(node_id))
                {
                    return Err(DomainError::Invalid(
                        "localized deliverable requires explicit text for every canvas text node in its cut"
                            .into(),
                    ));
                }
                if profile.timing_locked {
                    match (parent.voice_track_id, profile.voice_track_id) {
                        (Some(parent_track_id), Some(localized_track_id)) => {
                            let parent_track = project
                                .audio
                                .voice_tracks
                                .iter()
                                .find(|track| track.id == parent_track_id)
                                .ok_or_else(|| {
                                    DomainError::Invalid(
                                        "deliverable parent voice track does not exist".into(),
                                    )
                                })?;
                            let localized_track = project
                                .audio
                                .voice_tracks
                                .iter()
                                .find(|track| track.id == localized_track_id)
                                .ok_or_else(|| {
                                    DomainError::Invalid(
                                        "deliverable voice track does not exist".into(),
                                    )
                                })?;
                            if parent_track.measured_duration != localized_track.measured_duration {
                                return Err(DomainError::Invalid(
                                    "localized deliverable cannot keep source timing when measured voice duration changes; re-time the variant or disable timing lock".into(),
                                ));
                            }
                        }
                        (Some(_), None) => {
                            return Err(DomainError::Invalid(
                                "localized deliverable with locked timing requires an explicit locale voice track".into(),
                            ));
                        }
                        _ => {}
                    }
                }
            }
        }
        if profile
            .voice_track_id
            .is_some_and(|track_id| !voice_ids.contains(&track_id))
        {
            return Err(DomainError::Invalid(
                "deliverable voice track does not exist".into(),
            ));
        }
        if profile
            .text_overrides
            .keys()
            .any(|node_id| !all_text_node_ids.contains(node_id))
        {
            return Err(DomainError::Invalid(
                "deliverable text override targets an unknown text node".into(),
            ));
        }

        if !profile.text_run_overrides.is_empty() {
            for scene in &project.scenes {
                for node in &scene.nodes {
                    if profile.text_run_overrides.contains_key(&node.id)
                        && protected_delivery_text(project, scene, node.id).is_some()
                    {
                        return Err(DomainError::Invalid(
                            "Delivery inline formatting cannot replace protected source formatting"
                                .into(),
                        ));
                    }
                }
            }
        }

        let mut last_position = None;
        for scene_id in &profile.included_scene_ids {
            let position = project
                .scenes
                .iter()
                .position(|scene| scene.id == *scene_id)
                .ok_or_else(|| {
                    DomainError::Invalid("deliverable cut references an unknown scene".into())
                })?;
            if last_position.is_some_and(|last| position <= last) {
                return Err(DomainError::Invalid(
                    "deliverable cut must preserve approved project scene order".into(),
                ));
            }
            last_position = Some(position);
        }
        for scene_id in &profile.protected_scene_ids {
            if !scene_ids.contains(scene_id) {
                return Err(DomainError::Invalid(
                    "deliverable protected scene does not exist".into(),
                ));
            }
            if !profile.included_scene_ids.is_empty()
                && !profile.included_scene_ids.contains(scene_id)
            {
                return Err(DomainError::Invalid(
                    "deliverable cut cannot omit a protected narrative scene".into(),
                ));
            }
        }

        let mut seen = HashSet::new();
        let mut cursor = profile.parent_profile_id;
        while let Some(parent_id) = cursor {
            if !profile_ids.contains(&parent_id) || !seen.insert(parent_id) {
                return Err(DomainError::Invalid(
                    "deliverable profile lineage contains a cycle".into(),
                ));
            }
            cursor = project
                .deliverables
                .iter()
                .find(|candidate| candidate.id == parent_id)
                .and_then(|candidate| candidate.parent_profile_id);
        }
    }
    Ok(())
}

fn rational_cmp(left: RationalTime, right: RationalTime) -> std::cmp::Ordering {
    let left_scaled = i128::from(left.num) * i128::from(right.den);
    let right_scaled = i128::from(right.num) * i128::from(left.den);
    left_scaled.cmp(&right_scaled)
}

/// Check the current delivery target before native dispatch or artifact reuse.
/// Structural validation remains read-compatible with historical drafts; this
/// boundary does not relabel, repair, or infer the language of their media.
pub fn validate_deliverable_voice_authority(project: &Project, profile_id: Uuid) -> Result<()> {
    project.validate()?;
    let profile = project
        .deliverables
        .iter()
        .find(|candidate| candidate.id == profile_id)
        .ok_or_else(|| DomainError::NotFound(format!("deliverable:{profile_id}")))?;
    validate_localized_voice_authority(project, profile)
}

pub(crate) fn validate_localized_voice_authority(
    project: &Project,
    profile: &DeliverableProfile,
) -> Result<()> {
    validate_localized_voice_authority_for_state(&project.audio, &project.deliverables, profile)
}

pub(crate) fn validate_localized_voice_authority_for_state(
    audio: &crate::AudioState,
    deliverables: &[DeliverableProfile],
    profile: &DeliverableProfile,
) -> Result<()> {
    let Some(parent_id) = profile.parent_profile_id else {
        return Ok(());
    };
    let parent = deliverables
        .iter()
        .find(|candidate| candidate.id == parent_id)
        .ok_or_else(|| DomainError::Invalid("deliverable parent profile does not exist".into()))?;
    if profile.language == parent.language {
        return Ok(());
    }

    let mut transcript_tracks = audio
        .transcript
        .iter()
        .map(|segment| segment.voice_track_id);
    let first_transcript_track = transcript_tracks.next();
    let sole_transcript_track =
        first_transcript_track.filter(|first| transcript_tracks.all(|track_id| track_id == *first));
    let parent_voice_id = parent
        .voice_track_id
        .or(audio.active_voice_track_id)
        .or(sole_transcript_track);
    if profile.voice_track_id.is_none()
        && (parent_voice_id.is_some() || !audio.transcript.is_empty())
    {
        return Err(DomainError::Invalid(
            "localized deliverable requires an explicit locale voice track".into(),
        ));
    }
    // Audio uses the active voice while implicit captions use their unique
    // transcript source. Neither may silently override a different authority.
    if parent.voice_track_id.is_none()
        && matches!(
            (audio.active_voice_track_id, sole_transcript_track),
            (Some(audio), Some(captions)) if audio != captions
        )
    {
        return Err(DomainError::Invalid(
            "localized deliverable requires an explicit parent voice selection when source audio and captions differ".into(),
        ));
    }
    if parent_voice_id.is_some() && profile.voice_track_id == parent_voice_id {
        return Err(DomainError::Invalid(
            "localized deliverable cannot reuse the parent language voice track".into(),
        ));
    }
    if !profile.timing_locked {
        return Ok(());
    }
    match (parent_voice_id, profile.voice_track_id) {
        (Some(parent_track_id), Some(localized_track_id)) => {
            let track = |id| {
                audio
                    .voice_tracks
                    .iter()
                    .find(|track| track.id == id)
                    .ok_or_else(|| {
                        DomainError::Invalid("deliverable voice track does not exist".into())
                    })
            };
            if track(parent_track_id)?.measured_duration
                != track(localized_track_id)?.measured_duration
            {
                return Err(DomainError::Invalid(
                    "localized deliverable cannot keep source timing when measured voice duration changes; re-time the variant or disable timing lock".into(),
                ));
            }
        }
        (None, Some(_)) if !audio.transcript.is_empty() => {
            return Err(DomainError::Invalid(
                "localized deliverable with locked timing requires an explicit parent voice selection".into(),
            ));
        }
        _ => {}
    }
    Ok(())
}

/// The same authored selection used by variants, captions and native Film:
/// an empty selection means all scenes in project order; otherwise preserve
/// the exact listed order. This helper never sorts, trims or invents a cut.
pub(crate) fn scenes_for_profile<'a>(
    scenes: &'a [crate::Scene],
    profile: &DeliverableProfile,
) -> Result<Vec<&'a crate::Scene>> {
    if profile.included_scene_ids.is_empty() {
        return Ok(scenes.iter().collect());
    }
    let mut seen = HashSet::new();
    profile
        .included_scene_ids
        .iter()
        .map(|scene_id| {
            if !seen.insert(*scene_id) {
                return Err(DomainError::Invalid(
                    "deliverable cut contains duplicate scene ids".into(),
                ));
            }
            scenes
                .iter()
                .find(|scene| scene.id == *scene_id)
                .ok_or_else(|| {
                    DomainError::Invalid("deliverable cut references an unknown scene".into())
                })
        })
        .collect()
}

pub(crate) fn editorial_matches_full_cut(scenes: &[crate::Scene]) -> bool {
    let mut cursor = RationalTime::ZERO;
    for scene in scenes {
        if scene.start != cursor {
            return false;
        }
        let Ok(end) = cursor.checked_add(scene.duration) else {
            return false;
        };
        cursor = end;
    }
    true
}

pub fn transcript_for_profile(
    project: &Project,
    profile: &DeliverableProfile,
) -> Result<Vec<crate::TranscriptSegment>> {
    validate_localized_voice_authority(project, profile)?;
    if project.audio.transcript.is_empty() {
        return Err(DomainError::Invalid(
            "caption export requires transcript segments".into(),
        ));
    }
    let mut segments = if let Some(track_id) = profile.voice_track_id {
        let selected = project
            .audio
            .transcript
            .iter()
            .filter(|segment| segment.voice_track_id == track_id)
            .cloned()
            .collect::<Vec<_>>();
        if selected.is_empty() {
            return Err(DomainError::Invalid(
                "deliverable voice track has no transcript timing evidence".into(),
            ));
        }
        selected
    } else {
        let tracks = project
            .audio
            .transcript
            .iter()
            .map(|segment| segment.voice_track_id)
            .collect::<HashSet<_>>();
        if tracks.len() > 1 {
            return Err(DomainError::Invalid(
                "caption export is ambiguous; select the deliverable voice track".into(),
            ));
        }
        project.audio.transcript.clone()
    };
    if segments
        .iter()
        .any(|segment| matches!(segment.alignment, AlignmentEvidence::Unknown))
    {
        return Err(DomainError::Invalid(
            "caption export requires known transcript timing evidence".into(),
        ));
    }
    if profile.captions {
        // A measured cue from another take cannot locate speech on this source,
        // including when its nominal times would fall outside the selected cut.
        let selected_voice_sha256 = segments
            .first()
            .and_then(|segment| {
                project
                    .audio
                    .voice_tracks
                    .iter()
                    .find(|track| track.id == segment.voice_track_id)
            })
            .map(|track| track.source_sha256.as_str());
        if segments.iter().any(|segment| {
            matches!(
                &segment.alignment,
                AlignmentEvidence::Measured { source_sha256, .. }
                    if Some(source_sha256.as_str()) != selected_voice_sha256
            )
        }) {
            return Err(DomainError::Invalid(
                "Measured caption alignment must match the selected voice source digest".into(),
            ));
        }
    }
    segments.sort_by(|left, right| {
        rational_cmp(left.start, right.start)
            .then(rational_cmp(left.end, right.end))
            .then(left.id.cmp(&right.id))
    });

    // A complete explicit selection keeps the original clock. With captions
    // disabled, retain cross-scene voice windows exactly instead of applying
    // the scene-local reflow needed by a partial or captioned cut.
    let unchanged_full_cut = !profile.captions
        && !profile.burn_in_captions
        && profile
            .included_scene_ids
            .iter()
            .copied()
            .eq(project.scenes.iter().map(|scene| scene.id));
    // Caption delivery follows the same compacted clock as Film. A continuous
    // implicit full cut still keeps its original authored cue timings.
    let keep_implicit_clock = profile.included_scene_ids.is_empty()
        && (!profile.captions || editorial_matches_full_cut(&project.scenes));
    if keep_implicit_clock || unchanged_full_cut {
        return Ok(segments);
    }

    let mut output = Vec::new();
    let mut cursor = RationalTime::ZERO;
    for scene in scenes_for_profile(&project.scenes, profile)? {
        let scene_end = scene.start.checked_add(scene.duration).map_err(|_| {
            DomainError::Invalid("scene end overflowed during caption reflow".into())
        })?;

        for segment in &segments {
            let overlaps = rational_cmp(segment.start, scene_end).is_lt()
                && rational_cmp(segment.end, scene.start).is_gt();
            let contained = !rational_cmp(segment.start, scene.start).is_lt()
                && !rational_cmp(segment.end, scene_end).is_gt();
            if overlaps && !contained {
                return Err(DomainError::Invalid(
                    "caption segment crosses a selected scene boundary; re-align transcript timing before exporting this cut".into(),
                ));
            }
            if contained {
                let local_start = segment.start.checked_sub(scene.start).map_err(|_| {
                    DomainError::Invalid("caption start underflowed during cut reflow".into())
                })?;
                let local_end = segment.end.checked_sub(scene.start).map_err(|_| {
                    DomainError::Invalid("caption end underflowed during cut reflow".into())
                })?;
                let mut rebased = segment.clone();
                rebased.start = cursor.checked_add(local_start).map_err(|_| {
                    DomainError::Invalid("caption start overflowed during cut reflow".into())
                })?;
                rebased.end = cursor.checked_add(local_end).map_err(|_| {
                    DomainError::Invalid("caption end overflowed during cut reflow".into())
                })?;
                output.push(rebased);
            }
        }
        cursor = cursor
            .checked_add(scene.duration)
            .map_err(|_| DomainError::Invalid("deliverable cut duration overflowed".into()))?;
    }
    Ok(output)
}

fn digest_json(value: serde_json::Value) -> Result<String> {
    let bytes = serde_json::to_vec(&value)
        .map_err(|_| DomainError::Invalid("variant dependency serialization failed".into()))?;
    Ok(hex::encode(Sha256::digest(bytes)))
}

pub fn variant_dependency_fingerprint(
    project: &Project,
    profile_id: Uuid,
) -> Result<VariantDependencyFingerprint> {
    project.validate()?;
    let profile = project
        .deliverables
        .iter()
        .find(|candidate| candidate.id == profile_id)
        .ok_or_else(|| DomainError::NotFound(format!("deliverable:{profile_id}")))?;
    validate_localized_voice_authority(project, profile)?;
    let recipe = project.production_design.delivery_recipes.get(&profile_id);
    let original_mix = recipe.and_then(|recipe| recipe.original_mix.as_ref());
    if let Some(binding) = recipe.and_then(crate::DeliveryRecipe::voice_cut_binding) {
        crate::resolve_original_voice_cut(project, profile, Some(binding))?;
    }
    // An explicitly bound voice is the delivery's source, independently of
    // the Audio workspace's active editorial take. Realization still requires
    // an explicit binding, reviewed timing and verified original PCM.

    let scenes = scenes_for_profile(&project.scenes, profile)?;
    let caption_segments = if project.audio.transcript.is_empty() {
        vec![]
    } else {
        transcript_for_profile(project, profile)?
    };
    let frame_node_ids = scenes
        .iter()
        .flat_map(|scene| scene.nodes.iter())
        .map(|node| node.id)
        .collect::<HashSet<_>>();
    let frame_text_overrides = profile
        .text_overrides
        .iter()
        .filter(|(node_id, _)| frame_node_ids.contains(node_id))
        .map(|(node_id, text)| (*node_id, text.clone()))
        .collect::<std::collections::BTreeMap<_, _>>();
    let selected_voice_id = profile
        .voice_track_id
        .or(project.audio.active_voice_track_id);
    let selected_voice = selected_voice_id.and_then(|track_id| {
        project
            .audio
            .voice_tracks
            .iter()
            .find(|track| track.id == track_id)
    });

    let mut frame_inputs = serde_json::json!({
        "width": profile.width,
        "height": profile.height,
        "frame_rate": profile.frame_rate,
        "color_space": profile.color_space,
        "framing_strategy": profile.framing_strategy,
        "brand_profile": &profile.brand_profile,
        "scenes": scenes,
        "visual_language": &project.visual_language,
        "text_overrides": frame_text_overrides,
        "burn_in_captions": profile.burn_in_captions,
        "burn_in_transcript": if profile.burn_in_captions {
            serde_json::to_value(&caption_segments).unwrap_or(serde_json::Value::Null)
        } else {
            serde_json::Value::Null
        }
    });
    if scenes.iter().any(|scene| {
        scene.renderer == crate::RendererKind::MotionCanvas
            && (scene.nodes.iter().any(|node| node.kind == "text")
                || (profile.burn_in_captions && !caption_segments.is_empty()))
    }) {
        // Film binds the delivery locale on native text and burned caption
        // subjects. Sidecars carry their locale in the caption fingerprint.
        frame_inputs["motion_canvas_text_locale"] = serde_json::json!(profile.language);
    }
    let frame_run_overrides = profile
        .text_run_overrides
        .iter()
        .filter(|(node_id, _)| frame_node_ids.contains(node_id))
        .collect::<std::collections::BTreeMap<_, _>>();
    if !frame_run_overrides.is_empty() {
        frame_inputs["text_run_overrides"] =
            serde_json::to_value(frame_run_overrides).map_err(|_| {
                DomainError::Invalid("Delivery inline formatting serialization failed".into())
            })?;
    }
    if let Some(recipe) = recipe {
        let scene_ids = scenes.iter().map(|scene| scene.id).collect();
        let intents = recipe.consumed_scene_intents(&scene_ids);
        if !intents.is_empty() {
            frame_inputs["delivery_scene_intents"] = serde_json::to_value(intents)
                .map_err(|_| DomainError::Invalid("delivery recipe serialization failed".into()))?;
        }
    }
    let mut cameras = project
        .production_design
        .camera_reframes
        .iter()
        .filter(|camera| scenes.iter().any(|scene| scene.id == camera.scene_id))
        .collect::<Vec<_>>();
    cameras.sort_by_key(|camera| camera.scene_id);
    if !cameras.is_empty() {
        frame_inputs["camera_reframes"] = serde_json::to_value(cameras)
            .map_err(|_| DomainError::Invalid("camera source serialization failed".into()))?;
    }
    let mut boards = project
        .production_design
        .capture_boards
        .iter()
        .filter(|board| scenes.iter().any(|scene| scene.id == board.scene_id))
        .collect::<Vec<_>>();
    boards.sort_by_key(|board| board.scene_id);
    if !boards.is_empty() {
        frame_inputs["capture_boards"] = serde_json::to_value(boards).map_err(|_| {
            DomainError::Invalid("capture board dependency serialization failed".into())
        })?;
    }
    let frame_inputs_sha256 = digest_json(frame_inputs)?;
    let caption_inputs_sha256 = digest_json(serde_json::json!({
        "language": &profile.language,
        "caption_format": profile.caption_format,
        "voice_track_id": profile.voice_track_id,
        "segments": caption_segments,
    }))?;
    let source_asset = |asset_id: Option<Uuid>| {
        asset_id.and_then(|id| {
            project
                .assets
                .iter()
                .find(|asset| asset.id == id)
                .map(|asset| {
                    serde_json::json!({
                        "asset_id": asset.id,
                        "content_sha256": asset.content_sha256,
                        "media_type": asset.media_type,
                    })
                })
        })
    };
    let mut audio_inputs = serde_json::json!({
        "audio_codec": profile.audio_codec,
        "sample_rate_hz": profile.audio_sample_rate_hz,
        "voice_track": selected_voice.map(|track| serde_json::json!({
            "id": track.id,
            "asset_id": track.asset_id,
            "sample_rate_hz": track.sample_rate_hz,
            "channels": track.channels,
            "measured_duration": track.measured_duration,
            "source_sha256": track.source_sha256,
        })),
        "voice_source": source_asset(selected_voice.map(|track| track.asset_id)),
        "mix": &project.audio.mix,
    });
    if let Some(binding) = recipe.and_then(|recipe| recipe.voice_only_cut_sha256.as_deref()) {
        audio_inputs["voice_only_cut_sha256"] = serde_json::json!(binding);
    }
    if let Some(mix) = original_mix {
        // Ducking consumes interval times and timing admission, not transcript
        // wording, speakers or another profile's authored recipe.
        let mut intervals = project
            .audio
            .transcript
            .iter()
            .filter(|segment| Some(segment.voice_track_id) == selected_voice_id)
            .collect::<Vec<_>>();
        intervals.sort_by(|left, right| {
            rational_cmp(left.start, right.start).then(rational_cmp(left.end, right.end))
        });
        let windows = intervals
            .into_iter()
            .map(|segment| {
                let reviewed = match &segment.alignment {
                    AlignmentEvidence::Manual => true,
                    AlignmentEvidence::Measured {
                        confidence_millis: Some(level),
                        ..
                    } => *level >= 800,
                    _ => false,
                };
                serde_json::json!({
                    "start": segment.start,
                    "end": segment.end,
                    "reviewed": reviewed,
                })
            })
            .collect::<Vec<_>>();
        audio_inputs["original_mix"] = serde_json::json!({
            "intent": mix,
            "music_source": source_asset(mix.music_asset_id),
            "sfx_source": source_asset(mix.sfx_asset_id),
            "voice_windows": windows,
        });
    }
    if !project.audio.sfx_cues.is_empty() {
        let schedule = project.validated_sfx_schedule_for_profile(profile_id)?;
        let consumed = schedule
            .iter()
            .map(|placement| {
                let cue = project
                    .audio
                    .sfx_cues
                    .iter()
                    .find(|cue| cue.id == placement.cue_id)
                    .expect("validated source placement");
                serde_json::json!({
                    "cue": cue,
                    "placement": placement,
                    "source": source_asset(Some(cue.source_asset_id)),
                })
            })
            .collect::<Vec<_>>();
        if !consumed.is_empty() {
            audio_inputs["semantic_sfx"] = serde_json::Value::Array(consumed);
        }
    }
    if let Some(targets) = recipe.and_then(|recipe| recipe.audio_targets.as_ref()) {
        audio_inputs["delivery_audio_targets"] = serde_json::to_value(targets).map_err(|_| {
            DomainError::Invalid("delivery audio target serialization failed".into())
        })?;
    }
    let audio_inputs_sha256 = digest_json(audio_inputs)?;
    let mut master_inputs = serde_json::json!({
        "frame_inputs_sha256": &frame_inputs_sha256,
        "audio_inputs_sha256": &audio_inputs_sha256,
        "video_codec": profile.video_codec,
        "audio_codec": profile.audio_codec,
        "sample_rate_hz": profile.audio_sample_rate_hz,
        "frame_rate": profile.frame_rate,
        "color_space": profile.color_space,
        "container": profile.container,
    });
    if let Some(dissolve) = recipe.and_then(|recipe| recipe.mlt_dissolve.as_ref()) {
        master_inputs["mlt_dissolve"] = serde_json::to_value(dissolve)
            .map_err(|_| DomainError::Invalid("delivery dissolve serialization failed".into()))?;
    }
    let master_inputs_sha256 = digest_json(master_inputs)?;
    let profile_sha256 =
        digest_json(serde_json::to_value(profile).map_err(|_| {
            DomainError::Invalid("deliverable profile serialization failed".into())
        })?)?;

    Ok(VariantDependencyFingerprint {
        profile_id,
        project_generation: project.generation,
        project_revision: project.revision,
        frame_inputs_sha256,
        caption_inputs_sha256,
        audio_inputs_sha256,
        master_inputs_sha256,
        profile_sha256,
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CaptionSidecar {
    pub profile_id: Uuid,
    pub format: CaptionFormat,
    pub cue_count: usize,
    pub body: String,
}

pub fn caption_sidecar(project: &Project, profile_id: Uuid) -> Result<CaptionSidecar> {
    project.validate()?;
    let profile = project
        .deliverables
        .iter()
        .find(|candidate| candidate.id == profile_id)
        .ok_or_else(|| DomainError::NotFound(format!("deliverable:{profile_id}")))?;
    validate_authored_narrative_cut(&project.narrative, &project.scenes, profile)?;
    validate_localized_voice_authority(project, profile)?;
    if !profile.captions {
        return Err(DomainError::Invalid(
            "captions are disabled for this deliverable profile".into(),
        ));
    }
    let segments = transcript_for_profile(project, profile)?;
    if segments.is_empty() {
        return Err(DomainError::Invalid(
            "The selected delivery cut contains no timed caption cues".into(),
        ));
    }
    if profile.caption_format == CaptionFormat::SubRip
        && segments.iter().any(|segment| !segment.emphasis.is_empty())
    {
        return Err(DomainError::Invalid("SubRip styling is not admitted for source-bound caption emphasis; choose WebVTT or explicitly remove emphasis".into()));
    }

    let mut body = String::new();
    if profile.caption_format == CaptionFormat::WebVtt {
        body.push_str("WEBVTT\n\n");
    }
    for (index, segment) in segments.iter().enumerate() {
        let start_ms = rational_milliseconds(segment.start, false)?;
        let mut end_ms = rational_milliseconds(segment.end, true)?;
        if end_ms <= start_ms {
            end_ms = start_ms + 1;
        }
        if profile.caption_format == CaptionFormat::SubRip {
            body.push_str(&(index + 1).to_string());
            body.push('\n');
        }
        body.push_str(&format_timestamp(
            start_ms,
            profile.caption_format == CaptionFormat::SubRip,
        ));
        body.push_str(" --> ");
        body.push_str(&format_timestamp(
            end_ms,
            profile.caption_format == CaptionFormat::SubRip,
        ));
        body.push('\n');
        if profile.caption_format == CaptionFormat::WebVtt {
            for (text, emphasized) in segment.caption_runs()? {
                let escaped = text
                    .replace(['\0', '\r'], "")
                    .replace('&', "&amp;")
                    .replace('<', "&lt;")
                    .replace('>', "&gt;");
                if emphasized {
                    body.push_str("<b>");
                }
                body.push_str(&escaped);
                if emphasized {
                    body.push_str("</b>");
                }
            }
        } else {
            let text = segment.text.replace(['\0', '\r'], "").trim().to_owned();
            body.push_str(&text);
        }
        body.push_str("\n\n");
    }

    Ok(CaptionSidecar {
        profile_id,
        format: profile.caption_format,
        cue_count: segments.len(),
        body,
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OtioInterchange {
    pub scene_count: usize,
    pub loss_report: Vec<String>,
    pub body: String,
}

pub fn otio_interchange(project: &Project) -> Result<OtioInterchange> {
    project.validate()?;
    const RATE: f64 = 24.0;

    let mut loss_report = vec![
        "Scene clips use MissingReference because Motionwright scenes do not imply a flattened media file.".to_string(),
        "Renderer-specific behavior is namespaced Motionwright metadata, not portable OTIO execution semantics.".to_string(),
    ];
    if project.scenes.iter().any(|scene| !scene.nodes.is_empty()) {
        loss_report.push(
            "Canvas node geometry, hierarchy, semantic relations and node property locks are not represented as standard OTIO edits."
                .into(),
        );
    }
    if !project.markers.is_empty() {
        loss_report.push(
            "Project markers are not exported in this conservative interchange profile.".into(),
        );
    }
    if !project.audio.transcript.is_empty() || !project.audio.cues.is_empty() {
        loss_report.push(
            "Transcript, alignment evidence, audio cues and mix intent remain in Motionwright; they are not flattened into OTIO audio tracks."
                .into(),
        );
    }
    if !project.reviews.is_empty() || !project.locks.is_empty() {
        loss_report.push(
            "Review state and project locks remain Motionwright-only workflow metadata.".into(),
        );
    }
    if project.branches.len() > 1 || !project.merges.is_empty() {
        loss_report
            .push("Branch and merge history are not encoded into the linear OTIO cut.".into());
    }
    if !project.assets.is_empty() {
        loss_report.push(
            "Project assets are not guessed onto scenes; explicit scene-to-media bindings are required before an ExternalReference can be truthful."
                .into(),
        );
    }

    let clips = project
        .scenes
        .iter()
        .map(|scene| {
            let duration_frames =
                (scene.duration.num as f64 / scene.duration.den as f64) * RATE;
            let renderer = serde_json::to_value(&scene.renderer)
                .unwrap_or_else(|_| serde_json::Value::String("unknown".into()));
            serde_json::json!({
                "OTIO_SCHEMA": "Clip.1",
                "effects": [],
                "markers": [],
                "enabled": true,
                "media_reference": {
                    "OTIO_SCHEMA": "MissingReference.1",
                    "available_range": serde_json::Value::Null,
                    "metadata": {},
                    "name": serde_json::Value::Null
                },
                "metadata": {
                    "motionwright": {
                        "scene_id": scene.id.to_string(),
                        "renderer": renderer,
                        "status": serde_json::to_value(&scene.status).unwrap_or(serde_json::Value::Null),
                        "objective": scene.objective,
                    }
                },
                "name": scene.name,
                "source_range": {
                    "OTIO_SCHEMA": "TimeRange.1",
                    "duration": {
                        "OTIO_SCHEMA": "RationalTime.1",
                        "rate": RATE,
                        "value": duration_frames
                    },
                    "start_time": {
                        "OTIO_SCHEMA": "RationalTime.1",
                        "rate": RATE,
                        "value": 0.0
                    }
                }
            })
        })
        .collect::<Vec<_>>();

    let timeline = serde_json::json!({
        "OTIO_SCHEMA": "Timeline.1",
        "metadata": {
            "motionwright": {
                "project_id": project.id.to_string(),
                "generation": project.generation.to_string(),
                "revision": project.revision,
                "export_profile": "conservative-cut-v1",
                "loss_report": loss_report.clone(),
            }
        },
        "name": project.title,
        "tracks": {
            "OTIO_SCHEMA": "Stack.1",
            "children": [{
                "OTIO_SCHEMA": "Track.1",
                "children": clips,
                "effects": [],
                "kind": "Video",
                "markers": [],
                "enabled": true,
                "metadata": {},
                "name": "Motionwright scenes",
                "source_range": serde_json::Value::Null
            }],
            "effects": [],
            "markers": [],
            "enabled": true,
            "metadata": {},
            "name": "tracks",
            "source_range": serde_json::Value::Null
        }
    });
    let body = serde_json::to_string_pretty(&timeline)
        .map_err(|_| DomainError::Invalid("OTIO serialization failed".into()))?;

    Ok(OtioInterchange {
        scene_count: project.scenes.len(),
        loss_report,
        body,
    })
}

fn rational_milliseconds(value: RationalTime, ceil: bool) -> Result<i128> {
    if value.num < 0 || value.den <= 0 {
        return Err(DomainError::Invalid(
            "caption timestamp is outside the non-negative time domain".into(),
        ));
    }
    let numerator = i128::from(value.num)
        .checked_mul(1_000)
        .ok_or_else(|| DomainError::Invalid("caption timestamp overflow".into()))?;
    let denominator = i128::from(value.den);
    let millis = if ceil {
        numerator
            .checked_add(denominator - 1)
            .ok_or_else(|| DomainError::Invalid("caption timestamp overflow".into()))?
            / denominator
    } else {
        numerator / denominator
    };
    Ok(millis)
}

fn format_timestamp(milliseconds: i128, comma: bool) -> String {
    let hours = milliseconds / 3_600_000;
    let minutes = (milliseconds / 60_000) % 60;
    let seconds = (milliseconds / 1_000) % 60;
    let millis = milliseconds % 1_000;
    let separator = if comma { ',' } else { '.' };
    format!("{hours:02}:{minutes:02}:{seconds:02}{separator}{millis:03}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Asset, Change, TranscriptSegment, VoiceTrack};
    use uuid::Uuid;

    fn fixture(alignment: AlignmentEvidence) -> Project {
        let mut project = Project::new("Delivery fixture").unwrap();
        let asset_id = Uuid::now_v7();
        let sha = "ab".repeat(32);
        project.assets.push(Asset {
            id: asset_id,
            name: "voice.wav".into(),
            media_type: "audio/wav".into(),
            content_sha256: Some(sha.clone()),
            source_revision: Some("fixture".into()),
        });
        let track_id = Uuid::now_v7();
        project.audio.voice_tracks.push(VoiceTrack {
            id: track_id,
            asset_id,
            label: "Voice".into(),
            sample_rate_hz: 48_000,
            channels: 2,
            measured_duration: RationalTime { num: 5, den: 1 },
            source_sha256: sha,
            loudness_lufs: None,
            true_peak_dbfs: None,
        });
        project.audio.transcript.push(TranscriptSegment {
            emphasis: Vec::new(),
            id: Uuid::now_v7(),
            voice_track_id: track_id,
            start: RationalTime { num: 1, den: 2 },
            end: RationalTime { num: 9, den: 4 },
            text: "Semantic edits remain editable.".into(),
            speaker: Some("Narrator".into()),
            alignment,
        });
        project
    }

    #[test]
    fn webvtt_uses_exact_rational_timestamps() {
        let project = fixture(AlignmentEvidence::Manual);
        let profile = project.deliverables[0].id;
        let sidecar = caption_sidecar(&project, profile).unwrap();
        assert_eq!(sidecar.cue_count, 1);
        assert_eq!(sidecar.format, CaptionFormat::WebVtt);
        assert!(sidecar.body.starts_with("WEBVTT\n\n"));
        assert!(sidecar.body.contains("00:00:00.500 --> 00:00:02.250"));
    }

    #[test]
    fn subrip_is_portable_and_numbered() {
        let mut project = fixture(AlignmentEvidence::Manual);
        project.audio.transcript[0].alignment = AlignmentEvidence::Measured {
            engine: "fixture-aligner".into(),
            source_sha256: project.audio.voice_tracks[0].source_sha256.clone(),
            confidence_millis: Some(990),
        };
        project.deliverables[0].caption_format = CaptionFormat::SubRip;
        let sidecar = caption_sidecar(&project, project.deliverables[0].id).unwrap();
        assert!(
            sidecar
                .body
                .starts_with("1\n00:00:00,500 --> 00:00:02,250\n")
        );
    }

    #[test]
    fn unknown_alignment_never_becomes_caption_evidence() {
        let project = fixture(AlignmentEvidence::Unknown);
        let error = caption_sidecar(&project, project.deliverables[0].id).unwrap_err();
        assert!(
            error
                .to_string()
                .contains("known transcript timing evidence")
        );
    }

    #[test]
    fn otio_export_is_linear_and_carries_an_explicit_loss_report() {
        let mut project = Project::new("OTIO fixture").unwrap();
        project
            .apply_change(&crate::Change::AddScene {
                name: "Editable scene".into(),
                objective: "Preserve timing without claiming renderer portability.".into(),
                duration_seconds: 7,
            })
            .unwrap();
        let export = otio_interchange(&project).unwrap();
        assert_eq!(export.scene_count, 1);
        assert!(export.body.contains("\"OTIO_SCHEMA\": \"Timeline.1\""));
        assert!(export.body.contains("\"OTIO_SCHEMA\": \"Clip.1\""));
        assert!(
            export
                .body
                .contains("\"OTIO_SCHEMA\": \"MissingReference.1\"")
        );
        assert!(export.body.contains("\"motionwright\""));
        assert!(!export.loss_report.is_empty());
    }

    #[test]
    fn crop_variants_require_explicit_approval() {
        let mut project = Project::new("Crop approval").unwrap();
        let mut profile = project.deliverables[0].clone();
        profile.framing_strategy = FramingStrategy::Crop;
        profile.crop_approved = false;
        let error = project
            .apply_change(&crate::Change::UpsertDeliverable { profile })
            .unwrap_err();
        assert!(
            error
                .to_string()
                .contains("crop framing requires explicit approval")
        );
    }

    #[test]
    fn localized_variant_cannot_reuse_parent_voice_timing() {
        let mut project = fixture(AlignmentEvidence::Manual);
        let voice_id = project.audio.voice_tracks[0].id;
        let parent_id = project.deliverables[0].id;
        let mut parent = project.deliverables[0].clone();
        parent.voice_track_id = Some(voice_id);
        project
            .apply_change(&crate::Change::UpsertDeliverable { profile: parent })
            .unwrap();

        let mut localized = project.deliverables[0].clone();
        localized.id = Uuid::now_v7();
        localized.name = "Spanish".into();
        localized.language = "es-MX".into();
        localized.parent_profile_id = Some(parent_id);
        localized.source_revision = Some(project.revision);
        localized.adaptation_notes = vec!["Spanish voice and text adaptation".into()];
        let error = project
            .apply_change(&crate::Change::UpsertDeliverable { profile: localized })
            .unwrap_err();
        assert!(
            error
                .to_string()
                .contains("cannot reuse the parent language voice track")
        );
    }

    #[test]
    fn caption_export_is_bound_to_the_variant_voice_track() {
        let mut project = fixture(AlignmentEvidence::Manual);
        let first_track = project.audio.voice_tracks[0].id;
        let second_asset = Uuid::now_v7();
        let second_track = Uuid::now_v7();
        let second_sha = "ef".repeat(32);
        project.assets.push(Asset {
            id: second_asset,
            name: "voice-es.wav".into(),
            media_type: "audio/wav".into(),
            content_sha256: Some(second_sha.clone()),
            source_revision: Some("fixture-es".into()),
        });
        project.audio.voice_tracks.push(VoiceTrack {
            id: second_track,
            asset_id: second_asset,
            label: "Spanish".into(),
            sample_rate_hz: 48_000,
            channels: 2,
            measured_duration: RationalTime { num: 5, den: 1 },
            source_sha256: second_sha,
            loudness_lufs: None,
            true_peak_dbfs: None,
        });
        project.audio.transcript.push(TranscriptSegment {
            emphasis: Vec::new(),
            id: Uuid::now_v7(),
            voice_track_id: second_track,
            start: RationalTime { num: 1, den: 1 },
            end: RationalTime { num: 3, den: 1 },
            text: "La edición semántica sigue siendo editable.".into(),
            speaker: Some("Narrator".into()),
            alignment: AlignmentEvidence::Manual,
        });
        let profile_id = project.deliverables[0].id;
        project.deliverables[0].voice_track_id = Some(second_track);
        project.validate().unwrap();

        let sidecar = caption_sidecar(&project, profile_id).unwrap();
        assert_eq!(sidecar.cue_count, 1);
        assert!(sidecar.body.contains("La edición semántica"));
        assert!(!sidecar.body.contains("Semantic edits"));
        assert_ne!(first_track, second_track);
    }

    #[test]
    fn protected_premise_must_not_follow_its_conclusion_in_a_short_cut() {
        use crate::{
            Change, NarrativeEditingState, NarrativeRealizationBinding, NarrativeRealizationTarget,
            NarrativeRelation, NarrativeRelationKind, ProtectedSection,
        };
        let mut project = Project::new("Thirty second causal cut").unwrap();
        for (name, duration_seconds) in [("Premise", 16), ("Conclusion", 14), ("Optional coda", 4)]
        {
            project
                .apply_change(&Change::AddScene {
                    name: name.into(),
                    objective: name.into(),
                    duration_seconds,
                })
                .unwrap();
        }
        for label in ["A protected premise", "The dependent explanation"] {
            project
                .apply_change(&Change::AddNarrativeBeat {
                    label: label.into(),
                    objective: label.into(),
                    audience_takeaway: label.into(),
                    claim_ids: vec![],
                    preferred_duration: None,
                })
                .unwrap();
        }
        let [opening, explanation] = std::array::from_fn(|index| project.scenes[index].id);
        let [premise, consequence] = std::array::from_fn(|index| project.narrative.beats[index].id);
        let relation_id = Uuid::now_v7();
        project.narrative.protected_sections.push(ProtectedSection {
            beat_id: premise,
            reason: "The conclusion assumes the premise".into(),
        });
        project.narrative.editing = Some(NarrativeEditingState {
            relations: vec![NarrativeRelation {
                id: relation_id,
                from_beat_id: premise,
                to_beat_id: consequence,
                kind: NarrativeRelationKind::Precedes,
                reason: "Introduce the premise first".into(),
            }],
            bindings: [(opening, premise), (explanation, consequence)]
                .into_iter()
                .map(|(scene_id, beat_id)| NarrativeRealizationBinding {
                    id: Uuid::now_v7(),
                    beat_id,
                    target: NarrativeRealizationTarget::Scene { scene_id },
                })
                .collect(),
            ..Default::default()
        });
        project.validate().unwrap();
        let mut cut = project.deliverables[0].clone();
        cut.included_scene_ids = vec![opening, explanation];
        let mut ordered = project.clone();
        ordered
            .apply_change(&Change::UpsertDeliverable {
                profile: cut.clone(),
            })
            .unwrap();

        project
            .apply_change(&Change::MoveScene {
                scene_id: explanation,
                to_index: 0,
            })
            .unwrap();
        cut.included_scene_ids = vec![explanation, opening];
        let before = project.clone();
        assert!(matches!(
            project.apply_change(&Change::UpsertDeliverable { profile: cut.clone() }),
            Err(DomainError::Locked(message)) if message.contains(&relation_id.to_string())
        ));
        assert_eq!(project, before);

        // An older authored document can be read. Its current use as a new
        // cut still needs to pass the continuity guard.
        project.deliverables[0] = cut.clone();
        project.validate().unwrap();
        assert!(
            validate_authored_narrative_cut(&project.narrative, &project.scenes, &cut).is_err()
        );
        // The source clock can differ from the order of the compacted cut.
        project.scenes[0].start = RationalTime { num: 32, den: 1 };
        project.scenes[1].start = RationalTime::ZERO;
        project.validate().unwrap();
        assert!(
            validate_authored_narrative_cut(&project.narrative, &project.scenes, &cut).is_err()
        );
        // A direct ordering also cannot put its target before its source.
        project.narrative.editing.as_mut().unwrap().relations[0].kind =
            NarrativeRelationKind::Adjacent;
        assert!(
            validate_authored_narrative_cut(&project.narrative, &project.scenes, &cut).is_err()
        );
        project
            .narrative
            .editing
            .as_mut()
            .unwrap()
            .bindings
            .push(NarrativeRealizationBinding {
                id: Uuid::now_v7(),
                beat_id: premise,
                target: NarrativeRealizationTarget::Scene {
                    scene_id: explanation,
                },
            });
        // The shared realization window is ambiguous. No order is inferred.
        validate_authored_narrative_cut(&project.narrative, &project.scenes, &cut).unwrap();
    }

    #[test]
    fn bound_protected_beat_requires_a_retained_realization_for_save_and_projection() {
        let mut project = Project::new("Protected beat cut").unwrap();
        for name in ["Premise", "Evidence", "Payoff"] {
            project
                .apply_change(&crate::Change::AddScene {
                    name: name.into(),
                    objective: name.into(),
                    duration_seconds: 2,
                })
                .unwrap();
        }
        for label in ["Causal premise", "Unmapped premise"] {
            project
                .apply_change(&crate::Change::AddNarrativeBeat {
                    label: label.into(),
                    objective: "Preserve the explanation".into(),
                    audience_takeaway: String::new(),
                    claim_ids: vec![],
                    preferred_duration: None,
                })
                .unwrap();
        }
        let beat_id = project.narrative.beats[0].id;
        project.narrative.protected_sections = project
            .narrative
            .beats
            .iter()
            .map(|beat| crate::ProtectedSection {
                beat_id: beat.id,
                reason: "Needed for continuity".into(),
            })
            .collect();
        let [premise, evidence, payoff] = std::array::from_fn(|index| project.scenes[index].id);
        let scene_beat_id = Uuid::now_v7();
        project.scenes[1].beats.push(crate::Beat {
            id: scene_beat_id,
            start: RationalTime::ZERO,
            duration: RationalTime { num: 1, den: 1 },
            label: "Evidence".into(),
            objective: "Reinforce the premise".into(),
        });
        project.narrative.editing = Some(crate::NarrativeEditingState {
            bindings: vec![
                crate::NarrativeRealizationBinding {
                    id: Uuid::now_v7(),
                    beat_id,
                    target: crate::NarrativeRealizationTarget::Scene { scene_id: premise },
                },
                crate::NarrativeRealizationBinding {
                    id: Uuid::now_v7(),
                    beat_id,
                    target: crate::NarrativeRealizationTarget::SceneBeat {
                        scene_id: evidence,
                        scene_beat_id,
                    },
                },
            ],
            ..Default::default()
        });
        project.validate().unwrap();
        let mut cut = project.deliverables[0].clone();
        let profile_id = cut.id;
        for retained in [vec![], vec![premise, payoff], vec![evidence, payoff]] {
            cut.included_scene_ids = retained;
            project
                .apply_change(&crate::Change::UpsertDeliverable {
                    profile: cut.clone(),
                })
                .unwrap();
            variant_dependency_fingerprint(&project, profile_id).unwrap();
        }
        cut.included_scene_ids = vec![payoff];
        let before = project.clone();
        assert!(matches!(
            project.apply_change(&crate::Change::UpsertDeliverable { profile: cut.clone() }),
            Err(DomainError::Locked(resource)) if resource.ends_with(&beat_id.to_string())
        ));
        assert_eq!(project, before);

        let mut merged = before.clone();
        merged.narrative.protected_sections.clear();
        merged.deliverables[0].included_scene_ids.clear();
        let target_branch = merged.active_branch;
        merged
            .apply_change(&crate::Change::CreateBranch {
                name: "Reduced cut".into(),
            })
            .unwrap();
        let source_branch_id = merged.branches.last().unwrap().id;
        merged
            .apply_change(&crate::Change::CheckoutBranch {
                branch_id: source_branch_id,
            })
            .unwrap();
        merged
            .apply_change(&crate::Change::UpsertDeliverable {
                profile: cut.clone(),
            })
            .unwrap();
        merged
            .apply_change(&crate::Change::CheckoutBranch {
                branch_id: target_branch,
            })
            .unwrap();
        merged
            .apply_change(&crate::Change::EditNarrative {
                expected: crate::NarrativeEditSource::from(&merged),
                edit: Box::new(crate::NarrativeEdit::SetBeatProtection {
                    beat_id,
                    protected: true,
                    reason: "Required premise in the target".into(),
                }),
            })
            .unwrap();
        let target = merged.clone();
        assert!(matches!(
            merged.apply_change(&crate::Change::MergeBranch { source_branch_id }),
            Err(DomainError::Locked(resource)) if resource.ends_with(&beat_id.to_string())
        ));
        assert_eq!(merged, target);

        // An older profile is still valid project data and can be reopened and repaired.
        cut.captions = true;
        project.deliverables[0] = cut;
        project.validate().unwrap();
        assert!(matches!(
            caption_sidecar(&project, profile_id),
            Err(DomainError::Locked(resource)) if resource.ends_with(&beat_id.to_string())
        ));
    }

    #[test]
    fn protected_narrative_scene_cannot_be_dropped_from_a_cut() {
        let mut project = Project::new("Protected cut").unwrap();
        for name in ["Premise", "Payoff"] {
            project
                .apply_change(&crate::Change::AddScene {
                    name: name.into(),
                    objective: name.into(),
                    duration_seconds: 2,
                })
                .unwrap();
        }
        let premise = project.scenes[0].id;
        let payoff = project.scenes[1].id;
        let mut cut = project.deliverables[0].clone();
        cut.id = Uuid::now_v7();
        cut.name = "Short cut".into();
        cut.parent_profile_id = Some(project.deliverables[0].id);
        cut.source_revision = Some(project.revision);
        cut.cut_label = Some("30s".into());
        cut.included_scene_ids = vec![payoff];
        cut.protected_scene_ids = vec![premise];
        cut.adaptation_notes = vec!["Shorten while preserving the premise.".into()];
        let error = project
            .apply_change(&crate::Change::UpsertDeliverable { profile: cut })
            .unwrap_err();
        assert!(
            error
                .to_string()
                .contains("cannot omit a protected narrative scene")
        );
    }

    #[test]
    fn motion_canvas_text_and_burn_in_locale_are_frame_dependencies() {
        let mut project = fixture(AlignmentEvidence::Manual);
        for name in ["Authored title", "Silent closing"] {
            project
                .apply_change(&Change::AddScene {
                    name: name.into(),
                    objective: "Retain the original picture dependencies".into(),
                    duration_seconds: 3,
                })
                .unwrap();
        }
        let text_scene = project.scenes[0].id;
        let silent_scene = project.scenes[1].id;
        let node_id = Uuid::now_v7();
        project
            .apply_change(&Change::AddCanvasNode {
                scene_id: text_scene,
                node: crate::CanvasNode {
                    id: node_id,
                    name: "Title".into(),
                    kind: "text".into(),
                    parent_id: None,
                    x: 100.0,
                    y: 100.0,
                    width: 600.0,
                    height: 80.0,
                    rotation_deg: 0.0,
                    opacity: 1.0,
                    text: Some("Version 12".into()),
                    coordinate_space: Default::default(),
                    z_index: 0,
                    style: Default::default(),
                    relations: Vec::new(),
                    property_locks: Default::default(),
                    keyframes: Vec::new(),
                },
            })
            .unwrap();
        let mut profile = project.deliverables[0].clone();
        profile.burn_in_captions = false;
        profile.language = "en-US".into();
        profile.included_scene_ids = vec![text_scene];
        let profile_id = profile.id;
        project
            .apply_change(&Change::UpsertDeliverable {
                profile: profile.clone(),
            })
            .unwrap();
        let english = variant_dependency_fingerprint(&project, profile_id).unwrap();
        profile.language = "fr-FR".into();
        project
            .apply_change(&Change::UpsertDeliverable {
                profile: profile.clone(),
            })
            .unwrap();
        let french = variant_dependency_fingerprint(&project, profile_id).unwrap();
        assert_ne!(english.frame_inputs_sha256, french.frame_inputs_sha256);
        assert_ne!(english.master_inputs_sha256, french.master_inputs_sha256);
        assert_eq!(english.audio_inputs_sha256, french.audio_inputs_sha256);

        profile.included_scene_ids = vec![silent_scene];
        project
            .apply_change(&Change::UpsertDeliverable {
                profile: profile.clone(),
            })
            .unwrap();
        let silent_french = variant_dependency_fingerprint(&project, profile_id).unwrap();
        profile.language = "en-US".into();
        project
            .apply_change(&Change::UpsertDeliverable {
                profile: profile.clone(),
            })
            .unwrap();
        let silent_english = variant_dependency_fingerprint(&project, profile_id).unwrap();
        assert_eq!(
            silent_french.frame_inputs_sha256,
            silent_english.frame_inputs_sha256
        );
        assert_eq!(
            silent_french.master_inputs_sha256,
            silent_english.master_inputs_sha256
        );
        assert_ne!(
            silent_french.caption_inputs_sha256,
            silent_english.caption_inputs_sha256
        );

        project
            .apply_change(&Change::RemoveCanvasNode {
                scene_id: text_scene,
                node_id,
            })
            .unwrap();
        profile.included_scene_ids = vec![text_scene];
        profile.captions = true;
        profile.burn_in_captions = true;
        profile.voice_track_id = Some(project.audio.voice_tracks[0].id);
        project
            .apply_change(&Change::UpsertDeliverable {
                profile: profile.clone(),
            })
            .unwrap();
        assert_eq!(transcript_for_profile(&project, &profile).unwrap().len(), 1);
        let burned_english = variant_dependency_fingerprint(&project, profile_id).unwrap();
        profile.language = "fr-FR".into();
        project
            .apply_change(&Change::UpsertDeliverable { profile })
            .unwrap();
        let burned_french = variant_dependency_fingerprint(&project, profile_id).unwrap();
        assert_ne!(
            burned_english.frame_inputs_sha256,
            burned_french.frame_inputs_sha256
        );
        assert_eq!(
            burned_english.audio_inputs_sha256,
            burned_french.audio_inputs_sha256
        );
    }

    #[test]
    fn sidecar_only_caption_edits_do_not_invalidate_frames() {
        let mut project = fixture(AlignmentEvidence::Manual);
        let profile_id = project.deliverables[0].id;
        let before = variant_dependency_fingerprint(&project, profile_id).unwrap();

        let mut segment = project.audio.transcript[0].clone();
        segment.text = "Caption wording changed without burn-in.".into();
        project
            .apply_change(&crate::Change::UpsertTranscriptSegment { segment })
            .unwrap();
        let sidecar_only = variant_dependency_fingerprint(&project, profile_id).unwrap();
        assert_eq!(before.frame_inputs_sha256, sidecar_only.frame_inputs_sha256);
        assert_ne!(
            before.caption_inputs_sha256,
            sidecar_only.caption_inputs_sha256
        );

        let mut profile = project.deliverables[0].clone();
        profile.burn_in_captions = true;
        project
            .apply_change(&crate::Change::UpsertDeliverable { profile })
            .unwrap();
        let burned_before = variant_dependency_fingerprint(&project, profile_id).unwrap();

        let mut segment = project.audio.transcript[0].clone();
        segment.text = "Burned caption wording changed.".into();
        project
            .apply_change(&crate::Change::UpsertTranscriptSegment { segment })
            .unwrap();
        let burned_after = variant_dependency_fingerprint(&project, profile_id).unwrap();
        assert_ne!(
            burned_before.frame_inputs_sha256,
            burned_after.frame_inputs_sha256
        );
    }

    #[test]
    fn delivery_inline_formatting_binds_exact_copy_and_reopens() {
        let mut project = Project::new("Localized inline copy").unwrap();
        project
            .apply_change(&crate::Change::AddScene {
                name: "Editable scene".into(),
                objective: "Preserve the source layout".into(),
                duration_seconds: 3,
            })
            .unwrap();
        let scene_id = project.scenes[0].id;
        let node_id = Uuid::now_v7();
        let node = crate::CanvasNode {
            id: node_id,
            name: "Headline".into(),
            kind: "text".into(),
            parent_id: None,
            x: 50.0,
            y: 50.0,
            width: 400.0,
            height: 60.0,
            rotation_deg: 0.0,
            opacity: 1.0,
            text: Some("Original line".into()),
            coordinate_space: Default::default(),
            z_index: 0,
            style: Default::default(),
            relations: Vec::new(),
            property_locks: Default::default(),
            keyframes: Vec::new(),
        };
        project
            .apply_change(&crate::Change::AddCanvasNode { scene_id, node })
            .unwrap();
        let mut profile = project.deliverables[0].clone();
        let inherited = serde_json::to_value(&profile).unwrap();
        assert!(inherited.get("text_run_overrides").is_none());
        assert!(profile.text_run_overrides.is_empty());

        profile.text_run_overrides.insert(
            node_id,
            vec![crate::CanvasTextRun {
                text: "Une idée".into(),
                weight: Some(600),
                color: Some("#336699".into()),
            }],
        );
        assert!(profile.validate().is_err());
        profile.text_overrides.insert(node_id, "Une idée".into());
        project
            .apply_change(&crate::Change::UpsertDeliverable {
                profile: profile.clone(),
            })
            .unwrap();
        let saved = serde_json::to_vec(&project).unwrap();
        let reopened: Project = serde_json::from_slice(&saved).unwrap();
        reopened.validate().unwrap();
        assert_eq!(reopened.deliverables[0], profile);
        assert_eq!(reopened.scenes[0].id, scene_id);
        assert_eq!(
            reopened.scenes[0].nodes[0].text.as_deref(),
            Some("Original line")
        );

        profile.text_overrides.insert(node_id, "Autre idée".into());
        assert!(
            project
                .apply_change(&crate::Change::UpsertDeliverable {
                    profile: profile.clone()
                })
                .is_err()
        );
        assert_eq!(serde_json::to_vec(&project).unwrap(), saved);

        profile.text_run_overrides.insert(node_id, vec![]);
        project
            .apply_change(&crate::Change::UpsertDeliverable { profile })
            .unwrap();
        assert!(
            project.deliverables[0]
                .text_run_overrides
                .get(&node_id)
                .is_some_and(Vec::is_empty)
        );
    }

    #[test]
    fn delivery_updates_reject_new_burn_in_without_captions_and_can_repair_saved_profiles() {
        let mut project = fixture(AlignmentEvidence::Manual);
        let before = project.clone();
        let mut profile = project.deliverables[0].clone();
        profile.burn_in_captions = true;
        profile.captions = false;
        assert!(matches!(
            project.apply_change(&crate::Change::UpsertDeliverable {
                profile: profile.clone()
            }),
            Err(DomainError::Invalid(message)) if message.contains("Burn-in requires")
        ));
        assert_eq!(project, before);

        let mut new_profile = profile.clone();
        new_profile.id = Uuid::now_v7();
        new_profile.name = "Additional delivery".into();
        assert!(matches!(
            project.apply_change(&crate::Change::UpsertDeliverable {
                profile: new_profile
            }),
            Err(DomainError::Invalid(message)) if message.contains("Burn-in requires")
        ));
        assert_eq!(project, before);

        // A saved profile that predates the write guard can still be read
        // and edited without losing its caption settings.
        project.deliverables[0] = profile.clone();
        let bytes = serde_json::to_vec(&project).unwrap();
        let mut reopened: Project = serde_json::from_slice(&bytes).unwrap();
        reopened.validate().unwrap();
        profile.name = "Saved delivery".into();
        reopened
            .apply_change(&crate::Change::UpsertDeliverable {
                profile: profile.clone(),
            })
            .unwrap();
        assert_eq!(reopened.deliverables[0], profile);
        profile.captions = true;
        reopened
            .apply_change(&crate::Change::UpsertDeliverable {
                profile: profile.clone(),
            })
            .unwrap();
        assert_eq!(reopened.deliverables[0], profile);
    }

    #[test]
    fn locked_localized_timing_rejects_changed_measured_voice_duration() {
        let mut project = fixture(AlignmentEvidence::Manual);
        let parent_id = project.deliverables[0].id;
        let parent_voice_id = project.audio.voice_tracks[0].id;
        let mut parent = project.deliverables[0].clone();
        parent.voice_track_id = Some(parent_voice_id);
        project
            .apply_change(&crate::Change::UpsertDeliverable { profile: parent })
            .unwrap();

        let localized_asset_id = Uuid::now_v7();
        project.assets.push(Asset {
            id: localized_asset_id,
            name: "voice-es.wav".into(),
            media_type: "audio/wav".into(),
            content_sha256: Some("ef".repeat(32)),
            source_revision: Some("fixture-es".into()),
        });
        let localized_voice_id = Uuid::now_v7();
        project.audio.voice_tracks.push(VoiceTrack {
            id: localized_voice_id,
            asset_id: localized_asset_id,
            label: "Spanish voice".into(),
            sample_rate_hz: 48_000,
            channels: 2,
            measured_duration: RationalTime { num: 6, den: 1 },
            source_sha256: "ef".repeat(32),
            loudness_lufs: None,
            true_peak_dbfs: None,
        });

        let mut localized = project.deliverables[0].clone();
        localized.id = Uuid::now_v7();
        localized.name = "Spanish locked".into();
        localized.language = "es-MX".into();
        localized.parent_profile_id = Some(parent_id);
        localized.source_revision = Some(project.revision);
        localized.voice_track_id = Some(localized_voice_id);
        localized.timing_locked = true;
        localized.adaptation_notes = vec!["Preserve timing while localizing voice.".into()];

        let error = project
            .apply_change(&crate::Change::UpsertDeliverable { profile: localized })
            .unwrap_err();
        assert!(
            error
                .to_string()
                .contains("measured voice duration changes")
        );
    }

    #[test]
    fn cut_caption_sidecar_rebases_selected_scene_timing() {
        let mut project = fixture(AlignmentEvidence::Manual);
        project.audio.transcript.clear();
        for name in ["Opening", "Proof"] {
            project
                .apply_change(&crate::Change::AddScene {
                    name: name.into(),
                    objective: name.into(),
                    duration_seconds: 3,
                })
                .unwrap();
        }
        let voice_id = project.audio.voice_tracks[0].id;
        project
            .apply_change(&crate::Change::UpsertTranscriptSegment {
                segment: TranscriptSegment {
                    emphasis: Vec::new(),
                    id: Uuid::now_v7(),
                    voice_track_id: voice_id,
                    start: RationalTime { num: 1, den: 2 },
                    end: RationalTime { num: 2, den: 1 },
                    text: "Opening line".into(),
                    speaker: None,
                    alignment: AlignmentEvidence::Manual,
                },
            })
            .unwrap();
        project
            .apply_change(&crate::Change::UpsertTranscriptSegment {
                segment: TranscriptSegment {
                    emphasis: Vec::new(),
                    id: Uuid::now_v7(),
                    voice_track_id: voice_id,
                    start: RationalTime { num: 7, den: 2 },
                    end: RationalTime { num: 5, den: 1 },
                    text: "Proof line".into(),
                    speaker: None,
                    alignment: AlignmentEvidence::Manual,
                },
            })
            .unwrap();

        let profile_id = project.deliverables[0].id;
        let mut profile = project.deliverables[0].clone();
        profile.voice_track_id = Some(voice_id);
        profile.included_scene_ids = vec![project.scenes[1].id];
        project
            .apply_change(&crate::Change::UpsertDeliverable { profile })
            .unwrap();

        let sidecar = caption_sidecar(&project, profile_id).unwrap();
        assert_eq!(sidecar.cue_count, 1);
        assert!(!sidecar.body.contains("Opening line"));
        assert!(sidecar.body.contains("Proof line"));
        assert!(sidecar.body.contains("00:00:00.500 --> 00:00:02.000"));
    }

    #[test]
    fn stale_measured_caption_alignment_never_authorizes_delivery() {
        let project = fixture(AlignmentEvidence::Measured {
            engine: "fixture-aligner".into(),
            source_sha256: "ef".repeat(32),
            confidence_millis: Some(990),
        });
        let original = project.clone();
        project.validate().unwrap();
        assert!(
            caption_sidecar(&project, project.deliverables[0].id)
                .unwrap_err()
                .to_string()
                .contains("selected voice source digest")
        );
        assert_eq!(project, original);
    }

    #[test]
    fn caption_sidecar_rejects_a_cut_with_no_retained_cues_in_each_format() {
        let mut project = fixture(AlignmentEvidence::Manual);
        for name in ["Captioned opening", "Silent ending"] {
            project
                .apply_change(&crate::Change::AddScene {
                    name: name.into(),
                    objective: name.into(),
                    duration_seconds: 3,
                })
                .unwrap();
        }
        let profile_id = project.deliverables[0].id;
        let mut profile = project.deliverables[0].clone();
        profile.included_scene_ids = vec![project.scenes[1].id];
        for format in [CaptionFormat::WebVtt, CaptionFormat::SubRip] {
            profile.caption_format = format;
            project
                .apply_change(&crate::Change::UpsertDeliverable {
                    profile: profile.clone(),
                })
                .unwrap();
            assert!(
                transcript_for_profile(&project, &profile)
                    .unwrap()
                    .is_empty()
            );
            assert!(
                caption_sidecar(&project, profile_id)
                    .unwrap_err()
                    .to_string()
                    .contains("no timed caption cues")
            );
        }
    }

    #[test]
    fn mastering_settings_invalidate_master_without_invalidating_source_frames() {
        let mut project = fixture(AlignmentEvidence::Manual);
        let profile_id = project.deliverables[0].id;
        let before = variant_dependency_fingerprint(&project, profile_id).unwrap();

        let mut profile = project.deliverables[0].clone();
        profile.container = OutputContainer::Mov;
        project
            .apply_change(&crate::Change::UpsertDeliverable { profile })
            .unwrap();

        let after = variant_dependency_fingerprint(&project, profile_id).unwrap();
        assert_eq!(before.frame_inputs_sha256, after.frame_inputs_sha256);
        assert_eq!(before.caption_inputs_sha256, after.caption_inputs_sha256);
        assert_eq!(before.audio_inputs_sha256, after.audio_inputs_sha256);
        assert_ne!(before.master_inputs_sha256, after.master_inputs_sha256);
        assert_ne!(before.profile_sha256, after.profile_sha256);
    }

    #[test]
    fn derived_profile_records_parent_revision_and_adaptation() {
        let mut project = Project::new("Variant history").unwrap();
        let parent_id = project.deliverables[0].id;
        let mut derived = project.deliverables[0].clone();
        derived.id = Uuid::now_v7();
        derived.name = "Vertical derivative".into();
        derived.width = 1080;
        derived.height = 1920;
        derived.parent_profile_id = Some(parent_id);
        derived.source_revision = Some(project.revision);
        derived.adaptation_notes = vec!["Replan composition for portrait framing.".into()];
        project
            .apply_change(&crate::Change::UpsertDeliverable {
                profile: derived.clone(),
            })
            .unwrap();

        let stored = project
            .deliverables
            .iter()
            .find(|candidate| candidate.id == derived.id)
            .unwrap();
        assert_eq!(stored.parent_profile_id, Some(parent_id));
        assert_eq!(stored.source_revision, Some(0));
        assert_eq!(
            stored.adaptation_notes,
            vec!["Replan composition for portrait framing."]
        );
        assert!(
            project
                .deliverables
                .iter()
                .any(|profile| profile.id == parent_id)
        );
    }

    fn full_cut_fixture() -> Project {
        let mut project = fixture(AlignmentEvidence::Manual);
        for name in ["Opening", "Evidence"] {
            project
                .apply_change(&crate::Change::AddScene {
                    name: name.into(),
                    objective: "Preserve the complete authored sequence.".into(),
                    duration_seconds: 2,
                })
                .unwrap();
        }
        let source = project.audio.transcript[0].clone();
        project.audio.transcript = [
            (1, 47_999, "Opening phrase"),
            (95_999, 96_001, "Unbroken phrase across the scene boundary"),
            (144_001, 191_999, "Closing phrase"),
        ]
        .into_iter()
        .map(|(start, end, text)| TranscriptSegment {
            id: Uuid::now_v7(),
            start: RationalTime::new(start, 48_000).unwrap(),
            end: RationalTime::new(end, 48_000).unwrap(),
            text: text.into(),
            ..source.clone()
        })
        .collect();
        project.audio.active_voice_track_id = Some(source.voice_track_id);
        project.deliverables[0].voice_track_id = Some(source.voice_track_id);
        project.deliverables[0].captions = false;
        project.deliverables[0].burn_in_captions = false;
        project.validate().unwrap();
        project
    }

    fn assert_same_consumed_inputs(
        left: &VariantDependencyFingerprint,
        right: &VariantDependencyFingerprint,
    ) {
        assert_eq!(left.frame_inputs_sha256, right.frame_inputs_sha256);
        assert_eq!(left.caption_inputs_sha256, right.caption_inputs_sha256);
        assert_eq!(left.audio_inputs_sha256, right.audio_inputs_sha256);
        assert_eq!(left.master_inputs_sha256, right.master_inputs_sha256);
    }

    #[test]
    fn full_non_caption_cut_preserves_transcript_and_consumed_fingerprints() {
        let mut project = full_cut_fixture();
        let profile_id = project.deliverables[0].id;
        let scene_ids = project
            .scenes
            .iter()
            .map(|scene| scene.id)
            .collect::<Vec<_>>();
        let original_transcript = project.audio.transcript.clone();
        let before = variant_dependency_fingerprint(&project, profile_id).unwrap();
        assert_eq!(original_transcript.len(), 3);
        assert_eq!(
            original_transcript[1].start,
            RationalTime::new(95_999, 48_000).unwrap()
        );
        assert_eq!(
            original_transcript[1].end,
            RationalTime::new(96_001, 48_000).unwrap()
        );

        for explicit in [true, false, true, false] {
            let mut profile = project.deliverables[0].clone();
            profile.included_scene_ids = if explicit { scene_ids.clone() } else { vec![] };
            project
                .apply_change(&crate::Change::UpsertDeliverable { profile })
                .unwrap();
            assert_eq!(
                project.deliverables[0].included_scene_ids.is_empty(),
                !explicit
            );
            let preserved_bytes = serde_json::to_vec(&project).unwrap();
            let after = variant_dependency_fingerprint(&project, profile_id).unwrap();
            assert_same_consumed_inputs(&before, &after);
            if explicit {
                assert_ne!(before.profile_sha256, after.profile_sha256);
            } else {
                assert_eq!(before.profile_sha256, after.profile_sha256);
            }
            assert_eq!(serde_json::to_vec(&project).unwrap(), preserved_bytes);
            project = serde_json::from_slice(&preserved_bytes).unwrap();
            project.validate().unwrap();
            assert_eq!(
                transcript_for_profile(&project, &project.deliverables[0]).unwrap(),
                original_transcript
            );
            assert_eq!(project.audio.transcript, original_transcript);
        }
    }

    #[test]
    fn full_non_caption_cut_preserves_original_mix_sample_windows() {
        let mut project = full_cut_fixture();
        let profile_id = project.deliverables[0].id;
        project
            .apply_change(&crate::Change::SetDeliveryRecipe {
                deliverable_profile_id: profile_id,
                recipe: Some(crate::DeliveryRecipe {
                    audio_targets: None,
                    original_mix: Some(crate::OriginalMixRecipe {
                        music_asset_id: None,
                        sfx_asset_id: None,
                        sfx_gain_db: -12.0,
                        duck_attenuation_db: 8.0,
                        duck_attack_samples: 960,
                        duck_release_samples: 4_800,
                        silence_release: None,
                        voice_envelope: Default::default(),
                        music_source_start_sample: None,
                        voice_cut_sha256: None,
                        music_envelope: Default::default(),
                        sfx_envelope: Default::default(),
                    }),
                    ..Default::default()
                }),
            })
            .unwrap();
        let original_transcript = project.audio.transcript.clone();
        let implicit = variant_dependency_fingerprint(&project, profile_id).unwrap();
        let mut profile = project.deliverables[0].clone();
        profile.included_scene_ids = project.scenes.iter().map(|scene| scene.id).collect();
        project
            .apply_change(&crate::Change::UpsertDeliverable { profile })
            .unwrap();
        let explicit = variant_dependency_fingerprint(&project, profile_id).unwrap();
        assert_same_consumed_inputs(&implicit, &explicit);
        assert_eq!(project.audio.transcript, original_transcript);

        let mut segment = project.audio.transcript[1].clone();
        segment.end = segment
            .end
            .checked_add(RationalTime::new(1, 48_000).unwrap())
            .unwrap();
        project
            .apply_change(&crate::Change::UpsertTranscriptSegment { segment })
            .unwrap();
        let retimed = variant_dependency_fingerprint(&project, profile_id).unwrap();
        assert_eq!(explicit.frame_inputs_sha256, retimed.frame_inputs_sha256);
        assert_ne!(
            explicit.caption_inputs_sha256,
            retimed.caption_inputs_sha256
        );
        assert_ne!(explicit.audio_inputs_sha256, retimed.audio_inputs_sha256);
        assert_ne!(explicit.master_inputs_sha256, retimed.master_inputs_sha256);
        let mut profile = project.deliverables[0].clone();
        profile.included_scene_ids.clear();
        project
            .apply_change(&crate::Change::UpsertDeliverable { profile })
            .unwrap();
        assert_same_consumed_inputs(
            &retimed,
            &variant_dependency_fingerprint(&project, profile_id).unwrap(),
        );
        assert_eq!(
            project.audio.transcript[1].start,
            original_transcript[1].start
        );
        assert_eq!(
            project.audio.transcript[1].end,
            RationalTime::new(48_001, 24_000).unwrap()
        );
    }

    #[test]
    fn full_non_caption_cut_does_not_relax_partial_order_or_caption_guards() {
        let project = full_cut_fixture();
        let profile_id = project.deliverables[0].id;
        for scene in &project.scenes {
            let mut partial = project.clone();
            partial.deliverables[0].included_scene_ids = vec![scene.id];
            let before = serde_json::to_vec(&partial).unwrap();
            assert!(
                variant_dependency_fingerprint(&partial, profile_id)
                    .unwrap_err()
                    .to_string()
                    .contains("caption segment crosses a selected scene boundary")
            );
            assert_eq!(serde_json::to_vec(&partial).unwrap(), before);
        }
        for (captions, burn_in) in [(true, false), (false, true), (true, true)] {
            let mut captioned = project.clone();
            let profile = &mut captioned.deliverables[0];
            profile.included_scene_ids = project.scenes.iter().map(|scene| scene.id).collect();
            profile.captions = captions;
            profile.burn_in_captions = burn_in;
            assert!(
                variant_dependency_fingerprint(&captioned, profile_id)
                    .unwrap_err()
                    .to_string()
                    .contains("caption segment crosses a selected scene boundary")
            );
        }
        let mut reordered = project.clone();
        reordered.deliverables[0].included_scene_ids =
            project.scenes.iter().rev().map(|scene| scene.id).collect();
        let before = serde_json::to_vec(&reordered).unwrap();
        assert!(
            variant_dependency_fingerprint(&reordered, profile_id)
                .unwrap_err()
                .to_string()
                .contains("must preserve approved project scene order")
        );
        assert_eq!(serde_json::to_vec(&reordered).unwrap(), before);
    }

    #[test]
    fn full_non_caption_cut_still_requires_unambiguous_known_alignment() {
        let mut project = full_cut_fixture();
        project.deliverables[0].included_scene_ids =
            project.scenes.iter().map(|scene| scene.id).collect();
        let profile = project.deliverables[0].clone();
        let mut unknown = project.clone();
        unknown.audio.transcript[1].alignment = AlignmentEvidence::Unknown;
        assert!(
            transcript_for_profile(&unknown, &profile)
                .unwrap_err()
                .to_string()
                .contains("known transcript timing evidence")
        );
        let mut empty = project.clone();
        empty.audio.transcript.clear();
        assert!(
            transcript_for_profile(&empty, &profile)
                .unwrap_err()
                .to_string()
                .contains("requires transcript segments")
        );
        let mut untranscribed = profile.clone();
        untranscribed.voice_track_id = Some(Uuid::now_v7());
        assert!(
            transcript_for_profile(&project, &untranscribed)
                .unwrap_err()
                .to_string()
                .contains("voice track has no transcript timing evidence")
        );
        let mut other_track = project.audio.voice_tracks[0].clone();
        other_track.id = Uuid::now_v7();
        other_track.label = "Alternative voice".into();
        let mut other_segment = project.audio.transcript[0].clone();
        other_segment.id = Uuid::now_v7();
        other_segment.voice_track_id = other_track.id;
        project.audio.voice_tracks.push(other_track);
        project.audio.transcript.push(other_segment);
        project.validate().unwrap();
        let mut ambiguous = profile.clone();
        ambiguous.voice_track_id = None;
        assert!(
            transcript_for_profile(&project, &ambiguous)
                .unwrap_err()
                .to_string()
                .contains("caption export is ambiguous")
        );
        assert_eq!(
            transcript_for_profile(&project, &profile).unwrap(),
            project.audio.transcript[..3]
        );
    }
    fn localized_profile(project: &Project, voice_track_id: Option<Uuid>) -> DeliverableProfile {
        let parent = &project.deliverables[0];
        let mut profile = parent.clone();
        profile.id = Uuid::now_v7();
        profile.name = "Localized delivery".into();
        profile.language = "es-MX".into();
        profile.parent_profile_id = Some(parent.id);
        profile.source_revision = Some(project.revision);
        profile.adaptation_notes =
            vec!["Explicit localized text and measured voice selection".into()];
        profile.voice_track_id = voice_track_id;
        profile.text_overrides = project
            .scenes
            .iter()
            .flat_map(|scene| &scene.nodes)
            .filter(|node| node.kind == "text")
            .map(|node| (node.id, "Texto localizado".into()))
            .collect();
        profile
    }

    fn add_localized_voice(project: &mut Project, seconds: i64) -> Uuid {
        let asset_id = Uuid::now_v7();
        let track_id = Uuid::now_v7();
        let source_sha256 = "ef".repeat(32);
        project.assets.push(Asset {
            id: asset_id,
            name: "localized-voice.wav".into(),
            media_type: "audio/wav".into(),
            content_sha256: Some(source_sha256.clone()),
            source_revision: Some("synthetic-localized-timing".into()),
        });
        project.audio.voice_tracks.push(VoiceTrack {
            id: track_id,
            asset_id,
            label: "Localized synthetic voice".into(),
            sample_rate_hz: 48_000,
            channels: 2,
            measured_duration: RationalTime {
                num: seconds,
                den: 1,
            },
            source_sha256,
            loudness_lufs: None,
            true_peak_dbfs: None,
        });
        track_id
    }

    #[test]
    fn localized_missing_voice_never_inherits_unbound_parent_captions() {
        let original = fixture(AlignmentEvidence::Manual);
        assert!(original.deliverables[0].voice_track_id.is_none());
        for timing_locked in [true, false] {
            let mut project = original.clone();
            let mut profile = localized_profile(&project, None);
            profile.timing_locked = timing_locked;
            let error = project
                .apply_change(&crate::Change::UpsertDeliverable { profile })
                .unwrap_err();
            assert!(
                error
                    .to_string()
                    .contains("requires an explicit locale voice track")
            );
            assert_eq!(
                project, original,
                "rejected localization must preserve the entire document"
            );
        }
    }

    #[test]
    fn localized_explicit_voice_cannot_reuse_implicit_parent_source() {
        for active_source in [true, false] {
            let mut project = fixture(AlignmentEvidence::Manual);
            let source_id = project.audio.voice_tracks[0].id;
            project.audio.active_voice_track_id = active_source.then_some(source_id);
            let original = project.clone();
            let mut profile = localized_profile(&project, Some(source_id));
            profile.timing_locked = false;
            let error = project
                .apply_change(&crate::Change::UpsertDeliverable { profile })
                .unwrap_err();
            assert!(
                error
                    .to_string()
                    .contains("cannot reuse the parent language voice track")
            );
            assert_eq!(project, original);
        }
    }

    #[test]
    fn locked_localization_compares_the_active_parent_voice_duration() {
        let mut project = fixture(AlignmentEvidence::Manual);
        project.audio.active_voice_track_id = Some(project.audio.voice_tracks[0].id);
        let localized_id = add_localized_voice(&mut project, 6);
        let original = project.clone();
        let mut profile = localized_profile(&project, Some(localized_id));
        profile.timing_locked = true;
        let error = project
            .apply_change(&crate::Change::UpsertDeliverable {
                profile: profile.clone(),
            })
            .unwrap_err();
        assert!(
            error
                .to_string()
                .contains("measured voice duration changes")
        );
        assert_eq!(project, original);
        profile.timing_locked = false;
        project
            .apply_change(&crate::Change::UpsertDeliverable { profile })
            .unwrap();
        assert_eq!(project.deliverables[0], original.deliverables[0]);
    }

    #[test]
    fn localized_ambiguous_source_timing_requires_an_explicit_parent_selection() {
        let mut project = fixture(AlignmentEvidence::Manual);
        let localized_id = add_localized_voice(&mut project, 5);
        let mut localized_segment = project.audio.transcript[0].clone();
        localized_segment.id = Uuid::now_v7();
        localized_segment.voice_track_id = localized_id;
        localized_segment.text = "Texto localizado con tiempos propios.".into();
        project.audio.transcript.push(localized_segment);
        let original = project.clone();
        let mut profile = localized_profile(&project, Some(localized_id));
        profile.timing_locked = true;
        let error = project
            .apply_change(&crate::Change::UpsertDeliverable {
                profile: profile.clone(),
            })
            .unwrap_err();
        assert!(error.to_string().contains("explicit parent voice"));
        assert_eq!(project, original);
        profile.timing_locked = false;
        project
            .apply_change(&crate::Change::UpsertDeliverable {
                profile: profile.clone(),
            })
            .unwrap();
        let sidecar = caption_sidecar(&project, profile.id).unwrap();
        assert!(
            sidecar
                .body
                .contains("Texto localizado con tiempos propios.")
        );
        assert!(!sidecar.body.contains("Semantic edits remain editable."));
    }

    #[test]
    fn localized_equal_duration_uses_only_its_selected_manual_captions() {
        let mut project = fixture(AlignmentEvidence::Manual);
        project.deliverables[0].voice_track_id = Some(project.audio.voice_tracks[0].id);
        let localized_id = add_localized_voice(&mut project, 5);
        let mut localized_segment = project.audio.transcript[0].clone();
        localized_segment.id = Uuid::now_v7();
        localized_segment.voice_track_id = localized_id;
        localized_segment.text = "Texto localizado con tiempos propios.".into();
        project.audio.transcript.push(localized_segment);
        let parent = project.deliverables[0].clone();
        let original = caption_sidecar(&project, parent.id).unwrap();
        let mut profile = localized_profile(&project, Some(localized_id));
        profile.timing_locked = true;
        project
            .apply_change(&crate::Change::UpsertDeliverable {
                profile: profile.clone(),
            })
            .unwrap();
        let sidecar = caption_sidecar(&project, profile.id).unwrap();
        assert!(
            sidecar
                .body
                .contains("Texto localizado con tiempos propios.")
        );
        assert!(!sidecar.body.contains("Semantic edits remain editable."));
        assert_eq!(caption_sidecar(&project, parent.id).unwrap(), original);
        assert_eq!(project.deliverables[0], parent);
    }

    #[test]
    fn silent_localization_and_same_language_unbound_variants_remain_valid() {
        let mut silent = Project::new("Silent localization").unwrap();
        let mut profile = localized_profile(&silent, None);
        profile.captions = false;
        profile.burn_in_captions = false;
        profile.timing_locked = true;
        silent
            .apply_change(&crate::Change::UpsertDeliverable { profile })
            .unwrap();
        let mut project = fixture(AlignmentEvidence::Manual);
        let mut same_language = localized_profile(&project, None);
        same_language.language = project.deliverables[0].language.clone();
        same_language.timing_locked = true;
        let original = caption_sidecar(&project, project.deliverables[0].id).unwrap();
        project
            .apply_change(&crate::Change::UpsertDeliverable {
                profile: same_language.clone(),
            })
            .unwrap();
        assert_eq!(
            caption_sidecar(&project, same_language.id).unwrap().body,
            original.body
        );
    }

    #[test]
    fn legacy_unbound_localized_profile_cannot_export_inherited_captions() {
        let mut project = fixture(AlignmentEvidence::Manual);
        let mut profile = localized_profile(&project, None);
        profile.timing_locked = false;
        project.deliverables.push(profile.clone());
        let error = caption_sidecar(&project, profile.id).unwrap_err();
        assert!(
            error
                .to_string()
                .contains("requires an explicit locale voice track")
        );
    }

    #[test]
    fn rejected_localized_profile_update_preserves_existing_domain_state() {
        let mut project = fixture(AlignmentEvidence::Manual);
        let source_id = project.audio.voice_tracks[0].id;
        project.deliverables[0].voice_track_id = Some(source_id);
        let localized_id = add_localized_voice(&mut project, 5);
        let mut profile = localized_profile(&project, Some(localized_id));
        profile.timing_locked = true;
        project
            .apply_change(&crate::Change::UpsertDeliverable {
                profile: profile.clone(),
            })
            .unwrap();
        let original = project.clone();
        profile.voice_track_id = Some(source_id);
        assert!(
            project
                .apply_change(&crate::Change::UpsertDeliverable { profile })
                .is_err()
        );
        assert_eq!(
            project, original,
            "failed update must preserve the previously accepted profile"
        );
    }
    #[test]
    fn localized_implicit_parent_with_divergent_audio_and_captions_requires_selection() {
        let mut project = fixture(AlignmentEvidence::Manual);
        let transcript_voice = project.audio.voice_tracks[0].id;
        let active_voice = add_localized_voice(&mut project, 5);
        project.audio.active_voice_track_id = Some(active_voice);
        for timing_locked in [true, false] {
            let before = project.clone();
            let mut profile = localized_profile(&project, Some(transcript_voice));
            profile.timing_locked = timing_locked;
            let error = project
                .apply_change(&crate::Change::UpsertDeliverable { profile })
                .unwrap_err();
            assert!(
                error
                    .to_string()
                    .contains("explicit parent voice selection")
            );
            assert_eq!(project, before);
        }
    }
    #[test]
    fn delivery_readiness_rechecks_current_sources_while_drafts_remain_repairable() {
        let mut project = fixture(AlignmentEvidence::Manual);
        let original_voice = project.audio.voice_tracks[0].id;
        let localized_voice = add_localized_voice(&mut project, 5);
        project.audio.active_voice_track_id = Some(original_voice);
        let mut profile = localized_profile(&project, Some(localized_voice));
        profile.timing_locked = false;
        project
            .apply_change(&crate::Change::UpsertDeliverable {
                profile: profile.clone(),
            })
            .unwrap();
        validate_deliverable_voice_authority(&project, profile.id).unwrap();
        project
            .apply_change(&crate::Change::SetActiveVoiceTrack {
                track_id: localized_voice,
            })
            .unwrap();
        project.validate().unwrap();
        let before = project.clone();
        assert!(
            validate_deliverable_voice_authority(&project, profile.id)
                .unwrap_err()
                .to_string()
                .contains("explicit parent voice selection")
        );
        assert!(transcript_for_profile(&project, &profile).is_err());
        validate_deliverable_voice_authority(&project, project.deliverables[0].id).unwrap();
        assert_eq!(project, before);
        project
            .apply_change(&crate::Change::SetActiveVoiceTrack {
                track_id: original_voice,
            })
            .unwrap();
        validate_deliverable_voice_authority(&project, profile.id).unwrap();
    }
}
