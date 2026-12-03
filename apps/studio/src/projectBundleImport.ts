import { invoke } from "@tauri-apps/api/core";
import { canonicalRevision, projectionUuid, validProjectionRevision, type ProjectionRevision } from "./projectMutation";
import { isPortableImportSourceRefusal } from "./projectBundleImportError";
import { rendererLabels } from "./portableMaterialReport";
import type { PortableBundlePlan } from "./types";

export const BUNDLE_IMPORT_PREFIX = "motionwright.bundle-import-continuity/1/";
type StorageView = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;
type Invoke = (command: string, args: Record<string, unknown>) => Promise<unknown>;
export class PortableImportGrantError extends Error {
  constructor(reason: unknown) {
    super(typeof reason === "string" ? reason : reason instanceof Error ? reason.message : "Portable import permission was unavailable.");
    this.name = "PortableImportGrantError";
  }
}

export class PortableImportSourceChanged extends Error {
  constructor() {
    super("The portable backup changed. Inspect it again before importing.");
  }
}

interface RecoveredBundleImport {
  operation_id: string;
  project_id: string;
  generation: string;
  fingerprint: string;
  inspectedRevision: string;
}
interface RetainedBundleImport {
  schema: "motionwright.bundle-import-continuity/1";
  copyId: string;
  createdAt: number;
  path: string;
  plan: PortableBundlePlan;
}
export interface BundleImportCopy {
  key: string;
  raw: string;
  value: RetainedBundleImport | null;
  error: string | null;
}
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const exact = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const bytes = (value: string) => new TextEncoder().encode(value).length;
const materialNames = (value: unknown): boolean =>
  Array.isArray(value) && value.length <= 16 && new Set(value).size === value.length &&
  value.every(name => typeof name === "string" && name === name.trim() && name.length > 0 &&
    bytes(name) <= 256 && !/[\u0000-\u001f\u007f-\u009f]/.test(name));
const externalMaterials = (value: unknown): boolean =>
  record(value) && exact(value, ["fonts", "native_editors", "omitted_fonts", "omitted_editors"]) &&
  materialNames(value.fonts) && materialNames(value.native_editors) &&
  count(value.omitted_fonts) && count(value.omitted_editors);
function storageView(): StorageView {
  try { return window.localStorage; }
  catch { throw new Error("The portable import cannot be retained locally. Restore local storage before importing."); }
}
export function checkedBundlePlan(value: unknown): PortableBundlePlan {
  const keys = ["project_id", "title", "source_generation", "revision", "event_count",
    "blob_count", "total_blob_bytes", "rotates_generation", "fingerprint"];
  const hasNotes = record(value) && Object.hasOwn(value, "migration_notes");
  const hasRenderers = record(value) && Object.hasOwn(value, "required_renderers");
  const hasMaterials = record(value) && Object.hasOwn(value, "external_materials");
  if (hasNotes) keys.push("migration_notes");
  if (hasRenderers) keys.push("required_renderers");
  if (hasMaterials) keys.push("external_materials");
  if (!record(value) || !exact(value, keys)
    || (hasMaterials && !externalMaterials(value.external_materials))
    || (hasRenderers && (!Array.isArray(value.required_renderers)
      || value.required_renderers.length > Object.keys(rendererLabels).length
      || new Set(value.required_renderers).size !== value.required_renderers.length
      || !value.required_renderers.every(renderer =>
        typeof renderer === "string" && Object.hasOwn(rendererLabels, renderer))))
    || (hasNotes && (!Array.isArray(value.migration_notes)
      || value.migration_notes.length === 0 || value.migration_notes.length > 24
      || !value.migration_notes.every(note => typeof note === "string" && note.trim()
        && bytes(note) <= 512 && !/[\u0000-\u001f]/.test(note))))
    || !projectionUuid(value.project_id) || !projectionUuid(value.source_generation)
    || typeof value.title !== "string" || !value.title.trim() || bytes(value.title) > 200
    || !canonicalRevision(value.revision) || !canonicalRevision(value.total_blob_bytes)
    || !count(value.event_count) || !count(value.blob_count) || value.rotates_generation !== true
    || !digest(value.fingerprint)) {
    throw new Error("The portable project inspection is incomplete or unsupported. Inspect the original bundle again.");
  }
  return { ...(value as unknown as PortableBundlePlan) };
}
function retainedPath(path: unknown): string {
  if (typeof path !== "string" || !path.trim() || bytes(path) > 4096 || /[\u0000-\u001f]/.test(path)) {
    throw new Error("Enter the original project folder or archive path.");
  }
  return path.trim();
}
function decode(key: string, raw: string): RetainedBundleImport {
  if (bytes(raw) > 16_384) throw new Error("The retained portable import exceeds its supported size.");
  const value: unknown = JSON.parse(raw);
  if (!record(value) || !exact(value, ["schema", "copyId", "createdAt", "path", "plan"])
    || value.schema !== "motionwright.bundle-import-continuity/1" || !projectionUuid(value.copyId)
    || key !== BUNDLE_IMPORT_PREFIX + value.copyId || !count(value.createdAt)) {
    throw new Error("This retained portable import is unreadable. Its original bytes were preserved.");
  }
  return { schema: value.schema, copyId: value.copyId, createdAt: value.createdAt,
    path: retainedPath(value.path), plan: checkedBundlePlan(value.plan) };
}
export function readBundleImports(storage: StorageView = storageView()): { copies: BundleImportCopy[]; limited: boolean } {
  const copies: BundleImportCopy[] = [];
  let limited = storage.length > 4096;
  for (let index = 0; index < Math.min(storage.length, 4096); index++) {
    const key = storage.key(index);
    if (!key?.startsWith(BUNDLE_IMPORT_PREFIX)) continue;
    if (copies.length >= 64) { limited = true; break; }
    const raw = storage.getItem(key);
    if (raw === null) continue;
    try { copies.push({ key, raw, value: decode(key, raw), error: null }); }
    catch (error) { copies.push({ key, raw, value: null, error: String(error) }); }
  }
  copies.sort((a, b) => (b.value?.createdAt ?? 0) - (a.value?.createdAt ?? 0));
  return { copies, limited };
}
function currentCopy(copy: BundleImportCopy, storage: StorageView): RetainedBundleImport {
  if (storage.getItem(copy.key) !== copy.raw) throw new Error("This portable import copy changed in another window. Refresh it.");
  return decode(copy.key, copy.raw);
}
/** Only a new explicit action may dispatch. The UUID names a local continuity
 * copy; it is not a native request identity, grant or proof of a commit. */
export async function importBundleWithRetainedPlan(
  path: string, plan: PortableBundlePlan,
  dispatch: (path: string, fingerprint: string, beforeDispatch: () => void) => Promise<ProjectionRevision>,
  storage: StorageView = storageView(),
): Promise<{ identity: ProjectionRevision; copy: BundleImportCopy }> {
  const existing = readBundleImports(storage);
  if (existing.limited || existing.copies.length) {
    throw new Error("Review the retained portable import before starting another. Saved projects remain available.");
  }
  const retainedPlan = checkedBundlePlan(plan);
  // Dependency labels are preflight information. Recovery needs the original
  // fingerprint and project identity, which remain in the continuity copy.
  delete retainedPlan.external_materials;
  const value: RetainedBundleImport = { schema: "motionwright.bundle-import-continuity/1",
    copyId: crypto.randomUUID(), createdAt: Date.now(), path: retainedPath(path), plan: retainedPlan };
  const key = BUNDLE_IMPORT_PREFIX + value.copyId, raw = JSON.stringify(value);
  if (storage.getItem(key) !== null) throw new Error("This local import identity is occupied. Nothing was dispatched.");
  storage.setItem(key, raw);
  const copy: BundleImportCopy = { key, raw, value, error: null };
  const assertRetained = () => { currentCopy(copy, storage); };
  assertRetained();
  // Recheck the retained inspection once the owner grant returns.
  let identity: ProjectionRevision;
  try {
    identity = await dispatch(value.path, value.plan.fingerprint, assertRetained);
  } catch (reason) {
    if (reason instanceof PortableImportGrantError) {
      try { discardBundleImportCopy(copy, storage); }
      catch { /* Report the grant failure and preserve any replacement copy. */ }
    }
    if (isPortableImportSourceRefusal(reason, value.plan.fingerprint)) {
      discardBundleImportCopy(copy, storage);
      throw new PortableImportSourceChanged();
    }
    throw reason;
  }
  currentCopy(copy, storage);
  if (!validProjectionRevision(identity) || identity.project_id !== value.plan.project_id
    || identity.generation === value.plan.source_generation || identity.revision !== value.plan.revision) {
    throw new Error("The import reply does not match its inspected project. Check its original result; no import was repeated.");
  }
  return { identity, copy };
}
async function recoveryInvoke(command: string, args: Record<string, unknown>): Promise<unknown> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
    throw new Error("Portable import recovery requires the Motionwright desktop runtime.");
  }
  return invoke(command, args);
}
/** Read only the original SQLite/CAS marker. Never reopen the source folder,
 * request a grant, replay an import, or replace a current project document. */
export async function recoverRetainedBundleImport(
  copy: BundleImportCopy, call: Invoke = recoveryInvoke, storage: StorageView = storageView(),
): Promise<RecoveredBundleImport | null> {
  const value = currentCopy(copy, storage);
  const result = await call("recover_project_bundle_import", {
    request: { project_id: value.plan.project_id, fingerprint: value.plan.fingerprint },
  });
  currentCopy(copy, storage);
  if (result === null) return null;
  if (!record(result) || !exact(result, ["operation_id", "project_id", "generation", "fingerprint"])
    || !projectionUuid(result.operation_id) || result.project_id !== value.plan.project_id
    || !projectionUuid(result.generation) || result.generation === value.plan.source_generation
    || result.fingerprint !== value.plan.fingerprint) {
    throw new Error("The original import binding is inconsistent. Its continuity copy was preserved.");
  }
  return {
    operation_id: result.operation_id,
    project_id: result.project_id,
    generation: result.generation,
    fingerprint: result.fingerprint,
    inspectedRevision: value.plan.revision,
  };
}
/** Explicit removal only; canonical projects, CAS and commit markers remain. */
export function discardBundleImportCopy(copy: BundleImportCopy, storage: StorageView = storageView()): void {
  if (storage.getItem(copy.key) !== copy.raw) throw new Error("This portable import copy changed. Refresh it before removing it.");
  storage.removeItem(copy.key);
  if (storage.getItem(copy.key) !== null) throw new Error("The local portable import copy could not be removed.");
}
