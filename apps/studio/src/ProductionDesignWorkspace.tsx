import { nativeRelinkCandidates, proposeNativeSourceRelink, relinkRequest, type ProductionRelinkInput } from "./nativeSourceRelink";
import { timelineSelectionScope, type TimelineEditorRequest } from "./timelineSelection";
import ExpandedStudy from "./ExpandedStudy";
import NativeInspectionWorkbench from "./NativeInspectionWorkbench";
import NativeContrastWorkbench from "./NativeContrastWorkbench";
import type { NativeFindingSource } from "./nativeFindingDraft";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type Ref, type RefObject } from "react";
import { ArrowLeft, ArrowUpRight, Check, FileBox, FolderOpen, Layers, Maximize, Plus, RefreshCw, Save } from "./studioIcons";
import type { CanvasNode, Change, Project, Scene, DeliverableProfile, MotionCanvasRenderEvidence, SceneBoundaryContextRequest, SceneBoundaryEndpoint, ScopedMutationChange } from "./types";
import { seconds } from "./types";
import { lastFramingTime } from "./deliveryNavigation";
import { reviewBoundaryAppearance } from "./boundaryAppearanceReview";
import CompositionStudy from "./CompositionStudy";
import { previewTransform } from "./canvasMotion";
import SceneCompositionStudy from "./SceneCompositionStudy";
import { buildComponentSceneStudy, buildSavedComponentSceneStudy, type ComponentSceneStudy } from "./componentSceneStudy";
import { resolvedProfileTextOverrides, sampleProfileLayout } from "./profileComposition";
import { canvasBackground, inheritedTextInk } from "./canvasInheritedInk";
import { parseSceneBoundaryEndpoint, PRODUCT_HERO_DEFINITIONS, realizeVersionedProductHero, sameValue, sceneBoundaryNarrativeRoles, sceneBoundaryArchetypes, validateProductionPlanContent, plannedShotSourceIssue } from "./creativeProduction";
import ComponentRevisionReview, { useComponentRevisionReview } from "./ComponentRevisionReview";
import { bootstrap, projectHistory, savedNativeWindowFilmOptions, sceneBoundaryAuthoringContext } from "./api";
import {
  acknowledgeProductionDraft, assertProductionOrigins, boundaryFilmOptionsFromRawInput, boundaryFromRawInput, cleanProductionPlan, createProductionDraft, decodeProductionCopy, editProductionDraft,
  encodeProductionFile, inspectProductionOutcome, prepareProductionSubmission, productionConflict,
  productionCopyKey, productionHasInput, productionHasWork, productionLabel, productionOutcomeMatches,
  productionPointerKey, productionPreparationMatches, productionScope, productionUnconfirmed, productionDraftValue,
  PRODUCTION_RECOVERY_PREFIX, readProductionCopies, readProductionRecoveryPointer, recoverProductionAfterReadFailure, reconcileProductionDraft, releaseProductionOutcome,
  resolveProductionDraft, retainProductionFailure, retainProductionOrigin, retainReviewedProductionIntent, writeProductionCopy,
} from "./productionDesignDraft";
import type { ProductionBoundaryInput, ProductionCustody, ProductionDraft, ProductionInput, ProductionOperation, ProductionOutcomeReview, ProductionRecoveryEntry, ProductionTarget } from "./productionDesignDraft";
import type { HeroConfig, ProductHeroVersion, ProductionPlan, ProductionClock, PlannedShot, NarrativeEvidenceKind } from "./creativeProduction";
import "./production-plan-workspace.css";
import PaidGenerationWorkspace from "./PaidGenerationWorkspace";
import type { GenerationMediaView } from "./GenerationOutputReview";
import CreativePatchWorkbench from "./CreativePatchWorkbench";
import ProceduralFieldWorkbench, { type ProceduralCanvasResume, type ProceduralCanvasView } from "./ProceduralFieldWorkbench";
import BrandTasteWorkbench from "./BrandTasteWorkbench";
import CreativeEvaluatorWorkbench, { type EvaluationCanvasTarget } from "./CreativeEvaluatorWorkbench";
import MusicClockWorkbench from "./MusicClockWorkbench";
import ProductStageWorkbench, { type StageCanvasResume, type StageCanvasView } from "./ProductStageWorkbench";
import CameraReframeWorkbench from "./CameraReframeWorkbench";
import SemanticGraphWorkbench, { type SemanticGraphWorkbenchProps } from "./SemanticGraphWorkbench";
import CaptureSourceWorkbench, { type CaptureSourceDraft, type CaptureSourceDraftUpdate } from "./CaptureSourceWorkbench";
import CaptureBoardWorkbench, { type SourceBoardOrigin } from "./CaptureBoardWorkbench";
import IdentityOriginWorkbench, { type IdentityMediaReturn } from "./IdentityOriginWorkbench";
import MeasuredDataWorkbench, { type MeasuredCanvasTarget, type MeasuredReturnView } from "./MeasuredDataWorkbench";
import RenderTailWorkbench from "./RenderTailWorkbench";
import NativePropertyFidelityWorkbench from "./NativePropertyFidelityWorkbench";
import type { ProductionFidelityInput } from "./nativePropertyFidelityDraft";
import NativeSourceWorkbench, { type NativeSourceServices } from "./NativeSourceWorkbench";
import ManimEditableSourceWorkbench from "./ManimEditableSourceWorkbench";
import ComponentDistillationWorkbench from "./ComponentDistillationWorkbench";
import CraftLibraryWorkbench, { type CraftLibrarySelection } from "./CraftLibraryWorkbench";
import CraftSourceBar, { type CraftSourceContext } from "./CraftSourceBar";
import { craftProductCameraPreset,craftSourceBoardMode,craftGraphKind,craftAuthoringExample,craftAudioTarget, type CraftAudioTarget, type CraftDefinition, type CraftRoute} from "./craftLibrary";
import type { NativeReviewRepairDraft } from "./nativeReviewRepair";
import "./production-design.css";
import "./component-workspace.css";
import { Button, Chip, ColorField, DisclosureChevron, Field, FormSection, IconButton, ScrubSlider, SegmentedControl, Select, TextInput, Textarea } from "./ui";

type Commit = (change: Change) => Promise<void>;
type ProductionCommit = (change: Change) => Promise<Project>;
const previewIdentity = "00000000-0000-4000-8000-000000000005";
const componentLayoutNames = {
  product_hero_reveal: "Product hero",
  typography_focus: "Single statement",
  typography_contrast: "Two ideas",
  split_explanation: "Split explanation",
  contrast_comparison: "Before and after",
  editorial_quote: "Quote",
  metric_evidence: "Metric with source",
  step_sequence: "Step in a sequence",
} satisfies Record<NonNullable<HeroConfig["layout"]>, string>;
const aspects = [{ label:"16:9", width:1920,height:1080 },{ label:"9:16",width:1080,height:1920 },{label:"1:1",width:1080,height:1080}];
type ComponentView = "saved" | "proposed" | "compare";
export type ComponentCanvasView = { nodeId:string; aspect:string; mode:ComponentView };
export type ComponentCanvasResume = ComponentCanvasView & { pattern:CraftDefinition|null };

type ObservedProductionCopy = { key: string; writerId: string; raw: string | null };
type ProductionSession = { draft: ProductionDraft; custody: ProductionCustody; inFlight: boolean; preparing: boolean;
  firstRead: ObservedProductionCopy | null;
  pointerObserved: boolean; editedWhileRecoveryBlocked: boolean;
  error: string | null; backupError: string | null; recoveryProblem: string | null; notice: string | null; copies: ProductionRecoveryEntry[]; limited: boolean; notify?: () => void };
// Author buffers survive tab/workspace navigation. They never own Project state
// and never replay a stored mutation. App's existing coordinator is the writer.
const productionSessions = new Map<string, ProductionSession>();
const productionOwner = (scope: string) => JSON.stringify((JSON.parse(scope) as unknown[]).slice(0, 3));
const message = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
function notifyProduction(session: ProductionSession) {
  for (const value of productionSessions.values()) if (productionOwner(value.draft.scope) === productionOwner(session.draft.scope)) value.notify?.();
}
function productionBusy(project: Project) {
  const owner = JSON.stringify([project.id, project.generation, project.active_branch]);
  return [...productionSessions.values()].some(value => productionOwner(value.draft.scope) === owner && (value.inFlight || value.preparing));
}
function observeProductionCopy(scope: string, writerId: string, state: Pick<ProductionSession, "firstRead">) {
  const key = productionCopyKey(scope, writerId), raw = window.localStorage.getItem(key);
  if (state.firstRead && (state.firstRead.key !== key || state.firstRead.raw !== raw))
    throw new Error("The original Production recovery bytes changed. The first observation remains available for download.");
  // Record even an observed absence before decoding or another read can fail.
  state.firstRead ??= { key, writerId, raw };
  return { key, raw };
}
function assertProductionFirstRead(session: ProductionSession) {
  const source = session.firstRead;
  if (!source) return;
  if (source.raw === null || window.localStorage.getItem(source.key) !== source.raw)
    throw new Error("The original Production recovery bytes changed or remain missing. The first observation was kept.");
  const pointer = window.sessionStorage.getItem(productionPointerKey(session.draft.scope));
  if (pointer !== source.writerId && !(pointer === session.custody.writerId && session.custody.expectedRaw !== null
    && window.localStorage.getItem(productionCopyKey(session.draft.scope, pointer)) === session.custody.expectedRaw))
    throw new Error("The original Production recovery pointer changed. No different copy was adopted.");
  if (window.localStorage.getItem(source.key) !== source.raw)
    throw new Error("The original Production recovery bytes changed during confirmation.");
}
function refreshProductionCopies(session: ProductionSession) {
  try {
    // An inventory read may be the first successful read after a transient
    // failure. Anchor it before a later copy/listing can fail or change.
    if (session.recoveryProblem && session.pointerObserved && session.custody.expectedPointer !== null && !session.firstRead)
      observeProductionCopy(session.draft.scope, session.custody.expectedPointer, session);
    const result = readProductionCopies(window.localStorage, session.draft.scope); session.copies = result.entries; session.limited = result.limited;
  }
  catch (reason) { session.backupError = message(reason); }
  finally {
    const source = session.firstRead;
    if (source && source.raw !== null) {
      let value: ProductionRecoveryEntry["value"] = null;
      try { value = decodeProductionCopy(source.raw, session.draft.scope, source.writerId); } catch { /* Exact unreadable input stays downloadable. */ }
      session.copies = [{ ...source, raw: source.raw, value }, ...session.copies.filter(copy => copy.key !== source.key)];
    }
  }
}
function getProductionSession(project: Project, target: ProductionTarget): ProductionSession {
  const scope = productionScope(project, target), existing = productionSessions.get(scope);
  if (existing) return existing;
  let pointer: string | null = null, pointerObserved = false, recovered: ProductionDraft | null = null, backupError: string | null = null;
  const observation: Pick<ProductionSession, "firstRead"> = { firstRead: null };
  try {
    pointer = window.sessionStorage.getItem(productionPointerKey(scope));
    pointerObserved = true;
    // A cloned/new tab starts an independent buffer. Recovery of that tab's own
    // pointer is automatic only on reload; all copies remain explicitly visible.
    const reload = performance.getEntriesByType("navigation").some(entry => (entry as PerformanceNavigationTiming).type === "reload");
    if (pointer && reload && !window.opener) {
      const { key, raw } = observeProductionCopy(scope, pointer, observation);
      if (raw === null) throw new Error("The Production pointer refers to a missing copy. Earlier author bytes were not replaced.");
      const candidate = retainProductionOrigin(decodeProductionCopy(raw, scope, pointer).draft, { key, raw });
      assertProductionOrigins(window.localStorage, candidate);
      if (window.sessionStorage.getItem(productionPointerKey(scope)) !== pointer || window.localStorage.getItem(key) !== raw)
        throw new Error("The Production recovery source changed before adoption. Earlier input was kept.");
      recovered = recoverProductionAfterReadFailure(candidate, createProductionDraft(project, target), false, project);
    }
  } catch (reason) { backupError = message(reason); }
  const session: ProductionSession = {
    draft: recovered ?? createProductionDraft(project, target),
    firstRead: observation.firstRead,
    custody: { writerId: crypto.randomUUID(), expectedRaw: null, expectedPointer: pointer },
    pointerObserved, editedWhileRecoveryBlocked: false,
    inFlight: false, preparing: false, error: null, backupError, recoveryProblem: backupError,
    notice: recovered ? "Recovered this tab's Production input. No saved operation was repeated." : null, copies: [], limited: false,
  };
  productionSessions.set(scope, session); refreshProductionCopies(session); return session;
}
function forkProductionWriter(session: ProductionSession) {
  session.custody = { writerId: crypto.randomUUID(), expectedRaw: null, expectedPointer: session.custody.expectedPointer };
}
function backupProduction(session: ProductionSession): boolean {
  try {
    // A failed own-copy recovery is not erased by the first new keystroke.
    // Keep the original pointer/bytes until an explicit recovery action.
    if (session.recoveryProblem) throw new Error(session.recoveryProblem + " Retry reading the earlier copy before starting new custody; current input remains available for download.");
    if (session.custody.expectedRaw !== null) {
      const old = decodeProductionCopy(session.custody.expectedRaw, session.draft.scope, session.custody.writerId).draft;
      if (!productionHasWork(old) && !sameValue(old, session.draft)) forkProductionWriter(session);
    }
    assertProductionFirstRead(session);
    writeProductionCopy(window.localStorage, window.sessionStorage, session.draft, session.custody);
    assertProductionFirstRead(session);
    session.firstRead = null;
    session.backupError = null; refreshProductionCopies(session); return session.backupError === null;
  } catch (reason) {
    session.backupError = message(reason) + " Your current input remains in this editor; saving requires a verified copy and pointer.";
    refreshProductionCopies(session); return false;
  }
}
function replaceProduction(session: ProductionSession, draft: ProductionDraft, persist = true) {
  session.draft = draft;
  const saved = persist ? backupProduction(session) : true;
  notifyProduction(session); return saved;
}
type ReviewedPlan = { scope: string; revision: number; plan: ProductionPlan };

function useProductionEditor(project: Project, target: ProductionTarget, commit: ProductionCommit, externalBusy: boolean) {
  const [session] = useState(() => getProductionSession(project, target));
  const [, redraw] = useState(0), [review, setReview] = useState<ProductionOutcomeReview | null>(null), [reviewing, setReviewing] = useState(false);
  const current = useRef(project), mounted = useRef(true), epoch = useRef(0);
  current.current = project;
  const busy = externalBusy || productionBusy(project), conflict = productionConflict(session.draft, project);
  useEffect(() => {
    mounted.current = true; const update = () => redraw(value => value + 1); session.notify = update;
    const changed = (event: StorageEvent) => { if (event.key === null || event.key.startsWith(PRODUCTION_RECOVERY_PREFIX)) {
      try { assertProductionOrigins(window.localStorage, session.draft); }
      catch (reason) { session.backupError = message(reason); }
      refreshProductionCopies(session); update();
    } };
    window.addEventListener("storage", changed);
    return () => { mounted.current = false; epoch.current++; if (session.notify === update) delete session.notify; window.removeEventListener("storage", changed); };
  }, [session]);
  useEffect(() => {
    const next = reconcileProductionDraft(session.draft, project);
    if (next !== session.draft) replaceProduction(session, next);
    setReview(value => productionOutcomeMatches(session.draft, project, value) ? value : null);
  }, [project, session]);
  function edit(input: ProductionInput) {
    try {
      const next = editProductionDraft(session.draft, input);
      if (session.recoveryProblem) session.editedWhileRecoveryBlocked = true;
      session.error = null; session.notice = null; setReview(null);
      replaceProduction(session, next);
    } catch (reason) { session.error = message(reason); notifyProduction(session); }
  }
  async function send(operation: ProductionOperation = "save", reviewedPlan?: ReviewedPlan) {
    if (externalBusy || productionBusy(current.current) || session.backupError || productionUnconfirmed(session.draft)) return;
    const source = structuredClone(session.draft), sourceProject = structuredClone(current.current), started = epoch.current, id = crypto.randomUUID();
    if (operation === "approve" && source.input.kind === "plan" && (
      !reviewedPlan || reviewedPlan.scope !== source.scope || reviewedPlan.revision !== sourceProject.revision
      || !sameValue(reviewedPlan.plan, cleanProductionPlan(source.input.plan))
    )) {
      session.notice = "Review the current plan before recording an approval.";
      notifyProduction(session);
      return;
    }
    session.preparing = true; session.error = null; session.notice = null; notifyProduction(session);
    let prepared: Awaited<ReturnType<typeof prepareProductionSubmission>>;
    try {
      prepared = await prepareProductionSubmission(source, sourceProject, id, operation);
      if (!mounted.current || started !== epoch.current || !productionPreparationMatches(source, sourceProject, session.draft, current.current)) {
        session.notice = "The Production input or selected project changed during preparation. No change was sent; review the current input and save explicitly.";
        return;
      }
      if (!replaceProduction(session, prepared.draft)) {
        session.draft = retainProductionFailure(session.draft, id, "Local recovery was not confirmed before dispatch.", true);
        session.error = "NOT_SENT: verify this Production input's recovery before saving."; return;
      }
    } catch (reason) { session.error = message(reason); return; }
    finally { session.preparing = false; notifyProduction(session); }
    session.inFlight = true; notifyProduction(session);
    try {
      const receipt = await commit(prepared.change);
      if (session.draft.pending?.id !== id) return;
      const next = acknowledgeProductionDraft(session.draft, id, receipt);
      // Keep the armed UNKNOWN copy intact even when the post-ACK checkpoint
      // cannot be retained. A later reload remains conservative.
      forkProductionWriter(session); session.error = null;
      session.notice = "Saved " + productionLabel(target) + " at r" + receipt.revision + "."
        + (productionHasInput(next) ? " Your later input remains editable." : "");
      replaceProduction(session, next);
    } catch (reason) { session.error = message(reason); replaceProduction(session, retainProductionFailure(session.draft, id, message(reason))); }
    finally { session.inFlight = false; notifyProduction(session); }
  }
  function choose(choice: "saved" | "draft") {
    if (busy || productionUnconfirmed(session.draft)) return;
    try {
      if (!backupProduction(session)) return;
      const next = resolveProductionDraft(session.draft, current.current, choice);
      forkProductionWriter(session); session.error = null;
      session.notice = "The earlier input remains in a separate copy. " + (choice === "saved"
        ? (target.kind === "source" ? "Using new attachment defaults." : "Using saved values.") : "Keep editing and save this draft explicitly.");
      replaceProduction(session, next); setReview(null);
    } catch (reason) { session.error = message(reason); notifyProduction(session); }
  }
  function restore(copy: ProductionRecoveryEntry) {
    if (busy || productionUnconfirmed(session.draft) || !copy.value) return;
    try {
      if (session.recoveryProblem) throw new Error("Retry the earlier Production copy before restoring another input. Its unconfirmed attempt must remain recoverable.");
      if (productionHasWork(session.draft) && !backupProduction(session)) return;
      const observation = readProductionRecoveryPointer(window.sessionStorage, session.draft.scope, {
        observed: session.pointerObserved, expectedPointer: session.custody.expectedPointer,
      });
      session.pointerObserved = observation.observed; session.custody.expectedPointer = observation.expectedPointer;
      const raw = window.localStorage.getItem(copy.key);
      if (raw !== copy.raw) throw new Error("This Production recovery copy changed. Refresh the list first.");
      const restored = retainProductionOrigin(decodeProductionCopy(raw, session.draft.scope, copy.writerId).draft, { key: copy.key, raw });
      assertProductionOrigins(window.localStorage, restored);
      const next = recoverProductionAfterReadFailure({ ...restored, intent: true }, createProductionDraft(current.current, target), false, current.current);
      if (window.localStorage.getItem(copy.key) !== raw
        || window.sessionStorage.getItem(productionPointerKey(session.draft.scope)) !== session.custody.expectedPointer)
        throw new Error("The Production recovery source changed before restoration.");
      forkProductionWriter(session); session.error = null;
      session.editedWhileRecoveryBlocked = false;
      replaceProduction(session, next);
      session.notice = "Restored a separate editable Production copy. No Project change was sent."; setReview(null); notifyProduction(session);
    } catch (reason) { session.error = message(reason); refreshProductionCopies(session); notifyProduction(session); }
  }
  async function readOutcome() {
    if (busy || reviewing || !productionUnconfirmed(session.draft)) return;
    const started = ++epoch.current; setReviewing(true); setReview(null);
    try {
      const result = await inspectProductionOutcome(session.draft, current.current, {
        readProject: async id => { const result = await bootstrap(id); if (!result.project || result.project_selection.status !== "selected") throw new Error("The saved Production project is unavailable."); return result.project; },
        readHistory: projectHistory,
      });
      if (!mounted.current || started !== epoch.current) return;
      if (!productionOutcomeMatches(session.draft, current.current, result)) throw new Error("The selected Production state changed during inspection. Read it again.");
      setReview(result);
    } catch (reason) { if (mounted.current && started === epoch.current) { session.error = message(reason); notifyProduction(session); } }
    finally { if (mounted.current && started === epoch.current) setReviewing(false); }
  }
  function continueEditing() {
    if (busy || !review) return;
    try {
      const next = releaseProductionOutcome(session.draft, current.current, review);
      if (!backupProduction(session)) return;
      session.custody = retainReviewedProductionIntent(window.localStorage, window.sessionStorage, session.draft, next, session.custody, crypto.randomUUID());
      session.backupError = null; session.error = null; session.notice = "The unconfirmed attempt remains in a separate copy. Nothing was acknowledged or retried; save any new intent explicitly.";
      replaceProduction(session, next, false); setReview(null); refreshProductionCopies(session); notifyProduction(session);
    } catch (reason) { session.backupError = message(reason); notifyProduction(session); }
  }
  function download(copyRaw?: string) {
    try {
      const raw = copyRaw ?? encodeProductionFile(session.draft), url = URL.createObjectURL(new Blob([raw], { type: "application/json" }));
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = "motionwright-production-" + target.kind + (copyRaw === undefined ? "-draft-" : "-copy-") + Date.now() + ".json";
      document.body.appendChild(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 0);
      session.notice = "Started downloading the complete Production input. This does not confirm a browser backup or a Project save."; notifyProduction(session);
    } catch (reason) { session.error = message(reason); notifyProduction(session); }
  }
  function discard(copy: ProductionRecoveryEntry) {
    if (busy || copy.writerId === session.custody.writerId) return;
    try {
      if (session.firstRead?.key === copy.key) throw new Error("The first Production recovery observation is still required. Download its original bytes before resolving that source.");
      if (session.draft.origins?.some(origin => origin.key === copy.key)) throw new Error("This copy retains an earlier unconfirmed Production attempt. Download it without removing its original bytes.");
      if (window.sessionStorage.getItem(productionPointerKey(session.draft.scope)) === copy.writerId && !backupProduction(session)) return;
      if (window.localStorage.getItem(copy.key) !== copy.raw) throw new Error("This Production recovery changed. Review it before discarding.");
      window.localStorage.removeItem(copy.key);
      if (window.localStorage.getItem(copy.key) !== null) throw new Error("Discard was not confirmed. The Production copy remains retained; no second removal was attempted.");
      session.error = null; session.notice = "Confirmed removal of the selected local Production copy.";
      refreshProductionCopies(session); notifyProduction(session);
    } catch (reason) { session.error = message(reason); notifyProduction(session); }
  }
  function freshCopy() {
    if (busy) return;
    try {
      if (session.recoveryProblem) throw new Error("Retry the earlier Production copy before creating new custody. It may contain an unconfirmed attempt; current input remains available for download.");
      const observation = readProductionRecoveryPointer(window.sessionStorage, session.draft.scope, {
        observed: session.pointerObserved, expectedPointer: session.custody.expectedPointer,
      });
      session.pointerObserved = observation.observed; session.custody.expectedPointer = observation.expectedPointer;
      assertProductionOrigins(window.localStorage, session.draft); forkProductionWriter(session);
      if (backupProduction(session)) session.notice = "Verified a new copy of your current input. Earlier unreadable or changed bytes were retained separately.";
      notifyProduction(session);
    } catch (reason) { session.backupError = message(reason); notifyProduction(session); }
  }
  function startNewBoundary() {
    if (busy || productionUnconfirmed(session.draft) || target.kind !== "boundary" || target.boundaryId !== null) return;
    try {
      if (!backupProduction(session)) { notifyProduction(session); return; }
      const next = createProductionDraft(current.current, target);
      forkProductionWriter(session); session.error = null; setReview(null);
      replaceProduction(session, next);
      session.notice = "Started another boundary with a new identity. The earlier input remains in its recovery copy.";
      notifyProduction(session);
    } catch (reason) { session.error = message(reason); notifyProduction(session); }
  }
  function retryBackup() {
    if (busy) return;
    try {
      if (session.recoveryProblem) {
        const observation = readProductionRecoveryPointer(window.sessionStorage, session.draft.scope, {
          observed: session.pointerObserved, expectedPointer: session.custody.expectedPointer,
        });
        // Latch a successful observation even if the following copy read fails.
        session.pointerObserved = observation.observed; session.custody.expectedPointer = observation.expectedPointer;
        const pointer = observation.expectedPointer;
        if (pointer === null) {
          // A known writer's removal was rejected above. An initially unreadable
          // empty pointer may now start custody without replacing current input.
          assertProductionOrigins(window.localStorage, session.draft);
          if (window.sessionStorage.getItem(productionPointerKey(session.draft.scope)) !== null)
            throw new Error("The Production recovery pointer changed before publication.");
        } else {
          const { key, raw } = observeProductionCopy(session.draft.scope, pointer, session);
          if (raw === null) throw new Error("The earlier recovery copy is still missing. Current input remains in this editor.");
          const recovered = retainProductionOrigin(decodeProductionCopy(raw, session.draft.scope, pointer).draft, { key, raw });
          assertProductionOrigins(window.localStorage, recovered); assertProductionOrigins(window.localStorage, session.draft);
          const next = recoverProductionAfterReadFailure(recovered, session.draft, session.editedWhileRecoveryBlocked, current.current);
          assertProductionOrigins(window.localStorage, next);
          if (window.sessionStorage.getItem(productionPointerKey(session.draft.scope)) !== pointer || window.localStorage.getItem(key) !== raw)
            throw new Error("The Production recovery source changed before adoption. Earlier input was kept.");
          session.draft = next;
        }
        // Adopt before clearing the blocker. A failed new copy retries the
        // adopted ordinary/UNKNOWN input, never the temporary placeholder.
        session.recoveryProblem = null; session.editedWhileRecoveryBlocked = false;
        forkProductionWriter(session); setReview(null);
      }
      if (backupProduction(session)) session.notice = "Current Production recovery copy confirmed. No Project change was sent.";
      notifyProduction(session);
    } catch (reason) { session.backupError = message(reason); notifyProduction(session); }
  }
  return { session, draft: session.draft, busy, conflict, review, reviewing, edit, send, choose, restore, readOutcome, continueEditing, download, discard, freshCopy, startNewBoundary,
    retry: retryBackup,
    blocked: busy || !!session.backupError || conflict || productionUnconfirmed(session.draft) };
}
type ProductionEditor = ReturnType<typeof useProductionEditor>;
function ProductionDraftFeedback({ editor, project }: { editor: ProductionEditor; project: Project }) {
  const { session, draft, busy, conflict, review } = editor, label = productionLabel(draft.target);
  const copies = session.copies.filter(copy => copy.writerId !== session.custody.writerId);
  const sourceSceneId = draft.target.kind === "source" ? draft.target.sceneId : null;
  return <section className="production-diff-details" style={{ minWidth: 0 }} aria-label={label + " draft recovery"}>
    {session.notice && <p className="production-notice" role="status">{session.notice}</p>}
    {session.error && <p className="production-error" role="alert">{session.error}</p>}
    {session.backupError && <div className="production-notice" role="alert" aria-label={label + " backup warning"}>
      <strong>Local recovery needs attention.</strong><p>{session.backupError}</p>
      <button className="secondary-button" type="button" disabled={busy} onClick={editor.retry}><RefreshCw size={14}/> Retry {label} backup</button>
      <button className="secondary-button" type="button" disabled={busy || session.recoveryProblem !== null} onClick={editor.freshCopy}>Keep {label} input in a new copy</button>
    </div>}
    {draft.pending?.outcome === "NOT_SENT" && <p role="status">This preparation was NOT_SENT. Confirm its copy before a separate explicit save.</p>}
    {productionUnconfirmed(draft) && draft.pending && <section className="production-notice" role="region" aria-label={"Unconfirmed " + label}>
      <strong>Unconfirmed {label} submission from r{draft.pending.revision}</strong>
      <p>The original response is unconfirmed. Submitted parameters and later input are retained. Observing matching values cannot acknowledge or replay that request.</p>
      <button className="secondary-button" disabled={busy || editor.reviewing} onClick={() => window.location.reload()}>Reload saved {label}</button>
      <button className="secondary-button" disabled={busy || editor.reviewing} onClick={() => void editor.readOutcome()}>Read saved {label} and history</button>
      {review && <div style={{ minWidth: 0 }} aria-label={label + " outcome review"}>
        <p>Read saved r{review.project.revision} and {review.events.length} consecutive history records. {review.matchingValueRevisions.length} contain matching values; this does not identify the original request.</p>
        <details><summary><DisclosureChevron />Submitted and saved parameters</summary><pre tabIndex={0} role="region" aria-label={label + " submitted and saved parameters"}>{JSON.stringify({ submitted: draft.pending.value,
          saved: draft.target.kind === "source" ? (review.project.production_design?.capsules.filter(capsule => capsule.id === draft.pending?.id) ?? [])
            : productionDraftValue(draft, review.project) }, null, 2)}</pre></details>
        {productionUnconfirmed(draft) && review.project.revision <= review.pending.revision && <p role="status">
          The original request could still commit on r{review.pending.revision}. Reading the same revision does not resolve UNKNOWN. Keep its original copy; continue only after a newer saved revision has been read.
        </p>}
        <button className="secondary-button" disabled={busy || editor.reviewing || !productionOutcomeMatches(draft, project, review)
          || (productionUnconfirmed(draft) && review.project.revision <= review.pending.revision)} onClick={editor.continueEditing}>Keep earlier {label} attempt and continue editing</button>
      </div>}
    </section>}
    {conflict && !productionUnconfirmed(draft) && <section className="production-notice" role="region" aria-label={label + " conflict"}>
      <strong>Review the current saved revision before applying this draft.</strong><p>Your input started at r{draft.baseRevision}; the current project is r{project.revision}.</p>
      <details style={{ minWidth: 0 }}><summary><DisclosureChevron />Compare saved and authored parameters</summary><pre tabIndex={0} role="region" aria-label={label + " saved and authored parameters"}>{JSON.stringify(draft.target.kind === "source"
        ? { baseRevision: draft.baseRevision, savedRevision: project.revision, input: draft.input,
          savedCapsules: project.production_design?.capsules.filter(capsule => capsule.scene_id === sourceSceneId) ?? [] }
        : { base: draft.base, saved: productionDraftValue(draft, project), input: draft.input }, null, 2)}</pre></details>
      <button className="secondary-button" disabled={busy} onClick={() => editor.choose("draft")}>Keep my {label} input</button>
      <button className="secondary-button" disabled={busy} onClick={() => editor.choose("saved")}>{draft.target.kind === "source" ? "Reset Source attachment input" : "Use saved " + label + " values"}</button>
    </section>}
    {productionHasInput(draft) && !conflict && !productionUnconfirmed(draft) && <button className="text-button" disabled={busy} onClick={() => editor.choose("saved")}>{draft.target.kind === "source" ? "Reset Source attachment input" : "Use saved " + label + " values"}</button>}
    <button className="text-button" type="button" onClick={() => editor.download()}>Download {label} draft</button>
    {(copies.length > 0 || session.limited) && <details role="region" aria-label={label + " recovery copies"}>
      <summary><DisclosureChevron />Local {label} recovery copies</summary><p>Copies are scoped to this project generation, branch, and editor target. Restoring never writes a Project.</p>
      {session.limited && <p>Only the first 64 copies were inspected. No copy was removed automatically.</p>}
      {copies.map((copy, index) => <div role="group" aria-label={label + " recovery copy " + (index + 1)} key={copy.key}>
        <p>{copy.value ? new Date(copy.value.updatedAt).toLocaleString() + (productionUnconfirmed(copy.value.draft) ? ", Unconfirmed attempt" : ", Local input") : "Unreadable copy; original bytes were preserved."}</p>
        {copy.value && <details><summary><DisclosureChevron />Inspect copied input</summary><pre tabIndex={0} role="region" aria-label={label + " copied input " + (index + 1)}>{JSON.stringify(copy.value.draft.input, null, 2)}</pre></details>}
        {copy.value && <button className="secondary-button" disabled={busy || session.recoveryProblem !== null || productionUnconfirmed(draft)} onClick={() => editor.restore(copy)}>Restore {label} copy {index + 1}</button>}
        <button className="text-button" type="button" onClick={() => editor.download(copy.raw)}>Download {label} copy {index + 1}</button>
        <button className="text-button" disabled={busy || session.firstRead?.key === copy.key || draft.origins?.some(origin => origin.key === copy.key)} onClick={() => editor.discard(copy)}>Discard {label} copy {index + 1}</button>
      </div>)}
    </details>}
  </section>;
}
function HeroWorkbench({ project, scene, commit, commitCamera, busy, playhead, onSeek, onOpenCanvas, displayProfile,
  catalogChoice, headingRef, resume, onResumed, showsCraftContext }: {
  project:Project; scene:Scene|null; displayProfile?:DeliverableProfile|null; catalogChoice?:CraftDefinition|null;
  commit:Commit; commitCamera:ProductionCommit; busy:boolean; playhead:number; onSeek:(time:number)=>void;
  onOpenCanvas:(view:ComponentCanvasView)=>void; headingRef:RefObject<HTMLHeadingElement|null>;
  resume?:ComponentCanvasResume;onResumed?:()=>void;showsCraftContext?:boolean;
}) {
  const instance = project.production_design?.heroes.find(hero => hero.scene_id === scene?.id);
  const editor = useProductionEditor(project, { kind: "hero", sceneId: scene?.id ?? null }, commitCamera, busy);
  const input = editor.draft.input as Extract<ProductionInput, { kind: "hero" }>;
  const draft = input.config;
  const version = input.requestedVersion ?? instance?.component_version ?? 1;
  const revisionReview = useComponentRevisionReview(project, scene?.id ?? null, instance?.id ?? null, draft, editor.draft.sequence, version);
  const setDraft = (config: HeroConfig) => editor.edit({ ...input, config });
  const example=catalogChoice?craftAuthoringExample(catalogChoice):null;
  const familyName = draft.layout === "split_explanation" ? "SplitExplanation" :
    draft.layout === "metric_evidence" ? "MetricEvidence" :
    draft.layout === "step_sequence" ? "StepSequence" :
    draft.layout === "contrast_comparison" ? "ContrastComparison" :
    draft.layout === "editorial_quote" ? "EditorialQuote" :
    draft.layout === "typography_focus" ? "TypographyFocus" :
    draft.layout === "typography_contrast" ? "TypographyContrast" : "ProductHeroReveal";
  const [entry] = useState(resume);
  const [aspect,setAspect] = useState(()=>aspects.find(value=>resume
    ? value.label===resume.aspect
    : displayProfile && value.width*displayProfile.height===value.height*displayProfile.width)??aspects[0]);
  const [mode,setMode] = useState<ComponentView>(resume?.mode??"proposed");
  const [targetId,setTargetId] = useState(resume?.nodeId??"");
  const [savedVisual,setSavedVisual] = useState<{key:string;value:ComponentSceneStudy}|null>(null);
  const reviewHeading=useRef<HTMLHeadingElement>(null);
  const canvasLauncher=useRef<HTMLButtonElement>(null);
  const entered=useRef(false);
  const componentIds=new Set(instance?.baseline.map(node=>node.id));
  const objects=scene?.nodes.filter(node=>componentIds.has(node.id))??[];
  const baselineHeading=instance?.baseline.find(node=>node.name.endsWith(" / headline"))?.id;
  const target=objects.find(node=>node.id===targetId)??objects.find(node=>node.id===baselineHeading)??objects[0];
  const sourceStamp=JSON.stringify([project.id,project.generation,project.revision,scene?.id,aspect.label,displayProfile?.id]);
  const savedStudy=savedVisual?.key===sourceStamp?savedVisual.value:null;
  const focus=(element:HTMLElement|null,block:ScrollLogicalPosition="start")=>{
    element?.focus({preventScroll:true});
    element?.scrollIntoView({block,inline:"nearest"});
  };
  useLayoutEffect(()=>{
    if(entered.current)return;
    entered.current=true;
    if(entry){
      focus(canvasLauncher.current && !canvasLauncher.current.disabled?canvasLauncher.current:headingRef.current,"nearest");
      onResumed?.();
    }else{
      const heading=headingRef.current;
      heading?.focus({preventScroll:true});
      const craft=showsCraftContext && heading?.closest(".production-tool-content")?.querySelector(".craft-source-bar");
      (craft||heading)?.scrollIntoView({block:"start",inline:"nearest"});
    }
  },[entry,headingRef,onResumed,showsCraftContext]);
  const [visual, setVisual] = useState<{ project: Project; draft: HeroConfig; sequence: number; aspect: typeof aspects[number];
    profile: DeliverableProfile | null | undefined; instanceId: string | null; nodes: CanvasNode[]; context: ComponentSceneStudy | null } | null>(null);
  const [error,setError] = useState<string|null>(null);
  const [previewLoading,setPreviewLoading] = useState(true);
  const [expanded,setExpanded] = useState(false);
  useEffect(() => {
    let current = true; setPreviewLoading(true); setError(null);
    const tag = { project, draft, sequence: editor.draft.sequence, aspect, profile: displayProfile, instanceId: instance?.id ?? null };
    const prepare = async () => {
      if (instance && scene) {
        const context = await buildComponentSceneStudy(project, scene.id, instance.id, draft, editor.draft.sequence,
          aspect.width, aspect.height, displayProfile ?? null, version);
        return { ...tag, nodes: [] as CanvasNode[], context };
      }
      return { ...tag, nodes: await realizeVersionedProductHero(previewIdentity, draft, aspect.width, aspect.height, version), context: null };
    };
    prepare().then(value => {
      if (current) { setVisual(value); setPreviewLoading(false); }
    }, reason => { if (current) { setVisual(null); setError(String(reason instanceof Error ? reason.message : reason)); setPreviewLoading(false); } });
    return () => { current=false; };
  }, [project, scene, draft, editor.draft.sequence, aspect, instance, displayProfile, version]);
  useEffect(()=>{
    let active=true;
    if(!scene || !instance)return;
    void buildSavedComponentSceneStudy(project,scene,aspect.width,aspect.height,displayProfile??null)
      .then(value=>{if(active)setSavedVisual({key:sourceStamp,value});},()=>{if(active)setSavedVisual(null);});
    return ()=>{active=false;};
  },[project,scene,instance,aspect,displayProfile,sourceStamp]);
  const maxTime=scene?lastFramingTime(seconds(scene.duration)):0;
  const localTime = scene ? Math.max(0,Math.min(maxTime,playhead-seconds(scene.start))) : 2;
  const visualCurrent = visual !== null && visual.project === project && visual.draft === draft && visual.sequence === editor.draft.sequence
    && visual.aspect === aspect && visual.profile === displayProfile && visual.instanceId === (instance?.id ?? null);
  const sampled = useMemo(() => {
    if (!visualCurrent || !visual) return { nodes: [] as CanvasNode[], boundaryIssues: [] as string[], issue: null };
    if (!visual.context) return { nodes: visual.nodes, boundaryIssues: [] as string[], issue: null };
    try { return { ...sampleProfileLayout(visual.context.project, visual.context.scene, visual.context.profile, localTime), issue: null }; }
    catch (reason) { return { nodes: [] as CanvasNode[], boundaryIssues: [] as string[], issue: reason instanceof Error ? reason.message : String(reason) }; }
  }, [visualCurrent, visual, localTime]);
  const nodes = sampled.nodes, viewIssue = error ?? sampled.issue, viewLoading = !error && (previewLoading || !visualCurrent);
  const savedSample=useMemo(()=>{
    if(!savedStudy)return null;
    try{return sampleProfileLayout(savedStudy.project,savedStudy.scene,savedStudy.profile,localTime);}
    catch{return null;}
  },[savedStudy,localTime]);
  const previewMode=instance && viewIssue?"saved":mode;
  const hasProposed=(!instance || previewMode!=="saved") && !viewIssue && !viewLoading;
  const hasSaved=Boolean(instance && (previewMode!=="proposed" || viewLoading));
  const expandedNodes=hasProposed?nodes:savedSample?.nodes;
  const expandedProfile=hasProposed?visual?.context?.profile:savedStudy?.profile;
  const changes=revisionReview.preview?.rows.reduce((sum,row)=>sum+row.changedFields.length,0);
  const retained=revisionReview.preview?.rows.reduce((sum,row)=>sum+row.retainedFields.length,0);
  const background = canvasBackground(project.visual_language.palette);
  const locked = project.locks.some(lock => ["project:"+project.id,"scene:"+scene?.id].includes(lock.resource) && ["content","position","style","timing","renderer"].includes(lock.kind));
  const canApply = !!scene && scene.renderer === "motion-canvas" && seconds(scene.duration)>=2 && !editor.blocked && !locked && (instance ? revisionReview.ready : !viewIssue && !viewLoading);
  const humanName = componentLayoutNames[draft.layout ?? "product_hero_reveal"];
  const invisible = (list: readonly CanvasNode[] | undefined) => !!list && list.length > 0 && list.every(node => previewTransform(node, localTime).opacity <= 0.01);
  const entranceNotice = !!scene && hasProposed && invisible(nodes);
  const savedEntranceNotice = !!scene && hasSaved && !hasProposed && invisible(savedSample?.nodes);
  const applyReason = !scene ? null
    : scene.renderer!=="motion-canvas" || seconds(scene.duration)<2 ? null
    : locked ? "This scene is locked against content, style or timing changes. Unlock it in the Inspector to apply."
    : editor.blocked ? "Waiting for the previous save to finish."
    : !instance && viewLoading ? "Preparing the preview."
    : !instance && viewIssue ? "The preview could not be built, so the component cannot be applied yet."
    : instance && !revisionReview.ready ? "Review the changes below before updating."
    : null;
  return <section className="production-plan component-workspace" aria-label="Component authoring">
    <header className="component-heading">
      <h2 ref={headingRef} tabIndex={-1}>Components</h2>
      <p>What you type here appears on screen in the film. It is saved as editable objects in the working scene.</p>
    </header>
    <div className="component-layout">
      <section className="component-viewer" aria-label="Component study viewer">
        <h3 className="sr-only">Composition study</h3>
        <div className="component-view-controls">
          <SegmentedControl label="Preview aspect" items={aspects.map(value => ({ value: value.label, label: value.label }))}
            value={aspect.label} onChange={label => setAspect(aspects.find(value => value.label === label) ?? aspects[0])} />
          {instance && <SegmentedControl label="Composition view" value={previewMode}
            items={(["saved","proposed","compare"] as const).map(value => ({ value, disabled: value!=="saved" && Boolean(viewIssue),
              label: value==="saved"?"Saved":value==="proposed"?"Proposed":"Compare" }))}
            onChange={value => setMode(value)} />}
        </div>
        <div className={"component-stage"+(hasSaved && hasProposed?" component-previews-compare":"")}
          onDoubleClick={() => { if (expandedNodes && scene) setExpanded(true); }}>
          <div className={"component-previews"+(hasSaved && hasProposed?" component-previews-compare":"")}>
            {hasSaved && scene && <figure className="component-preview">
              {hasProposed && <figcaption>{savedSample?"Saved":"Saved authoring view"}</figcaption>}
              <div className="component-preview-mat" style={{aspectRatio:savedSample?aspect.width+"/"+aspect.height:"16 / 9"}}>
                {savedSample && savedStudy
                  ? <CompositionStudy nodes={savedSample.nodes} width={aspect.width} height={aspect.height}
                    time={localTime} background={background} ink={inheritedTextInk(project.visual_language.palette)}
                    textOverrides={resolvedProfileTextOverrides(savedSample.nodes,savedStudy.profile)} label={"Saved component "+aspect.label}/>
                  : <SceneCompositionStudy scene={scene} frameRate={displayProfile?.frame_rate}
                    cameraReframes={project.production_design?.camera_reframes} time={localTime}
                    background={background} ink={inheritedTextInk(project.visual_language.palette)} label="Saved component authoring view"/>}
                {savedEntranceNotice && <div className="component-stage-notice">
                  <p>Nothing on screen yet at {localTime.toFixed(2)} s. The entrance starts here.</p>
                  <Button size="compact" variant="secondary" onClick={()=>onSeek(seconds(scene!.start)+Math.min(2,maxTime))}>Show settled frame</Button>
                </div>}
              </div>
            </figure>}
            {hasProposed && <figure className="component-preview">
              {hasSaved && <figcaption>Proposed</figcaption>}
              <div className="component-preview-mat" style={{aspectRatio:aspect.width+"/"+aspect.height}}>
                <CompositionStudy nodes={nodes} width={aspect.width} height={aspect.height} time={localTime}
                  background={background} ink={inheritedTextInk(project.visual_language.palette)}
                  textOverrides={visual?.context?resolvedProfileTextOverrides(nodes,visual.context.profile):displayProfile?.text_overrides}
                  label={familyName+" "+aspect.label+", editorial frame at "+localTime.toFixed(3)+" seconds"}/>
                {entranceNotice && <div className="component-stage-notice">
                  <p>Nothing on screen yet at {localTime.toFixed(2)} s. The entrance starts here.</p>
                  <Button size="compact" variant="secondary" onClick={()=>onSeek(seconds(scene!.start)+Math.min(2,maxTime))}>Show settled frame</Button>
                </div>}
              </div>
            </figure>}
          </div>
          <IconButton icon={Maximize} label="Enlarge study" className="component-enlarge" disabled={!expandedNodes || !scene}
            onClick={()=>setExpanded(true)} />
        </div>
        {viewLoading && <p role="status" className="production-help">Preparing the editable study…</p>}
        {viewIssue && <p role={error?"status":"alert"} className="production-error">{"Preview unavailable at " + aspect.label + ". " + viewIssue}</p>}
        {sampled.boundaryIssues.length>0 && <p role="status" className="production-help">{sampled.boundaryIssues.length} objects cross the output safe area.</p>}
        <div className="component-transport">
          <span className="component-transport-label" aria-hidden="true">Scene time</span>
          <div className="component-transport-row">
            <Button size="compact" variant="secondary" disabled={!scene} onClick={()=>onSeek(seconds(scene!.start)+Math.min(.65,maxTime))}>Entrance</Button>
            <Button size="compact" variant="secondary" disabled={!scene} onClick={()=>onSeek(seconds(scene!.start)+Math.min(2,maxTime))}>Settled</Button>
            <ScrubSlider aria-label="Component playhead" min={0} max={maxTime} value={localTime}
              step={displayProfile?1/seconds(displayProfile.frame_rate):1/30} disabled={!scene} reading={localTime.toFixed(2)+" s"}
              onChange={event=>onSeek(seconds(scene!.start)+Number(event.target.value))}/>
            {instance && <Button size="compact" variant="secondary" onClick={()=>focus(reviewHeading.current)}>Review changes</Button>}
          </div>
        </div>
      </section>
      <section className="production-inspector component-inspector" aria-label={familyName+" controls"}>
        <div className="component-inspector-title">
          <h3>{humanName}</h3>
          <p className="component-code-name" data-studio-tooltip="Name of its objects in Canvas"><span className="num">{familyName}</span>
            {instance && <span>Saved component v{instance.component_version}</span>}</p>
        </div>
        <FormSection title="Layout" purpose="How the text is arranged on screen.">
          <Field label="Layout">
            <Select aria-label="Component layout" value={draft.layout ?? "product_hero_reveal"} onChange={e => setDraft({...draft, layout:e.target.value as NonNullable<HeroConfig["layout"]>})}>
              {(Object.keys(componentLayoutNames) as NonNullable<HeroConfig["layout"]>[]).map(value =>
                <option key={value} value={value}>{componentLayoutNames[value]}</option>)}
            </Select>
          </Field>
          <Field label="Layout version" hint="Newer versions can move or restyle the objects. Your text is kept.">
            <Select aria-label="Component library version" value={version}
              onChange={event => editor.edit({ ...input, requestedVersion: Number(event.target.value) as ProductHeroVersion })}>
              {PRODUCT_HERO_DEFINITIONS.map(definition => <option key={definition.version} value={definition.version}>Version {definition.version}</option>)}
            </Select>
          </Field>
          {example?.kind==="hero"&&<div className="production-notice"><p>{catalogChoice?.title} library example. Loading changes only the authoring draft, never the saved component.</p>
            <button type="button" className="secondary-button" disabled={editor.blocked||productionHasWork(editor.draft)||!!instance}
              onClick={()=>setDraft(example.config)}>Load library example</button>
            {!!instance&&<p className="production-help">Choose an empty component slot to use an example without replacing an attached instance.</p>}</div>}
        </FormSection>
        <FormSection title="Text on screen" badge={<Chip>On screen</Chip>} purpose="Shown in the film exactly as typed, in this order.">
          {([ ["eyebrow","Eyebrow",48], ["headline",draft.layout==="split_explanation"?"Left panel idea":draft.layout==="metric_evidence"?"Authored fact / metric":draft.layout==="step_sequence"?"Step heading":draft.layout==="contrast_comparison"?"Before: original concept":draft.layout==="editorial_quote"?"Illustrative quotation":draft.layout==="typography_contrast"?"Primary idea":"Headline",64], ["body",draft.layout==="split_explanation"?"Right panel narrative":draft.layout==="metric_evidence"?"Evidence context":draft.layout==="step_sequence"?"What happens at this step":draft.layout==="contrast_comparison"?"After: original concept":draft.layout==="editorial_quote"?"Original quote context":draft.layout==="typography_contrast"?"Supporting idea":"Supporting copy",150], ["wordmark",draft.layout==="split_explanation"?"Right panel label":draft.layout==="metric_evidence"?"Evidence label":draft.layout==="step_sequence"?"Step index (e.g. 01 / 03)":"Wordmark",8] ] as const).map(([field,label,max]) =>
            <Field key={field} label={label} counter={{ value: Array.from(draft[field]).length, max }}>
              {field === "headline" || field === "body"
                ? <Textarea aria-label={label} rows={field==="headline"?2:3} value={draft[field]} onChange={e => setDraft({...draft,[field]:e.target.value})}/>
                : <TextInput aria-label={label} value={draft[field]} onChange={e => setDraft({...draft,[field]:e.target.value})}/>}
            </Field>)}
        </FormSection>
        <FormSection title="Colour" purpose="Text and highlight colour for this component only. The project palette does not change.">
          <div className="mw-field-row">
            <ColorField label="Foreground" name="Hero foreground" value={draft.foreground} palette={project.visual_language.palette}
              onChange={value => setDraft({...draft,foreground:value})}/>
            <ColorField label="Accent" name="Hero accent" value={draft.accent} palette={project.visual_language.palette}
              onChange={value => setDraft({...draft,accent:value})}/>
          </div>
        </FormSection>
        <FormSection title="Motion" purpose="How the text arrives.">
          <label className="production-check"><input type="checkbox" checked={draft.motion} onChange={e => setDraft({...draft,motion:e.target.checked})}/> Animate entrance</label>
          <p className="mw-field-hint">On: the text fades in at the start of the scene. Off: it is there from the first frame.</p>
          {draft.layout==="metric_evidence" && <p className="production-help">SOURCE NOT VERIFIED is protected while this component remains attached. Detaching preserves its objects but releases that semantic guard without verifying the claim.</p>}
        </FormSection>
        {instance && <FormSection title="In the scene" purpose="The objects this component placed in the working scene. Edit them one by one in Canvas.">
          {target && <Field label="Component object">
            <Select aria-label="Component Canvas object" value={target.id} onChange={event=>setTargetId(event.target.value)}>
              {objects.map(node=><option key={node.id} value={node.id}>{node.name.split(" / ").at(-1)?.replaceAll("_"," ")}</option>)}
            </Select>
          </Field>}
          <div className="production-button-row">
            <button ref={canvasLauncher} type="button" className="secondary-button" disabled={!target}
              onClick={()=>target&&onOpenCanvas({nodeId:target.id,aspect:aspect.label,mode})}>
              <ArrowUpRight size={14} aria-hidden="true"/> Edit objects
            </button>
            <button className="text-button" disabled={editor.blocked || locked} onClick={() => void editor.send("detach")}>Detach, keep objects</button>
          </div>
        </FormSection>}
        <div className="component-apply">
          {!instance && error && <p className="production-error" role="alert">{error}</p>}
          {!scene && <button className="primary-button" disabled={busy} onClick={() => commit({type:"add_scene",name:"Product hero",objective:"An original, editable product reveal",duration_seconds:6})}><Plus size={14}/> Create a six-second scene</button>}
          {scene && (scene.renderer!=="motion-canvas" || seconds(scene.duration)<2) && <p className="production-error">Select a Motion Canvas scene at least two seconds long. Existing scene settings will not be replaced automatically.</p>}
          {instance && changes!==undefined && retained!==undefined && <p className="production-help">
            {changes} changed {changes === 1 ? "field" : "fields"}. {retained} manual {retained === 1 ? "value" : "values"} kept.
          </p>}
          {applyReason && !canApply && <p className="production-help component-apply-reason">{applyReason}</p>}
          <button className={scene ? "primary-button" : "secondary-button"} disabled={!canApply} onClick={() => void editor.send("save")}>
            <Save size={14} aria-hidden="true"/>{instance?"Update component":"Add to scene"}</button>
        </div>
        <ProductionDraftFeedback editor={editor} project={project}/>
      </section>
    </div>
    {instance && scene && <ComponentRevisionReview review={revisionReview} headingRef={reviewHeading} savedNodes={scene.nodes}
      renderScene={(reviewNodes,label)=><div className="component-preview-mat" style={{aspectRatio:"16 / 9"}}>
        <SceneCompositionStudy scene={scene} nodes={reviewNodes} frameRate={displayProfile?.frame_rate}
          cameraReframes={project.production_design?.camera_reframes} time={localTime} background={background}
          ink={inheritedTextInk(project.visual_language.palette)} label={label}/>
      </div>}/>}
    {expanded && scene && expandedNodes && <ExpandedStudy nodes={expandedNodes} width={aspect.width} height={aspect.height}
      time={localTime} duration={maxTime} background={background} ink={inheritedTextInk(project.visual_language.palette)}
      textOverrides={expandedProfile?resolvedProfileTextOverrides(expandedNodes,expandedProfile):displayProfile?.text_overrides}
      onSeek={time=>onSeek(seconds(scene.start)+time)} onClose={()=>setExpanded(false)}/>}
  </section>;
}

const evidenceLabels = {
  graphic_study: "Graphic study",
  real_capture: "Real capture",
  licensed_footage: "Licensed footage",
  synthetic_labeled: "Labeled synthetic",
} satisfies Record<NarrativeEvidenceKind, string>;

function planClockLabel(project: Project, clock: ProductionClock): string {
  if (clock.kind === "timeline") return "Editorial timeline";
  if (clock.kind === "voice") {
    const voice = project.audio.voice_tracks.find(track => track.id === clock.voice_track_id);
    return voice ? "Measured voice: " + voice.label : "Unavailable voice track";
  }
  const asset = project.assets.find(item => item.id === clock.asset_id);
  return asset ? "Music beats: " + asset.name : "Unavailable music source";
}

function PlanWorkbench({ project, scene, playhead, commit, commitCamera, busy, onSeek, headingRef }: {
  project: Project; scene: Scene | null; playhead: number; commit: Commit; commitCamera: ProductionCommit;
  busy: boolean; onSeek: (time: number) => void; headingRef: Ref<HTMLHeadingElement>;
}) {
  const stored = project.production_design?.plan;
  const editor = useProductionEditor(project, { kind: "plan" }, commitCamera, busy);
  const input = editor.draft.input as Extract<ProductionInput, { kind: "plan" }>;
  const draft = input.plan, base = editor.draft.baseRevision, reviewer = input.reviewer, note = input.note;
  const [selectedShotId, setSelectedShotId] = useState(scene?.id ?? null);
  const [reviewed, setReviewed] = useState<ReviewedPlan | null>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const patch = (value: Partial<ProductionPlan>) => editor.edit({ ...input, plan: { ...draft, ...value, approval: null } });
  const cleanPlan = cleanProductionPlan(draft);
  const hasContentLock = project.locks.some(lock => lock.resource === "project:" + project.id && lock.kind === "content");
  let issue: string | null = null;
  try { validateProductionPlanContent(project, cleanPlan); }
  catch (reason) { issue = message(reason); }
  const blocked = editor.blocked || hasContentLock || issue !== null;
  const currentReview = reviewed?.scope === editor.draft.scope && reviewed.revision === project.revision
    && sameValue(cleanPlan, reviewed.plan) ? reviewed : null;
  useLayoutEffect(() => {
    if (currentReview) {
      reviewHeading.current?.focus({ preventScroll: true });
      reviewHeading.current?.scrollIntoView({ block: "start" });
    }
  }, [currentReview]);

  const scenes = new Map(project.scenes.map((item, index) => [item.id, { item, index }]));
  const orderedShots = [...draft.shots].sort((a, b) =>
    (scenes.get(a.scene_id)?.index ?? Infinity) - (scenes.get(b.scene_id)?.index ?? Infinity));
  const shot = orderedShots.find(item => item.scene_id === selectedShotId) ?? orderedShots[0];
  const shotScene = shot ? scenes.get(shot.scene_id)?.item : undefined;
  const sourceIssue = shot ? plannedShotSourceIssue(project, shot) : null;
  const sourceAssets = project.assets.filter(asset => /^[0-9a-f]{64}$/.test(asset.content_sha256 ?? ""));
  const musicAssets = sourceAssets.filter(asset => asset.media_type.startsWith("audio/"));
  const draftDiffers = !!stored && !sameValue(cleanPlan, cleanProductionPlan(stored));
  const patchShot = (value: Partial<PlannedShot>) => {
    if (shot) patch({ shots: draft.shots.map(item => item === shot ? { ...item, ...value } : item) });
  };
  const selectClock = (selection: string) => {
    if (selection === "timeline") patch({ clock: { kind: "timeline" } });
    else if (selection === "music") {
      if (musicAssets[0]) patch({ clock: { kind: "music", asset_id: musicAssets[0].id, beats: [{ num: "0", den: "1" }] } });
    } else patch({ clock: { kind: "voice", voice_track_id: selection } });
  };

  return <div className="production-plan production-plan-workspace">
    <header className="production-plan-heading">
      <h2 ref={headingRef} tabIndex={-1}>Production plan</h2>
      <div><span>Saved revision r{project.revision}</span><span>{planClockLabel(project, draft.clock)}</span>
        <time>{playhead.toFixed(2)} s</time></div>
      {stored?.approval && <p className="production-help">Approved by {stored.approval.reviewer} for digest {stored.approval.content_sha256.slice(0, 12)}.
        {draftDiffers && " The working draft needs its own review."}</p>}
    </header>
    <section className="production-planned-shots" aria-label="Shot and evidence plan">
      <div className="production-planned-shots-list">
        <h3>Shots</h3>
        <div className="production-planned-shot-options">
          {orderedShots.map(item => {
            const source = scenes.get(item.scene_id)?.item;
            return <button type="button" className="production-planned-shot" key={item.scene_id} aria-pressed={item === shot}
              onClick={() => setSelectedShotId(item.scene_id)}>
              <strong>{source?.name ?? "Unavailable scene"}</strong>
              <span>{source ? seconds(source.start).toFixed(2) + " s" : ""}</span>
            </button>;
          })}
        </div>
        <button type="button" className="secondary-button" disabled={busy}
          onClick={() => patch({ shots: project.scenes.map(item => draft.shots.find(candidate => candidate.scene_id === item.id)
            ?? { scene_id: item.id, purpose: item.objective || item.name, claim_ids: [], asset_ids: [], evidence_kind: "graphic_study" }) })}>
          Refresh shot list
        </button>
      </div>
      {shot && <div className="production-shot">
        <div className="production-plan-shot-title">
          <h3>{shotScene?.name ?? "Unavailable scene"}</h3>
          {shotScene && <button type="button" className="secondary-button" onClick={() => onSeek(seconds(shotScene.start))}>Go to shot</button>}
        </div>
        <label className="production-field"><span>Purpose</span>
          <textarea rows={2} value={shot.purpose} onChange={event => patchShot({ purpose: event.target.value })}/>
        </label>
        <label className="production-field"><span>Evidence classification</span>
          <select aria-label="Evidence classification" value={shot.evidence_kind} onChange={event => patchShot({ evidence_kind: event.target.value as NarrativeEvidenceKind })}>
            {Object.entries(evidenceLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="production-field"><span>Source asset</span>
          <select aria-label="Source asset" aria-describedby={sourceIssue ? "production-shot-source-issue" : undefined} value={shot.asset_ids[0] ?? ""} onChange={event => patchShot({ asset_ids: event.target.value ? [event.target.value] : [] })}>
            <option value="">No source attached</option>
            {shot.asset_ids[0] && !sourceAssets.some(item => item.id === shot.asset_ids[0]) &&
              <option value={shot.asset_ids[0]}>Unavailable verified source</option>}
            {sourceAssets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        {sourceIssue && <p className="production-error" id="production-shot-source-issue" role="status">{sourceIssue}</p>}
        {!!project.brief.claims.length && <fieldset className="production-claims"><legend>Claims this shot supports</legend>
          {project.brief.claims.map(claim => <label key={claim.id}>
            <input type="checkbox" checked={shot.claim_ids.includes(claim.id)} onChange={event => patchShot({
              claim_ids: event.target.checked ? [...shot.claim_ids, claim.id] : shot.claim_ids.filter(id => id !== claim.id),
            })}/>{claim.text}
          </label>)}
        </fieldset>}
      </div>}
      {((issue && issue !== sourceIssue) || hasContentLock) && <p className="production-error production-plan-gate" role="status">
        {hasContentLock ? "Project content is locked." : issue}
      </p>}
    </section>

    <ProductionDraftFeedback editor={editor} project={project}/>

    <label className="production-field"><span>Governing clock</span>
      <select aria-label="Production governing clock" value={draft.clock.kind === "voice" ? draft.clock.voice_track_id : draft.clock.kind}
        onChange={event => selectClock(event.target.value)}>
        <option value="timeline">Editorial timeline</option>
        {project.audio.voice_tracks.map(track => <option key={track.id} value={track.id}>Measured voice: {track.label}</option>)}
        <option value="music" disabled={!musicAssets.length}>Music: author-marked beat grid</option>
      </select>
    </label>
    {draft.clock.kind === "music" && <MusicClockWorkbench project={project} draftClock={draft.clock} storedPlan={stored}
      draftMatchesSaved={!!stored && !draftDiffers} baseRevision={base} busy={busy || editor.busy || productionUnconfirmed(editor.draft)}
      onSeek={onSeek} commit={commit} onClockChange={clock => patch({ clock })}/>}

    <div className="production-plan-grid">
      <label className="production-field"><span>Objective</span><textarea rows={3} value={draft.objective} onChange={event => patch({ objective: event.target.value })}/></label>
      <label className="production-field"><span>Audience</span><textarea rows={3} value={draft.audience} onChange={event => patch({ audience: event.target.value })}/></label>
    </div>
    <label className="production-field"><span>Creative concept</span>
      <textarea aria-label="Creative concept" rows={4} value={draft.concept} onChange={event => patch({ concept: event.target.value })}/>
    </label>
    <div className="production-plan-grid">
      <label className="production-field"><span>Reference-derived constraints (one per line)</span>
        <textarea rows={4} value={draft.reference_constraints.join("\n")} onChange={event => patch({ reference_constraints: event.target.value.split("\n") })}/>
      </label>
      <label className="production-field"><span>Exclusions (one per line)</span>
        <textarea rows={4} value={draft.exclusions.join("\n")} onChange={event => patch({ exclusions: event.target.value.split("\n") })}/>
      </label>
    </div>

    <div className="production-button-row">
      <button type="button" className="primary-button" disabled={blocked} onClick={() => void editor.send("save")}>
        <Save size={14} aria-hidden="true"/> Save production plan
      </button>
      <button type="button" className="secondary-button" disabled={blocked}
        onClick={() => setReviewed({ scope: editor.draft.scope, revision: project.revision, plan: cleanPlan })}>Review exact plan</button>
    </div>

    <section className="production-approval" aria-label="Editorial approval">
      <h3 ref={reviewHeading} tabIndex={-1}>Editorial approval</h3>
      {currentReview ? <div className="production-plan-review">
        <div><strong>Content from revision r{currentReview.revision}</strong><p>{planClockLabel(project, currentReview.plan.clock)}</p></div>
        <dl>
          <div><dt>Objective</dt><dd>{currentReview.plan.objective}</dd></div>
          <div><dt>Audience</dt><dd>{currentReview.plan.audience}</dd></div>
          <div><dt>Creative concept</dt><dd>{currentReview.plan.concept}</dd></div>
          {currentReview.plan.reference_constraints.length > 0 && <div><dt>Constraints</dt><dd>{currentReview.plan.reference_constraints.join("\n")}</dd></div>}
          {currentReview.plan.exclusions.length > 0 && <div><dt>Exclusions</dt><dd>{currentReview.plan.exclusions.join("\n")}</dd></div>}
        </dl>
        <ul aria-label="Reviewed shots">{currentReview.plan.shots.map(item => <li key={item.scene_id}>
          <strong>{scenes.get(item.scene_id)?.item.name ?? "Unavailable scene"}</strong>
          <p>{item.purpose}</p><p>{evidenceLabels[item.evidence_kind]}</p>
          {item.asset_ids.map(id => <p key={id}>{project.assets.find(asset => asset.id === id)?.name ?? "Unavailable source"}</p>)}
          {item.claim_ids.map(id => <p key={id}>{project.brief.claims.find(claim => claim.id === id)?.text ?? "Unavailable claim"}</p>)}
        </li>)}</ul>
      </div> : <p>Review the current plan before recording an approval.</p>}
      <div className="production-plan-grid">
        <label className="production-field"><span>Reviewer</span><input value={reviewer} onChange={event => editor.edit({ ...input, reviewer: event.target.value })}/></label>
        <label className="production-field"><span>Approval note</span><input value={note} onChange={event => editor.edit({ ...input, note: event.target.value })}/></label>
      </div>
      <button type="button" className="secondary-button" disabled={blocked || !currentReview || !reviewer.trim() || !note.trim()}
        onClick={() => { if (currentReview) void editor.send("approve", currentReview); }}>Approve this concept digest</button>
    </section>
  </div>;
}

function SourceAttachmentEditor({project,scene,commitCamera,busy}:{project:Project;scene:Scene|null;commitCamera:ProductionCommit;busy:boolean}) {
  const editor = useProductionEditor(project, { kind: "source", sceneId: scene?.id ?? null }, commitCamera, busy);
  const draft = editor.draft.input as Extract<ProductionInput, { kind: "source" }>;
  const patch = (value: Partial<Omit<typeof draft, "kind">>) => editor.edit({ ...draft, ...value });
  const sourceAssets = project.assets.filter(asset => asset.content_sha256);
  const matchingAssets = sourceAssets.filter(asset => asset.id === draft.assetId);
  const asset = matchingAssets.length === 1 ? matchingAssets[0] : null;
  return <>
    <h3>Attach an existing source asset</h3>
    <p className="production-help">Select an already imported source asset. This operation preserves its digest and attachment identity; it does not install a runtime, execute source code or claim editable interoperability.</p>
    <p className="production-help">This form prepares a new source attachment. Saved capsules remain listed below; keeping or resetting this input does not update them.</p>
    <div className="production-plan-grid"><label className="production-field"><span>Imported source asset</span><select value={draft.assetId} onChange={e=>patch({assetId:e.target.value})}><option value="">Choose a digest-bound asset</option>
      {draft.assetId && !asset && <option value={draft.assetId}>Earlier source asset unavailable</option>}
      {sourceAssets.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      <label className="production-field"><span>Native renderer</span><input value={draft.renderer} onChange={e=>patch({renderer:e.target.value})}/></label><label className="production-field"><span>Source renderer version</span><input value={draft.version} onChange={e=>patch({version:e.target.value})}/></label></div>
    <ProductionDraftFeedback editor={editor} project={project}/>
    <button className="primary-button" disabled={editor.blocked || !productionHasInput(editor.draft) || !scene || !asset?.content_sha256 || !draft.renderer.trim() || !draft.version.trim()} onClick={() => void editor.send()}><Plus size={14}/> Attach source to scene</button>
  </>;
}

export type SourceReplacementTarget = { sceneId: string; capsuleId: string; assetId: string; sha256: string };
type SourceReplacementResume = {
  capsuleId: string; problem?: string; incompatibleImport?: string; onRevealed: () => void;
};
type OpenSourceReplacementMedia = (target: SourceReplacementTarget) => void;

const sourceRelinkCopy = {
  current: "Current source:",
  unavailable: "Unavailable",
  identity: "File identity",
  currentDigest: "Saved source SHA-256",
  replacementDigest: "Replacement SHA-256",
  noReplacement: "No matching replacement",
  wrongType: "Different file type",
  wrongTypeHelp: "was saved in Media. Choose a file of the original type.",
  importAgain: "Import another file",
  importFromMedia: "Import a file of the same type.",
  openMedia: "Open Media",
  reviewCurrent: "Review current source",
  effects: "Both files stay in the project. Replacement clears editable parameters and property reviews. Review fidelity again for the new source.",
} as const;

function NativeSourceRelinkEditor({ project, target, commit, busy, onOpenMedia, currentSourceRef, incompatibleImport, importNoticeRef }: {
  project: Project; target: Extract<ProductionTarget, { kind: "relink" }>; commit: ProductionCommit; busy: boolean;
  onOpenMedia?: OpenSourceReplacementMedia;
  currentSourceRef: Ref<HTMLParagraphElement>;
  incompatibleImport?: string;
  importNoticeRef: Ref<HTMLDivElement>;
}) {
  const editor = useProductionEditor(project, target, commit, busy);
  const input = editor.draft.input as ProductionRelinkInput;
  const capsule = project.production_design?.capsules.find(c => c.id === target.capsuleId && c.scene_id === target.sceneId) ?? null;
  const candidates = nativeRelinkCandidates(project, capsule);
  const current = project.assets.find(a => a.id === capsule?.source_asset_id && a.content_sha256 === capsule?.source_sha256);
  const selected = candidates.find(a => a.id === input.assetId && a.content_sha256 === input.assetSha256);
  const canChooseReplacement = candidates.length > 0 || Boolean(input.assetId);
  let issue = "";
  if (input.assetId) {
    try { proposeNativeSourceRelink(project, relinkRequest(target.capsuleId, target.sceneId, input)); }
    catch (error) { issue = error instanceof Error ? error.message : String(error); }
  }
  const locked = project.locks.some(lock => lock.kind === "content" &&
    (lock.resource === "project:" + project.id || lock.resource === "scene:" + target.sceneId));
  return <section aria-label="Relink saved source" className="production-diff-details source-relink">
    {!capsule && target.capsuleId && <p role="alert" className="production-error">The earlier capsule is unavailable. Its recovery copy remains scoped to the original identity.</p>}
    {capsule && <p ref={current ? currentSourceRef : undefined} tabIndex={current ? -1 : undefined}
      className="source-relink-current">{sourceRelinkCopy.current} <strong>{current?.name ?? sourceRelinkCopy.unavailable}</strong></p>}
    {capsule && (!candidates.length || incompatibleImport) && <div className="source-relink-empty">
      <div role="status" ref={incompatibleImport ? importNoticeRef : undefined} tabIndex={incompatibleImport ? -1 : undefined}>
        <strong>{incompatibleImport ? sourceRelinkCopy.wrongType : sourceRelinkCopy.noReplacement}</strong>
        {incompatibleImport ? <p><bdi>{incompatibleImport}</bdi> {sourceRelinkCopy.wrongTypeHelp}</p>
          : onOpenMedia && <p>{sourceRelinkCopy.importFromMedia}</p>}
      </div>
      {onOpenMedia && current && !candidates.length && <button type="button" className="secondary-button source-relink-open"
        disabled={editor.busy || productionUnconfirmed(editor.draft)}
        onClick={() => onOpenMedia({ sceneId: capsule.scene_id, capsuleId: capsule.id, assetId: current.id, sha256: capsule.source_sha256 })}>
        <FolderOpen size={15} aria-hidden="true"/> {incompatibleImport ? sourceRelinkCopy.importAgain : sourceRelinkCopy.openMedia}
      </button>}
    </div>}
    {canChooseReplacement && <label className="production-field"><span>Replacement retained source</span>
      <select aria-label="Replacement retained source" value={input.assetId} disabled={editor.busy || productionUnconfirmed(editor.draft) || !capsule}
        onChange={event => { const asset = candidates.find(a => a.id === event.target.value); editor.edit({...input, assetId:asset?.id ?? "", assetSha256:asset?.content_sha256 ?? ""}); }}>
        <option value="">Choose retained source asset</option>
        {input.assetId && !selected && <option value={input.assetId}>Earlier selection unavailable or changed</option>}
        {candidates.filter(a => a.id !== input.assetId || selected).map(a => <option key={a.id} value={a.id}>{a.name} ({a.content_sha256?.slice(0,12)})</option>)}
      </select>
    </label>}
    {selected && <p className="production-help">{sourceRelinkCopy.effects}</p>}
    {capsule && <details className="source-relink-identity">
      <summary><DisclosureChevron />{sourceRelinkCopy.identity}</summary>
      <dl>
        <div><dt>{sourceRelinkCopy.currentDigest}</dt><dd className="mono">{capsule.source_sha256}</dd></div>
        {selected && <div><dt>{sourceRelinkCopy.replacementDigest}</dt><dd className="mono">{input.assetSha256}</dd></div>}
      </dl>
    </details>}
    {locked && <p className="production-notice" role="status">This capsule's content scope is locked.</p>}
    {issue && <p className="production-error" role="alert">{issue}</p>}
    <ProductionDraftFeedback editor={editor} project={project}/>
    {canChooseReplacement && <button type="button" className="primary-button" disabled={editor.blocked || locked || !selected || !!issue || !productionHasInput(editor.draft)}
      onClick={() => void editor.send()}><RefreshCw size={14}/> Relink saved source</button>}
  </section>;
}
function NativeSourceRelinkWorkbench({ project, scene, commit, busy, preferredCapsuleId, resume, onOpenMedia }: {
  project: Project; scene: Scene | null; commit: ProductionCommit; busy: boolean;
  preferredCapsuleId?: string; resume?: SourceReplacementResume; onOpenMedia?: OpenSourceReplacementMedia;
}) {
  const capsules = project.production_design?.capsules.filter(c => c.scene_id === scene?.id) ?? [];
  const [id, setId] = useState(resume?.capsuleId ?? preferredCapsuleId ?? capsules[0]?.id ?? "");
  const [returnNotice, setReturnNotice] = useState(resume?.problem);
  const [incompatibleImport, setIncompatibleImport] = useState(resume?.incompatibleImport);
  const [returnedCapsuleId] = useState(resume?.capsuleId);
  const selected = capsules.find(c => c.id === id);
  const heading = useRef<HTMLHeadingElement>(null);
  const notice = useRef<HTMLParagraphElement>(null);
  const importNotice = useRef<HTMLDivElement>(null);
  const currentSource = useRef<HTMLParagraphElement>(null);
  const revealCurrentSource = useRef(false);
  const returnFocused = useRef(false);
  useLayoutEffect(() => {
    if (!resume || returnFocused.current) return;
    returnFocused.current = true;
    const destination = notice.current ?? importNotice.current ?? heading.current;
    destination?.focus({ preventScroll: true });
    (destination?.closest(".source-relink-empty") ?? destination)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    resume.onRevealed();
  }, [resume]);
  useLayoutEffect(() => {
    if (returnNotice || !revealCurrentSource.current) return;
    revealCurrentSource.current = false;
    const destination = currentSource.current ?? heading.current;
    destination?.focus({ preventScroll: true });
    destination?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [returnNotice]);
  useEffect(() => { if (!id && capsules[0]) setId(capsules[0].id); }, [id, capsules]);
  // Preserve a disappeared selection so its retained draft is still visible.
  const target = {kind:"relink" as const, sceneId:scene?.id ?? null, capsuleId:id || null};
  return <section className="production-diff-details">
    <h3 ref={heading} tabIndex={-1}>{selected && selected.id === returnedCapsuleId ? selected.label : "Relink an existing capsule"}</h3>
    {returnNotice && <p ref={notice} tabIndex={-1} role="status" className="production-notice">{returnNotice}</p>}
    <label className="production-field"><span>Capsule to relink</span><select aria-label="Capsule to relink" value={id} disabled={busy || !capsules.length}
      onChange={event => { setId(event.target.value); setReturnNotice(undefined); setIncompatibleImport(undefined); }}>
      {!id && <option value="">No capsule selected</option>}
      {id && !selected && <option value={id}>Earlier capsule unavailable</option>}
      {capsules.map(c => <option value={c.id} key={c.id}>{c.label}</option>)}
    </select></label>
    {returnNotice && selected ? <button type="button" className="secondary-button" disabled={busy}
      onClick={() => { revealCurrentSource.current = true; setReturnNotice(undefined); }}>{sourceRelinkCopy.reviewCurrent}</button>
      : <NativeSourceRelinkEditor key={productionScope(project,target)} project={project} target={target}
        commit={commit} busy={busy} onOpenMedia={returnNotice ? undefined : onOpenMedia} currentSourceRef={currentSource}
        incompatibleImport={incompatibleImport} importNoticeRef={importNotice}/>}
  </section>;
}

function NativePropertyReviewEditor({ project, target, select, commit, busy }: {
  project: Project; target: Extract<ProductionTarget, { kind: "fidelity" }>; select: (id: string) => void; commit: ProductionCommit; busy: boolean;
}) {
  const editor = useProductionEditor(project, target, commit, busy);
  return <NativePropertyFidelityWorkbench project={project} capsuleId={target.capsuleId} select={select}
    input={editor.draft.input as ProductionFidelityInput} edit={editor.edit} save={() => void editor.send()}
    busy={editor.busy} blocked={editor.blocked} feedback={<ProductionDraftFeedback editor={editor} project={project}/>}/>;
}
function NativePropertyReview({ project, commit, busy }: { project: Project; commit: ProductionCommit; busy: boolean }) {
  const [target, setTarget] = useState<Extract<ProductionTarget, { kind: "fidelity" }>>(() => {
    const capsule = project.production_design?.capsules[0];
    return { kind: "fidelity", sceneId: capsule?.scene_id ?? null, capsuleId: capsule?.id ?? null };
  });
  useEffect(() => {
    const capsule = project.production_design?.capsules[0];
    if (target.capsuleId === null && capsule)
      setTarget({ kind: "fidelity", sceneId: capsule.scene_id, capsuleId: capsule.id });
  }, [project, target.capsuleId]);
  const select = (id: string) => {
    const capsule = project.production_design?.capsules.find(value => value.id === id);
    if (capsule) setTarget({ kind: "fidelity", sceneId: capsule.scene_id, capsuleId: capsule.id });
  };
  return <NativePropertyReviewEditor key={productionScope(project, target)} project={project} target={target} select={select} commit={commit} busy={busy}/>;
}
type NativeSourceEntry = { capsuleId?: string; origin: "Media" | "Timeline"; onReturn: () => void };

const sourceCatalogCopy = {
  saved: "Saved project sources",
  scene: "Scene",
  sceneUnavailable: "Scene unavailable",
  fidelity: "Declared fidelity",
  dimensions: {
    visual: "Visual",
    temporal: "Timing",
    structural: "Structure",
    editable: "Editability",
  },
} as const;

function SourcesWorkbench({project,scene,commitCamera,busy,sourceServices,displayProfile,catalogChoice,nativeSourceEntry,
  sourceReplacementResume,onOpenSourceReplacementMedia}:{
  project:Project;scene:Scene|null;commitCamera:ProductionCommit;busy:boolean;sourceServices:NativeSourceServices;
  displayProfile:DeliverableProfile|null;catalogChoice?:CraftDefinition|null;nativeSourceEntry?:NativeSourceEntry;
  sourceReplacementResume?:SourceReplacementResume;onOpenSourceReplacementMedia?:OpenSourceReplacementMedia;
}) {
  const capsules = project.production_design?.capsules ?? [];
  const listHeadingId = useId();
  const sourcePanel = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [entry] = useState(nativeSourceEntry);
  const returningFromReplacement = useRef(Boolean(sourceReplacementResume));
  useLayoutEffect(() => {
    if (returningFromReplacement.current) return;
    const target = entry ? sourcePanel.current?.querySelector<HTMLSelectElement>("[data-native-source-picker]") ?? heading.current
      : heading.current;
    target?.focus({preventScroll:true});
    (heading.current??target)?.scrollIntoView({block:"start"});
  }, [entry]);
  return <div className="production-sources" ref={sourcePanel}>
    <div className="production-section-title native-source-entry">
      <FileBox size={18} aria-hidden="true"/><div>
        <h2 ref={heading} tabIndex={-1}>Native source capsules</h2>
        <p>Inspect and save original files for the working scene.</p>
      </div>
      {nativeSourceEntry && <button type="button" className="secondary-button" disabled={busy} onClick={nativeSourceEntry.onReturn}>
        <ArrowLeft size={14} aria-hidden="true"/> Back to {nativeSourceEntry.origin}
      </button>}
    </div>
    {craftProductCameraPreset(catalogChoice)&&<p className="production-help">Choose a dedicated empty Blender scene, exactly 40 seconds at 30fps, then explicitly choose the spatial camera preset in Author Blender product recipe. This entry does not change the renderer or replace an attached source.</p>}
    <NativeSourceWorkbench project={project} scene={scene} busy={busy} {...sourceServices} preferredCameraMotion={craftProductCameraPreset(catalogChoice)}
      initialCapsuleId={entry?.capsuleId}/>
    {scene?.renderer==="manim-community" && displayProfile && <ManimEditableSourceWorkbench
      key={JSON.stringify([project.id,project.generation,project.active_branch,scene.id,displayProfile.id])}
      project={project} scene={scene} profile={displayProfile} busy={busy} commit={commitCamera} refreshProject={sourceServices.refreshProject}/>}
    <SourceAttachmentEditor key={productionScope(project,{kind:"source",sceneId:scene?.id ?? null})} project={project} scene={scene} commitCamera={commitCamera} busy={busy}/>
    {capsules.length > 0 && <section className="production-capsule-list" aria-labelledby={listHeadingId}>
      <h3 id={listHeadingId}>{sourceCatalogCopy.saved}</h3>
      {capsules.map(capsule => {
        const asset = project.assets.find(item => item.id === capsule.source_asset_id && item.content_sha256 === capsule.source_sha256);
        const sourceScene = project.scenes.find(item => item.id === capsule.scene_id);
        const fidelityLabelId = listHeadingId + "-fidelity-" + capsule.id;
        const propertyLosses = (capsule.property_fidelity ?? []).filter(({ fidelity }) =>
          fidelity === "baked" || fidelity === "approximate" || fidelity === "unavailable");
        return <article key={capsule.id} aria-label={capsule.label}>
          <header>
            <div><strong>{capsule.label}</strong>
              {asset?.name !== capsule.label && <p>{asset?.name ?? sourceRelinkCopy.unavailable}</p>}
              <p className="production-capsule-scene">{sourceScene
                ? <>{sourceCatalogCopy.scene} <bdi>{sourceScene.name}</bdi></>
                : sourceCatalogCopy.sceneUnavailable}</p>
            </div>
            <div className="production-capsule-renderer">
              <span>{capsule.fidelity.renderer}</span><span>{capsule.fidelity.renderer_version}</span>
            </div>
          </header>
          <section className="production-capsule-declaration" aria-labelledby={fidelityLabelId}>
            <strong id={fidelityLabelId}>{sourceCatalogCopy.fidelity}</strong>
            <dl className="production-capsule-fidelity">
              {(["visual", "temporal", "structural", "editable"] as const).map(dimension => (
                <div key={dimension}><dt>{sourceCatalogCopy.dimensions[dimension]}</dt><dd>{capsule.fidelity[dimension]}</dd></div>
              ))}
            </dl>
          </section>
          {(capsule.fidelity.losses.length > 0 || propertyLosses.length > 0) &&
            <details className="production-capsule-details">
              <summary><DisclosureChevron />Fidelity limitations</summary>
              {capsule.fidelity.losses.map(loss => <p key={loss}>{loss}</p>)}
              {propertyLosses.length > 0 && (
                <ul className="production-capsule-property-losses" aria-label="Declared property losses">
                  {propertyLosses.map(property => <li key={property.path}>
                    <div><code>{property.path}</code><span>{property.fidelity}</span></div>
                    {property.loss_note && <p>{property.loss_note}</p>}
                  </li>)}
                </ul>
              )}
            </details>}
          <details className="production-capsule-details source-relink-identity">
            <summary><DisclosureChevron />{sourceRelinkCopy.identity}</summary>
            <dl><div><dt>{sourceRelinkCopy.currentDigest}</dt><dd className="mono">{capsule.source_sha256}</dd></div></dl>
          </details>
        </article>;
      })}
    </section>}
    <NativeSourceRelinkWorkbench key={JSON.stringify([project.id, project.generation, project.active_branch, scene?.id ?? null])}
      project={project} scene={scene} commit={commitCamera} busy={busy} preferredCapsuleId={entry?.capsuleId}
      resume={sourceReplacementResume} onOpenMedia={onOpenSourceReplacementMedia}/>
    <NativePropertyReview key={JSON.stringify([project.id, project.generation, project.active_branch])} project={project} commit={commitCamera} busy={busy}/>
  </div>;
}

const boundaryRoles: readonly string[] = sceneBoundaryNarrativeRoles;
const boundaryArchetypes: readonly string[] = sceneBoundaryArchetypes;
const boundarySelections = new Map<string, string>();
function readEndpointInput(raw: string): { endpoint: SceneBoundaryEndpoint | null; error: string | null } {
  if (!raw.trim()) return { endpoint: null, error: null };
  try { const value: unknown = JSON.parse(raw); return { endpoint: value === null ? null : parseSceneBoundaryEndpoint(value), error: null }; }
  catch (reason) { return { endpoint: null, error: message(reason) }; }
}
function BoundaryEndpointEditor({ label, raw, edit, project, scene, profile, busy, onOpenCanvas }: {
  label: "entry" | "exit"; raw: string; edit: (raw: string) => void; project: Project; scene: Scene | null;
  profile: DeliverableProfile | undefined; busy: boolean; onOpenCanvas: () => void;
}) {
  const { endpoint, error } = readEndpointInput(raw);
  const availableAssets = project.assets.filter(asset => asset.content_sha256);
  const background = canvasBackground(project.visual_language.palette);
  function copyScene() {
    if (scene) edit(JSON.stringify({ nodes: scene.nodes, camera: scene.camera, assets: [] }, null, 2));
  }
  return <section className="production-shot" style={{ minWidth: 0 }} aria-label={"Boundary " + label + " review"}>
    <div className="production-viewer-toolbar"><div><strong>{label === "entry" ? "Entry" : "Exit"} snapshot</strong><span>Saved scene objects and authored pose</span></div>
      <button className="secondary-button" disabled={!scene || busy} onClick={copyScene}>Copy saved scene to {label}</button></div>
    {endpoint && profile && <div className="production-preview-mat" style={{ minHeight: 150, padding: 12 }}>
      <CompositionStudy nodes={endpoint.nodes.map(node => ({ ...node, keyframes: [] }))} width={1920} height={1080} time={0} background={background}
        camera={endpoint.camera ?? undefined} ink={inheritedTextInk(project.visual_language.palette)} textOverrides={profile.text_overrides} label={"Boundary " + label + " object layout"}/>
    </div>}
    {endpoint && <>
      <p className="production-help">{endpoint.nodes.length} objects, {endpoint.assets.length} asset references. This authored 1920 × 1080 snapshot uses stored coordinates{endpoint.camera ? " and its saved camera pose" : "; no camera pose has been authored"}. Output profile layout and native appearance require the native frame stage.</p>
      <dl className="production-help" aria-label={"Boundary " + label + " camera"}>
        <dt>Camera center</dt><dd>{endpoint.camera ? `${endpoint.camera.center_x}, ${endpoint.camera.center_y}` : "Not authored"}</dd>
        <dt>Zoom / rotation / safe margin</dt><dd>{endpoint.camera ? `${endpoint.camera.zoom} / ${endpoint.camera.rotation_deg}° / ${endpoint.camera.safe_margin}` : "Not authored"}</dd>
      </dl>
      <details><summary><DisclosureChevron />Inspect {label} objects</summary><ul className="production-help">{endpoint.nodes.map(node => <li key={node.id}>{node.name}, {node.kind}, {node.id}</li>)}</ul></details>
      <fieldset className="production-claims"><legend>{label === "entry" ? "Entry" : "Exit"} asset references</legend>
        {availableAssets.map(asset => <label key={asset.id}><input type="checkbox" disabled={busy} checked={endpoint.assets.some(item => item.asset_id === asset.id)}
          onChange={event => edit(JSON.stringify({ ...endpoint, assets: event.target.checked
            ? [...endpoint.assets.filter(item => item.asset_id !== asset.id), { asset_id: asset.id, content_sha256: asset.content_sha256! }]
            : endpoint.assets.filter(item => item.asset_id !== asset.id) }, null, 2))}/>{asset.name}</label>)}
        {!availableAssets.length && <p>No registered assets with content digests are available.</p>}
        {endpoint.assets.filter(item => !availableAssets.some(asset => asset.id === item.asset_id && asset.content_sha256 === item.content_sha256)).map(item =>
          <p key={item.asset_id} role="status">Retained reference {item.asset_id} has no matching current asset digest. Review it before native execution.</p>)}
      </fieldset>
    </>}
    {error && <p className="production-error" role="status">Incomplete {label} input: {error}. Your original text is retained.</p>}
    <label className="production-field"><span>{label === "entry" ? "Entry" : "Exit"} snapshot data</span><textarea aria-label={"Boundary " + label + " snapshot"} rows={7} spellCheck={false} value={raw} onChange={event => edit(event.target.value)}/></label>
    <button className="text-button" onClick={onOpenCanvas}>Edit saved scene objects in Canvas</button>
  </section>;
}
function SceneBoundaryEditor({ project, scene, boundaryId, commitCamera, busy, onOpenCanvas }: {
  project: Project; scene: Scene | null; boundaryId: string | null; commitCamera: ProductionCommit; busy: boolean; onOpenCanvas: () => void;
}) {
  const editor = useProductionEditor(project, { kind: "boundary", sceneId: scene?.id ?? null, boundaryId }, commitCamera, busy);
  const input = editor.draft.input as ProductionBoundaryInput;
  const [binding, setBinding] = useState(false), currentProject = useRef(project), mounted = useRef(true);
  currentProject.current = project;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const patch = (value: Partial<ProductionBoundaryInput>) => editor.edit({ ...editor.session.draft.input as ProductionBoundaryInput, ...value });
  const profile = project.deliverables.find(item => item.id === input.profileId);
  const saved = project.production_design?.scene_boundaries?.find(item => item.id === input.boundaryId);
  const boundaries = project.production_design?.scene_boundaries ?? [];
  const predecessor = boundaries.find(item => item.id === input.predecessorBoundaryId);
  const locked = project.locks.some(lock => ["project:" + project.id, "scene:" + scene?.id].includes(lock.resource) && ["content", "timing", "position", "style", "renderer"].includes(lock.kind));
  const blocked = editor.blocked || binding;
  let inputProblem: string | null = null;
  try { boundaryFromRawInput(input, scene?.id ?? "", saved ?? null); }
  catch (reason) { inputProblem = message(reason); }
  function useRenderSettings() {
    try {
      if (!scene) throw new Error("Select a scene before copying saved render settings.");
      const options = savedNativeWindowFilmOptions(project, input.profileId), intent = options.scene_intents.find(item => item.scene_id === scene.id);
      if (!intent) throw new Error("This scene has no saved intent in the selected delivery recipe.");
      patch({ frameRateNum: String(options.frame_rate.num), frameRateDen: String(options.frame_rate.den), fontFamily: options.font_family,
        monoFontFamily: options.mono_font_family, role: intent.role, archetype: intent.archetype });
    } catch (reason) { editor.session.error = message(reason); notifyProduction(editor.session); }
  }
  async function bind() {
    if (blocked || !scene) return;
    const sourceDraft = structuredClone(editor.session.draft), sourceProject = structuredClone(currentProject.current);
    const sourceInput = sourceDraft.input as ProductionBoundaryInput;
    editor.session.error = null; editor.session.notice = null;
    try {
      if (sourceInput.inputKind === "predecessor" && !sourceInput.predecessorBoundaryId) throw new Error("Choose an explicit predecessor before binding this source.");
      const request: SceneBoundaryContextRequest = { project_id: sourceProject.id,
        expected: { resource: "project:" + sourceProject.id, generation: sourceProject.generation, revision: sourceProject.revision },
        branch_id: sourceProject.active_branch, scene_id: scene.id, deliverable_profile_id: sourceInput.profileId,
        authored_film_options: boundaryFilmOptionsFromRawInput(sourceInput),
        predecessor_boundary_id: sourceInput.inputKind === "predecessor" ? sourceInput.predecessorBoundaryId : null };
      setBinding(true); editor.session.preparing = true; notifyProduction(editor.session);
      const context = await sceneBoundaryAuthoringContext(request);
      if (!mounted.current || !sameValue(sourceProject, currentProject.current)
        || !productionPreparationMatches(sourceDraft, sourceProject, editor.session.draft, currentProject.current)) {
        editor.session.notice = "The selected project or boundary input changed during binding. Current input was retained; bind again explicitly.";
        return;
      }
      editor.edit({ ...sourceInput, boundSource: context.source, boundPredecessor: context.predecessor });
      if (!editor.session.backupError) editor.session.notice = "Bound the selected source at revision " + context.source.authored_revision + ". Save the boundary when its endpoints are ready.";
    } catch (reason) { if (mounted.current) editor.session.error = message(reason); }
    finally { editor.session.preparing = false; if (mounted.current) setBinding(false); notifyProduction(editor.session); }
  }
  let appearances: { predecessor_node_id: string; successor_node_id: string }[] | null = null;
  try {
    const rows: unknown = JSON.parse(input.appearancesJson);
    if (Array.isArray(rows) && rows.every(row => row && typeof row === "object" && !Array.isArray(row)
      && Object.keys(row).length === 2 && typeof row.predecessor_node_id === "string" && typeof row.successor_node_id === "string")) appearances = rows;
  } catch { /* The complete raw mapping remains editable below. */ }
  const entry = readEndpointInput(input.entryJson).endpoint;
  const predecessorNodes = predecessor?.definition.exit?.nodes ?? [];
  const appearanceReviews = scene && profile && predecessor && entry && appearances
    ? appearances.map(appearance => reviewBoundaryAppearance(project, scene, profile, predecessor, entry, appearance))
    : [];
  return <div className="production-split" aria-label="Scene boundary editor" role="region">
    <section className="production-inspector" style={{ minWidth: 0 }}>
      <div className="production-section-title"><Layers size={16}/><div><h2>Scene boundary</h2><p>Author the entry, exit and inherited appearances.</p></div></div>
      <p className="production-help">Drafts can remain incomplete. Explicit declarations retain their selected source and both endpoints for native continuity checks.</p>
      <label className="production-field"><span>Delivery profile</span><select aria-label="Boundary delivery profile" value={input.profileId} onChange={event => {
        const next = project.deliverables.find(item => item.id === event.target.value);
        patch({ profileId: event.target.value, ...(next ? { frameRateNum: next.frame_rate.num, frameRateDen: next.frame_rate.den } : {}) });
      }}><option value="">Choose a delivery profile</option>{input.profileId && !profile && <option value={input.profileId}>Unavailable profile, {input.profileId}</option>}{project.deliverables.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <button className="secondary-button" disabled={blocked || !profile || !scene} onClick={useRenderSettings}>Use saved render settings</button>
      <div className="production-color-fields"><label className="production-field"><span>Frame rate numerator</span><input aria-label="Boundary frame rate numerator" inputMode="numeric" value={input.frameRateNum} onChange={event => patch({ frameRateNum: event.target.value })}/></label>
        <label className="production-field"><span>Denominator</span><input aria-label="Boundary frame rate denominator" inputMode="numeric" value={input.frameRateDen} onChange={event => patch({ frameRateDen: event.target.value })}/></label></div>
      <label className="production-field"><span>Primary font family</span><input aria-label="Boundary font family" value={input.fontFamily} onChange={event => patch({ fontFamily: event.target.value })}/></label>
      <label className="production-field"><span>Monospaced font family</span><input aria-label="Boundary mono font family" value={input.monoFontFamily} onChange={event => patch({ monoFontFamily: event.target.value })}/></label>
      <label className="production-field"><span>Narrative role</span><select aria-label="Boundary narrative role" value={input.role} onChange={event => patch({ role: event.target.value })}><option value="">Choose a role</option>{input.role && !boundaryRoles.includes(input.role) && <option value={input.role}>Unavailable, {input.role}</option>}{boundaryRoles.map(value => <option key={value} value={value}>{value.replaceAll("_", " ")}</option>)}</select></label>
      <label className="production-field"><span>Archetype</span><select aria-label="Boundary archetype" value={input.archetype} onChange={event => patch({ archetype: event.target.value })}><option value="">Choose an archetype</option>{input.archetype && !boundaryArchetypes.includes(input.archetype) && <option value={input.archetype}>Unavailable, {input.archetype}</option>}{boundaryArchetypes.map(value => <option key={value} value={value}>{value.replaceAll("_", " ")}</option>)}</select></label>
      <label className="production-field"><span>Continuity input</span><select aria-label="Boundary input mode" value={input.inputKind} onChange={event => patch({ inputKind: event.target.value as ProductionBoundaryInput["inputKind"] })}><option value="self_contained">Self contained</option><option value="predecessor">Inherit from a predecessor</option></select></label>
      {input.inputKind === "predecessor" && <label className="production-field"><span>Predecessor declaration</span><select aria-label="Boundary predecessor" value={input.predecessorBoundaryId} onChange={event => patch({ predecessorBoundaryId: event.target.value })}><option value="">Choose a predecessor</option>
        {input.predecessorBoundaryId && !boundaries.some(item => item.id === input.predecessorBoundaryId && item.id !== input.boundaryId) && <option value={input.predecessorBoundaryId}>Unavailable predecessor, {input.predecessorBoundaryId}</option>}
        {boundaries.filter(item => item.id !== input.boundaryId).map(item => <option key={item.id} value={item.id}>{project.scenes.find(value => value.id === item.scene_id)?.name ?? "Unavailable scene"}, {item.definition.kind}, {item.id.slice(0, 8)}</option>)}</select></label>}
      <section className="production-notice" style={{ minWidth: 0 }} aria-label="Boundary source binding">
        <strong>{input.boundSource ? "Source bound at revision " + input.boundSource.authored_revision : "Source is not bound"}</strong>
        <p className="production-help">Binding reads the selected source. Later project changes require an explicit rebind before native execution when those dependencies differ.</p>
        <button className="secondary-button" disabled={blocked || !scene} onClick={() => void bind()}>{binding ? "Reading boundary source…" : input.boundSource ? "Rebind boundary source" : "Bind boundary source"}</button>
        <details><summary><DisclosureChevron />Inspect source binding</summary><pre tabIndex={0} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify({ source: input.boundSource, predecessor: input.boundPredecessor }, null, 2)}</pre></details>
      </section>
      <label className="production-field"><span>Declaration state</span><select aria-label="Boundary definition" value={input.definitionKind} onChange={event => patch({ definitionKind: event.target.value as ProductionBoundaryInput["definitionKind"] })}><option value="draft_incomplete">Draft, incomplete allowed</option><option value="explicit">Explicit, both endpoints required</option></select></label>
      {locked && <p className="production-notice" role="status">A project or scene lock protects this declaration. Your editable input remains retained.</p>}
      {editor.draft.removedBoundaryId && <p className="production-notice" role="status">This boundary was removed. Start another declaration to receive a new identity.</p>}
      {inputProblem && <p className="production-error" role="status" aria-label="Boundary input needs attention">{inputProblem} Your original input remains editable.</p>}
      <ProductionDraftFeedback editor={editor} project={project}/>
      <button className="primary-button" disabled={blocked || locked || !scene || !productionHasInput(editor.draft) || !!editor.draft.removedBoundaryId || !!inputProblem} onClick={() => void editor.send("save")}><Save size={14}/> Save scene boundary</button>
      <button className="text-button" disabled={blocked || locked || !saved} onClick={() => void editor.send("remove")}>Remove scene boundary</button>
      {boundaryId === null && <button className="secondary-button" disabled={editor.busy || productionUnconfirmed(editor.draft)} onClick={editor.startNewBoundary}>Start another boundary</button>}
      <p className="production-help">Removing a boundary keeps scene objects, cameras and assets. Its historical identity is preserved.</p>
    </section>
    <section className="production-viewer" style={{ overflowY: "auto" }} aria-label="Boundary endpoint review">
      <BoundaryEndpointEditor label="entry" raw={input.entryJson} edit={value => patch({ entryJson: value })} project={project} scene={scene} profile={profile} busy={editor.busy} onOpenCanvas={onOpenCanvas}/>
      <BoundaryEndpointEditor label="exit" raw={input.exitJson} edit={value => patch({ exitJson: value })} project={project} scene={scene} profile={profile} busy={editor.busy} onOpenCanvas={onOpenCanvas}/>
      {input.inputKind === "predecessor" && <section className="production-shot" style={{ minWidth: 0 }} aria-label="Inherited appearances">
        <h3>Inherited appearances</h3><p className="production-help">Choose the predecessor object and its corresponding entry object. An empty mapping explicitly inherits no objects.</p>
        {appearances?.map((appearance, index) => <div className="production-color-fields" key={index}>
          {([ ["predecessor_node_id", predecessorNodes, "Predecessor object"], ["successor_node_id", entry?.nodes ?? [], "Entry object"] ] as const).map(([key, nodes, label]) =>
            <label className="production-field" key={key}><span>{label} {index + 1}</span><select aria-label={label + " " + (index + 1)} value={appearance[key]} onChange={event => patch({ appearancesJson: JSON.stringify(appearances!.map((row, rowIndex) => rowIndex === index ? { ...row, [key]: event.target.value } : row), null, 2) })}>
              <option value="">Choose an object</option>{appearance[key] && !nodes.some(node => node.id === appearance[key]) && <option value={appearance[key]}>Unavailable, {appearance[key]}</option>}{nodes.map(node => <option key={node.id} value={node.id}>{node.name}</option>)}</select></label>)}
          <button className="text-button" onClick={() => patch({ appearancesJson: JSON.stringify(appearances!.filter((_, rowIndex) => rowIndex !== index), null, 2) })}>Remove appearance {index + 1}</button>
        </div>)}
        {appearanceReviews.length > 0 && <div aria-label="Authored appearance continuity review" className="production-help">
          <p>Cut review compares the saved exit and entry poses, including camera translation. This is not a morph, velocity or native-pixel verification.</p>
          <ul>{appearanceReviews.map((review, index) => <li key={index} className={review.status === "loss" ? "production-error" : undefined}>
            <strong>Appearance {index + 1}: {review.status === "matching_pose" ? "Pose match" : review.status === "loss" ? "Continuity loss" : "Unsupported"}</strong>
            {" ? "}{review.detail}{review.displacement !== undefined && Number.isFinite(review.displacement) ? " Center displacement: " + review.displacement.toFixed(2) + " output px." : ""}
          </li>)}</ul>
        </div>}
        <button className="secondary-button" disabled={!appearances} onClick={() => patch({ appearancesJson: JSON.stringify([...appearances!, { predecessor_node_id: "", successor_node_id: "" }], null, 2) })}>Add inherited appearance</button>
        <label className="production-field"><span>Appearance mapping data</span><textarea aria-label="Boundary appearance mapping" rows={5} spellCheck={false} value={input.appearancesJson} onChange={event => patch({ appearancesJson: event.target.value })}/></label>
      </section>}
      <details className="production-diff-details"><summary><DisclosureChevron />Compare saved declaration and authored input</summary><pre tabIndex={0} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify({ saved: saved ?? null, input }, null, 2)}</pre></details>
    </section>
  </div>;
}
function SceneBoundaryWorkbench(props: { project: Project; scene: Scene | null; commitCamera: ProductionCommit; busy: boolean; onOpenCanvas: () => void }) {
  const owner = JSON.stringify([props.project.id, props.project.generation, props.project.active_branch, props.scene?.id ?? null]);
  const [selected, setSelected] = useState(() => boundarySelections.get(owner) ?? "");
  const boundaries = props.project.production_design?.scene_boundaries?.filter(item => item.scene_id === props.scene?.id) ?? [];
  const retained = new Set<string>();
  let recoveryInventoryError: string | null = null;
  try {
    // Discover targets only. Selecting one still uses the existing scoped,
    // verified recovery reader; no stored input is silently adopted here.
    for (let index = 0; index < window.localStorage.length; index++) {
      const key = window.localStorage.key(index);
      if (!key?.startsWith(PRODUCTION_RECOVERY_PREFIX)) continue;
      let scope: unknown;
      try { scope = JSON.parse(decodeURIComponent(key.slice(PRODUCTION_RECOVERY_PREFIX.length, key.lastIndexOf(":")))); }
      catch { continue; }
      if (Array.isArray(scope) && scope.length === 6 && scope[0] === props.project.id && scope[1] === props.project.generation
        && scope[2] === props.project.active_branch && scope[3] === "boundary" && scope[4] === (props.scene?.id ?? null)
        && typeof scope[5] === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(scope[5])) retained.add(scope[5]);
    }
  } catch (reason) { recoveryInventoryError = "Retained boundary selections could not be read: " + message(reason); }
  if (selected) retained.add(selected);
  const missing = [...retained].filter(id => !boundaries.some(item => item.id === id)).sort();
  return <><label className="production-field" style={{ margin: "14px 24px", maxWidth: 560 }}><span>Saved declaration</span><select aria-label="Saved scene boundary" value={selected} onChange={event => { boundarySelections.set(owner, event.target.value); setSelected(event.target.value); }}>
    <option value="">New boundary / current local draft</option>{missing.map(id => <option key={id} value={id}>Retained local declaration, {id}</option>)}
    {boundaries.map(item => <option key={item.id} value={item.id}>{item.definition.kind === "explicit" ? "Explicit" : "Draft"}, {props.project.deliverables.find(profile => profile.id === item.definition.source?.deliverable_profile_id)?.name ?? "Unbound profile"}, {item.id.slice(0, 8)}</option>)}</select></label>
    {recoveryInventoryError && <p className="production-error" role="alert">{recoveryInventoryError}</p>}
    <SceneBoundaryEditor key={productionScope(props.project, { kind: "boundary", sceneId: props.scene?.id ?? null, boundaryId: selected || null })} {...props} boundaryId={selected || null}/></>;
}

/**
 * Production's sections and their tools. A section is a destination: opening
 * it opens one of its tools, so the nav and the content never disagree.
 */
const productionToolGroups = [
  { id: "compose", label: "Compose", purpose: "Build what appears on screen", tools: [
    ["component", "Components", "Type the text that appears in the film and choose its layout."],
    ["library", "Craft library", "Start from a saved pattern and adapt it to this scene."],
    ["stage", "ProductStage", "Build an editable interface graphic for the working scene."],
    ["camera", "Camera", "Move the frame within the safe area."],
    ["boundary", "Scene boundaries", "Set how the scene enters, exits and what it inherits."],
    ["graph", "Graph", "Draw a causal diagram or system flow for the scene."],
    ["patch", "Scoped changes", "Review and apply changes limited to chosen objects."]] },
  { id: "plan", label: "Plan", purpose: "Shots, approval and brand", tools: [
    ["plan", "Production plan", "List the shots and the evidence each one needs, then approve."],
    ["brand", "Brand & taste", "Set the brand rules and creative taste every scene follows."]] },
  { id: "sources", label: "Sources", purpose: "Files and data you bring in", tools: [
    ["sources", "Native sources", "Inspect and save original files for the working scene."],
    ["captures", "Capture sources", "Register screen captures and where they came from."],
    ["source_board", "Source boards", "Compare two captures or bridge them in the edit."],
    ["data", "Measured data", "Bind values from a CSV or JSON file to objects."],
    ["procedural", "Procedural", "Generate a field of shapes from rules."]] },
  { id: "generation", label: "Generation", purpose: "Generated media and consent", tools: [
    ["generation", "Generation journal", "See each generation request and what it cost."],
    ["identity", "Identity & consent", "Record origin, allowed uses and consent evidence."]] },
  { id: "review", label: "Review", purpose: "Check frames before delivery", tools: [
    ["impact", "Render impact", "See which parts need review again after an edit."],
    ["evaluator", "Evaluators", "Score the scene against a written recipe."],
    ["inspection", "Native inspection", "Inspect a rendered frame and note findings."],
    ["contrast", "Pixel contrast", "Measure text contrast on the rendered frame."],
    ["distillation", "Distillation", "Turn a pair of scenes into a reusable component."]] },
] as const;
/** For tests: every section and tool with its purpose line. */
export const productionNavigation = productionToolGroups;

export type ProductionTool = (typeof productionToolGroups)[number]["tools"][number][0];
export type ProjectProductionTool = Extract<ProductionTool, "brand" | "library">;
export type ProjectToolEntry = { scope: string; tool: ProjectProductionTool };
type ProductionArea = (typeof productionToolGroups)[number]["id"];
const productionNavigationCopy = {
  tool: "Tool",
  toolLabel: "Production tool",
};


export default function ProductionDesignWorkspace(props:{timelineRequest?:TimelineEditorRequest|null;onTimelineRequestHandled?:(nonce:number)=>void;sourceServices:NativeSourceServices;graphServices:Pick<SemanticGraphWorkbenchProps,"commit"|"readContext"|"outcomeTransport"|"refreshProject"|"openReview"|"openRender">;project:Project;scene:Scene|null;commit:Commit; commitCamera:(change:Change)=>Promise<Project>;commitScoped:(change:ScopedMutationChange,requestId:string)=>Promise<Project>;refreshScopedProject:(source:Project)=>Promise<Project>;busy:boolean;playhead:number;onSeek:(time:number)=>void;onSelectScene:(id:string)=>void;onOpenCanvas:()=>void;onOpenCraft?:(route:CraftRoute,definition:CraftDefinition,selection:CraftLibrarySelection,audioTarget?:CraftAudioTarget)=>void;craftContext?:CraftSourceContext;restoredCraft?:CraftLibrarySelection;onCraftRestored?:()=>void;onAbandonCraft?:()=>void;
  initialTool?:ProductionTool;rememberTool:(tool:ProductionTool,boardOrigin?:SourceBoardOrigin)=>void;
  projectToolEntry?:ProjectToolEntry;onProjectToolOpened?:(entry:ProjectToolEntry)=>void;
  captureDraft?:CaptureSourceDraft;onCaptureDraftChange:(update:CaptureSourceDraftUpdate)=>void;
  returningFromCaptureMedia?:boolean;restoredBoardOrigin?:SourceBoardOrigin;onCaptureResumed?:()=>void;
  onOpenCaptureMedia?:(boardOrigin?:SourceBoardOrigin)=>void;
  onRestoreBoardOrigin?:(origin:SourceBoardOrigin)=>void;desktopMode?:boolean;
  onReturnToMedia?:()=>void;
  resumeComponent?:ComponentCanvasResume;onComponentResumed?:()=>void;
  onOpenComponentCanvas:(view:ComponentCanvasView,pattern:CraftDefinition|null)=>void;
  resumeStage?:StageCanvasResume;onStageResumed?:()=>void;
  onOpenStageCanvas:(view:StageCanvasView,pattern:CraftDefinition|null)=>void;
  resumeGeneration?:GenerationMediaView;onGenerationResumed?:()=>void;
  onOpenGenerationMedia:(view:GenerationMediaView)=>void;
  resumeIdentity?:IdentityMediaReturn;onIdentityResumed?:()=>void;
  onOpenIdentityMedia:(view:IdentityMediaReturn)=>void;
  resumeMeasured?:MeasuredReturnView;onMeasuredResumed?:()=>void;
  onOpenMeasuredMedia:(view:MeasuredReturnView)=>void;onOpenMeasuredCanvas:(target:MeasuredCanvasTarget,view:MeasuredReturnView)=>void;
  resumeProcedural?:ProceduralCanvasResume;onProceduralResumed?:()=>void;
  onOpenProceduralCanvas?:(view:ProceduralCanvasView,pattern:CraftDefinition|null)=>void;
  sourceReplacementResume?:SourceReplacementResume;onOpenSourceReplacementMedia?:OpenSourceReplacementMedia;
  nativeSourceEntry?:NativeSourceEntry;onLeaveNativeSource?:()=>void;onOpenRender:()=>void;onOpenInspectionRender?:()=>void;initialNativeInspection?:boolean;resumeEvaluationLauncher?:string;onEvaluationResumed?:()=>void;onOpenEvaluationCanvas?:(target:EvaluationCanvasTarget)=>void;resumeDistillationInstanceId?:string;onDistillationResumed?:()=>void;onOpenDistillationInstance?:(instanceId:string)=>void;displayProfile:DeliverableProfile|null;evidence:MotionCanvasRenderEvidence|null}) {
  const [tab, setActiveTool] = useState<ProductionTool>(() => props.projectToolEntry?.tool
    ?? (props.nativeSourceEntry || props.sourceReplacementResume ? "sources" : props.initialNativeInspection ? "inspection" : props.resumeEvaluationLauncher ? "evaluator" : props.resumeDistillationInstanceId ? "distillation" : props.resumeProcedural ? "procedural" : props.resumeMeasured ? "data" : props.resumeGeneration ? "generation" : props.resumeIdentity ? "identity" : props.resumeStage ? "stage" : props.resumeComponent ? "component" : props.restoredCraft ? "library" : props.returningFromCaptureMedia ? "captures" : props.initialTool ?? "component"));
  const selectedArea = productionToolGroups.find(group => group.tools.some(([id]) => id === tab)) ?? productionToolGroups[0];
  const selectedPurpose = selectedArea.tools.find(([id]) => id === tab)?.[2];
  const compactToolDescription = useId();
  const toolContent = useRef<HTMLDivElement>(null);
  const navigation = useRef<HTMLElement>(null);
  // The tool last opened in each section during this visit; a section reopens on it.
  const lastToolBySection = useRef(new Map<ProductionArea, ProductionTool>());
  const focusToolContent = () => {
    const content = toolContent.current;
    if (!content) return;
    const heading = Array.from(content.querySelectorAll<HTMLElement>("h2, h3")).find(element =>
      element.getClientRects().length && !element.closest(".craft-source-bar"));
    const target = heading ?? content;
    if (!target.hasAttribute("tabindex")) target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  const setTab = (next: ProductionTool) => {
    const area = productionToolGroups.find(group => group.tools.some(([id]) => id === next));
    if (area) lastToolBySection.current.set(area.id, next);
    setActiveTool(next);
  };
  useLayoutEffect(() => {
    navigation.current?.querySelector<HTMLElement>("[aria-current=page]")?.scrollIntoView({ block: "nearest" });
  }, [tab]);
  const productionHeading = useRef<HTMLHeadingElement>(null);
  const componentHeading = useRef<HTMLHeadingElement>(null);
  const planHeading = useRef<HTMLHeadingElement>(null);
  const patchHeading = useRef<HTMLHeadingElement>(null);
  const craftHeading = useRef<HTMLHeadingElement>(null);
  const [requestedBoardOrigin, setBoardOrigin] = useState(props.restoredBoardOrigin);
  const boardScope = timelineSelectionScope(props.project);
  const originSceneId = requestedBoardOrigin?.sceneId;
  const boardOrigin = requestedBoardOrigin?.scope === boardScope
    && (!originSceneId || props.project.scenes.some(scene => scene.id === originSceneId)) ? requestedBoardOrigin : undefined;
  const { rememberTool } = props;
  useLayoutEffect(() => {
    rememberTool(tab, boardOrigin);
  }, [rememberTool, tab, boardOrigin]);
  useEffect(() => {
    if (requestedBoardOrigin && !boardOrigin) setBoardOrigin(undefined);
  }, [requestedBoardOrigin, boardOrigin]);
  const restoreBoardLauncher = useRef(false);
  const returnToBoard = () => {
    if (!boardOrigin) return;
    props.onRestoreBoardOrigin?.(boardOrigin);
    setBoardOrigin(undefined);
    restoreBoardLauncher.current = true;
    setTab("source_board");
  };
  const openCapturesFromBoard = () => {
    const scene = props.scene;
    const sceneTime = scene ? Math.min(Math.max(0, props.playhead-seconds(scene.start)), lastFramingTime(seconds(scene.duration))) : 0;
    setBoardOrigin({ scope: boardScope, sceneId: scene?.id ?? null, sceneTime,
      profileId: props.displayProfile?.id ?? null, playhead: props.playhead });
    setTab("captures");
  };
  const enteredFromSource = useRef(Boolean(props.projectToolEntry || props.restoredCraft || props.returningFromCaptureMedia || props.nativeSourceEntry || props.sourceReplacementResume || props.resumeProcedural || props.resumeMeasured || props.resumeGeneration || props.resumeIdentity || props.resumeStage || props.resumeComponent));
  useLayoutEffect(() => {
    if (!enteredFromSource.current && tab !== "component" && tab !== "captures" && tab !== "source_board") {
      productionHeading.current?.focus();
    }
  }, []);
  const graphHeading = useRef<HTMLHeadingElement>(null);
  const inspectionHeading = useRef<HTMLHeadingElement>(null);
  const repairTrigger = useRef<HTMLButtonElement>(null);
  const contrastHeading = useRef<HTMLHeadingElement>(null);
  const distillationHeading = useRef<HTMLHeadingElement>(null);
  const evaluatorHeading = useRef<HTMLHeadingElement>(null);
  const contrastTrigger = useRef<HTMLButtonElement>(null);
  const returningFromInspectionTool = useRef<"patch" | "contrast" | null>(null);
  const [inspectionHandoff, setInspectionHandoff] = useState<
    { scope: string; tool: "patch" } | { scope: string; tool: "contrast"; source: NativeFindingSource } | null
  >(null);
  const inspectionScope = JSON.stringify([timelineSelectionScope(props.project), props.scene?.id ?? null]);
  const currentHandoff = inspectionHandoff?.scope === inspectionScope && inspectionHandoff.tool === tab ? inspectionHandoff : null;
  useEffect(() => {
    if (inspectionHandoff && !currentHandoff) setInspectionHandoff(null);
  }, [inspectionHandoff, currentHandoff]);
  useLayoutEffect(() => {
    if (tab === "patch") patchHeading.current?.focus();
    if (tab === "inspection") {
      const trigger = returningFromInspectionTool.current === "contrast" ? contrastTrigger.current : repairTrigger.current;
      if (returningFromInspectionTool.current && trigger && !trigger.disabled) {
        trigger.focus();
      } else {
        inspectionHeading.current?.focus({ preventScroll: true });
        inspectionHeading.current?.scrollIntoView({ block: "start" });
      }
      returningFromInspectionTool.current = null;
    }
    if (tab === "evaluator") {
      evaluatorHeading.current?.focus({ preventScroll: true });
      evaluatorHeading.current?.scrollIntoView({ block: "start" });
    }
    if (tab === "distillation") {
      distillationHeading.current?.focus({ preventScroll: true });
      distillationHeading.current?.scrollIntoView({ block: "start" });
    }
    if (tab === "contrast") {
      contrastHeading.current?.focus({ preventScroll: true });
      contrastHeading.current?.scrollIntoView({ block: "start" });
    }
    if (tab === "plan") {
      planHeading.current?.focus({ preventScroll: true });
      planHeading.current?.scrollIntoView({ block: "start" });
    }
    if (tab === "graph") {
      const heading = graphHeading.current;
      heading?.focus({ preventScroll: true });
      heading?.closest(".semantic-graph-source")?.scrollIntoView({ block: "start" });
    }
  }, [tab]);
  const [repairDraft,setRepairDraft]=useState<NativeReviewRepairDraft|null>(null);
  const [catalogChoice,setCatalogChoice]=useState<CraftDefinition|null>(props.resumeProcedural?.pattern ?? props.resumeMeasured?.pattern ?? props.resumeStage?.pattern ?? props.resumeComponent?.pattern ?? null);
  const showingCraftSource = Boolean(catalogChoice && props.craftContext);
  const restoredCraftEditor = useRef<ProductionTool|null>(props.resumeStage ? "stage" : props.resumeComponent ? "component" : null);
  useLayoutEffect(() => {
    if (!showingCraftSource || tab === "procedural" || tab === "data" || tab === restoredCraftEditor.current) return;
    craftHeading.current?.focus({ preventScroll: true });
    craftHeading.current?.scrollIntoView({ block: "start" });
  }, [showingCraftSource, tab]);
  const backToCraft = () => {
    props.craftContext?.onReturn();
    setCatalogChoice(null);
    setTab("library");
  };
  const openCraft=(route:CraftRoute,definition:CraftDefinition,selection:CraftLibrarySelection)=>{
    restoredCraftEditor.current=null;
    setRepairDraft(null);setCatalogChoice(definition);
    props.onOpenCraft?.(route,definition,selection,craftAudioTarget(definition));
    if (route === "canvas" && !props.onOpenCraft) props.onOpenCanvas();
    if(route!=="audio" && route!=="canvas") setTab(route);
  };
  useEffect(()=>{
    if (props.timelineRequest?.scope===timelineSelectionScope(props.project) && props.timelineRequest.selection.kind==="camera"
      && props.timelineRequest.sceneId===props.scene?.id) { setTab("camera"); props.onTimelineRequestHandled?.(props.timelineRequest.nonce); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[props.timelineRequest?.nonce,props.project.id,props.project.generation,props.project.active_branch,props.scene?.id]);
  const returnToInspection = currentHandoff ? () => {
    returningFromInspectionTool.current = currentHandoff.tool;
    setRepairDraft(null);
    setInspectionHandoff(null);
    setTab("inspection");
  } : undefined;
  const selectTool = (next: ProductionTool) => {
    if (tab === "component" && next === "component") {
      componentHeading.current?.focus({preventScroll:true});
      componentHeading.current?.scrollIntoView({block:"start",inline:"nearest"});
    }
    if (tab === "patch" && next === "patch") patchHeading.current?.focus();
    if (tab === "patch" && next !== "patch") setRepairDraft(null);
    if (next === "library" && props.craftContext) { backToCraft(); return; }
    if (next === "source_board" && boardOrigin) { returnToBoard(); return; }
    if (next !== tab) {
      setCatalogChoice(null);
      setBoardOrigin(undefined);
      if (tab === "sources") props.onLeaveNativeSource?.();
      props.onAbandonCraft?.();
    }
    setTab(next);
  };
  useLayoutEffect(() => {
    const entry = props.projectToolEntry;
    if (!entry || entry.scope !== boardScope) return;
    if (tab !== entry.tool) {
      selectTool(entry.tool);
      return;
    }
    if (!props.restoredCraft) focusToolContent();
    props.onProjectToolOpened?.(entry);
  });

  const sceneOptions=useMemo(()=>props.project.scenes.map(scene=><option key={scene.id} value={scene.id}>{scene.name}</option>),[props.project.scenes]);
  return <section className="production-workspace production-tool-workspace" aria-label="Creative production workstation">
    <header className="production-workspace-header">
      <h1 ref={productionHeading} tabIndex={-1}>Production</h1>
      {props.onReturnToMedia && <Button className="button production-back-to-media" disabled={props.busy}
        onClick={props.onReturnToMedia}>Back to Media</Button>}
      <label className="production-scene-select">
        <span>Working scene</span>
        <select aria-label="Production working scene" value={props.scene?.id ?? ""} onChange={event => {
          setRepairDraft(null);
          props.onSelectScene(event.target.value);
        }}>
          <option value="" disabled>Select a scene</option>
          {sceneOptions}
        </select>
      </label>
    </header>
    <div className="production-tools-layout">
      <nav ref={navigation} className="production-tabs" aria-label="Production tools" onKeyDown={event => {
        // Arrow keys walk the visible rows; Home and End reach the ends.
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        const rows = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button")).filter(row => row.getClientRects().length);
        const index = rows.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1
          : Math.max(0, Math.min(rows.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)));
        event.preventDefault();
        rows[next]?.focus();
      }}>
        {productionToolGroups.map(group => {
          const open = group.id === selectedArea.id;
          return <div className="production-tool-area" key={group.id} data-open={open || undefined}>
            <button type="button" className="production-area-button" aria-controls={"production-area-" + group.id}
              aria-expanded={open} aria-labelledby={"production-area-title-" + group.id} aria-describedby={"production-area-purpose-" + group.id}
              onClick={() => { if (!open) selectTool(lastToolBySection.current.get(group.id) ?? group.tools[0][0]); }}>
              <span className="production-area-copy">
                <span className="production-area-title" id={"production-area-title-" + group.id}>{group.label}</span>
                <span className="production-area-purpose" id={"production-area-purpose-" + group.id}>{group.purpose}</span>
              </span>
              <DisclosureChevron />
            </button>
            <div className="production-tool-group" id={"production-area-" + group.id}
              role="group" aria-label={group.label} hidden={!open}>
              {group.tools.map(([key, label, purpose]) => (
                <button type="button" key={key} aria-current={tab === key ? "page" : undefined}
                  data-studio-tooltip={purpose} onClick={() => selectTool(key)}>{label}</button>
              ))}
            </div>
          </div>;
        })}
      </nav>
      <div className="production-tool-select">
        <label>
          <span>{productionNavigationCopy.tool}</span>
          <select aria-label={productionNavigationCopy.toolLabel} value={tab} aria-describedby={compactToolDescription}
            onChange={event => selectTool(event.target.value as ProductionTool)}>
            {productionToolGroups.map(group => <optgroup key={group.id} label={group.label}>
              {group.tools.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </optgroup>)}
          </select>
        </label>
        <p id={compactToolDescription} className="production-tool-purpose">{selectedPurpose}</p>
      </div>
      <div className="production-tool-content" ref={toolContent}>
        {tab !== "library" && catalogChoice && props.craftContext &&
          <CraftSourceBar context={{ ...props.craftContext, onReturn: backToCraft }} headingRef={craftHeading} />}
    {tab==="library"?<CraftLibraryWorkbench onOpen={openCraft} restored={props.restoredCraft} onRestored={props.onCraftRestored}/>:tab==="component"?<HeroWorkbench key={productionScope(props.project,{kind:"hero",sceneId:props.scene?.id ?? null})} {...props} catalogChoice={catalogChoice}
      headingRef={componentHeading} resume={props.resumeComponent} onResumed={props.onComponentResumed} showsCraftContext={showingCraftSource}
      onOpenCanvas={view=>props.onOpenComponentCanvas(view,catalogChoice)}/>:tab==="stage"?<ProductStageWorkbench {...props} commit={props.commitCamera} catalogChoice={catalogChoice}
      resume={props.resumeStage} onResumed={props.onStageResumed} showsCraftContext={showingCraftSource}
      onOpenCanvas={view=>props.onOpenStageCanvas(view,catalogChoice)}/>:tab==="camera"?<CameraReframeWorkbench {...props}/>:tab==="boundary"?<SceneBoundaryWorkbench key={JSON.stringify([props.project.id,props.project.generation,props.project.active_branch,props.scene?.id ?? null])} {...props}/>:tab==="graph"?<SemanticGraphWorkbench {...props} {...props.graphServices} headingRef={graphHeading} preferredKind={craftGraphKind(catalogChoice)}/>:tab==="plan"?<PlanWorkbench key={productionScope(props.project,{kind:"plan"})} {...props} headingRef={planHeading}/>:tab==="brand"?<BrandTasteWorkbench project={props.project} commit={props.commitCamera} busy={props.busy}/>:tab==="sources"?<SourcesWorkbench {...props} catalogChoice={catalogChoice}/>:tab==="captures"?<CaptureSourceWorkbench key={timelineSelectionScope(props.project)} project={props.project} commit={props.commitCamera} busy={props.busy}
      draft={props.captureDraft} onDraftChange={props.onCaptureDraftChange} returningFromMedia={props.returningFromCaptureMedia}
      onRestored={props.onCaptureResumed} desktopMode={props.desktopMode}
      onOpenMedia={props.onOpenCaptureMedia ? () => props.onOpenCaptureMedia?.(boardOrigin) : undefined}
      onReturnToBoard={boardOrigin ? returnToBoard : undefined}/>:tab==="source_board"?<CaptureBoardWorkbench {...props} commit={props.commitCamera} preferredMode={craftSourceBoardMode(catalogChoice)}
      onOpenCaptures={openCapturesFromBoard} restoreLauncher={restoreBoardLauncher.current}
      onRestored={()=>{restoreBoardLauncher.current=false;}}/>:tab==="generation"?<PaidGenerationWorkspace key={timelineSelectionScope(props.project)} project={props.project} scene={props.scene} busy={props.busy} commit={props.commit}
      resume={props.resumeGeneration} onResumed={props.onGenerationResumed} onOpenMedia={props.onOpenGenerationMedia}/>:tab==="identity"?<IdentityOriginWorkbench key={timelineSelectionScope(props.project)} project={props.project} commit={props.commit} busy={props.busy}
      resume={props.resumeIdentity} onResumed={props.onIdentityResumed} onOpenMedia={props.onOpenIdentityMedia}/>:tab==="data"?<MeasuredDataWorkbench project={props.project} scene={props.scene} busy={props.busy} commit={props.commitCamera}
      playhead={props.playhead} onSeek={props.onSeek} displayProfile={props.displayProfile}
      resume={props.resumeMeasured} onResumed={props.onMeasuredResumed} showsCraftContext={showingCraftSource}
      onOpenMedia={view => props.onOpenMeasuredMedia({...view, pattern:catalogChoice})}
      onOpenCanvas={(target,view) => props.onOpenMeasuredCanvas(target,{...view, pattern:catalogChoice})}/>:tab==="procedural"?<ProceduralFieldWorkbench project={props.project} scene={props.scene} commit={props.commitCamera} busy={props.busy}
      playhead={props.playhead} onSeek={props.onSeek} displayProfile={props.displayProfile} catalogChoice={catalogChoice}
      resume={props.resumeProcedural} onResumed={props.onProceduralResumed} showsCraftContext={showingCraftSource}
      onOpenCanvas={view => props.onOpenProceduralCanvas ? props.onOpenProceduralCanvas(view, catalogChoice) : props.onOpenCanvas()}/>:tab==="impact"?<RenderTailWorkbench project={props.project}/>:tab==="evaluator"?<CreativeEvaluatorWorkbench project={props.project} scene={props.scene} commit={props.commitCamera} busy={props.busy}
      headingRef={evaluatorHeading} onOpenCanvas={props.onOpenEvaluationCanvas ?? props.onOpenCanvas}
      resumeLauncher={props.resumeEvaluationLauncher} onResumed={props.onEvaluationResumed}/>:tab==="distillation"?<ComponentDistillationWorkbench project={props.project} headingRef={distillationHeading} commit={props.commitCamera}
      busy={props.busy} onSelectScene={props.onSelectScene} onOpenCanvas={props.onOpenCanvas} onOpenInstance={props.onOpenDistillationInstance}
      resumeInstanceId={props.resumeDistillationInstanceId} onResumed={props.onDistillationResumed}/>:tab==="contrast"?<NativeContrastWorkbench project={props.project} scene={props.scene} displayProfile={props.displayProfile}
      evidence={props.evidence} busy={props.busy} onOpenRender={props.onOpenRender} headingRef={contrastHeading}
      inspectionSource={currentHandoff?.tool === "contrast" ? currentHandoff.source : undefined} onReturnToInspection={returnToInspection}/>:tab==="inspection"?null:<CreativePatchWorkbench {...props} headingRef={patchHeading} commit={props.commitScoped}
      refreshProject={props.refreshScopedProject} repairDraft={repairDraft} onDismissRepair={()=>setRepairDraft(null)}
      onReturnToInspection={returnToInspection}/>}
        {(tab === "inspection" || currentHandoff) &&
          <NativeInspectionWorkbench key={timelineSelectionScope(props.project)} {...props} hidden={tab !== "inspection"}
            headingRef={inspectionHeading} repairTriggerRef={repairTrigger} contrastTriggerRef={contrastTrigger}
            onOpenRender={props.onOpenInspectionRender ?? props.onOpenRender} commit={props.commitCamera}
            onOpenContrast={source => {
              setInspectionHandoff({ scope: inspectionScope, tool: "contrast", source });
              setTab("contrast");
            }}
            onDraftRepair={draft => {
              setRepairDraft(draft);
              setInspectionHandoff({ scope: inspectionScope, tool: "patch" });
              setTab("patch");
            }}/>}
      </div>
    </div>
  </section>;
}
