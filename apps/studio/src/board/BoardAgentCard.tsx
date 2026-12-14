import { useEffect, useRef } from "react";
import { Button } from "../ui";
import { ArrowUp } from "../studioIcons";
import type { AssistantPrefillResult } from "../assistantExchange";

/** "done": the answer is on the board, so nothing is pending and no dot shows. */
export type BoardAskStatus = AssistantPrefillResult | { state: "sending" | "done"; message: string };

/**
 * The Agent in place: a paper pin where the question is about, and a 360 px
 * card beside it with the attached items, the text and Prepare request. It
 * keeps its size at any zoom and follows the pin.
 */
export default function BoardAgentCard({ pin, bounds, chips, relations = 0, reads, placeholder, draft, status, onDraft, onCancel, onSend, onOpenPanel, asked, onShow, onRemovePin, side = "right", answer = null, onContinue }: {
  /** The pin, in screen pixels inside the canvas. Null: about the whole board, so the card opens above the tool island with no pin. */
  pin: { x: number; y: number } | null;
  bounds: { width: number; height: number };
  chips: readonly string[];
  /** How many relations between scenes go with the request. */
  relations?: number;
  /** "Ask the Agent": how many frames and cards the agent reads. */
  reads?: number;
  placeholder: string;
  draft: string;
  status: BoardAskStatus | null;
  onDraft: (text: string) => void;
  onCancel: () => void;
  onSend: () => void;
  onOpenPanel: () => void;
  /** A pin opened again: what was asked. */
  asked?: string;
  /** The answer is on the board: Show selects and frames it. */
  onShow?: (() => void) | null;
  /** A pin opened again can be taken off the board. */
  onRemovePin?: () => void;
  /** Which side of the pin the card opens on, when it fits there. */
  side?: "left" | "right";
  /** The agent answered in words and changed nothing on the board. */
  answer?: string | null;
  /** From an answer: the same question and items in the Agent panel. */
  onContinue?: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => { field.current?.focus({ preventScroll: true }); }, []);
  // Clicking anywhere else closes the card; the draft is kept.
  useEffect(() => {
    const away = (event: PointerEvent) => {
      if (!card.current?.contains(event.target as Node)) onCancel();
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [onCancel]);
  const width = 360;
  // Below and to the right of the pin, flipped to the other side when it would not fit.
  const fitsRight = pin !== null && pin.x + 18 + width <= bounds.width - 8;
  const fitsLeft = pin !== null && pin.x - 18 - width >= 8;
  const left = !pin ? bounds.width / 2 - width / 2 : (side === "left" && fitsLeft) || !fitsRight ? pin.x - 18 - width : pin.x + 18;
  const below = pin !== null && pin.y + 8 + 200 < bounds.height - 72;
  // Above the tool island (72 px tall with its margin) when there is no pin.
  const bottom = !pin ? 80 : below ? undefined : bounds.height - pin.y + 8;
  const done = status && status.state !== "sending";
  const next = useRef<HTMLButtonElement>(null);
  // Once the request is out, focus moves to what comes next, so Escape and Enter keep working.
  useEffect(() => { if (done) next.current?.focus({ preventScroll: true }); }, [done]);
  const shown = chips.length > 6 ? [...chips.slice(0, 5), "+" + (chips.length - 5) + " more"] : chips;
  return <>
    {pin && <span className="board-agent-pin" aria-hidden="true" style={{ transform: "translate(" + pin.x + "px, " + pin.y + "px)" }} />}
    <div ref={card} className="board-agent-card" role="dialog" aria-label="Ask the Agent" data-below={below || undefined}
      style={{ left: Math.max(8, left), top: below && pin ? pin.y + 8 : undefined, bottom }}
      onPointerDown={event => event.stopPropagation()}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === "Escape") { event.preventDefault(); onCancel(); }
      }}>
      {asked && <p className="board-agent-asked"><bdi>{asked}</bdi></p>}
      {chips.length > 0 && <ul className="board-agent-chips" aria-label="Attached board items">
        {shown.map(chip => <li key={chip} className="board-agent-chip"><bdi>{chip}</bdi></li>)}
      </ul>}
      {reads !== undefined && <p className="board-agent-relations">
        {"The Agent reads " + reads + (reads === 1 ? " item" : " items") + ". It can answer, or add to and change the board. Removing and replacing your text wait for your review."}
      </p>}
      {relations > 0 && <p className="board-agent-relations">
        {"Includes " + relations + (relations === 1 ? " relation" : " relations") + " between these scenes."}
      </p>}
      {done && answer
        ? <div className="board-agent-answered" role="status">
          <p className="board-agent-answer"><bdi>{answer}</bdi></p>
          <p className="board-agent-unchanged">Nothing on the board changed.</p>
        </div>
        : done
        ? <div className="board-agent-status" role="status" data-state={status.state}>
          {status.state !== "done" && <span className="board-agent-dot" aria-hidden="true" />}
          <span className="board-agent-status-text">{status.message}</span>
        </div>
        : <textarea ref={field} className="board-agent-input" aria-label={placeholder} placeholder={placeholder} rows={1}
          value={draft} disabled={status?.state === "sending"} onChange={event => onDraft(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); onSend(); }
          }} />}
      <div className="board-agent-row">
        {done
          ? <>
            {onRemovePin
              ? <Button variant="ghost" size="compact" onClick={onRemovePin}>Remove pin</Button>
              : <Button variant="ghost" size="compact" onClick={onCancel}>Close</Button>}
            {answer && onContinue
              ? <Button ref={next} variant="ghost" size="compact" onClick={onContinue}>Continue in the Agent panel</Button>
              : onShow
              ? <Button ref={next} variant="ghost" size="compact" onClick={onShow}>Show</Button>
              : <Button ref={next} variant="ghost" size="compact" onClick={onOpenPanel}>
                {status.state === "no-agent" ? "Connect an agent" : "Open in panel"}</Button>}
          </>
          : <>
            <Button variant="ghost" size="compact" onClick={onCancel}>Cancel</Button>
            <button type="button" className="board-empty-send" aria-label="Prepare request" data-studio-tooltip="Prepare request (Enter)"
              aria-busy={status?.state === "sending" || undefined} disabled={!draft.trim() || status?.state === "sending"} onClick={onSend}>
              <ArrowUp size={16} aria-hidden="true" /></button>
          </>}
      </div>
    </div>
  </>;
}
