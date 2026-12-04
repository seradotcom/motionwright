import { projectionUuid } from "./projectMutation";
import type { Project } from "./types";

const prefix = "motionwright.portable-export-continuity/1/";

export class PortableExportNotStartedError extends Error {}

export function portableExportRecoveryKey(project: Pick<Project, "id" | "generation">): string {
  return prefix + project.id + "/" + project.generation;
}

type ExportAttempt = { id: string; path: string; revision: number };
export type PortableExportRecovery =
  | { kind: "empty" }
  | { kind: "pending"; raw: string; attempt: ExportAttempt }
  | { kind: "unavailable"; raw: string | null };

function validPath(path: unknown): path is string {
  return typeof path === "string" && path.length > 0 && path.trim() === path
    && new TextEncoder().encode(path).length <= 4096 && !/[\u0000-\u001f\u007f-\u009f]/.test(path);
}

export function readPortableExportRecovery(key: string): PortableExportRecovery {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(key);
    if (raw === null) return { kind: "empty" };
    if (raw.length <= 16_384) {
      const attempt: Partial<ExportAttempt> | null = JSON.parse(raw);
      if (attempt && Object.keys(attempt).length === 3 && projectionUuid(attempt.id)
        && validPath(attempt.path) && typeof attempt.revision === "number"
        && Number.isSafeInteger(attempt.revision) && attempt.revision >= 0) {
        return { kind: "pending", raw, attempt: { id: attempt.id, path: attempt.path, revision: attempt.revision } };
      }
    }
  } catch { /* Keep unreadable originals and fail closed. */ }
  return { kind: "unavailable", raw };
}

export function retainPortableExport(key: string, path: string, revision: number): string {
  if (!validPath(path)) throw new Error("Choose a valid portable export destination.");
  if (readPortableExportRecovery(key).kind !== "empty") {
    throw new Error("Review the original portable export before starting another.");
  }
  const raw = JSON.stringify({ id: crypto.randomUUID(), path, revision });
  window.localStorage.setItem(key, raw);
  const retained = readPortableExportRecovery(key);
  if (retained.kind !== "pending" || retained.raw !== raw) {
    throw new Error("The original portable export could not be retained before dispatch.");
  }
  return raw;
}

export function clearPortableExportRecovery(key: string, raw: string) {
  if (window.localStorage.getItem(key) !== raw) {
    throw new Error("The original portable export changed in another view. Inspect it again.");
  }
  window.localStorage.removeItem(key);
  if (window.localStorage.getItem(key) !== null) {
    throw new Error("The local portable export recovery record could not be removed.");
  }
}
