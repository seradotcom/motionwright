import { isBoardEdit, type AssistantBoardEditOp, type AssistantBoardProposal, type AssistantBoardTarget } from "../assistantExchange";
import { relationBlock, RELATION_NAMES } from "./boardArrows";
import { plural } from "./BoardCard";
import { applyBoardOps, createBoardItem, DEFAULT_ITEM_SIZE, newBoardId } from "./boardModel";
import { draftOrder } from "./boardStructured";
import { sceneIndex, type BoardScene } from "./boardScenes";
import { rectsIntersect, type BoardPoint } from "./boardViewport";
import type { BoardArrow, BoardItem, BoardOp, BoardRect, PlanningBoardDocument } from "./planningBoardContract";

/**
 * One agent turn on the board: a checked board proposal becomes one batch of
 * ops. The agent never sends positions, so everything is placed here: new
 * frames to the right of the frame they follow, cards stacked inside their
 * frame, loose cards in a column beside where the person asked. Nothing new
 * lands on top of something already there.
 */

export const AGENT_TURN_LABEL = "Agent turn";
const FRAME_GAP = 144;
const PAD = 24;
const HEADER = 56;
const CARD_GAP = 16;
const COLUMN = 288;
/** Marked cards are this much taller, so the word "Agent" at their foot never covers their text. */
const MARK_ROOM = 20;

type AddItem = Extract<AssistantBoardProposal["ops"][number], { op: "add_item" }>;
const markedSize = (kind: AddItem["kind"]) => ({ w: DEFAULT_ITEM_SIZE[kind].w, h: DEFAULT_ITEM_SIZE[kind].h + MARK_ROOM });

/** Why an agent's edit waits for the person instead of landing. */
export type BoardReviewReason = "remove" | "replace" | "linked" | "many_frames";
/** An edit held back for the person: what it changes, from what to what. */
export type BoardReviewChange = {
  key: string;
  /** With every id resolved: refs to frames this turn made are their new ids. */
  op: AssistantBoardEditOp;
  /** "Note", "Frame", "Arrow"… */
  what: string;
  before: string;
  /** Empty for a removal. */
  after: string;
  reason: BoardReviewReason;
  state: "pending" | "applied" | "discarded";
  /** What else goes with it, for a frame's removal: "Its 2 cards stay on the board. 1 arrow goes with it." */
  note?: string;
};

export type BoardAgentTurn = {
  ops: BoardOp[];
  /** Everything the turn created or changed, to select after it lands. */
  created: string[];
  counts: { frames: number; notes: number; text: number; beats: number; arrows: number; changed: number; removed: number };
  /** Edits that wait for the person. */
  review: BoardReviewChange[];
  /** Edits not applied because what they name changed after the agent read it. */
  changedSince: number;
  /** Edits the board refused, such as a relation two linked scenes cannot have. */
  refused: number;
  /** Frames that could not hold every card meant for them: those cards sit beside the frame instead. */
  outside: { frame: string; count: number }[];
  /** A turn with no ops answers in words: the agent's rationale is its answer. Null when the turn changes the board. */
  answer: string | null;
};

const pairOf = (a: string, b: string) => a < b ? a + "\u0000" + b : b + "\u0000" + a;

/** What the live board can be named by: its frames, its other items and arrows, and the frame pairs already joined. */
export function liveBoardTarget(doc: Pick<PlanningBoardDocument, "items" | "arrows">, source: Record<string, unknown>): AssistantBoardTarget {
  return {
    source,
    frameIds: new Set(doc.items.filter(item => item.kind === "scene_frame").map(item => item.id)),
    otherIds: new Set([...doc.items.filter(item => item.kind !== "scene_frame").map(item => item.id), ...doc.arrows.map(arrow => arrow.id)]),
    pairs: new Set(doc.arrows.map(arrow => pairOf(arrow.from, arrow.to))),
    live: true,
    kinds: new Map([
      ...doc.items.map(item => [item.id, item.kind === "scene_frame" ? (item.scene_id ? "linked_frame" : "frame") : item.kind] as [string, string]),
      ...doc.arrows.map(arrow => [arrow.id, "arrow"] as [string, string]),
    ]),
    arrowPairs: new Map(doc.arrows.map(arrow => [arrow.id, pairOf(arrow.from, arrow.to)])),
  };
}

/** The frame a new frame follows when the agent names none: the last of the film, then of the Drafts' order. */
function lastFrame(doc: Pick<PlanningBoardDocument, "items" | "arrows">, scenes: readonly BoardScene[]): BoardItem | null {
  const index = sceneIndex(scenes);
  const frames = doc.items.filter(item => item.kind === "scene_frame");
  const drafts = frames.filter(frame => frame.scene_id === null);
  const order = draftOrder(doc, drafts);
  if (drafts.length && order.clear) return frames.find(frame => frame.id === order.order.at(-1)) ?? null;
  const linked = frames.filter(frame => frame.scene_id !== null && index.has(frame.scene_id))
    .sort((a, b) => index.get(a.scene_id!)!.number - index.get(b.scene_id!)!.number);
  return linked.at(-1) ?? [...frames].sort((a, b) => a.seq - b.seq).at(-1) ?? null;
}

export type BoardAgentTurnOptions = {
  /** The person approved these edits: nothing is held back. */
  reviewed?: boolean;
  /** Whether what an edit names changed after the agent read it. */
  changedSince?: (op: AssistantBoardEditOp) => boolean;
  /** Asset names by id, so a review row names the file it would remove. */
  assets?: ReadonlyMap<string, string>;
};

export function boardAgentTurn(doc: PlanningBoardDocument, proposal: AssistantBoardProposal, scenes: readonly BoardScene[],
  anchor: BoardPoint | null, options: BoardAgentTurnOptions = {}): BoardAgentTurn {
  const occupied: BoardRect[] = doc.items.map(item => item.rect);
  const free = (rect: BoardRect, ignore: readonly BoardRect[] = []) =>
    !occupied.some(other => !ignore.includes(other) && rectsIntersect(rect, other));
  const byId = new Map(doc.items.map(item => [item.id, item]));
  const refs = new Map<string, BoardItem>();
  const frameOf = (name: string | null) => name === null ? null : refs.get(name) ?? byId.get(name) ?? null;
  let seq = doc.next_seq;
  const topZ = doc.items.reduce((top, item) => Math.max(top, item.z), 0);
  const counts = { frames: 0, notes: 0, text: 0, beats: 0, arrows: 0, changed: 0, removed: 0 };
  const created: string[] = [];
  const newFrames: BoardItem[] = [];
  const newCards: BoardItem[] = [];
  const arrows: BoardOp[] = [];
  let previous = lastFrame(doc, scenes);

  for (const op of proposal.ops) {
    if (op.op !== "add_frame") continue;
    const after = frameOf(op.after) ?? previous;
    const size = DEFAULT_ITEM_SIZE.scene_frame;
    let rect: BoardRect = after ? { x: after.rect.x + after.rect.w + FRAME_GAP, y: after.rect.y, ...size }
      : { x: Math.round(anchor?.x ?? 0), y: Math.round(anchor?.y ?? 0), ...size };
    for (let tries = 0; tries < 500 && !free(rect); tries += 1) rect = { ...rect, x: rect.x + size.w + FRAME_GAP };
    const frame: BoardItem = { ...createBoardItem("scene_frame", { ...rect, seq: seq++, text: op.name }), made_by: "agent" };
    occupied.push(frame.rect);
    refs.set(op.ref, frame);
    newFrames.push(frame);
    created.push(frame.id);
    counts.frames += 1;
    previous = frame;
  }

  // Cards for each frame go in two columns below what the frame already holds; the frame grows when the space below it is free.
  const grown = new Map<string, BoardItem>();
  const cardsFor = new Map<string | null, typeof proposal.ops>();
  for (const op of proposal.ops) if (op.op === "add_item") {
    const frame = frameOf(op.parent);
    const key = frame?.id ?? null;
    cardsFor.set(key, [...(cardsFor.get(key) ?? []), op]);
  }
  const outside: BoardAgentTurn["outside"] = [];
  /** A free spot near `start`: to the right first, then a row further down. */
  const nearby = (start: BoardPoint, size: { w: number; h: number }) => {
    for (let row = 0; row < 40; row += 1) for (let column = 0; column < 12; column += 1) {
      const rect = { x: Math.round(start.x + column * (COLUMN + CARD_GAP)), y: Math.round(start.y + row * (size.h + CARD_GAP)), ...size };
      if (free(rect)) return rect;
    }
    return { x: Math.round(start.x), y: Math.round(start.y), ...size };
  };
  /** The free spot nearest to `start`, on any side: answers to a pinned question land by the pin. */
  const closest = (start: BoardPoint, size: { w: number; h: number }) => {
    let best: BoardRect | null = null, bestDistance = Infinity;
    for (let row = -12; row <= 40; row += 1) for (let column = -8; column <= 12; column += 1) {
      const rect = { x: Math.round(start.x + column * (COLUMN + CARD_GAP)), y: Math.round(start.y + row * (size.h + CARD_GAP)), ...size };
      const distance = Math.hypot(rect.x + rect.w / 2 - start.x, rect.y + rect.h / 2 - start.y);
      if (distance < bestDistance && free(rect)) { best = rect; bestDistance = distance; }
    }
    return best ?? nearby(start, size);
  };
  const place = (op: AddItem, rect: BoardRect, parent: BoardItem | null) => {
    const card: BoardItem = {
      ...createBoardItem(op.kind, { ...rect, seq: seq++, text: op.text, detail: op.detail, parent: parent?.id ?? null, z: parent ? parent.z + 1 : topZ + 1 }),
      made_by: "agent",
    };
    occupied.push(card.rect);
    refs.set(op.ref, card);
    newCards.push(card);
    created.push(card.id);
    if (op.kind === "note") counts.notes += 1; else if (op.kind === "text") counts.text += 1; else counts.beats += 1;
  };
  const loose: typeof proposal.ops = [...(cardsFor.get(null) ?? [])];
  for (const [frameId, ops] of cardsFor) {
    if (frameId === null) continue;
    const frame = newFrames.find(item => item.id === frameId) ?? byId.get(frameId)!;
    const children = doc.items.filter(item => item.parent === frameId).map(item => item.rect)
      .concat(newCards.filter(card => card.parent === frameId).map(card => card.rect));
    let top = Math.max(frame.rect.y + HEADER, ...children.map(rect => rect.y + rect.h + CARD_GAP));
    const columns = Math.max(1, Math.floor((frame.rect.w - PAD * 2 + CARD_GAP) / (COLUMN + CARD_GAP)));
    const rects: BoardRect[] = [];
    let row: BoardRect[] = [];
    for (const op of ops as AddItem[]) {
      const size = markedSize(op.kind);
      if (row.length === columns) { top = Math.max(...row.map(rect => rect.y + rect.h)) + CARD_GAP; row = []; }
      const rect = { x: frame.rect.x + PAD + row.length * (COLUMN + CARD_GAP), y: top, ...size };
      row.push(rect);
      rects.push(rect);
    }
    const bottom = Math.max(...rects.map(rect => rect.y + rect.h)) + PAD;
    const needed = Math.max(frame.rect.h, bottom - frame.rect.y);
    const extension = { x: frame.rect.x, y: frame.rect.y + frame.rect.h, w: frame.rect.w, h: needed - frame.rect.h };
    const isNew = newFrames.includes(frame);
    if (needed > frame.rect.h && !(extension.h > 0 && !free(extension, children))) {
      const bigger = { ...frame, rect: { ...frame.rect, h: needed } };
      if (isNew) newFrames[newFrames.indexOf(frame)] = bigger; else grown.set(frameId, bigger);
      const index = occupied.indexOf(frame.rect);
      if (index >= 0) occupied[index] = bigger.rect;
      for (const [ref, item] of refs) if (item === frame) refs.set(ref, bigger);
      ops.forEach((op, at) => place(op as never, rects[at], bigger));
    } else if (needed <= frame.rect.h) {
      ops.forEach((op, at) => place(op as never, rects[at], frame));
    } else {
      // No room to grow: the cards that fit go in, the rest sit just below the frame rather than cover what is there.
      const limit = frame.rect.y + frame.rect.h - PAD;
      const left: AddItem[] = [];
      (ops as AddItem[]).forEach((op, at) => {
        if (rects[at].y + rects[at].h <= limit && free(rects[at], [...children, frame.rect])) place(op, rects[at], frame);
        else left.push(op);
      });
      for (const op of left) place(op, nearby({ x: frame.rect.x, y: frame.rect.y + frame.rect.h + CARD_GAP * 2 }, markedSize(op.kind)), null);
      if (left.length) outside.push({ frame: frame.text || "Untitled scene", count: left.length });
    }
  }
  if (loose.length) {
    const start = anchor ?? { x: Math.min(0, ...doc.items.map(item => item.rect.x)), y: Math.max(0, ...occupied.map(rect => rect.y + rect.h)) + 64 };
    let x = Math.round(start.x + PAD);
    let y = Math.round(start.y);
    for (const op of loose as AddItem[]) {
      const size = markedSize(op.kind);
      let rect = { x, y, ...size };
      if (anchor) rect = closest({ x, y }, size);
      else for (let tries = 0; tries < 200 && !free(rect); tries += 1) rect = { ...rect, x: rect.x + COLUMN + CARD_GAP };
      place(op, rect, null);
      x = rect.x;
      y = rect.y + rect.h + CARD_GAP;
    }
  }

  for (const op of proposal.ops) {
    if (op.op !== "add_arrow") continue;
    const from = frameOf(op.from), to = frameOf(op.to);
    if (!from || !to) continue;
    const id = newBoardId();
    arrows.push({ op: "put_arrow", arrow: { id, from: from.id, to: to.id, kind: op.kind, label: op.label } });
    counts.arrows += 1;
  }

  const ops: BoardOp[] = [
    ...newFrames.map(item => ({ op: "put_item", item }) as BoardOp),
    ...[...grown.values()].map(item => ({ op: "put_item", item }) as BoardOp),
    ...newCards.map(item => ({ op: "put_item", item }) as BoardOp),
    ...arrows,
  ];

  // Edits: the safe ones land in the same batch, after what the turn added; the rest wait for the person.
  const edits = proposal.ops.filter(isBoardEdit).map(op => resolveRefs(op, refs));
  const changedSince = options.changedSince ? edits.filter(options.changedSince).length : 0;
  const current = options.changedSince ? edits.filter(op => !options.changedSince!(op)) : edits;
  const review = options.reviewed ? [] : classify(doc, current, scenes, options.assets);
  const held = new Set(review.map(change => change.op));
  let working = ops.length ? applyBoardOps(doc, { project_id: doc.project_id, expected_board_revision: doc.board_revision, ops }) : doc;
  let refused = 0;
  for (const op of current) {
    if (held.has(op)) continue;
    const editOps = editToOps(working, op, scenes);
    if (!editOps) { refused += 1; continue; }
    try {
      working = applyBoardOps(working, { project_id: working.project_id, expected_board_revision: working.board_revision, ops: editOps });
    } catch { refused += 1; continue; }
    ops.push(...editOps);
    if (op.op === "remove_item" || op.op === "remove_arrow") counts.removed += 1;
    else { counts.changed += 1; created.push(op.id); }
  }
  const answer = proposal.ops.length === 0 && !proposal.gone && !proposal.skipped ? proposal.rationale : null;
  return { ops, created, counts, outside, review, changedSince, refused, answer };
}

/** An edit naming a frame this turn made by its ref names it by its new id. */
function resolveRefs(op: AssistantBoardEditOp, refs: ReadonlyMap<string, BoardItem>): AssistantBoardEditOp {
  if (op.op === "move_to_frame" && op.frame !== null && refs.has(op.frame)) return { ...op, frame: refs.get(op.frame)!.id };
  return op;
}

const KIND_WORDS: Record<BoardItem["kind"], string> = {
  scene_frame: "Frame", note: "Note", text: "Text", beat: "Beat", image: "Image", video: "Video", audio: "Audio", shape: "Shape",
};
const frameName = (frame: BoardItem | undefined, scenes: ReadonlyMap<string, { name: string }>) =>
  !frame ? "Not in a scene" : (frame.scene_id ? scenes.get(frame.scene_id)?.name || frame.text : frame.text) || "Untitled scene";
/** What a card is called in a review row: its words, a media file's name, or what it is when it has neither. */
function itemName(item: BoardItem, assets: ReadonlyMap<string, string>): string {
  if (item.kind === "image" || item.kind === "video" || item.kind === "audio")
    return item.text || (item.asset_id ? assets.get(item.asset_id) : undefined) || "File not in this project";
  if (item.text.trim()) return item.text;
  return item.kind === "shape" ? "Shape with no text" : item.kind === "beat" ? "Untitled beat" : "Empty " + KIND_WORDS[item.kind].toLowerCase();
}
const arrowWords = (arrow: Pick<BoardArrow, "kind" | "label">) => RELATION_NAMES[arrow.kind] + (arrow.label ? ": " + arrow.label : "");

/**
 * Which edits wait for the person: removing anything, replacing text the
 * person wrote, touching a frame linked to a scene of the film, and every
 * frame edit once a turn changes more than 3 existing frames.
 */
export function classify(doc: Pick<PlanningBoardDocument, "items" | "arrows">, edits: readonly AssistantBoardEditOp[], scenes: readonly BoardScene[],
  assets: ReadonlyMap<string, string> = new Map()): BoardReviewChange[] {
  const items = new Map(doc.items.map(item => [item.id, item]));
  const arrows = new Map(doc.arrows.map(arrow => [arrow.id, arrow]));
  const sceneNames = new Map(scenes.map(scene => [scene.id, scene]));
  const linked = (id: string | null | undefined) => !!id && !!items.get(id)?.scene_id;
  const framesOf = (op: AssistantBoardEditOp): string[] => {
    if (op.op === "set_text") return items.get(op.id)?.kind === "scene_frame" ? [op.id] : [];
    if (op.op === "move_to_frame") return [items.get(op.id)?.parent ?? null, op.frame].filter((id): id is string => !!id && items.has(id));
    return [];
  };
  const reasons = new Map<AssistantBoardEditOp, BoardReviewReason>();
  for (const op of edits) {
    if (op.op === "remove_item" || op.op === "remove_arrow") { reasons.set(op, "remove"); continue; }
    if (framesOf(op).some(linked)) { reasons.set(op, "linked"); continue; }
    if (op.op === "set_arrow") {
      // Arrows carry no maker, so their words are the person's.
      const arrow = arrows.get(op.id);
      if (arrow && (linked(arrow.from) || linked(arrow.to))) reasons.set(op, "linked");
      else if (arrow && op.label !== null && op.label !== undefined && arrow.label.trim() !== "" && op.label !== arrow.label) reasons.set(op, "replace");
      continue;
    }
    if (op.op === "set_text") {
      const item = items.get(op.id);
      const replaces = (now: string, next: string | null) => next !== null && now.trim() !== "" && now !== next;
      if (item && item.made_by !== "agent" && (replaces(item.text, op.text) || replaces(item.detail, op.detail))) reasons.set(op, "replace");
    }
  }
  const touched = new Set(edits.filter(op => !reasons.has(op)).flatMap(framesOf));
  if (touched.size > 3) for (const op of edits) if (!reasons.has(op) && framesOf(op).length) reasons.set(op, "many_frames");
  return edits.flatMap((op, index) => {
    const reason = reasons.get(op);
    if (!reason) return [];
    const base = { key: index + ":" + op.op + ":" + op.id, op, reason, state: "pending" as const };
    if (op.op === "remove_arrow" || op.op === "set_arrow") {
      const arrow = arrows.get(op.id);
      const ends = arrow ? frameName(items.get(arrow.from), sceneNames) + " to " + frameName(items.get(arrow.to), sceneNames) : "Arrow";
      if (op.op === "remove_arrow") return [{ ...base, what: "Arrow", before: ends + (arrow ? ", " + arrowWords(arrow) : ""), after: "" }];
      return [{ ...base, what: "Arrow, " + ends, before: arrow ? arrowWords(arrow) : "",
        after: arrowWords({ kind: op.kind ?? arrow?.kind ?? "then", label: op.label ?? arrow?.label ?? "" }) }];
    }
    const item = items.get(op.id);
    const what = item ? KIND_WORDS[item.kind] : "Card";
    const name = !item ? "" : item.kind === "scene_frame" ? frameName(item, sceneNames) : itemName(item, assets);
    if (op.op === "remove_item") {
      if (item?.kind !== "scene_frame") return [{ ...base, what, before: name, after: "" }];
      const cards = doc.items.filter(other => other.parent === item.id).length;
      const lines = doc.arrows.filter(arrow => arrow.from === item.id || arrow.to === item.id).length;
      const note = [cards ? (cards === 1 ? "Its card stays on the board." : "Its " + cards + " cards stay on the board.") : "",
        lines ? plural(lines, "arrow") + (lines === 1 ? " goes" : " go") + " with it." : ""].filter(Boolean).join(" ");
      return [{ ...base, what, before: name, after: "", ...(note ? { note } : {}) }];
    }
    if (op.op === "move_to_frame") return [{ ...base, what: what + (name ? ", " + name : ""),
      before: frameName(items.get(item?.parent ?? ""), sceneNames), after: frameName(items.get(op.frame ?? ""), sceneNames) }];
    const detail = op.detail !== null && op.detail !== item?.detail;
    return [{ ...base, what, before: name + (detail && item?.detail ? "\n" + item.detail : ""), after: op.text + (detail && op.detail ? "\n" + op.detail : "") }];
  });
}

/** The board ops for one edit, on the board as it is now; null when it cannot be done. */
function editToOps(doc: PlanningBoardDocument, op: AssistantBoardEditOp, scenes: readonly BoardScene[]): BoardOp[] | null {
  void scenes;
  const items = new Map(doc.items.map(item => [item.id, item]));
  if (op.op === "remove_item") {
    const item = items.get(op.id);
    if (!item || (item.kind === "scene_frame" && item.scene_id)) return null;
    return [{ op: "remove_item", id: op.id }];
  }
  if (op.op === "remove_arrow") return doc.arrows.some(arrow => arrow.id === op.id) ? [{ op: "remove_arrow", id: op.id }] : null;
  if (op.op === "set_arrow") {
    const arrow = doc.arrows.find(candidate => candidate.id === op.id);
    if (!arrow) return null;
    if (op.kind && relationBlock(doc, arrow.id, op.kind)) return null;
    return [{ op: "put_arrow", arrow: { ...arrow, kind: op.kind ?? arrow.kind, label: op.label ?? arrow.label } }];
  }
  if (op.op === "set_text") {
    const item = items.get(op.id);
    if (!item) return null;
    return [{ op: "put_item", item: { ...item, text: op.text, detail: op.detail ?? item.detail } }];
  }
  const card = items.get(op.id);
  if (!card || card.kind === "scene_frame") return null;
  if (op.frame === card.parent) return [];
  const others = doc.items.filter(item => item.id !== card.id);
  const free = (rect: BoardRect, ignore?: BoardRect) => !others.some(other => other.rect !== ignore && rectsIntersect(rect, other.rect));
  const size = { w: card.rect.w, h: card.rect.h };
  if (op.frame === null) {
    // Out of its frame, to the nearest free spot beside it.
    for (let ring = 1; ring < 40; ring += 1) for (const [dx, dy] of [[0, 1], [1, 0], [0, -1], [-1, 0], [1, 1], [-1, 1]]) {
      const rect = { x: Math.round(card.rect.x + dx * ring * (size.w + CARD_GAP)), y: Math.round(card.rect.y + dy * ring * (size.h + CARD_GAP)), ...size };
      if (free(rect)) return [{ op: "put_item", item: { ...card, parent: null, rect } }];
    }
    return null;
  }
  const frame = items.get(op.frame);
  if (!frame || frame.kind !== "scene_frame") return null;
  const columns = Math.max(1, Math.floor((frame.rect.w - PAD * 2 + CARD_GAP) / (COLUMN + CARD_GAP)));
  for (let row = 0; row < 40; row += 1) for (let column = 0; column < columns; column += 1) {
    const rect = { x: frame.rect.x + PAD + column * (COLUMN + CARD_GAP), y: frame.rect.y + HEADER + row * (size.h + CARD_GAP), ...size };
    if (rect.y + rect.h > frame.rect.y + frame.rect.h - PAD) {
      // No room left inside: the frame grows when the space below it is free.
      const extension = { x: frame.rect.x, y: frame.rect.y + frame.rect.h, w: frame.rect.w, h: rect.y + rect.h + PAD - frame.rect.y - frame.rect.h };
      if (!free(extension, frame.rect)) return null;
      return [{ op: "put_item", item: { ...frame, rect: { ...frame.rect, h: frame.rect.h + extension.h } } },
        { op: "put_item", item: { ...card, parent: frame.id, rect, z: Math.max(card.z, frame.z + 1) } }];
    }
    if (free(rect, frame.rect)) return [{ op: "put_item", item: { ...card, parent: frame.id, rect, z: Math.max(card.z, frame.z + 1) } }];
  }
  return null;
}

/** "Codex added 3 draft scenes and 5 notes", "Codex changed 2 items. 1 change waits for your review." */
export function agentTurnMessage(client: string, counts: Partial<BoardAgentTurn["counts"]> & Pick<BoardAgentTurn["counts"], "frames" | "notes" | "text" | "beats" | "arrows">,
  outside: BoardAgentTurn["outside"] = [], waiting = 0): string {
  const added = agentAddedList(counts);
  const edits = [counts.changed ? "changed " + plural(counts.changed, "item") : "", counts.removed ? "removed " + plural(counts.removed, "item") : ""].filter(Boolean);
  const misfits = outside.map(entry => " " + plural(entry.count, "card") + " did" + " not fit in " + entry.frame + ".");
  const review = waiting ? " " + plural(waiting, "change") + (waiting === 1 ? " waits" : " wait") + " for your review." : "";
  if (!added && edits.length === 0) return client + (waiting ? " suggested " + plural(waiting, "change") + " for your review." : " added nothing new");
  const actions = [added ? "added " + added : "", ...edits].filter(Boolean);
  const said = client + " " + (actions.length === 1 ? actions[0] : actions.slice(0, -1).join(", ") + " and " + actions.at(-1));
  return said + (misfits.length || review ? "." + misfits.join("") + review : "");
}

function agentAddedList(counts: Pick<BoardAgentTurn["counts"], "frames" | "notes" | "text" | "beats" | "arrows">): string {
  const parts = [
    counts.frames ? plural(counts.frames, "draft scene") : "",
    counts.notes ? plural(counts.notes, "note") : "",
    counts.text ? plural(counts.text, "text block") : "",
    counts.beats ? plural(counts.beats, "beat") : "",
    counts.arrows ? plural(counts.arrows, "arrow") : "",
  ].filter(Boolean);
  return parts.length === 0 ? "" : parts.length === 1 ? parts[0] : parts.slice(0, -1).join(", ") + " and " + parts.at(-1);
}
