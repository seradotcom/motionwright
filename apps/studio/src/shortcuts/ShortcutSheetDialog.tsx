import { useEffect, useId, useRef } from "react";
import { X } from "../studioIcons";
import { IconButton } from "../ui";
import ShortcutSheet from "./ShortcutSheet";

/** The "?" sheet: every shortcut on one modal page. */
export default function ShortcutSheetDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const previous = document.activeElement;
    element.showModal();
    heading.current?.focus();
    return () => {
      if (element.open) element.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return <dialog ref={dialog} className="shortcut-sheet-dialog" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <header>
      <h2 id={titleId} ref={heading} tabIndex={-1}>Keyboard shortcuts</h2>
      <IconButton icon={X} iconSize={18} className="icon-button" onClick={onClose} label="Close keyboard shortcuts" />
    </header>
    <ShortcutSheet />
    <p className="shortcut-sheet-footer">Shortcuts pause while you type in a field.</p>
  </dialog>;
}
