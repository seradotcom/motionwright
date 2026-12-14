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
import type { BoardOp, PlanningBoardDocument } from "./planningBoardContract";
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
let undoneReporter: ((proposalId: string, note: string) => void) | null = null;
/** The person took a turn back: the agent hears "declined" with what happened. */
export function reportTurnUndone(proposalId: string, note: string) { undoneReporter?.(proposalId, note); }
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
};
const pins = new Map<string, BoardPin>();
const pinListeners = new Set<() => void>();
const pinsChanged = () => pinListeners.forEach(listener => listener());
export function addBoardPin(pin: Omit<BoardPin, "state" | "proposalId">) { pins.set(pin.requestId, { ...pin, state: "waiting", proposalId: null }); pinsChanged(); }
export function removeBoardPin(requestId: string | null) { if (requestId && pins.delete(requestId)) pinsChanged(); }
/** Drops the pin of a turn the person took back. */
export function removeTurnPin(proposalId: string) {
  for (const pin of pins.values()) if (pin.proposalId === proposalId) removeBoardPin(pin.requestId);
}
function settlePin(requestId: string | null, state: "landed" | "failed", line: string, proposalId: string) {
  const pin = requestId ? pins.get(requestId) : undefined;
  if (!pin) return;
  if (!pin.anchor) { removeBoardPin(pin.requestId); return; }
  pins.set(pin.requestId, { ...pin, state, line, proposalId });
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

type ProjectView = Pick<Project, "id" | "generation" | "active_branch" | "scenes">;

/** Places every new board turn for the open project, one at a time. */
export function useBoardAgentTurns(project: ProjectView | null, store: PlanningBoardStore, inbox: BoardAgentInbox) {
  const latest = useRef({ project, store, inbox });
  latest.current = { project, store, inbox };
  const placed = useRef<{ projectId: string; ids: Set<string> } | null>(null);
  const busy = useRef(false);
  useEffect(() => {
    const report = (proposalId: string, note: string) => latest.current.inbox.record(proposalId, "declined", note);
    undoneReporter = report;
    return () => { if (undoneReporter === report) undoneReporter = null; };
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
    const fail = (message: string) => {
      box.record(item.proposal_id, "declined", "Not placed on the board. " + message);
      board?.failed("Couldn't place " + item.client + "'s proposal. " + message);
      settlePin(item.request_id, "failed", "Couldn't place " + item.client + "'s answer. " + message, item.proposal_id);
    };
    const compute = (doc: PlanningBoardDocument) => {
      const source = (item.proposal.source ?? {}) as Record<string, unknown>;
      const proposal = readAssistantBoardProposal(JSON.stringify(item.proposal),
        liveBoardTarget(doc, { ...source, project_id: open.id, generation: open.generation, branch_id: open.active_branch }));
      const turn = boardAgentTurn(doc, proposal, open.scenes, anchor);
      return { proposal, turn, message: agentTurnMessage(item.client, turn.counts, turn.outside) };
    };
    const finish = (before: PlanningBoardDocument, result: ReturnType<typeof compute>) => {
      const summary = result.message.slice(item.client.length + 1);
      // A turn that added nothing has nothing to show or undo.
      if (result.turn.ops.length > 0) recordBoardTurn(open.id, turnRecord(before, result.turn.ops, {
        proposalId: item.proposal_id, requestId: item.request_id, client: item.client, at: Date.now(),
        summary: summary.charAt(0).toUpperCase() + summary.slice(1), rationale: result.proposal.rationale,
      }));
      const skipped = result.proposal.skipped ? " " + result.proposal.skipped + (result.proposal.skipped === 1 ? " arrow" : " arrows") + " skipped: a frame was removed." : "";
      box.record(item.proposal_id, "applied", result.message.replace(/\.?$/, ".") + skipped);
      settlePin(item.request_id, "landed", result.message, item.proposal_id);
    };
    try {
      if (board) {
        const before = board.current();
        if (!before) throw new Error("The board is still opening.");
        const result = compute(before);
        if (result.turn.ops.length === 0) { finish(before, result); return; }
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
