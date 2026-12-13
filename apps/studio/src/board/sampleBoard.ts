import { createBoardItem, emptyBoard } from "./boardModel";
import type { PlanningBoardDocument } from "./planningBoardContract";

/**
 * A small starting board for the browser demo, where projects have no
 * imported media: two scene frames joined by an arrow, a note, a beat, a
 * title and an annotation. Ids derive from the project so reloads agree.
 */
export function sampleBoard(projectId: string): PlanningBoardDocument {
  const doc = emptyBoard(projectId);
  const prefix = projectId.replace(/[^a-zA-Z0-9-]/g, "").slice(0, 24) || "board";
  const id = (name: string) => prefix + "-sample-" + name;
  let seq = 1;
  const opening = createBoardItem("scene_frame", { id: id("opening"), x: 0, y: 80, seq: seq++, text: "Opening" });
  const reveal = createBoardItem("scene_frame", { id: id("reveal"), x: 736, y: 80, seq: seq++, text: "The reveal" });
  doc.items = [
    opening,
    reveal,
    createBoardItem("text", { id: id("title"), x: 0, y: 0, w: 480, h: 48, seq: seq++, text: "Launch film, first pass" }),
    createBoardItem("note", { id: id("note"), x: 24, y: 144, seq: seq++, tone: 2, parent: opening.id, z: 1,
      text: "Slow push in on the product. No music yet, only room tone." }),
    createBoardItem("beat", { id: id("beat-open"), x: 248, y: 144, seq: seq++, parent: opening.id, z: 1,
      text: "Set the mood", detail: "A quiet, dark table before anything happens" }),
    createBoardItem("beat", { id: id("beat-reveal"), x: 760, y: 144, seq: seq++, parent: reveal.id, z: 1,
      text: "Reveal the logo", detail: "The audience sees the brand for the first time" }),
    createBoardItem("note", { id: id("note-reveal"), x: 1024, y: 144, seq: seq++, tone: 1, parent: reveal.id, z: 1,
      text: "Hold on the logo for two seconds" }),
    createBoardItem("shape", { id: id("maybe"), x: 24, y: 560, seq: seq++, shape: "ellipse", text: "Maybe a second angle", w: 200, h: 96 }),
  ];
  doc.next_seq = seq;
  doc.arrows = [{ id: id("cut"), from: opening.id, to: reveal.id, label: "Match cut on the table edge" }];
  return doc;
}
