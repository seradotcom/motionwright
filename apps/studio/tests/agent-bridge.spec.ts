import { expect, test } from "@playwright/test";

// The browser preview has no desktop app: connecting agents is described, never faked.
test("agent connection settings say they need the desktop app", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Workspace tools" }).getByRole("button", { name: "Open settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await settings.getByRole("button", { name: "Agent", exact: true }).click();
  await expect(settings.getByRole("heading", { name: "Agents on this computer" })).toBeVisible();
  await expect(settings.getByText("Agent detection needs the desktop app.")).toBeVisible();
  await expect(settings.getByRole("heading", { name: "Studio as a server", level: 3 })).toBeVisible();
  await expect(settings.getByText("Connecting agents needs the desktop app.")).toBeVisible();
  await expect(settings.getByRole("heading", { name: "Your own agent" })).toBeVisible();
  await expect(settings.getByRole("radio", { name: "Default" })).toHaveCount(2);
  await expect(settings.getByText("Requests stay on this computer. The Studio sends nothing on its own.")).toBeVisible();
});

test("the runner chip offers your own agent only once it is connected", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Workspace tools" }).getByRole("button", { name: "Agent", exact: true }).click();
  await page.getByRole("button", { name: "Where this request runs: Request file" }).click();
  const popover = page.getByRole("group", { name: "Where this request runs" });
  const own = popover.getByRole("radiogroup", { name: "Your own agent" });
  await expect(own.getByText("Studio as a server")).toBeVisible();
  await expect(own.getByText("Not connected")).toBeVisible();
  await own.getByText("Studio as a server").click();
  await expect(page.getByRole("button", { name: "Where this request runs: Request file" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Proposals" })).toHaveCount(0);
});
