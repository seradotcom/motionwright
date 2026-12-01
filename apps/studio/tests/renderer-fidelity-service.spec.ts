import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import type { CanvasNode, Change, Project } from "../src/types";
import { ScopedChangeService } from "./support/scopedChangeService";

test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN, "A source-built StudioService and actual SQLite are required.");
test.setTimeout(90_000);

const sceneName = "Editable typography and camera";
const review = (page: Page) => page.getByRole("group", { name: "Renderer fidelity review", exact: true });
const renderer = (page: Page) => page.getByRole("combobox", { name: "Renderer", exact: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const revision = (page: Page, value: number) =>
  expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + value);

async function inspectScene(page: Page, atRevision: number) {
  await revision(page, atRevision);
  await button(page, "Canvas").click();
  await page.locator(".tree-row").filter({ has: page.getByText(sceneName, { exact: true }) }).click({ timeout: 10_000 });
  await expect(renderer(page)).toBeVisible();
}

test("renderer fidelity review refuses unapproved and stale writes and reopens the authored scene", async ({ page }, info) => {
  const service = await ScopedChangeService.create({
    databasePath: info.outputPath("source-store", "studio.sqlite3"),
    desktopInvokeFixture: true,
  });
  const evidence: Record<string, unknown> = {};
  const failures: unknown[] = [];
  let final: Project | undefined;
  let peer: ScopedChangeService | undefined;

  try {
    const initial = (await service.fixtureBootstrap()).project;
    final = initial;
    const added = await service.apply(initial, { type: "add_scene", name: sceneName,
      objective: "Keep this source editable when choosing a renderer", duration_seconds: 5 });
    final = added;
    const scene = added.scenes.find(item => item.name === sceneName)!;
    const text: CanvasNode = {
      id: randomUUID(), kind: "text", name: "Authored title", text: "Keep my editable title", parent_id: null,
      x: 60, y: 120, width: 580, height: 72, rotation_deg: 0, opacity: 1, z_index: 0, coordinate_space: "project_pixels",
      style: { fill: null, stroke: null, stroke_width: 0, font_family: null, font_size: null,
        font_weight: null, line_height: null, blend_mode: "normal" },
      keyframes: [], relations: [], property_locks: [],
    };
    const drawn = await service.apply(added, { type: "add_canvas_node", scene_id: scene.id, node: text });
    final = drawn;
    const authored = await service.apply(drawn, { type: "set_camera", scene_id: scene.id,
      camera: { ...scene.camera, center_x: 800 } });
    final = authored;
    const rejected = async (base: Project, change: Change, message: RegExp) => {
      const requestId = randomUUID();
      const grant = await service.grant("project_edit", base, requestId);
      const reply = await service.rawRequest({ command: "apply_change", args: { request: {
        project_id: base.id, generation: base.generation, revision: base.revision,
        request_id: requestId, effect_grant: grant.token, change,
      } } });
      expect(reply.ok).toBe(false);
      if (reply.ok) throw new Error("A renderer write crossed an unreviewed boundary.");
      const denial = JSON.stringify(reply.error);
      expect(denial).toMatch(message);
      expect(await service.project(base.id)).toEqual(base);
      return denial;
    };
    evidence.authored = authored;
    evidence.unreviewed = await rejected(authored, { type: "set_scene_renderer", scene_id: scene.id,
      renderer: "manim-community" }, /review the scene renderer fidelity/i);

    await service.attachFixturePage(page, authored.id);
    await page.goto("/");
    await inspectScene(page, authored.revision);
    await renderer(page).selectOption("manim-community", { timeout: 10_000 });
    await expect(renderer(page)).toHaveValue("motion-canvas");
    await expect(review(page)).toContainText("Frame sampling and motion can differ");
    await expect(review(page)).toContainText("Fonts, layout and glyph rendering can differ");
    await expect(review(page)).toContainText("Unsupported content still requires a compatible profile before rendering");
    evidence.lossDisclosure = await review(page).innerText();
    await button(page, "Cancel renderer change").click({ timeout: 10_000 });
    await expect(review(page)).toHaveCount(0);
    expect(await service.project(authored.id)).toEqual(authored);

    await renderer(page).selectOption("manim-community", { timeout: 10_000 });
    await expect(review(page)).toBeVisible();
    peer = await service.peer();
    const peerEdit = { type: "update_scene_objective", scene_id: scene.id,
      objective: "Continue with the original content in the new review" } as const;
    const advanced = await peer.apply(authored, peerEdit);
    final = advanced;
    await button(page, "Approve renderer change").click({ timeout: 10_000 });
    const stale = page.locator(".error-banner");
    await expect(stale).toContainText(/scope is stale/i);
    evidence.staleUi = await stale.innerText();
    expect(await service.project(advanced.id)).toEqual(advanced);
    evidence.stalePayload = await rejected(advanced, { type: "set_reviewed_scene_renderer", scene_id: scene.id,
      renderer: "manim-community", previous_renderer: "motion-canvas",
      expected: { resource: "project:" + authored.id, generation: authored.generation, revision: authored.revision },
    }, /renderer fidelity review is stale/i);

    await page.reload();
    await inspectScene(page, advanced.revision);
    await renderer(page).selectOption("manim-community", { timeout: 10_000 });
    await expect(review(page)).toBeVisible();
    await button(page, "Approve renderer change").click({ timeout: 10_000 });
    await revision(page, advanced.revision + 1);
    const saved = await service.project(advanced.id);
    final = saved;
    expect(saved.scenes).toEqual(advanced.scenes.map(item =>
      item.id === scene.id ? { ...item, renderer: "manim-community" } : item));
    expect(saved.assets).toEqual(advanced.assets);
    const tail = await service.history(saved.id, authored.revision);
    expect(tail.map(event => event.change)).toEqual([peerEdit, {
      type: "set_reviewed_scene_renderer", scene_id: scene.id, renderer: "manim-community",
      previous_renderer: "motion-canvas",
      expected: { resource: "project:" + advanced.id, generation: advanced.generation, revision: advanced.revision },
    }]);

    await peer.close();
    await service.close();
    await service.start();
    await page.reload();
    await inspectScene(page, saved.revision);
    await expect(renderer(page)).toHaveValue("manim-community");
    expect(await service.project(saved.id)).toEqual(saved);
    evidence.reopened = saved;
    evidence.events = tail;
  } catch (error) {
    failures.push(error);
  } finally {
    try {
      if (final) final = await service.project(final.id);
      const closed = await service.finalizeClosedStore(info.outputPath("closed-store"), final,
        peer ? [peer] : [], [() => page.close()]);
      evidence.oracle = closed.oracle;
    } catch (error) {
      failures.push(error);
    }
    const path = info.outputPath("renderer-fidelity-evidence.json");
    await writeFile(path, JSON.stringify({
      scope: "Revision-bound renderer choice in StudioService and real SQLite",
      observations: evidence, failures: failures.map(error => String(error)),
      native: "NOT_RUN", product_acceptance: "NOT_RUN",
    }, null, 2), { flag: "wx" });
    await info.attach("renderer-fidelity-evidence", { path, contentType: "application/json" });
    await info.attach("closed-store-outcomes", { path: info.outputPath("closed-store-outcomes.json"), contentType: "application/json" });
  }
  if (failures.length) throw new AggregateError(failures, "Renderer fidelity or closed-store verification failed");
});
