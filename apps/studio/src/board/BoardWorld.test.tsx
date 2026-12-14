import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import fixture from "./fixtures/planning-board-v1.json";
import { BoardWorld, type BoardWorldProps } from "./BoardWorld";
import { boardOutline } from "./BoardOutline";
import { createBoardItem } from "./boardModel";
import type { BoardItem, PlanningBoardDocument } from "./planningBoardContract";
import type { Project } from "../types";

const project = {
  id: fixture.project_id, generation: "g", revision: 1, active_branch: "main",
  scenes: [{ id: "b2000000-0000-4000-8000-000000000001", name: "Opening" }],
  assets: [{ id: "c3000000-0000-4000-8000-000000000001", name: "table.png", media_type: "image/png", content_sha256: null, source_revision: null }],
} as unknown as Project;

function render(items: readonly BoardItem[], overrides: Partial<BoardWorldProps> = {}) {
  return renderToStaticMarkup(<BoardWorld items={items} arrows={[]} view={{ x: 0, y: 0, zoom: 1 }} size={{ width: 1440, height: 900 }}
    selection={new Set()} editingId={null} project={project} desktop={false}
    onCommitEdit={() => {}} onCancelEdit={() => {}} onOpenInEditor={() => {}} {...overrides} />);
}

const cards = (html: string) => html.match(/data-board-item="/g)?.length ?? 0;

/** 300 cards on a 20 by 15 grid, 400 px apart. */
function manyItems(): BoardItem[] {
  return Array.from({ length: 300 }, (_, index) => createBoardItem(index % 3 === 0 ? "note" : index % 3 === 1 ? "text" : "beat", {
    id: "item-" + index, x: (index % 20) * 400, y: Math.floor(index / 20) * 400, seq: index + 1, text: "Card " + index,
  }));
}

describe("BoardWorld", () => {
  it("renders the fixture with frame headers, scene state and arrows", () => {
    const doc = structuredClone(fixture) as PlanningBoardDocument;
    const html = renderToStaticMarkup(<BoardWorld items={doc.items} arrows={doc.arrows} view={{ x: 100, y: 100, zoom: 1 }}
      size={{ width: 1440, height: 900 }} selection={new Set()} editingId={null} project={project} desktop={false}
      onCommitEdit={() => {}} onCancelEdit={() => {}} onOpenInEditor={() => {}} />);
    expect(cards(html)).toBe(doc.items.length);
    expect(html).toContain("Match cut on the table edge");
    expect(html).toContain("aria-label=\"Scene 1: Opening, 2 items\"");
    expect(html).toContain("aria-label=\"Open in editor\"");
    // The fixture's second frame links no scene, so it is a Draft without a number.
    expect(html).toContain("aria-label=\"Draft scene: The reveal, 1 item\"");
    expect(html).toContain(">Draft</span>");
    expect(html).not.toContain("Not in this branch");
    expect(html).not.toContain("Length unknown");
    expect(html).not.toContain("·");
  });

  it("flags a frame whose scene is not in the active branch", () => {
    const frame = createBoardItem("scene_frame", { id: "f", x: 0, y: 0, seq: 1, text: "Gone", scene_id: "elsewhere" });
    const html = render([frame]);
    expect(html).toContain("Not in this branch");
    expect(html).not.toContain("Open in editor");
    expect(html).not.toContain("board-frame-number");
  });

  it("names a linked frame after its scene and hides an empty counter", () => {
    const frame = createBoardItem("scene_frame", { id: "f", x: 0, y: 0, seq: 1, text: "Old copy", scene_id: "b2000000-0000-4000-8000-000000000001" });
    const html = render([frame]);
    expect(html).toContain(">Opening</span>");
    expect(html).not.toContain("Old copy");
    // Renaming is explained on request (double-click or Enter), not by a tooltip on every hover.
    expect(html).not.toContain("Rename this scene in the editor");
    expect(html).not.toContain("board-frame-count");
  });

  it("offers Create scene in the name row of a hovered Draft only", () => {
    const frame = createBoardItem("scene_frame", { id: "f", x: 0, y: 0, seq: 1, text: "Idea" });
    expect(render([frame], { onCreateScene: () => {} })).not.toContain("Create scene");
    expect(render([frame], { onCreateScene: () => {}, hoveredFrame: "f" })).toContain("Create scene");
    // Selected, the Draft offers it in its selection bar instead of its name row.
    expect(render([frame], { onCreateScene: () => {}, selection: new Set(["f"]) })).not.toContain("Create scene");
    expect(render([frame], { onCreateScene: () => {}, creatingFrame: "f" })).toContain("Creating scene");
  });

  it("never draws a waveform for audio", () => {
    const audio = createBoardItem("audio", { id: "a", x: 0, y: 0, seq: 1, asset_id: "missing" });
    const html = render([audio]);
    expect(html).toContain("File not in this project");
    expect(html).not.toMatch(/<path[^>]*waveform|<polyline/);
  });

  it("marks the selection and shows resize handles only for one card", () => {
    const items = manyItems().slice(0, 2);
    expect(render(items, { selection: new Set(["item-0"]) }).match(/data-board-handle=/g)).toHaveLength(4);
    expect(render(items, { selection: new Set(["item-0", "item-1"]) })).not.toContain("data-board-handle=");
    expect(render(items, { selection: new Set(["item-0"]) })).toContain("data-selected=\"true\"");
  });

  it("culls 300 cards to the window and renders them quickly", () => {
    const items = manyItems();
    const started = performance.now();
    const html = render(items, { view: { x: 0, y: 0, zoom: 1 } });
    const elapsed = performance.now() - started;
    const shown = cards(html);
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(40);
    expect(elapsed).toBeLessThan(500);

    const all = render(items, { view: { x: 0, y: 0, zoom: 0.1 } });
    expect(cards(all)).toBe(300);
  });

  it("keeps a selected card rendered when it is off screen, so focus stays on the board", () => {
    const html = render(manyItems(), { selection: new Set(["item-299"]) });
    expect(html).toContain("data-board-item=\"item-299\"");
  });

  it("below 25% zoom draws plain blocks without text", () => {
    const html = render(manyItems(), { view: { x: 0, y: 0, zoom: 0.2 } });
    expect(html).toContain("data-block");
    expect(html).not.toContain("Card 0<");
    const near = render(manyItems(), { view: { x: 0, y: 0, zoom: 0.25 } });
    expect(near).toContain("Card 0<");
  });
});

describe("boardOutline", () => {
  it("groups cards by scene in project order, then drafts, then the cards in no scene", () => {
    const groups = boardOutline(structuredClone(fixture) as PlanningBoardDocument, project.scenes);
    expect(groups.map(group => group.frame?.text ?? null)).toEqual(["Opening", "The reveal", null]);
    expect(groups.map(group => group.state)).toEqual(["linked", "draft", null]);
    expect(groups.map(group => group.number)).toEqual([1, null, null]);
    expect(groups[0].items.map(item => item.kind)).toEqual(["image", "note"]);
    expect(groups[2].items.map(item => item.kind)).toEqual(["video", "shape"]);
  });

  it("puts a scene that is not in this branch after the drafts", () => {
    const groups = boardOutline(structuredClone(fixture) as PlanningBoardDocument, []);
    expect(groups.map(group => group.state)).toEqual(["draft", "missing", null]);
  });
});
