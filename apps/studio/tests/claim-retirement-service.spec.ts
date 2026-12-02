import { writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import type { Project } from "../src/types";
import { ScopedChangeService } from "./support/scopedChangeService";

test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN, "Requires the exact source-built StudioService.");
test.setTimeout(120_000);

test("retires a sourced claim from active beats and shots and reopens the historical review", async ({ page }, info) => {
  const service = await ScopedChangeService.create({ databasePath: info.outputPath("service", "studio.sqlite3"), desktopInvokeFixture: true });
  let saved: Project | undefined;
  let failure: unknown;
  try {
    saved = (await service.fixtureBootstrap()).project;
    for (const lock of saved.locks) saved = await service.apply(saved, { type: "remove_lock", lock_id: lock.id });
    const sourcePath = info.outputPath("original-editorial-note.txt");
    await writeFile(sourcePath, "The original note documents the legacy feature.\n");
    saved = await service.importAsset(saved, sourcePath, "Original editorial note", "text/plain");
    const original = saved.assets.at(-1)!;
    const labels = ["The legacy feature is documented", "The current feature is documented"];
    for (const text of labels) {
      saved = await service.apply(saved, { type: "add_claim", text, source: { kind: "asset", asset_id: original.id },
        context: "First-party editorial note", source_revision: "brief-r2" });
    }
    const [obsolete, current] = saved.brief.claims.slice(-2);
    saved = await service.apply(saved, { type: "add_narrative_beat", label: "Introduce the documented feature",
      objective: "Keep the supported statement", audience_takeaway: "Current features are explained independently",
      claim_ids: [obsolete.id, current.id], preferred_duration: null });
    const beat = saved.narrative.beats.at(-1)!;
    const plan = { objective: "Explain the original brief", audience: "Editors", concept: "Source-based depiction",
      reference_constraints: [], exclusions: [], shots: [{ scene_id: saved.scenes[0].id, purpose: "Show the described behavior",
        claim_ids: [obsolete.id, current.id], asset_ids: [], evidence_kind: "graphic_study" as const }],
      clock: { kind: "timeline" as const }, approval: null };
    saved = await service.apply(saved, { type: "set_production_plan", plan });
    saved = await service.apply(saved, { type: "add_review", kind: "editorial", resource: "claim:" + obsolete.id,
      body: "Checked against the original editorial note", start: null, end: null, locale: null, profile_id: null });
    const reviewId = saved.reviews.at(-1)!.id;
    saved = await service.apply(saved, { type: "resolve_review", review_id: reviewId, resolution: "Supported at the original revision" });
    const review = saved.reviews.at(-1)!;
    const before = saved;
    await service.attachFixturePage(page, before.id);
    await page.goto("/");
    const workspace = page.getByRole("region", { name: "Claims and sources", exact: true });
    const archived = workspace.getByRole("button", { name: "Retired claim: " + obsolete.text, exact: true });
    await page.getByRole("button", { name: "Brief", exact: true }).click();
    await workspace.locator(".claim-choice").filter({ has: page.getByText(obsolete.text, { exact: true }) }).click();
    const editor = workspace.locator('.claim-editor[data-claim-id="' + obsolete.id + '"]');
    await editor.getByLabel("Retirement reason", { exact: true }).fill("The product no longer exposes the legacy feature.");
    await editor.getByRole("button", { name: "Retire claim", exact: true }).click();
    await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + (before.revision + 1));
    await expect(editor.getByText("Retired claim at r" + (before.revision + 1) + ".", { exact: true })).toBeVisible();
    await expect(archived).toBeVisible();
    saved = await service.project(before.id);
    const retirements = (await service.history(saved.id, before.revision)).filter(event => event.change.type === "retire_claim");
    expect(retirements).toHaveLength(1);
    expect(saved.brief.claims).toEqual(before.brief.claims.filter(claim => claim.id !== obsolete.id));
    expect(saved.brief.retired_claims).toEqual([{ claim: obsolete, reason: "The product no longer exposes the legacy feature." }]);
    expect(saved.narrative.beats.find(entry => entry.id === beat.id)?.claim_ids).toEqual([current.id]);
    expect(saved.production_design?.plan?.shots[0].claim_ids).toEqual([current.id]);
    expect(saved.reviews.find(entry => entry.id === reviewId)).toEqual(review);
    expect(saved.assets).toEqual(before.assets);
    await service.close();
    await service.start();
    expect(await service.project(saved.id)).toEqual(saved);
    await page.reload();
    await page.getByRole("button", { name: "Brief", exact: true }).click();
    await archived.click();
    const record = workspace.getByRole("region", { name: "Retired claim record", exact: true });
    await expect(record).toContainText("Original resolution: Supported at the original revision");
    await expect(record).toContainText(original.id);
    await expect(record).toContainText("brief-r2");
  } catch (error) { failure = error; }
  try {
    await service.finalizeClosedStore(info.outputPath("closed-store"), saved, [], [() => page.close()]);
  } catch (error) {
    if (failure) throw new AggregateError([failure, error], "Claim retirement and closed Store failed");
    throw error;
  }
  if (failure) throw failure;
});
