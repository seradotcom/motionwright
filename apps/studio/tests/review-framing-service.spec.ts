import { expect, test, type Locator, type Page } from "@playwright/test";
import { ScopedChangeService } from "./support/scopedChangeService";

test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN, "A source-built StudioService and SQLite are required.");
const button = (scope: Page | Locator, name: string) => scope.getByRole("button", { name, exact: true });

test("review framing keeps the note profile visible and restores the editor profile on return", async ({ page }, info) => {
  const service = await ScopedChangeService.create({
    databasePath: info.outputPath("studio.sqlite3"), desktopInvokeFixture: true,
  });
  try {
    const baseline = (await service.fixtureBootstrap()).project;
    const [editorProfile, noteProfile] = baseline.deliverables;
    const scene = baseline.scenes[0];
    const authored = await service.apply(baseline, { type: "add_review", kind: "creative",
      resource: "scene:" + scene.id, body: "Check the saved vertical framing", start: scene.start, end: null,
      locale: noteProfile.language, profile_id: noteProfile.id });
    const review = authored.reviews.find(candidate => candidate.body === "Check the saved vertical framing")!;
    const language = noteProfile.language === "fr" ? "en" : "fr";
    const saved = await service.apply(authored, { type: "upsert_deliverable", profile: { ...noteProfile, language } });
    await service.close();
    await service.start();
    await service.attachFixturePage(page, baseline.id);
    await page.goto("/");
    await button(page, "Review").click();
    await page.setViewportSize({ width: 390, height: 844 });

    const timebase = page.getByRole("combobox", { name: "Editor preview timebase", exact: true });
    await timebase.selectOption(editorProfile.id);
    const card = page.locator('[data-review-id="' + review.id + '"]');
    const anchor = button(card, "Open scene " + scene.name);
    await anchor.press("Enter");
    await expect(page.getByRole("region", { name: "Program preview", exact: true })).toBeFocused();
    const framing = page.getByRole("region", { name: "Review framing", exact: true });
    const current = framing.getByRole("group", { name: "Current profile", exact: true });
    const original = framing.getByRole("group", { name: "Saved profile", exact: true });
    const languages = new Intl.DisplayNames("en", { type: "language" });
    await expect(current).toContainText(editorProfile.name);
    await expect(original).toContainText(noteProfile.name);
    await expect(original).toContainText(languages.of(noteProfile.language)!);

    await timebase.selectOption(noteProfile.id);
    await expect(current).toContainText(noteProfile.name);
    await expect(current).toContainText(languages.of(language)!);
    await expect(original).toContainText(languages.of(noteProfile.language)!);
    const clock = page.locator(".timeline-seek-trigger");
    const anchoredTime = await clock.innerText();
    await button(page, "Back to review").press("Enter");
    await expect(anchor).toBeFocused();
    await expect(timebase).toHaveValue(editorProfile.id);
    await expect(clock).toHaveText(anchoredTime);
    expect(await service.project(baseline.id)).toEqual(saved);
    expect(await service.history(baseline.id, saved.revision)).toEqual([]);
  } finally {
    try {
      await page.close();
    } finally {
      await service.close();
    }
  }
});
