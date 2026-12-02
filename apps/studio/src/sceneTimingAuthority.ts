import { formatBeatTime, parseBeatTime } from "./sceneBeatTiming";
import type { Change, LockKind, Project, RationalTime, Scene } from "./types";

type TimingChange = Extract<Change, { type: "move_scene" | "set_scene_duration" }>;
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
function subtract(left: RationalTime, right: RationalTime): RationalTime {
  return add(left, { num: (-BigInt(right.num)).toString(), den: right.den });
}
export function shiftSceneStart(scene: Scene, ripple: RationalTime): RationalTime {
  const start = add(scene.start, ripple);
  if (BigInt(start.num) < 0n) throw new Error("Scene timing ripple puts a downstream scene before the project clock.");
  add(start, scene.duration); // Refuse an end outside the canonical rational range.
  return start;
}
function unlocked(project: Project, resource: string, kinds: LockKind[]) {
  const lock = project.locks.find(entry => entry.resource === resource && kinds.includes(entry.kind));
  if (lock) throw new Error(`resource is locked: ${resource} (${lock.kind})`);
}

export function assertSceneTimingUnlocked(project: Project, candidate: readonly Scene[]): void {
  const proposed = new Map(candidate.map(scene => [scene.id, scene]));
  const changed = project.scenes.filter(original => {
    const scene = proposed.get(original.id);
    return !scene || compare(scene.start, original.start) !== 0 || compare(scene.duration, original.duration) !== 0;
  });
  if (candidate.length !== project.scenes.length || changed.length > 0)
    unlocked(project, "project:" + project.id, ["timing"]);
  for (const scene of changed) unlocked(project, "scene:" + scene.id, ["timing"]);
}

/** Publish only a complete, exact, lock-checked scene projection. */
export function applyGeneralSceneTiming(project: Project, change: TimingChange): void {
  unlocked(project, "project:" + project.id, ["timing"]);
  const resource = "scene:" + change.scene_id;
  unlocked(project, resource, change.type === "move_scene" ? ["content", "timing"] : ["timing"]);
  const index = project.scenes.findIndex(scene => scene.id === change.scene_id);
  if (index < 0) throw new Error("resource not found: " + resource);
  const scenes = [...project.scenes];
  if (change.type === "move_scene") {
    if (!Number.isInteger(change.to_index) || change.to_index < 0 || change.to_index >= scenes.length)
      throw new Error("scene destination index is out of bounds");
    if (index !== change.to_index) {
      const first = Math.min(index, change.to_index), last = Math.max(index, change.to_index);
      const slots = scenes.slice(first, last + 1);
      const reordered = [...slots];
      const [moved] = reordered.splice(index - first, 1);
      reordered.splice(change.to_index - first, 0, moved);
      let shift: RationalTime = { num: "0", den: "1" };
      for (const [offset, scene] of reordered.entries()) {
        const slot = slots[offset];
        const start = shiftSceneStart({ ...scene, start: slot.start }, shift);
        shift = add(shift, subtract(scene.duration, slot.duration));
        scenes[first + offset] = { ...scene, start };
      }
    }
  } else {
    const duration = change.duration, scene = scenes[index];
    if (compare(duration, { num: "0", den: "1" }) <= 0 || compare(duration, { num: "86400", den: "1" }) > 0)
      throw new Error("scene duration is out of bounds");
    if (scene.nodes.some(node => node.keyframes.some(keyframe => compare(keyframe.at, duration) >= 0)))
      throw new Error("scene duration would strand an authored keyframe");
    if (scene.beats.some(beat => compare(add(beat.start, beat.duration), duration) > 0))
      throw new Error("scene duration would strand an authored beat");
    add(scene.start, duration);
    const ripple = subtract(duration, scene.duration);
    scenes[index] = { ...scene, duration: { ...duration } };
    for (let i = index + 1; i < scenes.length; i++) {
      scenes[i] = { ...scenes[i], start: shiftSceneStart(scenes[i], ripple) };
    }
  }
  assertSceneTimingUnlocked(project, scenes);
  project.scenes = scenes;
}
