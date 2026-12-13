import type { Asset, Project } from "../types";
import { boardItemName } from "./BoardCard";
import { frameState, sceneIndex, type BoardScene } from "./boardScenes";
import type { BoardArrow, BoardItem, PlanningBoardDocument } from "./planningBoardContract";

export type BoardOutlineGroup = { frame: BoardItem | null; state: "linked" | "draft" | "missing" | null; number: number | null; title: string; items: BoardItem[] };

/** Cards grouped by scene in project order, then Drafts, then scenes not in this branch, then the cards in no scene. */
export function boardOutline(doc: Pick<PlanningBoardDocument, "items">, scenes: readonly BoardScene[] = []): BoardOutlineGroup[] {
  const index = sceneIndex(scenes);
  const rank = { linked: 0, draft: 1, missing: 2 } as const;
  const frames = doc.items.filter(item => item.kind === "scene_frame").map(frame => ({ frame, state: frameState(frame, index) }))
    .sort((a, b) => rank[a.state.state] - rank[b.state.state]
      || (a.state.state === "linked" && b.state.state === "linked" ? a.state.number - b.state.number : 0) || a.frame.seq - b.frame.seq);
  const byReadingOrder = (a: BoardItem, b: BoardItem) => a.rect.y - b.rect.y || a.rect.x - b.rect.x || a.seq - b.seq;
  const groups: BoardOutlineGroup[] = frames.map(({ frame, state }) => ({
    frame, state: state.state, number: state.state === "linked" ? state.number : null,
    title: (state.state === "linked" ? state.sceneName : frame.text) || "Untitled scene",
    items: doc.items.filter(item => item.parent === frame.id).sort(byReadingOrder),
  }));
  const loose = doc.items.filter(item => item.kind !== "scene_frame" && item.parent === null).sort(byReadingOrder);
  if (loose.length > 0) groups.push({ frame: null, state: null, number: null, title: "Not in a scene", items: loose });
  return groups;
}

/** A plain list of the board for screen readers and keyboard use. Choosing a card shows it on the canvas. */
export default function BoardOutline({ doc, project, onShow, onShowArrow }: {
  doc: PlanningBoardDocument;
  project: Project;
  onShow: (id: string) => void;
  onShowArrow?: (id: string) => void;
}) {
  const assets = new Map(project.assets.map(asset => [asset.id, asset] as [string, Asset]));
  const groups = boardOutline(doc, project.scenes);
  const titles = new Map(groups.flatMap(group => group.frame ? [[group.frame.id, group.title] as [string, string]] : []));
  return <nav className="board-outline" aria-label="Board outline">
    {groups.length === 0 && <p className="board-outline-empty">The board is empty.</p>}
    {groups.map(group => <section key={group.frame?.id ?? "loose"} className="board-outline-group"
      aria-label={group.state === "linked" ? "Scene " + group.number + ": " + group.title
        : group.state === "draft" ? "Draft scene: " + group.title
        : group.state === "missing" ? "Scene not in this branch: " + group.title : group.title}>
      <h3>
        {group.frame
          ? <a href={"#board-" + group.frame.id} onClick={event => { event.preventDefault(); onShow(group.frame!.id); }}>
            {group.state === "linked" && <span className="num board-outline-number">{group.number}</span>}
            {group.state === "draft" && <span className="board-outline-draft">Draft</span>}{group.title}
          </a>
          : group.title}
      </h3>
      {group.items.length === 0 && !doc.arrows.some(arrow => relationLine(arrow, group.frame?.id, titles) !== null)
        ? <p className="board-outline-empty">No cards yet.</p>
        : <ul>
          {group.items.map(item => <li key={item.id}>
            <a href={"#board-" + item.id} onClick={event => { event.preventDefault(); onShow(item.id); }}>
              {boardItemName(item, item.asset_id ? assets.get(item.asset_id) : undefined)}
            </a>
          </li>)}
          {group.frame && doc.arrows.flatMap(arrow => {
            const line = relationLine(arrow, group.frame!.id, titles);
            return line === null ? [] : [<li key={arrow.id}>
              <a href={"#board-" + arrow.id} onClick={event => { event.preventDefault(); onShowArrow?.(arrow.id); }}>{line}</a>
            </li>];
          })}
        </ul>}
    </section>)}
  </nav>;
}

/** How an arrow reads under one of its frames, or null when it is not listed there. Then is listed under its origin only. */
export function relationLine(arrow: BoardArrow, frameId: string | undefined, titles: ReadonlyMap<string, string>): string | null {
  if (!frameId || (arrow.from !== frameId && arrow.to !== frameId)) return null;
  const name = (id: string) => titles.get(id) ?? "a removed frame";
  const note = arrow.label ? ": " + arrow.label : "";
  const origin = arrow.from === frameId;
  if (arrow.kind === "then") return origin ? "Then " + name(arrow.to) + note : null;
  if (arrow.kind === "same_scene") {
    return (origin ? "Same scene as " + name(arrow.to) + ", this part first" : "Same scene as " + name(arrow.from) + ", this part second") + note;
  }
  return (origin ? "Alternative version: " + name(arrow.to) : "Alternative to " + name(arrow.from)) + note;
}
