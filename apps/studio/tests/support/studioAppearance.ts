import type { Page } from "@playwright/test";

export async function setStudioAppearance(page: Page, theme: "light" | "dark") {
  await page.getByRole("button", { name: "Options", exact: true }).press("Enter");
  await page.getByRole("button", { name: "Settings", exact: true }).press("Enter");
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await settings.getByRole("combobox", { name: "Appearance", exact: true }).selectOption(theme);
  await settings.getByRole("button", { name: "Done", exact: true }).press("Enter");
}
