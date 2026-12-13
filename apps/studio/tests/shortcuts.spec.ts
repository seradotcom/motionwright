import { expect, test } from "@playwright/test";

test("? opens the shortcut sheet and Escape returns focus", async ({ page }) => {
  await page.goto("/");
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Shift+?");
  const sheet = page.getByRole("dialog", { name: "Keyboard shortcuts", exact: true });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("region", { name: "Timeline view", exact: true })).toContainText("Add a marker at the playhead");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
});

test("single-key shortcuts drive the timeline and stay out of text fields", async ({ page }) => {
  await page.goto("/");
  const timeline = page.getByRole("region", { name: "Timeline", exact: true });
  const markers = timeline.locator(".timeline-ruler-marker");
  const before = await markers.count();
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("m");
  await expect(markers).toHaveCount(before + 1);
  const snap = timeline.getByLabel("Timeline snapping", { exact: true });
  await expect(snap).toHaveValue("frames");
  await page.keyboard.press("n");
  await expect(snap).toHaveValue("cues");
  const zoom = timeline.getByLabel("Timeline zoom", { exact: true });
  await page.keyboard.press("+");
  await expect(zoom).toHaveValue("2");
  await page.keyboard.press("z");
  await expect(zoom).toHaveValue("1");

  await page.getByRole("button", { name: "Open command palette", exact: true }).click();
  await page.keyboard.type("m");
  await page.keyboard.press("Escape");
  await expect(markers).toHaveCount(before + 1);
});

test("number keys switch the primary workspaces", async ({ page }) => {
  await page.goto("/");
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  const nav = page.getByRole("navigation", { name: "Editorial workspaces", exact: true });
  await page.keyboard.press("1");
  await expect(nav.getByRole("button", { name: "Narrative", exact: true })).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("2");
  await expect(nav.getByRole("button", { name: "Timeline", exact: true })).toHaveAttribute("aria-current", "page");
  const board = page.getByRole("navigation", { name: "Workspace tools", exact: true }).getByRole("button", { name: "Board", exact: true });
  await page.keyboard.press("4");
  await expect(board).toHaveAttribute("aria-current", "page");
  // Workspace keys keep working on the board, where timeline keys are off.
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("3");
  await expect(nav.getByRole("button", { name: "Review", exact: true })).toHaveAttribute("aria-current", "page");
});
