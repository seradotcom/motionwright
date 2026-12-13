import { useEffect, useRef } from "react";
import { Button } from "../ui";

/**
 * Double-click or Enter on the name of a frame whose scene is in the project.
 * Renaming a scene changes the project, so it happens in the editor; this says
 * so where the person asked, instead of a tooltip on every hover.
 */
export default function BoardRenameNote({ at, onOpenInEditor, onClose }: {
  at: { x: number; y: number };
  onOpenInEditor: () => void;
  onClose: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    action.current?.focus({ preventScroll: true });
    const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) onClose(); };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [onClose]);
  return <div ref={root} className="board-popover board-rename-note" role="dialog" aria-label="Rename this scene"
    style={{ transform: "translate(" + Math.round(at.x) + "px, " + Math.round(at.y) + "px)" }}
    onPointerDown={event => event.stopPropagation()}
    onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}>
    <p>This scene is in the project. Rename it in the editor.</p>
    <Button ref={action} variant="ghost" size="compact" onClick={onOpenInEditor}>Open in editor</Button>
  </div>;
}
