import { describe, expect, it } from "vitest";
import fixture from "./fixtures/planning-board-v1.json";
import { createBoardItem } from "./boardModel";
import { draftOrder, layoutAllMedia, layoutByKind, layoutByScene, reorderIndex, reorderOps, sceneChips, STRUCTURED, UNSORTED_ID, zoneSiblings } from "./boardStructured";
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

describe("By kind and All media", () => {
  const scenes = [{ id: "s1", name: "Opening" }];
  const items = [
    frame("f", 1, "s1"), frame("d", 2),
    createBoardItem("video", { id: "v-loose", x: 0, y: 0, seq: 3, asset_id: "a" }),
    createBoardItem("video", { id: "v-draft", x: 0, y: 0, seq: 4, asset_id: "a", parent: "d" }),
    createBoardItem("video", { id: "v-scene", x: 0, y: 0, seq: 5, asset_id: "a", parent: "f" }),
    createBoardItem("audio", { id: "a1", x: 0, y: 0, seq: 6, asset_id: "a" }),
    createBoardItem("note", { id: "n1", x: 0, y: 0, seq: 7, parent: "f" }),
    createBoardItem("beat", { id: "b1", x: 0, y: 0, seq: 8, parent: "d" }),
    createBoardItem("shape", { id: "s", x: 0, y: 0, seq: 9 }),
  ];

  it("stacks one band per kind, in scene order then arrival, leaving out empty bands, frames and shapes", () => {
    const layout = layoutByKind({ items }, scenes);
    expect(layout.bands.map(band => [band.title, band.count])).toEqual([["Video", 3], ["Audio", 1], ["Text", 2]]);
    const x = (id: string) => layout.rects.get(id)!.x;
    expect([x("v-scene"), x("v-draft"), x("v-loose")]).toEqual([16, 16 + 240 + 16, 16 + 2 * (240 + 16)]);
    expect(layout.shown.has("f") || layout.shown.has("s")).toBe(false);
    expect(layout.bands[1].rect.y).toBe(layout.bands[0].rect.y + layout.bands[0].rect.h + 112);
  });

  it("shows media newest first and filters by kind", () => {
    expect([...layoutAllMedia({ items }).rects.keys()]).toEqual(["a1", "v-scene", "v-draft", "v-loose"]);
    expect([...layoutAllMedia({ items }, "audio").rects.keys()]).toEqual(["a1"]);
    expect(layoutAllMedia({ items }, "image").shown.size).toBe(0);
  });

  it("names each card's scene", () => {
    const chips = sceneChips({ items }, scenes);
    expect([chips.get("v-scene"), chips.get("v-draft"), chips.get("v-loose")]).toEqual(["Scene 1", "Draft", "No scene"]);
    expect(chips.has("f")).toBe(false);
  });
});

describe("reordering inside a frame", () => {
  const f = frame("f", 1);
  const card = (id: string, seq: number, kind: "image" | "note" = "image", order?: number) =>
    ({ ...createBoardItem(kind, { id, x: 0, y: 0, seq, parent: "f", asset_id: kind === "image" ? "a" : null }), ...(order === undefined ? {} : { order }) });

  it("puts ordered cards first, then the rest in creation order", () => {
    const doc = { items: [f, card("a", 2), card("b", 3, "image", 1), card("c", 4, "image", 0)], arrows: [] };
    const rects = layoutByScene(doc, []).rects;
    expect(["c", "b", "a"].map(id => rects.get(id)!.x)).toEqual([...["c", "b", "a"].map(id => rects.get(id)!.x)].sort((x, y) => x - y));
  });

  it("orders a card among its own kind run only, and writes the whole run", () => {
    const doc = { items: [f, card("a", 2), card("b", 3), card("c", 4), card("n", 5, "note")], arrows: [] };
    expect(zoneSiblings(doc, "c").map(item => item.id)).toEqual(["a", "b"]);
    const ops = reorderOps(doc, "c", 0);
    expect(ops.map(op => [op.item.id, op.item.order])).toEqual([["c", 0], ["a", 1], ["b", 2]]);
    const next = { ...doc, items: doc.items.map(item => ops.find(op => op.item.id === item.id)?.item ?? item) };
    expect(reorderOps(next, "c", 0)).toEqual([]);
  });

  it("reads the drop point row by row", () => {
    const row = (x: number, y: number) => ({ x, y, w: 100, h: 80 });
    const siblings = [row(0, 0), row(110, 0), row(220, 0), row(0, 90)];
    expect(reorderIndex(siblings, { x: 5, y: 40 })).toBe(0);
    expect(reorderIndex(siblings, { x: 170, y: 40 })).toBe(2);
    expect(reorderIndex(siblings, { x: 400, y: 40 })).toBe(3);
    expect(reorderIndex(siblings, { x: 60, y: 130 })).toBe(4);
  });
});
