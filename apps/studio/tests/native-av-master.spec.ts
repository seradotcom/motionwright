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


test("desktop AV master is linked only to session-native visual evidence and a measured saved voice", async ({ page }) => {
  // Synthetic Tauri transport; the native MLT driver and verified WAV bytes
  // have separate exact-SHA Rust/real-runtime CI evidence.
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const first = boot.project.scenes[0];
  const second = boot.project.scenes[1];
  const master = boot.project.deliverables[0];
  // The synthetic source covers only these Motion Canvas scenes.
  master.included_scene_ids = [first.id, second.id];
  const assetId = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
  const takeId = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
  const audioHash = "a".repeat(64);
  boot.project.assets.push({
    id: assetId,
    name: "measured-voice.wav",
    media_type: "audio/wav",
    content_sha256: audioHash,
    source_revision: "measured-audio-import",
  });
  boot.project.audio.voice_tracks.push({
    id: takeId,
    asset_id: assetId,
    label: "Native mastering voice take",
    sample_rate_hz: 48000,
    channels: 2,
    measured_duration: { num: "16", den: "1" },
    source_sha256: audioHash,
    loudness_lufs: null,
    true_peak_dbfs: null,
  });
  master.voice_track_id = takeId;

  const native = {
    project_resource: "project:" + boot.project.id,
    generation: boot.project.generation,
    revision: boot.project.revision + 1,
    deliverable_id: master.id,
    frame_rate: { num: 30, den: 1 },
    segments: [{
      segment_id: "native-test-segment",
      scene_ids: [first.id, second.id],
      frame_count: 480,
      plan_ref: "native-test-plan",
      fingerprint: "native-test-fingerprint",
      job_ref: "native-test-job",
      artifact: { kind: "synthetic-only" },
      verification: { kind: "synthetic-only" },
    }],
    preview: [{
      token: "native-session-token",
      segment_id: "native-test-segment",
      scene_ids: [first.id, second.id],
      frame_count: 480,
    }],
  };
  const masterReceipt = {
    export_token: "synthetic-export-token",
    project_resource: native.project_resource,
    generation: native.generation,
    revision: native.revision,
    deliverable_id: master.id,
    motion_segment_id: "native-test-segment",
    frame_rate: native.frame_rate,
    frame_count: 480,
    mezzanine: { profile: "ffv1" },
    source_audio: { relative_path: "owner-only-staged.wav", sha256: audioHash, sample_rate: 48000, channels: 2 },
    master: { profile: "h264-aac-mp4", artifact: { sha256: "b".repeat(64) } },
    decoded_audio: { kind: "synthetic-only" },
    sync: null,
  };
  await installRecipeAuthoringFixture(page);
  await page.addInitScript(({ initial, rendered, mastered }) => {
    const app = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
      __SYNTHETIC_AV__: { requests: Array<Record<string, unknown>>; exports: Array<Record<string, unknown>>; reviews: Array<Record<string, unknown>>; renders: number; effects: number };
    };
    let project = structuredClone(initial.project);
    app.__SYNTHETIC_AV__ = { requests: [], exports: [], reviews: [], renders: 0, effects: 0 };
    app.__TAURI_INTERNALS__ = {
      invoke: async (command, args) => {
        // Authoring is counted separately from the native-only operations below.
        const recipeRequest = args?.request as RecipeFixtureRequest | undefined;
        if (command === "issue_effect_grant" && recipeRequest?.effect === "project_edit"
            && recipeRequest.project_id === project.id && recipeRequest.generation === project.generation
            && recipeRequest.revision === project.revision) return { token: "synthetic-recipe-only" };
        if (command === "apply_change" && recipeRequest?.change?.type === "set_delivery_recipe") {
          const apply = (window as unknown as { __MW_RECIPE_FIXTURE_APPLY__: (source: RecipeFixtureProject, request: RecipeFixtureRequest) => Promise<RecipeFixtureProject> }).__MW_RECIPE_FIXTURE_APPLY__;
          project = await apply(project, recipeRequest);
          initial.project = structuredClone(project);
          rendered.revision = project.revision; // Future synthetic native reply uses the saved source.
          mastered.revision = project.revision; // Future synthetic native reply uses the saved source.
          return structuredClone(project);
        }

        if (command === "native_production_admission") return { ...args?.request, blocked: null };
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
          return window.__SYNTHETIC_PROJECT_READ__(command, args, { ...initial, project: structuredClone(project) });
        }
        if (command === "issue_effect_grant") {
          app.__SYNTHETIC_AV__.effects++;
          return { token: "synthetic-only-effect" };
        }
        if (command === "render_motion_canvas") {
          app.__SYNTHETIC_AV__.renders++;
          return structuredClone(rendered);
        }
        if (command === "assemble_av_master") {
          const request = args?.request as Record<string, unknown>;
          app.__SYNTHETIC_AV__.requests.push(request);
          return structuredClone(mastered);
        }
        if (command === "review_native_av_master") {
          app.__SYNTHETIC_AV__.reviews.push(args?.request as Record<string, unknown>);
          // Synthetic header only: CI tests transport, not actual decoding.
          return Uint8Array.from([0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0]);
        }
        if (command === "export_native_av_master") {
          const request = args?.request as Record<string, unknown>;
          app.__SYNTHETIC_AV__.exports.push(request);
          return {
            destination: request.destination,
            size_bytes: 8192,
            sha256: mastered.master.artifact.sha256,
            revision: mastered.revision,
            deliverable_id: mastered.deliverable_id,
            source_current: true,
            integrity_manifest_path: request.include_integrity_manifest
              ? String(request.destination) + ".motionwright-integrity.json"
              : null,
          };
        }
        if (command === "apply_change") {
          const request = args?.request as { change: { type: string; title?: string } };
          if (request.change.type !== "rename_project") throw new Error("Unrecognized synthetic creative operation");
          project = { ...project, title: request.change.title ?? "Changed", revision: project.revision + 1 };
          return structuredClone(project);
        }
        throw new Error("Unsupported synthetic operation: " + command);
      },
    };
  }, { initial: boot, rendered: native, mastered: masterReceipt });

  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  const masterPanel = page.getByRole("region", { name: "Canonical audiovisual mastering" });
  const assemble = masterPanel.getByRole("button", { name: "Assemble native AV master" });
  await expect(assemble).toBeDisabled();
  await expect(masterPanel).toContainText("Render the saved Motion Canvas cut");
  const renderStage = page.getByRole("region", { name: "Native Motion Canvas production", exact: true });
  await masterPanel.getByRole("link", { name: "Back to Render", exact: true }).press("Enter");
  await expect(renderStage).toBeFocused();

  await page.getByLabel(first.name + " narrative role").selectOption("hook");
  await page.getByLabel(first.name + " motion archetype").selectOption("statement");
  await page.getByLabel(second.name + " narrative role").selectOption("problem");
  await page.getByLabel(second.name + " motion archetype").selectOption("diagram_build");
  await saveFixtureRecipe(page);
  await page.getByRole("button", { name: "Check Film projection" }).click();
  await expect(page.getByLabel("First native production readiness")).toContainText("Ready to request source rendering.");
  await page.getByRole("button", { name: "Render native segments" }).click();
  await expect(page.getByLabel("Native render evidence")).toContainText("Frames verified");
  await expect(page.getByText("Render the cut to verify actual frames.", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("First native production readiness")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Render native segments again", exact: true })).toBeEnabled();
  await expect(assemble).toBeEnabled();
  await renderStage.getByRole("link", { name: "Open Master", exact: true }).press("Enter");
  await expect(masterPanel).toBeFocused();
  const revision = await page.locator(".revision-chip").first().innerText();

  await assemble.click();
  const receipt = page.getByLabel("Native AV master evidence");
  await expect(receipt).toContainText("480");
  await expect(receipt).toContainText("Current revision");
  await expect(receipt).toContainText("SHA-256");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);

  const invocations = await page.evaluate(() => (
    window as unknown as { __SYNTHETIC_AV__: { requests: Array<Record<string, unknown>>; renders: number; effects: number } }
  ).__SYNTHETIC_AV__);
  expect(invocations.renders).toBe(1);
  expect(invocations.effects).toBe(2);
  expect(invocations.requests).toHaveLength(1);
  expect(invocations.requests[0]).toMatchObject({
    project_id: boot.project.id,
    generation: boot.project.generation,
    revision: boot.project.revision + 1,
    deliverable_id: master.id,
    voice_track_id: takeId,
    preview_token: "native-session-token",
  });
  expect(invocations.requests[0]).not.toHaveProperty("file");
  expect(invocations.requests[0]).not.toHaveProperty("path");
  expect(invocations.requests[0]).not.toHaveProperty("motion");
  expect(invocations.requests[0]).not.toHaveProperty("audio");

  const reviewAction = masterPanel.getByRole("button", { name: "Review native MP4" });
  await expect(reviewAction).toBeEnabled();
  await reviewAction.click();
  const review = masterPanel.getByRole("region", { name: "Native master playback review" });
  await expect(review).toBeVisible();
  await expect.poll(async () => page.evaluate(() => (
    window as unknown as { __SYNTHETIC_AV__: { reviews: Array<unknown> } }
  ).__SYNTHETIC_AV__.reviews.length)).toBe(1);
  const reviewArgs = await page.evaluate(() => (
    window as unknown as { __SYNTHETIC_AV__: { reviews: Array<Record<string, unknown>> } }
  ).__SYNTHETIC_AV__.reviews[0]);
  expect(reviewArgs).toMatchObject({
    project_id: boot.project.id,
    generation: boot.project.generation,
    revision: boot.project.revision + 1,
    export_token: "synthetic-export-token",
  });
  expect(reviewArgs).not.toHaveProperty("path");
  expect(reviewArgs).not.toHaveProperty("sha256");
  expect(reviewArgs).not.toHaveProperty("effect_grant");
  await masterPanel.getByRole("button", { name: "Close native review" }).click();
  await expect(review).toHaveCount(0);

  const delivery = page.getByRole("region", { name: "Verified native MP4 delivery" });
  const exportAction = delivery.getByRole("button", { name: "Export verified MP4" });
  await expect(exportAction).toBeDisabled();
  await page.getByLabel("Verified MP4 export path").fill("/tmp/motionwright-delivered-master.mp4");
  const includeIntegrity = page.getByRole("checkbox", { name: "Write portable MP4 integrity receipt" });
  await expect(includeIntegrity).not.toBeChecked();
  await includeIntegrity.check();
  await expect(exportAction).toBeEnabled();
  await exportAction.click();
  const exportReceipt = page.getByLabel("Verified MP4 delivery receipt");
  await expect(exportReceipt).toContainText("/tmp/motionwright-delivered-master.mp4");
  await expect(exportReceipt).toContainText("Verified for this revision");
  await expect(exportReceipt).toContainText("8192");
  await expect(exportReceipt).toContainText("motionwright-delivered-master.mp4.motionwright-integrity.json");
  await expect(delivery).toContainText("The unsigned receipt");
  const afterExport = await page.evaluate(() => (
    window as unknown as { __SYNTHETIC_AV__: { exports: Array<Record<string, unknown>>; effects: number } }
  ).__SYNTHETIC_AV__);
  expect(afterExport.effects).toBe(3);
  expect(afterExport.exports).toHaveLength(1);
  expect(afterExport.exports[0]).toMatchObject({
    project_id: boot.project.id,
    generation: boot.project.generation,
    revision: boot.project.revision + 1,
    export_token: "synthetic-export-token",
    destination: "/tmp/motionwright-delivered-master.mp4",
    include_integrity_manifest: true,
  });
  expect(afterExport.exports[0]).not.toHaveProperty("source");
  expect(afterExport.exports[0]).not.toHaveProperty("sha256");
  expect(afterExport.exports[0]).not.toHaveProperty("master");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);

  await page.getByRole("button", { name: "Brief", exact: true }).click();
  await page.locator("#project-title-rich").fill("Changed after native AV master");
  await page.getByRole("button", { name: "Save title" }).click();
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await expect(receipt).toContainText("Earlier revision");
  await expect(exportReceipt).toContainText("Verified for an earlier revision");
  await expect(assemble).toBeDisabled();
  await page.locator(".delivery-mp4-settings > summary").press("Enter");
  await expect(page.getByRole("button", { name: "Export verified MP4" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Review native MP4" })).toBeDisabled();
});

test("UI refuses to offer native mastering for incompatible measured voice duration", async ({ page }) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const first = boot.project.scenes[0];
  const second = boot.project.scenes[1];
  const profile = boot.project.deliverables[0];
  profile.included_scene_ids = [first.id, second.id];
  const takeId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const assetId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const hash = "f".repeat(64);
  boot.project.assets.push({ id: assetId, name: "voice.wav", media_type: "audio/wav", content_sha256: hash, source_revision: null });
  boot.project.audio.voice_tracks.push({
    id: takeId, asset_id: assetId, label: "Too short", sample_rate_hz: 48000,
    channels: 2, measured_duration: { num: "1", den: "1" },
    source_sha256: hash, loudness_lufs: null, true_peak_dbfs: null,
  });
  profile.voice_track_id = takeId;
  await installRecipeAuthoringFixture(page);
  await page.addInitScript(({ initial, sceneIds }) => {
    const app = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };
    };
    app.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => {
        // Authoring is counted separately from the native-only operations below.
        const recipeRequest = args?.request as RecipeFixtureRequest | undefined;
        if (cmd === "issue_effect_grant" && recipeRequest?.effect === "project_edit"
            && recipeRequest.project_id === initial.project.id && recipeRequest.generation === initial.project.generation
            && recipeRequest.revision === initial.project.revision) return { token: "synthetic-recipe-only" };
        if (cmd === "apply_change" && recipeRequest?.change?.type === "set_delivery_recipe") {
          const apply = (window as unknown as { __MW_RECIPE_FIXTURE_APPLY__: (source: RecipeFixtureProject, request: RecipeFixtureRequest) => Promise<RecipeFixtureProject> }).__MW_RECIPE_FIXTURE_APPLY__;
          initial.project = await apply(initial.project, recipeRequest);
          return structuredClone(initial.project);
        }

        if (cmd === "native_production_admission") return { ...args?.request, blocked: null };
        if (cmd === "production_runtime_status") return {
          status: "ready", reason: null, expected_version: "1.0.0",
          observed_version: "1.0.0", version_compatible: true,
          executable_sha256: "a".repeat(64), connection_identity: "b".repeat(64),
          pinned_revision: "c".repeat(40),
        };
        if (cmd === "motion_canvas_preflight") {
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

      if (cmd === "bootstrap" || cmd === "project_projection_head" || cmd === "open_project") {
        return window.__SYNTHETIC_PROJECT_READ__(cmd, args, structuredClone(initial));
      }
      if (cmd === "issue_effect_grant") return { token: "synthetic-only" };
      if (cmd === "render_motion_canvas") return {
        project_resource: "project:" + initial.project.id,
        generation: initial.project.generation,
        revision: initial.project.revision,
        deliverable_id: initial.project.deliverables[0].id,
        frame_rate: { num: 30, den: 1 },
        segments: [{ segment_id: "native-one", scene_ids: sceneIds, frame_count: 480,
          plan_ref: "test", fingerprint: "test", job_ref: "test", artifact: {}, verification: {} }],
        preview: [{ token: "synthetic", segment_id: "native-one", scene_ids: sceneIds, frame_count: 480 }],
      };
      throw new Error("Synthetic test must not dispatch AV master: " + cmd);
    }};
  }, { initial: boot, sceneIds: [first.id, second.id] });
  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await page.getByLabel(first.name + " narrative role").selectOption("hook");
  await page.getByLabel(first.name + " motion archetype").selectOption("statement");
  await page.getByLabel(second.name + " narrative role").selectOption("problem");
  await page.getByLabel(second.name + " motion archetype").selectOption("diagram_build");
  await saveFixtureRecipe(page);
  await page.getByRole("button", { name: "Check Film projection" }).click();
  await expect(page.getByLabel("First native production readiness")).toContainText("Ready to request source rendering.");
  await page.getByRole("button", { name: "Render native segments" }).click();
  const panel = page.getByRole("region", { name: "Canonical audiovisual mastering" });
  await expect(panel.getByRole("button", { name: "Assemble native AV master" })).toBeDisabled();
  await expect(panel).toContainText("must match the exact video cut (within one 48 kHz sample)");
});

test("browser demo never claims native AV master authority", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await expect(page.getByRole("button", { name: "Create hybrid master", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Assemble native AV master" })).toHaveCount(0);
  await expect(page.getByLabel("Native AV master evidence")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Review native MP4" })).toBeDisabled();
  await page.locator(".delivery-mp4-settings > summary").press("Enter");
  await expect(page.getByRole("checkbox", { name: "Write portable MP4 integrity receipt" })).toBeDisabled();
});
