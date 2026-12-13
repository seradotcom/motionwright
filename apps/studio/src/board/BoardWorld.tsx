import { memo, useMemo } from "react";
import { Button, IconButton } from "../ui";
import { ExternalLink } from "../studioIcons";
import type { Asset, Project } from "../types";
import { BoardCard, frameTitle, InlineText, type BoardEditPatch, type BoardFrameInfo } from "./BoardCard";
import { ARROW_LABEL_MAX, arrowName, arrowPath, arrowSegments, capsuleLayout, edgePoint, type BoardPointLike } from "./boardArrows";
import { paintOrder } from "./boardModel";
import { frameState, sceneIndex } from "./boardScenes";
import type { BoardArrow, BoardItem, BoardRect } from "./planningBoardContract";
import { BLOCK_ZOOM, rectsIntersect, visibleWorldRect, type BoardSize, type BoardView, type ResizeHandle } from "./boardViewport";

const HANDLES: readonly ResizeHandle[] = ["nw", "ne", "sw", "se"];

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
  selectedArrow?: string | null;
  hoveredArrow?: string | null;
  editingArrow?: string | null;
  onCommitArrow?: (id: string, label: string) => void;
  onCancelArrow?: () => void;
  /** The arrow being drawn: from a frame to the pointer, and the frame it would join. */
  draftArrow?: { from: string; to: BoardPointLike; target: string | null } | null;
  /** Frames an arrow must not cross; such arrows are routed under the row (Structured). */
  arrowRoute?: { obstacles: readonly { id: string; rect: BoardRect }[] };
  /** Resize handles; Structured places cards itself, so it has none. */
  handles?: boolean;
  /** Areas that look like frames but are not items ("Unsorted" in Structured). */
  areas?: readonly { id: string; rect: BoardRect; title: string }[];
  /** The frame or area a card dragged in Structured would join. */
  dropTarget?: string | null;
  /** Cards being dragged in Structured, drawn lifted. */
  lifted?: ReadonlySet<string>;
  /** Section labels above a run of frames ("Drafts"). */
  labels?: readonly { text: string; x: number; y: number }[];
};

/**
 * The transformed layer: cards, arrows and selection handles in board
 * coordinates. Only what touches the window is rendered, and below 25%
 * zoom cards become plain blocks.
 */
export const BoardWorld = memo(function BoardWorld({
  items, arrows, view, size, selection, editingId, project, desktop, onCommitEdit, onCancelEdit, onOpenInEditor,
  hoveredFrame = null, creatingFrame = null, onCreateScene,
  selectedArrow = null, hoveredArrow = null, editingArrow = null, onCommitArrow, onCancelArrow, draftArrow = null,
  handles = true, areas = [], labels = [], dropTarget = null, lifted, arrowRoute,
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

  const segments = useMemo(() => arrowSegments(arrows, byId, arrowRoute), [arrowRoute, arrows, byId]);
  const arrowShapes = segments.filter(({ arrow, points }) => {
    const xs = points.map(point => point.x), ys = points.map(point => point.y);
    const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) + 1, h: Math.max(...ys) - Math.min(...ys) + 1 };
    return arrow.id === selectedArrow || arrow.id === editingArrow || rectsIntersect(box, visible);
  });
  const title = (id: string) => { const item = byId.get(id); return item ? frameTitle(item, frames.get(id)) : "a removed frame"; };
  const draftFrom = draftArrow ? byId.get(draftArrow.from) : undefined;
  const draftLine = draftFrom && draftArrow ? (() => {
    const target = draftArrow.target ? byId.get(draftArrow.target) : undefined;
    const end = target ? edgePoint(target.rect, { x: draftFrom.rect.x + draftFrom.rect.w / 2, y: draftFrom.rect.y + draftFrom.rect.h / 2 }) : draftArrow.to;
    return { start: edgePoint(draftFrom.rect, end), end };
  })() : null;
  const rings = new Set([draftArrow?.from, draftArrow?.target, dropTarget].filter((id): id is string => !!id));

  return <div className="board-world" data-block={block || undefined}
    style={{ transform: "translate(" + view.x + "px, " + view.y + "px) scale(" + view.zoom + ")", ["--board-zoom" as string]: view.zoom }}>
    {labels.map(label => <span key={label.text} className="board-section-label"
      style={{ transform: "translate(" + label.x + "px, " + label.y + "px)" }}>{label.text}</span>)}
    {areas.map(area => <div key={area.id} className="board-card board-frame board-area" data-board-area={area.id}
      data-drop-target={dropTarget === area.id || undefined}
      style={{ transform: "translate(" + area.rect.x + "px, " + area.rect.y + "px)", width: area.rect.w, height: area.rect.h }}>
      {!block && <div className="board-frame-header"><span className="board-frame-name">{area.title}</span></div>}
    </div>)}
    {shown.filter(item => item.kind === "scene_frame").map(item =>
      <BoardCard key={item.id} item={item} asset={undefined} project={project} desktop={desktop} selected={selection.has(item.id)}
        editing={editingId === item.id} block={block} frame={frames.get(item.id)}
        actions={selection.has(item.id) || hoveredFrame === item.id || creatingFrame === item.id} ring={rings.has(item.id)}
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
    {(arrowShapes.length > 0 || draftLine) && <svg className="board-arrows" aria-hidden="true" width="1" height="1">
      <defs>
        <marker id="board-arrow-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"
          markerUnits="userSpaceOnUse">
          <path d="M1 1L9 5L1 9" />
        </marker>
        <marker id="board-arrow-head-strong" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"
          markerUnits="userSpaceOnUse" className="board-arrow-head-strong">
          <path d="M1 1L9 5L1 9" />
        </marker>
      </defs>
      {arrowShapes.map(({ arrow, points }) => {
        const strong = arrow.id === selectedArrow || arrow.id === hoveredArrow || arrow.id === editingArrow;
        return <path key={arrow.id} d={arrowPath(points)} vectorEffect="non-scaling-stroke"
          data-selected={strong || undefined} markerEnd={strong ? "url(#board-arrow-head-strong)" : "url(#board-arrow-head)"} />;
      })}
      {draftLine && <line className="board-arrow-draft" x1={draftLine.start.x} y1={draftLine.start.y} x2={draftLine.end.x} y2={draftLine.end.y}
        vectorEffect="non-scaling-stroke" markerEnd="url(#board-arrow-head)" />}
    </svg>}
    {!block && arrowShapes.map(({ arrow, mid, length }) => {
      const editing = arrow.id === editingArrow;
      const active = arrow.id === selectedArrow || arrow.id === hoveredArrow;
      // At rest the capsule fits the line; in use it shows its words whole.
      const fitted = capsuleLayout(length);
      const layout = active || editing ? { maxWidth: ARROW_LABEL_MAX, above: false } : fitted;
      const name = arrowName(arrow, title(arrow.from), title(arrow.to));
      return <span key={arrow.id} className="board-arrow-label" role={editing ? undefined : "button"} tabIndex={editing ? undefined : 0}
        aria-label={editing ? undefined : name}
        aria-pressed={arrow.id === selectedArrow} data-board-arrow={arrow.id} data-above={layout.above || undefined}
        data-editing={editing || undefined}
        data-empty={!arrow.label && !editing || undefined} data-active={active || editing || undefined}
        data-studio-tooltip={arrow.label || undefined}
        style={{ transform: "translate(" + mid.x + "px, " + mid.y + "px) translate(-50%, -50%)", maxWidth: layout.maxWidth }}>
        {editing && onCommitArrow && onCancelArrow
          ? <InlineText value={arrow.label} multiline={false} placeholder="Describe the transition" label="Transition"
            maxLength={ARROW_LABEL_MAX} className="board-arrow-field" onCommit={label => onCommitArrow(arrow.id, label)} onCancel={onCancelArrow} />
          : arrow.label || "Describe the transition"}
      </span>;
    })}
    {shown.filter(item => item.kind !== "scene_frame").map(item =>
      <BoardCard key={item.id} item={item} asset={item.asset_id ? assets.get(item.asset_id) : undefined} project={project} desktop={desktop}
        selected={selection.has(item.id)} editing={editingId === item.id} block={block} lifted={lifted?.has(item.id)}
        onCommitEdit={onCommitEdit} onCancelEdit={onCancelEdit} />)}
    {handles && single && editingId !== single.id && <div className="board-handles" aria-hidden="true"
      style={{ transform: "translate(" + single.rect.x + "px, " + single.rect.y + "px)", width: single.rect.w, height: single.rect.h }}>
      {HANDLES.map(handle => <span key={handle} className="board-handle" data-board-handle={handle} />)}
    </div>}
  </div>;
});
