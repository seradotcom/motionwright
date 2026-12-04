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

    await editor.getByText("Saved concept appearances", { exact: true }).press("Enter");
    const editOpening = editor.getByRole("button", { name: "Edit link in Evidence scene for Evidence diagram object", exact: true });
    await expect(editOpening).toBeVisible();
    await editOpening.press("Enter");
    const representation = control("Appearance representation");
    await expect(representation).toBeFocused();
    await expect(control("Appearance scene")).toHaveValue(evidence.id);
    await expect(control("Saved appearance")).toHaveValue(opening.id);
    await representation.selectOption(quoteRep.id);
    await control("Appearance Canvas object").selectOption(quotation.id);
    await editor.getByRole("button", { name: "Back to saved links", exact: true }).press("Enter");
    await expect(editOpening).toBeFocused();
    await editOpening.press("Enter");
    await expect(representation).toBeFocused();
    await expect(representation).toHaveValue(quoteRep.id);
    await expect(control("Appearance Canvas object")).toHaveValue(quotation.id);
    expect(await service.project(saved.id)).toEqual(saved);
    await commit("Save appearance representation");
    await editor.getByRole("button", { name: "Back to saved links", exact: true }).press("Enter");
    await expect(editor.getByRole("button", { name: "Edit link in Evidence scene for Quotation object", exact: true })).toBeFocused();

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
    const clock = page.getByRole("button", { name: "Go to timecode", exact: true });
    await page.getByLabel("Motion playhead", { exact: true }).fill("1.5");
    const sourceClock = await clock.innerText();
    const linkedConcept = page.getByRole("button", { name: "Review linked concept", exact: true });
    await expect(linkedConcept).toBeVisible();
    await linkedConcept.press("Enter");
    await expect(representation).toBeFocused();
    await expect(control("Saved appearance")).toHaveValue(opening.id);
    await expect(control("Appearance Canvas object")).toHaveValue(quotation.id);
    await clock.press("Enter");
    const timecode = page.getByRole("textbox", { name: "Go to timecode", exact: true });
    await timecode.fill("0s");
    await timecode.press("Enter");
    await expect(clock).not.toHaveText(sourceClock);
    await editor.getByRole("button", { name: "Back to Canvas", exact: true }).press("Enter");
    await expect(page.locator('.canvas-object-tree button[data-node-id="' + quotation.id + '"]')).toBeFocused();
    await expect(clock).toHaveText(sourceClock);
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
    await editor.getByText("Saved concept appearances", { exact: true }).press("Enter");
    const appearances = editor.getByRole("list", { name: "Saved concept appearances", exact: true }).getByRole("listitem");
    for (const [scene, representation, node] of [
      ["Evidence scene", "Source quotation", "Quotation object"],
      ["Conclusion scene", "Provenance diagram", "Conclusion diagram object"],
    ]) {
      const appearance = appearances.filter({ has: page.getByText(scene, { exact: true }) });
      await expect(appearance.getByText(representation, { exact: true })).toBeVisible();
      await expect(appearance.getByText(node, { exact: true })).toBeVisible();
    }

    saved = await service.apply(saved, {
      type: "set_lock", resource: "scene:" + evidence.id, kind: "content", note: "Preserve the reviewed quotation",
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.getByRole("button", { name: "Narrative", exact: true }).press("Enter");
    await editor.getByText("Saved concept appearances", { exact: true }).press("Enter");
    const inspect = editor.getByRole("button", { name: "Inspect link in Evidence scene for Quotation object", exact: true });
    await inspect.press("Enter");
    await expect(editor.getByText("Scene appearance", { exact: true })).toBeFocused();
    await expect(control("Appearance representation")).toBeDisabled();
    await expect(control("Appearance Canvas object")).toBeDisabled();
    await expect(editor.getByRole("button", { name: "Save appearance representation", exact: true })).toBeDisabled();
    await editor.getByRole("button", { name: "Back to saved links", exact: true }).press("Enter");
    await expect(inspect).toBeFocused();
    await expect(inspect.locator("xpath=ancestor::li")).toBeInViewport({ ratio: 1 });
    await expect.poll(() => editor.evaluate(panel => panel.scrollWidth - panel.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath("saved-concept-links-390.png") });

    const editClosing = editor.getByRole("button", { name: "Edit link in Conclusion scene for Conclusion diagram object", exact: true });
    await editClosing.press("Enter");
    await commit("Remove scene appearance");
    await editor.getByRole("button", { name: "Back to saved links", exact: true }).press("Enter");
    await expect(editor.getByText("Saved concept appearances", { exact: true })).toBeFocused();
    await expect(editClosing).toHaveCount(0);
    expect(conceptContinuity(saved).appearances.map(appearance => appearance.id)).toEqual([opening.id]);
    expect(await service.project(saved.id)).toEqual(saved);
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
