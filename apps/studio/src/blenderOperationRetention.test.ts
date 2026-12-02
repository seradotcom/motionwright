import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { beginBlenderDispatch, readBlenderOperations, releaseBlenderPreparation, retainBlenderOperation, type BlenderOperation } from "./blenderOperationRetention";

const project = "11111111-1111-4111-8111-111111111111";
const generation = "22222222-2222-4222-8222-222222222222";
const scene = "33333333-3333-4333-8333-333333333333";
const capsule = "44444444-4444-4444-8444-444444444444";
const request = "55555555-5555-4555-8555-555555555555";
let entries: Map<string, string>;
let onSet: ((key: string) => void) | undefined;
function original(kind: "lit" | "cycle" = "cycle"): BlenderOperation {
  const source = { project_id: project, generation, scene_id: scene, revision: 7 };
  const base = { schema: "motionwright.blender.original-operation/1" as const, state: "prepared" as const };
  return kind === "cycle" ? { ...base, kind, intent: { source: { ...source, capsule_id: capsule },
    source_sha256: "a".repeat(64), request_id: "blender-ui-" + request, annotation_body: "EDITED" } }
    : { ...base, kind, intent: { source, source_sha256: "b".repeat(64),
      fingerprint: "c".repeat(64), request_id: "blit-ui-" + request } };
}
beforeEach(() => {
  entries = new Map();
  onSet = undefined;
  vi.stubGlobal("window", { localStorage: {
    get length() { return entries.size; }, key: (i: number) => [...entries.keys()][i] ?? null,
    getItem: (k: string) => entries.get(k) ?? null,
    setItem: (k: string, v: string) => {
      entries.set(k, v);
      onSet?.(k);
    },
  } });
});
afterEach(() => vi.unstubAllGlobals());

function seedLegacyPreparation(value: BlenderOperation = original()) {
  const key = "motionwright.blender-original.v1:" + project + ":" + value.kind + ":" + value.intent.request_id;
  entries.set(key, JSON.stringify(value));
  return key;
}

it.each(["cycle", "lit"] as const)("writes exactly one sent %s original before dispatch, then updates it without replay", kind => {
  const value = { ...original(kind), state: "sent" as const };
  expect(() => retainBlenderOperation({ ...value, state: "unconfirmed" })).toThrow();
  beginBlenderDispatch(value);
  expect(entries.size).toBe(1);
  expect(readBlenderOperations(project)).toEqual([value]);
  expect(() => beginBlenderDispatch(value)).toThrow();
  retainBlenderOperation({ ...value, state: "unconfirmed" });
  expect(readBlenderOperations(project)).toEqual([{ ...value, state: "unconfirmed" }]);
  expect(() => beginBlenderDispatch(value)).toThrow();
  expect(() => retainBlenderOperation({ ...value, state: "sent" })).toThrow();
  expect(() => retainBlenderOperation({ ...value, intent: { ...value.intent, source_sha256: "d".repeat(64) } })).toThrow();
  retainBlenderOperation({ ...value, state: "completed" });
  expect(() => retainBlenderOperation({ ...value, state: "unconfirmed" })).toThrow();
  expect(readBlenderOperations(project)).toEqual([{ ...value, state: "completed" }]);
});

it("releases an exact legacy preparation using one small marker and preserves a concurrent dispatch", () => {
  const value = { ...original("lit"), state: "prepared" as const };
  const key = seedLegacyPreparation(value);
  const before = entries.get(key);
  for (let index = 1; index < 64; index++) {
    seedLegacyPreparation({ ...value, intent: { ...value.intent, request_id: "blit-ui-" + crypto.randomUUID() } });
  }
  const next = { ...value, state: "sent" as const, intent: {
    ...value.intent, request_id: "blit-ui-" + crypto.randomUUID(),
  } };
  expect(() => beginBlenderDispatch(next)).toThrow(/index is full/);
  expect(releaseBlenderPreparation({ ...value, intent: { ...value.intent, source_sha256: "e".repeat(64) } })).toBe(false);
  expect(releaseBlenderPreparation(value)).toBe(true);
  expect(entries.get(key)).toBe(before);
  const marker = [...entries].find(([name]) => name.startsWith("motionwright.blender-released-preparation.v1:"));
  expect(marker?.[1]).toBe("released");
  expect(() => beginBlenderDispatch({ ...value, state: "sent" })).toThrow();
  beginBlenderDispatch(next);
  expect(readBlenderOperations(project)).toHaveLength(64);

  entries.set(key, JSON.stringify({ ...value, state: "sent" }));
  const retained = readBlenderOperations(project);
  expect(retained).toHaveLength(65);
  expect(retained).toContainEqual({ ...value, state: "sent" });
  expect(releaseBlenderPreparation(value)).toBe(false);
  retainBlenderOperation({ ...value, state: "unconfirmed" });
  expect(readBlenderOperations(project)).toContainEqual({ ...value, state: "unconfirmed" });
});

it("does not acknowledge release when a legacy window crosses dispatch during the marker write", () => {
  const value = { ...original("lit"), state: "prepared" as const };
  const key = seedLegacyPreparation(value);
  const sent = { ...value, state: "sent" as const };
  onSet = marker => {
    if (marker.startsWith("motionwright.blender-released-preparation.v1:"))
      entries.set(key, JSON.stringify(sent));
  };
  expect(releaseBlenderPreparation(value)).toBe(false);
  expect(readBlenderOperations(project)).toEqual([sent]);
});

it("keeps the legacy and new retained rosters bounded without deleting evidence", () => {
  const value = original("lit");
  const distinct = () => ({ ...value, intent: { ...value.intent, request_id: "blit-ui-" + crypto.randomUUID() } });
  for (let i = 0; i < 65; i++) {
    const old = { ...distinct(), state: "prepared" as const };
    seedLegacyPreparation(old);
    expect(releaseBlenderPreparation(old)).toBe(true);
  }
  const extra = { ...distinct(), state: "prepared" as const };
  const extraKey = seedLegacyPreparation(extra);
  expect(() => releaseBlenderPreparation(extra)).toThrow(/release index is full/);
  expect(entries.has(extraKey)).toBe(true);
  for (let i = 0; i < 63; i++) beginBlenderDispatch({ ...distinct(), state: "sent" });
  expect(readBlenderOperations(project)).toHaveLength(64);
  expect(() => beginBlenderDispatch({ ...distinct(), state: "sent" })).toThrow(/index is full/);
  seedLegacyPreparation(distinct());
  expect(() => readBlenderOperations(project)).toThrow(/exceed their bounded reader/);
  expect(entries.has(extraKey)).toBe(true);
});

it("refuses corrupt or foreign copies and never inherits authority from them", () => {
  const value = original();
  const key = seedLegacyPreparation(value);
  entries.set(key, JSON.stringify({ ...value, state: ["prepared"] }));
  expect(() => readBlenderOperations(project)).toThrow();
  expect(entries.get(key)).toContain('["prepared"]');
  entries.set(key, JSON.stringify({ ...value, intent: { ...value.intent, effect_grant: request } }));
  expect(() => readBlenderOperations(project)).toThrow();
  entries.set(key, JSON.stringify({ ...value, intent: { ...value.intent, request_id: "blender-ui-" + capsule } }));
  expect(() => readBlenderOperations(project)).toThrow();
});
