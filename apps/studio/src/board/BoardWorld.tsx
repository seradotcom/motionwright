import { memo, useMemo } from "react";
import { Button, IconButton } from "../ui";
import { ExternalLink } from "../studioIcons";
import type { Asset, Project } from "../types";
import { BoardCard, type BoardEditPatch, type BoardFrameInfo } from "./BoardCard";
import { paintOrder } from "./boardModel";
import { frameState, sceneIndex } from "./boardScenes";
import type { BoardArrow, BoardItem, BoardRect } from "./planningBoardContract";
import { BLOCK_ZOOM, rectsIntersect, visibleWorldRect, type BoardSize, type BoardView, type ResizeHandle } from "./boardViewport";

const HANDLES: readonly ResizeHandle[] = ["nw", "ne", "sw", "se"];

/** Where the segment from `rect`'s center toward `toward` leaves the rect. */
function edgePoint(rect: BoardRect, toward: { x: number; y: number }) {
  const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2;
  const dx = toward.x - cx, dy = toward.y - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const scale = Math.min(Math.abs(rect.w / 2 / (dx || 1e-9)), Math.abs(rect.h / 2 / (dy || 1e-9)));
  return { x: cx + dx * scale, y: cy + dy * scale };
}

export function arrowGeometry(from: BoardRect, to: BoardRect) {
  const fromCenter = { x: from.x + from.w / 2, y: from.y + from.h / 2 };
  const toCenter = { x: to.x + to.w / 2, y: to.y + to.h / 2 };
  const start = edgePoint(from, toCenter);
  const end = edgePoint(to, fromCenter);
  return { start, end, mid: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 } };
}

/** A label wider than its arrow would hide the line, so it moves above it. */
function labelCrowds(label: string, start: { x: number; y: number }, end: { x: number; y: number }) {
  return Math.hypot(end.x - start.x, end.y - start.y) < Math.min(240, label.length * 7 + 20) + 48;
}

export type BoardWorldProps = {
  items: readonly BoardItem[];
  arrows: readonly BoardArrow[];
  view: BoardView;
  size: BoardSize;
  selection: ReadonlySet<string>;
  editingId: string | null;
  project: Project;
  desktop: boolean;
  onCommitEdit: (id: string, patch: BoardEditPatch) => void;
  onCancelEdit: () => void;
  onOpenInEditor: (sceneId: string) => void;
  /** The frame under the pointer, which shows its actions like a selected one. */
  hoveredFrame?: string | null;
  /** The Draft frame whose scene is being created. */
  creatingFrame?: string | null;
  onCreateScene?: (frameId: string) => void;
};

/**
 * The transformed layer: cards, arrows and selection handles in board
 * coordinates. Only what touches the window is rendered, and below 25%
 * zoom cards become plain blocks.
 */
export const BoardWorld = memo(function BoardWorld({
  items, arrows, view, size, selection, editingId, project, desktop, onCommitEdit, onCancelEdit, onOpenInEditor,
  hoveredFrame = null, creatingFrame = null, onCreateScene,
}: BoardWorldProps) {
  const block = view.zoom < BLOCK_ZOOM;
  const assets = useMemo(() => new Map(project.assets.map(asset => [asset.id, asset] as [string, Asset])), [project.assets]);
  const scenes = useMemo(() => sceneIndex(project.scenes), [project.scenes]);
  const frames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) if (item.parent) counts.set(item.parent, (counts.get(item.parent) ?? 0) + 1);
    const info = new Map<string, BoardFrameInfo>();
    for (const item of items) {
      if (item.kind !== "scene_frame") continue;
      const state = frameState(item, scenes);
      info.set(item.id, {
        state: state.state, count: counts.get(item.id) ?? 0,
        number: state.state === "linked" ? state.number : null, sceneName: state.state === "linked" ? state.sceneName : null,
      });
    }
    return info;
  }, [items, scenes]);
  const ordered = useMemo(() => paintOrder(items), [items]);
  const byId = useMemo(() => new Map(items.map(item => [item.id, item])), [items]);
  const visible = visibleWorldRect(view, size);
  // Selected and edited cards always render so focus never falls out of the board.
  const shown = ordered.filter(item => selection.has(item.id) || item.id === editingId || rectsIntersect(item.rect, visible));
  const single = selection.size === 1 ? byId.get([...selection][0]) : undefined;

  const arrowShapes = arrows.flatMap(arrow => {
    const from = byId.get(arrow.from), to = byId.get(arrow.to);
    if (!from || !to) return [];
    const geometry = arrowGeometry(from.rect, to.rect);
    const box = { x: Math.min(geometry.start.x, geometry.end.x), y: Math.min(geometry.start.y, geometry.end.y),
      w: Math.abs(geometry.start.x - geometry.end.x) + 1, h: Math.abs(geometry.start.y - geometry.end.y) + 1 };
    return rectsIntersect(box, visible) ? [{ arrow, ...geometry }] : [];
  });

  return <div className="board-world" data-block={block || undefined}
    style={{ transform: "translate(" + view.x + "px, " + view.y + "px) scale(" + view.zoom + ")", ["--board-zoom" as string]: view.zoom }}>
    {shown.filter(item => item.kind === "scene_frame").map(item =>
      <BoardCard key={item.id} item={item} asset={undefined} project={project} desktop={desktop} selected={selection.has(item.id)}
        editing={editingId === item.id} block={block} frame={frames.get(item.id)}
        actions={selection.has(item.id) || hoveredFrame === item.id || creatingFrame === item.id}
        onCommitEdit={onCommitEdit} onCancelEdit={onCancelEdit} />)}
    {!block && onCreateScene && shown.filter(item => frames.get(item.id)?.state === "draft" && editingId !== item.id
      && (selection.has(item.id) || hoveredFrame === item.id || creatingFrame === item.id)).map(item =>
      <span key={"create-" + item.id} className="board-frame-create"
        style={{ transform: "translate(" + (item.rect.x + item.rect.w - 2) + "px, " + item.rect.y + "px)" }}>
        <Button variant="ghost" size="compact" aria-busy={creatingFrame === item.id || undefined} disabled={creatingFrame !== null}
          data-studio-tooltip="Add this scene to the project"
          onPointerDown={event => event.stopPropagation()} onClick={() => onCreateScene(item.id)}>{creatingFrame === item.id ? "Creating scene" : "Create scene"}</Button>
      </span>)}
    {!block && shown.filter(item => frames.get(item.id)?.state === "linked").map(item =>
      // A sibling of the frame card, not inside it, so no control nests in another.
      <span key={"open-" + item.id} className="board-frame-open"
        style={{ transform: "translate(" + (item.rect.x + item.rect.w - 30) + "px, " + (item.rect.y + 1) + "px)" }}>
        <IconButton icon={ExternalLink} label="Open in editor" size="sm" shape="round"
          onPointerDown={event => event.stopPropagation()} onClick={() => onOpenInEditor(item.scene_id!)} />
      </span>)}
    {arrowShapes.length > 0 && <svg className="board-arrows" aria-hidden="true" width="1" height="1">
      <defs>
        <marker id="board-arrow-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"
          markerUnits="userSpaceOnUse">
          <path d="M1 1L9 5L1 9" />
        </marker>
      </defs>
      {arrowShapes.map(({ arrow, start, end }) =>
        <line key={arrow.id} x1={start.x} y1={start.y} x2={end.x} y2={end.y} vectorEffect="non-scaling-stroke" markerEnd="url(#board-arrow-head)" />)}
    </svg>}
    {!block && arrowShapes.map(({ arrow, mid, start, end }) => arrow.label &&
      <span key={arrow.id} className="board-arrow-label" data-above={labelCrowds(arrow.label, start, end) || undefined} style={{ transform: "translate(" + mid.x + "px, " + mid.y + "px) translate(-50%, -50%)" }}>
        {arrow.label}
      </span>)}
    {shown.filter(item => item.kind !== "scene_frame").map(item =>
      <BoardCard key={item.id} item={item} asset={item.asset_id ? assets.get(item.asset_id) : undefined} project={project} desktop={desktop}
        selected={selection.has(item.id)} editing={editingId === item.id} block={block}
        onCommitEdit={onCommitEdit} onCancelEdit={onCancelEdit} />)}
    {single && editingId !== single.id && <div className="board-handles" aria-hidden="true"
      style={{ transform: "translate(" + single.rect.x + "px, " + single.rect.y + "px)", width: single.rect.w, height: single.rect.h }}>
      {HANDLES.map(handle => <span key={handle} className="board-handle" data-board-handle={handle} />)}
    </div>}
  </div>;
});
