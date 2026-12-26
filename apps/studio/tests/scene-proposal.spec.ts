import { expect, test, type Page } from "@playwright/test";
import { serveScenes } from "./scenePages";

type Proposals = { shared(): any[]; reviews(): any[]; leave(scenes: unknown[], limits?: unknown): void };
type Free = { current: { number: number; author: string; note: string } };
const reviews = (page: Page) => page.evaluate(() => (window as unknown as { proposals: Proposals }).proposals.reviews());
const shared = (page: Page) => page.evaluate(() => (window as unknown as { proposals: Proposals }).proposals.shared());
const saved = (page: Page) => page.evaluate(() => (window as unknown as { freeScene: { free(): Free; scenes(): { id: string; name: string }[] } }).freeScene.scenes());
const free = (page: Page) => page.evaluate(() => (window as unknown as { freeScene: { free(): Free } }).freeScene.free());

async function open(page: Page, limits?: (id: string) => unknown) {
  await serveScenes(page);
  await page.goto("/tests/fixtures/scene-proposal.html");
  await page.getByRole("textbox", { name: "Editing instruction" }).waitFor();
  const [scene] = await saved(page);
  await page.evaluate(({ id, limits }) => (window as unknown as { proposals: Proposals }).proposals.leave([
    { scene_id: id, version: 1, note: "Red card", code: { files: [{ path: "index.html", text: '<!doctype html><html><head></head><body><div id="card" style="position:absolute;inset:200px;background:rgb(200, 0, 0)"></div></body></html>' }] } },
    { new: { name: "Closing" }, seconds: 2, note: "Last shot", code: { files: [{ path: "index.html", text: '<!doctype html><html><head></head><body><h1 id="end">The end</h1></body></html>' }] } },
  ], limits), { id: scene!.id, limits: limits?.(scene!.id) });
  await page.getByRole("button", { name: /^Proposals, 1 waiting/ }).click({ timeout: 10_000 });
  await page.getByRole("button", { name: "Review", exact: true }).click();
  return page.getByRole("dialog", { name: "Proposal from Codex" });
}

test("a proposal plays before anything is saved, and applies as one step", async ({ page }) => {
  const review = await open(page);
  const picture = review.frameLocator(".scene-frame[data-shown]");
  await expect(picture.locator("#card")).toHaveCSS("background-color", "rgb(200, 0, 0)");
  await review.getByRole("button", { name: "Now", exact: true }).click();
  await expect(picture.locator("#card")).toHaveCSS("background-color", "rgb(30, 144, 255)");
  await review.getByRole("button", { name: "Proposed", exact: true }).click();
  await review.getByRole("button", { name: /Closing/ }).click();
  await expect(picture.locator("#end")).toHaveText("The end");
  expect((await free(page)).current.number).toBe(1);

  const before = (await saved(page)).length;
  await review.getByRole("button", { name: "Apply 2 scenes" }).click();
  await expect(review).toBeHidden();
  expect((await free(page)).current).toMatchObject({ number: 2, author: "agent", note: "Red card" });
  expect((await saved(page)).at(-1)!.name).toBe("Closing");
  await expect.poll(() => reviews(page)).toMatchObject([{ proposal_id: "p1", state: "applied" }]);

  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(async () => (await saved(page)).length).toBe(before);
});

test("what is outside the limits is left out and named", async ({ page }) => {
  const review = await open(page, id => ({ scenes: [id], new_scenes: "none" }));
  await expect(review.getByText("One part is outside your limits and will not be applied")).toBeVisible();
  await expect(review.getByText("Closing: You asked for no new scenes.")).toBeVisible();
  const before = (await saved(page)).length;
  await review.getByRole("button", { name: "Apply", exact: true }).click();
  await expect.poll(async () => (await free(page)).current.number).toBe(2);
  expect((await saved(page)).length).toBe(before);
});

test("a request carries the scope and the limits that were chosen", async ({ page }) => {
  await serveScenes(page);
  await page.goto("/tests/fixtures/scene-proposal.html");
  const scope = page.getByRole("combobox", { name: "Editing scope" });
  await expect(scope).toHaveValue("code");
  await page.getByRole("textbox", { name: "Editing instruction" }).fill("Make it livelier");
  await page.getByRole("checkbox", { name: "Keep the length" }).check();
  await page.getByRole("button", { name: "Share request" }).click();
  await expect.poll(async () => (await shared(page)).length).toBe(1);
  const [scene] = await saved(page), [request] = await shared(page);
  expect(request.limits).toMatchObject({ scenes: [scene!.id], new_scenes: "none" });
  expect(request.scenes).toHaveLength(1);

  await scope.selectOption("film");
  await page.getByRole("checkbox", { name: "Keep the length" }).uncheck();
  await page.getByRole("textbox", { name: "Editing instruction" }).fill("Make the whole film");
  await page.getByRole("button", { name: "Share request" }).click();
  await expect.poll(async () => (await shared(page)).length).toBe(2);
  expect((await shared(page))[1]).not.toHaveProperty("limits");
});

test("an agent sees its scenes only after the person lets it, and is not asked about again", async ({ page }) => {
  const host = <T,>(name: string, ...args: unknown[]) => page.evaluate(([name, args]) =>
    ((window as unknown as { proposals: Record<string, (...args: unknown[]) => unknown> }).proposals[name as string]!)(...args as unknown[]), [name, args] as const) as Promise<T>;
  await serveScenes(page);
  await page.goto("/tests/fixtures/scene-proposal.html");
  await page.getByRole("textbox", { name: "Editing instruction" }).waitFor();
  await host("ask", "look-1");
  const question = page.getByRole("alertdialog", { name: "Codex wants to see its scenes" });
  await expect(question).toContainText("They can show your photos and footage");
  expect(await host("taken")).toEqual([]);
  await question.getByRole("button", { name: "Let it see" }).click();
  await expect(question).toHaveCount(0);
  await expect.poll(async () => (await host<{ look_id: string; effect_grant: string }[]>("taken")).map(look => look.look_id)).toEqual(["look-1"]);
  await host("ask", "look-2");
  await expect.poll(async () => (await host<unknown[]>("taken")).length).toBe(2);
  await expect(question).toHaveCount(0);
});
