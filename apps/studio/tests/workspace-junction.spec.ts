import { expect, test, type Page, type Locator } from "@playwright/test";

const widthKey = "motionwright.assistant.width";

async function storedSizes(page: Page) {
  return page.evaluate(key => ({
    width: localStorage.getItem(key),
    timeline: Object.entries(sessionStorage).find(([entry]) => entry.startsWith("motionwright.timeline-view.v1:"))?.[1],
  }), widthKey);
}

async function center(control: Locator) {
  const box = (await control.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test("the panel junction resizes both axes and colors only the joined edges while dragging", async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const shell = page.locator(".app-shell");
  const corner = page.getByRole("button", { name: "Resize Program, Timeline and Assistant", exact: true });
  const assistant = page.getByRole("separator", { name: "Resize Assistant", exact: true });
  const timeline = page.getByRole("separator", { name: "Resize timeline", exact: true });
  const panel = page.getByRole("region", { name: "Timeline", exact: true });
  const width = async () => Number(await assistant.getAttribute("aria-valuenow"));
  const height = async () => Number(await timeline.getAttribute("aria-valuenow"));
  const edges = () => shell.evaluate(s => {
    const t = getComputedStyle(s.querySelector("#studio-timeline")!);
    const a = getComputedStyle(s.querySelector(".workspace-inspector")!);
    return [t.borderTopColor, s.getAttribute("data-assistant-placement") === "left" ? a.borderRightColor : a.borderLeftColor];
  });

  await page.getByRole("button", { name: "Assistant", exact: true }).press("Enter");
  await expect(corner).toBeVisible();
  await expect(corner).not.toHaveAttribute("title");
  const dock = page.getByRole("complementary", { name: "Assistant", exact: true });
  const note = dock.getByLabel("Editing instruction", { exact: true });
  const revision = await page.locator(".revision-chip").first().innerText();
  const clock = panel.locator(".timeline-header .timecode");
  const startTime = await clock.innerText();
  await note.fill("Keep this draft when resizing.");
  const origin = { width: await width(), height: await height(), stored: await storedSizes(page) };
  const neutral = await edges();
  const point = await center(corner);
  await page.mouse.move(point.x, point.y);
  expect(await edges()).toEqual(neutral);
  expect(await corner.evaluate(node => getComputedStyle(node).cursor)).toBe("move");
  expect(await corner.evaluate(node => getComputedStyle(node).outlineStyle)).toBe("none");
  await page.mouse.down();
  await expect.poll(edges).not.toContain(neutral[0]);
  expect((await edges())[1]).not.toBe(neutral[1]);
  await page.mouse.move(point.x + 32, point.y - 48, { steps: 5 });
  await expect(assistant).toHaveAttribute("aria-valuenow", String(origin.width + 32));
  await expect(timeline).toHaveAttribute("aria-valuenow", String(origin.height + 48));
  expect(await storedSizes(page)).toEqual(origin.stored);
  await page.screenshot({ path: info.outputPath("joined-panel-borders.png") });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(assistant).toHaveAttribute("aria-valuenow", String(origin.width));
  await expect(timeline).toHaveAttribute("aria-valuenow", String(origin.height));
  expect(await storedSizes(page)).toEqual(origin.stored);
  await expect.poll(edges).toEqual(neutral);
  await expect(corner).toBeFocused();

  const vertical = (await assistant.boundingBox())!;
  const edgeX = vertical.x + vertical.width / 2;
  const edgeY = vertical.y + vertical.height / 4;
  await page.mouse.move(edgeX, edgeY);
  await page.mouse.down();
  await expect.poll(async () => (await edges())[1]).not.toBe(neutral[1]);
  expect((await edges())[0]).toBe(neutral[0]);
  await page.mouse.move(edgeX + 24, edgeY, { steps: 4 });
  await expect(assistant).toHaveAttribute("aria-valuenow", String(origin.width + 24));
  expect(await storedSizes(page)).toEqual(origin.stored);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(assistant).toHaveAttribute("aria-valuenow", String(origin.width));
  await expect.poll(edges).toEqual(neutral);

  const offCenter = (await timeline.boundingBox())!;
  const x = offCenter.x + offCenter.width * .25, y = offCenter.y + offCenter.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await expect.poll(async () => (await edges())[0]).not.toBe(neutral[0]);
  expect((await edges())[1]).toBe(neutral[1]);
  await page.mouse.move(x, y - 24, { steps: 4 });
  await expect(timeline).toHaveAttribute("aria-valuenow", String(origin.height + 24));
  expect(await storedSizes(page)).toEqual(origin.stored);
  await page.mouse.up();
  await expect.poll(edges).toEqual(neutral);
  expect(await height()).toBe(origin.height + 24);

  const position = page.getByRole("button", { name: "Assistant position", exact: true });
  await position.press("Enter");
  await page.getByRole("button", { name: "Dock right", exact: true }).press("Enter");
  await expect(shell).toHaveAttribute("data-assistant-placement", "right");
  await expect(corner).toBeVisible();
  const right = await center(corner);
  const rightBefore = await width();
  await page.mouse.move(right.x, right.y);
  await page.mouse.down();
  await page.mouse.move(right.x - 24, right.y - 16, { steps: 4 });
  await page.mouse.up();
  await expect(assistant).toHaveAttribute("aria-valuenow", String(rightBefore + 24));
  const savedHeight = origin.height + 40;
  await expect(timeline).toHaveAttribute("aria-valuenow", String(savedHeight));
  await expect(note).toHaveValue("Keep this draft when resizing.");
  await expect(clock).toHaveText(startTime);
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);

  await page.reload();
  await page.getByRole("button", { name: "Assistant", exact: true }).press("Enter");
  await expect(shell).toHaveAttribute("data-assistant-placement", "right");
  await expect(assistant).toHaveAttribute("aria-valuenow", String(rightBefore + 24));
  await expect(timeline).toHaveAttribute("aria-valuenow", String(savedHeight));
  await corner.press("ArrowUp");
  await expect(timeline).toHaveAttribute("aria-valuenow", String(savedHeight + 16));
  await corner.press("Enter");
  await expect.poll(async () => {
    const preferences = await storedSizes(page);
    return { width: preferences.width, timelineHeight: JSON.parse(preferences.timeline ?? "{}").height };
  }).toEqual({ width: null, timelineHeight: undefined });
  await panel.getByRole("button", { name: "Hide timeline", exact: true }).press("Enter");
  await expect(corner).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(corner).toHaveCount(0);
});

test("joined edges survive forced colors and show keyboard focus without an extra outline", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await page.goto("/");
  const shell = page.locator(".app-shell");
  await page.getByRole("button", { name: "Assistant", exact: true }).press("Enter");
  const corner = page.getByRole("button", { name: "Resize Program, Timeline and Assistant", exact: true });
  await expect(corner).toBeVisible();
  await corner.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(corner).toBeFocused();
  const edges = () => shell.evaluate(s => {
    const t = getComputedStyle(s.querySelector("#studio-timeline")!);
    const a = getComputedStyle(s.querySelector(".workspace-inspector")!);
    return { horizontal: t.borderTopColor, vertical: a.borderRightColor, focusStyle: t.borderTopStyle };
  });
  const before = await edges();
  expect(before.focusStyle).toBe("dashed");
  const point = await center(corner);
  await page.mouse.move(point.x, point.y);
  expect(await edges()).toEqual(before);
  await page.mouse.down();
  await expect.poll(async () => (await edges()).horizontal).not.toBe(before.horizontal);
  expect((await edges()).vertical).not.toBe(before.vertical);
  await page.mouse.up();
  await expect.poll(async () => (await edges()).horizontal).toBe(before.horizontal);
  expect((await edges()).vertical).toBe(before.vertical);
});
