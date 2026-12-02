//! Check scene timing authority before direct edits or branch merges are saved.
//! Reflow can move scenes beyond the one edited by the user.
use crate::{Change, DomainError, LockKind, Project, RationalTime, Result, Scene};
use std::collections::BTreeMap;

pub(crate) fn shifted_scene_starts(
    scenes: &[Scene],
    ripple: RationalTime,
) -> Result<Vec<RationalTime>> {
    scenes
        .iter()
        .map(|scene| {
            let start = scene.start.checked_add(ripple).map_err(|_| {
                DomainError::Invalid(
                    "Scene timing ripple exceeds the downstream scene clock".into(),
                )
            })?;
            if start < RationalTime::ZERO {
                return Err(DomainError::Invalid(
                    "Scene timing ripple puts a downstream scene before the project clock".into(),
                ));
            }
            start.checked_add(scene.duration).map_err(|_| {
                DomainError::Invalid(
                    "Scene timing ripple exceeds the downstream scene clock".into(),
                )
            })?;
            Ok(start)
        })
        .collect()
}

impl Project {
    pub(crate) fn apply_general_scene_timing(&mut self, change: &Change) -> Result<()> {
        self.ensure_unlocked(&self.resource_key(), &[LockKind::Timing])?;
        let mut candidate = self.clone();
        // Existing target content/timing locks, containment, rational overflow,
        // and all final project validation remain authoritative.
        candidate.apply_change_in_place(change)?;
        self.ensure_scene_timing_unlocked(&candidate.scenes)?;
        *self = candidate;
        Ok(())
    }

    pub(crate) fn ensure_scene_timing_unlocked(&self, candidate: &[Scene]) -> Result<()> {
        let proposed: BTreeMap<_, _> = candidate.iter().map(|scene| (scene.id, scene)).collect();
        let changed: Vec<_> = self
            .scenes
            .iter()
            .filter(|original| {
                proposed.get(&original.id).is_none_or(|scene| {
                    scene.start != original.start || scene.duration != original.duration
                })
            })
            .collect();
        if candidate.len() != self.scenes.len() || !changed.is_empty() {
            self.ensure_unlocked(&self.resource_key(), &[LockKind::Timing])?;
        }
        for scene in changed {
            self.ensure_unlocked(&format!("scene:{}", scene.id), &[LockKind::Timing])?;
        }
        Ok(())
    }
}
