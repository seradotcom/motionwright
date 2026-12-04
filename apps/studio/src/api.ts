import { canvasInlineTextIssue } from "./canvasInlineText";
import { readModelRequestPreflight, savedSceneModelSubjects } from "./modelPreflight";
import {parseHybridPreflight,parseHybridMaster,HybridNativeOperationError,type HybridSourcePreflight,type HybridMasterResult} from "./hybridNative";
import {parseSavedMotionCaptureInventory,parseSavedMotionCaptureHint,parseRecoveredMotionCapture,type SavedMotionCaptureHint,type SavedMotionCaptureInventory} from "./savedMotionCapture";
import {parseHistoricalSavedMasterInventory, parseSavedMasterInventory, type HistoricalSavedMasterInventory, parseSavedMasterExportReceipt,type SavedMasterHint,type SavedMasterInventory} from "./savedNativeMedia";
import { MAX_BINARY_REVIEW_BYTES, parseNativeAvPlayback, verifiedNativeReviewBytes, type NativeAvPlayback } from "./nativeAvMedia";
import { applyDeliverySettingPropagation, assertDeliveryProfileUnlocked } from "./deliveryFamily";
import { deliveryTextSourceConflict } from "./deliveryTextSources";
import { assertAuthoredNarrativeCut } from "./narrativeEditing";
import { localizedVoiceConflict } from "./localizedVoice";
import { requiresRendererFidelityReview } from "./rendererFidelityReview";
import type { NativeAudioQcReceiptHint, NativeAudioQcReceiptInventoryResponse } from "./types";
import { validateTranscriptEmphasis } from "./transcriptEmphasis";
import { verifyOtioCutAcknowledgement, type OtioEditPreview } from "./otioCutReview";
import { savedOriginalMixAuditionRequest } from "./audioRecipeContract";
import { ORIGINAL_MIX_WINDOW_FRAMES, validateOriginalMixAuditionWindow, type OriginalMixAuditionWindow } from "./nativeMixTypes";
import { requireCurrentVoiceCut } from "./voiceCut";
import { measuredVoiceAuditionSource, originalVoiceAuditionRequest, originalVoiceWindowRequest, verifyOriginalVoiceAuditionBytes,
  verifyOriginalVoiceWindowBytes, verifyVoiceCutAuditionBytes, type OriginalVoiceWindow } from "./voiceAudition";
import { readNativeAvAudioQcResponse, readNativeAudioQcReceiptInventoryResponse } from "./nativeAvAudioQc";
import { claimFields, claimRaw, parseClaimRaw } from "./claimSourceDraft";
import { claimRetirementBlocker, projectClaimRetirement, requireClaimReviewsCanRetire, retiredClaimResource } from "./claimRetirement";
import { claimReviewBindingDigest, claimReviewBindingInput, claimReviewReplacements } from "./claimReviewBinding";
export { nativePaidGenerationJournal, nativePaidGenerationPreflight, nativePaidGenerationReservePreflight } from "./generationJournalApi";
export {nativeNarrationSourceSnapshot,nativeNarrationReplacementImpact} from "./narrationReviewApi";
import { appendCreativePatchRecord, previewCreativePatchUndo } from "./creativeUndo";
import { canvasConceptRemovalIssue, canvasRemovalLockIssue, proposeCanvasReparent } from "./canvasWorkspaceDraft";
import { staticNativeGroupParent } from "./nativeGroupHierarchy";
import { browserCreativeDoctor } from "./creativeDoctor";
import { applyMusicCutToProject, inspectMusicCut, inspectMusicConform, applyMusicConformToProject } from "./musicClock";
import { applyProductionDesignChange, emptyProductionDesign, sameValue, validateCraftDisclosures, validateMetricSourceNoticesOnEdit,
  parseSceneBoundaryContextRequest, parseSceneBoundaryAuthoringContext } from "./creativeProduction";
import { savedDeliveryRecipe, validateDeliveryRecipe, validateMltDissolveCut } from "./deliveryRecipe";
import { acceptNativeWindowReceipt, createNativeWindowIntent, type NativeWindowIntent, type NativeWindowReceipt } from "./nativeWindowPreview";
import { validateBrandGovernance } from "./brandGovernance";
import { validateVisualLayoutTokens } from "./visualLayout";
import { validatedSfxCueUpsert, validateSfxProject } from "./semanticSfx";
import { applyEvaluatorChange, validateEvaluatorState } from "./creativeEvaluator";
import { applyDistillationChange, validateDistillations } from "./componentDistillation";
import { applyProductStageChange, validateProductStages } from "./productStage";
import { applyCameraReframeChange, validateCameraReframes } from "./cameraReframe";
import { applyStageCaptureChange, validateStageCaptureCards } from "./stageCapture";
import { applyCaptureBoardChange,validateCaptureBoards } from "./captureBoard";
import { registerCaptureRecord, retainCaptureClaimPreimage, validateCaptureRecords } from "./captureSource";
import { sameCueTimingBasis, sameTranscriptAlignmentBasis } from "./audioDraft";
import { registerIdentityOrigin, revokeIdentityOrigin, validateIdentityRegistry } from "./identityOrigin";
import { applyMeasuredTable, applyMeasuredBinding, detachMeasuredBinding, validateMeasuredData } from "./measuredData";
import type { CreativePatch, ScopedCanvasEdit } from "./creativeProduction";
import { invoke } from "@tauri-apps/api/core";
import { assertWorkflowResponse, readWorkflowPayload, workflowCommand, workflowDiagnostic, workflowGrantToken, WorkflowNotDispatchedError } from "./workflowActionDraft";
import { openProjectFromLibrary } from "./projectLibrary";
import { checkedBundlePlan, PortableImportGrantError } from "./projectBundleImport";
import { portableImportGrantSubject } from "./portableImportGrant";
import { PortableExportNotStartedError } from "./portableExportRecovery";
import type { ProjectionRevision } from "./projectMutation";
import { graphUuid } from "./semanticGraph";
import {
  importFileWithRetention, recoverFileImportWithRetention,
  type FileImportTransport, type RetainedFileImport, type NativeCapsuleSourceSpec7,
} from "./fileImport";
import { fixtureBootstrap } from "./fixture";
import {verifiedCapturePngBytes,type CapturePngRequest} from "./captureSourcePreview";
import type {
  AssetIntegrityPage,
  StudioBootstrap,
  BranchState,
  BranchCombination,
  BranchCombinationPreviewRequest,
  CanvasKeyframe,
  CanvasNode,
  NodeProperty,
  CanvasTransform,
  CaptionExportResult,
  Change,
  DataClass,
  EffectGrantReceipt,
  EffectKind,
  LockKind,
  ModelContextDisclosure,
  ModelRequestDraft,
  ModelRequestPreflight,
  MotionCanvasFilmOptions,
  MotionCanvasRenderEvidence,
  NativeWindowRenderResponse,
  MotionCanvasProjectionPreflight,
  MultiSegmentReadinessReport,
  MltAvMasterEvidence,
  NativeMultisegmentAvMasterEvidence,
  NativeAvAudioQcResponse,
  MasterExportReceipt,
  PortableMediaVerification,
  OtioExportResult,
  PortableBundleExport,
  PortableBundlePlan,
  Project,
  ProjectEvent,
  RationalTime,
  SceneBoundaryContextRequest,
  SceneBoundaryAuthoringContext,
  ProductionJobProjection,
  OwnerMotionStatusObservation,
  ProductionJobsHistoryCursor,
  ProductionJobsHistoryPage,
  ProductionRuntimeCompatibility,
  CreativeRuntimeDoctorReport,
  WaveformPage,
  MltCleanupInventory,
  WorkflowAction,
  WorkflowActionResult,
  WorkflowOverview,
} from "./types";
import { applyGeneralSceneTiming, assertSceneTimingUnlocked } from "./sceneTimingAuthority";
import { applySceneBeatTimeline, compareBeatTimelineTime, type SceneBeatTimelineChange } from "./sceneBeatTimeline";
import { addTimelineTime, formatBeatTime, inspectBeatTiming } from "./sceneBeatTiming";
import { assertSceneBeatEditUnlocked, assertSceneBeatRosterUnlocked } from "./sceneBeatLocks";

const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
let browserState = structuredClone(fixtureBootstrap);
const browserEvents: ProjectEvent[] = [];

const projectResource = (project: Project) => "project:" + project.id;
const sceneResource = (sceneId: string) => "scene:" + sceneId;

function recipeDesignStates(project: Project) {
  return [project, ...project.branch_workspaces.flatMap(workspace => [workspace.base_state, workspace.current_state])];
}

function validateSavedRecipeStates(project: Project): void {
  for (const state of recipeDesignStates(project)) {
    const recipes = Object.entries(state.production_design?.delivery_recipes ?? {});
    if (recipes.length > 128 || new Set(recipes.map(([id]) => id.toLowerCase())).size !== recipes.length) {
      throw new Error("Delivery recipe profiles must be unique and within the 128-profile limit.");
    }
    for (const [profileId, recipe] of recipes) {
      validateDeliveryRecipe({ ...project, scenes:state.scenes, deliverables:state.deliverables }, profileId, recipe);
    }
  }
}

const extensionKindForRenderer = (renderer: Project["scenes"][number]["renderer"]) => {
  if (renderer === "remotion") return "remotion-renderer";
  if (renderer === "manim-gl") return "manim-gl-renderer";
  return null;
};

const rendererEnabled = (project: Project, renderer: Project["scenes"][number]["renderer"]) => {
  const kind = extensionKindForRenderer(renderer);
  return kind === null || project.extensions.some(
    (extension) => extension.kind === kind && extension.enabled && extension.rights_status === "cleared",
  );
};

function assertUnlocked(project: Project, resource: string, kinds: LockKind[]) {
  const hit = project.locks.find((lock) => lock.resource === resource && kinds.includes(lock.kind));
  if (hit) throw new Error(`resource is locked: ${resource} (${hit.kind})`);
}

function captureBranchState(project: Project): BranchState {
  return structuredClone({
    scenes: project.scenes,
    markers: project.markers,
    locks: project.locks,
    deliverables: project.deliverables,
    brief: project.brief,
    narrative: project.narrative,
    audio: project.audio,
    visual_language: project.visual_language,
    proposal_sets: project.proposal_sets,
    model_invocations: project.model_invocations,
    production_design: project.production_design ?? emptyProductionDesign(),
  });
}

function restoreBranchState(project: Project, state: BranchState) {
  project.scenes = structuredClone(state.scenes);
  project.markers = structuredClone(state.markers);
  project.locks = structuredClone(state.locks);
  project.deliverables = structuredClone(state.deliverables);
  project.brief = structuredClone(state.brief);
  project.narrative = structuredClone(state.narrative);
  project.audio = structuredClone(state.audio);
  project.visual_language = structuredClone(state.visual_language);
  project.proposal_sets = structuredClone(state.proposal_sets);
  project.model_invocations = structuredClone(state.model_invocations);
  project.production_design = structuredClone(state.production_design ?? emptyProductionDesign());
}

function saveActiveWorkspace(project: Project) {
  const state = captureBranchState(project);
  const branch = project.branches.find((candidate) => candidate.id === project.active_branch);
  if (!branch) throw new Error("active branch is missing");
  const existing = project.branch_workspaces.find((workspace) => workspace.branch_id === branch.id);
  if (existing) {
    existing.current_state = state;
  } else {
    project.branch_workspaces.push({
      branch_id: branch.id,
      base_revision: branch.base_revision,
      base_state: structuredClone(state),
      current_state: state,
    });
  }
}

function branchStateEqual(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function assertAudioMergeUnlocked(project: Project, before: Project["audio"], after: Project["audio"]) {
  const resource = projectResource(project);
  const contentAndTiming: LockKind[] = ["content", "timing"];
  const oldSfx = before.sfx_cues ?? [];
  const newSfx = after.sfx_cues ?? [];
  const sfxChanged = !branchStateEqual(oldSfx, newSfx);
  if (!branchStateEqual(before.voice_tracks, after.voice_tracks)
      || !branchStateEqual(before.transcript, after.transcript)
      || !branchStateEqual(before.voice_alignment_results ?? [], after.voice_alignment_results ?? [])
      || sfxChanged) {
    assertUnlocked(project, resource, contentAndTiming);
  }
  if (before.active_voice_track_id !== after.active_voice_track_id || !branchStateEqual(before.mix, after.mix)) {
    assertUnlocked(project, resource, ["content"]);
  }
  if (!branchStateEqual(before.cues, after.cues)) {
    assertUnlocked(project, resource, ["timing"]);
  }
  if (sfxChanged) {
    const oldCues = new Map(oldSfx.map(cue => [cue.id, cue]));
    const newCues = new Map(newSfx.map(cue => [cue.id, cue]));
    for (const [cues, counterpart] of [[oldCues, newCues], [newCues, oldCues]]) {
      for (const [id, cue] of cues) {
        if (!branchStateEqual(cue, counterpart.get(id))) {
          assertUnlocked(project, sceneResource(cue.scene_id), contentAndTiming);
        }
      }
    }
  }
}

function sceneContentChanged(before: BranchState["scenes"][number], after: BranchState["scenes"][number]): boolean {
  return before.name !== after.name || before.objective !== after.objective || before.status !== after.status
    || before.nodes.length !== after.nodes.length
    || before.nodes.some((left, index) => {
      const right = after.nodes[index];
      return left.id !== right.id || left.name !== right.name || left.kind !== right.kind
        || left.parent_id !== right.parent_id || left.text !== right.text
        || !branchStateEqual(left.property_locks, right.property_locks);
    });
}

function canvasStyleChanged(before: BranchState["scenes"][number], after: BranchState["scenes"][number]): boolean {
  const styles = new Map(before.nodes.map(node => [node.id, node.style]));
  return after.nodes.some(node => styles.has(node.id) && !branchStateEqual(styles.get(node.id), node.style));
}

function canvasMotionTracksChanged(before: BranchState["scenes"][number], after?: BranchState["scenes"][number]): boolean {
  const previous = before.nodes.filter(node => node.keyframes.length);
  const proposed = new Map(after?.nodes.filter(node => node.keyframes.length).map(node => [node.id, node.keyframes]));
  return previous.length !== proposed.size
    || previous.some(node => !branchStateEqual(node.keyframes, proposed.get(node.id)));
}

function canvasLayoutChanged(before: BranchState["scenes"][number], after: BranchState["scenes"][number]): boolean {
  return !branchStateEqual(before.camera, after.camera) || before.nodes.length !== after.nodes.length
    || before.nodes.some((left, index) => {
      const right = after.nodes[index];
      return left.id !== right.id || left.kind !== right.kind || left.parent_id !== right.parent_id
        || left.coordinate_space !== right.coordinate_space || left.z_index !== right.z_index
        || left.x !== right.x || left.y !== right.y || left.width !== right.width || left.height !== right.height
        || left.rotation_deg !== right.rotation_deg || left.opacity !== right.opacity
        || !branchStateEqual(left.keyframes, right.keyframes) || !branchStateEqual(left.relations, right.relations);
    });
}

const lockFields = {
  position: ["x", "y", "coordinate_space", "relations"],
  size: ["width", "height"],
  rotation: ["rotation_deg"],
  opacity: ["opacity"],
  text: ["text"],
  style: ["style"],
  parent: ["parent_id"],
  order: ["z_index"],
} as const satisfies Record<NodeProperty, readonly (keyof CanvasNode)[]>;

const frameLocks = {
  x: "position", y: "position", width: "size", height: "size", rotation_deg: "rotation", opacity: "opacity",
} as const satisfies Record<CanvasNode["keyframes"][number]["property"], NodeProperty>;

function assertCanvasMergeKeepsLockedFields(before: CanvasNode, proposed: CanvasNode): void {
  for (const property of before.property_locks) {
    const affected = (key: CanvasNode["keyframes"][number]) => frameLocks[key.property] === property;
    if (!proposed.property_locks.includes(property)
      || lockFields[property].some(field => !branchStateEqual(before[field], proposed[field]))
      || !branchStateEqual(before.keyframes.filter(affected), proposed.keyframes.filter(affected))) {
      throw new Error(`resource is locked: node:${before.id} (${property}) must retain its locked value and lock when merging`);
    }
  }
}

function mergeSceneObjectives(
  base: BranchState["scenes"], target: BranchState["scenes"], source: BranchState["scenes"],
): BranchState["scenes"] | null {
  if (base.length !== target.length || base.length !== source.length) return null;

  const merged: BranchState["scenes"] = [];
  for (const [index, baseScene] of base.entries()) {
    const targetScene = target[index], sourceScene = source[index];
    const objective = baseScene.objective;
    // Comparing every other field preserves the scene identities, order and timing.
    if (!branchStateEqual(baseScene, { ...targetScene, objective }) ||
        !branchStateEqual(baseScene, { ...sourceScene, objective })) return null;
    const targetEdited = targetScene.objective !== objective;
    const sourceEdited = sourceScene.objective !== objective;
    if (targetEdited && sourceEdited && targetScene.objective !== sourceScene.objective) return null;
    merged.push({ ...targetScene, objective: sourceEdited ? sourceScene.objective : targetScene.objective });
  }
  return merged;
}

function mergeBranchState(base: BranchState, target: BranchState, source: BranchState): BranchState {
  const fields: Array<keyof BranchState> = [
    "scenes", "markers", "locks", "deliverables", "brief", "narrative",
    "audio", "visual_language", "proposal_sets", "model_invocations", "production_design",
  ];
  const result = structuredClone(target);
  const conflicts: string[] = [];
  for (const field of fields) {
    const baseValue = base[field];
    const targetValue = target[field];
    const sourceValue = source[field];
    if (branchStateEqual(sourceValue, baseValue) || branchStateEqual(sourceValue, targetValue)) continue;
    if (branchStateEqual(targetValue, baseValue)) {
      Object.assign(result, { [field]: structuredClone(sourceValue) });
      continue;
    }
    if (field === "scenes") {
      const scenes = mergeSceneObjectives(base.scenes, target.scenes, source.scenes);
      if (scenes !== null) {
        result.scenes = structuredClone(scenes);
        continue;
      }
    }
    conflicts.push(field);
  }
  if (conflicts.length) throw new Error("semantic merge conflict in: " + conflicts.join(", "));
  return result;
}

/** Read a specific saved identity or request an unselected library shell. */
export async function bootstrap(projectId: string | null = null): Promise<StudioBootstrap> {
  if (!isTauri()) {
    const demo = structuredClone(browserState);
    return { ...demo, project_selection: { status: "selected", project_id: demo.project.id } };
  }
  const value = await invoke<StudioBootstrap>("bootstrap", { request: { project_id: projectId } });
  const selection = value?.project_selection;
  if (!value?.native_sdk || !["tauri", "browser-demo"].includes(value.native_sdk.mode)
      || typeof value.native_sdk.application !== "string"
      || typeof value.native_sdk.pinned_revision !== "string" || typeof value.native_sdk.version !== "string"
      || !selection) throw new Error("The desktop returned an invalid project startup response.");
  if (projectId === null) {
    if (selection.status !== "unselected" || value.project !== null) {
      throw new Error("The desktop selected a project without an explicit identity. No fallback was accepted.");
    }
  } else if (selection.status === "unavailable") {
    if (selection.project_id !== projectId || value.project !== null || typeof selection.message !== "string") {
      throw new Error("The desktop returned an invalid unavailable-project response.");
    }
  } else if (selection.status !== "selected" || selection.project_id !== projectId
      || !value.project || value.project.id !== projectId
      || typeof value.project.generation !== "string" || !value.project.generation
      || !Number.isSafeInteger(value.project.revision) || value.project.revision < 0
      || !Array.isArray(value.project.scenes) || !Array.isArray(value.project.deliverables)) {
    throw new Error("The desktop did not return the explicitly requested project.");
  }
  return value;
}

function browserModelDisclosure(
  project: Project,
  resourceRef: string,
  dataClass: DataClass,
): ModelContextDisclosure {
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
  if (resourceRef === projectResource(project)) {
    if (dataClass === "metadata") {
      const value = {
        id: project.id,
        title: project.title,
        revision: project.revision,
        active_branch: project.active_branch,
        scene_count: project.scenes.length,
        asset_count: project.assets.length,
      };
      return {
        resource_ref: resourceRef, data_class: dataClass, label: project.title,
        media_type: null, estimated_bytes: encode(value), content_sha256: null,
        preview: null, preview_truncated: false, untrusted_data: true,
      };
    }
    if (dataClass === "text") {
      const value = JSON.stringify({
        title: project.title, brief: project.brief, narrative: project.narrative,
      });
      return {
        resource_ref: resourceRef, data_class: dataClass, label: project.title,
        media_type: null, estimated_bytes: new TextEncoder().encode(value).length,
        content_sha256: null, preview: value.slice(0, 640),
        preview_truncated: value.length > 640, untrusted_data: true,
      };
    }
    throw new Error("Project resource exposes only metadata or text context.");
  }

  if (resourceRef.startsWith("scene:")) {
    const scene = project.scenes.find((candidate) => candidate.id === resourceRef.slice(6));
    if (!scene) throw new Error("Model request references an unknown scene.");
    if (dataClass === "metadata") {
      const value = {
        id: scene.id, name: scene.name, start: scene.start, duration: scene.duration,
        renderer: scene.renderer, status: scene.status,
        beat_count: scene.beats.length, node_count: scene.nodes.length,
      };
      return {
        resource_ref: resourceRef, data_class: dataClass, label: scene.name,
        media_type: null, estimated_bytes: encode(value), content_sha256: null,
        preview: null, preview_truncated: false, untrusted_data: true,
      };
    }
    if (dataClass === "text") {
      const value = JSON.stringify({
        name: scene.name,
        objective: scene.objective,
        beats: scene.beats.map((beat) => ({
          id: beat.id, label: beat.label, objective: beat.objective,
        })),
        node_text: scene.nodes.flatMap((node) =>
          node.text ? [{ id: node.id, name: node.name, text: node.text }] : []
        ),
      });
      return {
        resource_ref: resourceRef, data_class: dataClass, label: scene.name,
        media_type: null, estimated_bytes: new TextEncoder().encode(value).length,
        content_sha256: null, preview: value.slice(0, 640),
        preview_truncated: value.length > 640, untrusted_data: true,
      };
    }
    throw new Error("Scene resource exposes only metadata or text in browser demo mode.");
  }

  if (resourceRef.startsWith("node:") || resourceRef.startsWith("beat:")) {
    const subject = savedSceneModelSubjects(project).get(resourceRef);
    if (!subject) throw new Error("The saved Canvas object or scene beat is unknown or ambiguous.");
    if (dataClass !== "metadata" && dataClass !== "text") {
      throw new Error("A Canvas object or scene beat exposes only metadata or text context.");
    }
    const label = subject.kind === "object" ? subject.node.name : subject.beat.label;
    if (dataClass === "metadata") {
      const metadata = subject.kind === "object" ? {
        id: subject.node.id, name: subject.node.name, kind: subject.node.kind, parent_id: subject.node.parent_id,
        x: subject.node.x, y: subject.node.y, width: subject.node.width, height: subject.node.height,
        rotation_deg: subject.node.rotation_deg, opacity: subject.node.opacity, z_index: subject.node.z_index,
      } : { id: subject.beat.id, start: subject.beat.start, duration: subject.beat.duration };
      return {
        resource_ref: resourceRef, data_class: dataClass, label, media_type: null, estimated_bytes: encode(metadata),
        content_sha256: null, preview: null, preview_truncated: false, untrusted_data: true,
      };
    }
    const text = subject.kind === "object" ? (subject.node.text ?? "") : subject.beat.label + "\n" + subject.beat.objective;
    const characters = Array.from(text);
    return {
      resource_ref: resourceRef, data_class: dataClass, label, media_type: "text/plain",
      estimated_bytes: new TextEncoder().encode(text).length, content_sha256: null,
      preview: characters.slice(0, 640).join(""), preview_truncated: characters.length > 640, untrusted_data: true,
    };
  }

  if (resourceRef.startsWith("asset:")) {
    const asset = project.assets.find((candidate) => candidate.id === resourceRef.slice(6));
    if (!asset) throw new Error("Model request references an unknown asset.");
    if (dataClass !== "metadata") {
      throw new Error("Browser demo mode cannot inspect local asset bytes. Use desktop preflight for source data.");
    }
    return {
      resource_ref: resourceRef, data_class: dataClass, label: asset.name,
      media_type: asset.media_type, estimated_bytes: encode(asset),
      content_sha256: asset.content_sha256, preview: null,
      preview_truncated: false, untrusted_data: true,
    };
  }

  throw new Error("Model request references an unsupported resource.");
}

export async function modelRequestPreflight(
  project: Project,
  draft: ModelRequestDraft,
): Promise<ModelRequestPreflight> {
  if (isTauri()) {
    const source = { id: project.id, generation: project.generation, revision: project.revision };
    const requested = structuredClone(draft);
    const response = await invoke<unknown>("model_request_preflight", {
      request: { project_id: source.id, draft: requested },
    });
    return readModelRequestPreflight(response, source, requested);
  }
  const resourceRefs = [...new Set(draft.resource_refs)].sort();
  const classOrder: DataClass[] = ["audio", "frame", "metadata", "source_code", "text"];
  const dataClasses = [...new Set(draft.data_classes)].sort(
    (left, right) => classOrder.indexOf(left) - classOrder.indexOf(right),
  );
  if (!resourceRefs.length || !dataClasses.length) {
    throw new Error("Model request scope and data classes are required.");
  }
  const disclosures = resourceRefs.flatMap((resource) =>
    dataClasses.map((dataClass) => browserModelDisclosure(project, resource, dataClass))
  );
  const sourceDataClasses = dataClasses.filter((dataClass) => dataClass !== "metadata");
  return {
    schema: "motionwright-model-preflight/1",
    project_id: project.id,
    generation: project.generation,
    base_revision: project.revision,
    provider_kind: draft.provider_kind,
    provider: draft.provider,
    model: draft.model,
    resource_refs: resourceRefs,
    data_classes: dataClasses,
    budget: structuredClone(draft.budget),
    disclosures,
    estimated_total_bytes: disclosures.reduce((sum, row) => sum + row.estimated_bytes, 0),
    source_data_classes: sourceDataClasses,
    explicit_source_consent_required:
      draft.provider_kind === "remote" && sourceDataClasses.length > 0,
    fallback_provider: null,
    studio_network_dispatch_supported: false,
    network_dispatched: false,
    fingerprint_sha256: "browser-demo-" + project.revision.toString(16).padStart(8, "0"),
  };
}

/** Local UI freshness check only. Backend grants and source authority remain mandatory. */
export type NativeDeliveryDispatchCheck = () => void;

async function issueEffectGrant(
  effect: EffectKind,
  project: Pick<Project, "id" | "generation" | "revision"> | null,
  subject: string,
): Promise<EffectGrantReceipt> {
  if (!isTauri()) {
    throw new Error("Native effect grants require the Motionwright desktop runtime.");
  }
  return invoke<EffectGrantReceipt>("issue_effect_grant", {
    request: {
      effect,
      project_id: project?.id ?? null,
      generation: project?.generation ?? null,
      revision: project?.revision ?? null,
      subject: subject.trim(),
    },
  });
}

type VoiceAlignmentSelection = {
  project_id: string;
  generation: string;
  revision: number;
  request_id: string;
};

type VoiceAlignmentSource = {
  selection: VoiceAlignmentSelection;
  voice_track_id: string;
  source_sha256: string;
  script_id: string;
  approval_id: string;
  script_sha256: string;
  connection_identity: string;
};

export type VoiceAlignmentPlan = VoiceAlignmentSource & { admission_sha256: string };
export type VoiceAlignmentRecovery = VoiceAlignmentSource & {
  recovery_receipt: { id: string; sha256: string; original_revision?: number };
};

function voiceAlignmentPendingKey(project: Project) {
  return ["motionwright", "voice-alignment", "v1", project.id, project.generation].join(":");
}

export function voiceAlignmentNeedsObservation(project: Project) {
  return readPendingEffect(voiceAlignmentPendingKey(project)) !== null;
}

export function reconcileVoiceAlignment(project: Project) {
  const key = voiceAlignmentPendingKey(project);
  const pending = readPendingEffect(key);
  if (typeof pending === "string"
      && project.audio.voice_alignment_results?.some(result => result.receipt.request_id === pending)) {
    clearPendingEffect(key, pending);
  }
}

function voiceSourceMatches(project: Project, plan: VoiceAlignmentSource, requestId: string) {
  const take = project.audio.voice_tracks.find(voice => voice.id === project.audio.active_voice_track_id);
  const script = project.narrative.editing?.script;
  const selection = plan?.selection;

  return take !== undefined && script?.approval != null && selection != null
    && Object.keys(plan).length === 8 && Object.keys(selection).length === 4
    && selection.project_id === project.id && selection.generation === project.generation
    && selection.revision === project.revision && selection.request_id === requestId
    && plan.voice_track_id === take.id && plan.source_sha256 === take.source_sha256
    && plan.script_id === script.id && plan.approval_id === script.approval.id && plan.script_sha256 === script.sha256
    && isVoiceDigest(plan.connection_identity);
}

function isVoiceDigest(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

function voicePlanMatches(project: Project, plan: VoiceAlignmentPlan, requestId: string) {
  return voiceSourceMatches(project, plan, requestId) && isVoiceDigest(plan.admission_sha256);
}

function voiceRecoveryMatches(project: Project, plan: VoiceAlignmentRecovery, requestId: string) {
  const receipt = plan?.recovery_receipt;
  if (receipt == null) return false;
  const original = receipt.original_revision;
  return voiceSourceMatches(project, plan, requestId)
    && (original === undefined ? Object.keys(receipt).length === 2
      : Object.keys(receipt).length === 3 && Number.isSafeInteger(original)
        && original >= 0 && original < project.revision)
    && typeof receipt.id === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(receipt.id)
    && receipt.id !== "00000000-0000-0000-0000-000000000000" && isVoiceDigest(receipt.sha256);
}

function requireRetainedVoiceRequest(project: Project) {
  const requestId = readPendingEffect(voiceAlignmentPendingKey(project));
  if (!isTauri() || typeof requestId !== "string" || !requestId) {
    throw new Error("The original voice request could not be read.");
  }
  return requestId;
}

function releaseVoiceAlignmentRefusal(project: Project, requestId: string, reason: unknown): void {
  if (!reason || typeof reason !== "object") return;
  const failure = reason as Record<string, unknown>;
  if (failure.schema === "motionwright.voice-alignment-failure/1" && failure.request_id === requestId
      && failure.certainty === "not_started" && typeof failure.message === "string"
      && failure.message.length > 0) {
    clearPendingEffect(voiceAlignmentPendingKey(project), requestId);
    throw new Error(failure.message);
  }
}

export async function inspectRetainedVoiceAlignment(project: Project): Promise<VoiceAlignmentRecovery> {
  const requestId = requireRetainedVoiceRequest(project);
  const request = { project_id: project.id, generation: project.generation, revision: project.revision, request_id: requestId };
  const plan = await invoke<VoiceAlignmentRecovery>("voice_alignment_preflight", { request, recover: true })
    .catch(reason => {
      releaseVoiceAlignmentRefusal(project, requestId, reason);
      if (typeof reason === "string" || reason instanceof Error) throw reason;
      throw new Error("The original alignment remains unconfirmed.");
    });
  if (requireRetainedVoiceRequest(project) !== requestId || !voiceRecoveryMatches(project, plan, requestId)) {
    throw new Error("The original alignment receipt differs from the retained request.");
  }
  return plan;
}

export async function saveRetainedVoiceAlignment(project: Project, plan: VoiceAlignmentRecovery, checkCurrent: () => void) {
  const requestId = requireRetainedVoiceRequest(project);
  if (!voiceRecoveryMatches(project, plan, requestId)) {
    throw new Error("Inspect the original completed alignment before saving.");
  }
  const { id, sha256, original_revision } = plan.recovery_receipt;
  const subject = ["voice-alignment-save/1", requestId, plan.voice_track_id, plan.source_sha256,
    plan.script_id, plan.approval_id, plan.script_sha256, plan.connection_identity, id, sha256,
    ...(original_revision === undefined ? [] : [String(original_revision)]),
  ].join("|");
  checkCurrent();
  const grant = await issueEffectGrant("project_edit", project, subject);
  checkCurrent();
  if (requireRetainedVoiceRequest(project) !== requestId) {
    throw new Error("The retained alignment changed while waiting for approval.");
  }
  await invoke("run_voice_alignment", { request: { expected: plan, save_grant: grant.token } });
}

export async function inspectVoiceAlignment(project: Project): Promise<VoiceAlignmentPlan> {
  if (!isTauri()) throw new Error("Voice alignment inspection requires the desktop runtime.");
  const request = { project_id: project.id, generation: project.generation, revision: project.revision, request_id: crypto.randomUUID() };
  const plan = await invoke<VoiceAlignmentPlan>("voice_alignment_preflight", { request });
  if (!voicePlanMatches(project, plan, request.request_id)) throw new Error("The alignment plan differs from the saved voice or approval.");
  return plan;
}

export async function measureVoiceAlignment(project: Project, plan: VoiceAlignmentPlan, checkCurrent: () => void) {
  if (!isTauri() || !voicePlanMatches(project, plan, plan.selection.request_id)) {
    throw new Error("Inspect the saved voice and approval before measuring.");
  }
  const key = voiceAlignmentPendingKey(project);
  const requestId = plan.selection.request_id;
  const subject = ["voice-alignment/1", requestId, plan.voice_track_id, plan.source_sha256,
    plan.script_id, plan.approval_id, plan.script_sha256, plan.connection_identity, plan.admission_sha256].join("|");
  const requireAvailable = () => {
    checkCurrent();
    if (readPendingEffect(key) !== null) throw new Error("Inspect the retained alignment before requesting another measurement.");
  };
  requireAvailable();
  const measurement = await issueEffectGrant("render_local", project, subject);
  requireAvailable();
  const save = await issueEffectGrant("project_edit", project, subject);
  requireAvailable();
  localStorage.setItem(key, requestId);
  if (readPendingEffect(key) !== requestId) throw new Error("The alignment request could not be retained.");
  try {
    await invoke("run_voice_alignment", {
      request: { expected: plan, measurement_grant: measurement.token, save_grant: save.token },
    });
  } catch (reason) {
    releaseVoiceAlignmentRefusal(project, requestId, reason);
    throw new Error("Voice alignment could not be confirmed. Refresh the saved project to inspect the original request.");
  }
}

function mltCloseKey(project: Pick<Project, "id" | "generation" | "revision">, rootRequestId: string) {
  return "motionwright:mlt-close:v1:" + JSON.stringify([
    project.id, project.generation, project.revision, rootRequestId,
  ]);
}

export function mltClosureNeedsReceipt(
  project: Pick<Project, "id" | "generation" | "revision">, rootRequestId: string,
) {
  return readPendingEffect(mltCloseKey(project, rootRequestId)) !== null;
}

export function reconcileMltClosureReceipt(project: Project, job: ProductionJobProjection) {
  const closure = job.mlt_closure;
  if (job.provider === "driver:mlt-video" && job.generation === project.generation && job.revision === project.revision
    && closure?.disposition === "confirmation_unavailable" && typeof closure.retryable_attempt_id === "string") {
    clearPendingEffect(mltCloseKey(project, job.root_request_id), closure.retryable_attempt_id);
  }
}

export async function closeOriginalMltProject(
  project: Project, rootRequestId: string, beforeDispatch: () => void,
): Promise<import("./types").MltCloseDisposition> {
  const key = mltCloseKey(project, rootRequestId);
  if (readPendingEffect(key) !== null) return "outcome_unknown";
  const grant = await issueEffectGrant("close_mlt_project", project, rootRequestId);
  beforeDispatch();
  if (readPendingEffect(key) !== null) return "outcome_unknown";

  // Keep the request fenced even if the WebView stops before receiving IPC.
  const pending = crypto.randomUUID();
  localStorage.setItem(key, pending);
  if (readPendingEffect(key) !== pending) {
    throw new Error("The MLT closure could not be retained before dispatch.");
  }

  let disposition: unknown;
  try {
    disposition = await invoke<unknown>("close_original_mlt_project", { request: {
      project_id: project.id,
      generation: project.generation,
      revision: project.revision,
      root_request_id: rootRequestId,
      effect_grant: grant.token,
      attempt_id: pending,
    } });
  } catch (cause) {
    const rejection = cause as Record<string, unknown> | null;
    if (rejection?.kind === "mlt_close_not_dispatched" && rejection.root_request_id === rootRequestId
        && rejection.project_id === project.id && rejection.generation === project.generation
        && rejection.revision === project.revision && rejection.attempt_id === pending
        && typeof rejection.message === "string") {
      clearPendingEffect(key, pending);
      throw new Error(rejection.message);
    }
    return "outcome_unknown";
  }
  if (disposition === "closed" || disposition === "confirmation_unavailable" || disposition === "refused") {
    clearPendingEffect(key, pending);
    return disposition;
  }
  return "outcome_unknown";
}

const desktopFileImport: FileImportTransport = {
  prepare: request => request.kind === "native_capsule_source"
    ? invoke("prepare_native_capsule_source_file", { request: {
      project_id: request.project_id, generation: request.generation, revision: request.revision,
      path: request.path, spec: request.spec,
      ...(request.expected_sha256 !== undefined ? { expected_sha256: request.expected_sha256 } : {}),
    } })
    : invoke("prepare_file_import", { request }),
  grant: preparation => issueEffectGrant("import_local", {
    id: preparation.project_id, generation: preparation.generation, revision: preparation.revision,
  }, preparation.path),
  dispatch: (kind, request) => {
    switch (kind) {
      case "asset": return invoke("import_asset_file", { request });
      case "voice": return invoke("import_voice_file", { request });
      case "native_capsule_source": return invoke("import_native_capsule_source_file", { request });
      default: {
        const unsupported: never = kind;
        throw new Error("Unsupported retained file import: " + String(unsupported));
      }
    }
  },
  recover: request => invoke(request.intent.kind === "native_capsule_source"
    ? "recover_native_capsule_source_file" : "recover_file_import", { request }),
  current: projectId => openProjectFromLibrary(projectId),
};

export async function importAssetFile(
  project: Project, path: string, name?: string, mediaType?: string,
): Promise<{ project: Project; retained: RetainedFileImport }> {
  if (!isTauri()) throw new Error("Local asset import requires the Motionwright desktop runtime.");
  return importFileWithRetention(project, { kind: "asset", path, name, media_type: mediaType }, desktopFileImport);
}

export async function importVoiceFile(
  project: Project, path: string, label?: string,
): Promise<{ project: Project; retained: RetainedFileImport }> {
  if (!isTauri()) throw new Error("Measured voice import requires the Motionwright desktop runtime.");
  return importFileWithRetention(project, { kind: "voice", path, label }, desktopFileImport);
}

/** Dedicated atomic source import. No browser save or two-step asset/capsule fallback. */
export async function importNativeCapsuleSourceFile(
  project: Project, path: string, spec: NativeCapsuleSourceSpec7, expectedSha256?: string,
): Promise<{ project: Project; retained: RetainedFileImport }> {
  if (!isTauri()) throw new Error("Saving a local native source requires the Motionwright desktop runtime.");
  return importFileWithRetention(project, { kind: "native_capsule_source", path, spec,
    ...(expectedSha256 !== undefined ? { expected_sha256: expectedSha256 } : {}) }, desktopFileImport);
}

/** Reads the original durable receipt; it never obtains or retries an import grant. */
export async function recoverOriginalFileImport(project: Project, retained: RetainedFileImport): Promise<Project | null> {
  if (!isTauri()) throw new Error("Import recovery requires the Motionwright desktop runtime.");
  return recoverFileImportWithRetention(project, retained, desktopFileImport);
}

export async function waveformPage(
  project: Project,
  trackId: string,
  pageIndex: number,
  pageSize = 256,
): Promise<WaveformPage | null> {
  if (!isTauri()) return null;
  const track = project.audio.voice_tracks.find(candidate => candidate.id === trackId);
  if (!track) throw new Error("The selected voice take is unavailable.");
  const page = await invoke<WaveformPage>("waveform_page", {
    request: {
      project_id: project.id,
      track_id: trackId,
      page_index: pageIndex,
      page_size: pageSize,
    },
  });
  const start = pageIndex * pageSize;
  if (!page || page.schema !== "motionwright.waveform-page.v1" || page.algorithm !== "sample-peak-max-abs-v1"
    || page.source_sha256 !== track.source_sha256 || page.sample_rate_hz !== track.sample_rate_hz
    || page.channels !== track.channels || page.page_index !== pageIndex || page.page_size !== pageSize
    || page.start_peak !== start || page.frames_per_peak !== 2048
    || !Number.isSafeInteger(page.total_frames) || page.total_frames <= 0
    || BigInt(page.total_frames) * BigInt(track.measured_duration.den)
      !== BigInt(track.measured_duration.num) * BigInt(track.sample_rate_hz)
    || page.peak_count !== Math.ceil(page.total_frames / page.frames_per_peak)
    || start >= page.peak_count || !Array.isArray(page.peaks)
    || page.peaks.length !== Math.min(pageSize, page.peak_count - start)
    || page.peaks.some(peak => !Number.isFinite(peak) || peak < 0 || peak > 1)
    || page.has_previous !== (pageIndex > 0) || page.has_next !== (start + pageSize < page.peak_count)) {
    throw new Error("The waveform page does not match the selected voice take or requested range.");
  }
  return page;
}

export interface NativeSourceExportReceipt {
  path: string; capsule_id: string; source_asset_id: string;
  source_sha256: string; size_bytes: string; editor_launched: false;
}

/** Export one retained native source as inert, digest-bound bytes.
 * This obtains a one-time local deliver grant, not an editor-launch grant. */
export async function exportNativeCapsuleSource(
  project: Project, sceneId: string, capsuleId: string,
  expectedAssetId: string, expectedSha256: string, destination: string, beforeDispatch?: () => void,
): Promise<NativeSourceExportReceipt> {
  if (!isTauri()) throw new Error("Native source export requires Motionwright desktop.");
  const path = destination.trim();
  if (!path) throw new Error("Choose an absolute export destination before requesting permission.");
  const selected = project.production_design?.capsules.filter(capsule =>
    capsule.id === capsuleId && capsule.scene_id === sceneId) ?? [];
  const matchingAssets = project.assets.filter(asset =>
    asset.id === expectedAssetId && asset.content_sha256 === expectedSha256);
  if (selected.length !== 1 || selected[0].source_asset_id !== expectedAssetId
      || selected[0].source_sha256 !== expectedSha256 || matchingAssets.length !== 1
      || !/^[0-9a-f]{64}$/.test(expectedSha256)) {
    throw new Error("The selected native capsule and source asset no longer match. Refresh the project before exporting.");
  }
  const subject = [
    "native-source", project.active_branch, sceneId, capsuleId, expectedAssetId, expectedSha256, path,
  ].join("|");
  if (new TextEncoder().encode(subject).length > 2_048) {
    throw new Error("The native source export destination is too long for one exact delivery grant.");
  }
  const grant = await issueEffectGrant("deliver_local", project, subject);
  beforeDispatch?.();
  return invoke<NativeSourceExportReceipt>("export_native_capsule_source", {
    request: {
      project_id: project.id, generation: project.generation, revision: project.revision,
      scene_id: sceneId, capsule_id: capsuleId, expected_active_branch: project.active_branch,
      expected_source_asset_id: expectedAssetId, expected_source_sha256: expectedSha256,
      path, effect_grant: grant.token,
    },
  });
}

export interface OtioOriginalMediaExportBinding {
  scene_id: string;
  asset_id: string;
  /** Legacy external source callers may omit the kind but must supply a path. */
  source_kind?: "project_cas" | "owner_file";
  source_path?: string;
  source_start_frame: number;
}
export interface OtioPortableMediaExportInput {
  destination: string;
  reviewer_declaration: string;
  media_owner: string;
  media_license: string;
  authorized: boolean;
  redistributable: boolean;
  allow_synthetic: boolean;
  bindings: OtioOriginalMediaExportBinding[];
}
export interface OtioPortableMediaExportReceipt {
  path: string;
  source_project_sha256: string;
  media_refs_verified: number;
  missing_references: number;
  source_media_relinked: false;
  editor_launched: false;
  project_modified: false;
  nle_import_verified: false;
  publication_authorized: false;
}

const OTIO_BRIDGE_PREFLIGHT = "OTIO bridge preflight unavailable: ";

export class OtioBridgePreflightError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OtioBridgePreflightError";
  }
}

async function issueOtioBridgeGrant(
  effect: "import_local" | "deliver_local", project: Project, subject: string,
): Promise<string> {
  // This request cannot start the bridge. Only the following effect command
  // can leave an unsettled operation that requires original-status readback.
  const grant = await issueEffectGrant(effect, project, subject).catch(reason => {
    const message = reason instanceof Error ? reason.message
      : typeof reason === "string" ? reason : "Local OTIO permission was not issued.";
    throw new OtioBridgePreflightError(message);
  });
  const token = grant?.token;
  if (typeof token !== "string" || !token.trim()) {
    throw new OtioBridgePreflightError("Desktop did not return a usable local OTIO permission.");
  }
  return token;
}

type OtioBridgeOperation = "preview" | "export";

export interface OtioBridgeUnsettled {
  schema: "motionwright.otio-bridge-unsettled/1";
  certainty: "outcome_unknown";
  project_id: string;
  generation: string;
  revision: number;
  operation: OtioBridgeOperation;
  attempt_id: string;
  workspace_name: string;
  message: string;
}

export class OtioBridgeUnsettledError extends Error {
  constructor(readonly original: OtioBridgeUnsettled) {
    super("The original OTIO process closure is unconfirmed.");
    this.name = "OtioBridgeUnsettledError";
  }
}

function parseUnsettledOtioBridge(value: unknown, project: Project): OtioBridgeUnsettled | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const item = value as Partial<OtioBridgeUnsettled>;
  if (Object.keys(item).length !== 9 || item.schema !== "motionwright.otio-bridge-unsettled/1"
    || item.certainty !== "outcome_unknown" || item.project_id !== project.id
    || item.generation !== project.generation || typeof item.revision !== "number"
    || !Number.isSafeInteger(item.revision) || item.revision < 0 || item.revision > project.revision
    || (item.operation !== "preview" && item.operation !== "export")
    || typeof item.attempt_id !== "string"
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(item.attempt_id)
    || typeof item.workspace_name !== "string" || typeof item.message !== "string") return null;
  const prefix = ".motionwright-otio-" + item.operation + "-";
  if (!item.workspace_name.startsWith(prefix)
    || !/^[A-Za-z0-9]{1,32}$/.test(item.workspace_name.slice(prefix.length))) return null;
  return item as OtioBridgeUnsettled;
}

export class OtioPreviewRejectedError extends Error {
  constructor() {
    super("The protected OTIO preview stopped without proposing a cut. Check the selected cut and original media, then inspect again.");
    this.name = "OtioPreviewRejectedError";
  }
}

function isRejectedOtioPreview(value: unknown, project: Project): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return Object.keys(item).length === 6 && item.schema === "motionwright.otio-preview-rejected/1"
    && item.certainty === "bridge_stopped" && item.project_id === project.id
    && item.generation === project.generation && item.revision === project.revision
    && typeof item.attempt_id === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(item.attempt_id)
    && item.attempt_id !== "00000000-0000-0000-0000-000000000000";
}

function rethrowOtioBridgeError(reason: unknown, project?: Project, operation?: OtioBridgeOperation): never {
  if (typeof reason === "string" && reason.startsWith(OTIO_BRIDGE_PREFLIGHT)) {
    throw new OtioBridgePreflightError(reason.slice(OTIO_BRIDGE_PREFLIGHT.length));
  }
  const original = project && parseUnsettledOtioBridge(reason, project);
  if (original && original.operation === operation) throw new OtioBridgeUnsettledError(original);
  if (operation === "preview" && project && isRejectedOtioPreview(reason, project)) {
    throw new OtioPreviewRejectedError();
  }
  throw reason;
}

export async function readOtioBridgeStatus(project: Project): Promise<OtioBridgeUnsettled[]> {
  if (!isTauri()) throw new Error("Reading retained OTIO attempts requires Motionwright desktop.");
  const result = await invoke<unknown>("read_otio_bridge_status", {
    request: { project_id: project.id, generation: project.generation, revision: project.revision },
  });
  if (!Array.isArray(result) || result.length > 2) throw new Error("Retained OTIO status is invalid.");
  const attempts = result.map(item => {
    const original = parseUnsettledOtioBridge(item, project);
    if (!original) throw new Error("Retained OTIO status belongs to a different saved project.");
    return original;
  });
  if (new Set(attempts.map(item => item.operation)).size !== attempts.length) {
    throw new Error("Retained OTIO status has duplicate attempts.");
  }
  return attempts;
}

/** Produce the real first-party OTIO media capsule with a single locally
 * permissioned export. User-selected original MP4s must already be saved
 * as SHA-bound Project assets; owner rights are expressly declared. */
export async function exportPortableOtioMediaBundle(
  project: Project, input: OtioPortableMediaExportInput, beforeDispatch?: () => void,
): Promise<OtioPortableMediaExportReceipt> {
  if (!isTauri()) throw new Error("Original media-bound OTIO export requires Motionwright desktop.");
  const destination = input.destination.trim();
  const bindings = input.bindings.map(binding => {
    const {scene_id, asset_id, source_start_frame, source_kind, source_path} = binding;
    if (source_kind === "project_cas" && source_path === undefined)
      return {scene_id, asset_id, source_start_frame, source_kind};
    if ((source_kind === undefined || source_kind === "owner_file") && typeof source_path === "string"
      && source_path.trim() && source_path.trim().length <= 1800 && !/[\u0000-\u001f\u007f]/.test(source_path.trim()))
      return {scene_id, asset_id, source_start_frame, ...(source_kind === undefined ? {} : {source_kind}),
        source_path: source_path.trim()};
    throw new OtioBridgePreflightError("Select either the saved Project MP4 or one explicit external original file, never both.");
  });
  if (!destination || !input.authorized || !input.redistributable
      || !input.reviewer_declaration.trim() || !input.media_owner.trim()
      || !input.media_license.trim() || bindings.length === 0
      || bindings.length > project.scenes.length || bindings.length > 32
      || new Set(bindings.map(binding => binding.scene_id)).size !== bindings.length
      || bindings.some(binding =>
        !project.scenes.some(scene => scene.id === binding.scene_id)
        || !project.assets.some(asset => asset.id === binding.asset_id
          && asset.media_type === "video/mp4" && /^[0-9a-f]{64}$/.test(asset.content_sha256 ?? ""))
        || !Number.isSafeInteger(binding.source_start_frame)
        || binding.source_start_frame < 0 || binding.source_start_frame > 216000
      )) {
    throw new OtioBridgePreflightError("Select the saved original video assets, their source modes and explicit redistribution rights before exporting.");
  }
  const effectGrant = await issueOtioBridgeGrant("deliver_local", project, destination);
  beforeDispatch?.();
  const receipt = await invoke<OtioPortableMediaExportReceipt>("export_portable_otio_media_bundle", {
    request: {
      project_id: project.id, generation: project.generation, revision: project.revision,
      destination, reviewer_declaration: input.reviewer_declaration.trim(),
      media_owner: input.media_owner.trim(), media_license: input.media_license.trim(),
      authorized: true, redistributable: true, allow_synthetic: input.allow_synthetic,
      bindings, effect_grant: effectGrant,
    },
  }).catch(reason => rethrowOtioBridgeError(reason, project, "export"));
  if (!receipt || receipt.path !== destination
      || !/^[0-9a-f]{64}$/.test(receipt.source_project_sha256)
      || receipt.media_refs_verified !== bindings.length
      || receipt.missing_references !== project.scenes.length - bindings.length
      || receipt.source_media_relinked !== false || receipt.editor_launched !== false
      || receipt.project_modified !== false || receipt.nle_import_verified !== false
      || receipt.publication_authorized !== false) {
    throw new Error("The OTIO portable media export result does not identify the original saved source. Inspect the destination; do not retry automatically.");
  }
  return receipt;
}

export interface InstalledOtioCutPreview {
  preview: OtioEditPreview;
  input_profile: "metadata-preserving-otio" | "kdenlive-otio-pair";
  received_otio_sha256: string | null;
  edited_otio_sha256: string;
  source_project_sha256: string;
  media_refs_verified: number;
  runtime: string;
  source_media_relinked: false;
  editor_launched: false;
  project_modified: false;
}

/** Check the fixed system runtime files without launching a decoder. */
export async function checkOtioMediaRuntime(): Promise<void> {
  if (!isTauri()) throw new Error("Checking OTIO runtime files requires Motionwright desktop.");
  const result = await invoke<unknown>("check_otio_media_runtime").catch(rethrowOtioBridgeError);
  if (result !== null) throw new Error("The OTIO runtime check returned an invalid result.");
}

/** Choose a local folder without opening the bundle or requesting an effect grant. */
export async function chooseOtioMediaBundleFolder(project: Project): Promise<string | null> {
  if (!isTauri()) throw new Error("Choosing an OTIO bundle folder requires Motionwright desktop.");
  const selected = await invoke<unknown>("choose_otio_media_bundle_folder", {
    request: { project_id: project.id, generation: project.generation, revision: project.revision },
  });
  if (selected === null) return null;
  if (typeof selected !== "string" || !selected || selected !== selected.trim()
      || new TextEncoder().encode(selected).length > 1800
      || /[\u0000-\u001f\u007f-\u009f]/.test(selected)) {
    throw new Error("The native picker returned an invalid OTIO bundle folder path.");
  }
  return selected;
}

/** Read a complete existing original media bundle through the compiled
 * first-party bridge, only after one scoped import-local owner grant.
 * This previews a cut. It never applies or relinks foreign media. */
export async function previewInstalledOtioMediaCut(
  project: Project, originalBundle: string, editedFilename: string,
  receivedFilename?: string, beforeDispatch?: () => void,
): Promise<InstalledOtioCutPreview> {
  if (!isTauri()) throw new Error("Verified OTIO media review requires Motionwright desktop.");
  const bundle = originalBundle.trim();
  const edited = editedFilename.trim();
  const received = receivedFilename?.trim();
  const validName = (name: string) => name.length <= 160
    && /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.otio$/.test(name);
  if (!bundle || !validName(edited) || (received !== undefined
      && (!validName(received) || received === edited || received === "timeline.otio"
        || edited === "timeline.otio"))) {
    throw new OtioBridgePreflightError("Select the original media bundle and distinct original and edited .otio filenames. Preserve timeline.otio as the Motionwright source.");
  }
  const subject = JSON.stringify(received === undefined
    ? ["otio-bridge-preview/1", bundle, edited]
    : ["otio-kdenlive-pair-preview/1", bundle, received, edited]);
  if (new TextEncoder().encode(subject).length > 2_048) {
    throw new OtioBridgePreflightError("The original OTIO bundle selection exceeds the local permission scope.");
  }
  const effectGrant = await issueOtioBridgeGrant("import_local", project, subject);
  beforeDispatch?.();
  const response = await invoke<InstalledOtioCutPreview>("preview_otio_media_cut", {
    request: {
      project_id: project.id, generation: project.generation, revision: project.revision,
      bundle_path: bundle, edited_file: edited,
      ...(received === undefined ? {} : { received_file: received }),
      effect_grant: effectGrant,
    },
  }).catch(reason => rethrowOtioBridgeError(reason, project, "preview"));
  if (!response || response.input_profile !== (received === undefined
        ? "metadata-preserving-otio" : "kdenlive-otio-pair")
      || typeof response.edited_otio_sha256 !== "string"
      || !/^[0-9a-f]{64}$/.test(response.edited_otio_sha256)
      || (received === undefined ? response.received_otio_sha256 !== null
        : typeof response.received_otio_sha256 !== "string"
          || !/^[0-9a-f]{64}$/.test(response.received_otio_sha256))
      || response.preview?.project_id !== project.id
      || response.preview.generation !== project.generation
      || response.preview.expected_project_revision !== project.revision
      || response.preview.source_project_sha256 !== response.source_project_sha256
      || response.media_refs_verified !== response.preview.media_refs_verified
      || response.source_media_relinked !== false
      || response.editor_launched !== false || response.project_modified !== false) {
    throw new Error("The installed OTIO bridge returned a response for a different source or an unadmitted effect.");
  }
  return response;
}

export async function chooseBundleExportDestination(
  project: Project, kind: "portable_project" | "otio_media",
): Promise<string | null> {
  if (!isTauri()) throw new Error("Choosing a bundle destination requires Motionwright desktop.");
  const path = await invoke<unknown>("choose_bundle_export_destination", {
    request: { project_id: project.id, generation: project.generation, revision: project.revision },
    kind,
  });
  if (path === null) return null;
  if (typeof path !== "string" || !path || path !== path.trim()
    || new TextEncoder().encode(path).length > 1800 || /[\u0000-\u001f\u007f-\u009f]/.test(path)) {
    throw new Error("The native picker returned an invalid bundle destination.");
  }
  return path;
}

export async function exportProjectBundle(
  project: Project,
  destination: string,
  beforeDispatch: () => void,
): Promise<PortableBundleExport> {
  if (!isTauri()) {
    throw new Error("Portable project bundles require the Motionwright desktop runtime.");
  }
  const path = destination.trim();
  const grant = await issueEffectGrant("deliver_local", project, path);
  beforeDispatch();
  let result: PortableBundleExport;
  try {
    result = await invoke<PortableBundleExport>("export_project_bundle", {
      request: {
        project_id: project.id,
        generation: project.generation,
        revision: project.revision,
        path,
        effect_grant: grant.token,
      },
    });
  } catch (cause) {
    if (cause && typeof cause === "object") {
      const failure = cause as Record<string, unknown>;
      if (failure.schema === "motionwright.portable-export-failure/1" && failure.certainty === "not_started"
        && failure.project_id === project.id && failure.generation === project.generation
        && failure.revision === project.revision && failure.path === path
        && typeof failure.message === "string" && failure.message.length > 0 && failure.message.length <= 500) {
        throw new PortableExportNotStartedError(failure.message);
      }
    }
    throw new Error("The bundle export outcome is unknown. Inspect the original destination.");
  }
  if (!result || result.destination !== path || result.project_id !== project.id
    || result.generation !== project.generation || result.revision !== project.revision) {
    throw new Error("The export destination and saved revision could not be confirmed. Inspect the original destination before trying again.");
  }
  return result;
}

export async function verifyProjectBundleExport(project: Project, path: string): Promise<PortableBundleExport> {
  if (!isTauri()) throw new Error("Verifying a portable export requires Motionwright desktop.");
  const request = { project_id: project.id, generation: project.generation, revision: project.revision, path };
  const result = await invoke<PortableBundleExport>("verify_project_bundle_export", { request });
  if (!result || result.destination !== request.path || result.project_id !== request.project_id
    || result.generation !== request.generation || !Number.isSafeInteger(result.revision)
    || result.revision < 0 || result.revision > request.revision
    || !Number.isSafeInteger(result.blob_count) || result.blob_count < 0
    || typeof result.total_blob_bytes !== "string" || !/^(0|[1-9][0-9]*)$/.test(result.total_blob_bytes)) {
    throw new Error("The bundle verification belongs to another destination or saved project revision.");
  }
  return result;
}

function requireBundleFingerprint(value: unknown): asserts value is string {
  if (typeof value !== "string" || value.length !== 64 || !/^[0-9a-f]{64}$/.test(value)) {
    throw new Error("The bundle inspection is incomplete. Inspect it again before importing.");
  }
}

export type PortableProjectSourceKind = "folder" | "archive";

export async function choosePortableProjectSource(kind: PortableProjectSourceKind): Promise<string | null> {
  if (!isTauri()) throw new Error("Choosing a portable project requires Motionwright desktop.");
  const path = await invoke<unknown>("choose_portable_project_source", { kind });
  if (path === null) return null;
  if (typeof path !== "string" || !path || path !== path.trim()
      || /[\u0000-\u001f\u007f-\u009f]/.test(path)) {
    throw new Error("The native picker returned an invalid portable project path.");
  }
  return path;
}

export async function inspectProjectBundle(path: string): Promise<PortableBundlePlan> {
  if (!isTauri()) {
    throw new Error("Portable project bundles require the Motionwright desktop runtime.");
  }
  return checkedBundlePlan(await invoke<unknown>("inspect_project_bundle", { request: { path } }));
}

export async function importProjectBundle(
  path: string, fingerprint: string, beforeDispatch: () => void,
): Promise<ProjectionRevision> {
  if (!isTauri()) {
    throw new Error("Portable project bundles require the Motionwright desktop runtime.");
  }
  // Keep the original inspection input. Neither this call nor a failed import
  // refreshes it, and the existing one-time grant is still required.
  requireBundleFingerprint(fingerprint);
  let grant: EffectGrantReceipt;
  try {
    const subject = await portableImportGrantSubject(path, fingerprint);
    grant = await issueEffectGrant("import_local", null, subject);
  } catch (reason) { throw new PortableImportGrantError(reason); }
  beforeDispatch();
  return invoke<ProjectionRevision>("import_project_bundle", {
    request: { path, fingerprint, effect_grant: grant.token },
  });
}

export async function exportCaptionSidecar(
  project: Project,
  profileId: string,
  path: string,
  beforeDispatch: NativeDeliveryDispatchCheck,
): Promise<CaptionExportResult> {
  if (!isTauri()) {
    throw new Error("Caption sidecar export requires the Motionwright desktop runtime.");
  }
  const grant = await issueEffectGrant("deliver_local", project, path);
  beforeDispatch();
  return invoke<CaptionExportResult>("export_caption_sidecar", {
    request: {
      project_id: project.id,
      generation: project.generation,
      revision: project.revision,
      profile_id: profileId,
      path,
      effect_grant: grant.token,
    },
  });
}

export async function exportOtio(
  project: Project, path: string, beforeDispatch: NativeDeliveryDispatchCheck,
): Promise<OtioExportResult> {
  if (!isTauri()) {
    throw new Error("OpenTimelineIO export requires the Motionwright desktop runtime.");
  }
  const grant = await issueEffectGrant("deliver_local", project, path);
  beforeDispatch();
  return invoke<OtioExportResult>("export_otio", {
    request: {
      project_id: project.id,
      generation: project.generation,
      revision: project.revision,
      path,
      effect_grant: grant.token,
    },
  });
}


export interface SignedObserverReview {
  owner_generation: number;
  verifier_id: string;
  producer_sha256: string;
  source_frame_sha256: string;
  frame_index: number;
  width: number;
  height: number;
  limitations: string[];
  project_source: {project_id: string; generation: string; revision: number} | null;
  verifier_revoked: boolean;
  gate_eligible: boolean;
}

export async function reviewSignedObserverEvidence(project: Project): Promise<SignedObserverReview | null> {
  if (!isTauri()) throw new Error("Signed evidence review requires the installed desktop app.");
  const result = await invoke<SignedObserverReview | null>("review_signed_observer_evidence", {
    request: {project_id: project.id, generation: project.generation, revision: project.revision},
  });
  if (result === null) return result;
  const source = result.project_source;
  const bound = source?.project_id === project.id && source.generation === project.generation &&
    source.revision === project.revision;
  if ((source !== null && !bound) || typeof result.verifier_revoked !== "boolean" ||
      result.gate_eligible !== (bound && !result.verifier_revoked)) {
    throw new Error("The reviewed observation does not match this saved project revision.");
  }
  return result;
}

/** Native OS picker only: the WebView never receives the chosen path, file
 * contents, Semwright session ticket or Broker socket details. Cancellation
 * returns false; the owner may keep editing without configuring a renderer.
 */
export async function chooseSemwrightConnection(project: Project): Promise<boolean> {
  if (!isTauri()) throw new Error("Native runtime selection requires the installed desktop app.");
  return invoke<boolean>("choose_semwright_connection", {
    request: {
      project_id: project.id,
      generation: project.generation,
      revision: project.revision,
    },
  });
}

/** Revokes only this project's saved local pointer, never a provider job or the
 * owner's connection file. A separately configured environment path remains.
 */
export async function clearSavedSemwrightConnection(project: Project): Promise<boolean> {
  if (!isTauri()) throw new Error("Native runtime settings require the installed desktop app.");
  return invoke<boolean>("clear_saved_semwright_connection", {
    request: {
      project_id: project.id,
      generation: project.generation,
      revision: project.revision,
    },
  });
}

/** The native folder picker records this project's configured font media root.
 * Folder paths and native authority stay outside the WebView.
 */
export async function chooseBrandFontMediaRoot(project: Project): Promise<boolean> {
  if (!isTauri()) throw new Error("Font media folder selection requires the installed desktop app.");
  const result = await invoke<unknown>("choose_brand_font_media_root", {
    request: {
      project_id: project.id,
      generation: project.generation,
      revision: project.revision,
    },
  });
  if (typeof result !== "boolean") throw new Error("The desktop runtime returned an invalid font folder selection result.");
  return result;
}

export async function productionRuntimeCompatibility(
  project: Project,
): Promise<ProductionRuntimeCompatibility> {
  if (isTauri()) {
    return invoke<ProductionRuntimeCompatibility>("production_runtime_status", {
      request: {
        project_id: project.id,
        expected_generation: project.generation,
        expected_revision: project.revision,
      },
    });
  }
  return {
    status: "browser_demo",
    reason:
      "Browser demo mode cannot inspect an owner-provisioned Semwright executable. No runtime compatibility is fabricated.",
    expected_version: fixtureBootstrap.native_sdk.version,
    observed_version: null,
    version_compatible: null,
    pinned_revision: fixtureBootstrap.native_sdk.pinned_revision,
    connection_identity: null,
    executable_sha256: null,
  };
}

export async function inspectCreativeRuntime(
  project: Project,
): Promise<CreativeRuntimeDoctorReport> {
  if (isTauri()) {
    return invoke<CreativeRuntimeDoctorReport>("creative_runtime_doctor", {
      request: {
        project_id: project.id,
        generation: project.generation,
        revision: project.revision,
      },
    });
  }
  return browserCreativeDoctor(project, fixtureBootstrap.native_sdk.pinned_revision);
}

export async function workflowOverview(project: Project): Promise<WorkflowOverview> {
  if (isTauri()) {
    return invoke<WorkflowOverview>("workflow_overview", {
      request: { project_id: project.id },
    });
  }
  return {
    status: "browser_demo",
    reason: "Browser demo mode does not attach a canonical Semwright session. No workflow evidence is mocked as live.",
    connection_identity: null,
    authority: null,
    traces: { traces: [] },
    candidates: { candidates: [] },
    patterns: { patterns: [] },
    suggestions: { suggestions: [] },
    proposals: { proposals: [] },
    promotions: { promotions: [] },
  };
}

/** Read only an existing original result. A null observation never permits a retry. */
export async function storedWorkflowCompletion(original: unknown): Promise<WorkflowActionResult | null> {
  if (!isTauri()) throw new Error("Stored workflow results require the Motionwright desktop runtime.");
  const request = readWorkflowPayload(original);
  const value = await invoke<unknown>("workflow_stored_completion", { request });
  if (value === null) return null;
  const response = assertWorkflowResponse(value, request);
  if (!response.replayed) throw new Error("The workflow read did not identify an original stored completion.");
  return response;
}

export async function workflowAction(
  project: Project,
  action: WorkflowAction,
  args: Record<string, unknown> = {},
  requestId?: string,
  beforeDispatch?: () => void,
  connectionIdentity: string | null = null,
): Promise<WorkflowActionResult> {
  if (!isTauri()) {
    throw new WorkflowNotDispatchedError(requestId ?? null, "Canonical workflow actions require the Motionwright desktop runtime.");
  }
  let payload: ReturnType<typeof readWorkflowPayload>, effectGrant: string | null = null;
  try {
    if (!requestId || !beforeDispatch) throw new Error("Retain the original workflow request identity and author copy before asking for permission.");
    payload = readWorkflowPayload({ project_id: project.id, generation: project.generation, revision: project.revision,
      request_id: requestId, action, args });
    if (action !== "proposal_plan") {
      if (typeof connectionIdentity !== "string" || connectionIdentity.length !== 64
          || !/^[0-9a-f]{64}$/.test(connectionIdentity)) {
        throw new Error("Refresh the workflow connection before requesting permission.");
      }
      const subject = workflowCommand(action) + ":" + connectionIdentity;
      const grant = await issueEffectGrant("workflow_mutation", project, subject);
      effectGrant = workflowGrantToken(grant, payload);
    }
    // The original local copy, pointer and selected source must still match
    // after permission resolves. This callback does not grant native authority.
    beforeDispatch();
  } catch (reason) {
    throw new WorkflowNotDispatchedError(requestId ?? null, workflowDiagnostic(reason));
  }
  // No request identity is generated here, and no catch rewrites a structured
  // native failure into a string. The native adapter owns the request digest.
  const result = await invoke<unknown>("workflow_action", { request: { ...payload, effect_grant: effectGrant } });
  return assertWorkflowResponse(result, payload);
}

/** Capture the exact author-selected source through the existing read-only service command. */
export async function sceneBoundaryAuthoringContext(request: SceneBoundaryContextRequest): Promise<SceneBoundaryAuthoringContext> {
  if (!isTauri()) throw new Error("Scene boundary authoring context requires the actual StudioService desktop runtime.");
  // Snapshot the exact seven-key request before awaiting; neither caller edits
  // nor a response for another scene/profile may silently replace this source.
  const selected = parseSceneBoundaryContextRequest(request);
  const response = await invoke<unknown>("scene_boundary_authoring_context", { request: selected });
  return parseSceneBoundaryAuthoringContext(response, selected);
}

/** Audit only already-imported project-bound blobs on demand. The WebView
 * passes no arbitrary file paths and receives no owner filesystem paths.
 */
export async function assetIntegrityPage(
  project: Project,
  offset: number | null = null,
  limit = 8,
): Promise<AssetIntegrityPage> {
  if (!isTauri()) throw new Error("Local asset integrity requires the desktop runtime.");
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 16) {
    throw new Error("Asset integrity page size must be between 1 and 16.");
  }
  if (offset !== null && (!Number.isSafeInteger(offset) || offset < 1 || offset % limit !== 0)) {
    throw new Error("Invalid asset integrity continuation cursor.");
  }
  return invoke<AssetIntegrityPage>("asset_integrity_page", {
    request: {
      project_id: project.id,
      generation: project.generation,
      revision: project.revision,
      offset,
      limit,
    },
  });
}

export async function inspectMltCleanupInventory(project: Project): Promise<MltCleanupInventory> {
  if (!isTauri()) throw new Error("Installed desktop runtime is required.");
  return invoke<MltCleanupInventory>("mlt_cleanup_inventory", {
    request: { project_id: project.id, generation: project.generation, revision: project.revision },
  });
}

export async function productionJobs(
  project: Project,
  limit = 32,
): Promise<ProductionJobProjection[]> {
  if (!isTauri()) return [];
  return invoke<ProductionJobProjection[]>("production_jobs", {
    request: {
      project_id: project.id,
      limit,
    },
  });
}

const renderCancelContracts = {
  "driver:motion-canvas": {
    prefix: "motion", command: "cancel_original_motion_job", attempted: "motion_cancellation_attempted",
  },
  "driver:manim-community": {
    prefix: "manim", command: "cancel_original_manim_job", attempted: "manim_cancellation_attempted",
  },
  "driver:mlt-video": {
    prefix: "mlt", command: "cancel_original_mlt_render_job", attempted: "mlt_cancellation_attempted",
  },
} as const;

function renderCancelContract(job: ProductionJobProjection) {
  const provider = job.provider as keyof typeof renderCancelContracts;
  return Object.hasOwn(renderCancelContracts, provider) ? renderCancelContracts[provider] : undefined;
}

export function renderCancellationAttempted(job: ProductionJobProjection): boolean {
  const contract = renderCancelContract(job);
  return contract !== undefined && job[contract.attempted] === true;
}

export function canRequestOriginalRenderCancellation(job: ProductionJobProjection): boolean {
  return renderCancelContract(job) !== undefined
    && (job.provider !== "driver:mlt-video" || job.mlt_cancellation_eligible === true)
    && job.applicability === "current" && job.provider_generation != null
    && !renderCancellationAttempted(job) && !job.cancellation_requested
    && (job.state === "queued" || job.state === "running");
}

function renderCancelKey(project: Pick<Project, "id" | "generation" | "revision">, job: ProductionJobProjection, prefix: string) {
  return "motionwright:" + prefix + "-cancel:v1:" + JSON.stringify([
    project.id, project.generation, project.revision, job.root_request_id,
  ]);
}

export function renderCancelNeedsReceipt(project: Project, job: ProductionJobProjection): boolean {
  const contract = renderCancelContract(job);
  return contract !== undefined && readPendingEffect(renderCancelKey(project, job, contract.prefix)) !== null;
}

export function reconcileRenderCancelReceipt(project: Project, job: ProductionJobProjection): void {
  if (job.applicability !== "current" || job.generation !== project.generation
    || job.revision !== project.revision || !renderCancellationAttempted(job)) return;
  const contract = renderCancelContract(job);
  if (contract === undefined) return;
  const key = renderCancelKey(project, job, contract.prefix);
  const pending = readPendingEffect(key);
  if (typeof pending === "string") clearPendingEffect(key, pending);
}

export async function cancelOriginalRenderJob(
  project: Project, job: ProductionJobProjection,
): Promise<import("./types").MotionCancelDisposition> {
  const contract = renderCancelContract(job);
  if (contract === undefined || !isTauri() || !canRequestOriginalRenderCancellation(job)
    || job.generation !== project.generation || job.revision !== project.revision) {
    throw new Error("Select an active original render job.");
  }
  const key = renderCancelKey(project, job, contract.prefix);
  if (readPendingEffect(key) !== null) return "outcome_unknown";
  const pending = crypto.randomUUID();
  localStorage.setItem(key, pending);
  if (readPendingEffect(key) !== pending) {
    throw new Error("The cancellation could not be retained before dispatch.");
  }

  const request = {
    project_id: project.id, generation: project.generation, revision: project.revision,
    root_request_id: job.root_request_id, job_ref: job.job_ref, attempt_id: pending,
  };
  try {
    const value = await invoke<unknown>(contract.command, { request });
    if (value === "requested" || value === "cancelled" || value === "finished"
      || value === "not_applied") return value;
  } catch (cause) {
    const rejection = cause as Record<string, unknown> | null;
    if (rejection?.kind === contract.prefix + "_cancel_not_dispatched"
      && rejection.project_id === request.project_id && rejection.generation === request.generation
      && rejection.revision === request.revision && rejection.root_request_id === request.root_request_id
      && rejection.job_ref === request.job_ref && rejection.attempt_id === pending
      && typeof rejection.message === "string") {
      clearPendingEffect(key, pending);
      throw new Error(rejection.message);
    }
  }
  return "outcome_unknown";
}

/** Explicit owner gesture; the installed backend resolves this local job to
 * its original acknowledged source receipt before making ONE read-only
 * canonical Semwright Broker status query. Never result/verify/retry. */
export async function readOriginalNativeJobStatus(
  project: Project,
  jobRef: string,
  renderer?: "manim_community",
): Promise<OwnerMotionStatusObservation> {
  if (!isTauri()) throw new Error("Original native job status requires installed desktop authority.");
  if (!jobRef || jobRef.length > 512 || !/^[\x21-\x7e]+$/.test(jobRef)) {
    throw new Error("An exact bounded original job reference is required.");
  }
  return invoke<OwnerMotionStatusObservation>("read_original_native_job_status", {
    request: {
      project_id: project.id,
      generation: project.generation,
      revision: project.revision,
      job_ref: jobRef,
      ...(renderer === "manim_community" ? { renderer } : {}),
    },
  });
}

/** Enumerate all locally persisted jobs for one source- and
 * receipt-watermark-bound snapshot without querying Semwright's live driver.
 * A browser-only demo never fabricates receipt history.
 */
export async function productionJobsHistory(
  project: Project,
  limit = 16,
  cursor: ProductionJobsHistoryCursor | null = null,
): Promise<ProductionJobsHistoryPage> {
  if (!isTauri()) {
    throw new Error("Historical production receipts require the desktop runtime.");
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 64) {
    throw new Error("Historical production jobs page size is outside the 1â€“64 limit.");
  }
  return invoke<ProductionJobsHistoryPage>("production_jobs_history", {
    request: {
      project_id: project.id,
      generation: project.generation,
      revision: project.revision,
      limit,
      cursor,
    },
  });
}

/** Read only the saved primary-font choice for this profile's Motion Canvas text.
 * A null family keeps the existing default for that node; it never inherits a
 * different node's family. Backend rights, font bytes and provider checks remain mandatory.
 */
export function savedNativeFilmFontFamily(project: Project, deliverableId: string): string {
  const profile = project.deliverables.find(item => item.id === deliverableId);
  if (!profile) throw new Error("Select a saved delivery profile before checking its text fonts.");
  const included = new Set(profile.included_scene_ids);
  const defaultFamily = "Instrument Sans Variable";
  let selectedFamily: string | null = null;
  for (const scene of project.scenes) {
    if (scene.renderer !== "motion-canvas" || (included.size > 0 && !included.has(scene.id))) continue;
    for (const node of scene.nodes) {
      if (node.kind !== "text") continue;
      const family = node.style.font_family === null ? defaultFamily : node.style.font_family;
      if (typeof family !== "string" || !family.trim()) {
        throw new Error("An included Motion Canvas text node has an empty saved font family. Review its text style before checking or rendering Film.");
      }
      if (selectedFamily !== null && selectedFamily !== family) {
        throw new Error("The included Motion Canvas text uses more than one saved primary font. Review those text styles before checking or rendering Film.");
      }
      selectedFamily = family;
    }
  }
  return selectedFamily ?? defaultFamily;
}

/** The same saved Film source used by Full production and Window requests. */
export function savedNativeWindowFilmOptions(project: Project, deliverableId: string): MotionCanvasFilmOptions {
  const profile = project.deliverables.find(item => item.id === deliverableId);
  const recipe = savedDeliveryRecipe(project, deliverableId);
  if (!profile || !recipe) throw new Error("Save scene intent for this delivery profile before checking or rendering Film.");
  validateDeliveryRecipe(project, deliverableId, recipe);
  const included = new Set(profile.included_scene_ids);
  const scenes = project.scenes.filter(scene => scene.renderer === "motion-canvas" && (!included.size || included.has(scene.id)));
  const frame_rate = { num: Number(profile.frame_rate.num), den: Number(profile.frame_rate.den) };
  if (!Object.values(frame_rate).every(value => Number.isSafeInteger(value) && value > 0)) throw new Error("The saved delivery frame rate is invalid.");
  const scene_intents = scenes.map(scene => {
    const intent = recipe.scene_intents.find(item => item.scene_id === scene.id);
    if (!intent?.role || !intent.archetype) throw new Error("Every included Motion Canvas scene needs a saved role and archetype.");
    return { scene_id:scene.id, role:intent.role, archetype:intent.archetype };
  });
  const options: MotionCanvasFilmOptions = { frame_rate, font_family:savedNativeFilmFontFamily(project, deliverableId), mono_font_family:"IBM Plex Mono", scene_intents };
  return options;
}

/** Derive the dispatch snapshot from saved intent before any async boundary. */
function savedFilmOptions(project: Project, deliverableId: string, proposed: MotionCanvasFilmOptions): MotionCanvasFilmOptions {
  const options = savedNativeWindowFilmOptions(project, deliverableId);
  const { frame_rate, scene_intents } = options;
  const supplied = proposed?.scene_intents;
  if (!proposed || Object.keys(proposed).length !== 4 || !proposed.frame_rate || Object.keys(proposed.frame_rate).length !== 2
      || proposed.frame_rate.num !== frame_rate.num || proposed.frame_rate.den !== frame_rate.den
      || proposed.font_family !== options.font_family || proposed.mono_font_family !== options.mono_font_family
      || !Array.isArray(supplied) || supplied.length !== scene_intents.length
      || new Set(supplied.map(intent => intent.scene_id)).size !== scene_intents.length
      || supplied.some(intent => Object.keys(intent).length !== 3 || !scene_intents.some(saved => saved.scene_id === intent.scene_id && saved.role === intent.role && saved.archetype === intent.archetype))) {
    throw new Error("Film options differ from this profile's saved scene intent, frame rate or text font selection. Save or refresh the project before retrying.");
  }
  return options;
}

/** Read-only semantic Film projection. It cannot establish real render support. */
export async function preflightMotionCanvas(
  project: Project,
  deliverableId: string,
  options: MotionCanvasFilmOptions,
): Promise<MotionCanvasProjectionPreflight> {
  if (!isTauri()) {
    throw new Error("Canonical Film preflight requires the Motionwright desktop runtime.");
  }
  const savedOptions = savedFilmOptions(project, deliverableId, options);
  return invoke<MotionCanvasProjectionPreflight>("motion_canvas_preflight", {
    request: {
      project_id: project.id,
      generation: project.generation,
      revision: project.revision,
      deliverable_id: deliverableId,
      options: savedOptions,
    },
  });
}

/** Read-only source and local owner preflight; this creates no render permission. */
export async function preflightNativeHybrid(
  project:Project,deliverableId:string,options:MotionCanvasFilmOptions,
):Promise<HybridSourcePreflight>{
  if(!isTauri())throw new Error("Hybrid production requires the Motionwright desktop runtime.");
  const source=structuredClone(project);
  const savedOptions=savedFilmOptions(source,deliverableId,options);
  try{
    const value=await invoke<unknown>("native_hybrid_preflight",{request:{
      project_id:source.id,generation:source.generation,revision:source.revision,
      deliverable_id:deliverableId,options:savedOptions,
    }});
    return parseHybridPreflight(value,source,deliverableId);
  }catch(error){throw new HybridNativeOperationError(error,false);}
}

/** One original mixed producer, with the normal render permission and draft barriers.
 * A returned completion remains valid if subsequent read-only discovery is unavailable.
 * Hybrid callers reuse the saved-master review/delivery surface with saved_master.
 */
export async function renderNativeHybridMaster(
  project:Project,deliverableId:string,options:MotionCanvasFilmOptions,
  beforeDispatch:NativeDeliveryDispatchCheck,onDispatch?:()=>void,
):Promise<HybridMasterResult>{
  if(!isTauri())throw new Error("Hybrid production requires the Motionwright desktop runtime.");
  const source=structuredClone(project);
  const savedOptions=savedFilmOptions(source,deliverableId,options);
  beforeDispatch();
  const preflight=await preflightNativeHybrid(source,deliverableId,savedOptions);
  beforeDispatch();
  const requestId=crypto.randomUUID();
  const grant=await issueEffectGrant("render_local",source,requestId);
  beforeDispatch();
  onDispatch?.();
  try{
    const value=await invoke<unknown>("render_native_hybrid_master",{request:{
      project_id:source.id,generation:source.generation,revision:source.revision,
      deliverable_id:deliverableId,options:savedOptions,
      request_id:requestId,effect_grant:grant.token,
    }});
    return parseHybridMaster(value,source,deliverableId,preflight.frame_count);
  }catch(error){throw new HybridNativeOperationError(error,true);}
}

export async function renderMotionCanvas(
  project: Project,
  deliverableId: string,
  options: MotionCanvasFilmOptions,
  beforeDispatch?: NativeDeliveryDispatchCheck,
): Promise<MotionCanvasRenderEvidence> {
  if (!isTauri()) {
    throw new Error("Canonical Motion Canvas production requires the Motionwright desktop runtime.");
  }
  const savedOptions = savedFilmOptions(project, deliverableId, options);
  const requestId = crypto.randomUUID();
  beforeDispatch?.();
  const grant = await issueEffectGrant("render_local", project, requestId);
  beforeDispatch?.();
  return invoke<MotionCanvasRenderEvidence>("render_motion_canvas", {
    request: {
      project_id: project.id,
      generation: project.generation,
      revision: project.revision,
      request_id: requestId,
      effect_grant: grant.token,
      deliverable_id: deliverableId,
      options: savedOptions,
    },
  });
}

export async function readSavedMotionCaptureInventory(project:Project,deliverableId:string):Promise<SavedMotionCaptureInventory>{
  if(!isTauri())throw new Error("Saved captures require the Motionwright desktop runtime.");
  const value=await invoke<unknown>("saved_motion_capture_inventory",{request:{
    project_id:project.id,generation:project.generation,revision:project.revision,deliverable_id:deliverableId,
  }});
  return parseSavedMotionCaptureInventory(value,project,deliverableId);
}

export async function recoverSavedMotionCapture(project:Project,deliverableId:string,hint:SavedMotionCaptureHint,
  beforeRead?:NativeDeliveryDispatchCheck):Promise<MotionCanvasRenderEvidence>{
  if(!isTauri())throw new Error("Saved captures require the Motionwright desktop runtime.");
  parseSavedMotionCaptureHint(hint,project,deliverableId);
  beforeRead?.();
  const value=await invoke<unknown>("recover_saved_motion_capture",{request:{
    project_id:project.id,generation:project.generation,revision:project.revision,
    deliverable_id:deliverableId,receipt_id:hint.receipt_id,
  }});
  return parseRecoveredMotionCapture(value,project,deliverableId,hint);
}

/** One original Window call. Warm reuse never falls back to native capture.
 * The caller owns the request identity and the post-grant dispatch barrier.
 */
export async function renderMotionCanvasWindow(
  project: Project,
  intent: NativeWindowIntent,
  beforeDispatch?: NativeDeliveryDispatchCheck,
  onDispatched?: NativeDeliveryDispatchCheck,
): Promise<NativeWindowReceipt> {
  if (!isTauri()) throw new Error("Native window capture requires the Motionwright desktop runtime.");
  const scene = project.scenes.find(value => value.id === intent.window.source_scene_id);
  const profile = project.deliverables.find(value => value.id === intent.window.deliverable_id);
  if (!scene || !profile || intent.project_id !== project.id || intent.generation !== project.generation
      || intent.revision !== project.revision || intent.branch_id !== project.active_branch) {
    throw new Error("Native window intent belongs to another saved source.");
  }
  const options = savedFilmOptions(project, profile.id, intent.window.options);
  const submitted = createNativeWindowIntent(project, scene, profile, intent.window.source_window, options,
    intent.request_id, intent.reuse_token, intent.window.render_scale ?? "full", intent.carry_original_revision);
  beforeDispatch?.();
  const grant = await issueEffectGrant("render_local", project, submitted.request_id);
  beforeDispatch?.();
  // A synchronous caller barrier may preserve an UNKNOWN marker here. If it
  // fails or source selection changed, the native command is never invoked.
  onDispatched?.();
  const response = await invoke<NativeWindowRenderResponse>("render_motion_canvas_window", {
    request: { project_id: submitted.project_id, generation: submitted.generation, revision: submitted.revision,
      request_id: submitted.request_id, effect_grant: grant.token, window: submitted.window, reuse_token: submitted.reuse_token,
      ...(submitted.carry_original_revision !== undefined ? { carry_original_revision: submitted.carry_original_revision } : {}) },
  });
  return acceptNativeWindowReceipt(submitted, response);
}

/** Check manifest-source readiness of a multi-segment native cut.
 * Backend resolves original render options, evidence and root from the
 * opaque owner-issued token; no caller-provided file paths or hashes.
 */
export async function preflightMultiSegmentReadiness(
  project: Project,
  deliverableId: string,
  previewToken: string,
): Promise<MultiSegmentReadinessReport> {
  if (!isTauri()) {
    throw new Error("Native multi-segment readiness requires the desktop runtime.");
  }
  return invoke<MultiSegmentReadinessReport>("preflight_multi_segment_mlt_readiness", {
    request: {
      project_id: project.id,
      generation: project.generation,
      revision: project.revision,
      deliverable_id: deliverableId,
      preview_token: previewToken,
    },
  });
}

// Most-recent-first keyset read, bounded to the same max 256 events as storage.
export async function projectHistoryRecent(
  project: Project,
  throughRevision = project.revision,
  limit = 101,
): Promise<ProjectEvent[]> {
  const bounded = Math.max(1, Math.min(256, Math.trunc(limit)));
  if (!Number.isSafeInteger(throughRevision) || throughRevision < 0) {
    throw new Error("invalid history revision cursor");
  }
  if (isTauri()) {
    return invoke<ProjectEvent[]>("project_history_recent", {
      request: {
        project_id: project.id,
        through_revision: throughRevision,
        limit: bounded,
      },
    });
  }
  return structuredClone(browserEvents
    .filter((event) => event.revision <= throughRevision)
    .sort((left, right) => right.revision - left.revision)
    .slice(0, bounded));
}

/** Produce a canonical H.264/AAC master from one already-authenticated native
 * segment and an exact imported measured voice take. No caller file paths.
 */
export async function assembleNativeAvMaster(
  project: Project,
  deliverableId: string,
  voiceTrackId: string,
  previewToken: string,
  beforeDispatch?: NativeDeliveryDispatchCheck,
): Promise<MltAvMasterEvidence> {
  if (!isTauri()) {
    throw new Error("Native AV mastering requires the desktop Semwright runtime.");
  }
  const requestId = crypto.randomUUID();
  beforeDispatch?.();
  const grant = await issueEffectGrant("render_local", project, requestId);
  beforeDispatch?.();
  return invoke<MltAvMasterEvidence>("assemble_av_master", {
    request: {
      project_id: project.id,
      generation: project.generation,
      revision: project.revision,
      request_id: requestId,
      effect_grant: grant.token,
      deliverable_id: deliverableId,
      preview_token: previewToken,
      voice_track_id: voiceTrackId,
    },
  });
}

/** Assemble a measured-voice MP4 from an already previewed *multi-segment*
 * source. Only an unguessable preview token and the saved voice/profile enter
 * IPC; all film options, actual media paths, and hashes stay owner-side.
 */
export async function assembleNativeMultisegmentAvMaster(
  project: Project,
  deliverableId: string,
  voiceTrackId: string,
  previewToken: string,
  beforeDispatch?: NativeDeliveryDispatchCheck,
): Promise<NativeMultisegmentAvMasterEvidence> {
  if (!isTauri()) {
    throw new Error("Native multisegment AV mastering requires the desktop runtime.");
  }
  const requestId = crypto.randomUUID();
  beforeDispatch?.();
  const grant = await issueEffectGrant("render_local", project, requestId);
  beforeDispatch?.();
  return invoke<NativeMultisegmentAvMasterEvidence>("assemble_multisegment_av_master", {
    request: {
      project_id: project.id,
      generation: project.generation,
      revision: project.revision,
      request_id: requestId,
      effect_grant: grant.token,
      deliverable_id: deliverableId,
      preview_token: previewToken,
      voice_track_id: voiceTrackId,
    },
  });
}

/** Deliver one session-authenticated MP4 to an explicit absolute, create-new
 * local destination. The WebView never names the hidden source artifact.
 */
export async function exportVerifiedNativeMaster(
  project: Project,
  exportToken: string,
  destination: string,
  includeIntegrityManifest = false,
  beforeDispatch?: NativeDeliveryDispatchCheck,
): Promise<MasterExportReceipt> {
  if (!isTauri()) {
    throw new Error("Verified native MP4 delivery requires the desktop runtime.");
  }
  const absolutePath = destination.trim();
  if (!absolutePath) throw new Error("Choose an absolute .mp4 delivery destination.");
  beforeDispatch?.();
  const grant = await issueEffectGrant("deliver_local", project, absolutePath);
  beforeDispatch?.();
  return invoke<MasterExportReceipt>("export_native_av_master", {
    request: {
      project_id: project.id,
      generation: project.generation,
      revision: project.revision,
      effect_grant: grant.token,
      export_token: exportToken,
      destination: absolutePath,
      include_integrity_manifest: includeIntegrityManifest,
    },
  });
}

/** Compare an explicitly supplied local MP4 against its portable unsigned
 * receipt in the desktop backend. No effect grant or creative mutation occurs.
 * The optional SHA-256 anchor must originate outside the receipt itself.
 */
export async function verifyPortableMediaReceipt(
  manifestPath: string,
  trustedSha256?: string,
): Promise<PortableMediaVerification> {
  if (!isTauri()) throw new Error("Portable MP4 verification requires the desktop runtime.");
  const path = manifestPath.trim();
  if (!path) throw new Error("Choose the absolute path of a portable MP4 receipt.");
  const anchor = trustedSha256?.trim() || null;
  if (anchor !== null && !/^[0-9a-f]{64}$/.test(anchor)) {
    throw new Error("Independent trusted SHA-256 must be 64 lowercase hexadecimal characters.");
  }
  return invoke<PortableMediaVerification>("verify_local_media_integrity", {
    request: { manifest_path: path, trusted_sha256: anchor },
  });
}

/** Read only a small, exact SHA-256 verified native master through a
 * session token. Larger masters remain available through streamed disk export.
 */
export async function readVerifiedNativeAvReview(
  project: Project,
  exportToken: string,
): Promise<Uint8Array> {
  if (!isTauri()) throw new Error("Native AV review requires the desktop runtime.");
  const data = await invoke<Uint8Array | ArrayBuffer | number[]>("review_native_av_master", {
    request: {
      project_id: project.id,
      generation: project.generation,
      revision: project.revision,
      export_token: exportToken,
    },
  });
  return verifiedNativeReviewBytes(data);
}

/** Prepare local byte-range playback through the same owner read boundary.
 * This is a media read only; it never requests a render or measurement. */
export async function prepareVerifiedNativeAvReview(
  project:Project, exportToken:string, deliverableId:string|null=null, masterSha256:string|null=null,
):Promise<NativeAvPlayback> {
  if(!isTauri())throw new Error("Native AV review requires the desktop runtime.");
  const data=await invoke<unknown>("review_native_av_master",{
    request:{project_id:project.id,generation:project.generation,revision:project.revision,
      export_token:exportToken,stream:true},
  });
  const playback = parseNativeAvPlayback(data,{project,exportToken,deliverableId,masterSha256});
  if (playback.kind !== "bytes" || masterSha256 === null) return playback;

  const bytes=await bindNativeReviewBytes(playback.bytes,masterSha256);
  return { kind: "bytes", bytes };
}

async function bindNativeReviewBytes(input:Uint8Array,masterSha256:string):Promise<Uint8Array>{
  const bytes=Uint8Array.from(input);
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  const observed=Array.from(digest,byte=>byte.toString(16).padStart(2,"0")).join("");
  if(observed!==masterSha256) throw new Error("Native media playback does not match the selected original source.");
  return bytes;
}

/** Reconstruct one original master reader from a durable receipt selector.
 * The backend revalidates the complete chain and returns no export permission. */
export async function prepareSavedNativeAvReview(
  project:Project, deliverableId:string, hint:NativeAudioQcReceiptHint,
):Promise<NativeAvPlayback> {
  if(!isTauri())throw new Error("Saved master review requires the desktop runtime.");
  const data=await invoke<unknown>("review_native_av_master",{
    request:{project_id:project.id,generation:project.generation,revision:project.revision,
      deliverable_id:deliverableId,decoded_measurement_receipt_id:hint.decoded_measurement_receipt_id,
      expected_master_sha256:hint.master_sha256},
  });
  return parseNativeAvPlayback(data,{project,exportToken:null,deliverableId,masterSha256:hint.master_sha256});
}

/** Reopen numeric audio QC for the same opaque master token. This command has
 * no render/effect grant, caller-selected analysis path, proof or retry. */
export async function readNativeAvAudioQc(
  project: Project,
  exportToken: string,
  expectedMasterSha256: string | null = null,
): Promise<NativeAvAudioQcResponse> {
  if (!isTauri()) return { kind: "unavailable", reason: "unsupported_platform" };
  try {
    const value = await invoke<unknown>("read_native_av_audio_qc", {
      request: { project_id: project.id, generation: project.generation,
        revision: project.revision, export_token: exportToken },
    });
    return readNativeAvAudioQcResponse(value, expectedMasterSha256);
  } catch {
    // Native failures can contain private context. Public typed reasons are
    // returned above; transport/protocol failures have a fixed safe message.
    throw new Error("The original audio QC could not be read. No render or measurement was requested.");
  }
}

/** Fetch one source-verified PNG. This cannot read an arbitrary disk path.
 * The token comes only from a completed desktop Semwright production result.
 */
export async function readNativePreviewFrame(
  project: Project,
  token: string,
  frameIndex: number,
): Promise<Uint8Array> {
  if (!isTauri()) throw new Error("Native frame readback requires the desktop runtime.");
  if (!Number.isSafeInteger(frameIndex) || frameIndex < 0) {
    throw new Error("Native frame index must be a nonnegative safe integer.");
  }
  const data = await invoke<Uint8Array | ArrayBuffer | number[]>("preview_native_frame", {
    request: {
      project_id: project.id,
      generation: project.generation,
      revision: project.revision,
      token,
      frame_index: frameIndex,
    },
  });
  const bytes = data instanceof Uint8Array ? data
    : data instanceof ArrayBuffer ? new Uint8Array(data)
      : Array.isArray(data) ? Uint8Array.from(data)
        : null;
  if (!bytes || bytes.length < 32 || bytes.length > 32 * 1024 * 1024 ||
      bytes[0] !== 137 || bytes[1] !== 80 ||
      bytes[2] !== 78 || bytes[3] !== 71 || bytes[4] !== 13 ||
      bytes[5] !== 10 || bytes[6] !== 26 || bytes[7] !== 10) {
    throw new Error("Native preview did not return valid PNG bytes.");
  }
  return bytes;
}

export async function projectHistory(
  project: Project,
  afterRevision = 0,
  limit = 100,
): Promise<ProjectEvent[]> {
  if (isTauri()) {
    return invoke<ProjectEvent[]>("project_history", {
      request: {
        project_id: project.id,
        after_revision: afterRevision,
        limit,
      },
    });
  }
  return structuredClone(
    browserEvents
      .filter((event) => event.revision > afterRevision)
      .slice(0, Math.max(1, Math.min(limit, 256))),
  );
}

/** Canonical source inspection only. The caller must decode and bind the reply. */
export async function previewBranchCombination(project: Project, input: BranchCombination): Promise<unknown> {
  if (!isTauri()) throw new Error("Combining editable branches requires the actual StudioService and canonical source preview.");
  const request: BranchCombinationPreviewRequest = {
    project_id: project.id, generation: project.generation, revision: project.revision,
    input: structuredClone(input),
  };
  return invoke<unknown>("preview_branch_combination", { request });
}

export function preflightSceneReorderDissolves(project: Project, change: Extract<Change, { type: "move_scene" }>): void {
  if (!project.production_design?.delivery_recipes) return;
  const affected = project.deliverables.flatMap(profile => {
    // A fixed output cut keeps its listed order and scene durations.
    const dissolve = profile.included_scene_ids.length === 0 && savedDeliveryRecipe(project, profile.id)?.mlt_dissolve;
    return dissolve ? [{ profile, dissolve }] : [];
  });
  if (!affected.length) return;
  const projected = { ...project };
  applyGeneralSceneTiming(projected, change);
  const scenesById = new Map(project.scenes.map(scene => [scene.id, scene.name]));
  for (const { profile, dissolve } of affected) {
    try {
      validateMltDissolveCut(projected, profile, dissolve);
    } catch (reason) {
      const outgoing = scenesById.get(dissolve.outgoing_scene_id) ?? dissolve.outgoing_scene_id;
      const incoming = scenesById.get(dissolve.incoming_scene_id) ?? dissolve.incoming_scene_id;
      const detail = reason instanceof Error ? reason.message : String(reason);
      throw new Error(`The saved dissolve from "${outgoing}" to "${incoming}" in "${profile.name}" blocks this reorder. ${detail}`, { cause: reason });
    }
  }
}

function requireCurrentProposalSceneOrders(project: Project, set: Project["proposal_sets"][number]): void {
  const sceneIds = new Set(project.scenes.map(scene => scene.id));
  for (const proposal of set.proposals) {
    for (const edit of proposal.edits) {
      if (edit.kind === "scene_order" && (set.scope.kind !== "project"
        || edit.scene_ids.length !== sceneIds.size || new Set(edit.scene_ids).size !== sceneIds.size
        || edit.scene_ids.some(id => !sceneIds.has(id))))
        throw new Error("proposal scene order must be a complete project permutation");
    }
  }
}

export async function applyChange(project: Project, change: Change, retainedGraphRequestId?: string): Promise<Project> {
  const graphChange = change.type === "upsert_semantic_graph" || change.type === "remove_semantic_graph";
  // Graph persists its original application key before requesting a grant.
  // Never replace that key during dispatch or recovery of an uncertain result.
  if (graphChange && (!graphUuid(retainedGraphRequestId) || retainedGraphRequestId.length !== 36))
    throw new Error("Retain the original Graph request identity before dispatch.");
  if (!graphChange && retainedGraphRequestId !== undefined)
    throw new Error("A retained Graph request identity cannot authorize another editor change.");
  if (change.type === "move_scene") preflightSceneReorderDissolves(project, change);
  return dispatchProjectChange(project, change, retainedGraphRequestId ?? crypto.randomUUID());
}

export function applyLocalProposalRound(
  project: Project,
  change: Extract<Change, { type: "add_proposal_set" }>,
  beforeDispatch: () => Promise<void>,
): Promise<Project> {
  return dispatchProjectChange(project, change, crypto.randomUUID(), beforeDispatch);
}

async function dispatchProjectChange(
  project: Project, change: Change, requestId: string, beforeDispatch?: () => Promise<void>,
): Promise<Project> {
  if (isTauri()) {
    const grant = await issueEffectGrant("project_edit", project, requestId);
    if (beforeDispatch) await beforeDispatch();
    const saved = await invoke<Project>("apply_change", {
      request: {
        project_id: project.id,
        generation: project.generation,
        revision: project.revision,
        request_id: requestId,
        effect_grant: grant.token,
        change
      }
    });
    if (change.type === "apply_otio_owner_cut_review") {
      verifyOtioCutAcknowledgement(project, change.review.preview, saved);
    }
    return saved;
  }

  if (change.type === "combine_creative_branches")
    throw new Error("Combining editable branches requires the actual StudioService and canonical source preview.");
  if (change.type === "upsert_semantic_graph" || change.type === "remove_semantic_graph")
    throw new Error("Semantic Graph saving requires the actual StudioService and matching native consumer.");
  if (change.type === "upsert_scene_boundary" || change.type === "remove_scene_boundary")
    throw new Error("Scene boundary saving requires the actual StudioService; browser previews cannot authorize a boundary.");
  return simulateChange(project, change, requestId, true);
}

function applyNodeTransform(node: CanvasNode, transform: CanvasTransform): void {
  if (![transform.x,transform.y,transform.width,transform.height,transform.rotation_deg,transform.opacity].every(Number.isFinite)
    || transform.width < 0 || transform.height < 0 || transform.opacity < 0 || transform.opacity > 1) {
    throw new Error("canvas transform is out of bounds");
  }
  const changesPosition = node.x !== transform.x || node.y !== transform.y;
  const changesSize = node.width !== transform.width || node.height !== transform.height;
  const changesRotation = node.rotation_deg !== transform.rotation_deg;
  const changesOpacity = node.opacity !== transform.opacity;
  if (
    (changesPosition && node.property_locks.includes("position")) ||
    (changesSize && node.property_locks.includes("size")) ||
    (changesRotation && node.property_locks.includes("rotation")) ||
    (changesOpacity && node.property_locks.includes("opacity"))
  ) throw new Error("resource is locked: node transform property");
  Object.assign(node, transform);
}

const canvasMotionPropertyOrder = ["x", "y", "width", "height", "rotation_deg", "opacity"];
function compareCanvasKeyframes(left: CanvasKeyframe, right: CanvasKeyframe): number {
  return compareBeatTimelineTime(left.at, right.at)
    || canvasMotionPropertyOrder.indexOf(left.property) - canvasMotionPropertyOrder.indexOf(right.property);
}

function canvasKeyTimeInScene(at: RationalTime, duration: RationalTime): boolean {
  return compareBeatTimelineTime(at, { num: "0", den: "1" }) >= 0 && compareBeatTimelineTime(at, duration) < 0;
}

function applyCanvasMotion(next: Project, sceneId: string, nodeId: string, keyframes: CanvasKeyframe[], transform?: CanvasTransform): void {
  assertUnlocked(next, sceneResource(sceneId), ["position", "timing"]);
  const scene = next.scenes.find(entry => entry.id === sceneId);
  const node = scene?.nodes.find(entry => entry.id === nodeId);
  if (!scene || !node) throw new Error("resource not found: node:" + nodeId);
  if (keyframes.length > 128) {
    throw new Error("motion edit permits at most 128 keyframes");
  }
  const slots = new Set<string>();
  for (const key of keyframes) {
    const numerator = BigInt(key.at.num), denominator = BigInt(key.at.den);
    if (denominator <= 0n || numerator < 0n
      || numerator * BigInt(scene.duration.den) >= BigInt(scene.duration.num) * denominator
      || !Number.isFinite(key.value)
      || ((key.property === "width" || key.property === "height") && key.value < 0)
      || (key.property === "opacity" && (key.value < 0 || key.value > 1))) {
      throw new Error("motion edit keyframe is out of bounds");
    }
    let a = numerator, b = denominator;
    while (b) [a, b] = [b, a % b];
    if (a !== 1n) throw new Error("motion edit requires reduced rational time");
    const slot = key.at.num + "/" + key.at.den + ":" + key.property;
    if (slots.has(slot)) throw new Error("motion edit has duplicate time/property slots");
    slots.add(slot);
    const lock = key.property === "x" || key.property === "y" ? "position"
      : key.property === "width" || key.property === "height" ? "size"
      : key.property === "rotation_deg" ? "rotation" : "opacity";
    if (node.property_locks.includes(lock)) throw new Error("resource is locked: node motion property");
  }
  for (const key of node.keyframes) {
    const lock = key.property === "x" || key.property === "y" ? "position"
      : key.property === "width" || key.property === "height" ? "size"
      : key.property === "rotation_deg" ? "rotation" : "opacity";
    if (node.property_locks.includes(lock)) throw new Error("resource is locked: node motion property");
  }
  if (transform) applyNodeTransform(node, transform);
  node.keyframes = structuredClone(keyframes);
  node.keyframes.sort(compareCanvasKeyframes);
}

function simulationCandidate(project: Project): Project {
  if (![1,2].includes(project.schema_version)) throw new Error("Unsupported project schema.");
  if (project.schema_version===1 && (!sameValue({...emptyProductionDesign(),...project.production_design},emptyProductionDesign()) || project.branch_workspaces.some(workspace=>!sameValue({...emptyProductionDesign(),...workspace.base_state.production_design},emptyProductionDesign()) || !sameValue({...emptyProductionDesign(),...workspace.current_state.production_design},emptyProductionDesign())))) throw new Error("Creative production state requires project schema 2.");
  const next = structuredClone(project);
  next.schema_version = 2;
  next.branch_workspaces ??= [];
  next.reviews ??= [];
  next.merges ??= [];
  return next;
}

/** Read-only authoring comparison using the existing complete project guards. */
export async function previewSceneBeatTimeline(project: Project, change: SceneBeatTimelineChange): Promise<Project> {
  return simulateChange(project, change, "", false);
}

async function simulateChange(project: Project, change: Change, requestId: string, record: boolean): Promise<Project> {
  const next = simulationCandidate(project);
  switch (change.type) {
    case "combine_creative_branches":
      throw new Error("Combining editable branches requires the actual StudioService and canonical source preview.");
    case "select_story_order_with_reason":
    case "select_canvas_layout_with_reason":
      throw new Error("Saving a private choice requires the actual StudioService.");
    case "materialize_canvas_layout":
    case "materialize_story_order":
      throw new Error("Creating a story branch requires the actual StudioService and a current saved choice.");
    case "upsert_scene_boundary":
    case "remove_scene_boundary":
      throw new Error("Scene boundary saving requires the actual StudioService; browser previews cannot authorize a boundary.");
    case "upsert_camera_reframe":
    case "detach_camera_reframe":
      applyCameraReframeChange(next,change);
      break;
    case "upsert_capture_board":
    case "remove_capture_board":
      await applyCaptureBoardChange(next,change);
      break;
    case "bind_stage_capture":
    case "detach_stage_capture":
      await applyStageCaptureChange(next,change);
      break;
    case "upsert_product_stage":
    case "detach_product_stage":
      await applyProductStageChange(next,change);
      break;
    case "upsert_product_hero":
    case "upsert_versioned_product_hero":
    case "detach_product_hero":
    case "upsert_procedural_field":
    case "detach_procedural_field":
    case "set_production_plan":
    case "set_delivery_recipe":
    case "upsert_native_capsule":
    case "relink_native_capsule_source":
      await applyProductionDesignChange(next, change);
      break;
    case "add_claim": {
      assertUnlocked(next,projectResource(next),["content"]);
      if(!change.text.trim() || new TextEncoder().encode(change.text).length>4000 ||
        change.context.length>4000 || (change.source_revision?.length??0)>256 ||
        next.brief.claims.length>=512)
        throw new Error("Invalid or excessive capture source claim.");
      if(change.source?.kind==="project_revision" &&
        (!Number.isSafeInteger(change.source.revision) ||
         change.source.revision<0 || change.source.revision>project.revision))
        throw new Error("Claim source revision must exist in the authored project.");
      next.brief.claims.push({
        id:crypto.randomUUID(),
        text:change.text,
        source:structuredClone(change.source),
        context:change.context,
        source_revision:change.source_revision,
      });
      break;
    }
    case "update_claim": {
      assertUnlocked(next, projectResource(next), ["content"]);
      assertUnlocked(next, "claim:" + change.claim_id, ["content"]);
      const index = next.brief.claims.findIndex(claim => claim.id === change.claim_id);
      if (index < 0) throw new Error("resource not found: claim:" + change.claim_id);
      if (!sameValue(claimFields(next.brief.claims[index]), change.expected))
        throw new Error("Claim source edit preimage differs from the current claim.");
      if (sameValue(change.expected, change.replacement)) throw new Error("Claim source edit has no changes.");
      const replacement = parseClaimRaw(claimRaw(change.replacement), next);
      if (!sameValue(replacement, change.replacement)) throw new Error("Invalid claim source replacement.");
      retainCaptureClaimPreimage(next, next.brief.claims[index]);
      next.brief.claims[index] = { id: change.claim_id, ...structuredClone(replacement) };
      break;
    }
    case "retire_claim": {
      const retired = projectClaimRetirement(next, change);
      await requireClaimReviewsCanRetire(next, { active_branch: next.active_branch, ...retired }, change.claim_id);
      Object.assign(next, retired);
      break;
    }
    case "register_identity_origin": {
      assertUnlocked(next,projectResource(next),["content"]);
      registerIdentityOrigin(next,change.record);
      break;
    }
    case "revoke_identity_origin": {
      assertUnlocked(next,projectResource(next),["content"]);
      revokeIdentityOrigin(next,change.revocation);
      break;
    }
    case "register_capture_source": {
      assertUnlocked(next, projectResource(next), ["content"]);
      registerCaptureRecord(next,change.record);
      break;
    }
    case "upsert_measured_table":
      next.production_design ??= emptyProductionDesign();
      applyMeasuredTable(next,change.table);
      break;
    case "upsert_measured_binding":
      next.production_design ??= emptyProductionDesign();
      applyMeasuredBinding(next,change);
      break;
    case "detach_measured_binding":
      next.production_design ??= emptyProductionDesign();
      detachMeasuredBinding(next,change.binding_id);
      break;
    case "propose_component_distillation":
    case "review_component_distillation":
    case "instantiate_component_distillation":
      applyDistillationChange(next,change);
      break;
    case "record_narration_take":
    case "release_narration_take":
      throw new Error("Narration source decisions require canonical desktop StudioService revision and Native SDK approval.");
    case "apply_brand_campaign":
      throw new Error("Brand campaign rollout requires canonical desktop StudioService CAS; browser demos cannot register it.");
    case "set_brand_governance": {
      assertUnlocked(next, projectResource(next), ["content"]);
      next.production_design ??= emptyProductionDesign();
      const previous=next.production_design.brand_profile;
      if (previous && change.profile && previous.id===change.profile.id &&
          !sameValue(previous,change.profile) && change.profile.version<=previous.version)
        throw new Error("Changed brand policy must increase version.");
      next.production_design.brand_profile=structuredClone(change.profile);
      next.production_design.brand_exceptions=structuredClone(change.exceptions);
      break;
    }
    case "set_taste_profile": {
      assertUnlocked(next, projectResource(next), ["content"]);
      next.production_design ??= emptyProductionDesign();
      next.production_design.taste_profile=structuredClone(change.profile);
      break;
    }
    case "upsert_font_portable_copy":
    case "remove_font_portable_copy":
      throw new Error("Font-copy declarations require the actual StudioService and original saved assets.");
    case "apply_otio_owner_cut_review":
      throw new Error("OTIO owner cut mutation needs canonical desktop CAS; browser demos are read-only.");
    case "edit_paid_generation":
      throw new Error("Paid-generation accounting requires canonical desktop CAS; browser demos cannot reserve or charge.");
    case "register_creative_evaluator":
    case "evaluate_creative_scene": {
      await applyEvaluatorChange(next,change);
      break;
    }
    case "record_creative_decision": {
      assertUnlocked(next, projectResource(next), ["content"]);
      next.production_design ??= emptyProductionDesign();
      next.production_design.project_decisions ??= [];
      next.production_design.project_decisions.push(structuredClone(change.decision));
      break;
    }
    case "undo_creative_patch": {
      const preview=previewCreativePatchUndo(next,change.patch_id);
      appendCreativePatchRecord(next,preview,"Revert creative patch "+change.patch_id,change.patch_id);
      const scene=next.scenes.find(s=>s.id===preview.scene_id)!;
      for(const updated of preview.after) scene.nodes[scene.nodes.findIndex(n=>n.id===updated.id)]=updated;
      scene.status="draft";
      break;
    }
    case "apply_creative_patch": {
      const preview = await previewCreativePatch(next, change.patch);
      appendCreativePatchRecord(next,preview,change.patch.rationale,null);
      const scene = next.scenes.find(s => s.id === change.patch.scene_id)!;
      for (const updated of preview.after) scene.nodes[scene.nodes.findIndex(n => n.id === updated.id)] = updated;
      scene.status = "draft";
      break;
    }
    case "rename_project":
      assertUnlocked(next, projectResource(next), ["content"]);
      next.title = change.title;
      break;
    case "set_brief":
      assertUnlocked(next, projectResource(next), ["content"]);
      next.brief = {
        ...next.brief,
        objective: change.objective,
        audience: change.audience,
        constraints: change.constraints,
        exclusions: change.exclusions,
      };
      break;
    case "edit_narrative":
    case "add_narrative_beat":
      throw new Error("Editorial decisions require the real desktop StudioService CAS; browser demonstrations cannot approve text or retain a service timing proposal.");
    case "set_narrative_premise":
      assertUnlocked(next, projectResource(next), ["content"]);
      next.narrative.premise = change.premise;
      break;
    case "add_scene": {
      assertUnlocked(next, projectResource(next), ["content", "timing"]);
      if (!Number.isInteger(change.duration_seconds) || change.duration_seconds <= 0 || change.duration_seconds > 86_400) {
        throw new Error("scene duration is out of bounds");
      }
      const previous = next.scenes.at(-1);
      const start = previous ? addTimelineTime(previous.start, previous.duration) : { num: "0", den: "1" };
      const duration = { num: String(change.duration_seconds), den: "1" };
      addTimelineTime(start, duration);
      next.scenes.push({
        id: crypto.randomUUID(),
        name: change.name,
        objective: change.objective,
        start,
        duration,
        renderer: "motion-canvas",
        status: "draft",
        beats: [],
        nodes: [],
        camera: { center_x: 960, center_y: 540, zoom: 1, rotation_deg: 0, safe_margin: 0.05 },
      });
      break;
    }
    case "move_scene":
      applyGeneralSceneTiming(next, change);
      break;
    case "update_scene_objective": {
      assertUnlocked(next, sceneResource(change.scene_id), ["content"]);
      const scene = next.scenes.find((entry) => entry.id === change.scene_id);
      if (scene) scene.objective = change.objective;
      break;
    }
    case "set_scene_renderer":
    case "set_reviewed_scene_renderer": {
      assertUnlocked(next, sceneResource(change.scene_id), ["renderer"]);
      if (!rendererEnabled(next, change.renderer)) {
        throw new Error("renderer requires an explicitly enabled project extension");
      }
      const scene = next.scenes.find((entry) => entry.id === change.scene_id);
      if (!scene) throw new Error("Scene is unavailable.");
      if (change.type === "set_reviewed_scene_renderer") {
        if (change.expected.resource !== "project:" + project.id || change.expected.generation !== project.generation
          || change.expected.revision !== project.revision || change.previous_renderer !== scene.renderer) {
          throw new Error("Renderer fidelity review is stale.");
        }
      } else if (requiresRendererFidelityReview(next, scene, change.renderer)) {
        throw new Error("Review the scene renderer fidelity before changing it.");
      }
      if (change.renderer !== "motion-canvas" && scene.nodes.some(node => node.style.text_runs?.length))
        throw new Error("Clear Canvas inline formatting before switching this scene's renderer.");
      scene.renderer = change.renderer;
      break;
    }
    case "set_scene_status": {
      assertUnlocked(next, sceneResource(change.scene_id), ["content"]);
      const scene = next.scenes.find((entry) => entry.id === change.scene_id);
      if (scene) scene.status = change.status;
      break;
    }
    case "conform_scenes_to_music": {
      if (change.base_revision !== project.revision)
        throw new Error("Multi-scene conform is stale; refresh the project.");
      const review=inspectMusicConform(next,change.targets,change.source_sha256);
      if (review.anchors_need_acknowledgement && !change.acknowledge_absolute_anchors)
        throw new Error("Acknowledge that global cues, markers and transcripts retain absolute times.");
      applyMusicConformToProject(next,review);
      break;
    }
    case "snap_scene_cut_to_music": {
      if (change.base_revision !== project.revision) {
        throw new Error("Music cut proposal is stale. Refresh the project revision.");
      }
      const proposal=inspectMusicCut(next,change.scene_id,change.beat_index,change.source_sha256);
      if (proposal.anchors_need_acknowledgement && !change.acknowledge_absolute_anchors) {
        throw new Error("Acknowledge that absolute audio cues, transcripts and markers will not move.");
      }
      applyMusicCutToProject(next,proposal);
      break;
    }
    case "set_scene_duration":
      applyGeneralSceneTiming(next, change);
      break;
    case "edit_scene_beat_timeline":
      applySceneBeatTimeline(next, change);
      break;
    case "upsert_scene_beat": {
      assertUnlocked(next, sceneResource(change.scene_id), ["content", "timing"]);
      const scene = next.scenes.find((entry) => entry.id === change.scene_id);
      if (!scene) throw new Error("resource not found: scene:" + change.scene_id);
      if (!change.beat.label.trim() || change.beat.label.length > 160 || change.beat.objective.length > 4_000) {
        throw new Error("scene beat is outside editable bounds");
      }
      const timing = inspectBeatTiming(change.beat, {
        start: formatBeatTime(change.beat.start),
        duration: formatBeatTime(change.beat.duration),
      }, scene.duration);
      if (!timing.ok) throw new Error(timing.message);
      if (
        next.narrative.beats.some((beat) => beat.id === change.beat.id) ||
        next.scenes.some((entry) =>
          entry.id !== scene.id && entry.beats.some((beat) => beat.id === change.beat.id)
        )
      ) {
        throw new Error("beat identity already belongs to another project resource");
      }
      const existing = scene.beats.findIndex((beat) => beat.id === change.beat.id);
      assertSceneBeatEditUnlocked(next, change.beat.id, scene.beats[existing], change.beat);
      if (existing >= 0) {
        scene.beats[existing] = structuredClone(change.beat);
      } else {
        if (scene.beats.length >= 32) throw new Error("scene has more than 32 authored beats");
        scene.beats.push(structuredClone(change.beat));
      }
      scene.beats.sort((left, right) => compareBeatTimelineTime(left.start, right.start) || left.id.localeCompare(right.id));
      break;
    }
    case "remove_scene_beat": {
      assertUnlocked(next, sceneResource(change.scene_id), ["content", "timing"]);
      const scene = next.scenes.find((entry) => entry.id === change.scene_id);
      if (!scene) throw new Error("resource not found: scene:" + change.scene_id);
      const beat = scene.beats.find((beat) => beat.id === change.beat_id);
      if (!beat) throw new Error("resource not found: beat:" + change.beat_id);
      assertSceneBeatEditUnlocked(next, change.beat_id, beat, undefined);
      scene.beats = scene.beats.filter((beat) => beat.id !== change.beat_id);
      break;
    }
    case "add_canvas_node": {
      assertUnlocked(next, sceneResource(change.scene_id), ["content", "position"]);
      if (change.node.keyframes.length) assertUnlocked(next, sceneResource(change.scene_id), ["timing"]);
      const scene = next.scenes.find((entry) => entry.id === change.scene_id);
      if (!scene) throw new Error("resource not found: scene:" + change.scene_id);
      if (!change.node.name.trim() || !change.node.kind.trim()) throw new Error("canvas node identity is invalid");
      if (change.node.style.text_runs?.length && scene.renderer !== "motion-canvas")
        throw new Error("Inline formatting requires the Motion Canvas renderer.");
      const inlineIssue = canvasInlineTextIssue(change.node.kind, change.node.text, change.node.style.text_runs ?? []);
      if (inlineIssue) throw new Error(inlineIssue);
      if (scene.nodes.some((node) => node.id === change.node.id)) throw new Error("canvas node identity already exists in scene");
      scene.nodes.push(structuredClone(change.node));
      break;
    }
    case "remove_canvas_node": {
      assertUnlocked(next, sceneResource(change.scene_id), ["content", "position"]);
      const scene = next.scenes.find((entry) => entry.id === change.scene_id);
      if (!scene) throw new Error("resource not found: scene:" + change.scene_id);
      const node = scene.nodes.find((node) => node.id === change.node_id);
      if (!node) throw new Error("resource not found: node:" + change.node_id);
      const objectLock = canvasRemovalLockIssue(node);
      if (objectLock) throw new Error(objectLock);
      if (node.keyframes.length) assertUnlocked(next, sceneResource(scene.id), ["timing"]);
      const conceptReference = canvasConceptRemovalIssue(next, scene.id, node.id);
      if (conceptReference) throw new Error(conceptReference);
      if (scene.nodes.some((node) => node.parent_id === change.node_id)) throw new Error("canvas node still has children; reparent them before removal");
      if (scene.nodes.some((node) => node.relations.some((relation) => relation.target_id === change.node_id))) {
        throw new Error("canvas node still has incoming relations; remove them before removal");
      }
      scene.nodes = scene.nodes.filter((node) => node.id !== change.node_id);
      break;
    }
    case "transform_canvas_node": {
      assertUnlocked(next, sceneResource(change.scene_id), ["position"]);
      const scene = next.scenes.find((entry) => entry.id === change.scene_id);
      const node = scene?.nodes.find((entry) => entry.id === change.node_id);
      if (!node) throw new Error("resource not found: node:" + change.node_id);
      applyNodeTransform(node, change.transform);
      break;
    }
    case "set_canvas_keyframe": {
      assertUnlocked(next, sceneResource(change.scene_id), ["position", "timing"]);
      const scene = next.scenes.find((entry) => entry.id === change.scene_id);
      const node = scene?.nodes.find((entry) => entry.id === change.node_id);
      if (!scene || !node) throw new Error("resource not found: node:" + change.node_id);
      const { at, property, value } = change.keyframe;
      if (!canvasKeyTimeInScene(at, scene.duration) || !Number.isFinite(value)) {
        throw new Error("canvas keyframe is out of bounds");
      }
      if ((property === "width" || property === "height") && value < 0) {
        throw new Error("canvas keyframe value is out of bounds");
      }
      if (property === "opacity" && (value < 0 || value > 1)) {
        throw new Error("canvas keyframe value is out of bounds");
      }
      const lock = property === "x" || property === "y"
        ? "position"
        : property === "width" || property === "height"
          ? "size"
          : property === "rotation_deg"
            ? "rotation"
            : "opacity";
      if (node.property_locks.includes(lock)) throw new Error("resource is locked: node motion property");
      const index = node.keyframes.findIndex((keyframe) =>
        keyframe.at.num === change.keyframe.at.num
        && keyframe.at.den === change.keyframe.at.den
        && keyframe.property === property
      );
      if (index >= 0) node.keyframes[index] = structuredClone(change.keyframe);
      else {
        if (node.keyframes.length >= 128) throw new Error("canvas keyframe budget exceeded");
        node.keyframes.push(structuredClone(change.keyframe));
      }
      node.keyframes.sort(compareCanvasKeyframes);
      break;
    }
    case "set_canvas_motion_keyframes": {
      applyCanvasMotion(next, change.scene_id, change.node_id, change.keyframes);
      break;
    }
    case "set_canvas_position_keyframe": {
      assertUnlocked(next, sceneResource(change.scene_id), ["position", "timing"]);
      const scene = next.scenes.find((entry) => entry.id === change.scene_id);
      const node = scene?.nodes.find((entry) => entry.id === change.node_id);
      if (!scene || !node) throw new Error("resource not found: node:" + change.node_id);
      if (!canvasKeyTimeInScene(change.at, scene.duration) ||
          !Number.isFinite(change.x) || !Number.isFinite(change.y)) {
        throw new Error("atomic canvas position keyframe is out of bounds");
      }
      if (node.property_locks.includes("position")) {
        throw new Error("resource is locked: node motion property");
      }
      const keys: CanvasKeyframe[] = [
        { at: change.at, property: "x", value: change.x, interpolation: change.interpolation },
        { at: change.at, property: "y", value: change.y, interpolation: change.interpolation },
      ];
      const existing = keys.filter((key) => node.keyframes.some((item) =>
        item.at.num === key.at.num && item.at.den === key.at.den &&
        item.property === key.property
      )).length;
      if (node.keyframes.length + keys.length - existing > 128) {
        throw new Error("atomic canvas position keyframes exceed node budget");
      }
      for (const key of keys) {
        const index = node.keyframes.findIndex((item) =>
          item.at.num === key.at.num && item.at.den === key.at.den &&
          item.property === key.property
        );
        if (index >= 0) node.keyframes[index] = structuredClone(key);
        else node.keyframes.push(structuredClone(key));
      }
      node.keyframes.sort(compareCanvasKeyframes);
      break;
    }
    case "set_canvas_linear_position_motion":
    case "set_canvas_out_cubic_position_motion": {
      assertUnlocked(next, sceneResource(change.scene_id), ["position", "timing"]);
      const scene = next.scenes.find((entry) => entry.id === change.scene_id);
      const profile = next.deliverables.find((entry) => entry.id === change.deliverable_id);
      if (!scene || !profile) throw new Error("native linear motion source scene or saved delivery profile is missing");
      const node = scene.nodes.find((entry) => entry.id === change.node_id);
      if (!node) throw new Error("resource not found: node:" + change.node_id);
      if (scene.renderer !== "motion-canvas" ||
        (node.parent_id !== null && !staticNativeGroupParent(node, scene)) ||
        ["group","clip_group"].includes(node.kind) ||
        scene.nodes.some((item) => item.parent_id === node.id)) {
        throw new Error("native linear motion requires a drawable Motion Canvas object with unchanged Group/Clip ancestors");
      }
      if (node.property_locks.includes("position")) {
        throw new Error("resource is locked: node motion property");
      }
      if (node.keyframes.length > 0) {
        throw new Error("native linear motion never overwrites existing keyframes");
      }
      if (!Number.isFinite(change.start_x) || !Number.isFinite(change.start_y) ||
        (change.start_x === node.x && change.start_y === node.y) ||
        !Number.isInteger(change.end_frame) || change.end_frame < 1 || change.end_frame > 36_000) {
        throw new Error("invalid native linear position source or positive end frame");
      }
      const frameNum = BigInt(profile.frame_rate.num);
      const frameDen = BigInt(profile.frame_rate.den);
      const durationNum = BigInt(scene.duration.num);
      const durationDen = BigInt(scene.duration.den);
      if (frameNum <= 0n || frameDen <= 0n || durationNum <= 0n || durationDen <= 0n) {
        throw new Error("native linear position requires exact positive frame rate and scene duration");
      }
      let timeNum = BigInt(change.end_frame) * frameDen;
      let timeDen = frameNum;
      if (timeNum * durationDen >= durationNum * timeDen) {
        throw new Error("native linear position endpoint must stay inside scene duration");
      }
      let a = timeNum;
      let b = timeDen;
      while (b !== 0n) {
        [a, b] = [b, a % b];
      }
      timeNum /= a;
      timeDen /= a;
      const start = { num: "0", den: "1" };
      const end = { num: timeNum.toString(), den: timeDen.toString() };
      const keys: CanvasKeyframe[] = [
        { at: start, property: "x", value: change.start_x, interpolation: "linear" },
        { at: start, property: "y", value: change.start_y, interpolation: "linear" },
        { at: end, property: "x", value: node.x, interpolation: change.type === "set_canvas_out_cubic_position_motion" ? "ease_out_cubic" : "linear" },
        { at: end, property: "y", value: node.y, interpolation: change.type === "set_canvas_out_cubic_position_motion" ? "ease_out_cubic" : "linear" },
      ];
      node.keyframes.push(...keys);
      break;
    }
    case "remove_canvas_keyframe": {
      assertUnlocked(next, sceneResource(change.scene_id), ["position", "timing"]);
      const node = next.scenes.find((entry) => entry.id === change.scene_id)?.nodes.find((entry) => entry.id === change.node_id);
      if (!node) throw new Error("resource not found: node:" + change.node_id);
      const lock = change.property === "x" || change.property === "y"
        ? "position"
        : change.property === "width" || change.property === "height"
          ? "size"
          : change.property === "rotation_deg"
            ? "rotation"
            : "opacity";
      if (node.property_locks.includes(lock)) throw new Error("resource is locked: node motion property");
      const index = node.keyframes.findIndex((keyframe) =>
        keyframe.at.num === change.at.num
        && keyframe.at.den === change.at.den
        && keyframe.property === change.property
      );
      if (index < 0) throw new Error("resource not found: canvas keyframe");
      node.keyframes.splice(index, 1);
      break;
    }
    case "update_canvas_text": {
      assertUnlocked(next, sceneResource(change.scene_id), ["content"]);
      const node = next.scenes.find((entry) => entry.id === change.scene_id)?.nodes.find((entry) => entry.id === change.node_id);
      if (!node) throw new Error("resource not found: node:" + change.node_id);
      if (node.property_locks.includes("text")) throw new Error("resource is locked: node text");
      const issue = canvasInlineTextIssue(node.kind, change.text, node.style.text_runs ?? []);
      if (issue) throw new Error(issue);
      node.text = change.text;
      break;
    }
    case "update_canvas_style": {
      assertUnlocked(next, sceneResource(change.scene_id), ["style"]);
      const scene = next.scenes.find(entry => entry.id === change.scene_id);
      const node = scene?.nodes.find(entry => entry.id === change.node_id);
      if (!scene || !node) throw new Error("resource not found: node:" + change.node_id);
      if (node.property_locks.includes("style")) throw new Error("resource is locked: node style");
      if (change.style.text_runs?.length && scene.renderer !== "motion-canvas")
        throw new Error("Inline formatting requires the Motion Canvas renderer.");
      const issue = canvasInlineTextIssue(node.kind, node.text, change.style.text_runs ?? []);
      if (issue) throw new Error(issue);
      node.style = structuredClone(change.style);
      break;
    }
    case "reparent_canvas_node": {
      assertUnlocked(next, sceneResource(change.scene_id), ["content", "position"]);
      const scene = next.scenes.find((entry) => entry.id === change.scene_id);
      if (!scene) throw new Error("resource not found: scene:" + change.scene_id);
      if (change.parent_id && (change.parent_id === change.node_id || !scene.nodes.some((node) => node.id === change.parent_id))) {
        throw new Error("canvas parent must be another node in the scene");
      }
      const node = scene.nodes.find((entry) => entry.id === change.node_id);
      if (!node) throw new Error("resource not found: node:" + change.node_id);
      if (node.property_locks.includes("parent") || node.property_locks.includes("order")) throw new Error("resource is locked: node hierarchy");
      if (!Number.isSafeInteger(change.z_index) || change.z_index < -2147483648 || change.z_index > 2147483647) {
        throw new Error("Use a signed 32-bit whole Z order.");
      }
      const proposal = proposeCanvasReparent(next, change.scene_id, change.node_id, change.parent_id, change.preserve);
      // The browser editor shares the same pre-mutation geometry proposal as
      // the inspector. Native writes still use the existing single Change.
      if (change.preserve === "local") Object.assign(node, proposal.pose);
      node.parent_id = change.parent_id;
      node.z_index = change.z_index;
      break;
    }
    case "set_canvas_relations": {
      assertUnlocked(next, sceneResource(change.scene_id), ["position"]);
      const scene = next.scenes.find((entry) => entry.id === change.scene_id);
      if (!scene) throw new Error("resource not found: scene:" + change.scene_id);
      if (change.relations.length > 128) throw new Error("too many canvas relations");
      if (change.relations.some((relation) => relation.target_id === change.node_id || !scene.nodes.some((node) => node.id === relation.target_id))) {
        throw new Error("canvas relation target is invalid");
      }
      const node = scene.nodes.find((entry) => entry.id === change.node_id);
      if (!node) throw new Error("resource not found: node:" + change.node_id);
      if (node.property_locks.includes("position")) throw new Error("resource is locked: node relations");
      node.relations = structuredClone(change.relations);
      break;
    }
    case "set_node_property_lock": {
      assertUnlocked(next, sceneResource(change.scene_id), ["content"]);
      const node = next.scenes.find((entry) => entry.id === change.scene_id)?.nodes.find((entry) => entry.id === change.node_id);
      if (!node) throw new Error("resource not found: node:" + change.node_id);
      if (change.locked && !node.property_locks.includes(change.property)) node.property_locks.push(change.property);
      if (!change.locked) node.property_locks = node.property_locks.filter((property) => property !== change.property);
      break;
    }
    case "set_camera": {
      assertUnlocked(next, sceneResource(change.scene_id), ["position"]);
      const scene = next.scenes.find((entry) => entry.id === change.scene_id);
      if (!scene) throw new Error("resource not found: scene:" + change.scene_id);
      scene.camera = structuredClone(change.camera);
      break;
    }
    case "add_marker":
      assertUnlocked(next, projectResource(next), ["timing"]);
      next.markers.push({ id: crypto.randomUUID(), at: change.at, label: change.label });
      break;
    case "add_asset":
      assertUnlocked(next, projectResource(next), ["content"]);
      if (next.assets.some((asset) => asset.id === change.asset.id)) {
        throw new Error("duplicate asset id");
      }
      next.assets.push(structuredClone(change.asset));
      break;
    case "remove_asset": {
      assertUnlocked(next, projectResource(next), ["content"]);
      const hasReference = (design: Project["production_design"]) =>
        design?.plan?.reference_analyses?.some(analysis => analysis.asset_id === change.asset_id);
      if (hasReference(next.production_design) || next.branch_workspaces.some(workspace =>
        hasReference(workspace.base_state.production_design)
          || (workspace.branch_id !== next.active_branch && hasReference(workspace.current_state.production_design))
      )) throw new Error("Asset remains attached to a reference analysis.");
      if (recipeDesignStates(next).some(state => Object.values(state.production_design?.delivery_recipes ?? {}).some(recipe =>
          recipe.original_mix?.music_asset_id === change.asset_id || recipe.original_mix?.sfx_asset_id === change.asset_id))) {
        throw new Error("Asset remains referenced by a delivery recipe in the project or a retained branch; clear or migrate those references before deletion.");
      }
      if(next.production_design?.identity_origins?.some(record=>
        record.provenance_asset_id===change.asset_id ||
        record.consent_asset_id===change.asset_id))
        throw new Error("Identity consent/provenance assets cannot be removed while referenced.");
      if(next.production_design?.captures?.some(record=>
        record.screenshot_asset_id===change.asset_id ||
        record.manifest_asset_id===change.asset_id ||
        record.fixture_state_asset_id===change.asset_id))
        throw new Error("Asset is referenced by an immutable capture provenance record.");
      if(next.production_design?.measured_tables?.some(table=>table.source_asset_id===change.asset_id))
        throw new Error("Asset remains bound to a measured table; relink data before deleting source.");
      const referencesSfxAsset = (audio: Project["audio"]) =>
        audio.sfx_cues?.some(cue => cue.source_asset_id === change.asset_id);
      if (referencesSfxAsset(next.audio) || next.branch_workspaces.some(workspace =>
        referencesSfxAsset(workspace.base_state.audio) ||
        (workspace.branch_id !== next.active_branch && referencesSfxAsset(workspace.current_state.audio))
      )) {
        throw new Error("Asset is referenced by a semantic SFX cue; remove the event before deleting its WAV.");
      }
      const referencesSourceAsset = ({audio, brief}: Pick<Project, "audio" | "brief">) =>
        audio.voice_tracks.some(track => track.asset_id === change.asset_id) ||
        [...brief.claims, ...(brief.retired_claims ?? []).map(entry => entry.claim)]
          .some(claim => claim.source?.kind === "asset" && claim.source.asset_id === change.asset_id);
      if (referencesSourceAsset(next) || next.branch_workspaces.some(workspace =>
        referencesSourceAsset(workspace.base_state) || referencesSourceAsset(workspace.current_state)
      )) {
        throw new Error("asset is still referenced by project state");
      }
      if (!next.assets.some((asset) => asset.id === change.asset_id)) {
        throw new Error("resource not found: asset:" + change.asset_id);
      }
      next.assets = next.assets.filter((asset) => asset.id !== change.asset_id);
      break;
    }
    case "propagate_delivery_setting": {
      next.deliverables = applyDeliverySettingPropagation(next, change.propagation);
      break;
    }
    case "upsert_deliverable": {
      assertUnlocked(next, projectResource(next), ["content"]);
      assertDeliveryProfileUnlocked(next, change.profile.id);
      const profile = structuredClone(change.profile);
      assertAuthoredNarrativeCut(next, profile.included_scene_ids);
      const sourceConflict=deliveryTextSourceConflict(next,profile);
      if(sourceConflict)throw new Error(sourceConflict);
      const frameRate = Number(profile.frame_rate.num) / Number(profile.frame_rate.den);
      if (
        !profile.name.trim() || profile.name.length > 160 ||
        !profile.language.trim() || profile.language.length > 64 ||
        !Number.isInteger(profile.width) || !Number.isInteger(profile.height) ||
        profile.width <= 0 || profile.height <= 0 || profile.width > 16384 || profile.height > 16384 ||
        ![44100, 48000, 96000].includes(profile.audio_sample_rate_hz) ||
        !Number.isFinite(frameRate) || frameRate <= 0 || frameRate > 240 ||
        profile.adaptation_notes.length > 64 ||
        profile.adaptation_notes.some((note) => !note.trim() || note.length > 1000)
      ) throw new Error("deliverable profile is invalid");
      if (profile.parent_profile_id === profile.id) {
        throw new Error("deliverable profile cannot derive from itself");
      }
      if ((profile.parent_profile_id === null) !== (profile.source_revision === null)) {
        throw new Error("derived deliverable profiles require both parent and source revision");
      }
      if (profile.source_revision !== null && profile.source_revision > next.revision) {
        throw new Error("deliverable source revision is newer than project state");
      }
      if (profile.parent_profile_id && profile.adaptation_notes.length === 0) {
        throw new Error("derived deliverable profile requires at least one adaptation note");
      }
      if (profile.framing_strategy === "crop" && !profile.crop_approved) {
        throw new Error("crop framing requires explicit approval");
      }
      if (profile.voice_track_id && !next.audio.voice_tracks.some((track) => track.id === profile.voice_track_id)) {
        throw new Error("deliverable voice track does not exist");
      }
      const includedSceneIds = profile.included_scene_ids.length > 0
        ? new Set(profile.included_scene_ids)
        : null;
      const textNodes = next.scenes
        .filter((scene) => !includedSceneIds || includedSceneIds.has(scene.id))
        .flatMap((scene) => scene.nodes.filter((node) => node.kind === "text"));
      const allTextNodeIds = new Set(next.scenes.flatMap((scene) => scene.nodes).filter((node) => node.kind === "text").map((node) => node.id));
      if (Object.keys(profile.text_overrides).some((nodeId) => !allTextNodeIds.has(nodeId))) {
        throw new Error("deliverable text override targets an unknown text node");
      }
      const included = new Set(profile.included_scene_ids);
      const protectedIds = new Set(profile.protected_scene_ids);
      if (included.size !== profile.included_scene_ids.length || protectedIds.size !== profile.protected_scene_ids.length) {
        throw new Error("deliverable scene lists cannot contain duplicates");
      }
      let lastSceneIndex = -1;
      for (const sceneId of profile.included_scene_ids) {
        const sceneIndex = next.scenes.findIndex((scene) => scene.id === sceneId);
        if (sceneIndex < 0) throw new Error("deliverable cut references an unknown scene");
        if (sceneIndex <= lastSceneIndex) throw new Error("deliverable cut must preserve approved project scene order");
        lastSceneIndex = sceneIndex;
      }
      for (const sceneId of profile.protected_scene_ids) {
        if (!next.scenes.some((scene) => scene.id === sceneId)) {
          throw new Error("deliverable protected scene does not exist");
        }
        if (profile.included_scene_ids.length > 0 && !included.has(sceneId)) {
          throw new Error("deliverable cut cannot omit a protected narrative scene");
        }
      }
      const parent = profile.parent_profile_id
        ? next.deliverables.find((candidate) => candidate.id === profile.parent_profile_id) ?? null
        : null;
      if (profile.parent_profile_id && !parent) {
        throw new Error("deliverable parent profile does not exist");
      }
      if (parent && profile.language !== parent.language) {
        if (textNodes.some((node) => !profile.text_overrides[node.id]?.trim())) {
          throw new Error("localized deliverable requires explicit text for every canvas text node in its cut");
        }
        const voiceConflict = localizedVoiceConflict(next, profile);
        if (voiceConflict) throw new Error(voiceConflict.detail);
      }
      const lineage = new Map(next.deliverables.map((candidate) => [candidate.id, candidate]));
      lineage.set(profile.id, profile);
      const visited = new Set<string>();
      let cursor = profile.parent_profile_id;
      while (cursor) {
        if (visited.has(cursor)) throw new Error("deliverable profile lineage contains a cycle");
        visited.add(cursor);
        const ancestor = lineage.get(cursor);
        if (!ancestor) throw new Error("deliverable parent profile does not exist");
        cursor = ancestor.parent_profile_id;
      }
      const duplicate = next.deliverables.find(
        (candidate) => candidate.id !== profile.id && candidate.name.trim().toLowerCase() === profile.name.trim().toLowerCase(),
      );
      if (duplicate) throw new Error("deliverable profile name is already used");
      const index = next.deliverables.findIndex((candidate) => candidate.id === profile.id);
      if (index >= 0) next.deliverables[index] = profile;
      else {
        if (next.deliverables.length >= 128) throw new Error("too many deliverable profiles");
        next.deliverables.push(profile);
      }
      break;
    }
    case "remove_deliverable": {
      assertUnlocked(next, projectResource(next), ["content"]);
      assertDeliveryProfileUnlocked(next, change.profile_id);
      if (next.production_design?.delivery_recipes?.[change.profile_id]) throw new Error("Clear the saved delivery recipe before removing this profile.");
      if (next.deliverables.length <= 1) throw new Error("a project must keep at least one deliverable profile");
      if (next.reviews.some((review) => review.anchor.profile_id === change.profile_id)) {
        throw new Error("deliverable profile is referenced by review history");
      }
      if (!next.deliverables.some((profile) => profile.id === change.profile_id)) {
        throw new Error("resource not found: deliverable:" + change.profile_id);
      }
      next.deliverables = next.deliverables.filter((profile) => profile.id !== change.profile_id);
      break;
    }
    case "set_active_voice_track": {
      assertUnlocked(next, projectResource(next), ["content"]);
      if (!next.audio.voice_tracks.some((track) => track.id === change.track_id)) {
        throw new Error("resource not found: voice-track:" + change.track_id);
      }
      next.audio.active_voice_track_id = change.track_id;
      break;
    }
    case "upsert_transcript_segment": {
      assertUnlocked(next, projectResource(next), ["content", "timing"]);
      const segment = structuredClone(change.segment);
      validateTranscriptEmphasis(segment.text, segment.emphasis);
      const zero = { num: "0", den: "1" };
      if (
        !next.audio.voice_tracks.some((track) => track.id === segment.voice_track_id) ||
        !segment.text.trim() || segment.text.length > 8000 ||
        compareBeatTimelineTime(segment.start, zero) < 0 || compareBeatTimelineTime(segment.end, segment.start) <= 0
      ) throw new Error("transcript segment is invalid");
      const index = next.audio.transcript.findIndex((candidate) => candidate.id === segment.id);
      const previous = next.audio.transcript[index];
      const sameBasis = previous !== undefined && sameTranscriptAlignmentBasis(previous, segment);
      if (segment.alignment.kind === "measured" && !sameBasis) {
        throw new Error("measured transcript alignment requires a qualified alignment boundary");
      }
      if (previous && !sameBasis) {
        for (const cue of next.audio.cues) {
          if (cue.source_segment_id === segment.id && cue.evidence === "transcript_aligned") cue.evidence = "unknown";
        }
      }
      if (previous) next.audio.transcript[index] = segment;
      else next.audio.transcript.push(segment);
      break;
    }
    case "remove_transcript_segment": {
      assertUnlocked(next, projectResource(next), ["content", "timing"]);
      if (next.audio.cues.some((cue) => cue.source_segment_id === change.segment_id)) {
        throw new Error("transcript segment is referenced by an audio cue");
      }
      if (!next.audio.transcript.some((segment) => segment.id === change.segment_id)) {
        throw new Error("resource not found: transcript-segment:" + change.segment_id);
      }
      next.audio.transcript = next.audio.transcript.filter((segment) => segment.id !== change.segment_id);
      break;
    }
    case "upsert_audio_cue": {
      assertUnlocked(next, projectResource(next), ["timing"]);
      const cue = structuredClone(change.cue);
      if (!cue.label.trim() || cue.label.length > 512 || compareBeatTimelineTime(cue.at, { num: "0", den: "1" }) < 0) {
        throw new Error("audio cue is invalid");
      }
      if (cue.source_segment_id && !next.audio.transcript.some((segment) => segment.id === cue.source_segment_id)) {
        throw new Error("audio cue references an unknown transcript segment");
      }
      const index = next.audio.cues.findIndex((candidate) => candidate.id === cue.id);
      const previous = next.audio.cues[index];
      if ((cue.evidence === "measured" || cue.evidence === "transcript_aligned") &&
        (!previous || !sameCueTimingBasis(previous, cue))) {
        throw new Error("measured cue evidence requires a qualified evidence boundary");
      }
      if (index >= 0) next.audio.cues[index] = cue;
      else next.audio.cues.push(cue);
      break;
    }
    case "remove_audio_cue": {
      assertUnlocked(next, projectResource(next), ["timing"]);
      if (!next.audio.cues.some((cue) => cue.id === change.cue_id)) {
        throw new Error("resource not found: audio-cue:" + change.cue_id);
      }
      next.audio.cues = next.audio.cues.filter((cue) => cue.id !== change.cue_id);
      break;
    }
    case "upsert_semantic_sfx": {
      assertUnlocked(next,projectResource(next),["content","timing"]);
      assertUnlocked(next,"scene:"+change.cue.scene_id,["content","timing"]);
      next.audio.sfx_cues = validatedSfxCueUpsert(next, change.cue);
      const scene=next.scenes.find(s=>s.id===change.cue.scene_id);
      if(scene)scene.status="draft";
      break;
    }
    case "remove_semantic_sfx": {
      assertUnlocked(next,projectResource(next),["content","timing"]);
      const previous=next.audio.sfx_cues?.find(c=>c.id===change.cue_id);
      if(!previous)throw new Error("Missing original semantic SFX source cue.");
      assertUnlocked(next,"scene:"+previous.scene_id,["content","timing"]);
      next.audio.sfx_cues=next.audio.sfx_cues?.filter(c=>c.id!==change.cue_id)??[];
      const scene=next.scenes.find(s=>s.id===previous.scene_id);
      if(scene)scene.status="draft";
      break;
    }
    case "set_mix_intent": {
      assertUnlocked(next, projectResource(next), ["content"]);
      const values = [change.mix.voice_gain_db, change.mix.music_gain_db];
      if (values.some((value) => !Number.isFinite(value) || value < -120 || value > 24)) {
        throw new Error("mix gain is out of bounds");
      }
      next.audio.mix = structuredClone(change.mix);
      break;
    }
    case "set_visual_language":
      assertUnlocked(next, projectResource(next), ["style"]);
      validateVisualLayoutTokens(change.visual_language.layout_tokens);
      next.visual_language = structuredClone(change.visual_language);
      if (next.visual_language.layout_tokens?.length === 0) delete next.visual_language.layout_tokens;
      break;
    case "add_proposal_set": {
      const set = change.proposal_set;
      if (set.base_revision !== next.revision) {
        throw new Error("proposal set base does not match current project revision");
      }
      if (set.selected !== null) {
        throw new Error("new proposal sets must be unselected");
      }
      if (next.proposal_sets.some((other) => other.id === set.id)) {
        throw new Error("duplicate proposal set id");
      }
      if (set.proposals.length < 2 || set.proposals.length > 12) {
        throw new Error("proposal set must contain 2..=12 alternatives");
      }
      if (set.proposals.length > set.search_budget.candidates) {
        throw new Error("proposal set exceeds its candidate budget");
      }
      if (set.proposals.some((proposal, index) => set.proposals.slice(0, index).some((other) =>
        sameValue(other.structure, proposal.structure) && sameValue(other.edits, proposal.edits)
      ))) {
        throw new Error("proposal alternatives have the same structure and edits");
      }
      requireCurrentProposalSceneOrders(next, set);
      next.proposal_sets.push(structuredClone(set));
      break;
    }
    case "select_proposal": {
      const set = next.proposal_sets.find((entry) => entry.id === change.proposal_set_id);
      if (!set) throw new Error("resource not found: proposal-set:" + change.proposal_set_id);
      if (set.base_revision + 1 !== next.revision) throw new Error("proposal set is stale for current project revision");
      if (!set.proposals.some((proposal) => proposal.id === change.proposal_id)) {
        throw new Error("resource not found: proposal:" + change.proposal_id);
      }
      requireCurrentProposalSceneOrders(next, set);
      set.selected = change.proposal_id;
      break;
    }
    case "upsert_extension": {
      assertUnlocked(next, projectResource(next), ["content"]);
      const extension = structuredClone(change.extension);
      if (
        !extension.name.trim() || extension.name.length > 160 ||
        !extension.package_version.trim() || extension.package_version.length > 96 ||
        !/^[0-9a-f]{64}$/.test(extension.digest_sha256) ||
        !extension.license.trim() || extension.license.length > 128 ||
        !extension.source.trim() || extension.source.length > 2048
      ) throw new Error("extension descriptor is invalid");
      if (extension.enabled && extension.rights_status !== "cleared") {
        throw new Error("extension rights must be cleared before opt-in");
      }
      if (extension.enabled && next.extensions.some(
        (candidate) => candidate.id !== extension.id && candidate.enabled && candidate.kind === extension.kind,
      )) throw new Error("another extension of this kind is already enabled");
      const renderer = extension.kind === "remotion-renderer"
        ? "remotion"
        : extension.kind === "manim-gl-renderer" ? "manim-gl" : null;
      if (!extension.enabled && renderer && next.scenes.some((scene) => scene.renderer === renderer)) {
        throw new Error("extension cannot be disabled while its renderer is in use");
      }
      const index = next.extensions.findIndex((candidate) => candidate.id === extension.id);
      if (index >= 0) next.extensions[index] = extension;
      else next.extensions.push(extension);
      break;
    }
    case "remove_extension": {
      assertUnlocked(next, projectResource(next), ["content"]);
      const extension = next.extensions.find((candidate) => candidate.id === change.extension_id);
      if (!extension) throw new Error("resource not found: extension:" + change.extension_id);
      const renderer = extension.kind === "remotion-renderer"
        ? "remotion"
        : extension.kind === "manim-gl-renderer" ? "manim-gl" : null;
      if (renderer && next.scenes.some((scene) => scene.renderer === renderer)) {
        throw new Error("extension cannot be removed while its renderer is in use");
      }
      next.extensions = next.extensions.filter((candidate) => candidate.id !== change.extension_id);
      break;
    }
    case "upsert_handoff": {
      assertUnlocked(next, projectResource(next), ["content"]);
      const binding = structuredClone(change.binding);
      if (
        !binding.external_id.trim() || binding.external_id.length > 256 ||
        !binding.local_resource.trim() || binding.local_resource.length > 512 ||
        (binding.external_revision !== null && (!binding.external_revision.trim() || binding.external_revision.length > 256))
      ) throw new Error("handoff binding is invalid");
      const output = binding.direction === "artifact_output" || binding.direction === "evidence_output";
      const exactDigest = binding.artifact_sha256 !== null && /^[0-9a-f]{64}$/.test(binding.artifact_sha256);
      if (output !== exactDigest) {
        throw new Error("artifact/evidence outputs require an exact digest; context bindings do not carry one");
      }
      const localExists =
        binding.local_resource === projectResource(next) ||
        (binding.local_resource.startsWith("scene:") && next.scenes.some((scene) => "scene:" + scene.id === binding.local_resource)) ||
        (binding.local_resource.startsWith("asset:") && next.assets.some((asset) => "asset:" + asset.id === binding.local_resource)) ||
        (binding.local_resource.startsWith("deliverable:") && next.deliverables.some((profile) => "deliverable:" + profile.id === binding.local_resource));
      if (!localExists) throw new Error("handoff references an unknown local resource");
      const index = next.handoffs.findIndex((candidate) => candidate.id === binding.id);
      if (index >= 0) next.handoffs[index] = binding;
      else next.handoffs.push(binding);
      break;
    }
    case "remove_handoff": {
      assertUnlocked(next, projectResource(next), ["content"]);
      if (!next.handoffs.some((candidate) => candidate.id === change.binding_id)) {
        throw new Error("resource not found: handoff:" + change.binding_id);
      }
      next.handoffs = next.handoffs.filter((candidate) => candidate.id !== change.binding_id);
      break;
    }
    case "record_model_invocation": {
      if (change.receipt.base_revision !== next.revision) {
        throw new Error("model invocation base must match the current project revision");
      }
      if (!change.receipt.resource_refs.length || !change.receipt.data_classes.length) {
        throw new Error("model invocation receipt is incomplete");
      }
      if (new Set(change.receipt.data_classes).size !== change.receipt.data_classes.length) {
        throw new Error("model invocation data classes contain duplicates");
      }
      if (next.model_invocations.some((receipt) => receipt.id === change.receipt.id)) {
        throw new Error("duplicate model invocation receipt id");
      }
      next.model_invocations.push(structuredClone(change.receipt));
      break;
    }
    case "create_branch": {
      const name = change.name.trim();
      if (!name || name.length > 120 || next.branches.some((branch) => branch.name.toLowerCase() === name.toLowerCase())) {
        throw new Error("branch name is invalid or already used");
      }
      saveActiveWorkspace(next);
      const branchId = crypto.randomUUID();
      const state = captureBranchState(next);
      next.branches.push({
        id: branchId,
        name,
        parent_branch: next.active_branch,
        base_revision: next.revision,
        head_revision: next.revision,
        protected: false,
        created_at: new Date().toISOString(),
      });
      next.branch_workspaces.push({
        branch_id: branchId,
        base_revision: next.revision,
        base_state: structuredClone(state),
        current_state: state,
      });
      break;
    }
    case "checkout_branch": {
      if (change.branch_id === next.active_branch) break;
      saveActiveWorkspace(next);
      const workspace = next.branch_workspaces.find((entry) => entry.branch_id === change.branch_id);
      if (!workspace) throw new Error("resource not found: branch:" + change.branch_id);
      restoreBranchState(next, workspace.current_state);
      next.active_branch = change.branch_id;
      break;
    }
    case "merge_branch": {
      if (change.source_branch_id === next.active_branch) throw new Error("cannot merge a branch into itself");
      saveActiveWorkspace(next);
      const sourceBranch = next.branches.find((branch) => branch.id === change.source_branch_id);
      if (!sourceBranch) throw new Error("resource not found: branch:" + change.source_branch_id);
      if (sourceBranch.parent_branch !== next.active_branch) {
        throw new Error("first-party merge currently requires the source branch to descend directly from the active target");
      }
      const sourceWorkspace = next.branch_workspaces.find((entry) => entry.branch_id === change.source_branch_id);
      if (!sourceWorkspace) throw new Error("resource not found: branch:" + change.source_branch_id);
      const target = captureBranchState(next);
      const merged = mergeBranchState(sourceWorkspace.base_state, target, sourceWorkspace.current_state);
      assertSceneTimingUnlocked(next, merged.scenes);
      assertAudioMergeUnlocked(next, target.audio, merged.audio);
      const resource = projectResource(next);
      if (!sameValue(target.narrative, merged.narrative)) {
        assertUnlocked(next, resource, ["content"]);
      }
      if (!sameValue(target.brief, merged.brief)) {
        assertUnlocked(next, resource, ["content"]);
        const archived = merged.brief.retired_claims ?? [];
        if ((target.brief.retired_claims ?? []).some(entry => !archived.some(candidate => sameValue(entry, candidate))))
          throw new Error("A branch merge cannot erase or rewrite a retired claim.");
        for (const entry of archived) {
          const original = target.brief.claims.find(claim => claim.id === entry.claim.id);
          if (!original) continue;
          if (!sameValue(original, entry.claim)) throw new Error("Review the current claim before merging its retirement.");
          const blocker = claimRetirementBlocker(next, original.id);
          if (blocker) throw new Error(blocker);
          await requireClaimReviewsCanRetire(next, {
            active_branch: next.active_branch, brief: merged.brief,
            narrative: merged.narrative, production_design: merged.production_design,
          }, original.id);
        }
        const mergedClaims = new Map(merged.brief.claims.map(claim => [claim.id, claim]));
        for (const claim of target.brief.claims) {
          if (!sameValue(claim, mergedClaims.get(claim.id))) {
            assertUnlocked(next, "claim:" + claim.id, ["content"]);
          }
        }
      }
      if (!branchStateEqual(target.visual_language, merged.visual_language)) {
        assertUnlocked(next, resource, ["style"]);
      }
      const beforeDesign = target.production_design;
      const afterDesign = merged.production_design;
      if (!branchStateEqual(beforeDesign?.plan ?? null, afterDesign?.plan ?? null)
          || !branchStateEqual(beforeDesign?.brand_profile ?? null, afterDesign?.brand_profile ?? null)
          || !branchStateEqual(beforeDesign?.brand_exceptions ?? [], afterDesign?.brand_exceptions ?? [])
          || !branchStateEqual(beforeDesign?.taste_profile ?? null, afterDesign?.taste_profile ?? null)
          || !branchStateEqual(beforeDesign?.project_decisions ?? [], afterDesign?.project_decisions ?? [])) {
        assertUnlocked(next, resource, ["content"]);
      }
      const beforeCapsules = beforeDesign?.capsules ?? [];
      const afterCapsules = afterDesign?.capsules ?? [];
      if (!sameValue(beforeCapsules, afterCapsules)) {
        assertUnlocked(next, resource, ["content"]);
        const previous = new Map(beforeCapsules.map(capsule => [capsule.id, capsule]));
        const proposed = new Map(afterCapsules.map(capsule => [capsule.id, capsule]));
        for (const [id, capsule] of previous) {
          if (!sameValue(capsule, proposed.get(id))) {
            assertUnlocked(next, sceneResource(capsule.scene_id), ["content"]);
          }
        }
        for (const [id, capsule] of proposed) {
          if (previous.get(id)?.scene_id !== capsule.scene_id) {
            assertUnlocked(next, sceneResource(capsule.scene_id), ["content"]);
          }
        }
      }
      const mergedScenes = new Map(merged.scenes.map(scene => [scene.id, scene]));
      const forkCapsules = sourceWorkspace.base_state.production_design?.capsules ?? [];
      for (const before of target.scenes) {
        const after = mergedScenes.get(before.id);
        const resource = sceneResource(before.id);
        if (before.nodes.some(node => node.property_locks.length)) {
          const retained = new Map(after?.nodes.map(node => [node.id, node]));
          for (const node of before.nodes) {
            if (!node.property_locks.length) continue;
            const proposed = retained.get(node.id);
            if (proposed) assertCanvasMergeKeepsLockedFields(node, proposed);
            else throw new Error(canvasRemovalLockIssue(node)!);
          }
        }
        if (after && !branchStateEqual(before.beats, after.beats))
          assertUnlocked(next, resource, ["content", "timing"]);
        if (target.locks.some(lock => lock.resource === resource && lock.kind === "timing")
          && canvasMotionTracksChanged(before, after))
          assertUnlocked(next, resource, ["timing"]);
        assertSceneBeatRosterUnlocked(next, before.beats, after?.beats ?? []);
        if (after && sceneContentChanged(before, after))
          assertUnlocked(next, resource, ["content"]);
        if (after && target.locks.some(lock => lock.resource === resource && lock.kind === "style")
          && canvasStyleChanged(before, after))
          assertUnlocked(next, resource, ["style"]);
        if (target.locks.some(lock => lock.resource === resource && lock.kind === "position")
          && (!after || canvasLayoutChanged(before, after)))
          assertUnlocked(next, resource, ["position"]);
        if (after && before.renderer !== after.renderer) {
          assertUnlocked(next, resource, ["renderer"]);
          if (requiresRendererFidelityReview(next, before, after.renderer)
            && target.production_design?.capsules.some(capsule => capsule.scene_id === before.id
              && !forkCapsules.some(original => branchStateEqual(capsule, original))))
            throw new Error("Review the scene renderer fidelity in the target branch before merging.");
        }
      }
      const mergedProfiles = new Map(merged.deliverables.map(profile => [profile.id, profile]));
      for (const before of target.deliverables) {
        const id = before.id;
        if (!sameValue(before, mergedProfiles.get(id)) ||
            !sameValue(target.production_design?.delivery_recipes?.[id], merged.production_design?.delivery_recipes?.[id])) {
          assertDeliveryProfileUnlocked(next, id);
        }
      }
      const targetProfiles = new Map(target.deliverables.map(profile => [profile.id, profile]));
      const voiceContextChanged = !branchStateEqual(target.audio, merged.audio)
        || !branchStateEqual(target.deliverables, merged.deliverables);
      for (const profile of merged.deliverables) {
        const updated = !sameValue(profile, targetProfiles.get(profile.id));
        if (updated) assertAuthoredNarrativeCut(merged, profile.included_scene_ids);
        if (updated || voiceContextChanged) {
          const conflict = localizedVoiceConflict(merged, profile);
          if (conflict && (updated || localizedVoiceConflict(target, profile)?.code !== conflict.code)) {
            throw new Error(conflict.detail);
          }
        }
      }
      restoreBranchState(next, merged);
      next.merges.push({
        id: crypto.randomUUID(),
        source_branch: change.source_branch_id,
        target_branch: next.active_branch,
        base_revision: sourceWorkspace.base_revision,
        committed_revision: null,
        merged_at: new Date().toISOString(),
      });
      break;
    }
    case "add_review": {
      const input = claimReviewBindingInput(next, change.resource);
      if (change.resource.startsWith("claim:") && input === null)
        throw new Error("resource not found: " + change.resource);
      const claimBinding = input === null ? undefined : await claimReviewBindingDigest(input);
      next.reviews.push({
        id: crypto.randomUUID(),
        kind: change.kind,
        anchor: {
          resource: change.resource,
          branch_id: next.active_branch,
          revision: next.revision,
          start: structuredClone(change.start),
          end: structuredClone(change.end),
          locale: change.locale,
          profile_id: change.profile_id,
          ...(claimBinding ? { claim_binding_sha256: claimBinding } : {}),
        },
        body: change.body,
        status: "open",
        resolution: null,
        created_at: new Date().toISOString(),
        resolved_at: null,
      });
      break;
    }
    case "resolve_review": {
      const review = next.reviews.find((entry) => entry.id === change.review_id);
      if (!review) throw new Error("resource not found: review:" + change.review_id);
      if (!change.resolution.trim()) throw new Error("review resolution is out of bounds");
      if (review.status === "dismissed") throw new Error("A dismissed review cannot be resolved.");
      if (review.anchor.resource.startsWith("claim:")) {
        const input = claimReviewBindingInput(next, review.anchor.resource);
        if (!input || review.anchor.branch_id !== next.active_branch
          || !review.anchor.claim_binding_sha256
          || await claimReviewBindingDigest(input) !== review.anchor.claim_binding_sha256) {
          throw new Error("Add a new review for the current claim source.");
        }
      }
      review.status = "resolved";
      review.resolution = change.resolution;
      review.resolved_at = new Date().toISOString();
      break;
    }
    case "supersede_claim_review": {
      const original = next.reviews.find(review => review.id === change.review_id);
      const input = original && claimReviewBindingInput(next, original.anchor.resource);
      const digest = input ? await claimReviewBindingDigest(input) : null;
      if (!original || !claimReviewReplacements(next, original, digest).some(review => review.id === change.replacement_review_id))
        throw new Error("Select a resolved review of the current claim source with the same review scope.");
      original.status = "dismissed";
      original.superseded_by = change.replacement_review_id;
      break;
    }
    case "reopen_review": {
      const review = next.reviews.find((entry) => entry.id === change.review_id);
      if (!review) throw new Error("resource not found: review:" + change.review_id);
      if (review.superseded_by) throw new Error("A superseded claim review is historical.");
      if (retiredClaimResource(next.brief, review.anchor.resource)) throw new Error("Reviews of retired claims are historical.");
      review.status = "needs_recheck";
      review.resolution = null;
      review.resolved_at = null;
      break;
    }
    case "set_lock":
      if (!next.locks.some((lock) => lock.resource === change.resource && lock.kind === change.kind)) {
        next.locks.push({ id: crypto.randomUUID(), resource: change.resource, kind: change.kind, note: change.note });
      }
      break;
    case "remove_lock":
      if (!next.locks.some((lock) => lock.id === change.lock_id)) throw new Error("resource not found: lock:" + change.lock_id);
      next.locks = next.locks.filter((lock) => lock.id !== change.lock_id);
      break;
  }
  return finishSimulatedChange(next, change, record);
}

async function finishSimulatedChange(next: Project, change: Change, record: boolean): Promise<Project> {
  await validateBrandGovernance(next);
  validateSfxProject(next);
  validateDistillations(next);
  await validateProductStages(next);
  validateCameraReframes(next);
  await validateCraftDisclosures(next);
  validateCaptureRecords(next);
  validateIdentityRegistry(next);
  await validateStageCaptureCards(next);
  await validateCaptureBoards(next);
  validateMeasuredData(next);
  validateMetricSourceNoticesOnEdit(next);
  await validateEvaluatorState(next);
  validateSavedRecipeStates(next);
  next.revision += 1;
  const activeBranch = next.branches.find((branch) => branch.id === next.active_branch);
  if (!activeBranch) throw new Error("active branch is missing");
  activeBranch.head_revision = next.revision;

  if (change.type === "merge_branch") {
    const pending = [...next.merges].reverse().find(
      (merge) => merge.target_branch === next.active_branch && merge.committed_revision === null,
    );
    if (pending) pending.committed_revision = next.revision;
  }

  const reviewPreservingChanges = new Set<Change["type"]>([
    "create_branch",
    "checkout_branch",
    "add_review",
    "resolve_review",
    "reopen_review",
    "supersede_claim_review",
    "record_model_invocation",
    "set_lock",
    "remove_lock",
  ]);
  if (!reviewPreservingChanges.has(change.type)) {
    next.reviews.forEach((review) => {
      if (
        !retiredClaimResource(next.brief, review.anchor.resource) &&
        review.anchor.branch_id === next.active_branch &&
        review.anchor.revision < next.revision &&
        review.status === "resolved"
      ) {
        review.status = "needs_recheck";
        review.resolution = null;
        review.resolved_at = null;
      }
    });
  }

  next.updated_at = new Date().toISOString();
  if (record) {
    browserEvents.push({ revision: next.revision, change: structuredClone(change), created_at: next.updated_at });
    browserState.project = structuredClone(next);
  }
  return next;
}

function scopedEditChange(scene_id: string, edit: ScopedCanvasEdit): Change {
  switch (edit.kind) {
    case "text": return { type:"update_canvas_text", scene_id, node_id:edit.node_id, text:edit.text };
    case "style": return { type:"update_canvas_style", scene_id, node_id:edit.node_id, style:edit.style };
    case "transform": return { type:"transform_canvas_node", scene_id, node_id:edit.node_id, transform:edit.transform };
    case "keyframe": return { type:"set_canvas_keyframe", scene_id, node_id:edit.node_id, keyframe:edit.keyframe };
    case "motion": return { type:"set_canvas_motion_keyframes", scene_id, node_id:edit.node_id, keyframes:edit.keyframes };
  }
}

/** Pure editorial A/B: no journal writes, persistence or renderer evidence. */
export async function previewCreativePatch(project: Project, patch: CreativePatch) {
  assertUnlocked(project, projectResource(project), ["content","style","position","timing"]);
  if (patch.base_revision !== project.revision || !patch.rationale.trim() || new TextEncoder().encode(patch.rationale).length > 4000
    || /[\u0000-\u0009\u000b-\u001f\u007f]/u.test(patch.rationale) || !patch.edits.length || patch.edits.length > 128) throw new Error("Creative patch is stale or outside its bounded scope.");
  const source = project.scenes.find(s => s.id === patch.scene_id);
  const ids = new Set(patch.edits.map(edit => edit.node_id));
  if (!source || [...ids].some(id => !source.nodes.some(n => n.id === id))) throw new Error("Patch target is outside the selected scene.");
  let candidate = structuredClone(project);
  const paired = new Set<string>();
  for (const edit of patch.edits) {
    if (edit.kind === "transform" || edit.kind === "motion") {
      if (paired.has(edit.node_id)) continue;
      const transforms = patch.edits.filter((entry): entry is Extract<ScopedCanvasEdit,{kind:"transform"}> => entry.kind === "transform" && entry.node_id === edit.node_id);
      const motions = patch.edits.filter((entry): entry is Extract<ScopedCanvasEdit,{kind:"motion"}> => entry.kind === "motion" && entry.node_id === edit.node_id);
      const hasSingleKeys = patch.edits.some(entry => entry.kind === "keyframe" && entry.node_id === edit.node_id);
      if (transforms.length === 1 && motions.length === 1 && !hasSingleKeys) {
        candidate = simulationCandidate(candidate);
        applyCanvasMotion(candidate, patch.scene_id, edit.node_id, motions[0].keyframes, transforms[0].transform);
        candidate = await finishSimulatedChange(candidate, { type:"apply_creative_patch", patch }, false);
        paired.add(edit.node_id);
        continue;
      }
    }
    candidate = await simulateChange(candidate, scopedEditChange(patch.scene_id,edit), "editorial-preview", false);
  }
  const after = candidate.scenes.find(s => s.id === patch.scene_id)!;
  let num = BigInt(source.start.num)*BigInt(source.duration.den)+BigInt(source.duration.num)*BigInt(source.start.den);
  let den = BigInt(source.start.den)*BigInt(source.duration.den);
  let a = num < 0n ? -num : num, b = den;
  while (b !== 0n) { const r = a%b; a=b; b=r; }
  num /= a || 1n; den /= a || 1n;
  return { source_revision:project.revision, scene_id:source.id,
    before:source.nodes.filter(n => ids.has(n.id)), after:after.nodes.filter(n => ids.has(n.id)),
    dirty_start:source.start, dirty_end:{num:String(num),den:String(den)},
    kind:"semantic_diff_full_scene_invalidation_not_pixel_verification" as const };
}

/** Original take playback is a separate read-only owner operation. */
export async function readOriginalVoiceAudition(project:Project,trackId:string,confirmed:boolean):Promise<Uint8Array>{
  if(!isTauri())throw new Error("Original take listening requires the Motionwright desktop runtime.");
  const request=originalVoiceAuditionRequest(project,trackId,confirmed);
  const result=await invoke<unknown>("read_original_voice_audition",{request});
  return verifyOriginalVoiceAuditionBytes(result,request.source_sha256);
}

export async function readOriginalVoiceWindow(project:Project,trackId:string,confirmed:boolean,window:OriginalVoiceWindow):Promise<Uint8Array>{
  if(!isTauri())throw new Error("Original take listening requires the Motionwright desktop runtime.");
  const request=originalVoiceWindowRequest(project,trackId,confirmed,window);
  const {track}=measuredVoiceAuditionSource(project,trackId);
  const result=await invoke<unknown>("read_original_voice_audition",{request});
  return verifyOriginalVoiceWindowBytes(result,track.sample_rate_hz,track.channels,window.frame_count);
}

/** Read the exact saved, conformed PCM16 cut or one window on its output clock. */
export async function readOriginalVoiceCutAudition(
  project: Project, profileId: string, confirmed: boolean, window?: OriginalMixAuditionWindow,
): Promise<Uint8Array> {
  if (!isTauri()) throw new Error("Voice-only cut listening requires the Motionwright desktop runtime.");
  const profile = project.deliverables.find(profile => profile.id === profileId);
  const recipe = savedDeliveryRecipe(project, profileId);
  if (!profile?.voice_track_id || !recipe || recipe.original_mix || !recipe.voice_only_cut_sha256)
    throw new Error("Save an explicitly reviewed voice-only cut before auditioning.");
  const cut = await requireCurrentVoiceCut(project, profile, recipe.voice_only_cut_sha256);
  if (!cut) throw new Error("Save an explicitly reviewed voice-only cut before auditioning.");
  if (window) {
    if (!confirmed) throw new Error("Confirm permission to listen to this exact original take locally.");
    validateOriginalMixAuditionWindow(window, cut.outputFrames);
    const {track} = measuredVoiceAuditionSource(project, profile.voice_track_id);
    const request = {project_id:project.id,generation:project.generation,revision:project.revision,
      track_id:track.id,source_sha256:track.source_sha256,owner_attests_preview_rights:true,
      deliverable_profile_id:profileId,output_window:{start_frame:window.start_frame,frame_count:window.frame_count}};
    const result = await invoke<unknown>("read_original_voice_audition", {request});
    return verifyOriginalVoiceWindowBytes(result, 48000, 2, window.frame_count);
  }
  if (cut.sourceFrames > ORIGINAL_MIX_WINDOW_FRAMES || cut.outputFrames > ORIGINAL_MIX_WINDOW_FRAMES)
    throw new Error("Choose an output window to listen to this saved voice cut.");
  const request = { ...originalVoiceAuditionRequest(project, profile.voice_track_id, confirmed), deliverable_profile_id: profileId };
  const result = await invoke<unknown>("read_original_voice_audition", {request});
  return verifyVoiceCutAuditionBytes(result, cut.outputFrames);
}

export async function nativeOriginalMixAudition(
  project:Project,options:import('./nativeMixTypes').OriginalMixPreviewOptions
):Promise<Uint8Array>{
  if(!isTauri())throw new Error('Original multi-bus WAV playback requires the verified desktop domain service.');
  const profile = project.deliverables.find(item => item.id === options.deliverable_profile_id);
  const recipe = savedDeliveryRecipe(project, options.deliverable_profile_id);
  if (!profile || !recipe?.original_mix) throw new Error("Save an enabled original mix recipe for this profile before auditioning.");
  validateDeliveryRecipe(project, profile.id, recipe);
  const mix = recipe.original_mix;
  if (!profile.voice_track_id || !project.audio.voice_tracks.some(track => track.id === profile.voice_track_id)) {
    throw new Error("Explicitly bind this delivery profile to an available measured voice take before auditioning.");
  }
  if(!options.owner_attests_preview_rights||
      (options.music_asset_id!==null&&typeof options.music_asset_id!=="string")||
      (options.sfx_asset_id!==null&&typeof options.sfx_asset_id!=="string")||
      ![options.music_asset_id,options.sfx_asset_id].filter((id):id is string=>id!==null).every(assetId=>
        project.assets.some(asset=>asset.id===assetId&&asset.media_type.startsWith('audio/')&&
          /^[a-f0-9]{64}$/.test(asset.content_sha256??'')))||
      (options.music_asset_id!==null&&options.music_asset_id===options.sfx_asset_id)||
      !project.deliverables.some(profile=>profile.id===options.deliverable_profile_id)||
      ![options.sfx_gain_db,options.duck_attenuation_db].every(Number.isFinite)||
      options.sfx_gain_db< -80||options.sfx_gain_db>12||
      options.duck_attenuation_db<0||options.duck_attenuation_db>30||
      ![options.duck_attack_samples,options.duck_release_samples].every(value=>
        Number.isInteger(value)&&value>=1&&value<=48000)){
    throw new Error('Original mixing needs saved source-bound assets, explicit preview-use rights confirmation and bounded sample gains.');
  }
  const cut = await requireCurrentVoiceCut(project, profile, mix.voice_cut_sha256);
  const window = options.output_window;
  if (window) {
    const frames = measuredVoiceAuditionSource(project, profile.voice_track_id).frames;
    validateOriginalMixAuditionWindow(window, cut?.outputFrames ?? frames);
  }
  const request = savedOriginalMixAuditionRequest(project, options, mix);
  const result=await invoke<Uint8Array|ArrayBuffer|number[]>('native_original_mix_audition',{request});
  const bytes=result instanceof Uint8Array?result:
    result instanceof ArrayBuffer?new Uint8Array(result):
    Array.isArray(result) && result.length<=3*1024*1024
      && result.every(byte=>Number.isInteger(byte)&&byte>=0&&byte<=255)?Uint8Array.from(result):null;
  if(!bytes||bytes.byteLength<44||bytes.byteLength>3*1024*1024||
     bytes[0]!==82||bytes[1]!==73||bytes[2]!==70||bytes[3]!==70||
     bytes[8]!==87||bytes[9]!==65||bytes[10]!==86||bytes[11]!==69){
    throw new Error('Native source mixer did not return a bounded original RIFF/WAVE audition.');
  }
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(bytes.byteLength!==view.getUint32(4,true)+8||
     view.getUint16(20,true)!==1||view.getUint16(22,true)!==2||
     view.getUint32(24,true)!==48000||view.getUint16(34,true)!==16||
     bytes[36]!==100||bytes[37]!==97||bytes[38]!==116||bytes[39]!==97||
     view.getUint32(40,true)!==bytes.byteLength-44)
    throw new Error("Native source mixer returned a malformed or mismatched stereo PCM payload.");
  const outputFrames = window?.frame_count ?? cut?.outputFrames;
  if (outputFrames !== undefined && bytes.byteLength !== 44 + outputFrames * 4)
    throw new Error("Native audition does not match the exact saved mix sample range.");
  return bytes;
}

/** One bounded, read-only inventory of durable references; no media or proof cache. */
export async function readNativeAudioQcReceiptInventory(
  project: Project, deliverableId: string,
): Promise<NativeAudioQcReceiptInventoryResponse> {
  if (!isTauri()) return { kind: "unavailable", reason: "unsupported_platform" };
  try {
    return readNativeAudioQcReceiptInventoryResponse(await invoke<unknown>("native_av_audio_qc_receipt_inventory", {
      request: { project_id: project.id, generation: project.generation,
        revision: project.revision, deliverable_id: deliverableId },
    }), project, deliverableId);
  } catch {
    throw new Error("Saved audio measurement references could not be read. No production was requested.");
  }
}

/** Exact durable selection. The existing native proof reader owns all admission. */
export async function readNativeAudioQcReceipt(
  project: Project, deliverableId: string, hint: NativeAudioQcReceiptHint, expectedMuxReceiptId?: string,
): Promise<NativeAvAudioQcResponse> {
  if (!isTauri()) return { kind: "unavailable", reason: "unsupported_platform" };
  try {
    const result = readNativeAvAudioQcResponse(await invoke<unknown>("recover_native_av_audio_qc", {
      request: { project_id: project.id, generation: project.generation,
        revision: project.revision, deliverable_id: deliverableId,
        decoded_measurement_receipt_id: hint.decoded_measurement_receipt_id,
        expected_master_sha256: hint.master_sha256,
        ...(expectedMuxReceiptId === undefined ? {} : { expected_mux_receipt_id: expectedMuxReceiptId }) },
    }), hint.master_sha256);
    if (result.kind === "report"
      && result.report.qc.measurement_receipt_id !== hint.decoded_measurement_receipt_id) {
      throw new Error("Receipt identity differs");
    }
    return result;
  } catch {
    throw new Error("The original audio QC could not be read. No render or measurement was requested.");
  }
}

/** Read completed mux selectors without Native execution or audio measurement. */
export async function readSavedNativeMasterInventory(
  project:Project,deliverableId:string,sourceRevision?:number,
):Promise<SavedMasterInventory>{
  if(!isTauri())throw new Error("Saved original media requires the desktop runtime.");
  return parseSavedMasterInventory(await invoke<unknown>("native_av_saved_master_inventory",{
    request:{project_id:project.id,generation:project.generation,revision:project.revision,
      deliverable_id:deliverableId,...(sourceRevision===undefined?{}:{source_revision:sourceRevision})},
  }),project,deliverableId,sourceRevision);
}
export async function readHistoricalSavedNativeMasterInventory(
  project:Project,sourceRevision:number,
):Promise<HistoricalSavedMasterInventory>{
  if(!isTauri())throw new Error("Saved original media requires the desktop runtime.");
  return parseHistoricalSavedMasterInventory(await invoke<unknown>("native_av_saved_master_inventory",{
    request:{project_id:project.id,generation:project.generation,revision:project.revision,source_revision:sourceRevision},
  }),project,sourceRevision);
}

export function openNativeAvPlayback(project: Pick<Project, "id" | "generation" | "revision">, streamToken: string, sha256: string): Promise<void> {
  return invoke<void>("open_native_av_playback", {
    request: { project_id: project.id, generation: project.generation, revision: project.revision,
      stream_token: streamToken, expected_master_sha256: sha256 },
  });
}

export function closeNativeAvPlayback(streamToken: string): Promise<void> {
  return invoke<void>("close_native_av_playback", { streamToken });
}

export async function prepareSavedNativeMuxReview(
  project:Project,deliverableId:string,hint:SavedMasterHint,sourceRevision?:number,
):Promise<NativeAvPlayback>{
  if(!isTauri())throw new Error("Saved original media requires the desktop runtime.");
  const data=await invoke<unknown>("review_native_av_master",{
    request:{project_id:project.id,generation:project.generation,revision:project.revision,
      deliverable_id:deliverableId,mux_receipt_id:hint.mux_receipt_id,expected_master_sha256:hint.master_sha256,
      ...(sourceRevision===undefined?{}:{source_revision:sourceRevision})},
  });
  const playback=parseNativeAvPlayback(data,{
    project,exportToken:null,deliverableId,masterSha256:hint.master_sha256,savedMaster:hint,sourceRevision,
    savedHybridFrameCount:hint.fps_num===30&&hint.fps_den===1?hint.frame_count:undefined,
  });
  if(playback.kind!=="stream"||!playback.url.startsWith("motionwright-media://localhost/")
    ||playback.sizeBytes>MAX_BINARY_REVIEW_BYTES) return playback;
  // The prepared reader already holds the verified original. Keep the fallback
  // on that reader instead of opening the artifact again by path.
  const {stream_token:streamToken}=data as {stream_token:string};
  const {sizeBytes,sha256}=playback;
  return {...playback,readSmallSavedMaster:async()=>{
    const data=await invoke<unknown>("review_native_av_master",{
      request:{project_id:project.id,generation:project.generation,revision:project.revision,
        stream_token:streamToken,expected_master_sha256:sha256},
    });
    const bytes=verifiedNativeReviewBytes(data);
    if(bytes.byteLength!==sizeBytes) throw new Error("Native media does not match the selected original length.");
    return bindNativeReviewBytes(bytes,sha256);
  }};
}


export interface PrivateDeliveryPlan {
  project_id: string;
  generation: string;
  revision: number;
  deliverable_id: string;
  mux_receipt_id: string;
  previous_commit_id: string | null;
  artifact: { sha256: string; size_bytes: number };
}

export interface PreparedPrivateDelivery { plan: PrivateDeliveryPlan; subject: string }
export interface PrivateDeliveryManifest { commit_id: string; plan: PrivateDeliveryPlan }

interface PrivateDeliveryInspection {
  project_id: string;
  generation: string;
  deliverable_id: string;
  revision: number;
  manifest: PrivateDeliveryManifest | null;
}

function isPrivateDeliveryId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)
    && value !== "00000000-0000-0000-0000-000000000000";
}

function privateDeliveryKey(project: Project, deliverableId: string) {
  return ["motionwright", "private-delivery", "v1", project.id, project.generation, deliverableId].join(":");
}

function readPendingEffect(key: string): string | null | undefined {
  try { return localStorage.getItem(key); }
  catch { return undefined; }
}

export function privateDeliveryNeedsInspection(project: Project, deliverableId: string) {
  return readPendingEffect(privateDeliveryKey(project, deliverableId)) !== null;
}

function requirePrivateDeliveryReady(key: string) {
  if (readPendingEffect(key) !== null) {
    throw new Error("Inspect the slot before another private delivery.");
  }
}

function clearPendingEffect(key: string, pending: string) {
  if (readPendingEffect(key) !== pending) return;
  try { localStorage.removeItem(key); }
  catch { /* Keep effects fenced if local retention is unavailable. */ }
}

function privateDeliveryResolved(inspection: PrivateDeliveryInspection, pending: string) {
  try {
    const original: PrivateDeliveryPlan = JSON.parse(pending);
    if (original.project_id !== inspection.project_id || original.generation !== inspection.generation
      || original.deliverable_id !== inspection.deliverable_id || !Number.isSafeInteger(original.revision)
      || original.revision < 0
      || !(original.previous_commit_id === null || isPrivateDeliveryId(original.previous_commit_id))) return false;
    // Both comparisons fence the retained approval at the Store's transactional
    // CAS. An unchanged slot at the same revision cannot prove it has settled.
    return inspection.revision > original.revision || (inspection.revision === original.revision
      && inspection.manifest !== null && inspection.manifest.commit_id !== original.previous_commit_id);
  } catch { return false; }
}

function privateDeliveryFailure(cause: unknown, subject: string) {
  if (!cause || typeof cause !== "object") return;
  const reply = cause as Record<string, unknown>;
  if (reply.schema === "motionwright.private-delivery-failure/1" && reply.subject === subject
    && (reply.certainty === "not_started" || reply.certainty === "outcome_unknown") && typeof reply.message === "string") {
    return { certainty: reply.certainty, message: reply.message };
  }
}

export async function inspectPrivateDelivery(project: Project, deliverableId: string) {
  if (!isTauri()) throw new Error("Private delivery requires the desktop runtime.");
  const key = privateDeliveryKey(project, deliverableId);
  const pending = readPendingEffect(key);
  const inspection = await invoke<PrivateDeliveryInspection>("inspect_private_delivery", {
    request: { project_id: project.id, generation: project.generation, deliverable_id: deliverableId },
  });
  if (!inspection || inspection.project_id !== project.id || inspection.generation !== project.generation
    || inspection.deliverable_id !== deliverableId || !Number.isSafeInteger(inspection.revision)
    || inspection.revision < 0) {
    throw new Error("Private delivery inspection did not bind this saved slot.");
  }
  const { manifest } = inspection;
  if (manifest !== null && (!manifest?.plan || !isPrivateDeliveryId(manifest.commit_id)
    || manifest.plan.project_id !== inspection.project_id || manifest.plan.generation !== inspection.generation
    || manifest.plan.deliverable_id !== inspection.deliverable_id || !Number.isSafeInteger(manifest.plan.revision)
    || manifest.plan.revision < 0 || manifest.plan.revision > inspection.revision)) {
    throw new Error("Private delivery returned a different slot.");
  }
  if (typeof pending === "string" && privateDeliveryResolved(inspection, pending)) {
    clearPendingEffect(key, pending);
  }
  return manifest;
}

export async function preparePrivateDelivery(project: Project, deliverableId: string, hint: SavedMasterHint) {
  if (!isTauri()) throw new Error("Private delivery requires the desktop runtime.");
  requirePrivateDeliveryReady(privateDeliveryKey(project, deliverableId));
  const prepared = await invoke<PreparedPrivateDelivery>("prepare_private_delivery", {
    request: { project_id: project.id, generation: project.generation, revision: project.revision,
      deliverable_id: deliverableId, mux_receipt_id: hint.mux_receipt_id, expected_master_sha256: hint.master_sha256 },
  });
  const { plan, subject } = prepared;
  if (plan.project_id !== project.id || plan.generation !== project.generation || plan.revision !== project.revision
    || plan.deliverable_id !== deliverableId || plan.mux_receipt_id !== hint.mux_receipt_id
    || plan.artifact.sha256 !== hint.master_sha256 || !Number.isSafeInteger(plan.artifact.size_bytes)
    || plan.artifact.size_bytes < 1 || plan.artifact.size_bytes > 1024 * 1024 * 1024
    || !/^private-delivery:[0-9a-f]{64}$/.test(subject)) {
    throw new Error("Private delivery preparation did not bind the selected master.");
  }
  return prepared;
}

export class PrivateDeliveryNotStartedError extends Error {
  constructor(reason: unknown) {
    super(typeof reason === "string" ? reason : reason instanceof Error ? reason.message : "Private delivery did not start.");
    this.name = "PrivateDeliveryNotStartedError";
  }
}

export async function commitPrivateDelivery(project: Project, prepared: PreparedPrivateDelivery, beforeDispatch: NativeDeliveryDispatchCheck) {
  const key = privateDeliveryKey(project, prepared.plan.deliverable_id);
  let grant: EffectGrantReceipt;
  let pending: string;
  try {
    beforeDispatch();
    requirePrivateDeliveryReady(key);
    grant = await issueEffectGrant("promote_private_delivery", project, prepared.subject);
    beforeDispatch();
    requirePrivateDeliveryReady(key);
    pending = JSON.stringify(prepared.plan);
    localStorage.setItem(key, pending);
    if (readPendingEffect(key) !== pending) {
      throw new Error("The private delivery could not be retained before dispatch.");
    }
  } catch (reason) {
    throw new PrivateDeliveryNotStartedError(reason);
  }
  let manifest: PrivateDeliveryManifest;
  try {
    manifest = await invoke<PrivateDeliveryManifest>("commit_private_delivery", {
      request: { plan: prepared.plan, effect_grant: grant.token },
    });
  } catch (cause) {
    const failure = privateDeliveryFailure(cause, prepared.subject);
    if (failure?.certainty === "not_started") {
      clearPendingEffect(key, pending);
      throw new PrivateDeliveryNotStartedError(failure.message);
    }
    throw failure ? new Error(failure.message) : cause;
  }
  const plan = manifest.plan, expected = prepared.plan;
  if (!isPrivateDeliveryId(manifest.commit_id) || plan.project_id !== expected.project_id
    || plan.generation !== expected.generation || plan.revision !== expected.revision
    || plan.deliverable_id !== expected.deliverable_id || plan.mux_receipt_id !== expected.mux_receipt_id
    || plan.previous_commit_id !== expected.previous_commit_id || plan.artifact.sha256 !== expected.artifact.sha256
    || plan.artifact.size_bytes !== expected.artifact.size_bytes) {
    throw new Error("Private delivery returned a different receipt. Inspect the slot.");
  }
  clearPendingEffect(key, pending);
  return manifest;
}

function savedMasterExportKey(project: Project, hint: SavedMasterHint) {
  return ["motionwright", "saved-master-export", "v1", project.id, project.generation, hint.mux_receipt_id].join(":");
}

const savedMasterExportPending = "The previous copy is unconfirmed. Inspect the original destination.";

export function savedMasterExportNeedsInspection(project: Project, hint: SavedMasterHint) {
  return readPendingEffect(savedMasterExportKey(project, hint)) !== null;
}

/** A NEW local delivery permission; recovery hints never restore an export token. */
export async function exportSavedNativeMaster(
  project:Project,deliverableId:string,hint:SavedMasterHint,destination:string,
  includeIntegrityManifest=false,beforeDispatch?:NativeDeliveryDispatchCheck,
):Promise<MasterExportReceipt>{
  if(!isTauri())throw new Error("Saved MP4 delivery requires the desktop runtime.");
  const path=destination.trim();
  if(!path.toLowerCase().endsWith(".mp4"))throw new Error("Choose a new absolute .mp4 destination.");
  const key = savedMasterExportKey(project, hint);
  beforeDispatch?.();
  if (readPendingEffect(key) !== null) throw new Error(savedMasterExportPending);
  const grant = await issueEffectGrant("deliver_local", project, path);
  beforeDispatch?.();
  if (readPendingEffect(key) !== null) throw new Error(savedMasterExportPending);
  const attempt = crypto.randomUUID();
  localStorage.setItem(key, attempt);
  if (readPendingEffect(key) !== attempt) {
    throw new Error("The saved master copy could not be retained before dispatch.");
  }
  const original = {
    project_id: project.id, generation: project.generation, revision: project.revision,
    deliverable_id: deliverableId, mux_receipt_id: hint.mux_receipt_id,
    expected_master_sha256: hint.master_sha256, destination: path,
    include_integrity_manifest: includeIntegrityManifest,
  };
  let value: unknown;
  try {
    value = await invoke<unknown>("export_saved_native_av_master", {
      request: { ...original, effect_grant: grant.token },
    });
  } catch (cause) {
    if (cause && typeof cause === "object") {
      const failure = cause as Record<string, unknown>;
      if (failure.schema === "motionwright.saved-master-export-failure/1"
        && Object.entries(original).every(([field, expected]) => failure[field] === expected)
        && typeof failure.message === "string") {
        if (failure.certainty === "not_started") clearPendingEffect(key, attempt);
        throw new Error(failure.message);
      }
    }
    throw cause;
  }
  const result = parseSavedMasterExportReceipt(value, project, deliverableId, hint, path, includeIntegrityManifest);
  clearPendingEffect(key, attempt);
  return result;
}

/** Read only the original registered PNG; browser demonstrations cannot synthesize this result. */
export async function registeredCapturePng(request:CapturePngRequest):Promise<Uint8Array<ArrayBuffer>> {
  if(!isTauri())throw new Error("Original capture preview requires the project's connected Desktop service.");
  return verifiedCapturePngBytes(await invoke<unknown>("registered_capture_png",{request}),request.screenshot_sha256);
}
