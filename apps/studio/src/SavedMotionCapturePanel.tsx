import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { readSavedMotionCaptureInventory, readSavedMotionJobCapture } from "./api";
import { revealDeliverySection } from "./deliveryNavigation";
import { createNativeAvReadGuard } from "./nativeAvAudioQc";
import type { SavedMotionCaptureHandoff, SavedMotionCaptureHint, SavedMotionCaptureInventory, SavedMotionContinuationHint } from "./savedMotionCapture";
import type { Project } from "./types";
import { Button } from "./ui";

type Discovery = { kind: "idle" | "loading" | "error" | "changed" }
  | { kind: "ready"; inventory: SavedMotionCaptureInventory };
type ReopenOutcome = "reopened" | "unavailable" | "stale";
type BlockingRender = { requestId: string; openJobs: () => void };

const captureCopy = {
  partialTitle: "Saved render found",
  partialProgress: (completed: number, count: number) => completed === 0
    ? "The first segment is prepared." : completed + " of " + count + " segments verified.",
  preparedHelp: "Studio requests permission before rendering the first segment.",
  partialHelp: "Studio keeps the verified segments and requests permission to render the rest.",
  waiting: "Continue is available after the render status is clear.",
  anotherRender: "Check the other unconfirmed render before continuing this one.",
  inspectBlocker: "Open blocking render job",
  handoff: "Check this saved render before continuing.",
  findRender: "Check saved render",
  completed: "Saved render completed",
  completedHelp: "Reopen the verified frames from the original render.",
  changed: "The original saved render could not be confirmed. Return to Jobs and open its source profile to check the current captures.",
  reopenError: "The saved frames could not be reopened. Retry this capture or check the original connection.",
};

export default function SavedMotionCapture({
  project, deliverableId, blocked, busy, continuing, admissionReady, waitingRequestId, blockingRender, hasCurrentCapture,
  continuationError, requestedRender, onRecover, onContinue,
}: {
  project: Project;
  deliverableId: string;
  blocked: boolean;
  busy: boolean;
  continuing: boolean;
  admissionReady: boolean;
  waitingRequestId?: string;
  blockingRender?: BlockingRender;
  hasCurrentCapture: boolean;
  continuationError: string | null;
  requestedRender?: SavedMotionCaptureHandoff;
  onRecover(hint: SavedMotionCaptureHint): Promise<ReopenOutcome>;
  onContinue(hint: SavedMotionContinuationHint): void;
}) {
  const guard = useRef(createNativeAvReadGuard());
  const key = guard.current.viewKey(JSON.stringify([
    project.id, project.generation, project.active_branch, project.revision, deliverableId, blocked,
    requestedRender?.hint.receipt_id, requestedRender?.hint.request_id,
    requestedRender?.job.job_ref, requestedRender?.job.root_request_id,
  ]));
  const visible = useRef(key);
  visible.current = key;
  const active = useRef<{ scope: string } | null>(null);
  const feedbackFocus = useRef<{ key: string; launcher: HTMLButtonElement; reopen: boolean } | null>(null);
  const readResult = useRef<HTMLDivElement>(null);
  const reopenResult = useRef<HTMLParagraphElement>(null);
  const readId = useId();
  const reopenId = useId();
  const continueErrorId = useId();
  const handoffPanel = useRef<HTMLElement>(null);
  const findButton = useRef<HTMLButtonElement>(null);
  const handledHandoff = useRef<string | null>(null);
  const handoffKey = requestedRender
    ? JSON.stringify([deliverableId, requestedRender.hint.receipt_id, requestedRender.hint.request_id]) : null;
  useLayoutEffect(() => {
    if (!handoffKey) { handledHandoff.current = null; return; }
    if (handledHandoff.current === handoffKey) return;
    const target = handoffPanel.current;
    if (!target) return;
    handledHandoff.current = handoffKey;
    const control = findButton.current;
    const focusTarget = control && !control.disabled ? control : target;
    if (!revealDeliverySection(target, focusTarget)) focusTarget.focus();
  }, [handoffKey]);
  const continuationButton = useRef<HTMLButtonElement>(null);
  const continuationStep = useRef<HTMLDivElement>(null);
  const [stored, setStored] = useState<{ key: string; state: Discovery } | null>(null);
  const [reopened, setReopened] = useState<{ key: string; kind: ReopenOutcome | "loading" } | null>(null);
  const state = stored?.key === key ? stored.state : { kind: "idle" as const };
  const reopenState = reopened?.key === key ? reopened.kind : null;
  const capture = state.kind === "ready" ? state.inventory.capture : null;
  const continuation = state.kind === "ready" && !hasCurrentCapture ? state.inventory.continuation : undefined;
  const differentRender = continuation && blockingRender && blockingRender.requestId !== continuation.request_id
    ? blockingRender : undefined;
  const waitingForDifferentRender = Boolean(differentRender
    || (continuation && waitingRequestId && waitingRequestId !== continuation.request_id));
  const canContinue = admissionReady && !waitingForDifferentRender;
  const loading = state.kind === "loading";
  const reopening = reopenState === "loading";
  const showReadResult = state.kind === "error" || state.kind === "changed" || (state.kind === "ready" && (!!capture || !!continuation || !hasCurrentCapture));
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
    if (focus.reopen && reopenState === "unavailable") {
      focus.launcher.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest" });
      return;
    }
    const target = focus.reopen ? reopenResult.current : readResult.current;
    if (target && !revealDeliverySection(target)) target.focus();
  }, [key, reopenState, state]);
  useLayoutEffect(() => {
    if (continuationError && document.activeElement === continuationButton.current) {
      continuationStep.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [continuationError]);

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
      if (requestedRender && guard.current.isCurrent(ticket, visible.current)) {
        const expected = requestedRender.hint;
        const observed = inventory.continuation;
        const matchesPartial = observed?.receipt_id === expected.receipt_id && observed.request_id === expected.request_id
          && observed.segment_count === expected.segment_count && observed.completed_segments >= expected.completed_segments;
        const matchesComplete = (source: SavedMotionCaptureInventory) =>
          source.deliverable_id === deliverableId && source.capture?.receipt_id === expected.receipt_id
          && source.capture.segment_count === expected.segment_count;
        if (!matchesPartial && !matchesComplete(inventory)) {
          const original = await readSavedMotionJobCapture(project, requestedRender.job).catch(() => null);
          next = original && matchesComplete(original)
            ? { kind: "ready", inventory: original } : { kind: "changed" };
        }
      }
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

  return <section className="caption-export-panel saved-motion-capture" ref={handoffPanel} tabIndex={-1}
    aria-label="Saved Motion Canvas capture">
    <header><div><strong>Saved Motion Canvas capture</strong>
      {requestedRender && state.kind !== "ready" && <span>{captureCopy.handoff}</span>}</div></header>
    <Button size="compact" className="button compact" ref={findButton} disabled={blocked || busy || reopening}
      aria-disabled={loading} aria-busy={loading} aria-describedby={showReadResult ? readId : undefined}
      onClick={event => { void discover(event.currentTarget); }}>
      {loading ? "Reading saved capture…" : requestedRender ? captureCopy.findRender : "Find saved capture"}
    </Button>
    {showReadResult && <div id={readId} ref={readResult} className="saved-capture-feedback" tabIndex={-1}
      role={state.kind === "error" || state.kind === "changed" ? "alert" : continuation ? undefined : "status"}>
      {state.kind === "changed" ? captureCopy.changed
        : state.kind === "error" ? "Could not check the capture. Check the original connection and try again."
        : continuation ? <><strong>{captureCopy.partialTitle}</strong>
          <p role={waitingForDifferentRender ? undefined : "status"}>{captureCopy.partialProgress(continuation.completed_segments, continuation.segment_count)}</p>
          <p role={waitingForDifferentRender ? "status" : undefined}>{waitingForDifferentRender
            ? captureCopy.anotherRender : canContinue || continuing
              ? (continuation.completed_segments === 0 ? captureCopy.preparedHelp : captureCopy.partialHelp)
              : captureCopy.waiting}</p></>
        : capture ? <><strong>{requestedRender ? captureCopy.completed : "Saved capture found"}</strong>
          <p>{capture.segment_count} {capture.segment_count === 1 ? "segment" : "segments"}, {capture.frame_count} frames,{" "}
            {(capture.frame_count * capture.fps_den / capture.fps_num).toFixed(2)} s</p>
          {requestedRender && <p>{captureCopy.completedHelp}</p>}</>
        : "No saved capture is available for this profile."}
    </div>}
    {capture && <div className="saved-capture-step">
      <Button variant="primary" size="compact" className="button button-primary compact"
        disabled={blocked || (busy && !reopening) || loading} aria-disabled={reopening} aria-busy={reopening}
        aria-describedby={readId + (showReopenResult ? " " + reopenId : "")}
        onClick={event => { void reopen(capture, event.currentTarget); }}>
        {reopening ? "Verifying saved frames…" : "Reopen saved capture"}
      </Button>
      {showReopenResult && <p id={reopenId} ref={reopenResult} className="saved-capture-feedback" tabIndex={-1}
        role={reopenState === "unavailable" ? "alert" : "status"}>
        {reopenState === "reopened"
          ? "Saved native capture reopened: " + capture.frame_count + " original frames are ready for preview."
          : captureCopy.reopenError}
      </p>}
    </div>}
    {differentRender && !continuing && <Button variant="primary" size="compact" className="button button-primary compact"
      disabled={busy || loading} aria-describedby={readId} onClick={differentRender.openJobs}>
      {captureCopy.inspectBlocker}
    </Button>}
    {continuation && (!differentRender || continuing) && <div className="saved-capture-step" ref={continuationStep}>
      <Button variant="primary" size="compact" className="button button-primary compact" ref={continuationButton}
        disabled={blocked || ((busy || !canContinue) && !continuing) || loading}
        aria-busy={continuing} aria-disabled={continuing}
        aria-describedby={readId + (continuationError ? " " + continueErrorId : "")}
        onClick={() => { if (canContinue && !busy && !active.current) onContinue(continuation); }}>
        {continuing ? "Continuing render…" : "Continue render"}
      </Button>
      {continuationError && <p className="saved-capture-feedback" id={continueErrorId} role="alert">
        {continuationError}
      </p>}
    </div>}
  </section>;
}
