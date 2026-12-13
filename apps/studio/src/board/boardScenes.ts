import { createBoardItem, DEFAULT_ITEM_SIZE } from "./boardModel";
import { rectsIntersect } from "./boardViewport";
import type { BoardArrow, BoardItem, BoardOp, BoardRect, PlanningBoardDocument } from "./planningBoardContract";

/**
 * How the board meets the project's scenes. Every scene of the active branch
 * has a linked frame; a frame with no scene is a Draft; a frame whose scene
 * is not in this branch keeps its last name and waits.
 */

export type BoardScene = { id: string; name: string };

export type FrameState =
  | { state: "linked"; number: number; sceneName: string }
  | { state: "draft" }
  | { state: "missing" };

const FRAME_GAP = 144;
const FRAME_STEP = 784;

export function frameState(frame: Pick<BoardItem, "scene_id">, sceneIndex: ReadonlyMap<string, { number: number; name: string }>): FrameState {
  if (frame.scene_id === null) return { state: "draft" };
  const scene = sceneIndex.get(frame.scene_id);
  return scene ? { state: "linked", number: scene.number, sceneName: scene.name } : { state: "missing" };
}

export function sceneIndex(scenes: readonly BoardScene[]): Map<string, { number: number; name: string }> {
  return new Map(scenes.map((scene, index) => [scene.id, { number: index + 1, name: scene.name }]));
}

/** A frame linked to a scene that exists in the active branch: the board never removes or unlinks it. */
export function isLiveLinkedFrame(item: BoardItem | undefined, scenes: ReadonlySet<string>): boolean {
  return item?.kind === "scene_frame" && item.scene_id !== null && scenes.has(item.scene_id);
}

function overlapsFrame(rect: BoardRect, frames: readonly BoardItem[]) {
  return frames.some(frame => rectsIntersect(rect, frame.rect));
}

function freeSpot(rect: BoardRect, frames: readonly BoardItem[], step: number): BoardRect {
  let candidate = rect;
  for (let tries = 0; tries < 500 && overlapsFrame(candidate, frames); tries += 1) candidate = { ...candidate, x: candidate.x + step };
  return candidate;
}

/**
 * Ops that give every scene a linked frame, placed beside the frame of the
 * scene before it (or before the one after it). Pure and idempotent: a
 * second call on the result returns no ops.
 */
export function syncSceneFrames(doc: PlanningBoardDocument, scenes: readonly BoardScene[]): BoardOp[] {
  const frames = doc.items.filter(item => item.kind === "scene_frame");
  const linked = new Map<string, BoardItem>();
  for (const frame of frames) if (frame.scene_id && !linked.has(frame.scene_id)) linked.set(frame.scene_id, frame);
  if (scenes.every(scene => linked.has(scene.id))) return [];
  const size = DEFAULT_ITEM_SIZE.scene_frame;
  const placed = [...frames];
  const ops: BoardOp[] = [];
  let seq = doc.next_seq;
  scenes.forEach((scene, index) => {
    if (linked.has(scene.id)) return;
    const previous = scenes.slice(0, index).reverse().map(candidate => linked.get(candidate.id)).find(Boolean);
    const next = previous ? undefined : scenes.slice(index + 1).map(candidate => linked.get(candidate.id)).find(Boolean);
    let rect: BoardRect;
    let step = FRAME_STEP;
    if (previous) rect = { x: previous.rect.x + previous.rect.w + FRAME_GAP, y: previous.rect.y, ...size };
    else if (next) { rect = { x: next.rect.x - FRAME_GAP - size.w, y: next.rect.y, ...size }; step = -FRAME_STEP; }
    else rect = { x: 0, y: 0, ...size };
    rect = freeSpot(rect, placed, step);
    const frame = createBoardItem("scene_frame", { ...rect, seq: seq++, text: scene.name, scene_id: scene.id });
    placed.push(frame);
    linked.set(scene.id, frame);
    ops.push({ op: "put_item", item: frame });
  });
  return ops;
}

/**
 * Keeps an undo or redo from removing or unlinking a frame whose scene is
 * in the project: its removal is skipped and its link stays as it is now.
 */
export function protectLinkedFrames(ops: readonly BoardOp[], current: PlanningBoardDocument, scenes: ReadonlySet<string>): BoardOp[] {
  const byId = new Map(current.items.map(item => [item.id, item]));
  return ops.flatMap(op => {
    if (op.op === "remove_item" && isLiveLinkedFrame(byId.get(op.id), scenes)) return [];
    if (op.op === "put_item" && op.item.kind === "scene_frame") {
      const now = byId.get(op.item.id);
      if (now && isLiveLinkedFrame(now, scenes) && op.item.scene_id !== now.scene_id) {
        return [{ op: "put_item", item: { ...op.item, scene_id: now.scene_id, text: now.text } } as BoardOp];
      }
    }
    return [op];
  });
}

/** The name a new project scene takes from a Draft frame. */
export function sceneNameForDraft(frameText: string, sceneCount: number): string {
  const name = frameText.trim();
  return name && name !== "Untitled scene" ? name : "Scene " + (sceneCount + 1);
}

/**
 * A scene added at the end of the film follows the one before it: a Then arrow
 * from the frame of the last scene to the new frame, when the board has that
 * frame and the two are not already related.
 */
export function followOnArrow(doc: Pick<PlanningBoardDocument, "items" | "arrows">, frameId: string, previousSceneId: string | null, id: string): BoardArrow | null {
  if (!previousSceneId) return null;
  const previous = doc.items.find(item => item.kind === "scene_frame" && item.scene_id === previousSceneId);
  if (!previous || previous.id === frameId) return null;
  if (doc.arrows.some(arrow => (arrow.from === previous.id && arrow.to === frameId) || (arrow.from === frameId && arrow.to === previous.id))) return null;
  return { id, from: previous.id, to: frameId, kind: "then", label: "" };
}
