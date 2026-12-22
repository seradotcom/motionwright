import { briefFor, byteLength, exchangeReferences, projectSourceFor, record, type AssistantReference,
  type AssistantRequestContext } from "../assistantExchange";
import { freeSceneOf, type FreeSceneEdit } from "../freeScene/freeScene";
import { seconds, type Project, type Scene } from "../types";
import guide from "./scene-code-guide.md?raw";

/** Asking for scenes written as code, and reading the answer. */
export const SCENE_CODE_REQUEST_SCHEMA = "motionwright.assistant-scene-code-request/1";
export const SCENE_CODE_PROPOSAL_SCHEMA = "motionwright.assistant-scene-code-proposal/1";
export const MAX_SCENE_CODE_PROPOSAL_BYTES = 8 * 1024 * 1024;

/** What the person asked to leave alone. Without limits the Agent is free. */
export interface SceneLimits {
  /** The only scenes that may change. */
  scenes?: string[];
  /** Scenes that keep how long they last. */
  fixed_seconds?: string[];
  new_scenes: "any" | "end" | "none";
}
export type KeepAsIs = "voice" | "length";
/** A part of the answer the app leaves out, and why. */
export interface RefusedScene { name: string; why: string }
export interface SceneCodeProposal { rationale: string; scenes: FreeSceneEdit[]; refused: RefusedScene[] }

/** `sceneIds` is where the Agent may work: some scenes, or null for the whole film. */
export function sceneLimits(project: Project, sceneIds: readonly string[] | null, keep: readonly KeepAsIs[]): SceneLimits | undefined {
  if (sceneIds === null && !keep.length) return undefined;
  const track = project.audio.active_voice_track_id;
  const voiceEnd = keep.includes("voice") && track ? Math.max(0, ...project.audio.transcript
    .filter(segment => segment.voice_track_id === track).map(segment => seconds(segment.end))) : 0;
  const fixed = project.scenes.filter(scene => keep.includes("length") || seconds(scene.start) < voiceEnd).map(scene => scene.id);
  return {
    ...(sceneIds ? { scenes: [...sceneIds] } : {}),
    ...(fixed.length ? { fixed_seconds: fixed } : {}),
    new_scenes: sceneIds || keep.includes("length") ? "none" : voiceEnd ? "end" : "any",
  };
}

/** Why the app leaves this part out, or null when it may be applied. */
function outside(project: Project, edit: FreeSceneEdit, limits: SceneLimits | undefined): RefusedScene | null {
  const name = edit.new?.name ?? project.scenes.find(scene => scene.id === edit.scene_id)?.name ?? "Scene";
  const locked = project.locks.some(lock => lock.resource === "scene:" + edit.scene_id
    && ["content", "position", "style", "timing", "renderer"].includes(lock.kind));
  if (locked) return { name, why: "You locked this scene." };
  if (!limits) return null;
  if (edit.new) return limits.new_scenes === "none" ? { name, why: "You asked for no new scenes." }
    : limits.new_scenes === "end" && edit.new.after !== undefined ? { name, why: "It would move the voice of the scenes after it." } : null;
  if (limits.scenes && !limits.scenes.includes(edit.scene_id!)) return { name, why: "You did not ask to change this scene." };
  if (edit.seconds !== undefined && limits.fixed_seconds?.includes(edit.scene_id!)) return { name, why: "You asked to keep its length." };
  return null;
}

const rounded = (value: number) => Math.round(value * 1000) / 1000;

/** Phrases of the current voice heard during a scene, from its own start. */
function spokenIn(project: Project, scene: Scene) {
  const start = seconds(scene.start), length = seconds(scene.duration), track = project.audio.active_voice_track_id;
  if (!track) return [];
  return project.audio.transcript.filter(segment => segment.voice_track_id === track)
    .map(segment => ({ start: rounded(seconds(segment.start) - start), end: rounded(seconds(segment.end) - start), text: segment.text }))
    .filter(phrase => phrase.start < length && phrase.end > 0);
}

function describe(project: Project, scene: Scene) {
  const free = freeSceneOf(project, scene.id), spoken = spokenIn(project, scene);
  return {
    id: scene.id, name: scene.name, objective: scene.objective,
    start_seconds: rounded(seconds(scene.start)), seconds: rounded(seconds(scene.duration)),
    ...(spoken.length ? { spoken } : {}),
    ...(scene.nodes.length ? { objects: scene.nodes.map(node => ({ name: node.name, kind: node.kind, ...(node.text ? { text: node.text } : {}) })) } : {}),
    ...(free ? { code: { ...free.current.source, version: free.current.number, note: free.current.note,
      values: free.values ?? {}, adjustments: free.adjustments ?? [] } } : {}),
  };
}

/** Stage size: the short side is always 1080, whatever the format records. */
function stage(width: number, height: number) {
  const even = (value: number) => Math.round(value * 1080 / Math.min(width, height) / 2) * 2;
  return { width: even(width), height: even(height) };
}

/** `sceneIds` asks for those scenes; null means the whole film can change. */
export function createSceneCodeRequest(project: Project, sceneIds: readonly string[] | null, playhead: number, intention: string,
  references: readonly AssistantReference[] = [], attachments: AssistantRequestContext = {}, keep: readonly KeepAsIs[] = []) {
  const scenes = sceneIds === null ? project.scenes : project.scenes.filter(scene => sceneIds.includes(scene.id));
  if (sceneIds !== null && !scenes.length) throw new Error("Choose a saved scene.");
  const limits = sceneLimits(project, sceneIds, keep);
  const { resolved, frameAnnotations, brandProfile, assetReferences, boardItems, boardRelations } = exchangeReferences(project, references, attachments);
  const { palette, fonts } = project.visual_language;
  return JSON.stringify({
    schema: SCENE_CODE_REQUEST_SCHEMA,
    source: projectSourceFor(project),
    intention,
    playhead_seconds: playhead,
    ...(limits ? { limits } : {}),
    ...briefFor(project),
    film: {
      formats: project.deliverables.map(profile => ({
        name: profile.name, ...stage(profile.width, profile.height), fps: rounded(seconds(profile.frame_rate)),
        captions_on_picture: Boolean(profile.captions && profile.burn_in_captions),
      })),
      seconds: rounded(project.scenes.reduce((total, scene) => total + seconds(scene.duration), 0)),
    },
    ...(palette.length ? { palette } : {}),
    ...(fonts.length ? { fonts: fonts.map(font => font.family) } : {}),
    scenes: scenes.map(scene => describe(project, scene)),
    ...(resolved.length ? { references: resolved } : {}),
    ...(frameAnnotations.length ? { frame_annotations: frameAnnotations } : {}),
    ...(brandProfile ? { brand_profile: brandProfile } : {}),
    ...(assetReferences.length ? { asset_references: assetReferences } : {}),
    ...(boardItems.length ? { board_items: boardItems } : {}),
    ...(boardRelations.length ? { board_relations: boardRelations } : {}),
    response_contract: {
      schema: SCENE_CODE_PROPOSAL_SCHEMA,
      source: "Copy the source object exactly.",
      rationale: "Say in plain words what the person will see. 1–4000 UTF-8 bytes.",
      scenes: "A list of { scene_id, version, seconds?, note, code } for scenes in this request, and { new: { name, objective?, ref?, after? }, seconds, note, code } for new ones. "
        + "Send the whole film or only the scenes that change. "
        + "version is the code.version you read; leave it out when the scene has no code. after is a scene id, the ref of an earlier new scene, or start. "
        + "note names the version in words the person understands. "
        + "code has files [{ path, text }] with whole files, edits [{ path, find, replace }] where find appears exactly once, remove_files, assets, parts and controls. "
        + "What you leave out stays as it is.",
      ...(limits ? { limits: "Stay inside limits: scenes lists the only scenes that may change, fixed_seconds the ones that keep their length, and new_scenes says where new ones may go. The app leaves out anything outside." } : {}),
      adjustments: "code.adjustments and code.values are changes the person made by hand. They stay on top of your code, so do not write them into it. If you must remove an element they adjusted, say so in rationale.",
    },
    guide,
  }, null, 2);
}

const editFields = ["scene_id", "version", "new", "seconds", "note", "code"];
const codeFields = ["engine", "files", "edits", "remove_files", "assets", "parts", "controls"];

/**
 * Reads who the answer is for and which scenes it names. The code itself is
 * checked by the app when the scenes open, before anything can be applied.
 */
export function readSceneCodeProposal(raw: string, project: Project, limits?: SceneLimits): SceneCodeProposal {
  if (byteLength(raw) > MAX_SCENE_CODE_PROPOSAL_BYTES) throw new Error("The proposal is larger than 8 MiB.");
  let decoded: unknown;
  try { decoded = JSON.parse(raw); }
  catch { throw new Error("Use a complete proposal in valid JSON."); }
  const proposal = record(decoded, ["schema", "source", "rationale", "scenes"], "Proposal");
  if (proposal.schema !== SCENE_CODE_PROPOSAL_SCHEMA) throw new Error("Use a proposal with scenes.");
  const expected = projectSourceFor(project), source = record(proposal.source, Object.keys(expected), "Source");
  // Each scene names the version it was written on, so later changes elsewhere do not matter.
  if (source.project_id !== expected.project_id || source.generation !== expected.generation || source.branch_id !== expected.branch_id)
    throw new Error("This proposal belongs to a different project or branch.");
  const { rationale, scenes } = proposal;
  if (typeof rationale !== "string" || !rationale.trim() || byteLength(rationale) > 4000)
    throw new Error("Enter a proposal reason of 1–4000 UTF-8 bytes.");
  if (!Array.isArray(scenes) || !scenes.length) throw new Error("Write at least one scene.");
  for (const item of scenes) {
    const edit = record(item, editFields, "Scene");
    record(edit.code, codeFields, "Code");
    if (edit.new !== undefined) {
      if (typeof record(edit.new, ["name", "objective", "ref", "after"], "New scene").name !== "string") throw new Error("Name the new scene.");
      continue;
    }
    const scene = project.scenes.find(saved => saved.id === edit.scene_id);
    if (!scene) throw new Error("One of the scenes is not in the request or in the project any more.");
    const current = freeSceneOf(project, scene.id)?.current.number;
    if (edit.version !== current) throw new Error(scene.name + " changed: this is no longer the version the proposal was written on.");
  }
  const edits = scenes as FreeSceneEdit[], refused = edits.map(edit => outside(project, edit, limits));
  const left = new Set(edits.filter((_, index) => refused[index]).flatMap(edit => edit.new?.ref ? [edit.new.ref] : []));
  return {
    rationale: rationale.trim(), refused: refused.filter(item => item !== null),
    // A new scene placed after one that is left out goes to the end instead.
    scenes: edits.filter((_, index) => !refused[index]).map(edit => edit.new?.after && left.has(edit.new.after)
      ? { ...edit, new: { ...edit.new, after: undefined } } : edit),
  };
}
