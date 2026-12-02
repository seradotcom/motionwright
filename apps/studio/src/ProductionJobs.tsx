import {
  Activity,
  CircleCheck,
  CircleDashed,
  Clock3,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  cancelOriginalRenderJob, canRequestOriginalRenderCancellation, closeOriginalMltProject,
  inspectMltCleanupInventory, mltClosureNeedsReceipt, renderCancelNeedsReceipt, renderCancellationAttempted,
  productionJobs, productionJobsHistory, readOriginalNativeJobStatus,
  reconcileMltClosureReceipt, reconcileRenderCancelReceipt,
} from "./api";
import { RECEIPT_RECHECK_MS, shouldAutoRecheckReceipts } from "./jobRefresh";
import { nativeRecoveryWarning } from "./nativeRecovery";
import type {
  ProductionJobProjection,
  MltCleanupInventory,
  MltCloseDisposition,
  MotionCancelDisposition,
  OwnerMotionStatusObservation,
  ProductionJobsHistoryCursor,
  ProductionJobsHistoryPage,
  ProductionJobState,
  Project,
} from "./types";

const stateLabels: Record<ProductionJobState, string> = {
  queued: "QUEUED",
  running: "RUNNING",
  cancel_requested: "CANCEL REQUESTED",
  succeeded: "SUCCEEDED",
  failed: "FAILED",
  cancelled: "CANCELLED",
  outcome_unknown: "OUTCOME UNKNOWN",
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

function mltClosureRowKey(projectId: string, job: ProductionJobProjection) {
  return JSON.stringify([productionJobKey(projectId, job), job.root_request_id, job.provider_generation]);
}

// The Broker read is transient. A newer committed observation for the same
// job can supersede it without changing the saved Project revision.
function originalJobObservationKey(projectId: string, job: ProductionJobProjection) {
  return JSON.stringify([
    productionJobKey(projectId, job), job.root_request_id, job.provider_generation,
    job.state, job.applicability, job.last_command, job.last_observation,
    job.last_observed_at, job.local_observations,
  ]);
}

function providerLabel(provider: string) {
  if (provider === "driver:motion-canvas") return "Motion Canvas";
  if (provider === "driver:mlt-video") return "MLT";
  if (provider === "driver:hyperframes") return "HyperFrames";
  return provider.replace(/^driver:/, "");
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

function canObserveOriginalJob(job: ProductionJobProjection): boolean {
  if (job.provider !== "driver:motion-canvas" && job.provider !== "driver:manim-community") return false;
  return job.state === "outcome_unknown" || job.state === "cancel_requested"
    || (renderCancellationAttempted(job) && (job.state === "queued" || job.state === "running"));
}

const renderCancelLabels: Record<MotionCancelDisposition, string> = {
  requested: "Cancellation requested. The original renderer has not confirmed termination.",
  cancelled: "The original renderer confirmed cancellation.",
  finished: "The original render reached a terminal state.",
  not_applied: "The original renderer did not apply the cancellation.",
  outcome_unknown: "Cancellation outcome is unknown. Check the original status before any further action.",
};

function JobRow({
  job, desktopMode, ownerReadBusy, ownerObservation, onReadOriginalStatus,
  onCloseMlt, closeBusy, closePending, closure,
  onCancelRender, cancelPending, cancelBusy, cancelDisposition,
}: {
  job: ProductionJobProjection;
  desktopMode: boolean;
  ownerReadBusy: boolean;
  ownerObservation: OwnerMotionStatusObservation | undefined;
  onReadOriginalStatus: (job: ProductionJobProjection) => void;
  onCloseMlt?: (job: ProductionJobProjection) => void;
  closeBusy: boolean;
  closePending: boolean;
  closure?: MltCloseDisposition;
  onCancelRender?: (job: ProductionJobProjection) => void;
  cancelPending: boolean;
  cancelBusy: boolean;
  cancelDisposition?: MotionCancelDisposition;
}) {
  const progress = job.progress
    ? job.progress.total == null
      ? String(job.progress.completed)
      : job.progress.completed + " / " + job.progress.total
    : null;
  const originalProviderObserved = ownerObservation?.broker_observed === true
    && ownerObservation.provider_generation_matches_original_start;
  const observedState = originalProviderObserved ? ownerObservation.provider_state : "unknown";
  const observedTerminal = observedState === "succeeded_unverified"
    || observedState === "failed_unverified" || observedState === "cancelled_unverified";
  const receiptTerminal = job.state === "succeeded" || job.state === "failed" || job.state === "cancelled";
  const cancellationSettled = observedTerminal || receiptTerminal
    || cancelDisposition === "cancelled" || cancelDisposition === "finished";
  const pendingDisposition = cancelDisposition === "requested" || cancelDisposition === "outcome_unknown";

  return (
    <div className="jobs-ledger-row" role="row">
      <div className="job-ref-cell" role="cell">
        <strong className="mono" title={job.job_ref}>{shortRef(job.job_ref)}</strong>
        <span>
          {job.local_observations} observation{job.local_observations === 1 ? "" : "s"}
          {job.provider_generation == null ? "" : " · provider g" + job.provider_generation}
        </span>
      </div>
      <div role="cell">
        <strong>{providerLabel(job.provider)}</strong>
        <span className="mono">{job.provider}</span>
      </div>
      <div role="cell">
        <span className={"job-state job-state-" + job.state}>
          <StateMark state={job.state} />
          {observedTerminal && !receiptTerminal && "Saved receipt · "}
          {stateLabels[job.state]}
        </span>
        {job.cancellation_requested && !cancellationSettled && !cancelDisposition && (
          <span className="job-secondary-state">Cancellation is not confirmed</span>
        )}
        {desktopMode && job.applicability === "current"
          && canObserveOriginalJob(job) && (
            <button type="button" className="button compact"
              aria-label="Check original native job status"
              disabled={ownerReadBusy}
              onClick={() => onReadOriginalStatus(job)}>
              {ownerReadBusy ? "Reading original status…" : "Check original status"}
            </button>
          )}
        {desktopMode && onCancelRender && canRequestOriginalRenderCancellation(job) && (
          <button type="button" className="button compact"
            disabled={cancelBusy || cancelDisposition !== undefined}
            onClick={() => onCancelRender(job)}>
            {cancelPending ? "Waiting for confirmation…" : "Request render cancellation"}
          </button>
        )}
        {cancelDisposition && !(pendingDisposition && cancellationSettled) && (
          <span role="status" className="job-secondary-state">{
            job.provider === "driver:manim-community" && cancelDisposition === "outcome_unknown" && !canObserveOriginalJob(job)
              ? "Cancellation outcome is unknown. Refresh Jobs to read the original render receipts."
              : renderCancelLabels[cancelDisposition]
          }</span>
        )}
        {desktopMode && onCloseMlt && canCloseMlt(job) && (
          <button type="button" className="button compact"
            disabled={closeBusy || (closure !== undefined && closure !== "confirmation_unavailable")}
            onClick={() => onCloseMlt(job)}>
            {closePending ? "Waiting for Broker…" : "Request MLT project closure"}
          </button>
        )}
        {closePending ? (
          <span role="status" className="job-secondary-state">
            When prompted, answer in the original Semwright Broker approval console.
          </span>
        ) : closure && <span role="status" className="job-secondary-state">{mltCloseLabels[closure]}</span>}
        {ownerObservation && (
          <span role="status" aria-label="Original native job status observation"
            className="job-secondary-state">
            Broker observation: {observedState.replaceAll("_", " ")}.
            {originalProviderObserved
              ? " Original provider generation and job identity matched."
              : ownerObservation.diagnostic === "original_connection_changed"
                ? " Select the original Semwright connection to check this job."
                : " Original provider state was not confirmed."}
            {" "}This is read-only status only; no result, verified pixels,
            mastered audio or automatic retry has been authorized.
          </span>
        )}
      </div>
      <div role="cell">
        <strong className="mono">r{job.revision}</strong>
        <span className="mono" title={job.generation}>{job.generation.slice(0, 8)}…</span>
      </div>
      <div role="cell">
        <span className={"job-applicability job-applicability-" + job.applicability}>
          {job.applicability.toUpperCase()}
        </span>
        <span>{job.applicability === "current" ? "Applies to open revision" : "Historical result"}</span>
      </div>
      <div className="job-observation-cell" role="cell">
        <strong>{observationLabel(job)}</strong>
        <span>{observedAt(job.last_observed_at)}</span>
        <span>
          {progress == null ? "No canonical progress reported" : "Progress " + progress}
          {job.artifact_available ? " · artifact recorded" : ""}
          {job.result_available ? " · result recorded" : ""}
        </span>
      </div>
    </div>
  );
}

export default function ProductionJobsWorkspace({
  project,
  desktopMode,
}: {
  project: Project;
  desktopMode: boolean;
}) {
  const [jobs, setJobs] = useState<ProductionJobProjection[]>([]);
  const [loading, setLoading] = useState(desktopMode);
  const [refreshing, setRefreshing] = useState(false);
  const [lastReadAt, setLastReadAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mltInventory, setMltInventory] = useState<MltCleanupInventory | null>(null);
  const [mltInventoryBusy, setMltInventoryBusy] = useState(false);
  const [mltInventoryError, setMltInventoryError] = useState<string | null>(null);
  const activeMltClose = useRef<string | null>(null);
  const [closingJobKey, setClosingJobKey] = useState<string | null>(null);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [closures, setClosures] = useState<Record<string, MltCloseDisposition>>({});
  const activeRenderCancel = useRef<string | null>(null);
  const [cancellingJobKey, setCancellingJobKey] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<{ scope: string; message: string } | null>(null);
  const [cancelDispositions, setCancelDispositions] = useState<Record<string, MotionCancelDisposition>>({});
  const [ownerReadBusy, setOwnerReadBusy] = useState<string | null>(null);
  const [ownerReadFailure, setOwnerReadFailure] = useState<{ scope: string; observationKey: string } | null>(null);
  const [ownerStatusByJob, setOwnerStatusByJob] = useState<Record<string, {
    scope: string;
    observationKey: string;
    observation: OwnerMotionStatusObservation;
  }>>({});
  const refreshRef = useRef<() => void>(() => {});
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historicalJobs, setHistoricalJobs] = useState<ProductionJobProjection[]>([]);
  const [historicalCursor, setHistoricalCursor] = useState<ProductionJobsHistoryCursor | null>(null);
  const [historicalComplete, setHistoricalComplete] = useState(false);
  const [historicalTotal, setHistoricalTotal] = useState(0);
  const [historicalReadAt, setHistoricalReadAt] = useState<string | null>(null);
  const [historicalLoading, setHistoricalLoading] = useState(false);
  const [historicalError, setHistoricalError] = useState<string | null>(null);
  const historyEpochRef = useRef(0);
  const historyKey = [project.id, project.generation, project.revision].join(":");
  const historyKeyRef = useRef(historyKey);
  historyKeyRef.current = historyKey;
  const closeView = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    closeView.current = desktopMode && !historyOpen ? Symbol() : null;
    return () => { closeView.current = null; };
  }, [historyKey, project.active_branch, desktopMode, historyOpen]);
  const historicalInFlight = useRef<{ key: string; epoch: number } | null>(null);
  // Survives React Strict Mode's effect cleanup/setup; it never caches a settled read.
  const pendingReadRef = useRef<{
    key: string;
    promise: Promise<ProductionJobProjection[]>;
  } | null>(null);

  useEffect(() => {
    let disposed = false;
    let inFlight = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let latestJobs: ProductionJobProjection[] = [];
    const requestKey = JSON.stringify([project.id, project.generation, project.revision]);

    function readOnce(): Promise<ProductionJobProjection[]> {
      const pending = pendingReadRef.current;
      if (pending?.key === requestKey) return pending.promise;
      const promise = productionJobs(project);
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
        for (const job of next) {
          reconcileMltClosureReceipt(project, job);
          reconcileRenderCancelReceipt(project, job);
        }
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
    historyEpochRef.current += 1;
    setHistoryOpen(false);
    setHistoricalJobs([]);
    setHistoricalCursor(null);
    setHistoricalComplete(false);
    setHistoricalTotal(0);
    setHistoricalReadAt(null);
    setHistoricalLoading(false);
    setHistoricalError(null);
    setJobs([]);
    setLastReadAt(null);
    setError(null);
    setMltInventory(null);
    setMltInventoryBusy(false);
    setMltInventoryError(null);
    setOwnerReadBusy(null);
    setOwnerReadFailure(null);
    setOwnerStatusByJob({});
    setLoading(desktopMode);
    setRefreshing(false);
    refreshRef.current = () => { void readReceipts(false); };
    document.addEventListener("visibilitychange", onVisibilityChange);
    void readReceipts(true);

    return () => {
      disposed = true;
      clearTimer();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      refreshRef.current = () => {};
    };
  }, [project.id, project.generation, project.revision, desktopMode]);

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
  async function readOwnerOriginal(job: ProductionJobProjection) {
    if (!desktopMode || ownerReadBusy || job.applicability !== "current"
      || job.generation !== project.generation || job.revision !== project.revision
      || !canObserveOriginalJob(job)) return;
    const currentKey = historyKey;
    const selectedJobKey = productionJobKey(project.id, job);
    const observationKey = originalJobObservationKey(project.id, job);
    setOwnerReadBusy(selectedJobKey);
    setOwnerReadFailure(null);
    try {
      const renderer = job.provider === "driver:manim-community" ? "manim_community" : undefined;
      const observation = await readOriginalNativeJobStatus(project, job.job_ref, renderer);
      if (historyKeyRef.current !== currentKey) return;
      if (observation.job_ref !== job.job_ref
        || observation.schema !== "motionwright.v01-owner-native-status/1"
        || observation.source_authority_checked !== true
        || observation.read_only !== true
        || observation.native_result_verified !== false
        || observation.output_bytes_verified !== false
        || observation.automatic_retry_permitted !== false) {
        throw new Error("Original source status returned untrusted evidence.");
      }
      setOwnerStatusByJob((prior) => ({
        ...prior,
        [selectedJobKey]: { scope: currentKey, observationKey, observation },
      }));
    } catch {
      if (historyKeyRef.current === currentKey) {
        setOwnerReadFailure({ scope: currentKey, observationKey });
      }
    } finally {
      if (historyKeyRef.current === currentKey) setOwnerReadBusy(null);
    }
  }

  function renderCancellationFor(job: ProductionJobProjection): MotionCancelDisposition | undefined {
    if ((job.provider !== "driver:motion-canvas" && job.provider !== "driver:manim-community")
      || job.applicability !== "current") return;
    const attempted = renderCancellationAttempted(job);
    if (job.state === "cancelled") return attempted ? "cancelled" : undefined;
    if (job.state === "cancel_requested") return attempted ? "requested" : undefined;
    if (job.state === "succeeded" || job.state === "failed") return attempted ? "finished" : undefined;
    const local = cancelDispositions[productionJobKey(project.id, job)];
    if (local !== undefined) return local;
    if (renderCancelNeedsReceipt(project, job) || (attempted && job.state === "outcome_unknown")) {
      return "outcome_unknown";
    }
  }

  async function requestRenderCancellation(job: ProductionJobProjection) {
    const view = closeView.current;
    if (!view || activeRenderCancel.current || !canRequestOriginalRenderCancellation(job)
      || renderCancellationFor(job) !== undefined
      || job.generation !== project.generation || job.revision !== project.revision) return;
    const key = productionJobKey(project.id, job);
    activeRenderCancel.current = key;
    setCancellingJobKey(key);
    setCancelError(null);
    try {
      const disposition = await cancelOriginalRenderJob(project, job);
      if (closeView.current === view) {
        setCancelDispositions(prior => ({ ...prior, [key]: disposition }));
        refreshRef.current();
      }
    } catch (reason) {
      if (closeView.current === view) {
        setCancelError({ scope: historyKey, message: reason instanceof Error ? reason.message : "Cancellation could not be prepared." });
      }
    } finally {
      activeRenderCancel.current = null;
      setCancellingJobKey(null);
    }
  }

  function closureFor(job: ProductionJobProjection): MltCloseDisposition | undefined {
    if (!job.mlt_closure) return;
    const retained = job.mlt_closure.disposition ?? undefined;
    if (retained === "closed" || retained === "refused") return retained;
    if (mltClosureNeedsReceipt({
      id: project.id, generation: job.generation, revision: job.revision,
    }, job.root_request_id)) return "outcome_unknown";
    const local = closures[mltClosureRowKey(project.id, job)];
    return local && local !== "confirmation_unavailable" ? local : retained ?? local;
  }

  async function requestMltClosure(job: ProductionJobProjection) {
    const disposition = closureFor(job);
    const view = closeView.current;
    if (!view || !canCloseMlt(job) || activeMltClose.current
        || (disposition !== undefined && disposition !== "confirmation_unavailable")
        || job.generation !== project.generation || job.revision !== project.revision) return;
    const scoped = historyKey;
    const key = mltClosureRowKey(project.id, job);
    activeMltClose.current = key;
    setClosingJobKey(key);
    setCloseError(null);
    try {
      const disposition = await closeOriginalMltProject(project, job.root_request_id, () => {
        if (closeView.current !== view) {
          throw new Error("The MLT closure request was not sent because the original Jobs view changed.");
        }
      });
      if (historyKeyRef.current !== scoped) return;
      if (disposition !== "outcome_unknown") {
        setClosures(prior => ({ ...prior, [key]: disposition }));
      }
    } catch (error) {
      if (historyKeyRef.current === scoped) {
        setCloseError(error instanceof Error ? error.message : typeof error === "string"
          ? error : "Unable to request closure of the original MLT project.");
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
      const confirmed = report.confirmed_foreground_closures;
      const hasConfirmed = confirmed !== undefined;
      if (report.project_id !== project.id || report.generation !== project.generation
          || report.revision !== project.revision || !report.complete_source_receipt_snapshot
          || report.native_provider_liveness_verified !== false
          || report.foreground_cleanup_consent_obtained !== hasConfirmed
          || report.verified_native_project_cleanup !== hasConfirmed
          || report.automatic_destructive_cleanup_allowed !== false
          || !Number.isSafeInteger(report.observed_close_request_identities) || report.observed_close_request_identities < 0
          || (hasConfirmed && (!confirmed || !Number.isSafeInteger(confirmed.current_revision)
            || !Number.isSafeInteger(confirmed.historical) || confirmed.current_revision < 0 || confirmed.historical < 0
            || confirmed.current_revision + confirmed.historical < 1
            || confirmed.current_revision + confirmed.historical > report.observed_close_request_identities))) {
        throw new Error("Unverified source receipt scope.");
      }
      setMltInventory(report);
    } catch {
      if (historyKeyRef.current === scoped) setMltInventoryError("MLT receipt inventory could not be verified.");
    } finally {
      if (historyKeyRef.current === scoped) setMltInventoryBusy(false);
    }
  }

  function originalStatusFor(job: ProductionJobProjection) {
    const stored = ownerStatusByJob[productionJobKey(project.id, job)];
    return stored?.scope === historyKey
      && stored.observationKey === originalJobObservationKey(project.id, job)
      ? stored.observation : undefined;
  }

  const visibleJobs = historyOpen ? historicalJobs : jobs;
  const showOwnerReadFailure = ownerReadFailure?.scope === historyKey
    && visibleJobs.some((job) => originalJobObservationKey(project.id, job) === ownerReadFailure.observationKey);
  const recovery = nativeRecoveryWarning(project, visibleJobs);
  const confirmedMltClosures = mltInventory?.confirmed_foreground_closures;
  const waitingForFirstPage = historyOpen ? historicalLoading && historicalJobs.length === 0 : loading;

  return (
    <section className="jobs-workspace" aria-label="Production jobs">
      <header className="workspace-heading jobs-heading">
        <div>
          <h2>Production jobs</h2>
          <p>
            Durable correlation projected from Motionwright receipts. Semwright remains the
            execution, cancellation and runtime-state authority.
          </p>
        </div>
        <div className="jobs-heading-actions">
          <span className="count-label" aria-live="polite">
            {historyOpen
              ? historicalLoading && historicalJobs.length === 0
                ? "Reading history…"
                : historicalJobs.length + " / " + historicalTotal + " historical jobs"
              : loading ? "Reading receipts…" : jobs.length + (jobs.length === 1 ? " job" : " jobs")}
          </span>
          <span className="jobs-read-at">
            {lastReadAt ? "Local receipts read " + observedAt(lastReadAt) : "No successful receipt read yet"}
          </span>
          <button
            type="button"
            className="button compact"
            aria-label={historyOpen ? "Back to recent jobs" : "Browse full production history"}
            disabled={!desktopMode}
            title={historyOpen
              ? "Return to the lightweight latest-window job projection."
              : "On-demand, locally persisted historical jobs at a fixed receipt watermark."}
            onClick={openHistory}
          >
            {historyOpen ? "Recent jobs" : "Full history"}
          </button>
          <button type="button" className="button compact"
            aria-label="Inspect MLT receipt inventory"
            disabled={!desktopMode || mltInventoryBusy}
            onClick={() => { void readMltInventory(); }}>
            {mltInventoryBusy ? "Inspecting…" : "MLT lifetime"}
          </button>
          <button
            type="button"
            className="button compact"
            aria-label="Refresh production receipts"
            disabled={!desktopMode || loading || refreshing}
            title={desktopMode
              ? "Read persisted Motionwright receipts only; this does not query the driver."
              : "Native receipt storage requires the desktop runtime."}
            onClick={() => refreshRef.current()}
          >
            <RefreshCw size={13} aria-hidden="true" />
            {refreshing ? "Reading…" : "Refresh receipts"}
          </button>
        </div>
      </header>

      <div className="jobs-authority-strip">
        <Activity size={15} aria-hidden="true" />
        <div>
          <strong>Execution state and result applicability are separate.</strong>
          <span>
            A late successful render can be STALE. A cancellation request stays unconfirmed until
            the canonical driver reports CANCELLED. Automatic refresh only rereads local receipts.
            The optional Check original status button makes one explicit read-only Broker
            observation for the original acknowledged job; it never restarts or advances it.
          </span>
        </div>
      </div>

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
            <span>{mltInventory.observed_close_request_identities} recorded close requests</span>
            {confirmedMltClosures ? (
              <>
                <span>
                  {confirmedMltClosures.current_revision} confirmed{" "}
                  {confirmedMltClosures.current_revision === 1 ? "closure" : "closures"} at this revision
                </span>
                <span>
                  {confirmedMltClosures.historical} confirmed{" "}
                  {confirmedMltClosures.historical === 1 ? "closure" : "closures"} at earlier revisions
                </span>
                <span>Counts reflect retained receipts. Provider liveness remains unverified.</span>
              </>
            ) : <span>Native cleanup remains unverified in this snapshot.</span>}
          </div>
        </div>
      )}
      {recovery && (
        <div className="jobs-inline-error" role="alert" aria-label="Unconfirmed native render recovery">
          <TriangleAlert size={15} aria-hidden="true" />
          <div>
            <strong>{recovery.code === "ORIGINAL_JOB_OUTCOME_UNKNOWN"
              ? "Original native render outcome is unknown"
              : "Native cancellation has not been confirmed"}</strong>
            <span>{recovery.affectedJobs} current-revision native job
              {recovery.affectedJobs === 1 ? "" : "s"} need owner reconciliation.</span>
            <span>
              Do not automatically start a replacement render or mark output complete.
              Review the original job in the owner-authorized Semwright Broker/Driver Host;
              only a canonical terminal result plus independently verified media establishes success.
              If its provider generation is gone, leave the original result UNKNOWN.
            </span>
            <span>
              Refresh receipts only reads Motionwright's local journal; it never queries,
              restarts, cancels or grants permission to the native provider.
              Historical snapshots can be incomplete until all pages are loaded.
            </span>
          </div>
        </div>
      )}
      {closeError && <div className="jobs-inline-error" role="alert">{closeError}</div>}
      {cancelError?.scope === historyKey && (
        <div className="jobs-inline-error" role="alert">{cancelError.message}</div>
      )}
      {showOwnerReadFailure && (
        <div className="jobs-inline-error" role="alert" aria-label="Original native status read not confirmed">
          <TriangleAlert size={15} aria-hidden="true" />
          <span>Original read-only status was not confirmed. The local job stays UNKNOWN or cancellation pending. Do not retry the render automatically.</span>
        </div>
      )}
      {historyOpen && (
        <div className="jobs-history-banner" role="region" aria-label="Historical production snapshot">
          <div>
            <strong>Read-only historical snapshot</strong>
            <span>All locally persisted job receipts as of one verified watermark.
              New status receipts require restarting the snapshot; no driver is queried.</span>
            {historicalReadAt && <span>Snapshot read {observedAt(historicalReadAt)}</span>}
          </div>
          <button type="button" className="button compact"
            disabled={historicalLoading}
            onClick={restartHistory}>Restart history</button>
        </div>
      )}
      {historyOpen && historicalError && (
        <div className="jobs-inline-error" role="alert">
          <TriangleAlert size={15} aria-hidden="true" />
          <div>
            <strong>Historical receipt snapshot could not be continued.</strong>
            <span>{historicalError}</span>
            <span>Existing rows belong to the earlier snapshot; restart to check the latest receipts.</span>
          </div>
        </div>
      )}

      {!historyOpen && error && (
        <div className="jobs-inline-error" role="alert">
          <TriangleAlert size={15} aria-hidden="true" />
          <div>
            <strong>Job receipts could not be read.</strong>
            <span>{error}</span>
            {lastReadAt && <span>Last successful local receipt snapshot is still shown; it may be out of date.</span>}
          </div>
        </div>
      )}

      {!waitingForFirstPage && visibleJobs.length === 0 ? (
        <div className="jobs-empty">
          <CircleDashed size={20} aria-hidden="true" />
          <strong>{historyOpen ? "No historical production jobs in this snapshot." :
            "No canonical render job receipts yet."}</strong>
          <span>
            {historyOpen
              ? historicalError
                ? "The history read failed; restart to validate the receipt stream again."
                : "All persisted observations are checked without invoking the native driver."
              : error
                ? "Receipt read failed. Use Refresh receipts to try again; no driver action was dispatched."
                : desktopMode
                  ? "Start production through the Semwright-backed production boundary to create traceable job evidence."
                  : "Browser demo mode intentionally does not fabricate runtime jobs or render evidence."}
          </span>
        </div>
      ) : (
        <div className="jobs-ledger-scroll">
          <div className="jobs-ledger" role="table"
            aria-label={historyOpen ? "Historical production job receipts" : "Canonical production job receipts"}>
            <div className="jobs-ledger-row jobs-ledger-head" role="row">
              <span role="columnheader">Job</span>
              <span role="columnheader">Provider</span>
              <span role="columnheader">Execution</span>
              <span role="columnheader">Base</span>
              <span role="columnheader">Applicability</span>
              <span role="columnheader">Last observation</span>
            </div>
            {visibleJobs.map((job) => <JobRow key={productionJobKey(project.id, job)} job={job}
              desktopMode={desktopMode} ownerReadBusy={ownerReadBusy !== null}
              ownerObservation={originalStatusFor(job)}
              onCloseMlt={historyOpen ? undefined : (entry) => { void requestMltClosure(entry); }}
              closeBusy={closingJobKey !== null}
              closePending={!historyOpen && closingJobKey === mltClosureRowKey(project.id, job)}
              closure={closureFor(job)}
              onCancelRender={historyOpen ? undefined : (entry) => { void requestRenderCancellation(entry); }}
              cancelBusy={cancellingJobKey !== null}
              cancelPending={!historyOpen && cancellingJobKey === productionJobKey(project.id, job)}
              cancelDisposition={historyOpen || cancellingJobKey === productionJobKey(project.id, job)
                ? undefined : renderCancellationFor(job)}
              onReadOriginalStatus={(entry) => { void readOwnerOriginal(entry); }}
            />)}
          </div>
        </div>
      )}

      {historyOpen && (
        <div className="jobs-history-pager">
          <span className="mono">{historicalJobs.length} of {historicalTotal} persisted jobs
            {historicalComplete ? " · complete at verified snapshot" : " · more may remain"}</span>
          <button type="button" className="button compact"
            aria-label="Load older production jobs"
            disabled={historicalLoading || historicalError !== null || historicalCursor === null}
            onClick={() => {
              if (historicalCursor) void readHistory(historicalCursor, historyEpochRef.current);
            }}>
            {historicalLoading ? "Reading…" : "Load older jobs"}
          </button>
        </div>
      )}
      <footer className="jobs-footnote">
        Local observations are derived from immutable request receipts; they do not mint Project
        Graph admission, Effect Conformance PASS, creative approval, or new runtime authority.
      </footer>
    </section>
  );
}
