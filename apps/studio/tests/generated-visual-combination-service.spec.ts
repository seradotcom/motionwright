import { createHash, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { planContentDigest, type ProductionPlan } from "../src/creativeProduction";
import { seconds, type Project } from "../src/types";
import { ScopedChangeService } from "./support/scopedChangeService";

test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN || process.env.MOTIONWRIGHT_BRANCH_COMBINATION_ADMITTED !== "1",
  "Requires the source-built StudioService with canonical combination preview.");
test.setTimeout(120_000);

function originalVoice(duration: number): Buffer {
  const rate = 8_000, frames = rate * duration;
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write("data", 36); wav.writeUInt32LE(frames * 2, 40);
  for (let frame = 0; frame < frames; frame++) wav.writeInt16LE((frame % 40 - 20) * 200, 44 + frame * 2);
  return wav;
}

test("combines two generated visual strategies from one propagation beat and reopens their separate candidate", async ({ page }, info) => {
  const service = await ScopedChangeService.create({
    databasePath: info.outputPath("visual-combination", "studio.sqlite3"), desktopInvokeFixture: true,
  });
  let saved: Project | undefined;
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const revision = (value: number) => expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + value);
  try {
    saved = (await service.fixtureBootstrap()).project;
    for (const lock of saved.locks) saved = await service.apply(saved, { type: "remove_lock", lock_id: lock.id });
    saved = await service.apply(saved, {
      type: "add_scene", name: "Signal propagation", objective: "Explain how a source signal reaches its destination", duration_seconds: 4,
    });
    const scene = saved.scenes.at(-1)!;
    const beat = {
      id: randomUUID(), label: "Trace the propagated signal", objective: "Distinguish emitter, relay and destination",
      start: { num: "1", den: "1" }, duration: { num: "2", den: "1" },
    };
    saved = await service.apply(saved, { type: "upsert_scene_beat", scene_id: scene.id, beat });
    const template = saved.scenes.flatMap(item => item.nodes).find(node => node.kind === "rectangle" || node.kind === "shape")!;
    const objects = ["Emitter", "Relay", "Destination"].map((name, index) => ({
      ...template, id: randomUUID(), name, kind: "rectangle", parent_id: null, coordinate_space: "project_pixels" as const,
      x: 80 + index * 160, y: 120, width: 120, height: 100, rotation_deg: 0, opacity: 1,
      text: null, keyframes: [], relations: [], property_locks: [],
    }));
    for (const node of objects) saved = await service.apply(saved, { type: "add_canvas_node", scene_id: scene.id, node });
    const voicePath = info.outputPath("synthetic-propagation-original.wav");
    const voice = originalVoice(Math.ceil(seconds(scene.start) + seconds(scene.duration)));
    await writeFile(voicePath, voice);
    saved = await service.importVoice(saved, voicePath, "Measured propagation take");
    const originalTrack = saved.audio.voice_tracks.find(track => track.id === saved!.audio.active_voice_track_id)!;
    expect(originalTrack.source_sha256).toBe(createHash("sha256").update(voice).digest("hex"));
    saved = await service.apply(saved, {
      type: "add_review", kind: "creative", resource: "scene:" + scene.id,
      body: "Synthetic historical review of the source before alternative generation.",
      start: beat.start, end: { num: "3", den: "1" }, locale: null, profile_id: null,
    });
    saved = await service.apply(saved, {
      type: "resolve_review", review_id: saved.reviews.at(-1)!.id,
      resolution: "Fixture review remains attached to its original source.",
    });
    const plan: ProductionPlan = {
      objective: scene.objective, audience: "Readers of the propagation study",
      concept: "Follow the emitter, relay and destination",
      reference_constraints: [], exclusions: [],
      shots: [{ scene_id: scene.id, purpose: "Explain the signal",
        claim_ids: [], asset_ids: [], evidence_kind: "graphic_study" }],
      clock: { kind: "timeline" }, approval: null,
    };
    const approvedPlan = { ...plan, approval: {
      reviewer: "Fixture editor", note: "Source concept decision",
      content_sha256: await planContentDigest(plan),
    } };
    saved = await service.apply(saved, { type: "set_production_plan", plan: approvedPlan });
    const before = saved;
    await service.attachFixturePage(page, before.id);
    await page.goto("/");
    await page.locator(".tree-row").filter({ has: page.getByText(scene.name, { exact: true }) }).click();
    await button("Alternatives").click();

    async function generateAndMaterialize(title: string, name: string, limit: 2 | 3, risk: string) {
      const round = page.getByRole("region", { name: "Local visual exploration", exact: true });
      const generate = round.getByRole("button", { name: "Generate and save visual alternatives", exact: true });
      await expect(generate).toHaveCount(0);
      await round.getByRole("button", { name: "Prepare a visual round", exact: true }).click();
      await round.getByLabel("Visual beat", { exact: true }).selectOption(beat.id);
      await round.getByLabel("Featured object", { exact: true }).selectOption(objects[0].id);
      await round.getByLabel("Second object", { exact: true }).selectOption(objects[1].id);
      await round.getByLabel("Supporting object", { exact: true }).selectOption(objects[2].id);
      await round.getByLabel("Visual candidate limit", { exact: true }).selectOption(String(limit));
      await generate.click();
      await expect(round).toContainText(limit + " of " + limit + " visual candidate slots used");
      if (limit === 2) await expect(round).toContainText("1 strategy was left out by the chosen candidate limit.");
      await expect(generate).toHaveCount(0);
      const alternative = page.locator("article.stored-alternative").filter({
        has: page.getByRole("heading", { name: title, exact: true }),
      });
      await expect(alternative).toContainText(beat.objective);
      await expect(alternative).toContainText(risk);
      await expect(alternative).toContainText("Motion Canvas · 3 retained objects · static composition");
      await expect(alternative).toContainText("3 existing object transform changes. Finishing time is unmeasured.");
      await alternative.getByRole("button", { name: "Select for review", exact: true }).click();
      const branch = page.getByRole("region", { name: "Selected layout branch", exact: true });
      await branch.getByLabel("Layout branch name", { exact: true }).fill(name);
      await branch.getByRole("button", { name: "Create inactive layout branch", exact: true }).click();
      await expect(branch).toContainText("Saved inactive branch " + name);
      const head = await service.project(before.id);
      saved = head;
      expect(head.active_branch).toBe(before.active_branch);
      const created = head.branches.find(item => item.name === name)!;
      const offer = head.proposal_sets.at(-1)!;
      expect(created.creative_origin).toEqual({
        kind: "selected_proposal", proposal_set_id: offer.id, proposal_id: offer.selected,
      });
      return created;
    }

    const focus = await generateAndMaterialize("Focal object with context", "Focus on the emitter", 3,
      "Check whether the supporting objects remain legible beside the main one.");
    const sequence = await generateAndMaterialize("Three-part sequence", "Trace the three stages", 2,
      "Check whether the reading order implies timing or causality beyond the authored beat.");
    const sources = await service.project(before.id);
    expect(sources.revision).toBe(before.revision + 6);
    expect(sources.proposal_sets.slice(-2).map(set => [set.search_budget.candidates, set.proposals.length]))
      .toEqual([[3, 3], [2, 2]]);
    expect(sources.scenes).toEqual(before.scenes);
    expect(sources.audio).toEqual(before.audio);
    const focusState = sources.branch_workspaces.find(workspace => workspace.branch_id === focus.id)!.current_state;
    const sequenceState = sources.branch_workspaces.find(workspace => workspace.branch_id === sequence.id)!.current_state;
    const focusScene = focusState.scenes.find(item => item.id === scene.id)!;
    const sequenceScene = sequenceState.scenes.find(item => item.id === scene.id)!;
    expect(focusScene.nodes[0].x).toBe(146);
    expect(sequenceScene.nodes[0].x).toBe(100);
    expect(focusState.audio).toEqual(before.audio);
    expect(sequenceState.audio).toEqual(before.audio);

    await button("Changes").click();
    const branches = page.getByRole("table", { name: "Creative branches", exact: true });
    await expect(branches.getByRole("columnheader")).toHaveText(["Branch", "Base / head", "Lineage", "Actions"]);
    const focusRow = branches.getByRole("row", { name: focus.name, exact: true });
    const sequenceRow = branches.getByRole("row", { name: sequence.name, exact: true });
    await expect(focusRow.getByRole("cell")).toHaveCount(4);
    await expect(sequenceRow.getByRole("cell", { name: sequence.name, exact: true })).toBeVisible();
    await expect(sequenceRow.getByRole("button", { name: "Checkout", exact: true })).toBeEnabled();
    await focusRow.getByRole("button", { name: "Checkout", exact: true }).click();
    await revision(sources.revision + 1);
    const comparisonBase = await service.project(before.id);
    saved = comparisonBase;
    expect(comparisonBase.active_branch).toBe(focus.id);
    const reviewsBeforeCombination = comparisonBase.reviews;
    expect(reviewsBeforeCombination.map(item => item.anchor)).toEqual(before.reviews.map(item => item.anchor));

    await button("Review").click();
    const comparison = page.getByRole("region", { name: "Combine editable alternatives", exact: true });
    await comparison.getByRole("button", { name: "Start a combination draft", exact: true }).click();
    await comparison.getByLabel("Combination donor branch", { exact: true }).selectOption(sequence.id);
    await comparison.getByLabel("Combination scene", { exact: true }).selectOption(scene.id);
    const baseOrigin = comparison.locator('dl[aria-label="Base strategy origin"]');
    const donorOrigin = comparison.locator('dl[aria-label="Donor strategy origin"]');
    await expect(baseOrigin).toContainText("Focal object with context");
    await expect(baseOrigin).toContainText("3 of 3 candidates");
    await expect(donorOrigin).toContainText("Three-part sequence");
    await expect(donorOrigin).toContainText("2 of 2 candidates");
    await expect(donorOrigin).toContainText(beat.label);
    const studies = comparison.getByRole("region", { name: "Editable strategy source studies", exact: true });
    const shape = (label: string) => studies.getByRole("img", { name: label, exact: true })
      .locator(`[data-canvas-node-id="${objects[0].id}"] rect`);
    await expect(shape("Combination base source study")).toHaveAttribute("x", "146");
    await expect(shape("Combination donor source study")).toHaveAttribute("x", "100");
    await expect(studies.getByLabel("Combination comparison time", { exact: true })).toBeVisible();

    const combinedName = "Emitter focus with a sequential destination";
    await comparison.getByLabel("Combination candidate name", { exact: true }).fill(combinedName);
    await comparison.getByLabel("Combination reason", { exact: true }).fill("Keep the emitter dominant and place the destination at the end of the sequence.");
    await comparison.getByLabel("Use donor transform for Destination", { exact: true }).check();
    const create = comparison.getByRole("button", { name: "Create inactive combined candidate", exact: true });
    await expect(create).toBeDisabled();
    await comparison.getByRole("button", { name: "Read canonical combination preview", exact: true }).click();
    await expect(comparison.getByRole("region", { name: "Canonical combination preview", exact: true }))
      .toContainText("covers 1 editable objects");
    expect(await service.project(before.id)).toEqual(comparisonBase);

    await create.click();
    await revision(comparisonBase.revision + 1);
    saved = await service.project(before.id);
    const combined = saved.branches.find(branch => branch.name === combinedName)!;
    expect(combined.parent_branch).toBe(focus.id);
    expect(combined.creative_origin).toEqual({
      kind: "combined", donor_branch_id: sequence.id, donor_head_revision: sequence.head_revision,
    });
    expect(saved.active_branch).toBe(focus.id);
    expect(saved.reviews).toEqual(reviewsBeforeCombination);
    expect(saved.reviews.some(review => review.anchor.branch_id === combined.id)).toBe(false);
    const workspace = saved.branch_workspaces.find(item => item.branch_id === combined.id)!;
    expect(saved.production_design?.plan).toEqual(approvedPlan);
    expect(workspace.base_state.production_design?.plan).toEqual(approvedPlan);
    const candidate = workspace.current_state;
    expect(candidate.production_design?.plan).toEqual(plan);
    const candidateScene = candidate.scenes.find(item => item.id === scene.id)!;
    expect(candidateScene.beats).toEqual([beat]);
    expect(candidateScene.nodes.map(node => [node.id, node.x, node.width])).toEqual([
      ...focusScene.nodes.slice(0, 2).map(node => [node.id, node.x, node.width]),
      [sequenceScene.nodes[2].id, sequenceScene.nodes[2].x, sequenceScene.nodes[2].width],
    ]);
    expect(candidate.audio).toEqual(before.audio);
    expect(saved.scenes).toEqual(comparisonBase.scenes);
    expect(saved.branch_workspaces.find(workspace => workspace.branch_id === sequence.id)!.current_state).toEqual(sequenceState);
    expect((await service.history(before.id, before.revision)).map(event => event.change.type)).toEqual([
      "add_proposal_set", "select_proposal", "materialize_canvas_layout",
      "add_proposal_set", "select_proposal", "materialize_canvas_layout",
      "checkout_branch", "combine_creative_branches",
    ]);

    await service.close();
    await service.start();
    await page.reload();
    await revision(saved.revision);
    await button("Review").click();
    const reopened = page.getByRole("region", { name: "Saved combined candidate", exact: true });
    await expect(reopened).toContainText(combinedName);
    const reopenedOrigin = reopened.locator('dl[aria-label="Combined strategy origin"]');
    await expect(reopenedOrigin).toContainText(focus.name + " · r" + comparisonBase.revision);
    await expect(reopenedOrigin).toContainText(sequence.name + " · r" + sequence.head_revision);
    expect(await service.project(before.id)).toEqual(saved);
  } finally {
    await service.finalizeClosedStore(info.outputPath("closed-store"), saved, [], [() => page.close()]);
  }
});
