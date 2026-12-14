import { useState, useSyncExternalStore } from "react";
import { Button, IconButton } from "../ui";
import { X } from "../studioIcons";
import { boardActivity, subscribeBoardActivity, turnPresent, turnState, type BoardActivityTurn } from "./boardActivity";
import { plural } from "./BoardCard";
import { BoardReviewList, REVIEW_INLINE_LIMIT } from "./BoardNeedsReview";
import type { BoardReviewChange } from "./boardAgentTurn";
import type { PlanningBoardDocument } from "./planningBoardContract";

const STATE_WORDS: Record<string, string> = { undone: "Undone", out_of_date: "Out of date" };

/** "Just now", "4 min ago", "2 h ago", "Yesterday", then the date. */
export function relativeTime(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return minutes + " min ago";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + " h ago";
  if (hours < 48) return "Yesterday";
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function useBoardActivity(projectId: string): BoardActivityTurn[] {
  return useSyncExternalStore(subscribeBoardActivity, () => boardActivity(projectId));
}

/**
 * What agents did on this board, newest first: one row per turn with who,
 * when, what and why, and Show and Undo while it is still on the board.
 */
export default function BoardActivityPanel({ projectId, doc, onShow, onUndo, onClose, onApply, onDiscard, onOpenReview, onReadAgain, onFocusChange }: {
  projectId: string;
  doc: Pick<PlanningBoardDocument, "items" | "arrows">;
  onShow: (turn: BoardActivityTurn) => void;
  onUndo: (turn: BoardActivityTurn) => void;
  onClose: () => void;
  onApply: (turn: BoardActivityTurn, keys: Set<string>) => void;
  onDiscard: (turn: BoardActivityTurn, keys: Set<string>) => void;
  /** More than 10 changes: the review opens on its own screen. */
  onOpenReview: (turn: BoardActivityTurn) => void;
  /** Asks the agent again about the same part of the board, with the same words. */
  onReadAgain: (turn: BoardActivityTurn) => void;
  /** The review row the person is on, to ring it on the board. */
  onFocusChange?: (change: BoardReviewChange | null) => void;
}) {
  const turns = useBoardActivity(projectId);
  /** Answers read in full. */
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  return <section className="board-activity" aria-label="Activity" onPointerDown={event => event.stopPropagation()}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
    }}>
    <header className="board-activity-head">
      <h3>Activity</h3>
      <IconButton icon={X} label="Close Activity" size="sm" onClick={onClose} />
    </header>
    {turns.length === 0
      ? <p className="board-activity-empty">Nothing here yet. What the Agent answers or changes on the board is listed here.</p>
      : <ol className="board-activity-list">
        {turns.map(turn => {
          const state = turnState(doc, turn);
          const pending = turn.review?.filter(change => change.state === "pending") ?? [];
          const landed = state === "applied" || (state === "needs_review" && turnPresent(doc, turn).length > 0);
          return <li key={turn.proposalId} className="board-activity-row" data-state={state}>
            <div className="board-activity-line">
              <span className="board-activity-client"><bdi>{turn.client}</bdi></span>
              <span className="board-activity-time"><time dateTime={new Date(turn.at).toISOString()}>{relativeTime(turn.at)}</time></span>
              {state === "answered"
                ? <span className="board-activity-actions">
                  <Button variant="ghost" size="compact" aria-expanded={open.has(turn.proposalId)}
                    aria-label={(open.has(turn.proposalId) ? "Show less of " : "Show ") + turn.client + "'s answer"}
                    onClick={() => setOpen(current => {
                      const next = new Set(current);
                      if (!next.delete(turn.proposalId)) next.add(turn.proposalId);
                      return next;
                    })}>{open.has(turn.proposalId) ? "Show less" : "Show"}</Button>
                </span>
                : landed
                ? <span className="board-activity-actions">
                  <Button variant="ghost" size="compact" aria-label={"Show what " + turn.client + " did"} onClick={() => onShow(turn)}>Show</Button>
                  <Button variant="ghost" size="compact" aria-label={"Undo " + turn.client + "'s turn"} onClick={() => onUndo(turn)}>Undo</Button>
                </span>
                : (state === "undone" || state === "out_of_date") && <span className="board-activity-state" data-studio-tooltip={state === "out_of_date"
                  ? "What this turn did is no longer on the board." : "You undid this turn."}>{STATE_WORDS[state]}</span>}
            </div>
            <p className="board-activity-summary">{turn.summary}</p>
            {/* While changes wait, the why is read in full; after, one line is enough. */}
            {turn.rationale && <p className="board-activity-rationale"
              data-full={state === "needs_review" || undefined} data-answer={state === "answered" && open.has(turn.proposalId) || undefined}
              title={turn.rationale}>{turn.rationale}</p>}
            {!!turn.changedSince && state !== "undone" && <div className="board-activity-changed">
              <p>{"The board changed after " + turn.client + " read it. " + plural(turn.changedSince, "edit")
                + (turn.changedSince === 1 ? " was" : " were") + " not made."}</p>
              {turn.ask && <Button variant="ghost" size="compact" onClick={() => onReadAgain(turn)}>Read again</Button>}
            </div>}
            {state === "needs_review" && (pending.length > REVIEW_INLINE_LIMIT
              // The summary already says how many: the button only opens them.
              ? <div className="board-activity-review" data-screen>
                <Button variant="primary" size="compact" onClick={() => onOpenReview(turn)}>Review</Button>
              </div>
              : <div className="board-activity-review">
                <p className="board-activity-review-title">{"Needs review (" + pending.length + ")"}</p>
                <BoardReviewList changes={turn.review!} client={turn.client} onFocusChange={onFocusChange}
                  onApply={keys => onApply(turn, keys)} onDiscard={keys => onDiscard(turn, keys)} />
              </div>)}
          </li>;
        })}
      </ol>}
  </section>;
}
