import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { readSavedMotionCaptureInventory } from "./api";
import { revealDeliverySection } from "./deliveryNavigation";
import { createNativeAvReadGuard } from "./nativeAvAudioQc";
import type { SavedMotionCaptureHint, SavedMotionCaptureInventory, SavedMotionContinuationHint } from "./savedMotionCapture";
import type { Project } from "./types";

type Discovery = { kind: "idle" | "loading" | "error" }
  | { kind: "ready"; inventory: SavedMotionCaptureInventory };
type ReopenOutcome = "reopened" | "unavailable" | "stale";

export default function SavedMotionCapture({
  project, deliverableId, blocked, busy, continuing, admissionReady, waitingRequestId, hasCurrentCapture,
  onRecover, onContinue,
}: {
  project: Project;
  deliverableId: string;
  blocked: boolean;
  busy: boolean;
  continuing: boolean;
  admissionReady: boolean;
  waitingRequestId?: string;
  hasCurrentCapture: boolean;
  onRecover(hint: SavedMotionCaptureHint): Promise<ReopenOutcome>;
  onContinue(hint: SavedMotionContinuationHint): void;
}) {
  const guard = useRef(createNativeAvReadGuard());
  const key = guard.current.viewKey(JSON.stringify([
    project.id, project.generation, project.active_branch, project.revision, deliverableId, blocked,
  ]));
  const visible = useRef(key);
  visible.current = key;
  const active = useRef<{ scope: string } | null>(null);
  const feedbackFocus = useRef<{ key: string; launcher: HTMLButtonElement; reopen: boolean } | null>(null);
  const readResult = useRef<HTMLDivElement>(null);
  const reopenResult = useRef<HTMLParagraphElement>(null);
  const readId = useId();
  const reopenId = useId();
  const [stored, setStored] = useState<{ key: string; state: Discovery } | null>(null);
  const [reopened, setReopened] = useState<{ key: string; kind: ReopenOutcome | "loading" } | null>(null);
  const state = stored?.key === key ? stored.state : { kind: "idle" as const };
  const reopenState = reopened?.key === key ? reopened.kind : null;
  const capture = state.kind === "ready" ? state.inventory.capture : null;
  const continuation = state.kind === "ready" && !hasCurrentCapture ? state.inventory.continuation : undefined;
  const waitingForDifferentRender = Boolean(continuation && waitingRequestId && waitingRequestId !== continuation.request_id);
  const canContinue = admissionReady && !waitingForDifferentRender;
  const loading = state.kind === "loading";
  const reopening = reopenState === "loading";
  const showReadResult = state.kind === "error" || (state.kind === "ready" && (!!capture || !!continuation || !hasCurrentCapture));
  const showReopenResult = reopenState === "reopened" || reopenState === "unavailable";
  useEffect(() => () => {
    const ticket = active.current;
    if (ticket?.scope === key) {
      guard.current.cancel(ticket);
      active.current = null;
    }
  }, [key]);
  useLayoutEffect(() => {
    const focus = feedbackFocus.current;
    if (!focus) return;
    feedbackFocus.current = null;
    if (focus.key !== key || document.activeElement !== focus.launcher) return;
    const target = focus.reopen ? reopenResult.current : readResult.current;
    if (target && !revealDeliverySection(target)) target.focus();
  }, [key, reopenState, state]);

  async function discover(launcher: HTMLButtonElement) {
    if (blocked || busy || active.current) return;
    const ticket = guard.current.begin(key);
    active.current = ticket;
    setStored({ key, state: { kind: "loading" } });
    setReopened(null);
    let next: Discovery;
    try {
      const inventory = await readSavedMotionCaptureInventory(project, deliverableId);
      next = { kind: "ready", inventory };
    } catch {
      next = { kind: "error" };
    }
    if (guard.current.isCurrent(ticket, visible.current)) {
      feedbackFocus.current = { key, launcher, reopen: false };
      setStored({ key, state: next });
    }
    guard.current.cancel(ticket);
    if (active.current === ticket) active.current = null;
  }

  async function reopen(hint: SavedMotionCaptureHint, launcher: HTMLButtonElement) {
    if (blocked || busy || active.current) return;
    const ticket = guard.current.begin(key);
    active.current = ticket;
    setReopened({ key, kind: "loading" });
    let kind: ReopenOutcome;
    try {
      kind = await onRecover(hint);
    } catch {
      kind = "unavailable";
    }
    if (guard.current.isCurrent(ticket, visible.current)) {
      feedbackFocus.current = { key, launcher, reopen: true };
      setReopened({ key, kind });
    }
    guard.current.cancel(ticket);
    if (active.current === ticket) active.current = null;
  }

  return <section className="caption-export-panel saved-motion-capture" aria-label="Saved Motion Canvas capture">
    <header><strong>Saved Motion Canvas capture</strong></header>
    <button type="button" className="button compact" disabled={blocked || busy || reopening}
      aria-disabled={loading} aria-busy={loading} aria-describedby={showReadResult ? readId : undefined}
      onClick={event => { void discover(event.currentTarget); }}>
      {loading ? "Reading saved capture…" : "Find saved capture"}
    </button>
    {showReadResult && <div id={readId} ref={readResult} className="saved-capture-feedback" tabIndex={-1}
      role={state.kind === "error" ? "alert" : "status"}>
      {state.kind === "error" ? "Could not check the capture. Check the original connection and try again."
        : waitingForDifferentRender ? "Check the other unconfirmed render before continuing this one."
        : continuation ? (continuation.completed_segments === 0 ? "Ready to continue the first segment."
          : <>{continuation.completed_segments} of {continuation.segment_count} segments verified.</>)
        : capture ? <><strong>Saved capture found</strong>
          <p>{capture.segment_count} {capture.segment_count === 1 ? "segment" : "segments"}, {capture.frame_count} frames,{" "}
            {(capture.frame_count * capture.fps_den / capture.fps_num).toFixed(2)} s</p></>
        : "No saved capture is available for this profile."}
    </div>}
    {capture && <button type="button" className="button button-primary compact"
      disabled={blocked || (busy && !reopening) || loading} aria-disabled={reopening} aria-busy={reopening}
      aria-describedby={showReopenResult ? reopenId : undefined}
      onClick={event => { void reopen(capture, event.currentTarget); }}>
      {reopening ? "Verifying saved frames…" : "Reopen saved capture"}
    </button>}
    {continuation && <button type="button" className="button button-primary compact"
      disabled={blocked || ((busy || !canContinue) && !continuing) || loading}
      aria-busy={continuing} aria-disabled={continuing} aria-describedby={readId}
      onClick={() => { if (canContinue && !busy) onContinue(continuation); }}>
      {continuing ? "Continuing render…" : "Continue render"}
    </button>}
    {showReopenResult && capture && <p id={reopenId} ref={reopenResult} className="saved-capture-feedback" tabIndex={-1}
      role={reopenState === "unavailable" ? "alert" : "status"}>
      {reopenState === "reopened"
        ? "Saved native capture reopened: " + capture.frame_count + " original frames are ready for preview."
        : "Could not reopen the saved frames. Try again with the original connection."}
    </p>}
  </section>;
}
