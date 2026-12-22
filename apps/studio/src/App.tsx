import {
  BUNDLE_IMPORT_PREFIX, readBundleImports, importBundleWithRetainedPlan,
  recoverRetainedBundleImport, discardBundleImportCopy, assertPortableImportRevision, type BundleImportCopy,
} from "./projectBundleImport";
import CommandPalette, { type EditorCommand } from "./CommandPalette";
import AudioReviewTransport from "./AudioReviewTransport";
import OriginalAssetPreviewButton from "./OriginalAssetPreview";
import MediaWorkspace, { assetDisplayFormat, type AssetDescription, type ImportedMedia } from "./MediaWorkspace";
import type { MediaAssetSelection, MediaBrowseState, MediaDependencySelection } from "./MediaWorkspace";
import { audioReviewScope, buildAudioReviewClock, type AudioReviewActions, type AudioReviewRequest } from "./audioReviewClock";
import type { NarrationReviewBaseline } from "./narrationReviewTypes";
import { assertPortableExportReceipt, inspectPortableMaterials } from "./portableMaterialReport";
import SceneInspector from "./SceneInspector";
import ProgramScene from "./freeScene/ProgramScene";
import { freeSceneOf } from "./freeScene/freeScene";
import { recordTimelineEdit, type TimelineEdit } from "./timelineEdits";
import SceneBeatTimelineEditor from "./SceneBeatTimelineEditor";
import { isPaletteShortcut, normalizeEditorSearch } from "./editorCommandSearch";
import { readSavedTimelineSelection, readSavedTimelineTime, resolveTimelineSelection, timelineSelectionScope, timelineSelectionStorageKey, type TimelineResumePosition, type TimelineReturnPosition, type TimelineViewPosition, type TimelineEditorRequest, type TimelineClipTimingTarget } from "./timelineSelection";
import Timeline, { type TimelineCornerControls, type TimelineReviewNavigation } from "./Timeline";
import { WorkspaceCornerResize } from "./WorkspaceCornerResize";
import { PanelDisclosureIcon } from "./PanelDisclosureIcon";
import type { JobsReturnView } from "./ProductionJobs";
import type { DependencyReferenceOrigin } from "./DependenciesWorkspace";
import { addTimelineTime, projectTimelineDuration, projectTimelineEnd, sceneAtTimelineTime, stepTimelineFrame, subtractTimelineTime } from "./timelineNavigation";
import HyperframesSourceWorkbench from "./HyperframesSourceWorkbench";
import type { NativeSourceSaveRequest } from "./NativeSourceWorkbench";
import { graphReviewAnchor, graphSame, type SemanticGraphChange } from "./semanticGraph";
import { readSemanticGraphContext, readSemanticGraphOperationRecovery } from "./semanticGraphService";
import ProgramDesignStudy, { hasEditableProgramDesign } from "./ProgramDesignStudy";
import { readProgramGuides, rememberProgramGuides, ProgramFullscreen, ProgramGuideOptions, ProgramPictureGuides, ProgramScrub, type ProgramGuides } from "./ProgramViewTools";
import ProjectSceneThumbnail, { canPreviewProjectScene, useVisibleSceneThumbnails } from "./ProjectSceneThumbnail";
import { Button, IconButton as SharedIconButton, SegmentedControl, type SegmentedItem, DisclosureChevron, BrandMark, TimelinePanelGlyph, useSegmentThumb } from "./ui";
import { SceneOrderLift, useProjectSceneOrder } from "./ProjectSceneOrder";
import SceneOrderTimelinePreview from "./SceneOrderTimelinePreview";
import type { AssistantAssetReference, AssistantBoardReference, AssistantBoardRelation, AssistantComposerPrefill, AssistantPrefillResult, AssistantReference } from "./assistantExchange";
import type { AgentConversationLink } from "./agentConversations";
import { inboxReview } from "./agent/agentBridgeApi";
import AgentLooks from "./agent/AgentLooks";
import { ProposalsWaiting } from "./agent/ProposalTray";
import { ProgramAnnotations } from "./ProgramAnnotations";
import { SceneScrub, TimeReadout, TransportDock, type SceneStep } from "./ProgramTransport";
import { timelineMarkerTime } from "./timelineMarkerTime";
import { frameAnnotationAnchor, type FrameAnnotation } from "./programFrameAnnotation";
import { canvasBackground, inheritedTextInk } from "./canvasInheritedInk";
import {
  Activity,
  AlignLeft,
  ArrowLeft,
  AudioLines,
  Box,
  Boxes,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleCheck,
  CircleDashed,
  Clock3,
  Columns3,
  Ellipsis,
  File,
  FileArchive,
  FileOutput,
  FileText,
  FileDiff,
  Film,
  FolderOpen,
  GitBranch,
  GitCompareArrows,
  Image,
  Info,
  Layers3,
  LockKeyhole,
  MessageCheck,
  AssistantAI,
  Moon,
  MoveRight,
  PanelLeftClose,
  Palette,
  Pause,
  Play,
  Plug,
  Plus,
  RefreshCw,
  SkipBack,
  SkipForward,
  Search,
  Settings2,
  Shapes,
  SlidersHorizontal,
  Sun,
  Type,
  LayoutBoard,
  Route,
  WifiOff,
  Workflow,
  X,
  Keyboard,
  Camera,
  Flag,
  Repeat,
  StepBack,
  StepForward,
  TimelineTracks,
} from "./studioIcons";
import { invoke } from "@tauri-apps/api/core";
import { desktopPlanningBoardStore, localPlanningBoardStore } from "./board/planningBoardStore";
import { useBoardAgentTurns, useBridgeBoardInbox } from "./board/boardAgentTurns";
import { lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ProjectMutationGate, ProjectReadSupersededError, sameProjectRevision } from "./projectMutation";
import { canvasReviewResource, reviewAnchorClaim, reviewAnchorDestination, reviewAnchorProfile, reviewResourceScene } from "./reviewResource";
import { reviewOwner } from "./reviewDraft";
import { ProjectLibraryDialog } from "./ProjectLibraryDialog";
import ProjectProjectionWorkspace from "./ProjectProjectionWorkspace";
import StudioOptions, { type SettingsDestination } from "./StudioOptions";
import {
  openSavedProjectView, projectViewId, projectViewRevision,
  type ProjectOpenMode, type ProjectionIdentity, type ProjectionSceneRef, type StudioProjectView,
} from "./projectProjection";
import FileImportRecovery, { type FileImportConfirmation } from "./FileImportRecovery";
import { removeFileImport, type RetainedFileImport } from "./fileImport";
import {
  forgetProjectSelection, listProjectLibrary,
  readProjectSelection, rememberOpenedProject, type ProjectSelectionRead,
  createProjectWithRetainedIntent, discardProjectCreationCopy, readProjectCreations,
  recoverRetainedProjectCreation, PROJECT_CREATION_PREFIX, type InitialProjectBrief, type ProjectCreationCopy, type ProjectLibrarySummary,
} from "./projectLibrary";
import {
  applyChange,
  bootstrap,
  projectHistory,
  exportNativeCapsuleSource,
  exportProjectBundle,
  importAssetFile,
  chooseAssetImportSource,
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
  previewBranchCombination,
} from "./api";
import type { CraftAudioTarget, CraftDefinition, CraftRoute } from "./craftLibrary";
import type { CraftLibrarySelection } from "./CraftLibraryWorkbench";
import type { CraftSourceContext } from "./CraftSourceBar";
import type { CaptureSourceDraft, CaptureSourceDraftUpdate } from "./CaptureSourceWorkbench";
import type { ProceduralCanvasResume } from "./ProceduralFieldWorkbench";
import type { StageCanvasResume } from "./ProductStageWorkbench";
import type { ComponentCanvasResume, ProductionTool, ProjectProductionTool, ProjectToolEntry, SourceReplacementTarget } from "./ProductionDesignWorkspace";
import type { MeasuredReturnView } from "./MeasuredDataWorkbench";
import type { IdentityMediaReturn } from "./IdentityOriginWorkbench";
import type { GenerationMediaView } from "./GenerationOutputReview";
import type { SourceBoardOrigin } from "./CaptureBoardWorkbench";
import type { CombinationCanvasTarget, CombinationNavigation } from "./BranchCombinationEditor";
import { unavailableBranchCombination, type BranchCombinationCapability } from "./branchCombinationDraft";
import CanvasWorkspace from "./CanvasWorkspace";
import AssistantDock, { AssistantPlacementControl, assistantFloatStyle, assistantWidthKey, assistantWidthMin,
  changeAssistantPlacement, readAssistantPosition, readAssistantWidth, rememberAssistantPosition, useAssistantBounds,
  type AssistantPosition } from "./AssistantDock";
import CreativePatchWorkbench from "./CreativePatchWorkbench";
import { scopedDraftScope } from "./scopedChangeDraft";
import type { ScopedChangeDraft } from "./scopedChangeDraft";
import type { EvaluationCanvasTarget } from "./CreativeEvaluatorWorkbench";
import type { DeliveryFilmTimingTarget, DeliveryFrameRateEntry, DeliveryRenderResume, DeliverySavedRenderResume, OpenDeliveryCanvas, OpenDeliveryRuntimeSetup } from "./DeliveryProfiles";
import { lastFramingTime, sameDeliveryCaptionCue, type DeliveryAudioTarget, type DeliveryCaptionTarget, type DeliveryCaptionResume,
  type DeliveryFramingResume, type DeliveryFramingSelection, type DeliveryAudioTargetsEntry, type FilmOpacityRepair } from "./deliveryNavigation";
import { deliveryCaptionCue, findPartialOpacityKey, jumpToDeliverySection, revealDeliverySection, type DeliveryCaptionCue } from "./deliveryNavigation";
import type { DeliveryProjectState } from "./deliveryProfileDraft";
import OtioCutReviewWorkbench from "./OtioCutReviewWorkbench";
import FontPortableCopyEditor from "./FontPortableCopyEditor";
import NativeAvReview from "./NativeAvReview";
import NativeFrameStage from "./NativeFrameStage";
import RetainedPreviewFrame from "./RetainedPreviewFrame";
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
import { RichAlternativesView, RichBriefView, RichNarrativeView } from "./CreativeWorkspaces";
import { stageAssistantObjective } from "./NarrativeWorkspace";
import { assistantPlanningMatches, type AssistantSceneProposal } from "./assistantExchange";
import { ChangesWorkspace, ReviewWorkspace } from "./HistoryWorkspaces";
import type { ReviewAnchorScope } from "./ReviewWorkspace";
import type {
  Bootstrap,
  StudioBootstrap,
  Change,
  MarkerChange,
  ScopedMutationChange,
  SceneTimingChange,
  SceneOrderChange,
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
  CreativeReview,
  RendererKind,
  Scene,
  SourceFrameWindow,
} from "./types";
import { seconds } from "./types";
import { ariaKeyShortcuts, comboKeys, dispatchShortcut, shortcutHint, isTypingTarget, matchShortcut, ownsNavigationKeys, shortcutEntry } from "./shortcuts/registry";
import { ShortcutKeys } from "./shortcuts/ShortcutSheet";
import ShortcutSheetDialog from "./shortcuts/ShortcutSheetDialog";
import SetupDialog, { setupProgress } from "./onboarding/SetupDialog";
import {
  DEFAULT_EDITOR_RATE,
  formatEditorTimecode as formatTime,
  rulerTime,
  supportsDropFrame,
  timebaseLabel,
  validEditorRate,
  type TimecodeMode,
} from "./timecode";

const AudioWorkspace = lazy(() => import("./AudioWorkspace"));
const DeliveryProfiles = lazy(() => import("./DeliveryProfiles"));
const DependenciesWorkspace = lazy(() => import("./DependenciesWorkspace"));
const IntegrationsWorkspace = lazy(() => import("./IntegrationsWorkspace"));
const ProductionDesignWorkspace = lazy(() => import("./ProductionDesignWorkspace"));
const ProductionJobsWorkspace = lazy(() => import("./ProductionJobs"));
const BoardWorkspace = lazy(() => import("./BoardWorkspace"));

type Workspace =
  | "Board"
  | "Brief"
  | "Narrative"
  | "Audio"
  | "Storyboard"
  | "Media"
  | "Canvas"
  | "Production"
  | "Timeline"
  | "Jobs"
  | "Integrations"
  | "Alternatives"
  | "Changes"
  | "Dependencies"
  | "Review"
  | "Deliver";

type Theme = "dark" | "light";
type EditorialPosition = { sceneId: string | null; playhead: number; canvasNodeId: string | null; exactTime: RationalTime | null };
type SavedPagesEditorOrigin = EditorialPosition & {
  projectId: string; generation: string; scope: string; profileId: string | null; mode: TimecodeMode;
};
type EditorTimebase = { profileId: string; mode: TimecodeMode };

const THEME_STORAGE_KEY = "motionwright.theme";
const DELIVERY_PROFILE_PREFERENCE_PREFIX = "motionwright.delivery-profile-selection.v1:";
const EDITORIAL_POSITION_PREFIX = "motionwright.editorial-position.v1:";
const EDITOR_TIMEBASE_PREFERENCE_PREFIX = "motionwright.editor-timebase.v1:";

function readEditorTimebase(project: Project, scope: string): EditorTimebase | null {
  try {
    const raw = window.localStorage.getItem(EDITOR_TIMEBASE_PREFERENCE_PREFIX + scope);
    if (raw === null) return null;
    const saved: Partial<EditorTimebase> | null = JSON.parse(raw);
    const profile = project.deliverables.find(profile => profile.id === saved?.profileId);
    if (!profile) return null;
    const mode = saved?.mode === "df" && supportsDropFrame(profile.frame_rate) ? "df" : "ndf";
    return { profileId: profile.id, mode };
  } catch {
    return null;
  }
}

function readEditorialPosition(project: Project, scope: string): EditorialPosition {
  const fallback = { sceneId: project.scenes[0]?.id ?? null, playhead: 0, canvasNodeId: null, exactTime: null };
  try {
    const raw = window.localStorage.getItem(EDITORIAL_POSITION_PREFIX + scope);
    if (raw === null) return fallback;
    const saved: Partial<EditorialPosition> | null = JSON.parse(raw);
    if (!saved || typeof saved.sceneId !== "string" || typeof saved.playhead !== "number" ||
        !Number.isFinite(saved.playhead) || saved.playhead < 0) return fallback;
    const scene = project.scenes.find(scene => scene.id === saved.sceneId);
    if (!scene) return fallback;
    const playhead = Math.min(saved.playhead, projectTimelineDuration(project));
    let at = readSavedTimelineTime(saved.exactTime);
    if (saved.exactTime === undefined) {
      try {
        const selection = window.localStorage.getItem(timelineSelectionStorageKey(scope));
        at = readSavedTimelineSelection(selection, project, playhead)?.exactTime ?? null;
      } catch {
        // A malformed selection preference does not invalidate the editorial position.
      }
    }
    return {
      sceneId: scene.id,
      playhead,
      canvasNodeId: scene.nodes.find(node => node.id === saved.canvasNodeId)?.id ?? null,
      exactTime: at && seconds(at) === playhead ? at : null,
    };
  } catch {
    return fallback;
  }
}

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
  { name: "Board", icon: LayoutBoard },
  { name: "Brief", icon: AlignLeft },
  { name: "Narrative", icon: Type },
  { name: "Audio", icon: AudioLines },
  { name: "Storyboard", icon: Columns3 },
  { name: "Media", icon: Image },
  { name: "Canvas", icon: Box },
  { name: "Production", icon: Layers3 },
  { name: "Timeline", icon: TimelineTracks },
  { name: "Jobs", icon: Activity },
  { name: "Integrations", icon: Plug },
  { name: "Alternatives", icon: GitCompareArrows },
  { name: "Changes", icon: GitBranch },
  { name: "Dependencies", icon: Workflow },
  { name: "Review", icon: MessageCheck },
  { name: "Deliver", icon: FileOutput },
];

// The command bar holds the editorial workspaces. Board is primary too, with
// its own number key, and leads the workspace rail right after the Agent.
const primaryWorkspaces: readonly Workspace[] = ["Narrative", "Timeline", "Review"];
const toolWorkspaces = workspaces.filter(({ name }) => name !== "Deliver" && name !== "Jobs" && !primaryWorkspaces.includes(name));

function useCompactLayout(query: string): boolean {
  const [compact, setCompact] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const breakpoint = window.matchMedia(query);
    const read = () => setCompact(breakpoint.matches);
    read();
    breakpoint.addEventListener("change", read);
    return () => breakpoint.removeEventListener("change", read);
  }, [query]);
  return compact;
}

const rendererLabels: Record<RendererKind, string> = {
  "motion-canvas": "Motion Canvas",
  mlt: "MLT",
  blender: "Blender",
  "manim-community": "Manim Community",
  remotion: "Remotion",
  "manim-gl": "ManimGL",
  web: "Web page",
};



const projectStateLabels: Record<ProjectState, string> = { current: "Up to date", stale: "Out of date", unknown: "Not checked" };
const sceneStatusLabels: Record<Scene["status"], string> = { draft: "Draft", review: "In review", approved: "Approved", needs_work: "Needs work" };

function stateLabel(state: ProjectState) {
  return projectStateLabels[state];
}

function StatusPill({ state }: { state: ProjectState | Scene["status"] }) {
  const label = state in projectStateLabels ? projectStateLabels[state as ProjectState] : sceneStatusLabels[state as Scene["status"]];
  return <span className={"status-pill status-" + state}>{label}</span>;
}

function AssistantEntryIcon() {
  return <span className="assistant-entry-icon" aria-hidden="true"><AssistantAI size={17} /></span>;
}

interface NativeWindowEditorState {
  renderScale?: import("./types").NativeWindowScale;
  startRaw: string;
  endRaw: string;
  receipt: NativeWindowReceipt | null;
  pending: NativeWindowIntent | null;
  error: string | null;
}
type NativeWindowEditors = Record<string, NativeWindowEditorState>;
type UpdateNativeWindowEditors = (update: (current: NativeWindowEditors) => NativeWindowEditors) => void;

type SceneFormOrigin = { workspace: Workspace; railCollapsed: boolean; paletteLauncher?: HTMLElement | null };

type DeliveryJobsOrigin = {
  destination: "Jobs";
  scope: string;
  revision: number;
  profileId: string;
  returnProfileId: string;
  position: SourceBoardOrigin;
  playhead: number;
  motionRequestId?: string;
};

type ReviewHandoff = { owner: string; anchorScope: ReviewAnchorScope; stage: "open" | "deliver" | "return" };

type ReviewNavigation = { owner: string; reviewId: string } & (
  { destination: "Review" } |
  { destination: "Brief"; claimId: string; assetVisit?: { assetId: string; playhead: number; returning: boolean } } |
  { destination: "Canvas" | "Timeline"; sceneId: string; previousProfileId: string | null }
);

const reviewFramingText = {
  heading: "Review framing",
  note: "Note reference",
  current: "Current profile",
  noProfile: "No delivery profile selected",
  unavailable: "Profile unavailable on this branch",
  changedLanguage: (language: string) => "The saved profile now uses " + language + ".",
  canvas: "Canvas shows the scene’s source framing.",
};

function displayReviewLanguage(locale: string): string {
  try {
    return new Intl.DisplayNames("en", { type: "language" }).of(locale) ?? locale;
  } catch (error) {
    if (error instanceof RangeError) return locale;
    throw error;
  }
}

function ReviewFraming({ review, saved, current, canvas }: {
  review: CreativeReview;
  saved: Project["deliverables"][number] | undefined;
  current: Project["deliverables"][number] | null;
  canvas: boolean;
}) {
  const { profile_id, locale } = review.anchor;
  const showSavedProfile = Boolean(profile_id && (!saved || current?.id !== saved.id));
  const changedLanguage = showSavedProfile && saved && locale != null && saved.language !== locale;
  return (
    <div className="review-framing" role="region" aria-label={reviewFramingText.heading}>
      <div className="review-framing-profiles">
        <div className="review-framing-profile" role="group" aria-label={reviewFramingText.current}>
          <div className="review-framing-title">
            <strong>{reviewFramingText.current}</strong>
            <span>{current ? <bdi>{current.name}</bdi> : reviewFramingText.noProfile}</span>
          </div>
          {current && <div className="review-framing-meta">
            <span>{current.width} × {current.height}</span><span>{displayReviewLanguage(current.language)}</span>
          </div>}
        </div>
        {(profile_id || locale) && <div className="review-framing-profile" role="group" aria-label={reviewFramingText.note}>
          <div className="review-framing-title">
            <strong>{reviewFramingText.note}</strong>
            {showSavedProfile && <span>{saved ? <bdi>{saved.name}</bdi> : reviewFramingText.unavailable}</span>}
          </div>
          <div className="review-framing-meta">
            <span>r{review.anchor.revision}</span>
            {locale && <span>{displayReviewLanguage(locale)}</span>}
          </div>
        </div>}
      </div>
      {changedLanguage && <p className="review-framing-notice">{reviewFramingText.changedLanguage(displayReviewLanguage(saved.language))}</p>}
      {canvas && <p>{reviewFramingText.canvas}</p>}
    </div>
  );
}

export function PreviewSurface({
  scene,
  project,
  playhead,
  exactPlayhead,
  playheadMediaClock,
  rate,
  mode,
  profile,
  renderEvidence,
  avEvidence,
  onInspectRender,
  onAddScene,
  onOpenSceneCanvas,
  onSeek,
  onMediaSeek,
  onPauseEditorial,
  editorialPlaying,
  editorialPlayback,
  programSeek,
  desktopMode = false,
  windowEditors,
  onWindowEditors,
  onInspectWindow,
  onReturnToReview,
  onReturnToFilmTiming,
  reviewFraming,
  onReturnToJobs,
  onReturnToDependencies,
  onOpenNativeSources,
  restoringNativeSources,
  onNativeSourcesRestored,
  requestedFrameToken,
  onFrameRequestUsed,
  onOpenChangeFiles,
  onAttachFrameAnnotation,
  annotationMarks,
  onAnnotationMarks,
  onSceneEdit,
}: {
  scene: Scene | null;
  project: Project;
  playhead: number;
  exactPlayhead?: RationalTime | null;
  playheadMediaClock?: symbol | null;
  rate: RationalTime;
  mode: TimecodeMode;
  profile: Project["deliverables"][number] | null;
  renderEvidence: MotionCanvasRenderEvidence | null;
  avEvidence: ProgramAvEvidence | null;
  onInspectRender: (source?: Scene) => void;
  onAddScene?: () => void;
  onOpenSceneCanvas?: (scene: Scene) => void;
  onSeek: (seconds: number) => void;
  onMediaSeek?: (seconds: number, mediaClock: symbol) => void;
  onPauseEditorial: () => void;
  editorialPlaying: boolean;
  editorialPlayback?: {
    togglePlayback: () => void;
    stepFrame: (direction: -1 | 1) => void;
    scenes?: SceneStep;
    loop?: { on: boolean; toggle: () => void };
    onMarkFrame?: () => void;
  };
  programSeek?: { end: ReturnType<typeof projectTimelineEnd>; seek: (time: number, at: RationalTime | null) => void;
    preview: (time: number, at: RationalTime | null) => void };
  desktopMode?: boolean;
  windowEditors?: NativeWindowEditors;
  onWindowEditors?: UpdateNativeWindowEditors;
  onInspectWindow?: () => void;
  onReturnToReview?: () => void;
  onReturnToFilmTiming?: () => void;
  reviewFraming?: ReactNode;
  onReturnToJobs?: () => void;
  onReturnToDependencies?: () => void;
  onOpenNativeSources?: () => void;
  restoringNativeSources?: boolean;
  onNativeSourcesRestored?: () => void;
  requestedFrameToken?: string;
  onFrameRequestUsed?: () => void;
  onOpenChangeFiles?: (launcher: HTMLButtonElement) => void;
  onAttachFrameAnnotation?: (annotation: FrameAnnotation, action?: "remove" | "update") => string | null;
  annotationMarks?: readonly FrameAnnotation[];
  onAnnotationMarks?: (update: (marks: FrameAnnotation[]) => FrameAnnotation[]) => void;
  /** Saves a change made on the picture of a scene drawn by its own code. */
  onSceneEdit?: (edit: TimelineEdit) => Promise<void>;
}) {
  const sourceLauncher = useRef<HTMLButtonElement>(null);
  const programPicture = useRef<HTMLDivElement>(null);
  const programStage = useRef<HTMLDivElement>(null);
  const [annotationControls, setAnnotationControls] = useState<HTMLDivElement | null>(null);
  const compactAnnotations = useCompactLayout("(max-width: 1060px)");
  const programExitRequest = useRef<(() => Promise<boolean>) | null>(null);
  const programFullscreenSurface = useRef<HTMLDivElement>(null);
  const [guides, setGuides] = useState(readProgramGuides);
  const changeGuides = (next: ProgramGuides) => {
    setGuides(next);
    rememberProgramGuides(next);
  };
  const previewPane = useRef<HTMLElement>(null);
  const shortViewport = useCompactLayout("(max-width: 430px) and (max-height: 740px)");
  const metadataId = useId();
  const sourceActionsId = useId();
  const qualityHintId = useId();
  const nativeWindowDetails = useRef<HTMLDetailsElement>(null);
  const nativeQuality = useRef<HTMLSelectElement>(null);
  const qualityOrigin = useRef<{ opener: HTMLButtonElement; closeDetails: boolean; closeCompactDetails: boolean } | null>(null);
  const [qualityFocusRequested, setQualityFocusRequested] = useState(false);
  const detailsButton = useRef<HTMLButtonElement>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const pictureScene = sceneAtTimelineTime(project, playhead, undefined, exactPlayhead);
  const receipt = resolveSceneRenderReceipt(project, scene, profile, renderEvidence);
  const nativeFrame = nativeFrameAtPlayhead(project, scene, profile, renderEvidence, playhead);
  const nativeAv = programMasterAtPlayhead(project, scene, profile, renderEvidence, avEvidence, playhead);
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
  const windowEditor = windowEditors?.[windowDraftKey] ?? { startRaw: defaultBounds.start, endRaw: defaultBounds.end, receipt: null, pending: null, error: null };
  const windowScale = windowEditor.renderScale ?? "full";
  const qualityOptions = useMemo(() => ([
    ["full", "Full raster"],
    ["half", "Half raster (50%)"],
    ["quarter", "Quarter raster (25%)"],
  ] as const).map(([scale, label]) => {
    if (!profile) return { scale, label, dimensions: null, unavailable: false };
    try {
      const raster = nativeWindowRaster(profile, scale) ?? profile;
      return { scale, label, dimensions: raster.width + " × " + raster.height, unavailable: false };
    } catch {
      return { scale, label, dimensions: null, unavailable: true };
    }
  }), [profile]);
  const selectedQuality = qualityOptions.find(option => option.scale === windowScale);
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
  const currentWindowReceipt = scene && profile && windowRange && windowOptions && windowEditor.receipt
    && nativeWindowIntentMatches(windowEditor.receipt.intent, project, scene, profile, windowRange, windowOptions, windowScale)
    ? windowEditor.receipt : null;
  const previousWindowReceipt = !currentWindowReceipt && scene && profile && windowRange && windowOptions
    && windowEditor.receipt && windowEditor.receipt.intent.revision < project.revision
    && nativeWindowIntentMatches({ ...windowEditor.receipt.intent, revision: project.revision },
      project, scene, profile, windowRange, windowOptions, windowScale)
    ? windowEditor.receipt : null;
  const windowFrame = nativeWindowFrameAtPlayhead(project, scene, profile, currentWindowReceipt, playhead);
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
        receipt: canPublish ? result : value.receipt,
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
  const [choice, setChoice] = useState<{ source: "auto" | "design" | "frames" | "window" | "av" | "recovery"; authority: string }>(
    () => requestedFrameToken && nativeFrame?.token === requestedFrameToken
      ? { source: "frames", authority: authorityKey }
      : { source: "auto", authority: "" },
  );
  useLayoutEffect(() => {
    if (requestedFrameToken) onFrameRequestUsed?.();
  }, [requestedFrameToken, onFrameRequestUsed]);
  const selectPreviewSource = (source: typeof choice.source) => setChoice({
    source, authority: source === "av" ? avAuthorityKey : source === "window" ? windowAuthorityKey : authorityKey,
  });
  // A real authority change consumes the previous opt-in. Returning A -> B -> A
  // cannot resurrect it; moving between scenes of the same master can retain it.
  useEffect(() => {
    setChoice(previous => previous.authority === (previous.source === "av" ? avAuthorityKey : previous.source === "window" ? windowAuthorityKey : authorityKey)
      ? previous : { source: "auto", authority: authorityKey });
  }, [avAuthorityKey, authorityKey, windowAuthorityKey]);
  const recovery = usePreviewRecovery(previewRecoveryScope(project, scene, profile), project.revision, authorityKey);
  const showingNative = choice.source === "frames" && choice.authority === authorityKey && nativeFrame !== null;
  const showingAv = choice.source === "av" && choice.authority === avAuthorityKey && nativeAv !== null;
  const showingWindow = choice.source === "window" && choice.authority === windowAuthorityKey && windowFrame !== null;
  const showingHistorical = recovery.frame !== null && !showingNative && !showingWindow && !showingAv
    && (choice.source === "recovery" || (choice.source === "auto" && pictureScene !== null && pictureScene.id === scene?.id));
  const displayScene = showingNative || showingWindow || showingAv || showingHistorical ? scene : pictureScene;
  const displayReceipt = displayScene === scene ? receipt : resolveSceneRenderReceipt(project, displayScene, profile, renderEvidence);
  const relative = displayScene
    ? Math.max(0, Math.min(seconds(displayScene.duration), playhead - seconds(displayScene.start))) : 0;
  const hasProgramDesign = hasEditableProgramDesign(displayScene);
  const hasSceneCode = freeSceneOf(project, displayScene?.id) !== null;
  const showingScene = desktopMode && hasSceneCode && !showingNative && !showingWindow && !showingAv && !showingHistorical;
  const hasPicture = hasProgramDesign || showingScene || showingNative || showingWindow || showingAv || showingHistorical;
  const noScene = displayScene === null && !showingHistorical;
  const annotationAnchor = onAttachFrameAnnotation && hasPicture && !showingHistorical
    && displayScene && displayScene.id === pictureScene?.id
    ? frameAnnotationAnchor(project, displayScene, profile?.id ?? null, playhead, exactPlayhead, rate, mode) : null;
  const attachAnnotation = async (annotation: FrameAnnotation) => {
    if (programExitRequest.current && !await programExitRequest.current()) return "Leave full screen to attach this mark.";
    return onAttachFrameAnnotation?.(annotation) ?? null;
  };
  const canEditCanvas = displayScene?.renderer === "motion-canvas";
  const emptyCanvas = canEditCanvas && displayScene.nodes.length === 0;
  const nextSceneAt = noScene ? project.scenes.reduce((next, candidate) => {
    const start = seconds(candidate.start);
    return start > playhead ? Math.min(next, start) : next;
  }, Infinity) : Infinity;
  const hasNextScene = Number.isFinite(nextSceneAt);
  const selectedSceneAt = scene ? seconds(scene.start) : null;
  const showSelectedScene = selectedSceneAt !== null && selectedSceneAt !== nextSceneAt;
  const showSceneAt = (at: number) => {
    onSeek(at);
    previewPane.current?.focus({ preventScroll: true });
  };
  const sourceLabel = showingAv ? (nativeAv?.reviewOnly ? "Captioned MP4" : "Verified H.264/AAC master")
    : showingWindow ? "Window capture"
      : showingNative ? "Verified native PNG"
        : showingHistorical ? "Earlier render" : showingScene ? "Live preview" : hasProgramDesign ? "Design preview"
          : noScene ? "No picture" : emptyCanvas ? "Empty scene" : "Preview unavailable";
  const sourceDetail = showingAv ? (nativeAv?.reviewOnly ? "Review only" : "Decoded playback")
    : showingWindow && currentWindowReceipt ? "Verification " + currentWindowReceipt.response.window.validation.verdict
      : showingNative ? "Sampled frames"
        : showingHistorical ? "Recovery copy" : null;

  const compactProgram = shortViewport && hasPicture && Boolean(editorialPlayback)
    && !showingAv && !reviewFraming && !recovery.frame && !recovery.error
    && !onReturnToJobs && !onReturnToDependencies && !onReturnToReview && !onReturnToFilmTiming;
  const detailsHidden = compactProgram && !detailsOpen;
  const openWindowQuality = (opener: HTMLButtonElement) => {
    if (!nativeWindowDetails.current) return;
    qualityOrigin.current = { opener, closeDetails: !nativeWindowDetails.current.open, closeCompactDetails: detailsHidden };
    if (detailsHidden) setDetailsOpen(true);
    setQualityFocusRequested(true);
  };
  useLayoutEffect(() => {
    if (!qualityFocusRequested || detailsHidden) return;
    const disclosure = nativeWindowDetails.current;
    if (disclosure) {
      disclosure.open = true;
      const target = nativeQuality.current?.disabled ? disclosure.querySelector("summary") : nativeQuality.current;
      target?.focus();
    }
    setQualityFocusRequested(false);
  }, [detailsHidden, qualityFocusRequested]);
  useLayoutEffect(() => {
    if (!restoringNativeSources) return;
    if (detailsHidden) {
      setDetailsOpen(true);
      return;
    }
    const target = sourceLauncher.current ?? previewPane.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest", inline: "nearest" });
    onNativeSourcesRestored?.();
  }, [restoringNativeSources, detailsHidden, onNativeSourcesRestored]);

  const timebaseNode = <>
    {!profile && <span>No output profile selected</span>}
    <span className="program-timebase">{timebaseLabel(rate, mode)}<span className="sr-only"> (editorial)</span></span>
  </>;
  const receiptStatus = !noScene && <>
      <span className={"preview-evidence receipt-" + (displayReceipt?.kind ?? "none")} aria-label="Scene native render receipt">
        {displayReceipt?.kind === "current" ? (
          <>
            <CircleCheck size={13} aria-hidden="true" />
            <span className="preview-evidence-text">Segment receipt: {displayReceipt.segment.frame_count} frames (r{displayReceipt.revision}, metadata only)</span>
          </>
        ) : displayReceipt?.kind === "stale" ? (
          <>
            <CircleDashed size={13} aria-hidden="true" />
            <span className="preview-evidence-text">Stale receipt from r{displayReceipt.revision} (project at r{project.revision})</span>
          </>
        ) : displayReceipt?.kind === "other_profile" ? (
          <>
            <CircleDashed size={13} aria-hidden="true" />
            <span className="preview-evidence-text">Receipt for {displayReceipt.profileName} (different profile)</span>
          </>
        ) : (
          <><CircleDashed size={13} aria-hidden="true" /> <span className="preview-evidence-text">{currentWindowReceipt && displayScene === scene ? "No full render yet" : "Not rendered yet"}</span></>
        )}
      </span>
      {(displayReceipt || showingHistorical) && (
        <Button size="compact" className="button compact" onClick={() => onInspectRender()}>
          Inspect receipt in Deliver
        </Button>
      )}
    </>;
  const programContext = <>{timebaseNode}{receiptStatus}</>;

  const scrubScenes = useMemo(() => project.scenes.map(item => ({
    start: seconds(item.start), end: seconds(item.start) + seconds(item.duration), name: item.name,
  })), [project.scenes]);
  const scrubMarkers = useMemo(() => project.markers.map(marker => seconds(marker.at)), [project.markers]);
  const designShown = !showingNative && !showingWindow && !showingAv && !showingHistorical;
  const hasOtherSource = receipt?.kind === "current" || Boolean(recovery.frame) || Boolean(nativeAv) || Boolean(currentWindowReceipt);
  const previewSources: SegmentedItem<"design" | "frames" | "window" | "av" | "recovery">[] = [
    { value: "design", label: "Design", name: "Show design" },
    ...(receipt?.kind === "current" ? [{ value: "frames" as const, label: "Frames", name: "Show native frames",
      disabled: !showingNative && nativeFrame === null,
      tooltip: nativeFrame === null
        ? "No verified local frame grant was returned with this native render."
        : "Read-only sampled PNG preview. Does not alter project or certify live AV playback." }] : []),
    ...(currentWindowReceipt ? [{ value: "window" as const, label: "Window", name: "Show window frames",
      disabled: !showingWindow && windowFrame === null,
      tooltip: windowFrame === null ? "The source playhead is outside this half-open window. No boundary frame will be substituted."
        : "Read original window PNGs. Partial coverage remains preview-only and cannot supply a master." }] : []),
    ...(nativeAv ? [{ value: "av" as const, label: "Final AV", name: "Review final AV",
      tooltip: "Review the exact source-bound native H.264/AAC master. This is not a general media import." }] : []),
    ...(recovery.frame ? [{ value: "recovery" as const, label: "Earlier", name: "Show earlier render" }] : []),
  ];
  const previewSourceValue = designShown ? "design" : showingNative ? "frames" : showingWindow ? "window" : showingAv ? "av" : showingHistorical ? "recovery" : null;
  const sourceSwitch = hasOtherSource && <SegmentedControl label="Preview source" className="program-source-switch" items={previewSources}
    value={previewSourceValue} onChange={source => {
      if (source === "av") onPauseEditorial();
      selectPreviewSource(source);
    }} />;
  const windowCapture = onWindowEditors && (compactProgram || desktopMode) && <details ref={nativeWindowDetails} className="program-window-capture"
          onKeyDown={event => {
            const origin = qualityOrigin.current;
            if (!event.defaultPrevented && event.key === "Escape" && !origin && !compactProgram && event.currentTarget.open) {
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.open = false;
              event.currentTarget.querySelector("summary")?.focus({ preventScroll: true });
              return;
            }
            if (event.defaultPrevented || event.key !== "Escape" || !origin ||
                (event.target !== nativeQuality.current && event.target !== nativeWindowDetails.current?.querySelector("summary"))) return;
            event.preventDefault();
            event.stopPropagation();
            qualityOrigin.current = null;
            if (origin.closeDetails) event.currentTarget.open = false;
            if (origin.closeCompactDetails) setDetailsOpen(false);
            if (origin.opener.isConnected) origin.opener.focus({ preventScroll: true });
            else previewPane.current?.focus({ preventScroll: true });
          }}
          onToggle={event => { if (!event.currentTarget.open) qualityOrigin.current = null; }}>
          <summary><Camera size={14} aria-hidden="true" /><span className="program-window-capture-label">Window capture</span></summary>
          <div role="region" aria-label="Native window controls" className="program-window-panel">
            <p>Preview a selected range from the saved source scene. This capture remains preview-only.</p>
            <div className="program-window-fields">
              <label className="program-window-field">Source window start frame
                <input aria-label="Source window start frame" type="text" inputMode="numeric" autoComplete="off" spellCheck={false} value={windowEditor.startRaw}
                  onChange={event => { const raw = event.target.value; updateWindow(windowDraftKey, windowEditor, value => ({ ...value, startRaw: raw, error: null })); }} />
              </label>
              <label className="program-window-field">Source window end frame (exclusive)
                <input aria-label="Source window end frame (exclusive)" type="text" inputMode="numeric" autoComplete="off" spellCheck={false} value={windowEditor.endRaw}
                  onChange={event => { const raw = event.target.value; updateWindow(windowDraftKey, windowEditor, value => ({ ...value, endRaw: raw, error: null })); }} />
              </label>
              <label className="program-window-field">Native preview resolution
                <select ref={nativeQuality} aria-label="Native preview resolution" aria-describedby={qualityHintId}
                  value={windowScale} disabled={anyWindowPending}
                  onChange={event => {
                    const choice = qualityOptions.find(option => option.scale === event.target.value && !option.unavailable);
                    if (choice) updateWindow(windowDraftKey, windowEditor, value => ({ ...value, renderScale: choice.scale, error: null }));
                  }}>
                  {qualityOptions.map(({ scale, label, dimensions, unavailable }) =>
                    <option key={scale} value={scale} disabled={unavailable}>{label}{dimensions ? " (" + dimensions + ")" : unavailable ? " (unavailable)" : ""}</option>)}
                </select>
              </label>
              <Button size="compact" className="button compact" disabled={!desktopMode || !scene || !profile || !windowRange || !windowOptions
                || anyWindowPending || unresolvedWindows.length > 0 || windowCopyIssue !== null}
                onClick={() => { void captureWindow(false); }}>Capture native window</Button>
              <Button size="compact" className="button compact" disabled={!desktopMode || (!currentWindowReceipt && !previousWindowReceipt) || anyWindowPending}
                onClick={() => { void captureWindow(true); }}>{previousWindowReceipt ? "Reuse unchanged window" : "Reuse original window"}</Button>
              <Button size="compact" className="button compact" onClick={() => onInspectRender()}>Inspect saved Film</Button>
              {onInspectWindow && <Button size="compact" className="button compact" onClick={onInspectWindow}>Inspect original jobs</Button>}
            </div>
            <p id={qualityHintId} className="production-help">Choose the resolution for your next preview capture.</p>
            {!desktopMode && <p role="status">Native window capture requires the installed desktop runtime.</p>}
            {windowInputIssue && <p role="status">{windowInputIssue}</p>}
            {cutRange && windowRange && <p aria-label="Selected native window coordinates">
              Source frames {windowRange.start} to {windowRange.end} (end excluded). Cut {formatTime(seconds(cutRange.start), rate, mode)} to {formatTime(seconds(cutRange.end), rate, mode)}.
            </p>}
            {anyWindowPending && <p role="status">Waiting for the original window request. No native request will be retried.</p>}
            {(windowCopyIssue || (unresolvedWindows.length > 0 && !anyWindowPending)) && <p role="alert">
              {windowCopyIssue ?? "Capture outcome UNKNOWN for retained original request(s) " + unresolvedWindows.map(intent => intent.request_id).join(", ")
                + ". This saved revision remains blocked. Jobs can inspect original operations; it does not clear these markers or recover preview tokens."}
            </p>}
            {windowEditor.error && <p role="alert">{windowEditor.error}</p>}
            {currentWindowReceipt && <div role="status" aria-label="Native window evidence" className="program-window-evidence">
              <div className="preview-window-summary">
                <strong>Preview only</strong>
                <span>Verification {currentWindowReceipt.response.window.validation.verdict}</span>
              </div>
              {currentWindowReceipt.response.window.original_revision !== undefined &&
                <p>Original PNGs from revision {currentWindowReceipt.response.window.original_revision}. Film inputs and raster matched the current revision.</p>}
              {currentWindowReceipt.response.window.raster && <p>Provider-rendered {currentWindowReceipt.response.window.raster.scale} raster: {currentWindowReceipt.response.window.raster.width} x {currentWindowReceipt.response.window.raster.height}. Not full-resolution fidelity evidence.</p>}
              <p>Source frames {currentWindowReceipt.response.window.source_window.start} to {currentWindowReceipt.response.window.source_window.end} (end excluded). Coverage {currentWindowReceipt.response.window.validation.native_frame_coverage}.</p>
              <details className="program-window-details">
                <summary><DisclosureChevron />Capture details</summary>
                {cutRange && <p>Exact selected-cut seconds [{cutRange.start.num}/{cutRange.start.den}, {cutRange.end.num}/{cutRange.end.den}).</p>}
                <p>Source [{currentWindowReceipt.response.window.source_window.start}, {currentWindowReceipt.response.window.source_window.end}); segment [{currentWindowReceipt.response.window.segment_window.start}, {currentWindowReceipt.response.window.segment_window.end}); original prefix [0, {currentWindowReceipt.response.window.original_prefix.end}); local PNG [0, {currentWindowReceipt.response.preview.frame_count}).</p>
                <p>{currentWindowReceipt.response.window.cost.original_prefix_pngs} original prefix PNGs; {currentWindowReceipt.response.window.cost.selected_pngs} selected; {currentWindowReceipt.response.window.cost.reused_original_pngs} reused; {currentWindowReceipt.response.window.cost.start_calls_observed} fresh authenticated start calls. Internal simulation: not observed.</p>
                <p>{currentWindowReceipt.response.window.cost.cached_png_bytes_returned} cached PNG bytes returned; {currentWindowReceipt.response.window.cost.cache_payload_bytes_admitted} cache payload bytes admitted. These are not physical disk-I/O counters.</p>
              </details>
              {!windowFrame && <p>The source playhead is outside this window. No frame is current and no edge frame is substituted.</p>}
            </div>}
          </div>
        </details>;

  return (
    <section className="preview-wrap" ref={previewPane} aria-label="Program preview" tabIndex={-1} data-scene-form-saved
      data-compact-program={compactProgram || undefined} data-program-source-switch={(!compactProgram && hasOtherSource) || undefined}
      onKeyDown={event => {
        if (event.defaultPrevented || event.key !== "Escape" || !compactProgram || !detailsOpen) return;
        event.preventDefault();
        event.stopPropagation();
        setDetailsOpen(false);
        detailsButton.current?.focus();
      }}>
      <div className="preview-toolbar">
        <div className="preview-mode">
          <h2 className="preview-title">Program</h2>
          <span className="preview-source" role="status" aria-label="Program source">
            {compactProgram ? <>
              <span aria-hidden="true" data-studio-tooltip={sourceLabel}>{showingWindow ? "Window preview" : showingNative ? "Native frame" : "Design preview"}</span>
              <span className="sr-only">{sourceLabel}</span>
            </> : <span>{sourceLabel}</span>}
            {sourceDetail && <span className="preview-source-detail">{sourceDetail}</span>}
          </span>
          {!compactProgram && sourceSwitch}
          {!compactProgram && <span className="program-header-spacer" aria-hidden="true" />}
          {!compactProgram && receiptStatus && <div className="program-render-status">{receiptStatus}</div>}
          {!compactProgram && windowCapture}
          {onOpenChangeFiles && <div className="program-file-actions">
            <Button size="compact" className="button compact program-change-files" aria-label="Change files" data-studio-tooltip="Change files"
              aria-haspopup="dialog" onClick={event => onOpenChangeFiles(event.currentTarget)}>
              <FileDiff size={16} aria-hidden="true" />
            </Button>
          </div>}
          {programSeek && <ProgramGuideOptions guides={guides} onChange={changeGuides}
            windowCaptureNote={!desktopMode && Boolean(onWindowEditors) && !compactProgram}
            quality={desktopMode && onWindowEditors && scene && profile && selectedQuality
              ? { summary: selectedQuality.dimensions ?? selectedQuality.label, open: openWindowQuality } : undefined} />}
          {compactProgram && <Button size="compact" className="button compact program-details-toggle" ref={detailsButton}
            aria-label="Program details" data-studio-tooltip="Program details" data-suppress-studio-tooltip={detailsOpen || undefined}
            aria-expanded={detailsOpen}
            aria-controls={metadataId + " " + sourceActionsId} onClick={() => setDetailsOpen(open => !open)}>
            <Info size={16} aria-hidden="true" />
          </Button>}
          <div className="program-preview-metadata" id={metadataId} hidden={detailsHidden}>
            {compactProgram && sourceDetail && <span className="preview-source-detail-expanded">{sourceDetail}</span>}
            {(compactProgram || showingHistorical) && <div className="preview-revisions" role="group" aria-label="Program revisions">
            {showingHistorical && recovery.frame &&
              <span className="preview-revision preview-revision-historical">Source r{recovery.frame.sourceRevision}</span>}
            <span className="preview-revision">Project r{project.revision}</span>
          </div>}
          {hasPicture && <div className="frame-meta" role="group" aria-label="Displayed scene and renderer">
            <strong>{showingHistorical ? recovery.frame!.sceneName : displayScene?.name}</strong>
            <span>{showingHistorical ? "Retained native PNG" : displayScene && rendererLabels[displayScene.renderer]}</span>
          </div>}
          </div>
        </div>
        <div className="program-preview-actions" id={sourceActionsId} hidden={detailsHidden}>
        {onReturnToJobs && <Button size="compact" className="button compact" onClick={onReturnToJobs}>
          <ArrowLeft size={14} aria-hidden="true" /> Back to jobs
        </Button>}
        {onReturnToDependencies && <Button size="compact" className="button compact" onClick={onReturnToDependencies}>
          <ArrowLeft size={14} aria-hidden="true" /> Back to dependencies
        </Button>}
        {onReturnToReview && <Button size="compact" className="button compact" onClick={onReturnToReview}>
          <ArrowLeft size={14} aria-hidden="true" /> Back to review
        </Button>}
        {onReturnToFilmTiming && <Button size="compact" className="button compact" onClick={onReturnToFilmTiming}>
          <ArrowLeft size={14} aria-hidden="true" /> Back to delivery check
        </Button>}
        {onOpenNativeSources && <Button size="compact" className="button compact" ref={sourceLauncher} onClick={onOpenNativeSources}>
          <FolderOpen size={14} aria-hidden="true" /> Open native sources
        </Button>}
        {compactProgram && sourceSwitch}
        {!editorialPlayback && <div className="timecode">{formatTime(playhead, rate, mode, exactPlayhead)}</div>}
        {compactProgram && windowCapture}
        {compactProgram && <div className="program-preview-evidence">{programContext}</div>}
        </div>
      </div>
      {reviewFraming}
      <div className="program-fullscreen-surface" ref={programFullscreenSurface}>
      <div className="preview-stage" ref={programStage}
        data-program-rulers={Boolean(programSeek && hasPicture && guides.rulers) || undefined}>
        <div ref={programPicture} className={"safe-frame" + (hasPicture ? "" : " no-picture")} data-program-guides={Boolean(programSeek) || undefined}>
          {hasPicture && displayScene && (
            <>
              {hasProgramDesign && !showingNative && !showingWindow && !showingAv && !showingHistorical &&
                <ProgramDesignStudy project={project} scene={displayScene} time={relative} profile={profile}/>}
              {!programSeek && <div className="preview-progress" aria-hidden="true">
                <span style={{ width: `${Math.max(4, (relative / Math.max(seconds(displayScene.duration), 1)) * 100)}%` }} />
              </div>}
            </>
          )}
          {!hasPicture && (
            <div className="empty-stage">
              {displayScene ? (
                <>
                  <h3>{displayScene.name}</h3>
                  <span>{emptyCanvas ? "No Canvas objects yet" : canEditCanvas
                    ? "No Program preview for these objects" : hasSceneCode ? "Open it in the desktop app to see it move" : "Preview requires a render"}</span>
                  {canEditCanvas ? onOpenSceneCanvas && (
                    <Button size="compact" className="button compact" onClick={() => onOpenSceneCanvas(displayScene)}>Open Canvas</Button>
                  ) : !hasSceneCode && (
                    <Button size="compact" className="button compact" onClick={() => onInspectRender(displayScene)}>Open Render</Button>
                  )}
                </>
              ) : project.scenes.length === 0 ? (
                <>
                  <h3>No scenes yet</h3>
                  {onAddScene && <Button size="compact" className="button compact" data-scene-form-launcher onClick={onAddScene}>Add a scene</Button>}
                </>
              ) : (
                <>
                  <h3>No picture at this time</h3>
                  {hasNextScene
                    ? <span>Next scene at {formatTime(nextSceneAt, rate, mode)}</span>
                    : project.scenes.length > 0 && <span>The playhead is past the last scene.</span>}
                  {(hasNextScene || showSelectedScene) && <div className="program-gap-actions">
                    {hasNextScene && <Button variant="primary" size="compact" className="button button-primary compact"
                      onClick={() => showSceneAt(nextSceneAt)}>Go to next scene</Button>}
                    {showSelectedScene && <Button variant={hasNextScene ? "secondary" : "primary"} size="compact" className={hasNextScene ? "button compact" : "button button-primary compact"}
                      onClick={() => showSceneAt(selectedSceneAt)}>Go to selected scene</Button>}
                  </div>}
                </>
              )}
            </div>
          )}
          {desktopMode && profile && <ProgramScene project={project} scene={showingScene ? displayScene : null} deliverableId={profile.id}
            time={relative} playing={editorialPlaying} onPause={onPauseEditorial} commitEdit={onSceneEdit} />}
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
              windowReceipt={currentWindowReceipt} />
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
              playheadMediaClock={playheadMediaClock}
              onMediaPlay={onPauseEditorial}
              onMediaTime={(mediaTime, mediaClock) => {
                const editorial = editorialTimeForMasterMedia(project, nativeAv, mediaTime);
                if (editorial !== null) {
                  if (onMediaSeek) onMediaSeek(editorial, mediaClock);
                  else onSeek(editorial);
                }
              }}
            />
          )}
        </div>
        {programSeek && hasPicture && (guides.grid || guides.rulers || guides.safeZone !== "off") &&
          <ProgramPictureGuides picture={programPicture} stage={programStage} guide={guides} />}
        {onAttachFrameAnnotation && onAnnotationMarks && <ProgramAnnotations picture={programPicture} stage={programStage}
          controls={annotationControls} anchor={annotationAnchor} saved={annotationMarks ?? []}
          onSaveMarks={onAnnotationMarks} onRemove={annotation => onAttachFrameAnnotation(annotation, "remove")} onUpdate={annotation => onAttachFrameAnnotation(annotation, "update")} onPause={() => {
            onPauseEditorial();
            programPicture.current?.querySelector("video")?.pause();
          }} onAttach={attachAnnotation} />}
        {onAttachFrameAnnotation && compactAnnotations && <div className="program-annotation-controls-slot compact" ref={setAnnotationControls} />}
      </div>
      <footer className="preview-footer">
        {editorialPlayback && <div className="program-playback" data-program-scrub={Boolean(programSeek) || undefined}>
          {programSeek && <SceneScrub scenes={scrubScenes} markers={scrubMarkers} playhead={playhead} total={programSeek.end.value}
            rate={rate} mode={mode} at={exactPlayhead} disabled={programSeek.end.value <= 0}>
            <ProgramScrub at={exactPlayhead} playhead={playhead} rate={rate} mode={mode}
              end={programSeek.end} onSeek={programSeek.seek} onPreview={programSeek.preview} />
          </SceneScrub>}
          <TimeReadout current={formatTime(playhead, rate, mode, exactPlayhead)}
            length={programSeek ? formatTime(programSeek.end.value, rate, mode, programSeek.end.at) : undefined}
            timebase={timebaseNode} />
          <TransportDock playing={editorialPlaying} togglePlayback={editorialPlayback.togglePlayback}
            stepFrame={editorialPlayback.stepFrame} scenes={programSeek ? editorialPlayback.scenes : undefined} />
          <div className="program-bar-tools">
            {editorialPlayback.loop && <SharedIconButton className="icon-button program-bar-tool program-loop" icon={Repeat} label="Loop scene"
              shape="round" iconSize={16} pressed={editorialPlayback.loop.on} data-shortcut="toggle-loop" onClick={editorialPlayback.loop.toggle} />}
            {editorialPlayback.onMarkFrame && <SharedIconButton className="icon-button program-bar-tool program-mark" icon={Flag} label="Mark this frame"
              shape="round" iconSize={16} data-shortcut="add-marker" onClick={editorialPlayback.onMarkFrame} />}
            {onAttachFrameAnnotation && !compactAnnotations && <div className="program-annotation-controls-slot" ref={setAnnotationControls} />}
            {programSeek && <ProgramFullscreen surface={programFullscreenSurface} available={hasPicture} exitRequest={programExitRequest} />}
          </div>
        </div>}
        {!editorialPlayback && !compactProgram && timebaseNode}
      </footer>
      </div>
      {(recovery.frame || recovery.error) && <div className="preview-recovery-status" aria-label="Preview recovery status"
        style={{ padding: "0.6rem 1rem", borderTop: "1px solid var(--border)", fontSize: "0.78rem", lineHeight: 1.5 }}>
        {recovery.frame && <span role="status">{recovery.busy ? "Saving the decoded preview for reopening…"
          : recovery.confirmed ? "Recovery copy confirmed for reopening. It remains historical and cannot certify a current render."
          : recovery.owned.length > 0
            ? "Decoded preview is available in this session. Its recovery copy is not confirmed. An earlier saved copy is preserved."
            : "Decoded preview is available in this session. Its recovery copy is not confirmed. Retry recovery before closing Studio."}</span>}
        {recovery.error && <p role="alert">{recovery.error}</p>}
        {showingHistorical && <p>No current render is shown. Inspect its status in Deliver to request a new authorized render.</p>}
        {recovery.error && <Button size="compact" className="button compact" disabled={recovery.busy}
          onClick={recovery.retry}>Retry preview recovery</Button>}
        {recovery.frame && recovery.confirmed && recovery.frame.writerId === recovery.writerId &&
          <Button size="compact" className="button compact" disabled={recovery.busy}
            onClick={() => void recovery.discard()}>Remove my retained preview</Button>}
        {recovery.canDiscardEarlier && <Button size="compact" className="button compact" disabled={recovery.busy}
          onClick={() => void recovery.discardEarlier()}>Remove my earlier recovery copy</Button>}
        {recovery.damagedOwned.length > 0 && <Button size="compact" className="button compact" disabled={recovery.busy}
          onClick={() => void recovery.discardDamaged()}>Remove my damaged recovery copy</Button>}
      </div>}
    </section>
  );
}

function StoryboardView({
  project,
  selectedSceneId,
  onSelect,
  rate,
  mode,
  onEditTiming,
  onOpenCanvas,
  onEditObjective,
  onAddScene,
}: {
  project: Project;
  selectedSceneId: string | null;
  onSelect: (id: string) => void;
  rate: RationalTime;
  mode: TimecodeMode;
  onEditTiming: () => void;
  onOpenCanvas: () => void;
  onEditObjective: () => void;
  onAddScene: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const viewport = useRef<HTMLDivElement>(null);
  const storyList = useRef<HTMLDivElement>(null);
  const captureBoards = project.production_design?.capture_boards;
  const rows = useMemo(() => {
    const captureScenes = new Set(captureBoards?.map(board => board.scene_id));
    return project.scenes.map(scene => ({
      scene, canPreview: !captureScenes.has(scene.id) && canPreviewProjectScene(scene),
    }));
  }, [project.scenes, captureBoards]);
  const visible = useVisibleSceneThumbnails(viewport, storyList, rows);
  const background = canvasBackground(project.visual_language.palette);
  const ink = inheritedTextInk(project.visual_language.palette);

  return (
    <div className="workspace-scroll storyboard-view" ref={viewport}>
      <header className="workspace-heading">
        <h2 ref={heading} tabIndex={-1} data-scene-form-saved>Storyboard</h2>
        <div className="storyboard-actions">
          {selectedSceneId && <>
            <Button className="button" onClick={onEditObjective}>Edit objective</Button>
            <Button className="button" onClick={onEditTiming}>Edit beat timeline</Button>
            <Button className="button" onClick={onOpenCanvas}>Open in Canvas <MoveRight size={14} aria-hidden="true" /></Button>
          </>}
          {rows.length > 0 && <Button size="compact" className="button compact" icon={Plus} data-scene-form-launcher onClick={onAddScene}>Add blank scene</Button>}
        </div>
      </header>
      {!rows.length ? (
        <div className="storyboard-empty">
          <p>No scenes yet</p>
          <Button variant="primary" size="compact" className="button button-primary compact" data-scene-form-launcher onClick={onAddScene}>Add a scene</Button>
        </div>
      ) : (
        <div className="storyboard-strip" role="group" aria-label="Scenes in storyboard order" ref={storyList}>
          {rows.map(({ scene, canPreview }) => (
            <button
              key={scene.id}
              type="button"
              className="story-card"
              aria-pressed={scene.id === selectedSceneId}
              data-scene-preview-id={canPreview ? scene.id : undefined}
              onClick={() => onSelect(scene.id)}
            >
              <ProjectSceneThumbnail scene={scene} visible={canPreview && visible.has(scene.id)}
                background={background} ink={ink} cameraReframes={project.production_design?.camera_reframes} />
              <span className="story-copy">
                <strong>{scene.name}</strong>
                {scene.objective && <span className="story-objective">{scene.objective}</span>}
              </span>
              <StatusPill state={scene.status} />
              <span className="story-meta">
                <span>{rendererLabels[scene.renderer]}</span>
                <span className="num">{formatTime(seconds(scene.duration), rate, mode)}</span>
              </span>
            </button>
          ))}
        </div>
      )}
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
            <Button variant="primary"
              className="button button-primary"
              disabled={!dirty}
              onClick={() => commit({ type: "rename_project", title: title.trim() })}
            >
              Save title
            </Button>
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
      <section className="narrative-sheet" aria-label="Scene objective editor">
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
          <Button variant="primary"
            className="button button-primary"
            disabled={!dirty}
            onClick={() => commit({
              type: "update_scene_objective",
              scene_id: scene.id,
              objective: objective.trim(),
            })}
          >
            Save objective
          </Button>
        </div>
      </section>
    </div>
  );
}

function AlternativesView({ scene }: { scene: Scene | null }) {
  const [choice, setChoice] = useState<"A" | "B" | "C">("B");
  if (!scene) {
    return <EmptyWorkspace icon={GitCompareArrows} title="No comparison target" body="Select a scene before generating or comparing structural alternatives." />;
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

type PortableExportAction = "export" | "verify_export" | "choose_export";
type PortableExportResult =
  | { kind: "success"; title: string; summary: string; destination: string }
  | { kind: "error"; title: string; message: string; changeDestination: boolean };

const portableExportCopy = {
  reviewFont: "Review font copies",
  reviewFontNamed: (name: string) => "Review font copies for " + name,
  exported: "Bundle exported",
  verified: (revision: number) => "Verified existing bundle against saved r" + revision,
  verifiedSummary: "Project, history and original files match.",
  failure: {
    export: "Bundle could not be exported",
    verify_export: "Bundle could not be verified",
    choose_export: "Destination could not be selected",
  },
  destinationExists: "The export destination already exists.",
  changeDestination: "Change destination",
};

function DeliverView({
  project,
  scene,
  playhead,
  onAddScene,
  onOpenCanvas,
  onReviewFilmTiming,
  renderResume,
  savedRenderResume,
  onConfigureRuntime,
  onReturnToNativeInspection,
  onReturnToJobs,
  onInspectDeliveryJobs,
  framingResume,
  captionResume,
  audioTargetsEntry,
  frameRateEntry,
  onRevealBackup,
  onRevealReviewHandoff,
  onReturnToReview,
  rememberedProfileId,
  onSelectProfile,
  commit,
  commitRecipe,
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
  scene: Scene | null;
  playhead: number;
  onAddScene: () => void;
  onOpenCanvas: OpenDeliveryCanvas;
  onReviewFilmTiming: (target: DeliveryFilmTimingTarget) => void;
  renderResume?: DeliveryRenderResume;
  savedRenderResume?: DeliverySavedRenderResume;
  onConfigureRuntime: OpenDeliveryRuntimeSetup;
  onReturnToNativeInspection?: () => void;
  onReturnToJobs?: () => void;
  onInspectDeliveryJobs: (profileId: string, motionRequestId?: string, returnProfileId?: string) => void;
  framingResume?: DeliveryFramingResume;
  captionResume?: DeliveryCaptionResume;
  audioTargetsEntry?: DeliveryAudioTargetsEntry;
  frameRateEntry?: DeliveryFrameRateEntry;
  onRevealBackup?: () => void;
  onRevealReviewHandoff?: () => void;
  onReturnToReview?: () => void;
  rememberedProfileId?: string;
  onSelectProfile: (profileId: string) => void;
  commit: (change: Change) => Promise<void>;
  commitRecipe: (change: Change) => Promise<Project>;
  desktopMode: boolean;
  onImportBundle: (path: string, plan: PortableBundlePlan) => Promise<Project>;
  retainedImportPending: boolean;
  onReviewRetainedImport: () => void;
  onOpenAudio: (target?: DeliveryAudioTarget) => void;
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
  const [fontReview, setFontReview] = useState<{
    scope: string; digest: string; launcher: HTMLButtonElement; closeOnReturn: boolean;
  } | null>(null);
  const portableScope = timelineSelectionScope(project);
  const activeFontReview = fontReview?.scope === portableScope ? fontReview : null;
  useEffect(() => {
    setFontReview(current => current?.scope === portableScope ? current : null);
  }, [portableScope]);
  const portableSection = useRef<HTMLElement>(null);
  const portableFontOptions = useRef<HTMLDetailsElement>(null);
  const deliveryView = useRef<HTMLDivElement>(null);
  const [deliveryNavigationHost, setDeliveryNavigationHost] = useState<HTMLDivElement | null>(null);
  const [deliveryPreviewHost, setDeliveryPreviewHost] = useState<HTMLDivElement | null>(null);
  const narrowDelivery = useCompactLayout("(max-width: 720px)");
  const shortDelivery = useCompactLayout("(max-height: 520px)");
  const [deliveryPreviewStacked, setDeliveryPreviewStacked] = useState<boolean | null>(null);
  const compactDeliveryProfiles = narrowDelivery || (shortDelivery && deliveryPreviewStacked === true);
  useLayoutEffect(() => {
    const viewport = deliveryView.current;
    if (!viewport || !deliveryPreviewHost) return;
    const update = () => setDeliveryPreviewStacked(
      getComputedStyle(deliveryPreviewHost).getPropertyValue("--delivery-preview-stacked").trim() === "1");
    const resize = new ResizeObserver(update);
    resize.observe(viewport);
    update();
    return () => resize.disconnect();
  }, [deliveryPreviewHost]);
  useLayoutEffect(() => {
    if (!onRevealBackup || !deliveryNavigationHost || deliveryPreviewStacked === null) return;
    const frame = requestAnimationFrame(() => {
      if (portableSection.current && revealDeliverySection(portableSection.current)) onRevealBackup();
    });
    return () => cancelAnimationFrame(frame);
  }, [deliveryNavigationHost, deliveryPreviewStacked, onRevealBackup]);
  useLayoutEffect(() => {
    if (!onRevealReviewHandoff || !deliveryNavigationHost || deliveryPreviewStacked === null) return;
    const frame = requestAnimationFrame(() => {
      const surface = deliveryView.current;
      const target = surface?.querySelector<HTMLElement>("#delivery-export")
        ?? surface?.querySelector<HTMLElement>("#delivery-profile-settings");
      if (target && revealDeliverySection(target)) onRevealReviewHandoff();
    });
    return () => cancelAnimationFrame(frame);
  }, [deliveryNavigationHost, deliveryPreviewStacked, onRevealReviewHandoff]);
  const [bundleInspection, setBundleInspection] = useState<{
    path: string;
    plan: PortableBundlePlan;
  } | null>(null);
  const bundlePlan = bundleInspection && bundleInspection.path === importPath.trim()
    ? bundleInspection.plan : null;
  const [portableBusy, setPortableBusy] = useState<"export" | "inspect" | "import" | "choose" | "choose_export" | "verify_export" | null>(null);
  const [portableImportStatus, setPortableImportStatus] = useState<string | null>(null);
  const [portableImportError, setPortableImportError] = useState<{ stage: "source" | "inspect" | "import"; message: string } | null>(null);
  const importPathInput = useRef<HTMLInputElement>(null);
  const inspectionLauncher = useRef<HTMLButtonElement>(null);
  const inspectionResult = useRef<HTMLHeadingElement>(null);
  const inspectionError = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const source = inspectionLauncher.current;
    if (!source || portableBusy === "inspect") return;
    inspectionLauncher.current = null;
    const target = bundlePlan ? inspectionResult.current : inspectionError.current;
    if (target && source === document.activeElement) revealDeliverySection(target);
  }, [bundlePlan, portableBusy, portableImportError]);
  const [exportFeedback, setExportFeedback] = useState<(PortableExportResult & { scope: string }) | null>(null);
  const exportPathInput = useRef<HTMLInputElement>(null);
  const exportFeedbackTarget = useRef<HTMLDivElement>(null);
  const exportFeedbackSource = useRef<HTMLButtonElement>(null);
  const activeExport = useRef<number | null>(null);
  const destinationPickerTurn = useRef(0);
  const destinationScope = JSON.stringify([desktopMode, project.id, project.generation, project.active_branch, project.revision]);
  const currentExportFeedback = exportFeedback?.scope === destinationScope ? exportFeedback : null;

  useLayoutEffect(() => {
    setPortableBusy(current => current === "choose_export" || current === "verify_export" || current === "export" ? null : current);
    return () => {
      destinationPickerTurn.current++;
      activeExport.current = null;
      exportFeedbackSource.current = null;
    };
  }, [destinationScope]);

  useLayoutEffect(() => {
    const source = exportFeedbackSource.current;
    exportFeedbackSource.current = null;
    if (currentExportFeedback && source === document.activeElement && exportFeedbackTarget.current) {
      revealDeliverySection(exportFeedbackTarget.current);
    }
  }, [currentExportFeedback]);

  const runExportAction = async (
    kind: PortableExportAction,
    source: HTMLButtonElement,
    operation: (isCurrent: () => boolean) => Promise<PortableExportResult | null>,
  ) => {
    if (!desktopMode || portableBusy !== null || activeExport.current !== null) return;
    const turn = ++destinationPickerTurn.current;
    activeExport.current = turn;
    const isCurrent = () => destinationPickerTurn.current === turn;
    const report = (result: PortableExportResult) => {
      if (!isCurrent()) return;
      exportFeedbackSource.current = source;
      setExportFeedback({ ...result, scope: destinationScope });
    };
    setPortableBusy(kind);
    if (kind === "export") setExportFeedback(null);
    try {
      const result = await operation(isCurrent);
      if (result) report(result);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      const exportCollision = "export destination already exists";
      const pickerCollision = "The export destination already exists. Choose a new folder name.";
      const changeDestination = (kind === "export"
          && (message === exportCollision || message === "export_project_bundle: " + exportCollision))
        || (kind === "choose_export" && message === pickerCollision);
      report({ kind: "error", title: portableExportCopy.failure[kind], changeDestination,
        message: changeDestination ? portableExportCopy.destinationExists : message });
    } finally {
      if (isCurrent()) {
        activeExport.current = null;
        setPortableBusy(null);
      }
    }
  };

  const chooseExportDestination = (source: HTMLButtonElement) =>
    runExportAction("choose_export", source, async isCurrent => {
      const path = await chooseBundleExportDestination(project, "portable_project");
      if (isCurrent() && path !== null && path !== exportPath) {
        setExportPath(path);
        setExportFeedback(null);
      }
      return null;
    });

  const verifyExistingExport = (source: HTMLButtonElement) =>
    runExportAction("verify_export", source, async isCurrent => {
      const path = await choosePortableProjectSource("folder");
      if (!isCurrent() || path === null) return null;
      setExportFeedback(null);
      const result = await verifyProjectBundleExport(project, path);
      return { kind: "success", title: portableExportCopy.verified(project.revision),
        summary: portableExportCopy.verifiedSummary, destination: result.destination };
    });

  const exportBundle = (source: HTMLButtonElement) => {
    const path = exportPath.trim();
    if (!path || portableReport.blocking.length > 0) return;
    return runExportAction("export", source, async isCurrent => {
      const result = await exportProjectBundle(project, path, () => {
        if (!isCurrent()) throw new Error("The project or delivery view changed. Choose the export destination again.");
      });
      assertPortableExportReceipt(portableReport, result);
      return { kind: "success", title: portableExportCopy.exported,
        summary: "Saved r" + portableReport.revision + " with " + result.blob_count +
          (result.blob_count === 1 ? " original file" : " original files") +
          " (" + formatByteCount(result.total_blob_bytes) + ").",
        destination: result.destination };
    });
  };

  const chooseImportSource = async (kind: PortableProjectSourceKind) => {
    if (!desktopMode || portableBusy !== null || activeExport.current !== null) return;
    setPortableBusy("choose");
    setPortableImportError(null);
    try {
      const path = await choosePortableProjectSource(kind);
      if (path !== null && path !== importPath.trim()) {
        setImportPath(path);
        setBundleInspection(null);
        setPortableImportStatus(null);
      }
    } catch (reason) {
      setPortableImportError({ stage: "source", message: reason instanceof Error ? reason.message : String(reason) });
    } finally {
      setPortableBusy(null);
    }
  };

  const inspectBundle = async (source: HTMLButtonElement) => {
    const path = importPath.trim();
    if (!desktopMode || !path || portableBusy !== null || activeExport.current !== null || inspectionLauncher.current) return;
    inspectionLauncher.current = source;
    setPortableBusy("inspect");
    setBundleInspection(null);
    setPortableImportStatus(null);
    setPortableImportError(null);
    try {
      const plan = await inspectProjectBundle(path);
      setBundleInspection({ path, plan });
    } catch (reason) {
      setBundleInspection(null);
      setPortableImportError({ stage: "inspect", message: reason instanceof Error ? reason.message : String(reason) });
    } finally {
      setPortableBusy(null);
    }
  };

  const importBundle = async () => {
    const inspected = bundleInspection;
    if (!desktopMode || portableBusy !== null || activeExport.current !== null
      || retainedImportPending || !inspected || inspected.path !== importPath.trim()) return;
    setPortableBusy("import");
    setPortableImportStatus(null);
    setPortableImportError(null);
    try {
      const imported = await onImportBundle(inspected.path, inspected.plan);
      setPortableImportStatus("Imported " + imported.title + " at revision " + imported.revision +
        " with a fresh execution generation.");
      setBundleInspection(null);
    } catch (reason) {
      setPortableImportError({ stage: "import", message: reason instanceof Error ? reason.message : String(reason) });
    } finally {
      setPortableBusy(null);
    }
  };

  return (
    <div className="workspace-scroll deliver-view" ref={deliveryView}>
      <header className="workspace-heading">
        <div>
          <h2>Deliver</h2>
        </div>
        <nav className="delivery-handoffs" aria-label="Editable handoffs">
          <a className="button compact" href="#delivery-otio-cut-review" onClick={jumpToDeliverySection}>OTIO cut review</a>
        </nav>
      </header>

      <div ref={setDeliveryNavigationHost} className="delivery-navigation-host" />
      <div ref={setDeliveryPreviewHost} className="delivery-preview-host" />
      <DeliveryProfiles navigationHost={deliveryPreviewStacked === null ? null : deliveryNavigationHost}
        previewHost={deliveryPreviewStacked === null ? null : deliveryPreviewHost}
        compactProfiles={compactDeliveryProfiles} useProfileRail={deliveryPreviewStacked === false} project={project} scene={scene} playhead={playhead}
        onAddScene={onAddScene} onOpenCanvas={onOpenCanvas}
        onReviewFilmTiming={onReviewFilmTiming}
        renderResume={renderResume} savedRenderResume={savedRenderResume} onConfigureRuntime={onConfigureRuntime}
        onReturnToNativeInspection={onReturnToNativeInspection} framingResume={framingResume}
        captionResume={captionResume} audioTargetsEntry={audioTargetsEntry} frameRateEntry={frameRateEntry}
        rememberedProfileId={rememberedProfileId} onSelectProfile={onSelectProfile}
        onReturnToJobs={onReturnToJobs} onInspectDeliveryJobs={onInspectDeliveryJobs} onReturnToReview={onReturnToReview}
        commit={commit} commitRecipe={commitRecipe} desktopMode={desktopMode}
        onOpenAudio={onOpenAudio} currentProjectState={currentProjectState}
        renderEvidence={renderEvidence} onRenderEvidence={onRenderEvidence}
        avEvidence={avEvidence} onAvEvidence={onAvEvidence}
        multiAvEvidence={multiAvEvidence} onMultiAvEvidence={onMultiAvEvidence}
        exportEvidence={exportEvidence} onExportEvidence={onExportEvidence} />

      <OtioCutReviewWorkbench key={["otio", project.id, project.generation, project.active_branch].join(":")}
        project={project} commit={commitRecipe} desktopMode={desktopMode} busy={portableBusy !== null}/>

      <HyperframesSourceWorkbench key={["hyperframes", project.id, project.generation, project.active_branch].join(":")}
        project={project} desktopMode={desktopMode}/>

      <section ref={portableSection} id="delivery-portable-project" className="portable-project"
        tabIndex={-1} aria-labelledby="portable-project-title">
        <header className="portable-heading">
          <div>
            <h2 id="portable-project-title">Portable project</h2>
            <span>Back up this project with its history and original assets.</span>
          </div>
        </header>
        {!desktopMode && <p className="portable-runtime-note">
          Desktop filesystem capability is required. Open this project in the desktop app to export or import a bundle.
        </p>}

        {portableReport.blocking.length > 0 && (
          <div className="portable-message error" role="alert" aria-label="Portable export blocked by missing originals">
            <strong>Export blocked until original materials are resolved</strong>
            <span>Resolve the missing files or permissions below.</span>
            <ul>{portableReport.blocking.map(issue => (
              <li key={issue.kind + ":" + issue.id}>
                {issue.kind === "font_copy_permission" ? <div className="portable-font-blocker">
                  <div><strong>{issue.label}</strong><span>{issue.reason}</span></div>
                  <Button size="compact" className="button compact"
                    aria-label={portableExportCopy.reviewFontNamed(issue.label)}
                    disabled={portableBusy !== null}
                    onClick={event => {
                      const options = portableFontOptions.current;
                      const closeOnReturn = activeFontReview?.closeOnReturn ?? !options?.open;
                      if (options) options.open = true;
                      setFontReview({ scope: portableScope, digest: issue.id, launcher: event.currentTarget, closeOnReturn });
                    }}>
                    {portableExportCopy.reviewFont}
                  </Button>
                </div> : <><strong>{issue.label}</strong> — {issue.reason}</>}
              </li>
            ))}</ul>
          </div>
        )}
        <div className="portable-plan portable-export-scope" aria-label="Portable original source coverage">
          <div><span>Source revision</span><strong>r{portableReport.revision}</strong></div>
          <div><span>Expected originals</span><strong>{portableReport.expected_unique_blob_count} unique files from {portableReport.asset_count} assets</strong></div>
        </div>
        <div className="portable-operation">
          <div className="portable-operation-copy">
            <strong>Export active project</strong>
            <span>Creates a new directory and refuses to overwrite an existing destination.</span>
          </div>
          <label>
            <span className="field-label">Destination path</span>
            <input
              ref={exportPathInput}
              aria-label="Portable export path"
              value={exportPath}
              disabled={!desktopMode || portableBusy !== null}
              placeholder="/absolute/path/project.motionwright"
              onChange={(event) => {
                setExportPath(event.target.value);
                setExportFeedback(null);
              }}
            />
          </label>
          <div className="portable-actions">
            {desktopMode && (
              <Button variant={!exportPath.trim() && portableReport.blocking.length === 0 ? "primary" : "secondary"} className={!exportPath.trim() && portableReport.blocking.length === 0
                ? "button button-primary" : "button"} aria-disabled={portableBusy !== null}
                onClick={event => void chooseExportDestination(event.currentTarget)}>Choose portable bundle destination</Button>
            )}
            <Button variant="primary"
              className="button button-primary"
              disabled={!desktopMode || !exportPath.trim() || portableReport.blocking.length > 0}
              aria-disabled={portableBusy !== null}
              onClick={event => void exportBundle(event.currentTarget)}
            >
              {portableBusy === "export" ? "Exporting…" : "Export bundle"}
            </Button>
          </div>
          <div className="portable-export-feedback" data-has-result={Boolean(currentExportFeedback)}>
            <div role="status" aria-atomic="true"
              className={currentExportFeedback?.kind === "success" ? "portable-message success" : "sr-only"}
              tabIndex={currentExportFeedback?.kind === "success" ? -1 : undefined}
              ref={currentExportFeedback?.kind === "success" ? exportFeedbackTarget : undefined}>
              {currentExportFeedback?.kind === "success" && <>
                <CircleCheck size={16} aria-hidden="true" />
                <div>
                  <strong>{currentExportFeedback.title}</strong>
                  <span>{currentExportFeedback.summary}</span>
                </div>
              </>}
            </div>
            {currentExportFeedback?.kind === "success" && (
              <details className="portable-export-destination">
                <summary><DisclosureChevron />Show destination</summary>
                <p><bdi>{currentExportFeedback.destination}</bdi></p>
              </details>
            )}
            {currentExportFeedback?.kind === "error" && <>
              <div className="portable-message error" role="alert" tabIndex={-1} ref={exportFeedbackTarget}>
                <div>
                  <strong>{currentExportFeedback.title}</strong>
                  <span>{currentExportFeedback.message}</span>
                </div>
              </div>
              {currentExportFeedback.changeDestination && <Button size="compact" className="button compact"
                disabled={portableBusy !== null} onClick={() => exportPathInput.current && revealDeliverySection(exportPathInput.current)}>
                {portableExportCopy.changeDestination}
              </Button>}
            </>}
          </div>
        </div>

        {desktopMode && retainedImportPending && (
          <div className="portable-message portable-actions portable-source-actions">
            <span role="status">Check the retained import before importing another project.</span>
            <Button className="button" disabled={portableBusy !== null}
              onClick={onReviewRetainedImport}>Review retained import</Button>
          </div>
        )}
        {portableImportError && (
          <div className="portable-inspection-recovery">
            <div className="portable-message error" role="alert" tabIndex={-1} ref={inspectionError}>
              <strong>{portableImportError.stage === "inspect" ? "Could not inspect this bundle" :
                portableImportError.stage === "import" ? "Import needs attention" : "Could not open the source picker"}</strong>
              <span>{portableImportError.message}</span>
            </div>
            {portableImportError.stage === "inspect" && <Button size="compact" className="button compact"
              onClick={() => importPathInput.current && revealDeliverySection(importPathInput.current)}>
              Change source
            </Button>}
          </div>
        )}
        {portableImportStatus && (
          <div className="portable-message success" role="status">
            <CircleCheck size={15} aria-hidden="true" />
            <span>{portableImportStatus}</span>
          </div>
        )}
        <details className="portable-scope-details detail-disclosure" data-delivery-disclosure>
          <summary><DisclosureChevron />Import a project</summary>
          <div className="portable-operation import-operation">
            <div className="portable-operation-copy">
              <strong>Inspect and import</strong>
              <span>Inspect a Motionwright folder or a Sequencewright archive (.json) before importing it.</span>
            </div>
            <label>
              <span className="field-label">Source path</span>
              <input
                ref={importPathInput}
                aria-label="Portable import path"
                value={importPath}
                disabled={!desktopMode || portableBusy !== null}
                placeholder="/absolute/path/project.motionwright"
                onChange={(event) => {
                  setImportPath(event.target.value);
                  setBundleInspection(null);
                  setPortableImportStatus(null);
                  setPortableImportError(null);
                }}
              />
            </label>
            <div className="portable-actions portable-source-actions">
              {desktopMode && <>
                <Button className="button" disabled={portableBusy !== null}
                  onClick={() => void chooseImportSource("folder")}>Choose project folder</Button>
                <Button className="button" disabled={portableBusy !== null}
                  onClick={() => void chooseImportSource("archive")}>Choose project archive</Button>
              </>}
              <Button
                className="button"
                disabled={!desktopMode || !importPath.trim() || (portableBusy !== null && portableBusy !== "inspect")}
                aria-disabled={portableBusy === "inspect" || undefined}
                onClick={event => void inspectBundle(event.currentTarget)}
              >
                {portableBusy === "inspect" ? "Inspecting…" : "Inspect bundle"}
              </Button>
            </div>
          </div>

          {bundlePlan && (
            <section className="portable-inspection-review" aria-labelledby="portable-inspection-heading">
              <h3 id="portable-inspection-heading" tabIndex={-1} ref={inspectionResult}>Bundle inspected</h3>
              <div className="portable-plan" aria-label="Portable bundle preflight">
                <div><span>Project</span><strong>{bundlePlan.title}</strong></div>
                <div><span>Revision</span><strong className="num">r{bundlePlan.revision}</strong></div>
                <div><span>Journal</span><strong>{bundlePlan.event_count} events</strong></div>
                <div><span>Assets</span><strong>{bundlePlan.blob_count} blobs totaling {formatByteCount(bundlePlan.total_blob_bytes)}</strong></div>
                <div><span>Authority</span><strong>{bundlePlan.migration_notes ? "New local project" : bundlePlan.rotates_generation ? "New generation on import" : "Unchanged"}</strong></div>
                {bundlePlan.migration_notes && <ul aria-label="Legacy archive migration notes">
                  {bundlePlan.migration_notes.map(note => <li key={note}>{note}</li>)}
                </ul>}
              </div>
            </section>
          )}
          <div className="portable-actions portable-import-confirm">
            <Button variant="primary"
              className="button button-primary"
              disabled={!desktopMode || retainedImportPending || !bundlePlan || portableBusy !== null}
              onClick={() => void importBundle()}
            >
              {portableBusy === "import" ? "Importing…" : "Import verified bundle"}
            </Button>
          </div>
        </details>
        <details className="portable-scope-details detail-disclosure">
          <summary><DisclosureChevron />Bundle details</summary>
          <div className="portable-plan">
            <div><span>Content locks</span><strong>{portableReport.saved_lock_count}</strong></div>
            <div><span>Measured tables</span><strong>{portableReport.saved_measured_table_count}</strong></div>
            <div><span>Native capsules</span><strong>{portableReport.saved_native_capsule_count}</strong></div>
          </div>
          {portableReport.external.length > 0 && (
            <section className="portable-dependencies" aria-label="Portable references not included">
              <h3>External dependencies</h3>
              <ul>{portableReport.external.map(issue => (
                <li key={issue.kind + ":" + issue.id}>
                  <strong>{issue.label}</strong>
                  <p>{issue.reason}</p>
                </li>
              ))}</ul>
            </section>
          )}
          {desktopMode && (
            <Button className="button secondary" aria-disabled={portableBusy !== null}
              onClick={event => void verifyExistingExport(event.currentTarget)}>
              {portableBusy === "verify_export" ? "Checking existing bundle…" : "Verify existing export"}
            </Button>
          )}
        </details>
        <details ref={portableFontOptions} className="portable-scope-details detail-disclosure">
          <summary><DisclosureChevron />Font permissions</summary>
          <FontPortableCopyEditor project={project} commit={commitRecipe} busy={portableBusy !== null} desktopMode={desktopMode}
            reviewRequest={activeFontReview ?? undefined} onBackToExport={() => {
              if (!activeFontReview) return;
              const launcher = activeFontReview.launcher;
              const exportField = exportPathInput.current;
              const target = launcher.isConnected && !launcher.disabled ? launcher
                : exportField && !exportField.disabled ? exportField : portableSection.current;
              if (activeFontReview.closeOnReturn && portableFontOptions.current) portableFontOptions.current.open = false;
              if (target) revealDeliverySection(target);
              setFontReview(null);
            }}/>
        </details>
      </section>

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

function describeProjectAssets(assets: Project["assets"], design: Project["production_design"]): AssetDescription[] {
  const captures = new Map(design?.captures?.map(capture => [capture.id, capture]));
  const captureLabels = new Map<string, Set<string>>();
  for (const board of design?.capture_boards ?? []) {
    for (const { capture_id, label } of board.entries) {
      const capture = captures.get(capture_id);
      if (!capture || !label.trim()) continue;
      for (const id of [capture.screenshot_asset_id, capture.manifest_asset_id, capture.fixture_state_asset_id]) {
        const labels = captureLabels.get(id) ?? new Set<string>();
        labels.add(label.trim());
        captureLabels.set(id, labels);
      }
    }
  }

  const nameCounts = new Map<string, number>();
  const contextCounts = new Map<string, number>();
  const descriptions = assets.map(asset => {
    const nameKey = asset.name.normalize("NFC").toLowerCase();
    const context = [...(captureLabels.get(asset.id) ?? [])].join(", ");
    const contextKey = JSON.stringify([nameKey, context.normalize("NFC").toLowerCase()]);
    const ordinal = (nameCounts.get(nameKey) ?? 0) + 1;
    nameCounts.set(nameKey, ordinal);
    contextCounts.set(contextKey, (contextCounts.get(contextKey) ?? 0) + 1);
    return { asset, nameKey, context, contextKey, ordinal };
  });

  return descriptions.map(({ asset, nameKey, context, contextKey, ordinal }) => {
    const qualifier = (nameCounts.get(nameKey) ?? 0) < 2 ? "" :
      context && contextCounts.get(contextKey) === 1 ? context :
        context ? context + " (Asset " + ordinal + ")" : "Asset " + ordinal;
    return { asset, context, qualifier };
  });
}

function formOwnsFocus(form: HTMLFormElement) {
  const { activeElement, body } = form.ownerDocument;
  return form.isConnected && (activeElement === body || form.contains(activeElement));
}

function ProjectAssetImportForm({ ingestAsset, onImported }: {
  ingestAsset: (path: string) => Promise<ImportedMedia | undefined>;
  onImported: (asset: ImportedMedia | undefined, formActive: boolean) => void;
}) {
  const [path, setPath] = useState("");
  const [operation, setOperation] = useState<"choose" | "import" | null>(null);
  const running = useRef(false);
  const [error, setError] = useState<string | null>(null);

  async function run(kind: "choose" | "import", action: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setOperation(kind);
    setError(null);
    try {
      await action();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      running.current = false;
      setOperation(null);
    }
  }

  return (
    <form className="asset-import-form" onSubmit={event => {
      event.preventDefault();
      const source = path.trim();
      if (!source) return;
      const form = event.currentTarget;
      void run("import", async () => {
        const asset = await ingestAsset(source);
        onImported(asset, formOwnsFocus(form));
      });
    }}>
      <input autoFocus aria-label="Local asset path" value={path} disabled={operation !== null}
        placeholder="File path" onChange={event => setPath(event.target.value)} />
      <Button className="button" disabled={operation !== null}
        onClick={() => void run("choose", async () => {
          const selected = await chooseAssetImportSource();
          if (selected !== null) setPath(selected);
        })}>
        <FolderOpen size={14} aria-hidden="true" /> {operation === "choose" ? "Choosing…" : "Choose file"}
      </Button>
      <Button variant="primary" type="submit" className="button button-primary" disabled={!path.trim() || operation !== null}>
        {operation === "import" ? "Importing…" : "Import"}
      </Button>
      {error && <span className="asset-import-error" role="alert">{error}</span>}
    </form>
  );
}

const PROJECT_RAIL_WIDTH_KEY = "motionwright.editor.project-rail-width.v1";
const WORKSPACE_NAVIGATION_KEY = "motionwright.editor.workspace-navigation-expanded.v1";
const PROJECT_RAIL_MIN_WIDTH = 172;
const PROJECT_RAIL_MAX_WIDTH = 390;

function readProjectRailWidth(): number | undefined {
  try {
    const width = Number(window.localStorage.getItem(PROJECT_RAIL_WIDTH_KEY));
    if (Number.isInteger(width) && width >= PROJECT_RAIL_MIN_WIDTH && width <= PROJECT_RAIL_MAX_WIDTH) return width;
  } catch {
    // The editor can still resize the rail for this session.
  }
}

function PanelResizeHandle({ width, onPreview, onResize, min = PROJECT_RAIL_MIN_WIDTH, max = PROJECT_RAIL_MAX_WIDTH,
  label = "Resize project rail", controls = "studio-project-rail", className = "project-rail-resize",
  side = "end", focusFallback = "#studio-project-rail-toggle",
}: {
  width: number;
  min?: number;
  max?: number;
  label?: string;
  controls?: string;
  className?: string;
  side?: "start" | "end";
  focusFallback?: string;
  onPreview: (width: number | undefined) => void;
  onResize: (width: number | undefined) => void;
}) {
  const drag = useRef<{ pointerId: number; x: number; width: number; direction: number } | null>(null);
  const bound = (value: number) => Math.max(min, Math.min(max, Math.round(value)));
  const direction = (target: HTMLElement) => (getComputedStyle(target).direction === "rtl" ? -1 : 1) * (side === "start" ? -1 : 1);
  const grip = useRef<HTMLDivElement>(null);
  useEffect(() => () => onPreview(undefined), [onPreview]);
  useLayoutEffect(() => {
    const handle = grip.current;
    return () => {
      if (!handle || document.activeElement !== handle) return;
      const shell = handle.closest("main");
      // Let the compact rail mount its toggle before restoring keyboard focus.
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) {
          shell?.querySelector<HTMLElement>(focusFallback)?.focus({ preventScroll: true });
        }
      });
    };
  }, [focusFallback]);

  function cancelDrag(target: HTMLDivElement) {
    const active = drag.current;
    if (!active) return;
    drag.current = null;
    delete target.dataset.resizing;
    onPreview(undefined);
    if (target.hasPointerCapture(active.pointerId)) target.releasePointerCapture(active.pointerId);
  }

  return <div ref={grip} role="separator" tabIndex={0} aria-label={label}
    aria-controls={controls} aria-orientation="vertical" aria-valuemin={min} aria-valuemax={max}
    aria-valuenow={width} aria-valuetext={width + " pixels"} className={className}
    aria-description="Drag or use Left and Right to resize. Enter or double-click to reset."
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0 || drag.current) return;
      event.preventDefault();
      const target = event.currentTarget;
      target.focus({ preventScroll: true });
      target.setPointerCapture(event.pointerId);
      target.dataset.resizing = "";
      drag.current = { pointerId: event.pointerId, x: event.clientX, width,
        direction: direction(target) };
    }}
    onPointerMove={event => {
      const active = drag.current;
      if (active?.pointerId === event.pointerId) {
        onPreview(bound(active.width + (event.clientX - active.x) * active.direction));
      }
    }}
    onPointerUp={event => {
      const active = drag.current;
      if (active?.pointerId !== event.pointerId) return;
      const next = bound(active.width + (event.clientX - active.x) * active.direction);
      cancelDrag(event.currentTarget);
      if (next !== bound(active.width)) onResize(next);
    }}
    onPointerCancel={event => {
      if (drag.current?.pointerId === event.pointerId) cancelDrag(event.currentTarget);
    }}
    onLostPointerCapture={event => {
      if (drag.current?.pointerId === event.pointerId) cancelDrag(event.currentTarget);
    }}
    onBlur={event => cancelDrag(event.currentTarget)}
    onDoubleClick={() => onResize(undefined)}
    onKeyDown={event => {
      if (event.key === "Escape" && drag.current) {
        event.preventDefault();
        event.stopPropagation();
        cancelDrag(event.currentTarget);
        return;
      }
      if (drag.current) return;
      if (event.key === "Enter") {
        event.preventDefault();
        onResize(undefined);
        return;
      }
      const step = (event.shiftKey ? 48 : 16) * direction(event.currentTarget);
      const positions: Record<string, number> = {
        ArrowLeft: width - step, ArrowRight: width + step, Home: min, End: max,
      };
      const position = positions[event.key];
      if (typeof position !== "number") return;
      event.preventDefault();
      const next = bound(position);
      if (next !== width || event.key === "Home" || event.key === "End") onResize(next);
    }} />;
}

function projectAssetButton(rail: HTMLElement | null | undefined, assetId: string) {
  return rail?.querySelector<HTMLButtonElement>('[data-project-asset-id="' + CSS.escape(assetId) + '"]');
}

function ProjectRail({
  project,
  describedAssets,
  selectedSceneId,
  selectScene,
  commit,
  mutateScene,
  commitOrder,
  refreshOrder,
  composerDrop,
  previewOrder,
  onOrderDraftChange,
  agentOrderReceiver,
  ingestAsset,
  onInspectAsset,
  onOpenMedia,
  desktopMode,
  collapsed,
  setCollapsed,
  addingScene,
  contextualSceneForm,
  proposedSceneName,
  onSceneFormChange,
  onSceneCreated,
}: {
  project: Project;
  describedAssets: readonly AssetDescription[];
  selectedSceneId: string | null;
  selectScene: (id: string) => void;
  commit: (change: Change) => Promise<void>;
  mutateScene: (change: Change) => Promise<Project>;
  commitOrder: (project: Project, change: SceneOrderChange, requestId: string) => Promise<Project>;
  refreshOrder: (project: Project) => Promise<Project>;
  composerDrop: (sceneId: string, x: number, y: number, attach: boolean) => boolean;
  previewOrder: (change: SceneOrderChange, origin: HTMLButtonElement) => void;
  onOrderDraftChange: (change: SceneOrderChange | null) => void;
  agentOrderReceiver: RefObject<((sceneIds: string[]) => void) | null>;
  ingestAsset: (path: string) => Promise<ImportedMedia | undefined>;
  onInspectAsset: (assetId: string) => void;
  onOpenMedia: () => void;
  desktopMode: boolean;
  collapsed: boolean;
  setCollapsed: (value: boolean) => void;
  addingScene: boolean;
  contextualSceneForm: boolean;
  proposedSceneName?: string;
  onSceneFormChange: (open: boolean) => void;
  onSceneCreated: (sceneId: string | null) => void;
}) {
  const sceneName = useRef<HTMLInputElement>(null);
  const [newName, setNewName] = useState("New scene");
  useLayoutEffect(() => {
    if (addingScene && proposedSceneName) setNewName(proposedSceneName);
  }, [addingScene, proposedSceneName]);
  useLayoutEffect(() => {
    if (!addingScene || collapsed) return;
    if (proposedSceneName) {
      const focus = requestAnimationFrame(() => sceneName.current?.focus());
      return () => cancelAnimationFrame(focus);
    }
    sceneName.current?.focus();
  }, [addingScene, collapsed, proposedSceneName]);
  const [sceneBusy, setSceneBusy] = useState(false);
  const sceneSubmitting = useRef(false);
  const [sceneError, setSceneError] = useState<string | null>(null);
  const railScope = timelineSelectionScope(project);
  const mediaListId = useId();
  const sceneFocus = useRef<{ scope: string; sceneId: string | null } | null>(null);

  useLayoutEffect(() => {
    const field = sceneName.current;
    if (sceneError && field?.form && formOwnsFocus(field.form)) field.focus();
  }, [sceneError]);

  function cancelSceneForm() {
    if (sceneSubmitting.current) return;
    if (!contextualSceneForm) sceneFocus.current = { scope: railScope, sceneId: null };
    setNewName("New scene");
    setSceneError(null);
    onSceneFormChange(false);
  }
  const [assetImport, setAssetImport] = useState<{ scope: string } | null>(null);
  const addingAsset = assetImport?.scope === railScope;
  const mediaListKey = "motionwright.rail.media." + project.id;
  const [mediaListOpen, setMediaListOpen] = useState(() => {
    try { return localStorage.getItem(mediaListKey) === "open"; } catch { return false; }
  });
  const toggleMediaList = () => setMediaListOpen(open => {
    try { localStorage.setItem(mediaListKey, open ? "closed" : "open"); } catch { /* storage unavailable */ }
    return !open;
  });
  const [projectSearch, setProjectSearch] = useState("");
  const assetImportButton = useRef<HTMLButtonElement>(null);
  const importFocus = useRef<{ scope: string; assetId: string | null } | null>(null);
  const captureBoards = project.production_design?.capture_boards;
  const captureScenes = useMemo(() => new Set(captureBoards?.map(board => board.scene_id)), [captureBoards]);
  const searchResults = useMemo(() => {
    const terms = normalizeEditorSearch(projectSearch).trim().split(/\s+/).filter(Boolean);
    const matches = (...values: string[]) => {
      const searchable = normalizeEditorSearch(values.join(" "));
      return terms.every(term => searchable.includes(term));
    };

    return {
      active: terms.length > 0,
      scenes: project.scenes.filter(scene => matches(scene.name))
        .map(scene => ({ scene, canPreview: !captureScenes.has(scene.id) && canPreviewProjectScene(scene) })),
      assets: describedAssets.filter(({ asset, context, qualifier }) => matches(asset.name, asset.media_type, context, qualifier)),
      branches: project.branches.filter(branch => matches(branch.name)),
    };
  }, [projectSearch, project.scenes, describedAssets, project.branches, captureScenes]);
  const mediaListVisible = mediaListOpen || addingAsset || searchResults.active;
  const rail = useRef<HTMLElement>(null);
  const returnToToggle = useRef(false);
  useLayoutEffect(() => {
    if (!returnToToggle.current) return;
    returnToToggle.current = false;
    if (document.activeElement === document.body) {
      rail.current?.querySelector<HTMLButtonElement>("#studio-project-rail-toggle")?.focus({ preventScroll: true });
    }
  }, [collapsed]);

  const toggleRail = () => {
    returnToToggle.current = document.activeElement === rail.current?.querySelector("#studio-project-rail-toggle");
    setCollapsed(!collapsed);
  };
  const sceneList = useRef<HTMLDivElement>(null);
  const sceneOrder = useProjectSceneOrder({
    project, list: sceneList, selected: selectedSceneId, editable: !collapsed && !searchResults.active && !addingScene,
    desktop: desktopMode, commit: commitOrder, refresh: refreshOrder, composerDrop,
    onPreview: previewOrder, onDraftChange: onOrderDraftChange,
  });
  useLayoutEffect(() => {
    agentOrderReceiver.current = sceneIds => {
      sceneOrder.stageOrder(sceneIds);
      setProjectSearch("");
    };
    return () => { agentOrderReceiver.current = null; };
  });
  const listedScenes = useMemo(() => {
    if (searchResults.active) return searchResults.scenes;
    const available = new Map(searchResults.scenes.map(entry => [entry.scene.id, entry]));
    const ordered = sceneOrder.displayedOrder.flatMap(id => {
      const entry = available.get(id);
      if (!entry) return [];
      available.delete(id);
      return [entry];
    });
    return [...ordered, ...available.values()];
  }, [searchResults, sceneOrder.displayedOrder]);
  const liftedScene = sceneOrder.drag ? project.scenes.find(scene => scene.id === sceneOrder.drag?.sceneId) : undefined;
  const visibleThumbnails = useVisibleSceneThumbnails(rail, sceneList, collapsed ? null : listedScenes);

  useLayoutEffect(() => {
    const pending = sceneFocus.current;
    if (!pending || addingScene || collapsed) return;
    if (pending.scope !== railScope) {
      sceneFocus.current = null;
      return;
    }
    const row = pending.sceneId
      ? sceneList.current?.querySelector<HTMLButtonElement>('[data-project-scene-id="' + CSS.escape(pending.sceneId) + '"]') : null;
    if (!row && searchResults.active && project.scenes.some(scene => scene.id === pending.sceneId)) {
      setProjectSearch("");
      return;
    }
    sceneFocus.current = null;
    const target = row ?? rail.current?.querySelector<HTMLButtonElement>("[data-rail-add-scene]");
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [addingScene, collapsed, project.scenes, railScope, searchResults.active]);

  useLayoutEffect(() => {
    const pending = importFocus.current;
    if (!pending || addingAsset || collapsed) return;
    if (pending.scope !== railScope) {
      importFocus.current = null;
      return;
    }
    const button = pending.assetId ? projectAssetButton(rail.current, pending.assetId) : null;
    if (!button && searchResults.active && project.assets.some(asset => asset.id === pending.assetId)) {
      setProjectSearch("");
      return;
    }
    importFocus.current = null;
    const target = button ?? assetImportButton.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [addingAsset, collapsed, project.assets, railScope, searchResults.active]);

  if (collapsed) {
    return (
      <aside id="studio-project-rail" className="project-rail collapsed" ref={rail}>
        <SharedIconButton id="studio-project-rail-toggle" className="icon-button" label="Open project rail" aria-expanded={false}
          aria-controls="studio-project-rail" onClick={toggleRail}
          icon={<PanelDisclosureIcon edge="left" open={false} motionKey="project-rail" />} />
      </aside>
    );
  }

  const thumbnailBackground = canvasBackground(project.visual_language.palette);
  const thumbnailInk = inheritedTextInk(project.visual_language.palette);
  return (
    <aside id="studio-project-rail" className="project-rail" ref={rail}>
      <div className="rail-heading">
        <span>Project</span>
        <SharedIconButton id="studio-project-rail-toggle" className="icon-button" label="Collapse project rail" aria-expanded
          aria-controls="studio-project-rail" onClick={toggleRail}
          icon={<PanelDisclosureIcon edge="left" open motionKey="project-rail" />} />
      </div>
      <div className="rail-search">
        <Search size={14} aria-hidden="true" />
        <input type="search" aria-label="Find in project" placeholder="Find in project"
          value={projectSearch} onChange={event => setProjectSearch(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Escape" && projectSearch) {
              event.preventDefault();
              event.stopPropagation();
              setProjectSearch("");
            }
          }} />
      </div>
      {searchResults.active && searchResults.scenes.length + searchResults.assets.length + searchResults.branches.length === 0 &&
        <p className="rail-search-empty" role="status">No matching project items.</p>}

      <div className="rail-section">
        <div className="rail-section-title">
          <span>Scenes</span>
          {!searchResults.active && sceneOrder.hasDraft && <span className="scene-order-draft-label">{sceneOrder.reviewingSavedOrder ? "Saved order" : "Draft"}</span>}
          {(project.scenes.length > 0 || addingScene) && <SharedIconButton shape="round" size="sm"
            icon={addingScene ? X : Plus} label={addingScene ? "Cancel adding scene" : "Add scene"}
            data-rail-add-scene={!addingScene || undefined}
            disabled={sceneBusy} onClick={addingScene ? cancelSceneForm : () => onSceneFormChange(true)} />}
        </div>
        {addingScene && (
          <form
            className="add-scene-form"
            onKeyDown={event => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              cancelSceneForm();
            }}
            onSubmit={async (event) => {
              event.preventDefault();
              const form = event.currentTarget;
              if (!newName.trim() || sceneSubmitting.current) return;
              sceneSubmitting.current = true;
              setSceneBusy(true);
              setSceneError(null);
              try {
                const saved = await mutateScene({ type: "add_scene", name: newName.trim(), objective: "", duration_seconds: 6 });
                let addedId = null;
                if (formOwnsFocus(form)) {
                  const earlierIds = new Set(project.scenes.map(scene => scene.id));
                  const additions = saved.scenes.filter(scene => !earlierIds.has(scene.id));
                  addedId = additions.length === 1 ? additions[0].id : null;
                  if (!contextualSceneForm) sceneFocus.current = { scope: railScope, sceneId: addedId };
                }
                onSceneCreated(addedId);
                setNewName("New scene");
              } catch (reason) {
                setSceneError(reason instanceof Error ? reason.message : String(reason));
              } finally {
                sceneSubmitting.current = false;
                setSceneBusy(false);
              }
            }}
          >
            <input ref={sceneName} value={newName} disabled={sceneBusy} onChange={(event) => setNewName(event.target.value)} aria-label="New scene name" />
            <Button variant="primary" size="compact" className="button button-primary compact" type="submit" disabled={sceneBusy || !newName.trim()}>
              {sceneBusy ? "Adding…" : "Add"}
            </Button>
            {sceneError && <span className="asset-import-error" role="alert">{sceneError}</span>}
          </form>
        )}
        {project.scenes.length === 0 && !addingScene && <div className="rail-empty-scene">
          <p>No scenes yet</p>
          <Button size="compact" className="button compact" data-rail-add-scene onClick={() => onSceneFormChange(true)}>
            <Plus size={14} aria-hidden="true" /> Add scene
          </Button>
        </div>}
        <div className="tree-list" ref={sceneList} data-order-editable={!sceneOrder.disabled || undefined}
          onPointerMove={sceneOrder.update} onPointerUp={sceneOrder.end}
          onPointerCancel={event => sceneOrder.end(event, true)} onLostPointerCapture={event => sceneOrder.end(event, true)}>
          {listedScenes.map(({ scene, canPreview }) => <div className="rail-scene-item" key={scene.id}
            data-order-lifted={sceneOrder.drag?.sceneId === scene.id || undefined}>
            <button
              type="button"
              className={"tree-row " + (selectedSceneId === scene.id ? "selected" : "")}
              aria-pressed={selectedSceneId === scene.id}
              data-project-scene-id={scene.id}
              data-scene-preview-id={canPreview ? scene.id : undefined}
              onPointerDown={event => sceneOrder.begin(scene, event)}
              onKeyDown={event => sceneOrder.keyDown(scene.id, event)}
              onClick={event => { if (event.detail === 0 || !sceneOrder.wasDragged(scene.id)) selectScene(scene.id); }}
            >
              <ProjectSceneThumbnail scene={scene} visible={canPreview && visibleThumbnails.has(scene.id)}
                background={thumbnailBackground} ink={thumbnailInk}
                cameraReframes={project.production_design?.camera_reframes} />
              <span className="tree-row-copy">
                <span className="tree-name" data-studio-tooltip={scene.name}>{scene.name}</span>
                <time className="tree-start num" aria-hidden="true">{rulerTime(seconds(scene.start))}</time>
              </span>
              {(scene.status === "review" || scene.status === "needs_work") && <span className={"scene-state-dot state-" + scene.status}
                aria-hidden="true" data-studio-tooltip={sceneStatusLabels[scene.status]} />}
            </button>

          </div>)}
        </div>
        {!searchResults.active && sceneOrder.controls}
        <p className="sr-only" role="status">{sceneOrder.message}</p>
        {liftedScene && sceneOrder.drag && <SceneOrderLift scene={liftedScene} drag={sceneOrder.drag}
          thumbnail={<ProjectSceneThumbnail scene={liftedScene} visible={canPreviewProjectScene(liftedScene)}
            background={thumbnailBackground} ink={thumbnailInk} cameraReframes={project.production_design?.camera_reframes} />} />}
      </div>

      <div className="rail-section">
        <div className="rail-section-title rail-media-title">
          <Button variant="ghost" size="compact" className="rail-media-toggle" aria-expanded={mediaListVisible} aria-controls={mediaListId}
            aria-label={mediaListVisible ? "Hide media list" : "Show media list"} disabled={searchResults.active || addingAsset}
            onClick={toggleMediaList}>
            <ChevronRight size={14} aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="compact" className="rail-media-open" onClick={onOpenMedia} data-studio-tooltip="Open the Media workspace">
            <span>Media</span><span className="rail-media-count">{searchResults.assets.length}</span>
          </Button>
          {desktopMode && <div className="rail-section-actions">
            <SharedIconButton
              shape="round"
              size="sm"
              ref={assetImportButton}
              icon={addingAsset ? X : Plus}
              label="Import local asset"
              aria-expanded={addingAsset}
              data-studio-tooltip="Import a local file into the content-addressed project store"
              onClick={() => setAssetImport(addingAsset ? null : { scope: railScope })}
            />
          </div>}
        </div>
        {addingAsset && (
          <ProjectAssetImportForm key={railScope} ingestAsset={ingestAsset} onImported={(asset, formActive) => {
            if (formActive) importFocus.current = { scope: railScope, assetId: asset?.assetId ?? null };
            // Show the list the new asset lands in, so focus can move to its row.
            if (asset) setMediaListOpen(true);
            setAssetImport(current => current === assetImport ? null : current);
          }} />
        )}
        {mediaListVisible && searchResults.assets.length === 0 && <p className="rail-empty-assets">
          {searchResults.active ? "No matching assets." : "Import media or source files for this project."}
        </p>}
        <ul className="asset-list" aria-label="Project assets" id={mediaListId} hidden={!mediaListVisible}>
          {searchResults.assets.map(({ asset, qualifier }) => {
            const [category, subtype] = asset.media_type.split(";")[0].split("/");
            const AssetIcon = category === "image" ? Image
              : category === "audio" ? AudioLines : category === "video" ? Film
                : category === "text" || subtype === "json" ? FileText : File;
            const format = assetDisplayFormat(asset.name, asset.media_type);
            const displayName = qualifier ? asset.name + " (" + qualifier + ")" : asset.name;
            return <li className="project-asset-row" key={asset.id}>
              <button type="button" className="project-asset-open" data-project-asset-id={asset.id}
                aria-label={"Open " + displayName + " in Media"} onClick={() => onInspectAsset(asset.id)}>
                <span className="project-asset-icon" data-kind={category}><AssetIcon size={16} aria-hidden="true" /></span>
                <span className="asset-row-copy">
                  <span data-studio-tooltip={displayName}>{asset.name}</span>
                  {qualifier && <small data-studio-tooltip={qualifier} data-context="">{qualifier}</small>}
                </span>
              </button>
              <div className="project-asset-actions">
                {desktopMode && <OriginalAssetPreviewButton key={JSON.stringify([project.id,project.generation,project.revision,asset.id])}
                  project={project} asset={asset} displayName={displayName} disabled={false} />}
                <SharedIconButton
                  className="plain-icon asset-remove"
                  size="sm"
                  icon={X}
                  label={"Remove asset " + displayName}
                  data-studio-tooltip="Remove project reference"
                  onClick={() => void commit({ type: "remove_asset", asset_id: asset.id })}
                />
              </div>
            </li>;
          })}
        </ul>
      </div>

      <div className="rail-section">
        <div className="rail-section-title"><span>Branches</span><span>{searchResults.branches.length}</span></div>
        {searchResults.branches.map((branch) => (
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


const SCENE_DETAILS_OPEN_KEY = "motionwright.scene-details.open";
const sceneDetailsWorkspaces = new Set<Workspace>(["Timeline", "Storyboard", "Narrative", "Review", "Canvas", "Deliver"]);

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
  const [canvasConceptVisit, setCanvasConceptVisit] = useState<{
    position: SourceBoardOrigin; appearanceId: string; nodeId: string; mode: TimecodeMode;
  } | null>(null);
  const [narrationBaseline, setNarrationBaseline] = useState<NarrationReviewBaseline | null>(null);
  const [timelineEditorRequest, setTimelineEditorRequest] = useState<TimelineEditorRequest | null>(null);
  const [sceneOrderPreview, setSceneOrderPreview] = useState<SceneOrderChange | null>(null);
  const sceneOrderPreviewOrigin = useRef<HTMLButtonElement | null>(null);
  const [timelineEditorOrigin, setTimelineEditorOrigin] = useState<{
    scope: string; revision: number; destination: Workspace; sceneId: string | null;
    profileId: string | null; mode: TimecodeMode; position: TimelineReturnPosition;
  } | null>(null);
  const [timelineResume, setTimelineResume] = useState<{ scope: string; position: TimelineResumePosition } | null>(null);
  const finishTimelineResume = useCallback(() => setTimelineResume(null), []);
  const [reviewTimelineSeek, setReviewTimelineSeek] = useState<{ scope: string; request: TimelineReviewNavigation } | null>(null);
  const finishReviewTimelineSeek = useCallback(() => setReviewTimelineSeek(null), []);
  const [nativeSourceNavigation, setNativeSourceNavigation] = useState<{
    position: SourceBoardOrigin;
    sceneId: string;
    capsuleId?: string;
    origin: { workspace: "Timeline" } | { workspace: "Media"; selection: MediaAssetSelection };
    mode: TimecodeMode;
    returning: boolean;
  } | null>(null);
  const [sourceReplacementNavigation, setSourceReplacementNavigation] = useState<{
    position: SourceBoardOrigin;
    target: SourceReplacementTarget;
    destination: "Media" | "Production";
    problem?: string;
    incompatibleImport?: string;
  } | null>(null);
  const [captureNavigation, setCaptureNavigation] = useState<(SourceBoardOrigin & {
    destination: "Media" | "Production"; boardOrigin?: SourceBoardOrigin;
  }) | null>(null);
  const productionVisit = useRef<{ scope: string; tool: ProductionTool; boardOrigin?: SourceBoardOrigin } | null>(null);
  const [captureDraft, setCaptureDraft] = useState<{ scope: string; draft: CaptureSourceDraft } | null>(null);
  const [craftNavigation, setCraftNavigation] = useState<{
    scope: string; destination: "Audio" | "Canvas" | "Production"; returning: boolean;
    selection: CraftLibrarySelection; pattern: string; sceneId: string | null;
    sceneTime: number; profileId: string | null;
  } | null>(null);
  const [craftAudioRequest, setCraftAudioRequest] = useState<{scope:string;target:CraftAudioTarget}|null>(null);
  const consumeCraftAudioRequest = useCallback(() => setCraftAudioRequest(null), []);
  const [beatTimelineOpen,setBeatTimelineOpen]=useState(false);
  const timelineRequestSequence = useRef(0);
  const consumeTimelineEditorRequest = useCallback((nonce: number) => setTimelineEditorRequest(current => current?.nonce === nonce ? null : current), []);
  const [reviewSelection, setReviewSelection] = useState<{ owner: string; resource: string } | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutSheetOpen, setShortcutSheetOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const paletteDestination = useRef<"workspace" | "project-search" | "timeline-seek" | null>(null);
  const [workspaceFocusRequest, setWorkspaceFocusRequest] = useState(0);
  const [settingsRequest, setSettingsRequest] = useState<{ origin: HTMLElement | null; entry: "search" | "appearance" | "agent" } | null>(null);
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
  const [{ seconds: playhead, at: exactPlayhead, mediaClock: playheadMediaClock, scrubPreview }, setPlayheadPosition] =
    useState<{ seconds: number; at: RationalTime | null; mediaClock: symbol | null; scrubPreview: boolean }>({
      seconds: 0, at: null, mediaClock: null, scrubPreview: false,
    });
  const setPlayhead = useCallback((value: number | ((seconds: number) => number), exact?: RationalTime | null) => {
    setPlayheadPosition(previous => {
      const time = typeof value === "function" ? value(previous.seconds) : value;
      const at = exact === undefined && time === previous.seconds ? previous.at
        : exact && seconds(exact) === time ? exact : null;
      return time === previous.seconds && at?.num === previous.at?.num && at?.den === previous.at?.den
        && previous.mediaClock === null && !previous.scrubPreview
        ? previous : { seconds: time, at, mediaClock: null, scrubPreview: false };
    });
  }, []);
  const [playing, setPlaying] = useState(false);
  const [audioReviewSession,setAudioReviewSession] = useState<{key:string;request:AudioReviewRequest}|null>(null);
  const audioReviewHeading = useRef<HTMLHeadingElement>(null);
  const audioReviewLauncher = useRef<HTMLButtonElement | null>(null);
  const restoreAudioReviewFocus = useRef(false);
  const focusAudioReview = useCallback(() => {
    audioReviewHeading.current?.focus({ preventScroll: true });
    audioReviewHeading.current?.scrollIntoView({ block: "nearest" });
  }, []);
  useLayoutEffect(() => {
    if (audioReviewSession) {
      focusAudioReview();
      return;
    }
    const launcher = audioReviewLauncher.current;
    audioReviewLauncher.current = null;
    if (!restoreAudioReviewFocus.current) return;
    restoreAudioReviewFocus.current = false;
    const shell = editorShellRef.current;
    const target = launcher?.isConnected && !launcher.disabled && launcher.getClientRects().length > 0 ? launcher
      : shell?.querySelector<HTMLElement>(".preview-wrap[data-scene-form-saved]")
        ?? shell?.querySelector<HTMLElement>('.canvas-toolbar[tabindex="-1"]')
        ?? shell?.querySelector<HTMLElement>('.workspace-bar button[aria-current="page"]');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest" });
  }, [audioReviewSession, focusAudioReview]);
  const [nativeRenderReceipt, setNativeRenderReceipt] = useState<MotionCanvasRenderEvidence | null>(null);
  const [requestedFrameToken, setRequestedFrameToken] = useState<string>();
  const consumeFrameRequest = useCallback(() => setRequestedFrameToken(undefined), []);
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
  const [workspaceNavigationExpanded, setWorkspaceNavigationExpanded] = useState(() => {
    try { return window.localStorage.getItem(WORKSPACE_NAVIGATION_KEY) === "true"; }
    catch { return false; }
  });
  const navigationToggleLabel = workspaceNavigationExpanded ? "Collapse workspace navigation" : "Expand workspace navigation";
  const compactRail = useCompactLayout("(max-width: 860px)");
  const compactCanvas = useCompactLayout("(max-width: 620px)");
  const compactWorkspace = useCompactLayout("(max-width: 1180px)");
  const compactAssistantReview = useCompactLayout("(max-width: 660px)");
  const compactProgramAssistant = useCompactLayout("(max-width: 860px)");
  const compactAgentWorkspace = useCompactLayout("(max-width: 1010px)");
  const [sceneForm, setSceneForm] = useState<{ scope: string; origin?: SceneFormOrigin; proposal?: AssistantSceneProposal } | null>(null);
  const sceneFormReturn = useRef<{ scope: string; origin: SceneFormOrigin; created: boolean } | null>(null);
  const [wideRailCollapsed, setWideRailCollapsed] = useState(false);
  const [compactRailCollapsed, setCompactRailCollapsed] = useState(true);
  const [preferredRailWidth, setPreferredRailWidth] = useState(readProjectRailWidth);
  const [previewRailWidth, setPreviewRailWidth] = useState<number>();
  const railWidth = previewRailWidth ?? preferredRailWidth ?? 216;
  function saveRailWidth(width: number | undefined) {
    setPreferredRailWidth(width);
    try {
      if (width === undefined) window.localStorage.removeItem(PROJECT_RAIL_WIDTH_KEY);
      else window.localStorage.setItem(PROJECT_RAIL_WIDTH_KEY, String(width));
    } catch {
      // Keep the current layout if this preference cannot be stored.
    }
  }
  const railCollapsed = compactRail ? compactRailCollapsed : wideRailCollapsed;
  const setRailCollapsed = compactRail ? setCompactRailCollapsed : setWideRailCollapsed;
  const showRailResize = !compactWorkspace && !railCollapsed;
  const [compactInspectorOpen, setCompactInspectorOpen] = useState(false);
  const [wideInspectorOpen, setWideInspectorOpenState] = useState(() => {
    try { return window.localStorage.getItem(SCENE_DETAILS_OPEN_KEY) !== "false"; } catch { return true; }
  });
  const setWideInspectorOpen = useCallback((open: boolean) => {
    setWideInspectorOpenState(open);
    try { window.localStorage.setItem(SCENE_DETAILS_OPEN_KEY, String(open)); } catch { /* storage unavailable */ }
  }, []);
  const [deliveryInspectorOpen, setDeliveryInspectorOpen] = useState(false);
  const [deliveryTimelineOpen, setDeliveryTimelineOpen] = useState(false);
  const [jobsTimelineOpen, setJobsTimelineOpen] = useState(false);
  const [reviewTimelineOpen, setReviewTimelineOpen] = useState(false);
  const [canvasTimelineOpen, setCanvasTimelineOpen] = useState(false);
  const [mediaTimelineOpen, setMediaTimelineOpen] = useState(false);
  const [boardTimelineOpen, setBoardTimelineOpen] = useState(false);
  const inDelivery = workspace === "Deliver";
  const inReview = workspace === "Review";
  const inCompactCanvas = workspace === "Canvas" && compactCanvas;
  const inMedia = workspace === "Media";
  // The Board plans in space, not time: its timeline stays hidden until asked for.
  const inBoard = workspace === "Board";
  const optionalTimeline = inDelivery || inReview || inCompactCanvas || inMedia || inBoard || workspace === "Jobs";
  const optionalTimelineOpen = inCompactCanvas ? canvasTimelineOpen
    : inMedia ? mediaTimelineOpen : inBoard ? boardTimelineOpen : inDelivery ? deliveryTimelineOpen : inReview ? reviewTimelineOpen : jobsTimelineOpen;
  const setOptionalTimelineOpen = inCompactCanvas ? setCanvasTimelineOpen
    : inMedia ? setMediaTimelineOpen : inBoard ? setBoardTimelineOpen : inDelivery ? setDeliveryTimelineOpen : inReview ? setReviewTimelineOpen : setJobsTimelineOpen;
  const inspectorToggle = useRef<HTMLButtonElement>(null);
  const assistantToggle = useRef<HTMLButtonElement>(null);
  const inspectorPanel = useRef<HTMLElement>(null);
  const assistantPanel = useRef<HTMLElement>(null);
  const editorAgentHost = useRef<HTMLDivElement>(null);
  const [settingsAgentOpen, setSettingsAgentOpen] = useState(false);
  const [settingsAgentHost, setSettingsAgentHost] = useState<HTMLDivElement | null>(null);
  const [agentDockRoot] = useState(() => {
    const root = document.createElement("div");
    root.className = "agent-dock-mount";
    return root;
  });
  useLayoutEffect(() => {
    const host = settingsAgentHost ?? editorAgentHost.current;
    if (!host || agentDockRoot.parentElement === host) return;
    // Moving one portal container keeps the live composer and file review mounted.
    host.append(agentDockRoot);
    if (settingsAgentHost) assistantPanel.current?.focus({ preventScroll: true });
  }, [agentDockRoot, settingsAgentHost, view?.kind]);
  const agentOrderReceiver = useRef<((sceneIds: string[]) => void) | null>(null);
  const sceneReferenceReceiver = useRef<((reference: AssistantReference) => void) | null>(null);
  const frameAnnotationReceiver = useRef<((annotation: FrameAnnotation, action?: "remove" | "update") => string | null) | null>(null);
  const assistantMediaLauncher = useRef<HTMLButtonElement | null>(null);
  const [agentConversationLink, setAgentConversationLink] = useState<AgentConversationLink | null>(null);
  const [assistantMediaPickup, setAssistantMediaPickup] = useState<{ scope: string; reference: AssistantAssetReference } | null>(null);
  const [assistantPrefill, setAssistantPrefill] = useState<{ scope: string; prefill: AssistantComposerPrefill } | null>(null);
  const [programAnnotationMarks, setProgramAnnotationMarks] = useState<FrameAnnotation[]>([]);
  const requestedPanelFocus = useRef<"inspector" | "assistant" | "assistant-review-launcher" | "assistant-entry" | "change-files-launcher" | "narrative-objective" | null>(null);
  const assistantReviewLauncher = useRef<HTMLButtonElement | null>(null);
  const changeFilesLauncher = useRef<HTMLElement | null>(null);
  const [changeFilesRequest, setChangeFilesRequest] = useState<{ scope: string; workspace: Workspace } | null>(null);
  const returnToChangeFilesLauncher = () => {
    requestedPanelFocus.current = "change-files-launcher";
    setChangeFilesRequest(null);
  };
  const proposalReviewHeading = useRef<HTMLHeadingElement>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [canvasSelection, setCanvasSelection] = useState<{ scope: string; nodeId: string | null } | null>(null);
  const [proposalReview, setProposalReview] = useState<{
    scope: string; workspace: Workspace; draft?: ScopedChangeDraft;
    nodeId: string | null; playhead: number; sceneTime: number; revision: number;
    fromFiles: boolean; assistantWasOpen: boolean;
  } | null>(null);
  const editorInspectorOpen = compactWorkspace ? compactInspectorOpen : wideInspectorOpen;
  const setEditorInspectorOpen = compactWorkspace ? setCompactInspectorOpen : setWideInspectorOpen;
  const inspectorOpen = inDelivery ? deliveryInspectorOpen : editorInspectorOpen;
  const setInspectorOpen = inDelivery ? setDeliveryInspectorOpen : setEditorInspectorOpen;
  useLayoutEffect(() => {
    const target = requestedPanelFocus.current;
    requestedPanelFocus.current = null;
    if (target === "assistant" && assistantOpen) {
      const panel = assistantPanel.current;
      panel?.focus({ preventScroll: true });
      if (compactProgramAssistant && workspace === "Timeline") {
        panel?.querySelector(".assistant-source, .inspector-empty")
          ?.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    }
    if (target === "assistant-review-launcher" && assistantOpen) {
      const launcher = assistantReviewLauncher.current;
      if (launcher?.isConnected && !launcher.disabled) launcher.focus();
      else assistantPanel.current?.focus({ preventScroll: true });
    }
    if (target === "inspector" && inspectorOpen && !assistantOpen) inspectorPanel.current?.focus({ preventScroll: true });
    if (target === "assistant-entry" && !assistantOpen) {
      const launcher = assistantMediaLauncher.current;
      assistantMediaLauncher.current = null;
      const destination = workspace === "Media" && launcher?.isConnected && !launcher.disabled && launcher.getClientRects().length
        ? launcher : assistantToggle.current;
      destination?.focus();
    }
    if (target === "narrative-objective" && workspace === "Narrative") {
      const focus = requestAnimationFrame(() => {
        editorShellRef.current?.querySelector<HTMLTextAreaElement>("textarea[data-scene-objective]")?.focus();
      });
      return () => cancelAnimationFrame(focus);
    }
    if (target === "change-files-launcher") {
      const launcher = changeFilesLauncher.current;
      const programLauncher = editorShellRef.current?.querySelector<HTMLButtonElement>(".program-change-files");
      const destination = launcher?.isConnected && launcher.getClientRects().length ? launcher
        : launcher?.classList.contains("program-change-files") && programLauncher ? programLauncher
          : assistantOpen ? assistantPanel.current : assistantToggle.current;
      destination?.focus();
    }
  }, [assistantOpen, changeFilesRequest, inspectorOpen, proposalReview, compactProgramAssistant, workspace]);
  const editorShellRef = useRef<HTMLElement>(null);
  const [assistantPosition, setAssistantPosition] = useState(readAssistantPosition);
  const desktopBridge = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  // The desktop keeps the planning board beside the project; the browser preview keeps it in local storage.
  const planningBoardStore = useMemo(() => desktopBridge
    ? desktopPlanningBoardStore((command, args) => invoke(command, args))
    : localPlanningBoardStore(), [desktopBridge]);
  const agentAsWorkspace = desktopBridge && compactAgentWorkspace && assistantOpen && workspace !== "Timeline";
  // The chosen workspace's pill slides between the editorial workspaces like a segmented control.
  const primaryWorkspaceTrack = useSegmentThumb<HTMLElement>(agentAsWorkspace ? null : workspace,
    ":scope > button[aria-current=\"page\"]");
  const movableAssistant = assistantOpen && !compactProgramAssistant && !agentAsWorkspace;
  const canFloatAssistant = !compactAgentWorkspace;
  const editorAssistantPosition = assistantPosition.placement === "floating" && !canFloatAssistant
    ? changeAssistantPlacement(assistantPosition, assistantPosition.dock) : assistantPosition;
  const assistantDockSide = editorAssistantPosition.placement === "floating" ? editorAssistantPosition.dock : editorAssistantPosition.placement;
  const { defaultWidth, widthLimit } = useAssistantBounds(editorShellRef, movableAssistant);
  const [preferredAssistantWidth, setPreferredAssistantWidth] = useState(readAssistantWidth);
  const [previewAssistantWidth, setPreviewAssistantWidth] = useState<number>();
  const timelineCorner = useRef<TimelineCornerControls | null>(null);
  const assistantWidth = Math.min(widthLimit, previewAssistantWidth ?? preferredAssistantWidth ?? defaultWidth);
  const showAssistantResize = movableAssistant && editorAssistantPosition.placement !== "floating" && widthLimit > assistantWidthMin;
  const saveAssistantWidth = (width: number | undefined) => {
    setPreferredAssistantWidth(width);
    try {
      if (width === undefined) window.localStorage.removeItem(assistantWidthKey);
      else window.localStorage.setItem(assistantWidthKey, String(width));
    } catch { /* Keep the chosen width for this session. */ }
  };
  const saveAssistantPosition = (position: AssistantPosition) => {
    setAssistantPosition(position);
    rememberAssistantPosition(position);
  };
  const placementControl = movableAssistant ? <AssistantPlacementControl current={editorAssistantPosition}
    canFloat={canFloatAssistant} projectTitle={boot?.project.title} shell={editorShellRef.current}
    panelRef={assistantPanel} onChange={saveAssistantPosition} /> : null;
  useLayoutEffect(() => {
    const destination = paletteDestination.current;
    if (paletteOpen || !destination) return;
    paletteDestination.current = null;
    const shell = editorShellRef.current;
    if (destination === "timeline-seek") {
      const clock = shell?.querySelector<HTMLButtonElement>(".timeline-seek-trigger");
      if (clock?.getAttribute("aria-expanded") === "false") clock.click();
      return;
    }
    if (destination === "project-search") {
      const search = shell?.querySelector<HTMLElement>('#studio-project-rail input[type="search"]');
      search?.focus({ preventScroll: true });
      search?.scrollIntoView({ block: "nearest", inline: "nearest" });
      return;
    }
    const stage = shell?.querySelector<HTMLElement>(".workspace-stage");
    if (!stage) return;
    const visibleHeading = () => [...stage.querySelectorAll<HTMLElement>("h1, h2")]
      .find(heading => heading.getClientRects().length > 0 && !heading.closest('[hidden], [aria-hidden="true"]'));
    const focusDestination = (target: HTMLElement) => {
      if (!target.hasAttribute("tabindex")) target.tabIndex = -1;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    const heading = visibleHeading();
    focusDestination(heading ?? stage);
    if (heading || !stage.querySelector(".workspace-loading")) return;
    const observer = new MutationObserver(() => {
      if (stage.ownerDocument.activeElement !== stage) {
        observer.disconnect();
        return;
      }
      const loaded = visibleHeading();
      if (loaded) {
        observer.disconnect();
        focusDestination(loaded);
      }
    });
    observer.observe(stage, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "hidden", "aria-hidden"] });
    return () => observer.disconnect();
  }, [paletteOpen, railCollapsed, workspace, workspaceFocusRequest]);
  const [backupExportScope, setBackupExportScope] = useState<string | null>(null);
  const [productionOutputRequest, setProductionOutputRequest] = useState<{
    scope: string; profileId: string; focusHeading?: boolean;
  } | null>(null);
  const [inspectionOrigin, setInspectionOrigin] = useState<{ scope: string; profileId: string; sceneId: string; sceneTime: number } | null>(null);
  const [captionNavigation, setCaptionNavigation] = useState<{
    position: SourceBoardOrigin; target: DeliveryCaptionTarget; playhead: number; mode: TimecodeMode;
    returning: boolean; captureFirstCue: boolean; firstCue?: DeliveryCaptionCue;
  } | null>(null);
  const [inspectionReturnScope, setInspectionReturnScope] = useState<string | null>(null);
  const [proceduralNavigation, setProceduralNavigation] = useState<{
    position: SourceBoardOrigin; view: ProceduralCanvasResume; destination: "Canvas" | "Production";
  } | null>(null);
  const [componentNavigation, setComponentNavigation] = useState<{
    position: SourceBoardOrigin; view: ComponentCanvasResume; destination: "Canvas" | "Production";
  } | null>(null);
  const [combinationNavigation, setCombinationNavigation] = useState<{
    position: SourceBoardOrigin; target: CombinationCanvasTarget;
    origin: "Review" | "Alternatives"; returning: boolean;
  } | null>(null);
  const [stageNavigation, setStageNavigation] = useState<{
    position: SourceBoardOrigin; view: StageCanvasResume; destination: "Canvas" | "Production";
  } | null>(null);
  const [measuredNavigation, setMeasuredNavigation] = useState<{
    position: SourceBoardOrigin; view: MeasuredReturnView; destination: "Canvas" | "Media" | "Production";
  } | null>(null);
  const [identityNavigation, setIdentityNavigation] = useState<{
    position: SourceBoardOrigin; view: IdentityMediaReturn; destination: "Media" | "Production";
  } | null>(null);
  const [generationNavigation, setGenerationNavigation] = useState<{
    position: SourceBoardOrigin; view: GenerationMediaView; destination: "Media" | "Production";
  } | null>(null);
  const [distillationOrigin, setDistillationOrigin] = useState<{
    scope: string; instanceId: string; sceneId: string | null; sceneTime: number; profileId: string | null;
  } | null>(null);
  const [evaluationNavigation, setEvaluationNavigation] = useState<{
    scope: string; sceneId: string; sceneTime: number; launcher: string; destination: "Canvas" | "Production";
  } | null>(null);
  const [distillationResume, setDistillationResume] = useState<{ scope: string; instanceId: string } | null>(null);
  const [rememberedDeliveryProfile, setRememberedDeliveryProfile] = useState<{ scope: string; id: string } | null>(null);
  const [reviewNavigation, setReviewNavigation] = useState<ReviewNavigation | null>(null);
  const [jobsNavigation, setJobsNavigation] = useState<({
    scope: string; revision: number; view: JobsReturnView; hybrid?: DeliveryJobsOrigin;
  } & ({ destination: "Timeline"; sceneId: string } | { destination: "Deliver"; profileId: string })) | null>(null);
  const [deliveryOrigin, setDeliveryOrigin] = useState<DeliveryJobsOrigin | {
    scope: string; revision: number; profileId: string;
    destination: "Audio"; takeId: string; position: SourceBoardOrigin; playhead: number;
  } | null>(null);
  const [integrationsSection, setIntegrationsSection] = useState<{ section: "workflows" } | null>(null);
  const [runtimeSetupOrigin, setRuntimeSetupOrigin] = useState<{
    scope: string; revision: number; workspace: "Deliver"; profileId: string; section?: DeliveryRenderResume["section"];
  } | null>(null);
  const [dependencyReturn, setDependencyReturn] = useState<{
    scope: string; revision: number; sceneId: string; view: DependencyReferenceOrigin;
  } | null>(null);
  const [explorerMedia, setExplorerMedia] = useState<{
    scope: string; assetId: string; origin: Workspace; sceneId: string | null; playhead: number;
    profileId: string | null;
  } | null>(null);
  const explorerMediaReturn = useRef<{ scope: string; assetId: string } | null>(null);
  const [mediaComponents, setMediaComponents] = useState<{
    position: SourceBoardOrigin; view: MediaBrowseState; returning: boolean;
  } | null>(null);
  const [mediaDependency, setMediaDependency] = useState<{
    scope: string; sceneId: string | null; playhead: number; profileId: string | null;
    view: MediaDependencySelection; returning: boolean;
  } | null>(null);
  const [filmTimingNavigation, setFilmTimingNavigation] = useState<{
    target: DeliveryFilmTimingTarget; position: SourceBoardOrigin; revision: number; playhead: number; returning: boolean;
  } | null>(null);
  const [framingReturn, setFramingReturn] = useState<(DeliveryFramingSelection & { scope: string }) | null>(null);
  const [frameRateOrigin, setFrameRateOrigin] = useState<{
    scope: string; profileId: string; sceneId: string | null; mode: TimecodeMode; position: TimelineViewPosition;
  } | null>(null);
  const [audioTargetsNavigation, setAudioTargetsNavigation] = useState<{
    position: SourceBoardOrigin; profileId: string; playhead: number; returning: boolean;
  } | null>(null);
  const [deliveryCanvasReturn, setDeliveryCanvasReturn] = useState<{
    scope: string; profileId: string; focusFilmCheck: boolean; opacityKey?: FilmOpacityRepair;
  } | null>(null);
  const pendingEditorFocus = useRef<{
    scope: string;
    workspace: "Canvas" | "Timeline";
    nodeId: string | null;
  } | null>(null);
  const bootRef = useRef<Bootstrap | null>(boot);
  const mutationGate = useRef(new ProjectMutationGate());
  const currentProjectState = useCallback((): DeliveryProjectState => ({
    project: bootRef.current?.project ?? null,
    ...mutationGate.current.activity,
  }), []);

  const [bootReady, setBootReady] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const pendingLibraryAgentFocus = useRef<string | null>(null);
  const projectTitleRef = useRef<HTMLHeadingElement>(null);
  const createdProjectFocus = useRef<string | null>(null);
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
  const lastEditorialPosition = useRef<({ scope: string } & EditorialPosition) | null>(null);
  const savedPagesEditorOrigin = useRef<SavedPagesEditorOrigin | null>(null);
  const savedPagesFocusProject = useRef<Project | null>(null);
  const restoreEditorialPosition = useCallback((next: Project, keepCurrentTimebase: boolean) => {
    const scope = timelineSelectionScope(next);
    const position = desktopBridge ? readEditorialPosition(next, scope)
      : { sceneId: next.scenes[0]?.id ?? null, playhead: 0, canvasNodeId: null, exactTime: null };
    lastEditorialPosition.current = { scope, ...position };
    setSelectedSceneId(position.sceneId);
    setPlayhead(position.playhead, position.exactTime);
    const scene = next.scenes.find(scene => scene.id === position.sceneId);
    setCanvasSelection(scene && position.canvasNodeId
      ? { scope: scopedDraftScope(next, scene), nodeId: position.canvasNodeId } : null);
    const timebase = desktopBridge ? readEditorTimebase(next, scope) : null;
    setTimebaseProfileId(selected => timebase?.profileId ?? (
      keepCurrentTimebase && next.deliverables.some(profile => profile.id === selected)
        ? selected : next.deliverables[0]?.id ?? null));
    if (timebase || !keepCurrentTimebase) setTimecodeMode(timebase?.mode ?? "ndf");
  }, [desktopBridge, setPlayhead]);

  const publishOpenedProject = useCallback((next: Project, nativeSdk: Bootstrap["native_sdk"]) => {
    const previous = bootRef.current?.project;
    const sameProject = previous?.id === next.id && previous.generation === next.generation;
    const sameScope = sameProject && previous.active_branch === next.active_branch;
    const value: Bootstrap = { project: next, native_sdk: nativeSdk };
    bootRef.current = value;
    shellSdkRef.current = nativeSdk;
    setBoot(value);
    setBootReady(true);
    setBootError(null);
    if (sameScope) {
      setSelectedSceneId(selected => selected && next.scenes.some(scene => scene.id === selected)
        ? selected : next.scenes[0]?.id ?? null);
      setPlayhead(at => Math.min(at, projectTimelineDuration(next)));
      setTimebaseProfileId(selected => next.deliverables.some(profile => profile.id === selected)
        ? selected : next.deliverables[0]?.id ?? null);
    } else {
      restoreEditorialPosition(next, sameProject);
      // A new project starts on the planning board; a project with scenes keeps the current workspace.
      if (!sameProject && next.scenes.length === 0) setWorkspace("Board");
    }
    setPlaying(false);
    setNativeRenderReceipt(null);
    setRequestedFrameToken(undefined);
    setNativeAvReceipt(null);
    setNativeMultiAvReceipt(null);
    setNativeExportReceipt(null);
  }, [restoreEditorialPosition, setBoot, setPlayhead]);

  const publishOpenedView = useCallback((next: StudioProjectView) => {
    if (next.kind === "full") {
      publishOpenedProject(next.boot.project, next.boot.native_sdk);
      return;
    }
    // A saved-page observation has no complete Project or editable branch.
    bootRef.current = null;
    lastEditorialPosition.current = null;
    viewRef.current = next;
    shellSdkRef.current = next.native_sdk;
    setView(next);
    setBootReady(true);
    setBootError(null);
    setSelectedSceneId(null);
    setPlaying(false);
    setPaletteOpen(false);
    setNativeRenderReceipt(null);
    setRequestedFrameToken(undefined);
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

  const admitSavedView = useCallback(async (
    id: string, mode: ProjectOpenMode = "auto",
    expectedProject?: Pick<Project, "id" | "generation"> & Partial<Pick<Project, "active_branch">>,
    savedTarget?: { identity: ProjectionIdentity; scene: ProjectionSceneRef },
    editorOrigin?: SavedPagesEditorOrigin,
  ): Promise<StudioProjectView> => {
    const source = viewRef.current;
    let savedScene: Scene | undefined;
    return mutationGate.current.readView({
      source: projectViewRevision(source),
      current: () => projectViewRevision(viewRef.current),
      requestedProjectId: id,
      load: async () => {
        const next = await openSavedProjectView(id, mode, sdk => {
          // Shell information is not project authority. Keep library creation
          // available when the selected saved identity cannot be opened.
          if (viewRef.current === source) shellSdkRef.current = sdk;
        }, savedTarget?.identity);
        if (savedTarget) {
          const scene = next.kind === "full" ? next.boot.project.scenes[savedTarget.scene.ordinal] : undefined;
          if (!scene || scene.id.toLowerCase() !== savedTarget.scene.id.toLowerCase()) {
            throw new Error("The saved scene could not be located. Reload saved pages before opening it.");
          }
          savedScene = scene;
        }
        if (expectedProject) {
          const current = next.kind === "full" ? next.boot.project : null;
          if (!current || current.id.toLowerCase() !== expectedProject.id.toLowerCase() ||
              current.generation.toLowerCase() !== expectedProject.generation.toLowerCase()) {
            throw new Error("The saved project identity changed. Refresh the project list before opening it.");
          }
          if (expectedProject.active_branch && current.active_branch !== expectedProject.active_branch) {
            throw new Error("Open the original saved project and branch to finish recovery.");
          }
        }
        return next;
      },
      view: projectViewRevision,
      publish: next => {
        if (next.kind === "projection") {
          const origin = editorOrigin ?? (source?.kind === "projection" ? savedPagesEditorOrigin.current : null);
          savedPagesEditorOrigin.current = origin && origin.projectId === next.head.identity.project_id
            && origin.generation === next.head.identity.generation ? origin : null;
          publishOpenedView(next);
          return;
        }
        savedPagesEditorOrigin.current = null;
        publishOpenedView(next);
        if (!savedScene) {
          const current = next.boot.project;
          if (!editorOrigin || editorOrigin.scope !== timelineSelectionScope(current)) return;
          const end = projectTimelineEnd(current);
          const at = Math.min(editorOrigin.playhead, end.value);
          const exactTime = at === editorOrigin.playhead ? editorOrigin.exactTime : null;
          const scene = current.scenes.find(scene => scene.id === editorOrigin.sceneId)
            ?? sceneAtTimelineTime(current, at, end, exactTime);
          const nodeId = scene?.nodes.find(node => node.id === editorOrigin.canvasNodeId)?.id ?? null;
          setSelectedSceneId(scene?.id ?? null);
          setCanvasSelection(scene && nodeId ? { scope: scopedDraftScope(current, scene), nodeId } : null);
          setPlayhead(at, exactTime);
          const profile = current.deliverables.find(profile => profile.id === editorOrigin.profileId);
          if (profile) {
            setTimebaseProfileId(profile.id);
            setTimecodeMode(supportsDropFrame(profile.frame_rate) ? editorOrigin.mode : "ndf");
          }
          lastEditorialPosition.current = {
            scope: editorOrigin.scope, sceneId: scene?.id ?? null, playhead: at,
            canvasNodeId: nodeId, exactTime,
          };
          savedPagesFocusProject.current = current;
          return;
        }
        setWorkspace("Timeline");
        setSelectedSceneId(savedScene.id);
        setPlayhead(seconds(savedScene.start), savedScene.start);
        setCanvasSelection(null);
        pendingEditorFocus.current = {
          scope: scopedDraftScope(next.boot.project, savedScene), workspace: "Timeline", nodeId: null,
        };
      },
      pending: setBusy,
    });
  }, [publishOpenedView, setPlayhead]);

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

  const openLibraryProject = useCallback(async (id: string, mode: ProjectOpenMode = "auto",
    savedTarget?: { identity: ProjectionIdentity; scene: ProjectionSceneRef },
    editorOrigin?: SavedPagesEditorOrigin): Promise<Pick<Project, "id">> => {
    const saved = readProjectSelection();
    const opened = await admitSavedView(id, mode, undefined, savedTarget, editorOrigin);
    const identity = { id: projectViewId(opened) };
    rememberSelection(identity, saved);
    return identity;
  }, [admitSavedView, rememberSelection]);

  const openAgentFromLibrary = async (item: ProjectLibrarySummary): Promise<Pick<Project, "id">> => {
    const saved = readProjectSelection();
    const opened = await admitSavedView(item.id, "editor", item);
    const current = opened.kind === "full" ? opened.boot.project : null;
    if (!current || bootRef.current?.project !== current) throw new ProjectReadSupersededError();
    rememberSelection(current, saved);
    pendingLibraryAgentFocus.current = timelineSelectionScope(current);
    setAssistantOpen(true);
    setLibraryOpen(false);
    return current;
  };

  const openAgentRecentProject = useCallback(async (projectId: string) => {
    const opened = await openLibraryProject(projectId);
    requestAnimationFrame(() => {
      const active = viewRef.current;
      if (active?.kind === "full" && active.boot.project.id === opened.id) projectTitleRef.current?.focus();
    });
  }, [openLibraryProject]);

  const openAgentConversation = useCallback(async (link: AgentConversationLink) => {
    const saved = readProjectSelection();
    const opened = await admitSavedView(link.project.id, "editor", link.project);
    if (opened.kind !== "full" || viewRef.current?.kind !== "full" ||
        viewRef.current.boot.project !== opened.boot.project) return;
    rememberSelection(opened.boot.project, saved);
    setAgentConversationLink(link);
    setAssistantOpen(true);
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

  const createLibraryProject = useCallback(async (title: string, template?: "motion-study-v1", brief?: InitialProjectBrief): Promise<Project> => {
    const nativeSdk = bootRef.current?.native_sdk ?? shellSdkRef.current;
    if (!nativeSdk) throw new Error("Studio information is not ready. Retry opening the library.");
    const saved = readProjectSelection();
    const source = projectViewRevision(viewRef.current);
    let observed: Awaited<ReturnType<typeof createProjectWithRetainedIntent>> | undefined;
    try {
      const opened = await mutationGate.current.create<Project>(bootRef.current?.project ?? null,
        () => bootRef.current?.project ?? null,
        async () => {
          observed = await createProjectWithRetainedIntent(title, undefined, undefined, template, brief);
          // The receipt is the original r0. Read current authority separately,
          // including revisions authored after the creation transaction.
          const current = await openSavedProjectView(observed.outcome.project.id, "editor");
          if (current.kind !== "full") throw new Error("The new project's complete editor is unavailable. Recover its original creation request.");
          return current.boot.project;
        }, value => publishOpenedProject(value, nativeSdk), setBusy,
        { source, current: () => projectViewRevision(viewRef.current) });
      rememberSelection(opened, saved);
      if (observed) finishObservedCreation(observed.copy, observed.warning);
      return opened;
    } finally { refreshCreations(); }
  }, [publishOpenedProject, rememberSelection, finishObservedCreation, refreshCreations]);

  const recoverLibraryCreation = useCallback(async (copy: ProjectCreationCopy): Promise<Project | null> => {
    const source = projectViewRevision(viewRef.current);
    const saved = readProjectSelection();
    try {
      const observed = await recoverRetainedProjectCreation(copy);
      if (!observed.outcome) {
        setLibraryNotice(observed.warning);
        return null;
      }
      const opened = await mutationGate.current.readView({
        source, current: () => projectViewRevision(viewRef.current),
        requestedProjectId: observed.outcome.project.id,
        load: () => openSavedProjectView(observed.outcome!.project.id, "editor"),
        view: projectViewRevision, publish: publishOpenedView, pending: setBusy,
      });
      if (opened.kind !== "full") throw new Error("The recovered project's complete editor is unavailable. Its creation record was retained.");
      rememberSelection(opened.boot.project, saved);
      finishObservedCreation(observed.copy, observed.warning);
      return opened.boot.project;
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
  // Agents' board turns are placed wherever the person is: on the open Board, or into the board store.
  const boardAgentInbox = useBridgeBoardInbox(project?.id ?? null);
  useBoardAgentTurns(project, planningBoardStore, boardAgentInbox);
  useEffect(() => {
    if (libraryOpen || !assistantOpen || !project || !pendingLibraryAgentFocus.current) return;
    const focusScope = pendingLibraryAgentFocus.current;
    pendingLibraryAgentFocus.current = null;
    if (focusScope === timelineSelectionScope(project)) assistantPanel.current?.focus();
  }, [libraryOpen, assistantOpen, project]);
  useEffect(() => {
    if (libraryOpen || !createdProjectFocus.current) return;
    const createdId = createdProjectFocus.current;
    createdProjectFocus.current = null;
    if (project?.id === createdId) projectTitleRef.current?.focus();
  }, [libraryOpen, project?.id]);
  const editorialEnd = useMemo(() => project ? projectTimelineEnd(project) : { value: 0, at: null }, [project]);
  const editorialDuration = editorialEnd.value;
  const savedAssets = project?.assets;
  const productionDesign = project?.production_design;
  const describedAssets = useMemo(() => savedAssets ? describeProjectAssets(savedAssets, productionDesign) : [],
    [savedAssets, productionDesign]);
  // Scene details belong to views where a scene is the thing being worked on; other views get the width.
  const workspaceOwnsInspector = !sceneDetailsWorkspaces.has(workspace);
  const closeAssistantPanel = () => {
    if (settingsAgentHost) {
      setSettingsAgentOpen(false);
      return;
    }
    requestedPanelFocus.current = "assistant-entry";
    setAssistantOpen(false);
  };
  const openAssistantPanel = () => {
    if (assistantOpen) {
      assistantPanel.current?.focus({ preventScroll: true });
      return;
    }
    requestedPanelFocus.current = "assistant";
    setAssistantOpen(true);
  };
  const chooseWorkspace = (destination: Workspace) => {
    if (agentAsWorkspace) {
      setAssistantOpen(false);
      if (!paletteDestination.current) {
        paletteDestination.current = "workspace";
        setWorkspaceFocusRequest(request => request + 1);
      }
    }
    setWorkspace(destination);
  };
  const openWorkspaceWithHeading = (destination: Workspace) => {
    paletteDestination.current = "workspace";
    chooseWorkspace(destination);
    setWorkspaceFocusRequest(request => request + 1);
  };
  const openPortableProject = () => {
    setDeliveryCanvasReturn(null);
    setFramingReturn(null);
    setBackupExportScope(deliveryScope);
    setPlaying(false);
    chooseWorkspace("Deliver");
  };
  const openSettingsDestination = (destination: SettingsDestination) => {
    if (destination === "Library") {
      if (desktopBridge) setLibraryOpen(true);
      return;
    }
    if (destination === "Portable project") {
      openPortableProject();
      return;
    }
    setAssistantOpen(false);
    openWorkspaceWithHeading("Integrations");
  };
  const deliveryScope = project ? timelineSelectionScope(project) : null;
  const activeProductionVisit = productionVisit.current?.scope === deliveryScope ? productionVisit.current : null;
  const [projectToolEntry, setProjectToolEntry] = useState<ProjectToolEntry | null>(null);
  useEffect(() => {
    if (projectToolEntry && (projectToolEntry.scope !== deliveryScope || workspace !== "Production")) {
      setProjectToolEntry(current => current === projectToolEntry ? null : current);
    }
  }, [projectToolEntry, deliveryScope, workspace]);
  const openProjectTool = (tool: ProjectProductionTool) => {
    if (!deliveryScope) return;
    setPlaying(false);
    setProjectToolEntry({ scope: deliveryScope, tool });
    setWorkspace("Production");
  };
  const rememberProductionTool = useCallback((tool: ProductionTool, boardOrigin?: SourceBoardOrigin) => {
    if (deliveryScope) productionVisit.current = { scope: deliveryScope, tool, boardOrigin };
  }, [deliveryScope]);
  const updateCaptureDraft = useCallback((update: CaptureSourceDraftUpdate) => {
    const currentProject = bootRef.current?.project;
    if (!deliveryScope || !currentProject || timelineSelectionScope(currentProject) !== deliveryScope) return;
    setCaptureDraft(current => ({ scope: deliveryScope, draft: update(current?.scope === deliveryScope ? current.draft : undefined) }));
  }, [deliveryScope]);
  const previewSource = sceneOrderPreview?.expected;
  const activeSceneOrderPreview = sceneOrderPreview && previewSource && workspace === "Timeline" && project?.id === previewSource.project_id
    && project.generation === previewSource.generation && project.active_branch === previewSource.branch_id
    && project.revision === previewSource.base_revision ? sceneOrderPreview : null;
  const updateSceneOrderPreview = useCallback((next: SceneOrderChange | null) => {
    setSceneOrderPreview(current => current && next && graphSame(current.expected, next.expected) ? next : null);
  }, []);
  useEffect(() => {
    if (sceneOrderPreview && !activeSceneOrderPreview) setSceneOrderPreview(null);
  }, [sceneOrderPreview, activeSceneOrderPreview]);
  const activeCanvasConcept = workspace === "Narrative" && canvasConceptVisit?.position.scope === deliveryScope ? canvasConceptVisit : null;
  useEffect(() => {
    if (canvasConceptVisit && !activeCanvasConcept) setCanvasConceptVisit(null);
  }, [canvasConceptVisit, activeCanvasConcept]);
  const activeSceneForm = sceneForm?.scope === deliveryScope ? sceneForm : null;
  useLayoutEffect(() => {
    const returning = sceneFormReturn.current;
    if (!returning || activeSceneForm) return;
    sceneFormReturn.current = null;
    if (returning.scope !== deliveryScope || returning.origin.workspace !== workspace) return;
    setRailCollapsed(returning.origin.railCollapsed);
    const launcher = returning.origin.paletteLauncher;
    if (launcher !== undefined) {
      const target = launcher?.isConnected ? launcher : editorShellRef.current?.querySelector<HTMLElement>(".quick-command-trigger");
      target?.focus();
      return;
    }
    const target = returning.created ? "[data-scene-form-saved]" : "[data-scene-form-launcher]";
    editorShellRef.current?.querySelector<HTMLElement>(target)?.focus();
  }, [activeSceneForm, deliveryScope, setRailCollapsed, workspace]);
  const closeSceneForm = (created: boolean) => {
    const origin = activeSceneForm?.origin;
    sceneFormReturn.current = activeSceneForm && origin && (!created || origin.paletteLauncher === undefined)
      ? { scope: activeSceneForm.scope, origin, created } : null;
    setSceneForm(current => current === activeSceneForm ? null : current);
  };
  const openSceneForm = (origin: Workspace, paletteLauncher?: HTMLElement | null, proposal?: AssistantSceneProposal) => {
    if (!deliveryScope || !project || !sameProjectRevision(bootRef.current?.project ?? null, project)) return false;
    setPlaying(false);
    if (activeSceneForm && !railCollapsed) {
      editorShellRef.current?.querySelector<HTMLInputElement>(".add-scene-form input")?.focus();
      return false;
    }
    setSceneForm({ scope: deliveryScope, origin: { workspace: origin, railCollapsed, paletteLauncher }, proposal });
    setRailCollapsed(false);
    return true;
  };
  const activeMediaDependency = mediaDependency && mediaDependency.scope === deliveryScope
    && (mediaDependency.returning ? workspace === "Media" : workspace === "Dependencies"
      || (workspace === "Timeline" && dependencyReturn?.scope === deliveryScope
        && dependencyReturn.revision === project?.revision && dependencyReturn.sceneId === selectedSceneId))
    ? mediaDependency : null;
  useEffect(() => {
    if (mediaDependency && !activeMediaDependency) setMediaDependency(null);
  }, [mediaDependency, activeMediaDependency]);
  const activeAudioTargetsNavigation = audioTargetsNavigation && project
    && workspace === (audioTargetsNavigation.returning ? "Audio" : "Deliver")
    && audioTargetsNavigation.position.scope === deliveryScope
    && project.deliverables.some(profile => profile.id === audioTargetsNavigation.profileId)
    ? audioTargetsNavigation : null;
  useEffect(() => {
    if (audioTargetsNavigation && !activeAudioTargetsNavigation) setAudioTargetsNavigation(null);
  }, [audioTargetsNavigation, activeAudioTargetsNavigation]);

  const scopedTimelineOrigin = timelineEditorOrigin?.scope === deliveryScope ? timelineEditorOrigin : null;
  const activeTimelineOrigin = scopedTimelineOrigin?.destination === workspace ? scopedTimelineOrigin : null;
  const visitingAudioTargets = scopedTimelineOrigin?.destination === "Audio"
    && activeAudioTargetsNavigation?.returning === false;
  const visitingCanvasConcept = scopedTimelineOrigin?.destination === "Canvas" && activeCanvasConcept !== null;
  useEffect(() => {
    if (timelineEditorOrigin && !activeTimelineOrigin && !visitingAudioTargets && !visitingCanvasConcept) {
      setTimelineEditorOrigin(null);
    }
  }, [timelineEditorOrigin, activeTimelineOrigin, visitingAudioTargets, visitingCanvasConcept]);
  const activeCaption = captionNavigation?.position.scope === deliveryScope
    && workspace === (captionNavigation.returning ? "Deliver" : "Audio") ? captionNavigation : null;
  const activeCaptionCue = activeCaption?.target.kind === "cue" ? activeCaption.target : null;
  useEffect(() => {
    if (captionNavigation && !activeCaption) setCaptionNavigation(null);
  }, [captionNavigation, activeCaption]);
  const activeSourceReplacement = sourceReplacementNavigation?.position.scope === deliveryScope
    && sourceReplacementNavigation.destination === workspace ? sourceReplacementNavigation : null;
  useEffect(() => {
    if (sourceReplacementNavigation && !activeSourceReplacement) setSourceReplacementNavigation(null);
  }, [sourceReplacementNavigation, activeSourceReplacement]);
  const activeNativeSource = nativeSourceNavigation?.position.scope === deliveryScope &&
    workspace === (nativeSourceNavigation.returning ? nativeSourceNavigation.origin.workspace : "Production") &&
    project?.scenes.some(scene => scene.id === nativeSourceNavigation.sceneId) ? nativeSourceNavigation : null;
  useEffect(() => {
    if (nativeSourceNavigation && !activeNativeSource && !activeSourceReplacement) setNativeSourceNavigation(null);
  }, [nativeSourceNavigation, activeNativeSource, activeSourceReplacement]);
  const inspectingMedia = activeNativeSource?.origin.workspace === "Media" || activeMediaDependency !== null;
  const activeExplorerMedia = explorerMedia?.scope === deliveryScope && workspace === "Media" ? explorerMedia : null;
  useEffect(() => {
    if (explorerMedia && (explorerMedia.scope !== deliveryScope || (!activeExplorerMedia && !inspectingMedia))) {
      setExplorerMedia(null);
    }
  }, [activeExplorerMedia, deliveryScope, explorerMedia, inspectingMedia]);
  useLayoutEffect(() => {
    const returning = explorerMediaReturn.current;
    if (!returning || railCollapsed) return;
    explorerMediaReturn.current = null;
    if (returning.scope !== deliveryScope) return;
    const rail = editorShellRef.current?.querySelector<HTMLElement>("#studio-project-rail");
    const target = projectAssetButton(rail, returning.assetId)
      ?? rail?.querySelector<HTMLElement>('input[type="search"]');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [deliveryScope, railCollapsed, workspace, explorerMedia]);
  const activeCapture = captureNavigation?.scope === deliveryScope && captureNavigation.destination === workspace &&
    (!captureNavigation.sceneId || project?.scenes.some(scene => scene.id === captureNavigation.sceneId)) ? captureNavigation : null;
  const inspectingCaptureMedia = captureNavigation?.scope === deliveryScope && captureNavigation.destination === "Media"
    && inspectingMedia;
  useEffect(() => {
    if (captureNavigation && !activeCapture && !inspectingCaptureMedia) setCaptureNavigation(null);
  }, [captureNavigation, activeCapture, inspectingCaptureMedia]);
  const activeProcedural = proceduralNavigation?.position.scope === deliveryScope && proceduralNavigation.destination === workspace
    && project?.scenes.some(scene => scene.id === proceduralNavigation.position.sceneId) ? proceduralNavigation : null;
  useEffect(() => {
    if (proceduralNavigation && !activeProcedural) setProceduralNavigation(null);
  }, [proceduralNavigation, activeProcedural]);
  const activeComponent = componentNavigation?.position.scope === deliveryScope && componentNavigation.destination === workspace
    && project?.scenes.some(scene => scene.id === componentNavigation.position.sceneId) ? componentNavigation : null;
  useEffect(() => {
    if (componentNavigation && !activeComponent) setComponentNavigation(null);
  }, [componentNavigation, activeComponent]);
  const activeMediaComponents = mediaComponents?.position.scope === deliveryScope &&
    (mediaComponents.returning ? workspace === "Media" : workspace === "Production" || activeComponent?.destination === "Canvas")
    ? mediaComponents : null;
  useEffect(() => {
    if (mediaComponents && !activeMediaComponents) setMediaComponents(null);
  }, [mediaComponents, activeMediaComponents]);
  const activeCombination = combinationNavigation?.position.scope === deliveryScope
    && (combinationNavigation.returning ? combinationNavigation.origin : "Canvas") === workspace
    && project?.scenes.some(scene => scene.id === combinationNavigation.target.sceneId) ? combinationNavigation : null;
  useEffect(() => {
    if (combinationNavigation && !activeCombination) setCombinationNavigation(null);
  }, [combinationNavigation, activeCombination]);
  const activeStage = stageNavigation?.position.scope === deliveryScope && stageNavigation.destination === workspace
    && project?.scenes.some(scene => scene.id === stageNavigation.position.sceneId) ? stageNavigation : null;
  useEffect(() => {
    if (stageNavigation && !activeStage) setStageNavigation(null);
  }, [stageNavigation, activeStage]);
  const measuredOriginExists = measuredNavigation?.position.scope === deliveryScope &&
    (!measuredNavigation?.position.sceneId || project?.scenes.some(scene => scene.id === measuredNavigation.position.sceneId));
  const activeMeasured = measuredOriginExists && measuredNavigation?.destination === workspace ? measuredNavigation : null;
  const inspectingMeasuredMedia = measuredOriginExists && measuredNavigation?.destination === "Media"
    && inspectingMedia;
  useEffect(() => {
    if (measuredNavigation && !activeMeasured && !inspectingMeasuredMedia) setMeasuredNavigation(null);
  }, [measuredNavigation, activeMeasured, inspectingMeasuredMedia]);
  const identityOriginExists = identityNavigation?.position.scope === deliveryScope;
  const activeIdentity = identityOriginExists && identityNavigation?.destination === workspace ? identityNavigation : null;
  const inspectingIdentityMedia = identityOriginExists && identityNavigation?.destination === "Media"
    && inspectingMedia;
  useEffect(() => {
    if (identityNavigation && !activeIdentity && !inspectingIdentityMedia) setIdentityNavigation(null);
  }, [identityNavigation, activeIdentity, inspectingIdentityMedia]);
  const generationOriginExists = generationNavigation?.position.scope === deliveryScope &&
    project?.paid_generation?.jobs.some(job => job.spec.id === generationNavigation?.view.jobId);
  const activeGeneration = generationOriginExists && generationNavigation?.destination === workspace ? generationNavigation : null;
  const inspectingGenerationMedia = generationOriginExists && generationNavigation?.destination === "Media"
    && inspectingMedia;
  useEffect(() => {
    if (generationNavigation && !activeGeneration && !inspectingGenerationMedia) setGenerationNavigation(null);
  }, [generationNavigation, activeGeneration, inspectingGenerationMedia]);
  const inspectingCraftTool = craftNavigation?.scope === deliveryScope && craftNavigation.destination === "Production"
    && ((activeProcedural?.destination === "Canvas" && Boolean(activeProcedural.view.pattern)) ||
      (activeStage?.destination === "Canvas" && Boolean(activeStage.view.pattern)) ||
      (activeComponent?.destination === "Canvas" && Boolean(activeComponent.view.pattern)) ||
      ((activeMeasured?.destination === "Canvas" || activeMeasured?.destination === "Media" || inspectingMeasuredMedia)
        && Boolean(measuredNavigation?.view.pattern)));
  const activeCraft = craftNavigation?.scope === deliveryScope && craftNavigation.destination === workspace &&
    (craftNavigation.sceneId === null || project?.scenes.some(scene => scene.id === craftNavigation.sceneId)) ? craftNavigation : null;
  useEffect(() => {
    if (craftNavigation && !activeCraft && !inspectingCraftTool) setCraftNavigation(null);
  }, [craftNavigation, activeCraft, inspectingCraftTool]);
  const rememberedDeliveryProfileId = useMemo(() => {
    if (!deliveryScope) return undefined;
    if (rememberedDeliveryProfile?.scope === deliveryScope) return rememberedDeliveryProfile.id;
    try {
      return window.localStorage.getItem(DELIVERY_PROFILE_PREFERENCE_PREFIX + deliveryScope) ?? undefined;
    } catch {
      return undefined;
    }
  }, [deliveryScope, rememberedDeliveryProfile]);
  const rememberDeliveryProfile = useCallback((id: string) => {
    const current = bootRef.current?.project;
    if (!deliveryScope || !current || timelineSelectionScope(current) !== deliveryScope ||
        !current.deliverables.some(profile => profile.id === id)) return;
    setRememberedDeliveryProfile({ scope: deliveryScope, id });
    try {
      window.localStorage.setItem(DELIVERY_PROFILE_PREFERENCE_PREFIX + deliveryScope, id);
    } catch {
      // Keep the selection for this session when local storage is unavailable.
    }
  }, [deliveryScope]);
  const productionOutputResume = workspace === "Deliver" && productionOutputRequest?.scope === deliveryScope &&
    project?.deliverables.some(profile => profile.id === productionOutputRequest.profileId) ? productionOutputRequest : null;
  const activeInspectionOrigin = workspace === "Deliver" && inspectionOrigin?.scope === deliveryScope ? inspectionOrigin : null;
  const activeDistillationOrigin = workspace === "Canvas" && distillationOrigin?.scope === deliveryScope &&
    project?.production_design?.distillation_instances?.some(instance => instance.id === distillationOrigin.instanceId)
      ? distillationOrigin : null;
  const activeEvaluationNavigation = evaluationNavigation?.scope === deliveryScope && evaluationNavigation.destination === workspace
    && project?.scenes.some(scene => scene.id === evaluationNavigation.sceneId) ? evaluationNavigation : null;
  useEffect(() => {
    if (evaluationNavigation && !activeEvaluationNavigation) setEvaluationNavigation(null);
  }, [evaluationNavigation, activeEvaluationNavigation]);
  const activeDistillationResume = workspace === "Production" && distillationResume?.scope === deliveryScope ? distillationResume : null;
  useEffect(() => {
    if (distillationOrigin && !activeDistillationOrigin) setDistillationOrigin(null);
    if (distillationResume && !activeDistillationResume) setDistillationResume(null);
  }, [distillationOrigin, activeDistillationOrigin, distillationResume, activeDistillationResume]);
  useEffect(() => {
    if (productionOutputRequest && !productionOutputResume) setProductionOutputRequest(null);
    if (inspectionOrigin && !activeInspectionOrigin) setInspectionOrigin(null);
    if (inspectionReturnScope) setInspectionReturnScope(null);
  }, [productionOutputRequest, productionOutputResume, inspectionOrigin, activeInspectionOrigin, inspectionReturnScope]);
  const openProductionRender = (profileId: string, focusHeading?: boolean) => {
    if (!deliveryScope || !project?.deliverables.some(profile => profile.id === profileId)) return;
    setPlaying(false);
    setProductionOutputRequest({ scope: deliveryScope, profileId, focusHeading });
    chooseWorkspace("Deliver");
  };
  const activeFrameRateOrigin = frameRateOrigin && workspace === "Deliver" &&
    frameRateOrigin.scope === deliveryScope &&
    project?.deliverables.some(profile => profile.id === frameRateOrigin.profileId) ? frameRateOrigin : null;
  useEffect(() => {
    if (frameRateOrigin && !activeFrameRateOrigin) setFrameRateOrigin(null);
  }, [frameRateOrigin, activeFrameRateOrigin]);
  const activeDeliveryCanvasReturn = deliveryCanvasReturn && project
    && (workspace === "Canvas" || workspace === "Deliver")
    && deliveryCanvasReturn.scope === deliveryScope
    && project.deliverables.some(profile => profile.id === deliveryCanvasReturn.profileId)
    ? deliveryCanvasReturn : null;
  useEffect(() => {
    if (deliveryCanvasReturn && !activeDeliveryCanvasReturn) setDeliveryCanvasReturn(null);
  }, [deliveryCanvasReturn, activeDeliveryCanvasReturn]);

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
  const selectEditorTimebase = (profileId: string, mode: TimecodeMode) => {
    const current = bootRef.current?.project;
    if (!current || !deliveryScope || timelineSelectionScope(current) !== deliveryScope) return;
    const profile = current.deliverables.find(profile => profile.id === profileId);
    if (!profile) return;
    const numbering = mode === "df" && supportsDropFrame(profile.frame_rate) ? "df" : "ndf";
    setPlaying(false);
    setTimebaseProfileId(profile.id);
    setTimecodeMode(numbering);
    if (desktopBridge) {
      try {
        const preference: EditorTimebase = { profileId: profile.id, mode: numbering };
        window.localStorage.setItem(EDITOR_TIMEBASE_PREFERENCE_PREFIX + deliveryScope, JSON.stringify(preference));
      } catch {
        // Keep the chosen clock for this session when local storage is unavailable.
      }
    }
  };
  const selectedScene = useMemo(
    () => project?.scenes.find((scene) => scene.id === selectedSceneId) ?? null,
    [project, selectedSceneId],
  );

  const activeFramingReturn = framingReturn && project && selectedScene?.renderer === "motion-canvas"
    && framingReturn.sceneId === selectedScene.id && framingReturn.scope === deliveryScope
    && (workspace === "Canvas" || workspace === "Deliver")
    && project.deliverables.some(profile => profile.id === framingReturn.profileId)
    && project.deliverables.some(profile => profile.id === framingReturn.comparisonProfileId)
    ? framingReturn : null;
  useEffect(() => {
    if (framingReturn && !activeFramingReturn && !activeCanvasConcept) setFramingReturn(null);
  }, [framingReturn, activeFramingReturn, activeCanvasConcept]);

  const activeFilmTiming = project && filmTimingNavigation
    && filmTimingNavigation.position.scope === deliveryScope
    && project.deliverables.some(profile => profile.id === filmTimingNavigation.target.profileId)
    && workspace === (filmTimingNavigation.returning ? "Deliver" : "Timeline") ? filmTimingNavigation : null;
  useEffect(() => {
    if (filmTimingNavigation && !activeFilmTiming) setFilmTimingNavigation(null);
  }, [filmTimingNavigation, activeFilmTiming]);

  const activeJobsNavigation = project && jobsNavigation
    && jobsNavigation.scope === timelineSelectionScope(project) && jobsNavigation.revision === project.revision
    && (workspace === "Jobs"
      || (workspace === "Timeline" && jobsNavigation.destination === "Timeline" && jobsNavigation.sceneId === selectedScene?.id)
      || (workspace === "Deliver" && jobsNavigation.destination === "Deliver"
        && project.deliverables.some(profile => profile.id === jobsNavigation.profileId)))
    ? jobsNavigation : null;
  useEffect(() => {
    if (jobsNavigation && !activeJobsNavigation) setJobsNavigation(null);
  }, [activeJobsNavigation, jobsNavigation]);
  const returnToJobs = () => {
    const hybrid = activeJobsNavigation?.hybrid;
    if (hybrid && project?.deliverables.some(profile => profile.id === hybrid.profileId)) {
      setDeliveryOrigin(hybrid);
    }
    setPlaying(false);
    setWorkspace("Jobs");
  };
  useLayoutEffect(() => {
    if (workspace === "Jobs") {
      editorShellRef.current?.querySelector('.workspace-bar [aria-current="page"]')
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [workspace]);

  const activeDeliveryOrigin = project && deliveryOrigin
    && deliveryOrigin.scope === deliveryScope && deliveryOrigin.revision === project.revision
    && (workspace === deliveryOrigin.destination || workspace === "Deliver")
    && project.deliverables.some(profile => profile.id === deliveryOrigin.profileId
      && (deliveryOrigin.destination === "Jobs" || profile.voice_track_id === deliveryOrigin.takeId))
    ? deliveryOrigin : null;
  const activeHybridVoice = workspace === "Audio" && activeDeliveryOrigin?.destination === "Audio" ? activeDeliveryOrigin : null;
  useEffect(() => {
    if (deliveryOrigin && !activeDeliveryOrigin) setDeliveryOrigin(null);
  }, [activeDeliveryOrigin, deliveryOrigin]);

  const activeRuntimeSetupOrigin = project && runtimeSetupOrigin
    && runtimeSetupOrigin.scope === deliveryScope && runtimeSetupOrigin.revision === project.revision
    && (workspace === runtimeSetupOrigin.workspace || workspace === "Integrations")
    && project.deliverables.some(profile => profile.id === runtimeSetupOrigin.profileId)
    ? runtimeSetupOrigin : null;
  useEffect(() => {
    if (runtimeSetupOrigin && !activeRuntimeSetupOrigin) setRuntimeSetupOrigin(null);
  }, [activeRuntimeSetupOrigin, runtimeSetupOrigin]);

  const activeDependencyReturn = project && dependencyReturn
    && dependencyReturn.scope === deliveryScope && dependencyReturn.revision === project.revision
    && (workspace === "Dependencies" || (workspace === "Timeline" && dependencyReturn.sceneId === selectedScene?.id))
    ? dependencyReturn : null;
  useEffect(() => {
    if (dependencyReturn && !activeDependencyReturn) setDependencyReturn(null);
  }, [activeDependencyReturn, dependencyReturn]);

  const [reviewHandoff, setReviewHandoff] = useState<ReviewHandoff | null>(null);
  const activeReviewHandoff = project && reviewHandoff?.owner === reviewOwner(project)
    && workspace === (reviewHandoff.stage === "return" ? "Review" : "Deliver") ? reviewHandoff : null;
  useEffect(() => {
    if (reviewHandoff && !activeReviewHandoff) setReviewHandoff(null);
  }, [reviewHandoff, activeReviewHandoff]);

  const followingClaimAsset = workspace === "Media" || inspectingMedia;
  const activeReviewNavigation = project && reviewNavigation
    && reviewNavigation.owner === reviewOwner(project)
    && (reviewNavigation.destination === workspace || (reviewNavigation.destination === "Brief"
      && reviewNavigation.assetVisit?.returning === false && followingClaimAsset))
    && project.reviews.some(review => review.id === reviewNavigation.reviewId)
    && (reviewNavigation.destination === "Review" || reviewNavigation.destination === "Brief"
      || reviewNavigation.sceneId === selectedScene?.id)
    ? reviewNavigation : null;
  useEffect(() => {
    if (reviewNavigation && !activeReviewNavigation
      && !(reviewNavigation.destination === "Canvas" && activeCanvasConcept)) setReviewNavigation(null);
  }, [reviewNavigation, activeReviewNavigation, activeCanvasConcept]);

  const claimAssetVisit = workspace === "Media" && activeReviewNavigation?.destination === "Brief"
    && activeReviewNavigation.assetVisit?.returning === false ? activeReviewNavigation.assetVisit : null;

  const returnToReview = activeReviewNavigation && activeReviewNavigation.destination !== "Review" ? () => {
    setPlaying(false);
    if (activeReviewNavigation.destination !== "Brief") {
      const previousProfileId = activeReviewNavigation.previousProfileId;
      setTimebaseProfileId(project?.deliverables.some(profile => profile.id === previousProfileId) ? previousProfileId : null);
    }
    setReviewNavigation({ owner: activeReviewNavigation.owner, reviewId: activeReviewNavigation.reviewId, destination: "Review" });
    setWorkspace("Review");
  } : undefined;

  const activeReviewNote = activeReviewNavigation && activeReviewNavigation.destination !== "Review"
    ? project?.reviews.find(review => review.id === activeReviewNavigation.reviewId) : undefined;
  const reviewFraming = activeReviewNote && activeReviewNavigation?.destination !== "Brief" && <ReviewFraming review={activeReviewNote}
    saved={project?.deliverables.find(profile => profile.id === activeReviewNote.anchor.profile_id)}
    current={selectedProfile} canvas={activeReviewNavigation?.destination === "Canvas"} />;

  const proposalScope = project ? scopedDraftScope(project, selectedScene) : null;
  const planningExchangeAvailable = workspace === "Narrative" || workspace === "Storyboard";
  const changeFilesAvailable = planningExchangeAvailable || Boolean(selectedScene?.nodes.length);
  const changeFilesOpen = changeFilesRequest?.scope === proposalScope && changeFilesRequest.workspace === workspace;
  useEffect(() => {
    if (changeFilesRequest && !changeFilesOpen) setChangeFilesRequest(null);
  }, [changeFilesOpen, changeFilesRequest]);
  const openChangeFiles = (launcher: HTMLElement | null) => {
    if (!proposalScope || !changeFilesAvailable) return;
    changeFilesLauncher.current = launcher;
    setChangeFilesRequest({ scope: proposalScope, workspace });
  };
  const externalReviewResource = project && reviewSelection?.owner === reviewOwner(project) ? reviewSelection.resource : null;
  const activeProposalReview = proposalReview?.scope === proposalScope && proposalReview?.workspace === workspace ? proposalReview : null;
  const compactReviewOwnsInspectorSpace = compactWorkspace && Boolean(activeProposalReview);
  const showWorkspaceInspector = inspectorOpen && !compactReviewOwnsInspectorSpace;
  const reviewingProposal = Boolean(activeProposalReview);
  useLayoutEffect(() => {
    if (reviewingProposal) proposalReviewHeading.current?.focus();
  }, [reviewingProposal]);
  const selectedAssistantNodeId = canvasSelection && canvasSelection.scope === proposalScope &&
    selectedScene?.nodes.some(node => node.id === canvasSelection.nodeId) ? canvasSelection.nodeId : null;
  useEffect(() => {
    const previous = lastEditorialPosition.current;
    if (!desktopBridge || !deliveryScope || previous?.scope !== deliveryScope || playing || playheadMediaClock ||
        scrubPreview || !selectedScene) return;
    const position = {
      sceneId: selectedScene.id,
      playhead: Math.min(playhead, editorialDuration),
      canvasNodeId: selectedAssistantNodeId,
      exactTime: playhead <= editorialDuration ? exactPlayhead : null,
    };
    if (previous.sceneId === position.sceneId && previous.playhead === position.playhead &&
        previous.canvasNodeId === position.canvasNodeId && previous.exactTime === position.exactTime) return;
    lastEditorialPosition.current = { scope: deliveryScope, ...position };
    try {
      window.localStorage.setItem(EDITORIAL_POSITION_PREFIX + deliveryScope, JSON.stringify(position));
    } catch {
      // The current editor position remains available in this session.
    }
  }, [deliveryScope, desktopBridge, editorialDuration, exactPlayhead, playhead, playheadMediaClock, playing, scrubPreview,
    selectedAssistantNodeId, selectedScene]);
  const selectAssistantObject = useCallback((scope: string, nodeId: string | null) => {
    setCanvasSelection(current => current?.scope === scope && current.nodeId === nodeId ? current : { scope, nodeId });
  }, []);
  useEffect(() => {
    if (proposalReview && !activeProposalReview) setProposalReview(null);
  }, [proposalReview, activeProposalReview]);
  useLayoutEffect(() => {
    const pending = pendingEditorFocus.current;
    if (!pending || workspace !== pending.workspace) return;
    pendingEditorFocus.current = null;
    if (pending.scope !== proposalScope) return;
    const selector = pending.workspace === "Timeline" ? ".preview-wrap"
      : pending.nodeId === null ? ".canvas-toolbar"
        : '.canvas-object-tree button[data-node-id="' + CSS.escape(pending.nodeId) + '"]';
    editorShellRef.current?.querySelector<HTMLElement>(selector)?.focus();
  }, [workspace, proposalScope]);
  useEffect(() => {
    if (!project || savedPagesFocusProject.current !== project) return;
    // Let the reopened workspace finish its own entry focus first.
    const frame = requestAnimationFrame(() => {
      savedPagesFocusProject.current = null;
      editorShellRef.current?.querySelector<HTMLButtonElement>(".studio-options-trigger")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [project]);

  const openSourceReview = (nodeId: string | null) => {
    if (!project || !selectedScene) return;
    const resource = nodeId ? canvasReviewResource(nodeId) : "scene:" + selectedScene.id;
    if (!sameProjectRevision(bootRef.current?.project ?? null, project) ||
        reviewResourceScene(project, resource)?.id !== selectedScene.id) {
      setError("The saved review source changed. Select the current scene or object again.");
      return;
    }
    settingsAgentHost?.closest("dialog")?.close();
    setReviewNavigation(null);
    setReviewSelection({ owner: reviewOwner(project), resource });
    setAssistantOpen(false);
    setProposalReview(null);
    setWorkspace("Review");
  };

  const selectScene = useCallback((id: string, seekToStart = true) => {
    setSelectedSceneId(id);
    if (!seekToStart) return;
    const scene = project?.scenes.find((candidate) => candidate.id === id);
    if (scene) setPlayhead(seconds(scene.start), scene.start);
  }, [project]);

  // All visual workspaces seek the same project-global editorial clock.
  // A seek is a view operation, not a creative project mutation.
  const seekTo = useCallback((requestedSeconds: number, selectCoveringScene = true,
    mediaClock: symbol | null = null, scrubPreview = false, exact?: RationalTime | null) => {
    if (!project || !Number.isFinite(requestedSeconds)) return;
    const next = Math.max(0, Math.min(editorialDuration, requestedSeconds));
    const at = exact && seconds(exact) === next ? exact : null;
    setPlaying(false);
    setPlayheadPosition(previous => next === previous.seconds && at?.num === previous.at?.num
      && at?.den === previous.at?.den && mediaClock === previous.mediaClock && scrubPreview === previous.scrubPreview
      ? previous : { seconds: next, at, mediaClock, scrubPreview });
    if (!selectCoveringScene) return;
    const scene = sceneAtTimelineTime(project, next, editorialEnd, at);
    if (scene) setSelectedSceneId(scene.id);
  }, [project, editorialDuration, editorialEnd]);
  const seekOnCanvas = useCallback((time: number, at?: RationalTime | null) =>
    seekTo(time, true, null, false, at), [seekTo]);
  const seekOnTimeline = useCallback((time: number, selectCoveringScene = true, at?: RationalTime | null) =>
    seekTo(time, selectCoveringScene, null, false, at), [seekTo]);
  const previewTimelinePlayhead = useCallback((time: number, at?: RationalTime | null) =>
    seekTo(time, false, null, true, at), [seekTo]);
  const seekFromMedia = useCallback((seconds: number, mediaClock: symbol | undefined) => {
    seekTo(seconds, true, mediaClock ?? null);
  }, [seekTo]);

  const stepFrame = useCallback((direction: -1 | 1) => {
    if (!project) return;
    setPlaying(false);
    const next = stepTimelineFrame({ value: playhead, at: exactPlayhead }, timebaseRate, direction, editorialEnd);
    setPlayhead(next.value, next.at);
    const scene = sceneAtTimelineTime(project, next.value, editorialEnd, next.at);
    if (scene) setSelectedSceneId(scene.id);
  }, [exactPlayhead, playhead, project, editorialEnd, setPlayhead, timebaseRate]);

  const selectedSceneIndex = project ? project.scenes.findIndex(item => item.id === selectedSceneId) : -1;
  const stepScene = useCallback((direction: -1 | 1) => {
    if (!project || project.scenes.length === 0) return;
    const index = project.scenes.findIndex(item => item.id === selectedSceneId);
    const next = project.scenes[Math.max(0, Math.min(project.scenes.length - 1, (index < 0 ? 0 : index) + direction))];
    if (next) selectScene(next.id, true);
  }, [project, selectedSceneId, selectScene]);
  const programSceneStep: SceneStep | undefined = project && project.scenes.length > 1 ? {
    step: stepScene,
    canPrevious: selectedSceneIndex > 0,
    canNext: selectedSceneIndex < project.scenes.length - 1,
  } : undefined;
  // The board opens a linked scene where scenes are edited: the Timeline, with that scene selected.
  const openBoardSceneInEditor = (sceneId: string) => {
    const current = bootRef.current?.project;
    const scene = current?.scenes.find(item => item.id === sceneId);
    if (!current || !scene) return;
    pendingEditorFocus.current = { scope: scopedDraftScope(current, scene), workspace: "Timeline", nodeId: null };
    setPlaying(false);
    selectScene(sceneId);
    chooseWorkspace("Timeline");
  };
  // Asking the Agent from the board only drafts the request; the person still sends it.
  /** From the Board: open the panel with the text and items, or (with `report`) prepare the request with the panel closed. */
  const askAgentFromBoard = (prompt: string, board: AssistantBoardReference[] = [], report?: (result: AssistantPrefillResult) => void,
    relations: AssistantBoardRelation[] = [], boardRead?: AssistantComposerPrefill["boardRead"]) => {
    const current = bootRef.current?.project;
    if (!current) return;
    setAssistantPrefill({ scope: timelineSelectionScope(current),
      prefill: report ? { prompt, board, relations, prepare: true, report, boardRead } : { prompt, board, relations } });
    if (!report) openAssistantPanel();
  };
  // Loop keeps playing the scene that held the playhead when it was switched on.
  const [loopRange, setLoopRange] = useState<{ start: number; end: number } | null>(null);
  const loopRef = useRef(loopRange);
  loopRef.current = loopRange;
  const toggleLoop = useCallback(() => {
    if (!project) return;
    setLoopRange(current => {
      if (current) return null;
      const scene = sceneAtTimelineTime(project, playhead, editorialEnd) ?? project.scenes.find(item => item.id === selectedSceneId);
      return scene ? { start: seconds(scene.start), end: seconds(scene.start) + seconds(scene.duration) } : null;
    });
  }, [project, playhead, editorialEnd, selectedSceneId]);

  useEffect(() => {
    if (!playing || !project) return;
    let lastTick = performance.now();
    const timer = window.setInterval(() => {
      // Keep the redraw cadence separate from elapsed editorial time.
      const now = performance.now();
      const elapsed = (now - lastTick) / 1000;
      lastTick = now;
      setPlayhead((current) => {
        const loop = loopRef.current;
        let next = Math.min(editorialDuration, current + elapsed);
        if (loop && current >= loop.start && current < loop.end && next >= loop.end) next = loop.start;
        const scene = sceneAtTimelineTime(project, next, editorialEnd);
        if (scene) setSelectedSceneId(scene.id);
        if (next >= editorialDuration) setPlaying(false);
        return next;
      });
    }, 100);
    return () => window.clearInterval(timer);
  }, [playing, project, editorialDuration, editorialEnd, setPlayhead]);

  // First run on the desktop app opens setup once; the browser preview stays a plain demo,
  // and automated sessions (navigator.webdriver) never get a first-run dialog in their way.
  const projectReady = Boolean(project);
  useEffect(() => {
    if (desktopBridge && projectReady && !navigator.webdriver && !setupProgress()) setSetupOpen(true);
  }, [desktopBridge, projectReady]);
  const shortcutActions = useRef<Record<string, (direction: -1 | 1) => void>>({});
  shortcutActions.current = {
    "play-pause": () => setPlaying(current => !current),
    pause: () => setPlaying(false),
    play: () => setPlaying(true),
    "step-frame": direction => stepFrame(direction),
    "toggle-loop": () => toggleLoop(),
    shortcuts: () => setShortcutSheetOpen(true),
    "workspace-narrative": () => chooseWorkspace("Narrative"),
    "workspace-timeline": () => chooseWorkspace("Timeline"),
    "workspace-review": () => chooseWorkspace("Review"),
    "workspace-board": () => chooseWorkspace("Board"),
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (libraryOpen || !project || event.defaultPrevented || event.isComposing || event.keyCode === 229 || document.querySelector("dialog[open]")) return;
      if (isPaletteShortcut(event)) {
        event.preventDefault();
        event.stopPropagation();
        setPaletteOpen((open) => !open);
        return;
      }
      if (paletteOpen || event.altKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (isTypingTarget(target)) return;
      // Workspace keys work everywhere; the board has no playhead, so editor keys stay off there.
      const entry = matchShortcut(event, workspace === "Board" ? ["workspaces"] : ["editor", "workspaces"]);
      if (!entry || entry.id === "palette") return;
      const navigation = entry.combos.some(combo => combo.key.startsWith("Arrow") || combo.key === "Home" || combo.key === "End");
      if (navigation && ownsNavigationKeys(target)) return;
      if (entry.id === "play-pause") {
        // Native activation of the focused control owns Space. The transport
        // shortcut applies when focus is on the editorial surface itself.
        if (target?.closest("button, a[href], summary, [role='button'], [role='checkbox'], [role='switch'], [role='tab'], [role='menuitem']")) return;
      }
      // The timeline surface handles its own arrows, Home, End and zoom keys.
      if (target?.closest(".track-area") && navigation) return;
      // Copy, paste and delete act on the timeline only while it has focus, so copying
      // selected text or deleting elsewhere keeps working as usual.
      if ((entry.id === "timeline-copy" || entry.id === "timeline-paste" || entry.id === "timeline-delete")
        && !(target?.closest(".timeline-panel") && !window.getSelection()?.toString())) return;
      const direction: -1 | 1 = event.key === "ArrowLeft" || event.key === "ArrowUp" || event.key === "Home" || event.key === "-" ? -1 : 1;
      const local = shortcutActions.current[entry.id];
      event.preventDefault();
      if (local) local(direction);
      else dispatchShortcut(entry.id, { direction });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [paletteOpen, libraryOpen, project, workspace]);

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
        if (timelineSelectionScope(source) !== timelineSelectionScope(next)) {
          restoreEditorialPosition(next, true);
          setPlaying(false);
        } else {
          setSelectedSceneId(selected => selected && next.scenes.some(scene => scene.id === selected)
            ? selected : next.scenes[0]?.id ?? null);
        }
      },
      setBusy,
      "update", expectedActiveBranch,
    );
  }, [boot, restoreEditorialPosition]);

  // Deliver has its own error boundary and must observe a rejected CAS before
  // selecting newly authored profiles. Other editor controls retain their
  // globally reported, nonthrowing commit contract.
  const commitRequired = useCallback(async (change: Change): Promise<void> => {
    await transactProject(source => applyChange(source, change),
      change.type === "checkout_branch" ? change.branch_id : undefined);
  }, [transactProject]);

  // Camera keeps an uncertain attempt until this original mutation returns.
  // A Project observation or a swallowed error cannot acknowledge the attempt.
  const commitCamera = useCallback((change: Change): Promise<Project> =>
    transactProject(source => applyChange(source, change),
      change.type === "checkout_branch" ? change.branch_id : undefined), [transactProject]);

  // Edits of a scene's own code and picture share Ctrl+Z with the timeline.
  const commitSceneEdit = useCallback(async (edit: TimelineEdit): Promise<void> => {
    setError(null);
    try {
      const next = await transactProject(source => applyChange(source, edit.redo(source)));
      recordTimelineEdit(next, edit);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      throw reason;
    }
  }, [transactProject]);

  // A Draft frame on the Board becomes a project scene at the end of the film.
  const createSceneFromBoard = useCallback(async (name: string): Promise<string> => {
    const earlier = new Set((bootRef.current?.project.scenes ?? []).map(scene => scene.id));
    const saved = await commitCamera({ type: "add_scene", name, objective: "", duration_seconds: 6 });
    const added = saved.scenes.filter(scene => !earlier.has(scene.id));
    if (added.length !== 1) throw new Error("The scene was added, but the board could not find it. Reopen the Board to see it.");
    return added[0].id;
  }, [commitCamera]);

  const renameSceneFromBoard = useCallback(async (sceneId: string, name: string): Promise<void> => {
    await commitCamera({ type: "rename_scene", scene_id: sceneId, name });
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
    setReviewNavigation(null);
    setReviewSelection({ owner: reviewOwner(source), resource: anchor.resource });
    setWorkspace("Review");
  }, []);
  const commitMarker = useCallback((change: MarkerChange, requestId: string): Promise<Project> =>
    transactProject(source => applyChange(source, change, requestId)), [transactProject]);

  const commitSceneTiming = useCallback((project: Project, change: SceneTimingChange | SceneOrderChange, requestId: string): Promise<Project> =>
    transactProject(source => {
      if (timelineSelectionScope(source) !== timelineSelectionScope(project) || source.revision !== project.revision) {
        throw new Error("The saved project changed after you prepared this scene edit.");
      }
      return applyChange(source, change, requestId);
    }), [transactProject]);

  const keepSceneOrderPosition = (original: Project, next: Project) => {
    const scene = sceneAtTimelineTime(original, playhead, undefined, exactPlayhead);
    if (!scene || scene.id !== selectedSceneId) return;
    const moved = next.scenes.find(item => item.id === scene.id);
    if (!moved || graphSame(scene.start, moved.start)) return;
    let at: RationalTime | null = null;
    try {
      if (exactPlayhead) at = addTimelineTime(moved.start, subtractTimelineTime(exactPlayhead, scene.start));
    } catch { /* Keep the equivalent displayed position if the derived fraction is out of range. */ }
    const value = at ? seconds(at) : seconds(moved.start) + (playhead - seconds(scene.start));
    setPlayheadPosition(current => current.seconds === playhead && current.at === exactPlayhead
      && current.mediaClock === null && !current.scrubPreview ? { ...current, seconds: value, at } : current);
  };

  const commitScoped = useCallback((change: ScopedMutationChange, requestId: string): Promise<Project> =>
    transactProject(source => applyChange(source, change, requestId)), [transactProject]);

  const refreshSavedBranch = useCallback(async (source: Project): Promise<Project> => {
    if (!("__TAURI_INTERNALS__" in window) || !bootRef.current
        || timelineSelectionScope(bootRef.current.project) !== timelineSelectionScope(source)) {
      throw new Error("Recovery requires the same saved project and branch in Studio Desktop.");
    }
    const next = await admitSavedView(source.id, "editor", source);
    if (next.kind !== "full") throw new Error("The complete saved project is unavailable.");
    return next.boot.project;
  }, [admitSavedView]);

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
      await commitRequired(change);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, [commitRequired]);
  const markFrame = useCallback(() => {
    if (!project) return;
    void commit({
      type: "add_marker",
      at: exactPlayhead ?? timelineMarkerTime(playhead, timebaseRate),
      label: "Marker " + (project.markers.length + 1),
    });
  }, [project, exactPlayhead, playhead, timebaseRate, commit]);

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

  const ingestAsset = useCallback(async (path: string): Promise<ImportedMedia | undefined> => {
    let imported: ImportedMedia | undefined;
    await ingestFile(async source => {
      const result = await importAssetFile(source, path);
      const { intent, project: receiptProject } = result.receipt;
      if (intent.kind === "asset") {
        const earlierIds = new Set(source.assets.map(asset => asset.id));
        const added = receiptProject.assets.filter(asset => !earlierIds.has(asset.id));
        const asset = added.length === 1 ? added[0] : undefined;
        // A subsequent read may also contain another import, or removal of this one.
        const stillSaved = asset && asset.name === intent.name && asset.media_type === intent.media_type
          && asset.content_sha256 && result.project.assets.some(current => current.id === asset.id
            && current.content_sha256 === asset.content_sha256);
        imported = { name: intent.name, mediaType: intent.media_type, assetId: stillSaved ? asset.id : null };
      }
      return result;
    });
    return imported;
  }, [ingestFile]);

  /** The Board's "From your computer…": the system file picker, then the file joins the project's media. */
  const importBoardFile = useCallback(async () => {
    const path = await chooseAssetImportSource();
    if (path === null) return null;
    const imported = await ingestAsset(path);
    if (!imported) return null;
    if (!imported.assetId) throw new Error(imported.name + " was imported, but the project changed meanwhile. Find it in Media.");
    return { id: imported.assetId, media_type: imported.mediaType, name: imported.name };
  }, [ingestAsset]);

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
  const importPortableBundle = useCallback(async (path: string, plan: PortableBundlePlan): Promise<Project> => {
    const nativeSdk = bootRef.current?.native_sdk ?? shellSdkRef.current;
    if (!nativeSdk) throw new Error("Studio information is not ready. Retry opening the library.");
    const saved = readProjectSelection(), source = projectViewRevision(viewRef.current);
    let observed: Awaited<ReturnType<typeof importBundleWithRetainedPlan>> | undefined;
    try {
      const opened = await mutationGate.current.create<Project>(
        bootRef.current?.project ?? null, () => bootRef.current?.project ?? null,
        async () => {
          observed = await importBundleWithRetainedPlan(path, plan, importProjectBundle);
          const current = await openSavedProjectView(observed.project.id, "editor");
          if (current.kind !== "full" || current.boot.project.generation !== observed.project.generation) {
            throw new Error("The imported project changed or needs the saved-page view. Check its original import result in the library.");
          }
          assertPortableImportRevision(String(current.boot.project.revision), String(observed.project.revision));
          return current.boot.project;
        }, value => publishOpenedProject(value, nativeSdk), setBusy,
        { source, current: () => projectViewRevision(viewRef.current) });
      rememberSelection(opened, saved);
      if (observed) finishBundleImport(observed.copy);
      return opened;
    } finally { refreshBundleImports(); }
  }, [publishOpenedProject, rememberSelection, finishBundleImport, refreshBundleImports]);
  const recoverLibraryBundle = useCallback(async (copy: BundleImportCopy): Promise<Pick<Project, "id"> | null> => {
    const source = projectViewRevision(viewRef.current), saved = readProjectSelection();
    try {
      const committed = await recoverRetainedBundleImport(copy);
      if (!committed) return null;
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
          assertPortableImportRevision(identity.revision, committed.inspectedRevision);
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
      currentProjectId={view ? projectViewId(view) : null} currentProject={project}
      focusRetainedImports={focusRetainedImports}
      onClose={(createdProjectId, openBrief) => {
        const showBrief = openBrief && createdProjectId && bootRef.current?.project.id === createdProjectId;
        createdProjectFocus.current = showBrief ? null : createdProjectId ?? null;
        if (showBrief) openWorkspaceWithHeading("Brief");
        setLibraryOpen(false);
        setFocusRetainedImports(false);
      }}
      onList={listProjectLibrary} onOpen={openLibraryProject} onOpenAgent={openAgentFromLibrary}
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
    const editorOrigin = savedPagesEditorOrigin.current;
    return (
      <main className="projection-shell">
        <ProjectProjectionWorkspace
          key={JSON.stringify([id, view.head.identity.generation, view.head.identity.revision])}
          view={view} busy={busy} libraryOpen={libraryOpen} returningToEditor={Boolean(editorOrigin)} rendererLabels={rendererLabels}
          notice={[bootError, libraryNotice].filter(Boolean).join(" ") || null}
          read={readProjectedPage} onLibrary={() => setLibraryOpen(true)}
          onReload={async () => { await openLibraryProject(id, "pages"); }}
          onOpenEditor={async scene => {
            await openLibraryProject(id, "editor", scene ? { identity: view.head.identity, scene } : undefined,
              scene ? undefined : editorOrigin ?? undefined);
          }} />
        {libraryDialog}
      </main>
    );
  }

  if (!project || !boot) {
    return (
      <main className="boot-screen" aria-busy={!bootReady && !bootError}>
        <div className="brand-mark"><BrandMark size={28} title="Motionwright" /></div>
        {bootError ? (
          <section className="boot-error" role="alert" aria-label="Project open error">
            <strong>Couldn’t open the selected project</strong>
            <span>{bootError}</span>
            <Button variant="primary" className="button button-primary" onClick={() => void loadProject()}>Retry selected project</Button>
          </section>
        ) : bootReady ? (
          <section className="boot-loading" role="status"><strong>Choose a project</strong><span>Your saved projects are in the local library.</span></section>
        ) : (
          <section className="boot-loading" role="status" aria-live="polite">
            <strong>Opening Motionwright</strong><span>Loading the local project store…</span>
            <div className="boot-skeleton" aria-hidden="true"><i /><i /><i /></div>
          </section>
        )}
        {desktopBridge && <Button variant="primary" className="button button-primary"
          onClick={() => setLibraryOpen(true)}>Open project library</Button>}
        {libraryDialog}
      </main>
    );
  }

  const openReviewAnchor = (review: CreativeReview) => {
    if (!sameProjectRevision(bootRef.current?.project ?? null, project)) {
      setError("The saved review source changed. Open the current review again.");
      return;
    }
    const claim = reviewAnchorClaim(project, review);
    if (claim) {
      setPlaying(false);
      setReviewNavigation({ owner: reviewOwner(project), reviewId: review.id, destination: "Brief", claimId: claim.id });
      setWorkspace("Brief");
      return;
    }
    const destination = reviewAnchorDestination(project, review);
    if (!destination) {
      setError("The saved review source changed. Open the current review again.");
      return;
    }
    const { scene, node, time } = destination;
    const profile = reviewAnchorProfile(project, review);
    if (profile) setTimebaseProfileId(profile.id);
    setPlaying(false);
    selectScene(scene.id, false);
    setPlayhead(time);
    setReviewTimelineSeek({ scope: timelineSelectionScope(project), request: { time } });
    setTimelineEditorRequest(null);
    const scope = scopedDraftScope(project, scene);
    const workspace = node ? "Canvas" : "Timeline";
    if (node) selectAssistantObject(scope, node.id);
    pendingEditorFocus.current = { scope, workspace, nodeId: node?.id ?? null };
    setReviewNavigation({
      owner: reviewOwner(project), reviewId: review.id, destination: workspace, sceneId: scene.id,
      previousProfileId: selectedProfile?.id ?? null,
    });
    setWorkspace(workspace);
  };

  const seekToReviewAnchor = (review: CreativeReview) => {
    if (!deliveryScope || !sameProjectRevision(bootRef.current?.project ?? null, project)
      || review.anchor.branch_id !== project.active_branch || !review.anchor.start) return;
    setReviewTimelineOpen(true);
    setReviewTimelineSeek({ scope: deliveryScope, request: { at: review.anchor.start } });
  };

  const openTimelineEditor = (position: TimelineReturnPosition, timing?: TimelineClipTimingTarget) => {
    const { selection } = position;
    if (selection.kind === "marker" || !sameProjectRevision(bootRef.current?.project ?? null, project)
      || !resolveTimelineSelection(project, selection)) return;
    const destination = selection.kind === "review" ? "Review" : selection.kind === "object" ? "Canvas"
      : selection.kind === "camera" ? "Production" : selection.kind === "beat" ? "Storyboard" : "Audio";
    setTimelineEditorOrigin({
      scope: timelineSelectionScope(project), revision: project.revision, destination, position,
      sceneId: selectedSceneId, profileId: selectedProfile?.id ?? null, mode: displayMode,
    });
    setPlaying(false);
    if (selection.kind === "review") {
      setReviewTimelineOpen(true);
      setReviewNavigation({ owner: reviewOwner(project), reviewId: selection.id, destination: "Review" });
      setTimelineEditorRequest(null);
      setWorkspace("Review");
      return;
    }
    const scene = selection.kind === "object" ? project.scenes.find(item=>item.nodes.some(node=>node.id===selection.id))
      : selection.kind === "camera" ? project.scenes.find(item=>item.id===project.production_design?.camera_reframes?.find(move=>move.id===selection.id)?.scene_id)
      : selection.kind === "beat" ? project.scenes.find(item=>item.beats.some(beat=>beat.id===selection.id)) : undefined;
    if (scene) selectScene(scene.id,false);
    if (selection.kind==="beat") setBeatTimelineOpen(true);
    setTimelineEditorRequest({
      nonce: ++timelineRequestSequence.current, scope: timelineSelectionScope(project), selection,
      sceneId: scene?.id ?? null,
      beatTiming: selection.kind === "beat" && timing?.kind === "beat" ? timing.target : undefined,
      transcriptTiming: selection.kind === "transcript" && timing?.kind === "transcript" ? timing.target : undefined,
      soundMove: selection.kind === "sfx" && timing?.kind === "sfx" ? timing.target : undefined,
      objectTiming: selection.kind === "object" && timing?.kind === "object" ? timing.target : undefined,
    });
    setWorkspace(destination);
  };

  const returnToTimeline = () => {
    if (!activeTimelineOrigin || activeTimelineOrigin.scope !== timelineSelectionScope(project)) return;
    const { position, sceneId, profileId, mode, scope } = activeTimelineOrigin;
    const playhead = Math.min(position.playhead, projectTimelineDuration(project));
    if (sceneId && project.scenes.some(scene => scene.id === sceneId)) selectScene(sceneId, false);
    if (profileId && project.deliverables.some(profile => profile.id === profileId)) {
      setTimebaseProfileId(profileId);
      setTimecodeMode(mode);
    }
    setPlayhead(playhead, position.exactTime);
    setPlaying(false);
    setTimelineEditorRequest(null);
    setTimelineResume({ scope, position: { ...position, playhead } });
    setWorkspace("Timeline");
  };

  const audioReviewActions: AudioReviewActions = {
    active: audioReviewSession?.request.scope === audioReviewScope(project) ? audioReviewSession.request : undefined,
    focus: focusAudioReview,
    open: (request, launcher) => {
      try {
        if(request.scope!==audioReviewScope(project)) throw new Error("The saved audio revision changed before review.");
        buildAudioReviewClock(project,request);
        audioReviewLauncher.current = launcher ?? null;
        setPlaying(false);setAudioReviewSession({key:crypto.randomUUID(),request});
      } catch(reason) { setError(reason instanceof Error?reason.message:String(reason)); }
    },
    invalidate: source => setAudioReviewSession(current => current?.request.kind===source.kind &&
      current.request.sourceId===source.sourceId?null:current),
  };
  const restoreProductionPosition = (origin: SourceBoardOrigin, absolutePlayhead = origin.playhead) => {
    if (origin.scope !== deliveryScope) return;
    const scene = project.scenes.find(scene => scene.id === origin.sceneId);
    if (scene) selectScene(scene.id, false);
    if (absolutePlayhead !== undefined) {
      setPlayhead(Math.min(absolutePlayhead, editorialDuration),
        absolutePlayhead === origin.playhead ? origin.exactTime ?? null : null);
    } else if (scene) {
      setPlayhead(seconds(scene.start) + Math.min(origin.sceneTime, lastFramingTime(seconds(scene.duration))));
    }
    if (project.deliverables.some(profile => profile.id === origin.profileId)) setTimebaseProfileId(origin.profileId);
    setPlaying(false);
    setTimelineEditorRequest(null);
  };

  const rememberProductionPosition = (anchor: "scene" | "timeline" = "scene"): SourceBoardOrigin => {
    const sceneTime = selectedScene
      ? Math.min(Math.max(0, playhead-seconds(selectedScene.start)), lastFramingTime(seconds(selectedScene.duration))) : 0;
    return { scope: timelineSelectionScope(project), sceneId: selectedScene?.id ?? null,
      sceneTime, profileId: selectedProfile?.id ?? null,
      ...(anchor === "timeline" ? { playhead, exactTime: exactPlayhead } : {}) };
  };
  const currentSourceReplacementAsset = (current: Project, target: SourceReplacementTarget) => {
    if (!current.scenes.some(scene => scene.id === target.sceneId) ||
        !current.production_design?.capsules.some(capsule => capsule.scene_id === target.sceneId
          && capsule.id === target.capsuleId && capsule.source_asset_id === target.assetId && capsule.source_sha256 === target.sha256)) return;
    return current.assets.find(asset => asset.id === target.assetId && asset.content_sha256 === target.sha256);
  };
  const returnToSourceReplacement = activeSourceReplacement?.destination === "Media" ? (imported?: ImportedMedia) => {
    const current = bootRef.current?.project;
    if (!current || timelineSelectionScope(current) !== activeSourceReplacement.position.scope) return;
    const original = currentSourceReplacementAsset(current, activeSourceReplacement.target);
    const problem = original ? undefined
      : "The original capsule or its saved source changed while Media was open. Review the current source before replacing it.";
    const incompatibleImport = original && imported && original.media_type !== imported.mediaType ? imported.name : undefined;
    restoreProductionPosition(activeSourceReplacement.position);
    setSourceReplacementNavigation({ ...activeSourceReplacement, destination: "Production", problem, incompatibleImport });
    setWorkspace("Production");
  } : undefined;
  const returnToMeasured = activeMeasured && activeMeasured.destination !== "Production" ? () => {
    restoreProductionPosition(activeMeasured.position);
    setMeasuredNavigation({ ...activeMeasured, destination: "Production" });
    setWorkspace("Production");
  } : undefined;

  const returnToIdentity = activeIdentity?.destination === "Media" ? () => {
    restoreProductionPosition(activeIdentity.position);
    setIdentityNavigation({ ...activeIdentity, destination: "Production" });
    setWorkspace("Production");
  } : undefined;

  const returnToGeneration = activeGeneration?.destination === "Media" ? () => {
    restoreProductionPosition(activeGeneration.position);
    setGenerationNavigation({ ...activeGeneration, destination: "Production" });
    setWorkspace("Production");
  } : undefined;

  const openCraftEditor = (
    route: CraftRoute, definition: CraftDefinition, selection: CraftLibrarySelection, audioTarget?: CraftAudioTarget,
  ) => {
    if (!deliveryScope) return;
    const destination = route === "audio" ? "Audio" : route === "canvas" ? "Canvas" : "Production";
    if (destination === "Audio" && !audioTarget) return;
    setCraftNavigation({ ...rememberProductionPosition(), destination, returning: false, selection, pattern: definition.title });
    setPlaying(false);
    setTimelineEditorRequest(null);
    if (audioTarget) setCraftAudioRequest({ scope: deliveryScope, target: audioTarget });
    if (destination === "Canvas" && selectedScene) {
      pendingEditorFocus.current = { scope: scopedDraftScope(project, selectedScene), workspace: "Canvas", nodeId: selectedAssistantNodeId };
    }
    if (destination !== "Production") setWorkspace(destination);
  };
  const craftContext: CraftSourceContext | undefined = activeCraft && !activeCraft.returning ? {
    pattern: activeCraft.pattern,
    scene: selectedScene?.name ?? null,
    profile: selectedProfile?.name ?? null,
    onReturn: () => {
      restoreProductionPosition(activeCraft);
      setCraftNavigation({ ...activeCraft, destination: "Production", returning: true });
      setWorkspace("Production");
    },
  } : undefined;

  const openNativeSource = (selection?: MediaAssetSelection) => {
    const capsules = project.production_design?.capsules ?? [];
    const linked = selection ? capsules.find(capsule => capsule.id === selection.capsuleId &&
      project.assets.some(asset => asset.id === selection.assetId && asset.id === capsule.source_asset_id &&
        asset.content_sha256 === capsule.source_sha256)) : undefined;
    const scene = selection ? project.scenes.find(scene => scene.id === linked?.scene_id) : selectedScene;
    if (!scene) return;
    const sources = capsules.filter(capsule => capsule.scene_id === scene.id);
    if (!sources.length) return;
    const capsuleId = linked?.id ?? (sources.length === 1 ? sources[0].id : undefined);
    setNativeSourceNavigation({ position: rememberProductionPosition("timeline"), sceneId: scene.id, capsuleId, mode: displayMode,
      origin: selection ? { workspace: "Media", selection } : { workspace: "Timeline" }, returning: false });
    if (scene.id !== selectedScene?.id) selectScene(scene.id);
    setPlaying(false);
    setTimelineEditorRequest(null);
    setWorkspace("Production");
  };
  const backToNativeSourceOrigin = activeNativeSource ? () => {
    restoreProductionPosition(activeNativeSource.position);
    const profileId = activeNativeSource.position.profileId;
    if (profileId) selectEditorTimebase(profileId, activeNativeSource.mode);
    setNativeSourceNavigation({ ...activeNativeSource, returning: true });
    setWorkspace(activeNativeSource.origin.workspace);
  } : undefined;

  const combinationCapability: BranchCombinationCapability = boot.native_sdk.mode === "tauri"
    ? { status: "available", preview: previewBranchCombination } : unavailableBranchCombination;
  const combinationRoute = (origin: "Review" | "Alternatives"): CombinationNavigation => ({
    resume: activeCombination?.target,
    onResumed: () => setCombinationNavigation(null),
    open: target => {
      if (!sameProjectRevision(bootRef.current?.project ?? null, project)
        || !project.deliverables.some(profile => profile.id === target.profileId)) return;
      const scene = project.scenes.find(item => item.id === target.sceneId);
      if (!scene?.nodes.some(node => node.id === target.nodeId)) return;
      const scope = scopedDraftScope(project, scene);
      const sceneTime = Math.min(target.sceneTime, lastFramingTime(seconds(scene.duration)));
      setCombinationNavigation({
        position: { ...rememberProductionPosition(), sceneId: scene.id, sceneTime },
        target, origin, returning: false,
      });
      selectScene(scene.id, false);
      selectAssistantObject(scope, target.nodeId);
      pendingEditorFocus.current = { scope, workspace: "Canvas", nodeId: target.nodeId };
      setPlayhead(seconds(scene.start) + sceneTime);
      setTimebaseProfileId(target.profileId);
      setPlaying(false);
      setTimelineEditorRequest(null);
      setWorkspace("Canvas");
    },
  });

  const saveFirstCaptionCue = async (change: Change) => {
    const route = activeCaption;
    const current = bootRef.current?.project;
    if (!route?.captureFirstCue || route.firstCue || route.target.kind !== "transcript"
      || change.type !== "upsert_transcript_segment" || route.target.takeId !== change.segment.voice_track_id
      || !current || timelineSelectionScope(current) !== route.position.scope
      || current.audio.transcript.some(segment => segment.voice_track_id === route.target.takeId)) {
      return commit(change);
    }

    await commitReportedRequired(change);
    const cue = deliveryCaptionCue(route.target.profileId, change.segment, "");
    const saved = bootRef.current?.project;
    if (saved && timelineSelectionScope(saved) === route.position.scope
      && saved.audio.transcript.some(segment => sameDeliveryCaptionCue(segment, cue))) {
      setCaptionNavigation(active => active === route ? { ...active, firstCue: cue } : active);
    }
  };

  const inspectExplorerAsset = (assetId: string) => {
    if (!deliveryScope || !sameProjectRevision(bootRef.current?.project ?? null, project)
      || !project.assets.some(asset => asset.id === assetId)) return;
    setExplorerMedia(activeExplorerMedia
      ? { ...activeExplorerMedia, assetId }
      : { scope: deliveryScope, assetId, origin: workspace, sceneId: selectedSceneId,
        playhead, profileId: selectedProfile?.id ?? null });
    if (compactRail) setRailCollapsed(true);
    setPlaying(false);
    setWorkspace("Media");
  };

  const returnToProjectExplorer = (route: NonNullable<typeof explorerMedia>) => {
    if (route.scope !== deliveryScope) return;
    if (route.sceneId && project.scenes.some(scene => scene.id === route.sceneId)) selectScene(route.sceneId, false);
    if (route.profileId && project.deliverables.some(profile => profile.id === route.profileId)) setTimebaseProfileId(route.profileId);
    setPlayhead(Math.min(route.playhead, projectTimelineDuration(project)));
    setPlaying(false);
    explorerMediaReturn.current = route;
    setExplorerMedia(null);
    setRailCollapsed(false);
    setWorkspace(route.origin);
  };

  const renderWorkspace = () => {
    switch (workspace) {
      case "Media":
        return <MediaWorkspace key={timelineSelectionScope(project)} project={project} assets={describedAssets}
          desktopMode={boot.native_sdk.mode === "tauri"} busy={busy}
          explorerSelection={activeExplorerMedia ?? claimAssetVisit ?? undefined}
          onReturnToExplorer={activeExplorerMedia ? () => returnToProjectExplorer(activeExplorerMedia) : undefined}
          onReturnToCapture={activeCapture ? () => {
            restoreProductionPosition(activeCapture);
            setCaptureNavigation({ ...activeCapture, destination: "Production" });
            setWorkspace("Production");
          } : undefined}
          openImporter={Boolean(returnToSourceReplacement)}
          returnToOrigin={claimAssetVisit && activeReviewNavigation?.destination === "Brief" ? {
            label: "Back to claim", action: () => {
              setPlaying(false);
              setPlayhead(Math.min(claimAssetVisit.playhead, projectTimelineDuration(project)));
              setReviewNavigation({ ...activeReviewNavigation, assetVisit: { ...claimAssetVisit, returning: true } });
              setWorkspace("Brief");
            },
          } : returnToSourceReplacement ? { label: "Back to source replacement", action: returnToSourceReplacement }
            : returnToIdentity ? { label: "Back to Identity and consent", action: returnToIdentity }
            : returnToGeneration ? { label: "Back to Generation journal", action: returnToGeneration }
            : returnToMeasured ? { label: "Back to Measured data", action: returnToMeasured } : undefined}
          originalAssetId={returnToIdentity ? null : activeGeneration?.view.assetId}
          onOpenNativeSource={openNativeSource}
          onAttachToAgent={desktopBridge ? (asset, launcher) => {
            if (!asset.content_sha256 || !sameProjectRevision(bootRef.current?.project ?? null, project)) return;
            assistantMediaLauncher.current = launcher;
            setAssistantMediaPickup({ scope: timelineSelectionScope(project),
              reference: { id: asset.id, sha256: asset.content_sha256, label: asset.name } });
            openAssistantPanel();
          } : undefined}
          onBrowseComponents={!claimAssetVisit && !activeExplorerMedia && !activeCapture && !returnToSourceReplacement && !returnToIdentity && !returnToGeneration && !returnToMeasured ? view => {
            if (!sameProjectRevision(bootRef.current?.project ?? null, project)) return;
            setMediaComponents({ position: rememberProductionPosition("timeline"), view, returning: false });
            setPlaying(false);
            setTimelineEditorRequest(null);
            setWorkspace("Production");
          } : undefined}
          restoredBrowse={activeMediaComponents?.returning ? activeMediaComponents.view : undefined}
          onBrowseRestored={() => setMediaComponents(null)}
          restoredSource={activeNativeSource?.returning && activeNativeSource.origin.workspace === "Media"
            ? activeNativeSource.origin.selection : undefined}
          onRestoredSource={() => setNativeSourceNavigation(null)}
          restoredDependency={activeMediaDependency?.returning ? activeMediaDependency.view : undefined}
          onRestoredDependency={() => setMediaDependency(null)}
          onInspectDependency={view => {
            if (!sameProjectRevision(bootRef.current?.project ?? null, project)) return;
            setDependencyReturn(null);
            setMediaDependency({ scope: timelineSelectionScope(project),
              sceneId: selectedScene?.id ?? null, playhead, profileId: selectedProfile?.id ?? null, view, returning: false });
            setPlaying(false);
            setTimelineEditorRequest(null);
            setWorkspace("Dependencies");
          }}
          renderImport={close => <ProjectAssetImportForm ingestAsset={ingestAsset} onImported={close} />} />;
      case "Brief":
        return <RichBriefView project={project} commit={commitReportedRequired} commitClaim={commitCamera}
          onAddScene={() => openSceneForm("Brief")}
          claimReview={activeReviewNavigation?.destination === "Brief" && activeReviewNote && returnToReview
            ? {
              claimId: activeReviewNavigation.claimId, note: activeReviewNote, onReturn: returnToReview,
              restoreAssetId: activeReviewNavigation.assetVisit?.returning ? activeReviewNavigation.assetVisit.assetId : undefined,
              onOpenSavedAsset: assetId => {
                const claim = project.brief.claims.find(item => item.id === activeReviewNavigation.claimId);
                if (!sameProjectRevision(bootRef.current?.project ?? null, project) || claim?.source?.kind !== "asset"
                  || claim.source.asset_id !== assetId || !project.assets.some(asset => asset.id === assetId)) return;
                setReviewNavigation({ ...activeReviewNavigation, assetVisit: { assetId, playhead, returning: false } });
                setPlaying(false);
                setWorkspace("Media");
              },
            } : undefined} />;
      case "Narrative":
        return <RichNarrativeView project={project} scene={selectedScene} commit={commitCamera}
          onAddScene={() => openSceneForm("Narrative")} onOpenStoryboard={() => openWorkspaceWithHeading("Storyboard")}
          canvasConcept={activeCanvasConcept ? {
            appearanceId: activeCanvasConcept.appearanceId,
            onReturn: () => {
              const { position, nodeId, mode } = activeCanvasConcept;
              restoreProductionPosition(position);
              setTimecodeMode(mode);
              const scene = project.scenes.find(scene => scene.id === position.sceneId) ?? selectedScene;
              if (scene) {
                const scope = scopedDraftScope(project, scene);
                const selected = scene.id === position.sceneId && scene.nodes.some(node => node.id === nodeId) ? nodeId : null;
                if (selected) selectAssistantObject(scope, selected);
                pendingEditorFocus.current = { scope, workspace: "Canvas", nodeId: selected };
              }
              setCanvasConceptVisit(null);
              setWorkspace("Canvas");
            },
          } : undefined} />;
      case "Audio":
        return (
          <AudioWorkspace
            project={project}
            commit={commit}
            commitRequired={commitRequired}
            commitRecipe={commitCamera}
            desktopMode={boot.native_sdk.mode === "tauri"}
            importVoice={ingestVoice}
            audioReview={audioReviewActions}
            craftContext={craftContext}
            craftTarget={craftAudioRequest?.scope===timelineSelectionScope(project)?craftAudioRequest.target:undefined}
            onCraftTargetHandled={consumeCraftAudioRequest}
            timelineRequest={timelineEditorRequest} onTimelineRequestHandled={consumeTimelineEditorRequest}
            captionTranscript={activeCaption?.target.kind === "transcript" ? activeCaption.target : undefined}
            reviewTakeId={activeHybridVoice?.takeId}
            onOpenOutputTargets={profileId => {
              if (!sameProjectRevision(bootRef.current?.project ?? null, project)
                || !project.deliverables.some(profile => profile.id === profileId)) return;
              setPlaying(false);
              setTimelineEditorRequest(null);
              setAudioTargetsNavigation({ position: rememberProductionPosition(), profileId, playhead, returning: false });
              setWorkspace("Deliver");
            }}
            outputTargetsResume={activeAudioTargetsNavigation?.returning ? {
              profileId: activeAudioTargetsNavigation.profileId,
              onResumed: () => setAudioTargetsNavigation(null),
            } : undefined}
            narrationBaseline={narrationBaseline}
            onNarrationBaseline={baseline => {
              if (sameProjectRevision(bootRef.current?.project ?? null, project)) setNarrationBaseline(baseline);
            }}
            commitTranscriptCreation={activeCaption?.captureFirstCue ? saveFirstCaptionCue : undefined}
            playhead={playhead}
            onSeek={seekOnCanvas}
            timingRate={timebaseRate}
            timingMode={timecodeMode}
          />
        );
      case "Storyboard":
        return beatTimelineOpen && selectedScene ? <SceneBeatTimelineEditor
          key={JSON.stringify([project.id,project.generation,project.active_branch,selectedScene.id])}
          project={project} scene={selectedScene} commit={commitCamera} busy={busy}
          onClose={()=>setBeatTimelineOpen(false)} playhead={playhead} rate={timebaseRate} onSeek={seekTo}
          request={timelineEditorRequest} onRequestHandled={consumeTimelineEditorRequest}/>
          : <StoryboardView project={project} selectedSceneId={selectedSceneId} onSelect={selectScene}
            rate={timebaseRate} mode={displayMode} onEditTiming={() => setBeatTimelineOpen(true)}
            onAddScene={() => openSceneForm("Storyboard")}
            onEditObjective={() => openWorkspaceWithHeading("Narrative")}
            onOpenCanvas={() => {
              if (!selectedScene) return;
              pendingEditorFocus.current = { scope: scopedDraftScope(project, selectedScene), workspace: "Canvas", nodeId: null };
              setPlaying(false);
              setWorkspace("Canvas");
            }} />;
      case "Production":
        return <ProductionDesignWorkspace key={deliveryScope} initialTool={activeProductionVisit?.tool} rememberTool={rememberProductionTool}
          projectToolEntry={projectToolEntry?.scope === deliveryScope ? projectToolEntry : undefined}
          onProjectToolOpened={entry => setProjectToolEntry(current => current === entry ? null : current)}
          timelineRequest={timelineEditorRequest} onTimelineRequestHandled={consumeTimelineEditorRequest} project={project} scene={selectedScene} commit={commit} commitCamera={commitCamera}
          commitScoped={commitScoped} refreshScopedProject={refreshSavedBranch} sourceServices={{
            saveSource: ingestNativeSource,
            refreshProject: refreshGraphProject,
            exportSource: request => {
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
                request.expected_source_asset_id, request.expected_source_sha256, request.path,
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
          openRender: openProductionRender,
        }} busy={busy} playhead={playhead} onSeek={seekTo} onSelectScene={selectScene} onOpenCanvas={() => setWorkspace("Canvas")}
          displayProfile={selectedProfile} evidence={nativeRenderReceipt}
          onOpenCraft={openCraftEditor} craftContext={craftContext}
          restoredCraft={activeCraft?.returning ? activeCraft.selection : undefined}
          onCraftRestored={() => setCraftNavigation(null)} onAbandonCraft={() => setCraftNavigation(null)}
          captureDraft={captureDraft?.scope === deliveryScope ? captureDraft.draft : undefined} onCaptureDraftChange={updateCaptureDraft}
          returningFromCaptureMedia={Boolean(activeCapture)} restoredBoardOrigin={activeCapture?.boardOrigin ?? activeProductionVisit?.boardOrigin}
          onCaptureResumed={() => setCaptureNavigation(null)} onRestoreBoardOrigin={restoreProductionPosition}
          desktopMode={boot.native_sdk.mode === "tauri"}
          onOpenCaptureMedia={boardOrigin => {
            if (!deliveryScope) return;
            setCaptureNavigation({ ...rememberProductionPosition("timeline"), destination: "Media", boardOrigin });
            setPlaying(false);
            setTimelineEditorRequest(null);
            setWorkspace("Media");
          }}
          nativeSourceEntry={activeNativeSource && !activeNativeSource.returning && backToNativeSourceOrigin
            ? { capsuleId: activeNativeSource.capsuleId, origin: activeNativeSource.origin.workspace, onReturn: backToNativeSourceOrigin }
            : undefined}
          sourceReplacementResume={activeSourceReplacement?.destination === "Production"
            ? { capsuleId: activeSourceReplacement.target.capsuleId, problem: activeSourceReplacement.problem,
                incompatibleImport: activeSourceReplacement.incompatibleImport, onRevealed: () => setSourceReplacementNavigation(null) }
            : undefined}
          onOpenSourceReplacementMedia={boot.native_sdk.mode === "tauri" ? target => {
            const current = bootRef.current?.project;
            if (!current || !sameProjectRevision(current, project) || selectedScene?.id !== target.sceneId
                || !currentSourceReplacementAsset(current, target)) return;
            setSourceReplacementNavigation({ position: rememberProductionPosition("timeline"), target, destination: "Media" });
            setPlaying(false);
            setTimelineEditorRequest(null);
            setWorkspace("Media");
          } : undefined}
          onLeaveNativeSource={() => setNativeSourceNavigation(null)}
          initialNativeInspection={inspectionReturnScope !== null && inspectionReturnScope === deliveryScope}
          resumeEvaluationLauncher={activeEvaluationNavigation?.launcher}
          onEvaluationResumed={() => setEvaluationNavigation(null)}
          onOpenEvaluationCanvas={(target: EvaluationCanvasTarget) => {
            if (!selectedScene || !deliveryScope) return;
            const start = seconds(selectedScene.start), duration = seconds(selectedScene.duration);
            const elapsed = Math.max(0, playhead - start);
            const sceneTime = elapsed < duration ? elapsed : lastFramingTime(duration);
            const nodeId = target.nodeId ?? selectedAssistantNodeId;
            if (nodeId && !selectedScene.nodes.some(node => node.id === nodeId)) return;
            const scope = scopedDraftScope(project, selectedScene);
            setEvaluationNavigation({ scope: deliveryScope, sceneId: selectedScene.id, sceneTime,
              launcher: target.launcher, destination: "Canvas" });
            selectAssistantObject(scope, nodeId);
            pendingEditorFocus.current = { scope, workspace: "Canvas", nodeId };
            setPlayhead(start + (target.sceneTime === undefined ? sceneTime : Math.max(0, Math.min(target.sceneTime, lastFramingTime(duration)))));
            setPlaying(false);
            setTimelineEditorRequest(null);
            setWorkspace("Canvas");
          }}
          onReturnToMedia={activeMediaComponents && !activeMediaComponents.returning ? () => {
            restoreProductionPosition(activeMediaComponents.position);
            setMediaComponents({ ...activeMediaComponents, returning: true });
            setWorkspace("Media");
          } : undefined}
          resumeComponent={activeComponent?.view}
          onComponentResumed={() => setComponentNavigation(null)}
          onOpenComponentCanvas={(view, pattern) => {
            if (!selectedScene?.nodes.some(node => node.id === view.nodeId)) return;
            const scope = scopedDraftScope(project, selectedScene);
            setComponentNavigation({ position: rememberProductionPosition(), view: {...view, pattern}, destination: "Canvas" });
            selectAssistantObject(scope, view.nodeId);
            pendingEditorFocus.current = { scope, workspace: "Canvas", nodeId: view.nodeId };
            setPlaying(false);
            setTimelineEditorRequest(null);
            setWorkspace("Canvas");
          }}
          resumeStage={activeStage?.view}
          onStageResumed={() => setStageNavigation(null)}
          onOpenStageCanvas={(view, pattern) => {
            if (!selectedScene?.nodes.some(node => node.id === view.nodeId)) return;
            const scope = scopedDraftScope(project, selectedScene);
            setStageNavigation({ position: rememberProductionPosition(), view: {...view, pattern}, destination: "Canvas" });
            selectAssistantObject(scope, view.nodeId);
            pendingEditorFocus.current = { scope, workspace: "Canvas", nodeId: view.nodeId };
            setPlaying(false);
            setTimelineEditorRequest(null);
            setWorkspace("Canvas");
          }}
          resumeIdentity={activeIdentity?.view}
          onIdentityResumed={() => setIdentityNavigation(null)}
          onOpenIdentityMedia={view => {
            setIdentityNavigation({ position: rememberProductionPosition("timeline"), view, destination: "Media" });
            setPlaying(false);
            setTimelineEditorRequest(null);
            setWorkspace("Media");
          }}
          resumeGeneration={activeGeneration?.view}
          onGenerationResumed={() => setGenerationNavigation(null)}
          onOpenGenerationMedia={view => {
            setGenerationNavigation({ position: rememberProductionPosition("timeline"), view, destination: "Media" });
            setPlaying(false);
            setTimelineEditorRequest(null);
            setWorkspace("Media");
          }}
          resumeMeasured={activeMeasured?.view}
          onMeasuredResumed={() => setMeasuredNavigation(null)}
          onOpenMeasuredMedia={view => {
            setMeasuredNavigation({ position: rememberProductionPosition("timeline"), view, destination: "Media" });
            setPlaying(false);
            setTimelineEditorRequest(null);
            setWorkspace("Media");
          }}
          onOpenMeasuredCanvas={(target, view) => {
            const destination = project.scenes.find(scene => scene.id === target.sceneId);
            if (!destination?.nodes.some(node => node.id === target.nodeId)) return;
            const scope = scopedDraftScope(project, destination);
            setMeasuredNavigation({ position: rememberProductionPosition(), view, destination: "Canvas" });
            selectScene(destination.id, false);
            selectAssistantObject(scope, target.nodeId);
            pendingEditorFocus.current = { scope, workspace: "Canvas", nodeId: target.nodeId };
            setPlayhead(seconds(destination.start) + target.sceneTime);
            setPlaying(false);
            setTimelineEditorRequest(null);
            setWorkspace("Canvas");
          }}
          resumeProcedural={activeProcedural?.view}
          onProceduralResumed={() => setProceduralNavigation(null)}
          onOpenProceduralCanvas={(view, pattern) => {
            if (!selectedScene || !view.nodeId || !selectedScene.nodes.some(node => node.id === view.nodeId)) return;
            const scope = scopedDraftScope(project, selectedScene);
            setProceduralNavigation({ position: rememberProductionPosition(), view: { ...view, pattern }, destination: "Canvas" });
            selectAssistantObject(scope, view.nodeId);
            pendingEditorFocus.current = { scope, workspace: "Canvas", nodeId: view.nodeId };
            setPlaying(false);
            setTimelineEditorRequest(null);
            setWorkspace("Canvas");
          }}
          resumeDistillationInstanceId={activeDistillationResume?.instanceId}
          onDistillationResumed={() => setDistillationResume(null)}
          onOpenDistillationInstance={instanceId => {
            const instance = project.production_design?.distillation_instances?.find(item => item.id === instanceId);
            const destination = project.scenes.find(item => item.id === instance?.scene_id);
            const nodeId = instance?.node_ids.find(id => destination?.nodes.some(node => node.id === id));
            if (!instance || !destination || !nodeId || !deliveryScope) return;
            const elapsed = selectedScene ? Math.max(0, playhead - seconds(selectedScene.start)) : 0;
            setDistillationOrigin({ scope: deliveryScope, instanceId, sceneId: selectedScene?.id ?? null,
              sceneTime: elapsed, profileId: selectedProfile?.id ?? null });
            const destinationScope = scopedDraftScope(project, destination);
            selectScene(destination.id, destination.id !== selectedScene?.id);
            selectAssistantObject(destinationScope, nodeId);
            pendingEditorFocus.current = { scope: destinationScope, workspace: "Canvas", nodeId };
            setPlaying(false);
            setTimelineEditorRequest(null);
            setWorkspace("Canvas");
          }}
          onOpenRender={() => selectedProfile ? openProductionRender(selectedProfile.id) : setWorkspace("Deliver")}
          onOpenInspectionRender={() => {
            if (!selectedProfile) { setWorkspace("Deliver"); return; }
            if (selectedScene && deliveryScope) {
              const elapsed = Math.max(0, playhead - seconds(selectedScene.start));
              const duration = seconds(selectedScene.duration);
              const sceneTime = elapsed < duration ? elapsed : lastFramingTime(duration);
              setInspectionOrigin({ scope: deliveryScope, profileId: selectedProfile.id, sceneId: selectedScene.id, sceneTime });
            }
            openProductionRender(selectedProfile.id);
          }} />;
      case "Canvas":
        return <CanvasWorkspace project={project} scene={selectedScene} commit={commit} assistantReferences={assistantOpen}
          commitRequired={commitCamera} commitScoped={commitScoped} refreshScopedProject={refreshSavedBranch}
          playhead={playhead} exactPlayhead={playing ? null : exactPlayhead} onSeek={seekOnCanvas} onPause={() => setPlaying(false)} profile={selectedProfile} timecodeMode={displayMode} busy={busy}
          onAddScene={() => openSceneForm("Canvas")}
          initialSelectedNodeId={selectedAssistantNodeId} onObjectSelectionChange={selectAssistantObject}
          onOpenConceptLink={nodeId => {
            if (!selectedScene || !sameProjectRevision(bootRef.current?.project ?? null, project)) return;
            const appearance = project.narrative.concept_continuity?.appearances.find(entry =>
              entry.scene_id === selectedScene.id && entry.node_id === nodeId);
            if (!appearance) return;
            setCanvasConceptVisit({ position: rememberProductionPosition("timeline"), appearanceId: appearance.id, nodeId, mode: displayMode });
            setPlaying(false);
            setTimelineEditorRequest(null);
            setWorkspace("Narrative");
          }}
          onReturnToReview={returnToReview} reviewFraming={reviewFraming} craftContext={craftContext}
          onReturnToCombination={activeCombination ? () => {
            restoreProductionPosition(activeCombination.position);
            setCombinationNavigation({ ...activeCombination, returning: true });
            setWorkspace(activeCombination.origin);
          } : undefined}
          onReturnToEvaluation={activeEvaluationNavigation ? () => {
            const previous = project.scenes.find(scene => scene.id === activeEvaluationNavigation.sceneId);
            if (!previous) return;
            selectScene(previous.id, false);
            const duration = seconds(previous.duration);
            const time = activeEvaluationNavigation.sceneTime;
            setPlayhead(seconds(previous.start) + (time < duration ? time : lastFramingTime(duration)));
            setPlaying(false);
            setEvaluationNavigation({ ...activeEvaluationNavigation, destination: "Production" });
            setWorkspace("Production");
          } : undefined}
          onReturnToComponent={activeComponent ? () => {
            restoreProductionPosition(activeComponent.position);
            setComponentNavigation({ ...activeComponent, destination: "Production" });
            setWorkspace("Production");
          } : undefined}
          onReturnToStage={activeStage ? () => {
            restoreProductionPosition(activeStage.position);
            setStageNavigation({ ...activeStage, destination: "Production" });
            setWorkspace("Production");
          } : undefined}
          onReturnToMeasured={returnToMeasured}
          onReturnToProcedural={activeProcedural ? () => {
            restoreProductionPosition(activeProcedural.position);
            setProceduralNavigation({ ...activeProcedural, destination: "Production" });
            setWorkspace("Production");
          } : undefined}
          onReturnToDistillation={activeDistillationOrigin ? () => {
            const origin = activeDistillationOrigin;
            const originScene = project.scenes.find(item => item.id === origin.sceneId);
            if (originScene) {
              selectScene(originScene.id, false);
              const duration = seconds(originScene.duration);
              setPlayhead(seconds(originScene.start) + (origin.sceneTime < duration ? origin.sceneTime : lastFramingTime(duration)));
            }
            if (project.deliverables.some(profile => profile.id === origin.profileId)) setTimebaseProfileId(origin.profileId);
            setPlaying(false);
            setDistillationResume({ scope: origin.scope, instanceId: origin.instanceId });
            setWorkspace("Production");
          } : undefined}
          onReturnToComparison={activeFramingReturn && selectedScene ? () => {
            setPlaying(false);
            setPlayhead(seconds(selectedScene.start)
              + Math.min(activeFramingReturn.sceneTime, lastFramingTime(seconds(selectedScene.duration))));
            setWorkspace("Deliver");
          } : undefined}
          filmOpacityRepair={activeDeliveryCanvasReturn?.opacityKey}
          onFilmOpacityRepairOpened={request => setDeliveryCanvasReturn(current =>
            current?.opacityKey === request ? { ...current, opacityKey: undefined } : current)}
          onReturnToRender={activeDeliveryCanvasReturn ? () => {
            setPlaying(false);
            setWorkspace("Deliver");
          } : undefined}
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
          onInspectRender={source => {
            if (!sameProjectRevision(bootRef.current?.project ?? null, project)) return;
            if (source && selectedProfile) {
              selectScene(source.id, false);
              openProductionRender(selectedProfile.id);
            } else setWorkspace("Deliver");
          }}
          onAddScene={() => openSceneForm("Timeline")}
          onOpenSceneCanvas={source => {
            if (!sameProjectRevision(bootRef.current?.project ?? null, project)) return;
            setPlaying(false);
            setTimelineEditorRequest(null);
            selectScene(source.id, false);
            pendingEditorFocus.current = { scope: scopedDraftScope(project, source), workspace: "Canvas", nodeId: null };
            setWorkspace("Canvas");
          }}
          onSeek={seekTo} onMediaSeek={seekFromMedia} playheadMediaClock={playheadMediaClock}
          onPauseEditorial={() => setPlaying(false)}
          editorialPlaying={playing} desktopMode={boot.native_sdk.mode === "tauri"}
          editorialPlayback={{ togglePlayback: () => setPlaying(current => !current), stepFrame,
            scenes: programSceneStep, loop: { on: loopRange !== null, toggle: toggleLoop }, onMarkFrame: markFrame }}
          programSeek={{ end: editorialEnd, seek: seekOnCanvas, preview: previewTimelinePlayhead }}
          windowEditors={nativeWindowEditors} onWindowEditors={setNativeWindowEditors}
          onInspectWindow={() => setWorkspace("Jobs")}
          onReturnToReview={returnToReview} reviewFraming={reviewFraming}
          onReturnToFilmTiming={activeFilmTiming && !activeFilmTiming.returning ? () => {
            restoreProductionPosition(activeFilmTiming.position);
            if (activeFilmTiming.revision === project.revision || !activeFilmTiming.position.sceneId) {
              setPlayhead(Math.min(activeFilmTiming.playhead, projectTimelineDuration(project)));
            }
            setFilmTimingNavigation({ ...activeFilmTiming, returning: true });
            setWorkspace("Deliver");
          } : undefined}
          onReturnToJobs={activeJobsNavigation?.destination === "Timeline" ? returnToJobs : undefined}
          onReturnToDependencies={activeDependencyReturn ? () => {
            setPlaying(false);
            setWorkspace("Dependencies");
          } : undefined}
          onOpenNativeSources={project.production_design?.capsules.some(capsule => capsule.scene_id === selectedScene?.id)
            ? () => openNativeSource() : undefined}
          restoringNativeSources={Boolean(activeNativeSource?.returning)}
          onNativeSourcesRestored={() => setNativeSourceNavigation(null)}
          requestedFrameToken={requestedFrameToken} onFrameRequestUsed={consumeFrameRequest}
          annotationMarks={programAnnotationMarks} onAnnotationMarks={setProgramAnnotationMarks} onSceneEdit={commitSceneEdit}
          onAttachFrameAnnotation={(annotation, action) => {
            const receiver = frameAnnotationReceiver.current;
            if (!receiver || !sameProjectRevision(bootRef.current?.project ?? null, project)) return "The project changed. Annotate the current frame again.";
            const error = receiver(annotation, action);
            if (!error && !action) setAssistantOpen(true);
            return error;
          }}
          onOpenChangeFiles={selectedScene?.nodes.length ? openChangeFiles : undefined} />;
      case "Jobs":
        return (
          <ProductionJobsWorkspace
            project={project}
            desktopMode={boot.native_sdk.mode === "tauri"}
            returnView={activeJobsNavigation?.view}
            onReturnViewFocused={() => setJobsNavigation(null)}
            sourceProfileId={activeDeliveryOrigin?.destination === "Jobs" ? activeDeliveryOrigin.profileId : undefined}
            originalMotionRequestId={activeDeliveryOrigin?.destination === "Jobs" ? activeDeliveryOrigin.motionRequestId : undefined}
            onReturnToDelivery={activeDeliveryOrigin?.destination === "Jobs" ? () => {
              if (sameProjectRevision(bootRef.current?.project ?? null, project)) {
                restoreProductionPosition(activeDeliveryOrigin.position);
                setPlayhead(activeDeliveryOrigin.playhead);
                setWorkspace("Deliver");
              }
            } : undefined}
            onOpenProfile={(profileId, origin) => {
              const current = bootRef.current?.project;
              if (!current || !sameProjectRevision(current, project)
                || !current.deliverables.some(profile => profile.id === profileId)) return;
              setDeliveryOrigin(null);
              setJobsNavigation({
                scope: timelineSelectionScope(current), revision: current.revision,
                destination: "Deliver", profileId, view: origin,
                hybrid: activeDeliveryOrigin?.destination === "Jobs" ? activeDeliveryOrigin : undefined,
              });
              rememberDeliveryProfile(profileId);
              setPlaying(false);
              setWorkspace("Deliver");
            }}
            onOpenPreview={(evidence, sceneId, token, origin) => {
              const current = bootRef.current?.project;
              if (!current || timelineSelectionScope(current) !== timelineSelectionScope(project)
                  || current.revision !== project.revision) {
                throw new Error("The saved preview belongs to an earlier project view.");
              }
              const sourceScene = current.scenes.find(scene => scene.id === sceneId);
              if (!sourceScene) throw new Error("The original preview scene is no longer saved.");
              pendingEditorFocus.current = { scope: scopedDraftScope(current, sourceScene), workspace: "Timeline", nodeId: null };
              setDeliveryOrigin(null);
              setJobsNavigation({
                scope: timelineSelectionScope(current), revision: current.revision,
                destination: "Timeline", sceneId, view: origin,
                hybrid: activeDeliveryOrigin?.destination === "Jobs" ? activeDeliveryOrigin : undefined,
              });
              setNativeRenderReceipt(evidence);
              setPlaying(false);
              setTimebaseProfileId(evidence.deliverable_id);
              setTimecodeMode("ndf");
              selectScene(sceneId);
              setRequestedFrameToken(token);
              setWorkspace("Timeline");
            }}
          />
        );
      case "Board":
        return <BoardWorkspace project={project} store={planningBoardStore} onOpenInEditor={openBoardSceneInEditor}
          onAskAgent={askAgentFromBoard} agentOpen={assistantOpen} onOpenAgent={openAssistantPanel}
          onImportMedia={desktopBridge ? () => chooseWorkspace("Media") : undefined}
          onImportFile={desktopBridge ? importBoardFile : undefined}
          onCreateScene={createSceneFromBoard} onRenameScene={renameSceneFromBoard} />;
      case "Integrations":
        return <IntegrationsWorkspace project={project} nativeSdk={boot.native_sdk} commit={commitCamera}
          sectionRequest={integrationsSection ?? undefined}
          onSectionShown={() => setIntegrationsSection(null)}
          deliveryReturn={activeRuntimeSetupOrigin ? {
            label: activeRuntimeSetupOrigin.section === "hybrid" ? "Back to hybrid master" : "Back to Render",
            onReturn: () => {
              if (sameProjectRevision(bootRef.current?.project ?? null, project)) {
                setPlaying(false);
                setWorkspace("Deliver");
              }
            },
          } : undefined} />;
      case "Alternatives":
        return <RichAlternativesView project={project} scene={selectedScene} commit={commit} savedAlternatives={{
          project, commit: commitCamera, playhead, onSeek: seekTo, combinationCapability,
          combinationNavigation: combinationRoute("Alternatives"),
        }}/>;
      case "Changes":
        return <ChangesWorkspace key={[project.id, project.generation, project.active_branch].join(":")}
          project={project} commit={commit} commitBranch={commitCamera} busy={busy} />;
      case "Dependencies":
        return <DependenciesWorkspace
          key={JSON.stringify([deliveryScope, project.revision])}
          project={project} desktopMode={boot.native_sdk.mode === "tauri"}
          focusedAssetId={activeMediaDependency?.view.assetId}
          focusedAssetQualifier={activeMediaDependency
            ? describedAssets.find(({ asset }) => asset.id === activeMediaDependency.view.assetId)?.qualifier : undefined}
          onReturnToMedia={activeMediaDependency ? () => {
            if (!sameProjectRevision(bootRef.current?.project ?? null, project)) return;
            const { sceneId, playhead, profileId } = activeMediaDependency;
            if (sceneId === null || project.scenes.some(scene => scene.id === sceneId)) setSelectedSceneId(sceneId);
            setPlayhead(Math.min(playhead, editorialDuration));
            if (profileId === null || project.deliverables.some(profile => profile.id === profileId)) setTimebaseProfileId(profileId);
            setPlaying(false);
            setMediaDependency({ ...activeMediaDependency, returning: true });
            setWorkspace("Media");
          } : undefined}
          returnView={activeDependencyReturn?.view}
          onReturnViewFocused={() => setDependencyReturn(null)}
          onOpenScene={(id, origin) => {
            const sourceScene = project.scenes.find(scene => scene.id === id);
            if (!sourceScene || !sameProjectRevision(bootRef.current?.project ?? null, project)) return;
            setDependencyReturn({ scope: timelineSelectionScope(project), revision: project.revision, sceneId: id, view: origin });
            pendingEditorFocus.current = { scope: scopedDraftScope(project, sourceScene), workspace: "Timeline", nodeId: null };
            setPlaying(false);
            selectScene(id);
            setWorkspace("Timeline");
          }} />;
      case "Review":
        return <ReviewWorkspace project={project} scene={selectedScene} commit={commitCamera} playhead={playhead} onSeek={seekTo}
          combinationCapability={combinationCapability}
          key={externalReviewResource ?? "selected-resource"} externalResource={externalReviewResource}
          focusReview={activeReviewNavigation?.destination === "Review" ? activeReviewNavigation : undefined}
          onOpenAnchor={openReviewAnchor} onSeekAnchor={seekToReviewAnchor}
          deliveryReturnScope={activeReviewHandoff?.stage === "return" ? activeReviewHandoff.anchorScope : undefined}
          onOpenDelivery={anchorScope => {
            setPlaying(false);
            setReviewHandoff({ owner: reviewOwner(project), anchorScope, stage: "open" });
            setWorkspace("Deliver");
          }} combinationNavigation={combinationRoute("Review")} />;
      case "Deliver":
        return (
          <DeliverView
            project={project}
            scene={selectedScene}
            playhead={playhead}
            onAddScene={() => openSceneForm("Deliver")}
            onOpenCanvas={target => {
              if (!sameProjectRevision(bootRef.current?.project ?? null, project)
                || !project.deliverables.some(profile => profile.id === target.profileId)) return;
              const destination = target.kind === "repair" ? project.scenes.find(scene => scene.id === target.sceneId
                && scene.nodes.some(node => node.id === target.nodeId)) : selectedScene;
              if (destination?.id !== target.sceneId) return;
              if (target.kind === "setup" && (project.scenes.length !== 1 || destination.renderer !== "motion-canvas" || destination.nodes.length)) return;
              const scope = scopedDraftScope(project, destination);
              const projectScope = timelineSelectionScope(project);
              const nodeId = target.kind === "repair" ? target.nodeId : null;
              const at = target.kind === "repair" ? target.opacityKeyAt : undefined;
              const repairKey = findPartialOpacityKey(destination.nodes.find(node => node.id === nodeId), at);
              const opacityKey = nodeId && repairKey
                ? { sceneId: destination.id, nodeId, at: repairKey.at, revision: project.revision } : undefined;
              if (target.kind !== "comparison") {
                setFramingReturn(null);
                setDeliveryCanvasReturn({ scope: projectScope, profileId: target.profileId, focusFilmCheck: target.kind === "repair", opacityKey });
                selectScene(target.sceneId, false);
                if (target.kind === "repair") selectAssistantObject(scope, target.nodeId);
              } else {
                if (destination.renderer !== "motion-canvas" || target.profileId === target.comparisonProfileId
                  || !project.deliverables.some(profile => profile.id === target.comparisonProfileId)) return;
                setDeliveryCanvasReturn(null);
                setFramingReturn({ ...target, scope: projectScope });
              }
              if (target.profileId !== selectedProfile?.id) {
                setTimebaseProfileId(target.profileId);
                setTimecodeMode("ndf");
              }
              pendingEditorFocus.current = opacityKey ? null : { scope, workspace: "Canvas", nodeId };
              setPlaying(false);
              setTimelineEditorRequest(null);
              const duration = seconds(destination.duration);
              const repairTime = opacityKey ? seconds(opacityKey.at) : null;
              const previewTime = repairTime === null ? target.sceneTime
                : repairTime < duration ? repairTime : lastFramingTime(duration);
              setPlayhead(seconds(destination.start) + previewTime);
              setWorkspace("Canvas");
            }}
            framingResume={activeFramingReturn ? {
              selection: activeFramingReturn,
              onResumed: () => setFramingReturn(null),
            } : undefined}
            onConfigureRuntime={(profileId, section) => {
              if (!sameProjectRevision(bootRef.current?.project ?? null, project)
                || !project.deliverables.some(profile => profile.id === profileId)) return;
              setPlaying(false);
              setRuntimeSetupOrigin({ workspace: "Deliver", scope: timelineSelectionScope(project),
                revision: project.revision, profileId, section });
              setWorkspace("Integrations");
            }}
            onInspectDeliveryJobs={(profileId, motionRequestId, returnProfileId = profileId) => {
              if (!sameProjectRevision(bootRef.current?.project ?? null, project)
                || !project.deliverables.some(profile => profile.id === profileId)
                || !project.deliverables.some(profile => profile.id === returnProfileId)) return;
              setJobsNavigation(null);
              setPlaying(false);
              setDeliveryOrigin({ destination: "Jobs", scope: timelineSelectionScope(project), revision: project.revision,
                profileId, returnProfileId, position: rememberProductionPosition(), playhead, motionRequestId });
              rememberDeliveryProfile(returnProfileId);
              setWorkspace("Jobs");
            }}
            onReviewFilmTiming={target => {
              if (!sameProjectRevision(bootRef.current?.project ?? null, project)
                || !project.deliverables.some(profile => profile.id === target.profileId)) return;
              const candidate = project.scenes.find(scene => scene.id === target.sceneId);
              if (!candidate) return;
              setFilmTimingNavigation({ target, position: rememberProductionPosition(), revision: project.revision, playhead, returning: false });
              setPlaying(false);
              selectScene(candidate.id, false);
              setTimelineEditorRequest(null);
              setPlayhead(seconds(candidate.start));
              setTimebaseProfileId(target.profileId);
              setWorkspace("Timeline");
            }}
            renderResume={activeFilmTiming?.returning ? {
              profileId: activeFilmTiming.target.profileId,
              filmTiming: { stage: activeFilmTiming.target.stage,
                checks: activeFilmTiming.revision === project.revision ? activeFilmTiming.target.checks : null },
              onResumed: () => setFilmTimingNavigation(null),
            } : activeDeliveryOrigin ? {
              profileId: activeDeliveryOrigin.destination === "Jobs" ? activeDeliveryOrigin.returnProfileId : activeDeliveryOrigin.profileId,
              section: activeDeliveryOrigin.destination === "Jobs" && activeDeliveryOrigin.motionRequestId ? undefined : "hybrid",
              motionRequestId: activeDeliveryOrigin.destination === "Jobs" ? activeDeliveryOrigin.motionRequestId : undefined,
              onResumed: () => setDeliveryOrigin(null),
            } : activeRuntimeSetupOrigin?.workspace === "Deliver" ? {
              profileId: activeRuntimeSetupOrigin.profileId,
              section: activeRuntimeSetupOrigin.section,
              onResumed: () => setRuntimeSetupOrigin(null),
            } : activeDeliveryCanvasReturn ? {
              profileId: activeDeliveryCanvasReturn.profileId,
              focusFilmCheck: activeDeliveryCanvasReturn.focusFilmCheck,
              focusRenderHeading: !activeDeliveryCanvasReturn.focusFilmCheck,
              onResumed: () => setDeliveryCanvasReturn(null),
            } : productionOutputResume ? {
              profileId: productionOutputResume.profileId,
              focusRenderHeading: productionOutputResume.focusHeading,
              onResumed: () => setProductionOutputRequest(null),
            } : undefined}
            onReturnToNativeInspection={activeInspectionOrigin ? () => {
              const origin = activeInspectionOrigin;
              const previousScene = project.scenes.find(item => item.id === origin.sceneId);
              if (previousScene) {
                selectScene(previousScene.id, false);
                const duration = seconds(previousScene.duration);
                const sceneTime = origin.sceneTime < duration ? origin.sceneTime : lastFramingTime(duration);
                setPlayhead(seconds(previousScene.start) + sceneTime);
              }
              if (project.deliverables.some(profile => profile.id === origin.profileId)) setTimebaseProfileId(origin.profileId);
              setPlaying(false);
              setTimelineEditorRequest(null);
              setInspectionReturnScope(origin.scope);
              setWorkspace("Production");
            } : undefined}
            onReturnToJobs={activeJobsNavigation?.destination === "Deliver" ? returnToJobs : undefined}
            savedRenderResume={activeJobsNavigation?.destination === "Deliver" && activeJobsNavigation.view.continuation
              ? { profileId: activeJobsNavigation.profileId, handoff: activeJobsNavigation.view.continuation } : undefined}
            onRevealReviewHandoff={activeReviewHandoff?.stage === "open" ? () => setReviewHandoff(current =>
              current === activeReviewHandoff ? { ...current, stage: "deliver" } : current) : undefined}
            onReturnToReview={activeReviewHandoff ? () => {
              setPlaying(false);
              setReviewHandoff({ ...activeReviewHandoff, stage: "return" });
              setWorkspace("Review");
            } : undefined}
            onRevealBackup={backupExportScope && backupExportScope === deliveryScope
              ? () => setBackupExportScope(null) : undefined}
            frameRateEntry={activeFrameRateOrigin ? {
              profileId: activeFrameRateOrigin.profileId,
              onReturn: () => {
                if (!sameProjectRevision(bootRef.current?.project ?? null, project)) return;
                const { scope, profileId, sceneId, mode, position } = activeFrameRateOrigin;
                if (sceneId && project.scenes.some(scene => scene.id === sceneId)) selectScene(sceneId, false);
                const playhead = Math.min(position.playhead, projectTimelineDuration(project));
                setPlayhead(playhead, position.exactTime);
                selectEditorTimebase(profileId, mode);
                setTimelineResume({ scope, position: { ...position, playhead, focus: "clock" } });
                setFrameRateOrigin(null);
                setWorkspace("Timeline");
              },
            } : undefined}
            audioTargetsEntry={activeAudioTargetsNavigation && !activeAudioTargetsNavigation.returning ? {
              profileId: activeAudioTargetsNavigation.profileId,
              onReturn: () => {
                if (!sameProjectRevision(bootRef.current?.project ?? null, project)) return;
                restoreProductionPosition(activeAudioTargetsNavigation.position, activeAudioTargetsNavigation.playhead);
                setAudioTargetsNavigation({ ...activeAudioTargetsNavigation, returning: true });
                setWorkspace("Audio");
              },
            } : undefined}
            rememberedProfileId={rememberedDeliveryProfileId}
            onSelectProfile={rememberDeliveryProfile}
            commit={commitRequired}
            commitRecipe={commitCamera}
            captionResume={activeCaption?.returning ? {
              target: activeCaption.target, firstCue: activeCaption.firstCue, onResumed: () => setCaptionNavigation(null),
            } : undefined}
            onOpenAudio={target => {
              if (target?.kind === "voice") {
                if (!sameProjectRevision(bootRef.current?.project ?? null, project)
                  || !project.deliverables.some(profile => profile.id === target.profileId && profile.voice_track_id === target.takeId)
                  || !project.audio.voice_tracks.some(track => track.id === target.takeId)) return;
                const position = rememberProductionPosition();
                setDeliveryOrigin({ destination: "Audio", scope: position.scope, revision: project.revision,
                  profileId: target.profileId, takeId: target.takeId, position, playhead });
                setCaptionNavigation(null);
                setTimelineEditorRequest(null);
                setPlaying(false);
                setWorkspace("Audio");
                return;
              }
              if (target) {
                if (!sameProjectRevision(bootRef.current?.project ?? null, project)
                  || !project.deliverables.some(profile => profile.id === target.profileId)) return;
                const position = rememberProductionPosition();
                if (target.kind === "cue") {
                  if (!project.audio.transcript.some(segment => sameDeliveryCaptionCue(segment, target))) return;
                  seekTo(seconds(target.start));
                  setTimelineEditorRequest({
                    nonce: ++timelineRequestSequence.current, scope: timelineSelectionScope(project), sceneId: null,
                    selection: { kind: "transcript", id: target.segmentId },
                  });
                } else {
                  if (target.takeId && !project.audio.voice_tracks.some(track => track.id === target.takeId)) return;
                  setTimelineEditorRequest(null);
                }
                const captureFirstCue = target.kind === "transcript" && target.takeId !== null
                  && !project.audio.transcript.some(segment => segment.voice_track_id === target.takeId);
                setCaptionNavigation({ position, target, playhead, mode: timecodeMode, returning: false, captureFirstCue });
                setTimebaseProfileId(target.profileId);
                setTimecodeMode("ndf");
              } else {
                setTimelineEditorRequest(null);
              }
              setPlaying(false);
              setWorkspace("Audio");
            }}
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
    ...(desktopBridge ? [{
      id: "open-project-library", group: "Navigate", label: "Open project library",
      description: "Browse, create, or import a saved project", keywords: "all projects",
      icon: FolderOpen, movesFocus: true, disabled: busy,
      run: (origin: HTMLElement | null) => {
        origin?.focus({ preventScroll: true });
        setLibraryOpen(true);
      },
    }] : []),
    ...workspaces.map(({ name, icon }) => ({
      id: "workspace-" + name.toLowerCase(),
      group: "Navigate",
      label: "Go to " + (name === "Jobs" ? "Activity" : name),
      description: "Open the " + (name === "Jobs" ? "Activity" : name) + " workspace",
      keywords: name.toLowerCase() + " open page switch" + (name === "Jobs" ? " activity" : ""),
      icon,
      movesFocus: true,
      shortcut: shortcutEntry("workspace-" + name.toLowerCase()) ? shortcutHint("workspace-" + name.toLowerCase()) : undefined,
      run: () => {
        paletteDestination.current = "workspace";
        chooseWorkspace(name);
      },
    })),
    {
      id: "open-workflow-memory", group: "Navigate", label: "Open Workflow memory",
      description: "Recorded workflows and their candidates, in Integrations",
      keywords: "workflows workflow intelligence semwright traces candidates replay",
      icon: Route, movesFocus: true,
      run: () => {
        setIntegrationsSection({ section: "workflows" });
        chooseWorkspace("Integrations");
      },
    },
    {
      id: "open-project-brand", group: "Navigate", label: "Open Brand & taste",
      description: "Edit this project's brand rules and creative preferences",
      keywords: "brand kit policy style guide visual identity",
      icon: Palette, movesFocus: true, disabled: busy,
      run: () => openProjectTool("brand"),
    },
    {
      id: "open-craft-library", group: "Navigate", label: "Open Craft library",
      description: "Browse reusable motion studies and open their source tools",
      keywords: "inspiration inspirations references motion patterns examples",
      icon: Shapes, movesFocus: true, disabled: busy,
      run: () => openProjectTool("library"),
    },
    {
      id: "find-project", group: "Navigate", label: "Find in project",
      description: "Search saved scenes, files, and branches", keywords: "explorer search rail",
      icon: Search, movesFocus: true,
      run: () => {
        if (workspace === "Jobs") setWorkspace("Timeline");
        setRailCollapsed(false);
        paletteDestination.current = "project-search";
      },
    },
    {
      id: "add-scene", group: "Navigate", label: "Add scene",
      description: "Open the scene name form", keywords: "new create scene",
      icon: Plus, movesFocus: true, disabled: busy,
      run: origin => {
        openSceneForm(workspace === "Jobs" ? "Timeline" : workspace, origin);
        if (workspace === "Jobs") setWorkspace("Timeline");
      },
    },
    {
      id: "change-files", group: "Navigate", label: "Change files",
      description: changeFilesAvailable ? "Open the change file dialog for the selection" : "Select a scene with objects to open change files",
      keywords: "proposal open paste import json",
      icon: FileDiff, movesFocus: true, disabled: !changeFilesAvailable,
      run: origin => openChangeFiles(origin ?? editorShellRef.current?.querySelector<HTMLElement>(".quick-command-trigger") ?? null),
    },
    {
      id: "prepare-render", group: "Navigate", label: "Prepare render",
      description: selectedProfile ? "Open Render for the current output profile" : "Create an output profile in Deliver first",
      keywords: "deliver film production preflight",
      icon: FileOutput, movesFocus: true, disabled: !selectedProfile,
      run: () => {
        const currentDeliveryId = workspace === "Deliver"
          ? editorShellRef.current?.querySelector<HTMLButtonElement>('.delivery-profile-index [aria-pressed="true"]')?.dataset.profileId
          : undefined;
        const profile = project.deliverables.find(item => item.id === (currentDeliveryId ?? rememberedDeliveryProfileId))
          ?? selectedProfile;
        if (profile) openProductionRender(profile.id, true);
      },
    },
    {
      id: "goto-timecode", group: "Transport", label: "Go to timecode",
      description: "Enter a position in the shared timeline", keywords: "clock seek time jump",
      icon: Clock3, movesFocus: true,
      run: () => {
        paletteDestination.current = "timeline-seek";
        chooseWorkspace("Timeline");
      },
    },
    {
      id: "transport-toggle", group: "Transport",
      label: playing ? "Pause design preview" : "Play design preview",
      description: "Control local preview playback",
      keywords: "play pause space video",
      shortcut: shortcutHint("play-pause"),
      disabled: project.scenes.length === 0,
      icon: playing ? Pause : Play,
      run: () => setPlaying((current) => !current),
    },
    {
      id: "transport-back", group: "Transport", label: "Step back one frame",
      description: "Move shared playhead to the previous frame",
      keywords: "left previous frame seek",
      shortcut: comboKeys(shortcutEntry("step-frame")!.combos[0]).join(" "), icon: StepBack,
      disabled: project.scenes.length === 0,
      run: () => stepFrame(-1),
    },
    {
      id: "transport-forward", group: "Transport", label: "Step forward one frame",
      description: "Move shared playhead to the next frame",
      keywords: "right next frame seek",
      shortcut: comboKeys(shortcutEntry("step-frame")!.combos[1]).join(" "), icon: StepForward,
      disabled: project.scenes.length === 0,
      run: () => stepFrame(1),
    },
    {
      id: "setup", group: "View", label: "Set up Motionwright",
      description: "Choose theme, how Agent requests run, permissions and shortcuts", keywords: "onboarding setup welcome preferences agent",
      icon: Settings2, movesFocus: true,
      run: () => setSetupOpen(true),
    },
    {
      id: "keyboard-shortcuts", group: "View", label: "Keyboard shortcuts",
      description: "Show every keyboard shortcut", keywords: "keys hotkeys keyboard help",
      shortcut: shortcutHint("shortcuts"), icon: Keyboard, movesFocus: true,
      run: () => setShortcutSheetOpen(true),
    },
    {
      id: "appearance-settings", group: "View", label: "Open appearance settings",
      description: "Open the theme selector", keywords: "dark light color preferences",
      icon: Settings2, movesFocus: true,
      run: origin => setSettingsRequest({ origin, entry: "appearance" }),
    },
    {
      id: "view-theme", group: "View",
      label: theme === "dark" ? "Use light theme" : "Use dark theme",
      description: "Change the editor theme",
      keywords: "dark light color appearance",
      icon: theme === "dark" ? Sun : Moon,
      run: () => setTheme((current) => current === "dark" ? "light" : "dark"),
    },
    {
      id: "view-rail", group: "View",
      label: railCollapsed ? "Show project rail" : "Hide project rail",
      description: "Adjust the space beside the editor",
      keywords: "sidebar asset rail collapse show hide",
      icon: PanelLeftClose,
      run: () => setRailCollapsed((current) => !current),
    },
  ];

  return (
    <main className="app-shell" data-workspace={workspace === "Jobs" ? "jobs" : undefined} ref={editorShellRef}
      data-editor-desk={workspace === "Timeline" && !activeProposalReview ? "" : undefined}
      data-workspace-navigation={workspaceNavigationExpanded ? "expanded" : undefined}
      data-assistant-placement={movableAssistant ? editorAssistantPosition.placement : undefined}
      style={movableAssistant ? {
        "--assistant-preferred-width": assistantWidth + "px", ...assistantFloatStyle(editorAssistantPosition),
      } as CSSProperties : undefined}>
      <header className="command-bar">
        <div className="command-project">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true"><BrandMark size={20} /></div>
            <SharedIconButton className="icon-button workspace-navigation-toggle" label={navigationToggleLabel}
              aria-controls="studio-workspace-tools" aria-expanded={workspaceNavigationExpanded}
              icon={<PanelDisclosureIcon edge="left" open={workspaceNavigationExpanded} />}
              onClick={() => {
                const expanded = !workspaceNavigationExpanded;
                setWorkspaceNavigationExpanded(expanded);
                try { window.localStorage.setItem(WORKSPACE_NAVIGATION_KEY, String(expanded)); }
                catch { /* Keep the preference for this editor session. */ }
              }} />
            <StudioOptions project={project} projectTitle={project.title} headingRef={projectTitleRef}
              theme={theme} onAppearance={setTheme} busy={busy} desktopRuntime={boot.native_sdk.mode === "tauri"}
              projectLibraryAvailable={desktopBridge} onOpenDestination={openSettingsDestination} onOpenProjectTool={openProjectTool}
              assistantPosition={assistantPosition.placement}
              onAssistantPositionChange={placement => saveAssistantPosition(changeAssistantPlacement(assistantPosition, placement))}
              settingsRequest={settingsRequest} onSettingsOpened={() => setSettingsRequest(null)} onRunSetup={() => setSetupOpen(true)}
              agent={desktopBridge ? { open: settingsAgentOpen, setOpen: setSettingsAgentOpen, hostRef: setSettingsAgentHost } : undefined}
              onBrowseSaved={desktopBridge ? () => {
              const editorOrigin: SavedPagesEditorOrigin = {
                projectId: project.id, generation: project.generation, scope: timelineSelectionScope(project),
                sceneId: selectedSceneId, playhead, canvasNodeId: selectedAssistantNodeId, exactTime: exactPlayhead,
                profileId: selectedProfile?.id ?? null, mode: displayMode,
              };
              void openLibraryProject(project.id, "pages", undefined, editorOrigin).catch(reason => {
                if (!(reason instanceof ProjectReadSupersededError)) {
                  setError(reason instanceof Error ? reason.message : String(reason));
                }
              });
            } : undefined} />
          </div>
          <div className="project-context">
            <span className="branch-chip"><GitBranch size={14} aria-hidden="true" /> {project.branches.find((branch) => branch.id === project.active_branch)?.name ?? "main"}</span>
            <output className="revision-chip">r{project.revision}</output>
            <span className={"status-pill status-" + project.state}>{stateLabel(project.state)}</span>
            {busy && <span className="saving-state" role="status" aria-live="polite" data-studio-tooltip="Committing project changes">
              <RefreshCw size={13} className="spin" aria-hidden="true" /><span>Committing</span>
            </span>}
            {!online && <span className="offline-chip" data-studio-tooltip="Network unavailable. Local project editing remains available.">
              <WifiOff size={13} aria-hidden="true" /><span>Offline</span>
            </span>}
          </div>
          {(desktopBridge || optionalTimeline) && <div className="command-project-tools">
            {desktopBridge && <Button size="compact" className="button compact command-library"
              aria-label="Open project library" data-studio-tooltip="Open project library"
              disabled={busy} onClick={() => setLibraryOpen(true)}><FolderOpen size={16} aria-hidden="true" /><span>Library</span></Button>}
            {optionalTimeline && !agentAsWorkspace && <SharedIconButton className="icon-button command-timeline-toggle"
              aria-controls="studio-timeline" aria-expanded={optionalTimelineOpen}
              label={optionalTimelineOpen ? "Hide timeline" : "Show timeline"}
              icon={<TimelinePanelGlyph />}
              onClick={() => setOptionalTimelineOpen(open => !open)} />}
          </div>}
        </div>
        <div className="command-navigation">
          <button type="button" className="quick-command-trigger" aria-label="Open command palette"
            data-studio-tooltip={desktopBridge ? "Search projects, workspaces and actions" : "Search workspaces and actions"}
            aria-keyshortcuts={ariaKeyShortcuts("palette")} onClick={() => setPaletteOpen(true)}>
            <Search size={16} aria-hidden="true" />
            <span className="quick-command-label">{desktopBridge ? "Search projects or actions" : "Search workspaces or actions"}</span>
            <span aria-hidden="true" className="quick-command-keys"><ShortcutKeys combo={shortcutEntry("palette")!.combos[0]} /></span>
          </button>
          <nav ref={primaryWorkspaceTrack} className="primary-workspaces" aria-label="Editorial workspaces">
            <span className="mw-segmented-thumb" aria-hidden="true" />
            {primaryWorkspaces.map(name => <button type="button" key={name} className={workspace === name && !agentAsWorkspace ? "active" : ""}
              aria-current={workspace === name && !agentAsWorkspace ? "page" : undefined} data-shortcut={"workspace-" + name.toLowerCase()}
              onClick={() => chooseWorkspace(name)}>
              {name === "Review" && <MessageCheck size={15} aria-hidden="true" />}{name}
            </button>)}
          </nav>
        </div>
        <div className="command-actions">
          {boot.native_sdk.mode !== "tauri" && <span className="sdk-chip">Browser preview</span>}
          {!workspaceOwnsInspector && !compactReviewOwnsInspectorSpace && <div className="command-utilities" role="group" aria-label="View controls">
            <SharedIconButton className="icon-button"
              ref={inspectorToggle} aria-controls="studio-inspector-panel" aria-expanded={inspectorOpen && !assistantOpen}
              label={inspectorOpen && !assistantOpen ? "Hide scene details" : "Show scene details"}
              icon={<PanelDisclosureIcon edge="right" open={inspectorOpen && !assistantOpen} />}
              onClick={() => {
                const opening = assistantOpen || !inspectorOpen;
                if (opening) requestedPanelFocus.current = "inspector";
                if (assistantOpen) setAssistantOpen(false);
                setInspectorOpen(opening);
              }} />
          </div>}
          <Button variant="primary" className={"button button-primary workspace-deliver" + (workspace === "Deliver" && !agentAsWorkspace ? " active" : "")}
            aria-current={workspace === "Deliver" && !agentAsWorkspace ? "page" : undefined} aria-label="Deliver"
            onClick={() => chooseWorkspace("Deliver")}>
            <FileOutput size={15} aria-hidden="true" />
            <span>Deliver</span>
          </Button>
        </div>
      </header>

      {setupOpen && <SetupDialog project={project} theme={theme} onTheme={setTheme}
        placement={assistantPosition.placement} onPlacement={placement => saveAssistantPosition(changeAssistantPlacement(assistantPosition, placement))}
        onClose={() => setSetupOpen(false)} onOpenLibrary={desktopBridge ? () => setLibraryOpen(true) : undefined} />}
      {shortcutSheetOpen && <ShortcutSheetDialog onClose={() => setShortcutSheetOpen(false)} />}
      {paletteOpen && <CommandPalette commands={editorCommands} onClose={() => setPaletteOpen(false)}
        listProjects={desktopBridge ? listProjectLibrary : undefined}
        projectBusy={busy} onOpenProject={(id, origin) => {
          if (id === project.id) {
            projectTitleRef.current?.focus({ preventScroll: true });
            return;
          }
          void openLibraryProject(id).then(opened => {
            requestAnimationFrame(() => {
              const active = viewRef.current;
              if (active?.kind === "full" && active.boot.project.id === opened.id) {
                projectTitleRef.current?.focus({ preventScroll: true });
              }
            });
          }).catch(reason => {
            if (reason instanceof ProjectReadSupersededError) return;
            setError(reason instanceof Error ? reason.message : String(reason));
            if (origin?.isConnected) origin.focus({ preventScroll: true });
          });
        }} />}
      {libraryDialog}
      {libraryNotice && <div className="project-format-notice" role="status">
        <span>{libraryNotice}</span>
        <Button size="compact" className="button compact" onClick={forgetRememberedSelection}>Forget remembered selection</Button>
      </div>}

      {desktopBridge && <FileImportRecovery key={JSON.stringify([project.id, project.generation])}
        project={project} busy={busy} confirmation={fileImportConfirmation} onRecover={recoverFileImport}
        onClearConfirmation={() => setFileImportConfirmation(null)} onDismiss={() => {
          setFileImportConfirmation(null);
          editorShellRef.current?.querySelector<HTMLButtonElement>('button[aria-current="page"]')?.focus();
        }} />}

      {error && (
        <div className="error-banner" role="alert">
          <strong>Project change needs attention.</strong>
          <span>{error}</span>
          <SharedIconButton className="error-dismiss" icon={X} label="Dismiss error" size="sm" onClick={() => setError(null)} />
        </div>
      )}

      {project.schema_version === 1 && <div className="project-format-notice">
        <FileArchive size={16} aria-hidden="true" />
        <p role="status">Editing upgrades the project format.</p>
        <Button size="compact" className="button compact" onClick={openPortableProject}
          data-studio-tooltip="Keep a copy for earlier versions.">Back up project</Button>
      </div>}
      <div className={"editor-grid" + (railCollapsed ? " rail-collapsed" : "")
        + (compactRail && !railCollapsed ? " rail-overlay" : "")
        + (assistantOpen ? " assistant-layout" : workspaceOwnsInspector ? " production-layout" : showWorkspaceInspector ? "" : " inspector-collapsed")
        + (assistantOpen && workspace === "Timeline" && compactProgramAssistant ? " assistant-after-program" : "")}
        data-agent-workspace={agentAsWorkspace || undefined}
        style={showRailResize ? { "--project-rail-width": railWidth + "px" } as CSSProperties : undefined}>
        <nav id="studio-workspace-tools" className="workspace-bar" aria-label="Workspace tools">
          {!activeProposalReview && <div className="workspace-agent-entry"><ProposalsWaiting project={project}>{waiting =>
            <button type="button" className={"assistant-toggle" + (assistantOpen ? " active" : "")} ref={assistantToggle}
              aria-controls="studio-assistant-panel" aria-expanded={assistantOpen}
              aria-label={waiting ? "Agent, " + waiting + (waiting === 1 ? " proposal waiting" : " proposals waiting") : "Agent"}
              aria-current={agentAsWorkspace ? "page" : undefined} data-proposals-waiting={waiting > 0 || undefined}
              data-studio-tooltip={assistantOpen ? "Close Agent" : "Open Agent"}
              onClick={assistantOpen ? closeAssistantPanel : openAssistantPanel}>
              <AssistantEntryIcon />
              <span className="workspace-tool-label" aria-hidden="true">Agent</span>
            </button>}</ProposalsWaiting>
          </div>}
          <div className="workspace-tool-list">
            {toolWorkspaces.map(({ name, icon: Icon }) => (
              <button type="button" key={name} data-studio-tooltip={name} className={workspace === name && !agentAsWorkspace ? "active" : ""}
                aria-label={name} aria-current={workspace === name && !agentAsWorkspace ? "page" : undefined}
                data-shortcut={name === "Board" ? "workspace-board" : undefined}
                onClick={() => name === "Audio" ? openWorkspaceWithHeading(name) : chooseWorkspace(name)}>
                <Icon size={18} aria-hidden="true" />
                <span className="workspace-tool-label" aria-hidden="true">{name}</span>
              </button>
            ))}
          </div>
          <div className="workspace-utilities">
            <button type="button" aria-label="Activity" data-studio-tooltip="Activity"
              className={workspace === "Jobs" && !agentAsWorkspace ? "active" : ""} aria-current={workspace === "Jobs" && !agentAsWorkspace ? "page" : undefined}
              onClick={() => openWorkspaceWithHeading("Jobs")}>
              <Activity size={18} aria-hidden="true" />
              <span className="workspace-tool-label" aria-hidden="true">Activity</span>
            </button>
            <button type="button" aria-label="Open settings" aria-haspopup="dialog" data-studio-tooltip="Settings"
              onClick={event => setSettingsRequest({ origin: event.currentTarget, entry: "search" })}>
              <Settings2 size={18} aria-hidden="true" />
              <span className="workspace-tool-label" aria-hidden="true">Settings</span>
            </button>
          </div>
        </nav>
        <ProjectRail
          project={project}
          describedAssets={describedAssets}
          selectedSceneId={selectedSceneId}
          selectScene={selectScene}
          commit={commit}
          mutateScene={activeSceneForm?.proposal ? change => transactProject(source => {
            if (!activeSceneForm.proposal || !assistantPlanningMatches(source, activeSceneForm.proposal)) {
              throw new Error("The project changed after you reviewed this proposal. Open Change files for a new request.");
            }
            return applyChange(source, change);
          }) : commitCamera}
          commitOrder={async (original, change, requestId) => {
            const next = await commitSceneTiming(original, change, requestId);
            keepSceneOrderPosition(original, next);
            return next;
          }}
          refreshOrder={async original => {
            const next = await refreshSavedBranch(original);
            keepSceneOrderPosition(original, next);
            return next;
          }}
          previewOrder={(change, origin) => {
            sceneOrderPreviewOrigin.current = origin;
            setPlaying(false);
            setWorkspace("Timeline");
            setSceneOrderPreview(change);
          }}
          onOrderDraftChange={updateSceneOrderPreview}
          agentOrderReceiver={agentOrderReceiver}
          composerDrop={(sceneId, x, y, attach) => {
            const receiver = sceneReferenceReceiver.current;
            const composer = assistantPanel.current?.querySelector(".assistant-composer-frame");
            const target = document.elementFromPoint(x, y);
            if (!receiver || !target || !composer?.contains(target)) return false;
            if (attach) receiver({ sceneId, nodeId: null });
            return true;
          }}
          ingestAsset={ingestAsset}
          onInspectAsset={inspectExplorerAsset}
          onOpenMedia={() => { if (compactRail) setRailCollapsed(true); setPlaying(false); setWorkspace("Media"); }}
          desktopMode={boot.native_sdk.mode === "tauri"}
          collapsed={railCollapsed}
          setCollapsed={setRailCollapsed}
          addingScene={activeSceneForm !== null}
          contextualSceneForm={Boolean(activeSceneForm?.origin && activeSceneForm.origin.paletteLauncher === undefined)}
          proposedSceneName={activeSceneForm?.proposal?.name}
          onSceneFormChange={open => {
            if (open && deliveryScope) setSceneForm({ scope: deliveryScope });
            else closeSceneForm(false);
          }}
          onSceneCreated={sceneId => {
            const current = bootRef.current?.project;
            if (current && activeSceneForm && activeSceneForm.scope === timelineSelectionScope(current)) {
              const created = current.scenes.find(scene => scene.id === sceneId);
              if (created) {
                setSelectedSceneId(created.id);
                setPlaying(false);
                setPlayhead(seconds(created.start));
              }
            }
            closeSceneForm(true);
          }}
        />
        {showRailResize && <PanelResizeHandle width={railWidth}
          onPreview={setPreviewRailWidth} onResize={saveRailWidth} />}
        <div className={"center-stack" + (activeTimelineOrigin || activeHybridVoice || activeCaption && !activeCaption.returning ? " timeline-context-open" : "")}>
          {activeTimelineOrigin && <div className="timeline-source-return" role="region" aria-label="Timeline selection">
            <Button size="compact" className="button compact" onClick={returnToTimeline}>
              <ArrowLeft size={14} aria-hidden="true" /> Back to selected item
            </Button>
            {!resolveTimelineSelection(project, activeTimelineOrigin.position.selection)
              ? <span role="status">The selected item is no longer saved.</span>
              : activeTimelineOrigin.revision !== project.revision
                ? <span role="status">The project changed since you opened this item.</span> : null}
          </div>}
          {activeHybridVoice && <div className="timeline-source-return" role="region" aria-label="Hybrid voice source">
            <Button size="compact" className="button compact" onClick={() => {
              if (!sameProjectRevision(bootRef.current?.project ?? null, project)) return;
              restoreProductionPosition(activeHybridVoice.position, activeHybridVoice.playhead);
              setAudioReviewSession(current => current?.request.kind === "voice"
                && current.request.sourceId === activeHybridVoice.takeId ? null : current);
              setWorkspace("Deliver");
            }}><ArrowLeft size={14} aria-hidden="true" /> Back to hybrid master</Button>
          </div>}
          {activeCaption && !activeCaption.returning && <div className="timeline-source-return" role="region" aria-label="Caption source">
            <Button size="compact" className="button compact" onClick={() => {
              restoreProductionPosition(activeCaption.position, activeCaption.playhead);
              setTimecodeMode(activeCaption.mode);
              setCaptionNavigation({ ...activeCaption, returning: true });
              setWorkspace("Deliver");
            }}><ArrowLeft size={14} aria-hidden="true" /> Back to caption check</Button>
            {activeCaptionCue && !project.audio.transcript.some(segment => sameDeliveryCaptionCue(segment, activeCaptionCue))
              && <span role="status">Recheck the cue against the current source.</span>}
          </div>}
          <div className="workspace-stage">{activeProposalReview
            ? <section className="production-workspace assistant-review" aria-label="Proposal review">
              <header className="assistant-review-heading">
                <div className="assistant-review-actions">
                  <Button size="compact" className="button compact" onClick={() => {
                    setPlaying(false);
                    setPlayhead(activeProposalReview.playhead);
                    if (!activeProposalReview.fromFiles) requestedPanelFocus.current = "assistant-review-launcher";
                    setProposalReview(null);
                    setAssistantOpen(activeProposalReview.fromFiles ? activeProposalReview.assistantWasOpen : true);
                  }}><ArrowLeft size={14} aria-hidden="true" /> {activeProposalReview.fromFiles ? "Back to Change files" : "Back to Agent"}</Button>
                  <Button size="compact" className="button compact" onClick={() => {
                    setProposalReview(null);
                    if (activeProposalReview.fromFiles) {
                      setPlaying(false);
                      setPlayhead(activeProposalReview.playhead);
                      setAssistantOpen(activeProposalReview.assistantWasOpen);
                      returnToChangeFilesLauncher();
                    } else closeAssistantPanel();
                  }}>Return to editor</Button>
                </div>
                <h2 ref={proposalReviewHeading} tabIndex={-1}>Proposal review</h2>
                <section aria-label="Agent review source">
                  <dl className="scoped-proposal-scope">
                    <div><dt>Scene</dt><dd>{selectedScene?.name}</dd></div>
                    <div><dt>Scope</dt><dd>{activeProposalReview.nodeId
                      ? selectedScene?.nodes.find(node => node.id === activeProposalReview.nodeId)?.name ?? "Object unavailable"
                      : "Scene objects"}</dd></div>
                    <div><dt>Source time</dt><dd>{activeProposalReview.sceneTime.toFixed(3)} s</dd></div>
                    <div><dt>Source revision</dt><dd>r{activeProposalReview.revision}</dd></div>
                  </dl>
                </section>
              </header>
              <CreativePatchWorkbench project={project} scene={selectedScene} playhead={playhead} onSeek={seekTo}
                displayProfile={selectedProfile} busy={busy} refreshProject={refreshSavedBranch}
                commit={activeProposalReview.fromFiles ? (change, requestId) => commitScoped(change, requestId).then(next => {
                  inboxReview.settle(next.id, next.revision);
                  return next;
                }) : commitScoped}
                repairDraft={null} onDismissRepair={() => {}} initialNodeId={activeProposalReview.nodeId}
                assistantReview={compactAssistantReview ? "compact" : "wide"}
                onOpenReview={openSourceReview}
                assistantDraft={activeProposalReview.draft}
                onAssistantDraftHandled={() => setProposalReview(current => current ? { ...current, draft: undefined } : current)} />
            </section>
            : <Suspense fallback={<p className="workspace-loading" role="status">Opening workspace…</p>}>
              {renderWorkspace()}
            </Suspense>}</div>
        </div>
        <div className={"workspace-inspector" + (!assistantOpen && !workspaceOwnsInspector ? " scene-inspector-panel" : "")}
          hidden={!assistantOpen && (workspaceOwnsInspector || !showWorkspaceInspector)}
          onKeyDown={event => {
            if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
            if (settingsAgentHost || assistantOpen) {
              event.preventDefault();
              closeAssistantPanel();
            } else if (compactWorkspace) {
              event.preventDefault();
              setInspectorOpen(false);
              inspectorToggle.current?.focus();
            }
          }}>
          {!workspaceOwnsInspector && <div id="studio-inspector-panel" className="inspector-surface" hidden={assistantOpen}>
            <SceneInspector panelRef={inspectorPanel} project={project} scene={selectedScene} commit={commit} commitScene={commitCamera}
              commitSceneEdit={commitSceneEdit} deliverableId={selectedProfile?.id} commitBeat={commitCamera} rate={timebaseRate} mode={displayMode} rendererLabels={rendererLabels} />
          </div>}
          <div id="studio-assistant-panel" className="inspector-surface" hidden={!assistantOpen}>
            {showAssistantResize && <PanelResizeHandle width={assistantWidth} min={assistantWidthMin} max={widthLimit}
              label="Resize Agent" controls="studio-assistant-panel" className="assistant-width-resize"
              side={assistantDockSide === "right" ? "start" : "end"} focusFallback=".assistant-dock"
              onPreview={setPreviewAssistantWidth} onResize={saveAssistantWidth} />}
            <div ref={editorAgentHost} className="agent-dock-mount" />
            {createPortal(<AssistantDock onSceneEdit={desktopBridge ? commitSceneEdit : undefined} deliverableId={selectedProfile?.id} onManageRunners={() => setSettingsRequest({ origin: null, entry: "agent" })} proposalScope={proposalScope} persistent={desktopBridge} projectMedia={describedAssets}
              panelRef={assistantPanel} project={project} scene={selectedScene} open={assistantOpen || settingsAgentOpen}
              placementControl={settingsAgentOpen ? undefined : placementControl} sceneReferenceReceiver={sceneReferenceReceiver} frameAnnotationReceiver={frameAnnotationReceiver}
              mediaPickup={assistantMediaPickup?.scope === deliveryScope ? assistantMediaPickup.reference : undefined}
              onMediaPicked={reference => setAssistantMediaPickup(current => current?.reference === reference ? null : current)}
              composerPrefill={assistantPrefill?.scope === deliveryScope ? assistantPrefill.prefill : undefined}
              boardOpen={workspace === "Board"}
              onComposerPrefilled={prefill => setAssistantPrefill(current => current?.prefill === prefill ? null : current)}
              selectedNodeId={selectedAssistantNodeId} playhead={playhead} busy={busy} reviewing={!!activeProposalReview}
              onOpenReview={openSourceReview}
              onOpenRecentProject={desktopBridge ? async id => {
                await openAgentRecentProject(id);
                settingsAgentHost?.closest("dialog")?.close();
              } : undefined}
              onOpenConversation={desktopBridge ? openAgentConversation : undefined}
              resumeConversation={agentConversationLink?.project.id === project.id &&
                timelineSelectionScope(agentConversationLink.project) === timelineSelectionScope(project) ? agentConversationLink : undefined}
              onConversationResumed={link => setAgentConversationLink(current => current === link ? null : current)}
              onUseObjective={planningExchangeAvailable ? proposal => {
                const current = bootRef.current?.project;
                if (!current || !selectedScene || selectedScene.id !== proposal.source.scene_id)
                  throw new Error("Select the scene from the proposal before using it.");
                stageAssistantObjective(current, proposal);
                settingsAgentHost?.closest("dialog")?.close();
                requestedPanelFocus.current = "narrative-objective";
                setChangeFilesRequest(null);
                setAssistantOpen(false);
                setWorkspace("Narrative");
              } : undefined}
              onUsePlanning={planningExchangeAvailable ? proposal => {
                const current = bootRef.current?.project;
                if (!current || !assistantPlanningMatches(current, proposal))
                  throw new Error("The project changed. Prepare a request for its current revision.");
                if (activeSceneForm) throw new Error("Finish or cancel the open scene form before using this proposal.");
                if (proposal.kind === "scene-order") {
                  const stage = agentOrderReceiver.current;
                  if (!stage) throw new Error("Open the project explorer to review the scene order.");
                  stage(proposal.sceneIds);
                  setRailCollapsed(false);
                } else if (!openSceneForm(workspace, undefined, proposal)) {
                  throw new Error("Review the current project before adding a scene.");
                }
                settingsAgentHost?.closest("dialog")?.close();
                setChangeFilesRequest(null);
                setAssistantOpen(false);
              } : undefined}
              onClose={closeAssistantPanel}
              filesOpen={changeFilesOpen} onOpenFiles={openChangeFiles} onCloseFiles={returnToChangeFilesLauncher}
              onReview={({ draft, nodeId, launcher, fromFiles = false }) => {
                if (!proposalScope || !selectedScene || busy) return;
                settingsAgentHost?.closest("dialog")?.close();
                assistantReviewLauncher.current = launcher;
                setPlaying(false);
                const start = seconds(selectedScene.start);
                const sceneTime = Math.min(lastFramingTime(seconds(selectedScene.duration)), Math.max(0, playhead - start));
                setPlayhead(start + sceneTime);
                setProposalReview({ scope: proposalScope, workspace, draft, nodeId,
                  playhead: start + sceneTime, sceneTime, revision: project.revision,
                  fromFiles, assistantWasOpen: assistantOpen || settingsAgentOpen });
                setAssistantOpen(false);
              }} />, agentDockRoot)}
          </div>
        </div>
      </div>

      {audioReviewSession&&<AudioReviewTransport key={audioReviewSession.key}
        project={project} request={audioReviewSession.request} playhead={playhead} editorialPlaying={playing}
        headingRef={audioReviewHeading} playheadMediaClock={playheadMediaClock} onSeek={seekFromMedia}
        onClose={() => { restoreAudioReviewFocus.current = true; setAudioReviewSession(null); }}/>}
      {activeSceneOrderPreview && <SceneOrderTimelinePreview
        project={project} draft={activeSceneOrderPreview} selectedSceneId={selectedSceneId}
        playhead={playhead} exactPlayhead={exactPlayhead} rate={timebaseRate} mode={displayMode}
        onSelectScene={selectScene}
        onClose={() => {
          setSceneOrderPreview(null);
          requestAnimationFrame(() => {
            const original = sceneOrderPreviewOrigin.current;
            const shell = editorShellRef.current;
            const source = original?.isConnected ? original : shell?.querySelector<HTMLButtonElement>("[data-scene-order-preview-trigger]");
            const timeline = shell?.querySelector<HTMLHeadingElement>("#studio-timeline h2");
            const target = source?.getClientRects().length ? source : timeline;
            target?.focus({ preventScroll: true });
            target?.scrollIntoView({ block: "nearest", inline: "nearest" });
          });
        }}
        onCanvas={selectedScene ? () => {
          pendingEditorFocus.current = { scope: scopedDraftScope(project, selectedScene), workspace: "Canvas", nodeId: selectedAssistantNodeId };
          setSceneOrderPreview(null);
          setWorkspace("Canvas");
        } : null} />}
      {showAssistantResize && workspace === "Timeline" && !activeProposalReview && !activeSceneOrderPreview &&
        <WorkspaceCornerResize shell={editorShellRef} timeline={timelineCorner} side={assistantDockSide}
          width={assistantWidth} minWidth={assistantWidthMin} maxWidth={widthLimit}
          previewWidth={setPreviewAssistantWidth} saveWidth={saveAssistantWidth} />}
      {desktopBridge && <AgentLooks project={project} deliverableId={selectedProfile?.id} />}
      <Timeline
        key={timelineSelectionScope(project)} cornerControls={timelineCorner}
        hidden={agentAsWorkspace || Boolean(activeSceneOrderPreview) || (optionalTimeline && !optionalTimelineOpen)}
        undoPaused={Boolean(activeSceneOrderPreview) || Boolean(activeProposalReview)}
        assistantReferences={assistantOpen}
        playbackInProgram={workspace === "Timeline" && !activeProposalReview}
        foldable={!optionalTimeline && !activeProposalReview}
        foldMemoryKey={workspace}
        focusFilmTiming={Boolean(activeFilmTiming && !activeFilmTiming.returning)}
        project={project}
        selectedSceneId={selectedSceneId}
        selectScene={selectScene}
        playhead={playhead}
        exactPlayhead={playing ? null : exactPlayhead}
        setPlayhead={seekOnTimeline}
        previewPlayhead={previewTimelinePlayhead}
        commit={commit}
        commitEdit={commitCamera}
        commitMarker={commitMarker}
        refreshMarkerProject={refreshSavedBranch}
        commitSceneTiming={commitSceneTiming}
        desktopMode={boot.native_sdk.mode === "tauri"}
        playing={playing}
        togglePlayback={() => setPlaying((current) => !current)}
        stepFrame={stepFrame}
        rate={timebaseRate}
        mode={displayMode}
        selectedProfileId={selectedProfile?.id ?? null}
        onSelectProfile={id => selectEditorTimebase(id, "ndf")}
        onOpenOutputFormat={workspace === "Timeline" && selectedProfile && !activeFilmTiming && !activeReviewNavigation ? position => {
          if (!deliveryScope || !sameProjectRevision(bootRef.current?.project ?? null, project)) return;
          setPlaying(false);
          setFrameRateOrigin({
            scope: deliveryScope, profileId: selectedProfile.id, sceneId: selectedSceneId, mode: displayMode, position,
          });
          setWorkspace("Deliver");
        } : undefined}
        rendererLabels={rendererLabels}
        onEditSelection={openTimelineEditor}
        resume={timelineResume?.scope === deliveryScope ? timelineResume?.position : undefined}
        onResumed={finishTimelineResume}
        reviewSeek={reviewTimelineSeek?.scope === deliveryScope ? reviewTimelineSeek?.request : undefined}
        onReviewSeekApplied={finishReviewTimelineSeek}
        onSelectMode={mode => {
          if (selectedProfile) selectEditorTimebase(selectedProfile.id, mode);
        }}
      />
    </main>
  );
}
