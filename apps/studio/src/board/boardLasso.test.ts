import { describe, expect, it } from "vitest";
import { createBoardItem } from "./boardModel";
import { lassoHits, lassoPath, lassoSelection, pointInPolygon } from "./boardLasso";

const square = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];

describe("lasso", () => {
  it("tests points against the closed path", () => {
    expect(pointInPolygon({ x: 50, y: 50 }, square)).toBe(true);
    expect(pointInPolygon({ x: 150, y: 50 }, square)).toBe(false);
    // A concave L: the notch is outside.
    const ell = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 40 }, { x: 40, y: 40 }, { x: 40, y: 100 }, { x: 0, y: 100 }];
    expect(pointInPolygon({ x: 80, y: 80 }, ell)).toBe(false);
    expect(pointInPolygon({ x: 20, y: 80 }, ell)).toBe(true);
  });

  it("selects the items whose centre it encloses", () => {
    const inside = createBoardItem("note", { id: "in", x: 10, y: 10, seq: 1 });
    const half = createBoardItem("note", { id: "half", x: 60, y: 60, seq: 2 });
    const items = [{ ...inside, rect: { x: 10, y: 10, w: 40, h: 40 } }, { ...half, rect: { x: 60, y: 60, w: 100, h: 100 } }];
    expect(lassoHits(items, square)).toEqual(["in"]);
    expect(lassoHits(items, square.slice(0, 2))).toEqual([]);
  });

  it("replaces, adds to or takes from the selection", () => {
    const base = new Set(["a", "b"]);
    expect([...lassoSelection(base, ["c"], "replace")]).toEqual(["c"]);
    expect([...lassoSelection(base, ["c"], "add")].sort()).toEqual(["a", "b", "c"]);
    expect([...lassoSelection(base, ["a"], "remove")]).toEqual(["b"]);
  });

  it("draws an open path while drawing and a closed one at the end", () => {
    expect(lassoPath([{ x: 0, y: 0 }, { x: 10.04, y: 5 }], false)).toBe("M0 0L10 5");
    expect(lassoPath([{ x: 0, y: 0 }, { x: 10, y: 5 }], true)).toBe("M0 0L10 5Z");
  });
});
