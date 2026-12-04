import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Project } from "../src/types";
import { ScopedChangeService } from "./support/scopedChangeService";

test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN, "Requires the source-built StudioService.");
test.setTimeout(120_000);

test("saves distinct visual alternatives and reopens the chosen editable layout branch", async ({ page }, info) => {
  const service = await ScopedChangeService.create({
    databasePath: info.outputPath("visual-round", "studio.sqlite3"), desktopInvokeFixture: true,
  });
  let saved: Project | undefined;
  try {
    saved = (await service.fixtureBootstrap()).project;
    for (const lock of saved.locks) saved = await service.apply(saved, { type: "remove_lock", lock_id: lock.id });
    saved = await service.apply(saved, {
      type: "add_scene", name: "Authored finding", objective: "Explain how the signals differ", duration_seconds: 4,
    });
    const scene = saved.scenes.at(-1)!;
    const beat = { id: randomUUID(), label: "Decisive comparison", objective: "Explain the authored evidence",
      start: { num: "1", den: "1" }, duration: { num: "2", den: "1" } };
    saved = await service.apply(saved, { type: "upsert_scene_beat", scene_id: scene.id, beat });
    const template = saved.scenes.flatMap(item => item.nodes).find(node => ["shape", "rectangle"].includes(node.kind))!;
    const objects = ["Primary signal", "Contrast signal", "Supporting signal"].map((name, index) => ({
      ...template, id: randomUUID(), name, kind: "rectangle", parent_id: null, coordinate_space: "project_pixels" as const,
      x: 80 + index * 80, y: 120, width: 120, height: 100, rotation_deg: 0, opacity: 1,
      text: null, keyframes: [], relations: [], property_locks: [],
    }));
    for (const node of objects) saved = await service.apply(saved, { type: "add_canvas_node", scene_id: scene.id, node });
    const before = saved;
    await service.attachFixturePage(page, before.id);
    await page.goto("/");
    async function alternatives() {
      await page.locator(".tree-row").filter({ has: page.getByText(scene.name, { exact: true }) }).click();
      await page.getByRole("button", { name: "Alternatives", exact: true }).click();
    }
    await alternatives();
    const round = page.getByRole("region", { name: "Local visual exploration" });
    const generate = round.getByRole("button", { name: "Generate and save visual alternatives", exact: true });
    const prepareButton = round.getByRole("button", { name: "Prepare a visual round", exact: true });
    async function prepare() {
      await expect(generate).toHaveCount(0);
      await prepareButton.click();
      await round.getByLabel("Visual beat", { exact: true }).selectOption(beat.id);
      await round.getByLabel("Featured object", { exact: true }).selectOption(objects[0].id);
      await round.getByLabel("Second object", { exact: true }).selectOption(objects[1].id);
      await expect(generate).toBeDisabled();
      await round.getByLabel("Supporting object", { exact: true }).selectOption(objects[2].id);
    }
    await prepare();
    const invoke = service.invoke.bind(service);
    service.invoke = async <T = unknown>(command: string, args: Record<string, unknown> = {}) => {
      if (command === "issue_effect_grant") throw new Error("Synthetic grant denial");
      return invoke<T>(command, args);
    };
    try {
      await generate.click();
      await expect(round.getByRole("alert")).toContainText("Synthetic grant denial");
      await expect(prepareButton).toBeVisible();
      await expect(round).not.toContainText("Original round outcome is unconfirmed");
    } finally {
      service.invoke = invoke;
    }
    expect(await service.project(before.id)).toEqual(before);
    await prepare();
    await generate.click();
    await expect(round).toContainText("3 of 3 visual candidate slots used");
    await expect(generate).toHaveCount(0);
    saved = await service.project(before.id);
    const offer = saved.proposal_sets.at(-1)!;
    expect(offer.search_budget).toEqual({ candidates: 3, model_calls: 0, max_tokens: 0 });
    expect(saved.scenes).toEqual(before.scenes);
    expect(saved.audio).toEqual(before.audio);
    const titles = ["Parallel comparison", "Three-part sequence", "Focal object with context"];
    const xValues: number[] = [];
    for (const title of titles) {
      const preview = page.getByRole("img", { name: title + " source composition", exact: true });
      await expect(preview).toBeVisible();
      const x = await preview.locator(`[data-canvas-node-id="${objects[0].id}"] rect`).getAttribute("x");
      xValues.push(Number(x));
    }
    expect(xValues).toEqual([106, 100, 146]);

    const privateChoice = page.getByRole("region", { name: "Private visual decision", exact: true });
    const reason = "The focal slot makes the source hierarchy visible.";
    const rejected = "The columns draw equal attention to both signals.";
    await privateChoice.getByText("Select with a private reason", { exact: true }).click();
    await privateChoice.getByLabel("Visual strategy", { exact: true }).selectOption(offer.proposals[2].id);
    await privateChoice.getByLabel("Decision author", { exact: true }).fill("Owner");
    await privateChoice.getByLabel("Reason for the choice", { exact: true }).fill(reason);
    await privateChoice.getByLabel("Reason to reject Parallel comparison", { exact: false }).fill(rejected);
    await privateChoice.getByRole("button", { name: "Save reason and select", exact: true }).click();
    await expect(privateChoice).toContainText(reason);
    await expect(privateChoice).toContainText(rejected);
    const branchPanel = page.getByRole("region", { name: "Selected layout branch", exact: true });
    await branchPanel.getByLabel("Layout branch name", { exact: true }).fill("Focused comparison example");
    await branchPanel.getByRole("button", { name: "Create inactive layout branch", exact: true }).click();
    await expect(branchPanel).toContainText("Saved inactive branch Focused comparison example");
    saved = await service.project(before.id);
    const branch = saved.branches.find(item => item.name === "Focused comparison example")!;
    const variant = saved.branch_workspaces.find(item => item.branch_id === branch.id)!.current_state;
    expect(saved.active_branch).toBe(before.active_branch);
    expect(saved.scenes).toEqual(before.scenes);
    expect(variant.audio).toEqual(before.audio);
    expect(saved.production_design?.project_decisions?.at(-1)).toMatchObject({
      scene_id: scene.id, author: "Owner", rationale: reason,
      canvas_layout_choice: {
        proposal_set_id: offer.id, proposal_id: offer.proposals[2].id, source_revision: before.revision + 1,
        rejected: [{ proposal_id: offer.proposals[0].id, rationale: rejected }],
      },
    });
    const candidate = variant.scenes.find(item => item.id === scene.id)!;
    expect(candidate.beats).toEqual([beat]);
    expect(candidate.start).toEqual(scene.start);
    expect(candidate.nodes.map(node => node.id)).toEqual(objects.map(node => node.id));
    expect(candidate.nodes[0].x).toBe(146);
    expect(candidate.nodes[0].width).toBe(1008);
    expect((await service.history(before.id, before.revision)).map(event => event.change.type))
      .toEqual(["add_proposal_set", "select_canvas_layout_with_reason", "materialize_canvas_layout"]);

    await service.close();
    await service.start();
    await page.reload();
    await alternatives();
    await expect(branchPanel).toContainText("Saved inactive branch Focused comparison example");
    await expect(privateChoice).toContainText(reason);
    await expect(privateChoice).toContainText(rejected);
    expect(await service.project(before.id)).toEqual(saved);
  } finally {
    await service.finalizeClosedStore(info.outputPath("closed-store"), saved, [], [() => page.close()]);
  }
});
