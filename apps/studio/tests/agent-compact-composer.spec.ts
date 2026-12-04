import { expect, test } from "@playwright/test";

for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 480 }, { width: 390, height: 844 }]) {
  test(`Agent keeps its input and Prepare reachable while typing at ${viewport.width} × ${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Hide timeline", exact: true })).toBeVisible();
    await page.locator(".assistant-toggle").press("Enter");
    const dock = page.getByRole("complementary", { name: "Agent", exact: true });
    await expect(dock).toBeFocused();
    const input = dock.getByRole("textbox", { name: "Editing instruction" });
    const prepare = dock.getByRole("button", { name: "Prepare request" });
    await input.click();
    const instruction = "  First line and indentation\n" + "Keep the actual text and editing context.\n".repeat(48) + "Last line  ";
    await input.fill(instruction);
    await input.press("Control+End");
    await expect(input).toHaveValue(instruction);
    await expect.poll(() => input.evaluate(field => field.scrollHeight > field.clientHeight && field.scrollTop > 0)).toBe(true);
    for (const control of [input, prepare]) {
      await expect.poll(() => control.evaluate(node => {
        const bounds = node.getBoundingClientRect();
        const clip = node.closest(".editor-grid")!.getBoundingClientRect();
        return bounds.top >= clip.top - 1 && bounds.bottom <= clip.bottom + 1 &&
          node.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
      }), { timeout: 1500 }).toBe(true);
    }
    await prepare.click();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("");
    await expect(dock.getByText("Request 1 prepared locally and ready to download.")).toBeAttached();
  });
}
