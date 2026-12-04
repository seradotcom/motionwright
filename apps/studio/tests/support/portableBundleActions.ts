import type { Page } from "@playwright/test";

export async function openPortableImport(page: Page) {
  const summary = page.getByText("Import a project", { exact: true });
  await summary.waitFor({ state: "visible" });
  if (await summary.locator("..").getAttribute("open") === null) await summary.press("Enter");
}
