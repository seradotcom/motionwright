import { describe, expect, it } from "vitest";
import fixture from "./fixtures/planning-board-v1.json";
import {
  applyBoardOps, boardTextLength, BoardConflictError, BoardValidationError, createBoardItem, emptyBoard, validateBoard,
} from "./boardModel";
import { PLANNING_BOARD_LIMITS, type BoardItem, type BoardOp, type PlanningBoardDocument } from "./planningBoardContract";

const board = () => structuredClone(fixture) as PlanningBoardDocument;
const FRAME_A = "a1000000-0000-4000-8000-000000000001";
const FRAME_B = "a1000000-0000-4000-8000-000000000002";
const IMAGE = "a1000000-0000-4000-8000-000000000003";
const NOTE = "a1000000-0000-4000-8000-000000000004";
const ARROW = "d4000000-0000-4000-8000-000000000001";

function item(doc: PlanningBoardDocument, id: string): BoardItem {
  return doc.items.find(candidate => candidate.id === id)!;
}

function invalid(mutate: (doc: PlanningBoardDocument) => void) {
  const doc = board();
  mutate(doc);
  return () => validateBoard(doc);
}

function apply(doc: PlanningBoardDocument, ops: BoardOp[]) {
  return applyBoardOps(doc, { project_id: doc.project_id, expected_board_revision: doc.board_revision, ops });
}

describe("validateBoard", () => {
  it("accepts the shared fixture", () => {
    expect(() => validateBoard(board())).not.toThrow();
  });

  it("accepts an empty board", () => {
    expect(() => validateBoard(emptyBoard("p"))).not.toThrow();
  });

  it("rejects an unknown schema, layout and structured view", () => {
    expect(invalid(doc => { (doc as { schema: string }).schema = "motionwright.planning-board/2"; })).toThrow(BoardValidationError);
    expect(invalid(doc => { (doc as { layout_mode: string }).layout_mode = "grid"; })).toThrow(BoardValidationError);
    expect(invalid(doc => { (doc as { structured_view: string }).structured_view = "by_color"; })).toThrow(BoardValidationError);
  });

  it("needs ids unique across items and arrows", () => {
    expect(invalid(doc => { doc.items[1].id = doc.items[0].id; })).toThrow(/used twice/);
    expect(invalid(doc => { doc.arrows[0].id = doc.items[0].id; })).toThrow(/used twice/);
    expect(invalid(doc => { doc.items[0].id = ""; })).toThrow(/needs an id/);
  });

  it("limits items and arrows", () => {
    const doc = emptyBoard("p");
    doc.items = Array.from({ length: PLANNING_BOARD_LIMITS.maxItems + 1 }, (_, index) =>
      createBoardItem("note", { id: "n" + index, x: 0, y: 0, seq: index }));
    doc.next_seq = doc.items.length;
    expect(() => validateBoard(doc)).toThrow(/more than 2000 items/);
    doc.items.pop();
    expect(() => validateBoard(doc)).not.toThrow();
  });

  it("limits arrows", () => {
    const doc = emptyBoard("p");
    const frames = Array.from({ length: 33 }, (_, index) => createBoardItem("scene_frame", { id: "f" + index, x: 0, y: 0, seq: index }));
    doc.items = frames;
    doc.next_seq = frames.length;
    doc.arrows = [];
    for (const from of frames) for (const to of frames) {
      if (from !== to && doc.arrows.length <= PLANNING_BOARD_LIMITS.maxArrows) doc.arrows.push({ id: from.id + to.id, from: from.id, to: to.id, kind: "then", label: "" });
    }
    expect(() => validateBoard(doc)).toThrow(/more than 1000 arrows/);
  });

  it("needs finite coordinates within the board and sizes within limits", () => {
    expect(invalid(doc => { doc.items[0].rect.x = Number.NaN; })).toThrow(/finite/);
    expect(invalid(doc => { doc.items[0].rect.y = Number.POSITIVE_INFINITY; })).toThrow(/finite/);
    expect(invalid(doc => { doc.items[0].rect.x = PLANNING_BOARD_LIMITS.maxCoordinate + 1; })).toThrow(/outside the board/);
    expect(invalid(doc => { doc.items[0].rect.x = -PLANNING_BOARD_LIMITS.maxCoordinate; })).not.toThrow();
    expect(invalid(doc => { doc.items[0].rect.w = PLANNING_BOARD_LIMITS.minSize - 1; })).toThrow(/size/);
    expect(invalid(doc => { doc.items[0].rect.h = PLANNING_BOARD_LIMITS.maxSize + 1; })).toThrow(/size/);
    expect(invalid(doc => { doc.items[0].rect.w = PLANNING_BOARD_LIMITS.minSize; })).not.toThrow();
    expect(invalid(doc => { doc.items[0].z = Number.NaN; })).toThrow(/layer/);
  });

  it("counts text length in characters, not UTF-16 units", () => {
    const emoji = "\u{1F3AC}";
    expect(boardTextLength(emoji.repeat(3))).toBe(3);
    expect(invalid(doc => { item(doc, NOTE).text = emoji.repeat(PLANNING_BOARD_LIMITS.maxTextChars); })).not.toThrow();
    expect(invalid(doc => { item(doc, NOTE).text = "a".repeat(PLANNING_BOARD_LIMITS.maxTextChars + 1); })).toThrow(/longer than/);
    expect(invalid(doc => { doc.arrows[0].label = "a".repeat(PLANNING_BOARD_LIMITS.maxTextChars + 1); })).toThrow(/longer than/);
  });

  it("needs an asset on media kinds and none elsewhere", () => {
    expect(invalid(doc => { item(doc, IMAGE).asset_id = null; })).toThrow(/needs an asset/);
    expect(invalid(doc => { item(doc, NOTE).asset_id = "c3000000-0000-4000-8000-000000000001"; })).toThrow(/cannot link an asset/);
  });

  it("allows a scene link only on frames, a shape only on shapes, an objective only on beats", () => {
    expect(invalid(doc => { item(doc, NOTE).scene_id = "b2"; })).toThrow(/cannot link a scene/);
    expect(invalid(doc => { item(doc, NOTE).shape = "rect"; })).toThrow(/cannot have one/);
    expect(invalid(doc => { item(doc, "a1000000-0000-4000-8000-000000000007").shape = null; })).toThrow(/needs rect or ellipse/);
    expect(invalid(doc => { item(doc, NOTE).detail = "why"; })).toThrow(/objective/);
  });

  it("allows a nonzero tone only on notes", () => {
    expect(invalid(doc => { item(doc, IMAGE).tone = 1; })).toThrow(/tone/);
    expect(invalid(doc => { (item(doc, NOTE) as { tone: number }).tone = 4; })).toThrow(/0 to 3/);
    expect(invalid(doc => { item(doc, NOTE).tone = 3; })).not.toThrow();
  });

  it("needs a parent to be an existing scene frame, and frames have none", () => {
    expect(invalid(doc => { item(doc, NOTE).parent = "missing"; })).toThrow(/not a scene frame/);
    expect(invalid(doc => { item(doc, NOTE).parent = IMAGE; })).toThrow(/not a scene frame/);
    expect(invalid(doc => { item(doc, FRAME_B).parent = FRAME_A; })).toThrow(/cannot sit inside/);
  });

  it("needs arrows between two distinct existing frames without repeating a pair", () => {
    expect(invalid(doc => { doc.arrows[0].to = FRAME_A; })).toThrow(/two different/);
    expect(invalid(doc => { doc.arrows[0].to = NOTE; })).toThrow(/existing scene frames/);
    expect(invalid(doc => { doc.arrows[0].to = "missing"; })).toThrow(/existing scene frames/);
    expect(invalid(doc => { doc.arrows.push({ ...doc.arrows[0], id: "other" }); })).toThrow(/repeats a pair/);
    expect(invalid(doc => { doc.arrows.push({ id: "back", from: FRAME_B, to: FRAME_A, kind: "then", label: "" }); })).not.toThrow();
  });

  it("needs creation order unique and below the counter", () => {
    expect(invalid(doc => { doc.items[1].seq = doc.items[0].seq; })).toThrow(/used twice/);
    expect(invalid(doc => { doc.items[0].seq = doc.next_seq; })).toThrow(/past the board counter/);
    expect(invalid(doc => { doc.items[0].seq = -1; })).toThrow(/creation order/);
  });
});

describe("applyBoardOps", () => {
  it("bumps the revision by one and leaves the input untouched", () => {
    const doc = board();
    const before = JSON.stringify(doc);
    const next = apply(doc, [{ op: "put_item", item: { ...item(doc, NOTE), text: "Changed" } }]);
    expect(next.board_revision).toBe(doc.board_revision + 1);
    expect(item(next, NOTE).text).toBe("Changed");
    expect(JSON.stringify(doc)).toBe(before);
  });

  it("rejects a stale revision as a conflict", () => {
    const doc = board();
    expect(() => applyBoardOps(doc, { project_id: doc.project_id, expected_board_revision: 2, ops: [] }))
      .toThrow(BoardConflictError);
  });

  it("matches the store on empty changes, nil ids and fractional layers", () => {
    const doc = board();
    expect(() => apply(doc, [])).toThrow(/no operations/);
    expect(invalid(d => { item(d, NOTE).id = "00000000-0000-0000-0000-000000000000"; })).toThrow(BoardValidationError);
    expect(invalid(d => { item(d, NOTE).z = 1.5; })).toThrow(BoardValidationError);
  });

  it("rejects a change for another project", () => {
    const doc = board();
    expect(() => applyBoardOps(doc, { project_id: "other", expected_board_revision: doc.board_revision, ops: [] }))
      .toThrow(/another project/);
  });

  it("limits operations per change", () => {
    const doc = board();
    const ops: BoardOp[] = Array.from({ length: PLANNING_BOARD_LIMITS.maxOpsPerApply + 1 },
      () => ({ op: "set_layout", layout_mode: "freeform", structured_view: "by_scene" }));
    expect(() => apply(doc, ops)).toThrow(/at most 500/);
    expect(() => apply(doc, ops.slice(1))).not.toThrow();
  });

  it("admits a new item only at or past the counter and moves the counter past it", () => {
    const doc = board();
    const early = createBoardItem("note", { id: "new", x: 0, y: 0, seq: doc.next_seq - 1 });
    expect(() => apply(doc, [{ op: "put_item", item: early }])).toThrow(/at least 8/);
    const late = createBoardItem("note", { id: "new", x: 0, y: 0, seq: 20 });
    const next = apply(doc, [{ op: "put_item", item: late }]);
    expect(next.next_seq).toBe(21);
  });

  it("replaces an existing item in place without moving the counter", () => {
    const doc = board();
    const next = apply(doc, [{ op: "put_item", item: { ...item(doc, NOTE), rect: { x: 1, y: 2, w: 200, h: 200 } } }]);
    expect(next.next_seq).toBe(doc.next_seq);
    expect(item(next, NOTE).rect).toEqual({ x: 1, y: 2, w: 200, h: 200 });
  });

  it("removing a frame removes its arrows and frees its children", () => {
    const doc = board();
    const next = apply(doc, [{ op: "remove_item", id: FRAME_A }]);
    expect(next.arrows).toHaveLength(0);
    expect(item(next, IMAGE).parent).toBeNull();
    expect(item(next, NOTE).parent).toBeNull();
    expect(next.items.find(candidate => candidate.id === FRAME_A)).toBeUndefined();
  });

  it("rejects removing what is not there", () => {
    const doc = board();
    expect(() => apply(doc, [{ op: "remove_item", id: "missing" }])).toThrow(/not on the board/);
    expect(() => apply(doc, [{ op: "remove_arrow", id: "missing" }])).toThrow(/not on the board/);
  });

  it("puts and removes arrows", () => {
    const doc = board();
    const back = apply(doc, [{ op: "put_arrow", arrow: { id: "back", from: FRAME_B, to: FRAME_A, kind: "then", label: "Back" } }]);
    expect(back.arrows).toHaveLength(2);
    const relabeled = apply(back, [{ op: "put_arrow", arrow: { id: "back", from: FRAME_B, to: FRAME_A, kind: "then", label: "Return" } }]);
    expect(relabeled.arrows.find(arrow => arrow.id === "back")?.label).toBe("Return");
    expect(apply(doc, [{ op: "remove_arrow", id: ARROW }]).arrows).toHaveLength(0);
  });

  it("sets the layout", () => {
    const next = apply(board(), [{ op: "set_layout", layout_mode: "structured", structured_view: "all_media" }]);
    expect(next.layout_mode).toBe("structured");
    expect(next.structured_view).toBe("all_media");
  });

  it("is atomic: one bad op changes nothing", () => {
    const doc = board();
    const before = JSON.stringify(doc);
    expect(() => apply(doc, [
      { op: "put_item", item: { ...item(doc, NOTE), text: "Changed" } },
      { op: "put_item", item: { ...item(doc, IMAGE), parent: NOTE } },
    ])).toThrow(BoardValidationError);
    expect(JSON.stringify(doc)).toBe(before);
  });

  it("validates the whole result, so later ops may fix earlier ones", () => {
    const doc = board();
    const frame = createBoardItem("scene_frame", { id: "f", x: 0, y: 0, seq: 30 });
    const next = apply(doc, [
      { op: "put_item", item: { ...item(doc, NOTE), parent: "f" } },
      { op: "put_item", item: frame },
    ]);
    expect(item(next, NOTE).parent).toBe("f");
  });

  it("rejects an arrow id that an item already uses", () => {
    const doc = board();
    expect(() => apply(doc, [{ op: "put_arrow", arrow: { id: NOTE, from: FRAME_B, to: FRAME_A, kind: "then", label: "" } }])).toThrow(/used twice/);
  });
});
