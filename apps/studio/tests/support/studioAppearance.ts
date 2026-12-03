import type { Page } from "@playwright/test";

export async function setStudioAppearance(page: Page, theme: "light" | "dark") {
  await page.getByRole("button", { name: "Options", exact: true }).press("Enter");
  await page.getByRole("button", { name: "Settings", exact: true }).press("Enter");
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await settings.getByRole("group", { name: "Appearance", exact: true })
    .getByText(theme === "light" ? "Light" : "Dark", { exact: true }).click();
  await settings.getByRole("button", { name: "Close settings", exact: true }).press("Enter");
}
