import { expect, test, type Page } from "@playwright/test";

type Fixture = {
  calls(command: string): Record<string, unknown>[];
  scenes(): { id: string; name: string }[];
  record(done: number[], joined?: number): void;
  finish(): void;
  fail(code: string, detail: string): void;
  stopped(): void;
  edit(): void;
};
declare global { interface Window { fixture: Fixture } }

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
