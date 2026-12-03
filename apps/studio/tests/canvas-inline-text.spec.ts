import { expect, test } from "@playwright/test";
import { readStudioProject } from "./support/scopedPaintMotionJourney";

test("Canvas keeps authored inline formatting on the exact saved text across workspace navigation", async ({ page }) => {
  await page.goto("/");
  const open = () => page.getByRole("button", { name: "Canvas", exact: true }).click();
  await open();
  await page.getByLabel("Create canvas object", { exact: true }).getByRole("button", { name: "text", exact: true }).click();
  const text = page.getByLabel("Canvas text", { exact: true });
  const commitText = page.getByRole("button", { name: "Commit text", exact: true });
  await text.fill("Motionwright");
  await commitText.click();
  const selection = page.getByLabel("Select words to format", { exact: true });
  await expect(selection).toHaveValue("Motionwright");
  const before = await readStudioProject(page);
  const target = before.scenes.flatMap(scene => scene.nodes).findLast(node => node.text === "Motionwright");
  expect(target).toBeDefined();
  await selection.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(6, 12));
  await page.getByLabel("Selected text weight", { exact: true }).selectOption("600");
  await page.getByLabel("Selected text color", { exact: true }).fill("#A1B2C3");
  await page.getByRole("button", { name: "Format selected text", exact: true }).click();
  const commitStyle = page.getByRole("button", { name: "Commit style", exact: true });
  await expect(commitStyle).toBeEnabled();
  expect(await readStudioProject(page)).toEqual(before);
  await commitStyle.click();
  const study = page.getByRole("img", { name: "Editable Canvas source composition", exact: true });
  const color = study.locator('[data-canvas-node-id="'+target!.id+'"] tspan[fill="#A1B2C3"]');
  await expect(color).toHaveText("wright");
  await expect(color).toHaveAttribute("font-weight", "600");
  const after = await readStudioProject(page);
  expect(after.revision).toBe(before.revision + 1);
  expect(after.scenes.flatMap(scene => scene.nodes).find(node => node.id === target!.id)?.style.text_runs)
    .toEqual([{ text: "Motion", weight: null, color: null }, { text: "wright", weight: 600, color: "#A1B2C3" }]);

  await text.fill("Changed source");
  await expect(commitText).toBeDisabled();
  expect(await readStudioProject(page)).toEqual(after);
  await page.getByRole("button", { name: "Audio", exact: true }).click();
  await open();
  await expect(color).toHaveText("wright");
  expect(await readStudioProject(page)).toEqual(after);

  const deliver = () => page.getByRole("button", { name: "Deliver", exact: true }).click();
  await deliver();
  const profile = after.deliverables[0];
  await page.locator('[data-profile-id="' + profile.id + '"]').click();
  const scene = after.scenes.find(scene => scene.nodes.some(node => node.id === target!.id))!;
  const wording = page.getByRole("textbox", { name: "Delivery text for " + target!.name + " in " + scene.name, exact: true });
  const entry = page.locator(".delivery-text-entry").filter({ has: wording });
  const localSelection = entry.getByLabel("Select words to format", { exact: true });
  const save = page.getByRole("button", { name: "Save profile", exact: true });
  await wording.fill("Mouvement local");
  await localSelection.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(10, 15));
  await entry.getByLabel("Selected text weight", { exact: true }).selectOption("700");
  await entry.getByLabel("Selected text color", { exact: true }).fill("#336699");
  await entry.getByRole("button", { name: "Format selected text", exact: true }).click();
  expect(await readStudioProject(page)).toEqual(after);
  await save.click();
  await expect.poll(async () => (await readStudioProject(page)).revision).toBe(after.revision + 1);
  const saved = await readStudioProject(page);
  expect(saved.deliverables.find(item => item.id === profile.id)?.text_run_overrides?.[target!.id]).toEqual([
    { text: "Mouvement ", weight: null, color: null },
    { text: "local", weight: 700, color: "#336699" },
  ]);
  expect(saved.scenes).toEqual(after.scenes);

  await open();
  await expect(color).toHaveText("wright");
  await deliver();
  await page.locator('[data-profile-id="' + profile.id + '"]').click();
  await expect(wording).toHaveValue("Mouvement local");
  await expect(entry.getByRole("button", { name: "Clear inline formatting", exact: true })).toBeVisible();
  await wording.fill("Rewritten local copy");
  await expect(save).toBeDisabled();
  expect(await readStudioProject(page)).toEqual(saved);
  await entry.getByRole("button", { name: /^Use source text for / }).click();
  await save.click();
  await expect.poll(async () => (await readStudioProject(page)).revision).toBe(saved.revision + 1);
  const restored = await readStudioProject(page);
  expect(restored.deliverables.find(item => item.id === profile.id)).toEqual(profile);
  expect(restored.scenes).toEqual(after.scenes);
});
