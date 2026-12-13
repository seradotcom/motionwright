import { useRef, type KeyboardEvent } from "react";
import { Button } from "../ui";
import { plural } from "./BoardCard";
import type { BoardNoteTone } from "./planningBoardContract";

export const NOTE_TONES: readonly BoardNoteTone[] = [0, 1, 2, 3, 4, 5, 6];

/** The colour's name as it reads on screen; the last tone is the inverse sheet of the theme. */
export function noteToneName(tone: BoardNoteTone): string {
  if (tone === 6) return typeof document !== "undefined" && document.documentElement.dataset.theme === "light" ? "Ink" : "Paper";
  return ["Default", "Rose", "Violet", "Blue", "Teal", "Green"][tone];
}

/**
 * A small island over a selection: how many, and what to do with them. Notes
 * also get their colours here. It keeps its size at any zoom and hides while dragging.
 */
export default function BoardSelectionBar({ at, count, name, onAsk, onGroup, tone, onTone }: {
  at: { x: number; y: number };
  count: number;
  /** One item: its name instead of a count. */
  name?: string;
  onAsk: () => void;
  /** Null hides "Group as scene" (Structured places cards itself). */
  onGroup: (() => void) | null;
  /** Only notes selected: their shared colour, or null when they differ. Undefined hides the colours. */
  tone?: BoardNoteTone | null;
  onTone?: (tone: BoardNoteTone) => void;
}) {
  const swatches = useRef<HTMLDivElement>(null);
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step || !onTone) return;
    event.preventDefault();
    event.stopPropagation();
    const next = NOTE_TONES[((tone ?? 0) + step + NOTE_TONES.length) % NOTE_TONES.length];
    onTone(next);
    requestAnimationFrame(() => swatches.current?.querySelector<HTMLElement>("[data-tone=\"" + next + "\"]")?.focus());
  };
  return <div className="board-selection-bar" role="toolbar" aria-label="Selection"
    style={{ transform: "translate(" + Math.round(at.x) + "px, " + Math.round(at.y) + "px) translateX(-50%)" }}
    onPointerDown={event => event.stopPropagation()}>
    {tone !== undefined && onTone && <>
      <div ref={swatches} className="board-note-swatches" role="radiogroup" aria-label="Note colour" onKeyDown={move}>
        {NOTE_TONES.map(value => <button key={value} type="button" role="radio" className="board-note-swatch" data-tone={value}
          aria-checked={tone === value} aria-label={noteToneName(value)} data-studio-tooltip={noteToneName(value)}
          tabIndex={(tone ?? 0) === value ? 0 : -1} onClick={() => onTone(value)} />)}
      </div>
      <span className="board-toolbar-rule" aria-hidden="true" />
    </>}
    {(tone === undefined || count > 1) && <>
      <span className="board-selection-count num">{count === 1 && name ? name : plural(count, "item")}</span>
      <span className="board-toolbar-rule" aria-hidden="true" />
    </>}
    <Button variant="ghost" size="compact" data-studio-tooltip="Ask the Agent about this (Ctrl Enter)" onClick={onAsk}>Ask the Agent</Button>
    {onGroup && <Button variant="ghost" size="compact" data-studio-tooltip="Group as scene (Ctrl G)" onClick={onGroup}>Group as scene</Button>}
  </div>;
}
