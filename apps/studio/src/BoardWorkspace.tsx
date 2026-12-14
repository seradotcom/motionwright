import {
  useCallback, useEffect, useMemo, useRef, useState,
  type FocusEvent as ReactFocusEvent, type JSX, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import "./board-workspace.css";
import { Button, IconButton, Select } from "./ui";
import { Activity as ActivityGlyph, List, Minus, Plus, TriangleAlert } from "./studioIcons";
import { isTypingTarget, singleKeyShortcutsEnabled } from "./shortcuts/registry";
import { type AssistantBoardReference, type AssistantBoardRelation, type AssistantPrefillResult } from "./assistantExchange";
import { boardActivity, markBoardTurnUndone, recordBoardTurn, keptMessage, mergeTurn, setReviewStates, turnPresent, undoTurnOps, type BoardActivityTurn } from "./board/boardActivity";
import { boardAgentTurn, type BoardReviewChange } from "./board/boardAgentTurn";
import BoardNeedsReview from "./board/BoardNeedsReview";
import BoardActivityPanel, { useBoardActivity } from "./board/BoardActivityPanel";
import { addBoardPin, mountBoard, pinOfTurn, removeBoardPin, removeTurnPin, reportTurnReviewed, reportTurnUndone, readSnapshot, saveReadSnapshot, useBoardPins } from "./board/boardAgentTurns";
import { BOARD_READ_TOO_LARGE, readBoard, type BoardRead } from "./board/boardRead";
import type { Asset, Project } from "./types";
import BoardAssetPicker, { boardAssets, boardKindForAsset } from "./board/BoardAssetPicker";
import { plural, type BoardEditPatch } from "./board/BoardCard";
import BoardEmptyState from "./board/BoardEmptyState";
import BoardSelectionBar, { NOTE_TONES } from "./board/BoardSelectionBar";
import BoardOrderNote from "./board/BoardOrderNote";
import BoardAgentCard, { type BoardAskStatus } from "./board/BoardAgentCard";
import { askPlaceholder, boardReferences, boardRelations } from "./board/boardAgent";
import BoardOutline from "./board/BoardOutline";
import BoardQuickInsert, { type QuickInsertKind } from "./board/BoardQuickInsert";
import BoardSelectionMarquee from "./board/BoardSelectionMarquee";
import BoardToolbar, { type BoardTool } from "./board/BoardToolbar";
import BoardUndoToast from "./board/BoardUndoToast";
import { BoardWorld } from "./board/BoardWorld";
import { byPerson, deleteOps, dropTarget, duplicateOps, groupAsSceneOps, insertOps, movingSet, moveOps, resizeOps, updateItemOps } from "./board/boardActions";
import { createBoardItem, DEFAULT_ITEM_SIZE } from "./board/boardModel";
import { matchBoardShortcut } from "./board/boardShortcuts";
import type { BoardUndoEntry } from "./board/boardUndo";
import {
  fitRect, fitRow, gridFade, gridStyle, gridVisible, normalizeRect, panBy, rectContains, rectsIntersect, resizeRect, screenToWorld, stepZoom,
  unionRect, wheelZoomFactor, worldToScreen, zoomAt, zoomLabel, type BoardPoint, type BoardView, type ResizeHandle,
} from "./board/boardViewport";
import { MAX_ARROW_BEND, type BoardArrow, type BoardArrowKind, type BoardBend, type BoardItem, type BoardItemKind, type BoardNoteTone, type BoardOp, type BoardRect, type BoardTextSize } from "./board/planningBoardContract";
import type { PlanningBoardStore } from "./board/planningBoardStore";
import { useBoardDocument } from "./board/useBoardDocument";
import BoardFrameDialog from "./board/BoardFrameDialog";
import { followOnArrow, isLiveLinkedFrame, protectLinkedFrames, sceneIndex, sceneNameForDraft, syncSceneFrames } from "./board/boardScenes";
import { ARROW_HIT_PX, arrowEnd, arrowSegments, bendOrigin, canConnect, frameAtPoint, hitArrow, RELATION_NAMES, relationBlock, reverseBlock, ROUTE_GAP_UNDER_PARTS, sameSceneGroups } from "./board/boardArrows";
import BoardSeparateSceneDialog from "./board/BoardSeparateSceneDialog";
import BoardRenameNote from "./board/BoardRenameNote";
import BoardArrowBar from "./board/BoardArrowBar";
import { newBoardId } from "./board/boardModel";
import { lassoHits, lassoPath, lassoSelection, type LassoMode } from "./board/boardLasso";
import { layoutAllMedia, layoutByKind, layoutByScene, reorderIndex, reorderOps, sceneChips, structuredInsertItem, structuredMoveOps, UNSORTED_ID, zoneSiblings,
  type BoardMediaFilter } from "./board/boardStructured";
import { SegmentedControl } from "./ui";

export type BoardWorkspaceProps = {
  project: Project;
  store: PlanningBoardStore;
  onOpenInEditor: (sceneId: string) => void;
  /**
   * The composer text and the board items it is about. Without `report` the Agent panel opens with them;
   * with it the request is prepared while the panel stays closed, and `report` says what became of it.
   */
  onAskAgent: (prompt: string, board: AssistantBoardReference[], report?: (result: AssistantPrefillResult) => void,
    relations?: AssistantBoardRelation[], boardRead?: BoardReadRequest) => void;
  /** Whether the Agent panel is open. "Ask the Agent" opens its card on the board either way. */
  agentOpen?: boolean;
  /** Opens the Agent panel as it is (after a request from the board, or to connect an agent). */
  onOpenAgent?: () => void;
  /** Where to import new media when the project has none yet. Omitted where nothing can be imported. */
  onImportMedia?: () => void;
  /**
   * Picks a file on this computer and imports it into the project's media; null when the person
   * cancels. Omitted where files cannot be imported (the browser preview).
   */
  onImportFile?: () => Promise<Pick<Asset, "id" | "media_type" | "name"> | null>;
  /** Adds a project scene (a project revision) and resolves to its id. Omitted where scenes cannot be added. */
  onCreateScene?: (name: string) => Promise<string>;
  /** Renames a scene of the project; the board shows the new name once it is saved. */
  onRenameScene?: (sceneId: string, name: string) => Promise<void>;
};

/** "Ask the Agent": the board as the agent reads it, and the board revision it was read at. */
export type BoardReadRequest = { read: BoardRead; boardRevision: number };

type Gesture =
  | { type: "pan"; start: BoardPoint; view: BoardView }
  | { type: "move"; start: BoardPoint; ids: Set<string>; moving: Set<string>; clicked: string; dx: number; dy: number; moved: boolean; shift: boolean }
  | { type: "resize"; start: BoardPoint; id: string; handle: ResizeHandle; rect: BoardRect; next: BoardRect }
  | { type: "marquee"; origin: BoardPoint; current: BoardPoint; base: Set<string> }
  | { type: "lasso"; points: BoardPoint[]; base: Set<string>; mode: LassoMode }
  | { type: "create"; tool: BoardTool; origin: BoardPoint; current: BoardPoint }
  | { type: "arrow"; from: string; current: BoardPoint; moved: boolean }
  /** Dragging an arrow's line or words bends it: its middle follows the pointer. */
  | { type: "bend"; arrowId: string; start: BoardPoint; mid: BoardPoint; origin: BoardPoint; bend: BoardBend | null; moved: boolean };

type Popover = { kind: "insert" | "file"; screen: BoardPoint; world: BoardPoint };

/** The Activity panel's width and margins, kept free when framing or placing the selection bar. */
const ACTIVITY_ROOM = 356;

type Toast = {
  message: string; key: number; action: { label: string; run: () => void } | null;
  /** The undo entry the toast offers to take back: undoing it any other way closes the toast. */
  entry?: BoardUndoEntry;
  /** Frames what was made, offered when it is out of view. */
  show?: () => void;
  showLabel?: string;
};

const NO_MEDIA_REASON = "This project has no media yet. Import files in Media to add them here.";
/** In the browser preview nothing can be read from the computer. */
const BROWSER_FILES_REASON = "Adding files from your computer needs the Motionwright desktop app.";
const DRAG_THRESHOLD = 3;
/** Below this, Structured frames are blocks without words, so "Fit" stops here. */
const STRUCTURED_MIN_FIT = 0.4;
const SHAPES_IN_FREEFORM = "Shapes are placed in Freeform";
const NO_ARROWS: BoardArrow[] = [];
const EDITABLE: ReadonlySet<BoardItemKind> = new Set(["note", "text", "shape", "scene_frame", "beat"]);
const KIND_WORDS: Record<BoardItemKind, string> = {
  image: "image", video: "video", audio: "audio", note: "note", text: "text", shape: "shape", scene_frame: "scene", beat: "beat",
};

const isDesktop = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function toolKind(tool: BoardTool): BoardItemKind | null {
  switch (tool) {
    case "note": return "note";
    case "text": return "text";
    case "rect": case "ellipse": return "shape";
    case "scene": return "scene_frame";
    case "beat": return "beat";
    default: return null;
  }
}

export default function BoardWorkspace({ project, store, onOpenInEditor, onAskAgent, agentOpen = false, onOpenAgent, onImportMedia, onImportFile, onCreateScene, onRenameScene }: BoardWorkspaceProps): JSX.Element {
  const liveScenes = useMemo(() => new Set(project.scenes.map(scene => scene.id)), [project.scenes]);
  const scenesRef = useRef(liveScenes);
  scenesRef.current = liveScenes;
  const board = useBoardDocument(store, project.id, (ops, current) => protectLinkedFrames(ops, current, scenesRef.current));
  const { doc, commit, commitQuiet, setNotice } = board;
  const canvas = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [view, setView] = useState<BoardView>({ x: 0, y: 0, zoom: 1 });
  const [tool, setTool] = useState<BoardTool>("select");
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  // "Ask the Agent" with the panel closed: a pinned card on the board, and the draft kept between openings.
  /** The Agent card: a new question or read, or a pin opened again (`pin` is its request id). */
  const [ask, setAsk] = useState<{ ids: string[]; anchor: BoardPoint; status: BoardAskStatus | null; read: BoardReadRequest | null;
    requestId?: string | null; pin?: string | null } | null>(null);
  const [activity, setActivity] = useState(false);
  const pins = useBoardPins(project.id);
  /** Where the last request was asked from: loose cards from the agent land beside it. */
  const [askDraft, setAskDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  /** A new note takes the colour last chosen on this board. */
  const lastTone = useRef<BoardNoteTone>(0);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [popover, setPopover] = useState<Popover | null>(null);
  const [outline, setOutline] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [hoveredFrame, setHoveredFrame] = useState<string | null>(null);
  const [creatingFrame, setCreatingFrame] = useState<string | null>(null);
  const [frameDialog, setFrameDialog] = useState<{ frameId: string; number: number } | null>(null);
  const [separateDialog, setSeparateDialog] = useState<{ frameId: string; number: number } | null>(null);
  /** The linked frame whose name was asked to change: renaming happens in the editor. */
  const [renameNote, setRenameNote] = useState<string | null>(null);
  const [tabFocus, setTabFocus] = useState(false);
  const [selectedArrow, setSelectedArrow] = useState<string | null>(null);
  const [editingArrow, setEditingArrow] = useState<string | null>(null);
  const [hoveredArrow, setHoveredArrow] = useState<string | null>(null);
  /** Read aloud after a change that has no other visible message. */
  const [spoken, setSpoken] = useState("");
  /** Click, then click: the frame an arrow starts from while the pointer looks for its end. */
  const [arrowFrom, setArrowFrom] = useState<{ from: string; current: BoardPoint } | null>(null);
  const linking = useRef(false);
  const createSceneRef = useRef<((frameId: string) => Promise<void>) | null>(null);
  const freeformView = useRef<BoardView | null>(null);
  const [layoutMotion, setLayoutMotion] = useState(false);
  const lastKeyWasTab = useRef(false);
  const viewRef = useRef(view);
  viewRef.current = view;
  const gestureRef = useRef<Gesture | null>(null);
  const cursor = useRef<BoardPoint | null>(null);
  const pointerFocus = useRef(false);
  const fitted = useRef<string | null>(null);
  const desktop = useMemo(isDesktop, []);
  const mediaAssets = useMemo(() => boardAssets(project.assets), [project.assets]);
  // With no media yet, Add file goes straight to the computer's file picker where there is one.
  const fileUnavailable = mediaAssets.length > 0 || onImportFile ? null : onImportMedia ? NO_MEDIA_REASON : BROWSER_FILES_REASON;

  const updateGesture = (next: Gesture | null) => { gestureRef.current = next; setGesture(next); };
  const undoToast = (message: string, entry: BoardUndoEntry) =>
    setToast({ message, key: Date.now(), entry, action: { label: "Undo", run: () => { board.undoEntry(entry); focusCanvas(); } } });

  // Every scene of the active branch has a linked frame. Not a gesture, so never undone.
  useEffect(() => {
    if (!doc || linking.current || doc.project_id !== project.id) return;
    const ops = syncSceneFrames(doc, project.scenes);
    if (ops.length > 0) commitQuiet(ops, "Show project scenes");
  }, [commitQuiet, doc, project.id, project.scenes]);

  // The canvas ring shows only when focus arrives with Tab, never after a click or a board key.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { lastKeyWasTab.current = event.key === "Tab"; };
    const onPointer = () => { lastKeyWasTab.current = false; };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener("pointerdown", onPointer, true); };
  }, []);

  // Window size, for culling and fitting.
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => observer?.disconnect();
  }, [outline, doc === null]);

  const structured = doc?.layout_mode === "structured";
  const structuredView = structured ? doc!.structured_view : null;
  const [mediaFilter, setMediaFilter] = useState<BoardMediaFilter>("all");
  const layout = useMemo(() => doc && structuredView === "by_scene"
    ? layoutByScene(doc, project.scenes, { showEmptyUnsorted: gesture?.type === "move" && gesture.moved }) : null,
  [doc, gesture, project.scenes, structuredView]);
  /** "By kind" and "All media": views for looking and selecting. Frames, shapes and arrows are not shown, and nothing moves. */
  const kindLayout = useMemo(() => !doc || !structuredView || structuredView === "by_scene" ? null
    : structuredView === "by_kind" ? layoutByKind(doc, project.scenes) : layoutAllMedia(doc, mediaFilter),
  [doc, mediaFilter, project.scenes, structuredView]);
  const chips = useMemo(() => kindLayout && doc ? sceneChips(doc, project.scenes) : null, [doc, kindLayout, project.scenes]);
  /**
   * Dragging one card inside its own frame in "By scene" reorders it: its neighbours open where it would land.
   * The card itself keeps following the pointer from where it was.
   */
  const reorder = useMemo(() => {
    if (!doc || !layout || gesture?.type !== "move" || !gesture.moved || gesture.ids.size !== 1) return null;
    const card = doc.items.find(item => item.id === gesture.clicked);
    const base = layout.rects.get(gesture.clicked);
    if (!card?.parent || card.kind === "scene_frame" || !base) return null;
    const point = { x: base.x + base.w / 2 + gesture.dx, y: base.y + base.h / 2 + gesture.dy };
    const frame = layout.rects.get(card.parent);
    if (!frame || point.x < frame.x || point.x > frame.x + frame.w || point.y < frame.y || point.y > frame.y + frame.h) return null;
    const siblings = zoneSiblings(doc, card.id).flatMap(item => layout.rects.get(item.id) ?? []);
    const index = reorderIndex(siblings, point);
    const ops = reorderOps(doc, card.id, index);
    const ordered = new Map(ops.map(op => [op.item.id, op.item.order]));
    const preview = layoutByScene({ ...doc, items: doc.items.map(item => ordered.has(item.id) ? { ...item, order: ordered.get(item.id) } : item) }, project.scenes);
    const slot = preview.rects.get(card.id)!;
    // The line stands in the middle of the opened gap.
    return { id: card.id, ops, preview, line: { x: slot.x + slot.w / 2, y: slot.y, h: slot.h } };
  }, [doc, gesture, layout, project.scenes]);
  const placedItems = useMemo(() => {
    if (!doc) return [];
    if (kindLayout) return doc.items.flatMap(item => { const rect = kindLayout.rects.get(item.id); return rect ? [{ ...item, rect }] : []; });
    if (!layout) return doc.items;
    const shown = reorder?.preview ?? layout;
    return doc.items.map(item => {
      const rect = item.id === reorder?.id ? layout.rects.get(item.id) : shown.rects.get(item.id);
      return rect ? { ...item, rect } : item;
    });
  }, [doc, kindLayout, layout, reorder]);

  // In Structured an arrow that would cross another frame is routed under the row.
  // Lanes keep screen-size spacing when zoomed out: 28 px apart, 12 px between drops from one frame.
  const routeZoom = Math.min(view.zoom, 1);
  const arrowRoute = useMemo(() => layout ? {
    obstacles: layout.frames.map(frame => ({ id: frame.id, rect: frame.rect })),
    gap: layout.partGroups.length > 0 ? Math.max(ROUTE_GAP_UNDER_PARTS, 48 / routeZoom) : undefined,
    lane: 28 / routeZoom,
    spread: 12 / routeZoom,
  } : undefined, [layout, routeZoom]);

  const fitTo = useCallback((rect: BoardRect | null, maxZoom = 1) => {
    if (size.width === 0) return;
    if (!rect) { setView({ x: size.width / 2, y: size.height / 2, zoom: 1 }); return; }
    // With Activity open, what is shown fits in the part of the canvas the panel leaves free.
    setView(fitRect(rect, { width: Math.max(240, size.width - (activity ? ACTIVITY_ROOM : 0)), height: size.height }, 72, maxZoom));
  }, [activity, size]);
  const fitAll = useCallback(() => {
    const lanes = doc && arrowRoute ? arrowSegments(doc.arrows, new Map(placedItems.map(item => [item.id, item])), arrowRoute)
      .flatMap(segment => segment.points.map(point => ({ x: point.x, y: point.y, w: 1, h: 1 }))) : [];
    fitTo(unionRect([...placedItems.map(item => item.rect), ...(layout?.frames.map(frame => frame.rect) ?? []), ...lanes]));
  }, [arrowRoute, doc, fitTo, layout, placedItems]);
  // Structured stays readable: "Fit" shows the row from its start at 40% or more; Shift 1 still shows everything.
  const fitStructured = useCallback(() => {
    if (kindLayout && size.width > 0) {
      const rect = unionRect([...placedItems.map(item => item.rect), ...kindLayout.bands.map(band => band.rect)]);
      if (rect) setView(fitRow({ ...rect, y: rect.y - 48, h: rect.h + 48 }, size, STRUCTURED_MIN_FIT, 72));
      return;
    }
    if (!layout || size.width === 0) { fitAll(); return; }
    const rect = unionRect([...placedItems.map(item => item.rect), ...layout.frames.map(frame => frame.rect)]);
    if (!rect) { fitAll(); return; }
    setView(fitRow({ ...rect, y: rect.y - 48, h: rect.h + 48 }, size, STRUCTURED_MIN_FIT, 72));
  }, [fitAll, kindLayout, layout, placedItems, size]);
  /** "By kind" and "All media" open readable: fitted to the width up to 100%, from the top. "Fit" still shows everything. */
  const fitKindTop = useCallback(() => {
    if (!kindLayout || size.width === 0) return;
    const rect = unionRect([...placedItems.map(item => item.rect), ...kindLayout.bands.map(band => band.rect)]);
    if (!rect) return;
    const zoom = Math.min(1, Math.max(STRUCTURED_MIN_FIT, (size.width - 144) / rect.w));
    // By kind: the first band's name 24 px under the top row; All media: the grid at 72 px, under the filters.
    const top = kindLayout.bands.length > 0 ? 24 + 26 + 8 : 72;
    setView({ zoom, x: size.width / 2 - (rect.x + rect.w / 2) * zoom, y: top - rect.y * zoom });
  }, [kindLayout, placedItems, size]);
  const fitSelection = useCallback(() => {
    if (!doc) return;
    const rect = unionRect(placedItems.filter(item => selection.has(item.id)).map(item => item.rect));
    if (rect) fitTo(rect, 2); else fitAll();
  }, [doc, fitAll, fitTo, placedItems, selection]);

  const toggleLayout = useCallback((mode?: "freeform" | "structured") => {
    if (!doc) return;
    const next = mode ?? (doc.layout_mode === "structured" ? "freeform" : "structured");
    if (next === doc.layout_mode) return;
    if (next === "structured") freeformView.current = viewRef.current;
    // Cards travel to their places in 180 ms, unless there are too many to animate well.
    const visibleCards = doc.items.filter(item => rectsIntersect(item.rect, {
      ...screenToWorld(viewRef.current, { x: 0, y: 0 }), w: size.width / viewRef.current.zoom, h: size.height / viewRef.current.zoom,
    })).length;
    setLayoutMotion(visibleCards <= 300);
    window.setTimeout(() => setLayoutMotion(false), 260);
    setEditingId(null);
    setEditingArrow(null);
    commitQuiet([{ op: "set_layout", layout_mode: next, structured_view: doc.structured_view }], "Layout");
  }, [commitQuiet, doc, size.height, size.width]);

  const chooseStructuredView = (next: "by_scene" | "by_kind" | "all_media") => {
    if (!doc || doc.structured_view === next) return;
    setEditingId(null);
    setEditingArrow(null);
    setSelectedArrow(null);
    commitQuiet([{ op: "set_layout", layout_mode: "structured", structured_view: next }], "Layout");
  };

  // Structured frames everything; Freeform returns to where you were.
  const shownMode = useRef<string | null>(null);
  useEffect(() => {
    if (!doc || size.width === 0) return;
    const mode = doc.project_id + ":" + doc.layout_mode + (doc.layout_mode === "structured" ? ":" + doc.structured_view + ":" + mediaFilter : "");
    if (shownMode.current === null || !shownMode.current.startsWith(doc.project_id + ":")) { shownMode.current = mode; return; }
    if (shownMode.current === mode) return;
    shownMode.current = mode;
    if (doc.layout_mode === "structured") { if (doc.structured_view === "by_scene") fitStructured(); else fitKindTop(); }
    else if (freeformView.current) setView(freeformView.current);
    else fitAll();
  }, [doc, fitAll, fitKindTop, fitStructured, mediaFilter, size.width]);

  // Open each project's board showing everything on it.
  useEffect(() => {
    if (!doc || size.width === 0 || fitted.current === doc.project_id) return;
    fitted.current = doc.project_id;
    fitAll();
  }, [doc, fitAll, size.width]);

  useEffect(() => {
    setSelection(new Set());
    setEditingId(null);
    setPopover(null);
    setToast(null);
    setFrameDialog(null);
    setSelectedArrow(null);
    setEditingArrow(null);
    setArrowFrom(null);
  }, [project.id]);

  // Drop selection of cards that no longer exist (undo, reload).
  useEffect(() => {
    if (!doc) return;
    const ids = new Set(doc.items.map(item => item.id));
    setSelection(current => [...current].every(id => ids.has(id)) ? current : new Set([...current].filter(id => ids.has(id))));
    if (editingId && !ids.has(editingId)) setEditingId(null);
    const arrows = new Set(doc.arrows.map(arrow => arrow.id));
    if (selectedArrow && !arrows.has(selectedArrow)) setSelectedArrow(null);
    if (editingArrow && !arrows.has(editingArrow)) setEditingArrow(null);
  }, [doc, editingArrow, editingId, selectedArrow]);

  // Selecting cards and selecting an arrow exclude each other.
  useEffect(() => { if (selection.size > 0) setSelectedArrow(null); }, [selection]);
  useEffect(() => {
    if (tool !== "arrow") { setArrowFrom(null); return; }
    // Drawing an arrow starts from a clean slate.
    setSelection(current => current.size ? new Set() : current);
    setSelectedArrow(null);
    setEditingArrow(null);
  }, [tool]);

  const bending = gesture?.type === "bend" && gesture.moved ? gesture : null;
  const shownArrows = useMemo(() => !doc ? NO_ARROWS : bending
    ? doc.arrows.map(arrow => arrow.id === bending.arrowId ? { ...arrow, bend: bending.bend } : arrow) : doc.arrows, [bending, doc]);
  const segments = useMemo(() => doc ? arrowSegments(shownArrows, new Map(placedItems.map(item => [item.id, item])), arrowRoute) : [],
    [arrowRoute, doc, placedItems, shownArrows]);
  const placedDoc = useMemo(() => doc ? { ...doc, items: placedItems } : null, [doc, placedItems]);
  const arrowUnder = (world: BoardPoint) => hitArrow(segments, world, ARROW_HIT_PX / viewRef.current.zoom);

  const createArrow = (from: string, to: string) => {
    if (!doc || !canConnect(doc, from, to)) return;
    const arrow: BoardArrow = { id: newBoardId(), from, to, kind: "then", label: "" };
    setArrowFrom(null);
    setTool("select");
    if (!commit([{ op: "put_arrow", arrow }], "Add arrow")) return;
    setSelection(new Set());
    setSelectedArrow(arrow.id);
    setEditingArrow(arrow.id);
  };

  const commitArrowLabel = useCallback((id: string, label: string) => {
    setEditingArrow(null);
    const arrow = doc?.arrows.find(candidate => candidate.id === id);
    const next = label.trim().slice(0, 240);
    if (arrow && arrow.label !== next) commit([{ op: "put_arrow", arrow: { ...arrow, label: next } }], "Describe the transition");
    requestAnimationFrame(() => canvas.current?.querySelector<HTMLElement>("[data-board-arrow=\"" + CSS.escape(id) + "\"]")?.focus({ preventScroll: true }));
  }, [commit, doc]);
  const cancelArrowLabel = useCallback(() => {
    const id = editingArrow;
    setEditingArrow(null);
    requestAnimationFrame(() => {
      const capsule = id ? canvas.current?.querySelector<HTMLElement>("[data-board-arrow=\"" + CSS.escape(id) + "\"]") : null;
      (capsule ?? canvas.current)?.focus({ preventScroll: true });
    });
  }, [editingArrow]);

  const frameName = (id: string) => (doc ? boardReferences(doc, [id], project.scenes, project.assets)[0]?.label : undefined) ?? "a removed frame";
  const setArrowKind = (id: string, kind: BoardArrowKind) => {
    const arrow = doc?.arrows.find(candidate => candidate.id === id);
    if (!doc || !arrow || arrow.kind === kind || relationBlock(doc, id, kind)) return;
    if (commit([{ op: "put_arrow", arrow: { ...arrow, kind } }], "Set relation")) setSpoken("Relation set to " + RELATION_NAMES[kind] + ".");
  };
  const reverseArrow = (id: string) => {
    const arrow = doc?.arrows.find(candidate => candidate.id === id);
    if (!doc || !arrow || reverseBlock(doc, id)) return;
    if (!commit([{ op: "put_arrow", arrow: { ...arrow, from: arrow.to, to: arrow.from } }], arrow.kind === "same_scene" ? "Swap part order" : "Reverse direction")) return;
    setSpoken(arrow.kind === "same_scene" ? frameName(arrow.to) + " is now the first part."
      : "Arrow now goes from " + frameName(arrow.to) + " to " + frameName(arrow.from) + ".");
  };

  const deleteArrow = (id: string) => {
    if (!doc) return;
    const entry = commit([{ op: "remove_arrow", id }], "Delete arrow");
    setSelectedArrow(null);
    if (entry) undoToast("Deleted an arrow", entry);
    focusCanvas();
  };

  const localPoint = (event: { clientX: number; clientY: number }): BoardPoint => {
    const bounds = canvas.current?.getBoundingClientRect();
    return { x: event.clientX - (bounds?.left ?? 0), y: event.clientY - (bounds?.top ?? 0) };
  };

  // Wheel pans, Ctrl or Cmd + wheel (and trackpad pinch) zooms around the cursor.
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if ((event.target as Element | null)?.closest(".board-popover, .board-inline-field, .board-beat-editor")) return;
      // A selected note whose words do not fit scrolls them first; at its top or bottom the board pans again.
      const words = (event.target as Element | null)?.closest<HTMLElement>(".board-note[data-selected] .board-note-body[data-overflow]");
      if (words && !event.ctrlKey && !event.metaKey && event.deltaY !== 0
        && (event.deltaY < 0 ? words.scrollTop > 0 : words.scrollTop + words.clientHeight < words.scrollHeight - 1)) return;
      event.preventDefault();
      const point = localPoint(event);
      if (event.ctrlKey || event.metaKey) {
        setView(current => zoomAt(current, current.zoom * wheelZoomFactor(event.deltaY, event.deltaMode), point));
      } else {
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1;
        const dx = (event.shiftKey && event.deltaX === 0 ? event.deltaY : event.deltaX) * unit;
        const dy = (event.shiftKey && event.deltaX === 0 ? 0 : event.deltaY) * unit;
        setView(current => panBy(current, -dx, -dy));
      }
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [outline, doc === null]);

  const displayItems = useMemo(() => {
    if (!doc) return [];
    if (kindLayout) return placedItems;
    if (layout) {
      if (gesture?.type === "move" && gesture.moved) {
        return placedItems.map(item => gesture.ids.has(item.id) && item.kind !== "scene_frame"
          ? { ...item, rect: { ...item.rect, x: item.rect.x + gesture.dx, y: item.rect.y + gesture.dy } } : item);
      }
      return placedItems;
    }
    if (gesture?.type === "move" && gesture.moved) {
      return doc.items.map(item => gesture.moving.has(item.id)
        ? { ...item, rect: { ...item.rect, x: item.rect.x + gesture.dx, y: item.rect.y + gesture.dy } } : item);
    }
    if (gesture?.type === "resize") return doc.items.map(item => item.id === gesture.id ? { ...item, rect: gesture.next } : item);
    return doc.items;
  }, [doc, gesture, kindLayout, layout, placedItems]);

  const focusCanvas = () => canvas.current?.focus({ preventScroll: true });

  const viewCenterWorld = () => screenToWorld(viewRef.current, { x: size.width / 2, y: size.height / 2 });
  const cursorWorld = () => cursor.current ? screenToWorld(viewRef.current, cursor.current) : viewCenterWorld();

  const canEdit = useCallback((item: BoardItem | undefined) =>
    !!item && EDITABLE.has(item.kind) && (!!onRenameScene || !isLiveLinkedFrame(item, liveScenes)), [liveScenes, onRenameScene]);

  /** In Structured: the scene under a board point, "Unsorted" when the point is in that area, or null. */
  const structuredPointTarget = useCallback((world: BoardPoint): string | null => {
    if (!layout || !placedDoc) return null;
    const frame = frameAtPoint(placedDoc, world);
    if (frame) return frame;
    const area = layout.frames.find(candidate => candidate.id === UNSORTED_ID);
    return area && world.x >= area.rect.x && world.x <= area.rect.x + area.rect.w && world.y >= area.rect.y && world.y <= area.rect.y + area.rect.h
      ? UNSORTED_ID : null;
  }, [layout, placedDoc]);
  /** In Structured, new cards join the selected scene (or the scene of the selected card), else "Unsorted". */
  const selectionTarget = useCallback((): string => {
    if (!doc) return UNSORTED_ID;
    const chosen = doc.items.filter(item => selection.has(item.id));
    const frame = chosen.find(item => item.kind === "scene_frame") ?? chosen.find(item => item.parent);
    return frame ? (frame.kind === "scene_frame" ? frame.id : frame.parent!) : UNSORTED_ID;
  }, [doc, selection]);

  const insertItem = useCallback((item: BoardItem, edit: boolean, target?: string) => {
    if (!doc) return;
    const ops = structured
      ? [{ op: "put_item" as const, item: structuredInsertItem(doc, { ...item, seq: doc.next_seq }, target ?? selectionTarget()) }]
      : insertOps(doc, { ...item, seq: doc.next_seq });
    const entry = commit(ops, "Add " + KIND_WORDS[item.kind]);
    if (!entry) return;
    setSelection(new Set([item.id]));
    // A scene drawn by hand is a scene of the film at once: it joins the project and its list of scenes.
    if (item.kind === "scene_frame" && createSceneRef.current) { focusCanvas(); void createSceneRef.current(item.id); return; }
    setEditingId(edit && EDITABLE.has(item.kind) ? item.id : null);
    if (!edit) focusCanvas();
  }, [commit, doc, selectionTarget, structured]);

  const insertKind = useCallback((kind: BoardItemKind, center: BoardPoint, extra: { shape?: "rect" | "ellipse"; asset?: Asset; target?: string } = {}) => {
    if (!doc) return;
    const size = extra.asset && boardKindForAsset(extra.asset) ? DEFAULT_ITEM_SIZE[boardKindForAsset(extra.asset)!] : DEFAULT_ITEM_SIZE[kind];
    const item = createBoardItem(kind, {
      x: Math.round(center.x - size.w / 2), y: Math.round(center.y - size.h / 2), seq: doc.next_seq,
      shape: extra.shape, asset_id: extra.asset?.id ?? null,
      text: kind === "scene_frame" ? "Untitled scene" : "", tone: kind === "note" ? lastTone.current : 0,
    });
    insertItem(item, kind === "note" || kind === "text" || kind === "beat", extra.target);
  }, [doc, insertItem]);

  /** The computer's file picker: the file joins the project's media and lands on the board here. */
  const importFileAt = useCallback(async (world: BoardPoint) => {
    if (!onImportFile) return;
    try {
      const asset = await onImportFile();
      if (!asset) return;
      if (!boardKindForAsset(asset)) {
        setToast({ message: asset.name + " is in Media. The board shows images, video and audio.", key: Date.now(), action: null });
        return;
      }
      insertKind(boardKindForAsset(asset)!, world, { asset: asset as Asset });
    } catch (error) {
      setToast({ message: "Couldn't add the file. " + (error instanceof Error ? error.message : String(error)), key: Date.now(), action: null });
    }
  }, [onImportFile, insertKind]);
  const openFilePicker = useCallback((screen: BoardPoint, world: BoardPoint) => {
    if (fileUnavailable) { setNotice(fileUnavailable); return; }
    if (mediaAssets.length === 0) { void importFileAt(world); return; }
    setPopover({ kind: "file", screen, world });
  }, [fileUnavailable, setNotice, mediaAssets.length, importFileAt]);

  const toolbarAnchor = () => ({ x: Math.max(12, size.width / 2 - 120), y: Math.max(12, size.height - 340) });

  const pickQuickInsert = (kind: QuickInsertKind) => {
    const target = popover;
    setPopover(null);
    if (!target) return;
    if (kind === "file") { openFilePicker(target.screen, target.world); return; }
    if (kind === "arrow") { setTool("arrow"); focusCanvas(); return; }
    const map: Record<Exclude<QuickInsertKind, "file" | "arrow">, BoardItemKind> = {
      note: "note", text: "text", shape: "shape", ellipse: "shape", scene: "scene_frame", beat: "beat",
    };
    insertKind(map[kind], target.world, { shape: kind === "ellipse" ? "ellipse" : "rect" });
  };

  const deleteSelection = useCallback(() => {
    if (!doc || selection.size === 0) return;
    const chosen = doc.items.filter(item => selection.has(item.id));
    const kept = chosen.filter(item => isLiveLinkedFrame(item, liveScenes));
    const doomed = chosen.filter(item => !kept.includes(item));
    if (doomed.length === 0) {
      const number = kept.length === 1 ? sceneIndex(project.scenes).get(kept[0].scene_id!)?.number : undefined;
      if (number) setFrameDialog({ frameId: kept[0].id, number });
      else setToast({ message: "Scene frames stay on the board", key: Date.now(), action: null });
      return;
    }
    const entry = commit(deleteOps(doc, new Set(doomed.map(item => item.id))), "Delete");
    if (!entry) return;
    setSelection(new Set(kept.map(item => item.id)));
    if (kept.length > 0) setToast({ message: "Scene frames stay on the board", key: Date.now(), action: { label: "Undo", run: () => board.undoEntry(entry) } });
    else undoToast(doomed.length === 1 ? "Deleted " + (doomed[0].kind === "scene_frame" ? "a scene frame" : "a " + KIND_WORDS[doomed[0].kind])
      : "Deleted " + doomed.length + " items", entry);
    focusCanvas();
  }, [board, commit, doc, liveScenes, project.scenes, selection]);

  /** Linking a Draft that is a part of a linked scene first turns its Same scene links into Then, in the same batch. */
  const createScene = useCallback(async (frameId: string, separate = false) => {
    const frame = (board.current() ?? doc)?.items.find(item => item.id === frameId);
    if (!frame || !onCreateScene || creatingFrame) return;
    const name = sceneNameForDraft(frame.text, project.scenes.length);
    setCreatingFrame(frameId);
    linking.current = true;
    try {
      const sceneId = await onCreateScene(name);
      const current = board.current();
      const latest = current?.items.find(item => item.id === frameId);
      const relink: BoardOp[] = separate && current ? current.arrows
        .filter(arrow => arrow.kind === "same_scene" && (arrow.from === frameId || arrow.to === frameId))
        .map(arrow => ({ op: "put_arrow", arrow: { ...arrow, kind: "then" } })) : [];
      const linked = { ...byPerson(latest!), scene_id: sceneId, text: name };
      const follow = latest && current ? followOnArrow({ items: current.items, arrows: current.arrows }, frameId, project.scenes.at(-1)?.id ?? null, newBoardId()) : null;
      if (latest) commitQuiet([...relink, { op: "put_item", item: linked }, ...(follow ? [{ op: "put_arrow" as const, arrow: follow }] : [])], "Create scene");
      const number = project.scenes.length + 1;
      setToast({ message: "Scene " + number + " created", key: Date.now(), action: { label: "Open in editor", run: () => onOpenInEditor(sceneId) } });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      linking.current = false;
      setCreatingFrame(null);
    }
  }, [board, commitQuiet, creatingFrame, doc, onCreateScene, onOpenInEditor, project.scenes.length, setNotice]);

  createSceneRef.current = onCreateScene ? createScene : null;

  /** A Draft that is a part of a scene in the project asks first, since it becomes a separate scene. */
  const requestCreateScene = (frameId: string) => {
    if (!doc) return;
    const group = sameSceneGroups(doc).find(ids => ids.includes(frameId)) ?? [];
    const index = sceneIndex(project.scenes);
    const linked = group.map(id => doc.items.find(item => item.id === id)?.scene_id).find(scene => scene && index.has(scene));
    if (linked) { setSeparateDialog({ frameId, number: index.get(linked)!.number }); return; }
    void createScene(frameId);
  };

  const commitEdit = useCallback((id: string, patch: BoardEditPatch) => {
    setEditingId(null);
    const item = doc?.items.find(candidate => candidate.id === id);
    // A scene of the film is renamed in the project; the frame keeps the same words.
    if (item && onRenameScene && isLiveLinkedFrame(item, liveScenes) && patch.text !== undefined) {
      const name = patch.text.trim();
      const scene = project.scenes.find(candidate => candidate.id === item.scene_id);
      if (name && scene && name !== scene.name) {
        void onRenameScene(scene.id, name).then(() => {
          const latest = board.current()?.items.find(candidate => candidate.id === id);
          if (latest) commitQuiet([{ op: "put_item", item: { ...latest, text: name } }], "Rename scene");
          setSpoken("Scene renamed to " + name + ".");
        }, error => setNotice(error instanceof Error ? error.message : String(error)));
      }
    } else if (doc) commit(updateItemOps(doc, id, patch), "Edit");
    requestAnimationFrame(() => canvas.current?.querySelector<HTMLElement>("[data-board-item=\"" + CSS.escape(id) + "\"]")?.focus({ preventScroll: true }));
  }, [board, commit, commitQuiet, doc, liveScenes, onRenameScene, project.scenes, setNotice]);
  const cancelEdit = useCallback(() => {
    const id = editingId;
    setEditingId(null);
    requestAnimationFrame(() => {
      const card = id ? canvas.current?.querySelector<HTMLElement>("[data-board-item=\"" + CSS.escape(id) + "\"]") : null;
      (card ?? canvas.current)?.focus({ preventScroll: true });
    });
  }, [editingId]);

  const showItem = useCallback((id: string) => {
    setOutline(false);
    setSelection(new Set([id]));
    const item = placedItems.find(candidate => candidate.id === id);
    if (!item) return;
    // Wait for the canvas to be measured again after leaving the outline.
    requestAnimationFrame(() => {
      const element = canvas.current;
      if (!element) return;
      setView(fitRect(item.rect, { width: element.clientWidth, height: element.clientHeight }, 120, 1));
      requestAnimationFrame(() => element.querySelector<HTMLElement>("[data-board-item=\"" + CSS.escape(id) + "\"]")?.focus({ preventScroll: true }));
    });
  }, [placedItems]);

  const showArrow = useCallback((id: string) => {
    const arrow = doc?.arrows.find(candidate => candidate.id === id);
    if (!doc || !arrow) return;
    setOutline(false);
    setSelection(new Set());
    setSelectedArrow(id);
    const rect = unionRect(placedItems.filter(item => item.id === arrow.from || item.id === arrow.to).map(item => item.rect));
    requestAnimationFrame(() => {
      const element = canvas.current;
      if (!element || !rect) return;
      setView(fitRect(rect, { width: element.clientWidth, height: element.clientHeight }, 72, 1));
      requestAnimationFrame(() => element.querySelector<HTMLElement>("[data-board-arrow=\"" + CSS.escape(id) + "\"]")?.focus({ preventScroll: true }));
    });
  }, [doc, placedItems]);

  // ---------- Pointer gestures ----------

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    setTabFocus(false);
    if (!doc || editingId && (event.target as Element).closest(".board-inline-field, .board-beat-editor")) return;
    const target = event.target as Element;
    const point = localPoint(event);
    cursor.current = point;
    const world = screenToWorld(view, point);
    pointerFocus.current = true;
    if (event.button === 1 || (event.button === 0 && (tool === "hand" || spaceHeld))) {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      focusCanvas();
      updateGesture({ type: "pan", start: point, view });
      return;
    }
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const handle = target.closest<HTMLElement>("[data-board-handle]")?.dataset.boardHandle as ResizeHandle | undefined;
    if (handle && selection.size === 1) {
      const item = doc.items.find(candidate => selection.has(candidate.id));
      if (item) { updateGesture({ type: "resize", start: world, id: item.id, handle, rect: item.rect, next: item.rect }); return; }
    }
    if (tool === "arrow") {
      focusCanvas();
      event.preventDefault();
      const end = arrowEnd(doc, target.closest<HTMLElement>("[data-board-item]")?.dataset.boardItem) ?? frameAtPoint(placedDoc!, world);
      if (arrowFrom) {
        if (end && canConnect(doc, arrowFrom.from, end)) createArrow(arrowFrom.from, end);
        else if (!end) setArrowFrom(null);
        return;
      }
      if (end) updateGesture({ type: "arrow", from: end, current: world, moved: false });
      return;
    }
    if (toolKind(tool)) {
      focusCanvas();
      event.preventDefault();
      updateGesture({ type: "create", tool, origin: world, current: world });
      return;
    }
    if (tool === "lasso") {
      // The lasso draws over anything; Shift adds to the selection, Alt takes away.
      focusCanvas();
      event.preventDefault();
      const mode: LassoMode = event.altKey ? "remove" : event.shiftKey ? "add" : "replace";
      setSelectedArrow(null);
      if (mode === "replace") setSelection(new Set());
      updateGesture({ type: "lasso", points: [world], base: new Set(selection), mode });
      return;
    }
    // Cards sit above arrows; a line is hit on empty board or over a frame.
    const overCard = target.closest<HTMLElement>("[data-board-item]")?.dataset.kind;
    const arrowId = target.closest<HTMLElement>("[data-board-arrow]")?.dataset.boardArrow
      ?? (overCard && overCard !== "scene_frame" ? null : arrowUnder(world));
    if (arrowId && !target.closest(".board-arrow-field")) {
      event.preventDefault();
      setSelection(new Set());
      setSelectedArrow(arrowId);
      if (editingArrow && editingArrow !== arrowId) setEditingArrow(null);
      // Focus follows the pointer here, so it draws no keyboard ring: the selection ring is the only one.
      canvas.current?.querySelector<HTMLElement>("[data-board-arrow=\"" + CSS.escape(arrowId) + "\"]")?.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
      const segment = segments.find(candidate => candidate.arrow.id === arrowId);
      const ends = segment && [segment.arrow.from, segment.arrow.to].map(id => placedItems.find(item => item.id === id));
      if (segment && ends && ends[0] && ends[1] && !editingArrow) {
        event.currentTarget.setPointerCapture?.(event.pointerId);
        updateGesture({ type: "bend", arrowId, start: world, mid: segment.mid, origin: bendOrigin(ends[0].rect, ends[1].rect), bend: segment.arrow.bend ?? null, moved: false });
      }
      return;
    }
    setSelectedArrow(null);
    const card = target.closest<HTMLElement>("[data-board-item]")?.dataset.boardItem;
    if (card && structured) {
      // Structured places cards itself: frames stay put, cards can only change scene.
      let next = selection;
      if (event.shiftKey) {
        next = new Set(selection);
        if (next.has(card)) next.delete(card); else next.add(card);
      } else if (!selection.has(card)) next = new Set([card]);
      setSelection(next);
      const cards = new Set([...next].filter(id => doc.items.find(item => item.id === id)?.kind !== "scene_frame"));
      // "By kind" and "All media" only show where cards are: dragging moves nothing.
      if (kindLayout) return;
      if (cards.has(card)) updateGesture({ type: "move", start: world, ids: cards, moving: cards, clicked: card, dx: 0, dy: 0, moved: false, shift: event.shiftKey });
      return;
    }
    if (card) {
      let next = selection;
      if (event.shiftKey) {
        next = new Set(selection);
        if (next.has(card)) next.delete(card); else next.add(card);
        setSelection(next);
        if (!next.has(card)) return;
      } else if (!selection.has(card)) {
        next = new Set([card]);
        setSelection(next);
      }
      updateGesture({ type: "move", start: world, ids: next, moving: movingSet(doc, next), clicked: card, dx: 0, dy: 0, moved: false, shift: event.shiftKey });
      return;
    }
    focusCanvas();
    event.preventDefault();
    const base = event.shiftKey ? new Set(selection) : new Set<string>();
    if (!event.shiftKey) setSelection(new Set());
    updateGesture({ type: "marquee", origin: world, current: world, base });
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const point = localPoint(event);
    cursor.current = point;
    const current = gestureRef.current;
    if (!current && doc) {
      const id = (event.target as Element).closest<HTMLElement>("[data-board-item]")?.dataset.boardItem;
      const item = id ? doc.items.find(candidate => candidate.id === id) : undefined;
      const frame = item?.kind === "scene_frame" ? item.id : item?.parent ?? null;
      const overAction = (event.target as Element).closest(".board-frame-action");
      if (!overAction && frame !== hoveredFrame) setHoveredFrame(frame);
      const world = screenToWorld(viewRef.current, point);
      const overCard = item && item.kind !== "scene_frame";
      const arrow = (event.target as Element).closest<HTMLElement>("[data-board-arrow]")?.dataset.boardArrow
        ?? (overCard || tool !== "select" ? null : arrowUnder(world));
      if (arrow !== hoveredArrow) setHoveredArrow(arrow ?? null);
      if (arrowFrom) setArrowFrom({ ...arrowFrom, current: world });
    }
    if (!current || !doc) return;
    const world = screenToWorld(viewRef.current, point);
    switch (current.type) {
      case "pan":
        setView({ ...current.view, x: current.view.x + point.x - current.start.x, y: current.view.y + point.y - current.start.y });
        return;
      case "move": {
        const dx = world.x - current.start.x, dy = world.y - current.start.y;
        const moved = current.moved || Math.hypot(dx, dy) * viewRef.current.zoom > DRAG_THRESHOLD;
        updateGesture({ ...current, dx: Math.round(dx), dy: Math.round(dy), moved });
        return;
      }
      case "resize":
        updateGesture({ ...current, next: resizeRect(current.rect, current.handle, world.x - current.start.x, world.y - current.start.y) });
        return;
      case "marquee": {
        const rect = normalizeRect(current.origin, world);
        const hits = placedItems.filter(item => item.kind === "scene_frame" ? rectContains(rect, item.rect) : rectsIntersect(rect, item.rect));
        setSelection(new Set([...current.base, ...hits.map(item => item.id)]));
        updateGesture({ ...current, current: world });
        return;
      }
      case "create":
        updateGesture({ ...current, current: world });
        return;
      case "lasso": {
        const last = current.points[current.points.length - 1];
        if (Math.hypot(world.x - last.x, world.y - last.y) * viewRef.current.zoom < 3) return;
        const points = [...current.points, world];
        setSelection(lassoSelection(current.base, lassoHits(placedItems, points), current.mode));
        updateGesture({ ...current, points });
        return;
      }
      case "arrow":
        updateGesture({ ...current, current: world, moved: current.moved || frameAtPoint(placedDoc!, world) !== current.from });
        return;
      case "bend": {
        const dx = world.x - current.start.x, dy = world.y - current.start.y;
        const moved = current.moved || Math.hypot(dx, dy) * viewRef.current.zoom > DRAG_THRESHOLD;
        if (!moved) return;
        const clamp = (value: number) => Math.max(-MAX_ARROW_BEND, Math.min(MAX_ARROW_BEND, Math.round(value)));
        updateGesture({ ...current, moved, bend: { x: clamp(current.mid.x + dx - current.origin.x), y: clamp(current.mid.y + dy - current.origin.y) } });
        return;
      }
    }
  };

  const finishCreate = (current: Extract<Gesture, { type: "create" }>) => {
    const kind = toolKind(current.tool);
    if (!kind || !doc) return;
    const dragged = normalizeRect(current.origin, current.current);
    const drawn = !structured && (kind === "shape" || kind === "scene_frame" || kind === "text") && dragged.w * view.zoom > 8 && dragged.h * view.zoom > 8;
    setTool("select");
    if (structured) {
      insertKind(kind, current.origin, { shape: current.tool === "ellipse" ? "ellipse" : "rect", target: structuredPointTarget(current.origin) ?? undefined });
      return;
    }
    if (drawn) {
      const item = createBoardItem(kind, {
        x: Math.round(dragged.x), y: Math.round(dragged.y), w: Math.max(8, Math.round(dragged.w)), h: Math.max(8, Math.round(dragged.h)),
        seq: doc.next_seq, shape: current.tool === "ellipse" ? "ellipse" : "rect", text: kind === "scene_frame" ? "Untitled scene" : "",
      });
      insertItem(item, kind === "text");
      return;
    }
    insertKind(kind, current.origin, { shape: current.tool === "ellipse" ? "ellipse" : "rect" });
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = gestureRef.current;
    pointerFocus.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!current || !doc) { updateGesture(null); return; }
    updateGesture(null);
    switch (current.type) {
      case "move":
        if (current.moved && structured) {
          const target = structuredPointTarget({ x: current.start.x + current.dx, y: current.start.y + current.dy });
          if (reorder && reorder.id === current.clicked) {
            if (reorder.ops.length > 0) commit(reorder.ops, "Reorder");
            return;
          }
          setLayoutMotion(true);
          window.setTimeout(() => setLayoutMotion(false), 260);
          if (target) commit(structuredMoveOps(doc, current.ids, target), current.ids.size === 1 ? "Move to scene" : "Move " + current.ids.size + " items to scene");
          return;
        }
        if (current.moved) commit(moveOps(doc, current.ids, current.dx, current.dy), current.ids.size === 1 ? "Move" : "Move " + current.ids.size + " items");
        else if (!current.shift && selection.size > 1) setSelection(new Set([current.clicked]));
        return;
      case "resize":
        commit(resizeOps(doc, current.id, current.next), "Resize");
        return;
      case "create":
        finishCreate(current);
        return;
      case "bend": {
        const arrow = doc.arrows.find(candidate => candidate.id === current.arrowId);
        if (current.moved && arrow && current.bend) commit([{ op: "put_arrow", arrow: { ...arrow, bend: current.bend } }], "Bend arrow");
        return;
      }
      case "arrow": {
        const end = frameAtPoint(placedDoc!, current.current);
        if (end && end !== current.from) { if (canConnect(doc, current.from, end)) createArrow(current.from, end); return; }
        // A click on a frame starts click, then click; a drag that ends on empty board cancels.
        if (end === current.from) setArrowFrom({ from: current.from, current: current.current });
        return;
      }
      default:
        return;
    }
  };

  const onDoubleClick = (event: ReactMouseEvent) => {
    if (selectedArrow && (event.target as Element).closest("[data-board-arrow]") || selectedArrow && !(event.target as Element).closest("[data-board-item]")) {
      setEditingArrow(selectedArrow);
      return;
    }
    // A drag gesture captures the pointer, so the double-click can land on the canvas: look under the pointer.
    const target = (event.target as Element).closest("[data-board-item]") ? event.target as Element
      : document.elementFromPoint(event.clientX, event.clientY) ?? event.target as Element;
    const id = target.closest<HTMLElement>("[data-board-item]")?.dataset.boardItem;
    const item = id ? doc?.items.find(candidate => candidate.id === id) : undefined;
    if (item && canEdit(item)) { setSelection(new Set([item.id])); setEditingId(item.id); return; }
    if (item && isLiveLinkedFrame(item, liveScenes) && target.closest("[data-board-frame-header]")) setRenameNote(item.id);
  };

  const onFocusCapture = (event: ReactFocusEvent) => {
    if (pointerFocus.current) return;
    const arrowId = (event.target as Element).closest<HTMLElement>("[data-board-arrow]")?.dataset.boardArrow;
    if (arrowId) { if (!editingArrow) { setSelection(new Set()); setSelectedArrow(arrowId); } return; }
    const id = (event.target as Element).closest<HTMLElement>("[data-board-item]")?.dataset.boardItem;
    if (id && !(event.target as Element).closest(".board-inline-field, .board-beat-editor, .board-frame-action") && !selection.has(id)) setSelection(new Set([id]));
  };

  // ---------- Keyboard ----------

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") setTabFocus(false);
    if (!doc || isTypingTarget(event.target) || event.nativeEvent.isComposing) return;
    if ((event.target as Element).closest(".board-popover, .board-toolbar, .board-zoom, .board-toast, .board-frame-action, .board-selection-bar:not(.board-arrow-bar)")) return;
    const shortcut = matchBoardShortcut(event.nativeEvent, singleKeyShortcutsEnabled());
    if (!shortcut) return;
    // In the arrow bar, undo, redo, Reverse and Escape still reach the board; its own keys stay with its controls.
    if ((event.target as Element).closest(".board-arrow-bar")
      && !["board-undo", "board-redo", "board-reverse", "board-escape"].includes(shortcut.id)) return;
    // Board keys belong to the board: editor shortcuts never see them here.
    event.preventDefault();
    event.stopPropagation();
    const center = { x: size.width / 2, y: size.height / 2 };
    switch (shortcut.id) {
      case "board-pan": setSpaceHeld(true); return;
      case "board-select": setTool("select"); return;
      case "board-lasso": setTool("lasso"); return;
      case "board-hand": setTool("hand"); return;
      case "board-note": setTool("note"); return;
      case "board-text": setTool("text"); return;
      case "board-rect": if (!structured) setTool("rect"); return;
      case "board-ellipse": if (!structured) setTool("ellipse"); return;
      case "board-scene": setTool("scene"); return;
      case "board-beat": setTool("beat"); return;
      case "board-arrow": setTool("arrow"); return;
      case "board-file": openFilePicker(toolbarAnchor(), cursorWorld()); return;
      case "board-quick-insert": {
        const screen = cursor.current ?? center;
        setPopover({ kind: "insert", screen, world: screenToWorld(view, screen) });
        return;
      }
      case "board-ask": openRead(selection.size ? [...selection] : null); return;
      case "board-group": {
        const { ops, frameId } = groupAsSceneOps(doc, selection);
        if (frameId && commit(ops, "Group as scene")) setSelection(new Set([frameId]));
        return;
      }
      case "board-duplicate": {
        const { ops, ids } = duplicateOps(doc, selection);
        if (ids.length && commit(ops, "Duplicate")) setSelection(new Set(ids));
        return;
      }
      case "board-delete":
        if (selectedArrow) deleteArrow(selectedArrow); else deleteSelection();
        return;
      case "board-undo": {
        const undone = board.peekUndo();
        if (board.undo() && undone) {
          if (toast?.entry === undone) setToast(null);
          const proposalId = turnEntries.current.get(undone);
          if (proposalId) undoTurn(proposalId);
          // Undoing an Activity Undo puts the turn back.
          const restored = activityUndos.current.get(undone);
          if (restored) markBoardTurnUndone(project.id, restored, false);
        }
        return;
      }
      case "board-redo": board.redo(); return;
      case "board-select-all": setSelection(new Set(doc.items.map(item => item.id))); return;
      case "board-nudge": case "board-nudge-fine": {
        if (structured) return;
        const step = shortcut.id === "board-nudge" ? 8 : 1;
        const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
        const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
        commit(moveOps(doc, selection, dx, dy, false), "Nudge");
        return;
      }
      case "board-reverse":
        if (selectedArrow) reverseArrow(selectedArrow);
        return;
      case "board-note-colour": case "board-note-colour-back": {
        const current = selectedNoteTone;
        if (current === undefined) return;
        const step = shortcut.id === "board-note-colour" ? 1 : -1;
        setNoteTone(NOTE_TONES[((current ?? 0) + step + NOTE_TONES.length) % NOTE_TONES.length]);
        return;
      }
      case "board-edit": {
        if (selectedArrow) { setEditingArrow(selectedArrow); return; }
        const id = selection.size === 1 ? [...selection][0] : null;
        const item = id ? doc.items.find(candidate => candidate.id === id) : undefined;
        if (item && canEdit(item)) setEditingId(item.id);
        else if (item && isLiveLinkedFrame(item, liveScenes)) setRenameNote(item.id);
        return;
      }
      case "board-escape":
        if (gestureRef.current) { updateGesture(null); return; }
        if (arrowFrom) { setArrowFrom(null); return; }
        if (tool !== "select") { setTool("select"); return; }
        if (selectedArrow) { setSelectedArrow(null); focusCanvas(); return; }
        setSelection(new Set());
        focusCanvas();
        return;
      case "board-layout": toggleLayout(); return;
      case "board-fit-all": fitAll(); return;
      case "board-fit-selection": fitSelection(); return;
      case "board-zoom-in": setView(current => zoomAt(current, stepZoom(current.zoom, 1), center)); return;
      case "board-zoom-out": setView(current => zoomAt(current, stepZoom(current.zoom, -1), center)); return;
    }
  };

  const onKeyUp = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === " " && spaceHeld) {
      event.preventDefault();
      event.stopPropagation();
      setSpaceHeld(false);
    }
  };

  const askReferences = (ids: Iterable<string>) => doc ? boardReferences(doc, ids, project.scenes, project.assets) : [];
  const askRelations = (ids: Iterable<string>) => doc ? boardRelations(doc, ids, project.scenes, project.assets) : [];
  /** From an answer: the same question and items in the Agent panel, where film changes are asked for. */
  const continueInPanel = (prompt: string, ids: readonly string[]) => {
    setAsk(null);
    onAskAgent(prompt, askReferences(ids), undefined, askRelations(ids));
  };
  /** "Ask the Agent" about the selection, or the whole board with nothing selected: the agent reads that part, then answers or changes the board. */
  const openRead = (ids: readonly string[] | null) => {
    if (!doc) return;
    const read = readBoard(doc, ids ? new Set(ids) : null, project.scenes, project.assets);
    if ("error" in read) { setToast({ message: read.error, key: Date.now(), action: null }); return; }
    const rect = ids ? unionRect(placedItems.filter(item => ids.includes(item.id)).map(item => item.rect)) : null;
    const anchor = rect ? { x: rect.x + rect.w, y: rect.y } : screenToWorld(view, { x: size.width / 2 - 180, y: Math.max(72, size.height / 3) });
    setAsk({ ids: ids ? [...ids] : [], anchor, status: null, read: { read, boardRevision: doc.board_revision } });
  };
  const sendAsk = () => {
    if (!ask || !askDraft.trim() || ask.status?.state === "sending") return;
    const ids = ask.ids;
    setAsk({ ...ask, status: { state: "sending", message: "Preparing request" } });
    const prompt = askDraft.trim();
    const read = ask.read;
    const anchor = ask.anchor;
    const report = (result: AssistantPrefillResult) => {
      setAsk(current => current && current.ids === ids ? { ...current, status: result, requestId: result.requestId ?? null } : current);
      if (result.state === "sent" || result.state === "prepared") setAskDraft("");
      // A read that went out waits under a pin where it was asked; its answer's loose cards go there.
      if (read && result.state === "sent" && result.requestId && doc)
        saveReadSnapshot(result.requestId, project.id, doc, read.read.scope === "selection" ? ids : null, prompt);
      if (read && result.state === "sent" && result.requestId) addBoardPin({ requestId: result.requestId, projectId: project.id,
        anchor: read.read.scope === "selection" ? anchor : null, prompt, at: Date.now(), line: result.message + ". Waiting for the answer." });
    };
    if (ask.read) onAskAgent(askDraft.trim(), [], report, [], ask.read);
    else onAskAgent(askDraft.trim(), askReferences(ids), report, askRelations(ids));
  };
  const closeAsk = () => {
    // An answer about the whole board has no place on it: it stays in Activity once the card closes.
    const pin = ask?.requestId ? pins.find(candidate => candidate.requestId === ask.requestId) : undefined;
    if (pin && !pin.anchor && pin.state !== "waiting") removeBoardPin(pin.requestId);
    setAsk(null);
    focusCanvas();
  };
  const wholeBoardUnreadable = useMemo(() => {
    if (!doc) return null;
    if (doc.items.length > 200) return BOARD_READ_TOO_LARGE;
    const read = readBoard(doc, null, project.scenes, project.assets);
    return "error" in read ? read.error : null;
  }, [doc, project.assets, project.scenes]);

  // Agents' turns land here while the board is open: one batch, one undo entry, selected, with a toast.
  const turnEntries = useRef(new Map<BoardUndoEntry, string>());
  const activityUndos = useRef(new Map<BoardUndoEntry, string>());
  const undoTurn = (proposalId: string, kept = 0) => {
    markBoardTurnUndone(project.id, proposalId);
    removeTurnPin(proposalId);
    reportTurnUndone(proposalId, "The person undid it on the board." + (kept ? " " + keptMessage(kept) : ""));
  };
  const activityTurns = useBoardActivity(project.id);
  /** The recorded turn with this proposal, while some of it is still on the board. */
  const turnShown = (proposalId: string) => {
    const turn = activityTurns.find(candidate => candidate.proposalId === proposalId);
    return turn && doc && turnPresent(doc, turn).length > 0 ? turn : null;
  };
  /** The side of a pin where an Agent card covers less of the board. */
  const cardSide = (anchor: BoardPoint): "left" | "right" => {
    const at = worldToScreen(view, anchor);
    const covered = (x: number) => placedItems.reduce((sum, item) => {
      if (item.kind === "scene_frame") return sum;
      const a = worldToScreen(view, { x: item.rect.x, y: item.rect.y }), b = worldToScreen(view, { x: item.rect.x + item.rect.w, y: item.rect.y + item.rect.h });
      const w = Math.min(b.x, x + 360) - Math.max(a.x, x), h = Math.min(b.y, at.y + 200) - Math.max(a.y, at.y + 8);
      return sum + (w > 0 && h > 0 ? w * h : 0);
    }, 0);
    return covered(at.x - 18 - 360) < covered(at.x + 18) ? "left" : "right";
  };
  /** Activity's Show: selects and frames what the turn made that is still on the board. */
  const showTurn = (turn: BoardActivityTurn) => {
    if (!doc) return;
    const present = new Set(turnPresent(doc, turn));
    const items = placedItems.filter(item => present.has(item.id));
    if (items.length === 0) { const arrow = turn.arrows.find(candidate => present.has(candidate.id)); if (arrow) showArrow(arrow.id); return; }
    setSelectedArrow(null);
    setSelection(new Set(items.map(item => item.id)));
    fitTo(unionRect(items.map(item => item.rect)));
  };
  /** Activity's Undo: takes the turn back as the board is now, keeping what the person edited since. */
  const undoFromActivity = (turn: BoardActivityTurn) => {
    if (!doc) return;
    const { ops, kept } = undoTurnOps(doc, turn);
    const keptLine = kept ? " " + keptMessage(kept) : "";
    if (ops.length === 0) {
      const pending = new Set((turn.review ?? []).filter(change => change.state === "pending").map(change => change.key));
      if (pending.size) { discardReview(turn, pending); return; }
      setToast({ message: "Nothing left to undo." + keptLine, key: Date.now(), action: null });
      return;
    }
    const entry = commit(ops, "Undo " + turn.client + "'s turn");
    if (entry === false) return;
    if (entry) activityUndos.current.set(entry, turn.proposalId);
    const pending = new Set((turn.review ?? []).filter(change => change.state === "pending").map(change => change.key));
    if (pending.size) setReviewStates(project.id, turn.proposalId, pending, "discarded");
    setSelection(current => { const gone = new Set(ops.flatMap(op => op.op === "remove_item" ? [op.id] : [])); return new Set([...current].filter(id => !gone.has(id))); });
    undoTurn(turn.proposalId, kept);
    setToast({ message: "Undid " + turn.client + "'s turn." + keptLine, key: Date.now(), entry: entry ?? undefined,
      action: entry ? { label: "Put back", run: () => { if (board.undoEntry(entry)) markBoardTurnUndone(project.id, turn.proposalId, false); focusCanvas(); } } : null });
  };
  /** After the last held-back edit is decided, the agent hears how its turn went. */
  const reviewDone = (turn: BoardActivityTurn) => {
    const after = boardActivity(project.id).find(candidate => candidate.proposalId === turn.proposalId);
    const review = after?.review ?? [];
    if (review.some(change => change.state === "pending")) return;
    const applied = review.filter(change => change.state === "applied").length;
    const discarded = review.length - applied;
    const landedFirst = turn.items.length + turn.arrows.length + turn.grown.length > 0;
    if (applied === 0) reportTurnReviewed(turn.proposalId, "declined", "The person discarded " + plural(discarded, "change") + "."
      + (landedFirst ? " The rest of the turn is on the board." : ""));
    else reportTurnReviewed(turn.proposalId, "applied", "The person applied " + plural(applied, "change") + (discarded ? " and discarded " + discarded : "") + ".");
  };
  /** Applies the chosen held-back edits as one change, part of the turn for Undo. */
  const applyReview = (turn: BoardActivityTurn, keys: Set<string>) => {
    if (!doc) return;
    setReviewFocus(null);
    const chosen = (turn.review ?? []).filter(change => change.state === "pending" && keys.has(change.key));
    const result = boardAgentTurn(doc, { source: {}, rationale: turn.rationale, ops: chosen.map(change => change.op), skipped: 0, gone: 0 },
      project.scenes, null, { reviewed: true });
    let entry: ReturnType<typeof commit> = false;
    if (result.ops.length) {
      entry = commit(result.ops, "Apply " + turn.client + "'s changes");
      if (entry === false) return;
    }
    const before = doc;
    // Undo puts the board back and the changes back in the list, as they were before Apply.
    const record = boardActivity(project.id).find(entry => entry.proposalId === turn.proposalId);
    setReviewStates(project.id, turn.proposalId, keys, "applied", next => mergeTurn(next, before, result.ops));
    const refused = result.refused ? " " + plural(result.refused, "change") + " could not be made: the board has changed." : "";
    const applied = entry;
    setToast({ message: "Applied " + plural(chosen.length - result.refused, "change") + "." + refused, key: Date.now(),
      action: applied && record ? { label: "Undo", run: () => { if (board.undoEntry(applied)) recordBoardTurn(project.id, record); focusCanvas(); } } : null });
    reviewDone(turn);
  };
  const discardReview = (turn: BoardActivityTurn, keys: Set<string>) => {
    setReviewFocus(null);
    setReviewStates(project.id, turn.proposalId, keys, "discarded");
    setToast({ message: "Discarded " + plural(keys.size, "change") + ".", key: Date.now(), action: null });
    reviewDone(turn);
  };
  const [reviewing, setReviewing] = useState<string | null>(null);
  /** The review row the person is on, ringed on the canvas; the camera stays. */
  const [reviewFocus, setReviewFocus] = useState<{ items: Set<string>; arrow: string | null } | null>(null);
  const focusReview = (change: BoardReviewChange | null) => {
    if (!change) { setReviewFocus(null); return; }
    const op = change.op;
    if (op.op === "set_arrow" || op.op === "remove_arrow") { setReviewFocus({ items: new Set(), arrow: op.id }); return; }
    setReviewFocus({ items: new Set(op.op === "move_to_frame" && op.frame ? [op.id, op.frame] : [op.id]), arrow: null });
  };
  /** Read again: the same part of the board and the same words, ready to send. */
  const readAgain = (turn: BoardActivityTurn) => {
    if (!doc || !turn.ask) return;
    const ids = turn.ask.ids?.filter(id => doc.items.some(item => item.id === id)) ?? null;
    setAskDraft(turn.ask.prompt);
    openRead(ids && ids.length ? ids : null);
  };
  const landedRef = useRef<Parameters<typeof mountBoard>[0]["landed"]>(() => undefined);
  landedRef.current = ({ proposalId, created, message, entry, turn }) => {
    if (turn.answer !== null) {
      // An answer changes nothing: Show opens it where it was asked, or in Activity.
      const pin = pinOfTurn(proposalId);
      setToast({ message, key: Date.now(), action: null,
        show: pin?.anchor ? () => setAsk({ ids: [], anchor: pin.anchor!, status: null, read: null, pin: pin.requestId })
          : () => { setOutline(false); setActivity(true); } });
      return;
    }
    if (entry) turnEntries.current.set(entry, proposalId);
    if (created.length) setSelection(new Set(created));
    // The camera stays; when what was made is out of view, the toast offers to show it.
    const made = unionRect(turn.ops.flatMap(op => op.op === "put_item" && created.includes(op.item.id) ? [op.item.rect] : []));
    const visible = viewRef.current;
    const seen = made && size.width > 0 && rectContains(
      { ...screenToWorld(visible, { x: 0, y: 0 }), w: size.width / visible.zoom, h: size.height / visible.zoom }, made);
    // Edits waiting for the person: the toast's first action opens them in Activity.
    const waiting = turn.review.length > 0;
    setToast({ message, key: Date.now(), entry: entry ?? undefined,
      show: waiting ? () => { setOutline(false); setActivity(true); } : made && !seen ? () => fitTo(made) : undefined, showLabel: waiting ? "Review" : undefined,
      action: entry ? { label: "Undo", run: () => { if (board.undoEntry(entry)) undoTurn(proposalId); focusCanvas(); } } : null });
  };
  const boardRef = useRef(board);
  boardRef.current = board;
  useEffect(() => mountBoard({
    projectId: project.id,
    current: () => boardRef.current.current(),
    commitSaved: (ops, label, onSaved) => boardRef.current.commitSaved(ops, label, onSaved),
    landed: landing => landedRef.current(landing),
    failed: message => setToast({ message, key: Date.now(), action: null }),
  }), [project.id]);

  // ---------- Render ----------

  const center = { x: size.width / 2, y: size.height / 2 };
  const zoomBy = (direction: 1 | -1) => setView(current => zoomAt(current, stepZoom(current.zoom, direction), center));
  const grid = gridStyle(view);
  // Two or more selected: the selection bar floats 12 px above their shared box (below it when there is no room).
  const selectedItems = doc ? doc.items.filter(item => selection.has(item.id)) : [];
  /** Only notes selected: their shared colour (null when they differ); undefined otherwise. */
  const selectedNoteTone: BoardNoteTone | null | undefined = selectedItems.length > 0 && selectedItems.every(item => item.kind === "note")
    ? (selectedItems.every(item => item.tone === selectedItems[0].tone) ? selectedItems[0].tone : null) : undefined;
  const setNoteTone = (tone: BoardNoteTone) => {
    if (!doc) return;
    lastTone.current = tone;
    const ops = selectedItems.filter(item => item.kind === "note").flatMap(item => updateItemOps(doc, item.id, { tone }));
    if (ops.length) commit(ops, "Note colour");
  };
  const selectedTextSize: BoardTextSize | "fit" | null | undefined = selectedNoteTone === undefined ? undefined
    : selectedItems.every(item => (item.text_size ?? "fit") === (selectedItems[0].text_size ?? "fit")) ? selectedItems[0].text_size ?? "fit" : null;
  const setTextSize = (size: BoardTextSize | null) => {
    if (!doc) return;
    const ops: BoardOp[] = selectedItems.filter(item => item.kind === "note" && (item.text_size ?? null) !== size)
      .map(item => ({ op: "put_item", item: { ...byPerson(item), text_size: size } }));
    if (ops.length) commit(ops, "Text size");
  };
  const selectionName = (item: BoardItem): string => {
    if (item.kind !== "scene_frame") return "1 " + KIND_WORDS[item.kind];
    const number = item.scene_id ? sceneIndex(project.scenes).get(item.scene_id)?.number : undefined;
    return number ? "Scene " + number : "Draft scene";
  };
  const selectionBar = selection.size > 0 && !gesture && !editingId && !popover && !ask ? (() => {
    const chosen = placedItems.filter(item => selection.has(item.id));
    const rect = unionRect(chosen.map(item => item.rect));
    if (!rect) return null;
    const top = worldToScreen(view, { x: rect.x, y: rect.y }), bottom = worldToScreen(view, { x: rect.x + rect.w, y: rect.y + rect.h });
    const x = Math.min(Math.max((top.x + bottom.x) / 2, 240), Math.max(240, size.width - 240 - (activity ? ACTIVITY_ROOM : 0)));
    // Never over a frame's header (its name, count and actions sit 32 px above it): a selected frame, or a card near its frame's top, clears it.
    const frameTops = chosen.flatMap(item => {
      const frame = item.kind === "scene_frame" ? item : placedItems.find(candidate => candidate.id === item.parent);
      if (!frame) return [];
      const frameTop = worldToScreen(view, { x: frame.rect.x, y: frame.rect.y }).y;
      return item === frame || top.y - frameTop < 60 ? [frameTop - 32] : [];
    });
    const clear = Math.min(top.y, ...frameTops);
    const above = clear - 6 - 12 - 36;
    const y = above >= 8 ? above : Math.min(bottom.y + 18, size.height - 112);
    return { x, y };
  })() : null;
  // A selected arrow: the arrow bar floats 12 px above its capsule (below it when there is no room). Hidden while its words are edited.
  const arrowBar = selectedArrow && !editingArrow && !gesture && !popover && !ask && doc ? (() => {
    const segment = segments.find(candidate => candidate.arrow.id === selectedArrow);
    if (!segment) return null;
    const mid = worldToScreen(view, segment.mid);
    const x = Math.min(Math.max(mid.x, 200), size.width - 200);
    const above = mid.y - 14 - 12 - 36;
    const y = above >= 8 ? above : Math.min(mid.y + 14 + 12, size.height - 112);
    const blocked = { then: relationBlock(doc, selectedArrow, "then"), same_scene: relationBlock(doc, selectedArrow, "same_scene"),
      alternative: relationBlock(doc, selectedArrow, "alternative") };
    return { at: { x, y }, kind: segment.arrow.kind, blocked, reverse: reverseBlock(doc, selectedArrow) };
  })() : null;
  const lasso = gesture?.type === "lasso" ? lassoPath(gesture.points.map(point => worldToScreen(view, point)), false) : null;
  const marquee = gesture?.type === "marquee" || (gesture?.type === "create" && gesture.tool !== "note" && gesture.tool !== "beat")
    ? (() => {
      const a = worldToScreen(view, gesture.origin);
      const b = worldToScreen(view, gesture.current);
      return normalizeRect(a, b);
    })() : null;
  const empty = doc !== null && doc.items.length === 0;
  const popoverAt = (point: BoardPoint) => ({
    x: Math.max(8, Math.min(point.x, size.width - 272)),
    y: Math.max(8, Math.min(point.y, size.height - 328)),
  });
  const statusNotice = board.notice;
  const arrowPointer = gesture?.type === "arrow" ? { from: gesture.from, current: gesture.current } : arrowFrom;
  const arrowTarget = arrowPointer && doc ? frameAtPoint(placedDoc!, arrowPointer.current) : null;
  const draftArrow = arrowPointer && (gesture?.type !== "arrow" || gesture.moved || arrowFrom)
    ? { from: arrowPointer.from, to: arrowPointer.current, target: doc && canConnect(doc, arrowPointer.from, arrowTarget) ? arrowTarget : null }
    : null;
  const structuredDrop = structured && gesture?.type === "move" && gesture.moved && !reorder
    ? structuredPointTarget({ x: gesture.start.x + gesture.dx, y: gesture.start.y + gesture.dy }) : null;
  // Freeform: the frame a dragged card would join lights up before you let go.
  const freeformDrop = (() => {
    if (structured || !doc || gesture?.type !== "move" || !gesture.moved) return null;
    const clicked = doc.items.find(item => item.id === gesture.clicked);
    if (!clicked || clicked.kind === "scene_frame" || (clicked.parent && gesture.moving.has(clicked.parent))) return null;
    const target = dropTarget(doc, { ...clicked.rect, x: clicked.rect.x + gesture.dx, y: clicked.rect.y + gesture.dy }, gesture.moving)?.id ?? null;
    return target !== clicked.parent ? target : null;
  })();
  // Cards in hand are lifted; frames are not, they are the table.
  const liftedCards = gesture?.type === "move" && gesture.moved && doc
    ? new Set([...gesture.ids].filter(id => doc.items.find(item => item.id === id)?.kind !== "scene_frame")) : undefined;
  const arrowBlocked = !!arrowPointer && !!arrowTarget && arrowTarget !== arrowPointer.from && !draftArrow?.target;

  if (!doc) {
    return <section className="board-workspace" aria-label="Board">
      <div className="board-state">
        {board.loadError
          ? <><p>Couldn't open the board. {board.loadError}</p><Button size="compact" onClick={() => void board.reload()}>Try again</Button></>
          : <p>Opening the board</p>}
      </div>
    </section>;
  }

  return <section className="board-workspace" aria-label="Board">
    <header className="board-topbar">
      <h2 className="sr-only">Board</h2>
      <div className="board-topbar-start">
      <SegmentedControl label="Layout" value={doc.layout_mode} onChange={mode => { toggleLayout(mode); if (!outline) focusCanvas(); }}
        items={[
          { value: "freeform", label: "Freeform", tooltip: "You place everything (Shift A)" },
          { value: "structured", label: "Structured", tooltip: "Placed by rules (Shift A)" },
        ]} />
      {structured && <Select className="board-view-select" aria-label="Structured view" value={doc.structured_view}
        onChange={event => { chooseStructuredView(event.target.value as "by_scene" | "by_kind" | "all_media"); if (!outline) focusCanvas(); }}>
        <option value="by_scene">By scene</option>
        <option value="by_kind">By kind</option>
        <option value="all_media">All media</option>
      </Select>}
      </div>
      <div className="board-topbar-end">
        {statusNotice && <p className="board-notice" role="status"><TriangleAlert size={14} aria-hidden="true" />{statusNotice}</p>}
        {structured && layout && !layout.orderClear && <BoardOrderNote onShowDrafts={() => {
          const drafts = unionRect(layout.frames.filter(frame => frame.section === "draft").map(frame => frame.rect));
          if (drafts) fitTo({ ...drafts, y: drafts.y - 48, h: drafts.h + 48 });
        }} />}
        <Button variant="ghost" size="compact" icon={ActivityGlyph} aria-pressed={activity && !outline}
          data-studio-tooltip="What agents did on this board" onClick={() => {
            if (outline) { setOutline(false); setActivity(true); } else setActivity(open => !open);
          }}>Activity</Button>
        <Button variant="ghost" size="compact" icon={List} aria-pressed={outline} onClick={() => setOutline(open => !open)}>Outline</Button>
      </div>
    </header>

    {outline
      ? <BoardOutline doc={doc} project={project} onShow={showItem} onShowArrow={showArrow} />
      : <div ref={canvas} className="board-canvas" role="application" aria-label="Board" aria-roledescription="board canvas" tabIndex={0}
        data-tool={spaceHeld ? "hand" : tool} data-panning={gesture?.type === "pan" || undefined} data-grid={gridVisible(view.zoom) || undefined}
        style={{ ["--board-grid-size" as string]: grid.size + "px", ["--board-grid-x" as string]: grid.offsetX + "px", ["--board-grid-y" as string]: grid.offsetY + "px",
          ["--board-dot-fade" as string]: gridFade(view.zoom) }}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
        onPointerLeave={() => { if (!gestureRef.current) cursor.current = null; setHoveredFrame(null); }}
        onDragOver={event => { if ([...event.dataTransfer.types].includes("Files")) event.preventDefault(); }}
        onDrop={event => {
          if (![...event.dataTransfer.types].includes("Files")) return;
          // Files dropped from the computer: say how to add them instead of dropping them silently.
          event.preventDefault();
          setToast({ message: onImportFile ? "Use Add file to bring in files from your computer." : BROWSER_FILES_REASON, key: Date.now(), action: null });
        }}
        data-tab-focus={tabFocus || undefined} data-arrow-blocked={arrowBlocked || undefined}
        data-layout={doc.layout_mode} data-layout-motion={layoutMotion || undefined}
        onFocus={event => { if (event.target === event.currentTarget) setTabFocus(lastKeyWasTab.current); }}
        onDoubleClick={onDoubleClick} onKeyDown={onKeyDown} onKeyUp={onKeyUp} onFocusCapture={onFocusCapture}
        // The view moves by pan and zoom only: focusing a field near the edge must not scroll the canvas itself.
        onScroll={event => { event.currentTarget.scrollTop = 0; event.currentTarget.scrollLeft = 0; }}
        onBlur={event => {
          if (event.target === event.currentTarget) setTabFocus(false);
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setSpaceHeld(false);
        }}>
        {structuredView === "all_media" && <div className="board-filter-row" role="group" aria-label="Show"
          onPointerDown={event => event.stopPropagation()}>
          {(["all", "video", "image", "audio"] as const).map(value => <button key={value} type="button" className="board-filter-chip"
            aria-pressed={mediaFilter === value} onClick={() => setMediaFilter(value)}>
            {value === "all" ? "All" : value === "video" ? "Video" : value === "image" ? "Images" : "Audio"}
          </button>)}
        </div>}
        {kindLayout && kindLayout.shown.size === 0 && <p className="board-view-empty">
          {structuredView === "by_kind" ? "No media or notes on the board yet." : mediaFilter === "all" ? "No media on the board yet." : "Nothing of this kind on the board."}
        </p>}
        <BoardWorld items={displayItems} arrows={kindLayout ? NO_ARROWS : doc.arrows} view={view} size={size} selection={reviewFocus?.items ?? selection} editingId={editingId}
          project={project} desktop={desktop} onCommitEdit={commitEdit} onCancelEdit={cancelEdit} onOpenInEditor={onOpenInEditor}
          hoveredFrame={hoveredFrame} creatingFrame={creatingFrame} onCreateScene={onCreateScene ? requestCreateScene : undefined}
          selectedArrow={selectedArrow} hoveredArrow={reviewFocus?.arrow ?? hoveredArrow} editingArrow={editingArrow}
          onCommitArrow={commitArrowLabel} onCancelArrow={cancelArrowLabel} draftArrow={draftArrow}
          handles={!structured} dropTarget={structuredDrop ?? freeformDrop} arrowRoute={arrowRoute}
          lifted={liftedCards}
          areas={layout ? layout.frames.filter(frame => frame.id === UNSORTED_ID).map(frame => ({ id: frame.id, rect: frame.rect, title: "Unsorted" })) : []}
          labels={layout?.draftsLabel ? [{ text: "Drafts", ...layout.draftsLabel }] : []} partGroups={layout?.partGroups ?? []}
          bands={kindLayout?.bands ?? []} chips={chips ?? undefined} still={!!kindLayout} insertLine={reorder?.line ?? null}
          audioWells={structuredView === "all_media"} />
        {marquee && <BoardSelectionMarquee rect={marquee} />}
        {lasso && <svg className="board-lasso" aria-hidden="true"><path d={lasso} /></svg>}
        {pins.map(pin => {
          if (!pin.anchor || ask?.pin === pin.requestId || ask?.requestId === pin.requestId) return null;
          const at = worldToScreen(view, pin.anchor);
          if (at.x < -24 || at.y < -24 || at.x > size.width + 24 || at.y > size.height + 24) return null;
          return <button key={pin.requestId} type="button" className="board-agent-pin" data-pin-state={pin.state}
            aria-label={(pin.state === "waiting" ? "Waiting for the Agent: " : "The Agent's answer: ") + pin.prompt}
            data-studio-tooltip={pin.line} style={{ transform: "translate(" + at.x + "px, " + at.y + "px)" }}
            onPointerDown={event => event.stopPropagation()}
            onClick={() => setAsk({ ids: [], anchor: pin.anchor!, status: null, read: null, pin: pin.requestId })} />;
        })}
        {ask?.pin && (() => {
          const pin = pins.find(candidate => candidate.requestId === ask.pin);
          if (!pin) return null;
          const shown = pin.proposalId ? turnShown(pin.proposalId) : null;
          const snapshotIds = readSnapshot(pin.requestId)?.ids ?? [];
          return <BoardAgentCard pin={worldToScreen(view, ask.anchor)} bounds={size} chips={[]} placeholder="" draft="" onDraft={() => undefined}
            asked={pin.prompt} status={{ state: pin.state === "failed" ? "failed" : pin.state === "landed" ? "done" : "sent", message: pin.line }}
            answer={pin.answer ?? null} onContinue={() => continueInPanel(pin.prompt, snapshotIds)}
            side={cardSide(ask.anchor)}
            onCancel={closeAsk} onSend={() => undefined} onOpenPanel={() => { setAsk(null); onOpenAgent?.(); }}
            onShow={shown ? () => { setAsk(null); showTurn(shown); } : null}
            onRemovePin={() => { removeBoardPin(pin.requestId); closeAsk(); }} />;
        })()}
        {ask && !ask.pin && (() => {
          const refs = askReferences(ask.ids);
          const reading = ask.read;
          const chips = reading ? (reading.read.scope === "board" ? ["Whole board"] : refs.map(ref => ref.label)) : refs.map(ref => ref.label);
          // Once the answer is on the board, the card says what the turn did.
          const pin = ask.requestId ? pins.find(candidate => candidate.requestId === ask.requestId) : undefined;
          const status: BoardAskStatus | null = pin && pin.state !== "waiting" ? { state: pin.state === "failed" ? "failed" : "done", message: pin.line } : ask.status;
          const shown = pin?.proposalId ? turnShown(pin.proposalId) : null;
          return <BoardAgentCard pin={reading?.read.scope === "board" ? null : worldToScreen(view, ask.anchor)} bounds={size} chips={chips}
            onShow={shown ? () => { setAsk(null); showTurn(shown); } : null}
            asked={pin?.answer ? pin.prompt : undefined} answer={pin?.answer ?? null}
            onContinue={() => continueInPanel(pin?.prompt ?? "", ask.ids)}
            relations={reading ? 0 : askRelations(ask.ids).length}
            reads={reading ? reading.read.count : undefined}
            placeholder={reading ? "Ask a question, or say what to change" : askPlaceholder(refs)} draft={askDraft} status={status}
            onDraft={setAskDraft} onCancel={closeAsk} onSend={sendAsk}
            onOpenPanel={() => { setAsk(null); onOpenAgent?.(); }} />;
        })()}
        {arrowBar && selectedArrow && <BoardArrowBar at={arrowBar.at} kind={arrowBar.kind} blocked={arrowBar.blocked}
          reverseBlocked={arrowBar.reverse} onKind={kind => setArrowKind(selectedArrow, kind)} onReverse={() => reverseArrow(selectedArrow)}
          onStraighten={doc?.arrows.find(arrow => arrow.id === selectedArrow)?.bend ? () => {
            const arrow = doc.arrows.find(candidate => candidate.id === selectedArrow);
            if (arrow) commit([{ op: "put_arrow", arrow: { ...arrow, bend: null } }], "Straighten arrow");
          } : null} />}
        <p className="sr-only" role="status">{spoken}</p>
        {selectionBar && <BoardSelectionBar at={selectionBar} count={selection.size}
          name={selectedItems.length === 1 ? selectionName(selectedItems[0]) : undefined}
          tone={selectedNoteTone} onTone={setNoteTone} textSize={selectedTextSize} onTextSize={setTextSize}
          onCreateScene={onCreateScene && selectedItems.length === 1 && selectedItems[0].kind === "scene_frame"
            && !selectedItems[0].scene_id && !creatingFrame
            ? () => requestCreateScene(selectedItems[0].id) : null}
          onAsk={() => openRead([...selection])}
          onGroup={structured || selectedItems.filter(item => item.kind !== "scene_frame").length < 2 ? null : () => {
            const { ops, frameId } = groupAsSceneOps(doc, selection);
            if (frameId && commit(ops, "Group as scene")) setSelection(new Set([frameId]));
          }} />}
        {empty && <BoardEmptyState
          onAsk={text => onAskAgent(text, [])}
          onImport={!fileUnavailable ? () => openFilePicker(toolbarAnchor(), viewCenterWorld()) : onImportMedia ?? null}
          onAddNote={() => insertKind("note", viewCenterWorld())}
          onAddScene={() => insertKind("scene_frame", viewCenterWorld())} />}
        {popover?.kind === "insert" && <BoardQuickInsert at={popoverAt(popover.screen)} fileUnavailable={fileUnavailable}
          shapesUnavailable={structured ? SHAPES_IN_FREEFORM : null}
          onPick={pickQuickInsert} onClose={() => { setPopover(null); focusCanvas(); }} />}
        {popover?.kind === "file" && <BoardAssetPicker assets={mediaAssets} at={popoverAt(popover.screen)}
          onFromComputer={onImportFile ? () => { const target = popover; setPopover(null); void importFileAt(target.world); } : undefined}
          onPick={asset => {
            const target = popover;
            setPopover(null);
            const kind = boardKindForAsset(asset);
            if (kind) insertKind(kind, target.world, { asset });
          }}
          onClose={() => { setPopover(null); focusCanvas(); }} />}
        <BoardToolbar tool={tool} unavailable={structured ? { rect: SHAPES_IN_FREEFORM, ellipse: SHAPES_IN_FREEFORM } : undefined} onTool={next => { setTool(next); focusCanvas(); }} fileUnavailable={fileUnavailable}
          onAddFile={() => openFilePicker(toolbarAnchor(), viewCenterWorld())}
          onQuickInsert={() => setPopover({ kind: "insert", screen: toolbarAnchor(), world: viewCenterWorld() })}
          onReadBoard={() => openRead(null)} readUnavailable={wholeBoardUnreadable} />
        <div className="board-zoom" role="group" aria-label="Zoom" onPointerDown={event => event.stopPropagation()}>
          <IconButton icon={Minus} label="Zoom out" size="sm" onClick={() => zoomBy(-1)} disabled={view.zoom <= 0.1 + 1e-6} />
          <Button variant="ghost" size="compact" className="board-zoom-readout num" aria-label={"Zoom " + zoomLabel(view.zoom) + ", reset to 100%"}
            data-studio-tooltip="Reset to 100%" onClick={() => setView(current => zoomAt(current, 1, center))}>{zoomLabel(view.zoom)}</Button>
          <IconButton icon={Plus} label="Zoom in" size="sm" onClick={() => zoomBy(1)} disabled={view.zoom >= 4 - 1e-6} />
          <span className="board-toolbar-rule" aria-hidden="true" />
          <Button variant="ghost" size="compact" data-studio-tooltip={structured ? "Fit the row (Shift 1 shows everything)" : "Show everything (Shift 1)"}
            onClick={structured ? fitStructured : fitAll}>Fit</Button>
        </div>
        {activity && <BoardActivityPanel projectId={project.id} doc={doc} onShow={showTurn} onUndo={undoFromActivity}
          onApply={applyReview} onDiscard={discardReview} onOpenReview={turn => setReviewing(turn.proposalId)} onReadAgain={readAgain}
          onFocusChange={focusReview}
          onClose={() => { setActivity(false); setReviewFocus(null); focusCanvas(); }} />}
        {reviewing && (() => {
          const turn = activityTurns.find(candidate => candidate.proposalId === reviewing);
          if (!turn?.review) return null;
          return <BoardNeedsReview doc={doc} scenes={project.scenes} changes={turn.review} client={turn.client} rationale={turn.rationale}
            onApply={keys => applyReview(turn, keys)} onDiscard={keys => discardReview(turn, keys)} onClose={() => setReviewing(null)} />;
        })()}
        {toast && <BoardUndoToast message={toast.message} toastKey={toast.key} actionLabel={toast.action?.label}
          onShow={toast.show ? () => { toast.show!(); setToast(current => current && { ...current, show: undefined }); } : null} showLabel={toast.showLabel}
          onUndo={toast.action ? () => { toast.action!.run(); setToast(null); } : null} onDismiss={() => setToast(null)} />}
      </div>}
    {renameNote && (() => {
      const frame = placedItems.find(item => item.id === renameNote);
      if (!frame?.scene_id) return null;
      const sceneId = frame.scene_id;
      // Under the frame's name row, kept on screen.
      const corner = worldToScreen(view, { x: frame.rect.x, y: frame.rect.y });
      const close = () => {
        setRenameNote(null);
        requestAnimationFrame(() => canvas.current?.querySelector<HTMLElement>("[data-board-item=\"" + CSS.escape(frame.id) + "\"]")?.focus({ preventScroll: true }));
      };
      return <BoardRenameNote at={{ x: Math.max(8, Math.min(corner.x, size.width - 272)), y: Math.max(52, Math.min(corner.y + 52, size.height - 140)) }}
        onClose={close} onOpenInEditor={() => { setRenameNote(null); onOpenInEditor(sceneId); }} />;
    })()}
    {separateDialog && <BoardSeparateSceneDialog number={separateDialog.number}
      onCancel={() => { setSeparateDialog(null); focusCanvas(); }}
      onConfirm={() => { const id = separateDialog.frameId; setSeparateDialog(null); void createScene(id, true); }} />}
    {frameDialog && <BoardFrameDialog number={frameDialog.number}
      onCancel={() => { setFrameDialog(null); focusCanvas(); }}
      onOpenInEditor={() => {
        const sceneId = doc.items.find(item => item.id === frameDialog.frameId)?.scene_id;
        setFrameDialog(null);
        if (sceneId) onOpenInEditor(sceneId);
      }} />}
  </section>;
}
