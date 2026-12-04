import type { Beat, CanvasNode, ModelRequestDraft, ModelRequestPreflight, Project } from "./types";

const schema = "motionwright-model-preflight/1";
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const optionalText = (value: unknown): boolean => value === null || typeof value === "string";
const digest = (value: unknown): boolean => typeof value === "string" && /^[0-9a-f]{64}$/i.test(value);

function sameScope(value: unknown, expected: readonly string[]): boolean {
  return Array.isArray(value) && value.length === expected.length
    && new Set(value).size === expected.length
    && value.every(item => typeof item === "string" && expected.includes(item));
}

type SceneModelSubject =
  | { kind: "object"; sceneId: string; node: CanvasNode }
  | { kind: "beat"; sceneId: string; beat: Beat };

/** Match the native resource names without offering IDs whose owners are ambiguous. */
export function savedSceneModelSubjects(project: Project): Map<string, SceneModelSubject | null> {
  const subjects = new Map<string, SceneModelSubject | null>();
  const add = (ref: string, subject: SceneModelSubject) => {
    subjects.set(ref, subjects.has(ref) ? null : subject);
  };
  // Native resolves the beat alias against Narrative before scanning scenes.
  for (const beat of project.narrative.beats) subjects.set("beat:" + beat.id, null);
  for (const scene of project.scenes) {
    for (const node of scene.nodes) add("node:" + node.id, { kind: "object", sceneId: scene.id, node });
    for (const beat of scene.beats) add("beat:" + beat.id, { kind: "beat", sceneId: scene.id, beat });
  }
  return subjects;
}

/** Qualify the desktop read against the exact input before displaying any disclosed row. */
export function readModelRequestPreflight(
  value: unknown, project: Pick<Project, "id" | "generation" | "revision">, draft: ModelRequestDraft,
): ModelRequestPreflight {
  const mismatch = () => new Error("The preflight does not match the exact local request. Inspect it again.");
  if (!record(value)) throw mismatch();
  if (value.project_id !== project.id || value.generation !== project.generation || value.base_revision !== project.revision) {
    throw new Error("The preflight belongs to a different project snapshot. Refresh the project and inspect again.");
  }
  const sourceClasses = draft.data_classes.filter(dataClass => dataClass !== "metadata");
  const budget = value.budget;
  if (Object.keys(value).length !== 18 || value.schema !== schema || value.provider_kind !== draft.provider_kind
    || value.provider !== draft.provider || value.model !== draft.model
    || !sameScope(value.resource_refs, draft.resource_refs) || !sameScope(value.data_classes, draft.data_classes)
    || !sameScope(value.source_data_classes, sourceClasses)
    || !record(budget) || Object.keys(budget).length !== 3
    || budget.max_calls !== draft.budget.max_calls || budget.max_tokens !== draft.budget.max_tokens
    || budget.max_cost_microunits !== draft.budget.max_cost_microunits
    || value.explicit_source_consent_required !== (draft.provider_kind === "remote" && sourceClasses.length > 0)
    || value.fallback_provider !== null || value.studio_network_dispatch_supported !== false
    || value.network_dispatched !== false || !digest(value.fingerprint_sha256)) throw mismatch();

  const roster = new Set(draft.resource_refs.flatMap(resourceRef =>
    draft.data_classes.map(dataClass => JSON.stringify([resourceRef, dataClass]))));
  if (!Array.isArray(value.disclosures) || value.disclosures.length !== roster.size) throw mismatch();
  let total = 0;
  for (const row of value.disclosures) {
    if (!record(row) || Object.keys(row).length !== 9
      || typeof row.resource_ref !== "string" || typeof row.data_class !== "string"
      || !roster.delete(JSON.stringify([row.resource_ref, row.data_class]))
      || typeof row.label !== "string" || !optionalText(row.media_type) || !optionalText(row.preview)
      || typeof row.preview_truncated !== "boolean" || row.untrusted_data !== true
      || (row.content_sha256 !== null && !digest(row.content_sha256))
      || typeof row.estimated_bytes !== "number" || !Number.isSafeInteger(row.estimated_bytes)
      || row.estimated_bytes < 0) throw mismatch();
    total += row.estimated_bytes;
  }
  if (!Number.isSafeInteger(total) || total !== value.estimated_total_bytes) throw mismatch();
  return value as unknown as ModelRequestPreflight;
}
