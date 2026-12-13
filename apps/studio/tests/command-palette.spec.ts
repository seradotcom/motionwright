import { openDeliveryProfilePicker } from "./support/deliveryProfileActions";
import { expect, test, type Page, type TestInfo } from "@playwright/test";

test("palette navigates workspaces without mutating the shared project", async ({ page }, info) => {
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
  const inspector = page.getByRole("complementary", { name: "Scene details" });
  await expect(inspector).toBeHidden();
  await page.getByRole("button", { name: "Show scene details" }).click({ timeout: 5000 });
  await expect(inspector).toBeVisible();
  const inspectorBounds = (await inspector.boundingBox())!;
  expect(inspectorBounds.x).toBeGreaterThanOrEqual(0);
  expect(inspectorBounds.x + inspectorBounds.width).toBeLessThanOrEqual(1180);
  await page.getByRole("button", { name: "Hide scene details" }).click();
  await expect(inspector).toBeHidden();
  await expect(page.locator(".revision-chip")).toHaveText(revision);
  await test.step("Open existing editor controls from command search", () => verifyEditorCommands(page, info));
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
  await page.locator(".project-rail .tree-row").last().press("Enter");
  const revision = await page.locator(".revision-chip").innerText();
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ forcedColors: "active" });
  await expect(page.getByRole("button", { name: "Open command palette" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open command palette" })).toBeEnabled();
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  const search = dialog.getByRole("combobox", { name: "Search editor commands" });
  const shortcuts = dialog.getByRole("button", { name: "Keyboard shortcuts" });
  const close = dialog.getByRole("button", { name: "Close command palette" });
  await expect(search).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(shortcuts).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(shortcuts).toBeFocused();
  await shortcuts.press("Enter");
  const guide = dialog.getByRole("region", { name: "Keyboard shortcut reference" });
  await expect(guide).toContainText("Space");
  await expect(guide).toBeFocused();
  await dialog.getByRole("button", { name: "Back to commands" }).press("Enter");
  await expect(search).toBeFocused();
  await expect(dialog.locator(".command-palette-search")).toHaveCSS("outline-width", "2px");
  const selected = await search.getAttribute("aria-activedescendant");
  await search.dispatchEvent("keydown", { key: "ArrowDown", isComposing: true, bubbles: true, cancelable: true });
  await expect(search).toHaveAttribute("aria-activedescendant", selected!);
  await search.dispatchEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true, cancelable: true });
  await search.dispatchEvent("keydown", { key: "k", ctrlKey: true, keyCode: 229, bubbles: true, cancelable: true });
  await expect(search).toBeFocused();
  await search.fill("Change files");
  const unavailable = dialog.getByRole("option", { name: /^Change files/ });
  await expect(unavailable).toBeDisabled();
  await expect(unavailable).toContainText("Select a scene with objects to open change files");
  await expect(search).not.toHaveAttribute("aria-activedescendant", /.+/);
  await search.press("Enter");
  await expect(search).toBeFocused();
  await expect(page.locator(".revision-chip")).toHaveText(revision);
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
  await page.setViewportSize({ width: 390, height: 700 });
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
  await search.fill("");
  await search.press("ArrowUp");
  await expect(options.last()).toHaveAttribute("aria-selected", "true");
  await expect(options.last()).toBeInViewport({ ratio: 1 });
  await expect(search).toBeFocused();
});

test("palette footer and help stay reachable at desktop and compact viewport heights", async ({ page }) => {
  for (const viewport of [{ width: 1440, height: 940 }, { width: 390, height: 700 }, { width: 320, height: 568 }]) {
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
    const search = dialog.getByRole("combobox", { name: "Search editor commands", exact: true });
    await search.fill("Find in project");
    await expect(dialog.getByRole("option")).toHaveCount(1);
    const compact = (await dialog.boundingBox())!;
    expect(compact.height).toBeLessThan(rect!.height - 64);
    expect(compact.y).toBe(rect!.y);
    await guide.click();
    await expect(dialog.getByLabel("Keyboard shortcut reference")).toContainText("Esc");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
});

async function verifyEditorCommands(page: Page, info: TestInfo) {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto("/");
  const launcher = page.getByRole("button", { name: "Open command palette", exact: true });
  const search = page.getByRole("combobox", { name: "Search editor commands", exact: true });
  const revision = await page.locator(".revision-chip").innerText();
  const openCommand = async (name: string, shortcut = false) => {
    if (shortcut) await page.keyboard.press("Control+k");
    else await launcher.press("Enter");
    await search.fill(name);
    await expect(page.getByRole("option", { name: new RegExp("^" + name) })).toBeVisible();
    await search.press("Enter");
    await expect(search).toHaveCount(0);
  };

  await openCommand("Find in project");
  const projectSearch = page.getByRole("searchbox", { name: "Find in project", exact: true });
  await expect(projectSearch).toBeFocused();
  await projectSearch.fill("existing search");
  await page.getByRole("button", { name: "Collapse project rail", exact: true }).press("Enter");
  await openCommand("Find in project");
  await expect(projectSearch).toBeFocused();
  await expect(projectSearch).toHaveValue("existing search");
  await projectSearch.press("Escape");
  await page.getByRole("button", { name: "Collapse project rail", exact: true }).press("Enter");

  await openCommand("Add scene");
  const newScene = page.getByRole("textbox", { name: "New scene name", exact: true });
  await expect(newScene).toBeFocused();
  await newScene.press("Escape");
  await expect(launcher).toBeFocused();
  await expect(page.getByRole("button", { name: "Open project rail", exact: true })).toBeVisible();

  await openCommand("Change files");
  const changeFiles = page.getByRole("dialog", { name: "Change files", exact: true });
  await expect(changeFiles.getByRole("heading", { name: "Change files", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(changeFiles).toHaveCount(0);
  await expect(launcher).toBeFocused();

  await openCommand("Go to timecode");
  const timecode = page.getByRole("textbox", { name: "Go to timecode", exact: true });
  await expect(timecode).toBeFocused();
  expect(await timecode.evaluate((input: HTMLInputElement) => input.selectionEnd)).toBe((await timecode.inputValue()).length);
  await timecode.fill("2.5s");
  await timecode.press("Enter");
  const clock = page.getByRole("button", { name: "Go to timecode", exact: true });
  const current = await clock.innerText();
  const timebase = page.getByLabel("Editor preview timebase", { exact: true });
  const previewProfile = await timebase.inputValue();
  await openCommand("Go to Deliver");
  await expect(page.getByRole("heading", { name: "Deliver", exact: true })).toBeFocused();
  const profiles = page.getByRole("list", { name: "Delivery profile index" });
  const verticalProfile = profiles.getByRole("button", { name: /^Vertical 9:16/ });
  await openDeliveryProfilePicker(page);
  const vertical = await verticalProfile.getAttribute("data-profile-id");
  await verticalProfile.press("Enter");
  await expect(page.locator(".delivery-profile-index button[aria-pressed=true]")).toHaveAttribute("data-profile-id", vertical!);
  expect(vertical).toBeTruthy();
  expect(vertical).not.toBe(previewProfile);
  await page.getByRole("button", { name: "Timeline", exact: true }).press("Enter");
  await expect(timebase).toHaveValue(previewProfile);

  await openCommand("Prepare render");
  const render = page.getByRole("heading", { name: "Render the cut", exact: true });
  await expect(render).toBeFocused();
  await expect(render).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".delivery-profile-index button[aria-pressed=true]"))
    .toHaveAttribute("data-profile-id", vertical!);
  await page.getByRole("button", { name: "Show timeline", exact: true }).press("Enter");
  await expect(clock).toHaveText(current);

  await page.getByRole("button", { name: "Brief", exact: true }).press("Enter");
  const title = page.getByRole("textbox", { name: "Project title", exact: true });
  await title.focus();
  await openCommand("Open appearance settings", true);
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(settings.getByRole("group", { name: "Appearance", exact: true }).getByRole("radio", { checked: true })).toBeFocused();
  await page.screenshot({ path: info.outputPath("palette-appearance-390.png") });
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  await expect(title).toBeFocused();
  const showTimeline = page.getByRole("button", { name: "Show timeline", exact: true });
  if (await showTimeline.isVisible()) await showTimeline.press("Enter");
  await expect(clock).toHaveText(current);
  await expect(page.locator(".revision-chip")).toHaveText(revision);
}
