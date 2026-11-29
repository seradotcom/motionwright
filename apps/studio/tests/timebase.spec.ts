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

test("the timeline and canvas use the selected delivery profile's frame duration", async ({ page }) => {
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
  await page.getByRole("button", { name: "Show timeline", exact: true }).click();
  await timebase.selectOption({ label: "PAL editorial (25 fps NDF)" });
  await page.getByRole("button", { name: "Step back one frame" }).click();
  await expect(timecode).toHaveText("00:00:00");
  await page.getByRole("button", { name: "Step forward one frame" }).click();
  await expect(timecode).toHaveText("00:00:01");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);

  await page.getByRole("button", { name: "Canvas", exact: true }).click();
  await expect(page.locator(".motion-playhead .mono")).toHaveText("0.04s / 7.00s");
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await expect(page.locator(".preview-footer")).toContainText("25 fps NDF (editorial)");
  await expect(page.locator(".preview-footer")).toContainText("No render evidence attached");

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
  await expect(page.getByRole("region", { name: "Program preview" }).locator(".timecode")).toHaveText("00:02:10");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
});

test("drop-frame timecode is a deliberate display mode, not inferred by fractional fps", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await page.getByRole("button", { name: "New profile", exact: true }).click();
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

test("markers can be renamed, moved exactly, and removed", async ({ page }) => {
  await page.goto("/");
  const revision = page.locator(".revision-chip").first();
  const before = Number((await revision.innerText()).slice(1));
  const markerCount = await page.locator(".timeline-marker").count();
  await page.getByRole("button", { name: "Marker", exact: true }).click();
  const created = page.getByRole("button", { name: "Marker: Marker " + (markerCount + 1), exact: true });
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
