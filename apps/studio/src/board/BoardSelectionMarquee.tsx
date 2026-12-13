import type { BoardRect } from "./planningBoardContract";

/** The drag rectangle of the Select tool, in screen pixels: a tonal fill and a 1px border. */
export default function BoardSelectionMarquee({ rect }: { rect: BoardRect }) {
  return <div className="board-marquee" aria-hidden="true"
    style={{ transform: "translate(" + rect.x + "px, " + rect.y + "px)", width: rect.w, height: rect.h }} />;
}
