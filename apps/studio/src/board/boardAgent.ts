import { MAX_ASSISTANT_BOARD_RELATIONS, type AssistantBoardReference, type AssistantBoardRelation } from "../assistantExchange";
import type { Asset } from "../types";
import { frameState, sceneIndex, type BoardScene } from "./boardScenes";
import type { BoardItem, PlanningBoardDocument } from "./planningBoardContract";


const KIND_WORDS: Record<BoardItem["kind"], string> = {
  image: "Image", video: "Video", audio: "Audio", note: "Note", text: "Text", shape: "Shape", scene_frame: "Scene", beat: "Beat",
};

function clip(text: string, max = 48): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? flat.slice(0, max - 1).trimEnd() + "…" : flat;
}

/** The selected board items as Agent context, in board order, each with the project scene it belongs to. */
export function boardReferences(doc: Pick<PlanningBoardDocument, "items">, ids: Iterable<string>, projectScenes: readonly BoardScene[],
  assets: readonly Asset[]): AssistantBoardReference[] {
  const wanted = new Set(ids);
  const scenes = sceneIndex(projectScenes);
  const byId = new Map(doc.items.map(item => [item.id, item]));
  const sceneOf = (frame: BoardItem | undefined): string | null => {
    if (!frame || frame.kind !== "scene_frame") return null;
    const state = frameState(frame, scenes);
    return state.state === "linked" ? frame.scene_id : null;
  };
  return doc.items.filter(item => wanted.has(item.id)).sort((a, b) => a.seq - b.seq).map(item => {
    const asset = item.asset_id ? assets.find(candidate => candidate.id === item.asset_id) : undefined;
    let label: string;
    if (item.kind === "scene_frame") {
      const state = frameState(item, scenes);
      label = state.state === "linked" ? "Scene " + state.number + ": " + clip(state.sceneName || item.text || "Untitled scene", 40)
        : (state.state === "draft" ? "Draft: " : "Scene: ") + clip(item.text || "Untitled scene", 40);
    } else {
      label = KIND_WORDS[item.kind] + ": " + clip(item.text || asset?.name || "Empty", 40);
    }
    return {
      id: item.id, kind: item.kind, label, text: item.text, detail: item.detail,
      scene_id: item.kind === "scene_frame" ? sceneOf(item) : sceneOf(item.parent ? byId.get(item.parent) : undefined),
      asset_id: asset ? asset.id : null,
    };
  });
}

/** What the anchored composer asks, by what it is about. */
export function askPlaceholder(references: readonly AssistantBoardReference[]): string {
  if (references.length === 1 && references[0].kind === "scene_frame") return "What should this scene do?";
  if (references.length === 1) return "Ask about this item";
  return "Ask about these " + references.length + " items";
}

/**
 * The relations around the attached items: every arrow with at least one end
 * on an attached frame, or on the frame an attached card sits in. The other
 * end travels as a short reference. Both ends attached come first; at most 24.
 */
export function boardRelations(doc: Pick<PlanningBoardDocument, "items" | "arrows">, ids: Iterable<string>, projectScenes: readonly BoardScene[],
  assets: readonly Asset[]): AssistantBoardRelation[] {
  const byId = new Map(doc.items.map(item => [item.id, item]));
  const anchorsOf = new Map<string, string[]>();
  for (const id of ids) {
    const item = byId.get(id);
    const frame = item?.kind === "scene_frame" ? item.id : item?.parent;
    if (!item || !frame) continue;
    anchorsOf.set(frame, [...(anchorsOf.get(frame) ?? []), id]);
  }
  const end = (id: string) => {
    const reference = boardReferences(doc, [id], projectScenes, assets)[0];
    return { id, label: reference?.label ?? "A removed frame", scene_id: reference?.scene_id ?? null };
  };
  const found = doc.arrows.filter(arrow => anchorsOf.has(arrow.from) || anchorsOf.has(arrow.to)).map(arrow => ({
    both: anchorsOf.has(arrow.from) && anchorsOf.has(arrow.to),
    relation: {
      kind: arrow.kind, note: arrow.label, from: end(arrow.from), to: end(arrow.to),
      anchors: [...(anchorsOf.get(arrow.from) ?? []), ...(anchorsOf.get(arrow.to) ?? [])],
    },
  }));
  return [...found.filter(entry => entry.both), ...found.filter(entry => !entry.both)]
    .slice(0, MAX_ASSISTANT_BOARD_RELATIONS).map(entry => entry.relation);
}
