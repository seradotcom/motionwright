import { expect, test } from "./support/selectedSyntheticProject";
import { fixtureBootstrap } from "../src/fixture";
import { openDeliveryProfilePicker } from "./support/deliveryProfileActions";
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


test("v0.1 first owner render requires exact Film and rechecked CLI without faking a provider", async ({ page }) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  boot.project.deliverables[1].included_scene_ids = boot.project.scenes
    .filter(scene => scene.renderer === "motion-canvas").map(scene => scene.id);
  await installRecipeAuthoringFixture(page);
  await page.addInitScript(({ initial }) => {
    const simulated = window as unknown as {
      __OWNER_FIRST_RENDER__: { compatible: boolean; attempts: number; effects: number };
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
    };
    simulated.__OWNER_FIRST_RENDER__ = { compatible: true, attempts: 0, effects: 0 };
    simulated.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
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
      if (command === "production_runtime_status") {
        const request = args?.request as {
          project_id: string; expected_generation: string; expected_revision: number;
        };
        if (request.project_id !== initial.project.id
            || request.expected_generation !== initial.project.generation
            || request.expected_revision !== initial.project.revision) {
          throw new Error("Unscoped CLI compatibility probe denied");
        }
        simulated.__OWNER_FIRST_RENDER__.attempts++;
        return {
          status: simulated.__OWNER_FIRST_RENDER__.compatible ? "ready" : "unavailable",
          reason: simulated.__OWNER_FIRST_RENDER__.compatible ? null : "No compatible CLI",
          expected_version: "1.0.0", observed_version: simulated.__OWNER_FIRST_RENDER__.compatible ? "1.0.0" : null,
          version_compatible: simulated.__OWNER_FIRST_RENDER__.compatible,
          executable_sha256: "a".repeat(64),
          connection_identity: simulated.__OWNER_FIRST_RENDER__.compatible ? "b".repeat(64) : null,
          pinned_revision: "c".repeat(40),
        };
      }
      if (command === "choose_semwright_connection") {
        const request = args?.request as { project_id: string; generation: string; revision: number };
        if (request.project_id !== initial.project.id || request.generation !== initial.project.generation
            || request.revision !== initial.project.revision) {
          throw new Error("Unscoped Semwright connection selection denied");
        }
        simulated.__OWNER_FIRST_RENDER__.compatible = true;
        return true;
      }
      if (command === "motion_canvas_preflight") {
        const request = args?.request as {project_id: string; generation: string; revision: number; deliverable_id: string};
        return {
          project_resource: "project:" + request.project_id,
          generation: request.generation, revision: request.revision, deliverable_id: request.deliverable_id,
          verdict: "projection_ready", reason: null,
          segment_count: 1, total_frames: 60,
          segments: [{segment_id: "mock-film-source",scene_ids: [],frame_count: 60}],
        };
      }
      if (command === "issue_effect_grant") {
        simulated.__OWNER_FIRST_RENDER__.effects++;
        throw new Error("No owner effects in this UI contract fixture");
      }
      if (command === "render_motion_canvas") throw new Error("No synthetic native rendering allowed");
      throw new Error("Unsupported synthetic command " + command);
    }};
  }, { initial: boot });
  await page.goto("/");
  const clock = page.locator(".timeline-seek-trigger");
  await clock.click();
  await page.getByRole("textbox", { name: "Go to timecode", exact: true }).fill("2.5s");
  await page.getByRole("textbox", { name: "Go to timecode", exact: true }).press("Enter");
  const savedClock = await clock.innerText();
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  const profile = page.getByRole("button", { name: /^Vertical 9:16/ });
  await openDeliveryProfilePicker(page);
  await profile.click();
  const render = page.getByRole("button", { name: "Render native segments" });
  await expect(render).toBeDisabled();
  for (const [scene, role, archetype] of [
    [boot.project.scenes[0], "hook", "statement"],
    [boot.project.scenes[1], "problem", "diagram_build"],
  ] as const) {
    await page.getByLabel(scene.name + " narrative role").selectOption(role);
    await page.getByLabel(scene.name + " motion archetype").selectOption(archetype);
  }
  await expect(render).toBeDisabled();
  const revision = await saveFixtureRecipe(page);
  const checkFilm = page.getByRole("button", { name: "Check Film projection" });
  await checkFilm.click();
  const gate = page.getByLabel("First native production readiness");
  await expect(gate).toContainText("Ready to request source rendering.");
  await expect(gate).toContainText("Studio will ask for permission.");
  await expect(render).toBeEnabled();
  // A connection may have been revoked between the UI observation and the
  // click. The handler must re-probe before requesting the native effect.
  await page.evaluate(() => {
    (window as unknown as { __OWNER_FIRST_RENDER__: { compatible: boolean } })
      .__OWNER_FIRST_RENDER__.compatible = false;
  });
  await render.click();
  await expect(gate).toContainText("Connect a compatible Semwright runtime to render.");
  const renderPanel = page.getByRole("region", { name: "Native Motion Canvas production" });
  await expect(renderPanel.getByRole("alert")).toContainText("Native runtime or Film preparation changed");
  await expect(render).toBeDisabled();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Configure Semwright runtime", exact: true }).press("Enter");
  const setup = page.getByLabel("Configure Semwright runtime", { exact: true });
  const setupHeading = setup.getByRole("heading", { name: "Connect a Semwright runtime" });
  await expect(setupHeading).toBeFocused();
  await expect(setupHeading).toBeInViewport();
  await page.keyboard.press("Tab");
  await expect(setup.getByText("Connection requirements", { exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(setup.getByRole("button", { name: "Choose Semwright connection" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(setup.getByRole("status")).toContainText("Owner-selected runtime saved for this project.");
  await setup.getByRole("button", { name: "Back to Render" }).press("Enter");
  await expect(renderPanel).toBeFocused();
  await expect(renderPanel.getByRole("heading", { name: "Render the cut" })).toBeInViewport();
  await openDeliveryProfilePicker(page);
  await expect(profile).toBeVisible();
  await expect(profile).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + revision);
  const showTimeline = page.getByRole("button", { name: "Show timeline", exact: true });
  if (await showTimeline.isVisible()) await showTimeline.press("Enter");
  await expect(clock).toHaveText(savedClock);
  await expect(render).toBeDisabled();
  await checkFilm.click();
  await expect(render).toBeEnabled();
  await expect(page.getByRole("button", { name: "Configure Semwright runtime", exact: true })).toHaveCount(0);

  const calls = await page.evaluate(() => (
    window as unknown as { __OWNER_FIRST_RENDER__: {attempts: number; effects: number} }
  ).__OWNER_FIRST_RENDER__);
  expect(calls.attempts).toBeGreaterThanOrEqual(2);
  expect(calls.effects).toBe(0);
});

test("browser demo explicitly rejects owner-native dispatch without any grants", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await expect(page.getByLabel("First native production readiness")).toContainText("Install Motionwright to use the trusted Semwright native runtime.");
  await expect(page.getByRole("button", { name: "Render native segments" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Check the render engine again" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Configure Semwright runtime", exact: true })).toHaveCount(0);
});
