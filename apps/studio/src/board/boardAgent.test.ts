import { describe, expect, it } from "vitest";
import { askPlaceholder, boardReferences } from "./boardAgent";
import { createBoardItem } from "./boardModel";

const scenes = [{ id: "s1", name: "Opening" }];

describe("board items as Agent context", () => {
  const frame = { ...createBoardItem("scene_frame", { id: "f", x: 0, y: 0, seq: 1 }), scene_id: "s1", text: "Old name" };
  const draft = { ...createBoardItem("scene_frame", { id: "d", x: 800, y: 0, seq: 2 }), text: "Teaser" };
  const note = { ...createBoardItem("note", { id: "n", x: 10, y: 10, seq: 3, parent: "f" }), text: "Slow   push in\nno music" };
  const image = { ...createBoardItem("image", { id: "i", x: 10, y: 10, seq: 4, parent: "d", asset_id: "a1" }) };
  const doc = { items: [image, note, draft, frame] };

  it("labels each item, keeps board order and names the scene it belongs to", () => {
    const refs = boardReferences(doc, ["i", "n", "d", "f"], scenes, [{ id: "a1", name: "table.png", media_type: "image/png", content_sha256: null, source_revision: null }]);
    expect(refs.map(ref => ref.label)).toEqual(["Scene 1: Opening", "Draft: Teaser", "Note: Slow push in no music", "Image: table.png"]);
    expect(refs.map(ref => ref.scene_id)).toEqual(["s1", null, "s1", null]);
    expect(refs[3].asset_id).toBe("a1");
  });

  it("asks a scene what it should do, and otherwise about the items", () => {
    const [scene] = boardReferences(doc, ["f"], scenes, []);
    expect(askPlaceholder([scene])).toBe("What should this scene do?");
    expect(askPlaceholder(boardReferences(doc, ["n"], scenes, []))).toBe("Ask about this item");
    expect(askPlaceholder(boardReferences(doc, ["n", "i"], scenes, []))).toBe("Ask about these 2 items");
  });
});
