import { expect, test, type Page } from "@playwright/test";

const call = (page: Page, name: "set" | "calls" | "read", value?: unknown) => page.evaluate(([name, value]) =>
  (window as unknown as { fixture: Record<string, (value: unknown) => unknown> }).fixture[name as string](value), [name, value] as const);
const open = (page: Page, query = "first") => page.goto("/tests/fixtures/engine-setup.html?" + query);
const studio = (page: Page) => page.getByRole("heading", { name: "Studio" });
const downloads = (page: Page) => page.getByRole("button", { name: /Show downloads/ });
const card = (page: Page) => page.getByRole("complementary", { name: "Downloads" });

test.beforeEach(({ page }) => page.setViewportSize({ width: 480, height: 528 }));

test("the first time, it downloads by itself and lets the person in meanwhile", async ({ page }) => {
  await open(page);
  await expect(page.getByRole("heading", { name: "Getting Motionwright ready" })).toBeVisible();
  await call(page, "set", { done: 114_000_000 });
  await expect(page.getByText("114 of 228 MB")).toBeVisible();
  await expect(page.getByText("45%")).toBeVisible();
  await expect(studio(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Start working" }).click();
  await expect(studio(page)).toBeVisible();
  expect(await call(page, "calls")).toContain("first_window enter");
  await page.getByLabel("Draft").fill("My film");

  // It waits as a button, opens, and closes to the same button.
  await expect(downloads(page)).toContainText("Downloading 45%");
  await downloads(page).click();
  await expect(card(page)).toContainText("Make video");
  await expect(card(page)).toContainText("114 of 228 MB");
  await page.getByRole("button", { name: "Minimize downloads" }).click();
  await expect(card(page)).toHaveCount(0);
  await expect(downloads(page)).toBeFocused();

  await call(page, "set", { phase: "ready", stage: null });
  await expect(downloads(page)).toContainText("Ready");
  await expect(page.getByLabel("Draft")).toHaveValue("My film");
  await expect(downloads(page)).toHaveCount(0, { timeout: 10_000 });
});

test("when it finishes first, the logo closes and the Studio opens by itself", async ({ page }) => {
  await open(page);
  await call(page, "set", { phase: "ready", stage: null });
  await expect(page.getByRole("heading", { name: "Motionwright is ready" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start working" })).toHaveCount(0);
  await expect(studio(page)).toBeVisible({ timeout: 10_000 });
  expect((await call(page, "calls") as string[]).filter(one => one === "first_window enter")).toHaveLength(1);
  await expect(downloads(page)).toHaveCount(0);
});

test("the small window moves, minimizes and closes from its picture", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Minimize", exact: true }).click();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.locator(".first-picture").click({ position: { x: 60, y: 60 } });
  const calls = (await call(page, "calls") as string[]).filter(one => one.startsWith("first_window"));
  expect(calls).toEqual(["first_window minimize", "first_window close", "first_window move"]);
  // All of it fits in the window.
  expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([480, 528]);
});

test("a pause and a lost connection both go on from where they were", async ({ page }) => {
  await open(page);
  await call(page, "set", { done: 60_000_000 });
  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByText("Paused. It continues from where it stopped.")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("60 of 228 MB")).toBeVisible();
  await call(page, "set", { phase: "failed", problem: "The download could not continue. Check the connection and try again." });
  await expect(page.getByRole("alert")).toContainText("Check the connection");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("60 of 228 MB")).toBeVisible();
});

test("an update downloads from the button, and only a problem opens it", async ({ page }) => {
  await open(page, "phase=missing");
  await expect(studio(page)).toBeVisible();
  await expect(downloads(page)).toContainText("Downloading");
  await expect(card(page)).toHaveCount(0);
  await call(page, "set", { phase: "failed", problem: "The download could not continue. Check the connection and try again." });
  await expect(card(page).getByRole("alert")).toContainText("Check the connection");
  await page.getByRole("button", { name: "Minimize downloads" }).click();
  await expect(downloads(page)).toContainText("A download stopped");
  await downloads(page).click();
  await card(page).getByRole("button", { name: "Try again" }).click();
  await expect(card(page)).toContainText("0 of 228 MB");
  expect(await call(page, "calls")).not.toContain("first_window enter");
});

test("a rail of the app can hold the downloads instead of the corner", async ({ page }) => {
  await open(page, "phase=missing&rail");
  const inRail = page.getByRole("navigation", { name: "Rail" }).getByRole("button", { name: /Show downloads/ });
  await expect(downloads(page)).toHaveCount(1);
  await inRail.click();
  await expect(card(page)).toContainText("Make video");
  const [button, opened] = [(await inRail.boundingBox())!, (await card(page).boundingBox())!];
  expect(opened.x).toBeGreaterThan(button.x + button.width);
  expect(opened.y + opened.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  await page.keyboard.press("Escape");
  await expect(card(page)).toHaveCount(0);
  await expect(inRail).toBeFocused();
});

test("files that go missing later never close the open Studio", async ({ page }) => {
  await open(page, "phase=ready");
  await page.getByLabel("Draft").fill("My film");
  await expect(downloads(page)).toHaveCount(0);
  await call(page, "set", { phase: "missing" });
  await call(page, "read");
  await expect(downloads(page)).toContainText("Downloading");
  await expect(page.getByLabel("Draft")).toHaveValue("My film");
});

test("a copy without an engine just opens", async ({ page }) => {
  await open(page, "phase=unavailable");
  await expect(studio(page)).toBeVisible();
  expect(await call(page, "calls")).not.toContain("prepare_scene_engine");
});
