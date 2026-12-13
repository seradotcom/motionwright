import { createBoardItem, emptyBoard } from "./boardModel";
import type { PlanningBoardDocument } from "./planningBoardContract";

export type SampleScene = { id: string; name: string };

/**
 * The starting board for the browser demo: one frame per project scene, in
 * the project's order and with the scene's own name, joined left to right.
 * It invents no content; the only text is a neutral prompt in the first frame.
 * Ids derive from the project so reloads agree.
 */
export function sampleBoard(projectId: string, scenes: readonly SampleScene[] = []): PlanningBoardDocument {
  const doc = emptyBoard(projectId);
  const prefix = projectId.replace(/[^a-zA-Z0-9-]/g, "").slice(0, 24) || "board";
  const id = (name: string) => prefix + "-sample-" + name;
  let seq = 1;
  const frames = scenes.slice(0, 24).map((scene, index) => createBoardItem("scene_frame", {
    id: id("scene-" + index), x: index * 736, y: 0, seq: seq++, text: scene.name, scene_id: scene.id,
  }));
  doc.items = [...frames];
  if (frames.length > 0) {
    doc.items.push(createBoardItem("note", { id: id("note"), x: 24, y: 64, seq: seq++, tone: 0, parent: frames[0].id, z: 1,
      text: "Drop references and notes for this scene here." }));
  }
  doc.next_seq = seq;
  return doc;
}
