import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Project } from "../types";
import type { FreeSceneAdjustment, FreeSceneEdit, FreeSceneTarget } from "./freeScene";

/** A scene as a page the Studio can play, exactly as the video draws it. */
export interface ScenePage {
  scene_id: string;
  name: string;
  start_seconds: number;
  seconds: number;
  touched: { index: number; is_new: boolean; lost_controls: string[] } | null;
  url: string | null;
  problem: string | null;
  width: number;
  height: number;
  fps: number;
}

export const canOpenScenes = () => isTauri();

/** Pages are code, so they only ever load from the scheme that isolates them. */
export const isSceneAddress = (url: string) =>
  /^(motionwright-scene:\/\/localhost|http:\/\/motionwright-scene\.localhost)\/[0-9a-f-]{36}\/index\.html$/.test(url);

const isPage = (value: unknown): value is ScenePage => {
  const page = value as ScenePage | null;
  return typeof page === "object" && page !== null && typeof page.scene_id === "string" && typeof page.name === "string"
    && [page.start_seconds, page.seconds, page.width, page.height, page.fps].every(number => Number.isFinite(number))
    && page.width > 0 && page.height > 0 && (page.url === null || isSceneAddress(page.url));
};

export async function openScenes(project: Project, deliverableId: string, scenes: {
  sceneIds?: string[]; version?: number; changes?: FreeSceneEdit[];
}): Promise<ScenePage[]> {
  const pages = await invoke<unknown>("open_scene_preview", {
    request: {
      project_id: project.id, generation: project.generation, revision: project.revision, deliverable_id: deliverableId,
      scene_ids: scenes.sceneIds ?? [], version: scenes.version ?? null, changes: scenes.changes ?? [],
    },
  });
  if (!Array.isArray(pages) || !pages.every(isPage)) throw new Error("This scene could not be opened.");
  return pages;
}

/* ---- What an open page says ---- */

export interface SceneBox { x: number; y: number; width: number; height: number }
export interface SceneItem { target: FreeSceneTarget; label: string }
export interface SceneSubject extends SceneItem {
  kind: string;
  ancestors: SceneItem[];
  box: SceneBox | null;
  /** How one unit of its own movement shows on the page. */
  axes: [number, number, number, number];
  text: string | null;
  style: Record<string, string | number>;
}
export interface SceneProblem { kind: string; detail: string }
export type LostAdjustment = SceneItem & { property: string };
export type SceneMessage =
  | { type: "ready"; problems: SceneProblem[] }
  | { type: "failed"; detail: string }
  | { type: "problem"; problem: SceneProblem }
  | { type: "adjusted"; id: number; lost: LostAdjustment[] }
  | { type: "frame"; time: number; box: SceneBox | null }
  | { type: "answer"; id: number; item: SceneSubject | null; items: SceneItem[] };
export type SceneRequest =
  | { type: "clock"; time: number; playing: boolean }
  | { type: "select"; target: FreeSceneTarget | null }
  | { type: "adjust"; id: number; adjustments: readonly FreeSceneAdjustment[] }
  | { type: "point"; id: number; x: number; y: number }
  | { type: "describe"; id: number; target: FreeSceneTarget }
  | { type: "layers"; id: number };

type Data = Record<string, unknown>;
const data = (value: unknown): Data => typeof value === "object" && value !== null ? value as Data : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value.slice(0, 500) : [];
const words = (value: unknown, limit = 200): string => typeof value === "string" ? value.slice(0, limit) : "";
const number = (value: unknown): number => typeof value === "number" && Number.isFinite(value) ? value : 0;

const readTarget = (value: unknown): FreeSceneTarget | null => {
  const target = data(value);
  if (target.kind === "element" && words(target.selector, 2048)) return { kind: "element", selector: words(target.selector, 2048) };
  if (target.kind === "object3d" && words(target.scene) && words(target.path, 2048)) {
    return { kind: "object3d", scene: words(target.scene), path: words(target.path, 2048) };
  }
  return null;
};
const readItem = (value: unknown): SceneItem | null => {
  const target = readTarget(data(value).target);
  // The project keeps this name with an adjustment, on one line.
  const label = words(data(value).label, 120).replace(/[\p{Cc}\s]+/gu, " ").trim();
  return target && { target, label: label || "Element" };
};
const present = <T>(value: T | null): value is T => value !== null;
const readBox = (value: unknown): SceneBox | null => {
  const box = data(value);
  return typeof box.width === "number" ? { x: number(box.x), y: number(box.y), width: number(box.width), height: number(box.height) } : null;
};
const readSubject = (value: unknown): SceneSubject | null => {
  const item = readItem(value), subject = data(value);
  if (!item) return null;
  const [a = 1, b = 0, c = 0, d = 1] = list(subject.axes).map(number);
  return {
    ...item, kind: words(subject.kind), ancestors: list(subject.ancestors).map(readItem).filter(present),
    box: readBox(subject.box), axes: [a, b, c, d], text: typeof subject.text === "string" ? words(subject.text, 16_000) : null,
    style: Object.fromEntries(Object.entries(data(subject.style))
      .filter((entry): entry is [string, string | number] => typeof entry[1] === "string" || Number.isFinite(entry[1]))),
  };
};
const readProblem = (value: unknown): SceneProblem => ({ kind: words(data(value).kind, 64), detail: words(data(value).detail, 600) });

/** The page runs code nobody has checked: what it sends is read as plain data. */
export function readSceneMessage(raw: unknown): SceneMessage | null {
  const message = data(raw);
  if (message.motionwright !== "scene") return null;
  switch (message.type) {
    case "ready": return { type: "ready", problems: list(message.problems).map(readProblem) };
    case "failed": return { type: "failed", detail: words(message.detail, 600) };
    case "problem": return { type: "problem", problem: readProblem(message) };
    case "adjusted": return {
      type: "adjusted", id: number(message.id),
      lost: list(message.lost).map(value => {
        const item = readItem(value);
        return item && { ...item, property: words(data(value).property, 64) };
      }).filter(present),
    };
    case "frame": return { type: "frame", time: number(message.time), box: readBox(message.box) };
    case "answer": return {
      type: "answer", id: number(message.id), item: readSubject(message.item), items: list(message.items).map(readItem).filter(present),
    };
    default: return null;
  }
}
