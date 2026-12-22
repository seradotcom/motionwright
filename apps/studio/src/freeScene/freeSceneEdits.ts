import type { TimelineEdit } from "../timelineEdits";
import type { Project } from "../types";
import { adjustmentsBefore, controlValue, freeSceneOf, type FreeScene, type FreeSceneAdjustment, type FreeSceneAdjustmentKey,
  type FreeSceneAuthor, type FreeSceneControl, type FreeSceneEdit, type FreeSceneRestore, type FreeSceneValue } from "./freeScene";

/** What the scene looks like now, to bring it back later. */
const placeOf = (free: FreeScene | null): Pick<FreeSceneRestore, "to" | "values"> => free
  ? { to: { kind: "version", number: free.current.number }, values: structuredClone(free.values ?? {}) }
  : { to: { kind: "without_code" } };

const saved = (project: Project, sceneId: string): FreeScene => {
  const free = freeSceneOf(project, sceneId);
  if (!free) throw new Error("This scene has no code any more.");
  return free;
};

/** Changes on the picture. `clear` takes them away. */
export function adjustEdit(project: Project, sceneId: string, label: string,
  set: FreeSceneAdjustment[], clear: FreeSceneAdjustmentKey[] = []): TimelineEdit {
  const before = adjustmentsBefore(saved(project, sceneId).adjustments ?? [], set, clear);
  return {
    label,
    redo: () => ({ type: "adjust_free_scene", scene_id: sceneId, set: structuredClone(set), clear: structuredClone(clear) }),
    undo: () => ({ type: "adjust_free_scene", scene_id: sceneId, ...structuredClone(before) }),
  };
}

export function valueEdit(project: Project, sceneId: string, control: FreeSceneControl, value: FreeSceneValue | null): TimelineEdit {
  const before = controlValue(saved(project, sceneId), control);
  const change = (next: FreeSceneValue | null) => () =>
    ({ type: "set_free_scene_value", scene_id: sceneId, control_id: control.id, value: next }) as const;
  return { label: control.label, redo: change(value), undo: change(before) };
}

export function versionEdit(project: Project, sceneId: string, number: number): TimelineEdit {
  const before = placeOf(saved(project, sceneId));
  return {
    label: "Bring back version " + number,
    redo: () => ({ type: "restore_free_scenes", scenes: [{ scene_id: sceneId, to: { kind: "version", number } }] }),
    undo: () => ({ type: "restore_free_scenes", scenes: [{ scene_id: sceneId, ...structuredClone(before) }] }),
  };
}

/** New code for one scene or a whole film, as one step in both directions. */
export function codeEdit(project: Project, label: string, author: FreeSceneAuthor, scenes: FreeSceneEdit[]): TimelineEdit {
  const earlier = new Set(project.scenes.map(scene => scene.id));
  const before = scenes.flatMap<FreeSceneRestore>(({ scene_id: id, seconds }) => {
    const scene = project.scenes.find(item => item.id === id);
    if (!id || !scene) return [];
    return [{ scene_id: id, ...placeOf(freeSceneOf(project, id)), ...(seconds === undefined ? {} : { duration: { ...scene.duration } }) }];
  });
  const names = new Set(scenes.flatMap(edit => edit.new ? [edit.new.name.trim()] : []));
  return {
    label,
    // Doing it again starts from the code saved then, which is the same code
    // under another number.
    redo: current => ({
      type: "edit_free_scenes", author,
      scenes: structuredClone(scenes).map(edit => {
        const version = edit.scene_id ? freeSceneOf(current, edit.scene_id)?.current.number : undefined;
        return { ...edit, version };
      }),
    }),
    undo: current => ({
      type: "restore_free_scenes",
      scenes: [
        ...structuredClone(before),
        ...current.scenes
          .filter(scene => !earlier.has(scene.id) && names.has(scene.name) && freeSceneOf(current, scene.id))
          .map(scene => ({ scene_id: scene.id, to: { kind: "without_scene" as const } })),
      ],
    }),
  };
}
