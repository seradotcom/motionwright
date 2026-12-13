import { useState } from "react";
import { Button } from "../ui";
import { ArrowUp } from "../studioIcons";

/**
 * An empty board opens on the Agent composer. Below it, three quiet ways to
 * start by hand. No icon tile, no illustration.
 */
export default function BoardEmptyState({ onAsk, onImport, onAddNote, onAddScene }: {
  onAsk: (text: string) => void;
  /** Null hides the action, for example in the browser preview where nothing can be imported. */
  onImport: (() => void) | null;
  onAddNote: () => void;
  onAddScene: () => void;
}) {
  const [text, setText] = useState("");
  const ready = text.trim().length > 0;
  const send = () => {
    if (!ready) return;
    onAsk(text.trim());
    setText("");
  };
  return <div className="board-empty" onPointerDown={event => event.stopPropagation()}>
    <form className="board-empty-composer" onSubmit={event => { event.preventDefault(); send(); }}>
      <textarea className="board-empty-input" aria-label="What do you want to make?" placeholder="What do you want to make?" rows={2}
        value={text} onChange={event => setText(event.target.value)}
        onKeyDown={event => {
          event.stopPropagation();
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); }
        }} />
      <Button type="submit" variant="secondary" size="compact" icon={ArrowUp} iconPosition="end" className="board-empty-send"
        disabled={!ready}>Continue in the Agent</Button>
    </form>
    <div className="board-empty-actions">
      {onImport && <Button variant="ghost" size="compact" onClick={onImport}>Import media</Button>}
      <Button variant="ghost" size="compact" onClick={onAddNote}>Add note</Button>
      <Button variant="ghost" size="compact" onClick={onAddScene}>Add scene</Button>
    </div>
  </div>;
}
