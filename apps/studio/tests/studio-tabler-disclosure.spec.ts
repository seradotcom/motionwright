import { expect, test, type Locator } from "@playwright/test";

function glyph(button: Locator) { return button.locator("svg[data-tabler-icon]").first(); }

async function panelState(button: Locator, edge: string, open: boolean) {
  const icon = glyph(button);
  await expect(icon).toHaveAttribute("data-edge", edge);
  await expect(icon).toHaveAttribute("data-open", String(open));
  const divider = icon.locator("path").last();
  const finalOffset = open ? 0 : edge === "left" || edge === "top" ? -2 : 2;
  await expect.poll(() => divider.evaluate((line, axis) => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(line).transform);
    return axis === "left" || axis === "right" ? matrix.m41 : matrix.m42;
  }, edge)).toBeCloseTo(finalOffset, 2);
}

test("Tabler controls keep their visual family and show which panels are open", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  const nav = page.locator(".workspace-navigation-toggle");
  await panelState(nav, "left", false);
  await expect(glyph(nav)).toHaveAttribute("data-tabler-icon", "layout-sidebar");
  await nav.press("Enter");
  await expect(nav).toHaveAttribute("aria-expanded", "true");
  await panelState(nav, "left", true);
  const hit = (await nav.boundingBox())!;
  expect(hit.width).toBe(44);
  expect(hit.height).toBeGreaterThanOrEqual(44);
  await nav.hover();
  expect(await nav.locator(".panel-disclosure-hit").evaluate(glyph => getComputedStyle(glyph, "::before").width)).toBe("28px");
  expect(await nav.evaluate(node => getComputedStyle(node).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
  await nav.press("Enter");
  await expect(nav).toBeFocused();
  await panelState(nav, "left", false);

  const project = page.locator("#studio-project-rail-toggle");
  const isOpen = (await project.getAttribute("aria-label")) === "Collapse project rail";
  await panelState(project, "left", isOpen);
  await project.press("Enter");
  await panelState(project, "left", !isOpen);
  await project.press("Enter");
  await panelState(project, "left", isOpen);

  const inspector = page.locator(".command-utilities [aria-controls=studio-inspector-panel]");
  const inspectorOpen = (await inspector.getAttribute("aria-expanded")) === "true";
  await panelState(inspector, "right", inspectorOpen);
  await inspector.press("Enter");
  await panelState(inspector, "right", !inspectorOpen);
  await inspector.press("Enter");
  await panelState(inspector, "right", inspectorOpen);

  const timeline = page.locator(".timeline-fold-toggle");
  await panelState(timeline, "bottom", true);
  const line = glyph(timeline).locator("path").last();
  await expect(line).toHaveCSS("transition-duration", "0.18s");
  await timeline.press("Enter");
  await panelState(timeline, "bottom", false);
  await expect(line).toHaveCSS("transition-duration", "0.14s");

  await expect(glyph(page.locator(".program-change-files"))).toHaveAttribute("data-tabler-icon", "file-diff");
  await expect(glyph(page.getByRole("navigation", { name: "Editorial workspaces" }).getByRole("button", { name: "Review", exact: true }))).toHaveAttribute("data-tabler-icon", "message-check");
  const agent = page.getByRole("button", { name: "Agent", exact: true });
  await expect(glyph(agent)).toHaveAttribute("data-tabler-icon", "sparkles");
  await agent.press("Enter");
  await expect(glyph(page.getByRole("button", { name: "Agent position", exact: true }))).toHaveAttribute("data-tabler-icon", "sparkles");
  await expect(page.locator("svg.lucide")).toHaveCount(0);
});

test("Compact panel disclosures update without animation in reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce", forcedColors: "active" });
  await page.goto("/");
  const timeline = page.locator(".timeline-fold-toggle");
  await panelState(timeline, "bottom", true);
  await timeline.press("Enter");
  await panelState(timeline, "bottom", false);
  await expect(glyph(timeline).locator("path").last()).toHaveCSS("transition-duration", "0s");
  await expect(timeline).toHaveAccessibleName("Show timeline");
  await expect(timeline).toBeFocused();
});
