import { narrativeEditingSource } from "./narrativeEditing";
import { beatTimelineEnd, compareBeatTimelineTime, sceneBeatTimelineProposal, type BeatTimelineRaw, type SceneBeatTimelineChange } from "./sceneBeatTimeline";
import { formatBeatTime } from "./sceneBeatTiming";
import { addTimelineTime, subtractTimelineTime } from "./timelineNavigation";
import { timelineSelectionScope } from "./timelineSelection";
import type { Beat, Change, Project, RationalTime } from "./types";

/**
 * Direct edits on the timeline. Each edit is one saved change plus the change
 * that takes it back, so Ctrl+Z and Ctrl+Shift+Z work on what was just done
 * without a review screen in between.
 */
export type TimelineEdit = {
  label: string;
  /** The saved change, rebuilt against the project it will apply to. */
  redo: (project: Project) => Change;
  undo: (project: Project) => Change;
};

type History = { scope: string; done: TimelineEdit[]; undone: TimelineEdit[] };
let history: History = { scope: "", done: [], undone: [] };
const limit = 100;

function forScope(project: Project): History {
  const scope = timelineSelectionScope(project);
  if (history.scope !== scope) history = { scope, done: [], undone: [] };
  return history;
}

/** Record an edit that was just saved. A new edit clears the redo list. */
export function recordTimelineEdit(project: Project, edit: TimelineEdit) {
  const current = forScope(project);
  current.done.push(edit);
  if (current.done.length > limit) current.done.shift();
  current.undone = [];
}
export function peekTimelineUndo(project: Project): TimelineEdit | undefined {
  return forScope(project).done.at(-1);
}
export function peekTimelineRedo(project: Project): TimelineEdit | undefined {
  return forScope(project).undone.at(-1);
}
/** Move the newest edit between the two lists once its change has been saved. */
export function settleTimelineUndo(project: Project, direction: "undo" | "redo") {
  const current = forScope(project);
  const edit = (direction === "undo" ? current.done : current.undone).pop();
  if (edit) (direction === "undo" ? current.undone : current.done).push(edit);
}
export function clearTimelineHistory() {
  history = { scope: "", done: [], undone: [] };
}

const clone = <T,>(value: T): T => structuredClone(value);
const zero: RationalTime = { num: "0", den: "1" };

/** Scene beats as one before/after pair: the change and its exact inverse. */
function beatTimelineEdit(label: string, change: SceneBeatTimelineChange): TimelineEdit {
  const before = clone(change.expected_beats), after = clone(change.beats), duration = clone(change.expected_duration);
  const swap = (from: Beat[], to: Beat[], rationale: string) => (project: Project): SceneBeatTimelineChange => ({
    type: "edit_scene_beat_timeline", expected: narrativeEditingSource(project), scene_id: change.scene_id,
    expected_duration: clone(duration), expected_beats: clone(from), beats: clone(to), rationale,
  });
  return { label, redo: swap(before, after, change.rationale), undo: swap(after, before, "Undo: " + change.rationale) };
}

function beatRaw(project: Project, beatId: string, patch: Partial<BeatTimelineRaw>): BeatTimelineRaw {
  return {
    operation: "move", beatId, start: "0", end: "0", duration: "0", position: "1",
    splitId: crypto.randomUUID(), rationale: "Edited on the timeline", undo: null, ...patch,
  };
}

function sceneOfBeat(project: Project, beatId: string) {
  const scene = project.scenes.find(item => item.beats.some(beat => beat.id === beatId));
  const beat = scene?.beats.find(item => item.id === beatId);
  if (!scene || !beat) throw new Error("That beat is no longer in the project.");
  return { scene, beat };
}

/** Move a beat to a new start inside its scene (scene-local time). */
export function moveBeatEdit(project: Project, beatId: string, start: RationalTime): TimelineEdit {
  const { scene, beat } = sceneOfBeat(project, beatId);
  const change = sceneBeatTimelineProposal(project, scene.id, beatRaw(project, beatId, {
    operation: "move", start: formatBeatTime(start), rationale: "Moved " + beat.label + " on the timeline",
  }));
  return beatTimelineEdit("Move " + beat.label, change);
}

/** Change a beat's start and length in one step; used by the edge handles, which can also extend. */
export function resizeBeatEdit(project: Project, beatId: string, start: RationalTime, end: RationalTime): TimelineEdit {
  const { scene, beat } = sceneOfBeat(project, beatId);
  const beats = scene.beats.map(item => item.id === beatId ? { ...clone(item), start, duration: subtractTimelineTime(end, start) } : clone(item))
    .sort((a, b) => compareBeatTimelineTime(a.start, b.start) || a.id.localeCompare(b.id));
  const change: SceneBeatTimelineChange = {
    type: "edit_scene_beat_timeline", expected: narrativeEditingSource(project), scene_id: scene.id,
    expected_duration: clone(scene.duration), expected_beats: clone(scene.beats), beats,
    rationale: "Resized " + beat.label + " on the timeline",
  };
  return beatTimelineEdit("Resize " + beat.label, change);
}

/** Split a beat at an absolute project time. */
export function splitBeatEdit(project: Project, beatId: string, at: RationalTime): TimelineEdit {
  const { scene, beat } = sceneOfBeat(project, beatId);
  const local = subtractTimelineTime(at, scene.start);
  if (compareBeatTimelineTime(local, beat.start) <= 0 || compareBeatTimelineTime(local, beatTimelineEnd(beat)) >= 0)
    throw new Error("Put the playhead inside the beat to split it.");
  const change = sceneBeatTimelineProposal(project, scene.id, beatRaw(project, beatId, {
    operation: "split", start: formatBeatTime(local), rationale: "Split " + beat.label + " at the playhead",
  }));
  return beatTimelineEdit("Split " + beat.label, change);
}

/** Remove a beat; undo puts the same beat back. */
export function deleteBeatEdit(project: Project, beatId: string): TimelineEdit {
  const { scene, beat } = sceneOfBeat(project, beatId);
  const saved = clone(beat), sceneId = scene.id;
  return {
    label: "Delete " + beat.label,
    redo: () => ({ type: "remove_scene_beat", scene_id: sceneId, beat_id: saved.id }),
    undo: () => ({ type: "upsert_scene_beat", scene_id: sceneId, beat: clone(saved) }),
  };
}

/** The scene under an absolute time, and that time inside it. */
export function sceneAt(project: Project, at: RationalTime) {
  for (const scene of project.scenes) {
    const end = addTimelineTime(scene.start, scene.duration);
    if (compareBeatTimelineTime(at, scene.start) >= 0 && compareBeatTimelineTime(at, end) < 0)
      return { scene, local: subtractTimelineTime(at, scene.start) };
  }
  return null;
}

/**
 * Paste a copied beat at an absolute time: it starts there and keeps its length,
 * shortened to the room before the next beat or the end of the scene.
 */
export function pasteBeatEdit(project: Project, copied: Beat, at: RationalTime): TimelineEdit {
  const target = sceneAt(project, at);
  if (!target) throw new Error("Move the playhead onto a scene to paste the beat.");
  const { scene, local } = target;
  if (scene.beats.length >= 32) throw new Error("A scene can hold at most 32 beats.");
  if (scene.beats.some(beat => compareBeatTimelineTime(local, beat.start) >= 0 && compareBeatTimelineTime(local, beatTimelineEnd(beat)) < 0))
    throw new Error("The playhead is on another beat. Move it to free space to paste.");
  let end = addTimelineTime(local, copied.duration);
  for (const limit of [scene.duration, ...scene.beats.map(beat => beat.start).filter(start => compareBeatTimelineTime(start, local) > 0)])
    if (compareBeatTimelineTime(limit, end) < 0) end = limit;
  const beat: Beat = { ...clone(copied), id: crypto.randomUUID(), start: local, duration: subtractTimelineTime(end, local) };
  if (compareBeatTimelineTime(beat.duration, zero) <= 0) throw new Error("There is no room for the beat here.");
  const sceneId = scene.id;
  return {
    label: "Paste " + copied.label,
    redo: () => ({ type: "upsert_scene_beat", scene_id: sceneId, beat: clone(beat) }),
    undo: () => ({ type: "remove_scene_beat", scene_id: sceneId, beat_id: beat.id }),
  };
}

/** The beat a paste would create, so the caller can select it. */
export function pastedBeatId(edit: TimelineEdit, project: Project): string | null {
  const change = edit.redo(project);
  return change.type === "upsert_scene_beat" ? change.beat.id : null;
}

/** In-app clipboard for timeline items; the system clipboard stays untouched. */
let clipboard: { kind: "beat"; beat: Beat } | null = null;
export function copyTimelineBeat(beat: Beat) { clipboard = { kind: "beat", beat: clone(beat) }; }
export function timelineClipboard() { return clipboard; }
