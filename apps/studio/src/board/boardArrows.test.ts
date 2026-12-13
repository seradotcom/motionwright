import { describe, expect, it } from "vitest";
import fixture from "./fixtures/planning-board-v1.json";
import { arrowEnd, arrowName, arrowSegments, canConnect, capsuleLayout, distanceToSegment, frameAtPoint, hitArrow, TWO_WAY_OFFSET } from "./boardArrows";
import type { PlanningBoardDocument } from "./planningBoardContract";

const board = () => structuredClone(fixture) as PlanningBoardDocument;
const [OPENING, REVEAL] = ["a1000000-0000-4000-8000-000000000001", "a1000000-0000-4000-8000-000000000002"];

describe("arrow geometry", () => {
  it("draws from edge to edge and splits a two-way pair either side of the line", () => {
    const doc = board();
    const byId = new Map(doc.items.map(item => [item.id, item]));
    const [one] = arrowSegments(doc.arrows, byId);
    expect(one.length).toBeGreaterThan(0);
    const back = { id: "back", from: REVEAL, to: OPENING, label: "" };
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
    expect(arrowName({ id: "a", from: "x", to: "y", label: "Match cut" }, "Opening", "The reveal")).toBe("Arrow from Opening to The reveal: Match cut");
    expect(arrowName({ id: "a", from: "x", to: "y", label: "" }, "Opening", "The reveal")).toBe("Arrow from Opening to The reveal");
  });
});
