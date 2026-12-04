import { randomUUID } from "node:crypto";
import { readFile, writeFile, rename } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test as base, type Page, type TestInfo } from "@playwright/test";
import type { Project } from "../src/types";
import type { ProjectionRevision } from "../src/projectMutation";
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
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Project library", exact: true });
async function openLibrary(page: Page) {
  await page.locator(".app-shell, dialog[open]").first().waitFor();
  if (!await dialog(page).isVisible()) await button(page, "Open project library").click();
  await expect(dialog(page)).toBeVisible();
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

test("first-use native keyboard sequence submits one exact creation from the title form", async ({ page, lifecycle }) => {
  const { service } = lifecycle;
  await page.goto("/"); await openLibrary(page);
  await expect(dialog(page).getByText("No saved projects", { exact: true })).toBeVisible();
  await expect(dialog(page).getByRole("heading", { name: "Project library", exact: true })).toBeFocused();
  // The initial heading is intentionally not a tab stop. Tab enters the
  // first control, and reverse navigation wraps to the footer Close control.
  await page.keyboard.press("Tab");
  await expect(button(page, "Close project library")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog(page).getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(button(page, "Create editable motion example")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog(page).getByLabel("Project title", { exact: true })).toBeFocused();
  const title = "motionwright ci first use";
  await page.keyboard.type(title);
  await page.keyboard.press("Enter");
  await revision(page, 0);
  const index = await service.invoke<{ items: { id: string }[] }>("list_projects", { request: { cursor: null, limit: 100 } });
  expect(index.items).toHaveLength(1);
  expect((await service.project(index.items[0].id)).title).toBe(title);
  expect(calls(service, "issue_project_creation_grant")).toHaveLength(1);
  expect(calls(service, "create_project")).toHaveLength(1);
  expect(await creationCopies(page)).toEqual([]);
});

test("empty library creates exact intent, edits Brief and Canvas through several revisions and reopens the same decisions", async ({ page, lifecycle }, testInfo) => {
  const { service } = lifecycle;
  await page.goto("/"); await openLibrary(page);
  await expect(dialog(page).getByText("No saved projects", { exact: true })).toBeVisible();
  expect(calls(service, "create_project")).toHaveLength(0);
  const title = "  Synthetic director study — Ámbito  ";
  await createFromUi(page, title); await revision(page, 0);
  let current = (await service.fixtureBootstrap()).project;
  expect(current.title).toBe(title); expect(current.scenes).toEqual([]); expect(current.assets).toEqual([]);
  const premise = "Explain the spatial comparison before designing the example.";
  const premiseInput = page.getByLabel("Narrative premise", { exact: true });
  await button(page, "Narrative").click();
  await expect(page.getByRole("region", { name: "Scene objective editor", exact: true })).toHaveCount(0);
  await expect(premiseInput).toBeVisible();
  await premiseInput.fill(premise);
  expect(await service.project(current.id)).toEqual(current);
  await button(page, "Commit premise").click(); await revision(page, 1);
  const premiseProject = await service.project(current.id);
  expect(premiseProject.narrative.premise).toBe(premise);
  expect(premiseProject.scenes).toEqual([]);
  await service.close(); await service.start(); await page.reload();
  await button(page, "Narrative").click();
  await expect(premiseInput).toHaveValue(premise);
  expect(await service.project(current.id)).toEqual(premiseProject);
  await button(page, "Brief").click();
  await page.getByLabel("Production objective", { exact: true }).fill("Make the spatial comparison visible in an editable scene.");
  await page.getByLabel("Audience", { exact: true }).fill("Readers inspecting the authored canvas.");
  await button(page, "Commit brief").click(); await revision(page, 2);
  await button(page, "Add scene").click(); await page.getByLabel("New scene name").fill("Authored opening");
  await page.locator(".add-scene-form").getByRole("button", { name: "Add", exact: true }).click(); await revision(page, 3);
  await button(page, "Canvas").click(); await page.locator(".canvas-create-row").getByRole("button", { name: "text", exact: true }).click(); await revision(page, 4);
  await page.getByLabel("Canvas text", { exact: true }).fill("First authored decision"); await button(page, "Commit text").click(); await revision(page, 5);
  await page.getByLabel("Canvas text", { exact: true }).fill("Second reviewed decision"); await button(page, "Commit text").click(); await revision(page, 6);
  current = await service.project(current.id); expect(current.scenes[0].nodes[0].text).toBe("Second reviewed decision");
  expect(current.brief.objective).toBe("Make the spatial comparison visible in an editable scene.");
  expect(current.narrative.premise).toBe(premise);
  await page.screenshot({ path: testInfo.outputPath("created-project-authored-canvas.png") });
  await service.close(); await service.start(); await page.reload(); await button(page, "Canvas").click();
  await revision(page, 6); await expect(page.getByLabel("Canvas text", { exact: true })).toHaveValue("Second reviewed decision");
  expect(await service.project(current.id)).toEqual(current);
  const second = await createStored(service, "Synthetic second independent project");
  await openLibrary(page); await dialog(page).getByRole("button", { name: "Open " + second.title, exact: true }).click(); await revision(page, 0);
  await openLibrary(page); await dialog(page).getByRole("button", { name: "Open " + title, exact: true }).click(); await revision(page, 6);
  expect(await service.project(current.id)).toEqual(current); expect(await service.project(second.id)).toEqual(second);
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

for (const lost of [false, true]) {
  test(`a large saved project opens in pages after ${lost ? "creation recovery" : "creation acknowledgement"}`, async ({ page, lifecycle }) => {
    const { service, peers } = lifecycle;
    const invoke = service.invoke.bind(service);
    let saved: Project | undefined;
    service.invoke = async <T>(command: string, args: Record<string, unknown> = {}) => {
      const result = await invoke<T>(command, args);
      if (command === "create_project") {
        saved = (result as { project: Project }).project;
        const peer = await service.peer();
        peers.push(peer);
        for (let ordinal = 1; ordinal <= 65; ordinal++) {
          saved = await peer.apply(saved, { type: "add_scene", name: `Saved scene ${ordinal}`,
            objective: "Preserve later committed work", duration_seconds: 1 });
        }
        if (lost) throw new Error("Lost original creation response after SQLite commit");
      }
      return result;
    };
    try {
      await page.goto("/");
      await openLibrary(page);
      await dialog(page).getByLabel("Project title").fill("Original project with later saved scenes");
      const start = service.transcript.length;
      await button(page, "Create project").click();
      if (lost) {
        await expect(dialog(page).getByRole("alert")).toContainText("Lost original creation response", { timeout: 20_000 });
        expect(await creationCopies(page)).toHaveLength(1);
        await page.reload();
        await openLibrary(page);
        await button(page, "Check creation result").click();
      }
      await expect(page.getByRole("heading", { name: "Scenes 1–64 of 65", exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(dialog(page)).not.toBeVisible();
      expect(await creationCopies(page)).toEqual([]);
      await button(page, "Next scenes").click();
      await expect(page.getByRole("list", { name: "Loaded scene summaries" })).toContainText("Saved scene 65");
      expect(service.transcript.slice(start).filter(entry => entry.direction === "request" && "command" in entry.payload
        && ["get_project", "open_project"].includes(entry.payload.command))).toEqual([]);
      expect(calls(service, "create_project")).toHaveLength(1);
      expect(calls(service, "issue_project_creation_grant")).toHaveLength(1);
      expect(calls(service, "recover_project_creation")).toHaveLength(lost ? 1 : 0);
      expect(await service.project(saved!.id)).toEqual(saved);
    } finally { service.invoke = invoke; }
  });
}

test("creation recovery refuses a later read of the same ID from another generation", async ({ page, lifecycle }, testInfo) => {
  const { service } = lifecycle;
  const restored = await ScopedChangeService.create({
    databasePath: testInfo.outputPath("restored-generation", "studio.sqlite3"),
    seedFixture: false, desktopInvokeFixture: true,
  });
  const invoke = service.invoke.bind(service);
  let original: Project | undefined;
  let recovered = false;
  service.invoke = async <T>(command: string, args: Record<string, unknown> = {}) => {
    // Switch only the subsequent project reads, after the first Store has
    // actually verified and returned the original creation receipt.
    if (recovered && ["project_projection_head", "open_project"].includes(command)) {
      return restored.invoke<T>(command, args);
    }
    const result = await invoke<T>(command, args);
    if (command === "create_project") {
      original = (result as { project: Project }).project;
      throw new Error("Lost original creation response");
    }
    if (command === "recover_project_creation") recovered = true;
    return result;
  };
  try {
    await page.goto("/");
    await openLibrary(page);
    await dialog(page).getByLabel("Project title").fill("Original creation generation");
    await button(page, "Create project").click();
    await expect(dialog(page).getByRole("alert")).toContainText("Lost original creation response");
    const bundle = testInfo.outputPath("generation-original");
    await service.exportBundle(original!, bundle);
    const plan = await restored.inspectBundle(bundle);
    const replacement = await restored.importBundle(bundle, plan.fingerprint);
    expect(replacement.id).toBe(original!.id);
    expect(replacement.generation).not.toBe(original!.generation);
    await button(page, "Check creation result").click();
    await expect(dialog(page).getByRole("alert")).toContainText("different creation generation");
    expect(await page.evaluate(key => localStorage.getItem(key), SELECTION)).toBeNull();
    expect(await creationCopies(page)).toHaveLength(1);
    expect(calls(service, "recover_project_creation")).toHaveLength(1);
    expect(calls(service, "create_project")).toHaveLength(1);
    expect(await service.project(original!.id)).toEqual(original);
  } finally {
    service.invoke = invoke;
    await restored.close();
  }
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

for (const reply of ["lost", "invalid"] as const) {
  test(`first-use recovery permits one fresh explicit creation after a grant reply is ${reply}`, async ({ page, lifecycle }) => {
    const { service } = lifecycle;
    const invoke = service.invoke.bind(service);
    let damageGrant = true;
    service.invoke = async <T>(command: string, args: Record<string, unknown> = {}): Promise<T> => {
      const result = await invoke<T>(command, args);
      if (command === "issue_project_creation_grant" && damageGrant) {
        damageGrant = false;
        if (reply === "lost") throw new Error("The first permission response was lost.");
        return { ...result, token: "invalid-token" };
      }
      return result;
    };
    try {
      await page.goto("/");
      await openLibrary(page);
      const title = dialog(page).getByLabel("Project title", { exact: true });
      await title.fill("First-use project kept in the title field");
      await button(page, "Create project").click();
      await expect(dialog(page).getByText(reply === "lost" ? /The first permission response was lost/ : /invalid creation grant/i)).toBeVisible();
      await expect(title).toHaveValue("First-use project kept in the title field");
      expect(calls(service, "issue_project_creation_grant")).toHaveLength(1);
      expect(calls(service, "create_project")).toHaveLength(0);
      expect((await service.invoke<{ items: unknown[] }>("list_projects", { request: { cursor: null, limit: 20 } })).items).toEqual([]);
      expect(await creationCopies(page)).toEqual([]);

      await button(page, "Create project").click();
      await revision(page, 0);
      const grants = calls(service, "issue_project_creation_grant");
      const creates = calls(service, "create_project");
      expect(grants).toHaveLength(2);
      expect(creates).toHaveLength(1);
      const first = grants[0].payload as { args: { request: { request_id: string } } };
      const second = grants[1].payload as typeof first;
      const sent = creates[0].payload as { args: { request: { intent: { request_id: string } } } };
      expect(second.args.request.request_id).not.toBe(first.args.request.request_id);
      expect(sent.args.request.intent.request_id).toBe(second.args.request.request_id);
      const index = await service.invoke<{ items: { id: string }[] }>("list_projects", { request: { cursor: null, limit: 20 } });
      expect(index.items).toHaveLength(1);
      expect(await service.reopen(index.items[0].id)).toMatchObject({
        title: "First-use project kept in the title field", revision: 0,
      });
      expect(await creationCopies(page)).toEqual([]);
    } finally { service.invoke = invoke; }
  });
}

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
  await expect(page.getByRole("alert", { name: "Project open error" })).toBeVisible();
  await button(page, "Open project library").click();
  await expect(dialog(page).getByRole("button", { name: "Open " + first.title, exact: true })).toBeVisible();
  await expect(dialog(page).getByRole("button", { name: "Open " + second.title, exact: true })).toBeVisible();
  const bootstrap = calls(service, "bootstrap").at(-1)?.payload;
  expect(bootstrap).toMatchObject({ args: { request: { project_id: null } } });
  const heads = calls(service, "project_projection_head");
  expect(heads.length).toBeGreaterThan(0);
  for (const entry of heads) expect(entry.payload).toMatchObject({ args: { request: { project_id: missing } } });
  expect(calls(service, "get_project")).toHaveLength(0);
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
  for (let index = 0; index < 25; index++) projects.push(await createStored(service, "Saved direction " + String(index + 1).padStart(2, "0")));
  await page.goto("/"); await openLibrary(page);
  const list = dialog(page).getByRole("list", { name: "Saved projects" });
  await expect(list.getByRole("listitem")).toHaveCount(20);
  await button(page, "Load more projects").focus(); await page.keyboard.press("Enter");
  await expect(list.getByRole("listitem")).toHaveCount(25);
  expect((await list.locator(".project-library-item-title strong").allTextContents()).sort()).toEqual(projects.map(p => p.title).sort());
  await expect(button(page, "Load more projects")).toHaveCount(0);
  const selected = projects[0];
  await dialog(page).getByRole("button", { name: "Open " + selected.title, exact: true }).focus(); await page.keyboard.press("Enter"); await revision(page, 0);
  const trigger = button(page, "Open project library");
  for (let attempt = 0; attempt < 2; attempt++) {
    await trigger.focus(); await page.keyboard.press("Enter"); await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole("heading", { name: "Project library", exact: true })).toBeFocused();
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
  expect(calls(service, "create_project")).toHaveLength(25);
  for (const original of projects) expect(await service.project(original.id)).toEqual(original);
});

test("editable bundled example is created from the empty library, edited and reopened from its original Store", async ({ page, lifecycle }) => {
  const { service } = lifecycle;
  await page.goto("/"); await openLibrary(page);
  await expect(dialog(page).getByText("No saved projects", { exact:true })).toBeVisible();
  await button(page, "Create editable motion example").click();
  await revision(page, 0);
  if (await dialog(page).isVisible()) await button(page, "Close project library").click();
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
  await service.close(); await service.start(); await page.reload();
  await revision(page, 1);
  await button(page, "Brief").click();
  await expect(page.getByLabel("Production objective", { exact:true })).toHaveValue(current.brief.objective);
  expect(await service.project(current.id)).toEqual(current);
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
async function originalPortableFixture(testInfo: TestInfo, sceneCount = 1) {
  const origin = await ScopedChangeService.create({
    databasePath: testInfo.outputPath("portable-origin", "studio.sqlite3"), seedFixture: false, desktopInvokeFixture: true,
  });
  let project: Project | undefined;
  const path = testInfo.outputPath("portable-original");
  try {
    project = await createStored(origin, "Portable original scene and source");
    project = await origin.apply(project, { type: "add_scene", name: "Original scene", objective: "Keep original editorial intent", duration_seconds: 3 });
    for (let index = 1; index < sceneCount; index++) {
      project = await origin.apply(project, { type: "add_scene", name: "Portable scene " + (index + 1),
        objective: "Retain the original scene order", duration_seconds: 1 });
    }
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
  await inspectPortableFromLibrary(page, original.path);
  const submit = dialog(page).getByRole("button", { name: "Import inspected project", exact: true });
  const realInvoke = service.invoke.bind(service);
  service.invoke = async <T>(command: string, args: Record<string, unknown> = {}): Promise<T> => {
    if (command === "issue_effect_grant" && (args.request as { effect?: string })?.effect === "import_local") {
      throw new Error("Injected test fault: portable import permission was declined.");
    }
    return realInvoke<T>(command, args);
  };
  try {
    await submit.click();
    await expect(dialog(page).getByRole("alert").filter({ hasText: "portable import permission was declined" })).toBeVisible();
    expect(await bundleCopies(page)).toEqual([]);
    expect(calls(service, "import_project_bundle")).toHaveLength(0);
    const index = await realInvoke<{ items: unknown[] }>("list_projects", { request: { cursor: null, limit: 20 } });
    expect(index.items).toEqual([]);
  } finally { service.invoke = realInvoke; }

  await submit.click();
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

test("portable library stops an import whose local copy is removed during the owner grant", async ({ page, lifecycle }, testInfo) => {
  const { service } = lifecycle;
  const fixture = await originalPortableFixture(testInfo);
  const original = service.invoke.bind(service);
  const granted = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  service.invoke = async <T>(command: string, args: Record<string, unknown> = {}) => {
    const result = await original<T>(command, args);
    if (command === "issue_effect_grant") { granted.resolve(); await release.promise; }
    return result;
  };
  try {
    await inspectPortableFromLibrary(page, fixture.path);
    await dialog(page).getByRole("button", { name: "Import inspected project", exact: true }).click();
    await granted.promise;
    const copies = await bundleCopies(page);
    expect(copies).toHaveLength(1);
    await page.evaluate(key => localStorage.removeItem(key), copies[0].key);
    release.resolve();

    await expect(dialog(page).getByRole("alert").filter({ hasText: "changed in another window" })).toBeVisible();
    expect(calls(service, "issue_effect_grant")).toHaveLength(1);
    expect(calls(service, "import_project_bundle")).toHaveLength(0);
    const index = await service.invoke<{ items: unknown[] }>("list_projects", { request: { cursor: null, limit: 20 } });
    expect(index.items).toEqual([]);
    expect(await bundleCopies(page)).toEqual([]);
  } finally { release.resolve(); service.invoke = original; }
});

test("portable library opens a large restored project in saved pages without recovery or a complete read", async ({ page, lifecycle }, testInfo) => {
  const { service } = lifecycle;
  const original = await originalPortableFixture(testInfo, 65);
  await inspectPortableFromLibrary(page, original.path);
  const start = service.transcript.length;
  await dialog(page).getByRole("button", { name: "Import inspected project", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Scenes 1–64 of 65", exact: true }))
    .toBeVisible({ timeout: 15_000 });
  await expect(dialog(page)).not.toBeVisible();
  await button(page, "Next scenes").click();
  await expect(page.getByRole("heading", { name: "Scenes 65–65 of 65", exact: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "Loaded scene summaries" })).toContainText("Portable scene 65");
  const opening = service.transcript.slice(start);
  const importRequest = opening.find(entry => entry.direction === "request" && "command" in entry.payload
    && entry.payload.command === "import_project_bundle");
  const importReply = opening.find(entry => entry.direction === "response" && entry.payload.id === importRequest?.payload.id);
  if (!importReply || !("ok" in importReply.payload) || !importReply.payload.ok) throw new Error("Missing real import acknowledgement");
  const acknowledgement = importReply.payload.result;
  expect(Buffer.byteLength(JSON.stringify(acknowledgement), "utf8")).toBeLessThanOrEqual(192);
  expect(acknowledgement).toEqual({project_id: original.project.id, generation: expect.any(String),
    revision: String(original.project.revision)});
  expect(opening.filter(entry => entry.direction === "request" && "command" in entry.payload
    && ["get_project", "open_project", "recover_project_bundle_import"].includes(entry.payload.command))).toEqual([]);
  expect(calls(service, "import_project_bundle")).toHaveLength(1);
  expect(calls(service, "issue_effect_grant")).toHaveLength(1);
  expect(await bundleCopies(page)).toEqual([]);

  const imported = await service.project(original.project.id);
  expect(imported.generation).not.toBe(original.project.generation);
  expect(imported.scenes).toEqual(original.project.scenes);
  expect(imported.assets).toEqual(original.project.assets);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Scenes 1–64 of 65", exact: true })).toBeVisible();
  expect(calls(service, "import_project_bundle")).toHaveLength(1);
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
      interrupted = true;
      imported = await service.project((result as ProjectionRevision).project_id);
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
    await region.getByRole("button", { name: "Check original import", exact: true }).click();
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
  await page.goto("/"); await openLibrary(page);
  for (let attempt = 0; attempt < 2; attempt++) {
    await dialog(page).getByRole("button", { name: "Check original import", exact: true }).click();
    await expect(dialog(page).getByRole("status").filter({ hasText: "No original import commit was found" })).toBeVisible();
    expect(await bundleCopies(page)).toEqual([{ key, raw }]);
  }
  expect(calls(service, "recover_project_bundle_import")).toHaveLength(2);
  expect(calls(service, "import_project_bundle")).toHaveLength(0); expect(calls(service, "issue_effect_grant")).toHaveLength(0);
  const index = await service.invoke<{ items: unknown[] }>("list_projects", { request: { cursor: null, limit: 100 } });
  expect(index.items).toEqual([]);
});
