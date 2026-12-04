import { openProductionTool } from "./support/productionTools";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { expect, test, type BrowserContext, type Page, type TestInfo } from "@playwright/test";
import type { CreativePatch } from "../src/creativeProduction";
import type { Project } from "../src/types";
import { nodeTransform } from "../src/scopedChangeDraft";
import { ScopedChangeService, type StoreFinalization } from "./support/scopedChangeService";

// This opt-in suite uses the real Rust service, SQLite, CAS and grants. The
// invoke seam is a process test bridge; it does not exercise Tauri or a renderer.
test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN,
  "Build studio_review_session and set MOTIONWRIGHT_SERVICE_TEST_BIN for real persisted-service coverage.");

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function openProposal(page: Page, sceneId: string) {
  await button(page, "Production").click();
  await page.getByLabel("Production working scene").selectOption(sceneId);
  await openProductionTool(page, "Scoped changes");
}
async function queueText(page: Page, nodeId: string, text: string, reason: string) {
  await page.getByLabel("Patch target object").selectOption(nodeId);
  await page.getByLabel("Patch edit kind").selectOption("text");
  await page.getByLabel("Patch replacement text").fill(text);
  await button(page, "Add to proposal").click();
  await page.getByLabel("Patch rationale").fill(reason);
}
async function evidence(testInfo: TestInfo, services: ScopedChangeService[], project: Project | undefined, prepare: (() => Promise<unknown>)[] = []) {
  let finalization: StoreFinalization | undefined;
  try {
    finalization = await services[0].finalizeClosedStore(testInfo.outputPath("closed-store-1"), project, services.slice(1), prepare);
  } finally {
    for (const [index, service] of services.entries()) {
      const path = testInfo.outputPath(`service-${index + 1}-transcript.json`);
      await writeFile(path, JSON.stringify({
        evidenceScope: "real_service_sqlite_cas; excludes_tauri_installer_native_render",
        fixture: "synthetic_test_fixture", databasePath: service.databasePath,
        stderr: service.stderr, transcript: service.transcript,
        processExits: service.processExits, lifecycleTaints: service.lifecycleTaints,
      }, null, 2));
      await testInfo.attach(`real-service-${index + 1}-transcript`, { path, contentType: "application/json" });
    }
    const path = testInfo.outputPath("persisted-project.json");
    await writeFile(path, JSON.stringify(project ?? null, null, 2));
    await testInfo.attach("persisted-project", { path, contentType: "application/json" });
    const oraclePath = testInfo.outputPath("closed-store-1-outcomes.json");
    await testInfo.attach("complete-store-finalization", { path: oraclePath, contentType: "application/json" });
    if (finalization) expect(finalization.oracle?.project).toEqual(project);
  }
}

test("Studio previews, commits, reopens, undoes and redoes against the real persisted service", async ({ page }, testInfo) => {
  const service = await ScopedChangeService.create({ databasePath: testInfo.outputPath("service", "studio.sqlite3"), desktopInvokeFixture: true });
  let peer: ScopedChangeService | undefined;
  let final: Project | undefined;
  try {
    const boot = await service.fixtureBootstrap();
    const initial = boot.project;
    const scene = initial.scenes.find(item => item.id === boot.fixture.scene_id)!;
    const target = scene.nodes.find(item => item.id === boot.fixture.node_id)!;
    const other = scene.nodes.find(item => item.kind === "text" && item.id !== target.id)!;
    expect(boot.test_transport).toBe("service-test-jsonl");
    expect(initial.assets.some(asset => asset.content_sha256 === boot.fixture.asset_sha256)).toBe(true);
    const text = "A reviewed line stored by the real StudioService.";
    const pendingText = "This second input stays outside the reviewed queue.";
    const rawX = "1e";
    const expectPendingInputs = async () => {
      await expect(page.getByLabel("Patch target object")).toHaveValue(other.id);
      await page.getByLabel("Patch edit kind").selectOption("transform");
      await expect(page.getByLabel("Patch x", { exact: true })).toHaveValue(rawX);
      await expect(page.getByLabel("Patch x", { exact: true })).toHaveAttribute("aria-invalid", "true");
      await expect(button(page, "Add to proposal")).toBeDisabled();
      await page.getByLabel("Patch edit kind").selectOption("text");
      await expect(page.getByLabel("Patch replacement text")).toHaveValue(pendingText);
    };
    const rationale = "Shorten the body and move only its authored position.";
    const transform = { ...nodeTransform(target), x: target.x + 18 };
    const patch: CreativePatch = { scene_id: scene.id, base_revision: initial.revision, rationale,
      edits: [{ kind: "text", node_id: target.id, text }, { kind: "transform", node_id: target.id, transform }] };
    await service.attachFixturePage(page);
    await page.goto("/");
    await openProposal(page, scene.id);
    await page.getByLabel("Patch target object").selectOption(other.id);
    await page.getByLabel("Patch edit kind").selectOption("transform");
    await page.getByLabel("Patch x", { exact: true }).fill(rawX);
    await expect(page.getByLabel("Patch x", { exact: true })).toHaveValue(rawX);
    await expect(button(page, "Add to proposal")).toBeDisabled();
    await queueText(page, target.id, text, rationale);
    await page.getByLabel("Patch edit kind").selectOption("transform");
    await page.getByLabel("Patch x", { exact: true }).fill(String(transform.x));
    await button(page, "Add to proposal").click();
    await page.getByLabel("Patch target object").selectOption(other.id);
    await expect(page.getByLabel("Patch x", { exact: true })).toHaveValue(rawX);
    await expect(button(page, "Add to proposal")).toBeDisabled();
    await page.getByLabel("Patch edit kind").selectOption("text");
    await page.getByLabel("Patch replacement text").fill(pendingText);
    await expect(button(page, "Add to proposal")).toBeEnabled();
    await button(page, "Preview scoped changes").click();
    await expect(page.getByText("Editorial diff prepared", { exact: true })).toBeVisible();
    expect(await service.project(initial.id)).toEqual(initial);
    expect(await service.history(initial.id, initial.revision)).toEqual([]);
    const domainPreview = await service.invoke("preview_creative_patch", { request: {
      project_id: initial.id, generation: initial.generation, revision: initial.revision, patch,
    } });
    const editorialPreview = await page.evaluate(async ({ project, patch }) => {
      const path = "/src/api.ts";
      const api = await import(path);
      return api.previewCreativePatch(project, patch);
    }, { project: initial, patch });
    expect(editorialPreview).toEqual(domainPreview);
    await page.screenshot({ path: testInfo.outputPath("real-service-reviewed-proposal.png"), fullPage: true });
    const playhead = page.getByLabel("Comparison playhead", { exact: true });
    await playhead.press("Home");
    await playhead.press("PageUp");
    await playhead.press("PageUp");
    expect(Number(await playhead.inputValue())).toBeGreaterThan(0);
    await page.locator(".production-compare-grid").screenshot({ path: testInfo.outputPath("real-service-editorial-before-after.png") });
    await button(page, "Apply as one revision").dblclick();
    await expect(page.locator(".command-bar .revision-chip")).toHaveText(`r${initial.revision + 1}`);
    const committed = await service.project(initial.id);
    expect(committed.revision).toBe(initial.revision + 1);
    expect(committed.production_design.patches.at(-1)?.before).toEqual(editorialPreview.before);
    expect(committed.production_design.patches.at(-1)?.after).toEqual(editorialPreview.after);
    expect(committed.scenes.filter(item => item.id !== scene.id)).toEqual(initial.scenes.filter(item => item.id !== scene.id));
    expect(committed.scenes.find(item => item.id === scene.id)!.nodes.filter(item => item.id !== target.id)).toEqual(scene.nodes.filter(item => item.id !== target.id));
    expect(committed.assets).toEqual(initial.assets);
    expect(committed.scenes.map(item => [item.id, item.start, item.duration])).toEqual(initial.scenes.map(item => [item.id, item.start, item.duration]));
    expect(await service.history(initial.id, initial.revision)).toHaveLength(1);
    await expect(button(page, "Apply as one revision")).toBeDisabled();
    await expect(page.getByLabel("Patch replacement text")).toHaveValue(pendingText);
    await expect(page.getByRole("region", { name: "Proposed edits", exact: true })).toContainText("No edits queued");
    await expectPendingInputs();

    // A token issued by the old process must not become authority in the new
    // process, even when its persisted project/revision is still current.
    const previousProcessId = service.transcript.at(-1)?.processId;
    expect(previousProcessId).toBeGreaterThan(0);
    const retiredRequestId = randomUUID();
    const retiredGrant = await service.grant("project_edit", committed, retiredRequestId);
    const retiredRequest = {
      project_id: committed.id, generation: committed.generation, revision: committed.revision,
      request_id: retiredRequestId, effect_grant: retiredGrant.token,
      change: { type: "update_canvas_text", scene_id: scene.id, node_id: target.id,
        text: "A retired process cannot authorize this replacement." },
    };
    await service.close();
    await service.start();
    await page.reload();
    await openProposal(page, scene.id);
    expect(await service.project(initial.id)).toEqual(committed);
    expect(service.transcript.at(-1)?.processId).toBeGreaterThan(0);
    expect(service.transcript.at(-1)?.processId).not.toBe(previousProcessId);
    const retiredResult = await service.rawRequest({ command: "apply_change", args: { request: retiredRequest } });
    expect(retiredResult.ok).toBe(false);
    if (retiredResult.ok) throw new Error("A grant from the previous process was accepted after restart.");
    expect(String(retiredResult.error)).toMatch(/grant/i);
    expect(await service.project(initial.id)).toEqual(committed);
    expect(await service.history(initial.id, initial.revision)).toHaveLength(1);
    await expect(page.getByLabel("Patch replacement text")).toHaveValue(pendingText);
    await expect(button(page, "Apply as one revision")).toBeDisabled();
    await expectPendingInputs();

    // The compatible style decision comes from a separate actual process and
    // grant registry sharing only SQLite/CAS. Undo/redo must preserve it.
    const activeProcessId = service.transcript.at(-1)?.processId;
    peer = await service.peer();
    expect(peer.transcript.at(-1)?.processId).toBeGreaterThan(0);
    expect(peer.transcript.at(-1)?.processId).not.toBe(activeProcessId);
    expect(await peer.project(initial.id)).toEqual(committed);
    const currentTarget = committed.scenes.find(item => item.id === scene.id)!.nodes.find(item => item.id === target.id)!;
    const style = { ...currentTarget.style, fill: "#D9A46E" };
    const styled = await peer.apply(committed, { type: "update_canvas_style", scene_id: scene.id, node_id: target.id, style });
    expect(await service.project(initial.id)).toEqual(styled);
    await page.reload();
    await openProposal(page, scene.id);
    await expect(page.locator(".production-patch")).toContainText("Your proposal is kept");
    await expectPendingInputs();
    await button(page, "Preview undo").click();
    await page.screenshot({ path: testInfo.outputPath("real-service-undo-preserves-author-input.png"), fullPage: true });
    await button(page, "Apply undo as new revision").click();
    await expect(page.locator(".command-bar .revision-chip")).toHaveText(`r${styled.revision + 1}`);
    const undone = await service.project(initial.id);
    const undoneNode = undone.scenes.find(item => item.id === scene.id)!.nodes.find(item => item.id === target.id)!;
    expect(undoneNode.text).toBe(target.text);
    expect(nodeTransform(undoneNode)).toEqual(nodeTransform(target));
    expect(undoneNode.style).toEqual(style);
    await expect(page.getByLabel("Patch replacement text")).toHaveValue(pendingText);
    await expectPendingInputs();
    await button(page, "Preview redo").click();
    await button(page, "Apply undo as new revision").click();
    await expect(page.locator(".command-bar .revision-chip")).toHaveText(`r${undone.revision + 1}`);
    const redone = await service.project(initial.id);
    const redoneNode = redone.scenes.find(item => item.id === scene.id)!.nodes.find(item => item.id === target.id)!;
    expect(redoneNode.text).toBe(text);
    expect(nodeTransform(redoneNode)).toEqual(transform);
    expect(redoneNode.style).toEqual(style);
    await expect(page.getByLabel("Patch replacement text")).toHaveValue(pendingText);
    await expectPendingInputs();
    await button(page, "Review on current revision").click();
    await expect(button(page, "Apply as one revision")).toBeDisabled();
    await button(page, "Add to proposal").click();
    await page.getByLabel("Patch rationale").fill("Complete the remaining independently authored input.");
    await button(page, "Preview scoped changes").click();
    await button(page, "Apply as one revision").click();
    await expect(page.locator(".command-bar .revision-chip")).toHaveText(`r${redone.revision + 1}`);
    final = await service.project(initial.id);
    expect(final.scenes.find(item => item.id === scene.id)!.nodes.find(item => item.id === other.id)?.text).toBe(pendingText);
    await expect(page.getByRole("region", { name: "Proposed edits", exact: true })).toContainText("No edits queued");
    await expectPendingInputs();
    for (const stored of [committed, styled, undone, redone, final]) {
      const storedOther = stored.scenes.find(item => item.id === scene.id)!.nodes.find(item => item.id === other.id)!;
      expect(nodeTransform(storedOther)).toEqual(nodeTransform(other));
    }
    expect(await service.history(initial.id, initial.revision)).toHaveLength(5);
    const journal = await service.history(initial.id, initial.revision);
    expect(journal.map(event => event.change)).toEqual([
      { type: "apply_creative_patch", patch },
      { type: "update_canvas_style", scene_id: scene.id, node_id: target.id, style },
      { type: "undo_creative_patch", patch_id: committed.production_design.patches.at(-1)!.id },
      { type: "undo_creative_patch", patch_id: undone.production_design.patches.at(-1)!.id },
      { type: "apply_creative_patch", patch: {
        scene_id: scene.id, base_revision: redone.revision,
        rationale: "Complete the remaining independently authored input.",
        edits: [{ kind: "text", node_id: other.id, text: pendingText }],
      } },
    ]);
    await service.close();
    await service.start();
    expect(await service.project(initial.id)).toEqual(final);
    expect(await service.history(initial.id, initial.revision)).toEqual(journal);
    await page.reload();
    await openProposal(page, scene.id);
    await expectPendingInputs();
    await expect(button(page, "Apply as one revision")).toBeDisabled();
    await expect(page.getByRole("region", { name: "Proposed edits", exact: true })).toContainText("No edits queued");
    expect(await service.project(initial.id)).toEqual(final);
    expect(await service.history(initial.id, initial.revision)).toEqual(journal);
    expect(await peer.project(initial.id)).toEqual(final);
    expect(await peer.history(initial.id, initial.revision)).toEqual(journal);
    await page.screenshot({ path: testInfo.outputPath("real-service-completed-editable-project.png"), fullPage: true });
  } finally {
    await evidence(testInfo, peer ? [service, peer] : [service], final, [() => page.close()]);
  }
});

test("two Studio clients reject a stale commit and let the author resolve only the overlapping property", async ({ page, browser }, testInfo) => {
  const service = await ScopedChangeService.create({ databasePath: testInfo.outputPath("service", "studio.sqlite3"), desktopInvokeFixture: true });
  let peer: ScopedChangeService | undefined;
  let secondContext: BrowserContext | undefined;
  let final: Project | undefined;
  try {
    peer = await service.peer();
    // Independent clients share the saved project, but each keeps its own pending operation receipts.
    secondContext = await browser.newContext({ viewport: page.viewportSize() ?? undefined });
    const secondPage = await secondContext.newPage();
    const initial = (await service.fixtureBootstrap()).project;
    const scene = initial.scenes[0];
    const target = scene.nodes.find(item => item.name === "ProductHeroReveal / body")!;
    await service.attachFixturePage(page);
    await peer.attachFixturePage(secondPage);
    await page.goto("/");
    await secondPage.goto("/");
    await openProposal(page, scene.id);
    await openProposal(secondPage, scene.id);
    await queueText(page, target.id, "Client A's preserved draft.", "First client proposes text and movement.");
    await page.getByLabel("Patch edit kind").selectOption("transform");
    await page.getByLabel("Patch x", { exact: true }).fill(String(target.x + 37));
    await button(page, "Add to proposal").click();
    await page.getByLabel("Patch edit kind").selectOption("text");
    await button(page, "Preview scoped changes").click();
    await expect(button(page, "Apply as one revision")).toBeEnabled();
    await queueText(secondPage, target.id, "Client B's persisted decision.", "Second client finishes its current revision first.");
    await button(secondPage, "Preview scoped changes").click();
    await button(secondPage, "Apply as one revision").click();
    await expect(secondPage.locator(".command-bar .revision-chip")).toHaveText(`r${initial.revision + 1}`);
    await button(page, "Apply as one revision").click();
    await expect(page.getByRole("region", { name: "Original proposal save" })).toBeVisible();
    await expect(page.getByLabel("Patch replacement text")).toHaveValue("Client A's preserved draft.");
    expect((await service.project(initial.id)).revision).toBe(initial.revision + 1);
    expect(await service.history(initial.id, initial.revision)).toHaveLength(1);
    await page.reload();
    await openProposal(page, scene.id);
    await button(page, "Check original save").click();
    await expect(page.getByRole("region", { name: "Original proposal save" })).toContainText("There is no verified receipt");
    await button(page, "Keep original and review current").click();
    const conflicts = page.getByRole("region", { name: "Proposal conflicts", exact: true });
    await expect(conflicts).toContainText("text · value changed");
    await expect(button(page, "Review on current revision")).toBeDisabled();
    await conflicts.getByText("Compare original, current and proposed values", { exact: true }).click();
    await expect(conflicts).toContainText("Client A's preserved draft.");
    await expect(conflicts).toContainText("Client B's persisted decision.");
    await page.screenshot({ path: testInfo.outputPath("real-service-two-client-conflict.png"), fullPage: true });
    await conflicts.screenshot({ path: testInfo.outputPath("real-service-conflict-values.png") });
    await button(page, `Keep current text for ${target.name}`).click();
    await expect(page.getByLabel("Patch replacement text")).toHaveValue("Client B's persisted decision.");
    await expect(page.getByRole("region", { name: "Proposed edits", exact: true })).toContainText("/ transform");
    await button(page, "Review on current revision").click();
    await expect(button(page, "Apply as one revision")).toBeDisabled();
    await button(page, "Preview scoped changes").click();
    await button(page, "Apply as one revision").click();
    await expect(page.locator(".command-bar .revision-chip")).toHaveText(`r${initial.revision + 2}`);
    final = await service.project(initial.id);
    const edited = final.scenes.find(item => item.id === scene.id)!.nodes.find(item => item.id === target.id)!;
    expect(edited.text).toBe("Client B's persisted decision.");
    expect(edited.x).toBe(target.x + 37);
    expect(final.production_design.patches).toHaveLength(2);
    expect(await service.history(initial.id, initial.revision)).toHaveLength(2);
    expect(await peer.reopen(initial.id)).toEqual(final);
  } finally {
    await evidence(testInfo, peer ? [service, peer] : [service], final,
      [() => page.close(), ...(secondContext ? [() => secondContext!.close()] : [])]);
  }
});

test("assistant checks the original saved proposal after a lost reply and a later revision", async ({ page }, testInfo) => {
  testInfo.setTimeout(90_000);
  const service = await ScopedChangeService.create({ databasePath: testInfo.outputPath("service", "assistant.sqlite3"), desktopInvokeFixture: true });
  let peer: ScopedChangeService | undefined;
  let final: Project | undefined;
  try {
    const boot = await service.fixtureBootstrap();
    const initial = boot.project;
    final = initial;
    const scene = initial.scenes.find(item => item.id === boot.fixture.scene_id)!;
    const target = scene.nodes.find(item => item.id === boot.fixture.node_id)!;
    const other = scene.nodes.find(item => item.kind === "text" && item.id !== target.id)!;
    const text = "Reviewed assistant copy in the saved cut.";
    let applyCount = 0;
    let originalRequestId: unknown;
    let observedRequestId: unknown;
    const invoke = service.invoke.bind(service);
    service.invoke = async <T>(command: string, args: Record<string, unknown> = {}): Promise<T> => {
      const request = args.request as { request_id?: string; change?: { type: string } } | undefined;
      if (command === "observe_scoped_change_receipt") observedRequestId = request?.request_id;
      if (command !== "apply_change" || request?.change?.type !== "apply_creative_patch") return invoke<T>(command, args);
      applyCount += 1;
      const applied = await invoke<T>(command, args);
      if (applyCount !== 1) return applied;
      originalRequestId = request.request_id;
      throw new Error("The original save reply was lost.");
    };
    await service.attachFixturePage(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const openAssistantReview = async () => {
      await button(page, "Agent").click();
      await button(page, "Open scoped changes").click();
    };
    await button(page, "Agent").click();
    await page.locator(".assistant-edit-scope > summary").press("Enter");
    await page.getByRole("combobox", { name: "Editing scope", exact: true }).selectOption("object:" + target.id);
    await page.getByRole("combobox", { name: "Editing scope", exact: true }).press("Escape");
    const proposal = JSON.stringify({
      schema: "motionwright.assistant-proposal/1",
      source: {
        project_id: initial.id, generation: initial.generation, branch_id: initial.active_branch,
        revision: initial.revision, scene_id: scene.id,
      },
      rationale: "Replace the body with its reviewed line.",
      edits: [{ kind: "text", node_id: target.id, text }],
    });
    const dock = page.getByRole("complementary", { name: "Agent", exact: true });
    await button(dock, "Change files").press("Enter");
    const changeFiles = page.getByRole("dialog", { name: "Change files", exact: true });
    const pasted = changeFiles.getByRole("textbox", { name: "Change file contents", exact: true });
    await expect(pasted).toBeHidden();
    await changeFiles.getByText("Paste change text", { exact: true }).press("Enter");
    const pastedDraft = "Keep this unfinished pasted draft";
    await pasted.fill(pastedDraft);
    const openFile = button(changeFiles, "Open change file");
    const pick = async (name: string, bytes: Buffer) => {
      const [picker] = await Promise.all([page.waitForEvent("filechooser"), openFile.press("Enter")]);
      await picker.setFiles({ name, mimeType: "application/json", buffer: bytes });
    };
    await pick("reviewed-proposal.json", Buffer.from(proposal));
    const fileReview = button(page, "Review file changes");
    await expect(fileReview).toBeFocused();
    await expect(fileReview).toBeInViewport({ ratio: 1 });
    await expect(fileReview).toHaveAccessibleDescription(/reviewed-proposal\.json/);
    await expect(pasted).toHaveValue(pastedDraft);
    await page.screenshot({ path: testInfo.outputPath("assistant-proposal-file-390.png") });
    await changeFiles.getByText("Change editing scope", { exact: true }).press("Enter");
    const scope = changeFiles.getByRole("combobox", { name: "Editing scope", exact: true });
    await scope.selectOption("object:" + other.id);
    await expect(fileReview).toBeDisabled();
    await scope.selectOption("object:" + target.id);
    await expect(fileReview).toBeEnabled();

    await button(changeFiles, "Done").press("Enter");
    const programFiles = page.getByRole("region", { name: "Program preview", exact: true })
      .getByRole("button", { name: "Change files", exact: true });
    const selectScene = async (id: string) => {
      const row = page.locator('[data-project-scene-id="' + id + '"]');
      await row.press("Enter");
      await expect(row).toHaveAttribute("aria-pressed", "true");
    };
    const openPaste = async () => {
      await programFiles.press("Enter");
      await expect(changeFiles.getByRole("heading", { name: "Change files", exact: true })).toBeFocused();
      if (!await pasted.isVisible()) await changeFiles.getByText("Paste change text", { exact: true }).press("Enter");
    };
    await page.setViewportSize({ width: 1440, height: 900 });
    const independent = initial.scenes.find(item => item.id !== scene.id)!;
    await selectScene(independent.id);
    await openPaste();
    await expect(pasted).toHaveValue("");
    await expect(fileReview).toHaveCount(0);
    await pasted.fill("A separate unfinished change.");
    await button(changeFiles, "Done").press("Enter");
    await expect(programFiles).toBeFocused();
    await selectScene(scene.id);
    await page.setViewportSize({ width: 390, height: 844 });
    await openPaste();
    await expect(pasted).toHaveValue(pastedDraft);
    await expect(fileReview).toBeEnabled();
    await expect(fileReview).toHaveAccessibleDescription(/reviewed-proposal\.json/);
    expect((await service.project(initial.id)).revision).toBe(initial.revision);

    await pick("unreadable-proposal.json", Buffer.from([0xc3, 0x28]));
    const invalidFile = changeFiles.getByRole("alert").filter({ hasText: "Choose a readable UTF-8 proposal file." });
    await expect(invalidFile).toContainText("unreadable-proposal.json");
    await expect(openFile).toBeFocused();
    await expect(fileReview).toHaveCount(0);
    await expect(pasted).toHaveValue(pastedDraft);
    expect(applyCount).toBe(0);
    expect((await service.project(initial.id)).revision).toBe(initial.revision);

    const releaseRead = await page.evaluateHandle(() => {
      const original = File.prototype.arrayBuffer;
      let release!: () => void;
      const waiting = new Promise<void>(resolve => { release = resolve; });
      File.prototype.arrayBuffer = async function () {
        if (this.name === "later-proposal.json") await waiting;
        return original.call(this);
      };
      return () => { File.prototype.arrayBuffer = original; release(); };
    });
    await pick("later-proposal.json", Buffer.from(proposal));
    const opening = changeFiles.getByRole("status").filter({ hasText: "Opening later-proposal.json" });
    await expect(opening).toBeVisible();
    await expect(openFile).toBeEnabled();
    await expect(fileReview).toHaveCount(0);
    await button(changeFiles, "Review pasted changes").press("Enter");
    await expect(pasted).toBeFocused();
    await expect(opening).toBeVisible();
    await releaseRead.evaluate(release => release());
    await releaseRead.dispose();
    await expect(fileReview).toHaveAccessibleDescription(/later-proposal\.json/);
    await expect(opening).toHaveCount(0);
    await expect(pasted).toBeFocused();

    await fileReview.press("Enter");
    await button(page, "Back to Change files").press("Enter");
    await expect(changeFiles).toBeVisible();
    await expect(fileReview).toBeFocused();
    await expect(fileReview).toBeInViewport({ ratio: 1 });
    await expect(pasted).toHaveValue(pastedDraft);
    expect(applyCount).toBe(0);
    await fileReview.press("Enter");
    await page.getByLabel("Patch target object").selectOption(other.id);
    await page.getByLabel("Patch replacement text").fill("Keep this outside the submitted proposal.");
    await button(page, "Preview scoped changes").click();
    await button(page, "Apply as one revision").click();
    const recovery = page.getByRole("region", { name: "Original proposal save" });
    await expect.poll(async () => (await service.project(initial.id)).revision).toBe(initial.revision + 1);
    const committed = await service.project(initial.id);
    final = committed;
    await expect(recovery).toContainText("The original save reply was lost.");
    expect(committed.revision).toBe(initial.revision + 1);
    expect(await service.history(initial.id, initial.revision)).toHaveLength(1);
    expect(applyCount).toBe(1);

    peer = await service.peer();
    final = await peer.apply(committed, {
      type: "update_canvas_text", scene_id: scene.id, node_id: other.id, text: "A later saved line.",
    });
    await page.evaluate(() => window.sessionStorage.clear());
    await page.reload();
    await openAssistantReview();
    await expect(recovery).toBeVisible();
    await expect(button(page, "Apply as one revision")).toBeDisabled();
    await button(page, "Check original save").click();
    await expect(recovery).toHaveCount(0);
    await expect(page.getByText("The original save is confirmed.", { exact: false })).toBeVisible();
    expect(observedRequestId).toBe(originalRequestId);
    expect(applyCount).toBe(1);
    await expect(page.getByRole("region", { name: "Proposed edits" })).toContainText("No edits queued.");
    const conflicts = page.getByRole("region", { name: "Proposal conflicts" });
    await expect(conflicts).toContainText("text · value changed");
    await expect(page.getByLabel("Patch replacement text")).toHaveValue("Keep this outside the submitted proposal.");
    expect(final.production_design.patches).toHaveLength(1);

    const body = "Verify the body comes from the saved proposal.";
    const missing = { type: "add_review", kind: "editorial", resource: "canvas-node:" + randomUUID(),
      body, start: null, end: null, locale: null, profile_id: null } as const;
    await expect(peer.apply(final, missing)).rejects.toThrow();
    expect(await peer.project(initial.id)).toEqual(final);
    await button(page, "Return to editor").click();
    await button(page, "Agent").click();
    await page.locator(".assistant-edit-scope > summary").press("Enter");
    await page.getByRole("combobox", { name: "Editing scope", exact: true }).selectOption("object:" + target.id);
    await page.getByRole("combobox", { name: "Editing scope", exact: true }).press("Escape");
    await button(page, "Review comments").click();
    await page.getByLabel("Review comment", { exact: true }).fill(body);
    const commentRevision = final.revision;
    await button(page, "Add anchored review").click();
    await expect(page.locator("[data-review-id]").filter({ hasText: body })).toBeVisible();
    final = await service.project(initial.id);
    expect(final.reviews.at(-1)).toMatchObject({
      body, anchor: { resource: "canvas-node:" + target.id, branch_id: initial.active_branch, revision: commentRevision },
    });
    await page.locator("[data-review-id]").filter({ hasText: body })
      .getByRole("button", { name: "Open object " + target.name, exact: true }).press("Enter");
    const layer = page.getByRole("complementary", { name: "Canvas object tree", exact: true })
      .getByRole("button", { name: target.name, exact: true });
    await expect(layer).toHaveAttribute("aria-pressed", "true");
    await expect(layer).toBeFocused();
    await expect(layer).toBeInViewport();
    expect(await service.project(initial.id)).toEqual(final);
    expect(await peer.reopen(initial.id)).toEqual(final);
  } finally {
    await evidence(testInfo, peer ? [service, peer] : [service], final, [() => page.close()]);
  }
});
