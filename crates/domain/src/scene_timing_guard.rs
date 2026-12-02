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

/// Reorder adjacent slots while keeping their original spacing and the
/// exact start and end of the affected range.
pub(crate) fn move_scene_in_saved_clock(
    scenes: &mut [Scene],
    from: usize,
    to: usize,
) -> Result<()> {
    if from == to {
        return Ok(());
    }
    let affected = &mut scenes[from.min(to)..=from.max(to)];
    let slots: Vec<_> = affected
        .iter()
        .map(|scene| (scene.start, scene.duration))
        .collect();
    if from < to {
        affected.rotate_left(1);
    } else {
        affected.rotate_right(1);
    }

    // Each slot retains its gap. Only the change in accumulated scene
    // duration shifts its start from the saved clock.
    let invalid_time =
        |_| DomainError::Invalid("Scene reorder exceeds the saved project clock".into());
    let mut shift = RationalTime::ZERO;
    for (scene, (saved_start, saved_duration)) in affected.iter_mut().zip(slots) {
        let start = saved_start.checked_add(shift).map_err(invalid_time)?;
        if start < RationalTime::ZERO {
            return Err(DomainError::Invalid(
                "Scene reorder puts a scene before the project clock".into(),
            ));
        }
        start.checked_add(scene.duration).map_err(invalid_time)?;
        let duration_change = scene
            .duration
            .checked_sub(saved_duration)
            .map_err(invalid_time)?;
        shift = shift.checked_add(duration_change).map_err(invalid_time)?;
        scene.start = start;
    }
    Ok(())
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
