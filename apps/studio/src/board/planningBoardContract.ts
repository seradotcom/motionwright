/**
 * Planning board document contract, shared with the Rust store
 * (crates/domain/src/planning_board.rs). The fixture in ./fixtures is
 * validated by both sides, so a change here must change both.
 *
 * The board is a view over the project: a scene frame may link a project
 * scene and a media card may link a project asset, but board edits never
 * create project revisions. Only `board_revision` advances.
 */
export const PLANNING_BOARD_SCHEMA = "motionwright.planning-board/1" as const;

export const PLANNING_BOARD_LIMITS = {
  maxItems: 2000,
  maxArrows: 1000,
  maxTextChars: 4000,
  maxCoordinate: 10_000_000,
  minSize: 8,
  maxSize: 20_000,
  maxOpsPerApply: 500,
} as const;

export type BoardItemKind =
  | "image" | "video" | "audio"
  | "note" | "text" | "shape"
  | "scene_frame" | "beat";

export const BOARD_MEDIA_KINDS: readonly BoardItemKind[] = ["image", "video", "audio"];

export type BoardRect = { x: number; y: number; w: number; h: number };

/** The neutral sheet and six muted colours. */
export type BoardNoteTone = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface BoardItem {
  id: string;
  kind: BoardItemKind;
  /** Freeform position. Structured views compute their own positions and never store them. */
  rect: BoardRect;
  z: number;
  /** Scene frame that contains this item. Scene frames themselves have no parent. */
  parent: string | null;
  /** Note body, text block, shape label, beat label, frame name, or "What this is" for media. */
  text: string;
  /** Beat objective; empty for every other kind. */
  detail: string;
  /** Required for media kinds, null otherwise. */
  asset_id: string | null;
  /** Optional link from a scene frame to a project scene; null otherwise. */
  scene_id: string | null;
  /** Required for shapes, null otherwise. */
  shape: "rect" | "ellipse" | null;
  /** Note colour 0 to 6 (0 is the neutral sheet); 0 for every other kind. */
  tone: BoardNoteTone;
  /** Monotonic creation order, used for stable sorting. */
  seq: number;
  /** Place among its kind inside a scene frame in Structured, set by reordering. Absent: creation order, after the ordered ones. */
  order?: number | null;
  /** A note's text size; absent or null fits the text to the note. */
  text_size?: BoardTextSize | null;
  /** "agent" when a connected agent placed it; absent when the person did. A person's edit removes it. */
  made_by?: BoardMadeBy | null;
}

export type BoardMadeBy = "agent";

export type BoardTextSize = "s" | "m" | "l" | "xl";
export const BOARD_TEXT_SIZES: readonly BoardTextSize[] = ["s", "m", "l", "xl"];

/** Where a bent arrow passes: its middle's offset, in board units, from the straight line between the frames. */
export interface BoardBend { x: number; y: number }
export const MAX_ARROW_BEND = 20000;

/**
 * What an arrow says about two frames. `then`: different scenes, `to` follows `from` (the label is the transition).
 * `same_scene`: two parts of one scene, `from` first. `alternative`: `to` is another version of `from`.
 */
export type BoardArrowKind = "then" | "same_scene" | "alternative";
export const BOARD_ARROW_KINDS: readonly BoardArrowKind[] = ["then", "same_scene", "alternative"];

export interface BoardArrow {
  id: string;
  /** Both ends are scene frames. */
  from: string;
  to: string;
  /** Documents saved before relations read as "then". */
  kind: BoardArrowKind;
  label: string;
  /** Absent or null: the arrow finds its own way. Set when it is dragged into a curve. */
  bend?: BoardBend | null;
}

export type BoardLayoutMode = "freeform" | "structured";
export type BoardStructuredView = "by_scene" | "by_kind" | "all_media";

export interface PlanningBoardDocument {
  schema: typeof PLANNING_BOARD_SCHEMA;
  project_id: string;
  board_revision: number;
  next_seq: number;
  layout_mode: BoardLayoutMode;
  structured_view: BoardStructuredView;
  items: BoardItem[];
  arrows: BoardArrow[];
}

export type BoardOp =
  | { op: "put_item"; item: BoardItem }
  | { op: "remove_item"; id: string }
  | { op: "put_arrow"; arrow: BoardArrow }
  | { op: "remove_arrow"; id: string }
  | { op: "set_layout"; layout_mode: BoardLayoutMode; structured_view: BoardStructuredView };

export interface PlanningBoardApplyRequest {
  project_id: string;
  expected_board_revision: number;
  ops: BoardOp[];
}

/**
 * Apply semantics (both sides): ops run in order on a copy; the result must
 * validate as a whole or nothing changes. `remove_item` on a scene frame also
 * removes arrows touching it and clears `parent` on its children. A success
 * returns the new document with `board_revision` + 1; a stale
 * `expected_board_revision` is a conflict and changes nothing.
 */
