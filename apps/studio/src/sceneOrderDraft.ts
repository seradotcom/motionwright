import { projectionUuid } from "./projectMutation";
import { timelineSelectionScope } from "./timelineSelection";
import type { Project, SceneOrderChange } from "./types";

export interface SceneOrderAttempt { requestId: string; change: SceneOrderChange }

export const sceneOrderAttemptKey = (project: Project) => "motionwright.scene-order.v1:" + timelineSelectionScope(project);

export const sameSceneOrder = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((id, index) => id === right[index]);

export function readSceneOrderAttempt(storage: Storage, project: Project): SceneOrderAttempt | null {
  const raw = storage.getItem(sceneOrderAttemptKey(project));
  if (raw === null) return null;
  const invalid = () => new Error("The retained scene order could not be opened.");
  if (raw.length > 8192) throw invalid();
  const attempt: SceneOrderAttempt = JSON.parse(raw);
  const change = attempt?.change;
  const expected = change?.expected;
  if (!attempt || Object.keys(attempt).length !== 2 || !projectionUuid(attempt.requestId)
      || !change || Object.keys(change).length !== 3 || change.type !== "reorder_scenes"
      || !expected || Object.keys(expected).length !== 4 || expected.project_id !== project.id
      || expected.generation !== project.generation || expected.branch_id !== project.active_branch
      || !Number.isSafeInteger(expected.base_revision) || expected.base_revision < 0
      || !Array.isArray(change.scene_ids) || change.scene_ids.length < 2
      || !change.scene_ids.every(projectionUuid) || new Set(change.scene_ids).size !== change.scene_ids.length) throw invalid();
  return attempt;
}

export function retainSceneOrderAttempt(storage: Storage, project: Project, attempt: SceneOrderAttempt): void {
  const key = sceneOrderAttemptKey(project);
  if (storage.getItem(key) !== null) throw new Error("Check the retained scene order before saving another.");
  const raw = JSON.stringify(attempt);
  storage.setItem(key, raw);
  if (storage.getItem(key) !== raw) throw new Error("The scene order could not be retained.");
}

export function finishSceneOrderAttempt(storage: Storage, project: Project, attempt: SceneOrderAttempt, archive = false): void {
  const key = sceneOrderAttemptKey(project);
  const original = storage.getItem(key);
  if (original === null && !archive) return;
  if (original !== JSON.stringify(attempt)) throw new Error("The retained scene order changed in another window.");
  if (archive) {
    const retained = key + ":retained:" + attempt.requestId;
    const previous = storage.getItem(retained);
    if (previous !== null && previous !== original) throw new Error("The original scene order archive changed.");
    storage.setItem(retained, original);
    if (storage.getItem(retained) !== original) throw new Error("The original scene order could not be archived.");
  }
  storage.removeItem(key);
}
