import { expect, test } from "@playwright/test";
import { ScopedChangeService } from "./support/scopedChangeService";
import type { Project } from "../src/types";

test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN || process.env.MOTIONWRIGHT_BRANCH_COMBINATION_ADMITTED !== "1",
  "Requires a source-built StudioService with the canonical branch combination route.");
test.setTimeout(120_000);

test("Review compares audio saved in two SQLite branches without writing a review", async ({ page }, info) => {
  const service = await ScopedChangeService.create({
    databasePath: info.outputPath("service", "studio.sqlite3"), desktopInvokeFixture: true,
  });
  let expected: Project | undefined;
  try {
    const initial = (await service.fixtureBootstrap()).project;
    const fork = await service.apply(initial, { type: "create_branch", name: "Alternate voice mix" });
    const donor = fork.branches.find(branch => !initial.branches.some(prior => prior.id === branch.id))!;
    const draft = await service.apply(fork, { type: "checkout_branch", branch_id: donor.id });
    const edited = await service.apply(draft, { type: "set_mix_intent", mix: { ...draft.audio.mix, voice_gain_db: -9 } });
    const scene = edited.scenes[0], node = scene.nodes[0];
    const changedX = node.x + 75;
    const moved = await service.apply(edited, { type: "transform_canvas_node", scene_id: scene.id, node_id: node.id,
      transform: { x: changedX, y: node.y, width: node.width, height: node.height, rotation_deg: node.rotation_deg, opacity: node.opacity } });
    const source = await service.apply(moved, { type: "checkout_branch", branch_id: initial.active_branch });
    expected = source;
    await service.attachFixturePage(page, source.id);
    await page.goto("/");
    await page.getByRole("button", { name: "Review", exact: true }).click();
    const mix = page.getByRole("table", { name: "Project mix", exact: true });
    const gain = mix.getByRole("row", { name: /Voice gain/ }).getByRole("cell");
    await expect(gain.nth(0)).toHaveText(source.audio.mix.voice_gain_db + " dB");
    await expect(gain.nth(1)).toHaveText("-9 dB");
    const geometry = page.getByRole("table", { name: "Object geometry " + node.id, exact: true })
      .getByRole("row", { name: /X position/ }).getByRole("cell");
    await expect(geometry.nth(0)).toHaveText(String(node.x));
    await expect(geometry.nth(1)).toHaveText(String(changedX));
    await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + source.revision);
    expect(await service.project(source.id)).toEqual(source);
    expect(await service.history(source.id, source.revision)).toEqual([]);
  } finally {
    await service.finalizeClosedStore(info.outputPath("closed-store"), expected, [], [() => page.close()]);
  }
});

test("branch combination compares base, donor and candidate at the exact held boundary", async ({ page }, info) => {
  const service = await ScopedChangeService.create({
    databasePath: info.outputPath("service", "studio.sqlite3"), desktopInvokeFixture: true,
  });

  const failures: unknown[] = [];
  let expected: Project | undefined;
  try {
    const initial = (await service.fixtureBootstrap()).project;
    const scene = initial.scenes[0], node = scene.nodes[0];
    const keyTime = { num: "1", den: "1" };
    const beforeKey = { num: "36028797018963967", den: "36028797018963968" };
    expect(scene.start).toEqual({ num: "0", den: "1" });

    const base = await service.apply(initial, { type: "set_canvas_keyframe", scene_id: scene.id, node_id: node.id,
      keyframe: { at: keyTime, property: "opacity", value: 0.9, interpolation: "hold" } });
    const marked = await service.apply(base, { type: "add_marker", label: "Before combination key", at: beforeKey });
    const bothMarkers = await service.apply(marked, { type: "add_marker", label: "At combination key", at: keyTime });
    const branched = await service.apply(bothMarkers, { type: "create_branch", name: "Donor motion source" });
    const donorId = branched.branches.find(branch => !bothMarkers.branches.some(prior => prior.id === branch.id))!.id;
    const donor = await service.apply(branched, { type: "checkout_branch", branch_id: donorId });
    const movedDonor = await service.apply(donor, { type: "transform_canvas_node", scene_id: scene.id, node_id: node.id,
      transform: { x: node.x + 100, y: node.y, width: node.width, height: node.height, rotation_deg: node.rotation_deg, opacity: node.opacity } });
    const revised = await service.apply(movedDonor, { type: "set_canvas_keyframe", scene_id: scene.id, node_id: node.id,
      keyframe: { at: keyTime, property: "opacity", value: 0.4, interpolation: "hold" } });
    const source = await service.apply(revised, { type: "checkout_branch", branch_id: initial.active_branch });
    expected = source;

    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await service.attachFixturePage(page, source.id);
    await page.goto("/");
    await button("Review").click();
    await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + source.revision);
    await button("Start a combination draft").click();
    await page.getByLabel("Combination donor branch", { exact: true }).selectOption(donorId);
    await page.getByLabel("Combination scene", { exact: true }).selectOption(scene.id);
    await page.getByLabel("Combination candidate name", { exact: true }).fill("Compare held motion");
    await page.getByLabel("Combination reason", { exact: true }).fill("Compare the same instant before choosing the original Hold.");
    await page.getByLabel("Use donor motion for " + node.name, { exact: true }).check();
    await button("Read canonical combination preview").click();
    await expect(page.getByRole("region", { name: "Canonical combination preview", exact: true })).toBeVisible();

    const samples = ["base", "donor", "candidate"].map(kind => page
      .getByRole("img", { name: "Combination " + kind + " source study", exact: true })
      .locator('[data-canvas-node-id="' + node.id + '"]'));
    for (const [label, expected] of [
      ["Before combination key", [node.opacity, node.opacity, node.opacity]],
      ["At combination key", [0.9, 0.4, 0.4]],
    ] as const) {
      await button("Marker: " + label).press("Enter");
      for (const [index, sample] of samples.entries()) {
        await expect(sample).toHaveAttribute("opacity", String(expected[index]));
      }
    }
    expect(await service.project(source.id)).toEqual(source);
    expect(await service.history(source.id, source.revision)).toEqual([]);
  } catch (error) {
    failures.push(error);
  }
  try {
    await service.finalizeClosedStore(info.outputPath("closed-store"), expected, [], [() => page.close()]);
  } catch (error) {
    failures.push(error);
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, "Comparison and SQLite closure each failed.");
});
