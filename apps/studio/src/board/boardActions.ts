import { createBoardItem, newBoardId } from "./boardModel";
import type { BoardItem, BoardOp, BoardRect, PlanningBoardDocument } from "./planningBoardContract";
import { rectContainsPoint, unionRect } from "./boardViewport";

/** Each user gesture becomes one batch of ops; these build them from the current board. */

const FRAME_PADDING = 24;
const FRAME_HEADER = 28;

function round(value: number) {
  return Math.round(value);
}

export function topZ(doc: PlanningBoardDocument): number {
  return doc.items.reduce((max, item) => Math.max(max, item.z), 0);
}

/** Selected ids plus the children of any selected frame: what a move carries. */
export function movingSet(doc: PlanningBoardDocument, ids: ReadonlySet<string>): Set<string> {
  const moving = new Set(ids);
  for (const item of doc.items) if (item.parent && ids.has(item.parent)) moving.add(item.id);
  return moving;
}

/** The frame a card lands in: the topmost frame under the card's center, never itself. */
export function dropTarget(doc: PlanningBoardDocument, rect: BoardRect, exclude: ReadonlySet<string>): BoardItem | null {
  const center = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
  const frames = doc.items.filter(item => item.kind === "scene_frame" && !exclude.has(item.id) && rectContainsPoint(item.rect, center));
  frames.sort((a, b) => b.z - a.z || b.seq - a.seq);
  return frames[0] ?? null;
}

/**
 * Moves the selection (and children of selected frames) by dx, dy. Cards that
 * were dragged themselves are re-parented to the frame they land on, or
 * leave their frame when dropped outside it.
 */
export function moveOps(doc: PlanningBoardDocument, ids: ReadonlySet<string>, dx: number, dy: number, reparent = true): BoardOp[] {
  if (ids.size === 0) return [];
  const moving = movingSet(doc, ids);
  const ops: BoardOp[] = [];
  for (const item of doc.items) {
    if (!moving.has(item.id)) continue;
    const rect = { ...item.rect, x: round(item.rect.x + dx), y: round(item.rect.y + dy) };
    let parent = item.parent;
    const carried = item.parent !== null && moving.has(item.parent);
    if (reparent && item.kind !== "scene_frame" && ids.has(item.id) && !carried) {
      parent = dropTarget(doc, rect, moving)?.id ?? null;
    }
    if (rect.x === item.rect.x && rect.y === item.rect.y && parent === item.parent) continue;
    ops.push({ op: "put_item", item: { ...item, rect, parent } });
  }
  return ops;
}

export function resizeOps(doc: PlanningBoardDocument, id: string, rect: BoardRect): BoardOp[] {
  const item = doc.items.find(candidate => candidate.id === id);
  if (!item) return [];
  const next = { x: round(rect.x), y: round(rect.y), w: round(rect.w), h: round(rect.h) };
  if (JSON.stringify(next) === JSON.stringify(item.rect)) return [];
  return [{ op: "put_item", item: { ...item, rect: next } }];
}

/** Places a new card; a card created inside a frame belongs to it. */
export function insertOps(doc: PlanningBoardDocument, item: BoardItem): BoardOp[] {
  const placed = { ...item, seq: Math.max(item.seq, doc.next_seq) };
  if (placed.kind !== "scene_frame") {
    const frame = dropTarget(doc, placed.rect, new Set());
    placed.parent = frame?.id ?? null;
    if (frame) placed.z = Math.max(placed.z, frame.z + 1);
  }
  return [{ op: "put_item", item: placed }];
}

export function deleteOps(doc: PlanningBoardDocument, ids: ReadonlySet<string>): BoardOp[] {
  // Plain cards first, frames last, so a frame's cascade never touches a card we remove anyway.
  const doomed = doc.items.filter(item => ids.has(item.id));
  doomed.sort((a, b) => Number(a.kind === "scene_frame") - Number(b.kind === "scene_frame"));
  return doomed.map(item => ({ op: "remove_item", id: item.id }));
}

/** The item as the person leaves it after editing it: an agent's mark goes. */
export function byPerson(item: BoardItem): BoardItem {
  if (item.made_by === undefined) return item;
  const { made_by: _made, ...rest } = item;
  return rest;
}

export function updateItemOps(doc: PlanningBoardDocument, id: string, patch: Partial<Pick<BoardItem, "text" | "detail" | "tone">>): BoardOp[] {
  const item = doc.items.find(candidate => candidate.id === id);
  if (!item) return [];
  const changed = { ...item, ...patch };
  if (JSON.stringify(changed) === JSON.stringify(item)) return [];
  return [{ op: "put_item", item: byPerson(changed) }];
}

/**
 * Wraps the selected cards in a new scene frame and parents them to it.
 * Frames in the selection are left alone: frames do not nest.
 */
export function groupAsSceneOps(doc: PlanningBoardDocument, ids: ReadonlySet<string>, name = "Untitled scene"):
  { ops: BoardOp[]; frameId: string | null } {
  const members = doc.items.filter(item => ids.has(item.id) && item.kind !== "scene_frame");
  const bounds = unionRect(members.map(item => item.rect));
  if (!bounds) return { ops: [], frameId: null };
  const frame = createBoardItem("scene_frame", {
    x: round(bounds.x - FRAME_PADDING),
    y: round(bounds.y - FRAME_PADDING - FRAME_HEADER),
    w: round(bounds.w + FRAME_PADDING * 2),
    h: round(bounds.h + FRAME_PADDING * 2 + FRAME_HEADER),
    seq: doc.next_seq,
    text: name,
  });
  const ops: BoardOp[] = [{ op: "put_item", item: frame }];
  for (const item of members) ops.push({ op: "put_item", item: { ...item, parent: frame.id, z: Math.max(item.z, 1) } });
  return { ops, frameId: frame.id };
}

/**
 * Copies the selection 24 px down and right. A copied frame brings copies of
 * its children; a copy never takes over its original's scene link.
 */
export function duplicateOps(doc: PlanningBoardDocument, ids: ReadonlySet<string>, offset = 24): { ops: BoardOp[]; ids: string[] } {
  const sources = doc.items.filter(item => movingSet(doc, ids).has(item.id));
  sources.sort((a, b) => Number(b.kind === "scene_frame") - Number(a.kind === "scene_frame") || a.seq - b.seq);
  const mapping = new Map(sources.map(item => [item.id, newBoardId()]));
  let seq = doc.next_seq;
  const ops: BoardOp[] = [];
  const created: string[] = [];
  for (const item of sources) {
    const id = mapping.get(item.id)!;
    const parent = item.parent ? mapping.get(item.parent) ?? item.parent : null;
    ops.push({ op: "put_item", item: {
      ...byPerson(item), id, seq: seq++, parent, scene_id: null,
      rect: { ...item.rect, x: item.rect.x + offset, y: item.rect.y + offset },
    } });
    if (ids.has(item.id)) created.push(id);
  }
  return { ops, ids: created };
}

export function childCount(doc: Pick<PlanningBoardDocument, "items">, frameId: string): number {
  return doc.items.reduce((count, item) => count + Number(item.parent === frameId), 0);
}
