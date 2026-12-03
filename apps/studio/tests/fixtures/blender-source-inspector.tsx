/** Explicit browser transport fixture; no Blender, Broker, SQLite or physical acceptance. */
import { StrictMode } from "react";
import "../../src/styles.css";
import "../../src/production-design.css";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import NativeSourceWorkbench from "../../src/NativeSourceWorkbench";
import { BLENDER_RECIPE_MEDIA_TYPE, type BlenderSourceSnapshot, type BlenderAttemptProjection } from "../../src/blenderSourceApi";
import { fixtureProject } from "../../src/fixture";
import type { Project } from "../../src/types";
import type { BlenderLitIntent } from "../../src/blenderLitApi";

const capsuleId = "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb";
const assetId = "dddddddd-4444-4444-8444-dddddddddddd";
const digest = "a".repeat(64);
const flags = { execution_grant_inherited: false, native_dispatch_performed: false,
  full_1200_frame_render: false, decoded_pixel_difference_verified: false,
  visual_acceptance: false, human_acceptance: false } as const;
let project: Project = structuredClone(fixtureProject); project.revision = 4;
project.scenes[0].renderer = "blender";
project.assets.push({ id: assetId, name: "product.json", media_type: BLENDER_RECIPE_MEDIA_TYPE,
  content_sha256: digest, source_revision: "explicit-browser-fixture" });
project.production_design = { ...(project.production_design ?? { plan: null, heroes: [], capsules: [] }), capsules: [{
  id: capsuleId, scene_id: project.scenes[0].id, source_asset_id: assetId, source_sha256: digest,
  label: "Preserved Blender product", editable_parameters: ["product.annotation.body"], native_editor_hint: "Blender",
  fidelity: { renderer: "Blender", renderer_version: "unobserved", visual: "unavailable",
    temporal: "unavailable", structural: "unavailable", editable: "unavailable",
    losses: ["Explicit browser transport fixture"], evidence_sha256: null },
}] };
const host = document.getElementById("source-root");
if (!host) throw new Error("Missing source fixture root.");
const root = createRoot(host);
const unavailable = async (): Promise<never> => { throw new Error("Mutation is outside this read-only fixture."); };
let view = 0;
const render = () => flushSync(() => root.render(<StrictMode>
  <NativeSourceWorkbench key={view} project={project} scene={project.scenes[0]} busy={false}
    saveSource={unavailable} refreshProject={unavailable} exportSource={unavailable}/>
</StrictMode>));
const settle = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
type Read = { id: number; command: string; request: unknown };
type Pending = { record: Read; project: Project; resolve(value: unknown): void; reject(error: Error): void };
const records: Read[] = [], pending = new Map<number, Pending>();
const take = (id: number) => {
  const value = pending.get(id); if (!value) throw new Error("No pending read " + id);
  pending.delete(id); return value;
};
const source = (p: Project, annotation: string): BlenderSourceSnapshot => ({
  schema: "motionwright.blender.product-source-snapshot/1", project: structuredClone(p),
  scene_id: p.scenes[0].id, capsule_id: capsuleId, current_source: { asset_id: assetId, sha256: digest },
  original_recipe: { asset_id: assetId, sha256: digest },
  effective_recipe: { version: 1, namespace: "SavedProduct", coating: "ocean", roughness: 0.28,
    metallic: 0.65, samples: 64, annotation, camera_curve: "bezier_auto_clamped" },
  source_kind: "authored_recipe", lineage: null, attempt: null,
  source_cas_verified: true, source_acceptance_inherited: false, ...flags,
});
const unknownAttempt = (p: Project, request: string): BlenderAttemptProjection => ({
  schema: "motionwright.blender.product-attempt-projection/1", project: structuredClone(p),
  scene_id: p.scenes[0].id, capsule_id: capsuleId, attempt: {
    original_request_id: request, expected_before: { resource: "project:" + p.id, generation: p.generation, revision: 2 },
    claim_receipt_id: "11111111-2222-4333-8444-555555555555", terminal_receipt_id: null,
    state: "outcome_unknown", native_outcome_known: false, error_code: null,
  }, lineage: null, current_source_matches: false, source_cas_verified: false, effective_recipe: null,
  source_unavailable_reason: "original_attempt_has_no_completed_lineage", automatic_retry: false, ...flags,
});
const params = new URL(location.href).searchParams;
const litReadback = params.has("lit-readback");
const litFixture = params.has("lit-permission") || litReadback;
const litPng = Uint8Array.from(atob(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"), char => char.charCodeAt(0)).buffer;
const litImage = {
  asset_id: "11111111-2222-4333-8444-555555555555",
  sha256: "b1ff9c8ea3a780bad09b346c423d2d0e46815926879b18e841d928376a946640",
  bytes: litPng.byteLength,
};
const litEditable = { asset_id: assetId, sha256: digest, bytes: 1024 };
if (litReadback) {
  project.revision = 6;
  project.assets.push({ id: litImage.asset_id, name: "Original.png", media_type: "image/png",
    content_sha256: litImage.sha256, source_revision: null });
}
const litFingerprint = "b".repeat(64), litKey = "blender-lit-" + litFingerprint;
let litGrants = 0, litOriginal: BlenderLitIntent | null = null;
const litSource = {
  project_id: project.id, generation: project.generation, scene_id: project.scenes[0].id, revision: project.revision,
};
function litReply(command: string, request: unknown) {
  const original = litOriginal;
  if (litReadback) {
    if (command === "preview_blender_lit_still") return litPng.slice(0);
    if (command === "read_original_blender_lit_still") {
      return {
        schema: "motionwright.blender.desktop-lit-attempt/1", attempt_key: litKey,
        original_request_id: "blit-ui-ffffffff-ffff-4fff-8fff-ffffffffffff",
        source: { ...litSource, revision: 4 }, source_sha256: digest, fingerprint: litFingerprint,
        state: "completed", source_current: true,
        native_outcome: { Ok: {
          schema: "motionwright.blender.lit-still/1", profile: "planar-project-cycles-lit-still-v1",
          phase: "create", project_json_sha256: digest, native_render_invoked: true, native_render_file_measured: true,
          visual_acceptance: false, general_product_3d_authoring: false, image: litImage, saved_source: { file: litEditable },
        } },
        saved_assets: { expected_after: { resource: "project:" + project.id, generation: project.generation, revision: 6 },
          capsule_id: capsuleId, image: litImage, editable_source: litEditable, width: 1, height: 1 },
        journal: null, receipt_id: assetId, automatic_retry: false, execution_grant_inherited: false, visual_acceptance: false,
      };
    }
    if (command !== "native_blender_lit_source") throw new Error("Unexpected effect in Blender readback fixture.");
  }
  switch (command) {
    case "native_blender_lit_source":
      return { schema: "motionwright.blender.desktop-lit-source/1", source: litSource,
        source_sha256: digest, fingerprint: litFingerprint, attempt_key: litKey, attempted: litReadback || !!original,
        width: 64, height: 64, object_count: 1, profile: "planar-project-cycles-lit-still-v1",
        native_dispatch_performed: false };
    case "prepare_blender_lit_still":
      return { schema: "motionwright.blender.desktop-lit-plan/1", intent: request, plan_id: capsuleId, capsule_id: capsuleId,
        effect_subject: "blender-lit|" + capsuleId + "|" + digest, attempt_key: litKey,
        expires_in_seconds: 120, native_dispatch_performed: false, execution_grant_inherited: false };
    case "issue_effect_grant":
      if (++litGrants === 1) throw new Error("Owner declined this synthetic render permission.");
      return { ...litSource, token: assetId, effect: "render_local", one_time: true };
    case "start_blender_lit_still":
      if (original) throw new Error("Synthetic render dispatched twice.");
      const intent = (request as { intent: BlenderLitIntent }).intent;
      const sentKey = "motionwright.blender-original.v1:" + intent.source.project_id + ":lit:" + intent.request_id;
      const saved = JSON.parse(localStorage.getItem(sentKey) ?? "null");
      if (saved?.state !== "sent" || saved.intent.request_id !== intent.request_id)
        throw new Error("Synthetic transport did not observe the retained sent original.");
      litOriginal = intent;
      throw new Error("Synthetic reply lost after the original dispatch.");
    case "read_original_blender_lit_still":
      if (!original || (request as { attempt_key: string }).attempt_key !== litKey) return null;
      return { schema: "motionwright.blender.desktop-lit-attempt/1", attempt_key: litKey,
        original_request_id: original.request_id, source: original.source, source_sha256: original.source_sha256,
        fingerprint: original.fingerprint, state: "outcome_unknown", source_current: true,
        native_outcome: { Err: { outcome_known: false } }, saved_assets: null, journal: null, receipt_id: assetId,
        automatic_retry: false, execution_grant_inherited: false, visual_acceptance: false };
    default: throw new Error("Unexpected command in Blender permission fixture: " + command);
  }
}
if (litFixture && !litReadback) {
  const request_id = "blit-ui-ffffffff-ffff-4fff-8fff-ffffffffffff";
  const intent = { source: litSource, source_sha256: digest, fingerprint: litFingerprint, request_id };
  // A preparation left by an earlier webview is not a dispatched original.
  localStorage.setItem("motionwright.blender-original.v1:" + project.id + ":lit:" + request_id,
    JSON.stringify({ schema: "motionwright.blender.original-operation/1", kind: "lit", intent, state: "prepared" }));
}

(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
  invoke(command: string, args: { request: unknown }) {
    if (litFixture) {
      records.push({ id: records.length + 1, command, request: structuredClone(args.request) });
      return Promise.resolve().then(() => litReply(command, args.request));
    }
    if (!["native_blender_product_source", "native_blender_product_attempt"].includes(command) || !args?.request)
      return Promise.reject(new Error("Unexpected command in read-only fixture: " + command));
    const record = { id: records.length + 1, command, request: structuredClone(args.request) }; records.push(record);
    return new Promise<unknown>((resolve, reject) => pending.set(record.id, {
      record, project: structuredClone(project), resolve, reject,
    }));
  },
};
interface Harness {
  capsuleId: string;
  requests(): Read[];
  reopen(): Promise<void>;
  setRevision(revision: number): Promise<void>;
  source(id: number, annotation: string, path?: "camera" | "wrong-cut"): Promise<void>;
  unknown(id: number): Promise<void>;
  reject(id: number): Promise<void>;
}
declare global { interface Window { __BLENDER_SOURCE__: Harness } }
window.__BLENDER_SOURCE__ = {
  capsuleId, requests: () => structuredClone(records),
  async reopen() { view++; render(); await settle(); },
  async setRevision(revision) { project = { ...project, revision }; render(); await settle(); },
  async source(id, annotation, path) {
    const read = take(id), reply = source(read.project, annotation);
    const camera_path = { frame_rate: 30, shots: [
      { start_frame: 0, end_frame_exclusive: 600, lens_mm: 50, focus_m: [0, 0, 0.052], keys: [
        { frame: 0, position_m: [0.22, -0.30, 0.19] },
        { frame: 299, position_m: [0.2797170057478162, -0.24527208706959738, 0.19] },
        { frame: 599, position_m: [0.3261731916702728, -0.17891631852804107, 0.19] },
      ] },
      { start_frame: path === "wrong-cut" ? 599 : 600, end_frame_exclusive: 1200, lens_mm: 70,
        focus_m: [0, -0.012, 0.075], keys: [
          { frame: 600, position_m: [0.14, -0.18, 0.145] },
          { frame: 1199, position_m: [0.1232, -0.15984, 0.1366] },
        ] },
    ] };
    read.resolve(path ? { ...reply, camera_path, effective_recipe: {
      ...reply.effective_recipe, camera_curve: "linear", camera_motion: { arc_degrees: 25, dolly_percent: 12 },
    } } : reply);
    await settle();
  },
  async unknown(id) {
    const read = take(id), request = read.record.request as { original_request_id: string };
    read.resolve(unknownAttempt(read.project, request.original_request_id)); await settle();
  },
  async reject(id) { take(id).reject(new Error("Obsolete read transport failure.")); await settle(); },
};
render();
