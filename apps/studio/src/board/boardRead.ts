import type { Asset } from "../types";
import { draftOrder } from "./boardStructured";
import { frameState, sceneIndex, type BoardScene } from "./boardScenes";
import type { BoardArrowKind, BoardItem, BoardItemKind, PlanningBoardDocument } from "./planningBoardContract";

/**
 * What "Read board" and "Read selection" send: the board as frames with their
 * cards, the loose cards and the arrows between frames. No positions, sizes
 * or colours travel; the agent answers in terms of these ids.
 */

export const MAX_BOARD_READ_ITEMS = 200;
export const MAX_BOARD_READ_BYTES = 96 * 1024;
export const BOARD_READ_TOO_LARGE = "Too much to read at once. Select part of the board.";
export const BOARD_READ_EMPTY = "Nothing on the board to read yet.";

export type BoardReadItem = {
  id: string; kind: Exclude<BoardItemKind, "scene_frame">; text: string; detail: string;
  asset: { id: string; name: string; kind: string } | null;
  /** Media without a "What this is" line: nothing about it is known beyond its file. */
  described: boolean;
};
export type BoardReadFrame = {
  id: string; state: "linked" | "draft" | "not_in_branch"; scene_id: string | null; name: string; items: BoardReadItem[];
};
export type BoardReadArrow = { id: string; kind: BoardArrowKind; label: string; from: string; to: string };
export type BoardRead = {
  scope: "board" | "selection";
  board: { frames: BoardReadFrame[]; loose: BoardReadItem[]; arrows: BoardReadArrow[]; order: string[] | "unclear" };
  /** Frames and cards it holds, for the summary line. */
  count: number;
};

const isMedia = (kind: BoardItemKind) => kind === "image" || kind === "video" || kind === "audio";

function readItem(item: BoardItem, assets: ReadonlyMap<string, Asset>): BoardReadItem {
  const asset = item.asset_id ? assets.get(item.asset_id) : undefined;
  return {
    id: item.id, kind: item.kind as BoardReadItem["kind"], text: item.text, detail: item.detail,
    asset: item.asset_id ? { id: item.asset_id, name: asset?.name ?? "Missing media", kind: item.kind } : null,
    described: !isMedia(item.kind) || item.text.trim().length > 0,
  };
}

/**
 * The board, or the selected part of it, as the agent reads it. A selected
 * frame brings all its cards; a selected card brings its frame with only the
 * selected cards. Arrows travel when both their frames do. Returns an error
 * message instead when there is nothing to read or too much.
 */
export function readBoard(doc: Pick<PlanningBoardDocument, "items" | "arrows">, selection: ReadonlySet<string> | null,
  projectScenes: readonly BoardScene[], assets: readonly Asset[]): BoardRead | { error: string } {
  const scenes = sceneIndex(projectScenes);
  const assetById = new Map(assets.map(asset => [asset.id, asset]));
  const frames = doc.items.filter(item => item.kind === "scene_frame");
  const cards = doc.items.filter(item => item.kind !== "scene_frame").sort((a, b) => a.seq - b.seq);
  const wanted = (item: BoardItem) => selection === null || selection.has(item.id);
  const frameIds = new Set(frames.filter(wanted).map(frame => frame.id));
  for (const card of cards) if (wanted(card) && card.parent && frames.some(frame => frame.id === card.parent)) frameIds.add(card.parent);
  const included = frames.filter(frame => frameIds.has(frame.id));

  // Linked frames in film order, then Drafts in their own order, then frames whose scene is not in this branch.
  const linked = included.filter(frame => frameState(frame, scenes).state === "linked")
    .sort((a, b) => scenes.get(a.scene_id!)!.number - scenes.get(b.scene_id!)!.number);
  const drafts = included.filter(frame => frame.scene_id === null);
  const missing = included.filter(frame => frameState(frame, scenes).state === "missing").sort((a, b) => a.seq - b.seq);
  const drafted = draftOrder(doc, drafts);
  const byId = new Map(doc.items.map(item => [item.id, item]));
  const ordered = [...linked, ...drafted.order.map(id => byId.get(id)!), ...missing];

  const readFrames: BoardReadFrame[] = ordered.map(frame => {
    const state = frameState(frame, scenes);
    const whole = selection === null || selection.has(frame.id);
    return {
      id: frame.id,
      state: state.state === "missing" ? "not_in_branch" : state.state,
      scene_id: frame.scene_id,
      name: state.state === "linked" ? state.sceneName || frame.text : frame.text,
      items: cards.filter(card => card.parent === frame.id && (whole || wanted(card))).map(card => readItem(card, assetById)),
    };
  });
  const loose = cards.filter(card => (!card.parent || !byId.has(card.parent)) && wanted(card)).map(card => readItem(card, assetById));
  const arrows = doc.arrows.filter(arrow => frameIds.has(arrow.from) && frameIds.has(arrow.to))
    .map(arrow => ({ id: arrow.id, kind: arrow.kind, label: arrow.label, from: arrow.from, to: arrow.to }));
  const count = readFrames.length + readFrames.reduce((sum, frame) => sum + frame.items.length, 0) + loose.length;
  if (count === 0) return { error: BOARD_READ_EMPTY };
  const read: BoardRead = {
    scope: selection === null ? "board" : "selection",
    board: { frames: readFrames, loose, arrows, order: drafted.clear ? ordered.map(frame => frame.id) : "unclear" },
    count,
  };
  if (count > MAX_BOARD_READ_ITEMS || new TextEncoder().encode(JSON.stringify(read.board)).byteLength > MAX_BOARD_READ_BYTES) {
    return { error: BOARD_READ_TOO_LARGE };
  }
  return read;
}
