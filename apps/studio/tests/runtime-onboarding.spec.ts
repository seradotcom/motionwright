import { expect, test } from "@playwright/test";

test("browser demo cannot silently grant or configure a native Semwright runtime", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".sdk-chip")).toHaveText("Browser preview");
  const revision = await page.locator(".revision-chip").first().innerText();

  await page.getByRole("button", { name: "Integrations", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Integrations", exact: true })).toBeFocused();
  const sections = page.getByRole("navigation", { name: "Integration sections" });
  await page.keyboard.press("Tab");
  await expect(sections.getByRole("link", { name: "Runtime", exact: true })).toBeFocused();
  await sections.getByRole("link", { name: "Handoffs", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Launchwright handoff bindings", exact: true })).toBeFocused();
  await sections.getByRole("link", { name: "Renderers", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Optional capabilities", exact: true })).toBeFocused();
  await sections.getByRole("link", { name: "Runtime", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Runtime boundaries", exact: true })).toBeFocused();

  const runtimeSection = page.getByRole("region", { name: "Runtime boundaries" });
  const setup = page.getByLabel("Configure Semwright runtime");

  await expect(runtimeSection.getByText("Semwright production runtime", { exact: true })).toBeVisible();
  await expect(runtimeSection.getByText("BROWSER DEMO").last()).toBeVisible();
  await expect(setup.getByRole("heading", { name: "Connect a Semwright runtime" })).toBeVisible();
  await expect(setup.getByRole("button", { name: "Choose Semwright connection" })).toBeDisabled();
  await expect(setup.getByRole("button", { name: "Remove saved selection" })).toBeDisabled();
  await expect(setup.getByRole("status")).toContainText(
    "available only in the installed desktop app",
  );
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);

  await page.reload();
  await page.getByRole("button", { name: "Integrations", exact: true }).click();
  await expect(page.getByLabel("Configure Semwright runtime").getByRole(
    "button", { name: "Choose Semwright connection" },
  )).toBeDisabled();
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
});
