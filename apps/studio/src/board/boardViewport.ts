import type { BoardItem, BoardRect } from "./planningBoardContract";

/** A screen point is `world * zoom + (x, y)`. */
export type BoardView = { x: number; y: number; zoom: number };
export type BoardPoint = { x: number; y: number };
export type BoardSize = { width: number; height: number };

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;
export const GRID_STEP = 24;
/** The dot grid shows only where it helps placing things, not as texture. */
export const GRID_MIN_ZOOM = 0.4;
/** The dots fade in between 40% and this zoom, instead of appearing all at once. */
export const GRID_FULL_ZOOM = 0.55;
export const GRID_MAX_ZOOM = 2;
/** Below this, cards are plain blocks without text. */
export const BLOCK_ZOOM = 0.25;
/** Cards this far (in screen px) outside the window still render, so panning never shows holes. */
export const CULL_MARGIN = 160;

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function screenToWorld(view: BoardView, point: BoardPoint): BoardPoint {
  return { x: (point.x - view.x) / view.zoom, y: (point.y - view.y) / view.zoom };
}

export function worldToScreen(view: BoardView, point: BoardPoint): BoardPoint {
  return { x: point.x * view.zoom + view.x, y: point.y * view.zoom + view.y };
}

/** Zooms to `zoom` while the world point under `anchor` (screen) stays put. */
export function zoomAt(view: BoardView, zoom: number, anchor: BoardPoint): BoardView {
  const next = clampZoom(zoom);
  const world = screenToWorld(view, anchor);
  return { zoom: next, x: anchor.x - world.x * next, y: anchor.y - world.y * next };
}

/** Wheel and pinch: a smooth exponential step, so trackpads and wheels feel the same. */
export function wheelZoomFactor(deltaY: number, deltaMode = 0): number {
  const pixels = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.exp(-Math.max(-120, Math.min(120, pixels)) * 0.01);
}

/** Keyboard zoom steps through readable levels. */
const ZOOM_STEPS = [0.1, 0.15, 0.25, 0.33, 0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3, 4];
export function stepZoom(zoom: number, direction: 1 | -1): number {
  if (direction > 0) return ZOOM_STEPS.find(step => step > zoom + 1e-6) ?? MAX_ZOOM;
  return [...ZOOM_STEPS].reverse().find(step => step < zoom - 1e-6) ?? MIN_ZOOM;
}

export function panBy(view: BoardView, dx: number, dy: number): BoardView {
  return { ...view, x: view.x + dx, y: view.y + dy };
}

export function unionRect(rects: readonly BoardRect[]): BoardRect | null {
  if (rects.length === 0) return null;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const rect of rects) {
    left = Math.min(left, rect.x);
    top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.w);
    bottom = Math.max(bottom, rect.y + rect.h);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** Centers `rect` in the window with `padding` screen px around it, never past `maxZoom`. */
export function fitRect(rect: BoardRect, size: BoardSize, padding = 64, maxZoom = 1): BoardView {
  const width = Math.max(1, size.width - padding * 2);
  const height = Math.max(1, size.height - padding * 2);
  const zoom = clampZoom(Math.min(maxZoom, width / Math.max(rect.w, 1), height / Math.max(rect.h, 1)));
  return {
    zoom,
    x: size.width / 2 - (rect.x + rect.w / 2) * zoom,
    y: size.height / 2 - (rect.y + rect.h / 2) * zoom,
  };
}

/**
 * Like fitRect, but never below `minZoom`: when the whole row would need less,
 * it starts from the row's left edge at `minZoom` and leaves the rest to the right.
 */
export function fitRow(rect: BoardRect, size: BoardSize, minZoom: number, padding = 64, maxZoom = 1): BoardView {
  const fitted = fitRect(rect, size, padding, maxZoom);
  if (fitted.zoom >= minZoom) return fitted;
  const zoom = clampZoom(minZoom);
  return { zoom, x: padding - rect.x * zoom, y: size.height / 2 - (rect.y + rect.h / 2) * zoom };
}

/** The part of the world that shows in the window, grown by `margin` screen px. */
export function visibleWorldRect(view: BoardView, size: BoardSize, margin = CULL_MARGIN): BoardRect {
  const topLeft = screenToWorld(view, { x: -margin, y: -margin });
  return { x: topLeft.x, y: topLeft.y, w: (size.width + margin * 2) / view.zoom, h: (size.height + margin * 2) / view.zoom };
}

export function rectsIntersect(a: BoardRect, b: BoardRect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function rectContains(outer: BoardRect, inner: BoardRect): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
}

export function rectContainsPoint(rect: BoardRect, point: BoardPoint): boolean {
  return point.x >= rect.x && point.x <= rect.x + rect.w && point.y >= rect.y && point.y <= rect.y + rect.h;
}

/** Items whose box touches the visible part of the world; the rest are not rendered. */
export function cullItems<T extends Pick<BoardItem, "rect">>(items: readonly T[], view: BoardView, size: BoardSize, margin = CULL_MARGIN): T[] {
  const visible = visibleWorldRect(view, size, margin);
  return items.filter(item => rectsIntersect(item.rect, visible));
}

export function gridVisible(zoom: number): boolean {
  return zoom >= GRID_MIN_ZOOM - 1e-9 && zoom <= GRID_MAX_ZOOM + 1e-9;
}

/** How strong the dots are at this zoom, from 0 to 1. */
export function gridFade(zoom: number): number {
  return Math.max(0, Math.min(1, (zoom - GRID_MIN_ZOOM) / (GRID_FULL_ZOOM - GRID_MIN_ZOOM)));
}

/** Background size and offset of the dot grid for the current view. */
export function gridStyle(view: BoardView): { size: number; offsetX: number; offsetY: number } {
  const size = GRID_STEP * view.zoom;
  const mod = (value: number) => ((value % size) + size) % size;
  return { size, offsetX: mod(view.x), offsetY: mod(view.y) };
}

export function normalizeRect(a: BoardPoint, b: BoardPoint): BoardRect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

/** Rounded percentage for the zoom readout. */
export function zoomLabel(zoom: number): string {
  return Math.round(zoom * 100) + "%";
}

export type ResizeHandle = "nw" | "ne" | "sw" | "se";

/** A resized box with the opposite corner held still and the size kept within limits. */
export function resizeRect(rect: BoardRect, handle: ResizeHandle, dx: number, dy: number, min = 8, max = 20_000): BoardRect {
  const clamp = (value: number) => Math.min(max, Math.max(min, value));
  const west = handle === "nw" || handle === "sw";
  const north = handle === "nw" || handle === "ne";
  const w = clamp(west ? rect.w - dx : rect.w + dx);
  const h = clamp(north ? rect.h - dy : rect.h + dy);
  return { x: west ? rect.x + rect.w - w : rect.x, y: north ? rect.y + rect.h - h : rect.y, w, h };
}
