use crate::{
    ApplyOutcome, Change, Connection, DomainError, OptionalExtension, Project, Result,
    RevisionStamp, StorageError, Store, Uuid, apply_receipt_binding, load_project_from_row, params,
};
use motionwright_domain::{Scene, SceneTrimMotion, SceneTrimSource};
use serde::{Deserialize, Serialize};

pub type SceneTrimInverse = Vec<(SceneTrimMotion, SceneTrimMotion)>;

#[derive(Deserialize)]
struct TrimPreimage {
    #[serde(default)]
    scene_trim_motion: Vec<SceneTrimMotion>,
}

#[derive(Serialize)]
struct TrimResult<'a> {
    #[serde(flatten)]
    outcome: &'a ApplyOutcome,
    scene_trim_motion: &'a [SceneTrimMotion],
}

fn scene(project: &Project, id: Uuid) -> Option<&Scene> {
    project.scenes.iter().find(|scene| scene.id == id)
}

pub(super) fn capture_motion(
    project: &Project,
    change: &Change,
    inverse: &SceneTrimInverse,
) -> Result<Vec<SceneTrimMotion>> {
    match change {
        Change::TrimSceneEnd {
            scene_id,
            at,
            source: Some(_),
            ..
        } => {
            let Some(scene) = scene(project, *scene_id) else {
                return Ok(Vec::new());
            };
            let Some(duration) = at.checked_sub(scene.start).ok() else {
                return Ok(Vec::new());
            };
            Ok(scene
                .nodes
                .iter()
                .filter(|node| {
                    node.keyframes
                        .iter()
                        .any(|key| !key.fits_scene_duration(duration))
                })
                .map(SceneTrimMotion::capture)
                .collect())
        }
        Change::ReverseSceneTrim { scene_id, .. } if !inverse.is_empty() => {
            let scene = scene(project, *scene_id).ok_or_else(unavailable)?;
            inverse
                .iter()
                .map(|(expected, _)| {
                    scene
                        .nodes
                        .iter()
                        .find(|node| node.id == expected.node_id)
                        .map(SceneTrimMotion::capture)
                        .ok_or_else(|| {
                            DomainError::Invalid(
                                "The affected object motion changed after the trim.".into(),
                            )
                            .into()
                        })
                })
                .collect()
        }
        _ => Ok(Vec::new()),
    }
}

pub(super) fn encode_result(
    outcome: &ApplyOutcome,
    preimage: &[SceneTrimMotion],
) -> Result<String> {
    if preimage.is_empty() {
        return Ok(serde_json::to_string(outcome)?);
    }
    // The existing V1 binding covers these original bytes alongside the
    // revision and post-image. This metadata stays out of the public outcome.
    Ok(serde_json::to_string(&TrimResult {
        outcome,
        scene_trim_motion: preimage,
    })?)
}

fn unavailable() -> DomainError {
    DomainError::Invalid("The original scene trim receipt is unavailable on this branch.".into())
}

fn original_reverse(
    conn: &Connection,
    current: &Project,
    scene_id: Uuid,
    source_revision: u64,
    request_id: Uuid,
) -> Result<(Change, SceneTrimInverse)> {
    if source_revision == 0 || source_revision > current.revision || request_id.is_nil() {
        return Err(unavailable().into());
    }
    let revision = i64::try_from(source_revision).map_err(|_| unavailable())?;
    let payload: String = conn
        .query_row(
            "SELECT payload_json FROM events WHERE project_id=?1 AND revision=?2 AND kind='change'",
            params![current.id.to_string(), revision],
            |row| row.get(0),
        )
        .optional()?
        .ok_or_else(unavailable)?;
    let change: Change = serde_json::from_str(&payload)?;
    let source = match &change {
        Change::TrimSceneEnd {
            scene_id: original,
            source: Some(source),
            ..
        }
        | Change::ReverseSceneTrim {
            scene_id: original,
            source,
            ..
        } if *original == scene_id => source,
        _ => return Err(unavailable().into()),
    };
    let original_id = source.request_id.to_string();
    let receipt = apply_receipt_binding::read_receipt(conn, current.id, &original_id)
        .map_err(apply_receipt_binding::ReceiptCheckError::into_storage_error)?
        .ok_or_else(unavailable)?;
    let checked = apply_receipt_binding::check_receipt(conn, current, &original_id, &receipt)
        .map_err(apply_receipt_binding::ReceiptCheckError::into_storage_error)?;
    let branch = current.active_branch.to_string();
    let result = checked.outcome.project;
    if checked.change != change
        || result.revision != source_revision
        || checked
            .binding
            .is_none_or(|binding| binding.base_branch != branch || binding.result_branch != branch)
    {
        return Err(unavailable().into());
    }
    let tail = |project: &Project| project.scenes.iter().position(|scene| scene.id == scene_id);
    let old_index = tail(&result).ok_or_else(unavailable)?;
    let current_index = tail(current).ok_or_else(unavailable)?;
    let old_tail = &result.scenes[old_index..];
    let current_tail = &current.scenes[current_index..];
    if old_tail.len() != current_tail.len()
        || old_tail.iter().zip(current_tail).any(|(old, new)| {
            old.id != new.id || old.start != new.start || old.duration != new.duration
        })
    {
        return Err(DomainError::Invalid(
            "The affected scene timing changed after the original trim.".into(),
        )
        .into());
    }
    let preimage = serde_json::from_str::<TrimPreimage>(&receipt.result_json)?;
    let motion = preimage
        .scene_trim_motion
        .into_iter()
        .map(|before| {
            let saved = old_tail[0]
                .nodes
                .iter()
                .find(|node| node.id == before.node_id)
                .ok_or_else(unavailable)?;
            Ok((SceneTrimMotion::capture(saved), before))
        })
        .collect::<Result<SceneTrimInverse>>()?;
    Ok((
        Change::ReverseSceneTrim {
            scene_id,
            source_revision,
            source: SceneTrimSource {
                request_id,
                duration: current_tail[0].duration,
            },
            duration: source.duration,
        },
        motion,
    ))
}

pub(super) fn verify_scene_trim(
    conn: &Connection,
    project: &Project,
    request_id: &str,
    change: &Change,
) -> Result<SceneTrimInverse> {
    let source = match change {
        Change::TrimSceneEnd {
            source: Some(source),
            ..
        }
        | Change::ReverseSceneTrim { source, .. } => source,
        _ => return Ok(Vec::new()),
    };
    if source.request_id.to_string() != request_id {
        return Err(DomainError::Invalid(
            "The scene trim source belongs to a different request.".into(),
        )
        .into());
    }
    if let Change::ReverseSceneTrim {
        scene_id,
        source_revision,
        ..
    } = change
    {
        let (expected, motion) = original_reverse(
            conn,
            project,
            *scene_id,
            *source_revision,
            source.request_id,
        )?;
        if expected != *change {
            return Err(DomainError::Invalid(
                "The scene trim reversal differs from the original receipt.".into(),
            )
            .into());
        }
        return Ok(motion);
    }
    Ok(Vec::new())
}

impl Store {
    pub fn prepare_scene_trim_reverse(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        branch_id: Uuid,
        scene_id: Uuid,
        source_revision: u64,
        request_id: Uuid,
    ) -> Result<(Project, Change, SceneTrimInverse)> {
        let tx = self.conn.unchecked_transaction()?;
        let project = load_project_from_row(&tx, project_id)?;
        if project.resource_key() != expected.resource
            || project.generation != expected.generation
            || project.active_branch != branch_id
        {
            return Err(StorageError::GenerationConflict);
        }
        if project.revision != expected.revision {
            return Err(StorageError::Conflict {
                expected: expected.revision,
                actual: project.revision,
            });
        }
        let (change, motion) =
            original_reverse(&tx, &project, scene_id, source_revision, request_id)?;
        tx.commit()?;
        Ok((project, change, motion))
    }
}
