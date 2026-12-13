import { openPortableImport } from "./support/portableBundleActions";
import { openOtherFormats } from "./support/deliver";
import { openDeliveryProfileAction, openDeliveryProfileCustomization } from "./support/deliveryProfileActions";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { applyChange } from "../src/api";
import { setStudioAppearance } from "./support/studioAppearance";
import { fixtureBootstrap } from "../src/fixture";
import type { ExtensionProfile } from "../src/types";
import { seedSyntheticProjectSelection } from "./support/selectedSyntheticProject";
import { openSceneMore } from "./support/sceneDetails";

test("editor exposes real workspaces and browser-demo mutations", async ({ page }, testInfo) => {
  await page.goto("/");
  await expect(page.getByText("Motionwright", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Timeline", exact: true })).toHaveAttribute("class", /active/);
  await expect(page.getByText("Reasoning is solved", { exact: true }).first()).toBeVisible();

  await page.getByRole("button", { name: "Brief", exact: true }).click();
  const title = page.getByLabel("Project title");
  await title.fill("Semwright Native Film");
  await page.getByRole("button", { name: "Save title" }).click();
  await expect(page.getByText("Semwright Native Film", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("r13", { exact: true }).first()).toBeVisible();

  await page.getByRole("button", { name: "Storyboard", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible();
  const storyboard = page.locator(".storyboard-view");
  const scene = storyboard.getByRole("button", { name: /Pixels are brittle/ });
  await expect(storyboard.getByRole("button", { name: /Reasoning is solved/ })
    .locator(".scene-thumbnail-image text")).toHaveText("AI agents can reason.");
  await expect(scene.locator(".scene-thumbnail-image")).toHaveCount(0);
  await expect(scene.locator(".scene-thumbnail-placeholder")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 850 });
  await scene.press("Enter");
  await expect(scene).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => storyboard.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath("storyboard-390.png") });
  await storyboard.getByRole("button", { name: "Open in Canvas", exact: true }).press("Enter");
  await expect(page.getByRole("complementary", { name: "Canvas object tree" })).toBeVisible();
  const canvasToolbar = page.locator(".canvas-toolbar");
  await expect(canvasToolbar).toBeFocused();
  await expect(canvasToolbar).toContainText("Pixels are brittle");
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r13");
});

test("project heading and revision remain visible in compact editor windows", async ({ page }, testInfo) => {
  await page.goto("/");
  const header = page.locator(".command-bar");
  const title = header.getByRole("heading", { level: 1, name: fixtureBootstrap.project.title, exact: true });
  const revision = header.getByRole("status");
  for (const width of [1440, 1280, 1024, 768]) {
    await page.setViewportSize({ width, height: 768 });
    await expect(title).toBeVisible();
    await expect(revision).toBeVisible();
    await expect(revision).toHaveText("r" + fixtureBootstrap.project.revision);
    await expect(title).toBeInViewport({ ratio: 1 });
    await expect(revision).toBeInViewport({ ratio: 1 });
    const bounds = await title.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.width).toBeGreaterThan(0);
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
  }
  await page.screenshot({ path: testInfo.outputPath("project-context-768.png") });
  const inspector = header.getByRole("button", { name: "Show scene details", exact: true });
  await inspector.focus();
  await page.keyboard.press("Enter");
  const inspectorPanel = page.getByRole("complementary", { name: "Scene details", exact: true });
  await expect(inspectorPanel).toBeFocused({ timeout: 5_000 });
  await page.keyboard.press("Tab");
  expect(await inspectorPanel.evaluate(panel => panel.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(inspector).toBeFocused();
  await expect(inspectorPanel).toBeHidden();

  const assistant = page.getByRole("navigation", { name: "Workspace tools", exact: true }).getByRole("button", { name: "Agent", exact: true });
  await assistant.focus();
  await page.keyboard.press("Enter");
  const assistantPanel = page.getByRole("complementary", { name: "Agent", exact: true });
  await expect(assistantPanel).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(assistant).toBeFocused();
  await expect(assistantPanel).toBeHidden();
  await page.getByRole("button", { name: "Brief", exact: true }).click();
  await page.getByLabel("Project title").fill("Renamed compact project");
  await page.getByRole("button", { name: "Save title" }).click();
  await expect(header.getByRole("heading", { level: 1, name: "Renamed compact project", exact: true })).toBeVisible();
  await expect(revision).toHaveText("r13");
});

test("renderer and locks mutate the same visible project revision", async ({ page }) => {
  await page.goto("/");
  await openSceneMore(page);
  const renderer = page.getByLabel("Renderer", { exact: true });
  await expect(renderer).toHaveValue("motion-canvas");
  await renderer.selectOption("blender");
  const pending = page.getByRole("region", { name: "Review renderer change", exact: true });
  await expect(pending).toContainText("Motion Canvas to Blender");
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r12");
  await pending.getByRole("button", { name: "Cancel renderer change", exact: true }).click();
  await expect(renderer).toHaveValue("motion-canvas");
  await renderer.selectOption("blender");
  await pending.getByRole("button", { name: "Apply renderer change", exact: true }).click();
  await expect(page.getByText("r13", { exact: true }).first()).toBeVisible();

  await page.getByRole("switch", { name: "Lock content", exact: true }).check();
  await expect(page.getByText("Content and timing are locked.", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("r14", { exact: true }).first()).toBeVisible();
});

test("keyboard focus is visible and workspace navigation remains operable", async ({ page }) => {
  await page.goto("/");
  // Anchor focus in a hydrated editor control before traversing with Tab.
  // A bare Tab immediately after navigation can target browser chrome before
  // React mounts; that is not an accessibility failure in the workspace.
  const timeline = page.getByRole("button", { name: "Timeline", exact: true });
  await expect(timeline).toBeVisible();
  await timeline.focus();
  await expect(timeline).toBeFocused();
  await page.keyboard.press("Tab");
  const active = page.locator(":focus");
  await expect(active).toBeVisible();
  await expect(active).not.toHaveText("Timeline");

  await page.getByRole("button", { name: "Dependencies", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Dependencies" })).toBeVisible();
  // Dependencies must never synthesize Graph admission or source-to-scene edges.
  await expect(page.getByText("Graph status unknown")).toBeVisible();
  await expect(page.getByRole("table", { name: "Project asset dependencies and integrity" }))
    .toContainText("Not checked");

  const workspaceTools = page.getByRole("navigation", { name: "Workspace tools" });
  const expand = page.getByRole("button", { name: "Expand workspace navigation" });
  const collapse = page.getByRole("button", { name: "Collapse workspace navigation" });
  const revision = await page.locator(".revision-chip").first().innerText();
  await expect.poll(async () => (await workspaceTools.boundingBox())?.width).toBe(54);
  const disclosure = expand.locator(".panel-disclosure-icon");
  await expect(disclosure).toHaveAttribute("data-edge", "left");
  await expect(disclosure).toHaveAttribute("data-open", "false");
  expect((await expand.boundingBox())?.width).toBe(44);
  expect(await expand.locator(".panel-disclosure-hit").evaluate(glyph => getComputedStyle(glyph, "::before").inlineSize)).toBe("32px");
  await expand.press("Enter");
  await expect(collapse).toBeFocused();
  await expect(collapse.locator(".panel-disclosure-icon")).toHaveAttribute("data-open", "true");
  await expect(workspaceTools.getByText("Dependencies", { exact: true })).toBeVisible();
  await page.reload();
  await expect(collapse).toHaveAttribute("aria-expanded", "true");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(collapse).toBeHidden();
  await expect.poll(() => workspaceTools.evaluate(nav => getComputedStyle(nav).flexDirection)).toBe("row");
  await workspaceTools.getByRole("button", { name: "Dependencies", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Dependencies" })).toBeVisible();
  await workspaceTools.getByRole("button", { name: "Audio", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Audio", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Voice and transcript", exact: true })).toBeFocused();
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(collapse).toBeVisible();
  await collapse.press("Enter");
  await expect(expand).toBeFocused();
});


test("activity and settings remain reachable while the workspace list scrolls", async ({ page }) => {
  for (const viewport of [{ width: 900, height: 560 }, { width: 390, height: 640 }]) {
    await page.setViewportSize(viewport);
    await page.goto("/");
    const revision = await page.locator(".command-bar .revision-chip").innerText();
    const nav = page.getByRole("navigation", { name: "Workspace tools" });
    const list = nav.locator(".workspace-tool-list");
    const activity = nav.getByRole("button", { name: "Activity", exact: true });
    const settings = nav.getByRole("button", { name: "Open settings", exact: true });
    if (viewport.width === 900) await page.getByRole("button", { name: "Expand workspace navigation" }).press("Enter");
    await page.getByRole("button", { name: "Deliver", exact: true }).press("Enter");
    await expect(page.getByRole("heading", { name: "Deliver", exact: true })).toBeVisible();
    const position = await activity.boundingBox();
    await list.evaluate(node => {
      if (getComputedStyle(node).flexDirection === "row") node.scrollLeft = node.scrollWidth;
      else node.scrollTop = node.scrollHeight;
    });
    await expect.poll(() => list.evaluate(node => node.scrollTop + node.scrollLeft)).toBeGreaterThan(0);
    expect(await activity.boundingBox()).toEqual(position);
    await expect(activity).toBeInViewport({ ratio: 1 });
    await expect(settings).toBeInViewport({ ratio: 1 });

    await settings.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
    await expect(dialog.getByRole("searchbox", { name: "Search settings" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(settings).toBeFocused();
    await expect(page.getByRole("heading", { name: "Deliver", exact: true })).toBeVisible();

    await activity.press("Enter");
    await expect(page.getByRole("heading", { name: "Production jobs", exact: true })).toBeFocused();
    await expect(activity).toHaveAttribute("aria-current", "page");
    await expect(settings).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".command-bar .revision-chip")).toHaveText(revision);
  }
});

test("settings stays over the current workspace while checking access and changing Assistant placement", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/");
  const revision = page.locator(".command-bar .revision-chip");
  const savedRevision = await revision.innerText();
  const clock = page.getByRole("button", { name: "Go to timecode", exact: true });
  await clock.press("Enter");
  const address = page.getByRole("textbox", { name: "Go to timecode", exact: true });
  await address.fill("2.5s");
  await address.press("Enter");
  const savedTime = await clock.innerText();
  const options = page.getByRole("button", { name: "Options", exact: true });
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  const search = settings.getByRole("searchbox", { name: "Search settings" });
  const openSettings = async () => {
    await options.press("Enter");
    await page.getByRole("button", { name: "Settings", exact: true }).press("Enter");
    await expect(search).toBeFocused();
  };
  const find = async (query: string, heading: string) => {
    await search.fill(query);
    await search.press("Enter");
    await expect(settings.getByRole("heading", { name: heading, exact: true })).toBeFocused();
  };

  await openSettings();
  await search.fill("unmatched");
  await expect(settings.getByRole("status")).toHaveText("No matching settings");
  await find("shortcuts", "Keyboard shortcuts");
  await expect(settings.getByText("Move the playhead one frame")).toBeVisible();
  await find("authorization", "Permissions");
  await expect(settings.getByText("Preparing a request gathers context from the open project. This step stays local.")).toBeVisible();
  const settingsBounds = (await settings.boundingBox())!;
  expect(settingsBounds.width).toBeLessThan(320);
  expect(settingsBounds.height).toBeLessThan(568);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: info.outputPath("studio-settings-permissions-390.png") });
  await find("panel position", "Agent");
  await expect(settings.getByRole("button", { name: "Open Agent", exact: true })).toHaveCount(0);
  const positions = settings.getByRole("group", { name: "Panel position", exact: true });
  const requested = (await positions.getByRole("radio", { checked: true }).getAttribute("value")) === "left" ? "Right" : "Left";
  await positions.getByText(requested, { exact: true }).click();
  await expect(positions.getByRole("radio", { name: requested, exact: true })).toBeChecked();
  await expect(settings).toBeVisible();

  await find("permissions", "Permissions");
  await expect(settings.getByText("Available in Motionwright Studio Desktop.", { exact: true })).toBeVisible();
  await expect(settings.getByRole("button", { name: "Open Workflows", exact: true })).toHaveCount(0);
  await find("runtime", "Connections");
  await expect(settings.getByText("Available in Motionwright Studio Desktop.", { exact: true })).toBeVisible();
  await expect(settings.getByRole("button", { name: "Open Integrations", exact: true })).toHaveCount(0);
  const inside = (await settings.getByRole("heading", { name: "Settings", exact: true }).boundingBox())!;
  await page.mouse.move(inside.x + 4, inside.y + 4);
  await page.mouse.down();
  await page.mouse.move(3, 3);
  await page.mouse.up();
  await expect(settings).toBeVisible();
  await page.mouse.click(3, 3);
  await expect(settings).toBeHidden();
  await expect(options).toBeFocused();
  await expect(clock).toHaveText(savedTime);
  await expect(revision).toHaveText(savedRevision);

  await openSettings();
  await find("assistant", "Agent");
  await expect(settings.getByRole("radio", { name: requested, exact: true })).toBeChecked();
  await settings.getByRole("button", { name: "Close settings", exact: true }).press("Enter");
  await expect(options).toBeFocused();
  await openSettings();
  await find("backup", "Storage");
  await expect(settings.getByRole("button", { name: "Open project library", exact: true })).toHaveCount(0);
  await settings.getByRole("button", { name: "Open Portable project", exact: true }).press("Enter");
  await expect(page.getByRole("region", { name: "Portable project", exact: true })).toBeFocused();
  await expect(page.getByRole("heading", { name: "Portable project", exact: true })).toBeInViewport();
  await page.getByRole("button", { name: "Timeline", exact: true }).press("Enter");
  await expect(clock).toHaveText(savedTime);
  await expect(revision).toHaveText(savedRevision);

  await page.setViewportSize({ width: 1440, height: 900 });
  await setStudioAppearance(page, "dark");
  const commands = page.getByRole("button", { name: "Open command palette", exact: true });
  await commands.press("Enter");
  const commandSearch = page.getByRole("combobox", { name: "Search editor commands", exact: true });
  await commandSearch.fill("Open appearance settings");
  await commandSearch.press("Enter");
  const selectedTheme = settings.getByRole("group", { name: "Appearance", exact: true }).getByRole("radio", { checked: true });
  await expect(selectedTheme).toHaveValue("dark");
  await expect(selectedTheme).toBeFocused();
  await page.screenshot({ path: info.outputPath("studio-settings-dark-1440.png") });
  await selectedTheme.press("Escape");
  await expect(commands).toBeFocused();
  await expect(revision).toHaveText(savedRevision);
  await page.reload();
  await openSettings();
  await find("assistant", "Agent");
  await expect(settings.getByRole("radio", { name: requested, exact: true })).toBeChecked();
  await settings.getByRole("button", { name: "Close settings", exact: true }).press("Enter");
  await page.getByRole("navigation", { name: "Workspace tools", exact: true }).getByRole("button", { name: "Agent", exact: true }).press("Enter");
  await expect(page.locator("main.app-shell")).toHaveAttribute("data-assistant-placement", requested.toLowerCase());
});

test("theme preference persists without mutating the project revision", async ({ page }, info) => {
  await page.goto("/");
  await page.evaluate(() => window.localStorage.removeItem("motionwright.theme"));
  await page.reload();

  const revision = await page.locator(".revision-chip").first().innerText();
  const html = page.locator("html");
  const initialTheme = await html.getAttribute("data-theme");
  expect(initialTheme === "dark" || initialTheme === "light").toBeTruthy();

  const targetTheme = initialTheme === "dark" ? "light" : "dark";
  const title = page.locator(".command-project").getByRole("heading", { level: 1 });
  const options = title.getByRole("button", { name: "Options", exact: true });
  await expect(options).toContainText("Semwright Product Film");
  for (const [width, height] of [[320, 568], [390, 844], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await options.press("Enter");
    await expect(options).toHaveAttribute("aria-expanded", "true");
    const settings = page.getByRole("button", { name: "Settings", exact: true });
    await expect(settings).toBeInViewport({ ratio: 1 });
    const popup = (await settings.boundingBox())!;
    const anchor = (await options.boundingBox())!;
    expect(anchor.width).toBeGreaterThanOrEqual(44);
    expect(popup.x).toBeLessThan(anchor.x + anchor.width);
    expect(popup.x + popup.width).toBeGreaterThan(anchor.x);
    if (width === 390) await page.screenshot({ path: info.outputPath("studio-options-390.png") });
    await expect(page.getByRole("button", { name: "Saved pages", exact: true })).toHaveCount(0);
    await options.press("Tab");
    await expect(settings).toBeFocused();
    await settings.press("Escape");
    await expect(options).toBeFocused();
    await expect(options).toHaveAttribute("aria-expanded", "false");
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await options.press("Enter");
  await page.getByRole("button", { name: "Settings", exact: true }).press("Enter");
  const appearance = page.getByRole("group", { name: "Appearance", exact: true }).getByRole("radio", { checked: true });
  const settingsSearch = page.getByRole("searchbox", { name: "Search settings" });
  await expect(settingsSearch).toBeFocused();
  const closeSettings = page.getByRole("button", { name: "Close settings", exact: true });
  expect((await closeSettings.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: info.outputPath("studio-appearance-390.png") });
  await settingsSearch.press("Escape");
  await expect(options).toBeFocused();
  await options.press("Enter");
  await page.getByRole("button", { name: "Settings", exact: true }).press("Enter");
  await settingsSearch.fill("theme");
  await settingsSearch.press("Enter");
  await page.keyboard.press("Tab");
  await expect(appearance).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(appearance).toHaveValue(targetTheme);
  await expect(appearance).toBeFocused();
  await closeSettings.press("Enter");
  await expect(options).toBeFocused();

  await expect(html).toHaveAttribute("data-theme", targetTheme);
  await expect.poll(async () => page.evaluate(() => window.localStorage.getItem("motionwright.theme"))).toBe(targetTheme);
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", targetTheme);
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
});

test("scene selection and timeline seeking share one playhead context", async ({ page }, info) => {
  await page.goto("/");
  const timelineTimecode = page.locator(".timeline-header .timecode");

  await page.getByRole("button", { name: "Storyboard", exact: true }).click();
  await page.locator(".story-card").filter({ hasText: "Pixels are brittle" }).click();
  await expect(timelineTimecode).toHaveText("00:07:00");

  await page.locator(".tree-row").filter({ hasText: "Semwright acts natively" }).click();
  await expect(timelineTimecode).toHaveText("00:16:00");

  const trackArea = page.locator(".track-area");
  const box = await trackArea.boundingBox();
  expect(box).not.toBeNull();
  if (!box) throw new Error("timeline track area is not measurable");
  await page.mouse.click(box.x + box.width * 0.25, box.y + 10);

  await expect(page.locator(".tree-row").filter({ hasText: "Pixels are brittle" })).toHaveClass(/selected/);

  const revision = await page.locator(".revision-chip").first().innerText();
  await page.getByRole("combobox", { name: "Timeline zoom" }).selectOption("4");
  const timelineSurface = page.getByRole("group", { name: "Timeline navigation surface" });
  await timelineSurface.press("End");
  await expect(timelineTimecode).toHaveText("00:35:29");
  await expect(page.locator(".tree-row").filter({ hasText: "One revision graph" })).toHaveClass(/selected/);
  await expect(timelineSurface).toHaveAttribute("data-view-end", "36");
  const desktopViewport = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  const ruler = timelineSurface.locator(".ruler");
  await expect(ruler.getByText("00:35:00", { exact: true })).toHaveCount(1);
  await expect.poll(() => ruler.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    const labels = [...element.querySelectorAll(":scope > span")];
    return labels.every(label => {
      const text = label.getBoundingClientRect();
      return text.left >= bounds.left && text.right <= bounds.right;
    });
  })).toBe(true);
  await page.setViewportSize(desktopViewport);
  await timelineSurface.press("Home");
  await expect(timelineTimecode).toHaveText("00:00:00");
  await expect(timelineSurface).toHaveAttribute("data-view-start", "0");

  await page.getByRole("button", { name: "Go to timecode", exact: true }).click();
  const address = page.getByRole("textbox", { name: "Go to timecode", exact: true });
  await address.fill("36s");
  await address.press("Enter");
  await expect(timelineTimecode).toHaveText("00:36:00");
  await expect(page.locator(".tree-row").filter({ hasText: "One revision graph" })).toHaveClass(/selected/);
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await expect(page.getByRole("region", { name: "Program preview" }).getByText("No picture at this time")).toBeVisible();
  const endTick = timelineSurface.locator(".ruler > span").last();
  await expect(endTick).toHaveText("00:36:00");
  await expect(endTick).toBeInViewport({ ratio: 1 });
  const line = timelineSurface.locator(".splice-line");
  await expect.poll(() => line.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    const track = element.parentElement!.getBoundingClientRect();
    return bounds.left >= track.left && bounds.right <= track.right;
  })).toBe(true);
  for (const theme of ["light", "dark"] as const) {
    const html = page.locator("html");
    if (await html.getAttribute("data-theme") !== theme)
      await setStudioAppearance(page, theme);
    const colors = await timelineSurface.evaluate(element => ({
      head: getComputedStyle(element.querySelector(".splice-line")!).backgroundColor,
      flag: getComputedStyle(element.querySelector(".timeline-playhead-flag")!).backgroundColor,
      selection: getComputedStyle(element.querySelector(".timeline-clip.selected")!).borderColor,
    }));
    expect(colors.head).toBe(colors.flag);
    expect(colors.head).not.toBe(colors.selection);
  }
  await page.getByRole("button", { name: "Pan timeline earlier" }).click();
  await expect(line).toHaveCount(0);
  await page.getByRole("button", { name: "Show playhead" }).click();
  await expect(line).toBeVisible();
  await expect(timelineTimecode).toHaveText("00:36:00");

  await page.emulateMedia({ forcedColors: "active" });
  const forcedColors = await timelineSurface.evaluate(element => ({
    playhead: getComputedStyle(element.querySelector(".splice-line")!).backgroundColor,
    ruler: getComputedStyle(element.querySelector(".ruler")!).backgroundColor,
  }));
  expect(forcedColors.playhead).not.toBe(forcedColors.ruler);
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 768 });
    await expect.poll(() => timelineSurface.evaluate(track => {
      const viewport = track.getBoundingClientRect();
      const elements = [...track.querySelectorAll(".splice-line, .timeline-playhead-flag")];
      return elements.length === 2 && elements.every(element => {
        const bounds = element.getBoundingClientRect();
        return bounds.width > 0 && bounds.left >= viewport.left && bounds.right <= viewport.right;
      });
    })).toBe(true);
  }
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);

  const rail = page.locator(".project-rail");
  const scene = rail.getByRole("button", { name: "Pixels are brittle", exact: true });
  await scene.press("Enter");
  await page.getByRole("button", { name: "Go to timecode", exact: true }).press("Enter");
  await address.fill("226f");
  await address.press("Enter");
  await scene.press("ArrowDown");
  await expect(rail.locator("[data-project-scene-id] .tree-name").nth(1)).toHaveText("Semwright acts natively");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
  await expect(timelineTimecode).toHaveText("00:07:16");
  const previewOrder = rail.getByRole("button", { name: "Preview draft in Timeline", exact: true });
  const draftTimeline = page.getByRole("region", { name: "Draft timeline", exact: true });
  await previewOrder.press("Enter");
  await expect(draftTimeline.getByRole("heading", { name: "Draft timeline", exact: true })).toBeFocused();
  await expect(draftTimeline.getByRole("timer", { name: "Draft timecode" })).toHaveText("00:19:16");
  await expect(page.getByRole("region", { name: "Program preview", exact: true })
    .getByRole("timer", { name: "Program timecode" })).toHaveText("00:07:16");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
  await page.setViewportSize({ width: 390, height: 568 });
  await expect(draftTimeline.getByRole("button", { name: "Show saved cut", exact: true })).toBeInViewport();
  await expect.poll(() => draftTimeline.evaluate(panel => {
    const header = panel.querySelector("header")!.getBoundingClientRect();
    const tracks = panel.querySelector(".scene-order-preview-scroll")!.getBoundingClientRect();
    return panel.getBoundingClientRect().width <= innerWidth && header.bottom <= tracks.top + 1
      && [...panel.querySelectorAll("header button")].every(button => button.getBoundingClientRect().bottom <= header.bottom);
  })).toBe(true);
  await page.emulateMedia({ forcedColors: "none" });
  await page.screenshot({ path: info.outputPath("scene-order-draft-timeline-390.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await draftTimeline.getByRole("button", { name: "Show saved cut", exact: true }).press("Enter");
  await expect(previewOrder).toBeFocused();
  await expect(timelineTimecode).toHaveText("00:07:16");

  await previewOrder.press("Enter");
  await draftTimeline.getByRole("button", { name: "Open in Canvas", exact: true }).press("Enter");
  await expect(draftTimeline).toHaveCount(0);
  await expect(page.getByLabel("Motion playhead", { exact: true })).toHaveValue("0.533");
  const saveOrder = rail.getByRole("button", { name: "Save order", exact: true });
  expect(await rail.locator('[role="alert"]').allTextContents()).toEqual([]);
  await expect(saveOrder).toBeEnabled();
  await saveOrder.press("Enter");
  await expect(page.locator(".revision-chip").first()).toHaveText("r" + (Number(revision.slice(1)) + 1));
  await expect(scene).toBeFocused();
  await expect(timelineTimecode).toHaveText("00:19:16");
});

test("beat and cue selection share scene and playhead without mutating project state", async ({ page }) => {
  await page.goto("/");
  const timelineTimecode = page.locator(".timeline-header .timecode");
  const revision = await page.locator(".revision-chip").first().innerText();

  await page.getByRole("button", { name: "Beat: Pixel failure", exact: true }).click();
  await expect(timelineTimecode).toHaveText("00:08:00");
  await expect(page.locator(".tree-row").filter({ hasText: "Pixels are brittle" })).toHaveClass(/selected/);
  await expect(page.locator(".timeline-selection-context")).toContainText("Pixel failure");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);

  await page.getByRole("button", { name: "Cue: Broker handoff", exact: true }).click();
  await expect(timelineTimecode).toHaveText("00:18:00");
  await expect(page.locator(".tree-row").filter({ hasText: "Semwright acts natively" })).toHaveClass(/selected/);
  await expect(page.locator(".timeline-selection-context")).toContainText("Broker handoff");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);

  // Selection itself is view-only. This next explicit edit does create a
  // revision, and the already-selected beat must display its current label.
  await page.getByRole("button", { name: "Beat: Pixel failure", exact: true }).click();
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
  const selectedBeat = page.locator(".scene-beat-row").first();
  await selectedBeat.getByRole("textbox", { name: "Beat label" }).fill("Pixel failure renamed while selected");
  await selectedBeat.getByRole("button", { name: "Save beat", exact: true }).click();
  await expect(page.locator(".revision-chip").first()).not.toHaveText(revision);
  await expect(page.getByRole("button", { name: "Beat: Pixel failure renamed while selected", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".timeline-selection-context strong")).toHaveText("Pixel failure renamed while selected");
  await expect(timelineTimecode).toHaveText("00:08:00");
});

test("design preview transport steps and plays without claiming a project edit", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const timelineTimecode = page.locator(".timeline-header .timecode");
  const revision = await page.locator(".revision-chip").first().innerText();

  const program = page.getByRole("region", { name: "Program preview", exact: true });
  const transport = program.getByRole("group", { name: "Editorial playback", exact: true });
  await transport.getByRole("button", { name: "Step forward one frame", exact: true }).press("Enter");
  await expect(timelineTimecode).toHaveText("00:00:01");
  await expect(program.getByRole("timer", { name: "Program timecode", exact: true })).toHaveText("00:00:01");
  const timeline = page.getByRole("region", { name: "Timeline", exact: true });
  await expect(timeline.getByRole("group", { name: "Editorial playback", exact: true })).toHaveCount(0);

  await transport.getByRole("button", { name: "Play design preview", exact: true }).press("Space");
  await expect.poll(async () => timelineTimecode.innerText()).not.toBe("00:00:01");
  const pause = transport.getByRole("button", { name: "Pause design preview", exact: true });
  await expect(pause).toBeFocused();
  await pause.press("Space");
  await expect(transport.getByRole("button", { name: "Play design preview", exact: true })).toBeFocused();

  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
});

test("scene beat locks are enforced while unlocked beats stay synchronized with the timeline", async ({ page }) => {
  await page.goto("/");

  const lockedBeat = page.locator(".scene-beat-row").first();
  await expect(lockedBeat.getByRole("textbox", { name: "Beat label" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Fill timing gap", exact: true })).toBeDisabled();

  await page.locator(".tree-row").filter({ hasText: "Pixels are brittle" }).click();
  const revision = await page.locator(".revision-chip").first().innerText();
  const firstBeat = page.locator(".scene-beat-row").first();
  await expect(firstBeat.getByRole("textbox", { name: "Beat label" })).toBeEnabled();

  await firstBeat.getByRole("textbox", { name: "Beat label" }).fill("Pixel failure revised");
  await firstBeat.getByRole("button", { name: "Save beat", exact: true }).click();

  await expect(page.getByRole("button", { name: "Beat: Pixel failure revised", exact: true })).toBeVisible();
  await expect(page.locator(".revision-chip").first()).not.toHaveText(revision);

  const afterEdit = await page.locator(".revision-chip").first().innerText();
  await page.getByRole("button", { name: "Fill timing gap", exact: true }).click();
  await expect(page.locator(".scene-beat-row")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Beat: New beat", exact: true })).toBeVisible();
  await expect(page.locator(".revision-chip").first()).not.toHaveText(afterEdit);

  await page.getByRole("button", { name: "Remove beat New beat", exact: true }).click();
  await expect(page.locator(".scene-beat-row")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Beat: New beat", exact: true })).toHaveCount(0);
});

test("offline state is explicit while local editing remains available", async ({ page, context }) => {
  await page.goto("/");
  const brief = page.getByRole("button", { name: "Brief", exact: true });
  const offline = page.getByText("Offline", { exact: true });
  await expect(brief).toBeEnabled();
  await context.setOffline(true);
  await expect(offline).toBeVisible();
  await expect(brief).toBeEnabled();

  await context.setOffline(false);
  await expect(offline).toHaveCount(0);
});

test("workflow intelligence never fabricates canonical evidence in browser demo", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Integrations", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Integrations", exact: true })).toBeFocused();

  const memory = page.getByRole("region", { name: "Workflow memory", exact: true });
  const heading = memory.getByRole("heading", { name: "Workflow intelligence", exact: true });
  await heading.focus();
  await expect(memory.getByText("BROWSER DEMO", { exact: true })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(memory.getByRole("button", { name: "Refresh", exact: true })).toBeFocused();
  await expect(memory.getByText("Live workflows unavailable", { exact: true })).toBeVisible();
  await expect(memory.getByRole("region", { name: "Workflow author recovery" })).toBeVisible();
  await expect(page.getByText("No proposal is currently ready from the connected evidence.", { exact: true })).toHaveCount(0);
  await expect(memory.getByRole("button", { name: /promote/i })).toHaveCount(0);
  await expect(memory.getByRole("button", { name: /replay/i })).toHaveCount(0);
});

test("model preflight exposes minimal context without dispatch or silent fallback", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Alternatives", exact: true }).click();

  await expect(page.getByRole("region", { name: "Model request boundary" })).toBeVisible();
  await expect(page.getByText("NETWORK OFF", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Inspect request boundary", exact: true }).click();

  const result = page.getByRole("region", { name: "Model request preflight result" });
  await expect(result).toBeVisible();
  await expect(result).toContainText("fallback: none");
  await expect(result).toContainText("network dispatched: no");
  await expect(result).toContainText("UNTRUSTED DATA");
  await expect(result).toContainText("exact base");
});

test("canvas edits and stored alternatives use project revisions rather than local-only UI state", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("button", { name: "Storyboard", exact: true }).click();
  await page.locator(".story-card").filter({ hasText: "Pixels are brittle" }).click();
  await page.getByRole("button", { name: "Alternatives", exact: true }).click();
  await expect(page.getByText("Candidate budget")).toBeVisible();
  await expect(page.getByText("Contrast cut", { exact: true })).toBeVisible();

  const beforeSelection = await page.locator(".revision-chip").first().innerText();
  await page.getByRole("button", { name: "Select for review" }).nth(1).click();
  await expect(page.getByRole("button", { name: "Selected", exact: true })).toBeVisible();
  await expect.poll(async () => page.locator(".revision-chip").first().innerText()).not.toBe(beforeSelection);

  const beforeTransform = await page.locator(".revision-chip").first().innerText();
  await page.getByRole("button", { name: "Canvas", exact: true }).click();
  await expect(page.getByRole("region", { name: "Semantic canvas" })).toBeVisible();

  const x = page.getByLabel("Canvas X");
  await x.fill("796");
  await page.getByRole("button", { name: "Commit transform" }).click();
  await expect.poll(async () => page.locator(".revision-chip").first().innerText()).not.toBe(beforeTransform);

  await page.getByRole("button", { name: "Changes", exact: true }).click();
  await expect(page.getByRole("table", { name: "Project event journal" })).toBeVisible();
  await expect(page.getByText("select proposal", { exact: true })).toBeVisible();
  await expect(page.getByText("transform canvas node", { exact: true })).toBeVisible();
});

test("scene duration ripple reflows the shared timeline and journals one change", async ({ page }) => {
  await page.goto("/");

  await page.locator(".tree-row").filter({ hasText: "Pixels are brittle" }).click();

  const secondClip = page.locator(".timeline-clip").nth(1);
  const before = await secondClip.getAttribute("style");

  const duration = page.getByLabel("Scene duration seconds");
  await expect(duration).toBeEnabled();
  await duration.fill("8");
  await page.getByRole("button", { name: "Apply duration", exact: true }).click();

  await expect.poll(async () => secondClip.getAttribute("style")).not.toBe(before);

  await page.getByRole("button", { name: "Changes", exact: true }).click();
  await expect(page.getByText("set scene duration", { exact: true })).toBeVisible();
});

test("visual system commits a new version and project style lock is enforceable", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Canvas", exact: true }).click();

  const launcher = page.getByRole("button", { name: "Visual system", exact: true });
  const playhead = page.getByRole("slider", { name: "Motion playhead" });
  await playhead.fill("1.25");
  await launcher.press("Enter");
  await expect(page.getByRole("heading", { name: "Visual system", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  const systemName = page.getByLabel("Visual system name");
  await expect(systemName).toHaveValue("Cut Room Ledger");
  await expect(systemName).toBeFocused();
  await page.setViewportSize({ width: 1024, height: 940 });
  await page.getByRole("button", { name: "Show comparison", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Compare styles", exact: true })).toBeFocused();
  const saved = page.getByRole("img", { name: "Saved composition" });
  const draft = page.getByRole("img", { name: "Working composition" });
  await expect(saved).toHaveAttribute("viewBox", "0 0 1920 1080");
  await expect(draft).toHaveAttribute("viewBox", "0 0 1920 1080");
  await expect(saved).toBeInViewport({ ratio: 1 });
  await expect(draft).toBeInViewport({ ratio: 1 });
  await expect(page.getByText("1.25 s", { exact: true })).toBeVisible();
  const ink = page.getByLabel("Palette tokens value 1");
  const savedInk = await ink.inputValue();
  await ink.fill("#101316");
  await expect(page.getByText("Low contrast", { exact: true })).toBeVisible();
  await ink.fill(savedInk);
  await expect(page.getByText("Low contrast", { exact: true })).toHaveCount(0);
  const layer = page.getByLabel("Title typeface");
  await layer.selectOption("Georgia");
  await expect(draft.locator("text[font-family^=Georgia]")).toHaveCount(1);
  await expect(saved.locator("text[font-family^=Georgia]")).toHaveCount(0);
  await systemName.fill("Cut Room Ledger Review");
  await page.getByRole("button", { name: "Commit visual system", exact: true }).click();

  await expect(page.getByText("v2", { exact: true })).toBeVisible();
  await expect(systemName).toHaveValue("Cut Room Ledger Review");

  await page.getByRole("button", { name: "Protect style", exact: true }).click();
  await expect(page.getByRole("button", { name: "Unlock style", exact: true })).toBeVisible();
  await expect(systemName).toBeDisabled();

  await page.getByRole("button", { name: "Unlock style", exact: true }).click();
  await expect(page.getByRole("button", { name: "Protect style", exact: true })).toBeVisible();
  await expect(systemName).toBeEnabled();
  await expect(saved.locator("text[font-family^=Georgia]")).toHaveCount(1);
  await page.getByRole("button", { name: "Review font rights" }).click();
  await expect(page.getByRole("heading", { name: "Font rights" })).toBeFocused();

  await page.getByRole("button", { name: "Back to Canvas", exact: true }).click();
  await expect(launcher).toBeFocused();
  await expect(playhead).toHaveValue("1.25");
});

test("canvas hierarchy style relations and safe removal are versioned", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Canvas", exact: true }).click();

  await page.getByRole("button", { name: "group", exact: true }).click();
  await expect(page.locator(".canvas-tree-row").filter({ hasText: "Group 1" })).toBeVisible();

  await page.getByRole("button", { name: "shape", exact: true }).click();
  await expect(page.locator(".canvas-tree-row").filter({ hasText: "Shape 2" })).toBeVisible();

  await page.getByLabel("Canvas parent").selectOption({ label: "Group 1" });
  await page.getByLabel("Canvas z order").fill("7");
  await page.getByRole("button", { name: "Commit hierarchy", exact: true }).click();

  await page.getByLabel("Canvas fill").fill("#38424d");
  await page.getByRole("button", { name: "Commit style", exact: true }).click();

  await page.getByLabel("Canvas relation target").selectOption({ label: "Group 1" });
  await page.getByRole("button", { name: "Add canvas relation", exact: true }).click();
  await expect(page.locator(".relation-row").filter({ hasText: "Group 1" })).toBeVisible();

  await page.locator(".canvas-tree-row").filter({ hasText: "Group 1" }).click();
  await page.getByRole("button", { name: "Remove object", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("children");

  await page.locator(".canvas-tree-row").filter({ hasText: "Shape 2" }).click();
  await page.getByRole("button", { name: "Remove object", exact: true }).click();
  await expect(page.locator(".canvas-tree-row").filter({ hasText: "Shape 2" })).toHaveCount(0);

  await page.locator(".canvas-tree-row").filter({ hasText: "Group 1" }).click();
  await page.getByRole("button", { name: "Review Canvas draft on current revision", exact: true }).click();
  await page.getByRole("button", { name: "Remove object", exact: true }).click();
  await expect(page.locator(".canvas-tree-row").filter({ hasText: "Group 1" })).toHaveCount(0);
});

test("production jobs workspace never fabricates runtime evidence in browser demo mode", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Activity", exact: true }).click();

  await expect(page.getByRole("region", { name: "Production jobs" })).toBeVisible();
  await expect(page.getByText("Saved job receipts", { exact: true })).toBeVisible();
  await expect(page.locator(".jobs-heading .count-label")).toHaveCount(0);
  await expect(page.getByText("Open Studio desktop to view saved job receipts.", { exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Canonical production job receipts" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Refresh production receipts" })).toBeDisabled();
  await expect(page.getByText(/Last refresh/)).toHaveCount(0);
});

test("portable project delivery is truthful in browser demo mode", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Import local asset" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Show media list", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Deliver", exact: true }).click();

  await expect(page.getByRole("region", { name: "Portable project" })).toBeVisible();
  await expect(page.getByLabel("Portable export path")).toBeDisabled();
  await expect(page.getByLabel("Portable import path")).toBeHidden();
  await openPortableImport(page);
  await expect(page.getByLabel("Portable import path")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Export bundle", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Inspect bundle", exact: true })).toBeDisabled();
  await expect(page.getByText(/Desktop filesystem capability is required/).last()).toBeVisible();
});


test("legacy backup opens Portable project and delivery forms reflow without losing the selected profile", async ({ page }, testInfo) => {
  const profile = fixtureBootstrap.project.deliverables[1];
  await page.goto("/");
  const canvas = page.getByRole("button", { name: "Canvas", exact: true });
  const deliver = page.getByRole("button", { name: "Deliver", exact: true });
  const selectedProfile = page.getByRole("list", { name: "Delivery profile index" })
    .getByRole("button", { name: new RegExp(profile.name) });
  const backup = page.getByRole("region", { name: "Portable project", exact: true });
  const stages = page.getByRole("navigation", { name: "Delivery sections", exact: true });
  const portableStage = stages.getByRole("link", { name: "Portable project", exact: true });
  const heading = backup.getByRole("heading", { name: "Portable project", exact: true });
  const headingIsUncovered = () => heading.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
  });
  const revision = page.locator(".command-bar .revision-chip");
  const pane = page.locator(".workspace-scroll.deliver-view");
  const original = await revision.innerText();

  await deliver.click();
  await selectedProfile.click();
  await portableStage.press("Enter");
  await expect(backup).toBeFocused();
  await expect(portableStage).toHaveAttribute("aria-current", "location");
  await expect(heading).toBeInViewport();
  const notice = page.locator(".project-format-notice");
  const openBackup = notice.getByRole("button", { name: "Back up project", exact: true });
  for (const width of [1657, 1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await canvas.click();
    await expect(notice.getByRole("status")).toHaveText("Editing upgrades the project format.");
    if (width <= 390) expect((await openBackup.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await expect(openBackup).toBeInViewport({ ratio: 1 });
    await expect.poll(() => notice.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    if (width === 390) await notice.screenshot({ path: testInfo.outputPath("backup-notice-390.png") });
    await openBackup.press("Enter");
    await expect(backup).toBeFocused();
    await expect(heading).toBeInViewport({ ratio: 1 });
    await expect.poll(headingIsUncovered).toBe(true);
    await expect(backup.getByText(/Open this project in the desktop app to export or import a bundle/)).toBeInViewport();
    await expect(stages).toBeInViewport({ ratio: 1 });
    await expect(portableStage).toHaveAttribute("aria-current", "location");
    expect((await portableStage.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await expect.poll(async () => (await heading.boundingBox())!.y >=
      (await stages.boundingBox())!.y + (await stages.boundingBox())!.height).toBe(true);
    await stages.getByRole("link", { name: "Export", exact: true }).press("Enter");
    await expect(stages.getByRole("link", { name: "Export", exact: true })).toHaveAttribute("aria-current", "location");
    await portableStage.press("Enter");
    await expect(backup).toBeFocused();
    await expect.poll(headingIsUncovered).toBe(true);
    await expect(page.locator(".delivery-profile-index button[aria-pressed=true]")).toContainText(profile.name);
    await expect(revision).toHaveText(original);
    await expect.poll(() => pane.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  }

  await page.setViewportSize({ width: 390, height: 900 });
  const hyperframes = page.getByRole("region", { name: "HyperFrames editable source" });
  const destination = hyperframes.getByLabel("Full destination path ending in index.html", { exact: true });
  const inspect = hyperframes.getByRole("button", { name: "Inspect saved HyperFrames source", exact: true });
  await openPortableImport(page);
  for (const control of [destination, inspect, backup.getByLabel("Portable export path"), backup.getByLabel("Portable import path")]) {
    await control.scrollIntoViewIfNeeded();
    await expect(control).toBeInViewport({ ratio: 1 });
  }
  await canvas.click();
  await openBackup.press("Enter");
  await expect(backup).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("portable-project-390.png") });
});

test("delivery profiles are versioned and filesystem claims remain truthful", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();

  await expect(page.getByRole("region", { name: "Delivery profiles" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Manage profiles", exact: true })).toBeVisible();
  await expect(page.getByLabel("Video codec")).toBeHidden();
  await openDeliveryProfileCustomization(page);
  await expect(page.getByLabel("Video codec")).toHaveValue("h264");
  await expect(page.getByLabel("Audio codec")).toHaveValue("aac");

  const before = await page.locator(".revision-chip").first().innerText();
  const name = page.getByLabel("Profile name");
  await name.fill("Master review");
  await page.getByRole("button", { name: "Save profile", exact: true }).click();
  await expect.poll(async () => page.locator(".revision-chip").first().innerText()).not.toBe(before);
  await expect(name).toHaveValue("Master review");

  await openOtherFormats(page);
  await expect(page.getByLabel("Caption file destination")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Save caption file", exact: true })).toBeDisabled();
  await expect(page.getByText("Desktop filesystem capability is required.").first()).toBeVisible();
});


test("delivery variants keep lineage, replan alternate aspect ratios and require explicit crop approval", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();

  await (await openDeliveryProfileAction(page, "derive")).click();
  await expect(page.locator(".delivery-truth-note").filter({ hasText: "Derived from Master 16:9" })).toBeVisible();
  await expect(page.getByLabel("Framing", { exact: true })).toHaveValue("replan");
  await expect(page.getByLabel("Frame rate", { exact: true })).toHaveValue("30/1");

  await page.getByLabel("Profile name").fill("Portrait campaign");
  await page.getByLabel("Width").fill("1080");
  await page.getByLabel("Height").fill("1920");
  await page.getByLabel("Cut label").fill("social-vertical");
  await page.getByRole("button", { name: "Save profile", exact: true }).click();

  const profiles = page.getByRole("list", { name: "Delivery profile index" });
  const portrait = profiles.getByRole("button", { name: /^Portrait campaign/ });
  await expect(portrait).toBeVisible();
  await profiles.getByRole("button", { name: /^Master 16:9/ }).click();
  await expect(page.getByLabel("Profile name")).toHaveValue("Master 16:9");
  await portrait.click();
  await expect(page.getByRole("group", { name: "Output profile settings" }))
    .toContainText("Derived from Master 16:9");

  await page.getByLabel("Framing", { exact: true }).selectOption("crop");
  await expect(page.getByText("Approve crop")).toBeVisible();
  await page.getByRole("button", { name: "Save profile", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Approve the crop before saving crop framing.");

  await page.locator("label.delivery-inline-check").filter({ hasText: "Approve crop" }).locator("input").check();
  await page.getByRole("button", { name: "Save profile", exact: true }).click();
  await expect(page.getByText(/explicitly approved crop/)).toBeVisible();
});

test("audio workspace keeps measurement claims honest and versions mix intent", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/");
  await page.getByRole("button", { name: "Audio", exact: true }).click();

  await expect(page.getByRole("region", { name: "Audio workspace" })).toBeVisible();
  await expect(page.getByText("No measured takes", { exact: true })).toBeVisible();
  await expect(page.getByText("Desktop runtime required for measured file import.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Import + measure", exact: true })).toBeDisabled();
  const waveform = page.getByRole("region", { name: "Measured sample peak waveform" });
  await expect(waveform).toContainText("Select a measured voice take to view its waveform.");
  await expect(waveform.getByRole("img")).toHaveCount(0);

  const before = await page.locator(".revision-chip").first().innerText();
  const sections = page.getByRole("navigation", { name: "Audio sections", exact: true });
  await expect(sections.getByRole("button", { name: "Original mix", exact: true })).toBeInViewport({ ratio: 1 });
  await expect(sections.getByText("Mix", { exact: true })).toBeVisible();
  for (const [name, title] of [["Sound effects", "Sound events"], ["Voice and transcript", "Voice and transcript"], ["Original mix", "Original mix"]]) {
    await sections.getByRole("button", { name, exact: true }).press("Enter");
    const heading = page.getByRole("heading", { name: title, exact: true });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    await expect(sections).toBeInViewport();
    await sections.getByRole("button", { name, exact: true }).click({ trial: true });
  }
  await expect(page.locator(".revision-chip").first()).toHaveText(before);
  await page.getByLabel("Voice gain dB").fill("-2");
  await page.getByLabel("Music gain dB").fill("-16");
  await page.getByRole("button", { name: "Save mix intent", exact: true }).click();
  await expect.poll(async () => page.locator(".revision-chip").first().innerText()).not.toBe(before);
  await expect(page.getByLabel("Voice gain dB")).toHaveValue("-2");
});

test("optional renderers stay closed until a reviewed project extension is explicitly enabled", async ({ page }) => {
  await page.goto("/");

  const renderer = page.getByLabel("Renderer", { exact: true });
  await expect(renderer.locator('option[value="remotion"]')).toBeDisabled();
  await expect(renderer.locator('option[value="manim-gl"]')).toBeDisabled();

  await page.getByRole("button", { name: "Integrations", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Integrations" })).toBeVisible();
  await page.getByText("Other runtime capabilities", { exact: true }).click();
  await expect(page.getByText("UPSTREAM GATE", { exact: true })).toBeVisible();
  await expect(page.getByText("CONTRACT ONLY", { exact: true })).toBeVisible();
  await expect(page.getByText("Remotion closed", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Register descriptor", exact: true }).click();
  await page.getByLabel("Extension display name").fill("Reviewed Remotion bridge");
  await page.getByLabel("Extension version").fill("1.2.3");
  await page.getByLabel("Extension license").fill("MIT");
  await page.getByLabel("Extension source").fill("https://example.invalid/remotion-bridge");
  await page.getByLabel("Extension digest").fill("ab".repeat(32));
  await page.getByLabel("Extension rights state").selectOption("cleared");
  await page.getByLabel("Explicitly enable").check();
  await page.getByRole("button", { name: "Register versioned descriptor", exact: true }).click();

  await expect(page.getByText("Remotion enabled", { exact: true })).toBeVisible();
  await expect(page.getByText("OPTED IN", { exact: true })).toBeVisible();
  // Scene details live in scene views; Integrations gives the workspace the full width.
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await openSceneMore(page);
  await expect(renderer.locator('option[value="remotion"]')).toBeEnabled();
  await expect(renderer.locator('option[value="manim-gl"]')).toBeDisabled();

  await renderer.selectOption("remotion");
  await page.getByRole("button", { name: "Apply renderer change", exact: true }).click();
  await expect(renderer).toHaveValue("remotion");

  // The editor blocks its stale descriptor after a renderer revision, rather than
  // dispatching an unreviewed disable request. This is a stronger UI fence.
  await page.getByRole("button", { name: "Integrations", exact: true }).click();
  await expect(page.getByRole("button", { name: "Disable", exact: true })).toBeDisabled();
  await expect(page.getByText("Remotion enabled", { exact: true })).toBeVisible();

  // Preserve the original negative domain oracle: even a direct, current
  // project mutation must refuse to disable a renderer still in use.
  const extension: ExtensionProfile = {
    id: randomUUID(), name: "Reviewed Remotion bridge", kind: "remotion-renderer",
    package_version: "1.2.3", digest_sha256: "ab".repeat(32), license: "MIT",
    source: "https://example.invalid/remotion-bridge", rights_status: "cleared",
    enabled: true, permissions: [],
  };
  const registered = await applyChange(structuredClone(fixtureBootstrap.project), { type: "upsert_extension", extension });
  const used = await applyChange(registered, { type: "set_scene_renderer", scene_id: registered.scenes[0].id, renderer: "remotion" });
  const unchanged = structuredClone(used);
  await expect(applyChange(used, { type: "upsert_extension", extension: { ...extension, enabled: false } }))
    .rejects.toThrow("extension cannot be disabled while its renderer is in use");
  expect(used).toEqual(unchanged);
});

test("Launchwright handoffs use public refs and exact output digests without remote mutation claims", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Integrations", exact: true }).click();

  const section = page.getByRole("region", { name: "Launchwright public handoff bindings" });
  await expect(section.getByText("No external handoff bindings.", { exact: true })).toBeVisible();

  await section.getByLabel("External resource ID").fill("release-public-42");
  await section.getByLabel("External resource revision").fill("r9");
  await section.getByRole("button", { name: "Record binding", exact: true }).click();
  await expect(section.getByText("release-public-42", { exact: true })).toBeVisible();
  await expect(section.getByText("context input", { exact: true })).toBeVisible();

  await section.getByLabel("Handoff direction").selectOption("artifact_output");
  await section.getByLabel("External resource ID").fill("artifact-public-84");
  await expect(section.getByRole("button", { name: "Record binding", exact: true })).toBeDisabled();
  await section.getByLabel("Handoff artifact digest").fill("cd".repeat(32));
  await expect(section.getByRole("button", { name: "Record binding", exact: true })).toBeEnabled();
  await section.getByRole("button", { name: "Record binding", exact: true }).click();

  await expect(section.getByText("artifact-public-84", { exact: true })).toBeVisible();
  await expect(section.getByText("artifact output", { exact: true })).toBeVisible();
  await expect(section.getByText("No remote mutation is performed by creating this binding.", { exact: true })).toBeVisible();
});


test("OpenTimelineIO export stays filesystem-gated and never implies lossless interchange in browser mode", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();

  await openOtherFormats(page);
  const section = page.getByRole("region", { name: "OpenTimelineIO export" });
  await expect(section.getByText("Loss report", { exact: true })).toBeVisible();
  await expect(section.getByLabel("Timeline file destination")).toBeDisabled();
  await expect(section.getByRole("button", { name: "Export .otio", exact: true })).toBeDisabled();
  await expect(section.getByText("Exporting needs the desktop app.", { exact: true })).toBeVisible();
  await expect(section.getByText(/The loss report lists media and edits that the file cannot carry/)).toBeVisible();
});

test("audio cue seeking and canvas share the same global editorial clock", async ({ page }) => {
  await page.goto("/");
  const timelineTimecode = page.locator(".timeline-header .timecode");
  const revision = await page.locator(".revision-chip").first().innerText();

  await page.getByRole("button", { name: "Audio", exact: true }).click();
  await page.getByRole("button", { name: "Seek to cue Broker handoff" }).click();
  await expect(timelineTimecode).toHaveText("00:18:00");
  await expect(page.getByRole("button", { name: "Seek to cue Broker handoff" }).locator("..")).toHaveAttribute("aria-current", "true");
  await expect(page.locator(".tree-row").filter({ hasText: "Semwright acts natively" })).toHaveClass(/selected/);

  await page.getByRole("button", { name: "Canvas", exact: true }).click();
  await expect(page.getByRole("slider", { name: "Motion playhead" })).toHaveValue("2");
  await expect(page.locator(".motion-playhead time")).toHaveText("2.00 s");
  await expect(page.locator(".motion-playhead")).toContainText("of 12.00 s");

  await page.getByRole("button", { name: "Audio", exact: true }).click();
  await page.getByRole("button", { name: "Seek to cue Problem contrast" }).click();
  await expect(timelineTimecode).toHaveText("00:08:00");

  await page.getByRole("button", { name: "Canvas", exact: true }).click();
  await expect(page.getByRole("slider", { name: "Motion playhead" })).toHaveValue("1");
  await expect(page.locator(".motion-playhead time")).toHaveText("1.00 s");
  await expect(page.locator(".motion-playhead")).toContainText("of 9.00 s");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
});

test("canvas scrubbing and keyframe jumps use scene-relative time without splitting the clock", async ({ page }) => {
  await page.goto("/");
  await page.locator(".tree-row").filter({ hasText: "Pixels are brittle" }).click();
  await page.getByRole("button", { name: "Canvas", exact: true }).click();

  const timelineTimecode = page.locator(".timeline-header .timecode");
  const slider = page.getByRole("slider", { name: "Motion playhead" });
  const revision = await page.locator(".revision-chip").first().innerText();

  await expect(slider).toHaveValue("0");
  await slider.focus();
  await slider.press("End");
  await expect(timelineTimecode).toHaveText("00:15:29");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);

  await page.getByRole("button", { name: "Add or replace keyframe at playhead" }).click();
  await expect(page.locator(".motion-keyframe-row").first()).toContainText("8.999");
  await expect(page.locator(".revision-chip").first()).not.toHaveText(revision);

  const afterKeyframe = await page.locator(".revision-chip").first().innerText();
  await slider.press("Home");
  await expect(timelineTimecode).toHaveText("00:07:00");
  await page.locator(".motion-keyframe-jump").first().click();
  await expect(timelineTimecode).toHaveText("00:15:29");
  await expect(page.getByText("Keyframe time 8999/1000 s", { exact: true })).toBeVisible();
  await expect(page.locator(".revision-chip").first()).toHaveText(afterKeyframe);

  const motion = page.getByRole("region", { name: "Typed motion keyframes", exact: true });
  await expect(motion.getByText("Between frames", { exact: true })).toBeVisible();
  await motion.getByRole("spinbutton", { name: "Motion keyframe value" }).fill("0.25");
  await motion.getByRole("button", { name: "Use frame 00:08:29", exact: true }).press("Enter");
  const motionValue = motion.getByRole("spinbutton", { name: "Motion keyframe value" });
  await expect(motionValue).toBeFocused();
  await expect(motionValue).toHaveValue("0.25");
  await expect(page.locator(".revision-chip").first()).toHaveText(afterKeyframe);
  await motion.getByRole("button", { name: "Add or replace keyframe at playhead" }).click();
  await expect(motion.locator(".motion-keyframe-row")).toHaveCount(2);
  await motion.locator(".motion-keyframe-jump").first().click();
  await expect(motion.getByText("Keyframe time 269/30 s", { exact: true })).toBeVisible();
  await expect(motion.locator(".motion-keyframe-row").last()).toContainText("8.999");
});

test("Review opens with a reachable comment and keeps it when leaving for Export", async ({ browser, baseURL }, info) => {
  for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 640 }, { width: 1440, height: 900 }]) {
    const page = await browser.newPage({ baseURL, viewport });
    await page.goto("/");
    const commands = page.locator(".command-bar");
    await commands.getByRole("button", { name: "Review", exact: true }).press("Enter");
    const review = page.locator(".review-view");
    const comment = review.getByRole("textbox", { name: "Review comment", exact: true });
    const openExport = review.getByRole("button", { name: "Open Export", exact: true });
    await expect(review.getByRole("heading", { name: "Review", exact: true })).toBeFocused();
    await expect(comment).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Tab");
    await expect(openExport).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(comment).toBeFocused();

    const timeline = page.locator("#studio-timeline");
    await expect(timeline).toBeHidden();
    if (viewport.width === 320) await page.screenshot({ path: info.outputPath("review-comment-first-320.png") });
    await commands.getByRole("button", { name: "Show timeline", exact: true }).press("Enter");
    await expect(timeline).toBeVisible();
    await commands.getByRole("button", { name: "Hide timeline", exact: true }).press("Enter");

    const scope = review.getByLabel("Review resource scope", { exact: true });
    await scope.selectOption("project");
    await comment.fill("  Review the closing cadence.  ");
    await openExport.press("Enter");
    await expect(page.locator("#delivery-export")).toBeFocused();
    await page.getByRole("button", { name: "Back to Review", exact: true }).press("Enter");
    await expect(openExport).toBeFocused();
    await expect(comment).toHaveValue("  Review the closing cadence.  ");
    await expect(scope).toHaveValue("project");
    await expect(timeline).toBeHidden();
    await page.close();
  }
});

test("review point anchors capture the global timeline and seek without making an edit", async ({ page }) => {
  await page.goto("/");
  const timecode = page.locator(".timeline-header .timecode");

  await page.getByRole("button", { name: "Audio", exact: true }).click();
  await page.getByRole("button", { name: "Seek to cue Broker handoff" }).click();
  await expect(timecode).toHaveText("00:18:00");

  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page.getByLabel("Review time anchor").selectOption("playhead");
  await expect(page.getByText("At 18.000s on the project clock; captured when added.")).toBeVisible();
  await page.getByLabel("Review comment").fill("Check the handoff pacing at this instant");
  await page.getByRole("button", { name: "Add anchored review" }).click();

  const review = page.locator(".critique-copy").filter({ hasText: "Check the handoff pacing at this instant" });
  await expect(review.getByText("18.000s", { exact: true })).toBeVisible();
  const revision = await page.locator(".revision-chip").first().innerText();

  await page.locator(".tree-row").filter({ hasText: "Pixels are brittle" }).click();
  await expect(timecode).toHaveText("00:07:00");
  await page.getByRole("button", { name: "Timeline", exact: true }).press("Enter");
  const timeline = page.getByRole("region", { name: "Timeline", exact: true });
  const tracks = timeline.getByRole("group", { name: "Timeline navigation surface", exact: true });
  await timeline.getByRole("button", { name: "Hide timeline", exact: true }).press("Enter");
  await expect(tracks).toBeHidden();
  await page.getByRole("button", { name: "Review", exact: true }).press("Enter");
  await review.getByRole("button", { name: "Jump to time: Check the handoff pacing at this instant" }).press("Enter");
  await expect(tracks).toBeVisible();
  await expect(timecode).toHaveText("00:18:00");
  await expect(page.locator(".tree-row").filter({ hasText: "Semwright acts natively" })).toHaveClass(/selected/);
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
});

test("review time ranges are validated and historical anchors do not imply renewed approval", async ({ page }) => {
  await page.goto("/");
  const timecode = page.locator(".timeline-header .timecode");
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page.getByLabel("Review resource scope").selectOption("project");
  await page.getByLabel("Review time anchor").selectOption("range");
  const start = page.getByLabel("Review range start");
  const end = page.getByLabel("Review range end");
  const submit = page.getByRole("button", { name: "Add anchored review" });
  await page.getByLabel("Review comment").fill("Check the full composite cut");

  await start.fill("21");
  await end.fill("20");
  await expect(submit).toBeDisabled();
  await end.fill("999999");
  await expect(submit).toBeDisabled();
  await end.fill("22.5");
  await expect(submit).toBeEnabled();
  await submit.click();

  const review = page.locator(".critique-copy").filter({ hasText: "Check the full composite cut" });
  await expect(review).toContainText("21.000s – 22.500s");
  await review.getByRole("button", { name: "Jump to time: Check the full composite cut" }).click();
  await expect(timecode).toHaveText("00:21:00");

  await review.getByRole("textbox", { name: /Resolution for review/ }).fill("Approved only at the reviewed revision");
  await review.getByRole("button", { name: "Resolve" }).click();
  await expect(review).toContainText("RESOLVED");

  await page.getByRole("button", { name: "Brief", exact: true }).click();
  await page.locator("#project-title-rich").fill("Rethought compositing script");
  await page.getByRole("button", { name: "Save title" }).click();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page.locator(".critique-copy").filter({ hasText: "Check the full composite cut" })).toContainText(
    "Historical edit: this timestamp may no longer describe the same content.",
  );
});

test("desktop job receipts reread active jobs and preserve explicit manual refresh for terminal receipts", async ({ page }, info) => {
  // Synthetic Tauri bridge: this tests the UI's read cadence, not actual driver status.
  const job = {
    job_ref: "job-test-42",
    provider: "driver:motion-canvas",
    root_request_id: "request-test-42:motion:0:render-start",
    source_profile_id: fixtureBootstrap.project.deliverables[1].id,
    generation: fixtureBootstrap.project.generation,
    revision: fixtureBootstrap.project.revision,
    state: "running",
    cancellation_requested: false,
    applicability: "current",
    last_command: "render.status",
    created_at: "2026-10-08T01:00:00Z",
    last_observed_at: "2026-10-08T01:01:00Z",
    local_observations: 2,
    provider_generation: 3,
    progress: { completed: 12, total: 60, message: null },
    artifact_available: false,
    result_available: false,
    last_observation: "observed",
  };
  const boot = {
    ...fixtureBootstrap,
    native_sdk: { ...fixtureBootstrap.native_sdk, mode: "tauri" },
  };

  await page.clock.install();
  await seedSyntheticProjectSelection(page, boot.project.id);
  await page.addInitScript(({ initialBoot, initialJob }) => {
    const mock = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: {request?: {project_id?:string|null}}) => Promise<unknown> };
      __TEST_RECEIPTS__: { calls: number; historyReads: number[]; failRecent: boolean; failHistory: boolean;
        releaseRecent?: () => void; jobs: Array<Record<string, unknown>> };
    };
    mock.__TEST_RECEIPTS__ = { calls: 0, historyReads: [], failRecent: true, failHistory: true, jobs: [structuredClone(initialJob)] };
    mock.__TAURI_INTERNALS__ = {
      invoke: async (command, args) => {
        if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
          return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(initialBoot));
        }
        if (command === "production_jobs") {
          mock.__TEST_RECEIPTS__.calls += 1;
          if (mock.__TEST_RECEIPTS__.failRecent) throw new Error("Saved receipts are temporarily unavailable.");
          if (mock.__TEST_RECEIPTS__.calls === 2) {
            await new Promise<void>(resolve => { mock.__TEST_RECEIPTS__.releaseRecent = resolve; });
          }
          return structuredClone(mock.__TEST_RECEIPTS__.jobs);
        }
        if (command === "production_jobs_history") {
          const cursor = (args?.request as {cursor?: {offset: number}} | undefined)?.cursor;
          const offset = cursor?.offset ?? 0;
          if (mock.__TEST_RECEIPTS__.failHistory) throw new Error("Saved history is temporarily unavailable.");
          mock.__TEST_RECEIPTS__.historyReads.push(offset);
          const historical = [
            { ...initialJob, job_ref: "earlier-result", state: "failed",
              applicability: "stale", revision: initialJob.revision - 1 },
            mock.__TEST_RECEIPTS__.jobs[0],
            { ...initialJob, job_ref: "another-result", state: "failed" },
          ];
          return { items: [structuredClone(historical[offset])], total_jobs: historical.length,
            next: offset + 1 < historical.length ? { latest_id: "history-watermark", receipt_count: 3, offset: offset + 1 } : null,
            complete: offset + 1 === historical.length };
        }
        const profile = initialBoot.project.deliverables[1];
        const hint = {
          receipt_id: "11111111-1111-4111-8111-111111111111", capture_sha256: "a".repeat(64),
          segment_count: 1, frame_count: 60,
          fps_num: Number(profile.frame_rate.num), fps_den: Number(profile.frame_rate.den),
        };
        const request = args?.request as Record<string, unknown> | undefined;
        if (command === "saved_motion_capture_inventory"
            && JSON.stringify(request?.job) === JSON.stringify({
              job_ref: initialJob.job_ref, start_request_id: initialJob.root_request_id,
            })) {
          return {
            schema: "motionwright.saved-motion-inventory/1", project_id: initialBoot.project.id,
            generation: initialJob.generation, revision: initialJob.revision, deliverable_id: profile.id, capture: hint,
          };
        }
        if (command === "recover_saved_motion_capture" && request?.receipt_id === hint.receipt_id) {
          const segment = { segment_id: "original-segment", scene_ids: [initialBoot.project.scenes[1].id], frame_count: 60 };
          return {
            receipt_id: hint.receipt_id, capture_sha256: hint.capture_sha256,
            project_resource: "project:" + initialBoot.project.id, generation: initialJob.generation,
            revision: initialJob.revision, deliverable_id: profile.id,
            frame_rate: { num: hint.fps_num, den: hint.fps_den },
            segments: [{ ...segment, plan_ref: "original-plan", fingerprint: "original-film", job_ref: initialJob.job_ref,
              artifact: { frame_count: 60, manifest_sha256: "c".repeat(64) }, verification: {} }],
            preview: [{ ...segment, token: "22222222-2222-4222-8222-222222222222" }],
          };
        }
        throw new Error("Unsupported synthetic command: " + command);
      },
    };
  }, { initialBoot: boot, initialJob: job });
  await page.goto("/");
  await page.getByRole("button", { name: "Activity", exact: true }).click();

  const ledger = page.getByRole("table", { name: "Canonical production job receipts" });
  const readError = page.getByRole("alert").filter({ hasText: "Job receipts could not be read." });
  const refresh = page.getByRole("button", { name: "Refresh production receipts", exact: true });
  const setRecentFailure = (failRecent: boolean) => page.evaluate(value => {
    (window as unknown as { __TEST_RECEIPTS__: { failRecent: boolean } }).__TEST_RECEIPTS__.failRecent = value;
  }, failRecent);
  await expect(readError).toContainText("Saved receipts are temporarily unavailable.");
  await expect(page.getByText("0 jobs", { exact: true })).toHaveCount(0);
  await expect(page.getByText("No render receipts yet.", { exact: true })).toHaveCount(0);
  await expect(refresh).toHaveClass(/button-primary/);
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(readError).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("jobs-unavailable-390.png") });
  await page.setViewportSize(viewport);
  await setRecentFailure(false);
  await refresh.press("Enter");
  await expect(refresh).toHaveAttribute("aria-disabled", "true");
  await expect(refresh).toBeFocused();
  await page.evaluate(() => {
    const state = (window as unknown as { __TEST_RECEIPTS__: { releaseRecent?: () => void } }).__TEST_RECEIPTS__;
    if (!state.releaseRecent) throw new Error("The refresh reached no pending receipt read");
    state.releaseRecent();
  });
  await expect(ledger).toContainText("Running");
  await expect(refresh).toBeFocused();
  await expect(ledger).toContainText("Progress 12 / 60");
  await expect(ledger).toContainText(boot.project.deliverables[1].name);
  await expect.poll(async () => page.evaluate(() => (
    window as unknown as { __TEST_RECEIPTS__: { calls: number } }
  ).__TEST_RECEIPTS__.calls)).toBe(2);
  const revision = await page.locator(".revision-chip").first().innerText();

  await page.evaluate(() => {
    const mock = (window as unknown as {
      __TEST_RECEIPTS__: { jobs: Array<Record<string, unknown>> };
    }).__TEST_RECEIPTS__;
    mock.jobs[0].state = "succeeded";
    mock.jobs[0].progress = { completed: 60, total: 60, message: null };
    mock.jobs[0].result_available = true;
    mock.jobs[0].artifact_available = true;
  });
  await page.clock.fastForward(12_500);
  await expect(ledger).toContainText("Completed");
  await expect(ledger).toContainText("Progress 60 / 60");
  await expect.poll(async () => page.evaluate(() => (
    window as unknown as { __TEST_RECEIPTS__: { calls: number } }
  ).__TEST_RECEIPTS__.calls)).toBe(3);

  await page.clock.fastForward(25_000);
  expect(await page.evaluate(() => (
    window as unknown as { __TEST_RECEIPTS__: { calls: number } }
  ).__TEST_RECEIPTS__.calls)).toBe(3);

  await page.evaluate(() => {
    (window as unknown as {
      __TEST_RECEIPTS__: { jobs: Array<Record<string, unknown>> };
    }).__TEST_RECEIPTS__.jobs[0].state = "failed";
  });
  await page.getByRole("button", { name: "Refresh production receipts" }).click();
  await expect(ledger).toContainText("Failed");
  await expect(page.getByRole("button", { name: "Open original preview" })).toHaveCount(0);
  await page.evaluate(() => {
    const mock = (window as unknown as {
      __TEST_RECEIPTS__: { jobs: Array<Record<string, unknown>> };
    }).__TEST_RECEIPTS__;
    mock.jobs[0].state = "succeeded";
  });
  await page.getByRole("button", { name: "Refresh production receipts" }).click();
  await ledger.getByRole("button", { name: /^Open receipt for / }).filter({ hasText: job.job_ref }).press("Enter");
  const preview = page.getByRole("button", { name: "Open original preview", exact: true });
  const back = page.getByRole("button", { name: "Back to jobs", exact: true });
  const filter = page.getByRole("searchbox", { name: "Find production jobs", exact: true });
  await expect(preview).toBeVisible();
  await filter.fill(job.job_ref);
  await setRecentFailure(true);
  await refresh.click();
  await expect(readError).toContainText("Last successful local receipt snapshot is still shown");
  await preview.press("Enter", { timeout: 5_000 });
  await expect(page.getByRole("region", { name: "Program preview", exact: true })).toBeFocused();
  await expect(page.getByRole("button", { name: "Timeline", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("region", { name: "Program preview" }).getByRole("button", { name: "Show design" })).toBeVisible();
  await expect(page.locator(".tree-row.selected")).toContainText(fixtureBootstrap.project.scenes[1].name);
  await back.press("Enter", { timeout: 5_000 });
  await expect(ledger.getByRole("button", { name: "Open original preview", exact: true })).toBeFocused();
  await expect(filter).toHaveValue(job.job_ref);
  await expect(back).toHaveCount(0);
  await expect(readError).toContainText("Last successful local receipt snapshot is still shown");
  await setRecentFailure(false);

  await page.getByRole("button", { name: "Browse full production history", exact: true }).click();
  const history = page.getByRole("region", { name: "Historical production snapshot", exact: true });
  const historicalLedger = page.getByRole("table", { name: "Historical production job receipts", exact: true });
  const older = page.getByRole("button", { name: "Load older production jobs", exact: true });
  await expect(history).toBeVisible();
  const historyError = page.getByRole("alert").filter({ hasText: "Production history could not be read." });
  await expect(historyError).toContainText("Saved history is temporarily unavailable.");
  await expect(page.getByText("No historical production jobs in this snapshot.", { exact: true })).toHaveCount(0);
  await expect(older).toHaveCount(0);
  await page.evaluate(() => {
    (window as unknown as { __TEST_RECEIPTS__: { failHistory: boolean } }).__TEST_RECEIPTS__.failHistory = false;
  });
  await page.getByRole("button", { name: "Restart history", exact: true }).press("Enter");
  await expect(historyError).toHaveCount(0);
  await filter.clear();
  const staleRow = historicalLedger.getByRole("row").filter({ hasText: "earlier-result" });
  await expect(staleRow).toContainText("STALE");
  await expect(staleRow.getByRole("button", { name: "Open source profile", exact: true })).toHaveCount(0);
  await filter.fill(job.job_ref);
  await expect(older).toBeEnabled();
  await older.click();
  await historicalLedger.getByRole("button", { name: "Open original preview", exact: true }).press("Enter");
  await expect(page.getByRole("region", { name: "Program preview", exact: true })).toBeFocused();
  await page.setViewportSize({ width: 320, height: 720 });
  await back.press("Enter");
  await expect(historicalLedger.getByRole("button", { name: "Open original preview", exact: true })).toBeFocused();
  await expect(historicalLedger.getByRole("button", { name: "Open original preview", exact: true })).toBeInViewport({ ratio: 1 });
  await expect(filter).toHaveValue(job.job_ref);
  await expect(page.getByText("2 of 3 persisted jobs", { exact: true })).toBeVisible();
  const historyReads = () => page.evaluate(() => (
    window as unknown as { __TEST_RECEIPTS__: { historyReads: number[] } }
  ).__TEST_RECEIPTS__.historyReads);
  expect(await historyReads()).toEqual([0, 1]);

  const sourceProfile = historicalLedger.getByRole("button", { name: "Open source profile", exact: true });
  await sourceProfile.press("Enter");
  const profileHeading = page.getByRole("heading", { name: boot.project.deliverables[1].name, exact: true });
  await expect(profileHeading).toBeFocused();
  await expect(profileHeading).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Tab");
  await expect(back).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(sourceProfile).toBeFocused();
  await expect(sourceProfile).toBeInViewport({ ratio: 1 });
  await expect(filter).toHaveValue(job.job_ref);
  expect(await historyReads()).toEqual([0, 1]);

  await older.click();
  await expect(page.getByText("Verified snapshot complete", { exact: true })).toBeVisible();
  expect(await historyReads()).toEqual([0, 1, 2]);
  await page.getByRole("button", { name: "Back to recent jobs", exact: true }).click();
  await expect(readError).toBeVisible();
  await refresh.click();
  await expect(readError).toHaveCount(0);
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
});
