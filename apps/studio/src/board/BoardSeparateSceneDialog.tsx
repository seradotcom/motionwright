import { useEffect, useId, useRef } from "react";
import { Button } from "../ui";

/**
 * Shown before "Create scene" on a Draft that is a part of a scene already in
 * the project. One frame is one scene today, so the new scene stands on its
 * own and the parts become scenes that follow each other.
 */
export default function BoardSeparateSceneDialog({ number, onCancel, onConfirm }: {
  number: number;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open && typeof element.showModal === "function") { element.showModal(); element.focus(); }
    return () => element?.close?.();
  }, []);
  return <dialog ref={dialog} className="board-frame-dialog" aria-labelledby={titleId} tabIndex={-1}
    onCancel={event => { event.preventDefault(); onCancel(); }} onKeyDown={event => event.stopPropagation()}
    onPointerDown={event => event.stopPropagation()}>
    <h2 id={titleId}>Create a separate scene?</h2>
    <p>This frame is a part of Scene {number}. Creating a scene makes it a separate scene and changes the link to Then.</p>
    <footer className="dialog-footer-pair">
      <Button className="button" onClick={onCancel}>Cancel</Button>
      <Button className="button" variant="primary" onClick={onConfirm}>Create separate scene</Button>
    </footer>
  </dialog>;
}
