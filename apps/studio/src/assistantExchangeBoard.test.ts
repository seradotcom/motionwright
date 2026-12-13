import { describe, expect, it } from "vitest";
import { createAssistantPlanningRequest, createAssistantRequest, MAX_ASSISTANT_BOARD_ITEMS, type AssistantBoardReference } from "./assistantExchange";
import { fixtureProject } from "./fixture";

const note: AssistantBoardReference = { id: "n1", kind: "note", label: "Note: Slow push in", text: "Slow push in", detail: "", scene_id: null, asset_id: null };

describe("Agent requests carry attached board items", () => {
  it("sends board items as context, leaving empty fields out", () => {
    const scene = fixtureProject.scenes[0]!;
    const beat = { ...note, id: "b1", kind: "beat", text: "Reveal", detail: "The logo lands", scene_id: scene.id };
    const request = JSON.parse(createAssistantRequest(fixtureProject, scene, null, 0, "Use these", [], "objects", { board: [note, beat] }));
    expect(request.board_items).toEqual([
      { id: "n1", kind: "note", text: "Slow push in" },
      { id: "b1", kind: "beat", text: "Reveal", detail: "The logo lands", scene_id: scene.id },
    ]);
  });

  it("names attached media and stays out of requests without board items", () => {
    const asset = fixtureProject.assets[0];
    const planning = JSON.parse(createAssistantPlanningRequest(fixtureProject, 0, "Add a scene", [], "new-scene"));
    expect(planning).not.toHaveProperty("board_items");
    if (!asset) return;
    const withMedia = JSON.parse(createAssistantPlanningRequest(fixtureProject, 0, "Add a scene", [], "new-scene",
      { board: [{ ...note, kind: "image", text: "", asset_id: asset.id }] }));
    expect(withMedia.board_items[0].media).toEqual({ id: asset.id, name: asset.name, media_type: asset.media_type });
  });

  it("refuses more board items than it can carry", () => {
    const many = Array.from({ length: MAX_ASSISTANT_BOARD_ITEMS + 1 }, (_, index) => ({ ...note, id: "n" + index }));
    expect(() => createAssistantPlanningRequest(fixtureProject, 0, "Add a scene", [], "new-scene", { board: many })).toThrow(/up to 24 board items/);
  });
});
