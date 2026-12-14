import { describe, expect, it } from "vitest";
import fixture from "./fixtures/planning-board-v1.json";
import { createBoardItem } from "./boardModel";
import { BOARD_READ_EMPTY, BOARD_READ_TOO_LARGE, readBoard } from "./boardRead";
import type { PlanningBoardDocument } from "./planningBoardContract";
import type { Asset } from "../types";

const doc = () => structuredClone(fixture) as unknown as PlanningBoardDocument;
const scenes = [{ id: "b2000000-0000-4000-8000-000000000001", name: "Opening" }];
const assets = [{ id: "c3000000-0000-4000-8000-000000000001", name: "table-hero.png" }] as unknown as Asset[];

describe("reading the board for an agent", () => {
  it("lists frames in film order with their cards, loose cards and arrows, and no positions", () => {
    const read = readBoard(doc(), null, scenes, assets);
    if ("error" in read) throw new Error(read.error);
    expect(read.scope).toBe("board");
    expect(read.board.frames.map(frame => [frame.state, frame.name])).toEqual([["linked", "Opening"], ["draft", "The reveal"]]);
    expect(read.board.frames[0].items.map(item => item.kind)).toEqual(["image", "note"]);
    expect(read.board.frames[0].items[0].asset).toEqual({ id: "c3000000-0000-4000-8000-000000000001", name: "table-hero.png", kind: "image" });
    expect(read.board.loose.find(item => item.kind === "video")?.described).toBe(false);
    expect(read.board.arrows).toHaveLength(1);
    expect(read.board.order).toEqual(read.board.frames.map(frame => frame.id));
    expect(JSON.stringify(read)).not.toContain("rect");
  });

  it("a selected card brings its frame with only that card", () => {
    const read = readBoard(doc(), new Set(["a1000000-0000-4000-8000-000000000004"]), scenes, assets);
    if ("error" in read) throw new Error(read.error);
    expect(read.scope).toBe("selection");
    expect(read.board.frames).toHaveLength(1);
    expect(read.board.frames[0].items.map(item => item.id)).toEqual(["a1000000-0000-4000-8000-000000000004"]);
    expect(read.board.arrows).toHaveLength(0);
  });

  it("refuses an empty board and one too large to read at once", () => {
    const empty = { ...doc(), items: [], arrows: [] };
    expect(readBoard(empty, null, [], [])).toEqual({ error: BOARD_READ_EMPTY });
    const big = doc();
    for (let index = 0; index < 200; index += 1) big.items.push(createBoardItem("note", { x: index * 10, y: 2000, seq: big.next_seq++, text: "n" }));
    expect(readBoard(big, null, scenes, assets)).toEqual({ error: BOARD_READ_TOO_LARGE });
  });
});
