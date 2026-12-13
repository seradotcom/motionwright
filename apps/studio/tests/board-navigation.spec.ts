import { expect, test } from "@playwright/test";

test("Board leads the workspace rail and Workflow memory lives in Integrations", async ({ page }) => {
  await page.goto("/");
  const rail = page.getByRole("navigation", { name: "Workspace tools", exact: true });
  const entries = rail.locator(".workspace-agent-entry button, .workspace-tool-list button");
  await expect(entries.nth(0)).toHaveAccessibleName("Agent");
  await expect(entries.nth(1)).toHaveAccessibleName("Board");
  await expect(rail.getByRole("button", { name: "Workflows", exact: true })).toHaveCount(0);

  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Shift+?");
  const sheet = page.getByRole("dialog", { name: "Keyboard shortcuts", exact: true });
  await expect(sheet.getByRole("region", { name: "Workspaces", exact: true })).toContainText("Board");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  await page.keyboard.press("4");
  const board = rail.getByRole("button", { name: "Board", exact: true });
  await expect(board).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Board", exact: true })).toBeAttached();
  await expect(page.getByRole("group", { name: "Layout", exact: true })).toBeVisible();
  // The Board plans in space: the timeline stays hidden until asked for, and comes back hidden.
  const toggle = page.getByRole("button", { name: "Show timeline", exact: true });
  await expect(page.locator("#studio-timeline")).toBeHidden();
  await toggle.click();
  await expect(page.locator("#studio-timeline")).toBeVisible();
  await expect(page.getByRole("button", { name: "Hide timeline", exact: true })).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("button", { name: "Hide timeline", exact: true }).click();
  await expect(page.locator("#studio-timeline")).toBeHidden();

  await rail.getByRole("button", { name: "Integrations", exact: true }).press("Enter");
  const memory = page.getByRole("region", { name: "Workflow memory", exact: true });
  await expect(memory.getByRole("heading", { name: "Workflow memory", exact: true })).toBeVisible();
  await expect(memory.getByRole("heading", { name: "Workflow intelligence", exact: true })).toBeVisible();
  await page.getByRole("navigation", { name: "Integration sections", exact: true })
    .getByRole("link", { name: "Workflow memory", exact: true }).click();
  await expect(memory.getByRole("heading", { name: "Workflow memory", exact: true })).toBeFocused();
});

test("on the Board, K, L, M, G and Z stay on the board and never reach the transport", async ({ page }) => {
  await page.goto("/");
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("4");
  const canvas = page.getByRole("application", { name: "Board" });
  await expect(canvas).toBeVisible();
  await canvas.focus();
  const zoom = page.getByRole("group", { name: "Zoom" }).getByRole("button", { name: /^Zoom \d+%/ });
  const zoomBefore = await zoom.textContent();
  const markersBefore = await page.locator("[data-marker-id], .timeline-marker").count();
  for (const key of ["k", "l", "m", "g", "z"]) await page.keyboard.press(key);
  // L picks the Lasso; the editor's Pause, Play, Marker, Go to timecode and Fit do nothing here.
  await expect(page.getByRole("toolbar", { name: "Board tools" }).getByRole("button", { name: "Lasso", pressed: true })).toBeVisible();
  await expect(page.locator("[aria-label='Go to timecode'][aria-expanded='true']")).toHaveCount(0);
  await expect(page.locator("[data-marker-id], .timeline-marker")).toHaveCount(markersBefore);
  await expect(zoom).toHaveText(zoomBefore ?? "");
  await expect(canvas).toBeFocused();
});
