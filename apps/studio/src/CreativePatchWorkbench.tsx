import { useEffect, useId, useMemo, useRef, useState, type Ref } from "react";
import { Check, Eye, Plus, Trash2 } from "./studioIcons";
import { observeScopedChangeReceipt, previewCreativePatch, previewScopedUndo } from "./api";
import { sameValue } from "./creativeProduction";
import type { CreativePatchRecord } from "./creativeUndo";
import { finishScopedSave, readScopedSaves, retainScopedSave, sameRetainedDraft, scopedSaveStorageChanged } from "./scopedChangeRecovery";
import type { ScopedSaveAttempt } from "./scopedChangeRecovery";
import SceneCompositionStudy from "./SceneCompositionStudy";
import ScopedPaintMotionEditor from "./ScopedPaintMotionEditor";
import CanvasArrangementControls from "./CanvasArrangementControls";
import { emptyArrangementSelection } from "./canvasArrangement";
import FocusTransferControls from "./FocusTransferControls";
import MaskWindowControls from "./MaskWindowControls";
import MeasuredComparisonControls from "./MeasuredComparisonControls";
import MeasuredSeriesRevealControls from "./MeasuredSeriesRevealControls";
import { formatBeatTime } from "./sceneBeatTiming";
import { scopedMotionIssue, scopedMotionRows, scopedStyleIssues } from "./scopedPaintMotion";
import { inheritedTextInk } from "./canvasInheritedInk";
import { lastFramingTime } from "./deliveryNavigation";
import { nativeRepairDraftIsCurrent } from "./nativeReviewRepair";
import type { NativeReviewRepairDraft } from "./nativeReviewRepair";
import {
  continueDraftManually, createScopedDraft, decodeScopedDraft, DRAFT_STORAGE_PREFIX, draftEditorDirty, draftEditorSourceAvailable,
  draftMotionInput, draftStyleInput, hydrateScopedDraft,
  draftPatch, draftTransformInput, draftTransformInvalidFields, encodeScopedDraft, keepCurrentDraftValue, queueDraftEdit, rebaseScopedDraft,
  removeDraftEdit, retainUnqueuedInputs, reviewedChangeWasCommitted, scopedDraftConflicts, scopedDraftHasWork, scopedDraftScope,
  scopedReviewKey, selectDraftNode, unqueuedInputCount, updateDraftArrangement, updateDraftMotionRangeInput, updateDraftTransformInput,
} from "./scopedChangeDraft";
import type { TimelineObjectTimingTarget } from "./timelineSelection";
import type { DraftEdit, ReviewedScopedChange, ScopedChangeDraft } from "./scopedChangeDraft";
import type { CanvasNode, DeliverableProfile, Project, Scene, ScopedMutationChange } from "./types";
import { seconds } from "./types";
import "./production-design.css";
import { Button, DisclosureChevron } from "./ui";

type Preview = Awaited<ReturnType<typeof previewCreativePatch>>;
type Review = ReviewedScopedChange & { preview: Preview };
interface Props {
  project: Project;
  scene: Scene | null;
  commit: (change: ScopedMutationChange, requestId: string) => Promise<Project>;
  refreshProject: (source: Project) => Promise<Project>;
  busy: boolean;
  playhead: number;
  onSeek: (time: number) => void;
  displayProfile: DeliverableProfile | null;
  repairDraft: NativeReviewRepairDraft | null;
  onDismissRepair: () => void;
  initialNodeId?: string | null;
  arrangementOpen?: boolean;
  historyOnly?: boolean;
  initialArrangementNodeIds?: string[];
  selectionRequest?: { nonce: number; nodeId: string; objectTiming?: TimelineObjectTimingTarget };
  assistantDraft?: ScopedChangeDraft;
  assistantReview?: "compact" | "wide";
  onAssistantDraftHandled?: () => void;
  onOpenReview?: (nodeId: string | null) => void;
  headingRef?: Ref<HTMLHeadingElement>;
  onReturnToInspection?: () => void;
}
const displayedNumber = (value: number) => String(Number(value.toFixed(3)));
const message = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

function canvasHistoryAction(record: CreativePatchRecord, records: CreativePatchRecord[]) {
  let original = record;
  let redo = false;
  while (original.reverts) {
    const prior = records.find(item => item.id === original.reverts);
    if (!prior || prior.source_revision >= original.source_revision) {
      return { action: "reversal", label: "Reversal of a Canvas change" };
    }
    original = prior;
    redo = !redo;
  }
  return { action: redo ? "redo" : "undo", label: original.rationale };
}

export default function CreativePatchWorkbench(props: Props) {
  // A project, restore generation, branch or scene never inherits another
  // scope's inputs or in-flight preview. Its own session draft can be restored.
  return <ScopedEditor key={scopedDraftScope(props.project, props.scene)} {...props}/>;
}

function ScopedEditor({ project, scene, commit, refreshProject, busy, playhead, onSeek, displayProfile, repairDraft, onDismissRepair, initialNodeId, arrangementOpen, historyOnly = false, initialArrangementNodeIds, selectionRequest, assistantDraft, assistantReview, onAssistantDraftHandled, onOpenReview, headingRef, onReturnToInspection }: Props) {
  const scope = scopedDraftScope(project, scene);
  const storageKey = DRAFT_STORAGE_PREFIX + scope;
  const desktop = "__TAURI_INTERNALS__" in window;
  const sceneId = scene?.id;
  const loadPendingSaves = () => {
    try {
      return { attempts: desktop && sceneId ? readScopedSaves(window.localStorage, scope, sceneId) : [], error: null };
    } catch (reason) {
      return { attempts: [], error: message(reason) };
    }
  };
  const [pendingSaves, setPendingSaves] = useState(loadPendingSaves);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [unconfirmedAtNewerRevision, setUnconfirmedAtNewerRevision] = useState<string | null>(null);
  const needsRecovery = pendingSaves.error !== null || pendingSaves.attempts.length > 0;
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (scopedSaveStorageChanged(event.key, scope)) setPendingSaves(loadPendingSaves());
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
    // The editor remounts when the project, branch, generation or scene changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);
  const freshDraft = () => selectDraftNode(createScopedDraft(project, scene),
    scene?.nodes.find(node => node.id === initialNodeId) ?? scene?.nodes[0]);
  const [recovery] = useState(() => {
    try {
      const raw = window.sessionStorage.getItem(storageKey);
      const saved = raw ? hydrateScopedDraft(decodeScopedDraft(raw, scope), project, scene)
        : pendingSaves.attempts[0]?.draft ?? freshDraft();
      let draft = saved;
      const selectionHeld = Boolean(initialArrangementNodeIds && (busy || needsRecovery || saved.nativeSource));
      if (initialArrangementNodeIds && !selectionHeld) {
        draft = updateDraftArrangement(saved, {
          action: (saved.arrangement ?? emptyArrangementSelection()).action,
          nodeIds: initialArrangementNodeIds,
        });
      }
      return { draft, blocked: false, error: null as string | null, selectionHeld };
    } catch {
      return { draft: freshDraft(), blocked: true, selectionHeld: Boolean(initialArrangementNodeIds),
        error: "The saved draft could not be restored. Its recovery copy has been left untouched; your project is unchanged." };
    }
  });
  const [draft, setDraft] = useState(recovery.draft);
  const [backupBlocked, setBackupBlocked] = useState(recovery.blocked);
  const [backupError, setBackupError] = useState(recovery.error);
  const [review, setReview] = useState<Review | null>(null);
  const [undoTarget, setUndoTarget] = useState<string | null>(null);
  const [enlargedSide, setEnlargedSide] = useState<"before" | "after">("after");
  const [comparisonExpanded, setComparisonExpanded] = useState(false);
  const [comparisonView, setComparisonView] = useState<"auto" | "saved" | "proposed" | "compare">("auto");
  const [pending, setPending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(recovery.selectionHeld
    ? "Resolve the current proposal or recovery before bringing in a new object selection."
    : null);
  const epoch = useRef(0);
  const inFlight = useRef(false);
  const nativeSource = draft.nativeSource;
  const sourceStale = nativeSource !== null && !nativeRepairDraftIsCurrent(project, scene, nativeSource, displayProfile?.id ?? null);
  const recipeStale = draft.recipeSource !== undefined && draft.recipeSource.revision !== project.revision;
  const draftStale = draft.baseRevision !== project.revision || sourceStale || recipeStale;
  const key = scopedReviewKey(project, scene, draft, undoTarget) + JSON.stringify(displayProfile?.id ?? null);
  const latest = useRef(key);
  latest.current = key;
  const activeReview = review?.key === key && (undoTarget !== null || !draftStale) ? review : null;
  const preview = activeReview?.preview ?? null;
  const comparisonRef = useRef<HTMLElement>(null);
  const historyHeading = useRef<HTMLHeadingElement>(null);
  const historyId = useId();
  useEffect(() => {
    const comparison = comparisonRef.current;
    if (!activeReview || !comparison) return;
    comparison.focus({ preventScroll: true });
    comparison.scrollIntoView({ block: "start" });
  }, [activeReview]);
  const node = scene?.nodes.find(item => item.id === draft.editor.nodeId);
  const lockedUi = busy || submitting || needsRecovery;
  const hasObjectSource = Boolean(node && draft.editor.source?.id === node.id);
  const hasTargetSource = hasObjectSource && draftEditorSourceAvailable(draft);
  const targetEditingDisabled = lockedUi || !hasTargetSource;
  const conflicts = scopedDraftConflicts(draft, scene);
  const invalidTransformFields = draftTransformInvalidFields(draft);
  const transformInputError = draft.editor.kind === "transform" && invalidTransformFields.length
    ? `Complete ${invalidTransformFields.join(", ")} with a finite number before adding this transform.` : null;
  const styleErrors = draft.editor.kind === "style" ? scopedStyleIssues(draftStyleInput(draft)) : {};
  const editorInputError = transformInputError ?? (draft.editor.kind === "style" && Object.keys(styleErrors).length
    ? Object.entries(styleErrors).map(([field, issue]) => field + ": " + issue).join(" ")
    : draft.editor.kind === "motion" ? scopedMotionIssue(draftMotionInput(draft), scene?.duration) : null);

  const invalidate = () => {
    epoch.current += 1;
    setReview(null);
    setComparisonExpanded(false);
    setEnlargedSide("after");
    setPending(false);
    setError(null);
  };
  const update = (next: ScopedChangeDraft) => {
    invalidate();
    setUndoTarget(null);
    setNotice(null);
    setDraft(next);
  };
  useEffect(() => {
    if (backupBlocked) return;
    try {
      if (scopedDraftHasWork(draft)) window.sessionStorage.setItem(storageKey, encodeScopedDraft(draft));
      else window.sessionStorage.removeItem(storageKey);
      setBackupError(null);
    } catch {
      setBackupError("This tab could not keep a recovery copy. Your draft is still open; keep this view open until you commit or discard it.");
    }
  }, [draft, storageKey, backupBlocked]);
  useEffect(() => {
    if (!needsRecovery) return;
    epoch.current += 1;
    setReview(null);
    setPending(false);
  }, [needsRecovery]);
  useEffect(() => () => { epoch.current += 1; }, []);
  useEffect(() => {
    epoch.current += 1;
    setReview(null);
    setPending(false);
    if (!needsRecovery && !scopedDraftHasWork(draft)) {
      setDraft(current=>{
        const next=selectDraftNode(createScopedDraft(project,scene),scene?.nodes.find(item=>item.id===current.editor.nodeId)??scene?.nodes[0]);
        return {...next,editor:{...next.editor,kind:current.editor.kind}};
      });
    }
    // A new revision invalidates a preview while preserving the operator's draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.revision, project.generation, project.id, project.active_branch, displayProfile?.id]);

  const incomingRepair = repairDraft && JSON.stringify(repairDraft) !== JSON.stringify(nativeSource) &&
    nativeRepairDraftIsCurrent(project, scene, repairDraft, displayProfile?.id ?? null) ? repairDraft : null;
  const beginRepair = (source: NativeReviewRepairDraft) => {
    let next = selectDraftNode(createScopedDraft(project, scene), scene?.nodes.find(item => item.id === source.targetNodeId));
    next = { ...next, baseRevision: source.revision, rationale: source.rationale, nativeSource: structuredClone(source),
      editor: { ...next.editor, kind: source.editKind } };
    update(next);
  };
  const handledSelection = useRef<number | null>(null);
  const [incomingRange, setIncomingRange] = useState<{ nodeId: string; nonce: number; target: TimelineObjectTimingTarget } | null>(null);
  const visibleRange = node?.id === incomingRange?.nodeId && draft.editor.kind === "motion" ? incomingRange : null;
  const proposedStart = visibleRange?.target.start;
  const timelineRangeBlocked = Boolean(proposedStart && (visibleRange?.target.revision !== project.revision ||
    draftStale || backupBlocked || lockedUi || nativeSource || !hasTargetSource ||
    (node && !sameValue(draftMotionInput(draft), scopedMotionRows(node.keyframes)))));
  const useTimelineRange = useRef<HTMLButtonElement>(null);
  const timelineRangeHint = useRef<HTMLElement>(null);
  useEffect(() => {
    if (proposedStart) (timelineRangeBlocked ? timelineRangeHint.current : useTimelineRange.current)?.focus();
  }, [visibleRange?.nonce, proposedStart, timelineRangeBlocked]);
  const revealTimelineRange = () => setIncomingRange(current => current ? {
    ...current, target: { ...current.target, start: undefined },
  } : null);
  useEffect(() => {
    if (lockedUi || !selectionRequest || handledSelection.current === selectionRequest.nonce) return;
    handledSelection.current = selectionRequest.nonce;
    const target = scene?.nodes.find(item=>item.id===selectionRequest.nodeId);
    if (!target) { setNotice("The requested animation object is unavailable in this scene."); return; }
    if (draft.nativeSource && draft.nativeSource.targetNodeId !== target.id) {
      setNotice("The current native-frame repair has a fixed target. Keep or finish it before editing another animation."); return;
    }
    try {
      const next=selectDraftNode(draft,target);
      update({...next,editor:{...next.editor,kind:"motion"}});
      setIncomingRange(selectionRequest.objectTiming ? {
        nodeId: target.id, nonce: selectionRequest.nonce, target: selectionRequest.objectTiming,
      } : null);
    } catch(reason) { setError(message(reason)); }
    // This is an explicit navigation request. Subsequent edits keep their local
    // selection and RAW inputs rather than replaying the request on each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[selectionRequest?.nonce,scope,lockedUi]);
  useEffect(() => {
    if (!lockedUi && incomingRepair && !scopedDraftHasWork(draft)) beginRepair(incomingRepair);
    // An explicit handoff initializes an empty draft. A different existing draft
    // requires the visible replace/keep choice below and survives ordinary refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingRepair && JSON.stringify(incomingRepair), lockedUi]);

  const assistantDraftCurrent = assistantDraft?.scope === scope && assistantDraft.baseRevision === project.revision;
  const acceptAssistantDraft = () => {
    if (!assistantDraft || !assistantDraftCurrent || backupBlocked || lockedUi) return;
    update(assistantDraft);
    onAssistantDraftHandled?.();
  };
  useEffect(() => {
    if (assistantDraftCurrent && !scopedDraftHasWork(draft)) acceptAssistantDraft();
    // Only the current handoff may initialize an empty draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assistantDraft, assistantDraftCurrent, backupBlocked, lockedUi]);

  const background = project.visual_language.palette.find(token => ["surface", "background"].includes(token.name.toLowerCase()))?.value ?? "#0F1216";
  const time = scene ? Math.max(0, Math.min(seconds(scene.duration), playhead - seconds(scene.start))) : 0;
  const resultNodes = useMemo(() => {
    if (!scene || !preview) return scene?.nodes ?? [];
    const updated = new Map(preview.after.map(item => [item.id, item]));
    return scene.nodes.map(item => updated.get(item.id) ?? item);
  }, [scene, preview]);
  const sourceUnchanged = nativeSource !== null && !draftEditorDirty(draft);
  const queue = () => {
    if (!hasTargetSource || !node || draftStale || sourceUnchanged || editorInputError || lockedUi || (nativeSource && node.id !== nativeSource.targetNodeId)) return;
    try { update(queueDraftEdit(draft)); }
    catch (reason) { setError(message(reason)); }
  };
  const selectTarget = (nodeId: string) => {
    setIncomingRange(null);
    try { update(selectDraftNode(draft, scene?.nodes.find(item => item.id === nodeId))); }
    catch (reason) { setError(message(reason)); }
  };
  const inspect = async () => {
    if (!scene || draftStale || !draft.edits.length || !draft.rationale.trim() || lockedUi || pending) return;
    setComparisonView("auto");
    invalidate();
    setUndoTarget(null);
    setPending(true);
    const requestEpoch = ++epoch.current;
    const requestKey = scopedReviewKey(project, scene, draft, null) + JSON.stringify(displayProfile?.id ?? null);
    const change: ScopedMutationChange = { type: "apply_creative_patch", patch: draftPatch(draft, scene.id) };
    try {
      const result = await previewCreativePatch(project, structuredClone(change.patch));
      if (requestEpoch !== epoch.current || requestKey !== latest.current) return;
      if (result.source_revision !== project.revision || result.scene_id !== scene.id) throw new Error("The preview belongs to a different source. Inspect the proposal again.");
      setReview({ key: requestKey, projectId: project.id, generation: project.generation, branchId: project.active_branch,
        revision: project.revision, change: structuredClone(change), preview: result });
    } catch (reason) {
      if (requestEpoch === epoch.current && requestKey === latest.current) setError(message(reason));
    } finally {
      if (requestEpoch === epoch.current && requestKey === latest.current) setPending(false);
    }
  };
  const reset = () => {
    update(createScopedDraft(project, scene));
    setBackupBlocked(false);
    onDismissRepair();
  };
  const rebase = () => {
    try {
      update(rebaseScopedDraft(draft, project, scene));
      setNotice("Draft kept on the current revision. Preview the proposal again before applying it.");
    } catch (reason) { setError(message(reason)); }
  };
  const records = (project.production_design?.patches ?? []).filter(record => record.scene_id === scene?.id);
  const inspectUndo = async (id: string) => {
    if (!scene || lockedUi || pending) return;
    invalidate();
    setUndoTarget(id);
    setPending(true);
    const epochAtRequest = epoch.current;
    const requestKey = scopedReviewKey(project, scene, draft, id) + JSON.stringify(displayProfile?.id ?? null);
    try {
      const result = await previewScopedUndo(project, scene.id, id);
      if (epoch.current !== epochAtRequest) return;
      if (result.source_revision !== project.revision || result.scene_id !== scene.id) throw new Error("The undo preview belongs to a different scene or revision.");
      setReview({ key: requestKey, projectId: project.id, generation: project.generation, branchId: project.active_branch,
        revision: project.revision, change: { type: "undo_creative_patch", patch_id: id }, preview: result });
    } catch (reason) {
      if (epoch.current === epochAtRequest) setError(message(reason));
    } finally {
      if (epoch.current === epochAtRequest) setPending(false);
    }
  };
  const settleDraft = (change: ScopedMutationChange, revision: number, savedScene: Scene, attempt?: ScopedSaveAttempt) => {
    const sameDraft = !attempt || (!backupBlocked && sameRetainedDraft(draft, attempt));
    if (sameDraft && change.type === "apply_creative_patch") {
      const savedProject = { ...project, revision };
      let next = retainUnqueuedInputs(draft, savedProject, savedScene);
      const keepDraft = scopedDraftHasWork(next);
      if (!keepDraft) {
        const selected = selectDraftNode(next, savedScene.nodes.find(item => item.id === draft.editor.nodeId) ?? savedScene.nodes[0]);
        next = { ...selected, editor: { ...selected.editor, kind: draft.editor.kind } };
      }
      if (attempt) {
        // Save the remaining inputs before clearing the durable pending slot.
        if (keepDraft) window.sessionStorage.setItem(storageKey, encodeScopedDraft(next));
        else window.sessionStorage.removeItem(storageKey);
      }
      update(next);
      if (!keepDraft) onDismissRepair();
    } else {
      invalidate();
      setUndoTarget(null);
    }
    if (attempt) finishScopedSave(window.localStorage, scope, attempt);
    setNotice("The original save is confirmed.");
  };
  const applyReviewed = async () => {
    if (!scene || !activeReview || lockedUi || pending || inFlight.current || activeReview.key !== latest.current) return;
    const exactReview = structuredClone(activeReview);
    const requestId = crypto.randomUUID();
    let attempt: ScopedSaveAttempt | undefined;
    if (desktop) {
      try {
        attempt = retainScopedSave(window.localStorage, scope, scene.id, requestId, exactReview.revision, draft,
          exactReview.change.type === "undo_creative_patch" ? exactReview.change.patch_id : null);
      } catch (reason) {
        setError(message(reason) + " No proposal was sent.");
        setPendingSaves(loadPendingSaves());
        return;
      }
      if (!sameValue(attempt.change, exactReview.change)) {
        try { finishScopedSave(window.localStorage, scope, attempt); }
        catch (reason) { setSaveMessage(message(reason)); }
        setError("The retained change differs from the reviewed proposal. Prepare a new preview.");
        setPendingSaves(loadPendingSaves());
        return;
      }
      setPendingSaves(loadPendingSaves());
    }
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    setSaveMessage(null);
    try {
      const saved = await commit(exactReview.change, requestId);
      const savedScene = saved.scenes.find(item => item.id === scene.id);
      if (!savedScene || !reviewedChangeWasCommitted(saved, exactReview)) {
        throw new Error("The original reply did not confirm the reviewed change.");
      }
      settleDraft(exactReview.change, saved.revision, savedScene, attempt);
      if (historyOnly) historyHeading.current?.focus();
    } catch (reason) {
      if (attempt) setSaveMessage(message(reason));
      else setError(message(reason));
    } finally {
      inFlight.current = false;
      setSubmitting(false);
      setPendingSaves(loadPendingSaves());
    }
  };

  const checkOriginalSave = async (attempt: ScopedSaveAttempt, keepOriginal = false) => {
    if (!scene || busy || inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true);
    setSaveMessage(null);
    setUnconfirmedAtNewerRevision(null);
    try {
      const observe = () => observeScopedChangeReceipt(project, scene.id, attempt.revision, attempt.requestId, attempt.change);
      let receipt = await observe();
      const saved = await refreshProject(project);
      if (saved.id !== project.id || saved.generation !== project.generation || saved.active_branch !== project.active_branch) {
        throw new Error("Open the original saved project and branch to finish recovery.");
      }
      // A newer project revision fences this original CAS. Read its receipt
      // again so an apply between the first read and that fence is still seen.
      if (!receipt && saved.revision > attempt.revision) receipt = await observe();
      if (receipt) {
        if (saved.revision < receipt.revision) throw new Error("Refresh the saved project before using the confirmed original receipt.");
        settleDraft(attempt.change, receipt.revision, receipt.scene, attempt);
      } else if (keepOriginal && saved.revision > attempt.revision) {
        finishScopedSave(window.localStorage, scope, attempt, true);
        invalidate();
        setUndoTarget(null);
        setNotice("The original save is retained. Review the changes on the newer saved revision.");
      } else {
        if (saved.revision > attempt.revision) setUnconfirmedAtNewerRevision(attempt.requestId);
        setSaveMessage("There is no verified receipt for this original save.");
      }
    } catch (reason) {
      setSaveMessage(message(reason));
    } finally {
      setPendingSaves(loadPendingSaves());
      inFlight.current = false;
      setSubmitting(false);
    }
  };
  const editSummary = (edit: { node_id: string; kind: string }) => `${scene?.nodes.find(item => item.id === edit.node_id)?.name ?? edit.node_id} / ${edit.kind}`;

  function comparisonFrame(side: "before" | "after", label: string) {
    if (!scene) return null;
    return <SceneCompositionStudy scene={scene} frameRate={displayProfile?.frame_rate}
      nodes={side === "after" ? resultNodes : undefined}
      cameraReframes={project.production_design?.camera_reframes} time={time} background={background}
      ink={inheritedTextInk(project.visual_language.palette)} textOverrides={displayProfile?.text_overrides}
      label={label} />;
  }

  const defaultComparison = assistantReview === "compact" ? "proposed" : "compare";
  const proposalFrames = comparisonView === "auto" ? defaultComparison : comparisonView;
  const shownFrames = assistantReview ? (preview ? proposalFrames : "saved") : "compare";
  const inspectedRecord = records.find(record => record.id === undoTarget);
  const undoAction = historyOnly && inspectedRecord ? canvasHistoryAction(inspectedRecord, records).action : "undo";
  const proposedLabel = undoTarget ? "Proposed " + undoAction : "Proposed";
  const comparison = scene && (
    <section ref={comparisonRef} tabIndex={-1} className="production-patch-comparison" aria-label="Scoped comparison"
      data-comparison-view={assistantReview ? shownFrames : undefined}>
      {assistantReview && <div className="assistant-comparison-heading">
        <p className="production-help">Editable source study at the shared playhead. Native frames are verified separately.</p>
        {preview && <div className="production-button-row" role="group" aria-label="Comparison view">
          <Button size="compact" className="button compact" aria-pressed={shownFrames === "saved"} onClick={() => setComparisonView("saved")}>Saved</Button>
          <Button size="compact" className="button compact" aria-pressed={shownFrames === "proposed"} onClick={() => setComparisonView("proposed")}>{proposedLabel}</Button>
          <Button size="compact" className="button compact" aria-pressed={shownFrames === "compare"} onClick={() => setComparisonView("compare")}>Compare</Button>
        </div>}
      </div>}
      <div className="production-compare-grid scoped-comparison-frames">
        {shownFrames !== "proposed" && <figure>
          <figcaption>Saved</figcaption>
          <div>{comparisonFrame("before", "Before scoped changes")}</div>
        </figure>}
        {shownFrames !== "saved" && <figure>
          <figcaption>{proposedLabel}</figcaption>
          <div>{comparisonFrame("after", "After scoped changes")}</div>
        </figure>}
      </div>
      <div className="production-transport">
        <span className="num">{time.toFixed(3)} s</span>
        <input aria-label="Comparison playhead" type="range" min={0}
          max={assistantReview ? lastFramingTime(seconds(scene.duration)) : seconds(scene.duration)}
          step={displayProfile ? 1 / seconds(displayProfile.frame_rate) : 1 / 30} value={time}
          onChange={event => onSeek(seconds(scene.start) + Number(event.target.value))}/>
      </div>
      {displayProfile && Object.keys(displayProfile.text_overrides).length > 0 &&
        <p className="production-help" role="status">Editorial text is shown for selected output profile {displayProfile.name}.
          Profile text overrides take precedence over the original Canvas node text. Revise the variant in Deliver to change this displayed copy.</p>}
      {preview && !assistantReview && <details className="production-diff-details scoped-enlarged-comparison" open={comparisonExpanded}
        onToggle={event => setComparisonExpanded(event.currentTarget.open)}>
        <summary><DisclosureChevron />Enlarge comparison</summary>
        {comparisonExpanded && <>
          <label className="production-field"><span>Frame</span>
            <select aria-label="Comparison frame" value={enlargedSide} onChange={event => setEnlargedSide(event.target.value === "before" ? "before" : "after")}>
              <option value="before">Saved</option>
              <option value="after">{undoTarget ? "Proposed undo" : "Proposed"}</option>
            </select>
          </label>
          {comparisonFrame(enlargedSide, enlargedSide === "after" ? "Expanded proposed composition" : "Expanded saved composition")}
        </>}
      </details>}
      {!assistantReview && <p className="production-help">Browser preview at the shared playhead. Review imported media and paint effects in native frames.</p>}
      {preview && <ul className="scoped-changed-values" aria-label="Before and after values">
        {preview.after.map((after, index) => {
          const before = preview.before[index];
          if (!before) return null;
          const values = [
            ["Text", before.text || "No text", after.text || "No text"],
            ["Position", displayedNumber(before.x) + ", " + displayedNumber(before.y), displayedNumber(after.x) + ", " + displayedNumber(after.y)],
            ["Size", displayedNumber(before.width) + " × " + displayedNumber(before.height), displayedNumber(after.width) + " × " + displayedNumber(after.height)],
            ["Rotation", displayedNumber(before.rotation_deg) + "°", displayedNumber(after.rotation_deg) + "°"],
            ["Opacity", displayedNumber(before.opacity), displayedNumber(after.opacity)],
            ["Fill", before.style.fill ?? "Inherited", after.style.fill ?? "Inherited"],
            ["Stroke", before.style.stroke ?? "No stroke", after.style.stroke ?? "No stroke"],
          ].filter(([, was, next]) => was !== next);
          return values.length === 0 ? null : <li key={after.id}>
            <strong>{after.name}</strong>
            <dl>{values.map(([field, was, next]) => <div key={field}>
              <dt>{field}</dt>
              <dd aria-label="Saved value">{assistantReview && <span className="scoped-value-label" aria-hidden="true">Saved</span>}{was}</dd>
              <dd aria-label="Proposed value">{assistantReview && <span className="scoped-value-label" aria-hidden="true">Proposed</span>}{next}</dd>
            </div>)}</dl>
          </li>;
        })}
      </ul>}
      {preview && <details className="production-diff-details">
        <summary><DisclosureChevron />Exact changed object values</summary>
        <pre>{JSON.stringify(preview.after.map((after, index) => ({
          object: after.name, before: preview.before[index] as CanvasNode, after,
        })), null, 2)}</pre>
      </details>}
    </section>
  );
  const reviewActions = (
    <div className="production-button-row">
      <button className="primary-button" disabled={!activeReview || lockedUi || pending} onClick={applyReviewed}>
        <Check size={14}/> {undoTarget ? `Apply ${undoAction} as new revision` : "Apply as one revision"}
      </button>
      {undoTarget && <button className="secondary-button" disabled={lockedUi} onClick={() => {
        invalidate();
        setUndoTarget(null);
        if (historyOnly) historyHeading.current?.focus();
      }}>{historyOnly ? "Back to change history" : "Back to proposal"}</button>}
      {activeReview && onOpenReview && <button type="button" className="secondary-button" disabled={lockedUi || pending}
        onClick={() => onOpenReview(activeReview.preview.after.length === 1 ? activeReview.preview.after[0].id : null)}>Review saved source</button>}
      {!historyOnly && <button className="secondary-button" disabled={lockedUi} onClick={reset}>Discard proposal</button>}
    </div>
  );

  const recoverySection = needsRecovery && (<section className="production-notice" aria-label="Original proposal save">
      <strong>Check the original save</strong>
      <span>Studio kept the submitted request. Check its saved receipt before another proposal or undo.</span>
      {pendingSaves.error && <p className="production-error" role="alert">{pendingSaves.error}</p>}
      {saveMessage && <p className="production-help" role="status">{saveMessage}</p>}
      {pendingSaves.attempts.map(attempt => <div className="production-button-row" key={attempt.requestId}>
        <span>{attempt.change.type === "undo_creative_patch" ? "Undo" : "Proposal"} from revision {attempt.revision}</span>
        <button type="button" className="secondary-button" disabled={busy || submitting} onClick={() => checkOriginalSave(attempt)}>Check original save</button>
        {unconfirmedAtNewerRevision === attempt.requestId && <button type="button" className="secondary-button"
          disabled={busy || submitting} onClick={() => checkOriginalSave(attempt, true)}>Keep original and review current</button>}
      </div>)}
    </section>);
  const historySection = (<section className={historyOnly ? "production-undo-history canvas-change-history" : "production-undo-history"}
    aria-label="Reversible scoped changes">
      <h3 ref={historyHeading} tabIndex={historyOnly ? -1 : undefined}>{historyOnly ? "Recent changes" : "Reversible scoped changes"}</h3>
      <p className="production-help">{historyOnly ? "Preview a saved change before undoing or redoing it."
        : "Undo and redo create new revisions and preserve unrelated edits. Inspecting an undo keeps your uncommitted proposal. The latest 64 changes are available within a four-megabyte window."}</p>
      {records.length === 0 ? <p className="production-help">No applied scoped changes in this scene yet.</p> : [...records].reverse().map(record => {
        const reverted = records.some(other => other.reverts === record.id);
        const { action, label } = historyOnly ? canvasHistoryAction(record, records)
          : { action: record.reverts ? "redo" : "undo", label: record.rationale };
        const rowId = historyId + "-" + record.id;
        return <article key={record.id}>
          <div id={rowId}><strong>{label}</strong>{historyOnly ? <span>Revision {record.source_revision + 1}{reverted ? " (reversed)" : ""}</span>
            : <span>Base r{record.source_revision}, {record.before.length} object{record.before.length === 1 ? "" : "s"}{reverted ? ", inverse recorded" : ""}</span>}</div>
          {(!historyOnly || !reverted) && <button className="secondary-button" disabled={lockedUi || pending || reverted}
            aria-describedby={rowId} onClick={() => inspectUndo(record.id)}>Preview {action}</button>}
        </article>;
      })}
    </section>);
  if (historyOnly) return <div className="production-patch">
    {recoverySection}
    {error && <p className="production-error" role="alert">{error}</p>}
    {notice && <p className="production-help" role="status">{notice}</p>}
    {pending && <p className="production-help" role="status">Preparing comparison…</p>}
    {activeReview && <>{comparison}{reviewActions}</>}
    {historySection}
  </div>;

  return <div className="production-patch">
    <div className="production-section-title">
      <Eye size={18} aria-hidden="true"/>
      <div><h2 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>Scoped changes</h2></div>
      {onReturnToInspection && <button type="button" className="secondary-button" onClick={onReturnToInspection}>
        Back to Native inspection
      </button>}
    </div>
    {scene && !assistantReview && <dl className="scoped-proposal-scope" aria-label="Proposal scope">
      <div><dt>Scene</dt><dd>{scene.name}</dd></div>
      <div><dt>Object</dt><dd>{node?.name ?? "Select an object"}</dd></div>
      <div><dt>Scene time</dt><dd>{time.toFixed(3)} s</dd></div>
      <div><dt>Saved revision</dt><dd>r{project.revision}</dd></div>
      {nativeSource && <div><dt>Source</dt><dd>Native inspection</dd></div>}
    </dl>}
    {recoverySection}
    {assistantDraft && (!assistantDraftCurrent || backupBlocked || scopedDraftHasWork(draft)) && <div className="production-notice" role="status">
      <strong>Agent proposal ({assistantDraft.edits.length} suggested edits)</strong>
      <span>{!assistantDraftCurrent ? "The saved revision changed. Export current context from Agent to request an updated proposal."
        : backupBlocked ? "Resolve the saved recovery copy before replacing it."
        : "An existing draft is open. Choose which proposal to review."}</span>
      <div className="production-button-row">
        {assistantDraftCurrent && !backupBlocked && <button type="button" className="secondary-button" disabled={lockedUi}
          onClick={acceptAssistantDraft}>Replace draft with Agent proposal</button>}
        <button type="button" className="secondary-button" disabled={lockedUi} onClick={onAssistantDraftHandled}>Keep current draft</button>
      </div>
    </div>}
    {recipeStale && <div className="production-notice" role="status">
      <strong>Generated recipe source changed.</strong>
      <span>Your original proposal remains retained. Discard it explicitly and restage the recipe on the current source; an object-only rebase cannot confirm the measured data or output clocks.</span>
    </div>}
    {incomingRepair && scopedDraftHasWork(draft) && <div className="production-notice" role="status">
      <strong>A new native-frame observation is ready.</strong><span>Your existing proposal is still here.</span>
      <div className="production-button-row"><button className="secondary-button" disabled={lockedUi} onClick={() => beginRepair(incomingRepair)}>Replace draft with frame repair</button>
        <button className="secondary-button" disabled={lockedUi} onClick={onDismissRepair}>Keep this draft</button></div>
    </div>}
    {nativeSource && <div className="production-notice" role="status"><strong>Native frame {nativeSource.frameIndex}, source r{nativeSource.revision}, uncommitted repair</strong>
      <span>PNG SHA-256 {nativeSource.frameSha256.slice(0, 16)}… (full digest retained in the rationale). This handoff is a manual observation, not source authenticity or a quality PASS. The target object is fixed for this draft; discard it to select another. Enter a replacement, preview the scoped diff, then explicitly commit.</span></div>}
    {!activeReview && scopedDraftHasWork(draft) && !needsRecovery && !draftStale && !backupError &&
      <p className="production-help" role="status">Draft kept in this tab. Preview it before applying.</p>}
    {backupError && <div className="production-error" role="alert">{backupError}{backupBlocked && <button className="secondary-button" disabled={lockedUi} onClick={reset}>Discard saved copy and current draft</button>}</div>}
    {notice && <p className="production-help" role="status">{notice}</p>}
    {draftStale && <div className="production-error" role="alert">{sourceStale
      ? "The native frame repair no longer matches the selected output profile, project revision or scene. Restore the original unchanged profile, re-inspect current native frames, or continue these inputs as a manual proposal."
      : `The project changed to revision ${project.revision}. Your proposal is kept and cannot commit against its old base.`}
      <div className="production-button-row">{!sourceStale && <button className="secondary-button" disabled={lockedUi || conflicts.length > 0 || !scene} onClick={rebase}>Review on current revision</button>}
        {sourceStale && <button className="secondary-button" disabled={lockedUi} onClick={() => {
          update(continueDraftManually(draft));
          setNotice("Your inputs are kept. The earlier frame is context only; resolve any conflicts and prepare a new editorial preview.");
        }}>Continue as a manual proposal</button>}
        <button className="secondary-button" disabled={lockedUi} onClick={reset}>Start a new scoped draft</button></div></div>}
    {draftStale && conflicts.length > 0 && <section aria-label="Proposal conflicts" className="production-patch-queue"><h3>Changed since this draft</h3>
      <p className="production-help">Keep the current value to remove only that proposed property. Other edits remain available for review.</p>
      {conflicts.map(conflict => <article key={conflict.nodeId + conflict.kind}>
        <strong>{conflict.label} / {conflict.kind}, {conflict.reason === "missing" ? "object unavailable" : conflict.reason === "structure" ? "object structure changed" : "value changed"}</strong>
        <details className="production-diff-details"><summary><DisclosureChevron />Compare original, current and proposed values</summary><pre>{JSON.stringify({ original: conflict.before, current: conflict.current, proposed: conflict.proposed }, null, 2)}</pre></details>
        <button className="secondary-button" disabled={lockedUi} onClick={() => update(keepCurrentDraftValue(draft, conflict, scene))}>Keep current {conflict.kind} for {conflict.label}</button>
      </article>)}</section>}
    {activeReview && <>{comparison}{reviewActions}</>}
    <CanvasArrangementControls draft={draft} project={project} scene={scene} disabled={lockedUi || !scene || nativeSource !== null}
      stale={draftStale} initiallyOpen={arrangementOpen} onChange={update}/>
    <FocusTransferControls key={"focus:"+scope} project={project} scene={scene} profile={displayProfile} draft={draft}
      disabled={lockedUi||draftStale||backupBlocked||nativeSource!==null} onChange={update}/>
    <MaskWindowControls key={"mask:"+scope} project={project} scene={scene} profile={displayProfile} draft={draft}
      disabled={lockedUi||draftStale||backupBlocked||nativeSource!==null} onChange={update}/>
    <MeasuredComparisonControls key={"measured:"+scope} project={project} scene={scene} draft={draft}
      disabled={lockedUi||draftStale||backupBlocked||nativeSource!==null} onChange={update}/>
    <MeasuredSeriesRevealControls key={"series:"+scope} project={project} scene={scene} profile={displayProfile} draft={draft}
      disabled={lockedUi||draftStale||backupBlocked||nativeSource!==null} onChange={update}/>
    <div className="production-plan-grid">
      <section className="production-patch-editor" aria-label="Scoped proposal editor">
        {proposedStart && <section ref={timelineRangeHint} tabIndex={-1} className="production-notice" aria-label="Animation range from Timeline">
          <strong>Animation range from Timeline</strong>
          <span>Proposed start {formatBeatTime(proposedStart)} s in this scene.</span>
          {timelineRangeBlocked && <span>Review the saved animation and keep or resolve its edited keys before using this range.</span>}
          <div className="production-button-row">
            <button type="button" className="secondary-button" onClick={revealTimelineRange}>Keep current range</button>
            <button ref={useTimelineRange} type="button" className="primary-button" disabled={timelineRangeBlocked} onClick={() => {
              update(updateDraftMotionRangeInput(draft, { mode: "move", start: formatBeatTime(proposedStart), end: "" }));
              revealTimelineRange();
            }}>Use proposed range</button>
          </div>
        </section>}
        {!hasTargetSource && <p className="production-help" role="status">{!scene
          ? "Select a working scene before editing an object."
          : draft.editor.nodeId && !node
            ? "This draft's object is unavailable. Its saved inputs and proposed edits are kept for conflict review."
            : !scene.nodes.length
              ? "This scene has no objects to edit. Add a component in Components or an object in Canvas, then return to Scoped changes."
              : "Choose a target object before editing. If a recovered draft has no original object values, discard the proposal to start a new draft."}</p>}
        <label className="production-field"><span>Target object</span><select aria-label="Patch target object" value={draft.editor.nodeId} disabled={lockedUi || draftStale || nativeSource !== null || !scene?.nodes.length}
          onChange={event => selectTarget(event.target.value)}>
          <option value="" disabled>Select an object</option>{!node && draft.editor.nodeId && <option value={draft.editor.nodeId}>Unavailable draft object</option>}
          {scene?.nodes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="production-field"><span>Edit</span><select aria-label="Patch edit kind" value={draft.editor.kind} disabled={lockedUi || !hasObjectSource}
          onChange={event => update({ ...draft, editor: { ...draft.editor, kind: event.target.value as DraftEdit["kind"] } })}><option value="text">Text only</option><option value="transform">Transform only</option>
            <option value="style">Style</option><option value="motion">Complete animation</option></select></label>
        {draft.editor.kind === "text" ? <label className="production-field"><span>Replacement text</span><textarea aria-label="Patch replacement text" rows={4} value={draft.editor.text} disabled={targetEditingDisabled}
          onChange={event => update({ ...draft, editor: { ...draft.editor, text: event.target.value } })}/></label>
          : draft.editor.kind === "transform" ? <div className="production-transform-grid">{(["x", "y", "width", "height", "rotation_deg", "opacity"] as const).map(field => <label className="production-field" key={field}><span>{field.replace("_deg", " (deg)")}</span>
            <input aria-label={`Patch ${field}`} type="text" inputMode="decimal" value={draftTransformInput(draft, field)} disabled={targetEditingDisabled}
              aria-invalid={invalidTransformFields.includes(field) || undefined}
              aria-describedby={invalidTransformFields.includes(field) ? "scoped-editor-error" : undefined}
              onChange={event => update(updateDraftTransformInput(draft, field, event.target.value))}/></label>)}</div>
          : <ScopedPaintMotionEditor duration={scene?.duration} draft={draft} disabled={targetEditingDisabled} onChange={update}
            timelineRange={visibleRange && !proposedStart ? { nonce: visibleRange.nonce, mode: visibleRange.target.operation } : undefined}/>}
        {editorInputError && <p className="production-error" role="status" id="scoped-editor-error">{editorInputError}</p>}
        <button className="secondary-button" disabled={!hasTargetSource || !node || draftStale || sourceUnchanged || editorInputError !== null || lockedUi || (nativeSource !== null && node.id !== nativeSource.targetNodeId)} onClick={queue}><Plus size={14}/> Add to proposal</button>
        <label className="production-field"><span>Visible reason for this change</span><textarea aria-label="Patch rationale" rows={3} placeholder="What is wrong, where is it visible, and why does this edit help?" value={draft.rationale} disabled={lockedUi}
          onChange={event => update({ ...draft, rationale: event.target.value })}/></label>
      </section>
      <section className="production-patch-queue" aria-label="Proposed edits"><h3>Proposed edits</h3>
        {unqueuedInputCount(draft) > 0 && <p className="production-help" role="status">{unqueuedInputCount(draft)} input{unqueuedInputCount(draft) === 1 ? " is" : "s are"} kept outside this proposal. Select an object or stage an arrangement to include those inputs; applying the queue keeps the remaining inputs.</p>}
        {draft.edits.length === 0 ? <p className="production-help">No edits queued. Selecting or typing does not change the project.</p>
          : draft.edits.map((edit, index) => <div key={edit.node_id + edit.kind}><span>{editSummary(edit)}</span><button className="icon-button" disabled={lockedUi} aria-label={"Remove proposed edit " + (index + 1)}
            onClick={() => update(removeDraftEdit(draft, edit.node_id, edit.kind))}><Trash2 size={14}/></button></div>)}
        <button className={activeReview ? "secondary-button" : "primary-button"} disabled={!scene || !draft.edits.length || !draft.rationale.trim() || draftStale || pending || lockedUi} onClick={inspect}><Eye size={14}/>{pending ? "Inspecting proposal…" : "Preview scoped changes"}</button>
        {error && <p className="production-error" role="alert">{error}</p>}
        {preview && <div className="production-patch-receipt"><strong>Editorial diff prepared</strong><p>{preview.before.length} object{preview.before.length === 1 ? "" : "s"}, full selected scene invalidated: {seconds(preview.dirty_start).toFixed(3)}–{seconds(preview.dirty_end).toFixed(3)} s.</p>
          <p>Prepared for revision {activeReview!.revision}. Changing the proposal requires a new preview.</p></div>}
      </section>
    </div>
    {!activeReview && <>{comparison}{reviewActions}</>}
    {historySection}
  </div>;
}
