import { openDeliveryProfileCustomization, openDeliveryProfilePicker } from "./support/deliveryProfileActions";
import { expect, test } from "./support/selectedSyntheticProject";
import { fixtureBootstrap } from "../src/fixture";
import { defaultOriginalMix } from "../src/deliveryRecipe";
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
        || request.effect_grant !== "synthetic-project-edit"
        || (request.change?.type !== "set_delivery_recipe" && request.change?.type !== "upsert_deliverable")) {
      throw new Error("Synthetic authoring fixture rejected a stale or unsupported project edit.");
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


test("Deliver checks multi-segment source readiness with only an owner preview token", async ({ page }, info) => {
  // Explicitly synthetic Tauri bridge for UI/IPC; this does NOT fabricate a
  // real native render or prove that a two-segment final MP4 exists.
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const profile = boot.project.deliverables[0];
  const scenes = boot.project.scenes.filter((item) => item.renderer === "motion-canvas");
  scenes[0].duration = { num: "6", den: "1" };
  scenes[1].start = { num: "6", den: "1" };
  scenes[1].duration = { num: "10", den: "1" };
  profile.included_scene_ids = scenes.map(scene => scene.id);
  const previewToken = "77777777-7777-4777-8777-777777777777";
  const source = {
    project_resource: "project:" + boot.project.id,
    generation: boot.project.generation,
    revision: boot.project.revision + 1,
    deliverable_id: profile.id,
    frame_rate: { num: 30, den: 1 },
    segments: scenes.map((scene, i) => ({
      segment_id: "segment-" + i,
      scene_ids: [scene.id],
      frame_count: i === 0 ? 180 : 300,
      plan_ref: "synthetic-plan-" + i,
      fingerprint: "synthetic-fingerprint-" + i,
      job_ref: "synthetic-job-" + i,
      artifact: {},
      verification: {},
    })),
    preview: [{
      token: previewToken,
      segment_id: "segment-0",
      scene_ids: [scenes[0].id],
      frame_count: 180,
    }],
  };
  await installRecipeAuthoringFixture(page);
  await page.addInitScript(({ initial, evidence, token }) => {
    const shim = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
      __SOURCE_READS__: Array<Record<string, unknown>>;
      __FILM_READS__: number[];
      __FINISH_SOURCE_RECHECK__?: () => void;
    };
    shim.__SOURCE_READS__ = [];
    shim.__FILM_READS__ = [];
    shim.__TAURI_INTERNALS__ = {
      invoke: async (command, args) => {
        // Authoring is counted separately from the native-only operations below.
        const recipeRequest = args?.request as RecipeFixtureRequest | undefined;
        if (command === "issue_effect_grant" && recipeRequest?.effect === "project_edit"
            && recipeRequest.project_id === initial.project.id && recipeRequest.generation === initial.project.generation
            && recipeRequest.revision === initial.project.revision) return { token: "synthetic-project-edit" };
        if (command === "apply_change" && (recipeRequest?.change?.type === "set_delivery_recipe"
            || recipeRequest?.change?.type === "upsert_deliverable")) {
          const apply = (window as unknown as { __MW_RECIPE_FIXTURE_APPLY__: (source: RecipeFixtureProject, request: RecipeFixtureRequest) => Promise<RecipeFixtureProject> }).__MW_RECIPE_FIXTURE_APPLY__;
          initial.project = await apply(initial.project, recipeRequest);
          if (recipeRequest.change.type === "set_delivery_recipe") evidence.revision = initial.project.revision;
          return structuredClone(initial.project);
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
          shim.__FILM_READS__.push(scope.revision);
          const selected = initial.project.deliverables.find(profile => profile.id === scope.deliverable_id)!;
          const segments = evidence.segments
            .filter(segment => selected.included_scene_ids.includes(segment.scene_ids[0]))
            .map(({ segment_id, scene_ids, frame_count }) => ({ segment_id, scene_ids, frame_count }));
          const total = segments.reduce((sum, segment) => sum + segment.frame_count, 0);
          return {
            project_resource: "project:" + scope.project_id,
            generation: scope.generation, revision: scope.revision,
            deliverable_id: scope.deliverable_id,
            verdict: "projection_ready", reason: null, segment_count: segments.length, total_frames: total,
            within_mlt_observation_budget: total <= 204,
            mlt_observation_frame_limit: 204, segments,
          };
        }

        if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
          return window.__SYNTHETIC_PROJECT_READ__(command, args, { ...initial, project: structuredClone(initial.project) });
        }
        if (command === "issue_effect_grant") return { token: "synthetic-grant" };
        if (command === "render_motion_canvas") return structuredClone(evidence);
        if (command === "preflight_multi_segment_mlt_readiness") {
          const request = args?.request as Record<string, unknown>;
          shim.__SOURCE_READS__.push(request);
          if (request.preview_token !== token) throw Error("Owner token is required");
          const wrongSegment = shim.__SOURCE_READS__.length === 2;
          if (wrongSegment) {
            await new Promise<void>(finish => { shim.__FINISH_SOURCE_RECHECK__ = finish; });
          }
          return {
            project_resource: evidence.project_resource,
            generation: evidence.generation,
            revision: evidence.revision,
            deliverable_id: evidence.deliverable_id,
            verdict: "source_manifest_ready",
            mlt_profile: "h264-1080p",
            within_mlt_observation_budget: false,
            mlt_observation_frame_limit: 204,
            total_frames: 480,
            segments: [
              { segment_id: "segment-0", scene_ids: [evidence.segments[0].scene_ids[0]], start_frame: 0, frame_count: 180 },
              { segment_id: wrongSegment ? "unrelated-segment" : "segment-1", scene_ids: [evidence.segments[1].scene_ids[0]], start_frame: 180, frame_count: 300 },
            ],
            evidence_scope: "manifest-digest-verified-not-composited-mp4",
          };
        }
        throw Error("UI synthetic source-readiness test cannot run command " + command);
      },
    };
  }, { initial: boot, evidence: source, token: previewToken });

  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  const region = page.getByRole("region", { name: "Multi-segment native MLT source readiness" });
  await expect(region).toHaveCount(0);
  for (const scene of scenes) {
    await page.getByLabel(scene.name + " narrative role").selectOption("mechanism");
    await page.getByLabel(scene.name + " motion archetype").selectOption("statement");
  }
  await saveFixtureRecipe(page);
  await page.getByRole("button", { name: "Check Film projection" }).click();
  await expect(page.getByLabel("First native production readiness")).toContainText("Ready to request source rendering.");
  const filmResult = page.getByLabel("Native Film preflight result");
  await expect(filmResult).toContainText("This cut needs 480 frames. Native mastering can verify up to 204 at this resolution.");
  const cut = page.getByRole("region", { name: "Variant content", exact: true });
  const filmLimit = page.locator("#delivery-render-limit");
  await expect(filmLimit).toContainText("480 frames");
  await expect(filmLimit).toContainText("204 frames");
  const filmCutLink = filmLimit.getByRole("link", { name: "Review variant cut", exact: true });
  await filmCutLink.press("Enter");
  await expect(cut).toBeFocused();
  const capacity = cut.getByRole("group", { name: "Mastering frame limit" });
  await expect(capacity).toContainText("Saved cut480");
  await expect(capacity).toContainText("Frame limit204");
  await expect(cut.getByRole("group", { name: scenes[0].name, exact: true })).toContainText("180 frames");
  await expect(cut.getByRole("group", { name: scenes[1].name, exact: true })).toContainText("300 frames");
  await expect(region).toHaveCount(0);
  await cut.getByRole("button", { name: "Back to Render", exact: true }).press("Enter");
  await expect(filmCutLink).toBeFocused();
  await expect(filmCutLink).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Render native segments" }).click();
  await expect(region).toBeVisible();
  const check = region.getByRole("button", { name: "Check native multi-segment sources" });
  await expect(check).toBeEnabled();
  await check.click();
  const report = page.getByLabel("Multi-segment source preflight result");
  await expect(report).toContainText("2 segments");
  await expect(report).toContainText("480 exact frames");
  await expect(report).toContainText("This cut needs 480 frames. Native mastering can verify up to 204 at this resolution.");
  const master = page.getByRole("region", { name: "Canonical audiovisual mastering" });
  const assemble = master.getByRole("button", { name: "Assemble multi-segment MP4" });
  await expect(assemble).toBeDisabled();
  await expect(report).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await check.press("Enter");
  await expect(check).toBeFocused();
  await expect(check).toHaveAttribute("aria-busy", "true");
  await expect(report).toHaveCount(0);
  await expect(assemble).toBeDisabled();
  await page.evaluate(() => Reflect.get(window, "__FINISH_SOURCE_RECHECK__")());
  const sourceError = region.getByRole("alert");
  await expect(sourceError).toContainText("The verification belongs to a different saved cut.");
  await expect(sourceError).toBeFocused();
  await expect(sourceError).toBeInViewport();
  const checkFromMaster = master.getByRole("link", { name: "Check native sources", exact: true });
  await checkFromMaster.press("Enter");
  await expect(check).toBeFocused();
  await check.press("Enter");
  await expect(report).toBeFocused();
  await expect(report).toContainText("480 exact frames");
  await expect(sourceError).toHaveCount(0);
  await expect(assemble).toBeDisabled();
  const activeProfile = page.locator('.delivery-profile-index button[data-profile-id="' + profile.id + '"]');
  const revision = page.locator(".command-bar .revision-chip");
  await expect(revision).toHaveText("r" + (boot.project.revision + 1));

  const masterCutLink = master.getByRole("link", { name: "Review variant cut", exact: true });
  await masterCutLink.press("Enter");
  await expect(cut).toBeFocused();
  await expect(cut.getByText("Variant content", { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(cut.getByRole("button", { name: "Use full sequence", exact: true })).toBeVisible();
  await expect(activeProfile).toHaveAttribute("aria-pressed", "true");
  await expect(revision).toHaveText("r" + (boot.project.revision + 1));
  const sceneIncludes = cut.getByRole("checkbox", { name: "Include", exact: true });
  await sceneIncludes.nth(0).press("Space");
  await expect(capacity).toContainText("Draft cut300");
  await expect(capacity.getByRole("status")).toContainText("Draft exceeds the recorded frame limit.");
  await sceneIncludes.nth(0).press("Space");
  await sceneIncludes.nth(1).press("Space");
  await expect(sceneIncludes.nth(1)).toBeFocused();
  await expect(capacity).toContainText("Draft cut180");
  await expect(capacity.getByRole("status")).toContainText("Draft is within the recorded frame limit.");
  await expect.poll(() => capacity.evaluate(panel => panel.scrollWidth - panel.clientWidth)).toBeLessThanOrEqual(1);
  await expect(capacity).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("mastering-frame-limit-390.png") });
  await page.setViewportSize({ width: 320, height: 720 });
  await expect.poll(() => cut.evaluate(panel => panel.scrollWidth - panel.clientWidth)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await openDeliveryProfileCustomization(page);
  await page.getByLabel("Frame rate", { exact: true }).selectOption("24/1");
  await expect(capacity.getByRole("status")).toContainText("Use the saved dimensions and frame rate");
  await expect(capacity).not.toContainText("Draft cut180");
  await expect(cut.getByText("180 frames", { exact: true })).toHaveCount(0);
  await page.getByLabel("Frame rate", { exact: true }).selectOption("30/1");
  await expect(capacity).toContainText("Draft cut180");
  await cut.getByRole("button", { name: "Back to Master", exact: true }).press("Enter");
  await expect(masterCutLink).toBeFocused();
  await expect(masterCutLink).toBeInViewport({ ratio: 1 });
  await expect(master.locator("#delivery-master-limit")).toContainText("480 frames");
  await expect(assemble).toBeDisabled();
  await expect(revision).toHaveText("r" + (boot.project.revision + 1));
  const requests = await page.evaluate(() => (
    window as unknown as { __SOURCE_READS__: Array<Record<string, unknown>> }
  ).__SOURCE_READS__);
  expect(requests).toHaveLength(3);
  expect(requests.every(request => JSON.stringify(request) === JSON.stringify(requests[0]))).toBe(true);
  expect(requests[0]).toEqual({
    project_id: boot.project.id,
    generation: boot.project.generation,
    revision: boot.project.revision + 1,
    deliverable_id: profile.id,
    preview_token: previewToken,
  });
  expect(JSON.stringify(requests[0])).not.toMatch(/manifest|output_root|source_options|path|sha256|render_evidence/);

  await masterCutLink.press("Enter");
  await page.getByRole("button", { name: "Save profile", exact: true }).click();
  await expect(revision).toHaveText("r" + (boot.project.revision + 2));
  const savedCheck = cut.getByRole("group", { name: "Saved cut verification" });
  await expect(savedCheck.getByRole("status")).toContainText("Check Film again");
  await expect(master.locator("#delivery-master-limit")).toHaveCount(0);
  const filmCheck = page.getByRole("button", { name: "Check Film projection", exact: true });
  await savedCheck.getByRole("link", { name: "Go to Film check" }).press("Enter");
  await expect(filmCheck).toBeFocused();
  await expect(filmCheck).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => Reflect.get(window, "__FILM_READS__"))).toEqual([boot.project.revision + 1]);
  await filmCheck.press("Enter");
  await expect(filmResult).toContainText("180 planned frames at r" + (boot.project.revision + 2));
  await expect(savedCheck).toHaveCount(0);
  expect(await page.evaluate(() => Reflect.get(window, "__FILM_READS__"))).toEqual([boot.project.revision + 1, boot.project.revision + 2]);

  await openDeliveryProfilePicker(page);
  const alternateProfile = page.getByRole("list", { name: "Delivery profile index" }).getByRole("button").nth(1);
  const alternateProfileId = await alternateProfile.getAttribute("data-profile-id");
  await alternateProfile.press("Space");
  await expect(page.locator(".delivery-profile-index button[aria-pressed=true]")).toHaveAttribute("data-profile-id", alternateProfileId!);
  await expect(region).toHaveCount(0);
  await expect(report).toHaveCount(0);
});

test("a reopened over-limit capture carries its verified limit through Timeline without enabling mastering", async ({ page }, info) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const profile = boot.project.deliverables[0];
  const scenes = boot.project.scenes.filter(scene => scene.renderer === "motion-canvas").slice(0, 2);
  for (const scene of boot.project.scenes) scene.status = "draft";
  boot.project.locks = [];
  profile.included_scene_ids = scenes.map(scene => scene.id);
  const segments = scenes.map((scene, index) => ({
    segment_id: "saved-" + index, scene_ids: [scene.id],
    frame_count: Number(scene.duration.num) * 30 / Number(scene.duration.den),
  }));
  const total = segments.reduce((sum, segment) => sum + segment.frame_count, 0);
  expect(segments.every(segment => segment.frame_count > 204)).toBe(true);
  boot.project = await applySyntheticFixtureChange(boot.project, {
    type: "set_delivery_recipe", deliverable_profile_id: profile.id,
    recipe: { schema: "motionwright.delivery-recipe/1", original_mix: defaultOriginalMix(), scene_intents: scenes.map(scene => ({
      scene_id: scene.id, role: "mechanism", archetype: "statement",
    })) },
  });
  const receipt = {
    receipt_id: "11111111-1111-4111-8111-111111111111",
    capture_sha256: "a".repeat(64), segment_count: segments.length, frame_count: total, fps_num: 30, fps_den: 1,
  };
  await page.addInitScript(({ initial, profileId, segments, receipt }) => {
    const current = initial.project;
    const calls: string[] = [];
    let sourceReads = 0;
    Reflect.set(window, "__SAVED_LIMIT_CALLS__", calls);
    Reflect.set(window, "__TAURI_INTERNALS__", { invoke: async (command: string, args?: Record<string, unknown>) => {
      calls.push(command);
      const request = args?.request as Record<string, unknown> | undefined;
      const scope = { project_id: current.id, generation: current.generation, revision: current.revision, deliverable_id: profileId };
      if (["bootstrap", "project_projection_head", "open_project"].includes(command)) {
        return window.__SYNTHETIC_PROJECT_READ__(command, args, initial);
      }
      if (command === "native_production_admission") return { ...request, blocked: null };
      if (command === "production_runtime_status") return {
        status: "ready", reason: null, expected_version: "1.0.0", observed_version: "1.0.0",
        version_compatible: true, executable_sha256: "a".repeat(64), connection_identity: "b".repeat(64),
        pinned_revision: "c".repeat(40),
      };
      const token = (index: number) => "22222222-2222-4222-8222-22222222222" + index;
      if (command === "saved_motion_capture_inventory") {
        return { schema: "motionwright.saved-motion-inventory/1", ...scope, capture: receipt };
      }
      if (command === "recover_saved_motion_capture") {
        return {
          receipt_id: receipt.receipt_id, capture_sha256: receipt.capture_sha256,
          project_resource: "project:" + current.id, generation: current.generation,
          revision: current.revision, deliverable_id: profileId, frame_rate: { num: 30, den: 1 },
          segments: segments.map((segment, index) => ({
            ...segment, plan_ref: "saved-plan-" + index, fingerprint: "b".repeat(64), job_ref: "saved-job-" + index,
            artifact: { frame_count: segment.frame_count, manifest_sha256: "c".repeat(64) }, verification: {},
          })),
          preview: segments.map((segment, index) => ({ ...segment, token: token(index) })),
        };
      }
      if (command === "preflight_multi_segment_mlt_readiness") {
        if (request?.preview_token !== token(0)) throw new Error("Original preview token is required");
        const mismatched = ++sourceReads > 1;
        let start = 0;
        return {
          project_resource: "project:" + current.id, generation: current.generation, revision: current.revision,
          deliverable_id: profileId, verdict: "source_manifest_ready", mlt_profile: "h264-1080p",
          within_mlt_observation_budget: false, mlt_observation_frame_limit: 204, total_frames: receipt.frame_count,
          segments: segments.map((segment, index) => {
            const current = { ...segment, start_frame: start,
              segment_id: mismatched && index === 0 ? "unrelated-segment" : segment.segment_id };
            start += segment.frame_count;
            return current;
          }),
          evidence_scope: "manifest-digest-verified-not-composited-mp4",
        };
      }
      if (command === "project_history") return [];
      throw new Error("Unexpected command " + command);
    } });
  }, { initial: boot, profileId: profile.id, segments, receipt });

  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await page.getByRole("button", { name: "Find saved capture", exact: true }).press("Enter");
  await page.getByRole("button", { name: "Reopen saved capture", exact: true }).press("Enter");
  const checkSources = page.getByRole("button", { name: "Check native multi-segment sources", exact: true });
  await checkSources.press("Enter");
  const renderLimit = page.locator("#delivery-render-limit");
  await expect(renderLimit).toContainText(total + " frames");
  await expect(renderLimit).toContainText("Capacity from the rendered source check.");
  const fromRender = renderLimit.getByRole("button", { name: "Review scene timing", exact: true });
  await expect(fromRender).toBeVisible();
  const masterLimit = page.locator("#delivery-master-limit");
  const fromMaster = masterLimit.getByRole("button", { name: "Review scene timing", exact: true });
  await fromMaster.press("Enter");
  await expect(page.getByRole("button", { name: "Timeline editing actions", exact: true })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: "Trim scene end", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Back to delivery check", exact: true }).press("Enter");
  await expect(fromMaster).toBeFocused();
  await expect(fromMaster).toBeInViewport({ ratio: 1 });
  await expect(masterLimit).toContainText("204 frames");
  await expect(masterLimit).toContainText("Capacity from the last source check.");
  await expect(page.getByLabel("Multi-segment source preflight result", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Assemble multi-segment MP4", exact: true })).toBeDisabled();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + boot.project.revision);
  const calls = await page.evaluate(() => Reflect.get(window, "__SAVED_LIMIT_CALLS__") as string[]);
  expect(calls.filter(call => call === "preflight_multi_segment_mlt_readiness")).toHaveLength(1);
  expect(calls).not.toContain("motion_canvas_preflight");
  expect(calls).not.toContain("issue_effect_grant");
  expect(calls).not.toContain("render_motion_canvas");
  await page.screenshot({ path: info.outputPath("reopened-master-limit-390.png") });
  await checkSources.press("Enter");
  const sourceError = page.getByRole("region", { name: "Multi-segment native MLT source readiness" }).getByRole("alert");
  await expect(sourceError).toContainText("The verification belongs to a different saved cut.");
  await expect(masterLimit).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Assemble multi-segment MP4", exact: true })).toBeDisabled();
});

test("Browser demo has no native multi-segment readiness source", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await expect(page.getByRole("region", { name: "Multi-segment native MLT source readiness" })).toHaveCount(0);
});
