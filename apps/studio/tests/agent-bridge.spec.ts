import { expect, test } from "@playwright/test";

// The browser preview has no desktop app: connecting agents is described, never faked.
test("agent settings say connecting an agent needs the desktop app", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Workspace tools" }).getByRole("button", { name: "Open settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await settings.getByRole("button", { name: "Agent", exact: true }).click();
  await expect(settings.getByRole("heading", { name: "Agents", exact: true })).toBeVisible();
  await expect(settings.getByText("Connecting an agent needs the desktop app.")).toBeVisible();
  await expect(settings.getByRole("heading", { name: "Without an agent" })).toBeVisible();
  await expect(settings.getByRole("radio", { name: "Default" })).toHaveCount(2);
  await expect(settings.getByRole("heading", { name: "Access for agents" })).toHaveCount(0);
  await expect(settings.getByText("Requests stay on this computer. The Studio sends nothing on its own.")).toBeVisible();
});

test("the destination menu offers the manual ways and is honest about agents in the browser", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Workspace tools" }).getByRole("button", { name: "Agent", exact: true }).click();
  const chip = page.getByRole("button", { name: "Where this request runs: Request file" });
  await expect(chip).toContainText("As a file");
  await chip.click();
  const menu = page.getByRole("dialog", { name: "Where this request goes" });
  await expect(menu.getByRole("radiogroup", { name: "Agents" })).toHaveCount(0);
  await expect(menu.getByText("Connecting an agent needs the desktop app.")).toBeVisible();
  await expect(menu.getByRole("radio", { name: /As a file/ })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("radio", { name: /As text/ })).toBeChecked();
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  await expect(page.getByRole("button", { name: "Where this request runs: Chat app" })).toContainText("As text");
  await expect(page.getByRole("button", { name: "Proposals" })).toHaveCount(0);
});
