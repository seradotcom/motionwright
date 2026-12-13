import type { Asset, Project } from "../types";
import { boardItemName } from "./BoardCard";
import { frameNumbers } from "./boardModel";
import type { BoardItem, PlanningBoardDocument } from "./planningBoardContract";

export type BoardOutlineGroup = { frame: BoardItem | null; number: number | null; items: BoardItem[] };

/** Cards grouped by scene frame in frame order, then the cards in no scene. */
export function boardOutline(doc: Pick<PlanningBoardDocument, "items">): BoardOutlineGroup[] {
  const numbers = frameNumbers(doc.items);
  const frames = doc.items.filter(item => item.kind === "scene_frame").sort((a, b) => a.seq - b.seq);
  const byReadingOrder = (a: BoardItem, b: BoardItem) => a.rect.y - b.rect.y || a.rect.x - b.rect.x || a.seq - b.seq;
  const groups: BoardOutlineGroup[] = frames.map(frame => ({
    frame, number: numbers.get(frame.id) ?? null,
    items: doc.items.filter(item => item.parent === frame.id).sort(byReadingOrder),
  }));
  const loose = doc.items.filter(item => item.kind !== "scene_frame" && item.parent === null).sort(byReadingOrder);
  if (loose.length > 0) groups.push({ frame: null, number: null, items: loose });
  return groups;
}

/** A plain list of the board for screen readers and keyboard use. Choosing a card shows it on the canvas. */
export default function BoardOutline({ doc, project, onShow }: {
  doc: PlanningBoardDocument;
  project: Project;
  onShow: (id: string) => void;
}) {
  const assets = new Map(project.assets.map(asset => [asset.id, asset] as [string, Asset]));
  const groups = boardOutline(doc);
  return <nav className="board-outline" aria-label="Board outline">
    {groups.length === 0 && <p className="board-outline-empty">The board is empty.</p>}
    {groups.map(group => <section key={group.frame?.id ?? "loose"} className="board-outline-group"
      aria-label={group.frame ? "Scene " + group.number + ": " + (group.frame.text || "Untitled scene") : "Not in a scene"}>
      <h3>
        {group.frame
          ? <a href={"#board-" + group.frame.id} onClick={event => { event.preventDefault(); onShow(group.frame!.id); }}>
            <span className="num board-outline-number">{group.number}</span>{group.frame.text || "Untitled scene"}
          </a>
          : "Not in a scene"}
      </h3>
      {group.items.length === 0
        ? <p className="board-outline-empty">No cards yet.</p>
        : <ul>
          {group.items.map(item => <li key={item.id}>
            <a href={"#board-" + item.id} onClick={event => { event.preventDefault(); onShow(item.id); }}>
              {boardItemName(item, item.asset_id ? assets.get(item.asset_id) : undefined)}
            </a>
          </li>)}
        </ul>}
    </section>)}
  </nav>;
}
