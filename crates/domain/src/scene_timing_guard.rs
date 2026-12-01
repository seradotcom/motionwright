//! Check scene timing authority before direct edits or branch merges are saved.
//! Reflow can move scenes beyond the one edited by the user.
use crate::{Change, LockKind, Project, Result, Scene};
use std::collections::BTreeMap;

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
