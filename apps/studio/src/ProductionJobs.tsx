import { isOriginalMotionJob, localMotionWaitEnded, motionRenderWaits } from "./motionRenderWait";
import {
  ArrowLeft,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  Clock3,
  RefreshCw,
  Search,
  TriangleAlert,
} from "./studioIcons";
import { useEffect, useId, useRef, useState, type Ref } from "react";
import {
  closeOriginalMltProject, inspectMltCleanupInventory, productionJobs, productionJobsForMotionRender, productionJobsHistory,
  readNativeProductionAdmission, readOriginalNativeJobStatus, readSavedMotionJobCapture, recoverSavedMotionCapture, verifySavedMotionWait,
} from "./api";
import { createNativeAvReadGuard } from "./nativeAvAudioQc";
import { nativeFrameAtPlayhead } from "./nativeFrameSelection";
import { seconds } from "./types";
import type { SavedMotionCaptureHandoff, SavedMotionContinuationHint } from "./savedMotionCapture";
import { RECEIPT_RECHECK_MS, shouldAutoRecheckReceipts } from "./jobRefresh";
import { nativeRecoveryWarning } from "./nativeRecovery";
import { normalizeEditorSearch } from "./editorCommandSearch";
import type {
  MotionCanvasRenderEvidence,
  ProductionJobProjection,
  MltCleanupInventory,
  MltCloseDisposition,
  OwnerMotionStatusObservation,
  ProductionJobsHistoryCursor,
  ProductionJobsHistoryPage,
  ProductionJobState,
  Project,
} from "./types";
import { Button, DisclosureChevron } from "./ui";

const receiptStateLabelsEn: Record<ProductionJobState, string> = {
  queued: "Queued",
  running: "Running",
  cancel_requested: "Cancellation pending",
  succeeded: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
  outcome_unknown: "Outcome unknown",
};

function shortRef(value: string) {
  return value.length <= 24 ? value : value.slice(0, 21) + "…";
}

// A native job reference is only unique within its provider and Project stamp.
// Project id scopes the component's cached values; it is not part of the job DTO.
function productionJobKey(projectId: string, job: ProductionJobProjection) {
  return JSON.stringify([
    projectId, job.provider, job.generation, job.revision, job.job_ref,
  ]);
}

function providerLabel(provider: string) {
  if (provider === "driver:motion-canvas") return "Motion Canvas";
  if (provider === "driver:mlt-video") return "MLT";
  if (provider === "driver:hyperframes") return "HyperFrames";
  if (provider === "driver:manim-community") return "Manim";
  return provider.replace(/^driver:/, "");
}

const receiptTitleCopyEn = {
  render: (source: string) => source + " render",
  segment: (source: string) => source + " render segment",
  final_segment: (source: string) => source + " final segment",
  open: (title: string, reference: string) => "Open receipt for " + title + ". Reference " + reference,
  reference: "Job reference",
};

function receiptTitle(job: ProductionJobProjection, profileName?: string) {
  const kind = job.full_motion_render === "segment" || job.full_motion_render === "final_segment"
    ? job.full_motion_render : "render";
  return receiptTitleCopyEn[kind](profileName ?? providerLabel(job.provider));
}

function observedAt(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(date);
}

function observationLabel(job: ProductionJobProjection) {
  if (job.last_observation === "failed_known") return "Last query failed";
  if (job.last_observation === "outcome_unknown") return "Last outcome unknown";
  return "Observed";
}

function StateMark({ state }: { state: ProductionJobState }) {
  if (state === "succeeded") return <CircleCheck size={14} aria-hidden="true" />;
  if (state === "failed" || state === "outcome_unknown") {
    return <TriangleAlert size={14} aria-hidden="true" />;
  }
  if (state === "running" || state === "cancel_requested") {
    return <RefreshCw size={14} aria-hidden="true" />;
  }
  if (state === "queued") return <Clock3 size={14} aria-hidden="true" />;
  return <CircleDashed size={14} aria-hidden="true" />;
}

function canCloseMlt(job: ProductionJobProjection): boolean {
  return job.mlt_closure !== undefined && job.provider === "driver:mlt-video"
    && job.applicability === "current" && job.state === "succeeded" && job.result_available;
}

const mltCloseLabels: Record<MltCloseDisposition, string> = {
  closed: "Native project closed. The rendered media is retained.",
  confirmation_unavailable: "Broker confirmation was unavailable. Open the original Broker’s approval console before requesting closure.",
  refused: "The Broker declined the closure or the approval expired. The request is closed.",
  outcome_unknown: "Closure could not be confirmed. Reconcile the original request with the Broker before any further action.",
};

function canCheckOriginalStatus(job: ProductionJobProjection): boolean {
  return job.applicability === "current" && job.provider === "driver:motion-canvas"
    && (job.state === "outcome_unknown" || job.state === "cancel_requested"
      || (!!job.full_motion_render && (job.state === "queued" || job.state === "running")));
}

function canOpenOriginalPreview(job: ProductionJobProjection): boolean {
  return job.provider === "driver:motion-canvas" && job.applicability === "current"
    && job.state === "succeeded" && job.artifact_available && job.result_available
    && /:motion:(0|[1-9]\d?):render-start$/.test(job.root_request_id);
}

const originalProviderStatus: Record<OwnerMotionStatusObservation["provider_state"], string> = {
  unknown: "Original status unavailable",
  queued: "Render queued",
  starting: "Render starting",
  rendering: "Rendering",
  succeeded_unverified: "Provider reports render complete",
  failed_unverified: "Provider reports render failed",
  cancelled_unverified: "Provider reports render cancelled",
};

type OriginalReadResult =
  | { observation: OwnerMotionStatusObservation; error?: never }
  | { error: string; observation?: never };

const jobsScopeText = {
  all: "Show all jobs",
  profile: "Show profile jobs",
};

const savedRenderCopy = {
  progress: (completed: number, total: number) => completed + " of " + total + " segments verified.",
  help: "Check the saved render in Deliver before continuing the remaining segments.",
  open: "Open saved render in Deliver",
  segmentComplete: "Provider reports segment complete",
  segmentVerified: "Original segment verified.",
  unchecked: "Verify the original output to open it in Program.",
  verify: "Verify original output",
  verifying: "Verifying original output…",
  pending: "The original output is still pending. Try verification again shortly.",
} as const;

type PreviewReadIssue = { kind: "pending" | "error"; message: string };

export interface JobsReturnView {
  jobKey: string;
  launcher: "preview" | "profile" | "continuation";
  continuation?: SavedMotionCaptureHandoff;
  query: string;
  hybridShowsAll?: boolean;
  recent: { jobs: ProductionJobProjection[]; readAt: string | null; error: string | null };
  originalReads: Record<string, OriginalReadResult>;
  history: {
    jobs: ProductionJobProjection[];
    cursor: ProductionJobsHistoryCursor | null;
    complete: boolean;
    total: number;
    readAt: string | null;
    error: string | null;
  } | null;
}

function JobRow({
  job, open, onSelect, desktopMode, readingOriginal, originalReadUnavailable, originalRead, onReadOriginalStatus,
  onCloseMlt, closeBusy, closePending, closure,
  onOpenPreview, previewBusy, previewPending, previewIssue, continuation, onOpenContinuation, continuationButtonRef,
  focusPreviewMessage, previewButtonRef,
  sourceProfile, onOpenProfile, profileButtonRef, focusOnOpen, onOpenFocusHandled,
}: {
  job: ProductionJobProjection;
  open: boolean;
  onSelect: (open: boolean) => void;
  sourceProfile?: string;
  onOpenProfile?: () => void;
  profileButtonRef?: Ref<HTMLButtonElement>;
  desktopMode: boolean;
  focusOnOpen: boolean;
  onOpenFocusHandled: () => void;
  readingOriginal: boolean;
  originalReadUnavailable: boolean;
  originalRead?: OriginalReadResult;
  onReadOriginalStatus: (job: ProductionJobProjection, source: HTMLButtonElement) => void;
  onCloseMlt?: (job: ProductionJobProjection) => void;
  closeBusy: boolean;
  closePending: boolean;
  closure?: MltCloseDisposition;
  onOpenPreview: (job: ProductionJobProjection, verifyWait?: boolean) => void;
  previewBusy: boolean;
  previewPending: boolean;
  previewIssue?: PreviewReadIssue;
  continuation?: SavedMotionContinuationHint;
  onOpenContinuation?: () => void;
  continuationButtonRef?: Ref<HTMLButtonElement>;
  focusPreviewMessage?: boolean;
  previewButtonRef?: Ref<HTMLButtonElement>;
}) {
  const detailId = useId();
  const rowButton = useRef<HTMLButtonElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const statusButton = useRef<HTMLButtonElement>(null);
  const statusResult = useRef<HTMLDivElement>(null);
  const verificationStep = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const step = verificationStep.current;
    if (previewIssue && step?.contains(document.activeElement)) step.scrollIntoView({ block: "nearest" });
  }, [previewIssue]);
  const opening = useRef(false);
  useEffect(() => {
    if (open && (opening.current || focusOnOpen)) {
      opening.current = false;
      (focusOnOpen ? statusButton.current ?? detailHeading.current : detailHeading.current)?.focus();
      if (focusOnOpen) onOpenFocusHandled();
    }
  }, [open, focusOnOpen, onOpenFocusHandled]);
  useEffect(() => {
    if (originalRead && statusButton.current && document.activeElement === statusButton.current) {
      statusResult.current?.focus();
    }
  }, [originalRead]);
  const previewStatus = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusPreviewMessage) previewStatus.current?.focus();
  }, [focusPreviewMessage, continuation]);
  const progress = job.progress && (job.progress.total == null
    ? String(job.progress.completed) : job.progress.completed + " / " + job.progress.total);
  const checkOriginal = desktopMode && canCheckOriginalStatus(job);
  const title = receiptTitle(job, sourceProfile);
  const profile = sourceProfile ?? (job.source_profile_id ? "Profile " + shortRef(job.source_profile_id) : "Source profile unavailable");
  const observation = originalRead?.observation;
  const observedState = observation?.broker_observed && observation.provider_generation_matches_original_start
    ? observation.provider_state : "unknown";
  const localWait = localMotionWaitEnded(job);
  const canVerifyWait = checkOriginal && !!job.source_profile_id
    && (!!job.full_motion_render || localWait) && !continuation
    && observedState === "succeeded_unverified";
  const closeReceipt = () => {
    onSelect(false);
    rowButton.current?.focus();
  };

  return (
    <div className="jobs-ledger-row" role="row" data-open={open || undefined}>
      <div className="job-summary" role="cell">
        <button type="button" ref={rowButton} className="job-open-receipt"
          aria-label={receiptTitleCopyEn.open(title, job.job_ref)} aria-describedby={detailId + "-row-state"}
          aria-expanded={open} aria-controls={open ? detailId : undefined}
          onClick={() => { opening.current = !open; onSelect(!open); }}>
          <ChevronRight size={15} aria-hidden="true" />
          <span>
            <strong data-studio-tooltip={title}>{title}</strong>
            <small className="job-row-reference">
              <span className="job-compact-revision">r{job.revision}</span>
              <bdi data-studio-tooltip={job.job_ref}>{job.job_ref}</bdi>
            </small>
          </span>
        </button>
      </div>
      <div role="cell" className="job-row-state" id={detailId + "-row-state"}>
        <span className={"job-state job-state-" + job.state}><StateMark state={job.state} /><span>{receiptStateLabelsEn[job.state]}</span></span>
        {localWait && <small>Local wait ended</small>}
        {job.applicability === "stale" && <small>STALE</small>}
        {progress != null && <small>Progress {progress}</small>}
      </div>
      <div role="cell" className="job-row-source" data-studio-tooltip={profile}>
        <span className="job-revision">r{job.revision}</span><span>{profile}</span>
      </div>
      {open && <div role="cell" className="job-detail-cell">
        <section id={detailId} className="job-detail" aria-labelledby={detailId + "-title"}>
          <header className="job-detail-header">
            <h3 id={detailId + "-title"} ref={detailHeading} tabIndex={-1}>{title}</h3>
            <span className={"job-state job-state-" + job.state}><StateMark state={job.state} /><span>{receiptStateLabelsEn[job.state]}</span></span>
            <p>r{job.revision} <span>{profile}</span></p>
          </header>
          {job.cancellation_requested && job.state !== "cancelled" && <p>Cancellation is not confirmed.</p>}
          {localWait && <p id={detailId + "-local-wait"}>Studio stopped waiting. The original result is still unconfirmed.</p>}
          {checkOriginal && !continuation && <Button variant={canVerifyWait ? "secondary" : "primary"} ref={statusButton}
            className={canVerifyWait ? "button job-check-original" : "button button-primary job-check-original"}
            aria-describedby={localWait ? detailId + "-local-wait" : undefined}
            aria-label="Check original native job status" aria-busy={readingOriginal} aria-disabled={originalReadUnavailable || previewPending}
            onClick={event => onReadOriginalStatus(job, event.currentTarget)}>
            {readingOriginal ? "Reading original status…" : "Check original status"}
          </Button>}
          {originalRead && !continuation && <div ref={statusResult} tabIndex={-1} className="job-original-result"
            role={originalRead.error ? "alert" : "status"}
            aria-label={originalRead.error ? "Original native status read not confirmed" : "Original native job status observation"}>
            {originalRead.error ? <><strong>Original status unavailable</strong><p>{originalRead.error}</p></> : observation && <>
              <strong>{job.full_motion_render === "segment" && observedState === "succeeded_unverified"
                ? savedRenderCopy.segmentComplete : originalProviderStatus[observedState] ?? originalProviderStatus.unknown}</strong>
              {observedState === "succeeded_unverified" && <p>{canVerifyWait
                ? (job.full_motion_render === "segment" ? "Verify the finished segment to check what remains." : savedRenderCopy.unchecked)
                : "Results and media remain unverified."}</p>}
              {observedState === "unknown" && observation.diagnostic === "original_connection_changed" &&
                <p>Select the original Semwright connection to check this job.</p>}
            </>}
          </div>}
          {canVerifyWait && <div className="job-verification-step" ref={verificationStep}>
            <Button variant="primary" className="button button-primary job-check-original" ref={previewButtonRef}
              aria-disabled={previewBusy} aria-busy={previewPending}
              aria-describedby={previewIssue ? detailId + "-preview-issue" : undefined}
              onClick={() => { if (!previewBusy) onOpenPreview(job, true); }}>
              {job.full_motion_render === "segment"
                ? previewPending ? "Verifying segment…" : "Verify finished segment"
                : previewPending ? savedRenderCopy.verifying : savedRenderCopy.verify}
            </Button>
            {previewIssue && <p id={detailId + "-preview-issue"} className="job-verification-feedback"
              role={previewIssue.kind === "error" ? "alert" : "status"}>{previewIssue.message}</p>}
          </div>}
          {continuation && <>
            <div className="job-original-result" id={detailId + "-verified"} ref={previewStatus} tabIndex={-1} role="status">
              <strong>{savedRenderCopy.progress(continuation.completed_segments, continuation.segment_count)}</strong>
              <p>{savedRenderCopy.help}</p>
            </div>
            {onOpenContinuation && <Button variant="primary" ref={continuationButtonRef}
              className="button button-primary job-check-original" aria-describedby={detailId + "-verified"}
              onClick={onOpenContinuation}>{savedRenderCopy.open}</Button>}
          </>}
          <dl className="job-detail-facts">
            <div><dt>Provider</dt><dd>{providerLabel(job.provider)}</dd></div>
            <div><dt>Applicability</dt><dd>{job.applicability === "current" ? "Applies to open revision" : "Historical result"}</dd></div>
            <div><dt>{observationLabel(job)}</dt><dd>{observedAt(job.last_observed_at)}</dd></div>
            {progress != null && <div><dt>Progress</dt><dd>{progress}</dd></div>}
            <div><dt>Output</dt><dd>{continuation ? savedRenderCopy.segmentVerified : <>
              {job.result_available ? "Original result recorded. " : ""}
              {job.artifact_available ? "Artifact recorded. Bytes unchecked in this view."
                : job.result_available ? "No artifact recorded." : "No output recorded"}
            </>}</dd></div>
            <div><dt>Local observations</dt><dd>{job.local_observations}</dd></div>
            {job.provider_generation != null && <div><dt>Provider generation</dt><dd>{job.provider_generation}</dd></div>}
          </dl>
          <details className="job-identities"><summary><DisclosureChevron />Technical references</summary>
            <dl className="job-detail-facts">
              <div><dt>{receiptTitleCopyEn.reference}</dt><dd className="mono"><bdi>{job.job_ref}</bdi></dd></div>
              <div><dt>Provider ID</dt><dd className="mono">{job.provider}</dd></div>
              <div><dt>Project generation</dt><dd className="mono">{job.generation}</dd></div>
              {job.source_profile_id && <div><dt>Source profile ID</dt><dd className="mono">{job.source_profile_id}</dd></div>}
            </dl>
          </details>
          <div className="job-detail-actions">
            <Button size="compact" className="button compact" onClick={closeReceipt}><ArrowLeft size={14} aria-hidden="true" /> Back to receipts</Button>
            {onOpenProfile && <Button size="compact" className="button compact" ref={profileButtonRef}
              onClick={onOpenProfile}>Open source profile</Button>}
            {!continuation && desktopMode && canOpenOriginalPreview(job) && <Button size="compact" className="button compact"
              ref={previewButtonRef} aria-disabled={previewBusy} aria-busy={previewPending}
              onClick={() => { if (!previewBusy) onOpenPreview(job); }}>
              {previewPending ? "Verifying original preview…" : "Open original preview"}
            </Button>}
            {desktopMode && onCloseMlt && canCloseMlt(job) && <Button size="compact" className="button compact"
              disabled={closeBusy || (closure !== undefined && closure !== "confirmation_unavailable")}
              onClick={() => onCloseMlt(job)}>{closePending ? "Waiting for Broker…" : "Request MLT project closure"}</Button>}
          </div>
          {!canVerifyWait && previewIssue && <p className="job-secondary-state"
            role={previewIssue.kind === "error" ? "alert" : "status"}>{previewIssue.message}</p>}
          {closePending ? <p role="status" className="job-secondary-state">
            When prompted, answer in the original Semwright Broker approval console.
          </p> : closure && <p role="status" className="job-secondary-state">{mltCloseLabels[closure]}</p>}
        </section>
      </div>}
    </div>
  );
}
export default function ProductionJobsWorkspace({
  project,
  desktopMode,
  onOpenPreview,
  onOpenProfile,
  returnView,
  onReturnViewFocused,
  onReturnToDelivery,
  sourceProfileId,
  originalMotionRequestId,
}: {
  project: Project;
  desktopMode: boolean;
  onOpenPreview: (evidence: MotionCanvasRenderEvidence, sceneId: string, token: string, origin: JobsReturnView) => void;
  onOpenProfile: (profileId: string, origin: JobsReturnView) => void;
  returnView?: JobsReturnView;
  onReturnViewFocused?: () => void;
  onReturnToDelivery?: () => void;
  sourceProfileId?: string;
  originalMotionRequestId?: string;
}) {
  const historyKey = [project.id, project.generation, project.active_branch, project.revision].join(":");
  const initialView = useRef({ historyKey, returnView });
  const restoredView = initialView.current.historyKey === historyKey ? initialView.current.returnView : undefined;
  const [query, setQuery] = useState(restoredView?.query ?? "");
  const [selectedJobKey, setSelectedJobKey] = useState(restoredView?.jobKey ?? null);
  const sourceProfile = project.deliverables.find(profile => profile.id === sourceProfileId);
  const sourceScope = sourceProfile && JSON.stringify([historyKey, sourceProfile.id, originalMotionRequestId]);
  const [unfilteredScope, setUnfilteredScope] = useState(restoredView?.hybridShowsAll ? sourceScope : undefined);
  const filterByProfile = sourceProfile !== undefined && unfilteredScope !== sourceScope;
  const originalRenderProfileId = filterByProfile && originalMotionRequestId ? sourceProfile.id : undefined;
  const heading = useRef<HTMLHeadingElement>(null);
  const restoredButton = useRef<HTMLButtonElement>(null);
  const originalOpened = useRef(false);
  const [originalFocusKey, setOriginalFocusKey] = useState<string | null>(null);
  useEffect(() => {
    const launcher = restoredButton.current;
    if (launcher) {
      launcher.focus({ preventScroll: true });
      launcher.scrollIntoView({ block: "nearest", inline: "nearest" });
    } else {
      heading.current?.focus();
    }
    if (initialView.current.returnView) onReturnViewFocused?.();
  }, []);
  const [jobs, setJobs] = useState<ProductionJobProjection[]>(restoredView?.recent.jobs ?? []);
  const [loading, setLoading] = useState(desktopMode && !restoredView?.recent.readAt && !restoredView?.recent.error);
  const [refreshing, setRefreshing] = useState(false);
  const [lastReadAt, setLastReadAt] = useState<string | null>(restoredView?.recent.readAt ?? null);
  const [error, setError] = useState<string | null>(restoredView?.recent.error ?? null);
  const [mltInventory, setMltInventory] = useState<MltCleanupInventory | null>(null);
  const [mltInventoryBusy, setMltInventoryBusy] = useState(false);
  const [mltInventoryError, setMltInventoryError] = useState<string | null>(null);
  const activeMltClose = useRef<string | null>(null);
  const [closingJobKey, setClosingJobKey] = useState<string | null>(null);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [closures, setClosures] = useState<Record<string, MltCloseDisposition>>({});
  const activeOwnerRead = useRef<{ scope: string; jobKey: string } | null>(null);
  const [ownerReadBusy, setOwnerReadBusy] = useState<string | null>(null);
  const [ownerReadResults, setOwnerReadResults] = useState(restoredView?.originalReads ?? {});
  const [ownerReadAnnouncement, setOwnerReadAnnouncement] = useState("");
  const refreshRef = useRef<() => void>(() => {});
  const [historyOpen, setHistoryOpen] = useState(Boolean(restoredView?.history));
  const [historicalJobs, setHistoricalJobs] = useState<ProductionJobProjection[]>(restoredView?.history?.jobs ?? []);
  const [historicalCursor, setHistoricalCursor] = useState<ProductionJobsHistoryCursor | null>(restoredView?.history?.cursor ?? null);
  const [historicalComplete, setHistoricalComplete] = useState(restoredView?.history?.complete ?? false);
  const [historicalTotal, setHistoricalTotal] = useState(restoredView?.history?.total ?? 0);
  const [historicalReadAt, setHistoricalReadAt] = useState<string | null>(restoredView?.history?.readAt ?? null);
  const [historicalLoading, setHistoricalLoading] = useState(false);
  const [historicalError, setHistoricalError] = useState<string | null>(restoredView?.history?.error ?? null);
  const historyEpochRef = useRef(0);
  const previewGuard = useRef(createNativeAvReadGuard());
  const previewScope = previewGuard.current.viewKey(JSON.stringify([
    historyKey, desktopMode, selectedJobKey, query, filterByProfile, historyOpen,
  ]));
  const previewScopeRef = useRef(previewScope);
  previewScopeRef.current = previewScope;
  const activePreview = useRef<{ scope: string; jobKey: string } | null>(null);
  const [previewRead, setPreviewRead] = useState<{
    scope: string; jobKey: string; busy: boolean; issue?: PreviewReadIssue;
    continuation?: SavedMotionContinuationHint; focusMessage?: boolean;
  } | null>(() => restoredView?.continuation ? {
    scope: previewScope, jobKey: restoredView.jobKey, busy: false, continuation: restoredView.continuation.hint,
  } : null);
  const currentPreviewRead = previewRead?.scope === previewScope ? previewRead : null;
  useEffect(() => () => {
    if (activePreview.current) previewGuard.current.cancel(activePreview.current);
    activePreview.current = null;
  }, [previewScope]);
  const historyKeyRef = useRef(historyKey);
  historyKeyRef.current = historyKey;
  const historicalInFlight = useRef<{ key: string; epoch: number } | null>(null);
  const recentProjectKey = useRef(historyKey);
  // Survives React Strict Mode's effect cleanup/setup; it never caches a settled read.
  const pendingReadRef = useRef<{
    key: string;
    promise: Promise<ProductionJobProjection[]>;
  } | null>(null);

  useEffect(() => {
    let disposed = false;
    let inFlight = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let latestJobs = restoredView?.recent.jobs ?? [];
    const requestKey = JSON.stringify([historyKey, originalRenderProfileId, originalMotionRequestId]);

    function readOnce(): Promise<ProductionJobProjection[]> {
      const pending = pendingReadRef.current;
      if (pending?.key === requestKey) return pending.promise;
      const promise = originalRenderProfileId && originalMotionRequestId
        ? productionJobsForMotionRender(project, originalRenderProfileId, originalMotionRequestId)
        : productionJobs(project);
      pendingReadRef.current = { key: requestKey, promise };
      const release = () => {
        if (pendingReadRef.current?.promise === promise) pendingReadRef.current = null;
      };
      // Observe both settlements without creating an unhandled rejection.
      void promise.then(release, release);
      return promise;
    }

    function clearTimer() {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
    }

    function scheduleRead() {
      clearTimer();
      if (!disposed && shouldAutoRecheckReceipts(
        desktopMode, document.visibilityState === "visible", latestJobs,
      )) {
        timer = window.setTimeout(() => {
          timer = null;
          void readReceipts(false);
        }, RECEIPT_RECHECK_MS);
      }
    }

    async function readReceipts(initial: boolean) {
      if (disposed || inFlight) return;
      clearTimer();
      inFlight = true;
      if (!initial) setRefreshing(true);
      let succeeded = false;
      try {
        const next = await readOnce();
        if (disposed) return;
        latestJobs = next;
        setJobs(next);
        setLastReadAt(new Date().toISOString());
        setError(null);
        succeeded = true;
      } catch (reason) {
        if (!disposed) setError(reason instanceof Error ? reason.message : String(reason));
        // Preserve the last successful snapshot, but stop automatic rereads on failure.
      } finally {
        inFlight = false;
        if (!disposed) {
          setLoading(false);
          setRefreshing(false);
          if (succeeded) scheduleRead();
        }
      }
    }

    function onVisibilityChange() {
      if (document.visibilityState !== "visible") {
        clearTimer();
      } else if (shouldAutoRecheckReceipts(desktopMode, true, latestJobs)) {
        void readReceipts(false);
      }
    }

    // Invalidate rows from the previous project or revision before the new read.
    const projectChanged = recentProjectKey.current !== historyKey;
    recentProjectKey.current = historyKey;
    if (projectChanged) {
      historyEpochRef.current += 1;
      initialView.current.returnView = undefined;
      setHistoryOpen(false);
      setHistoricalJobs([]);
      setHistoricalCursor(null);
      setHistoricalComplete(false);
      setHistoricalTotal(0);
      setHistoricalReadAt(null);
      setHistoricalLoading(false);
      setHistoricalError(null);
    }
    if (!restoredView) {
      setJobs([]);
      setLastReadAt(null);
      setError(null);
    }
    setMltInventory(null);
    setMltInventoryBusy(false);
    setMltInventoryError(null);
    activeOwnerRead.current = null;
    setOwnerReadBusy(null);
    setOwnerReadResults(restoredView?.originalReads ?? {});
    setOwnerReadAnnouncement("");
    if (!restoredView) setSelectedJobKey(null);
    setLoading(desktopMode && !restoredView?.recent.readAt && !restoredView?.recent.error);
    setRefreshing(false);
    if (!desktopMode) return;
    refreshRef.current = () => { void readReceipts(false); };
    document.addEventListener("visibilitychange", onVisibilityChange);
    if (!restoredView?.recent.error) {
      if (restoredView?.recent.readAt) scheduleRead();
      else void readReceipts(true);
    }

    return () => {
      disposed = true;
      activeOwnerRead.current = null;
      clearTimer();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      refreshRef.current = () => {};
    };
  }, [historyKey, originalRenderProfileId, originalMotionRequestId, desktopMode, restoredView]);

  // A separate on-demand history view never triggers polling or driver
  // commands. Pages are stable only while both creative revision and the
  // independent production receipt watermark remain unchanged.
  async function readHistory(
    cursor: ProductionJobsHistoryCursor | null,
    epoch: number,
  ) {
    const existing = historicalInFlight.current;
    if (existing?.key === historyKey && existing.epoch === epoch) return;
    const token = { key: historyKey, epoch };
    historicalInFlight.current = token;
    setHistoricalLoading(true);
    setHistoricalError(null);
    try {
      const page: ProductionJobsHistoryPage = await productionJobsHistory(project, 16, cursor);
      if (historyKeyRef.current !== token.key || historyEpochRef.current !== epoch) return;
      if (cursor === null) {
        setHistoricalJobs(page.items);
        setHistoricalReadAt(new Date().toISOString());
      } else {
        // Refuse duplicate pages without mutating the canonical source.
        setHistoricalJobs((current) => {
          const seen = new Set(current.map((entry) => productionJobKey(project.id, entry)));
          const additional = page.items.filter((entry) => {
            const key = productionJobKey(project.id, entry);
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
          return [...current, ...additional];
        });
      }
      setHistoricalCursor(page.next);
      setHistoricalComplete(page.complete);
      setHistoricalTotal(page.total_jobs);
    } catch (reason) {
      if (historyKeyRef.current === token.key && historyEpochRef.current === epoch) {
        setHistoricalError(reason instanceof Error ? reason.message : String(reason));
      }
    } finally {
      if (historicalInFlight.current === token) historicalInFlight.current = null;
      if (historyKeyRef.current === token.key && historyEpochRef.current === epoch) {
        setHistoricalLoading(false);
      }
    }
  }

  function openHistory() {
    if (historyOpen) {
      historyEpochRef.current += 1;
      setHistoryOpen(false);
      return;
    }
    setHistoryOpen(true);
    restartHistory();
  }

  function restartHistory() {
    const epoch = ++historyEpochRef.current;
    setHistoricalJobs([]);
    setHistoricalCursor(null);
    setHistoricalComplete(false);
    setHistoricalTotal(0);
    setHistoricalReadAt(null);
    void readHistory(null, epoch);
  }

  // An explicit owner gesture issues one read-only Broker status request
  // for a locally acknowledged original job. It does not update durable
  // receipt projections or retry a native mutation.
  async function readOwnerOriginal(job: ProductionJobProjection, source: HTMLButtonElement) {
    if (!desktopMode || activeOwnerRead.current || !canCheckOriginalStatus(job)
      || job.generation !== project.generation || job.revision !== project.revision) return;
    const ticket = { scope: historyKey, jobKey: productionJobKey(project.id, job) };
    if (activePreview.current?.jobKey === ticket.jobKey) return;
    activeOwnerRead.current = ticket;
    setOwnerReadBusy(ticket.jobKey);
    setOwnerReadAnnouncement("");
    setOwnerReadResults(previous => {
      if (!(ticket.jobKey in previous)) return previous;
      const results = { ...previous };
      delete results[ticket.jobKey];
      return results;
    });
    let result: OriginalReadResult;
    try {
      const observation = await readOriginalNativeJobStatus(project, job.job_ref);
      if (observation.job_ref !== job.job_ref
        || observation.schema !== "motionwright.v01-owner-native-status/1"
        || observation.source_authority_checked !== true
        || observation.read_only !== true
        || observation.native_result_verified !== false
        || observation.output_bytes_verified !== false
        || observation.automatic_retry_permitted !== false) {
        throw new Error("Original source status returned untrusted evidence.");
      }
      result = { observation };
    } catch {
      result = { error: "Original read-only status was not confirmed. Reconnect to the original provider. The saved job status still applies." };
    }
    if (activeOwnerRead.current !== ticket || historyKeyRef.current !== ticket.scope) return;
    activeOwnerRead.current = null;
    setOwnerReadBusy(null);
    setOwnerReadResults(previous => ({ ...previous, [ticket.jobKey]: result }));
    if (document.activeElement !== source) {
      const status = result.observation?.broker_observed ? "Original provider status updated" : "Original status unavailable";
      setOwnerReadAnnouncement(`${status} for ${shortRef(job.job_ref)}.`);
    }
  }
  function closureFor(job: ProductionJobProjection): MltCloseDisposition | undefined {
    const local = closures[productionJobKey(project.id, job)];
    const retained = job.mlt_closure?.disposition ?? undefined;
    return local && local !== "confirmation_unavailable" ? local : retained ?? local;
  }

  async function requestMltClosure(job: ProductionJobProjection) {
    const disposition = closureFor(job);
    if (!desktopMode || historyOpen || !canCloseMlt(job) || activeMltClose.current
        || (disposition !== undefined && disposition !== "confirmation_unavailable")
        || job.generation !== project.generation || job.revision !== project.revision) return;
    const scoped = historyKey;
    const key = productionJobKey(project.id, job);
    activeMltClose.current = key;
    setClosingJobKey(key);
    setCloseError(null);
    try {
      const disposition = await closeOriginalMltProject(project, job.root_request_id);
      if (historyKeyRef.current !== scoped) return;
      setClosures(prior => ({ ...prior, [key]: disposition }));
    } catch (error) {
      if (historyKeyRef.current === scoped) {
        setCloseError(typeof error === "string" ? error : "Unable to request closure of the original MLT project.");
      }
    } finally {
      activeMltClose.current = null;
      setClosingJobKey(null);
    }
  }

  async function readMltInventory() {
    if (!desktopMode || mltInventoryBusy) return;
    const scoped = historyKey;
    setMltInventoryBusy(true);
    setMltInventoryError(null);
    setMltInventory(null);
    try {
      const report = await inspectMltCleanupInventory(project);
      if (historyKeyRef.current !== scoped) return;
      if (report.project_id !== project.id || report.generation !== project.generation
          || report.revision !== project.revision || !report.complete_source_receipt_snapshot
          || report.native_provider_liveness_verified !== false
          || report.foreground_cleanup_consent_obtained !== false
          || report.verified_native_project_cleanup !== false
          || report.automatic_destructive_cleanup_allowed !== false) {
        throw new Error("Unverified source receipt scope.");
      }
      setMltInventory(report);
    } catch {
      if (historyKeyRef.current === scoped) setMltInventoryError("MLT receipt inventory could not be verified.");
    } finally {
      if (historyKeyRef.current === scoped) setMltInventoryBusy(false);
    }
  }

  function rememberJobView(jobKey: string, launcher: JobsReturnView["launcher"]): JobsReturnView {
    return {
      jobKey, launcher, query, hybridShowsAll: Boolean(sourceScope && !filterByProfile),
      originalReads: ownerReadResults, recent: { jobs, readAt: lastReadAt, error },
      history: historyOpen ? {
        jobs: historicalJobs, cursor: historicalCursor, complete: historicalComplete,
        total: historicalTotal, readAt: historicalReadAt, error: historicalError,
      } : null,
    };
  }

  async function openOriginalPreview(job: ProductionJobProjection, verifyWait = false) {
    if (!desktopMode || activePreview.current || (!verifyWait && !canOpenOriginalPreview(job))
        || job.generation !== project.generation || job.revision !== project.revision) return;
    const jobKey = productionJobKey(project.id, job);
    if (verifyWait && activeOwnerRead.current?.jobKey === jobKey) return;
    const origin = rememberJobView(jobKey, "preview");
    const ticket = Object.assign(previewGuard.current.begin(previewScope), { jobKey });
    activePreview.current = ticket;
    const stillCurrent = () => previewGuard.current.isCurrent(ticket, previewScopeRef.current);
    const launcher = document.activeElement;
    setPreviewRead({ scope: previewScope, jobKey, busy: true });
    const clearWait = (profileId: string) => {
      const waitKey = JSON.stringify([project.id, project.generation, project.active_branch, project.revision, profileId]);
      const wait = motionRenderWaits.read(waitKey);
      if (!wait || !isOriginalMotionJob(project, profileId, wait.requestId, job)) return false;
      motionRenderWaits.save(waitKey, null);
      return true;
    };
    const verifyOriginal = async () => {
      const verified = await verifySavedMotionWait(project, job);
      if (verified && "completed_segments" in verified) {
        if (stillCurrent() && job.source_profile_id) {
          clearWait(job.source_profile_id);
          setPreviewRead({
            scope: previewScope, jobKey, busy: false,
            continuation: verified,
            focusMessage: launcher === document.activeElement,
          });
          refreshRef.current();
        }
        return null;
      }
      return { deliverable_id: job.source_profile_id, capture: verified };
    };
    try {
      const inventory = verifyWait
        ? await verifyOriginal()
        : await readSavedMotionJobCapture(project, job).catch(async cause => {
          if (!stillCurrent() || !job.source_profile_id) throw cause;
          const pending = (await readNativeProductionAdmission(project)).blocked;
          if (!stillCurrent() || !pending?.original_motion_request_id
            || pending.deliverable_id !== job.source_profile_id
            || !isOriginalMotionJob(project, job.source_profile_id, pending.original_motion_request_id, job)) throw cause;
          return verifyOriginal();
        });
      if (!inventory || !stillCurrent()) return;
      if (verifyWait && !inventory.capture) {
        setPreviewRead({ scope: previewScope, jobKey, busy: false,
          issue: { kind: "pending", message: savedRenderCopy.pending } });
        return;
      }
      if (!inventory.capture || !inventory.deliverable_id) throw new Error("The original job has no complete saved preview yet.");
      if (job.source_profile_id && inventory.deliverable_id !== job.source_profile_id) {
        throw new Error("The original preview has a different saved profile.");
      }
      const evidence = await recoverSavedMotionCapture(project, inventory.deliverable_id, inventory.capture, () => {
        if (!stillCurrent()) throw new Error("The preview source changed.");
      });
      if (!stillCurrent()) return;
      const matches = evidence.segments.filter(segment => segment.job_ref === job.job_ref);
      const segment = matches[0];
      const profile = project.deliverables.find(item => item.id === evidence.deliverable_id) ?? null;
      const scene = project.scenes.find(item => item.id === segment?.scene_ids[0]);
      const frame = scene && nativeFrameAtPlayhead(project, scene, profile, evidence, seconds(scene.start));
      if (matches.length !== 1 || !scene || !frame || frame.segmentId !== segment.segment_id) {
        throw new Error("The recovered preview does not match the original job.");
      }
      if (clearWait(inventory.deliverable_id)) refreshRef.current();
      setPreviewRead(null);
      onOpenPreview(evidence, scene.id, frame.token, origin);
    } catch (reason) {
      if (stillCurrent()) {
        const error = reason instanceof Error ? reason.message
          : typeof reason === "string" ? reason : "The original preview is unavailable.";
        setPreviewRead({ scope: previewScope, jobKey, busy: false, issue: { kind: "error", message: error } });
      }
    } finally {
      previewGuard.current.cancel(ticket);
      if (activePreview.current === ticket) activePreview.current = null;
    }
  }

  const sourceProfileFor = (job: ProductionJobProjection) => {
    if (job.applicability !== "current" || job.generation !== project.generation || job.revision !== project.revision) return;
    return project.deliverables.find(profile => profile.id === job.source_profile_id);
  };
  const receipts = historyOpen ? historicalJobs : jobs;
  const profileReceipts = filterByProfile ? receipts.filter(job => originalMotionRequestId
    ? isOriginalMotionJob(project, sourceProfile.id, originalMotionRequestId, job)
    : job.source_profile_id === sourceProfile.id && job.generation === project.generation
      && job.revision === project.revision && job.applicability === "current") : receipts;
  useEffect(() => {
    if (!originalMotionRequestId || !filterByProfile || originalOpened.current || restoredView || selectedJobKey) return;
    const reconcilable = profileReceipts.filter(canCheckOriginalStatus);
    const original = reconcilable.length === 1 ? reconcilable[0] : profileReceipts.length === 1 ? profileReceipts[0] : null;
    if (!original) return;
    originalOpened.current = true;
    const key = productionJobKey(project.id, original);
    if (document.activeElement === heading.current) setOriginalFocusKey(key);
    setSelectedJobKey(key);
  }, [filterByProfile, originalMotionRequestId, profileReceipts, project.id, restoredView, selectedJobKey]);
  const terms = normalizeEditorSearch(query).trim().split(/\s+/).filter(Boolean);
  const visibleJobs = terms.length === 0 ? profileReceipts : profileReceipts.filter(job => {
    const profileName = sourceProfileFor(job)?.name;
    const text = normalizeEditorSearch([receiptTitle(job, profileName), job.job_ref, providerLabel(job.provider), job.provider,
      receiptStateLabelsEn[job.state], job.state.replaceAll("_", " "), "r" + job.revision, job.applicability].join(" "));
    return terms.every(term => text.includes(term));
  });
  const recovery = nativeRecoveryWarning(project, profileReceipts);
  const localWaits = profileReceipts.filter(job => localMotionWaitEnded(job)
    && job.applicability === "current" && job.generation === project.generation && job.revision === project.revision);
  const onlyLocalWaits = recovery?.code === "ORIGINAL_JOB_OUTCOME_UNKNOWN"
    && localWaits.length > 0 && localWaits.length === recovery.affectedJobs;
  const uniqueWait = desktopMode && localWaits.length === 1 && !(filterByProfile && originalMotionRequestId)
    ? localWaits[0] : null;
  const reviewOriginalWait = (job: ProductionJobProjection) => {
    const key = productionJobKey(project.id, job);
    setQuery("");
    setSelectedJobKey(key);
    setOriginalFocusKey(key);
  };
  const waitingForFirstPage = historyOpen ? historicalLoading && historicalJobs.length === 0 : loading;
  const receiptListUnavailable = Boolean((historyOpen ? historicalError : error) && visibleJobs.length === 0);

  return (
    <section className="jobs-workspace" aria-label="Production jobs">
      <header className="workspace-heading jobs-heading">
        <div>
          <h2 ref={heading} tabIndex={-1}>{filterByProfile
            ? originalMotionRequestId ? "Original render jobs" : sourceProfile.name : "Production jobs"}</h2>
          {filterByProfile && <p className="jobs-profile-context">{originalMotionRequestId
            ? sourceProfile.name + " at r" + project.revision : "Production jobs at r" + project.revision}</p>}
        </div>
        <div className="jobs-heading-actions">
          {onReturnToDelivery && (
            <Button size="compact" className="button compact" onClick={onReturnToDelivery}>
              <ArrowLeft size={13} aria-hidden="true" /> {originalMotionRequestId ? "Back to Render" : "Back to hybrid master"}
            </Button>
          )}
          {sourceProfile && <Button size="compact" className="button compact" onClick={() => {
            if (originalMotionRequestId) {
              // A receipt snapshot restored after returning from Deliver only
              // belongs to the scope that was active when it was read.
              initialView.current.returnView = undefined;
              if (!filterByProfile && historyOpen) {
                historyEpochRef.current += 1;
                setHistoryOpen(false);
              }
            }
            setUnfilteredScope(filterByProfile ? sourceScope : undefined);
            heading.current?.focus();
          }}>{filterByProfile ? jobsScopeText.all : originalMotionRequestId ? "Show original render jobs" : jobsScopeText.profile}</Button>}
          {desktopMode && !receiptListUnavailable && <span className="count-label" aria-live="polite">
            {historyOpen
              ? historicalLoading && historicalJobs.length === 0
                ? "Reading history…"
                : filterByProfile ? `${profileReceipts.length} matching jobs in loaded history` : historicalJobs.length + " / " + historicalTotal + " historical jobs"
              : loading ? "Reading receipts…" : profileReceipts.length + (profileReceipts.length === 1 ? " job" : " jobs")}
          </span>}
          {desktopMode && lastReadAt && <span className="jobs-read-at">Last refresh {observedAt(lastReadAt)}</span>}
          <Button size="compact"
            className="button compact"
            aria-label={historyOpen ? "Back to recent jobs" : "Browse full production history"}
            disabled={!desktopMode}
            data-studio-tooltip={historyOpen
              ? "Show recent jobs."
              : "Open a saved snapshot of production job receipts."}
            onClick={openHistory}
          >
            {historyOpen ? "Recent jobs" : "Full history"}
          </Button>
          <Button size="compact" className="button compact"
            aria-label="Inspect MLT receipt inventory"
            disabled={!desktopMode || mltInventoryBusy}
            onClick={() => { void readMltInventory(); }}>
            {mltInventoryBusy ? "Inspecting…" : "MLT inventory"}
          </Button>
          <Button
            variant={!historyOpen && receiptListUnavailable ? "primary" : "secondary"}
            size="compact"
            className={"button compact" + (!historyOpen && receiptListUnavailable ? " button-primary" : "")}
            aria-label="Refresh production receipts"
            disabled={!desktopMode}
            aria-disabled={loading || refreshing || undefined}
            data-studio-tooltip={desktopMode
              ? "Read locally saved production receipts."
              : "Native receipt storage requires the desktop runtime."}
            onClick={() => { if (!loading && !refreshing) refreshRef.current(); }}
          >
            <RefreshCw size={13} aria-hidden="true" />
            {refreshing ? "Reading…" : "Refresh receipts"}
          </Button>
        </div>
      </header>

      {mltInventoryError && (
        <div className="jobs-inline-error" role="alert" aria-label="MLT inventory unavailable">
          <TriangleAlert size={15} aria-hidden="true" />
          <span>{mltInventoryError}</span>
        </div>
      )}
      {mltInventory && (
        <div role="region" aria-label="Native MLT inventory" className="jobs-history-banner">
          <div>
            <strong>MLT receipt inventory</strong>
            <span>{mltInventory.confirmed_native_creations_current_revision} current creations</span>
            <span>{mltInventory.confirmed_native_creations_historical} historical creations</span>
            <span>Native cleanup remains unverified.</span>
          </div>
        </div>
      )}
      {recovery && (
        <div className="jobs-inline-error" data-local-wait={onlyLocalWaits || undefined}
          role="alert" aria-label="Unconfirmed native render recovery">
          <TriangleAlert size={15} aria-hidden="true" />
          <div>
            <strong>{onlyLocalWaits
              ? localWaits.length === 1 ? "Studio stopped waiting for this render" : "Studio stopped waiting for these renders"
              : recovery.code === "ORIGINAL_JOB_OUTCOME_UNKNOWN"
                ? "Original native render outcome is unknown" : "Native cancellation has not been confirmed"}</strong>
            {onlyLocalWaits ? (
              <span>{localWaits.length === 1 ? "The original result is still unconfirmed." : "The original results are still unconfirmed."}</span>
            ) : filterByProfile && originalMotionRequestId ? (
              <span>Check the original job before starting another render.</span>
            ) : <>
              <span>{recovery.affectedJobs} current-revision native job
                {recovery.affectedJobs === 1 ? "" : "s"} need owner reconciliation.</span>
              <span>Do not automatically start a replacement render. Verify the original result and its media. If the original provider is unavailable, leave the original result UNKNOWN.</span>
            </>}
            {uniqueWait && <Button size="compact" className="button compact job-review-wait"
              onClick={() => reviewOriginalWait(uniqueWait)}>Review original wait</Button>}
          </div>
        </div>
      )}
      {closeError && <div className="jobs-inline-error" role="alert">{closeError}</div>}
      <div className="sr-only" role="status" aria-live="polite">{ownerReadAnnouncement}</div>
      {historyOpen && (
        <div className="jobs-history-banner" role="region" aria-label="Historical production snapshot">
          <div>
            <strong>Read-only historical snapshot</strong>
            <span>Restart history to include newer receipts.</span>
            {historicalReadAt && <span>Snapshot read {observedAt(historicalReadAt)}</span>}
          </div>
          <Button variant={receiptListUnavailable ? "primary" : "secondary"} size="compact"
            className={"button compact" + (receiptListUnavailable ? " button-primary" : "")}
            aria-disabled={historicalLoading || undefined}
            onClick={() => { if (!historicalLoading) restartHistory(); }}>Restart history</Button>
        </div>
      )}
      {historyOpen && historicalError && (
        <div className="jobs-inline-error" role="alert">
          <TriangleAlert size={15} aria-hidden="true" />
          <div>
            <strong>{historicalReadAt ? "Historical receipt snapshot could not be continued."
              : "Production history could not be read."}</strong>
            <span>{historicalError}</span>
            <span>{historicalReadAt ? "Existing rows belong to the earlier snapshot; restart to check the latest receipts."
              : "Select Restart history to try again."}</span>
          </div>
        </div>
      )}

      {!historyOpen && error && (
        <div className="jobs-inline-error" role="alert">
          <TriangleAlert size={15} aria-hidden="true" />
          <div>
            <strong>Job receipts could not be read.</strong>
            <span>{error}</span>
            <span>{lastReadAt && visibleJobs.length > 0 ? "Last successful local receipt snapshot is still shown; it may be out of date."
              : "Select Refresh receipts to try again."}</span>
          </div>
        </div>
      )}

      {(receipts.length > 0 || query !== "") && <div className="jobs-search workspace-filter-row">
        <label><Search size={15} aria-hidden="true" />
          <input type="search" aria-label="Find production jobs" placeholder="Find jobs" value={query}
            onChange={event => setQuery(event.target.value)} />
        </label>
      </div>}
      {!desktopMode ? <div className="jobs-empty">
        <CircleDashed size={20} aria-hidden="true" />
        <strong>Saved job receipts</strong>
        <span>Open Studio desktop to view saved job receipts.</span>
      </div> : receiptListUnavailable ? null : !waitingForFirstPage && filterByProfile && profileReceipts.length === 0 ? (
        <div className="jobs-empty" role="status">
          <strong>{originalMotionRequestId ? "No jobs for this render in the loaded receipts."
            : historyOpen ? "No matching receipts in the loaded history." : "No matching receipts in recent jobs."}</strong>
          {historyOpen && historicalCursor && <span>Load older jobs to search more receipts.</span>}
        </div>
      ) : !waitingForFirstPage && receipts.length > 0 && visibleJobs.length === 0 ? (
        <div className="jobs-empty" role="status">
          <strong>No matching jobs in the loaded receipts.</strong>
          {historyOpen && historicalCursor && <span>Load older jobs to search more receipts.</span>}
        </div>
      ) : !waitingForFirstPage && receipts.length === 0 ? (
        <div className="jobs-empty">
          <CircleDashed size={20} aria-hidden="true" />
          <strong>{historyOpen ? "No historical production jobs in this snapshot." :
            "No render receipts yet."}</strong>
          {!historyOpen && <span>Render jobs appear here once Studio records a receipt.</span>}
        </div>
      ) : (
        <div className="jobs-ledger-scroll">
          <div className="jobs-ledger" role="table"
            aria-label={historyOpen ? "Historical production job receipts" : "Canonical production job receipts"}>
            <div className="jobs-ledger-row jobs-ledger-head" role="row">
              <span role="columnheader">Job</span>
              <span role="columnheader">Status</span>
              <span role="columnheader" className="job-row-source">Source</span>
              <span role="columnheader" className="sr-only">Receipt details</span>
            </div>
            {visibleJobs.map(job => {
              const jobKey = productionJobKey(project.id, job);
              const profile = sourceProfileFor(job);
              const restoredLauncher = restoredView?.jobKey === jobKey ? restoredView.launcher : null;
              const preview = currentPreviewRead?.jobKey === jobKey ? currentPreviewRead : null;
              const savedRender = preview?.continuation;
              return <JobRow key={jobKey} job={job} open={selectedJobKey === jobKey}
                onSelect={open => {
                  originalOpened.current = true;
                  setOriginalFocusKey(null);
                  setSelectedJobKey(open ? jobKey : null);
                }}
                focusOnOpen={originalFocusKey === jobKey} onOpenFocusHandled={() => setOriginalFocusKey(null)}
                desktopMode={desktopMode} readingOriginal={ownerReadBusy === jobKey}
                originalReadUnavailable={ownerReadBusy !== null} originalRead={ownerReadResults[jobKey]}
                onCloseMlt={historyOpen ? undefined : entry => { void requestMltClosure(entry); }}
                closeBusy={closingJobKey !== null}
                closePending={!historyOpen && closingJobKey === jobKey}
                closure={closureFor(job)}
                onReadOriginalStatus={(entry, source) => { void readOwnerOriginal(entry, source); }}
                onOpenPreview={(entry, verifyWait) => { void openOriginalPreview(entry, verifyWait); }}
                previewButtonRef={restoredLauncher === "preview" ? restoredButton : undefined}
                previewBusy={currentPreviewRead?.busy === true}
                previewPending={preview?.busy === true}
                previewIssue={preview?.issue}
                continuation={preview?.continuation} focusPreviewMessage={preview?.focusMessage}
                onOpenContinuation={profile && savedRender ? () => onOpenProfile(profile.id, {
                  ...rememberJobView(jobKey, "continuation"),
                  continuation: {
                    hint: savedRender,
                    job: { job_ref: job.job_ref, root_request_id: job.root_request_id },
                  },
                }) : undefined}
                continuationButtonRef={restoredLauncher === "continuation" ? restoredButton : undefined}
                sourceProfile={profile?.name}
                onOpenProfile={profile ? () => onOpenProfile(profile.id, rememberJobView(jobKey, "profile")) : undefined}
                profileButtonRef={restoredLauncher === "profile" ? restoredButton : undefined}
              />;
            })}
          </div>
        </div>
      )}

      {historyOpen && (!receiptListUnavailable || historicalJobs.length > 0) && (
        <div className="jobs-history-pager">
          <div className="jobs-history-summary" role="status">
            <span className="mono">{historicalJobs.length} of {historicalTotal} persisted jobs</span>
            <span>{historicalComplete ? "Verified snapshot complete" : "More jobs may remain"}</span>
          </div>
          <Button size="compact" className="button compact"
            aria-label="Load older production jobs"
            aria-disabled={historicalLoading || historicalError !== null || historicalCursor === null}
            onClick={() => {
              if (!historicalLoading && !historicalError && historicalCursor) void readHistory(historicalCursor, historyEpochRef.current);
            }}>
            {historicalLoading ? "Reading…" : "Load older jobs"}
          </Button>
        </div>
      )}
    </section>
  );
}
