import { expect, it } from "vitest";
import { applyChange } from "./api";
import { claimFields } from "./claimSourceDraft";
import { planContentDigest, type ProductionPlan } from "./creativeProduction";
import { fixtureProject } from "./fixture";
import type { Change } from "./types";

it("retires one active claim while keeping its source and historical review", async () => {
  let project = structuredClone(fixtureProject);
  project.locks = [];
  project.brief.claims = [];
  const asset = project.assets[0];
  for (const title of ["Obsolete claim", "Still supported"]) {
    project = await applyChange(project, { type: "add_claim", text: title, context: "Source-checked claim",
      source: { kind: "asset", asset_id: asset.id }, source_revision: "source-v2" });
  }
  const [old, current] = project.brief.claims;
  const beat = { id: crypto.randomUUID(), label: "Editable story", objective: "Show supported features",
    audience_takeaway: "Use the documented feature", claim_ids: [old.id, current.id], preferred_duration: null };
  project.narrative.beats = [beat];
  project = await applyChange(project, { type: "add_review", kind: "editorial", resource: "claim:" + old.id,
    body: "Reviewed against source-v2", start: null, end: null, locale: null, profile_id: null });
  const reviewId = project.reviews.at(-1)!.id;
  project = await applyChange(project, { type: "resolve_review", review_id: reviewId, resolution: "Supported at the original revision" });
  const savedReview = project.reviews.at(-1)!;
  const retire: Change = { type: "retire_claim", claim_id: old.id, expected: claimFields(old), reason: "Feature removed" };

  const locked = await applyChange(project, { type: "set_lock", resource: "narrative-beat:" + beat.id, kind: "content", note: "Protected beat" });
  const before = structuredClone(locked);
  await expect(applyChange(locked, retire)).rejects.toThrow(/locked/);
  expect(locked).toEqual(before);

  const retired = await applyChange(project, retire);
  expect(retired.brief.claims).toEqual([current]);
  expect(retired.brief.retired_claims).toEqual([{ claim: old, reason: "Feature removed" }]);
  expect(retired.narrative.beats).toEqual([{ ...beat, claim_ids: [current.id] }]);
  expect(retired.reviews.at(-1)).toEqual(savedReview);
  await expect(applyChange(retired, retire)).rejects.toThrow(/no longer active/);
  await expect(applyChange(retired, { type: "reopen_review", review_id: reviewId })).rejects.toThrow(/historical/);
  const after = await applyChange(retired, { type: "rename_project", title: "Another revision" });
  expect(after.reviews.at(-1)).toEqual(savedReview);
  expect(after.brief.retired_claims).toEqual(retired.brief.retired_claims);
});


it("withdraws approval only from the plan whose shot links actually changed", async () => {
  let project = structuredClone(fixtureProject);
  project.locks = [];
  project.brief.claims = [];
  for (const text of ["Obsolete plan evidence", "Still supported by its source"]) {
    project = await applyChange(project, { type: "add_claim", text, context: "Documented example",
      source: { kind: "manual_note", label: "Original plan source" }, source_revision: "v2" });
  }
  const [obsolete, valid] = project.brief.claims;
  const [affected, unaffected] = project.scenes;
  const plan: ProductionPlan = {
    objective: "Explain the supported product behavior", audience: "Editors", concept: "Source-bound example",
    reference_constraints: [], exclusions: [], clock: { kind: "timeline" }, approval: null,
    shots: [
      { scene_id: affected.id, purpose: "Opening evidence", claim_ids: [obsolete.id, valid.id], asset_ids: [], evidence_kind: "graphic_study" },
      { scene_id: unaffected.id, purpose: "Independent evidence", claim_ids: [valid.id], asset_ids: [], evidence_kind: "graphic_study" },
    ],
  };
  async function approve(content: ProductionPlan) {
    return applyChange(project, { type: "set_production_plan", plan: {
      ...content, approval: { reviewer: "Original owner", note: "Reviewed exact plan",
        content_sha256: await planContentDigest(content) },
    } });
  }
  const approved = await approve(plan);
  const retire: Change = { type: "retire_claim", claim_id: obsolete.id, expected: claimFields(obsolete), reason: "Feature removed" };
  const locked = await applyChange(approved, { type: "set_lock", resource: "scene:" + affected.id, kind: "content", note: "Keep the approved evidence" });
  const before = structuredClone(locked);
  await expect(applyChange(locked, retire)).rejects.toThrow(/locked/);
  expect(locked).toEqual(before);
  const retired = await applyChange(approved, retire);
  expect(retired.production_design?.plan).toEqual({ ...plan, approval: null,
    shots: [{ ...plan.shots[0], claim_ids: [valid.id] }, plan.shots[1]],
  });

  const unrelated = await approve({ ...plan, shots: [plan.shots[1]] });
  const unchanged = await applyChange(unrelated, retire);
  expect(unchanged.production_design?.plan).toEqual(unrelated.production_design?.plan);
});
