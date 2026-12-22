import { expect, test, type Page } from "@playwright/test";

// Beats are edited in place on the timeline: a drag saves at once, nothing opens,
// and Ctrl+Z / Ctrl+Shift+Z step through what was done.
const beat = (page: Page) => page.locator(".timeline-beat").nth(1);
const left = async (page: Page) => Math.round((await beat(page).boundingBox())!.x);
const notice = (page: Page) => page.locator(".timeline-view-warning");

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/");
  await page.keyboard.press("2");
  await expect(beat(page)).toBeVisible();
});

test("dragging a beat saves in place and undo and redo step through it", async ({ page }) => {
  const before = await left(page);
  const box = (await beat(page).boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => left(page)).toBeGreaterThan(before + 40);
  const moved = await left(page);
  await expect(page.getByRole("heading", { name: "Edit scene beat timing" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Back to selected item" })).toHaveCount(0);

  await page.keyboard.press("Control+z");
  await expect.poll(() => left(page)).toBe(before);
  await expect(notice(page)).toHaveText(/Undid: Move/);
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(() => left(page)).toBe(moved);
  await expect(notice(page)).toHaveText(/Redid: Move/);
});

test("S splits the beat under the playhead and the context menu offers the edits", async ({ page }) => {
  const box = (await beat(page).boundingBox())!;
  const ruler = (await page.locator(".ruler").first().boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, ruler.y + ruler.height / 2);
  await page.keyboard.press("s");
  await expect(page.locator(".timeline-beat")).toHaveCount(5);
  await page.keyboard.press("Control+z");
  await expect(page.locator(".timeline-beat")).toHaveCount(4);

  await beat(page).click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Beat timing" });
  for (const item of ["Split at playhead", "Copy", "Paste at playhead", "Delete beat", "Edit timing in Storyboard"])
    await expect(menu.getByRole("menuitem", { name: item })).toBeVisible();
  await menu.getByRole("menuitem", { name: "Delete beat" }).click();
  await expect(page.locator(".timeline-beat")).toHaveCount(3);
  await page.keyboard.press("Control+z");
  await expect(page.locator(".timeline-beat")).toHaveCount(4);
});

test("a beat's end edge drags to a new length", async ({ page }) => {
  const box = (await beat(page).boundingBox())!;
  await page.mouse.move(box.x + box.width - 3, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 60, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await beat(page).boundingBox())!.width).toBeGreaterThan(box.width + 30);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => Math.round((await beat(page).boundingBox())!.width)).toBe(Math.round(box.width));
});

test("undo still works, and says so, where the timeline is closed", async ({ page }) => {
  await beat(page).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete beat" }).click();
  await expect(page.locator(".timeline-beat")).toHaveCount(3);
  await page.keyboard.press("3");
  await expect(page.locator("#studio-timeline")).toBeHidden();
  await page.keyboard.press("Control+z");
  await expect(page.locator(".undo-notice")).toHaveText(/Undid: Delete/);
  await page.keyboard.press("2");
  await expect(page.locator(".timeline-beat")).toHaveCount(4);
});
