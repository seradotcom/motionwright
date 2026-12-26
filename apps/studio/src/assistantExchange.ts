import { createScopedDraft, encodeScopedDraft, nodeTransform, queueDraftEdit, selectDraftNode } from "./scopedChangeDraft";
import type { ScopedChangeDraft } from "./scopedChangeDraft";
import type { CanvasTransform, Project, Scene } from "./types";
import { isCurrentFrameAnnotation, type FrameAnnotation } from "./programFrameAnnotation";

export const MAX_ASSISTANT_PROPOSAL_BYTES = 128 * 1024;
export const MAX_ASSISTANT_REFERENCES = 8;
export type AssistantReference = { sceneId: string; nodeId: string | null; frameAnnotation?: FrameAnnotation };
export type AssistantBrandReference = { id: string; version: number };
export type AssistantAssetReference = { id: string; sha256: string; label: string };
/** A Board card attached as context: the person's planning material, never a scene object to edit. */
export type AssistantBoardReference = {
  id: string; kind: string; label: string; text: string; detail: string; scene_id: string | null; asset_id: string | null;
};
export const MAX_ASSISTANT_BOARD_ITEMS = 24;
/** One end of a Board relation: a scene frame, attached or not. */
export type AssistantBoardRelationEnd = { id: string; label: string; scene_id: string | null };
/**
 * What the person said two scene frames are to each other. `anchors` are the
 * attached items that bring it in; it leaves with the last of them and is not sent.
 */
export type AssistantBoardRelation = {
  kind: "then" | "same_scene" | "alternative"; note: string; from: AssistantBoardRelationEnd; to: AssistantBoardRelationEnd; anchors: string[];
};
export const MAX_ASSISTANT_BOARD_RELATIONS = 24;
/** Sent once with any relations: an external agent does not know the Board, and the values alone say nothing. */
export const BOARD_RELATION_MEANINGS = {
  then: "Different scenes. 'to' follows 'from'. 'note' describes the transition.",
  same_scene: "'from' and 'to' are parts of one scene, 'from' first. Propose them as one scene, not two.",
  alternative: "'to' is another version of 'from'. Only one of them will be used.",
} as const;
/** The relations still brought in by the attached items. */
export function relationsFor(relations: readonly AssistantBoardRelation[] | undefined, board: readonly AssistantBoardReference[]) {
  const ids = new Set(board.map(item => item.id));
  return (relations ?? []).filter(relation => relation.anchors.some(id => ids.has(id)));
}
/** What became of a request prepared from the Board's anchored composer. */
export type AssistantPrefillResult = {
  state: "prepared" | "sent" | "failed" | "no-agent"; message: string;
  /** Sent: the id the bridge gave the request, which its answer carries. */
  requestId?: string;
};
export type AssistantComposerPrefill = {
  prompt: string; board?: AssistantBoardReference[]; relations?: AssistantBoardRelation[]; prepare?: boolean; report?: (result: AssistantPrefillResult) => void;
  /** "Ask the Agent": a board request, prepared with the panel closed. */
  boardRead?: { read: AssistantBoardRead; boardRevision: number };
};
export type AssistantRequestContext = {
  brand?: AssistantBrandReference; assets?: readonly AssistantAssetReference[]; board?: readonly AssistantBoardReference[];
  relations?: readonly AssistantBoardRelation[];
};

export function resolveAssistantAsset(project: Project, reference: AssistantAssetReference) {
  const asset = project.assets.find(item => item.id === reference.id && item.content_sha256 === reference.sha256);
  return asset ? { id: asset.id, name: asset.name, media_type: asset.media_type, sha256: reference.sha256 } : null;
}

export function resolveAssistantBrand(project: Project, reference: AssistantBrandReference) {
  const profile = project.production_design?.brand_profile;
  if (!profile || profile.id !== reference.id || profile.version !== reference.version) return null;
  return { id: profile.id, version: profile.version, label: profile.label, rules: profile.rules };
}
export const assistantReferenceTransferType = "application/x-motionwright-reference";
type ReferenceOwner = Pick<Project, "id" | "generation" | "active_branch" | "revision">;

function referenceOwner(project: ReferenceOwner) {
  return JSON.stringify([project.id, project.generation, project.active_branch, project.revision]);
}

export function writeAssistantReferenceDrag(transfer: DataTransfer, project: ReferenceOwner, reference: AssistantReference) {
  transfer.setData(assistantReferenceTransferType, JSON.stringify({ owner: referenceOwner(project), sceneId: reference.sceneId, nodeId: reference.nodeId }));
  transfer.effectAllowed = "copy";
}

export function readAssistantReferenceDrag(transfer: DataTransfer, project: ReferenceOwner): AssistantReference | null {
  const payload = transfer.getData(assistantReferenceTransferType);
  if (!payload || payload.length > 2048) return null;
  try {
    const value = JSON.parse(payload) as Partial<AssistantReference> & { owner?: string } | null;
    if (value?.owner !== referenceOwner(project) || typeof value.sceneId !== "string" ||
        (value.nodeId !== null && typeof value.nodeId !== "string")) return null;
    return { sceneId: value.sceneId, nodeId: value.nodeId };
  } catch {
    return null;
  }
}

export function resolveAssistantReference(project: Project, reference: AssistantReference) {
  if (reference.frameAnnotation && (reference.nodeId !== null || reference.sceneId !== reference.frameAnnotation.source.scene_id ||
      !isCurrentFrameAnnotation(project, reference.frameAnnotation))) return null;
  const scene = project.scenes.find(item => item.id === reference.sceneId);
  if (!scene) return null;
  const node = reference.nodeId ? scene.nodes.find(item => item.id === reference.nodeId) : null;
  if (reference.nodeId && !node) return null;
  return {
    scene: { id: scene.id, name: scene.name, objective: scene.objective },
    object: node ? { id: node.id, name: node.name, kind: node.kind, text: node.text } : null,
  };
}
const transformFields = ["x", "y", "width", "height", "rotation_deg", "opacity"] as const;

export function projectSourceFor(project: Project) {
  return {
    project_id: project.id, generation: project.generation, branch_id: project.active_branch, revision: project.revision,
  };
}

export function briefFor(project: Project) {
  const { objective, audience, constraints, exclusions } = project.brief;
  const brief = {
    ...(objective.trim() ? { objective } : {}),
    ...(audience.trim() ? { audience } : {}),
    ...(constraints.length ? { constraints } : {}),
    ...(exclusions.length ? { exclusions } : {}),
  };
  return Object.keys(brief).length ? { brief } : {};
}

function sourceFor(project: Project, scene: Scene) {
  return { ...projectSourceFor(project), scene_id: scene.id };
}

export function record(value: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) {
    throw new Error(label + " contains unsupported fields.");
  }
  return value as Record<string, unknown>;
}

export function byteLength(value: string) {
  return new TextEncoder().encode(value).byteLength;
}

export function exchangeReferences(project: Project, references: readonly AssistantReference[], { brand, assets = [], board = [], relations = [] }: AssistantRequestContext) {
  if (board.length > MAX_ASSISTANT_BOARD_ITEMS) throw new Error("Attach up to " + MAX_ASSISTANT_BOARD_ITEMS + " board items.");
  const boardItems = board.map(item => {
    const asset = item.asset_id ? project.assets.find(candidate => candidate.id === item.asset_id) : undefined;
    return {
      id: item.id, kind: item.kind,
      ...(item.text.trim() ? { text: item.text } : {}),
      ...(item.detail.trim() ? { detail: item.detail } : {}),
      ...(item.scene_id ? { scene_id: item.scene_id } : {}),
      ...(asset ? { media: { id: asset.id, name: asset.name, media_type: asset.media_type } } : {}),
    };
  });
  const boardRelations = relationsFor(relations, board).slice(0, MAX_ASSISTANT_BOARD_RELATIONS)
    .map(({ kind, note, from, to }) => ({ kind, note, from, to }));
  if (references.length + assets.length > MAX_ASSISTANT_REFERENCES) throw new Error("Use up to eight project references.");
  const assetReferences = assets.map(reference => {
    const asset = resolveAssistantAsset(project, reference);
    if (!asset) throw new Error("Remove unavailable media references before preparing the request.");
    return asset;
  });
  const frameAnnotations: FrameAnnotation[] = [];
  const resolved = references.flatMap(reference => {
    const item = resolveAssistantReference(project, reference);
    if (!item) throw new Error("Remove unavailable references before preparing the request.");
    if (!reference.frameAnnotation) return [item];
    frameAnnotations.push(reference.frameAnnotation);
    return [];
  });
  const brandProfile = brand ? resolveAssistantBrand(project, brand) : null;
  if (brand && !brandProfile) throw new Error("Attach the current brand profile before preparing the request.");
  return { resolved, frameAnnotations, brandProfile, assetReferences, boardItems, boardRelations };
}

export function createAssistantRequest(project: Project, scene: Scene, nodeId: string | null, playhead: number, intention: string,
  references: readonly AssistantReference[] = [], target: "objects" | "objective" = "objects", attachments: AssistantRequestContext = {}) {
  const objective = target === "objective";
  const scope = objective ? [] : scene.nodes.filter(node => nodeId === null || node.id === nodeId);
  if (!objective && !scope.length) throw new Error("Choose a scope with at least one scene object.");
  const { resolved, frameAnnotations, brandProfile, assetReferences, boardItems, boardRelations } = exchangeReferences(project, references, attachments);
  const context = {
    schema: objective ? "motionwright.assistant-objective-request/1" : "motionwright.assistant-request/1",
    source: sourceFor(project, scene),
    intention,
    playhead_seconds: playhead,
    ...briefFor(project),
    scene: { name: scene.name, objective: scene.objective },
    scope: scope.map(node => ({
      id: node.id, name: node.name, kind: node.kind, text: node.text,
      transform: nodeTransform(node), property_locks: node.property_locks,
    })),
    ...(resolved.length ? { references: resolved } : {}),
    ...(frameAnnotations.length ? { frame_annotations: frameAnnotations } : {}),
    ...(brandProfile ? { brand_profile: brandProfile } : {}),
    ...(assetReferences.length ? { asset_references: assetReferences } : {}),
    ...(boardItems.length ? { board_items: boardItems } : {}),
    ...(boardRelations.length ? { board_relations: boardRelations, board_relation_meanings: BOARD_RELATION_MEANINGS } : {}),
    response_contract: objective ? {
      schema: "motionwright.assistant-objective-proposal/1",
      source: "Copy the source object exactly.",
      rationale: "Describe why the objective should change.",
      objective: "Provide the replacement objective for this scene in 1–4000 UTF-8 bytes.",
    } : {
      schema: "motionwright.assistant-proposal/1",
      source: "Copy the source object exactly.",
      rationale: "Describe the visible reason for these edits.",
      edits: "Use {kind: text, node_id, text} or {kind: transform, node_id, transform} with all six transform fields. Edit only objects in scope.",
      ...(resolved.length ? { references: "Use references for context. Edit only objects listed in scope." } : {}),
      ...(frameAnnotations.length ? { frame_annotations: "Points use normalized [x, y] from the source frame’s upper left. Use marks as context. Edit only objects in scope." } : {}),
    },
  };
  return JSON.stringify(context, null, 2);
}

export type AssistantPlanningTarget = "new-scene" | "scene-order";

export function createAssistantPlanningRequest(project: Project, playhead: number, intention: string,
  references: readonly AssistantReference[], target: AssistantPlanningTarget, attachments: AssistantRequestContext = {}) {
  const { resolved, frameAnnotations, brandProfile, assetReferences, boardItems, boardRelations } = exchangeReferences(project, references, attachments);
  return JSON.stringify({
    schema: "motionwright.assistant-" + target + "-request/1",
    source: projectSourceFor(project),
    intention,
    playhead_seconds: playhead,
    ...briefFor(project),
    scenes: project.scenes.map(scene => ({ id: scene.id, name: scene.name, objective: scene.objective })),
    ...(resolved.length ? { references: resolved } : {}),
    ...(frameAnnotations.length ? { frame_annotations: frameAnnotations } : {}),
    ...(brandProfile ? { brand_profile: brandProfile } : {}),
    ...(assetReferences.length ? { asset_references: assetReferences } : {}),
    ...(boardItems.length ? { board_items: boardItems } : {}),
    ...(boardRelations.length ? { board_relations: boardRelations, board_relation_meanings: BOARD_RELATION_MEANINGS } : {}),
    response_contract: target === "scene-order" ? {
      schema: "motionwright.assistant-scene-order-proposal/1",
      source: "Copy the source object exactly.",
      rationale: "Explain the proposed scene order.",
      scene_ids: "List every saved scene ID once, in the proposed order.",
    } : {
      schema: "motionwright.assistant-new-scene-proposal/1",
      source: "Copy the source object exactly.",
      rationale: "Describe why a blank scene belongs at the end of the project.",
      name: "Provide a scene name in 1–160 UTF-8 bytes.",
    },
  }, null, 2);
}

type AssistantPlanningSource = { source: ReturnType<typeof projectSourceFor>; rationale: string };
export type AssistantSceneProposal = AssistantPlanningSource & { kind: "new-scene"; name: string };
export type AssistantOrderProposal = AssistantPlanningSource & { kind: "scene-order"; sceneIds: string[] };
export type AssistantPlanningProposal = AssistantSceneProposal | AssistantOrderProposal;

export function assistantPlanningMatches(project: Project, proposal: AssistantPlanningProposal) {
  const expected = projectSourceFor(project);
  return Object.entries(expected).every(([key, value]) => proposal.source[key as keyof typeof expected] === value);
}

export function readAssistantPlanningProposal(raw: string, project: Project, target: AssistantPlanningTarget): AssistantPlanningProposal {
  const order = target === "scene-order";
  const proposal = readProposalRecord(raw, ["schema", "source", "rationale", order ? "scene_ids" : "name"]);
  if (proposal.schema !== "motionwright.assistant-" + target + "-proposal/1")
    throw new Error(order ? "Use a scene order proposal." : "Use a blank scene proposal.");
  const expected = projectSourceFor(project);
  const source = record(proposal.source, Object.keys(expected), "Source");
  if (Object.entries(expected).some(([key, value]) => source[key] !== value))
    throw new Error("This proposal belongs to a different project, branch or revision. Prepare a new request.");
  const { name, rationale } = proposal;
  if (typeof rationale !== "string" || !rationale.trim() || byteLength(rationale) > 4000)
    throw new Error("Enter a proposal reason of 1–4000 UTF-8 bytes.");
  const details = { source: expected, rationale: rationale.trim() };
  if (order) {
    const saved = project.scenes.map(scene => scene.id);
    const ids = proposal.scene_ids;
    const available = new Set(saved);
    if (saved.length < 2 || !Array.isArray(ids) || ids.length !== saved.length ||
        new Set(ids).size !== saved.length || !ids.every(id => typeof id === "string" && available.has(id))) {
      throw new Error("List every saved scene ID once.");
    }
    if (ids.every((id, index) => id === saved[index])) throw new Error("The scene order already matches the saved cut.");
    return { ...details, kind: "scene-order", sceneIds: ids };
  }
  if (typeof name !== "string" || !name.trim() || byteLength(name.trim()) > 160 || /[\r\n]/.test(name))
    throw new Error("Enter a scene name of 1–160 UTF-8 bytes on one line.");
  return { ...details, kind: "new-scene", name: name.trim() };
}

function readProposalRecord(raw: string, keys: readonly string[]) {
  if (byteLength(raw) > MAX_ASSISTANT_PROPOSAL_BYTES) throw new Error("The proposal exceeds 128 KiB.");
  let decoded: unknown;
  try { decoded = JSON.parse(raw); }
  catch { throw new Error("Use a complete proposal in valid JSON."); }
  return record(decoded, keys, "Proposal");
}

export type AssistantObjectiveProposal = {
  source: ReturnType<typeof sourceFor>;
  rationale: string;
  objective: string;
};

export function assistantObjectiveMatches(project: Project, scene: Scene, proposal: AssistantObjectiveProposal) {
  const expected = sourceFor(project, scene);
  return Object.entries(expected).every(([key, value]) => proposal.source[key as keyof typeof expected] === value);
}

export function reviewAssistantObjectiveAgain(project: Project, scene: Scene, proposal: AssistantObjectiveProposal): AssistantObjectiveProposal {
  const source = sourceFor(project, scene);
  const { revision, ...scope } = source;
  if (proposal.source.revision > revision ||
      Object.entries(scope).some(([key, value]) => proposal.source[key as keyof typeof scope] !== value)) {
    throw new Error("Select the project, branch and scene from the original proposal.");
  }
  if (proposal.objective.trim() === scene.objective) throw new Error("The objective already matches the saved scene.");
  return { ...proposal, source };
}

export function readAssistantObjectiveProposal(raw: string, project: Project, scene: Scene): AssistantObjectiveProposal {
  const proposal = readProposalRecord(raw, ["schema", "source", "rationale", "objective"]);
  if (proposal.schema !== "motionwright.assistant-objective-proposal/1") throw new Error("Use a scene objective proposal.");
  const expected = sourceFor(project, scene);
  const source = record(proposal.source, Object.keys(expected), "Source");
  if (Object.entries(expected).some(([key, value]) => source[key] !== value))
    throw new Error("This proposal belongs to a different project, branch, scene or revision. Prepare a new request.");
  const { rationale, objective } = proposal;
  if (typeof rationale !== "string" || !rationale.trim() || byteLength(rationale) > 4000)
    throw new Error("Enter a proposal reason of 1–4000 UTF-8 bytes.");
  if (typeof objective !== "string" || !objective.trim() || byteLength(objective) > 4000)
    throw new Error("Enter a scene objective of 1–4000 UTF-8 bytes.");
  if (objective.trim() === scene.objective) throw new Error("The objective already matches the saved scene.");
  return { source: expected, rationale: rationale.trim(), objective };
}

function readTransform(raw: unknown): CanvasTransform {
  const transform = record(raw, transformFields, "Transform");
  if (!transformFields.every(key => typeof transform[key] === "number" && Number.isFinite(transform[key]))) {
    throw new Error("Every transform field must be a finite number.");
  }
  const next = transform as unknown as CanvasTransform;
  if (next.width <= 0 || next.height <= 0 || next.opacity < 0 || next.opacity > 1) {
    throw new Error("Size must be positive and opacity must be between zero and one.");
  }
  return nodeTransform(next);
}

export function readAssistantProposal(raw: string, project: Project, scene: Scene, nodeId: string | null): ScopedChangeDraft {
  if (byteLength(raw) > MAX_ASSISTANT_PROPOSAL_BYTES) throw new Error("The proposal exceeds 128 KiB.");
  let decoded: unknown;
  try { decoded = JSON.parse(raw); }
  catch { throw new Error("Use a complete proposal in valid JSON."); }
  const proposal = record(decoded, ["schema", "source", "rationale", "edits"], "Proposal");
  if (proposal.schema !== "motionwright.assistant-proposal/1") throw new Error("Unsupported proposal schema.");
  const expected = sourceFor(project, scene);
  const source = record(proposal.source, Object.keys(expected), "Source");
  if (Object.entries(expected).some(([key, value]) => source[key] !== value)) {
    throw new Error("This proposal belongs to a different project, branch, scene or revision. Export the current context and request a new proposal.");
  }
  if (typeof proposal.rationale !== "string" || !proposal.rationale.trim() || byteLength(proposal.rationale) > 4000) {
    throw new Error("Enter a proposal reason of 1–4000 UTF-8 bytes.");
  }
  if (!Array.isArray(proposal.edits) || !proposal.edits.length || proposal.edits.length > 128) {
    throw new Error("A proposal must contain 1–128 edits.");
  }

  const base = createScopedDraft(project, scene);
  const nodes = new Map(scene.nodes.filter(node => nodeId === null || node.id === nodeId).map(node => [node.id, node]));
  const seen = new Set<string>();
  let draft = { ...base, rationale: proposal.rationale.trim() };
  for (const item of proposal.edits) {
    const edit = record(item, ["kind", "node_id", "text", "transform"], "Edit");
    const node = typeof edit.node_id === "string" ? nodes.get(edit.node_id) : undefined;
    if (!node) throw new Error("A proposed object is outside the selected scope.");
    if (edit.kind !== "text" && edit.kind !== "transform") throw new Error("Only text and transform edits are supported.");
    const key = JSON.stringify([node.id, edit.kind]);
    if (seen.has(key)) throw new Error("The proposal repeats a property of the same object.");
    seen.add(key);
    const editor = selectDraftNode(base, node).editor;
    if (edit.kind === "text") {
      if ("transform" in edit || typeof edit.text !== "string" || edit.text.length > 8000) {
        throw new Error("A text edit requires replacement text of at most 8000 characters.");
      }
      draft = queueDraftEdit({ ...draft, editor: { ...editor, kind: "text", text: edit.text } });
    } else {
      if ("text" in edit) throw new Error("Put text and transform changes in separate edits.");
      draft = queueDraftEdit({ ...draft, editor: { ...editor, kind: "transform", transform: readTransform(edit.transform) } });
    }
  }
  // Imported values belong to the queue. Removing an edit should not leave a second copy as unqueued text or geometry.
  const selected = selectDraftNode(base, nodes.get(draft.editor.nodeId));
  draft = { ...draft, editor: selected.editor };
  encodeScopedDraft(draft);
  return draft;
}

/* Board requests and proposals: the agent adds, edits, moves and removes draft frames, cards and arrows on the Board. */

export const BOARD_REQUEST_SCHEMA = "motionwright.assistant-board-request/1";
export const BOARD_PROPOSAL_SCHEMA = "motionwright.assistant-board-proposal/1";
export const MAX_BOARD_PROPOSAL_OPS = 64;
const MAX_BOARD_REF_BYTES = 64;
const MAX_BOARD_TEXT_CHARS = 4000;
const MAX_BOARD_NAME_CHARS = 160;
/** Ops a later version of the contract may allow: media and scenes of the film stay with the person. */
const LATER_BOARD_OPS = ["add_media", "link_frame", "add_scene", "set_position"];

/** What "Ask the Agent" hands to the agent, built by `readBoard`. */
export type AssistantBoardRead = { scope: "board" | "selection"; board: { frames: { id: string; items: { id: string }[] }[];
  loose: { id: string }[]; arrows: { id: string; from: string; to: string }[]; order: string[] | "unclear" } };

export function createAssistantBoardRequest(project: Project, boardRevision: number, intention: string, read: AssistantBoardRead) {
  return JSON.stringify({
    schema: BOARD_REQUEST_SCHEMA,
    source: { ...projectSourceFor(project), board_revision: boardRevision },
    intention,
    scope: read.scope,
    board: read.board,
    board_relation_meanings: BOARD_RELATION_MEANINGS,
    limits: { max_ops: MAX_BOARD_PROPOSAL_OPS, max_text_chars: MAX_BOARD_TEXT_CHARS, max_name_chars: MAX_BOARD_NAME_CHARS },
    response_contract: {
      schema: BOARD_PROPOSAL_SCHEMA,
      source: "Copy the source object exactly.",
      rationale: "Say in plain words what you change and why, or answer the question. 1–4000 UTF-8 bytes.",
      ops: "0–64 of add_frame { ref, name, after? }, add_item { ref, kind: note | text | beat, text, detail? (beats only), parent? }, "
        + "add_arrow { from, to, kind: then | same_scene | alternative, label }, set_text { id, text, detail? }, move_to_frame { id, frame }, "
        + "set_arrow { id, kind?, label? }, remove_item { id } and remove_arrow { id }. "
        + "If the person only asked a question, or nothing on the board should change, send no ops and put your answer in rationale. "
        + "You cannot change the film's scenes from here; if they ask for that, say so in your answer. "
        + "Use refs for what you add and ids from this request for what exists. "
        + "Never send ids, positions or sizes of your own. Arrows and parents name frames. Media with described: false has no description: do not infer it from the file name.",
    },
  }, null, 2);
}

export type AssistantBoardOp =
  | { op: "add_frame"; ref: string; name: string; after: string | null }
  | { op: "add_item"; ref: string; kind: "note" | "text" | "beat"; text: string; detail: string; parent: string | null }
  | { op: "add_arrow"; from: string; to: string; kind: "then" | "same_scene" | "alternative"; label: string }
  | { op: "set_text"; id: string; text: string; detail: string | null }
  | { op: "move_to_frame"; id: string; frame: string | null }
  | { op: "set_arrow"; id: string; kind: "then" | "same_scene" | "alternative" | null; label: string | null }
  | { op: "remove_item"; id: string }
  | { op: "remove_arrow"; id: string };
export type AssistantBoardEditOp = Extract<AssistantBoardOp, { op: "set_text" | "move_to_frame" | "set_arrow" | "remove_item" | "remove_arrow" }>;
export const isBoardEdit = (op: AssistantBoardOp): op is AssistantBoardEditOp => !op.op.startsWith("add_");
export type AssistantBoardProposal = {
  source: Record<string, unknown>; rationale: string; ops: AssistantBoardOp[];
  /** Arrows dropped on the live board because a frame they join was removed since. */
  skipped: number;
  /** Edits dropped on the live board because what they name was removed since. */
  gone: number;
};

/**
 * What a board proposal may name. From a request, every id must be one it
 * showed. On the live board (`live`), a frame removed since only loses its
 * anchor: the frame or card is placed as if none was named, and an arrow to it
 * is skipped.
 */
export type AssistantBoardTarget = {
  source: Record<string, unknown>; frameIds: ReadonlySet<string>; otherIds: ReadonlySet<string>; pairs: ReadonlySet<string>; live?: boolean;
  /** What each id is: frame, linked_frame, arrow, or a card kind. */
  kinds: ReadonlyMap<string, string>;
  /** The frame pair each arrow joins. */
  arrowPairs: ReadonlyMap<string, string>;
};

const pairKey = (a: string, b: string) => a < b ? a + "\u0000" + b : b + "\u0000" + a;

export function boardTargetFromRequest(request: Record<string, any>): AssistantBoardTarget {
  const board = request.board ?? {};
  const frames: any[] = Array.isArray(board.frames) ? board.frames : [];
  const ids = (list: unknown) => Array.isArray(list) ? list.map(entry => entry?.id).filter((id): id is string => typeof id === "string") : [];
  const kinds = new Map<string, string>();
  const cards = (list: unknown) => { if (Array.isArray(list)) for (const card of list) if (typeof card?.id === "string") kinds.set(card.id, typeof card.kind === "string" ? card.kind : "card"); };
  for (const frame of frames) {
    if (typeof frame?.id === "string") kinds.set(frame.id, frame.state === "linked" ? "linked_frame" : "frame");
    cards(frame?.items);
  }
  cards(board.loose);
  const arrowList: any[] = Array.isArray(board.arrows) ? board.arrows : [];
  const arrowPairs = new Map<string, string>();
  for (const arrow of arrowList) if (typeof arrow?.id === "string" && typeof arrow.from === "string" && typeof arrow.to === "string") {
    kinds.set(arrow.id, "arrow");
    arrowPairs.set(arrow.id, pairKey(arrow.from, arrow.to));
  }
  return {
    kinds, arrowPairs,
    source: request.source ?? {},
    frameIds: new Set(ids(frames)),
    otherIds: new Set([...ids(board.loose), ...ids(board.arrows), ...frames.flatMap(frame => ids(frame?.items))]),
    pairs: new Set((Array.isArray(board.arrows) ? board.arrows : []).filter((arrow: any) => typeof arrow?.from === "string" && typeof arrow?.to === "string")
      .map((arrow: any) => pairKey(arrow.from, arrow.to))),
  };
}

/** Text an agent wrote, as plain text: control characters go, line breaks stay where allowed. */
export function plainAgentText(text: string, oneLine: boolean): string {
  const cleaned = text.replace(oneLine ? /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g : /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, oneLine ? " " : "")
    .replace(/\r\n?/g, "\n");
  return oneLine ? cleaned.replace(/\s+/g, " ").trim() : cleaned.trim();
}

const chars = (text: string) => [...text].length;

/** Checks a board proposal by the bridge's rules; the bridge already refused anything else. */
export function readAssistantBoardProposal(raw: string, target: AssistantBoardTarget): AssistantBoardProposal {
  const proposal = readProposalRecord(raw, ["schema", "source", "rationale", "ops"]);
  if (proposal.schema !== BOARD_PROPOSAL_SCHEMA) throw new Error("Use schema " + BOARD_PROPOSAL_SCHEMA + " for this request.");
  const expected = target.source;
  const source = record(proposal.source, Object.keys(expected), "Source");
  const keys = target.live ? ["project_id", "generation", "branch_id"] : Object.keys(expected);
  if (keys.some(key => source[key] !== expected[key]))
    throw new Error("This proposal belongs to a different project, branch, scene or revision.");
  const { rationale } = proposal;
  if (typeof rationale !== "string" || !rationale.trim() || byteLength(rationale) > 4000)
    throw new Error("Enter a proposal reason of 1–4000 UTF-8 bytes.");
  const ops = proposal.ops;
  // No ops is an answer: the rationale says it, and the board stays as it is.
  if (!Array.isArray(ops) || ops.length > MAX_BOARD_PROPOSAL_OPS)
    throw new Error("A board proposal must contain 0–" + MAX_BOARD_PROPOSAL_OPS + " ops.");
  const known = new Set([...target.frameIds, ...target.otherIds]);
  const frameRefs = new Set<string>();
  const itemRefs = new Set<string>();
  const pairs = new Set(target.pairs);
  const read: AssistantBoardOp[] = [];
  let skipped = 0;
  let gone = 0;
  const removed = new Set<string>();
  const notRemoved = (name: string | null, label: string) => { if (name !== null && removed.has(name)) throw new Error(label + " is removed by an earlier op."); };
  /** An id from the request that an edit names; null on the live board when it has gone since. */
  const existing = (op: Record<string, unknown>): { id: string; kind: string } | null => {
    if (typeof op.id !== "string") throw new Error("Give the id of what to change, from the request.");
    const kind = target.kinds.get(op.id);
    if (kind === undefined) {
      if (target.live && !frameRefs.has(op.id) && !itemRefs.has(op.id)) return null;
      throw new Error("id names something that is not on the board you were given. Edits name ids from the request, never refs.");
    }
    if (removed.has(op.id)) throw new Error("id is removed by an earlier op.");
    return { id: op.id, kind };
  };
  const arrowKind = (value: unknown) => {
    if (value !== "then" && value !== "same_scene" && value !== "alternative") throw new Error("An arrow's kind is then, same_scene or alternative.");
    return value;
  };
  const arrowLabel = (value: unknown) => {
    if (typeof value !== "string" || chars(value) > MAX_BOARD_NAME_CHARS || /[\r\n]/.test(value))
      throw new Error("Give each arrow a label of up to " + MAX_BOARD_NAME_CHARS + " characters on one line, or an empty one.");
    return value;
  };
  /** A frame id or ref; null on the live board when that frame has gone since. */
  const frame = (value: unknown, label: string): string | null => {
    if (typeof value !== "string") throw new Error("Give " + label + " as a frame id or ref.");
    if (target.frameIds.has(value) || frameRefs.has(value)) return value;
    if (target.otherIds.has(value) || itemRefs.has(value)) throw new Error(label + " must be a frame. Arrows and parents join frames only.");
    if (target.live) return null;
    throw new Error(label + " names something that is not on the board you were given, and no earlier op adds it.");
  };
  const newRef = (op: Record<string, unknown>) => {
    const reference = op.ref;
    if (typeof reference !== "string" || !reference.trim() || byteLength(reference) > MAX_BOARD_REF_BYTES)
      throw new Error("Give each new frame or card a ref of 1–" + MAX_BOARD_REF_BYTES + " bytes.");
    if (known.has(reference)) throw new Error("A ref cannot reuse an id from the board. You never choose ids.");
    return reference;
  };
  for (const entry of ops) {
    const name = entry && typeof entry === "object" && typeof (entry as { op?: unknown }).op === "string" ? (entry as { op: string }).op : "";
    if (LATER_BOARD_OPS.includes(name)) throw new Error("This connection cannot do that yet.");
    if (name === "add_frame") {
      const op = record(entry, ["op", "ref", "name", "after"], "add_frame");
      const reference = newRef(op);
      const title = typeof op.name === "string" ? op.name : "";
      if (!title.trim() || chars(title) > MAX_BOARD_NAME_CHARS || /[\r\n]/.test(title))
        throw new Error("Give each frame a name of 1–" + MAX_BOARD_NAME_CHARS + " characters on one line.");
      const after = "after" in op ? frame(op.after, "after") : null;
      notRemoved(after, "after");
      if (itemRefs.has(reference) || frameRefs.has(reference)) throw new Error("Each ref may be used once.");
      frameRefs.add(reference);
      read.push({ op: "add_frame", ref: reference, name: plainAgentText(title, true), after });
    } else if (name === "add_item") {
      const op = record(entry, ["op", "ref", "kind", "text", "detail", "parent"], "add_item");
      const reference = newRef(op);
      const kind = op.kind;
      if (kind !== "note" && kind !== "text" && kind !== "beat") throw new Error("A board proposal can add notes, text and beats.");
      if (typeof op.text !== "string" || !op.text.trim() || chars(op.text) > MAX_BOARD_TEXT_CHARS)
        throw new Error("Give each card text of 1–4000 characters.");
      let detail = "";
      if ("detail" in op) {
        if (kind !== "beat") throw new Error("Only beats have detail.");
        if (typeof op.detail !== "string" || chars(op.detail) > MAX_BOARD_TEXT_CHARS) throw new Error("Keep a beat's detail to 4000 characters.");
        detail = plainAgentText(op.detail, false);
      }
      const parent = "parent" in op ? frame(op.parent, "parent") : null;
      notRemoved(parent, "parent");
      if (frameRefs.has(reference) || itemRefs.has(reference)) throw new Error("Each ref may be used once.");
      itemRefs.add(reference);
      read.push({ op: "add_item", ref: reference, kind, text: plainAgentText(op.text, kind === "beat"), detail, parent });
    } else if (name === "add_arrow") {
      const op = record(entry, ["op", "from", "to", "kind", "label"], "add_arrow");
      const from = frame(op.from, "from");
      const to = frame(op.to, "to");
      if (from !== null && from === to) throw new Error("An arrow joins two different frames.");
      notRemoved(from, "from");
      notRemoved(to, "to");
      const kind = arrowKind(op.kind);
      const label = arrowLabel(op.label);
      if (from === null || to === null) { skipped += 1; continue; }
      const key = pairKey(from, to);
      if (pairs.has(key)) {
        if (target.live && target.pairs.has(key)) { skipped += 1; continue; }
        throw new Error("Two frames are joined by one arrow at most.");
      }
      pairs.add(key);
      read.push({ op: "add_arrow", from, to, kind, label: plainAgentText(label, true) });
    } else if (name === "set_text") {
      const op = record(entry, ["op", "id", "text", "detail"], "set_text");
      const named = existing(op);
      const kind = named?.kind;
      const text = typeof op.text === "string" ? op.text : "";
      if (kind === "frame" || kind === "linked_frame") {
        if (!text.trim() || chars(text) > MAX_BOARD_NAME_CHARS || /[\r\n]/.test(text))
          throw new Error("Give each frame a name of 1–" + MAX_BOARD_NAME_CHARS + " characters on one line.");
      } else if (kind === "note" || kind === "text" || kind === "beat" || kind === undefined) {
        if (!text.trim() || chars(text) > MAX_BOARD_TEXT_CHARS) throw new Error("Give each card text of 1–4000 characters.");
      } else if (kind === "arrow") throw new Error("Use set_arrow to change an arrow.");
      else throw new Error("Media keeps the words the person gave it. Edit notes, text, beats and frame names.");
      let detail: string | null = null;
      if ("detail" in op) {
        if (kind !== "beat" && kind !== undefined) throw new Error("Only beats have detail.");
        if (typeof op.detail !== "string" || chars(op.detail) > MAX_BOARD_TEXT_CHARS) throw new Error("Keep a beat's detail to 4000 characters.");
        detail = plainAgentText(op.detail, false);
      }
      if (!named) { gone += 1; continue; }
      read.push({ op: "set_text", id: named.id, text: plainAgentText(text, kind !== "note" && kind !== "text" && kind !== "beat" ? true : kind === "beat"), detail });
    } else if (name === "move_to_frame") {
      const op = record(entry, ["op", "id", "frame"], "move_to_frame");
      if (!("frame" in op)) throw new Error("Give frame as a frame id or ref, or null.");
      const named = existing(op);
      if (named && (named.kind === "frame" || named.kind === "linked_frame" || named.kind === "arrow"))
        throw new Error("move_to_frame moves a card. Frames and arrows stay where they are.");
      const into = op.frame === null ? null : frame(op.frame, "frame");
      if (into !== null && removed.has(into)) throw new Error("frame is removed by an earlier op.");
      if (!named || (op.frame !== null && into === null)) { gone += 1; continue; }
      read.push({ op: "move_to_frame", id: named.id, frame: into });
    } else if (name === "set_arrow") {
      const op = record(entry, ["op", "id", "kind", "label"], "set_arrow");
      const named = existing(op);
      if (named && named.kind !== "arrow") throw new Error("set_arrow changes an arrow.");
      if (!("kind" in op) && !("label" in op)) throw new Error("Give set_arrow a kind, a label or both.");
      const kind = "kind" in op ? arrowKind(op.kind) : null;
      const label = "label" in op ? plainAgentText(arrowLabel(op.label), true) : null;
      if (!named) { gone += 1; continue; }
      read.push({ op: "set_arrow", id: named.id, kind, label });
    } else if (name === "remove_item") {
      const op = record(entry, ["op", "id"], "remove_item");
      const named = existing(op);
      if (named?.kind === "arrow") throw new Error("Use remove_arrow to remove an arrow.");
      if (named?.kind === "linked_frame") throw new Error("A frame linked to a scene of the film stays. Remove its cards, or suggest the change in your rationale.");
      if (!named) { gone += 1; continue; }
      removed.add(named.id);
      read.push({ op: "remove_item", id: named.id });
    } else if (name === "remove_arrow") {
      const op = record(entry, ["op", "id"], "remove_arrow");
      const named = existing(op);
      if (named && named.kind !== "arrow") throw new Error("remove_arrow removes an arrow.");
      if (!named) { gone += 1; continue; }
      const pair = target.arrowPairs.get(named.id);
      if (pair) pairs.delete(pair);
      removed.add(named.id);
      read.push({ op: "remove_arrow", id: named.id });
    } else {
      throw new Error("Use add_frame, add_item, add_arrow, set_text, move_to_frame, set_arrow, remove_item or remove_arrow in a board proposal.");
    }
  }
  return { source: source as Record<string, unknown>, rationale: rationale.trim(), ops: read, skipped, gone };
}
