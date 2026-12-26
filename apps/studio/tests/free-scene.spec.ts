import { expect, test, type Page } from "@playwright/test";
import { serveScenes } from "./scenePages";

type Adjustment = { property: string; value: unknown; label: string };
type Free = { current: { number: number; author: string; note: string }; adjustments?: Adjustment[]; values?: Record<string, unknown> };
type FreeSceneFixture = { free(): Free };
const read = (page: Page) => page.evaluate(() => (window as unknown as { freeScene: FreeSceneFixture }).freeScene.free());
const adjusted = async (page: Page, property: string) => (await read(page)).adjustments?.find(item => item.property === property)?.value;

async function open(page: Page) {
  await serveScenes(page);
  await page.goto("/tests/fixtures/free-scene.html");
  await expect(page.locator(".scene-frame[data-shown]")).toHaveCount(1);
  return page.getByTestId("picture");
}
const picture = (page: Page) => page.frameLocator("[data-testid=picture] .scene-frame[data-shown]");

test("an element is chosen, moved and put back on the picture", async ({ page }) => {
  const stage = await open(page);
  await expect(picture(page).locator("#title")).toHaveText("Hello");
  await stage.click({ position: { x: 560, y: 340 } });
  await expect(page.getByLabel("Selected", { exact: true })).toHaveValue(/#card/);

  const box = (await stage.boundingBox())!;
  await page.mouse.move(box.x + 560, box.y + 340);
  await page.mouse.down();
  await page.mouse.move(box.x + 600, box.y + 360, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => adjusted(page, "x")).toBe(80);
  expect(await adjusted(page, "y")).toBe(40);
  await expect.poll(async () => (await picture(page).locator("#card").boundingBox())!.x - box.x).toBeCloseTo(520, 0);
  await expect(page.getByLabel("Move across")).toHaveValue("80");

  // Its own animation goes on under the change.
  await page.getByRole("button", { name: "Go to 2 seconds" }).click();
  await expect.poll(async () => (await picture(page).locator("#card").boundingBox())!.x - box.x).toBeCloseTo(570, 0);

  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(async () => (await read(page)).adjustments).toEqual([]);
  await expect.poll(async () => (await picture(page).locator("#card").boundingBox())!.x - box.x).toBeCloseTo(530, 0);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect.poll(() => adjusted(page, "x")).toBe(80);
});

test("the panel changes words, size and controls, and resets one of them", async ({ page }) => {
  const stage = await open(page);
  await page.getByLabel("Headline").fill("Welcome");
  await page.getByLabel("Headline").blur();
  await expect(picture(page).locator("#title")).toHaveText("Welcome");

  await stage.click({ position: { x: 120, y: 130 } });
  await page.getByLabel("Text", { exact: true }).fill("Hand written");
  await page.getByLabel("Text", { exact: true }).blur();
  await expect(picture(page).locator("#title")).toHaveText("Hand written");
  await page.getByLabel("Size", { exact: true }).fill("60");
  await page.getByLabel("Size", { exact: true }).press("Enter");
  await expect(picture(page).locator("#title")).toHaveCSS("font-size", "60px");
  await expect.poll(() => adjusted(page, "font_size")).toBe(60);
  await page.getByRole("button", { name: "Reset size" }).click();
  await expect(picture(page).locator("#title")).toHaveCSS("font-size", "120px");
  await expect(picture(page).locator("#title")).toHaveText("Hand written");
  expect(await adjusted(page, "text")).toBe("Hand written");
});

test("code is tried before saving, and an earlier version comes back", async ({ page }) => {
  const stage = await open(page);
  await stage.click({ position: { x: 560, y: 340 } });
  await page.getByLabel("Move across").fill("50");
  await page.getByLabel("Move across").press("Enter");
  await page.getByRole("button", { name: "Edit code" }).click();
  const dialog = page.getByRole("dialog"), code = dialog.getByLabel("Code of index.html");
  await code.fill((await code.inputValue()).replace("rgb(30, 144, 255)", "rgb(200, 0, 0)"));
  const result = dialog.frameLocator(".scene-frame[data-shown]");
  await expect(result.locator("#card")).toHaveCSS("background-color", "rgb(200, 0, 0)");
  expect((await read(page)).current.number).toBe(1);
  await dialog.getByLabel("What changed").fill("Red card");
  await dialog.getByRole("button", { name: "Save version" }).click();
  await expect.poll(async () => (await read(page)).current).toMatchObject({ number: 2, author: "person", note: "Red card" });
  // What was moved by hand stays where it was put.
  expect(await adjusted(page, "x")).toBe(50);

  await dialog.getByRole("button", { name: "Versions" }).click();
  await expect(dialog.locator(".scene-frame[data-shown]")).toHaveCount(2);
  await dialog.getByRole("button", { name: "Bring back version 1" }).click();
  await expect.poll(async () => (await read(page)).current).toMatchObject({ number: 3, note: "Opening title" });
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(picture(page).locator("#card")).toHaveCSS("background-color", "rgb(30, 144, 255)");
});

test("a scene cannot reach the app around it", async ({ page }) => {
  await open(page);
  const frame = page.locator(".scene-frame[data-shown]");
  await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
  const reached = await picture(page).locator("body").evaluate(() => {
    try { return Boolean(window.parent.document); } catch { return window.origin; }
  });
  expect(reached).toBe("null");
});
