import type { Page } from "@playwright/test";

/** Opens the closed "More" section of Scene details, where the renderer and locks live. */
export async function openSceneMore(page: Page) {
  const more = page.getByRole("complementary", { name: "Scene details", exact: true })
    .getByRole("group", { name: "More scene settings", exact: true });
  if (!await more.evaluate(details => (details as HTMLDetailsElement).open)) await more.locator("summary").click();
}
