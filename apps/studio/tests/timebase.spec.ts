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

test("stepping onto an exact fractional cut selects the incoming scene", async ({ page }) => {
  await page.route("**/src/fixture.ts*", async route => {
    const response = await route.fetch(), body = await response.text();
    await route.fulfill({ response, body: body
      + "\nfixtureProject.scenes[0].start={num:'1',den:'10'};fixtureProject.scenes[0].duration={num:'1',den:'5'};"
      + "\nfixtureProject.scenes[1].start={num:'3',den:'10'};"
      + "\nfor (const scene of fixtureProject.scenes.slice(0,2)) { scene.beats=[]; scene.nodes=[]; }"
      + "\nfixtureBootstrap.project=structuredClone(fixtureProject);\n" });
  });
  await page.goto("/");
  const timecode = page.locator(".timeline-header .timecode");
  const sceneName = page.locator(".preview-stage .frame-meta span").first();
  const forward = page.getByRole("button", { name: "Step forward one frame", exact: true });
  const back = page.getByRole("button", { name: "Step back one frame", exact: true });
  await page.locator(".scene-track button").filter({ hasText: "Reasoning is solved" }).press("Enter");
  await expect(timecode).toHaveText("00:00:03");
  for (let frame = 4; frame <= 8; frame++) await forward.click();
  await expect(timecode).toHaveText("00:00:08");
  await expect(sceneName).toHaveText("Reasoning is solved");

  await forward.click();
  await expect(timecode).toHaveText("00:00:09");
  await expect(sceneName).toHaveText("Pixels are brittle", { timeout: 2500 });
  await back.click();
  await expect(sceneName).toHaveText("Reasoning is solved");
});

test("an authored cue one rational tick before a scene cut selects the outgoing scene", async ({ page }) => {
  const denominator = 2n ** 55n;
  const cues = [-1n, 0n, 1n].map((offset, index) => ({
    id: "00000000-0000-4000-8000-00000000000" + (index + 1),
    label: ["Before scene cut", "At scene cut", "After scene cut"][index],
    at: offset === 0n ? { num: "7", den: "1" } : { num: (7n * denominator + offset).toString(), den: denominator.toString() },
    source_segment_id: null, evidence: "manual",
  }));
  expect(cues.map(cue => Number(cue.at.num) / Number(cue.at.den))).toEqual([7, 7, 7]);
  await page.route("**/src/fixture.ts*", async route => {
    const response = await route.fetch(), body = await response.text();
    await route.fulfill({ response, body: body
      + "\nfixtureProject.audio.cues = " + JSON.stringify(cues)
      + ";\nfixtureBootstrap.project = structuredClone(fixtureProject);\n" });
  });
  await page.goto("/");
  const revision = page.locator(".command-bar .revision-chip");
  const before = await revision.innerText();
  const activeScene = page.locator(".preview-stage .frame-meta span").first();
  for (const [label, name] of [
    ["At scene cut", "Pixels are brittle"],
    ["Before scene cut", "Reasoning is solved"],
    ["After scene cut", "Pixels are brittle"],
  ]) {
    const cue = page.getByRole("button", { name: "Cue: " + label, exact: true });
    await cue.press("Enter");
    await expect(cue).toHaveAttribute("aria-pressed", "true");
    await expect(activeScene).toHaveText(name);
    if (label === "Before scene cut") {
      await expect(page.locator(".timeline-header .timecode")).toHaveText("00:06:29");
      await expect(page.getByRole("region", { name: "Program preview" }).locator(".preview-toolbar .timecode")).toHaveText("00:06:29");
      await page.getByRole("button", { name: "Step forward one frame", exact: true }).click();
      await expect(page.locator(".timeline-header .timecode")).toHaveText("00:07:00");
      await expect(activeScene).toHaveText("Pixels are brittle");
    }
  }
  await page.getByRole("button", { name: "Cue: Before scene cut", exact: true }).press("Enter");
  await page.getByRole("button", { name: "Open audio cue", exact: true }).click();
  await expect(page.getByLabel("Cue label " + cues[0].id, { exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Seek to cue Before scene cut", exact: true }).click();
  await expect(page.locator(".timeline-header .timecode")).toHaveText("00:06:29");
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await expect(activeScene).toHaveText("Reasoning is solved");
  await expect(revision).toHaveText(before);
});

test("seeking exact markers samples the same Hold boundary in Program, Canvas, camera, and scoped comparisons", async ({ page }) => {
  const marks = [
    { id: "00000000-0000-4000-8000-000000000501", label: "Before held change",
      at: { num: "299999999999999999", den: "1000000000000000000" } },
    { id: "00000000-0000-4000-8000-000000000502", label: "At held change", at: { num: "3", den: "10" } },
  ];
  expect(marks.map(mark => Number(mark.at.num) / Number(mark.at.den))).toEqual([0.3, 0.3]);
  await page.route("**/src/fixture.ts*", async route => {
    const response = await route.fetch(), body = await response.text();
    await route.fulfill({ response, body: body
      + "\nfixtureProject.scenes[0].start={num:'1',den:'10'};fixtureProject.scenes[0].duration={num:'69',den:'10'};"
      + "\nfixtureProject.scenes[0].nodes[0].opacity=.25;fixtureProject.scenes[0].nodes[0].keyframes=[{at:{num:'1',den:'5'},property:'opacity',value:1,interpolation:'hold'}];"
      + "\nfixtureProject.markers=" + JSON.stringify(marks) + ";fixtureBootstrap.project=structuredClone(fixtureProject);\n" });
  });
  await page.goto("/");
  const revision = page.locator(".command-bar .revision-chip"), before = await revision.innerText();
  const node = '[data-canvas-node-id="018f0000-0000-7000-8000-000000000111"]';
  const program = page.getByRole("img", { name: "Program Canvas editorial study: not native output", exact: true }).locator(node);
  const canvas = page.getByRole("img", { name: "Editable Canvas source composition", exact: true }).locator(node);
  const camera = page.getByRole("img", { name: /Planar camera at .* seconds, selected output profile editorial study/ }).locator(node);
  const beforeComparison = page.getByRole("img", { name: "Before scoped changes", exact: true }).locator(node);
  const afterComparison = page.getByRole("img", { name: "After scoped changes", exact: true }).locator(node);
  for (const [index, mark] of marks.entries()) {
    const expected = index === 0 ? "0.25" : "1";
    const marker = page.getByRole("button", { name: "Marker: " + mark.label, exact: true });
    await marker.press("Enter");
    await expect(program).toHaveAttribute("opacity", expected);
    await page.getByRole("button", { name: "Canvas", exact: true }).click();
    await expect(canvas).toHaveAttribute("opacity", expected);
    await page.getByRole("button", { name: "Arrange objects", exact: true }).click();
    await expect(beforeComparison).toHaveAttribute("opacity", expected);
    await expect(afterComparison).toHaveAttribute("opacity", expected);
    await page.getByRole("button", { name: "Production", exact: true }).click();
    await page.getByRole("button", { name: "Scoped changes", exact: true }).click();
    await marker.press("Enter");
    await expect(beforeComparison).toHaveAttribute("opacity", expected);
    await expect(afterComparison).toHaveAttribute("opacity", expected);
    await page.getByRole("button", { name: "Camera", exact: true }).click();
    await marker.press("Enter");
    await expect(camera).toHaveAttribute("opacity", expected);
    await page.getByRole("button", { name: "Timeline", exact: true }).click();
  }
  await expect(revision).toHaveText(before);
});

test("the timeline and canvas use the selected delivery profile's frame duration", async ({ page }) => {
  await page.goto("/");
  const timecode = page.locator(".timeline-header .timecode");
  const timebase = page.getByLabel("Editor preview timebase");

  await expect(timebase.locator("option:checked")).toContainText("30 fps NDF");
  await page.getByRole("button", { name: "Step forward one frame" }).click();
  await expect(timecode).toHaveText("00:00:01");
  await page.getByRole("button", { name: "Canvas", exact: true }).click();
  await expect(page.locator(".motion-playhead .mono")).toHaveText("0.03s / 7.00s");
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await addAndReselectFirstFrameMarker(page);

  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await page.getByRole("button", { name: "New profile", exact: true }).click();
  await page.getByLabel("Profile name").fill("PAL editorial");
  await page.getByLabel("Frame rate", { exact: true }).selectOption("25/1");
  await page.getByRole("button", { name: "Save profile", exact: true }).click();
  await expect(timebase.locator("option").filter({ hasText: "PAL editorial" })).toHaveCount(1);

  const revision = await page.locator(".revision-chip").first().innerText();
  await timebase.selectOption({ label: "PAL editorial · 25 fps NDF" });
  await page.getByRole("button", { name: "Step back one frame" }).click();
  await expect(timecode).toHaveText("00:00:00");
  await page.getByRole("button", { name: "Step forward one frame" }).click();
  await expect(timecode).toHaveText("00:00:01");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);

  await page.getByRole("button", { name: "Canvas", exact: true }).click();
  await expect(page.locator(".motion-playhead .mono")).toHaveText("0.04s / 7.00s");
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await expect(page.locator(".preview-footer")).toContainText("25 fps NDF · editorial display");
  await expect(page.locator(".preview-footer")).toContainText("No render evidence attached");
});

test("drop-frame timecode is a deliberate display mode, not inferred by fractional fps", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await page.getByRole("button", { name: "New profile", exact: true }).click();
  await page.getByLabel("Profile name").fill("NTSC review");
  await page.getByLabel("Frame rate", { exact: true }).selectOption("30000/1001");
  await page.getByRole("button", { name: "Save profile", exact: true }).click();

  await page.getByLabel("Editor preview timebase").selectOption({ label: "NTSC review · 29.97 fps NDF" });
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
