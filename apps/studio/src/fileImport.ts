import type { Project } from "./types";

/** The closed authored source contract; no digest, fidelity, or grant fields. */
export interface NativeCapsuleSourceSpec7 {
  name: string;
  media_type: string;
  capsule_id: string;
  scene_id: string;
  label: string;
  editable_parameters: string[];
  native_editor_hint: string;
}

export type FileImportIntent =
  | { kind: "asset"; name: string; media_type: string }
  | { kind: "voice"; name: string; media_type: string; label: string }
  | { kind: "native_capsule_source"; spec: NativeCapsuleSourceSpec7; expected_sha256?: string };

interface LegacyFileImportInput {
  kind: "asset" | "voice";
  path: string;
  name?: string | null;
  media_type?: string | null;
  label?: string | null;
}

export type FileImportInput = LegacyFileImportInput
  | { kind: "native_capsule_source"; path: string; spec: NativeCapsuleSourceSpec7; expected_sha256?: string };

type SavedInput = Required<LegacyFileImportInput>
  | Extract<FileImportInput, { kind: "native_capsule_source" }>;
interface FileImportStamp { project_id: string; generation: string; revision: number; }
export type FileImportPrepareRequest = FileImportStamp & SavedInput;
export interface PreparedFileImport extends FileImportStamp {
  schema: "motionwright.file-import-preparation/1";
  path: string;
  intent: FileImportIntent;
}
export interface FileImportRecoveryRequest extends FileImportStamp {
  request_id: string;
  intent: FileImportIntent;
}
export interface FileImportDispatchRequest extends FileImportRecoveryRequest {
  path: string;
  effect_grant: string;
}
export interface FileImportCopy {
  schema: "motionwright.file-import-intent/1";
  request_id: string;
  created_at: number;
  preparation: PreparedFileImport;
  input: SavedInput;
}
export interface RetainedFileImport { key: string; raw: string; copy: FileImportCopy; }
export type FileImportEntry =
  | { kind: "retained"; retained: RetainedFileImport }
  | { kind: "invalid"; key: string; raw: string; error: string };
export interface FileImportsRead {
  copies: FileImportEntry[];
  limited: boolean;
  error: string | null;
}
export type FileImportRead =
  | { kind: "empty" }
  | { kind: "retained"; retained: RetainedFileImport }
  | { kind: "invalid"; key: string; raw: string; error: string }
  | { kind: "unreadable"; error: string };
export interface FileImportReceipt {
  schema: "motionwright.file-import-receipt/1";
  request_id: string;
  intent: FileImportIntent;
  project: Project;
  replayed: boolean;
}
export type FileImportStorage = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;
export interface FileImportTransport {
  prepare(request: FileImportPrepareRequest): Promise<unknown>;
  grant(preparation: PreparedFileImport): Promise<unknown>;
  dispatch(kind: FileImportIntent["kind"], request: FileImportDispatchRequest): Promise<unknown>;
  recover(request: FileImportRecoveryRequest): Promise<unknown>;
  current(projectId: string): Promise<Project>;
}

export const FILE_IMPORT_PREFIX = "motionwright.file-import.intent.v1:";
export const FILE_IMPORT_CHANGED = "motionwright:file-import-copy-changed";
const MAX_COPY_BYTES = 65_536;
// A native copy retains the complete spec twice (authored input and prepared
// intent). Two 64-KiB paths plus both maximum specs fit even with JSON escaping.
// Legacy asset/voice copies keep their existing 64-KiB boundary.
const MAX_NATIVE_COPY_BYTES = 2_097_152;
const MAX_IMPORT_COPIES = 128;
const MAX_STORAGE_KEYS = 4_096;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const textBytes = (value: string) => new TextEncoder().encode(value).length;
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const keys = (value: Record<string, unknown>, expected: string[]) =>
  Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));

function uuid(value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value) || value === NIL_UUID) {
    throw new Error("The import needs a canonical, non-empty identity.");
  }
  return value;
}

function boundedText(value: unknown, max: number, allowEmpty = false): string {
  if (typeof value !== "string" || (!allowEmpty && !value.length) || value.includes("\0")
      || value.length > max || textBytes(value) > max) {
    throw new Error("The import contains invalid or unsupported text.");
  }
  return value;
}

function nativeText(value: unknown, max: number, label: string, design = false): string {
  // Rust strings contain Unicode scalar values, and Rust trim/is_whitespace
  // use White_Space rather than JavaScript's different trim/\s character set.
  if (typeof value !== "string" || value.length > max || /[\uD800-\uDFFF]/u.test(value)
      || textBytes(value) > max || !/[^\p{White_Space}]/u.test(value)
      || (design && /\p{Cc}/u.test(value.replace(/\n/g, "")))) {
    throw new Error(`The native source ${label} is empty, invalid, or exceeds ${max} UTF-8 bytes.`);
  }
  return value;
}

/** Validate the seven authored fields without trimming, inferring, or sorting. */
export function parseNativeCapsuleSourceSpec(value: unknown): NativeCapsuleSourceSpec7 {
  if (!record(value) || !keys(value, ["name", "media_type", "capsule_id", "scene_id", "label", "editable_parameters", "native_editor_hint"])
      || !Array.isArray(value.editable_parameters) || value.editable_parameters.length > 64) {
    throw new Error("The native source needs exactly its seven authored fields and at most 64 editable parameters.");
  }
  const name = nativeText(value.name, 512, "name");
  const media_type = nativeText(value.media_type, 255, "media type");
  if (/\p{White_Space}/u.test(media_type)) throw new Error("The native source media type cannot contain whitespace.");
  return {
    name, media_type, capsule_id: uuid(value.capsule_id), scene_id: uuid(value.scene_id),
    label: nativeText(value.label, 256, "label", true),
    editable_parameters: Array.from(value.editable_parameters, parameter => nativeText(parameter, 2_000, "editable parameter", true)),
    native_editor_hint: nativeText(value.native_editor_hint, 256, "editor hint", true),
  };
}

export function sameNativeCapsuleSourceSpec(a: NativeCapsuleSourceSpec7, b: NativeCapsuleSourceSpec7): boolean {
  return a.name === b.name && a.media_type === b.media_type && a.capsule_id === b.capsule_id
    && a.scene_id === b.scene_id && a.label === b.label && a.native_editor_hint === b.native_editor_hint
    && a.editable_parameters.length === b.editable_parameters.length
    && a.editable_parameters.every((parameter, index) => parameter === b.editable_parameters[index]);
}

export function fileImportIntentName(value: FileImportIntent): string {
  return value.kind === "native_capsule_source" ? value.spec.name : value.name;
}

export function fileImportIntentMediaType(value: FileImportIntent): string {
  return value.kind === "native_capsule_source" ? value.spec.media_type : value.media_type;
}

function stamp(value: Record<string, unknown>): FileImportStamp {
  if (!Number.isSafeInteger(value.revision) || (value.revision as number) < 0
      || (value.revision as number) >= Number.MAX_SAFE_INTEGER) {
    throw new Error("The import revision cannot be represented safely.");
  }
  return { project_id: uuid(value.project_id), generation: uuid(value.generation), revision: value.revision as number };
}

/** Optional digest lives outside the seven authored metadata fields. */
function nativeKeys(value: Record<string, unknown>, base: string[]): boolean {
  return keys(value, Object.hasOwn(value, "expected_sha256") ? [...base, "expected_sha256"] : base);
}
function nativeDigest(value: Record<string, unknown>): { expected_sha256?: string } {
  if (!Object.hasOwn(value, "expected_sha256")) return {};
  const digest = value.expected_sha256;
  if (typeof digest !== "string" || digest.length !== 64 || !/^[0-9a-f]{64}$/.test(digest)) {
    throw new Error("The expected native source SHA-256 is invalid.");
  }
  return { expected_sha256: digest };
}

function savedInput(input: FileImportInput): SavedInput {
  if (input.kind === "native_capsule_source") {
    if (!nativeKeys(input as unknown as Record<string, unknown>, ["kind", "path", "spec"])) {
      throw new Error("The native source input contains unsupported fields.");
    }
    const path = boundedText(input.path, MAX_COPY_BYTES);
    if (!path.trim()) throw new Error("Choose the original native source file.");
    return { kind: input.kind, path, spec: parseNativeCapsuleSourceSpec(input.spec), ...nativeDigest(input as unknown as Record<string, unknown>) };
  }
  if (input.kind !== "asset" && input.kind !== "voice") throw new Error("The import kind is unsupported.");
  const optional = (value: unknown) => value == null ? null : boundedText(value, MAX_COPY_BYTES, true);
  const result = { kind: input.kind, path: boundedText(input.path, MAX_COPY_BYTES),
    name: optional(input.name), media_type: optional(input.media_type), label: optional(input.label) };
  if (!result.path.trim() || (result.kind === "asset" && result.label !== null)) {
    throw new Error("Choose the original file and its matching import kind.");
  }
  return result;
}

function intent(value: unknown): FileImportIntent {
  if (record(value) && value.kind === "native_capsule_source") {
    if (!nativeKeys(value, ["kind", "spec"])) throw new Error("The prepared native source metadata is invalid.");
    return { kind: value.kind, spec: parseNativeCapsuleSourceSpec(value.spec), ...nativeDigest(value) };
  }
  if (!record(value) || (value.kind !== "asset" && value.kind !== "voice")
      || !keys(value, value.kind === "voice" ? ["kind", "name", "media_type", "label"] : ["kind", "name", "media_type"])) {
    throw new Error("The prepared file metadata is invalid.");
  }
  const name = boundedText(value.name, 512);
  const media_type = boundedText(value.media_type, 255);
  if (!name.trim()) throw new Error("The prepared file name is empty.");
  if (/\s/.test(media_type) || (value.kind === "voice" && !media_type.startsWith("audio/"))) {
    throw new Error("The prepared media type is invalid.");
  }
  if (value.kind === "asset") return { kind: "asset", name, media_type };
  const label = boundedText(value.label, 256);
  if (!label.trim()) throw new Error("The prepared voice label is empty.");
  return { kind: "voice", name, media_type, label };
}

function sameIntent(a: FileImportIntent, b: FileImportIntent): boolean {
  if (a.kind === "native_capsule_source" || b.kind === "native_capsule_source") {
    return a.kind === "native_capsule_source" && b.kind === "native_capsule_source"
      && sameNativeCapsuleSourceSpec(a.spec, b.spec) && a.expected_sha256 === b.expected_sha256;
  }
  return a.kind === b.kind && a.name === b.name && a.media_type === b.media_type
    && (a.kind !== "voice" || (b.kind === "voice" && a.label === b.label));
}

function prepared(value: unknown): PreparedFileImport {
  if (!record(value) || !keys(value, ["schema", "project_id", "generation", "revision", "path", "intent"])
      || value.schema !== "motionwright.file-import-preparation/1") {
    throw new Error("The desktop returned an unsupported import preparation.");
  }
  const path = boundedText(value.path, MAX_COPY_BYTES);
  if (path !== path.trim()) throw new Error("The prepared path differs from the selected file.");
  return { schema: value.schema, ...stamp(value), path, intent: intent(value.intent) };
}

function matchesInput(preparation: PreparedFileImport, input: SavedInput): void {
  if (input.kind === "native_capsule_source" || preparation.intent.kind === "native_capsule_source") {
    if (preparation.path !== input.path.trim() || input.kind !== "native_capsule_source"
        || preparation.intent.kind !== "native_capsule_source"
        || !sameNativeCapsuleSourceSpec(preparation.intent.spec, input.spec)
        || preparation.intent.expected_sha256 !== input.expected_sha256) {
      throw new Error("The prepared native source differs from the authored input. Keep the original input.");
    }
    return;
  }
  if (preparation.path !== input.path.trim() || preparation.intent.kind !== input.kind
      || (input.name?.trim() && input.name.trim() !== preparation.intent.name)
      || (input.media_type?.trim() && input.media_type.trim() !== preparation.intent.media_type)
      || (input.kind === "voice" && input.label?.trim()
        && (preparation.intent.kind !== "voice" || preparation.intent.label !== input.label.trim()))) {
    throw new Error("The prepared metadata differs from the selected import. Keep the original input.");
  }
}

function legacyFileImportKey(projectId: string): string { return FILE_IMPORT_PREFIX + uuid(projectId); }
export function fileImportProjectPrefix(projectId: string): string { return legacyFileImportKey(projectId) + ":"; }
export function fileImportKey(projectId: string, requestId: string): string {
  return fileImportProjectPrefix(projectId) + uuid(requestId);
}

function belongsToProject(key: string, projectId: string): boolean {
  // Invalid request suffixes still belong to this exact project namespace.
  // Their original key and bytes remain available for explicit download/removal.
  return key === legacyFileImportKey(projectId) || key.startsWith(fileImportProjectPrefix(projectId));
}

function localStorageForImport(): FileImportStorage {
  try { return window.localStorage; }
  catch { throw new Error("The import request cannot be retained locally. Restore local storage before importing."); }
}

function decode(key: string, raw: string): FileImportCopy {
  const sizeError = "The retained import exceeds its supported size. Its original copy was preserved.";
  if (raw.length > MAX_NATIVE_COPY_BYTES || textBytes(raw) > MAX_NATIVE_COPY_BYTES) throw new Error(sizeError);
  const value: unknown = JSON.parse(raw);
  if (!record(value) || !keys(value, ["schema", "request_id", "created_at", "preparation", "input"])
      || value.schema !== "motionwright.file-import-intent/1" || !Number.isSafeInteger(value.created_at)
      || (value.created_at as number) < 0 || !record(value.input)
      || !(value.input.kind === "native_capsule_source" ? nativeKeys(value.input, ["kind", "path", "spec"]) : keys(value.input, ["kind", "path", "name", "media_type", "label"]))) {
    throw new Error("The retained import is unreadable. Its original copy was preserved.");
  }
  if (value.input.kind !== "native_capsule_source" && (raw.length > MAX_COPY_BYTES || textBytes(raw) > MAX_COPY_BYTES)) {
    throw new Error(sizeError);
  }
  const preparation = prepared(value.preparation);
  const input = savedInput(value.input as unknown as FileImportInput);
  matchesInput(preparation, input);
  const requestId = uuid(value.request_id);
  if (key !== legacyFileImportKey(preparation.project_id) && key !== fileImportKey(preparation.project_id, requestId)) {
    throw new Error("The retained import identity differs from its key. Its original copy was preserved.");
  }
  return { schema: value.schema, request_id: requestId, created_at: value.created_at as number, preparation, input };
}

/** A bounded view of independent recovery copies, never an atomic storage snapshot. */
export function readFileImports(projectId: string, storage?: FileImportStorage): FileImportsRead {
  const copies: FileImportEntry[] = [];
  let limited = false;
  let error: string | null = null;
  try {
    const legacyKey = legacyFileImportKey(projectId);
    const target = storage ?? localStorageForImport();
    const read = (key: string, raw: string) => {
      try { copies.push({ kind: "retained", retained: { key, raw, copy: decode(key, raw) } }); }
      catch (reason) { copies.push({ kind: "invalid", key, raw, error: errorText(reason) }); }
    };
    // This known legacy location is checked even if unrelated keys exhaust the scan budget.
    const legacyRaw = target.getItem(legacyKey);
    if (legacyRaw !== null) read(legacyKey, legacyRaw);
    const count = target.length;
    if (!Number.isSafeInteger(count) || count < 0) throw new Error("The saved import index could not be read.");
    limited = count > MAX_STORAGE_KEYS;
    const indexed = new Set<string>();
    for (let index = 0; index < Math.min(count, MAX_STORAGE_KEYS); index++) {
      const key = target.key(index);
      if (key === null || indexed.has(key)) { limited = true; continue; }
      indexed.add(key);
      if (key === legacyKey || !belongsToProject(key, projectId)) continue;
      if (copies.length >= MAX_IMPORT_COPIES) { limited = true; break; }
      const raw = target.getItem(key);
      if (raw === null) { limited = true; continue; }
      read(key, raw);
    }
    if (target.length !== count) limited = true;
  } catch (reason) { error = errorText(reason); }
  const entryKey = (entry: FileImportEntry) => entry.kind === "retained" ? entry.retained.key : entry.key;
  const entryTime = (entry: FileImportEntry) => entry.kind === "retained" ? entry.retained.copy.created_at : 0;
  copies.sort((a, b) => entryTime(b) - entryTime(a) || entryKey(a).localeCompare(entryKey(b)));
  return { copies, limited, error };
}

/** Compatibility for a single visible copy; callers choosing entries use readFileImports. */
export function readFileImport(projectId: string, storage?: FileImportStorage): FileImportRead {
  const result = readFileImports(projectId, storage);
  if (result.error !== null || result.limited) {
    return { kind: "unreadable", error: result.error ?? "The saved import list is incomplete. Refresh it before starting an import." };
  }
  if (result.copies.length > 1) return { kind: "unreadable", error: "Choose the original request from the saved import list." };
  return result.copies[0] ?? { kind: "empty" };
}

function changed(projectId: string): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(FILE_IMPORT_CHANGED, { detail: projectId }));
}

export function assertNoFileImport(projectId: string, storage?: FileImportStorage): void {
  const state = readFileImports(projectId, storage);
  if (state.error !== null) throw new Error(state.error);
  if (state.limited) throw new Error("The saved import list is incomplete. Refresh or review its copies before starting another import.");
  if (state.copies.length !== 0) throw new Error("This project has a retained import. Check its original result or explicitly remove its local recovery copy before starting another.");
}

/** This guards this view's saved intent. It is not a cross-window lock or backend CAS. */
export function requireFileImport(retained: RetainedFileImport, storage?: FileImportStorage): FileImportCopy {
  const saved = (storage ?? localStorageForImport()).getItem(retained.key);
  if (saved !== retained.raw) throw new Error("The retained import changed or became unavailable. No further import was sent.");
  const original = decode(retained.key, retained.raw);
  if (JSON.stringify(original) !== JSON.stringify(retained.copy)) {
    throw new Error("The import in this view differs from its retained original. Reload the recovery copy.");
  }
  return original;
}

export function retainFileImport(
  preparation: PreparedFileImport, input: FileImportInput, storage?: FileImportStorage,
  requestId: string = crypto.randomUUID(), createdAt = Date.now(),
): RetainedFileImport {
  const target = storage ?? localStorageForImport();
  const normalized = prepared(preparation);
  const originalInput = savedInput(input);
  matchesInput(normalized, originalInput);
  const key = fileImportKey(normalized.project_id, requestId);
  const raw = JSON.stringify({ schema: "motionwright.file-import-intent/1", request_id: requestId,
    created_at: createdAt, preparation: normalized, input: originalInput });
  const copy = decode(key, raw);
  // This precheck helps this view, but cannot exclude another window. Distinct
  // operation keys preserve both requests if two windows pass it together.
  assertNoFileImport(normalized.project_id, target);
  if (target.getItem(key) !== null) throw new Error("This import request identity is already retained. No import was dispatched.");
  target.setItem(key, raw);
  const retained = { key, raw, copy };
  requireFileImport(retained, target);
  changed(normalized.project_id);
  return retained;
}

/** Remove the exact local recovery copy. Any committed import remains in the Store. */
export function removeFileImport(projectId: string, key: string, expectedRaw: string, storage?: FileImportStorage): void {
  const target = storage ?? localStorageForImport();
  if (!belongsToProject(key, projectId)) throw new Error("The recovery copy key belongs to another project.");
  // Cooperating windows never rewrite an operation key. This comparison is a
  // continuity guard, not atomic compare-and-delete for arbitrary storage writers.
  if (target.getItem(key) !== expectedRaw) throw new Error("The recovery copy changed. Read its current contents before removing it.");
  target.removeItem(key);
  changed(projectId);
  if (target.getItem(key) !== null) throw new Error("The local recovery copy is still present. Its project result was not changed.");
}

function recoveryRequest(copy: FileImportCopy): FileImportRecoveryRequest {
  const { project_id, generation, revision } = copy.preparation;
  return { project_id, generation, revision, request_id: copy.request_id, intent: structuredClone(copy.preparation.intent) };
}

function projectEnvelope(value: unknown): Project {
  if (!record(value) || !Number.isSafeInteger(value.revision) || (value.revision as number) < 0
      || typeof value.title !== "string" || !Array.isArray(value.scenes) || !Array.isArray(value.assets)
      || !Array.isArray(value.deliverables) || !Array.isArray(value.branches) || !Array.isArray(value.branch_workspaces)) {
    throw new Error("The imported project has an invalid revision envelope. Keep its recovery copy.");
  }
  uuid(value.id); uuid(value.generation); uuid(value.active_branch);
  return value as unknown as Project;
}

export function parseFileImportReceipt(value: unknown, copy: FileImportCopy): FileImportReceipt {
  if (!record(value) || !keys(value, ["schema", "request_id", "intent", "project", "replayed"])
      || value.schema !== "motionwright.file-import-receipt/1" || value.request_id !== copy.request_id
      || typeof value.replayed !== "boolean") throw new Error("The import response does not identify the retained request. Keep its recovery copy.");
  const returnedIntent = intent(value.intent);
  const project = projectEnvelope(value.project);
  if (!sameIntent(returnedIntent, copy.preparation.intent) || project.id !== copy.preparation.project_id
      || project.generation !== copy.preparation.generation || project.revision !== copy.preparation.revision + 1) {
    throw new Error("The import receipt differs from the original request. Keep its recovery copy.");
  }
  if (returnedIntent.kind === "native_capsule_source" && returnedIntent.expected_sha256) {
    const spec = returnedIntent.spec, digest = returnedIntent.expected_sha256;
    const capsules = (project.production_design?.capsules ?? []).filter(c => c.id === spec.capsule_id && c.scene_id === spec.scene_id);
    if (capsules.length !== 1 || capsules[0].source_sha256 !== digest
        || project.assets.filter(a => a.id === capsules[0].source_asset_id && a.content_sha256 === digest).length !== 1) {
      throw new Error("The import receipt does not bind the authored source SHA-256. Keep its recovery copy.");
    }
  }
  return { schema: value.schema, request_id: copy.request_id, intent: returnedIntent, project, replayed: value.replayed };
}

async function currentAfterReceipt(receipt: FileImportReceipt, visible: Project, port: FileImportTransport): Promise<Project> {
  const current = projectEnvelope(await port.current(receipt.project.id));
  if (current.id !== receipt.project.id || current.generation !== receipt.project.generation
      || current.revision < Math.max(receipt.project.revision, visible.revision)) {
    throw new Error("The current project could not be reconciled with the import. Keep its recovery copy and reopen the project.");
  }
  return current;
}

export async function importFileWithRetention(
  project: Project, input: FileImportInput, port: FileImportTransport, storage?: FileImportStorage,
): Promise<{ project: Project; retained: RetainedFileImport }> {
  assertNoFileImport(project.id, storage);
  const originalInput = savedInput(input);
  const request = { ...stamp({ project_id: project.id, generation: project.generation, revision: project.revision }), ...originalInput };
  // Preparation checks only the project stamp and lexical metadata, without source I/O or an effect grant.
  const preparation = prepared(await port.prepare(structuredClone(request)));
  if (preparation.project_id !== project.id || preparation.generation !== project.generation || preparation.revision !== project.revision) {
    throw new Error("The prepared import belongs to another project revision.");
  }
  const retained = retainFileImport(preparation, originalInput, storage);
  requireFileImport(retained, storage);
  let grant: unknown;
  try {
    grant = await port.grant(structuredClone(preparation));
  } catch (reason) {
    // The grant is a separate command. This invocation never sent an import.
    try { removeFileImport(project.id, retained.key, retained.raw, storage); }
    catch { /* Report the original grant failure and preserve any replacement copy. */ }
    throw reason;
  }
  if (!record(grant) || grant.effect !== "import_local" || grant.project_id !== project.id
      || grant.generation !== project.generation || grant.revision !== project.revision || grant.one_time !== true) {
    throw new Error("The import grant does not match the original request. Keep its recovery copy.");
  }
  const token = uuid(grant.token);
  const original = requireFileImport(retained, storage);
  const receipt = parseFileImportReceipt(await port.dispatch(original.preparation.intent.kind,
    { ...recoveryRequest(original), path: original.preparation.path, effect_grant: token }), original);
  const current = await currentAfterReceipt(receipt, project, port);
  // The caller clears only after its existing mutation coordinator publishes current.
  return { project: current, retained };
}

export async function recoverFileImportWithRetention(
  project: Project, retained: RetainedFileImport, port: FileImportTransport, storage?: FileImportStorage,
): Promise<Project | null> {
  const original = requireFileImport(retained, storage);
  if (project.id !== original.preparation.project_id || project.generation !== original.preparation.generation) {
    throw new Error("This copy belongs to a different project authority. Preserve or download it; it cannot be used by this project generation.");
  }
  const value = await port.recover(recoveryRequest(original));
  if (value === null) return null;
  return currentAfterReceipt(parseFileImportReceipt(value, original), project, port);
}

/** JSON escaping preserves even damaged UTF-16 localStorage contents for manual recovery. */
export function fileImportDownload(projectId: string, raw: string): string {
  return JSON.stringify({ schema: "motionwright.file-import-local-copy/1", project_id: uuid(projectId), raw }, null, 2) + "\n";
}
