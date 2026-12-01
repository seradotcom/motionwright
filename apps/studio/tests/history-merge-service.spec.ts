import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { CanvasNode, Change, Project } from "../src/types";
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
    desktopInvokeFixture: true, seedFixture: false,
  });
  const evidence: Record<string, unknown> = {};
  const failures: unknown[] = [];
  let final: Project | undefined;
  let peer: ScopedChangeService | undefined;
  let destination: ScopedChangeService | undefined;

  try {
    const intent = { request_id: randomUUID(), title: "Editorial history with a portable original" };
    const creation = await service.invoke<{ token: string }>("issue_project_creation_grant", { request: intent });
    let seed = (await service.invoke<{ project: Project }>("create_project", {
      request: { intent, effect_grant: creation.token },
    })).project;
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

    const childEdit = await service.apply(candidateHead, {
      type: "update_scene_objective", scene_id: opening.id, objective: "Explain the alternate opening",
    });
    final = childEdit;
    // Retain a real editorial export from the child head before returning to main.
    const originalPath = info.outputPath("historical-branch.otio");
    const delivery = await service.grant("deliver_local", childEdit, originalPath);
    const output = await service.invoke<{ scene_count: number; loss_report: string[] }>("export_otio", { request: {
      project_id: childEdit.id, generation: childEdit.generation, revision: childEdit.revision,
      effect_grant: delivery.token, path: originalPath,
    } });
    expect(output.scene_count).toBe(childEdit.scenes.length);
    const original = await readFile(originalPath);
    const digest = createHash("sha256").update(original).digest("hex");
    const cut = JSON.parse(original.toString("utf8"));
    expect(cut.metadata.motionwright).toMatchObject({
      project_id: childEdit.id, generation: childEdit.generation, revision: childEdit.revision,
      export_profile: "conservative-cut-v1",
    });
    const originalClips = cut.tracks.children[0].children;
    expect(originalClips.map((clip: { metadata: { motionwright: { scene_id: string } } }) =>
      clip.metadata.motionwright.scene_id)).toEqual(childEdit.scenes.map(scene => scene.id));
    expect(originalClips[0].metadata.motionwright.objective).toBe("Explain the alternate opening");
    expect(originalClips[1].metadata.motionwright.objective).toBe("Original intent");
    const child = await service.importAsset(childEdit, originalPath, "Historical child cut", "application/json");
    final = child;
    const asset = child.assets.find(item => item.content_sha256 === digest);
    expect(asset).toBeDefined();
    const assetId = asset!.id;
    const blobPath = ["blobs", "sha256", digest.slice(0, 2), digest];
    evidence.historicalCut = { source: cut.metadata.motionwright, branchId: candidate.id, assetId, digest,
      bytes: original.length, loss: output.loss_report };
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
    const checkedOutMain = await service.apply(childTiming, { type: "checkout_branch", branch_id: main.id });
    final = checkedOutMain;
    const authoredNode: CanvasNode = {
      id: randomUUID(), kind: "text", name: "Editable ending title", text: "Original ending", parent_id: null,
      x: 60, y: 120, width: 580, height: 72, rotation_deg: 0, opacity: 1, z_index: 0, coordinate_space: "project_pixels",
      style: { fill: null, stroke: null, stroke_width: 0, font_family: null, font_size: null,
        font_weight: null, line_height: null, blend_mode: "normal" },
      keyframes: [], relations: [], property_locks: [],
    };
    const placed = await service.apply(checkedOutMain, {
      type: "add_canvas_node", scene_id: conclusion.id, node: authoredNode,
    });
    final = placed;
    const beforePeer = await service.apply(placed, { type: "apply_creative_patch", patch: {
      scene_id: conclusion.id, base_revision: placed.revision, rationale: "Alternative ending title",
      edits: [{ kind: "text", node_id: authoredNode.id, text: "Edited ending" }],
    } });
    final = beforePeer;
    const patch = beforePeer.production_design?.patches?.at(-1);
    if (!patch) throw new Error("The authored edit has no saved patch record.");
    expect(patch.after[0].text).toBe("Edited ending");
    const undo: Change = { type: "undo_creative_patch", patch_id: patch.id };
    const undoId = randomUUID();
    const priorGrant = await service.grant("project_edit", beforePeer, undoId);
    const expectUndoRefused = async (owner: ScopedChangeService, stamp: Project, requestId: string, token: string,
      expected: RegExp) => {
      const reply = await owner.rawRequest({ command: "apply_change", args: { request: {
        project_id: stamp.id, generation: stamp.generation, revision: stamp.revision,
        request_id: requestId, effect_grant: token, change: undo,
      } } });
      expect(reply.ok).toBe(false);
      if (reply.ok) throw new Error("The incompatible undo was committed.");
      const denial = JSON.stringify(reply.error);
      expect(denial).toMatch(expected);
      return denial;
    };
    await page.reload();
    await openChanges(page, beforePeer.revision);

    peer = await service.peer();
    const peerChange = { type: "set_scene_duration", scene_id: opening.id, duration: { num: "7", den: "1" } } as const;
    const timed = await peer.apply(beforePeer, peerChange);
    final = timed;
    const peerText = {
      type: "update_canvas_text", scene_id: conclusion.id, node_id: authoredNode.id, text: "Concurrent ending",
    } as const;
    const current = await peer.apply(timed, peerText);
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
    expect(tail.map(event => event.change)).toEqual([peerChange, peerText]);
    evidence.timing = { childTiming, beforePeer, current, staleRefusal, semanticRefusal, tail };

    const staleUndo = await expectUndoRefused(service, beforePeer, undoId, priorGrant.token, /scope is stale/i);
    const rebasedUndo = await expectUndoRefused(service, current, undoId, priorGrant.token, /grant is missing, expired, or outside/i);
    const currentUndoId = randomUUID();
    const currentGrant = await service.grant("project_edit", current, currentUndoId);
    const conflictUndo = await expectUndoRefused(service, current, currentUndoId, currentGrant.token,
      /component override conflict at .*text/i);
    expect(await service.project(current.id)).toEqual(current);
    expect(await service.history(current.id, beforePeer.revision)).toEqual(tail);
    evidence.undo = { staleUndo, rebasedUndo, conflictUndo, reviewedPatch: patch.id };

    const bundle = info.outputPath("history-original-bundle");
    await service.exportBundle(current, bundle);
    const oldUndoId = randomUUID();
    const oldAuthority = await service.grant("project_edit", current, oldUndoId);
    destination = await ScopedChangeService.create({
      databasePath: info.outputPath("restored-store", "studio.sqlite3"),
      seedFixture: false, desktopInvokeFixture: true,
    });
    const plan = await destination.inspectBundle(bundle);
    expect(plan).toMatchObject({ project_id: current.id, source_generation: current.generation,
      revision: String(current.revision), rotates_generation: true, blob_count: 1 });
    expect(await readFile(join(bundle, ...blobPath))).toEqual(original);
    const restored = await destination.importBundle(bundle, plan.fingerprint);
    expect(restored.generation).not.toBe(current.generation);
    expect(restored).toEqual({ ...current, generation: restored.generation, updated_at: restored.updated_at });
    const originalHistory = await service.history(current.id, 0);
    expect(await destination.history(restored.id, 0)).toEqual(originalHistory);
    const oldGeneration = await expectUndoRefused(destination, current, oldUndoId, oldAuthority.token, /scope is stale/i);
    const oldToken = await expectUndoRefused(destination, restored, oldUndoId, oldAuthority.token, /grant is missing, expired, or outside/i);
    expect(await destination.project(restored.id)).toEqual(restored);
    expect(await destination.history(restored.id, 0)).toEqual(originalHistory);
    await destination.close();
    await destination.start();
    expect(await destination.project(restored.id)).toEqual(restored);
    const restoredBundle = info.outputPath("history-restored-bundle");
    await destination.exportBundle(restored, restoredBundle);
    expect(await readFile(join(restoredBundle, ...blobPath))).toEqual(original);
    const resumed = await destination.apply(restored, { type: "update_scene_objective", scene_id: conclusion.id,
      objective: "Continue editing on the restored generation" });
    expect(resumed.generation).toBe(restored.generation);
    expect(resumed.revision).toBe(restored.revision + 1);
    expect(resumed.assets).toEqual(restored.assets);
    expect(resumed.merges).toEqual(restored.merges);
    const restoredTail = await destination.history(restored.id, restored.revision);
    expect(restoredTail.map(event => event.change)).toEqual([{
      type: "update_scene_objective", scene_id: conclusion.id, objective: "Continue editing on the restored generation",
    }]);
    evidence.restore = { plan, restored, oldGeneration, oldToken, retainedHistory: originalHistory,
      originalCutSha256: digest, newGenerationRevision: resumed.revision };
    await destination.close();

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
    try { await destination?.close(); } catch (error) { failures.push(error); }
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
      scope: "History, undo refusal and portable restoration in StudioService and SQLite",
      observations: evidence, failures: failures.map(error => String(error)),
      native: "NOT_RUN", product_acceptance: "NOT_RUN",
    }, null, 2), { flag: "wx" });
    await info.attach("history-merge-evidence", { path, contentType: "application/json" });
    await info.attach("closed-store-outcomes", { path: info.outputPath("closed-store-outcomes.json"), contentType: "application/json" });
  }
  if (failures.length) throw new AggregateError(failures, "History merge or closed-store evidence failed");
});
