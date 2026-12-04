import CraftSourceBar, { type CraftSourceContext } from "./CraftSourceBar";
import type { ScopedMutationChange } from "./types";
import { motionPropertyLock as propertyLock, previewTransform } from "./canvasMotion";
import { writeAssistantReferenceDrag } from "./assistantExchange";
import { rectangularAncestorClip } from "./canvasClip";
import { alignmentScale } from "./canvasAlignment";
import { MAX_ARRANGEMENT_FRAMES } from "./canvasArrangement";
import { resolveCanvasRelations } from "./canvasFollow";
import { contextLabelNode } from "./contextLabel";
import CompositionStudy from "./CompositionStudy";
import { useSceneCaptureSourceImages } from "./useCaptureSourceImages";
import CreativePatchWorkbench from "./CreativePatchWorkbench";
import { timelineSelectionScope, type TimelineEditorRequest, type TimelineObjectTimingTarget } from "./timelineSelection";
import { addTimelineTime, subtractTimelineTime, type TimelineClockPosition } from "./timelineNavigation";
import { compareBeatTimelineTime } from "./sceneBeatTimeline";
import { findPartialOpacityKey, formatSceneKeyTime, type FilmOpacityRepair } from "./deliveryNavigation";
import { canvasBackground, inheritedTextInk } from "./canvasInheritedInk";
import "./canvas-source-study.css";
import { sampledSceneCamera } from "./cameraReframe";
import { isStaticNativeGroup, nativeGroupOrderIssue, nativeGroupTreeRows, staticNativeGroupAncestors, staticNativeGroupParent } from "./nativeGroupHierarchy";
import NativePoseMotion from "./NativePoseMotion";
import { sameProjectRevision, type ProjectRevision } from "./projectMutation";
import { ArrowLeft, Camera, Check, Circle, CircleDashed, Clock3, Diamond, Folder, LockKeyhole, Palette, Scan, Square, Tags, Type, Unlock } from "./studioIcons";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import CanvasStructureEditor from "./CanvasStructureEditor";
import TypographySafetyReview from "./TypographySafetyReview";
import {
  cameraLayerTransform, cameraPointerDelta,
  PROJECT_CANVAS_HEIGHT as PROJECT_HEIGHT,
  PROJECT_CANVAS_WIDTH as PROJECT_WIDTH,
} from "./canvasCamera";
import type {
  CanvasKeyframe,
  CanvasNode,
  CanvasTransform,
  Change,
  MotionInterpolation,
  MotionProperty,
  NodeProperty,
  Project,
  RationalTime,
  ReparentCoordinatePolicy,
  Scene,
} from "./types";
import { rationalSeconds, seconds } from "./types";
import { formatEditorTimecode, formatFrameTimecode, nearestSceneFrame, type TimecodeMode } from "./timecode";
import VisualLanguageEditor from "./VisualLanguageEditor";
import {
  CANVAS_DRAFT_PREFIX, CANVAS_FIELD_LABELS, CANVAS_TRANSFORM_FIELDS, canvasContextConflicts, canvasDraftConflicts, canvasDraftHasWork,
  canvasDraftScope, canvasFieldHasInput, canvasFieldIssue, canvasGroupIssue, canvasNumber,
  canvasSubmissionMatches, createCanvasDraft, decodeCanvasRecovery, discardCanvasRecovery, editCanvasField,
  prepareCanvasSubmission, prepareCanvasRelationSubmission, prepareCanvasRemovalSubmission, canvasRelationIssue,
  canvasRemovalObservation, canvasRecoveryKey, readCanvasRemovalRecoveries,
  readCanvasRecoveries, reconcileCanvasDraft, releaseCanvasSubmission, resolveCanvasField, reviewCanvasContext, writeCanvasRecovery,
  writeCanvasSessionPointer,
  acknowledgeCanvasReparent, canvasHierarchyReviewIssue, editCanvasReparentPolicy, reviewCanvasHierarchySubmission,
} from "./canvasWorkspaceDraft";
import type { CanvasDraftField, CanvasDraftGroup, CanvasRecoveryEntry, CanvasWorkspaceDraft } from "./canvasWorkspaceDraft";

type Commit = (change: Change) => Promise<Project | void>;
type CanvasOpacityPreview = { scope: string; value: number };
type KeyframeSelection = { scope: string; nodeId: string; at: RationalTime };
type FilmOpacitySave = { selection: KeyframeSelection } & (
  { kind: "pending" }
  | { kind: "saved"; revision: number; trigger: HTMLButtonElement }
  | { kind: "error"; message: string }
);

function nodeTransform(node: CanvasNode): CanvasTransform {
  return {
    x: node.x,
    y: node.y,
    width: node.width,
    height: node.height,
    rotation_deg: node.rotation_deg,
    opacity: node.opacity,
  };
}

const canvasPlayheadCopy = {
  label: "Scene playhead",
  controlLabel: "Motion playhead",
  controlHelp: "Scene time linked to the project timeline",
  sceneEndPose: "Scene-end pose",
  backToPlayhead: "Back to playhead",
  seconds: (value: string) => value + " seconds",
  duration: (value: string) => "of " + value + " s",
};

const canvasPreviewCopyEn = { selectedLayer: "Selected layer" };

function canvasProjectTime(scene: Scene, relative: RationalTime): TimelineClockPosition {
  try {
    const at = addTimelineTime(scene.start, relative);
    return { value: seconds(at), at };
  } catch {
    return { value: seconds(scene.start) + seconds(relative), at: null };
  }
}

function matchesCanvasClock(position: TimelineClockPosition, value: number, exact?: RationalTime | null): boolean {
  return position.value === value && position.at?.num === exact?.num && position.at?.den === exact?.den;
}

function canvasSceneSeconds(value: number) {
  return value.toFixed(3).replace(/0$/, "");
}

function numberValue(value: string, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const MOTION_PROPERTIES: MotionProperty[] = ["x", "y", "width", "height", "rotation_deg", "opacity"];


function createNode(scene: Scene, kind: "text" | "shape" | "rectangle" | "circle" | "group" | "clip_group"): CanvasNode {
  const count = scene.nodes.filter((node) => node.kind === kind).length + 1;
  const zIndex = scene.nodes.reduce((highest, node) => Math.max(highest, node.z_index), 0) + 1;
  const filledPrimitive = kind === "rectangle" || kind === "circle";
  const dimensions = kind === "text"
    ? { width: 520, height: 120 }
    : kind === "group" || kind === "clip_group"
      ? { width: 640, height: 360 }
      : kind === "rectangle" ? { width: 360, height: 216 }
        : kind === "circle" ? { width: 216, height: 216 } : { width: 360, height: 220 };
  return {
    id: crypto.randomUUID(),
    name: kind === "clip_group" ? "Clip group " + count : kind[0].toUpperCase() + kind.slice(1) + " " + count,
    kind,
    parent_id: null,
    x: kind === "clip_group" ? (PROJECT_WIDTH - dimensions.width) / 2 : filledPrimitive ? 240 + (count % 4) * 36 : 240 + (count % 4) * 34,
    y: kind === "clip_group" ? (PROJECT_HEIGHT - dimensions.height) / 2 : filledPrimitive ? 216 + (count % 4) * 36 : 220 + (count % 4) * 34,
    width: dimensions.width,
    height: dimensions.height,
    rotation_deg: 0,
    opacity: 1,
    text: kind === "text" ? "Text" : null,
    coordinate_space: "project_pixels",
    z_index: zIndex,
    style: {
      fill: kind === "text" || kind === "group" || kind === "clip_group" ? null : filledPrimitive ? "#86C8D1" : "#1D242C",
      stroke: kind === "text" || filledPrimitive ? null : "#5A6570",
      stroke_width: kind === "text" || filledPrimitive ? 0 : 1,
      font_family: kind === "text" ? "Instrument Sans Variable" : null,
      font_size: kind === "text" ? 64 : null,
      font_weight: kind === "text" ? 700 : null,
      line_height: kind === "text" ? 1.05 : null,
      blend_mode: "normal",
    },
    relations: [],
    property_locks: [],
    keyframes: [],
  };
}

const CANVAS_SESSION_PREFIX = "motionwright.canvas-session.v1:";
// Recovery styles belong to the scoped object inspector.
const CANVAS_DRAFT_STYLES = `
.canvas-draft-inspector {display:grid;gap:9px;padding:0 10px 12px;font-size:11px;line-height:1.5;}
.canvas-draft-inspector p {margin:0;}
.canvas-draft-inspector .inspector-note {color:var(--muted);}
.canvas-draft-inspector .canvas-field-grid {padding:0;align-items:start;}
.canvas-draft-inspector .canvas-field-grid label {align-content:start;}
.canvas-transform-input {display:block;position:relative;min-width:0;}
.canvas-field-grid .canvas-transform-input input,.canvas-transform-readout {
  font-family:var(--font-ui);font-size:12px;font-variant-numeric:tabular-nums;
}
.canvas-transform-input:has(.canvas-transform-readout) input:not(:focus) {color:transparent;-webkit-text-fill-color:transparent;}
.canvas-transform-readout {
  position:absolute;inset:0;display:flex;align-items:center;padding-inline:10px;overflow:hidden;
  color:var(--text);font-weight:400;letter-spacing:normal;text-transform:none;pointer-events:none;
}
.canvas-transform-input input:disabled + .canvas-transform-readout {color:var(--disabled-ink);}
.canvas-transform-input input:focus + .canvas-transform-readout {visibility:hidden;}
.canvas-draft-inspector .canvas-field-grid .production-error {font-size:10px;line-height:1.45;text-transform:none;letter-spacing:normal;}
.canvas-draft-inspector .canvas-text-editor {padding:0;gap:4px;}
.canvas-draft-inspector .button.full {width:100%;margin:0;}
.canvas-draft-inspector .button[aria-disabled="true"] {opacity:.55;cursor:not-allowed;}
.canvas-draft-inspector .production-notice {padding:10px;gap:7px;}
.canvas-draft-inspector dl {display:grid;gap:6px;margin:8px 0;}
.canvas-draft-inspector dt {font-size:9px;color:var(--muted);}
.canvas-draft-inspector dd {margin:0;color:var(--text);}
.canvas-draft-inspector details {border:1px solid var(--border);border-radius:6px;padding:8px;background:var(--surface-2);}
.canvas-draft-inspector summary {cursor:pointer;font-weight:600;}
.canvas-draft-inspector details>div {border-top:1px solid var(--border-soft);padding-top:7px;margin-top:7px;}
`;
type CanvasDraftSession = { draft: CanvasWorkspaceDraft; writerId: string; lastRaw: string | null; listeners: Set<() => void>; removing?: boolean };
// Synchronous durable writes are primary. The cache also preserves navigation
// during a storage outage, which is reported before a user leaves the editor.
const liveCanvasDrafts = new Map<string, CanvasDraftSession>();
const CANVAS_RECOVERY_CHANGED = "motionwright:canvas-recovery-changed";
const notifyCanvasRecovery = () => window.dispatchEvent(new Event(CANVAS_RECOVERY_CHANGED));
function recoverCanvasDraft(project: Project, sceneId: string, nodeId: string) {
  const scope = canvasDraftScope(project, sceneId, nodeId);
  let copies: ReturnType<typeof readCanvasRecoveries> = { entries: [], unreadable: [], limited: false };
  let backupError: string | null = null, previousWriter: string | null = null;
  try { copies = readCanvasRecoveries(window.localStorage, scope); }
  catch (reason) { backupError = reason instanceof Error ? reason.message : "Local Canvas recovery is unavailable."; }
  try { previousWriter = window.sessionStorage.getItem(CANVAS_SESSION_PREFIX + scope); } catch { /* Local copies remain available. */ }
  const cached = liveCanvasDrafts.get(scope);
  // Other windows' input is available through explicit Restore. An absent or
  // damaged own pointer never authorizes adopting somebody else's draft.
  const recovered = copies.entries.find(entry => entry.value.writerId === previousWriter);
  const draft = reconcileCanvasDraft(cached?.draft ?? recovered?.value.draft ?? createCanvasDraft(project, sceneId, nodeId), project);
  const session = cached ?? { draft, writerId: crypto.randomUUID(), lastRaw: null, listeners: new Set<() => void>() };
  session.draft = draft;
  return { session, copies, backupError,
    notice: draft.awaiting?.group === "removal" ? "Recovered an unconfirmed removal. No request was sent again."
      : draft.awaiting?.group === "hierarchy" ? "Recovered a retained hierarchy copy. No request was replayed."
      : canvasDraftHasWork(draft) ? "Recovered your local Canvas input. Commit to apply it." : null };
}

type CanvasRemovalNotice = { key: string; raw: string; draft: CanvasWorkspaceDraft; writerId: string; durable: boolean; pending: boolean };
function CanvasRemovalRecovery({ project, sceneId }: { project: Project; sceneId: string }) {
  const [notices, setNotices] = useState<CanvasRemovalNotice[]>([]);
  const [limited, setLimited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  function refresh() {
    const found = new Map<string, CanvasRemovalNotice>();
    try {
      const recovered = readCanvasRemovalRecoveries(window.localStorage, project, sceneId);
      setLimited(recovered.limited);
      for (const entry of recovered.entries) {
        found.set(entry.key, { key: entry.key, raw: entry.raw, draft: entry.value.draft!,
          writerId: entry.value.writerId, durable: true, pending: false });
      }
      setError(null);
    } catch (reason) {
      setError("Local removal records could not be read. " + (reason instanceof Error ? reason.message : String(reason)));
    }
    for (const writer of liveCanvasDrafts.values()) {
      const draft = writer.draft;
      if (draft.awaiting?.group !== "removal" || draft.scope !== canvasDraftScope(project, sceneId, draft.nodeId)) continue;
      const key = canvasRecoveryKey(draft.scope, writer.writerId), stored = found.get(key);
      // A later raw edit may exist only in memory after a storage failure. It
      // remains downloadable and is never replaced by an older durable copy.
      const same = stored && JSON.stringify(stored.draft) === JSON.stringify(draft);
      found.set(key, { key, raw: same ? stored.raw : JSON.stringify({
        schema: "motionwright.canvas-recovery/1", scope: draft.scope, writerId: writer.writerId,
        updatedAt: Date.now(), draft,
      }), draft, writerId: writer.writerId, durable: Boolean(same), pending: Boolean(writer.removing) });
    }
    setNotices([...found.values()]);
  }
  useEffect(() => {
    refresh();
    const changed = () => refresh();
    const storage = (event: StorageEvent) => { if (event.key?.startsWith(CANVAS_DRAFT_PREFIX)) refresh(); };
    window.addEventListener(CANVAS_RECOVERY_CHANGED, changed);
    window.addEventListener("storage", storage);
    return () => { window.removeEventListener(CANVAS_RECOVERY_CHANGED, changed); window.removeEventListener("storage", storage); };
  }, [project, sceneId]);
  function download(copy: CanvasRemovalNotice) {
    const url = URL.createObjectURL(new Blob([copy.raw], { type: "application/json;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = "canvas-removal-" + copy.draft.nodeId + ".json"; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  function discard(copy: CanvasRemovalNotice) {
    const writer = liveCanvasDrafts.get(copy.draft.scope);
    if (!copy.durable || copy.pending || writer?.removing || canvasRemovalObservation(copy.draft, project) !== "absent") return;
    if (writer?.writerId === copy.writerId && JSON.stringify(writer.draft) !== JSON.stringify(copy.draft)) {
      refresh(); setError("Newer local input was kept. Review the refreshed copy before discarding it."); return;
    }
    try {
      // Explicit local housekeeping only: this cannot cancel, reverse or replay
      // the service operation. Compare the exact displayed recovery bytes.
      discardCanvasRecovery(window.localStorage, copy.key, copy.raw);
      if (writer?.writerId === copy.writerId && writer.lastRaw === copy.raw) liveCanvasDrafts.delete(copy.draft.scope);
      notifyCanvasRecovery(); refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  }
  if (notices.length === 0 && !error && !limited) return null;
  return <section className="production-notice" role="region" aria-label="Canvas removal recovery">
    <strong>Retained Canvas removal</strong>
    <p>The saved state may not identify the outcome of this request. Nothing is sent again automatically.</p>
    {error && <p role="status">{error}</p>}
    {limited && <p role="status">Only the first 128 local recovery copies were inspected. Additional copies were kept unchanged.</p>}
    {notices.map(copy => {
      const observation = canvasRemovalObservation(copy.draft, project);
      return <div key={copy.key}>
        <p>Object {copy.draft.nodeId} from revision r{copy.draft.awaiting!.revision}</p>
        <p role="status">{copy.pending ? "Removal pending; this request is still awaiting a response."
          : observation === "absent" ? "The object is absent in the saved project at r" + project.revision + ". This observation does not identify which request removed it."
          : observation === "present" ? "The object is present in the saved project. The removal request outcome is unconfirmed."
          : "No later saved state for this exact object scope has been observed. The removal remains unconfirmed."}</p>
        {!copy.durable && <p role="status">The latest retained input is available in this session but its durable copy is not verified. Download it before reloading.</p>}
        <button className="button compact" type="button" onClick={() => download(copy)}>Download removal recovery</button>
        {observation === "absent" && <div>
          <p>Discarding removes only this local copy, including any later unsaved input. It does not cancel or undo a service operation.</p>
          <button className="button compact" type="button" disabled={!copy.durable || copy.pending}
            onClick={() => discard(copy)}>Discard local removal copy</button>
        </div>}
      </div>;
    })}
  </section>;
}

function CanvasDraftInspector({ project, scene, node, commit, dragPreview, onOpacityPreview, onOpenConceptLink }: {
  project: Project; scene: Scene; node: CanvasNode; commit: Commit; dragPreview?: CanvasTransform;
  onOpacityPreview: (preview: CanvasOpacityPreview | null) => void;
  onOpenConceptLink?: () => void;
}) {
  const [initial] = useState(() => recoverCanvasDraft(project, scene.id, node.id));
  const session = useRef(initial.session);
  const [draft, setDraft] = useState(initial.session.draft);
  const [focusedTransformField, setFocusedTransformField] = useState<keyof CanvasTransform>();
  const projectRef = useRef(project); projectRef.current = project;
  const [copies, setCopies] = useState(initial.copies);
  const [backupError, setBackupError] = useState(initial.backupError);
  const [notice, setNotice] = useState<string | null>(initial.notice);
  const [error, setError] = useState<string | null>(null);
  const [localPending, setPending] = useState(false);
  const [removalPending, setRemovalPending] = useState(Boolean(initial.session.removing));
  const pending = localPending || removalPending;
  const inFlight = useRef(false), mounted = useRef(true);
  const scope = draft.scope;
  const conflicts = canvasDraftConflicts(draft, project);
  const contextConflicts = canvasContextConflicts(draft, project);
  const scenePositionLocked = project.locks.some(lock => lock.resource === "scene:" + scene.id && lock.kind === "position");
  const sceneContentLocked = project.locks.some(lock => lock.resource === "scene:" + scene.id && lock.kind === "content");
  const fieldId = (field: CanvasDraftField) => "canvas-draft-" + node.id + "-" + field;
  const positionLockId = fieldId("x") + "-scene-lock";

  function refreshCopies() {
    try { if (mounted.current) setCopies(readCanvasRecoveries(window.localStorage, scope)); }
    catch (reason) { if (mounted.current) setBackupError(reason instanceof Error ? reason.message : "Local Canvas recovery is unavailable."); }
  }
  function backup(next: CanvasWorkspaceDraft): boolean {
    try {
      const writer = session.current;
      if (canvasDraftHasWork(next) && writer.lastRaw !== null && decodeCanvasRecovery(writer.lastRaw, scope, writer.writerId).draft === null) {
        writer.writerId = crypto.randomUUID(); writer.lastRaw = null;
      }
      writer.lastRaw = writeCanvasRecovery(window.localStorage, { schema: "motionwright.canvas-recovery/1", scope,
        writerId: writer.writerId, updatedAt: Date.now(), draft: canvasDraftHasWork(next) ? next : null }, writer.lastRaw);
      try { writeCanvasSessionPointer(window.sessionStorage, CANVAS_SESSION_PREFIX + scope, writer.writerId); }
      catch (reason) {
        // The durable record is not lost, but a reload cannot identify its
        // window without the pointer. Do not grant a mutation until recovery
        // has been confirmed; explicit Restore remains available.
        if (mounted.current) setBackupError("Canvas input was saved locally but its session pointer could not be verified. "
          + "Reload requires an explicit Restore from Local Canvas recovery copies. "
          + (reason instanceof Error ? reason.message : String(reason)));
        return false;
      }
      if (mounted.current) setBackupError(null);
      return true;
    } catch (reason) {
      if (mounted.current) setBackupError((reason instanceof Error ? reason.message : "Local recovery is unavailable.")
        + " Your input is kept in this session. The latest edit may not survive reloading until backup succeeds.");
      return false;
    }
  }
  function replace(next: CanvasWorkspaceDraft): boolean {
    const writer = session.current;
    if (canvasDraftHasWork(next) && !canvasDraftHasWork(writer.draft)) { writer.writerId = crypto.randomUUID(); writer.lastRaw = null; }
    writer.draft = next; liveCanvasDrafts.set(scope, writer);
    // Dirty buffers survive failed persistence. Inactive clean buffers can be
    // reconstructed instead of growing with every selected object.
    if (liveCanvasDrafts.size > 128) for (const [key, cached] of liveCanvasDrafts) {
      if (liveCanvasDrafts.size <= 128) break;
      if (key !== scope && cached.listeners.size === 0 && !canvasDraftHasWork(cached.draft)) liveCanvasDrafts.delete(key);
    }
    writer.listeners.forEach(listener => listener());
    if (mounted.current) setDraft(next);
    const retained = backup(next); notifyCanvasRecovery(); return retained;
  }
  function observe(current: Project) {
    const previous = session.current.draft, attempt = previous.awaiting;
    const next = reconcileCanvasDraft(previous, current);
    if (attempt && next.awaiting === null && mounted.current) {
      if (canvasSubmissionMatches(current, previous, attempt)) {
        setError(null); setNotice("Saved Canvas " + attempt.group + " at r" + current.revision
          + "." + (canvasDraftHasWork(next) ? " Your later and other uncommitted inputs are kept." : ""));
      } else setError("A newer saved revision does not confirm the submitted snapshot. Your input is kept; review any overlapping fields.");
    }
    replace(next);
  }
  useEffect(() => {
    mounted.current = true;
    const writer = session.current, refresh = () => { setDraft(writer.draft); setRemovalPending(Boolean(writer.removing)); };
    writer.listeners.add(refresh);
    const storageChanged = (event: StorageEvent) => { if (event.key?.startsWith(CANVAS_DRAFT_PREFIX)) refreshCopies(); };
    window.addEventListener("storage", storageChanged);
    return () => { mounted.current = false; writer.listeners.delete(refresh); window.removeEventListener("storage", storageChanged); };
  }, []);
  useEffect(() => { observe(project); }, [project]);

  function edit(field: CanvasDraftField, raw: string) {
    setError(null); setNotice(null);
    try { replace(editCanvasField(session.current.draft, field, raw, projectRef.current)); }
    catch (reason) {
      // Retain the author's raw input even if its original object scope has
      // just become unavailable. An unfrozen new target cannot be prepared.
      replace(editCanvasField(session.current.draft, field, raw));
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }
  function editReparentPolicy(preserve: ReparentCoordinatePolicy | undefined) {
    setError(null); setNotice(null);
    try { replace(editCanvasReparentPolicy(session.current.draft, projectRef.current, preserve)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  }
  async function save(group: Exclude<CanvasDraftGroup, "relations">) {
    if (inFlight.current || session.current.removing) return;
    let attempt: ReturnType<typeof prepareCanvasSubmission>;
    try { attempt = prepareCanvasSubmission(session.current.draft, projectRef.current, group, crypto.randomUUID()); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); return; }
    // Retain the input snapshot before invoking the service. Recovery never
    // treats this snapshot as permission to replay its operation.
    if (!replace(attempt.draft)) {
      replace(releaseCanvasSubmission(session.current.draft, attempt.submission.id));
      setError("Canvas recovery could not retain this submission. Nothing was sent; retry the backup before saving."); return;
    }
    inFlight.current = true; setPending(true); setError(null); setNotice(null);
    try {
      const returned = await commit(attempt.change);
      if (group === "hierarchy") {
        const current = session.current.draft;
        const acknowledged = returned ? acknowledgeCanvasReparent(current, returned, attempt.submission) : current;
        if (returned && acknowledged !== current) {
          replace(acknowledged);
          if (mounted.current) {
            setError(null); setNotice("Saved Canvas hierarchy at r" + returned.revision
              + "." + (canvasDraftHasWork(acknowledged) ? " Your later and other uncommitted inputs are kept." : ""));
            // A later peer observation may refine conflicts, but it cannot
            // supply the original invocation's success signal.
            if (projectRef.current.revision >= returned.revision) observe(projectRef.current);
          }
        } else if (mounted.current && current.awaiting?.id === attempt.submission.id) {
          setError("The original Canvas hierarchy result did not provide a matching scoped Project and pose. The retained submission remains unconfirmed; nothing is sent again.");
        }
      } else {
        // Preserve the existing non-hierarchy acknowledgement behavior.
        if (mounted.current) observe(projectRef.current);
      }
    } catch (reason) {
      // A lost response is not evidence that the service rejected the command.
      // Keep the exact submitted snapshot in recovery. Hierarchy requires its
      // original successful reply or a separate, explicitly reviewed draft;
      // observing another revision never supplies that original success.
      if (mounted.current) setError((reason instanceof Error ? reason.message : String(reason))
        + " The Canvas result is unconfirmed. Reload to inspect the saved revision; no automatic retry will occur.");
    } finally {
      inFlight.current = false; if (mounted.current) setPending(false);
    }
  }
  async function changeRelation(operation: "add" | "remove", relationId?: string) {
    if (inFlight.current || session.current.removing) return;
    let attempt: ReturnType<typeof prepareCanvasRelationSubmission>;
    try {
      attempt = prepareCanvasRelationSubmission(session.current.draft, projectRef.current,
        operation, crypto.randomUUID(), relationId);
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : String(reason));
      return;
    }
    // Stable identities and the exact proposed list are retained before the
    // service receives the change. The snapshot is never an automatic replay.
    if (!replace(attempt.draft)) {
      replace(releaseCanvasSubmission(session.current.draft, attempt.submission.id));
      if (mounted.current) setError("Canvas relation recovery could not be retained. Nothing was sent.");
      return;
    }
    inFlight.current = true; setPending(true); setError(null); setNotice(null);
    try {
      await commit(attempt.change);
      if (mounted.current) observe(projectRef.current);
    } catch (reason) {
      if (mounted.current) setError((reason instanceof Error ? reason.message : String(reason))
        + " The relation result is unconfirmed. Review the saved list before attempting another change.");
    } finally { inFlight.current = false; if (mounted.current) setPending(false); }
  }
  async function removeObject() {
    if (inFlight.current || session.current.removing) return;
    let attempt: ReturnType<typeof prepareCanvasRemovalSubmission>;
    try { attempt = prepareCanvasRemovalSubmission(session.current.draft, projectRef.current, crypto.randomUUID()); }
    catch (reason) { if (mounted.current) setError(reason instanceof Error ? reason.message : String(reason)); return; }
    if (!replace(attempt.draft)) {
      replace(releaseCanvasSubmission(session.current.draft, attempt.submission.id));
      if (mounted.current) setError("Canvas removal recovery could not be retained. Nothing was sent.");
      return;
    }
    inFlight.current = true; session.current.removing = true;
    setPending(true); setError(null); setNotice(null);
    session.current.listeners.forEach(listener => listener()); notifyCanvasRecovery();
    try {
      await commit(attempt.change);
      if (mounted.current) observe(projectRef.current);
    } catch (reason) {
      // The transport exposes an untyped rejection. Retain uncertainty even
      // when its diagnostic describes a domain denial; do not infer a receipt.
      if (mounted.current) setError((reason instanceof Error ? reason.message : String(reason))
        + " The removal result is unconfirmed. Inspect the saved project before deciding on another action; no automatic retry will occur.");
    } finally {
      inFlight.current = false; session.current.removing = false;
      if (mounted.current) setPending(false);
      session.current.listeners.forEach(listener => listener()); notifyCanvasRecovery();
    }
  }
  function resolve(field: CanvasDraftField, choice: "saved" | "draft") {
    if (inFlight.current || session.current.removing) return;
    replace(resolveCanvasField(session.current.draft, projectRef.current, field, choice));
    setError(null); setNotice(choice === "saved" ? "Kept the saved " + CANVAS_FIELD_LABELS[field] + ". Other draft fields are unchanged."
      : "Kept your " + CANVAS_FIELD_LABELS[field] + " draft against r" + project.revision + ". Commit explicitly to apply it.");
    document.getElementById(fieldId(field))?.focus();
  }
  function separateHierarchyIntent() {
    if (inFlight.current || session.current.removing) return;
    const current = session.current.draft;
    try {
      const next = reviewCanvasHierarchySubmission(current, projectRef.current);
      if (!backup(current)) {
        setError("The retained hierarchy copy and its session pointer must be confirmed before separating another intent."); return;
      }
      const original = session.current, originalKey = canvasRecoveryKey(scope, original.writerId), originalRaw = original.lastRaw;
      if (originalRaw === null || window.localStorage.getItem(originalKey) !== originalRaw)
        throw new Error("The retained hierarchy copy changed before it could be preserved.");
      const writerId = crypto.randomUUID();
      const raw = writeCanvasRecovery(window.localStorage, { schema: "motionwright.canvas-recovery/1", scope,
        writerId, updatedAt: Date.now(), draft: next }, null);
      if (window.localStorage.getItem(originalKey) !== originalRaw)
        throw new Error("The retained hierarchy copy changed while a separate draft was being saved. No operation was sent.");
      writeCanvasSessionPointer(window.sessionStorage, CANVAS_SESSION_PREFIX + scope, writerId);
      // Publish the new in-memory writer only after its durable copy and
      // pointer are verified. Failure leaves the active UNKNOWN intact.
      original.draft = next; original.writerId = writerId; original.lastRaw = raw;
      liveCanvasDrafts.set(scope, original);
      original.listeners.forEach(listener => listener()); setDraft(next);
      setBackupError(null); setError(null);
      setNotice("Kept the original unconfirmed hierarchy copy unchanged and opened a separate draft on the later saved revision. Nothing was sent. Resolve overlaps and Commit explicitly for another operation.");
      notifyCanvasRecovery(); refreshCopies();
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); refreshCopies(); }
  }
  function restore(entry: CanvasRecoveryEntry) {
    if (inFlight.current || session.current.removing || !entry.value.draft) return;
    try {
      if (window.localStorage.getItem(entry.key) !== entry.raw) {
        setError("This Canvas copy changed after it was shown. Refresh the recovery copies before restoring it."); refreshCopies(); return;
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : "This recovery copy is unavailable."); return; }
    if (canvasDraftHasWork(session.current.draft) && !backup(session.current.draft)) {
      setError("Back up the current object draft before replacing it with another recovery copy."); return;
    }
    session.current.writerId = crypto.randomUUID(); session.current.lastRaw = null;
    replace(reconcileCanvasDraft(entry.value.draft, projectRef.current)); refreshCopies();
    setNotice("Restored this object input as a separate local draft. Nothing was committed.");
  }
  function discardCopy(key: string, raw: string) {
    try { discardCanvasRecovery(window.localStorage, key, raw); refreshCopies(); }
    catch (reason) { setBackupError(reason instanceof Error ? reason.message : "The recovery copy could not be removed."); }
  }
  function download(raw: string, name: string) {
    const url = URL.createObjectURL(new Blob([raw], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = name; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  const transformIssue = canvasGroupIssue(draft, project, "transform"), textIssue = canvasGroupIssue(draft, project, "text");
  const earlier = copies.entries.filter(entry => entry.value.writerId !== session.current.writerId);

  const opacityInput = draft.fields.opacity;
  const opacityIssue = canvasFieldIssue("opacity", opacityInput.raw);
  const opacityValue = opacityIssue ? node.opacity : canvasNumber(opacityInput.raw);
  const opacityPercent = Math.round(opacityValue * 100);
  const opacityLocked = scenePositionLocked || node.property_locks.includes("opacity");
  const opacityAnimated = node.keyframes.some(keyframe => keyframe.property === "opacity");
  const drawable = ["text", "shape", "rectangle", "circle"].includes(node.kind);
  const opacityDraftValue = drawable && !opacityLocked && !opacityAnimated && !opacityIssue
    && canvasFieldHasInput(opacityInput) && opacityValue !== node.opacity
    && !contextConflicts.includes("transform") && !conflicts.some(conflict => conflict.field === "opacity")
    ? opacityValue : null;

  useLayoutEffect(() => {
    onOpacityPreview(opacityDraftValue === null ? null : { scope, value: opacityDraftValue });
    return () => onOpacityPreview(null);
  }, [onOpacityPreview, opacityDraftValue, scope]);

  function renderTransformField(field: keyof CanvasTransform) {
    const input = draft.fields[field], issue = canvasFieldIssue(field, input.raw);
    const hasInput = canvasFieldHasInput(input);
    const raw = dragPreview && !hasInput ? String(dragPreview[field]) : input.raw;
    const exactValue = issue ? undefined : canvasNumber(raw);
    let readout: string | undefined;
    if (exactValue !== undefined && !hasInput && !dragPreview) {
      const shorter = Number(exactValue.toPrecision(12));
      // A separate readout preserves the exact input and its selection when editing begins.
      if (shorter !== exactValue && Math.abs(exactValue - shorter) <= Math.abs(exactValue) * Number.EPSILON) {
        readout = String(shorter);
      }
    }
    return <label key={field}>{field !== "opacity" && <span>{CANVAS_FIELD_LABELS[field]}</span>}
      <span className="canvas-transform-input">
        <input id={fieldId(field)} aria-label={"Canvas " + CANVAS_FIELD_LABELS[field]}
          type="text" inputMode="decimal" role="spinbutton"
          aria-valuenow={exactValue} aria-valuetext={focusedTransformField === field ? undefined : readout}
          aria-valuemin={field === "opacity" || field === "width" || field === "height" ? 0 : undefined}
          aria-valuemax={field === "opacity" ? 1 : undefined}
          aria-invalid={Boolean(issue) || conflicts.some(conflict => conflict.field === field)}
          aria-describedby={[issue && fieldId(field) + "-error", scenePositionLocked && positionLockId].filter(Boolean).join(" ") || undefined}
          value={raw} onChange={event => edit(field, event.target.value)}
          onFocus={() => setFocusedTransformField(field)} onBlur={() => setFocusedTransformField(undefined)}
          disabled={scenePositionLocked || node.property_locks.includes(propertyLock(field))}
          onKeyDown={event => {
            if ((event.key !== "ArrowUp" && event.key !== "ArrowDown") || event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) return;
            event.preventDefault(); event.stopPropagation();
            let value = (issue ? node[field] : canvasNumber(input.raw)) + (event.key === "ArrowUp" ? 1 : -1) * (field === "opacity" ? 0.05 : 1);
            if (field === "opacity") value = Math.max(0, Math.min(1, Number(value.toFixed(4))));
            if (field === "width" || field === "height") value = Math.max(0, value);
            edit(field, String(value));
          }}/>
        {readout && <span className="canvas-transform-readout" aria-hidden="true">{readout}</span>}
      </span>
      {field !== "opacity" && issue && <span id={fieldId(field) + "-error"} className="production-error">{issue}</span>}
    </label>;
  }

  return <section className="canvas-draft-inspector" aria-label="Canvas object draft">
    <style>{CANVAS_DRAFT_STYLES}</style>
    {canvasDraftHasWork(draft) && <p className="inspector-note" role="status">
      {pending ? draft.awaiting?.group === "removal" ? "Removal pending. No duplicate request will be sent." : "Saving this snapshot. You can keep editing."
        : draft.awaiting?.group === "hierarchy" ? "The retained hierarchy outcome is unconfirmed. No request is sent again automatically."
        : "Unsaved Canvas changes."}
    </p>}
    {notice && <p className="production-notice" role="status">{notice}</p>}
    {error && <p className="production-error" role="alert" id={"canvas-draft-error-" + node.id}>{error}</p>}
    {backupError && <section className="production-notice" role="alert" aria-label="Canvas draft backup warning">
      <p>{backupError}</p>
      <button className="button compact" type="button" onClick={() => { backup(session.current.draft); refreshCopies(); }}>Retry Canvas draft backup</button>
      <button className="button compact" type="button" disabled={pending} onClick={() => {
        // A changed existing copy remains untouched. Forking is an explicit
        // recovery choice and never an implicit retry of the service mutation.
        session.current.writerId = crypto.randomUUID(); session.current.lastRaw = null;
        if (replace(session.current.draft)) {
          setError(null); setNotice("Kept your current input in a new recovery copy. The existing copy was left unchanged.");
        }
        refreshCopies();
      }}>Keep Canvas input in a new recovery copy</button>
      <button className="button compact" type="button" onClick={() => download(JSON.stringify(session.current.draft, null, 2), "canvas-object-draft-" + node.id + ".json")}>Download Canvas draft</button>
    </section>}
    {(earlier.length > 0 || copies.unreadable.length > 0 || copies.limited) && <details>
      <summary>Local Canvas recovery copies</summary>
      <p>Other windows' input stays separate until you explicitly restore a copy.</p>
      <button className="button compact" type="button" onClick={refreshCopies}>Refresh Canvas recovery copies</button>
      {copies.limited && <p role="status">Only the first 128 copies for this object were inspected. Discard copies you no longer need to inspect more; none were removed automatically.</p>}
      {copies.unreadable.map(copy => <div key={copy.key}><p role="status">An unreadable Canvas copy was kept unchanged.</p>
        <button className="button compact" type="button" disabled={copy.raw === null} onClick={() => { if (copy.raw !== null) download(copy.raw, "canvas-unreadable-" + copy.writerId + ".txt"); }} aria-label={"Download unreadable Canvas draft " + copy.writerId}>Download original copy</button>
        <button className="button compact" type="button" disabled={copy.raw === null} onClick={() => { if (copy.raw !== null) discardCopy(copy.key, copy.raw); }} aria-label={"Discard unreadable Canvas draft " + copy.writerId}>Discard unreadable copy</button></div>)}
      {earlier.map(entry => <div key={entry.key}>
        <p>{entry.value.draft ? "Local object input" : "Clean checkpoint"} ({new Date(entry.value.updatedAt).toLocaleString()})</p>
        {entry.value.draft && <button className="button compact" type="button" disabled={pending} onClick={() => restore(entry)} aria-label={"Restore Canvas draft " + entry.value.writerId}>Restore copy</button>}
        <button className="button compact" type="button" onClick={() => download(entry.raw, "canvas-recovery-" + entry.value.writerId + ".json")} aria-label={"Download Canvas draft " + entry.value.writerId}>Download copy</button>
        <button className="button compact" type="button" disabled={pending || entry.value.draft?.awaiting?.group === "hierarchy"}
          data-studio-tooltip={entry.value.draft?.awaiting?.group === "hierarchy" ? "This original hierarchy outcome is still unconfirmed." : undefined}
          onClick={() => discardCopy(entry.key, entry.raw)} aria-label={"Discard Canvas draft " + entry.value.writerId}>Discard copy</button>
      </div>)}
    </details>}
    {draft.awaiting && !pending && <section className="production-notice" role="region" aria-label="Unconfirmed Canvas submission">
      <p>{draft.awaiting.group === "removal"
        ? "The removal request outcome is unconfirmed. Review retains the current object and input locally; it cannot cancel a service operation or establish that it failed."
        : "A previous submission has no matching observed saved revision. The retained input will not be sent automatically."}</p>
      {draft.awaiting.group === "hierarchy" ? <>
        <p>{canvasHierarchyReviewIssue(draft, project)
          ?? "A later saved revision is available. It does not identify the original outcome; a separate explicit draft keeps the original copy unchanged."}</p>
        <button className="button compact" type="button" disabled={canvasHierarchyReviewIssue(draft, project) !== null}
          onClick={separateHierarchyIntent}>Keep hierarchy input as a separate draft</button>
      </> : <button className="button compact" type="button" onClick={() => {
        const current = session.current.draft;
        if (current.awaiting) replace(reconcileCanvasDraft(releaseCanvasSubmission(current, current.awaiting.id), projectRef.current));
        setNotice("Reviewed the retained Canvas input against the current saved revision. Resolve overlaps and commit explicitly.");
      }}>Review Canvas draft on current revision</button>}
    </section>}
    {contextConflicts.length > 0 && <section className="production-notice" role="region" aria-label="Canvas object context">
      <strong>Review the changed object context</strong>
      <p>The object's kind, parent, coordinate space or captured reparent frames changed. The retained {contextConflicts.join(" and ")} input needs your review even if its numbers still match.</p>
      <dl><dt>Original context</dt><dd style={{ overflowWrap: "anywhere" }}>{draft.baseContext.kind} under {draft.baseContext.parent_id ?? "scene root"} in {draft.baseContext.coordinate_space} space</dd>
        <dt>Saved context</dt><dd style={{ overflowWrap: "anywhere" }}>{node.kind} under {node.parent_id ?? "scene root"} in {node.coordinate_space} space</dd></dl>
      <button className="button compact" type="button" disabled={pending || draft.awaiting?.group === "hierarchy"} onClick={() => {
        replace(reviewCanvasContext(session.current.draft, projectRef.current));
        setNotice("Kept the raw inputs in the current object context. Resolve any value overlaps and commit explicitly.");
      }}>Review Canvas object context</button>
    </section>}
    {conflicts.length > 0 && <section className="production-notice" role="region" aria-label="Canvas conflicts">
      <strong>Review overlapping Canvas changes</strong><p>Your input is kept. Choosing a value does not commit it.</p>
      {conflicts.map(conflict => <section key={conflict.field} aria-label={CANVAS_FIELD_LABELS[conflict.field] + " conflict"}>
        <strong>{CANVAS_FIELD_LABELS[conflict.field]}</strong>
        {conflict.futureRevision && <p>The draft was based on a newer revision than this saved project.</p>}
        <dl>{([["Original", conflict.before], ["Saved", conflict.current], ["Your draft", conflict.proposed]] as const).map(([label, value]) => <div key={label}>
          <dt>{label}</dt><dd style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{value || "(empty)"}</dd>
        </div>)}</dl>
        <button className="button compact" type="button" disabled={pending} onClick={() => resolve(conflict.field, "saved")}>Keep saved {CANVAS_FIELD_LABELS[conflict.field]}</button>
        <button className="button compact" type="button" disabled={pending} onClick={() => resolve(conflict.field, "draft")}>Keep my draft {CANVAS_FIELD_LABELS[conflict.field]}</button>
      </section>)}
    </section>}
    {scenePositionLocked && <p className="semantic-footnote" id={positionLockId}>Position is locked for this scene.</p>}
    <div className="canvas-field-grid">
      {CANVAS_TRANSFORM_FIELDS.filter(field => field !== "opacity").map(renderTransformField)}
    </div>
    <div className="canvas-opacity-editor">
      <div className="canvas-opacity-heading">
        <strong>Opacity</strong>
        <div className="canvas-field-grid canvas-opacity-value">{renderTransformField("opacity")}</div>
      </div>
      {drawable && <input className="canvas-opacity-range" type="range"
        aria-label="Adjust Canvas opacity" aria-valuetext={opacityPercent + "%"}
        aria-describedby={opacityAnimated ? fieldId("opacity") + "-motion" : scenePositionLocked ? positionLockId : undefined}
        min={0} max={100} step={1} value={opacityPercent} disabled={opacityLocked}
        onChange={event => edit("opacity", String(event.currentTarget.valueAsNumber / 100))} />}
      {opacityIssue && <p id={fieldId("opacity") + "-error"} className="production-error">{opacityIssue}</p>}
      {drawable && opacityAnimated && <p id={fieldId("opacity") + "-motion"} className="inspector-note">Keyframes control playback opacity.</p>}
    </div>
    <button className="button full" type="button" onClick={() => void save("transform")} disabled={pending || transformIssue !== null} data-studio-tooltip={transformIssue ?? undefined}>Commit transform</button>
    <label className="canvas-text-editor"><span className="field-label">Text</span>
      <textarea id={fieldId("text")} aria-label="Canvas text" rows={4} value={draft.fields.text.raw}
        disabled={sceneContentLocked || node.property_locks.includes("text")}
        aria-invalid={Boolean(canvasFieldIssue("text", draft.fields.text.raw)) || conflicts.some(conflict => conflict.field === "text")}
        aria-describedby={canvasFieldIssue("text", draft.fields.text.raw) ? fieldId("text") + "-error" : undefined}
        onChange={event => edit("text", event.target.value)}/>
      {canvasFieldIssue("text", draft.fields.text.raw) && <span id={fieldId("text") + "-error"} className="production-error">{canvasFieldIssue("text", draft.fields.text.raw)}</span>}
    </label>
    <button className="button full" type="button" onClick={() => void save("text")} disabled={pending || textIssue !== null} data-studio-tooltip={textIssue ?? undefined}>Commit text</button>
    <CanvasStructureEditor project={project} scene={scene} node={node} remove={() => void removeObject()} onOpenConceptLink={onOpenConceptLink}
      removalErrorId={error ? "canvas-draft-error-" + node.id : undefined} draft={draft}
      edit={edit} editReparentPolicy={editReparentPolicy} saveStyle={() => void save("style")} styleIssue={canvasGroupIssue(draft,project,"style")}
      saveHierarchy={() => void save("hierarchy")} hierarchyIssue={canvasGroupIssue(draft,project,"hierarchy")}
      relation={(operation, id) => void changeRelation(operation, id)}
      relationIssue={canvasRelationIssue(draft,project,"add")} pending={pending}/>
    {canvasDraftHasWork(draft) && <button className="button full" type="button" disabled={pending || draft.awaiting?.group === "hierarchy"}
      data-studio-tooltip={draft.awaiting?.group === "hierarchy" ? "Keep the original unconfirmed hierarchy copy until its outcome is established." : undefined} onClick={() => {
      replace(createCanvasDraft(projectRef.current, scene.id, node.id));
      setError(null); setNotice("Discarded this object's local input. The saved project and other object drafts are unchanged.");
    }}>Discard Canvas object draft</button>}
  </section>;
}

export default function CanvasWorkspace({
  project,
  scene,
  commit,
  commitRequired,
  commitScoped,
  refreshScopedProject,
  playhead,
  exactPlayhead,
  onSeek,
  onPause,
  onAddScene,
  profile,
  busy = false,
  assistantReferences = false,
  timelineRequest,
  onTimelineRequestHandled,
  filmOpacityRepair,
  onFilmOpacityRepairOpened,
  initialSelectedNodeId,
  onObjectSelectionChange,
  onOpenConceptLink,
  onReturnToRender,
  onReturnToComparison,
  timecodeMode = "ndf",
  onReturnToReview,
  reviewFraming,
  onReturnToCombination,
  onReturnToProcedural,
  onReturnToMeasured,
  onReturnToStage,
  onReturnToComponent,
  onReturnToDistillation,
  onReturnToEvaluation,
  craftContext,
}: {
  project: Project;
  scene: Scene | null;
  commit: Commit;
  commitRequired: Commit;
  commitScoped: (change: ScopedMutationChange, requestId: string) => Promise<Project>;
  refreshScopedProject: (source: Project) => Promise<Project>;
  playhead: number;
  exactPlayhead?: RationalTime | null;
  onSeek: (absoluteSeconds: number, at?: RationalTime | null) => void;
  onPause: () => void;
  onAddScene?: () => void;
  profile: Project["deliverables"][number] | null;
  busy?: boolean;
  timelineRequest?: TimelineEditorRequest | null;
  onTimelineRequestHandled?: (nonce:number)=>void;
  filmOpacityRepair?: FilmOpacityRepair;
  onFilmOpacityRepairOpened?: (request: FilmOpacityRepair) => void;
  initialSelectedNodeId?: string | null;
  onObjectSelectionChange?: (scope: string, nodeId: string | null) => void;
  onOpenConceptLink?: (nodeId: string) => void;
  onReturnToRender?: () => void;
  onReturnToComparison?: () => void;
  timecodeMode?: TimecodeMode;
  assistantReferences?: boolean;
  onReturnToReview?: () => void;
  reviewFraming?: ReactNode;
  onReturnToCombination?: () => void;
  onReturnToProcedural?: () => void;
  onReturnToMeasured?: () => void;
  onReturnToStage?: () => void;
  onReturnToComponent?: () => void;
  onReturnToDistillation?: () => void;
  onReturnToEvaluation?: () => void;
  craftContext?: CraftSourceContext;
}) {
  const captureSources = useSceneCaptureSourceImages(project, scene?.id ?? null);
  const creationScope = JSON.stringify([project.id, project.generation, project.active_branch, scene?.id ?? null]);
  const firstSelectedNode = () => scene?.nodes.find(node => node.id === initialSelectedNodeId) ?? scene?.nodes[0];
  const [selectedObject, setSelectedObject] = useState(() => ({
    scope: creationScope, id: firstSelectedNode()?.id ?? null,
  }));
  const selectedNodeId = selectedObject.scope === creationScope ? selectedObject.id : firstSelectedNode()?.id ?? null;
  const setSelectedNodeId = (id: string | null) => setSelectedObject(current =>
    current.scope === creationScope && current.id === id ? current : { scope: creationScope, id });
  const [addBusy, setAddBusy] = useState(false);
  const [scopedToolScope, setScopedToolScope] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ scope: string; nodeIds: string[] } | null>(null);
  const selectionToggle = useRef<HTMLButtonElement>(null);
  const objectTree = useRef<HTMLElement>(null);
  const revealedTreeScope = useRef<string | null>(null);
  const canvasToolbar = useRef<HTMLElement>(null);
  const arrangementButton = useRef<HTMLButtonElement>(null);
  const historyButton = useRef<HTMLButtonElement>(null);
  const arrangementHeading = useRef<HTMLHeadingElement>(null);
  const [scopedToolMode,setScopedToolMode] = useState<"arrange"|"motion"|"history">("arrange");
  const [scopedSelectionRequest,setScopedSelectionRequest] = useState<{ nonce: number; nodeId: string; objectTiming?: TimelineObjectTimingTarget } | undefined>(undefined);
  const addPending = useRef(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [visualOrigin, setVisualOrigin] = useState<{ scope: string; playhead: number; sceneTime: number } | null>(null);
  const visualLauncher = useRef<HTMLButtonElement>(null);
  const showArrangement = scopedToolScope === creationScope;
  const arrangementSelection = selection?.scope === creationScope ? selection.nodeIds : null;
  const visibleCreationScope = useRef(creationScope);
  visibleCreationScope.current = creationScope;
  const localInteractionVersion = useRef(0);
  const [draftTransforms, setDraftTransforms] = useState<Record<string, CanvasTransform>>({});
  const [opacityPreview, setOpacityPreview] = useState<CanvasOpacityPreview | null>(null);
  const [gestureStatus, setGestureStatus] = useState<string | null>(null);
  const gesturePending = useRef(false);
  const [motionProperty, setMotionProperty] = useState<MotionProperty>("opacity");
  const [motionValue, setMotionValue] = useState(scene?.nodes[0]?.opacity ?? 1);
  const [motionInterpolation, setMotionInterpolation] = useState<MotionInterpolation>("linear");
  const [keyframeSelection, setKeyframeSelection] = useState<(KeyframeSelection & { clock: TimelineClockPosition | null }) | null>(null);
  const [filmOpacitySave, setFilmOpacitySave] = useState<FilmOpacitySave | null>(null);
  const opacitySavePending = useRef(false);
  const focusOpacityReturn = useRef<HTMLButtonElement>(null);
  const opacitySaveMessage = useId();
  const [frameChoice, setFrameChoice] = useState<(KeyframeSelection & { profileId: string }) | null>(null);
  const retainMotionInput = useRef(false);
  const motionValueInput = useRef<HTMLInputElement>(null);
  const terminalOpacityInput = useRef<HTMLSelectElement>(null);
  const scenePlayheadInput = useRef<HTMLInputElement>(null);
  const focusKeyframeValue = useRef(false);
  // Explicit opt-in: dragging writes one pair of motion keys instead of
  // silently altering the base layout when editing a later animation time.
  const [autoKeyPosition, setAutoKeyPosition] = useState(false);
  const [nativeStartX, setNativeStartX] = useState(scene?.nodes[0] ? scene.nodes[0].x - 100 : 0);
  const [nativeStartY, setNativeStartY] = useState(scene?.nodes[0]?.y ?? 0);
  const [nativeEndFrame, setNativeEndFrame] = useState(30);
  const [nativeMotionCurve, setNativeMotionCurve] = useState<"linear" | "ease_out_cubic">("linear");
  const drag = useRef<{
    pointerId: number;
    nodeId: string;
    clientX: number;
    clientY: number;
    initial: CanvasTransform;
    latest: CanvasTransform | null;
    source: ProjectRevision;
    scope: string;
    sceneId: string;
    camera: Scene["camera"];
    commit: Commit;
    autoKey: boolean;
    at: number;
    exactAt: RationalTime | null;
    interpolation: MotionInterpolation;
  } | null>(null);

  const clearGesturePreview = (nodeId: string) => {
    setDraftTransforms(current => {
      const copy = { ...current };
      delete copy[nodeId];
      return copy;
    });
  };
  const cancelDrag = (message: string, pointerId?: number) => {
    const active = drag.current;
    if (!active || (pointerId !== undefined && active.pointerId !== pointerId)) return;
    drag.current = null;
    clearGesturePreview(active.nodeId);
    setGestureStatus(message);
  };

  useEffect(() => {
    setAddError(null);
    setGestureStatus(null);
    setVisualOrigin(null);
    setScopedToolScope(null);
    setSelection(null);
    setScopedSelectionRequest(undefined);
  }, [creationScope]);
  useEffect(() => {
    if (showArrangement && scopedToolMode !== "motion") arrangementHeading.current?.focus({ preventScroll: true });
  }, [showArrangement, scopedToolMode]);

  useEffect(() => {
    const next = firstSelectedNode();
    setSelectedNodeId(next?.id ?? null);
    setDraftTransforms({});
    // Auto-key is consent for the selected scene, not a sticky global input
    // mode that can silently author motion on another project or scene.
    setAutoKeyPosition(false);
    drag.current = null;
  }, [creationScope]);

  useEffect(()=>{
    if (!timelineRequest || timelineRequest.scope!==timelineSelectionScope(project) || timelineRequest.sceneId!==scene?.id
      || timelineRequest.selection.kind!=="object" || !scene.nodes.some(node=>node.id===timelineRequest.selection.id)) return;
    setSelection(null);
    setVisualOrigin(null);
    setSelectedNodeId(timelineRequest.selection.id); setScopedToolMode("motion"); setScopedToolScope(creationScope);
    setScopedSelectionRequest({ nonce: timelineRequest.nonce, nodeId: timelineRequest.selection.id, objectTiming: timelineRequest.objectTiming });
    onTimelineRequestHandled?.(timelineRequest.nonce);
    // A navigation request is consumed once; ordinary source revisions do not reopen this panel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[timelineRequest?.nonce,creationScope]);


  useEffect(() => {
    const active = drag.current;
    if (active && (!sameProjectRevision(project, active.source) || scene?.id !== active.sceneId)) {
      cancelDrag("Canvas gesture canceled because the saved project changed. Review it before starting another gesture.");
    }
  }, [project, scene?.id]);

  const selectedNode = useMemo(
    () => scene?.nodes.find((node) => node.id === selectedNodeId) ?? null,
    [scene, selectedNodeId],
  );

  useLayoutEffect(() => {
    const tree = objectTree.current;
    if (!tree || revealedTreeScope.current === creationScope) return;
    revealedTreeScope.current = creationScope;
    if (!initialSelectedNodeId) return;
    const row = tree.querySelector('button[data-node-id="' + CSS.escape(initialSelectedNodeId) + '"][aria-pressed="true"]');
    const heading = tree.querySelector(".canvas-panel-heading");
    if (!row || !heading) return;

    // Keep the restored selection clear of the sticky header without scrolling the stage or moving focus.
    const treeBounds = tree.getBoundingClientRect();
    const rowBounds = row.getBoundingClientRect();
    const top = Math.max(treeBounds.top + tree.clientTop, heading.getBoundingClientRect().bottom) + 2;
    const treeBottom = treeBounds.top + tree.clientTop + tree.clientHeight - 2;
    // Short windows can clip the tree at the bottom of the Canvas body.
    const bodyBottom = (tree.parentElement?.getBoundingClientRect().bottom ?? treeBottom + 2) - 2;
    const visibleBottom = Math.min(treeBottom, bodyBottom);
    const bottom = visibleBottom - top >= rowBounds.height ? visibleBottom : treeBottom;
    if (bottom - top < rowBounds.height) return;
    if (rowBounds.top < top) tree.scrollTop += rowBounds.top - top;
    else if (rowBounds.bottom > bottom) tree.scrollTop += rowBounds.bottom - bottom;
  }, [creationScope, initialSelectedNodeId]);

  useEffect(() => {
    onObjectSelectionChange?.(creationScope, selectedNode?.id ?? null);
  }, [creationScope, onObjectSelectionChange, selectedNode?.id]);

  useLayoutEffect(() => {
    if (!filmOpacityRepair || filmOpacityRepair.sceneId !== scene?.id) return;
    onFilmOpacityRepairOpened?.(filmOpacityRepair);
    if (filmOpacityRepair.revision !== project.revision) return;
    const node = scene.nodes.find(item => item.id === filmOpacityRepair.nodeId);
    const key = findPartialOpacityKey(node, filmOpacityRepair.at);
    if (!node || !key) return;

    setSelection(null);
    setVisualOrigin(null);
    setScopedToolScope(null);
    setSelectedNodeId(node.id);
    setFrameChoice(null);
    setMotionProperty("opacity");
    setMotionValue(key.value);
    setMotionInterpolation(key.interpolation);
    // The editor retains the authored key while the preview clock is scrubbed.
    setKeyframeSelection({ scope: creationScope, nodeId: node.id, at: key.at, clock: null });
    focusKeyframeValue.current = true;
  }, [filmOpacityRepair, scene, creationScope, onFilmOpacityRepairOpened, project.revision]);

  const exactKeyTime = keyframeSelection?.scope === creationScope
    && keyframeSelection.nodeId === selectedNode?.id && scene
    && (keyframeSelection.clock === null || matchesCanvasClock(keyframeSelection.clock, playhead, exactPlayhead))
    ? keyframeSelection.at : null;
  const editingSceneEndKey = Boolean(exactKeyTime && scene
    && exactKeyTime.num === scene.duration.num && exactKeyTime.den === scene.duration.den);
  const editingFilmOpacityKey = Boolean(exactKeyTime && keyframeSelection?.clock === null && motionProperty === "opacity");
  const editingVisibilityKey = editingFilmOpacityKey || (editingSceneEndKey && motionProperty === "opacity");
  const activeOpacitySave = editingFilmOpacityKey && filmOpacitySave?.selection === keyframeSelection ? filmOpacitySave : null;
  const savedOpacityRepair = activeOpacitySave?.kind === "saved" && activeOpacitySave.revision === project.revision
    ? activeOpacitySave : null;
  const opacitySaving = activeOpacitySave?.kind === "pending";

  useLayoutEffect(() => {
    const button = focusOpacityReturn.current;
    if (!button || !savedOpacityRepair || document.activeElement !== savedOpacityRepair.trigger) return;
    button.scrollIntoView({ block: "center", inline: "nearest" });
    button.focus({ preventScroll: true });
  }, [savedOpacityRepair]);
  const exactFrameChoice = frameChoice && scene && frameChoice.scope === creationScope
    && frameChoice.nodeId === selectedNode?.id && frameChoice.profileId === profile?.id
    && matchesCanvasClock(canvasProjectTime(scene, frameChoice.at), playhead, exactPlayhead) ? frameChoice.at : null;
  const exactMotionTime = exactKeyTime ?? exactFrameChoice;
  const savedMotionKey = exactKeyTime && selectedNode?.keyframes.find(key =>
    key.property === motionProperty && key.at.num === exactKeyTime.num && key.at.den === exactKeyTime.den);
  const selectedMotionValue = savedMotionKey ? savedMotionKey.value : selectedNode?.[motionProperty];
  const savedPartialOpacity = editingFilmOpacityKey && savedMotionKey && savedMotionKey.value > 0 && savedMotionKey.value < 1
    ? savedMotionKey.value : null;
  const selectedMotionCurve = savedMotionKey ? savedMotionKey.interpolation : "linear";
  useLayoutEffect(() => {
    if (!focusKeyframeValue.current || (!editingSceneEndKey && !editingFilmOpacityKey)) return;
    focusKeyframeValue.current = false;
    const field = editingVisibilityKey ? terminalOpacityInput.current : motionValueInput.current;
    field?.scrollIntoView({ block: "center", inline: "nearest" });
    field?.focus({ preventScroll: true });
  }, [editingSceneEndKey, editingFilmOpacityKey, editingVisibilityKey, keyframeSelection]);

  useEffect(() => {
    if (keyframeSelection && !exactKeyTime) setKeyframeSelection(null);
  }, [keyframeSelection, exactKeyTime]);
  useEffect(() => {
    if (frameChoice && !exactFrameChoice) setFrameChoice(null);
  }, [frameChoice, exactFrameChoice]);
  useEffect(() => {
    if (retainMotionInput.current) {
      retainMotionInput.current = false;
      return;
    }
    // Reopening a key restores the saved fields. Unrelated project updates do
    // not reset an unsent input when its source value and curve are unchanged.
    if (selectedMotionValue !== undefined) setMotionValue(selectedMotionValue);
    if (exactKeyTime) setMotionInterpolation(selectedMotionCurve);
  }, [selectedNode?.id, selectedMotionValue, motionProperty, selectedMotionCurve, exactKeyTime]);

  useEffect(() => {
    setNativeStartX(selectedNode ? selectedNode.x - 100 : 0);
    setNativeStartY(selectedNode?.y ?? 0);
    setNativeEndFrame(30);
  }, [selectedNode?.id, project.generation]);

  const openVisualSystem = () => {
    cancelDrag("Canvas gesture canceled before opening the visual system.");
    onPause();
    const elapsed = scene ? playhead - seconds(scene.start) : 0;
    const lastTime = scene ? Math.max(0, seconds(scene.duration) - 0.001) : 0;
    const sceneTime = exactMotionTime ? seconds(exactMotionTime) : Math.max(0, Math.min(elapsed, lastTime));
    setVisualOrigin({ scope: creationScope, playhead, sceneTime });
  };
  const visualSystemAction = <button type="button" className="button compact" ref={visualLauncher}
    disabled={busy || addBusy || gesturePending.current} onClick={openVisualSystem}>
    <Palette size={15} aria-hidden="true" /> Visual system
  </button>;

  if (visualOrigin?.scope === creationScope) {
    return <div className="workspace-scroll visual-system-view">
      <VisualLanguageEditor project={project} scene={scene} sceneTime={visualOrigin.sceneTime}
        selectedNodeId={selectedNodeId} captureSources={captureSources} commit={async change => { await commitRequired(change); }} onBack={() => {
          if (playhead !== visualOrigin.playhead) onSeek(visualOrigin.playhead);
          setVisualOrigin(null);
          requestAnimationFrame(() => visualLauncher.current?.focus());
        }} />
    </div>;
  }

  if (!scene) {
    return (
      <div className="empty-workspace">
        <strong>{project.scenes.length ? "Select a scene" : "No scenes yet"}</strong>
        {!project.scenes.length && onAddScene && (
          <button type="button" className="button button-primary compact" data-scene-form-launcher onClick={onAddScene}>Add a scene</button>
        )}
        {craftContext && <CraftSourceBar context={craftContext} />}
        {visualSystemAction}
      </div>
    );
  }

  const scenePositionLocked = project.locks.some(
    (lock) => lock.resource === "scene:" + scene.id && lock.kind === "position",
  );
  const sceneContentLocked = project.locks.some(
    (lock) => lock.resource === "scene:" + scene.id && lock.kind === "content",
  );
  const selecting = arrangementSelection !== null;
  const draftOpacity = !selecting && scene && selectedNode
    && opacityPreview?.scope === canvasDraftScope(project, scene.id, selectedNode.id) ? opacityPreview.value : null;
  const sceneNodeIds = selecting ? new Set(scene.nodes.map(node => node.id)) : null;
  const arrangementNodeIds = arrangementSelection?.filter(id => sceneNodeIds?.has(id));
  const arrangementCount = arrangementNodeIds?.length ?? 0;
  const sceneDurationSeconds = seconds(scene.duration);
  const nativeFrameRate = profile
    ? Number(profile.frame_rate.num) / Number(profile.frame_rate.den) : Number.NaN;
  const nativeMoveTime = nativeEndFrame / nativeFrameRate;
  const selectedStaticGroupParent = selectedNode ? staticNativeGroupParent(selectedNode,scene) : undefined;
  const groupProjectionIssue = nativeGroupOrderIssue(scene);
  const alignmentLocked = scenePositionLocked || project.locks.some(lock =>
    lock.resource === "project:" + project.id && lock.kind === "position");
  // Canvas remains a source-space editorial surface. The selected delivery
  // has its own isotropic-box / anisotropic-center projection.
  const alignmentInput = scene.nodes.map(node => draftTransforms[node.id]
    ? {...node,...draftTransforms[node.id]} : node);
  const alignment = scene.renderer === "motion-canvas"
    ? resolveCanvasRelations(alignmentInput, undefined, alignmentLocked, {
      duration:scene.duration,fps:profile?.frame_rate,continuous:true}) : null;
  const deliveryAlignment = scene.renderer === "motion-canvas" && profile
    ? resolveCanvasRelations(scene.nodes, alignmentScale(profile.width,profile.height,profile.framing_strategy), alignmentLocked,
      {duration:scene.duration,fps:profile.frame_rate,continuous:true})
    : null;
  const nativeMoveAllowed = Boolean(profile && selectedNode
    && scene.renderer === "motion-canvas"
    && !scenePositionLocked && !selectedNode.property_locks.includes("position")
    && (selectedNode.parent_id === null || (selectedStaticGroupParent
      && selectedNode.coordinate_space === "project_pixels"))
    && selectedNode.kind !== "group" && selectedNode.kind !== "clip_group"
    && !scene.nodes.some((node) => node.parent_id === selectedNode.id)
    && selectedNode.keyframes.length === 0
    && !alignment?.participants.has(selectedNode.id)
    && Number.isFinite(nativeStartX) && Number.isFinite(nativeStartY)
    && (nativeStartX !== selectedNode.x || nativeStartY !== selectedNode.y)
    && Number.isInteger(nativeEndFrame) && nativeEndFrame >= 1
    && nativeEndFrame <= 36_000 && Number.isFinite(nativeMoveTime)
    && nativeMoveTime > 0 && nativeMoveTime < sceneDurationSeconds);
  const maxPlayhead = Math.max(0, sceneDurationSeconds - 0.001);
  const sceneStartSeconds = seconds(scene.start);
  let exactSceneTime: RationalTime | null = null;
  let exactSceneTimeIssue: string | null = null;
  if (exactPlayhead && compareBeatTimelineTime(exactPlayhead, scene.start) >= 0) {
    try {
      const relative = subtractTimelineTime(exactPlayhead, scene.start);
      if (compareBeatTimelineTime(relative, scene.duration) < 0) exactSceneTime = relative;
    } catch {
      exactSceneTimeIssue = "This playhead position cannot be saved as an exact keyframe. Choose another time.";
    }
  }
  const sharedScenePlayhead = exactSceneTime ? seconds(exactSceneTime) : Math.max(0, Math.min(playhead - sceneStartSeconds, maxPlayhead));
  const scenePlayhead = exactMotionTime && !editingFilmOpacityKey ? seconds(exactMotionTime) : sharedScenePlayhead;
  const sharedSceneTime = canvasSceneSeconds(sharedScenePlayhead);
  const sceneEndTime = canvasSceneSeconds(sceneDurationSeconds);
  const motionTime = exactMotionTime ?? exactSceneTime ?? rationalSeconds(scenePlayhead);
  const profileRate = profile?.frame_rate;
  const framePlacement = profileRate && !editingSceneEndKey && !editingFilmOpacityKey
    ? nearestSceneFrame(motionTime, scene.duration, profileRate) : null;
  const gesture = drag.current;
  const viewTime = gesture && gesture.sceneId === scene.id && sameProjectRevision(project, gesture.source)
    ? gesture.at : scenePlayhead;
  const viewCamera = sampledSceneCamera(scene, project.production_design?.camera_reframes, viewTime);
  const seekSceneTime = (relativeSeconds: number) => {
    if (editingSceneEndKey && !editingFilmOpacityKey) setKeyframeSelection(null);
    onSeek(sceneStartSeconds + Math.max(0, Math.min(relativeSeconds, maxPlayhead)));
  };
  const returnToScenePlayhead = () => {
    setKeyframeSelection(null);
    const input = scenePlayheadInput.current;
    input?.focus({ preventScroll: true });
    input?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  const addNode = async (kind: "text" | "shape" | "rectangle" | "circle" | "group" | "clip_group" | "context_label") => {
    if (addPending.current) return;
    addPending.current = true;
    setAddBusy(true);
    setAddError(null);
    const submittedScope = creationScope;
    const submittedInteraction = localInteractionVersion.current;
    try {
    const source = createNode(scene, kind === "context_label" ? "text" : kind);
    const node = kind === "context_label" ? contextLabelNode(scene, selectedNode ?? null, source, profile) : source;
    // Creating a text/shape while a clipping group is selected should produce
    // a usable editable child inside that exact saved group, not a visually
    // vanished object somewhere outside its original clipping rectangle.
    if ((kind === "text" || kind === "shape" || kind === "rectangle" || kind === "circle") && selectedNode && isStaticNativeGroup(selectedNode)) {
      node.parent_id = selectedNode.id;
      node.x = selectedNode.x + (selectedNode.width - node.width) / 2;
      node.y = selectedNode.y + (selectedNode.height - node.height) / 2;
      // An earlier group must not append a child above unrelated root
      // layers: retain its existing subtree's highest authored layer.
      const descendants = scene.nodes.filter(child => staticNativeGroupAncestors(child, scene)
        ?.some(parent => parent.id === selectedNode.id));
      const top = Math.max(selectedNode.z_index, ...descendants.map(child => child.z_index));
      const chain = [selectedNode, ...(staticNativeGroupAncestors(selectedNode, scene) ?? [])];
      if (chain.some(scope => scene.nodes.some(other => other.parent_id === scope.parent_id
        && other.id !== scope.id && other.z_index > scope.z_index))) node.z_index = top;
    }
      await commitRequired({ type: "add_canvas_node", scene_id: scene.id, node });
      // Canonical publication is independent of the local inspector. Even in
      // this same scene, a later selection or edit supersedes auto-selection.
      if (visibleCreationScope.current !== submittedScope
        || localInteractionVersion.current !== submittedInteraction) return;
      setSelectedNodeId(node.id);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      setAddError(visibleCreationScope.current === submittedScope ? message
        : "Creating " + kind + " in “" + scene.name + "” needs attention: " + message);
    } finally {
      addPending.current = false;
      setAddBusy(false);
    }
  };

  const selectNode = (node: CanvasNode) => {
    localInteractionVersion.current += 1;
    setSelectedNodeId(node.id);
  };

  const isObjectSelected = (node: CanvasNode) => arrangementNodeIds
    ? arrangementNodeIds.includes(node.id)
    : selectedNodeId === node.id;

  const chooseObject = (node: CanvasNode) => {
    if (!selecting) {
      selectNode(node);
      return;
    }
    setSelection(current => {
      if (current?.scope !== creationScope) return current;
      const available = current.nodeIds.filter(id => sceneNodeIds?.has(id));
      const nodeIds = available.includes(node.id)
        ? available.filter(id => id !== node.id)
        : available.length < MAX_ARRANGEMENT_FRAMES ? [...available, node.id] : available;
      return { scope: current.scope, nodeIds };
    });
  };

  const objectTransform = (node: CanvasNode) => draftTransforms[node.id] ?? nodeTransform(node);
  const stageTransform = (node: CanvasNode) => {
    const followTrack = alignment?.tracks.get(node.id);
    if (followTrack) return previewTransform({...node,...draftTransforms[node.id],keyframes:followTrack},viewTime);
    const base = draftTransforms[node.id] ?? previewTransform(node, viewTime);
    const position = alignment?.positions.get(node.id);
    return position ? {...base,...position} : base;
  };

  const beginDrag = (event: React.PointerEvent<HTMLButtonElement>, node: CanvasNode) => {
    if (selecting || event.button !== 0 || drag.current || gesturePending.current) return;
    selectNode(node);
    if (!viewCamera.camera) { setGestureStatus("Camera preview unavailable: " + viewCamera.issue); return; }
    if (scenePositionLocked || node.property_locks.includes("position")) return;
    if (alignment?.tracks.has(node.id)) {
      setGestureStatus("This follower inherits its target's translation. Edit its saved terminal offset in the transform inspector.");
      return;
    }
    if (alignment?.positions.has(node.id)) {
      setGestureStatus("This object's position is resolved by saved alignments. Move its target or edit the relation instead.");
      return;
    }
    if (autoKeyPosition && alignment?.participants.has(node.id)) {
      setGestureStatus("Relation participants cannot be auto-keyed. Remove or revise the saved relation first.");
      return;
    }
    const exactAt = (node.id === selectedNode?.id ? exactMotionTime : null) ?? exactSceneTime;
    if (autoKeyPosition && exactSceneTimeIssue && !exactAt) {
      setGestureStatus(exactSceneTimeIssue);
      return;
    }
    setGestureStatus(null);
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      nodeId: node.id,
      clientX: event.clientX,
      clientY: event.clientY,
      // Freeze the entire gesture mode/time so a slider seek or toggled
      // checkbox while dragging cannot split the transaction.
      initial: autoKeyPosition ? stageTransform(node) : objectTransform(node),
      latest: null,
      source: { id: project.id, generation: project.generation,
        active_branch: project.active_branch, revision: project.revision },
      scope: creationScope,
      sceneId: scene.id,
      camera: { ...viewCamera.camera },
      // This callback retains the original App transaction source. A later
      // render must not authorize the gesture against its newer revision.
      commit: commitRequired,
      autoKey: autoKeyPosition,
      at: scenePlayhead,
      exactAt,
      interpolation: motionInterpolation,
    };
  };

  const moveDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (!sameProjectRevision(project, active.source) || scene.id !== active.sceneId) {
      cancelDrag("Canvas gesture canceled because the saved project changed. Review it before starting another gesture.");
      return;
    }
    const stage = event.currentTarget.closest(".canvas-stage") as HTMLElement | null;
    if (!stage) return;
    const width = Math.max(stage.clientWidth, 1);
    const height = Math.max(stage.clientHeight, 1);
    const delta = cameraPointerDelta(
      active.camera,
      event.clientX - active.clientX,
      event.clientY - active.clientY,
      width,
      height,
    );
    if (!delta) return;
    const next = {
      ...active.initial,
      x: active.initial.x + delta.x,
      y: active.initial.y + delta.y,
    };
    // Pointermove and pointerup can arrive before React renders the last
    // movement. Keep its exact coordinates in the gesture as well as the view.
    active.latest = next;
    setDraftTransforms((current) => ({ ...current, [active.nodeId]: next }));
  };

  const endDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (!sameProjectRevision(project, active.source) || scene.id !== active.sceneId) {
      cancelDrag("Canvas gesture canceled because the saved project changed. Review it before starting another gesture.");
      return;
    }
    drag.current = null;
    const next = active.latest;
    if (!next || (next.x === active.initial.x && next.y === active.initial.y)) {
      clearGesturePreview(active.nodeId);
      return;
    }
    gesturePending.current = true;
    void active.commit(active.autoKey ? {
      type: "set_canvas_position_keyframe",
      scene_id: active.sceneId,
      node_id: active.nodeId,
      at: active.exactAt ?? rationalSeconds(active.at),
      x: next.x,
      y: next.y,
      interpolation: active.interpolation,
    } : {
      type: "transform_canvas_node",
      scene_id: active.sceneId,
      node_id: active.nodeId,
      transform: next,
    }).then(saved => {
      if (!saved || visibleCreationScope.current !== active.scope) return;
      const reversible = saved.production_design?.patches?.some(record =>
        record.scene_id === active.sceneId && record.source_revision === active.source.revision
        && record.before.some(node => node.id === active.nodeId));
      if (!reversible) setGestureStatus("The change was saved outside the reversible history limit.");
    }).catch(reason => {
      if (visibleCreationScope.current === active.scope) {
        setGestureStatus("Canvas gesture result is unconfirmed. Reopen the project to inspect the saved state. "
          + (reason instanceof Error ? reason.message : String(reason)));
      }
    }).finally(() => {
      gesturePending.current = false;
      // A new gesture cannot start while this one is awaiting a result, so a
      // late response cannot erase a later gesture on the same object.
      if (visibleCreationScope.current === active.scope) clearGesturePreview(active.nodeId);
    });
  };

  const toggleLock = (property: NodeProperty) => {
    if (!selectedNode) return;
    void commit({
      type: "set_node_property_lock",
      scene_id: scene.id,
      node_id: selectedNode.id,
      property,
      locked: !selectedNode.property_locks.includes(property),
    });
  };

  const selectKeyframe = (keyframe: CanvasKeyframe) => {
    if (!selectedNode) return;
    const terminal = keyframe.at.num === scene.duration.num && keyframe.at.den === scene.duration.den;
    const target = terminal ? { value: playhead, at: exactPlayhead ?? null } : canvasProjectTime(scene, keyframe.at);
    focusKeyframeValue.current = terminal;
    setFrameChoice(null);
    setKeyframeSelection({ scope: creationScope, nodeId: selectedNode.id, at: keyframe.at, clock: target });
    setMotionProperty(keyframe.property);
    setMotionValue(keyframe.value);
    setMotionInterpolation(keyframe.interpolation);
    if (!terminal) onSeek(target.value, target.at);
  };

  const alignKeyframeTime = () => {
    if (!selectedNode || !profile || !framePlacement || framePlacement.aligned) return;
    retainMotionInput.current = Boolean(exactKeyTime);
    setKeyframeSelection(null);
    setFrameChoice({ scope: creationScope, nodeId: selectedNode.id, at: framePlacement.time, profileId: profile.id });
    const target = canvasProjectTime(scene, framePlacement.time);
    onSeek(target.value, target.at);
    motionValueInput.current?.focus({ preventScroll: true });
  };

  const commitKeyframe = async (event: MouseEvent<HTMLButtonElement>) => {
    if (!selectedNode || busy || scenePositionLocked || selectedNode.property_locks.includes(propertyLock(motionProperty))
      || ((editingSceneEndKey || editingFilmOpacityKey) && !savedMotionKey)
      || (editingFilmOpacityKey && motionValue !== 0 && motionValue !== 1)) return;
    if (exactSceneTimeIssue && !exactMotionTime) {
      setGestureStatus(exactSceneTimeIssue);
      return;
    }
    const change = {
      type: "set_canvas_keyframe",
      scene_id: scene.id,
      node_id: selectedNode.id,
      keyframe: {
        at: motionTime,
        property: motionProperty,
        value: motionValue,
        interpolation: editingSceneEndKey && savedMotionKey ? savedMotionKey.interpolation : motionInterpolation,
      },
    } as const;
    if (!editingFilmOpacityKey || !keyframeSelection) {
      await commit(change);
      return;
    }
    if (opacitySavePending.current) return;
    const selection = keyframeSelection;
    const trigger = event.currentTarget;
    opacitySavePending.current = true;
    setFilmOpacitySave({ kind: "pending", selection });
    try {
      const saved = await commitRequired(change);
      const key = saved?.scenes.find(item => item.id === scene.id)?.nodes.find(node => node.id === selectedNode.id)
        ?.keyframes.find(item => item.property === "opacity" && item.at.num === motionTime.num && item.at.den === motionTime.den);
      if (!saved || saved.revision !== project.revision + 1 || !key || key.value !== change.keyframe.value
        || key.interpolation !== change.keyframe.interpolation) {
        throw new Error("The response did not confirm this opacity key. Reopen the project to inspect the saved value.");
      }
      setFilmOpacitySave({ kind: "saved", selection, revision: saved.revision, trigger });
    } catch (reason) {
      setFilmOpacitySave({ kind: "error", selection,
        message: reason instanceof Error ? reason.message : String(reason) });
    } finally {
      opacitySavePending.current = false;
    }
  };

  const removeKeyframe = (at: RationalTime, property: MotionProperty) => {
    if (!selectedNode) return;
    void commit({
      type: "remove_canvas_keyframe",
      scene_id: scene.id,
      node_id: selectedNode.id,
      at,
      property,
    });
  };

  const openArrangement = () => {
    cancelDrag("Canvas gesture canceled before arranging saved frames.");
    setScopedToolMode("arrange");
    setScopedToolScope(creationScope);
  };
  const arrangingDisabled = busy || addBusy || gesturePending.current;
  const hasChangeHistory = project.production_design?.patches?.some(record => record.scene_id === scene.id);
  const objectGlyphs = { text: Type, shape: Diamond, rectangle: Square, circle: Circle, group: Folder, clip_group: Scan };
  const distilledInstance = selectedNode && project.production_design?.distillation_instances?.find(instance =>
    instance.scene_id === scene.id && instance.node_ids.includes(selectedNode.id));
  const distilledSource = distilledInstance && project.production_design?.distillations?.find(proposal =>
    proposal.input.id === distilledInstance.proposal_id);
  if (showArrangement) {
    const historyOnly = scopedToolMode === "history";
    const toolTitle = historyOnly ? "Canvas change history" : scopedToolMode === "motion" ? "Edit canvas animation" : "Arrange canvas objects";
    return <section className="production-workspace canvas-arrange-workspace" aria-label={historyOnly ? toolTitle : scopedToolMode === "motion" ? "Canvas animation workspace" : "Canvas arrangement workspace"}>
    <header><div><h2 ref={arrangementHeading} tabIndex={scopedToolMode !== "motion" ? -1 : undefined}>{toolTitle}</h2><span>{scene.name}</span></div>
      <button className="secondary-button" disabled={busy} onClick={() => {
        setSelection(null);
        setScopedToolScope(null);
        if (scopedToolMode !== "motion") requestAnimationFrame(() =>
          (historyOnly ? historyButton.current ?? canvasToolbar.current : arrangementButton.current)?.focus({ preventScroll: true }));
      }}>Back to object editing</button></header>
    <CreativePatchWorkbench project={project} scene={scene} commit={commitScoped} refreshProject={refreshScopedProject}
      busy={busy} playhead={playhead} onSeek={onSeek} displayProfile={profile} repairDraft={null}
      onDismissRepair={() => {}} initialNodeId={selectedNodeId} arrangementOpen={scopedToolMode==="arrange"} historyOnly={historyOnly}
      initialArrangementNodeIds={scopedToolMode === "arrange" ? arrangementNodeIds : undefined}
      selectionRequest={scopedToolMode==="motion" ? scopedSelectionRequest : undefined}/>
    </section>;
  }

  return (
    <div className="canvas-workspace" data-selecting={selecting || undefined} onKeyDown={event => {
      if (event.key === "Escape" && selecting) {
        event.preventDefault();
        event.stopPropagation();
        setSelection(null);
        selectionToggle.current?.focus();
        return;
      }
      if (event.key === "Escape" && drag.current) {
        event.preventDefault(); event.stopPropagation();
        cancelDrag("Canvas gesture canceled. The saved project is unchanged.");
        return;
      }
      if (event.code === "Space" && !event.ctrlKey && !event.metaKey && !event.altKey
        && event.target instanceof HTMLElement && event.target.closest("button, summary")) event.stopPropagation();
    }}>
      <header className="canvas-toolbar" ref={canvasToolbar} tabIndex={-1} data-scene-form-saved>
        <div>
          <strong>Canvas</strong>
          <span>{scene.name}</span>
        </div>
        <div className="canvas-toolbar-state">
          {visualSystemAction}
          {hasChangeHistory && <button type="button" className="icon-button" ref={historyButton}
            aria-label="Canvas change history" data-studio-tooltip="Canvas change history" disabled={arrangingDisabled}
            onClick={() => {
              cancelDrag("Canvas gesture canceled before opening change history.");
              setScopedToolMode("history");
              setScopedToolScope(creationScope);
            }}><Clock3 size={16} aria-hidden="true" /></button>}
          {onReturnToEvaluation && <button type="button" className="button compact" disabled={arrangingDisabled}
            onClick={onReturnToEvaluation}><ArrowLeft size={14} aria-hidden="true" /> Back to Creative evaluation</button>}
          {onReturnToComponent && <button type="button" className="button compact" disabled={arrangingDisabled}
            onClick={onReturnToComponent}><ArrowLeft size={14} aria-hidden="true" /> Back to Components</button>}
          {onReturnToStage && <button type="button" className="button compact" disabled={arrangingDisabled}
            onClick={onReturnToStage}><ArrowLeft size={14} aria-hidden="true" /> Back to ProductStage</button>}
          {onReturnToMeasured && <button type="button" className="button compact" disabled={arrangingDisabled}
            onClick={onReturnToMeasured}><ArrowLeft size={14} aria-hidden="true" /> Back to Measured data</button>}
          {onReturnToProcedural && <button type="button" className="button compact" disabled={arrangingDisabled}
            onClick={onReturnToProcedural}><ArrowLeft size={14} aria-hidden="true" /> Back to procedural field</button>}
          {onReturnToDistillation && <button type="button" className="button compact" disabled={arrangingDisabled}
            onClick={onReturnToDistillation}><ArrowLeft size={14} aria-hidden="true" /> Back to Distillation</button>}
          {onReturnToCombination && <button type="button" className="button compact"
            disabled={arrangingDisabled} onClick={onReturnToCombination}>
            <ArrowLeft size={14} aria-hidden="true" /> Back to combination
          </button>}
          {onReturnToReview && <button type="button" className="button compact"
            disabled={arrangingDisabled} onClick={onReturnToReview}>
            <ArrowLeft size={14} aria-hidden="true" /> Back to review
          </button>}
          {onReturnToComparison && <button type="button" className="button compact"
            disabled={arrangingDisabled} onClick={onReturnToComparison}>
            <ArrowLeft size={14} aria-hidden="true" /> Back to comparison
          </button>}
          {onReturnToRender && !savedOpacityRepair && <button type="button" className="button compact"
            disabled={arrangingDisabled} onClick={onReturnToRender}>
            <ArrowLeft size={14} aria-hidden="true" />Back to Render
          </button>}
          {!selecting && (scene.nodes.length === 0 ? (
            <button type="button" className="button button-primary canvas-first-text"
              disabled={sceneContentLocked || scenePositionLocked || addBusy}
              onClick={() => {
                canvasToolbar.current?.focus({ preventScroll: true });
                void addNode("text");
              }}>
              <Type size={15} aria-hidden="true" /> Add text
            </button>
          ) : (
            <button type="button" className="button compact" ref={arrangementButton}
              disabled={arrangingDisabled || scene.nodes.length < 2} onClick={openArrangement}>Arrange objects</button>
          ))}
          <label className="motion-playhead">
            <span className="scene-playhead-value">
              <span>{canvasPlayheadCopy.label}</span>
              <time dateTime={"PT" + sharedSceneTime + "S"}>{sharedSceneTime} s</time>
              {!editingSceneEndKey && <span>{canvasPlayheadCopy.duration(sceneEndTime)}</span>}
            </span>
            <input
              ref={scenePlayheadInput}
              aria-label={canvasPlayheadCopy.controlLabel}
              aria-valuetext={canvasPlayheadCopy.seconds(sharedSceneTime)}
              aria-description={canvasPlayheadCopy.controlHelp} data-studio-tooltip={canvasPlayheadCopy.controlHelp}
              type="range"
              min="0"
              max={Math.max(maxPlayhead, 0)}
              step="0.001"
              value={sharedScenePlayhead}
              onChange={(event) => seekSceneTime(numberValue(event.target.value, 0))}
            />
          </label>
          {!selecting && <label className="canvas-auto-key" data-studio-tooltip="When enabled, dragging an object creates one atomic X/Y motion keyframe at the current scene-relative playhead instead of changing its base layout.">
            <input
              type="checkbox"
              aria-label="Auto-key position"
              checked={autoKeyPosition}
              disabled={scenePositionLocked}
              onChange={(event) => setAutoKeyPosition(event.target.checked)}
            />
            <span>{autoKeyPosition ? "KEYED POSITION" : "Auto-key X/Y"}</span>
          </label>}
        </div>
        {addError && <p className="production-error canvas-create-error" role="alert">{addError}</p>}
      </header>
      {craftContext && <CraftSourceBar context={craftContext} />}
      <div className="canvas-body">
        <section className="canvas-stage-shell" aria-label="Semantic canvas">
          {reviewFraming}
          <div className="canvas-stage-header">
            <div className="canvas-stage-meta">
              {editingSceneEndKey ? (
                <span className="scene-end-presentation">
                  <strong>{canvasPlayheadCopy.sceneEndPose}</strong>
                  <time dateTime={"PT" + sceneEndTime + "S"}>{sceneEndTime} s</time>
                </span>
              ) : selectedNode && !selecting ? (
                <>
                  <span className="canvas-preview-label">Design preview</span>
                  <span className="canvas-preview-selected">
                    <span className="sr-only">{canvasPreviewCopyEn.selectedLayer} </span>
                    <bdi>{selectedNode.name}</bdi>
                  </span>
                </>
              ) : <span>Design preview</span>}
              <span>{PROJECT_WIDTH} × {PROJECT_HEIGHT}</span>
              {viewCamera.sourceId && <span>Camera motion</span>}
            </div>
            {groupProjectionIssue && scene.nodes.some(node=>node.parent_id!==null || ["group","clip_group"].includes(node.kind)) &&
              <p className="production-error" role="status">{groupProjectionIssue}</p>}
            {alignment && alignment.participants.size > 0 && <p className={alignment.issue || deliveryAlignment?.issue ? "production-error" : "semantic-footnote"} role="status">
              {alignment.issue ? "Source relation unresolved: " + alignment.issue
                : deliveryAlignment?.issue ? "Selected delivery relation unresolved: " + deliveryAlignment.issue
                : alignment.tracks.size
                  ? "Follow translation is inherited during playback. Saved terminal poses and relation identities remain unchanged."
                  : "Static box alignment is resolved in the source preview. The selected delivery resolves the same relations at its own aspect."}
            </p>}
            {viewCamera.issue && <p className="production-error" role="alert">Camera preview unavailable: {viewCamera.issue}</p>}
            {captureSources.status === "loading" &&
              <p className="production-help" role="status">Loading original capture images…</p>}
            {captureSources.error && (
              <div>
                <p className="production-error" role="status">Original capture preview unavailable. {captureSources.error}</p>
                <button type="button" className="button compact" onClick={captureSources.retry}>Retry original images</button>
              </div>
            )}
          </div>
          <div className="canvas-stage-viewport">
          <div className="canvas-stage">
            {viewCamera.camera && !alignment?.issue && !groupProjectionIssue && <div className="canvas-source-study">
              <CompositionStudy nodes={scene.nodes.map(node => {
                const transform = stageTransform(node);
                return { ...node, ...transform,
                  opacity: node.id === selectedNode?.id && draftOpacity !== null ? draftOpacity : transform.opacity,
                  keyframes: ["group","clip_group"].includes(node.kind) ? node.keyframes : [], relations: [] };
              })}
                time={viewTime} camera={viewCamera.camera} imageSources={captureSources.images}
                background={canvasBackground(project.visual_language.palette)}
                ink={inheritedTextInk(project.visual_language.palette)} label="Editable Canvas source composition"/>
            </div>}
            <div className="canvas-safe-area" style={{ inset: (scene.camera.safe_margin * 100) + "%" }}>
              <span>SAFE</span>
            </div>
            <div className="canvas-camera-layer" data-testid="canvas-camera-layer" aria-hidden={!viewCamera.camera}
              data-camera-center-x={viewCamera.camera?.center_x} data-camera-center-y={viewCamera.camera?.center_y}
              data-camera-time={viewTime}
              style={{ transform: viewCamera.camera ? cameraLayerTransform(viewCamera.camera) : undefined,
                visibility: viewCamera.camera ? undefined : "hidden" }}>
              {scene.nodes.map((node) => {
              const transform = stageTransform(node);
              const clips = staticNativeGroupAncestors(node, scene)?.filter(parent => parent.kind === "clip_group") ?? [];
              const clipPath = rectangularAncestorClip(transform, clips.map(stageTransform));
              const positionLocked = scenePositionLocked || node.property_locks.includes("position");
              return (
                <button
                  type="button"
                  key={node.id}
                  aria-label={"Canvas object " + node.name}
                  data-studio-tooltip={node.name}
                  className={[
                    "canvas-object",
                    ["text","shape","rectangle","circle","group","clip_group"].includes(node.kind) ? "canvas-source-painted-object" : "",
                    node.kind === "text" ? "text-object" : "",
                    node.kind === "clip_group" ? "clip-group-object" : "",
                    isObjectSelected(node) ? "selected" : "",
                    positionLocked ? "locked" : "",
                  ].join(" ")}
                  style={{
                    left: ((transform.x / PROJECT_WIDTH) * 100) + "%",
                    top: ((transform.y / PROJECT_HEIGHT) * 100) + "%",
                    width: ((transform.width / PROJECT_WIDTH) * 100) + "%",
                    height: ((transform.height / PROJECT_HEIGHT) * 100) + "%",
                    opacity: node.id === selectedNode?.id && draftOpacity !== null ? 1 : transform.opacity,
                    transform: "rotate(" + transform.rotation_deg + "deg)",
                    zIndex: node.z_index + 2,
                    clipPath,
                  }}
                  data-node-id={node.id}
                  aria-pressed={selecting ? isObjectSelected(node) : undefined}
                  data-alignment-resolved={alignment?.positions.has(node.id) ? "true" : undefined}
                  data-follow-resolved={alignment?.tracks.has(node.id) ? "true" : undefined}
                  onPointerDown={(event) => beginDrag(event, node)}
                  onPointerMove={moveDrag}
                  onPointerUp={endDrag}
                  onPointerCancel={event => cancelDrag("Canvas gesture canceled. The saved project is unchanged.", event.pointerId)}
                  onLostPointerCapture={event => cancelDrag("Canvas gesture canceled when pointer capture ended. The saved project is unchanged.", event.pointerId)}
                  onClick={() => chooseObject(node)}
                >
                  <span className="canvas-object-label">{node.text || node.name}</span>
                  {positionLocked && <LockKeyhole className="canvas-object-lock" size={12} />}
                </button>
              );
              })}
            </div>
            {scene.nodes.length === 0 && (
              <div className="canvas-stage-empty">
                <CircleDashed size={25} />
                <strong>No objects</strong>
              </div>
            )}
          </div>
          </div>
        </section>

        <aside ref={objectTree} className="canvas-object-tree" aria-label="Canvas object tree">
          <div className="canvas-panel-heading">
            <strong>Objects</strong>
            {(selecting || scene.nodes.length > 1) && <button type="button" ref={selectionToggle}
              className="canvas-selection-toggle" aria-pressed={selecting}
              disabled={!selecting && (busy || addBusy || gesturePending.current)}
              onClick={() => {
                cancelDrag("Canvas gesture canceled before selecting objects.");
                setSelection(selecting ? null : { scope: creationScope, nodeIds: [] });
              }}>Select objects</button>}
          </div>
          {!selecting && <div className="canvas-create-row" aria-label="Create canvas object">
            {(Object.keys(objectGlyphs) as Array<keyof typeof objectGlyphs>).map((kind) => {
              const Glyph = objectGlyphs[kind];
              return <button
                type="button"
                className="canvas-create-button"
                key={kind}
                data-studio-tooltip={kind === "rectangle" ? "Create a filled rectangle without a stroke"
                  : kind === "circle" ? "Create a filled circle without a stroke" : undefined}
                disabled={sceneContentLocked || scenePositionLocked || addBusy}
                onClick={() => void addNode(kind)}
              >
                <Glyph size={14} aria-hidden="true" />
                <span>{kind.replace("_", " ")}</span>
              </button>;
            })}
            <button type="button" className="canvas-create-button canvas-label-tool" disabled={!selectedNode || sceneContentLocked || scenePositionLocked || addBusy}
              data-studio-tooltip="Create an editable label linked to the selected object" onClick={() => void addNode("context_label")}>
              <Tags size={14} aria-hidden="true" /> <span>context label</span>
            </button>
          </div>}
          {scene.nodes.length === 0 ? (
            <div className="canvas-empty-note">Add an object to start editing this scene.</div>
          ) : (
            <div className="canvas-tree-list">
              {nativeGroupTreeRows(scene).map(({ node, depth }) => {
                const Glyph = Object.hasOwn(objectGlyphs, node.kind)
                  ? objectGlyphs[node.kind as keyof typeof objectGlyphs]
                  : Square;
                return (
                  <button
                    type="button"
                    key={node.id}
                    className={"canvas-tree-row" + (isObjectSelected(node) ? " selected" : "")}
                    style={{ paddingInlineStart: 8 + Math.min(depth, 8) * 10 }}
                    aria-pressed={isObjectSelected(node)}
                    data-studio-tooltip={node.name + " (" + node.kind.replace("_", " ") + ")"}
                    data-node-id={node.id}
                    data-parent-id={node.parent_id ?? undefined}
                    data-tree-depth={depth}
                    draggable={assistantReferences}
                    onDragStart={assistantReferences ? event => writeAssistantReferenceDrag(event.dataTransfer, project, { sceneId: scene.id, nodeId: node.id }) : undefined}
                    onClick={() => chooseObject(node)}
                  >
                    <Glyph className="canvas-kind" size={15} aria-hidden="true" />
                    <span className="canvas-tree-name">{node.name}</span>
                    {node.property_locks.length > 0 && <LockKeyhole className="canvas-tree-lock" size={12} aria-label="Object has property locks" />}
                    {selecting && isObjectSelected(node) && <Check className="canvas-tree-check" size={14} aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          )}
          <div className="canvas-camera-summary">
            <Camera size={14} />
            <div>
              <strong>Camera</strong>
              <span>{scene.camera.zoom.toFixed(2)}×, {Math.round(scene.camera.safe_margin * 100)}% safe margin</span>
            </div>
          </div>
        </aside>

        <aside className="canvas-properties" aria-label="Canvas properties"
          onChangeCapture={() => { localInteractionVersion.current += 1; }}>
          <div className="canvas-panel-heading">{selecting ? "Selection" : "Object"}</div>
          <div className="canvas-property-scroll">
          {!selecting && distilledSource && distilledInstance && <section className="canvas-distillation-source" aria-label="Distilled component source">
            <strong>{distilledSource.input.label}</strong>
            <span>{project.scenes.find(item => item.id === distilledInstance.sample_scene_id)?.name ?? "Frozen variation"} (source r{distilledSource.input.source_revision})</span>
          </section>}
          {selecting && <div className="canvas-selection-summary">
            <strong role="status">{arrangementCount} {arrangementCount === 1 ? "object" : "objects"} selected</strong>
            {arrangementCount < 2 && <p>Choose at least two objects in the list or on the canvas.</p>}
            {arrangementCount === MAX_ARRANGEMENT_FRAMES && <p>Selection limit reached.</p>}
            <button type="button" className="button button-primary"
              disabled={arrangingDisabled || arrangementCount < 2} onClick={openArrangement}>Arrange selected</button>
          </div>}
          <div className="canvas-object-inspector" hidden={selecting}>
          {gestureStatus && <p className="canvas-empty-note" role="status" aria-live="polite">{gestureStatus}</p>}
          <CanvasRemovalRecovery project={project} sceneId={scene.id}/>
          {!selectedNode ? (
            <div className="canvas-empty-note">Select an object to view its properties.</div>
          ) : (
            <>
              <div className="canvas-selection-title">
                <div>
                  <strong>{selectedNode.name}</strong>
                  <span>{selectedNode.kind.replace("_", " ")}, layer {selectedNode.z_index}</span>
                </div>
                {selectedNode.property_locks.length > 0 && <span className="status-pill status-review">LOCKED FIELDS</span>}
              </div>

              <CanvasDraftInspector key={"canvas-draft:" + canvasDraftScope(project, scene.id, selectedNode.id)}
                project={project} scene={scene} node={selectedNode} commit={commitRequired}
                dragPreview={draftTransforms[selectedNode.id]} onOpacityPreview={setOpacityPreview}
                onOpenConceptLink={onOpenConceptLink ? () => onOpenConceptLink(selectedNode.id) : undefined}/>

              <section className="motion-editor" aria-label="Typed motion keyframes">
                <div className="motion-editor-heading">
                  <div>
                    <span className="field-label">Motion</span>
                    <strong>{selectedNode.keyframes.length} keyframe{selectedNode.keyframes.length === 1 ? "" : "s"}</strong>
                  </div>
                  <span className="mono" data-studio-tooltip={profile ? "Scene time for " + profile.name : undefined}>
                    {editingSceneEndKey && !editingFilmOpacityKey ? "Scene end" : profileRate && (framePlacement || editingFilmOpacityKey)
                      ? formatEditorTimecode(scenePlayhead, profileRate, timecodeMode) : scenePlayhead.toFixed(3) + " s"}
                  </span>
                </div>
                {profileRate && framePlacement && !framePlacement.aligned && (
                  <div className="motion-frame-alignment">
                    <span role="status">Between frames</span>
                    <button className="button compact" type="button" onClick={alignKeyframeTime}>
                      Use frame {formatFrameTimecode(framePlacement.index, profileRate, timecodeMode)}
                    </button>
                  </div>
                )}
                <details className="motion-keyframe-context" open={exactKeyTime !== null}>
                  <summary>Time precision</summary>
                  <p>Keyframe time {formatSceneKeyTime(motionTime)}</p>
                  {profile && <p>Preview profile {profile.name}</p>}
                </details>
                <div className="canvas-field-grid motion-fields">
                  <label>
                    <span>Property</span>
                    <select
                      aria-label="Motion property"
                      value={motionProperty}
                      onChange={(event) => {
                        if (editingFilmOpacityKey) setKeyframeSelection(null);
                        setMotionProperty(event.target.value as MotionProperty);
                      }}
                    >
                      {MOTION_PROPERTIES.filter(property => !editingSceneEndKey || selectedNode.keyframes.some(key =>
                        key.property === property && key.at.num === scene.duration.num && key.at.den === scene.duration.den)).map((property) =>
                        <option value={property} key={property}>{property.replace("_deg", "")}</option>)}
                    </select>
                  </label>
                  <label>
                    <span>{editingFilmOpacityKey ? "Opacity key value" : editingVisibilityKey ? "Scene-end visibility" : "Value"}</span>
                    {editingVisibilityKey ? (
                      <select ref={terminalOpacityInput} value={motionValue} disabled={opacitySaving}
                        onChange={(event) => {
                          if (editingFilmOpacityKey) setFilmOpacitySave(null);
                          setMotionValue(Number(event.target.value));
                        }}>
                        {savedPartialOpacity !== null && <option value={savedPartialOpacity} disabled>
                          {new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 3 }).format(savedPartialOpacity)} saved
                        </option>}
                        <option value={0}>{editingFilmOpacityKey ? "0% hidden" : "Hidden"}</option>
                        <option value={1}>{editingFilmOpacityKey ? "100% visible" : "Visible"}</option>
                      </select>
                    ) : (
                      <input
                        ref={motionValueInput}
                        aria-label="Motion keyframe value"
                        type="number"
                        step={motionProperty === "opacity" ? "any" : "1"}
                        min={motionProperty === "opacity" || motionProperty === "width" || motionProperty === "height" ? "0" : undefined}
                        max={motionProperty === "opacity" ? "1" : undefined}
                        value={motionValue}
                        onChange={(event) => setMotionValue(numberValue(event.target.value, motionValue))}
                      />
                    )}
                  </label>
                  {!editingSceneEndKey && <label className="motion-curve-field">
                    <span>Interpolation</span>
                    <select
                      aria-label="Motion interpolation"
                      value={motionInterpolation}
                      disabled={opacitySaving}
                      onChange={(event) => {
                        if (editingFilmOpacityKey) setFilmOpacitySave(null);
                        setMotionInterpolation(event.target.value as MotionInterpolation);
                      }}
                    >
                      <option value="linear">Linear</option>
                      <option value="ease_in_out">Ease in/out</option>
                      <option value="ease_out_cubic">Ease out cubic</option>
                      <option value="hold">Hold</option>
                    </select>
                  </label>}
                </div>
                <button
                  className="button full"
                  type="button"
                  disabled={(!editingFilmOpacityKey && busy) || scenePositionLocked
                    || ((editingSceneEndKey || editingFilmOpacityKey) && !savedMotionKey)
                    || (editingFilmOpacityKey && motionValue !== 0 && motionValue !== 1)
                    || selectedNode.property_locks.includes(propertyLock(motionProperty))}
                  aria-disabled={editingFilmOpacityKey && (busy || opacitySaving || !!savedOpacityRepair) || undefined}
                  onClick={event => {
                    if (!savedOpacityRepair) void commitKeyframe(event);
                  }}
                >
                  {opacitySaving ? "Saving opacity key" : editingFilmOpacityKey ? "Save opacity key"
                    : editingSceneEndKey ? "Save scene-end keyframe" : "Add or replace keyframe at playhead"}
                </button>
                {activeOpacitySave?.kind === "error" && <p className="production-error" role="alert">{activeOpacitySave.message}</p>}
                {savedOpacityRepair && <div className="canvas-opacity-save-result">
                  <p id={opacitySaveMessage} role="status">
                    <strong>Opacity key saved at r{savedOpacityRepair.revision}.</strong>
                    <span>Check Film again in Render.</span>
                  </p>
                  {onReturnToRender && <button ref={focusOpacityReturn} type="button" className="button"
                    aria-describedby={opacitySaveMessage} onClick={onReturnToRender}>Back to Render</button>}
                </div>}
                {(editingSceneEndKey || editingFilmOpacityKey) && (
                  <button className="button compact scene-end-return" type="button" onClick={returnToScenePlayhead}>
                    {canvasPlayheadCopy.backToPlayhead}
                  </button>
                )}
                <div className="motion-keyframe-list">
                  {selectedNode.keyframes.length === 0 ? (
                    <span className="canvas-empty-note">No authored motion on this object.</span>
                  ) : [...selectedNode.keyframes]
                    .sort((left, right) => seconds(left.at) - seconds(right.at) || left.property.localeCompare(right.property))
                    .map((keyframe) => (
                      <div className="motion-keyframe-row" key={keyframe.at.num + "/" + keyframe.at.den + ":" + keyframe.property}>
                        <button
                          type="button"
                          className="motion-keyframe-jump"
                          onClick={() => selectKeyframe(keyframe)}
                          aria-pressed={savedMotionKey === keyframe}
                          data-studio-tooltip={keyframe.at.num === scene.duration.num && keyframe.at.den === scene.duration.den
                            ? "Select scene-end keyframe" : "Select keyframe and move the playhead"}
                        >
                          <span className="mono">{seconds(keyframe.at).toFixed(3)}s</span>
                          <strong>{keyframe.property.replace("_deg", "")}</strong>
                          <span>{keyframe.value}, {keyframe.interpolation.replaceAll("_", " ")}</span>
                        </button>
                        <button
                          type="button"
                          className="icon-button"
                          aria-label={"Remove " + keyframe.property + " keyframe at " + seconds(keyframe.at).toFixed(3) + " seconds"}
                          disabled={scenePositionLocked || selectedNode.property_locks.includes(propertyLock(keyframe.property))}
                          onClick={() => removeKeyframe(keyframe.at, keyframe.property)}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                </div>
                <p className="inspector-note">
                  Editorial source preview. Native Film supports frame-aligned shape geometry, text translation, exact fades and their composition inside a static Clip. Preflight identifies unsupported curves.
                </p>
              </section>

              <section className="native-motion-authoring" aria-label="Native linear position motion">
                <div className="motion-editor-heading">
                  <strong>Frame-exact X/Y move</strong>
                </div>
                <p className="inspector-note">
                  Move from the start coordinates to the object's saved position. Studio saves four paired keys in one revision with the selected native easing.
                </p>
                <div className="canvas-field-grid motion-fields">
                  <label>
                    <span>Start X</span>
                    <input type="number" step="1" aria-label="Native move start X"
                      value={nativeStartX}
                      onChange={(event) =>
                        setNativeStartX(numberValue(event.target.value, nativeStartX))} />
                  </label>
                  <label>
                    <span>Start Y</span>
                    <input type="number" step="1" aria-label="Native move start Y"
                      value={nativeStartY}
                      onChange={(event) =>
                        setNativeStartY(numberValue(event.target.value, nativeStartY))} />
                  </label>
                  <label>
                    <span>End frame</span>
                    <input type="number" min="1" max="36000" step="1"
                      aria-label="Native move end frame"
                      value={nativeEndFrame}
                      onChange={(event) =>
                        setNativeEndFrame(numberValue(event.target.value, nativeEndFrame))} />
                  </label>
                  <label>
                    <span>Native curve</span>
                    <select aria-label="Native move easing" value={nativeMotionCurve}
                      onChange={event=>setNativeMotionCurve(event.target.value as "linear" | "ease_out_cubic")}>
                      <option value="linear">Linear</option>
                      <option value="ease_out_cubic">Cubic ease-out (exact)</option>
                    </select>
                  </label>
                </div>
                <div className="inspector-note">
                  {profile ? profile.name + " at " + profile.frame_rate.num + "/"
                    + profile.frame_rate.den + " fps. " + (Number.isFinite(nativeMoveTime)
                    ? "Ends at " + nativeMoveTime.toFixed(3) + " s." : "End frame unsupported.")
                    : "Select a saved delivery profile with a valid frame rate."}
                </div>
                <button className="button full" type="button"
                  aria-label={nativeMotionCurve==="linear"?"Create native linear move":"Create native ease-out cubic move"}
                  disabled={!nativeMoveAllowed}
                  onClick={() => {
                    if (!selectedNode || !profile || !nativeMoveAllowed) return;
                    void commit({
                      type: nativeMotionCurve==="linear"?"set_canvas_linear_position_motion":"set_canvas_out_cubic_position_motion",
                      scene_id: scene.id,
                      node_id: selectedNode.id,
                      deliverable_id: profile.id,
                      start_x: nativeStartX,
                      start_y: nativeStartY,
                      end_frame: nativeEndFrame,
                    });
                  }}>
                  {nativeMotionCurve==="linear"?"Create native linear move":"Create native ease-out cubic move"}
                </button>
                <p className="inspector-note">
                  Existing keys and locked positions are not overwritten. Editorial beats keep the scene clock.
                  Film preflight still verifies native framing.
                </p>
              </section>

              <NativePoseMotion key={"native-pose:" + canvasDraftScope(project, scene.id, selectedNode.id)}
                project={project} scene={scene} node={selectedNode} profile={profile} commit={commitRequired} />

              <div className="property-locks">
                <span className="field-label">Property locks</span>
                {(["position", "size", "rotation", "opacity", "text", "style", "parent", "order"] as NodeProperty[]).map((property) => {
                  const locked = selectedNode.property_locks.includes(property);
                  return (
                    <button type="button" className={"lock-toggle" + (locked ? " active" : "")} key={property} onClick={() => toggleLock(property)}>
                      {locked ? <LockKeyhole size={12} /> : <Unlock size={12} />}
                      <span>{property}</span>
                    </button>
                  );
                })}
              </div>

              <div className="camera-controls">
                <span className="field-label">Camera</span>
                {scene.renderer === "blender" && <p className="production-help">For static Blender source scenes, zoom and roll frame the original planes and shallow cylinders with an orthographic camera. The safe area is a guide, not baked geometry. Native inspection checks the saved scene and numeric precision before realization.</p>}
                {([
                  ["Center X", "center_x"],
                  ["Center Y", "center_y"],
                  ["Rotation", "rotation_deg"],
                ] as const).map(([label, property]) => (
                  <label key={property}>
                    <span>{label}</span>
                    <input type="number" step="1"
                      aria-label={"Camera " + label}
                      value={scene.camera[property]}
                      onChange={(event) => {
                        const value = numberValue(event.target.value, scene.camera[property]);
                        void commit({ type: "set_camera", scene_id: scene.id,
                          camera: { ...scene.camera, [property]: value } });
                      }} />
                  </label>
                ))}
                <label>
                  <span>Zoom</span>
                  <input
                    aria-label="Camera zoom"
                    type="number"
                    min="0.01"
                    max="100"
                    step="0.05"
                    value={scene.camera.zoom}
                    onChange={(event) => {
                      const zoom = numberValue(event.target.value, scene.camera.zoom);
                      void commit({ type: "set_camera", scene_id: scene.id, camera: { ...scene.camera, zoom } });
                    }}
                  />
                </label>
                <label>
                  <span>Safe area</span>
                  <input
                    aria-label="Camera safe area"
                    type="number"
                    min="0"
                    max="0.49"
                    step="0.01"
                    value={scene.camera.safe_margin}
                    onChange={(event) => {
                      const safe_margin = numberValue(event.target.value, scene.camera.safe_margin);
                      void commit({ type: "set_camera", scene_id: scene.id, camera: { ...scene.camera, safe_margin } });
                    }}
                  />
                </label>
              </div>

            </>
          )}
          <TypographySafetyReview
            project={project} scene={scene} profile={profile}
            sceneTime={scenePlayhead} onSelectNode={selectNode}
          />
          </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
