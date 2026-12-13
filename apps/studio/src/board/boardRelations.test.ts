import { describe, expect, it } from "vitest";
import { createAssistantPlanningRequest, BOARD_RELATION_MEANINGS, relationsFor, type AssistantBoardReference } from "../assistantExchange";
import { fixtureProject } from "../fixture";
import { relationLine } from "./BoardOutline";
import { boardRelations } from "./boardAgent";
import { arrowName, arrowSegments, canConnect, relationBlock, reverseBlock, sameSceneGroups } from "./boardArrows";
import { createBoardItem, normalizeBoard, validateBoard } from "./boardModel";
import { draftOrder, layoutByScene, STRUCTURED } from "./boardStructured";
import { PLANNING_BOARD_SCHEMA, type BoardArrow, type BoardArrowKind, type PlanningBoardDocument } from "./planningBoardContract";

const frame = (id: string, seq: number, scene_id: string | null = null) =>
  ({ ...createBoardItem("scene_frame", { id, x: seq * 800, y: 0, seq, scene_id }), text: id.toUpperCase() });
const link = (from: string, to: string, kind: BoardArrowKind = "then", label = ""): BoardArrow => ({ id: from + "-" + to, from, to, kind, label });
const doc = (items: ReturnType<typeof frame>[], arrows: BoardArrow[]): PlanningBoardDocument => ({
  schema: PLANNING_BOARD_SCHEMA, project_id: "p", board_revision: 0, next_seq: 100, layout_mode: "freeform", structured_view: "by_scene", items, arrows,
});

describe("arrow relations in the board contract", () => {
  it("reads an arrow saved without a relation as Then", () => {
    const raw = doc([frame("a", 1), frame("b", 2)], [{ id: "x", from: "a", to: "b", label: "" } as unknown as BoardArrow]);
    expect(normalizeBoard(raw).arrows[0].kind).toBe("then");
    expect(() => validateBoard(raw)).not.toThrow();
  });

  it("refuses an unknown relation", () => {
    expect(() => validateBoard(doc([frame("a", 1), frame("b", 2)], [link("a", "b", "sideways" as BoardArrowKind)]))).toThrow(/unknown relation/);
  });

  it("gives a pair one relation, and only Then goes both ways", () => {
    const frames = [frame("a", 1), frame("b", 2)];
    expect(() => validateBoard(doc(frames, [link("a", "b"), link("b", "a")]))).not.toThrow();
    expect(() => validateBoard(doc(frames, [link("a", "b"), link("b", "a", "same_scene")]))).toThrow(/second relation/);
    expect(() => validateBoard(doc(frames, [link("a", "b", "alternative"), link("b", "a", "alternative")]))).toThrow(/second relation/);
  });

  it("never joins two project scenes as parts of one scene, even through a chain", () => {
    const frames = [frame("a", 1, "s1"), frame("b", 2), frame("c", 3, "s2")];
    expect(() => validateBoard(doc(frames, [link("a", "b", "same_scene")]))).not.toThrow();
    expect(() => validateBoard(doc(frames, [link("a", "b", "same_scene"), link("b", "c", "same_scene")]))).toThrow(/Two project scenes/);
    expect(() => validateBoard(doc(frames, [link("a", "b", "same_scene"), link("b", "c", "alternative")]))).not.toThrow();
  });
});

describe("choosing and reversing a relation", () => {
  const frames = [frame("a", 1, "s1"), frame("b", 2), frame("c", 3, "s2")];

  it("draws only where the board allows a new Then", () => {
    expect(canConnect(doc(frames, [link("a", "b")]), "b", "a")).toBe(true);
    expect(canConnect(doc(frames, [link("a", "b", "same_scene")]), "b", "a")).toBe(false);
    expect(canConnect(doc(frames, [link("a", "b", "alternative")]), "a", "b")).toBe(false);
  });

  it("says why a relation is not available", () => {
    const twoWay = doc(frames, [link("a", "b"), link("b", "a")]);
    expect(relationBlock(twoWay, "a-b", "same_scene")).toBe("Remove the arrow going the other way first.");
    expect(relationBlock(twoWay, "a-b", "then")).toBeNull();
    const scenes = doc(frames, [link("a", "b", "same_scene"), link("b", "c")]);
    expect(relationBlock(scenes, "b-c", "same_scene")).toBe("These frames are two different scenes.");
    expect(relationBlock(scenes, "b-c", "alternative")).toBeNull();
    expect(reverseBlock(twoWay, "a-b")).toBe("There is already an arrow each way.");
    expect(reverseBlock(scenes, "b-c")).toBeNull();
  });

  it("offsets only a pair of Then arrows", () => {
    const byId = new Map(frames.map(item => [item.id, item]));
    const [single] = arrowSegments([link("a", "b", "alternative")], byId);
    const [then] = arrowSegments([link("a", "b")], byId);
    expect(single.start).toEqual(then.start);
  });

  it("names each relation for assistive technology and the outline", () => {
    const titles = new Map([["a", "Arrival"], ["b", "The door"]]);
    expect(arrowName(link("a", "b"), "Arrival", "The door")).toBe("Arrow from Arrival to The door");
    expect(arrowName(link("a", "b", "same_scene", "Match cut"), "Arrival", "The door")).toBe("Arrival and The door, same scene: Match cut");
    expect(arrowName(link("a", "b", "alternative"), "Arrival", "The door")).toBe("The door, alternative to Arrival");
    expect(relationLine(link("a", "b"), "a", titles)).toBe("Then The door");
    expect(relationLine(link("a", "b"), "b", titles)).toBeNull();
    expect(relationLine(link("a", "b", "same_scene"), "a", titles)).toBe("Same scene as The door, this part first");
    expect(relationLine(link("a", "b", "same_scene"), "b", titles)).toBe("Same scene as Arrival, this part second");
    expect(relationLine(link("a", "b", "alternative", "Night"), "a", titles)).toBe("Alternative version: The door: Night");
    expect(relationLine(link("a", "b", "alternative"), "b", titles)).toBe("Alternative to Arrival");
  });
});

describe("parts of one scene in Structured", () => {
  it("orders a group along its chain, otherwise by creation", () => {
    const frames = [frame("a", 1), frame("b", 2), frame("c", 3)];
    expect(sameSceneGroups(doc(frames, [link("c", "a", "same_scene"), link("a", "b", "same_scene")]))).toEqual([["c", "a", "b"]]);
    expect(sameSceneGroups(doc(frames, [link("a", "b", "same_scene"), link("a", "c", "same_scene")]))).toEqual([["a", "b", "c"]]);
  });

  it("counts a group of Drafts as one, and only Then sets the order", () => {
    const frames = [frame("a", 1), frame("b", 2), frame("c", 3)];
    const parts = doc(frames, [link("b", "c", "same_scene"), link("b", "a")]);
    expect(draftOrder(parts, frames)).toEqual({ order: ["b", "c", "a"], clear: true });
    expect(draftOrder(doc(frames, [link("a", "b", "alternative"), link("b", "a")]), frames).clear).toBe(true);
  });

  it("puts Draft parts beside their linked scene, 48 apart, with one bar under them", () => {
    const frames = [frame("a", 1, "s1"), frame("b", 2), frame("c", 3)];
    const layout = layoutByScene(doc(frames, [link("a", "b", "same_scene")]), [{ id: "s1", name: "Opening" }]);
    expect(layout.frames.map(item => item.id)).toEqual(["a", "b", "c"]);
    expect(layout.rects.get("b")!.x).toBe(STRUCTURED.frameWidth + STRUCTURED.partGap);
    expect(layout.rects.get("c")!.x).toBe(2 * STRUCTURED.frameWidth + STRUCTURED.partGap + STRUCTURED.sectionGap);
    expect(layout.partGroups).toEqual([{ ids: ["a", "b"], rect: expect.objectContaining({ x: 0, w: 2 * STRUCTURED.frameWidth + STRUCTURED.partGap }) }]);
  });
});

describe("relations as Agent context", () => {
  const frames = [frame("a", 1, "s1"), frame("b", 2), frame("c", 3), frame("d", 4)];
  const note = { ...createBoardItem("note", { id: "n", x: 10, y: 10, seq: 5, parent: "b" }), text: "Door" };
  const board = { items: [...frames, note], arrows: [link("a", "b", "then", "Match cut"), link("c", "d", "alternative"), link("b", "c", "same_scene")] };

  it("takes relations around attached frames and the frames attached cards sit in, both ends attached first", () => {
    const relations = boardRelations(board, ["a", "n"], [{ id: "s1", name: "Arrival" }], []);
    expect(relations.map(relation => relation.kind)).toEqual(["then", "same_scene"]);
    expect(relations[0]).toMatchObject({ note: "Match cut", from: { id: "a", label: "Scene 1: Arrival", scene_id: "s1" }, to: { id: "b", scene_id: null } });
    expect(relations[1].anchors).toEqual(["n"]);
  });

  it("sends relations with their meanings, and drops them with the last item that brought them", () => {
    const relations = boardRelations(board, ["n"], [], []);
    const ref: AssistantBoardReference = { id: "n", kind: "note", label: "Note: Door", text: "Door", detail: "", scene_id: null, asset_id: null };
    const request = JSON.parse(createAssistantPlanningRequest(fixtureProject, 0, "Plan", [], "new-scene", { board: [ref], relations }));
    expect(request.board_relations).toHaveLength(2);
    expect(request.board_relations[0]).not.toHaveProperty("anchors");
    expect(request.board_relation_meanings).toEqual(BOARD_RELATION_MEANINGS);
    expect(relationsFor(relations, [])).toEqual([]);
    const without = JSON.parse(createAssistantPlanningRequest(fixtureProject, 0, "Plan", [], "new-scene", { board: [ref] }));
    expect(without).not.toHaveProperty("board_relations");
    expect(without).not.toHaveProperty("board_relation_meanings");
  });
});
