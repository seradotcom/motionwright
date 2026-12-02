/** Local original-intent copies, never Native authority or a retry queue. */
import { sameValue } from "./creativeProduction";
import type { BlenderCycleIntent } from "./blenderCycleApi";
import type { BlenderLitIntent } from "./blenderLitApi";

export type BlenderOperation = {
  schema: "motionwright.blender.original-operation/1";
  kind: "cycle" | "lit";
  intent: BlenderCycleIntent | BlenderLitIntent;
  state: "prepared" | "sent" | "unconfirmed" | "completed" | "failed_known";
};
const PREFIX = "motionwright.blender-original.v1:";
const RELEASED_PREPARATION_PREFIX = "motionwright.blender-released-preparation.v1:";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^[0-9a-f]{64}$/;
function object(value: unknown): value is Record<string, unknown> { return !!value && typeof value === "object" && !Array.isArray(value); }
function uuid(value: unknown): value is string { return typeof value === "string" && UUID.test(value) && value !== "00000000-0000-0000-0000-000000000000"; }
function parse(value: unknown): BlenderOperation {
  if (!object(value) || value.schema !== "motionwright.blender.original-operation/1"
      || typeof value.kind !== "string" || !["cycle", "lit"].includes(value.kind)
      || typeof value.state !== "string" || !["prepared", "sent", "unconfirmed", "completed", "failed_known"].includes(value.state)
      || Object.keys(value).length !== 4 || !object(value.intent) || !object(value.intent.source)) throw new Error("An original Blender operation copy is invalid.");
  const source = value.intent.source, intent = value.intent;
  if (![source.project_id, source.generation, source.scene_id].every(uuid)
      || !Number.isSafeInteger(source.revision) || Number(source.revision) < 0
      || typeof intent.source_sha256 !== "string" || !HASH.test(intent.source_sha256)
      || typeof intent.request_id !== "string") throw new Error("The original Blender source identity is invalid.");
  if (value.kind === "cycle") {
    if (Object.keys(source).length !== 5 || !uuid(source.capsule_id) || Object.keys(intent).length !== 4
        || !intent.request_id.startsWith("blender-ui-") || !uuid(intent.request_id.slice(11))
        || typeof intent.annotation_body !== "string" || !/^[\x20-\x7e]+(?:\n[\x20-\x7e]+)?$/.test(intent.annotation_body)
        || intent.annotation_body.split("\n").some(line => line.length > 32)) throw new Error("The original Blender cycle copy is invalid.");
  } else if (Object.keys(source).length !== 4 || Object.keys(intent).length !== 4
      || !intent.request_id.startsWith("blit-ui-") || !uuid(intent.request_id.slice(8))
      || typeof intent.fingerprint !== "string" || !HASH.test(intent.fingerprint)) throw new Error("The original Blender still copy is invalid.");
  return structuredClone(value) as unknown as BlenderOperation;
}
function storageKey(value: BlenderOperation) {
  return PREFIX + value.intent.source.project_id + ":" + value.kind + ":" + value.intent.request_id;
}
function releasedPreparationKey(value: BlenderOperation): string {
  return RELEASED_PREPARATION_PREFIX + storageKey(value).slice(PREFIX.length);
}

const MAX_RETAINED_OPERATIONS = 64;
// Allow the historical roster's final admission to have raced a second window.
const MAX_RELEASE_MARKERS = MAX_RETAINED_OPERATIONS + 1;
const MAX_PROJECT_COPIES = MAX_RETAINED_OPERATIONS + MAX_RELEASE_MARKERS;
const RELEASED = "released";

function readOperationIndex(projectId: string) {
  if (!uuid(projectId)) throw new Error("The Blender operation project identity is invalid.");
  const storage = window.localStorage;
  if (storage.length > 8192) throw new Error("The local operation index exceeds its bounded reader.");
  const prefix = PREFIX + projectId + ":";
  const releasePrefix = RELEASED_PREPARATION_PREFIX + projectId + ":";
  const rows: BlenderOperation[] = [];
  let copies = 0, releaseMarkers = 0;
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key?.startsWith(releasePrefix)) releaseMarkers++;
    if (!key?.startsWith(prefix)) continue;
    if (++copies > MAX_PROJECT_COPIES) throw new Error("The retained Blender copies exceed their bounded reader.");
    const raw = storage.getItem(key);
    if (!raw || raw.length > 8192) throw new Error("An original Blender operation copy cannot be read.");
    const row = parse(JSON.parse(raw));
    if (storageKey(row) !== key) throw new Error("A Blender operation copy belongs to another original identity.");
    if (row.state === "prepared" && storage.getItem(releasedPreparationKey(row)) === RELEASED) continue;
    rows.push(row);
  }
  return { rows, copies, releaseMarkers };
}

export function readBlenderOperations(projectId: string): BlenderOperation[] {
  const { rows } = readOperationIndex(projectId);
  return rows.sort((a, b) => a.intent.source.revision - b.intent.source.revision || a.intent.request_id.localeCompare(b.intent.request_id));
}

/** The immutable operation key identifies the preparation. A release never
 * mutates that key, so an already-crossed barrier remains readable as sent. */
export function releaseBlenderPreparation(value: BlenderOperation & { state: "prepared" }): boolean {
  const planned = parse(value), storage = window.localStorage, key = storageKey(planned);
  const marker = releasedPreparationKey(planned);
  const before = storage.getItem(key);
  if (planned.state !== "prepared" || !before || before.length > 8192
    || !sameValue(parse(JSON.parse(before)), planned) || storage.getItem(marker) !== null) return false;
  if (readOperationIndex(planned.intent.source.project_id).releaseMarkers >= MAX_RELEASE_MARKERS)
    throw new Error("The local Blender preparation release index is full.");
  if (storage.getItem(key) !== before) return false;
  storage.setItem(marker, RELEASED);
  return storage.getItem(marker) === RELEASED && storage.getItem(key) === before;
}

function availableDispatch(value: BlenderOperation & { state: "sent" }) {
  const row = parse(value), key = storageKey(row);
  if (row.state !== "sent" || window.localStorage.getItem(key) !== null)
    throw new Error("Prepare a new Blender operation before dispatch.");
  const { rows, copies } = readOperationIndex(row.intent.source.project_id);
  if (rows.length >= MAX_RETAINED_OPERATIONS || copies >= MAX_PROJECT_COPIES)
    throw new Error("The local Blender operation index is full.");
  return { row, key };
}

export function assertBlenderDispatchAvailable(value: BlenderOperation & { state: "sent" }) {
  availableDispatch(value);
}

export function beginBlenderDispatch(value: BlenderOperation & { state: "sent" }) {
  const { row, key } = availableDispatch(value);
  writeOperation(row, key, null);
}

export function retainBlenderOperation(value: BlenderOperation): void {
  const row = parse(value), storage = window.localStorage, key = storageKey(row);
  const before = storage.getItem(key);
  if (!before || before.length > 8192) throw new Error("Retain the original Blender dispatch before recording its result.");
  const prior = parse(JSON.parse(before));
  if (prior.kind !== row.kind || !sameValue(prior.intent, row.intent))
    throw new Error("An original Blender request cannot change its source.");
  const allowed: Record<BlenderOperation["state"], readonly BlenderOperation["state"][]> = {
    prepared: [], sent: ["sent", "unconfirmed", "completed", "failed_known"],
    unconfirmed: ["unconfirmed", "completed", "failed_known"], completed: ["completed"], failed_known: ["failed_known"],
  };
  if (!allowed[prior.state].includes(row.state))
    throw new Error("The original Blender operation cannot return to a dispatchable state.");
  writeOperation(row, key, before);
}

function writeOperation(row: BlenderOperation, key: string, before: string | null) {
  const storage = window.localStorage;
  const encoded = JSON.stringify(row);
  if (encoded.length > 8192 || storage.getItem(key) !== before) throw new Error("The original Blender operation copy changed.");
  storage.setItem(key, encoded);
  if (storage.getItem(key) !== encoded) throw new Error("The original Blender operation could not be retained.");
}
