import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fixture from "./fixtures/planning-board-v1.json";
import { readAssistantBoardProposal } from "../assistantExchange";
import { boardAgentTurn, liveBoardTarget } from "./boardAgentTurn";
import { applyBoardOps } from "./boardModel";
import type { BoardOp, PlanningBoardDocument } from "./planningBoardContract";

const doc = () => structuredClone(fixture) as unknown as PlanningBoardDocument;
const SOURCE = { project_id: fixture.project_id, generation: "gen", branch_id: "main", revision: 3, board_revision: fixture.board_revision };
const REVEAL = "a1000000-0000-4000-8000-000000000002";
const scenes = [{ id: "b2000000-0000-4000-8000-000000000001", name: "Opening" }];
const apply = (board: PlanningBoardDocument, ops: BoardOp[]) =>
  applyBoardOps(board, { project_id: board.project_id, expected_board_revision: board.board_revision, ops });

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
    clear: () => values.clear(),
  };
}

async function load() {
  vi.resetModules();
  return import("./boardActivity");
}

function placed(activity: Awaited<ReturnType<typeof load>>) {
  const before = doc();
  const raw = JSON.stringify({ schema: "motionwright.assistant-board-proposal/1", source: SOURCE, rationale: "Plan the middle.", ops: [
    { op: "add_frame", ref: "f1", name: "The problem", after: REVEAL },
    { op: "add_item", ref: "n1", kind: "note", text: "Cluttered desk", parent: "f1" },
    { op: "add_item", ref: "n2", kind: "note", text: "Three tools", parent: "f1" },
    { op: "add_item", ref: "n3", kind: "note", text: "Loose" },
    { op: "add_arrow", from: REVEAL, to: "f1", kind: "then", label: "" },
  ] });
  const turn = boardAgentTurn(before, readAssistantBoardProposal(raw, liveBoardTarget(before, SOURCE)), scenes, { x: 0, y: 900 });
  const record = activity.turnRecord(before, turn.ops, {
    proposalId: "p1", requestId: "r1", client: "Codex", at: 1000, summary: "Added 1 draft scene, 3 notes and 1 arrow", rationale: "Plan the middle." });
  return { before, after: apply(before, turn.ops), record, created: turn.created };
}

describe("board activity", () => {
  beforeEach(() => { vi.stubGlobal("localStorage", memoryStorage()); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("records what a turn made and takes all of it back when nothing changed since", async () => {
    const activity = await load();
    const { before, after, record } = placed(activity);
    expect(record.items).toHaveLength(4);
    expect(record.arrows).toHaveLength(1);
    expect(activity.turnState(after, record)).toBe("applied");
    const { ops, kept } = activity.undoTurnOps(after, record);
    expect(kept).toBe(0);
    const undone = apply(after, ops);
    expect(undone.items.map(item => item.id).sort()).toEqual(before.items.map(item => item.id).sort());
    expect(undone.arrows).toHaveLength(before.arrows.length);
    expect(activity.turnState(undone, { ...record, undone: true })).toBe("undone");
    expect(activity.turnState(undone, record)).toBe("out_of_date");
  });

  it("keeps what the person edited since, keeps the frame that holds it, and says so", async () => {
    const activity = await load();
    const { after, record } = placed(activity);
    const note = after.items.find(item => item.id === record.items.find(made => made.text === "Cluttered desk")!.id)!;
    // Editing clears the agent's mark: the note is the person's now.
    const edited = apply(after, [{ op: "put_item", item: { ...note, text: "Cluttered desk, two monitors", made_by: null } }]);
    const { ops, kept } = activity.undoTurnOps(edited, record);
    const next = apply(edited, ops);
    expect(next.items.some(item => item.id === note.id)).toBe(true);
    expect(next.items.some(item => item.id === note.parent)).toBe(true);
    expect(kept).toBe(1);
    expect(activity.keptMessage(kept)).toBe("1 item was edited since and stays.");
    expect(activity.keptMessage(2)).toBe("2 items were edited since and stay.");
    expect(activity.turnState(next, record)).toBe("applied");
    expect(activity.turnState(next, { ...record, undone: true })).toBe("undone");
  });

  it("survives a reload, newest first, and keeps 50 turns", async () => {
    let activity = await load();
    const { record } = placed(activity);
    activity.recordBoardTurn("project", record);
    activity.recordBoardTurn("project", { ...record, proposalId: "p2", at: 2000 });
    activity.markBoardTurnUndone("project", "p1");
    activity = await load();
    const turns = activity.boardActivity("project");
    expect(turns.map(turn => [turn.proposalId, turn.undone])).toEqual([["p2", false], ["p1", true]]);
    expect(turns[1].items).toHaveLength(4);
    for (let index = 0; index < 60; index += 1) activity.recordBoardTurn("project", { ...record, proposalId: "q" + index });
    expect(activity.boardActivity("project")).toHaveLength(activity.BOARD_ACTIVITY_LIMIT);
    expect(activity.boardActivity("other")).toEqual([]);
  });

  it("takes back edits and reviewed removals, and keeps an edit the person changed again", async () => {
    const activity = await load();
    const before = doc();
    const BEAT = "a1000000-0000-4000-8000-000000000005", SHAPE = "a1000000-0000-4000-8000-000000000007";
    const beat = before.items.find(item => item.id === BEAT)!;
    const edit: BoardOp[] = [{ op: "put_item", item: { ...beat, text: "Reveal it slowly" } }, { op: "put_arrow", arrow: { ...before.arrows[0], label: "cut" } }];
    let record = activity.turnRecord(before, edit, { proposalId: "p3", requestId: null, client: "Codex", at: 1, summary: "Changed 2 items", rationale: "" });
    const edited = apply(before, edit);
    // The person approves a removal later; it joins the same turn.
    const removal: BoardOp[] = [{ op: "remove_item", id: SHAPE }];
    record = activity.mergeTurn(record, edited, removal);
    const after = apply(edited, removal);
    expect(activity.turnState(after, record)).toBe("applied");
    const { ops, kept } = activity.undoTurnOps(after, record);
    expect(kept).toBe(0);
    const undone = apply(after, ops);
    expect(undone.items.find(item => item.id === BEAT)!.text).toBe("Reveal the logo");
    expect(undone.arrows[0].label).toBe(before.arrows[0].label);
    expect({ ...undone.items.find(item => item.id === SHAPE), seq: 0 }).toEqual({ ...before.items.find(item => item.id === SHAPE), seq: 0 });

    // Edited again by the person: that edit stays, and is counted.
    const mine = apply(after, [{ op: "put_item", item: { ...after.items.find(item => item.id === BEAT)!, text: "My words", made_by: null } }]);
    const again = activity.undoTurnOps(mine, record);
    expect(again.kept).toBe(1);
    expect(apply(mine, again.ops).items.find(item => item.id === BEAT)!.text).toBe("My words");
  });
});
