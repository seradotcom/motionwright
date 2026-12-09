import { expect, test, type Locator } from "@playwright/test";

async function expectCenteredRoundIcon(control: Locator) {
  await expect(control).toBeVisible();
  await expect(control).toHaveAttribute("data-shape", "round");
  const offset = await control.evaluate(button => {
    const box = button.getBoundingClientRect();
    const glyph = button.querySelector("svg")!.getBoundingClientRect();
    return {
      x: Math.abs(glyph.left + glyph.width / 2 - (box.left + box.width / 2)),
      y: Math.abs(glyph.top + glyph.height / 2 - (box.top + box.height / 2)),
    };
  });
  expect(offset.x, "horizontal icon offset").toBeLessThan(1);
  expect(offset.y, "vertical icon offset").toBeLessThan(1);
}

test("scene explorer, timeline and structure icon buttons share a centered round control", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Reasoning is solved", { exact: true }).first()).toBeVisible();

  const rail = page.locator("#studio-project-rail");
  await expectCenteredRoundIcon(rail.getByRole("button", { name: "Add scene", exact: true }));
  await expectCenteredRoundIcon(rail.getByRole("button", { name: "Import local asset", exact: true }));

  const playback = page.getByRole("group", { name: "Editorial playback" }).first();
  await expectCenteredRoundIcon(playback.getByRole("button", { name: "Step back one frame", exact: true }));
  await expectCenteredRoundIcon(playback.getByRole("button", { name: "Step forward one frame", exact: true }));

  await page.getByRole("button", { name: "Canvas", exact: true }).first().click();
  await expectCenteredRoundIcon(page.getByRole("button", { name: "Add canvas relation", exact: true }));
});
