import { expect, test } from "@playwright/test";
import { readStudioProject } from "./support/scopedPaintMotionJourney";

async function moveCanvasNode(
  page: import("@playwright/test").Page,
  dx: number,
  dy: number,
) {
  const node = page.getByRole("button", { name: "Canvas object Reasoning headline" });
  const rect = await node.boundingBox();
  if (!rect) throw new Error("Expected a visible semantic canvas object");
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
}

test("explicit Auto-key drag commits X/Y atomically without altering base pose", async ({ page }) => {
  await page.goto("/");
  const at = { num: "8", den: "15" };
  const clock = page.getByRole("button", { name: "Go to timecode", exact: true });
  await clock.press("Enter");
  const address = page.getByRole("textbox", { name: "Go to timecode", exact: true });
  await address.fill("16f");
  await address.press("Enter");
  const ordinal = await page.locator(".timeline-marker").count() + 1;
  const marker = page.getByRole("button", { name: "Marker: Marker " + ordinal, exact: true });
  await page.getByRole("button", { name: "Marker", exact: true }).press("Enter");
  await expect(marker).toBeVisible();
  await page.getByRole("button", { name: "Canvas", exact: true }).click();
  const checkbox = page.getByRole("checkbox", { name: "Auto-key position" });
  await expect(checkbox).not.toBeChecked();
  const initialRevision = await page.locator(".revision-chip").first().innerText();
  const baseX = await page.getByLabel("Canvas X").inputValue();
  const baseY = await page.getByLabel("Canvas Y").inputValue();
  const slider = page.getByRole("slider", { name: "Motion playhead" });
  await slider.focus();
  await slider.press("End");
  await expect(page.locator(".motion-playhead")).toContainText("of 7.00 s");
  await expect(page.locator(".revision-chip").first()).toHaveText(initialRevision);

  await marker.press("Enter");
  const keys = () => readStudioProject(page).then(project => project.scenes[0].nodes[0].keyframes);
  await page.getByRole("button", { name: "Add or replace keyframe at playhead", exact: true }).press("Enter");
  await expect.poll(keys).toEqual([expect.objectContaining({ property: "opacity", at })]);
  await checkbox.check();
  await expect(page.getByText("KEYED POSITION")).toBeVisible();
  await moveCanvasNode(page, 24, 12);

  await expect(page.locator(".motion-keyframe-row")).toHaveCount(3);
  await expect.poll(async () => (await keys()).map(key => [key.property, key.at])).toEqual(expect.arrayContaining([
    ["x", at], ["y", at], ["opacity", at],
  ]));
  await expect(page.getByLabel("Canvas X")).toHaveValue(baseX);
  await expect(page.getByLabel("Canvas Y")).toHaveValue(baseY);
  await expect.poll(async () => page.locator(".revision-chip").first().innerText()).not.toBe(initialRevision);

  await page.getByRole("button", { name: "Changes", exact: true }).click();
  const ledger = page.getByRole("table", { name: "Project event journal" });
  await expect(ledger).toContainText("set canvas position keyframe");
  await expect(ledger.getByText("set canvas position keyframe", { exact: true })).toHaveCount(1);
});

test("Auto-key remains opt-in, base editing is distinct, and position locks block gestures", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Canvas", exact: true }).click();
  const checkbox = page.getByRole("checkbox", { name: "Auto-key position" });
  const xBefore = await page.getByLabel("Canvas X").inputValue();
  const revision = await page.locator(".revision-chip").first().innerText();
  await moveCanvasNode(page, 30, 0);
  await expect.poll(async () => page.locator(".revision-chip").first().innerText()).not.toBe(revision);
  await expect(page.locator(".motion-keyframe-row")).toHaveCount(0);
  await expect.poll(async () => page.getByLabel("Canvas X").inputValue()).not.toBe(xBefore);

  await checkbox.check();
  await page.locator(".property-locks").getByRole("button", { name: "position" }).click();
  await expect(page.getByRole("checkbox", { name: "Auto-key position" })).toBeChecked();
  await expect(page.getByRole("button", { name: "Canvas object Reasoning headline" })).toHaveClass(/locked/);
  const lockedRevision = await page.locator(".revision-chip").first().innerText();
  await moveCanvasNode(page, 24, 10);
  await expect(page.locator(".revision-chip").first()).toHaveText(lockedRevision);
  await expect(page.locator(".motion-keyframe-row")).toHaveCount(0);

  await page.locator(".property-locks").getByRole("button", { name: "position" }).click();
  const inspector = page.getByRole("complementary", { name: "Scene details" });
  const openMore = async () => {
    const more = inspector.getByRole("group", { name: "More scene settings", exact: true });
    if (!await more.evaluate(details => (details as HTMLDetailsElement).open)) await more.locator("summary").click();
  };
  await openMore();
  await inspector.getByRole("switch", { name: "Lock position", exact: true }).check();
  await expect(page.getByLabel("Canvas X")).toBeDisabled();
  await expect(page.getByLabel("Canvas X")).toHaveAccessibleDescription("Position is locked for this scene.");
  await expect(checkbox).toBeDisabled();
  await expect(checkbox).toHaveCSS("width", "16px");
  await expect(checkbox).toHaveCSS("height", "16px");

  await page.getByRole("button", { name: "Brief", exact: true }).click();
  await page.getByRole("button", { name: "Canvas", exact: true }).click();
  await expect(page.getByLabel("Canvas X")).toBeDisabled();
  await openMore();
  await inspector.getByRole("switch", { name: "Lock position", exact: true }).uncheck();
  await expect(page.getByLabel("Canvas X")).toBeEnabled();
});
