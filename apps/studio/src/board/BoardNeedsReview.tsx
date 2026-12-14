import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Checkbox, IconButton } from "../ui";
import { X } from "../studioIcons";
import type { BoardReviewChange, BoardReviewReason } from "./boardAgentTurn";
import { unionRect } from "./boardViewport";
import type { PlanningBoardDocument } from "./planningBoardContract";

/** Past this many changes, the review opens on its own screen with the board beside it. */
export const REVIEW_INLINE_LIMIT = 10;

const REASONS: Record<BoardReviewReason, string> = {
  remove: "Removes it",
  replace: "Replaces your text",
  linked: "Linked to a film scene",
  many_frames: "Part of a large change",
};

const actionLabel = (verb: string, picked: number, all: number) => picked === 0 ? verb : picked === all && all > 1 ? verb + " all" : verb + " " + picked;

/**
 * Edits an agent left for the person: each with what it was, struck through,
 * and what it would be. All are chosen to start; Apply and Discard act on the
 * chosen ones.
 */
export function BoardReviewList({ changes, onApply, onDiscard, onFocusChange, client }: {
  changes: readonly BoardReviewChange[];
  onApply: (keys: Set<string>) => void;
  onDiscard: (keys: Set<string>) => void;
  /** The change the person is on, to show it on the board. */
  onFocusChange?: (change: BoardReviewChange | null) => void;
  client: string;
}) {
  const pending = changes.filter(change => change.state === "pending");
  // What the person unticked; everything else pending is chosen, new changes included.
  const [unchosen, setUnchosen] = useState<Set<string>>(() => new Set());
  const picked = new Set(pending.map(change => change.key).filter(key => !unchosen.has(key)));
  return <div className="board-review">
    <ul className="board-review-list" aria-label={"Changes from " + client + " to review"}>
      {pending.map(change => <li key={change.key} className="board-review-change"
        onPointerEnter={() => onFocusChange?.(change)} onPointerLeave={() => onFocusChange?.(null)}
        onFocus={() => onFocusChange?.(change)} onBlur={() => onFocusChange?.(null)}>
        <label>
          <Checkbox checked={picked.has(change.key)} onChange={event => setUnchosen(current => {
            const next = new Set(current);
            if (event.target.checked) next.delete(change.key); else next.add(change.key);
            return next;
          })} />
          <span className="board-review-body">
            <span className="board-review-what"><bdi>{change.what}</bdi><span className="board-review-reason">{REASONS[change.reason]}</span></span>
            {/* A removal says so once, in its reason; what goes is struck through. */}
            {change.before && <del className="board-review-before"><bdi>{change.before}</bdi></del>}
            {change.after && <ins className="board-review-after"><bdi>{change.after}</bdi></ins>}
            {change.note && <span className="board-review-note">{change.note}</span>}
          </span>
        </label>
      </li>)}
    </ul>
    <div className="board-review-actions">
      {/* After either, what is left starts chosen again. */}
      <Button variant="ghost" size="compact" disabled={picked.size === 0} onClick={() => { onDiscard(picked); setUnchosen(new Set()); }}>
        {actionLabel("Discard", picked.size, pending.length)}</Button>
      <Button variant="primary" size="compact" disabled={picked.size === 0} onClick={() => { onApply(picked); setUnchosen(new Set()); }}>
        {actionLabel("Apply", picked.size, pending.length)}</Button>
    </div>
  </div>;
}

/** The review on its own screen: the list on the left, the board in miniature on the right with the change in hand marked. */
export default function BoardNeedsReview({ doc, scenes: sceneList, changes, client, rationale, onApply, onDiscard, onClose }: {
  doc: Pick<PlanningBoardDocument, "items" | "arrows">;
  scenes: readonly { id: string; name: string }[];
  changes: readonly BoardReviewChange[];
  client: string;
  rationale: string;
  onApply: (keys: Set<string>) => void;
  onDiscard: (keys: Set<string>) => void;
  onClose: () => void;
}) {
  const [focus, setFocus] = useState<BoardReviewChange | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => { dialog.current?.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true }); }, []);
  const pending = changes.filter(change => change.state === "pending");
  useEffect(() => { if (pending.length === 0) onClose(); }, [pending.length, onClose]);
  const marked = useMemo(() => new Set(pending.flatMap(change => {
    if (change.op.op === "remove_arrow" || change.op.op === "set_arrow") {
      const arrow = doc.arrows.find(candidate => candidate.id === change.op.id);
      return arrow ? [arrow.from, arrow.to] : [];
    }
    return change.op.op === "move_to_frame" && change.op.frame ? [change.op.id, change.op.frame] : [change.op.id];
  })), [doc.arrows, pending]);
  const focused = focus ? new Set(focus.op.op === "move_to_frame" && focus.op.frame ? [focus.op.id, focus.op.frame]
    : focus.op.op === "set_arrow" || focus.op.op === "remove_arrow"
      ? doc.arrows.filter(arrow => arrow.id === focus.op.id).flatMap(arrow => [arrow.from, arrow.to]) : [focus.op.id]) : new Set<string>();
  const bounds = unionRect(doc.items.map(item => item.rect));
  // About 13px on screen at the usual size of the map.
  const label = bounds ? Math.max(14, Math.max(bounds.w, bounds.h) / 70) : 14;
  const scenes = useMemo(() => new Map(sceneList.map(scene => [scene.id, scene.name])), [sceneList]);
  return <div className="board-review-screen" role="dialog" aria-modal="true" aria-label={"Review " + client + "'s changes"} ref={dialog}
    onPointerDown={event => event.stopPropagation()}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
    }}>
    <section className="board-review-side">
      <header className="board-activity-head">
        <h3>{"Review " + client + "'s changes"}</h3>
        <IconButton icon={X} label="Close review" size="sm" onClick={onClose} />
      </header>
      <p className="board-review-rationale">{rationale}</p>
      <BoardReviewList changes={changes} client={client} onApply={onApply} onDiscard={onDiscard} onFocusChange={setFocus} />
    </section>
    <figure className="board-review-map" aria-hidden="true">
      {bounds && <svg viewBox={[bounds.x - 40, bounds.y - 40 - label * 2, bounds.w + 80, bounds.h + 80 + label * 2].join(" ")} preserveAspectRatio="xMidYMid meet">
        {[...doc.items].sort((a, b) => Number(b.kind === "scene_frame") - Number(a.kind === "scene_frame")).map(item =>
          <rect key={item.id} x={item.rect.x} y={item.rect.y} width={item.rect.w} height={item.rect.h} rx={item.kind === "scene_frame" ? 16 : 8}
            data-frame={item.kind === "scene_frame" || undefined} data-tone={item.kind === "note" && item.tone ? item.tone : undefined}
            data-marked={marked.has(item.id) || undefined} data-focused={focused.has(item.id) || undefined} />)}
        {/* Frame names, so the person can tell where a change is. */}
        {doc.items.filter(item => item.kind === "scene_frame").map(item =>
          <text key={"name-" + item.id} x={item.rect.x + 4} y={item.rect.y - label * 0.6} fontSize={label}>
            {(item.scene_id ? scenes.get(item.scene_id) || item.text : item.text) || "Untitled scene"}</text>)}
      </svg>}
    </figure>
  </div>;
}
