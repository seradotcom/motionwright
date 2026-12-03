import { expect, test } from "@playwright/test";
test.beforeEach(async ({ page }) => {
  await page.goto("/tests/fixtures/blender-source-inspector.html");
  await page.getByLabel("Source capsule to save").selectOption("bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb");
});
const panelName = "Saved Blender source inspector";

test("Blender still recovery selects the dispatched intent after a permission decline", async ({ page }) => {
  await page.goto("/tests/fixtures/blender-source-inspector.html?lit-permission");
  const panel = page.getByRole("region", { name: "Blender illuminated still" });
  const prepare = panel.getByRole("button", { name: "Prepare Blender still", exact: true });
  const start = panel.getByRole("button", { name: "Render and save Blender still", exact: true });
  await panel.getByRole("button", { name: "Inspect saved Blender scene", exact: true }).click();
  await prepare.click();
  await start.click();
  await expect(panel.getByRole("alert")).toContainText("Owner declined this synthetic render permission.");
  const recover = panel.getByRole("button", { name: /Release unused preparation/ });
  await expect(recover).toHaveCount(1);
  expect(await page.evaluate(() => Object.keys(localStorage)
    .filter(key => key.startsWith("motionwright.blender-original.v1:")))).toHaveLength(1);
  await prepare.click();
  await expect(start).toBeEnabled();
  await recover.click();
  await expect(panel.getByText("Unused Blender preparation released.", { exact: true })).toBeVisible();
  await expect(recover).toHaveCount(0);
  await expect(start).toBeEnabled();
  await start.click();
  await expect(panel.getByRole("alert")).toContainText("The original Blender still is unconfirmed.");
  await page.evaluate(() => window.__BLENDER_SOURCE__.reopen());
  await panel.getByRole("button", { name: "Read original Blender result", exact: true }).click();
  await expect(panel.getByText("Original still: outcome unknown", { exact: true })).toBeVisible({ timeout: 3000 });
  await expect(panel.getByRole("region", { name: "Original still evidence", exact: true })).toHaveCount(0);
  await expect(panel.getByLabel("Original Blender operation").getByRole("option")).toHaveCount(1);
  const retained = await page.evaluate(() => Object.keys(localStorage)
    .filter(key => key.startsWith("motionwright.blender-original.v1:"))
    .map(key => JSON.parse(localStorage.getItem(key)!).state));
  expect(retained.sort()).toEqual(["prepared", "unconfirmed"]);
  const requests = await page.evaluate(() => window.__BLENDER_SOURCE__.requests());
  expect(requests.map(read => read.command)).toEqual([
    "native_blender_lit_source", "prepare_blender_lit_still", "issue_effect_grant",
    "prepare_blender_lit_still", "issue_effect_grant", "start_blender_lit_still", "read_original_blender_lit_still",
  ]);
});

test("Blender still recovery separates execution, file measurement and visual review", async ({ page }) => {
  await page.goto("/tests/fixtures/blender-source-inspector.html?lit-readback");
  const panel = page.getByRole("region", { name: "Blender illuminated still" });
  await panel.getByRole("button", { name: "Inspect saved Blender scene", exact: true }).click();
  const evidence = panel.getByRole("region", { name: "Original still evidence", exact: true });
  await expect(evidence.getByText("Blender completed the still render.", { exact: true })).toBeVisible();
  await expect(evidence.getByText("PNG header and file identity measured", { exact: false })).toContainText("1 × 1");
  await expect(evidence.getByText("Pending visual review.", { exact: true })).toBeVisible();
  await expect(panel.getByRole("link", { name: "Download displayed PNG" })).toHaveCount(0);

  await panel.getByRole("button", { name: "Preview saved Blender PNG", exact: true }).click();
  await expect(evidence.getByText("This preview decoded the retained PNG.", { exact: true })).toBeVisible();
  await expect(evidence.getByText("Pending visual review.", { exact: true })).toBeVisible();
  await expect(panel.getByRole("link", { name: "Download displayed PNG" })).toBeVisible();
  const commands = await page.evaluate(() => window.__BLENDER_SOURCE__.requests().map(row => row.command));
  expect(commands).toEqual(["native_blender_lit_source", "read_original_blender_lit_still", "preview_blender_lit_still"]);
});

test("saved recipe and UNKNOWN attempt are usable through the real native-source workbench", async ({ page }) => {
  const panel = page.getByRole("region", { name: panelName });
  const read = panel.getByRole("button", { name: "Read saved Blender source", exact: true });
  await read.click();
  await expect(read).toBeDisabled();
  await page.evaluate(() => window.__BLENDER_SOURCE__.source(1, "SAVED RECIPE"));
  await expect(panel).toContainText("SAVED RECIPE");
  await expect(panel).toContainText("Source bytes verified");
  await expect(panel).toContainText("Bezier auto clamped");
  await panel.getByLabel("Original request ID", { exact: true }).fill("original-product-1");
  await panel.getByLabel("Receipt ID (optional)", { exact: true }).fill("11111111-2222-4333-8444-555555555555");
  await panel.getByRole("button", { name: "Read original Blender attempt", exact: true }).click();
  await expect(panel.getByLabel("Verified saved Blender source", { exact: true })).toHaveCount(0);
  await page.evaluate(() => window.__BLENDER_SOURCE__.unknown(2));
  await expect(panel).toContainText("Original attempt outcome unknown");
  await expect(panel).toContainText("Reconcile this original attempt with its owner");
  await expect(panel).not.toContainText("Source bytes verified");
  const requests = await page.evaluate(() => window.__BLENDER_SOURCE__.requests());
  expect(requests.map(read => read.command)).toEqual(["native_blender_product_source", "native_blender_product_attempt"]);
  expect(requests[1].request).toMatchObject({ original_request_id: "original-product-1",
    receipt_id: "11111111-2222-4333-8444-555555555555",
    source: { revision: 4, capsule_id: "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb" } });
});

test("scrubs the saved Blender camera path at the original cut without dispatch", async ({ page }) => {
  const panel = page.getByRole("region", { name: panelName });
  const read = panel.getByRole("button", { name: "Read saved Blender source", exact: true });
  await read.click();
  await page.evaluate(() => window.__BLENDER_SOURCE__.source(1, "WRONG CUT", "wrong-cut"));
  await expect(panel.getByRole("alert")).toContainText("read-only contract");
  await expect(panel.getByRole("region", { name: "Authored camera path" })).toHaveCount(0);

  await read.click();
  await page.evaluate(() => window.__BLENDER_SOURCE__.source(2, "ARC THEN DOLLY", "camera"));
  const preview = panel.getByRole("region", { name: "Authored camera path" });
  const slider = preview.getByRole("slider", { name: "Camera preview frame" });
  const pose = preview.getByLabel("Authored camera position");
  await expect(slider).toHaveValue("0");
  await expect(preview).toContainText("Form · frame 0 · 0.000 s · 50 mm");
  await expect(pose).toHaveText("X 0.2200 m · Y -0.3000 m · Z 0.1900 m");
  await slider.fill("149");
  await expect(pose).toHaveText("X 0.2498 m · Y -0.2727 m · Z 0.1900 m");
  await slider.fill("599");
  await expect(preview).toContainText("Form · frame 599 · 19.967 s · 50 mm");
  await expect(pose).toHaveText("X 0.3262 m · Y -0.1789 m · Z 0.1900 m");
  await slider.press("ArrowRight");
  await expect(preview).toContainText("Surface · frame 600 · 20.000 s · 70 mm");
  await expect(pose).toHaveText("X 0.1400 m · Y -0.1800 m · Z 0.1450 m");
  await slider.press("End");
  await expect(pose).toHaveText("X 0.1232 m · Y -0.1598 m · Z 0.1366 m");
  expect(await page.evaluate(() => window.__BLENDER_SOURCE__.requests().map(row => row.command)))
    .toEqual(["native_blender_product_source", "native_blender_product_source"]);
  await page.evaluate(() => window.__BLENDER_SOURCE__.setRevision(5));
  await expect(preview).toHaveCount(0);
});

test("returning to a saved revision cannot inherit an obsolete read or its completion", async ({ page }) => {
  const panel = page.getByRole("region", { name: panelName });
  const read = panel.getByRole("button", { name: "Read saved Blender source", exact: true });
  await read.click();
  await page.evaluate(async () => {
    await window.__BLENDER_SOURCE__.setRevision(5);
    await window.__BLENDER_SOURCE__.setRevision(4);
  });
  await expect(read).toBeEnabled();
  await read.click();
  await page.evaluate(() => window.__BLENDER_SOURCE__.source(1, "OBSOLETE RECIPE"));
  await expect(panel).not.toContainText("OBSOLETE RECIPE");
  await expect(read).toBeDisabled();
  await page.evaluate(() => window.__BLENDER_SOURCE__.source(2, "CURRENT RECIPE"));
  await expect(panel).toContainText("CURRENT RECIPE");
  await expect(read).toBeEnabled();
});

test("switching capsules preserves authored input and discards an old read error", async ({ page }) => {
  const panel = page.getByRole("region", { name: panelName });
  await page.getByLabel("Source file path", { exact: true }).fill("E:\\SavedSources\\editable-product.blend");
  await panel.getByRole("button", { name: "Read saved Blender source", exact: true }).click();
  const selection = page.getByLabel("Source capsule to save");
  await selection.selectOption("new");
  await expect(panel).toHaveCount(0);
  await selection.selectOption("bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb");
  await page.evaluate(() => window.__BLENDER_SOURCE__.reject(1));
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await expect(page.getByLabel("Source file path", { exact: true })).toHaveValue("E:\\SavedSources\\editable-product.blend");
  await expect(panel.getByRole("button", { name: "Read saved Blender source", exact: true })).toBeEnabled();
});
