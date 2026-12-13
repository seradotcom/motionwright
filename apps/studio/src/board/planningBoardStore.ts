import {
  applyBoardOps,
  BOARD_CONFLICT_MESSAGE,
  BoardConflictError,
  BoardValidationError,
  emptyBoard,
  validateBoard,
} from "./boardModel";
import type { PlanningBoardApplyRequest, PlanningBoardDocument } from "./planningBoardContract";
import { sampleBoard } from "./sampleBoard";

export { BoardConflictError } from "./boardModel";

export interface PlanningBoardStore {
  load(projectId: string): Promise<PlanningBoardDocument>;
  /** Rejects with BoardConflictError when `expected_board_revision` is stale. */
  apply(request: PlanningBoardApplyRequest): Promise<PlanningBoardDocument>;
}

/** Keeps boards in memory; tests and the screenshot harness use it. */
export function memoryPlanningBoardStore(seed?: (projectId: string) => PlanningBoardDocument): PlanningBoardStore {
  const boards = new Map<string, PlanningBoardDocument>();
  const current = (projectId: string) => {
    let doc = boards.get(projectId);
    if (!doc) {
      doc = structuredClone(seed ? seed(projectId) : emptyBoard(projectId));
      validateBoard(doc);
      boards.set(projectId, doc);
    }
    return doc;
  };
  return {
    async load(projectId) {
      return structuredClone(current(projectId));
    },
    async apply(request) {
      const next = applyBoardOps(current(request.project_id), request);
      boards.set(request.project_id, next);
      return structuredClone(next);
    },
  };
}

export const LOCAL_BOARD_KEY_PREFIX = "motionwright.planning-board.v1:";

function defaultStorage(): Storage | null {
  try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; }
}

/**
 * The browser demo keeps one board per project in local storage. A project
 * with no saved board (or an unreadable one) starts from a sample board.
 */
export function localPlanningBoardStore(storage: Storage | null = defaultStorage(),
  seed: (projectId: string) => PlanningBoardDocument = projectId => sampleBoard(projectId)): PlanningBoardStore {
  const memory = new Map<string, PlanningBoardDocument>();
  const read = (projectId: string): PlanningBoardDocument => {
    const key = LOCAL_BOARD_KEY_PREFIX + projectId;
    let raw: string | null = null;
    try { raw = storage?.getItem(key) ?? null; } catch { raw = null; }
    if (raw === null && memory.has(projectId)) return memory.get(projectId)!;
    if (raw !== null) {
      try {
        const parsed = JSON.parse(raw) as PlanningBoardDocument;
        validateBoard(parsed);
        if (parsed.project_id === projectId) return parsed;
      } catch { /* fall through to a fresh sample */ }
    }
    const seeded = seed(projectId);
    write(seeded);
    return seeded;
  };
  const write = (doc: PlanningBoardDocument) => {
    memory.set(doc.project_id, doc);
    try { storage?.setItem(LOCAL_BOARD_KEY_PREFIX + doc.project_id, JSON.stringify(doc)); } catch { /* storage full or blocked: keep the copy in memory */ }
  };
  return {
    async load(projectId) {
      return structuredClone(read(projectId));
    },
    async apply(request) {
      const next = applyBoardOps(read(request.project_id), request);
      write(next);
      return structuredClone(next);
    },
  };
}

type Invoke = (cmd: string, args: Record<string, unknown>) => Promise<unknown>;

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") return error.message;
  return String(error);
}

function checkedBoard(raw: unknown, projectId: string): PlanningBoardDocument {
  const doc = raw as PlanningBoardDocument;
  validateBoard(doc);
  if (doc.project_id !== projectId) throw new BoardValidationError("The desktop app returned a board for another project.");
  return doc;
}

/** The desktop app keeps the board with the project, behind two commands. */
export function desktopPlanningBoardStore(invoke: Invoke): PlanningBoardStore {
  return {
    async load(projectId) {
      return checkedBoard(await invoke("planning_board_read", { request: { project_id: projectId } }), projectId);
    },
    async apply(request) {
      let raw: unknown;
      try {
        raw = await invoke("planning_board_apply", { request });
      } catch (error) {
        const message = errorText(error);
        if (message.startsWith(BOARD_CONFLICT_MESSAGE)) throw new BoardConflictError(message);
        throw error instanceof Error ? error : new Error(message);
      }
      return checkedBoard(raw, request.project_id);
    },
  };
}
