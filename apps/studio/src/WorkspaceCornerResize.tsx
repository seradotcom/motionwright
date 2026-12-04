import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import type { TimelineCornerControls } from "./Timeline";

type Drag = { id: number; x: number; y: number; width: number; height: number };
const label = "Resize Program, Timeline and Assistant";

export function WorkspaceCornerResize({ shell, timeline, side, width, minWidth, maxWidth, previewWidth, saveWidth }: {
  shell: RefObject<HTMLElement | null>;
  timeline: RefObject<TimelineCornerControls | null>;
  side: "left" | "right";
  width: number;
  minWidth: number;
  maxWidth: number;
  previewWidth: (value: number | undefined) => void;
  saveWidth: (value: number | undefined) => void;
}) {
  const grip = useRef<HTMLButtonElement>(null);
  const drag = useRef<Drag | null>(null);
  const widthBound = (next: number) => Math.max(minWidth, Math.min(maxWidth, Math.round(next)));
  const sizes = (active: Drag, x: number, y: number) => {
    const rtl = grip.current && getComputedStyle(grip.current).direction === "rtl";
    const sign = (side === "left") !== Boolean(rtl) ? 1 : -1;
    const controls = timeline.current;
    const height = controls ? Math.max(controls.min, Math.min(controls.max, Math.round(active.height + active.y - y))) : active.height;
    return { width: widthBound(active.width + (x - active.x) * sign), height };
  };
  const cancel = useCallback(() => {
    const active = drag.current;
    if (!active) return;
    drag.current = null;
    if (grip.current) delete grip.current.dataset.resizing;
    previewWidth(undefined);
    timeline.current?.preview(undefined);
    if (grip.current?.hasPointerCapture(active.id)) grip.current.releasePointerCapture(active.id);
  }, [previewWidth, timeline]);

  useLayoutEffect(() => {
    const editor = shell.current, target = grip.current;
    const panel = editor?.querySelector<HTMLElement>("#studio-timeline");
    const agent = editor?.querySelector<HTMLElement>("#studio-assistant-panel");
    const rows = editor?.querySelector<HTMLElement>(".editor-grid");
    const divider = agent?.querySelector<HTMLElement>(".assistant-width-resize");
    if (!editor || !target || !panel || !agent || !divider || !rows) return;
    let requested = 0;
    const position = () => {
      const hidden = panel.hidden || panel.classList.contains("timeline-folded") || agent.hidden
        || !divider.getClientRects().length || !rows.getClientRects().length;
      if (hidden && document.activeElement === target) {
        const fold = panel.querySelector<HTMLButtonElement>(".timeline-fold-toggle");
        if (fold?.getClientRects().length) fold.focus({ preventScroll: true });
        else if (divider.getClientRects().length) divider.focus({ preventScroll: true });
      }
      target.hidden = hidden;
      if (hidden) { cancel(); return; }
      const frame = editor.getBoundingClientRect();
      const dock = agent.closest('.workspace-inspector')?.getBoundingClientRect() ?? agent.getBoundingClientRect();
      const track = panel.getBoundingClientRect();
      const towardRight = (side === "left") !== (getComputedStyle(editor).direction === "rtl");
      const x = towardRight ? dock.right : dock.left;
      const y = track.top;
      target.style.setProperty('--junction-x', x - frame.left - editor.clientLeft + editor.scrollLeft + 'px');
      target.style.setProperty('--junction-y', y - frame.top - editor.clientTop + editor.scrollTop + 'px');
    };
    const queue = () => {
      cancelAnimationFrame(requested);
      requested = requestAnimationFrame(position);
    };
    const resize = new ResizeObserver(queue);
    [editor, panel, agent, rows, divider].forEach(element => resize.observe(element));
    const mutation = new MutationObserver(queue);
    [panel, agent].forEach(element => mutation.observe(element, { attributes: true, attributeFilter: ["class", "hidden"] }));
    position();
    return () => {
      resize.disconnect();
      mutation.disconnect();
      cancelAnimationFrame(requested);
      cancel();
    };
  }, [shell, side, cancel]);

  return <button ref={grip} type="button" hidden className="workspace-corner-resize"
    aria-label={label} data-suppress-studio-tooltip="" aria-controls="studio-timeline studio-assistant-panel"
    aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Enter Escape"
    aria-description="Use the arrow keys to resize both panels. Press Enter to reset."
    onPointerDown={event => {
      const controls = timeline.current;
      if (!controls || !event.isPrimary || event.button !== 0 || drag.current) return;
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget.dataset.resizing = "";
      drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, width, height: controls.height };
    }}
    onPointerMove={event => {
      const active = drag.current;
      if (active?.id !== event.pointerId) return;
      const next = sizes(active, event.clientX, event.clientY);
      previewWidth(next.width);
      timeline.current?.preview(next.height);
    }}
    onPointerUp={event => {
      const active = drag.current;
      if (active?.id !== event.pointerId) return;
      const next = sizes(active, event.clientX, event.clientY);
      drag.current = null;
      delete event.currentTarget.dataset.resizing;
      if (next.width !== active.width) saveWidth(next.width);
      if (next.height !== active.height) timeline.current?.save(next.height);
      previewWidth(undefined);
      timeline.current?.preview(undefined);
    }}
    onBlur={cancel}
    onPointerCancel={event => { if (drag.current?.id === event.pointerId) cancel(); }}
    onLostPointerCapture={event => { if (drag.current?.id === event.pointerId) cancel(); }}
    onKeyDown={event => {
      if (event.key === "Escape" && drag.current) { event.preventDefault(); event.stopPropagation(); cancel(); return; }
      const controls = timeline.current;
      const step = event.shiftKey ? 48 : 16;
      const x = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
      const y = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
      if (!controls || (!x && !y && event.key !== "Enter")) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Enter") { saveWidth(undefined); controls.save(undefined); return; }
      const next = sizes({ id: 0, x: 0, y: 0, width, height: controls.height }, x, y);
      if (x) saveWidth(next.width);
      if (y) controls.save(next.height);
    }} />;
}
