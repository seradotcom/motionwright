import { expect, test } from "@playwright/test";

// The timeline dock sits in the same place in every editorial workspace, so
// switching between Narrative and Timeline never moves or resizes it.
for (const viewport of [{ width: 1440, height: 900 }, { width: 820, height: 900 }]) {
  test(`the timeline dock keeps its box between Narrative and Timeline at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Editorial workspaces", exact: true });
    const dock = page.locator(".app-shell > .timeline-panel");
    const box = async (name: string) => {
      await nav.getByRole("button", { name, exact: true }).click();
      await expect(nav.getByRole("button", { name, exact: true })).toHaveAttribute("aria-current", "page");
      await expect(dock).toBeVisible();
      const rect = await dock.boundingBox();
      if (!rect) throw new Error("timeline dock has no box");
      return { x: Math.round(rect.x), width: Math.round(rect.width) };
    };

    const timeline = await box("Timeline");
    const narrative = await box("Narrative");
    expect(narrative).toEqual(timeline);
    expect(await box("Timeline")).toEqual(timeline);

    // The dock starts where the workspace islands start, after the tool rail.
    const railWidth = await page.locator(".app-shell").evaluate(node =>
      parseFloat(getComputedStyle(node).getPropertyValue("--tool-rail-width")));
    expect(timeline.x).toBeGreaterThanOrEqual(Math.round(railWidth));
  });
}
