import { sameSceneGroups } from "./boardArrows";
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
  /** Between the parts of one scene. */
  partGap: 48,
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
 * The order of Draft frames. Then arrows between two Drafts set it when they
 * form simple chains (at most one arrow in and one out, no cycle); each chain
 * takes the place of its first frame's creation order. Otherwise Drafts go
 * in creation order and the order is unclear. The parts of one scene count as
 * one Draft, placed where its first part is, and stay together in part order.
 * Same scene and Alternative arrows never make the order unclear.
 */
export function draftOrder(doc: Pick<PlanningBoardDocument, "items" | "arrows">, drafts: readonly BoardItem[]): DraftOrder {
  const draftIds = new Set(drafts.map(frame => frame.id));
  const parts = new Map<string, string[]>();
  const nodeOf = new Map<string, string>();
  for (const group of sameSceneGroups(doc)) {
    const members = group.filter(id => draftIds.has(id));
    if (members.length < 2) continue;
    parts.set(members[0], members);
    for (const id of members) nodeOf.set(id, members[0]);
  }
  const node = (id: string) => nodeOf.get(id) ?? id;
  const bySeq = [...drafts].filter(frame => node(frame.id) === frame.id).sort((a, b) => a.seq - b.seq);
  const ids = new Set(bySeq.map(frame => frame.id));
  const seen = new Set<string>();
  const links = doc.arrows.filter(arrow => arrow.kind === "then" && draftIds.has(arrow.from) && draftIds.has(arrow.to))
    .map(arrow => ({ from: node(arrow.from), to: node(arrow.to) }))
    .filter(link => {
      const key = link.from + ">" + link.to;
      if (link.from === link.to || !ids.has(link.from) || !ids.has(link.to) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const expand = (order: string[]) => order.flatMap(id => parts.get(id) ?? [id]);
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
  if (!clear) return { order: expand(bySeq.map(frame => frame.id)), clear: false };
  const order: string[] = [];
  for (const frame of bySeq) {
    if (previous.has(frame.id)) continue;
    for (let id: string | undefined = frame.id; id; id = next.get(id)) order.push(id);
  }
  return { order: expand(order), clear: true };
}

export type StructuredFrame = { id: string; rect: BoardRect; section: "linked" | "draft" | "missing" | "unsorted" };

/** Frames that are parts of one scene, side by side: the bar and words under them. */
export type StructuredPartGroup = { ids: string[]; rect: BoardRect };

export type StructuredLayout = {
  /** Every item's place, frames included. */
  rects: Map<string, BoardRect>;
  partGroups: StructuredPartGroup[];
  /** Frames left to right, with "Unsorted" last when it has cards (or when asked to show it empty). */
  frames: StructuredFrame[];
  /** Where the "Drafts" label sits, when there are Drafts. */
  draftsLabel: { x: number; y: number } | null;
  orderClear: boolean;
};

const MEDIA_GROUPS: readonly BoardItem["kind"][] = ["video", "image", "audio"];
const bySeq = (a: BoardItem, b: BoardItem) => a.seq - b.seq;
/** Inside a frame: the order set by reordering, then cards never reordered in creation order. */
export const byPlace = (a: BoardItem, b: BoardItem) => {
  const oa = a.order ?? null, ob = b.order ?? null;
  if (oa !== null && ob !== null && oa !== ob) return oa - ob;
  if (oa !== null && ob === null) return -1;
  if (oa === null && ob !== null) return 1;
  return a.seq - b.seq;
};

/** Lays out one frame's cards from its top-left corner; returns the frame's height. */
function layoutContents(children: readonly BoardItem[], x: number, y: number, rects: Map<string, BoardRect>): number {
  const { margin, header, zoneGap, cardGap, beat, media, side, minFrameHeight } = STRUCTURED;
  let top = y + header;
  const beats = children.filter(item => item.kind === "beat").sort(byPlace);
  beats.forEach((item, index) => {
    const column = index % beat.perRow, row = Math.floor(index / beat.perRow);
    rects.set(item.id, { x: x + margin + column * (beat.w + cardGap), y: top + row * (beat.h + cardGap), w: beat.w, h: beat.h });
  });
  if (beats.length > 0) top += Math.ceil(beats.length / beat.perRow) * (beat.h + cardGap) - cardGap + zoneGap;

  // Media: a three-column grid, each kind starting its own row.
  let mediaBottom = top;
  let rowTop = top;
  for (const kind of MEDIA_GROUPS) {
    const group = children.filter(item => item.kind === kind).sort(byPlace);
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
  for (const item of children.filter(candidate => candidate.kind === "note" || candidate.kind === "text" || candidate.kind === "shape").sort(byPlace)) {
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
  // A Same scene group with a linked part takes that scene's place; its Draft parts sit beside it, not among the Drafts.
  const groups = sameSceneGroups(doc);
  const partsOf = new Map<string, string[]>();
  const besideLinked = new Set<string>();
  for (const group of groups) {
    const anchor = group.find(id => states.get(id)?.state === "linked");
    if (!anchor) continue;
    const members = group.filter(id => id === anchor || states.get(id)?.state === "draft");
    if (members.length < 2) continue;
    partsOf.set(anchor, members);
    for (const id of members) if (id !== anchor) besideLinked.add(id);
  }
  const drafts = frames.filter(frame => states.get(frame.id)?.state === "draft" && !besideLinked.has(frame.id));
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
  let gap: number = STRUCTURED.frameGap;
  const place = (id: string, section: StructuredFrame["section"], contents: readonly BoardItem[], nextGap: number = STRUCTURED.frameGap) => {
    if (placed.length > 0) x += gap;
    const height = layoutContents(contents, x, 0, rects);
    const rect = { x, y: 0, w: STRUCTURED.frameWidth, h: height };
    if (id !== UNSORTED_ID) rects.set(id, rect);
    placed.push({ id, rect, section });
    x += STRUCTURED.frameWidth;
    gap = nextGap;
  };
  const startSection = () => { if (placed.length > 0) gap = STRUCTURED.sectionGap; };
  const partGroups: StructuredPartGroup[] = [];
  /** Places the frames in order; consecutive parts of one scene sit 48 apart. */
  const placeRun = (ids: readonly string[], section: (id: string) => StructuredFrame["section"]) => {
    const groupOf = new Map<string, number>();
    groups.forEach((group, index) => { for (const id of group) groupOf.set(id, index); });
    ids.forEach((id, index) => {
      const next = ids[index + 1];
      const together = next !== undefined && groupOf.has(id) && groupOf.get(id) === groupOf.get(next);
      place(id, section(id), children.get(id) ?? [], together ? STRUCTURED.partGap : STRUCTURED.frameGap);
    });
  };

  const linkedRun = linked.flatMap(frame => partsOf.get(frame.id) ?? [frame.id]);
  placeRun(linkedRun, id => states.get(id)?.state === "linked" ? "linked" : "draft");
  if (drafts.length > 0) {
    startSection();
    // The frame tops: the label is drawn above the frames' own name row.
    draftsLabel = { x: x + gap, y: 0 };
    placeRun(ordered.order.filter(id => draftById.has(id)), () => "draft");
  }
  for (const group of groups) {
    const shown = group.map(id => rects.get(id)).filter((rect): rect is BoardRect => !!rect);
    if (shown.length < 2) continue;
    // Only parts that ended up side by side form a visible group.
    const sorted = [...shown].sort((a, b) => a.x - b.x);
    const contiguous = sorted.every((rect, index) => index === 0 || Math.abs(rect.x - (sorted[index - 1].x + sorted[index - 1].w) - STRUCTURED.partGap) < 0.5);
    if (!contiguous) continue;
    const left = sorted[0].x, right = sorted[sorted.length - 1].x + sorted[sorted.length - 1].w;
    partGroups.push({ ids: group.filter(id => rects.has(id)), rect: { x: left, y: 0, w: right - left, h: Math.max(...sorted.map(rect => rect.h)) } });
  }
  if (missing.length > 0) {
    startSection();
    for (const frame of missing) place(frame.id, "missing", children.get(frame.id) ?? []);
  }
  if (loose.length > 0 || options.showEmptyUnsorted) {
    startSection();
    place(UNSORTED_ID, "unsorted", loose);
  }
  return { rects, frames: placed, partGroups, draftsLabel, orderClear: ordered.clear };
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

// ---------- "By kind" and "All media" ----------
// Views for looking and selecting: cards keep their scene, and dragging never moves them.

/** A surface holding one kind of card, with its name and count above it. */
export type StructuredBand = { id: string; title: string; count: number; rect: BoardRect };

export type BoardMediaFilter = "all" | "video" | "image" | "audio";

export const KIND_VIEW = {
  columns: 4,
  card: 240,
  gap: 16,
  padding: 16,
  bandGap: 112,
  heights: { video: 176, image: 176, audio: 72, text: 120 },
} as const;

const BANDS: readonly { id: "video" | "image" | "audio" | "text"; title: string; kinds: readonly BoardItem["kind"][] }[] = [
  { id: "video", title: "Video", kinds: ["video"] },
  { id: "image", title: "Images", kinds: ["image"] },
  { id: "audio", title: "Audio", kinds: ["audio"] },
  { id: "text", title: "Text", kinds: ["note", "text", "beat"] },
];

/** The scene a card belongs to, as a short chip: "Scene 3", "Draft" or "No scene". */
export function sceneChips(doc: Pick<PlanningBoardDocument, "items">, scenes: readonly BoardScene[]): Map<string, string> {
  const index = sceneIndex(scenes);
  const byId = new Map(doc.items.map(item => [item.id, item]));
  const chips = new Map<string, string>();
  for (const item of doc.items) {
    if (item.kind === "scene_frame") continue;
    const frame = item.parent ? byId.get(item.parent) : undefined;
    const state = frame ? frameState(frame, index) : null;
    chips.set(item.id, state?.state === "linked" ? "Scene " + state.number : state?.state === "draft" ? "Draft" : "No scene");
  }
  return chips;
}

/** Scene order: linked scenes by number, then Drafts, then scenes not in this branch, then cards in no scene. */
function sceneRank(doc: Pick<PlanningBoardDocument, "items">, scenes: readonly BoardScene[]) {
  const index = sceneIndex(scenes);
  const byId = new Map(doc.items.map(item => [item.id, item]));
  return (item: BoardItem): number => {
    const frame = item.parent ? byId.get(item.parent) : undefined;
    if (!frame) return 3e6;
    const state = frameState(frame, index);
    return state.state === "linked" ? state.number : state.state === "draft" ? 1e6 + frame.seq : 2e6 + frame.seq;
  };
}

function placeGrid(cards: readonly BoardItem[], x: number, y: number, height: number, rects: Map<string, BoardRect>): number {
  const { columns, card, gap } = KIND_VIEW;
  cards.forEach((item, index) => {
    const column = index % columns, row = Math.floor(index / columns);
    rects.set(item.id, { x: x + column * (card + gap), y: y + row * (height + gap), w: card, h: height });
  });
  const rows = Math.ceil(cards.length / columns);
  return rows * height + Math.max(0, rows - 1) * gap;
}

const BAND_WIDTH = KIND_VIEW.columns * KIND_VIEW.card + (KIND_VIEW.columns - 1) * KIND_VIEW.gap + 2 * KIND_VIEW.padding;

export type KindLayout = { rects: Map<string, BoardRect>; bands: StructuredBand[]; shown: Set<string> };

/** "By kind": one band per kind, stacked, each a four-column grid in scene order then arrival. Empty bands are left out. */
export function layoutByKind(doc: Pick<PlanningBoardDocument, "items">, scenes: readonly BoardScene[]): KindLayout {
  const rank = sceneRank(doc, scenes);
  const rects = new Map<string, BoardRect>();
  const bands: StructuredBand[] = [];
  let y = 0;
  for (const band of BANDS) {
    const cards = doc.items.filter(item => band.kinds.includes(item.kind)).sort((a, b) => rank(a) - rank(b) || a.seq - b.seq);
    if (cards.length === 0) continue;
    const height = placeGrid(cards, KIND_VIEW.padding, y + KIND_VIEW.padding, KIND_VIEW.heights[band.id], rects);
    const rect = { x: 0, y, w: BAND_WIDTH, h: height + 2 * KIND_VIEW.padding };
    bands.push({ id: band.id, title: band.title, count: cards.length, rect });
    y += rect.h + KIND_VIEW.bandGap;
  }
  return { rects, bands, shown: new Set(rects.keys()) };
}

/** "All media": one grid of media cards, newest first, optionally one kind only. */
export function layoutAllMedia(doc: Pick<PlanningBoardDocument, "items">, filter: BoardMediaFilter = "all"): KindLayout {
  const rects = new Map<string, BoardRect>();
  const cards = doc.items.filter(item => (item.kind === "video" || item.kind === "image" || item.kind === "audio")
    && (filter === "all" || item.kind === filter)).sort((a, b) => b.seq - a.seq);
  const { columns, card, gap, heights } = KIND_VIEW;
  // Visual cards share rows; audio keeps its own shorter height.
  cards.forEach((item, index) => {
    const column = index % columns, row = Math.floor(index / columns);
    rects.set(item.id, { x: column * (card + gap), y: row * (heights.video + gap), w: card, h: item.kind === "audio" ? heights.audio : heights.video });
  });
  return { rects, bands: [], shown: new Set(rects.keys()) };
}

// ---------- Reordering inside a frame ----------

/** The run a card is ordered within, in Structured: beats, each media kind, or the column of notes, texts and shapes. */
export function placeZone(kind: BoardItem["kind"]): string {
  return kind === "note" || kind === "text" || kind === "shape" ? "side" : kind;
}

/** The cards `id` is ordered among (itself left out), in their current order. */
export function zoneSiblings(doc: Pick<PlanningBoardDocument, "items">, id: string): BoardItem[] {
  const item = doc.items.find(candidate => candidate.id === id);
  if (!item || !item.parent) return [];
  const zone = placeZone(item.kind);
  return doc.items.filter(other => other.id !== id && other.parent === item.parent && placeZone(other.kind) === zone).sort(byPlace);
}

/** Where a card dropped at `point` lands among its siblings, read row by row. */
export function reorderIndex(siblings: readonly BoardRect[], point: { x: number; y: number }): number {
  return siblings.filter(rect => {
    const cx = rect.x + rect.w / 2;
    if (point.y > rect.y + rect.h) return true;
    if (point.y < rect.y) return false;
    return cx < point.x;
  }).length;
}

/** Moves a card to `index` among its siblings: every card in the run gets its place, so the order is written whole. */
export function reorderOps(doc: Pick<PlanningBoardDocument, "items">, id: string, index: number) {
  const item = doc.items.find(candidate => candidate.id === id);
  if (!item || !item.parent) return [];
  const siblings = zoneSiblings(doc, id);
  const run = [...siblings.slice(0, index), item, ...siblings.slice(index)];
  return run.flatMap((card, place) => (card.order ?? null) === place ? [] : [{ op: "put_item" as const, item: { ...card, order: place } }]);
}
