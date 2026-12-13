import { useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Ellipsis } from "../../studioIcons";
import { IconButton } from "./IconButton";

/**
 * A small "more actions" menu behind one icon button. Rows are MenuRow buttons
 * (or a FileButton); a click on any row closes the menu.
 */
export function OverflowMenu({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  const id = useId(), trigger = useRef<HTMLButtonElement>(null), popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const panel = popup.current, button = trigger.current;
    if (!open || !panel || !button) return;
    const anchor = button.getBoundingClientRect(), { width, height } = panel.getBoundingClientRect(), margin = 8;
    panel.style.left = Math.max(margin, Math.min(anchor.right - width, window.innerWidth - width - margin)) + "px";
    const below = anchor.bottom + 4;
    panel.style.top = (below + height + margin > window.innerHeight ? Math.max(margin, anchor.top - 4 - height) : below) + "px";
    const frame = requestAnimationFrame(() => panel.querySelector<HTMLElement>("button:not(:disabled), input:not(:disabled)")?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [open]);
  const close = () => popup.current?.hidePopover();
  return <>
    <IconButton ref={trigger} icon={Ellipsis} label={label} size="sm" className={className}
      popoverTarget={id} aria-haspopup="true" aria-controls={id} aria-expanded={open} />
    <div id={id} ref={popup} popover="auto" className="mw-overflow-menu" role="group" aria-label={label}
      onToggle={event => setOpen(event.newState === "open")}
      onClick={event => { if ((event.target as HTMLElement).closest("button")) close(); }}
      onChange={() => close()}
      onKeyDown={event => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); trigger.current?.focus(); return; }
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        const items = [...event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)")];
        const at = items.indexOf(document.activeElement as HTMLElement);
        event.preventDefault();
        items[(at + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
      }}>
      {children}
    </div>
  </>;
}
