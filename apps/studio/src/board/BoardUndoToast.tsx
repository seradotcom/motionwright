import { useEffect, useRef, useState } from "react";
import { Button } from "../ui";

export const BOARD_TOAST_MS = 8000;

/**
 * A one-line toast for a board action: what happened and one action, "Undo"
 * unless told otherwise. It lasts 8 s, pauses while hovered or focused, and
 * shows one at a time (a new message replaces the old one).
 */
export default function BoardUndoToast({ message, toastKey, onUndo, onDismiss, actionLabel = "Undo", onShow, showLabel = "Show" }: {
  message: string;
  /** Changes for every new toast so the timer restarts. */
  toastKey: number;
  /** The action; named by `actionLabel`. Null shows the message alone. */
  onUndo: (() => void) | null;
  onDismiss: () => void;
  actionLabel?: string;
  /** Frames what the change made, when it is out of view. Comes before the action. */
  onShow?: (() => void) | null;
  showLabel?: string;
}) {
  const [paused, setPaused] = useState(false);
  const remaining = useRef(BOARD_TOAST_MS);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;

  useEffect(() => { remaining.current = BOARD_TOAST_MS; }, [toastKey]);
  useEffect(() => {
    if (paused) return;
    const started = performance.now();
    const timer = window.setTimeout(() => dismiss.current(), remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (performance.now() - started));
    };
  }, [paused, toastKey]);

  return <div className="board-toast" role="status" aria-live="polite"
    onPointerDown={event => event.stopPropagation()} onPointerEnter={() => setPaused(true)} onPointerLeave={() => setPaused(false)}
    onFocus={() => setPaused(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setPaused(false); }}>
    <span className="board-toast-message" title={message}>{message}</span>
    {onShow && <Button variant="ghost" size="compact" onClick={onShow}>{showLabel}</Button>}
    {onUndo && <Button variant="ghost" size="compact" onClick={onUndo}>{actionLabel}</Button>}
  </div>;
}
