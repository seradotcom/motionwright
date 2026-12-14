import { openDeliveryProfileAction } from "./support/deliveryProfileActions";
import { expect, test, type Page } from "@playwright/test";

async function addAndReselectFirstFrameMarker(page: Page) {
  const timecode = page.locator(".timeline-header .timecode");
  const revision = page.locator(".revision-chip").first();
  const beforeRevision = Number((await revision.innerText()).slice(1));
  const markerCount = await page.locator(".timeline-marker").count();
  const marker = page.getByRole("button", { name: "Marker: Marker " + (markerCount + 1), exact: true });
  await expect(timecode).toHaveText("00:00:01");
  await page.getByRole("button", { name: "Marker", exact: true }).click();
  await expect(revision).toHaveText("r" + (beforeRevision + 1));
  await expect(page.locator(".timeline-marker")).toHaveCount(markerCount + 1);
  await page.getByRole("button", { name: "Step forward one frame" }).click();
  await expect(timecode).toHaveText("00:00:02");
  await marker.click();
  await expect(marker).toHaveAttribute("aria-pressed", "true");
  await expect(timecode).toHaveText("00:00:01");
  await expect(revision).toHaveText("r" + (beforeRevision + 1));
}

test("compact Program shows the complete frame and transport beside the first timeline track", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/");
  const program = page.getByRole("region", { name: "Program preview", exact: true });
  const timeline = page.getByRole("region", { name: "Timeline", exact: true });
  const frame = program.locator(".safe-frame");
  await expect(frame).toBeInViewport({ ratio: 1 });
  const size = (await frame.boundingBox())!;
  expect(size.width / size.height).toBeCloseTo(16 / 9, 2);
  await expect(program.getByRole("button", { name: "Play design preview", exact: true })).toBeInViewport({ ratio: 1 });
  await expect(timeline.locator(".scene-track .timeline-clip").first()).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("studio-program-and-tracks-320.png") });
  const details = program.getByRole("button", { name: "Program details", exact: true });
  await page.keyboard.press("Tab");
  await details.focus();
  const help = page.locator(".studio-control-tooltip");
  await expect(help).toHaveText("Program details");
  await details.press("Enter");
  await expect(program.getByRole("group", { name: "Program revisions", exact: true })).toBeVisible();
  await expect(program.getByText("Not rendered yet", { exact: true })).toBeVisible();
  await expect(help).toHaveCount(0);
  await details.press("Escape");
  await expect(details).toBeFocused();
  await expect(details).toHaveAttribute("aria-expanded", "false");
  await expect(frame).toBeInViewport({ ratio: 1 });

  const revision = page.locator(".command-bar .revision-chip");
  const revisionBefore = await revision.innerText();
  const scrub = program.getByRole("slider", { name: "Seek in Program", exact: true });
  await expect(scrub).toBeInViewport({ ratio: 1 });
  await scrub.press("Home");
  await scrub.press("ArrowRight");
  await scrub.press("ArrowRight");
  await expect(scrub).toHaveAttribute("aria-valuetext", "00:00:02");
  await expect(timeline.locator(".timeline-header .timecode")).toHaveText("00:00:02");

  const fullscreen = program.getByRole("button", { name: "Full screen Program", exact: true });
  await expect(fullscreen).toBeInViewport({ ratio: 1 });
  await fullscreen.click();
  const exitFullScreen = program.getByRole("button", { name: "Exit full screen", exact: true });
  await expect(exitFullScreen).toBeFocused();
  const deck = page.locator(":fullscreen");
  await expect(deck).toHaveClass("program-fullscreen-surface");
  await expect(deck.getByRole("button", { name: "Play design preview", exact: true })).toBeInViewport({ ratio: 1 });
  await deck.getByRole("button", { name: "Step forward one frame", exact: true }).click();
  await expect(deck.getByRole("slider", { name: "Seek in Program" })).toHaveAttribute("aria-valuetext", "00:00:03");
  await deck.getByRole("button", { name: "Step back one frame", exact: true }).press("Space");
  await exitFullScreen.press("Enter");
  await expect(fullscreen).toBeFocused();
  await expect(scrub).toHaveAttribute("aria-valuetext", "00:00:02");
  await expect(timeline.locator(".timeline-header .timecode")).toHaveText("00:00:02");

  const options = program.getByRole("button", { name: "Program view options", exact: true });
  await options.press("Enter");
  const menu = program.locator(".program-view-menu");
  await expect(menu).toBeInViewport({ ratio: 1 });
  await program.getByLabel("Grid", { exact: true }).check();
  await program.getByLabel("Rulers", { exact: true }).check();
  await program.getByRole("combobox", { name: "Safe zone", exact: true }).selectOption("title");
  const guides = program.locator(".program-picture-guides");
  await expect(guides).toBeVisible();
  await expect(guides).toHaveAttribute("data-grid", "true");
  await expect(guides).toHaveAttribute("data-safe-zone", "title");
  const guideBox = (await guides.boundingBox())!;
  expect(guideBox.width / guideBox.height).toBeCloseTo(16 / 9, 2);
  const rulerX = guides.locator(".program-guide-ruler-x");
  const rulerY = guides.locator(".program-guide-ruler-y");
  await expect(rulerX).toBeInViewport({ ratio: 1 });
  await expect(rulerY).toBeInViewport({ ratio: 1 });
  const top = (await rulerX.boundingBox())!;
  const left = (await rulerY.boundingBox())!;
  expect(top.width).toBeCloseTo(guideBox.width, 0);
  expect(top.y + top.height).toBeLessThan(guideBox.y);
  expect(left.height).toBeCloseTo(guideBox.height, 0);
  expect(left.x + left.width).toBeLessThan(guideBox.x);
  await program.getByRole("combobox", { name: "Safe zone", exact: true }).press("Escape");
  await expect(options).toBeFocused();
  await expect(menu).toBeHidden();
  await expect(revision).toHaveText(revisionBefore);
  await page.screenshot({ path: info.outputPath("studio-program-guides-320.png") });
  await page.reload();
  await expect(guides).toHaveAttribute("data-safe-zone", "title");
  await expect(guides).toHaveAttribute("data-grid", "true");
});

test("expanding Timeline keeps the complete Program frame and transport visible", async ({ page }) => {
  for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 480 },
    { width: 320, height: 720 }, { width: 1440, height: 900 }]) {
    await test.step(viewport.width + " × " + viewport.height, async () => {
      await page.setViewportSize(viewport);
      await page.goto("/");
      const program = page.getByRole("region", { name: "Program preview", exact: true });
      const timeline = page.getByRole("region", { name: "Timeline", exact: true });
      const revision = await page.locator(".revision-chip").first().innerText();
      const clock = await timeline.locator(".timeline-header .timecode").innerText();
      await timeline.getByRole("button", { name: "Expand timeline", exact: true }).press("Enter");

      // Return to the top of the editor without scrolling any individual Program element.
      await page.locator(".app-shell").evaluate(shell => { shell.scrollTop = 0; });
      const frame = program.locator(".safe-frame");
      await expect(frame).toBeInViewport({ ratio: 1 });
      expect((await frame.boundingBox())!.height).toBeGreaterThan(80);
      await expect(program.getByRole("button", { name: "Play design preview", exact: true })).toBeInViewport({ ratio: 1 });
      await expect(program.getByRole("slider", { name: "Seek in Program", exact: true })).toBeInViewport({ ratio: 1 });
      await expect(program.getByRole("button", { name: "Full screen Program", exact: true })).toBeInViewport({ ratio: 1 });
      await expect(timeline.locator(".timeline-header .timecode")).toHaveText(clock);
      await expect(page.locator(".revision-chip").first()).toHaveText(revision);
      await timeline.getByRole("button", { name: "Compact timeline", exact: true }).press("Enter");
    });
  }
});

test("the design preview follows elapsed time when a playback update is delayed", async ({ page }) => {
  const epoch = Date.UTC(2025, 0, 1);
  await page.clock.install({ time: new Date(epoch) });
  await page.goto("/");
  const timeline = page.getByRole("region", { name: "Timeline", exact: true });
  const program = page.getByRole("region", { name: "Program preview", exact: true });
  const play = program.getByRole("button", { name: "Play design preview", exact: true });
  const pause = program.getByRole("button", { name: "Pause design preview", exact: true });
  const timecode = timeline.locator(".timeline-header .timecode");
  await expect(play).toBeVisible();
  await page.clock.pauseAt(new Date(epoch + 60_000));
  await expect(timecode).toHaveText("00:00:00");
  const revision = await page.locator(".command-bar .revision-chip").innerText();

  await play.press("Enter");
  await expect(pause).toBeVisible();
  await page.clock.fastForward(1_350);
  await expect(timecode).toHaveText("00:01:10");
  await pause.press("Enter");
  await page.clock.fastForward(3_000);
  await expect(timecode).toHaveText("00:01:10");
  await play.press("Enter");
  await expect(pause).toBeVisible();
  await page.clock.fastForward(36_000);
  await expect(timecode).toHaveText("00:36:00");
  await expect(play).toBeVisible();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText(revision);
});

test("stepping from a cue rounded onto a scene boundary visits the exact cut", async ({ page }) => {
  const denominator = 2n ** 55n;
  const cues = [-1n, 0n, 1n].map((offset, index) => ({
    id: "00000000-0000-4000-8000-00000000000" + (index + 1),
    label: ["Before scene cut", "At scene cut", "After scene cut"][index],
    at: offset === 0n ? { num: "7", den: "1" }
      : { num: (7n * denominator + offset).toString(), den: denominator.toString() },
    source_segment_id: null, evidence: "manual",
  }));
  expect(cues.map(cue => Number(cue.at.num) / Number(cue.at.den))).toEqual([7, 7, 7]);
  await page.route("**/src/fixture.ts*", async route => {
    const response = await route.fetch();
    const body = await response.text();
    await route.fulfill({ response, body: body + "\nfixtureProject.audio.cues = " + JSON.stringify(cues)
      + ";\nfixtureBootstrap.project = structuredClone(fixtureProject);\n" });
  });
  await page.goto("/");
  const clock = page.getByRole("button", { name: "Go to timecode", exact: true });
  const activeScene = page.locator(".tree-row.selected .tree-name");
  const revision = page.locator(".command-bar .revision-chip");
  const originalRevision = await revision.innerText();
  const program = page.getByRole("region", { name: "Program preview", exact: true });
  const programScene = program.getByRole("group", { name: "Displayed scene and renderer" }).locator("strong");
  const cue = (label: string) => page.getByRole("button", { name: "Cue: " + label, exact: true });

  await cue("At scene cut").press("Enter");
  await expect(activeScene).toHaveText("Pixels are brittle");
  await cue("Before scene cut").press("Enter");
  await expect(activeScene).toHaveText("Reasoning is solved");
  await expect(programScene).toHaveText("Reasoning is solved");
  await expect(clock).toHaveText("00:06:29");
  await program.getByRole("button", { name: "Step forward one frame", exact: true }).press("Enter");
  await expect(activeScene).toHaveText("Pixels are brittle");
  await expect(clock).toHaveText("00:07:00");
  await cue("After scene cut").press("Enter");
  await expect(activeScene).toHaveText("Pixels are brittle");
  await expect(revision).toHaveText(originalRevision);
});

test("the timeline and canvas use the selected delivery profile's frame duration", async ({ page }, info) => {
  await page.goto("/");
  const timecode = page.locator(".timeline-header .timecode");
  const timebase = page.getByLabel("Editor preview timebase");

  const resize = page.getByRole("separator", { name: "Resize timeline" });
  const initialHeight = Number(await resize.getAttribute("aria-valuenow"));
  const revisionBeforeResize = await page.locator(".revision-chip").first().innerText();
  await resize.focus();
  await resize.press("ArrowUp");
  await expect(resize).toHaveAttribute("aria-valuenow", String(initialHeight + 16));
  await expect(page.locator(".revision-chip").first()).toHaveText(revisionBeforeResize);
  await page.reload();
  await expect(resize).toHaveAttribute("aria-valuenow", String(initialHeight + 16));
  await resize.dblclick();
  await expect(resize).toHaveAttribute("aria-valuenow", String(initialHeight));

  await expect(timebase.locator("option:checked")).toContainText("30 fps NDF");
  await page.setViewportSize({ width: 320, height: 720 });
  const timeline = page.getByRole("region", { name: "Timeline", exact: true });
  await timeline.getByRole("button", { name: "Expand timeline", exact: true }).press("Enter");
  await expect.poll(() => timeline.evaluate(node => node.getBoundingClientRect().bottom - window.innerHeight))
    .toBeLessThanOrEqual(1);
  await expect(timeline.getByRole("button", { name: "Cues and markers", exact: true }).getByText("Cues", { exact: true }))
    .toBeVisible();
  const tracks = timeline.locator(".timeline-body");
  await tracks.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await expect(tracks.getByText("Reviews", { exact: true })).toBeInViewport();
  await expect(tracks.locator(".ruler")).toBeInViewport();
  await page.screenshot({ path: info.outputPath("expanded-timeline-320.png") });
  for (const [width, height] of [[320, 720], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => Number(await resize.getAttribute("aria-valuemax")))
      .toBeGreaterThanOrEqual(width === 320 ? 280 : 420);
    await resize.press("End");
    const max = await resize.getAttribute("aria-valuemax");
    await expect(resize).toHaveAttribute("aria-valuenow", max!);
    await expect.poll(() => timeline.evaluate(node => node.getBoundingClientRect().bottom - window.innerHeight))
      .toBeLessThanOrEqual(1);
    await resize.press("Home");
    await expect(resize).toHaveAttribute("aria-valuenow", (await resize.getAttribute("aria-valuemin"))!);
    const divider = (await resize.boundingBox())!;
    const x = divider.x + divider.width / 2;
    await page.mouse.move(x, divider.y + divider.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, 0, { steps: 4 });
    await page.mouse.up();
    await expect(resize).toHaveAttribute("aria-valuenow", max!);
    await expect.poll(() => timeline.evaluate(node => node.getBoundingClientRect().bottom - window.innerHeight))
      .toBeLessThanOrEqual(1);
    await tracks.evaluate(node => { node.scrollTop = 0; });
    await timeline.getByRole("group", { name: "Timeline navigation surface", exact: true }).focus();
    for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowDown");
    await expect(tracks.getByText("Reviews", { exact: true })).toBeInViewport();
    await expect(tracks.locator(".ruler")).toBeInViewport();
    await page.screenshot({ path: info.outputPath("manual-timeline-" + width + ".png") });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  // The timeline grows only as far as its lanes: no empty band under the last one.
  await expect.poll(async () => Number(await resize.getAttribute("aria-valuemax"))).toBeLessThanOrEqual(520);
  await resize.press("End");
  await expect(resize).toHaveAttribute("aria-valuenow", (await resize.getAttribute("aria-valuemax"))!);
  await expect.poll(() => timeline.evaluate(node => node.getBoundingClientRect().bottom
    - node.querySelector(".track-area")!.getBoundingClientRect().bottom)).toBeLessThanOrEqual(24);
  await expect.poll(() => timeline.evaluate(node => node.getBoundingClientRect().bottom - window.innerHeight))
    .toBeLessThanOrEqual(1);
  await timeline.getByRole("button", { name: "Compact timeline", exact: true }).press("Enter");
  const expandTimeline = timeline.getByRole("button", { name: "Expand timeline", exact: true });
  const compactTimeline = timeline.getByRole("button", { name: "Compact timeline", exact: true });
  for (const width of [1024, 1440]) {
    await page.setViewportSize({ width, height: 600 });
    await expect.poll(async () => Number(await resize.getAttribute("aria-valuemax"))).toBeGreaterThanOrEqual(280);
    const collapsedHeight = (await timeline.boundingBox())!.height;
    await expandTimeline.press("Enter");
    await expect.poll(async () => (await timeline.boundingBox())!.height).toBeGreaterThanOrEqual(collapsedHeight);
    await expect.poll(async () => (await timeline.boundingBox())!.height)
      .toBeCloseTo(Number(await resize.getAttribute("aria-valuemax")), 0);
    await expect.poll(() => timeline.evaluate(node => node.getBoundingClientRect().bottom - window.innerHeight))
      .toBeLessThanOrEqual(1);
    await compactTimeline.press("Enter");
  }
  const timeBeforeShortResize = await timecode.innerText();
  for (const [width, height] of [[320, 568], [390, 480]]) {
    await page.setViewportSize({ width, height });
    const timelineTitle = timeline.getByRole("heading", { name: "Timeline", exact: true });
    await expect(timelineTitle).toBeVisible();
    if (width === 320) {
      const selectedLabel = timeline.locator(".timeline-selection-context strong");
      await expect.poll(() => selectedLabel.evaluate(node => node.scrollWidth - node.clientWidth))
        .toBeLessThanOrEqual(1);
    }
    await expandTimeline.press("Enter");
    const ruler = tracks.locator(".ruler");
    const sceneLane = tracks.locator(".scene-track");
    await expect.poll(() => tracks.evaluate(node => node.clientHeight)).toBeGreaterThanOrEqual(
      (await ruler.boundingBox())!.height + (await sceneLane.boundingBox())!.height);
    const max = String(Math.min(520, height));
    await expect(resize).toHaveAttribute("aria-valuemax", max);
    await resize.press("End");
    await expect(resize).toHaveAttribute("aria-valuenow", max);
    await timeline.scrollIntoViewIfNeeded();
    await expect.poll(() => timeline.evaluate(node => node.parentElement!.scrollTop)).toBeGreaterThan(0);
    await expect(resize).toHaveAttribute("aria-valuemax", max);
    await tracks.evaluate(node => { node.scrollTop = 0; });
    await timeline.getByRole("group", { name: "Timeline navigation surface", exact: true }).focus();
    for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowDown");
    await expect(tracks.getByText("Reviews", { exact: true })).toBeInViewport();
    await expect(ruler).toBeInViewport();
    await expect(page.locator(".revision-chip").first()).toHaveText(revisionBeforeResize);
    await expect(timecode).toHaveText(timeBeforeShortResize);
    await page.screenshot({ path: info.outputPath("short-timeline-" + width + "x" + height + ".png") });
    const picture = page.getByRole("img", { name: "Program Canvas editorial study: not native output", exact: true });
    await picture.scrollIntoViewIfNeeded();
    await expect(picture).toBeInViewport({ ratio: 0.98 });
    expect((await picture.boundingBox())!.height).toBeGreaterThan(80);
    await compactTimeline.press("Enter");
  }
  await page.setViewportSize({ width: 390, height: 850 });
  await expect(timebase).toBeInViewport({ ratio: 1 });
  await expect.poll(() => timebase.evaluate((select: HTMLSelectElement) => {
    const context = document.createElement("canvas").getContext("2d")!;
    const style = getComputedStyle(select);
    context.font = style.fontSize + " " + style.fontFamily;
    const label = select.selectedOptions[0].textContent?.trim() ?? "";
    return select.clientWidth - context.measureText(label).width;
  })).toBeGreaterThan(28);
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.getByRole("button", { name: "Step forward one frame" }).click();
  await expect(timecode).toHaveText("00:00:01");
  await page.getByRole("button", { name: "Canvas", exact: true }).click();
  const canvasPlayhead = page.getByRole("slider", { name: "Motion playhead", exact: true });
  await expect(canvasPlayhead).toHaveAttribute("aria-valuetext", "0.033 seconds");
  await expect(page.locator(".motion-playhead")).toContainText("of 7.00 s");
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await addAndReselectFirstFrameMarker(page);

  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await (await openDeliveryProfileAction(page, "create")).click();
  await page.getByLabel("Profile name").fill("PAL editorial");
  await page.getByLabel("Frame rate", { exact: true }).selectOption("25/1");
  await page.getByRole("button", { name: "Save profile", exact: true }).click();
  await expect(timebase.locator("option").filter({ hasText: "PAL editorial" })).toHaveCount(1);

  const revision = await page.locator(".revision-chip").first().innerText();
  await page.getByRole("button", { name: "Show timeline", exact: true }).click();
  await timebase.selectOption({ label: "PAL editorial (25 fps NDF)" });
  await page.getByRole("button", { name: "Step back one frame" }).click();
  await expect(timecode).toHaveText("00:00:00");
  await page.getByRole("button", { name: "Step forward one frame" }).click();
  await expect(timecode).toHaveText("00:00:01");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);

  await page.getByRole("button", { name: "Canvas", exact: true }).click();
  await expect(canvasPlayhead).toHaveAttribute("aria-valuetext", "0.04 seconds");
  await expect(page.locator(".motion-playhead")).toContainText("of 7.00 s");
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await expect(page.locator(".program-render-status")).toContainText("Not rendered yet");

  await timecode.click();
  const address = page.getByRole("textbox", { name: "Go to timecode", exact: true });
  await expect(address).toBeFocused();
  await address.fill("99999s");
  await address.press("Enter");
  await expect(page.getByRole("alert")).toContainText("within this project");
  await expect(timecode).toHaveText("00:00:01");
  await address.press("Escape");
  await expect(timecode).toBeFocused();

  await timecode.press("Enter");
  await address.fill("60f");
  await address.press("Enter");
  await expect(timecode).toHaveText("00:02:10");
  const programClock = page.getByRole("region", { name: "Program preview" }).locator(".timecode");
  await expect(programClock).toHaveText("00:02:10");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);

  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  const profileIndex = page.getByRole("list", { name: "Delivery profile index", exact: true });
  await profileIndex.getByRole("button", { name: /Master 16:9/ }).click();
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const frameRate = page.getByRole("combobox", { name: "Frame rate", exact: true });
  const outputFormat = page.getByRole("button", { name: "Edit output frame rate", exact: true });
  const back = page.getByRole("button", { name: "Back to timeline", exact: true });
  const openFormat = async () => {
    await timecode.press("Enter");
    await expect(outputFormat).toBeInViewport({ ratio: 1 });
    await outputFormat.press("Enter");
    await expect(frameRate).toBeFocused();
    await expect(frameRate).toBeInViewport({ ratio: 1 });
    const stages = page.getByRole("navigation", { name: "Delivery sections", exact: true });
    await expect.poll(async () => {
      const field = await frameRate.boundingBox();
      const nav = await stages.boundingBox();
      return field && nav ? field.y - nav.y - nav.height : -1;
    }).toBeGreaterThan(0);
    await expect(page.locator(".delivery-profile-index button[aria-pressed=true]")).toContainText("PAL editorial");
  };
  await openFormat();
  await expect(frameRate).toHaveValue("25/1");
  await frameRate.selectOption("30/1");
  await back.press("Enter");
  await expect(timecode).toBeFocused();
  await expect(timecode).toHaveText("00:02:10");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);

  await openFormat();
  await expect(frameRate).toHaveValue("30/1");
  await page.getByRole("button", { name: "Save profile", exact: true }).press("Enter");
  await expect(page.locator(".revision-chip").first()).toHaveText("r" + (Number(revision.slice(1)) + 1));
  await back.press("Enter");
  await expect(timecode).toBeFocused();
  await expect(timecode).toHaveText("00:02:12");
  await expect(programClock).toHaveText("00:02:12");
  await page.screenshot({ path: info.outputPath("timeline-output-rate-390.png") });
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await expect(page.locator(".delivery-profile-index button[aria-pressed=true]")).toContainText("Master 16:9");
});

test("drop-frame timecode is a deliberate display mode, not inferred by fractional fps", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await (await openDeliveryProfileAction(page, "create")).click();
  await page.getByLabel("Profile name").fill("NTSC review");
  await page.getByLabel("Frame rate", { exact: true }).selectOption("30000/1001");
  await page.getByRole("button", { name: "Save profile", exact: true }).click();

  await page.getByRole("button", { name: "Show timeline", exact: true }).click();
  await page.getByLabel("Editor preview timebase").selectOption({ label: "NTSC review (29.97 fps NDF)" });
  const mode = page.getByLabel("Timecode numbering");
  await expect(mode).toHaveValue("ndf");
  const revision = await page.locator(".revision-chip").first().innerText();
  await mode.selectOption("df");
  const timecode = page.locator(".timeline-header .timecode");
  await expect(timecode).toHaveText("00:00;00");
  await page.getByRole("button", { name: "Step forward one frame" }).click();
  await expect(timecode).toHaveText("00:00;01");
  await mode.selectOption("ndf");
  await expect(timecode).toHaveText("00:00:01");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
  await addAndReselectFirstFrameMarker(page);
});

test("markers can be renamed, moved exactly, and removed", async ({ page }, info) => {
  await page.goto("/");
  const revision = page.locator(".revision-chip").first();
  const before = Number((await revision.innerText()).slice(1));
  const markerCount = await page.locator(".timeline-marker").count();
  await page.setViewportSize({ width: 390, height: 844 });
  const cue = page.getByRole("button", { name: "Cue: Problem contrast", exact: true });
  await cue.press("Enter");
  await page.getByRole("button", { name: "Marker", exact: true }).click();
  const created = page.getByRole("button", { name: "Marker: Marker " + (markerCount + 1), exact: true });
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(async () => {
      const [a, b] = await Promise.all([cue.boundingBox(), created.boundingBox()]);
      return Boolean(a && b && a.width >= 24 && b.width >= 24
        && (a.x + a.width <= b.x + 0.1 || b.x + b.width <= a.x + 0.1));
    }).toBe(true);
  }
  await created.click();
  await expect(created).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".timeline-header .timecode")).toHaveText("00:08:00");

  const toggle = page.getByRole("button", { name: "Cues and markers", exact: true });
  await toggle.press("Enter");
  const list = page.getByRole("region", { name: "Cues and markers", exact: true });
  await expect(list).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(list.getByRole("button").first()).toBeFocused();
  const audioCue = list.getByRole("button", { name: /Cue Problem contrast 00:08:00/ });
  await audioCue.press("Enter");
  await expect(cue).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Open audio editor", exact: true })).toHaveCount(0);
  const inspect = list.getByRole("button", { name: "Inspect selected cue", exact: true });
  const cueId = await cue.getAttribute("data-source-id");
  expect(cueId).toBeTruthy();
  await inspect.press("Enter");
  await expect(page.getByRole("textbox", { name: "Cue label " + cueId, exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Back to selected item", exact: true }).press("Enter");
  await expect(audioCue).toBeFocused();
  await expect(page.locator(".timeline-header .timecode")).toHaveText("00:08:00");
  await page.screenshot({ path: info.outputPath("timeline-cues-and-markers-390.png") });

  await audioCue.press("Escape");
  await expect(list).toBeHidden();
  await expect(toggle).toBeFocused();
  await expect(page.locator(".timeline-header .timecode")).toHaveText("00:08:00");

  const crowdedLane = await page.addStyleTag({ content: ".timeline-body .track-area { inline-size: 120px; }" });
  await page.getByRole("button", { name: /^Browse \d+ cues and markers$/ }).first().click();
  await expect(list.locator("button[data-point-id]:focus")).toHaveCount(1);
  await list.getByRole("button", { name: new RegExp("Marker Marker " + (markerCount + 1) + " 00:08:00") }).press("Enter");
  await expect(page.locator(".timeline-header .timecode")).toHaveText("00:08:00");
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await crowdedLane.evaluate(style => style.remove());
  await expect(revision).toHaveText("r" + (before + 1));

  await created.click();
  const id = await created.getAttribute("data-marker-id");
  expect(id).toBeTruthy();
  await page.getByRole("button", { name: "Edit marker", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Edit marker" });
  await editor.getByLabel("Marker name").fill("Picture lock");
  await editor.getByLabel("Marker position").fill("5/2");
  await editor.getByRole("button", { name: "Save marker" }).click();
  await expect(editor).toBeHidden();
  const renamed = page.getByRole("button", { name: "Marker: Picture lock", exact: true });
  await expect(renamed).toHaveAttribute("data-marker-id", id!);
  await expect(revision).toHaveText("r" + (before + 2));
  await renamed.click();
  await expect(page.locator(".timeline-header .timecode")).toHaveText("00:02:15");

  await page.getByRole("button", { name: "Edit marker", exact: true }).click();
  await editor.getByRole("button", { name: "Remove marker", exact: true }).click();
  await expect(renamed).toBeVisible();
  await editor.getByRole("button", { name: "Confirm removal" }).click();
  await expect(editor).toBeHidden();
  await expect(renamed).toHaveCount(0);
  await expect(revision).toHaveText("r" + (before + 3));
});

test("folded Timeline retains the editor clock across an output format visit", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const timeline = page.getByRole("region", { name: "Timeline", exact: true });
  const fold = timeline.getByRole("button", { name: "Hide timeline", exact: true });
  const show = timeline.getByRole("button", { name: "Show timeline", exact: true });
  const ruler = timeline.getByRole("group", { name: "Timeline navigation surface" });
  const clock = timeline.getByRole("button", { name: "Go to timecode", exact: true });
  const revision = page.locator(".command-bar .revision-chip");
  const saved = await revision.innerText();
  await ruler.press("+");
  await fold.press("Enter");
  await expect(show).toBeFocused();
  await expect(ruler).toBeHidden();
  await clock.press("Enter");
  const address = timeline.getByRole("textbox", { name: "Go to timecode", exact: true });
  await address.fill("15.5s");
  await address.press("Enter");
  const exact = await clock.innerText();
  await page.screenshot({ path: info.outputPath("folded-timeline-390.png") });
  await clock.press("Enter");
  await timeline.getByRole("button", { name: "Edit output frame rate", exact: true }).press("Enter");
  await expect(page.getByRole("combobox", { name: "Frame rate", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Back to timeline", exact: true }).press("Enter");
  await expect(clock).toBeFocused();
  await expect(clock).toHaveText(exact);
  await expect(show).toBeVisible();
  await show.press("Enter");
  await expect(fold).toBeFocused();
  await expect(ruler).toBeVisible();
  expect(Number(await ruler.getAttribute("data-view-start"))).toBeLessThanOrEqual(15.5);
  expect(Number(await ruler.getAttribute("data-view-end"))).toBeGreaterThanOrEqual(15.5);
  await expect(revision).toHaveText(saved);
});
