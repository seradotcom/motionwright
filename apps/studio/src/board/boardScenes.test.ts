import { describe, expect, it } from "vitest";
import fixture from "./fixtures/planning-board-v1.json";
import { applyBoardOps, createBoardItem, emptyBoard } from "./boardModel";
import {
  frameState, isLiveLinkedFrame, protectLinkedFrames, sceneIndex, sceneNameForDraft, syncSceneFrames,
} from "./boardScenes";
import type { BoardOp, PlanningBoardDocument } from "./planningBoardContract";

const board = () => structuredClone(fixture) as PlanningBoardDocument;
const OPENING = "b2000000-0000-4000-8000-000000000001";

function apply(doc: PlanningBoardDocument, ops: BoardOp[]) {
  return applyBoardOps(doc, { project_id: doc.project_id, expected_board_revision: doc.board_revision, ops });
}

describe("syncSceneFrames", () => {
  it("gives each scene of an empty board a frame in a row, in project order", () => {
    const doc = emptyBoard("p");
    const scenes = [{ id: "s1", name: "One" }, { id: "s2", name: "Two" }, { id: "s3", name: "Three" }];
    const next = apply(doc, syncSceneFrames(doc, scenes));
    const frames = next.items.filter(item => item.kind === "scene_frame");
    expect(frames.map(frame => [frame.scene_id, frame.text, frame.rect.x, frame.rect.y])).toEqual([
      ["s1", "One", 0, 0], ["s2", "Two", 736, 0], ["s3", "Three", 1472, 0],
    ]);
    expect(frames.every(frame => frame.rect.w === 640 && frame.rect.h === 420)).toBe(true);
  });

  it("is idempotent", () => {
    const doc = emptyBoard("p");
    const scenes = [{ id: "s1", name: "One" }, { id: "s2", name: "Two" }];
    const next = apply(doc, syncSceneFrames(doc, scenes));
    expect(syncSceneFrames(next, scenes)).toEqual([]);
  });

  it("places a new scene beside the frame of the scene before it, past any frame in the way", () => {
    const doc = board();
    const opening = doc.items.find(item => item.scene_id === OPENING)!;
    const ops = syncSceneFrames(doc, [{ id: OPENING, name: "Opening" }, { id: "s-new", name: "Later" }]);
    expect(ops).toHaveLength(1);
    const added = (ops[0] as Extract<BoardOp, { op: "put_item" }>).item;
    expect(added.scene_id).toBe("s-new");
    expect(added.rect.y).toBe(opening.rect.y);
    expect(added.rect.x).toBeGreaterThanOrEqual(opening.rect.x + opening.rect.w + 96);
    const others = doc.items.filter(item => item.kind === "scene_frame");
    for (const frame of others) {
      const overlaps = added.rect.x < frame.rect.x + frame.rect.w && frame.rect.x < added.rect.x + added.rect.w
        && added.rect.y < frame.rect.y + frame.rect.h && frame.rect.y < added.rect.y + added.rect.h;
      expect(overlaps).toBe(false);
    }
    expect(() => apply(doc, ops)).not.toThrow();
  });

  it("places a scene with no earlier frame to the left of the next one", () => {
    const doc = board();
    const opening = doc.items.find(item => item.scene_id === OPENING)!;
    const ops = syncSceneFrames(doc, [{ id: "s-first", name: "Cold open" }, { id: OPENING, name: "Opening" }]);
    const added = (ops[0] as Extract<BoardOp, { op: "put_item" }>).item;
    expect(added.rect.x + added.rect.w).toBeLessThanOrEqual(opening.rect.x - 96);
  });

  it("leaves frames of scenes that are not in this branch alone", () => {
    const doc = board();
    expect(syncSceneFrames(doc, [])).toEqual([]);
  });
});

describe("frame states", () => {
  it("numbers linked frames by project order and names the others", () => {
    const index = sceneIndex([{ id: "x", name: "First" }, { id: OPENING, name: "Renamed opening" }]);
    expect(frameState({ scene_id: OPENING }, index)).toEqual({ state: "linked", number: 2, sceneName: "Renamed opening" });
    expect(frameState({ scene_id: null }, index)).toEqual({ state: "draft" });
    expect(frameState({ scene_id: "gone" }, index)).toEqual({ state: "missing" });
  });

  it("names a new scene after its draft, or numbers it", () => {
    expect(sceneNameForDraft("  The reveal ", 3)).toBe("The reveal");
    expect(sceneNameForDraft("Untitled scene", 3)).toBe("Scene 4");
    expect(sceneNameForDraft("", 0)).toBe("Scene 1");
  });
});

describe("protectLinkedFrames", () => {
  it("never removes or unlinks a frame whose scene is in the project", () => {
    const doc = board();
    const linked = doc.items.find(item => item.scene_id === OPENING)!;
    const note = doc.items.find(item => item.kind === "note")!;
    const scenes = new Set([OPENING]);
    expect(isLiveLinkedFrame(linked, scenes)).toBe(true);
    const ops: BoardOp[] = [
      { op: "remove_item", id: linked.id },
      { op: "put_item", item: { ...linked, scene_id: null, text: "Old name" } },
      { op: "remove_item", id: note.id },
    ];
    expect(protectLinkedFrames(ops, doc, scenes)).toEqual([
      { op: "put_item", item: { ...linked, scene_id: OPENING, text: linked.text } },
      { op: "remove_item", id: note.id },
    ]);
  });

  it("lets a frame go once its scene is not in this branch", () => {
    const doc = board();
    const linked = doc.items.find(item => item.scene_id === OPENING)!;
    const ops: BoardOp[] = [{ op: "remove_item", id: linked.id }];
    expect(protectLinkedFrames(ops, doc, new Set())).toEqual(ops);
  });

  it("keeps a draft's own edits", () => {
    const doc = board();
    const draft = doc.items.find(item => item.kind === "scene_frame" && item.scene_id === null)!;
    const ops: BoardOp[] = [{ op: "put_item", item: { ...draft, text: "Renamed" } }, { op: "remove_item", id: draft.id }];
    expect(protectLinkedFrames(ops, doc, new Set([OPENING]))).toEqual(ops);
  });
});

it("creates frames that validate with the rest of the board", () => {
  const doc = board();
  const extra = createBoardItem("note", { x: 5000, y: 5000, seq: doc.next_seq });
  const withNote = apply(doc, [{ op: "put_item", item: extra }]);
  const next = apply(withNote, syncSceneFrames(withNote, [{ id: OPENING, name: "Opening" }, { id: "a", name: "A" }, { id: "b", name: "B" }]));
  expect(next.items.filter(item => item.kind === "scene_frame")).toHaveLength(4);
});
