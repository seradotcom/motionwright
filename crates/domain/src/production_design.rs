//! Persistent creative decisions. Execution and authorization remain in the existing service/SDK.
use crate::*;
use sha2::{Digest, Sha256};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct ProductionDesign {
    /// Typed author-declared scene continuity; absence remains legacy source.
    #[serde(
        default,
        skip_serializing_if = "Vec::is_empty",
        deserialize_with = "crate::scene_boundary::deserialize_scene_boundaries"
    )]
    pub scene_boundaries: Vec<SceneBoundary>,
    /// Per-profile authored intent; global audio gains remain in AudioState.
    #[serde(
        default,
        skip_serializing_if = "BTreeMap::is_empty",
        deserialize_with = "crate::delivery_recipe::deserialize_delivery_recipes"
    )]
    pub delivery_recipes: BTreeMap<Uuid, DeliveryRecipe>,
    #[serde(default)]
    pub plan: Option<ProductionPlan>,
    #[serde(default)]
    pub heroes: Vec<ProductHeroInstance>,
    #[serde(default)]
    pub capsules: Vec<NativeCapsule>,
    #[serde(default)]
    pub patches: Vec<CreativePatchRecord>,
    #[serde(default)]
    pub procedural_fields: Vec<ProceduralFieldInstance>,
    #[serde(default)]
    pub brand_profile: Option<BrandProfile>,
    /// Author-recorded permission to copy exact original font bytes; no legal or native grant.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub font_portable_copies: Vec<FontPortableCopyDeclaration>,
    #[serde(default)]
    pub taste_profile: Option<TasteProfile>,
    #[serde(default)]
    pub brand_exceptions: Vec<BrandException>,
    #[serde(default)]
    pub project_decisions: Vec<CreativeDecision>,
    /// User-recorded source protection, not a signed identity/right claim.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub narration_take_lock: Option<NarrationTakeLock>,
    /// Generic rights-attested original UI stages, never third-party devices.
    #[serde(default)]
    pub stages: Vec<ProductStageInstance>,
    /// Append-only source records, not certified screenshots or client evidence.
    #[serde(default)]
    pub captures: Vec<CaptureSourceRecord>,
    /// Claim payload at capture admission, keyed by immutable capture ID.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub capture_claim_bindings: BTreeMap<Uuid, Claim>,
    /// Explicit first-party synthetic source tiles inside original editable
    /// ProductStage cards. No asset URI/code is stored or executed here.
    #[serde(default)]
    pub stage_capture_cards: Vec<StageCaptureCard>,
    /// Optional original two-source layouts; legacy wire remains unchanged.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub capture_boards: Vec<CaptureBoard>,
    /// Versioned, source-bound measured JSON/CSV tables (not live external feeds).
    #[serde(default)]
    pub measured_tables: Vec<MeasuredTable>,
    /// Exact scene+node dependency graph with persisted projection baseline.
    #[serde(default)]
    pub measured_bindings: Vec<MeasuredBinding>,
    /// Latest scoped invalidation notice, not a completed render-cache purge.
    #[serde(default)]
    pub last_measured_impact: Option<MeasuredDataImpact>,
    /// Original semantic 2D camera pans. No 3D orbit or optical dolly claim.
    #[serde(default)]
    pub camera_reframes: Vec<CameraReframe>,
    /// Typed semantic source; absence preserves pre-Graph document serialization.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub semantic_graphs: Vec<SemanticGraph>,
    /// Original data-only creative playbooks, never executable skills.
    #[serde(default)]
    pub evaluator_bundles: Vec<CreativeEvaluatorBundle>,
    /// Source-revision-bound technical observations; human taste abstains.
    #[serde(default)]
    pub evaluation_reports: Vec<CreativeEvaluationReport>,
    /// Versioned author-declared identities, not authenticated likeness rights.
    #[serde(default)]
    pub identity_origins: Vec<IdentityOriginRecord>,
    /// Immutable revocations; cannot re-register a source to bypass refusal.
    #[serde(default)]
    pub identity_revocations: Vec<IdentityRevocation>,
    /// Source-bound, non-executable semantic component candidates.
    #[serde(default)]
    pub distillations: Vec<ComponentDistillationProposal>,
    /// Provenance of editable Canvas objects created from reviewed variants.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub distillation_instances: Vec<DistilledComponentInstance>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProductionPlan {
    pub objective: String,
    pub audience: String,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_audience_preferences"
    )]
    pub audience_preferences: Option<AudiencePreferences>,
    pub concept: String,
    pub reference_constraints: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub reference_analyses: Vec<ReferenceAnalysis>,
    pub exclusions: Vec<String>,
    pub shots: Vec<PlannedShot>,
    pub clock: ProductionClock,
    /// Approval is a user decision recorded through ordinary revisioned changes,
    /// not an authentication credential and never a technical/creative quality PASS.
    pub approval: Option<PlanApproval>,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AudiencePreferences {
    pub terminology: AudienceTerminology,
    pub information_density: AudienceInformationDensity,
}

fn deserialize_audience_preferences<'de, D>(
    deserializer: D,
) -> std::result::Result<Option<AudiencePreferences>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    AudiencePreferences::deserialize(deserializer).map(Some)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AudienceTerminology {
    Plain,
    Mixed,
    Technical,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AudienceInformationDensity {
    Low,
    Medium,
    High,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PlanApproval {
    pub reviewer: String,
    pub note: String,
    pub content_sha256: String,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PlannedShot {
    pub scene_id: Uuid,
    pub purpose: String,
    pub claim_ids: Vec<Uuid>,
    pub asset_ids: Vec<Uuid>,
    pub evidence_kind: NarrativeEvidenceKind,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NarrativeEvidenceKind {
    GraphicStudy,
    RealCapture,
    LicensedFootage,
    SyntheticLabeled,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum ProductionClock {
    Timeline,
    Voice {
        voice_track_id: Uuid,
    },
    Music {
        asset_id: Uuid,
        beats: Vec<RationalTime>,
    },
}

pub(crate) fn design_text(value: &str, max: usize, label: &str) -> Result<()> {
    if value.trim().is_empty()
        || value.len() > max
        || value.chars().any(|c| c.is_control() && c != '\n')
    {
        return Err(DomainError::Invalid(format!("invalid {label}")));
    }
    Ok(())
}
fn text_list(values: &[String], max: usize) -> Result<()> {
    if values.len() > max {
        return Err(DomainError::Invalid(
            "creative decision list is too large".into(),
        ));
    }
    for value in values {
        design_text(value, 2000, "creative decision")?;
    }
    Ok(())
}
fn digest(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReferenceUseBasis {
    OwnerOriginal,
    PermissionConfirmed,
}

/// An author's observations about one exact local reference. This record
/// supplies constraints for original design; it carries no claim or rights approval.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReferenceAnalysis {
    pub asset_id: Uuid,
    pub source_sha256: String,
    pub permission_basis: ReferenceUseBasis,
    pub permission_note: String,
    pub hierarchy: String,
    pub framing: String,
    pub transition: Option<String>,
    pub rhythm: Option<String>,
    pub constraint: String,
}

impl ReferenceAnalysis {
    fn validate(&self, assets: &[Asset]) -> Result<()> {
        let source = assets.iter().find(|asset| asset.id == self.asset_id);
        let media_type = source
            .filter(|asset| asset.content_sha256.as_deref() == Some(self.source_sha256.as_str()))
            .filter(|_| digest(&self.source_sha256))
            .map(|asset| asset.media_type.as_str())
            .ok_or_else(|| {
                DomainError::Invalid(
                    "reference analysis source identity changed or is missing".into(),
                )
            })?;
        design_text(&self.permission_note, 500, "reference use permission note")?;
        design_text(&self.hierarchy, 2000, "reference hierarchy observation")?;
        design_text(&self.framing, 2000, "reference framing observation")?;
        design_text(&self.constraint, 2000, "original design constraint")?;
        match (media_type, &self.transition, &self.rhythm) {
            (kind, Some(transition), Some(rhythm)) if kind.starts_with("video/") => {
                design_text(transition, 2000, "reference transition observation")?;
                design_text(rhythm, 2000, "reference rhythm observation")?;
            }
            (kind, None, None) if kind.starts_with("image/") => {}
            _ => return Err(DomainError::Invalid(
                "reference analysis requires a still image or a video with both temporal observations".into()
            )),
        }
        Ok(())
    }
}

pub const MAX_REFERENCE_ANALYSES: usize = 16;

impl ProductionPlan {
    pub(crate) fn references_analysis_source(&self, asset_id: Uuid) -> bool {
        self.reference_analyses
            .iter()
            .any(|analysis| analysis.asset_id == asset_id)
    }

    pub fn content_digest(&self) -> Result<String> {
        let mut content = self.clone();
        content.approval = None;
        let encoded =
            serde_json::to_vec(&content).map_err(|e| DomainError::Invalid(e.to_string()))?;
        Ok(hex::encode(Sha256::digest(encoded)))
    }
    pub fn validate(
        &self,
        scenes: &[Scene],
        assets: &[Asset],
        brief: &Brief,
        audio: &AudioState,
    ) -> Result<()> {
        design_text(&self.objective, 8000, "production objective")?;
        design_text(&self.audience, 2000, "production audience")?;
        design_text(&self.concept, 12000, "production concept")?;
        text_list(&self.reference_constraints, 64)?;
        let mut analyzed = BTreeSet::new();
        if self.reference_analyses.len() > MAX_REFERENCE_ANALYSES
            || self
                .reference_analyses
                .iter()
                .any(|analysis| !analyzed.insert(analysis.asset_id))
        {
            return Err(DomainError::Invalid(
                "too many or duplicate reference analyses".into(),
            ));
        }
        for analysis in &self.reference_analyses {
            analysis.validate(assets)?;
        }
        text_list(&self.exclusions, 64)?;
        if self.shots.is_empty() || self.shots.len() > 256 {
            return Err(DomainError::Invalid("plan requires 1..=256 shots".into()));
        }
        let mut seen = BTreeSet::new();
        for shot in &self.shots {
            if !scenes.iter().any(|scene| scene.id == shot.scene_id) || !seen.insert(shot.scene_id)
            {
                return Err(DomainError::Invalid(
                    "production plan scene is missing or duplicated".into(),
                ));
            }
            design_text(&shot.purpose, 4000, "shot purpose")?;
            if shot.claim_ids.len() > 128 || shot.asset_ids.len() > 128 {
                return Err(DomainError::Invalid(
                    "production shot references exceed budget".into(),
                ));
            }
            let claims: BTreeSet<_> = shot.claim_ids.iter().collect();
            let media: BTreeSet<_> = shot.asset_ids.iter().collect();
            if claims.len() != shot.claim_ids.len()
                || media.len() != shot.asset_ids.len()
                || claims
                    .iter()
                    .any(|id| !brief.claims.iter().any(|claim| claim.id == **id))
                || media
                    .iter()
                    .any(|id| !assets.iter().any(|asset| asset.id == **id))
            {
                return Err(DomainError::Invalid(
                    "production shot has duplicate or unknown evidence references".into(),
                ));
            }
            if matches!(
                shot.evidence_kind,
                NarrativeEvidenceKind::RealCapture | NarrativeEvidenceKind::LicensedFootage
            ) && (shot.asset_ids.is_empty()
                || shot.asset_ids.iter().any(|id| {
                    assets
                        .iter()
                        .find(|asset| asset.id == *id)
                        .is_none_or(|asset| {
                            asset
                                .content_sha256
                                .as_deref()
                                .is_none_or(|sha| !digest(sha))
                        })
                }))
            {
                return Err(DomainError::Invalid("real/footage evidence needs digest-bound assets; a graphic is not proof of product behavior".into()));
            }
        }
        match &self.clock {
            ProductionClock::Timeline => {}
            ProductionClock::Voice { voice_track_id } => {
                if !audio
                    .voice_tracks
                    .iter()
                    .any(|track| track.id == *voice_track_id)
                {
                    return Err(DomainError::Invalid(
                        "production voice clock is unavailable".into(),
                    ));
                }
            }
            ProductionClock::Music { asset_id, beats } => {
                if !assets.iter().any(|asset| {
                    asset.id == *asset_id
                        && asset.media_type.starts_with("audio/")
                        && asset.content_sha256.is_some()
                }) || beats.is_empty()
                    || beats.len() > 20000
                    || beats.iter().any(|at| !non_negative(*at))
                    || beats.windows(2).any(|pair| pair[0] >= pair[1])
                {
                    return Err(DomainError::Invalid(
                        "music clock needs a measured asset and strictly ordered nonnegative beats"
                            .into(),
                    ));
                }
            }
        }
        if let Some(approval) = &self.approval {
            design_text(&approval.reviewer, 200, "plan reviewer")?;
            design_text(&approval.note, 2000, "plan approval note")?;
            if approval.content_sha256 != self.content_digest()? {
                return Err(DomainError::Invalid(
                    "plan approval is stale; approve the current content digest".into(),
                ));
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Fidelity {
    Native,
    Translated,
    Baked,
    Approximate,
    Unavailable,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FidelityReport {
    pub renderer: String,
    pub renderer_version: String,
    pub visual: Fidelity,
    pub temporal: Fidelity,
    pub structural: Fidelity,
    pub editable: Fidelity,
    pub losses: Vec<String>,
    pub evidence_sha256: Option<String>,
}
impl FidelityReport {
    pub fn validate(&self) -> Result<()> {
        design_text(&self.renderer, 128, "renderer identity")?;
        design_text(&self.renderer_version, 128, "renderer version")?;
        text_list(&self.losses, 128)?;
        if self
            .evidence_sha256
            .as_deref()
            .is_some_and(|sha| !digest(sha))
        {
            return Err(DomainError::Invalid(
                "invalid fidelity evidence digest".into(),
            ));
        }
        if [self.visual, self.temporal, self.structural, self.editable]
            .iter()
            .any(|f| !matches!(f, Fidelity::Native | Fidelity::Translated))
            && self.losses.is_empty()
        {
            return Err(DomainError::Invalid(
                "lossy or unavailable fidelity must explain the losses".into(),
            ));
        }
        Ok(())
    }
    /// No implication that a native representation has been rendered or reviewed.
    pub fn usable_without_loss_consent(&self) -> bool {
        [self.visual, self.temporal, self.structural, self.editable]
            .iter()
            .all(|f| matches!(f, Fidelity::Native | Fidelity::Translated))
            && self.losses.is_empty()
            && self.evidence_sha256.is_some()
    }
}

/// Owner-authored, source-linked property conversion classification.
/// This is NOT an independent native readback or a provider operation grant.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NativePropertyFidelity {
    /// Dotted, bounded semantic path (e.g. camera.focal_length).
    pub path: String,
    pub fidelity: Fidelity,
    /// An explicit description of baked/approximate/unavailable losses.
    pub loss_note: Option<String>,
}
impl NativePropertyFidelity {
    pub fn validate(&self) -> Result<()> {
        if self.path.len() > 128
            || self.path.is_empty()
            || self.path.split('.').count() > 5
            || self.path.split('.').any(|part| {
                part.is_empty()
                    || matches!(part, "__proto__" | "prototype" | "constructor")
                    || !part.as_bytes()[0].is_ascii_alphabetic()
                    || !part.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
            })
        {
            return Err(DomainError::Invalid(
                "invalid semantic native property path".into(),
            ));
        }
        if let Some(note) = &self.loss_note {
            design_text(note, 500, "property loss note")?;
        }
        if matches!(
            self.fidelity,
            Fidelity::Baked | Fidelity::Approximate | Fidelity::Unavailable
        ) && self.loss_note.is_none()
        {
            return Err(DomainError::Invalid(
                "lossy property negotiation must describe the original information lost".into(),
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NativeCapsule {
    pub id: Uuid,
    pub scene_id: Uuid,
    /// Immutable application blob. A path, command or imported grant is not accepted.
    pub source_asset_id: Uuid,
    pub source_sha256: String,
    pub label: String,
    pub fidelity: FidelityReport,
    pub editable_parameters: Vec<String>,
    pub native_editor_hint: String,
    /// Optional for legacy capsules. New entries are claims, not source readback.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub property_fidelity: Vec<NativePropertyFidelity>,
}
impl NativeCapsule {
    pub fn validate(&self, scenes: &[Scene], assets: &[Asset]) -> Result<()> {
        design_text(&self.label, 256, "native capsule label")?;
        design_text(&self.native_editor_hint, 256, "native editor label")?;
        self.fidelity.validate()?;
        text_list(&self.editable_parameters, 64)?;
        if self.property_fidelity.len() > 64 {
            return Err(DomainError::Invalid(
                "native source property fidelity exceeds 64 entries".into(),
            ));
        }
        let mut semantic_paths = BTreeSet::new();
        for property in &self.property_fidelity {
            property.validate()?;
            if !semantic_paths.insert(&property.path) {
                return Err(DomainError::Invalid(
                    "duplicate native property fidelity path".into(),
                ));
            }
        }
        if !digest(&self.source_sha256)
            || !scenes.iter().any(|scene| scene.id == self.scene_id)
            || !assets.iter().any(|asset| {
                asset.id == self.source_asset_id
                    && asset.content_sha256.as_deref() == Some(&self.source_sha256)
            })
        {
            return Err(DomainError::Invalid(
                "native capsule must preserve an existing digest-bound source asset and scene"
                    .into(),
            ));
        }
        Ok(())
    }
}
impl ProductionDesign {
    pub fn validate(
        &self,
        scenes: &[Scene],
        assets: &[Asset],
        brief: &Brief,
        audio: &AudioState,
    ) -> Result<()> {
        self.validate_scene_boundaries()?;
        crate::creative_revisions::validate_creative_patch_records(&self.patches)?;
        self.validate_font_portable_copy_declarations()?;
        if let Some(lock) = &self.narration_take_lock {
            lock.validate(audio, assets)?;
        }
        validate_brand_governance(
            &self.brand_profile,
            &self.brand_exceptions,
            &self.taste_profile,
            &self.project_decisions,
            scenes,
            &self.heroes,
            (&self.stages, &self.procedural_fields),
        )?;
        self.validate_measured_data(scenes, assets)?;
        if self.heroes.len() > 64 || self.capsules.len() > 256 || self.stages.len() > 16 {
            return Err(DomainError::Invalid(
                "production design collection is too large".into(),
            ));
        }
        let mut ids = BTreeSet::new();
        let mut hero_scenes = BTreeSet::new();
        for hero in &self.heroes {
            hero.validate()?;
            // Conceptual comparisons and illustrative quotations may not
            // silently lose their safety disclosure while still attached.
            if matches!(
                hero.config.layout,
                HeroLayout::ContrastComparison | HeroLayout::EditorialQuote
            ) {
                let source = hero
                    .baseline
                    .iter()
                    .find(|node| node.id == hero_node_id(hero.id, "disclosure"))
                    .ok_or_else(|| {
                        DomainError::Invalid("craft disclosure baseline missing".into())
                    })?;
                let scene = scenes
                    .iter()
                    .find(|scene| scene.id == hero.scene_id)
                    .ok_or_else(|| DomainError::Invalid("craft source scene missing".into()))?;
                let actual = scene
                    .nodes
                    .iter()
                    .find(|node| node.id == source.id)
                    .ok_or_else(|| {
                        DomainError::Invalid("bound craft safety disclosure was removed".into())
                    })?;
                // Visibility, positioning, paint, z-order and animation are
                // part of the disclaimer. A text-only comparison permits
                // opacity=0 and other silent removal of its meaning.
                // Property locks are editing permissions, not visible output.
                let mut visible = actual.clone();
                visible.property_locks = source.property_locks.clone();
                if source.kind != "text" || visible != *source {
                    return Err(DomainError::Invalid(
                        "bound craft safety disclosure was changed, hidden or falsely certified; detach first".into()
                    ));
                }
            }
            if !ids.insert(hero.id)
                || !hero_scenes.insert(hero.scene_id)
                || !scenes.iter().any(|scene| scene.id == hero.scene_id)
            {
                return Err(DomainError::Invalid(
                    "duplicate or orphaned component instance".into(),
                ));
            }
        }
        ids.clear();
        let mut stage_scenes = BTreeSet::new();
        for stage in &self.stages {
            stage.validate(scenes)?;
            if !ids.insert(stage.id)
                || !stage_scenes.insert(stage.scene_id)
                || hero_scenes.contains(&stage.scene_id)
            {
                return Err(DomainError::Invalid(
                    "duplicate or overlapping ProductStage component".into(),
                ));
            }
        }
        ids.clear();
        for capsule in &self.capsules {
            capsule.validate(scenes, assets)?;
            if !ids.insert(capsule.id) {
                return Err(DomainError::Invalid("duplicate native capsule".into()));
            }
        }
        if self.procedural_fields.len() > PROCEDURAL_MAX_FIELDS {
            return Err(DomainError::Invalid(
                "procedural field budget exceeded".into(),
            ));
        }
        let mut procedural_ids = BTreeSet::new();
        let mut procedural_scenes = BTreeSet::new();
        for field in &self.procedural_fields {
            field.validate()?;
            if !procedural_ids.insert(field.id)
                || !procedural_scenes.insert(field.scene_id)
                || !scenes.iter().any(|scene| {
                    scene.id == field.scene_id && scene.renderer == RendererKind::MotionCanvas
                })
            {
                return Err(DomainError::Invalid(
                    "procedural fields require unique identities, one per Motion Canvas scene"
                        .into(),
                ));
            }
        }
        if let Some(plan) = &self.plan {
            plan.validate(scenes, assets, brief, audio)?;
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreativePatch {
    pub scene_id: Uuid,
    pub base_revision: u64,
    pub rationale: String,
    pub edits: Vec<ScopedCanvasEdit>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum ScopedCanvasEdit {
    Text {
        node_id: Uuid,
        text: String,
    },
    Style {
        node_id: Uuid,
        style: NodeStyle,
    },
    Transform {
        node_id: Uuid,
        transform: CanvasTransform,
    },
    Keyframe {
        node_id: Uuid,
        keyframe: CanvasKeyframe,
    },
    /// Replace the complete authored track, including deliberate removal.
    Motion {
        node_id: Uuid,
        keyframes: Vec<CanvasKeyframe>,
    },
}
impl ScopedCanvasEdit {
    pub fn node_id(&self) -> Uuid {
        match self {
            Self::Text { node_id, .. }
            | Self::Style { node_id, .. }
            | Self::Transform { node_id, .. }
            | Self::Keyframe { node_id, .. }
            | Self::Motion { node_id, .. } => *node_id,
        }
    }
    fn change(&self, scene_id: Uuid) -> Change {
        match self {
            Self::Text { node_id, text } => Change::UpdateCanvasText {
                scene_id,
                node_id: *node_id,
                text: Some(text.clone()),
            },
            Self::Style { node_id, style } => Change::UpdateCanvasStyle {
                scene_id,
                node_id: *node_id,
                style: style.clone(),
            },
            Self::Transform { node_id, transform } => Change::TransformCanvasNode {
                scene_id,
                node_id: *node_id,
                transform: *transform,
            },
            Self::Keyframe { node_id, keyframe } => Change::SetCanvasKeyframe {
                scene_id,
                node_id: *node_id,
                keyframe: keyframe.clone(),
            },
            Self::Motion { node_id, keyframes } => Change::SetCanvasMotionKeyframes {
                scene_id,
                node_id: *node_id,
                keyframes: keyframes.clone(),
            },
        }
    }
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreativePatchPreview {
    pub source_revision: u64,
    pub scene_id: Uuid,
    pub before: Vec<CanvasNode>,
    pub after: Vec<CanvasNode>,
    pub dirty_start: RationalTime,
    pub dirty_end: RationalTime,
    pub kind: String,
}
impl Project {
    pub fn preview_creative_patch(&self, patch: &CreativePatch) -> Result<CreativePatchPreview> {
        self.ensure_unlocked(
            &self.resource_key(),
            &[
                LockKind::Content,
                LockKind::Style,
                LockKind::Position,
                LockKind::Timing,
            ],
        )?;
        if patch.base_revision != self.revision {
            return Err(DomainError::Invalid("creative patch base is stale".into()));
        }
        design_text(&patch.rationale, 4000, "creative patch rationale")?;
        if patch.edits.is_empty() || patch.edits.len() > 128 {
            return Err(DomainError::Invalid(
                "creative patch requires 1..=128 scoped edits".into(),
            ));
        }
        let source = self
            .scenes
            .iter()
            .find(|scene| scene.id == patch.scene_id)
            .ok_or_else(|| DomainError::NotFound(format!("scene:{}", patch.scene_id)))?;
        let scope: BTreeSet<_> = patch.edits.iter().map(ScopedCanvasEdit::node_id).collect();
        if scope
            .iter()
            .any(|id| !source.nodes.iter().any(|node| node.id == *id))
        {
            return Err(DomainError::Invalid(
                "patch target is outside the selected scene".into(),
            ));
        }
        let mut candidate = self.clone();
        let mut paired = BTreeSet::new();
        for edit in &patch.edits {
            let id = edit.node_id();
            if matches!(
                edit,
                ScopedCanvasEdit::Transform { .. } | ScopedCanvasEdit::Motion { .. }
            ) {
                if paired.contains(&id) {
                    continue;
                }
                // A single base frame and a single complete track form one pose.
                // Never reorder ambiguous repeated edits or individual key edits.
                let transforms: Vec<_> = patch
                    .edits
                    .iter()
                    .filter_map(|entry| match entry {
                        ScopedCanvasEdit::Transform { node_id, transform } if *node_id == id => {
                            Some(transform)
                        }
                        _ => None,
                    })
                    .collect();
                let motions: Vec<_> = patch
                    .edits
                    .iter()
                    .filter_map(|entry| match entry {
                        ScopedCanvasEdit::Motion { node_id, keyframes } if *node_id == id => {
                            Some(keyframes)
                        }
                        _ => None,
                    })
                    .collect();
                let has_single_keys = patch.edits.iter().any(|entry| {
                    matches!(entry,
                    ScopedCanvasEdit::Keyframe { node_id, .. } if *node_id == id)
                });
                if transforms.len() == 1 && motions.len() == 1 && !has_single_keys {
                    candidate.apply_canvas_motion(
                        patch.scene_id,
                        id,
                        motions[0],
                        Some(transforms[0]),
                    )?;
                    candidate.validate()?;
                    paired.insert(id);
                    continue;
                }
            }
            candidate.apply_change(&edit.change(patch.scene_id))?;
        }
        let after = candidate
            .scenes
            .iter()
            .find(|scene| scene.id == patch.scene_id)
            .expect("scoped edits cannot delete a scene");
        Ok(CreativePatchPreview {
            source_revision: self.revision,
            scene_id: patch.scene_id,
            before: source
                .nodes
                .iter()
                .filter(|n| scope.contains(&n.id))
                .cloned()
                .collect(),
            after: after
                .nodes
                .iter()
                .filter(|n| scope.contains(&n.id))
                .cloned()
                .collect(),
            dirty_start: source.start,
            dirty_end: source
                .start
                .checked_add(source.duration)
                .map_err(|e| DomainError::Invalid(e.to_string()))?,
            kind: "semantic_diff_full_scene_invalidation_not_pixel_verification".into(),
        })
    }
    pub(crate) fn apply_creative_patch(&mut self, patch: &CreativePatch) -> Result<()> {
        let preview = self.preview_creative_patch(patch)?;
        self.commit_creative_preview(preview, patch.rationale.clone(), None)
    }
}
