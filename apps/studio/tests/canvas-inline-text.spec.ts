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
});
