//! Atomic authority for scene timing edits that can reflow later scenes.
use crate::{
    CanvasKeyframe, CanvasNode, CanvasTransform, Change, DomainError, LockKind, MotionProperty,
    NarrativeEditSource, Project, RationalTime, RendererKind, Result, SceneStatus,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SceneTrimSource {
    pub request_id: Uuid,
    pub duration: RationalTime,
}

/// Motion-only state retained in an original trim's verified local receipt.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SceneTrimMotion {
    pub node_id: Uuid,
    pub transform: CanvasTransform,
    pub keyframes: Vec<CanvasKeyframe>,
}

impl SceneTrimMotion {
    pub fn capture(node: &CanvasNode) -> Self {
        Self {
            node_id: node.id,
            transform: crate::canvas::node_transform(node),
            keyframes: node.keyframes.clone(),
        }
    }
}

fn trim_keys_by_channel(keys: &[CanvasKeyframe]) -> BTreeMap<MotionProperty, Vec<&CanvasKeyframe>> {
    let mut channels = BTreeMap::<_, Vec<_>>::new();
    for key in keys {
        channels.entry(key.property).or_default().push(key);
    }
    for keys in channels.values_mut() {
        keys.sort_by_key(|key| key.at);
    }
    channels
}

impl Project {
    pub(crate) fn apply_general_scene_timing(&mut self, change: &Change) -> Result<()> {
        self.ensure_unlocked(&self.resource_key(), &[LockKind::Timing])?;
        let mut candidate = self.clone();
        // Existing target content/timing locks, containment, rational overflow,
        // and all final project validation remain authoritative.
        candidate.apply_change_in_place(change)?;
        let protected_delivery_operation = match change {
            Change::MoveScene { .. } | Change::ReorderScenes { .. } => Some("Scene reorder"),
            Change::TrimSceneEnd { .. } | Change::ReverseSceneTrim { .. } => Some("Scene trim"),
            _ => None,
        };
        let proposed: BTreeMap<_, _> = candidate
            .scenes
            .iter()
            .map(|scene| (scene.id, scene))
            .collect();
        for original in &self.scenes {
            let changed = proposed.get(&original.id).ok_or_else(|| {
                DomainError::Invalid("general timing cannot replace a scene identity".into())
            })?;
            if changed.start != original.start || changed.duration != original.duration {
                let timing =
                    self.ensure_unlocked(&format!("scene:{}", original.id), &[LockKind::Timing]);
                if matches!(change, Change::ReorderScenes { .. }) {
                    timing.map_err(|_| {
                        DomainError::Invalid(format!("{} has a timing lock.", original.name))
                    })?;
                } else {
                    timing?;
                }
                if matches!(
                    change,
                    Change::TrimSceneEnd { .. } | Change::ReverseSceneTrim { .. }
                ) && original.status == SceneStatus::Approved
                {
                    return Err(DomainError::Invalid(
                        "Scene trim would change approved scene timing.".into(),
                    ));
                }
                if let Some(operation) = protected_delivery_operation
                    && let Some(profile) = self.deliverables.iter().find(|profile| {
                        profile.protected_scene_ids.contains(&original.id)
                            || (profile.timing_locked
                                && (profile.included_scene_ids.is_empty()
                                    || profile.included_scene_ids.contains(&original.id)))
                    })
                {
                    return Err(DomainError::Invalid(format!(
                        "{operation} would change protected delivery timing for {}.",
                        profile.name
                    )));
                }
            }
        }
        *self = candidate;
        Ok(())
    }

    pub(crate) fn reorder_scenes(
        &mut self,
        expected: &NarrativeEditSource,
        scene_ids: &[Uuid],
    ) -> Result<()> {
        if expected != &NarrativeEditSource::from(&*self) {
            return Err(DomainError::Invalid(
                "The saved project changed after preparing the scene order.".into(),
            ));
        }
        let positions: BTreeMap<_, _> = self
            .scenes
            .iter()
            .enumerate()
            .map(|(index, scene)| (scene.id, index))
            .collect();
        let requested: BTreeSet<_> = scene_ids.iter().copied().collect();
        if scene_ids.len() != positions.len()
            || requested.len() != positions.len()
            || !positions.keys().all(|id| requested.contains(id))
        {
            return Err(DomainError::Invalid(
                "The scene order must include each saved scene exactly once.".into(),
            ));
        }
        let mut changed = false;
        for (index, id) in scene_ids.iter().enumerate() {
            if positions[id] != index {
                self.ensure_unlocked(
                    &format!("scene:{id}"),
                    &[LockKind::Content, LockKind::Timing],
                )
                .map_err(|_| {
                    DomainError::Invalid(format!(
                        "{} has a scene order lock.",
                        self.scenes[positions[id]].name
                    ))
                })?;
                changed = true;
            }
        }
        if !changed {
            return Err(DomainError::Invalid(
                "The scene order is already saved.".into(),
            ));
        }
        let scenes = std::mem::take(&mut self.scenes);
        let mut ordered: Vec<_> = scenes.into_iter().map(Some).collect();
        self.scenes = scene_ids
            .iter()
            .map(|id| {
                ordered[positions[id]]
                    .take()
                    .expect("validated scene permutation")
            })
            .collect();
        self.finish_scene_reorder()
    }

    pub(crate) fn finish_scene_reorder(&mut self) -> Result<()> {
        self.reflow_scene_starts()?;
        let positions: BTreeMap<_, _> = self
            .scenes
            .iter()
            .enumerate()
            .map(|(index, scene)| (scene.id, index))
            .collect();
        // Explicit cuts select members. Their order follows the saved sequence.
        for profile in &mut self.deliverables {
            profile
                .included_scene_ids
                .sort_by_key(|scene_id| positions.get(scene_id).copied());
        }
        Ok(())
    }

    pub(crate) fn set_scene_duration(
        &mut self,
        scene_id: Uuid,
        duration: RationalTime,
    ) -> Result<()> {
        let resource = format!("scene:{scene_id}");
        self.ensure_unlocked(&resource, &[LockKind::Timing])?;
        if duration.num <= 0 || duration > crate::whole_seconds(86_400) {
            return Err(DomainError::Invalid(
                "scene duration is out of bounds".into(),
            ));
        }
        let scene = self
            .scenes
            .iter_mut()
            .find(|scene| scene.id == scene_id)
            .ok_or(DomainError::NotFound(resource))?;
        if scene
            .nodes
            .iter()
            .flat_map(|node| &node.keyframes)
            .any(|keyframe| !keyframe.fits_scene_duration(duration))
        {
            return Err(DomainError::Invalid(
                "scene duration would strand an authored keyframe".into(),
            ));
        }
        if scene.beats.iter().any(|beat| {
            beat.start
                .checked_add(beat.duration)
                .map_or(true, |end| end > duration)
        }) {
            return Err(DomainError::Invalid(
                "scene duration would strand an authored beat".into(),
            ));
        }
        scene.duration = duration;
        Ok(())
    }

    fn scene_trim_index(&self, scene_id: Uuid) -> Result<usize> {
        let index = self
            .scenes
            .iter()
            .position(|scene| scene.id == scene_id)
            .ok_or_else(|| DomainError::NotFound(format!("scene:{scene_id}")))?;
        let scene = &self.scenes[index];
        if scene.renderer != RendererKind::MotionCanvas
            || self
                .production_design
                .capsules
                .iter()
                .any(|item| item.scene_id == scene_id)
        {
            return Err(DomainError::Invalid(
                "Trimming requires an editable scene without a bound capsule.".into(),
            ));
        }
        Ok(index)
    }

    pub(crate) fn trim_scene_end(
        &mut self,
        scene_id: Uuid,
        at: RationalTime,
        source: Option<&SceneTrimSource>,
    ) -> Result<()> {
        let timing_error = |_| DomainError::Invalid("Scene trim time is out of bounds.".into());
        at.validate().map_err(timing_error)?;
        let index = self.scene_trim_index(scene_id)?;
        let scene = &self.scenes[index];
        if let Some(source) = source {
            self.check_scene_trim_input(index, source)?;
        }
        let duration = at.checked_sub(scene.start).map_err(timing_error)?;
        if duration.num <= 0 || duration >= scene.duration {
            return Err(DomainError::Invalid(
                "Position the playhead inside the selected scene to trim its end.".into(),
            ));
        }
        if self
            .deliverables
            .iter()
            .filter(|profile| {
                profile.included_scene_ids.is_empty()
                    || profile.included_scene_ids.contains(&scene_id)
            })
            .any(|profile| {
                let frames_num = i128::from(duration.num) * i128::from(profile.frame_rate.num);
                let frames_den = i128::from(duration.den) * i128::from(profile.frame_rate.den);
                frames_den <= 0 || frames_num % frames_den != 0
            })
        {
            return Err(DomainError::Invalid(
                "The trimmed duration must align to the scene's delivery frame grids.".into(),
            ));
        }
        if source.is_some() {
            self.crop_scene_motion(index, duration)?;
        }
        self.ripple_scene_end(index, duration)
    }

    fn crop_scene_motion(&mut self, index: usize, duration: RationalTime) -> Result<()> {
        let scene = &self.scenes[index];
        let affected = scene
            .nodes
            .iter()
            .filter(|node| {
                node.keyframes
                    .iter()
                    .any(|key| !key.fits_scene_duration(duration))
            })
            .map(|node| node.id)
            .collect::<BTreeSet<_>>();
        if affected.is_empty() {
            return Ok(());
        }
        self.ensure_trim_motion_scope(index, &affected)?;
        for node in &mut self.scenes[index].nodes {
            if affected.contains(&node.id) {
                crate::scene_split::split_node_motion(node, None, duration)?;
            }
        }
        Ok(())
    }

    fn ensure_trim_motion_scope(&self, index: usize, affected: &BTreeSet<Uuid>) -> Result<()> {
        let scene = &self.scenes[index];
        let locks = &[
            LockKind::Content,
            LockKind::Timing,
            LockKind::Renderer,
            LockKind::Position,
            LockKind::Style,
        ];
        self.ensure_unlocked(&self.resource_key(), locks)?;
        self.ensure_unlocked(&format!("scene:{}", scene.id), locks)?;
        for node in &scene.nodes {
            if node.relations.iter().any(|relation| {
                affected.contains(&node.id) || affected.contains(&relation.target_id)
            }) {
                return Err(DomainError::Invalid(
                    "This trim would change an animated object relation.".into(),
                ));
            }
        }
        for id in affected {
            self.ensure_scene_motion_node_unlocked(*id)?;
        }
        Ok(())
    }

    /// Applies the inverse supplied by the verified original trim receipt.
    /// Motion edits made after the trim conflict only in the affected channels.
    pub fn apply_scene_trim_inverse(
        &mut self,
        change: &Change,
        motions: &[(SceneTrimMotion, SceneTrimMotion)],
    ) -> Result<()> {
        if motions.is_empty() {
            return self.apply_change(change);
        }
        let Change::ReverseSceneTrim { scene_id, .. } = change else {
            return Err(DomainError::Invalid(
                "The retained motion belongs to a scene trim reversal.".into(),
            ));
        };
        let index = self.scene_trim_index(*scene_id)?;
        let affected = motions
            .iter()
            .map(|(expected, _)| expected.node_id)
            .collect::<BTreeSet<_>>();
        self.ensure_trim_motion_scope(index, &affected)?;
        let mut candidate = self.clone();
        let conflict =
            || DomainError::Invalid("The affected object motion changed after the trim.".into());
        for (expected, restored) in motions {
            let node = candidate.scenes[index]
                .nodes
                .iter_mut()
                .find(|node| node.id == expected.node_id)
                .ok_or_else(conflict)?;
            if expected.node_id != restored.node_id || affected.len() != motions.len() {
                return Err(conflict());
            }
            let expected_keys = trim_keys_by_channel(&expected.keyframes);
            let restored_keys = trim_keys_by_channel(&restored.keyframes);
            let current_keys = trim_keys_by_channel(&node.keyframes);
            let mut changed_keys = BTreeSet::new();
            let from = expected.transform;
            let to = restored.transform;
            let mut transform = crate::canvas::node_transform(node);
            for (property, was, will_be, field) in [
                (MotionProperty::X, from.x, to.x, &mut transform.x),
                (MotionProperty::Y, from.y, to.y, &mut transform.y),
                (
                    MotionProperty::Width,
                    from.width,
                    to.width,
                    &mut transform.width,
                ),
                (
                    MotionProperty::Height,
                    from.height,
                    to.height,
                    &mut transform.height,
                ),
                (
                    MotionProperty::RotationDeg,
                    from.rotation_deg,
                    to.rotation_deg,
                    &mut transform.rotation_deg,
                ),
                (
                    MotionProperty::Opacity,
                    from.opacity,
                    to.opacity,
                    &mut transform.opacity,
                ),
            ] {
                let keys_changed = expected_keys.get(&property) != restored_keys.get(&property);
                if !keys_changed && was == will_be {
                    continue;
                }
                if *field != was || current_keys.get(&property) != expected_keys.get(&property) {
                    return Err(conflict());
                }
                if node.property_locks.contains(&property.node_property()) {
                    return Err(DomainError::Locked(format!(
                        "node:{} motion property",
                        node.id
                    )));
                }
                if keys_changed {
                    changed_keys.insert(property);
                }
                *field = will_be;
            }
            if node.keyframes == expected.keyframes {
                node.keyframes.clone_from(&restored.keyframes);
            } else if !changed_keys.is_empty() {
                node.keyframes
                    .retain(|key| !changed_keys.contains(&key.property));
                node.keyframes.extend(
                    restored
                        .keyframes
                        .iter()
                        .filter(|key| changed_keys.contains(&key.property))
                        .cloned(),
                );
                node.keyframes.sort_by_key(|key| (key.at, key.property));
            }
            node.apply_transform(&transform)?;
        }
        candidate.apply_change(change)?;
        *self = candidate;
        Ok(())
    }

    pub(crate) fn reverse_scene_trim(
        &mut self,
        scene_id: Uuid,
        source_revision: u64,
        source: &SceneTrimSource,
        duration: RationalTime,
    ) -> Result<()> {
        let index = self.scene_trim_index(scene_id)?;
        self.check_scene_trim_input(index, source)?;
        if source_revision == 0 || source_revision > self.revision || duration == source.duration {
            return Err(DomainError::Invalid(
                "The original scene trim revision is invalid.".into(),
            ));
        }
        self.ripple_scene_end(index, duration)
    }

    fn check_scene_trim_input(&self, index: usize, source: &SceneTrimSource) -> Result<()> {
        if source.request_id.is_nil() || source.duration != self.scenes[index].duration {
            return Err(DomainError::Invalid(
                "The saved scene duration changed.".into(),
            ));
        }
        Ok(())
    }

    fn ripple_scene_end(&mut self, index: usize, duration: RationalTime) -> Result<()> {
        let timing_error = |_| DomainError::Invalid("Scene trim time is out of bounds.".into());
        let scene = &self.scenes[index];
        let delta = duration.checked_sub(scene.duration).map_err(timing_error)?;
        self.set_scene_duration(scene.id, duration)?;
        for following in &mut self.scenes[index + 1..] {
            following.start = following.start.checked_add(delta).map_err(timing_error)?;
        }
        Ok(())
    }
}
