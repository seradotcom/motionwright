import { describe, expect, it } from "vitest";
import fixture from "./fixtures/planning-board-v1.json";
import { arrowEnd, arrowName, arrowPath, arrowSegments, canConnect, segmentCrossesRect, capsuleLayout, distanceToSegment, frameAtPoint, hitArrow, trimEnds, TWO_WAY_OFFSET } from "./boardArrows";
import type { BoardArrow, PlanningBoardDocument } from "./planningBoardContract";

const board = () => structuredClone(fixture) as PlanningBoardDocument;
const [OPENING, REVEAL] = ["a1000000-0000-4000-8000-000000000001", "a1000000-0000-4000-8000-000000000002"];

describe("arrow geometry", () => {
  it("draws from edge to edge and splits a two-way pair either side of the line", () => {
    const doc = board();
    const byId = new Map(doc.items.map(item => [item.id, item]));
    const [one] = arrowSegments(doc.arrows, byId);
    expect(one.length).toBeGreaterThan(0);
    const back: BoardArrow = { id: "back", from: REVEAL, to: OPENING, kind: "then", label: "" };
    const [a, b] = arrowSegments([...doc.arrows, back], byId);
    // Horizontal frames: the two lines sit 6 px above and below the single one.
    expect(Math.abs(a.start.y - one.start.y)).toBeCloseTo(TWO_WAY_OFFSET, 5);
    expect(Math.abs(b.start.y - one.start.y)).toBeCloseTo(TWO_WAY_OFFSET, 5);
    expect(Math.sign(a.start.y - one.start.y)).toBe(-Math.sign(b.start.y - one.start.y));
  });

  it("narrows the capsule to the line and lifts it above a short one", () => {
    expect(capsuleLayout(600)).toEqual({ maxWidth: 240, above: false });
    expect(capsuleLayout(120)).toEqual({ maxWidth: 96, above: false });
    expect(capsuleLayout(80)).toEqual({ maxWidth: 240, above: true });
  });

  it("hits the nearest arrow within the tolerance only", () => {
    expect(distanceToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(3);
    expect(distanceToSegment({ x: 14, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(4);
    const doc = board();
    const [segment] = arrowSegments(doc.arrows, new Map(doc.items.map(item => [item.id, item])));
    expect(hitArrow([segment], { x: segment.mid.x, y: segment.mid.y + 5 }, 6)).toBe(segment.arrow.id);
    expect(hitArrow([segment], { x: segment.mid.x, y: segment.mid.y + 9 }, 6)).toBeNull();
  });
});

describe("arrow rules", () => {
  it("joins two different frames, once per direction", () => {
    const doc = board();
    expect(canConnect(doc, OPENING, REVEAL)).toBe(false);
    expect(canConnect(doc, REVEAL, OPENING)).toBe(true);
    expect(canConnect(doc, OPENING, OPENING)).toBe(false);
    const note = doc.items.find(item => item.kind === "note")!;
    expect(canConnect(doc, REVEAL, note.id)).toBe(false);
  });

  it("starts from the frame a card sits in", () => {
    const doc = board();
    const image = doc.items.find(item => item.kind === "image")!;
    expect(arrowEnd(doc, image.id)).toBe(image.parent);
    expect(arrowEnd(doc, OPENING)).toBe(OPENING);
    const loose = doc.items.find(item => item.kind === "video")!;
    expect(arrowEnd(doc, loose.id)).toBeNull();
    const reveal = doc.items.find(item => item.id === REVEAL)!;
    expect(frameAtPoint(doc, { x: reveal.rect.x + 10, y: reveal.rect.y + 10 })).toBe(REVEAL);
    expect(frameAtPoint(doc, { x: -99999, y: -99999 })).toBeNull();
  });

  it("names an arrow by its frames and words", () => {
    expect(arrowName({ id: "a", from: "x", to: "y", kind: "then", label: "Match cut" }, "Opening", "The reveal")).toBe("Arrow from Opening to The reveal: Match cut");
    expect(arrowName({ id: "a", from: "x", to: "y", kind: "then", label: "" }, "Opening", "The reveal")).toBe("Arrow from Opening to The reveal");
  });
});

describe("routing in Structured", () => {
  const frame = (id: string, x: number, h = 300) => ({ id, kind: "scene_frame", rect: { x, y: 0, w: 700, h }, z: 0, parent: null, text: id,
    detail: "", asset_id: null, scene_id: null, shape: null, tone: 0, seq: x } as const);
  const [a, b, c] = [frame("a", 0), frame("b", 764, 500), frame("c", 1528)];
  const byId = new Map([a, b, c].map(item => [item.id, { ...item }]));
  const obstacles = [a, b, c].map(item => ({ id: item.id, rect: item.rect }));

  it("keeps an arrow between neighbours straight", () => {
    const [segment] = arrowSegments([{ id: "x", from: "a", to: "b", kind: "then", label: "" }], byId, { obstacles });
    expect(segment.points).toHaveLength(2);
  });

  it("routes an arrow that would cross a frame under the row, each on its own lane", () => {
    const [first, second] = arrowSegments([
      { id: "x", from: "a", to: "c", kind: "then", label: "" }, { id: "y", from: "c", to: "a", kind: "then", label: "" },
    ], byId, { obstacles });
    expect(first.points).toHaveLength(4);
    // Below the tallest frame (500) by 32, then 16 lower for the next.
    expect(first.points[1].y).toBe(532);
    expect(second.points[1].y).toBe(548);
    expect(first.mid.y).toBe(532);
    expect(first.start.x).not.toBe(second.end.x);
    expect(hitArrow([first], { x: 1000, y: 534 }, 6)).toBe("x");
    expect(arrowPath(first.points)).toContain("Q");
  });

  it("finds segments that cross a rect", () => {
    expect(segmentCrossesRect({ x: 0, y: 50 }, { x: 300, y: 50 }, { x: 100, y: 0, w: 100, h: 100 })).toBe(true);
    expect(segmentCrossesRect({ x: 0, y: 150 }, { x: 300, y: 150 }, { x: 100, y: 0, w: 100, h: 100 })).toBe(false);
  });
});

describe("trimEnds", () => {
  it("pulls both ends in along their own segments and never past the middle", () => {
    expect(trimEnds([{ x: 0, y: 0 }, { x: 100, y: 0 }], 6)).toEqual([{ x: 6, y: 0 }, { x: 94, y: 0 }]);
    expect(trimEnds([{ x: 0, y: 0 }, { x: 0, y: 50 }, { x: 80, y: 50 }], 10)).toEqual([{ x: 0, y: 10 }, { x: 0, y: 50 }, { x: 70, y: 50 }]);
    expect(trimEnds([{ x: 0, y: 0 }, { x: 8, y: 0 }], 6)).toEqual([{ x: 4, y: 0 }, { x: 4, y: 0 }]);
  });
});
