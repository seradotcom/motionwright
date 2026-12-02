//! One conditional, bounded edit of a scene's authored beat timeline.
//! Uses the existing Project Change journal, CAS, locks and final dependency
//! validation. The inverse is another conditional Change, not snapshot rollback.
use crate::{Beat, DomainError, LockKind, NarrativeEditSource, Project, RationalTime, Result};
use uuid::Uuid;

impl Project {
    pub(crate) fn ensure_scene_beat_edit_unlocked(
        &self,
        beat_id: Uuid,
        before: Option<&Beat>,
        after: Option<&Beat>,
    ) -> Result<()> {
        if before == after {
            return Ok(());
        }
        let content_changed = match (before, after) {
            (Some(before), Some(after)) => {
                before.label != after.label || before.objective != after.objective
            }
            _ => true,
        };
        let timing_changed = match (before, after) {
            (Some(before), Some(after)) => {
                before.start != after.start || before.duration != after.duration
            }
            _ => true,
        };
        let mut kinds = Vec::with_capacity(2);
        if content_changed {
            kinds.push(LockKind::Content);
        }
        if timing_changed {
            kinds.push(LockKind::Timing);
        }
        self.ensure_unlocked(&format!("beat:{beat_id}"), &kinds)?;
        self.ensure_unlocked(&format!("narrative-beat:{beat_id}"), &kinds)
    }

    pub(crate) fn ensure_scene_beat_roster_unlocked(
        &self,
        before: &[Beat],
        after: &[Beat],
    ) -> Result<()> {
        for beat in before {
            self.ensure_scene_beat_edit_unlocked(
                beat.id,
                Some(beat),
                after.iter().find(|other| other.id == beat.id),
            )?;
        }
        for beat in after
            .iter()
            .filter(|beat| !before.iter().any(|other| other.id == beat.id))
        {
            self.ensure_scene_beat_edit_unlocked(beat.id, None, Some(beat))?;
        }
        Ok(())
    }

    pub(crate) fn edit_scene_beat_timeline(
        &mut self,
        expected: &NarrativeEditSource,
        scene_id: Uuid,
        expected_duration: RationalTime,
        expected_beats: &[Beat],
        beats: &[Beat],
        rationale: &str,
    ) -> Result<()> {
        if expected.project_id != self.id
            || expected.generation != self.generation
            || expected.branch_id != self.active_branch
            || expected.base_revision != self.revision
        {
            return Err(DomainError::Invalid(
                "scene beat timeline source is stale or foreign".into(),
            ));
        }
        self.ensure_unlocked(&self.resource_key(), &[LockKind::Content, LockKind::Timing])?;
        self.ensure_unlocked(
            &format!("scene:{scene_id}"),
            &[LockKind::Content, LockKind::Timing],
        )?;
        if rationale.trim().is_empty()
            || rationale.len() > 4000
            || expected_beats.len() > 32
            || beats.len() > 32
        {
            return Err(DomainError::Invalid(
                "scene beat timeline requires a reason and at most 32 beats".into(),
            ));
        }
        let index = self
            .scenes
            .iter()
            .position(|scene| scene.id == scene_id)
            .ok_or_else(|| DomainError::NotFound(format!("scene:{scene_id}")))?;
        let original = &self.scenes[index];
        if original.duration != expected_duration || original.beats != expected_beats {
            return Err(DomainError::Invalid(
                "scene beat timeline no longer matches its conditional source".into(),
            ));
        }
        if original.beats == beats {
            return Err(DomainError::Invalid(
                "scene beat timeline already matches the proposal".into(),
            ));
        }
        for beat in beats {
            if self.narrative.beats.iter().any(|item| item.id == beat.id)
                || self
                    .scenes
                    .iter()
                    .filter(|scene| scene.id != scene_id)
                    .any(|scene| scene.beats.iter().any(|item| item.id == beat.id))
            {
                return Err(DomainError::Invalid(
                    "beat identity already belongs to another project resource".into(),
                ));
            }
        }
        self.ensure_scene_beat_roster_unlocked(&original.beats, beats)?;
        let mut candidate = original.clone();
        candidate.beats = beats.to_vec();
        candidate.status = crate::SceneStatus::Draft;
        candidate.validate()?;
        let mut end = RationalTime::ZERO;
        for beat in &candidate.beats {
            if beat.start < end {
                return Err(DomainError::Invalid(
                    "scene beat timeline intervals overlap".into(),
                ));
            }
            end = beat
                .start
                .checked_add(beat.duration)
                .map_err(|error| DomainError::Invalid(format!("beat time overflow: {error}")))?;
        }
        // The outer Project transaction validates graph, audio anchors,
        // editorial holds, branches and every other dependency before publish.
        self.scenes[index] = candidate;
        Ok(())
    }
}
