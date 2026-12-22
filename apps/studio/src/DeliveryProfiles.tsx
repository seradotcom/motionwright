import { ArrowLeft, ArrowUpRight, ChevronRight, CircleCheck, CircleDashed, Copy, FileOutput, Play, Plus, Save, Trash2, TriangleAlert } from "./studioIcons";
import { SceneCutPicker, sceneCutSummary } from "./delivery/SceneCutPicker";
import "./delivery/export-card.css";
import MakeVideo from "./video/MakeVideo";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import { deliveryStickyInset, findPartialOpacityKey, formatSceneKeyTime, jumpToDeliverySection, lastFramingTime, revealDeliverySection, type DeliveryCanvasTarget, type DeliveryAudioTarget, type DeliveryAudioTargetsEntry, type DeliveryCaptionResume, type DeliveryFramingResume } from "./deliveryNavigation";
import { createPortal } from "react-dom";
import { validEditorRate } from "./timecode";
import { sameProjectRevision, type ProjectRevision } from "./projectMutation";
import NativeAvReview, { NativeAudioQcHistory } from "./NativeAvReview";
import SavedNativeMasters from "./SavedNativeMasters";
import HybridNativeDelivery, { hybridMasterSectionId } from "./HybridNativeDelivery";
import { hybridDeliveryAttemptKey, hybridDeliveryAttempts, HybridNativeOperationError,
  type HybridReceiptReview, type HybridSourcePreflight } from "./hybridNative";
import SavedMotionCapturePanel from "./SavedMotionCapturePanel";
import type {SavedMotionCaptureHandoff, SavedMotionCaptureHint, SavedMotionContinuationHint} from "./savedMotionCapture";
import DeliveryAudioTargets from "./DeliveryAudioTargets";
import { hasTerminalMotionObservation, isOriginalMotionJob, motionRenderWaits } from "./motionRenderWait";
import { createNativeAvReadGuard, nativeAvSelectionFromEvidence, retainedNativeAvReviewSelections } from "./nativeAvAudioQc";
import {
  evaluateFirstNativeRenderGate, filmPreflightMatchesProject, firstRenderRuntimeScope, nativeRuntimeObservationIssue,
  type ScopedRuntimeObservation,
} from "./firstNativeProduction";
import VariantContinuityReview from "./VariantContinuityReview";
import DeliveryVariantImpactReview from "./DeliveryVariantImpactReview";
import DeliveryFamilyWorkbench from "./DeliveryFamilyWorkbench";
import DeliveryFramingComparison from "./DeliveryFramingComparison";
import { deliveryTextSourceConflict, protectedDeliveryText, type ProtectedDeliveryText } from "./deliveryTextSources";
import CaptionReadabilityReview from "./CaptionReadabilityReview";
import { captionReadingVerdict, inspectCaptionReadability } from "./captionReadability";
import { mltDissolveCut, savedDeliveryRecipe } from "./deliveryRecipe";
import { useVoiceCutReview } from "./useVoiceCutReview";
import { useDeliveryRecipeDraft } from "./deliveryRecipeDraft";
import { RecipeDraftReview, containRecipeKeyboard, type RecipeFieldDescription } from "./RecipeDraftReview";
import {
  captureDeliveryDispatch, DELIVERY_PROFILE_NAME_MAX_BYTES, useProfileMetadataDraft, retainedProfileMetadataCopies,
  type DeliveryProjectState, type RetainedProfileMetadataCopy,
} from "./deliveryProfileDraft";
import {
  assembleNativeAvMaster,
  assembleNativeMultisegmentAvMaster,
  exportCaptionSidecar,
  exportOtio,
  exportVerifiedNativeMaster,
  verifyPortableMediaReceipt,
  preflightMotionCanvas,
  savedNativeFilmFontFamily,
  preflightMultiSegmentReadiness,
  renderMotionCanvas,
  MotionCanvasRenderUnconfirmed,
  productionJobsForMotionRender,
  readNativeProductionAdmission,
  type NativeProductionAdmission,
  preflightNativeHybrid,
  readOriginalHybridReceipt,
  renderNativeHybridMaster,
  recoverSavedMotionCapture,
  productionRuntimeCompatibility,
} from "./api";
import { seconds } from "./types";
import type {
  Change,
  DeliverableProfile,
  MotionCanvasArchetype,
  MotionCanvasNarrativeRole,
  MotionCanvasRenderEvidence,
  MotionCanvasProjectionPreflight,
  MultiSegmentReadinessReport,
  MotionCanvasFilmOptions,
  MltAvMasterEvidence,
  NativeMultisegmentAvMasterEvidence,
  MasterExportReceipt,
  PortableMediaVerification,
  Project,
} from "./types";
import { Button, DisclosureChevron } from "./ui";

type Commit = (change: Change) => Promise<void>;

type CutReviewReturn = {
  scope: string;
  stage: "delivery-render" | "delivery-master";
  launcher: HTMLAnchorElement;
  bound: { savedFrames: number; frameLimit: number } | null;
};

function exactSceneFrames(scene: Project["scenes"][number], fpsNum: bigint, fpsDen: bigint): bigint | null {
  if (scene.renderer !== "motion-canvas") return null;
  const numerator = BigInt(scene.duration.num) * fpsNum;
  const denominator = BigInt(scene.duration.den) * fpsDen;
  return numerator > 0n && denominator > 0n && numerator % denominator === 0n ? numerator / denominator : null;
}

function exactDraftCutFrames(project: Project, profile: DeliverableProfile, custom: boolean): number | null {
  const included = new Set(profile.included_scene_ids);
  const scenes = custom ? project.scenes.filter(scene => included.has(scene.id)) : project.scenes;
  if (!scenes.length || (custom && scenes.length !== profile.included_scene_ids.length)
    || !validEditorRate(profile.frame_rate)) return null;
  const fpsNum = BigInt(profile.frame_rate.num);
  const fpsDen = BigInt(profile.frame_rate.den);
  let frames = 0n;
  for (const scene of scenes) {
    const length = exactSceneFrames(scene, fpsNum, fpsDen);
    if (length === null) return null;
    frames += length;
  }
  return frames <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(frames) : null;
}

const multiSourceCopy = {
  invalid: "The verification belongs to a different saved cut.",
  unavailable: "Source manifests could not be verified.",
  savedFrames: "Recorded frame verification",
  retry: "Check the original capture and try again.",
  check: "Check native sources",
  checking: "Checking source manifests…",
  openMaster: "Go to Master",
} as const;

type SourceManifestResult =
  | { kind: "ready"; report: MultiSegmentReadinessReport }
  | { kind: "error"; message: string };
type FilmLimitStage = CutReviewReturn["stage"];
type FilmPreflightSnapshot = { key: string; report: MotionCanvasProjectionPreflight };
// The return route carries the capacity finding only. Manifest readiness
// still requires the separate source check before any assembly.
type RenderedTimingLimit = {
  scope: string;
  total_frames: number;
  mlt_observation_frame_limit: number;
  within_mlt_observation_budget: false;
};
type FilmTimingChecks = {
  preflight: FilmPreflightSnapshot | null;
  renderedLimit: RenderedTimingLimit | null;
};
type FilmRecheck = { stage: FilmLimitStage; profileId: string; source: ProjectRevision; afterVariantSave?: true };

export type DeliveryFilmTimingTarget = {
  stage: FilmLimitStage;
  sceneId: string;
  profileId: string;
  checks: FilmTimingChecks;
};

export type OpenDeliveryCanvas = (target: DeliveryCanvasTarget) => void;

export type DeliverySavedRenderResume = {
  profileId: string;
  handoff: SavedMotionCaptureHandoff;
};

export type DeliveryRenderResume = {
  profileId: string;
  focusRenderHeading?: boolean;
  section?: "hybrid";
  motionRequestId?: string;
  focusFilmCheck?: boolean;
  filmTiming?: { stage: FilmLimitStage; checks: FilmTimingChecks | null };
  onResumed: () => void;
};

const projectionRepairLabelsEn = {
  layer: "Layer", scene: "Scene", keyTime: "Key time", returnToFilm: "Back to Film check",
};

const filmTimingText = {
  heading: "Native master exceeds the verification limit",
  cut: "Saved cut",
  limit: "Verified limit",
  resolution: "Output resolution",
  frames: (frames: number) => frames.toLocaleString("en-US") + " frames",
  fullScenesTooLong: "Every whole scene exceeds this limit.",
  shortest: "Scene to review",
  action: "Review scene timing",
  stale: "This cut changed. Check Film again for the saved revision.",
  renderedCapacity: "Capacity from the rendered source check.",
  retainedCapacity: "Capacity from the last source check.",
};

function filmTimingCandidate(
  project: Project, scenes: Project["scenes"], profile: DeliverableProfile, totalFrames: number, frameLimit: number,
) {
  if (!scenes.length || profile.timing_locked || !validEditorRate(profile.frame_rate)
    || !Number.isSafeInteger(totalFrames) || !Number.isSafeInteger(frameLimit) || frameLimit <= 0) return null;
  const fpsNum = BigInt(profile.frame_rate.num);
  const fpsDen = BigInt(profile.frame_rate.den);
  const bound = BigInt(frameLimit);
  if (profile.protected_scene_ids.length > 0) return null;
  const timingLocks = new Set(project.locks.filter(lock => lock.kind === "timing").map(lock => lock.resource));
  if (timingLocks.has("project:" + project.id)) return null;
  // Trimming can move every following scene, including scenes outside this output.
  const editableSceneIds = new Set<string>();
  for (const scene of project.scenes) {
    const protectedTiming = scene.status === "approved" || timingLocks.has("scene:" + scene.id)
      || project.deliverables.some(output => output.protected_scene_ids.includes(scene.id)
        || (output.timing_locked && (output.included_scene_ids.length === 0 || output.included_scene_ids.includes(scene.id))));
    if (protectedTiming) editableSceneIds.clear();
    else editableSceneIds.add(scene.id);
  }
  for (const capsule of project.production_design?.capsules ?? []) editableSceneIds.delete(capsule.scene_id);
  let total = 0n;
  let shortest: { scene: Project["scenes"][number]; frames: bigint } | null = null;
  for (const scene of scenes) {
    const frames = exactSceneFrames(scene, fpsNum, fpsDen);
    if (frames === null || frames <= bound) return null;
    total += frames;
    if (editableSceneIds.has(scene.id) && (!shortest || frames < shortest.frames)) {
      shortest = { scene, frames };
    }
  }
  if (total !== BigInt(totalFrames) || !shortest || shortest.frames < 2n) return null;
  return { scene: shortest.scene, frames: Number(shortest.frames) };
}

export type OpenDeliveryRuntimeSetup = (profileId: string, section?: DeliveryRenderResume["section"]) => void;

function retainOriginalMasterSelection(project: Project, profileId: string,
  evidence: MltAvMasterEvidence | NativeMultisegmentAvMasterEvidence) {
  const selection = nativeAvSelectionFromEvidence(project, profileId, evidence);
  if (selection) retainedNativeAvReviewSelections.remember(project, profileId, selection);
}

const audioCodecLabel: Record<DeliverableProfile["audio_codec"], string> = {
  aac: "AAC",
  pcm_s16_le: "PCM 16-bit",
  opus: "Opus",
};

const codecLabel: Record<DeliverableProfile["video_codec"], string> = {
  h264: "H.264",
  hevc: "HEVC",
  prores_422_hq: "ProRes 422 HQ",
  vp9: "VP9",
  av1: "AV1",
};

const narrativeRoles: Array<{ value: MotionCanvasNarrativeRole; label: string }> = [
  { value: "hook", label: "Hook" },
  { value: "problem", label: "Problem" },
  { value: "mechanism", label: "Mechanism" },
  { value: "evidence", label: "Evidence" },
  { value: "comparison", label: "Comparison" },
  { value: "reveal", label: "Reveal" },
  { value: "payoff", label: "Payoff" },
  { value: "cta", label: "CTA" },
];

const motionArchetypes: Array<{ value: MotionCanvasArchetype; label: string }> = [
  { value: "statement", label: "Statement" },
  { value: "split_explanation", label: "Split explanation" },
  { value: "architecture_reveal", label: "Architecture reveal" },
  { value: "comparison", label: "Comparison" },
  { value: "metric", label: "Metric" },
  { value: "timeline", label: "Timeline" },
  { value: "code_focus", label: "Code focus" },
  { value: "diagram_build", label: "Diagram build" },
  { value: "object_spotlight", label: "Object spotlight" },
  { value: "evidence_frame", label: "Evidence frame" },
  { value: "product_proof", label: "Product proof" },
  { value: "endcard", label: "End card" },
];

function firstMissingSceneIntentField(values: Record<string, string>, sceneId: string): string | null {
  const role = sceneId + ":role", motion = sceneId + ":archetype";
  if (!narrativeRoles.some(option => option.value === values[role])) return role;
  return motionArchetypes.some(option => option.value === values[motion]) ? null : motion;
}

function trimDeliveryProfileName(name: string): string {
  return name.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
}

function availableProfileName(
  profiles: readonly DeliverableProfile[],
  makeName: (index: number) => string,
  first = 1,
): string {
  const names = new Set(profiles.map(profile => trimDeliveryProfileName(profile.name).toLowerCase()));
  let index = first;
  let candidate = makeName(index);
  while (names.has(candidate.toLowerCase())) {
    candidate = makeName(++index);
  }
  return candidate;
}

function variantProfileName(parent: string, index: number): string {
  const suffix = index === 1 ? " variant" : " variant " + index;
  const name = trimDeliveryProfileName(parent);
  const encoder = new TextEncoder();
  const maxBytes = DELIVERY_PROFILE_NAME_MAX_BYTES - encoder.encode(suffix).byteLength;
  if (encoder.encode(name).byteLength <= maxBytes) return name + suffix;

  const segments = typeof Intl.Segmenter === "function"
    ? Array.from(new Intl.Segmenter().segment(name), ({ segment }) => segment)
    : Array.from(name);
  const ellipsis = "…";
  let remaining = maxBytes - encoder.encode(ellipsis).byteLength;
  let shortened = "";
  for (const segment of segments) {
    const size = encoder.encode(segment).byteLength;
    if (size > remaining) break;
    shortened += segment;
    remaining -= size;
  }
  return trimDeliveryProfileName(shortened) + ellipsis + suffix;
}

function freshProfile(name: string): DeliverableProfile {
  return {
    id: crypto.randomUUID(),
    name,
    width: 1920,
    height: 1080,
    language: "en",
    captions: true,
    caption_format: "web_vtt",
    video_codec: "h264",
    audio_codec: "aac",
    audio_sample_rate_hz: 48000,
    brand_profile: null,
    cut_label: null,
    parent_profile_id: null,
    source_revision: null,
    framing_strategy: "replan",
    crop_approved: false,
    timing_locked: false,
    voice_track_id: null,
    text_overrides: {},
    included_scene_ids: [],
    protected_scene_ids: [],
    burn_in_captions: false,
    frame_rate: { num: "30", den: "1" },
    color_space: "rec709",
    container: "mp4",
    adaptation_notes: [],
  };
}

function RetainedProfileCopyReview({ copy }: { copy: RetainedProfileMetadataCopy }) {
  const [open, setOpen] = useState(false), [limit, setLimit] = useState(20);
  const [error, setError] = useState<string | null>(null);
  const fields = Object.entries(copy.draft?.edits ?? {});
  const previewLimit = 16_384;
  return <details data-retained-profile-id={copy.profileId} data-retained-origin={copy.source}
    onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><DisclosureChevron />{copy.source === "window" ? "Window input" : "Recovery copy"} for profile {copy.profileId.slice(0, 8)}
      {copy.draft ? " (r" + copy.draft.revision + ", " + fields.length + " fields)" : " (unreadable original retained)"}</summary>
    {open && <>
      <p className="production-help">Removed profile {copy.profileId}. This snapshot is separate from the saved Project.</p>
      {copy.warning && <p className="portable-message error" role="status">{copy.warning}</p>}
      {copy.draft?.awaiting && <p className="portable-message error" role="status">This copy contains unconfirmed submitted input. It does not prove a save or authorize a retry.</p>}
      {copy.draft ? <div style={{ display: "grid", gap: 12 }}>
        {fields.slice(0, limit).map(([field, edit]) => {
          const label = field.replaceAll("_", " ");
          const sent = copy.draft?.awaiting?.fields[field];
          return <div key={field}>
            <label style={{ display: "grid", gap: 5 }}>
              <span className="field-label">{label} (retained input)</span>
              <textarea aria-label={label + " retained input"} readOnly rows={2} value={edit.value.slice(0, previewLimit)}
                style={{ resize: "vertical", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }} />
            </label>
            {edit.value.length > previewLimit && <p className="production-help">Showing the first {previewLimit.toLocaleString()} characters. The download contains the complete input.</p>}
            <details><summary><DisclosureChevron />Saved value before editing{sent ? " and submitted input" : ""}</summary>
              <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>Saved before: {edit.base.slice(0, previewLimit)}</p>
              {sent && <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>Input sent: {sent.raw.slice(0, previewLimit)}</p>}
            </details>
          </div>;
        })}
        {fields.length > limit && <Button className="button" onClick={() => setLimit(value => value + 20)}>Show more retained fields</Button>}
      </div> : <>
        <p className="portable-message error">The recovery format could not be read. The original bytes remain available as a snapshot; they cannot be applied as profile settings.</p>
        <textarea aria-label="Unreadable retained profile copy" readOnly rows={4} value={copy.raw.slice(0, previewLimit)}
          style={{ resize: "vertical", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }} />
        {copy.raw.length > previewLimit && <p className="production-help">Showing the first {previewLimit.toLocaleString()} characters. The download contains the complete original copy.</p>}
      </>}
      <Button className="button" onClick={() => {
        try {
          const url = URL.createObjectURL(new Blob([copy.raw], { type: "application/json" }));
          const anchor = document.createElement("a");
          anchor.href = url; anchor.download = "motionwright-profile-recovery-" + copy.profileId + "-" + copy.source + ".json";
          anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 0);
          setError(null);
        } catch (failure) { setError("The retained snapshot could not be downloaded: " + String(failure)); }
      }}>Download retained profile copy</Button>
      {error && <p className="portable-message error" role="alert">{error}</p>}
    </>}
  </details>;
}

function RetainedProfileDrafts({ project }: { project: Project }) {
  const [epoch, setEpoch] = useState(0), [limit, setLimit] = useState(12);
  const view = useMemo(() => retainedProfileMetadataCopies(project), [project, epoch]);
  useEffect(() => {
    const refresh = () => setEpoch(value => value + 1);
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);
  if (!view.copies.length && !view.warning) return null;
  return <section className="caption-export-panel" aria-label="Retained output profile drafts">
    <header><div><strong>Retained output profile drafts</strong>
      <span>Input from removed profiles remains available for review. A matching profile must be restored before its input can be edited or saved.</span></div></header>
    <p className="production-help">Only this project generation and branch are shown. Download preserves the exact snapshot displayed here. It does not recreate a profile or start production.</p>
    {view.warning && <p className="portable-message error" role="alert">{view.warning}</p>}
    <Button className="button" onClick={() => setEpoch(value => value + 1)}>Refresh retained profile copies</Button>
    {view.copies.slice(0, limit).map(copy => <RetainedProfileCopyReview key={copy.source + ":" + copy.key} copy={copy} />)}
    {view.copies.length > limit && <Button className="button" onClick={() => setLimit(value => value + 12)}>Show more retained profile drafts</Button>}
  </section>;
}

function DeliveryTextRow({ nodeName, sceneName, sourceText, value, retained, localized, setValue }: {
  nodeName: string;
  sceneName: string;
  sourceText: string | null | undefined;
  value: string;
  retained: ProtectedDeliveryText | null;
  localized: boolean;
  setValue: (value: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const hasOverride = editing || value !== "";
  const showEditor = localized || hasOverride;
  const canToggleSource = !localized && (!retained || hasOverride);
  const canRetainExactText = retained && value !== retained.value;
  const scope = nodeName + " in " + sceneName;

  return (
    <div className={"delivery-text-entry" + (showEditor ? " has-editor" : "")}>
      <div className="delivery-text-copy">
        <strong>{nodeName} ({sceneName})</strong>
        <small className="delivery-source-text">{sourceText || "No source text"}</small>
        {retained && <small>{retained.reason}</small>}
      </div>
      {showEditor && (
        <textarea rows={3} value={value} readOnly={!!retained} autoFocus={editing}
          aria-label={"Delivery text for " + scope}
          aria-required={localized || undefined}
          placeholder={localized ? "Enter a translation" : undefined}
          onChange={event => {
            setEditing(true);
            setValue(event.target.value);
          }} />
      )}
      {(canToggleSource || canRetainExactText) && <div className="delivery-text-actions">
        {canRetainExactText && <Button className="button"
          aria-label={"Retain exact source text for " + scope}
          onClick={() => setValue(retained.value)}>Retain exact source text</Button>}
        {canToggleSource && <Button className="button"
          aria-label={(hasOverride ? "Use source text for " : "Customize source text for ") + scope}
          onClick={() => {
            setEditing(!hasOverride);
            setValue(hasOverride ? "" : sourceText ?? "");
          }}>{hasOverride ? "Use source text" : "Customize source text"}</Button>}
      </div>}
    </div>
  );
}

export interface DeliveryFrameRateEntry {
  profileId: string;
  onReturn: () => void;
}

export default function DeliveryProfiles({
  navigationHost,
  previewHost,
  compactProfiles,
  useProfileRail,
  project,
  scene,
  playhead,
  onOpenCanvas,
  onAddScene,
  onReviewFilmTiming,
  renderResume,
  savedRenderResume,
  onConfigureRuntime,
  onReturnToNativeInspection,
  onReturnToJobs,
  onReturnToReview,
  onInspectDeliveryJobs,
  framingResume,
  captionResume,
  audioTargetsEntry,
  frameRateEntry,
  rememberedProfileId,
  onSelectProfile,
  commit,
  commitRecipe,
  desktopMode,
  renderEvidence,
  onRenderEvidence,
  avEvidence,
  onAvEvidence,
  multiAvEvidence,
  onMultiAvEvidence,
  exportEvidence,
  onExportEvidence,
  onOpenAudio,
  currentProjectState,
}: {
  navigationHost?: HTMLElement | null;
  previewHost?: HTMLElement | null;
  compactProfiles?: boolean;
  useProfileRail?: boolean;
  project: Project;
  scene: Project["scenes"][number] | null;
  playhead: number;
  onOpenCanvas: OpenDeliveryCanvas;
  onAddScene?: () => void;
  onReviewFilmTiming?: (target: DeliveryFilmTimingTarget) => void;
  renderResume?: DeliveryRenderResume;
  savedRenderResume?: DeliverySavedRenderResume;
  onConfigureRuntime?: OpenDeliveryRuntimeSetup;
  onReturnToNativeInspection?: () => void;
  onReturnToJobs?: () => void;
  onReturnToReview?: () => void;
  onInspectDeliveryJobs?: (profileId: string, motionRequestId?: string, returnProfileId?: string) => void;
  framingResume?: DeliveryFramingResume;
  captionResume?: DeliveryCaptionResume;
  audioTargetsEntry?: DeliveryAudioTargetsEntry;
  frameRateEntry?: DeliveryFrameRateEntry;
  rememberedProfileId?: string;
  onSelectProfile?: (profileId: string) => void;
  commit: Commit;
  commitRecipe: (change: Change) => Promise<Project>;
  desktopMode: boolean;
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
  const [nativeInputSerial, setNativeInputSerial] = useState(0);
  const [sceneCutOpen, setSceneCutOpen] = useState(false);
  const nativeInputSerialRef = useRef(0);
  const noteNativeInput = useCallback(() => {
    const next = ++nativeInputSerialRef.current;
    setNativeInputSerial(next);
  }, []);
  const [selectedId, setSelectedIdValue] = useState(() =>
    project.deliverables.find(profile => profile.id === (frameRateEntry?.profileId ?? audioTargetsEntry?.profileId ?? savedRenderResume?.profileId ?? renderResume?.profileId
      ?? framingResume?.selection.profileId ?? captionResume?.target.profileId))?.id
      ?? project.deliverables.find(profile => profile.id === rememberedProfileId)?.id
      ?? project.deliverables.find(profile => profile.id === renderEvidence?.deliverable_id)?.id
      ?? project.deliverables[0]?.id ?? "");
  const setSelectedId = useCallback((id: string) => {
    noteNativeInput();
    setSelectedIdValue(id);
    onSelectProfile?.(id);
  }, [noteNativeInput, onSelectProfile]);
  const selected = project.deliverables.find((profile) => profile.id === selectedId) ?? project.deliverables[0] ?? null;
  const [showProfileActions, setShowProfileActions] = useState(false);
  const [showProfilePicker, setShowProfilePicker] = useState(false);
  const compactProfilePicker = Boolean(previewHost && compactProfiles && selected);
  const profilesInPreview = Boolean(previewHost && selected && (compactProfiles || useProfileRail));
  const profilePickerId = useId();
  const profilePickerLauncher = useRef<HTMLButtonElement>(null);
  const profileSelectorRef = useRef<HTMLElement>(null);
  const closeProfilePicker = () => {
    setShowProfilePicker(false);
    setShowProfileActions(false);
    profilePickerLauncher.current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    if (!compactProfilePicker) setShowProfilePicker(false);
    else if (showProfilePicker) {
      profileSelectorRef.current?.querySelector<HTMLElement>('button[data-profile-id][aria-pressed="true"]')?.focus();
    }
  }, [compactProfilePicker, showProfilePicker]);
  useEffect(() => {
    if (!showProfilePicker || !previewHost) return;
    const ownerDocument = previewHost.ownerDocument;
    const dismiss = (event: Event) => {
      if (!(event.target instanceof Node) || previewHost.contains(event.target)) return;
      const focus = ownerDocument.activeElement;
      if (event.type === "click" && (focus === ownerDocument.body || profileSelectorRef.current?.contains(focus))) {
        profilePickerLauncher.current?.focus({ preventScroll: true });
      }
      setShowProfilePicker(false);
      setShowProfileActions(false);
    };
    ownerDocument.addEventListener("focusin", dismiss);
    ownerDocument.addEventListener("click", dismiss);
    return () => {
      ownerDocument.removeEventListener("focusin", dismiss);
      ownerDocument.removeEventListener("click", dismiss);
    };
  }, [previewHost, showProfilePicker]);
  const [profileCreationFocus, setProfileCreationFocus] = useState<{
    profileId: string; launcher: HTMLButtonElement; allowBody: boolean;
  } | null>(null);
  const manageProfiles = useRef<HTMLButtonElement>(null);
  const profileNameInput = useRef<HTMLInputElement>(null);
  const profileActionsId = useId();
  const profileCreationAlertId = useId();
  const profileCreationAlert = useRef<HTMLDivElement>(null);
  const profileActionLauncher = useRef<HTMLButtonElement | null>(null);
  const profileDraft = useProfileMetadataDraft(project, selected?.id ?? "", commitRecipe, currentProjectState);
  const draft = profileDraft.profile;
  const customCut = profileDraft.values.cut_mode === "custom";
  const emptyCustomCut = customCut && draft?.included_scene_ids.length === 0;
  // An unsaved custom cut keeps its scene list open, so pending choices stay in view.
  const cutEdited = "included_scene_ids" in profileDraft.edits || "cut_mode" in profileDraft.edits;
  const setCut = (mode: "full" | "custom", ids: string[]) => {
    noteNativeInput();
    profileDraft.setFields({ included_scene_ids: JSON.stringify(ids), cut_mode: mode });
  };
  const setDraft = (value: DeliverableProfile) => {
    noteNativeInput();
    profileDraft.setPreview(value);
  };
  const setProfileField = (field: string, value: string) => {
    noteNativeInput();
    profileDraft.set(field, value);
  };
  const [sidecarPath, setSidecarPath] = useState("");
  const [otioPath, setOtioPath] = useState("");
  const [masterDeliveryPath, setMasterDeliveryPath] = useState("");
  const [includeMediaIntegrity, setIncludeMediaIntegrity] = useState(false);
  const [verifyManifestPath, setVerifyManifestPath] = useState("");
  const [trustedMediaSha256, setTrustedMediaSha256] = useState("");
  const [verifiedMedia, setVerifiedMedia] = useState<PortableMediaVerification | null>(null);
  const [showNativeAvReview, setShowNativeAvReview] = useState(false);
  const [, refreshRetainedReviews] = useState(0);
  useEffect(() => retainedNativeAvReviewSelections.subscribe(() => refreshRetainedReviews(value => value + 1)), []);
  const [otioLosses, setOtioLosses] = useState<string[]>([]);
  const savedFont = useMemo(() => {
    if (!selected) return { family: null, error: null };
    try {
      return { family: savedNativeFilmFontFamily(project, selected.id), error: null };
    } catch (failure) {
      return { family: null, error: failure instanceof Error ? failure.message : "The saved Film font could not be checked." };
    }
  }, [project, selected?.id]);
  const fontFamily = savedFont.family;
  const fontError = savedFont.error;
  const monoFontFamily = "IBM Plex Mono";
  const emptyCut = project.scenes.length === 0;
  const firstComposition = project.scenes.length === 1 && project.scenes[0].renderer === "motion-canvas"
    && project.scenes[0].nodes.length === 0 ? project.scenes[0] : null;
  const freshEmptyCut = emptyCut && project.revision === 0;
  const filmDraft = useDeliveryRecipeDraft(project, selected?.id ?? "", "film", commitRecipe);
  const targetsDraft = useDeliveryRecipeDraft(project, selected?.id ?? "", "targets", commitRecipe);
  const dissolveDraft = useDeliveryRecipeDraft(project, selected?.id ?? "", "dissolve", commitRecipe);
  const dissolveCut = useMemo(() => selected ? mltDissolveCut(project, selected) : [], [project, selected]);
  const visibleEvidence = renderEvidence?.generation === project.generation
    && renderEvidence.deliverable_id === selected?.id ? renderEvidence : null;
  const [busy, setBusy] = useState<"save" | "remove" | "caption" | "otio" | "render" | "preflight" | "multi-source" | "recheck-render" | "master" | "multi-master" | "export-master" | "verify-media" | "recover-capture" | "continue-capture" | "hybrid-preflight" | "hybrid-render" | "new" | null>(null);
  const projectionDetailId = useId();
  const filmCheckButton = useRef<HTMLButtonElement>(null);
  const emptyCutAction = useRef<HTMLButtonElement>(null);
  const sceneSetupHeading = useRef<HTMLHeadingElement>(null);
  const saveSceneSetup = useRef<HTMLButtonElement>(null);
  const sceneSetupOrigin = useRef<string | null>(null);
  const [sceneSetupReturn, setSceneSetupReturn] = useState<{
    receipt: Project; scope: string; launcher: HTMLButtonElement;
  } | null>(null);
  const sceneSetupScope = JSON.stringify([project.id, project.generation, project.active_branch, selected?.id]);
  const [filmProfileReviewScope, setFilmProfileReviewScope] = useState<string | null>(null);
  const filmProfileReviewHint = useId();
  const reviewingFilmProfile = filmProfileReviewScope === sceneSetupScope;
  useEffect(() => {
    if (filmProfileReviewScope && !reviewingFilmProfile) setFilmProfileReviewScope(null);
  }, [filmProfileReviewScope, reviewingFilmProfile]);
  const [preflight, setPreflight] = useState<FilmPreflightSnapshot | null>(renderResume?.filmTiming?.checks?.preflight ?? null);
  const [returnedRenderedLimit, setReturnedRenderedLimit] = useState<RenderedTimingLimit | null>(
    renderResume?.filmTiming?.checks?.renderedLimit ?? null);
  const [filmTimingRecheck, setFilmTimingRecheck] = useState<FilmRecheck | null>(() => renderResume?.filmTiming?.checks === null
    ? { stage: renderResume.filmTiming.stage, profileId: renderResume.profileId, source: project } : null);
  const [multiSource, setMultiSource] = useState<{ key: string; result: SourceManifestResult } | null>(null);
  const multiSourceGuard = useRef(createNativeAvReadGuard());
  const multiSourceCheck = useRef<HTMLButtonElement>(null);
  const multiSourceFeedback = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<{ action: NonNullable<typeof busy>; key: string; message: string } | null>(null);
  const [runtimeObservation, setRuntimeObservation] = useState<ScopedRuntimeObservation | null>(null);
  const [runtimeProbeBusy, setRuntimeProbeBusy] = useState(desktopMode && !freshEmptyCut);
  const [runtimeProbeSerial, setRuntimeProbeSerial] = useState(0);
  const [hybridSource,setHybridSource]=useState<{key:string;report:HybridSourcePreflight}|null>(null);

  // Read-only CLI version/digest observation scoped to the exact creative
  // revision. It neither contacts a rendering provider nor grants execution.
  useEffect(() => {
    let active = true;
    const scope = firstRenderRuntimeScope(project);
    setRuntimeObservation(null);
    setRuntimeProbeBusy(desktopMode && !freshEmptyCut);
    if (desktopMode && !freshEmptyCut) {
      void productionRuntimeCompatibility(project)
        .then((value) => { if (active) setRuntimeObservation({ scope, value }); })
        .catch(() => { if (active) setRuntimeObservation(null); })
        .finally(() => { if (active) setRuntimeProbeBusy(false); });
    }
    return () => { active = false; };
  }, [project.id, project.generation, project.active_branch, project.revision, desktopMode, freshEmptyCut, runtimeProbeSerial]);

  useEffect(() => {
    if (selected && selected.id !== selectedId && busy !== "new") setSelectedId(selected.id);
  }, [busy, selected, selectedId, setSelectedId]);

  useEffect(() => {
    setSidecarPath("");
    setOtioLosses([]);
  }, [project.id, project.generation, project.active_branch, project.revision, selectedId]);

  const motionScenes = useMemo(() => {
    const selectedSceneIds = selected?.included_scene_ids ?? [];
    const included = selectedSceneIds.length > 0 ? new Set(selectedSceneIds) : null;
    return project.scenes.filter(
      (scene) => scene.renderer === "motion-canvas" && (!included || included.has(scene.id)),
    );
  }, [project.scenes, selected]);

  const mixedRendererCut = useMemo(() => {
    const included = selected?.included_scene_ids ?? [];
    const scenes = project.scenes.filter(scene => included.length === 0 || included.includes(scene.id));
    return scenes.some(scene => scene.renderer === "motion-canvas")
      && scenes.some(scene => scene.renderer !== "motion-canvas");
  }, [project.scenes, selected]);

  const textNodes = useMemo(() => {
    const selectedSceneIds = draft?.included_scene_ids ?? [];
    const included = customCut ? new Set(selectedSceneIds) : null;
    return project.scenes
      .filter((scene) => !included || included.has(scene.id))
      .flatMap((scene) =>
        scene.nodes
          .filter((node) => node.kind === "text")
          .map((node) => ({ scene, node })),
      );
  }, [draft?.included_scene_ids, project.scenes, customCut]);

  const protectedCopyConflict = draft ? deliveryTextSourceConflict(project,draft) : null;
  const profileTranscript = useMemo(
    () => draft?.voice_track_id
      ? project.audio.transcript.filter((segment) => segment.voice_track_id === draft.voice_track_id)
      : project.audio.transcript,
    [draft?.voice_track_id, project.audio.transcript],
  );
  const transcriptTrackCount = useMemo(
    () => new Set(profileTranscript.map((segment) => segment.voice_track_id)).size,
    [profileTranscript],
  );
  const unknownTimings = useMemo(
    () => profileTranscript.filter((segment) => segment.alignment.kind === "unknown").length,
    [profileTranscript],
  );
  const captionReport = useMemo(() => {
    try { return draft ? inspectCaptionReadability(project, draft) : null; }
    catch { return null; }
  }, [project, draft]);
  const captionStyleIssue = draft?.captions && (captionReport
    ? captionReport.findings.find(finding => finding.code === "EMPHASIS_FORMAT_UNSUPPORTED" || finding.code === "EMPHASIS_SOURCE_CONFLICT")?.detail ?? null
    : profileTranscript.some(segment => (segment.emphasis?.length ?? 0) > 0)
      ? "Caption emphasis cannot be checked against this source clock. Resolve caption timing before exporting." : null);
  const parentProfile = draft?.parent_profile_id
    ? project.deliverables.find((profile) => profile.id === draft.parent_profile_id) ?? null
    : null;
  const localizedVariant = Boolean(draft && parentProfile && draft.language !== parentProfile.language);
  const dirty = profileDraft.dirty;
  const profileDraftBlocked = dirty || emptyCustomCut || profileDraft.awaiting || profileDraft.pending
    || profileDraft.conflicts.length > 0 || profileDraft.recoveryBlocked || profileDraft.sourceBehind;
  const captionReady = Boolean(
    draft?.captions &&
    profileTranscript.length > 0 &&
    unknownTimings === 0 && !captionStyleIssue &&
    (draft.voice_track_id !== null || transcriptTrackCount <= 1),
  );
  const filmDraftBlocked = filmDraft.dirty || filmDraft.awaiting || filmDraft.pending
    || filmDraft.conflicts.length > 0 || filmDraft.recoveryBlocked || filmDraft.sourceBehind;
  const targetsDraftBlocked = targetsDraft.dirty || targetsDraft.awaiting || targetsDraft.pending
    || targetsDraft.conflicts.length > 0 || targetsDraft.recoveryBlocked || targetsDraft.sourceBehind;
  const dissolveDraftBlocked = dissolveDraft.dirty || dissolveDraft.awaiting || dissolveDraft.pending
    || dissolveDraft.conflicts.length > 0 || dissolveDraft.recoveryBlocked || dissolveDraft.sourceBehind;
  const recipeDraftBlocked = filmDraftBlocked || targetsDraftBlocked || dissolveDraftBlocked;
  const missingSavedSceneIntents = motionScenes.filter(scene => firstMissingSceneIntentField(filmDraft.savedValues, scene.id)).length;
  const renderIntentsComplete = motionScenes.length > 0 && missingSavedSceneIntents === 0;
  const filmFields: Record<string, RecipeFieldDescription> = Object.fromEntries(project.scenes.flatMap(scene => {
    const visible = motionScenes.some(item => item.id === scene.id);
    return [
      [scene.id + ":role", { label: scene.name + " narrative role", ...(visible ? { controlId: "film-" + selected?.id + "-" + scene.id + "-role" } : {}) }],
      [scene.id + ":archetype", { label: scene.name + " motion archetype", ...(visible ? { controlId: "film-" + selected?.id + "-" + scene.id + "-archetype" } : {}) }],
    ];
  }));
  const openSceneSetup = () => {
    const heading = sceneSetupHeading.current;
    if (!heading) return;
    sceneSetupOrigin.current = sceneSetupScope;
    const field = motionScenes.map(scene => firstMissingSceneIntentField(filmDraft.values, scene.id))
      .find(candidate => candidate !== null);
    const controlId = field ? filmFields[field]?.controlId : null;
    const control = controlId ? document.getElementById(controlId) as HTMLSelectElement | null : null;
    const save = saveSceneSetup.current;
    const target = control && !control.disabled ? control
      : !field && save?.getAttribute("aria-disabled") === "false" ? save : heading;
    revealDeliverySection(target);
  };
  const nativePaletteReady = useMemo(() => {
    const names = new Set(project.visual_language.palette.map((token) => token.name.toLowerCase()));
    return (names.has("text") || names.has("ink")) &&
      (names.has("background") || names.has("surface"));
  }, [project.visual_language.palette]);
  const renderReady = Boolean(
    desktopMode &&
    selected &&
    !emptyCut &&
    !profileDraftBlocked &&
    !recipeDraftBlocked &&
    renderIntentsComplete &&
    nativePaletteReady &&
    fontFamily !== null &&
    !fontError &&
    monoFontFamily,
  );

  const selectedVoice = project.audio.voice_tracks.find((track) =>
    track.id === selected?.voice_track_id
  ) ?? null;
  const voiceAsset = selectedVoice
    ? project.assets.find((asset) => asset.id === selectedVoice.asset_id) ?? null
    : null;
  const verifiedWavIntent = Boolean(selectedVoice && voiceAsset
    && voiceAsset.content_sha256 === selectedVoice.source_sha256
    && ["audio/wav", "audio/wave", "audio/x-wav"].includes(voiceAsset.media_type)
    && selectedVoice.sample_rate_hz === 48_000 && selectedVoice.channels === 2);
  const currentMotion = visibleEvidence?.revision === project.revision ? visibleEvidence : null;
  const multiSourceToken = currentMotion && currentMotion.segments.length > 1
    ? currentMotion.preview?.find((grant) => (
      grant.segment_id === currentMotion.segments[0].segment_id
    ))?.token ?? null
    : null;
  const multiSourceScope = JSON.stringify([
    project.id, project.generation, project.active_branch, project.revision, selected?.id,
    multiSourceToken, profileDraftBlocked, desktopMode,
  ]);
  const multiSourceKey = multiSourceGuard.current.viewKey(multiSourceScope);
  const latestMultiSourceKey = useRef(multiSourceKey);
  latestMultiSourceKey.current = multiSourceKey;
  const currentMultiSourceResult = multiSource?.key === multiSourceKey ? multiSource.result : null;
  const currentMultiSource = currentMultiSourceResult?.kind === "ready" ? currentMultiSourceResult.report : null;
  useLayoutEffect(() => {
    if (currentMultiSourceResult && document.activeElement === multiSourceCheck.current && multiSourceFeedback.current) {
      const feedback = multiSourceFeedback.current;
      revealDeliverySection(feedback.closest<HTMLElement>(".delivery-multi-source") ?? feedback, feedback);
    }
  }, [currentMultiSourceResult]);
  const masterPreviewToken = currentMotion?.segments.length === 1
    ? currentMotion.preview?.find((handle) =>
      handle.segment_id === currentMotion.segments[0].segment_id)?.token ?? null
    : null;
  const savedVoiceRecipe = selected ? savedDeliveryRecipe(project, selected.id) : null;
  const savedVoiceBinding = savedVoiceRecipe?.original_mix?.voice_cut_sha256 ?? savedVoiceRecipe?.voice_only_cut_sha256;
  const voiceCutReview = useVoiceCutReview(project, selected);
  const voiceDurationSeconds = (savedVoiceRecipe?.original_mix && voiceCutReview.montage || savedVoiceBinding !== undefined)
    ? (voiceCutReview.cut && voiceCutReview.digest && savedVoiceBinding === voiceCutReview.digest
      ? voiceCutReview.cut.outputFrames / 48000 : Number.NaN)
    : selectedVoice
      ? Number(selectedVoice.measured_duration.num) / Number(selectedVoice.measured_duration.den)
      : Number.NaN;
  const motionFrameRate = currentMotion
    ? currentMotion.frame_rate.num / currentMotion.frame_rate.den : Number.NaN;
  const nativeVideoSeconds = currentMotion?.segments.length === 1
    ? currentMotion.segments[0].frame_count / motionFrameRate : Number.NaN;
  const voiceAligned = Number.isFinite(voiceDurationSeconds)
    && Number.isFinite(nativeVideoSeconds)
    && Math.abs(voiceDurationSeconds - nativeVideoSeconds) <= 1 / 48_000;
  const masterProfileSupported = Boolean(selected
    && selected.video_codec === "h264"
    && selected.audio_codec === "aac"
    && selected.audio_sample_rate_hz === 48000
    && selected.color_space === "rec709"
    && selected.container === "mp4");
  const currentAv = avEvidence?.project_resource === "project:" + project.id && avEvidence.generation === project.generation
    && avEvidence.deliverable_id === selected?.id ? avEvidence : null;
  const currentMultiMaster = multiAvEvidence?.project_resource === "project:" + project.id && multiAvEvidence.generation === project.generation
    && multiAvEvidence.deliverable_id === selected?.id ? multiAvEvidence : null;
  useEffect(() => {
    if (!selected) return;
    if (currentAv) retainOriginalMasterSelection(project, selected.id, currentAv);
    if (currentMultiMaster) retainOriginalMasterSelection(project, selected.id, currentMultiMaster);
  }, [project.id, project.generation, project.active_branch, project.revision, selected?.id, currentAv, currentMultiMaster]);
  const multiSourceFrames = currentMotion?.segments.reduce(
    (sum, segment) => sum + segment.frame_count, 0,
  ) ?? 0;
  const multiVideoSeconds = currentMotion?.segments.length && currentMotion.segments.length > 1
    ? multiSourceFrames / motionFrameRate : Number.NaN;
  const multiVoiceAligned = Number.isFinite(voiceDurationSeconds)
    && Number.isFinite(multiVideoSeconds)
    && Math.abs(voiceDurationSeconds - multiVideoSeconds) <= 1 / 48_000;
  const multiMasterReady = Boolean(desktopMode && selected && !profileDraftBlocked && !recipeDraftBlocked
    && verifiedWavIntent && multiVoiceAligned && multiSourceToken
    && currentMultiSource?.within_mlt_observation_budget === true
    && currentMultiSource.total_frames === multiSourceFrames
    && masterProfileSupported);
  // A captioned master may be inspected from a verified SHA-bound owner
  // token, but its decoded production glyphs were NOT attested by the
  // synthetic CI fixture. Never promote a review token to export authority.
  const activeReviewToken = currentMotion?.segments.length && currentMotion.segments.length > 1
    ? currentMultiMaster?.revision === project.revision
      ? currentMultiMaster.export_token : null
    : currentAv?.revision === project.revision ? currentAv.export_token : null;
  const activeExportToken = currentMotion?.segments.length && currentMotion.segments.length > 1
    && (currentMultiMaster?.review_only
      || currentMultiMaster?.evidence_scope === "native-captioned-multisegment-av-review-only-not-decoded-pixel-approved")
    ? null : activeReviewToken;
  const masterArtifact = currentAv?.master.artifact as Record<string, unknown> | undefined;
  const masterDigest = typeof masterArtifact?.sha256 === "string" ? masterArtifact.sha256 : null;
  // A remount may retain only the original read token. It never restores a
  // report/PASS or feeds activeExportToken; Desktop must revalidate every read.
  const retainedReview = selected ? retainedNativeAvReviewSelections.read(project, selected.id) : null;
  const reviewToken = activeReviewToken ?? retainedReview?.exportToken ?? null;
  const reviewingMultiple = Boolean(currentMotion?.segments.length && currentMotion.segments.length > 1);
  const reviewMasterSha256 = activeReviewToken
    ? reviewingMultiple ? currentMultiMaster?.master_sha256 ?? null : masterDigest
    : retainedReview?.masterSha256 ?? null;
  const reviewOnly = activeReviewToken
    ? reviewingMultiple && Boolean(currentMultiMaster?.review_only
      || currentMultiMaster?.evidence_scope === "native-captioned-multisegment-av-review-only-not-decoded-pixel-approved")
    : Boolean(retainedReview?.reviewOnly);
  const currentExport = exportEvidence?.deliverable_id === selected?.id ? exportEvidence : null;
  const previousOutputRevision = Math.max(
    currentExport?.revision ?? -1, currentAv?.revision ?? -1,
    currentMultiMaster?.revision ?? -1, visibleEvidence?.revision ?? -1,
  );
  const outputStatus = currentExport?.revision === project.revision && currentExport.source_current
    ? "MP4 exported"
    : activeReviewToken ? "MP4 ready for review"
      : currentMotion ? "Frames verified"
        : previousOutputRevision >= 0 && previousOutputRevision < project.revision
          ? "Earlier output at r" + previousOutputRevision
          : "No output verified";
  const reviewAvailable = Boolean(desktopMode && selected && !profileDraftBlocked
    && Boolean(reviewToken));
  const exportReady = Boolean(desktopMode && selected && !profileDraftBlocked && !recipeDraftBlocked
    && Boolean(activeExportToken)
    && masterDeliveryPath.trim().toLowerCase().endsWith(".mp4"));
  // One Export button walks the steps in order: render, then mix into an MP4, then save it.
  const exportStep: "render" | "master" | "save" = exportReady || activeExportToken ? "save"
    : currentMotion && !mixedRendererCut ? "master" : "render";
  const exportStepText = exportStep === "save"
    ? exportReady ? "Step 3 of 3. Saves the MP4 to " + masterDeliveryPath.trim() + "." : "Step 3 of 3. Choose where to save the MP4 below."
    : exportStep === "master" ? "Step 2 of 3. Mix picture and sound into one MP4."
      : "Step 1 of 3. Render the scenes of this output.";

  const preflightKey = JSON.stringify([
    project.id,
    project.generation,
    project.active_branch,
    project.revision,
    selected?.id,
    selected?.frame_rate,
    motionScenes.map((scene) => scene.id),
    filmDraft.savedValues,
    fontFamily,
    fontError,
    monoFontFamily,
  ]);
  const motionWaitKey = desktopMode && selected
    ? JSON.stringify([project.id, project.generation, project.active_branch, project.revision, selected.id]) : "";
  const originalRender = useSyncExternalStore(motionRenderWaits.subscribe, () => motionRenderWaits.read(motionWaitKey));
  const checkSavedAttempt = desktopMode && !mixedRendererCut && !freshEmptyCut;
  const [attemptSerial, setAttemptSerial] = useState(0);
  const attemptKey = JSON.stringify([project.id, project.generation, project.active_branch, project.revision, attemptSerial]);
  const [attemptRead, setAttemptRead] = useState<{ key: string; report: NativeProductionAdmission | null } | null>(null);
  const savedAttempt = attemptRead?.key === attemptKey ? attemptRead.report : undefined;
  const savedBlocker = savedAttempt?.blocked;
  const originalAttemptProfile = savedBlocker?.deliverable_id
    ? project.deliverables.find(profile => profile.id === savedBlocker.deliverable_id) : undefined;
  const admissionReady = Boolean(savedAttempt && savedAttempt.blocked === null);
  const blockingRequestId = savedBlocker ? savedBlocker.original_motion_request_id : originalRender?.requestId;
  const blockingProfileId = savedBlocker ? originalAttemptProfile?.id : selected?.id;
  const inspectSavedRenderBlocker = selected && onInspectDeliveryJobs && blockingRequestId && blockingProfileId
    ? { requestId: blockingRequestId, openJobs: () => onInspectDeliveryJobs(blockingProfileId, blockingRequestId, selected.id) }
    : undefined;
  const renderSection = useRef<HTMLElement>(null);
  const dissolveHeading = useRef<HTMLHeadingElement>(null);
  const dissolveBoundaryField = useRef<HTMLSelectElement>(null);
  const dissolveDurationField = useRef<HTMLInputElement>(null);
  const dissolveBlockerAction = useRef<HTMLButtonElement>(null);
  const [dissolveReviewScope, setDissolveReviewScope] = useState<string | null>(null);
  const savedAttemptRetry = useRef<HTMLButtonElement>(null);
  const nativeRenderButton = useRef<HTMLButtonElement>(null);
  const openOriginalRender = useRef<HTMLButtonElement>(null);
  const recheckOriginal = useRef<HTMLButtonElement>(null);
  const restoreSavedAttemptFocus = useRef<{ origin: "recheck" | "render"; key: string; launcher?: Element | null } | null>(null);
  useEffect(() => {
    if (!checkSavedAttempt) return;
    let current = true;
    void readNativeProductionAdmission(project).then(
      report => { if (current) setAttemptRead({ key: attemptKey, report }); },
      () => { if (current) setAttemptRead({ key: attemptKey, report: null }); },
    );
    return () => { current = false; };
  }, [checkSavedAttempt, project, attemptKey]);
  useLayoutEffect(() => {
    const focusRequest = restoreSavedAttemptFocus.current;
    if (!focusRequest) return;
    if (focusRequest.key !== motionWaitKey) {
      restoreSavedAttemptFocus.current = null;
      return;
    }
    if (savedAttempt === undefined && !originalRender) return;
    const { origin } = focusRequest;
    restoreSavedAttemptFocus.current = null;
    const launcher = focusRequest.launcher ?? (origin === "render" ? nativeRenderButton.current : savedAttemptRetry.current);
    if (document.activeElement !== document.body && document.activeElement !== launcher) return;
    const recovery = origin === "render" ? openOriginalRender.current ?? recheckOriginal.current : null;
    const destination = recovery ?? (admissionReady
      ? [nativeRenderButton.current, filmCheckButton.current].find(button => button && !button.disabled)
        ?? renderSection.current
      : savedAttemptRetry.current);
    if (destination) {
      const notice = origin === "render" ? destination.closest<HTMLElement>(".delivery-render-unconfirmed") : null;
      revealDeliverySection(notice ?? destination, destination);
    }
  }, [savedAttempt, admissionReady, originalRender, motionWaitKey]);
  const [motionWaitFeedback, setMotionWaitFeedback] = useState<{ key: string; message: string; focus: boolean } | null>(null);
  const motionWaitResult = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (motionWaitFeedback?.key === motionWaitKey && motionWaitFeedback.focus) motionWaitResult.current?.focus();
  }, [motionWaitFeedback, motionWaitKey]);
  const renderError = error?.action === "render" && error.key === preflightKey ? error.message : null;
  const verifyMediaError = error?.action === "verify-media" ? error.message : null;
  const continuationError = error?.action === "continue-capture" && error.key === preflightKey ? error.message : null;
  const currentPreflight = !fontError && !recipeDraftBlocked && preflight?.key === preflightKey ? preflight.report : null;
  const filmTimingRecheckStage = !currentPreflight && filmTimingRecheck
    && filmTimingRecheck.profileId === selected?.id && sameProjectRevision(project, filmTimingRecheck.source)
    ? filmTimingRecheck.stage : null;
  const variantFilmRecheck = filmTimingRecheckStage && filmTimingRecheck?.afterVariantSave;
  const repairTarget = currentPreflight?.verdict === "unsupported" ? currentPreflight.repair_target : null;
  const repairScene = repairTarget && motionScenes.find(scene => scene.id === repairTarget.scene_id);
  const repairLayer = repairScene && repairTarget && repairScene.nodes.find(node => node.id === repairTarget.node_id);
  const repairCause = repairLayer ? repairTarget?.cause : undefined;
  const opacityKeyTime = repairCause?.kind === "opacity_key" ? repairCause.at : null;
  const repairOpacityKey = findPartialOpacityKey(repairLayer, opacityKeyTime);
  const repairReason = repairCause?.kind === "safe_area" ? "This layer extends outside the output profile's safe area."
    : repairOpacityKey ? "Film requires 0% or 100% at opacity keyframes."
    : !repairLayer ? "Review the output profile and scene framing, then check again." : null;
  const restoredLimit = multiSourceToken && returnedRenderedLimit?.scope === multiSourceScope ? returnedRenderedLimit : null;
  const mltReport = currentMultiSource ?? restoredLimit ?? currentPreflight;
  const mltObservationBlocked = !mixedRendererCut && masterProfileSupported && mltReport?.within_mlt_observation_budget === false;
  const masterReady = Boolean(desktopMode && selected && !profileDraftBlocked && !recipeDraftBlocked
    && verifiedWavIntent && voiceAligned && masterPreviewToken && masterProfileSupported && !mltObservationBlocked);
  const mltFrameLimit = mltReport?.mlt_observation_frame_limit;
  const mltLimitMessage = mltReport && typeof mltFrameLimit === "number" && Number.isSafeInteger(mltFrameLimit)
    && mltFrameLimit > 0 && mltReport.total_frames > mltFrameLimit
    ? "This cut needs " + mltReport.total_frames.toLocaleString("en-US")
      + " frames. The render engine can verify up to " + mltFrameLimit.toLocaleString("en-US") + " at this resolution."
    : "This cut is longer than the render engine can verify at this resolution.";
  const matchingProjection = !currentPreflight || (currentPreflight.verdict === "projection_ready"
    && currentPreflight.within_mlt_observation_budget === false && currentPreflight.total_frames === mltReport?.total_frames
    && currentPreflight.mlt_observation_frame_limit === mltFrameLimit);
  const timingCandidate = selected && mltObservationBlocked && mltReport && typeof mltFrameLimit === "number"
    && matchingProjection && !profileDraftBlocked && !filmDraftBlocked
    ? filmTimingCandidate(project, motionScenes, selected, mltReport.total_frames, mltFrameLimit) : null;
  const [cutReview, setCutReview] = useState<CutReviewReturn | null>(null);
  const activeCutReview = cutReview?.scope === preflightKey ? cutReview : null;
  const cutBound = activeCutReview?.bound;
  const matchesSavedFrameSettings = Boolean(selected &&
    profileDraft.values.width === String(selected.width) &&
    profileDraft.values.height === String(selected.height) &&
    profileDraft.values.frame_rate === selected.frame_rate.num + "/" + selected.frame_rate.den);
  const reviewRate = cutBound && matchesSavedFrameSettings && selected && validEditorRate(selected.frame_rate)
    ? { num: BigInt(selected.frame_rate.num), den: BigInt(selected.frame_rate.den) } : null;
  const draftCutChanged = Boolean(profileDraft.edits.cut_mode || profileDraft.edits.included_scene_ids);
  const draftCutFrames = cutBound && draft && matchesSavedFrameSettings && draftCutChanged
    ? exactDraftCutFrames(project, draft, customCut) : null;
  const draftCutStatus = !matchesSavedFrameSettings
    ? "Use the saved dimensions and frame rate to compare with this limit."
    : !draftCutChanged ? "Change the scene selection to preview its frame count."
    : draftCutFrames === null ? "Choose Motion Canvas scenes with durations on exact frame boundaries."
    : cutBound && draftCutFrames > cutBound.frameLimit ? "Draft exceeds the recorded frame limit."
    : "Draft is within the recorded frame limit. Save and recheck Film.";
  const reviewCutLink = (stage: CutReviewReturn["stage"]) => (
    <a className="delivery-cut-link" href="#delivery-variant-content"
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        jumpToDeliverySection(event);
        if (!event.defaultPrevented) return;
        const savedFrames = mltReport?.total_frames;
        const bound = typeof savedFrames === "number" && Number.isSafeInteger(savedFrames)
          && typeof mltFrameLimit === "number" && Number.isSafeInteger(mltFrameLimit)
          && mltFrameLimit > 0 && savedFrames > mltFrameLimit
          ? { savedFrames, frameLimit: mltFrameLimit } : null;
        setCutReview({ scope: preflightKey, stage, launcher: event.currentTarget, bound });
      }}>Review variant cut</a>
  );
  const reviewFilmTiming = (stage: FilmLimitStage) => (
    timingCandidate && selected && onReviewFilmTiming
      ? <Button size="compact" id={stage + "-review-timing"} className="button compact"
          onClick={() => onReviewFilmTiming({
            stage, sceneId: timingCandidate.scene.id, profileId: selected.id,
            checks: {
              preflight: currentPreflight ? preflight : null,
              renderedLimit: currentMultiSource?.within_mlt_observation_budget === false && typeof mltFrameLimit === "number"
                ? { scope: multiSourceScope, total_frames: currentMultiSource.total_frames,
                  mlt_observation_frame_limit: mltFrameLimit, within_mlt_observation_budget: false } : restoredLimit,
            },
          })}>
          {filmTimingText.action}
        </Button>
      : reviewCutLink(stage)
  );
  const filmLimitNotice = (stage: FilmLimitStage) => (
    <div className="film-limit-notice" id={stage + "-limit"} tabIndex={-1} aria-labelledby={stage + "-limit-title"}>
      <h3 id={stage + "-limit-title"}>{filmTimingText.heading}</h3>
      {selected && mltReport && typeof mltFrameLimit === "number" && Number.isSafeInteger(mltFrameLimit) && mltFrameLimit > 0
        ? <dl className="film-limit-metrics">
            <div><dt>{filmTimingText.cut}</dt><dd>{filmTimingText.frames(mltReport.total_frames)}</dd></div>
            <div><dt>{filmTimingText.limit}</dt><dd>{filmTimingText.frames(mltFrameLimit)}</dd></div>
            <div><dt>{filmTimingText.resolution}</dt><dd>{selected.width} × {selected.height}</dd></div>
          </dl>
        : <p>{mltLimitMessage}</p>}
      {currentMultiSource || restoredLimit ? <p>{currentMultiSource
        ? filmTimingText.renderedCapacity : filmTimingText.retainedCapacity}</p> : null}
      {timingCandidate && <>
        <p>{filmTimingText.fullScenesTooLong}</p>
        <dl><div><dt>{filmTimingText.shortest}</dt><dd><bdi>{timingCandidate.scene.name}</bdi> {filmTimingText.frames(timingCandidate.frames)}</dd></div></dl>
      </>}
      {reviewFilmTiming(stage)}
    </div>
  );
  const returnFromCutReview = () => {
    if (!activeCutReview) return;
    const { launcher, stage } = activeCutReview;
    const target = launcher.isConnected ? launcher : document.getElementById(stage);
    if (target && revealDeliverySection(target)) {
      window.history.replaceState(window.history.state, "", "#" + stage);
    }
  };
  const openDissolveReview = () => {
    const heading = dissolveHeading.current;
    if (!heading || !selected) return;
    const directEdit = !dissolveDraft.awaiting && !dissolveDraft.pending && !dissolveDraft.recoveryBlocked
      && !dissolveDraft.sourceBehind && !dissolveDraft.conflicts.length;
    const duration = dissolveDurationField.current;
    const boundary = dissolveBoundaryField.current;
    const preferred = dissolveDraft.edits.duration_frames && duration && !duration.disabled ? duration : boundary;
    const target = directEdit && preferred && !preferred.disabled ? preferred : heading;
    if (!revealDeliverySection(heading, target)) return;
    setDissolveReviewScope(sceneSetupScope);
  };
  const returnFromDissolveReview = () => {
    const section = renderSection.current;
    if (!section) return;
    const film = filmCheckButton.current;
    const target = dissolveBlockerAction.current ??
      (film && !film.disabled && film.getAttribute("aria-disabled") !== "true" ? film : section.querySelector("h2") ?? section);
    revealDeliverySection(section, target);
    setDissolveReviewScope(null);
  };
  const goToFilmCheck = (event: MouseEvent<HTMLAnchorElement>) => {
    jumpToDeliverySection(event);
    if (!event.defaultPrevented) return;
    const section = renderSection.current;
    const dissolveAction = dissolveBlockerAction.current;
    const check = filmCheckButton.current;
    const recovery = originalRender ? openOriginalRender.current ?? recheckOriginal.current
      : savedBlocker ? openOriginalRender.current ?? savedAttemptRetry.current : null;
    if (dissolveAction && section) revealDeliverySection(section, dissolveAction);
    else if (recovery && recovery.getAttribute("aria-disabled") !== "true") revealDeliverySection(recovery);
    else if (section && emptyCutAction.current) revealDeliverySection(section, emptyCutAction.current);
    else if (check && !check.disabled && check.getAttribute("aria-disabled") !== "true") revealDeliverySection(check);
    else if (reviewingFilmProfile && section) revealDeliverySection(section, section.querySelector("h2") ?? section);
    if (reviewingFilmProfile) setFilmProfileReviewScope(null);
  };
  const jumpToDeliveryStage = (event: MouseEvent<HTMLAnchorElement>, id: string) => {
    if ((reviewingFilmProfile || emptyCut) && id === "delivery-render") {
      goToFilmCheck(event);
      return;
    }
    jumpToDeliverySection(event);
    if (reviewingFilmProfile && id !== "delivery-profile-settings" && event.defaultPrevented) setFilmProfileReviewScope(null);
  };
  const currentHybridSource = !profileDraftBlocked && !recipeDraftBlocked
    && hybridSource?.key === preflightKey ? hybridSource.report : null;
  const hybridAttemptKey = mixedRendererCut && selected ? hybridDeliveryAttemptKey(project, selected.id) : null;
  const currentHybridAttempt = useSyncExternalStore(hybridDeliveryAttempts.subscribe,
    () => hybridDeliveryAttempts.read(hybridAttemptKey));
  const [receiptReview, setReceiptReview] = useState<{ key: string; status: HybridReceiptReview }>();
  const [receiptReviewRequest, setReceiptReviewRequest] = useState(0);
  const hybridReceiptReview = desktopMode && hybridAttemptKey
    ? receiptReview?.key === hybridAttemptKey ? receiptReview.status : "checking"
    : null;
  useEffect(() => {
    if (!desktopMode || !hybridAttemptKey || !selected) return;
    let active = true;
    setReceiptReview({ key: hybridAttemptKey, status: "checking" });
    void readOriginalHybridReceipt(project, selected.id).then(
      pending => {
        if (active) setReceiptReview({ key: hybridAttemptKey, status: pending ? "unresolved" : "clear" });
      },
      () => {
        if (active) setReceiptReview({ key: hybridAttemptKey, status: "unavailable" });
      },
    );
    return () => { active = false; };
  }, [desktopMode, hybridAttemptKey, receiptReviewRequest]);
  const profileCreationError = error?.action === "new" ? error.message : null;
  useLayoutEffect(() => {
    if (profileCreationError && document.activeElement === profileActionLauncher.current) {
      profileCreationAlert.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [profileCreationError]);
  const deliveryError = error?.action === "new" || error?.action === "render" || error?.action === "verify-media" || error?.action === "continue-capture"
    || (error?.action === "hybrid-render" && currentHybridAttempt?.status === "stopped") ? null : error?.message;
  const runtimeIssue = nativeRuntimeObservationIssue(project, runtimeObservation);
  const canCheckHybridSources = renderReady && mixedRendererCut && hybridReceiptReview === "clear"
    && !runtimeProbeBusy && runtimeIssue === null;
  const hybridRuntimeIssue = hybridReceiptReview === "clear" && !currentHybridAttempt && !runtimeProbeBusy
    ? runtimeIssue : null;
  const liveFilm = useRef({ key: preflightKey, ready: renderReady, mounted: true });
  liveFilm.current.key = preflightKey;
  liveFilm.current.ready = renderReady;
  useEffect(() => {
    liveFilm.current.mounted = true;
    return () => { liveFilm.current.mounted = false; };
  }, []);
  type NativeAction = "render" | "hybrid" | "master" | "multi-master" | "export";
  const nativeActionKeys: Record<NativeAction, string> = {
    render: preflightKey,
    hybrid: JSON.stringify([preflightKey,currentHybridSource?.project_sha256,currentHybridSource?.source_audio_sha256]),
    master: JSON.stringify([selectedVoice?.id, masterPreviewToken]),
    "multi-master": JSON.stringify([selectedVoice?.id, multiSourceToken, multiSourceKey, currentMultiSource?.total_frames]),
    export: JSON.stringify([activeExportToken, masterDeliveryPath, includeMediaIntegrity]),
  };
  const nativeReadiness: Record<NativeAction, boolean> = {
    render: renderReady,
    hybrid: canCheckHybridSources && Boolean(currentHybridSource),
    master: masterReady, "multi-master": multiMasterReady, export: exportReady,
  };
  const liveNative = useRef({
    project, profileId: selected?.id ?? null, inputSerial: nativeInputSerial,
    keys: nativeActionKeys, readiness: nativeReadiness,
    draftBlocked: profileDraftBlocked || recipeDraftBlocked, currentProjectState,
  });
  liveNative.current = {
    project, profileId: selected?.id ?? null, inputSerial: nativeInputSerial,
    keys: nativeActionKeys, readiness: nativeReadiness,
    draftBlocked: profileDraftBlocked || recipeDraftBlocked, currentProjectState,
  };
  const prepareNativeDispatch = (action: NativeAction) => {
    if (!selected) throw new Error("Choose a current delivery profile before starting a native action.");
    return captureDeliveryDispatch({
      project, profileId: selected.id, inputSerial: nativeInputSerial,
      actionKey: nativeActionKeys[action],
    }, () => {
      const view = liveNative.current;
      return {
        currentProject: view.currentProjectState(), renderedProject: view.project,
        profileId: view.profileId, inputSerial: nativeInputSerialRef.current,
        renderedInputSerial: view.inputSerial, actionKey: view.keys[action],
        ready: view.readiness[action], draftBlocked: view.draftBlocked,
        mounted: liveFilm.current.mounted,
      };
    });
  };
  const notePreviousNativeResult = () => {
    if (liveFilm.current.mounted) setMessage("The native action returned for its original inputs. The current view was kept; this result was not applied to it.");
  };

  const firstRenderGate = evaluateFirstNativeRenderGate({
    project,
    profileId: selected?.id ?? null,
    desktopMode,
    profileDirty: profileDraftBlocked,
    sceneIntentComplete: renderIntentsComplete,
    nativePaletteReady,
    preflight: currentPreflight,
    runtime: runtimeObservation,
  });
  const showHybridReadiness = desktopMode && mixedRendererCut;
  const firstRenderReady = !mixedRendererCut && firstRenderGate.may_request_native_render;
  const projectionBlocked = currentPreflight !== null && currentPreflight.verdict !== "projection_ready";
  const nextRenderIsFilmCheck = renderReady && !currentPreflight && !currentMotion && !mixedRendererCut
    && admissionReady && !originalRender && !runtimeProbeBusy && !runtimeIssue;
  const nextRenderIsCapture = renderReady && firstRenderReady && admissionReady && !originalRender && !currentMotion;
  const canOpenMaster = Boolean(currentMotion && !mltObservationBlocked && !profileDraftBlocked && !recipeDraftBlocked
    && (currentMotion.segments.length <= 1 || currentMultiSource));
  const projectionDetail = mltObservationBlocked ? mltLimitMessage
    : currentMotion ? null : "Render the cut to verify actual frames.";
  const useProjectionReason = !showHybridReadiness && projectionBlocked
    && firstRenderGate.code === "FILM_PREFLIGHT_REJECTED";

  function filmOptions(): MotionCanvasFilmOptions {
    if (!selected) throw new Error("Select a saved profile before building a Film projection.");
    if (profileDraftBlocked) throw new Error("Save or resolve the output profile draft before building a Film projection.");
    if (filmDraftBlocked) throw new Error("Save or resolve the scene intent draft before building a Film projection.");
    if (targetsDraftBlocked) throw new Error("Save or resolve the delivery audio targets before building a Film projection.");
    if (dissolveDraftBlocked) throw new Error("Save or resolve the dissolve intent before building a Film projection.");
    const num = Number(selected.frame_rate.num);
    const den = Number(selected.frame_rate.den);
    if (!Number.isInteger(num) || !Number.isInteger(den) || num <= 0 || den <= 0) {
      throw new Error("The saved delivery profile has an invalid canonical frame rate.");
    }
    return {
      frame_rate: { num, den },
      font_family: savedNativeFilmFontFamily(project, selected.id),
      mono_font_family: monoFontFamily,
      scene_intents: motionScenes.map((scene) => {
        const role = narrativeRoles.find(option => option.value === filmDraft.savedValues[scene.id + ":role"])?.value;
        const archetype = motionArchetypes.find(option => option.value === filmDraft.savedValues[scene.id + ":archetype"])?.value;
        if (!role || !archetype) {
          throw new Error("Every included Motion Canvas scene requires a saved role and archetype.");
        }
        return {
          scene_id: scene.id,
          role,
          archetype,
        };
      }),
    };
  }

  const deliveryOperationPending = useRef(false);
  const run = async (kind: NonNullable<typeof busy>, operation: () => Promise<void>) => {
    if (deliveryOperationPending.current) return;
    deliveryOperationPending.current = true;
    setBusy(kind);
    setMessage(null);
    setError(null);
    try {
      await operation();
    } catch (reason) {
      setError({ action: kind, key: preflightKey, message: reason instanceof Error ? reason.message : String(reason) });
    } finally {
      deliveryOperationPending.current = false;
      setBusy(null);
    }
  };

  const profileActionsBlocked = busy !== null || filmDraft.pending;
  const manageExistingProfiles = selected !== null && !(busy === "new" && selectedId === "");
  const saveNewProfile = (profile: DeliverableProfile, launcher: HTMLButtonElement) => {
    if (profileActionsBlocked) return;
    void run("new", async () => {
      const inputSerial = nativeInputSerialRef.current;
      const startedFocused = document.activeElement === launcher;
      profileActionLauncher.current = launcher;
      const receipt = await commitRecipe({ type: "upsert_deliverable", profile });
      const saved = receipt.deliverables.find(item => item.id === profile.id);
      if (receipt.revision !== project.revision + 1 || receipt.id !== project.id || receipt.generation !== project.generation
        || receipt.active_branch !== project.active_branch || !saved) {
        throw new Error("The original save response did not confirm this output profile.");
      }
      if (!liveFilm.current.mounted || nativeInputSerialRef.current !== inputSerial
        || !sameProjectRevision(currentProjectState().project, receipt)) return;
      const allowBody = selected === null && startedFocused;
      if (document.activeElement === launcher || (allowBody && !launcher.isConnected && document.activeElement === document.body)) {
        setProfileCreationFocus({ profileId: profile.id, launcher, allowBody });
      }
      setSelectedId(profile.id);
    });
  };

  const createProfile = (launcher: HTMLButtonElement) => {
    const name = availableProfileName(project.deliverables, index => "Delivery " + index, project.deliverables.length + 1);
    saveNewProfile(freshProfile(name), launcher);
  };

  const deriveProfile = (launcher: HTMLButtonElement) => {
    if (!selected) return;
    const profile = structuredClone(selected);
    profile.id = crypto.randomUUID();
    profile.name = availableProfileName(project.deliverables, index => variantProfileName(selected.name, index));
    profile.parent_profile_id = selected.id;
    profile.source_revision = project.revision;
    profile.framing_strategy = "replan";
    profile.crop_approved = false;
    profile.timing_locked = true;
    profile.adaptation_notes = ["Derived from " + selected.name + " at revision r" + project.revision + "."];
    saveNewProfile(profile, launcher);
  };

  const saveProfile = () => {
    noteNativeInput();
    const inputSerial = nativeInputSerialRef.current;
    const reviewedStage = draftCutFrames !== null ? activeCutReview?.stage : null;
    const profileId = selected?.id;
    void run("save", async () => {
      if (protectedCopyConflict) throw new Error(protectedCopyConflict);
      const receipt = await profileDraft.save();
      if (receipt && reviewedStage && profileId && liveFilm.current.mounted
        && nativeInputSerialRef.current === inputSerial && sameProjectRevision(currentProjectState().project, receipt)) {
        setFilmTimingRecheck({ stage: reviewedStage, profileId, source: receipt, afterVariantSave: true });
      }
    });
  };

  const removeProfile = () => {
    if (!selected || profileDraftBlocked || recipeDraftBlocked) return;
    void run("remove", async () => {
      await commit({ type: "remove_deliverable", profile_id: selected.id });
    });
  };

  const exportCaptions = () => {
    if (!draft || !captionReady || profileDraftBlocked || !sidecarPath.trim()) return;
    const source = { project, profileId: draft.id, profileName: draft.name };
    void run("caption", async () => {
      const result = await exportCaptionSidecar(source.project, source.profileId, sidecarPath.trim());
      if (!liveFilm.current.mounted) return;
      const current = liveNative.current;
      const previousSelection = current.project.id !== source.project.id
        || current.project.generation !== source.project.generation
        || current.project.active_branch !== source.project.active_branch
        || current.project.revision !== source.project.revision
        || current.profileId !== source.profileId;
      setMessage("Caption sidecar written" + (previousSelection ? " for a previous selection" : "")
        + ". " + source.project.title + " / " + source.profileName
        + " (r" + (result.revision ?? source.project.revision) + ", " + result.cue_count + " cues). " + result.path
        + (result.source_current === false ? ". The source changed or could not be rechecked; the written file keeps its original revision." : ""));
    });
  };

  const exportTimeline = () => {
    if (!otioPath.trim()) return;
    void run("otio", async () => {
      const result = await exportOtio(project, otioPath.trim());
      setOtioLosses(result.loss_report);
      setMessage("Exported " + result.scene_count + " scenes to " + result.path);
    });
  };

  const inspectNativeProjection = () => {
    if (!selected || !renderReady) return;
    const key = preflightKey;
    void run("preflight", async () => {
      setFilmProfileReviewScope(null);
      const report = await preflightMotionCanvas(project, selected.id, filmOptions());
      if (!liveFilm.current.mounted || liveFilm.current.key !== key || !liveFilm.current.ready) return;
      if (!filmPreflightMatchesProject(report, project, selected.id)) {
        setPreflight(null);
        throw new Error("The Film projection belongs to a different saved output. Check the current output again.");
      }
      setPreflight({ key, report });
      setReturnedRenderedLimit(null);
      setFilmTimingRecheck(current => current?.profileId === selected.id ? null : current);
    });
  };

  const checkMultiSegmentSources = () => {
    if (!selected || !currentMotion || !multiSourceToken || profileDraftBlocked || !desktopMode) return;
    const key = multiSourceKey;
    void run("multi-source", async () => {
      const ticket = multiSourceGuard.current.begin(key);
      const stillCurrent = () => liveFilm.current.mounted
        && multiSourceGuard.current.isCurrent(ticket, latestMultiSourceKey.current);
      setMultiSource(null);
      setReturnedRenderedLimit(null);
      try {
        const report = await preflightMultiSegmentReadiness(project, selected.id, multiSourceToken);
        if (!stillCurrent()) return;
        let startFrame = 0;
        const segmentsMatch = Array.isArray(report?.segments) && report.segments.length === currentMotion.segments.length
          && currentMotion.segments.every((source, index) => {
            const segment = report.segments[index];
            const matches = segment?.segment_id === source.segment_id && segment.start_frame === startFrame
              && segment.frame_count === source.frame_count && Array.isArray(segment.scene_ids)
              && segment.scene_ids.length === source.scene_ids.length
              && source.scene_ids.every((scene, i) => segment.scene_ids[i] === scene);
            startFrame += source.frame_count;
            return matches;
          });
        if (!report || report.project_resource !== "project:" + project.id || report.generation !== project.generation
          || report.revision !== project.revision || report.deliverable_id !== selected.id
          || report.verdict !== "source_manifest_ready" || report.evidence_scope !== "manifest-digest-verified-not-composited-mp4"
          || report.total_frames !== multiSourceFrames || !segmentsMatch
          || typeof report.within_mlt_observation_budget !== "boolean") {
          throw new Error(multiSourceCopy.invalid);
        }
        setMultiSource({ key, result: { kind: "ready", report } });
      } catch (reason) {
        if (stillCurrent()) setMultiSource({ key, result: {
          kind: "error",
          message: reason instanceof Error ? reason.message : typeof reason === "string" ? reason : multiSourceCopy.retry,
        } });
      } finally {
        multiSourceGuard.current.cancel(ticket);
      }
    });
  };

  const exportMaster = () => {
    if (!exportReady || !activeExportToken) return;
    void run("export-master", async () => {
      const gesture = prepareNativeDispatch("export");
      const receipt = await exportVerifiedNativeMaster(
        project,
        activeExportToken,
        masterDeliveryPath.trim(),
        includeMediaIntegrity,
        gesture.beforeDispatch,
      );
      if (!gesture.stillCurrent()) { notePreviousNativeResult(); return; }
      onExportEvidence(receipt);
      setMessage("Verified MP4 delivered to " + receipt.destination
        + ". Source r" + receipt.revision + ", SHA-256 " + receipt.sha256.slice(0, 16) + "…"
        + (receipt.integrity_manifest_path
          ? ". Verification receipt saved."
          : ""));
    });
  };

  const inspectPortableMedia = () => {
    setVerifiedMedia(null);
    void run("verify-media", async () => {
      const result = await verifyPortableMediaReceipt(verifyManifestPath, trustedMediaSha256);
      setVerifiedMedia(result);
    });
  };

  const assembleMultiMaster = () => {
    if (!selected || !selectedVoice || !multiSourceToken || !multiMasterReady) return;
    setShowNativeAvReview(false);
    void run("multi-master", async () => {
      const gesture = prepareNativeDispatch("multi-master");
      const verified = await assembleNativeMultisegmentAvMaster(
        project, selected.id, selectedVoice.id, multiSourceToken, gesture.beforeDispatch,
      );
      // Keep a completed reply for its original context before the current
      // view decides whether it may display it. No QC or export is adopted.
      retainOriginalMasterSelection(project, selected.id, verified);
      if (!gesture.stillCurrent()) { notePreviousNativeResult(); return; }
      onMultiAvEvidence(verified);
      setMessage(verified.review_only
        ? "Native source-bound H.264/AAC captioned MP4 is available for read-only owner review. "
          + "Export is disabled: device-local decoded glyph pixels and human legibility remain unverified."
        : "The render engine produced a source-bound " + verified.frame_count
          + "-frame H.264/AAC MP4 using a measured 48 kHz stereo voice take. "
          + "Technical integrity is verified; human sound and creative approval remain separate.");
    });
  };

  const assembleMaster = () => {
    if (!selected || !selectedVoice || !masterPreviewToken || !masterReady) return;
    setShowNativeAvReview(false);
    void run("master", async () => {
      const gesture = prepareNativeDispatch("master");
      const result = await assembleNativeAvMaster(
        project, selected.id, selectedVoice.id, masterPreviewToken, gesture.beforeDispatch,
      );
      retainOriginalMasterSelection(project, selected.id, result);
      if (!gesture.stillCurrent()) { notePreviousNativeResult(); return; }
      onAvEvidence(result);
      setMessage("Native H.264/AAC MP4 master recorded for r" + result.revision
        + " with " + result.frame_count + " native frames. Verify output metadata before distribution.");
    });
  };

  const reopenSavedCapture = async (hint: SavedMotionCaptureHint): Promise<"reopened" | "unavailable" | "stale"> => {
    if (!selected || !renderReady || deliveryOperationPending.current) return "stale";
    let outcome: "reopened" | "unavailable" | "stale" = "unavailable";
    await run("recover-capture", async () => {
      const gesture = prepareNativeDispatch("render");
      try {
        const result = await recoverSavedMotionCapture(project, selected.id, hint, gesture.beforeDispatch);
        if (!gesture.stillCurrent()) {
          outcome = "stale";
          return;
        }
        onRenderEvidence(result);
        outcome = "reopened";
      } catch {
        if (!gesture.stillCurrent()) outcome = "stale";
      }
    });
    return outcome;
  };

  const inspectHybridSources = () => {
    if (!selected || !canCheckHybridSources) return;
    const key=preflightKey;
    void run("hybrid-preflight",async()=>{
      const gesture=prepareNativeDispatch("render");
      gesture.beforeDispatch();
      const report=await preflightNativeHybrid(project,selected.id,filmOptions());
      gesture.beforeDispatch();
      const runtime=await productionRuntimeCompatibility(project);
      if(!gesture.stillCurrent()){notePreviousNativeResult();return;}
      setRuntimeObservation({scope:firstRenderRuntimeScope(project),value:runtime});
      setHybridSource({key,report});
      setMessage("Original hybrid sources checked. The master requires a separate render permission.");
    });
  };

  const createHybridMaster = () => {
    if (!selected || !hybridAttemptKey || !nativeReadiness.hybrid || currentHybridAttempt) return;
    const key = hybridAttemptKey;
    void run("hybrid-render", async () => {
      const gesture = prepareNativeDispatch("hybrid");
      const beforeDispatch = () => {
        gesture.beforeDispatch();
        if (hybridDeliveryAttempts.read(key)) {
          throw new Error("Inspect the original hybrid operation before requesting another render.");
        }
      };
      const latest = await productionRuntimeCompatibility(project);
      beforeDispatch();
      const runtime = { scope: firstRenderRuntimeScope(project), value: latest };
      setRuntimeObservation(runtime);
      const issue = nativeRuntimeObservationIssue(project, runtime);
      if (issue) throw new Error(issue.explanation);
      const original = { status: "dispatching" } as const;
      try {
        const result = await renderNativeHybridMaster(project, selected.id, filmOptions(), beforeDispatch, () => {
          if (!hybridDeliveryAttempts.begin(key, original)) {
            throw new Error("Inspect the original hybrid operation before requesting another render.");
          }
        });
        hybridDeliveryAttempts.settle(key, original, { status: "completed", result });
        if (!gesture.stillCurrent()) {
          notePreviousNativeResult();
          return;
        }
        setMessage("Original hybrid master saved. Review it in Native hybrid master.");
      } catch (cause) {
        const failure = (cause instanceof HybridNativeOperationError
          ? cause : new HybridNativeOperationError(cause, true)).failure;
        hybridDeliveryAttempts.settle(key, original, failure.may_have_native_effects
          ? { status: "stopped", failure } : null);
        throw cause;
      }
    });
  };

  const readOriginalMotionJobs = async (profileId: string, requestId: string) =>
    (await productionJobsForMotionRender(project, profileId, requestId))
      .filter(job => isOriginalMotionJob(project, profileId, requestId, job));

  const recheckMotionWait = () => {
    if (!selected || !originalRender) return;
    void run("recheck-render", async () => {
      const requestId = originalRender.requestId;
      let message = "The original result is still unconfirmed in saved receipts.";
      let focus = false;
      try {
        const jobs = await readOriginalMotionJobs(selected.id, requestId);
        const current = motionRenderWaits.read(motionWaitKey);
        if (current?.requestId !== requestId) return;
        const observedRefs = new Set(jobs.map(job => job.job_ref));
        if (current.jobRefs.length > 0 && current.jobRefs.every(ref => observedRefs.has(ref))
            && jobs.every(hasTerminalMotionObservation)) {
          focus = document.activeElement === recheckOriginal.current;
          motionRenderWaits.save(motionWaitKey, null);
          setAttemptSerial(value => value + 1);
          message = "The original jobs have a confirmed terminal status.";
        } else if (current.jobRefs.length > 0 || jobs.some(job => !hasTerminalMotionObservation(job))) {
          motionRenderWaits.save(motionWaitKey, { requestId, jobRefs: [...new Set([...current.jobRefs, ...observedRefs])] });
        }
      } catch {
        message = "The saved receipts could not be read. The original result remains unconfirmed.";
      }
      setMotionWaitFeedback({ key: motionWaitKey, message, focus });
    });
  };

  const completedContinuationFocus = useRef<string | null>(null);
  const renderEvidenceResult = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!completedContinuationFocus.current) return;
    if (completedContinuationFocus.current !== motionWaitKey) {
      completedContinuationFocus.current = null;
      return;
    }
    if (busy || !currentMotion) return;
    completedContinuationFocus.current = null;
    if (document.activeElement !== document.body) return;
    const check = multiSourceCheck.current;
    const destination = check && !check.disabled ? check : renderEvidenceResult.current ?? renderSection.current;
    if (destination) revealDeliverySection(destination);
  }, [busy, currentMotion, motionWaitKey]);
  const startNativeRender = (continuation?: SavedMotionContinuationHint) => {
    const hasConflictingWait = () => {
      const wait = motionRenderWaits.read(motionWaitKey);
      return wait !== null && wait.requestId !== continuation?.request_id;
    };
    if (!selected || !renderReady || !admissionReady || hasConflictingWait()
      || (!continuation && !firstRenderReady)) return;
    const launcher = document.activeElement;
    void run(continuation ? "continue-capture" : "render", async () => {
      setMotionWaitFeedback(null);
      const gesture = prepareNativeDispatch("render");
      const options = filmOptions();
      // Runtime selection or CLI bytes may have changed since the UI probe.
      // Recheck immediately before requesting a one-time native effect grant.
      const scope = firstRenderRuntimeScope(project);
      const latest = await productionRuntimeCompatibility(project);
      gesture.beforeDispatch();
      setRuntimeObservation({ scope, value: latest });
      const gate = evaluateFirstNativeRenderGate({
        project,
        profileId: selected.id,
        desktopMode,
        profileDirty: profileDraftBlocked,
        sceneIntentComplete: renderIntentsComplete,
        nativePaletteReady,
        preflight: currentPreflight,
        runtime: { scope, value: latest },
      });
      const runtimeIssue = continuation ? nativeRuntimeObservationIssue(project, { scope, value: latest }) : null;
      if (runtimeIssue || (!continuation && !gate.may_request_native_render)) {
        throw new Error(runtimeIssue?.explanation ?? "Native runtime or Film preparation changed. " + gate.explanation);
      }
      const focusRecoveryFromRender = () => {
        if (launcher && document.activeElement === launcher) {
          restoreSavedAttemptFocus.current = { origin: "render", key: motionWaitKey, launcher };
        }
      };
      const observeAdmission = async () => {
        const report = await readNativeProductionAdmission(project).catch(() => null);
        gesture.beforeDispatch();
        if (!report || report.blocked || hasConflictingWait()) focusRecoveryFromRender();
        setAttemptRead({ key: attemptKey, report });
        return report;
      };
      const admission = await observeAdmission();
      if (!admission || admission.blocked || hasConflictingWait()) return;
      const beforeDispatch = () => {
        gesture.beforeDispatch();
        if (hasConflictingWait()) throw new Error("Check the other unconfirmed render before continuing.");
      };
      const result = await renderMotionCanvas(project, selected.id, options, beforeDispatch, continuation)
        .catch(async (error: unknown) => {
          if (!(error instanceof MotionCanvasRenderUnconfirmed)) {
            if (gesture.stillCurrent() && (await observeAdmission())?.blocked) return null;
            throw error;
          }
          focusRecoveryFromRender();
          const requestId = error.requestId;
          const retained = motionRenderWaits.read(motionWaitKey);
          if (retained && retained.requestId !== requestId) return null;
          motionRenderWaits.save(motionWaitKey, { requestId, jobRefs: retained?.jobRefs ?? [] });
          const jobs = await readOriginalMotionJobs(selected.id, requestId).catch(() => []);
          const current = motionRenderWaits.read(motionWaitKey);
          if (current?.requestId === requestId && jobs.some(job => !hasTerminalMotionObservation(job))) {
            motionRenderWaits.save(motionWaitKey,
              { requestId, jobRefs: [...new Set([...current.jobRefs, ...jobs.map(job => job.job_ref)])] });
          }
          return null;
        });
      if (!result) return;
      if (!gesture.stillCurrent()) { notePreviousNativeResult(); return; }
      if (continuation) {
        if (result.project_resource !== "project:" + project.id || result.generation !== project.generation
          || result.revision !== project.revision || result.deliverable_id !== selected.id
          || result.segments.length !== continuation.segment_count) {
          throw new Error("The completed capture differs from the saved cut.");
        }
        if (motionRenderWaits.read(motionWaitKey)?.requestId === continuation.request_id) {
          motionRenderWaits.save(motionWaitKey, null);
        }
        if (launcher === document.activeElement) completedContinuationFocus.current = motionWaitKey;
      }
      onRenderEvidence(result);
      const frames = result.segments.reduce((sum, segment) => sum + segment.frame_count, 0);
      setMessage(
        frames + " frames verified for r" + result.revision +
        " across " + result.segments.length + " segment" + (result.segments.length === 1 ? "." : "s."),
      );
    });
  };

  const sectionNav = useRef<HTMLElement>(null);
  const [activeSection, setActiveSection] = useState(renderResume?.filmTiming?.stage
    ?? (renderResume?.section === "hybrid" ? hybridMasterSectionId
      : renderResume || savedRenderResume ? "delivery-render" : "delivery-profile-settings"));
  useLayoutEffect(() => {
    if (!currentPreflight || !mltObservationBlocked || document.activeElement !== filmCheckButton.current) return;
    const result = renderSection.current?.querySelector<HTMLElement>("#delivery-render-limit");
    if (result) revealDeliverySection(result);
  }, [currentPreflight, mltObservationBlocked]);
  const profileHeading = useRef<HTMLHeadingElement>(null);
  const profileCustomization = useRef<HTMLDetailsElement>(null);
  const openFilmProfileReview = (event: MouseEvent<HTMLAnchorElement>) => {
    jumpToDeliverySection(event);
    if (!event.defaultPrevented) return;
    setFilmProfileReviewScope(sceneSetupScope);
    if (reviewingFilmProfile && profileHeading.current) revealDeliverySection(profileHeading.current);
  };
  useLayoutEffect(() => {
    if (!reviewingFilmProfile || !profileHeading.current) return;
    if (profileCustomization.current) profileCustomization.current.open = true;
    revealDeliverySection(profileHeading.current);
  }, [reviewingFilmProfile]);
  useLayoutEffect(() => {
    if (!profileCreationFocus || profileCreationFocus.profileId !== selected?.id) return;
    const { launcher, allowBody } = profileCreationFocus;
    setProfileCreationFocus(null);
    if (document.activeElement !== launcher && !(allowBody && !launcher.isConnected && document.activeElement === document.body)) return;
    const input = profileNameInput.current;
    if (input && revealDeliverySection(input)) {
      setShowProfileActions(false);
      setShowProfilePicker(false);
    }
  }, [profileCreationFocus, selected?.id]);
  const fromJobs = Boolean(onReturnToJobs);
  useLayoutEffect(() => {
    if (navigationHost !== null && fromJobs && !savedRenderResume && profileHeading.current) revealDeliverySection(profileHeading.current);
  }, [fromJobs, navigationHost, savedRenderResume]);
  const audioTargetsSection = useRef<HTMLElement>(null);
  const revealedAudioTargets = useRef(false);
  useLayoutEffect(() => {
    const section = audioTargetsSection.current;
    if (navigationHost !== null && !revealedAudioTargets.current && audioTargetsEntry?.profileId === selected?.id && section) {
      revealedAudioTargets.current = revealDeliverySection(section);
    }
  }, [audioTargetsEntry, navigationHost, selected?.id]);
  const frameRateField = useRef<HTMLSelectElement>(null);
  const frameRateHeading = useRef<HTMLHeadingElement>(null);
  const revealedFrameRate = useRef(false);
  useLayoutEffect(() => {
    const field = frameRateField.current;
    const heading = frameRateHeading.current;
    // Wait for the sticky stage navigation to mount so the target has its final scroll inset.
    if (navigationHost !== null && !revealedFrameRate.current && frameRateEntry?.profileId === selected?.id && field && heading) {
      const target = field.matches(":disabled") ? heading : field;
      revealedFrameRate.current = revealDeliverySection(target);
    }
  }, [frameRateEntry, navigationHost, selected?.id]);
  const captionReviewSection = useRef<HTMLElement>(null);
  const variantReviewEntry = useRef<HTMLAnchorElement>(null);
  const variantReviewBasis = draft && !emptyCustomCut
    ? dirty ? "saved" : draft.parent_profile_id ? "parent" : undefined
    : undefined;
  const openVariantReview = (event: MouseEvent<HTMLAnchorElement>) => {
    jumpToDeliverySection(event);
    if (!event.defaultPrevented) return;
    const target = document.getElementById(event.currentTarget.hash.slice(1));
    const details = target?.querySelector<HTMLDetailsElement>('[data-variant-basis="' + variantReviewBasis + '"]');
    const summary = details?.querySelector("summary");
    if (target && details && summary) {
      details.open = true;
      revealDeliverySection(details, summary);
    }
  };
  const returnFromVariantReview = () => {
    const entry = variantReviewEntry.current;
    if (entry && revealDeliverySection(entry)) {
      window.history.replaceState(window.history.state, "", "#delivery-profile-settings");
    }
  };
  const openCaptionReview = () => {
    const section = captionReviewSection.current;
    const details = section?.querySelector("details");
    if (section && details) {
      details.open = true;
      revealDeliverySection(section);
    }
  };
  useLayoutEffect(() => {
    if (!renderResume || navigationHost === null) return;
    const stage = renderResume.filmTiming?.stage;
    const timingAction = stage ? document.getElementById(stage + "-review-timing") : null;
    const target = stage ? document.getElementById(stage + "-limit") ?? document.getElementById(stage)
      : renderResume.section === "hybrid" ? document.getElementById(hybridMasterSectionId) : renderSection.current;
    if (renderResume.motionRequestId && !openOriginalRender.current && checkSavedAttempt && savedAttempt === undefined) return;
    const originalAction = renderResume.motionRequestId ? openOriginalRender.current : null;
    const filmCheck = filmCheckButton.current;
    const repairAction = renderResume.focusFilmCheck && filmCheck && !filmCheck.disabled ? filmCheck : null;
    const firstScene = !stage && renderResume.section !== "hybrid" ? emptyCutAction.current : null;
    const destination = originalAction?.closest<HTMLElement>(".delivery-render-unconfirmed") ?? timingAction ?? target;
    const heading = renderResume.focusRenderHeading ? destination?.querySelector<HTMLElement>("h2") : null;
    if (destination && revealDeliverySection(destination, originalAction ?? repairAction ?? firstScene ?? heading ?? destination)) {
      renderResume.onResumed();
    }
  }, [renderResume, checkSavedAttempt, navigationHost, savedAttempt]);
  useLayoutEffect(() => {
    if (!sceneSetupReturn) return;
    const { receipt, scope, launcher } = sceneSetupReturn;
    if (scope === sceneSetupScope && project.revision < receipt.revision && document.activeElement === launcher) return;
    setSceneSetupReturn(null);
    if (scope !== sceneSetupScope || !sameProjectRevision(project, receipt) || document.activeElement !== launcher) return;
    const check = filmCheckButton.current;
    const target = check && !check.disabled ? check : renderSection.current;
    if (target) revealDeliverySection(target);
  }, [project, sceneSetupReturn, sceneSetupScope]);

  const masterSection = mixedRendererCut ? hybridMasterSectionId : "delivery-master";

  useEffect(() => {
    const nav = sectionNav.current;
    const viewport = nav?.closest<HTMLElement>(".workspace-scroll");
    if (!nav || !viewport) return;
    const links = [...nav.querySelectorAll<HTMLAnchorElement>("a")];
    const sections = links.map(link => document.getElementById(link.hash.slice(1)));
    let frame = 0;
    const update = () => {
      frame = 0;
      const navRect = nav.getBoundingClientRect();
      const bounds = viewport.getBoundingClientRect();
      if (previewHost) viewport.style.setProperty("--delivery-navigation-size", navRect.height + "px");
      const stickyInset = deliveryStickyInset(viewport);
      const atEnd = viewport.scrollTop > 0 && viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 2;
      const focusedSection = atEnd ? sections.find(section => section === document.activeElement) : null;
      const current = focusedSection ?? sections.slice().reverse().find(section => {
        if (!section) return false;
        const margin = Number.parseFloat(getComputedStyle(section).scrollMarginTop) || 0;
        const top = section.getBoundingClientRect().top;
        const edge = Math.max(navRect.bottom + 8, bounds.top + margin, bounds.top + stickyInset) + 3;
        return top <= edge || (atEnd && top < bounds.bottom - 8);
      });
      setActiveSection(current?.id ?? "delivery-profile-settings");
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(viewport);
    resize.observe(nav);
    if (previewHost) resize.observe(previewHost);
    const workbench = viewport.querySelector(".delivery-profile-workbench");
    if (workbench) resize.observe(workbench);
    for (const section of sections) if (section) resize.observe(section);
    viewport.addEventListener("scroll", schedule, { passive: true });
    schedule();
    return () => {
      viewport.removeEventListener("scroll", schedule);
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [selected?.id, masterSection, navigationHost, previewHost]);

  const reviewReturn = onReturnToReview && <Button size="compact" className="button compact delivery-review-return"
    onClick={onReturnToReview}>Back to Review</Button>;
  const deliverySections = [
    ["Output", "delivery-profile-settings"],
    ...(selected ? [["Render", "delivery-render"], ["Mix", masterSection], ["Export", "delivery-export"]] : []),
    ...(navigationHost ? [["Portable project", "delivery-portable-project"]] : []),
  ];
  const navigation = <nav ref={sectionNav} className="delivery-section-nav" aria-label="Delivery sections">
    {deliverySections.map(([label, id]) => <a key={id} href={"#" + id}
      aria-label={id === "delivery-portable-project" ? label : undefined}
      aria-current={activeSection === id ? "location" : undefined} onClick={event => {
        jumpToDeliveryStage(event, id);
        if (event.defaultPrevented) {
          setActiveSection(id);
          setShowProfileActions(false);
          setShowProfilePicker(false);
        }
      }}>
      {id === "delivery-portable-project" ? <><span className="delivery-portable-full">{label}</span><span className="delivery-portable-short" aria-hidden="true">Bundle</span></> : label}
    </a>)}
  </nav>;

  const profileSelector = (
    <aside ref={profileSelectorRef}
      className={"delivery-profile-selector" + (compactProfilePicker ? " delivery-profile-selector-popup" : "")}
      aria-label="Output profiles"
      id={selected ? profilePickerId : "delivery-profile-settings"} tabIndex={selected ? undefined : -1}
      hidden={compactProfilePicker && !showProfilePicker}
      onKeyDown={event => {
        if (event.key !== "Escape" || (!showProfileActions && !showProfilePicker)) return;
        event.preventDefault();
        event.stopPropagation();
        if (showProfileActions) {
          setShowProfileActions(false);
          manageProfiles.current?.focus({ preventScroll: true });
        } else closeProfilePicker();
      }}>
      <header className="delivery-profile-heading">
        <h3>Output profiles</h3>
        {manageExistingProfiles ? <Button size="compact" ref={manageProfiles} key="manage" className="button compact"
          aria-expanded={showProfileActions} aria-controls={profileActionsId}
          onClick={() => setShowProfileActions(open => !open)}>Manage profiles</Button>
          : <Button size="compact" key="first" className="button compact" aria-disabled={profileActionsBlocked}
            aria-describedby={profileCreationError ? profileCreationAlertId : undefined}
            onClick={event => createProfile(event.currentTarget)}><Plus size={14} aria-hidden="true" />Create profile</Button>}
      </header>
      {!selected && reviewReturn}
      {manageExistingProfiles && selected && <div id={profileActionsId} className="delivery-profile-actions" hidden={!showProfileActions}>
        <Button size="compact" className="button compact" aria-disabled={profileActionsBlocked}
          aria-describedby={profileCreationError ? profileCreationAlertId : undefined}
          onClick={event => createProfile(event.currentTarget)}><Plus size={14} aria-hidden="true" />Create profile</Button>
        <Button size="compact" className="button compact" aria-disabled={profileActionsBlocked}
          aria-describedby={profileCreationError ? profileCreationAlertId : undefined}
          onClick={event => deriveProfile(event.currentTarget)}>
          <Copy size={14} aria-hidden="true" />Create variant of {selected.name}
        </Button>
      </div>}
      {profileCreationError && <div ref={profileCreationAlert} id={profileCreationAlertId}
        className="portable-message error delivery-profile-create-error" role="alert">
        <strong>Output profile could not be saved</strong><span>{profileCreationError}</span>
      </div>}
      <div className="delivery-profile-index" role="list" aria-label="Delivery profile index">
        {project.deliverables.map((profile) => (
          <div role="listitem" key={profile.id}>
            <button
              type="button"
              data-profile-id={profile.id}
              aria-pressed={profile.id === selected?.id}
              className={profile.id === selected?.id ? "delivery-profile-row selected" : "delivery-profile-row"}
              onClick={() => {
                setSelectedId(profile.id);
                if (compactProfilePicker) closeProfilePicker();
              }}
            >
              <span className="delivery-format-icon" aria-hidden="true">
                <span className="format-frame" style={{
                  width: Math.max(5, 20 * Math.min(1, profile.width / profile.height)),
                  height: Math.max(5, 20 * Math.min(1, profile.height / profile.width)),
                }} />
              </span>
              <span className="delivery-profile-row-copy">
                <strong>{profile.name}</strong>
                <span className="delivery-profile-meta">
                  <span>{profile.width} × {profile.height}</span><span>{codecLabel[profile.video_codec]}</span>
                  {profile.language.toLowerCase() !== "en" && <span>{profile.language.toUpperCase()}</span>}
                </span>
              </span>
            </button>
          </div>
        ))}
      </div>
    </aside>
  );

  return (
    <section className="delivery-profile-workbench" aria-label="Delivery profiles" onKeyDown={containRecipeKeyboard}>
      {navigationHost ? createPortal(navigation, navigationHost) : navigationHost === undefined && selected ? navigation : null}
      <RetainedProfileDrafts project={project} />

      <div className={"delivery-profile-layout" + (profilesInPreview ? " profiles-in-preview" : "")}>
        {!profilesInPreview && profileSelector}

        {draft && selected && (
          <div className="delivery-profile-editor" id="delivery-profile-settings" tabIndex={-1}>
            <div className="delivery-profile-summary">
              <div className="delivery-profile-editor-head">
                <h3 ref={profileHeading} tabIndex={-1} aria-describedby={reviewingFilmProfile ? filmProfileReviewHint : undefined}>{selected.name}</h3>
                {onReturnToJobs && <Button size="compact" className="button compact" onClick={onReturnToJobs}>Back to jobs</Button>}
                {profileDraftBlocked && <span className="status-pill status-stale">
                  {profileDraft.awaiting ? "Save unconfirmed" : "Draft"}
                </span>}
              </div>

              <MakeVideo project={project} deliverableId={selected.id} desktopMode={desktopMode}
                blocked={profileDraftBlocked || recipeDraftBlocked ? "Save or discard the draft of this format first." : null}
                onOpenScene={sceneId => onOpenCanvas({ kind: "setup", sceneId, sceneTime: 0, profileId: selected.id })}
                onConfigureRuntime={onConfigureRuntime ? () => onConfigureRuntime(selected.id) : undefined} />

              <section className="delivery-export-card" aria-label="Export summary">
                <div className="delivery-overview-actions">
                  {reviewingFilmProfile && <p id={filmProfileReviewHint} className="delivery-film-profile-hint">
                    Review the framing below. Film checks the saved output profile.
                  </p>}
                  {!reviewingFilmProfile && exportReady
                    ? <Button className="button" disabled={busy !== null} onClick={exportMaster}>
                      <FileOutput size={15} aria-hidden="true" /> Export
                    </Button>
                    : !reviewingFilmProfile && exportStep === "save"
                      ? <a className="button" href="#delivery-export" onClick={jumpToDeliverySection}>Choose where to save</a>
                    : !reviewingFilmProfile && exportStep === "master"
                      ? <a className="button" href="#delivery-master" onClick={jumpToDeliverySection}>Make the MP4</a>
                      : <a className="button" href="#delivery-render" onClick={goToFilmCheck}>
                        {reviewingFilmProfile ? projectionRepairLabelsEn.returnToFilm : "Prepare render"}
                      </a>}
                  {!reviewingFilmProfile && <p className="delivery-export-step">{exportStepText}</p>}
                </div>
                <dl className="delivery-export-rows">
                  <div><dt><a href="#delivery-variant-content" onClick={jumpToDeliverySection}>Scenes</a></dt><dd>{sceneCutSummary(project.scenes.length, customCut,
                    customCut ? project.scenes.filter(item => profileDraft.values.included_scene_ids.includes(item.id)).length : project.scenes.length,
                    project.scenes.filter(item => draft.protected_scene_ids.includes(item.id)).length)}</dd></div>
                  <div><dt>Captions</dt><dd>{!draft.captions ? "Off" : draft.burn_in_captions ? "File and on the video" : "Separate file"}</dd></div>
                </dl>
                <div className="delivery-profile-checks" role="group" aria-label="Output profile checks">
                  <Button className="button" onClick={openCaptionReview}>
                    <span>Caption check</span><strong>{captionReadingVerdict(captionReport)}</strong>
                  </Button>
                  <Button className="button" onClick={() => {
                    if (audioTargetsSection.current) revealDeliverySection(audioTargetsSection.current);
                  }}>
                    <span>Audio targets</span><strong>{targetsDraft.awaiting ? "Save unconfirmed" : targetsDraftBlocked ? "Draft"
                      : targetsDraft.savedValues.target_lufs || targetsDraft.savedValues.target_true_peak_dbtp ? "Saved" : "No targets"}</strong>
                  </Button>
                </div>
              </section>

              <DeliveryFramingComparison project={project} active={selected} scene={scene}
                playhead={playhead} resume={framingResume} outputStatus={outputStatus}
                previewHost={previewHost} portable={activeSection === "delivery-portable-project"}
                profileSelector={profilesInPreview ? profileSelector : undefined}
                profilePicker={compactProfilePicker && <Button size="compact" className="button compact delivery-profile-chooser-trigger"
                  ref={profilePickerLauncher} aria-controls={profilePickerId} aria-expanded={showProfilePicker}
                  onClick={() => showProfilePicker ? closeProfilePicker() : setShowProfilePicker(true)} onKeyDown={event => {
                    if (event.key !== "Escape" || !showProfilePicker) return;
                    event.preventDefault();
                    event.stopPropagation();
                    closeProfilePicker();
                  }}>Profiles <ChevronRight size={13} aria-hidden="true" /></Button>}
                onOpenCanvas={selection => onOpenCanvas({ kind: "comparison", ...selection })}
                onInspectImpact={variantReviewBasis ? openVariantReview : undefined}
                impactBasis={variantReviewBasis}
                impactLauncherRef={variantReviewEntry}
                audioFormat={audioCodecLabel[selected.audio_codec] + ", " + selected.audio_sample_rate_hz / 1000 + " kHz"} />
            </div>

            <fieldset className="delivery-profile-settings" disabled={filmDraft.pending} aria-label="Output profile settings">
            {parentProfile && (
              <div className="delivery-truth-note">
                Derived from {parentProfile.name} (r{draft.source_revision ?? "?"}).
              </div>
            )}

            <details ref={profileCustomization} className="delivery-profile-customization detail-disclosure" data-delivery-disclosure
              open={previewHost === undefined ? true : undefined}>
              <summary><DisclosureChevron />Customize profile</summary>
              <div className="delivery-profile-customization-fields">
                <section className="delivery-settings-group" aria-label="Format">
                  <h4 ref={frameRateHeading} tabIndex={-1}>Format</h4>
                  <div className="delivery-field-grid">
                    <label className="span-2">
                      <span className="field-label">Profile name</span>
                      <input ref={profileNameInput} value={profileDraft.values.name} maxLength={160}
                        onChange={(event) => setProfileField("name", event.target.value)} />
                    </label>
                    <label>
                      <span className="field-label">Width</span>
                      <input type="text" inputMode="numeric" value={profileDraft.values.width} onChange={(event) => setProfileField("width", event.target.value)} />
                    </label>
                    <label>
                      <span className="field-label">Height</span>
                      <input type="text" inputMode="numeric" value={profileDraft.values.height} onChange={(event) => setProfileField("height", event.target.value)} />
                    </label>
                    <label>
                      <span className="field-label">Language / locale</span>
                      <input value={profileDraft.values.language} maxLength={64} onChange={(event) => setProfileField("language", event.target.value)} />
                    </label>
                    <label>
                      <span className="field-label">Framing</span>
                      <select
                        aria-label="Framing"
                        value={draft.framing_strategy}
                        onChange={(event) => {
                          const framing = event.target.value as DeliverableProfile["framing_strategy"];
                          setDraft({ ...draft, framing_strategy: framing, crop_approved: framing === "crop" ? draft.crop_approved : false });
                        }}
                      >
                        <option value="replan">Replan composition</option>
                        <option value="crop">Approved crop</option>
                      </select>
                    </label>
                    <label>
                      <span className="field-label">Frame rate</span>
                      <select
                        ref={frameRateField}
                        aria-label="Frame rate"
                        value={draft.frame_rate.num + "/" + draft.frame_rate.den}
                        onChange={(event) => {
                          const [num, den] = event.target.value.split("/");
                          setDraft({ ...draft, frame_rate: { num, den } });
                        }}
                      >
                        {!["24/1", "25/1", "30000/1001", "30/1", "60000/1001", "60/1"].includes(draft.frame_rate.num + "/" + draft.frame_rate.den)
                          && <option value={draft.frame_rate.num + "/" + draft.frame_rate.den}>{draft.frame_rate.num}/{draft.frame_rate.den} fps (saved rate)</option>}
                        <option value="24/1">24 fps</option>
                        <option value="25/1">25 fps</option>
                        <option value="30000/1001">29.97 fps</option>
                        <option value="30/1">30 fps</option>
                        <option value="60000/1001">59.94 fps</option>
                        <option value="60/1">60 fps</option>
                      </select>
                    </label>
                    {frameRateEntry && <div className="span-2 delivery-framerate-return">
                      <Button size="compact" className="button compact" onClick={frameRateEntry.onReturn}>
                        Back to timeline
                      </Button>
                    </div>}
                    <label>
                      <span className="field-label">Color space</span>
                      <select value={draft.color_space} onChange={(event) => setDraft({ ...draft, color_space: event.target.value as DeliverableProfile["color_space"] })}>
                        <option value="rec709">Rec.709</option>
                        <option value="display_p3">Display P3</option>
                        <option value="rec2020">Rec.2020</option>
                      </select>
                    </label>
                    <label>
                      <span className="field-label">Container</span>
                      <select value={draft.container} onChange={(event) => setDraft({ ...draft, container: event.target.value as DeliverableProfile["container"] })}>
                        <option value="mp4">MP4</option>
                        <option value="mov">MOV</option>
                        <option value="webm">WebM</option>
                        <option value="mkv">Matroska</option>
                      </select>
                    </label>
                    <label>
                      <span className="field-label">Video codec</span>
                      <select value={draft.video_codec} onChange={(event) => setDraft({ ...draft, video_codec: event.target.value as DeliverableProfile["video_codec"] })}>
                        <option value="h264">H.264</option>
                        <option value="hevc">HEVC</option>
                        <option value="prores_422_hq">ProRes 422 HQ</option>
                        <option value="vp9">VP9</option>
                        <option value="av1">AV1</option>
                      </select>
                    </label>
                  </div>
                </section>
                <section className="delivery-settings-group" aria-label="Audio and timing">
                  <h4>Audio and timing</h4>
                  <div className="delivery-field-grid">
                    <label>
                      <span className="field-label">Audio codec</span>
                      <select value={draft.audio_codec} onChange={(event) => setDraft({ ...draft, audio_codec: event.target.value as DeliverableProfile["audio_codec"] })}>
                        {Object.entries(audioCodecLabel).map(([codec, label]) => <option key={codec} value={codec}>{label}</option>)}
                      </select>
                    </label>
                    <label>
                      <span className="field-label">Sample rate</span>
                      <select value={draft.audio_sample_rate_hz} onChange={(event) => setDraft({ ...draft, audio_sample_rate_hz: Number(event.target.value) })}>
                        <option value={44100}>44.1 kHz</option>
                        <option value={48000}>48 kHz</option>
                        <option value={96000}>96 kHz</option>
                      </select>
                    </label>
                    <label>
                      <span className="field-label">Voice take</span>
                      <select id="delivery-voice-take"
                        value={draft.voice_track_id ?? ""}
                        onChange={(event) => setDraft({ ...draft, voice_track_id: event.target.value || null })}
                      >
                        <option value="">Unbound / single transcript only</option>
                        {project.audio.voice_tracks.map((track) => (
                          <option key={track.id} value={track.id}>{track.label} ({track.measured_duration.num}/{track.measured_duration.den} s)</option>
                        ))}
                      </select>
                    </label>
                    <label className="delivery-inline-check">
                      <input
                        type="checkbox"
                        checked={draft.timing_locked}
                        onChange={(event) => setDraft({ ...draft, timing_locked: event.target.checked })}
                      />
                      <span><strong>Lock source timing</strong><small>Require the saved voice duration.</small></span>
                    </label>
                  </div>
                </section>
                <section className="delivery-settings-group" aria-label="Adaptation">
                  <h4>Adaptation</h4>
                  <div className="delivery-field-grid">
                    <label>
                      <span className="field-label">Cut label</span>
                      <input value={profileDraft.values.cut_label} maxLength={256} placeholder="e.g. social-short" onChange={(event) => setProfileField("cut_label", event.target.value)} />
                    </label>
                    <label>
                      <span className="field-label">Brand profile</span>
                      <input value={profileDraft.values.brand_profile} maxLength={256} placeholder="Optional" onChange={(event) => setProfileField("brand_profile", event.target.value)} />
                    </label>
                    <label className="delivery-inline-check">
                      <input
                        type="checkbox"
                        checked={draft.crop_approved}
                        disabled={draft.framing_strategy !== "crop"}
                        onChange={(event) => setDraft({ ...draft, crop_approved: event.target.checked })}
                      />
                      <span><strong>Approve crop</strong><small>Required for crop framing.</small></span>
                    </label>
                    <label className="span-2">
                      <span className="field-label">Adaptation notes (one decision per line)</span>
                      <textarea
                        rows={3}
                        aria-label="Adaptation notes (one decision per line)"
                        value={profileDraft.values.adaptation_notes}
                        placeholder="Why this variant differs from its parent."
                        onChange={(event) => setProfileField("adaptation_notes", event.target.value)}
                      />
                    </label>
                  </div>
                </section>

              </div>
            </details>

            <section className="caption-export-panel variant-cut-panel" id="delivery-variant-content" tabIndex={-1} aria-label="Scenes in this output">
              <header>
                <div>
                  <strong>Scenes</strong>
                  <span>Use every scene, or choose a shorter cut for this output.</span>
                </div>
                <Button
                  size="compact"
                  onClick={() => {
                    if (!customCut) setSceneCutOpen(true);
                    setCut(customCut ? "full" : "custom", customCut ? [] : project.scenes.map(scene => scene.id));
                  }}
                >
                  {customCut ? "Use full sequence" : "Customize cut"}
                </Button>
              </header>
              {activeCutReview && (
                <div className="delivery-cut-capacity" role="group" aria-label="Mastering frame limit">
                  {cutBound && (
                    <>
                      <strong>Mastering frames</strong>
                      <dl className="delivery-cut-metrics">
                        <div><dt>Saved cut</dt><dd>{cutBound.savedFrames.toLocaleString("en-US")}</dd></div>
                        <div><dt>Frame limit</dt><dd>{cutBound.frameLimit.toLocaleString("en-US")}</dd></div>
                        {draftCutFrames !== null && (
                          <div><dt>Draft cut</dt><dd>{draftCutFrames.toLocaleString("en-US")}</dd></div>
                        )}
                      </dl>
                      <p className="delivery-truth-note" role="status">
                        {draftCutFrames !== null && <span className="sr-only">{draftCutFrames.toLocaleString("en-US")} draft frames. </span>}
                        {draftCutStatus}
                      </p>
                    </>
                  )}
                  <Button size="compact" className="button compact" onClick={returnFromCutReview}>
                    <ArrowLeft size={14} aria-hidden="true" /> {activeCutReview.stage === "delivery-master" ? "Back to Master" : "Back to Render"}
                  </Button>
                </div>
              )}
              {variantFilmRecheck && <div className="delivery-cut-capacity" aria-label="Saved cut verification" role="group">
                <p className="delivery-truth-note" role="status">{filmTimingText.stale}</p>
                <a className="delivery-cut-link" href="#delivery-render" onClick={goToFilmCheck}>Go to Film check</a>
              </div>}
              <SceneCutPicker scenes={project.scenes} customCut={customCut}
                includedIds={draft.included_scene_ids} protectedIds={draft.protected_scene_ids}
                open={sceneCutOpen || Boolean(activeCutReview) || emptyCustomCut || (customCut && cutEdited)} onOpenChange={setSceneCutOpen}
                frames={scene => reviewRate ? exactSceneFrames(scene, reviewRate.num, reviewRate.den) : null}
                onInclude={ids => setCut("custom", ids)}
                onKeep={ids => setDraft({ ...draft, protected_scene_ids: ids })} />
              {emptyCustomCut && <p className="delivery-truth-note warning" role="status">
                Choose at least one scene for the custom cut, or choose Use full sequence explicitly. Your empty selection is retained; saving and production remain blocked.
              </p>}
              {customCut && draft.protected_scene_ids.some((id) => !draft.included_scene_ids.includes(id)) && (
                <div className="delivery-truth-note warning"><CircleDashed size={14} /> An always-kept scene is outside this cut. Saving will remain blocked until it is included.</div>
              )}
            </section>

            {!emptyCustomCut && <>
              <VariantContinuityReview project={project} profile={draft} saved={selected} />
              <DeliveryVariantImpactReview project={project} draft={draft} saved={selected}
                returnBasis={variantReviewBasis} onBack={returnFromVariantReview} />
              {selected && <DeliveryFamilyWorkbench key={JSON.stringify([project.id, project.generation, project.active_branch, project.revision, selected.id])}
                project={project} source={selected} blocked={profileDraftBlocked || recipeDraftBlocked || busy !== null}
                currentProjectState={currentProjectState} commit={change => { noteNativeInput(); liveFilm.current.ready = false; return commitRecipe(change); }} /> }
            </>}

            {(textNodes.length > 0 || Object.keys(draft.text_overrides).length > 0) && (
              <section className="caption-export-panel" aria-label={localizedVariant ? "Localized text" : "Delivery text overrides"}>
                <header>
                  <div>
                    <strong>{localizedVariant ? "Localized canvas text" : "Text for this delivery"}</strong>
                    {localizedVariant && <span>Provide a translation for every text object in this delivery.</span>}
                  </div>
                </header>
                <div className="localized-text-ledger" key={JSON.stringify([project.id, project.generation, project.active_branch, selected.id])}>
                  {textNodes.map(({ scene, node }) => {
                    const field = "text:" + node.id;
                    return (
                      <DeliveryTextRow key={node.id} nodeName={node.name} sceneName={scene.name}
                        sourceText={node.text} value={profileDraft.values[field] ?? ""}
                        retained={protectedDeliveryText(project, scene, node.id)}
                        localized={localizedVariant} setValue={value => setProfileField(field, value)} />
                    );
                  })}
                </div>
                {protectedCopyConflict && <div className="delivery-truth-note warning" role="alert">{protectedCopyConflict}</div>}
                {localizedVariant && textNodes.some(({ node }) => !draft.text_overrides[node.id]?.trim()) && (
                  <div className="delivery-truth-note warning"><CircleDashed size={14} /> Localized derivatives require explicit text for every canvas text object.</div>
                )}
                {localizedVariant && parentProfile?.voice_track_id && draft.voice_track_id === parentProfile.voice_track_id && (
                  <div className="delivery-truth-note warning"><CircleDashed size={14} /> Choose a locale-specific voice take. Parent-language timing cannot be relabeled as localized evidence.</div>
                )}
              </section>
            )}

            <div className="delivery-editor-actions">
              <Button variant="primary" className="button button-primary"
                disabled={!dirty || emptyCustomCut || !!protectedCopyConflict || busy !== null || profileDraft.pending || profileDraft.awaiting || profileDraft.locked
                  || profileDraft.sourceBehind || profileDraft.recoveryBlocked || profileDraft.conflicts.length > 0}
                onClick={saveProfile}>
                <Save size={14} /> {busy === "save" ? "Saving…" : "Save profile"}
              </Button>
              <Button className="button" disabled={project.deliverables.length <= 1 || busy !== null || profileDraftBlocked || recipeDraftBlocked} onClick={removeProfile}>
                <Trash2 size={14} /> Remove
              </Button>
            </div>
            </fieldset>

            <section className="delivery-profile-draft" aria-label="Output profile draft review" onKeyDown={containRecipeKeyboard}>
              <p role="status" className={"production-help" + (profileDraftBlocked ? "" : " recipe-saved-status")}>
                {profileDraft.pending ? "Save requested. You may keep editing; later input will remain separate."
                  : profileDraft.awaiting ? "The original profile outcome is UNKNOWN. Matching saved values cannot acknowledge it; the capture and later input remain retained."
                  : dirty ? Object.keys(profileDraft.edits).length + " output field(s) have pending input."
                  : "Showing saved output values at revision r" + project.revision + "."}
              </p>
              {profileDraft.locked && <p className="portable-message error">The project content lock blocks profile changes.</p>}
              {profileDraft.sourceBehind && <p className="portable-message error">This draft refers to a newer saved revision. Open the current project before saving or resolving it.</p>}
              {profileDraft.error && <p className="portable-message error" role="alert">{profileDraft.error}</p>}
              {profileDraft.message && <p className="production-help" role="status">{profileDraft.message}</p>}
              {profileDraft.recoveryReadUnverified && <Button className="button" disabled={profileDraft.pending}
                onClick={() => { noteNativeInput(); profileDraft.rereadRecoveryCopy(); }}>Read profile recovery copy again</Button>}
              {profileDraft.unreadableCopy && !profileDraft.recoveryReadUnverified && !profileDraft.awaiting && <Button className="button" disabled={profileDraft.pending}
                onClick={() => { noteNativeInput(); profileDraft.discardUnreadableCopy(); }}>Discard blocked profile recovery copy</Button>}

              {profileDraft.recoveryBlocked && <div className="portable-operation-copy">
                <p className="production-help">Saving requires both the exact recovery copy and its tab pointer to be read back. Current input remains available for download.</p>
                <Button className="button" disabled={profileDraft.pending}
                  onClick={() => { noteNativeInput(); profileDraft.retryRecovery(); }}>Verify profile recovery copy</Button>
              </div>}
              {(profileDraft.dirty || profileDraft.awaiting || profileDraft.recoveryBlocked) && <Button className="button"
                onClick={profileDraft.download}>Download current profile input</Button>}
              {profileDraft.awaiting && <section aria-label="Unconfirmed profile save">
                <p className="production-help">The original capture remains UNKNOWN. Read this saved project and its history before starting a separate author intent; no original request will be replayed.</p>
                <Button className="button" disabled={profileDraft.pending || profileDraft.reviewing}
                  onClick={() => { noteNativeInput(); void profileDraft.readOutcome(); }}>Read saved profile and history</Button>
                {profileDraft.outcome && <div role="region" aria-label="Saved profile outcome">
                  <p>Saved profile and contiguous history read at r{profileDraft.outcome.project.revision}.
                    These observations do not identify or acknowledge the original request.</p>
                  <p>Matching upsert revisions: {profileDraft.outcome.matchingValueRevisions.join(", ") || "none"}.</p>
                  <Button className="button" disabled={profileDraft.pending || profileDraft.recoveryBlocked}
                    onClick={() => { noteNativeInput(); profileDraft.continueAfterReview(); }}>Keep original attempt and start a separate profile edit</Button>
                </div>}
              </section>}
              {Object.keys(profileDraft.edits).length > 0 && <details open={profileDraft.conflicts.length > 0 || profileDraft.awaiting}
                aria-label="Output profile pending fields">
                <summary><DisclosureChevron />Review pending output fields ({Object.keys(profileDraft.edits).length})</summary>
                {Object.entries(profileDraft.edits).map(([field, edit]) => {
                  const label = field.startsWith("text:")
                    ? "Delivery text " + (project.scenes.flatMap(scene => scene.nodes).find(node => node.id === field.slice(5))?.name ?? field.slice(5))
                    : field.replaceAll("_", " ");
                  const sent = profileDraft.sentFields[field];
                  return <div key={field} role="group" aria-label={label + " pending input"}>
                    <strong>{label}{profileDraft.conflicts.includes(field) ? " (saved value changed)" : ""}</strong>
                    <div className="portable-plan" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 150px), 1fr))" }}>
                      {([["Saved before", edit.base], ["Saved now", profileDraft.savedValues[field] ?? "null"],
                        ...(sent ? [["Input sent", sent.raw]] : []), ["My current input", edit.value]] as string[][]).map(([heading, value]) =>
                        <div key={heading}><span>{heading}</span>
                          <p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 12 }}>{value === "" ? "(empty input)" : value}</p>
                        </div>)}
                    </div>
                    <div className="delivery-editor-actions">
                      <Button className="button" disabled={profileDraft.pending || profileDraft.sourceBehind || profileDraft.awaiting || profileDraft.recoveryBlocked}
                        onClick={() => { noteNativeInput(); profileDraft.resolve(field, "saved"); }}>Keep saved {label}</Button>
                      {(profileDraft.conflicts.includes(field) || sent) && <Button className="button"
                        disabled={profileDraft.pending || profileDraft.sourceBehind || profileDraft.awaiting || profileDraft.recoveryBlocked}
                        onClick={() => { noteNativeInput(); profileDraft.resolve(field, "draft"); }}>Keep my input {label}</Button>}
                    </div>
                  </div>;
                })}
              </details>}
              <details className="delivery-recovery" aria-label="Output profile recovery copies">
                <summary><DisclosureChevron />Profile recovery copies{profileDraft.copies.length > 0 ? " (" + profileDraft.copies.length + ")" : ""}</summary>
                <p className="production-help">Separate editing windows are listed only for this project generation, branch and profile. Recovery keeps the original copy.</p>
                <Button className="button" onClick={profileDraft.refreshCopies}>Refresh profile copies</Button>
                {profileDraft.copies.map((copy, index) => <div key={copy.key}>
                  <span>{copy.readable ? "Copy " + (index + 1) + " (r" + copy.revision + ", " + copy.fields + " fields)" : "Unreadable copy. Original retained."}</span>
                  <Button className="button" disabled={!copy.readable || profileDraftBlocked}
                    onClick={() => { noteNativeInput(); profileDraft.recoverCopy(copy.key); }}>Recover profile copy {index + 1}</Button>
                </div>)}
              </details>
            </section>

            <section ref={renderSection} className="caption-export-panel" id="delivery-render" tabIndex={-1} aria-label="Native Motion Canvas production">
              <header>
                <div>
                  <h2 tabIndex={-1} data-scene-form-saved>Render the cut</h2>
                </div>
                {onReturnToNativeInspection && <Button size="compact" className="button compact" onClick={onReturnToNativeInspection}>
                  Back to Native inspection
                </Button>}
              </header>

              {emptyCut && onAddScene && <div className="delivery-scene-setup">
                <p id="delivery-empty-cut">Add the first scene before preparing a render.</p>
                <Button variant="primary" size="compact" ref={emptyCutAction} className="button button-primary compact" data-scene-form-launcher
                  aria-describedby="delivery-empty-cut" onClick={onAddScene}>Add a scene</Button>
              </div>}

              {firstComposition && <div className="delivery-scene-setup">
                <p>Add the first object in Canvas.</p>
                <Button size="compact" className="button compact"
                  disabled={Boolean(busy)}
                  onClick={() => onOpenCanvas({ kind: "setup", sceneId: firstComposition.id,
                    sceneTime: Math.max(0, Math.min(lastFramingTime(seconds(firstComposition.duration)), playhead - seconds(firstComposition.start))),
                    profileId: selected.id })}>Open in Canvas <ArrowUpRight size={14} aria-hidden="true" /></Button>
              </div>}

              {dissolveDraftBlocked && <div className="delivery-scene-setup">
                <p id="delivery-dissolve-blocking">{dissolveDraft.unconfirmed
                  ? "The scene dissolve save is unconfirmed. Check the original result."
                  : dissolveDraft.pending ? "Waiting for the scene dissolve save."
                    : "Save or resolve the scene dissolve before checking Film."}</p>
                <Button size="compact" className="button compact" ref={dissolveBlockerAction}
                  aria-describedby="delivery-dissolve-blocking" onClick={openDissolveReview}>Review scene dissolve</Button>
              </div>}

              {motionScenes.length > 0 && <div className="delivery-scene-setup">
                {missingSavedSceneIntents > 0 && <p id="delivery-scene-setup-status">{missingSavedSceneIntents === 1
                  ? "1 Motion Canvas scene needs" : missingSavedSceneIntents + " Motion Canvas scenes need"} a role or motion archetype.</p>}
                <Button variant={missingSavedSceneIntents > 0 ? "primary" : "secondary"} size="compact" className={missingSavedSceneIntents > 0 ? "button button-primary compact" : "button compact"}
                  onClick={openSceneSetup}
                  aria-describedby={missingSavedSceneIntents > 0 ? "delivery-scene-setup-status" : undefined}>
                  {missingSavedSceneIntents > 0 ? "Complete scene setup" : "Review scene setup"}
                </Button>
              </div>}
              <div className="delivery-render-controls">
                <div className="delivery-render-status" role="status" aria-atomic="true">
                  {!(emptyCut && onAddScene)
                    && !(dissolveDraftBlocked && (showHybridReadiness || firstRenderGate.code === "FILM_PREFLIGHT_REQUIRED"))
                    && !useProjectionReason && !(missingSavedSceneIntents > 0 && firstRenderGate.code === "SCENE_INTENT_INCOMPLETE")
                    && (!firstRenderReady || (admissionReady && !renderError && !originalRender && !currentMotion)) && (
                    <div className={"delivery-truth-note " + (firstRenderReady ? "" : "warning")}
                      role="group" aria-label="First native production readiness">
                      {firstRenderReady
                        ? <CircleCheck size={14} aria-hidden="true" />
                        : <CircleDashed size={14} aria-hidden="true" />}
                      <span>{showHybridReadiness
                        ? <>Use Check hybrid sources in <a href={"#" + hybridMasterSectionId} onClick={jumpToDeliverySection}>Native hybrid master</a>.</>
                        : firstRenderReady ? "Ready to request source rendering. Studio will ask for permission."
                          : firstRenderGate.explanation}</span>
                    </div>
                  )}
                  {currentPreflight && (
                    <div className={"delivery-truth-note delivery-projection-result " +
                      (projectionBlocked || mltObservationBlocked ? "warning" : "")}
                      role="group" aria-label="Native Film preflight result"
                      aria-describedby={(projectionBlocked ? !repairReason : projectionDetail) ? projectionDetailId : undefined}>
                      {projectionBlocked
                        ? <CircleDashed size={14} aria-hidden="true" />
                        : <CircleCheck size={14} aria-hidden="true" />}
                      <p>
                        {projectionBlocked ? (
                          <>
                            <strong>Film projection blocked</strong>
                            <span className={repairReason ? undefined : "sr-only"} id={projectionDetailId}>
                              {repairReason ?? currentPreflight.reason ?? "Review the scene framing and output profile."}
                            </span>
                          </>
                        ) : (
                          <>
                            <strong>Film projection supports {currentPreflight.segment_count}
                              {currentPreflight.segment_count === 1 ? " segment" : " segments"} and
                              {" "}{currentPreflight.total_frames} planned frames at r{currentPreflight.revision}.
                            </strong>
                            {projectionDetail && <span id={projectionDetailId} className={mltObservationBlocked ? "sr-only" : undefined}>{projectionDetail}</span>}
                          </>
                        )}
                      </p>
                      {repairScene && repairLayer && <>
                        <dl className="delivery-projection-target">
                          <div><dt>{projectionRepairLabelsEn.layer}</dt><dd><bdi>{repairLayer.name}</bdi></dd></div>
                          <div><dt>{projectionRepairLabelsEn.scene}</dt><dd><bdi>{repairScene.name}</bdi></dd></div>
                          {repairOpacityKey && <div>
                            <dt>{projectionRepairLabelsEn.keyTime}</dt><dd>{formatSceneKeyTime(repairOpacityKey.at)}</dd>
                          </div>}
                        </dl>
                        <Button className="button delivery-projection-repair"
                          onClick={() => onOpenCanvas({ kind: "repair", sceneId: repairScene.id, sceneTime: 0,
                            nodeId: repairLayer.id, profileId: selected.id, opacityKeyAt: repairOpacityKey?.at })}>
                          {repairOpacityKey ? "Edit opacity key in Canvas" : "Open layer in Canvas"}
                          <ArrowUpRight size={14} aria-hidden="true" />
                        </Button>
                      </>}
                      {projectionBlocked && !repairLayer && (
                        <a className="button delivery-projection-repair" href="#delivery-profile-settings" onClick={openFilmProfileReview}>
                          Review output profile <ArrowUpRight size={14} aria-hidden="true" />
                        </a>
                      )}
                      {projectionBlocked && currentPreflight.reason && (
                        <details className="delivery-recovery delivery-projection-diagnostics">
                          <summary><DisclosureChevron />Projection details</summary>
                          <p>{currentPreflight.reason}</p>
                        </details>
                      )}
                    </div>
                  )}
                </div>
                {mltObservationBlocked && !projectionBlocked && filmLimitNotice("delivery-render")}
                {filmTimingRecheckStage === "delivery-render" && <p className="delivery-truth-note" role="status">{filmTimingText.stale}</p>}
                {originalRender && (
                  <div className="portable-message delivery-render-error delivery-render-unconfirmed" role="status">
                    <TriangleAlert size={16} aria-hidden="true" />
                    <div>
                      <strong>Render outcome unconfirmed</strong>
                      <p>{selected.name} at r{project.revision}</p>
                      <div className="delivery-editor-actions">
                        {onInspectDeliveryJobs && <Button size="compact" ref={openOriginalRender} className="button compact"
                          onClick={() => onInspectDeliveryJobs(selected.id, originalRender.requestId)}>
                          Open original render jobs
                        </Button>}
                        <Button size="compact" ref={recheckOriginal} className="button compact"
                          aria-disabled={busy !== null} onClick={recheckMotionWait}>
                          {busy === "recheck-render" ? "Reading receipts…" : "Recheck saved receipts"}
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
                {checkSavedAttempt && !originalRender && !admissionReady && (
                  <div className="portable-message delivery-render-error delivery-render-unconfirmed">
                    <TriangleAlert size={16} aria-hidden="true" />
                    <div>
                      <div id="delivery-saved-attempt" role="status" aria-atomic="true">
                        <strong>{savedBlocker ? "Saved native attempt needs review"
                          : savedAttempt === null ? "Saved native attempts could not be checked" : "Checking saved native attempts…"}</strong>
                        {originalAttemptProfile && <p>{originalAttemptProfile.id !== selected?.id ? "Original profile: " : ""}
                          {originalAttemptProfile.name}</p>}
                        {savedBlocker?.deliverable_id && !originalAttemptProfile && <p>Saved source profile unavailable.</p>}
                        {savedBlocker && !savedBlocker.original_motion_request_id && <p>Job reference unavailable.</p>}
                      </div>
                      <div className="delivery-editor-actions">
                        {savedBlocker && inspectSavedRenderBlocker &&
                          <Button variant="primary" size="compact" ref={openOriginalRender} className="button button-primary compact"
                            onClick={inspectSavedRenderBlocker.openJobs}>
                            Open original render jobs
                          </Button>}
                        {(savedAttempt !== undefined || restoreSavedAttemptFocus.current) &&
                          <Button size="compact" ref={savedAttemptRetry} className="button compact"
                            aria-disabled={savedAttempt === undefined || busy !== null}
                            onClick={() => {
                              if (savedAttempt === undefined || busy !== null) return;
                              restoreSavedAttemptFocus.current = { origin: "recheck", key: motionWaitKey };
                              setAttemptSerial(value => value + 1);
                            }}>Recheck saved attempt</Button>}
                      </div>
                    </div>
                  </div>
                )}
                {motionWaitFeedback?.key === motionWaitKey && (
                  <p ref={motionWaitResult} className="delivery-truth-note" role="status" tabIndex={-1}>
                    {motionWaitFeedback.message}
                  </p>
                )}
                {renderError && (
                  <div className="portable-message error delivery-render-error" role="alert">
                    <TriangleAlert size={16} aria-hidden="true" />
                    <div><strong>Render could not continue</strong><p>{renderError}</p></div>
                  </div>
                )}
                {!emptyCut && <div className="delivery-editor-actions delivery-render-actions">
                  <Button variant={nextRenderIsFilmCheck ? "primary" : "secondary"}
                    ref={filmCheckButton}
                    className={nextRenderIsFilmCheck ? "button button-primary" : "button"}
                    disabled={!renderReady}
                    aria-disabled={busy !== null}
                    onClick={inspectNativeProjection}
                  >
                    <CircleDashed size={14} /> {busy === "preflight" ? "Checking Film…" : "Check Film projection"}
                  </Button>
                  <Button variant={nextRenderIsCapture || busy === "render" ? "primary" : "secondary"}
                    className={nextRenderIsCapture || busy === "render" ? "button button-primary" : "button"}
                    ref={nativeRenderButton}
                    disabled={busy !== "render" && (!renderReady || !firstRenderReady || !admissionReady
                      || busy !== null || runtimeProbeBusy || Boolean(originalRender))}
                    aria-disabled={busy === "render"}
                    aria-busy={busy === "render"}
                    onClick={() => startNativeRender()}
                    aria-describedby={[useProjectionReason ? projectionDetailId : null,
                      checkSavedAttempt && !originalRender && !admissionReady ? "delivery-saved-attempt" : null]
                      .filter(Boolean).join(" ") || undefined}
                    data-studio-tooltip={showHybridReadiness ? "Use Check hybrid sources in Native hybrid master." : useProjectionReason ? undefined : firstRenderGate.explanation}
                  >
                    <Play size={14} /> {busy === "render" ? "Rendering…" : currentMotion ? "Render native segments again" : "Render native segments"}
                  </Button>
                  {onConfigureRuntime && selected && renderReady && !mixedRendererCut && runtimeIssue && !runtimeProbeBusy && (
                    <Button className="button" disabled={busy !== null}
                      onClick={() => onConfigureRuntime(selected.id)}>
                      Set up the render engine
                    </Button>
                  )}
                  {canOpenMaster && <a className="button button-primary" href="#delivery-master"
                    onClick={jumpToDeliverySection}>Go to Mix</a>}
                </div>}
                {desktopMode && !freshEmptyCut && <details className="delivery-runtime-checks detail-disclosure">
                  <summary><DisclosureChevron />Runtime checks</summary>
                  <Button size="compact" className="button compact" disabled={runtimeProbeBusy || busy !== null}
                    onClick={() => setRuntimeProbeSerial(previous => previous + 1)}>
                    {runtimeProbeBusy ? "Checking the render engine…" : "Check the render engine again"}
                  </Button>
                </details>}
              </div>
              {filmDraftBlocked && <p className="delivery-truth-note warning" role="status">
                Save or resolve pending scene intent before checking Film, rendering, assembling or exporting a native master. These operations use only the saved recipe at the current revision.
              </p>}


              {selected.framing_strategy === "crop" && (
                <div className="delivery-truth-note warning"><CircleDashed size={14} /> This profile uses an explicitly approved crop. Replan is the default for alternate aspect ratios.</div>
              )}

              {motionScenes.length === 0 && (!emptyCut || !onAddScene) && (
                <div className="delivery-truth-note warning"><CircleDashed size={14} /> This revision has no scenes assigned to Motion Canvas.</div>
              )}
              {desktopMode && !freshEmptyCut && <SavedMotionCapturePanel project={project} deliverableId={selected.id}
                blocked={!renderReady} busy={busy !== null}
                continuing={busy === "continue-capture"} admissionReady={admissionReady}
                waitingRequestId={originalRender?.requestId} blockingRender={inspectSavedRenderBlocker}
                hasCurrentCapture={!!currentMotion} continuationError={continuationError}
                requestedRender={savedRenderResume?.profileId === selected.id ? savedRenderResume.handoff : undefined}
                onRecover={reopenSavedCapture} onContinue={startNativeRender} />}
              {currentMotion && currentMotion.segments.length > 1 && (
                <div className="delivery-multi-source" role="region"
                  aria-label="Multi-segment source readiness">
                  <div>
                    <strong>Rendered sources</strong>
                    <span>Verify the rendered segments before assembling the MP4.</span>
                  </div>
                  <Button variant={currentMultiSource ? "secondary" : "primary"} size="compact" id="delivery-check-native-sources" ref={multiSourceCheck}
                    className={currentMultiSource ? "button compact" : "button button-primary compact"}
                    aria-label="Check native multi-segment sources"
                    disabled={!multiSourceToken || profileDraftBlocked || !desktopMode || (busy !== null && busy !== "multi-source")}
                    aria-disabled={busy === "multi-source"} aria-busy={busy === "multi-source"}
                    aria-describedby={currentMultiSourceResult?.kind === "error" ? "delivery-native-source-error" : undefined}
                    onClick={checkMultiSegmentSources}>
                    <CircleDashed size={14} aria-hidden="true" />
                    {busy === "multi-source" ? multiSourceCopy.checking : multiSourceCopy.check}
                  </Button>
                  {currentMultiSourceResult?.kind === "error" && (
                    <div id="delivery-native-source-error" ref={multiSourceFeedback} tabIndex={-1}
                      className="delivery-native-source-error" role="alert">
                      <strong>{multiSourceCopy.unavailable}</strong>
                      <p>{currentMultiSourceResult.message}</p>
                    </div>
                  )}
                  {!multiSourceToken && (
                    <span className="delivery-truth-note warning">
                      Native source handles are not available in this desktop session. Find and reopen the saved capture above to recover its original source identity.
                    </span>
                  )}
                  {currentMultiSource && (
                    <div className={"delivery-truth-note" + (mltObservationBlocked ? " warning" : "")}
                      ref={multiSourceFeedback} tabIndex={-1} role="status" aria-label="Multi-segment source preflight result">
                      <CircleCheck size={14} aria-hidden="true" />
                      Manifest-ready at r{currentMultiSource.revision}:
                      {" "}{currentMultiSource.segments.length} segments,
                      {" "}{currentMultiSource.total_frames} exact frames,
                      {" "}{currentMultiSource.within_mlt_observation_budget === false ? mltLimitMessage
                        : currentMultiSource.within_mlt_observation_budget === true ? "Within what the render engine can verify."
                          : "The render engine did not report its limit for this result."}
                    </div>
                  )}
                  {currentMultiSource?.within_mlt_observation_budget && (
                    <a className="delivery-cut-link" href="#delivery-master" onClick={jumpToDeliverySection}>{multiSourceCopy.openMaster}</a>
                  )}
                </div>
              )}
              {visibleEvidence && (
                <div className="portable-plan delivery-native-render-evidence" ref={renderEvidenceResult}
                  tabIndex={-1} role="region" aria-label="Native render evidence">
                  <div><span>Revision</span><strong className="num">r{visibleEvidence.revision}</strong></div>
                  <div><span>Segments</span><strong>{visibleEvidence.segments.length}</strong></div>
                  <div><span>Frames</span><strong>{visibleEvidence.segments.reduce((sum, segment) => sum + segment.frame_count, 0)}</strong></div>
                  <div><span>Verification</span><strong>{visibleEvidence.revision !== project.revision ? "Earlier revision"
                    : multiSourceToken && !currentMultiSource ? multiSourceCopy.savedFrames : "Frames verified"}</strong></div>
                </div>
              )}
              <details className="delivery-recovery">
                <summary><DisclosureChevron />Render settings</summary>
                <div className="delivery-render-settings">
                  <label>
                    Saved frame rate
                    <input value={(selected.frame_rate.den === "1" ? selected.frame_rate.num
                      : selected.frame_rate.num + "/" + selected.frame_rate.den) + " fps"} readOnly aria-readonly="true" />
                  </label>
                  <label>
                    Primary font
                    <input value={fontFamily ?? ""} readOnly aria-readonly="true" aria-invalid={Boolean(fontError)}
                      aria-describedby={fontError ? "film-font-error-" + selected.id : undefined} />
                  </label>
                  <label>
                    Monospace font
                    <input value={monoFontFamily} readOnly aria-readonly="true" />
                  </label>
                </div>
              </details>

              {fontError && <p id={"film-font-error-" + selected.id}
                className="delivery-truth-note warning" role="alert">{fontError}</p>}

              {!freshEmptyCut && <div className="portable-project">
                <header className="portable-heading">
                  <div>
                    <h3 ref={sceneSetupHeading} className="delivery-scene-setup-heading" tabIndex={-1}>Scene intent</h3>
                    {!renderIntentsComplete && <span>Choose a role and archetype for each scene.</span>}
                  </div>
                  {(filmDraftBlocked || !renderIntentsComplete) && <span className="status-pill status-unknown">
                    {filmDraftBlocked ? "Draft" : "Incomplete"}
                  </span>}
                </header>
                {motionScenes.map((scene) => {
                  const roleKey = scene.id + ":role";
                  const archetypeKey = scene.id + ":archetype";
                  return (
                    <div className="portable-operation delivery-scene-intent" key={scene.id}>
                      <strong>{scene.name}</strong>
                      <label>
                        <span className="field-label">Narrative role</span>
                        <select
                          id={filmFields[roleKey]?.controlId}
                          aria-label={scene.name + " narrative role"}
                          value={filmDraft.values[roleKey] ?? ""}
                          disabled={filmDraft.locked || filmDraft.sourceBehind}
                          onChange={(event) => { noteNativeInput(); liveFilm.current.ready = false; filmDraft.set(roleKey, event.target.value); }}
                        >
                          <option value="">Choose role…</option>
                          {filmDraft.values[roleKey] && !narrativeRoles.some(option => option.value === filmDraft.values[roleKey]) && <option value={filmDraft.values[roleKey]}>Unrecognized input: {filmDraft.values[roleKey]}</option>}
                          {narrativeRoles.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                        </select>
                      </label>
                      <label>
                        <span className="field-label">Archetype</span>
                        <select
                          id={filmFields[archetypeKey]?.controlId}
                          aria-label={scene.name + " motion archetype"}
                          value={filmDraft.values[archetypeKey] ?? ""}
                          disabled={filmDraft.locked || filmDraft.sourceBehind}
                          onChange={(event) => { noteNativeInput(); liveFilm.current.ready = false; filmDraft.set(archetypeKey, event.target.value); }}
                        >
                          <option value="">Choose archetype…</option>
                          {filmDraft.values[archetypeKey] && !motionArchetypes.some(option => option.value === filmDraft.values[archetypeKey]) && <option value={filmDraft.values[archetypeKey]}>Unrecognized input: {filmDraft.values[archetypeKey]}</option>}
                          {motionArchetypes.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                        </select>
                      </label>
                    </div>
                  );
                })}
                <RecipeDraftReview controller={filmDraft} title="Scene intent" revision={project.revision}
                  saveButtonRef={saveSceneSetup}
                  onOriginalSaved={(receipt, launcher) => {
                    if (sceneSetupOrigin.current !== sceneSetupScope) return;
                    sceneSetupOrigin.current = null;
                    setSceneSetupReturn({ receipt, scope: sceneSetupScope, launcher });
                  }}
                  onDraftAction={noteNativeInput}
                  fields={filmFields} saveLabel="Save scene intent" clearLabel="Clear saved scene intent"
                  hasSavedGroup={Object.values(filmDraft.savedValues).some(Boolean)}
                  blockedReason={profileDraftBlocked ? "Save or resolve the output profile settings before saving scene intent. Your recipe inputs remain pending."
                    : busy !== null ? "Wait for the current delivery operation before saving a recipe change." : null} />
              </div>}

            </section>

            <DeliveryAudioTargets key={JSON.stringify([project.id, project.generation, project.active_branch, selected.id])}
              controller={targetsDraft} profileId={selected.id} revision={project.revision} sectionRef={audioTargetsSection}
              onReturnToMix={audioTargetsEntry?.onReturn}
              blockedReason={profileDraftBlocked ? "Save or resolve the output profile draft before saving audio targets."
                : busy !== null ? "Wait for the current delivery operation before saving audio targets." : null}
              onDraftAction={() => { noteNativeInput(); liveFilm.current.ready = false; }} />
            {targetsDraftBlocked && <p className="delivery-truth-note warning" role="status">
              Save or resolve pending audio targets before checking Film, rendering, assembling or exporting a native master. Those operations use the saved recipe.
            </p>}

            <section className="caption-export-panel" aria-label="Scene dissolve intent">
              <header>
                <div>
                  <h3 className="delivery-scene-setup-heading" tabIndex={-1} ref={dissolveHeading}>Scene dissolve</h3>
                  <span>Dissolve from Motion Canvas to Manim without changing the cut length.</span>
                </div>
              </header>
              <div className="delivery-field-grid">
                <label>
                  <span className="field-label">Dissolve boundary</span>
                  <select ref={dissolveBoundaryField} id={"dissolve-boundary-" + selected.id} value={dissolveDraft.values.boundary}
                    disabled={dissolveDraft.locked || dissolveDraft.sourceBehind}
                    onChange={event => { noteNativeInput(); liveFilm.current.ready = false; dissolveDraft.set("boundary", event.target.value); }}>
                    <option value="">No dissolve</option>
                    {dissolveCut.slice(1).map((incoming, index) => {
                      const outgoing = dissolveCut[index];
                      const boundary = outgoing.id + ":" + incoming.id;
                      return <option key={boundary} value={boundary}>{outgoing.name} → {incoming.name}</option>;
                    })}
                  </select>
                </label>
                <label>
                  <span className="field-label">Dissolve frames</span>
                  <input ref={dissolveDurationField} id={"dissolve-duration-" + selected.id} inputMode="numeric" value={dissolveDraft.values.duration_frames}
                    disabled={!dissolveDraft.values.boundary || dissolveDraft.locked || dissolveDraft.sourceBehind}
                    onChange={event => { noteNativeInput(); liveFilm.current.ready = false; dissolveDraft.set("duration_frames", event.target.value); }} />
                </label>
              </div>
              <RecipeDraftReview controller={dissolveDraft} title="Dissolve intent" revision={project.revision}
                fields={{
                  boundary: { label: "Dissolve boundary", controlId: "dissolve-boundary-" + selected.id },
                  duration_frames: { label: "Dissolve frames", controlId: "dissolve-duration-" + selected.id },
                }}
                saveLabel="Save dissolve intent" clearLabel="Clear saved dissolve intent"
                hasSavedGroup={Boolean(dissolveDraft.savedValues.boundary)}
                blockedReason={profileDraftBlocked ? "Save or resolve the delivery profile before saving its dissolve."
                  : busy !== null ? "Wait for the current delivery operation before saving the dissolve." : null}
                onDraftAction={noteNativeInput} />
              {dissolveReviewScope === sceneSetupScope && <div className="delivery-scene-setup">
                <Button size="compact" className="button compact" onClick={returnFromDissolveReview}>Back to Render</Button>
              </div>}
            </section>

            {mixedRendererCut && selected && <HybridNativeDelivery
              project={project} deliverableId={selected.id}
              canCheck={canCheckHybridSources && busy === null}
              canRender={nativeReadiness.hybrid && !currentHybridAttempt && busy===null}
              checking={busy==="hybrid-preflight"} attempt={currentHybridAttempt}
              receiptReview={hybridReceiptReview}
              onRecheckReceipts={() => setReceiptReviewRequest(previous => previous + 1)}
              source={currentHybridSource} runtimeIssue={hybridRuntimeIssue?.explanation ?? null}
              onConfigureRuntime={onConfigureRuntime && renderReady && busy === null && hybridRuntimeIssue
                ? () => onConfigureRuntime(selected.id, "hybrid") : undefined}
              blocked={profileDraftBlocked || recipeDraftBlocked || busy!==null}
              currentProjectState={currentProjectState}
              onCheck={inspectHybridSources} onRender={createHybridMaster}
              onOpenAudio={() => onOpenAudio()}
              onReviewVoice={selectedVoice
                ? () => onOpenAudio({ kind: "voice", profileId: selected.id, takeId: selectedVoice.id })
                : undefined}
              onInspectJobs={onInspectDeliveryJobs ? () => onInspectDeliveryJobs(selected.id) : undefined}
              savedMastersSectionId={desktopMode ? "delivery-saved-masters" : undefined}
            />}

            <section className="caption-export-panel" id="delivery-master" tabIndex={-1} aria-label="Mix into an MP4">
              <header>
                <div>
                  <strong>{mixedRendererCut ? "Original master review and delivery" : "Mix picture and sound"}</strong>
                  <span>{mixedRendererCut ? "Reopen original masters for the saved output profile." : "Combine the verified cut and measured audio into an H.264 MP4."}</span>
                </div>
              </header>
              <div className="delivery-editor-actions">
                <Button variant={reviewAvailable ? "primary" : "secondary"} className={reviewAvailable ? "button button-primary" : "button"}
                  disabled={!reviewAvailable || busy !== null}
                  onClick={() => setShowNativeAvReview((visible) => !visible)}>
                  <Play size={14} aria-hidden="true" />
                  {showNativeAvReview && reviewAvailable ? "Close native review" : "Review native MP4"}
                </Button>
                {!mixedRendererCut && !currentMotion && !reviewAvailable && <a className="button button-primary"
                  href="#delivery-render" onClick={goToFilmCheck}>Back to Render</a>}
              </div>
              <div className="delivery-editor-actions">
                {!mixedRendererCut && (!currentMotion || currentMotion.segments.length <= 1) && (
                  <Button variant={masterReady && !reviewAvailable ? "primary" : "secondary"} className={masterReady && !reviewAvailable ? "button button-primary" : "button"}
                    disabled={!masterReady || busy !== null}
                    onClick={assembleMaster}>
                    <Play size={14} />
                    {busy === "master" ? "Mastering…" : "Assemble native AV master"}
                  </Button>
                )}
                {!mixedRendererCut && currentMotion && currentMotion.segments.length > 1 && (
                  <Button variant={multiMasterReady && !reviewAvailable ? "primary" : "secondary"} className={multiMasterReady && !reviewAvailable ? "button button-primary" : "button"}
                    disabled={!multiMasterReady || busy !== null}
                    onClick={assembleMultiMaster}>
                    <Play size={14} />
                    {busy === "multi-master" ? "Mixing…"
                      : selected?.burn_in_captions ? "Assemble captioned MP4 for review"
                        : "Assemble multi-segment MP4"}
                  </Button>
                )}
              </div>
              {mltObservationBlocked && filmLimitNotice("delivery-master")}
              {filmTimingRecheckStage === "delivery-master" && <div className="delivery-truth-note">
                <span role="status">{filmTimingText.stale}</span>
                <a className="delivery-cut-link" href="#delivery-render" onClick={goToFilmCheck}>Go to Film check</a>
              </div>}
              {!mixedRendererCut && !masterPreviewToken && !multiSourceToken && (
                <div className="delivery-truth-note">
                  <CircleDashed size={14} /> Render the saved Motion Canvas cut or reopen its original saved capture before mastering.
                </div>
              )}
              {!verifiedWavIntent && (
                <div className="delivery-truth-note">
                  <CircleDashed size={14} /> Bind one saved, imported measured 48 kHz stereo WAV voice take to the output profile.
                </div>
              )}
              {!mixedRendererCut && multiSourceToken && !currentMultiSource && (
                <div className="delivery-truth-note">
                  <CircleDashed size={14} aria-hidden="true" />
                  <span>Verify the rendered sources before assembling the MP4.{" "}
                    <a className="delivery-cut-link" href="#delivery-check-native-sources" onClick={jumpToDeliverySection}>{multiSourceCopy.check}</a>
                  </span>
                </div>
              )}
              {multiSourceToken && verifiedWavIntent && !multiVoiceAligned && (
                <div className="delivery-truth-note warning">
                  <CircleDashed size={14} /> Verified voice or explicitly conformed saved mix must match the entire native
                  multi-segment cut within one 48 kHz PCM sample. Review the original voice cut binding in Audio; no padding or retiming.
                </div>
              )}
              {masterPreviewToken && verifiedWavIntent && !voiceAligned && (
                <div className="delivery-truth-note warning">
                  <CircleDashed size={14} /> The verified voice or explicitly conformed saved mix must match the exact video cut (within one 48 kHz sample). Review the original voice cut binding in Audio; no silent padding or retiming.
                </div>
              )}
              {!masterProfileSupported && (
                <div className="delivery-truth-note warning">
                  <CircleDashed size={14} /> This certified path requires H.264 video, AAC audio, 48 kHz, Rec.709 and MP4.
                </div>
              )}
              {currentAv && (
                <div className="portable-plan" aria-label="Native AV master evidence">
                  <div><span>Revision</span><strong className="num">r{currentAv.revision}</strong></div>
                  <div><span>Frames</span><strong>{currentAv.frame_count}</strong></div>
                  <div><span>Native master</span><strong>{masterDigest
                    ? masterDigest.slice(0, 16) + "… SHA-256"
                    : "Recorded. Open the master to inspect it."}</strong></div>
                  <div><span>Applicability</span><strong>
                    {currentAv.revision === project.revision ? "Current revision" : "Earlier revision"}
                  </strong></div>
                </div>
              )}
              {currentMultiMaster && (
                <div className="portable-plan" aria-label="Native multi-segment AV master evidence" role="status">
                  <div><span>Source</span><strong>{currentMultiMaster.video_segments} semantic MLT segments</strong></div>
                  <div><span>Frames</span><strong>{currentMultiMaster.frame_count}</strong></div>
                  <div><span>Master</span><strong className="mono">
                    {currentMultiMaster.master_sha256.slice(0, 16)}… SHA-256
                  </strong></div>
                  <div><span>Format</span><strong>H.264 video, AAC stereo at 48 kHz</strong></div>
                  <div><span>Delivery</span><strong>{
                    currentMultiMaster.review_only
                      ? "Review only. Caption legibility needs verification."
                      : currentMultiMaster.revision === project.revision
                        ? "Verified source. Ready to export."
                        : "Render the current revision before exporting."
                  }</strong></div>
                  <div><span>Render engine cleanup</span><strong>
                    {currentMultiMaster.provider_project_cleanup ===
                      "not_requested_requires_foreground_broker_consent"
                      ? "Pending foreground Broker consent"
                      : "Operator approval unconfirmed"}
                  </strong></div>
                  <div><span>Applicability</span><strong>
                    {currentMultiMaster.revision === project.revision
                      ? "Current revision" : "Earlier revision"}
                  </strong></div>
                </div>
              )}
              {showNativeAvReview && reviewAvailable && reviewToken && (
                <NativeAvReview
                  key={JSON.stringify([project.id, project.generation, project.active_branch, project.revision, selected.id, reviewToken])}
                  project={project}
                  exportToken={reviewToken}
                  reviewOnly={reviewOnly}
                  deliverableId={selected.id}
                  masterSha256={reviewMasterSha256}
                />
              )}
              <SavedNativeMasters sectionId="delivery-saved-masters" project={project} deliverableId={selected.id}
                blocked={profileDraftBlocked || recipeDraftBlocked || busy !== null}
                currentProjectState={currentProjectState} />
              <NativeAudioQcHistory project={project} deliverableId={selected.id} />
              {!activeReviewToken && retainedReview && <p className="delivery-truth-note">
                A read-only master selector was retained in this session. Opening review revalidates
                the original media and numeric audio report; no previous QC result or export permission is restored.
              </p>}
              {!reviewToken && <p className="delivery-truth-note" role="status">
                Open an original master to run audio checks.
              </p>}
              {currentMultiMaster?.review_only && currentMultiMaster.revision === project.revision && (
                <div className="delivery-truth-note warning" role="status">
                  <CircleDashed size={14} /> This captioned H.264/AAC master is review-only.
                  Its native source pixels were checked, but its installed master has
                  not passed independent decoded glyph verification. Local export
                  remains blocked, even with a DeliverLocal grant. Original media
                  can be reviewed under the owner SHA-256 token; this does not
                  certify real speech or accessible reading.
                </div>
              )}
            </section>

            <section className="caption-export-panel" id="delivery-export" tabIndex={-1} aria-label="Save the MP4">
              <header>
                <div>
                  <strong>Export MP4</strong>
                  {activeExportToken && <span>Save the verified H.264 video and AAC audio to a new file.</span>}
                </div>
              </header>
              {reviewReturn}
              {!activeExportToken && (
                <div className="delivery-export-next">
                  <p>Mix the MP4 first, then save it here.</p>
                  <a className="button" href={mixedRendererCut ? "#" + hybridMasterSectionId : "#delivery-master"}
                    onClick={jumpToDeliverySection}>Go to Mix</a>
                </div>
              )}
              <details className="delivery-mp4-settings detail-disclosure" open={activeExportToken ? true : undefined}>
                <summary hidden={Boolean(activeExportToken)}><DisclosureChevron />MP4 options</summary>
                <div className="caption-controls delivery-mp4-controls">
                  <label className="caption-path">
                    <span className="field-label">MP4 destination</span>
                    <input type="text"
                      aria-label="Verified MP4 export path"
                      value={masterDeliveryPath}
                      disabled={!desktopMode}
                      placeholder="/absolute/path/final-master.mp4"
                      onChange={(event) => { noteNativeInput(); setMasterDeliveryPath(event.target.value); }}
                    />
                  </label>
                  <Button variant="primary" className="button button-primary"
                    disabled={!exportReady || busy !== null}
                    onClick={exportMaster}>
                    <FileOutput size={14} />
                    {busy === "export-master" ? "Verifying…" : "Export verified MP4"}
                  </Button>
                </div>
                <label className="caption-toggle">
                  <input type="checkbox"
                    aria-label="Write portable MP4 integrity receipt"
                    checked={includeMediaIntegrity}
                    disabled={!desktopMode}
                    onChange={(event) => { noteNativeInput(); setIncludeMediaIntegrity(event.target.checked); }}
                  />
                  Include an integrity receipt (.json)
                </label>
                {includeMediaIntegrity && <p className="production-help">
                  The unsigned receipt records the file's SHA-256 and source revision for offline comparison.
                </p>}
              </details>
              <div className="delivery-verify-shortcut">
                <a className="button compact" href="#delivery-verify-mp4" onClick={jumpToDeliverySection}
                  aria-describedby={desktopMode ? undefined : "delivery-verify-shortcut-desktop"}>
                  <CircleCheck size={14} aria-hidden="true" /> Verify delivered MP4
                </a>
                {!desktopMode && <span id="delivery-verify-shortcut-desktop">Needs the desktop app</span>}
              </div>
              {currentAv && currentAv.revision !== project.revision && (
                <div className="delivery-truth-note warning">
                  <CircleDashed size={14} /> Previous MP4 master belongs to revision r{currentAv.revision}. Re-render current creative changes before exporting.
                </div>
              )}
              {currentExport && (
                <div className="portable-plan" aria-label="Verified MP4 delivery receipt">
                  <div><span>Destination</span><strong className="mono">{currentExport.destination}</strong></div>
                  <div><span>Bytes copied</span><strong>{currentExport.size_bytes}</strong></div>
                  <div><span>SHA-256</span><strong className="mono">{currentExport.sha256.slice(0, 16)}…</strong></div>
                  {currentExport.integrity_manifest_path && (
                    <div><span>Integrity JSON</span><strong className="mono">{currentExport.integrity_manifest_path}</strong></div>
                  )}
                  <div><span>Status</span><strong>{currentExport.source_current
                    && currentExport.revision === project.revision ? "Verified for this revision" : "Verified for an earlier revision"}</strong></div>
                </div>
              )}
            </section>

            <details className="delivery-media-verification detail-disclosure" data-delivery-disclosure>
              <summary><DisclosureChevron />Verify an existing MP4</summary>
              <section className="caption-export-panel" aria-label="Verify portable MP4 integrity">
                <header>
                  <div>
                    <h4 id="delivery-verify-mp4" tabIndex={-1}>Verify a delivered MP4</h4>
                    <span>Compare an existing MP4 with its portable receipt.</span>
                    {!desktopMode && <span>Open this project in Desktop to check local files.</span>}
                  </div>
                </header>
                <div className="caption-controls delivery-mp4-controls">
                  <label className="caption-path">
                    <span className="field-label">Verification receipt path</span>
                    <input type="text"
                      aria-label="Portable MP4 receipt path"
                      placeholder="/absolute/path/final-master.mp4.motionwright-integrity.json"
                      value={verifyManifestPath}
                      disabled={!desktopMode || busy !== null}
                      onChange={(event) => {
                        setVerifyManifestPath(event.target.value);
                        setVerifiedMedia(null);
                        setMessage(null);
                        setError(null);
                      }}
                    />
                  </label>
                  <Button variant="primary" className="button button-primary"
                    disabled={!desktopMode || !verifyManifestPath.trim() || busy !== null}
                    onClick={inspectPortableMedia}>
                    <CircleCheck size={14} aria-hidden="true" />
                    {busy === "verify-media" ? "Comparing bytes…" : "Verify local MP4"}
                  </Button>
                </div>
                <label className="caption-path">
                  <span className="field-label">Trusted SHA-256 (optional)</span>
                  <input type="text"
                    aria-label="Independent trusted MP4 SHA-256"
                    maxLength={64}
                    spellCheck={false}
                    className="mono"
                    placeholder="64 lowercase hexadecimal characters"
                    value={trustedMediaSha256}
                    disabled={!desktopMode || busy !== null}
                    onChange={(event) => {
                      setTrustedMediaSha256(event.target.value);
                      setVerifiedMedia(null);
                      setMessage(null);
                      setError(null);
                    }}
                  />
                </label>
                {verifyMediaError && <p className="portable-message error" role="alert">{verifyMediaError}</p>}
                {verifiedMedia && (
                  <div className="portable-plan" aria-label="Portable MP4 integrity result" role="status">
                    <div><span>Byte comparison</span><strong>SHA-256 CONTENT MATCH</strong></div>
                    <div><span>File</span><strong>{verifiedMedia.filename}</strong></div>
                    <div><span>Size</span><strong>{verifiedMedia.size_bytes.toLocaleString()} bytes</strong></div>
                    <div><span>SHA-256</span><strong className="mono">{verifiedMedia.sha256}</strong></div>
                    <div><span>Origin described</span><strong className="num">r{verifiedMedia.source_revision} (declared by receipt)</strong></div>
                    <div><span>Independent anchor</span><strong>{verifiedMedia.trusted_anchor_matched ? "MATCHED" : "NOT PROVIDED"}</strong></div>
                  </div>
                )}
                <div className="delivery-truth-note">
                  <CircleDashed size={14} aria-hidden="true" /> Local SHA-256 consistency does not authenticate the publisher, certify playback or constitute human approval. A receipt can be replaced together with its MP4; use a hash obtained independently when authenticity matters.
                </div>
              </section>
            </details>

            <details className="delivery-other-formats detail-disclosure" data-delivery-disclosure>
              <summary><DisclosureChevron />Other formats</summary>
              <p className="delivery-other-formats-hint">Caption files and a timeline file for other editors.</p>
            <section className="caption-export-panel" aria-label="Caption sidecar export">
              <header>
                <div>
                  <strong>Caption file</strong>
                  <span>Generated only from transcript segments with known timing evidence.</span>
                </div>
                <div className="caption-toggle-group">
                  <label className="caption-toggle">
                    <input type="checkbox" checked={draft.captions} onChange={(event) => setDraft({ ...draft, captions: event.target.checked })} />
                    Separate file
                  </label>
                  <label className="caption-toggle">
                    <input
                      type="checkbox"
                      checked={draft.burn_in_captions}
                      disabled={!draft.captions}
                      onChange={(event) => setDraft({ ...draft, burn_in_captions: event.target.checked })}
                    />
                    On the video
                  </label>
                </div>
              </header>
              <div className="caption-controls">
                <label>
                  <span className="field-label">Format</span>
                  <select disabled={!draft.captions} value={draft.caption_format} onChange={(event) => {
                    const format = event.target.value as DeliverableProfile["caption_format"];
                    setDraft({ ...draft, caption_format: format });
                    setSidecarPath("");
                  }}>
                    <option value="web_vtt">WebVTT</option>
                    <option value="srt">SubRip (.srt)</option>
                  </select>
                </label>
                <label className="caption-path">
                  <span className="field-label">Caption file destination</span>
                  <input
                    value={sidecarPath}
                    disabled={!desktopMode || !draft.captions}
                    placeholder={draft.caption_format === "srt" ? "/absolute/path/captions.srt" : "/absolute/path/captions.vtt"}
                    onChange={(event) => setSidecarPath(event.target.value)}
                  />
                </label>
                <Button
                  className="button"
                  disabled={!desktopMode || !captionReady || profileDraftBlocked || !sidecarPath.trim() || busy !== null}
                  onClick={exportCaptions}
                >
                  <FileOutput size={14} /> {busy === "caption" ? "Writing…" : "Save caption file"}
                </Button>
              </div>
              {!desktopMode && (
                <div className="delivery-truth-note"><CircleDashed size={14} /> Desktop filesystem capability is required.</div>
              )}
              {draft.burn_in_captions && (
                <div className="delivery-truth-note warning" role="status">
                  <CircleDashed size={14} /> Saved Burn-in renders timed transcript text when the current voice digest and exact frame times are valid. Sidecar export remains separate. A separately authorized native MLT H.264/AAC master is restricted to two or more verified Motion Canvas segments and a measured WAV. Its decoded pixel proof and human font/legibility review remain independent publication gates; other profiles cannot silently burn in captions.
                </div>
              )}
              {draft.captions && profileTranscript.length === 0 && (
                <div className="delivery-truth-note"><CircleDashed size={14} /> The selected voice take has no transcript segments; no caption file is implied.</div>
              )}
              {draft.captions && !draft.voice_track_id && transcriptTrackCount > 1 && (
                <div className="delivery-truth-note warning"><CircleDashed size={14} /> Multiple transcript tracks exist. Bind this profile to one voice take before exporting captions.</div>
              )}
              {draft.captions && unknownTimings > 0 && (
                <div className="delivery-truth-note warning"><CircleDashed size={14} /> {unknownTimings} transcript segment{unknownTimings === 1 ? "" : "s"} still have UNKNOWN timing.</div>
              )}
              {captionStyleIssue && <div className="delivery-truth-note warning" role="status" aria-label="Caption style format conflict">{captionStyleIssue}</div>}
              {profileDraftBlocked && <div className="delivery-truth-note">Save or resolve the profile before exporting its sidecar.</div>}
              <CaptionReadabilityReview
                project={project} profile={draft} saved={selected} report={captionReport} sectionRef={captionReviewSection}
                onOpenAudio={onOpenAudio} resume={captionResume}
              />
            </section>

            <section className="caption-export-panel" aria-label="OpenTimelineIO export">
              <header>
                <div>
                  <strong>Timeline file (.otio)</strong>
                  <span>Export the full saved cut. The loss report lists media and edits that the file cannot carry.</span>
                </div>
                <span className="status-pill status-unknown">Loss report</span>
              </header>
              <div className="caption-controls">
                <label className="caption-path">
                  <span className="field-label">Save to</span>
                  <input
                    aria-label="Timeline file destination"
                    value={otioPath}
                    disabled={!desktopMode}
                    placeholder="/absolute/path/project.otio"
                    onChange={(event) => setOtioPath(event.target.value)}
                  />
                </label>
                <Button
                  className="button"
                  disabled={!desktopMode || !otioPath.trim() || busy !== null}
                  onClick={exportTimeline}
                >
                  <FileOutput size={14} /> {busy === "otio" ? "Writing…" : "Export .otio"}
                </Button>
              </div>
              {!desktopMode && (
                <div className="delivery-truth-note"><CircleDashed size={14} /> Exporting needs the desktop app.</div>
              )}
              {otioLosses.length > 0 && (
                <div className="otio-loss-report" role="status" aria-label="OTIO loss report">
                  <strong>Loss report ({otioLosses.length})</strong>
                  <ul>{otioLosses.map((loss) => <li key={loss}>{loss}</li>)}</ul>
                </div>
              )}
            </section>
            </details>

            {(deliveryError || message) && <div className="delivery-feedback">{deliveryError
              ? <div className="portable-message error" role="alert"><strong>Delivery operation blocked.</strong><span>{deliveryError}</span></div>
              : <div className="portable-message success" role="status"><CircleCheck size={15} aria-hidden="true" /><span>{message}</span></div>}
            </div>}
          </div>
        )}
      </div>
    </section>
  );
}
