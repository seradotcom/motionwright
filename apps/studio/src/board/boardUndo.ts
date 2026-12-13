import type { BoardArrow, BoardItem, BoardOp, PlanningBoardDocument } from "./planningBoardContract";

/**
 * The board keeps its own undo history, separate from project undo. An entry
 * records the before and after state of every item and arrow one gesture
 * touched. Undo and redo turn that into ops against whatever the board is
 * now, so they still apply after other saves moved the revision on.
 */
export type BoardUndoEntry = {
  label: string;
  items: Map<string, { before: BoardItem | null; after: BoardItem | null }>;
  arrows: Map<string, { before: BoardArrow | null; after: BoardArrow | null }>;
};

export const BOARD_UNDO_LIMIT = 200;

function same(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** What changed between two versions of the board, or null when nothing did. */
export function diffBoards(before: PlanningBoardDocument, after: PlanningBoardDocument, label: string): BoardUndoEntry | null {
  const items: BoardUndoEntry["items"] = new Map();
  const arrows: BoardUndoEntry["arrows"] = new Map();
  const beforeItems = new Map(before.items.map(item => [item.id, item]));
  const afterItems = new Map(after.items.map(item => [item.id, item]));
  for (const [id, item] of beforeItems) {
    const next = afterItems.get(id) ?? null;
    if (!next || !same(item, next)) items.set(id, { before: item, after: next });
  }
  for (const [id, item] of afterItems) if (!beforeItems.has(id)) items.set(id, { before: null, after: item });
  const beforeArrows = new Map(before.arrows.map(arrow => [arrow.id, arrow]));
  const afterArrows = new Map(after.arrows.map(arrow => [arrow.id, arrow]));
  for (const [id, arrow] of beforeArrows) {
    const next = afterArrows.get(id) ?? null;
    if (!next || !same(arrow, next)) arrows.set(id, { before: arrow, after: next });
  }
  for (const [id, arrow] of afterArrows) if (!beforeArrows.has(id)) arrows.set(id, { before: null, after: arrow });
  if (items.size === 0 && arrows.size === 0) return null;
  return { label, items, arrows };
}

/**
 * Ops that bring the touched items and arrows of `entry` to one side of it.
 * Items that must come back get a fresh creation order, because the store
 * only admits new ids at or past its counter.
 */
export function opsToRestore(doc: PlanningBoardDocument, entry: BoardUndoEntry, side: "before" | "after"): BoardOp[] {
  const current = new Map(doc.items.map(item => [item.id, item]));
  const currentArrows = new Map(doc.arrows.map(arrow => [arrow.id, arrow]));
  let seq = doc.next_seq;
  const removeArrows: BoardOp[] = [];
  const putFrames: BoardOp[] = [];
  const putOthers: BoardOp[] = [];
  const removeOthers: BoardOp[] = [];
  const removeFrames: BoardOp[] = [];
  const putArrows: BoardOp[] = [];

  for (const [id, change] of entry.arrows) {
    const target = change[side];
    const existing = currentArrows.get(id);
    if (!target) {
      if (existing) removeArrows.push({ op: "remove_arrow", id });
    } else if (!existing || !same(existing, target)) {
      // Re-put after items so both ends exist again.
      putArrows.push({ op: "put_arrow", arrow: target });
    }
  }
  for (const [id, change] of entry.items) {
    const target = change[side];
    const existing = current.get(id);
    if (!target) {
      if (!existing) continue;
      (existing.kind === "scene_frame" ? removeFrames : removeOthers).push({ op: "remove_item", id });
      continue;
    }
    const item: BoardItem = existing ? { ...target, seq: existing.seq } : { ...target, seq: seq++ };
    if (existing && same(existing, item)) continue;
    (item.kind === "scene_frame" ? putFrames : putOthers).push({ op: "put_item", item });
  }
  // Remove arrows first, then plain items, so frames removed last never cascade over items we restore.
  return [...removeArrows, ...putFrames, ...putOthers, ...removeOthers, ...removeFrames, ...putArrows];
}

export class BoardUndoStack {
  private past: BoardUndoEntry[] = [];
  private future: BoardUndoEntry[] = [];
  constructor(private readonly limit = BOARD_UNDO_LIMIT) {}

  push(entry: BoardUndoEntry) {
    this.past.push(entry);
    if (this.past.length > this.limit) this.past.splice(0, this.past.length - this.limit);
    this.future = [];
  }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  get size() { return this.past.length; }
  peekUndo() { return this.past.at(-1) ?? null; }
  peekRedo() { return this.future.at(-1) ?? null; }
  /** Moves the newest entry to the redo side; call once its undo was saved. */
  takeUndo() {
    const entry = this.past.pop() ?? null;
    if (entry) this.future.push(entry);
    return entry;
  }
  takeRedo() {
    const entry = this.future.pop() ?? null;
    if (entry) this.past.push(entry);
    return entry;
  }
  /** Drops one entry wherever it is, e.g. when the change it records was never saved. */
  remove(entry: BoardUndoEntry) {
    this.past = this.past.filter(candidate => candidate !== entry);
    this.future = this.future.filter(candidate => candidate !== entry);
  }
  clear() { this.past = []; this.future = []; }
}
