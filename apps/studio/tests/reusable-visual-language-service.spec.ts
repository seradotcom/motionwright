import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import type { BrandProfile } from "../src/brandGovernance";
import type { CanvasNode, Project } from "../src/types";
import { ScopedChangeService } from "./support/scopedChangeService";

test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN, "A source-built StudioService and actual SQLite are required.");
test.setTimeout(120_000);

const projects = [
  { domain: "academic", title: "Inference from a controlled trial", objective: "Compare estimates with the confidence interval",
    heading: "Confidence interval", note: "Sampling variation", language: "Geometric lecture", ink: "#1B3459", width: 296 },
  { domain: "product", title: "Accessory fit guide", objective: "Show the measured clearance between connector versions",
    heading: "Connector fit", note: "Minimum clearance", language: "Product editorial", ink: "#4A2742", width: 340 },
  { domain: "spatial", title: "Workshop assembly guide", objective: "Orient the bracket relative to its mounting plate",
    heading: "Mounting axis", note: "Anchor spacing", language: "Spatial workshop", ink: "#184942", width: 382 },
] as const;

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const revision = (page: Page, expected: number) =>
  expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + expected);
const visualPanel = (page: Page) => page.getByRole("region", { name: "Visual language", exact: true });
const brandPanel = (page: Page) => page.locator('[aria-label="Brand and taste governance"]');

async function openBrand(page: Page) {
  await button(page, "Production").click();
  await button(page, "Brand & taste").click();
  await expect(brandPanel(page).getByLabel("Brand identity", { exact: true })).toBeVisible();
}

for (const fixture of projects) {
  test("reusable visual language preserves " + fixture.domain + " content and scoped exceptions after reopen", async ({ page }, info) => {
    const service = await ScopedChangeService.create({
      databasePath: info.outputPath("source-store", "studio.sqlite3"),
      desktopInvokeFixture: true,
    });
    const observations: Record<string, unknown> = {};
    const failures: unknown[] = [];
    let current: Project | undefined;

    try {
      current = (await service.fixtureBootstrap()).project;
      const protectedScene = current.scenes.find(scene => scene.nodes.some(node => node.kind === "text" && !node.parent_id));
      if (!protectedScene) throw new Error("The service fixture has no visible text to preserve.");
      const template = protectedScene.nodes.find(node => node.kind === "text" && !node.parent_id)!;
      for (const lock of current.locks) {
        current = await service.apply(current, { type: "remove_lock", lock_id: lock.id });
      }
      current = await service.apply(current, { type: "rename_project", title: fixture.title });
      current = await service.apply(current, { type: "set_brief", objective: fixture.objective,
        audience: fixture.domain + " viewers", constraints: [], exclusions: [] });
      current = await service.apply(current, { type: "add_scene", name: fixture.heading,
        objective: fixture.objective, duration_seconds: 5 });
      const sceneId = current.scenes.find(scene => scene.name === fixture.heading)!.id;
      const label = (text: string, y: number): CanvasNode => ({
        ...structuredClone(template), id: randomUUID(), kind: "text", name: text, text,
        parent_id: null, y, width: fixture.width, style: { ...template.style, fill: null },
        keyframes: [], relations: [], property_locks: [],
      });
      const heading = label(fixture.heading, 100);
      const note = { ...label(fixture.note, 190),
        relations: [{ id: randomUUID(), kind: "align_left" as const, target_id: heading.id }] };
      for (const node of [heading, note]) {
        current = await service.apply(current, { type: "add_canvas_node", scene_id: sceneId, node });
      }

      const stored = current.production_design?.brand_profile;
      const ruleId = randomUUID();
      const brand: BrandProfile = {
        id: stored?.id ?? randomUUID(), label: fixture.language, version: (stored?.version ?? 0) + 1,
        rules: [{ id: ruleId, kind: "forbidden_phrase", phrase: "unused phrase " + randomUUID() }],
      };
      current = await service.apply(current, { type: "set_brand_governance", profile: brand, exceptions: [] });
      current = await service.apply(current, { type: "set_lock", resource: "scene:" + protectedScene.id,
        kind: "style", note: "Preserve the reviewed local appearance" });
      const baseline = current;
      observations.baseline = baseline;
      await service.attachFixturePage(page, baseline.id);
      await page.goto("/");
      await revision(page, baseline.revision);
      await button(page, "Canvas").click();
      const panel = visualPanel(page);
      await expect(panel).toBeVisible();
      await panel.getByLabel("Visual system name", { exact: true }).fill(fixture.language);
      await panel.getByLabel("Palette tokens value 1", { exact: true }).fill(fixture.ink);
      await panel.getByRole("button", { name: "Commit visual system", exact: true }).click();
      await revision(page, baseline.revision + 1);
      current = await service.project(baseline.id);
      expect(current.visual_language.version).toBe(baseline.visual_language.version + 1);
      expect(current.visual_language.name).toBe(fixture.language);
      expect(current.visual_language.palette[0]).toMatchObject({ name: "ink", value: fixture.ink });
      const afterStyle = current;
      observations.afterStyle = afterStyle;
      const readAppliedStyle = async () => {
        await button(page, "Production").click();
        await page.getByLabel("Production working scene", { exact: true }).selectOption(sceneId);
        await button(page, "Scoped changes").click();
        const before = page.getByRole("img", { name: "Before scoped changes", exact: true });
        const glyph = before.locator('[data-canvas-node-id="' + heading.id + '"] text');
        await expect(glyph).toContainText(fixture.heading);
        await expect(glyph).toHaveAttribute("fill", fixture.ink);
        return glyph.getAttribute("fill");
      };
      observations.appliedInk = await readAppliedStyle();

      await openBrand(page);
      const governance = brandPanel(page);
      const record = async (base: Project, reason: string) => {
        const scene = governance.getByRole("combobox", { name: "Scene scope", exact: true });
        const rule = governance.getByRole("combobox", { name: "Brand rule", exact: true });
        await expect(scene).toHaveCount(1);
        await expect(rule).toHaveCount(1);
        await scene.selectOption(sceneId, { timeout: 10_000 });
        await rule.selectOption(ruleId, { timeout: 10_000 });
        await expect(scene).toHaveValue(sceneId);
        await expect(rule).toHaveValue(ruleId);
        await governance.getByRole("textbox", { name: "Campaign", exact: true }).fill(fixture.language, { timeout: 10_000 });
        await governance.getByRole("textbox", { name: "Recorded author", exact: true }).fill("Synthetic style author", { timeout: 10_000 });
        await governance.getByRole("textbox", { name: "Reason for exception", exact: true }).fill(reason, { timeout: 10_000 });
        const submit = governance.getByRole("button", { name: "Record scene-scoped exception", exact: true });
        await expect(submit).toBeEnabled();
        await submit.click({ timeout: 10_000 });
        await revision(page, base.revision + 1);
        return service.project(base.id);
      };
      current = await record(afterStyle, "Keep the initial scoped comparison");
      const original = current.production_design!.brand_exceptions;
      expect(original).toHaveLength(1);
      expect(original[0]).toMatchObject({ scene_id: sceneId, rule_id: ruleId, rationale: "Keep the initial scoped comparison" });
      const firstExceptionRevision = current.revision;
      await governance.getByRole("button", { name: "Revoke", exact: true }).click();
      await revision(page, firstExceptionRevision + 1);
      current = await service.project(baseline.id);
      expect(current.production_design!.brand_exceptions).toEqual([]);
      current = await record(current, "Keep the comparison with the revised caption");
      const replacement = current.production_design!.brand_exceptions;
      expect(replacement).toHaveLength(1);
      expect(replacement[0]).toMatchObject({
        scene_id: sceneId, rule_id: ruleId, brand_sha256: original[0].brand_sha256,
        rationale: "Keep the comparison with the revised caption",
      });
      expect(replacement[0].id).not.toBe(original[0].id);
      const saved = current;
      expect(saved.scenes).toEqual(baseline.scenes);
      expect(saved.brief).toEqual(baseline.brief);
      expect(saved.narrative).toEqual(baseline.narrative);
      expect(saved.locks).toEqual(baseline.locks);
      expect(saved.production_design!.brand_profile).toEqual(brand);
      observations.exceptions = { original, replacement };

      const refusal = await service.apply(saved, {
        type: "update_canvas_style", scene_id: protectedScene.id, node_id: template.id,
        style: { ...template.style, fill: "#123456" },
      }).then(() => { throw new Error("The style lock allowed a local override."); },
        reason => reason instanceof Error ? reason.message : JSON.stringify(reason));
      expect(refusal).toMatch(/locked/i);
      expect(await service.project(baseline.id)).toEqual(saved);
      const events = await service.history(baseline.id, baseline.revision);
      expect(events.map(item => item.change.type)).toEqual([
        "set_visual_language", "set_brand_governance", "set_brand_governance", "set_brand_governance",
      ]);
      observations.events = events;
      await service.close();
      await service.start();
      await page.reload();
      await revision(page, saved.revision);
      expect(await service.project(baseline.id)).toEqual(saved);
      await openBrand(page);
      await expect(governance.getByRole("button", { name: "Revoke", exact: true })).toHaveCount(1);
      observations.reopenedInk = await readAppliedStyle();
      observations.reopened = saved;
    } catch (error) {
      failures.push(error);
    } finally {
      try {
        if (current) current = await service.project(current.id);
        const closed = await service.finalizeClosedStore(info.outputPath("closed-store"), current, [], [() => page.close()]);
        observations.oracle = closed.oracle;
      } catch (error) {
        failures.push(error);
      }
      const path = info.outputPath("reusable-visual-language-evidence.json");
      await writeFile(path, JSON.stringify({
        scope: "Studio and SQLite style authoring with synthetic domain-specific content",
        domain: fixture.domain, observations, failures: failures.map(error => String(error)),
        native: "NOT_RUN", product_acceptance: "NOT_RUN",
      }, null, 2), { flag: "wx" });
      await info.attach("reusable-visual-language-evidence", { path, contentType: "application/json" });
      await info.attach("closed-store-outcomes", { path: info.outputPath("closed-store-outcomes.json"), contentType: "application/json" });
    }
    if (failures.length) throw new AggregateError(failures, "Visual language or closed-store evidence failed");
  });
}
