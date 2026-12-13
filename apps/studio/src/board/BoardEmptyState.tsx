import { useEffect, useState } from "react";
import { Button } from "../ui";
import { ArrowUp, Film, Image as ImageGlyph } from "../studioIcons";
import { NoteGlyph } from "./boardIcons";

/**
 * An empty board opens on the Agent composer, under a small stack of ghost
 * cards that fans out under the pointer or while files are dragged in. Below
 * the composer, three quiet ways to start by hand.
 */
export default function BoardEmptyState({ onAsk, onImport, onAddNote, onAddScene }: {
  onAsk: (text: string) => void;
  /** Null hides the action, for example in the browser preview where nothing can be imported. */
  onImport: (() => void) | null;
  onAddNote: () => void;
  onAddScene: () => void;
}) {
  const [text, setText] = useState("");
  const dragging = useFileDrag();
  const ready = text.trim().length > 0;
  const send = () => {
    if (!ready) return;
    onAsk(text.trim());
    setText("");
  };
  return <div className="board-empty" data-dragging={dragging || undefined} onPointerDown={event => event.stopPropagation()}>
    <div className="board-empty-stack" aria-hidden="true">
      <span className="board-empty-sheet"><ImageGlyph size={18} /></span>
      <span className="board-empty-sheet"><NoteGlyph size={18} /></span>
      <span className="board-empty-sheet"><Film size={18} /></span>
    </div>
    <h3 className="board-empty-title">What do you want to make?</h3>
    <p className="board-empty-lede">Describe it, drop files here, or start with a scene.</p>
    <form className="board-empty-composer" onSubmit={event => { event.preventDefault(); send(); }}>
      <textarea className="board-empty-input" aria-label="What do you want to make?" placeholder="Describe the film, a scene or an idea" rows={2}
        value={text} onChange={event => setText(event.target.value)}
        onKeyDown={event => {
          event.stopPropagation();
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); }
        }} />
      <div className="board-empty-row">
        <button type="submit" className="board-empty-send" aria-label="Prepare request" data-studio-tooltip="Prepare request (Enter)"
          disabled={!ready}><ArrowUp size={16} aria-hidden="true" /></button>
      </div>
    </form>
    <p className="board-empty-note">Opens in the Agent panel. Nothing is sent until you send it there.</p>
    <div className="board-empty-actions">
      {onImport && <Button variant="ghost" size="compact" onClick={onImport}>Import media</Button>}
      <Button variant="ghost" size="compact" onClick={onAddNote}>Add note</Button>
      <Button variant="ghost" size="compact" onClick={onAddScene}>Add scene</Button>
    </div>
  </div>;
}

/** True while files are being dragged over the window. */
function useFileDrag(): boolean {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (event: DragEvent) => !!event.dataTransfer && [...event.dataTransfer.types].includes("Files");
    const enter = (event: DragEvent) => { if (hasFiles(event)) { depth += 1; setDragging(true); } };
    const leave = (event: DragEvent) => { if (hasFiles(event)) { depth = Math.max(0, depth - 1); if (depth === 0) setDragging(false); } };
    const end = () => { depth = 0; setDragging(false); };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", end);
    window.addEventListener("dragend", end);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", end);
      window.removeEventListener("dragend", end);
    };
  }, []);
  return dragging;
}
