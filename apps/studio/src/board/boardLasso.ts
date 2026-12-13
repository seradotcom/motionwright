import type { BoardItem } from "./planningBoardContract";

export type LassoPoint = { x: number; y: number };

/** Even-odd test: is the point inside the closed polygon? */
export function pointInPolygon(point: LassoPoint, polygon: readonly LassoPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i], b = polygon[j];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** The items whose centre the lasso encloses. The path closes with a straight line back to its start. */
export function lassoHits(items: readonly BoardItem[], points: readonly LassoPoint[]): string[] {
  if (points.length < 3) return [];
  return items.filter(item => pointInPolygon({ x: item.rect.x + item.rect.w / 2, y: item.rect.y + item.rect.h / 2 }, points)).map(item => item.id);
}

/** Shift adds to what was selected, Alt takes away, otherwise the lasso replaces the selection. */
export type LassoMode = "replace" | "add" | "remove";

export function lassoSelection(base: ReadonlySet<string>, hits: readonly string[], mode: LassoMode): Set<string> {
  if (mode === "replace") return new Set(hits);
  const next = new Set(base);
  for (const id of hits) if (mode === "add") next.add(id); else next.delete(id);
  return next;
}

/** An SVG path for the lasso in screen space; closed once the gesture ends. */
export function lassoPath(points: readonly LassoPoint[], closed: boolean): string {
  if (points.length === 0) return "";
  return "M" + points.map(point => Math.round(point.x * 10) / 10 + " " + Math.round(point.y * 10) / 10).join("L") + (closed ? "Z" : "");
}
