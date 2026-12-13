import type { BoardArrow, BoardItem, BoardRect, PlanningBoardDocument } from "./planningBoardContract";

/** Arrows join two scene frames, one per direction. These are their geometry and rules. */

export type BoardPointLike = { x: number; y: number };
export type ArrowSegment = { arrow: BoardArrow; start: BoardPointLike; end: BoardPointLike; mid: BoardPointLike; length: number };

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

export function arrowSegments(arrows: readonly BoardArrow[], byId: ReadonlyMap<string, BoardItem>): ArrowSegment[] {
  const pairs = new Set(arrows.map(arrow => arrow.from + ">" + arrow.to));
  return arrows.flatMap(arrow => {
    const from = byId.get(arrow.from), to = byId.get(arrow.to);
    if (!from || !to) return [];
    const offset = pairs.has(arrow.to + ">" + arrow.from) ? TWO_WAY_OFFSET : 0;
    return [{ arrow, ...arrowGeometry(from.rect, to.rect, offset) }];
  });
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
    const distance = distanceToSegment(point, segment.start, segment.end);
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
