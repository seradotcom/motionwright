use super::*;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashSet};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct BranchState {
    #[serde(default)]
    pub scenes: Vec<Scene>,
    #[serde(default)]
    pub markers: Vec<Marker>,
    #[serde(default)]
    pub locks: Vec<ProjectLock>,
    #[serde(default)]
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
    pub production_design: ProductionDesign,
}

fn same_scene_except_objective(left: &Scene, right: &Scene) -> bool {
    let Scene {
        id,
        name,
        objective: _,
        start,
        duration,
        renderer,
        status,
        beats,
        nodes,
        camera,
    } = left;
    *id == right.id
        && *name == right.name
        && *start == right.start
        && *duration == right.duration
        && *renderer == right.renderer
        && *status == right.status
        && *beats == right.beats
        && *nodes == right.nodes
        && *camera == right.camera
}

fn scene_content_changed(before: &Scene, after: &Scene) -> bool {
    before.name != after.name
        || before.objective != after.objective
        || before.status != after.status
        || before.nodes.len() != after.nodes.len()
        || before.nodes.iter().zip(&after.nodes).any(|(left, right)| {
            left.id != right.id
                || left.name != right.name
                || left.kind != right.kind
                || left.parent_id != right.parent_id
                || left.text != right.text
                || left.property_locks != right.property_locks
        })
}

fn canvas_style_changed(before: &Scene, after: &Scene) -> bool {
    let styles: BTreeMap<_, _> = before
        .nodes
        .iter()
        .map(|node| (node.id, &node.style))
        .collect();
    after.nodes.iter().any(|node| {
        styles
            .get(&node.id)
            .is_some_and(|style| *style != &node.style)
    })
}

fn canvas_motion_tracks(scene: Option<&Scene>) -> BTreeMap<Uuid, &[CanvasKeyframe]> {
    scene
        .into_iter()
        .flat_map(|scene| &scene.nodes)
        .filter(|node| !node.keyframes.is_empty())
        .map(|node| (node.id, node.keyframes.as_slice()))
        .collect()
}

fn canvas_layout_changed(before: &Scene, after: &Scene) -> bool {
    before.camera != after.camera
        || before.nodes.len() != after.nodes.len()
        || before.nodes.iter().zip(&after.nodes).any(|(left, right)| {
            left.id != right.id
                || left.kind != right.kind
                || left.parent_id != right.parent_id
                || left.coordinate_space != right.coordinate_space
                || left.z_index != right.z_index
                || canvas::node_transform(left) != canvas::node_transform(right)
                || left.keyframes != right.keyframes
                || left.relations != right.relations
        })
}

fn merge_branch_scenes(base: &[Scene], target: &[Scene], source: &[Scene]) -> Option<Vec<Scene>> {
    if source == base || source == target {
        return Some(target.to_vec());
    }
    if target == base {
        return Some(source.to_vec());
    }

    // Only editorial wording can be merged across independently edited scenes.
    // Reordering, timing and changes to connected state still use the vector conflict.
    if base.len() != target.len() || base.len() != source.len() {
        return None;
    }
    base.iter()
        .zip(target)
        .zip(source)
        .map(|((base, target), source)| {
            if !same_scene_except_objective(base, target)
                || !same_scene_except_objective(base, source)
            {
                return None;
            }
            if source.objective == base.objective || source.objective == target.objective {
                Some(target.clone())
            } else if target.objective == base.objective {
                Some(source.clone())
            } else {
                None
            }
        })
        .collect()
}

impl BranchState {
    fn validate(&self, assets: &[Asset]) -> Result<()> {
        let mut scene_ids = HashSet::new();
        for scene in &self.scenes {
            scene.validate()?;
            if !scene_ids.insert(scene.id) {
                return Err(DomainError::Invalid(
                    "duplicate scene id in branch state".into(),
                ));
            }
        }

        let mut marker_ids = HashSet::new();
        for marker in &self.markers {
            if !marker_ids.insert(marker.id) || !non_negative(marker.at) || marker.label.len() > 160
            {
                return Err(DomainError::Invalid(
                    "invalid marker in branch state".into(),
                ));
            }
        }

        let mut lock_ids = BTreeSet::new();
        for lock in &self.locks {
            if !lock_ids.insert(lock.id) || lock.resource.is_empty() || lock.note.len() > 500 {
                return Err(DomainError::Invalid("invalid lock in branch state".into()));
            }
        }

        validate_deliverables(&self.deliverables)?;

        self.brief.validate()?;
        self.narrative.validate()?;
        validate_narrative_realizations(&self.narrative, &self.scenes)?;
        self.audio.validate()?;
        self.visual_language.validate()?;
        self.production_design
            .validate(&self.scenes, assets, &self.brief, &self.audio)?;
        self.production_design.validate_delivery_recipes(
            &self.scenes,
            assets,
            &self.deliverables,
        )?;
        self.production_design
            .validate_semantic_graphs(&self.scenes, &self.deliverables)?;
        validate_semantic_graph_lock_resources(&self.locks)?;

        if self.proposal_sets.len() > 512 || self.model_invocations.len() > 10_000 {
            return Err(DomainError::Invalid(
                "branch creative collection is too large".into(),
            ));
        }
        for set in &self.proposal_sets {
            set.validate()?;
        }
        for receipt in &self.model_invocations {
            receipt.validate()?;
        }

        let asset_ids: HashSet<_> = assets.iter().map(|asset| asset.id).collect();
        for claim in self.brief.all_claims() {
            if let Some(SourceReference::Asset { asset_id }) = &claim.source
                && !asset_ids.contains(asset_id)
            {
                return Err(DomainError::Invalid(
                    "branch claim references an unknown asset".into(),
                ));
            }
        }
        for track in &self.audio.voice_tracks {
            let asset = assets
                .iter()
                .find(|asset| asset.id == track.asset_id)
                .ok_or_else(|| {
                    DomainError::Invalid("branch voice track references an unknown asset".into())
                })?;
            if !asset.media_type.starts_with("audio/")
                || asset.content_sha256.as_deref() != Some(track.source_sha256.as_str())
            {
                return Err(DomainError::Invalid(
                    "branch voice track does not match its audio asset".into(),
                ));
            }
        }
        Ok(())
    }

    fn merge(
        base: &Self,
        target: &Self,
        source: &Self,
    ) -> std::result::Result<Self, Vec<&'static str>> {
        fn field<T: Clone + PartialEq>(
            name: &'static str,
            base: &T,
            target: &T,
            source: &T,
            conflicts: &mut Vec<&'static str>,
        ) -> T {
            if source == base || source == target {
                target.clone()
            } else if target == base {
                source.clone()
            } else {
                conflicts.push(name);
                target.clone()
            }
        }

        let mut conflicts = Vec::new();
        let merged = Self {
            production_design: field(
                "production_design",
                &base.production_design,
                &target.production_design,
                &source.production_design,
                &mut conflicts,
            ),
            scenes: merge_branch_scenes(&base.scenes, &target.scenes, &source.scenes)
                .unwrap_or_else(|| {
                    conflicts.push("scenes");
                    target.scenes.clone()
                }),
            markers: field(
                "markers",
                &base.markers,
                &target.markers,
                &source.markers,
                &mut conflicts,
            ),
            locks: field(
                "locks",
                &base.locks,
                &target.locks,
                &source.locks,
                &mut conflicts,
            ),
            deliverables: field(
                "deliverables",
                &base.deliverables,
                &target.deliverables,
                &source.deliverables,
                &mut conflicts,
            ),
            brief: field(
                "brief",
                &base.brief,
                &target.brief,
                &source.brief,
                &mut conflicts,
            ),
            narrative: field(
                "narrative",
                &base.narrative,
                &target.narrative,
                &source.narrative,
                &mut conflicts,
            ),
            audio: field(
                "audio",
                &base.audio,
                &target.audio,
                &source.audio,
                &mut conflicts,
            ),
            visual_language: field(
                "visual_language",
                &base.visual_language,
                &target.visual_language,
                &source.visual_language,
                &mut conflicts,
            ),
            proposal_sets: field(
                "proposal_sets",
                &base.proposal_sets,
                &target.proposal_sets,
                &source.proposal_sets,
                &mut conflicts,
            ),
            model_invocations: field(
                "model_invocations",
                &base.model_invocations,
                &target.model_invocations,
                &source.model_invocations,
                &mut conflicts,
            ),
        };
        if conflicts.is_empty() {
            Ok(merged)
        } else {
            Err(conflicts)
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BranchWorkspace {
    pub branch_id: Uuid,
    pub base_revision: u64,
    pub base_state: BranchState,
    pub current_state: BranchState,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReviewKind {
    Technical,
    Creative,
    Editorial,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReviewStatus {
    Open,
    Resolved,
    Dismissed,
    NeedsRecheck,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReviewAnchor {
    #[serde(deserialize_with = "crate::semantic_graph::deserialize_semantic_graph_resource")]
    pub resource: String,
    pub branch_id: Uuid,
    pub revision: u64,
    pub start: Option<RationalTime>,
    pub end: Option<RationalTime>,
    pub locale: Option<String>,
    pub profile_id: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claim_binding_sha256: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreativeReview {
    pub id: Uuid,
    pub kind: ReviewKind,
    pub anchor: ReviewAnchor,
    pub body: String,
    pub status: ReviewStatus,
    pub resolution: Option<String>,
    pub created_at: UtcTimestamp,
    pub resolved_at: Option<UtcTimestamp>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub superseded_by: Option<Uuid>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MergeRecord {
    pub id: Uuid,
    pub source_branch: Uuid,
    pub target_branch: Uuid,
    pub base_revision: u64,
    pub committed_revision: Option<u64>,
    pub merged_at: UtcTimestamp,
}

impl CreativeReview {
    fn is_claim_review_replacement(&self, replacement: &Self) -> bool {
        let old = &self.anchor;
        let new = &replacement.anchor;
        old.resource.starts_with("claim:")
            && old.resource == new.resource
            && self.kind == replacement.kind
            && new.branch_id == old.branch_id
            && new.revision > old.revision
            && new.start == old.start
            && new.end == old.end
            && new.locale == old.locale
            && new.profile_id == old.profile_id
            && new.claim_binding_sha256.is_some()
            && new.claim_binding_sha256 != old.claim_binding_sha256
    }

    fn validate(&self, project: &Project) -> Result<()> {
        // Historical Graph reviews may outlive their target, but their resource
        // identity must retain the same unambiguous spelling as Graph locks.
        validate_semantic_graph_resource_spelling(&self.anchor.resource)?;
        if self.body.trim().is_empty()
            || self.body.len() > 8_000
            || self.anchor.resource.trim().is_empty()
            || self.anchor.resource.len() > 512
            || self.anchor.revision > project.revision
            || self
                .anchor
                .claim_binding_sha256
                .as_ref()
                .is_some_and(|digest| {
                    !self.anchor.resource.starts_with("claim:")
                        || digest.len() != 64
                        || !digest
                            .bytes()
                            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
                })
            || !project
                .branches
                .iter()
                .any(|branch| branch.id == self.anchor.branch_id)
            || self
                .anchor
                .locale
                .as_ref()
                .is_some_and(|value| value.len() > 64 || value.chars().any(char::is_control))
            || self
                .resolution
                .as_ref()
                .is_some_and(|value| value.len() > 4_000)
        {
            return Err(DomainError::Invalid("invalid creative review".into()));
        }
        match (self.anchor.start, self.anchor.end) {
            (Some(start), Some(end))
                if non_negative(start) && non_negative(end) && end >= start => {}
            (None, None) => {}
            (Some(start), None) if non_negative(start) => {}
            _ => return Err(DomainError::Invalid("review time anchor is invalid".into())),
        }
        Ok(())
    }
}

impl Project {
    fn ensure_merge_preserves_audio_locks(
        &self,
        before: &AudioState,
        after: &AudioState,
    ) -> Result<()> {
        let resource = self.resource_key();
        let content_and_timing = [LockKind::Content, LockKind::Timing];
        let sfx_changed = before.sfx_cues != after.sfx_cues;
        if before.voice_tracks != after.voice_tracks
            || before.transcript != after.transcript
            || before.voice_alignment_results != after.voice_alignment_results
            || sfx_changed
        {
            self.ensure_unlocked(&resource, &content_and_timing)?;
        }
        if before.active_voice_track_id != after.active_voice_track_id || before.mix != after.mix {
            self.ensure_unlocked(&resource, &[LockKind::Content])?;
        }
        if before.cues != after.cues {
            self.ensure_unlocked(&resource, &[LockKind::Timing])?;
        }
        if sfx_changed {
            let old_cues: BTreeMap<_, _> =
                before.sfx_cues.iter().map(|cue| (cue.id, cue)).collect();
            let new_cues: BTreeMap<_, _> = after.sfx_cues.iter().map(|cue| (cue.id, cue)).collect();
            for (cues, counterpart) in [(&old_cues, &new_cues), (&new_cues, &old_cues)] {
                for (id, cue) in cues {
                    if counterpart.get(id) != Some(cue) {
                        self.ensure_unlocked(
                            &format!("scene:{}", cue.scene_id),
                            &content_and_timing,
                        )?;
                    }
                }
            }
        }
        Ok(())
    }

    pub(crate) fn claim_review_binding(&self, resource: &str) -> Result<Option<String>> {
        let Some(claim_id) = resource.strip_prefix("claim:") else {
            return Ok(None);
        };
        let claim = self
            .brief
            .claims
            .iter()
            .find(|claim| claim.id.to_string() == claim_id)
            .ok_or_else(|| DomainError::NotFound(resource.to_owned()))?;
        let asset = match &claim.source {
            Some(SourceReference::Asset { asset_id }) => self
                .assets
                .iter()
                .find(|asset| asset.id == *asset_id)
                .map(|asset| (&asset.content_sha256, &asset.source_revision)),
            _ => None,
        };
        let bytes =
            serde_json::to_vec(&("motionwright.claim-review/1", self.generation, claim, asset))
                .map_err(|_| {
                    DomainError::Invalid("claim review binding could not be encoded".into())
                })?;
        Ok(Some(hex::encode(Sha256::digest(bytes))))
    }

    pub(crate) fn capture_branch_state(&self) -> BranchState {
        BranchState {
            scenes: self.scenes.clone(),
            markers: self.markers.clone(),
            locks: self.locks.clone(),
            deliverables: self.deliverables.clone(),
            brief: self.brief.clone(),
            narrative: self.narrative.clone(),
            audio: self.audio.clone(),
            visual_language: self.visual_language.clone(),
            proposal_sets: self.proposal_sets.clone(),
            model_invocations: self.model_invocations.clone(),
            production_design: self.production_design.clone(),
        }
    }

    fn restore_branch_state(&mut self, state: &BranchState) {
        self.scenes = state.scenes.clone();
        self.markers = state.markers.clone();
        self.locks = state.locks.clone();
        self.deliverables = state.deliverables.clone();
        self.brief = state.brief.clone();
        self.narrative = state.narrative.clone();
        self.audio = state.audio.clone();
        self.visual_language = state.visual_language.clone();
        self.proposal_sets = state.proposal_sets.clone();
        self.model_invocations = state.model_invocations.clone();
        self.production_design = state.production_design.clone();
    }

    fn save_active_workspace(&mut self) -> Result<()> {
        let state = self.capture_branch_state();
        state.validate(&self.assets)?;
        let active = self.active_branch;
        let base_revision = self
            .branches
            .iter()
            .find(|branch| branch.id == active)
            .ok_or_else(|| DomainError::Invalid("active branch is missing".into()))?
            .base_revision;
        if let Some(workspace) = self
            .branch_workspaces
            .iter_mut()
            .find(|workspace| workspace.branch_id == active)
        {
            workspace.current_state = state;
        } else {
            self.branch_workspaces.push(BranchWorkspace {
                branch_id: active,
                base_revision,
                base_state: state.clone(),
                current_state: state,
            });
        }
        Ok(())
    }

    pub(crate) fn validate_history(&self) -> Result<()> {
        if self.branches.len() > 256
            || self.branch_workspaces.len() > 256
            || self.reviews.len() > 10_000
            || self.merges.len() > 10_000
        {
            return Err(DomainError::Invalid(
                "history collection is too large".into(),
            ));
        }

        let mut names = HashSet::new();
        let branch_ids: HashSet<_> = self.branches.iter().map(|branch| branch.id).collect();
        for branch in &self.branches {
            let effective_head = if branch.head_revision == 0 {
                branch.base_revision
            } else {
                branch.head_revision
            };
            if branch.name.trim().is_empty()
                || branch.name.len() > 120
                || branch.name.chars().any(char::is_control)
                || !names.insert(branch.name.to_ascii_lowercase())
                || branch.base_revision > effective_head
                || effective_head > self.revision
                || branch
                    .parent_branch
                    .is_some_and(|parent| !branch_ids.contains(&parent))
            {
                return Err(DomainError::Invalid("invalid branch history".into()));
            }
        }

        let mut workspace_ids = HashSet::new();
        for workspace in &self.branch_workspaces {
            if !branch_ids.contains(&workspace.branch_id)
                || !workspace_ids.insert(workspace.branch_id)
                || workspace.base_revision > self.revision
            {
                return Err(DomainError::Invalid("invalid branch workspace".into()));
            }
            workspace.base_state.validate(&self.assets)?;
            workspace.current_state.validate(&self.assets)?;
        }

        for branch in &self.branches {
            if let Some(origin) = branch.creative_origin {
                self.validate_creative_branch_origin(branch, origin)?;
            }
        }

        let mut reviews = BTreeMap::new();
        for review in &self.reviews {
            if reviews.insert(review.id, review).is_some() {
                return Err(DomainError::Invalid("duplicate review id".into()));
            }
            review.validate(self)?;
        }
        for review in &self.reviews {
            if let Some(replacement_id) = review.superseded_by
                && (review.status != ReviewStatus::Dismissed
                    || !reviews
                        .get(&replacement_id)
                        .is_some_and(|replacement| review.is_claim_review_replacement(replacement)))
            {
                return Err(DomainError::Invalid(
                    "invalid original claim review replacement".into(),
                ));
            }
        }

        let mut merge_ids = HashSet::new();
        for merge in &self.merges {
            if !merge_ids.insert(merge.id)
                || !branch_ids.contains(&merge.source_branch)
                || !branch_ids.contains(&merge.target_branch)
                || merge.source_branch == merge.target_branch
                || merge.base_revision > self.revision
                || merge
                    .committed_revision
                    .is_some_and(|revision| revision > self.revision)
            {
                return Err(DomainError::Invalid("invalid merge record".into()));
            }
        }
        Ok(())
    }

    fn validate_creative_branch_origin(
        &self,
        branch: &Branch,
        origin: CreativeBranchOrigin,
    ) -> Result<()> {
        let invalid = || DomainError::Invalid("invalid creative branch origin".into());
        let parent = branch
            .parent_branch
            .filter(|id| *id != branch.id)
            .ok_or_else(invalid)?;
        let workspace = self
            .branch_workspaces
            .iter()
            .find(|workspace| {
                workspace.branch_id == branch.id && workspace.base_revision == branch.base_revision
            })
            .ok_or_else(invalid)?;
        let valid = match origin {
            CreativeBranchOrigin::SelectedProposal {
                proposal_set_id,
                proposal_id,
            } => workspace.base_state.proposal_sets.iter().any(|set| {
                set.id == proposal_set_id
                    && set.selected == Some(proposal_id)
                    && set.base_revision.checked_add(2) == Some(branch.base_revision)
                    && (set.story_order_source.is_some() || set.canvas_layout().is_some())
                    && set
                        .proposals
                        .iter()
                        .any(|proposal| proposal.id == proposal_id)
            }),
            CreativeBranchOrigin::Combined {
                donor_branch_id,
                donor_head_revision,
            } => {
                donor_branch_id != branch.id
                    && donor_branch_id != parent
                    && donor_head_revision <= branch.base_revision
                    && self.branches.iter().any(|donor| {
                        donor.id == donor_branch_id
                            && donor.base_revision <= donor_head_revision
                            && donor.head_revision >= donor_head_revision
                    })
            }
        };
        if !valid {
            return Err(invalid());
        }
        Ok(())
    }

    pub(crate) fn apply_history_change(&mut self, change: &Change) -> Result<()> {
        match change {
            Change::CreateBranch { name } => {
                if name.trim().is_empty()
                    || name.len() > 120
                    || name.chars().any(char::is_control)
                    || self
                        .branches
                        .iter()
                        .any(|branch| branch.name.eq_ignore_ascii_case(name))
                {
                    return Err(DomainError::Invalid(
                        "branch name is invalid or already used".into(),
                    ));
                }
                if self.branches.len() >= 256 {
                    return Err(DomainError::Invalid("branch limit reached".into()));
                }
                self.save_active_workspace()?;
                let branch_id = Uuid::now_v7();
                let state = self.capture_branch_state();
                self.branches.push(Branch {
                    id: branch_id,
                    name: name.clone(),
                    parent_branch: Some(self.active_branch),
                    base_revision: self.revision,
                    head_revision: self.revision,
                    protected: false,
                    created_at: UtcTimestamp::now(),
                    creative_origin: None,
                });
                self.branch_workspaces.push(BranchWorkspace {
                    branch_id,
                    base_revision: self.revision,
                    base_state: state.clone(),
                    current_state: state,
                });
            }
            Change::CheckoutBranch { branch_id } => {
                if *branch_id == self.active_branch {
                    return Ok(());
                }
                self.save_active_workspace()?;
                let state = self
                    .branch_workspaces
                    .iter()
                    .find(|workspace| workspace.branch_id == *branch_id)
                    .map(|workspace| workspace.current_state.clone())
                    .ok_or_else(|| DomainError::NotFound(format!("branch:{branch_id}")))?;
                state.validate(&self.assets)?;
                self.restore_branch_state(&state);
                self.active_branch = *branch_id;
            }
            Change::MergeBranch { source_branch_id } => {
                if *source_branch_id == self.active_branch {
                    return Err(DomainError::Invalid(
                        "cannot merge a branch into itself".into(),
                    ));
                }
                let source_branch = self
                    .branches
                    .iter()
                    .find(|branch| branch.id == *source_branch_id)
                    .cloned()
                    .ok_or_else(|| DomainError::NotFound(format!("branch:{source_branch_id}")))?;
                if source_branch.parent_branch != Some(self.active_branch) {
                    return Err(DomainError::Invalid(
                        "first-party merge currently requires the source branch to descend directly from the active target".into(),
                    ));
                }
                let source_workspace = self
                    .branch_workspaces
                    .iter()
                    .find(|workspace| workspace.branch_id == *source_branch_id)
                    .cloned()
                    .ok_or_else(|| DomainError::NotFound(format!("branch:{source_branch_id}")))?;
                let target = self.capture_branch_state();
                let merged = BranchState::merge(
                    &source_workspace.base_state,
                    &target,
                    &source_workspace.current_state,
                )
                .map_err(|conflicts| {
                    DomainError::Invalid(format!(
                        "semantic merge conflict in: {}",
                        conflicts.join(", ")
                    ))
                })?;
                self.ensure_scene_timing_unlocked(&merged.scenes)?;
                self.ensure_merge_preserves_audio_locks(&target.audio, &merged.audio)?;
                let project_resource = self.resource_key();
                if target.brief != merged.brief {
                    self.ensure_unlocked(&project_resource, &[LockKind::Content])?;
                    self.ensure_claim_retirement_merge(&target.brief, &merged)?;
                    let merged_claims: BTreeMap<_, _> = merged
                        .brief
                        .claims
                        .iter()
                        .map(|claim| (claim.id, claim))
                        .collect();
                    for claim in &target.brief.claims {
                        if merged_claims.get(&claim.id) != Some(&claim) {
                            self.ensure_unlocked(
                                &format!("claim:{}", claim.id),
                                &[LockKind::Content],
                            )?;
                        }
                    }
                }
                if target.narrative != merged.narrative {
                    self.ensure_unlocked(&project_resource, &[LockKind::Content])?;
                }
                self.ensure_concept_continuity_unlocked(
                    target.narrative.concept_continuity.as_ref(),
                    merged.narrative.concept_continuity.as_ref(),
                )?;
                if target.visual_language != merged.visual_language {
                    self.ensure_unlocked(&project_resource, &[LockKind::Style])?;
                }
                let before_design = &target.production_design;
                let after_design = &merged.production_design;
                if before_design.plan != after_design.plan
                    || before_design.brand_profile != after_design.brand_profile
                    || before_design.brand_exceptions != after_design.brand_exceptions
                    || before_design.taste_profile != after_design.taste_profile
                    || before_design.project_decisions != after_design.project_decisions
                {
                    self.ensure_unlocked(&project_resource, &[LockKind::Content])?;
                }
                if before_design.capsules != after_design.capsules {
                    self.ensure_unlocked(&project_resource, &[LockKind::Content])?;
                    let previous: BTreeMap<_, _> = before_design
                        .capsules
                        .iter()
                        .map(|capsule| (capsule.id, capsule))
                        .collect();
                    let proposed: BTreeMap<_, _> = after_design
                        .capsules
                        .iter()
                        .map(|capsule| (capsule.id, capsule))
                        .collect();
                    for (id, capsule) in &previous {
                        if proposed.get(id) != Some(capsule) {
                            self.ensure_unlocked(
                                &format!("scene:{}", capsule.scene_id),
                                &[LockKind::Content],
                            )?;
                        }
                    }
                    for (id, capsule) in &proposed {
                        if previous
                            .get(id)
                            .is_none_or(|before| before.scene_id != capsule.scene_id)
                        {
                            self.ensure_unlocked(
                                &format!("scene:{}", capsule.scene_id),
                                &[LockKind::Content],
                            )?;
                        }
                    }
                }
                let merged_scenes: BTreeMap<_, _> = merged
                    .scenes
                    .iter()
                    .map(|scene| (scene.id, scene))
                    .collect();
                let fork_capsules = &source_workspace.base_state.production_design.capsules;
                for before in &target.scenes {
                    let after = merged_scenes.get(&before.id);
                    let resource = format!("scene:{}", before.id);
                    if before
                        .nodes
                        .iter()
                        .any(|node| !node.property_locks.is_empty())
                    {
                        let retained: BTreeMap<_, _> = after
                            .into_iter()
                            .flat_map(|scene| &scene.nodes)
                            .map(|node| (node.id, node))
                            .collect();
                        for node in before
                            .nodes
                            .iter()
                            .filter(|node| !node.property_locks.is_empty())
                        {
                            match retained.get(&node.id) {
                                Some(proposed) => {
                                    node.ensure_merge_preserves_property_locks(proposed)?
                                }
                                None => node.ensure_removable()?,
                            }
                        }
                    }
                    if after.is_some_and(|scene| before.beats != scene.beats) {
                        self.ensure_unlocked(&resource, &[LockKind::Content, LockKind::Timing])?;
                    }
                    if target
                        .locks
                        .iter()
                        .any(|lock| lock.resource == resource && lock.kind == LockKind::Timing)
                        && canvas_motion_tracks(Some(before))
                            != canvas_motion_tracks(after.copied())
                    {
                        self.ensure_unlocked(&resource, &[LockKind::Timing])?;
                    }
                    self.ensure_scene_beat_roster_unlocked(
                        &before.beats,
                        after.map_or(&[], |scene| scene.beats.as_slice()),
                    )?;
                    if after.is_some_and(|scene| scene_content_changed(before, scene)) {
                        self.ensure_unlocked(&resource, &[LockKind::Content])?;
                    }
                    if target
                        .locks
                        .iter()
                        .any(|lock| lock.resource == resource && lock.kind == LockKind::Style)
                        && after.is_some_and(|scene| canvas_style_changed(before, scene))
                    {
                        self.ensure_unlocked(&resource, &[LockKind::Style])?;
                    }
                    if target
                        .locks
                        .iter()
                        .any(|lock| lock.resource == resource && lock.kind == LockKind::Position)
                        && after.is_none_or(|scene| canvas_layout_changed(before, scene))
                    {
                        self.ensure_unlocked(&resource, &[LockKind::Position])?;
                    }
                    if let Some(after) = after
                        && before.renderer != after.renderer
                    {
                        self.ensure_unlocked(&resource, &[LockKind::Renderer])?;
                        let target_capsules = &target.production_design.capsules;
                        if before
                            .requires_renderer_fidelity_review(&after.renderer, target_capsules)
                            && target_capsules.iter().any(|capsule| {
                                capsule.scene_id == before.id && !fork_capsules.contains(capsule)
                            })
                        {
                            return Err(DomainError::Invalid(
                                "review the scene renderer fidelity in the target branch before merging".into(),
                            ));
                        }
                    }
                }
                let merged_profiles: BTreeMap<_, _> = merged
                    .deliverables
                    .iter()
                    .map(|profile| (profile.id, profile))
                    .collect();
                for before in &target.deliverables {
                    let profile_id = before.id;
                    if merged_profiles.get(&profile_id).copied() != Some(before)
                        || target.production_design.delivery_recipes.get(&profile_id)
                            != merged.production_design.delivery_recipes.get(&profile_id)
                    {
                        self.ensure_delivery_profile_unlocked(profile_id)?;
                    }
                }
                let target_profiles: BTreeMap<_, _> = target
                    .deliverables
                    .iter()
                    .map(|profile| (profile.id, profile))
                    .collect();
                let voice_context_changed =
                    target.audio != merged.audio || target.deliverables != merged.deliverables;
                for profile in &merged.deliverables {
                    let updated = target_profiles.get(&profile.id).copied() != Some(profile);
                    if updated {
                        crate::validate_authored_narrative_cut(
                            &merged.narrative,
                            &merged.scenes,
                            profile,
                        )?;
                    }
                    if (updated || voice_context_changed)
                        && let Err(conflict) =
                            crate::delivery::validate_localized_voice_authority_for_state(
                                &merged.audio,
                                &merged.deliverables,
                                profile,
                            )
                        && (updated
                            || crate::delivery::validate_localized_voice_authority_for_state(
                                &target.audio,
                                &target.deliverables,
                                profile,
                            ) != Err(conflict.clone()))
                    {
                        return Err(conflict);
                    }
                }
                merged.validate(&self.assets)?;
                self.save_active_workspace()?;
                self.restore_branch_state(&merged);
                self.merges.push(MergeRecord {
                    id: Uuid::now_v7(),
                    source_branch: *source_branch_id,
                    target_branch: self.active_branch,
                    base_revision: source_workspace.base_revision,
                    committed_revision: None,
                    merged_at: UtcTimestamp::now(),
                });
            }
            Change::AddReview {
                kind,
                resource,
                body,
                start,
                end,
                locale,
                profile_id,
            } => {
                self.validate_semantic_graph_review_anchor(
                    resource,
                    *start,
                    *end,
                    locale.as_deref(),
                    *profile_id,
                )?;
                let claim_binding_sha256 = self.claim_review_binding(resource)?;
                if let Some(profile_id) = profile_id
                    && !self
                        .deliverables
                        .iter()
                        .any(|profile| profile.id == *profile_id)
                {
                    return Err(DomainError::NotFound(format!(
                        "deliverable-profile:{profile_id}"
                    )));
                }
                let review = CreativeReview {
                    id: Uuid::now_v7(),
                    kind: kind.clone(),
                    anchor: ReviewAnchor {
                        resource: resource.clone(),
                        branch_id: self.active_branch,
                        revision: self.revision,
                        start: *start,
                        end: *end,
                        locale: locale.clone(),
                        profile_id: *profile_id,
                        claim_binding_sha256,
                    },
                    body: body.clone(),
                    status: ReviewStatus::Open,
                    resolution: None,
                    created_at: UtcTimestamp::now(),
                    resolved_at: None,
                    superseded_by: None,
                };
                review.validate(self)?;
                self.reviews.push(review);
            }
            Change::ResolveReview {
                review_id,
                resolution,
            } => {
                if resolution.trim().is_empty() || resolution.len() > 4_000 {
                    return Err(DomainError::Invalid(
                        "review resolution is out of bounds".into(),
                    ));
                }
                let index = self
                    .reviews
                    .iter()
                    .position(|review| review.id == *review_id)
                    .ok_or_else(|| DomainError::NotFound(format!("review:{review_id}")))?;
                let anchor = &self.reviews[index].anchor;
                if anchor.resource.starts_with("claim:")
                    && (anchor.branch_id != self.active_branch
                        || anchor.claim_binding_sha256.is_none()
                        || self.claim_review_binding(&anchor.resource)?
                            != anchor.claim_binding_sha256)
                {
                    return Err(DomainError::Invalid(
                        "add a new review for the current claim source".into(),
                    ));
                }
                let review = &mut self.reviews[index];
                if matches!(review.status, ReviewStatus::Dismissed) {
                    return Err(DomainError::Invalid(
                        "dismissed review cannot be resolved".into(),
                    ));
                }
                review.status = ReviewStatus::Resolved;
                review.resolution = Some(resolution.clone());
                review.resolved_at = Some(UtcTimestamp::now());
            }
            Change::SupersedeClaimReview {
                review_id,
                replacement_review_id,
            } => {
                let original_index = self
                    .reviews
                    .iter()
                    .position(|review| review.id == *review_id)
                    .ok_or_else(|| DomainError::NotFound(format!("review:{review_id}")))?;
                let original = &self.reviews[original_index];
                let replacement = self
                    .reviews
                    .iter()
                    .find(|review| review.id == *replacement_review_id)
                    .ok_or_else(|| {
                        DomainError::NotFound(format!("review:{replacement_review_id}"))
                    })?;
                if !matches!(
                    original.status,
                    ReviewStatus::Open | ReviewStatus::NeedsRecheck
                ) || original.anchor.branch_id != self.active_branch
                    || !original.is_claim_review_replacement(replacement)
                    || replacement.status != ReviewStatus::Resolved
                    || !replacement
                        .resolution
                        .as_ref()
                        .is_some_and(|text| !text.trim().is_empty())
                    || replacement.resolved_at.is_none()
                    || self.claim_review_binding(&original.anchor.resource)?
                        != replacement.anchor.claim_binding_sha256
                {
                    return Err(DomainError::Invalid("Select a resolved review of the current claim source with the same review scope".into()));
                }
                let original = &mut self.reviews[original_index];
                original.status = ReviewStatus::Dismissed;
                original.superseded_by = Some(*replacement_review_id);
            }
            Change::ReopenReview { review_id } => {
                let review = self
                    .reviews
                    .iter_mut()
                    .find(|review| review.id == *review_id)
                    .ok_or_else(|| DomainError::NotFound(format!("review:{review_id}")))?;
                if review.superseded_by.is_some() {
                    return Err(DomainError::Invalid(
                        "A superseded claim review is historical".into(),
                    ));
                }
                if review
                    .anchor
                    .resource
                    .strip_prefix("claim:")
                    .and_then(|id| Uuid::parse_str(id).ok())
                    .is_some_and(|id| {
                        self.brief
                            .retired_claims
                            .iter()
                            .any(|entry| entry.claim.id == id)
                    })
                {
                    return Err(DomainError::Invalid(
                        "reviews of retired claims are historical".into(),
                    ));
                }
                review.status = ReviewStatus::NeedsRecheck;
                review.resolution = None;
                review.resolved_at = None;
            }
            _ => {
                return Err(DomainError::Invalid(
                    "change is not a history/review operation".into(),
                ));
            }
        }
        Ok(())
    }

    pub fn commit_revision(&mut self, next_revision: u64, change: &Change) -> Result<()> {
        if next_revision != self.revision.saturating_add(1) {
            return Err(DomainError::Invalid(
                "non-sequential project revision".into(),
            ));
        }
        self.revision = next_revision;
        let active_branch = self.active_branch;
        let branch = self
            .branches
            .iter_mut()
            .find(|branch| branch.id == active_branch)
            .ok_or_else(|| DomainError::Invalid("active branch is missing".into()))?;
        branch.head_revision = next_revision;

        let candidate_id = match change {
            Change::CombineCreativeBranches { input } => Some(input.candidate_branch_id),
            Change::MaterializeCanvasLayout {
                candidate_branch_id,
                ..
            } => Some(*candidate_branch_id),
            Change::MaterializeStoryOrder {
                candidate_branch_id,
                ..
            } => Some(*candidate_branch_id),
            _ => None,
        };
        if let Some(candidate_id) = candidate_id {
            let candidate = self
                .branches
                .iter_mut()
                .find(|branch| branch.id == candidate_id)
                .ok_or_else(|| DomainError::Invalid("derived branch is missing".into()))?;
            candidate.head_revision = next_revision;
        }

        if matches!(change, Change::MergeBranch { .. })
            && let Some(record) = self.merges.iter_mut().rev().find(|record| {
                record.target_branch == active_branch && record.committed_revision.is_none()
            })
        {
            record.committed_revision = Some(next_revision);
        }

        let preserves_review_state = matches!(
            change,
            Change::CombineCreativeBranches { .. }
                | Change::MaterializeStoryOrder { .. }
                | Change::MaterializeCanvasLayout { .. }
                | Change::CreateBranch { .. }
                | Change::CheckoutBranch { .. }
                | Change::AddReview { .. }
                | Change::ResolveReview { .. }
                | Change::ReopenReview { .. }
                | Change::SupersedeClaimReview { .. }
                | Change::SetLock { .. }
                | Change::RemoveLock { .. }
        );
        if !preserves_review_state {
            let retired_claims: HashSet<_> = self
                .brief
                .retired_claims
                .iter()
                .map(|entry| entry.claim.id)
                .collect();
            for review in &mut self.reviews {
                let retired = review
                    .anchor
                    .resource
                    .strip_prefix("claim:")
                    .and_then(|id| Uuid::parse_str(id).ok())
                    .is_some_and(|id| retired_claims.contains(&id));
                if !retired
                    && review.anchor.branch_id == active_branch
                    && review.anchor.revision < next_revision
                    && review.status == ReviewStatus::Resolved
                {
                    review.status = ReviewStatus::NeedsRecheck;
                    review.resolution = None;
                    review.resolved_at = None;
                }
            }
        }
        self.validate()
    }
}
