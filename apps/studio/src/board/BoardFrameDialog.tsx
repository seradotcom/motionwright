import { useEffect, useId, useRef } from "react";
import { Button } from "../ui";

/**
 * Shown when Delete lands on a frame whose scene is in the project. The frame
 * stays while the scene exists, so the only ways on are back or the editor.
 */
export default function BoardFrameDialog({ number, onCancel, onOpenInEditor }: {
  number: number;
  onCancel: () => void;
  onOpenInEditor: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open && typeof element.showModal === "function") element.showModal();
    return () => element?.close?.();
  }, []);
  return <dialog ref={dialog} className="board-frame-dialog" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onCancel(); }} onKeyDown={event => event.stopPropagation()}
    onPointerDown={event => event.stopPropagation()}>
    <h2 id={titleId}>This frame is Scene {number}</h2>
    <p>It stays on the board while the scene is in the project. Its cards can be moved or deleted.</p>
    <footer className="dialog-footer-pair">
      <Button className="button" onClick={onCancel}>Cancel</Button>
      <Button className="button" onClick={onOpenInEditor}>Open in editor</Button>
    </footer>
  </dialog>;
}
