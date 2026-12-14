import type { BoardArrow, BoardArrowKind, BoardItem, BoardRect, PlanningBoardDocument } from "./planningBoardContract";

/** Arrows join two scene frames, one per direction. These are their geometry and rules. */

export type BoardPointLike = { x: number; y: number };
/** `points` is the drawn path: two points for a straight arrow, four for one routed under the row. */
export type ArrowSegment = {
  arrow: BoardArrow; start: BoardPointLike; end: BoardPointLike; mid: BoardPointLike; length: number; points: BoardPointLike[];
  /** A bent arrow is one quadratic curve through `mid`; `points` then samples it for hits. */
  control?: BoardPointLike;
};

/** Two arrows between the same frames sit this far either side of the centre line. */
export const TWO_WAY_OFFSET = 6;
export const ARROW_LABEL_MAX = 240;
/** Under this, the capsule leaves the line and sits above it. */
const LABEL_MIN = 64;
/** Pointer distance, in screen pixels, that still hits an arrow. */
export const ARROW_HIT_PX = 7;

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

/** The middle of the straight line between two frames' centres: where an arrow's bend is measured from. */
export function bendOrigin(from: BoardRect, to: BoardRect): BoardPointLike {
  const a = center(from), b = center(to);
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** The point on a quadratic curve at t. */
function quadAt(a: BoardPointLike, c: BoardPointLike, b: BoardPointLike, t: number): BoardPointLike {
  const u = 1 - t;
  return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y };
}

/**
 * A bent arrow: one smooth curve that leaves and reaches the frames' edges and
 * passes through its dragged middle, `bendOrigin + bend`.
 */
export function bentGeometry(from: BoardRect, to: BoardRect, bend: BoardPointLike) {
  const origin = bendOrigin(from, to);
  const through = { x: origin.x + bend.x, y: origin.y + bend.y };
  // The ends face the dragged point, so the arrow leaves and arrives head-on, never along an edge.
  const start = edgePoint(from, through), end = edgePoint(to, through);
  // Through the middle at t = 0.5: the control mirrors the chord's middle about it.
  const control = { x: 2 * through.x - (start.x + end.x) / 2, y: 2 * through.y - (start.y + end.y) / 2 };
  const points = Array.from({ length: 17 }, (_, index) => quadAt(start, control, end, index / 16));
  let length = 0;
  for (let index = 1; index < points.length; index += 1) length += Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y);
  return { start, end, mid: through, control, points, length };
}

/** An SVG path for a bent arrow, with both ends pulled in by `gap` along the curve's own direction. */
export function bentPath(segment: Pick<ArrowSegment, "start" | "end" | "control">, gap: number): string {
  const { start, end, control } = segment;
  if (!control) return "M" + start.x + " " + start.y + "L" + end.x + " " + end.y;
  const pull = (from: BoardPointLike, toward: BoardPointLike) => {
    const length = Math.hypot(toward.x - from.x, toward.y - from.y);
    const step = Math.min(gap, length / 2);
    return length === 0 ? from : { x: from.x + (toward.x - from.x) * step / length, y: from.y + (toward.y - from.y) * step / length };
  };
  const a = pull(start, control), b = pull(end, control);
  return "M" + a.x + " " + a.y + "Q" + control.x + " " + control.y + " " + b.x + " " + b.y;
}

/** Spacing of routed arrows: the first lane sits 32 below the tallest frame, each next one 16 lower. */
export const ROUTE_GAP = 32;
export const ROUTE_LANE = 16;
/** Under a row that has parts of one scene, lanes start below the bar and words that mark them. */
export const ROUTE_GAP_UNDER_PARTS = 112;

/**
 * Edge to edge, straight. With `route`, an arrow whose line would cross
 * another frame goes under the row instead: down from the bottom centre of
 * its frame, along its own lane, and up into the other frame.
 */
export function arrowSegments(arrows: readonly BoardArrow[], byId: ReadonlyMap<string, BoardItem>,
  route?: { obstacles: readonly { id: string; rect: BoardRect }[]; gap?: number; lane?: number; spread?: number }): ArrowSegment[] {
  const pairs = new Set(arrows.filter(arrow => arrow.kind === "then").map(arrow => arrow.from + ">" + arrow.to));
  const floor = route && route.obstacles.length > 0 ? Math.max(...route.obstacles.map(item => item.rect.y + item.rect.h)) : 0;
  const laneStep = route?.lane ?? ROUTE_LANE;
  const spread = route?.spread ?? TWO_WAY_OFFSET * 2;
  // First, which arrows go straight and which go under the row.
  const plans = arrows.flatMap(arrow => {
    const from = byId.get(arrow.from), to = byId.get(arrow.to);
    if (!from || !to) return [];
    if (arrow.bend) return [{ arrow, from, to, straight: arrowGeometry(from.rect, to.rect), blocked: false }];
    // Only two Then arrows can share a pair, one each way.
    const twoWay = arrow.kind === "then" && pairs.has(arrow.to + ">" + arrow.from);
    const straight = arrowGeometry(from.rect, to.rect, twoWay ? TWO_WAY_OFFSET : 0);
    const blocked = !!route?.obstacles.some(item => item.id !== arrow.from && item.id !== arrow.to
      && segmentCrossesRect(straight.start, straight.end, item.rect));
    return [{ arrow, from, to, straight, blocked }];
  });
  // Routed arrows that leave or reach the same frame drop side by side, centred, so none hides another.
  const drops = new Map<string, string[]>();
  for (const plan of plans) if (plan.blocked) for (const id of [plan.arrow.from, plan.arrow.to]) drops.set(id, [...(drops.get(id) ?? []), plan.arrow.id]);
  const dropX = (frame: BoardItem, arrowId: string) => {
    const list = drops.get(frame.id) ?? [arrowId];
    return frame.rect.x + frame.rect.w / 2 + (list.indexOf(arrowId) - (list.length - 1) / 2) * spread;
  };
  let lane = 0;
  return plans.map(({ arrow, from, to, straight, blocked }) => {
    if (arrow.bend) return { arrow, ...bentGeometry(from.rect, to.rect, arrow.bend) };
    if (!blocked) return { arrow, ...straight, points: [straight.start, straight.end] };
    const y = floor + (route?.gap ?? ROUTE_GAP) + laneStep * lane++;
    const start = { x: dropX(from, arrow.id), y: from.rect.y + from.rect.h };
    const end = { x: dropX(to, arrow.id), y: to.rect.y + to.rect.h };
    const points = [start, { x: start.x, y }, { x: end.x, y }, end];
    return { arrow, start, end, points, mid: { x: (start.x + end.x) / 2, y }, length: Math.abs(end.x - start.x) };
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

/** Whether drawing a new arrow (always Then) from `from` to `to` keeps the board valid. */
export function canConnect(doc: Pick<PlanningBoardDocument, "items" | "arrows">, from: string | null, to: string | null): boolean {
  if (!from || !to || from === to) return false;
  const kinds = new Map(doc.items.map(item => [item.id, item.kind]));
  if (kinds.get(from) !== "scene_frame" || kinds.get(to) !== "scene_frame") return false;
  return !doc.arrows.some(arrow => (arrow.from === from && arrow.to === to)
    || (arrow.from === to && arrow.to === from && arrow.kind !== "then"));
}

/**
 * Frames joined by Same scene arrows, as groups of ids in part order:
 * along the chain from the first part when the group is a simple chain, otherwise by creation order.
 * Frames that are not part of any group are left out.
 */
export function sameSceneGroups(doc: Pick<PlanningBoardDocument, "items" | "arrows">, skip?: string): string[][] {
  const links = doc.arrows.filter(arrow => arrow.kind === "same_scene" && arrow.id !== skip);
  const parent = new Map<string, string>();
  const root = (id: string): string => { let at = id; while (parent.get(at) !== undefined && parent.get(at) !== at) at = parent.get(at)!; return at; };
  for (const link of links) {
    for (const id of [link.from, link.to]) if (!parent.has(id)) parent.set(id, id);
    const a = root(link.from), b = root(link.to);
    if (a !== b) parent.set(b, a);
  }
  const seq = new Map(doc.items.map(item => [item.id, item.seq]));
  const groups = new Map<string, string[]>();
  for (const id of parent.keys()) {
    const top = root(id);
    groups.set(top, [...(groups.get(top) ?? []), id]);
  }
  return [...groups.values()].map(ids => {
    ids.sort((a, b) => (seq.get(a) ?? 0) - (seq.get(b) ?? 0));
    const inside = links.filter(link => ids.includes(link.from));
    const next = new Map(inside.map(link => [link.from, link.to]));
    const incoming = new Set(inside.map(link => link.to));
    const firsts = ids.filter(id => !incoming.has(id));
    const chain = inside.length === ids.length - 1 && firsts.length === 1 && next.size === inside.length;
    if (!chain) return ids;
    const ordered = [firsts[0]];
    while (next.has(ordered[ordered.length - 1])) ordered.push(next.get(ordered[ordered.length - 1])!);
    return ordered.length === ids.length ? ordered : ids;
  }).sort((a, b) => (seq.get(a[0]) ?? 0) - (seq.get(b[0]) ?? 0));
}

/** Why an arrow cannot take this relation, or null when it can. Mirrors the board's validation. */
export function relationBlock(doc: Pick<PlanningBoardDocument, "items" | "arrows">, arrowId: string, kind: BoardArrowKind): string | null {
  const arrow = doc.arrows.find(candidate => candidate.id === arrowId);
  if (!arrow || arrow.kind === kind) return null;
  const back = doc.arrows.some(other => other.id !== arrow.id && other.from === arrow.to && other.to === arrow.from);
  if (kind !== "then" && back) return "Remove the arrow going the other way first.";
  if (kind === "same_scene") {
    const scene = new Map(doc.items.map(item => [item.id, item.scene_id]));
    const groups = sameSceneGroups(doc, arrow.id);
    const members = (id: string) => groups.find(group => group.includes(id)) ?? [id];
    const scenes = new Set([...members(arrow.from), ...members(arrow.to)].map(id => scene.get(id)).filter(Boolean));
    if (scenes.size > 1) return "These frames are two different scenes.";
  }
  return null;
}

/** Why an arrow cannot be reversed, or null when it can. */
export function reverseBlock(doc: Pick<PlanningBoardDocument, "arrows">, arrowId: string): string | null {
  const arrow = doc.arrows.find(candidate => candidate.id === arrowId);
  if (!arrow) return null;
  return doc.arrows.some(other => other.id !== arrow.id && other.from === arrow.to && other.to === arrow.from)
    ? "There is already an arrow each way." : null;
}

export const RELATION_NAMES: Record<BoardArrowKind, string> = { then: "Then", same_scene: "Same scene", alternative: "Alternative" };
export const RELATION_PLACEHOLDERS: Record<BoardArrowKind, string> = {
  then: "Describe the transition", same_scene: "Describe how the parts join", alternative: "Describe what changes",
};
export const RELATION_FIELD_LABELS: Record<BoardArrowKind, string> = {
  then: "Transition", same_scene: "How the parts join", alternative: "What changes",
};

export function arrowName(arrow: BoardArrow, fromTitle: string, toTitle: string): string {
  const name = arrow.kind === "same_scene" ? fromTitle + " and " + toTitle + ", same scene"
    : arrow.kind === "alternative" ? toTitle + ", alternative to " + fromTitle
      : "Arrow from " + fromTitle + " to " + toTitle;
  return name + (arrow.label ? ": " + arrow.label : "");
}
