import { expect, test, type Page } from "@playwright/test";

type Fixture = {
  calls(command: string): Record<string, unknown>[];
  scenes(): { id: string; name: string }[];
  record(done: number[], joined?: number): void;
  finish(): void;
  fail(code: string, detail: string): void;
  copy(bytes: number[]): void;
  stopped(): void;
  edit(): void;
};
declare global { interface Window { fixture: Fixture } }

/** A fifth of a second of video, 32 x 18. */
const SMALL_VIDEO = "AAAAHGZ0eXBpc29tAAACAGlzb21pc28ybXA0MQAAAAhmcmVlAAABB21kYXSCSYNCQAHwARYMOCQcGEIAADBwAAB+8X6///5h49EpJ4Y/EkKNAE" +
  "d2fmgLrCHzfQW/jsV//q5IwYb+LkrTRgQIJxZz+JqNrOwUF0bK0oX/x+XFqrQ6YLYe5etdi+8kzaQOnawGRDW7bf5906DjwFiQ09zYcQVUBQ65" +
  "Xgk6aYTEAMMIZNzQhYiUlBaWVg3XPwgnD04BtihAhgBAkpwYSUAAAyAAAExUAIYAQJKcGErAAAMgAABDQIYAQJKcGEnAAAMAAAB7no+EiywF22" +
  "5vjJsm8IYAQJKcCEigAAMgAAB/+QeY39Qti2qcGGCGAECSnAhHgAADIAAAfCmd+Z7wsQAAAAM+bW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD" +
  "6AAAAMgAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AAAgAAAmh0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAAMgAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAA" +
  "AAAAAAAAAABAAAAAACAAAAASAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAADIAAAAAAABAAAAAAHgbWRpYQAAACBtZGhkAAAAAAAAAAAAAA" +
  "AAAAA8AAAADABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABi21pbmYAAAAUdm1oZAAAAAEAAAAA" +
  "AAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAUtzdGJsAAAAu3N0c2QAAAAAAAAAAQAAAKt2cDA5AAAAAAAAAAEAAA" +
  "AAAAAAAAAAAAAAAAAAACAAEgBIAAAASAAAAAAAAAABGExhdmM2MC4zMS4xMDIgbGlidnB4LXZwOQAAAAAAAAAAGP//AAAAFHZwY0MBAAAAAAqA" +
  "AQEBAAAAAAAKZmllbAEAAAAAE2NvbHJuY2x4AAEAAQABAAAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAAE4gAAAn2AAAABhzdHRzAAAAAA" +
  "AAAAEAAAAGAAACAAAAABRzdHNzAAAAAAAAAAEAAAABAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAAGAAAAAQAAACxzdHN6AAAAAAAAAAAAAAAGAAAA" +
  "lwAAABAAAAAPAAAAGwAAABkAAAAVAAAAFHN0Y28AAAAAAAAAAQAAACwAAABidWR0YQAAAFptZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYX" +
  "BwbAAAAAAAAAAAAAAAAC1pbHN0AAAAJal0b28AAAAdZGF0YQAAAAEAAAAATGF2ZjYwLjE2LjEwMA==";

const open = async (page: Page) => {
  await page.goto("/tests/fixtures/make-video.html");
  await page.getByRole("button", { name: "Make video", exact: true }).waitFor();
};

test("makes a video, shows each scene and saves it", async ({ page }) => {
  await open(page);
  const scenes = await page.evaluate(() => window.fixture.scenes());
  await page.getByRole("button", { name: "Make video", exact: true }).click();
  const [started] = await page.evaluate(() => window.fixture.calls("start_web_video")) as { request: { request_id: string; deliverable_id: string } }[];
  const [grant] = await page.evaluate(() => window.fixture.calls("issue_effect_grant")) as { request: { effect: string; subject: string } }[];
  expect(grant.request).toMatchObject({ effect: "render_local",
    subject: "web-video:" + started.request.deliverable_id + ":" + started.request.request_id });

  await page.evaluate(() => window.fixture.record([100, 40]));
  const rows = page.getByRole("listitem");
  await expect(rows.nth(0)).toContainText(scenes[0].name);
  await expect(rows.nth(0)).toContainText("Ready");
  await expect(rows.nth(1)).toContainText("40%");
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();

  await page.evaluate(() => window.fixture.finish());
  await expect(page.getByRole("heading", { name: "Your video" })).toBeVisible();
  await expect(page.getByText("0:36, 1920 × 1080, 9.6 MB")).toBeVisible();
  await expect(page.locator("video")).toHaveAttribute("src", /motionwright-media/);
  await expect(page.getByRole("button", { name: "Update video" })).toHaveCount(0);
  await page.getByRole("button", { name: "Save video" }).click();
  await expect(page.getByText("Saved in /videos/Launch.mp4")).toBeVisible();
});

test("plays a copy when the system refuses the app's own address", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Make video", exact: true }).click();
  await page.evaluate(bytes => { window.fixture.copy(bytes); window.fixture.finish(); }, [...Buffer.from(SMALL_VIDEO, "base64")]);
  await expect(page.locator("video")).toHaveAttribute("src", /^blob:/);
  await expect.poll(() => page.locator("video").evaluate((video: HTMLVideoElement) => video.videoWidth)).toBe(32);
});

test("says so when the video cannot play at all", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Make video", exact: true }).click();
  await page.evaluate(() => { window.fixture.copy([0, 0, 0, 12, 102, 116, 121, 112, 105, 115, 111, 109]); window.fixture.finish(); });
  await expect(page.getByText("This video cannot play here. Save it to watch it.")).toBeVisible();
  await expect(page.locator("video")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save video" })).toBeEnabled();
});

test("a finished video is still there after the project changes", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Make video", exact: true }).click();
  await page.evaluate(() => window.fixture.finish());
  await expect(page.getByRole("button", { name: "Save video" })).toBeVisible();
  await page.evaluate(() => window.fixture.edit());
  await expect(page.getByRole("button", { name: "Update video" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save video" })).toBeEnabled();
  await expect(page.getByText("records only the scenes that changed")).toBeVisible();
});

test("names the scene that could not be recorded and opens it", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Make video", exact: true }).click();
  await page.evaluate(() => window.fixture.fail("scene_did_not_render", "ReferenceError: title is not defined (line 12)"));
  const alert = page.getByRole("alert");
  const [scene] = await page.evaluate(() => window.fixture.scenes());
  await expect(alert).toContainText("“" + scene.name + "” could not be recorded");
  await alert.getByText("What the scene reported").click();
  await expect(alert.getByText("title is not defined")).toBeVisible();
  await alert.getByRole("button", { name: "Open the scene" }).click();
  expect(await page.evaluate(() => window.fixture.calls("open-scene"))).toEqual([{ sceneId: scene.id }]);
  await expect(page.getByRole("button", { name: "Make it again" })).toBeEnabled();
});

test("can be stopped and says what is kept", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Make video", exact: true }).click();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeDisabled();
  await page.evaluate(() => window.fixture.stopped());
  await expect(page.getByText("The finished scenes are kept")).toBeVisible();
});
