import { openDeliveryProfilePicker } from "./support/deliveryProfileActions";
import { expect, test } from "./support/selectedSyntheticProject";
import { fixtureBootstrap } from "../src/fixture";
import type { Page as RecipeFixturePage } from "@playwright/test";
import { applyChange as applySyntheticFixtureChange } from "../src/api";
import type { Change as RecipeFixtureChange, Project as RecipeFixtureProject } from "../src/types";

interface RecipeFixtureRequest {
  effect?: string; project_id: string; generation: string; revision: number;
  effect_grant: string; change?: RecipeFixtureChange;
}

// Explicit synthetic authoring fixture. The Node-side API uses its existing
// simulator branch, not SQLite, Tauri, native rendering or owner authority.
// The real UI still issues ProjectEdit/apply_change and observes the returned
// Project revision; no saved recipe is injected directly into the component.
async function installRecipeAuthoringFixture(page: RecipeFixturePage) {
  await page.exposeFunction("__MW_RECIPE_FIXTURE_APPLY__", async (source: RecipeFixtureProject, request: RecipeFixtureRequest) => {
    if (request.project_id !== source.id || request.generation !== source.generation || request.revision !== source.revision
        || request.effect_grant !== "synthetic-recipe-only" || request.change?.type !== "set_delivery_recipe") {
      throw new Error("Synthetic recipe fixture rejected a stale or unsupported authoring request.");
    }
    return applySyntheticFixtureChange(source, request.change);
  });
}

async function saveFixtureRecipe(page: RecipeFixturePage, group: "film" | "mix" = "film") {
  const revision = Number((await page.locator(".command-bar .revision-chip").innerText()).slice(1));
  const label = group === "film" ? "Save scene intent" : "Save original mix recipe";
  await page.getByRole("button", { name: label, exact: true }).click();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + (revision + 1));
  await expect(page.getByRole("region", { name: (group === "film" ? "Scene intent" : "Original mix") + " draft review", exact: true }).getByRole("status").first())
    .toContainText("Showing saved recipe values at revision r" + (revision + 1));
  return revision + 1;
}


for (const scenario of ["master", "captioned", "unconfirmed", "unconfirmed-complete", "unconfirmed-by-job"] as const) {
const captioned = scenario === "captioned";
const unconfirmed = scenario.startsWith("unconfirmed");
test("desktop multisegment " + (unconfirmed ? "unconfirmed render opens its original job and returns to Render"
  + (scenario === "unconfirmed-complete" ? " with its completed capture"
    : scenario === "unconfirmed-by-job" ? " through an exact job lookup" : "")
  : captioned ? "captioned MP4 remains review-only" : "final AV is source-token-bound, measured and export-authorized"), async ({ page }, info) => {
  // Synthetic IPC contract only. Real FFV1/AV mux and decoded audio gates are
  // independently executed in exact-SHA Semwright Broker CI, never faked here.
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const profile = boot.project.deliverables[0];
  const scenes = boot.project.scenes.filter((scene) => scene.renderer === "motion-canvas");
  expect(scenes.length).toBeGreaterThanOrEqual(2);
  // The ordinary master fixture explicitly selects its two MC contributions.
  profile.included_scene_ids = scenes.map(scene => scene.id);
  const alternate = boot.project.deliverables[1];
  if (unconfirmed) alternate.included_scene_ids = [...profile.included_scene_ids];
  const wavAsset = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const wavTrack = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const wavDigest = "a".repeat(64);
  boot.project.assets.push({
    id: wavAsset, name: "measured-stereo.wav", media_type: "audio/wav",
    content_sha256: wavDigest, source_revision: "actual-import",
  });
  boot.project.audio.voice_tracks.push({
    id: wavTrack, asset_id: wavAsset, label: "Measured stereo",
    sample_rate_hz: 48000, channels: 2,
    measured_duration: { num: "16", den: "1" },
    source_sha256: wavDigest, loudness_lufs: null, true_peak_dbfs: null,
  });
  profile.voice_track_id = wavTrack;
  if (captioned) {
    profile.captions = true;
    profile.burn_in_captions = true;
  }

  const token = "77777777-7777-4777-8777-777777777777";
  const native = {
    project_resource: "project:" + boot.project.id,
    generation: boot.project.generation, revision: boot.project.revision + 1,
    deliverable_id: profile.id,
    frame_rate: { num: 30, den: 1 },
    segments: [
      { segment_id: "source-01", scene_ids: [scenes[0].id],
        frame_count: 210, plan_ref: "source-only-1",
        fingerprint: "synthetic-only-1", job_ref: "synthetic-only-1",
        artifact: {}, verification: {} },
      { segment_id: "source-02", scene_ids: [scenes[1].id],
        frame_count: 270, plan_ref: "source-only-2",
        fingerprint: "synthetic-only-2", job_ref: "synthetic-only-2",
        artifact: {}, verification: {} },
    ],
    preview: [{ token, segment_id: "source-01",
      scene_ids: [scenes[0].id], frame_count: 210 }],
  };
  const master = {
    project_resource: native.project_resource,
    generation: native.generation, revision: native.revision,
    deliverable_id: profile.id, frame_count: 480, video_segments: 2,
    video_codec: "h264", audio_codec: "aac",
    audio_sample_rate: 48000, audio_channels: 2,
    master_sha256: "b".repeat(64), export_token: "synthetic-export-token",
    review_only: captioned,
    provider_project_cleanup: "not_requested_requires_foreground_broker_consent",
    evidence_scope: captioned
      ? "native-captioned-multisegment-av-review-only-not-decoded-pixel-approved"
      : "native-multisegment-av-verified-technical-output-not-human-approved",
  };
  await installRecipeAuthoringFixture(page);
  await page.addInitScript(({ initial, original, previewToken, av, unconfirmed }) => {
    const shim = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
      __MULTI_AV__: { sources: Array<Record<string, unknown>>;
        assemblies: Array<Record<string, unknown>>;
        exports: Array<Record<string, unknown>>;
        reviews: Array<Record<string, unknown>>; statusReads: string[]; effects: number; renders: number;
        inventoryCase?: "wrong-receipt" | "wrong-request" | "partial" | "complete" | "by-job";
        byJobReads?: number; continuations?: number; recoveries?: number;
        receiptState?: "full" | "acknowledged" | "segment" | "segment_verified" | "missing" | "terminal" | "read_error"; raceBeforeStart?: boolean };
    };
    shim.__MULTI_AV__ = { sources: [], assemblies: [], exports: [], reviews: [], statusReads: [], effects: 0, renders: 0 };
    const saved = unconfirmed ? sessionStorage.getItem("synthetic-render-project") : null;
    if (saved) {
      initial.project = JSON.parse(saved);
      original.revision = initial.project.revision;
    }
    let renderRequest = sessionStorage.getItem("synthetic-render-request") ?? undefined;
    shim.__TAURI_INTERNALS__ = {
      invoke: async (command, args) => {
        // Authoring is counted separately from the native-only operations below.
        const recipeRequest = args?.request as RecipeFixtureRequest | undefined;
        if (command === "issue_effect_grant" && recipeRequest?.effect === "project_edit"
            && recipeRequest.project_id === initial.project.id && recipeRequest.generation === initial.project.generation
            && recipeRequest.revision === initial.project.revision) return { token: "synthetic-recipe-only" };
        if (command === "apply_change" && recipeRequest?.change?.type === "set_delivery_recipe") {
          const apply = (window as unknown as { __MW_RECIPE_FIXTURE_APPLY__: (source: RecipeFixtureProject, request: RecipeFixtureRequest) => Promise<RecipeFixtureProject> }).__MW_RECIPE_FIXTURE_APPLY__;
          initial.project = await apply(initial.project, recipeRequest);
          original.revision = initial.project.revision; // Future synthetic native reply uses the saved source.
          av.revision = initial.project.revision; // Future synthetic native reply uses the saved source.
          if (unconfirmed) sessionStorage.setItem("synthetic-render-project", JSON.stringify(initial.project));
          return structuredClone(initial.project);
        }

        if (command === "native_production_admission") {
          const scope = args?.request as {
            project_id: string; generation: string; branch_id: string; revision: number;
          };
          if (scope.project_id !== initial.project.id || scope.generation !== initial.project.generation
              || scope.branch_id !== initial.project.active_branch || scope.revision !== initial.project.revision) {
            throw Error("The admission read was not bound to the selected revision.");
          }
          const state = shim.__MULTI_AV__.receiptState;
          if (state === "read_error") throw Error("The saved attempt could not be read.");
          const blocked = unconfirmed && renderRequest && state !== "terminal" && state !== "segment_verified" ? {
            deliverable_id: original.deliverable_id,
            original_motion_request_id: state === "missing" ? null : renderRequest,
          } : null;
          return { ...scope, blocked };
        }
        if (command === "production_runtime_status") return {
          status: "ready", reason: null, expected_version: "1.0.0",
          observed_version: "1.0.0", version_compatible: true,
          executable_sha256: "a".repeat(64), connection_identity: "b".repeat(64),
          pinned_revision: "c".repeat(40),
        };
        if (command === "motion_canvas_preflight") {
          const scope = args?.request as {
            project_id: string; generation: string; revision: number; deliverable_id: string;
          };
          return {
            project_resource: "project:" + scope.project_id,
            generation: scope.generation, revision: scope.revision,
            deliverable_id: scope.deliverable_id,
            verdict: "projection_ready", reason: null, segment_count: 1, total_frames: 60,
            segments: [{ segment_id: "synthetic-film-only", scene_ids: [], frame_count: 60 }],
          };
        }

        if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
          return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(initial));
        }
        if (command === "issue_effect_grant") {
          shim.__MULTI_AV__.effects++;
          return { token: "synthetic-effect-" + shim.__MULTI_AV__.effects };
        }
        if (command === "saved_motion_capture_inventory" && renderRequest) {
          const request = args?.request as { deliverable_id?: string; job?: { job_ref: string; start_request_id: string } };
          const mode = shim.__MULTI_AV__.inventoryCase;
          const ownReceipt = "11111111-1111-4111-8111-111111111111";
          const another = "77777777-7777-4777-8777-777777777777";
          const hint = { receipt_id: ownReceipt, capture_sha256: "b".repeat(64), segment_count: 2,
            frame_count: 480, fps_num: original.frame_rate.num, fps_den: original.frame_rate.den };
          const inventory = { schema: "motionwright.saved-motion-inventory/1", project_id: initial.project.id,
            generation: original.generation, revision: original.revision, deliverable_id: original.deliverable_id, capture: null };
          if (request.job) {
            if (request.job.job_ref !== "mc:original" || request.job.start_request_id !== renderRequest + ":motion:0:render-start")
              throw Error("Inventory lookup changed the verified job.");
            shim.__MULTI_AV__.byJobReads = (shim.__MULTI_AV__.byJobReads ?? 0) + 1;
            return { ...inventory, capture: mode === "by-job" ? hint : null };
          }
          if (request.deliverable_id !== original.deliverable_id) throw Error("Inventory lookup changed the verified profile.");
          if (mode === "complete") return { ...inventory, capture: hint };
          if (mode === "by-job") return { ...inventory, capture: { ...hint, receipt_id: another } };
          return { ...inventory, continuation: {
            receipt_id: mode === "wrong-receipt" ? another : ownReceipt,
            request_id: mode === "wrong-request" ? another : renderRequest,
            completed_segments: 1, segment_count: 2,
          } };
        }
        if (command === "recover_saved_motion_capture" && renderRequest) {
          const request = args?.request as { deliverable_id: string; receipt_id: string };
          if (request.deliverable_id !== original.deliverable_id || request.receipt_id !== "11111111-1111-4111-8111-111111111111")
            throw Error("Recovery requested another saved receipt.");
          shim.__MULTI_AV__.recoveries = (shim.__MULTI_AV__.recoveries ?? 0) + 1;
          return { ...original, receipt_id: request.receipt_id, capture_sha256: "b".repeat(64),
            segments: original.segments.map((segment, index) => ({ ...segment,
              job_ref: index === 0 ? "mc:original" : segment.job_ref,
              artifact: { frame_count: segment.frame_count, manifest_sha256: "c".repeat(64) } })),
            preview: original.segments.map((segment, index) => ({ segment_id: segment.segment_id,
              scene_ids: segment.scene_ids, frame_count: segment.frame_count,
              token: index === 0 ? "22222222-2222-4222-8222-222222222222" : "33333333-3333-4333-8333-333333333333" })),
          };
        }
        if (command === "render_motion_canvas") {
          const continuation = args?.request as { request_id?: string; resume_receipt_id?: string };
          if (continuation?.resume_receipt_id) {
            if (continuation.request_id !== renderRequest || continuation.resume_receipt_id !== "11111111-1111-4111-8111-111111111111")
              throw Error("Continuation changed the original request.");
            shim.__MULTI_AV__.continuations = (shim.__MULTI_AV__.continuations ?? 0) + 1;
            return structuredClone(original);
          }
          if (shim.__MULTI_AV__.raceBeforeStart) {
            shim.__MULTI_AV__.raceBeforeStart = false;
            shim.__MULTI_AV__.receiptState = "segment";
            renderRequest = "99999999-9999-4999-8999-999999999999";
            throw Error("The original render was admitted in another window.");
          }
          shim.__MULTI_AV__.renders++;
          if (unconfirmed) {
            const request = args?.request as { request_id: string };
            renderRequest = request.request_id;
            sessionStorage.setItem("synthetic-render-request", renderRequest);
            throw { schema: "motionwright.motion-render-unconfirmed/1", request_id: renderRequest };
          }
          return structuredClone(original);
        }
        if (command === "production_jobs" && renderRequest) {
          const job = {
            job_ref: "mc:original", provider: "driver:motion-canvas",
            root_request_id: renderRequest + ":motion:1:render-start",
            source_profile_id: original.deliverable_id, generation: original.generation,
            revision: original.revision, state: "outcome_unknown", applicability: "current",
            cancellation_requested: false, provider_generation: 3, last_command: "motionwright.motion-canvas.render.wait",
            created_at: "2026-10-09T01:00:00Z", last_observed_at: "2026-10-09T01:05:30Z",
            local_observations: 2, artifact_available: false, result_available: false,
            last_observation: "outcome_unknown",
          };
          const other = { ...job, job_ref: "mc:other", root_request_id: renderRequest + "0:motion:1:render-start" };
          const locator = (args?.request as { original_motion_render?: Record<string, unknown> })?.original_motion_render;
          // The original has aged out of the ordinary recent list.
          if (!locator) return [other];
          if (locator.request_id !== renderRequest || locator.deliverable_id !== original.deliverable_id
              || locator.generation !== initial.project.generation || locator.revision !== initial.project.revision
              || locator.branch_id !== initial.project.active_branch) throw Error("Original receipt scope was changed.");
          const completed = { ...job, job_ref: "mc:completed", root_request_id: renderRequest + ":motion:0:render-start",
            state: "succeeded", last_command: "driver.motion-canvas.render.result", last_observation: "observed" };
          if (shim.__MULTI_AV__.receiptState === "missing") return [other, completed];
          if (shim.__MULTI_AV__.receiptState === "acknowledged") {
            return [other, completed, { ...job, full_motion_render: "final_segment", state: "running",
              last_command: "driver.motion-canvas.render.start", last_observation: "observed" }];
          }
          if (shim.__MULTI_AV__.receiptState === "segment" || shim.__MULTI_AV__.receiptState === "segment_verified") {
            const verified = shim.__MULTI_AV__.receiptState === "segment_verified";
            return [{ ...job, root_request_id: renderRequest + ":motion:0:render-start", full_motion_render: "segment",
              state: verified ? "succeeded" : "running", last_observation: "observed",
              last_command: verified ? "driver.motion-canvas.render.result" : "driver.motion-canvas.render.start",
              artifact_available: verified, result_available: verified }];
          }
          if (shim.__MULTI_AV__.receiptState === "terminal") {
            return [other, completed, { ...job, state: "failed", last_observation: "observed" }];
          }
          return [other, completed, job];
        }
        if (command === "read_original_native_job_status" && renderRequest) {
          const request = args?.request as { job_ref: string };
          shim.__MULTI_AV__.statusReads.push(request.job_ref);
          return {
            schema: "motionwright.v01-owner-native-status/1", job_ref: request.job_ref,
            provider_state: "succeeded_unverified", diagnostic: "original_native_job_status_read_only",
            provider_generation_matches_original_start: true, source_authority_checked: true,
            broker_observed: true, read_only: true, native_result_verified: false,
            output_bytes_verified: false, automatic_retry_permitted: false,
          };
        }
        if (command === "verify_saved_motion_wait") {
          const request = args?.request as { job: { job_ref: string; start_request_id: string } };
          const segment = shim.__MULTI_AV__.receiptState === "segment";
          const prefix = renderRequest + ":motion:" + (segment ? "0" : "1");
          if (request.job.job_ref !== "mc:original" || request.job.start_request_id !== prefix + ":render-start") {
            throw Error("Verification changed the original job.");
          }
          sessionStorage.setItem("test-original-verification", request.job.job_ref);
          if (sessionStorage.getItem("test-hold-verification") === "1") {
            sessionStorage.removeItem("test-hold-verification");
            await new Promise<void>(resolve => { Reflect.set(window, "__FINISH_VERIFICATION__", resolve); });
          } else await new Promise(resolve => setTimeout(resolve, 250));
          if (!segment && sessionStorage.getItem("test-verify-error") === "1") {
            sessionStorage.removeItem("test-verify-error");
            throw Error("The saved output no longer matches the original receipt.");
          }
          if (segment) {
            shim.__MULTI_AV__.receiptState = "segment_verified";
            return {
              receipt_id: "11111111-1111-4111-8111-111111111111", request_id: renderRequest,
              completed_segments: 1, segment_count: 2,
            };
          }
          return null;
        }
        if (command === "preflight_multi_segment_mlt_readiness") {
          const request = args?.request as Record<string, unknown>;
          shim.__MULTI_AV__.sources.push(request);
          if (request.preview_token !== previewToken) throw Error("opaque owner token mismatch");
          return {
            project_resource: original.project_resource,
            generation: original.generation, revision: original.revision,
            deliverable_id: original.deliverable_id,
            verdict: "source_manifest_ready",
            within_mlt_observation_budget: true,
            mlt_profile: "h264-1080p", total_frames: 480,
            segments: [
              { segment_id: "source-01", scene_ids: original.segments[0].scene_ids,
                start_frame: 0, frame_count: 210 },
              { segment_id: "source-02", scene_ids: original.segments[1].scene_ids,
                start_frame: 210, frame_count: 270 },
            ],
            evidence_scope: "manifest-digest-verified-not-composited-mp4",
          };
        }
        if (command === "assemble_multisegment_av_master") {
          const request = args?.request as Record<string, unknown>;
          if (request.preview_token !== previewToken) throw Error("owner token mismatch");
          shim.__MULTI_AV__.assemblies.push(request);
          return structuredClone(av);
        }
        if (command === "review_native_av_master") {
          shim.__MULTI_AV__.reviews.push(args?.request as Record<string, unknown>);
          return new Uint8Array([
            0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109,
            0, 0, 0, 0, 109, 112, 52, 50, 0, 0, 0, 0,
          ]);
        }
        if (command === "export_native_av_master") {
          const request = args?.request as Record<string, unknown>;
          shim.__MULTI_AV__.exports.push(request);
          return {
            destination: request.destination, size_bytes: 123456,
            sha256: av.master_sha256,
            revision: av.revision, deliverable_id: av.deliverable_id,
            source_current: true, integrity_manifest_path: null,
          };
        }
        throw Error("Unexpected synthetic desktop operation " + command);
      },
    };
  }, { initial: boot, original: native, previewToken: token, av: master, unconfirmed });

  if (unconfirmed) await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  const panel = page.getByRole("region", { name: "Canonical audiovisual mastering" });
  const assemble = panel.getByRole("button", {
    name: captioned ? "Assemble captioned MP4 for review" : "Assemble multi-segment MP4",
  });
  await expect(assemble).toHaveCount(0);
  for (const scene of scenes) {
    await page.getByLabel(scene.name + " narrative role").selectOption("mechanism");
    await page.getByLabel(scene.name + " motion archetype").selectOption("statement");
  }
  await saveFixtureRecipe(page);
  await page.getByRole("button", { name: "Check Film projection" }).click();
  await expect(page.getByLabel("First native production readiness")).toContainText("Ready to request source rendering.");
  await page.getByRole("button", { name: "Render native segments" }).click();
  if (unconfirmed) {
    const start = page.getByRole("button", { name: "Open original render jobs", exact: true });
    const revision = await page.locator(".command-bar .revision-chip").innerText();
    await expect(start).toBeVisible();
    expect((await start.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await start.press("Enter");
    const renderTitle = profile.name + " render";
    const originalJobRow = page.getByRole("row").filter({ has: page.getByRole("button", {
      name: /^Open receipt for .+\. Reference mc:original$/,
    }) });
    const originalHeading = originalJobRow.getByRole("heading", { name: renderTitle, exact: true });
    await expect(originalHeading).toBeVisible();
    await expect(page.getByText("Local wait ended", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Open receipt for .+\. Reference mc:other$/ })).toHaveCount(0);
    const check = page.getByRole("button", { name: "Check original native job status", exact: true });
    await expect(check).toBeFocused();
    expect(await page.evaluate(() => Reflect.get(window, "__MULTI_AV__").statusReads)).toEqual([]);
    await check.press("Enter");
    const observation = page.getByRole("status", { name: "Original native job status observation" });
    await expect(observation).toBeFocused();
    await expect(observation).toContainText("Provider reports render complete");
    await expect(observation).toContainText("Verify the original output to open it in Program.");
    const verify = page.getByRole("button", { name: "Verify original output", exact: true });
    await page.keyboard.press("Tab");
    await expect(verify).toBeFocused();
    await expect(verify).toHaveClass(/button-primary/);
    expect((await verify.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await page.evaluate(() => sessionStorage.setItem("test-hold-verification", "1"));
    await verify.evaluate(launcher => {
      const checkStatus = launcher.closest(".job-detail")?.querySelector<HTMLButtonElement>('[aria-label="Check original native job status"]');
      if (!checkStatus) throw new Error("Missing original status action");
      launcher.click();
      checkStatus.click();
    });
    await expect(originalJobRow.getByRole("button", { name: "Verifying original output…", exact: true })).toHaveAttribute("aria-busy", "true");
    await expect(check).toHaveAttribute("aria-disabled", "true");
    expect(await page.evaluate(() => Reflect.get(window, "__MULTI_AV__").statusReads)).toEqual(["mc:original"]);
    await expect.poll(() => page.evaluate(() => typeof Reflect.get(window, "__FINISH_VERIFICATION__"))).toBe("function");
    await page.evaluate(() => Reflect.get(window, "__FINISH_VERIFICATION__")());
    const pending = page.getByRole("status").filter({ hasText: "The original output is still pending." });
    await expect(pending).toBeVisible();
    await expect(verify).toHaveAccessibleDescription(await pending.innerText());
    await expect(verify).toBeFocused();
    await page.evaluate(() => sessionStorage.setItem("test-verify-error", "1"));
    await verify.press("Enter");
    const mismatch = page.getByRole("alert").filter({ hasText: "The saved output no longer matches the original receipt." });
    await expect(mismatch).toBeVisible();
    await expect(pending).toHaveCount(0);
    await expect(verify).toHaveAccessibleDescription(await mismatch.innerText());
    await expect(verify).toBeFocused();
    expect(await page.evaluate(() => sessionStorage.getItem("test-original-verification"))).toBe("mc:original");
    await page.screenshot({ path: info.outputPath("original-render-receipt.png") });
    await page.getByRole("button", { name: "Back to Render", exact: true }).press("Enter");
    await expect(start).toBeFocused();
    await expect(start).toBeInViewport();
    await expect(page.locator(".command-bar .revision-chip")).toHaveText(revision);
    const operation = await page.evaluate(() => Reflect.get(window, "__MULTI_AV__"));
    expect(operation.renders).toBe(1);
    expect(operation.effects).toBe(1);
    expect(operation.statusReads).toEqual(["mc:original"]);
    await page.screenshot({ path: info.outputPath("unconfirmed-render-return.png") });
    await page.reload();
    await page.getByRole("button", { name: "Deliver", exact: true }).click();
    await expect(start).toBeVisible();
    await page.getByRole("button", { name: "Check Film projection" }).click();
    await expect(page.getByRole("button", { name: "Render native segments", exact: true })).toBeDisabled();
    const recheck = page.getByRole("button", { name: "Recheck saved receipts", exact: true });
    await page.evaluate(() => { Reflect.get(window, "__MULTI_AV__").receiptState = "missing"; });
    await recheck.press("Enter");
    await expect(page.getByText("The original result is still unconfirmed in saved receipts.", { exact: true })).toBeVisible();
    await expect(start).toBeVisible();
    await page.evaluate(() => { Reflect.get(window, "__MULTI_AV__").receiptState = "terminal"; });
    await recheck.press("Enter");
    await expect(start).toHaveCount(0);
    await expect(page.getByText("The original jobs have a confirmed terminal status.", { exact: true })).toBeFocused();
    const afterReload = await page.evaluate(() => Reflect.get(window, "__MULTI_AV__"));
    expect(afterReload.renders).toBe(0);
    expect(afterReload.effects).toBe(0);
    expect(afterReload.statusReads).toEqual([]);

    // The next editor session has no browser wait record; the persisted
    // admission fixture still describes the same original receipt.
    await page.reload();
    await page.getByRole("button", { name: "Deliver", exact: true }).click();
    await expect(page.getByText("Saved native attempt needs review", { exact: true })).toBeVisible();
    await expect(start).toBeVisible();
    await expect(page.getByRole("button", { name: "Render native segments", exact: true })).toBeDisabled();
    const recheckAttempt = page.getByRole("button", { name: "Recheck saved attempt", exact: true });
    await page.evaluate(() => { Reflect.get(window, "__MULTI_AV__").receiptState = "missing"; });
    await recheckAttempt.press("Enter");
    await expect(start).toHaveCount(0);
    await expect(recheckAttempt).toBeFocused();
    await expect(page.getByRole("button", { name: "Render native segments", exact: true })).toBeDisabled();
    await page.evaluate(() => { Reflect.get(window, "__MULTI_AV__").receiptState = "read_error"; });
    await recheckAttempt.press("Enter");
    await expect(page.getByText("Saved native attempts could not be checked", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Render native segments", exact: true })).toBeDisabled();
    await page.evaluate(() => { Reflect.get(window, "__MULTI_AV__").receiptState = "acknowledged"; });
    await recheckAttempt.press("Enter");
    await openDeliveryProfilePicker(page);
    const alternateProfile = page.getByRole("button", { name: new RegExp(alternate.name) });
    await alternateProfile.click();
    await expect(page.getByText("Original profile: " + profile.name, { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Render native segments", exact: true })).toBeDisabled();
    await start.press("Enter");
    await expect(originalJobRow.getByRole("heading", { name: profile.name + " final segment", exact: true })).toBeVisible();
    const afterColdOpen = await page.evaluate(() => Reflect.get(window, "__MULTI_AV__"));
    expect(afterColdOpen.renders).toBe(0);
    expect(afterColdOpen.effects).toBe(0);
    expect(afterColdOpen.statusReads).toEqual([]);
    await expect(page.getByText("Local wait ended", { exact: true })).toHaveCount(0);
    await expect(check).toBeFocused();
    await check.press("Enter");
    await expect(observation).toBeFocused();
    await expect(verify).toBeVisible();
    await verify.press("Enter");
    await expect(verify).toBeFocused();
    expect(await page.evaluate(() => Reflect.get(window, "__MULTI_AV__").statusReads)).toEqual(["mc:original"]);
    await page.getByRole("button", { name: "Back to Render", exact: true }).press("Enter");
    await expect(start).toBeFocused();
    await expect(page.locator(".delivery-profile-index button[aria-pressed=true]")).toHaveAttribute("data-profile-id", alternate.id);
    await page.evaluate(() => { Reflect.get(window, "__MULTI_AV__").receiptState = "terminal"; });
    await recheckAttempt.press("Enter");
    await expect(page.getByRole("button", { name: "Check Film projection", exact: true })).toBeDisabled();
    await expect(page.getByRole("region", { name: "Native Motion Canvas production", exact: true })).toBeFocused();
    await expect(page.getByRole("button", { name: "Render native segments", exact: true })).toBeDisabled();

    await openDeliveryProfilePicker(page);
    const originalProfile = page.getByRole("list", { name: "Delivery profile index" })
      .locator('button[data-profile-id="' + profile.id + '"]');
    await originalProfile.press("Enter");
    await page.getByRole("button", { name: "Check Film projection", exact: true }).click();
    const render = page.getByRole("button", { name: "Render native segments", exact: true });
    await expect(render).toBeEnabled();
    await page.evaluate(() => { Reflect.get(window, "__MULTI_AV__").raceBeforeStart = true; });
    await render.press("Enter");
    await expect(start).toBeFocused();
    await expect(start).toBeInViewport();
    await expect(render).toBeDisabled();
    expect(await page.evaluate(() => Reflect.get(window, "__MULTI_AV__").renders)).toBe(0);
    await start.press("Enter");
    await expect(check).toBeFocused();
    await check.press("Enter");
    await expect(observation).toBeFocused();
    await expect(observation).toContainText("Provider reports segment complete");
    const verifySegment = page.getByRole("button", { name: "Verify finished segment", exact: true });
    await page.keyboard.press("Tab");
    await expect(verifySegment).toBeFocused();
    await expect(verifySegment).toHaveClass(/button-primary/);
    await verifySegment.press("Enter");
    const saved = page.getByRole("status").filter({ hasText: "1 of 2 segments verified." });
    await expect(saved).toBeFocused();
    await expect(verifySegment).toHaveCount(0);
    const openSaved = page.getByRole("button", { name: "Open saved render in Deliver", exact: true });
    await page.keyboard.press("Tab");
    await expect(openSaved).toBeFocused();
    const effectsBefore = await page.evaluate(() => Reflect.get(window, "__MULTI_AV__").effects);
    await openSaved.press("Enter");
    const find = page.getByRole("button", { name: "Check saved render", exact: true });
    const continueRender = page.getByRole("button", { name: "Continue render", exact: true });
    const reopen = page.getByRole("button", { name: "Reopen saved capture", exact: true });
    const back = page.getByRole("button", { name: "Back to jobs", exact: true });
    await expect(find).toBeFocused();
    await expect(find).toBeInViewport();
    await expect(page.locator(".delivery-profile-index button[aria-pressed=true]")).toHaveAttribute("data-profile-id", profile.id);
    for (const mode of ["wrong-receipt", "wrong-request"] as const) {
      await page.evaluate(mode => { Reflect.get(window, "__MULTI_AV__").inventoryCase = mode; }, mode);
      await find.press("Enter");
      const changed = page.getByRole("alert").filter({ hasText: "The original saved render could not be confirmed." });
      await expect(changed).toBeFocused();
      await expect(continueRender).toHaveCount(0);
      await expect(reopen).toHaveCount(0);
    }
    await back.press("Enter");
    await expect(openSaved).toBeFocused();
    await expect(saved).toBeVisible();
    await openSaved.press("Enter");
    await expect(find).toBeFocused();
    const branch = scenario === "unconfirmed-by-job" ? "by-job"
      : scenario === "unconfirmed-complete" ? "complete" : "partial";
    await page.evaluate(branch => { Reflect.get(window, "__MULTI_AV__").inventoryCase = branch; }, branch);
    await find.press("Enter");
    if (branch === "partial") {
      await expect(continueRender).toBeEnabled();
      await expect(reopen).toHaveCount(0);
      await expect(page.getByText("1 of 2 segments verified.", { exact: true })).toBeVisible();
      await page.screenshot({ path: info.outputPath("verified-render-handoff.png") });
      expect(await page.evaluate(() => Reflect.get(window, "__MULTI_AV__").effects)).toBe(effectsBefore);
      await continueRender.press("Enter");
      await expect(page.getByRole("button", { name: "Check native multi-segment sources", exact: true })).toBeFocused();
      expect(await page.evaluate(() => Reflect.get(window, "__MULTI_AV__").continuations)).toBe(1);
      expect(await page.evaluate(() => Reflect.get(window, "__MULTI_AV__").effects)).toBe(effectsBefore + 1);
    } else {
      await expect(page.getByText("Saved render completed", { exact: true })).toBeVisible();
      await expect(continueRender).toHaveCount(0);
      await expect(reopen).toBeEnabled();
      await page.screenshot({ path: info.outputPath("verified-render-handoff.png") });
      await reopen.press("Enter");
      await expect(page.getByText("Saved native capture reopened:", { exact: false })).toBeFocused();
      expect(await page.evaluate(() => Reflect.get(window, "__MULTI_AV__").recoveries)).toBe(1);
      expect(await page.evaluate(() => Reflect.get(window, "__MULTI_AV__").byJobReads)).toBe(branch === "by-job" ? 3 : 2);
      expect(await page.evaluate(() => Reflect.get(window, "__MULTI_AV__").effects)).toBe(effectsBefore);
    }
    if (scenario === "unconfirmed-by-job") {
      await back.press("Enter");
      await expect(openSaved).toBeFocused();
      const allJobs = page.getByRole("button", { name: "Show all jobs", exact: true });
      const originalJobs = page.getByRole("button", { name: "Show original render jobs", exact: true });
      const otherReceipt = page.getByRole("button", { name: /^Open receipt for .+\. Reference mc:other$/ });
      await allJobs.press("Enter");
      await expect(otherReceipt).toBeVisible();
      await expect(originalJobRow).toHaveCount(0);
      await originalJobs.press("Enter");
      await expect(originalJobRow).toBeVisible();
      await expect(otherReceipt).toHaveCount(0);
      expect(await page.evaluate(() => Reflect.get(window, "__MULTI_AV__").effects)).toBe(effectsBefore);
    }
    await expect(page.locator(".command-bar .revision-chip")).toHaveText(revision);
    return;
  }
  await expect(assemble).toBeVisible();
  await expect(panel.getByRole("button", { name: "Assemble native AV master" })).toHaveCount(0);
  await expect(assemble).toBeDisabled();
  await page.getByRole("button", { name: "Check native multi-segment sources" }).click();
  await expect(page.getByLabel("Multi-segment source preflight result"))
    .toContainText("480 exact frames");
  await expect(assemble).toBeEnabled();
  await page.getByRole("link", { name: "Go to Master", exact: true }).press("Enter");
  await expect(panel).toBeFocused();

  const revision = await page.locator(".revision-chip").first().innerText();
  await assemble.click();
  const receipt = page.getByLabel("Native multi-segment AV master evidence");
  await expect(receipt).toContainText("2 semantic MLT segments");
  await expect(receipt).toContainText("480");
  await expect(receipt).toContainText("H.264 video, AAC stereo at 48 kHz");
  await expect(receipt).toContainText(
    captioned ? "Review only. Caption legibility needs verification."
      : "Verified source. Ready to export.",
  );
  await expect(receipt).toContainText("Pending foreground Broker consent");
  await expect(receipt).toContainText("Current revision");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
  const requests = await page.evaluate(() => (
    (window as unknown as { __MULTI_AV__: { sources: Record<string, unknown>[];
      assemblies: Record<string, unknown>[]; effects: number } }).__MULTI_AV__
  ));
  expect(requests.sources).toHaveLength(1);
  expect(requests.assemblies).toHaveLength(1);
  expect(requests.effects).toBe(2);
  expect(requests.assemblies[0]).toMatchObject({
    project_id: boot.project.id, generation: boot.project.generation,
    revision: boot.project.revision + 1, deliverable_id: profile.id,
    voice_track_id: wavTrack, preview_token: token,
  });
  expect(JSON.stringify(requests.assemblies[0]))
    .not.toMatch(/(source_options|filepath|output_root|manifest|audio_sha256|video_sha256|render_evidence)/);

  // Exercise the real App workspace boundary. A retained read-only selector
  // cannot replace the original master result or restore export eligibility.
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await expect(receipt).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Program preview" }).getByRole("button", { name: "Review final AV" })).toBeVisible();
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await expect(receipt).toContainText("2 semantic MLT segments");
  await expect(receipt).toContainText(
    captioned ? "Caption legibility needs verification" : "Ready to export",
  );
  const continued = await page.evaluate(() => (
    (window as unknown as { __MULTI_AV__: { sources: unknown[];
      assemblies: unknown[]; effects: number } }).__MULTI_AV__
  ));
  expect(continued.sources).toHaveLength(1);
  expect(continued.assemblies).toHaveLength(1);
  expect(continued.effects).toBe(2);

  const delivery = page.getByRole("region", { name: "Verified native MP4 delivery" });
  const exportButton = delivery.getByRole("button", { name: "Export verified MP4" });
  const exportOptions = delivery.locator(".delivery-mp4-settings");
  const openExportOptions = async () => {
    if (await exportOptions.getAttribute("open") === null) await exportOptions.locator(":scope > summary").press("Enter");
  };
  if (captioned) await openExportOptions();
  await expect(exportButton).toBeDisabled();
  await page.getByLabel("Verified MP4 export path").fill("/tmp/motionwright-test-multi.mp4");
  if (captioned) {
    await expect(exportButton).toBeDisabled();
    await expect(panel.getByText(/This captioned H.264\/AAC master is review-only/)).toBeVisible();
    const playback = panel.getByRole("button", { name: "Review native MP4" });
    await expect(playback).toBeEnabled();
    await playback.click();
    await expect(page.getByRole("region", { name: "Native master playback review" }))
      .toContainText("Review only; export unavailable.");
    const ipc = await page.evaluate(() => (
      (window as unknown as { __MULTI_AV__: { reviews: Record<string, unknown>[];
        exports: Record<string, unknown>[]; effects: number } }).__MULTI_AV__
    ));
    expect(ipc.reviews).toHaveLength(1);
    expect(ipc.reviews[0]).toMatchObject({
      project_id: boot.project.id, export_token: "synthetic-export-token",
    });
    expect(ipc.exports).toHaveLength(0);
    expect(ipc.effects).toBe(2);
  } else {
  await expect(exportButton).toBeEnabled();
  await exportButton.click();
  await expect(page.getByLabel("Verified MP4 delivery receipt"))
    .toContainText("Verified for this revision");
  const sent = await page.evaluate(() => (
    (window as unknown as { __MULTI_AV__: { exports: Record<string, unknown>[]; effects: number } }).__MULTI_AV__
  ));
  expect(sent.effects).toBe(3);
  expect(sent.exports).toHaveLength(1);
  expect(sent.exports[0]).toMatchObject({
    project_id: boot.project.id, export_token: "synthetic-export-token",
    destination: "/tmp/motionwright-test-multi.mp4",
  });
  expect(sent.exports[0]).not.toHaveProperty("source_path");
  expect(sent.exports[0]).not.toHaveProperty("sha256");
  }

  // A new saved source revokes both current review and delivery eligibility,
  // even though the original result remains inspectable as historical state.
  await page.getByLabel(scenes[0].name + " narrative role").selectOption("hook");
  await expect(exportButton).toBeDisabled();
  await saveFixtureRecipe(page);
  await expect(receipt).toContainText("Earlier revision");
  await openExportOptions();
  await expect(exportButton).toBeDisabled();
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await openExportOptions();
  await page.getByLabel("Verified MP4 export path").fill("/tmp/stale-original-must-not-export.mp4");
  await expect(receipt).toContainText("Earlier revision");
  await expect(exportButton).toBeDisabled();
  const final = await page.evaluate(() => (
    (window as unknown as { __MULTI_AV__: { renders: number; sources: unknown[];
      assemblies: unknown[]; exports: unknown[]; effects: number } }).__MULTI_AV__
  ));
  expect(final.renders).toBe(1);
  expect(final.sources).toHaveLength(1);
  expect(final.assemblies).toHaveLength(1);
  expect(final.exports).toHaveLength(captioned ? 0 : 1);
  expect(final.effects).toBe(captioned ? 2 : 3);
});
}
