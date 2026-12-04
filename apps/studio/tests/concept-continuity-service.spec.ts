import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { conceptContinuity, narrativeEditChange } from "../src/narrativeEditing";
import type { CanvasNode, Project } from "../src/types";
import { ScopedChangeService } from "./support/scopedChangeService";

test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN, "Source-built StudioService is required.");
test.setTimeout(120_000);

function object(name: string, kind: "shape" | "text"): CanvasNode {
  return {
    id: randomUUID(), name, kind, parent_id: null, coordinate_space: "project_pixels", x: 24, y: 40,
    width: 340, height: 100, rotation_deg: 0, opacity: 1, z_index: 0, text: kind === "text" ? "The quoted source" : null,
    style: { fill: null, stroke: null, stroke_width: 0, font_family: null, font_size: null,
      font_weight: null, line_height: null, blend_mode: "normal" },
    relations: [], keyframes: [], property_locks: [],
  };
}

test("reuses a concept across two scenes and reopens its replaced representation from SQLite", async ({ page }, info) => {
  const service = await ScopedChangeService.create({ databasePath: info.outputPath("service", "studio.sqlite3"), desktopInvokeFixture: true });
  let saved: Project | undefined;
  let failure: unknown;
  try {
    saved = (await service.fixtureBootstrap()).project;
    for (const lock of saved.locks) saved = await service.apply(saved, { type: "remove_lock", lock_id: lock.id });
    for (const name of ["Evidence scene", "Conclusion scene"]) {
      saved = await service.apply(saved, { type: "add_scene", name, objective: name, duration_seconds: 4 });
    }
    const [evidence, conclusion] = saved.scenes.slice(-2);
    const diagram = object("Evidence diagram object", "shape");
    const quotation = object("Quotation object", "text");
    const conclusionObject = object("Conclusion diagram object", "shape");
    for (const [scene, node] of [[evidence, diagram], [evidence, quotation], [conclusion, conclusionObject]] as const) {
      saved = await service.apply(saved, { type: "add_canvas_node", scene_id: scene.id, node });
    }
    const unchangedScenes = structuredClone(saved.scenes);
    await service.attachFixturePage(page, saved.id);
    await page.goto("/");
    await page.getByRole("button", { name: "Narrative", exact: true }).click();
    const editor = page.getByRole("group", { name: "Concepts and representations", exact: true });
    const control = (name: string) => editor.getByLabel(name, { exact: true });
    async function commit(name: string) {
      const before = saved!;
      await editor.getByRole("button", { name, exact: true }).click();
      await expect(page.getByRole("region", { name: "Unconfirmed editorial operation", exact: true })).toHaveCount(0);
      await expect(page.locator(".revision-chip").first()).toHaveText("r" + (before.revision + 1));
      saved = await service.project(before.id);
      expect(saved.revision).toBe(before.revision + 1);
    }

    await control("New concept meaning").fill("A conclusion stays attached to its evidence");
    await commit("Add concept");
    const concept = conceptContinuity(saved).concepts[0];
    for (const label of ["Provenance diagram", "Source quotation"]) {
      await control("New representation label").fill(label);
      await commit("Add representation");
    }
    const representations = conceptContinuity(saved).representations;
    const [diagramRep, quoteRep] = representations;
    expect(new Set([concept.id, diagramRep.id, quoteRep.id]).size).toBe(3);
    for (const [scene, node] of [[evidence, diagram], [conclusion, conclusionObject]] as const) {
      await control("Appearance scene").selectOption(scene.id);
      await control("Saved appearance").selectOption("");
      await control("Appearance representation").selectOption(diagramRep.id);
      await control("Appearance Canvas object").selectOption(node.id);
      await commit("Add scene appearance");
    }
    const beforeSwitch = conceptContinuity(saved);
    const opening = beforeSwitch.appearances.find(entry => entry.scene_id === evidence.id)!;
    const closing = beforeSwitch.appearances.find(entry => entry.scene_id === conclusion.id)!;
    expect(opening.concept_id).toBe(concept.id);
    expect(closing.concept_id).toBe(concept.id);
    expect(opening.id).not.toBe(closing.id);

    const revisedMeaning = "The original evidence supports a conclusion.";
    await control("Concept meaning").fill(revisedMeaning);
    const meaningDiff = editor.getByRole("region", { name: "Concept meaning change review", exact: true });
    await expect(meaningDiff.getByTestId("concept-edit-proposed")).toHaveText(revisedMeaning);
    const meaningRefs = meaningDiff.getByRole("list", { name: "Saved references", exact: true });
    await expect(meaningRefs.getByRole("listitem")).toHaveText([
      "Appearance · Evidence scene · Evidence diagram object",
      "Appearance · Conclusion scene · Conclusion diagram object",
    ]);
    await control("Concept meaning").fill(concept.meaning);
    await expect(meaningDiff).toHaveCount(0);

    await control("Appearance scene").selectOption(evidence.id);
    await control("Saved appearance").selectOption(opening.id);
    await control("Appearance representation").selectOption(quoteRep.id);
    await control("Appearance Canvas object").selectOption(quotation.id);
    const diff = editor.getByRole("region", { name: "Scene appearance change review", exact: true });
    await expect(diff).toContainText("r" + saved.revision);
    await expect(diff.getByTestId("concept-edit-saved")).toHaveText([diagramRep.label, diagram.name]);
    await expect(diff.getByTestId("concept-edit-proposed")).toHaveText([quoteRep.label, quotation.name]);
    await expect(diff).toContainText(evidence.name);
    await expect(diff).not.toContainText(conclusion.name);
    expect(await service.project(saved.id)).toEqual(saved);
    await commit("Save appearance representation");
    await expect(diff).toHaveCount(0);

    const current = conceptContinuity(saved);
    expect(current.concepts).toEqual(beforeSwitch.concepts);
    expect(current.representations).toEqual(representations);
    expect(current.appearances).toEqual([
      { ...opening, representation_id: quoteRep.id, node_id: quotation.id }, closing,
    ]);
    expect(saved.scenes).toEqual(unchangedScenes);

    const invalid = structuredClone(current);
    invalid.appearances[0].node_id = conclusionObject.id;
    await expect(service.apply(saved, narrativeEditChange(saved, { kind: "set_concept_continuity", continuity: invalid })))
      .rejects.toThrow();
    expect(await service.project(saved.id)).toEqual(saved);

    const mutations = () => service.transcript.filter(entry => entry.direction === "request" && "command" in entry.payload
      && ["issue_effect_grant", "apply_change"].includes(entry.payload.command)).length;
    const beforeRemoval = mutations();
    async function openQuotedObject() {
      await page.getByRole("button", { name: "Canvas", exact: true }).click();
      const sceneRow = page.locator(".tree-row").filter({ has: page.getByText(evidence.name, { exact: true }) });
      await sceneRow.click();
      await expect(sceneRow).toHaveClass(/selected/);
      await page.locator(".canvas-tree-row").filter({ has: page.getByText(quotation.name, { exact: true }) }).click();
      await expect(page.locator(".canvas-selection-title strong")).toHaveText(quotation.name);
    }
    await openQuotedObject();
    const remove = page.getByRole("button", { name: "Remove object", exact: true });
    await expect(remove).toBeDisabled();
    await expect(page.getByText("Unlink this object's concept appearance in Narrative before removing it.", { exact: true })).toBeVisible();
    await remove.focus();
    await page.keyboard.press("Enter");
    const objectText = page.getByLabel("Canvas text", { exact: true });
    const localDraft = "An independent draft of the quotation.";
    await objectText.fill(localDraft);
    await remove.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Narrative", exact: true }).click();
    await openQuotedObject();
    await expect(objectText).toHaveValue(localDraft);
    await expect(remove).toBeDisabled();
    expect(mutations()).toBe(beforeRemoval);
    expect(await service.project(saved.id)).toEqual(saved);

    const journal = await service.history(saved.id, 0);
    await service.close();
    await service.start();
    expect(await service.project(saved.id)).toEqual(saved);
    expect(await service.history(saved.id, 0)).toEqual(journal);
    await page.reload();
    await page.getByRole("button", { name: "Narrative", exact: true }).click();
    const appearances = editor.getByRole("list", { name: "Saved concept appearances", exact: true });
    await expect(appearances).toContainText("Evidence scene · Source quotation · Quotation object");
    await expect(appearances).toContainText("Conclusion scene · Provenance diagram · Conclusion diagram object");
  } catch (error) {
    failure = error;
  }
  try {
    await service.finalizeClosedStore(info.outputPath("closed-store"), saved, [], [() => page.close()]);
  } catch (error) {
    if (failure) throw new AggregateError([failure, error], "Concept continuity and SQLite custody checks failed");
    throw error;
  }
  if (failure) throw failure;
});
