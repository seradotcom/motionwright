import { Film, Image as ImageGlyph, MoveRight, Square, Type, Volume2, type StudioIcon } from "../studioIcons";
import type { Asset, Project } from "../types";
import { BeatGlyph, EllipseGlyph, NoteGlyph } from "./boardIcons";
import { boardItemName, plural } from "./BoardCard";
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

const KIND_ROWS: Record<Exclude<BoardItem["kind"], "scene_frame">, { word: string; icon: StudioIcon }> = {
  image: { word: "Image", icon: ImageGlyph }, video: { word: "Video", icon: Film }, audio: { word: "Audio", icon: Volume2 },
  note: { word: "Note", icon: NoteGlyph }, text: { word: "Text", icon: Type }, shape: { word: "Shape", icon: Square }, beat: { word: "Beat", icon: BeatGlyph },
};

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
          : <span className="board-outline-loose">{group.title}</span>}
        {group.items.length > 0 && <span className="board-outline-count num" aria-hidden="true">{plural(group.items.length, "item")}</span>}
      </h3>
      {group.items.length === 0 && !doc.arrows.some(arrow => relationLine(arrow, group.frame?.id, titles) !== null)
        ? <p className="board-outline-empty">No cards yet.</p>
        : <ul>
          {group.items.map(item => {
            const name = boardItemName(item, item.asset_id ? assets.get(item.asset_id) : undefined);
            const row = item.kind === "scene_frame" ? null : KIND_ROWS[item.kind];
            const Glyph = item.kind === "shape" && item.shape === "ellipse" ? EllipseGlyph : row?.icon;
            // The kind is said once, as a word on the right; the name keeps it for screen readers.
            return <li key={item.id}>
              <a href={"#board-" + item.id} aria-label={name} onClick={event => { event.preventDefault(); onShow(item.id); }}>
                {Glyph && <Glyph size={14} aria-hidden="true" className="board-outline-icon" />}
                <span className="board-outline-text">{item.kind === "beat"
                  ? <>{item.text || "Untitled beat"}{item.detail && <span className="board-outline-note">{item.detail}</span>}</>
                  : row ? name.replace(/^(Image|Video|Audio|Note|Text|Ellipse|Rectangle): /, "") : name}</span>
                {row && <span className="board-outline-kind" aria-hidden="true">{item.kind === "shape" ? (item.shape === "ellipse" ? "Ellipse" : "Rectangle") : row.word}</span>}
              </a>
            </li>;
          })}
          {group.frame && doc.arrows.flatMap(arrow => {
            const parts = relationParts(arrow, group.frame!.id, titles);
            return parts === null ? [] : [<li key={arrow.id}>
              <a href={"#board-" + arrow.id} aria-label={relationLine(arrow, group.frame!.id, titles)!}
                onClick={event => { event.preventDefault(); onShowArrow?.(arrow.id); }}>
                <MoveRight size={14} aria-hidden="true" className="board-outline-icon" />
                <span className="board-outline-text">{parts.text}{parts.note && <span className="board-outline-note">{parts.note}</span>}</span>
                <span className="board-outline-kind" aria-hidden="true">Arrow</span>
              </a>
            </li>];
          })}
        </ul>}
    </section>)}
  </nav>;
}

/** How an arrow reads under one of its frames, or null when it is not listed there. Then is listed under its origin only. */
export function relationLine(arrow: BoardArrow, frameId: string | undefined, titles: ReadonlyMap<string, string>): string | null {
  const parts = relationParts(arrow, frameId, titles);
  return parts && parts.text + (parts.note ? ": " + parts.note : "");
}

/** The line and the arrow's own words, apart, so the outline can set the words quieter. */
export function relationParts(arrow: BoardArrow, frameId: string | undefined, titles: ReadonlyMap<string, string>): { text: string; note: string } | null {
  if (!frameId || (arrow.from !== frameId && arrow.to !== frameId)) return null;
  const name = (id: string) => titles.get(id) ?? "a removed frame";
  const origin = arrow.from === frameId;
  const note = arrow.label;
  if (arrow.kind === "then") return origin ? { text: "Then " + name(arrow.to), note } : null;
  if (arrow.kind === "same_scene") {
    return { text: origin ? "First part of one scene with " + name(arrow.to) : "Second part of one scene with " + name(arrow.from), note };
  }
  return { text: origin ? "Alternative version: " + name(arrow.to) : "Alternative to " + name(arrow.from), note };
}
