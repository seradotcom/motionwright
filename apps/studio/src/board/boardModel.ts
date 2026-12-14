import {
  BOARD_ARROW_KINDS,
  BOARD_MEDIA_KINDS,
  BOARD_TEXT_SIZES,
  MAX_ARROW_BEND,
  PLANNING_BOARD_LIMITS,
  PLANNING_BOARD_SCHEMA,
  type BoardArrow,
  type BoardArrowKind,
  type BoardItem,
  type BoardItemKind,
  type BoardNoteTone,
  type BoardOp,
  type PlanningBoardApplyRequest,
  type PlanningBoardDocument,
} from "./planningBoardContract";

/**
 * Pure planning board rules. They mirror the Rust store so the Studio can
 * apply a batch optimistically and reach the same answer the store will.
 */

export const BOARD_CONFLICT_MESSAGE = "Board changed elsewhere";

/** The board was saved by someone else since it was loaded; nothing changed. */
export class BoardConflictError extends Error {
  constructor(message = BOARD_CONFLICT_MESSAGE + ".") {
    super(message);
    this.name = "BoardConflictError";
  }
}

/** A board document or batch breaks a contract rule; nothing changed. */
export class BoardValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BoardValidationError";
  }
}

const ITEM_KINDS: readonly BoardItemKind[] = ["image", "video", "audio", "note", "text", "shape", "scene_frame", "beat"];
const LAYOUT_MODES = ["freeform", "structured"] as const;
const STRUCTURED_VIEWS = ["by_scene", "by_kind", "all_media"] as const;

/** Text length as the store counts it: Unicode scalar values, not UTF-16 units. */
export function boardTextLength(text: string): number {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

export function isMediaKind(kind: BoardItemKind): boolean {
  return BOARD_MEDIA_KINDS.includes(kind);
}

function fail(message: string): never {
  throw new BoardValidationError(message);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function checkText(value: unknown, what: string) {
  if (typeof value !== "string") fail(what + " must be text.");
  if (boardTextLength(value) > PLANNING_BOARD_LIMITS.maxTextChars) {
    fail(what + " is longer than " + PLANNING_BOARD_LIMITS.maxTextChars + " characters.");
  }
}

function checkId(value: unknown, what: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0) fail(what + " needs an id.");
  if (/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(value)) fail(what + " needs a real id.");
}

function checkItem(item: BoardItem) {
  checkId(item.id, "An item");
  const name = "Item " + item.id;
  if (!ITEM_KINDS.includes(item.kind)) fail(name + " has an unknown kind.");
  const rect = item.rect;
  if (!rect || typeof rect !== "object") fail(name + " has no position.");
  for (const key of ["x", "y", "w", "h"] as const) {
    const value = rect[key];
    if (typeof value !== "number" || !Number.isFinite(value)) fail(name + " has a position that is not a finite number.");
  }
  if (Math.abs(rect.x) > PLANNING_BOARD_LIMITS.maxCoordinate || Math.abs(rect.y) > PLANNING_BOARD_LIMITS.maxCoordinate) {
    fail(name + " is placed outside the board.");
  }
  for (const key of ["w", "h"] as const) {
    if (rect[key] < PLANNING_BOARD_LIMITS.minSize || rect[key] > PLANNING_BOARD_LIMITS.maxSize) {
      fail(name + " has a size outside " + PLANNING_BOARD_LIMITS.minSize + " to " + PLANNING_BOARD_LIMITS.maxSize + ".");
    }
  }
  if (typeof item.z !== "number" || !Number.isSafeInteger(item.z)) fail(name + " has a layer that is not a whole number.");
  if (!isNonNegativeInteger(item.seq)) fail(name + " has an invalid creation order.");
  checkText(item.text, name + " text");
  checkText(item.detail, name + " objective");

  const media = isMediaKind(item.kind);
  if (media) {
    if (typeof item.asset_id !== "string" || item.asset_id.length === 0) fail(name + " is media and needs an asset.");
  } else if (item.asset_id !== null) fail(name + " is not media and cannot link an asset.");

  if (item.kind === "scene_frame") {
    if (item.scene_id !== null && (typeof item.scene_id !== "string" || item.scene_id.length === 0)) fail(name + " has an invalid scene link.");
  } else if (item.scene_id !== null) fail(name + " is not a scene frame and cannot link a scene.");

  if (item.kind === "shape") {
    if (item.shape !== "rect" && item.shape !== "ellipse") fail(name + " is a shape and needs rect or ellipse.");
  } else if (item.shape !== null) fail(name + " is not a shape and cannot have one.");

  if (!Number.isInteger(item.tone) || item.tone < 0 || item.tone > 6) fail(name + " has a tone outside 0 to 6.");
  if (item.kind !== "note" && item.tone !== 0) fail(name + " is not a note and cannot have a tone.");
  if (item.kind !== "beat" && item.detail !== "") fail(name + " is not a beat and cannot have an objective.");

  if (item.parent !== null && typeof item.parent !== "string") fail(name + " has an invalid parent.");
  if (item.kind === "scene_frame" && item.parent !== null) fail(name + " is a scene frame and cannot sit inside another.");
}

/** Throws a BoardValidationError naming the first broken rule. */
export function validateBoard(doc: PlanningBoardDocument): void {
  if (!doc || typeof doc !== "object") fail("The board is not a document.");
  if (doc.schema !== PLANNING_BOARD_SCHEMA) fail("The board uses an unknown schema.");
  if (typeof doc.project_id !== "string" || doc.project_id.length === 0) fail("The board has no project.");
  if (!isNonNegativeInteger(doc.board_revision)) fail("The board revision is invalid.");
  if (!isNonNegativeInteger(doc.next_seq)) fail("The board creation counter is invalid.");
  if (!LAYOUT_MODES.includes(doc.layout_mode)) fail("The board layout is unknown.");
  if (!STRUCTURED_VIEWS.includes(doc.structured_view)) fail("The board structured view is unknown.");
  if (!Array.isArray(doc.items) || !Array.isArray(doc.arrows)) fail("The board has no item or arrow list.");
  if (doc.items.length > PLANNING_BOARD_LIMITS.maxItems) fail("The board has more than " + PLANNING_BOARD_LIMITS.maxItems + " items.");
  if (doc.arrows.length > PLANNING_BOARD_LIMITS.maxArrows) fail("The board has more than " + PLANNING_BOARD_LIMITS.maxArrows + " arrows.");

  const ids = new Set<string>();
  const seqs = new Set<number>();
  const kinds = new Map<string, BoardItemKind>();
  for (const item of doc.items) {
    checkItem(item);
    if (ids.has(item.id)) fail("Id " + item.id + " is used twice.");
    ids.add(item.id);
    kinds.set(item.id, item.kind);
    if (item.order !== undefined && item.order !== null && (item.kind === "scene_frame" || !Number.isInteger(item.order)
      || item.order < 0 || item.order >= PLANNING_BOARD_LIMITS.maxItems)) fail("Item " + item.id + " has an order that is not a place among a frame's cards.");
    if (item.text_size !== undefined && item.text_size !== null
      && (item.kind !== "note" || !BOARD_TEXT_SIZES.includes(item.text_size))) fail("Item " + item.id + " cannot have that text size.");
    if (item.made_by !== undefined && item.made_by !== null && (item.made_by !== "agent"
      || !(item.kind === "note" || item.kind === "text" || item.kind === "beat" || (item.kind === "scene_frame" && item.scene_id === null))))
      fail("Item " + item.id + " cannot be marked as placed by an agent.");
    if (seqs.has(item.seq)) fail("Creation order " + item.seq + " is used twice.");
    if (item.seq >= doc.next_seq) fail("Item " + item.id + " has a creation order past the board counter.");
    seqs.add(item.seq);
  }
  for (const item of doc.items) {
    if (item.parent === null) continue;
    if (item.parent === item.id) fail("Item " + item.id + " cannot contain itself.");
    if (kinds.get(item.parent) !== "scene_frame") fail("Item " + item.id + " sits in " + item.parent + ", which is not a scene frame.");
  }
  const pairs = new Set<string>();
  const relations = new Map<string, BoardArrowKind>();
  const sceneOf = new Map(doc.items.map(item => [item.id, item.scene_id]));
  const group = new Map<string, string>();
  const root = (id: string): string => { let at = id; while (group.has(at) && group.get(at) !== at) at = group.get(at)!; return at; };
  for (const arrow of doc.arrows) {
    checkId(arrow.id, "An arrow");
    if (ids.has(arrow.id)) fail("Id " + arrow.id + " is used twice.");
    ids.add(arrow.id);
    checkText(arrow.label, "Arrow " + arrow.id + " label");
    if (arrow.from === arrow.to) fail("Arrow " + arrow.id + " must join two different scene frames.");
    if (kinds.get(arrow.from) !== "scene_frame" || kinds.get(arrow.to) !== "scene_frame") {
      fail("Arrow " + arrow.id + " must join two existing scene frames.");
    }
    if (!BOARD_ARROW_KINDS.includes(arrow.kind)) fail("Arrow " + arrow.id + " has an unknown relation.");
    if (arrow.bend !== undefined && arrow.bend !== null && ![arrow.bend.x, arrow.bend.y]
      .every(value => Number.isInteger(value) && Math.abs(value) <= MAX_ARROW_BEND)) fail("Arrow " + arrow.id + " bends too far.");
    const pair = arrow.from + "\u0000" + arrow.to;
    if (pairs.has(pair)) fail("Arrow " + arrow.id + " repeats a pair of scene frames.");
    pairs.add(pair);
    // One relation per pair of frames; only "then" may go both ways.
    const unordered = arrow.from < arrow.to ? arrow.from + "\u0000" + arrow.to : arrow.to + "\u0000" + arrow.from;
    const known = relations.get(unordered);
    if (known !== undefined && (known !== arrow.kind || arrow.kind !== "then")) fail("Arrow " + arrow.id + " gives two frames a second relation.");
    relations.set(unordered, arrow.kind);
    if (arrow.kind === "same_scene") {
      const a = root(arrow.from), b = root(arrow.to);
      group.set(a, a); group.set(b, b);
      if (a !== b) group.set(b, a);
    }
  }
  // The parts of one scene belong to at most one project scene.
  const groupScene = new Map<string, string>();
  for (const id of group.keys()) {
    const scene = sceneOf.get(id);
    if (!scene) continue;
    const top = root(id);
    const other = groupScene.get(top);
    if (other !== undefined && other !== scene) fail("Two project scenes cannot be parts of the same scene.");
    groupScene.set(top, scene);
  }
}

/** Fills fields that documents saved by an earlier version leave out. */
export function normalizeBoard<T extends PlanningBoardDocument>(doc: T): T {
  if (doc && Array.isArray(doc.arrows)) for (const arrow of doc.arrows) if (arrow && arrow.kind === undefined) arrow.kind = "then";
  return doc;
}

function applyOne(doc: PlanningBoardDocument, op: BoardOp) {
  switch (op.op) {
    case "put_item": {
      const item = op.item;
      checkId(item?.id, "An item");
      const index = doc.items.findIndex(existing => existing.id === item.id);
      if (index >= 0) {
        doc.items[index] = structuredClone(item);
      } else {
        if (!isNonNegativeInteger(item.seq) || item.seq < doc.next_seq) {
          fail("New item " + item.id + " needs a creation order of at least " + doc.next_seq + ".");
        }
        doc.items.push(structuredClone(item));
        doc.next_seq = item.seq + 1;
      }
      return;
    }
    case "remove_item": {
      const index = doc.items.findIndex(existing => existing.id === op.id);
      if (index < 0) fail("Item " + op.id + " is not on the board.");
      const [removed] = doc.items.splice(index, 1);
      if (removed.kind === "scene_frame") {
        doc.arrows = doc.arrows.filter(arrow => arrow.from !== removed.id && arrow.to !== removed.id);
        doc.items = doc.items.map(item => item.parent === removed.id ? { ...item, parent: null } : item);
      }
      return;
    }
    case "put_arrow": {
      checkId(op.arrow?.id, "An arrow");
      const index = doc.arrows.findIndex(existing => existing.id === op.arrow.id);
      if (index >= 0) doc.arrows[index] = structuredClone(op.arrow);
      else doc.arrows.push(structuredClone(op.arrow));
      return;
    }
    case "remove_arrow": {
      const index = doc.arrows.findIndex(existing => existing.id === op.id);
      if (index < 0) fail("Arrow " + op.id + " is not on the board.");
      doc.arrows.splice(index, 1);
      return;
    }
    case "set_layout":
      doc.layout_mode = op.layout_mode;
      doc.structured_view = op.structured_view;
      return;
    default:
      fail("Unknown board operation.");
  }
}

/**
 * Applies a batch atomically: returns a new document with `board_revision`
 * + 1, or throws (BoardConflictError when stale, BoardValidationError
 * otherwise) and leaves `doc` untouched.
 */
export function applyBoardOps(doc: PlanningBoardDocument, request: PlanningBoardApplyRequest): PlanningBoardDocument {
  if (request.project_id !== doc.project_id) fail("The change is for another project.");
  if (request.expected_board_revision !== doc.board_revision) throw new BoardConflictError();
  if (!Array.isArray(request.ops) || request.ops.length === 0) fail("The change has no operations.");
  if (request.ops.length > PLANNING_BOARD_LIMITS.maxOpsPerApply) {
    fail("A change can hold at most " + PLANNING_BOARD_LIMITS.maxOpsPerApply + " operations.");
  }
  const next = structuredClone(doc);
  for (const op of request.ops) applyOne(next, op);
  next.board_revision = doc.board_revision + 1;
  validateBoard(next);
  return next;
}

export function emptyBoard(projectId: string): PlanningBoardDocument {
  return {
    schema: PLANNING_BOARD_SCHEMA,
    project_id: projectId,
    board_revision: 0,
    next_seq: 1,
    layout_mode: "freeform",
    structured_view: "by_scene",
    items: [],
    arrows: [],
  };
}

export function newBoardId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-4" + hex.slice(13, 16) + "-8" + hex.slice(17, 20) + "-" + hex.slice(20);
}

export const DEFAULT_ITEM_SIZE: Record<BoardItemKind, { w: number; h: number }> = {
  image: { w: 240, h: 160 },
  video: { w: 240, h: 135 },
  audio: { w: 240, h: 72 },
  note: { w: 220, h: 96 },
  text: { w: 280, h: 48 },
  shape: { w: 160, h: 96 },
  scene_frame: { w: 640, h: 420 },
  beat: { w: 240, h: 96 },
};

/** A new item with every field the contract requires for its kind. */
export function createBoardItem(kind: BoardItemKind, init: {
  id?: string; x: number; y: number; w?: number; h?: number; seq: number; z?: number;
  text?: string; detail?: string; asset_id?: string | null; scene_id?: string | null;
  shape?: "rect" | "ellipse"; tone?: BoardNoteTone; parent?: string | null;
}): BoardItem {
  const size = DEFAULT_ITEM_SIZE[kind];
  return {
    id: init.id ?? newBoardId(),
    kind,
    rect: { x: init.x, y: init.y, w: init.w ?? size.w, h: init.h ?? size.h },
    z: init.z ?? 0,
    parent: kind === "scene_frame" ? null : init.parent ?? null,
    text: init.text ?? "",
    detail: kind === "beat" ? init.detail ?? "" : "",
    asset_id: isMediaKind(kind) ? init.asset_id ?? null : null,
    scene_id: kind === "scene_frame" ? init.scene_id ?? null : null,
    shape: kind === "shape" ? init.shape ?? "rect" : null,
    tone: kind === "note" ? init.tone ?? 0 : 0,
    seq: init.seq,
  };
}

export function itemById(doc: PlanningBoardDocument, id: string): BoardItem | undefined {
  return doc.items.find(item => item.id === id);
}

export function arrowById(doc: PlanningBoardDocument, id: string): BoardArrow | undefined {
  return doc.arrows.find(arrow => arrow.id === id);
}

/** Frames first, then everything else; within each, by layer and creation order. */
export function paintOrder(items: readonly BoardItem[]): BoardItem[] {
  return [...items].sort((a, b) =>
    Number(b.kind === "scene_frame") - Number(a.kind === "scene_frame") || a.z - b.z || a.seq - b.seq);
}
