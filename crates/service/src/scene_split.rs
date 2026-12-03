use crate::{ApplyReceiptObservation, StorageError, StorageResult, StudioService};
use motionwright_domain::{
    Change, DomainError, MotionInterpolation, MotionProperty, NarrativeEditSource, Project,
    RationalTime, RevisionStamp, SceneTrimMotion, SceneTrimSource,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SceneOrderReceiptRequest {
    request_id: Uuid,
    expected: NarrativeEditSource,
    scene_ids: Vec<Uuid>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SceneSplitRequest {
    project_id: Uuid,
    generation: Uuid,
    branch_id: Uuid,
    revision: u64,
    scene_id: Uuid,
    right_scene_id: Uuid,
    at: RationalTime,
}

impl SceneSplitRequest {
    fn change(&self) -> Change {
        Change::SplitScene {
            scene_id: self.scene_id,
            right_scene_id: self.right_scene_id,
            at: self.at,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct SceneSplitPreview {
    scene_id: Uuid,
    right_scene_id: Uuid,
    revision: u64,
    at: RationalTime,
    left_duration: RationalTime,
    right_duration: RationalTime,
    animated_objects: usize,
    moved_sound_effects: usize,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    continuation_visibility: Vec<SceneSplitVisibility>,
}

#[derive(Debug, Serialize)]
struct SceneSplitVisibility {
    node_id: Uuid,
    visible: bool,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SceneSplitReceiptRequest {
    request_id: Uuid,
    split: SceneSplitRequest,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SceneTrimRequest {
    project_id: Uuid,
    generation: Uuid,
    branch_id: Uuid,
    revision: u64,
    scene_id: Uuid,
    at: RationalTime,
    source: Option<SceneTrimSource>,
}

impl SceneTrimRequest {
    fn change(&self) -> Change {
        Change::TrimSceneEnd {
            scene_id: self.scene_id,
            at: self.at,
            source: self.source.clone(),
        }
    }
}

#[derive(Debug, Serialize)]
pub struct SceneTrimPreview {
    scene_id: Uuid,
    revision: u64,
    at: RationalTime,
    old_duration: RationalTime,
    new_duration: RationalTime,
    shifted_scenes: usize,
    animated_objects: usize,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SceneTrimReceiptRequest {
    request_id: Uuid,
    trim: SceneTrimRequest,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SceneTrimReverseRequest {
    project_id: Uuid,
    generation: Uuid,
    branch_id: Uuid,
    revision: u64,
    scene_id: Uuid,
    source_revision: u64,
    request_id: Uuid,
}

#[derive(Debug, Serialize)]
pub struct SceneTrimReversePreview {
    #[serde(flatten)]
    timing: SceneTrimPreview,
    change: Change,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SceneTrimReverseReceiptRequest {
    project_id: Uuid,
    generation: Uuid,
    branch_id: Uuid,
    revision: u64,
    request_id: Uuid,
    change: Change,
}

impl StudioService {
    pub fn preview_scene_trim_reverse(
        &self,
        request: &SceneTrimReverseRequest,
    ) -> StorageResult<SceneTrimReversePreview> {
        let (project, change, motion) = self.store.lock().prepare_scene_trim_reverse(
            request.project_id,
            &RevisionStamp {
                resource: format!("project:{}", request.project_id),
                generation: request.generation,
                revision: request.revision,
            },
            request.branch_id,
            request.scene_id,
            request.source_revision,
            request.request_id,
        )?;
        let Change::ReverseSceneTrim { duration, .. } = &change else {
            return Err(DomainError::Invalid("Unexpected scene trim reversal.".into()).into());
        };
        let start = project
            .scenes
            .iter()
            .find(|scene| scene.id == request.scene_id)
            .ok_or_else(|| DomainError::NotFound(format!("scene:{}", request.scene_id)))?
            .start;
        let at = start
            .checked_add(*duration)
            .map_err(|_| DomainError::Invalid("Scene trim time is out of bounds.".into()))?;
        let timing = preview_trim_effect(project, &change, request.scene_id, at, &motion)?;
        Ok(SceneTrimReversePreview { timing, change })
    }

    pub fn observe_scene_trim_reverse_receipt(
        &self,
        request: &SceneTrimReverseReceiptRequest,
    ) -> StorageResult<ApplyReceiptObservation> {
        if !matches!(&request.change, Change::ReverseSceneTrim { source, .. } if source.request_id == request.request_id)
        {
            return Err(DomainError::Invalid("Invalid reversal request identity.".into()).into());
        }
        self.observe_scene_timing_receipt(
            request.project_id,
            RevisionStamp {
                resource: format!("project:{}", request.project_id),
                generation: request.generation,
                revision: request.revision,
            },
            request.branch_id,
            request.request_id,
            &request.change,
        )
    }
    pub fn preview_scene_trim(
        &self,
        request: &SceneTrimRequest,
    ) -> StorageResult<SceneTrimPreview> {
        let candidate = self.scene_timing_source(
            request.project_id,
            request.generation,
            request.branch_id,
            request.revision,
        )?;
        let mut change = request.change();
        if let Change::TrimSceneEnd { source, .. } = &mut change
            && source.is_none()
        {
            let duration = candidate
                .scenes
                .iter()
                .find(|scene| scene.id == request.scene_id)
                .ok_or_else(|| DomainError::NotFound(format!("scene:{}", request.scene_id)))?
                .duration;
            *source = Some(SceneTrimSource {
                request_id: Uuid::now_v7(),
                duration,
            });
        }
        preview_trim_effect(candidate, &change, request.scene_id, request.at, &[])
    }

    pub fn observe_scene_trim_receipt(
        &self,
        request: &SceneTrimReceiptRequest,
    ) -> StorageResult<ApplyReceiptObservation> {
        let trim = &request.trim;
        self.observe_scene_timing_receipt(
            trim.project_id,
            RevisionStamp {
                resource: format!("project:{}", trim.project_id),
                generation: trim.generation,
                revision: trim.revision,
            },
            trim.branch_id,
            request.request_id,
            &trim.change(),
        )
    }
    pub fn preview_scene_split(
        &self,
        request: &SceneSplitRequest,
    ) -> StorageResult<SceneSplitPreview> {
        let mut candidate = self.scene_timing_source(
            request.project_id,
            request.generation,
            request.branch_id,
            request.revision,
        )?;
        let animated_objects = candidate
            .scenes
            .iter()
            .find(|scene| scene.id == request.scene_id)
            .map_or(0, |scene| {
                scene
                    .nodes
                    .iter()
                    .filter(|node| !node.keyframes.is_empty())
                    .count()
            });
        candidate.apply_change(&request.change())?;
        let scene = |id| {
            candidate
                .scenes
                .iter()
                .find(|scene| scene.id == id)
                .ok_or_else(|| DomainError::NotFound(format!("scene:{id}")))
        };
        let left = scene(request.scene_id)?;
        let right = scene(request.right_scene_id)?;
        // The split keeps node order while remapping the continuation identities.
        let continuation_visibility = left
            .nodes
            .iter()
            .zip(&right.nodes)
            .filter(|(source, _)| {
                source.keyframes.iter().any(|key| {
                    key.at == left.duration
                        && key.property == MotionProperty::Opacity
                        && key.interpolation != MotionInterpolation::Hold
                })
            })
            .filter_map(|(source, continuation)| {
                let opening = continuation
                    .keyframes
                    .iter()
                    .find(|key| {
                        key.at == RationalTime::ZERO && key.property == MotionProperty::Opacity
                    })
                    .map_or(continuation.opacity, |key| key.value);
                let visible = match opening {
                    0.0 => false,
                    1.0 => true,
                    _ => return None,
                };
                Some(SceneSplitVisibility {
                    node_id: source.id,
                    visible,
                })
            })
            .collect();
        Ok(SceneSplitPreview {
            scene_id: request.scene_id,
            right_scene_id: request.right_scene_id,
            revision: request.revision,
            at: request.at,
            left_duration: left.duration,
            right_duration: right.duration,
            moved_sound_effects: candidate
                .audio
                .sfx_cues
                .iter()
                .filter(|cue| cue.scene_id == request.right_scene_id)
                .count(),
            animated_objects,
            continuation_visibility,
        })
    }

    pub fn observe_scene_order_receipt(
        &self,
        request: &SceneOrderReceiptRequest,
    ) -> StorageResult<ApplyReceiptObservation> {
        let expected = &request.expected;
        let change = Change::ReorderScenes {
            expected: expected.clone(),
            scene_ids: request.scene_ids.clone(),
        };
        self.observe_scene_timing_receipt(
            expected.project_id,
            RevisionStamp {
                resource: format!("project:{}", expected.project_id),
                generation: expected.generation,
                revision: expected.base_revision,
            },
            expected.branch_id,
            request.request_id,
            &change,
        )
    }

    pub fn observe_scene_split_receipt(
        &self,
        request: &SceneSplitReceiptRequest,
    ) -> StorageResult<ApplyReceiptObservation> {
        let split = &request.split;
        self.observe_scene_timing_receipt(
            split.project_id,
            RevisionStamp {
                resource: format!("project:{}", split.project_id),
                generation: split.generation,
                revision: split.revision,
            },
            split.branch_id,
            request.request_id,
            &split.change(),
        )
    }

    fn scene_timing_source(
        &self,
        project_id: Uuid,
        generation: Uuid,
        branch_id: Uuid,
        revision: u64,
    ) -> StorageResult<Project> {
        let project = self.project(project_id)?;
        if project.id != project_id
            || project.generation != generation
            || project.active_branch != branch_id
        {
            return Err(StorageError::GenerationConflict);
        }
        if project.revision != revision {
            return Err(StorageError::Conflict {
                expected: revision,
                actual: project.revision,
            });
        }
        Ok(project)
    }

    fn observe_scene_timing_receipt(
        &self,
        project_id: Uuid,
        expected: RevisionStamp,
        branch_id: Uuid,
        request_id: Uuid,
        change: &Change,
    ) -> StorageResult<ApplyReceiptObservation> {
        if request_id.is_nil() {
            return Err(DomainError::Invalid("invalid scene edit request identity".into()).into());
        }
        let observed = self.store.lock().observe_apply_receipt_v1(
            project_id,
            &expected,
            &request_id.to_string(),
            change,
            motionwright_storage::APPLY_REQUEST_ENCODING_V1,
        )?;
        if let ApplyReceiptObservation::KnownVerifiedV1 { binding } = &observed {
            let branch = branch_id.to_string();
            if binding.base_branch != branch || binding.result_branch != branch {
                return Ok(ApplyReceiptObservation::AuthorityMismatch);
            }
        }
        Ok(observed)
    }
}

fn preview_trim_effect(
    mut candidate: Project,
    change: &Change,
    scene_id: Uuid,
    at: RationalTime,
    inverse: &[(SceneTrimMotion, SceneTrimMotion)],
) -> StorageResult<SceneTrimPreview> {
    let index = candidate
        .scenes
        .iter()
        .position(|scene| scene.id == scene_id)
        .ok_or_else(|| DomainError::NotFound(format!("scene:{scene_id}")))?;
    let before = candidate.scenes[index].clone();
    let following: Vec<_> = candidate.scenes[index + 1..]
        .iter()
        .map(|scene| scene.start)
        .collect();
    candidate.apply_scene_trim_inverse(change, inverse)?;
    let after = &candidate.scenes[index];
    Ok(SceneTrimPreview {
        scene_id,
        revision: candidate.revision,
        at,
        old_duration: before.duration,
        new_duration: after.duration,
        animated_objects: before
            .nodes
            .iter()
            .zip(&after.nodes)
            .filter(|(old, new)| old != new)
            .count(),
        shifted_scenes: candidate.scenes[index + 1..]
            .iter()
            .zip(following)
            .filter(|(scene, old_start)| scene.start != *old_start)
            .count(),
    })
}
