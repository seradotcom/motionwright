import { canvasInlineTextIssue, parseCanvasTextRuns } from "./canvasInlineText";
import { assertDeliveryProfileUnlocked } from "./deliveryFamily";
import type { CreativePatchRecord } from "./creativeUndo";
import { recipeVoiceCutBinding, validateDeliveryRecipe, type DeliveryRecipe } from "./deliveryRecipe";
import { requireCurrentVoiceCut } from "./voiceCut";
import type { ComponentDistillationProposal, DistilledComponentInstance } from "./componentDistillation";
import type { ProductStageInstance } from "./productStage";
import type { CameraReframe } from "./cameraReframe";
import type { StageCaptureCard } from "./stageCapture";
import type { CaptureBoard } from "./captureBoard";
import type { CaptureSourceRecord } from "./captureSource";
import type { CreativeEvaluatorBundle, CreativeEvaluationReport } from "./creativeEvaluator";
import type { IdentityOriginRecord, IdentityRevocation } from "./identityOrigin";
import type { ProceduralFieldInstance } from "./proceduralField";
import { applyProceduralChange } from "./proceduralField";
import type { BrandProfile, BrandException, TasteProfile, CreativeDecision } from "./brandGovernance";
import type { MeasuredTable, MeasuredBinding, MeasuredDataImpact } from "./measuredData";
import type { CanvasKeyframe, CanvasNode, CanvasTransform, Change, NodeProperty, NodeStyle, Project, RationalTime,
  CameraState, SceneBoundary, SceneBoundaryAppearance, SceneBoundaryArchetype, SceneBoundaryAuthoringContext,
  SceneBoundaryContextRequest, SceneBoundaryDefinition, SceneBoundaryEndpoint, SceneBoundaryFilmOptions,
  SceneBoundaryInput, SceneBoundaryNarrativeRole, SceneBoundaryPredecessorContext, SceneBoundarySource } from "./types";
import { rationalSeconds, seconds } from "./types";

export type HeroLayout = "product_hero_reveal" | "split_explanation" | "metric_evidence" | "step_sequence" | "contrast_comparison" | "editorial_quote" | "typography_focus" | "typography_contrast";
export interface HeroConfig {
  /** Optional for legacy format-2 projects. Rust defaults absent layouts to ProductHeroReveal. */
  layout?: HeroLayout;
  eyebrow: string; headline: string; body: string; wordmark: string;
  foreground: string; accent: string; motion: boolean;
}
export const PRODUCT_HERO_DEFINITIONS = [
  { version: 1, label: "Version 1 · Original heading scale", headingScale: 1 },
  { version: 2, label: "Version 2 · Compact headings", headingScale: 0.92 },
] as const;
export type ProductHeroVersion = typeof PRODUCT_HERO_DEFINITIONS[number]["version"];

export interface ProductHeroInstance {
  id: string; scene_id: string; component_version: number;
  config: HeroConfig; baseline: CanvasNode[];
}
export type NarrativeEvidenceKind = "graphic_study" | "real_capture" | "licensed_footage" | "synthetic_labeled";
export type ProductionClock = { kind: "timeline" } | { kind: "voice"; voice_track_id: string } | { kind: "music"; asset_id: string; beats: RationalTime[] };
export interface PlannedShot { scene_id: string; purpose: string; claim_ids: string[]; asset_ids: string[]; evidence_kind: NarrativeEvidenceKind; }
export type ReferenceUseBasis = "owner_original" | "permission_confirmed";
export interface ReferenceAnalysis {
  asset_id: string;
  source_sha256: string;
  permission_basis: ReferenceUseBasis | null;
  permission_note: string;
  hierarchy: string;
  framing: string;
  transition: string | null;
  rhythm: string | null;
  constraint: string;
}
export const MAX_REFERENCE_ANALYSES = 16;

export function isReferenceAnalysisAsset(
  asset: Project["assets"][number],
): asset is Project["assets"][number] & { content_sha256: string } {
  return /^[0-9a-f]{64}$/.test(asset.content_sha256 ?? "")
    && (asset.media_type.startsWith("image/") || asset.media_type.startsWith("video/"));
}

export interface AudiencePreferences {
  terminology: "plain" | "mixed" | "technical";
  information_density: "low" | "medium" | "high";
}

export function validAudiencePreferences(value: unknown): value is AudiencePreferences {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 2) return false;
  const { terminology, information_density } = value as Record<string, unknown>;
  return Object.hasOwn(value, "terminology") && Object.hasOwn(value, "information_density")
    && (terminology === "plain" || terminology === "mixed" || terminology === "technical")
    && (information_density === "low" || information_density === "medium" || information_density === "high");
}

export interface ProductionPlan {
  objective: string; audience: string; concept: string; reference_constraints: string[]; exclusions: string[];
  audience_preferences?: AudiencePreferences;
  reference_analyses?: ReferenceAnalysis[];
  shots: PlannedShot[]; clock: ProductionClock;
  approval: { reviewer: string; note: string; content_sha256: string } | null;
}
export type Fidelity = "native" | "translated" | "baked" | "approximate" | "unavailable";
export interface FidelityReport {
  renderer: string; renderer_version: string; visual: Fidelity; temporal: Fidelity;
  structural: Fidelity; editable: Fidelity; losses: string[]; evidence_sha256: string | null;
}
export interface NativePropertyFidelity {
  /** Author-declared semantic source property, never a verified provider edit. */
  path: string;
  fidelity: Fidelity;
  loss_note: string | null;
}
export interface NativeCapsule {
  id: string; scene_id: string; source_asset_id: string; source_sha256: string; label: string;
  fidelity: FidelityReport; editable_parameters: string[]; native_editor_hint: string;
  /** Absent on older capsules; empty reports serialize without changing source. */
  property_fidelity?: NativePropertyFidelity[];
}
export interface NarrationTakeLock {
  voice_track_id:string;voice_asset_id:string;voice_asset_sha256:string;source_content_sha256:string;
  source_project_revision:number;recorded_reviewer:string;recorded_reason:string;
  reviewer_identity_authenticated:false;media_bytes_independently_decoded:false;
  artistic_quality_approved:false;publication_approved:false;
}
import type { SemanticGraph } from "./semanticGraph";

/** Existing saved Rust source-bound font-copy declarations, not independently certified rights. */
export interface FontPortableCopyDeclaration {
  version: number; asset_id: string; content_sha256: string;
  permission: "allowed" | "prohibited"; origin: string; license: string; note?: string | null;
}
export interface ProductionDesign { scene_boundaries?: SceneBoundary[]; semantic_graphs?: SemanticGraph[]; delivery_recipes?: Record<string, DeliveryRecipe>; narration_take_lock?: NarrationTakeLock|null; plan: ProductionPlan | null; heroes: ProductHeroInstance[]; capsules: NativeCapsule[]; patches?: CreativePatchRecord[]; brand_profile?: BrandProfile | null; font_portable_copies?: FontPortableCopyDeclaration[]; taste_profile?: TasteProfile | null; brand_exceptions?: BrandException[]; project_decisions?: CreativeDecision[]; stages?: ProductStageInstance[]; captures?: CaptureSourceRecord[]; capture_claim_bindings?: Record<string, Project["brief"]["claims"][number]>; procedural_fields?: ProceduralFieldInstance[]; measured_tables?: MeasuredTable[]; measured_bindings?: MeasuredBinding[]; last_measured_impact?: MeasuredDataImpact | null; camera_reframes?: CameraReframe[]; evaluator_bundles?: CreativeEvaluatorBundle[]; evaluation_reports?: CreativeEvaluationReport[]; identity_origins?: IdentityOriginRecord[]; identity_revocations?: IdentityRevocation[]; stage_capture_cards?: StageCaptureCard[]; capture_boards?: CaptureBoard[]; distillations?: ComponentDistillationProposal[]; distillation_instances?: DistilledComponentInstance[]; }
export type ScopedCanvasEdit =
  | { kind: "text"; node_id: string; text: string }
  | { kind: "style"; node_id: string; style: NodeStyle }
  | { kind: "transform"; node_id: string; transform: CanvasTransform }
  | { kind: "keyframe"; node_id: string; keyframe: CanvasKeyframe }
  | { kind: "motion"; node_id: string; keyframes: CanvasKeyframe[] };
export interface CreativePatch { scene_id: string; base_revision: number; rationale: string; edits: ScopedCanvasEdit[]; }
export type ProductionDesignChange = Extract<Change, { type: "upsert_product_hero" | "upsert_versioned_product_hero" | "detach_product_hero" | "set_production_plan" | "set_delivery_recipe" | "upsert_native_capsule" | "relink_native_capsule_source" | "apply_creative_patch" | "upsert_procedural_field" | "detach_procedural_field" }>;

export function validateNativePropertyFidelity(properties: NativePropertyFidelity[]) {
  if (properties.length > 64) throw new Error("At most 64 native property classifications are permitted.");
  const seen = new Set<string>();
  for (const entry of properties) {
    const parts = entry.path.split(".");
    if (new TextEncoder().encode(entry.path).length > 128 || parts.length > 5 ||
        parts.some(part => !/^[A-Za-z][A-Za-z0-9_]*$/.test(part) ||
          ["__proto__", "constructor", "prototype"].includes(part))) {
      throw new Error("Native source property path is invalid.");
    }
    if (seen.has(entry.path)) throw new Error("Duplicate native property classification.");
    seen.add(entry.path);
    if (!["native", "translated", "baked", "approximate", "unavailable"].includes(entry.fidelity)) {
      throw new Error("Unknown native property fidelity.");
    }
    if (entry.loss_note !== null) textBudget(entry.loss_note, 500, "property loss note");
    if (["baked", "approximate", "unavailable"].includes(entry.fidelity) &&
        entry.loss_note === null) {
      throw new Error("Lossy or unavailable native properties need a specific loss note.");
    }
  }
}

export const emptyProductionDesign = (): ProductionDesign => ({ plan: null, heroes: [], capsules: [], patches: [], brand_profile: null, taste_profile: null, brand_exceptions: [], project_decisions: [], stages: [], captures: [], procedural_fields: [], measured_tables: [], measured_bindings: [], last_measured_impact: null, camera_reframes: [], evaluator_bundles: [], evaluation_reports: [], identity_origins: [], identity_revocations: [], stage_capture_cards: [], distillations: [] });
export const defaultHeroConfig = (): HeroConfig => ({
  layout: "product_hero_reveal",
  eyebrow: "MOTIONWRIGHT / CREATIVE PRODUCTION", headline: "Make the work.\nKeep the craft.",
  body: "A composition you can direct, revise and keep editing.", wordmark: "Mw",
  foreground: "#F2F4F3", accent: "#A5C8DF", motion: true,
});
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const digestPattern = /^[a-f0-9]{64}$/;

export const sceneBoundaryNarrativeRoles = ["hook", "problem", "mechanism", "evidence", "comparison", "reveal", "payoff", "cta"] as const satisfies readonly SceneBoundaryNarrativeRole[];
export const sceneBoundaryArchetypes = ["statement", "split_explanation", "architecture_reveal", "comparison", "metric", "timeline", "code_focus", "diagram_build", "object_spotlight", "evidence_frame", "product_proof", "endcard"] as const satisfies readonly SceneBoundaryArchetype[];

function boundaryError(path: string, message: string): never {
  throw new Error(`Scene boundary ${path}: ${message}.`);
}
function boundaryObject(value: unknown, path: string, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return boundaryError(path, "expected an object");
  const object = value as Record<string, unknown>;
  for (const key of required) if (!Object.hasOwn(object, key)) boundaryError(path, `missing ${key}`);
  for (const key of Object.keys(object)) if (!required.includes(key) && !optional.includes(key)) boundaryError(path, `unknown field ${key}`);
  return object;
}
function boundaryString(value: unknown, path: string): string {
  if (typeof value !== "string") return boundaryError(path, "expected a string");
  return value;
}
function boundaryUuid(value: unknown, path: string): string {
  const id = boundaryString(value, path);
  if (!uuidPattern.test(id)) return boundaryError(path, "expected a UUID");
  return id.toLowerCase();
}
function boundaryDigest(value: unknown, path: string): string {
  const digest = boundaryString(value, path);
  if (!digestPattern.test(digest)) return boundaryError(path, "expected 64 lowercase hexadecimal characters");
  return digest;
}
function boundaryNumber(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return boundaryError(path, "expected a finite number");
  return value;
}
function boundaryInteger(value: unknown, path: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  const number = boundaryNumber(value, path);
  if (!Number.isSafeInteger(number) || number < min || number > max)
    return boundaryError(path, `expected an exact integer between ${min} and ${max}`);
  return number;
}
function boundaryEnum<T extends string>(value: unknown, path: string, values: readonly T[]): T {
  if (typeof value !== "string" || !values.includes(value as T)) return boundaryError(path, `expected one of ${values.join(", ")}`);
  return value as T;
}
function boundaryArray<T>(value: unknown, path: string, parse: (item: unknown, path: string) => T): T[] {
  if (!Array.isArray(value)) return boundaryError(path, "expected an array");
  return Array.from(value, (item, index) => parse(item, `${path}[${index}]`));
}
function boundaryOptional<T>(object: Record<string, unknown>, key: string, path: string, parse: (value: unknown, path: string) => T): T | null {
  return !Object.hasOwn(object, key) || object[key] === null ? null : parse(object[key], `${path}.${key}`);
}
function boundaryDefaultArray<T>(object: Record<string, unknown>, key: string, path: string, parse: (item: unknown, path: string) => T): T[] {
  return Object.hasOwn(object, key) ? boundaryArray(object[key], `${path}.${key}`, parse) : [];
}

/** Decode the canonical authored vocabulary; do not infer options from another renderer. */
export function parseSceneBoundaryFilmOptions(value: unknown, path = "film options"): SceneBoundaryFilmOptions {
  const object = boundaryObject(value, path, ["frame_rate", "font_family", "mono_font_family", "role", "archetype"]);
  const rate = boundaryObject(object.frame_rate, `${path}.frame_rate`, ["num", "den"]);
  const num = boundaryInteger(rate.num, `${path}.frame_rate.num`, 1, 0xffff_ffff);
  const den = boundaryInteger(rate.den, `${path}.frame_rate.den`, 1, 0xffff_ffff);
  let a = num, b = den;
  while (b) [a, b] = [b, a % b];
  if (a !== 1) boundaryError(`${path}.frame_rate`, "the rate must already be reduced");
  const family = (input: unknown, label: string) => {
    const text = boundaryString(input, label);
    if (!text.trim() || /[\u0000-\u001f\u007f-\u009f]/u.test(text)) boundaryError(label, "font family is empty or contains control characters");
    return text;
  };
  return { frame_rate: { num, den }, font_family: family(object.font_family, `${path}.font_family`),
    mono_font_family: family(object.mono_font_family, `${path}.mono_font_family`),
    role: boundaryEnum(object.role, `${path}.role`, sceneBoundaryNarrativeRoles),
    archetype: boundaryEnum(object.archetype, `${path}.archetype`, sceneBoundaryArchetypes) };
}

/** Source digests are opaque values returned by the service; none are calculated here. */
export function parseSceneBoundarySource(value: unknown, path = "source"): SceneBoundarySource {
  const object = boundaryObject(value, path, ["project_id", "generation", "branch_id", "authored_revision", "deliverable_profile_id", "film_options", "dependencies_sha256"]);
  return { project_id: boundaryUuid(object.project_id, `${path}.project_id`),
    generation: boundaryUuid(object.generation, `${path}.generation`), branch_id: boundaryUuid(object.branch_id, `${path}.branch_id`),
    authored_revision: boundaryInteger(object.authored_revision, `${path}.authored_revision`),
    deliverable_profile_id: boundaryUuid(object.deliverable_profile_id, `${path}.deliverable_profile_id`),
    film_options: parseSceneBoundaryFilmOptions(object.film_options, `${path}.film_options`),
    dependencies_sha256: boundaryDigest(object.dependencies_sha256, `${path}.dependencies_sha256`) };
}

export function parseSceneBoundaryPredecessorContext(value: unknown, path = "predecessor"): SceneBoundaryPredecessorContext {
  const object = boundaryObject(value, path, ["scene_id", "boundary_id", "exit_sha256"]);
  return { scene_id: boundaryUuid(object.scene_id, `${path}.scene_id`),
    boundary_id: boundaryUuid(object.boundary_id, `${path}.boundary_id`),
    exit_sha256: boundaryDigest(object.exit_sha256, `${path}.exit_sha256`) };
}

export function parseSceneBoundaryAppearances(value: unknown, path = "appearances"): SceneBoundaryAppearance[] {
  const appearances = boundaryArray(value, path, (entry, label) => {
    const object = boundaryObject(entry, label, ["predecessor_node_id", "successor_node_id"]);
    return { predecessor_node_id: boundaryUuid(object.predecessor_node_id, `${label}.predecessor_node_id`),
      successor_node_id: boundaryUuid(object.successor_node_id, `${label}.successor_node_id`) };
  });
  if (new Set(appearances.map(item => item.predecessor_node_id)).size !== appearances.length
      || new Set(appearances.map(item => item.successor_node_id)).size !== appearances.length)
    boundaryError(path, "each predecessor and successor node may appear only once");
  return appearances;
}

function boundaryRange(value: unknown, path: string, min: number, max: number): number {
  const number = boundaryNumber(value, path);
  if (number < min || number > max) boundaryError(path, `expected a value between ${min} and ${max}`);
  return number;
}
function boundaryNodeStyle(value: unknown, path: string): NodeStyle {
  const object = boundaryObject(value, path, ["stroke_width", "blend_mode"], ["fill", "stroke", "font_family", "font_size", "font_weight", "line_height", "text_runs"]);
  let textRuns: NodeStyle["text_runs"];
  if (Object.hasOwn(object, "text_runs")) {
    try { textRuns = parseCanvasTextRuns(object.text_runs); }
    catch (reason) { boundaryError(`${path}.text_runs`, reason instanceof Error ? reason.message : String(reason)); }
  }
  const styleText = (text: unknown, label: string) => {
    const parsed = boundaryString(text, label);
    if (new TextEncoder().encode(parsed).length > 512) boundaryError(label, "style text exceeds 512 UTF-8 bytes");
    return parsed;
  };
  return { fill: boundaryOptional(object, "fill", path, styleText), stroke: boundaryOptional(object, "stroke", path, styleText),
    stroke_width: boundaryRange(object.stroke_width, `${path}.stroke_width`, 0, 1_000),
    font_family: boundaryOptional(object, "font_family", path, styleText),
    font_size: boundaryOptional(object, "font_size", path, (item, label) => boundaryRange(item, label, 1, 2_048)),
    font_weight: boundaryOptional(object, "font_weight", path, (item, label) => boundaryInteger(item, label, 1, 1_000)),
    line_height: boundaryOptional(object, "line_height", path, (item, label) => boundaryRange(item, label, 0.1, 20)),
    blend_mode: boundaryEnum(object.blend_mode, `${path}.blend_mode`, ["normal", "multiply", "screen", "add"]),
    ...(textRuns?.length ? { text_runs: textRuns } : {}) };
}
function boundaryKeyframe(value: unknown, path: string): CanvasKeyframe {
  const object = boundaryObject(value, path, ["at", "property", "value", "interpolation"]);
  const at = boundaryObject(object.at, `${path}.at`, ["num", "den"]);
  const num = boundaryString(at.num, `${path}.at.num`), den = boundaryString(at.den, `${path}.at.den`);
  if (!/^(0|[1-9][0-9]*)$/.test(num) || !/^[1-9][0-9]*$/.test(den))
    boundaryError(`${path}.at`, "expected nonnegative rational integer strings with a positive denominator");
  let a = BigInt(num), b = BigInt(den);
  while (b) [a, b] = [b, a % b];
  if (a !== 1n) boundaryError(`${path}.at`, "the rational time must already be reduced");
  const property = boundaryEnum(object.property, `${path}.property`, ["x", "y", "width", "height", "rotation_deg", "opacity"]);
  const parsed = boundaryNumber(object.value, `${path}.value`);
  if ((property === "width" || property === "height") && parsed < 0 || property === "opacity" && (parsed < 0 || parsed > 1))
    boundaryError(`${path}.value`, "keyframe value is outside its property's range");
  return { at: { num, den }, property, value: parsed,
    interpolation: boundaryEnum(object.interpolation, `${path}.interpolation`, ["hold", "linear", "ease_in_out", "ease_out_cubic"]) };
}
function boundaryCanvasNode(value: unknown, path: string): CanvasNode {
  const object = boundaryObject(value, path, ["id", "name", "kind", "x", "y", "width", "height", "rotation_deg", "opacity"],
    ["parent_id", "text", "coordinate_space", "z_index", "style", "relations", "property_locks", "keyframes"]);
  const named = (input: unknown, label: string, max: number) => {
    const text = boundaryString(input, label);
    if (!text.trim() || new TextEncoder().encode(text).length > max) boundaryError(label, `must be nonempty and at most ${max} UTF-8 bytes`);
    return text;
  };
  const relation = (input: unknown, label: string) => {
    const record = boundaryObject(input, label, ["id", "kind", "target_id"]);
    return { id: boundaryUuid(record.id, `${label}.id`),
      kind: boundaryEnum(record.kind, `${label}.kind`, ["align_left", "align_center_x", "align_right", "align_top", "align_center_y", "align_bottom", "follow", "attach"]),
      target_id: boundaryUuid(record.target_id, `${label}.target_id`) };
  };
  const properties = ["position", "size", "rotation", "opacity", "text", "style", "parent", "order"] as const;
  // Rust uses a BTreeSet: canonical lock order follows the declared enum order.
  const parsedLocks = boundaryDefaultArray(object, "property_locks", path, (item, label) => boundaryEnum(item, label, properties));
  const text = boundaryOptional(object, "text", path, boundaryString);
  if (text !== null && new TextEncoder().encode(text).length > 100_000) boundaryError(`${path}.text`, "text exceeds 100000 UTF-8 bytes");
  const relations = boundaryDefaultArray(object, "relations", path, relation);
  const keyframes = boundaryDefaultArray(object, "keyframes", path, boundaryKeyframe);
  if (relations.length > 128 || keyframes.length > 128) boundaryError(path, "at most 128 relations and 128 keyframes are supported per node");
  const kind = named(object.kind, `${path}.kind`, 128);
  const style: NodeStyle = Object.hasOwn(object, "style") ? boundaryNodeStyle(object.style, `${path}.style`) : {
    fill: null, stroke: null, stroke_width: 0, font_family: null, font_size: null, font_weight: null, line_height: null, blend_mode: "normal",
  };
  if (style.text_runs) {
    const issue = canvasInlineTextIssue(kind, text, style.text_runs);
    if (issue) boundaryError(`${path}.style.text_runs`, issue);
  }
  return { id: boundaryUuid(object.id, `${path}.id`), name: named(object.name, `${path}.name`, 160), kind,
    parent_id: boundaryOptional(object, "parent_id", path, boundaryUuid), text,
    x: boundaryNumber(object.x, `${path}.x`), y: boundaryNumber(object.y, `${path}.y`),
    width: boundaryRange(object.width, `${path}.width`, 0, Number.MAX_VALUE), height: boundaryRange(object.height, `${path}.height`, 0, Number.MAX_VALUE),
    rotation_deg: boundaryNumber(object.rotation_deg, `${path}.rotation_deg`), opacity: boundaryRange(object.opacity, `${path}.opacity`, 0, 1),
    coordinate_space: Object.hasOwn(object, "coordinate_space") ? boundaryEnum(object.coordinate_space, `${path}.coordinate_space`, ["project_pixels", "normalized", "scene_local"]) : "project_pixels",
    z_index: Object.hasOwn(object, "z_index") ? boundaryInteger(object.z_index, `${path}.z_index`, -2_147_483_648, 2_147_483_647) : 0,
    style, relations, property_locks: properties.filter(property => parsedLocks.includes(property)), keyframes };
}
function boundaryCamera(value: unknown, path: string): CameraState {
  const object = boundaryObject(value, path, ["center_x", "center_y", "zoom", "rotation_deg", "safe_margin"]);
  return { center_x: boundaryNumber(object.center_x, `${path}.center_x`), center_y: boundaryNumber(object.center_y, `${path}.center_y`),
    zoom: boundaryRange(object.zoom, `${path}.zoom`, 0.01, 100), rotation_deg: boundaryNumber(object.rotation_deg, `${path}.rotation_deg`),
    safe_margin: boundaryRange(object.safe_margin, `${path}.safe_margin`, 0, 0.49) };
}

/** Optional fields use only the published serde defaults. Scene/asset closure stays authoritative in Rust. */
export function parseSceneBoundaryEndpoint(value: unknown, path = "endpoint"): SceneBoundaryEndpoint {
  const object = boundaryObject(value, path, [], ["nodes", "camera", "assets"]);
  const nodes = boundaryDefaultArray(object, "nodes", path, boundaryCanvasNode);
  const assets = boundaryDefaultArray(object, "assets", path, (item, label) => {
    const record = boundaryObject(item, label, ["asset_id", "content_sha256"]);
    return { asset_id: boundaryUuid(record.asset_id, `${label}.asset_id`), content_sha256: boundaryDigest(record.content_sha256, `${label}.content_sha256`) };
  });
  if (new Set(nodes.map(node => node.id)).size !== nodes.length) boundaryError(`${path}.nodes`, "duplicate node identity");
  if (new Set(assets.map(asset => asset.asset_id)).size !== assets.length) boundaryError(`${path}.assets`, "duplicate asset identity");
  return { nodes, camera: boundaryOptional(object, "camera", path, boundaryCamera), assets };
}

/** Decode recoverable declaration data, not execution admission or native readiness. */
export function parseSceneBoundary(value: unknown): SceneBoundary {
  const object = boundaryObject(value, "declaration", ["version", "id", "scene_id", "input", "definition"]);
  if (object.version !== 1) boundaryError("version", "only declaration version 1 is supported");
  const inputKind = boundaryObject(object.input, "input", ["kind"], ["scene_id", "boundary_id", "exit_sha256", "appearances"]).kind;
  let input: SceneBoundaryInput;
  if (inputKind === "self_contained") {
    boundaryObject(object.input, "input", ["kind"]);
    input = { kind: "self_contained" };
  } else if (inputKind === "predecessor") {
    const predecessor = boundaryObject(object.input, "input", ["kind"], ["scene_id", "boundary_id", "exit_sha256", "appearances"]);
    input = { kind: "predecessor", scene_id: boundaryOptional(predecessor, "scene_id", "input", boundaryUuid),
      boundary_id: boundaryOptional(predecessor, "boundary_id", "input", boundaryUuid),
      exit_sha256: boundaryOptional(predecessor, "exit_sha256", "input", boundaryDigest),
      appearances: Object.hasOwn(predecessor, "appearances") ? parseSceneBoundaryAppearances(predecessor.appearances, "input.appearances") : [] };
  } else return boundaryError("input.kind", "expected self_contained or predecessor");
  const definitionObject = boundaryObject(object.definition, "definition", ["kind"], ["source", "entry", "exit"]);
  let definition: SceneBoundaryDefinition;
  if (definitionObject.kind === "draft_incomplete") {
    definition = { kind: "draft_incomplete", source: boundaryOptional(definitionObject, "source", "definition", parseSceneBoundarySource),
      entry: boundaryOptional(definitionObject, "entry", "definition", parseSceneBoundaryEndpoint),
      exit: boundaryOptional(definitionObject, "exit", "definition", parseSceneBoundaryEndpoint) };
  } else if (definitionObject.kind === "explicit") {
    boundaryObject(object.definition, "definition", ["kind", "source", "entry", "exit"]);
    definition = { kind: "explicit", source: parseSceneBoundarySource(definitionObject.source, "definition.source"),
      entry: parseSceneBoundaryEndpoint(definitionObject.entry, "definition.entry"), exit: parseSceneBoundaryEndpoint(definitionObject.exit, "definition.exit") };
    if (definition.entry.camera === null || definition.exit.camera === null) boundaryError("definition", "Explicit entry and exit each require a camera");
    if (input.kind === "predecessor" && (input.scene_id === null || input.boundary_id === null || input.exit_sha256 === null))
      boundaryError("input", "Explicit predecessor selectors must include scene_id, boundary_id and exit_sha256");
  } else return boundaryError("definition.kind", "expected draft_incomplete or explicit");
  return { version: 1, id: boundaryUuid(object.id, "id"), scene_id: boundaryUuid(object.scene_id, "scene_id"), input, definition };
}

export function parseSceneBoundaryJson(text: string): SceneBoundary {
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { return boundaryError("JSON", "invalid JSON; the authored input has not been changed"); }
  return parseSceneBoundary(value);
}

export function parseSceneBoundaryContextRequest(value: unknown): SceneBoundaryContextRequest {
  const object = boundaryObject(value, "context request", ["project_id", "expected", "branch_id", "scene_id", "deliverable_profile_id", "authored_film_options", "predecessor_boundary_id"]);
  const expected = boundaryObject(object.expected, "context request.expected", ["resource", "generation", "revision"]);
  const project_id = boundaryUuid(object.project_id, "context request.project_id");
  const resource = boundaryString(expected.resource, "context request.expected.resource");
  if (resource !== `project:${project_id}`) boundaryError("context request.expected.resource", "does not identify the requested project");
  return { project_id, expected: { resource, generation: boundaryUuid(expected.generation, "context request.expected.generation"),
    revision: boundaryInteger(expected.revision, "context request.expected.revision") },
    branch_id: boundaryUuid(object.branch_id, "context request.branch_id"), scene_id: boundaryUuid(object.scene_id, "context request.scene_id"),
    deliverable_profile_id: boundaryUuid(object.deliverable_profile_id, "context request.deliverable_profile_id"),
    authored_film_options: parseSceneBoundaryFilmOptions(object.authored_film_options, "context request.authored_film_options"),
    predecessor_boundary_id: object.predecessor_boundary_id === null ? null : boundaryUuid(object.predecessor_boundary_id, "context request.predecessor_boundary_id") };
}

export function parseSceneBoundaryAuthoringContext(value: unknown, request: SceneBoundaryContextRequest): SceneBoundaryAuthoringContext {
  const expected = parseSceneBoundaryContextRequest(request);
  const object = boundaryObject(value, "context response", ["schema", "scene_id", "source", "predecessor"]);
  if (object.schema !== "motionwright.scene-boundary-authoring-context/1") boundaryError("context response.schema", "unsupported authoring context");
  const source = parseSceneBoundarySource(object.source, "context response.source");
  const scene_id = boundaryUuid(object.scene_id, "context response.scene_id");
  if (scene_id !== expected.scene_id || source.project_id !== expected.project_id || source.generation !== expected.expected.generation
      || source.branch_id !== expected.branch_id || source.authored_revision !== expected.expected.revision
      || source.deliverable_profile_id !== expected.deliverable_profile_id)
    boundaryError("context response", "source identity, revision or profile differs from the requested snapshot");
  if (!sameValue(source.film_options, expected.authored_film_options)) boundaryError("context response.source.film_options", "differs from the authored options");
  const predecessor = object.predecessor === null ? null : parseSceneBoundaryPredecessorContext(object.predecessor, "context response.predecessor");
  if ((expected.predecessor_boundary_id === null && predecessor !== null)
      || (expected.predecessor_boundary_id !== null && predecessor?.boundary_id !== expected.predecessor_boundary_id))
    boundaryError("context response.predecessor", "differs from the explicitly selected predecessor");
  return { schema: "motionwright.scene-boundary-authoring-context/1", scene_id, source, predecessor };
}

function textBudget(value: string, max: number, label: string) {
  if (!value.trim() || new TextEncoder().encode(value).length > max || /[\u0000-\u0009\u000b-\u001f\u007f]/u.test(value)) throw new Error("Invalid " + label);
}
export function validateHero(config: HeroConfig) {
  if (config.layout !== undefined && !(["product_hero_reveal","split_explanation","metric_evidence","step_sequence","contrast_comparison","editorial_quote","typography_focus","typography_contrast"] as const).includes(config.layout)) throw new Error("Unsupported semantic component layout.");
  for (const [key, max] of [["eyebrow", 48], ["headline", 64], ["body", 150], ["wordmark", 8]] as const) {
    if (!config[key].trim() || Array.from(config[key]).length > max || /[\u0000-\u0009\u000b-\u001f\u007f]/u.test(config[key])) throw new Error("Hero " + key + " exceeds the layout budget or contains control characters.");
  }
  for (const color of [config.foreground, config.accent]) if (!/^#[a-f0-9]{6}$/i.test(color)) throw new Error("Hero colors must use #RRGGBB.");
}
export async function heroNodeId(instance: string, role: string): Promise<string> {
  if (!uuidPattern.test(instance)) throw new Error("Invalid component identity.");
  const namespace = new TextEncoder().encode("motionwright.product-hero.v1\0");
  const bytes = new Uint8Array(instance.replaceAll("-", "").match(/../g)!.map((value) => parseInt(value, 16)));
  const label = new TextEncoder().encode(role);
  const input = new Uint8Array(namespace.length + bytes.length + label.length);
  input.set(namespace); input.set(bytes, namespace.length); input.set(label, namespace.length + bytes.length);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", input));
  hash[6] = (hash[6] & 15) | 128; hash[8] = (hash[8] & 63) | 128;
  const hex = Array.from(hash.slice(0, 16), (value) => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
function wrapCopy(text: string, columns: number, maxLines: number): string {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.trim().split(/\s+/u).filter(Boolean)) {
      if (Array.from(word).length > columns) throw new Error("Hero copy contains a word wider than this layout. Insert an intentional break.");
      if (line && Array.from(line).length + 1 + Array.from(word).length > columns) { lines.push(line); line = ""; }
      line += (line ? " " : "") + word;
    }
    lines.push(line);
  }
  if (lines.length > maxLines) throw new Error("Hero copy exceeds this aspect's line budget. Shorten it or author another variant.");
  return lines.join("\n");
}
function entryKeys(node: CanvasNode, start: number, end: number, offset: number, rotation: number): CanvasKeyframe[] {
  const keys: CanvasKeyframe[] = [];
  for (const [property, initial, terminal] of [["y", node.y + offset, node.y], ["opacity", 0, 1], ["rotation_deg", rotation, 0]] as const) {
    if (property === "rotation_deg" && rotation === 0) continue;
    keys.push({ at: rationalSeconds(0), property, value: initial, interpolation: "hold" });
    if (start > 0) keys.push({ at: rationalSeconds(start / 1000), property, value: initial, interpolation: "hold" });
    keys.push({ at: rationalSeconds(end / 1000), property, value: terminal, interpolation: "ease_out_cubic" });
  }
  return keys;
}
/** Editorial realization mirrored against Rust fixtures in CI; not renderer evidence. */
export async function realizeProductHero(id: string, config: HeroConfig, w = 1920, h = 1080): Promise<CanvasNode[]> {
  validateHero(config);
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 320 || h < 320 || w > 7680 || h > 7680) throw new Error("Hero output dimensions are out of bounds.");
  if (config.layout === "typography_focus" || config.layout === "typography_contrast") return realizeTypographyHero(id,config,w,h);
  if (config.layout === "metric_evidence") return realizeMetricEvidence(id,config,w,h);
  if (config.layout === "step_sequence") return realizeStepSequence(id,config,w,h);
  if (config.layout === "contrast_comparison" || config.layout === "editorial_quote")
    return realizeCraftHero(id,config,w,h);
  const portrait = h > w, square = h === w, split = config.layout === "split_explanation", scale = Math.min(w,h) / 1080, left = w * .09;
  const [headlineY, bodyY, markX, markY, markW, markH] = split && portrait ? [h*.20,h*.67,left,h*.565,w*.60,h*.045]
    : split && square ? [h*.17,h*.65,left,h*.55,w*.65,h*.07]
    : split ? [h*.32,h*.41,w*.57,h*.275,w*.34,h*.09]
    : portrait ? [h*.15,h*.39,w*.16,h*.56,w*.68,h*.26]
    : square ? [h*.16,h*.43,w*.51,h*.60,w*.38,h*.25] : [h*.28,h*.62,w*.64,h*.26,w*.27,h*.40];
  const headline = wrapCopy(config.headline, split && portrait ? 23 : split && square ? 22 : split ? 17 : portrait ? 19 : square ? 22 : 20, 3);
  const body = wrapCopy(config.body, split && portrait ? 39 : split && square ? 35 : split ? 29 : portrait ? 33 : square ? 38 : 40, 4);
  const textWidth = split && !portrait && !square ? w*.37 : portrait || square ? w*.82 : w*.49;
  const entries: Array<[string, string, number, number, number, number, number, number, number, number, number, number]> = [
    ["eyebrow",config.eyebrow,left,h*.085,w*.80,40*scale,23*scale,500,0,500,14*scale,0],
    ["headline",headline,left,headlineY,textWidth,(split&&portrait?h*.18:split&&square?h*.24:split?h*.35:portrait?h*.22:h*.30),(split&&portrait?74:split&&square?64:split?66:square?68:82)*scale,600,120,1060,54*scale,0],
    ["body",body,split&&!portrait&&!square?w*.57:left,bodyY,split&&!portrait&&!square?w*.35:textWidth,(split&&portrait?h*.14:split&&square?h*.20:split?h*.31:portrait?h*.13:h*.17),(split&&portrait?31:split&&square?29:split?38:30)*scale,400,460,1260,24*scale,0],
    ["wordmark",config.wordmark,markX,markY,markW,markH,(split&&portrait?54:split&&square?47:split?50:portrait?246:square?186:276)*scale,600,160,1460,(split?26:86)*scale,split?0:-5],
    ["rule","",split&&!portrait&&!square?w*.50:left,split&&portrait?h*.50:split&&square?h*.49:split?h*.25:h*.87,split&&!portrait&&!square?3*scale:split?w*.82:portrait?w*.18:w*.09,split&&!portrait&&!square?h*.50:3*scale,0,400,600,1360,10*scale,0],
    ["disclosure",split?"SPLIT EXPLANATION / GRAPHIC STUDY · NOT A CAPTURE":"GRAPHIC STUDY / NOT A PRODUCT CAPTURE",left,h*.905,w*.82,28*scale,17*scale,400,740,1500,10*scale,0],
  ];
  return Promise.all(entries.map(async ([role,text,x,y,width,height,fontSize,weight,start,end,offset,rotation], index) => {
    const isText = role !== "rule";
    const node: CanvasNode = {
      id: await heroNodeId(id,role), name: (split ? "SplitExplanation" : "ProductHeroReveal") + " / " + role,
      kind: isText ? "text" : "rectangle", parent_id: null, x,y,width,height,rotation_deg:0,opacity:1,
      text: isText ? text : null, coordinate_space:"project_pixels",z_index:10+index,
      style: { fill: role === "wordmark" || role === "rule" ? config.accent : config.foreground,
        stroke:null,stroke_width:0,font_family:isText?"Instrument Sans Variable":null,
        font_size:isText?fontSize:null,font_weight:isText?weight:null,line_height:isText?1.12:null,blend_mode:"normal" },
      relations:[],property_locks:[],keyframes:[],
    };
    if (config.motion) node.keyframes = entryKeys(node,start,end,offset,rotation);
    return node;
  }));
}
export async function realizeVersionedProductHero(id: string, config: HeroConfig, width: number, height: number, version: number): Promise<CanvasNode[]> {
  const definition = PRODUCT_HERO_DEFINITIONS.find(entry => entry.version === version);
  if (!definition) throw new Error("Unsupported ProductHero definition version " + version);
  const nodes = await realizeProductHero(id, config, width, height);
  if (definition.version !== 1) {
    const headingId = await heroNodeId(id, "headline");
    const heading = nodes.find(node => node.id === headingId);
    if (!heading || heading.style.font_size === null) throw new Error("The versioned ProductHero heading is missing.");
    heading.style.font_size *= definition.headingScale;
  }
  return nodes;
}

/** Original typography candidates use four authored text objects and two rules.
 * They retain the six stable component roles; no extra claim or source is invented. */
async function realizeTypographyHero(id: string, config: HeroConfig, w: number, h: number): Promise<CanvasNode[]> {
  const contrast = config.layout === "typography_contrast", compact = h >= w;
  const scale = Math.min(w, h) / 1080, left = w * .10;
  const headlineWidth = w * (contrast && !compact ? .46 : .80);
  const headlineFontSize = (contrast ? compact ? 70 : 76 : compact ? 72 : 88) * scale;
  const bodyWidth = w * (contrast && !compact ? .28 : .80);
  const bodyFontSize = (contrast ? compact ? 36 : 38 : 30) * scale;
  const fitColumns = (cap: number, width: number, fontSize: number) =>
    Math.min(cap, Math.floor(width * .96 / (fontSize * .56)));
  const headline = wrapCopy(config.headline, fitColumns(contrast ? compact ? 19 : 20 : compact ? 22 : 27, headlineWidth, headlineFontSize), 3);
  const body = wrapCopy(config.body, fitColumns(contrast ? compact ? 34 : 24 : compact ? 36 : 56, bodyWidth, bodyFontSize), contrast ? 4 : 3);
  const entries: Array<[string, string, number, number, number, number, number, number]> = [
    ["eyebrow", config.eyebrow, left, h * .12, w * .80, h * .05, 23 * scale, 500],
    ["headline", headline, left, h * (contrast ? .24 : .26),
      headlineWidth, h * (contrast ? compact ? .25 : .35 : .32),
      headlineFontSize, 600],
    ["body", body, contrast && !compact ? w * .62 : left, h * (contrast ? compact ? .58 : .35 : .66),
      bodyWidth, h * (contrast ? compact ? .18 : .28 : .15),
      bodyFontSize, 400],
    ["wordmark", config.wordmark, left, h * .86, w * .20, h * .05, 27 * scale, 600],
    ["rule", "", contrast && !compact ? w * .58 : left, h * (contrast ? compact ? .535 : .235 : .60),
      contrast && !compact ? 3 * scale : w * (contrast ? .80 : .32), contrast && !compact ? h * .45 : 3 * scale, 0, 400],
    ["disclosure", "", left, h * .835, w * .80, 2 * scale, 0, 400],
  ];
  const family = contrast ? "TypographyContrast" : "TypographyFocus";
  return Promise.all(entries.map(async ([role, text, x, y, width, height, fontSize, weight], index) => {
    const isText = role !== "rule" && role !== "disclosure";
    const node: CanvasNode = { id: await heroNodeId(id, role), name: family + " / " + role,
      kind: isText ? "text" : "rectangle", parent_id: null, x, y, width, height, rotation_deg: 0, opacity: 1,
      text: isText ? text : null, coordinate_space: "project_pixels", z_index: 10 + index,
      style: { fill: role === "headline" || role === "rule" ? config.accent : config.foreground,
        stroke: null, stroke_width: 0, font_family: isText ? "Instrument Sans Variable" : null,
        font_size: isText ? fontSize : null, font_weight: isText ? weight : null,
        line_height: isText ? 1.12 : null, blend_mode: "normal" }, relations: [], property_locks: [], keyframes: [] };
    const start = contrast && role === "body" ? 500 : contrast && role === "rule" ? 300 : 100;
    if (config.motion) node.keyframes = entryKeys(node, start, start + 800, 18 * scale, 0);
    if (isText) {
      const lines = text.split("\n"), longest = Math.max(...lines.map(line => Array.from(line).length));
      if (lines.some(line => !line.trim()) || longest * fontSize * .56 > width * .96
        || fontSize * (1.12 * (lines.length - 1) + 1.4) > height * .96)
        throw new Error(family + " " + role + " copy exceeds the declared text box; author a shorter variant or an intentional line break.");
    }
    if (x < w * .05 || y < h * .05 || x + width > w * .96 || y + height + (config.motion ? 18 * scale : 0) > h * .96)
      throw new Error(family + " " + role + " exceeds the output safe area during its entrance.");
    return node;
  }));
}

/** Source-unverified caption is immutable only while MetricEvidence remains
 * an attached managed composition. Old projects remain readable; mutations
 * must restore an original exact caption or explicitly detach the component.
 * Mirrors the Rust Project write guard, including the property-lock exception.
 */
export function validateMetricSourceNoticesOnEdit(project: Project): void {
  for (const hero of project.production_design?.heroes ?? []) {
    if (hero.config.layout !== "metric_evidence") continue;
    const baseline = hero.baseline.find(node => node.name === "MetricEvidence / disclosure");
    const actual = project.scenes.find(scene => scene.id === hero.scene_id)
      ?.nodes.find(node => node.id === baseline?.id);
    if (!baseline || !actual) {
      throw new Error("MetricEvidence source-not-verified disclosure cannot be deleted.");
    }
    const visible = { ...actual, property_locks: baseline.property_locks };
    if (!sameValue(visible, baseline)) {
      throw new Error("MetricEvidence source-not-verified disclosure is immutable while attached.");
    }
  }
}

/** Versioned original craft layouts, mirrored against Rust:
 * semantic source text only; never a verified quote or before/after metric. */
async function realizeCraftHero(id:string,config:HeroConfig,w:number,h:number):Promise<CanvasNode[]>{
  const portrait=h>w,square=h===w,compact=portrait||square;
  const quote=config.layout==="editorial_quote",scale=Math.min(w,h)/1080,left=w*.09;
  const before=wrapCopy(config.headline,
    quote&&compact?20:quote?31:compact?19:15,quote?4:3);
  const after=wrapCopy(config.body,
    quote&&compact?33:quote?48:compact?30:23,quote?3:4);
  const divider:[number,number,number,number]=quote?[left,h*.213,w*.16,3*scale]:
    compact?[left,h*.505,w*.82,3*scale]:[w*.495,h*.218,3*scale,h*.557];
  const entries:Array<[string,string,number,number,number,number,number,number,number,number]>=[
    ["eyebrow",config.eyebrow,left,h*.095,w*.81,h*.05,22*scale,500,0,500],
    ["headline",before,
      quote?w*.13:left,quote?h*.275:compact?h*.210:h*.305,
      quote?w*.75:compact?w*.82:w*.375,
      quote?h*.340:compact?h*.245:h*.365,
      quote?68*scale:70*scale,600,170,1120],
    ["body",after,
      quote?w*.16:compact?left:w*.55,
      quote?h*.674:compact?h*.570:h*.320,
      quote?w*.73:compact?w*.82:w*.355,
      quote?h*.145:compact?h*.210:h*.333,
      quote?27*scale:42*scale,quote?400:500,480,1450],
    ["wordmark",config.wordmark,
      quote?w*.77:left,quote?h*.835:h*.828,
      w*.16,h*.05,32*scale,600,640,1540],
    ["rule","",...divider,0,400,0,900],
    ["disclosure",quote?"ILLUSTRATIVE QUOTE / ATTRIBUTION NOT VERIFIED":
      "CONCEPTUAL COMPARISON / NOT MEASURED EVIDENCE",
      left,h*.916,w*.82,h*.033,15*scale,400,760,1460],
  ];
  const family=quote?"EditorialQuote":"ContrastComparison";
  return Promise.all(entries.map(async([role,text,x,y,width,height,fontSize,weight,start,end],index)=>{
    const isText=role!=="rule";
    const node:CanvasNode={
      id:await heroNodeId(id,role),name:family+" / "+role,
      kind:isText?"text":"rectangle",parent_id:null,
      x,y,width,height,rotation_deg:0,opacity:1,
      text:isText?text:null,coordinate_space:"project_pixels",z_index:10+index,
      style:{fill:role==="wordmark"||role==="rule"?config.accent:config.foreground,
        stroke:null,stroke_width:0,font_family:isText?"Instrument Sans Variable":null,
        font_size:isText?fontSize:null,font_weight:isText?weight:null,
        line_height:isText?1.12:null,blend_mode:"normal"},
      relations:[],property_locks:[],keyframes:[],
    };
    if(config.motion)node.keyframes=entryKeys(node,start,end,18*scale,0);
    if(isText){
      const lines=text.split("\n"),longest=Math.max(...lines.map(line=>Array.from(line).length));
      if(longest*fontSize*.56>width*.96 ||
        lines.length*fontSize*1.12>height*.96)
        throw new Error(family+" "+role+" text exceeds the native editable screen anchor; shorten copy");
    }
    if(node.x<w*.05||node.y<h*.05||node.x+node.width>w*.96||node.y+node.height>h*.96)
      throw new Error(family+" "+role+" exceeds original safe area");
    return node;
  }));
}
/** Attached craft safety labeling is compulsory in source and effective Canvas.
 * Detach explicitly before changing its claim. This is not real evidence. */
export async function validateCraftDisclosures(project:Project):Promise<void>{
  for(const hero of project.production_design?.heroes??[]){
    if(!["contrast_comparison","editorial_quote"].includes(hero.config.layout??""))continue;
    const disclosureId=await heroNodeId(hero.id,"disclosure");
    const expected=hero.baseline.find(n=>n.id===disclosureId);
    const scene=project.scenes.find(scene=>scene.id===hero.scene_id);
    const actual=scene?.nodes.find(n=>n.id===expected?.id);
    // Match the Rust write guard. Keeping a caption string while changing
    // opacity, geometry, paint or animation is still a misleading omission.
    // Editing locks are metadata and may change without altering appearance.
    if(!expected || !actual || expected.kind!=="text" ||
       !sameValue({...actual,property_locks:expected.property_locks},expected))
      throw new Error("Bound craft safety disclosure changed, hidden or falsely certified; detach first.");
  }
}
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const ak = Object.keys(a), bk = Object.keys(b);
  return ak.length === bk.length && ak.every((key) => Object.hasOwn(b,key) && sameValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}
function mergeValue(base: unknown, current: unknown, incoming: unknown, path: string): unknown {
  if (sameValue(incoming,base) || sameValue(incoming,current)) return structuredClone(current);
  if (sameValue(current,base)) return structuredClone(incoming);
  if (base && current && incoming && typeof base === "object" && typeof current === "object" && typeof incoming === "object" && !Array.isArray(base) && !Array.isArray(current) && !Array.isArray(incoming)) {
    const result = { ...current } as Record<string, unknown>;
    for (const [key, value] of Object.entries(incoming)) {
      if (["__proto__","prototype","constructor"].includes(key)) throw new Error("Invalid component property.");
      result[key] = mergeValue((base as Record<string,unknown>)[key], (current as Record<string,unknown>)[key], value, path + "." + key);
    }
    return result;
  }
  throw new Error("Component override conflict at " + path + ". Human values retained; no changes committed.");
}
const fieldsForLock: Record<NodeProperty, Array<keyof CanvasNode>> = {
  position:["x","y"],size:["width","height"],rotation:["rotation_deg"],opacity:["opacity"],text:["text"],style:["style"],parent:["parent_id"],order:["z_index"],
};
function motionLock(property: CanvasKeyframe["property"]): NodeProperty {
  return property === "x" || property === "y" ? "position" : property === "width" || property === "height" ? "size" : property === "rotation_deg" ? "rotation" : "opacity";
}
export function mergeComponentNodes(base: CanvasNode[], current: CanvasNode[], incoming: CanvasNode[]): CanvasNode[] {
  if (base.length !== incoming.length) throw new Error("Component topology needs an explicit migration.");
  const result = structuredClone(current);
  base.forEach((old,index) => {
    const next = incoming[index], i = result.findIndex((node) => node.id === old.id);
    if (old.id !== next.id || i < 0) throw new Error("Component identity changed or a human deleted this node. Detach or restore before updating.");
    const live = result[i]; const candidate = mergeValue(old,live,next,old.name) as CanvasNode;
    for (const property of live.property_locks) {
      if (fieldsForLock[property].some((field) => !sameValue(live[field],candidate[field])) || !sameValue(live.keyframes.filter((k) => motionLock(k.property) === property), candidate.keyframes.filter((k) => motionLock(k.property) === property))) throw new Error("Component property is locked: " + property);
    }
    result[i] = candidate;
  });
  return result;
}
function unlocked(project: Project, scene: string | null, kinds: string[]) {
  const targets = ["project:" + project.id, ...(scene ? ["scene:" + scene] : [])];
  if (project.locks.some((lock) => targets.includes(lock.resource) && kinds.includes(lock.kind))) throw new Error("Creative scope is locked.");
}
export async function planContentDigest(plan: ProductionPlan): Promise<string> {
  // Keep the Rust struct order explicit; arbitrary object insertion order is not a wire contract.
  const reference_analyses = plan.reference_analyses?.length ? plan.reference_analyses.map(analysis => ({
    asset_id: analysis.asset_id, source_sha256: analysis.source_sha256,
    permission_basis: analysis.permission_basis, permission_note: analysis.permission_note,
    hierarchy: analysis.hierarchy, framing: analysis.framing, transition: analysis.transition,
    rhythm: analysis.rhythm, constraint: analysis.constraint,
  })) : undefined;
  const preferences = plan.audience_preferences;
  const audience_preferences = preferences && {
    terminology: preferences.terminology, information_density: preferences.information_density,
  };
  const value = { objective:plan.objective,audience:plan.audience,audience_preferences,concept:plan.concept,reference_constraints:plan.reference_constraints,reference_analyses,exclusions:plan.exclusions,
    shots:plan.shots.map((s) => ({scene_id:s.scene_id,purpose:s.purpose,claim_ids:s.claim_ids,asset_ids:s.asset_ids,evidence_kind:s.evidence_kind})),
    clock: plan.clock.kind === "timeline" ? { kind:"timeline" } : plan.clock.kind === "voice" ? { kind:"voice",voice_track_id:plan.clock.voice_track_id } : { kind:"music",asset_id:plan.clock.asset_id,beats:plan.clock.beats.map(at=>({num:at.num,den:at.den})) }, approval:null };
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value)))), b => b.toString(16).padStart(2,"0")).join("");
}
export async function validateProductionPlan(project: Project, plan: ProductionPlan) {
  textBudget(plan.objective,8000,"objective"); textBudget(plan.audience,2000,"audience"); textBudget(plan.concept,12000,"concept");
  if (plan.audience_preferences !== undefined && !validAudiencePreferences(plan.audience_preferences)) {
    throw new Error("Invalid audience terminology or information density.");
  }
  for (const list of [plan.reference_constraints,plan.exclusions]) { if (list.length > 64) throw new Error("Too many plan decisions."); list.forEach((value) => textBudget(value,2000,"plan decision")); }
  const analyses = plan.reference_analyses ?? [];
  if ((plan.reference_analyses !== undefined && !Array.isArray(plan.reference_analyses))
    || analyses.length > MAX_REFERENCE_ANALYSES
    || new Set(analyses.map(analysis => analysis.asset_id)).size !== analyses.length) {
    throw new Error("Too many or duplicate reference analyses.");
  }
  for (const analysis of analyses) {
    const source = project.assets.find(asset => asset.id === analysis.asset_id);
    if (!source || !isReferenceAnalysisAsset(source)
      || source.content_sha256 !== analysis.source_sha256) {
      throw new Error("The reference analysis source identity changed or is missing.");
    }
    if (analysis.permission_basis !== "owner_original" && analysis.permission_basis !== "permission_confirmed") {
      throw new Error("Reference use requires a permission declaration.");
    }
    textBudget(analysis.permission_note, 500, "reference use permission note");
    textBudget(analysis.hierarchy, 2000, "reference hierarchy observation");
    textBudget(analysis.framing, 2000, "reference framing observation");
    textBudget(analysis.constraint, 2000, "original design constraint");
    if (source.media_type.startsWith("video/")) {
      if (analysis.transition === null || analysis.rhythm === null) throw new Error("A video needs both temporal observations.");
      textBudget(analysis.transition, 2000, "reference transition observation");
      textBudget(analysis.rhythm, 2000, "reference rhythm observation");
    } else if (analysis.transition !== null || analysis.rhythm !== null) {
      throw new Error("A still image does not establish temporal observations.");
    }
  }
  if (!plan.shots.length || plan.shots.length > 256 || new Set(plan.shots.map(s => s.scene_id)).size !== plan.shots.length) throw new Error("Plan requires unique existing scenes.");
  for (const shot of plan.shots) {
    textBudget(shot.purpose,4000,"shot purpose");
    if (!project.scenes.some(s => s.id === shot.scene_id) || shot.claim_ids.length > 128 || shot.asset_ids.length > 128
      || new Set(shot.claim_ids).size !== shot.claim_ids.length || new Set(shot.asset_ids).size !== shot.asset_ids.length
      || shot.claim_ids.some(id => !project.brief.claims.some(c => c.id === id)) || shot.asset_ids.some(id => !project.assets.some(a => a.id === id))) throw new Error("Shot has duplicate or unknown evidence references.");
    if (["real_capture","licensed_footage"].includes(shot.evidence_kind) && (!shot.asset_ids.length || shot.asset_ids.some(id => !digestPattern.test(project.assets.find(a => a.id === id)?.content_sha256 ?? "")))) throw new Error("Real capture or footage requires digest-bound source assets, not invented UI.");
  }
  if (plan.clock.kind === "voice" && !project.audio.voice_tracks.some(t => t.id === (plan.clock as Extract<ProductionClock,{kind:"voice"}>).voice_track_id)) throw new Error("Voice clock unavailable.");
  if (plan.clock.kind === "music") {
    const clock = plan.clock;
    if (!project.assets.some(a => a.id === clock.asset_id && a.media_type.startsWith("audio/") && a.content_sha256)
      || !clock.beats.length || clock.beats.length > 20000 || clock.beats.some((at,i) => !Number.isFinite(seconds(at)) || seconds(at) < 0 || (i > 0 && seconds(at) <= seconds(clock.beats[i-1])))) throw new Error("Music clock needs a measured asset and ordered beats.");
  }
  if (plan.approval) {
    textBudget(plan.approval.reviewer,200,"reviewer"); textBudget(plan.approval.note,2000,"approval note");
    if (plan.approval.content_sha256 !== await planContentDigest(plan)) throw new Error("Plan approval is stale.");
  }
}
import { proposeNativeSourceRelink } from "./nativeSourceRelink";

/** Browser editorial mode uses the same Change contract; native mode calls Rust through IPC. */
export async function applyProductionDesignChange(project: Project, change: ProductionDesignChange): Promise<void> {
  const design = structuredClone(project.production_design ?? emptyProductionDesign());
  unlocked(project,null,["content"]);
  switch (change.type) {
    case "upsert_procedural_field":
    case "detach_procedural_field":
      await applyProceduralChange(project, change);
      return;
    case "upsert_product_hero":
    case "upsert_versioned_product_hero": {
      unlocked(project,change.scene_id,["content","position","style","timing","renderer"]);
      const scene = project.scenes.find(s => s.id === change.scene_id);
      if (!scene || scene.renderer !== "motion-canvas" || seconds(scene.duration) < 2) throw new Error("ProductHeroReveal needs a Motion Canvas scene of at least two seconds.");
      const existing = design.heroes.find(h => h.id === change.instance_id);
      const version = change.type === "upsert_versioned_product_hero" ? change.component_version : existing?.component_version ?? 1;
      const baseline = await realizeVersionedProductHero(change.instance_id, change.config, 1920, 1080, version);
      let nodes: CanvasNode[];
      if (existing) {
        if (existing.scene_id !== scene.id) throw new Error("Component cannot move scenes through an update.");
        nodes = mergeComponentNodes(existing.baseline,scene.nodes,baseline);
      } else {
        if (design.heroes.length >= 64 || design.heroes.some(h => h.scene_id === scene.id) || scene.nodes.some(n => baseline.some(b => n.id === b.id))) throw new Error("Component limit or identity collision.");
        nodes = [...scene.nodes,...structuredClone(baseline)];
      }
      const hero: ProductHeroInstance = {id:change.instance_id,scene_id:scene.id,component_version:version,config:structuredClone(change.config),baseline:structuredClone(baseline)};
      const index = design.heroes.findIndex(h => h.id === hero.id);
      if (index < 0) design.heroes.push(hero); else design.heroes[index] = hero;
      scene.nodes = nodes; scene.status = "draft"; break;
    }
    case "detach_product_hero": {
      const existing = design.heroes.find(h => h.id === change.instance_id);
      if (!existing) throw new Error("Component not found.");
      unlocked(project,existing.scene_id,["content"]);
      design.heroes = design.heroes.filter(h => h.id !== change.instance_id); break;
    }
    case "set_production_plan":
      if (change.plan) await validateProductionPlan(project,change.plan);
      design.plan = structuredClone(change.plan); break;
    case "set_delivery_recipe": {
      assertDeliveryProfileUnlocked(project, change.deliverable_profile_id);
      if (!project.deliverables.some(profile => profile.id === change.deliverable_profile_id)) throw new Error("The delivery profile no longer exists.");
      if (change.recipe) {
        validateDeliveryRecipe(project, change.deliverable_profile_id, change.recipe);
        const binding = recipeVoiceCutBinding(change.recipe);
        const previous = design.delivery_recipes?.[change.deliverable_profile_id];
        if (binding !== undefined && (binding !== recipeVoiceCutBinding(previous)
          || Boolean(previous?.original_mix) !== Boolean(change.recipe.original_mix)))
          await requireCurrentVoiceCut(project, project.deliverables.find(profile => profile.id === change.deliverable_profile_id)!, binding);
      }
      const recipes = { ...design.delivery_recipes };
      if (change.recipe) recipes[change.deliverable_profile_id] = structuredClone(change.recipe);
      else delete recipes[change.deliverable_profile_id];
      if (Object.keys(recipes).length) design.delivery_recipes = recipes;
      else delete design.delivery_recipes;
      break;
    }
    case "relink_native_capsule_source": {
      const relink = change.relink;
      unlocked(project, relink.scene_id, ["content"]);
      const capsule = proposeNativeSourceRelink(project, relink);
      design.capsules = design.capsules.map(current => current.id === capsule.id ? capsule : current);
      break;
    }
    case "upsert_native_capsule": {
      const capsule = change.capsule; unlocked(project,capsule.scene_id,["content"]);
      textBudget(capsule.label,256,"capsule label"); textBudget(capsule.native_editor_hint,256,"native editor label");
      const f = capsule.fidelity; textBudget(f.renderer,128,"renderer"); textBudget(f.renderer_version,128,"renderer version");
      if (!uuidPattern.test(capsule.id) || !project.scenes.some(s => s.id === capsule.scene_id) || !digestPattern.test(capsule.source_sha256)
        || !project.assets.some(a => a.id === capsule.source_asset_id && a.content_sha256 === capsule.source_sha256)
        || capsule.editable_parameters.length > 64 || f.losses.length > 128 || (f.evidence_sha256 !== null && !digestPattern.test(f.evidence_sha256))) throw new Error("Native capsule needs an existing digest-bound source asset.");
      capsule.editable_parameters.forEach(v => textBudget(v,2000,"parameter")); f.losses.forEach(v => textBudget(v,2000,"loss"));
      validateNativePropertyFidelity(capsule.property_fidelity ?? []);
      if ([f.visual,f.temporal,f.structural,f.editable].some(v => !["native","translated"].includes(v)) && !f.losses.length) throw new Error("Losses must be explicit.");
      const index = design.capsules.findIndex(c => c.id === capsule.id);
      if (index < 0) {
        if (design.capsules.length >= 256) throw new Error("Capsule budget exceeded.");
        design.capsules.push(structuredClone(capsule));
      } else {
        const originalScene = design.capsules[index].scene_id;
        if (originalScene !== capsule.scene_id) unlocked(project, originalScene, ["content"]);
        design.capsules[index] = structuredClone(capsule);
      }
      break;
    }
    case "apply_creative_patch": throw new Error("Use previewCreativePatch and the shared atomic patch handler.");
  }
  project.production_design = design;
}


/** Rust-mirrored editorial MetricEvidence. User-authored facts are not verified
 * measurements; the disclosure remains visible in native output and revisions. */
async function realizeMetricEvidence(id: string, config: HeroConfig, w: number, h: number): Promise<CanvasNode[]> {
  const portrait = h > w, square = h === w, wide = !portrait && !square;
  const scale = Math.min(w,h)/1080, left = w*.085;
  const fact = wrapCopy(config.headline, wide ? 11 : square ? 15 : 13, 3);
  const explanation = wrapCopy(config.body, wide ? 29 : square ? 32 : 30, 4);
  const factY = wide ? h*.255 : square ? h*.22 : h*.23;
  const factH = wide ? h*.43 : square ? h*.30 : h*.25;
  const factFont = wide ? 120 : square ? 94 : 118;
  const wordmarkY = wide ? h*.285 : square ? h*.565 : h*.54;
  const ruleY = wide ? h*.22 : square ? h*.615 : h*.605;
  const bodyY = wide ? h*.42 : square ? h*.68 : h*.65;
  const entries: Array<[string,string,number,number,number,number,number,number,number,number,number]> = [
    ["eyebrow",config.eyebrow,left,h*.085,w*.82,40*scale,23*scale,500,0,500,14*scale],
    ["headline",fact,left,factY,wide?w*.40:w*.82,factH,factFont*scale,700,120,1060,54*scale],
    ["body",explanation,wide?w*.62:left,bodyY,wide?w*.30:w*.82,wide?h*.28:h*.16,(wide?34:30)*scale,400,460,1260,24*scale],
    ["wordmark",config.wordmark,wide?w*.62:left,wordmarkY,wide?w*.30:w*.50,wide?h*.065:square?h*.050:h*.045,(wide?40:square?35:40)*scale,600,160,1460,26*scale],
    ["rule","",wide?w*.55:left,ruleY,wide?3*scale:w*.82,wide?h*.48:3*scale,0,400,600,1360,10*scale],
    ["disclosure","METRIC EVIDENCE / EDITORIAL STUDY · SOURCE NOT VERIFIED",left,h*.905,w*.83,28*scale,17*scale,400,740,1500,10*scale],
  ];
  return Promise.all(entries.map(async ([role,text,x,y,width,height,fontSize,weight,start,end,offset],index) => {
    const isText = role !== "rule";
    const node: CanvasNode = {
      id:await heroNodeId(id,role), name:"MetricEvidence / " + role,
      kind:isText?"text":"rectangle", parent_id:null, x,y,width,height,rotation_deg:0,opacity:1,
      text:isText?text:null, coordinate_space:"project_pixels", z_index:10+index,
      style:{fill:role==="headline"||role==="wordmark"||role==="rule"?config.accent:config.foreground,
        stroke:null,stroke_width:0,font_family:isText?"Instrument Sans Variable":null,
        font_size:isText?fontSize:null,font_weight:isText?weight:null,
        line_height:isText?1.12:null,blend_mode:"normal"},
      relations:[],property_locks:[],keyframes:[],
    };
    if (config.motion) node.keyframes = entryKeys(node,start,end,offset,0);
    return node;
  }));
}


/** Rust-mirrored editable single process step. Editorial authored copy only;
 * no product observation, source verification, recorded click or screenshot.
 */
async function realizeStepSequence(
  id: string, config: HeroConfig, w: number, h: number,
): Promise<CanvasNode[]> {
  const portrait=h>w, square=h===w, wide=!portrait&&!square;
  const scale=Math.min(w,h)/1080, left=w*.085;
  const title=wrapCopy(config.headline,wide?19:square?17:22,3);
  const explanation=wrapCopy(config.body,wide?36:square?37:38,4);
  const entries: Array<[
    string,string,number,number,number,number,number,number,number,number,number
  ]> = [
    ["eyebrow",config.eyebrow,left,h*.085,w*.82,h*.045,23*scale,500,0,500,14*scale],
    ["headline",title,wide?w*.53:square?w*.43:left,
      wide?h*.265:square?h*.27:h*.47,
      wide?w*.39:square?w*.48:w*.83,
      wide?h*.28:square?h*.30:h*.16,
      (wide?80:square?70:75)*scale,600,240,1120,50*scale],
    ["body",explanation,wide?w*.53:left,
      wide?h*.65:square?h*.69:h*.69,
      wide?w*.39:w*.83,wide?h*.17:h*.15,
      (wide?32:30)*scale,400,520,1380,22*scale],
    ["wordmark",config.wordmark,left,
      wide?h*.28:square?h*.28:h*.21,
      wide?w*.32:square?w*.30:w*.80,
      wide?h*.38:square?h*.29:h*.17,
      (wide?230:square?175:190)*scale*Math.min(1,3/Array.from(config.wordmark).length),700,120,850,58*scale],
    ["rule","",wide?w*.48:left,
      wide?h*.24:square?h*.63:h*.43,
      wide?3*scale:w*.83,wide?h*.52:3*scale,0,400,450,1300,12*scale],
    ["disclosure","STEP SEQUENCE / EDITORIAL STUDY · NOT AN OBSERVED WORKFLOW",
      left,h*.915,w*.84,h*.03,17*scale,400,780,1570,10*scale],
  ];
  return Promise.all(entries.map(async (
    [role,text,x,y,width,height,fontSize,weight,start,end,offset],index
  )=>{
    const isText=role!=="rule";
    const node:CanvasNode={
      id:await heroNodeId(id,role),
      name:"StepSequence / "+role,
      kind:isText?"text":"rectangle",
      parent_id:null,x,y,width,height,
      rotation_deg:0,opacity:1,
      text:isText?text:null,
      coordinate_space:"project_pixels",
      z_index:10+index,
      style:{
        fill:role==="wordmark"||role==="rule"?config.accent:config.foreground,
        stroke:null,stroke_width:0,
        font_family:isText?"Instrument Sans Variable":null,
        font_size:isText?fontSize:null,
        font_weight:isText?weight:null,
        line_height:isText?1.12:null,blend_mode:"normal",
      },
      relations:[],property_locks:[],keyframes:[],
    };
    if(config.motion)node.keyframes=entryKeys(node,start,end,offset,0);
    return node;
  }));
}
