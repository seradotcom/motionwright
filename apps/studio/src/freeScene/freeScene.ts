import type { Project, RationalTime } from "../types";

export type FreeSceneTarget =
  | { kind: "element"; selector: string }
  | { kind: "object3d"; scene: string; path: string };
export type FreeSceneValue = boolean | number | string;
export type FreeSceneAuthor = "agent" | "person";
export interface FreeSceneFile { path: string; text: string }
export interface FreeSceneAsset { path: string; asset_id: string }
export interface FreeScenePart { id: string; label: string; target: FreeSceneTarget }
export type FreeSceneControlKind =
  | { kind: "text" }
  | { kind: "color" }
  | { kind: "number"; min?: number; max?: number; step?: number }
  | { kind: "toggle" }
  | { kind: "choice"; options: string[] };
export interface FreeSceneControl {
  id: string; label: string; part?: string;
  value: FreeSceneControlKind; default: FreeSceneValue;
}
/** One change made by hand on the picture, kept apart from the code. */
export interface FreeSceneAdjustment {
  target: FreeSceneTarget; label: string; property: string; value: FreeSceneValue;
}
export interface FreeSceneAdjustmentKey { target: FreeSceneTarget; property?: string }
export interface FreeSceneSource {
  engine: "html"; entry: string; files: FreeSceneFile[];
  assets?: FreeSceneAsset[]; parts?: FreeScenePart[]; controls?: FreeSceneControl[];
}
export interface FreeSceneVersion {
  number: number; author: FreeSceneAuthor; note: string; source: FreeSceneSource;
}
/** A scene drawn by its own code. */
export interface FreeScene {
  scene_id: string;
  current: FreeSceneVersion;
  /** Oldest first. */
  previous?: FreeSceneVersion[];
  values?: Record<string, FreeSceneValue>;
  adjustments?: FreeSceneAdjustment[];
}

/** What changes in a scene's code. Everything left out stays as it is. */
export interface FreeSceneCodeEdit {
  engine?: "html";
  files?: FreeSceneFile[];
  edits?: { path: string; find: string; replace: string }[];
  remove_files?: string[];
  assets?: FreeSceneAsset[];
  parts?: FreeScenePart[];
  controls?: FreeSceneControl[];
}
export interface FreeSceneEdit {
  scene_id?: string;
  version?: number;
  new?: { name: string; objective?: string; ref?: string; after?: string };
  seconds?: number;
  note?: string;
  code: FreeSceneCodeEdit;
}
export type FreeSceneRestorePoint =
  | { kind: "version"; number: number }
  | { kind: "without_code" }
  | { kind: "without_scene" };
export interface FreeSceneRestore {
  scene_id: string;
  to: FreeSceneRestorePoint;
  values?: Record<string, FreeSceneValue>;
  duration?: RationalTime;
}

export type FreeSceneChange =
  | { type: "set_free_scene_source"; scene_id: string; author: FreeSceneAuthor; note: string; source: FreeSceneSource }
  | { type: "edit_free_scenes"; author: FreeSceneAuthor; scenes: FreeSceneEdit[] }
  | { type: "restore_free_scenes"; scenes: FreeSceneRestore[] }
  | { type: "set_free_scene_value"; scene_id: string; control_id: string; value: FreeSceneValue | null }
  | { type: "adjust_free_scene"; scene_id: string; set: FreeSceneAdjustment[]; clear: FreeSceneAdjustmentKey[] };

export const freeSceneOf = (project: Project, sceneId: string | null | undefined): FreeScene | null =>
  project.production_design?.free_scenes?.find(free => free.scene_id === sceneId) ?? null;

export const sameTarget = (one: FreeSceneTarget | null | undefined, other: FreeSceneTarget | null | undefined): boolean =>
  one === other || Boolean(one && other && (one.kind === "element"
    ? other.kind === "element" && one.selector === other.selector
    : other.kind === "object3d" && one.scene === other.scene && one.path === other.path));

export const controlValue = (free: FreeScene, control: FreeSceneControl): FreeSceneValue =>
  free.values?.[control.id] ?? control.default;

/** What a property is worth when nobody has touched it. */
const neutral: Record<string, FreeSceneValue> = {
  x: 0, y: 0, z: 0, start: 0, rotation: 0, rotation_x: 0, rotation_y: 0, rotation_z: 0, scale: 1, opacity: 1, hidden: false,
};
export const neutralValue = (property: string): FreeSceneValue | undefined => neutral[property];

export const adjustmentOf = (adjustments: readonly FreeSceneAdjustment[] | undefined, target: FreeSceneTarget, property: string) =>
  adjustments?.find(item => item.property === property && sameTarget(item.target, target));

/** The saved adjustments with some of them replaced, as the project would keep them. */
export function adjustedWith(saved: readonly FreeSceneAdjustment[], set: readonly FreeSceneAdjustment[]): FreeSceneAdjustment[] {
  return [
    ...saved.filter(item => !set.some(next => next.property === item.property && sameTarget(next.target, item.target))),
    ...set.filter(item => item.value !== neutralValue(item.property)),
  ];
}

/** The change that takes `set` and `clear` back to what is saved now. */
export function adjustmentsBefore(
  saved: readonly FreeSceneAdjustment[], set: readonly FreeSceneAdjustment[], clear: readonly FreeSceneAdjustmentKey[],
): { set: FreeSceneAdjustment[]; clear: FreeSceneAdjustmentKey[] } {
  const touched = saved.filter(item => set.some(next => next.property === item.property && sameTarget(next.target, item.target))
    || clear.some(key => sameTarget(key.target, item.target) && (key.property === undefined || key.property === item.property)));
  return {
    set: touched,
    clear: set.filter(item => !adjustmentOf(saved, item.target, item.property))
      .map(item => ({ target: item.target, property: item.property })),
  };
}

const plain: Record<string, string> = {
  text: "Text", color: "Color", background: "Background", font_size: "Size", font_family: "Font", font_weight: "Weight",
  letter_spacing: "Letter spacing", line_height: "Line height", width: "Width", height: "Height", radius: "Corners",
  x: "Position", y: "Position", z: "Depth", scale: "Scale", rotation: "Rotation", rotation_x: "Tilt", rotation_y: "Turn",
  rotation_z: "Rotation", opacity: "Opacity", hidden: "Visibility", start: "Start",
};
/** A property in the words the panel uses. */
export const propertyName = (property: string): string => {
  const known = plain[property];
  if (known) return known;
  const words = property.replace(/^css:/, "").replace(/[-_]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : "Style";
};

export const versionTitle = (version: FreeSceneVersion): string => version.note.trim() || "Version " + version.number;
export const versionAuthor = (version: FreeSceneVersion): string => version.author === "agent" ? "Agent" : "You";
