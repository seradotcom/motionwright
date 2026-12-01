import { writeFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import type { Project } from "../src/types";
import { ScopedChangeService } from "./support/scopedChangeService";

test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN, "A source-built StudioService and actual SQLite are required.");
test.setTimeout(120_000);

const table = (page: Page) => page.getByRole("table", { name: "Creative branches", exact: true });
const row = (page: Page, name: string) => table(page).getByRole("row")
  .filter({ has: page.getByText(name, { exact: true }) });
const revision = (page: Page, number: number) =>
  expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + number);
const historyError = (page: Page) => page.locator(".error-banner");
const clock = (project: Project) => project.scenes.map(({ id, start, duration }) => ({ id, start, duration }));

async function openChanges(page: Page, number: number) {
  await revision(page, number);
  await page.getByRole("button", { name: "Changes", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Changes", exact: true })).toBeVisible();
}

test("History saves disjoint scene edits and rejects a concurrent incompatible timing merge", async ({ page }, info) => {
  const service = await ScopedChangeService.create({
    databasePath: info.outputPath("source-store", "studio.sqlite3"),
    desktopInvokeFixture: true,
  });
  const evidence: Record<string, unknown> = {};
  const failures: unknown[] = [];
  let final: Project | undefined;
  let peer: ScopedChangeService | undefined;

  try {
    let seed = (await service.fixtureBootstrap()).project;
    final = seed;
    for (const name of ["Editorial opening", "Editorial conclusion"]) {
      seed = await service.apply(seed, { type: "add_scene", name, duration_seconds: 5, objective: "Original intent" });
      final = seed;
    }
    const opening = seed.scenes.find(scene => scene.name === "Editorial opening")!;
    const conclusion = seed.scenes.find(scene => scene.name === "Editorial conclusion")!;
    const main = seed.branches.find(branch => branch.id === seed.active_branch)!;
    const reviewed = await service.apply(seed, {
      type: "add_review", kind: "creative", resource: "scene:" + opening.id,
      body: "Opening review tied to the pre-merge composition",
      start: { num: "0", den: "1" }, end: { num: "1", den: "1" }, locale: null, profile_id: null,
    });
    final = reviewed;
    const review = reviewed.reviews.find(item => item.body === "Opening review tied to the pre-merge composition")!;
    expect(review.anchor).toMatchObject({ branch_id: main.id, revision: seed.revision });

    const candidateName = "Disjoint wording";
    const fork = await service.apply(reviewed, { type: "create_branch", name: candidateName });
    final = fork;
    const candidate = fork.branches.find(branch => branch.name === candidateName)!;
    await service.attachFixturePage(page, fork.id);
    await page.goto("/");
    await openChanges(page, fork.revision);
    await row(page, candidateName).getByRole("button", { name: "Checkout", exact: true }).click();
    await revision(page, fork.revision + 1);
    const candidateHead = await service.project(fork.id);
    final = candidateHead;
    expect(candidateHead.active_branch).toBe(candidate.id);

    const child = await service.apply(candidateHead, {
      type: "update_scene_objective", scene_id: opening.id, objective: "Explain the alternate opening",
    });
    final = child;
    await page.reload();
    await openChanges(page, child.revision);
    await row(page, main.name).getByRole("button", { name: "Checkout", exact: true }).click();
    await revision(page, child.revision + 1);
    const mainHead = await service.project(fork.id);
    final = mainHead;
    expect(mainHead.active_branch).toBe(main.id);
    expect(mainHead.scenes.find(scene => scene.id === opening.id)).toEqual(opening);
    const target = await service.apply(mainHead, {
      type: "update_scene_objective", scene_id: conclusion.id, objective: "Retain the main conclusion",
    });
    final = target;
    await page.reload();
    await openChanges(page, target.revision);
    await row(page, candidateName).getByRole("button", { name: "Merge", exact: true }).click();
    await revision(page, target.revision + 1);

    const merged = await service.project(fork.id);
    final = merged;
    expect(merged.generation).toBe(fork.generation);
    expect(merged.active_branch).toBe(main.id);
    expect(clock(merged)).toEqual(clock(seed));
    expect(merged.scenes.find(scene => scene.id === opening.id)?.objective).toBe("Explain the alternate opening");
    expect(merged.scenes.find(scene => scene.id === conclusion.id)?.objective).toBe("Retain the main conclusion");
    expect(merged.branch_workspaces.find(workspace => workspace.branch_id === candidate.id)?.current_state.scenes)
      .toEqual(child.scenes);
    expect(merged.reviews.find(item => item.id === review.id)?.anchor).toEqual(review.anchor);
    expect(merged.merges).toHaveLength(target.merges.length + 1);
    expect(merged.merges.at(-1)).toMatchObject({
      source_branch: candidate.id, target_branch: main.id, base_revision: candidate.base_revision,
      committed_revision: merged.revision,
    });
    await expect(page.getByRole("table", { name: "Merge receipts", exact: true })
      .getByRole("row").filter({ hasText: candidateName })).toContainText("r" + merged.revision);
    evidence.disjoint = { base: reviewed, child, target, merged };

    const timingName = "Alternative timing";
    const timingFork = await service.apply(merged, { type: "create_branch", name: timingName });
    final = timingFork;
    const timingBranch = timingFork.branches.find(branch => branch.name === timingName)!;
    const timingCheckout = await service.apply(timingFork, { type: "checkout_branch", branch_id: timingBranch.id });
    final = timingCheckout;
    const childTiming = await service.apply(timingCheckout, {
      type: "set_scene_duration", scene_id: opening.id, duration: { num: "6", den: "1" },
    });
    final = childTiming;
    const beforePeer = await service.apply(childTiming, { type: "checkout_branch", branch_id: main.id });
    final = beforePeer;
    await page.reload();
    await openChanges(page, beforePeer.revision);

    peer = await service.peer();
    const peerChange = { type: "set_scene_duration", scene_id: opening.id, duration: { num: "7", den: "1" } } as const;
    const current = await peer.apply(beforePeer, peerChange);
    final = current;
    await row(page, timingName).getByRole("button", { name: "Merge", exact: true }).click();
    await expect(historyError(page)).toContainText(/revision|stale|conflict|changed/i);
    const staleRefusal = await historyError(page).innerText();
    expect(await service.project(current.id)).toEqual(current);

    await page.reload();
    await openChanges(page, current.revision);
    await row(page, timingName).getByRole("button", { name: "Merge", exact: true }).click();
    await expect(historyError(page)).toContainText(/semantic merge conflict in: scenes/i);
    const semanticRefusal = await historyError(page).innerText();
    expect(await service.project(current.id)).toEqual(current);
    expect(current.merges).toEqual(merged.merges);
    expect(current.branch_workspaces.find(workspace => workspace.branch_id === timingBranch.id)?.current_state.scenes)
      .toEqual(childTiming.scenes);
    const tail = await service.history(current.id, beforePeer.revision);
    expect(tail.map(event => event.change)).toEqual([peerChange]);
    evidence.timing = { childTiming, beforePeer, current, staleRefusal, semanticRefusal, tail };

    await peer.close();
    await service.close();
    await service.start();
    await page.reload();
    await openChanges(page, current.revision);
    expect(await service.project(current.id)).toEqual(current);
    await expect(page.getByRole("table", { name: "Merge receipts", exact: true })
      .getByRole("row").filter({ hasText: candidateName })).toContainText("r" + merged.revision);
    await expect(page.getByRole("table", { name: "Merge receipts", exact: true }).getByText(timingName, { exact: true }))
      .toHaveCount(0);
    evidence.reopened = await service.project(current.id);
    await page.screenshot({ path: info.outputPath("history-after-reopen.png"), fullPage: true });
  } catch (error) {
    failures.push(error);
  } finally {
    try {
      if (final) final = await service.project(final.id);
      const closed = await service.finalizeClosedStore(info.outputPath("closed-store"), final,
        peer ? [peer] : [], [() => page.close()]);
      evidence.oracle = closed.oracle;
    } catch (error) {
      failures.push(error);
    }
    const path = info.outputPath("history-merge-evidence.json");
    await writeFile(path, JSON.stringify({
      scope: "Actual History merge, StudioService grants and SQLite with synthetic editorial scenes",
      observations: evidence, failures: failures.map(error => String(error)),
      native: "NOT_RUN", product_acceptance: "NOT_RUN",
    }, null, 2), { flag: "wx" });
    await info.attach("history-merge-evidence", { path, contentType: "application/json" });
    await info.attach("closed-store-outcomes", { path: info.outputPath("closed-store-outcomes.json"), contentType: "application/json" });
  }
  if (failures.length) throw new AggregateError(failures, "History merge or closed-store evidence failed");
});
