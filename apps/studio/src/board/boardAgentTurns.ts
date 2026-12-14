import { useEffect, useMemo, useRef, useState } from "react";
import { readAssistantBoardProposal } from "../assistantExchange";
import { agentBridge, type InboxItem } from "../agent/agentBridgeApi";
import { useProposalInbox } from "../agent/ProposalTray";
import type { Project } from "../types";
import { recordBoardTurn, turnRecord } from "./boardActivity";
import { AGENT_TURN_LABEL, agentTurnMessage, boardAgentTurn, liveBoardTarget, type BoardAgentTurn } from "./boardAgentTurn";
import { BoardConflictError } from "./boardModel";
import type { BoardUndoEntry } from "./boardUndo";
import type { BoardPoint } from "./boardViewport";
import type { BoardArrow, BoardItem, BoardOp, PlanningBoardDocument } from "./planningBoardContract";
import type { AssistantBoardEditOp } from "../assistantExchange";
import { plural } from "./BoardCard";
import type { PlanningBoardStore } from "./planningBoardStore";

/**
 * Agents' board turns are placed wherever the person is in the Studio: on
 * the open Board as one undoable change, or straight into the store when the
 * Board is closed. The bridge hears "applied" only once the store kept it.
 */

export type BoardAgentInbox = {
  items: readonly InboxItem[];
  record: (proposalId: string, state: "applied" | "declined", note: string) => void;
};

/** The open Board, while it is mounted: turns go through its own history. */
export type MountedBoard = {
  projectId: string;
  current: () => PlanningBoardDocument | null;
  commitSaved: (ops: BoardOp[], label: string, onSaved: (saved: boolean) => void) => BoardUndoEntry | null | false;
  /** A turn is on the board: select it, say so, offer Undo. */
  landed: (landing: { proposalId: string; created: string[]; message: string; entry: BoardUndoEntry | null; turn: BoardAgentTurn }) => void;
  failed: (message: string) => void;
};

let mounted: MountedBoard | null = null;
let reporter: ((proposalId: string, state: "applied" | "declined", note: string) => void) | null = null;
/** The person took a turn back: the agent hears "declined" with what happened. */
export function reportTurnUndone(proposalId: string, note: string) { reporter?.(proposalId, "declined", note); }
/** The person finished reviewing a turn's held-back edits: the agent hears how it went. */
export function reportTurnReviewed(proposalId: string, state: "applied" | "declined", note: string) { reporter?.(proposalId, state, note); }

/**
 * What the board looked like when a request was sent, for the edits that come
 * back: an edit to something the person changed since is not made. Kept on
 * this computer for the last 30 requests.
 */
type ReadSnapshot = { projectId: string; prompt: string; ids: string[] | null; fields: Record<string, string> };
const SNAPSHOT_LIMIT = 30;
const snapshotKey = (requestId: string) => "motionwright.board-read.v1:" + requestId;
const SNAPSHOT_INDEX = "motionwright.board-read.v1";
const itemFields = (item: BoardItem) => JSON.stringify([item.text, item.detail, item.parent]);
const arrowFields = (arrow: BoardArrow) => JSON.stringify([arrow.kind, arrow.label, arrow.from, arrow.to]);
export function saveReadSnapshot(requestId: string, projectId: string, doc: Pick<PlanningBoardDocument, "items" | "arrows">, ids: string[] | null, prompt: string) {
  const fields: Record<string, string> = {};
  for (const item of doc.items) fields[item.id] = itemFields(item);
  for (const arrow of doc.arrows) fields[arrow.id] = arrowFields(arrow);
  try {
    const index = (JSON.parse(localStorage.getItem(SNAPSHOT_INDEX) ?? "[]") as string[]).filter(id => id !== requestId);
    index.push(requestId);
    for (const old of index.splice(0, Math.max(0, index.length - SNAPSHOT_LIMIT))) localStorage.removeItem(snapshotKey(old));
    localStorage.setItem(snapshotKey(requestId), JSON.stringify({ projectId, prompt, ids, fields } satisfies ReadSnapshot));
    localStorage.setItem(SNAPSHOT_INDEX, JSON.stringify(index));
  } catch { /* storage full or unavailable: edits are checked against nothing */ }
}
export function readSnapshot(requestId: string | null): ReadSnapshot | null {
  if (!requestId) return null;
  try {
    const snapshot = JSON.parse(localStorage.getItem(snapshotKey(requestId)) ?? "null");
    return snapshot && typeof snapshot.fields === "object" ? snapshot as ReadSnapshot : null;
  } catch { return null; }
}
/** Whether what an edit names changed after the agent read it. */
export function changedSinceRead(snapshot: ReadSnapshot | null, doc: Pick<PlanningBoardDocument, "items" | "arrows">) {
  if (!snapshot) return undefined;
  const items = new Map(doc.items.map(item => [item.id, item]));
  const arrows = new Map(doc.arrows.map(arrow => [arrow.id, arrow]));
  return (op: AssistantBoardEditOp) => {
    const was = snapshot.fields[op.id];
    if (was === undefined) return false;
    const item = items.get(op.id);
    if (item) return itemFields(item) !== was;
    const arrow = arrows.get(op.id);
    return arrow ? arrowFields(arrow) !== was : false;
  };
}
export function mountBoard(board: MountedBoard) {
  mounted = board;
  return () => { if (mounted === board) mounted = null; };
}

/**
 * A request asked about part of the board: a pin where it was asked. While it
 * waits, the answer's loose cards will go beside it; once answered, the pin
 * keeps the turn's line until the person removes it. Requests about the
 * whole board have no anchor and leave no pin.
 */
export type BoardPin = {
  requestId: string; projectId: string; anchor: BoardPoint | null; prompt: string; at: number;
  state: "waiting" | "landed" | "failed";
  /** What the pin says: where the request went, or what the turn did. */
  line: string;
  proposalId: string | null;
  /** The agent's answer in words, when its turn changed nothing on the board. */
  answer?: string | null;
};
const pins = new Map<string, BoardPin>();
const pinListeners = new Set<() => void>();
const pinsChanged = () => pinListeners.forEach(listener => listener());
export function addBoardPin(pin: Omit<BoardPin, "state" | "proposalId">) { pins.set(pin.requestId, { ...pin, state: "waiting", proposalId: null }); pinsChanged(); }
/** The pin a turn settled, read straight from the store (a render may not have caught up). */
export function pinOfTurn(proposalId: string): BoardPin | undefined {
  for (const pin of pins.values()) if (pin.proposalId === proposalId) return pin;
  return undefined;
}
export function removeBoardPin(requestId: string | null) { if (requestId && pins.delete(requestId)) pinsChanged(); }
/** Drops the pin of a turn the person took back. */
export function removeTurnPin(proposalId: string) {
  for (const pin of pins.values()) if (pin.proposalId === proposalId) removeBoardPin(pin.requestId);
}
function settlePin(requestId: string | null, state: "landed" | "failed", line: string, proposalId: string, answer: string | null = null) {
  const pin = requestId ? pins.get(requestId) : undefined;
  if (!pin) return;
  // A pin with no place on the board (about the whole board) stays only to show an answer in the open card.
  if (!pin.anchor && !answer) { removeBoardPin(pin.requestId); return; }
  pins.set(pin.requestId, { ...pin, state, line, proposalId, answer });
  pinsChanged();
}
export function useBoardPins(projectId: string): BoardPin[] {
  const [version, rerender] = useState(0);
  useEffect(() => {
    const update = () => rerender(value => value + 1);
    pinListeners.add(update);
    return () => { pinListeners.delete(update); };
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => [...pins.values()].filter(pin => pin.projectId === projectId), [projectId, version]);
}

const PLACED_LIMIT = 100;
const placedKey = (projectId: string) => "motionwright.board-agent-placed.v1:" + projectId;
function placedTurns(projectId: string): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(placedKey(projectId)) ?? "[]") as string[]); } catch { return new Set(); }
}
function rememberPlaced(projectId: string, ids: Set<string>) {
  try { localStorage.setItem(placedKey(projectId), JSON.stringify([...ids].slice(-PLACED_LIMIT))); } catch { /* storage unavailable */ }
}

/** Proposals agents left through the bridge. */
export function useBridgeBoardInbox(projectId: string | null, override?: BoardAgentInbox): BoardAgentInbox {
  const { items } = useProposalInbox(override || !projectId ? "" : projectId);
  return useMemo(() => override ?? {
    items,
    record: (proposalId, state, note) => { void agentBridge.recordReview(proposalId, state, note).catch(() => { /* the tray still shows it */ }); },
  }, [items, override]);
}

type ProjectView = Pick<Project, "id" | "generation" | "active_branch" | "scenes"> & Partial<Pick<Project, "assets">>;

/** Places every new board turn for the open project, one at a time. */
export function useBoardAgentTurns(project: ProjectView | null, store: PlanningBoardStore, inbox: BoardAgentInbox) {
  const latest = useRef({ project, store, inbox });
  latest.current = { project, store, inbox };
  const placed = useRef<{ projectId: string; ids: Set<string> } | null>(null);
  const busy = useRef(false);
  useEffect(() => {
    const report = (proposalId: string, state: "applied" | "declined", note: string) => latest.current.inbox.record(proposalId, state, note);
    reporter = report;
    return () => { if (reporter === report) reporter = null; };
  }, []);

  useEffect(() => {
    const next = () => {
      const { project: open, inbox: box } = latest.current;
      if (!open || busy.current) return;
      if (placed.current?.projectId !== open.id) placed.current = { projectId: open.id, ids: placedTurns(open.id) };
      const done = placed.current.ids;
      const item = box.items.find(candidate => {
        if (candidate.kind !== "board" || candidate.state !== "waiting_for_review" || !candidate.request_id || done.has(candidate.proposal_id)) return false;
        const source = (candidate.proposal.source ?? {}) as Record<string, unknown>;
        // Another branch or generation: it waits in the tray for the board it was asked from.
        return source.project_id === open.id && source.generation === open.generation && source.branch_id === open.active_branch;
      });
      if (!item) return;
      done.add(item.proposal_id);
      rememberPlaced(open.id, done);
      busy.current = true;
      void placeTurn(item, open).finally(() => { busy.current = false; next(); });
    };
    next();
  }, [inbox.items, project?.id, project?.generation, project?.active_branch]); // eslint-disable-line react-hooks/exhaustive-deps

  async function placeTurn(item: InboxItem, open: ProjectView) {
    const { store: boards, inbox: box } = latest.current;
    const anchor = (item.request_id ? pins.get(item.request_id)?.anchor : null) ?? null;
    const board = mounted?.projectId === open.id ? mounted : null;
    const snapshot = readSnapshot(item.request_id);
    const fail = (message: string) => {
      box.record(item.proposal_id, "declined", "Not placed on the board. " + message);
      board?.failed("Couldn't place " + item.client + "'s proposal. " + message);
      settlePin(item.request_id, "failed", "Couldn't place " + item.client + "'s answer. " + message, item.proposal_id);
    };
    const compute = (doc: PlanningBoardDocument) => {
      const source = (item.proposal.source ?? {}) as Record<string, unknown>;
      const proposal = readAssistantBoardProposal(JSON.stringify(item.proposal),
        liveBoardTarget(doc, { ...source, project_id: open.id, generation: open.generation, branch_id: open.active_branch }));
      const turn = boardAgentTurn(doc, proposal, open.scenes, anchor,
        { changedSince: changedSinceRead(snapshot, doc), assets: new Map((open.assets ?? []).map(asset => [asset.id, asset.name])) });
      const notMade = turn.changedSince ? " The board changed, so " + plural(turn.changedSince, "edit")
        + (turn.changedSince === 1 ? " was" : " were") + " not made." : "";
      const said = agentTurnMessage(item.client, turn.counts, turn.outside, turn.review.length);
      // The Activity row says what landed; its review list and its Board changed line say the rest.
      const landed = agentTurnMessage(item.client, turn.counts, turn.outside);
      const nothingLanded = landed === item.client + " added nothing new";
      const summary = nothingLanded && turn.review.length ? "Suggested " + plural(turn.review.length, "change")
        : nothingLanded && turn.changedSince ? "Made no changes" : landed.slice(item.client.length + 1);
      const edits = plural(turn.changedSince, "edit") + (turn.changedSince === 1 ? " was" : " were") + " not made.";
      const message = !notMade ? said
        : nothingLanded && !turn.review.length ? "The board changed after " + item.client + " read it, so " + edits
          : said.replace(/\.?$/, ".") + notMade;
      // No ops: the agent answered in words, and the board stays as it is.
      if (turn.answer !== null) return { proposal, turn, summary: "Answered", message: item.client + " answered." };
      return { proposal, turn, summary, message };
    };
    const finish = (before: PlanningBoardDocument, result: ReturnType<typeof compute>) => {
      const { turn, summary } = result;
      // A turn that did nothing and asks nothing has nothing to show or undo.
      if (turn.ops.length > 0 || turn.review.length > 0 || turn.changedSince > 0 || turn.answer !== null) recordBoardTurn(open.id, turnRecord(before, turn.ops, {
        proposalId: item.proposal_id, requestId: item.request_id, client: item.client, at: Date.now(),
        summary: summary.charAt(0).toUpperCase() + summary.slice(1), rationale: result.proposal.rationale,
        review: turn.review, changedSince: turn.changedSince, ask: snapshot ? { prompt: snapshot.prompt, ids: snapshot.ids } : undefined,
        ...(turn.answer !== null ? { answer: turn.answer } : {}),
      }));
      const skipped = result.proposal.skipped ? " " + result.proposal.skipped + (result.proposal.skipped === 1 ? " arrow" : " arrows") + " skipped: a frame was removed." : "";
      const gone = result.proposal.gone ? " " + plural(result.proposal.gone, "edit") + " skipped: what " + (result.proposal.gone === 1 ? "it names was" : "they name was") + " removed." : "";
      const refused = turn.refused ? " " + plural(turn.refused, "edit") + " could not be made on the board." : "";
      // Edits waiting for the person: the agent hears once they are reviewed.
      if (turn.review.length === 0) box.record(item.proposal_id, "applied", turn.answer !== null
        ? "Shown to the person on the board. Nothing on the board changed."
        : result.message.replace(/\.?$/, ".") + skipped + gone + refused);
      settlePin(item.request_id, "landed", result.message, item.proposal_id, turn.answer);
    };
    try {
      if (board) {
        const before = board.current();
        if (!before) throw new Error("The board is still opening.");
        const result = compute(before);
        if (result.turn.ops.length === 0) {
          finish(before, result);
          if (result.turn.review.length || result.turn.changedSince || result.turn.answer !== null)
            board.landed({ proposalId: item.proposal_id, created: [], message: result.message, entry: null, turn: result.turn });
          return;
        }
        await new Promise<void>((resolve, reject) => {
          const entry = board.commitSaved(result.turn.ops, AGENT_TURN_LABEL, saved => {
            if (saved) { finish(before, result); resolve(); } else reject(new Error("The board could not save these changes."));
          });
          if (entry === false) { reject(new Error("The board could not take these changes.")); return; }
          board.landed({ proposalId: item.proposal_id, created: result.turn.created, message: result.message, entry, turn: result.turn });
        });
        return;
      }
      // The Board is closed: straight into the store, reading it again once if it moved on meanwhile.
      for (let attempt = 0; ; attempt += 1) {
        const before = await boards.load(open.id);
        const result = compute(before);
        if (result.turn.ops.length === 0) { finish(before, result); return; }
        try {
          await boards.apply({ project_id: open.id, expected_board_revision: before.board_revision, ops: result.turn.ops });
          finish(before, result);
          return;
        } catch (error) {
          if (!(error instanceof BoardConflictError) || attempt > 0) throw error;
        }
      }
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
    }
  }
}
