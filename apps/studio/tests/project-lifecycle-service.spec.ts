import { randomUUID } from "node:crypto";
import { readFile, writeFile, rename } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test as base, type Locator, type Page, type TestInfo } from "@playwright/test";
import type { Project } from "../src/types";
import { ScopedChangeService } from "./support/scopedChangeService";

// Actual desktop read/creation modules, grants and StudioService through the
// opt-in JSONL transport. Authored content and lost-browser-response injection
// are explicit test arrangements, not Tauri/native/human acceptance.
const PREFIX = "motionwright.project-creation.intent.v1:";
const SELECTION = "motionwright.project-library.selection.v1";
const test = base.extend<{ lifecycle: { service: ScopedChangeService; peers: ScopedChangeService[] } }>({
  lifecycle: async ({ page }, use, testInfo) => {
    const service = await ScopedChangeService.create({ databasePath: testInfo.outputPath("service", "studio.sqlite3"),
      seedFixture: false, desktopInvokeFixture: true });
    const peers: ScopedChangeService[] = [];
    try { await service.attachPage(page, null); await use({ service, peers }); }
    finally {
      const oracles = [];
      const index = await service.invoke<{ items: { id: string }[]; truncated: boolean }>("list_projects", { request: { cursor: null, limit: 100 } });
      expect(index.truncated).toBe(false);
      for (const row of index.items) oracles.push(await service.observeStoredProject(await service.project(row.id)));
      const primary = oracles.at(0)?.project;
      try {
        if (primary) await service.finalizeClosedStore(testInfo.outputPath("closed-store-1"), primary, peers, [() => page.close()]);
        else {
          await page.close();
          const outcomes = await Promise.allSettled([service, ...peers].map(item => item.close()));
          await writeFile(testInfo.outputPath("empty-store-outcomes.json"), JSON.stringify(outcomes.map((item, n) => ({ status: item.status,
            ...(item.status === "rejected" ? { error: String(item.reason) } : {}), exits: [service, ...peers][n].processExits,
            taints: [service, ...peers][n].lifecycleTaints })), null, 2));
          for (const item of outcomes) if (item.status === "rejected") throw item.reason;
          await service.captureClosedStore(testInfo.outputPath("closed-store-1"), peers);
        }
      } finally {
        const evidence = { scope: "actual_service_sqlite_cas_and_browser_interaction", fixture: "synthetic_authored_test_content",
          excludes: ["installed_tauri", "native_realization", "human_acceptance"], status: testInfo.status,
          projectIndex: index, completeProjectOracles: oracles,
          services: [service, ...peers].map(item => ({ binary: item.binaryPath, transcript: item.transcript,
            exits: item.processExits, taints: item.lifecycleTaints, stderr: item.stderr })) };
        const path = testInfo.outputPath("project-lifecycle-evidence.json");
        await writeFile(path, JSON.stringify(evidence, null, 2));
        await testInfo.attach("project-lifecycle-evidence", { path, contentType: "application/json" });
      }
    }
  },
});
test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN, "Build studio_review_session; no simulated service fallback.");
const button = (page: Page | Locator, name: string) => page.getByRole("button", { name, exact: true });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Project library", exact: true });
async function openLibrary(page: Page) {
  const library = dialog(page);
  const open = button(page.locator(".command-bar"), "Open project library");
  await expect(library.or(open).first()).toBeVisible();
  if (!await library.isVisible()) await open.click();
  await expect(library).toBeVisible();
}
async function createFromUi(page: Page, title: string) {
  await openLibrary(page); await dialog(page).getByLabel("Project title", { exact: true }).fill(title);
  await dialog(page).getByRole("button", { name: "Create project", exact: true }).click();
  await expect(page.locator(".command-bar .revision-chip")).toBeVisible();
  if (await dialog(page).isVisible()) await button(page, "Close project library").click();
}
async function revision(page: Page, value: number) { await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + value); }
function calls(service: ScopedChangeService, command: string) { return service.transcript.filter(item => item.direction === "request" && "command" in item.payload && item.payload.command === command); }
async function creationCopies(page: Page) { return page.evaluate(prefix => Object.keys(localStorage).filter(key => key.startsWith(prefix)).map(key => ({ key, raw: localStorage.getItem(key)! })), PREFIX); }

async function createStored(service: ScopedChangeService, title: string) {
  const intent = { request_id: randomUUID(), title };
  const grant = await service.invoke<{ token: string }>("issue_project_creation_grant", { request: intent });
  const result = await service.invoke<{ project: Project }>("create_project", { request: { intent, effect_grant: grant.token } });
  return result.project;
}

test("first-use native keyboard sequence submits one exact creation from the title form", async ({ page, lifecycle }, testInfo) => {
  const { service } = lifecycle;
  await page.goto("/"); await openLibrary(page);
  await expect(dialog(page).getByText("No saved projects", { exact: true })).toBeVisible();
  await expect(dialog(page).getByRole("heading", { name: "Project library", exact: true })).toBeFocused();
  await page.setViewportSize({ width: 390, height: 760 });
  const create = dialog(page).getByRole("button", { name: "New project", exact: true });
  const openImport = dialog(page).getByRole("button", { name: "Import project", exact: true });
  const titleField = dialog(page).getByLabel("Project title", { exact: true });
  const source = dialog(page).getByLabel("Project folder or archive path", { exact: true });
  const example = dialog(page).getByRole("button", { name: "Create editable motion example", exact: true });
  await expect(create).toBeInViewport({ ratio: 1 });
  await expect(openImport).toBeInViewport({ ratio: 1 });
  await expect(example).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath("library-first-use-390.png") });
  await page.keyboard.press("Tab");
  await expect(create).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(button(page, "Close project library")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog(page).getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(button(dialog(page), "Start with a brief")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(titleField).toBeFocused();
  await create.focus();
  await page.keyboard.press("Tab");
  await expect(openImport).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog(page).getByRole("button", { name: "Refresh", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(example).toBeFocused();
  await openImport.press("Enter");
  await expect(source).toBeFocused();
  await expect(source).toBeInViewport({ ratio: 1 });
  await create.press("Enter");
  await expect(titleField).toBeFocused();
  await expect(titleField).toBeInViewport({ ratio: 1 });
  expect(calls(service, "create_project")).toHaveLength(0);

  const title = "motionwright ci first use";
  await page.keyboard.type(title);
  await page.keyboard.press("Enter");
  await revision(page, 0);
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeFocused();
  const index = await service.invoke<{ items: { id: string }[] }>("list_projects", { request: { cursor: null, limit: 100 } });
  expect(index.items).toHaveLength(1);
  expect((await service.project(index.items[0].id)).title).toBe(title);
  expect(calls(service, "issue_project_creation_grant")).toHaveLength(1);
  expect(calls(service, "create_project")).toHaveLength(1);
  expect(await creationCopies(page)).toEqual([]);

  await button(page, "Deliver").press("Enter");
  await page.getByRole("link", { name: "Prepare render", exact: true }).press("Enter");
  const render = page.getByRole("region", { name: "Native Motion Canvas production", exact: true });
  const addScene = button(render, "Add a scene");
  await expect(addScene).toBeFocused();
  await expect(button(render, "Check Film projection")).toHaveCount(0);
  await expect(render.getByRole("heading", { name: "Scene intent", exact: true })).toHaveCount(0);
  expect(calls(service, "native_production_admission")).toHaveLength(0);
  expect(calls(service, "production_runtime_status")).toHaveLength(0);
  await addScene.press("Enter");
  const sceneName = page.getByLabel("New scene name", { exact: true });
  await expect(sceneName).toBeFocused();
  await sceneName.press("Escape");
  await expect(addScene).toBeFocused();
  await revision(page, 0);
  await addScene.press("Enter");
  await sceneName.fill("Opening shot");
  await button(page.locator(".add-scene-form"), "Add").press("Enter");
  await revision(page, 1);
  await expect(render.getByRole("heading", { name: "Render the cut", exact: true })).toBeFocused();
  expect((await service.project(index.items[0].id)).scenes).toMatchObject([{ name: "Opening shot", nodes: [] }]);
});

test("empty library creates exact intent, edits Brief and Canvas through several revisions and reopens the same decisions", async ({ page, lifecycle }, testInfo) => {
  const { service } = lifecycle;
  await page.goto("/"); await openLibrary(page);
  await expect(dialog(page).getByText("No saved projects", { exact: true })).toBeVisible();
  expect(calls(service, "create_project")).toHaveLength(0);
  const title = "  Synthetic director study — Ámbito  ";
  const initialBrief = { objective: "Show how the configuration changes.\nKeep the original visible.", audience: "Studio learners" };
  const library = dialog(page);
  await library.getByLabel("Project title", { exact: true }).fill(title);
  await button(library, "Start with a brief").press("Enter");
  await library.getByLabel("Objective", { exact: true }).fill(initialBrief.objective);
  await library.getByLabel("Audience", { exact: true }).fill(initialBrief.audience);
  await button(library, "Create project").press("Enter");
  await revision(page, 0);
  await expect(library).toBeHidden();
  await expect(page.getByRole("heading", { name: "Project brief", exact: true })).toBeFocused();
  await expect(page.getByLabel("Production objective", { exact: true })).toHaveValue(initialBrief.objective);
  let current = (await service.fixtureBootstrap()).project;
  expect(current.title).toBe(title); expect(current.scenes).toEqual([]); expect(current.assets).toEqual([]);
  expect(current.brief).toMatchObject(initialBrief);
  expect(calls(service, "create_project")).toHaveLength(1);
  expect(calls(service, "apply_change")).toHaveLength(0);
  await button(page, "Media").press("Enter");
  const media = page.getByRole("region", { name: "Media library", exact: true });
  const importAsset = button(media, "Import asset");
  await expect(media.getByText("No assets saved in this project.", { exact: true })).toBeVisible();
  await importAsset.press("Enter");
  await expect(media.getByRole("textbox", { name: "Local asset path", exact: true })).toBeFocused();
  await button(media, "Close import").press("Enter");
  await expect(importAsset).toBeFocused();
  await revision(page, 0);
  await button(page, "Brief").click();
  await page.getByLabel("Production objective", { exact: true }).fill("Make the spatial comparison visible in an editable scene.");
  await page.getByLabel("Audience", { exact: true }).fill("Readers inspecting the authored canvas.");
  await button(page, "Commit brief").click(); await revision(page, 1);
  const desktopViewport = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  const sceneName = page.getByLabel("New scene name", { exact: true });
  for (const workspace of ["Canvas", "Storyboard"]) {
    await button(page, workspace).click();
    const entry = button(page, "Add a scene");
    await expect(entry).toBeInViewport({ ratio: 1 });
    await entry.press("Enter");
    await expect(sceneName).toBeFocused();
    await button(page, "Cancel adding scene").press("Enter");
    await expect(entry).toBeFocused();
    await revision(page, 1);
  }
  await button(page, "Timeline").click();
  const program = page.getByRole("region", { name: "Program preview", exact: true });
  const addScene = button(program, "Add a scene");
  await expect(program.getByRole("heading", { name: "No scenes yet", level: 3, exact: true })).toBeVisible();
  await expect(addScene).toBeInViewport({ ratio: 1 });
  await addScene.press("Enter");
  await expect(sceneName).toBeFocused();
  await expect(sceneName).toBeInViewport({ ratio: 1 });
  await button(page, "Cancel adding scene").press("Enter");
  await expect(addScene).toBeFocused();
  await expect(sceneName).toHaveCount(0);
  await revision(page, 1);
  await addScene.press("Enter");
  await expect(sceneName).toBeFocused();
  await sceneName.fill("Authored opening");
  await sceneName.press("Enter"); await revision(page, 2);
  await expect(program).toBeFocused();
  await expect(program.getByRole("status", { name: "Program source" })).toHaveText("Empty scene");
  await expect(program.getByRole("heading", { name: "Authored opening", level: 3, exact: true })).toBeVisible();
  await expect(program.getByLabel("Semantic composition representation")).toHaveCount(0);
  const compose = button(program, "Open Canvas");
  await expect(compose).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath("program-empty-scene-390.png") });
  await compose.press("Enter");
  await expect(page.locator(".canvas-toolbar")).toBeFocused();
  await expect(page.locator(".canvas-toolbar")).toContainText("Authored opening");
  await revision(page, 2);
  await page.setViewportSize(desktopViewport);
  await page.locator(".canvas-create-row").getByRole("button", { name: "text", exact: true }).click(); await revision(page, 3);
  await page.getByLabel("Canvas text", { exact: true }).fill("First authored decision"); await button(page, "Commit text").click(); await revision(page, 4);
  await page.getByLabel("Canvas text", { exact: true }).fill("Second reviewed decision"); await button(page, "Commit text").click(); await revision(page, 5);
  current = await service.project(current.id); expect(current.scenes[0].nodes[0].text).toBe("Second reviewed decision");
  expect(current.brief.objective).toBe("Make the spatial comparison visible in an editable scene.");
  await page.screenshot({ path: testInfo.outputPath("created-project-authored-canvas.png") });
  await service.close(); await service.start(); await page.reload(); await button(page, "Canvas").click();
  await revision(page, 5); await expect(page.getByLabel("Canvas text", { exact: true })).toHaveValue("Second reviewed decision");
  expect(await service.project(current.id)).toEqual(current);
  const second = await createStored(service, "Synthetic second independent project");
  await openLibrary(page); await dialog(page).getByRole("button", { name: "Open " + second.title, exact: true }).click(); await revision(page, 0);
  expect(await service.project(second.id)).toEqual(second);
  await page.setViewportSize({ width: 390, height: 844 });
  await button(page, "Storyboard").click();
  await button(page, "Add a scene").press("Enter");
  await expect(sceneName).toBeFocused();
  await sceneName.fill("Independent board opening");
  await sceneName.press("Enter"); await revision(page, 1);
  await expect(page.getByRole("heading", { name: "Storyboard", exact: true })).toBeFocused();
  await expect(page.getByRole("group", { name: "Scenes in storyboard order" })).toContainText("Independent board opening");
  const secondSaved = await service.project(second.id);
  expect(secondSaved.scenes.map(scene => scene.name)).toEqual(["Independent board opening"]);
  await openLibrary(page); await dialog(page).getByRole("button", { name: "Open " + title, exact: true }).click(); await revision(page, 5);
  expect(await service.project(current.id)).toEqual(current); expect(await service.project(second.id)).toEqual(secondSaved);
  expect(JSON.parse((await page.evaluate(key => localStorage.getItem(key), SELECTION))!).project_id).toBe(current.id);
  expect(await creationCopies(page)).toEqual([]);
});

test("lost creation response retains one original request and readonly recovery opens later saved revisions", async ({ page, lifecycle }) => {
  const { service, peers } = lifecycle;
  const original = service.invoke.bind(service); let interrupted = false, created: Project | undefined;
  service.invoke = async <T>(command: string, args: Record<string, unknown> = {}) => {
    const result = await original<T>(command, args);
    if (command === "create_project" && !interrupted) {
      interrupted = true; created = (result as { project: Project }).project;
      throw new Error("Injected browser response loss after the real creation committed");
    }
    return result;
  };
  try {
    await page.goto("/"); await openLibrary(page); await dialog(page).getByLabel("Project title").fill("Original exact creation title");
    await button(page, "Create project").click(); await expect(dialog(page).getByRole("alert")).toContainText("response loss");
    const retained = await creationCopies(page); expect(retained).toHaveLength(1); expect(created).toBeDefined();
    const peer = await service.peer(); peers.push(peer);
    let later = await peer.apply(created!, { type: "rename_project", title: "A later author's saved decision" });
    later = await peer.apply(later, { type: "add_scene", name: "Preserve this later scene", objective: "Keep later authority", duration_seconds: 4 });
    await page.reload(); await openLibrary(page); await button(page, "Check creation result").click(); await revision(page, later.revision);
    expect(await service.project(later.id)).toEqual(later);
    expect(calls(service, "create_project")).toHaveLength(1); expect(calls(service, "issue_project_creation_grant")).toHaveLength(1);
    expect(calls(service, "recover_project_creation")).toHaveLength(1); expect(await creationCopies(page)).toEqual([]);
    const originalReceipt = await service.invoke<{ project: Project }>("recover_project_creation", { request: JSON.parse(retained[0].raw).intent });
    expect(originalReceipt.project).toEqual(created); expect((await service.project(later.id)).revision).toBe(2);
  } finally { service.invoke = original; }
});

test("typing a second project title during first creation survives the empty-to-editor transition", async ({ page, lifecycle }) => {
  const { service } = lifecycle; const original = service.invoke.bind(service);
  const observed = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(); let armed = true;
  service.invoke = async <T>(command: string, args: Record<string, unknown> = {}) => {
    const result = await original<T>(command, args);
    if (command === "create_project" && armed) { armed = false; observed.resolve(); await release.promise; }
    return result;
  };
  try {
    await page.goto("/"); await openLibrary(page); await dialog(page).getByLabel("Project title").fill("First project sent");
    await button(page, "Create project").click(); await observed.promise;
    await dialog(page).getByLabel("Project title").fill("The next title still being written");
    release.resolve(); await revision(page, 0);
    if (await dialog(page).isVisible()) await button(page, "Close project library").click();
    await openLibrary(page); await expect(dialog(page).getByLabel("Project title")).toHaveValue("The next title still being written");
    expect(calls(service, "create_project")).toHaveLength(1);
  } finally { release.resolve(); service.invoke = original; }
});

test("unknown retained creation is checked repeatedly without issuing a new key, grant or project", async ({ page, lifecycle }) => {
  const { service } = lifecycle; const intent = { request_id: randomUUID(), title: "An unconfirmed original action" };
  const key = PREFIX + intent.request_id, raw = JSON.stringify({ schema: "motionwright.project-creation-intent/1", intent, createdAt: Date.now(), phase: "unconfirmed", projectId: null });
  await page.addInitScript(({ key, raw }) => { if (!sessionStorage.getItem("unknown-arranged")) { localStorage.setItem(key, raw); sessionStorage.setItem("unknown-arranged", "yes"); } }, { key, raw });
  await page.goto("/"); await openLibrary(page);
  for (let check = 0; check < 3; check++) {
    await button(page, "Check creation result").click(); await expect(dialog(page).getByRole("status").filter({ hasText: "No creation receipt was found" })).toBeVisible();
    expect(await creationCopies(page)).toEqual([{ key, raw }]);
  }
  expect(calls(service, "recover_project_creation")).toHaveLength(3); expect(calls(service, "create_project")).toHaveLength(0); expect(calls(service, "issue_project_creation_grant")).toHaveLength(0);
  expect((await service.invoke<{ items: unknown[] }>("list_projects", { request: { cursor: null, limit: 20 } })).items).toEqual([]);
});

for (const changed of ["removed", "changed", "unreadable"] as const) {
  test(`a ${changed} local request during a real pending grant prevents creation`, async ({ page, lifecycle }) => {
    const { service } = lifecycle;
    const original = service.invoke.bind(service);
    const granted = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    service.invoke = async <T>(command: string, args: Record<string, unknown> = {}) => {
      const result = await original<T>(command, args);
      if (command === "issue_project_creation_grant") { granted.resolve(); await release.promise; }
      return result;
    };
    try {
      await page.goto("/"); await openLibrary(page);
      await dialog(page).getByLabel("Project title").fill("The title remains editable after refusal");
      await button(page, "Create project").click(); await granted.promise;
      const [copy] = await creationCopies(page);
      expect(copy).toBeDefined();
      const altered = await page.evaluate(({ copy, changed }) => {
        if (changed === "removed") { localStorage.removeItem(copy.key); return null; }
        if (changed === "changed") {
          const value = JSON.parse(copy.raw); value.intent.title = "A different locally retained intention";
          const raw = JSON.stringify(value); localStorage.setItem(copy.key, raw); return raw;
        }
        const originalGet = Storage.prototype.getItem;
        (window as unknown as { restoreCreationRead: () => void }).restoreCreationRead = () => { Storage.prototype.getItem = originalGet; };
        Storage.prototype.getItem = function (key) {
          if (key === copy.key) throw new Error("Retained request unavailable during grant");
          return originalGet.call(this, key);
        };
        return copy.raw;
      }, { copy, changed });
      release.resolve();
      await expect(dialog(page).getByRole("alert").filter({ hasText: changed === "unreadable" ? "unavailable during grant" : "changed in another window" }).first()).toBeVisible();
      await expect(dialog(page).getByLabel("Project title")).toHaveValue("The title remains editable after refusal");
      expect(calls(service, "issue_project_creation_grant")).toHaveLength(1);
      expect(calls(service, "create_project")).toHaveLength(0);
      expect((await service.invoke<{ items: unknown[] }>("list_projects", { request: { cursor: null, limit: 20 } })).items).toEqual([]);
      if (changed === "unreadable") await page.evaluate(() => (window as unknown as { restoreCreationRead: () => void }).restoreCreationRead());
      expect(await creationCopies(page)).toEqual(altered === null ? [] : [{ key: copy.key, raw: altered }]);
    } finally { release.resolve(); service.invoke = original; }
  });
}

test("a missing remembered identity keeps the library available and never opens another project implicitly", async ({ page, lifecycle }) => {
  const { service } = lifecycle;
  const first = await createStored(service, "First healthy saved project");
  const second = await createStored(service, "Second healthy saved project");
  const missing = randomUUID();
  await page.addInitScript(({ key, projectId }) => localStorage.setItem(key, JSON.stringify({ schema: "motionwright.project-selection/1", project_id: projectId })), { key: SELECTION, projectId: missing });
  await page.goto("/");
  await expect(page.getByRole("alert", { name: "Project open error", exact: true })).toBeVisible();
  await button(page, "Open project library").press("Enter");
  await expect(dialog(page).getByRole("button", { name: "Open " + first.title, exact: true })).toBeVisible();
  await expect(dialog(page).getByRole("button", { name: "Open " + second.title, exact: true })).toBeVisible();
  const projections = calls(service, "project_projection_head");
  expect(projections.length).toBeGreaterThan(0);
  for (const { payload } of projections) {
    if (!("command" in payload)) throw new Error("Expected an observed project read");
    expect(payload.args?.request).toEqual({ project_id: missing });
  }
  for (const { payload } of calls(service, "bootstrap")) {
    if (!("command" in payload)) throw new Error("Expected an observed shell bootstrap");
    expect(payload.args?.request).toEqual({ project_id: null });
  }
  expect(calls(service, "open_project")).toHaveLength(0);
  expect(calls(service, "create_project")).toHaveLength(2);
  await dialog(page).getByRole("button", { name: "Open " + first.title, exact: true }).click();
  await revision(page, 0);
  expect(await service.project(first.id)).toEqual(first); expect(await service.project(second.id)).toEqual(second);
  expect(JSON.parse((await page.evaluate(key => localStorage.getItem(key), SELECTION))!).project_id).toBe(first.id);
});

test("invalid UTF-8 length and unavailable continuity storage refuse creation while healthy projects still open", async ({ page, lifecycle }) => {
  const { service } = lifecycle;
  const saved = await createStored(service, "Healthy project during local quota failure");
  const writesBefore = calls(service, "create_project").length;
  await page.goto("/"); await openLibrary(page);
  await dialog(page).getByLabel("Project title").fill("🌘".repeat(51));
  await button(page, "Create project").click();
  await expect(dialog(page).getByRole("alert")).toContainText("This project title is too long.");
  expect(await creationCopies(page)).toEqual([]);
  await page.evaluate(prefix => {
    const originalSet = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith(prefix)) throw new DOMException("Controlled local quota failure", "QuotaExceededError");
      return originalSet.call(this, key, value);
    };
  }, PREFIX);
  await dialog(page).getByLabel("Project title").fill("Keep this unsent title");
  await button(page, "Create project").click();
  await expect(dialog(page).getByRole("alert")).toContainText("quota failure");
  await expect(dialog(page).getByLabel("Project title")).toHaveValue("Keep this unsent title");
  expect(calls(service, "create_project")).toHaveLength(writesBefore);
  expect(calls(service, "issue_project_creation_grant")).toHaveLength(writesBefore);
  expect(await creationCopies(page)).toEqual([]);
  await dialog(page).getByRole("button", { name: "Open " + saved.title, exact: true }).click(); await revision(page, 0);
  await openLibrary(page); await expect(dialog(page).getByLabel("Project title")).toHaveValue("Keep this unsent title");
  expect(await service.project(saved.id)).toEqual(saved);
});

test("a corrupt creation record can be downloaded intact and reviewed without blocking an existing project", async ({ page, lifecycle }, testInfo) => {
  const { service } = lifecycle;
  const saved = await createStored(service, "Continue editing with a damaged local request");
  const key = PREFIX + randomUUID(), raw = "{original damaged request\nkeep every byte — revisión";
  await page.addInitScript(({ key, raw }) => { if (!sessionStorage.getItem("corrupt-creation-arranged")) { localStorage.setItem(key, raw); sessionStorage.setItem("corrupt-creation-arranged", "yes"); } }, { key, raw });
  await page.goto("/"); await openLibrary(page);
  await dialog(page).getByLabel("Project title").fill("A later unsent title");
  await expect(button(page, "Create project")).toBeDisabled();
  const downloaded = page.waitForEvent("download"); await button(page, "Download request").click();
  const download = await downloaded, path = testInfo.outputPath("original-corrupt-request.json");
  await download.saveAs(path); expect(await readFile(path, "utf8")).toBe(raw);
  expect(await creationCopies(page)).toEqual([{ key, raw }]);
  await dialog(page).getByRole("button", { name: "Open " + saved.title, exact: true }).click(); await revision(page, 0);
  await page.reload(); await revision(page, 0); await openLibrary(page);
  expect(await creationCopies(page)).toEqual([{ key, raw }]);
  await button(page, "Remove local request").click();
  expect(await creationCopies(page)).toEqual([]);
  await dialog(page).getByLabel("Project title").fill("Ready for an explicit new creation");
  await expect(button(page, "Create project")).toBeEnabled();
  expect(await service.project(saved.id)).toEqual(saved);
  expect(calls(service, "create_project")).toHaveLength(1); expect(calls(service, "recover_project_creation")).toHaveLength(0);
});

test("real pagination preserves all identities and library keyboard focus survives repeated opens", async ({ page, lifecycle }, testInfo) => {
  const { service } = lifecycle, projects: Project[] = [];
  for (let index = 0; index < 25; index++) {
    const title = index === 0 ? "Caf\u00e9 focus 100%" : "Saved direction " + String(index + 1).padStart(2, "0");
    projects.push(await createStored(service, title));
  }
  await page.goto("/"); await openLibrary(page);
  const list = dialog(page).getByRole("list", { name: "Saved projects" });
  await expect(list.getByRole("listitem")).toHaveCount(20);
  await expect(list.getByText(projects[0].title, { exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 768 });
  const search = dialog(page).getByRole("searchbox", { name: "Search saved projects", exact: true });
  await search.fill("  CAF\u00c9 FOCUS 100%  ");
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list.getByText(projects[0].title, { exact: true })).toBeVisible();
  await expect(search).toBeFocused();
  await expect(search).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath("library-search-390.png") });
  await page.setViewportSize({ width: 320, height: 568 });
  await search.fill("no saved title");
  const emptySearch = dialog(page).getByRole("status", { name: "No projects match your search.", exact: true });
  await expect(emptySearch).toBeVisible();
  await expect(emptySearch).toHaveText("No projects match your search.");
  await expect(search).toBeFocused();
  const clearSearch = button(dialog(page), "Clear search");
  await search.press("Tab");
  await expect(clearSearch).toBeFocused();
  await expect(clearSearch).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath("library-clear-search-320.png") });
  const clearBounds = (await clearSearch.boundingBox())!;
  expect(clearBounds.width).toBeGreaterThanOrEqual(44);
  expect(clearBounds.height).toBeGreaterThanOrEqual(44);
  await clearSearch.press("Enter");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await expect(clearSearch).toHaveCount(0);
  await expect(emptySearch).toHaveCount(0);
  await expect(list.getByRole("listitem")).toHaveCount(20);
  await page.setViewportSize({ width: 390, height: 768 });
  await search.fill("Saved direction");
  await expect(list.getByRole("listitem")).toHaveCount(20);
  await expect(list.getByText(projects[0].title, { exact: true })).toHaveCount(0);
  await button(page, "Load more projects").click();
  await expect(list.getByRole("listitem")).toHaveCount(24);
  await search.press("Escape");
  await expect(dialog(page)).toBeVisible();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await expect(list.getByRole("listitem")).toHaveCount(20);
  await button(page, "Load more projects").focus(); await page.keyboard.press("Enter");
  await expect(list.getByRole("listitem")).toHaveCount(25);
  expect((await list.locator(".project-library-item-title strong").allTextContents()).sort()).toEqual(projects.map(p => p.title).sort());
  await expect(button(page, "Load more projects")).toHaveCount(0);
  const selected = projects[0];
  await dialog(page).getByRole("button", { name: "Open " + selected.title, exact: true }).focus(); await page.keyboard.press("Enter"); await revision(page, 0);
  const trigger = button(page, "Open project library");
  await page.setViewportSize({ width: 390, height: 768 });
  for (let attempt = 0; attempt < 2; attempt++) {
    await trigger.focus(); await page.keyboard.press("Enter"); await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole("heading", { name: "Project library", exact: true })).toBeFocused();
    await page.keyboard.press("Tab"); await expect(button(page, "New project")).toBeFocused();
    await page.keyboard.press("Shift+Tab"); await expect(button(page, "Close project library")).toBeFocused();
    await page.keyboard.press("Shift+Tab"); await expect(dialog(page).getByRole("button", { name: "Close", exact: true })).toBeFocused();
    await page.keyboard.press("Tab"); await expect(button(page, "Close project library")).toBeFocused();
    await page.keyboard.press("Escape"); await expect(dialog(page)).not.toBeVisible(); await expect(trigger).toBeFocused();
  }
  await trigger.press("Enter"); await expect(dialog(page)).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 768 });
  const bounds = await dialog(page).boundingBox(); expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0); expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(1024);
  expect(bounds!.y).toBeGreaterThanOrEqual(0); expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(768);
  await button(page, "Close project library").click({ trial: true });
  await page.screenshot({ path: testInfo.outputPath("library-25-projects-1024.png") });
  await button(page, "Close project library").click();
  await expect(dialog(page)).not.toBeVisible();
  const header = page.locator(".command-bar");
  await expect(header.getByRole("heading", { level: 1, name: selected.title, exact: true })).toBeVisible();
  await expect(header.getByRole("status")).toHaveText("r0");
  await expect(header.getByRole("status")).toBeVisible();
  await expect(header.getByRole("heading", { level: 1, name: selected.title, exact: true })).toBeInViewport({ ratio: 1 });
  await expect(header.getByRole("status")).toBeInViewport({ ratio: 1 });
  for (const width of [1024, 768, 480, 360]) {
    await page.setViewportSize({ width, height: 768 });
    await expect(trigger).toBeInViewport({ ratio: 1 });
    await expect.poll(() => trigger.evaluate(element => {
      const label = element.querySelector("span");
      if (!label) return -1;
      const text = document.createRange();
      text.selectNodeContents(label);
      return text.getClientRects().length;
    })).toBe(width > 860 ? 1 : 0);
    await expect(trigger.locator("svg")).toBeVisible();
    const actions = (await header.locator(".command-actions").boundingBox())!;
    expect(actions.x).toBeGreaterThanOrEqual(0);
    expect(actions.x + actions.width).toBeLessThanOrEqual(width);
  }
  const optionFor = (title: string) => page.getByRole("group", { name: "Projects", exact: true })
    .getByRole("option", { name: title + " Saved at revision 0", exact: true });
  const next = projects[24];
  const earlier = projects[23];
  const originalInvoke = service.invoke.bind(service);
  let finishEarlierQuery!: () => void;
  let markEarlierResponse!: () => void;
  let markEarlierRelease!: () => void;
  const earlierReleased = new Promise<void>(resolve => { markEarlierRelease = resolve; });
  const holdEarlierQuery = new Promise<void>(resolve => { finishEarlierQuery = resolve; });
  const earlierResponse = new Promise<void>(resolve => { markEarlierResponse = resolve; });
  service.invoke = async <T,>(command: string, args: Record<string, unknown> = {}): Promise<T> => {
    const result = await originalInvoke<T>(command, args);
    const request = args?.request as { query?: string } | undefined;
    if (command === "list_projects" && request?.query === earlier.title) {
      markEarlierResponse();
      await holdEarlierQuery;
      markEarlierRelease();
    }
    return result;
  };
  const beforeSearch = service.transcript.length;
  try {
    const commandButton = button(header, "Open command palette");
    await commandButton.press("Enter");
    const palette = page.getByRole("dialog", { name: "Command palette", exact: true });
    const commandSearch = palette.getByRole("combobox", { name: "Search editor commands", exact: true });
    await expect(commandSearch).toBeFocused();
    await commandSearch.fill(earlier.title);
    await expect.poll(() => calls(service, "list_projects").some(item =>
      (item.payload as { args?: { request?: { query?: string } } }).args?.request?.query === earlier.title),
      { timeout: 5_000 }).toBe(true);
    await earlierResponse;
    await commandSearch.fill(next.title);
    const projectResult = optionFor(next.title);
    await expect(projectResult).toBeVisible();
    await expect(projectResult).toHaveAttribute("aria-selected", "true");
    await page.screenshot({ path: testInfo.outputPath("project-command-search-360.png") });
    finishEarlierQuery();
    await earlierReleased;
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(projectResult).toHaveAttribute("aria-selected", "true");
    await expect(optionFor(earlier.title)).toHaveCount(0);
    await commandSearch.press("Enter");
    await expect(palette).toBeHidden();
    await expect(header.getByRole("heading", { level: 1, name: next.title, exact: true })).toBeFocused();
    await revision(page, 0);
    await expect.poll(async () => JSON.parse((await page.evaluate(key => localStorage.getItem(key), SELECTION)) ?? "null")?.project_id).toBe(next.id);
    const paletteRequests = service.transcript.slice(beforeSearch).filter(item => item.direction === "request")
      .map(item => item.payload as { command: string; args?: { request?: { project_id?: string } } });
    const opens = paletteRequests.filter(request => request.command === "open_project");
    expect(opens.map(request => request.args?.request?.project_id)).toEqual([next.id]);
    // An empty project opens on the Board, which reads its own planning board; reads only, never a write.
    const readCommands = new Set(["list_projects", "bootstrap", "project_projection_head", "open_project", "planning_board_read"]);
    expect(paletteRequests.filter(request => !readCommands.has(request.command))).toEqual([]);
    const activeProject = header.getByRole("heading", { level: 1, name: next.title, exact: true });
    const currentTitle = (await activeProject.getAttribute("aria-label"))!;
    const openedProjects = calls(service, "open_project").length;
    await commandButton.press("Enter");
    await commandSearch.fill(currentTitle);
    await expect(optionFor(currentTitle)).toHaveAttribute("aria-selected", "true");
    await commandSearch.press("Enter");
    await expect(activeProject).toBeFocused();
    expect(calls(service, "open_project")).toHaveLength(openedProjects);

    const options = button(header, "Options");
    await options.press("Enter");
    await button(header, "Settings").press("Enter");
    const settings = page.getByRole("dialog", { name: "Settings", exact: true });
    const settingsSearch = settings.getByRole("searchbox", { name: "Search settings", exact: true });
    await settingsSearch.fill("backups");
    await settingsSearch.press("Enter");
    await expect(settings.getByRole("heading", { name: "Storage", exact: true })).toBeFocused();
    await button(settings, "Open project library").press("Enter");
    await expect(dialog(page).getByRole("heading", { name: "Project library", exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(options).toBeFocused();
    await expect(activeProject).toBeVisible();
    await revision(page, 0);
    expect(calls(service, "open_project")).toHaveLength(openedProjects);
  } finally {
    finishEarlierQuery();
    service.invoke = originalInvoke;
  }
  expect(calls(service, "create_project")).toHaveLength(25);
  for (const original of projects) expect(await service.project(original.id)).toEqual(original);
});

test("editable bundled example is created from the empty library, edited and reopened from its original Store", async ({ page, lifecycle }, testInfo) => {
  test.setTimeout(60_000);
  const { service } = lifecycle;
  await page.goto("/"); await openLibrary(page);
  await expect(dialog(page).getByText("No saved projects", { exact:true })).toBeVisible();
  expect(calls(service, "create_project")).toHaveLength(0);
  await button(page, "Create editable motion example").press("Enter");
  await revision(page, 0);
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByRole("heading", { name: "Motion study", exact: true })).toBeFocused();
  let current = (await service.fixtureBootstrap()).project;
  expect(current.title).toBe("Motion study");
  expect(current.scenes.map(scene => scene.name)).toEqual(["Slide in", "Settle"]);
  expect(current.scenes.every(scene => scene.nodes.length === 2 && scene.nodes.some(node => node.keyframes.length === 4))).toBe(true);
  expect(current.assets).toEqual([]);
  expect(current.model_invocations).toEqual([]);
  const originalScenes = structuredClone(current.scenes);
  const request = calls(service, "create_project")[0].payload as { args:{ request:{ intent:{ template:string } } } };
  expect(request.args.request.intent.template).toBe("motion-study-v1");
  await button(page, "Canvas").click();
  const card = page.getByRole("button", { name:"Canvas object Moving card", exact:true });
  await expect(card).toBeVisible();
  await expect.poll(() => card.evaluate(node => (node as HTMLElement).style.left)).toBe("10%");
  const playhead = page.getByRole("slider", { name:"Motion playhead", exact:true });
  await playhead.focus(); await playhead.press("End");
  await expect.poll(() => card.evaluate(node => (node as HTMLElement).style.left)).toBe("41.25%");
  await button(page, "Brief").click();
  await page.getByLabel("Production objective", { exact:true }).fill("My first saved motion study, with editable original shapes.");
  await button(page, "Commit brief").click();
  await revision(page, 1);
  current = await service.project(current.id);
  expect(current.scenes).toEqual(originalScenes);
  expect(current.brief.objective).toBe("My first saved motion study, with editable original shapes.");
  await button(page, "Storyboard").click();
  const board = page.getByRole("group", { name: "Scenes in storyboard order" });
  await board.getByRole("button", { name: /Settle/ }).click();
  await button(page, "Canvas").click();
  const sceneToolbar = page.locator(".canvas-toolbar");
  await expect(sceneToolbar).toContainText("Settle");
  const settle = current.scenes[1];
  const selectedLayer = settle.nodes[1];
  const tree = page.getByRole("complementary", { name: "Canvas object tree", exact: true });
  const layer = button(tree, selectedLayer.name);
  await layer.press("Enter");
  await expect(layer).toHaveAttribute("aria-pressed", "true");
  await playhead.focus(); await playhead.press("End");
  const beforeScrub = await playhead.inputValue();
  const readPosition = () => page.evaluate(() => {
    const key = Object.keys(localStorage).find(item => item.startsWith("motionwright.editorial-position.v1:"));
    return key ? localStorage.getItem(key) : null;
  });
  const savedBeforeScrub = await readPosition();
  expect(savedBeforeScrub).not.toBeNull();
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    const writes: string[] = [];
    Object.defineProperty(window, "editorPositionWrites", { value: writes });
    Storage.prototype.setItem = function (key, value) {
      if (this === localStorage && key.startsWith("motionwright.editorial-position.v1:")) writes.push(value);
      original.call(this, key, value);
    };
  });
  const positionWrites = () => page.evaluate(() =>
    (window as Window & { editorPositionWrites?: string[] }).editorPositionWrites ?? []);
  const surface = page.getByRole("group", { name: "Timeline navigation surface" });
  const ruler = surface.locator(".ruler");
  const timeline = page.getByRole("region", { name: "Timeline", exact: true });
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await button(page, "Show timeline").press("Enter");
  const tracks = timeline.locator(".timeline-body");
  const music = surface.locator(".timeline-music-track");
  await music.scrollIntoViewIfNeeded();
  const beforeVerticalScroll = await tracks.evaluate(element => element.scrollTop);
  const touch = await page.context().newCDPSession(page);
  await touch.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  try {
    const row = (await music.boundingBox())!;
    const x = Math.round(row.x + row.width * 0.28);
    const y = Math.round(row.y + row.height / 2);
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (const distance of [10, 24, 42, 60, 82]) {
      await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - distance }] });
    }
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(() => tracks.evaluate(element => element.scrollTop)).toBeGreaterThan(beforeVerticalScroll);
    await expect(playhead).toHaveValue(beforeScrub);
    await expect(sceneToolbar).toContainText("Settle");
    await expect(layer).toHaveAttribute("aria-pressed", "true");
    expect(await positionWrites()).toEqual([]);

    const rulerBounds = (await ruler.boundingBox())!;
    const seekX = Math.round(rulerBounds.x + rulerBounds.width * 0.15);
    const seekY = Math.round(rulerBounds.y + rulerBounds.height / 2);
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: seekX, y: seekY }] });
    await expect(timeline).not.toHaveAttribute("data-scrubbing", "true");
    await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: seekX + 44, y: seekY }] });
    await expect(timeline).toHaveAttribute("data-scrubbing", "true");
    await expect(playhead).not.toHaveValue(beforeScrub);
    await touch.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await expect(timeline).not.toHaveAttribute("data-scrubbing", "true");
    await expect(playhead).toHaveValue(beforeScrub);
    expect(await positionWrites()).toEqual([]);
  } finally {
    await touch.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await touch.detach();
  }
  await tracks.evaluate(element => { element.scrollTop = 0; });
  await page.setViewportSize(viewport);
  await expect(ruler).toBeInViewport();
  const bounds = (await ruler.boundingBox())!;
  const windowStart = Number(await surface.getAttribute("data-view-start"));
  const windowEnd = Number(await surface.getAttribute("data-view-end"));
  const start = Number(settle.start.num) / Number(settle.start.den);
  const length = Number(settle.duration.num) / Number(settle.duration.den);
  const pointerX = (fraction: number) => bounds.x + bounds.width * (start + fraction * length - windowStart) / (windowEnd - windowStart);
  const pointerY = bounds.y + bounds.height / 2;
  for (const ending of ["escape", "pointerCancel", "release"]) {
    const clock = timeline.locator(".timeline-seek-trigger");
    await clock.focus();
    await page.mouse.move(pointerX(0.25), pointerY);
    await page.mouse.down();
    await page.mouse.move(pointerX(0.65), pointerY, { steps: 8 });
    await expect(surface).toBeFocused();
    await expect(timeline).toHaveAttribute("data-scrubbing", "true");
    await expect(playhead).not.toHaveValue(beforeScrub);
    expect(await readPosition()).toBe(savedBeforeScrub);
    expect(await positionWrites()).toEqual([]);
    if (ending !== "release") {
      if (ending === "escape") await page.keyboard.press("Escape");
      else await ruler.dispatchEvent("pointercancel", { pointerId: 1, pointerType: "mouse", isPrimary: true });
      await expect(playhead).toHaveValue(beforeScrub);
      await page.mouse.move(pointerX(0.4), pointerY);
      await page.mouse.up();
      await expect(playhead).toHaveValue(beforeScrub);
      expect(await positionWrites()).toEqual([]);
      await expect(layer).toHaveAttribute("aria-pressed", "true");
    } else {
      await page.mouse.up();
      await expect.poll(positionWrites).toHaveLength(1);
    }
    await expect(timeline).not.toHaveAttribute("data-scrubbing", "true");
  }
  const pausedAt = await playhead.inputValue();
  expect(Number(pausedAt)).toBeGreaterThan(0);
  expect(pausedAt).not.toBe(beforeScrub);
  expect(await readPosition()).toBe((await positionWrites())[0]);
  const mutationsBeforeReopen = calls(service, "apply_change").length;
  await page.setViewportSize({ width: 390, height: 844 });
  const viewOptions = button(timeline, "View options");
  const hideEmpty = button(timeline, "Hide empty tracks");
  await viewOptions.press("Enter");
  await expect(hideEmpty).toHaveAttribute("aria-pressed", "false");
  await hideEmpty.press("Enter");
  await expect(hideEmpty).toBeFocused();
  await expect(hideEmpty).toHaveAttribute("aria-pressed", "true");
  await expect(music).toHaveCount(0);
  await expect(surface.locator(".scene-track .timeline-clip")).toHaveCount(2);
  await expect(surface.locator(".timeline-object-track .timeline-range")).not.toHaveCount(0);
  await hideEmpty.press("Escape");
  await expect(viewOptions).toBeFocused();
  await expect(playhead).toHaveValue(pausedAt);
  expect(await positionWrites()).toHaveLength(1);
  await service.close(); await service.start(); await page.reload();
  await revision(page, 1);
  await button(page, "Canvas").click();
  await expect(sceneToolbar).toContainText("Settle");
  await expect(playhead).toHaveValue(pausedAt);
  await expect(layer).toHaveAttribute("aria-pressed", "true");
  const activeLayer = page.locator(".canvas-preview-selected");
  await expect(activeLayer.locator("bdi")).toHaveText(selectedLayer.name);
  await expect(activeLayer).toBeInViewport({ ratio: 1 });
  await expect(activeLayer).toHaveCSS("text-transform", "none");
  await button(page, "Show timeline").press("Enter");
  await expect(timeline).toBeVisible();
  await expect(music).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("editor-position-reopened-390.png") });
  await viewOptions.press("Enter");
  await expect(hideEmpty).toHaveAttribute("aria-pressed", "true");
  await hideEmpty.press("Enter");
  await expect(music).toHaveCount(1);
  await hideEmpty.press("Escape");
  await page.setViewportSize({ width: 320, height: 720 });
  await expect(activeLayer).toBeInViewport({ ratio: 1 });
  await page.setViewportSize(viewport);
  await expect(activeLayer).toBeHidden();
  await expect(layer).toHaveAttribute("aria-pressed", "true");
  expect(calls(service, "apply_change")).toHaveLength(mutationsBeforeReopen);
  expect(await service.project(current.id)).toEqual(current);
  await button(page, "Brief").click();
  await expect(page.getByLabel("Production objective", { exact:true })).toHaveValue(current.brief.objective);
  current = await service.apply(current, { type: "rename_project",
    title: "An editable motion study with a long library title and an intact composition frame" });
  await page.reload();
  await revision(page, current.revision);
  await button(page, "Brief").click();
  await openLibrary(page);
  const featured = dialog(page).locator(".project-library-item.is-current");
  const frame = featured.locator("svg.scene-thumbnail-image");
  const preview = featured.getByRole("button", { name: "Play motion preview", exact: true });
  const stopPreview = featured.getByRole("button", { name: "Stop motion preview", exact: true });
  const movingNode = current.scenes[0].nodes.find(node => node.name === "Moving card")!;
  const movingCoverObject = frame.locator('[data-canvas-node-id="' + movingNode.id + '"]');
  const paintedFrame = () => movingCoverObject.evaluate(element => element.innerHTML);
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 900 });
    await expect.poll(async () => Math.round((await dialog(page).boundingBox())!.width)).toBe(width);
    await expect(frame).toBeVisible();
    await expect(featured).toContainText(current.title);
    const contained = await frame.evaluate((element: SVGSVGElement) => {
      const slot = element.closest(".project-library-cover")!.getBoundingClientRect();
      const title = element.closest(".project-library-item")!.querySelector(".project-library-item-title")!.getBoundingClientRect();
      const view = element.viewBox.baseVal, matrix = element.getScreenCTM()!;
      const first = new DOMPoint(view.x, view.y).matrixTransform(matrix);
      const last = new DOMPoint(view.x + view.width, view.y + view.height).matrixTransform(matrix);
      return first.x >= slot.left - 1 && first.y >= slot.top - 1 && last.x <= slot.right + 1 && last.y <= slot.bottom + 1
        && (title.right <= slot.left + 1 || title.left >= slot.right - 1
          || title.top >= slot.bottom - 1 || title.bottom <= slot.top + 1);
    });
    expect(contained).toBe(true);
    if (width === 320) {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect(preview).toBeInViewport({ ratio: 1 });
      const coverBounds = (await featured.locator(".project-library-cover-stage").boundingBox())!;
      const controlBounds = (await preview.boundingBox())!;
      expect(controlBounds.y).toBeGreaterThanOrEqual(coverBounds.y - 1);
      expect(controlBounds.y + controlBounds.height).toBeLessThanOrEqual(coverBounds.y + coverBounds.height + 1);
      const still = await paintedFrame();
      await preview.hover();
      await frame.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      expect(await paintedFrame()).toBe(still);
      await preview.press("Enter");
      await expect(stopPreview).toBeFocused();
      await expect.poll(paintedFrame).not.toBe(still);
      await stopPreview.press("Space");
      await expect(preview).toBeFocused();
      expect(await paintedFrame()).toBe(still);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await expect(featured.getByRole("button", { name: "Continue editing", exact: true }))
        .toBeInViewport({ ratio: 1 });
      const details = featured.getByText("Project details", { exact: true });
      const updated = featured.locator(".project-library-compact-updated");
      await details.press("Enter");
      const englishTime = await updated.evaluate(time => new Date((time as HTMLTimeElement).dateTime).toLocaleString("en"));
      await expect(updated).toHaveText("Updated " + englishTime);
      await details.press("Enter");
    }
    if (width === 1024) {
      await page.mouse.move(0, 0);
      const still = await paintedFrame();
      await featured.locator(".project-library-cover-stage").hover();
      await expect.poll(paintedFrame).not.toBe(still);
      await featured.getByRole("button", { name: "Continue editing", exact: true }).hover();
      await expect.poll(paintedFrame).toBe(still);
    }
    if (width === 320 || width === 1024) {
      await page.screenshot({ path: testInfo.outputPath("current-project-cover-" + width + ".png") });
    }
  }
  await featured.getByRole("button", { name: "Continue editing", exact: true }).press("Enter");
  await expect(dialog(page)).not.toBeVisible();
  await revision(page, current.revision);
  await expect(page.getByLabel("Production objective", { exact:true })).toHaveValue(current.brief.objective);
  expect(await service.project(current.id)).toEqual(current);

  await page.setViewportSize({ width: 768, height: 900 });
  await openLibrary(page);
  const cover = featured.locator(".project-library-cover");
  await expect(frame).toBeVisible();
  const beforeRefresh = (await cover.boundingBox())!;
  const openRevision = current.revision;
  current = await service.apply(current, {
    type: "set_camera", scene_id: current.scenes[0].id,
    camera: { ...current.scenes[0].camera, center_x: current.scenes[0].camera.center_x + 10 },
  });
  await dialog(page).getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(featured.getByText("Revision " + current.revision, { exact: true })).toBeVisible();
  await expect(frame).toHaveCount(0);
  const afterRefresh = (await cover.boundingBox())!;
  expect(beforeRefresh.width).toBeGreaterThan(afterRefresh.width);
  expect(afterRefresh.width).toBeCloseTo(44, 0);
  expect(afterRefresh.height).toBeCloseTo(44, 0);
  await featured.getByRole("button", { name: "Continue editing", exact: true }).press("Enter");
  await revision(page, openRevision);

  const [first, second] = current.scenes;
  for (const node of first.nodes) {
    current = await service.apply(current, { type: "transform_canvas_node", scene_id: first.id, node_id: node.id,
      transform: { x: node.x, y: node.y, width: node.width, height: node.height, rotation_deg: node.rotation_deg, opacity: 0 } });
  }
  await page.reload();
  await revision(page, current.revision);
  await openLibrary(page);
  await expect(featured.locator(".project-library-cover figcaption")).toContainText(second.name);
  await button(page, "Close project library").click();
  expect(await service.project(current.id)).toEqual(current);

  current = await service.apply(current, { type: "set_camera", scene_id: second.id, camera: { ...second.camera, center_x: 5000 } });
  await page.reload();
  await revision(page, current.revision);
  await openLibrary(page);
  await expect(frame).toHaveCount(0);
  await expect(preview).toHaveCount(0);
  await expect(featured.getByRole("button", { name: "Continue editing", exact: true })).toBeVisible();
  await button(page, "Close project library").click();
  expect(await service.project(current.id)).toEqual(current);

  const originalBranch = current.branches.find(branch => branch.id === current.active_branch)!;
  const alternateName = "Alternate cut";
  const forked = await service.apply(current, { type: "create_branch", name: alternateName });
  await page.reload(); await revision(page, forked.revision);
  await button(page, "Changes").click();
  const branches = page.getByRole("table", { name: "Creative branches", exact: true });
  const checkout = (name: string) => branches.getByRole("row").filter({ hasText: name })
    .getByRole("button", { name: "Checkout", exact: true });
  await checkout(alternateName).click(); await revision(page, forked.revision + 1);
  await button(page, "Canvas").click();
  await expect(sceneToolbar).toContainText("Slide in");
  await expect(playhead).toHaveValue("0");
  await button(page, "Changes").click();
  await checkout(originalBranch.name).click(); await revision(page, forked.revision + 2);
  await button(page, "Canvas").click();
  await expect(sceneToolbar).toContainText("Settle");
  await expect(playhead).toHaveValue(pausedAt);
  await expect(layer).toHaveAttribute("aria-pressed", "true");

  const beforeRemove = await service.project(current.id);
  const removed = await service.apply(beforeRemove, {
    type: "remove_canvas_node", scene_id: settle.id, node_id: selectedLayer.id,
  });
  await page.reload(); await revision(page, removed.revision);
  await button(page, "Canvas").click();
  await expect(sceneToolbar).toContainText("Settle");
  await expect(playhead).toHaveValue(pausedAt);
  await expect(layer).toHaveCount(0);
  await expect(button(tree, settle.nodes[0].name)).toHaveAttribute("aria-pressed", "true");
  expect(await service.project(current.id)).toEqual(removed);

  expect(calls(service, "create_project")).toHaveLength(1);
  expect(calls(service, "issue_project_creation_grant")).toHaveLength(1);
  expect(await creationCopies(page)).toEqual([]);
});

test("lost example creation response reopens the same story and later edits without creating another copy", async ({ page, lifecycle }) => {
  const { service, peers } = lifecycle;
  const originalInvoke = service.invoke.bind(service);
  let originalProject: Project | undefined, interrupted = false;
  service.invoke = async <T>(command: string, args: Record<string, unknown> = {}) => {
    const result = await originalInvoke<T>(command, args);
    if (command === "create_project" && !interrupted) {
      interrupted = true; originalProject = (result as { project:Project }).project;
      throw new Error("Original example response lost after real SQLite commit");
    }
    return result;
  };
  try {
    await page.goto("/"); await openLibrary(page);
    await button(page, "Create editable motion example").click();
    await expect(dialog(page).getByRole("alert")).toContainText("response lost");
    const retained = await creationCopies(page);
    expect(retained).toHaveLength(1);
    expect(JSON.parse(retained[0].raw).intent.template).toBe("motion-study-v1");
    expect(originalProject!.scenes).toHaveLength(2);
    const peer = await service.peer(); peers.push(peer);
    const later = await peer.apply(originalProject!, { type:"rename_project", title:"My saved example after the lost reply" });
    await page.reload(); await openLibrary(page);
    await button(page, "Check creation result").click();
    await revision(page, later.revision);
    expect(await service.project(later.id)).toEqual(later);
    expect(later.scenes).toEqual(originalProject!.scenes);
    expect(calls(service, "create_project")).toHaveLength(1);
    expect(calls(service, "issue_project_creation_grant")).toHaveLength(1);
    expect(calls(service, "recover_project_creation")).toHaveLength(1);
    expect(await creationCopies(page)).toEqual([]);
  } finally { service.invoke = originalInvoke; }
});


const BUNDLE_PREFIX = "motionwright.bundle-import-continuity/1/";
async function bundleCopies(page: Page) {
  return page.evaluate(prefix => Object.keys(localStorage).filter(key => key.startsWith(prefix))
    .map(key => ({ key, raw: localStorage.getItem(key)! })), BUNDLE_PREFIX);
}
async function originalPortableFixture(testInfo: TestInfo) {
  const origin = await ScopedChangeService.create({
    databasePath: testInfo.outputPath("portable-origin", "studio.sqlite3"), seedFixture: false, desktopInvokeFixture: true,
  });
  let project: Project | undefined;
  const path = testInfo.outputPath("portable-original");
  try {
    project = await createStored(origin, "Portable original scene and source");
    project = await origin.apply(project, { type: "add_scene", name: "Original scene", objective: "Keep original editorial intent", duration_seconds: 3 });
    const media = testInfo.outputPath("first-party-note.txt");
    await writeFile(media, "First-party original media for library import.");
    project = await origin.importAsset(project, media, "First-party original", "text/plain");
    await origin.exportBundle(project, path);
    return { project, path };
  } finally {
    const closed = await origin.finalizeClosedStore(testInfo.outputPath("portable-origin-closed"), project);
    expect(closed.errors).toEqual([]);
  }
}
async function inspectPortableFromLibrary(page: Page, path: string) {
  await page.goto("/"); await openLibrary(page);
  await dialog(page).getByLabel("Project folder or archive path", { exact: true }).fill(path);
  await dialog(page).getByRole("button", { name: "Inspect portable project", exact: true }).click();
  await expect(dialog(page).getByLabel("Portable project inspection", { exact: true })).toBeVisible();
}

test("portable library imports original media into an empty Store, edits and reopens without a placeholder project", async ({ page, lifecycle }, testInfo) => {
  const { service } = lifecycle;
  const original = await originalPortableFixture(testInfo);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/"); await openLibrary(page);
  const library = dialog(page);
  const source = library.getByLabel("Project folder or archive path", { exact: true });
  const inspect = library.getByRole("button", { name: "Inspect portable project", exact: true });
  await source.fill(testInfo.outputPath("missing-backup"));
  await inspect.press("Enter");
  const error = library.getByRole("alert");
  await expect(error).toBeFocused();
  await expect(error).toBeInViewport();
  await page.keyboard.press("Tab");
  const changeSource = library.getByRole("button", { name: "Change source", exact: true });
  await expect(changeSource).toBeFocused();
  await changeSource.press("Enter");
  await expect(source).toBeFocused();
  await source.fill(original.path);

  const invoke = service.invoke.bind(service);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  service.invoke = async <T = unknown>(command: string, args: Record<string, unknown> = {}) => {
    const result = await invoke<T>(command, args);
    if (command === "inspect_project_bundle") await pending;
    return result;
  };
  try {
    await inspect.press("Enter");
    const inspecting = library.getByRole("button", { name: "Inspecting…", exact: true });
    await expect(inspecting).toBeFocused();
    await expect(inspecting).toBeDisabled();
    await inspecting.press("Enter");
  } finally {
    release();
    service.invoke = invoke;
  }
  const result = library.getByRole("heading", { name: "Bundle inspected", exact: true });
  await expect(result).toBeFocused();
  await expect(result).toBeInViewport({ ratio: 1 });
  expect(calls(service, "inspect_project_bundle")).toHaveLength(2);
  expect(calls(service, "issue_effect_grant")).toHaveLength(0);
  await page.keyboard.press("Tab");
  const confirm = library.getByRole("button", { name: "Import inspected project", exact: true });
  await expect(confirm).toBeFocused();
  await confirm.press("Enter");
  await revision(page, original.project.revision);
  const imported = await service.project(original.project.id);
  expect(imported.generation).not.toBe(original.project.generation);
  expect(imported.scenes).toEqual(original.project.scenes); expect(imported.assets).toEqual(original.project.assets);
  expect(calls(service, "create_project")).toHaveLength(0);
  expect(calls(service, "import_project_bundle")).toHaveLength(1);
  await button(page, "Brief").click();
  await page.getByLabel("Production objective", { exact: true }).fill("Continue the imported original.");
  await button(page, "Commit brief").click(); await revision(page, imported.revision + 1);
  const edited = await service.project(imported.id);
  await service.close(); await service.start(); await page.reload();
  await revision(page, edited.revision); expect(await service.project(edited.id)).toEqual(edited);
  expect(await bundleCopies(page)).toEqual([]);
  const index = await service.invoke<{ items: { id: string }[] }>("list_projects", { request: { cursor: null, limit: 100 } });
  expect(index.items.map(item => item.id)).toEqual([original.project.id]);
});

test("legacy archive inspection discloses losses and the imported project reopens from SQLite", async ({ page, lifecycle }) => {
  const { service } = lifecycle;
  const archive = fileURLToPath(new URL("../../../crates/service/tests/fixtures/legacy-authored.archive.json", import.meta.url));
  await inspectPortableFromLibrary(page, archive);
  const inspection = dialog(page).getByLabel("Portable project inspection", { exact: true });
  await expect(inspection).toContainText("New editable snapshot");
  await expect(inspection).toContainText("Original caption ranges and text remain in the archive");
  await expect(inspection).toContainText("Migration creates a new local project");
  await dialog(page).getByRole("button", { name: "Import inspected project", exact: true }).click();
  await revision(page, 0);
  await expect(page.locator(".project-title")).toHaveText("Archive migration original");
  const index = await service.invoke<{ items: { id: string }[] }>("list_projects", { request: { cursor: null, limit: 100 } });
  expect(index.items).toHaveLength(1);
  const imported = await service.project(index.items[0].id);
  expect(imported.scenes[0].nodes.some(node => node.text === "An editable original")).toBe(true);
  expect(imported.assets.map(asset => asset.name)).toEqual(["Original pixel.png", "Original legacy archive.json"]);
  expect(calls(service, "issue_effect_grant")).toHaveLength(1);
  expect(calls(service, "import_project_bundle")).toHaveLength(1);
  await service.close(); await service.start(); await page.reload();
  await revision(page, 0);
  expect(await service.project(imported.id)).toEqual(imported);
  expect(await bundleCopies(page)).toEqual([]);
});

test("portable library recovers a lost import from Delivery using the original commit and preserves later edits", async ({ page, lifecycle }, testInfo) => {
  const { service, peers } = lifecycle;
  const original = await originalPortableFixture(testInfo);
  const invoke = service.invoke.bind(service); let imported: Project | undefined, interrupted = false;
  service.invoke = async <T>(command: string, args: Record<string, unknown> = {}) => {
    const result = await invoke<T>(command, args);
    if (command === "import_project_bundle" && !interrupted) {
      interrupted = true; imported = result as Project;
      throw new Error("Injected browser response loss after real portable import commit");
    }
    return result;
  };
  try {
    await page.goto("/");
    await createFromUi(page, "Current saved project before portable import");
    await inspectPortableFromLibrary(page, original.path);
    await dialog(page).getByRole("button", { name: "Import inspected project", exact: true }).click();
    await expect(dialog(page).getByRole("alert")).toContainText("response loss");
    const retained = await bundleCopies(page); expect(retained).toHaveLength(1); expect(imported).toBeDefined();
    const peer = await service.peer(); peers.push(peer);
    const later = await peer.apply(imported!, { type: "rename_project", title: "Later saved imported project" });
    await rename(original.path, testInfo.outputPath("portable-original-retained-elsewhere"));
    await page.reload();
    await button(page, "Deliver").click();
    await button(page, "Review retained import").click();
    const region = dialog(page).getByRole("region", { name: "Retained portable imports" });
    await expect(region).toBeFocused();
    await page.keyboard.press("Tab");
    const check = region.getByRole("button", { name: "Check original import", exact: true });
    await expect(check).toBeFocused();
    await check.press("Enter");
    await revision(page, later.revision); await expect(page.locator(".project-title")).toHaveText(later.title);
    expect(await service.project(later.id)).toEqual(later);
    expect(calls(service, "import_project_bundle")).toHaveLength(1);
    expect(calls(service, "recover_project_bundle_import")).toHaveLength(1);
    expect(calls(service, "issue_effect_grant")).toHaveLength(1);
    expect(await bundleCopies(page)).toEqual([]);
  } finally { service.invoke = invoke; }
});

test("portable library leaves an unknown import untouched and never repeats it from a retained copy", async ({ page, lifecycle }, testInfo) => {
  const { service } = lifecycle;
  const original = await originalPortableFixture(testInfo);
  const plan = await service.inspectBundle(original.path);
  const copyId = randomUUID(), key = BUNDLE_PREFIX + copyId;
  const raw = JSON.stringify({ schema: "motionwright.bundle-import-continuity/1", copyId, createdAt: Date.now(), path: original.path, plan });
  await page.addInitScript(({ key, raw }) => localStorage.setItem(key, raw), { key, raw });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/"); await openLibrary(page);
  const region = dialog(page).getByRole("region", { name: "Retained portable imports" });
  const copy = region.getByRole("article", { name: "Retained portable import 1" });
  const check = copy.getByRole("button", { name: "Check original import", exact: true });
  const download = copy.getByRole("button", { name: "Download import copy", exact: true });
  await expect(download).toBeHidden();
  const status = copy.getByRole("status").filter({ hasText: "No saved result was found" });
  for (let attempt = 0; attempt < 2; attempt++) {
    await check.press("Enter");
    await expect(status).toBeVisible();
    await expect(check).toBeFocused();
    expect(await bundleCopies(page)).toEqual([{ key, raw }]);
  }
  await page.keyboard.press("Tab");
  const details = copy.getByText("Copy details", { exact: true });
  await expect(details).toBeFocused();
  await details.press("Enter");
  await expect(copy.getByText(original.path, { exact: true })).toBeVisible();
  await expect(download).toBeVisible();
  expect(calls(service, "recover_project_bundle_import")).toHaveLength(2);
  expect(calls(service, "import_project_bundle")).toHaveLength(0); expect(calls(service, "issue_effect_grant")).toHaveLength(0);
  const index = await service.invoke<{ items: unknown[] }>("list_projects", { request: { cursor: null, limit: 100 } });
  expect(index.items).toEqual([]);
});

test("reopening Canvas reveals the saved layer in its own scroll area", async ({ page, lifecycle }, info) => {
  const { service } = lifecycle;
  await page.goto("/");
  await openLibrary(page);
  await button(page, "Create editable motion example").press("Enter");
  await revision(page, 0);
  let current = (await service.fixtureBootstrap()).project;
  const scene = current.scenes[0];
  const template = scene.nodes[0];
  const selectedName = "Closing title detail";
  for (let index = 0; index < 9; index += 1) {
    current = await service.apply(current, { type: "add_canvas_node", scene_id: scene.id, node: {
      ...template, id: randomUUID(), name: index === 8 ? selectedName : "Layout layer " + (index + 1),
      keyframes: [], relations: [],
    } });
  }
  await page.reload();
  await revision(page, current.revision);
  const canvas = button(page, "Canvas");
  const tree = page.getByRole("complementary", { name: "Canvas object tree", exact: true });
  const row = button(tree, selectedName);
  await canvas.press("Enter");
  await row.press("Enter");
  await expect(row).toHaveAttribute("aria-pressed", "true");
  const playhead = page.getByRole("slider", { name: "Motion playhead", exact: true });
  await playhead.press("End");
  const pausedAt = await playhead.inputValue();
  const before = calls(service, "apply_change").length;
  expect(Number(pausedAt)).toBeGreaterThan(0);

  for (const [width, height] of [[390, 844], [320, 568], [320, 720], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await service.close();
    await service.start();
    await page.reload();
    await revision(page, current.revision);
    await canvas.focus();
    await canvas.press("Enter");
    await expect(row).toHaveAttribute("aria-pressed", "true");
    await expect(playhead).toHaveValue(pausedAt);
    await expect(canvas).toBeFocused();
    if (width < 768) {
      const caption = page.locator(".canvas-preview-selected bdi");
      await expect(caption).toHaveText(selectedName);
      if (height > 568) await expect(caption).toBeInViewport({ ratio: 1 });
    }
    await expect.poll(async () => row.evaluate(element => {
      const tree = element.closest<HTMLElement>(".canvas-object-tree")!;
      const title = tree.querySelector<HTMLElement>(".canvas-panel-heading")!;
      const bounds = element.getBoundingClientRect();
      const upper = title.getBoundingClientRect().bottom;
      const lower = tree.getBoundingClientRect().top + tree.clientHeight;
      return bounds.top >= upper - 1 && bounds.bottom <= lower + 1;
    })).toBe(true);
    await expect(row).toBeInViewport({ ratio: 1 });
    expect(await page.locator(".canvas-body").evaluate(body => body.scrollTop)).toBe(0);
    if (width === 390) await page.screenshot({ path: info.outputPath("canvas-reopened-layer-tree-390.png") });
    await tree.evaluate(element => { element.scrollTop = 0; });
    await playhead.press("ArrowLeft");
    expect(await tree.evaluate(element => element.scrollTop)).toBe(0);
    await playhead.press("End");
  }
  expect(calls(service, "apply_change")).toHaveLength(before);
  expect(await service.project(current.id)).toEqual(current);
});

test("Library waits for a composed search and clears it without leaving the dialog", async ({ page, lifecycle }) => {
  const { service } = lifecycle;
  const title = "\u672a\u6765\u573a\u666f";
  await createStored(service, title);
  await createStored(service, "Opening film");
  await page.setViewportSize({ width: 320, height: 568 });
  await page.clock.install();
  await page.goto("/");
  await openLibrary(page);
  const library = dialog(page);
  const search = library.getByRole("searchbox", { name: "Search saved projects", exact: true });
  const saved = library.getByRole("list", { name: "Saved projects" });
  await expect(saved.getByRole("listitem")).toHaveCount(2);
  const before = calls(service, "list_projects").length;
  await search.focus();
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Input.imeSetComposition", { text: "weilai", selectionStart: 6, selectionEnd: 6 });
    await expect(search).toHaveValue("weilai");
    await expect(search).toBeFocused();
    await expect(saved.getByRole("listitem")).toHaveCount(2);
    await cdp.send("Input.imeSetComposition", { text: "weilaichang", selectionStart: 11, selectionEnd: 11 });
    await expect(search).toHaveValue("weilaichang");
    await expect(saved.getByRole("listitem")).toHaveCount(2);
    await page.clock.runFor(250);
    expect(calls(service, "list_projects")).toHaveLength(before);
    await page.keyboard.press("Escape");
    await expect(library).toBeVisible();
    await cdp.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
    await expect(search).toHaveValue("");
    await expect(saved.getByRole("listitem")).toHaveCount(2);
    await page.clock.runFor(250);
    expect(calls(service, "list_projects")).toHaveLength(before);
    await cdp.send("Input.imeSetComposition", { text: "weilai", selectionStart: 6, selectionEnd: 6 });
    await cdp.send("Input.insertText", { text: "\u672a\u6765" });
    await expect(search).toHaveValue("\u672a\u6765");
    await expect(saved.getByRole("listitem")).toHaveCount(1);
    await expect(saved.getByText(title, { exact: true })).toBeVisible();
    const after = calls(service, "list_projects");
    expect(after).toHaveLength(before + 1);
    expect(after.at(-1)?.payload).toMatchObject({ args: { request: { query: "\u672a\u6765" } } });

    const clear = button(library, "Clear search");
    await search.press("Tab");
    await expect(clear).toBeFocused();
    await clear.press("Escape");
    await expect(library).toBeVisible();
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await expect(saved.getByRole("listitem")).toHaveCount(2);
    await search.press("Escape");
    await expect(library).not.toBeVisible();
  } finally {
    await cdp.detach();
  }
});

test("project rail width follows the viewport and survives reopening the editor", async ({ page, lifecycle }, testInfo) => {
  const { service } = lifecycle;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await openLibrary(page);
  await button(page, "Create editable motion example").press("Enter");
  await revision(page, 0);
  const rail = page.locator(".project-rail");
  const separator = page.getByRole("separator", { name: "Resize project rail", exact: true });
  const expectWidth = async (width: number) => {
    await expect(separator).toHaveAttribute("aria-valuenow", String(width));
    await expect.poll(async () => (await rail.boundingBox())?.width).toBe(width);
  };
  await expectWidth(216);
  await separator.press("Home");
  await expectWidth(172);
  await separator.press("ArrowRight");
  await expectWidth(188);
  await separator.press("End");
  await expectWidth(390);

  const dragBy = async (offset: number) => {
    const box = await separator.boundingBox();
    if (!box) throw new Error("Project rail separator is missing.");
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + offset, y, { steps: 4 });
  };
  await dragBy(-80);
  await expectWidth(310);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expectWidth(390);
  await expect(separator).toBeFocused();

  await dragBy(-72);
  await page.mouse.up();
  await expectWidth(318);
  const assistant = button(page.getByRole("navigation", { name: "Workspace tools", exact: true }), "Agent");
  await assistant.click();
  await expectWidth(318);
  await expect(page.getByRole("heading", { name: "Program", exact: true })).toBeInViewport();
  await button(page, "Close agent").click();
  await expect(assistant).toBeFocused();
  await separator.focus();
  await page.setViewportSize({ width: 1181, height: 900 });
  await expect(separator).toHaveAttribute("aria-valuemax", "390");
  await expectWidth(318);
  await page.setViewportSize({ width: 1180, height: 900 });
  await expect(separator).toHaveCount(0);
  await expect(button(page, "Collapse project rail")).toBeFocused();
  await expect.poll(async () => (await rail.boundingBox())?.width).toBe(198);
  await page.setViewportSize({ width: 1440, height: 900 });
  await separator.focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(separator).toHaveCount(0);
  await expect(button(page, "Open project rail")).toBeFocused();
  await button(page, "Open project rail").press("Enter");
  await expect(button(page, "Collapse project rail")).toBeFocused();
  await expect(rail.getByRole("searchbox")).toBeVisible();
  await button(page, "Collapse project rail").press("Enter");
  await expect(button(page, "Open project rail")).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expectWidth(318);

  await service.close();
  await service.start();
  await page.reload();
  await revision(page, 0);
  await expectWidth(318);
  await separator.focus();
  await page.screenshot({ path: testInfo.outputPath("project-rail-focused.png") });
  await separator.dblclick();
  await expectWidth(216);
  await separator.press("ArrowRight");
  await expectWidth(232);
  await separator.press("Enter");
  await expectWidth(216);
  await revision(page, 0);
});

test("project explorer keeps the selected scene and keyboard focus while saving its order", async ({ page, lifecycle }, testInfo) => {
  const { service, peers } = lifecycle;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await createFromUi(page, "Scene order project");
  await revision(page, 0);
  const project = (await service.fixtureBootstrap()).project;
  const rail = page.locator(".project-rail");
  const expand = button(rail, "Open project rail");
  if (await expand.isVisible()) await expand.press("Enter");
  await expect(rail.getByText("No scenes yet", { exact: true })).toBeVisible();
  const addScene = button(rail, "Add scene");
  const nameInput = rail.getByRole("textbox", { name: "New scene name" });
  await addScene.press("Enter");
  await nameInput.fill("Discarded scene");
  await nameInput.press("Escape");
  await expect(addScene).toBeFocused();
  await expect(nameInput).toHaveCount(0);
  await revision(page, 0);

  const opening = "Set the opening";
  const ending = "Show the result";
  for (const [index, name] of [opening, ending].entries()) {
    await addScene.press("Enter");
    await expect(nameInput).toBeFocused();
    await expect(nameInput).toHaveValue("New scene");
    await nameInput.fill(name);
    await nameInput.press("Enter");
    await revision(page, index + 1);
    const created = button(rail, name);
    await expect(created).toBeFocused();
    await expect(created).toHaveAttribute("aria-pressed", "true");
  }

  const openingRow = button(rail, opening);
  const endingRow = button(rail, ending);
  const order = rail.getByRole("group", { name: "Scene order draft" });
  const save = button(order, "Save order");
  const names = rail.locator("[data-project-scene-id] .tree-name");
  const clock = page.getByRole("button", { name: "Go to timecode", exact: true });
  // A new project opens on the Board, where the timeline stays hidden until shown.
  const showTimeline = page.getByRole("button", { name: "Show timeline", exact: true });
  if (await showTimeline.isVisible()) await showTimeline.press("Enter");
  await openingRow.press("Enter");
  await clock.press("Enter");
  const address = page.getByRole("textbox", { name: "Go to timecode", exact: true });
  await address.fill("16f");
  await address.press("Enter");
  await expect(clock).toHaveText("00:00:16");

  await openingRow.press("ArrowDown");
  await expect(names).toHaveText([ending, opening]);
  await expect(openingRow).toBeFocused();
  await revision(page, 2);
  expect((await service.project(project.id)).scenes.map(scene => scene.name)).toEqual([opening, ending]);
  for (const [width, height] of [[320, 568], [390, 844], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport({ ratio: 1 });
    await expect.poll(() => rail.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await openingRow.scrollIntoViewIfNeeded();
  const first = (await endingRow.boundingBox())!;
  const second = (await openingRow.boundingBox())!;
  await page.mouse.move(second.x + second.width / 2, second.y + second.height / 2);
  await page.mouse.down();
  await page.mouse.move(first.x + first.width / 2, first.y + 5, { steps: 8 });
  const lift = page.locator(".scene-order-lift");
  await expect(lift).toContainText(opening);
  expect((await lift.locator(".scene-thumbnail").boundingBox())?.width).toBeLessThanOrEqual(48);
  await expect(names).toHaveText([opening, ending]);
  await page.screenshot({ path: testInfo.outputPath("scene-order-lifted-390.png") });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator(".scene-order-lift")).toHaveCount(0);
  await expect(names).toHaveText([ending, opening]);
  await expect(openingRow).toBeFocused();

  await page.reload();
  await revision(page, 2);
  if (await expand.isVisible()) await expand.press("Enter");
  await expect(names).toHaveText([ending, opening]);
  await expect(save).toBeEnabled();
  expect((await service.project(project.id)).scenes.map(scene => scene.name)).toEqual([opening, ending]);
  await openingRow.press("Enter");
  await clock.press("Enter");
  await address.fill("16f");
  await address.press("Enter");

  await save.press("Enter");
  await revision(page, 3);
  await expect(openingRow).toBeFocused();
  await expect(openingRow).toHaveAttribute("aria-pressed", "true");
  await expect(clock).toHaveText("00:06:16");
  const saved = await service.project(project.id);
  expect(saved.scenes.map(scene => scene.name)).toEqual([ending, opening]);
  expect((await service.history(project.id, 0)).map(event => event.change.type))
    .toEqual(["add_scene", "add_scene", "reorder_scenes"]);

  const search = rail.getByRole("searchbox", { name: "Find in project" });
  await search.fill("opening");
  await expect(openingRow).toBeVisible();
  await expect(endingRow).toHaveCount(0);
  await openingRow.press("ArrowUp");
  await expect(order).toHaveCount(0);
  await search.press("Escape");
  await expect(search).toHaveValue("");

  const peer = await service.peer();
  peers.push(peer);
  await openingRow.press("ArrowUp");
  await expect(openingRow).toBeFocused();
  await expect(names).toHaveText([opening, ending]);
  const renamed = await peer.apply(saved, { type: "rename_project", title: "Title from another window" });
  await save.click();
  await expect(order.getByRole("alert")).toBeVisible();
  await expect(button(order, "Check saved attempt")).toBeFocused();
  await revision(page, 3);
  expect(await service.project(project.id)).toEqual(renamed);
  await button(order, "Check saved attempt").press("Enter");
  await revision(page, renamed.revision);
  await button(order, "Keep attempt and review saved order").press("Enter");
  await expect(names).toHaveText([ending, opening]);

  await page.reload();
  await revision(page, renamed.revision);
  if (await expand.isVisible()) await expand.press("Enter");
  await expect(names).toHaveText([opening, ending]);
  await expect(save).toHaveCount(0);
  await button(order, "Review saved order").press("Enter");
  await expect(names).toHaveText([ending, opening]);
  await expect(rail.locator(".scene-order-draft-label")).toHaveText("Saved order");
  await expect(button(order, "Keep draft order")).toBeFocused();
  await button(order, "Keep draft order").press("Enter");
  await expect(names).toHaveText([opening, ending]);
  await expect(save).toBeFocused();
  await button(order, "Discard draft").press("Enter");
  await expect(names).toHaveText([ending, opening]);
  expect((await service.history(project.id, 3)).map(event => event.change.type)).toEqual(["rename_project"]);

  await service.close();
  await service.start();
  await page.reload();
  await revision(page, renamed.revision);
  if (await expand.isVisible()) await expand.press("Enter");
  await expect(names).toHaveText([ending, opening]);
  await expect(order).toHaveCount(0);
  expect(await service.project(project.id)).toEqual(renamed);
});
