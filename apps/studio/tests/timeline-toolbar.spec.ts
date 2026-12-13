import { expect, test } from "@playwright/test";

// The timeline toolbar is one row at every desktop width and zoom level;
// panning a zoomed view lives in a strip under the tracks.
for (const zoom of ["1", "8"]) {
  test("the timeline toolbar keeps one row at zoom " + zoom + "x", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Timeline zoom").selectOption(zoom);
    const header = page.locator(".timeline-with-navigation .timeline-header").first();
    for (const width of [1920, 1440, 1280, 1024, 800]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(async () => Math.round((await header.boundingBox())!.height)).toBeLessThanOrEqual(46);
    }
    await expect(page.getByRole("group", { name: "Pan and locate", exact: true })).toHaveCount(zoom === "1" ? 0 : 1);
  });
}
