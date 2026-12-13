import type { BoardArrow, BoardItem, BoardRect, PlanningBoardDocument } from "./planningBoardContract";

/** Arrows join two scene frames, one per direction. These are their geometry and rules. */

export type BoardPointLike = { x: number; y: number };
/** `points` is the drawn path: two points for a straight arrow, four for one routed under the row. */
export type ArrowSegment = {
  arrow: BoardArrow; start: BoardPointLike; end: BoardPointLike; mid: BoardPointLike; length: number; points: BoardPointLike[];
};

/** Two arrows between the same frames sit this far either side of the centre line. */
export const TWO_WAY_OFFSET = 6;
export const ARROW_LABEL_MAX = 240;
/** Under this, the capsule leaves the line and sits above it. */
const LABEL_MIN = 64;
/** Pointer distance, in screen pixels, that still hits an arrow. */
export const ARROW_HIT_PX = 6;

function center(rect: BoardRect): BoardPointLike {
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
}

/** Where the segment from `rect`'s center toward `toward` leaves the rect. */
export function edgePoint(rect: BoardRect, toward: BoardPointLike): BoardPointLike {
  const c = center(rect);
  const dx = toward.x - c.x, dy = toward.y - c.y;
  if (dx === 0 && dy === 0) return c;
  const scale = Math.min(Math.abs(rect.w / 2 / (dx || 1e-9)), Math.abs(rect.h / 2 / (dy || 1e-9)));
  return { x: c.x + dx * scale, y: c.y + dy * scale };
}

export function arrowGeometry(from: BoardRect, to: BoardRect, offset = 0) {
  let a = center(from), b = center(to);
  if (offset !== 0) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const length = Math.hypot(dx, dy) || 1;
    // To the left of the direction of travel: the two directions land on opposite sides.
    const nx = dy / length * offset, ny = -dx / length * offset;
    a = { x: a.x + nx, y: a.y + ny };
    b = { x: b.x + nx, y: b.y + ny };
  }
  const shifted = (rect: BoardRect, p: BoardPointLike) => ({ ...rect, x: rect.x + (p.x - center(rect).x), y: rect.y + (p.y - center(rect).y) });
  const start = edgePoint(shifted(from, a), b);
  const end = edgePoint(shifted(to, b), a);
  return { start, end, mid: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }, length: Math.hypot(end.x - start.x, end.y - start.y) };
}

/** Whether the segment a to b passes through the rect (Liang and Barsky clipping). */
export function segmentCrossesRect(a: BoardPointLike, b: BoardPointLike, rect: BoardRect): boolean {
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  const edges: [number, number][] = [[-dx, a.x - rect.x], [dx, rect.x + rect.w - a.x], [-dy, a.y - rect.y], [dy, rect.y + rect.h - a.y]];
  for (const [p, q] of edges) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
    else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t1 - t0 > 1e-6;
}

/** Spacing of routed arrows: the first lane sits 32 below the tallest frame, each next one 16 lower. */
export const ROUTE_GAP = 32;
export const ROUTE_LANE = 16;

/**
 * Edge to edge, straight. With `route`, an arrow whose line would cross
 * another frame goes under the row instead: down from the bottom centre of
 * its frame, along its own lane, and up into the other frame.
 */
export function arrowSegments(arrows: readonly BoardArrow[], byId: ReadonlyMap<string, BoardItem>,
  route?: { obstacles: readonly { id: string; rect: BoardRect }[] }): ArrowSegment[] {
  const pairs = new Set(arrows.map(arrow => arrow.from + ">" + arrow.to));
  const floor = route && route.obstacles.length > 0 ? Math.max(...route.obstacles.map(item => item.rect.y + item.rect.h)) : 0;
  let lane = 0;
  return arrows.flatMap(arrow => {
    const from = byId.get(arrow.from), to = byId.get(arrow.to);
    if (!from || !to) return [];
    const twoWay = pairs.has(arrow.to + ">" + arrow.from);
    const straight = arrowGeometry(from.rect, to.rect, twoWay ? TWO_WAY_OFFSET : 0);
    const blocked = route?.obstacles.some(item => item.id !== arrow.from && item.id !== arrow.to
      && segmentCrossesRect(straight.start, straight.end, item.rect));
    if (!blocked) return [{ arrow, ...straight, points: [straight.start, straight.end] }];
    const y = floor + ROUTE_GAP + ROUTE_LANE * lane++;
    // A two-way pair leaves and arrives 6 px apart, so the ends never overlap.
    const shift = twoWay ? (from.rect.x < to.rect.x ? -TWO_WAY_OFFSET : TWO_WAY_OFFSET) : 0;
    const start = { x: from.rect.x + from.rect.w / 2 + shift, y: from.rect.y + from.rect.h };
    const end = { x: to.rect.x + to.rect.w / 2 + shift, y: to.rect.y + to.rect.h };
    const points = [start, { x: start.x, y }, { x: end.x, y }, end];
    return [{ arrow, start, end, points, mid: { x: (start.x + end.x) / 2, y }, length: Math.abs(end.x - start.x) }];
  });
}

/** Pulls both ends of a polyline in by `gap` along their own segments, so an arrow keeps air from the frames it joins. */
export function trimEnds(points: readonly BoardPointLike[], gap: number): BoardPointLike[] {
  if (points.length < 2 || gap <= 0) return [...points];
  const pull = (from: BoardPointLike, toward: BoardPointLike) => {
    const length = Math.hypot(toward.x - from.x, toward.y - from.y);
    // Never past the segment's middle, so a short arrow does not turn around.
    const step = Math.min(gap, length / 2);
    return length === 0 ? from : { x: from.x + (toward.x - from.x) * step / length, y: from.y + (toward.y - from.y) * step / length };
  };
  const out = [...points];
  out[0] = pull(points[0], points[1]);
  out[out.length - 1] = pull(points[points.length - 1], points[points.length - 2]);
  return out;
}

/** An SVG path through the points with 8 px rounded corners. */
export function arrowPath(points: readonly BoardPointLike[], radius = 8): string {
  if (points.length < 3) return "M" + points.map(p => p.x + " " + p.y).join("L");
  let d = "M" + points[0].x + " " + points[0].y;
  for (let index = 1; index < points.length - 1; index += 1) {
    const [a, b, c] = [points[index - 1], points[index], points[index + 1]];
    const r = Math.min(radius, Math.hypot(b.x - a.x, b.y - a.y) / 2, Math.hypot(c.x - b.x, c.y - b.y) / 2);
    const inAt = { x: b.x - Math.sign(b.x - a.x) * r, y: b.y - Math.sign(b.y - a.y) * r };
    const outAt = { x: b.x + Math.sign(c.x - b.x) * r, y: b.y + Math.sign(c.y - b.y) * r };
    d += "L" + inAt.x + " " + inAt.y + "Q" + b.x + " " + b.y + " " + outAt.x + " " + outAt.y;
  }
  const last = points[points.length - 1];
  return d + "L" + last.x + " " + last.y;
}

/** The capsule never covers the frames it joins: it narrows to the segment, or moves above a short one. */
export function capsuleLayout(length: number): { maxWidth: number; above: boolean } {
  const fits = Math.min(ARROW_LABEL_MAX, length - 24);
  return fits < LABEL_MIN ? { maxWidth: ARROW_LABEL_MAX, above: true } : { maxWidth: fits, above: false };
}

export function distanceToSegment(p: BoardPointLike, a: BoardPointLike, b: BoardPointLike): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** The arrow nearest the point within `tolerance` board units, or null. */
export function hitArrow(segments: readonly ArrowSegment[], point: BoardPointLike, tolerance: number): string | null {
  let best: { id: string; distance: number } | null = null;
  for (const segment of segments) {
    let distance = Infinity;
    for (let index = 1; index < segment.points.length; index += 1) {
      distance = Math.min(distance, distanceToSegment(point, segment.points[index - 1], segment.points[index]));
    }
    if (distance <= tolerance && (!best || distance < best.distance)) best = { id: segment.arrow.id, distance };
  }
  return best?.id ?? null;
}

/** The scene frame an item stands for when drawing an arrow: itself, or the frame it sits in. */
export function arrowEnd(doc: Pick<PlanningBoardDocument, "items">, id: string | null | undefined): string | null {
  const item = id ? doc.items.find(candidate => candidate.id === id) : undefined;
  if (!item) return null;
  return item.kind === "scene_frame" ? item.id : item.parent;
}

/** The topmost frame under a board point. */
export function frameAtPoint(doc: Pick<PlanningBoardDocument, "items">, point: BoardPointLike): string | null {
  const hits = doc.items.filter(item => item.kind === "scene_frame"
    && point.x >= item.rect.x && point.x <= item.rect.x + item.rect.w && point.y >= item.rect.y && point.y <= item.rect.y + item.rect.h);
  hits.sort((a, b) => b.z - a.z || b.seq - a.seq);
  return hits[0]?.id ?? null;
}

export function canConnect(doc: Pick<PlanningBoardDocument, "items" | "arrows">, from: string | null, to: string | null): boolean {
  if (!from || !to || from === to) return false;
  const kinds = new Map(doc.items.map(item => [item.id, item.kind]));
  if (kinds.get(from) !== "scene_frame" || kinds.get(to) !== "scene_frame") return false;
  return !doc.arrows.some(arrow => arrow.from === from && arrow.to === to);
}

export function arrowName(arrow: BoardArrow, fromTitle: string, toTitle: string): string {
  return "Arrow from " + fromTitle + " to " + toTitle + (arrow.label ? ": " + arrow.label : "");
}
