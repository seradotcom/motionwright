import { describe, expect, it } from "vitest";
import fixture from "./fixtures/planning-board-v1.json";
import { readAssistantBoardProposal } from "../assistantExchange";
import { agentTurnMessage, boardAgentTurn, liveBoardTarget } from "./boardAgentTurn";
import { applyBoardOps, createBoardItem } from "./boardModel";
import { rectsIntersect } from "./boardViewport";
import type { PlanningBoardDocument } from "./planningBoardContract";

const doc = () => structuredClone(fixture) as unknown as PlanningBoardDocument;
const SOURCE = { project_id: fixture.project_id, generation: "gen", branch_id: "main", revision: 3, board_revision: fixture.board_revision };
const OPENING = "a1000000-0000-4000-8000-000000000001";
const REVEAL = "a1000000-0000-4000-8000-000000000002";
const scenes = [{ id: "b2000000-0000-4000-8000-000000000001", name: "Opening" }];

function turn(ops: unknown[], board = doc(), anchor = { x: 0, y: 900 }) {
  const raw = JSON.stringify({ schema: "motionwright.assistant-board-proposal/1", source: SOURCE, rationale: "Plan the middle.", ops });
  const proposal = readAssistantBoardProposal(raw, liveBoardTarget(board, SOURCE));
  const result = boardAgentTurn(board, proposal, scenes, anchor);
  const next = applyBoardOps(board, { project_id: board.project_id, expected_board_revision: board.board_revision, ops: result.ops });
  return { proposal, result, next };
}

describe("an agent turn on the board", () => {
  it("adds 3 frames, 5 notes and 2 arrows in one batch, marked and unlinked, without covering anything", () => {
    const board = doc();
    const { result, next } = turn([
      { op: "add_frame", ref: "f1", name: "The problem", after: REVEAL },
      { op: "add_frame", ref: "f2", name: "The fix", after: "f1" },
      { op: "add_frame", ref: "f3", name: "Close" },
      { op: "add_item", ref: "n1", kind: "note", text: "Cluttered desk", parent: "f1" },
      { op: "add_item", ref: "n2", kind: "note", text: "Three tools", parent: "f1" },
      { op: "add_item", ref: "n3", kind: "note", text: "Third note wraps", parent: "f1" },
      { op: "add_item", ref: "n4", kind: "note", text: "One click", parent: "f2" },
      { op: "add_item", ref: "n5", kind: "note", text: "Open question" },
      { op: "add_arrow", from: REVEAL, to: "f1", kind: "then", label: "" },
      { op: "add_arrow", from: "f1", to: "f2", kind: "then", label: "turn" },
    ], board);
    expect(result.counts).toEqual({ frames: 3, notes: 5, text: 0, beats: 0, arrows: 2, changed: 0, removed: 0 });
    expect(next.board_revision).toBe(board.board_revision + 1);
    const added = next.items.filter(item => result.created.includes(item.id));
    expect(added).toHaveLength(8);
    expect(added.every(item => item.made_by === "agent" && item.scene_id === null)).toBe(true);
    for (const item of added) {
      for (const old of board.items) {
        if (item.parent === old.id) continue;
        expect(rectsIntersect(item.rect, old.rect), item.text + " covers " + old.text).toBe(false);
      }
    }
    const frames = added.filter(item => item.kind === "scene_frame");
    for (const card of added.filter(item => item.parent)) {
      const frame = next.items.find(item => item.id === card.parent)!;
      expect(card.rect.y + card.rect.h).toBeLessThanOrEqual(frame.rect.y + frame.rect.h);
    }
    expect(frames[0].rect.x).toBeGreaterThan(board.items.find(item => item.id === REVEAL)!.rect.x);
    expect(agentTurnMessage("Codex", result.counts)).toBe("Codex added 3 draft scenes, 5 notes and 2 arrows");
  });

  it("keeps markdown and HTML as plain text and drops control characters", () => {
    const { next, result } = turn([
      { op: "add_item", ref: "n1", kind: "note", text: "**Bold** <script>alert(1)</script>\u0007 [link](http://x)\nline two" },
      { op: "add_frame", ref: "f1", name: "Name\u0000 with\ttab" },
    ]);
    const note = next.items.find(item => item.id === result.created[1])!;
    expect(note.text).toBe("**Bold** <script>alert(1)</script> [link](http://x)\nline two");
    expect(next.items.find(item => item.id === result.created[0])!.text).toBe("Name with tab");
  });

  it("places a card whose frame was removed since as a loose card, and skips an arrow to it", () => {
    const { proposal, result, next } = turn([
      { op: "add_item", ref: "n1", kind: "note", text: "Orphan", parent: "a1000000-0000-4000-8000-0000000000ff" },
      { op: "add_arrow", from: OPENING, to: "a1000000-0000-4000-8000-0000000000ff", kind: "then", label: "" },
    ]);
    expect(proposal.skipped).toBe(1);
    expect(result.counts.arrows).toBe(0);
    expect(next.items.find(item => item.id === result.created[0])!.parent).toBeNull();
  });

  it("applies on a newer board revision because it only adds", () => {
    const board = doc();
    board.board_revision += 3;
    expect(() => turn([{ op: "add_frame", ref: "f1", name: "Later" }], board)).not.toThrow();
  });

  it("puts what fits in a frame that cannot grow, and the rest just below it, and says so", () => {
    const board = doc();
    const reveal = board.items.find(item => item.id === REVEAL)!;
    // Something sits right under The reveal, so it cannot grow.
    board.items.push({ ...board.items.find(item => item.kind === "shape")!, id: "a1000000-0000-4000-8000-0000000000aa", seq: board.next_seq++,
      rect: { x: reveal.rect.x, y: reveal.rect.y + reveal.rect.h + 8, w: 200, h: 80 } });
    const ops = Array.from({ length: 8 }, (_, index) => ({ op: "add_item", ref: "n" + index, kind: "note", text: "Note " + index, parent: REVEAL }));
    const { result, next } = turn(ops, board);
    const inside = next.items.filter(item => result.created.includes(item.id) && item.parent === REVEAL);
    expect(inside.length).toBeGreaterThan(0);
    expect(inside.length).toBeLessThan(8);
    expect(result.outside).toEqual([{ frame: "The reveal", count: 8 - inside.length }]);
    expect(agentTurnMessage("Codex", result.counts, result.outside)).toBe("Codex added 8 notes. " + (8 - inside.length) + " cards did not fit in The reveal.");
    for (const item of next.items.filter(item => result.created.includes(item.id)))
      for (const old of board.items) if (item.parent !== old.id) expect(rectsIntersect(item.rect, old.rect)).toBe(false);
  });
});

describe("an agent's edits on the board", () => {
  const ID = (n: string) => "a1000000-0000-4000-8000-000000000" + n;
  const ARROW = fixture.arrows[0].id;
  const BEAT = ID("005"), NOTE = ID("004"), SHAPE = ID("007"), VIDEO = ID("006");
  const read = (ops: unknown[], board = doc()) => readAssistantBoardProposal(JSON.stringify({
    schema: "motionwright.assistant-board-proposal/1", source: SOURCE, rationale: "Tidy the plan.", ops }), liveBoardTarget(board, SOURCE));

  // The fixture's arrow leaves a linked frame and carries the person's words; these draft-only boards have neither.
  const drafts = () => {
    const board = doc();
    board.items = board.items.map(item => item.id === OPENING ? { ...item, scene_id: null } : item);
    board.arrows = board.arrows.map(arrow => ({ ...arrow, label: "" }));
    return board;
  };

  it("makes safe edits in the same batch: the agent's own cards, arrows and moves between draft frames", () => {
    const board = drafts();
    const result = boardAgentTurn(board, read([
      { op: "set_text", id: BEAT, text: "Reveal the logo, slowly" },
      { op: "set_arrow", id: ARROW, label: "cut on the sound" },
      { op: "move_to_frame", id: SHAPE, frame: REVEAL },
    ], board), scenes, null);
    expect(result.review).toEqual([]);
    expect(result.counts).toMatchObject({ changed: 3, removed: 0 });
    const next = applyBoardOps(board, { project_id: board.project_id, expected_board_revision: board.board_revision, ops: result.ops });
    expect(next.items.find(item => item.id === BEAT)!.text).toBe("Reveal the logo, slowly");
    expect(next.arrows[0].label).toBe("cut on the sound");
    const shape = next.items.find(item => item.id === SHAPE)!;
    expect(shape.parent).toBe(REVEAL);
    const frame = next.items.find(item => item.id === REVEAL)!;
    expect(shape.rect.y + shape.rect.h).toBeLessThanOrEqual(frame.rect.y + frame.rect.h);
    expect(agentTurnMessage("Codex", result.counts)).toBe("Codex changed 3 items");
  });

  it("holds back removals, replaced text, linked frames and many frames for the person", () => {
    const board = doc();
    const result = boardAgentTurn(board, read([
      { op: "add_item", ref: "n1", kind: "note", text: "New idea" },
      { op: "remove_item", id: SHAPE },
      { op: "set_text", id: NOTE, text: "Room tone only" },
      { op: "set_text", id: OPENING, text: "The cold open" },
      { op: "move_to_frame", id: VIDEO, frame: OPENING },
      { op: "remove_arrow", id: ARROW },
    ], board), scenes, null);
    expect(result.review.map(change => [change.op.op, change.reason])).toEqual([
      ["remove_item", "remove"], ["set_text", "replace"], ["set_text", "linked"], ["move_to_frame", "linked"], ["remove_arrow", "remove"],
    ]);
    expect(result.review[1]).toMatchObject({ what: "Note", before: "Slow push in, no music yet", after: "Room tone only" });
    expect(result.review[0]).toMatchObject({ what: "Shape", before: "Maybe", after: "" });
    // Creating never waits.
    expect(result.counts.notes).toBe(1);
    expect(result.ops.every(op => op.op === "put_item")).toBe(true);
    expect(agentTurnMessage("Codex", result.counts, [], result.review.length)).toBe("Codex added 1 note. 5 changes wait for your review.");

    // Approved later, the same edits are made.
    const approved = boardAgentTurn(board, { source: {}, rationale: "", skipped: 0, gone: 0, ops: result.review.map(change => change.op) }, scenes, null, { reviewed: true });
    const next = applyBoardOps(board, { project_id: board.project_id, expected_board_revision: board.board_revision, ops: approved.ops });
    expect(next.items.some(item => item.id === SHAPE)).toBe(false);
    expect(next.arrows).toHaveLength(0);
    expect(next.items.find(item => item.id === OPENING)!.text).toBe("The cold open");
  });

  it("holds back arrow edits that replace the person's words or touch a linked frame", () => {
    const linkedBoard = doc();
    const linked = boardAgentTurn(linkedBoard, read([{ op: "set_arrow", id: ARROW, kind: "alternative" }], linkedBoard), scenes, null);
    expect(linked.review.map(change => change.reason)).toEqual(["linked"]);
    const board = drafts();
    board.arrows = board.arrows.map(arrow => ({ ...arrow, label: "Match cut" }));
    const replaced = boardAgentTurn(board, read([{ op: "set_arrow", id: ARROW, label: "Hard cut" }], board), scenes, null);
    expect(replaced.review).toMatchObject([{ reason: "replace", before: "Then: Match cut", after: "Then: Hard cut" }]);
    // The relation alone, words kept: safe.
    const kind = boardAgentTurn(board, read([{ op: "set_arrow", id: ARROW, kind: "alternative" }], board), scenes, null);
    expect(kind.review).toEqual([]);
  });

  it("names what a review row would remove: the file, an empty card, and what goes with a frame", () => {
    const board = drafts();
    board.items = board.items.map(item => item.id === NOTE ? { ...item, text: "" } : item);
    const result = boardAgentTurn(board, read([
      { op: "remove_item", id: VIDEO },
      { op: "remove_item", id: NOTE },
      { op: "remove_item", id: OPENING },
    ], board), scenes, null, { assets: new Map([["c3000000-0000-4000-8000-000000000002", "turntable.mp4"]]) });
    expect(result.review.map(change => change.before)).toEqual(["turntable.mp4", "Empty note", "Opening"]);
    expect(result.review[2].note).toBe("Its 2 cards stay on the board. 1 arrow goes with it.");
  });

  it("holds back every frame edit once a turn changes more than 3 frames", () => {
    let board = doc();
    const frames = [1, 2, 3, 4].map(n => ({ ...createBoardItem("scene_frame", { x: n * 800, y: 800, seq: board.next_seq + n, text: "Draft " + n }), made_by: "agent" as const }));
    board = applyBoardOps(board, { project_id: board.project_id, expected_board_revision: board.board_revision, ops: frames.map(item => ({ op: "put_item", item })) });
    const result = boardAgentTurn(board, read(frames.map(frame => ({ op: "set_text", id: frame.id, text: frame.text + "!" })), board), scenes, null);
    expect(result.review.map(change => change.reason)).toEqual(["many_frames", "many_frames", "many_frames", "many_frames"]);
    const three = boardAgentTurn(board, read(frames.slice(0, 3).map(frame => ({ op: "set_text", id: frame.id, text: frame.text + "!" })), board), scenes, null);
    expect(three.review).toEqual([]);
  });

  it("leaves out edits to what changed after the agent read it, and counts them", () => {
    const board = drafts();
    const result = boardAgentTurn(board, read([
      { op: "set_text", id: BEAT, text: "Changed" },
      { op: "set_arrow", id: ARROW, kind: "alternative" },
    ], board), scenes, null, { changedSince: op => op.id === BEAT });
    expect(result.changedSince).toBe(1);
    expect(result.counts.changed).toBe(1);
    expect(result.ops).toHaveLength(1);
  });

  it("refuses edits the bridge's rules forbid in the Studio too", () => {
    const board = doc();
    expect(() => read([{ op: "remove_item", id: OPENING }], board)).toThrow("A frame linked to a scene of the film stays.");
    expect(() => read([{ op: "set_text", id: VIDEO, text: "A turntable" }], board)).toThrow("Media keeps the words");
    expect(() => read([{ op: "remove_item", id: SHAPE }, { op: "set_text", id: SHAPE, text: "x" }], board)).toThrow("removed by an earlier op");
    // Something removed since the read only drops that edit.
    const proposal = read([{ op: "set_text", id: ID("0ff"), text: "gone" }, { op: "set_text", id: BEAT, text: "kept" }], board);
    expect(proposal.gone).toBe(1);
    expect(proposal.ops).toHaveLength(1);
  });
});
