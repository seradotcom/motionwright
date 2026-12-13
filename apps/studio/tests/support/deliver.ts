import type { Page } from "@playwright/test";

/** Opens Deliver's closed "Other formats" disclosure, where caption files and the timeline file live. */
export async function openOtherFormats(page: Page) {
  // Opened in place, without scrolling, so the test keeps its own viewport position.
  await page.locator("details.delivery-other-formats").evaluate(details => { (details as HTMLDetailsElement).open = true; });
}
