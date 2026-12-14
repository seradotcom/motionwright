import { useSyncExternalStore } from "react";
import { Button, IconButton } from "../ui";
import { X } from "../studioIcons";
import { boardActivity, subscribeBoardActivity, turnState, type BoardActivityTurn } from "./boardActivity";
import type { PlanningBoardDocument } from "./planningBoardContract";

const STATE_WORDS = { undone: "Undone", out_of_date: "Out of date" } as const;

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
export default function BoardActivityPanel({ projectId, doc, onShow, onUndo, onClose }: {
  projectId: string;
  doc: Pick<PlanningBoardDocument, "items" | "arrows">;
  onShow: (turn: BoardActivityTurn) => void;
  onUndo: (turn: BoardActivityTurn) => void;
  onClose: () => void;
}) {
  const turns = useBoardActivity(projectId);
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
      ? <p className="board-activity-empty">Nothing from agents yet. Read board sends the board to one, and what it adds shows up here.</p>
      : <ol className="board-activity-list">
        {turns.map(turn => {
          const state = turnState(doc, turn);
          return <li key={turn.proposalId} className="board-activity-row" data-state={state}>
            <div className="board-activity-line">
              <span className="board-activity-client"><bdi>{turn.client}</bdi></span>
              <span className="board-activity-time"><time dateTime={new Date(turn.at).toISOString()}>{relativeTime(turn.at)}</time></span>
              {state === "applied"
                ? <span className="board-activity-actions">
                  <Button variant="ghost" size="compact" aria-label={"Show what " + turn.client + " added"} onClick={() => onShow(turn)}>Show</Button>
                  <Button variant="ghost" size="compact" aria-label={"Undo " + turn.client + "'s turn"} onClick={() => onUndo(turn)}>Undo</Button>
                </span>
                : <span className="board-activity-state" data-studio-tooltip={state === "out_of_date"
                  ? "What this turn added is no longer on the board." : "You undid this turn."}>{STATE_WORDS[state]}</span>}
            </div>
            <p className="board-activity-summary">{turn.summary}</p>
            {turn.rationale && <p className="board-activity-rationale" title={turn.rationale}>{turn.rationale}</p>}
          </li>;
        })}
      </ol>}
  </section>;
}
