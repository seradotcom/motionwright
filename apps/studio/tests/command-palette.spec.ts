import { expect, test } from "@playwright/test";

test("palette navigates workspaces without mutating the shared project", async ({ page }) => {
  await page.goto("/");
  const revision = await page.locator(".revision-chip").innerText();
  const projectSearch = page.getByRole("searchbox", { name: "Find in project" });
  const sceneRows = page.locator(".project-rail .tree-row");
  const before = await sceneRows.count();
  expect(before).toBeGreaterThan(1);
  const firstRow = sceneRows.first();
  const firstThumbnail = firstRow.locator(".scene-thumbnail-image");
  await expect(firstThumbnail.locator("text")).toHaveText("AI agents can reason.");
  await expect(firstRow).toHaveAttribute("aria-pressed", "true");
  const unsupported = sceneRows.nth(1).locator(".scene-thumbnail");
  await expect(unsupported.locator(".scene-thumbnail-image")).toHaveCount(0);
  await expect(unsupported.locator(".scene-thumbnail-placeholder")).toBeVisible();
  await sceneRows.nth(1).press("Enter");
  await expect(sceneRows.nth(1)).toHaveAttribute("aria-pressed", "true");
  await firstRow.press("Enter");
  await expect(firstRow).toHaveAttribute("aria-pressed", "true");
  const firstScene = await firstRow.locator(".tree-name").innerText();
  await projectSearch.fill(firstScene);
  await expect(sceneRows).toHaveCount(1);
  await expect(sceneRows.first()).toContainText(firstScene);
  await projectSearch.fill("missing-project-entry-987");
  await expect(page.getByText("No matching project items.")).toBeVisible();
  await projectSearch.press("Escape");
  await expect(sceneRows).toHaveCount(before);
  await page.getByRole("button", { name: "Open command palette" }).click();
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  const search = dialog.getByRole("combobox", { name: "Search editor commands" });
  await expect(search).toBeFocused();
  await search.fill("deliver");
  await expect(dialog.getByRole("option", { name: /Go to Deliver/ })).toBeVisible();
  await search.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Deliver", exact: true })).toHaveClass(/active/);
  await expect(page.locator(".revision-chip")).toHaveText(revision);

  await page.setViewportSize({ width: 1180, height: 780 });
  const inspector = page.getByRole("complementary", { name: "Scene inspector" });
  await expect(inspector).toBeHidden();
  await page.getByRole("button", { name: "Show inspector" }).click({ timeout: 5000 });
  await expect(inspector).toBeVisible();
  const inspectorBounds = (await inspector.boundingBox())!;
  expect(inspectorBounds.x).toBeGreaterThanOrEqual(0);
  expect(inspectorBounds.x + inspectorBounds.width).toBeLessThanOrEqual(1180);
  await page.getByRole("button", { name: "Hide inspector" }).click();
  await expect(inspector).toBeHidden();
  await expect(page.locator(".revision-chip")).toHaveText(revision);
});

test("global shortcut works in focused fields, and Escape restores focus", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Brief", exact: true }).click();
  const title = page.getByLabel("Project title");
  await title.focus();
  const initial = await title.inputValue();
  const revision = await page.locator(".revision-chip").innerText();
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog", { name: "Command palette" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(title).toBeFocused();
  await page.keyboard.type("x");
  await expect(title).toHaveValue(initial + "x");
  await expect(page.locator(".revision-chip")).toHaveText(revision);
});

test("palette consumes transport keys and executes exactly one frame-step action", async ({ page }) => {
  await page.goto("/");
  const clock = page.locator(".timeline-header .timecode");
  const original = await clock.innerText();
  const revision = await page.locator(".revision-chip").innerText();
  await page.keyboard.press("Control+Shift+p");
  const search = page.getByRole("combobox", { name: "Search editor commands" });
  await search.fill("step forward");
  await expect(page.getByRole("option", { name: /Step forward one frame/ })).toBeVisible();
  await search.press("ArrowRight");
  await expect(clock).toHaveText(original);
  await search.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(clock).not.toHaveText(original);
  await expect(page.locator(".revision-chip")).toHaveText(revision);
});

test("keyboard guide, zero results, focus trap, and reopen keep the palette usable", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Open command palette" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open command palette" })).toBeEnabled();
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  await dialog.getByRole("button", { name: "Keyboard shortcuts" }).click();
  await expect(dialog.getByLabel("Keyboard shortcut reference")).toContainText("Space");
  await dialog.getByRole("button", { name: "Back to commands" }).click();
  const search = dialog.getByRole("combobox", { name: "Search editor commands" });
  await expect(search).toBeFocused();
  await search.fill("not-a-real-workspace");
  await expect(dialog.getByText("No matching command")).toBeVisible();
  await search.press("Enter");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("combobox", { name: "Search editor commands" })).toHaveValue("");
  await page.keyboard.press("Escape");
});

test("palette view actions can toggle light theme without a content edit", async ({ page }) => {
  await page.goto("/");
  const revision = await page.locator(".revision-chip").innerText();
  const previous = await page.locator("html").getAttribute("data-theme");
  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox", { name: "Search editor commands" });
  await search.fill("theme");
  await search.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-theme", previous === "dark" ? "light" : "dark");
  await expect(page.locator(".revision-chip")).toHaveText(revision);
});

test("keyboard selection follows visible grouped results rather than hidden search-score order", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Open command palette" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open command palette" })).toBeEnabled();
  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox", { name: "Search editor commands" });
  await search.fill("view");
  const options = page.getByRole("dialog").getByRole("option");
  expect(await options.count()).toBeGreaterThan(2);
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await search.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await search.press("ArrowUp");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
});

test("palette footer and help stay reachable at desktop and compact viewport heights", async ({ page }) => {
  for (const viewport of [{ width: 1440, height: 940 }, { width: 390, height: 700 }]) {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await page.getByRole("button", { name: "Open command palette", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Command palette" });
    await expect(dialog).toBeVisible();
    const guide = dialog.getByRole("button", { name: "Keyboard shortcuts" });
    await expect(guide).toBeInViewport();
    const rect = await dialog.boundingBox();
    expect(rect).not.toBeNull();
    expect(rect!.y + rect!.height).toBeLessThanOrEqual(viewport.height + 0.5);
    await guide.click();
    await expect(dialog.getByLabel("Keyboard shortcut reference")).toContainText("Esc");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
});
