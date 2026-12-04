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


test("Program shows no picture during a gap or the audio tail", async ({ page }, info) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const [first, , last] = boot.project.scenes;
  first.start = { num: "2", den: "5" };
  first.duration = { num: "36", den: "5" };
  boot.project.scenes = [first, last];
  boot.project.audio.voice_tracks.push({
    id: "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb",
    asset_id: boot.project.assets[0].id,
    label: "Voice tail",
    sample_rate_hz: 48000,
    channels: 2,
    measured_duration: { num: "32", den: "1" },
    source_sha256: boot.project.assets[0].content_sha256!,
    loudness_lufs: null,
    true_peak_dbfs: null,
  });
  boot.project.audio.active_voice_track_id = boot.project.audio.voice_tracks[0].id;
  await page.addInitScript(initial => {
    const desktop = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
    };
    desktop.__TAURI_INTERNALS__ = { invoke: async (command, args) =>
      window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(initial)) };
  }, boot);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/");
  const program = page.getByRole("region", { name: "Program preview", exact: true });
  const source = program.getByRole("status", { name: "Program source", exact: true });
  const timecode = program.locator(".timecode");
  const scope = page.getByRole("group", { name: "Timeline navigation surface" });
  const address = page.getByRole("textbox", { name: "Go to timecode", exact: true });
  async function seek(value: string) {
    await page.getByRole("button", { name: "Go to timecode", exact: true }).click();
    await address.fill(value);
    await address.press("Enter");
  }

  const gapCard = program.locator(".safe-frame");
  const nextPicture = gapCard.getByRole("button", { name: "Go to next scene", exact: true });
  const returnFromFrame = gapCard.getByRole("button", { name: "Go to selected scene", exact: true });
  const workingScene = page.locator(".timeline-selection-context strong");
  await seek("0s");
  await expect(source).toHaveText("No picture");
  await expect(program.getByText("Next scene at 00:00:12", { exact: true })).toBeVisible();
  await expect(nextPicture).toBeVisible();
  await expect(returnFromFrame).toHaveCount(0);
  await nextPicture.press("Enter");
  await expect(program).toBeFocused();
  await expect(timecode).toHaveText("00:00:12");

  await seek("00:07:17");
  await expect(timecode).toHaveText("00:07:17");
  await expect(source).toHaveText("Design representation");
  const frameMeta = program.getByRole("group", { name: "Displayed scene and renderer", exact: true });
  await expect(frameMeta).toContainText(first.name);
  await expect(frameMeta).toContainText("Motion Canvas");
  const picture = program.locator(".safe-frame");
  const contextBox = (await frameMeta.boundingBox())!;
  const pictureBox = (await picture.boundingBox())!;
  expect(contextBox.y + contextBox.height).toBeLessThanOrEqual(pictureBox.y);
  expect(Math.abs(pictureBox.width / pictureBox.height - 16 / 9)).toBeLessThan(0.02);

  await seek("7.6s");
  await expect(source).toHaveText("No picture");
  await expect(program.getByRole("heading", { name: "Program", level: 2, exact: true })).toBeVisible();
  await expect(program.getByRole("heading", { name: "No picture at this time", level: 3, exact: true })).toBeVisible();
  const nextScene = program.getByText("Next scene at 00:16:00", { exact: true });
  await expect(nextScene).toBeVisible();
  const afterLastScene = gapCard.getByText("The playhead is past the last scene.", { exact: true });
  await expect(afterLastScene).toHaveCount(0);
  await expect(program.locator(".frame-meta")).toHaveCount(0);
  await expect(scope.getByLabel("Measured voice track Voice tail", { exact: true })).toBeVisible();
  for (const [width, height] of [[320, 568], [390, 844], [768, 800], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await expect(nextPicture).toBeInViewport({ ratio: 1 });
    await expect(returnFromFrame).toBeInViewport({ ratio: 1 });
    await expect.poll(() => gapCard.evaluate(card => card.scrollWidth <= card.clientWidth + 1
      && card.scrollHeight <= card.clientHeight + 1)).toBe(true);
    if (width <= 390) {
      for (const action of [nextPicture, returnFromFrame]) {
        expect((await action.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      }
    }
  }
  await page.setViewportSize({ width: 390, height: 900 });
  await program.screenshot({ path: info.outputPath("program-picture-gap-390.png") });
  await program.getByRole("button", { name: "Go to selected scene", exact: true }).press("Enter");
  await expect(program).toBeFocused();
  await expect(timecode).toHaveText("00:00:12");
  await seek("7.6s");
  await nextPicture.press("Enter");
  await expect(program).toBeFocused();
  await expect(timecode).toHaveText("00:16:00");
  await expect(workingScene).toHaveText(last.name);

  await seek("00:27:29");
  await expect(timecode).toHaveText("00:27:29");
  await expect(source).toHaveText("Preview unavailable");
  await expect(program.getByRole("heading", { name: last.name, level: 3, exact: true })).toBeVisible();
  await expect(program.getByRole("button", { name: "Open Render", exact: true })).toBeInViewport({ ratio: 1 });

  await seek("29s");
  await expect(timecode).toHaveText("00:29:00");
  await expect(source).toHaveText("No picture");
  await expect(program.getByText(/^Next scene at /)).toHaveCount(0);
  await expect(nextPicture).toHaveCount(0);
  await expect(afterLastScene).toBeVisible();
  await expect(returnFromFrame).toHaveClass(/button-primary/);
  await returnFromFrame.press("Enter");
  await expect(program).toBeFocused();
  await expect(timecode).toHaveText("00:16:00");
  await seek("32s");
  await expect(timecode).toHaveText("00:32:00");
  await expect(source).toHaveText("No picture");
  await seek("7.6s");
  await expect(source).toHaveText("No picture");
  await expect(program.locator(".frame-meta")).toHaveCount(0);
  await expect(returnFromFrame).toHaveCount(0);
  await nextPicture.press("Enter");
  await expect(program).toBeFocused();
  await expect(timecode).toHaveText("00:16:00");


  await expect(workingScene).toHaveText(last.name);
  const ruler = await scope.locator(".ruler").boundingBox();
  if (!ruler) throw new Error("The Timeline ruler is unavailable.");
  const x = (time: number) => ruler.x + (time / 32) * ruler.width;
  const y = ruler.y + ruler.height / 2;
  await page.mouse.move(x(4), y);
  await page.mouse.down();
  await expect(program.locator(".frame-meta")).toContainText(first.name);
  await expect(workingScene).toHaveText(last.name);
  await page.mouse.move(x(10), y);
  await expect(source).toHaveText("No picture");
  await expect(workingScene).toHaveText(last.name);
  await page.mouse.move(x(5), y);
  await page.mouse.up();
  await expect(workingScene).toHaveText(first.name);
  await expect(program.locator(".frame-meta")).toContainText(first.name);
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r12");
});

test("Program AV monitor reads exact source token only for matching scene, profile and revision", async ({ page }) => {
  // Synthetic Tauri contract: actual H.264/AAC decode and WebView playback
  // remain independently validated; no synthetic master is called native PASS.
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const first = boot.project.scenes[0];
  const second = boot.project.scenes[1];
  const profile = boot.project.deliverables[0];
  // Synthetic Canvas source outside the two-scene native grant. The transition
  // exercises representation selection, not decoded media or render fidelity.
  const outsideCut = boot.project.scenes[2];
  outsideCut.name = "Canvas outside the rendered cut";
  outsideCut.renderer = "motion-canvas";
  outsideCut.nodes = [{
    ...structuredClone(first.nodes[0]),
    id: outsideCut.nodes[0].id,
    name: "Unrendered Canvas headline",
    text: "Design outside the rendered cut.",
  }];
  profile.included_scene_ids = [first.id, second.id];
  const voiceId = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
  const assetId = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
  const audioHash = "a".repeat(64);
  boot.project.assets.push({
    id: assetId, name: "source.wav", media_type: "audio/wav",
    content_sha256: audioHash, source_revision: "mock",
  });
  boot.project.audio.voice_tracks.push({
    id: voiceId, asset_id: assetId, label: "Synthetic source",
    sample_rate_hz: 48000, channels: 2,
    measured_duration: { num: "16", den: "1" },
    source_sha256: audioHash,
    loudness_lufs: null, true_peak_dbfs: null,
  });
  profile.voice_track_id = voiceId;
  const render = {
    project_resource: "project:" + boot.project.id,
    generation: boot.project.generation,
    revision: boot.project.revision + 1,
    deliverable_id: profile.id,
    frame_rate: { num: 30, den: 1 },
    segments: [{
      segment_id: "synthetic-segment", scene_ids: [first.id, second.id],
      frame_count: 480, plan_ref: "synthetic-plan", fingerprint: "synthetic-fingerprint",
      job_ref: "synthetic-job", artifact: {}, verification: {},
    }],
    preview: [{
      token: "synthetic-frame-token", segment_id: "synthetic-segment",
      scene_ids: [first.id, second.id], frame_count: 480,
    }],
  };
  const master = {
    export_token: "synthetic-master-token",
    project_resource: render.project_resource,
    generation: render.generation, revision: render.revision,
    deliverable_id: render.deliverable_id,
    motion_segment_id: "synthetic-segment",
    frame_rate: render.frame_rate, frame_count: 480,
    mezzanine: {},
    source_audio: { relative_path: "synthetic.wav", sha256: audioHash, sample_rate: 48000, channels: 2 },
    master: { profile: "h264-aac-mp4", artifact: { sha256: "b".repeat(64) } },
    decoded_audio: {}, sync: null,
  };

  await installRecipeAuthoringFixture(page);
  await page.addInitScript(({ initial, visual, av }) => {
    const mock = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
      __AV_MONITOR_READS__: Array<Record<string, unknown>>;
    };
    let project = structuredClone(initial.project);
    mock.__AV_MONITOR_READS__ = [];
    mock.__TAURI_INTERNALS__ = {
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
          visual.revision = project.revision; // Future synthetic native reply uses the saved source.
          av.revision = project.revision; // Future synthetic native reply uses the saved source.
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
        if (command === "issue_effect_grant") return { token: "synthetic-grant" };
        if (command === "render_motion_canvas") return structuredClone(visual);
        if (command === "assemble_av_master") return structuredClone(av);
        if (command === "review_native_av_master") {
          mock.__AV_MONITOR_READS__.push(args?.request as Record<string, unknown>);
          // MP4-shaped header only, intentionally not a fabricated valid clip.
          return Uint8Array.from([0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0]);
        }
        if (command === "apply_change") {
          const request = args?.request as { change: { type: string; title?: string } };
          if (request?.change.type !== "rename_project") throw Error("Unsupported synthetic creative edit");
          project = { ...project, title: request.change.title ?? "Edited", revision: project.revision + 1 };
          return structuredClone(project);
        }
        throw Error("Synthetic Tauri fixture does not support command " + command);
      },
    };
  }, { initial: boot, visual: render, av: master });

  await page.goto("/");
  const program = page.getByRole("region", { name: "Program preview" });
  await expect(program.getByRole("button", { name: "Review final AV" })).toHaveCount(0);
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  for (const [scene, role, archetype] of [
    [first, "hook", "statement"],
    [second, "problem", "diagram_build"],
  ] as const) {
    await page.getByLabel(scene.name + " narrative role").selectOption(role);
    await page.getByLabel(scene.name + " motion archetype").selectOption(archetype);
  }
  await saveFixtureRecipe(page);
  await page.getByRole("button", { name: "Check Film projection" }).click();
  await expect(page.getByLabel("First native production readiness")).toContainText("Ready to request source rendering.");
  await page.getByRole("button", { name: "Render native segments" }).click();
  await page.getByRole("button", { name: "Assemble native AV master" }).click();
  await expect(page.getByLabel("Native AV master evidence")).toContainText("Current revision");

  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  const originalRevision = await page.locator(".revision-chip").first().innerText();
  await expect(program.getByRole("button", { name: "Review final AV" })).toBeVisible();
  await program.getByRole("button", { name: "Review final AV" }).click();
  await expect(program.getByRole("region", { name: "Native master playback review" })).toBeVisible();
  await expect.poll(async () => page.evaluate(() => (
    window as unknown as { __AV_MONITOR_READS__: Array<unknown> }
  ).__AV_MONITOR_READS__.length)).toBeGreaterThanOrEqual(1);
  const readings = await page.evaluate(() => (
    window as unknown as { __AV_MONITOR_READS__: Array<Record<string, unknown>> }
  ).__AV_MONITOR_READS__);
  expect(readings.every((request) => request.project_id === boot.project.id
    && request.revision === boot.project.revision + 1
    && request.export_token === "synthetic-master-token"
    && !("path" in request)
    && !("sha256" in request)
    && !("effect_grant" in request))).toBe(true);
  await expect(page.locator(".revision-chip").first()).toHaveText(originalRevision);

  // A different profile invalidates the prior explicit opt-in. Returning
  // to the original profile must not automatically read the media again.
  await page.getByLabel("Editor preview timebase").selectOption(boot.project.deliverables[1].id);
  await expect(program.getByRole("region", { name: "Native master playback review" })).toHaveCount(0);
  await expect(program.getByRole("button", { name: "Review final AV" })).toHaveCount(0);
  await page.getByLabel("Editor preview timebase").selectOption(profile.id);
  await expect(program.getByRole("region", { name: "Native master playback review" })).toHaveCount(0);
  const readsBeforeResume = await page.evaluate(() => (
    window as unknown as { __AV_MONITOR_READS__: Array<unknown> }
  ).__AV_MONITOR_READS__.length);
  await program.getByRole("button", { name: "Review final AV" }).click();
  await expect(program.getByRole("region", { name: "Native master playback review" })).toBeVisible();
  await expect.poll(async () => page.evaluate(() => (
    window as unknown as { __AV_MONITOR_READS__: Array<unknown> }
  ).__AV_MONITOR_READS__.length)).toBeGreaterThan(readsBeforeResume);
  // Keep the native opt-in active while selecting a Canvas scene for which
  // no frame or AV grant exists. The source key and revision do not change.
  const readsBeforeOutsideCut = await page.evaluate(() => (
    window as unknown as { __AV_MONITOR_READS__: Array<unknown> }
  ).__AV_MONITOR_READS__.length);
  await page.locator(".tree-row").filter({ hasText: outsideCut.name }).click();
  await expect(program.getByRole("region", { name: "Native master playback review" })).toHaveCount(0);
  await expect(program.getByRole("button", { name: "Review final AV" })).toHaveCount(0);
  const editorial = program.getByRole("img", { name: "Program Canvas editorial study: not native output", exact: true });
  await expect(editorial).toBeVisible();
  await expect(editorial.locator('[data-canvas-node-id="' + outsideCut.nodes[0].id + '"] text'))
    .toHaveText("Design outside the rendered cut.");
  await expect(program).toContainText("Design representation");
  const monitor = program.getByLabel("Saved Canvas editorial design monitor", { exact: true });
  await expect(monitor).toHaveAttribute("data-output-cut-scope", "excluded");
  await expect(monitor.getByRole("status")).toContainText("Scene excluded from this output profile.");
  await expect(page.locator(".revision-chip").first()).toHaveText(originalRevision);
  expect(await page.evaluate(() => (
    window as unknown as { __AV_MONITOR_READS__: Array<unknown> }
  ).__AV_MONITOR_READS__.length)).toBe(readsBeforeOutsideCut);

  await page.locator(".tree-row").filter({ hasText: first.name }).click();
  await expect(program.getByRole("region", { name: "Native master playback review" })).toBeVisible();
  await program.getByRole("button", { name: "Show design" }).click();
  await expect(program.getByRole("region", { name: "Native master playback review" })).toHaveCount(0);

  await page.locator(".tree-row").filter({ hasText: outsideCut.name }).click();
  await expect(program.getByRole("button", { name: "Review final AV" })).toHaveCount(0);
  await page.locator(".tree-row").filter({ hasText: first.name }).click();
  await expect(program.getByRole("button", { name: "Review final AV" })).toBeVisible();

  await page.getByRole("button", { name: "Brief", exact: true }).click();
  await page.locator("#project-title-rich").fill("Changed after mastering");
  await page.getByRole("button", { name: "Save title" }).click();
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await expect(program).toContainText("Stale receipt");
  await expect(program.getByRole("button", { name: "Review final AV" })).toHaveCount(0);
});

test("browser demo cannot invent final AV monitoring from a semantic project", async ({ page }) => {
  await page.goto("/");
  const program = page.getByRole("region", { name: "Program preview" });
  await expect(program.getByRole("button", { name: "Review final AV" })).toHaveCount(0);
  const profile = fixtureBootstrap.project.deliverables[1];
  await page.getByLabel("Editor preview timebase", { exact: true }).selectOption(profile.id);
  await page.locator(".tree-row").filter({ hasText: "Semwright acts natively" }).click();
  const revision = await page.locator(".command-bar .revision-chip").innerText();
  await expect(program.getByRole("status", { name: "Program source" })).toHaveText("Preview unavailable");
  await program.getByRole("button", { name: "Open Render", exact: true }).press("Enter");
  await expect(page.locator("#delivery-render")).toBeFocused();
  await expect(page.locator(".tree-row.selected")).toContainText("Semwright acts natively");
  await expect(page.locator(".command-bar .revision-chip")).toHaveText(revision);
  await expect(page.locator('button[data-profile-id="' + profile.id + '"]')).toHaveAttribute("aria-pressed", "true");
});
