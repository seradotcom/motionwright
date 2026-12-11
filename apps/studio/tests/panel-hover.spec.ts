import { expect, test } from "@playwright/test";

for (const colorScheme of ["dark", "light"] as const) {
  test(`the ${colorScheme} panel controls share the same compact circular hover`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/");
    const navigation = page.getByRole("button", { name: /^(Expand|Collapse) workspace navigation$/ });
    const rail = page.locator("#studio-project-rail-toggle");
    const inspector = page.locator("button:has(.panel-disclosure-icon[data-edge=right])");
    const timeline = page.getByRole("button", { name: "Hide timeline", exact: true });
    const controls = [navigation, rail, inspector, timeline];
    const hoverPaint = (control: typeof navigation) => control.evaluate(node => {
      const target = node.querySelector(".panel-disclosure-hit") ?? node;
      const disc = getComputedStyle(target, "::before");
      const ancestor = getComputedStyle(node);
      return [disc.backgroundColor, disc.width, disc.height, disc.borderRadius, ancestor.backgroundColor];
    });
    await navigation.hover();
    const reference = await hoverPaint(navigation);
    expect(reference).toEqual([expect.stringMatching(/^(rgb|color)\(/), "32px", "32px", "50%", "rgba(0, 0, 0, 0)"]);
    for (const control of controls.slice(1)) {
      await control.hover();
      await expect.poll(() => hoverPaint(control)).toEqual(reference);
      const box = await control.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
    await expect(rail).toHaveAttribute("aria-expanded", "true");
    await rail.press("Enter");
    await expect(rail).toHaveAttribute("aria-expanded", "false");
    await expect(rail).toHaveAttribute("aria-controls", "studio-project-rail");
    await expect(rail).toBeFocused();
    await rail.press("Enter");
    await expect(rail).toHaveAttribute("aria-expanded", "true");
    await expect(rail).toBeFocused();
    await timeline.click();
    const folded = page.getByRole("button", { name: "Show timeline", exact: true });
    await folded.hover();
    await expect.poll(() => hoverPaint(folded)).toEqual(reference);
    await folded.press("Enter");
    await expect(timeline).toBeFocused();
    await expect(timeline.locator(".panel-disclosure-icon")).toHaveAttribute("data-open", "true");
  });
}
