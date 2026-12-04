import { openPortableImport } from "./support/portableBundleActions";
import { openDeliveryProfileAction } from "./support/deliveryProfileActions";
import { createHash, randomUUID } from "node:crypto";
import { cp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type BrowserContext, type Page, type TestInfo } from "@playwright/test";
import { fixtureBootstrap } from "../src/fixture";
import { seedSyntheticProjectSelection } from "./support/selectedSyntheticProject";
import { installSyntheticProjectReads } from "./support/syntheticProjectReads";
import { applyChange as applySyntheticCanvasChange } from "../src/api";
import type { Change, Project, ProjectEvent } from "../src/types";
import type { FileImportDispatchRequest, FileImportIntent, FileImportReceipt, PreparedFileImport } from "../src/fileImport";
import { ScopedChangeService } from "./support/scopedChangeService";

// Reused from PR196 (0d90c0eba9ae646118954f79a29f15b290c21c14), composed with
// the current Brief and Canvas. Synthetic IPC proves UI request coordination,
// not an installed native import, real service CAS or SQLite persistence.
for (const kind of ["asset", "voice"] as const) {
  test(`pending ${kind} import shares the ordinary edit latch and publishes its revision`, async ({ page }) => {
    const initial = { ...fixtureBootstrap, native_sdk: { ...fixtureBootstrap.native_sdk, mode: "tauri" as const } };
    await seedSyntheticProjectSelection(page, initial.project.id);
    await page.addInitScript(boot => {
      let project = structuredClone(boot.project);
      const history: ProjectEvent[] = [];
      let prepared: PreparedFileImport | null = null;
      let pendingImport: FileImportDispatchRequest | null = null;
      let resolveImport: ((value: FileImportReceipt) => void) | null = null;
      // Canonical UUID shape is necessary for the new client contract. This
      // token and every reply here remain explicitly synthetic UI-only data.
      const syntheticToken = "01900000-0000-7000-8000-0000000000f1";
      const state = {
        evidenceScope: "synthetic_ui_coordination_only_no_service_or_native_authority",
        calls: [] as string[], revisions: [] as number[],
        complete: () => {
          if (!pendingImport || !resolveImport) throw new Error("No synthetic import is pending");
          project = { ...project, revision: project.revision + 1, title: "Synthetic import completed" };
          history.push({ revision: project.revision, created_at: "2026-10-20T00:00:00Z",
            change: { type: "rename_project", title: project.title } }); // Same synthetic fixture mutation.
          resolveImport({ schema: "motionwright.file-import-receipt/1",
            request_id: pendingImport.request_id, intent: structuredClone(pendingImport.intent),
            project: structuredClone(project), replayed: false });
          pendingImport = null;
        },
      };
      type SyntheticRequest = {
        project_id?: string | null; generation?: string; revision?: number; after_revision?: number; limit?: number;
        kind?: "asset" | "voice"; path?: string; name?: string | null;
        media_type?: string | null; label?: string | null;
        request_id?: string; effect_grant?: string; effect?: string; subject?: string;
        intent?: FileImportIntent; change?: { type: string; title?: string };
      };
      const host = window as unknown as {
        __MUTATION_FIXTURE__: typeof state;
        __TAURI_INTERNALS__: { invoke: (command: string, args?: { request?: SyntheticRequest }) => Promise<unknown> };
      };
      host.__MUTATION_FIXTURE__ = state;
      host.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
        state.calls.push(command);
        if (command === "bootstrap" || command === "project_projection_head") {
          return window.__SYNTHETIC_PROJECT_READ__(command, args, { ...structuredClone(boot), project: structuredClone(project) });
        }
        if (command === "project_history") {
          if (args?.request?.project_id !== project.id) throw new Error("Wrong synthetic history Project");
          return structuredClone(history.filter(event => event.revision > (args?.request?.after_revision ?? 0))
            .slice(0, args?.request?.limit ?? 100));
        }
        if (command === "open_project") {
          if (args?.request?.project_id !== project.id) throw new Error("Wrong synthetic current Project");
          return structuredClone(project);
        }
        if (command === "prepare_file_import") {
          const request = args?.request;
          if (!request || request.project_id !== project.id || request.generation !== project.generation
            || request.revision !== project.revision) throw new Error("Wrong synthetic import preparation scope");
          const path = request.path?.trim();
          if (!((request.kind === "asset" && path === "/synthetic-fixture/asset.png")
            || (request.kind === "voice" && path === "/synthetic-fixture/voice.wav"))) {
            throw new Error("This synthetic fixture only prepares its two named test files");
          }
          const intent: FileImportIntent = request.kind === "asset"
            ? { kind: "asset", name: request.name?.trim() || "asset.png", media_type: request.media_type?.trim() || "image/png" }
            : { kind: "voice", name: request.name?.trim() || "voice.wav", media_type: request.media_type?.trim() || "audio/wav",
              label: request.label?.trim() || "voice" };
          prepared = { schema: "motionwright.file-import-preparation/1", project_id: project.id,
            generation: project.generation, revision: project.revision, path: path!, intent };
          return structuredClone(prepared);
        }
        if (command === "issue_effect_grant") return { token: syntheticToken,
          effect: args?.request?.effect, project_id: project.id, generation: project.generation,
          revision: project.revision, one_time: true, expires_in_seconds: 45 };
        if (command === "import_asset_file" || command === "import_voice_file") {
          const request = args?.request;
          if (!prepared || !request || request.project_id !== prepared.project_id
            || request.generation !== prepared.generation || request.revision !== prepared.revision
            || request.path !== prepared.path || request.effect_grant !== syntheticToken
            || !request.request_id || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(request.request_id)
            || request.request_id === "00000000-0000-0000-0000-000000000000"
            || JSON.stringify(request.intent) !== JSON.stringify(prepared.intent)
            || command !== `import_${prepared.intent.kind}_file`) {
            throw new Error("Synthetic dispatch differs from its prepared request");
          }
          pendingImport = structuredClone(request as FileImportDispatchRequest);
          return new Promise(resolve => { resolveImport = resolve; });
        }
        if (command === "apply_change") {
          state.revisions.push(args?.request?.revision ?? -1);
          const change = args?.request?.change;
          if (change?.type !== "rename_project" || typeof change.title !== "string") throw new Error("Unsupported synthetic change");
          project = { ...project, revision: project.revision + 1, title: change.title };
          history.push({ revision: project.revision, created_at: "2026-10-20T00:00:00Z",
            change: { type: "rename_project", title: project.title } });
          return structuredClone(project);
        }
        throw new Error("Unimplemented synthetic IPC: " + command);
      } };
    }, initial);
    await page.goto("/");
    await expect(page.locator(".sdk-chip")).toHaveText("Desktop");
    await expect(page.locator(".sdk-chip")).not.toContainText("connected");
    await expect(page.locator(".command-bar .revision-chip")).toHaveText("r12");
    const openingReads = await page.evaluate(() => (window as unknown as {
      __MUTATION_FIXTURE__: { calls: string[] };
    }).__MUTATION_FIXTURE__.calls.filter(command => command === "open_project").length);
    expect(openingReads).toBeGreaterThan(0);
    if (kind === "asset") {
      await page.getByRole("button", { name: "Import local asset", exact: true }).click();
      await page.getByLabel("Local asset path").fill("/synthetic-fixture/asset.png");
      await page.getByRole("button", { name: "Import", exact: true }).click();
    } else {
      await page.getByRole("button", { name: "Audio", exact: true }).click();
      await page.getByLabel("Voice file absolute path").fill("/synthetic-fixture/voice.wav");
      await page.getByRole("button", { name: "Import + measure", exact: true }).click();
    }
    await expect.poll(() => page.evaluate((importKind) => (window as unknown as {
      __MUTATION_FIXTURE__: { calls: string[] };
    }).__MUTATION_FIXTURE__.calls.includes("import_" + importKind + "_file"), kind)).toBe(true);
    await expect(page.locator(".saving-state")).toContainText("Committing");
    await page.getByRole("button", { name: "Brief", exact: true }).click();
    await page.getByRole("textbox", { name: "Project title", exact: true }).fill("Do not race an import");
    await page.getByRole("button", { name: "Save title", exact: true }).click();
    await expect(page.locator(".error-banner")).toContainText("Finish the current project change or import");
    expect(await page.evaluate(() => (window as unknown as {
      __MUTATION_FIXTURE__: { calls: string[] };
    }).__MUTATION_FIXTURE__.calls.filter(command => command === "apply_change").length)).toBe(0);
    await page.evaluate(() => (window as unknown as {
      __MUTATION_FIXTURE__: { complete: () => void };
    }).__MUTATION_FIXTURE__.complete());
    await expect(page.locator(".command-bar .revision-chip")).toHaveText("r13");
    await expect(page.locator(".brand-copy")).toContainText("Synthetic import completed");
    expect(await page.evaluate(() => (window as unknown as {
      __MUTATION_FIXTURE__: { calls: string[] };
    }).__MUTATION_FIXTURE__.calls.filter(command => command === "open_project").length)).toBe(openingReads + 1);
    await expect(page.locator(".saving-state")).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Project title", exact: true })).toHaveValue("Do not race an import");
    await expect(page.getByRole("region", { name: "Project title conflict", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save title", exact: true })).toBeDisabled();
    // The throwing callback did not establish a typed remote outcome. Reading
    // this fixture's changed state is an explicit review, not an import replay.
    const mutationCallsBeforeReview = await page.evaluate(() => (window as unknown as {
      __MUTATION_FIXTURE__: { calls: string[] };
    }).__MUTATION_FIXTURE__.calls.filter(command => command === "apply_change" || command === "issue_effect_grant"));
    await expect(page.getByRole("region", { name: "Unconfirmed brief submission", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Read saved Brief and history", exact: true }).click();
    const review = page.getByRole("region", { name: "Saved Brief outcome review", exact: true });
    await expect(review).toContainText("Read saved revision r13");
    await expect(review).toContainText("does not identify or acknowledge the earlier request");
    await page.getByRole("button", { name: "Keep earlier attempt and continue editing", exact: true }).click();
    await expect(page.getByRole("region", { name: "Unconfirmed brief submission", exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as {
      __MUTATION_FIXTURE__: { calls: string[] };
    }).__MUTATION_FIXTURE__.calls.filter(command => command === "apply_change" || command === "issue_effect_grant")))
      .toEqual(mutationCallsBeforeReview);
    await expect(page.getByRole("textbox", { name: "Project title", exact: true })).toHaveValue("Do not race an import");
    await page.getByRole("button", { name: "Keep my draft Project title", exact: true }).click();
    await page.getByRole("textbox", { name: "Project title", exact: true }).fill("Edit after import");
    await page.getByRole("button", { name: "Save title", exact: true }).click();
    await expect(page.locator(".command-bar .revision-chip")).toHaveText("r14");
    await expect(page.locator(".brand-copy")).toContainText("Edit after import");
    await expect(page.getByRole("button", { name: "Save title", exact: true })).toBeDisabled();
    expect(await page.evaluate(() => (window as unknown as {
      __MUTATION_FIXTURE__: { revisions: number[] };
    }).__MUTATION_FIXTURE__.revisions)).toEqual([13]);
  });
}

test("a pending portable restore cannot race source edits or publish into another revision", async ({ page }) => {
  const initial = { ...fixtureBootstrap, native_sdk: { ...fixtureBootstrap.native_sdk, mode: "tauri" as const } };
  await seedSyntheticProjectSelection(page, initial.project.id);
  await page.addInitScript(boot => {
    let current = structuredClone(boot.project);
    let resolveRestore: ((project: typeof current) => void) | null = null;
    let destinationPicks = 0;
    const state = {
      calls: [] as string[], revisions: [] as number[],
      holdExportGrant: false,
      releaseExportGrant: null as (() => void) | null,
      complete: () => {
        current = { ...current, id: "01900000-0000-7000-8000-000000000021",
          generation: "01900000-0000-7000-8000-000000000022", revision: 0,
          title: "Portable restored project" };
        resolveRestore?.(structuredClone(current));
      },
    };
    const host = window as unknown as {
      __RESTORE_FIXTURE__: typeof state;
      __TAURI_INTERNALS__: { invoke: (command: string, args?: {request?: {
        path?: string; fingerprint?: string; project_id?: string; generation?: string;
        revision?: number; effect?: string; change?: { type: string; title?: string };
      }}) => Promise<unknown> };
    };
    host.__RESTORE_FIXTURE__ = state;
    host.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      state.calls.push(command);
      if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
        return window.__SYNTHETIC_PROJECT_READ__(command, args, {...boot, project: structuredClone(current)});
      }
      if (command === "choose_bundle_export_destination") {
        const { kind, request } = args as { kind?: string; request?: {
          project_id?: string; generation?: string; revision?: number;
        } };
        if (kind !== "portable_project" || request?.project_id !== current.id ||
            request.generation !== current.generation || request.revision !== current.revision) {
          throw new Error("Expected the current project and portable destination mode");
        }
        return ++destinationPicks === 1 ? null : "E:/Original projects/Edición final.motionwright";
      }
      if (command === "choose_portable_project_source") {
        const kind = (args as { kind?: string } | undefined)?.kind;
        if (kind === "archive") return "/synthetic-fixture/Original project archive.json";
        if (kind === "folder") return "/synthetic-fixture/portable.motionwright";
        throw new Error("Unexpected portable source kind");
      }
      if (command === "verify_project_bundle_export") {
        const request = args?.request;
        if (request?.path !== "/synthetic-fixture/portable.motionwright" ||
            request.project_id !== current.id || request.generation !== current.generation ||
            request.revision !== current.revision) {
          throw new Error("The bundle check did not preserve the current source");
        }
        return {
          destination: request.path, project_id: current.id, generation: current.generation,
          revision: current.revision, blob_count: 3, total_blob_bytes: "1024",
        };
      }
      if (command === "inspect_project_bundle") return {
        project_id: "01900000-0000-7000-8000-000000000021",
        title: "Portable restored project", source_generation: "01900000-0000-7000-8000-000000000023",
        revision: "0", event_count: 9, blob_count: 1,
        total_blob_bytes: "1024", rotates_generation: true, fingerprint: "a".repeat(64),
      };
      if (command === "issue_effect_grant") {
        if (args?.request?.effect === "deliver_local" && state.holdExportGrant) {
          await new Promise<void>(resolve => { state.releaseExportGrant = resolve; });
        }
        return { token: "synthetic-no-native-authority" };
      }
      if (command === "import_project_bundle") {
        if (args?.request?.path !== "/synthetic-fixture/portable.motionwright"
          || args.request.fingerprint !== "a".repeat(64)) {
          throw new Error("Synthetic restore did not preserve its original inspection");
        }
        return new Promise(resolve => { resolveRestore = resolve; });
      }
      if (command === "apply_change") {
        state.revisions.push(args?.request?.revision ?? -1);
        const change = args?.request?.change;
        if (change?.type !== "rename_project" || typeof change.title !== "string") throw new Error("Unsupported synthetic change");
        current = { ...current, revision: current.revision + 1, title: change.title };
        return structuredClone(current);
      }
      throw new Error("Unsupported synthetic command: " + command);
    } };
  }, initial);

  await page.goto("/");
  await page.getByRole("button", { name: "Open project library", exact: true }).click();
  const library = page.getByRole("dialog", { name: /Project library/i });
  await library.getByRole("button", { name: "Choose project archive", exact: true }).click();
  await expect(library.getByLabel("Project folder or archive path"))
    .toHaveValue("/synthetic-fixture/Original project archive.json");
  await expect(library.getByRole("button", { name: "Import inspected project" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(library).toBeHidden();
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  const chooseDestination = page.getByRole("button", { name: "Choose portable bundle destination", exact: true });
  await page.getByLabel("Portable export path").fill("/owner/previous.motionwright");
  await chooseDestination.click();
  await expect(chooseDestination).toBeEnabled();
  await expect(page.getByLabel("Portable export path")).toHaveValue("/owner/previous.motionwright");
  await chooseDestination.click();
  await expect(page.getByLabel("Portable export path")).toHaveValue("E:/Original projects/Edición final.motionwright");
  await page.getByText("Bundle details", { exact: true }).press("Enter");
  await page.getByRole("button", { name: "Verify existing export", exact: true }).click();
  await expect(page.locator(".portable-project .portable-message"))
    .toContainText("Verified existing bundle against saved r" + initial.project.revision);
  await expect(page.getByLabel("Portable export path")).toHaveValue("E:/Original projects/Edición final.motionwright");
  await openPortableImport(page);
  await page.getByRole("button", { name: "Choose project folder", exact: true }).click();
  await expect(page.getByLabel("Portable import path")).toHaveValue("/synthetic-fixture/portable.motionwright");
  expect(await page.evaluate(() => (window as unknown as {
    __RESTORE_FIXTURE__: {calls: string[]};
  }).__RESTORE_FIXTURE__.calls.filter(call => /^(inspect_project_bundle|issue_effect_grant|import_project_bundle|export_project_bundle)$/.test(call))))
    .toEqual([]);

  await page.evaluate(() => { Reflect.get(window, "__RESTORE_FIXTURE__").holdExportGrant = true; });
  await page.getByRole("button", { name: "Export bundle", exact: true }).click();
  await expect.poll(() => page.evaluate(() => typeof Reflect.get(window, "__RESTORE_FIXTURE__").releaseExportGrant))
    .toBe("function");
  await page.getByRole("button", { name: "Brief", exact: true }).click();
  await expect(page.getByRole("region", { name: "Portable project", exact: true })).toHaveCount(0);
  const exportCalls = await page.evaluate(async () => {
    const state = Reflect.get(window, "__RESTORE_FIXTURE__") as { calls: string[]; releaseExportGrant: () => void };
    state.releaseExportGrant();
    await new Promise(requestAnimationFrame);
    return state.calls.filter(call => call === "export_project_bundle");
  });
  expect(exportCalls).toEqual([]);

  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await openPortableImport(page);
  await page.getByRole("button", { name: "Choose project folder", exact: true }).click();
  await page.getByRole("button", { name: "Inspect bundle", exact: true }).click();
  await expect(page.getByLabel("Portable bundle preflight")).toContainText("Portable restored project");
  await page.getByRole("button", { name: "Import verified bundle", exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as {
    __RESTORE_FIXTURE__: {calls:string[]};
  }).__RESTORE_FIXTURE__.calls.includes("import_project_bundle"))).toBe(true);
  await expect(page.locator(".saving-state")).toContainText("Committing");

  await page.getByRole("button", { name: "Brief", exact: true }).click();
  await page.getByRole("textbox", { name: "Project title", exact: true }).fill("Do not race portable restore");
  await page.getByRole("button", { name: "Save title", exact: true }).click();
  await expect(page.locator(".error-banner")).toContainText("Finish the current project change or import");
  expect(await page.evaluate(() => (window as unknown as {
    __RESTORE_FIXTURE__: {calls:string[]};
  }).__RESTORE_FIXTURE__.calls.filter(s => s === "apply_change").length)).toBe(0);

  await page.evaluate(() => (window as unknown as {
    __RESTORE_FIXTURE__: {complete:()=>void};
  }).__RESTORE_FIXTURE__.complete());
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r0");
  await expect(page.locator(".brand-copy")).toContainText("Portable restored project");
  await expect(page.locator(".saving-state")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Project title", exact: true })).toHaveValue("Portable restored project");
  await page.getByRole("textbox", { name: "Project title", exact: true }).fill("Edit restored project");
  await page.getByRole("button", { name: "Save title", exact: true }).click();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r1");
  await expect(page.locator(".brand-copy")).toContainText("Edit restored project");
  await expect(page.getByRole("button", { name: "Save title", exact: true })).toBeDisabled();
  expect(await page.evaluate(() => (window as unknown as {
    __RESTORE_FIXTURE__: {revisions:number[]};
  }).__RESTORE_FIXTURE__.revisions)).toEqual([0]);
});

test("Delivery recovers a retained portable import without replaying it", async ({ page }) => {
  const initial = { ...fixtureBootstrap, native_sdk: { ...fixtureBootstrap.native_sdk, mode: "tauri" as const } };
  await seedSyntheticProjectSelection(page, initial.project.id);
  const restored = {
    ...initial.project, id: "01900000-0000-7000-8000-000000000111",
    generation: "01900000-0000-7000-8000-000000000112", revision: 3,
    title: "Saved edits after original import",
  };
  const plan = {
    project_id: restored.id, title: "Original portable project",
    source_generation: "01900000-0000-7000-8000-000000000113",
    revision: "2", event_count: 2, blob_count: 0, total_blob_bytes: "0",
    rotates_generation: true, fingerprint: "a".repeat(64),
  };
  const copyId = "01900000-0000-7000-8000-000000000114";
  const key = "motionwright.bundle-import-continuity/1/" + copyId;
  const copy = {schema: "motionwright.bundle-import-continuity/1", copyId,
    createdAt: 1, path: "/fixtures/original.motionwright", plan};
  await page.addInitScript(({ boot, restored, plan, key, copy }) => {
    localStorage.setItem(key, JSON.stringify(copy));
    const calls: string[] = [];
    Reflect.set(window, "__PORTABLE_RECOVERY_CALLS__", calls);
    const runtime = window as unknown as {
      __TAURI_INTERNALS__: {invoke: (command: string, args?: {request?: {
        project_id?: string; fingerprint?: string;
      }}) => Promise<unknown>};
    };
    runtime.__TAURI_INTERNALS__ = {invoke: async (command, args) => {
      calls.push(command);
      if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
        const project = args?.request?.project_id === restored.id
          ? (Reflect.get(window, "__PORTABLE_RECOVERY_CURRENT_HEAD__") ? restored : { ...restored, revision: 1 })
          : boot.project;
        return window.__SYNTHETIC_PROJECT_READ__(command, args, { ...boot, project });
      }
      if (command === "list_projects") return { items: [], next_cursor: null, truncated: false };
      if (command === "inspect_project_bundle") return plan;
      if (command === "recover_project_bundle_import") {
        if (args?.request?.project_id !== plan.project_id || args?.request?.fingerprint !== plan.fingerprint) {
          throw new Error("Recovery did not use the original import identity");
        }
        return { operation_id: "01900000-0000-7000-8000-000000000115",
          project_id: restored.id, generation: restored.generation, fingerprint: plan.fingerprint };
      }
      throw new Error("Unexpected recovery command " + command);
    }};
  }, { boot: initial, restored, plan, key, copy });
  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await openPortableImport(page);
  await page.getByLabel("Portable import path").fill("/fixtures/another.motionwright");
  await page.getByRole("button", { name: "Inspect bundle", exact: true }).click();
  await expect(page.getByLabel("Portable bundle preflight")).toBeVisible();
  await expect(page.getByRole("button", { name: "Import verified bundle" })).toBeDisabled();
  await page.getByRole("button", { name: "Review retained import", exact: true }).click();
  const region = page.getByRole("region", { name: "Retained portable imports" });
  await expect(region).toBeFocused();
  const check = region.getByRole("button", { name: "Check original import" });
  await check.click();
  await expect(region.getByRole("alert")).toContainText("The saved project revision predates the original import.");
  await expect(check).toBeFocused();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + initial.project.revision);
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(JSON.stringify(copy));

  await page.evaluate(() => Reflect.set(window, "__PORTABLE_RECOVERY_CURRENT_HEAD__", true));
  await check.press("Enter");
  await expect(page.locator(".brand-copy")).toContainText(restored.title);
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r3");
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBeNull();
  const calls: string[] = await page.evaluate(() => Reflect.get(window, "__PORTABLE_RECOVERY_CALLS__"));
  expect(calls.filter(command => command === "recover_project_bundle_import")).toHaveLength(2);
  expect(calls).not.toContain("issue_effect_grant");
  expect(calls).not.toContain("import_project_bundle");
});

for (const action of ["create", "derive"] as const) {
  test(`${action}: failed native CAS does not select an unsaved delivery profile`, async ({ page }, info) => {
    const initial = { ...fixtureBootstrap, project: structuredClone(fixtureBootstrap.project),
      native_sdk: { ...fixtureBootstrap.native_sdk, mode: "tauri" as const } };
    if (action === "create") initial.project.deliverables = [];
    else initial.project.deliverables[0].name = "Master 16:9 with localized layouts for the international release and revised credits";
    await seedSyntheticProjectSelection(page, initial.project.id);
  await page.addInitScript(boot => {
      let project = structuredClone(boot.project);
      const host = window as unknown as {
        __PROFILE_CAS_FIXTURE__: { attempts: number; revisions: number[]; successfulIds: string[] };
        __TAURI_INTERNALS__: {
          invoke: (name: string, args?: { request?: {
            revision?: number;
            change?: { type: string; profile?: typeof project.deliverables[number] };
          } }) => Promise<unknown>;
        };
      };
      const state = { attempts: 0, revisions: [] as number[], successfulIds: [] as string[] };
      host.__PROFILE_CAS_FIXTURE__ = state;
      host.__TAURI_INTERNALS__ = { invoke: async (name, args) => {
        if (name === "bootstrap" || name === "project_projection_head" || name === "open_project") {
          return window.__SYNTHETIC_PROJECT_READ__(name, args, structuredClone(boot));
        }
        if (name === "issue_effect_grant") return { token: "synthetic-no-native-authority" };
        if (name === "production_runtime_status") throw new Error("Synthetic runtime not configured");
        if (name === "apply_change") {
          state.attempts += 1;
          state.revisions.push(args?.request?.revision ?? -1);
          if (state.attempts === 1) throw new Error("Synthetic CAS conflict - no commit");
          const change = args?.request?.change;
          if (change?.type !== "upsert_deliverable" || !change.profile) {
            throw new Error("Unsupported synthetic delivery change");
          }
          state.successfulIds.push(change.profile.id);
          project = { ...project, revision: project.revision + 1,
            deliverables: [...project.deliverables, structuredClone(change.profile)] };
          return structuredClone(project);
        }
        throw new Error("Unsupported synthetic IPC command: " + name);
      } };
    }, initial);

    await page.setViewportSize(action === "derive" ? { width: 320, height: 720 } : { width: 390, height: 844 });
    await page.goto("/");
    await page.getByRole("button", { name: "Deliver", exact: true }).click();
    const actionButton = await openDeliveryProfileAction(page, action);
    await expect(actionButton).toBeVisible();
    const profiles = page.locator(".delivery-profile-row");
    const initialCount = await profiles.count();
    const selectedProfile = page.locator(".delivery-profile-row.selected");
    const initialSelected = await selectedProfile.allTextContents();
    const revision = await page.locator(".command-bar .revision-chip").innerText();
    await actionButton.press("Enter");
    const rejected = page.getByRole("alert").filter({ hasText: "Synthetic CAS conflict - no commit" });
    await expect(rejected).toBeInViewport({ ratio: 1 });
    await expect(actionButton).toHaveAccessibleDescription(/Synthetic CAS conflict - no commit/);
    await expect(actionButton).toBeFocused();
    await expect(actionButton).toBeInViewport({ ratio: 1 });
    if (action === "derive") await page.screenshot({ path: info.outputPath("delivery-manage-profiles-320.png") });
    await expect(profiles).toHaveCount(initialCount);
    await expect(page.locator(".command-bar .revision-chip")).toHaveText(revision);
    expect(await selectedProfile.allTextContents()).toEqual(initialSelected);
    expect(await page.evaluate(() => (window as unknown as {
      __PROFILE_CAS_FIXTURE__: { attempts: number; successfulIds: string[] };
    }).__PROFILE_CAS_FIXTURE__)).toMatchObject({ attempts: 1, successfulIds: [] });

    await actionButton.press("Enter");
    await expect(profiles).toHaveCount(initialCount + 1);
    const newName = page.getByRole("textbox", { name: "Profile name", exact: true });
    await expect(newName).toBeFocused();
    await expect(newName).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".command-bar .revision-chip")).toHaveText("r13");
    const ids = await page.evaluate(() => (window as unknown as {
      __PROFILE_CAS_FIXTURE__: { revisions: number[]; successfulIds: string[] };
    }).__PROFILE_CAS_FIXTURE__);
    expect(ids.revisions).toEqual([12, 12]);
    expect(ids.successfulIds).toHaveLength(1);
    await expect(selectedProfile).toHaveCount(1);
    await expect.poll(() => selectedProfile.allTextContents()).not.toEqual(initialSelected);
  });
}

test("rejected scene creation keeps the editor's draft open until a confirmed CAS", async ({ page }) => {
  const initial = { ...fixtureBootstrap, native_sdk: { ...fixtureBootstrap.native_sdk, mode: "tauri" as const } };
  await seedSyntheticProjectSelection(page, initial.project.id);
  await page.addInitScript(boot => {
    let project = structuredClone(boot.project);
    const state = { requests: 0, revisions: [] as number[] };
    const host = window as unknown as {
      __SCENE_CAS_FIXTURE__: typeof state;
      __TAURI_INTERNALS__: {
        invoke: (command: string, args?: { request?: {
          revision?: number;
          change?: { type: string; name?: string };
        } }) => Promise<unknown>;
      };
    };
    host.__SCENE_CAS_FIXTURE__ = state;
    host.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
        return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(boot));
      }
      if (command === "issue_effect_grant") return { token: "synthetic-no-native-authority" };
      if (command === "apply_change") {
        state.requests += 1;
        state.revisions.push(args?.request?.revision ?? -1);
        if (state.requests === 1) throw new Error("Synthetic scene CAS conflict");
        const change = args?.request?.change;
        if (change?.type !== "add_scene" || !change.name) throw new Error("Wrong synthetic scene operation");
        const original = project.scenes[0];
        project = { ...project, revision: project.revision + 1, scenes: [...project.scenes, {
          ...original, id: "01900000-0000-7000-8000-0000000000ce", name: change.name,
          beats: [], nodes: [], start: { num: "31", den: "1" }, duration: { num: "6", den: "1" },
        }] };
        return structuredClone(project);
      }
      throw new Error("Unsupported synthetic scene command: " + command);
    } };
  }, initial);

  await page.goto("/");
  const before = await page.locator(".tree-row").count();
  await page.getByRole("button", { name: "Add scene", exact: true }).click();
  await page.getByLabel("New scene name").fill("Original source-approved scene");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Synthetic scene CAS conflict");
  await expect(page.locator(".add-scene-form")).toBeVisible();
  await expect(page.getByLabel("New scene name")).toHaveValue("Original source-approved scene");
  await expect(page.locator(".tree-row")).toHaveCount(before);
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r12");

  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.locator(".tree-row")).toHaveCount(before + 1);
  await expect(page.locator(".tree-list .tree-row").filter({ hasText: "Original source-approved scene" })).toHaveCount(1);
  await expect(page.locator(".add-scene-form")).toHaveCount(0);
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r13");
  expect(await page.evaluate(() => (window as unknown as {
    __SCENE_CAS_FIXTURE__: { requests: number; revisions: number[] };
  }).__SCENE_CAS_FIXTURE__)).toEqual({ requests: 2, revisions: [12, 12] });
});

test("rejected Canvas node creation never selects an object that was not committed", async ({ page }) => {
  const initial = { ...fixtureBootstrap, native_sdk: { ...fixtureBootstrap.native_sdk, mode: "tauri" as const } };
  await seedSyntheticProjectSelection(page, initial.project.id);
  await page.addInitScript(boot => {
    let project = structuredClone(boot.project);
    const state = { requests: 0, revisions: [] as number[] };
    const host = window as unknown as {
      __CANVAS_CAS_FIXTURE__: typeof state;
      __TAURI_INTERNALS__: { invoke: (command: string, args?: { request?: {
        revision?: number;
        change?: { type: string; scene_id?: string; node?: typeof project.scenes[number]["nodes"][number] };
      } }) => Promise<unknown> };
    };
    host.__CANVAS_CAS_FIXTURE__ = state;
    host.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
        return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(boot));
      }
      if (command === "issue_effect_grant") return { token: "synthetic-no-native-authority" };
      if (command === "apply_change") {
        state.requests += 1;
        state.revisions.push(args?.request?.revision ?? -1);
        if (state.requests === 1) throw new Error("Synthetic Canvas CAS conflict");
        const change = args?.request?.change;
        if (change?.type !== "add_canvas_node" || !change.scene_id || !change.node) {
          throw new Error("Unexpected synthetic Canvas operation");
        }
        project = { ...project, revision: project.revision + 1,
          scenes: project.scenes.map(scene => scene.id === change.scene_id
            ? { ...scene, nodes: [...scene.nodes, structuredClone(change.node!)] } : scene) };
        return structuredClone(project);
      }
      throw new Error("Unsupported synthetic Canvas command: " + command);
    } };
  }, initial);

  await page.goto("/");
  await page.getByRole("button", { name: "Canvas", exact: true }).click();
  const objects = page.locator(".canvas-tree-row");
  const initialCount = await objects.count();
  const initialSelected = await page.locator(".canvas-tree-row.selected").textContent();
  const createShape = page.locator(".canvas-create-row").getByRole("button", { name: "shape", exact: true });
  await createShape.click();
  await expect(page.getByRole("alert")).toContainText("Synthetic Canvas CAS conflict");
  await expect(objects).toHaveCount(initialCount);
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r12");
  await expect(page.locator(".canvas-tree-row.selected")).toContainText(initialSelected ?? "");
  expect(await page.evaluate(() => (window as unknown as {
    __CANVAS_CAS_FIXTURE__: { requests: number; revisions: number[] };
  }).__CANVAS_CAS_FIXTURE__)).toEqual({ requests: 1, revisions: [12] });

  await createShape.click();
  await expect(objects).toHaveCount(initialCount + 1);
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r13");
  await expect(page.locator(".canvas-tree-row.selected")).toContainText("Shape");
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as {
    __CANVAS_CAS_FIXTURE__: { requests: number; revisions: number[] };
  }).__CANVAS_CAS_FIXTURE__)).toEqual({ requests: 2, revisions: [12, 12] });
});

for (const accepted of [true, false]) {
  test(`a ${accepted ? "successful" : "rejected"} node request in scene A preserves a later scene B selection`, async ({ page }) => {
    const initial = { ...fixtureBootstrap, native_sdk: { ...fixtureBootstrap.native_sdk, mode: "tauri" as const } };
    const [sceneA, sceneB] = initial.project.scenes;
    expect(sceneB.nodes.length).toBeGreaterThan(0);
    await seedSyntheticProjectSelection(page, initial.project.id);
  await page.addInitScript(boot => {
      let project = structuredClone(boot.project);
      type Node = typeof project.scenes[number]["nodes"][number];
      type Pending = { sceneId: string; node: Node; resolve: (value: typeof project) => void; reject: (reason: Error) => void };
      let pending: Pending | null = null;
      const state = {
        requests: [] as Array<{ sceneId: string; revision: number }>,
        committedNodeId: null as string | null,
        snapshot: () => structuredClone(project),
        complete: (accept: boolean) => {
          const request = pending;
          if (!request) throw new Error("No synthetic Canvas request is pending");
          pending = null;
          if (!accept) { request.reject(new Error("Synthetic scene A CAS conflict")); return; }
          project = { ...project, revision: project.revision + 1, scenes: project.scenes.map(scene =>
            scene.id === request.sceneId ? { ...scene, nodes: [...scene.nodes, request.node] } : scene) };
          state.committedNodeId = request.node.id;
          request.resolve(structuredClone(project));
        },
      };
      const host = window as unknown as {
        __CANVAS_NAVIGATION_FIXTURE__: typeof state;
        __TAURI_INTERNALS__: { invoke: (command: string, args?: { request?: {
          revision?: number; change?: { type: string; scene_id?: string; node?: Node };
        } }) => Promise<unknown> };
      };
      host.__CANVAS_NAVIGATION_FIXTURE__ = state;
      host.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
        if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
          return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(boot));
        }
        if (command === "issue_effect_grant") return { token: "synthetic-no-native-authority" };
        if (command === "apply_change") {
          const change = args?.request?.change;
          if (change?.type !== "add_canvas_node" || !change.scene_id || !change.node || pending) {
            throw new Error("Unexpected synthetic Canvas operation");
          }
          const sceneId = change.scene_id, node = structuredClone(change.node);
          state.requests.push({ sceneId, revision: args?.request?.revision ?? -1 });
          return new Promise<typeof project>((resolve, reject) => { pending = { sceneId, node, resolve, reject }; });
        }
        throw new Error("Unsupported synthetic Canvas command: " + command);
      } };
    }, initial);

    await page.goto("/");
    await page.getByRole("button", { name: "Canvas", exact: true }).click();
    await page.locator(".canvas-create-row").getByRole("button", { name: "shape", exact: true }).click();
    await expect(page.locator(".saving-state")).toBeVisible();
    const sceneRows = page.locator(".project-rail .tree-list .tree-row");
    await sceneRows.filter({ hasText: sceneB.name }).click();
    await expect(page.locator(".canvas-tree-row")).toHaveCount(sceneB.nodes.length);
    const selectedInB = page.locator(".canvas-tree-row.selected");
    await expect(selectedInB).toContainText(sceneB.nodes[0].name);
    const selectionBeforeReply = await selectedInB.textContent();

    await page.evaluate(accept => (window as unknown as {
      __CANVAS_NAVIGATION_FIXTURE__: { complete: (accepted: boolean) => void };
    }).__CANVAS_NAVIGATION_FIXTURE__.complete(accept), accepted);
    await expect(page.locator(".saving-state")).toHaveCount(0);
    await expect(page.locator(".command-bar .revision-chip")).toHaveText(accepted ? "r13" : "r12");
    await expect(page.locator(".project-rail .tree-row.selected")).toContainText(sceneB.name);
    await expect(page.locator(".canvas-tree-row")).toHaveCount(sceneB.nodes.length);
    await expect(selectedInB).toHaveText(selectionBeforeReply ?? "");
    const observed = await page.evaluate(() => {
      const state = (window as unknown as { __CANVAS_NAVIGATION_FIXTURE__: {
        requests: Array<{ sceneId: string; revision: number }>;
        committedNodeId: string | null;
        snapshot: () => { scenes: Array<{ id: string; nodes: Array<{ id: string }> }> };
      } }).__CANVAS_NAVIGATION_FIXTURE__;
      return { requests: state.requests, committedNodeId: state.committedNodeId, project: state.snapshot() };
    });
    expect(observed.requests).toEqual([{ sceneId: sceneA.id, revision: initial.project.revision }]);
    const savedA = observed.project.scenes.find(scene => scene.id === sceneA.id)!;
    const savedB = observed.project.scenes.find(scene => scene.id === sceneB.id)!;
    expect(savedA.nodes).toHaveLength(sceneA.nodes.length + (accepted ? 1 : 0));
    expect(savedB).toEqual(sceneB);
    if (accepted) {
      expect(savedA.nodes.at(-1)?.id).toBe(observed.committedNodeId);
      await expect(page.locator(".canvas-workspace").getByRole("alert")).toHaveCount(0);
    } else {
      expect(observed.committedNodeId).toBeNull();
      await expect(page.getByRole("alert")).toContainText("Creating shape in “" + sceneA.name + "” needs attention");
      await expect(page.getByRole("alert")).toContainText("Synthetic scene A CAS conflict");
    }
  });
}

test.describe("Canvas interaction during delayed creation — synthetic UI contract", () => {
  // The callback runs the existing API simulator in Node, where no Tauri
  // runtime is installed. Only its response is held. These cases exercise
  // React selection/draft continuity and the App mutation gate; they do not
  // certify service CAS, a durable store, native rendering or real grants.
  async function installDelayedCreation(page: Page, accepted = true) {
    const initial = structuredClone(fixtureBootstrap);
    initial.native_sdk.mode = "tauri";
    let project = structuredClone(initial.project);
    const requests: Change[] = [];
    const grants = new Map<string, { revision: number; subject: string }>();
    let releaseReply: (() => void) | null = null;
    let creationHeld = false;
    type Request = {
      effect?: string; project_id?: string; generation?: string; revision?: number;
      subject?: string; request_id?: string; effect_grant?: string; change?: Change;
    };
    await seedSyntheticProjectSelection(page, initial.project.id);
    const readSyntheticProject = installSyntheticProjectReads({});
    await page.exposeFunction("__canvasInteractionContractInvoke", async (
      command: string, args?: { request?: Request },
    ) => {
      if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
        return readSyntheticProject(command, args, { ...initial, project: structuredClone(project) });
      }
      const request = args?.request;
      if (command !== "issue_effect_grant" && command !== "apply_change") {
        throw new Error("Unsupported synthetic Canvas contract command: " + command);
      }
      if (!request || request.project_id !== project.id || request.generation !== project.generation
        || request.revision !== project.revision) {
        throw new Error("Synthetic Canvas source scope changed");
      }
      if (command === "issue_effect_grant") {
        if (request.effect !== "project_edit" || !request.subject) {
          throw new Error("Unexpected synthetic Canvas effect");
        }
        const token = "synthetic-ui-only-" + randomUUID();
        grants.set(token, { revision: project.revision, subject: request.subject });
        return { token };
      }
      const grant = grants.get(request.effect_grant ?? "");
      if (!grant || grant.revision !== project.revision || grant.subject !== request.request_id) {
        throw new Error("Synthetic Canvas request does not match its token");
      }
      grants.delete(request.effect_grant!);
      const change = request.change;
      if (!change || !["add_canvas_node", "update_canvas_text", "transform_canvas_node"].includes(change.type)) {
        throw new Error("Unexpected synthetic Canvas change");
      }
      requests.push(structuredClone(change));
      if (change.type === "add_canvas_node") {
        if (creationHeld) throw new Error("A synthetic Canvas create was already sent");
        creationHeld = true;
        if (accepted) project = await applySyntheticCanvasChange(project, change);
        await new Promise<void>(resolve => { releaseReply = resolve; });
        releaseReply = null;
        if (!accepted) throw new Error("Synthetic delayed Canvas CAS conflict");
      } else {
        project = await applySyntheticCanvasChange(project, change);
      }
      return structuredClone(project);
    });
    await page.addInitScript(() => {
      const host = window as unknown as {
        __canvasInteractionContractInvoke: (command: string, args?: unknown) => Promise<unknown>;
        __TAURI_INTERNALS__: { invoke: (command: string, args?: unknown) => Promise<unknown> };
      };
      host.__TAURI_INTERNALS__ = { invoke: (command, args) => host.__canvasInteractionContractInvoke(command, args) };
    });
    return {
      initial: initial.project,
      requests,
      snapshot: () => structuredClone(project),
      replyHeld: () => releaseReply !== null,
      release: () => releaseReply?.(),
    };
  }

  for (const accepted of [true, false]) {
    for (const changeSelection of [true, false]) {
      test(`a ${accepted ? "successful" : "rejected"} create preserves later ${changeSelection ? "selection and text" : "text on the same selected node"}`, async ({ page }) => {
        const fixture = await installDelayedCreation(page, accepted);
        const scene = fixture.initial.scenes[0];
        const editedNode = scene.nodes[changeSelection ? 1 : 0];
        const laterText = "Authored after the create request — keep this exact text.";
        await page.goto("/");
        await page.getByRole("button", { name: "Canvas", exact: true }).click();
        await expect(page.locator(".canvas-selection-title strong")).toHaveText(scene.nodes[0].name);
        await page.locator(".canvas-create-row").getByRole("button", { name: "text", exact: true }).click();
        await expect.poll(fixture.replyHeld).toBe(true);
        await expect(page.locator(".saving-state")).toBeVisible();
        if (changeSelection) {
          const laterSelection = page.locator(".canvas-tree-row").filter({ hasText: editedNode.name });
          await expect(laterSelection).toBeEnabled();
          await laterSelection.click();
        }
        const text = page.getByRole("textbox", { name: "Canvas text", exact: true });
        await expect(text).toBeEditable();
        await text.fill(laterText);
        await expect(text).toHaveValue(laterText);
        fixture.release();
        await expect(page.locator(".saving-state")).toHaveCount(0);
        await expect(page.locator(".command-bar .revision-chip")).toHaveText(accepted ? "r13" : "r12");
        await expect(page.locator(".canvas-tree-row")).toHaveCount(scene.nodes.length + (accepted ? 1 : 0));
        await expect(page.locator(".canvas-selection-title strong")).toHaveText(editedNode.name);
        await expect(text).toHaveValue(laterText);
        const afterCreate = fixture.snapshot();
        expect(afterCreate.scenes[0].nodes.slice(0, scene.nodes.length)).toEqual(scene.nodes);
        expect(afterCreate.scenes.slice(1)).toEqual(fixture.initial.scenes.slice(1));
        expect(fixture.requests).toHaveLength(1);
        if (!accepted) {
          await expect(page.locator(".canvas-workspace").getByRole("alert")).toContainText("Synthetic delayed Canvas CAS conflict");
        }
        // The surviving text is an unsent edit. Only the author's explicit
        // follow-up commit changes that original object in the next revision.
        await page.getByRole("button", { name: "Commit text", exact: true }).click();
        await expect(page.locator(".command-bar .revision-chip")).toHaveText(accepted ? "r14" : "r13");
        expect(fixture.requests).toHaveLength(2);
        expect(fixture.requests[1]).toEqual({
          type: "update_canvas_text", scene_id: scene.id, node_id: editedNode.id, text: laterText,
        });
        expect(fixture.snapshot().scenes[0].nodes.find(node => node.id === editedNode.id)?.text).toBe(laterText);
        await expect(text).toHaveValue(laterText);
      });
    }
  }

  test("a successful create preserves a later transform on the same selected node", async ({ page }) => {
    const fixture = await installDelayedCreation(page);
    const node = fixture.initial.scenes[0].nodes[0];
    await page.goto("/");
    await page.getByRole("button", { name: "Canvas", exact: true }).click();
    await page.locator(".canvas-create-row").getByRole("button", { name: "shape", exact: true }).click();
    await expect.poll(fixture.replyHeld).toBe(true);
    const x = page.getByRole("spinbutton", { name: "Canvas X", exact: true });
    await expect(x).toBeEditable();
    await x.fill("423");
    fixture.release();
    await expect(page.locator(".command-bar .revision-chip")).toHaveText("r13");
    await expect(page.locator(".canvas-selection-title strong")).toHaveText(node.name);
    await expect(x).toHaveValue("423");
    expect(fixture.snapshot().scenes[0].nodes[0]).toEqual(node);
    await page.getByRole("button", { name: "Commit transform", exact: true }).click();
    await expect(page.locator(".command-bar .revision-chip")).toHaveText("r14");
    expect(fixture.snapshot().scenes[0].nodes[0]).toEqual({ ...node, x: 423 });
  });

  test("a successful create preserves a later motion value on the same selected node", async ({ page }) => {
    const fixture = await installDelayedCreation(page);
    const node = fixture.initial.scenes[0].nodes[0];
    await page.goto("/");
    await page.getByRole("button", { name: "Canvas", exact: true }).click();
    await page.locator(".canvas-create-row").getByRole("button", { name: "shape", exact: true }).click();
    await expect.poll(fixture.replyHeld).toBe(true);
    const motion = page.getByRole("spinbutton", { name: "Motion keyframe value", exact: true });
    await expect(motion).toBeEditable();
    await motion.fill("0.35");
    fixture.release();
    await expect(page.locator(".command-bar .revision-chip")).toHaveText("r13");
    await expect(page.locator(".canvas-selection-title strong")).toHaveText(node.name);
    await expect(motion).toHaveValue("0.35");
    expect(fixture.snapshot().scenes[0].nodes[0]).toEqual(node);
    expect(fixture.requests).toHaveLength(1);
  });

  test("returning to the original selection still supersedes a delayed create", async ({ page }) => {
    const fixture = await installDelayedCreation(page);
    const [original, other] = fixture.initial.scenes[0].nodes;
    await page.goto("/");
    await page.getByRole("button", { name: "Canvas", exact: true }).click();
    await page.locator(".canvas-create-row").getByRole("button", { name: "text", exact: true }).click();
    await expect.poll(fixture.replyHeld).toBe(true);
    await page.locator(".canvas-tree-row").filter({ hasText: other.name }).click();
    await page.locator(".canvas-tree-row").filter({ hasText: original.name }).click();
    fixture.release();
    await expect(page.locator(".command-bar .revision-chip")).toHaveText("r13");
    await expect(page.locator(".canvas-selection-title strong")).toHaveText(original.name);
    await expect(page.getByRole("textbox", { name: "Canvas text", exact: true })).toHaveValue(original.text ?? "");
    expect(fixture.requests).toHaveLength(1);
  });

  test("a successful delayed create selects its saved object when the inspector was untouched", async ({ page }) => {
    const fixture = await installDelayedCreation(page);
    const scene = fixture.initial.scenes[0];
    await page.goto("/");
    await page.getByRole("button", { name: "Canvas", exact: true }).click();
    await page.locator(".canvas-create-row").getByRole("button", { name: "text", exact: true }).click();
    await expect.poll(fixture.replyHeld).toBe(true);
    await expect(page.locator(".canvas-tree-row")).toHaveCount(scene.nodes.length);
    fixture.release();
    await expect(page.locator(".command-bar .revision-chip")).toHaveText("r13");
    const saved = fixture.snapshot().scenes[0].nodes.at(-1)!;
    expect(scene.nodes.some(node => node.id === saved.id)).toBe(false);
    await expect(page.locator(".canvas-tree-row")).toHaveCount(scene.nodes.length + 1);
    await expect(page.locator(".canvas-selection-title strong")).toHaveText(saved.name);
    await expect(page.getByRole("textbox", { name: "Canvas text", exact: true })).toHaveValue(saved.text ?? "");
    await expect(page.getByRole("spinbutton", { name: "Canvas X", exact: true })).toHaveValue(String(saved.x));
    expect(fixture.requests).toHaveLength(1);
  });
});

test("a delayed initial project read cannot roll back a project already published by a mutation", async ({ page }) => {
  const initial = { ...fixtureBootstrap, native_sdk: { ...fixtureBootstrap.native_sdk, mode: "tauri" as const } };
  await seedSyntheticProjectSelection(page, initial.project.id);
  await page.addInitScript(boot => {
    let project = structuredClone(boot.project);
    let releaseInitial: (() => void) | null = null;
    const state = {
      openCalls: 0,
      revisions: [] as number[],
      release: () => {
        if (!releaseInitial) throw new Error("No initial project read is waiting");
        releaseInitial(); releaseInitial = null;
      },
    };
    const host = window as unknown as {
      __BOOTSTRAP_MUTATION_FIXTURE__: typeof state;
      __TAURI_INTERNALS__: { invoke: (command: string, args?: { request?: {
        revision?: number; change?: { type: string; title?: string };
      } }) => Promise<unknown> };
    };
    host.__BOOTSTRAP_MUTATION_FIXTURE__ = state;
    host.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      if (command === "bootstrap" || command === "project_projection_head") {
        return window.__SYNTHETIC_PROJECT_READ__(command, args, { ...boot, project });
      }
      if (command === "open_project") {
        const captured = window.__SYNTHETIC_PROJECT_READ__(command, args, { ...boot, project });
        state.openCalls++;
        // StrictMode issues two openings. Resolve the second first, then
        // release the captured earlier Project after a successful mutation.
        if (state.openCalls === 1) return new Promise(resolve => { releaseInitial = () => resolve(captured); });
        return captured;
      }
      if (command === "issue_effect_grant") return { token: "synthetic-no-native-authority" };
      if (command === "apply_change") {
        const change = args?.request?.change;
        if (change?.type !== "rename_project" || typeof change.title !== "string") throw new Error("Unexpected synthetic change");
        state.revisions.push(args?.request?.revision ?? -1);
        if (args?.request?.revision !== project.revision) throw new Error("Synthetic source revision changed");
        project = { ...project, revision: project.revision + 1, title: change.title };
        return structuredClone(project);
      }
      throw new Error("Unsupported synthetic project command: " + command);
    } };
  }, initial);

  await page.goto("/");
  await expect.poll(() => page.evaluate(() => (window as unknown as {
    __BOOTSTRAP_MUTATION_FIXTURE__: { openCalls: number };
  }).__BOOTSTRAP_MUTATION_FIXTURE__.openCalls)).toBeGreaterThanOrEqual(2);
  await page.getByRole("button", { name: "Brief", exact: true }).click();
  await page.getByRole("textbox", { name: "Project title", exact: true }).fill("Saved before late opening");
  await page.getByRole("button", { name: "Save title", exact: true }).click();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r13");
  await page.evaluate(() => (window as unknown as {
    __BOOTSTRAP_MUTATION_FIXTURE__: { release: () => void };
  }).__BOOTSTRAP_MUTATION_FIXTURE__.release());

  await expect(page.locator(".brand-copy")).toContainText("Saved before late opening");
  await page.getByRole("textbox", { name: "Project title", exact: true }).fill("Saved after late opening");
  await page.getByRole("button", { name: "Save title", exact: true }).click();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r14");
  await expect(page.locator(".brand-copy")).toContainText("Saved after late opening");
  expect(await page.evaluate(() => (window as unknown as {
    __BOOTSTRAP_MUTATION_FIXTURE__: { revisions: number[] };
  }).__BOOTSTRAP_MUTATION_FIXTURE__.revisions)).toEqual([12, 13]);
});

// The following cases are separate from the synthetic IPC cases above. Files
// are explicitly synthetic source bytes, but every grant, measurement, import,
// bundle, revision and journal result crosses the real StudioService JSONL
// process. The opt-in desktop-invoke routing is a browser test seam, never an
// installed Tauri/native-renderer or creative-quality certification.
// These cases exercise the UI contract only. They do not certify files,
// Store admission, native rendering, installed Tauri or a real effect grant.
for (const invalid of [
  { label: "missing fingerprint", fingerprint: null },
  { label: "uppercase fingerprint", fingerprint: "A".repeat(64) },
  { label: "line-terminated fingerprint", fingerprint: "a".repeat(64) + "\n" },
  { label: "invalid source generation", fingerprint: "a".repeat(64), invalidGeneration: true },
] as const) {
  test("portable inspection rejects " + invalid.label + " before any import grant", async ({ page }) => {
    const initial = { ...fixtureBootstrap, native_sdk: { ...fixtureBootstrap.native_sdk, mode: "tauri" as const } };
    await seedSyntheticProjectSelection(page, initial.project.id);
    await page.addInitScript(({ boot, fingerprint, invalidGeneration }) => {
      const state = { evidenceScope: "synthetic_ui_contract_only", calls: [] as string[] };
      const host = window as unknown as {
        __BUNDLE_INVALID_INSPECTION__: typeof state;
        __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
      };
      host.__BUNDLE_INVALID_INSPECTION__ = state;
      host.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
        state.calls.push(command);
        if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
          return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(boot));
        }
        if (command === "inspect_project_bundle") return {
          project_id: "01900000-0000-7000-8000-000000000051",
          title: "Synthetic incomplete inspection", source_generation: invalidGeneration ? "wrong-generation" : "01900000-0000-7000-8000-000000000052",
          revision: "0", event_count: 0, blob_count: 0, total_blob_bytes: "0", rotates_generation: true,
          ...(fingerprint === null ? {} : { fingerprint }),
        };
        throw new Error("Unexpected synthetic inspection command: " + command);
      } };
    }, { boot: initial, fingerprint: invalid.fingerprint, invalidGeneration: "invalidGeneration" in invalid });
    await page.goto("/");
    await page.getByRole("button", { name: "Deliver", exact: true }).click();
    await openPortableImport(page);
    const source = page.getByLabel("Portable import path");
    await source.fill("/synthetic-fixture/incomplete.motionwright");
    await page.getByRole("button", { name: "Inspect bundle", exact: true }).press("Enter");
    const error = page.locator(".portable-project .portable-message.error");
    await expect(error).toContainText("inspection is incomplete");
    await expect(error).toBeFocused();
    await page.keyboard.press("Tab");
    const changeSource = page.getByRole("button", { name: "Change source", exact: true });
    await expect(changeSource).toBeFocused();
    await changeSource.press("Enter");
    await expect(source).toBeFocused();
    await expect(page.getByRole("button", { name: "Import verified bundle", exact: true })).toBeDisabled();
    await expect(page.getByLabel("Portable bundle preflight")).toHaveCount(0);
    const calls = await page.evaluate(() => (window as unknown as {
      __BUNDLE_INVALID_INSPECTION__: { calls: string[] };
    }).__BUNDLE_INVALID_INSPECTION__.calls);
    expect(calls.filter(command => command === "inspect_project_bundle")).toHaveLength(1);
    expect(calls).not.toContain("issue_effect_grant");
    expect(calls).not.toContain("import_project_bundle");
  });
}

test("a late portable inspection cannot replace the new view's inspected path and fingerprint", async ({ page }) => {
  const initial = { ...fixtureBootstrap, native_sdk: { ...fixtureBootstrap.native_sdk, mode: "tauri" as const } };
  await seedSyntheticProjectSelection(page, initial.project.id);
  await page.addInitScript(boot => {
    const pathA = "/synthetic-fixture/first.motionwright";
    const pathB = "/synthetic-fixture/second.motionwright";
    const fingerprintA = "a".repeat(64), fingerprintB = "b".repeat(64);
    let current = structuredClone(boot.project);
    let completeFirst: ((value: unknown) => void) | null = null;
    const plan = (title: string, fingerprint: string) => ({
      project_id: "01900000-0000-7000-8000-000000000061", title,
      source_generation: "01900000-0000-7000-8000-000000000063", revision: "0",
      event_count: 0, blob_count: 0, total_blob_bytes: "0", rotates_generation: true, fingerprint,
    });
    const state = {
      evidenceScope: "synthetic_ui_contract_only",
      calls: [] as string[],
      imports: [] as Array<{ path: string; fingerprint: string }>,
      firstPending: () => completeFirst !== null,
      completeFirst: () => {
        if (!completeFirst) throw new Error("The first synthetic inspection is not pending");
        completeFirst(plan("First inspected bundle", fingerprintA));
        completeFirst = null;
      },
    };
    const host = window as unknown as {
      __BUNDLE_LATE_INSPECTION__: typeof state;
      __TAURI_INTERNALS__: { invoke: (command: string, args?: { request?: {
        path?: string; fingerprint?: string;
      } }) => Promise<unknown> };
    };
    host.__BUNDLE_LATE_INSPECTION__ = state;
    host.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      state.calls.push(command);
      if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
        return window.__SYNTHETIC_PROJECT_READ__(command, args, {...boot, project: structuredClone(current)});
      }
      if (command === "inspect_project_bundle") {
        if (args?.request?.path === pathA) return new Promise(resolve => { completeFirst = resolve; });
        if (args?.request?.path === pathB) return plan("Second inspected bundle", fingerprintB);
        throw new Error("Unexpected synthetic bundle path");
      }
      if (command === "issue_effect_grant") return { token: "synthetic-no-native-authority" };
      if (command === "import_project_bundle") {
        if (args?.request?.path !== pathB || args.request.fingerprint !== fingerprintB) {
          throw new Error("The second view lost its own inspected input");
        }
        state.imports.push({ path: args.request.path, fingerprint: args.request.fingerprint });
        current = { ...current,
          id: "01900000-0000-7000-8000-000000000061",
          generation: "01900000-0000-7000-8000-000000000062", revision: 0,
          title: "Second inspected bundle" };
        return structuredClone(current);
      }
      throw new Error("Unexpected synthetic inspection command: " + command);
    } };
  }, initial);
  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await openPortableImport(page);
  await page.getByLabel("Portable import path").fill("/synthetic-fixture/first.motionwright");
  await page.getByRole("button", { name: "Inspect bundle", exact: true }).press("Enter");
  await expect.poll(() => page.evaluate(() => (window as unknown as {
    __BUNDLE_LATE_INSPECTION__: { firstPending: () => boolean };
  }).__BUNDLE_LATE_INSPECTION__.firstPending())).toBe(true);
  // The existing pending-input guard remains in force. Navigation creates a
  // new Deliver view; no test code removes a disabled attribute to force a race.
  await expect(page.getByLabel("Portable import path")).toBeDisabled();
  const inspecting = page.getByRole("button", { name: "Inspecting…", exact: true });
  await expect(inspecting).toBeFocused();
  await expect(inspecting).toBeDisabled();
  await inspecting.press("Enter");
  await page.getByRole("button", { name: "Brief", exact: true }).click();
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  await openPortableImport(page);
  await expect(page.getByLabel("Portable import path")).toHaveValue("");
  await expect(page.getByRole("button", { name: "Import verified bundle", exact: true })).toBeDisabled();
  await page.getByLabel("Portable import path").fill("/synthetic-fixture/second.motionwright");
  await page.getByRole("button", { name: "Inspect bundle", exact: true }).press("Enter");
  const inspected = page.getByRole("heading", { name: "Bundle inspected", exact: true });
  await expect(inspected).toBeFocused();
  await expect(inspected).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Import verified bundle", exact: true })).toBeFocused();
  await expect(page.getByLabel("Portable bundle preflight")).toContainText("Second inspected bundle");
  await page.evaluate(() => (window as unknown as {
    __BUNDLE_LATE_INSPECTION__: { completeFirst: () => void };
  }).__BUNDLE_LATE_INSPECTION__.completeFirst());
  await expect(page.getByLabel("Portable import path")).toHaveValue("/synthetic-fixture/second.motionwright");
  await expect(page.getByLabel("Portable bundle preflight")).toContainText("Second inspected bundle");
  await page.getByRole("button", { name: "Import verified bundle", exact: true }).click();
  await expect(page.locator(".brand-copy")).toContainText("Second inspected bundle");
  const observed = await page.evaluate(() => {
    const state = (window as unknown as { __BUNDLE_LATE_INSPECTION__: {
      calls: string[]; imports: Array<{ path: string; fingerprint: string }>;
    } }).__BUNDLE_LATE_INSPECTION__;
    return { calls: state.calls, imports: state.imports };
  });
  expect(observed.imports).toEqual([{ path: "/synthetic-fixture/second.motionwright", fingerprint: "b".repeat(64) }]);
  expect(observed.calls.filter(command => command === "inspect_project_bundle")).toHaveLength(2);
  expect(observed.calls.filter(command => command === "import_project_bundle")).toHaveLength(1);
});

test.describe("real service imports and portable restore", () => {
  test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN,
    "Build studio_review_session and set MOTIONWRIGHT_SERVICE_TEST_BIN; no simulated service fallback.");
  test.describe.configure({ timeout: 60_000 });

  const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
  const field = (page: Page, name: string) => name === "Project title"
    ? page.locator("#project-title-rich") : page.getByRole("textbox", { name, exact: true });
  const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  const stamp = (project: Project) => ({ project_id: project.id, generation: project.generation, revision: project.revision });
  const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64"><title>Synthetic local import file</title><rect width="96" height="64" fill="#276A78"/></svg>');

  interface InvokeRequest extends Record<string, unknown> {
    project_id?: string; generation?: string; revision?: number;
    effect_grant?: string; path?: string; change?: Change;
    request_id?: string; intent?: FileImportIntent;
  }

  function requests(service: ScopedChangeService, command: string): InvokeRequest[] {
    return service.transcript.flatMap(entry => entry.direction === "request" &&
      "command" in entry.payload && entry.payload.command === command
      ? [entry.payload.args?.request as InvokeRequest] : []);
  }

  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(complete => { resolve = complete; });
    return { promise, resolve };
  }

  /** Only the reply is delayed: the observed result has already come from Rust. */
  function holdRealReply(service: ScopedChangeService, heldCommand: string) {
    const original = service.invoke.bind(service);
    const observed = deferred<{ project: Project } | { error: unknown }>();
    const release = deferred<void>();
    const finished = deferred<void>();
    let armed = true;
    let matched = false;
    service.invoke = async <T = unknown>(command: string, args: Record<string, unknown> = {}): Promise<T> => {
      if (!armed || command !== heldCommand) return original<T>(command, args);
      armed = false;
      matched = true;
      try {
        let outcome: { project: Project; reply: Project | FileImportReceipt } | { error: unknown };
        try {
          const reply = await original<Project | FileImportReceipt>(command, args);
          if (command === "import_asset_file" || command === "import_voice_file") {
            const receipt = reply as FileImportReceipt;
            const request = args.request as FileImportDispatchRequest;
            expect(receipt).toMatchObject({ schema: "motionwright.file-import-receipt/1",
              request_id: request.request_id, intent: request.intent, replayed: false });
            expect(receipt.project).toMatchObject({ id: request.project_id,
              generation: request.generation, revision: request.revision + 1 });
            outcome = { project: receipt.project, reply };
          } else outcome = { project: reply as Project, reply };
        }
        catch (error) { outcome = { error }; }
        observed.resolve(outcome);
        await release.promise;
        if ("error" in outcome) throw outcome.error;
        // Publish the original wire result unchanged. Import callers consume a
        // receipt, while the existing portable restore still consumes Project.
        return outcome.reply as T;
      } finally { finished.resolve(); }
    };
    return {
      observed: observed.promise,
      release: () => release.resolve(),
      async dispose() {
        service.invoke = original;
        release.resolve();
        if (matched) await finished.promise;
      },
    };
  }

  function pcm16Wav() {
    // One second of alternating, non-silent PCM samples; not recorded speech.
    // Rust must decode these bytes to establish duration/rate/channels/peaks.
    const sampleRate = 48_000;
    const frames = 48_000;
    const bytes = Buffer.alloc(44 + frames * 2);
    bytes.write("RIFF", 0); bytes.writeUInt32LE(bytes.length - 8, 4);
    bytes.write("WAVEfmt ", 8); bytes.writeUInt32LE(16, 16);
    bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
    bytes.writeUInt32LE(sampleRate, 24); bytes.writeUInt32LE(sampleRate * 2, 28);
    bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
    bytes.write("data", 36); bytes.writeUInt32LE(frames * 2, 40);
    for (let frame = 0; frame < frames; frame++) bytes.writeInt16LE(frame % 2 ? 8192 : -8192, 44 + frame * 2);
    return bytes;
  }

  async function verifyCas(service: ScopedChangeService, project: Project) {
    const evidence: { asset_id: string; sha256: string; size_bytes: number }[] = [];
    for (const asset of project.assets) {
      expect(asset.content_sha256).toMatch(/^[a-f0-9]{64}$/);
      const digest = asset.content_sha256!;
      const bytes = await readFile(join(service.directory, "blobs", "sha256", digest.slice(0, 2), digest));
      expect(hash(bytes)).toBe(digest);
      evidence.push({ asset_id: asset.id, sha256: digest, size_bytes: bytes.length });
    }
    return evidence;
  }

  async function reopenExact(service: ScopedChangeService, expected: Project) {
    const history = await service.history(expected.id, 0, 256);
    // close() alone is not a clean-exit claim. Require an actual new process to
    // read the same unmodified SQLite/WAL/CAS and compare document + journal.
    // Do not remove sidecars or normalize the original directory to make it pass.
    await service.close();
    await service.start();
    expect(await service.project(expected.id)).toEqual(expected);
    expect(await service.history(expected.id, 0, 256)).toEqual(history);
    const cas = await verifyCas(service, expected);
    return { project: expected, history, cas, verification: "new_process_reopen_of_unmodified_complete_store" };
  }

  async function evidence(testInfo: TestInfo, services: ScopedChangeService[], observations: unknown) {
    const path = testInfo.outputPath("canonical-mutation-real-service-evidence.json");
    await writeFile(path, JSON.stringify({
      fixture: "synthetic_source_bytes_real_service",
      evidenceScope: "browser_service_test_jsonl_real_grants_sqlite_cas_measurement_and_bundle; excludes_installed_tauri_native_render_and_human_creative_acceptance",
      lifecycleLimit: "Reopen observations are explicit below; await close alone does not prove a clean exit or certify a later packaged copy.",
      observations,
      services: services.map(service => ({
        databasePath: service.databasePath, binaryPath: service.binaryPath,
        stderr: service.stderr, processExits: service.processExits, transcript: service.transcript,
      })),
    }, null, 2));
    await testInfo.attach("canonical-mutation-real-service", { path, contentType: "application/json" });
  }

  async function finishRealEvidence(testInfo: TestInfo, services: ScopedChangeService[], observations: Record<string, unknown>) {
    // Every peer gets a close attempt even when another process failed. Only a
    // fully quiescent set with actual code 0 / signal null can be captured.
    const closed = await Promise.allSettled(services.map(service => service.close()));
    const failed = closed.flatMap(result => result.status === "rejected" ? [String(result.reason)] : []);
    let captureFailure: unknown;
    if (failed.length === 0) {
      try {
        const stores = services.filter((service, index) => services.findIndex(peer => peer.directory === service.directory) === index);
        const captures = [];
        for (const [index, service] of stores.entries()) {
          captures.push(await service.captureClosedStore(testInfo.outputPath(`closed-store-${index + 1}`), services));
        }
        observations.closedStoreCaptures = captures;
      } catch (error) { captureFailure = error; }
    }
    if (failed.length) observations.closeFailures = failed;
    if (captureFailure) observations.captureFailure = String(captureFailure);
    await evidence(testInfo, services, observations);
    if (failed.length) throw new Error(`Real service evidence requires clean exits: ${failed.join("; ")}`);
    if (captureFailure) throw captureFailure;
  }

  for (const kind of ["asset", "voice"] as const) {
    test(`real ${kind} import already persisted holds the Brief latch until its real reply is published`, async ({ page }, testInfo) => {
      const service = await ScopedChangeService.create({
        databasePath: testInfo.outputPath("service", "studio.sqlite3"), desktopInvokeFixture: true,
      });
      let held: ReturnType<typeof holdRealReply> | undefined;
      const observations: Record<string, unknown> = {};
      try {
        const boot = await service.fixtureBootstrap();
        const initial = boot.project;
        observations.initial = initial;
        expect(boot.test_transport).toBe("service-test-jsonl");
        expect(boot.desktop_invoke_fixture).toBe(true);
        const sourceBytes = kind === "asset" ? svgBytes : pcm16Wav();
        const sourcePath = testInfo.outputPath(`actual-synthetic-source.${kind === "asset" ? "svg" : "wav"}`);
        await writeFile(sourcePath, sourceBytes);
        await service.attachFixturePage(page);
        await page.goto("/");
        await expect(page.locator(".command-bar .revision-chip")).toHaveText(`r${initial.revision}`);
        if (kind === "asset") {
          await button(page, "Import local asset").click();
          await field(page, "Local asset path").fill(sourcePath);
        } else {
          await button(page, "Audio").click();
          const corruptPath = testInfo.outputPath("corrupt-synthetic.wav");
          const corruptBytes = Buffer.from("Explicit synthetic corrupt WAV: not decodable audio.");
          await writeFile(corruptPath, corruptBytes);
          const historyBefore = await service.history(initial.id);
          await field(page, "Voice file absolute path").fill(corruptPath);
          await field(page, "Voice take label").fill("Synthetic PCM measurement fixture");
          await button(page, "Import + measure").click();
          await expect(page.locator(".audio-workspace .portable-message.error")).toContainText("Voice import blocked.");
          await expect(field(page, "Voice file absolute path")).toHaveValue(corruptPath);
          await expect(field(page, "Voice take label")).toHaveValue("Synthetic PCM measurement fixture");
          expect(await service.project(initial.id)).toEqual(initial);
          expect(await service.history(initial.id)).toEqual(historyBefore);
          await expect(readFile(join(service.directory, "blobs", "sha256",
            hash(corruptBytes).slice(0, 2), hash(corruptBytes)))).rejects.toThrow("ENOENT");
          observations.corruptVoiceRejectedWithoutDocumentChange = true;
          // An uncertain import retains its original request. A read-only None
          // never authorizes another import; remove this local copy explicitly.
          const importsBeforeRecovery = requests(service, "import_voice_file").length;
          const grantsBeforeRecovery = requests(service, "issue_effect_grant").length;
          await button(page, "Check original import").click();
          await expect(page.locator(".file-import-notice")).toContainText(
            "The original import was not found. This check did not send an import.");
          expect(requests(service, "import_voice_file")).toHaveLength(importsBeforeRecovery);
          expect(requests(service, "issue_effect_grant")).toHaveLength(grantsBeforeRecovery);
          expect(requests(service, "recover_file_import")).toHaveLength(1);
          expect(await service.project(initial.id)).toEqual(initial);
          expect(await service.history(initial.id)).toEqual(historyBefore);
          await button(page, "Remove copy…").click();
          await expect(button(page, "Remove local recovery copy")).toBeFocused();
          await button(page, "Remove local recovery copy").click();
          await expect(page.locator(".file-import-notice")).toContainText("The local recovery copy was removed.");
          await field(page, "Voice file absolute path").fill(sourcePath);
        }
        held = holdRealReply(service, `import_${kind}_file`);
        await button(page, kind === "asset" ? "Import" : "Import + measure").click();
        const result = await held.observed;
        if ("error" in result) throw result.error;
        const imported = result.project;
        observations.imported = imported;
        expect(imported.revision).toBe(initial.revision + 1);
        expect(await service.project(initial.id)).toEqual(imported);
        expect(imported.assets).toHaveLength(initial.assets.length + 1);
        const importedAsset = imported.assets.find(asset => !initial.assets.some(before => before.id === asset.id))!;
        expect(importedAsset.content_sha256).toBe(hash(sourceBytes));
        expect(importedAsset.media_type).toBe(kind === "asset" ? "image/svg+xml" : "audio/wav");
        expect(imported.scenes).toEqual(initial.scenes);
        expect(imported.production_design).toEqual(initial.production_design);
        expect(imported.brief).toEqual(initial.brief);
        if (kind === "voice") {
          const track = imported.audio.voice_tracks.at(-1)!;
          expect(track).toMatchObject({ sample_rate_hz: 48_000, channels: 1,
            measured_duration: { num: "1", den: "1" }, source_sha256: hash(sourceBytes),
            label: "Synthetic PCM measurement fixture", loudness_lufs: null, true_peak_dbfs: null });
          expect(track.asset_id).toBe(importedAsset.id);
        } else expect(imported.audio).toEqual(initial.audio);

        await expect(page.locator(".command-bar .revision-chip")).toHaveText(`r${initial.revision}`);
        await expect(page.locator(".saving-state")).toContainText("Committing");
        await button(page, "Brief").click();
        const authoredTitle = `Authored after the real ${kind} import`;
        await field(page, "Project title").fill(authoredTitle);
        await field(page, "Constraints").fill("Unsubmitted editorial constraint must remain editable.");
        await button(page, "Save title").click();
        await expect(page.locator(".error-banner")).toContainText("Finish the current project change or import");
        expect(requests(service, "apply_change")).toHaveLength(0);
        expect(await service.project(initial.id)).toEqual(imported);

        held.release();
        await expect(page.locator(".command-bar .revision-chip")).toHaveText(`r${imported.revision}`);
        await expect(page.locator(".saving-state")).toHaveCount(0);
        await expect(field(page, "Project title")).toHaveValue(authoredTitle);
        await expect(button(page, "Save title")).toBeEnabled();
        await button(page, "Save title").click();
        await expect(page.locator(".command-bar .revision-chip")).toHaveText(`r${imported.revision + 1}`);
        const final = await service.project(initial.id);
        observations.final = final;
        expect(final).toEqual({ ...imported, title: authoredTitle, revision: imported.revision + 1,
          branches: imported.branches.map(branch => branch.id === imported.active_branch
            ? { ...branch, head_revision: imported.revision + 1 } : branch), updated_at: final.updated_at });
        expect(requests(service, "apply_change")).toEqual([expect.objectContaining({
          ...stamp(imported), change: { type: "rename_project", title: authoredTitle },
        })]);
        await expect(field(page, "Constraints")).toHaveValue("Unsubmitted editorial constraint must remain editable.");
        if (kind === "voice") {
          await button(page, "Audio").click();
          await expect(page.getByRole("img", { name: "Measured sample-peak waveform page 1 of 1", exact: true })).toBeVisible();
          const waveform = await service.waveform(final.id, final.audio.voice_tracks.at(-1)!.id);
          expect(waveform).toMatchObject({ source_sha256: hash(sourceBytes), sample_rate_hz: 48_000,
            channels: 1, total_frames: 48_000, algorithm: "sample-peak-max-abs-v1" });
          expect(waveform.peaks.length).toBeGreaterThan(0);
          for (const peak of waveform.peaks) expect(peak).toBeCloseTo(0.25, 5);
          observations.waveform = waveform;
        }
        await page.screenshot({ path: testInfo.outputPath(`real-${kind}-import-and-edit.png`), fullPage: true });
        await rm(sourcePath);
        observations.source = { sha256: hash(sourceBytes), size_bytes: sourceBytes.length, removedBeforeReopen: true };
        observations.reopen = await reopenExact(service, final);
        await page.reload();
        await button(page, "Brief").click();
        await expect(field(page, "Project title")).toHaveValue(authoredTitle);
        await expect(field(page, "Constraints")).toHaveValue("Unsubmitted editorial constraint must remain editable.");
        expect(requests(service, "apply_change")).toHaveLength(1);
      } finally {
        await held?.dispose();
        await finishRealEvidence(testInfo, [service], observations);
      }
    });
  }

  test("real import grants reject missing authority, path/effect/scope/generation mismatches, stale sources and reopen replay", async ({}, testInfo) => {
    const service = await ScopedChangeService.create({ databasePath: testInfo.outputPath("service", "studio.sqlite3") });
    let peer: ScopedChangeService | undefined;
    const observations: Record<string, unknown> = {};
    try {
      const boot = await service.fixtureBootstrap();
      expect(boot.desktop_invoke_fixture).toBe(false);
      expect(boot.native_sdk.mode).toBe("browser-demo");
      const initial = boot.project;
      observations.initial = initial;
      const source = testInfo.outputPath("scope-source.svg");
      const otherPath = testInfo.outputPath("other-scope-source.svg");
      await writeFile(source, svgBytes); await writeFile(otherPath, svgBytes);
      const prepared = await service.invoke<PreparedFileImport>("prepare_file_import", { request: {
        ...stamp(initial), kind: "asset", path: source, name: null, media_type: null, label: null,
      } });
      expect(prepared).toMatchObject({ schema: "motionwright.file-import-preparation/1",
        ...stamp(initial), path: source, intent: { kind: "asset", name: "scope-source.svg", media_type: "image/svg+xml" } });
      const importRequest = (project: Project, token: string, path = source) => ({ request: {
        ...stamp(project), request_id: randomUUID(), effect_grant: token, path, intent: prepared.intent,
      } });
      await expect(service.invoke("import_asset_file", importRequest(initial, randomUUID()))).rejects.toThrow("Effect grant");
      await expect(service.grant("import_local", { ...initial, generation: randomUUID() }, source)).rejects.toThrow("scope is stale");
      await expect(service.invoke("issue_effect_grant", { request: {
        effect: "import_local", project_id: initial.id, generation: null, revision: initial.revision, subject: source,
      } })).rejects.toThrow("complete or absent");
      await expect(service.grant("deliver_local", null, source)).rejects.toThrow("requires an exact project");
      for (const effect of ["render_local", "remote_egress", "install_runtime"] as const) {
        await expect(service.grant(effect, initial, source)).rejects.toThrow("no render or external authority");
      }
      const wrongScope = await service.grant("import_local", null, source);
      await expect(service.invoke("import_asset_file", importRequest(initial, wrongScope.token))).rejects.toThrow("Effect grant");
      const generationBound = await service.grant("import_local", initial, source);
      await expect(service.invoke("import_asset_file", importRequest(
        { ...initial, generation: randomUUID() }, generationBound.token,
      ))).rejects.toThrow("different project generation");
      const wrongEffect = await service.grant("deliver_local", initial, source);
      await expect(service.invoke("import_asset_file", importRequest(initial, wrongEffect.token))).rejects.toThrow("Effect grant");
      const boundPath = await service.grant("import_local", initial, source);
      await expect(service.invoke("import_asset_file", importRequest(initial, boundPath.token, otherPath))).rejects.toThrow("Effect grant");
      await expect(service.invoke("import_asset_file", importRequest(initial, boundPath.token))).rejects.toThrow("Effect grant");
      expect(await service.project(initial.id)).toEqual(initial);
      expect(await service.history(initial.id, initial.revision)).toEqual([]);

      const stale = await service.grant("import_local", initial, source);
      peer = await service.peer();
      const concurrent = await peer.apply(initial, { type: "rename_project", title: "Concurrent service author" });
      await expect(service.invoke("import_asset_file", importRequest(initial, stale.token))).rejects.toThrow("scope is stale");
      expect(await service.project(initial.id)).toEqual(concurrent);
      const imported = await service.importAsset(concurrent, source);
      expect(imported.revision).toBe(concurrent.revision + 1);
      expect(imported.assets.at(-1)!.content_sha256).toBe(hash(svgBytes));
      const revokedByReopen = await service.grant("import_local", imported, otherPath);
      expect(await service.reopen(imported.id)).toEqual(imported);
      await expect(service.invoke("import_asset_file", importRequest(imported, revokedByReopen.token, otherPath))).rejects.toThrow("Effect grant");
      expect(await service.project(imported.id)).toEqual(imported);
      expect((await service.history(imported.id, initial.revision)).map(event => event.change.type)).toEqual(["rename_project", "add_asset"]);
      await peer.close();
      observations.final = imported;
      observations.reopen = await reopenExact(service, imported);
    } finally {
      await finishRealEvidence(testInfo, peer ? [service, peer] : [service], observations);
    }
  });

  test("real portable restore rejects replaced manifest bytes before publication and requires explicit reinspection", async ({}, testInfo) => {
    const source = await ScopedChangeService.create({
      databasePath: testInfo.outputPath("source-service", "studio.sqlite3"), desktopInvokeFixture: true,
    });
    let target: ScopedChangeService | undefined;
    const observations: Record<string, unknown> = {};
    try {
      target = await ScopedChangeService.create({
        databasePath: testInfo.outputPath("target-service", "studio.sqlite3"), desktopInvokeFixture: true,
      });
      const sourceFile = testInfo.outputPath("inspected-source.svg");
      const uniqueSvg = Buffer.from(svgBytes.toString("utf8").replace(
        "Synthetic local import file", "Inspected bundle substitution source",
      ));
      await writeFile(sourceFile, uniqueSvg);
      let donorA = (await source.fixtureBootstrap()).project;
      donorA = await source.importAsset(donorA, sourceFile, "Inspected original source");
      donorA = await source.apply(donorA, { type: "rename_project", title: "Inspected manifest A" });
      const original = (await target.fixtureBootstrap()).project;
      const originalOracle = await target.observeStoredProject(original);
      observations.targetOriginalOracle = originalOracle;
      const bundlePath = testInfo.outputPath("inspected.motionwright");
      const replacementPath = testInfo.outputPath("replacement.motionwright");
      await source.exportBundle(donorA, bundlePath);
      const manifestA = await readFile(join(bundlePath, "manifest.json"));
      const planA = await target.inspectBundle(bundlePath);
      expect(planA.fingerprint).toMatch(/^[0-9a-f]{64}$/);
      expect(planA).toMatchObject({ project_id: donorA.id, title: donorA.title, revision: String(donorA.revision) });
      await testInfo.attach("inspected-original-manifest-a", { body: manifestA, contentType: "application/json" });
      const expectedAsset = hash(uniqueSvg);
      expect(donorA.assets.at(-1)?.content_sha256).toBe(expectedAsset);
      const targetBlob = join(target.directory, "blobs", "sha256", expectedAsset.slice(0, 2), expectedAsset);
      const assertUnpublished = async (store: ScopedChangeService) => {
        expect(await store.project(original.id)).toEqual(originalOracle.project);
        expect(await store.history(original.id, 0, 256)).toEqual(originalOracle.journal);
        const index = await store.invoke<{ items: { id: string }[]; truncated: boolean }>(
          "list_projects", { request: { cursor: null, limit: 2 } },
        );
        expect(index.truncated).toBe(false);
        expect(index.items.map(item => item.id)).toEqual([original.id]);
        await expect(readFile(targetBlob)).rejects.toThrow("ENOENT");
      };
      await assertUnpublished(target);

      // B is another valid bundle from the same real Service, with a newer
      // committed title/revision and its exact journal. It is not corrupt input.
      const donorB = await source.apply(donorA, { type: "rename_project", title: "Replacement manifest B" });
      await source.exportBundle(donorB, replacementPath);
      const manifestB = await readFile(join(replacementPath, "manifest.json"));
      expect(hash(manifestB)).not.toBe(hash(manifestA));
      await cp(replacementPath, bundlePath, { recursive: true, force: true });
      expect(await readFile(join(bundlePath, "manifest.json"))).toEqual(manifestB);
      await expect(target.importBundle(bundlePath, planA.fingerprint))
        .rejects.toThrow("bundle manifest changed after inspection");
      await assertUnpublished(target);
      await testInfo.attach("replacement-original-manifest-b", { body: manifestB, contentType: "application/json" });

      // Reinspection is an explicit read after the known rejection. The next
      // substitution keeps the same parsed content but changes original bytes.
      const planB = await target.inspectBundle(bundlePath);
      expect(planB).toMatchObject({ project_id: donorB.id, title: donorB.title, revision: String(donorB.revision) });
      expect(planB.fingerprint).not.toBe(planA.fingerprint);
      const manifestC = Buffer.concat([Buffer.from(" "), manifestB]);
      expect(JSON.parse(manifestC.toString("utf8"))).toEqual(JSON.parse(manifestB.toString("utf8")));
      await writeFile(join(bundlePath, "manifest.json"), manifestC);
      await expect(target.importBundle(bundlePath, planB.fingerprint))
        .rejects.toThrow("bundle manifest changed after inspection");
      await assertUnpublished(target);
      await testInfo.attach("replacement-original-manifest-c", { body: manifestC, contentType: "application/json" });

      const planC = await target.inspectBundle(bundlePath);
      expect(planC.fingerprint).not.toBe(planB.fingerprint);
      expect({ ...planC, fingerprint: planB.fingerprint }).toEqual(planB);
      const restored = await target.importBundle(bundlePath, planC.fingerprint);
      expect(restored.generation).not.toBe(donorB.generation);
      expect(restored).toEqual({ ...donorB, generation: restored.generation, updated_at: restored.updated_at });
      expect(await target.history(restored.id, 0, 256)).toEqual(await source.history(donorB.id, 0, 256));
      expect(await readFile(targetBlob)).toEqual(uniqueSvg);
      expect(await target.project(original.id)).toEqual(originalOracle.project);
      expect(await target.history(original.id, 0, 256)).toEqual(originalOracle.journal);
      expect(requests(target, "inspect_project_bundle")).toHaveLength(3);
      expect(requests(target, "import_project_bundle").map(request => ({
        path: request.path, fingerprint: request.fingerprint,
      }))).toEqual([
        { path: bundlePath, fingerprint: planA.fingerprint },
        { path: bundlePath, fingerprint: planB.fingerprint },
        { path: bundlePath, fingerprint: planC.fingerprint },
      ]);
      observations.originalInputs = [
        { sha256: hash(manifestA), bytes: manifestA.length, fingerprint: planA.fingerprint },
        { sha256: hash(manifestB), bytes: manifestB.length, fingerprint: planB.fingerprint },
        { sha256: hash(manifestC), bytes: manifestC.length, fingerprint: planC.fingerprint },
      ];
      observations.reopen = await reopenExact(target, restored);
    } finally {
      await finishRealEvidence(testInfo, target ? [source, target] : [source], observations);
    }
  });


  test("portable export leads to the exact original and restores the export destination", async ({ page }, testInfo) => {
    const service = await ScopedChangeService.create({
      databasePath: testInfo.outputPath("service", "studio.sqlite3"), desktopInvokeFixture: true,
    });
    const name = "Retained title font.ttf";
    const aliasName = "Title font from the brand pack.ttf";
    let donor: Project | undefined;
    try {
      donor = (await service.fixtureBootstrap()).project;
      const path = join(process.cwd(), "../../crates/service/tests/fixtures/managed-font-source.ttf");
      const digest = hash(await readFile(path));
      donor = await service.importAsset(donor, path, name, "font/ttf");
      const asset = donor.assets.find(candidate => candidate.content_sha256 === digest && candidate.name === name)!;
      expect(asset).toBeDefined();
      donor = await service.importAsset(donor, path, aliasName, "font/ttf");
      expect(donor.assets.filter(candidate => candidate.content_sha256 === digest)).toHaveLength(2);
      donor = await service.apply(donor, { type: "set_visual_language", visual_language: {
        ...donor.visual_language, fonts: [...donor.visual_language.fonts,
          { family: "COLRv1 Static Test Glyphs", source: "asset:" + asset.id, rights_status: "cleared" }],
      } });
      await service.attachFixturePage(page);
      await page.goto("/");
      await page.setViewportSize({ width: 320, height: 568 });
      await button(page, "Deliver").press("Enter");
      const destination = field(page, "Portable export path");
      const bundle = testInfo.outputPath("blocked-font-original.motionwright");
      await destination.fill(bundle);
      const exportBundle = button(page, "Export bundle");
      await expect(exportBundle).toBeDisabled();
      const editor = page.getByRole("region", { name: "Portable font copy declarations", exact: true });
      const original = editor.getByRole("combobox", { name: "Original portable font", exact: true });
      const review = page.getByRole("button", { name: "Review font copies for COLRv1 Static Test Glyphs", exact: true });
      await expect(editor).toBeHidden();
      const section = editor.getByRole("region", { name: "Review original font", exact: true });
      const heading = section.getByRole("heading", { name: "Review original font", exact: true });
      const back = section.getByRole("button", { name: "Back to export", exact: true });
      const changes = requests(service, "apply_change").length;
      await expect(review).toBeVisible();
      await review.press("Enter");
      await expect(heading).toBeFocused();
      await expect(heading).toBeInViewport({ ratio: 1 });
      await expect(original).toHaveValue("");
      await expect(destination).toHaveValue(bundle);
      await expect(section.getByRole("button", { name: "Edit declaration for " + name, exact: true })).toBeVisible();
      await expect(section.getByRole("button", { name: "Edit declaration for " + aliasName, exact: true })).toBeVisible();
      await expect(section.getByText("These files share the same original.", { exact: true })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath("portable-original-review-320.png") });
      await back.press("Enter");
      await expect(review).toBeFocused();
      await expect(section).toHaveCount(0);
      await expect(editor).toBeHidden();
      await page.getByText("Font permissions", { exact: true }).press("Enter");
      await review.press("Enter");
      await section.getByRole("button", { name: "Edit declaration for " + name, exact: true }).press("Enter");
      await expect(original).toBeFocused();
      await expect(original).toHaveValue(asset.id);
      expect(await service.project(donor.id)).toEqual(donor);
      expect(requests(service, "apply_change")).toHaveLength(changes);
      expect(requests(service, "export_project_bundle")).toHaveLength(0);

      await editor.getByRole("combobox", { name: "Portable font copy permission", exact: true }).selectOption("allowed");
      await editor.getByRole("textbox", { name: "Font original origin", exact: true }).fill("Local test fixture");
      await editor.getByRole("textbox", { name: "Font copy license or terms", exact: true }).fill("Apache-2.0");
      const note = editor.getByRole("textbox", { name: "Font copy note", exact: true });
      await note.fill("Draft note for the original");
      await back.press("Enter");
      await expect(review).toBeFocused();
      await expect(editor).toBeVisible();
      await review.press("Enter");
      await section.getByRole("button", { name: "Edit declaration for " + name, exact: true }).press("Enter");
      await expect(original).toBeFocused();
      await expect(note).toHaveValue("Draft note for the original");
      await editor.getByRole("checkbox", { name: "I confirm this font-copy declaration for these original bytes" }).check();
      await button(page, "Save font copy declaration").press("Enter");
      await expect(exportBundle).toBeEnabled();
      await expect(review).toHaveCount(0);
      await back.press("Enter");
      await expect(destination).toBeFocused();
      await expect(destination).toHaveValue(bundle);
      await expect(section).toHaveCount(0);
      expect(requests(service, "apply_change")).toHaveLength(changes + 1);
      expect(requests(service, "export_project_bundle")).toHaveLength(0);
    } finally {
      const final = donor ? await service.project(donor.id) : undefined;
      await service.finalizeClosedStore(testInfo.outputPath("closed-store"), final, [], [() => page.close()]);
    }
  });
  test("real portable export and verified restore rotate generation, preserve CAS and serialize the next Brief edit", async ({ page, browser }, testInfo) => {
    const source = await ScopedChangeService.create({
      databasePath: testInfo.outputPath("source-service", "studio.sqlite3"), desktopInvokeFixture: true,
    });
    let target: ScopedChangeService | undefined;
    let held: ReturnType<typeof holdRealReply> | undefined;
    let isolatedTargetContext: BrowserContext | null = null;
    const observations: Record<string, unknown> = {};
    try {
      target = await ScopedChangeService.create({
        databasePath: testInfo.outputPath("target-service", "studio.sqlite3"), desktopInvokeFixture: true,
      });
      const sourceFile = testInfo.outputPath("portable-authored-source.svg");
      await writeFile(sourceFile, svgBytes);
      let donor = (await source.fixtureBootstrap()).project;
      donor = await source.importAsset(donor, sourceFile, "Actual portable source bytes");
      donor = await source.apply(donor, { type: "rename_project", title: "Portable source from a real service" });
      const fontPath = join(process.cwd(), "../../crates/service/tests/fixtures/managed-font-source.ttf");
      const fontBytes = await readFile(fontPath);
      donor = await source.importAsset(donor, fontPath, "Original licensed portable test font", "font/ttf");
      const fontAsset = donor.assets.find(asset => asset.content_sha256 === hash(fontBytes))!;
      expect(fontAsset).toBeDefined();
      donor = await source.apply(donor, { type: "set_visual_language", visual_language: {
        ...donor.visual_language, fonts: [...donor.visual_language.fonts, {
          family: "COLRv1 Static Test Glyphs", source: "asset:" + fontAsset.id, rights_status: "cleared",
        }],
      } });
      observations.originalFont = { sha256: hash(fontBytes), asset_id: fontAsset.id,
        license_sha256: hash(await readFile(join(process.cwd(), "../../crates/service/tests/fixtures/managed-font-source-LICENSE"))),
        fixture_only: true, human_acceptance: false };
      const original = (await target.fixtureBootstrap()).project;
      const originalOracle = await target.observeStoredProject(original);
      observations.targetOriginalOracle = originalOracle;
      observations.targetBefore = original;
      expect(donor.id).not.toBe(original.id);
      const bundlePath = testInfo.outputPath("portable-export.motionwright");
      await source.attachFixturePage(page);
      await page.goto("/");
      await button(page, "Deliver").click();
      await field(page, "Portable export path").fill(bundlePath);
      await expect(button(page, "Export bundle")).toBeDisabled();
      const fontPermissions = page.getByText("Font permissions", { exact: true });
      await fontPermissions.press("Enter");
      const fontEditor = page.getByLabel("Portable font copy declarations", { exact: true });
      const savedFonts = fontEditor.getByLabel("Saved font copy declarations", { exact: true });
      const originalFont = fontEditor.getByRole("combobox", { name: "Original portable font", exact: true });
      const copyPermission = fontEditor.getByRole("combobox", { name: "Portable font copy permission", exact: true });
      await expect(copyPermission).toHaveCount(0);
      const confirmation = fontEditor.getByRole("checkbox", { name: "I confirm this font-copy declaration for these original bytes" });
      const saveFont = fontEditor.getByRole("button", { name: "Save font copy declaration", exact: true });
      const beforeFontEdits = requests(source, "apply_change").length;
      await originalFont.selectOption(fontAsset.id);
      await copyPermission.selectOption("prohibited");
      await confirmation.check();
      await saveFont.click();
      await expect(savedFonts).toContainText("prohibited");
      await expect(confirmation).not.toBeChecked();
      await expect(button(page, "Export bundle")).toBeDisabled();

      await copyPermission.selectOption("allowed");
      await fontEditor.getByRole("textbox", { name: "Font original origin", exact: true }).fill("Original retained SDK test fixture with adjacent license");
      await fontEditor.getByRole("textbox", { name: "Font copy license or terms", exact: true }).fill("Apache-2.0");
      await fontEditor.getByRole("textbox", { name: "Font copy note", exact: true }).fill("Technical fixture declaration; no human or commercial license acceptance");
      await confirmation.check();
      await saveFont.click();
      await expect(savedFonts).toContainText("allowed");
      await expect(confirmation).not.toBeChecked();
      await expect(button(page, "Export bundle")).toBeEnabled();

      const allowedFontProject = await source.project(donor.id);
      const visualLanguage = allowedFontProject.visual_language;
      const restrictedFontProject = await source.apply(allowedFontProject, { type: "set_visual_language", visual_language: {
        ...visualLanguage, fonts: visualLanguage.fonts.map(right =>
          right.source === "asset:" + fontAsset.id ? { ...right, rights_status: "restricted" } : right),
      } });
      expect(restrictedFontProject.production_design?.font_portable_copies).toEqual(allowedFontProject.production_design?.font_portable_copies);
      await page.reload();
      await button(page, "Deliver").click();
      await fontPermissions.press("Enter");
      const fontStatus = savedFonts.getByText("Use rights needed", { exact: true });
      await expect(fontStatus).toBeVisible();
      await expect(savedFonts.getByText("Copy allowed", { exact: true })).not.toBeVisible();
      await savedFonts.getByText("Source details", { exact: true }).press("Enter");
      await expect(savedFonts.getByText("Copy allowed", { exact: true })).toBeVisible();
      await originalFont.selectOption(fontAsset.id);
      await expect(fontEditor.getByRole("status").filter({ hasText: "Record cleared use rights" })).toBeVisible();
      await expect(savedFonts.getByText("Record cleared use rights in Visual language to include this font.", { exact: true })).toHaveCount(0);
      await confirmation.check();
      await expect(saveFont).toBeDisabled();
      await field(page, "Portable export path").fill(bundlePath);
      await expect(button(page, "Export bundle")).toBeDisabled();
      expect(await source.project(donor.id)).toEqual(restrictedFontProject);
      const rightsViewport = page.viewportSize()!;
      await page.setViewportSize({ width: 390, height: 844 });
      await fontStatus.scrollIntoViewIfNeeded();
      await expect(fontStatus).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: testInfo.outputPath("font-copy-use-rights-390.png") });
      await page.setViewportSize(rightsViewport);

      await source.apply(restrictedFontProject, { type: "set_visual_language", visual_language: visualLanguage });
      await page.reload();
      await button(page, "Deliver").click();
      await fontPermissions.press("Enter");
      await expect(savedFonts.getByText("Copy allowed", { exact: true })).toBeVisible();
      await expect(fontStatus).toHaveCount(0);
      const previousInput = fontEditor.getByRole("region", { name: "font copy source conflict", exact: true });
      await expect(previousInput).toBeVisible();
      await previousInput.getByRole("button", { name: "Use saved font copy values", exact: true }).press("Enter");
      await expect(previousInput).toHaveCount(0);
      await originalFont.selectOption(fontAsset.id);
      await field(page, "Portable export path").fill(bundlePath);

      await savedFonts.getByRole("button", { name: "Remove font declaration", exact: true }).click();
      await expect(savedFonts).toContainText("No font-copy declarations saved.");
      await expect(button(page, "Export bundle")).toBeDisabled();
      await expect(fontEditor.getByLabel("font copy uncertain outcome", { exact: true })).toHaveCount(0);
      await expect(copyPermission).toHaveValue("");
      await expect(fontEditor.getByRole("textbox", { name: "Font original origin", exact: true })).toHaveValue("");
      await expect(fontEditor.getByRole("textbox", { name: "Font copy license or terms", exact: true })).toHaveValue("");
      await expect(fontEditor.getByRole("textbox", { name: "Font copy note", exact: true })).toHaveValue("");
      await expect(confirmation).not.toBeChecked();
      await expect(saveFont).toBeDisabled();
      // Removal cleared the saved declaration. A separate new declaration
      // requires all original source terms and an explicit confirmation again.
      await copyPermission.selectOption("allowed");
      await fontEditor.getByRole("textbox", { name: "Font original origin", exact: true }).fill("Original retained SDK test fixture with adjacent license");
      await fontEditor.getByRole("textbox", { name: "Font copy license or terms", exact: true }).fill("Apache-2.0");
      await fontEditor.getByRole("textbox", { name: "Font copy note", exact: true }).fill("Technical fixture declaration; no human or commercial license acceptance");
      await confirmation.check();
      await saveFont.click();
      await expect(savedFonts).toContainText("allowed");
      await expect(confirmation).not.toBeChecked();
      expect(requests(source, "apply_change").slice(beforeFontEdits).map(request => (request.change as Change).type)).toEqual([
        "upsert_font_portable_copy", "upsert_font_portable_copy", "set_visual_language", "set_visual_language",
        "remove_font_portable_copy", "upsert_font_portable_copy",
      ]);
      donor = await source.project(donor.id);
      expect(donor.production_design?.font_portable_copies).toEqual([{
        version: 1, asset_id: fontAsset.id, content_sha256: hash(fontBytes), permission: "allowed",
        origin: "Original retained SDK test fixture with adjacent license", license: "Apache-2.0",
        note: "Technical fixture declaration; no human or commercial license acceptance",
      }]);
      const donorHistory = await source.history(donor.id, 0, 256);
      observations.source = donor;
      observations.fontOwnerEditCount = 4;
      const details = savedFonts.getByText("Source details", { exact: true });
      const originalDigest = savedFonts.locator("code");
      await expect(originalDigest).toBeHidden();
      await details.press("Enter");
      await expect(originalDigest).toBeVisible();
      await expect(originalDigest).toHaveText(hash(fontBytes));
      await details.press("Enter");
      const viewport = page.viewportSize()!;
      await page.setViewportSize({ width: 390, height: 844 });
      const editFont = savedFonts.getByRole("button", { name: "Edit font declaration", exact: true });
      await expect.poll(async () => (await editFont.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await editFont.press("Enter");
      await expect(originalFont).toBeFocused();
      await expect(confirmation).not.toBeChecked();
      await expect.poll(() => fontEditor.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      await expect.poll(async () => (await originalFont.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await fontEditor.screenshot({ path: testInfo.outputPath("font-copy-editor-390.png") });
      await savedFonts.screenshot({ path: testInfo.outputPath("font-copy-records-390.png") });
      await page.setViewportSize({ width: 320, height: 720 });
      await expect.poll(() => fontEditor.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      await page.setViewportSize(viewport);
      await fontEditor.screenshot({ path: testInfo.outputPath("font-copy-editor.png") });
      expect(await source.project(donor.id)).toEqual(donor);
      const originalInventory = page.getByLabel("Portable original source coverage");
      const sourceCount = new Set(donor.assets.map(asset => asset.content_sha256)).size;
      await expect(originalInventory).toContainText(
        sourceCount + " unique files from " + donor.assets.length + " assets",
      );
      await expect(originalInventory).toContainText("r" + donor.revision);
      const omitted = page.getByLabel("Portable references not included");
      await expect(omitted).toBeHidden();
      await page.getByText("Bundle details", { exact: true }).press("Enter");
      await expect(omitted.getByRole("heading", { name: "External dependencies", exact: true })).toBeVisible();
      await expect(omitted).toContainText("motion-canvas");
      await field(page, "Portable export path").fill(bundlePath);
      await expect(button(page, "Export bundle")).toBeEnabled();
      await button(page, "Export bundle").click();
      await expect(page.locator(".portable-project .portable-message")).toContainText("Bundle exported");
      await expect(page.locator(".portable-project .portable-message")).toContainText(
        "Saved r" + donor.revision + " with " + sourceCount + " original file",
      );
      const manifestBytes = await readFile(join(bundlePath, "manifest.json"));
      const manifest = JSON.parse(manifestBytes.toString()) as {
        backup: { project: Project }; blobs: { relative_path: string; sha256: string; size_bytes: number }[];
      };
      expect(manifest.backup.project).toEqual(donor);
      expect(manifest.blobs).toHaveLength(donor.assets.length);
      for (const blob of manifest.blobs) {
        const bytes = await readFile(join(bundlePath, blob.relative_path));
        expect(hash(bytes)).toBe(blob.sha256); expect(bytes.length).toBe(blob.size_bytes);
      }
      const exportRequest = requests(source, "export_project_bundle")[0];
      await expect(source.invoke("export_project_bundle", { request: exportRequest })).rejects.toThrow("Effect grant");
      await button(page, "Export bundle").click();
      await expect(page.locator(".portable-project .portable-message.error")).toContainText("export destination already exists");
      expect(await readFile(join(bundlePath, "manifest.json"))).toEqual(manifestBytes);
      expect(await source.project(donor.id)).toEqual(donor);
      expect(await source.history(donor.id, 0, 256)).toEqual(donorHistory);

      // Different canonical stores must not share a browser localStorage selection.
      isolatedTargetContext = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
      const targetPage = await isolatedTargetContext.newPage();
      await target.attachFixturePage(targetPage);
      await targetPage.goto("/");
      await button(targetPage, "Deliver").click();
      const corruptBundle = testInfo.outputPath("corrupt-bundle.motionwright");
      await cp(bundlePath, corruptBundle, { recursive: true });
      const corruptBlob = join(corruptBundle, manifest.blobs[0].relative_path);
      const corrupted = await readFile(corruptBlob); corrupted[corrupted.length - 1] ^= 1;
      await writeFile(corruptBlob, corrupted);
      await openPortableImport(targetPage);
      await field(targetPage, "Portable import path").fill(corruptBundle);
      await button(targetPage, "Inspect bundle").press("Enter");
      const inspectionError = targetPage.locator(".portable-project .portable-message.error");
      await expect(inspectionError).toContainText("digest");
      await expect(inspectionError).toBeFocused();
      await expect(button(targetPage, "Import verified bundle")).toBeDisabled();
      expect(await target.project(original.id)).toEqual(original);
      expect(requests(target, "issue_effect_grant")).toHaveLength(0);
      await field(targetPage, "Portable import path").fill(bundlePath);
      await button(targetPage, "Inspect bundle").press("Enter");
      await expect(targetPage.getByRole("heading", { name: "Bundle inspected", exact: true })).toBeFocused();
      await expect(targetPage.getByLabel("Portable bundle preflight", { exact: true })).toContainText(donor.title);
      const plan = await target.inspectBundle(bundlePath);
      expect(plan).toMatchObject({ project_id: donor.id, source_generation: donor.generation,
        revision: String(donor.revision), event_count: donorHistory.length, blob_count: donor.assets.length, rotates_generation: true });
      expect(plan.fingerprint).toMatch(/^[0-9a-f]{64}$/);
      const wronglyScoped = await target.grant("import_local", original, bundlePath);
      await expect(target.invoke("import_project_bundle", { request: {
        path: bundlePath, fingerprint: plan.fingerprint, effect_grant: wronglyScoped.token,
      } })).rejects.toThrow("Effect grant");
      expect(await target.project(original.id)).toEqual(original);

      held = holdRealReply(target, "import_project_bundle");
      await button(targetPage, "Import verified bundle").click();
      const result = await held.observed;
      if ("error" in result) throw result.error;
      const restored = result.project;
      expect(requests(target, "import_project_bundle").at(-1)).toMatchObject({
        path: bundlePath, fingerprint: plan.fingerprint,
      });
      observations.restored = restored;
      expect(restored.id).toBe(donor.id);
      expect(restored.generation).not.toBe(donor.generation);
      expect(restored.generation).not.toBe(original.generation);
      expect(restored).toEqual({ ...donor, generation: restored.generation, updated_at: restored.updated_at });
      expect(await target.project(restored.id)).toEqual(restored);
      expect(await target.history(restored.id, 0, 256)).toEqual(donorHistory);
      expect(await target.project(original.id)).toEqual(original);
      await expect(targetPage.locator(".command-bar .revision-chip")).toHaveText(`r${original.revision}`);
      await button(targetPage, "Brief").click();
      await field(targetPage, "Project title").fill("Old project draft must not race restore");
      await button(targetPage, "Save title").click();
      await expect(targetPage.locator(".error-banner")).toContainText("Finish the current project change or import");
      expect(requests(target, "apply_change")).toHaveLength(0);
      held.release();
      await expect(targetPage.locator(".brand-copy")).toContainText(donor.title);
      await expect(targetPage.locator(".command-bar .revision-chip")).toHaveText(`r${donor.revision}`);
      await expect(field(targetPage, "Project title")).toHaveValue(donor.title);
      await field(targetPage, "Project title").fill("Explicit edit after the real portable restore");
      await button(targetPage, "Save title").click();
      await expect(targetPage.locator(".command-bar .revision-chip")).toHaveText(`r${donor.revision + 1}`);
      const final = await target.project(restored.id);
      expect(final).toEqual({ ...restored, title: "Explicit edit after the real portable restore",
        revision: restored.revision + 1, branches: restored.branches.map(branch => branch.id === restored.active_branch
          ? { ...branch, head_revision: restored.revision + 1 } : branch), updated_at: final.updated_at });
      expect(requests(target, "apply_change")).toEqual([expect.objectContaining({ ...stamp(restored),
        change: { type: "rename_project", title: final.title },
      })]);
      expect(await target.project(original.id)).toEqual(original);
      await expect(target.importBundle(bundlePath, plan.fingerprint)).rejects.toThrow("project already exists");
      expect(await target.project(restored.id)).toEqual(final);
      await rm(sourceFile);
      await source.close();
      observations.manifest = { sha256: hash(manifestBytes), blobs: manifest.blobs };
      observations.final = final;
      observations.reopen = await reopenExact(target, final);
      expect(await target.project(original.id)).toEqual(original);
      await targetPage.reload();
      await button(targetPage, "Brief").click();
      await expect(field(targetPage, "Project title")).toHaveValue(final.title);
      await button(targetPage, "Deliver").click();
      const reopenedFonts = targetPage.getByLabel("Saved font copy declarations", { exact: true });
      await expect(reopenedFonts).toContainText("Original licensed portable test font");
      await expect(reopenedFonts).toContainText("allowed");
      await expect(reopenedFonts).toContainText("Apache-2.0");
      await expect(reopenedFonts).toContainText(hash(fontBytes));
      await targetPage.screenshot({ path: testInfo.outputPath("real-portable-restored-edited-reopened.png"), fullPage: true });
      expect(requests(target, "apply_change")).toHaveLength(1);
      const unchangedOriginal = await target.observeStoredProject(original);
      expect(unchangedOriginal.project).toEqual(originalOracle.project);
      expect(unchangedOriginal.journal).toEqual(originalOracle.journal);
    } finally {
      try {
        await held?.dispose();
        await isolatedTargetContext?.close();
      } finally {
        await finishRealEvidence(testInfo, target ? [source, target] : [source], observations);
      }
    }
  });
});
