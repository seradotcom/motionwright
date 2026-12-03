import { keyframeFitsSceneDuration } from "./canvasMotion";
import { formatBeatTime, parseBeatTime } from "./sceneBeatTiming";
import type { Change, LockKind, Project, RationalTime } from "./types";
import { narrativeEditingSource } from "./narrativeEditing";

type TimingChange = Extract<Change, { type: "move_scene" | "reorder_scenes" | "set_scene_duration" }>;
type Fraction = { n: bigint; d: bigint };

// Use the existing canonical saved-time validation and exact input reduction.
// This is browser parity; Rust/StudioService still owns every persisted write.
function fraction(time: RationalTime): Fraction {
  formatBeatTime(time);
  return { n: BigInt(time.num), d: BigInt(time.den) };
}
function compare(left: RationalTime, right: RationalTime): number {
  const a = fraction(left), b = fraction(right), value = a.n * b.d - b.n * a.d;
  return value < 0n ? -1 : value > 0n ? 1 : 0;
}
function add(left: RationalTime, right: RationalTime): RationalTime {
  const a = fraction(left), b = fraction(right);
  return parseBeatTime(`${a.n * b.d + b.n * a.d}/${a.d * b.d}`);
}
function unlocked(project: Project, resource: string, kinds: LockKind[], label?: string) {
  const lock = project.locks.find(entry => entry.resource === resource && kinds.includes(entry.kind));
  if (lock) throw new Error(label ? `${label} has a ${lock.kind} lock.` : `resource is locked: ${resource} (${lock.kind})`);
}

/** Publish only a complete, exact, lock-checked scene projection. */
export function applyGeneralSceneTiming(project: Project, change: TimingChange): void {
  const namedOrder = change.type === "reorder_scenes";
  unlocked(project, "project:" + project.id, ["timing"], namedOrder ? "The project" : undefined);
  const scenes = [...project.scenes];
  const reordering = change.type !== "set_scene_duration";
  if (change.type === "reorder_scenes") {
    const source = narrativeEditingSource(project);
    const expected = change.expected;
    if (source.project_id !== expected.project_id || source.generation !== expected.generation
        || source.branch_id !== expected.branch_id || source.base_revision !== expected.base_revision) {
      throw new Error("The saved project changed after preparing the scene order.");
    }
    const byId = new Map(project.scenes.map((scene, index) => [scene.id, { scene, index }]));
    if (change.scene_ids.length !== scenes.length || new Set(change.scene_ids).size !== scenes.length
        || change.scene_ids.some(id => !byId.has(id))) {
      throw new Error("The scene order must include each saved scene exactly once.");
    }
    if (change.scene_ids.every((id, index) => id === scenes[index].id)) throw new Error("The scene order is already saved.");
    change.scene_ids.forEach((id, index) => {
      const original = byId.get(id)!;
      if (original.index !== index) unlocked(project, "scene:" + id, ["content", "timing"], original.scene.name);
      scenes[index] = original.scene;
    });
  } else {
    const resource = "scene:" + change.scene_id;
    unlocked(project, resource, reordering ? ["content", "timing"] : ["timing"]);
    const index = project.scenes.findIndex(scene => scene.id === change.scene_id);
    if (index < 0) throw new Error("resource not found: " + resource);
    if (change.type === "move_scene") {
      if (!Number.isInteger(change.to_index) || change.to_index < 0 || change.to_index >= scenes.length)
        throw new Error("scene destination index is out of bounds");
      const [moved] = scenes.splice(index, 1);
      scenes.splice(change.to_index, 0, moved);
    } else {
      const duration = change.duration, scene = scenes[index];
      if (compare(duration, { num: "0", den: "1" }) <= 0 || compare(duration, { num: "86400", den: "1" }) > 0)
        throw new Error("scene duration is out of bounds");
      if (scene.nodes.some(node => node.keyframes.some(keyframe => !keyframeFitsSceneDuration(keyframe, duration))))
        throw new Error("scene duration would strand an authored keyframe");
      if (scene.beats.some(beat => compare(add(beat.start, beat.duration), duration) > 0))
        throw new Error("scene duration would strand an authored beat");
      scenes[index] = { ...scene, duration: { ...duration } };
    }
  }
  let cursor: RationalTime = { num: "0", den: "1" };
  const originals = new Map(project.scenes.map(scene => [scene.id, scene]));
  const proposed = scenes.map(scene => {
    const start = cursor;
    cursor = add(cursor, scene.duration);
    const original = originals.get(scene.id)!;
    if (compare(start, original.start) !== 0 || compare(scene.duration, original.duration) !== 0) {
      unlocked(project, "scene:" + scene.id, ["timing"], namedOrder ? scene.name : undefined);
      const protectedProfile = reordering && project.deliverables.find(profile =>
        profile.protected_scene_ids.includes(scene.id) ||
        (profile.timing_locked && (profile.included_scene_ids.length === 0 || profile.included_scene_ids.includes(scene.id)))
      );
      if (protectedProfile) throw new Error(`Scene reorder would change protected delivery timing for ${protectedProfile.name}.`);
    }
    return { ...scene, start };
  });
  if (reordering) {
    const positions = new Map(proposed.map((scene, index) => [scene.id, index]));
    project.deliverables = project.deliverables.map(profile => ({
      ...profile,
      included_scene_ids: [...profile.included_scene_ids].sort((left, right) =>
        (positions.get(left) ?? -1) - (positions.get(right) ?? -1)),
    }));
  }
  project.scenes = proposed;
}
