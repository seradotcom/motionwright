import { expect, test } from "@playwright/test";

test("Studio help uses the same tooltip with the pointer, keyboard and top layers", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const tip = page.locator(".studio-control-tooltip");
  const program = page.getByRole("region", { name: "Program preview", exact: true });
  const files = program.getByRole("button", { name: "Change files", exact: true });
  await files.hover();
  await page.mouse.move(0, 0);
  await files.hover();
  await expect(tip).toHaveText("Change files");
  await expect(files).not.toHaveAttribute("title");
  await tip.hover();
  await expect(tip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);

  const clock = page.getByRole("button", { name: "Go to timecode", exact: true });
  await expect(clock).toHaveAccessibleDescription(/^\d{2}:\d{2}:\d{2}$/);
  await clock.hover();
  await expect(tip).toHaveText("Go to timecodeG");
  await expect(tip.locator("kbd")).toHaveText("G");
  await page.mouse.move(0, 0);
  await page.keyboard.press("Tab");
  await clock.focus();
  await expect(clock).toBeFocused();
  await expect(tip).toHaveText("Go to timecodeG");
  await page.keyboard.press("Escape");
  await expect(clock).toBeFocused();
  await expect(tip).toHaveCount(0);

  await files.click();
  const dialog = page.getByRole("dialog", { name: "Change files", exact: true });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  const options = page.getByRole("button", { name: "Options", exact: true });
  await options.hover();
  const description = page.getByRole("tooltip");
  await expect(description).toHaveText("Semwright Product Film");
  await expect(options).toHaveAccessibleDescription("Semwright Product Film");
  await page.mouse.move(0, 0);
  await expect(options).not.toHaveAttribute("aria-describedby");
  await options.click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(settings).toBeVisible();
  await settings.getByRole("button", { name: "Close settings", exact: true }).hover();
  await expect(settings.locator(".studio-control-tooltip")).toHaveText("Close settings");
  const closeSettings = settings.getByRole("button", { name: "Close settings", exact: true });
  await page.mouse.move(0, 0);
  await page.keyboard.press("Tab");
  await closeSettings.focus();
  await expect(settings.locator(".studio-control-tooltip")).toHaveText("Close settings");
  await expect(settings.locator(".studio-control-tooltip")).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
  await expect(closeSettings).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);

  const fullScreen = program.getByRole("button", { name: "Full screen Program", exact: true });
  await fullScreen.click();
  const fullScreenSurface = page.locator(":fullscreen");
  await expect(fullScreenSurface).toHaveCount(1);
  const annotate = fullScreenSurface.getByRole("button", { name: "Comment on frame", exact: true });
  await annotate.hover();
  await expect(fullScreenSurface.locator(".studio-control-tooltip")).toHaveText("Comment on frame");
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
});

test("Studio tooltip fits compact Program without bringing back native control hints", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await page.goto("/");
  const tools = page.getByRole("button", { name: "Frame annotation tools", exact: true });
  await tools.hover();
  const tip = page.locator(".studio-control-tooltip");
  await expect(tip).toHaveText("Frame annotation tools");
  await expect(tip).toBeInViewport({ ratio: 1 });
  const navigation = page.getByRole("navigation", { name: "Workspace tools", exact: true });
  // The fourth rail tool, so it stays clear of Activity at this width.
  const storyboard = navigation.getByRole("button", { name: "Storyboard", exact: true });
  const bounds = (await storyboard.boundingBox())!;
  const pointerX = bounds.x + bounds.width - 8;
  await page.mouse.move(pointerX, bounds.y + bounds.height / 2);
  await expect(tip).toHaveText("Storyboard");
  await expect(tip).toBeInViewport({ ratio: 1 });
  expect((await tip.boundingBox())!.x).toBeGreaterThan(pointerX);
  await expect(page.locator("button[title], input[title], select[title], summary[title], [role=separator][title]")).toHaveCount(0);
});
