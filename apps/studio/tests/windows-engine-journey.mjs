import { chromium, expect } from "@playwright/test";
import { join } from "node:path";

// The first time a person opens the application: it downloads its engine and makes a video.
const [evidence] = process.argv.slice(2);
if (process.platform !== "win32" || process.env.GITHUB_ACTIONS !== "true" || !evidence) {
  throw new Error("This walkthrough requires the Windows Actions runner and a folder for its pictures.");
}

const ENDPOINT = "http://127.0.0.1:19384";
const MINUTE = 60_000;
await expect.poll(() => fetch(ENDPOINT + "/json/version", { signal: AbortSignal.timeout(1_000) })
  .then(answer => answer.ok, () => false), { timeout: MINUTE, message: "The application must open its window." }).toBe(true);
const browser = await chromium.connectOverCDP(ENDPOINT, { timeout: 10_000 });
try {
  const pages = () => browser.contexts().flatMap(context => context.pages())
    .filter(page => /^https?:\/\/tauri\.localhost(?:\/|$)/.test(page.url()));
  await expect.poll(() => pages().length, { timeout: MINUTE }).toBe(1);
  const [page] = pages();
  page.setDefaultTimeout(30_000);
  const button = name => page.getByRole("button", { name, exact: true });
  const width = () => page.evaluate(() => innerWidth);
  const picture = name => page.screenshot({ path: join(evidence, name + ".png") });

  try {
    // A fast connection can finish before this walkthrough reaches the window.
    const example = button("Create editable motion example");
    const start = button("Start working");
    await start.or(example).first().waitFor();
    await picture("app-1-open");
    if (await start.isVisible()) {
      console.log("windows-first-open=DOWNLOADING");
      expect(await width()).toBeLessThan(500);
      await start.click({ timeout: 5_000 }).catch(() => {});
    }
    // The small window of the download takes the size of the Studio.
    await expect.poll(width).toBeGreaterThan(900);
    await example.click();
    await button("Finish later").click();

    await button("Deliver").click();
    // The button waits for the engine.
    await button("Make video").click({ timeout: 10 * MINUTE });
    await expect(page.getByRole("heading", { name: "Your video" })).toBeVisible({ timeout: 10 * MINUTE });
    const video = page.locator("video.make-video-player");
    await expect.poll(() => video.evaluate(element => element.videoWidth), { timeout: 30_000 }).toBe(640);
    await video.evaluate(element => { element.muted = true; return element.play(); });
    await expect.poll(() => video.evaluate(element => element.currentTime), { timeout: 30_000 }).toBeGreaterThan(1);
    console.log("windows-make-video=PASS");
  } finally {
    await picture("app-2-end").catch(() => {});
  }
} finally {
  await browser.close();
}
