import { useEffect, useRef, useState } from "react";
import { Button } from "../ui";
import { TriangleAlert } from "../studioIcons";

/**
 * "Order unclear" in Structured: a button that explains, in a small popover,
 * why the Drafts are in creation order, and frames them on request.
 */
export default function BoardOrderNote({ onShowDrafts }: { onShowDrafts: () => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    action.current?.focus({ preventScroll: true });
    const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [open]);
  return <div ref={root} className="board-order" onKeyDown={event => {
    if (event.key === "Escape" && open) { event.stopPropagation(); setOpen(false); root.current?.querySelector<HTMLElement>(".board-order-button")?.focus(); }
  }}>
    <Button variant="ghost" size="compact" icon={TriangleAlert} className="board-order-button" aria-expanded={open} aria-haspopup="dialog"
      onClick={() => setOpen(value => !value)}>Order unclear</Button>
    {open && <div className="board-order-popover" role="dialog" aria-label="Order unclear">
      <p>Draft frames are in the order they were made, because their arrows do not form one path.</p>
      <Button ref={action} variant="ghost" size="compact" onClick={() => { setOpen(false); onShowDrafts(); }}>Show drafts</Button>
    </div>}
  </div>;
}
