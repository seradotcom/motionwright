import { plural } from "./BoardCard";
import { applyBoardOps } from "./boardModel";
import type { BoardReviewChange } from "./boardAgentTurn";
import type { BoardArrow, BoardItem, BoardOp, PlanningBoardDocument } from "./planningBoardContract";

/**
 * What agents did on a project's board, kept on this computer: one entry per
 * turn with what it made, so a turn can be shown or taken back later, even
 * after other edits. The newest 50 turns are kept.
 */

export const BOARD_ACTIVITY_LIMIT = 50;
const key = (projectId: string) => "motionwright.board-activity.v1:" + projectId;

export type BoardActivityTurn = {
  proposalId: string;
  requestId: string | null;
  client: string;
  at: number;
  /** "Added 2 draft scenes and 3 notes", without the client. */
  summary: string;
  /** The agent's reason, plain text. */
  rationale: string;
  /** What the turn put on the board, as it was placed. */
  items: BoardItem[];
  arrows: BoardArrow[];
  /** Items that existed and changed: frames grown to hold cards, edited text, moved cards. */
  grown: Change<BoardItem>[];
  /** Taken back by the person; what was edited since may still be there. */
  undone: boolean;
  /** Items and arrows the turn removed, with what they were. */
  removed?: BoardItem[];
  removedArrows?: BoardArrow[];
  arrowChanges?: Change<BoardArrow>[];
  /** Edits that wait for the person, and what became of them. */
  review?: BoardReviewChange[];
  /** Edits not applied because the board changed after the agent read it. */
  changedSince?: number;
  /** What was asked and about which part, for "Read again". */
  ask?: { prompt: string; ids: string[] | null };
  /** The agent's answer, when the turn changed nothing on the board. */
  answer?: string;
};
type Change<T> = { before: T; after: T };

export type BoardActivityState = "applied" | "needs_review" | "undone" | "out_of_date" | "answered";

const listeners = new Set<() => void>();
const cache = new Map<string, BoardActivityTurn[]>();

export function boardActivity(projectId: string): BoardActivityTurn[] {
  const cached = cache.get(projectId);
  if (cached) return cached;
  let turns: BoardActivityTurn[] = [];
  try {
    const parsed = JSON.parse(localStorage.getItem(key(projectId)) ?? "[]");
    if (Array.isArray(parsed)) turns = parsed.filter(turn => turn && typeof turn.proposalId === "string" && Array.isArray(turn.items));
  } catch { /* unreadable: start again */ }
  cache.set(projectId, turns);
  return turns;
}

function save(projectId: string, turns: BoardActivityTurn[]) {
  const kept = turns.slice(0, BOARD_ACTIVITY_LIMIT);
  cache.set(projectId, kept);
  try { localStorage.setItem(key(projectId), JSON.stringify(kept)); } catch { /* storage full or unavailable: kept for this session */ }
  listeners.forEach(listener => listener());
}

/** Newest first. A turn already recorded is replaced. */
export function recordBoardTurn(projectId: string, turn: BoardActivityTurn) {
  save(projectId, [turn, ...boardActivity(projectId).filter(entry => entry.proposalId !== turn.proposalId)]);
}

export function markBoardTurnUndone(projectId: string, proposalId: string, undone = true) {
  const turns = boardActivity(projectId);
  if (!turns.some(turn => turn.proposalId === proposalId && turn.undone !== undone)) return;
  save(projectId, turns.map(turn => turn.proposalId === proposalId ? { ...turn, undone } : turn));
}

export function subscribeBoardActivity(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** What `ops` did to `before`: added, changed and removed items and arrows. */
function diff(before: PlanningBoardDocument, ops: readonly BoardOp[]) {
  const after = applyBoardOps(before, { project_id: before.project_id, expected_board_revision: before.board_revision, ops: [...ops] });
  const old = new Map(before.items.map(item => [item.id, item]));
  const next = new Map(after.items.map(item => [item.id, item]));
  const oldArrows = new Map(before.arrows.map(arrow => [arrow.id, arrow]));
  const nextArrows = new Map(after.arrows.map(arrow => [arrow.id, arrow]));
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  return {
    items: after.items.filter(item => !old.has(item.id)),
    grown: after.items.flatMap(item => old.has(item.id) && !same(old.get(item.id), item) ? [{ before: old.get(item.id)!, after: item }] : []),
    removed: before.items.filter(item => !next.has(item.id)),
    arrows: after.arrows.filter(arrow => !oldArrows.has(arrow.id)),
    arrowChanges: after.arrows.flatMap(arrow => oldArrows.has(arrow.id) && !same(oldArrows.get(arrow.id), arrow) ? [{ before: oldArrows.get(arrow.id)!, after: arrow }] : []),
    removedArrows: before.arrows.filter(arrow => !nextArrows.has(arrow.id)),
  };
}

/** Builds the record of a turn from the ops that placed it on `before`. */
export function turnRecord(before: PlanningBoardDocument, ops: readonly BoardOp[],
  details: Omit<BoardActivityTurn, "items" | "arrows" | "grown" | "undone" | "removed" | "removedArrows" | "arrowChanges">): BoardActivityTurn {
  return { ...details, ...(ops.length ? diff(before, ops) : { items: [], grown: [], removed: [], arrows: [], arrowChanges: [], removedArrows: [] }), undone: false };
}

/** Adds what reviewed edits did to the turn's record, so Undo takes them back too. */
export function mergeTurn(turn: BoardActivityTurn, before: PlanningBoardDocument, ops: readonly BoardOp[]): BoardActivityTurn {
  if (ops.length === 0) return turn;
  const more = diff(before, ops);
  return { ...turn, items: [...turn.items, ...more.items], arrows: [...turn.arrows, ...more.arrows], grown: [...turn.grown, ...more.grown],
    removed: [...(turn.removed ?? []), ...more.removed], removedArrows: [...(turn.removedArrows ?? []), ...more.removedArrows],
    arrowChanges: [...(turn.arrowChanges ?? []), ...more.arrowChanges] };
}

/** An item the turn made that nobody has changed since: it still carries the agent's mark. */
const untouched = (item: BoardItem | undefined) => item?.made_by === "agent" && item.scene_id === null;
const sameArrow = (a: BoardArrow | undefined, b: BoardArrow) => !!a && a.from === b.from && a.to === b.to && a.kind === b.kind && a.label === b.label;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What the turn made or changed that is still as it left it on the board. */
export function turnPresent(doc: Pick<PlanningBoardDocument, "items" | "arrows">, turn: BoardActivityTurn): string[] {
  const items = new Map(doc.items.map(item => [item.id, item]));
  const arrows = new Map(doc.arrows.map(arrow => [arrow.id, arrow]));
  return [
    ...turn.items.filter(item => items.has(item.id)).map(item => item.id),
    ...turn.grown.filter(change => change.after.kind !== "scene_frame" || change.before.text !== change.after.text)
      .filter(change => items.has(change.after.id)).map(change => change.after.id),
    ...turn.arrows.filter(arrow => arrows.has(arrow.id)).map(arrow => arrow.id),
    ...(turn.arrowChanges ?? []).filter(change => arrows.has(change.after.id)).map(change => change.after.id),
  ];
}

/** Undone once the person took it back, even when what they edited since stays; out of date when its work is gone some other way. */
export function turnState(doc: Pick<PlanningBoardDocument, "items" | "arrows">, turn: BoardActivityTurn): BoardActivityState {
  if (turn.answer !== undefined) return "answered";
  if (turn.undone) return "undone";
  if (turn.review?.some(change => change.state === "pending")) return "needs_review";
  const removedSomething = (turn.removed?.length ?? 0) + (turn.removedArrows?.length ?? 0) > 0;
  return turnPresent(doc, turn).length > 0 || removedSomething ? "applied" : "out_of_date";
}

/**
 * Takes a turn back on the board as it is now: removes what it made and
 * nobody changed since, puts back what it changed or removed where nobody
 * touched it since, and gives grown frames their old height back if nobody
 * resized them. What was edited since stays, and is counted.
 */
export function undoTurnOps(doc: PlanningBoardDocument, turn: BoardActivityTurn): { ops: BoardOp[]; kept: number } {
  const items = new Map(doc.items.map(item => [item.id, item]));
  const arrows = new Map(doc.arrows.map(arrow => [arrow.id, arrow]));
  const ops: BoardOp[] = [];
  let kept = 0;
  for (const arrow of turn.arrows) {
    const now = arrows.get(arrow.id);
    if (sameArrow(now, arrow)) ops.push({ op: "remove_arrow", id: arrow.id });
    else if (now) kept += 1;
  }
  // Cards before frames, so removing a frame never touches a card that is going anyway.
  const ordered = [...turn.items].sort((a, b) => Number(a.kind === "scene_frame") - Number(b.kind === "scene_frame"));
  const going = new Set<string>();
  for (const item of ordered) {
    const now = items.get(item.id);
    // A frame the person has put their own cards in is theirs now too.
    const holdsOthers = item.kind === "scene_frame" && doc.items.some(other => other.parent === item.id && !going.has(other.id));
    if (untouched(now) && !holdsOthers) { ops.push({ op: "remove_item", id: item.id }); going.add(item.id); }
    // A frame kept only for the cards in it is not counted: the cards are.
    else if (now && !untouched(now)) kept += 1;
  }
  // What it removed comes back, frames first so their cards can rejoin them.
  // An item that comes back takes a new place in the board's creation order, as anything added does.
  const back = new Set<string>();
  let seq = doc.next_seq;
  const removed = [...(turn.removed ?? [])].sort((a, b) => Number(b.kind === "scene_frame") - Number(a.kind === "scene_frame"));
  for (const item of removed) {
    if (items.has(item.id)) continue;
    const parent = item.parent && (items.has(item.parent) || back.has(item.parent)) ? item.parent : null;
    ops.push({ op: "put_item", item: { ...item, parent, seq: seq++ } });
    back.add(item.id);
  }
  for (const { before, after } of turn.grown) {
    const now = items.get(after.id);
    if (!now) continue;
    const parent = before.parent && (items.has(before.parent) || back.has(before.parent)) ? before.parent : null;
    if (same(now, after)) ops.push({ op: "put_item", item: { ...before, parent } });
    else if (now.rect.h === after.rect.h && now.rect.w === after.rect.w && before.rect.h !== after.rect.h && before.text === after.text)
      ops.push({ op: "put_item", item: { ...now, rect: { ...now.rect, h: before.rect.h } } });
    else if (before.text !== after.text || before.parent !== after.parent) kept += 1;
  }
  for (const { before, after } of turn.arrowChanges ?? []) {
    const now = arrows.get(after.id);
    if (same(now, after)) ops.push({ op: "put_arrow", arrow: before });
    else if (now) kept += 1;
  }
  const ends = new Set([...doc.items.map(item => item.id), ...back]);
  for (const arrow of turn.removedArrows ?? []) {
    if (arrows.has(arrow.id) || !ends.has(arrow.from) || !ends.has(arrow.to)) continue;
    if (doc.arrows.some(other => (other.from === arrow.from && other.to === arrow.to) || (other.from === arrow.to && other.to === arrow.from))) continue;
    ops.push({ op: "put_arrow", arrow });
  }
  return { ops, kept };
}

/** Records what became of held-back edits. */
export function setReviewStates(projectId: string, proposalId: string, keys: ReadonlySet<string>, state: "applied" | "discarded",
  update?: (turn: BoardActivityTurn) => BoardActivityTurn) {
  const turns = boardActivity(projectId);
  save(projectId, turns.map(turn => {
    if (turn.proposalId !== proposalId) return turn;
    const next = { ...turn, review: turn.review?.map(change => keys.has(change.key) ? { ...change, state } : change) };
    return update ? update(next) : next;
  }));
}

/** "2 items were edited since and stay." */
export function keptMessage(kept: number): string {
  if (kept === 0) return "";
  return plural(kept, "item") + (kept === 1 ? " was" : " were") + " edited since and " + (kept === 1 ? "stays." : "stay.");
}
