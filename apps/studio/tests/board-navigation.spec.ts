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
  // The timeline starts folded to its header.
  await expect(page.getByRole("button", { name: "Show timeline", exact: true })).toBeVisible();
  await expect(page.locator("#studio-timeline")).toBeVisible();

  await rail.getByRole("button", { name: "Integrations", exact: true }).press("Enter");
  const memory = page.getByRole("region", { name: "Workflow memory", exact: true });
  await expect(memory.getByRole("heading", { name: "Workflow memory", exact: true })).toBeVisible();
  await expect(memory.getByRole("heading", { name: "Workflow intelligence", exact: true })).toBeVisible();
  await page.getByRole("navigation", { name: "Integration sections", exact: true })
    .getByRole("link", { name: "Workflow memory", exact: true }).click();
  await expect(memory.getByRole("heading", { name: "Workflow memory", exact: true })).toBeFocused();
});
