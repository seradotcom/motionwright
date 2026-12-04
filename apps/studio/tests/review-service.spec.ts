import { openDeliveryProfilePicker } from "./support/deliveryProfileActions";
import { writeFile } from "node:fs/promises";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import type { Change, Project } from "../src/types";
import { ScopedChangeService, type StoreFinalization } from "./support/scopedChangeService";

// Actual App -> api.ts -> source-built StudioService -> SQLite and journal.
// Arrangement is synthetic; saved state, grants, original replies and closed-store
// observations are real. This suite has no simulated persistence fallback.
test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN,
  "A source-built studio_review_session and real SQLite are required.");
test.setTimeout(120_000);
declare global { interface Window { __REVIEW_SERVICE_RESTORE__?: () => void } }
const button = (scope: Page | Locator, name: string) => scope.getByRole("button", { name, exact: true });
const comment = (page: Page) => page.getByLabel("Review comment", { exact: true });
async function revision(page: Page, value: number) {
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + value);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}
async function openReview(page: Page, sceneName: string) {
  await button(page, "Canvas").click();
  await page.locator(".tree-row").filter({ has: page.getByText(sceneName, { exact: true }) }).click();
  await button(page, "Review").click();
  await expect(page.getByRole("heading", { name: "Review", exact: true })).toBeVisible();
}
interface ApplyArgs extends Record<string, unknown> {
  request: { project_id: string; generation: string; revision: number; request_id: string; effect_grant: string; change: Change };
}
function applies(service: ScopedChangeService): ApplyArgs[] {
  return service.transcript.filter(entry => entry.direction === "request" && "command" in entry.payload && entry.payload.command === "apply_change")
    .map(entry => ("args" in entry.payload ? entry.payload.args : undefined) as ApplyArgs);
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject };
}
function holdReply(service: ScopedChangeService, type: "add_review" | "resolve_review") {
  const original = service.invoke.bind(service), release = deferred<void>(), observed = deferred<Project>(), finished = deferred<void>();
  void observed.promise.catch(() => undefined);
  let armed = true, matched = false;
  service.invoke = async <T = unknown>(command: string, args: Record<string, unknown> = {}): Promise<T> => {
    const request = args.request as ApplyArgs["request"] | undefined;
    if (!armed || command !== "apply_change" || request?.change.type !== type) return original<T>(command, args);
    armed = false; matched = true;
    try { const actual = await original<Project>(command, args); observed.resolve(actual); await release.promise; return actual as T; }
    catch (reason) { observed.reject(reason); throw reason; }
    finally { finished.resolve(); }
  };
  return { observed: observed.promise, release: () => release.resolve(), async dispose() {
    service.invoke = original; release.resolve(); if (matched) await finished.promise;
  } };
}
async function ownCopy(page: Page, project: Project, resource: string) {
  return page.evaluate(scope => {
    const encoded = encodeURIComponent(scope), writer = sessionStorage.getItem("motionwright.review-writer.v1:" + encoded);
    if (!writer) throw new Error("No verified Review writer pointer");
    const key = "motionwright.review-recovery.v1:" + encoded + ":" + writer, raw = localStorage.getItem(key);
    if (raw === null) throw new Error("No original Review recovery bytes");
    return { key, raw, value: JSON.parse(raw) };
  }, JSON.stringify([project.id, project.generation, project.active_branch, "comment", resource]));
}
const detail = (reason: unknown) => reason instanceof Error
  ? { name: reason.name, message: reason.message, stack: reason.stack } : { message: String(reason) };
interface ReviewCase {
  peers: ScopedChangeService[];
  service: ScopedChangeService; baseline: Project; sceneId: string; sceneName: string; reviewId: string; alternativeId: string;
  applyCount: number; observations: Record<string, unknown>; cleanup: (() => Promise<unknown>)[];
  observe(label: string): Promise<Project>;
  restart(expected: Project): Promise<void>;
}
async function withReview(page: Page, info: TestInfo, run: (value: ReviewCase) => Promise<void>) {
  const service = await ScopedChangeService.create({ databasePath: info.outputPath("service", "studio.sqlite3"), desktopInvokeFixture: true });
  const observations: Record<string, unknown> = {}, cleanup: (() => Promise<unknown>)[] = [], failures: unknown[] = [];
  const peers: ScopedChangeService[] = [];
  let final: Project | undefined, projectId: string | undefined, primary: { reason: unknown } | undefined, custody: StoreFinalization | undefined;
  page.on("dialog", dialog => dialog.accept());
  try {
    const initial = (await service.fixtureBootstrap()).project; projectId = initial.id; final = initial;
    const sceneName = "Review recovery source";
    const expanded = await service.apply(initial, { type: "add_scene", name: sceneName, objective: "Keep exact author review intent", duration_seconds: 5 });
    final = expanded;
    const scene = expanded.scenes.find(item => !initial.scenes.some(prior => prior.id === item.id));
    if (!scene) throw new Error("The real service did not create the arranged Review scene.");
    const reviewed = await service.apply(expanded, { type: "add_review", kind: "creative", resource: "scene:" + scene.id,
      body: "Existing review for resolution custody", start: null, end: null, locale: null, profile_id: null });
    final = reviewed;
    const reviewId = reviewed.reviews.find(item => !expanded.reviews.some(prior => prior.id === item.id))?.id;
    if (!reviewId) throw new Error("The real service did not create the arranged anchored review.");
    const branched = await service.apply(reviewed, { type: "create_branch", name: "Explicit Review alternative" });
    final = branched;
    const alternativeId = branched.branches.find(item => !reviewed.branches.some(prior => prior.id === item.id))?.id;
    if (!alternativeId) throw new Error("The real service did not create the arranged alternative.");
    const alternate = await service.apply(branched, { type: "checkout_branch", branch_id: alternativeId });
    const edited = await service.apply(alternate, { type: "update_scene_objective", scene_id: scene.id, objective: "A distinct saved alternative for editorial review" });
    const baseline = await service.apply(edited, { type: "checkout_branch", branch_id: reviewed.active_branch });
    final = baseline; observations.baseline = baseline;
    const checkpoints: { label: string; project: Project; journal: Awaited<ReturnType<typeof service.history>> }[] = [];
    observations.checkpoints = checkpoints;
    const observe = async (label: string) => {
      final = await service.project(baseline.id);
      checkpoints.push({ label, project: final, journal: await service.history(baseline.id, baseline.revision) }); return final;
    };
    await service.attachFixturePage(page, baseline.id); await page.goto("/"); await revision(page, baseline.revision);
    await openReview(page, sceneName);
    const restart = async (expected: Project) => {
      await service.close(); await service.start(); await page.reload(); await revision(page, expected.revision); await openReview(page, sceneName);
      expect(await observe("new service process and actual App reopen")).toEqual(expected);
    };
    await run({ service, peers, baseline, sceneId: scene.id, sceneName, reviewId, alternativeId,
      applyCount: applies(service).length, observations, cleanup, observe, restart });
  } catch (reason) { primary = { reason }; failures.push(reason); }
  finally {
    for (const action of cleanup) { try { await action(); } catch (reason) { failures.push(reason); } }
    if (projectId) { try { final = await service.project(projectId); } catch (reason) { failures.push(reason); } }
    try { custody = await service.finalizeClosedStore(info.outputPath("closed-store"), final, peers, [() => page.close()]); }
    catch (reason) { failures.push(reason); }
    try {
      const path = info.outputPath("review-service-evidence.json");
      await writeFile(path, JSON.stringify({
        scope: "actual App + api.ts + source-built StudioService + grants + SQLite + contiguous journal",
        arrangement: "synthetic scene, review and alternative authored through real service changes",
        exclusions: ["installed Tauri", "native application or media execution", "human acceptance"],
        observations, final, canonicalOracle: custody?.oracle, primaryFailure: primary === undefined ? null : detail(primary.reason),
        failures: failures.map(detail), service: { databasePath: service.databasePath, binaryPath: service.binaryPath,
          transcript: service.transcript, processExits: service.processExits, lifecycleTaints: service.lifecycleTaints, stderr: service.stderr },
        peers: peers.map(peer => ({ databasePath: peer.databasePath, binaryPath: peer.binaryPath,
          transcript: peer.transcript, processExits: peer.processExits, lifecycleTaints: peer.lifecycleTaints, stderr: peer.stderr })),
      }, null, 2));
      await info.attach("review-service-evidence", { path, contentType: "application/json" });
      await info.attach("closed-store-outcomes", { path: info.outputPath("closed-store-outcomes.json"), contentType: "application/json" });
    } catch (reason) { failures.push(reason); }
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1) throw new AggregateError(failures, "Review scenario and store finalization retained separate failures", { cause: primary?.reason });
  }
}

test("review raw range survives actual App navigation and reload before one exact SQLite commit and restart", async ({ page }, info) => {
  await withReview(page, info, async ({ service, baseline, sceneName, applyCount, observe, restart }) => {
    await page.getByLabel("Review resource scope", { exact: true }).selectOption("project");
    await comment(page).fill("  Authored review retained exactly before explicit submit  ");
    await page.getByLabel("Review time anchor", { exact: true }).selectOption("range");
    await page.getByLabel("Review range start", { exact: true }).fill("1e");
    await page.getByLabel("Review range end", { exact: true }).fill("1001/");
    await button(page, "Brief").click(); await openReview(page, sceneName);
    await page.getByLabel("Review resource scope", { exact: true }).selectOption("project");
    await expect(comment(page)).toHaveValue("  Authored review retained exactly before explicit submit  ");
    await page.reload(); await openReview(page, sceneName);
    await page.getByLabel("Review resource scope", { exact: true }).selectOption("project");
    await expect(page.getByLabel("Review range start", { exact: true })).toHaveValue("1e");
    await expect(page.getByLabel("Review range end", { exact: true })).toHaveValue("1001/");
    await expect(button(page, "Add anchored review")).toBeDisabled();
    expect(await observe("raw input has no saved effect")).toEqual(baseline); expect(applies(service)).toHaveLength(applyCount);
    await page.getByLabel("Review range start", { exact: true }).fill("1001/30000");
    await page.getByLabel("Review range end", { exact: true }).fill("1/2");
    await button(page, "Add anchored review").click(); await revision(page, baseline.revision + 1);
    await expect(comment(page)).toHaveValue("");
    const saved = await observe("explicit exact-time review");
    const added = saved.reviews.filter(item => !baseline.reviews.some(prior => prior.id === item.id));
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ body: "Authored review retained exactly before explicit submit", status: "open",
      anchor: { resource: "project:" + baseline.id, branch_id: baseline.active_branch, revision: baseline.revision,
        start: { num: "1001", den: "30000" }, end: { num: "1", den: "2" } } });
    expect((await service.history(baseline.id, baseline.revision)).map(event => event.change.type)).toEqual(["add_review"]);
    await restart(saved);
    await page.locator(".tree-row").first().click();
    const history = page.getByRole("region", { name: "Review history", exact: true });
    await button(history, "Open scene " + sceneName).press("Enter");
    const program = page.getByRole("region", { name: "Program preview", exact: true });
    await expect(program).toBeFocused();
    await expect(program).toBeInViewport();
    await expect(page.locator(".tree-row.selected")).toContainText(sceneName);
    await revision(page, saved.revision);
    expect(await observe("open the saved review source without an edit")).toEqual(saved);
    const clock = page.locator(".timeline-seek-trigger");
    const frame = await clock.innerText();
    await button(page, "Back to review").press("Enter", { timeout: 5000 });
    const savedAnchor = button(history, "Open scene " + sceneName);
    await expect(savedAnchor).toBeFocused();
    await expect(savedAnchor).toBeInViewport();
    await expect(clock).toHaveText(frame);
    await expect(button(page, "Back to review")).toHaveCount(0);
    expect(await observe("return to the same saved review without an edit")).toEqual(saved);

    const rangedReview = added[0];
    await button(page.locator(".command-bar"), "Show timeline").press("Enter");
    await button(page, "review: open \u00b7 " + rangedReview.body).press("Enter");
    const rangeFrame = await clock.innerText();
    await button(page, "Open review").press("Enter");
    const rangedNote = page.locator(`[data-review-id="${rangedReview.id}"]`);
    await expect(rangedNote).toBeFocused();
    await expect(rangedNote).toBeInViewport();
    await button(page, "Open review").press("Enter");
    await expect(rangedNote).toBeFocused();
    await expect(clock).toHaveText(rangeFrame);
    await button(page, "Step forward one frame").click();
    await button(page, "Back to selected item").press("Enter");
    const reviewItem = button(page, "review: open \u00b7 " + rangedReview.body);
    await expect(reviewItem).toBeFocused();
    await expect(clock).toHaveText(rangeFrame);
    expect(await observe("round trip the exact saved timeline review without an edit")).toEqual(saved);
    expect(applies(service)).toHaveLength(applyCount + 1);
  });
});
test("a held original review reply preserves later input before a distinct granted save", async ({ page }, info) => {
  await withReview(page, info, async ({ service, baseline, sceneName, applyCount, cleanup, observe, restart }) => {
    const hold = holdReply(service, "add_review"); cleanup.push(hold.dispose);
    await comment(page).fill("Submitted comment A"); await button(page, "Add anchored review").click();
    await hold.observed;
    await button(page, "Brief").click(); await openReview(page, sceneName);
    await comment(page).fill("  Later comment B  "); hold.release();
    await revision(page, baseline.revision + 1); await expect(comment(page)).toHaveValue("  Later comment B  ");
    await button(page, "Add anchored review").click(); await revision(page, baseline.revision + 2);
    await expect(comment(page)).toHaveValue("");
    const saved = await observe("original receipt and separate later comment"), actions = applies(service).slice(applyCount);
    expect(saved.reviews.filter(item => ["Submitted comment A", "Later comment B"].includes(item.body))).toHaveLength(2);
    expect(actions).toHaveLength(2);
    expect(actions.map(value => value.request.revision)).toEqual([baseline.revision, baseline.revision + 1]);
    expect(actions[1].request.request_id).not.toBe(actions[0].request.request_id);
    expect(actions[1].request.effect_grant).not.toBe(actions[0].request.effect_grant);
    await restart(saved);
  });
});
test("a committed but lost review reply remains UNKNOWN through explicit saved-history inspection and a separate intent", async ({ page }, info) => {
  await withReview(page, info, async ({ service, baseline, sceneId, sceneName, applyCount, observations, cleanup, observe, restart }) => {
    const original = service.invoke.bind(service); let armed = true;
    cleanup.push(async () => { service.invoke = original; });
    service.invoke = async <T = unknown>(command: string, args: Record<string, unknown> = {}): Promise<T> => {
      const request = args.request as ApplyArgs["request"] | undefined;
      if (!armed || command !== "apply_change" || request?.change.type !== "add_review") return original<T>(command, args);
      armed = false;
      observations.originalReturnedProject = await original<Project>(command, args);
      throw new Error("Original review reply delivery was lost after the actual service committed");
    };
    await comment(page).fill("Original uncertain comment A"); await button(page, "Add anchored review").click();
    await expect(page.getByRole("status").filter({ hasText: "Original review outcome UNKNOWN" })).toHaveCount(1);
    await comment(page).fill("  Separate author comment B  ");
    await page.reload(); await openReview(page, sceneName);
    await expect(comment(page)).toHaveValue("  Separate author comment B  ");
    await expect(button(page, "Add anchored review")).toBeDisabled();
    const prior = await ownCopy(page, baseline, "scene:" + sceneId);
    expect(prior.value.draft.pending.outcome).toBe("UNKNOWN");
    const before = await observe("committed original remains unacknowledged in editor");
    expect(before.revision).toBe(baseline.revision + 1); expect(applies(service)).toHaveLength(applyCount + 1);
    await button(page, "Read saved review and history").click();
    await expect(page.getByRole("region", { name: "Saved review outcome", exact: true }))
      .toContainText("do not identify or acknowledge the original request");
    await button(page, "Keep original attempt and start a separate review").click();
    expect(await page.evaluate(key => localStorage.getItem(key), prior.key)).toBe(prior.raw);
    expect(await service.project(baseline.id)).toEqual(before); expect(applies(service)).toHaveLength(applyCount + 1);
    await button(page, "Add anchored review").click(); await revision(page, before.revision + 1);
    const saved = await observe("new explicitly authored review"), actions = applies(service).slice(applyCount);
    expect(actions).toHaveLength(2); expect(actions[1].request.request_id).not.toBe(actions[0].request.request_id);
    expect(actions[1].request.effect_grant).not.toBe(actions[0].request.effect_grant);
    expect(saved.reviews.filter(item => ["Original uncertain comment A", "Separate author comment B"].includes(item.body))).toHaveLength(2);
    expect(await page.evaluate(key => localStorage.getItem(key), prior.key)).toBe(prior.raw);
    observations.originalUnknownCopy = prior; await restart(saved);
  });
});
test("ABA author input survives lost review reply, inspection, separate save and SQLite restart", async ({ page }, info) => {
  await withReview(page, info, async ({ service, baseline, sceneId, sceneName, applyCount, observations, cleanup, observe, restart }) => {
    const original = service.invoke.bind(service); let armed = true;
    cleanup.push(async () => { service.invoke = original; });
    service.invoke = async <T = unknown>(command: string, args: Record<string, unknown> = {}): Promise<T> => {
      const request = args.request as ApplyArgs["request"] | undefined;
      if (!armed || command !== "apply_change" || request?.change.type !== "add_review") return original<T>(command, args);
      armed = false;
      observations.originalReturnedProject = await original<Project>(command, args);
      throw new Error("Original review reply delivery was lost after the actual service committed");
    };
    await comment(page).fill("Original uncertain comment A"); await button(page, "Add anchored review").click();
    await expect(page.getByRole("status").filter({ hasText: "Original review outcome UNKNOWN" })).toHaveCount(1);
    await comment(page).fill("  Separate author comment B  ");
    await comment(page).fill("Original uncertain comment A");
    await page.reload(); await openReview(page, sceneName);
    await expect(comment(page)).toHaveValue("Original uncertain comment A");
    await expect(button(page, "Add anchored review")).toBeDisabled();
    const prior = await ownCopy(page, baseline, "scene:" + sceneId);
    expect(prior.value.draft.pending.outcome).toBe("UNKNOWN");
    const before = await observe("committed original remains unacknowledged in editor");
    expect(before.revision).toBe(baseline.revision + 1); expect(applies(service)).toHaveLength(applyCount + 1);
    await button(page, "Read saved review and history").click();
    await expect(page.getByRole("region", { name: "Saved review outcome", exact: true }))
      .toContainText("do not identify or acknowledge the original request");
    await button(page, "Keep original attempt and start a separate review").click();
    await expect(comment(page)).toHaveValue("Original uncertain comment A");
    expect(await page.evaluate(key => localStorage.getItem(key), prior.key)).toBe(prior.raw);
    expect(await service.project(baseline.id)).toEqual(before); expect(applies(service)).toHaveLength(applyCount + 1);
    await button(page, "Add anchored review").click(); await revision(page, before.revision + 1);
    const saved = await observe("new explicitly authored review"), actions = applies(service).slice(applyCount);
    expect(actions).toHaveLength(2); expect(actions[1].request.request_id).not.toBe(actions[0].request.request_id);
    expect(actions[1].request.effect_grant).not.toBe(actions[0].request.effect_grant);
    expect(saved.reviews.filter(item => item.body === "Original uncertain comment A")).toHaveLength(2);
    const history = await service.history(baseline.id, baseline.revision);
    expect(history.map(event => event.change.type)).toEqual(["add_review", "add_review"]);
    expect(await page.evaluate(key => localStorage.getItem(key), prior.key)).toBe(prior.raw);
    observations.originalUnknownCopy = prior; await restart(saved);
  });
});
test("denied review custody prevents any SQLite mutation until a confirmed copy and explicit save", async ({ page }, info) => {
  await withReview(page, info, async ({ service, baseline, sceneName, applyCount, cleanup, observe, restart }) => {
    await page.evaluate(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key.startsWith("motionwright.review-recovery.v1:")) throw new DOMException("quota", "QuotaExceededError");
        return original.call(this, key, value);
      };
      window.__REVIEW_SERVICE_RESTORE__ = () => { Storage.prototype.setItem = original; };
    });
    cleanup.push(async () => { if (!page.isClosed()) await page.evaluate(() => window.__REVIEW_SERVICE_RESTORE__?.()); });
    await comment(page).fill("  Kept despite denied recovery storage  ");
    await expect(button(page, "Add anchored review")).toBeDisabled();
    await button(page, "Brief").click(); await openReview(page, sceneName);
    await expect(comment(page)).toHaveValue("  Kept despite denied recovery storage  ");
    expect(await observe("no custody means no request")).toEqual(baseline); expect(applies(service)).toHaveLength(applyCount);
    await page.evaluate(() => window.__REVIEW_SERVICE_RESTORE__!()); await button(page, "Retry review recovery copy").click();
    await button(page, "Add anchored review").click(); await revision(page, baseline.revision + 1);
    const saved = await observe("verified custody followed by explicit review");
    expect(saved.reviews.some(item => item.body === "Kept despite denied recovery storage")).toBe(true);
    expect(applies(service)).toHaveLength(applyCount + 1); await restart(saved);
  });
});
test("an original resolution keeps a later raw reason through actual reopen and new SQLite acknowledgement", async ({ page }, info) => {
  await withReview(page, info, async ({ service, baseline, sceneName, reviewId, applyCount, cleanup, observe, restart }) => {
    const row = page.locator('.critique-copy[data-review-id="' + reviewId + '"]');
    const field = row.getByLabel("Resolution for review " + reviewId, { exact: true });
    const hold = holdReply(service, "resolve_review"); cleanup.push(hold.dispose);
    await field.fill("Submitted resolution A"); await button(row, "Resolve").click(); await hold.observed;
    await button(page, "Brief").click(); await openReview(page, sceneName);
    await field.fill("  Later resolution B  "); hold.release(); await revision(page, baseline.revision + 1);
    await expect(field).toHaveValue("  Later resolution B  ");
    await button(row, "Reopen for recheck").click(); await revision(page, baseline.revision + 2);
    await expect(field).toHaveValue("  Later resolution B  ");
    await button(row, "Resolve").click(); await revision(page, baseline.revision + 3);
    const saved = await observe("exact resolution, reopen and distinct resolution");
    expect(saved.reviews.find(item => item.id === reviewId)).toMatchObject({ status: "resolved", resolution: "Later resolution B" });
    expect((await service.history(baseline.id, baseline.revision)).map(event => event.change.type))
      .toEqual(["resolve_review", "reopen_review", "resolve_review"]);
    expect(new Set(applies(service).slice(applyCount).map(value => value.request.request_id)).size).toBe(3);
    await restart(saved);
  });
});
test("an actual saved alternative retains raw rationale and records only an open manual review", async ({ page }, info) => {
  await withReview(page, info, async ({ service, baseline, sceneName, alternativeId, applyCount, observe, restart }) => {
    await page.getByLabel("Creative alternative branch", { exact: true }).selectOption(alternativeId);
    await button(page, "Negative study").click();
    const field = page.getByLabel("Alternative review rationale", { exact: true });
    await field.fill("  This specific saved alternative weakens the authored narrative contrast.  ");
    await button(page, "Brief").click(); await openReview(page, sceneName);
    await page.getByLabel("Creative alternative branch", { exact: true }).selectOption(alternativeId);
    await expect(field).toHaveValue("  This specific saved alternative weakens the authored narrative contrast.  ");
    await expect(button(page, "Negative study")).toHaveAttribute("aria-pressed", "true");
    expect(await observe("raw manual reason only")).toEqual(baseline); expect(applies(service)).toHaveLength(applyCount);
    await button(page, "Record manual negative observation").click(); await revision(page, baseline.revision + 1);
    await expect(field).toHaveValue("");
    const saved = await observe("ordinary open creative review"), added = saved.reviews.filter(item => !baseline.reviews.some(prior => prior.id === item.id));
    expect(added).toHaveLength(1); expect(added[0]).toMatchObject({ kind: "creative", status: "open", resolution: null });
    expect(added[0].body).toContain("MANUAL NEGATIVE CREATIVE ALTERNATIVE REVIEW");
    expect(added[0].body).toContain("Human editorial reason: This specific saved alternative weakens the authored narrative contrast.");
    expect(added[0].body).toContain("Active base/head: r" + baseline.branches.find(branch => branch.id === baseline.active_branch)!.base_revision + "/r" + baseline.branches.find(branch => branch.id === baseline.active_branch)!.head_revision);
    expect(added[0].body).toContain("Alternative base/head: r" + baseline.branches.find(branch => branch.id === alternativeId)!.base_revision + "/r" + baseline.branches.find(branch => branch.id === alternativeId)!.head_revision);
    expect(saved.production_design).toEqual(baseline.production_design);
    expect((await service.history(baseline.id, baseline.revision)).map(event => event.change.type)).toEqual(["add_review"]);
    await restart(saved);
  });
});


test("selected review deliverable, language and rational range persist through actual App reload and SQLite restart", async ({ page }, info) => {
  await withReview(page, info, async ({ service, baseline, sceneId, sceneName, applyCount, observe, restart }) => {
    const [previousProfile, profile] = baseline.deliverables;
    if (!profile || !previousProfile) throw new Error("The real service fixture must provide two deliverables for review.");
    const selection = page.getByLabel("Review deliverable", { exact: true });
    await expect(selection).toHaveValue("");
    await selection.selectOption(profile.id); await comment(page).fill("  Review a particular delivered variant  ");
    await page.getByLabel("Review time anchor", { exact: true }).selectOption("range");
    await page.getByLabel("Review range start", { exact: true }).fill("301001/30000");
    await page.getByLabel("Review range end", { exact: true }).fill("21/2");
    await button(page, "Brief").click(); await openReview(page, sceneName);
    await expect(selection).toHaveValue(profile.id);
    await page.reload(); await openReview(page, sceneName);
    await expect(selection).toHaveValue(profile.id);
    await expect(comment(page)).toHaveValue("  Review a particular delivered variant  ");
    expect(await observe("selected profile draft has no saved effect")).toEqual(baseline);
    expect(applies(service)).toHaveLength(applyCount);
    await button(page, "Add anchored review").click(); await revision(page, baseline.revision + 1);
    const saved = await observe("selected deliverable and language committed with exact review time");
    const added = saved.reviews.filter(item => !baseline.reviews.some(prior => prior.id === item.id));
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ body: "Review a particular delivered variant", status: "open", anchor: {
      resource: "scene:" + sceneId, branch_id: baseline.active_branch, revision: baseline.revision,
      profile_id: profile.id, locale: profile.language,
      start: { num: "301001", den: "30000" }, end: { num: "21", den: "2" },
    } });
    expect((await service.history(baseline.id, baseline.revision)).map(event => event.change)).toEqual([
      { type: "add_review", kind: "creative", resource: "scene:" + sceneId,
        body: "Review a particular delivered variant", profile_id: profile.id, locale: profile.language,
        start: { num: "301001", den: "30000" }, end: { num: "21", den: "2" } },
    ]);
    await restart(saved); expect(applies(service)).toHaveLength(applyCount + 1);
    const row = page.locator('.critique-copy[data-review-id="' + added[0].id + '"]');
    await expect(row.getByLabel("Stored review deliverable and language", { exact: true })).toContainText(profile.id);
    await expect(row.getByLabel("Stored review deliverable and language", { exact: true })).toContainText("stored language: " + profile.language);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(row.getByText(profile.name, { exact: true })).toBeVisible();
    const timebase = page.getByLabel("Editor preview timebase", { exact: true });
    await expect(timebase).toHaveValue(previousProfile.id);
    const destination = row.getByRole("group", { name: "Editor destination", exact: true });
    await expect(destination.getByText("Program", { exact: true })).toBeVisible();
    await expect(destination.getByText(sceneName, { exact: true })).toBeVisible();
    const openAnchor = button(row, "Open scene " + sceneName);
    await expect(openAnchor).toHaveAccessibleDescription("Program");
    await button(page.locator(".command-bar"), "Show timeline").press("Enter");
    await timebase.selectOption(profile.id);
    await openAnchor.press("Enter");
    await expect(timebase).toHaveValue(profile.id);
    await timebase.selectOption(previousProfile.id);
    await button(page, "Back to review").press("Enter");
    await expect(openAnchor).toBeFocused();
    await expect(timebase).toHaveValue(profile.id, { timeout: 2500 });
    await timebase.selectOption(previousProfile.id);
    await openAnchor.press("Enter");
    const program = page.getByRole("region", { name: "Program preview", exact: true });
    await expect(program).toBeFocused();
    await expect(timebase).toHaveValue(profile.id);
    const framing = program.getByRole("region", { name: "Review framing", exact: true });
    await expect(framing).toContainText("Current profile");
    await expect(framing).toContainText("Note reference");
    await expect(framing).toContainText("r" + added[0].anchor.revision);
    await expect(framing).toContainText(profile.name);
    await expect(framing).toContainText(profile.width + " × " + profile.height);
    await expect.poll(async () => (await program.locator(".preview-stage").boundingBox())?.height ?? 0).toBeGreaterThan(48);
    await page.screenshot({ path: info.outputPath("anchored-review-profile-390.png") });
    await button(page, "Back to review").press("Enter");
    await expect(openAnchor).toBeFocused();
    await expect(timebase).toHaveValue(previousProfile.id);

    const jump = button(row, "Jump to time: " + added[0].body);
    await jump.press("Enter");
    await expect(jump).toBeFocused();
    await expect(timebase).toHaveValue(previousProfile.id);
    await expect(page.locator(".timeline-seek-trigger")).toHaveText("00:10:01");
    const commands = page.locator(".command-bar");
    await button(commands, "Deliver").press("Enter");
    await openDeliveryProfilePicker(page);
    const deliveryProfile = page.locator('.delivery-profile-index button[data-profile-id="' + profile.id + '"]');
    await deliveryProfile.press("Enter");
    await expect(deliveryProfile).toHaveAttribute("aria-pressed", "true");
    await button(commands, "Review").press("Enter");
    const anchor = page.getByLabel("Review resource scope", { exact: true });
    await anchor.selectOption("project");
    await comment(page).fill("  Retain this review draft while inspecting export  ");
    const launch = button(page, "Open Export");
    await launch.press("Enter");
    await expect(page.locator("#delivery-export")).toBeFocused();
    await expect(page.getByRole("link", { name: "Export", exact: true })).toHaveAttribute("aria-current", "location");
    await expect(deliveryProfile).toHaveAttribute("aria-pressed", "true");
    await button(page, "Back to Review").press("Enter");
    await expect(launch).toBeFocused();
    await expect(anchor).toHaveValue("project");
    await expect(comment(page)).toHaveValue("  Retain this review draft while inspecting export  ");
    await expect(timebase).toHaveValue(previousProfile.id);
    await expect(page.locator(".timeline-seek-trigger")).toHaveText("00:10:01");
    expect(await observe("review navigation preserves the original cut and stored notes")).toEqual(saved);
    expect(applies(service)).toHaveLength(applyCount + 1);
  });
});
test("later explicit empty review profile survives a held original reply and saves separately to SQLite", async ({ page }, info) => {
  await withReview(page, info, async ({ service, baseline, applyCount, cleanup, observe, restart }) => {
    const profile = baseline.deliverables[0];
    if (!profile) throw new Error("The real service fixture must provide a deliverable for review.");
    const selection = page.getByLabel("Review deliverable", { exact: true });
    await selection.selectOption(profile.id); await comment(page).fill("Same review text with new authored scope");
    const hold = holdReply(service, "add_review"); cleanup.push(hold.dispose);
    await button(page, "Add anchored review").click(); await hold.observed;
    await selection.selectOption(""); hold.release();
    await revision(page, baseline.revision + 1);
    await expect(selection).toHaveValue("");
    await expect(comment(page)).toHaveValue("Same review text with new authored scope");
    await button(page, "Add anchored review").click(); await revision(page, baseline.revision + 2);
    const saved = await observe("explicitly distinct profile scope after original callback");
    const added = saved.reviews.filter(item => !baseline.reviews.some(prior => prior.id === item.id));
    expect(added).toHaveLength(2);
    expect(added.find(item => item.anchor.revision === baseline.revision)?.anchor)
      .toMatchObject({ profile_id: profile.id, locale: profile.language });
    expect(added.find(item => item.anchor.revision === baseline.revision + 1)?.anchor)
      .toMatchObject({ profile_id: null, locale: null });
    const actions = applies(service).slice(applyCount);
    expect(actions).toHaveLength(2); expect(actions[1].request.request_id).not.toBe(actions[0].request.request_id);
    expect(actions[1].request.effect_grant).not.toBe(actions[0].request.effect_grant);
    expect(actions.map(action => action.request.revision)).toEqual([baseline.revision, baseline.revision + 1]);
    await restart(saved);
  });
});
test("lost reply keeps original selected review profile UNKNOWN while a later empty selection survives actual SQLite recovery", async ({ page }, info) => {
  await withReview(page, info, async ({ service, baseline, sceneId, sceneName, applyCount, observations, cleanup, observe, restart }) => {
    const profile = baseline.deliverables[0];
    if (!profile) throw new Error("The real service fixture must provide a deliverable for review.");
    const original = service.invoke.bind(service); let armed = true;
    cleanup.push(async () => { service.invoke = original; });
    service.invoke = async <T = unknown>(command: string, args: Record<string, unknown> = {}): Promise<T> => {
      const request = args.request as ApplyArgs["request"] | undefined;
      if (!armed || command !== "apply_change" || request?.change.type !== "add_review") return original<T>(command, args);
      armed = false; observations.originalReturnedProject = await original<Project>(command, args);
      throw new Error("Original selected-profile reply was lost after the real service committed");
    };
    const selection = page.getByLabel("Review deliverable", { exact: true });
    await selection.selectOption(profile.id); await comment(page).fill("Original selected-profile comment");
    await button(page, "Add anchored review").click();
    await expect(page.getByRole("status").filter({ hasText: "Original review outcome UNKNOWN" })).toHaveCount(1);
    await selection.selectOption(""); await comment(page).fill("Later explicit unscoped review");
    await page.reload(); await openReview(page, sceneName);
    await expect(selection).toHaveValue(""); await expect(comment(page)).toHaveValue("Later explicit unscoped review");
    await expect(button(page, "Add anchored review")).toBeDisabled();
    const prior = await ownCopy(page, baseline, "scene:" + sceneId);
    expect(prior.value.draft.raw.profileId).toBe("");
    expect(prior.value.draft.pending.raw.profileId).toBe(profile.id);
    expect(prior.value.draft.pending.change).toMatchObject({ profile_id: profile.id, locale: profile.language });
    expect(prior.value.draft.pending.outcome).toBe("UNKNOWN");
    const before = await observe("original selected-profile review remains unacknowledged");
    expect(before.revision).toBe(baseline.revision + 1); expect(applies(service)).toHaveLength(applyCount + 1);
    await button(page, "Read saved review and history").click();
    await expect(page.getByRole("region", { name: "Saved review outcome", exact: true })).toBeVisible();
    await button(page, "Keep original attempt and start a separate review").click();
    expect(await page.evaluate(key => localStorage.getItem(key), prior.key)).toBe(prior.raw);
    await expect(selection).toHaveValue(""); await expect(comment(page)).toHaveValue("Later explicit unscoped review");
    expect(applies(service)).toHaveLength(applyCount + 1);
    await button(page, "Add anchored review").click(); await revision(page, before.revision + 1);
    const saved = await observe("separate explicit empty profile saves without replaying UNKNOWN");
    expect(saved.reviews.find(item => item.body === "Original selected-profile comment")?.anchor)
      .toMatchObject({ profile_id: profile.id, locale: profile.language });
    expect(saved.reviews.find(item => item.body === "Later explicit unscoped review")?.anchor)
      .toMatchObject({ profile_id: null, locale: null });
    const actions = applies(service).slice(applyCount);
    expect(actions).toHaveLength(2); expect(actions[1].request.request_id).not.toBe(actions[0].request.request_id);
    expect(actions[1].request.effect_grant).not.toBe(actions[0].request.effect_grant);
    expect(await page.evaluate(key => localStorage.getItem(key), prior.key)).toBe(prior.raw);
    observations.originalUnknownCopy = prior; await restart(saved);
  });
});

test("pre-dispatch review transport interruption keeps the saved base UNKNOWN until an independent SQLite peer advances it without replay", async ({ page }, info) => {
  await withReview(page, info, async ({ service, peers, baseline, sceneId, sceneName, applyCount, observations, cleanup, observe, restart }) => {
    const profile = baseline.deliverables[0];
    if (!profile) throw new Error("The real service fixture must provide a deliverable for review.");
    const grantCount = (instance: ScopedChangeService) => instance.transcript.filter(entry => entry.direction === "request"
      && "command" in entry.payload && entry.payload.command === "issue_effect_grant").length;
    const grants = grantCount(service), original = service.invoke.bind(service), intercepted: ApplyArgs[] = [];
    cleanup.push(async () => { service.invoke = original; });
    let armed = true;
    // Inject only a transport interruption after the real grant, before native
    // dispatch. No service rejection, receipt or saved Project is manufactured.
    service.invoke = async <T = unknown>(command: string, args: Record<string, unknown> = {}): Promise<T> => {
      const request = args.request as ApplyArgs["request"] | undefined;
      if (!armed || command !== "apply_change" || request?.change.type !== "add_review") return original<T>(command, args);
      armed = false; intercepted.push(structuredClone(args as ApplyArgs));
      throw new Error("Injected Review transport interruption before service dispatch");
    };
    const selection = page.getByLabel("Review deliverable", { exact: true });
    await selection.selectOption(profile.id); await comment(page).fill("  Same words with later explicit profile scope  ");
    await button(page, "Add anchored review").click();
    await expect(page.getByRole("status").filter({ hasText: "Original review outcome UNKNOWN" })).toHaveCount(1);
    await expect(page.getByRole("alert").filter({ hasText: "transport interruption before service dispatch" })).toHaveCount(1);
    service.invoke = original;
    expect(intercepted).toHaveLength(1);
    expect(intercepted[0].request).toMatchObject({ project_id: baseline.id, generation: baseline.generation, revision: baseline.revision });
    expect(intercepted[0].request.effect_grant).toBeTruthy();
    expect(applies(service)).toHaveLength(applyCount); expect(grantCount(service)).toBe(grants + 1);
    const before = await service.observeStoredProject(baseline);
    expect(await service.history(baseline.id, baseline.revision)).toEqual([]);
    await selection.selectOption("");
    const retained = await ownCopy(page, baseline, "scene:" + sceneId);
    expect(retained.value.draft.pending.outcome).toBe("UNKNOWN");
    expect(retained.value.draft.pending.raw.profileId).toBe(profile.id); expect(retained.value.draft.raw.profileId).toBe("");
    expect(retained.value.draft.pending.change).toEqual(intercepted[0].request.change);
    await button(page, "Read saved review and history").click();
    const inspected = page.getByRole("region", { name: "Saved review outcome", exact: true });
    const continuation = button(page, "Keep original attempt and start a separate review");
    await expect(inspected).toContainText("Read saved revision r" + baseline.revision + " and 0 contiguous history entries.");
    await expect(continuation, "REVIEW_UNCHANGED_SQLITE_BASE_REMAINS_UNKNOWN").toBeDisabled();
    await expect(inspected.getByRole("status")).toContainText("original request can still commit");
    await expect(button(page, "Add anchored review")).toBeDisabled();
    expect(await observe("unchanged SQLite base cannot release the original review")).toEqual(baseline);
    expect(await page.evaluate(key => localStorage.getItem(key), retained.key)).toBe(retained.raw);
    expect(applies(service)).toHaveLength(applyCount); expect(grantCount(service)).toBe(grants + 1);

    const peer = await service.peer(); peers.push(peer);
    cleanup.push(async () => {
      try { await peer.close(); }
      finally { observations.independentPeer = { transcript: peer.transcript, processExits: peer.processExits, lifecycleTaints: peer.lifecycleTaints }; }
    });
    expect(await peer.project(baseline.id)).toEqual(baseline);
    const peerChange: Change = { type: "rename_project", title: "Independent SQLite peer closes the Review base" };
    const advanced = await peer.apply(baseline, peerChange), peerJournal = await service.history(baseline.id, baseline.revision);
    expect(advanced.revision).toBe(baseline.revision + 1); expect(advanced.reviews).toEqual(baseline.reviews);
    expect(peerJournal.map(event => event.change)).toEqual([peerChange]);
    expect(applies(peer)).toHaveLength(1); expect(grantCount(peer)).toBe(1);
    await page.reload(); await revision(page, advanced.revision); await openReview(page, sceneName);
    await expect(selection).toHaveValue(""); await expect(comment(page)).toHaveValue("  Same words with later explicit profile scope  ");
    const reviewed = await ownCopy(page, advanced, "scene:" + sceneId);
    expect(reviewed.value.draft.pending).toEqual(retained.value.draft.pending);
    await button(page, "Read saved review and history").click();
    await expect(inspected).toContainText("Read saved revision r" + advanced.revision + " and 1 contiguous history entries.");
    await expect(inspected).toContainText("Matching authored values at revisions none"); await expect(continuation).toBeEnabled();
    await continuation.click();
    await expect(page.getByRole("status").filter({ hasText: "Original review outcome UNKNOWN" })).toHaveCount(0);
    await expect(selection).toHaveValue(""); await expect(comment(page)).toHaveValue("  Same words with later explicit profile scope  ");
    const separate = await ownCopy(page, advanced, "scene:" + sceneId);
    expect(separate.key).not.toBe(reviewed.key); expect(separate.value.draft.pending).toBeNull();
    expect(separate.value.draft.raw).toEqual(retained.value.draft.raw); expect(separate.value.draft.baseRevision).toBe(advanced.revision);
    expect(await page.evaluate(key => localStorage.getItem(key), retained.key)).toBe(retained.raw);
    expect(await page.evaluate(key => localStorage.getItem(key), reviewed.key)).toBe(reviewed.raw);
    expect(applies(service)).toHaveLength(applyCount); expect(grantCount(service)).toBe(grants + 1);
    const after = await service.observeStoredProject(advanced);
    expect(after.journal).toEqual([...before.journal, ...peerJournal]);
    expect([...applies(service), ...applies(peer)].filter(value => value.request.request_id === intercepted[0].request.request_id)).toEqual([]);
    await restart(advanced);
    await expect(selection).toHaveValue(""); await expect(comment(page)).toHaveValue("  Same words with later explicit profile scope  ");
    expect((await ownCopy(page, advanced, "scene:" + sceneId)).value.draft).toEqual(separate.value.draft);
    expect(await page.evaluate(key => localStorage.getItem(key), retained.key)).toBe(retained.raw);
    expect(await page.evaluate(key => localStorage.getItem(key), reviewed.key)).toBe(reviewed.raw);
    expect(applies(service)).toHaveLength(applyCount); expect(grantCount(service)).toBe(grants + 1);
    expect(applies(peer)).toHaveLength(1); expect(grantCount(peer)).toBe(1);
    Object.assign(observations, { transportFault: "Injected before original dispatch; original apply never observed by StudioService",
      intercepted, before, after, retained, reviewed, separate, peerJournal, editorAppliesAfterFault: 0, editorGrantsAfterFault: 0 });
  });
});
