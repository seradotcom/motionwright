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

test("the chosen workspace pill slides to the workspace you pick", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Editorial workspaces", exact: true });
  const thumb = nav.locator(".mw-segmented-thumb");
  const placedOver = async (name: string) => {
    const button = await nav.getByRole("button", { name, exact: true }).boundingBox();
    const pill = await thumb.boundingBox();
    return !!button && !!pill && Math.abs(button.x - pill.x) < 1 && Math.abs(button.width - pill.width) < 1;
  };
  await nav.getByRole("button", { name: "Timeline", exact: true }).click();
  await expect(nav).toHaveAttribute("data-thumb", "ready");
  await expect.poll(() => placedOver("Timeline")).toBe(true);
  await nav.getByRole("button", { name: "Review", exact: true }).click();
  await expect.poll(() => placedOver("Review")).toBe(true);
  // The pill is the only chosen surface: the active button draws none of its own.
  await expect(nav.getByRole("button", { name: "Review", exact: true })).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  // Leaving the editorial workspaces hides the pill instead of leaving it on a stale choice.
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("4");
  await expect(nav).not.toHaveAttribute("data-thumb", /.+/);
  await expect(thumb).toHaveCSS("opacity", "0");
});

test("the timeline keeps its place when you switch between Narrative and Timeline", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Editorial workspaces", exact: true });
  const panel = page.locator(".app-shell > .timeline-panel");
  const rail = page.locator(".project-rail");
  const edges = async () => {
    const box = await panel.boundingBox();
    return box ? [Math.round(box.x), Math.round(box.x + box.width)] : null;
  };
  await nav.getByRole("button", { name: "Narrative", exact: true }).click();
  await expect(panel).toBeVisible();
  const narrative = await edges();
  const railBox = await rail.boundingBox();
  // The timeline starts where the Project panel starts, past the tool rail.
  expect(narrative?.[0]).toBe(Math.round(railBox!.x));
  for (const name of ["Timeline", "Narrative"]) {
    await nav.getByRole("button", { name, exact: true }).click();
    await expect.poll(edges).toEqual(narrative);
  }
});
