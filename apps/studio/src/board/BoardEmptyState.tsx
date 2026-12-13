import { useState } from "react";
import { Button, IconButton } from "../ui";
import { ArrowUp } from "../studioIcons";

/**
 * An empty board opens on the Agent composer. Below it, three quiet ways to
 * start by hand. No icon tile, no illustration.
 */
export default function BoardEmptyState({ importUnavailable, onAsk, onImport, onAddNote, onAddScene }: {
  /** Why media cannot be added, or null when it can. */
  importUnavailable: string | null;
  onAsk: (text: string) => void;
  onImport: () => void;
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
      <IconButton type="submit" icon={ArrowUp} label="Send to the Agent" shape="round" className="board-empty-send"
        disabled={!ready} />
    </form>
    <div className="board-empty-actions">
      <Button variant="ghost" size="compact" aria-disabled={importUnavailable ? true : undefined}
        data-studio-tooltip={importUnavailable ?? undefined} onClick={() => { if (!importUnavailable) onImport(); }}>Import media</Button>
      <Button variant="ghost" size="compact" onClick={onAddNote}>Add note</Button>
      <Button variant="ghost" size="compact" onClick={onAddScene}>Add scene</Button>
    </div>
    {importUnavailable && <p className="board-empty-reason">{importUnavailable}</p>}
  </div>;
}
