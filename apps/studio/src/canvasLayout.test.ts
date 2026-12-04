import { describe, expect, it } from "vitest";
import { previewCanvasLayout } from "./canvasLayout";
import { fixtureProject } from "./fixture";
import type { CanvasLayout, CanvasNode, Scene } from "./types";

function visualSource() {
  const original = fixtureProject.scenes[0];
  const beat = { id: "beat", label: "Finding", objective: "Compare evidence",
    start: { num: "1", den: "1" }, duration: { num: "1", den: "1" } };
  const nodeIds: CanvasLayout["node_ids"] = ["first", "second", "third"];
  const nodes: CanvasNode[] = [...nodeIds, "untouched"].map((id, index) => ({
    ...structuredClone(original.nodes[0]), id, name: id, kind: "rectangle", parent_id: null,
    coordinate_space: "project_pixels", x: 80 + index * 80, y: 120, width: 120, height: 100,
    rotation_deg: 0, opacity: 1, text: null, relations: [], keyframes: [], property_locks: [],
  }));
  const scene: Scene = {...original, renderer: "motion-canvas", nodes, beats: [beat]};
  const layout: CanvasLayout = { scene_id: scene.id, beat_id: beat.id, node_ids: nodeIds, template: "comparison" };
  return { scene, layout };
}

describe("bounded visual layout source previews", () => {
  it("fits each original object into one of three different editable arrangements", () => {
    const { scene, layout } = visualSource();
    const before = structuredClone(scene);
    const comparison = previewCanvasLayout(scene, layout);
    const sequence = previewCanvasLayout(scene, { ...layout, template: "sequence" });
    const focus = previewCanvasLayout(scene, { ...layout, template: "focus" });
    expect([comparison[0].x, sequence[0].x, focus[0].x]).toEqual([106, 100, 146]);
    expect([comparison[0].width, sequence[0].width, focus[0].width]).toEqual([768, 480, 1008]);
    expect(focus[3]).toEqual(before.nodes[3]);
    expect(scene).toEqual(before);
  });

  it("does not preview a foreign beat or objects owned by a saved relation", () => {
    const { scene, layout } = visualSource();
    expect(() => previewCanvasLayout(scene, {...layout, beat_id: "foreign"})).toThrow("exact authored beat");
    scene.nodes[3].relations = [{ id: "relation", kind: "follow", target_id: layout.node_ids[0] }];
    expect(() => previewCanvasLayout(scene, layout)).toThrow("no longer independent");
  });
});
