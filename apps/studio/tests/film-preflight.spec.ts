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
async function installRecipeAuthoringFixture(page: RecipeFixturePage, repair?: { sceneId: string; nodeId: string }) {
  await page.exposeFunction("__MW_RECIPE_FIXTURE_APPLY__", async (source: RecipeFixtureProject, request: RecipeFixtureRequest) => {
    const change = request.change;
    const changesRepairLayer = repair
      && (change?.type === "transform_canvas_node" || change?.type === "set_canvas_keyframe")
      && change.scene_id === repair.sceneId && change.node_id === repair.nodeId;
    if (request.project_id !== source.id || request.generation !== source.generation || request.revision !== source.revision
        || request.effect_grant !== "synthetic-recipe-only" || !change
        || (change.type !== "set_delivery_recipe" && !changesRepairLayer)) {
      throw new Error("Synthetic recipe fixture rejected a stale or unsupported authoring request.");
    }
    return applySyntheticFixtureChange(source, change);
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


test("native semantic Film preflight is read-only and cannot be mistaken for real render", async ({ page }) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const sceneA = boot.project.scenes[0];
  const sceneB = boot.project.scenes[1];
  await installRecipeAuthoringFixture(page);
  await page.addInitScript(({ initial }) => {
    const runtime = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
      __PREFLIGHT__: { calls: Array<{ project_id: string; options: unknown }>; renders: number; unsupported: boolean };
    };
    runtime.__PREFLIGHT__ = { calls: [], renders: 0, unsupported: false };
    runtime.__TAURI_INTERNALS__ = {
      invoke: async (command, args) => {
        // Authoring is counted separately from the native-only operations below.
        const recipeRequest = args?.request as RecipeFixtureRequest | undefined;
        if (command === "issue_effect_grant" && recipeRequest?.effect === "project_edit"
            && recipeRequest.project_id === initial.project.id && recipeRequest.generation === initial.project.generation
            && recipeRequest.revision === initial.project.revision) return { token: "synthetic-recipe-only" };
        if (command === "apply_change" && recipeRequest?.change?.type === "set_delivery_recipe") {
          const apply = (window as unknown as { __MW_RECIPE_FIXTURE_APPLY__: (source: RecipeFixtureProject, request: RecipeFixtureRequest) => Promise<RecipeFixtureProject> }).__MW_RECIPE_FIXTURE_APPLY__;
          initial.project = await apply(initial.project, recipeRequest);
          return structuredClone(initial.project);
        }

        if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
          return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(initial));
        }
        if (command === "native_production_admission") return { ...args?.request, blocked: null };
        if (command === "motion_canvas_preflight") {
          const request = args?.request as {
            project_id: string; generation: string; revision: number;
            deliverable_id: string; options: { scene_intents: unknown[] };
          };
          runtime.__PREFLIGHT__.calls.push({
            project_id: request.project_id, options: request.options,
          });
          if (runtime.__PREFLIGHT__.unsupported) return {
            project_resource: "project:" + request.project_id,
            generation: request.generation,
            revision: request.revision,
            deliverable_id: request.deliverable_id,
            verdict: "unsupported",
            reason: "The saved output uses an unsupported Film profile.",
            segment_count: 0, total_frames: 0, segments: [],
          };
          return {
            project_resource: "project:" + request.project_id,
            generation: request.generation,
            revision: request.revision,
            deliverable_id: request.deliverable_id,
            verdict: "projection_ready",
            reason: null,
            segment_count: 1,
            total_frames: 450,
            segments: [{ segment_id: "semantic-only", scene_ids: [
              initial.project.scenes[0].id, initial.project.scenes[1].id,
            ], frame_count: 450 }],
          };
        }
        if (command === "render_motion_canvas") {
          runtime.__PREFLIGHT__.renders++;
          throw new Error("The synthetic bridge must not run a native render.");
        }
        throw new Error("Unsupported synthetic command " + command);
      },
    };
  }, { initial: boot });
  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await page.getByLabel(sceneA.name + " narrative role").selectOption("hook");
  await page.getByLabel(sceneA.name + " motion archetype").selectOption("statement");
  await page.getByLabel(sceneB.name + " narrative role").selectOption("problem");
  await page.getByLabel(sceneB.name + " motion archetype").selectOption("diagram_build");
  await saveFixtureRecipe(page);
  const originalRevision = await page.locator(".revision-chip").first().innerText();
  await page.getByRole("button", { name: "Check Film projection" }).click();
  const report = page.getByLabel("Native Film preflight result");
  await expect(report).toContainText("Film projection supports 1 segment and 450 planned frames");
  await expect(report).toContainText("Render the cut to verify actual frames.");
  await expect(page.locator(".revision-chip").first()).toHaveText(originalRevision);
  const result = await page.evaluate(() => (
    window as unknown as {
      __PREFLIGHT__: { calls: Array<{ project_id: string; options: { scene_intents: unknown[] } }>; renders: number };
    }
  ).__PREFLIGHT__);
  expect(result.calls).toHaveLength(1);
  expect(result.calls[0].project_id).toBe(boot.project.id);
  expect(result.calls[0].options.scene_intents).toHaveLength(2);
  expect(result.renders).toBe(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => (window as unknown as { __PREFLIGHT__: { unsupported: boolean } }).__PREFLIGHT__.unsupported = true);
  const checkFilm = page.getByRole("button", { name: "Check Film projection", exact: true });
  await checkFilm.press("Enter");
  const reviewProfile = report.getByRole("link", { name: "Review output profile", exact: true });
  await expect(reviewProfile).toBeVisible();
  await reviewProfile.press("Enter");
  const heading = page.getByRole("heading", { name: boot.project.deliverables[0].name, exact: true });
  const backToFilm = page.getByRole("link", { name: "Back to Film check", exact: true });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport({ ratio: 1 });
  await backToFilm.press("Enter");
  await expect(checkFilm).toBeFocused();
  await expect(checkFilm).toBeInViewport({ ratio: 1 });
  await expect(backToFilm).toHaveCount(0);

  await reviewProfile.press("Enter");
  const profileName = page.getByLabel("Profile name", { exact: true });
  const savedName = await profileName.inputValue();
  await profileName.fill(savedName + " draft");
  await expect(checkFilm).toBeDisabled();
  await backToFilm.press("Enter");
  await expect(page.getByRole("heading", { name: "Render the cut", exact: true })).toBeFocused();
  await expect(profileName).toHaveValue(savedName + " draft");
  await profileName.fill(savedName);

  await reviewProfile.press("Enter");
  const sections = page.getByRole("navigation", { name: "Delivery sections", exact: true });
  await sections.getByRole("link", { name: "Render", exact: true }).press("Enter");
  await expect(backToFilm).toHaveCount(0);
  await expect(checkFilm).toBeFocused();
  await expect(checkFilm).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".command-bar .revision-chip")).toHaveText(originalRevision);
  const requests = await page.evaluate(() =>
    (window as unknown as { __PREFLIGHT__: { calls: unknown[]; renders: number } }).__PREFLIGHT__);
  expect(requests.calls).toHaveLength(2);
  expect(requests.renders).toBe(0);

  // Changing authored intent invalidates the visible semantic preflight.
  await page.getByLabel(sceneA.name + " narrative role").selectOption("comparison");
  await expect(report).toHaveCount(0);
});

test("unsupported Film projection prevents native dispatch for unchanged inputs", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const profile = boot.project.deliverables[1];
  const sceneToRepair = boot.project.scenes[1];
  const layerToRepair = sceneToRepair.nodes[1];
  const repair = { sceneId: sceneToRepair.id, nodeId: layerToRepair.id };
  layerToRepair.x = 0;
  layerToRepair.name = "EditorialSafeAreaLayerRequiringPlacementReviewInPortraitFrame";
  const opacityAt = { num: "4", den: "5" };
  layerToRepair.keyframes = layerToRepair.keyframes.filter(key => key.property !== "opacity");
  layerToRepair.keyframes.push({ at: opacityAt, property: "opacity", value: 0.22, interpolation: "linear" });
  profile.included_scene_ids = boot.project.scenes
    .filter(scene => scene.renderer === "motion-canvas")
    .map(scene => scene.id);
  let finishOpacityRejection: (() => void) | undefined;
  await page.exposeFunction("__FILM_OPACITY_REJECTION__", () => new Promise<void>(resolve => {
    finishOpacityRejection = resolve;
  }));
  await installRecipeAuthoringFixture(page, repair);
  await page.addInitScript(({ initial, sceneId, nodeId, expectedProfileId, opacityAt }) => {
    const runtime = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
      __FILM_OPACITY_REJECTION__: () => Promise<void>;
    };
    let opacityAttempts = 0;
    runtime.__TAURI_INTERNALS__ = {
      invoke: async (command, args) => {
        // Authoring is counted separately from the native-only operations below.
        const recipeRequest = args?.request as RecipeFixtureRequest | undefined;
        if (command === "issue_effect_grant" && recipeRequest?.effect === "project_edit"
            && recipeRequest.project_id === initial.project.id && recipeRequest.generation === initial.project.generation
            && recipeRequest.revision === initial.project.revision) return { token: "synthetic-recipe-only" };
        if (command === "apply_change" && (recipeRequest?.change?.type === "set_delivery_recipe"
            || recipeRequest?.change?.type === "transform_canvas_node" || recipeRequest?.change?.type === "set_canvas_keyframe")) {
          if (recipeRequest.change.type === "set_canvas_keyframe") {
            const key = recipeRequest.change.keyframe;
            if (key.property !== "opacity" || key.at.num !== opacityAt.num || key.at.den !== opacityAt.den
              || key.value !== 1 || key.interpolation !== "linear") throw new Error("Film repair changed the wrong key.");
            if (++opacityAttempts === 1) {
              await runtime.__FILM_OPACITY_REJECTION__();
              throw new Error("Studio could not save the selected opacity key.");
            }
          }
          const apply = (window as unknown as { __MW_RECIPE_FIXTURE_APPLY__: (source: RecipeFixtureProject, request: RecipeFixtureRequest) => Promise<RecipeFixtureProject> }).__MW_RECIPE_FIXTURE_APPLY__;
          initial.project = await apply(initial.project, recipeRequest);
          return structuredClone(initial.project);
        }

        if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
          return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(initial));
        }
        if (command === "native_production_admission") return { ...args?.request, blocked: null };
        if (command === "motion_canvas_preflight") {
          const request = args?.request as {
            project_id: string; generation: string; revision: number; deliverable_id: string;
          };
          if (request.revision !== initial.project.revision || request.deliverable_id !== expectedProfileId) {
            throw new Error("Projection did not use the current saved revision and the original output profile.");
          }
          const source = { project_resource: "project:" + request.project_id,
            generation: request.generation, revision: request.revision, deliverable_id: request.deliverable_id };
          const layer = initial.project.scenes.find(scene => scene.id === sceneId)?.nodes.find(node => node.id === nodeId);
          const opacityRepair = layer?.x === 120;
          const key = layer?.keyframes.find(item => item.property === "opacity"
            && item.at.num === opacityAt.num && item.at.den === opacityAt.den);
          if (opacityRepair && key?.value === 1) return { ...source, verdict: "projection_ready", reason: null,
            segment_count: 1, total_frames: 384, segments: [{ segment_id: "synthetic-verified-cut", frame_count: 384, scene_ids: [sceneId] }] };
          return {
            ...source,
            verdict: "unsupported",
            reason: opacityRepair ? "The saved layer has a partial opacity key."
              : `Layer "${layer?.name ?? "Unknown"}" crosses the safe area. Move the layer or adjust the scene framing.`,
            repair_target: { scene_id: sceneId, node_id: nodeId,
              cause: opacityRepair ? { kind: "opacity_key", at: opacityAt } : { kind: "safe_area" } },
            segment_count: 0,
            total_frames: 0,
            segments: [],
          };
        }
        throw new Error("Native render must not be dispatched by preflight");
      },
    };
  }, { initial: boot, ...repair, expectedProfileId: profile.id, opacityAt });

  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await openDeliveryProfilePicker(page);
  await page.getByRole("list", { name: "Delivery profile index" }).getByRole("button", { name: new RegExp(profile.name) }).click();
  for (const [scene, role, archetype] of [
    [boot.project.scenes[0], "hook", "statement"],
    [boot.project.scenes[1], "problem", "diagram_build"],
  ] as const) {
    await page.getByLabel(scene.name + " narrative role").selectOption(role);
    await page.getByLabel(scene.name + " motion archetype").selectOption(archetype);
  }
  await saveFixtureRecipe(page);
  await page.getByRole("button", { name: "Check Film projection" }).click();
  const report = page.getByLabel("Native Film preflight result");
  const render = page.getByRole("button", { name: "Render native segments" });
  const target = report.locator("dl");
  await expect(target.locator("dt")).toHaveText(["Layer", "Scene"]);
  await expect(target.locator("dd")).toHaveText([layerToRepair.name, sceneToRepair.name]);
  const reason = `Layer "${layerToRepair.name}" crosses the safe area. Move the layer or adjust the scene framing.`;
  const safeAreaMessage = "This layer extends outside the output profile's safe area.";
  await expect(report.getByText(safeAreaMessage, { exact: true })).toBeVisible();
  await expect(report).not.toHaveAttribute("aria-describedby");
  await expect(render).toHaveAccessibleDescription(safeAreaMessage);
  const detailText = report.locator("details").getByText(reason, { exact: true });
  await expect(detailText).toBeHidden();
  const details = report.getByText("Projection details", { exact: true });
  const openLayer = page.getByRole("button", { name: "Open layer in Canvas" });
  await expect(openLayer).toBeVisible();
  await openLayer.press("Tab");
  await expect(details).toBeFocused();
  await details.press("Enter");
  await expect(detailText).toBeVisible();
  await expect(render).toBeDisabled();
  await expect(page.getByLabel("First native production readiness")).toHaveCount(0);

  await page.getByLabel(boot.project.scenes[0].name + " narrative role").selectOption("reveal");
  await expect(page.getByLabel("Native Film preflight result")).toHaveCount(0);
  await expect(openLayer).toHaveCount(0);
  // Changing an authored intent invalidates its preflight; never permit a
  // native effect request using evidence from an earlier composition.
  await expect(page.getByRole("button", { name: "Render native segments" })).toBeDisabled();
  await expect(page.getByLabel("First native production readiness")).toContainText("Run the read-only Film projection check");
  const savedRevision = await saveFixtureRecipe(page);
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("navigation", { name: "Delivery sections" }).getByRole("link", { name: "Render" }).press("Enter");
  await page.getByRole("button", { name: "Check Film projection" }).press("Enter");
  for (const width of [1440, 320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(() => target.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await expect.poll(() => target.locator("dd").first().evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  }
  await openLayer.scrollIntoViewIfNeeded();
  await expect(openLayer).toBeInViewport({ ratio: 1 });
  expect((await openLayer.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await expect(detailText).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath("film-repair-notice-390.png") });
  await page.setViewportSize(viewport);
  await openLayer.press("Enter");
  const objectTree = page.getByRole("complementary", { name: "Canvas object tree" });
  const layer = objectTree.getByRole("button", { name: layerToRepair.name, exact: true });
  await expect(layer).toHaveAttribute("aria-pressed", "true");
  await expect(layer).toBeFocused();
  await expect(page.getByRole("button", { name: sceneToRepair.name, exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Editor preview timebase")).toHaveValue(profile.id);
  const revision = page.locator(".command-bar .revision-chip");
  await expect(revision).toHaveText("r" + savedRevision);
  await page.getByLabel("Canvas X", { exact: true }).fill("120");
  await page.getByRole("button", { name: "Commit transform", exact: true }).click();
  await expect(revision).toHaveText("r" + (savedRevision + 1));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Back to Render", exact: true }).press("Enter");
  await expect(page.locator(".delivery-profile-index button[aria-pressed=true]")).toHaveAttribute("data-profile-id", profile.id);
  const checkFilm = page.getByRole("button", { name: "Check Film projection" });
  await expect(checkFilm).toBeFocused();
  await expect(checkFilm).toBeInViewport({ ratio: 1 });
  await expect(report).toHaveCount(0);
  await expect(render).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath("film-repair-return-390.png") });
  await checkFilm.press("Enter");
  await expect(report).toContainText("Film requires 0% or 100% at opacity keyframes.");
  await expect(target.locator("dt")).toHaveText(["Layer", "Scene", "Key time"]);
  await expect(target.locator("dd").last()).toHaveText("4/5 s");
  await expect(render).toBeDisabled();
  await report.getByRole("button", { name: "Edit opacity key in Canvas" }).press("Enter");
  const value = page.getByRole("combobox", { name: "Opacity key value" });
  const saveKey = page.getByRole("button", { name: "Save opacity key" });
  const previewTime = page.getByRole("slider", { name: "Motion playhead" });
  await expect(value).toBeFocused();
  await expect(value).toBeInViewport({ ratio: 1 });
  await expect(value).toHaveValue("0.22");
  await expect(saveKey).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath("film-opacity-key-390.png") });
  await expect(revision).toHaveText("r" + (savedRevision + 1));
  await previewTime.press("Home");
  await expect(previewTime).toHaveValue("0");
  await expect(page.getByText("Keyframe time 4/5 s", { exact: true })).toBeVisible();
  await expect(value).toHaveValue("0.22");
  await value.selectOption("1");
  await saveKey.press("Enter");
  await expect.poll(() => typeof finishOpacityRejection).toBe("function");
  const savingKey = page.getByRole("button", { name: "Saving opacity key" });
  await expect(savingKey).toBeFocused();
  await expect(savingKey).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Enter");
  finishOpacityRejection!();
  await expect(page.getByRole("alert").filter({ hasText: "Studio could not save the selected opacity key." })).toBeVisible();
  await expect(saveKey).toBeFocused();
  await expect(value).toHaveValue("1");
  await expect(revision).toHaveText("r" + (savedRevision + 1));
  await saveKey.press("Enter");
  await expect(revision).toHaveText("r" + (savedRevision + 2));
  const acknowledgement = page.getByRole("status").filter({ hasText: "Opacity key saved" });
  const returnToRender = page.getByRole("button", { name: "Back to Render", exact: true });
  await expect(returnToRender).toHaveCount(1);
  await expect(returnToRender).toBeFocused();
  await expect(returnToRender).toBeInViewport({ ratio: 1 });
  await expect(acknowledgement).toContainText("Opacity key saved at r" + (savedRevision + 2));
  await expect(returnToRender).toHaveAccessibleDescription(/Check Film again/);
  await page.screenshot({ path: testInfo.outputPath("film-opacity-saved-390.png") });
  await returnToRender.press("Enter");
  await expect(checkFilm).toBeFocused();
  await expect(render).toBeDisabled();
  await checkFilm.press("Enter");
  await expect(report).toContainText("384 planned frames at r" + (savedRevision + 2));
  await expect(revision).toHaveText("r" + (savedRevision + 2));
  await page.getByRole("button", { name: "Canvas", exact: true }).click();
  await expect(page.getByRole("button", { name: "Back to Render", exact: true })).toHaveCount(0);
});

test("browser demo cannot invent native Film semantic projection readiness", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await page.getByRole("navigation", { name: "Delivery sections" }).getByRole("link", { name: "Render" }).press("Enter");
  await expect(page.getByRole("region", { name: "Native Motion Canvas production" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Deliver", exact: true })).toBeInViewport();
  await expect(page.getByRole("button", { name: "Check Film projection" })).toBeDisabled();
  await expect(page.getByLabel("Native Film preflight result")).toHaveCount(0);
});
