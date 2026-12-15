import { expect, test } from "@playwright/test";

test("the Project rail resizes like the Timeline: its own edge lights up while dragging", async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const rail = page.locator("#studio-project-rail");
  const grip = page.getByRole("separator", { name: "Resize project rail", exact: true });
  const timelineGrip = page.getByRole("separator", { name: "Resize timeline", exact: true });
  await expect(grip).toBeVisible();

  const look = (selector: string) => page.locator(selector).first().evaluate(node => {
    const before = getComputedStyle(node, "::before").content;
    const after = getComputedStyle(node, "::after").content;
    return { before, after, outline: getComputedStyle(node).outlineStyle };
  });
  // Same grip treatment as the Timeline: no bar or pill of its own.
  expect(await look(".project-rail-resize")).toEqual(await look(".timeline-resize-handle"));
  await expect(timelineGrip).toBeVisible();

  const edge = () => rail.evaluate(node => {
    const style = getComputedStyle(node);
    const rtl = style.direction === "rtl";
    return { color: rtl ? style.borderLeftColor : style.borderRightColor, style: rtl ? style.borderLeftStyle : style.borderRightStyle };
  });
  const neutral = await edge();
  expect(neutral.color).toBe("rgba(0, 0, 0, 0)");

  const start = Number(await grip.getAttribute("aria-valuenow"));
  const box = (await grip.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  expect(await edge()).toEqual(neutral);
  await page.mouse.down();
  await expect.poll(async () => (await edge()).color).not.toBe(neutral.color);
  await page.mouse.move(x + 40, y, { steps: 4 });
  await expect.poll(async () => (await rail.boundingBox())?.width).toBe(start + 40);
  await page.screenshot({ path: info.outputPath("project-rail-dragging.png") });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(grip).toHaveAttribute("aria-valuenow", String(start));
  await expect.poll(async () => (await edge()).color).toBe(neutral.color);

  // Keyboard focus dashes the edge, like the Timeline's top edge.
  await grip.focus();
  await page.keyboard.press("ArrowRight");
  await expect(grip).toHaveAttribute("aria-valuenow", String(start + 16));
  await expect.poll(async () => (await edge()).style).toBe("dashed");
  await grip.press("Enter");
  await expect(grip).toHaveAttribute("aria-valuenow", String(start));
});
