import {
  BUNDLE_IMPORT_PREFIX, readBundleImports, importBundleWithRetainedPlan, PortableImportSourceChanged,
  recoverRetainedBundleImport, discardBundleImportCopy, type BundleImportCopy,
} from "./projectBundleImport";
import CommandPalette, { type EditorCommand } from "./CommandPalette";
import AudioReviewTransport from "./AudioReviewTransport";
import OriginalAssetPreviewButton from "./OriginalAssetPreview";
import { audioReviewScope, audioSampleToProject, buildAudioReviewClock, type AudioReviewActions, type AudioReviewRequest } from "./audioReviewClock";
import { assertPortableExportReceipt, inspectPortableMaterials, rendererLabels } from "./portableMaterialReport";
import { clearPortableExportRecovery, PortableExportNotStartedError, portableExportRecoveryKey,
  readPortableExportRecovery, retainPortableExport,
  type PortableExportRecovery } from "./portableExportRecovery";
import SceneInspector from "./SceneInspector";
import { sceneOrderChanges, StoryboardOrderImpact, type SceneOrderChange } from "./StoryboardOrderImpact";
import SceneBeatTimelineEditor from "./SceneBeatTimelineEditor";
import { addTimelineTime, formatBeatTime, subtractTimelineTime } from "./sceneBeatTiming";
import { compareBeatTimelineTime } from "./sceneBeatTimeline";
import { isPaletteShortcut } from "./editorCommandSearch";
import { timelineSelectionScope, type TimelineSelection, type TimelineEditorRequest } from "./timelineSelection";
import Timeline from "./Timeline";
import { projectTimelineDuration, stepTimelineFrame, timelineSceneAt } from "./timelineNavigation";
import ProductionDesignWorkspace from "./ProductionDesignWorkspace";
import HyperframesSourceWorkbench from "./HyperframesSourceWorkbench";
import type { NativeSourceSaveRequest } from "./NativeSourceWorkbench";
import { graphReviewAnchor, graphSame, type SemanticGraphChange } from "./semanticGraph";
import { readSemanticGraphContext, readSemanticGraphOperationRecovery } from "./semanticGraphService";
import ProgramDesignStudy, { hasEditableProgramDesign } from "./ProgramDesignStudy";
import {
  Activity,
  AlignLeft,
  AudioLines,
  Box,
  Boxes,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  CircleDashed,
  Clock3,
  Columns3,
  FileOutput,
  Film,
  GitBranch,
  Layers3,
  LockKeyhole,
  MessageSquareText,
  Moon,
  MoreHorizontal,
  MoveRight,
  PanelLeftClose,
  Pause,
  Play,
  Plus,
  RefreshCw,
  SkipBack,
  SkipForward,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Type,
  Wand2,
  WifiOff,
  Workflow,
  X,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { compareDecimalRevision, ProjectMutationGate, ProjectReadSupersededError } from "./projectMutation";
import { PortableImportRequirements, ProjectLibraryDialog } from "./ProjectLibraryDialog";
import ProjectProjectionWorkspace from "./ProjectProjectionWorkspace";
import {
  openSavedProjectView, projectViewId, projectViewRevision,
  type ProjectOpenMode, type StudioProjectView,
} from "./projectProjection";
import FileImportRecovery, { type FileImportConfirmation } from "./FileImportRecovery";
import { removeFileImport, type RetainedFileImport } from "./fileImport";
import {
  forgetProjectSelection, listProjectLibrary,
  readProjectSelection, rememberOpenedProject, type ProjectSelectionRead,
  createProjectWithRetainedIntent, discardProjectCreationCopy, readProjectCreations,
  recoverRetainedProjectCreation, PROJECT_CREATION_PREFIX, type ProjectCreationCopy,
} from "./projectLibrary";
import {
  applyChange,
  applyLocalProposalRound,
  bootstrap,
  projectHistory,
  exportNativeCapsuleSource,
  exportProjectBundle,
  importAssetFile,
  importNativeCapsuleSourceFile,
  importProjectBundle,
  importVoiceFile,
  recoverOriginalFileImport,
  chooseBundleExportDestination,
  choosePortableProjectSource,
  verifyProjectBundleExport,
  inspectProjectBundle,
  type PortableProjectSourceKind,
  renderMotionCanvasWindow,
  savedNativeWindowFilmOptions,
} from "./api";
import AudioWorkspace from "./AudioWorkspace";
import type { CraftAudioTarget } from "./craftLibrary";
import CanvasWorkspace from "./CanvasWorkspace";
import DependenciesWorkspace from "./DependenciesWorkspace";
import DeliveryProfiles from "./DeliveryProfiles";
import type { DeliveryProjectState } from "./deliveryProfileDraft";
import OtioCutReviewWorkbench from "./OtioCutReviewWorkbench";
import FontPortableCopyEditor from "./FontPortableCopyEditor";
import IntegrationsWorkspace from "./IntegrationsWorkspace";
import ProductionJobsWorkspace from "./ProductionJobs";
import NativeAvReview from "./NativeAvReview";
import NativeFrameStage from "./NativeFrameStage";
import RetainedPreviewFrame from "./RetainedPreviewFrame";
import { readStoryboardPreviews, type RetainedPreviewFrame as StoryboardFrame } from "./previewRecovery";
import { previewRecoveryScope } from "./previewRecovery";
import { usePreviewRecovery } from "./usePreviewRecovery";
import { nativeFrameAtPlayhead } from "./nativeFrameSelection";
import {
  clearConfirmedNativeWindow, createNativeWindowIntent, markNativeWindowUncertain,
  nativeWindowCutRange, nativeWindowFrameAtPlayhead, nativeWindowIntentMatches,
  nativeWindowCarrySource, nativeWindowReuseToken, nativeWindowSceneBounds, nativeWindowRaster, parseNativeWindowRange, readNativeWindowUncertainties,
  NATIVE_WINDOW_UNCERTAINTY_PREFIX,
  type NativeWindowIntent, type NativeWindowReceipt, type NativeWindowUncertaintyClaim,
} from "./nativeWindowPreview";
import { editorialTimeForMasterMedia, programMasterAtPlayhead, type ProgramAvEvidence } from "./programMaster";
import { resolveSceneRenderReceipt } from "./renderReceipt";
import WorkflowWorkspace from "./WorkflowWorkspace";
import { RichAlternativesView, RichBriefView, RichNarrativeView, visibleProposalSets } from "./CreativeWorkspaces";
import { ChangesWorkspace, ReviewWorkspace } from "./HistoryWorkspaces";
import type {
  Bootstrap,
  StudioBootstrap,
  Change,
  PortableBundlePlan,
  MotionCanvasRenderEvidence,
  MotionCanvasFilmOptions,
  MltAvMasterEvidence,
  NativeMultisegmentAvMasterEvidence,
  MasterExportReceipt,
  Project,
  ProjectState,
  RationalTime,
  ReviewAnchor,
  Scene,
  SourceFrameWindow,
} from "./types";
import { seconds } from "./types";
import {
  DEFAULT_EDITOR_RATE,
  formatEditorTimecode as formatTime,
  supportsDropFrame,
  timebaseLabel,
  validEditorRate,
  type TimecodeMode,
} from "./timecode";

type Workspace =
  | "Brief"
  | "Narrative"
  | "Audio"
  | "Storyboard"
  | "Canvas"
  | "Production"
  | "Timeline"
  | "Jobs"
  | "Workflows"
  | "Integrations"
  | "Alternatives"
  | "Changes"
  | "Dependencies"
  | "Review"
  | "Deliver";

type Theme = "dark" | "light";

const THEME_STORAGE_KEY = "motionwright.theme";

function preferredTheme(): Theme {
  if (typeof window === "undefined") return "dark";
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "dark" || stored === "light") return stored;
  } catch {
    // Local storage may be unavailable in hardened or private WebViews.
  }
  return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

const workspaces: Array<{ name: Workspace; icon: typeof Film }> = [
  { name: "Brief", icon: AlignLeft },
  { name: "Narrative", icon: Type },
  { name: "Audio", icon: AudioLines },
  { name: "Storyboard", icon: Columns3 },
  { name: "Canvas", icon: Box },
  { name: "Production", icon: Layers3 },
  { name: "Timeline", icon: Film },
  { name: "Jobs", icon: Activity },
  { name: "Workflows", icon: Wand2 },
  { name: "Integrations", icon: Settings2 },
  { name: "Alternatives", icon: Sparkles },
  { name: "Changes", icon: GitBranch },
  { name: "Dependencies", icon: Workflow },
  { name: "Review", icon: MessageSquareText },
  { name: "Deliver", icon: FileOutput },
];


function stateLabel(state: ProjectState) {
  return state.toUpperCase();
}

function StatusPill({ state }: { state: ProjectState | Scene["status"] }) {
  const label = state.replace("_", " ").toUpperCase();
  return <span className={"status-pill status-" + state}>{label}</span>;
}

function IconButton({
  label,
  onClick,
  children,
  disabled = false,
}: {
  label: string;
  onClick?: () => void;
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      className="icon-button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      type="button"
    >
      {children}
    </button>
  );
}

interface NativeWindowEditorState {
  renderScale?: import("./types").NativeWindowScale;
  startRaw: string;
  endRaw: string;
  receipts: Partial<Record<import("./types").NativeWindowScale, NativeWindowReceipt>>;
  pending: NativeWindowIntent | null;
  error: string | null;
}
type NativeWindowEditors = Record<string, NativeWindowEditorState>;
type UpdateNativeWindowEditors = (update: (current: NativeWindowEditors) => NativeWindowEditors) => void;

export function PreviewSurface({
  scene,
  project,
  playhead,
  exactPlayhead,
  rate,
  mode,
  profile,
  renderEvidence,
  avEvidence,
  onInspectRender,
  onSeek,
  onPauseEditorial,
  editorialPlaying,
  editorialSeekSequence,
  desktopMode = false,
  windowEditors,
  onWindowEditors,
  onInspectWindow,
}: {
  scene: Scene | null;
  project: Project;
  playhead: number;
  exactPlayhead?: RationalTime | null;
  rate: RationalTime;
  mode: TimecodeMode;
  profile: Project["deliverables"][number] | null;
  renderEvidence: MotionCanvasRenderEvidence | null;
  avEvidence: ProgramAvEvidence | null;
  onInspectRender: () => void;
  onSeek: (seconds: number) => void;
  onPauseEditorial: () => void;
  editorialPlaying: boolean;
  editorialSeekSequence?: number;
  desktopMode?: boolean;
  windowEditors?: NativeWindowEditors;
  onWindowEditors?: UpdateNativeWindowEditors;
  onInspectWindow?: () => void;
}) {
  const receipt = resolveSceneRenderReceipt(project, scene, profile, renderEvidence);
  const nativeFrame = nativeFrameAtPlayhead(project, scene, profile, renderEvidence, playhead, exactPlayhead);
  const nativeAv = programMasterAtPlayhead(project, scene, profile, renderEvidence, avEvidence, playhead, exactPlayhead);
  const windowDraftKey = JSON.stringify([project.id, project.generation, project.active_branch, scene?.id, profile?.id]);
  let defaultBounds = { start: "", end: "" };
  let windowInputIssue: string | null = null;
  let windowOptions: MotionCanvasFilmOptions | null = null;
  let windowRange: SourceFrameWindow | null = null;
  let cutRange: { start: RationalTime; end: RationalTime } | null = null;
  if (scene && profile) {
    try {
      const fps = { num: Number(profile.frame_rate.num), den: Number(profile.frame_rate.den) };
      const bounds = nativeWindowSceneBounds(scene, fps);
      defaultBounds = { start: String(bounds.start), end: String(Math.min(bounds.end, bounds.start + 30, 1_080_000)) };
    } catch (reason) { windowInputIssue = reason instanceof Error ? reason.message : "The saved source window is unavailable."; }
  }
  const windowEditor: NativeWindowEditorState = windowEditors?.[windowDraftKey]
    ?? { startRaw: defaultBounds.start, endRaw: defaultBounds.end, receipts: {}, pending: null, error: null };
  const windowScale = windowEditor.renderScale ?? "full";
  const selectedWindowReceipt = windowEditor.receipts[windowScale];
  if (scene && profile && !windowInputIssue) {
    try {
      nativeWindowRaster(profile, windowScale);
      windowOptions = savedNativeWindowFilmOptions(project, profile.id);
      windowRange = parseNativeWindowRange(scene, windowOptions.frame_rate, windowEditor.startRaw, windowEditor.endRaw);
      cutRange = nativeWindowCutRange(project, scene, profile, windowRange, windowOptions.frame_rate);
    } catch (reason) { windowInputIssue = reason instanceof Error ? reason.message : "The saved window intent is incomplete."; }
  }
  const [windowStorageVersion, setWindowStorageVersion] = useState(0);
  useEffect(() => {
    if (!desktopMode || !onWindowEditors) return;
    const changed = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(NATIVE_WINDOW_UNCERTAINTY_PREFIX)) setWindowStorageVersion(value => value + 1);
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [desktopMode, onWindowEditors]);
  const { unresolvedWindows, windowCopyIssue } = useMemo(() => {
    try { return { unresolvedWindows: desktopMode && onWindowEditors ? readNativeWindowUncertainties(window.localStorage, project) : [], windowCopyIssue: null }; }
    catch (reason) { return { unresolvedWindows: [], windowCopyIssue: reason instanceof Error ? reason.message : "The original window outcome copy is unavailable." }; }
  }, [desktopMode, onWindowEditors, project, windowEditors, windowStorageVersion]);
  const currentWindowReceipt = scene && profile && windowRange && windowOptions && selectedWindowReceipt
    && nativeWindowIntentMatches(selectedWindowReceipt.intent, project, scene, profile, windowRange, windowOptions, windowScale)
    ? selectedWindowReceipt : null;
  const previousWindowReceipt = !currentWindowReceipt && scene && profile && windowRange && windowOptions
    && selectedWindowReceipt && selectedWindowReceipt.intent.revision < project.revision
    && nativeWindowIntentMatches({ ...selectedWindowReceipt.intent, revision: project.revision },
      project, scene, profile, windowRange, windowOptions, windowScale)
    ? selectedWindowReceipt : null;
  const windowFrame = nativeWindowFrameAtPlayhead(project, scene, profile, currentWindowReceipt, playhead, exactPlayhead);
  const windowAuthorityKey = JSON.stringify(["window", project.id, project.generation, project.active_branch,
    project.revision, scene?.id, profile?.id, windowEditor.startRaw, windowEditor.endRaw, windowOptions, windowScale,
    currentWindowReceipt?.response.preview.token]);
  const windowDispatchContext = JSON.stringify([project.id, project.generation, project.active_branch,
    project.revision, scene?.id, profile?.id, windowEditor.startRaw, windowEditor.endRaw, windowOptions, windowScale]);
  const windowCurrent = useRef({ context: windowDispatchContext, epoch: 0, project, scene, profile, range: windowRange, options: windowOptions, scale: windowScale });
  if (windowCurrent.current.context !== windowDispatchContext) {
    windowCurrent.current = { context: windowDispatchContext, epoch: windowCurrent.current.epoch + 1,
      project, scene, profile, range: windowRange, options: windowOptions, scale: windowScale };
  } else {
    windowCurrent.current = { ...windowCurrent.current, project, scene, profile, range: windowRange, options: windowOptions, scale: windowScale };
  }
  const windowMounted = useRef(false);
  const windowDispatchBusy = useRef(false);
  useEffect(() => {
    windowMounted.current = true;
    return () => { windowMounted.current = false; windowCurrent.current.epoch++; };
  }, []);
  const anyWindowPending = Object.values(windowEditors ?? {}).some(value => value.pending?.project_id === project.id
    && value.pending.generation === project.generation && value.pending.revision === project.revision);
  const updateWindow = (key: string, initial: NativeWindowEditorState, update: (current: NativeWindowEditorState) => NativeWindowEditorState) => {
    onWindowEditors?.(current => ({ ...current, [key]: update(current[key] ?? initial) }));
  };
  const captureWindow = async (reuse: boolean) => {
    if (!desktopMode || !onWindowEditors || !scene || !profile || !windowRange || !windowOptions
        || anyWindowPending || windowDispatchBusy.current || (!reuse && (unresolvedWindows.length > 0 || windowCopyIssue))) return;
    const initial = windowEditor, key = windowDraftKey;
    const originalEpoch = windowCurrent.current.epoch;
    const originalContext = windowCurrent.current.context;
    let intent: NativeWindowIntent;
    try { intent = createNativeWindowIntent(project, scene, profile, windowRange, windowOptions, crypto.randomUUID(), null, windowScale); }
    catch (reason) {
      updateWindow(key, initial, value => ({ ...value, error: reason instanceof Error ? reason.message : "The saved window intent is invalid." }));
      return;
    }
    const carried = reuse ? nativeWindowCarrySource(intent, previousWindowReceipt) : null;
    const token = reuse ? carried?.token ?? nativeWindowReuseToken(intent, currentWindowReceipt) : null;
    if (reuse && !token) return;
    intent = { ...intent, reuse_token: token,
      ...(carried ? { carry_original_revision: carried.originalRevision } : {}) };
    let dispatched = false;
    let claim: NativeWindowUncertaintyClaim | null = null;
    const fresh = () => {
      const now = windowCurrent.current;
      return windowMounted.current && now.epoch === originalEpoch && now.context === originalContext
        && now.scene !== null && now.profile !== null && now.range !== null && now.options !== null
        && nativeWindowIntentMatches(intent, now.project, now.scene, now.profile, now.range, now.options, now.scale);
    };
    const beforeDispatch = () => {
      if (!fresh()) throw new Error("Window selection changed while preparing its grant; no native command was dispatched.");
      if (!reuse && readNativeWindowUncertainties(window.localStorage, project).length > 0) {
        throw new Error("An original window outcome is unresolved; this saved revision remains blocked.");
      }
    };
    windowDispatchBusy.current = true;
    updateWindow(key, initial, value => ({ ...value, pending: intent, error: null }));
    try {
      const result = await renderMotionCanvasWindow(project, intent, beforeDispatch, () => {
        if (!fresh()) throw new Error("The selected window changed before native dispatch.");
        if (!reuse) claim = markNativeWindowUncertain(window.localStorage, intent);
        dispatched = true;
      });
      let copyWarning: string | null = null;
      if (claim) {
        try { clearConfirmedNativeWindow(window.localStorage, claim); }
        catch (reason) { copyWarning = reason instanceof Error ? reason.message : "The completed window marker remains retained."; }
      }
      const canPublish = fresh();
      updateWindow(key, initial, value => value.pending?.request_id !== intent.request_id ? value : ({ ...value, pending: null,
        receipts: canPublish ? { ...value.receipts, [windowScale]: result } : value.receipts,
        error: canPublish ? copyWarning : "The original window completed for an earlier selection. Its pixels were not published; inspect the original operation in Jobs." }));
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "The native window request did not return a verified response.";
      updateWindow(key, initial, value => value.pending?.request_id !== intent.request_id ? value : ({ ...value, pending: null, error: !reuse && dispatched
        ? "Capture outcome UNKNOWN for original request " + intent.request_id + ". The intent is retained and this saved revision remains blocked. Jobs inspection does not clear the marker or recover a preview token. " + message
        : reuse ? "Original window reuse failed; no fallback capture was dispatched. " + message : message }));
    } finally { windowDispatchBusy.current = false; }
  };
  const authorityKey = JSON.stringify([project.id, project.generation, project.active_branch,
    project.revision, scene?.id, profile?.id, nativeFrame?.token, nativeAv?.exportToken]);
  // AV belongs to the whole admitted master, so its explicit choice must
  // survive scene/playhead changes. Capture authority stays scene-specific.
  const avAuthorityKey = JSON.stringify([project.id, project.generation, project.active_branch,
    project.revision, profile?.id, renderEvidence?.preview?.map(grant => grant.token), avEvidence?.export_token]);
  // Revisions preserve decoded pixels, while native reads still require an
  // explicit opt-in tied to the exact current authority. A restored local copy
  // is always historical, even when its source revision matches the project.
  const [choice, setChoice] = useState<{ source: "design" | "frames" | "window" | "av" | "recovery"; authority: string }>(
    { source: "recovery", authority: "" },
  );
  const selectPreviewSource = (source: typeof choice.source) => setChoice({
    source, authority: source === "av" ? avAuthorityKey : source === "window" ? windowAuthorityKey : authorityKey,
  });
  // A real authority change consumes the previous opt-in. Returning A -> B -> A
  // cannot resurrect it; moving between scenes of the same master can retain it.
  useEffect(() => {
    setChoice(previous => previous.authority === (previous.source === "av" ? avAuthorityKey : previous.source === "window" ? windowAuthorityKey : authorityKey)
      ? previous : { source: "recovery", authority: authorityKey });
  }, [avAuthorityKey, authorityKey, windowAuthorityKey]);
  const showingNative = choice.source === "frames" && choice.authority === authorityKey && nativeFrame !== null;
  const showingAv = choice.source === "av" && choice.authority === avAuthorityKey && nativeAv !== null;
  const showingWindow = choice.source === "window" && choice.authority === windowAuthorityKey && windowFrame !== null;
  const recovery = usePreviewRecovery(previewRecoveryScope(project, scene, profile), project.revision,
    showingWindow ? windowAuthorityKey : showingNative ? authorityKey : "");
  const showingHistorical = recovery.frame !== null && !showingNative && !showingWindow && !showingAv && choice.source !== "design";
  const relative = scene ? Math.max(0, Math.min(seconds(scene.duration), playhead - seconds(scene.start))) : 0;
  const hasProgramDesign = hasEditableProgramDesign(scene);

  return (
    <section className="preview-wrap" aria-label="Program preview" style={onWindowEditors ? { gridTemplateRows: "auto minmax(0, 1fr) auto" } : undefined}>
      <div className="preview-toolbar" style={onWindowEditors ? { flexWrap: "wrap", minHeight: 36 } : undefined}>
        <div className="preview-mode">
          <span className="preview-dot" />
          Program
          <span className="toolbar-divider" />
          <span className="muted">
            {showingAv ? (nativeAv?.reviewOnly ? "Original captioned MP4 · review only" : "Verified H.264/AAC master · decoded review") :
              showingWindow ? "Native window PNG · preview only · " + currentWindowReceipt!.response.window.validation.verdict :
              showingNative ? "Verified native PNG · sampled frames · draft" :
              showingHistorical ? "Retained historical preview · not current" :
              hasProgramDesign ? "Design representation · Canvas layout" :
              scene ? "Design representation · Semantic wireframe" : "Design representation"}
          </span>
          <span
            className="preview-revision"
            aria-label={showingHistorical
              ? `Retained preview source revision ${recovery.frame!.sourceRevision}; current project revision ${project.revision}; not current`
              : `Preview representation is based on project revision ${project.revision}`}
          >
            {showingHistorical ? `SOURCE r${recovery.frame!.sourceRevision} · NOT CURRENT` : `PROJECT r${project.revision}`}
          </span>
        </div>
        {receipt?.kind === "current" && (
          <button type="button" className={"button compact native-frame-toggle " + (showingNative ? "selected" : "")}
            disabled={!showingNative && nativeFrame === null}
            title={nativeFrame === null
              ? "No verified frame from this scene is available at the current playhead."
              : "Read-only sampled PNG preview. Does not alter project or certify live AV playback."}
            onClick={() => selectPreviewSource(showingNative ? "design" : "frames")}>
            {showingNative ? "Show design" : "Show native frames"}
          </button>
        )}
        {receipt?.kind === "current" && !nativeFrame && !showingAv && !showingWindow &&
          <span className="muted" role="status">No native frame for this scene at this playhead.</span>}
        {recovery.frame && <button type="button" className={"button compact native-frame-toggle " + (showingHistorical ? "selected" : "")}
          onClick={() => selectPreviewSource(showingHistorical ? "design" : "recovery")}>
          {showingHistorical ? "Show design" : "Show retained preview"}
        </button>}
        {nativeAv && (
          <button type="button" className={"button compact native-frame-toggle " + (showingAv ? "selected" : "")}
            title="Review the exact source-bound native H.264/AAC master. This is not a general media import."
            onClick={() => {
              onPauseEditorial();
              selectPreviewSource(showingAv ? "design" : "av");
            }}>
            {showingAv ? "Show design" : "Review final AV"}
          </button>
        )}
        {currentWindowReceipt && <button type="button" className={"button compact native-frame-toggle " + (showingWindow ? "selected" : "")}
          disabled={!showingWindow && windowFrame === null}
          title={windowFrame === null ? "The source playhead is outside this half-open window. No boundary frame will be substituted."
            : "Read original window PNGs. Partial coverage remains preview-only and cannot supply a master."}
          onClick={() => selectPreviewSource(showingWindow ? "design" : "window")}>
          {showingWindow ? "Show design" : "Show window frames"}
        </button>}
        <div className="timecode">{formatTime(playhead, rate, mode, exactPlayhead)}</div>
        {onWindowEditors && <details style={{ flex: "1 1 100%", minWidth: 0, paddingBottom: 6 }}>
          <summary>Native window preview</summary>
          <div role="region" aria-label="Native window controls" style={{ display: "grid", gap: 6, minWidth: 0, overflowWrap: "anywhere", paddingTop: 7 }}>
            <p style={{ margin: 0 }}>Preview a selected range from the saved source scene. This capture remains preview-only.</p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "end", minWidth: 0 }}>
              <label style={{ display: "grid", gap: 3, minWidth: 0 }}>Source window start frame
                <input aria-label="Source window start frame" type="text" inputMode="numeric" autoComplete="off" spellCheck={false}
                  style={{ width: "12ch", maxWidth: "100%" }} value={windowEditor.startRaw}
                  onChange={event => { const raw = event.target.value; updateWindow(windowDraftKey, windowEditor, value => ({ ...value, startRaw: raw, error: null })); }} />
              </label>
              <label style={{ display: "grid", gap: 3, minWidth: 0 }}>Source window end frame (exclusive)
                <input aria-label="Source window end frame (exclusive)" type="text" inputMode="numeric" autoComplete="off" spellCheck={false}
                  style={{ width: "12ch", maxWidth: "100%" }} value={windowEditor.endRaw}
                  onChange={event => { const raw = event.target.value; updateWindow(windowDraftKey, windowEditor, value => ({ ...value, endRaw: raw, error: null })); }} />
              </label>
              <label style={{ display: "grid", gap: 3, minWidth: 0 }}>Native preview resolution
                <select aria-label="Native preview resolution" value={windowScale} disabled={anyWindowPending}
                  onChange={event => { const scale = event.target.value as import("./types").NativeWindowScale;
                    updateWindow(windowDraftKey, windowEditor, value => ({ ...value, renderScale: scale, error: null })); }}>
                  <option value="full">Full raster</option>
                  <option value="half">Half raster (50%)</option>
                  <option value="quarter">Quarter raster (25%)</option>
                </select>
              </label>
              <button type="button" className="button compact" disabled={!desktopMode || !scene || !profile || !windowRange || !windowOptions
                || anyWindowPending || unresolvedWindows.length > 0 || windowCopyIssue !== null}
                onClick={() => { void captureWindow(false); }}>Capture native window</button>
              <button type="button" className="button compact" disabled={!desktopMode || (!currentWindowReceipt && !previousWindowReceipt) || anyWindowPending}
                onClick={() => { void captureWindow(true); }}>{previousWindowReceipt ? "Reuse unchanged window" : "Reuse original window"}</button>
              <button type="button" className="button compact" onClick={onInspectRender}>Inspect saved Film</button>
              {onInspectWindow && <button type="button" className="button compact" onClick={onInspectWindow}>Inspect original jobs</button>}
            </div>
            {!desktopMode && <p role="status" style={{ margin: 0 }}>Native window capture requires the installed desktop runtime.</p>}
            {windowInputIssue && <p role="status" style={{ margin: 0 }}>{windowInputIssue}</p>}
            {cutRange && windowRange && <p style={{ margin: 0 }} aria-label="Selected native window coordinates">
              Source frames {windowRange.start} to {windowRange.end} (end excluded); selected cut {formatTime(seconds(cutRange.start), rate, mode)} to {formatTime(seconds(cutRange.end), rate, mode)}.
              {profile && windowScale !== "full" && <span> Native preview raster {profile.width / (windowScale === "half" ? 2 : 4)} x {profile.height / (windowScale === "half" ? 2 : 4)}. Saved delivery resolution unchanged.</span>}
            </p>}
            {anyWindowPending && <p role="status" style={{ margin: 0 }}>Waiting for the original window request. No native request will be retried.</p>}
            {(windowCopyIssue || (unresolvedWindows.length > 0 && !anyWindowPending)) && <p role="alert" style={{ margin: 0 }}>
              {windowCopyIssue ?? "Capture outcome UNKNOWN for retained original request(s) " + unresolvedWindows.map(intent => intent.request_id).join(", ")
                + ". This saved revision remains blocked. Jobs can inspect original operations; it does not clear these markers or recover preview tokens."}
            </p>}
            {windowEditor.error && <p role="alert" style={{ margin: 0 }}>{windowEditor.error}</p>}
            {currentWindowReceipt && <div role="status" aria-label="Native window evidence" style={{ minWidth: 0 }}>
              <strong>WINDOW · {currentWindowReceipt.response.window.validation.verdict} · PREVIEW ONLY · NOT A MASTER</strong>
              {currentWindowReceipt.response.window.original_revision !== undefined &&
                <p style={{ margin: "4px 0 0" }}>Original PNGs from revision {currentWindowReceipt.response.window.original_revision}. Film inputs and raster matched the current revision.</p>}
              {currentWindowReceipt.response.window.raster && <p style={{ margin: "4px 0 0" }}>Provider-rendered {currentWindowReceipt.response.window.raster.scale} raster: {currentWindowReceipt.response.window.raster.width} x {currentWindowReceipt.response.window.raster.height}. Not full-resolution fidelity evidence.</p>}
              <p style={{ margin: "4px 0 0" }}>Source frames {currentWindowReceipt.response.window.source_window.start} to {currentWindowReceipt.response.window.source_window.end} (end excluded). Coverage {currentWindowReceipt.response.window.validation.native_frame_coverage}.</p>
              <details style={{ marginTop: 4, minWidth: 0 }}>
                <summary>Capture details</summary>
                {cutRange && <p style={{ margin: "4px 0 0" }}>Exact selected-cut seconds [{cutRange.start.num}/{cutRange.start.den}, {cutRange.end.num}/{cutRange.end.den}).</p>}
                <p style={{ margin: "4px 0 0" }}>Source [{currentWindowReceipt.response.window.source_window.start}, {currentWindowReceipt.response.window.source_window.end}); segment [{currentWindowReceipt.response.window.segment_window.start}, {currentWindowReceipt.response.window.segment_window.end}); original prefix [0, {currentWindowReceipt.response.window.original_prefix.end}); local PNG [0, {currentWindowReceipt.response.preview.frame_count}).</p>
                <p style={{ margin: "4px 0 0" }}>{currentWindowReceipt.response.window.cost.original_prefix_pngs} original prefix PNGs; {currentWindowReceipt.response.window.cost.selected_pngs} selected; {currentWindowReceipt.response.window.cost.reused_original_pngs} reused; {currentWindowReceipt.response.window.cost.start_calls_observed} fresh authenticated start calls. Internal simulation: not observed.</p>
                <p style={{ margin: "4px 0 0" }}>{currentWindowReceipt.response.window.cost.cached_png_bytes_returned} cached PNG bytes returned; {currentWindowReceipt.response.window.cost.cache_payload_bytes_admitted} cache payload bytes admitted. These are not physical disk-I/O counters.</p>
              </details>
              {!windowFrame && <p style={{ margin: "4px 0 0" }}>The source playhead is outside this window. No frame is current and no edge frame is substituted.</p>}
            </div>}
          </div>
        </details>}
      </div>
      <div className="preview-stage">
        <div className="safe-frame">
          <div className="frame-meta">
            <span>{showingHistorical ? recovery.frame!.sceneName : scene?.name ?? "No scene selected"}</span>
            <span>{scene ? rendererLabels[scene.renderer] : "—"}</span>
          </div>
          {scene ? (
            <>
              {!hasProgramDesign && <>
              <div className="preview-copy">
                <span className="scene-kicker">SCENE {project.scenes.indexOf(scene) + 1}</span>
                <h2>{scene.name}</h2>
                <p>{scene.objective || "No objective set."}</p>
              </div>
              <div className="semantic-diagram" aria-label="Semantic composition representation">
                <div className="semantic-node strong">Intent</div>
                <MoveRight size={16} aria-hidden="true" />
                <div className="semantic-node">Native SDK</div>
                <MoveRight size={16} aria-hidden="true" />
                <div className="semantic-node accent">{rendererLabels[scene.renderer]}</div>
              </div>
              </>}
              {hasProgramDesign && !showingNative && !showingWindow && !showingAv && !showingHistorical &&
                <ProgramDesignStudy project={project} scene={scene} playhead={playhead} exactPlayhead={exactPlayhead} profile={profile}/>}
              <div className="preview-progress" aria-hidden="true">
                <span
                  style={{
                    width: `${Math.max(4, (relative / Math.max(seconds(scene.duration), 1)) * 100)}%`,
                  }}
                />
              </div>
            </>
          ) : (
            <div className="empty-stage">
              <Film size={26} />
              <strong>Select a scene</strong>
              <span>Its semantic preview and revision state will appear here.</span>
            </div>
          )}
          {showingHistorical && recovery.frame && <RetainedPreviewFrame
            frame={recovery.frame} currentRevision={project.revision} confirmed={recovery.confirmed} />}
          {showingNative && nativeFrame && (
            <NativeFrameStage key={authorityKey}
              project={project} selection={nativeFrame} editorialPlaying={editorialPlaying}
              onDecoded={decoded => recovery.remember(decoded, authorityKey, scene?.name ?? "Scene")} />
          )}
          {showingWindow && windowFrame && currentWindowReceipt && (
            <NativeFrameStage key={windowAuthorityKey}
              project={project} selection={windowFrame} editorialPlaying={editorialPlaying}
              windowReceipt={currentWindowReceipt}
              onDecoded={decoded => recovery.remember(decoded, windowAuthorityKey, scene?.name ?? "Scene")} />
          )}
          {showingAv && nativeAv && (
            <NativeAvReview
              key={avAuthorityKey}
              embedded
              project={project}
              exportToken={nativeAv.exportToken}
              deliverableId={nativeAv.profileId}
              masterSha256={nativeAv.masterSha256}
              reviewOnly={nativeAv.reviewOnly}
              editorialPlaying={editorialPlaying}
              seekTimeSeconds={nativeAv.mediaTimeSeconds}
              editorialSeekSequence={editorialSeekSequence}
              onMediaPlay={onPauseEditorial}
              onMediaTime={(mediaTime) => {
                const editorial = editorialTimeForMasterMedia(project, nativeAv, mediaTime);
                if (editorial !== null) onSeek(editorial);
              }}
            />
          )}
        </div>
      </div>
      <footer className="preview-footer">
        <span>{profile ? "Delivery profile " + profile.width + " × " + profile.height : "No output profile selected"}</span>
        <span>{timebaseLabel(rate, mode)} · editorial display</span>
        {showingAv && nativeAv?.adjustedMediaFrameIndex !== undefined && <span role="status">
          This exact editorial seek uses original MP4 frame {nativeAv.adjustedMediaFrameIndex + 1}.
        </span>}
        <span className={"preview-evidence receipt-" + (receipt?.kind ?? "none")} aria-label="Scene native render receipt">
          {receipt?.kind === "current" ? (
            <>
              <CircleCheck size={13} aria-hidden="true" />
              Native segment receipt · {receipt.segment.frame_count} frames · r{receipt.revision} · metadata only
            </>
          ) : receipt?.kind === "stale" ? (
            <>
              <CircleDashed size={13} aria-hidden="true" />
              STALE receipt r{receipt.revision} · project is r{project.revision}
            </>
          ) : receipt?.kind === "other_profile" ? (
            <>
              <CircleDashed size={13} aria-hidden="true" />
              Receipt for {receipt.profileName} · different display profile
            </>
          ) : (
            <><CircleDashed size={13} aria-hidden="true" /> No {currentWindowReceipt ? "full " : ""}render evidence attached</>
          )}
        </span>
        {(receipt || showingHistorical) && (
          <button className="button compact" type="button" onClick={onInspectRender}>
            Inspect receipt in Deliver
          </button>
        )}
      </footer>
      {(recovery.frame || recovery.error) && <div className="preview-recovery-status" aria-label="Preview recovery status"
        style={{ padding: "0.6rem 1rem", borderTop: "1px solid var(--border)", fontSize: "0.78rem", lineHeight: 1.5 }}>
        {recovery.frame && <span role="status">{recovery.busy ? "Saving the decoded preview for reopening…"
          : recovery.confirmed ? "Recovery copy confirmed for reopening. It remains historical and cannot certify a current render."
          : recovery.owned.length > 0
            ? "Preview remains visible in memory; its recovery copy is not confirmed. An earlier saved copy is preserved."
            : "Preview remains visible in memory; its recovery copy is not confirmed. Retry recovery before closing Studio."}</span>}
        {recovery.error && <p role="alert">{recovery.error}</p>}
        {showingHistorical && <p>No current render is shown. Inspect its status in Deliver to request a new authorized render.</p>}
        {recovery.error && <button type="button" className="button compact" disabled={recovery.busy}
          onClick={recovery.retry}>Retry preview recovery</button>}
        {recovery.frame && recovery.confirmed && recovery.frame.writerId === recovery.writerId &&
          <button type="button" className="button compact" disabled={recovery.busy}
            onClick={() => void recovery.discard()}>Remove my retained preview</button>}
        {recovery.canDiscardEarlier && <button type="button" className="button compact" disabled={recovery.busy}
          onClick={() => void recovery.discardEarlier()}>Remove my earlier recovery copy</button>}
        {recovery.damagedOwned.length > 0 && <button type="button" className="button compact" disabled={recovery.busy}
          onClick={() => void recovery.discardDamaged()}>Remove my damaged recovery copy</button>}
      </div>}
    </section>
  );
}

function StoryboardSceneDetails({ scene, audio, proposalSets, onInspectAlternatives }: {
  scene: Scene;
  audio: Project["audio"];
  proposalSets: Project["proposal_sets"];
  onInspectAlternatives: () => void;
}) {
  const alternatives = useMemo(() => visibleProposalSets(proposalSets, scene)
    .find(({ set }) => set.scope.kind !== "project"), [proposalSets, scene]);
  const cues = useMemo(() => {
    try {
      const end = addTimelineTime(scene.start, scene.duration);
      return audio.cues
        .filter(cue => compareBeatTimelineTime(cue.at, scene.start) >= 0 && compareBeatTimelineTime(cue.at, end) < 0)
        .map(cue => ({ ...cue, sceneTime: subtractTimelineTime(cue.at, scene.start) }));
    } catch {
      return null;
    }
  }, [audio.cues, scene.start, scene.duration]);

  return <section className="story-scene-details" aria-label={"Scene details for " + scene.name}>
    <div>
      <h3>Beats</h3>
      {scene.beats.length ? <ul>{scene.beats.map(beat =>
        <li key={beat.id}>
          <div className="story-detail-title"><strong>{beat.label}</strong><span>{formatBeatTime(beat.start)} s</span></div>
          {beat.objective && <p>{beat.objective}</p>}
        </li>,
      )}</ul> : <p>No authored beats in this scene.</p>}
    </div>
    <div>
      <h3>Audio cues</h3>
      {cues === null ? <p>The saved scene range could not be read.</p>
        : cues.length ? <ul>{cues.map(cue =>
          <li key={cue.id} className="story-detail-title">
            <strong>{cue.label}</strong><span>{formatBeatTime(cue.sceneTime)} s</span>
          </li>,
        )}</ul> : <p>No audio cues within the saved scene range.</p>}
    </div>
    <div>
      <h3>Canvas objects</h3>
      {scene.nodes.length ? <ul>{scene.nodes.map(node =>
        <li key={node.id} className="story-detail-title"><strong>{node.name}</strong><span>{node.kind}</span></li>,
      )}</ul> : <p>No authored Canvas objects in this scene.</p>}
    </div>
    {alternatives && <div>
      <h3>Alternatives</h3>
      <ul>{alternatives.set.proposals.map(proposal =>
        <li className="story-detail-title" key={proposal.id}>
          <strong>{proposal.title}</strong>
          {alternatives.set.selected === proposal.id && <span>Selected for review</span>}
        </li>)}</ul>
      <button type="button" className="button compact" onClick={onInspectAlternatives}>Inspect scene alternatives</button>
    </div>}
  </section>;
}

function StoryboardView({
  project,
  selectedSceneId,
  onSelect,
  rate,
  mode,
  onEditTiming,
  onInspectAlternatives,
  profile,
  orderChanges,
}: {
  project: Project;
  selectedSceneId: string | null;
  onSelect: (id: string) => void;
  rate: RationalTime;
  mode: TimecodeMode;
  onEditTiming: () => void;
  onInspectAlternatives: () => void;
  profile: Project["deliverables"][number] | null;
  orderChanges: readonly SceneOrderChange[];
}) {
  const previewKey = JSON.stringify([project.id, project.generation, project.active_branch, project.revision, profile?.id]);
  const [retained, setRetained] = useState<{ key: string; frames: ReadonlyMap<string, StoryboardFrame> } | null>(null);
  useEffect(() => {
    if (!profile) return;
    let current = true;
    void readStoryboardPreviews(project, profile).then(
      frames => { if (current) setRetained({ key: previewKey, frames }); },
      () => { if (current) setRetained(null); },
    );
    return () => { current = false; };
  }, [previewKey, project, profile]);
  const frames = retained?.key === previewKey ? retained.frames : null;
  return (
    <div className="workspace-scroll storyboard-view">
      <header className="workspace-heading">
        <div>
          <h2>Storyboard</h2>
          <p>Persistent scene identity, timing and realization choice.</p>
        </div>
        <button className="secondary-button" disabled={!selectedSceneId} onClick={onEditTiming}>Edit beat timeline</button>
        <span className="count-label">{project.scenes.length} scenes</span>
      </header>
      <StoryboardOrderImpact project={project} changes={orderChanges} />
      <div className="storyboard-strip">
        {project.scenes.map((scene, index) => {
          const frame = frames?.get(scene.id);
          return <Fragment key={scene.id}>
            <button
              type="button"
              className={"story-card " + (scene.id === selectedSceneId ? "selected" : "")}
              aria-pressed={scene.id === selectedSceneId}
              onClick={() => onSelect(scene.id)}
            >
              <div className={frame ? "story-frame story-frame-with-preview" : "story-frame"}>
                <span>{String(index + 1).padStart(2, "0")}</span>
                {frame
                  ? <RetainedPreviewFrame frame={frame} currentRevision={project.revision} confirmed thumbnail />
                  : <div className="story-frame-mark" aria-hidden="true">{scene.name.slice(0, 1)}</div>}
              </div>
              <div className="story-copy">
                <div className="story-title-row">
                  <strong>{scene.name}</strong>
                  <StatusPill state={scene.status} />
                </div>
                <p>{scene.objective || "No objective yet."}</p>
                <div className="story-meta">
                  <span>{formatTime(seconds(scene.duration), rate, mode)}</span>
                  <span>{rendererLabels[scene.renderer]}</span>
                </div>
              </div>
            </button>
            {scene.id === selectedSceneId && <StoryboardSceneDetails scene={scene} audio={project.audio}
              proposalSets={project.proposal_sets} onInspectAlternatives={onInspectAlternatives} />}
          </Fragment>;
        })}
      </div>
    </div>
  );
}

function BriefView({
  project,
  commit,
}: {
  project: Project;
  commit: (change: Change) => Promise<void>;
}) {
  const [title, setTitle] = useState(project.title);
  useEffect(() => setTitle(project.title), [project.title]);
  const dirty = title.trim() !== project.title && title.trim().length > 0;

  return (
    <div className="workspace-scroll document-view">
      <header className="workspace-heading">
        <div>
          <h2>Project brief</h2>
          <p>Product truth and production constraints belong to the project, not to a prompt transcript.</p>
        </div>
        <StatusPill state={project.state} />
      </header>
      <div className="document-grid">
        <section className="document-main">
          <label className="field-label" htmlFor="project-title">Project title</label>
          <div className="inline-save-field">
            <input id="project-title" value={title} onChange={(event) => setTitle(event.target.value)} />
            <button
              type="button"
              className="button button-primary"
              disabled={!dirty}
              onClick={() => commit({ type: "rename_project", title: title.trim() })}
            >
              Save title
            </button>
          </div>

          <h3>Production objective</h3>
          <p className="long-copy">
            Build a maintainable audiovisual project where narrative, scene identity, renderer choice,
            review state and deliverables remain connected through repeated revisions.
          </p>

          <div className="brief-facts">
            <div><span>Project revision</span><strong>r{project.revision}</strong></div>
            <div><span>Generation</span><strong className="mono">{project.generation.slice(0, 8)}…</strong></div>
            <div><span>Active branch</span><strong>{project.branches.find((branch) => branch.id === project.active_branch)?.name ?? "Unknown"}</strong></div>
          </div>
        </section>
        <aside className="document-side">
          <h3>Constraints</h3>
          <ul className="constraint-list">
            <li><CircleCheck size={15} /> Native SDK transaction boundary</li>
            <li><CircleCheck size={15} /> Revision-safe mutations</li>
            <li><CircleCheck size={15} /> Human and agent share one project state</li>
            <li><CircleDashed size={15} /> Render evidence not attached in this project</li>
          </ul>
        </aside>
      </div>
    </div>
  );
}

function NarrativeView({
  scene,
  commit,
}: {
  scene: Scene | null;
  commit: (change: Change) => Promise<void>;
}) {
  const [objective, setObjective] = useState(scene?.objective ?? "");
  useEffect(() => setObjective(scene?.objective ?? ""), [scene?.id, scene?.objective]);

  if (!scene) {
    return <EmptyWorkspace icon={Type} title="Select a scene" body="Narrative editing is bound to persistent scene identity." />;
  }

  const dirty = objective !== scene.objective && objective.trim().length > 0;
  return (
    <div className="workspace-scroll narrative-view">
      <header className="workspace-heading">
        <div>
          <h2>Narrative</h2>
          <p>Edit purpose before realization. Renderer-specific details stay downstream.</p>
        </div>
        <StatusPill state={scene.status} />
      </header>
      <div className="narrative-sheet">
        <span className="sheet-label">Scene objective</span>
        <h3>{scene.name}</h3>
        <textarea
          value={objective}
          onChange={(event) => setObjective(event.target.value)}
          rows={7}
          aria-label="Scene objective"
        />
        <div className="sheet-actions">
          <span>{objective.length} / 4000</span>
          <button
            type="button"
            className="button button-primary"
            disabled={!dirty}
            onClick={() => commit({
              type: "update_scene_objective",
              scene_id: scene.id,
              objective: objective.trim(),
            })}
          >
            Commit objective
          </button>
        </div>
      </div>
    </div>
  );
}

function AlternativesView({ scene }: { scene: Scene | null }) {
  const [choice, setChoice] = useState<"A" | "B" | "C">("B");
  if (!scene) {
    return <EmptyWorkspace icon={Sparkles} title="No comparison target" body="Select a scene before generating or comparing structural alternatives." />;
  }
  const alternatives = [
    { id: "A" as const, title: "Direct proof", structure: "Problem → semantic control → persisted revision", note: "Fastest comprehension; low visual detour." },
    { id: "B" as const, title: "Contrast cut", structure: "Pixel fragility ↔ native semantics ↔ artifact truth", note: "Strongest mechanism contrast for this scene." },
    { id: "C" as const, title: "Artifact trail", structure: "Intent → graph → renderer → readback → revision", note: "Best provenance story; denser technical load." },
  ];
  return (
    <div className="workspace-scroll alternatives-view">
      <header className="workspace-heading">
        <div>
          <h2>Alternatives</h2>
          <p>Structural proposals are separate until explicitly selected. These are planning proposals, not rendered evidence.</p>
        </div>
        <span className="count-label">A / B / C synchronized</span>
      </header>
      <div className="alternatives-grid">
        {alternatives.map((alternative) => (
          <button
            type="button"
            key={alternative.id}
            className={"alternative " + (choice === alternative.id ? "selected" : "")}
            onClick={() => setChoice(alternative.id)}
          >
            <div className="alternative-head">
              <span className="alternative-id">{alternative.id}</span>
              {choice === alternative.id && <span className="selected-label">Selected for review</span>}
            </div>
            <h3>{alternative.title}</h3>
            <p className="alternative-structure">{alternative.structure}</p>
            <p>{alternative.note}</p>
          </button>
        ))}
      </div>
      <p className="honesty-note">
        Selection here is local comparison state. No project mutation is claimed until a change set is committed.
      </p>
    </div>
  );
}

function formatByteCount(value: string) {
  let bytes: bigint;
  try {
    bytes = BigInt(value);
  } catch {
    return value + " B";
  }
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let unit = 0;
  let display = bytes;
  while (display >= 1024n && unit < units.length - 1) {
    display /= 1024n;
    unit += 1;
  }
  return display.toString() + " " + units[unit];
}

function DeliverView({
  project,
  commit,
  commitAcknowledged,
  desktopMode,
  onImportBundle,
  retainedImportPending,
  onReviewRetainedImport,
  onOpenAudio,
  currentProjectState,
  renderEvidence,
  onRenderEvidence,
  avEvidence,
  onAvEvidence,
  multiAvEvidence,
  onMultiAvEvidence,
  exportEvidence,
  onExportEvidence,
}: {
  project: Project;
  commit: (change: Change) => Promise<void>;
  commitAcknowledged: (change: Change) => Promise<Project>;
  desktopMode: boolean;
  onImportBundle: (path: string, plan: PortableBundlePlan) => Promise<{ id: string; title: string; revision: string }>;
  retainedImportPending: boolean;
  onReviewRetainedImport: () => void;
  onOpenAudio: () => void;
  currentProjectState: () => DeliveryProjectState;
  renderEvidence: MotionCanvasRenderEvidence | null;
  onRenderEvidence: (evidence: MotionCanvasRenderEvidence) => void;
  avEvidence: MltAvMasterEvidence | null;
  onAvEvidence: (evidence: MltAvMasterEvidence) => void;
  multiAvEvidence: NativeMultisegmentAvMasterEvidence | null;
  onMultiAvEvidence: (evidence: NativeMultisegmentAvMasterEvidence) => void;
  exportEvidence: MasterExportReceipt | null;
  onExportEvidence: (receipt: MasterExportReceipt) => void;
}) {
  const [exportPath, setExportPath] = useState("");
  const [importPath, setImportPath] = useState("");
  const portableReport = inspectPortableMaterials(project);
  const [bundleInspection, setBundleInspection] = useState<{
    path: string;
    plan: PortableBundlePlan;
  } | null>(null);
  const bundlePlan = bundleInspection && bundleInspection.path === importPath.trim()
    ? bundleInspection.plan : null;
  const [portableBusy, setPortableBusy] = useState<"export" | "inspect" | "import" | "choose" | "choose_export" | "verify_export" | null>(null);
  const [portableStatus, setPortableStatus] = useState<string | null>(null);
  const [portableError, setPortableError] = useState<string | null>(null);

  const exportTurn = useRef(0);
  const exportRecoveryKey = portableExportRecoveryKey(project);
  const [exportRecovery, setExportRecovery] = useState<PortableExportRecovery>(() => desktopMode
    ? readPortableExportRecovery(exportRecoveryKey) : { kind: "empty" });
  useLayoutEffect(() => {
    const refresh = () => setExportRecovery(desktopMode
      ? readPortableExportRecovery(exportRecoveryKey) : { kind: "empty" });
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === exportRecoveryKey) refresh();
    };
    refresh();
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [desktopMode, exportRecoveryKey]);

  const destinationScope = JSON.stringify([desktopMode, project.id, project.generation, project.revision]);
  useLayoutEffect(() => {
    setPortableBusy(current => current === "choose_export" || current === "verify_export" || current === "export"
      ? null : current);
    return () => { exportTurn.current++; };
  }, [destinationScope]);

  const chooseExportDestination = async () => {
    if (!desktopMode || portableBusy !== null) return;
    const turn = ++exportTurn.current;
    setPortableBusy("choose_export");
    setPortableError(null);
    try {
      const path = await chooseBundleExportDestination(project, "portable_project");
      if (exportTurn.current === turn && path !== null && path !== exportPath) {
        setExportPath(path);
        setPortableStatus(null);
      }
    } catch (reason) {
      if (exportTurn.current === turn) {
        setPortableError(reason instanceof Error ? reason.message : String(reason));
      }
    } finally {
      if (exportTurn.current === turn) setPortableBusy(null);
    }
  };

  const verifyExistingExport = async (original?: Extract<PortableExportRecovery, { kind: "pending" }>) => {
    if (!desktopMode || portableBusy !== null) return;
    const turn = ++exportTurn.current;
    setPortableBusy("verify_export");
    setPortableError(null);
    try {
      const path = original?.attempt.path ?? await choosePortableProjectSource("folder");
      if (exportTurn.current !== turn || path === null) return;
      setPortableStatus(null);
      const result = await verifyProjectBundleExport(project, path);
      if (exportTurn.current !== turn) return;
      if (original) {
        if (result.revision !== original.attempt.revision) {
          throw new Error("This folder contains a different saved revision. The original export is still unconfirmed.");
        }
        clearPortableExportRecovery(exportRecoveryKey, original.raw);
        setExportRecovery(readPortableExportRecovery(exportRecoveryKey));
      }
      setPortableStatus(
        "Verified existing bundle against saved r" + result.revision + ". The saved project, journal and " +
        result.blob_count + " original CAS blobs (" + formatByteCount(result.total_blob_bytes) + ") match at " +
        result.destination + "." +
        (result.revision < project.revision ? " Current project r" + project.revision + " remains open." : ""),
      );
    } catch (reason) {
      if (exportTurn.current === turn) {
        setPortableError(reason instanceof Error ? reason.message : String(reason));
      }
    } finally {
      if (exportTurn.current === turn) setPortableBusy(null);
    }
  };

  const dismissExportRecovery = (raw: string) => {
    try {
      clearPortableExportRecovery(exportRecoveryKey, raw);
      setPortableError(null);
      setPortableStatus("Local recovery record removed.");
    } catch (reason) {
      setPortableError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setExportRecovery(readPortableExportRecovery(exportRecoveryKey));
    }
  };

  const chooseImportSource = async (kind: PortableProjectSourceKind) => {
    if (!desktopMode || portableBusy !== null) return;
    setPortableBusy("choose");
    setPortableError(null);
    try {
      const path = await choosePortableProjectSource(kind);
      if (path !== null && path !== importPath.trim()) {
        setImportPath(path);
        setBundleInspection(null);
        setPortableStatus(null);
      }
    } catch (reason) {
      setPortableError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPortableBusy(null);
    }
  };

  const inspectBundle = async () => {
    const path = importPath.trim();
    if (!desktopMode || !path) return;
    setPortableBusy("inspect");
    setBundleInspection(null);
    setPortableStatus(null);
    setPortableError(null);
    try {
      const plan = await inspectProjectBundle(path);
      setBundleInspection({ path, plan });
    } catch (reason) {
      setBundleInspection(null);
      setPortableError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPortableBusy(null);
    }
  };

  const exportBundle = async () => {
    const path = exportPath.trim();
    if (!desktopMode || portableBusy !== null || !path || portableReport.blocking.length > 0) return;
    const existing = readPortableExportRecovery(exportRecoveryKey);
    setExportRecovery(existing);
    if (existing.kind !== "empty") return;
    const turn = ++exportTurn.current;
    setPortableBusy("export");
    setPortableStatus(null);
    setPortableError(null);
    let attempted: string | null = null;
    try {
      const result = await exportProjectBundle(project, path, () => {
        if (exportTurn.current !== turn) {
          throw new Error("The project or delivery view changed before export. Choose the destination again.");
        }
        attempted = retainPortableExport(exportRecoveryKey, path, project.revision);
        setExportRecovery(readPortableExportRecovery(exportRecoveryKey));
      });
      assertPortableExportReceipt(portableReport, result);
      if (attempted !== null) clearPortableExportRecovery(exportRecoveryKey, attempted);
      if (exportTurn.current !== turn) return;
      setPortableStatus(
        "Portable bundle written to " + result.destination + ". Saved r" +
        portableReport.revision + " with " + result.blob_count + " original CAS blobs (" +
        formatByteCount(result.total_blob_bytes) + "). " +
        portableReport.saved_lock_count + " saved locks and " +
        portableReport.saved_measured_table_count + " measured tables remain in the project document." +
        (portableReport.external.length
          ? " " + portableReport.external.length + " external runtime, editor, extension, integration or font prerequisite(s) need review after import."
          : ""),
      );
    } catch (reason) {
      let message = reason instanceof Error ? reason.message : String(reason);
      if (attempted !== null && reason instanceof PortableExportNotStartedError) {
        try { clearPortableExportRecovery(exportRecoveryKey, attempted); }
        catch (error) { message = error instanceof Error ? error.message : String(error); }
      }
      if (exportTurn.current === turn) setPortableError(message);
    } finally {
      if (exportTurn.current === turn) {
        setExportRecovery(readPortableExportRecovery(exportRecoveryKey));
        setPortableBusy(null);
      }
    }
  };

  const importBundle = async () => {
    const inspected = bundleInspection;
    if (!desktopMode || retainedImportPending || !inspected || inspected.path !== importPath.trim()) return;
    setPortableBusy("import");
    setPortableStatus(null);
    setPortableError(null);
    try {
      const imported = await onImportBundle(inspected.path, inspected.plan);
      setPortableStatus(
        "Imported " + imported.title + " at revision " + imported.revision +
        " with a fresh execution generation.",
      );
      setBundleInspection(null);
    } catch (reason) {
      if (reason instanceof PortableImportSourceChanged) setBundleInspection(null);
      setPortableError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPortableBusy(null);
    }
  };

  return (
    <div className="workspace-scroll deliver-view">
      <header className="workspace-heading">
        <div>
          <h2>Deliver</h2>
          <p>Variant intent is versioned independently from renderer output.</p>
        </div>
        <span className="count-label">{project.deliverables.length} profiles</span>
      </header>

      <DeliveryProfiles project={project} commit={commit} commitRecipe={commitAcknowledged} desktopMode={desktopMode}
        onOpenAudio={onOpenAudio} currentProjectState={currentProjectState}
        renderEvidence={renderEvidence} onRenderEvidence={onRenderEvidence}
        avEvidence={avEvidence} onAvEvidence={onAvEvidence}
        multiAvEvidence={multiAvEvidence} onMultiAvEvidence={onMultiAvEvidence}
        exportEvidence={exportEvidence} onExportEvidence={onExportEvidence} />

      <OtioCutReviewWorkbench key={[project.id, project.generation, project.active_branch].join(":")}
        project={project} commit={commitAcknowledged} desktopMode={desktopMode} busy={portableBusy !== null}/>

      <HyperframesSourceWorkbench key={[project.id, project.generation, project.active_branch].join(":")}
        project={project} desktopMode={desktopMode}/>

      <section className="portable-project" aria-label="Portable project">
        <header className="portable-heading">
          <div>
            <strong>Portable project</strong>
            <span>Saved Project, revision journal and verified content-addressed sources. Installed runtimes, credentials and external font files are not bundled.</span>
          </div>
          <span className="status-pill status-current">PROJECT STATE + CAS</span>
        </header>

        <FontPortableCopyEditor project={project} commit={commitAcknowledged} busy={portableBusy !== null} desktopMode={desktopMode}/>

        <div className="portable-plan" aria-label="Portable original source coverage">
          <div><span>Source revision</span><strong className="mono">r{portableReport.revision}</strong></div>
          <div><span>Original CAS sources</span><strong>{portableReport.expected_unique_blob_count} unique blobs expected from {portableReport.asset_count} asset records</strong></div>
          <div><span>Saved content locks</span><strong>{portableReport.saved_lock_count} in the Project document</strong></div>
          <div><span>Measured tables</span><strong>{portableReport.saved_measured_table_count} authored records</strong></div>
          <div><span>Native capsules</span><strong>{portableReport.saved_native_capsule_count} digest-bound source records</strong></div>
        </div>
        {portableReport.blocking.length > 0 && (
          <div className="portable-message error" role="alert" aria-label="Portable export blocked by missing originals">
            <strong>Export blocked until original materials are resolved</strong>
            <span>The Store rejects assets without originals and fonts without an admitted original-copy declaration or cleared rights.</span>
            <ul>{portableReport.blocking.map(issue => (
              <li key={issue.kind + ":" + issue.id}>
                <strong>{issue.label}</strong> — {issue.reason}
              </li>
            ))}</ul>
          </div>
        )}
        {portableReport.external.length > 0 && (
          <details className="portable-operation" aria-label="Portable references not included">
            <summary>{portableReport.external.length} external dependencies are not contained in this bundle</summary>
            <ul>{portableReport.external.map(issue => (
              <li key={issue.kind + ":" + issue.id}>
                <strong>{issue.label}</strong> — {issue.reason}
              </li>
            ))}</ul>
          </details>
        )}
        <p className="portable-runtime-note">
          This inventory describes saved references, not a CAS integrity proof. Original bytes,
          font redistribution permissions, journal and locks are independently verified by
          Storage before publication. Installed renderer binaries, cloud accounts and
          external application licenses remain outside portable project bundles.
        </p>

        <div className="portable-operation">
          <div className="portable-operation-copy">
            <strong>Export active project</strong>
            <span>Creates a new directory and refuses to overwrite an existing destination.</span>
          </div>
          <label>
            <span className="field-label">Destination · absolute path</span>
            <input
              aria-label="Portable export path"
              value={exportPath}
              disabled={!desktopMode || portableBusy !== null}
              placeholder="/absolute/path/project.motionwright"
              onChange={(event) => setExportPath(event.target.value)}
            />
          </label>
          <div className="portable-actions">
            {desktopMode && (
              <button type="button" className="button" disabled={portableBusy !== null}
                onClick={() => void chooseExportDestination()}>Choose portable bundle destination</button>
            )}
            <button
              type="button"
              className="button button-primary"
              disabled={!desktopMode || !exportPath.trim() || portableBusy !== null
                || portableReport.blocking.length > 0 || exportRecovery.kind !== "empty"}
              onClick={() => void exportBundle()}
            >
              {portableBusy === "export" ? "Exporting…" : "Export bundle"}
            </button>
            {desktopMode && (
              <button type="button" className="button secondary" disabled={portableBusy !== null}
                onClick={() => void verifyExistingExport()}>
                {portableBusy === "verify_export" ? "Checking existing bundle…" : "Verify existing export"}
              </button>
            )}
          </div>
        </div>

        {desktopMode && exportRecovery.kind !== "empty" && (
          <section className="portable-operation" aria-label="Original portable export awaiting verification">
            {exportRecovery.kind === "pending" ? <>
              <p>Saved r{exportRecovery.attempt.revision} · <code>{exportRecovery.attempt.path}</code></p>
              <button type="button" className="button secondary" disabled={portableBusy !== null}
                onClick={() => void verifyExistingExport(exportRecovery)}>Verify original export</button>
            </> : <p>The local portable export recovery record is unreadable or unavailable.</p>}
            {exportRecovery.raw !== null && <details>
              <summary>Remove local recovery record</summary>
              <p>This removes the local record and unlocks the export controls.</p>
              <button type="button" className="button secondary" disabled={portableBusy !== null}
                onClick={() => dismissExportRecovery(exportRecovery.raw!)}>Remove recovery record</button>
            </details>}
          </section>
        )}

        <div className="portable-operation import-operation">
          <div className="portable-operation-copy">
            <strong>Inspect and import</strong>
            <span>Inspect a Motionwright folder or a Sequencewright archive (.json) before importing it.</span>
          </div>
          <label>
            <span className="field-label">Source · absolute path</span>
            <input
              aria-label="Portable import path"
              value={importPath}
              disabled={!desktopMode || portableBusy !== null}
              placeholder="/absolute/path/project.motionwright"
              onChange={(event) => {
                setImportPath(event.target.value);
                setBundleInspection(null);
                setPortableStatus(null);
              }}
            />
          </label>
          <div className="portable-actions portable-source-actions">
            {desktopMode && <>
              <button type="button" className="button" disabled={portableBusy !== null}
                onClick={() => void chooseImportSource("folder")}>Choose project folder</button>
              <button type="button" className="button" disabled={portableBusy !== null}
                onClick={() => void chooseImportSource("archive")}>Choose project archive</button>
            </>}
            <button
              type="button"
              className="button"
              disabled={!desktopMode || !importPath.trim() || portableBusy !== null}
              onClick={() => void inspectBundle()}
            >
              {portableBusy === "inspect" ? "Inspecting…" : "Inspect bundle"}
            </button>
            <button
              type="button"
              className="button button-primary"
              disabled={!desktopMode || retainedImportPending || !bundlePlan || portableBusy !== null}
              onClick={() => void importBundle()}
            >
              {portableBusy === "import" ? "Importing…" : "Import verified bundle"}
            </button>
          </div>
        </div>

        {!desktopMode && (
          <div className="portable-runtime-note">
            <CircleDashed size={15} />
            <span>Desktop filesystem capability is required. Browser demo mode never fabricates a portable bundle.</span>
          </div>
        )}

        {bundlePlan && (
          <div className="portable-plan" aria-label="Portable bundle preflight">
            <div><span>Project</span><strong>{bundlePlan.title}</strong></div>
            <div><span>Revision</span><strong className="mono">r{bundlePlan.revision}</strong></div>
            <div><span>Journal</span><strong>{bundlePlan.event_count} events</strong></div>
            <div><span>Original files</span><strong>{bundlePlan.blob_count} distinct {bundlePlan.blob_count === 1 ? "file" : "files"} · {formatByteCount(bundlePlan.total_blob_bytes)}</strong></div>
            <div><span>Authority</span><strong>{bundlePlan.migration_notes ? "New local project" : bundlePlan.rotates_generation ? "New generation on import" : "Unchanged"}</strong></div>
            {bundlePlan.migration_notes && <ul aria-label="Legacy archive migration notes">
              {bundlePlan.migration_notes.map(note => <li key={note}>{note}</li>)}
            </ul>}
          </div>
        )}

        {bundlePlan && <PortableImportRequirements plan={bundlePlan} />}

        {desktopMode && retainedImportPending && (
          <div className="portable-message portable-actions portable-source-actions">
            <span role="status">Check the retained import before importing another project.</span>
            <button type="button" className="button" disabled={portableBusy !== null}
              onClick={onReviewRetainedImport}>Review retained import</button>
          </div>
        )}
        {portableError && (
          <div className="portable-message error" role="alert">
            <strong>Portable operation blocked.</strong>
            <span>{portableError}</span>
          </div>
        )}
        {portableStatus && (
          <div className="portable-message success" role="status">
            <CircleCheck size={15} />
            <span>{portableStatus}</span>
          </div>
        )}
      </section>

      <div className="evidence-callout">
        <FileOutput size={18} />
        <div>
          <strong>No false media export</strong>
          <span>Render-profile export stays disabled until a real artifact is associated with the active revision. Portable project export is a separate, verified project-state operation.</span>
        </div>
      </div>
    </div>
  );
}

function EmptyWorkspace({
  icon: Icon,
  title,
  body,
}: {
  icon: typeof Film;
  title: string;
  body: string;
}) {
  return (
    <div className="empty-workspace">
      <Icon size={24} />
      <strong>{title}</strong>
      <span>{body}</span>
    </div>
  );
}

function ProjectRail({
  project,
  selectedSceneId,
  selectScene,
  commit,
  commitRequired,
  ingestAsset,
  desktopMode,
  collapsed,
  setCollapsed,
}: {
  project: Project;
  selectedSceneId: string | null;
  selectScene: (id: string) => void;
  commit: (change: Change) => Promise<void>;
  commitRequired: (change: Change) => Promise<void>;
  ingestAsset: (path: string) => Promise<void>;
  desktopMode: boolean;
  collapsed: boolean;
  setCollapsed: (value: boolean) => void;
}) {
  const [addingScene, setAddingScene] = useState(false);
  const [newName, setNewName] = useState("New scene");
  const [sceneBusy, setSceneBusy] = useState(false);
  const sceneSubmitting = useRef(false);
  const [sceneError, setSceneError] = useState<string | null>(null);
  const [addingAsset, setAddingAsset] = useState(false);
  const [assetPath, setAssetPath] = useState("");
  const [assetBusy, setAssetBusy] = useState(false);
  const [assetError, setAssetError] = useState<string | null>(null);

  if (collapsed) {
    return (
      <aside className="project-rail collapsed">
        <IconButton label="Open project rail" onClick={() => setCollapsed(false)}>
          <PanelLeftClose size={17} className="flip-x" />
        </IconButton>
        <span className="rail-count">{project.scenes.length}</span>
      </aside>
    );
  }

  const selectedIndex = project.scenes.findIndex((scene) => scene.id === selectedSceneId);
  return (
    <aside className="project-rail">
      <div className="rail-heading">
        <span>Project</span>
        <IconButton label="Collapse project rail" onClick={() => setCollapsed(true)}>
          <PanelLeftClose size={16} />
        </IconButton>
      </div>
      <div className="rail-search">
        <Search size={14} />
        <span>Find in project</span>
        <kbd>⌘K</kbd>
      </div>

      <div className="rail-section">
        <div className="rail-section-title">
          <span>Scenes</span>
          <button type="button" className="plain-icon" aria-label="Add scene" disabled={sceneBusy} onClick={() => { setAddingScene((value) => !value); setSceneError(null); }}>
            {addingScene ? <X size={14} /> : <Plus size={14} />}
          </button>
        </div>
        {addingScene && (
          <form
            className="add-scene-form"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!newName.trim() || sceneSubmitting.current) return;
              sceneSubmitting.current = true;
              setSceneBusy(true);
              setSceneError(null);
              try {
                await commitRequired({ type: "add_scene", name: newName.trim(), objective: "", duration_seconds: 6 });
                setAddingScene(false);
                setNewName("New scene");
              } catch (reason) {
                setSceneError(reason instanceof Error ? reason.message : String(reason));
              } finally {
                sceneSubmitting.current = false;
                setSceneBusy(false);
              }
            }}
          >
            <input value={newName} disabled={sceneBusy} onChange={(event) => setNewName(event.target.value)} aria-label="New scene name" />
            <button className="button button-primary compact" type="submit" disabled={sceneBusy || !newName.trim()}>
              {sceneBusy ? "Adding…" : "Add"}
            </button>
            {sceneError && <span className="asset-import-error" role="alert">{sceneError}</span>}
          </form>
        )}
        <div className="tree-list">
          {project.scenes.map((scene, index) => (
            <button
              key={scene.id}
              type="button"
              className={"tree-row " + (selectedSceneId === scene.id ? "selected" : "")}
              onClick={() => selectScene(scene.id)}
            >
              <span className="tree-index">{String(index + 1).padStart(2, "0")}</span>
              <span className="tree-name">{scene.name}</span>
              <span className={"scene-state-dot state-" + scene.status} />
            </button>
          ))}
        </div>
        {selectedSceneId && project.scenes.length > 1 && (
          <div className="rail-reorder">
            <span>Order</span>
            <IconButton
              label="Move selected scene earlier"
              disabled={selectedIndex <= 0}
              onClick={() => commit({ type: "move_scene", scene_id: selectedSceneId, to_index: selectedIndex - 1 })}
            >
              <ChevronUp size={14} />
            </IconButton>
            <IconButton
              label="Move selected scene later"
              disabled={selectedIndex < 0 || selectedIndex >= project.scenes.length - 1}
              onClick={() => commit({ type: "move_scene", scene_id: selectedSceneId, to_index: selectedIndex + 1 })}
            >
              <ChevronDown size={14} />
            </IconButton>
          </div>
        )}
      </div>

      <div className="rail-section">
        <div className="rail-section-title">
          <span>Assets</span>
          <div className="rail-section-actions">
            <span>{project.assets.length}</span>
            <button
              type="button"
              className="plain-icon"
              aria-label="Import local asset"
              disabled={!desktopMode}
              title={desktopMode ? "Import a local file into the content-addressed project store" : "Asset import requires the desktop runtime"}
              onClick={() => {
                setAddingAsset((value) => !value);
                setAssetError(null);
              }}
            >
              {addingAsset ? <X size={14} /> : <Plus size={14} />}
            </button>
          </div>
        </div>
        {addingAsset && (
          <form
            className="asset-import-form"
            onSubmit={async (event) => {
              event.preventDefault();
              const path = assetPath.trim();
              if (!path || assetBusy) return;
              setAssetBusy(true);
              setAssetError(null);
              try {
                await ingestAsset(path);
                setAssetPath("");
                setAddingAsset(false);
              } catch (reason) {
                setAssetError(reason instanceof Error ? reason.message : String(reason));
              } finally {
                setAssetBusy(false);
              }
            }}
          >
            <input
              aria-label="Local asset path"
              value={assetPath}
              disabled={assetBusy}
              placeholder="/absolute/path/to/asset"
              onChange={(event) => setAssetPath(event.target.value)}
            />
            <button
              className="button button-primary compact"
              type="submit"
              disabled={!assetPath.trim() || assetBusy}
            >
              {assetBusy ? "Importing…" : "Import"}
            </button>
            {assetError && <span className="asset-import-error" role="alert">{assetError}</span>}
          </form>
        )}
        <div className="asset-list">
          {project.assets.map((asset) => (
            <div className="asset-row" key={asset.id}>
              <Layers3 size={14} />
              <div className="asset-row-copy">
                <span>{asset.name}</span>
                <small>{asset.media_type}</small>
              </div>
              <OriginalAssetPreviewButton key={JSON.stringify([project.id,project.generation,project.revision,asset.id])}
                project={project} asset={asset} disabled={!desktopMode}/>
              <button
                type="button"
                className="plain-icon asset-remove"
                aria-label={"Remove asset " + asset.name}
                title="Remove project reference; immutable blob bytes are retained"
                onClick={() => void commit({ type: "remove_asset", asset_id: asset.id })}
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
        {!desktopMode && (
          <span className="rail-runtime-note">Local asset import is available in the desktop runtime.</span>
        )}
      </div>

      <div className="rail-section">
        <div className="rail-section-title"><span>Branches</span><span>{project.branches.length}</span></div>
        {project.branches.map((branch) => (
          <div className="asset-row" key={branch.id}>
            <GitBranch size={14} />
            <span>{branch.name}</span>
            {branch.id === project.active_branch && <span className="active-dot" />}
          </div>
        ))}
      </div>
    </aside>
  );
}


async function openCreatedProjectView(original: Project): Promise<StudioProjectView> {
  // The creation receipt identifies revision zero. Browse the current head
  // with the same size limits as a library open, including later saved edits.
  const view = await openSavedProjectView(original.id);
  const generation = view.kind === "full" ? view.boot.project.generation : view.head.identity.generation;
  if (projectViewId(view) !== original.id || generation !== original.generation) {
    throw new Error("The saved project belongs to a different creation generation. The creation record was retained.");
  }
  return view;
}

export default function App() {
  const [view, setView] = useState<StudioProjectView | null>(null);
  const viewRef = useRef<StudioProjectView | null>(view);
  const boot = view?.kind === "full" ? view.boot : null;
  const setBoot = useCallback((next: Bootstrap) => {
    const accepted: StudioProjectView = { kind: "full", boot: next };
    viewRef.current = accepted;
    setView(accepted);
  }, []);
  const [workspace, setWorkspace] = useState<Workspace>("Timeline");
  const [orderImpact, setOrderImpact] = useState<{ scope: string; revision: number; changes: SceneOrderChange[] } | null>(null);
  const [timelineEditorRequest, setTimelineEditorRequest] = useState<TimelineEditorRequest | null>(null);
  const [craftAudioRequest, setCraftAudioRequest] = useState<{scope:string;target:CraftAudioTarget}|null>(null);
  const consumeCraftAudioRequest = useCallback(() => setCraftAudioRequest(null), []);
  const [beatTimelineOpen,setBeatTimelineOpen]=useState(false);
  const timelineRequestSequence = useRef(0);
  const consumeTimelineEditorRequest = useCallback((nonce: number) => setTimelineEditorRequest(current => current?.nonce === nonce ? null : current), []);
  const [graphReviewSelection, setGraphReviewSelection] = useState<{ owner: string; resource: string } | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
  const [editorialClock, setEditorialClock] = useState<{ value: number; at: RationalTime | null }>({ value: 0, at: null });
  const { value: playhead, at: exactPlayhead } = editorialClock;
  const [editorialSeekSequence, setEditorialSeekSequence] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [audioReviewSession,setAudioReviewSession] = useState<{key:string;request:AudioReviewRequest}|null>(null);
  const [nativeRenderReceipt, setNativeRenderReceipt] = useState<MotionCanvasRenderEvidence | null>(null);
  const [nativeWindowEditors, setNativeWindowEditors] = useState<NativeWindowEditors>({});
  const [nativeAvReceipt, setNativeAvReceipt] = useState<MltAvMasterEvidence | null>(null);
  // Keep the original current-session multi-segment result across workspace
  // navigation. Project opens clear it; Deliver still checks its full scope.
  const [nativeMultiAvReceipt, setNativeMultiAvReceipt] = useState<NativeMultisegmentAvMasterEvidence | null>(null);
  const [nativeExportReceipt, setNativeExportReceipt] = useState<MasterExportReceipt | null>(null);
  const [timebaseProfileId, setTimebaseProfileId] = useState<string | null>(null);
  const [timecodeMode, setTimecodeMode] = useState<TimecodeMode>("ndf");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fileImportConfirmation, setFileImportConfirmation] = useState<FileImportConfirmation | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [theme, setTheme] = useState<Theme>(preferredTheme);
  const [online, setOnline] = useState(() => typeof navigator === "undefined" ? true : navigator.onLine);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const workspaceNavRef = useRef<HTMLElement>(null);
  const bootRef = useRef<Bootstrap | null>(boot);
  const mutationGate = useRef(new ProjectMutationGate());
  const currentProjectState = useCallback((): DeliveryProjectState => ({
    project: bootRef.current?.project ?? null,
    ...mutationGate.current.activity,
  }), []);

  const [bootReady, setBootReady] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [focusRetainedImports, setFocusRetainedImports] = useState(false);
  const [libraryNotice, setLibraryNotice] = useState<string | null>(null);
  const [creationCopies, setCreationCopies] = useState<ProjectCreationCopy[]>([]);
  const [creationLimited, setCreationLimited] = useState(false);
  const [creationError, setCreationError] = useState<string | null>(null);
  const [bundleCopies, setBundleCopies] = useState<BundleImportCopy[]>([]);
  const [bundleLimited, setBundleLimited] = useState(false);
  const [bundleError, setBundleError] = useState<string | null>(null);
  const shellSdkRef = useRef<Bootstrap["native_sdk"] | null>(null);
  const selectionRef = useRef<ProjectSelectionRead | null>(null);
  const desktopBridge = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

  const publishOpenedProject = useCallback((next: Project, nativeSdk: Bootstrap["native_sdk"]) => {
    const previous = bootRef.current?.project;
    const sameScope = previous?.id === next.id && previous.generation === next.generation;
    const value: Bootstrap = { project: next, native_sdk: nativeSdk };
    bootRef.current = value;
    shellSdkRef.current = nativeSdk;
    setBoot(value);
    setBootReady(true);
    setBootError(null);
    setSelectedSceneId(selected => sameScope && selected && next.scenes.some(scene => scene.id === selected)
      ? selected : next.scenes[0]?.id ?? null);
    setEditorialClock(clock => {
      const value = sameScope ? Math.min(clock.value, projectTimelineDuration(next)) : 0;
      const keepExact = sameScope && previous.active_branch === next.active_branch && clock.value === value;
      return { value, at: keepExact ? clock.at : null };
    });
    setPlaying(false);
    setTimebaseProfileId(selected => sameScope && next.deliverables.some(profile => profile.id === selected)
      ? selected : next.deliverables[0]?.id ?? null);
    if (!sameScope) setTimecodeMode("ndf");
    setNativeRenderReceipt(null);
    setNativeAvReceipt(null);
    setNativeMultiAvReceipt(null);
    setNativeExportReceipt(null);
  }, [setBoot]);

  const publishOpenedView = useCallback((next: StudioProjectView) => {
    if (next.kind === "full") {
      publishOpenedProject(next.boot.project, next.boot.native_sdk);
      return;
    }
    // A saved-page observation has no complete Project or editable branch.
    bootRef.current = null;
    viewRef.current = next;
    shellSdkRef.current = next.native_sdk;
    setView(next);
    setBootReady(true);
    setBootError(null);
    setSelectedSceneId(null);
    setPlaying(false);
    setPaletteOpen(false);
    setNativeRenderReceipt(null);
    setNativeAvReceipt(null);
    setNativeMultiAvReceipt(null);
    setNativeExportReceipt(null);
  }, [publishOpenedProject]);

  const rememberSelection = useCallback((opened: Pick<Project, "id">, before: ProjectSelectionRead) => {
    // Preference failure must never turn an admitted open into a reported
    // project failure or roll back the editor's real canonical snapshot.
    try {
      const result = rememberOpenedProject(opened, before);
      selectionRef.current = result.observed;
      setLibraryNotice(result.status === "saved" ? null
        : `The project is open. ${result.message ?? "The startup selection could not be remembered."}`);
    } catch (reason) {
      setLibraryNotice(`The project is open, but its startup selection could not be remembered. ${String(reason)}`);
    }
  }, []);

  const admitSavedView = useCallback(async (id: string, mode: ProjectOpenMode = "auto"): Promise<StudioProjectView> => {
    const source = viewRef.current;
    return mutationGate.current.readView({
      source: projectViewRevision(source),
      current: () => projectViewRevision(viewRef.current),
      requestedProjectId: id,
      load: () => openSavedProjectView(id, mode, sdk => {
        // Shell information is not project authority. Keep library creation
        // available when the selected saved identity cannot be opened.
        if (viewRef.current === source) shellSdkRef.current = sdk;
      }),
      view: projectViewRevision,
      publish: publishOpenedView,
      pending: setBusy,
    });
  }, [publishOpenedView]);

  const loadProject = useCallback(async () => {
    const openingFrom = viewRef.current;
    setBootError(null);
    const desktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
    // Preserve the explicitly labelled browser demo. Saved project reads have
    // no demo fallback and are exposed only when the desktop bridge exists.
    if (!desktop) {
      try {
        const value = await bootstrap();
        if (viewRef.current !== openingFrom) return;
        if (value.project) publishOpenedProject(value.project, value.native_sdk);
      } catch (reason) {
        if (viewRef.current === openingFrom) setBootError(reason instanceof Error ? reason.message : String(reason));
      }
      return;
    }
    const saved = readProjectSelection();
    selectionRef.current = saved;
    if (saved.status === "invalid" || saved.status === "unavailable") setLibraryNotice(saved.message);
    const requestedId = openingFrom ? projectViewId(openingFrom) : saved.status === "remembered" ? saved.projectId : null;
    try {
      if (requestedId !== null) {
        await admitSavedView(requestedId);
      } else {
        await mutationGate.current.readView<StudioBootstrap>({
          source: projectViewRevision(openingFrom),
          current: () => projectViewRevision(viewRef.current),
          requestedProjectId: null,
          load: () => bootstrap(null),
          view: () => null,
          publish: value => {
            shellSdkRef.current = value.native_sdk;
            setBootReady(true);
            setLibraryOpen(true);
          },
          pending: setBusy,
        });
      }
    } catch (reason) {
      if (reason instanceof ProjectReadSupersededError) return;
      if (viewRef.current === openingFrom) setBootError(reason instanceof Error ? reason.message : String(reason));
    }
  }, [admitSavedView, publishOpenedProject]);

  const openLibraryProject = useCallback(async (id: string, mode: ProjectOpenMode = "auto"): Promise<Pick<Project, "id">> => {
    const saved = readProjectSelection();
    const opened = await admitSavedView(id, mode);
    const identity = { id: projectViewId(opened) };
    rememberSelection(identity, saved);
    return identity;
  }, [admitSavedView, rememberSelection]);

  const readProjectedPage = useCallback(async <R,>(load: () => Promise<R>, publish: (result: R) => void): Promise<R> => {
    // Bind a page callback to its rendered view. A newer opening must not
    // silently give an older scene request another project's identity.
    const source = view;
    if (source?.kind !== "projection") throw new Error("The saved-page view is no longer active.");
    return mutationGate.current.readView({
      source: projectViewRevision(source),
      current: () => projectViewRevision(viewRef.current),
      requestedProjectId: source.head.identity.project_id,
      load,
      view: () => projectViewRevision(source),
      publish,
      pending: setBusy,
    });
  }, [view]);

  const refreshCreations = useCallback(() => {
    try {
      const value = readProjectCreations();
      setCreationCopies(value.copies); setCreationLimited(value.limited); setCreationError(null);
    } catch (reason) {
      setCreationError("Retained creation requests could not be read. Existing projects remain available. " + String(reason));
    }
  }, []);

  useEffect(() => {
    if (!desktopBridge) return;
    refreshCreations();
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(PROJECT_CREATION_PREFIX)) refreshCreations();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [desktopBridge, refreshCreations]);

  const finishObservedCreation = useCallback((copy: ProjectCreationCopy, warning: string | null) => {
    // Canonical admission has already succeeded. Preference/receipt cleanup
    // errors must not turn that successful operation into a reported failure.
    try { if (!warning) discardProjectCreationCopy(copy); }
    catch (reason) { warning = "The project is open; its local creation record was retained. " + String(reason); }
    if (warning) setLibraryNotice(previous => [previous, warning].filter(Boolean).join(" "));
  }, []);

  const createLibraryProject = useCallback(async (title: string, template?: "motion-study-v1"): Promise<Pick<Project, "id">> => {
    if (!(bootRef.current?.native_sdk ?? shellSdkRef.current)) {
      throw new Error("Studio information is not ready. Retry opening the library.");
    }
    const saved = readProjectSelection();
    const source = projectViewRevision(viewRef.current);
    try {
      const opened = await mutationGate.current.createView({
        source,
        current: () => projectViewRevision(viewRef.current),
        requestedProjectId: null,
        load: async () => {
          const { outcome, copy, warning } = await createProjectWithRetainedIntent(title, undefined, undefined, template);
          return { view: await openCreatedProjectView(outcome.project), copy, warning };
        },
        view: value => projectViewRevision(value.view),
        publish: value => publishOpenedView(value.view),
        pending: setBusy,
      });
      const identity = { id: projectViewId(opened.view) };
      rememberSelection(identity, saved);
      finishObservedCreation(opened.copy, opened.warning);
      return identity;
    } finally { refreshCreations(); }
  }, [publishOpenedView, rememberSelection, finishObservedCreation, refreshCreations]);

  const recoverLibraryCreation = useCallback(async (copy: ProjectCreationCopy): Promise<Pick<Project, "id"> | null> => {
    const source = projectViewRevision(viewRef.current);
    const saved = readProjectSelection();
    try {
      const observed = await recoverRetainedProjectCreation(copy);
      if (!observed.outcome) {
        setLibraryNotice(observed.warning);
        return null;
      }
      const original = observed.outcome.project;
      const opened = await mutationGate.current.readView({
        source, current: () => projectViewRevision(viewRef.current),
        requestedProjectId: original.id,
        load: () => openCreatedProjectView(original),
        view: projectViewRevision, publish: publishOpenedView, pending: setBusy,
      });
      const identity = { id: projectViewId(opened) };
      rememberSelection(identity, saved);
      finishObservedCreation(observed.copy, observed.warning);
      return identity;
    } finally { refreshCreations(); }
  }, [publishOpenedView, rememberSelection, finishObservedCreation, refreshCreations]);

  const discardLibraryCreation = useCallback((copy: ProjectCreationCopy) => {
    try { discardProjectCreationCopy(copy); }
    finally { refreshCreations(); }
  }, [refreshCreations]);

  const forgetRememberedSelection = useCallback(() => {
    const before = selectionRef.current ?? readProjectSelection();
    const result = forgetProjectSelection(before);
    selectionRef.current = result.observed;
    setLibraryNotice(result.status === "cleared" ? null : result.message);
  }, []);

  useEffect(() => {
    void loadProject();
  }, [loadProject]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Theme remains active for this session when persistence is unavailable.
    }
  }, [theme]);

  useEffect(() => {
    const markOnline = () => setOnline(true);
    const markOffline = () => setOnline(false);
    window.addEventListener("online", markOnline);
    window.addEventListener("offline", markOffline);
    return () => {
      window.removeEventListener("online", markOnline);
      window.removeEventListener("offline", markOffline);
    };
  }, []);

  const project = boot?.project ?? null;
  useEffect(() => {
    if(audioReviewSession && (!project || audioReviewSession.request.scope!==audioReviewScope(project))) {
      setAudioReviewSession(null);
      setError("Timeline audio review stopped because the saved project changed. Load the current source again.");
    }
  }, [project, audioReviewSession]);
  const selectedProfile = project?.deliverables.find((profile) => profile.id === timebaseProfileId)
    ?? project?.deliverables[0] ?? null;
  const timebaseRate = selectedProfile && validEditorRate(selectedProfile.frame_rate)
    ? selectedProfile.frame_rate : DEFAULT_EDITOR_RATE;
  // Rate alone does not select DF; operators must choose that display policy.
  const displayMode = supportsDropFrame(timebaseRate) ? timecodeMode : "ndf";
  const selectedScene = useMemo(
    () => project?.scenes.find((scene) => scene.id === selectedSceneId) ?? null,
    [project, selectedSceneId],
  );

  const selectScene = useCallback((id: string, seekToStart = true) => {
    setSelectedSceneId(id);
    if (!seekToStart) return;
    const scene = project?.scenes.find((candidate) => candidate.id === id);
    if (scene) {
      setEditorialSeekSequence(sequence => sequence + 1);
      setEditorialClock({ value: seconds(scene.start), at: scene.start });
    }
  }, [project]);

  // All visual workspaces seek the same project-global editorial clock.
  // A seek is a view operation, not a creative project mutation.
  const seekTo = useCallback((
    requestedSeconds: number, origin: "editorial" | "native-av" | "native-audio" = "editorial",
    exactAt: RationalTime | null = null,
  ) => {
    if (!project || !Number.isFinite(requestedSeconds)) return;
    if (origin === "editorial") setEditorialSeekSequence(sequence => sequence + 1);
    const next = Math.max(0, Math.min(projectTimelineDuration(project), requestedSeconds));
    setPlaying(false);
    const at = exactAt !== null && seconds(exactAt) === next ? exactAt : null;
    setEditorialClock({ value: next, at });
    const scene = timelineSceneAt(project, next, at);
    if (scene) setSelectedSceneId(scene.id);
  }, [project]);

  const stepFrame = useCallback((direction: -1 | 1) => {
    if (!project) return;
    setEditorialSeekSequence(sequence => sequence + 1);
    setPlaying(false);
    const next = stepTimelineFrame(project, editorialClock, timebaseRate, direction);
    setEditorialClock(next);
    const scene = timelineSceneAt(project, next.value, next.at);
    if (scene) setSelectedSceneId(scene.id);
  }, [editorialClock, project, timebaseRate.num, timebaseRate.den]);

  useEffect(() => {
    if (!playing || !project) return;
    const duration = projectTimelineDuration(project);
    const timer = window.setInterval(() => {
      setEditorialClock((current) => {
        const next = Math.min(duration, current.value + 0.1);
        const scene = timelineSceneAt(project, next);
        if (scene) setSelectedSceneId(scene.id);
        if (next >= duration) setPlaying(false);
        return { value: next, at: null };
      });
    }, 100);
    return () => window.clearInterval(timer);
  }, [playing, project]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (libraryOpen || !project || event.defaultPrevented || document.querySelector("dialog[open]")) return;
      if (isPaletteShortcut(event)) {
        event.preventDefault();
        event.stopPropagation();
        setPaletteOpen((open) => !open);
        return;
      }
      if (paletteOpen || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (
        target &&
        (target.isContentEditable ||
          target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }
      if (event.code === "Space") {
        // Native activation of the focused control owns Space. The transport
        // shortcut applies when focus is on the editorial surface itself.
        if (target?.closest("button, a[href], summary, [role='button'], [role='checkbox'], [role='switch'], [role='tab'], [role='menuitem']")) return;
        event.preventDefault();
        setPlaying((current) => !current);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        stepFrame(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        stepFrame(1);
      } else if (event.key.toLowerCase() === "k") {
        setPlaying(false);
      } else if (event.key.toLowerCase() === "l") {
        setPlaying(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stepFrame, paletteOpen, libraryOpen, project]);

  const transactProject = useCallback(async (operation: (source: Project) => Promise<Project>, expectedActiveBranch?: string) => {
    // Bind intent to the rendered snapshot; do not silently rebase an old UI callback.
    const source = boot?.project;
    if (!source) throw new Error("Project is not ready.");
    return mutationGate.current.run(
      source,
      () => bootRef.current?.project ?? null,
      operation,
      next => {
        const current = bootRef.current;
        if (!current) return;
        const updated = { ...current, project: next };
        bootRef.current = updated;
        setBoot(updated);
        setSelectedSceneId(selected => selected && next.scenes.some(scene => scene.id === selected)
          ? selected : next.scenes[0]?.id ?? null);
      },
      setBusy,
      "update", expectedActiveBranch,
    );
  }, [boot]);

  // The caller receives the original acknowledgement. A checkout can publish
  // only the target branch named by the initiating command.
  const commitCamera = useCallback((change: Change): Promise<Project> =>
    transactProject(source => applyChange(source, change),
      change.type === "checkout_branch" ? change.branch_id : undefined), [transactProject]);

  const commitLocalProposalRound = useCallback((
    change: Extract<Change, { type: "add_proposal_set" }>, beforeDispatch: () => Promise<void>,
  ): Promise<Project> => transactProject(
    source => applyLocalProposalRound(source, change, beforeDispatch),
  ), [transactProject]);

  // Deliver must observe a rejected CAS before selecting authored profiles.
  // Other editor controls retain their globally reported, nonthrowing contract.
  const commitRequired = useCallback(async (change: Change): Promise<void> => {
    await commitCamera(change);
  }, [commitCamera]);

  // The Graph draft, grant and native request retain one application key.
  const commitGraph = useCallback((change: SemanticGraphChange, requestId: string): Promise<Project> =>
    transactProject(source => applyChange(source, change, requestId)), [transactProject]);

  // Read real selected source through the existing coordinator. A context read
  // can report blocked; it does not grant a write or acknowledge an UNKNOWN.
  const openGraphReview = useCallback((anchor: ReviewAnchor) => {
    const source = viewRef.current?.kind === "full" ? viewRef.current.boot.project : null;
    if (!source || !graphSame(graphReviewAnchor(source, anchor.resource), anchor)) {
      setError("The saved Graph review source changed. Inspect the current Graph before opening its review."); return;
    }
    setGraphReviewSelection({ owner: JSON.stringify([source.id, source.generation, source.active_branch]), resource: anchor.resource });
    setWorkspace("Review");
  }, []);
  const refreshGraphProject = useCallback(async (): Promise<Project> => {
    const source = viewRef.current;
    if (!("__TAURI_INTERNALS__" in window) || source?.kind !== "full") throw new Error("A saved project refresh requires the actual StudioService.");
    const next = await admitSavedView(source.boot.project.id, "editor");
    if (next.kind !== "full") throw new Error("The complete saved project is unavailable.");
    return next.boot.project;
  }, [admitSavedView]);

  const commit = useCallback(async (change: Change) => {
    setError(null);
    try {
      const saved = await commitCamera(change);
      if (change.type === "move_scene" && boot) {
        setOrderImpact({ scope: timelineSelectionScope(saved), revision: saved.revision,
          changes: sceneOrderChanges(boot.project.scenes, saved.scenes) });
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, [boot, commitCamera]);

  // Brief retains the original rejected outcome for recovery and also reports
  // it in the shared project notice. Reporting never acknowledges or retries it.
  const commitReportedRequired = useCallback(async (change: Change): Promise<void> => {
    setError(null);
    try {
      await commitRequired(change);
    } catch (reason) {
      try { setError(reason instanceof Error ? reason.message : String(reason)); }
      finally { throw reason; }
    }
  }, [commitRequired]);

  // Only call after the existing coordinator admitted and published the current
  // canonical Project. A local cleanup failure cannot undo that saved outcome.
  const cleanConfirmedFileImport = useCallback((retained: RetainedFileImport) => {
    try {
      removeFileImport(retained.copy.preparation.project_id, retained.key, retained.raw);
      setFileImportConfirmation(null);
    } catch (reason) {
      setFileImportConfirmation({ retained, cleanupWarning: reason instanceof Error ? reason.message : String(reason) });
    }
  }, []);

  const ingestFile = useCallback(async (
    operation: (source: Project) => Promise<{ project: Project; retained: RetainedFileImport }>,
  ) => {
    let completed: RetainedFileImport | undefined;
    const published = await transactProject(async source => {
      const result = await operation(source);
      completed = result.retained;
      return result.project;
    });
    // Keep the request if either receipt reconciliation or publication failed.
    // Cleanup cannot erase a different copy installed while the IPC was pending.
    if (completed) cleanConfirmedFileImport(completed);
    return published;
  }, [transactProject, cleanConfirmedFileImport]);

  const ingestAsset = useCallback(async (path: string) => {
    await ingestFile(source => importAssetFile(source, path));
  }, [ingestFile]);

  const ingestVoice = useCallback(async (path: string, label?: string) => {
    await ingestFile(source => importVoiceFile(source, path, label));
  }, [ingestFile]);

  const ingestNativeSource = useCallback(async (request: NativeSourceSaveRequest): Promise<Project> =>
    ingestFile(source => {
      if (source.id !== request.source.project_id || source.generation !== request.source.generation
          || source.revision !== request.source.revision || source.active_branch !== request.source.branch_id) {
        throw new Error("The source input belongs to an earlier project view. Read the current project and review your input before saving.");
      }
      return importNativeCapsuleSourceFile(source, request.path, request.spec, request.expected_sha256);
    }), [ingestFile]);

  const recoverFileImport = useCallback(async (retained: RetainedFileImport): Promise<boolean> => {
    let found = false;
    await transactProject(async source => {
      const current = await recoverOriginalFileImport(source, retained);
      if (current === null) return source;
      found = true;
      return current;
    });
    if (found) cleanConfirmedFileImport(retained);
    return found;
  }, [transactProject, cleanConfirmedFileImport]);

  const refreshBundleImports = useCallback(() => {
    try {
      const retained = readBundleImports();
      setBundleCopies(retained.copies); setBundleLimited(retained.limited); setBundleError(null);
    } catch (reason) { setBundleError("Portable import continuity could not be read. " + String(reason)); }
  }, []);
  useEffect(() => {
    if (!desktopBridge) return;
    refreshBundleImports();
    const changed = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(BUNDLE_IMPORT_PREFIX)) refreshBundleImports();
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [desktopBridge, refreshBundleImports]);
  const finishBundleImport = useCallback((copy: BundleImportCopy) => {
    try { discardBundleImportCopy(copy); }
    catch (reason) { setLibraryNotice("The project is open; its portable import copy was retained. " + String(reason)); }
  }, []);
  const importPortableBundle = useCallback(async (path: string, plan: PortableBundlePlan) => {
    if (!(bootRef.current?.native_sdk ?? shellSdkRef.current)) {
      throw new Error("Studio information is not ready. Retry opening the library.");
    }
    const saved = readProjectSelection(), source = projectViewRevision(viewRef.current);
    try {
      const opened = await mutationGate.current.createView({
        source,
        current: () => projectViewRevision(viewRef.current),
        requestedProjectId: plan.project_id,
        load: async () => {
          const { identity: imported, copy } = await importBundleWithRetainedPlan(path, plan, importProjectBundle);
          const view = await openSavedProjectView(imported.project_id);
          const identity = view.kind === "full"
            ? { generation: view.boot.project.generation, revision: String(view.boot.project.revision) }
            : view.head.identity;
          if (projectViewId(view) !== imported.project_id || identity.generation !== imported.generation
            || compareDecimalRevision(identity.revision, imported.revision) < 0) {
            throw new Error("The saved project does not match the original import. Check its original result in the library.");
          }
          return { id: imported.project_id, view, copy, openedRevision: identity.revision };
        },
        view: value => projectViewRevision(value.view),
        publish: value => publishOpenedView(value.view),
        pending: setBusy,
      });
      rememberSelection(opened, saved);
      finishBundleImport(opened.copy);
      const title = opened.view.kind === "full" ? opened.view.boot.project.title : opened.view.head.title;
      return { id: opened.id, title, revision: opened.openedRevision };
    } finally { refreshBundleImports(); }
  }, [publishOpenedView, rememberSelection, finishBundleImport, refreshBundleImports]);
  const recoverLibraryBundle = useCallback(async (copy: BundleImportCopy): Promise<Pick<Project, "id"> | null> => {
    const source = projectViewRevision(viewRef.current), saved = readProjectSelection();
    try {
      const committed = await recoverRetainedBundleImport(copy);
      if (!committed) {
        setLibraryNotice("No original import commit was found. The result remains unconfirmed; the bundle was not imported again.");
        return null;
      }
      const opened = await mutationGate.current.readView({
        source, current: () => projectViewRevision(viewRef.current), requestedProjectId: committed.project_id,
        load: async () => {
          const current = await openSavedProjectView(committed.project_id);
          const identity = current.kind === "full"
            ? { generation: current.boot.project.generation, revision: String(current.boot.project.revision) }
            : current.head.identity;
          if (identity.generation !== committed.generation) {
            throw new Error("The saved project no longer belongs to the original import generation.");
          }
          if (compareDecimalRevision(identity.revision, committed.inspectedRevision) < 0) {
            throw new Error("The saved project revision predates the original import. Its continuity copy was preserved.");
          }
          return current;
        },
        view: projectViewRevision, publish: publishOpenedView, pending: setBusy,
      });
      const identity = { id: projectViewId(opened) };
      rememberSelection(identity, saved); finishBundleImport(copy);
      return identity;
    } finally { refreshBundleImports(); }
  }, [publishOpenedView, rememberSelection, finishBundleImport, refreshBundleImports]);
  const discardLibraryBundle = useCallback((copy: BundleImportCopy) => {
    try { discardBundleImportCopy(copy); } finally { refreshBundleImports(); }
  }, [refreshBundleImports]);

  const libraryDialog = desktopBridge ? (
    <ProjectLibraryDialog key="project-library" open={libraryOpen}
      currentProjectId={view ? projectViewId(view) : null}
      focusRetainedImports={focusRetainedImports}
      onClose={() => { setLibraryOpen(false); setFocusRetainedImports(false); }}
      onList={listProjectLibrary} onOpen={openLibraryProject}
      onBrowse={id => openLibraryProject(id, "pages")}
      onCreate={createLibraryProject} creationCopies={creationCopies}
      creationLimited={creationLimited} creationError={creationError}
      onRecoverCreation={recoverLibraryCreation} onDiscardCreation={discardLibraryCreation}
      onRefreshCreations={refreshCreations}
      onChooseBundleSource={choosePortableProjectSource}
      onInspectBundle={inspectProjectBundle} onImportBundle={importPortableBundle}
      bundleCopies={bundleCopies} bundleLimited={bundleLimited} bundleError={bundleError}
      onRecoverBundle={recoverLibraryBundle} onDiscardBundle={discardLibraryBundle}
      onRefreshBundles={refreshBundleImports}
      notice={[bootError, libraryNotice].filter(Boolean).join(" ") || null} />
  ) : null;

  if (view?.kind === "projection") {
    const id = view.head.identity.project_id;
    return (
      <main className="projection-shell" style={{ minHeight: "100vh", overflow: "auto" }}>
        <ProjectProjectionWorkspace
          key={JSON.stringify([id, view.head.identity.generation, view.head.identity.revision])}
          view={view} busy={busy} notice={[bootError, libraryNotice].filter(Boolean).join(" ") || null}
          read={readProjectedPage} onLibrary={() => setLibraryOpen(true)}
          onReload={async () => { await openLibraryProject(id, "pages"); }}
          onOpenEditor={async () => { await openLibraryProject(id, "editor"); }} />
        {libraryDialog}
      </main>
    );
  }

  if (!project || !boot) {
    return (
      <main className="boot-screen" aria-busy={!bootReady && !bootError}>
        <div className="brand-mark">MW</div>
        {bootError ? (
          <section className="boot-error" role="alert" aria-label="Project open error">
            <strong>Couldn’t open the selected project</strong>
            <span>{bootError}</span>
            <button type="button" className="button button-primary" onClick={() => void loadProject()}>Retry selected project</button>
          </section>
        ) : bootReady ? (
          <section className="boot-loading" role="status"><strong>Choose a project</strong><span>Your saved projects are in the local library.</span></section>
        ) : (
          <section className="boot-loading" role="status" aria-live="polite">
            <strong>Opening Motionwright</strong><span>Loading the local project store…</span>
            <div className="boot-skeleton" aria-hidden="true"><i /><i /><i /></div>
          </section>
        )}
        {desktopBridge && <button type="button" className="button button-primary"
          onClick={() => setLibraryOpen(true)}>Open project library</button>}
        {libraryDialog}
      </main>
    );
  }

  const openTimelineEditor = (selection: TimelineSelection) => {
    const scene = selection.kind === "object" ? project.scenes.find(item=>item.nodes.some(node=>node.id===selection.id))
      : selection.kind === "camera" ? project.scenes.find(item=>item.id===project.production_design?.camera_reframes?.find(move=>move.id===selection.id)?.scene_id)
      : selection.kind === "beat" ? project.scenes.find(item=>item.beats.some(beat=>beat.id===selection.id)) : undefined;
    if (scene) selectScene(scene.id,false);
    if (selection.kind==="beat") setBeatTimelineOpen(true);
    setTimelineEditorRequest({nonce:++timelineRequestSequence.current,scope:timelineSelectionScope(project),selection,sceneId:scene?.id??null});
    setWorkspace(selection.kind==="object"?"Canvas":selection.kind==="camera"?"Production":selection.kind==="review"?"Review":selection.kind==="beat"?"Storyboard":"Audio");
  };

  const audioReviewActions: AudioReviewActions = {
    open: request => {
      try {
        if(request.scope!==audioReviewScope(project)) throw new Error("The saved audio revision changed before review.");
        const clock=buildAudioReviewClock(project,request);
        const first=request.comparison||request.sourceWindow?audioSampleToProject(clock,0):null;
        if(first)seekTo(seconds(first),"editorial",first);
        setPlaying(false);setAudioReviewSession({key:crypto.randomUUID(),request});
      } catch(reason) { setError(reason instanceof Error?reason.message:String(reason)); }
    },
    invalidate: source => setAudioReviewSession(current => current?.request.kind===source.kind &&
      current.request.sourceId===source.sourceId&&(!source.comparison||(
        current.request.comparison?.donorBranchId===source.comparison.donorBranchId&&
        current.request.comparison.sceneId===source.comparison.sceneId))?null:current),
  };
  const renderWorkspace = () => {
    switch (workspace) {
      case "Brief":
        return <RichBriefView project={project} commit={commitReportedRequired} commitClaim={commitCamera} />;
      case "Narrative":
        return <RichNarrativeView project={project} scene={selectedScene} commit={commitCamera} />;
      case "Audio":
        return (
          <AudioWorkspace
            project={project}
            commit={commit}
            commitRequired={commitRequired}
            commitRecipe={commitCamera}
            refreshProject={refreshGraphProject}
            desktopMode={boot.native_sdk.mode === "tauri"}
            importVoice={ingestVoice}
            audioReview={audioReviewActions}
            craftTarget={craftAudioRequest?.scope===timelineSelectionScope(project)?craftAudioRequest.target:undefined}
            onCraftTargetHandled={consumeCraftAudioRequest}
            timelineRequest={timelineEditorRequest}
            onTimelineRequestHandled={consumeTimelineEditorRequest}
            playhead={playhead}
            exactPlayhead={playing ? null : exactPlayhead}
            onSeek={(value, at) => seekTo(value, "editorial", at)}
          />
        );
      case "Storyboard":
        return beatTimelineOpen && selectedScene ? <SceneBeatTimelineEditor
          key={JSON.stringify([project.id,project.generation,project.active_branch,selectedScene.id])}
          project={project} scene={selectedScene} commit={commitCamera} busy={busy}
          onClose={()=>setBeatTimelineOpen(false)} playhead={playhead} rate={timebaseRate} onSeek={seekTo}
          request={timelineEditorRequest} onRequestHandled={consumeTimelineEditorRequest}/>
          : <StoryboardView project={project} selectedSceneId={selectedSceneId} onSelect={selectScene} profile={selectedProfile}
            rate={timebaseRate} mode={displayMode} onEditTiming={()=>setBeatTimelineOpen(true)}
            onInspectAlternatives={() => setWorkspace("Alternatives")}
            orderChanges={orderImpact?.scope === timelineSelectionScope(project) && orderImpact.revision === project.revision ? orderImpact.changes : []} />;
      case "Production":
        return <ProductionDesignWorkspace timelineRequest={timelineEditorRequest} onTimelineRequestHandled={consumeTimelineEditorRequest} project={project} scene={selectedScene} commit={commit} commitCamera={commitCamera}
          sourceServices={{
            saveSource: ingestNativeSource,
            refreshProject: refreshGraphProject,
            exportSource: (request, beforeDispatch) => {
              const stamp = request.source;
              if (stamp.project_id !== project.id || stamp.generation !== project.generation
                  || stamp.revision !== project.revision || stamp.branch_id !== project.active_branch) {
                throw new Error("The native source export belongs to an earlier project view. Read the saved project before exporting.");
              }
              const selected = project.production_design?.capsules.filter(capsule =>
                capsule.id === request.capsule_id && capsule.scene_id === request.scene_id) ?? [];
              if (selected.length !== 1 || selected[0].source_asset_id !== request.expected_source_asset_id
                  || selected[0].source_sha256 !== request.expected_source_sha256) {
                throw new Error("The saved native source is no longer the one selected for export. Read the current project.");
              }
              return exportNativeCapsuleSource(
                project, request.scene_id, request.capsule_id,
                request.expected_source_asset_id, request.expected_source_sha256, request.path, beforeDispatch,
              );
            },
          }} graphServices={{
          commit: commitGraph,
          readContext: readSemanticGraphContext,
          outcomeTransport: {
            readOperationRecovery: readSemanticGraphOperationRecovery,
            readProject: async id => {
              if (!("__TAURI_INTERNALS__" in window)) throw new Error("A saved Graph read requires StudioService.");
              const value = await bootstrap(id);
              if (!value.project || value.project.id !== id) throw new Error("The selected saved Graph Project is unavailable.");
              return value.project;
            },
            readHistory: async (source, after, limit) => {
              if (!("__TAURI_INTERNALS__" in window)) throw new Error("Graph history requires StudioService.");
              return projectHistory(source, after, limit);
            },
          }, refreshProject: refreshGraphProject, openReview: openGraphReview,
        }} busy={busy} playhead={playhead} exactPlayhead={playing ? null : exactPlayhead} onSeek={(value, at) => seekTo(value, "editorial", at)} onSelectScene={selectScene} onOpenCanvas={() => setWorkspace("Canvas")} onOpenAudio={target=>{
            setCraftAudioRequest({scope:timelineSelectionScope(project),target});
            setWorkspace("Audio");
          }} displayProfile={selectedProfile} evidence={nativeRenderReceipt} onOpenRender={() => setWorkspace("Deliver")} />;
      case "Canvas":
        return <CanvasWorkspace project={project} scene={selectedScene} commit={commit}
          commitRequired={commitCamera} playhead={playhead} exactPlayhead={playing ? null : exactPlayhead}
          onSeek={(value, at) => seekTo(value, "editorial", at)} profile={selectedProfile} busy={busy}
          timelineRequest={timelineEditorRequest} onTimelineRequestHandled={consumeTimelineEditorRequest} />;
      case "Timeline":
        return <PreviewSurface
          key={JSON.stringify([
            project.id, project.generation, project.active_branch,
            selectedProfile?.id,
          ])}
          scene={selectedScene} project={project} playhead={playhead} exactPlayhead={playing ? null : exactPlayhead}
          rate={timebaseRate} mode={displayMode} profile={selectedProfile}
          renderEvidence={nativeRenderReceipt}
          avEvidence={nativeRenderReceipt && nativeRenderReceipt.segments.length > 1 ? nativeMultiAvReceipt : nativeAvReceipt}
          onInspectRender={() => setWorkspace("Deliver")}
          onSeek={seconds => seekTo(seconds, "native-av")} onPauseEditorial={() => setPlaying(false)}
          editorialSeekSequence={editorialSeekSequence}
          editorialPlaying={playing} desktopMode={boot.native_sdk.mode === "tauri"}
          windowEditors={nativeWindowEditors} onWindowEditors={setNativeWindowEditors}
          onInspectWindow={() => setWorkspace("Jobs")} />;
      case "Jobs":
        return (
          <ProductionJobsWorkspace
            project={project}
            desktopMode={boot.native_sdk.mode === "tauri"}
          />
        );
      case "Workflows":
        return <WorkflowWorkspace project={project} />;
      case "Integrations":
        return <IntegrationsWorkspace project={project} nativeSdk={boot.native_sdk} commit={commitCamera} />;
      case "Alternatives":
        return <RichAlternativesView project={project} scene={selectedScene} commit={commit}
          offer={commitCamera} offerRound={commitLocalProposalRound} />;
      case "Changes":
        return <ChangesWorkspace key={[project.id, project.generation, project.active_branch].join(":")}
          project={project} commit={commit} commitBranch={commitCamera} busy={busy} />;
      case "Dependencies":
        return <DependenciesWorkspace
          key={[project.id, project.generation, project.revision].join(":")}
          project={project} desktopMode={boot.native_sdk.mode === "tauri"} />;
      case "Review":
        return <ReviewWorkspace project={project} scene={selectedScene} commit={commitCamera}
          playhead={playhead} exactPlayhead={playing ? null : exactPlayhead} onSeek={(value, at) => seekTo(value, "editorial", at)} audioReview={audioReviewActions}
          desktopMode={boot.native_sdk.mode === "tauri"}
          key={graphReviewSelection?.owner === JSON.stringify([project.id, project.generation, project.active_branch]) ? graphReviewSelection.resource : "selected-resource"}
          externalResource={graphReviewSelection?.owner === JSON.stringify([project.id, project.generation, project.active_branch]) ? graphReviewSelection.resource : null} />;
      case "Deliver":
        return (
          <DeliverView
            project={project}
            commit={commitRequired}
            commitAcknowledged={commitCamera}
            onOpenAudio={() => setWorkspace("Audio")}
            currentProjectState={currentProjectState}
            desktopMode={boot.native_sdk.mode === "tauri"}
            renderEvidence={nativeRenderReceipt}
            onRenderEvidence={(result) => setNativeRenderReceipt(result)}
            avEvidence={nativeAvReceipt}
            onAvEvidence={(result) => setNativeAvReceipt(result)}
            multiAvEvidence={nativeMultiAvReceipt}
            onMultiAvEvidence={(result) => setNativeMultiAvReceipt(result)}
            exportEvidence={nativeExportReceipt}
            onExportEvidence={(result) => setNativeExportReceipt(result)}
            onImportBundle={importPortableBundle}
            retainedImportPending={bundleLimited || Boolean(bundleError) || bundleCopies.length > 0}
            onReviewRetainedImport={() => {
              refreshBundleImports();
              setFocusRetainedImports(true);
              setLibraryOpen(true);
            }}
          />
        );
    }
  };

  // These commands only navigate or control the editorial view. They never
  // bypass Studio's CAS, approval, Native SDK or export permissions.
  const editorCommands: EditorCommand[] = [
    ...workspaces.map(({ name, icon }) => ({
      id: "workspace-" + name.toLowerCase(),
      group: "Navigate",
      label: "Go to " + name,
      description: name + " workspace · view only",
      keywords: name.toLowerCase() + " open page switch",
      icon,
      run: () => setWorkspace(name),
    })),
    {
      id: "transport-toggle", group: "Transport",
      label: playing ? "Pause design preview" : "Play design preview",
      description: "Local editorial transport · no render or project edit",
      keywords: "play pause space video",
      shortcut: "Space",
      disabled: project.scenes.length === 0,
      icon: playing ? Pause : Play,
      run: () => setPlaying((current) => !current),
    },
    {
      id: "transport-back", group: "Transport", label: "Step back one frame",
      description: "Move shared playhead to the previous frame",
      keywords: "left previous frame seek",
      shortcut: "←", icon: SkipBack,
      disabled: project.scenes.length === 0,
      run: () => stepFrame(-1),
    },
    {
      id: "transport-forward", group: "Transport", label: "Step forward one frame",
      description: "Move shared playhead to the next frame",
      keywords: "right next frame seek",
      shortcut: "→", icon: SkipForward,
      disabled: project.scenes.length === 0,
      run: () => stepFrame(1),
    },
    {
      id: "view-theme", group: "View",
      label: theme === "dark" ? "Use light theme" : "Use dark theme",
      description: "Editor appearance · project revision unchanged",
      keywords: "dark light color appearance",
      icon: theme === "dark" ? Sun : Moon,
      run: () => setTheme((current) => current === "dark" ? "light" : "dark"),
    },
    {
      id: "view-rail", group: "View",
      label: railCollapsed ? "Show project rail" : "Hide project rail",
      description: "Adjust editing space · project revision unchanged",
      keywords: "sidebar asset rail collapse show hide",
      icon: PanelLeftClose,
      run: () => setRailCollapsed((current) => !current),
    },
  ];

  return (
    <main className="app-shell">
      <header className="command-bar">
        <div className="brand">
          <div className="brand-mark">MW</div>
          <div className="brand-copy">
            <strong>Motionwright</strong>
            <h1 className="project-title">{project.title}</h1>
          </div>
        </div>
        <div className="project-context">
          <span className="branch-chip"><GitBranch size={13} /> {project.branches.find((branch) => branch.id === project.active_branch)?.name ?? "main"}</span>
          <output className="revision-chip">r{project.revision}</output>
          <span className={"status-pill status-" + project.state}>{stateLabel(project.state)}</span>
        </div>
        <div className="command-actions">
          {desktopBridge && <button type="button" className="button compact"
            disabled={busy} onClick={() => setLibraryOpen(true)}>Open project library</button>}
          {busy && <span className="saving-state" role="status" aria-live="polite"><RefreshCw size={13} className="spin" /> Committing</span>}
          {!online && (
            <span className="offline-chip" title="Network unavailable. Local project editing remains available.">
              <WifiOff size={13} aria-hidden="true" /> OFFLINE · LOCAL
            </span>
          )}
          <span className="sdk-chip" title={"Pinned Semwright Native SDK: " + boot.native_sdk.pinned_revision + ". Desktop hosting does not verify Broker or renderer readiness; check Integrations."}>
            Native SDK · {boot.native_sdk.mode === "tauri" ? "desktop mode" : "browser demo"}
          </span>
          <button type="button" className="quick-command-trigger" aria-label="Open command palette"
            title="Search workspaces and editor actions" onClick={() => setPaletteOpen(true)}>
            <Search size={15} aria-hidden="true" />
            <span className="quick-command-label">Commands</span>
            <kbd>⌘ / Ctrl K</kbd>
          </button>
          <IconButton label={theme === "dark" ? "Use light theme" : "Use dark theme"} onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
            {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          </IconButton>
          <IconButton label="More project information" onClick={() => setWorkspace("Brief")}>
            <MoreHorizontal size={17} />
          </IconButton>
        </div>
      </header>

      {paletteOpen && <CommandPalette commands={editorCommands} onClose={() => setPaletteOpen(false)} />}
      {libraryDialog}
      {libraryNotice && <div className="project-format-notice" role="status">
        <span>{libraryNotice}</span>
        <button type="button" className="button compact" onClick={forgetRememberedSelection}>Forget remembered selection</button>
      </div>}

      {desktopBridge && <FileImportRecovery key={JSON.stringify([project.id, project.generation])}
        project={project} busy={busy} confirmation={fileImportConfirmation} onRecover={recoverFileImport}
        onClearConfirmation={() => setFileImportConfirmation(null)} onDismiss={() => {
          setFileImportConfirmation(null);
          workspaceNavRef.current?.querySelector<HTMLButtonElement>('button[aria-current="page"]')?.focus();
        }} />}

      <nav ref={workspaceNavRef} className="workspace-bar" aria-label="Workspaces">
        {workspaces.map(({ name, icon: Icon }) => (
          <button
            type="button"
            key={name}
            className={workspace === name ? "active" : ""}
            aria-label={name}
            aria-current={workspace === name ? "page" : undefined}
            onClick={() => setWorkspace(name)}
          >
            <Icon size={14} />
            <span>{name}</span>
          </button>
        ))}
      </nav>

      {error && (
        <div className="error-banner" role="alert">
          <strong>Project change needs attention.</strong>
          <span>{error}</span>
          <button type="button" className="plain-icon" aria-label="Dismiss error" onClick={() => setError(null)}><X size={15} /></button>
        </div>
      )}

      {project.schema_version === 1 && <div className="project-format-notice" role="status"><span>Legacy project format · the next successful edit upgrades to v2. Export a backup before returning to an older client.</span><button className="button compact" onClick={() => setWorkspace("Deliver")}>Open backup export</button></div>}
      <div className={"editor-grid" + (railCollapsed ? " rail-collapsed" : "") + (workspace === "Production" ? " production-layout" : "")}>
        <ProjectRail
          project={project}
          selectedSceneId={selectedSceneId}
          selectScene={selectScene}
          commit={commit}
          commitRequired={commitRequired}
          ingestAsset={ingestAsset}
          desktopMode={boot.native_sdk.mode === "tauri"}
          collapsed={railCollapsed}
          setCollapsed={setRailCollapsed}
        />
        <div className="center-stack">
          <div className="workspace-stage">{renderWorkspace()}</div>
        </div>
        {workspace !== "Production" && <SceneInspector project={project} scene={selectedScene} commit={commit} commitScene={commitCamera} commitBeat={commitCamera} rate={timebaseRate} mode={displayMode} rendererLabels={rendererLabels} />}
      </div>

      {audioReviewSession&&<AudioReviewTransport key={audioReviewSession.key}
        project={project} request={audioReviewSession.request} playhead={playhead}
        exactPlayhead={playing ? null : exactPlayhead} editorialPlaying={playing}
        editorialSeekSequence={editorialSeekSequence} onSeek={seekTo} onClose={()=>setAudioReviewSession(null)}/>}
      <Timeline
        key={timelineSelectionScope(project)}
        project={project}
        selectedSceneId={selectedSceneId}
        selectScene={selectScene}
        playhead={playhead}
        exactPlayhead={playing ? null : exactPlayhead}
        setPlayhead={(value, at) => seekTo(value, "editorial", at)}
        commit={commit}
        playing={playing}
        togglePlayback={() => setPlaying((current) => !current)}
        stepFrame={stepFrame}
        rate={timebaseRate}
        mode={displayMode}
        selectedProfileId={selectedProfile?.id ?? null}
        onSelectProfile={(id) => {
          setPlaying(false);
          setTimebaseProfileId(id);
          setTimecodeMode("ndf");
        }}
        rendererLabels={rendererLabels}
        onEditSelection={openTimelineEditor}
        onSelectMode={(mode) => {
          setPlaying(false);
          setTimecodeMode(mode);
        }}
      />
    </main>
  );
}
