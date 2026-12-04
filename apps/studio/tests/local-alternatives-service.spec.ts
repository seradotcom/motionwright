import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Project } from "../src/types";
import { ScopedChangeService } from "./support/scopedChangeService";

test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN, "Requires the source-built StudioService.");
test.setTimeout(120_000);

test("saves one bounded local story round and reopens an exact selected strategy", async ({ page }, info) => {
  const service = await ScopedChangeService.create({
    databasePath: info.outputPath("service", "studio.sqlite3"), desktopInvokeFixture: true,
  });
  let saved: Project | undefined;
  try {
    saved = (await service.fixtureBootstrap()).project;
    for (const lock of saved.locks)
      saved = await service.apply(saved, { type: "remove_lock", lock_id: lock.id });
    for (const name of ["Owned context", "Owned demonstration", "Unchanged bridge", "Decision point"])
      saved = await service.apply(saved, { type: "add_scene", name, objective: name, duration_seconds: 4 });
    const [context, evidence, , focus] = saved.scenes.slice(-4);
    const beat = {
      id: randomUUID(), label: "Decisive insight", objective: "Explain why the earlier observation matters",
      start: { num: "0", den: "1" }, duration: { num: "2", den: "1" },
    };
    saved = await service.apply(saved, { type: "upsert_scene_beat", scene_id: focus.id, beat });
    saved = await service.apply(saved, {
      type: "set_lock", resource: "scene:" + focus.id, kind: "timing", note: "Keep the decisive scene in its authored slot",
    });
    const locked = saved;
    await service.attachFixturePage(page, locked.id);
    await page.goto("/");
    const round = page.getByRole("region", { name: "Local story exploration" });
    const generate = round.getByRole("button", { name: "Generate and save one round", exact: true });
    async function prepare() {
      await page.locator(".tree-row").filter({ has: page.getByText(focus.name, { exact: true }) }).click();
      await page.getByRole("button", { name: "Alternatives", exact: true }).click();
      const open = round.getByRole("button", { name: "Prepare a local round", exact: true });
      await expect(generate).toHaveCount(0);
      await expect(open).toBeVisible();
      await open.click();
      await round.getByLabel("Decisive beat", { exact: true }).selectOption(beat.id);
      await round.getByLabel("Context scene", { exact: true }).selectOption(context.id);
      await expect(generate).toBeDisabled();
      await round.getByLabel("Evidence scene", { exact: true }).selectOption(evidence.id);
      await round.getByLabel("Candidate limit", { exact: true }).selectOption("2");
    }
    const writes = () => service.transcript.filter(entry => entry.direction === "request"
      && "command" in entry.payload && ["issue_effect_grant", "apply_change"].includes(entry.payload.command)).length;
    await prepare();
    const lockedWrites = writes();
    await generate.click();
    await expect(round.getByRole("alert")).toContainText("resource is locked");
    await expect(generate).toHaveCount(0);
    expect(writes()).toBe(lockedWrites);
    expect(await service.project(locked.id)).toEqual(locked);

    const lock = locked.locks.find(item => item.resource === "scene:" + focus.id && item.kind === "timing")!;
    saved = await service.apply(locked, { type: "remove_lock", lock_id: lock.id });
    saved = await service.apply(saved, {
      type: "set_lock", resource: "project:" + saved.id, kind: "content", note: "Protect recorded creative decisions",
    });
    await page.reload();
    await prepare();
    await generate.click();
    await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + (saved.revision + 1));
    saved = await service.project(saved.id);
    const blockedWrites = writes();
    const blockedReason = page.getByRole("region", { name: "Private story decision" });
    await blockedReason.getByText("Select with a private reason", { exact: true }).click();
    await blockedReason.getByLabel("Story strategy", { exact: true }).selectOption(saved.proposal_sets.at(-1)!.proposals[0].id);
    await blockedReason.getByLabel("Decision author", { exact: true }).fill("Fixture editor");
    await blockedReason.getByLabel("Reason for the choice", { exact: true }).fill("Protect the written decision.");
    await expect(blockedReason.getByRole("status")).toHaveText("The project content lock protects private decisions.");
    await expect(blockedReason.getByRole("button", { name: "Save reason and select", exact: true })).toBeDisabled();
    expect(await page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith("motionwright.story-choice/1/")))).toEqual([]);
    expect(writes()).toBe(blockedWrites);
    expect(await service.project(saved.id)).toEqual(saved);
    const projectResource = "project:" + saved.id;
    const decisionLock = saved.locks.find(item => item.resource === projectResource && item.kind === "content")!;
    saved = await service.apply(saved, { type: "remove_lock", lock_id: decisionLock.id });
    const before = saved;
    await page.reload();
    await prepare();
    expect(await service.project(before.id)).toEqual(before);
    const readRoundMarkers = () => page.evaluate(() => Object.keys(localStorage)
      .filter(key => key.startsWith("motionwright.local-proposal-round/1/"))
      .map(key => JSON.parse(localStorage.getItem(key)!)));
    const beforeOffer = writes();
    const offerInvoke = service.invoke.bind(service);
    let originalOffers = 0;
    service.invoke = async <T = unknown>(command: string, args: Record<string, unknown> = {}) => {
      const reply = await offerInvoke<T>(command, args);
      if (command === "apply_change" &&
        (args.request as { change?: { type?: string } } | undefined)?.change?.type === "add_proposal_set") {
        originalOffers++;
        throw new Error("Synthetic lost offer acknowledgement");
      }
      return reply;
    };
    try {
      await generate.click();
      await expect(round.getByRole("alert")).toContainText("Synthetic lost offer acknowledgement");
      expect(originalOffers).toBe(1);
    } finally {
      service.invoke = offerInvoke;
    }
    saved = await service.project(before.id);
    expect(saved.revision).toBe(before.revision + 1);
    expect(writes()).toBe(beforeOffer + 2);
    await expect(round.getByRole("button", { name: "Prepare a local round", exact: true })).toHaveCount(0);
    await expect(round).toContainText("Original round outcome is unconfirmed");
    expect(await readRoundMarkers()).toEqual([{
      baseRevision: before.revision,
      setId: saved.proposal_sets.at(-1)!.id,
      digest: expect.stringMatching(/^[0-9a-f]{64}$/),
    }]);
    await service.close();
    await service.start();
    await page.reload();
    await page.locator(".tree-row").filter({ has: page.getByText(focus.name, { exact: true }) }).click();
    await page.getByRole("button", { name: "Alternatives", exact: true }).click();
    await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + saved.revision);
    await expect(round).toContainText("Recovered the original saved round");
    await expect(round).toContainText("2 of 2 candidate slots used");
    expect(await readRoundMarkers()).toEqual([]);
    await expect(generate).toHaveCount(0);
    await expect(round.getByRole("button", { name: "Prepare a local round", exact: true })).toBeVisible();
    expect(await service.project(before.id)).toEqual(saved);
    expect(writes()).toBe(beforeOffer + 2);
    const set = saved.proposal_sets.at(-1)!;
    expect(set.selected).toBeNull();
    expect(set.base_revision).toBe(before.revision);
    expect(set.story_order_source).toEqual({
      scene_id: focus.id, beat_id: beat.id, context_scene_id: context.id, evidence_scene_id: evidence.id,
    });
    expect(set.search_budget).toEqual({ candidates: 2, model_calls: 0, max_tokens: 0 });
    const sourceOrder = before.scenes.map(scene => scene.id);
    const otherScenes = sourceOrder.filter(id => id !== focus.id);
    const first = [...otherScenes], second = [...otherScenes];
    first.splice(first.indexOf(context.id), 0, focus.id);
    second.splice(second.indexOf(evidence.id), 0, focus.id);
    expect(set.proposals.map(proposal => proposal.edits)).toEqual([
      [{ kind: "scene_order", scene_ids: first }], [{ kind: "scene_order", scene_ids: second }],
    ]);
    expect(set.proposals.every(proposal => proposal.rationale.includes(beat.label))).toBe(true);
    expect(saved.scenes).toEqual(before.scenes);
    expect(saved.audio).toEqual(before.audio);
    expect(saved.model_invocations).toEqual(before.model_invocations);
    const candidate = page.locator("article.stored-alternative").filter({
      has: page.getByRole("heading", { name: set.proposals[1].title, exact: true }),
    });
    await expect(candidate).toContainText("Owned context → Decision point → Owned demonstration");
    const reason = page.getByRole("region", { name: "Private story decision" });
    const privateRationale = "Show the reasoned finding only after the context introduces its question.";
    const privateRejection = "The finding first would hide the original context.";
    await reason.getByText("Select with a private reason", { exact: true }).click();
    await reason.getByLabel("Story strategy", { exact: true }).selectOption(set.proposals[1].id);
    await reason.getByLabel("Decision author", { exact: true }).fill("Fixture editor");
    await reason.getByLabel("Reason for the choice", { exact: true }).fill(privateRationale);
    await reason.getByLabel("Reason to reject " + set.proposals[0].title, { exact: true }).fill(privateRejection);
    await reason.getByRole("button", { name: "Save reason and select", exact: true }).click();
    await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + (before.revision + 2));
    saved = await service.project(before.id);
    expect(saved.proposal_sets.at(-1)?.selected).toBe(set.proposals[1].id);
    expect(JSON.stringify(saved.proposal_sets)).not.toContain(privateRationale);
    expect(JSON.stringify(saved.proposal_sets)).not.toContain(privateRejection);
    const choiceMarkers = await page.evaluate(() => Object.keys(sessionStorage)
      .filter(key => key.startsWith("motionwright.story-choice/1/"))
      .map(key => sessionStorage.getItem(key)));
    expect(choiceMarkers).toHaveLength(1);
    expect(JSON.stringify(choiceMarkers)).not.toContain(privateRationale);
    expect(JSON.stringify(choiceMarkers)).not.toContain(privateRejection);
    expect(saved.production_design?.project_decisions?.at(-1)).toMatchObject({
      scene_id: focus.id, author: "Fixture editor", rationale: privateRationale,
      story_order_choice: { proposal_set_id: set.id, proposal_id: set.proposals[1].id,
        source_revision: before.revision + 1, rejected: [{ proposal_id: set.proposals[0].id, rationale: privateRejection }] },
    });
    expect(saved.scenes).toEqual(before.scenes);
    expect(saved.audio).toEqual(before.audio);
    expect((await service.history(before.id, before.revision)).map(event => event.change.type))
      .toEqual(["add_proposal_set", "select_story_order_with_reason"]);

    await service.close();
    await service.start();
    await page.reload();
    await page.getByRole("button", { name: "Alternatives", exact: true }).click();
    await expect(candidate).toContainText("Selected");
    await expect(reason).toContainText(privateRationale);
    await expect(reason).toContainText(privateRejection);
    await expect(generate).toHaveCount(0);
    expect(await service.project(before.id)).toEqual(saved);
    const selected = saved;
    const branchPanel = page.getByRole("region", { name: "Selected story branch" });
    await branchPanel.getByLabel("Story branch name", { exact: true }).fill("Finding between context and evidence");
    const originalInvoke = service.invoke.bind(service);
    let originalBranchRequest = 0;
    service.invoke = async <T = unknown>(command: string, args: Record<string, unknown> = {}) => {
      const reply = await originalInvoke<T>(command, args);
      if (command === "apply_change" &&
        (args.request as { change?: { type?: string } } | undefined)?.change?.type === "materialize_story_order") {
        originalBranchRequest++;
        throw new Error("Synthetic lost branch acknowledgement");
      }
      return reply;
    };
    try {
      await branchPanel.getByRole("button", { name: "Create inactive story branch", exact: true }).click();
      await expect(branchPanel.getByRole("alert")).toContainText("Synthetic lost branch acknowledgement");
      await expect(branchPanel).toContainText("branch outcome is unconfirmed");
      await expect(branchPanel.getByRole("button", { name: "Create inactive story branch", exact: true })).toHaveCount(0);
      expect(originalBranchRequest).toBe(1);
    } finally {
      service.invoke = originalInvoke;
    }
    saved = await service.project(before.id);
    const delivered = saved;
    expect(delivered.revision).toBe(selected.revision + 1);
    expect(delivered.active_branch).toBe(selected.active_branch);
    expect(delivered.scenes).toEqual(selected.scenes);
    expect(delivered.audio).toEqual(selected.audio);
    expect(delivered.reviews).toEqual(selected.reviews);
    const branch = delivered.branches.find(item => item.name === "Finding between context and evidence")!;
    expect(branch).toMatchObject({ parent_branch: selected.active_branch, base_revision: selected.revision, head_revision: delivered.revision });
    const workspace = delivered.branch_workspaces.find(item => item.branch_id === branch.id)!;
    expect(workspace.current_state.scenes.map(scene => scene.id)).toEqual(second);
    expect(workspace.current_state.audio).toEqual(selected.audio);
    expect((await service.history(before.id, selected.revision)).map(event => event.change.type)).toEqual(["materialize_story_order"]);
    const afterLostResponse = writes();
    await service.close();
    await service.start();
    await page.reload();
    await page.getByRole("button", { name: "Alternatives", exact: true }).click();
    await expect(branchPanel).toContainText("Saved inactive branch Finding between context and evidence");
    expect(writes()).toBe(afterLostResponse);
    expect(await service.project(before.id)).toEqual(delivered);
    await page.getByRole("button", { name: "Review", exact: true }).click();
    const compare = page.getByRole("region", { name: "Creative alternatives evidence" });
    await compare.getByLabel("Creative alternative branch", { exact: true }).selectOption(branch.id);
    await expect(compare.getByLabel("Source alternative differences")).toContainText("scene timing");
    expect(writes()).toBe(afterLostResponse);

    saved = await service.apply(delivered, {
      type: "add_scene", name: "A later scene", objective: "Continue the active story", duration_seconds: 4,
    });
    expect(saved.scenes.at(-1)?.name).toBe("A later scene");
    expect(saved.proposal_sets).toEqual(delivered.proposal_sets);
    expect(saved.active_branch).toBe(delivered.active_branch);
  } finally {
    await service.finalizeClosedStore(info.outputPath("closed-store"), saved, [], [() => page.close()]);
  }
});
