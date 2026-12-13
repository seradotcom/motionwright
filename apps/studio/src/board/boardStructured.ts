import { frameState, sceneIndex, type BoardScene } from "./boardScenes";
import type { BoardItem, BoardRect, PlanningBoardDocument } from "./planningBoardContract";

/**
 * "Structured" places the board by fixed rules in code: the same board
 * always gives the same layout, and nothing here is stored. Freeform
 * positions stay as they are.
 */

export const STRUCTURED = {
  frameWidth: 736,
  frameGap: 144,
  sectionGap: 240,
  margin: 16,
  /** Frame names sit above the frame, so content starts after the margin alone. */
  header: 20,
  zoneGap: 16,
  cardGap: 8,
  beat: { w: 170, h: 72, perRow: 4 },
  media: { w: 144, visualH: 108, audioH: 56, columns: 3 },
  side: { w: 240, noteH: 120, lineH: 48 },
  minFrameHeight: 280,
} as const;

/** The id of the "Unsorted" area, which is not an item on the board. */
export const UNSORTED_ID = "unsorted";

export type DraftOrder = { order: string[]; clear: boolean };

/**
 * The order of Draft frames. Arrows between two Drafts set it when they form
 * simple chains (at most one arrow in and one out, no cycle); each chain
 * takes the place of its first frame's creation order. Otherwise Drafts go
 * in creation order and the order is unclear.
 */
export function draftOrder(doc: Pick<PlanningBoardDocument, "items" | "arrows">, drafts: readonly BoardItem[]): DraftOrder {
  const bySeq = [...drafts].sort((a, b) => a.seq - b.seq);
  const ids = new Set(bySeq.map(frame => frame.id));
  const links = doc.arrows.filter(arrow => ids.has(arrow.from) && ids.has(arrow.to));
  const next = new Map<string, string>();
  const previous = new Map<string, string>();
  let clear = true;
  for (const arrow of links) {
    if (next.has(arrow.from) || previous.has(arrow.to)) { clear = false; break; }
    next.set(arrow.from, arrow.to);
    previous.set(arrow.to, arrow.from);
  }
  if (clear) {
    // Every chain must start somewhere; a frame never reached from a start is on a cycle.
    const reached = new Set<string>();
    for (const frame of bySeq) {
      if (previous.has(frame.id)) continue;
      for (let id: string | undefined = frame.id; id && !reached.has(id); id = next.get(id)) reached.add(id);
    }
    if (reached.size !== bySeq.length) clear = false;
  }
  if (!clear) return { order: bySeq.map(frame => frame.id), clear: false };
  const order: string[] = [];
  for (const frame of bySeq) {
    if (previous.has(frame.id)) continue;
    for (let id: string | undefined = frame.id; id; id = next.get(id)) order.push(id);
  }
  return { order, clear: true };
}

export type StructuredFrame = { id: string; rect: BoardRect; section: "linked" | "draft" | "missing" | "unsorted" };

export type StructuredLayout = {
  /** Every item's place, frames included. */
  rects: Map<string, BoardRect>;
  /** Frames left to right, with "Unsorted" last when it has cards (or when asked to show it empty). */
  frames: StructuredFrame[];
  /** Where the "Drafts" label sits, when there are Drafts. */
  draftsLabel: { x: number; y: number } | null;
  orderClear: boolean;
};

const MEDIA_GROUPS: readonly BoardItem["kind"][] = ["video", "image", "audio"];
const bySeq = (a: BoardItem, b: BoardItem) => a.seq - b.seq;

/** Lays out one frame's cards from its top-left corner; returns the frame's height. */
function layoutContents(children: readonly BoardItem[], x: number, y: number, rects: Map<string, BoardRect>): number {
  const { margin, header, zoneGap, cardGap, beat, media, side, minFrameHeight } = STRUCTURED;
  let top = y + header;
  const beats = children.filter(item => item.kind === "beat").sort(bySeq);
  beats.forEach((item, index) => {
    const column = index % beat.perRow, row = Math.floor(index / beat.perRow);
    rects.set(item.id, { x: x + margin + column * (beat.w + cardGap), y: top + row * (beat.h + cardGap), w: beat.w, h: beat.h });
  });
  if (beats.length > 0) top += Math.ceil(beats.length / beat.perRow) * (beat.h + cardGap) - cardGap + zoneGap;

  // Media: a three-column grid, each kind starting its own row.
  let mediaBottom = top;
  let rowTop = top;
  for (const kind of MEDIA_GROUPS) {
    const group = children.filter(item => item.kind === kind).sort(bySeq);
    const height = kind === "audio" ? media.audioH : media.visualH;
    group.forEach((item, index) => {
      const column = index % media.columns, row = Math.floor(index / media.columns);
      rects.set(item.id, { x: x + margin + column * (media.w + cardGap), y: rowTop + row * (height + cardGap), w: media.w, h: height });
    });
    if (group.length > 0) {
      rowTop += Math.ceil(group.length / media.columns) * (height + cardGap);
      mediaBottom = rowTop - cardGap;
    }
  }

  // Notes, texts and shapes: one column on the right.
  const sideX = x + margin + media.columns * media.w + (media.columns - 1) * cardGap + zoneGap;
  let sideTop = top;
  let sideBottom = top;
  for (const item of children.filter(candidate => candidate.kind === "note" || candidate.kind === "text" || candidate.kind === "shape").sort(bySeq)) {
    const height = item.kind === "note" ? side.noteH : side.lineH;
    rects.set(item.id, { x: sideX, y: sideTop, w: side.w, h: height });
    sideBottom = sideTop + height;
    sideTop += height + cardGap;
  }
  const bottom = Math.max(top - (beats.length > 0 ? zoneGap : 0), mediaBottom, sideBottom);
  return Math.max(minFrameHeight, bottom - y + margin);
}

/** "By scene": one row of frames, top-aligned at y = 0. */
export function layoutByScene(doc: Pick<PlanningBoardDocument, "items" | "arrows">, scenes: readonly BoardScene[],
  options: { showEmptyUnsorted?: boolean } = {}): StructuredLayout {
  const index = sceneIndex(scenes);
  const frames = doc.items.filter(item => item.kind === "scene_frame");
  const states = new Map(frames.map(frame => [frame.id, frameState(frame, index)]));
  const linked = frames.filter(frame => states.get(frame.id)?.state === "linked")
    .sort((a, b) => {
      const sa = states.get(a.id)!, sb = states.get(b.id)!;
      return (sa.state === "linked" && sb.state === "linked" ? sa.number - sb.number : 0) || a.seq - b.seq;
    });
  const drafts = frames.filter(frame => states.get(frame.id)?.state === "draft");
  const ordered = draftOrder(doc, drafts);
  const draftById = new Map(drafts.map(frame => [frame.id, frame]));
  const missing = frames.filter(frame => states.get(frame.id)?.state === "missing").sort(bySeq);
  const children = new Map<string, BoardItem[]>();
  const loose: BoardItem[] = [];
  for (const item of doc.items) {
    if (item.kind === "scene_frame") continue;
    if (item.parent && states.has(item.parent)) {
      const list = children.get(item.parent) ?? [];
      list.push(item);
      children.set(item.parent, list);
    } else loose.push(item);
  }

  const rects = new Map<string, BoardRect>();
  const placed: StructuredFrame[] = [];
  let x = 0;
  let draftsLabel: StructuredLayout["draftsLabel"] = null;
  const place = (id: string, section: StructuredFrame["section"], contents: readonly BoardItem[]) => {
    const height = layoutContents(contents, x, 0, rects);
    const rect = { x, y: 0, w: STRUCTURED.frameWidth, h: height };
    if (id !== UNSORTED_ID) rects.set(id, rect);
    placed.push({ id, rect, section });
    x += STRUCTURED.frameWidth + STRUCTURED.frameGap;
  };
  const startSection = () => { if (placed.length > 0) x += STRUCTURED.sectionGap - STRUCTURED.frameGap; };

  for (const frame of linked) place(frame.id, "linked", children.get(frame.id) ?? []);
  if (drafts.length > 0) {
    startSection();
    // The frame tops: the label is drawn above the frames' own name row.
    draftsLabel = { x, y: 0 };
    for (const id of ordered.order) place(id, "draft", children.get(draftById.get(id)!.id) ?? []);
  }
  if (missing.length > 0) {
    startSection();
    for (const frame of missing) place(frame.id, "missing", children.get(frame.id) ?? []);
  }
  if (loose.length > 0 || options.showEmptyUnsorted) {
    startSection();
    place(UNSORTED_ID, "unsorted", loose);
  }
  return { rects, frames: placed, draftsLabel, orderClear: ordered.clear };
}

// ---------- Editing in Structured ----------
// A card that changes scene in Structured also moves in Freeform, so the
// two layouts agree about where it belongs.

function overlapsAny(rect: BoardRect, others: readonly BoardRect[]) {
  return others.some(other => rect.x < other.x + other.w && other.x < rect.x + rect.w && rect.y < other.y + other.h && other.y < rect.y + rect.h);
}

/** A free spot inside a frame's Freeform rect: from its corner plus (24, 56), stepping 24 down and right. */
export function freeformSpotInFrame(frame: BoardItem, size: { w: number; h: number }, occupied: readonly BoardRect[]): BoardRect {
  let rect = { x: frame.rect.x + 24, y: frame.rect.y + 56, w: size.w, h: size.h };
  for (let step = 0; step < 10 && overlapsAny(rect, occupied); step += 1) rect = { ...rect, x: rect.x + 24, y: rect.y + 24 };
  return rect;
}

/** Below everything on the board, for a new card that belongs to no scene. */
export function freeformBelowAll(doc: Pick<PlanningBoardDocument, "items">, size: { w: number; h: number }): BoardRect {
  if (doc.items.length === 0) return { x: 0, y: 0, ...size };
  const left = Math.min(...doc.items.map(item => item.rect.x));
  const bottom = Math.max(...doc.items.map(item => item.rect.y + item.rect.h));
  return { x: left, y: bottom + 64, ...size };
}

/** Right of every frame, for a new Draft made in Structured. */
export function freeformAfterFrames(doc: Pick<PlanningBoardDocument, "items">, size: { w: number; h: number }): BoardRect {
  const frames = doc.items.filter(item => item.kind === "scene_frame");
  if (frames.length === 0) return { x: 0, y: 0, ...size };
  const right = Math.max(...frames.map(frame => frame.rect.x + frame.rect.w));
  const top = Math.min(...frames.map(frame => frame.rect.y));
  return { x: right + 144, y: top, ...size };
}

/** Where a card lands in Freeform when it joins `target` (a frame id, or Unsorted). */
export function freeformPlace(doc: Pick<PlanningBoardDocument, "items">, item: BoardItem, target: string, occupied: readonly BoardRect[]): BoardRect {
  if (target === UNSORTED_ID) {
    const old = item.parent ? doc.items.find(candidate => candidate.id === item.parent) : undefined;
    return old ? { ...item.rect, y: old.rect.y + old.rect.h + 32 } : item.rect;
  }
  const frame = doc.items.find(candidate => candidate.id === target)!;
  return freeformSpotInFrame(frame, item.rect, occupied);
}

/** Moves cards to another scene (or Unsorted) from Structured. Cards already there, and frames, stay. */
export function structuredMoveOps(doc: Pick<PlanningBoardDocument, "items">, ids: ReadonlySet<string>, target: string) {
  const frame = target === UNSORTED_ID ? null : doc.items.find(item => item.id === target && item.kind === "scene_frame");
  if (target !== UNSORTED_ID && !frame) return [];
  const parent = frame?.id ?? null;
  const moving = doc.items.filter(item => ids.has(item.id) && item.kind !== "scene_frame" && item.parent !== parent).sort(bySeq);
  const occupied = doc.items.filter(item => item.parent === parent && !ids.has(item.id)).map(item => item.rect);
  return moving.map(item => {
    const rect = freeformPlace(doc, item, target, occupied);
    occupied.push(rect);
    return { op: "put_item" as const, item: { ...item, parent, rect, z: frame ? Math.max(item.z, frame.z + 1) : item.z } };
  });
}

/** Places a new card made in Structured: in `target`'s Freeform rect, or below everything for Unsorted. */
export function structuredInsertItem(doc: Pick<PlanningBoardDocument, "items">, item: BoardItem, target: string): BoardItem {
  if (item.kind === "scene_frame") return { ...item, parent: null, rect: freeformAfterFrames(doc, item.rect) };
  const frame = target === UNSORTED_ID ? null : doc.items.find(candidate => candidate.id === target && candidate.kind === "scene_frame");
  if (!frame) return { ...item, parent: null, rect: freeformBelowAll(doc, item.rect) };
  const occupied = doc.items.filter(candidate => candidate.parent === frame.id).map(candidate => candidate.rect);
  return { ...item, parent: frame.id, rect: freeformSpotInFrame(frame, item.rect, occupied), z: Math.max(item.z, frame.z + 1) };
}
