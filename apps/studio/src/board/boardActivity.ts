import { plural } from "./BoardCard";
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
  /** Frames that already existed and grew to hold the new cards. */
  grown: { before: BoardItem; after: BoardItem }[];
  /** Taken back by the person; what was edited since may still be there. */
  undone: boolean;
};

export type BoardActivityState = "applied" | "undone" | "out_of_date";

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

/** Builds the record of a turn from the ops that placed it on `before`. */
export function turnRecord(before: PlanningBoardDocument, ops: readonly BoardOp[], details: Omit<BoardActivityTurn, "items" | "arrows" | "grown" | "undone">): BoardActivityTurn {
  const existing = new Map(before.items.map(item => [item.id, item]));
  const items: BoardItem[] = [];
  const grown: BoardActivityTurn["grown"] = [];
  const arrows: BoardArrow[] = [];
  for (const op of ops) {
    if (op.op === "put_item") {
      const old = existing.get(op.item.id);
      if (old) grown.push({ before: old, after: op.item }); else items.push(op.item);
    } else if (op.op === "put_arrow") arrows.push(op.arrow);
  }
  return { ...details, items, arrows, grown, undone: false };
}

/** An item the turn made that nobody has changed since: it still carries the agent's mark. */
const untouched = (item: BoardItem | undefined) => item?.made_by === "agent" && item.scene_id === null;
const sameArrow = (a: BoardArrow | undefined, b: BoardArrow) => !!a && a.from === b.from && a.to === b.to && a.kind === b.kind && a.label === b.label;

/** What the turn made that is still on the board. */
export function turnPresent(doc: Pick<PlanningBoardDocument, "items" | "arrows">, turn: BoardActivityTurn): string[] {
  const items = new Set(doc.items.map(item => item.id));
  const arrows = new Set(doc.arrows.map(arrow => arrow.id));
  return [...turn.items.filter(item => items.has(item.id)).map(item => item.id), ...turn.arrows.filter(arrow => arrows.has(arrow.id)).map(arrow => arrow.id)];
}

/** Undone once the person took it back, even when what they edited since stays; out of date when its work is gone some other way. */
export function turnState(doc: Pick<PlanningBoardDocument, "items" | "arrows">, turn: BoardActivityTurn): BoardActivityState {
  if (turn.undone) return "undone";
  return turnPresent(doc, turn).length > 0 ? "applied" : "out_of_date";
}

/**
 * Takes a turn back on the board as it is now: removes what it made and
 * nobody changed since, and gives grown frames their old height back if
 * nobody resized them. What was edited since stays, and is counted.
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
  for (const { before, after } of turn.grown) {
    const now = items.get(after.id);
    if (now && now.rect.h === after.rect.h && now.rect.w === after.rect.w) ops.push({ op: "put_item", item: { ...now, rect: { ...now.rect, h: before.rect.h } } });
  }
  return { ops, kept };
}

/** "2 items were edited since and stay." */
export function keptMessage(kept: number): string {
  if (kept === 0) return "";
  return plural(kept, "item") + (kept === 1 ? " was" : " were") + " edited since and " + (kept === 1 ? "stays." : "stay.");
}
