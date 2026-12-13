import { describe, expect, it } from "vitest";
import fixture from "./fixtures/planning-board-v1.json";
import { createBoardItem } from "./boardModel";
import { draftOrder, layoutByScene, STRUCTURED, UNSORTED_ID } from "./boardStructured";
import type { BoardArrow, BoardItem, PlanningBoardDocument } from "./planningBoardContract";

const board = () => structuredClone(fixture) as PlanningBoardDocument;
const OPENING_SCENE = "b2000000-0000-4000-8000-000000000001";
const frame = (id: string, seq: number, scene_id: string | null = null) => createBoardItem("scene_frame", { id, x: 0, y: 0, seq, scene_id });
const arrow = (from: string, to: string): BoardArrow => ({ id: from + to, from, to, kind: "then", label: "" });

describe("draftOrder", () => {
  const drafts = [frame("a", 1), frame("b", 2), frame("c", 3)];
  it("follows a single path of arrows", () => {
    expect(draftOrder({ items: drafts, arrows: [arrow("c", "a")] }, drafts)).toEqual({ order: ["b", "c", "a"], clear: true });
    expect(draftOrder({ items: drafts, arrows: [arrow("b", "c"), arrow("c", "a")] }, drafts)).toEqual({ order: ["b", "c", "a"], clear: true });
  });
  it("uses creation order when arrows branch or loop", () => {
    expect(draftOrder({ items: drafts, arrows: [arrow("a", "b"), arrow("a", "c")] }, drafts)).toEqual({ order: ["a", "b", "c"], clear: false });
    expect(draftOrder({ items: drafts, arrows: [arrow("a", "b"), arrow("b", "a")] }, drafts)).toEqual({ order: ["a", "b", "c"], clear: false });
  });
  it("ignores arrows that touch a linked scene", () => {
    const linked = frame("l", 4, "scene");
    expect(draftOrder({ items: [...drafts, linked], arrows: [arrow("l", "a"), arrow("a", "l")] }, drafts).clear).toBe(true);
  });
});

describe("layoutByScene", () => {
  it("gives the same layout for the same board", () => {
    const doc = board();
    const scenes = [{ id: OPENING_SCENE, name: "Opening" }];
    expect(layoutByScene(doc, scenes)).toEqual(layoutByScene(structuredClone(doc), scenes));
  });

  it("puts linked scenes first, then Drafts after a wider gap, then Unsorted", () => {
    const doc = board();
    const layout = layoutByScene(doc, [{ id: OPENING_SCENE, name: "Opening" }]);
    expect(layout.frames.map(item => item.section)).toEqual(["linked", "draft", "unsorted"]);
    expect(layout.frames.map(item => item.rect.x)).toEqual([0, 736 + 240, 736 + 240 + 736 + 240]);
    expect(layout.frames.every(item => item.rect.y === 0 && item.rect.w === STRUCTURED.frameWidth)).toBe(true);
    expect(layout.draftsLabel?.x).toBe(736 + 240);
    expect(layout.frames.at(-1)?.id).toBe(UNSORTED_ID);
  });

  it("places beats on top, media on the left and notes on the right", () => {
    const parent = frame("f", 1);
    const items: BoardItem[] = [parent,
      createBoardItem("beat", { id: "b1", x: 0, y: 0, seq: 2, parent: "f" }),
      createBoardItem("image", { id: "i1", x: 0, y: 0, seq: 3, parent: "f", asset_id: "x" }),
      createBoardItem("video", { id: "v1", x: 0, y: 0, seq: 4, parent: "f", asset_id: "y" }),
      createBoardItem("note", { id: "n1", x: 0, y: 0, seq: 5, parent: "f" }),
    ];
    const layout = layoutByScene({ items, arrows: [] }, []);
    const at = (id: string) => layout.rects.get(id)!;
    expect(at("b1")).toEqual({ x: 16, y: 20, w: 170, h: 72 });
    // Video comes before images, each kind on its own row.
    expect(at("v1")).toEqual({ x: 16, y: 108, w: 144, h: 108 });
    expect(at("i1")).toEqual({ x: 16, y: 224, w: 144, h: 108 });
    expect(at("n1")).toEqual({ x: 16 + 448 + 16, y: 108, w: 240, h: 120 });
    expect(at("f").h).toBe(224 + 108 + 16);
  });

  it("shows an empty Unsorted only when asked, so a drag can land there", () => {
    const items = [frame("f", 1)];
    expect(layoutByScene({ items, arrows: [] }, []).frames.map(item => item.id)).toEqual(["f"]);
    expect(layoutByScene({ items, arrows: [] }, [], { showEmptyUnsorted: true }).frames.map(item => item.id)).toEqual(["f", UNSORTED_ID]);
  });
});
