import { expect, test } from "@playwright/test";
import { ScopedChangeService } from "./support/scopedChangeService";

test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN, "Source-built StudioService is required.");
test.setTimeout(120_000);

test("a situated review retains and reopens the exact point just before a frame boundary", async ({ page }, info) => {
  const service = await ScopedChangeService.create({
    databasePath: info.outputPath("service", "studio.sqlite3"), desktopInvokeFixture: true,
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const revision = page.locator(".command-bar .revision-chip");
  const timecode = page.locator(".timeline-header .timecode");
  try {
    const original = (await service.fixtureBootstrap()).project;
    const at = { num: "36028797018963967", den: "36028797018963968" };
    expect(Number(at.num) / Number(at.den)).toBe(1);
    const markerLabel = "Before the second";
    const marked = await service.apply(original, { type: "add_marker", at, label: markerLabel });
    expect(marked.markers.find(marker => marker.label === markerLabel)?.at).toEqual(at);

    await service.attachFixturePage(page, marked.id);
    await page.goto("/");
    await expect(revision).toHaveText("r" + marked.revision);
    await button("Review").click();
    await button("Marker: " + markerLabel).press("Enter");
    await expect(timecode).toHaveText("00:00:29");
    await page.getByLabel("Review resource scope", { exact: true }).selectOption("project");
    await page.getByLabel("Review time anchor", { exact: true }).selectOption("playhead");
    const body = "Review the last instant before one second";
    await page.getByLabel("Review comment", { exact: true }).fill(body);
    await button("Add anchored review").click();
    await expect(revision).toHaveText("r" + (marked.revision + 1));

    const saved = await service.project(marked.id);
    expect(saved.reviews.find(review => review.body === body)?.anchor).toMatchObject({
      resource: "project:" + marked.id, revision: marked.revision, start: at, end: null,
    });
    const events = await service.history(marked.id, marked.revision);
    expect(events).toHaveLength(1);
    expect(events[0].change).toMatchObject({ type: "add_review", start: at, end: null });

    await service.close();
    await service.start();
    await page.reload();
    await expect(revision).toHaveText("r" + saved.revision);
    expect(await service.project(marked.id)).toEqual(saved);
    await button("Review").click();
    await expect(timecode).not.toHaveText("00:00:29");
    await button("Seek to review time: " + body).click();
    await expect(timecode).toHaveText("00:00:29");
    expect(await service.project(marked.id)).toEqual(saved);
    expect(await service.history(marked.id, marked.revision)).toEqual(events);
  } finally {
    await service.close();
  }
});
