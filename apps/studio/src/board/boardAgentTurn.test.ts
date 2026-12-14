import { describe, expect, it } from "vitest";
import fixture from "./fixtures/planning-board-v1.json";
import { readAssistantBoardProposal } from "../assistantExchange";
import { agentTurnMessage, boardAgentTurn, liveBoardTarget } from "./boardAgentTurn";
import { applyBoardOps } from "./boardModel";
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
    expect(result.counts).toEqual({ frames: 3, notes: 5, text: 0, beats: 0, arrows: 2 });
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
