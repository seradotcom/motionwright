import { CircleDashed, RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { pauseLocalMedia, useLocalMediaElement } from "./audioReviewPlayback";
import type {NativeAvPlayback,SavedHybridTiming,SavedMasterObservation} from "./nativeAvMedia";
import {streamClockIssue,type HybridMasterStreamClock} from "./hybridNative";
import type {SavedMasterHint} from "./savedNativeMedia";
import { closeNativeAvPlayback, openNativeAvPlayback, readNativeAvAudioQc, prepareVerifiedNativeAvReview, prepareSavedNativeAvReview, prepareSavedNativeMuxReview, readNativeAudioQcReceiptInventory, readNativeAudioQcReceipt } from "./api";
import {
  audioQcStatusLabel, audioQcUnavailableText, createNativeAvReadGuard,
  formatAudioMilli, nativeAvReadScope,
} from "./nativeAvAudioQc";
import type { DeliveryAudioQcReport, NativeAvAudioQcResponse, NativeAudioQcReceiptHint, NativeAudioQcReceiptInventoryResponse, Project } from "./types";

type NativeAvSource =
  | {exportToken:string;receiptHint?:never;muxReceiptHint?:never;sourceRevision?:never}
  | {exportToken?:never;receiptHint:NativeAudioQcReceiptHint;muxReceiptHint?:never;sourceRevision?:never}
  | {exportToken?:never;receiptHint?:never;muxReceiptHint:SavedMasterHint;sourceRevision?:number};

type PlaybackState =
  | { kind: "loading" }
  | { kind: "ready"; url: string; recoverUnsupportedStream?: () => void }
  | { kind: "native"; open: () => void; error?: string }
  | { kind: "unavailable"; message: string };

const RECOVERED_DECODE_ERROR = "This WebView could not decode the recovered original MP4.";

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
  editorialSeekSequence = 0,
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
  editorialSeekSequence?: number;
  onMediaTime?: (seconds: number) => void;
  onMediaPlay?: () => void;
  embedded?: boolean;
  editorialPlaying?: boolean;
  /** Public identity narrows the view; the opaque token owns native readback. */
  deliverableId?: string | null;
  masterSha256?: string | null;
} & NativeAvSource) {
  const [retry, setRetry] = useState(0);
  const guard = useRef(createNativeAvReadGuard());
  const selector = receiptHint
    ? "saved-receipt:"+receiptHint.decoded_measurement_receipt_id+":"+receiptHint.master_sha256
    : muxReceiptHint ? "saved-mux:"+muxReceiptHint.mux_receipt_id+":"+muxReceiptHint.master_sha256 : exportToken;
  const identity = nativeAvReadScope(project, selector, deliverableId, masterSha256);
  const timingKey = JSON.stringify([identity, sourceRevision]);
  const readKey = guard.current.viewKey(JSON.stringify([timingKey, retry]));
  const visibleKey = useRef(readKey);
  visibleKey.current = readKey;
  const [storedPlayback, storePlayback] = useState<{ key: string; value: PlaybackState } | null>(null);
  const playback: PlaybackState = storedPlayback?.key === readKey ? storedPlayback.value : { kind: "loading" };
  const setPlayback = (value: PlaybackState) => storePlayback({ key: readKey, value });
  const [storedTiming, storeTiming] = useState<{
    identity: string; readKey: string; timing?: SavedHybridTiming; observation?: SavedMasterObservation;
  } | null>(null);
  const savedHybridTiming = storedTiming?.identity===timingKey ? storedTiming.timing : undefined;
  const savedObservation = storedTiming?.readKey === readKey ? storedTiming.observation : undefined;
  const deliverySourceConfirmed = initialHybridClock !== undefined || storedTiming?.readKey === readKey;
  const clockIssue = savedHybridTiming?.status==="unavailable"
    ? "The saved MP4’s original timing report could not be verified."
    : streamClockIssue(savedHybridTiming?.clock??initialHybridClock);
  const [storedMetadata, storeMetadata] = useState<{ key: string; value: string | null } | null>(null);
  const metadata = storedMetadata?.key === readKey ? storedMetadata.value : null;
  const setMetadata = (value: string | null) => storeMetadata({ key: readKey, value });
  const localPlayer = useLocalMediaElement<HTMLVideoElement>();
  const { element: videoRef, pause: releasePlayback, ownsPlayback } = localPlayer;
  const editorSeekRef = useRef<number | null>(null);
  const handledEditorialSeek = useRef(editorialSeekSequence);
  // React Strict Mode replays effect setup/cleanup during mount. Reuse the
  // same in-flight read without caching settled media beyond the active view.
  const pendingRef = useRef<{ key: string; promise: Promise<NativeAvPlayback> } | null>(null);

  useEffect(() => {
    const ticket = guard.current.begin(readKey);
    let objectUrl: string | null = null;
    let fallbackStarted = false;
    let nativeWindowRequested: string | undefined;
    const isCurrent = () => guard.current.isCurrent(ticket, visibleKey.current);
    function playBytes(bytes: Uint8Array) {
      const media = Uint8Array.from(bytes);
      objectUrl = URL.createObjectURL(new Blob([media.buffer], { type: "video/mp4" }));
      setPlayback({ kind: "ready", url: objectUrl });
    }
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
        if(source.kind==="stream"){
          if (muxReceiptHint) {
            storeTiming({ identity: timingKey, readKey, timing: source.savedHybridTiming,
              observation: source.savedMasterObservation });
          }
          const readSmallSavedMaster = source.readSmallSavedMaster;
          const { nativeWindow, sha256: originalSha } = source;
          function chooseNativeWindow(error?: string) {
            if (!nativeWindow || !isCurrent()) return;
            setPlayback({ kind: "native", error, open: () => {
              if (!isCurrent() || nativeWindowRequested !== undefined) return;
              pauseLocalMedia();
              onMediaPlay?.();
              nativeWindowRequested = nativeWindow.streamToken;
              setPlayback({ kind: "loading" });
              void openNativeAvPlayback(project, nativeWindow.streamToken, originalSha).then(() => {
                nativeWindowRequested = undefined;
                chooseNativeWindow();
              }, () => {
                nativeWindowRequested = undefined;
                chooseNativeWindow("The original MP4 could not be played in the native window.");
              });
            } });
          }
          setPlayback({ kind: "ready", url: source.url,
            recoverUnsupportedStream: (readSmallSavedMaster || nativeWindow) && (() => {
              if (fallbackStarted || !isCurrent()) return;
              fallbackStarted = true;
              if (!readSmallSavedMaster) {
                chooseNativeWindow();
                return;
              }
              setPlayback({ kind: "loading" });
              void readSmallSavedMaster().then(bytes => {
                if (isCurrent()) playBytes(bytes);
              }).catch(() => {
                if (isCurrent()) setPlayback({ kind: "unavailable", message: RECOVERED_DECODE_ERROR });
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
      if (nativeWindowRequested !== undefined)
        void closeNativeAvPlayback(nativeWindowRequested).catch(() => {});
    };
  }, [readKey]);

  useEffect(() => {
    if (playback.kind !== "ready" || typeof seekTimeSeconds !== "number"
      || !Number.isFinite(seekTimeSeconds)) return;
    const player = videoRef.current;
    if (!player) return;
    const requested = Math.max(0, seekTimeSeconds);
    const editorialSeek = handledEditorialSeek.current !== editorialSeekSequence;
    handledEditorialSeek.current = editorialSeekSequence;
    // The decoder queues its seeking event. Preserve a seek from the media
    // controls while an older playhead sample from another player arrives.
    if (!editorialSeek && (ownsPlayback() || (player.seeking
      && (editorSeekRef.current === null || Math.abs(player.currentTime - editorSeekRef.current) >= 0.015)))) return;
    if (editorialSeek || Math.abs(player.currentTime - requested) >= 0.015) {
      // An explicit editor seek hands the clock back to the editor. Continuing
      // playback here would immediately overwrite the exact selected frame.
      releasePlayback();
      try {
        editorSeekRef.current = requested;
        player.currentTime = requested;
      } catch {
        // Some WebViews require loadedmetadata; that event re-applies the seek.
      }
    }
  }, [playback.kind, seekTimeSeconds, editorialSeekSequence, ownsPlayback, releasePlayback]);

  useLayoutEffect(() => {
    // A decoder can still emit timeupdate after pause. Release its clock
    // in the same commit that hands playback back to the editor.
    if (editorialPlaying) releasePlayback();
  }, [editorialPlaying, releasePlayback]);

  return <>
    <div className={"native-av-review" + (embedded ? " in-program" : "")}
      role="region" aria-label="Native master playback review">
      <div className="native-av-review-header">
        <strong>Native H.264/AAC review</strong>
        <span>{sourceRevision === undefined ? "Original master from source r" + project.revision + "." :
          "Historical original master from source r" + sourceRevision + "."}
          {receiptHint || muxReceiptHint ? " Recovered for local review." : reviewOnly ? " Review only; export unavailable." : ""}</span>
      </div>
      {playback.kind === "ready" ? (
        <video
          key={playback.url}
          ref={localPlayer.bind}
          src={playback.url}
          controls
          playsInline
          preload="metadata"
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
            if (Number.isFinite(video.duration)) {
              setMetadata(
                video.videoWidth + " × " + video.videoHeight + " · " +
                video.duration.toFixed(2) + " s decoded metadata",
              );
            }
          }}
          onPlay={(event) => {
            if (visibleKey.current !== readKey) { event.currentTarget.pause(); return; }
            localPlayer.claim();
            onMediaPlay?.();
          }}
          onSeeking={(event) => {
            if (visibleKey.current !== readKey) return;
            if (editorSeekRef.current !== null && Math.abs(event.currentTarget.currentTime - editorSeekRef.current) < 0.015) return;
            editorSeekRef.current = null;
            // A seek made in the media controls owns the clock; a seek applied
            // from the editor only mirrors it and cannot steal audio playback.
            localPlayer.claim();
          }}
          onSeeked={(event) => {
            if (editorSeekRef.current !== null && Math.abs(event.currentTarget.currentTime - editorSeekRef.current) < 0.015)
              editorSeekRef.current = null;
          }}
          onTimeUpdate={(event) => {
            if (visibleKey.current !== readKey || !ownsPlayback()) return;
            const current = event.currentTarget.currentTime;
            if (!Number.isFinite(current)) return;
            onMediaTime?.(current);
          }}
          onError={(event) => {
            const media = event.currentTarget;
            if (visibleKey.current !== readKey || media.getAttribute("src") !== playback.url) return;
            if (playback.recoverUnsupportedStream && media.error?.code === 4
              && (!media.currentSrc || media.currentSrc === playback.url)) {
              playback.recoverUnsupportedStream();
              return;
            }
            setPlayback({
              kind: "unavailable",
              message:
                receiptHint || muxReceiptHint ? RECOVERED_DECODE_ERROR
                : reviewOnly
                  ? "The review-only captioned MP4 cannot be decoded by this WebView. Export remains blocked until original master glyph pixels are verified on this device."
                  : "This WebView could not decode the verified MP4. Use Export verified MP4 to review the file in a compatible local player.",
            });
          }}
        />
      ) : playback.kind === "native" ? (
        <div className="native-av-review-state">
          {playback.error && <span role="alert">{playback.error}</span>}
          <button className="button compact" type="button" onClick={playback.open}>Open original in native player</button>
        </div>
      ) : playback.kind === "loading" ? (
        <div className="native-av-review-state" role="status">
          <CircleDashed size={19} aria-hidden="true" />
          <span>Checking the original master and preparing local playback…</span>
        </div>
      ) : (
        <div className="native-av-review-state" role="alert">
          <TriangleAlert size={19} aria-hidden="true" />
          <strong>Native MP4 review unavailable</strong>
          <span>{playback.message}</span>
          <button className="button compact" type="button" onClick={() => setRetry((index) => index + 1)}>
            <RefreshCw size={13} aria-hidden="true" /> Retry readback
          </button>
        </div>
      )}
      <div className="native-av-review-footnote">
        {metadata ?? "Source-bound MP4; playback availability depends on this WebView decoder."}
        {reviewOnly && <span> · Installed decoded caption glyph pixels NOT VERIFIED · publication blocked</span>}
        <span>{receiptHint || muxReceiptHint
          ? "Read-only recovery; export permissions from an earlier session are not restored."
          : embedded
          ? "Native media clock follows source-scoped editorial seeks"
          : "Independent media review · not timeline-synchronized"}</span>
      </div>
      {clockIssue&&<p className="delivery-truth-note" role="status"><strong>Review only.</strong> {clockIssue}</p>}
      {savedObservation && <div className="delivery-truth-note" role="group" aria-label="Saved original technical observation">
        <strong>Saved original technical observation</strong>
        {savedObservation.status === "observed" ? <>
          <p>{savedObservation.video.width} × {savedObservation.video.height} · {savedObservation.video.fps_num}/{savedObservation.video.fps_den} fps
            {" · "}{savedObservation.video.end_frame_exclusive - savedObservation.video.first_frame} decoded frames
            {" · "}{savedObservation.video.exact_clock ? "Exact video clock" : "Video clock differs from the saved cut"}</p>
          {savedObservation.encoding && <p>Decode report · H.264 · {savedObservation.encoding.pixel_format}
            {" · "}BT.709 primaries, transfer and matrix · limited range · Opaque decoded RGBA · AAC {savedObservation.encoding.channel_layout}</p>}
          <p>{savedObservation.audio.sample_rate} Hz · {savedObservation.audio.channels} channels
            {" · "}Starts at sample {savedObservation.audio.start_sample}
            {" · "}{savedObservation.audio.presented_samples} presented samples
            {" · "}{savedObservation.audio.authored_samples} authored samples</p>
        </> : <p>A complete decode observation is unavailable for this saved master.</p>}
        <span className="status-pill status-unknown">Effect Conformance · UNKNOWN</span>
      </div>}
      {!embedded && !muxReceiptHint && <NativeAudioQcReview project={project} selection={receiptHint ? {kind:"receipt",hint:receiptHint} : { kind: "session", exportToken }}
        deliverableId={deliverableId} masterSha256={masterSha256} />}
    </div>
    {muxReceiptHint && deliverableId && sourceRevision === undefined && deliverySourceConfirmed &&
      <NativeAudioQcHistory project={project} deliverableId={deliverableId} muxReceiptHint={muxReceiptHint}/>}
    {sourceRevision === undefined && deliverySourceConfirmed && !clockIssue && savedDelivery}
  </>;
}

type AudioQcReadState = { kind: "loading" } | { kind: "unavailable" }
  | { kind: "ready"; response: NativeAvAudioQcResponse };

/** Reopening this view always revalidates the original native report. A retained
 * token is a lookup hint, not cached QC, an export permission or app recovery. */
export function NativeAudioQcReview({ project, selection, deliverableId, masterSha256 }: {
  project: Project;
  selection: { kind: "session"; exportToken: string }
    | { kind: "receipt"; hint: NativeAudioQcReceiptHint; expectedMuxReceiptId?: string };
  deliverableId: string | null; masterSha256: string | null;
}) {
  const [retry, setRetry] = useState(0);
  const guard = useRef(createNativeAvReadGuard());
  const selector = selection.kind === "session" ? selection.exportToken
    : JSON.stringify([selection.hint.decoded_measurement_receipt_id, selection.hint.master_sha256, selection.expectedMuxReceiptId]);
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
          : readNativeAudioQcReceipt(project, deliverableId, selection.hint, selection.expectedMuxReceiptId);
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
    <header><div><strong>Final decoded audio · numeric QC</strong>
      <span>Reads the original master and measurement receipts.</span></div></header>
    {state.kind === "loading" && <p role="status">Reading the original audio report…</p>}
    {state.kind === "unavailable" && <p role="alert">
      Audio QC unavailable. The original report could not be read or its public response was invalid.
      No render, measurement or automatic retry was requested.
    </p>}
    {response?.kind === "unavailable" && <p role="status">
      Audio QC unavailable · {audioQcUnavailableText[response.reason]}
    </p>}
    {response?.kind === "not_requested" && <p role="status">
      Audio QC not requested for this master. No numeric report is available.
    </p>}
    {response?.kind === "report" && <AudioQcReport report={response.report} />}
    <button className="button compact" type="button" disabled={state.kind === "loading"}
      onClick={() => setRetry(value => value + 1)}>
      <RefreshCw size={13} aria-hidden="true" /> Read original audio QC again
    </button>
    <p className="delivery-truth-note">{selection.kind === "session"
      ? "This is a read of the same master token. It does not render, measure again, normalize audio or grant export permission. An expired app session remains unavailable until an original selector can be recovered and revalidated."
      : "This revalidates the exact original receipt and master. It does not render, measure again, reconcile uncertain work or restore playback/export permission."}</p>
  </section>;
}


type AudioQcInventoryState =
  | { kind: "idle" } | { kind: "loading" } | { kind: "error" }
  | { kind: "ready"; response: NativeAudioQcReceiptInventoryResponse };

/** Explicit discovery and selection, independent of playback/export tokens. */
export function NativeAudioQcHistory({ project, deliverableId, muxReceiptHint }: {
  project: Project; deliverableId: string; muxReceiptHint?: SavedMasterHint;
}) {
  const guard = useRef(createNativeAvReadGuard());
  const scope = JSON.stringify([project.id, project.generation, project.active_branch, project.revision, deliverableId,
    muxReceiptHint?.mux_receipt_id, muxReceiptHint?.master_sha256]);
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
  const matchingItems = (items: NativeAudioQcReceiptHint[]) => muxReceiptHint
    ? items.filter(item => item.mux_receipt_id === muxReceiptHint.mux_receipt_id
      && item.master_sha256 === muxReceiptHint.master_sha256)
    : items;
  const exactItems = matchingItems(inventory?.items ?? []);
  const selectedHint = selected?.key === readKey && exactItems.some(item =>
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
        if (muxReceiptHint && response.kind === "inventory") {
          const matching = matchingItems(response.inventory.items);
          if (matching.length === 1) setSelected({ key: readKey, hint: matching[0] });
        }
      }
    } catch {
      if (guard.current.isCurrent(ticket, visibleKey.current)) {
        setStored({ key: readKey, state: { kind: "error" } });
      }
    }
  }
  return <section className="caption-export-panel" aria-label={muxReceiptHint ? "Audio QC for this saved MP4" : "Saved audio measurement recovery"}>
    <header><div><strong>{muxReceiptHint ? "Audio QC for this saved MP4" : "Saved audio measurements"}</strong>
      <span>{muxReceiptHint ? "Reads the original measured audio for this exact mux receipt."
        : "Read original receipts for this saved source and output profile."}</span></div></header>
    <button className="button compact" type="button" disabled={state.kind === "loading"}
      onClick={() => void discover()}>{muxReceiptHint ? "Read audio QC for this master" : "Find saved audio measurements"}</button>
    {state.kind === "loading" && <p role="status">Reading original receipt references...</p>}
    {state.kind === "error" && <p role="alert">
      Saved audio measurement references are unavailable. No production or automatic retry was requested.
    </p>}
    {response?.kind === "unavailable" && <p role="status">
      Audio history unavailable: {audioQcUnavailableText[response.reason]}
    </p>}
    {inventory && muxReceiptHint && exactItems.length !== 1 && <p role="status">{exactItems.length === 0
      ? "A completed audio measurement for this exact mux receipt is unavailable."
      : "More than one audio measurement claims this mux receipt. The original report is unconfirmed."}</p>}
    {inventory && !muxReceiptHint && <>
      {inventory.items.length === 0 && <p role="status">No completed measurement reference is available for this saved profile.</p>}
      {inventory.legacy_unbound_count > 0 && <p role="status">
        {inventory.legacy_unbound_count} current-source observations have no original recovery metadata.
        Their output profile cannot be inferred; history was not rewritten.
      </p>}
      {inventory.unavailable_count > 0 && <p role="status">
        {inventory.unavailable_count} original measurement chains have incomplete or uncertain receipt histories.
        No older completion was substituted.
      </p>}
      <ul>{inventory.items.map(hint => <li key={hint.decoded_measurement_receipt_id}>
        <span>Recorded master <code>{hint.master_sha256}</code></span>
        <button className="button compact" type="button"
          onClick={() => setSelected({ key: readKey, hint })}>
          Read audio QC receipt {hint.decoded_measurement_receipt_id}
        </button>
        <button className="button compact" type="button"
          onClick={() => selectPlayback({key:readKey,hint})}
          aria-label={"Review saved MP4 receipt "+hint.decoded_measurement_receipt_id}>
          Review original MP4
        </button>
      </li>)}</ul>
    </>}
    {!muxReceiptHint && <p className="delivery-truth-note">References are not measurement proof or export permission.
      Choose an original receipt to revalidate its source, master and complete history.
      Reviewing the original MP4 creates a fresh local reader after verification;
      it does not restore export permissions or repeat production.</p>}
    {playbackHint && <NativeAvReview project={project} receiptHint={playbackHint}
      deliverableId={deliverableId} masterSha256={playbackHint.master_sha256} embedded />}
    {selectedHint && <NativeAudioQcReview project={project}
      selection={{ kind: "receipt", hint: selectedHint, expectedMuxReceiptId: muxReceiptHint?.mux_receipt_id }}
      deliverableId={deliverableId} masterSha256={selectedHint.master_sha256} />}
  </section>;
}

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
  return <>
    <p role="status"><strong>{audioQcStatusLabel[qc.status]}</strong> · {qc.status}</p>
    <div style={{ overflowX: "auto" }}>
      <table>
        <caption>Saved targets and final decoded measurements</caption>
        <thead><tr><th scope="col">Metric</th><th scope="col">Saved target</th>
          <th scope="col">Final measurement</th><th scope="col">Native numeric outcome</th></tr></thead>
        <tbody>
          <tr><th scope="row">Integrated loudness</th><td>{target(qc.target_lufs_milli, report.units.target_lufs_milli)}</td>
            <td>{formatAudioMilli(qc.measured_integrated_lufs_milli)} {report.units.integrated_lufs_milli}</td>
            <td>{audioQcStatusLabel[qc.lufs_status]}</td></tr>
          <tr><th scope="row">True peak ceiling</th><td>{target(qc.target_true_peak_millidbtp, report.units.target_true_peak_millidbtp)}</td>
            <td>{formatAudioMilli(qc.measured_true_peak_millidbtp)} {report.units.true_peak_millidbtp}</td>
            <td>{audioQcStatusLabel[qc.true_peak_status]}</td></tr>
        </tbody>
      </table>
    </div>
    <p>Loudness difference: {formatAudioMilli(qc.lufs_delta_milli)} {report.units.lufs_delta_milli}.
      Reported tolerance: ±{formatAudioMilli(qc.lufs_tolerance_milli)} {report.units.lufs_tolerance_milli}.</p>
    <p className="delivery-truth-note">These are the native numeric outcomes for the final decoded master.
      They do not certify normalization, intelligibility, listening, caption quality or human approval.</p>
    <details>
      <summary>Measurement values, actual interval and custody references</summary>
      <table>
        <caption>Public measured values · resolution {report.published_resolution.numerator}/{report.published_resolution.denominator}</caption>
        <thead><tr><th scope="col">Metric</th><th scope="col">Value</th><th scope="col">Unit</th></tr></thead>
        <tbody>{metricRows.map(([label, value, unit]) => <tr key={label}>
          <th scope="row">{label}</th><td>{formatAudioMilli(value)}</td><td>{unit}</td>
        </tr>)}</tbody>
      </table>
      <p>Method: {report.measurement_method.engine} {report.measurement_method.version};
        producer schema {report.measurement_method.producer_schema_version}.
        True peak oversampling: {report.true_peak_oversample}×.</p>
      <p>Actual decoded interval: [{decoded.sample_interval.start_sample_frame}, {decoded.sample_interval.end_sample_frame_exclusive})
        sample frames · {decoded.format} · {decoded.sample_rate_hz} Hz · {decoded.channels} channels ({decoded.channel_layout}).
        This includes any codec tail; it is not trimmed to the requested video duration.</p>
      <p>Momentary window: {windows.momentary_window_ms} ms. Short-term window: {windows.short_term_window_ms} ms.
        Both end at the decoded input end; neither is a maximum over the whole master.
        Integrated loudness and loudness range use the complete decoded input with provider gating.
        True peak and sample peak cover the complete decoded input.</p>
      <p>Saved target object: {qc.targets === null ? "absent (null)"
        : "LUFS " + originalTarget(qc.targets.target_lufs) + "; true peak dBTP " + originalTarget(qc.targets.target_true_peak_dbtp)}.
        Null values remain unavailable or not requested; they are never converted to zero.</p>
      <p>Published resolution authority: <code>{report.published_resolution.rounding_authority}</code>.</p>
      <dl style={{ overflowWrap: "anywhere" }}>
        <dt>Master SHA-256</dt><dd><code>{report.master_artifact_sha256}</code></dd>
        <dt>Final decoded WAV SHA-256</dt><dd><code>{decoded.sha256}</code></dd>
        <dt>Measurement receipt reference</dt><dd><code>{qc.measurement_receipt_id}</code></dd>
        <dt>Measurement proof digest reference</dt><dd><code>{qc.measurement_proof_sha256}</code></dd>
        <dt>Report contract</dt><dd>{report.schema} / {qc.schema}; {qc.evaluated_phase}</dd>
        <dt>Numeric evidence scope</dt><dd>{report.evidence_scope}</dd>
      </dl>
      <p>Receipt and digest references do not contain the private proof and cannot recreate it.</p>
    </details>
  </>;
}
