import { expect, test, type Page } from "@playwright/test";

const call = (page: Page, name: "set" | "calls" | "read", value?: unknown) => page.evaluate(([name, value]) =>
  (window as unknown as { fixture: Record<string, (value: unknown) => unknown> }).fixture[name as string](value), [name, value] as const);
const open = (page: Page, phase = "missing") => page.goto("/tests/fixtures/engine-setup.html?phase=" + phase);

test("the first time, it downloads by itself and lets the person in meanwhile", async ({ page }) => {
  await open(page);
  await expect(page.getByRole("heading", { name: "Getting Motionwright ready" })).toBeVisible();
  await call(page, "set", { done: 114_000_000 });
  await expect(page.getByText("114 of 228 MB")).toBeVisible();
  await expect(page.getByText("45%")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Studio" })).toHaveCount(0);

  await page.getByRole("button", { name: "Start working" }).click();
  await expect(page.getByRole("heading", { name: "Studio" })).toBeVisible();
  await page.getByLabel("Draft").fill("My film");
  const card = page.getByRole("complementary", { name: "Video setup" });
  await expect(card).toContainText("Getting ready to make videos");
  await call(page, "set", { phase: "ready", stage: null });
  await expect(card).toContainText("You can make videos now");
  await expect(page.getByLabel("Draft")).toHaveValue("My film");
  await expect(card).toHaveCount(0, { timeout: 10_000 });

  // The next time it opens straight into the Studio, also during an update.
  await open(page);
  await expect(page.getByRole("heading", { name: "Studio" })).toBeVisible();
  await expect(card).toContainText("Getting ready to make videos");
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

test("files that go missing later never close the open Studio", async ({ page }) => {
  await open(page, "ready");
  await page.getByLabel("Draft").fill("My film");
  const card = page.getByRole("complementary", { name: "Video setup" });
  await expect(card).toHaveCount(0);
  await call(page, "set", { phase: "missing" });
  await call(page, "read");
  await expect(card).toContainText("Getting ready to make videos");
  await expect(page.getByLabel("Draft")).toHaveValue("My film");
});

test("a copy without an engine just opens", async ({ page }) => {
  await open(page, "unavailable");
  await expect(page.getByRole("heading", { name: "Studio" })).toBeVisible();
  expect(await call(page, "calls")).not.toContain("prepare_scene_engine");
});
