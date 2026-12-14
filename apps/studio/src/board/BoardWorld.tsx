import { memo, useMemo } from "react";
import { Button, IconButton } from "../ui";
import { ExternalLink } from "../studioIcons";
import type { Asset, Project } from "../types";
import { BoardCard, frameTitle, InlineText, type BoardEditPatch, type BoardFrameInfo } from "./BoardCard";
import { ARROW_LABEL_MAX, arrowName, RELATION_FIELD_LABELS, RELATION_PLACEHOLDERS, arrowPath, bentPath, arrowSegments, capsuleLayout, edgePoint, trimEnds, type BoardPointLike } from "./boardArrows";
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
  /** Structured: frames that are parts of one scene, marked with a bar and words under them. */
  partGroups?: readonly { ids: readonly string[]; rect: { x: number; y: number; w: number; h: number } }[];
  /** "By kind": surfaces that hold one kind of card, named with their count above. */
  bands?: readonly { id: string; title: string; count: number; rect: { x: number; y: number; w: number; h: number } }[];
  /** The scene each card belongs to, shown on the card in "By kind" and "All media". */
  chips?: ReadonlyMap<string, string>;
  /** Cards here can be selected but not moved. */
  still?: boolean;
  /** "All media": audio cards take the same well as video, so mixed rows stay even. */
  audioWells?: boolean;
  /** Reordering inside a frame: where the card would land, as a 2 px line at screen size. */
  insertLine?: { x: number; y: number; h: number } | null;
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
  handles = true, areas = [], labels = [], partGroups = [], bands = [], chips, still = false, insertLine = null, audioWells = false, dropTarget = null, lifted, arrowRoute,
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
  // Several selected: one shared box 6 px (on screen) around them all.
  const selectionBox = useMemo(() => {
    if (selection.size < 2) return null;
    const rects = [...selection].map(id => byId.get(id)?.rect).filter((rect): rect is BoardRect => !!rect);
    if (rects.length < 2) return null;
    const pad = 6 / view.zoom;
    const x = Math.min(...rects.map(rect => rect.x)) - pad, y = Math.min(...rects.map(rect => rect.y)) - pad;
    return { x, y, w: Math.max(...rects.map(rect => rect.x + rect.w)) + pad - x, h: Math.max(...rects.map(rect => rect.y + rect.h)) + pad - y };
  }, [byId, selection, view.zoom]);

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

  return <div className="board-world" data-block={block || undefined} data-multi={selection.size > 1 || undefined} data-still={still || undefined} data-reordering={insertLine ? "" : undefined}
    style={{ transform: "translate(" + view.x + "px, " + view.y + "px) scale(" + view.zoom + ")", ["--board-zoom" as string]: view.zoom }}>
    {bands.map(band => <div key={band.id} className="board-band" data-board-band={band.id}
      style={{ transform: "translate(" + band.rect.x + "px, " + band.rect.y + "px)", width: band.rect.w, height: band.rect.h }}>
      <span className="board-band-anchor" style={{ transform: "scale(" + 1 / view.zoom + ")" }}>
        <span className="board-band-title">{band.title}</span>
        <span className="board-band-count num">{band.count === 1 ? "1 item" : band.count + " items"}</span>
      </span>
    </div>)}
    {!block && partGroups.map(group => <span key={group.ids.join()} className="board-section-anchor board-parts" aria-hidden="true"
      style={{ transform: "translate(" + group.rect.x + "px, " + (group.rect.y + group.rect.h) + "px) scale(" + 1 / view.zoom + ")",
        ["--board-parts-w" as string]: group.rect.w * view.zoom + "px" }}>
      <span className="board-parts-bar" />
      <span className="board-parts-label">{"One scene in " + group.ids.length + " parts"}</span>
    </span>)}
    {labels.map(label => <span key={label.text} className="board-section-anchor"
      style={{ transform: "translate(" + label.x + "px, " + label.y + "px) scale(" + 1 / view.zoom + ")" }}>
      <span className="board-section-label">{label.text}</span>
    </span>)}
    {areas.map(area => <div key={area.id} className="board-card board-frame board-area" data-board-area={area.id}
      data-drop-target={dropTarget === area.id || undefined}
      style={{ transform: "translate(" + area.rect.x + "px, " + area.rect.y + "px)", width: area.rect.w, height: area.rect.h }}>
      <div className="board-frame-header"><span className="board-frame-name">{area.title}</span></div>
      {!block && !items.some(item => item.parent === null && item.kind !== "scene_frame" && rectsIntersect(item.rect, area.rect))
        && <span className="board-frame-hint">Nothing unsorted</span>}
    </div>)}
    {shown.filter(item => item.kind === "scene_frame").map(item =>
      <BoardCard key={item.id} item={item} asset={undefined} project={project} desktop={desktop} selected={selection.has(item.id)}
        editing={editingId === item.id} block={block} frame={frames.get(item.id)}
        actions={selection.has(item.id) || hoveredFrame === item.id || creatingFrame === item.id} ring={rings.has(item.id)}
        onCommitEdit={onCommitEdit} onCancelEdit={onCancelEdit} />)}
    {!block && shown.filter(item => item.kind === "scene_frame" && editingId !== item.id).map(item => {
      const info = frames.get(item.id);
      const visible = selection.has(item.id) || hoveredFrame === item.id || creatingFrame === item.id;
      const control = info?.state === "linked"
        ? <IconButton icon={ExternalLink} label="Open in editor" size="sm" shape="round"
          onPointerDown={event => event.stopPropagation()} onClick={() => onOpenInEditor(item.scene_id!)} />
        // A selected Draft offers Create scene in its selection bar; the name row offers it on hover.
        : info?.state === "draft" && onCreateScene && (creatingFrame === item.id || (hoveredFrame === item.id && !selection.has(item.id)))
          ? <Button variant="ghost" size="compact" aria-busy={creatingFrame === item.id || undefined} disabled={creatingFrame !== null}
            data-studio-tooltip="Add this scene to the project"
            onPointerDown={event => event.stopPropagation()} onClick={() => onCreateScene(item.id)}>{creatingFrame === item.id ? "Creating scene" : "Create scene"}</Button>
          : null;
      if (!control) return null;
      // A sibling of the frame card, not inside it, so no control nests in another. It sits at the end of the name row, at screen size.
      return <span key={"action-" + item.id} className="board-frame-action" data-visible={visible || undefined}
        data-kind={info?.state === "linked" ? "open" : "create"}
        style={{ transform: "translate(" + (item.rect.x + item.rect.w) + "px, " + item.rect.y + "px) scale(" + 1 / view.zoom + ")" }}>
        <span className="board-frame-action-inner">{control}</span>
      </span>;
    })}
    {(arrowShapes.length > 0 || draftLine) && <svg className="board-arrows" aria-hidden="true" width="1" height="1">
      <defs>
        {(["rest", "hover", "strong"] as const).map(tone => <g key={tone}>
          <marker id={"board-arrow-head-" + tone} viewBox="0 0 10 10" refX="9" refY="5" markerWidth={(tone === "strong" ? 12 : 10) / view.zoom} markerHeight={(tone === "strong" ? 12 : 10) / view.zoom}
            orient="auto-start-reverse" markerUnits="userSpaceOnUse" className={"board-arrow-marker"} data-tone={tone}>
            <path d="M1.5 1.5L9 5L1.5 8.5" />
          </marker>
          <marker id={"board-arrow-tail-" + tone} viewBox="0 0 10 10" refX="5" refY="5" markerWidth={7 / view.zoom} markerHeight={7 / view.zoom}
            markerUnits="userSpaceOnUse" className="board-arrow-marker" data-tone={tone}>
            <circle cx="5" cy="5" r="4.2" />
          </marker>
        </g>)}
      </defs>
      {arrowShapes.map(({ arrow, points, start, end: last, control }) => {
        const strong = arrow.id === selectedArrow || arrow.id === editingArrow;
        const tone = strong ? "strong" : arrow.id === hoveredArrow ? "hover" : "rest";
        // Both ends keep 6 px of air from the frames.
        // Same scene joins two dots; the others end in a head.
        const end = arrow.kind === "same_scene" ? "tail" : "head";
        const d = control ? bentPath({ start, end: last, control }, 6 / view.zoom) : arrowPath(trimEnds(points, 6 / view.zoom));
        return <path key={arrow.id} d={d} vectorEffect="non-scaling-stroke" data-tone={tone}
          data-kind={arrow.kind} markerStart={"url(#board-arrow-tail-" + tone + ")"} markerEnd={"url(#board-arrow-" + end + "-" + tone + ")"} />;
      })}
      {draftLine && <line className="board-arrow-draft" x1={draftLine.start.x} y1={draftLine.start.y} x2={draftLine.end.x} y2={draftLine.end.y}
        vectorEffect="non-scaling-stroke" data-joined={draftArrow?.target ? "" : undefined} markerEnd="url(#board-arrow-head-hover)" />}
    </svg>}
    {!block && arrowShapes.map(({ arrow, mid, length }) => {
      const editing = arrow.id === editingArrow;
      const active = arrow.id === selectedArrow || arrow.id === hoveredArrow;
      // At rest the capsule fits the line; in use it shows its words whole.
      const fitted = capsuleLayout(length * view.zoom);
      const layout = active || editing ? { maxWidth: ARROW_LABEL_MAX, above: false } : fitted;
      const name = arrowName(arrow, title(arrow.from), title(arrow.to));
      return <span key={arrow.id} className="board-arrow-label" role={editing ? undefined : "button"} tabIndex={editing ? undefined : 0}
        aria-label={editing ? undefined : name}
        aria-pressed={arrow.id === selectedArrow} data-board-arrow={arrow.id} data-above={layout.above || undefined}
        data-editing={editing || undefined}
        data-empty={!arrow.label && !editing || undefined} data-active={active || editing || undefined}
        data-studio-tooltip={editing ? undefined : arrow.label || undefined}
        style={{ transform: "translate(" + mid.x + "px, " + mid.y + "px) scale(" + 1 / view.zoom + ") translate(-50%, -50%)", maxWidth: layout.maxWidth }}>
        {editing && onCommitArrow && onCancelArrow
          ? <InlineText value={arrow.label} multiline={false} placeholder={RELATION_PLACEHOLDERS[arrow.kind]} label={RELATION_FIELD_LABELS[arrow.kind]}
            maxLength={ARROW_LABEL_MAX} className="board-inline-field board-arrow-field" onCommit={label => onCommitArrow(arrow.id, label)} onCancel={onCancelArrow} />
          : arrow.label || RELATION_PLACEHOLDERS[arrow.kind]}
      </span>;
    })}
    {shown.filter(item => item.kind !== "scene_frame").map(item =>
      <BoardCard key={item.id} item={item} asset={item.asset_id ? assets.get(item.asset_id) : undefined} project={project} desktop={desktop}
        selected={selection.has(item.id)} editing={editingId === item.id} block={block} lifted={lifted?.has(item.id)} audioWell={audioWells}
        onCommitEdit={onCommitEdit} onCancelEdit={onCancelEdit} />)}
    {chips && !block && shown.filter(item => chips.has(item.id)).map(item => {
      // On the image's corner; audio and text keep their words clear, so it sits at the right end or the bottom.
      const at = item.kind === "audio" ? "translate(" + (item.rect.x + item.rect.w - 8) + "px, " + (item.rect.y + item.rect.h / 2) + "px) translate(-100%, -50%)"
        : item.kind === "note" || item.kind === "text" || item.kind === "beat"
          ? "translate(" + (item.rect.x + 8) + "px, " + (item.rect.y + item.rect.h - 8) + "px) translateY(-100%)"
          : "translate(" + (item.rect.x + 8) + "px, " + (item.rect.y + 8) + "px)";
      const onWell = item.kind === "image" || item.kind === "video" || (item.kind === "audio" && audioWells);
      return <span key={"chip-" + item.id} className="board-scene-chip num" data-tonal={onWell ? undefined : ""} aria-hidden="true"
        style={{ transform: onWell ? "translate(" + (item.rect.x + 8) + "px, " + (item.rect.y + 8) + "px)" : at }}>{chips.get(item.id)}</span>;
    })}
    {insertLine && <span className="board-insert-line" aria-hidden="true"
      style={{ transform: "translate(" + insertLine.x + "px, " + (insertLine.y + 8 / view.zoom) + "px)", height: Math.max(0, insertLine.h - 16 / view.zoom) }} />}
    {selectionBox && <div className="board-selection-box" aria-hidden="true"
      style={{ transform: "translate(" + selectionBox.x + "px, " + selectionBox.y + "px)", width: selectionBox.w, height: selectionBox.h }} />}
    {handles && single && editingId !== single.id && <div className="board-handles" aria-hidden="true" data-kind={single.kind} data-shape={single.shape ?? undefined}
      style={{ transform: "translate(" + single.rect.x + "px, " + single.rect.y + "px)", width: single.rect.w, height: single.rect.h }}>
      {HANDLES.map(handle => <span key={handle} className="board-handle" data-board-handle={handle} />)}
    </div>}
  </div>;
});
