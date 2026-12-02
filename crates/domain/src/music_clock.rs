//! A source-locked, revision-bound musical cut. The beats are **author-marked**
//! timestamps on an imported audio CAS asset, not automatically measured onset
//! evidence. Native render, soundtrack resampling and shifting absolute audio
//! anchors are deliberately *not* inferred from this editorial operation.
use crate::*;
use serde::{Deserialize, Serialize};

fn sha256_digest(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|v| v.is_ascii_digit() || (b'a'..=b'f').contains(&v))
}

fn shifted_music_cut_starts(scenes: &[Scene], ripple: RationalTime) -> Result<Vec<RationalTime>> {
    scenes
        .iter()
        .map(|scene| {
            let start = scene.start.checked_add(ripple).map_err(|_| {
                DomainError::Invalid("Music cut ripple exceeds the downstream scene clock".into())
            })?;
            if start < RationalTime::ZERO {
                return Err(DomainError::Invalid(
                    "Music cut ripple puts a downstream scene before the project clock".into(),
                ));
            }
            start.checked_add(scene.duration).map_err(|_| {
                DomainError::Invalid("Music cut ripple exceeds the downstream scene clock".into())
            })?;
            Ok(start)
        })
        .collect()
}

/// Read-only preflight. The same Rust review is repeated within mutation,
/// never relying on the WebView's earlier preview or client-made timestamps.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MusicCutReview {
    pub scene_id: Uuid,
    pub beat_index: usize,
    pub asset_id: Uuid,
    pub source_sha256: String,
    pub original_end: RationalTime,
    pub target_end: RationalTime,
    pub old_duration: RationalTime,
    pub new_duration: RationalTime,
    pub ripple: RationalTime,
    pub downstream_scene_ids: Vec<Uuid>,
    pub affected_cue_count: usize,
    pub affected_sfx_cue_count: usize,
    pub affected_marker_count: usize,
    pub affected_transcript_count: usize,
    pub approval_invalidated: bool,
}

impl MusicCutReview {
    pub fn anchors_need_acknowledgement(&self) -> bool {
        self.affected_cue_count > 0
            || self.affected_sfx_cue_count > 0
            || self.affected_marker_count > 0
            || self.affected_transcript_count > 0
    }
}

impl Project {
    /// Resolve the editorial origin from the existing saved mix recipes.
    /// A global edit cannot pretend two offsets of one source have the same
    /// clock. Legacy whole-source music starts at sample zero. Profiles with
    /// other music sources do not redefine this grid.
    pub(crate) fn music_clock_timeline_origin(&self, asset_id: Uuid) -> Result<RationalTime> {
        let mut observed = None;
        for recipe in self.production_design.delivery_recipes.values() {
            let Some(mix) = recipe
                .original_mix
                .as_ref()
                .filter(|mix| mix.music_asset_id == Some(asset_id))
            else {
                continue;
            };
            let start = mix.music_source_start_sample.unwrap_or(0);
            if u64::from(start) >= MAX_MUSIC_SOURCE_SAMPLE_FRAMES {
                return Err(DomainError::Invalid(
                    "Saved music source start exceeds its bounded sample clock".into(),
                ));
            }
            if observed.is_some_and(|previous| previous != start) {
                return Err(DomainError::Invalid("Delivery profiles use different start samples for this music source; resolve the conflicting saved windows before changing global scene timing".into()));
            }
            observed = Some(start);
        }
        RationalTime::new(i64::from(observed.unwrap_or(0)), 48_000).map_err(|_| {
            DomainError::Invalid("Music timeline origin exceeds rational clock".into())
        })
    }

    /// Check each targeted boundary on the actual clock of every applicable
    /// saved cut. A shared source origin is insufficient when a cut drops a
    /// scene before the selected boundary.
    pub(crate) fn validate_music_cut_clocks(
        &self,
        asset_id: Uuid,
        targets: &[(Uuid, RationalTime)],
    ) -> Result<()> {
        for profile in &self.deliverables {
            let uses_source = self
                .production_design
                .delivery_recipes
                .get(&profile.id)
                .and_then(|recipe| recipe.original_mix.as_ref())
                .is_some_and(|mix| mix.music_asset_id == Some(asset_id));
            if !uses_source {
                continue;
            }
            let mut end = RationalTime::ZERO;
            for scene in crate::delivery::scenes_for_profile(&self.scenes, profile)? {
                end = end.checked_add(scene.duration).map_err(|_| {
                    DomainError::Invalid("Selected music cut exceeds its rational clock".into())
                })?;
                if let Some((_, target)) = targets.iter().find(|(id, _)| *id == scene.id)
                    && end != *target
                {
                    return Err(DomainError::Invalid(format!(
                        "Music boundary for scene {} lands at a different time in the selected cut for delivery profile {}",
                        scene.id, profile.id
                    )));
                }
            }
        }
        Ok(())
    }

    pub fn inspect_music_cut(
        &self,
        scene_id: Uuid,
        beat_index: usize,
        expected_source_sha256: &str,
    ) -> Result<MusicCutReview> {
        if !sha256_digest(expected_source_sha256) {
            return Err(DomainError::Invalid(
                "music cut requires a lowercase owner asset digest".into(),
            ));
        }
        let Some(plan) = self.production_design.plan.as_ref() else {
            return Err(DomainError::Invalid(
                "music cut requires a saved production plan".into(),
            ));
        };
        let ProductionClock::Music { asset_id, beats } = &plan.clock else {
            return Err(DomainError::Invalid(
                "music cut requires a saved music clock".into(),
            ));
        };
        let source = self
            .assets
            .iter()
            .find(|asset| asset.id == *asset_id)
            .filter(|asset| asset.media_type.starts_with("audio/"))
            .and_then(|asset| asset.content_sha256.as_deref());
        if source != Some(expected_source_sha256) {
            return Err(DomainError::Invalid(
                "music source bytes changed after the beat grid was reviewed".into(),
            ));
        }
        let Some(&source_beat) = beats.get(beat_index) else {
            return Err(DomainError::Invalid(
                "music beat index is out of range".into(),
            ));
        };
        let origin = self.music_clock_timeline_origin(*asset_id)?;
        let target_end = source_beat
            .checked_sub(origin)
            .map_err(|_| DomainError::Invalid("Music source beat exceeds rational clock".into()))?;
        if target_end < RationalTime::ZERO {
            return Err(DomainError::Invalid(
                "Selected source beat precedes the saved music window".into(),
            ));
        }
        let Some(scene_index) = self.scenes.iter().position(|scene| scene.id == scene_id) else {
            return Err(DomainError::NotFound(format!("scene:{scene_id}")));
        };
        let scene = &self.scenes[scene_index];
        let old_end = scene
            .start
            .checked_add(scene.duration)
            .map_err(|_| DomainError::Invalid("scene end exceeds rational clock".into()))?;
        let new_duration = target_end
            .checked_sub(scene.start)
            .map_err(|_| DomainError::Invalid("music cut exceeds rational clock".into()))?;
        if new_duration <= RationalTime::ZERO || new_duration > whole_seconds(86_400) {
            return Err(DomainError::Invalid(
                "music beat must produce a positive scene duration <= 86400s".into(),
            ));
        }
        let ripple = new_duration
            .checked_sub(scene.duration)
            .map_err(|_| DomainError::Invalid("music cut ripple exceeds rational clock".into()))?;
        if ripple == RationalTime::ZERO {
            return Err(DomainError::Invalid(
                "music beat does not change the scene cut".into(),
            ));
        }

        // A cut ripples *all subsequent* scene start times. Honor the locks
        // of every object affected, not just the scene whose length changes.
        if self.locks.iter().any(|lock| {
            (lock.resource == self.resource_key()
                || self.scenes[scene_index..]
                    .iter()
                    .any(|affected| lock.resource == format!("scene:{}", affected.id)))
                && lock.kind == LockKind::Timing
        }) {
            return Err(DomainError::Locked(
                "musical cut intersects a protected timing scope".into(),
            ));
        }
        if self.deliverables.iter().any(|profile| {
            profile.timing_locked
                && (profile.included_scene_ids.is_empty()
                    || self.scenes[scene_index..]
                        .iter()
                        .any(|affected| profile.included_scene_ids.contains(&affected.id)))
        }) {
            return Err(DomainError::Locked(
                "musical cut intersects a timing-locked delivery profile".into(),
            ));
        }
        if scene
            .nodes
            .iter()
            .flat_map(|node| &node.keyframes)
            .any(|keyframe| keyframe.at >= new_duration)
        {
            return Err(DomainError::Invalid(
                "music cut would strand an authored canvas keyframe".into(),
            ));
        }
        if scene.beats.iter().any(|beat| {
            beat.start
                .checked_add(beat.duration)
                .map_or(true, |end| end > new_duration)
        }) {
            return Err(DomainError::Invalid(
                "music cut would strand an authored scene beat".into(),
            ));
        }
        // Only global absolute-time anchors are affected. Do not silently
        // move them when this single scene cut is edited. Even a post-cut
        // event that stays numerically unchanged can now belong to a
        // different scene. Require human acknowledgement before applying.
        let first_changed_at = if target_end < old_end {
            target_end
        } else {
            old_end
        };
        // Review the full projected schedule, including tails that cross cuts
        // or must fit a shorter delivery profile, before reporting a safe cut.
        let downstream_starts = shifted_music_cut_starts(&self.scenes[scene_index + 1..], ripple)?;
        if !self.audio.sfx_cues.is_empty() || !self.production_design.delivery_recipes.is_empty() {
            let mut projected = self.clone();
            projected.scenes[scene_index].duration = new_duration;
            for (scene, start) in projected.scenes[scene_index + 1..]
                .iter_mut()
                .zip(downstream_starts)
            {
                scene.start = start;
            }
            projected.validate_music_cut_clocks(*asset_id, &[(scene_id, target_end)])?;
            projected
                .production_design
                .validate_delivery_recipes(
                    &projected.scenes,
                    &projected.assets,
                    &projected.deliverables,
                )
                .map_err(|error| {
                    DomainError::Invalid(format!(
                        "music cut would invalidate a saved delivery recipe: {error}"
                    ))
                })?;
            if !projected.audio.sfx_cues.is_empty() {
                projected.validated_sfx_schedule().map_err(|error| {
                    DomainError::Invalid(format!(
                        "music cut would invalidate a semantic SFX tail or mix: {error}"
                    ))
                })?;
            }
        }
        Ok(MusicCutReview {
            scene_id,
            beat_index,
            asset_id: *asset_id,
            source_sha256: expected_source_sha256.to_owned(),
            original_end: old_end,
            target_end,
            old_duration: scene.duration,
            new_duration,
            ripple,
            downstream_scene_ids: self.scenes[scene_index + 1..]
                .iter()
                .map(|item| item.id)
                .collect(),
            affected_cue_count: self
                .audio
                .cues
                .iter()
                .filter(|cue| cue.at >= first_changed_at)
                .count(),
            affected_sfx_cue_count: self
                .audio
                .sfx_cues
                .iter()
                .filter(|cue| {
                    self.scenes[scene_index..]
                        .iter()
                        .any(|scene| scene.id == cue.scene_id)
                })
                .count(),
            affected_marker_count: self
                .markers
                .iter()
                .filter(|marker| marker.at >= first_changed_at)
                .count(),
            affected_transcript_count: self
                .audio
                .transcript
                .iter()
                .filter(|segment| segment.end > first_changed_at)
                .count(),
            approval_invalidated: plan.approval.is_some(),
        })
    }

    pub(crate) fn snap_scene_cut_to_music(
        &mut self,
        scene_id: Uuid,
        beat_index: usize,
        source_sha256: &str,
        base_revision: u64,
        acknowledge_absolute_anchors: bool,
    ) -> Result<()> {
        if self.revision != base_revision {
            return Err(DomainError::Invalid(
                "music cut proposal is stale; refresh the observed revision".into(),
            ));
        }
        let reviewed = self.inspect_music_cut(scene_id, beat_index, source_sha256)?;
        if reviewed.anchors_need_acknowledgement() && !acknowledge_absolute_anchors {
            return Err(DomainError::Invalid("music cut affects fixed timeline anchors or scene-linked SFX; acknowledge retained absolute anchors and any SFX retiming".into()));
        }
        let scene_index = self
            .scenes
            .iter()
            .position(|scene| scene.id == scene_id)
            .ok_or_else(|| DomainError::NotFound(format!("scene:{scene_id}")))?;
        let downstream_starts =
            shifted_music_cut_starts(&self.scenes[scene_index + 1..], reviewed.ripple)?;
        self.scenes[scene_index].duration = reviewed.new_duration;
        self.scenes[scene_index].status = SceneStatus::Draft;
        for (scene, start) in self.scenes[scene_index + 1..]
            .iter_mut()
            .zip(downstream_starts)
        {
            scene.start = start;
            scene.status = SceneStatus::Draft;
        }
        // An approval digest of a concept is not approval for re-timed shots.
        if let Some(plan) = self.production_design.plan.as_mut() {
            plan.approval = None;
        }
        Ok(())
    }
}
