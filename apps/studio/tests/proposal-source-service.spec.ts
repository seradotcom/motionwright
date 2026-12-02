import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import type { Project, ProposalSet } from "../src/types";
import { ScopedChangeService } from "./support/scopedChangeService";

test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN, "The real source-built StudioService is required.");
test.setTimeout(120_000);

const sceneName = "Source-bound alternatives scene";
const choices = ["Start with the finding", "Start with its evidence"];

async function openAlternatives(page: Page, revision: number) {
  await expect(page.locator(".revision-chip").first()).toHaveText("r" + revision);
  await page.locator(".tree-row").filter({ has: page.getByText(sceneName, { exact: true }) }).click();
  await page.getByRole("button", { name: "Alternatives", exact: true }).click();
  for (const title of choices) await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
}

test("a saved scene edit rejects the exact stale proposal without choosing a replacement", async ({ page }, info) => {
  const service = await ScopedChangeService.create({
    databasePath: info.outputPath("source-store", "studio.sqlite3"),
    desktopInvokeFixture: true,
  });
  const evidence: Record<string, unknown> = {};
  const failures: unknown[] = [];
  let peer: ScopedChangeService | undefined;
  let final: Project | undefined;

  try {
    let project = (await service.fixtureBootstrap()).project;
    final = project;
    for (const lock of project.locks) {
      project = await service.apply(project, { type: "remove_lock", lock_id: lock.id });
      final = project;
    }
    project = await service.apply(project, {
      type: "add_scene", name: sceneName, duration_seconds: 4, objective: "Show the original conclusion",
    });
    final = project;
    const scenes = project.scenes.filter(scene => scene.name === sceneName);
    expect(scenes).toHaveLength(1);
    const scene = scenes[0];
    const proposalSet: ProposalSet = {
      id: randomUUID(), base_revision: project.revision,
      scope: { kind: "scene", scene_id: scene.id },
      search_budget: { candidates: 2, model_calls: 0, max_tokens: 0 },
      proposals: choices.map(title => ({
        id: randomUUID(), title, rationale: "A different ordering for the same authored source",
        structure: [title],
        edits: [{ kind: "scene_objective", scene_id: scene.id, objective: title }],
      })),
      selected: null,
    };
    // Arrange first-party choices through the canonical mutation API; no model call.
    const offered = await service.apply(project, { type: "add_proposal_set", proposal_set: proposalSet });
    final = offered;
    expect(offered.proposal_sets.find(item => item.id === proposalSet.id)).toEqual(proposalSet);
    evidence.offered = offered;

    await service.attachFixturePage(page, offered.id);
    await page.goto("/");
    await openAlternatives(page, offered.revision);
    const select = (title: string) => page.locator("article.stored-alternative")
      .filter({ has: page.getByRole("heading", { name: title, exact: true }) })
      .getByRole("button", { name: "Select for review", exact: true });
    for (const title of choices) await expect(select(title)).toBeEnabled();

    peer = await service.peer();
    const change = {
      type: "update_scene_objective", scene_id: scene.id, objective: "Show the separately edited conclusion",
    } as const;
    const edited = await peer.apply(offered, change);
    final = edited;
    expect(edited.generation).toBe(offered.generation);
    expect(edited.revision).toBe(offered.revision + 1);
    expect(edited.scenes.find(item => item.id === scene.id)?.objective).toBe(change.objective);
    expect(edited.proposal_sets).toEqual(offered.proposal_sets);
    evidence.edited = edited;

    // The old tab still displays the proposal from before the peer edit.
    await expect(page.locator(".revision-chip").first()).toHaveText("r" + offered.revision);
    await select(choices[0]).click();
    const conflict = page.locator(".error-banner");
    await expect(conflict).toContainText(/revision|stale|conflict|changed/i);
    evidence.staleTabRefusal = await conflict.innerText();
    expect(await service.project(edited.id)).toEqual(edited);

    // A current CAS stamp cannot make that old proposal valid on another path.
    const requestId = randomUUID();
    const grant = await service.grant("project_edit", edited, requestId);
    const refusal = await service.rawRequest({ command: "apply_change", args: { request: {
      project_id: edited.id, generation: edited.generation, revision: edited.revision,
      effect_grant: grant.token, request_id: requestId,
      change: { type: "select_proposal", proposal_set_id: proposalSet.id, proposal_id: proposalSet.proposals[0].id },
    } } });
    expect(refusal.ok).toBe(false);
    if (refusal.ok) throw new Error("The current project stamp admitted a stale proposal.");
    expect(JSON.stringify(refusal.error)).toMatch(/proposal set is stale/i);
    evidence.currentStampRefusal = refusal.error;
    expect(await service.project(edited.id)).toEqual(edited);
    const events = await service.history(edited.id, offered.revision);
    expect(events).toHaveLength(1);
    expect(events[0].change).toEqual(change);
    evidence.events = events;

    await peer.close();
    await service.close();
    await service.start();
    await page.reload();
    await openAlternatives(page, edited.revision);
    await expect(page.getByText("STALE SET", { exact: true })).toBeVisible();
    for (const title of choices) await expect(select(title)).toBeDisabled();
    const reopened = await service.project(edited.id);
    expect(reopened).toEqual(edited);
    expect(reopened.proposal_sets.find(item => item.id === proposalSet.id)?.selected).toBeNull();
    evidence.reopened = reopened;
    await page.screenshot({ path: info.outputPath("stale-proposal-after-reopen.png"), fullPage: true });
  } catch (error) {
    failures.push(error);
  } finally {
    try {
      const closed = await service.finalizeClosedStore(info.outputPath("closed-store"), final,
        peer ? [peer] : [], [() => page.close()]);
      evidence.oracle = closed.oracle;
    } catch (error) {
      failures.push(error);
    }
    await writeFile(info.outputPath("proposal-source-evidence.json"), JSON.stringify({
      scope: "Actual Studio and StudioService with synthetic first-party proposals and SQLite",
      observations: evidence, failures: failures.map(error => String(error)),
      native: "NOT_RUN", product_acceptance: "NOT_RUN",
    }, null, 2), { flag: "wx" });
    await info.attach("proposal-source-evidence", { path: info.outputPath("proposal-source-evidence.json"),
      contentType: "application/json" });
    await info.attach("closed-store-outcomes", { path: info.outputPath("closed-store-outcomes.json"),
      contentType: "application/json" });
  }
  if (failures.length) throw new AggregateError(failures, "Proposal scenario or closed-store evidence failed");
});

test("saved beat strategies are selectable from the owning scene and survive SQLite reopen", async ({ page }, info) => {
  const service = await ScopedChangeService.create({
    databasePath: info.outputPath("beat-store", "studio.sqlite3"),
    desktopInvokeFixture: true,
  });
  const failures: unknown[] = [];
  let final: Project | undefined;
  try {
    let project = (await service.fixtureBootstrap()).project;
    final = project;
    for (const lock of project.locks) {
      project = await service.apply(project, { type: "remove_lock", lock_id: lock.id });
      final = project;
    }
    const otherScene = project.scenes[0].name;
    const name = "Propagation strategy";
    project = await service.apply(project, {
      type: "add_scene", name, duration_seconds: 4, objective: "Communicate how the change propagates",
    });
    final = project;
    const scene = project.scenes.find(item => item.name === name)!;
    const beat = {
      id: randomUUID(), label: "Propagation beat", objective: "Explain causal propagation without rewriting the voice",
      start: { num: "0", den: "1" }, duration: { num: "3", den: "1" },
    };
    project = await service.apply(project, { type: "upsert_scene_beat", scene_id: scene.id, beat });
    final = project;
    const sceneProposal: ProposalSet = {
      id: randomUUID(), base_revision: project.revision, scope: { kind: "scene", scene_id: scene.id },
      search_budget: { candidates: 2, model_calls: 0, max_tokens: 0 },
      proposals: ["Scene-level comparison", "Scene-level counterexample"].map(title => ({
        id: randomUUID(), title, rationale: "Show a broader structural alternative",
        structure: [title], edits: [{ kind: "scene_objective", scene_id: scene.id, objective: title }],
      })),
      selected: null,
    };
    project = await service.apply(project, { type: "add_proposal_set", proposal_set: sceneProposal });
    final = project;
    const strategies = [
      { title: "Follow a branching tree", structure: ["Show the root", "Follow a split", "Trace downstream branches"] },
      { title: "Compare moving wavefronts", structure: ["Locate the boundary", "Compare two arrivals"] },
    ];
    const beatProposal: ProposalSet = {
      id: randomUUID(), base_revision: project.revision, scope: { kind: "selection", resource_refs: ["beat:" + beat.id] },
      search_budget: { candidates: 2, model_calls: 0, max_tokens: 0 },
      proposals: strategies.map(strategy => ({ ...strategy, id: randomUUID(),
        rationale: "A distinct representation of the existing propagation objective",
        edits: [{ kind: "beat_rewrite", beat_id: beat.id, objective: strategy.title }],
      })),
      selected: null,
    };
    const offered = await service.apply(project, { type: "add_proposal_set", proposal_set: beatProposal });
    final = offered;
    expect(offered.proposal_sets.at(-1)).toEqual(beatProposal);
    await service.attachFixturePage(page, offered.id);
    await page.goto("/");
    const selectScene = (title: string) => page.locator(".tree-row")
      .filter({ has: page.getByText(title, { exact: true }) }).click();
    await selectScene(name);
    await page.getByRole("button", { name: "Alternatives", exact: true }).click();
    for (const { title } of strategies) await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    expect(await service.project(offered.id)).toEqual(offered);

    await selectScene(otherScene);
    await expect(page.getByRole("heading", { name: strategies[0].title, exact: true })).toHaveCount(0);
    await selectScene(name);
    const sets = page.getByRole("combobox", { name: "Saved proposal set", exact: true });
    await sets.selectOption(sceneProposal.id);
    await expect(page.getByRole("heading", { name: "Scene-level comparison", exact: true })).toBeVisible();
    await expect(page.getByText("STALE SET", { exact: true })).toBeVisible();
    await sets.selectOption(beatProposal.id);
    const option = page.locator("article.stored-alternative")
      .filter({ has: page.getByRole("heading", { name: strategies[0].title, exact: true }) });
    await option.getByRole("button", { name: "Select for review", exact: true }).click();
    await expect(option.getByRole("button", { name: "Selected", exact: true })).toBeVisible();
    const saved = await service.project(offered.id);
    final = saved;
    expect(saved.revision).toBe(offered.revision + 1);
    expect(saved.scenes).toEqual(offered.scenes);
    expect(saved.audio).toEqual(offered.audio);
    expect(saved.model_invocations).toEqual(offered.model_invocations);
    expect(saved.proposal_sets.find(set => set.id === sceneProposal.id)).toEqual(sceneProposal);
    expect(saved.proposal_sets.find(set => set.id === beatProposal.id)?.selected).toBe(beatProposal.proposals[0].id);
    expect((await service.history(saved.id, offered.revision)).map(event => event.change)).toEqual([{
      type: "select_proposal", proposal_set_id: beatProposal.id, proposal_id: beatProposal.proposals[0].id,
    }]);

    await service.close();
    await service.start();
    await page.reload();
    await page.getByRole("button", { name: "Alternatives", exact: true }).click();
    await selectScene(name);
    await expect(option.getByRole("button", { name: "Selected", exact: true })).toBeVisible();
    expect(await service.project(saved.id)).toEqual(saved);
  } catch (error) {
    failures.push(error);
  } finally {
    try {
      await service.finalizeClosedStore(info.outputPath("closed-beat-store"), final, [], [() => page.close()]);
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) throw new AggregateError(failures, "Beat proposals or closed-store evidence failed");
});

test("project-wide structural alternatives remain selectable from any scene and survive reopening", async ({ page }, info) => {
  const service = await ScopedChangeService.create({
    databasePath: info.outputPath("project-scope-store", "studio.sqlite3"),
    desktopInvokeFixture: true,
  });
  const failures: unknown[] = [];
  let final: Project | undefined;
  try {
    const { project } = await service.fixtureBootstrap();
    final = project;
    const sceneIds = project.scenes.map(scene => scene.id);
    expect(sceneIds.length).toBeGreaterThan(1);
    const titles = ["Build the case in source order", "Lead with the last contrast"];
    const proposalSet: ProposalSet = {
      id: randomUUID(), base_revision: project.revision,
      scope: { kind: "project" },
      search_budget: { candidates: 2, model_calls: 0, max_tokens: 0 },
      proposals: [sceneIds, [...sceneIds].reverse()].map((order, index) => ({
        id: randomUUID(), title: titles[index], rationale: "Consider another sequence for the whole project",
        structure: [titles[index]], edits: [{ kind: "scene_order", scene_ids: order }],
      })),
      selected: null,
    };
    const offered = await service.apply(project, { type: "add_proposal_set", proposal_set: proposalSet });
    final = offered;
    await service.attachFixturePage(page, offered.id);
    await page.goto("/");
    const openScene = (name: string) => page.locator(".tree-row")
      .filter({ has: page.getByText(name, { exact: true }) }).click();
    await openScene(project.scenes[0].name);
    await page.getByRole("button", { name: "Alternatives", exact: true }).click();
    await expect(page.getByText("Scope · Project", { exact: true })).toBeVisible();
    const candidate = page.locator("article.stored-alternative")
      .filter({ has: page.getByRole("heading", { name: titles[1], exact: true }) });
    await expect(candidate).toBeVisible();
    await openScene(project.scenes[1].name);
    await expect(candidate).toBeVisible();
    const candidateId = proposalSet.proposals[1].id;
    await candidate.getByRole("button", { name: "Select for review", exact: true }).click();
    await expect(candidate.getByRole("button", { name: "Selected", exact: true })).toBeVisible();

    const saved = await service.project(offered.id);
    final = saved;
    expect(saved.revision).toBe(offered.revision + 1);
    expect(saved.scenes).toEqual(offered.scenes);
    expect(saved.audio).toEqual(offered.audio);
    expect(saved.model_invocations).toEqual(offered.model_invocations);
    expect(saved.proposal_sets.find(set => set.id === proposalSet.id)).toEqual({ ...proposalSet, selected: candidateId });
    expect((await service.history(saved.id, offered.revision)).map(event => event.change)).toEqual([{
      type: "select_proposal", proposal_set_id: proposalSet.id, proposal_id: candidateId,
    }]);

    await service.close();
    await service.start();
    await page.reload();
    await page.getByRole("button", { name: "Alternatives", exact: true }).click();
    await expect(candidate.getByRole("button", { name: "Selected", exact: true })).toBeVisible();
    expect(await service.project(saved.id)).toEqual(saved);
  } catch (error) {
    failures.push(error);
  } finally {
    try {
      await service.finalizeClosedStore(info.outputPath("closed-project-scope-store"), final, [], [() => page.close()]);
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) throw new AggregateError(failures, "Project proposals or closed-store evidence failed");
});
