import { useRef, type KeyboardEvent } from "react";
import { Button } from "../ui";
import { plural } from "./BoardCard";
import type { BoardNoteTone, BoardTextSize } from "./planningBoardContract";

const TEXT_SIZE_NAMES: Record<BoardTextSize | "fit", string> = { fit: "Fit text", s: "Small", m: "Medium", l: "Large", xl: "Extra large" };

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
export default function BoardSelectionBar({ at, count, name, onAsk, onRead, onGroup, tone, onTone, textSize, onTextSize, onCreateScene }: {
  at: { x: number; y: number };
  count: number;
  /** One item: its name instead of a count. */
  name?: string;
  onAsk: () => void;
  /** The agent reads the selection and may add to the board. */
  onRead?: () => void;
  /** Null hides "Group as scene" (Structured places cards itself). */
  onGroup: (() => void) | null;
  /** Only notes selected: their shared colour, or null when they differ. Undefined hides the colours. */
  tone?: BoardNoteTone | null;
  onTone?: (tone: BoardNoteTone) => void;
  /** Only notes selected: their shared text size ("fit" when none is chosen), or null when they differ. */
  textSize?: BoardTextSize | "fit" | null;
  onTextSize?: (size: BoardTextSize | null) => void;
  /** One Draft selected: makes it a scene of the film. */
  onCreateScene?: (() => void) | null;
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
    {textSize !== undefined && onTextSize && <>
      <select className="board-text-size-select" aria-label="Text size" data-studio-tooltip="Text size"
        value={textSize ?? "mixed"} onChange={event => onTextSize(event.target.value === "fit" ? null : event.target.value as BoardTextSize)}>
        {textSize === null && <option value="mixed" disabled>Mixed sizes</option>}
        {(["fit", "s", "m", "l", "xl"] as const).map(value => <option key={value} value={value}>{TEXT_SIZE_NAMES[value]}</option>)}
      </select>
      <span className="board-toolbar-rule" aria-hidden="true" />
    </>}
    {(tone === undefined || count > 1) && <>
      <span className="board-selection-count num">{count === 1 && name ? name : plural(count, "item")}</span>
      <span className="board-toolbar-rule" aria-hidden="true" />
    </>}
    {onCreateScene && <Button variant="ghost" size="compact" data-studio-tooltip="Add this Draft to the film's scenes" onClick={onCreateScene}>Create scene</Button>}
    <Button variant="ghost" size="compact" data-studio-tooltip="Ask the Agent about this (Ctrl Enter)" onClick={onAsk}>Ask the Agent</Button>
    {onRead && <Button variant="ghost" size="compact" data-studio-tooltip="The Agent reads the selection and adds to the board" onClick={onRead}>Read selection</Button>}
    {onGroup && <Button variant="ghost" size="compact" data-studio-tooltip="Group as scene (Ctrl G)" onClick={onGroup}>Group as scene</Button>}
  </div>;
}
