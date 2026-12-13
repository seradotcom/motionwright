import { describe, expect, it, vi } from "vitest";
import fixture from "./fixtures/planning-board-v1.json";
import { createBoardItem, validateBoard } from "./boardModel";
import {
  BoardConflictError, desktopPlanningBoardStore, LOCAL_BOARD_KEY_PREFIX, localPlanningBoardStore, memoryPlanningBoardStore,
} from "./planningBoardStore";
import type { PlanningBoardDocument } from "./planningBoardContract";
import { sampleBoard } from "./sampleBoard";

const seed = () => structuredClone(fixture) as PlanningBoardDocument;
const SCENES = [{ id: "s1", name: "Reasoning is solved" }, { id: "s2", name: "Pixels are brittle" }];
const demoSeed = (projectId: string) => sampleBoard(projectId, SCENES);
const PROJECT = fixture.project_id;

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

describe("memoryPlanningBoardStore", () => {
  it("starts empty without a seed and applies changes", async () => {
    const store = memoryPlanningBoardStore();
    const doc = await store.load("p");
    expect(doc.items).toEqual([]);
    const note = createBoardItem("note", { x: 0, y: 0, seq: 1 });
    const next = await store.apply({ project_id: "p", expected_board_revision: 0, ops: [{ op: "put_item", item: note }] });
    expect(next.board_revision).toBe(1);
    expect((await store.load("p")).items).toHaveLength(1);
  });

  it("rejects a stale change with a conflict", async () => {
    const store = memoryPlanningBoardStore(seed);
    await store.load(PROJECT);
    await expect(store.apply({ project_id: PROJECT, expected_board_revision: 0, ops: [] })).rejects.toBeInstanceOf(BoardConflictError);
  });

  it("hands out copies, so callers cannot change the stored board", async () => {
    const store = memoryPlanningBoardStore(seed);
    const doc = await store.load(PROJECT);
    doc.items = [];
    expect((await store.load(PROJECT)).items).toHaveLength(fixture.items.length);
  });
});

describe("localPlanningBoardStore", () => {
  it("seeds a valid sample board under a versioned key", async () => {
    const storage = new MemoryStorage();
    const store = localPlanningBoardStore(storage, demoSeed);
    const doc = await store.load("demo");
    expect(() => validateBoard(doc)).not.toThrow();
    // One frame per project scene, named and linked, and nothing invented.
    const frames = doc.items.filter(item => item.kind === "scene_frame");
    expect(frames.map(frame => [frame.text, frame.scene_id])).toEqual([["Reasoning is solved", "s1"], ["Pixels are brittle", "s2"]]);
    expect(doc.arrows).toEqual([]);
    expect(storage.getItem(LOCAL_BOARD_KEY_PREFIX + "demo")).not.toBeNull();
    expect(LOCAL_BOARD_KEY_PREFIX).toBe("motionwright.planning-board.v1:");
  });

  it("keeps changes across store instances", async () => {
    const storage = new MemoryStorage();
    const first = localPlanningBoardStore(storage, demoSeed);
    const doc = await first.load("demo");
    await first.apply({ project_id: "demo", expected_board_revision: doc.board_revision, ops: [{ op: "remove_item", id: doc.items[0].id }] });
    const again = await localPlanningBoardStore(storage, demoSeed).load("demo");
    expect(again.board_revision).toBe(doc.board_revision + 1);
    expect(again.items).toHaveLength(doc.items.length - 1);
  });

  it("replaces an unreadable saved board with the sample", async () => {
    const storage = new MemoryStorage();
    storage.setItem(LOCAL_BOARD_KEY_PREFIX + "demo", "{not json");
    const doc = await localPlanningBoardStore(storage).load("demo");
    expect(() => validateBoard(doc)).not.toThrow();
  });

  it("starts empty for a project without scenes", async () => {
    const doc = await localPlanningBoardStore(new MemoryStorage()).load("demo");
    expect(doc.items).toEqual([]);
  });

  it("works without storage", async () => {
    const store = localPlanningBoardStore(null);
    const doc = await store.load("demo");
    const next = await store.apply({ project_id: "demo", expected_board_revision: doc.board_revision,
      ops: [{ op: "set_layout", layout_mode: "structured", structured_view: "by_kind" }] });
    expect(next.board_revision).toBe(doc.board_revision + 1);
  });
});

describe("desktopPlanningBoardStore", () => {
  it("reads and applies through the desktop commands", async () => {
    const invoke = vi.fn(async (command: string) => command === "planning_board_read" ? seed() : { ...seed(), board_revision: 4 });
    const store = desktopPlanningBoardStore(invoke);
    expect((await store.load(PROJECT)).board_revision).toBe(3);
    expect(invoke).toHaveBeenCalledWith("planning_board_read", { request: { project_id: PROJECT } });
    const request = { project_id: PROJECT, expected_board_revision: 3, ops: [] };
    expect((await store.apply(request)).board_revision).toBe(4);
    expect(invoke).toHaveBeenLastCalledWith("planning_board_apply", { request });
  });

  it("turns a stale-revision error into a conflict", async () => {
    const store = desktopPlanningBoardStore(async () => { throw "Board changed elsewhere: expected revision 3, found 5"; });
    await expect(store.apply({ project_id: PROJECT, expected_board_revision: 3, ops: [] })).rejects.toBeInstanceOf(BoardConflictError);
    const errorStore = desktopPlanningBoardStore(async () => { throw new Error("Board changed elsewhere."); });
    await expect(errorStore.apply({ project_id: PROJECT, expected_board_revision: 3, ops: [] })).rejects.toBeInstanceOf(BoardConflictError);
  });

  it("passes other errors through", async () => {
    const store = desktopPlanningBoardStore(async () => { throw new Error("Disk full"); });
    const result = store.apply({ project_id: PROJECT, expected_board_revision: 3, ops: [] });
    await expect(result).rejects.toThrow("Disk full");
    await expect(result).rejects.not.toBeInstanceOf(BoardConflictError);
  });

  it("rejects a malformed board from the desktop app", async () => {
    const store = desktopPlanningBoardStore(async () => ({ ...seed(), schema: "other" }));
    await expect(store.load(PROJECT)).rejects.toThrow(/schema/);
  });
});
