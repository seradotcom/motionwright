import { expect, test } from "@playwright/test";

test("setup walks through its steps and shares choices with the Agent and Settings", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Open command palette", exact: true }).click();
  await page.getByRole("combobox", { name: "Search editor commands" }).fill("Set up");
  await page.keyboard.press("Enter");
  const setup = page.locator("dialog.setup-dialog");
  await expect(setup.getByRole("heading", { name: "Welcome to Motionwright" })).toBeFocused();
  await setup.getByRole("button", { name: "Get started" }).click();
  await setup.getByRole("button", { name: "Continue" }).click();
  await expect(setup.getByRole("heading", { name: "Choose how the Agent's requests run" })).toBeVisible();
  await setup.getByText("Chat app", { exact: true }).click();
  await expect(setup.getByText("Your own agent: connect it later in Settings, Agent.")).toBeVisible();
  await expect(setup.getByText(/^Your own API key, a local model/)).toBeVisible();
  await setup.getByRole("button", { name: "Continue" }).click();
  await expect(setup.getByText("Always on")).toBeVisible();
  await setup.getByRole("button", { name: "Continue" }).click();
  await setup.getByRole("button", { name: "Continue" }).click();
  await expect(setup.getByText("Chat app", { exact: true })).toBeVisible();
  await setup.getByRole("button", { name: "Open the editor" }).click();
  await expect(setup).toBeHidden();
  await page.getByRole("navigation", { name: "Workspace tools" }).getByRole("button", { name: "Agent", exact: true }).click();
  await expect(page.getByRole("button", { name: "Where this request runs: Chat app" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy request", exact: true })).toBeVisible();
});

test("Escape keeps setup for later", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Open command palette", exact: true }).click();
  await page.getByRole("combobox", { name: "Search editor commands" }).fill("Set up");
  await page.keyboard.press("Enter");
  const setup = page.locator("dialog.setup-dialog");
  await expect(setup).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(setup).toBeHidden();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("motionwright.onboarding") ?? "null"))).toMatchObject({ completed: false });
});
