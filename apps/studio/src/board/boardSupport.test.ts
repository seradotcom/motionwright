import { describe, expect, it } from "vitest";
import fixture from "./fixtures/planning-board-v1.json";
import { applyBoardOps, createBoardItem, emptyBoard } from "./boardModel";
import { deleteOps, duplicateOps, groupAsSceneOps, insertOps, moveOps } from "./boardActions";
import { BOARD_UNDO_LIMIT, BoardUndoStack, diffBoards, opsToRestore } from "./boardUndo";
import {
  clampZoom, cullItems, fitRect, gridFade, gridStyle, gridVisible, resizeRect, screenToWorld, stepZoom, unionRect, wheelZoomFactor,
  worldToScreen, zoomAt, MAX_ZOOM, MIN_ZOOM,
} from "./boardViewport";
import { boardComboMatches, boardShortcuts, matchBoardShortcut } from "./boardShortcuts";
import type { BoardOp, PlanningBoardDocument } from "./planningBoardContract";

const board = () => structuredClone(fixture) as PlanningBoardDocument;
const FRAME_A = "a1000000-0000-4000-8000-000000000001";
const FRAME_B = "a1000000-0000-4000-8000-000000000002";
const IMAGE = "a1000000-0000-4000-8000-000000000003";
const NOTE = "a1000000-0000-4000-8000-000000000004";
const VIDEO = "a1000000-0000-4000-8000-000000000006";
const SHAPE = "a1000000-0000-4000-8000-000000000007";

function apply(doc: PlanningBoardDocument, ops: BoardOp[]) {
  return applyBoardOps(doc, { project_id: doc.project_id, expected_board_revision: doc.board_revision, ops });
}
function strip(doc: PlanningBoardDocument) {
  const items = [...doc.items].map(item => ({ ...item, seq: 0 })).sort((a, b) => a.id.localeCompare(b.id));
  const arrows = [...doc.arrows].sort((a, b) => a.id.localeCompare(b.id));
  return { items, arrows };
}

describe("board undo", () => {
  it("undoes and redoes a deletion of a frame, its arrows and its children's membership", () => {
    const start = board();
    const deleted = apply(start, deleteOps(start, new Set([FRAME_A, NOTE])));
    const entry = diffBoards(start, deleted, "Delete")!;
    expect(entry.items.size).toBe(3);
    expect(entry.arrows.size).toBe(1);
    const restored = apply(deleted, opsToRestore(deleted, entry, "before"));
    expect(strip(restored)).toEqual(strip(start));
    // Restored items get a fresh creation order past the counter.
    expect(restored.items.find(item => item.id === FRAME_A)!.seq).toBeGreaterThanOrEqual(deleted.next_seq);
    const redone = apply(restored, opsToRestore(restored, entry, "after"));
    expect(strip(redone)).toEqual(strip(deleted));
  });

  it("undoes a group as scene", () => {
    const start = board();
    const { ops } = groupAsSceneOps(start, new Set([VIDEO, SHAPE]));
    const grouped = apply(start, ops);
    const entry = diffBoards(start, grouped, "Group")!;
    const undone = apply(grouped, opsToRestore(grouped, entry, "before"));
    expect(strip(undone)).toEqual(strip(start));
  });

  it("reports no entry when nothing changed", () => {
    expect(diffBoards(board(), board(), "Nothing")).toBeNull();
  });

  it("keeps about 200 entries and clears redo on a new action", () => {
    const stack = new BoardUndoStack();
    const entry = { label: "x", items: new Map(), arrows: new Map() };
    for (let index = 0; index < BOARD_UNDO_LIMIT + 20; index += 1) stack.push(entry);
    expect(stack.size).toBe(BOARD_UNDO_LIMIT);
    stack.takeUndo();
    expect(stack.canRedo).toBe(true);
    stack.push(entry);
    expect(stack.canRedo).toBe(false);
  });
});

describe("board gestures", () => {
  it("groups selected cards in a frame around them and parents them", () => {
    const start = board();
    const { ops, frameId } = groupAsSceneOps(start, new Set([VIDEO, SHAPE, FRAME_A]));
    const next = apply(start, ops);
    const frame = next.items.find(item => item.id === frameId)!;
    expect(frame.kind).toBe("scene_frame");
    expect(next.items.find(item => item.id === VIDEO)!.parent).toBe(frameId);
    expect(next.items.find(item => item.id === SHAPE)!.parent).toBe(frameId);
    // Frames in the selection are not nested.
    expect(next.items.find(item => item.id === FRAME_A)!.parent).toBeNull();
    const inside = unionRect([next.items.find(item => item.id === VIDEO)!.rect, next.items.find(item => item.id === SHAPE)!.rect])!;
    expect(frame.rect.x).toBeLessThan(inside.x);
    expect(frame.rect.y + 28).toBeLessThan(inside.y);
    expect(frame.rect.x + frame.rect.w).toBeGreaterThan(inside.x + inside.w);
  });

  it("moving a frame carries its children without re-parenting them", () => {
    const start = board();
    const next = apply(start, moveOps(start, new Set([FRAME_A]), 100, 50));
    expect(next.items.find(item => item.id === IMAGE)!.rect).toMatchObject({ x: 124, y: 114 });
    expect(next.items.find(item => item.id === IMAGE)!.parent).toBe(FRAME_A);
  });

  it("dropping a card onto a frame adopts it, and dragging it out frees it", () => {
    const start = board();
    const into = apply(start, moveOps(start, new Set([VIDEO]), 800, -400));
    expect(into.items.find(item => item.id === VIDEO)!.parent).toBe(FRAME_B);
    const out = apply(into, moveOps(into, new Set([VIDEO]), 0, 1000));
    expect(out.items.find(item => item.id === VIDEO)!.parent).toBeNull();
  });

  it("duplicates with new ids, a fresh creation order and no scene link", () => {
    const start = board();
    const { ops, ids } = duplicateOps(start, new Set([FRAME_A]));
    const next = apply(start, ops);
    expect(ids).toHaveLength(1);
    const copy = next.items.find(item => item.id === ids[0])!;
    expect(copy.scene_id).toBeNull();
    expect(copy.rect.x).toBe(24);
    // Children come along, parented to the copy.
    expect(next.items.filter(item => item.parent === copy.id)).toHaveLength(2);
    expect(next.items).toHaveLength(start.items.length + 3);
  });

  it("a card inserted inside a frame belongs to it", () => {
    const start = board();
    const note = createBoardItem("note", { x: 400, y: 200, seq: 0 });
    const next = apply(start, insertOps(start, note));
    expect(next.items.find(item => item.id === note.id)!.parent).toBe(FRAME_A);
    expect(next.next_seq).toBe(start.next_seq + 1);
  });
});

describe("board viewport", () => {
  it("round-trips between screen and world", () => {
    const view = { x: 120, y: -40, zoom: 1.5 };
    const world = screenToWorld(view, { x: 300, y: 200 });
    expect(worldToScreen(view, world)).toEqual({ x: 300, y: 200 });
  });

  it("zooms around the cursor and clamps to 10% to 400%", () => {
    const view = { x: 10, y: 20, zoom: 1 };
    const anchor = { x: 400, y: 300 };
    const before = screenToWorld(view, anchor);
    const zoomed = zoomAt(view, 2.5, anchor);
    const after = screenToWorld(zoomed, anchor);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
    expect(zoomAt(view, 99, anchor).zoom).toBe(MAX_ZOOM);
    expect(zoomAt(view, 0.001, anchor).zoom).toBe(MIN_ZOOM);
    expect(clampZoom(Number.NaN)).toBe(1);
  });

  it("steps keyboard zoom through readable levels", () => {
    expect(stepZoom(1, 1)).toBe(1.25);
    expect(stepZoom(1, -1)).toBe(0.8);
    expect(stepZoom(4, 1)).toBe(4);
    expect(stepZoom(0.1, -1)).toBe(0.1);
  });

  it("turns wheel deltas into a smooth zoom factor", () => {
    expect(wheelZoomFactor(-100)).toBeGreaterThan(1);
    expect(wheelZoomFactor(100)).toBeLessThan(1);
    expect(wheelZoomFactor(-1, 1)).toBeCloseTo(wheelZoomFactor(-16));
  });

  it("fits a rectangle in the window", () => {
    const view = fitRect({ x: 0, y: 0, w: 1000, h: 500 }, { width: 1128, height: 800 }, 64);
    expect(view.zoom).toBe(1);
    const small = fitRect({ x: 0, y: 0, w: 4000, h: 1000 }, { width: 1128, height: 800 }, 64);
    expect(small.zoom).toBeCloseTo(0.25);
    expect(small.x + 2000 * small.zoom).toBeCloseTo(564);
  });

  it("culls items outside the window", () => {
    const items = [
      { rect: { x: 0, y: 0, w: 100, h: 100 } },
      { rect: { x: 5000, y: 0, w: 100, h: 100 } },
      { rect: { x: -400, y: 0, w: 100, h: 100 } },
    ];
    const visible = cullItems(items, { x: 0, y: 0, zoom: 1 }, { width: 800, height: 600 }, 0);
    expect(visible).toEqual([items[0]]);
    expect(cullItems(items, { x: 0, y: 0, zoom: 0.1 }, { width: 800, height: 600 }, 0)).toHaveLength(2);
  });

  it("shows the dot grid only from 50% to 200% and keeps it aligned with the pan", () => {
    expect(gridVisible(0.39)).toBe(false);
    expect(gridVisible(0.4)).toBe(true);
    expect(gridFade(0.4)).toBe(0);
    expect(gridFade(0.475)).toBeCloseTo(0.5, 5);
    expect(gridFade(0.6)).toBe(1);
    expect(gridVisible(2)).toBe(true);
    expect(gridVisible(2.1)).toBe(false);
    expect(gridStyle({ x: -30, y: 50, zoom: 1 })).toEqual({ size: 24, offsetX: 18, offsetY: 2 });
  });

  it("resizes from a corner with the opposite corner held", () => {
    const rect = { x: 0, y: 0, w: 100, h: 80 };
    expect(resizeRect(rect, "se", 20, 10)).toEqual({ x: 0, y: 0, w: 120, h: 90 });
    expect(resizeRect(rect, "nw", 20, 10)).toEqual({ x: 20, y: 10, w: 80, h: 70 });
    expect(resizeRect(rect, "nw", 500, 500)).toEqual({ x: 92, y: 72, w: 8, h: 8 });
  });
});

describe("board shortcuts", () => {
  const key = (init: Partial<KeyboardEvent>) => ({ key: "", code: "", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...init });

  it("matches Shift+1 and Shift+2 by physical key, whatever the layout types", () => {
    expect(matchBoardShortcut(key({ key: "!", code: "Digit1", shiftKey: true }))?.id).toBe("board-fit-all");
    expect(matchBoardShortcut(key({ key: "@", code: "Digit2", shiftKey: true }))?.id).toBe("board-fit-selection");
    expect(matchBoardShortcut(key({ key: "\"", code: "Digit2", shiftKey: true }))?.id).toBe("board-fit-selection");
    // Plain 1, 2, 3 stay with the workspace switcher.
    expect(matchBoardShortcut(key({ key: "1", code: "Digit1" }))).toBeNull();
  });

  it("separates undo from redo and needs the modifier", () => {
    expect(matchBoardShortcut(key({ key: "z", ctrlKey: true }))?.id).toBe("board-undo");
    expect(matchBoardShortcut(key({ key: "Z", ctrlKey: true, shiftKey: true }))?.id).toBe("board-redo");
    expect(matchBoardShortcut(key({ key: "z", metaKey: true }))?.id).toBe("board-undo");
    expect(matchBoardShortcut(key({ key: "z" }))).toBeNull();
    expect(matchBoardShortcut(key({ key: "g", ctrlKey: true }))?.id).toBe("board-group");
    expect(matchBoardShortcut(key({ key: "d", ctrlKey: true }))?.id).toBe("board-duplicate");
  });

  it("maps tool letters, nudges and zoom keys", () => {
    expect(matchBoardShortcut(key({ key: "n" }))?.id).toBe("board-note");
    expect(matchBoardShortcut(key({ key: "N", shiftKey: true }))).toBeNull();
    expect(matchBoardShortcut(key({ key: "ArrowLeft" }))?.id).toBe("board-nudge");
    expect(matchBoardShortcut(key({ key: "ArrowLeft", shiftKey: true }))?.id).toBe("board-nudge-fine");
    expect(matchBoardShortcut(key({ key: "=" }))?.id).toBe("board-zoom-in");
    expect(matchBoardShortcut(key({ key: "-" }))?.id).toBe("board-zoom-out");
    expect(matchBoardShortcut(key({ key: "/" }))?.id).toBe("board-quick-insert");
    expect(matchBoardShortcut(key({ key: " " }))?.id).toBe("board-pan");
  });

  it("ignores Alt, single keys when switched off, and repeats on one-shot actions", () => {
    expect(matchBoardShortcut(key({ key: "n", altKey: true }))).toBeNull();
    expect(matchBoardShortcut(key({ key: "n" }), false)).toBeNull();
    expect(matchBoardShortcut({ ...key({ key: "g", ctrlKey: true }), repeat: true })).toBeNull();
    expect(matchBoardShortcut({ ...key({ key: "ArrowUp" }), repeat: true })?.id).toBe("board-nudge");
  });

  it("gives every shortcut a sentence-case label and the Board group", () => {
    for (const shortcut of boardShortcuts) {
      expect(shortcut.group).toBe("Board");
      expect(shortcut.label[0]).toBe(shortcut.label[0].toUpperCase());
      expect(shortcut.combos.length).toBeGreaterThan(0);
    }
    expect(new Set(boardShortcuts.map(shortcut => shortcut.id)).size).toBe(boardShortcuts.length);
    expect(boardComboMatches({ key: "1", code: "Digit1", shift: true }, key({ key: "1", code: "Digit1" }))).toBe(false);
  });
});

describe("empty board", () => {
  it("starts at revision 0 with the counter at 1", () => {
    expect(emptyBoard("p")).toMatchObject({ board_revision: 0, next_seq: 1, items: [], arrows: [] });
  });
});
