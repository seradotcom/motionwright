import {
  ArrowLeft,
  CircleCheck,
  CircleDashed,
  Clock3,
  RefreshCw,
  Search,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useRef, useState, type Ref } from "react";
import {
  closeOriginalMltProject, inspectMltCleanupInventory, productionJobs, productionJobsHistory,
  readOriginalNativeJobStatus, readSavedMotionJobCapture, recoverSavedMotionCapture,
} from "./api";
import { createNativeAvReadGuard } from "./nativeAvAudioQc";
import { nativeFrameAtPlayhead } from "./nativeFrameSelection";
import { seconds } from "./types";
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

function canOpenOriginalPreview(job: ProductionJobProjection): boolean {
  return job.provider === "driver:motion-canvas" && job.applicability === "current"
    && job.state === "succeeded" && job.artifact_available && job.result_available
    && /:motion:(0|[1-9]\d?):render-start$/.test(job.root_request_id);
}

export interface JobsReturnView {
  jobKey: string;
  launcher: "preview" | "profile";
  query: string;
  recent: { jobs: ProductionJobProjection[]; readAt: string | null; error: string | null };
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
  job, desktopMode, ownerReadBusy, ownerObservation, onReadOriginalStatus,
  onCloseMlt, closeBusy, closePending, closure,
  onOpenPreview, previewBusy, previewPending, previewError, previewButtonRef,
  sourceProfile, onOpenProfile, profileButtonRef,
}: {
  job: ProductionJobProjection;
  sourceProfile?: string;
  onOpenProfile?: () => void;
  profileButtonRef?: Ref<HTMLButtonElement>;
  desktopMode: boolean;
  ownerReadBusy: boolean;
  ownerObservation: OwnerMotionStatusObservation | undefined;
  onReadOriginalStatus: (job: ProductionJobProjection) => void;
  onCloseMlt?: (job: ProductionJobProjection) => void;
  closeBusy: boolean;
  closePending: boolean;
  closure?: MltCloseDisposition;
  onOpenPreview: (job: ProductionJobProjection) => void;
  previewBusy: boolean;
  previewPending: boolean;
  previewError?: string;
  previewButtonRef?: Ref<HTMLButtonElement>;
}) {
  const progress = job.progress
    ? job.progress.total == null
      ? String(job.progress.completed)
      : job.progress.completed + " / " + job.progress.total
    : null;

  return (
    <div className="jobs-ledger-row" role="row">
      <div className="job-ref-cell" role="cell" data-column="Job">
        <strong className="mono" title={job.job_ref}>{shortRef(job.job_ref)}</strong>
        <span>
          {job.local_observations} observation{job.local_observations === 1 ? "" : "s"}
        </span>
        {job.provider_generation != null && <span>Provider generation {job.provider_generation}</span>}
      </div>
      <div role="cell" data-column="Provider">
        <strong>{providerLabel(job.provider)}</strong>
        <span className="mono">{job.provider}</span>
      </div>
      <div role="cell" data-column="Execution">
        <span className={"job-state job-state-" + job.state}>
          <StateMark state={job.state} />
          {stateLabels[job.state]}
        </span>
        {job.cancellation_requested && job.state !== "cancelled" && (
          <span className="job-secondary-state">Cancellation is not confirmed</span>
        )}
        {desktopMode && job.applicability === "current"
          && job.provider === "driver:motion-canvas"
          && (job.state === "outcome_unknown" || job.state === "cancel_requested") && (
            <button type="button" className="button compact"
              aria-label="Check original native job status"
              disabled={ownerReadBusy}
              onClick={() => onReadOriginalStatus(job)}>
              {ownerReadBusy ? "Reading original status…" : "Check original status"}
            </button>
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
            Broker observation: {ownerObservation.provider_state.replaceAll("_", " ")}.
            {ownerObservation.broker_observed
              ? " Original provider generation and job identity matched."
              : ownerObservation.diagnostic === "original_connection_changed"
                ? " Select the original Semwright connection to check this job."
                : " Original provider state was not confirmed."}
            {" "}This is read-only status only; no result, verified pixels,
            mastered audio or automatic retry has been authorized.
          </span>
        )}
      </div>
      <div role="cell" data-column="Source">
        <strong className="mono">r{job.revision}</strong>
        <span className="mono" title={job.generation}>{job.generation.slice(0, 8)}…</span>
        {job.source_profile_id ? <span title={sourceProfile ?? job.source_profile_id}>
          {sourceProfile ?? "Profile " + shortRef(job.source_profile_id)}
        </span> : <small className="job-source-unavailable">Source profile unavailable</small>}
        {onOpenProfile && <button type="button" className="button compact job-profile-button" ref={profileButtonRef}
          onClick={onOpenProfile}>Open source profile</button>}
      </div>
      <div role="cell" data-column="Applicability">
        <span className={"job-applicability job-applicability-" + job.applicability}>
          {job.applicability.toUpperCase()}
        </span>
        <span>{job.applicability === "current" ? "Applies to open revision" : "Historical result"}</span>
      </div>
      <div className="job-observation-cell" role="cell" data-column="Last observation">
        <strong>{observationLabel(job)}</strong>
        <span>{observedAt(job.last_observed_at)}</span>
        <span>
          {progress == null ? "No canonical progress reported" : "Progress " + progress}
        </span>
        {job.result_available && <span>Original result recorded</span>}
        {job.artifact_available && <>
          <span>Artifact recorded</span>
          <span>Bytes unchecked in this view</span>
        </>}
        {desktopMode && canOpenOriginalPreview(job) && <>
          <button type="button" className="button compact job-preview-button"
            ref={previewButtonRef} disabled={previewBusy} onClick={() => onOpenPreview(job)}>
            {previewPending ? "Verifying original preview…" : "Open original preview"}
          </button>
          {previewError && <span className="job-secondary-state" role="alert">{previewError}</span>}
        </>}
      </div>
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
  onReturnToHybrid,
}: {
  project: Project;
  desktopMode: boolean;
  onOpenPreview: (evidence: MotionCanvasRenderEvidence, sceneId: string, token: string, origin: JobsReturnView) => void;
  onOpenProfile: (profileId: string, origin: JobsReturnView) => void;
  returnView?: JobsReturnView;
  onReturnViewFocused?: () => void;
  onReturnToHybrid?: () => void;
}) {
  const historyKey = [project.id, project.generation, project.active_branch, project.revision].join(":");
  const initialView = useRef({ historyKey, returnView });
  const restoredView = initialView.current.historyKey === historyKey ? initialView.current.returnView : undefined;
  const [query, setQuery] = useState(restoredView?.query ?? "");
  const heading = useRef<HTMLHeadingElement>(null);
  const restoredButton = useRef<HTMLButtonElement>(null);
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
  const [ownerReadBusy, setOwnerReadBusy] = useState<string | null>(null);
  const [ownerReadError, setOwnerReadError] = useState<string | null>(null);
  const [ownerStatusByJob, setOwnerStatusByJob] = useState<Record<string, {
    scope: string;
    observation: OwnerMotionStatusObservation;
  }>>({});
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
  const previewScope = previewGuard.current.viewKey(JSON.stringify([historyKey, desktopMode]));
  const previewScopeRef = useRef(previewScope);
  previewScopeRef.current = previewScope;
  const activePreview = useRef<{ scope: string } | null>(null);
  const [previewRead, setPreviewRead] = useState<{ scope: string; jobKey: string; busy: boolean; error?: string } | null>(null);
  const currentPreviewRead = previewRead?.scope === previewScope ? previewRead : null;
  useEffect(() => () => {
    if (activePreview.current) previewGuard.current.cancel(activePreview.current);
    activePreview.current = null;
  }, [previewScope]);
  const historyKeyRef = useRef(historyKey);
  historyKeyRef.current = historyKey;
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
    let latestJobs = restoredView?.recent.jobs ?? [];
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
    if (!restoredView) {
      initialView.current.returnView = undefined;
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
    }
    setMltInventory(null);
    setMltInventoryBusy(false);
    setMltInventoryError(null);
    setOwnerReadBusy(null);
    setOwnerReadError(null);
    setOwnerStatusByJob({});
    setLoading(desktopMode && !restoredView?.recent.readAt && !restoredView?.recent.error);
    setRefreshing(false);
    refreshRef.current = () => { void readReceipts(false); };
    document.addEventListener("visibilitychange", onVisibilityChange);
    if (!restoredView?.recent.error) {
      if (restoredView?.recent.readAt) scheduleRead();
      else void readReceipts(true);
    }

    return () => {
      disposed = true;
      clearTimer();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      refreshRef.current = () => {};
    };
  }, [project.id, project.generation, project.active_branch, project.revision, desktopMode, restoredView]);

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
      || job.provider !== "driver:motion-canvas"
      || job.generation !== project.generation || job.revision !== project.revision
      || !["outcome_unknown", "cancel_requested"].includes(job.state)) return;
    const currentKey = historyKey;
    const selectedJobKey = productionJobKey(project.id, job);
    setOwnerReadBusy(selectedJobKey);
    setOwnerReadError(null);
    try {
      const observation = await readOriginalNativeJobStatus(project, job.job_ref);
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
        [selectedJobKey]: { scope: currentKey, observation },
      }));
    } catch {
      if (historyKeyRef.current === currentKey) {
        setOwnerReadError("Original read-only status was not confirmed. The local job stays UNKNOWN or cancellation pending. Do not retry the render automatically.");
      }
    } finally {
      if (historyKeyRef.current === currentKey) setOwnerReadBusy(null);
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
      jobKey, launcher, query, recent: { jobs, readAt: lastReadAt, error },
      history: historyOpen ? {
        jobs: historicalJobs, cursor: historicalCursor, complete: historicalComplete,
        total: historicalTotal, readAt: historicalReadAt, error: historicalError,
      } : null,
    };
  }

  async function openOriginalPreview(job: ProductionJobProjection) {
    if (!desktopMode || activePreview.current || !canOpenOriginalPreview(job)
        || job.generation !== project.generation || job.revision !== project.revision) return;
    const jobKey = productionJobKey(project.id, job);
    const origin = rememberJobView(jobKey, "preview");
    const ticket = previewGuard.current.begin(previewScope);
    activePreview.current = ticket;
    const stillCurrent = () => previewGuard.current.isCurrent(ticket, previewScopeRef.current);
    setPreviewRead({ scope: previewScope, jobKey, busy: true });
    try {
      const inventory = await readSavedMotionJobCapture(project, job);
      if (!stillCurrent()) return;
      if (!inventory.capture) throw new Error("The original job has no complete saved preview.");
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
      setPreviewRead(null);
      onOpenPreview(evidence, scene.id, frame.token, origin);
    } catch (reason) {
      if (stillCurrent()) {
        const error = reason instanceof Error ? reason.message
          : typeof reason === "string" ? reason : "The original preview is unavailable.";
        setPreviewRead({ scope: previewScope, jobKey, busy: false, error });
      }
    } finally {
      previewGuard.current.cancel(ticket);
      if (activePreview.current === ticket) activePreview.current = null;
    }
  }

  function originalStatusFor(job: ProductionJobProjection) {
    const stored = ownerStatusByJob[productionJobKey(project.id, job)];
    return stored?.scope === historyKey ? stored.observation : undefined;
  }

  const sourceProfileFor = (job: ProductionJobProjection) => {
    if (job.applicability !== "current" || job.generation !== project.generation || job.revision !== project.revision) return;
    return project.deliverables.find(profile => profile.id === job.source_profile_id);
  };
  const receipts = historyOpen ? historicalJobs : jobs;
  const terms = normalizeEditorSearch(query).trim().split(/\s+/).filter(Boolean);
  const visibleJobs = terms.length === 0 ? receipts : receipts.filter(job => {
    const text = normalizeEditorSearch([job.job_ref, providerLabel(job.provider), job.provider,
      stateLabels[job.state], "r" + job.revision, job.applicability, sourceProfileFor(job)?.name ?? ""].join(" "));
    return terms.every(term => text.includes(term));
  });
  const recovery = nativeRecoveryWarning(project, receipts);
  const waitingForFirstPage = historyOpen ? historicalLoading && historicalJobs.length === 0 : loading;

  return (
    <section className="jobs-workspace" aria-label="Production jobs">
      <header className="workspace-heading jobs-heading">
        <div>
          <h2 ref={heading} tabIndex={-1}>Production jobs</h2>
        </div>
        <div className="jobs-heading-actions">
          {onReturnToHybrid && (
            <button type="button" className="button compact" onClick={onReturnToHybrid}>
              <ArrowLeft size={13} aria-hidden="true" /> Back to hybrid master
            </button>
          )}
          <span className="count-label" aria-live="polite">
            {historyOpen
              ? historicalLoading && historicalJobs.length === 0
                ? "Reading history…"
                : historicalJobs.length + " / " + historicalTotal + " historical jobs"
              : loading ? "Reading receipts…" : jobs.length + (jobs.length === 1 ? " job" : " jobs")}
          </span>
          {lastReadAt && <span className="jobs-read-at">Last refresh {observedAt(lastReadAt)}</span>}
          <button
            type="button"
            className="button compact"
            aria-label={historyOpen ? "Back to recent jobs" : "Browse full production history"}
            disabled={!desktopMode}
            title={historyOpen
              ? "Show recent jobs."
              : "Open a saved snapshot of production job receipts."}
            onClick={openHistory}
          >
            {historyOpen ? "Recent jobs" : "Full history"}
          </button>
          <button type="button" className="button compact"
            aria-label="Inspect MLT receipt inventory"
            disabled={!desktopMode || mltInventoryBusy}
            onClick={() => { void readMltInventory(); }}>
            {mltInventoryBusy ? "Inspecting…" : "MLT inventory"}
          </button>
          <button
            type="button"
            className="button compact"
            aria-label="Refresh production receipts"
            disabled={!desktopMode || loading || refreshing}
            title={desktopMode
              ? "Read locally saved production receipts."
              : "Native receipt storage requires the desktop runtime."}
            onClick={() => refreshRef.current()}
          >
            <RefreshCw size={13} aria-hidden="true" />
            {refreshing ? "Reading…" : "Refresh receipts"}
          </button>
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
        <div className="jobs-inline-error" role="alert" aria-label="Unconfirmed native render recovery">
          <TriangleAlert size={15} aria-hidden="true" />
          <div>
            <strong>{recovery.code === "ORIGINAL_JOB_OUTCOME_UNKNOWN"
              ? "Original native render outcome is unknown"
              : "Native cancellation has not been confirmed"}</strong>
            <span>{recovery.affectedJobs} current-revision native job
              {recovery.affectedJobs === 1 ? "" : "s"} need owner reconciliation.</span>
            <span>Do not automatically start a replacement render. Verify the original result and its media. If the original provider is unavailable, leave the original result UNKNOWN.</span>
          </div>
        </div>
      )}
      {closeError && <div className="jobs-inline-error" role="alert">{closeError}</div>}
      {ownerReadError && (
        <div className="jobs-inline-error" role="alert" aria-label="Original native status read not confirmed">
          <TriangleAlert size={15} aria-hidden="true" />
          <span>{ownerReadError}</span>
        </div>
      )}
      {historyOpen && (
        <div className="jobs-history-banner" role="region" aria-label="Historical production snapshot">
          <div>
            <strong>Read-only historical snapshot</strong>
            <span>Restart history to include newer receipts.</span>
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

      {(receipts.length > 0 || query !== "") && <div className="jobs-search workspace-filter-row">
        <label><Search size={15} aria-hidden="true" />
          <input type="search" aria-label="Find production jobs" placeholder="Find jobs" value={query}
            onChange={event => setQuery(event.target.value)} />
        </label>
      </div>}
      {!waitingForFirstPage && receipts.length > 0 && visibleJobs.length === 0 ? (
        <div className="jobs-empty" role="status">
          <strong>No matching jobs in the loaded receipts.</strong>
          {historyOpen && historicalCursor && <span>Load older jobs to search more receipts.</span>}
        </div>
      ) : !waitingForFirstPage && receipts.length === 0 ? (
        <div className="jobs-empty">
          <CircleDashed size={20} aria-hidden="true" />
          <strong>{historyOpen ? "No historical production jobs in this snapshot." :
            "No canonical render job receipts yet."}</strong>
          <span>
            {historyOpen
              ? historicalError && "Restart history to try again."
              : error
                ? "Select Refresh receipts to try again."
                : desktopMode
                  ? "Render jobs appear here after their first receipt."
                  : "Open Studio desktop to view saved job receipts."}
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
              <span role="columnheader">Source</span>
              <span role="columnheader">Applicability</span>
              <span role="columnheader">Last observation</span>
            </div>
            {visibleJobs.map(job => {
              const jobKey = productionJobKey(project.id, job);
              const profile = sourceProfileFor(job);
              const restoredLauncher = restoredView?.jobKey === jobKey ? restoredView.launcher : null;
              const preview = currentPreviewRead?.jobKey === jobKey ? currentPreviewRead : null;
              return <JobRow key={jobKey} job={job}
                desktopMode={desktopMode} ownerReadBusy={ownerReadBusy !== null}
                ownerObservation={originalStatusFor(job)}
                onCloseMlt={historyOpen ? undefined : entry => { void requestMltClosure(entry); }}
                closeBusy={closingJobKey !== null}
                closePending={!historyOpen && closingJobKey === jobKey}
                closure={closureFor(job)}
                onReadOriginalStatus={entry => { void readOwnerOriginal(entry); }}
                onOpenPreview={entry => { void openOriginalPreview(entry); }}
                previewButtonRef={restoredLauncher === "preview" ? restoredButton : undefined}
                previewBusy={currentPreviewRead?.busy === true}
                previewPending={preview?.busy === true}
                previewError={preview?.error}
                sourceProfile={profile?.name}
                onOpenProfile={profile ? () => onOpenProfile(profile.id, rememberJobView(jobKey, "profile")) : undefined}
                profileButtonRef={restoredLauncher === "profile" ? restoredButton : undefined}
              />;
            })}
          </div>
        </div>
      )}

      {historyOpen && (
        <div className="jobs-history-pager">
          <div className="jobs-history-summary" role="status">
            <span className="mono">{historicalJobs.length} of {historicalTotal} persisted jobs</span>
            <span>{historicalComplete ? "Verified snapshot complete" : "More jobs may remain"}</span>
          </div>
          <button type="button" className="button compact"
            aria-label="Load older production jobs"
            aria-disabled={historicalLoading || historicalError !== null || historicalCursor === null}
            onClick={() => {
              if (!historicalLoading && !historicalError && historicalCursor) void readHistory(historicalCursor, historyEpochRef.current);
            }}>
            {historicalLoading ? "Reading…" : "Load older jobs"}
          </button>
        </div>
      )}
    </section>
  );
}
