import { AudioLines, Camera, Diamond, Flag, Layers, MessageSquare, Mic, Type, Volume2, ArrowLeft, ArrowLeftRight, ArrowRight, ChevronDown, Eye, Film, List, LocateFixed, Magnet, Minus, PanelBottomClose, Pause, Play, Plus, ScanSearch, Scissors, SquarePen, Copy, ClipboardPaste, Trash2, StepBack, StepForward, type StudioIcon } from "./studioIcons";
import { IconButton, Button, MenuRow } from "./ui";
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode, ComponentPropsWithoutRef } from "react";
import { createPortal } from "react-dom";
import type { Beat, Change, MarkerChange, Project, RationalTime, RendererKind, Scene, SceneTimingChange } from "./types";
import TimelineMarkerEditor from "./TimelineMarkerEditor";
import { PanelDisclosureIcon } from "./PanelDisclosureIcon";
import { writeAssistantReferenceDrag } from "./assistantExchange";
import { pointTimeLabel, TimelinePointGlyph, TimelinePointLane, type TimelinePoint } from "./TimelinePoints";
import TimelineSceneTiming, { type SavedSceneTiming } from "./TimelineSceneTiming";
import { seconds } from "./types";
import { editorFps, formatEditorTimecode as formatTime, parseEditorSeekTime, rulerTime, supportsDropFrame, timebaseLabel, validEditorRate } from "./timecode";
import type { TimecodeMode } from "./timecode";
import { readSavedTimelineSelection, resolveTimelineSelection, timelineSelectionScope, timelineSelectionStorageKey } from "./timelineSelection";
import type { TimelineClipTimingTarget, TimelineResumePosition, TimelineReturnPosition, TimelineSelection, TimelineViewPosition } from "./timelineSelection";
import { timelineMarkerTime } from "./timelineMarkerTime";
import { addTimelineTime, defaultTimelineView, lastTimelineFrame, packTimelineRanges, projectTimelineEnd, readTimelineView, snapTimelineTime, stepTimelineFrame, subtractTimelineTime,
  timelineExtraTracks, timelineTicks, timelineWindow, zoomTimeline, MAX_TIMELINE_HEIGHT, MIN_TIMELINE_HEIGHT } from "./timelineNavigation";
import { beatTimelineEnd, compareBeatTimelineTime } from "./sceneBeatTimeline";
import type { TimelineRangeEntry, TimelineSnap, TimelineView } from "./timelineNavigation";
import { onShortcut, shortcutHint } from "./shortcuts/registry";
import ProjectSceneThumbnail, { canPreviewProjectScene } from "./ProjectSceneThumbnail";
import { canvasBackground, inheritedTextInk } from "./canvasInheritedInk";
import { graphFrameTime } from "./semanticGraph";
import { soundOffsetAt } from "./semanticSfx";
import { keyframeFitsSceneDuration, motionPropertyLock } from "./canvasMotion";
import { validateCameraReframe } from "./cameraReframe";
import { scopedMotionRows, parseScopedMotion } from "./scopedPaintMotion";
import { formatBeatTime } from "./sceneBeatTiming";
import { retimeMotionRows } from "./timelineMotionRange";
import { sfxLocked } from "./semanticSfxDraft";
import { copyTimelineBeat, deleteBeatEdit, moveBeatEdit, pasteBeatEdit, pastedBeatId, peekTimelineRedo, peekTimelineUndo, recordTimelineEdit,
  resizeBeatEdit, settleTimelineUndo, splitBeatEdit, timelineClipboard, type TimelineEdit } from "./timelineEdits";
import "./timeline-navigation.css";

type ClipIdentity = { kind: "beat" | "transcript" | "sfx" | "object"; id: string };
type ClipMovePreview = { start: RationalTime; absoluteStart: number; valid: boolean };
type ClipRange = {
  identity: ClipIdentity; origin: RationalTime; start: RationalTime; lastStart: RationalTime;
  duration: RationalTime; rate?: RationalTime; blockedNotice?: string; canPlace: (start: RationalTime, end: RationalTime) => boolean;
};
type ClipDrag = {
  range: ClipRange; anchor: HTMLButtonElement; pointerId: number;
  originX: number; originY: number; secondsPerPixel: number; preview: ClipMovePreview | null;
};
type ClipMenu = { identity: ClipIdentity; anchor: HTMLButtonElement; x: number; y: number };

const soundRate: RationalTime = { num: "30", den: "1" };
const projectStart: RationalTime = { num: "0", den: "1" };
const canPlaceCaption = () => true;

const savedSceneUnavailable = "The saved scene is unavailable in this Timeline view.";
const timelineViewRestoreWarning = "The prior timeline view could not be restored.";
const timelineViewSaveWarning = "The timeline view could not be saved for reopening.";
const compactTimelineWidth = 800;
const minCompactTimelineHeight = 240;

function centerTimeline(view: TimelineView, duration: number, time: number): TimelineView {
  const { span } = timelineWindow(duration, view);
  return { ...view, start: timelineWindow(duration, { ...view, start: time - span / 2 }).start };
}

function revealFocusedClip(clip: HTMLButtonElement, shell: HTMLElement) {
  if (document.activeElement !== clip || !clip.isConnected) return;
  const bottom = Math.min(window.innerHeight, shell.getBoundingClientRect().bottom);
  const offset = clip.getBoundingClientRect().bottom + 2 - bottom;
  if (offset > 0) shell.scrollTop += offset;
}

type TimelineDrag = { pointerId: number; start: number; span: number; width: number } & (
  { kind: "pan"; x: number } |
  { kind: "seek"; left: number; origin: number; exact: RationalTime | null; pendingTouch?: { x: number; y: number } }
);

const touchSeekThreshold = 8;

function PlaybackButton({ label, icon, onClick, shortcut }: { label: string; icon: StudioIcon; onClick: () => void; shortcut?: string }) {
  return <IconButton className="icon-button" icon={icon} label={label} shape="round" iconSize={15} onClick={onClick} data-shortcut={shortcut} />;
}
type EditorPlaybackProps = {
  playing: boolean;
  togglePlayback: () => void;
  stepFrame: (direction: -1 | 1) => void;
};

export function EditorPlaybackControls({ playing, togglePlayback, stepFrame, inProgram = false }: EditorPlaybackProps & { inProgram?: boolean }) {
  const playLabel = playing ? "Pause design preview" : "Play design preview";
  const playbackIcon = playing ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />;
  return <div className={"editor-playback-controls" + (inProgram ? " program-playback-controls" : "")}
    role="group" aria-label="Editorial playback">
    <PlaybackButton label="Step back one frame" icon={StepBack} onClick={() => stepFrame(-1)} shortcut="step-frame" />
    {inProgram ? <Button className="button program-play-button"
      aria-label={playLabel} data-studio-tooltip={playLabel} data-shortcut="play-pause" onClick={togglePlayback}>
      {playbackIcon}
    </Button> : <PlaybackButton label={playLabel} icon={playing ? Pause : Play} onClick={togglePlayback} shortcut="play-pause" />}
    <PlaybackButton label="Step forward one frame" icon={StepForward} onClick={() => stepFrame(1)} shortcut="step-frame" />
  </div>;
}

type PlayheadEdge = "left" | "right";
const laneIcons = {
  object: Layers, camera: Camera, beat: Diamond, voice: Mic, music: AudioLines, sfx: Volume2,
  transcript: Type, cues: Flag, review: MessageSquare,
} as const;
const timelineCopyEn = {
  fit: "Fit project",
  fitShort: "Fit",
  expand: "Expand timeline",
  expandShort: "Expand",
  compact: "Compact timeline",
  compactShort: "Compact",
  hideEmptyTracks: "Hide empty tracks",
  durationUnmeasured: "Length unknown",
  previewing: "Previewing timeline position. Escape cancels.",
} as const;

const playheadLocationText = {
  left: (time: string) => "Locate playhead to the left at " + time,
  right: (time: string) => "Locate playhead to the right at " + time,
};

function TimelineSeekField({ playhead, exactPlayhead, duration, endTime, rate, mode, outside, onSeek, onLocate, onOpenOutputFormat }: {
  playhead: number; exactPlayhead: RationalTime | null; duration: number; endTime: RationalTime | null;
  rate: RationalTime; mode: TimecodeMode;
  outside: PlayheadEdge | null;
  onSeek: (time: RationalTime) => void;
  onLocate: () => void;
  onOpenOutputFormat?: () => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const locateFocused = useRef(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const open = draft !== null;
  const currentTimecode = formatTime(playhead, rate, mode, exactPlayhead);
  const locateLabel = outside ? playheadLocationText[outside](currentTimecode) : undefined;

  useLayoutEffect(() => {
    if (!outside && locateFocused.current) trigger.current?.focus({ preventScroll: true });
  }, [outside]);

  // The form lives in the top layer, so no panel edge or neighbouring island can clip or cover it.
  const form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    const panel = form.current, button = trigger.current;
    if (!open || !panel || !button) return;
    if (typeof panel.showPopover === "function" && !panel.matches(":popover-open")) panel.showPopover();
    const place = () => {
      const anchor = button.getBoundingClientRect(), { width, height } = panel.getBoundingClientRect(), margin = 8;
      panel.style.left = Math.max(margin, Math.min(anchor.right - width, window.innerWidth - width - margin)) + "px";
      const above = anchor.top - 6 - height;
      panel.style.top = (above >= margin ? above : Math.min(anchor.bottom + 6, window.innerHeight - height - margin)) + "px";
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, error]);

  useEffect(() => {
    if (open) {
      field.current?.focus();
      field.current?.select();
    }
  }, [open]);

  const close = (restoreFocus: boolean) => {
    setDraft(null);
    setError("");
    if (restoreFocus) trigger.current?.focus();
  };

  return <div className="timeline-seek" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) close(false);
  }}>
    <button type="button" ref={trigger} className="timecode timeline-seek-trigger"
      aria-label="Go to timecode" data-studio-tooltip="Go to timecode" data-shortcut="go-timecode" aria-expanded={open}
      aria-controls={open ? id : undefined} aria-describedby={id + "-position"}
      onClick={() => {
        if (open) close(true);
        else setDraft(currentTimecode);
      }}><span id={id + "-position"}>{currentTimecode}</span></button>
    <button type="button" className="timeline-locate-playhead" hidden={!outside}
      aria-label={locateLabel} data-studio-tooltip={locateLabel}
      onFocus={() => { locateFocused.current = true; }}
      onBlur={() => { locateFocused.current = false; }}
      onClick={() => {
        trigger.current?.focus({ preventScroll: true });
        onLocate();
      }}>
      {outside === "left" ? <ArrowLeft size={16} aria-hidden="true" /> : <ArrowRight size={16} aria-hidden="true" />}
    </button>
    {open && <form id={id} ref={form} popover="manual" className="timeline-seek-form" aria-label="Seek timeline" onSubmit={event => {
      event.preventDefault();
      try {
        const target = parseEditorSeekTime(draft, rate, mode);
        if (endTime ? compareBeatTimelineTime(target, endTime) > 0 : seconds(target) > duration) {
          throw new Error("Enter a position within this project.");
        }
        onSeek(target);
        close(true);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    }} onKeyDown={event => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      }
    }}>
      <label htmlFor={id + "-input"}>Go to timecode</label>
      <input type="text" id={id + "-input"} ref={field} className="num"
        value={draft} maxLength={96} autoComplete="off" spellCheck={false}
        aria-invalid={!!error} aria-describedby={id + "-hint" + (error ? " " + id + "-error" : "")}
        onChange={event => { setDraft(event.target.value); setError(""); }} />
      <Button size="compact" type="submit" className="button compact">Go</Button>
      <span id={id + "-hint"} className="timeline-seek-hint">Preview clock at {timebaseLabel(rate, mode)}. Try 2.5s or 60f.</span>
      {onOpenOutputFormat && <Button size="compact" className="button compact timeline-output-format"
        onClick={() => { close(false); onOpenOutputFormat(); }}>Edit output frame rate</Button>}
      {error && <span id={id + "-error"} role="alert" className="timeline-seek-error">{error}</span>}
    </form>}
  </div>;
}

function TimelineResizeHandle({ controls, height, min, max, onPreview, onResize }: {
  controls: string;
  height: number;
  min: number;
  max: number;
  onPreview: (height?: number) => void;
  onResize: (height?: number) => void;
}) {
  const drag = useRef<{ pointerId: number; y: number; height: number } | null>(null);
  const bound = (value: number) => Math.max(min, Math.min(max, Math.round(value)));
  const current = bound(height);

  const cancel = (target: HTMLDivElement) => {
    const active = drag.current;
    if (!active) return;
    drag.current = null;
    delete target.dataset.resizing;
    onPreview();
    if (target.hasPointerCapture(active.pointerId)) target.releasePointerCapture(active.pointerId);
  };
  useLayoutEffect(() => () => onPreview(), [onPreview]);

  return <div role="separator" tabIndex={0} aria-label="Resize timeline" aria-controls={controls}
    aria-orientation="horizontal" aria-valuemin={min} aria-valuemax={max}
    aria-valuenow={current} aria-valuetext={current + " pixels"}
    aria-description="Drag or use Up and Down to resize. Double-click to reset."
    className="timeline-resize-handle"
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0 || min === max || drag.current) return;
      event.preventDefault();
      const target = event.currentTarget;
      target.focus({ preventScroll: true });
      target.setPointerCapture(event.pointerId);
      target.dataset.resizing = "";
      drag.current = { pointerId: event.pointerId, y: event.clientY, height: current };
    }}
    onPointerMove={event => {
      const active = drag.current;
      if (active?.pointerId === event.pointerId) onPreview(bound(active.height + active.y - event.clientY));
    }}
    onPointerUp={event => {
      const active = drag.current;
      if (active?.pointerId !== event.pointerId) return;
      const next = bound(active.height + active.y - event.clientY);
      cancel(event.currentTarget);
      if (next !== active.height) onResize(next);
    }}
    onPointerCancel={event => {
      if (drag.current?.pointerId === event.pointerId) cancel(event.currentTarget);
    }}
    onLostPointerCapture={event => {
      if (drag.current?.pointerId === event.pointerId) cancel(event.currentTarget);
    }}
    onBlur={event => cancel(event.currentTarget)}
    onDoubleClick={() => onResize()}
    onKeyDown={event => {
      if (event.key === "Escape" && drag.current) {
        event.preventDefault();
        event.stopPropagation();
        cancel(event.currentTarget);
        return;
      }
      if (drag.current) return;
      const step = event.shiftKey ? 48 : 16;
      const destinations: Record<string, number> = {
        ArrowUp: current + step, ArrowDown: current - step, Home: min, End: max,
      };
      const destination = destinations[event.key];
      if (destination === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      onResize(bound(destination));
    }} />;
}

function timelineItemSelector({ kind, id, sceneId }: TimelineSelection): string {
  const source = '[data-timeline-kind="' + kind + '"][data-source-id="' + CSS.escape(id) + '"]';
  return kind === "music" && sceneId ? source + '[data-timeline-scene-id="' + CSS.escape(sceneId) + '"]' : source;
}

type RangeMotion = {
  preview: ClipMovePreview | null;
  handlers: Pick<ComponentPropsWithoutRef<"button">, "aria-haspopup" | "aria-expanded" | "onPointerDown" | "onPointerMove"
    | "onPointerUp" | "onPointerCancel" | "onLostPointerCapture" | "onContextMenu" | "onKeyDown">;
};

function RangeLane({ kind, entries, selection, position, span, select, motion }: {
  kind: string; entries: TimelineRangeEntry[]; selection: TimelineSelection | null;
  position: (time: number) => string; span: number; select: (entry: TimelineRangeEntry, pointer: boolean) => void;
  motion?: (entry: TimelineRangeEntry) => RangeMotion | undefined;
}) {
  const packed = packTimelineRanges(entries);
  return <div className={"track timeline-range-track timeline-" + kind + "-track"} aria-label={kind + " timeline lane"} data-lane={kind}>
    {packed.entries.length ? packed.entries.map(entry => {
      const selected = selection?.kind === entry.selection.kind && selection.id === entry.selection.id
        && selection.sceneId === entry.selection.sceneId;
      const movement = motion?.(entry);
      return <button type="button" key={entry.key}
        className={"timeline-range" + (selected ? " selected" : "") + (entry.historical ? " historical" : "")}
        style={{ left: position(movement?.preview?.absoluteStart ?? seconds(entry.start)),
          width: ((seconds(entry.end) - seconds(entry.start)) / span) * 100 + "%", top: 3 + entry.row * 25 }}
        aria-label={entry.accessibleLabel ?? kind + ": " + entry.label} aria-pressed={selected}
        data-source-id={entry.selection.id} data-timeline-kind={entry.selection.kind} data-timeline-scene-id={entry.selection.sceneId}
        data-start={entry.start.num + "/" + entry.start.den} data-end={entry.end.num + "/" + entry.end.den}
        onPointerDown={event => event.stopPropagation()} {...movement?.handlers} onClick={event => select(entry, event.detail > 0)}
        data-clip-dragging={movement?.preview ? movement.preview.valid ? "valid" : "blocked" : undefined}
        data-studio-tooltip={entry.label + (entry.detail ? " (" + entry.detail + ")" : "")}>
        <span>{entry.label}</span>{entry.historical && <small>historical</small>}
      </button>;
    }) : <span className={kind === "object" ? "timeline-empty-lane" : "sr-only"}>No saved {kind === "object" ? "animation in the selected scene" : kind + " ranges"}</span>}
  </div>;
}

export type TimelineReviewNavigation = { at: RationalTime } | { time: number };

export type TimelineCornerControls = {
  height: number;
  min: number;
  max: number;
  preview: (next?: number) => void;
  save: (next?: number) => void;
};

const foldMemoryStorage = "motionwright.timeline.folded";
/** Whether the timeline was hidden the last time this workspace was open. */
/** Workspaces whose timeline starts folded to its header until the person opens it. */
const FOLDED_BY_DEFAULT = new Set(["Board"]);

function readFoldMemory(key: string | undefined): boolean {
  if (!key) return false;
  try {
    const saved = JSON.parse(localStorage.getItem(foldMemoryStorage) ?? "{}")?.[key];
    return saved === true || (saved === undefined && FOLDED_BY_DEFAULT.has(key));
  } catch { return FOLDED_BY_DEFAULT.has(key); }
}
function writeFoldMemory(key: string | undefined, folded: boolean) {
  if (!key) return;
  try {
    const saved = JSON.parse(localStorage.getItem(foldMemoryStorage) ?? "{}");
    const next = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    if (folded) next[key] = true; else if (FOLDED_BY_DEFAULT.has(key)) next[key] = false; else delete next[key];
    localStorage.setItem(foldMemoryStorage, JSON.stringify(next));
  } catch { /* storage unavailable: the choice lasts for this session only */ }
}

export default function Timeline({
  cornerControls,
  hidden = false,
  undoPaused = false,
  foldable = false,
  foldMemoryKey,
  focusFilmTiming = false,
  assistantReferences = false,
  project,
  selectedSceneId,
  selectScene,
  playhead,
  exactPlayhead,
  setPlayhead,
  previewPlayhead,
  commit,
  commitEdit,
  commitMarker,
  refreshMarkerProject,
  commitSceneTiming,
  desktopMode,
  playbackInProgram = false,
  playing,
  togglePlayback,
  stepFrame,
  rate,
  mode,
  selectedProfileId,
  onSelectProfile,
  onOpenOutputFormat,
  onSelectMode,
  rendererLabels,
  onEditSelection,
  resume,
  onResumed,
  reviewSeek,
  onReviewSeekApplied,
}: {
  cornerControls?: React.RefObject<TimelineCornerControls | null>;
  hidden?: boolean;
  /** Ctrl+Z waits while something else is being reviewed in the timeline's place. */
  undoPaused?: boolean;
  foldable?: boolean;
  /** Remember the hidden state per workspace under this key. */
  foldMemoryKey?: string;
  focusFilmTiming?: boolean;
  project: Project;
  selectedSceneId: string | null;
  selectScene: (id: string, seekToStart?: boolean) => void;
  playhead: number;
  exactPlayhead: RationalTime | null;
  setPlayhead: (value: number, selectCoveringScene?: boolean, at?: RationalTime | null) => void;
  previewPlayhead: (value: number, at?: RationalTime | null) => void;
  commit: (change: Change) => Promise<void>;
  /** Saves one direct edit and rejects when it is refused, so undo history stays truthful. */
  commitEdit?: (change: Change) => Promise<unknown>;
  commitMarker: (change: MarkerChange, requestId: string) => Promise<Project>;
  refreshMarkerProject: (project: Project) => Promise<Project>;
  commitSceneTiming: (project: Project, change: SceneTimingChange, requestId: string) => Promise<Project>;
  desktopMode: boolean;
  assistantReferences?: boolean;
  playbackInProgram?: boolean;
  playing: boolean;
  togglePlayback: () => void;
  stepFrame: (direction: -1 | 1) => void;
  rate: RationalTime;
  mode: TimecodeMode;
  selectedProfileId: string | null;
  onSelectProfile: (id: string) => void;
  onOpenOutputFormat?: (position: TimelineViewPosition) => void;
  onSelectMode: (mode: TimecodeMode) => void;
  rendererLabels: Record<RendererKind,string>;
  onEditSelection: (origin: TimelineReturnPosition, timing?: TimelineClipTimingTarget) => void;
  resume?: TimelineResumePosition;
  onResumed: () => void;
  reviewSeek?: TimelineReviewNavigation;
  onReviewSeekApplied?: () => void;
}) {
  const scope = timelineSelectionScope(project);
  const selectionStorageKey = timelineSelectionStorageKey(scope);
  const [initialSelection] = useState(() => {
    if (!desktopMode) return null;
    try { return readSavedTimelineSelection(window.localStorage.getItem(selectionStorageKey), project, playhead); }
    catch { return null; }
  });
  const lastSavedSelection = useRef(initialSelection ? JSON.stringify(initialSelection) : null);
  const revealInitialSelection = useRef(initialSelection !== null);
  const [selectionIdentity, setSelection] = useState<TimelineSelection | null>(initialSelection?.target ?? null);
  const selection = resolveTimelineSelection(project, selectionIdentity);
  const selectedMarker = selection?.kind === "marker" ? project.markers.find(marker => marker.id === selection.id) : undefined;
  const selectionMissing = selectionIdentity !== null && selection === null;
  useEffect(() => {
    // Rendering already hides a removed resource. Clear its identity as well,
    // without erasing a newer selection made before this effect is processed.
    if (selectionMissing) setSelection(current => current === selectionIdentity ? null : current);
  }, [selectionIdentity, selectionMissing]);
  const storageKey = "motionwright.timeline-view.v1:" + scope;
  const viewStorage = desktopMode ? "localStorage" : "sessionStorage";
  const [initialView] = useState(() => {
    let warning = "";
    const stores = desktopMode ? ["localStorage", "sessionStorage"] as const : ["sessionStorage"] as const;
    for (const store of stores) {
      try {
        const raw = window[store].getItem(storageKey);
        if (raw !== null) return { view: readTimelineView(raw), warning: "" };
      } catch {
        warning = timelineViewRestoreWarning;
      }
    }
    return { view: defaultTimelineView(), warning };
  });
  const [view, setView] = useState(initialView.view);
  const lastSavedView = useRef(view);
  const timelineBodyId = useId();
  const viewOptionsId = useId();
  const viewOptionsToggle = useRef<HTMLButtonElement>(null);
  const [viewOptionsOpen, setViewOptionsOpen] = useState(false);
  const [editToolsOpen, setEditToolsOpen] = useState(false);
  const editToolsId = useId();
  const editToolsToggle = useRef<HTMLButtonElement>(null);
  const pointsId = useId();
  const pointToggle = useRef<HTMLButtonElement>(null);
  const pointList = useRef<HTMLElement>(null);
  const [pointsOpen, setPointsOpen] = useState(false);
  const selectedEditTarget = selection && selection.kind !== "marker" && !(pointsOpen && selection.kind === "cue")
    ? selection : null;
  const [pointListFocus, setPointListFocus] = useState<TimelineSelection | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const clipDrag = useRef<ClipDrag | null>(null);
  const ignoredClipClick = useRef<ClipIdentity | null>(null);
  const [clipPreview, setClipPreview] = useState<(ClipMovePreview & { identity: ClipIdentity }) | null>(null);
  const [clipNotice, setClipNotice] = useState("");
  const [clipMenu, setClipMenu] = useState<ClipMenu | null>(null);
  const clipMenuRef = useRef<HTMLDivElement>(null);
  const closeClipMenu = useCallback((restoreFocus = false) => {
    if (restoreFocus) clipMenu?.anchor.focus({ preventScroll: true });
    setClipMenu(null);
  }, [clipMenu]);
  const cancelClipDrag = useCallback(() => {
    const drag = clipDrag.current;
    if (!drag) return;
    clipDrag.current = null;
    setClipPreview(null);
    if (drag.anchor.hasPointerCapture(drag.pointerId)) drag.anchor.releasePointerCapture(drag.pointerId);
  }, []);
  useLayoutEffect(() => {
    if (!clipMenu) return;
    const menu = clipMenuRef.current;
    if (!menu) return;
    const maxX = window.innerWidth - menu.offsetWidth - 8;
    const maxY = window.innerHeight - menu.offsetHeight - 8;
    menu.style.left = Math.max(8, Math.min(clipMenu.x, maxX)) + "px";
    menu.style.top = Math.max(8, Math.min(clipMenu.y, maxY)) + "px";
    menu.querySelector("button")?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.contains(event.target)) closeClipMenu();
    };
    const displaced = () => closeClipMenu(document.activeElement instanceof Node && menu.contains(document.activeElement));
    const originalAnchor = clipMenu.anchor.getBoundingClientRect();
    const scrolled = () => {
      const currentAnchor = clipMenu.anchor.getBoundingClientRect();
      if (!clipMenu.anchor.isConnected || Math.abs(currentAnchor.left - originalAnchor.left) > .5
        || Math.abs(currentAnchor.top - originalAnchor.top) > .5) displaced();
    };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", displaced);
    window.addEventListener("scroll", scrolled, true);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", displaced);
      window.removeEventListener("scroll", scrolled, true);
    };
  }, [clipMenu, closeClipMenu]);
  const [restored, setRestored] = useState<TimelineResumePosition | null>(null);
  const [savedTiming, setSavedTiming] = useState<SavedSceneTiming | null>(null);
  const [tracksFolded, setTracksFolded] = useState(() => readFoldMemory(foldMemoryKey));
  const [foldMemoryFor, setFoldMemoryFor] = useState(foldMemoryKey);
  if (foldMemoryFor !== foldMemoryKey) {
    setFoldMemoryFor(foldMemoryKey);
    setTracksFolded(readFoldMemory(foldMemoryKey));
  }
  const foldedScroll = useRef<number | null>(null);
  const returningToTrack = (resume && !("focus" in resume)) || (restored && !("focus" in restored));
  const folded = foldable && tracksFolded && !returningToTrack && !reviewSeek && !savedTiming;
  useLayoutEffect(() => {
    cancelClipDrag();
    setClipMenu(null);
    setClipNotice("");
  }, [hidden, folded, scope, project.revision, cancelClipDrag]);
  useLayoutEffect(() => {
    if (!focusFilmTiming || hidden) return;
    setTracksFolded(false);
    setEditToolsOpen(true);
    const frame = requestAnimationFrame(() => {
      const action = panelRef.current?.querySelector<HTMLElement>("[data-film-timing-entry]");
      action?.focus();
      action?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusFilmTiming, hidden]);
  useLayoutEffect(() => {
    if (!foldable || folded || hidden || foldedScroll.current === null || !body.current) return;
    body.current.scrollTop = foldedScroll.current;
    foldedScroll.current = null;
  }, [foldable, folded, hidden]);
  const focusedSavedClip = useRef<HTMLButtonElement | null>(null);
  const [returnNotice, setReturnNotice] = useState("");
  const [panelHeight, setPanelHeight] = useState(280);
  const [previewHeight, setPreviewHeight] = useState<number>();
  const [usefulPanelHeight, setUsefulPanelHeight] = useState(MIN_TIMELINE_HEIGHT);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const [availableHeight, setAvailableHeight] = useState(MAX_TIMELINE_HEIGHT);
  // The height at which every lane shows with no empty band under the last one.
  const [contentHeight, setContentHeight] = useState(MAX_TIMELINE_HEIGHT);
  const [scrollShell, setScrollShell] = useState(false);
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const tracks = body.current;
    const shell = panel?.parentElement;
    if (!panel || !tracks || !shell) return;
    const ruler = tracks.querySelector<HTMLElement>(".ruler");
    const sceneLane = tracks.querySelector<HTMLElement>(".scene-track");

    const measure = () => {
      const editor = shell.querySelector<HTMLElement>(":scope > .editor-grid");
      if (folded || !editor || !panel.getClientRects().length) return;

      const editorHeight = editor.getBoundingClientRect().height;
      const minimumEditorHeight = Number.parseFloat(getComputedStyle(editor).minHeight) || 0;
      const shellRect = shell.getBoundingClientRect();
      const shellViewport = Math.min(shell.clientHeight, window.innerHeight - shellRect.top);
      // Measure the fixed content in shell coordinates so scrolling cannot change the limit.
      const fixedHeight = panel.getBoundingClientRect().top - shellRect.top + shell.scrollTop - editorHeight;
      const room = Math.floor(shellViewport - fixedHeight - minimumEditorHeight);
      const minimumHeight = window.innerWidth <= compactTimelineWidth ? minCompactTimelineHeight : MIN_TIMELINE_HEIGHT;
      const minimumUsefulHeight = Math.max(minimumHeight, panel.offsetHeight - tracks.clientHeight
        + (ruler?.offsetHeight ?? 0) + (sceneLane?.offsetHeight ?? 0));
      const needsShellScroll = room < minimumUsefulHeight;
      setUsefulPanelHeight(minimumUsefulHeight);
      setScrollShell(needsShellScroll);
      setAvailableHeight(needsShellScroll ? Math.floor(shellViewport) : room);
      const lanes = area.current, strip = tracks.querySelector<HTMLElement>(":scope > .timeline-pan-strip");
      if (lanes) setContentHeight(Math.ceil(panel.offsetHeight - tracks.clientHeight + lanes.offsetHeight + (strip?.offsetHeight ?? 0) + 8));
      setPanelHeight(panel.offsetHeight);
      const focusedClip = focusedSavedClip.current;
      if (focusedClip && document.activeElement !== focusedClip) focusedSavedClip.current = null;
      else if (focusedClip && needsShellScroll) revealFocusedClip(focusedClip, shell);
    };
    const observer = new ResizeObserver(measure);
    const observeLayout = () => {
      observer.disconnect();
      observer.observe(shell);
      observer.observe(tracks);
      if (area.current) observer.observe(area.current);
      if (ruler) observer.observe(ruler);
      if (sceneLane) observer.observe(sceneLane);
      for (const child of shell.children) observer.observe(child);
      measure();
    };
    const layoutChanges = new MutationObserver(observeLayout);
    layoutChanges.observe(shell, { childList: true });
    const readViewport = () => {
      setViewportWidth(window.innerWidth);
      measure();
    };
    window.addEventListener("resize", readViewport);
    observeLayout();
    return () => {
      observer.disconnect();
      layoutChanges.disconnect();
      window.removeEventListener("resize", readViewport);
    };
  }, [folded]);
  const compact = viewportWidth <= compactTimelineWidth;
  // A crowded header (inline transport, a selection, a docked Agent) folds the view tools into
  // "View options" instead of wrapping. The width the full row needed is kept, so the row only
  // unfolds once it fits again and never flickers between the two.
  const [crowded, setCrowded] = useState(false);
  const fullRowWidth = useRef(0);
  useLayoutEffect(() => {
    const panel = panelRef.current, header = panel?.querySelector<HTMLElement>(":scope > .timeline-header");
    if (!panel || !header || compact) { setCrowded(false); return; }
    const check = () => {
      const room = panel.clientWidth;
      if (!crowded) {
        // Wider than the panel, or already wrapped onto a second row.
        if (header.scrollWidth > room + 1) { fullRowWidth.current = header.scrollWidth; setCrowded(true); }
        else if (header.offsetHeight > 56) { fullRowWidth.current = room + 200; setCrowded(true); }
      } else if (room >= fullRowWidth.current) setCrowded(false);
    };
    const observer = new ResizeObserver(check);
    observer.observe(panel);
    observer.observe(header);
    check();
    return () => observer.disconnect();
  });
  const foldViewTools = compact || crowded;
  // Folded on a desktop panel, the view tools open in the top layer above their toggle,
  // so the Program, Canvas or a docked panel can never cover them.
  const viewOptionsPanel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = viewOptionsPanel.current, toggle = viewOptionsToggle.current;
    if (!panel || !crowded || typeof panel.showPopover !== "function") return;
    if (!viewOptionsOpen || !toggle) { if (panel.matches(":popover-open")) panel.hidePopover(); return; }
    if (!panel.matches(":popover-open")) panel.showPopover();
    const anchor = toggle.getBoundingClientRect(), { width, height } = panel.getBoundingClientRect(), margin = 8;
    panel.style.left = Math.max(margin, Math.min(anchor.left, window.innerWidth - width - margin)) + "px";
    panel.style.top = Math.max(margin, anchor.top - 8 - height) + "px";
  }, [crowded, viewOptionsOpen]);
  const narrowEditToolbar = viewportWidth <= 374;
  const maxPanelHeight = Math.max(1, Math.min(MAX_TIMELINE_HEIGHT, availableHeight, Math.max(usefulPanelHeight, contentHeight)));
  const minPanelHeight = Math.min(usefulPanelHeight, maxPanelHeight);
  const boundHeight = (next: number) => Math.max(minPanelHeight, Math.min(maxPanelHeight, Math.round(next)));
  const measuredHeight = previewHeight ?? view.height;
  const requestedHeight = measuredHeight === undefined ? undefined : boundHeight(measuredHeight);
  const saveTimelineHeight = (height?: number) => setView(current => ({ ...current, height: height === undefined ? undefined : boundHeight(height) }));
  useLayoutEffect(() => {
    if (!cornerControls || hidden || folded) return;
    cornerControls.current = {
      height: panelHeight, min: minPanelHeight, max: maxPanelHeight, preview: setPreviewHeight, save: saveTimelineHeight,
    };
    return () => { cornerControls.current = null; };
  });
  const [viewWarning, setViewWarning] = useState(initialView.warning);
  const area = useRef<HTMLDivElement>(null);
  const [pixels, setPixels] = useState(1000);
  const gesture = useRef<TimelineDrag | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const cancelDrag = useCallback((pointerId?: number) => {
    const drag = gesture.current;
    if (!drag || (pointerId !== undefined && pointerId !== drag.pointerId)) return;
    gesture.current = null;
    if (drag.kind === "seek" && !drag.pendingTouch) {
      setScrubbing(false);
      setPlayhead(drag.origin, false, drag.exact);
    }
    const surface = area.current;
    if (surface?.hasPointerCapture(drag.pointerId)) surface.releasePointerCapture(drag.pointerId);
  }, [setPlayhead]);
  useLayoutEffect(() => {
    if (hidden || folded) cancelDrag();
  }, [hidden, folded, cancelDrag]);
  useEffect(() => {
    if (lastSavedView.current === view) return;
    lastSavedView.current = view;
    try {
      window[viewStorage].setItem(storageKey, JSON.stringify(view));
      setViewWarning(current => current === timelineViewSaveWarning ? "" : current);
    } catch {
      setViewWarning(timelineViewSaveWarning);
    }
  }, [storageKey, view, viewStorage]);
  useEffect(() => {
    if (!area.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setPixels(entry.contentRect.width);
    });
    observer.observe(area.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!desktopMode || playing || gesture.current?.kind === "seek") return;
    const saved = selectionIdentity && !selectionMissing
      ? JSON.stringify({ target: selectionIdentity, exactTime: exactPlayhead })
      : null;
    if (lastSavedSelection.current === saved) return;
    lastSavedSelection.current = saved;
    try {
      if (saved) window.localStorage.setItem(selectionStorageKey, saved);
      else window.localStorage.removeItem(selectionStorageKey);
    } catch {
      // The current selection remains usable when local storage is unavailable.
    }
  }, [desktopMode, exactPlayhead, playing, selectionIdentity, selectionMissing, selectionStorageKey]);
  useLayoutEffect(() => {
    if (!resume) return;
    if (!("focus" in resume)) setTracksFolded(false);
    setSelection(resume.selection);
    setView(resume.view);
    setPointsOpen(Boolean(resume.pointList));
    setRestored(resume);
    onResumed();
  }, [resume, onResumed]);
  const findPointRow = (target: TimelineSelection) => pointList.current?.querySelector<HTMLButtonElement>(
    '[data-point-kind="' + target.kind + '"][data-point-id="' + CSS.escape(target.id) + '"]',
  );
  useLayoutEffect(() => {
    if (!pointsOpen || !pointListFocus) return;
    const row = findPointRow(pointListFocus);
    row?.focus();
    setPointListFocus(null);
  }, [pointsOpen, pointListFocus]);
  useLayoutEffect(() => {
    if (!restored) return;
    if ("focus" in restored) {
      if (folded) foldedScroll.current = restored.scrollTop;
      else if (body.current) body.current.scrollTop = restored.scrollTop;
      const clock = panelRef.current?.querySelector<HTMLButtonElement>(".timeline-seek-trigger");
      clock?.focus({ preventScroll: true });
      clock?.scrollIntoView({ block: "nearest", inline: "nearest" });
      setReturnNotice("");
      setRestored(null);
      return;
    }
    const row = restored.pointList ? findPointRow(restored.selection) : null;
    const match = body.current?.querySelector<HTMLElement>(timelineItemSelector(restored.selection));
    const clip = match?.getBoundingClientRect();
    const lane = area.current?.getBoundingClientRect();
    const item = clip && lane && clip.right > lane.left && clip.left < lane.right ? match : null;
    if (body.current) body.current.scrollTop = restored.scrollTop;
    const target = row ?? item ?? heading.current;
    target?.focus({ preventScroll: true });
    (row ?? item)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    setReturnNotice(row || item ? "" : "The selected item is unavailable in this Timeline view.");
    setRestored(null);
  }, [restored, folded]);
  useLayoutEffect(() => {
    if (!revealInitialSelection.current || hidden || folded) return;
    if (resume || restored || !selection || selectionIdentity !== initialSelection?.target) {
      revealInitialSelection.current = false;
      return;
    }

    const lanes = body.current;
    const track = area.current;
    const ruler = track?.querySelector(".ruler");
    if (!lanes || !track || !ruler) return;
    const trackBounds = track.getBoundingClientRect();
    // Point groups must be laid out at the measured width before choosing their control.
    if (trackBounds.width <= 0 || Math.abs(trackBounds.width - pixels) > 1) return;

    revealInitialSelection.current = false;
    const item = track.querySelector<HTMLElement>(timelineItemSelector(selection))
      ?? ((selection.kind === "cue" || selection.kind === "marker")
      ? track.querySelector<HTMLElement>(".timeline-point-group.selected") : null);
    if (!item) return;

    const bounds = item.getBoundingClientRect();
    if (bounds.right <= trackBounds.left || bounds.left >= trackBounds.right) return;
    const viewport = lanes.getBoundingClientRect();
    const top = viewport.top + ruler.getBoundingClientRect().height;
    const bottom = Math.min(viewport.bottom, Math.max(window.innerHeight, top + bounds.height + 4));
    if (bounds.bottom > bottom) lanes.scrollTop += Math.ceil(bounds.bottom - bottom + 2);
    else if (bounds.top < top) lanes.scrollTop -= Math.ceil(top - bounds.top + 2);
  }, [hidden, folded, initialSelection, pixels, restored, resume, selection, selectionIdentity]);
  const end = useMemo(() => projectTimelineEnd(project), [project]);
  const duration = end.value;
  const fittedWindow = timelineWindow(duration, view);
  const fitRequest = useRef(0);
  const [fitPreview, setFitPreview] = useState<{
    scope: string;
    duration: number;
    targetZoom: number;
    targetStart: number;
    window: ReturnType<typeof timelineWindow>;
  } | null>(null);
  const windowRange = !hidden && !folded && !savedTiming && fitPreview?.scope === scope
    && fitPreview.duration === duration && fitPreview.targetZoom === view.zoom && fitPreview.targetStart === view.start
    ? fitPreview.window : fittedWindow;

  useLayoutEffect(() => {
    setFitPreview(null);
    return () => cancelAnimationFrame(fitRequest.current);
  }, [scope, duration, hidden, folded, savedTiming]);

  const stopFit = useCallback(() => {
    cancelAnimationFrame(fitRequest.current);
    setFitPreview(null);
  }, []);

  const freezeFitForGesture = () => {
    if (windowRange === fittedWindow) return;
    stopFit();
    setView(current => ({ ...current, zoom: duration / windowRange.span, start: windowRange.start }));
  };

  function fitWindow(zoom: number, start: number) {
    cancelAnimationFrame(fitRequest.current);
    const next = { ...view, zoom, start };
    setView(current => ({ ...current, zoom, start }));
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const from = windowRange;
    const to = timelineWindow(duration, next);
    if (motion.matches || (from.start === to.start && from.end === to.end)) {
      setFitPreview(null);
      return;
    }
    const preview = { scope, duration, targetZoom: zoom, targetStart: start, window: from };
    setFitPreview(preview);
    let origin: number | undefined;
    const animate = (now: number) => {
      origin ??= now;
      const fraction = (now - origin) / 180;
      if (motion.matches || fraction >= 1) {
        setFitPreview(null);
        return;
      }
      const progress = 1 - (1 - fraction) ** 3;
      const start = from.start + (to.start - from.start) * progress;
      const span = from.span + (to.span - from.span) * progress;
      setFitPreview({ ...preview, window: { start, end: start + span, span } });
      fitRequest.current = requestAnimationFrame(animate);
    };
    fitRequest.current = requestAnimationFrame(animate);
  }
  useLayoutEffect(() => {
    if (!savedTiming) return;
    setTracksFolded(false);
    if (hidden || savedTiming.scope !== timelineSelectionScope(project)) {
      setSavedTiming(null);
      return;
    }
    if (project.revision < savedTiming.revision) return;
    const scene = project.revision === savedTiming.revision
      ? project.scenes.find(item => item.id === savedTiming.sceneId) : undefined;
    if (!scene) {
      heading.current?.focus({ preventScroll: true });
      setReturnNotice(savedSceneUnavailable);
      setSavedTiming(null);
      return;
    }

    const start = seconds(scene.start);
    const end = start + seconds(scene.duration);
    let anchor = savedTiming.cutAt;
    if (!anchor && playhead < start) anchor = scene.start;
    if (!anchor && playhead >= end) {
      const last = lastTimelineFrame(end, rate);
      anchor = seconds(last) >= start ? last : scene.start;
    }
    const time = anchor ? seconds(anchor) : playhead;
    const inView = time >= windowRange.start && time <= windowRange.end;
    const clipInView = start < windowRange.end && end > windowRange.start;
    if (!inView || !clipInView) {
      const centered = centerTimeline(view, duration, time);
      if (centered.start !== windowRange.start) {
        setView(centered);
        return;
      }
    }

    const changeScene = selectedSceneId !== scene.id;
    const changeClock = time !== playhead || Boolean(savedTiming.cutAt && playing)
      || Boolean(anchor && (anchor.num !== exactPlayhead?.num || anchor.den !== exactPlayhead?.den));
    if (changeScene || changeClock || selectionIdentity) {
      if (changeScene) selectScene(scene.id, false);
      if (selectionIdentity) setSelection(null);
      if (changeClock) setPlayhead(time, false, anchor);
      return;
    }

    const clip = body.current?.querySelector<HTMLButtonElement>(
      '.timeline-clip[data-scene-id="' + CSS.escape(scene.id) + '"]',
    );
    const tracks = body.current;
    if (clip && tracks && panelRef.current && panelRef.current.offsetHeight < maxPanelHeight) {
      const ruler = tracks.querySelector<HTMLElement>(".ruler");
      const lane = clip.closest<HTMLElement>(".scene-track");
      if (ruler && lane && tracks.clientHeight < ruler.offsetHeight + lane.offsetHeight) return;
    }
    (clip ?? heading.current)?.focus({ preventScroll: true });
    clip?.scrollIntoView({ block: "nearest", inline: "nearest" });
    focusedSavedClip.current = clip ?? null;
    const shell = panelRef.current?.parentElement;
    if (clip && scrollShell && shell) revealFocusedClip(clip, shell);
    setReturnNotice(clip ? "" : savedSceneUnavailable);
    setSavedTiming(null);
  }, [savedTiming, project, hidden, duration, view, windowRange.start, windowRange.end, playhead, rate, playing,
    minPanelHeight, maxPanelHeight, panelHeight, scrollShell, selectedSceneId, selectionIdentity, selectScene, setPlayhead]);
  const points = useMemo<TimelinePoint[]>(() => {
    const cuePoints = project.audio.cues.map(cue => ({ kind: "cue" as const, id: cue.id, label: cue.label, at: cue.at, evidence: cue.evidence }));
    const markerPoints = project.markers.map(marker => ({ kind: "marker" as const, id: marker.id, label: marker.label, at: marker.at }));
    return [...cuePoints, ...markerPoints].sort((a, b) => seconds(a.at) - seconds(b.at));
  }, [project.audio.cues, project.markers]);
  const position = (time: number) => ((time - windowRange.start) / windowRange.span) * 100 + "%";
  const outsidePlayhead: PlayheadEdge | null = playhead < windowRange.start ? "left"
    : playhead > windowRange.end ? "right" : null;
  const playheadPosition = !outsidePlayhead ? `clamp(6px, ${position(playhead)}, calc(100% - 6px))` : null;
  const extras = useMemo(() => timelineExtraTracks(project, selectedProfileId, selectedSceneId, rate),
    [project, selectedProfileId, selectedSceneId, rate]);
  const pan = (amount: number) => {
    stopFit();
    setView(current => ({ ...current, start: timelineWindow(duration, { ...current, start: timelineWindow(duration, current).start + amount }).start }));
  };
  const revealPlayhead = () => {
    stopFit();
    setView(current => centerTimeline(current, duration, playhead));
  };
  const zoom = (value: number) => {
    stopFit();
    setView(current => zoomTimeline(current, duration, value, Math.max(fittedWindow.start, Math.min(fittedWindow.end, playhead))));
  };
  const scrub = (drag: Extract<TimelineDrag, { kind: "seek" }>, clientX: number, commit: boolean) => {
    try {
      const ratio = Math.max(0, Math.min(1, (clientX - drag.left) / drag.width));
      const time = drag.start + ratio * drag.span;
      const at = snapTimelineTime(project, Math.max(0, Math.min(duration, time)), view.snap, rate, drag.span * 8 / Math.max(1, pixels));
      const value = Math.max(0, Math.min(duration, seconds(at)));
      const exact = seconds(at) === value ? at : value === duration ? end.at : null;
      if (commit) {
        setSelection(null);
        setPlayhead(value, true, exact);
      } else {
        previewPlayhead(value, exact);
      }
    } catch (reason) {
      if (commit) {
        setPlayhead(drag.origin, false, drag.exact);
      }
      setViewWarning(reason instanceof Error ? reason.message : String(reason));
    }
  };
  const revealTimelineTime = useCallback((value: number) => {
    stopFit();
    setView(current => {
      const visible = timelineWindow(duration, current);
      if (value >= visible.start && value <= visible.end) return current;
      const next = timelineWindow(duration, { ...current, start: value - visible.span / 2 });
      return { ...current, start: next.start };
    });
  }, [duration, stopFit]);
  const seekToAddress = useCallback((at: RationalTime) => {
    const value = seconds(at);
    setSelection(null);
    setPlayhead(value, true, at);
    revealTimelineTime(value);
  }, [setPlayhead, revealTimelineTime]);
  useLayoutEffect(() => {
    if (!reviewSeek) return;
    setTracksFolded(false);
    if ("at" in reviewSeek) seekToAddress(reviewSeek.at);
    else revealTimelineTime(reviewSeek.time);
    onReviewSeekApplied?.();
  }, [reviewSeek, revealTimelineTime, seekToAddress, onReviewSeekApplied]);
  const seekToLastFrame = () => {
    try {
      seekToAddress(stepTimelineFrame(end, rate, -1, end).at ?? lastTimelineFrame(duration, rate));
    } catch (reason) {
      setViewWarning(reason instanceof Error ? reason.message : String(reason));
    }
  };
  const addMarker = () => commit({
    type: "add_marker",
    at: exactPlayhead ?? timelineMarkerTime(playhead, rate),
    label: "Marker " + (project.markers.length + 1),
  });
  const fitSelectedScene = () => {
    const scene = project.scenes.find(item => item.id === selectedSceneId);
    if (scene) fitWindow(Math.max(1, Math.min(4096, duration / seconds(scene.duration))), seconds(scene.start));
  };
  const shortcutActions = useRef<Record<string, (direction: -1 | 1) => void>>({});
  shortcutActions.current = hidden ? {} : {
    "step-second": direction => {
      const value = Math.max(0, Math.min(duration, playhead + direction));
      setSelection(null);
      setPlayhead(value, true, null);
      revealTimelineTime(value);
    },
    "scene-step": direction => {
      const index = project.scenes.findIndex(scene => scene.id === selectedSceneId);
      const next = project.scenes[Math.max(0, Math.min(project.scenes.length - 1, (index < 0 ? 0 : index) + direction))];
      if (next) selectScene(next.id, true);
    },
    "go-ends": direction => direction < 0 ? seekToAddress({ num: "0", den: "1" }) : seekToLastFrame(),
    "go-timecode": () => panelRef.current?.querySelector<HTMLButtonElement>(".timeline-header button[aria-label='Go to timecode']")?.click(),
    "add-marker": () => { if (!folded) void addMarker(); },
    zoom: direction => zoom(direction > 0 ? view.zoom * 2 : view.zoom / 2),
    "fit-project": () => fitWindow(1, 0),
    "fit-scene": fitSelectedScene,
    "cycle-snap": () => setView(current => ({ ...current, snap: current.snap === "frames" ? "cues" : current.snap === "cues" ? "off" : "frames" })),
    "toggle-timeline-size": () => setView(current => ({ ...current, expanded: !current.expanded, height: undefined })),
  };
  // Undo also covers edits made on the picture, so it works while the timeline is closed.
  if (!undoPaused && commitEdit) Object.assign(shortcutActions.current, {
    "timeline-undo": () => void stepHistory("undo"),
    "timeline-redo": () => void stepHistory("redo"),
  });
  if (!hidden && commitEdit) Object.assign(shortcutActions.current, {
    "split-at-playhead": () => splitAtPlayhead(),
    "timeline-copy": () => { copySelectedBeat(); },
    "timeline-paste": () => pasteAtPlayhead(),
    "timeline-delete": () => { deleteSelectedBeat(); },
  });
  useEffect(() => onShortcut((id, direction) => shortcutActions.current[id]?.(direction ?? 1)), []);
  const ticks = timelineTicks(windowRange.start, windowRange.span, pixels, rate);
  // Four quiet subdivisions between labelled ticks give the ruler a sense of scale.
  const minorTicks = ticks.length > 1 ? ticks.slice(0, -1).flatMap((tick, index) => {
    const step = (ticks[index + 1] - tick) / 5;
    return [1, 2, 3, 4].map(part => tick + step * part);
  }).filter(tick => tick > windowRange.start && tick < windowRange.end) : [];
  const selectedSceneEntry = project.scenes.find(scene => scene.id === selectedSceneId);
  const selectedSceneColumn = selectedSceneEntry ? {
    start: Math.max(windowRange.start, seconds(selectedSceneEntry.start)),
    end: Math.min(windowRange.end, seconds(selectedSceneEntry.start) + seconds(selectedSceneEntry.duration)),
  } : null;
  const thumbnailBackground = canvasBackground(project.visual_language.palette);
  const thumbnailInk = inheritedTextInk(project.visual_language.palette);
  // The Audio ledger retains every take. The VO lane represents the active
  // take used by narration and native mix intent, not overlapping alternatives.
  const measuredVoice = project.audio.voice_tracks.filter((track) => track.id === project.audio.active_voice_track_id);
  const measuredAssetIds = new Set(project.audio.voice_tracks.map((track) => track.asset_id));
  const pendingAudio = project.assets.filter(
    (asset) => asset.media_type.startsWith("audio/") && !measuredAssetIds.has(asset.id),
  );
  const beatEntries = project.scenes.flatMap((scene) =>
    scene.beats.map((beat) => {
      const sceneStart = seconds(scene.start);
      const sceneEnd = sceneStart + seconds(scene.duration);
      const start = Math.min(sceneEnd, sceneStart + seconds(beat.start));
      const end = Math.min(sceneEnd, start + seconds(beat.duration));
      return { scene, beat, start, end };
    }),
  );

  // Lanes with content get room; empty lanes stay as quiet 20px rows.
  const laneHeight = (populated: boolean, packed = 32) => populated ? Math.max(32, packed) : 20;
  const trackLayout = {
    object: { label: "Objects", height: laneHeight(extras.object.length > 0, packTimelineRanges(extras.object).height), populated: extras.object.length > 0, count: extras.object.length },
    camera: { label: "Camera", height: laneHeight(extras.camera.length > 0, packTimelineRanges(extras.camera).height), populated: extras.camera.length > 0, count: extras.camera.length },
    beat: { label: "Beats", height: laneHeight(beatEntries.length > 0), populated: beatEntries.length > 0, count: beatEntries.length },
    voice: { label: "Voice", height: laneHeight(project.audio.voice_tracks.length > 0 || pendingAudio.length > 0), populated: project.audio.voice_tracks.length > 0 || pendingAudio.length > 0, count: project.audio.voice_tracks.length + pendingAudio.length },
    music: { label: "Music", height: laneHeight(extras.music.length > 0, packTimelineRanges(extras.music).height), populated: extras.music.length > 0, count: extras.music.length },
    sfx: { label: "SFX", height: laneHeight(extras.sfx.length > 0, packTimelineRanges(extras.sfx).height), populated: extras.sfx.length > 0, count: extras.sfx.length },
    transcript: { label: "Transcript", height: laneHeight(project.audio.transcript.length > 0), populated: project.audio.transcript.length > 0, count: project.audio.transcript.length },
    cues: { label: "Cues", height: 32, populated: points.length > 0, count: points.length },
    review: { label: "Reviews", height: laneHeight(extras.review.length > 0, packTimelineRanges(extras.review).height), populated: extras.review.length > 0, count: extras.review.length },
  };

  const laneGroupStart = new Set(["voice", "cues"]);
  const visibleTracks = new Map(Object.entries(trackLayout).filter(([, track]) => !view.hideEmptyTracks || track.populated));
  const heights = [28, view.expanded ? 56 : compact ? 36 : 40, ...Array.from(visibleTracks.values(), track => track.height)];
  const rows = { gridTemplateRows: heights.map(height => height + "px").join(" "), height: heights.reduce((sum, height) => sum + height, 0) };

  const selectAt = (
    time: number,
    nextSelection: TimelineSelection,
    sceneId?: string,
    exactAt?: RationalTime,
  ) => {
    const bounded = Math.max(0, Math.min(duration, time));
    const targetScene = sceneId ? project.scenes.find(scene => scene.id === sceneId) : null;
    setPlayhead(bounded, !targetScene, exactAt);
    setSelection(nextSelection);
    if (targetScene && targetScene.id !== selectedSceneId) {
      selectScene(targetScene.id, false);
    }
  };


  const selectPoint = (point: TimelinePoint, reveal = false) => {
    const time = seconds(point.at);
    selectAt(time, { kind: point.kind, id: point.id }, undefined, point.at);
    if (reveal) revealTimelineTime(time);
  };

  const currentPosition = (pointList = pointsOpen): TimelineViewPosition => ({
    selection: selectionIdentity, playhead,
    exactTime: exactPlayhead,
    view, scrollTop: folded ? foldedScroll.current ?? 0 : body.current?.scrollTop ?? 0, pointList,
  });

  const requestClipTiming = (selection: ClipIdentity, operation: "move" | "trim" | "fit", start?: RationalTime) => {
    const origin = { ...currentPosition(false), selection };
    if (selection.kind === "object") {
      if (operation !== "trim") onEditSelection(origin, { kind: "object", target: { operation, start, revision: project.revision } });
      return;
    }
    if (operation === "fit") return;
    if (selection.kind === "beat") {
      onEditSelection(origin, { kind: "beat", target: operation === "trim" ? { operation } : { operation, start } });
    } else if (selection.kind === "transcript") {
      onEditSelection(origin, { kind: "transcript", target: { operation, start, revision: project.revision } });
    } else if (operation === "move") {
      onEditSelection(origin, { kind: "sfx", target: { start, revision: project.revision } });
    }
  };

  const beginClipDrag = (event: ReactPointerEvent<HTMLButtonElement>, range: ClipRange | null) => {
    event.stopPropagation();
    if (event.button !== 0 || !event.isPrimary || clipDrag.current) return;
    ignoredClipClick.current = null;
    setClipNotice("");
    if (!range || compareBeatTimelineTime(range.lastStart, projectStart) <= 0) return;
    freezeFitForGesture();
    const anchor = event.currentTarget;
    clipDrag.current = {
      range, anchor, pointerId: event.pointerId, originX: event.clientX, originY: event.clientY,
      secondsPerPixel: windowRange.span / Math.max(1, area.current?.clientWidth ?? pixels), preview: null,
    };
    anchor.setPointerCapture(event.pointerId);
  };

  const beginBeatDrag = (event: ReactPointerEvent<HTMLButtonElement>, scene: Scene, beat: Beat) =>
    beginClipDrag(event, {
      identity: { kind: "beat", id: beat.id }, origin: scene.start, start: beat.start, duration: beat.duration,
      lastStart: subtractTimelineTime(scene.duration, beat.duration),
      canPlace: (start, end) => scene.beats.every(other => other.id === beat.id || compareBeatTimelineTime(end, other.start) <= 0
        || compareBeatTimelineTime(start, beatTimelineEnd(other)) >= 0),
    });

  const captionTimingLocked = !!project.production_design?.narration_take_lock || project.locks.some(lock =>
    lock.resource === "project:" + project.id && (lock.kind === "timing" || lock.kind === "content"));
  const beginCaptionDrag = (event: ReactPointerEvent<HTMLButtonElement>, segment: Project["audio"]["transcript"][number]) => {
    const track = !captionTimingLocked && project.audio.voice_tracks.find(track => track.id === segment.voice_track_id);
    if (!track) return beginClipDrag(event, null);
    const cutEnd = end.at && compareBeatTimelineTime(end.at, track.measured_duration) < 0 ? end.at : track.measured_duration;
    const duration = subtractTimelineTime(segment.end, segment.start);
    beginClipDrag(event, { identity: { kind: "transcript", id: segment.id }, origin: projectStart, start: segment.start,
      duration, lastStart: subtractTimelineTime(cutEnd, duration), canPlace: canPlaceCaption });
  };

  const clipMenuAtPointer = (event: ReactMouseEvent<HTMLButtonElement>, identity: ClipIdentity) => {
    event.preventDefault();
    event.stopPropagation();
    cancelClipDrag();
    // The menu acts on what it was opened on, so that item becomes the selection.
    if (identity.kind === "beat") setSelection({ kind: "beat", id: identity.id });
    setClipMenu({ identity, anchor: event.currentTarget, x: event.clientX, y: event.clientY });
  };
  const clipMenuAtKeyboard = (event: ReactKeyboardEvent<HTMLButtonElement>, identity: ClipIdentity) => {
    if (event.key === "Escape" && clipDrag.current) {
      event.preventDefault();
      event.stopPropagation();
      ignoredClipClick.current = clipDrag.current.range.identity;
      cancelClipDrag();
      return;
    }
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    event.preventDefault();
    event.stopPropagation();
    const anchor = event.currentTarget;
    const bounds = anchor.getBoundingClientRect();
    setClipMenu({ identity, anchor, x: bounds.left, y: bounds.bottom + 4 });
  };

  const updateClipDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = clipDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.originX;
    if (!drag.preview && Math.abs(dx) < 6) return;
    if (!drag.preview && Math.abs(event.clientY - drag.originY) > Math.abs(dx)) return;
    event.stopPropagation();
    const { range, secondsPerPixel } = drag;
    const boundsEnd = addTimelineTime(range.origin, range.lastStart);
    const originalStart = seconds(addTimelineTime(range.origin, range.start));
    const snapped = snapTimelineTime(project, originalStart + dx * secondsPerPixel, view.snap, range.rate ?? rate, secondsPerPixel * 8);
    const at = range.rate ? graphFrameTime(Math.round(seconds(snapped) * editorFps(range.rate)), range.rate) : snapped;
    const start = compareBeatTimelineTime(at, range.origin) <= 0 ? projectStart
      : compareBeatTimelineTime(at, boundsEnd) >= 0 ? range.lastStart : subtractTimelineTime(at, range.origin);
    if (drag.preview && compareBeatTimelineTime(drag.preview.start, start) === 0) return;
    const valid = range.canPlace(start, addTimelineTime(start, range.duration));
    drag.preview = { start, absoluteStart: seconds(addTimelineTime(range.origin, start)), valid };
    ignoredClipClick.current = range.identity;
    setClipPreview({ ...drag.preview, identity: range.identity });
  };

  const finishClipDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = clipDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const { preview, range } = drag;
    cancelClipDrag();
    if (preview && !preview.valid) setClipNotice(range.blockedNotice ?? (range.identity.kind === "sfx"
      ? "Keep the sound within its source placement and tail limits." : range.identity.kind === "object"
        ? "This placement puts an animation key outside the saved scene limits." : "This move overlaps another beat."));
    else if (preview && compareBeatTimelineTime(preview.start, range.start) !== 0) {
      // A beat moves where it is dropped and saves at once; Ctrl+Z takes it back.
      if (range.identity.kind === "beat" && commitEdit) {
        const beatId = range.identity.id, start = preview.start;
        void runEdit(() => moveBeatEdit(project, beatId, start));
      } else requestClipTiming(range.identity, "move", preview.start);
    }
  };

  // Direct edits: one saved change each, recorded for undo only once saved.
  const editBusy = useRef(false);
  const runEdit = async (make: () => TimelineEdit, after?: (edit: TimelineEdit) => void) => {
    if (!commitEdit || editBusy.current) return;
    let edit: TimelineEdit;
    try { edit = make(); } catch (reason) { setClipNotice(reason instanceof Error ? reason.message : String(reason)); return; }
    editBusy.current = true;
    try {
      await commitEdit(edit.redo(project));
      recordTimelineEdit(project, edit);
      setClipNotice("");
      after?.(edit);
    } catch (reason) {
      setClipNotice(reason instanceof Error ? reason.message : String(reason));
    } finally { editBusy.current = false; }
  };
  const [undoNotice, setUndoNotice] = useState("");
  useEffect(() => {
    if (!undoNotice) return;
    const timer = window.setTimeout(() => setUndoNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [undoNotice]);
  const stepHistory = async (direction: "undo" | "redo") => {
    const say = (text: string) => { setClipNotice(text); setUndoNotice(text); };
    if (!commitEdit || editBusy.current) return;
    const edit = direction === "undo" ? peekTimelineUndo(project) : peekTimelineRedo(project);
    if (!edit) { say(direction === "undo" ? "Nothing to undo." : "Nothing to redo."); return; }
    editBusy.current = true;
    try {
      await commitEdit(direction === "undo" ? edit.undo(project) : edit.redo(project));
      settleTimelineUndo(project, direction);
      say((direction === "undo" ? "Undid: " : "Redid: ") + edit.label);
    } catch (reason) {
      say("Could not " + direction + " " + edit.label.toLowerCase() + ". " + (reason instanceof Error ? reason.message : String(reason)));
    } finally { editBusy.current = false; }
  };
  const playheadTime = () => exactPlayhead ?? timelineMarkerTime(playhead, rate);
  const beatUnderPlayhead = () => {
    const at = seconds(playheadTime());
    return beatEntries.find(entry => at > entry.start && at < entry.end)?.beat;
  };
  const splitAtPlayhead = (beatId?: string) => {
    const id = beatId ?? (selection?.kind === "beat" ? selection.id : beatUnderPlayhead()?.id);
    if (!id) { setClipNotice("Put the playhead over a beat to split it."); return; }
    void runEdit(() => splitBeatEdit(project, id, playheadTime()), edit => {
      const change = edit.redo(project);
      const right = change.type === "edit_scene_beat_timeline" ? change.beats.find(item => !change.expected_beats.some(old => old.id === item.id)) : undefined;
      if (right) setSelection({ kind: "beat", id: right.id });
      setClipNotice(edit.label + ". Ctrl+Z undoes it.");
    });
  };
  const copySelectedBeat = (beatId?: string) => {
    const id = beatId ?? (selection?.kind === "beat" ? selection.id : undefined);
    const beat = id ? project.scenes.flatMap(scene => scene.beats).find(item => item.id === id) : undefined;
    if (!beat) return false;
    copyTimelineBeat(beat);
    setClipNotice("Copied " + beat.label + ". Paste puts it at the playhead.");
    return true;
  };
  const pasteAtPlayhead = () => {
    const copied = timelineClipboard();
    if (!copied) { setClipNotice("Copy a beat first."); return; }
    void runEdit(() => pasteBeatEdit(project, copied.beat, playheadTime()), edit => {
      const id = pastedBeatId(edit, project);
      if (id) setSelection({ kind: "beat", id });
    });
  };
  const deleteSelectedBeat = (beatId?: string) => {
    const id = beatId ?? (selection?.kind === "beat" ? selection.id : undefined);
    if (!id) return false;
    void runEdit(() => deleteBeatEdit(project, id), edit => { setSelection(null); setClipNotice(edit.label + ". Ctrl+Z undoes it."); });
    return true;
  };

  // Edge handles: drag a beat's start or end; it can grow into free space up to its neighbours.
  const [beatResize, setBeatResize] = useState<{ beatId: string; start: RationalTime; end: RationalTime } | null>(null);
  const resizeDrag = useRef<{ pointerId: number; beat: Beat; scene: Scene; edge: "start" | "end"; originX: number;
    secondsPerPixel: number; min: RationalTime; max: RationalTime; moved: boolean } | null>(null);
  const beginBeatResize = (event: ReactPointerEvent<HTMLSpanElement>, scene: Scene, beat: Beat, edge: "start" | "end") => {
    event.stopPropagation();
    if (event.button !== 0 || !event.isPrimary || !commitEdit) return;
    event.preventDefault();
    const others = scene.beats.filter(other => other.id !== beat.id);
    const before = others.filter(other => compareBeatTimelineTime(beatTimelineEnd(other), beat.start) <= 0).map(beatTimelineEnd);
    const after = others.filter(other => compareBeatTimelineTime(other.start, beatTimelineEnd(beat)) >= 0).map(other => other.start);
    const frame: RationalTime = { num: rate.den, den: rate.num };
    resizeDrag.current = {
      pointerId: event.pointerId, beat, scene, edge, originX: event.clientX, moved: false,
      secondsPerPixel: windowRange.span / Math.max(1, area.current?.clientWidth ?? pixels),
      min: edge === "start" ? before.reduce((late, time) => compareBeatTimelineTime(time, late) > 0 ? time : late, projectStart)
        : addTimelineTime(beat.start, frame),
      max: edge === "end" ? after.reduce((early, time) => compareBeatTimelineTime(time, early) < 0 ? time : early, scene.duration)
        : subtractTimelineTime(beatTimelineEnd(beat), frame),
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    ignoredClipClick.current = { kind: "beat", id: beat.id };
  };
  const updateBeatResize = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const drag = resizeDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const dx = event.clientX - drag.originX;
    if (!drag.moved && Math.abs(dx) < 3) return;
    drag.moved = true;
    const { beat, scene, edge } = drag;
    const edgeAt = seconds(addTimelineTime(scene.start, edge === "start" ? beat.start : beatTimelineEnd(beat)));
    const snapped = snapTimelineTime(project, edgeAt + dx * drag.secondsPerPixel, view.snap, rate, drag.secondsPerPixel * 8);
    let local = subtractTimelineTime(snapped, scene.start);
    if (compareBeatTimelineTime(local, drag.min) < 0) local = drag.min;
    if (compareBeatTimelineTime(local, drag.max) > 0) local = drag.max;
    setBeatResize(edge === "start" ? { beatId: beat.id, start: local, end: beatTimelineEnd(beat) }
      : { beatId: beat.id, start: beat.start, end: local });
  };
  const finishBeatResize = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const drag = resizeDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    resizeDrag.current = null;
    const result = beatResize;
    setBeatResize(null);
    if (!drag.moved || !result) return;
    if (compareBeatTimelineTime(result.start, drag.beat.start) === 0 && compareBeatTimelineTime(result.end, beatTimelineEnd(drag.beat)) === 0) return;
    void runEdit(() => resizeBeatEdit(project, drag.beat.id, result.start, result.end));
  };
  const cancelBeatResize = () => { resizeDrag.current = null; setBeatResize(null); };

  const soundMovement = (entry: TimelineRangeEntry): RangeMotion | undefined => {
    const cue = project.audio.sfx_cues?.find(sound => sound.id === entry.selection.id);
    if (!cue || sfxLocked(project, cue.id, { sceneId: cue.scene_id })) return undefined;
    const identity = { kind: "sfx", id: cue.id } as const;
    const range: ClipRange = {
      identity, origin: projectStart, start: entry.start, duration: subtractTimelineTime(entry.end, entry.start),
      rate: soundRate, lastStart: lastTimelineFrame(duration, soundRate),
      canPlace: at => {
        try { soundOffsetAt(project, cue, at); return true; } catch { return false; }
      },
    };
    return rangeMovement(range);
  };

  const rangeMovement = (range: ClipRange): RangeMotion => {
    const { identity } = range;
    return { preview: clipPreview?.identity.kind === identity.kind && clipPreview.identity.id === identity.id ? clipPreview : null,
      handlers: {
        "aria-haspopup": "menu", "aria-expanded": clipMenu?.identity.kind === identity.kind && clipMenu.identity.id === identity.id,
        onPointerDown: event => beginClipDrag(event, range), onPointerMove: updateClipDrag,
        onPointerUp: finishClipDrag, onPointerCancel: cancelClipDrag, onLostPointerCapture: cancelClipDrag,
        onContextMenu: event => clipMenuAtPointer(event, identity), onKeyDown: event => clipMenuAtKeyboard(event, identity),
      },
    };
  };

  const objectMovement = (entry: TimelineRangeEntry): RangeMotion | undefined => {
    if (entry.inheritedMotion) return undefined;
    const scene = project.scenes.find(item => item.id === entry.sceneId);
    const node = scene?.nodes.find(item => item.id === entry.selection.id);
    if (!scene || !node || project.locks.some(lock => lock.resource === "scene:" + scene.id
      && (lock.kind === "position" || lock.kind === "timing"))
      || node.keyframes.some(key => node.property_locks.includes(motionPropertyLock(key.property)))) return undefined;
    const duration = subtractTimelineTime(entry.end, entry.start);
    const end = subtractTimelineTime(entry.end, scene.start);
    const endingKeys = node.keyframes.filter(key => compareBeatTimelineTime(key.at, end) === 0);
    const camera = project.production_design?.camera_reframes?.find(move => move.scene_id === scene.id);
    return rangeMovement({
      identity: { kind: "object", id: node.id }, origin: scene.start,
      start: subtractTimelineTime(entry.start, scene.start), duration,
      lastStart: subtractTimelineTime(scene.duration, duration),
      blockedNotice: camera ? "The saved camera does not support moving the animation to this position." : undefined,
      canPlace: (start, newEnd) => {
        if (!endingKeys.every(key => keyframeFitsSceneDuration({ ...key, at: newEnd }, scene.duration))) return false;
        if (!camera || compareBeatTimelineTime(start, subtractTimelineTime(entry.start, scene.start)) === 0) return true;
        try {
          const range = { mode: "move" as const, start: formatBeatTime(start), end: "" };
          const keyframes = parseScopedMotion(retimeMotionRows(scopedMotionRows(node.keyframes), range, scene.duration));
          validateCameraReframe(camera, { ...scene, nodes: scene.nodes.map(item => item.id === node.id ? { ...node, keyframes } : item) });
          return true;
        } catch { return false; }
      },
    });
  };

  const selectRange = (entry: TimelineRangeEntry, pointer: boolean) => {
    if (pointer && ignoredClipClick.current?.kind === entry.selection.kind && ignoredClipClick.current.id === entry.selection.id) {
      ignoredClipClick.current = null;
      return;
    }
    selectAt(seconds(entry.start), entry.selection, entry.sceneId, entry.start);
  };

  const inspectSelection = (pointListOrigin = false) => {
    if (!selection || !selectionIdentity) return;
    onEditSelection({ ...currentPosition(pointListOrigin), selection: selectionIdentity });
    if (pointListOrigin) setPointsOpen(false);
  };

  const contextLabel = selection?.label ?? project.scenes.find(scene => scene.id === selectedSceneId)?.name ?? "project";
  const sizeLabel = view.expanded ? timelineCopyEn.compact : timelineCopyEn.expand;
  const shortSizeLabel = view.expanded ? timelineCopyEn.compactShort : timelineCopyEn.expandShort;
  const foldLabel = folded ? "Show timeline" : "Hide timeline";
  const toggleTracks = () => {
    if (!folded) {
      foldedScroll.current = body.current?.scrollTop ?? 0;
      setViewOptionsOpen(false);
      setPointsOpen(false);
      setEditToolsOpen(false);
      cancelDrag();
    }
    setTracksFolded(!folded);
    writeFoldMemory(foldMemoryKey, !folded);
  };

  return (
    <section id="studio-timeline" hidden={hidden} ref={panelRef} className={"timeline-panel timeline-with-navigation"
      + (folded ? " timeline-folded" : view.expanded ? " timeline-expanded" : "")
      + (!folded && scrollShell ? " timeline-shell-scroll" : "")}
      aria-label="Timeline" data-scrubbing={scrubbing || undefined} data-crowded={crowded || undefined}
      data-playhead-outside={folded ? undefined : outsidePlayhead ?? undefined}
      style={folded ? undefined : { minHeight: minPanelHeight, maxHeight: maxPanelHeight, height: requestedHeight, flexBasis: requestedHeight }}>
      {hidden && undoNotice && createPortal(<p className="undo-notice" role="status">{undoNotice}</p>, document.body)}
      <span className="sr-only timeline-scrub-status" role="status">{scrubbing ? timelineCopyEn.previewing : ""}</span>
      {!folded && <TimelineResizeHandle controls={timelineBodyId} height={panelHeight} min={minPanelHeight} max={maxPanelHeight}
        onPreview={setPreviewHeight} onResize={saveTimelineHeight} />}
      <div className="timeline-header">
        <h2 className="timeline-title" ref={heading} tabIndex={-1}>
          <Film size={15} aria-hidden="true" />
          <span className="sr-only">Timeline</span>
        </h2>
        <div className="timeline-selection-context" aria-live="polite">
          {selection && <span>{selection.kind}</span>}
          <strong data-studio-tooltip={contextLabel}>{contextLabel}</strong>
        </div>
        <div className="timeline-timebase" hidden={folded} aria-label="Editor timebase controls">
          <label htmlFor="editor-timebase">Output format</label>
          <select
            id="editor-timebase"
            aria-label="Editor preview timebase"
            value={selectedProfileId ?? ""}
            disabled={project.deliverables.length === 0}
            onChange={(event) => onSelectProfile(event.target.value)}
            aria-description="A display-only frame clock. Does not modify the export profile or project." data-studio-tooltip="A display-only frame clock. Does not modify the export profile or project."
          >
            {project.deliverables.length === 0 ? <option value="">24 fps fallback</option> : null}
            {project.deliverables.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.name} ({validEditorRate(profile.frame_rate)
                  ? timebaseLabel(profile.frame_rate, "ndf")
                  : "24 fps fallback"})
              </option>
            ))}
          </select>
          {supportsDropFrame(rate) && (
            <select aria-label="Timecode numbering" value={mode}
              aria-description="Display numbering only; does not change exported media." data-studio-tooltip="Display numbering only; does not change exported media."
              onChange={(event) => onSelectMode(event.target.value as TimecodeMode)}>
              <option value="ndf">NDF</option>
              <option value="df">DF</option>
            </select>
          )}
        </div>
        <div className="timeline-navigation" hidden={folded} aria-label="Timeline view controls">
          <div className="timeline-tool-group timeline-view-primary" role="group" aria-label="Timeline layout">
            <Button size="compact" className="button compact timeline-icon-tool" aria-label={timelineCopyEn.fit}
              data-studio-tooltip={timelineCopyEn.fit} data-shortcut="fit-project" onClick={() => fitWindow(1, 0)}>
              <ArrowLeftRight size={15} aria-hidden="true" />
              <span className="timeline-layout-full">{timelineCopyEn.fit}</span>
              <span className="timeline-layout-short" aria-hidden="true">{timelineCopyEn.fitShort}</span>
            </Button>
            <Button size="compact" className="button compact timeline-icon-tool" aria-label={sizeLabel} aria-expanded={view.expanded}
              data-studio-tooltip={sizeLabel} data-shortcut="toggle-timeline-size" onClick={() =>
              setView(current => ({ ...current, expanded: !current.expanded, height: undefined }))}>
              <PanelBottomClose size={15} aria-hidden="true" />
              <span className="timeline-layout-full">{sizeLabel}</span>
              <span className="timeline-layout-short" aria-hidden="true">{shortSizeLabel}</span>
            </Button>
          </div>
          <div className="timeline-view-disclosure" onKeyDown={event => {
            if (!foldViewTools || !viewOptionsOpen || event.key !== "Escape") return;
            event.preventDefault();
            setViewOptionsOpen(false);
            viewOptionsToggle.current?.focus();
          }} onBlur={event => {
            if (foldViewTools && !event.currentTarget.contains(event.relatedTarget)) setViewOptionsOpen(false);
          }}>
            {foldViewTools && <Button size="compact" ref={viewOptionsToggle} className="button compact timeline-view-toggle"
              aria-label="View options" aria-expanded={viewOptionsOpen} aria-controls={viewOptionsId}
              onClick={() => { setEditToolsOpen(false); setPointsOpen(false); setViewOptionsOpen(current => !current); }}>
              <span className="timeline-view-full">View options</span><span className="timeline-view-short">View</span>
              <ChevronDown size={14} aria-hidden="true" />
            </Button>}
            <div id={viewOptionsId} ref={viewOptionsPanel} className="timeline-view-options" hidden={foldViewTools && !viewOptionsOpen}
              popover={crowded ? "manual" : undefined}>
              <div className="timeline-tool-group" role="group" aria-label="Zoom and fit">
                <span className="timeline-zoom-stepper">
                <Button size="compact" className="button compact" aria-label="Zoom out timeline" data-studio-tooltip="Zoom out" data-shortcut="zoom" disabled={view.zoom <= 1} onClick={() => zoom(view.zoom / 2)}><Minus size={14} aria-hidden="true" /></Button>
                <label><span className="sr-only">Zoom </span><select aria-label="Timeline zoom" data-studio-tooltip="Zoom" value={view.zoom} onChange={event => zoom(Number(event.target.value))}>
                  {[...new Set([1,2,4,8,16,32,64,128,256,512,1024,2048,4096,view.zoom])].sort((a,b)=>a-b).map(value => <option key={value} value={value}>{value.toFixed(value % 1 ? 2 : 0)}×</option>)}
                </select></label>
                <Button size="compact" className="button compact" aria-label="Zoom in timeline" data-studio-tooltip="Zoom in" data-shortcut="zoom" disabled={view.zoom >= 4096} onClick={() => zoom(view.zoom * 2)}><Plus size={14} aria-hidden="true" /></Button>
                </span>
                <Button size="compact" className="button compact timeline-icon-tool" disabled={!selectedSceneId}
                  aria-label="Fit scene" data-studio-tooltip="Fit scene" data-shortcut="fit-scene" onClick={fitSelectedScene}><ScanSearch size={15} aria-hidden="true" /><span className="timeline-tool-label">Fit scene</span></Button>
              </div>
              <div className="timeline-tool-group" role="group" aria-label="View settings">
                <label className="timeline-snap-pill" data-snap={view.snap} data-studio-tooltip="Snap" data-shortcut="cycle-snap"><Magnet size={15} aria-hidden="true" /><span className="sr-only">Snap </span><select aria-label="Timeline snapping" value={view.snap} onChange={event => setView(current => ({ ...current,snap:event.target.value as TimelineSnap }))}>
                  <option value="frames">Frames</option><option value="cues">Cues and frames</option><option value="off">Off</option>
                </select></label>
              </div>
              <div className="timeline-tool-group" role="group" aria-label="Track visibility">
                <Button size="compact" className="button compact timeline-icon-tool timeline-empty-tracks-toggle" aria-pressed={view.hideEmptyTracks === true}
                aria-label={timelineCopyEn.hideEmptyTracks}
                  data-studio-tooltip={timelineCopyEn.hideEmptyTracks}
                  onClick={() => setView(current => ({ ...current, hideEmptyTracks: current.hideEmptyTracks ? undefined : true }))}>
                  <Eye size={15} aria-hidden="true" /><span className="timeline-tool-label">{timelineCopyEn.hideEmptyTracks}</span>
                </Button>
              </div>
            </div>
          </div>
          {points.length > 0 && <div className="timeline-point-disclosure" onKeyDown={event => {
            if (!pointsOpen || event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            setPointsOpen(false);
            pointToggle.current?.focus();
          }} onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) setPointsOpen(false);
          }}>
            <Button size="compact" ref={pointToggle} className="button compact timeline-point-toggle"
              aria-label="Cues and markers" data-studio-tooltip="Cues and markers"
              aria-controls={pointsId} aria-expanded={pointsOpen}
              onClick={() => { setEditToolsOpen(false); setViewOptionsOpen(false); setPointsOpen(open => !open); }}>
              <List size={14} aria-hidden="true" /><span>{compact ? "Cues" : "Cues and markers"}</span>
            </Button>
            <section className="timeline-point-list" id={pointsId} ref={pointList}
              aria-label="Cues and markers" hidden={!pointsOpen}>
              {pointsOpen && <>
                <h3>Cues and markers</h3>
                <ol>
                  {points.map(point => (
                    <li key={point.kind + ":" + point.id}>
                      <button type="button" data-point-kind={point.kind} data-point-id={point.id}
                        aria-pressed={selection?.kind === point.kind && selection.id === point.id}
                        onClick={() => selectPoint(point, true)}>
                        <span className={"timeline-point-type " + point.kind}>
                          <TimelinePointGlyph kind={point.kind} />{point.kind === "cue" ? "Cue" : "Marker"}
                        </span>
                        <strong>{point.label}</strong>
                        <span className="timeline-point-time">{pointTimeLabel(point.at, rate, mode)}</span>
                      </button>
                    </li>
                  ))}
                </ol>
                {selection?.kind === "cue" && <Button size="compact" className="button compact" onClick={() => inspectSelection(true)}>
                  Inspect selected cue
                </Button>}
              </>}
            </section>
          </div>}
          {(desktopMode || selectedMarker || selectedEditTarget) && (
            <div className="timeline-edit-disclosure" data-narrow={narrowEditToolbar || undefined}
              onBlur={event => {
                if (!event.currentTarget.contains(event.relatedTarget)) setEditToolsOpen(false);
              }} onKeyDown={event => {
                if (event.defaultPrevented || event.key !== "Escape" || !editToolsOpen || !narrowEditToolbar
                  || (event.target instanceof Element && event.target.closest("dialog[open]"))) return;
                event.preventDefault();
                event.stopPropagation();
                setEditToolsOpen(false);
                editToolsToggle.current?.focus();
              }}>
              {narrowEditToolbar && <Button size="compact" ref={editToolsToggle} className="button compact timeline-edit-toggle"
                aria-label="Timeline editing actions" data-studio-tooltip="Timeline editing actions" aria-controls={editToolsId}
                aria-expanded={editToolsOpen} onClick={() => {
                  setViewOptionsOpen(false); setPointsOpen(false); setEditToolsOpen(current => !current);
                }}><Scissors size={16} aria-hidden="true" /></Button>}
              <div id={editToolsId} className="timeline-edit-tools" role="group" aria-label="Edit selection"
                hidden={narrowEditToolbar && !editToolsOpen}>
                {selectedEditTarget && (() => {
                  // One square icon, so a selection never widens the toolbar into a second row.
                  const label = selectedEditTarget.kind === "object" ? "Edit animation" : selectedEditTarget.kind === "camera" ? "Edit camera" : selectedEditTarget.kind === "review" ? "Open review" : selectedEditTarget.kind === "beat" ? "Edit scene beats" : "Open audio editor";
                  return <Button size="compact" className="button compact timeline-icon-tool timeline-open-editor" aria-label={label}
                    data-studio-tooltip={label} onClick={() => inspectSelection()}>
                    <SquarePen size={15} aria-hidden="true" />
                  </Button>;
                })()}
                <TimelineMarkerEditor marker={selectedMarker} project={project} rate={rate} mode={mode}
                  commit={commitMarker} refresh={refreshMarkerProject} />
                {desktopMode && <TimelineSceneTiming project={project} sceneId={selectedSceneId} playhead={playhead} rate={rate} mode={mode}
                  commit={commitSceneTiming} refresh={refreshMarkerProject} onSaved={setSavedTiming} />}
              </div>
            </div>
          )}
          {(clipNotice || returnNotice || viewWarning || extras.issues.length > 0) &&
            <span className="timeline-view-warning" role="status">{clipNotice || returnNotice || viewWarning || extras.issues.join(", ")}</span>}
        </div>
        <div className="timeline-transport">
          {!playbackInProgram && <EditorPlaybackControls playing={playing} stepFrame={stepFrame} togglePlayback={togglePlayback} />}
          <Button size="compact"
            className="button compact timeline-add-marker" hidden={folded} data-shortcut="add-marker"
            aria-label="Marker" data-studio-tooltip="Add marker" onClick={() => addMarker()}
          >
            <Plus size={12} /> <span className="timeline-tool-label">Marker</span>
          </Button>
          <TimelineSeekField key={rate.num + "/" + rate.den + "/" + mode}
            playhead={playhead} exactPlayhead={exactPlayhead} duration={duration} endTime={end.at} rate={rate} mode={mode}
            outside={folded ? null : outsidePlayhead} onSeek={seekToAddress} onLocate={revealPlayhead}
            onOpenOutputFormat={onOpenOutputFormat ? () => onOpenOutputFormat(currentPosition()) : undefined} />
          <span className="timeline-corner-controls">
          {foldable && <Button size="compact" className="button compact timeline-fold-toggle"
            aria-controls={timelineBodyId} aria-expanded={!folded} onClick={toggleTracks}
            aria-label={foldLabel} data-studio-tooltip={foldLabel}>
            <PanelDisclosureIcon edge="bottom" open={!folded} />
            {folded && <span>{foldLabel}</span>}
          </Button>}
          </span>
        </div>
      </div>
      <div id={timelineBodyId} className="timeline-body" ref={body} hidden={folded}>
        {/* Zoomed in: a slim scroll strip under the tracks, never in the toolbar row. */}
        {view.zoom > 1 && <div className="timeline-pan-strip" role="group" aria-label="Pan and locate">
          <IconButton icon={ArrowLeft} size="sm" label="Pan timeline earlier" disabled={fittedWindow.start <= 0} onClick={() => pan(-fittedWindow.span / 2)} />
          <input type="range" aria-label="Timeline pan" min={0} max={Math.max(0,duration - fittedWindow.span)} step="any"
            aria-valuetext={formatTime(fittedWindow.start,rate,mode) + " to " + formatTime(fittedWindow.end,rate,mode)}
            value={fittedWindow.start} onChange={event => {
              const start = Number(event.target.value);
              stopFit();
              setView(current => ({ ...current, start }));
            }}/>
          <IconButton icon={ArrowRight} size="sm" label="Pan timeline later" disabled={fittedWindow.end >= duration} onClick={() => pan(fittedWindow.span / 2)} />
          <span className="timeline-window-label num">{formatTime(fittedWindow.start,rate,mode)} to {formatTime(fittedWindow.end,rate,mode)}</span>
          <IconButton icon={LocateFixed} size="sm" label="Show playhead" onClick={revealPlayhead} />
        </div>}
        <div className="track-labels" style={rows} aria-hidden="true">
          <div className="ruler-label" />
          <div data-lane="scene"><Film size={14} aria-hidden="true" /><span>Scenes</span>
            {project.scenes.length > 0 && <span className="track-label-count num">{project.scenes.length}</span>}</div>
          {Array.from(visibleTracks, ([kind, track]) => <div key={kind} data-lane={kind} data-empty={!track.populated || undefined}
            data-lane-group-start={laneGroupStart.has(kind) || undefined}>
            {(() => { const LaneIcon = laneIcons[kind as keyof typeof laneIcons]; return <LaneIcon size={14} aria-hidden="true" />; })()}
            <span>{track.label}</span>
            {track.count > 0 && <span className="track-label-count num">{track.count}</span>}
          </div>)}
        </div>
        <div
          ref={area}
          className="track-area"
          style={rows}
          role="group"
          tabIndex={0}
          aria-label="Timeline navigation surface"
          data-view-start={windowRange.start}
          data-view-end={windowRange.end}
          data-studio-tooltip="Drag to scrub. Press ? for shortcuts"
          data-suppress-studio-tooltip={scrubbing || undefined}
          onBlur={event => {
            if (event.target === event.currentTarget) cancelDrag();
          }}
          onKeyDown={event => {
            if (event.target !== event.currentTarget) return;
            const seeking = gesture.current?.kind === "seek";
            if (seeking && event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              cancelDrag();
              return;
            }
            const actions: Record<string,() => void> = {
              ArrowLeft: () => stepFrame(-1), ArrowRight: () => stepFrame(1),
              PageUp: () => pan(-windowRange.span/2), PageDown: () => pan(windowRange.span/2),
              Home: () => seekToAddress({ num: "0", den: "1" }), End: seekToLastFrame,
              "+": () => zoom(view.zoom*2), "=": () => zoom(view.zoom*2),
              "-": () => zoom(view.zoom/2), " ": togglePlayback,
            };
            const action = actions[event.key];
            if (action) {
              event.preventDefault();
              event.stopPropagation();
              if (!seeking) action();
            }
          }}
          onPointerDown={event => {
            if (!event.isPrimary || gesture.current || (event.button !== 0 && event.button !== 1)) return;
            freezeFitForGesture();
            const directTouch = event.pointerType === "touch" || event.pointerType === "pen";
            if (!directTouch) event.preventDefault();
            const bounds = event.currentTarget.getBoundingClientRect();
            const range = { pointerId: event.pointerId, start: windowRange.start, span: windowRange.span, width: Math.max(1, bounds.width) };
            const drag: TimelineDrag = event.button === 1 ? { ...range, kind: "pan", x: event.clientX }
              : { ...range, kind: "seek", left: bounds.left, origin: playhead, exact: exactPlayhead,
                  pendingTouch: directTouch ? { x: event.clientX, y: event.clientY } : undefined };
            gesture.current = drag;
            event.currentTarget.setPointerCapture(event.pointerId);
            if (drag.kind === "seek" && !drag.pendingTouch) {
              event.currentTarget.focus({ preventScroll: true });
              setScrubbing(true);
              scrub(drag, event.clientX, false);
            }
          }}
          onPointerMove={event => {
            const drag = gesture.current;
            if (!drag || event.pointerId !== drag.pointerId) return;
            if (drag.kind === "pan") {
              const nextStart = drag.start - (event.clientX - drag.x) / drag.width * drag.span;
              setView(current => ({ ...current, start: timelineWindow(duration, { ...current, start: nextStart }).start }));
            } else {
              if (drag.pendingTouch) {
                const horizontal = Math.abs(event.clientX - drag.pendingTouch.x);
                const vertical = Math.abs(event.clientY - drag.pendingTouch.y);
                if (horizontal < touchSeekThreshold || horizontal <= vertical) return;
                drag.pendingTouch = undefined;
                event.currentTarget.focus({ preventScroll: true });
                setScrubbing(true);
              }
              scrub(drag, event.clientX, false);
            }
          }}
          onPointerUp={event => {
            const drag = gesture.current;
            if (!drag || event.pointerId !== drag.pointerId) return;
            gesture.current = null;
            if (drag.kind === "seek") {
              const start = drag.pendingTouch;
              const tap = start && Math.hypot(event.clientX - start.x, event.clientY - start.y) < touchSeekThreshold;
              if (!start || tap) scrub(drag, event.clientX, true);
              setScrubbing(false);
            }
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onPointerCancel={event => cancelDrag(event.pointerId)}
          onLostPointerCapture={event => cancelDrag(event.pointerId)}
        >
          <div className="ruler">
            {ticks.map(tick => {
              const anchor = position(tick);
              const label = windowRange.span < 10 ? formatTime(tick, rate, mode) : rulerTime(tick);
              const left = "clamp(2px, calc(" + anchor + " - " + (label.length / 2) + "ch), calc(100% - " + label.length + "ch - 2px))";
              return <Fragment key={tick}>
                <i className="timeline-ruler-tick" aria-hidden="true" style={{ left: "min(" + anchor + ", calc(100% - 1px))" }} />
                <span style={{ left }}>{label}</span>
              </Fragment>;
            })}
            {points.filter(point => point.kind === "marker").map(point => seconds(point.at))
              .filter(at => at >= windowRange.start && at <= windowRange.end)
              .map((at, index) => <i key={"marker-" + index + ":" + at} className="timeline-ruler-marker" style={{ left: position(at) }} aria-hidden="true" />)}
            {minorTicks.map(tick => <i key={"minor-" + tick} className="timeline-ruler-tick minor" aria-hidden="true" style={{ left: position(tick) }} />)}
            {playheadPosition && <i className="timeline-playhead-flag" data-scrubbing={scrubbing || undefined} style={{ left: playheadPosition }} aria-hidden="true">
              {scrubbing && <span className="num">{formatTime(playhead, rate, mode)}</span>}
            </i>}
          </div>
          {selectedSceneColumn && <div className="timeline-scene-column" aria-hidden="true"
            style={{ left: position(selectedSceneColumn.start), width: ((selectedSceneColumn.end - selectedSceneColumn.start) / windowRange.span) * 100 + "%" }} />}
          <div className="timeline-scene-guides" aria-hidden="true">
            {project.scenes.map(scene => seconds(scene.start)).filter(start => start > windowRange.start && start < windowRange.end)
              .map(start => <i key={start} style={{ left: position(start) }} />)}
          </div>
          <div className="timeline-marker-guides" aria-hidden="true">
            {points.filter(point => point.kind === "marker").map(point => seconds(point.at))
              .filter(at => at >= windowRange.start && at <= windowRange.end)
              .map((at, index) => <i key={index + ":" + at} style={{ left: position(at) }} />)}
          </div>
          <div className="timeline-tick-guides" aria-hidden="true">
            {ticks.filter(tick => tick > windowRange.start && tick < windowRange.end).map(tick => (
              <i key={tick} style={{ left: position(tick) }} />
            ))}
          </div>
          <div className="track scene-track" data-lane="scene">
            {project.scenes.map((scene, index) => {
              const start = Math.max(seconds(scene.start), windowRange.start);
              const end = Math.min(seconds(scene.start) + seconds(scene.duration), windowRange.end);
              if (end <= start) return null;
              const clipPixels = ((end - start) / windowRange.span) * pixels;
              const thumbnail = clipPixels >= 64 && canPreviewProjectScene(scene);
              return (
                <button
                  key={scene.id}
                  type="button"
                  data-room={clipPixels < (thumbnail ? 200 : 120) ? "tight" : undefined}
                  className={"timeline-clip clip-" + (index % 4) + (selectedSceneId === scene.id ? " selected" : "")}
                  aria-label={scene.name + " " + rendererLabels[scene.renderer]}
                  aria-pressed={selectedSceneId === scene.id}
                  data-scene-id={scene.id}
                  draggable={assistantReferences}
                  onDragStart={assistantReferences ? event => writeAssistantReferenceDrag(event.dataTransfer, project, { sceneId: scene.id, nodeId: null }) : undefined}
                  data-studio-tooltip={scene.name + " (" + rendererLabels[scene.renderer] + ")"}
                  style={{
                    left: position(start),
                    width: ((end - start) / windowRange.span) * 100 + "%",
                  }}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => {
                    setSelection(null);
                    selectScene(scene.id);
                  }}
                >
                  {thumbnail && <ProjectSceneThumbnail scene={scene} visible background={thumbnailBackground} ink={thumbnailInk}
                    cameraReframes={project.production_design?.camera_reframes} />}
                  <span className="timeline-scene-copy">
                    <span className="timeline-scene-name">{scene.name}</span>
                    <span className="timeline-scene-meta" aria-hidden="true">
                      <span className="num">{rulerTime(seconds(scene.duration))}</span>
                      <span>{rendererLabels[scene.renderer]}</span>
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          {visibleTracks.has("object") && <RangeLane kind="object" entries={extras.object} selection={selection} position={position} span={windowRange.span}
            motion={objectMovement} select={selectRange}/>}
          {visibleTracks.has("camera") && <RangeLane kind="camera" entries={extras.camera} selection={selection} position={position} span={windowRange.span}
            select={entry => selectAt(seconds(entry.start),entry.selection,entry.sceneId,entry.start)}/>}
          {visibleTracks.has("beat") && <div className="track beat-track" data-lane="beat">
            {beatEntries.length === 0 ? (
              <span className="timeline-empty-lane">No scene beats authored</span>
            ) : (
              beatEntries.map(({ scene, beat, start, end }) => {
                const selected = selection?.kind === "beat" && selection.id === beat.id;
                const identity = { kind: "beat", id: beat.id } as const;
                const preview = clipPreview?.identity.kind === "beat" && clipPreview.identity.id === beat.id ? clipPreview : null;
                const resized = beatResize?.beatId === beat.id ? beatResize : null;
                const shownStart = resized ? seconds(scene.start) + seconds(resized.start) : preview?.absoluteStart ?? start;
                const shownEnd = resized ? seconds(scene.start) + seconds(resized.end) : (preview?.absoluteStart ?? start) + (end - start);
                const handle = (edge: "start" | "end") => commitEdit && <span className="timeline-beat-handle" data-edge={edge} aria-hidden="true"
                  onPointerDown={event => beginBeatResize(event, scene, beat, edge)} onPointerMove={updateBeatResize}
                  onPointerUp={finishBeatResize} onPointerCancel={cancelBeatResize} onLostPointerCapture={cancelBeatResize} />;
                return (
                  <button
                    key={beat.id}
                    type="button"
                    className={"timeline-beat" + (selected ? " selected" : "")}
                    data-timeline-kind="beat" data-source-id={beat.id}
                    data-beat-dragging={preview ? (preview.valid ? "valid" : "blocked") : resized ? "valid" : undefined}
                    style={{
                      left: position(shownStart),
                      width: (Math.max(0, shownEnd - shownStart) / windowRange.span) * 100 + "%",
                    }}
                    aria-label={"Beat: " + beat.label}
                    aria-pressed={selected}
                    aria-haspopup="menu"
                    aria-expanded={clipMenu?.identity.kind === "beat" && clipMenu.identity.id === beat.id}
                    onPointerDown={event => beginBeatDrag(event, scene, beat)}
                    onPointerMove={updateClipDrag}
                    onPointerUp={finishClipDrag}
                    onPointerCancel={cancelClipDrag}
                    onLostPointerCapture={cancelClipDrag}
                    onContextMenu={event => clipMenuAtPointer(event, identity)}
                    onKeyDown={event => clipMenuAtKeyboard(event, identity)}
                    onClick={event => {
                      if (event.detail && ignoredClipClick.current?.kind === "beat" && ignoredClipClick.current.id === beat.id) {
                        ignoredClipClick.current = null;
                        return;
                      }
                      selectAt(start, { kind: "beat", id: beat.id }, scene.id, addTimelineTime(scene.start, beat.start));
                    }}
                  >
                    {handle("start")}<span>{beat.label}</span>{handle("end")}
                  </button>
                );
              })
            )}
          </div>}
          {visibleTracks.has("voice") && <div className="track voice-track" data-lane="voice" data-lane-group-start>
            {measuredVoice.map((track) => (
              <div
                className="audio-presence measured"
                key={track.id}
                aria-label={"Measured voice track " + track.label}
                style={{ left: position(0), right:"auto", width: (seconds(track.measured_duration) / windowRange.span) * 100 + "%" }}
              >
                <span>{track.label}</span>
                <small>{track.sample_rate_hz / 1000} kHz, {track.channels} ch (measured)</small>
              </div>
            ))}
            {measuredVoice.length === 0 && project.audio.voice_tracks.length > 0 && (
              <div className="audio-pending" aria-label="No active voice take">
                <span>No active voice take</span>
                <small>choose a measured take in Audio</small>
              </div>
            )}
            {project.audio.voice_tracks.length === 0 && pendingAudio.length > 0 && (
              <div className="audio-pending" aria-label="Audio source awaiting measurement">
                <span>{pendingAudio[0].name}</span>
                <small>{timelineCopyEn.durationUnmeasured}</small>
              </div>
            )}
            {project.audio.voice_tracks.length === 0 && pendingAudio.length === 0 && (
              <div className="audio-pending empty" aria-label="No measured voice track">
                <span>No measured voice</span>
                <small>timeline duration is not inferred from text</small>
              </div>
            )}
          </div>}
          {visibleTracks.has("music") && <RangeLane kind="music" entries={extras.music} selection={selection} position={position} span={windowRange.span}
            select={entry => selectAt(seconds(entry.start),entry.selection,entry.sceneId,entry.start)}/>}
          {visibleTracks.has("sfx") && <RangeLane kind="sfx" entries={extras.sfx} selection={selection} position={position} span={windowRange.span}
            motion={soundMovement} select={selectRange}/>}
          {visibleTracks.has("transcript") && <div className="track transcript-track" data-lane="transcript">
            {project.audio.transcript.length === 0 ? (
              <span className="timeline-empty-lane">No measured or manually aligned transcript</span>
            ) : (
              project.audio.transcript.map((segment) => {
                const start = seconds(segment.start);
                const end = seconds(segment.end);
                const identity = { kind: "transcript", id: segment.id } as const;
                const selected = selection?.kind === "transcript" && selection.id === segment.id;
                const moving = clipPreview?.identity.kind === "transcript" && clipPreview.identity.id === segment.id ? clipPreview : null;
                return (
                  <button
                    key={segment.id}
                    type="button"
                    className={"timeline-transcript" + (selected ? " selected" : "")}
                    data-clip-dragging={moving ? "valid" : undefined}
                    style={{
                      left: position(moving?.absoluteStart ?? start),
                      width: (Math.max(0, end - start) / windowRange.span) * 100 + "%",
                    }}
                    aria-label={"Transcript: " + segment.text}
                    data-timeline-kind="transcript" data-source-id={segment.id}
                    aria-pressed={selected}
                    aria-haspopup={captionTimingLocked ? undefined : "menu"}
                    aria-expanded={captionTimingLocked ? undefined : clipMenu?.identity.kind === "transcript" && clipMenu.identity.id === segment.id}
                    onPointerDown={event => beginCaptionDrag(event, segment)}
                    onPointerMove={updateClipDrag}
                    onPointerUp={finishClipDrag}
                    onPointerCancel={cancelClipDrag}
                    onLostPointerCapture={cancelClipDrag}
                    onContextMenu={captionTimingLocked ? undefined : event => clipMenuAtPointer(event, identity)}
                    onKeyDown={captionTimingLocked ? undefined : event => clipMenuAtKeyboard(event, identity)}
                    onClick={event => {
                      if (event.detail && ignoredClipClick.current?.kind === "transcript" && ignoredClipClick.current.id === segment.id) {
                        ignoredClipClick.current = null;
                        return;
                      }
                      selectAt(start, identity, undefined, segment.start);
                    }}
                  >
                    {segment.text}
                  </button>
                );
              })
            )}
          </div>}
          {visibleTracks.has("cues") && <TimelinePointLane points={points} selection={selection} start={windowRange.start} end={windowRange.end}
            span={windowRange.span} width={pixels} onSelect={point => selectPoint(point)} onBrowse={point => {
              setViewOptionsOpen(false);
              setPointsOpen(true);
              setPointListFocus({ kind: point.kind, id: point.id });
            }} />}
          {visibleTracks.has("review") && <RangeLane kind="review" entries={extras.review} selection={selection} position={position} span={windowRange.span}
            select={entry => selectAt(seconds(entry.start),entry.selection,entry.sceneId,entry.start)}/>}
          {playheadPosition && <div className="splice-line" style={{ left: playheadPosition }} aria-hidden="true" />}
        </div>
      </div>
      {!hidden && !folded && clipMenu && createPortal(
        <div className="timeline-beat-menu" role="menu" aria-label={clipMenu.identity.kind === "beat" ? "Beat timing" : clipMenu.identity.kind === "sfx" ? "Sound timing" : clipMenu.identity.kind === "object" ? "Animation timing" : "Caption timing"} ref={clipMenuRef}
          onKeyDown={event => {
            if (event.key === "Escape" || event.key === "Tab") {
              if (event.key === "Escape") event.preventDefault();
              event.stopPropagation();
              closeClipMenu(true);
              return;
            }
            const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
            const current = items.findIndex(item => item === document.activeElement);
            const index = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
              : event.key === "ArrowDown" ? (current + 1) % items.length
              : event.key === "ArrowUp" ? (current + items.length - 1) % items.length : -1;
            if (index < 0) return;
            event.preventDefault();
            items[index]?.focus();
          }}>
          {clipMenu.identity.kind === "beat" && commitEdit ? (() => {
            const beatId = clipMenu.identity.id;
            const entry = beatEntries.find(item => item.beat.id === beatId);
            const at = seconds(playheadTime());
            const canSplit = !!entry && at > entry.start && at < entry.end;
            const hint = (id: string) => <kbd className="timeline-menu-key">{shortcutHint(id)}</kbd>;
            return <>
              <MenuRow role="menuitem" icon={Scissors} label="Split at playhead" trailing={hint("split-at-playhead")} disabled={!canSplit}
                onClick={() => { closeClipMenu(); splitAtPlayhead(beatId); }} />
              <MenuRow role="menuitem" icon={Copy} label="Copy" trailing={hint("timeline-copy")}
                onClick={() => { closeClipMenu(); copySelectedBeat(beatId); }} />
              <MenuRow role="menuitem" icon={ClipboardPaste} label="Paste at playhead" trailing={hint("timeline-paste")} disabled={!timelineClipboard()}
                onClick={() => { closeClipMenu(); pasteAtPlayhead(); }} />
              <MenuRow role="menuitem" icon={Trash2} label="Delete beat" trailing={hint("timeline-delete")}
                onClick={() => { closeClipMenu(); deleteSelectedBeat(beatId); }} />
              <hr />
              <MenuRow role="menuitem" icon={SquarePen} label="Edit timing in Storyboard"
                onClick={() => { closeClipMenu(); onEditSelection({ ...currentPosition(false), selection: { kind: "beat", id: beatId } }); }} />
            </>;
          })() : <>
          <MenuRow role="menuitem" onClick={() => {
            closeClipMenu(); requestClipTiming(clipMenu.identity, "move");
          }} label={clipMenu.identity.kind === "beat" ? "Move beat" : clipMenu.identity.kind === "sfx" ? "Move sound" : clipMenu.identity.kind === "object" ? "Move animation" : "Move caption"} />
          {clipMenu.identity.kind !== "sfx" && <MenuRow role="menuitem" onClick={() => {
            closeClipMenu(); requestClipTiming(clipMenu.identity, clipMenu.identity.kind === "object" ? "fit" : "trim");
          }} label={clipMenu.identity.kind === "beat" ? "Trim beat" : clipMenu.identity.kind === "object" ? "Fit animation" : "Trim caption"} />}
          </>}
        </div>, document.body)}
    </section>
  );
}
