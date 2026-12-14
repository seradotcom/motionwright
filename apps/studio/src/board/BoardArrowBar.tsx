import { useRef, type KeyboardEvent } from "react";
import { ArrowRightLeft } from "../studioIcons";
import { IconButton } from "../ui";
import { useSegmentThumb } from "../ui/primitives/SegmentedControl";
import { RELATION_NAMES } from "./boardArrows";
import { StraightenGlyph } from "./boardIcons";
import { BOARD_ARROW_KINDS, type BoardArrowKind } from "./planningBoardContract";

/**
 * The island over a selected arrow: what the two frames are to each other,
 * and which way the arrow goes. It keeps its size at any zoom. A relation the
 * board would refuse stays focusable and says why, instead of disappearing.
 */
export default function BoardArrowBar({ at, kind, blocked, reverseBlocked, onKind, onReverse, onStraighten }: {
  at: { x: number; y: number };
  kind: BoardArrowKind;
  /** Why each relation is not available, or null. */
  blocked: Record<BoardArrowKind, string | null>;
  reverseBlocked: string | null;
  onKind: (kind: BoardArrowKind) => void;
  onReverse: () => void;
  /** Only for a bent arrow: lets it find its own way again. */
  onStraighten?: (() => void) | null;
}) {
  const track = useSegmentThumb(kind);
  const radios = useRef<(HTMLButtonElement | null)[]>([]);
  // Arrow keys move the focus and the choice together, skipping what is not available.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const at = BOARD_ARROW_KINDS.indexOf(kind);
    for (let offset = 1; offset < BOARD_ARROW_KINDS.length; offset += 1) {
      const index = (at + step * offset + BOARD_ARROW_KINDS.length * offset) % BOARD_ARROW_KINDS.length;
      const next = BOARD_ARROW_KINDS[index];
      if (blocked[next]) continue;
      radios.current[index]?.focus();
      onKind(next);
      return;
    }
  };
  const swap = kind === "same_scene" ? "Swap part order" : "Reverse direction";
  return <div className="board-selection-bar board-arrow-bar" role="toolbar" aria-label="Arrow"
    style={{ transform: "translate(" + Math.round(at.x) + "px, " + Math.round(at.y) + "px) translateX(-50%)" }}
    onPointerDown={event => event.stopPropagation()}>
    <div ref={track} role="radiogroup" aria-label="Relation" className="mw-segmented" data-size="28" onKeyDown={onKeyDown}>
      <span className="mw-segmented-thumb" aria-hidden="true" />
      {BOARD_ARROW_KINDS.map((value, index) => {
        const reason = blocked[value];
        return <button key={value} ref={element => { radios.current[index] = element; }} type="button" role="radio"
          className="mw-segment" aria-checked={value === kind} aria-disabled={reason ? true : undefined}
          data-disabled={reason ? "" : undefined} aria-description={reason ?? undefined} data-studio-tooltip={reason ?? undefined}
          tabIndex={value === kind ? 0 : -1} onClick={() => { if (!reason && value !== kind) onKind(value); }}>
          {RELATION_NAMES[value]}
        </button>;
      })}
    </div>
    <span className="board-toolbar-rule" aria-hidden="true" />
    <IconButton icon={ArrowRightLeft} label={swap} size="sm" aria-disabled={reverseBlocked ? true : undefined}
      data-disabled={reverseBlocked ? "" : undefined}
      data-studio-tooltip={reverseBlocked ?? swap + " (Shift R)"} onClick={() => { if (!reverseBlocked) onReverse(); }} />
    {onStraighten && <IconButton icon={StraightenGlyph} label="Straighten" size="sm" data-studio-tooltip="Straighten" onClick={onStraighten} />}
  </div>;
}
