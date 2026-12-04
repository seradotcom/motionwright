import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import type {
  Change, Project, SceneBoundary, SceneBoundaryAuthoringContext, SceneBoundaryContextRequest,
  SceneBoundaryEndpoint, SceneBoundaryFilmOptions,
} from "../src/types";
import { decodeProductionCopy, productionScope, type ProductionDraft } from "../src/productionDesignDraft";
import { ScopedChangeService, type StoreFinalization } from "./support/scopedChangeService";

// Actual App, source-built StudioService, effect grants and SQLite. Faults alter
// only transport reply delivery or local browser recovery; no saved Project is fabricated.
test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN,
  "A source-built StudioService runner is required; no simulated persistence fallback.");
test.setTimeout(120_000);
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const headline = (page: Page) => page.getByLabel("Headline", { exact: true });
const concept = (page: Page) => page.getByRole("textbox", { name: "Creative concept", exact: true });
async function revision(page: Page, value: number) {
  await expect(page.locator(".revision-chip").first()).toHaveText("r" + value);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}
async function openProduction(page: Page, plan = false) {
  await button(page, "Production").click();
  if (plan) await button(page, "Production plan").click();
  await expect(plan ? concept(page) : headline(page)).toBeVisible();
}
interface ApplyArgs extends Record<string, unknown> {
  request: { project_id: string; generation: string; revision: number; request_id: string; effect_grant: string; change: Change };
}
function requests(service: ScopedChangeService, command: string) {
  return service.transcript.filter(entry => entry.direction === "request" && "command" in entry.payload && entry.payload.command === command);
}
function applies(service: ScopedChangeService): ApplyArgs[] {
  return requests(service, "apply_change").map(entry => ("args" in entry.payload ? entry.payload.args : undefined) as ApplyArgs);
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
/** Hold only delivery of one actual apply_change result. */
function holdReply(service: ScopedChangeService, type: Change["type"]) {
  const original = service.invoke.bind(service), release = deferred<void>(), observed = deferred<Project>(), finished = deferred<void>();
  // A real service refusal must reach the scenario/finalizer rather than leave
  // its receipt waiter unresolved until Playwright abandons the test.
  void observed.promise.catch(() => undefined);
  let armed = true, matched = false;
  service.invoke = async <T = unknown>(command: string, args: Record<string, unknown> = {}): Promise<T> => {
    const request = args.request as ApplyArgs["request"] | undefined;
    if (!armed || command !== "apply_change" || request?.change.type !== type) return original<T>(command, args);
    armed = false; matched = true;
    try {
      const saved = await original<Project>(command, args);
      observed.resolve(saved); await release.promise;
      return saved as T;
    } catch (reason) { observed.reject(reason); throw reason; }
    finally { finished.resolve(); }
  };
  return { observed: observed.promise, release: () => release.resolve(), async dispose() {
    service.invoke = original; release.resolve(); if (matched) await finished.promise;
  } };
}
type Failure = { reason: unknown };
const detail = (reason: unknown) => reason instanceof Error ? { name: reason.name, message: reason.message, stack: reason.stack } : { message: String(reason) };
async function finish(page: Page, info: TestInfo, service: ScopedChangeService, peers: ScopedChangeService[], final: Project | undefined,
  observations: Record<string, unknown>, preparations: (() => Promise<unknown>)[], primary?: Failure) {
  const failures: unknown[] = primary ? [primary.reason] : [];
  let custody: StoreFinalization | undefined;
  try { custody = await service.finalizeClosedStore(info.outputPath("closed-store"), final, peers, [...preparations, () => page.close()]); }
  catch (reason) { failures.push(reason); }
  try {
    const path = info.outputPath("production-design-service-evidence.json");
    await writeFile(path, JSON.stringify({
      scope: "synthetic authoring scenario against real StudioService + grants + SQLite + App DOM",
      exclusions: ["installed Tauri", "native renderer pixels", "human acceptance"], observations, final,
      canonicalOracle: custody?.oracle, primaryFailure: primary ? detail(primary.reason) : null,
      failures: failures.map(detail), services: [service, ...peers].map(value => ({
        databasePath: value.databasePath, binaryPath: value.binaryPath, transcript: value.transcript,
        processExits: value.processExits, lifecycleTaints: value.lifecycleTaints, stderr: value.stderr,
      })),
    }, null, 2));
    await info.attach("production-design-service-evidence", { path, contentType: "application/json" });
    await info.attach("closed-store-outcomes", { path: info.outputPath("closed-store-outcomes.json"), contentType: "application/json" });
  } catch (reason) { failures.push(reason); }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, "Production scenario and store finalization retained separate failures", { cause: primary?.reason });
}
async function setup(info: TestInfo) {
  return ScopedChangeService.create({ databasePath: info.outputPath("service", "studio.sqlite3"), desktopInvokeFixture: true });
}
async function unlocked(service: ScopedChangeService) {
  let project = (await service.fixtureBootstrap()).project;
  for (const lock of [...project.locks]) project = await service.apply(project, { type: "remove_lock", lock_id: lock.id });
  return project;
}
function heroCreationScene(project: Project) {
  const heroes = project.production_design?.heroes ?? [];
  // fixtureBootstrap deliberately keeps an existing editable Hero. Creation
  // must use another eligible scene without replacing that earlier work.
  expect(heroes.length, "The service fixture must retain a pre-existing Hero").toBeGreaterThan(0);
  const scene = project.scenes.find(value => value.renderer === "motion-canvas"
    && BigInt(value.duration.den) > 0n && BigInt(value.duration.num) >= 2n * BigInt(value.duration.den)
    && !heroes.some(hero => hero.scene_id === value.id));
  if (!scene) throw new Error("The service fixture needs a separate Motion Canvas scene of at least two seconds without a Hero.");
  return scene;
}
function expectEarlierProductionUnchanged(before: Project, after: Project, sceneId: string) {
  expect(after.production_design!.heroes.filter(hero => hero.scene_id !== sceneId)).toEqual(before.production_design!.heroes);
  expect(after.scenes.filter(scene => scene.id !== sceneId)).toEqual(before.scenes.filter(scene => scene.id !== sceneId));
  const original = before.scenes.find(scene => scene.id === sceneId)!, current = after.scenes.find(scene => scene.id === sceneId)!;
  expect(current).toBeDefined(); expect({ ...current, nodes: original.nodes }).toEqual(original);
  for (const node of original.nodes) expect(current.nodes.find(value => value.id === node.id)).toEqual(node);
}
async function attach(page: Page, service: ScopedChangeService, project: Project, plan = false) {
  await service.attachFixturePage(page, project.id); await page.goto("/"); await openProduction(page, plan);
  if (!plan) {
    const scene = heroCreationScene(project), selected = page.getByLabel("Production working scene");
    await selected.selectOption(scene.id); await expect(selected).toHaveValue(scene.id);
    await expect(button(page, "Add to scene")).toBeVisible();
  }
}
async function fillPlan(page: Page, value: string) {
  await page.getByRole("textbox", { name: "Objective", exact: true }).fill("Preserve an editable production decision through the real service.");
  await page.getByRole("textbox", { name: "Audience", exact: true }).fill("Editors reviewing this controlled regression scenario.");
  await concept(page).fill(value);
}
function unrelated(project: Project) {
  return { id: project.id, generation: project.generation, branch: project.active_branch, title: project.title,
    brief: project.brief, narrative: project.narrative, audio: project.audio, assets: project.assets,
    markers: project.markers, locks: project.locks, deliverables: project.deliverables, visualLanguage: project.visual_language,
    proposals: project.proposal_sets, invocations: project.model_invocations, extensions: project.extensions, handoffs: project.handoffs };
}

test("Production plan raw drafts, claim references and content-bound approval survive actual App navigation and SQLite restart", async ({ page }, info) => {
  const service = await setup(info), observations: Record<string, unknown> = {};
  let final: Project | undefined, primary: Failure | undefined;
  try {
    const seed = await unlocked(service);
    const initial = await service.apply(seed, { type: "add_claim", text: "An explicitly authored claim for a controlled editing test.",
      source: { kind: "manual_note", label: "Synthetic test author input; not independent evidence" }, context: "Review references without upgrading their evidence.", source_revision: null });
    observations.initial = initial; const baseApplies = applies(service).length;
    await attach(page, service, initial, true);
    const raw = "  An editable concept\nPreserve its author spacing  "; await fillPlan(page, raw);
    await page.getByRole("checkbox", { name: "Specify terminology and density", exact: true }).check();
    await page.getByRole("combobox", { name: "Terminology", exact: true }).selectOption("plain");
    await page.getByRole("combobox", { name: "Information density", exact: true }).selectOption("low");
    await page.getByLabel(/Reference-derived constraints/).fill("  Keep the source reference  \n\n  Preserve the author override  \n");
    await page.getByLabel("Reviewer", { exact: true }).fill("Test editor"); await page.getByLabel("Approval note", { exact: true }).fill("Content decision only for this exact authored test plan.");
    const claim = initial.brief.claims.at(-1)!;
    await page.locator(".production-shot").first().getByRole("checkbox", { name: claim.text, exact: true }).check();
    const digestAsset = initial.assets.find(asset => asset.content_sha256);
    if (digestAsset) await page.getByRole("combobox", { name: "Source asset", exact: true }).first().selectOption(digestAsset.id);
    await button(page, "Timeline").click(); await openProduction(page, true); await expect(concept(page)).toHaveValue(raw);
    await page.reload(); await openProduction(page, true); await expect(concept(page)).toHaveValue(raw);
    await expect(page.getByLabel(/Reference-derived constraints/)).toHaveValue("  Keep the source reference  \n\n  Preserve the author override  \n");
    expect(await service.project(initial.id)).toEqual(initial); expect(applies(service)).toHaveLength(baseApplies);
    await button(page, "Save production plan").click(); await revision(page, initial.revision + 1);
    await expect(page.getByRole("region", { name: "Unconfirmed Production plan", exact: true })).toHaveCount(0);
    const saved = await service.project(initial.id), plan = saved.production_design!.plan!;
    expect(plan.concept).toBe(raw); expect(plan.reference_constraints).toEqual(["Keep the source reference", "Preserve the author override"]);
    expect(plan.audience_preferences).toEqual({ terminology: "plain", information_density: "low" });
    expect(plan.shots[0].claim_ids).toEqual([claim.id]); expect(plan.shots[0].asset_ids).toEqual(digestAsset ? [digestAsset.id] : []); expect(plan.approval).toBeNull();
    await expect(page.getByLabel("Reviewer", { exact: true })).toHaveValue("Test editor");
    await button(page, "Approve this concept digest").click(); await revision(page, initial.revision + 2);
    final = await service.project(initial.id); expect(final.production_design!.plan!.approval).toMatchObject({ reviewer: "Test editor", note: "Content decision only for this exact authored test plan." });
    expect(final.production_design!.plan!.approval!.content_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(unrelated(final)).toEqual(unrelated(initial)); expect(final.scenes).toEqual(initial.scenes);
    const events = await service.history(initial.id, initial.revision); expect(events.map(event => event.change.type)).toEqual(["set_production_plan", "set_production_plan"]);
    expect(applies(service)).toHaveLength(baseApplies + 2);
    await page.screenshot({ path: info.outputPath("production-plan-persisted.png"), fullPage: true });
    await service.close(); await service.start(); await page.reload(); await openProduction(page, true);
    expect(await service.project(initial.id)).toEqual(final); expect(await service.history(initial.id, initial.revision)).toEqual(events);
    await expect(concept(page)).toHaveValue(raw);
    await expect(page.getByRole("combobox", { name: "Terminology", exact: true })).toHaveValue("plain");
    await expect(page.getByRole("combobox", { name: "Information density", exact: true })).toHaveValue("low");
    const source = final;
    const sourcePlan = source.production_design!.plan!;
    const sourceName = source.branches.find(branch => branch.id === source.active_branch)!.name;
    const audienceBranchName = "Technical audience study";
    await button(page, "Changes").click();
    await page.getByLabel("New branch name", { exact: true }).fill(audienceBranchName);
    await button(page, "Create from r" + source.revision).click();
    await revision(page, source.revision + 1);
    const forked = await service.project(initial.id);
    const technicalBranch = forked.branches.find(branch => branch.name === audienceBranchName)!;
    expect(technicalBranch.parent_branch).toBe(source.active_branch);
    expect(forked.production_design!.plan).toEqual(sourcePlan);
    const checkout = (name: string) => page.getByRole("table", { name: "Creative branches", exact: true })
      .getByRole("row").filter({ has: page.getByText(name, { exact: true }) })
      .getByRole("button", { name: "Checkout", exact: true }).click();
    await checkout(audienceBranchName);
    await revision(page, forked.revision + 1);
    await openProduction(page, true);
    const audience = page.getByRole("textbox", { name: "Audience", exact: true });
    const terminology = page.getByRole("combobox", { name: "Terminology", exact: true });
    const density = page.getByRole("combobox", { name: "Information density", exact: true });
    await audience.fill("Specialists examining the evidence trail");
    await terminology.selectOption("technical");
    await density.selectOption("high");
    await button(page, "Save production plan").click();
    await revision(page, forked.revision + 2);
    const variant = await service.project(initial.id);
    final = variant;
    expect(variant.active_branch).toBe(technicalBranch.id);
    expect(variant.production_design!.plan).toEqual({
      ...sourcePlan, audience: "Specialists examining the evidence trail",
      audience_preferences: { terminology: "technical", information_density: "high" }, approval: null,
    });
    expect(variant.branch_workspaces.find(workspace => workspace.branch_id === source.active_branch)
      ?.current_state.production_design.plan).toEqual(sourcePlan);
    expect(unrelated(variant)).toEqual({ ...unrelated(source), branch: technicalBranch.id });
    expect(variant.scenes).toEqual(source.scenes);

    await service.close(); await service.start(); await page.reload(); await openProduction(page, true);
    await expect(audience).toHaveValue("Specialists examining the evidence trail");
    await expect(terminology).toHaveValue("technical");
    await expect(density).toHaveValue("high");
    expect(await service.project(initial.id)).toEqual(variant);
    await button(page, "Changes").click();
    await checkout(sourceName);
    await revision(page, variant.revision + 1);
    await openProduction(page, true);
    await expect(audience).toHaveValue(sourcePlan.audience);
    await expect(terminology).toHaveValue("plain");
    await expect(density).toHaveValue("low");
    final = await service.project(initial.id);
    expect(final.production_design!.plan).toEqual(sourcePlan);
    expect(final.branch_workspaces.find(workspace => workspace.branch_id === technicalBranch.id)
      ?.current_state.production_design.plan).toEqual(variant.production_design!.plan);
    const branchEvents = await service.history(initial.id, initial.revision);
    expect(branchEvents.map(event => event.change.type)).toEqual([
      "set_production_plan", "set_production_plan", "create_branch", "checkout_branch", "set_production_plan", "checkout_branch",
    ]);
    expect(applies(service)).toHaveLength(baseApplies + 6);
    observations.journal = branchEvents;
  } catch (reason) { primary = { reason }; }
  finally { await finish(page, info, service, [], final, observations, [], primary); }
});

test("Production Hero updates retain editable node identities and a human override; detach preserves objects across SQLite restart", async ({ page }, info) => {
  const service = await setup(info), observations: Record<string, unknown> = {};
  let final: Project | undefined, primary: Failure | undefined;
  try {
    const initial = await unlocked(service); observations.initial = initial; await attach(page, service, initial);
    const sceneId = heroCreationScene(initial).id; observations.workingSceneId = sceneId;
    await headline(page).fill("An editable hero"); await button(page, "Add to scene").click(); await revision(page, initial.revision + 1);
    const added = await service.project(initial.id), hero = added.production_design!.heroes.find(value => value.scene_id === sceneId)!;
    expect(added.production_design!.heroes).toHaveLength(initial.production_design!.heroes.length + 1);
    expectEarlierProductionUnchanged(initial, added, sceneId);
    expect(hero.baseline).toHaveLength(6); const node = hero.baseline.find(value => value.name.endsWith(" / body"))!;
    const human = await service.apply(added, { type: "update_canvas_text", scene_id: sceneId, node_id: node.id, text: "A deliberate independent human override." });
    expectEarlierProductionUnchanged(initial, human, sceneId);
    await page.reload(); await openProduction(page); await page.getByLabel("Production working scene").selectOption(sceneId);
    await page.getByLabel("Hero accent").fill("#d9a46e"); await button(page, "Update component").click(); await revision(page, human.revision + 1);
    const updated = await service.project(initial.id), updatedHero = updated.production_design!.heroes.find(value => value.id === hero.id)!;
    expectEarlierProductionUnchanged(initial, updated, sceneId);
    expect(updatedHero.baseline.map(value => value.id)).toEqual(hero.baseline.map(value => value.id));
    expect(updated.scenes.find(value => value.id === sceneId)!.nodes.find(value => value.id === node.id)?.text).toBe("A deliberate independent human override.");
    const objects = updated.scenes.find(value => value.id === sceneId)!.nodes;
    await button(page, "Detach, keep objects").click(); await revision(page, updated.revision + 1);
    final = await service.project(initial.id); expect(final.production_design!.heroes.find(value => value.id === hero.id)).toBeUndefined();
    expectEarlierProductionUnchanged(initial, final, sceneId);
    expect(final.scenes.find(value => value.id === sceneId)!.nodes).toEqual(objects); expect(unrelated(final)).toEqual(unrelated(initial));
    await expect(headline(page)).toHaveValue("An editable hero");
    const events = await service.history(initial.id, initial.revision);
    expect(events.map(event => event.change.type)).toEqual(["upsert_product_hero", "update_canvas_text", "upsert_product_hero", "detach_product_hero"]);
    await service.close(); await service.start(); expect(await service.project(initial.id)).toEqual(final); expect(await service.history(initial.id, initial.revision)).toEqual(events);
    observations.journal = events; observations.nodeIds = hero.baseline.map(value => value.id);
  } catch (reason) { primary = { reason }; }
  finally { await finish(page, info, service, [], final, observations, [], primary); }
});

for (const target of ["component", "plan"] as const) {
  test(`a held original Production ${target} receipt preserves later typing across actual App remount and a separate save`, async ({ page }, info) => {
    const service = await setup(info), observations: Record<string, unknown> = { target };
    let final: Project | undefined, primary: Failure | undefined, hold: ReturnType<typeof holdReply> | undefined;
    try {
      const initial = await unlocked(service); observations.initial = initial; await attach(page, service, initial, target === "plan");
      const sceneId = target === "component" ? heroCreationScene(initial).id : null; observations.workingSceneId = sceneId;
      const baseApplies = applies(service).length;
      if (target === "plan") await fillPlan(page, "First plan direction"); else await headline(page).fill("First hero direction");
      hold = holdReply(service, target === "plan" ? "set_production_plan" : "upsert_product_hero");
      await button(page, target === "plan" ? "Save production plan" : "Add to scene").click();
      const observed = await hold.observed; expect(observed.revision).toBe(initial.revision + 1);
      if (target === "component") expectEarlierProductionUnchanged(initial, observed, sceneId!);
      await button(page, "Timeline").click(); await openProduction(page, target === "plan");
      if (target === "component") await expect(page.getByLabel("Production working scene")).toHaveValue(sceneId!);
      const input = target === "plan" ? concept(page) : headline(page), later = target === "plan" ? "  Later plan input\nStill editable  " : "Later hero direction";
      await input.fill(later); hold.release(); await hold.dispose(); await revision(page, initial.revision + 1); await expect(input).toHaveValue(later);
      await expect(page.getByRole("region", { name: "Unconfirmed " + (target === "plan" ? "Production plan" : "Component"), exact: true })).toHaveCount(0);
      await button(page, target === "plan" ? "Save production plan" : "Update component").click(); await revision(page, initial.revision + 2);
      final = await service.project(initial.id); expect(target === "plan" ? final.production_design!.plan!.concept : final.production_design!.heroes.find(hero => hero.scene_id === sceneId)!.config.headline).toBe(later);
      if (target === "component") {
        expectEarlierProductionUnchanged(initial, final, sceneId!);
        expect(final.production_design!.heroes.find(hero => hero.scene_id === sceneId)!.id)
          .toBe(observed.production_design!.heroes.find(hero => hero.scene_id === sceneId)!.id);
      }
      const sent = applies(service).slice(baseApplies); expect(sent).toHaveLength(2); expect(sent[1].request.revision).toBe(initial.revision + 1);
      expect(sent[1].request.request_id).not.toBe(sent[0].request.request_id); expect(sent[1].request.effect_grant).not.toBe(sent[0].request.effect_grant);
      expect(unrelated(final)).toEqual(unrelated(initial)); expect(await service.reopen(initial.id)).toEqual(final); observations.originalReceipt = observed;
    } catch (reason) { primary = { reason }; }
    finally { await finish(page, info, service, [], final, observations, hold ? [() => hold!.dispose()] : [], primary); }
  });
}

for (const result of ["committed", "matching-peer"] as const) {
  test(`an unknown Production plan ${result} result survives reload without replay and needs a fresh history review`, async ({ page }, info) => {
    const service = await setup(info), peers: ScopedChangeService[] = [], observations: Record<string, unknown> = { result };
    const original = service.invoke.bind(service); let final: Project | undefined, primary: Failure | undefined;
    try {
      const initial = await unlocked(service); observations.initial = initial; const peer = await service.peer(); peers.push(peer);
      await attach(page, service, initial, true); const baseApplies = applies(service).length, baseGrants = requests(service, "issue_effect_grant").length;
      let armed = true;
      service.invoke = async <T = unknown>(command: string, args: Record<string, unknown> = {}): Promise<T> => {
        const request = args.request as ApplyArgs["request"] | undefined;
        if (!armed || command !== "apply_change" || request?.change.type !== "set_production_plan") return original<T>(command, args);
        armed = false;
        if (result === "committed") await original<Project>(command, args);
        else await peer.apply(await peer.project(initial.id), request.change);
        throw new Error("Original Production response was unavailable; observed values do not identify its writer.");
      };
      await fillPlan(page, "Identical saved values do not acknowledge the original request"); await button(page, "Save production plan").click();
      const unknown = page.getByRole("region", { name: "Unconfirmed Production plan", exact: true });
      await expect(unknown).toBeVisible(); await expect(unknown).toContainText("original response is unconfirmed");
      await expect(page.getByRole("alert").filter({ hasText: "Original Production response was unavailable" })).toBeVisible();
      service.invoke = original;
      const observed = await service.project(initial.id); expect(observed.revision).toBe(initial.revision + 1);
      const writes = applies(service).length, grants = requests(service, "issue_effect_grant").length;
      await page.reload(); await openProduction(page, true); await expect(unknown).toBeVisible();
      await expect(button(page, "Save production plan")).toBeDisabled(); expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants);
      expect(grants).toBe(baseGrants + 1); expect(writes).toBe(baseApplies + (result === "committed" ? 1 : 0));
      await button(page, "Read saved Production plan and history").click();
      await expect(page.getByLabel("Production plan outcome review", { exact: true })).toContainText("consecutive history records");
      await button(page, "Keep earlier Production plan attempt and continue editing").click(); await expect(unknown).toHaveCount(0);
      expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants);
      await concept(page).fill("A separate explicit intent after reviewing saved history"); await button(page, "Save production plan").click(); await revision(page, initial.revision + 2);
      final = await service.project(initial.id); expect(final.production_design!.plan!.concept).toBe("A separate explicit intent after reviewing saved history");
      expect(unrelated(final)).toEqual(unrelated(initial)); expect(await service.reopen(initial.id)).toEqual(final); observations.firstObserved = observed;
    } catch (reason) { primary = { reason }; }
    finally { service.invoke = original; await finish(page, info, service, peers, final, observations, [], primary); }
  });
}

for (const fault of ["data", "pointer"] as const) {
  test(`Production ${fault} recovery failure sends no real service grant or change; explicit healthy retry persists the retained draft`, async ({ page }, info) => {
    const service = await setup(info), observations: Record<string, unknown> = { fault };
    let final: Project | undefined, primary: Failure | undefined;
    try {
      const initial = await unlocked(service); observations.initial = initial; await attach(page, service, initial, true);
      const beforeApplies = applies(service).length, beforeGrants = requests(service, "issue_effect_grant").length;
      await page.evaluate(fault => {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function(key, value) {
          if (fault === "data" && this === localStorage && key.startsWith("motionwright.production-recovery.v1:")) return;
          if (fault === "pointer" && this === sessionStorage && key.startsWith("motionwright.production-writer.v1:")) return;
          return original.call(this, key, value);
        };
        (window as unknown as { __RESTORE_PRODUCTION_STORAGE__: () => void }).__RESTORE_PRODUCTION_STORAGE__ = () => { Storage.prototype.setItem = original; };
      }, fault);
      await fillPlan(page, "  Retained raw author input despite unavailable local backup  ");
      await expect(button(page, "Save production plan")).toBeDisabled(); await expect(page.getByRole("alert", { name: "Production plan backup warning", exact: true })).toBeVisible();
      expect(await service.project(initial.id)).toEqual(initial); expect(applies(service)).toHaveLength(beforeApplies); expect(requests(service, "issue_effect_grant")).toHaveLength(beforeGrants);
      await page.evaluate(() => (window as unknown as { __RESTORE_PRODUCTION_STORAGE__: () => void }).__RESTORE_PRODUCTION_STORAGE__());
      await button(page, "Retry Production plan backup").click(); await button(page, "Save production plan").click(); await revision(page, initial.revision + 1);
      final = await service.project(initial.id); expect(final.production_design!.plan!.concept).toBe("  Retained raw author input despite unavailable local backup  ");
      expect(applies(service)).toHaveLength(beforeApplies + 1); expect(requests(service, "issue_effect_grant")).toHaveLength(beforeGrants + 1);
      expect(unrelated(final)).toEqual(unrelated(initial)); expect(await service.reopen(initial.id)).toEqual(final);
    } catch (reason) { primary = { reason }; }
    finally { await finish(page, info, service, [], final, observations, [], primary); }
  });
}

const planScope = (project: Project) => JSON.stringify([project.id, project.generation, project.active_branch, "plan", null]);
async function activePlanCopy(page: Page, scope: string) {
  const result = await page.evaluate(scope => {
    const writerId = sessionStorage.getItem("motionwright.production-writer.v1:" + encodeURIComponent(scope));
    if (!writerId) throw new Error("The plan has no confirmed local writer.");
    const key = "motionwright.production-recovery.v1:" + encodeURIComponent(scope) + ":" + writerId, raw = localStorage.getItem(key);
    if (raw === null) throw new Error("The plan writer has no retained copy.");
    return { writerId, key, raw };
  }, scope);
  return { ...result, draft: JSON.parse(result.raw).draft as ProductionDraft };
}
async function injectFirstPlanRead(page: Page, scope: string, fault: "pointer" | "copy") {
  await page.addInitScript(({ scope, fault }) => {
    const original = Storage.prototype.getItem, marker = "motionwright-test-production-read:" + fault + ":" + scope;
    if (original.call(sessionStorage, marker) === "used") return;
    const pointerKey = "motionwright.production-writer.v1:" + encodeURIComponent(scope);
    const copyPrefix = "motionwright.production-recovery.v1:" + encodeURIComponent(scope) + ":";
    const observation = { fired: false, key: "", fault };
    const exposed = window as unknown as { __PRODUCTION_READ_FAULT__: typeof observation; __RESTORE_PRODUCTION_READ__: () => void };
    exposed.__PRODUCTION_READ_FAULT__ = observation;
    exposed.__RESTORE_PRODUCTION_READ__ = () => { Storage.prototype.getItem = original; };
    Storage.prototype.getItem = function(key: string) {
      if (!observation.fired && ((fault === "pointer" && this === sessionStorage && key === pointerKey)
        || (fault === "copy" && this === localStorage && key.startsWith(copyPrefix)))) {
        observation.fired = true; observation.key = key; sessionStorage.setItem(marker, "used");
        throw new Error("Injected first Production " + fault + " read failure");
      }
      return original.call(this, key);
    };
  }, { scope, fault });
}
async function restorePlanRead(page: Page) {
  return page.evaluate(() => {
    const exposed = window as unknown as { __PRODUCTION_READ_FAULT__: { fired: boolean; key: string; fault: string }; __RESTORE_PRODUCTION_READ__: () => void };
    exposed.__RESTORE_PRODUCTION_READ__(); return exposed.__PRODUCTION_READ_FAULT__;
  });
}

for (const fault of ["pointer", "copy"] as const) for (const outcome of ["ordinary", "UNKNOWN"] as const) {
  test(`Production retries an initial ${fault} read for ${outcome} input without replacing raw intent or replaying a real operation`, async ({ page }, info) => {
    const service = await setup(info), observations: Record<string, unknown> = { fault, outcome };
    const originalInvoke = service.invoke.bind(service);
    let final: Project | undefined, primary: Failure | undefined;
    try {
      const initial = await unlocked(service), scope = planScope(initial); observations.initial = initial;
      await attach(page, service, initial, true);
      const raw = "  Earlier synthetic author direction\nKeep its exact spacing  "; await fillPlan(page, raw);
      await page.getByLabel("Reviewer", { exact: true }).fill("  Retained author reviewer  ");
      await page.getByLabel("Approval note", { exact: true }).fill("  An unsent reviewer note\n  ");
      if (outcome === "UNKNOWN") {
        let armed = true;
        service.invoke = async <T = unknown>(command: string, args: Record<string, unknown> = {}): Promise<T> => {
          const request = args.request as ApplyArgs["request"] | undefined;
          if (!armed || command !== "apply_change" || request?.change.type !== "set_production_plan") return originalInvoke<T>(command, args);
          armed = false; await originalInvoke<Project>(command, args);
          throw new Error("The real plan committed; only its original reply was lost for this recovery scenario.");
        };
        await button(page, "Save production plan").click();
        await expect(page.getByRole("alert").filter({ hasText: "only its original reply was lost" })).toBeVisible();
        await expect(page.getByRole("region", { name: "Unconfirmed Production plan", exact: true })).toBeVisible();
        service.invoke = originalInvoke;
      }
      const before = await activePlanCopy(page, scope), savedBeforeRecovery = await service.project(initial.id);
      expect(before.draft.pending?.outcome ?? null).toBe(outcome === "UNKNOWN" ? "UNKNOWN" : null);
      const writes = applies(service).length, grants = requests(service, "issue_effect_grant").length;
      observations.originalCopy = before; observations.savedBeforeRecovery = savedBeforeRecovery;
      await injectFirstPlanRead(page, scope, fault); await page.reload(); await openProduction(page, true);
      const warning = page.getByRole("alert", { name: "Production plan backup warning", exact: true });
      await expect(warning).toContainText("Injected first Production " + fault + " read failure");
      const freshCopyBlocked = await button(page, "Keep Production plan input in a new copy").isDisabled();
      await expect(button(page, "Save production plan")).toBeDisabled();
      const injection = await restorePlanRead(page); expect(injection.fired).toBe(true);
      expect(injection.key).toBe(fault === "pointer" ? "motionwright.production-writer.v1:" + encodeURIComponent(scope) : before.key);
      observations.injection = injection;
      // The other two paths are intentionally untouched. This distinguishes
      // recovery from a new intent and detects the old placeholder overwrite.
      const gesture = outcome === "ordinary" && fault === "copy" ? "ABA" : outcome === "UNKNOWN" && fault === "pointer" ? "clear" : "untouched";
      let expectedConcept = raw;
      if (gesture !== "untouched") {
        const initialPlaceholder = await concept(page).inputValue();
        await concept(page).fill("Temporary explicit edit while recovery is blocked");
        expectedConcept = gesture === "clear" ? "" : initialPlaceholder; await concept(page).fill(expectedConcept);
      }
      expect(await service.project(initial.id)).toEqual(savedBeforeRecovery);
      expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants);
      await button(page, "Retry Production plan backup").click(); await expect(warning).toHaveCount(0);
      await expect(concept(page)).toHaveValue(expectedConcept);
      const recovered = await activePlanCopy(page, scope);
      expect(recovered.writerId).not.toBe(before.writerId);
      expect(await page.evaluate(key => localStorage.getItem(key), before.key)).toBe(before.raw);
      if (gesture === "untouched") {
        expect(recovered.draft.input).toEqual(before.draft.input); expect(recovered.draft.sequence).toBe(before.draft.sequence);
        expect(recovered.draft.intent).toBe(before.draft.intent);
        await expect(page.getByLabel("Reviewer", { exact: true })).toHaveValue("  Retained author reviewer  ");
      } else {
        expect(recovered.draft.sequence).toBeGreaterThan(before.draft.sequence); expect(recovered.draft.intent).toBe(true);
      }
      expect(recovered.draft.pending).toEqual(before.draft.pending);
      expect(freshCopyBlocked).toBe(true); observations.freshCopyBlocked = freshCopyBlocked;
      if (outcome === "UNKNOWN") expect(recovered.draft.origins).toContainEqual({ key: before.key, raw: before.raw });
      if (outcome === "UNKNOWN" && fault === "copy") {
        const copies = page.getByRole("region", { name: "Production plan recovery copies", exact: true });
        await copies.locator("summary").first().click();
        await expect(copies.getByRole("button", { name: /^Download Production plan copy [0-9]+$/ })).toHaveCount(1);
        const received = page.waitForEvent("download"); await button(page, "Download Production plan copy 1").click();
        const download = await received, path = await download.path();
        if (!path) throw new Error("The retained Production original did not produce a download.");
        const bytes = await readFile(path); expect(bytes.equals(Buffer.from(before.raw, "utf8"))).toBe(true);
        await info.attach("exact-retained-production-original", { body: bytes, contentType: "application/json" });
        observations.originalDownloadBytes = bytes.byteLength;
      }
      expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants);
      observations.gesture = gesture; observations.recoveredCopy = recovered;
      await page.reload(); await openProduction(page, true); await expect(concept(page)).toHaveValue(expectedConcept);
      expect(await service.project(initial.id)).toEqual(savedBeforeRecovery);
      expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants);
      if (outcome === "UNKNOWN") {
        await expect(button(page, "Save production plan")).toBeDisabled();
        await button(page, "Read saved Production plan and history").click();
        await expect(page.getByLabel("Production plan outcome review", { exact: true })).toContainText("consecutive history records");
        await button(page, "Keep earlier Production plan attempt and continue editing").click();
        await expect(page.getByRole("region", { name: "Unconfirmed Production plan", exact: true })).toHaveCount(0);
        expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants);
      }
      const separate = "Separate explicit plan after " + fault + " / " + outcome + " recovery";
      await fillPlan(page, separate); await button(page, "Save production plan").click(); await revision(page, savedBeforeRecovery.revision + 1);
      final = await service.project(initial.id); expect(final.production_design!.plan!.concept).toBe(separate);
      expect(applies(service)).toHaveLength(writes + 1); expect(requests(service, "issue_effect_grant")).toHaveLength(grants + 1);
      expect(unrelated(final)).toEqual(unrelated(initial));
      expect(await page.evaluate(key => localStorage.getItem(key), before.key)).toBe(before.raw);
      const events = await service.history(initial.id, initial.revision);
      expect(events.map(event => event.change.type)).toEqual(outcome === "UNKNOWN" ? ["set_production_plan", "set_production_plan"] : ["set_production_plan"]);
      await service.close(); await service.start();
      expect(await service.project(initial.id)).toEqual(final); expect(await service.history(initial.id, initial.revision)).toEqual(events);
      observations.journal = events;
    } catch (reason) { primary = { reason }; }
    finally { service.invoke = originalInvoke; await finish(page, info, service, [], final, observations, [], primary); }
  });
}

test("Production confirms an empty pointer after an initial read failure while retaining the input typed during the blocker", async ({ page }, info) => {
  const service = await setup(info), observations: Record<string, unknown> = {};
  let final: Project | undefined, primary: Failure | undefined;
  try {
    const initial = await unlocked(service), scope = planScope(initial); observations.initial = initial;
    await service.attachFixturePage(page, initial.id); await injectFirstPlanRead(page, scope, "pointer");
    await page.goto("/"); await openProduction(page, true);
    const warning = page.getByRole("alert", { name: "Production plan backup warning", exact: true });
    await expect(warning).toContainText("Injected first Production pointer read failure");
    const raw = "  New raw direction while the first pointer read is unavailable  "; await fillPlan(page, raw);
    await expect(button(page, "Keep Production plan input in a new copy")).toBeDisabled();
    await expect(button(page, "Save production plan")).toBeDisabled();
    const writes = applies(service).length, grants = requests(service, "issue_effect_grant").length;
    const injection = await restorePlanRead(page); expect(injection.fired).toBe(true); observations.injection = injection;
    expect(await page.evaluate(scope => sessionStorage.getItem("motionwright.production-writer.v1:" + encodeURIComponent(scope)), scope)).toBeNull();
    await button(page, "Retry Production plan backup").click(); await expect(warning).toHaveCount(0); await expect(concept(page)).toHaveValue(raw);
    const copy = await activePlanCopy(page, scope); expect(copy.draft.pending).toBeNull(); expect(copy.draft.intent).toBe(true);
    expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants);
    expect(await service.project(initial.id)).toEqual(initial);
    await page.reload(); await openProduction(page, true); await expect(concept(page)).toHaveValue(raw);
    expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants);
    await button(page, "Save production plan").click(); await revision(page, initial.revision + 1);
    final = await service.project(initial.id); expect(final.production_design!.plan!.concept).toBe(raw);
    expect(applies(service)).toHaveLength(writes + 1); expect(requests(service, "issue_effect_grant")).toHaveLength(grants + 1);
    expect(unrelated(final)).toEqual(unrelated(initial)); expect(await service.reopen(initial.id)).toEqual(final);
    observations.recoveredCopy = copy;
  } catch (reason) { primary = { reason }; }
  finally { await finish(page, info, service, [], final, observations, [], primary); }
});

for (const target of ["component", "plan"] as const) {
  test(`Production ${target} retains its first observed UNKNOWN bytes when a failed recovery read is followed by a same-writer replacement`, async ({ page }, info) => {
    const service = await setup(info), observations: Record<string, unknown> = { target };
    const originalInvoke = service.invoke.bind(service);
    let final: Project | undefined, primary: Failure | undefined;
    try {
      const initial = await unlocked(service), sceneId = target === "component" ? heroCreationScene(initial).id : null;
      const scope = productionScope(initial, target === "plan" ? { kind: "plan" } : { kind: "hero", sceneId });
      const label = target === "plan" ? "Production plan" : "Component";
      await attach(page, service, initial, target === "plan");
      if (target === "plan") await fillPlan(page, "An actual original plan before a failed recovery read");
      else await headline(page).fill("An actual original component");
      let armed = true;
      service.invoke = async <T = unknown>(command: string, args: Record<string, unknown> = {}): Promise<T> => {
        const request = args.request as ApplyArgs["request"] | undefined;
        if (!armed || command !== "apply_change" || request?.change.type !== (target === "plan" ? "set_production_plan" : "upsert_product_hero"))
          return originalInvoke<T>(command, args);
        armed = false; await originalInvoke<Project>(command, args);
        throw new Error("The real Production mutation committed; its original response delivery was lost.");
      };
      await button(page, target === "plan" ? "Save production plan" : "Add to scene").click();
      const unknown = page.getByRole("region", { name: "Unconfirmed " + label, exact: true });
      await expect(unknown).toBeVisible(); service.invoke = originalInvoke;
      final = await service.project(initial.id); expect(final.revision).toBe(initial.revision + 1);
      const first = await activePlanCopy(page, scope), before = await service.observeStoredProject(final);
      expect(first.draft.pending?.outcome).toBe("UNKNOWN");
      const writes = applies(service).length, grants = requests(service, "issue_effect_grant").length;
      const reopenEditor = async () => {
        await page.reload(); await openProduction(page, target === "plan");
        if (sceneId) await page.getByLabel("Production working scene").selectOption(sceneId);
      };
      await injectFirstPlanRead(page, scope, "copy"); await reopenEditor();
      const warning = page.getByRole("alert", { name: label + " backup warning", exact: true });
      await expect(warning).toContainText("Injected first Production copy read failure");
      expect((await restorePlanRead(page)).fired).toBe(true);
      const input = target === "plan" ? concept(page) : headline(page);
      await input.fill("Later text authored during unavailable recovery"); await input.fill("");
      await button(page, "Retry " + label + " backup").click();
      await expect(warning).toHaveCount(0); await expect(unknown).toBeVisible(); await expect(input).toHaveValue("");
      const recovered = await activePlanCopy(page, scope);
      expect(recovered.draft.pending).toEqual(first.draft.pending);
      expect(await page.evaluate(key => localStorage.getItem(key), first.key)).toBe(first.raw);
      expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants);
      // Re-arm the same one-shot read fault for the real recovered writer.
      await page.evaluate(marker => sessionStorage.removeItem(marker), "motionwright-test-production-read:copy:" + scope);
      await reopenEditor(); await expect(warning).toContainText("Injected first Production copy read failure");
      expect((await restorePlanRead(page)).fired).toBe(true);
      await input.fill("Later input after the second read failure");
      const replacementCopy = JSON.parse(recovered.raw); replacementCopy.draft.pending = null;
      const replacement = JSON.stringify(replacementCopy);
      // B is a valid local copy under A's writer, but is not the bytes that
      // this failed read first observed. Its removal of UNKNOWN is not consent.
      expect(decodeProductionCopy(replacement, scope, recovered.writerId).draft.pending).toBeNull();
      await page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key: recovered.key, raw: replacement });
      await button(page, "Retry " + label + " backup").click();
      await expect(warning, "PRODUCTION_FIRST_READ_SAME_WRITER_REPLACEMENT_REFUSED").toContainText("original Production recovery bytes changed");
      await expect(input).toHaveValue("Later input after the second read failure");
      await expect(button(page, target === "plan" ? "Save production plan" : "Update component")).toBeDisabled();
      const copies = page.getByRole("region", { name: label + " recovery copies", exact: true });
      await copies.locator("summary").first().click();
      const received = page.waitForEvent("download"); await button(page, "Download " + label + " copy 1").click();
      const downloaded = await (await received).path();
      if (!downloaded) throw new Error("The first Production observation did not produce a download.");
      const bytes = await readFile(downloaded);
      expect(bytes.equals(Buffer.from(recovered.raw, "utf8"))).toBe(true);
      await expect(button(page, "Discard " + label + " copy 1")).toBeDisabled();
      expect(await page.evaluate(key => localStorage.getItem(key), recovered.key)).toBe(replacement);
      expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants);
      const after = await service.observeStoredProject(final);
      expect(after.project).toEqual(before.project); expect(after.journal).toEqual(before.journal);
      await service.close(); await service.start();
      expect(await service.project(final.id)).toEqual(final); expect(await service.history(final.id, 0)).toEqual(before.journal);
      Object.assign(observations, { initial, first, recovered, replacement, before, after, writes, grants, additionalMutations: 0, additionalGrants: 0 });
      await info.attach("first-observed-production-copy", { body: bytes, contentType: "application/json" });
      await page.screenshot({ path: info.outputPath("production-first-observed-copy.png"), fullPage: true });
    } catch (reason) { primary = { reason }; }
    finally { service.invoke = originalInvoke; await finish(page, info, service, [], final, observations, [], primary); }
  });
}

type AttachmentFields = { assetId: string; renderer: string; version: string };
type AttachmentCapsule = Extract<Change, { type: "upsert_native_capsule" }>["capsule"];
const attachmentAsset = (page: Page) => page.getByRole("combobox", { name: "Imported source asset", exact: true });
const attachmentRenderer = (page: Page) => page.getByRole("textbox", { name: "Native renderer", exact: true });
const attachmentVersion = (page: Page) => page.getByRole("textbox", { name: "Source renderer version", exact: true });
async function openAttachments(page: Page, sceneId: string) {
  await button(page, "Production").click(); await button(page, "Native sources").click();
  await page.getByLabel("Production working scene").selectOption(sceneId); await expect(attachmentRenderer(page)).toBeVisible();
}
async function attachSources(page: Page, service: ScopedChangeService, project: Project, sceneId: string) {
  await service.attachFixturePage(page, project.id); await page.goto("/"); await openAttachments(page, sceneId);
}
function attachmentFields(project: Project): AttachmentFields {
  const asset = project.assets.find(value => value.content_sha256);
  if (!asset) throw new Error("The real service fixture needs an existing digest-bound asset for opaque attachment.");
  return { assetId: asset.id, renderer: "  Authored opaque renderer  ", version: "  Authored version 24.5  " };
}
async function fillAttachment(page: Page, fields: AttachmentFields) {
  await attachmentAsset(page).selectOption(fields.assetId); await attachmentRenderer(page).fill(fields.renderer); await attachmentVersion(page).fill(fields.version);
}
async function expectAttachment(page: Page, fields: AttachmentFields) {
  await expect(attachmentAsset(page)).toHaveValue(fields.assetId);
  await expect(attachmentRenderer(page)).toHaveValue(fields.renderer); await expect(attachmentVersion(page)).toHaveValue(fields.version);
}
function attachmentFrom(request: ApplyArgs): AttachmentCapsule {
  if (request.request.change.type !== "upsert_native_capsule") throw new Error("Expected the existing opaque-capsule mutation.");
  return request.request.change.capsule;
}
function expectOnlyAttachments(before: Project, after: Project, added: AttachmentCapsule[]) {
  expect(unrelated(after)).toEqual(unrelated(before)); expect(after.scenes).toEqual(before.scenes);
  expect(after.production_design).toEqual({ ...before.production_design, capsules: [...(before.production_design?.capsules ?? []), ...added] });
  for (const capsule of added) {
    expect(capsule.fidelity).toMatchObject({ visual: "unavailable", temporal: "unavailable", structural: "native", editable: "unavailable", evidence_sha256: null });
    expect(capsule.editable_parameters).toEqual([]); expect(capsule.fidelity.losses.length).toBeGreaterThan(0);
  }
}
async function expectStoredCopies(page: Page, copies: { key: string; raw: string }[]) {
  expect(await page.evaluate(copies => copies.map(copy => ({ key: copy.key, raw: localStorage.getItem(copy.key) })), copies)).toEqual(copies);
}

test("opaque source attachment raw input and a silent pointer failure preserve the existing asset before one explicit SQLite attachment", async ({ page }, info) => {
  const service = await setup(info), observations: Record<string, unknown> = {};
  let final: Project | undefined, primary: Failure | undefined;
  try {
    const initial = await unlocked(service), sceneId = initial.scenes[0].id, raw = attachmentFields(initial);
    observations.initial = initial; await attachSources(page, service, initial, sceneId);
    const writes = applies(service).length, grants = requests(service, "issue_effect_grant").length;
    await fillAttachment(page, raw); await button(page, "Timeline").click(); await openAttachments(page, sceneId); await expectAttachment(page, raw);
    await page.reload(); await openAttachments(page, sceneId); await expectAttachment(page, raw);
    expect(await service.project(initial.id)).toEqual(initial); expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants);
    await page.evaluate(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (this === sessionStorage && key.startsWith("motionwright.production-writer.v1:")) return;
        return set.call(this, key, value);
      };
      (window as unknown as { __RESTORE_ATTACHMENT_STORAGE__: () => void }).__RESTORE_ATTACHMENT_STORAGE__ = () => { Storage.prototype.setItem = set; };
    });
    // A fresh writer is required after the recovered copy; its pointer cannot
    // be silently treated as confirmed just because the earlier input survived.
    const later = { ...raw, renderer: "  Later renderer through a failed pointer  " };
    await attachmentRenderer(page).fill(later.renderer);
    await expect(page.getByRole("alert", { name: "Source attachment backup warning", exact: true })).toBeVisible();
    await expect(button(page, "Attach source to scene")).toBeDisabled();
    await button(page, "Timeline").click(); await openAttachments(page, sceneId); await expectAttachment(page, later);
    expect(await service.project(initial.id)).toEqual(initial); expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants);
    await page.evaluate(() => (window as unknown as { __RESTORE_ATTACHMENT_STORAGE__: () => void }).__RESTORE_ATTACHMENT_STORAGE__());
    await button(page, "Retry Source attachment backup").click();
    await attachmentAsset(page).selectOption(""); await expect(button(page, "Attach source to scene")).toBeDisabled();
    await expectAttachment(page, { ...later, assetId: "" }); expect(applies(service)).toHaveLength(writes);
    await attachmentAsset(page).selectOption(later.assetId); await button(page, "Attach source to scene").click(); await revision(page, initial.revision + 1);
    await expect(page.getByRole("region", { name: "Unconfirmed Source attachment", exact: true })).toHaveCount(0);
    await expect(button(page, "Attach source to scene")).toBeDisabled(); await expectAttachment(page, later);
    const sent = applies(service).slice(writes); expect(sent).toHaveLength(1); const capsule = attachmentFrom(sent[0]);
    const asset = initial.assets.find(value => value.id === later.assetId)!;
    expect(capsule).toMatchObject({ scene_id: sceneId, source_asset_id: asset.id, source_sha256: asset.content_sha256, label: asset.name,
      fidelity: { renderer: later.renderer, renderer_version: later.version } });
    final = await service.project(initial.id); expectOnlyAttachments(initial, final, [capsule]);
    expect(requests(service, "issue_effect_grant")).toHaveLength(grants + 1); expect(requests(service, "prepare_file_import")).toHaveLength(0);
    const oracle = await service.observeStoredProject(final);
    expect(oracle.journal.filter(event => event.revision > initial.revision).map(event => event.change)).toEqual([sent[0].request.change]);
    await service.close(); await service.start(); expect(await service.project(initial.id)).toEqual(final); expect(await service.history(initial.id, 0)).toEqual(oracle.journal);
    await page.reload(); await openAttachments(page, sceneId); await expectAttachment(page, later); await expect(button(page, "Attach source to scene")).toBeDisabled();
    Object.assign(observations, { raw, later, sent, oracle, additionalMutations: 1, additionalGrants: 1 });
    await page.screenshot({ path: info.outputPath("opaque-source-attachment-persisted.png"), fullPage: true });
  } catch (reason) { primary = { reason }; }
  finally { await finish(page, info, service, [], final, observations, [], primary); }
});

test("opaque source attachment late real ACK retains two scene drafts and permits only a separate explicit later attachment", async ({ page }, info) => {
  const service = await setup(info), observations: Record<string, unknown> = {};
  let final: Project | undefined, primary: Failure | undefined, hold: ReturnType<typeof holdReply> | undefined;
  try {
    const initial = await unlocked(service); expect(initial.scenes.length).toBeGreaterThan(1);
    const sceneA = initial.scenes[0].id, sceneB = initial.scenes[1].id, raw = attachmentFields(initial);
    const later = { ...raw, renderer: "  Later renderer for scene A  ", version: "  Later A version  " };
    const other = { ...raw, renderer: "  Independent renderer B  ", version: "  Independent B version  " };
    observations.initial = initial; await attachSources(page, service, initial, sceneA);
    const writes = applies(service).length, grants = requests(service, "issue_effect_grant").length;
    await fillAttachment(page, raw); hold = holdReply(service, "upsert_native_capsule"); await button(page, "Attach source to scene").click();
    const savedOriginal = await hold.observed, first = attachmentFrom(applies(service)[writes]);
    expect(savedOriginal.revision).toBe(initial.revision + 1); expectOnlyAttachments(initial, savedOriginal, [first]);
    const armed = await activePlanCopy(page, productionScope(initial, { kind: "source", sceneId: sceneA }));
    expect(armed.draft.pending?.id).toBe(first.id); expect(armed.draft.pending?.value).toEqual(first);
    await fillAttachment(page, later); await page.getByLabel("Production working scene").selectOption(sceneB);
    await expectAttachment(page, { assetId: "", renderer: "hyperframes", version: "unverified" }); await fillAttachment(page, other);
    hold.release(); await hold.dispose(); await revision(page, initial.revision + 1); await expectAttachment(page, other);
    await button(page, "Timeline").click(); await openAttachments(page, sceneA); await expectAttachment(page, later);
    await expect(page.getByRole("region", { name: "Unconfirmed Source attachment", exact: true })).toHaveCount(0);
    expect(applies(service)).toHaveLength(writes + 1); expect(requests(service, "issue_effect_grant")).toHaveLength(grants + 1);
    await button(page, "Attach source to scene").click(); await revision(page, initial.revision + 2);
    const sent = applies(service).slice(writes); expect(sent).toHaveLength(2); const second = attachmentFrom(sent[1]);
    expect(second.id).not.toBe(first.id); expect(first.scene_id).toBe(sceneA); expect(second.scene_id).toBe(sceneA);
    expect(first.fidelity).toMatchObject({ renderer: raw.renderer, renderer_version: raw.version });
    expect(second.fidelity).toMatchObject({ renderer: later.renderer, renderer_version: later.version });
    expect(sent[1].request.revision).toBe(initial.revision + 1); expect(sent[1].request.request_id).not.toBe(sent[0].request.request_id);
    expect(sent[1].request.effect_grant).not.toBe(sent[0].request.effect_grant); expect(requests(service, "issue_effect_grant")).toHaveLength(grants + 2);
    final = await service.project(initial.id); expectOnlyAttachments(initial, final, [first, second]);
    await page.getByLabel("Production working scene").selectOption(sceneB); await expectAttachment(page, other);
    const oracle = await service.observeStoredProject(final);
    expect(oracle.journal.filter(event => event.revision > initial.revision).map(event => event.change)).toEqual(sent.map(value => value.request.change));
    await service.close(); await service.start(); expect(await service.project(initial.id)).toEqual(final); expect(await service.history(initial.id, 0)).toEqual(oracle.journal);
    await page.reload(); await openAttachments(page, sceneB); await expectAttachment(page, other); expect(applies(service)).toHaveLength(writes + 2);
    Object.assign(observations, { raw, later, other, armed, savedOriginal, sent, oracle, additionalMutations: 2, additionalGrants: 2 });
  } catch (reason) { primary = { reason }; }
  finally { await finish(page, info, service, [], final, observations, hold ? [() => hold!.dispose()] : [], primary); }
});

test("opaque source attachment lost committed service reply preserves the exact submitted capsule and later cleared input without replay", async ({ page }, info) => {
  const service = await setup(info), observations: Record<string, unknown> = {};
  const original = service.invoke.bind(service); let final: Project | undefined, primary: Failure | undefined;
  try {
    const initial = await unlocked(service), sceneId = initial.scenes[0].id, raw = attachmentFields(initial), scope = productionScope(initial, { kind: "source", sceneId });
    observations.initial = initial; await attachSources(page, service, initial, sceneId);
    const writes = applies(service).length, grants = requests(service, "issue_effect_grant").length;
    let armed = true;
    service.invoke = async <T = unknown>(command: string, args: Record<string, unknown> = {}): Promise<T> => {
      const request = args.request as ApplyArgs["request"] | undefined;
      if (!armed || command !== "apply_change" || request?.change.type !== "upsert_native_capsule") return original<T>(command, args);
      armed = false; await original<Project>(command, args);
      throw new Error("The real opaque attachment committed; original reply delivery was lost.");
    };
    await fillAttachment(page, raw); await button(page, "Attach source to scene").click();
    const unknown = page.getByRole("region", { name: "Unconfirmed Source attachment", exact: true });
    await expect(unknown).toBeVisible(); await expect(page.getByRole("alert").filter({ hasText: "original reply delivery was lost" })).toBeVisible(); service.invoke = original;
    const submitted = attachmentFrom(applies(service)[writes]), later = { assetId: "", renderer: "", version: "  Later unfinished attachment version  " };
    await fillAttachment(page, later);
    const first = await activePlanCopy(page, scope); expect(first.draft.pending?.id).toBe(submitted.id); expect(first.draft.pending?.value).toEqual(submitted);
    final = await service.project(initial.id); expect(final.revision).toBe(initial.revision + 1); expectOnlyAttachments(initial, final, [submitted]);
    const oracle = await service.observeStoredProject(final), originals = [{ key: first.key, raw: first.raw }];
    await page.reload(); await openAttachments(page, sceneId); await expectAttachment(page, later); await expect(unknown).toBeVisible();
    await expect(button(page, "Attach source to scene")).toBeDisabled(); await expectStoredCopies(page, originals);
    expect(applies(service)).toHaveLength(writes + 1); expect(requests(service, "issue_effect_grant")).toHaveLength(grants + 1);
    await button(page, "Read saved Source attachment and history").click();
    const review = page.getByLabel("Source attachment outcome review", { exact: true });
    await expect(review).toContainText("1 contain matching values"); await review.locator("summary").click();
    const snapshot = JSON.parse((await review.locator("pre").textContent())!); expect(snapshot.submitted).toEqual(submitted); expect(snapshot.saved).toEqual([submitted]);
    await button(page, "Keep earlier Source attachment attempt and continue editing").click(); await expect(unknown).toHaveCount(0);
    await expectAttachment(page, later); await expect(button(page, "Attach source to scene")).toBeDisabled(); await expectStoredCopies(page, originals);
    expect(applies(service)).toHaveLength(writes + 1); expect(requests(service, "issue_effect_grant")).toHaveLength(grants + 1);
    expect(await service.project(initial.id)).toEqual(final); expect(await service.history(initial.id, 0)).toEqual(oracle.journal);
    await service.close(); await service.start(); expect(await service.project(initial.id)).toEqual(final); expect(await service.history(initial.id, 0)).toEqual(oracle.journal);
    await page.reload(); await openAttachments(page, sceneId); await expectAttachment(page, later); await expectStoredCopies(page, originals);
    Object.assign(observations, { submitted, later, first, oracle, additionalMutations: 1, additionalGrants: 1, replayedOriginal: false });
  } catch (reason) { primary = { reason }; }
  finally { service.invoke = original; await finish(page, info, service, [], final, observations, [], primary); }
});

test("opaque source attachment pre-dispatch delivery interruption stays UNKNOWN on N until a real peer advances SQLite, with no original replay", async ({ page }, info) => {
  const service = await setup(info), peers: ScopedChangeService[] = [], observations: Record<string, unknown> = {};
  const original = service.invoke.bind(service); let final: Project | undefined, primary: Failure | undefined;
  try {
    const initial = await unlocked(service), sceneId = initial.scenes[0].id, raw = attachmentFields(initial), scope = productionScope(initial, { kind: "source", sceneId });
    observations.initial = initial; await attachSources(page, service, initial, sceneId);
    const writes = applies(service).length, grants = requests(service, "issue_effect_grant").length;
    const attempts: ApplyArgs["request"][] = [];
    // This injected transport fault occurs before service dispatch. It is not a
    // fabricated StudioService rejection or proof that an arbitrary UNKNOWN did not commit.
    service.invoke = async <T = unknown>(command: string, args: Record<string, unknown> = {}): Promise<T> => {
      const request = args.request as ApplyArgs["request"] | undefined;
      if (attempts.length || command !== "apply_change" || request?.change.type !== "upsert_native_capsule") return original<T>(command, args);
      attempts.push(structuredClone(request));
      throw new Error("Injected pre-dispatch transport interruption; original apply_change was not sent by this test.");
    };
    await fillAttachment(page, raw); await button(page, "Attach source to scene").click();
    const unknown = page.getByRole("region", { name: "Unconfirmed Source attachment", exact: true });
    await expect(unknown).toBeVisible(); await expect(page.getByRole("alert").filter({ hasText: "Injected pre-dispatch transport interruption" })).toBeVisible(); service.invoke = original;
    expect(attempts).toHaveLength(1); const attempted = attempts[0]; expect(attempted.change.type).toBe("upsert_native_capsule");
    const later = { ...raw, renderer: "  Later attachment kept through UNKNOWN  " }; await attachmentRenderer(page).fill(later.renderer);
    const first = await activePlanCopy(page, scope), originals = [{ key: first.key, raw: first.raw }];
    expect(first.draft.pending?.outcome).toBe("UNKNOWN");
    const submitted = attachmentFrom({ request: attempted });
    expect(first.draft.pending?.id).toBe(submitted.id); expect(first.draft.pending?.value).toEqual(submitted);
    expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants + 1);
    expect(await service.project(initial.id)).toEqual(initial); expect(await service.history(initial.id, initial.revision)).toEqual([]);
    await button(page, "Read saved Source attachment and history").click();
    const review = page.getByLabel("Source attachment outcome review", { exact: true });
    await expect(review).toContainText("Read saved r" + initial.revision + " and 0 consecutive history records");
    await expect(review).toContainText("could still commit"); await expect(button(page, "Keep earlier Source attachment attempt and continue editing")).toBeDisabled();
    await page.reload(); await openAttachments(page, sceneId); await expectAttachment(page, later); await expect(unknown).toBeVisible();
    await button(page, "Read saved Source attachment and history").click();
    await expect(button(page, "Keep earlier Source attachment attempt and continue editing")).toBeDisabled(); await expectStoredCopies(page, originals);
    expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants + 1);
    const peer = await service.peer(); peers.push(peer);
    final = await peer.apply(await peer.project(initial.id), { type: "rename_project", title: initial.title + " / independent attachment review" });
    expect(final.revision).toBe(initial.revision + 1); expect(final.branches.find(branch => branch.id === final!.active_branch)?.head_revision).toBe(final.revision);
    expect(final.production_design?.capsules).toEqual(initial.production_design?.capsules);
    expect((final.production_design?.capsules ?? []).some(capsule => capsule.id === submitted.id)).toBe(false);
    await page.reload(); await openAttachments(page, sceneId); await expectAttachment(page, later);
    await button(page, "Read saved Source attachment and history").click();
    await expect(review).toContainText("Read saved r" + final.revision + " and 1 consecutive history records");
    await expect(button(page, "Keep earlier Source attachment attempt and continue editing")).toBeEnabled();
    await button(page, "Keep earlier Source attachment attempt and continue editing").click(); await expect(unknown).toHaveCount(0);
    await expectAttachment(page, later); await expect(button(page, "Attach source to scene")).toBeEnabled(); await expectStoredCopies(page, originals);
    expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants + 1);
    const oracle = await service.observeStoredProject(final);
    expect(oracle.journal.filter(event => event.revision > initial.revision).map(event => event.change.type)).toEqual(["rename_project"]);
    expect(await service.project(initial.id)).toEqual(final); await peer.close(); await service.close(); await service.start();
    expect(await service.project(initial.id)).toEqual(final); expect(await service.history(initial.id, 0)).toEqual(oracle.journal);
    Object.assign(observations, { attemptedBeforeDispatch: attempted, first, later, oracle, additionalEditorMutations: 0, additionalEditorGrants: 1, replayedOriginal: false });
  } catch (reason) { primary = { reason }; }
  finally { service.invoke = original; await finish(page, info, service, peers, final, observations, [], primary); }
});

const boundaryField = (page: Page, name: string) => page.getByLabel("Boundary " + name, { exact: true });
const boundaryBinding = (page: Page) => page.getByRole("region", { name: "Boundary source binding", exact: true });
async function openBoundaries(page: Page, sceneId: string, boundaryId = "") {
  await button(page, "Production").click(); await button(page, "Scene boundaries").click();
  await page.getByLabel("Production working scene").selectOption(sceneId);
  await expect(page.getByRole("region", { name: "Scene boundary editor", exact: true })).toBeVisible();
  await page.getByLabel("Saved scene boundary", { exact: true }).selectOption(boundaryId);
}
function boundaryAuthoring(project: Project) {
  const scene = project.scenes.find(value => value.renderer === "motion-canvas" && value.nodes.length > 0);
  const profile = project.deliverables[0];
  if (!scene || !profile) throw new Error("Scene boundary coverage needs an existing editable scene and delivery profile from the real service fixture.");
  const num = Number(profile.frame_rate.num), den = Number(profile.frame_rate.den);
  for (const part of [num, den]) {
    expect(Number.isSafeInteger(part)).toBe(true); expect(part).toBeGreaterThan(0); expect(part).toBeLessThanOrEqual(0xffffffff);
  }
  // These are explicit test author choices. The UI must not invent missing
  // film options, derive a SHA, or claim that this editorial snapshot rendered.
  const options: SceneBoundaryFilmOptions = { frame_rate: { num, den }, font_family: "Instrument Sans Variable",
    mono_font_family: "IBM Plex Mono", role: "evidence", archetype: "evidence_frame" };
  return { scene, profile, options };
}
async function fillBoundaryAuthoring(page: Page, profileId: string, options: SceneBoundaryFilmOptions) {
  await boundaryField(page, "delivery profile").selectOption(profileId);
  await boundaryField(page, "frame rate numerator").fill(String(options.frame_rate.num));
  await boundaryField(page, "frame rate denominator").fill(String(options.frame_rate.den));
  await boundaryField(page, "font family").fill(options.font_family);
  await boundaryField(page, "mono font family").fill(options.mono_font_family);
  await boundaryField(page, "narrative role").selectOption(options.role);
  await boundaryField(page, "archetype").selectOption(options.archetype);
  await boundaryField(page, "input mode").selectOption("self_contained");
  await boundaryField(page, "definition").selectOption("draft_incomplete");
}
async function readBoundaryBinding(page: Page) {
  const raw = await boundaryBinding(page).locator("pre").textContent();
  if (!raw) throw new Error("The editor did not expose its inspected SceneBoundary source.");
  return JSON.parse(raw) as Pick<SceneBoundaryAuthoringContext, "source" | "predecessor">;
}
function boundaryInspection(service: ScopedChangeService, index: number) {
  const call = requests(service, "scene_boundary_authoring_context")[index];
  if (!call || !("command" in call.payload)) throw new Error("The expected SceneBoundary context request was not sent to the real service.");
  const request = call.payload.args?.request as SceneBoundaryContextRequest;
  const reply = service.transcript.find(entry => entry.direction === "response" && entry.processId === call.processId && entry.payload.id === call.payload.id);
  if (!reply || !("ok" in reply.payload)) throw new Error("The real SceneBoundary context response has not arrived.");
  return { request, reply: reply.payload };
}
function expectBoundaryContext(service: ScopedChangeService, index: number, project: Project, sceneId: string,
  profileId: string, options: SceneBoundaryFilmOptions) {
  const inspection = boundaryInspection(service, index);
  expect(inspection.request).toEqual({ project_id: project.id,
    expected: { resource: "project:" + project.id, generation: project.generation, revision: project.revision },
    branch_id: project.active_branch, scene_id: sceneId, deliverable_profile_id: profileId,
    authored_film_options: options, predecessor_boundary_id: null });
  if (!inspection.reply.ok) throw new Error("Actual SceneBoundary context was rejected: " + JSON.stringify(inspection.reply.error));
  const context = inspection.reply.result as SceneBoundaryAuthoringContext;
  expect(context).toEqual({ schema: "motionwright.scene-boundary-authoring-context/1", scene_id: sceneId,
    source: { project_id: project.id, generation: project.generation, branch_id: project.active_branch,
      authored_revision: project.revision, deliverable_profile_id: profileId, film_options: options,
      dependencies_sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }, predecessor: null });
  return context;
}
function boundaryFrom(request: ApplyArgs): SceneBoundary {
  if (request.request.change.type !== "upsert_scene_boundary") throw new Error("Expected the canonical SceneBoundary upsert mutation.");
  return request.request.change.boundary;
}
function expectOnlyBoundaries(before: Project, after: Project, boundaries: SceneBoundary[]) {
  expect(unrelated(after)).toEqual(unrelated(before)); expect(after.scenes).toEqual(before.scenes);
  const earlier = structuredClone(before.production_design), current = structuredClone(after.production_design);
  if (earlier) delete earlier.scene_boundaries;
  if (current) delete current.scene_boundaries;
  expect(current).toEqual(earlier); expect(after.production_design?.scene_boundaries ?? []).toEqual(boundaries);
}

test("Cut review retains mapped focal objects across saved tiled beats after SQLite reopen", async ({ page }, info) => {
  const service = await setup(info), observations: Record<string, unknown> = {};
  let final: Project | undefined, primary: Failure | undefined;
  try {
    let project = await unlocked(service);
    const template = boundaryAuthoring(project).scene.nodes[0];
    const scenes: string[] = [], nodes: string[] = [];
    for (const name of ["Focal setup", "Focal payoff"]) {
      project = await service.apply(project, { type: "add_scene", name, objective: "Preserve focal identity at the cut", duration_seconds: 2 });
      const scene = project.scenes.at(-1)!;
      const node = { ...structuredClone(template), id: randomUUID(), name: "Retained focal object",
        kind: "rectangle", parent_id: null, text: null, coordinate_space: "project_pixels" as const,
        x: 650, y: 350, width: 250, height: 180, rotation_deg: 0, opacity: 1,
        style: { ...template.style, blend_mode: "normal" as const, fill: "#4281a4" },
        relations: [], property_locks: [], keyframes: [],
      };
      project = await service.apply(project, { type: "add_canvas_node", scene_id: scene.id, node });
      for (const start of ["0", "1"]) project = await service.apply(project, { type: "upsert_scene_beat", scene_id: scene.id,
        beat: { id: randomUUID(), label: "Editorial beat " + start, objective: "Keep the source object visible",
          start: { num: start, den: "1" }, duration: { num: "1", den: "1" } } });
      scenes.push(scene.id); nodes.push(node.id);
    }
    const { profile, options } = boundaryAuthoring(project);
    const declarations: SceneBoundary[] = [];
    for (const sceneId of scenes) {
      const predecessor = declarations.at(-1) ?? null;
      const request: SceneBoundaryContextRequest = { project_id: project.id,
        expected: { resource: "project:" + project.id, generation: project.generation, revision: project.revision },
        branch_id: project.active_branch, scene_id: sceneId, deliverable_profile_id: profile.id,
        authored_film_options: options, predecessor_boundary_id: predecessor?.id ?? null,
      };
      const context = await service.invoke<SceneBoundaryAuthoringContext>("scene_boundary_authoring_context", { request });
      const scene = project.scenes.find(value => value.id === sceneId)!;
      const endpoint = { nodes: scene.nodes, camera: scene.camera, assets: [] };
      const boundary: SceneBoundary = { id: randomUUID(), version: 1, scene_id: sceneId,
        definition: { kind: "explicit", source: context.source, entry: endpoint, exit: endpoint },
        input: predecessor ? { kind: "predecessor", scene_id: context.predecessor!.scene_id,
          boundary_id: context.predecessor!.boundary_id, exit_sha256: context.predecessor!.exit_sha256,
          appearances: [{ predecessor_node_id: nodes[0], successor_node_id: nodes[1] }],
        } : { kind: "self_contained" },
      };
      project = await service.apply(project, { type: "upsert_scene_boundary", boundary });
      declarations.push(boundary);
    }
    final = project;
    const writes = applies(service).length, grants = requests(service, "issue_effect_grant").length;
    await service.close(); await service.start();
    expect(await service.project(project.id)).toEqual(project);
    await service.attachFixturePage(page, project.id); await page.goto("/");
    await openBoundaries(page, scenes[1], declarations[1].id);
    const review = page.getByLabel("Authored appearance continuity review", { exact: true });
    await expect(review).toContainText("Appearance 1: Pose match");
    await expect(review).toContainText("Center displacement: 0.00 output px.");
    expect(await service.project(project.id)).toEqual(project);
    expect(await service.history(project.id, project.revision)).toEqual([]);
    expect(applies(service)).toHaveLength(writes);
    expect(requests(service, "issue_effect_grant")).toHaveLength(grants);
    observations.declarations = declarations;
  } catch (reason) { primary = { reason }; }
  finally { await finish(page, info, service, [], final, observations, [], primary); }
});

test("Scene boundary explicit source binding, Draft and Explicit saves preserve authored objects and assets through SQLite reopen and journalled removal", async ({ page }, info) => {
  const service = await setup(info), observations: Record<string, unknown> = {};
  let final: Project | undefined, primary: Failure | undefined;
  try {
    const initial = await unlocked(service), { scene, profile, options } = boundaryAuthoring(initial);
    const existing = initial.production_design?.scene_boundaries ?? [];
    const asset = initial.assets.find(value => value.content_sha256);
    if (!asset?.content_sha256) throw new Error("Scene boundary coverage needs the fixture's existing digest-bound asset.");
    const writes = applies(service).length, grants = requests(service, "issue_effect_grant").length;
    observations.initial = initial;
    await service.attachFixturePage(page, initial.id); await page.goto("/"); await openBoundaries(page, scene.id);
    await expect(boundaryField(page, "delivery profile")).toHaveValue("");
    await expect(boundaryField(page, "font family")).toHaveValue("");
    await expect(boundaryField(page, "mono font family")).toHaveValue("");
    await fillBoundaryAuthoring(page, profile.id, options);
    await boundaryField(page, "entry snapshot").fill("null"); await boundaryField(page, "exit snapshot").fill("null");
    await expect(page.getByRole("status", { name: "Boundary input needs attention", exact: true })).toHaveCount(0);
    expect(requests(service, "scene_boundary_authoring_context")).toHaveLength(0);
    await button(page, "Bind boundary source").click(); await expect(button(page, "Rebind boundary source")).toBeVisible();
    const firstContext = expectBoundaryContext(service, 0, initial, scene.id, profile.id, options);
    expect(await readBoundaryBinding(page)).toEqual({ source: firstContext.source, predecessor: null });
    expect(await service.project(initial.id)).toEqual(initial);
    expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants);
    await button(page, "Save scene boundary").click(); await revision(page, initial.revision + 1);
    const draft = boundaryFrom(applies(service)[writes]);
    expect(draft).toEqual({ version: 1, id: expect.any(String), scene_id: scene.id, input: { kind: "self_contained" },
      definition: { kind: "draft_incomplete", source: firstContext.source, entry: null, exit: null } });
    final = await service.project(initial.id); const savedDraft = final;
    expectOnlyBoundaries(initial, savedDraft, [...existing, draft]);
    await page.reload(); await openBoundaries(page, scene.id, draft.id);
    await expect(boundaryField(page, "definition")).toHaveValue("draft_incomplete");
    expect(await readBoundaryBinding(page)).toEqual({ source: firstContext.source, predecessor: null });
    await button(page, "Copy saved scene to entry").click(); await button(page, "Copy saved scene to exit").click();
    const copiedEntry = JSON.parse(await boundaryField(page, "entry snapshot").inputValue()) as SceneBoundaryEndpoint;
    const copiedExit = JSON.parse(await boundaryField(page, "exit snapshot").inputValue()) as SceneBoundaryEndpoint;
    expect(copiedEntry).toEqual({ nodes: scene.nodes, camera: scene.camera, assets: [] }); expect(copiedExit).toEqual(copiedEntry);
    const entry: SceneBoundaryEndpoint = { ...copiedEntry, assets: [{ asset_id: asset.id, content_sha256: asset.content_sha256 }] };
    const exit: SceneBoundaryEndpoint = { ...copiedExit, camera: { ...scene.camera, center_x: scene.camera.center_x + 24 }, assets: entry.assets };
    await boundaryField(page, "entry snapshot").fill(JSON.stringify(entry, null, 2));
    await boundaryField(page, "exit snapshot").fill(JSON.stringify(exit, null, 2));
    await boundaryField(page, "definition").selectOption("explicit");
    await button(page, "Rebind boundary source").click();
    await expect.poll(async () => (await readBoundaryBinding(page)).source.authored_revision).toBe(savedDraft.revision);
    const explicitContext = expectBoundaryContext(service, 1, savedDraft, scene.id, profile.id, options);
    expect(explicitContext.source.dependencies_sha256).toBe(firstContext.source.dependencies_sha256);
    expect(applies(service)).toHaveLength(writes + 1); expect(requests(service, "issue_effect_grant")).toHaveLength(grants + 1);
    await button(page, "Save scene boundary").click(); await revision(page, initial.revision + 2);
    const explicit = boundaryFrom(applies(service)[writes + 1]);
    expect(explicit).toEqual({ ...draft, definition: { kind: "explicit", source: explicitContext.source, entry, exit } });
    final = await service.project(initial.id); expectOnlyBoundaries(initial, final, [...existing, explicit]);
    const savedExplicit = final, beforeRemoval = await service.observeStoredProject(savedExplicit);
    await page.screenshot({ path: info.outputPath("scene-boundary-explicit-persisted.png"), fullPage: true });
    await service.close(); await service.start(); expect(await service.project(initial.id)).toEqual(savedExplicit);
    expect(await service.history(initial.id, 0)).toEqual(beforeRemoval.journal);
    await page.reload(); await openBoundaries(page, scene.id, explicit.id);
    await expect(boundaryField(page, "definition")).toHaveValue("explicit");
    expect(JSON.parse(await boundaryField(page, "entry snapshot").inputValue())).toEqual(entry);
    expect(JSON.parse(await boundaryField(page, "exit snapshot").inputValue())).toEqual(exit);
    expect(await readBoundaryBinding(page)).toEqual({ source: explicitContext.source, predecessor: null });
    expect(requests(service, "scene_boundary_authoring_context")).toHaveLength(2);
    expect(applies(service)).toHaveLength(writes + 2); expect(requests(service, "issue_effect_grant")).toHaveLength(grants + 2);
    const removedInput = { entryJson: await boundaryField(page, "entry snapshot").inputValue(),
      exitJson: await boundaryField(page, "exit snapshot").inputValue() };
    await button(page, "Remove scene boundary").click(); await revision(page, initial.revision + 3);
    final = await service.project(initial.id); expectOnlyBoundaries(initial, final, existing);
    const sent = applies(service).slice(writes); expect(sent.map(value => value.request.change)).toEqual([
      { type: "upsert_scene_boundary", boundary: draft }, { type: "upsert_scene_boundary", boundary: explicit },
      { type: "remove_scene_boundary", boundary_id: explicit.id },
    ]);
    expect(new Set(sent.map(value => value.request.request_id)).size).toBe(3);
    expect(new Set(sent.map(value => value.request.effect_grant)).size).toBe(3);
    expect(requests(service, "issue_effect_grant")).toHaveLength(grants + 3);
    const oracle = await service.observeStoredProject(final);
    expect(oracle.journal.filter(event => event.revision > initial.revision).map(event => event.change)).toEqual(sent.map(value => value.request.change));
    await service.close(); await service.start(); expect(await service.project(initial.id)).toEqual(final);
    expect(await service.history(initial.id, 0)).toEqual(oracle.journal);
    await page.reload(); await openBoundaries(page, scene.id);
    const removedProject = await service.project(initial.id);
    expect(removedProject).toEqual(final);
    expect((removedProject.production_design?.scene_boundaries ?? []).some(boundary => boundary.id === explicit.id)).toBe(false);
    const selection = page.getByLabel("Saved scene boundary", { exact: true });
    await expect(selection.getByRole("option", { name: "Retained local declaration · " + explicit.id, exact: true })).toHaveCount(1);
    await selection.selectOption(explicit.id); await expect(selection).toHaveValue(explicit.id);
    await expect(boundaryField(page, "entry snapshot")).toHaveValue(removedInput.entryJson);
    await expect(boundaryField(page, "exit snapshot")).toHaveValue(removedInput.exitJson);
    await expect(boundaryField(page, "definition")).toHaveValue("explicit");
    expect(await readBoundaryBinding(page)).toEqual({ source: explicitContext.source, predecessor: null });
    await expect(page.getByRole("status").filter({ hasText: "This boundary was removed." })).toBeVisible();
    await expect(button(page, "Save scene boundary")).toBeDisabled(); await expect(button(page, "Remove scene boundary")).toBeDisabled();
    const retainedRemoval = await activePlanCopy(page, productionScope(initial, { kind: "boundary", sceneId: scene.id, boundaryId: explicit.id }));
    expect(retainedRemoval.draft.removedBoundaryId).toBe(explicit.id); expect(retainedRemoval.draft.pending).toBeNull();
    expect(await service.project(initial.id)).toEqual(final); expect(await service.history(initial.id, 0)).toEqual(oracle.journal);
    expect(requests(service, "issue_effect_grant")).toHaveLength(grants + 3);
    expect(applies(service)).toHaveLength(writes + 3); expect(requests(service, "scene_boundary_authoring_context")).toHaveLength(2);
    Object.assign(observations, { firstContext, savedDraft, explicitContext, savedExplicit, entry, exit, removedInput, retainedRemoval, sent, oracle,
      additionalMutations: 3, additionalGrants: 3, nativeExecutionClaimed: false });
  } catch (reason) { primary = { reason }; }
  finally { await finish(page, info, service, [], final, observations, [], primary); }
});

test("Scene boundary keeps invalid raw endpoint JSON and its prior source when a real peer makes explicit rebind stale", async ({ page }, info) => {
  const service = await setup(info), peers: ScopedChangeService[] = [], observations: Record<string, unknown> = {};
  let final: Project | undefined, primary: Failure | undefined;
  try {
    const initial = await unlocked(service), { scene, profile, options } = boundaryAuthoring(initial);
    const writes = applies(service).length, grants = requests(service, "issue_effect_grant").length;
    const scope = productionScope(initial, { kind: "boundary", sceneId: scene.id, boundaryId: null });
    observations.initial = initial;
    await service.attachFixturePage(page, initial.id); await page.goto("/"); await openBoundaries(page, scene.id);
    await fillBoundaryAuthoring(page, profile.id, options);
    await button(page, "Bind boundary source").click(); await expect(button(page, "Rebind boundary source")).toBeVisible();
    const originalContext = expectBoundaryContext(service, 0, initial, scene.id, profile.id, options);
    const rawEntry = "  {\n  \"nodes\": [\n    ", rawExit = "  null  \n";
    await boundaryField(page, "entry snapshot").fill(rawEntry); await boundaryField(page, "exit snapshot").fill(rawExit);
    await expect(page.getByRole("status", { name: "Boundary input needs attention", exact: true })).toContainText("JSON");
    await expect(button(page, "Save scene boundary")).toBeDisabled();
    await button(page, "Timeline").click(); await openBoundaries(page, scene.id);
    await expect(boundaryField(page, "entry snapshot")).toHaveValue(rawEntry); await expect(boundaryField(page, "exit snapshot")).toHaveValue(rawExit);
    await page.reload(); await openBoundaries(page, scene.id);
    await expect(boundaryField(page, "entry snapshot")).toHaveValue(rawEntry); await expect(boundaryField(page, "exit snapshot")).toHaveValue(rawExit);
    expect(await readBoundaryBinding(page)).toEqual({ source: originalContext.source, predecessor: null });
    const retained = await activePlanCopy(page, scope);
    if (retained.draft.input.kind !== "boundary") throw new Error("The active recovery copy is not the authored boundary draft.");
    expect(retained.draft.input.entryJson).toBe(rawEntry); expect(retained.draft.input.exitJson).toBe(rawExit);
    expect(retained.draft.input.boundSource).toEqual(originalContext.source); expect(retained.draft.pending).toBeNull();
    expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants);
    expect(await service.project(initial.id)).toEqual(initial);
    const peer = await service.peer(); peers.push(peer);
    const peerCamera = { ...scene.camera, center_x: scene.camera.center_x + 31, zoom: 1.25 };
    final = await peer.apply(await peer.project(initial.id), { type: "set_camera", scene_id: scene.id, camera: peerCamera });
    expect(final.revision).toBe(initial.revision + 1);
    await button(page, "Rebind boundary source").click();
    await expect(page.getByRole("alert").filter({ hasText: "requires the complete current revision stamp" })).toBeVisible();
    const stale = boundaryInspection(service, 1);
    expect(stale.request).toEqual(boundaryInspection(service, 0).request);
    expect(stale.reply.ok).toBe(false);
    if (!stale.reply.ok) expect(stale.reply.error).toContain("requires the complete current revision stamp");
    expect(await readBoundaryBinding(page)).toEqual({ source: originalContext.source, predecessor: null });
    await expect(boundaryField(page, "entry snapshot")).toHaveValue(rawEntry); await expect(boundaryField(page, "exit snapshot")).toHaveValue(rawExit);
    const afterStale = await activePlanCopy(page, scope);
    if (afterStale.draft.input.kind !== "boundary") throw new Error("The stale read replaced the active boundary draft.");
    expect(afterStale.draft.input).toEqual(retained.draft.input); expect(afterStale.draft.pending).toBeNull();
    expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants);
    expect(await service.project(initial.id)).toEqual(final);
    await page.reload(); await openBoundaries(page, scene.id); await revision(page, final.revision);
    await expect(boundaryField(page, "entry snapshot")).toHaveValue(rawEntry); await expect(boundaryField(page, "exit snapshot")).toHaveValue(rawExit);
    expect(await readBoundaryBinding(page)).toEqual({ source: originalContext.source, predecessor: null });
    const conflict = page.getByRole("region", { name: "Scene boundary conflict", exact: true });
    await expect(conflict).toBeVisible(); await expect(button(page, "Rebind boundary source")).toBeDisabled();
    expect(requests(service, "scene_boundary_authoring_context")).toHaveLength(2);
    // Reviewing the new project revision is a separate author decision. It
    // retains both raw endpoints and the earlier source; it cannot rebind.
    await button(page, "Keep my Scene boundary input").click(); await expect(conflict).toHaveCount(0);
    await expect(boundaryField(page, "entry snapshot")).toHaveValue(rawEntry); await expect(boundaryField(page, "exit snapshot")).toHaveValue(rawExit);
    expect(await readBoundaryBinding(page)).toEqual({ source: originalContext.source, predecessor: null });
    const reviewed = await activePlanCopy(page, scope);
    expect(reviewed.draft.input).toEqual(retained.draft.input); expect(reviewed.draft.baseRevision).toBe(final.revision);
    expect(reviewed.draft.pending).toBeNull();
    expect(requests(service, "scene_boundary_authoring_context")).toHaveLength(2);
    expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants);
    await button(page, "Rebind boundary source").click();
    await expect.poll(async () => (await readBoundaryBinding(page)).source.authored_revision).toBe(final!.revision);
    const freshContext = expectBoundaryContext(service, 2, final, scene.id, profile.id, options);
    expect(freshContext.source.dependencies_sha256).not.toBe(originalContext.source.dependencies_sha256);
    expect(await readBoundaryBinding(page)).toEqual({ source: freshContext.source, predecessor: null });
    await expect(boundaryField(page, "entry snapshot")).toHaveValue(rawEntry); await expect(boundaryField(page, "exit snapshot")).toHaveValue(rawExit);
    await expect(page.getByRole("status", { name: "Boundary input needs attention", exact: true })).toContainText("JSON");
    await expect(button(page, "Save scene boundary")).toBeDisabled();
    const rebound = await activePlanCopy(page, scope);
    if (rebound.draft.input.kind !== "boundary") throw new Error("The explicit rebind lost the boundary draft.");
    expect(rebound.draft.input.boundaryId).toBe(retained.draft.input.boundaryId);
    expect(rebound.draft.input.entryJson).toBe(rawEntry); expect(rebound.draft.input.exitJson).toBe(rawExit);
    expect(rebound.draft.input.boundSource).toEqual(freshContext.source); expect(rebound.draft.pending).toBeNull();
    expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants);
    expect(final.scenes.find(value => value.id === scene.id)?.camera).toEqual(peerCamera); expect(final.assets).toEqual(initial.assets);
    expect(final.production_design).toEqual(initial.production_design);
    const oracle = await service.observeStoredProject(final);
    expect(oracle.journal.filter(event => event.revision > initial.revision).map(event => event.change)).toEqual([
      { type: "set_camera", scene_id: scene.id, camera: peerCamera },
    ]);
    await peer.close(); await service.close(); await service.start(); expect(await service.project(initial.id)).toEqual(final);
    expect(await service.history(initial.id, 0)).toEqual(oracle.journal);
    await page.reload(); await openBoundaries(page, scene.id);
    await expect(boundaryField(page, "entry snapshot")).toHaveValue(rawEntry); await expect(boundaryField(page, "exit snapshot")).toHaveValue(rawExit);
    expect(await readBoundaryBinding(page)).toEqual({ source: freshContext.source, predecessor: null });
    expect(requests(service, "scene_boundary_authoring_context")).toHaveLength(3);
    expect(applies(service)).toHaveLength(writes); expect(requests(service, "issue_effect_grant")).toHaveLength(grants);
    await page.screenshot({ path: info.outputPath("scene-boundary-raw-json-retained.png"), fullPage: true });
    Object.assign(observations, { rawEntry, rawExit, originalContext, retained, stale, afterStale, reviewed, freshContext, rebound, oracle,
      additionalEditorMutations: 0, additionalEditorGrants: 0, additionalPeerMutations: 1, automaticRebinds: 0 });
  } catch (reason) { primary = { reason }; }
  finally { await finish(page, info, service, peers, final, observations, [], primary); }
});

test("native property review edits a complete source-bound batch, retains later input and reopens the same SQLite capsule", async ({ page }, info) => {
  const service = await setup(info), observations: Record<string, unknown> = {};
  let final: Project | undefined, primary: Failure | undefined, hold: ReturnType<typeof holdReply> | undefined;
  try {
    const initial = await unlocked(service), sceneId = initial.scenes[0].id;
    await attachSources(page, service, initial, sceneId); await fillAttachment(page, attachmentFields(initial));
    await button(page, "Attach source to scene").click(); await revision(page, initial.revision + 1);
    const attached = await service.project(initial.id), capsule = attachmentFrom(applies(service).at(-1)!);
    const panel = page.getByRole("region", { name: "Native per-property fidelity review", exact: true });
    const select = () => panel.getByLabel("Native capsule for property negotiation").selectOption(capsule.id);
    await select();
    const writes = applies(service).length, grants = requests(service, "issue_effect_grant").length;
    const firstNote = "The preserved source retains lens controls; the target edit has a declared loss.";
    await panel.getByLabel("Native property path", { exact: true }).fill("camera.focal_length");
    await panel.getByLabel("Native property fidelity", { exact: true }).selectOption("baked");
    await panel.getByLabel("Native property loss note", { exact: true }).fill(firstNote);
    await panel.getByRole("button", { name: "Add property to review", exact: true }).click();
    await panel.getByLabel("Native property path", { exact: true }).fill("geometry.mesh");
    await panel.getByLabel("Native property fidelity", { exact: true }).selectOption("native");
    await panel.getByRole("button", { name: "Add property to review", exact: true }).click();
    await panel.getByLabel("Native property path", { exact: true }).fill("animation.");
    await expect(panel.getByRole("button", { name: "Save property review", exact: true })).toBeDisabled();
    await page.reload(); await openAttachments(page, sceneId); await select();
    await expect(panel.getByLabel("Native property path", { exact: true })).toHaveValue("animation.");
    await expect(panel.getByLabel("Property classifications before and after")).toContainText("camera.focal_length");
    expect(await service.project(initial.id)).toEqual(attached); expect(applies(service)).toHaveLength(writes);
    expect(requests(service, "issue_effect_grant")).toHaveLength(grants);
    await panel.getByRole("button", { name: "Clear property fields", exact: true }).click();
    await panel.getByRole("button", { name: "Save property review", exact: true }).click(); await revision(page, attached.revision + 1);
    await expect(page.getByRole("region", { name: "Unconfirmed Property review", exact: true })).toHaveCount(0);
    const saved = await service.project(initial.id);
    const first = saved.production_design!.capsules.find(value => value.id === capsule.id)!;
    expect(first).toEqual({ ...capsule, property_fidelity: [
      { path: "camera.focal_length", fidelity: "baked", loss_note: firstNote }, { path: "geometry.mesh", fidelity: "native", loss_note: null },
    ] });
    expect(applies(service)).toHaveLength(writes + 1); expect(requests(service, "issue_effect_grant")).toHaveLength(grants + 1);
    await panel.getByRole("button", { name: "Edit property review camera.focal_length", exact: true }).click();
    await panel.getByLabel("Native property fidelity", { exact: true }).selectOption("translated");
    await panel.getByLabel("Native property loss note", { exact: true }).fill("Explicit translated review; native execution remains unverified.");
    await panel.getByRole("button", { name: "Update property in review", exact: true }).click();
    await panel.getByRole("button", { name: "Remove property from review geometry.mesh", exact: true }).click();
    hold = holdReply(service, "upsert_native_capsule");
    await panel.getByRole("button", { name: "Save property review", exact: true }).click(); const observed = await hold.observed;
    await panel.getByLabel("Native property path", { exact: true }).fill("camera.");
    await panel.getByLabel("Native property loss note", { exact: true }).fill("  Later review input  ");
    hold.release(); await revision(page, observed.revision);
    await expect(page.getByRole("region", { name: "Unconfirmed Property review", exact: true })).toHaveCount(0);
    await expect(panel.getByLabel("Native property path", { exact: true })).toHaveValue("camera.");
    final = await service.project(initial.id);
    const result = final.production_design!.capsules.find(value => value.id === capsule.id)!;
    expect(result).toEqual({ ...capsule, property_fidelity: [
      { path: "camera.focal_length", fidelity: "translated", loss_note: "Explicit translated review; native execution remains unverified." },
    ] });
    expect(unrelated(final)).toEqual(unrelated(attached)); expect(final.scenes).toEqual(attached.scenes);
    expect(final.production_design).toEqual({ ...attached.production_design,
      capsules: attached.production_design!.capsules.map(value => value.id === capsule.id ? result : value) });
    expect(applies(service)).toHaveLength(writes + 2); expect(requests(service, "issue_effect_grant")).toHaveLength(grants + 2);
    await hold.dispose(); hold = undefined;
    const oracle = await service.observeStoredProject(final); await service.close(); await service.start();
    expect(await service.project(final.id)).toEqual(final); expect(await service.history(final.id, 0)).toEqual(oracle.journal);
    await page.reload(); await openAttachments(page, sceneId); await select();
    await expect(panel.getByLabel("Native property path", { exact: true })).toHaveValue("camera.");
    await expect(panel.getByLabel("Native property loss note", { exact: true })).toHaveValue("  Later review input  ");
    await expect(panel.locator(".native-fidelity-source code")).toHaveText(capsule.source_sha256);
    await expect(panel.getByRole("button", { name: "Save property review", exact: true })).toBeDisabled();
    Object.assign(observations, { attached, first, result, oracle, additionalPropertyMutations: 2, additionalPropertyGrants: 2 });
    await page.screenshot({ path: info.outputPath("native-property-review-reopened.png"), fullPage: true });
  } catch (reason) { primary = { reason }; }
  finally { await finish(page, info, service, [], final, observations, hold ? [() => hold!.dispose()] : [], primary); }
});
