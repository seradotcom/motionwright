import { Button } from "../ui";
import { plural } from "./BoardCard";

/**
 * A small island over a selection of two or more items: how many, and what
 * to do with them. It keeps its size at any zoom and hides while dragging.
 */
export default function BoardSelectionBar({ at, count, onAsk, onGroup }: {
  at: { x: number; y: number };
  count: number;
  onAsk: () => void;
  /** Null hides "Group as scene" (Structured places cards itself). */
  onGroup: (() => void) | null;
}) {
  return <div className="board-selection-bar" role="toolbar" aria-label="Selection"
    style={{ transform: "translate(" + Math.round(at.x) + "px, " + Math.round(at.y) + "px) translateX(-50%)" }}
    onPointerDown={event => event.stopPropagation()}>
    <span className="board-selection-count num">{plural(count, "item")}</span>
    <span className="board-toolbar-rule" aria-hidden="true" />
    <Button variant="ghost" size="compact" onClick={onAsk}>Ask the Agent</Button>
    {onGroup && <Button variant="ghost" size="compact" data-studio-tooltip="Group as scene (Ctrl G)" onClick={onGroup}>Group as scene</Button>}
  </div>;
}
