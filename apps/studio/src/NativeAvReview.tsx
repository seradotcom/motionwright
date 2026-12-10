import { ChevronRight, CircleDashed, RefreshCw, TriangleAlert } from "./studioIcons";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { shouldMirrorLocalMediaClock, useLocalMediaElement } from "./audioReviewPlayback";
import type {NativeAvPlayback,SavedHybridTiming} from "./nativeAvMedia";
import {streamClockIssue,type HybridMasterStreamClock} from "./hybridNative";
import type {SavedMasterHint} from "./savedNativeMedia";
import { readNativeAvAudioQc, prepareVerifiedNativeAvReview, prepareSavedNativeAvReview, prepareSavedNativeMuxReview, readNativeAudioQcReceiptInventory, readNativeAudioQcReceipt } from "./api";
import {
  audioQcStatusLabel, audioQcUnavailableText, createNativeAvReadGuard,
  formatAudioMilli, nativeAvReadScope,
} from "./nativeAvAudioQc";
import type { DeliveryAudioQcReport, NativeAvAudioQcResponse, NativeAudioQcReceiptHint, NativeAudioQcReceiptInventoryResponse, Project } from "./types";
import { Button } from "./ui";

type NativeAvSource =
  | {exportToken:string;receiptHint?:never;muxReceiptHint?:never;sourceRevision?:never}
  | {exportToken?:never;receiptHint:NativeAudioQcReceiptHint;muxReceiptHint?:never;sourceRevision?:never}
  | {exportToken?:never;receiptHint?:never;muxReceiptHint:SavedMasterHint;sourceRevision?:number};

type PlaybackState =
  | { kind: "loading" }
  | { kind: "ready"; url: string; recoverUnsupportedStream?: () => void }
  | { kind: "unavailable"; message: string };

const recoveredDecodeError = "This WebView could not decode the recovered original MP4.";
const recoveredReadError = "The original MP4 could not be verified for playback in this WebView.";

/**
 * Real H.264/AAC MP4 bytes from the existing Semwright owner artifact.
 * The browser receives no host path. Original bytes arrive through bounded,
 * independently rechecked media ranges or the legacy small binary IPC reply.
 */
export default function NativeAvReview({
  project,
  exportToken,
  receiptHint,
  muxReceiptHint,
  sourceRevision,
  reviewOnly = false,
  initialHybridClock,
  savedDelivery,
  seekTimeSeconds,
  playheadMediaClock,
  onMediaTime,
  onMediaPlay,
  embedded = false,
  editorialPlaying = false,
  deliverableId = null,
  masterSha256 = null,
}: {
  project: Project;
  /** Owner source SHA passed, but no installed decoded caption glyph proof. */
  reviewOnly?: boolean;
  initialHybridClock?: HybridMasterStreamClock;
  savedDelivery?: ReactNode;
  /** Optional exact Film output-relative time when embedded in Program. */
  seekTimeSeconds?: number;
  playheadMediaClock?: symbol | null;
  onMediaTime?: (seconds: number, mediaClock: symbol) => void;
  onMediaPlay?: () => void;
  embedded?: boolean;
  editorialPlaying?: boolean;
  /** Public identity narrows the view; the opaque token owns native readback. */
  deliverableId?: string | null;
  masterSha256?: string | null;
} & NativeAvSource) {
  const [retry, setRetry] = useState<{ index: number; scope: string | null }>({ index: 0, scope: null });
  const retryButton = useRef<HTMLButtonElement>(null);
  const lastRetryRead = useRef<string | null>(null);
  const guard = useRef(createNativeAvReadGuard());
  const selector = receiptHint
    ? "saved-receipt:"+receiptHint.decoded_measurement_receipt_id+":"+receiptHint.master_sha256
    : muxReceiptHint ? JSON.stringify(["saved-mux", muxReceiptHint.mux_receipt_id, muxReceiptHint.master_sha256, sourceRevision]) : exportToken;
  const identity = nativeAvReadScope(project, selector, deliverableId, masterSha256);
  const timingKey = JSON.stringify(identity);
  const readKey = guard.current.viewKey(JSON.stringify([identity, retry.index]));
  const visibleKey = useRef(readKey);
  visibleKey.current = readKey;
  const [storedPlayback, storePlayback] = useState<{ key: string; value: PlaybackState } | null>(null);
  const playback: PlaybackState = storedPlayback?.key === readKey ? storedPlayback.value : { kind: "loading" };
  const setPlayback = (value: PlaybackState) => storePlayback({ key: readKey, value });
  const [storedTiming, storeTiming] = useState<{
    identity: string; readKey: string; timing?: SavedHybridTiming;
  } | null>(null);
  const savedHybridTiming = storedTiming?.identity===timingKey ? storedTiming.timing : undefined;
  const deliverySourceConfirmed = initialHybridClock !== undefined || storedTiming?.readKey === readKey;
  const clockIssue = savedHybridTiming?.status==="unavailable"
    ? "The saved MP4’s original timing report could not be verified."
    : streamClockIssue(savedHybridTiming?.clock??initialHybridClock);
  const [storedMetadata, storeMetadata] = useState<{ key: string; value: string | null } | null>(null);
  const metadata = storedMetadata?.key === readKey ? storedMetadata.value : null;
  const setMetadata = (value: string | null) => storeMetadata({ key: readKey, value });
  const retryPending = retry.scope === timingKey && playback.kind !== "unavailable" && metadata === null;
  const showReadProgress = playback.kind === "loading" || retryPending;
  const localPlayer = useLocalMediaElement<HTMLVideoElement>();
  const videoRef = localPlayer.element;
  const publishMediaTime = (element: HTMLVideoElement) => {
    const mediaClock = localPlayer.clock();
    if (mediaClock && Number.isFinite(element.currentTime)) onMediaTime?.(element.currentTime, mediaClock);
  };
  const editorSeekRef = useRef<number | null>(null);
  // React Strict Mode replays effect setup/cleanup during mount. Reuse the
  // same in-flight read without caching settled media beyond the active view.
  const pendingRef = useRef<{ key: string; promise: Promise<NativeAvPlayback> } | null>(null);

  useEffect(() => {
    if (retry.scope !== null && retry.scope !== timingKey) {
      setRetry((current) => ({ ...current, scope: null }));
    }
    const ticket = guard.current.begin(readKey);
    let objectUrl: string | null = null;
    let fallbackStarted = false;
    const isCurrent = () => guard.current.isCurrent(ticket, visibleKey.current);
    const playBytes = (bytes: Uint8Array) => {
      const media = Uint8Array.from(bytes);
      objectUrl = URL.createObjectURL(new Blob([media.buffer], { type: "video/mp4" }));
      setPlayback({ kind: "ready", url: objectUrl });
    };
    setPlayback({ kind: "loading" });
    setMetadata(null);
    editorSeekRef.current = null;
    const existing = pendingRef.current;
    const promise = existing?.key === readKey ? existing.promise
      : receiptHint
        ? deliverableId === null ? Promise.reject(new Error("Saved output profile unavailable."))
          : prepareSavedNativeAvReview(project, deliverableId, receiptHint)
        : muxReceiptHint
          ? deliverableId === null ? Promise.reject(new Error("Saved output profile unavailable."))
            : prepareSavedNativeMuxReview(project, deliverableId, muxReceiptHint, sourceRevision)
          : prepareVerifiedNativeAvReview(project, exportToken, deliverableId, masterSha256);
    if (!existing || existing.key !== readKey) {
      pendingRef.current = { key: readKey, promise };
      const release = () => {
        if (pendingRef.current?.promise === promise) pendingRef.current = null;
      };
      // Both fulfillment and rejection release the deduplicated request.
      void promise.then(release, release);
    }
    void promise
      .then((source) => {
        if (!isCurrent()) return;
        if (source.kind === "stream") {
          if (muxReceiptHint) {
            storeTiming({ identity: timingKey, readKey, timing: source.savedHybridTiming });
          }
          const readSmallSavedMaster = source.readSmallSavedMaster;
          setPlayback({
            kind: "ready",
            url: source.url,
            recoverUnsupportedStream: readSmallSavedMaster && (() => {
              if (fallbackStarted || !isCurrent()) return;
              fallbackStarted = true;
              setPlayback({ kind: "loading" });
              void readSmallSavedMaster().then(bytes => {
                if (isCurrent()) playBytes(bytes);
              }).catch(() => {
                if (isCurrent()) setPlayback({ kind: "unavailable", message: recoveredReadError });
              });
            }),
          });
        } else {
          playBytes(source.bytes);
        }
      })
      .catch(() => {
        if (isCurrent()) {
          setPlayback({
            kind: "unavailable",
            message: "The original master could not be read in this session. No render or measurement was requested.",
          });
        }
      });
    return () => {
      guard.current.cancel(ticket);
      if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
    };
  }, [readKey]);

  useEffect(() => {
    if (playback.kind !== "ready" || typeof seekTimeSeconds !== "number"
      || !Number.isFinite(seekTimeSeconds)) return;
    const player = videoRef.current;
    if (!player) return;
    const requested = Math.max(0, seekTimeSeconds);
    const mirroringSeek = editorSeekRef.current !== null
      && Math.abs(player.currentTime - editorSeekRef.current) < 0.015;
    if (!shouldMirrorLocalMediaClock(playheadMediaClock, player, mirroringSeek)) return;
    if (Math.abs(player.currentTime - requested) >= 0.015) {
      // An explicit editor seek hands the clock back to the editor. Continuing
      // playback here would immediately overwrite the exact selected frame.
      player.pause();
      try {
        editorSeekRef.current = requested;
        player.currentTime = requested;
      } catch {
        // Some WebViews require loadedmetadata; that event re-applies the seek.
      }
    }
  }, [playback.kind, playheadMediaClock, seekTimeSeconds]);

  useEffect(() => {
    if (editorialPlaying) videoRef.current?.pause();
  }, [editorialPlaying]);

  return <>
    <div className={"native-av-review" + (embedded ? " in-program" : "")}
      role="region" aria-label="Native master playback review">
      <div className="native-av-review-header">
        <strong>{muxReceiptHint ? "H.264/AAC" : "Native H.264/AAC review"}</strong>
        {!muxReceiptHint && <span>Original master from source r{project.revision}.{reviewOnly ? " Review only; export unavailable." : ""}</span>}
      </div>
      <div className="native-av-review-body">
        <div className={showReadProgress ? "native-av-review-state" : "sr-only"}
          role="status" aria-label="Original MP4 readback">
          {showReadProgress && <>
            <CircleDashed size={19} aria-hidden="true" />
            <span>{playback.kind === "loading"
              ? "Checking the original master…"
              : "Preparing local playback…"}</span>
          </>}
        </div>
        {playback.kind === "unavailable" && (
          <div className="native-av-review-state" role="alert">
            <TriangleAlert size={19} aria-hidden="true" />
            <strong>Native MP4 review unavailable</strong>
            <span>{playback.message}</span>
          </div>
        )}
        {(retryPending || playback.kind === "unavailable") && (
          <Button size="compact" ref={retryButton} className="button compact native-av-retry"
            aria-disabled={retryPending || undefined} onClick={() => {
              if (playback.kind !== "unavailable" || lastRetryRead.current === readKey) return;
              lastRetryRead.current = readKey;
              setRetry((current) => ({ index: current.index + 1, scope: timingKey }));
            }}>
            <RefreshCw size={13} aria-hidden="true" /> Retry readback
          </Button>
        )}
        {playback.kind === "ready" && (
          <video
            key={playback.url}
            ref={localPlayer.bind}
            src={playback.url}
            controls
            playsInline
            preload="metadata"
            tabIndex={0}
            aria-label="Verified native MP4 review player"
            onLoadedMetadata={(event) => {
              if (visibleKey.current !== readKey) return;
              const video = event.currentTarget;
              if (typeof seekTimeSeconds === "number" && Number.isFinite(seekTimeSeconds)
                && Number.isFinite(video.duration)) {
                try {
                  editorSeekRef.current = Math.max(0, Math.min(seekTimeSeconds, video.duration));
                  video.currentTime = editorSeekRef.current;
                } catch {
                  // Some native decoders reject seeks until the initial frame is ready.
                }
              }
              if (retryPending && document.activeElement === retryButton.current) video.focus();
              setMetadata(Number.isFinite(video.duration)
                ? video.videoWidth + " × " + video.videoHeight + ", " + video.duration.toFixed(2) + " s"
                : "");
            }}
            onPlay={(event) => {
              if (event.currentTarget.paused) return;
              if (visibleKey.current !== readKey) { event.currentTarget.pause(); return; }
              editorSeekRef.current = null;
              localPlayer.claim();
              onMediaPlay?.();
              publishMediaTime(event.currentTarget);
            }}
            onSeeking={(event) => {
              if (visibleKey.current !== readKey) return;
              if (editorSeekRef.current !== null && Math.abs(event.currentTarget.currentTime - editorSeekRef.current) < 0.015) return;
              editorSeekRef.current = null;
              // A seek made in the media controls owns the clock; a seek applied
              // from the editor only mirrors it and cannot steal audio playback.
              localPlayer.claim();
              publishMediaTime(event.currentTarget);
            }}
            onTimeUpdate={(event) => {
              if (visibleKey.current === readKey && editorSeekRef.current === null) {
                publishMediaTime(event.currentTarget);
              }
            }}
            onError={event => {
              const media = event.currentTarget;
              if (visibleKey.current !== readKey || media.getAttribute("src") !== playback.url) return;
              if (playback.recoverUnsupportedStream && media.error?.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
                && (!media.currentSrc || media.currentSrc === playback.url)) {
                playback.recoverUnsupportedStream();
                return;
              }
              setPlayback({
                kind: "unavailable",
                message:
                  receiptHint || muxReceiptHint ? recoveredDecodeError
                  : reviewOnly
                    ? "The review-only captioned MP4 cannot be decoded by this WebView. Export remains blocked until original master glyph pixels are verified on this device."
                    : "This WebView could not decode the verified MP4. Use Export verified MP4 to review the file in a compatible local player.",
              });
            }}
          />
        )}
      </div>
      <div className="native-av-review-footnote">
        {metadata && <span>{metadata}</span>}
        {reviewOnly && <strong className="native-av-caption-warning">Caption playback needs verification. Export remains blocked.</strong>}
        <span>{sourceRevision !== undefined ? "Earlier revision, review only." : receiptHint || muxReceiptHint
          ? playback.kind === "ready" && metadata !== null
            ? "Recovered for review. Export requires fresh permission."
            : "Export requires fresh permission."
          : embedded
          ? "Playback follows the editor when you seek."
          : "Playback has its own clock."}</span>
      </div>
      {clockIssue&&<p className="delivery-truth-note" role="status"><strong>Review only.</strong> {clockIssue}</p>}
      {!embedded && !muxReceiptHint && !receiptHint && <NativeAudioQcReview project={project}
        selection={{ kind: "session", exportToken }} deliverableId={deliverableId} masterSha256={masterSha256} />}
    </div>
    {deliverySourceConfirmed && !clockIssue && savedDelivery}
  </>;
}

type AudioQcReadState = { kind: "loading" } | { kind: "unavailable" }
  | { kind: "ready"; response: NativeAvAudioQcResponse };

/** Reopening this view always revalidates the original native report. A retained
 * token is a lookup hint, not cached QC, an export permission or app recovery. */
export function NativeAudioQcReview({ project, selection, deliverableId, masterSha256 }: {
  project: Project;
  selection: { kind: "session"; exportToken: string } | { kind: "receipt"; hint: NativeAudioQcReceiptHint };
  deliverableId: string | null; masterSha256: string | null;
}) {
  const [retry, setRetry] = useState(0);
  const guard = useRef(createNativeAvReadGuard());
  const selector = selection.kind === "session" ? selection.exportToken
    : JSON.stringify([selection.hint.decoded_measurement_receipt_id, selection.hint.master_sha256]);
  const identity = JSON.stringify([selection.kind, nativeAvReadScope(project, selector, deliverableId, masterSha256)]);
  const readKey = guard.current.viewKey(JSON.stringify([identity, retry]));
  const visibleKey = useRef(readKey);
  visibleKey.current = readKey;
  const [stored, setStored] = useState<{ key: string; value: AudioQcReadState } | null>(null);
  const state: AudioQcReadState = stored?.key === readKey ? stored.value : { kind: "loading" };
  const pending = useRef<{ key: string; promise: Promise<NativeAvAudioQcResponse> } | null>(null);
  useEffect(() => {
    const ticket = guard.current.begin(readKey);
    setStored({ key: readKey, value: { kind: "loading" } });
    const previous = pending.current;
    const promise = previous?.key === readKey ? previous.promise
      : selection.kind === "session"
        ? readNativeAvAudioQc(project, selection.exportToken, masterSha256)
        : deliverableId === null ? Promise.reject(new Error("Output profile unavailable"))
          : readNativeAudioQcReceipt(project, deliverableId, selection.hint);
    if (!previous || previous.key !== readKey) {
      pending.current = { key: readKey, promise };
      const release = () => { if (pending.current?.promise === promise) pending.current = null; };
      void promise.then(release, release);
    }
    void promise.then(response => {
      if (guard.current.isCurrent(ticket, visibleKey.current)) {
        setStored({ key: readKey, value: { kind: "ready", response } });
      }
    }, () => {
      if (guard.current.isCurrent(ticket, visibleKey.current)) {
        setStored({ key: readKey, value: { kind: "unavailable" } });
      }
    });
    return () => guard.current.cancel(ticket);
  }, [readKey]);
  const response = state.kind === "ready" ? state.response : null;
  return <section aria-label="Native numeric audio QC" className="caption-export-panel">
    <header><div><strong>Final audio quality</strong></div></header>
    {state.kind === "loading" && <p role="status">Reading the original audio report…</p>}
    {state.kind === "unavailable" && <p role="alert">
      Audio QC unavailable. The original report could not be read or its public response was invalid.
      No render, measurement or automatic retry was requested.
    </p>}
    {response?.kind === "unavailable" && <p role="status">
      Audio QC unavailable. {audioQcUnavailableText[response.reason]}
    </p>}
    {response?.kind === "not_requested" && <p role="status">
      Audio QC not requested for this master. No numeric report is available.
    </p>}
    {response?.kind === "report" && <AudioQcReport report={response.report} />}
    <Button size="compact" className="button compact" disabled={state.kind === "loading"}
      onClick={() => setRetry(value => value + 1)}>
      <RefreshCw size={13} aria-hidden="true" /> Read original audio QC again
    </Button>
  </section>;
}


type AudioQcInventoryState =
  | { kind: "idle" } | { kind: "loading" } | { kind: "error" }
  | { kind: "ready"; response: NativeAudioQcReceiptInventoryResponse };

/** Explicit discovery and selection, independent of playback/export tokens. */
export function NativeAudioQcHistory({ project, deliverableId }: {
  project: Project; deliverableId: string;
}) {
  const guard = useRef(createNativeAvReadGuard());
  const scope = JSON.stringify([project.id, project.generation, project.active_branch, project.revision, deliverableId]);
  const readKey = guard.current.viewKey(scope);
  const visibleKey = useRef(readKey);
  visibleKey.current = readKey;
  const active = useRef<{ scope: string } | null>(null);
  const [stored, setStored] = useState<{ key: string; state: AudioQcInventoryState } | null>(null);
  const [selected, setSelected] = useState<{ key: string; hint: NativeAudioQcReceiptHint } | null>(null);
  const [playbackSelection, selectPlayback] = useState<{key:string;hint:NativeAudioQcReceiptHint}|null>(null);
  const state = stored?.key === readKey ? stored.state : { kind: "idle" as const };
  const response = state.kind === "ready" ? state.response : null;
  const inventory = response?.kind === "inventory" ? response.inventory : null;
  const selectedHint = selected?.key === readKey && inventory?.items.some(item =>
    item.decoded_measurement_receipt_id === selected.hint.decoded_measurement_receipt_id
    && item.master_sha256 === selected.hint.master_sha256) ? selected.hint : null;
  const playbackHint = playbackSelection?.key === readKey && inventory?.items.some(item =>
    item.decoded_measurement_receipt_id === playbackSelection.hint.decoded_measurement_receipt_id
    && item.master_sha256 === playbackSelection.hint.master_sha256) ? playbackSelection.hint : null;
  useEffect(() => () => {
    if (active.current) guard.current.cancel(active.current);
  }, [readKey]);
  async function discover() {
    const ticket = guard.current.begin(readKey);
    active.current = ticket;
    setSelected(null);
    selectPlayback(null);
    setStored({ key: readKey, state: { kind: "loading" } });
    try {
      const response = await readNativeAudioQcReceiptInventory(project, deliverableId);
      if (guard.current.isCurrent(ticket, visibleKey.current)) {
        setStored({ key: readKey, state: { kind: "ready", response } });
      }
    } catch {
      if (guard.current.isCurrent(ticket, visibleKey.current)) {
        setStored({ key: readKey, state: { kind: "error" } });
      }
    }
  }
  return <section className="caption-export-panel delivery-artifact" aria-label="Saved audio measurement recovery">
    <header>
      <div><strong>Saved audio measurements</strong><span>Recover the audio checks for a completed master.</span></div>
      <Button className="button" disabled={state.kind === "loading"}
        onClick={() => void discover()}>Find saved audio measurements</Button>
    </header>
    {state.kind === "loading" && <p role="status">Reading original receipt references...</p>}
    {state.kind === "error" && <p role="alert">
      Saved audio measurement references are unavailable. No production or automatic retry was requested.
    </p>}
    {response?.kind === "unavailable" && <p role="status">
      Audio history unavailable: {audioQcUnavailableText[response.reason]}
    </p>}
    {inventory && <>
      {inventory.items.length === 0 && <p role="status">No completed measurement reference is available for this saved profile.</p>}
      {inventory.legacy_unbound_count > 0 && <p role="status">
        {inventory.legacy_unbound_count} current-source observations have no original recovery metadata.
        Their output profile cannot be inferred; history was not rewritten.
      </p>}
      {inventory.unavailable_count > 0 && <p role="status">
        {inventory.unavailable_count} original measurement chains have an incomplete or unavailable latest observation.
        No older completion was substituted.
      </p>}
      <ul>{inventory.items.map(hint => <li key={hint.decoded_measurement_receipt_id}>
        <span>Recorded master <code>{hint.master_sha256}</code></span>
        <Button size="compact" className="button compact"
          onClick={() => setSelected({ key: readKey, hint })}>
          Read audio QC receipt {hint.decoded_measurement_receipt_id}
        </Button>
        <Button size="compact" className="button compact"
          onClick={() => selectPlayback({key:readKey,hint})}
          aria-label={"Review saved MP4 receipt "+hint.decoded_measurement_receipt_id}>
          Review original MP4
        </Button>
      </li>)}</ul>
    </>}
    {inventory && inventory.items.length > 0 && <p className="delivery-truth-note">
      Choose a receipt to verify the master and read its saved measurements.
    </p>}
    {playbackHint && <NativeAvReview project={project} receiptHint={playbackHint}
      deliverableId={deliverableId} masterSha256={playbackHint.master_sha256} />}
    {selectedHint && <NativeAudioQcReview project={project}
      selection={{ kind: "receipt", hint: selectedHint }}
      deliverableId={deliverableId} masterSha256={selectedHint.master_sha256} />}
  </section>;
}

const metricOutcomeLabel = {
  ...audioQcStatusLabel,
  within_targets: "Within target",
  outside_targets: "Outside target",
};

function AudioQcReport({ report }: { report: DeliveryAudioQcReport }) {
  const { qc, decoded_input: decoded, measurement_windows: windows, measured_levels: levels } = report;
  const metricRows = [
    ["Integrated loudness", levels.integrated_lufs_milli, report.units.integrated_lufs_milli],
    ["Momentary loudness at input end", levels.momentary_lufs_milli, report.units.momentary_lufs_milli],
    ["Short-term loudness at input end", levels.short_term_lufs_milli, report.units.short_term_lufs_milli],
    ["Loudness range", levels.loudness_range_milli, report.units.loudness_range_milli],
    ["True peak", levels.true_peak_millidbtp, report.units.true_peak_millidbtp],
    ["Sample peak", levels.sample_peak_millidbfs, report.units.sample_peak_millidbfs],
  ] as const;
  const target = (value: number | null, unit: string) => value === null
    ? "Not requested (null)" : formatAudioMilli(value) + " " + unit;
  const originalTarget = (value: number | null) => value === null ? "null" : String(value);
  return <div className="native-audio-qc-report">
    <p role="status" className="native-audio-qc-outcome" data-outcome={qc.status}>
      <strong>{audioQcStatusLabel[qc.status]}</strong>
    </p>
    <table>
      <caption className="sr-only">Saved targets and final decoded measurements</caption>
      <thead><tr><th scope="col">Metric</th><th scope="col">Saved target</th>
        <th scope="col">Measured</th><th scope="col">Result</th></tr></thead>
      <tbody>
        <tr><th scope="row">Integrated loudness</th><td>{target(qc.target_lufs_milli, report.units.target_lufs_milli)}</td>
          <td>{formatAudioMilli(qc.measured_integrated_lufs_milli)} {report.units.integrated_lufs_milli}</td>
          <td>{metricOutcomeLabel[qc.lufs_status]}</td></tr>
        <tr><th scope="row">True peak ceiling</th><td>{target(qc.target_true_peak_millidbtp, report.units.target_true_peak_millidbtp)}</td>
          <td>{formatAudioMilli(qc.measured_true_peak_millidbtp)} {report.units.true_peak_millidbtp}</td>
          <td>{metricOutcomeLabel[qc.true_peak_status]}</td></tr>
      </tbody>
    </table>
    <p className="delivery-truth-note">Listening and caption review are separate from these measurements.</p>
    <details>
      <summary><ChevronRight size={15} aria-hidden="true" /> Measurement details</summary>
      <p>Loudness difference: {formatAudioMilli(qc.lufs_delta_milli)} {report.units.lufs_delta_milli}.
        Reported tolerance: ±{formatAudioMilli(qc.lufs_tolerance_milli)} {report.units.lufs_tolerance_milli}.</p>
      <table>
        <caption>Measured values</caption>
        <thead><tr><th scope="col">Metric</th><th scope="col">Value</th><th scope="col">Unit</th></tr></thead>
        <tbody>{metricRows.map(([label, value, unit]) => <tr key={label}>
          <th scope="row">{label}</th><td>{formatAudioMilli(value)}</td><td>{unit}</td>
        </tr>)}</tbody>
      </table>
      <p>Method: {report.measurement_method.engine} {report.measurement_method.version};
        producer schema {report.measurement_method.producer_schema_version}.
        True peak oversampling: {report.true_peak_oversample}×.</p>
      <p>Actual decoded interval: [{decoded.sample_interval.start_sample_frame}, {decoded.sample_interval.end_sample_frame_exclusive}) sample frames.
        This includes any codec tail; it is not trimmed to the requested video duration.</p>
      <p>{decoded.format} at {decoded.sample_rate_hz} Hz, {decoded.channels} channels ({decoded.channel_layout}).</p>
      <p>Momentary window: {windows.momentary_window_ms} ms. Short-term window: {windows.short_term_window_ms} ms.
        Both end at the decoded input end; neither is a maximum over the whole master.
        Integrated loudness and loudness range use the complete decoded input with provider gating.
        True peak and sample peak cover the complete decoded input.</p>
      <p>Saved target object: {qc.targets === null ? "absent (null)"
        : "LUFS " + originalTarget(qc.targets.target_lufs) + "; true peak dBTP " + originalTarget(qc.targets.target_true_peak_dbtp)}.
        Null values remain unavailable or not requested; they are never converted to zero.</p>
      <p>Published resolution: {report.published_resolution.numerator}/{report.published_resolution.denominator}.
        Rounding authority: <code>{report.published_resolution.rounding_authority}</code>.</p>
      <dl>
        <dt>Master SHA-256</dt><dd><code>{report.master_artifact_sha256}</code></dd>
        <dt>Final decoded WAV SHA-256</dt><dd><code>{decoded.sha256}</code></dd>
        <dt>Measurement receipt reference</dt><dd><code>{qc.measurement_receipt_id}</code></dd>
        <dt>Measurement proof digest reference</dt><dd><code>{qc.measurement_proof_sha256}</code></dd>
        <dt>Report contract</dt><dd>{report.schema} / {qc.schema}; {qc.evaluated_phase}</dd>
        <dt>Numeric evidence scope</dt><dd>{report.evidence_scope}</dd>
      </dl>
      <p>Receipt and digest references do not contain the private proof and cannot recreate it.</p>
    </details>
  </div>;
}
