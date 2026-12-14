import type { AssistantBoardProposal, AssistantBoardTarget } from "../assistantExchange";
import { plural } from "./BoardCard";
import { createBoardItem, DEFAULT_ITEM_SIZE, newBoardId } from "./boardModel";
import { draftOrder } from "./boardStructured";
import { sceneIndex, type BoardScene } from "./boardScenes";
import { rectsIntersect, type BoardPoint } from "./boardViewport";
import type { BoardItem, BoardOp, BoardRect, PlanningBoardDocument } from "./planningBoardContract";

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

export type BoardAgentTurn = {
  ops: BoardOp[];
  /** Everything the turn created, to select after it lands. */
  created: string[];
  counts: { frames: number; notes: number; text: number; beats: number; arrows: number };
  /** Frames that could not hold every card meant for them: those cards sit beside the frame instead. */
  outside: { frame: string; count: number }[];
};

/** What the live board can be named by: its frames, its other items and arrows, and the frame pairs already joined. */
export function liveBoardTarget(doc: Pick<PlanningBoardDocument, "items" | "arrows">, source: Record<string, unknown>): AssistantBoardTarget {
  return {
    source,
    frameIds: new Set(doc.items.filter(item => item.kind === "scene_frame").map(item => item.id)),
    otherIds: new Set([...doc.items.filter(item => item.kind !== "scene_frame").map(item => item.id), ...doc.arrows.map(arrow => arrow.id)]),
    pairs: new Set(doc.arrows.map(arrow => arrow.from < arrow.to ? arrow.from + "\u0000" + arrow.to : arrow.to + "\u0000" + arrow.from)),
    live: true,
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

export function boardAgentTurn(doc: PlanningBoardDocument, proposal: AssistantBoardProposal, scenes: readonly BoardScene[],
  anchor: BoardPoint | null): BoardAgentTurn {
  const occupied: BoardRect[] = doc.items.map(item => item.rect);
  const free = (rect: BoardRect, ignore: readonly BoardRect[] = []) =>
    !occupied.some(other => !ignore.includes(other) && rectsIntersect(rect, other));
  const byId = new Map(doc.items.map(item => [item.id, item]));
  const refs = new Map<string, BoardItem>();
  const frameOf = (name: string | null) => name === null ? null : refs.get(name) ?? byId.get(name) ?? null;
  let seq = doc.next_seq;
  const topZ = doc.items.reduce((top, item) => Math.max(top, item.z), 0);
  const counts = { frames: 0, notes: 0, text: 0, beats: 0, arrows: 0 };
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
  return { ops, created, counts, outside };
}

/** "Codex added 3 draft scenes and 5 notes". */
export function agentTurnMessage(client: string, counts: BoardAgentTurn["counts"], outside: BoardAgentTurn["outside"] = []): string {
  const parts = [
    counts.frames ? plural(counts.frames, "draft scene") : "",
    counts.notes ? plural(counts.notes, "note") : "",
    counts.text ? plural(counts.text, "text block") : "",
    counts.beats ? plural(counts.beats, "beat") : "",
    counts.arrows ? plural(counts.arrows, "arrow") : "",
  ].filter(Boolean);
  if (parts.length === 0) return client + " added nothing new";
  const list = parts.length === 1 ? parts[0] : parts.slice(0, -1).join(", ") + " and " + parts.at(-1);
  const misfits = outside.map(entry => " " + plural(entry.count, "card") + " did" + " not fit in " + entry.frame + ".");
  return client + " added " + list + (misfits.length ? "." + misfits.join("") : "");
}
