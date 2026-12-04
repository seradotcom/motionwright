import { describe, expect, it } from "vitest";
import { applyChange } from "./api";
import { fixtureProject } from "./fixture";
import { brandDigest } from "./brandGovernance";
import type { NativeCapsule } from "./creativeProduction";
import type { Change } from "./types";

async function editedBranches(targetIndex?: number) {
  const project = structuredClone(fixtureProject);
  const targetId = project.active_branch;
  const branchName = "Editorial alternate";
  const created = await applyChange(project, { type: "create_branch", name: branchName });
  const sourceId = created.branches.find(branch => branch.name === branchName)!.id;
  const checkout = await applyChange(created, { type: "checkout_branch", branch_id: sourceId });
  const source = await applyChange(checkout, {
    type: "update_scene_objective", scene_id: project.scenes[0].id, objective: "Source scene objective",
  });
  const main = await applyChange(source, { type: "checkout_branch", branch_id: targetId });
  const target = targetIndex === undefined ? main : await applyChange(main, {
    type: "update_scene_objective", scene_id: project.scenes[targetIndex].id, objective: "Target scene objective",
  });
  return { sourceId, source, target };
}

it("retains assets cited by claims in another saved branch", async () => {
  const project = structuredClone(fixtureProject);
  const asset = project.assets[1];
  const fork = await applyChange(project, {type: "create_branch", name: "Sourced alternative"});
  const branchId = fork.branches.find(branch => branch.name === "Sourced alternative")!.id;
  const editor = await applyChange(fork, {type: "checkout_branch", branch_id: branchId});
  const source = {kind: "asset", asset_id: asset.id} as const;
  const authored = await applyChange(editor, {type: "add_claim", text: "The graphic identifies the source",
    source, context: "Verify source custody", source_revision: null});
  const main = await applyChange(authored, {type: "checkout_branch", branch_id: project.active_branch});
  const before = structuredClone(main);
  await expect(applyChange(main, {type: "remove_asset", asset_id: asset.id}))
    .rejects.toThrow(/still referenced by project state/);
  expect(main).toEqual(before);
  const reopened = await applyChange(main, {type: "checkout_branch", branch_id: branchId});
  expect(reopened.brief.claims.at(-1)?.source).toEqual(source);
  expect(reopened.assets).toContainEqual(asset);
});


it("rejects a merge that binds localized timing to a different implicit parent voice", async () => {
  const seed = structuredClone(fixtureProject);
  const restoreId = seed.active_branch;
  const voices = [9, 6, 6].map((seconds, index) => {
    const asset = { id: crypto.randomUUID(), name: "voice-" + index + ".wav", media_type: "audio/wav",
      content_sha256: String(index + 1).repeat(64), source_revision: null };
    const track = { id: crypto.randomUUID(), asset_id: asset.id, label: asset.name,
      sample_rate_hz: 48000, channels: 2, measured_duration: { num: String(seconds), den: "1" },
      source_sha256: asset.content_sha256, loudness_lufs: null, true_peak_dbfs: null };
    seed.assets.push(asset);
    seed.audio.voice_tracks.push(track);
    return track.id;
  });
  seed.audio.active_voice_track_id = voices[2];
  const fork = await applyChange(seed, { type: "create_branch", name: "Localized cut" });
  const branchId = fork.branches.at(-1)!.id;
  const checkout = await applyChange(fork, { type: "checkout_branch", branch_id: branchId });
  const parent = checkout.deliverables[0];
  const profile = {
    ...parent, id: crypto.randomUUID(), name: "Localized output", language: "es-MX",
    voice_track_id: voices[1], timing_locked: true, parent_profile_id: parent.id, source_revision: checkout.revision,
    adaptation_notes: ["Separate measured take"], text_overrides: Object.fromEntries(
      checkout.scenes.flatMap(scene => scene.nodes.filter(node => node.kind === "text")
        .map(node => [node.id, "Traducción independiente"]))),
  };
  const published = await applyChange(checkout, { type: "upsert_deliverable", profile });
  const checkedIn = await applyChange(published, { type: "checkout_branch", branch_id: restoreId });
  const accepted = await applyChange(checkedIn, { type: "merge_branch", source_branch_id: branchId });
  expect(accepted.deliverables).toContainEqual(profile);
  const differentVoice = await applyChange(checkedIn, { type: "set_active_voice_track", track_id: voices[0] });
  const expected = structuredClone(differentVoice);
  await expect(applyChange(differentVoice, { type: "merge_branch", source_branch_id: branchId }))
    .rejects.toThrow("cannot keep source timing when measured voice duration changes");
  expect(differentVoice).toEqual(expected);
});

describe("browser branch merge", () => {
  it("rejects a premise merge under a project content lock and admits it after release", async () => {
    const seed = structuredClone(fixtureProject);
    const branchName = "Alternate premise";
    const created = await applyChange(seed, { type: "create_branch", name: branchName });
    const alternate = created.branches.find(branch => branch.name === branchName)!.id;
    const branch = await applyChange(created, { type: "checkout_branch", branch_id: alternate });
    const authored = await applyChange(branch, { type: "set_narrative_premise", premise: "Alternate authored premise" });
    const target = await applyChange(authored, { type: "checkout_branch", branch_id: seed.active_branch });
    const resource = "project:" + target.id;
    const locked = await applyChange(target, { type: "set_lock", resource, kind: "content", note: "Preserve the current premise" });
    const before = structuredClone(locked);
    const merge = { type: "merge_branch", source_branch_id: alternate } as const;
    await expect(applyChange(locked, merge).then(() => undefined)).rejects.toThrow("resource is locked: " + resource);
    expect(locked).toEqual(before);
    const lock = locked.locks.find(entry => entry.resource === resource && entry.kind === "content")!;
    const released = await applyChange(locked, { type: "remove_lock", lock_id: lock.id });
    const merged = await applyChange(released, merge);
    expect(merged.narrative).toEqual(authored.narrative);
    expect(merged.active_branch).toBe(seed.active_branch);
  });
  it.each(["same claim", "other claim", "project brief"] as const)("protects the current %s before publishing a merge", async field => {
    let seed = structuredClone(fixtureProject);
    for (const text of ["First measured statement", "Second measured statement"]) {
      seed = await applyChange(seed, {
        type: "add_claim", text, source: { kind: "manual_note", label: "Original editorial source" },
        context: "Statement draft", source_revision: null,
      });
    }
    const [claim, other] = seed.brief.claims;
    const claimResource = "claim:" + claim.id;
    const created = await applyChange(seed, { type: "create_branch", name: "Alternative claim source" });
    const sourceId = created.branches.at(-1)!.id;
    const checkout = await applyChange(created, { type: "checkout_branch", branch_id: sourceId });
    const { id: claim_id, ...expected } = claim;
    const edit: Change = field === "project brief" ? {
      type: "set_brief", objective: "Earlier alternate objective", audience: seed.brief.audience,
      constraints: seed.brief.constraints, exclusions: seed.brief.exclusions,
    } : {
      type: "update_claim", claim_id, expected,
      replacement: { ...expected, source: { kind: "manual_note", label: "Reattributed editorial source" } },
    };
    const authored = await applyChange(checkout, edit);
    if (field === "other claim") {
      // Older snapshots may present the same unchanged claim in a different key order.
      const { source, ...rest } = other;
      authored.brief.claims[1] = { source, ...rest };
    }
    const restored = await applyChange(authored, { type: "checkout_branch", branch_id: seed.active_branch });
    const opened = await applyChange(restored, {
      type: "add_review", kind: "editorial", resource: claimResource, body: "Review the current claim source",
      start: null, end: null, locale: null, profile_id: null,
    });
    const reviewId = opened.reviews.at(-1)!.id;
    const resolved = await applyChange(opened, { type: "resolve_review", review_id: reviewId, resolution: "Original source reviewed" });
    const resource = field === "project brief" ? "project:" + seed.id
      : field === "same claim" ? claimResource : "claim:" + other.id;
    const target = await applyChange(resolved, { type: "set_lock", resource, kind: "content", note: "Retain reviewed source" });
    const merge = { type: "merge_branch", source_branch_id: sourceId } as const;
    const before = structuredClone(target);
    if (field === "other claim") {
      const merged = await applyChange(target, merge);
      expect(merged.brief.claims).toEqual(authored.brief.claims);
      expect(merged.brief.claims[1]).toEqual(other);
      expect(merged.locks).toEqual(target.locks);
      expect(merged.reviews.find(review => review.id === reviewId))
        .toMatchObject({ status: "needs_recheck", resolution: null });
    } else {
      const error = `resource is locked: ${resource} (content)`;
      await expect(applyChange(target, edit)).rejects.toThrow(error);
      await expect(applyChange(target, merge).then(() => undefined)).rejects.toThrow(error);
      expect(target).toEqual(before);
    }
  });
  it.each([
    ["palette", "style", false],
    ["palette", "content", true],
    ["brand policy", "content", false],
    ["brand policy", "style", true],
    ["brand exception", "content", false],
    ["taste", "content", false],
    ["decision", "content", false],
  ] as const)("honors the %s editing policy when merging under %s (allowed: %s)", async (field, kind, allowed) => {
    const base = structuredClone(fixtureProject);
    const profile = { id: crypto.randomUUID(), label: "Brand guard", version: 1, rules: [
      { kind: "forbidden_phrase" as const, id: crypto.randomUUID(), phrase: "Unsubstantiated superlative" },
    ] };
    const seed = await applyChange(base, { type: "set_brand_governance", profile, exceptions: [] });
    const changes: Record<typeof field, Change> = {
      palette: { type: "set_visual_language", visual_language: { ...seed.visual_language,
        version: seed.visual_language.version + 1,
        palette: seed.visual_language.palette.map((token, index) => index === 0 ? { ...token, value: "#123456" } : token),
      } },
      "brand policy": { type: "set_brand_governance", profile: null, exceptions: [] },
      "brand exception": { type: "set_brand_governance", profile, exceptions: [{
        id: crypto.randomUUID(), rule_id: profile.rules[0].id, scene_id: seed.scenes[0].id,
        brand_sha256: await brandDigest(profile), campaign: "Quote pilot", author: "Editor",
        rationale: "Allow the exact quote within this saved scene",
      }] },
      taste: { type: "set_taste_profile", profile: { id: crypto.randomUUID(), label: "Treatment",
        preferences: [{ axis: "tone", preference: "Restrained", inferred: false }],
      } },
      decision: { type: "record_creative_decision", decision: {
        id: crypto.randomUUID(), scene_id: seed.scenes[0].id, author: "Editor",
        decision: "Prefer longer headline holds", rationale: "Allow time for the source note",
      } },
    };
    const edit = changes[field];
    const fork = await applyChange(seed, { type: "create_branch", name: "Alternate treatment" });
    const sourceId = fork.branches.at(-1)!.id;
    const checkout = await applyChange(fork, { type: "checkout_branch", branch_id: sourceId });
    const authored = await applyChange(checkout, edit);
    const restored = await applyChange(authored, { type: "checkout_branch", branch_id: seed.active_branch });
    const resource = "project:" + seed.id;
    const target = await applyChange(restored, { type: "set_lock", resource, kind, note: "Current owner review" });
    const merge = { type: "merge_branch", source_branch_id: sourceId } as const;
    if (allowed) {
      const direct = await applyChange(target, edit);
      const merged = await applyChange(target, merge);
      expect(merged.visual_language).toEqual(direct.visual_language);
      expect(merged.production_design).toEqual(direct.production_design);
      expect(merged.locks).toEqual(target.locks);
    } else {
      const before = structuredClone(target);
      const reason = `resource is locked: ${resource} (${kind})`;
      await expect(applyChange(target, edit)).rejects.toThrow(reason);
      await expect(applyChange(target, merge).then(() => undefined)).rejects.toThrow(reason);
      expect(target).toEqual(before);
    }
  });
  it.each([
    ["transcript", "content", false],
    ["transcript", "timing", false],
    ["cue", "timing", false],
    ["cue", "content", true],
    ["mix", "content", false],
    ["mix", "timing", true],
    ["SFX removal", "content", false],
    ["SFX placement", "timing", false],
    ["SFX placement", "timing", true],
  ] as const)("applies the direct %s lock policy when merging under %s (allowed: %s)", async (field, kind, allowed) => {
    let seed = structuredClone(fixtureProject);
    const asset = { id: crypto.randomUUID(), name: "branch-voice.wav", media_type: "audio/wav",
      content_sha256: "c".repeat(64), source_revision: null };
    const track = { id: crypto.randomUUID(), asset_id: asset.id, label: asset.name,
      sample_rate_hz: 48000, channels: 2, measured_duration: { num: "12", den: "1" },
      source_sha256: asset.content_sha256, loudness_lufs: null, true_peak_dbfs: null };
    seed.assets.push(asset);
    seed.audio.voice_tracks.push(track);
    const sfx: Extract<Change, { type: "upsert_semantic_sfx" }>["cue"] = {
      schema: "motionwright.semantic-sfx/1", id: crypto.randomUUID(), scene_id: seed.scenes[1].id,
      event: "ui_focus", anchor: { kind: "scene_start" }, offset_frames: 0,
      source_asset_id: asset.id, source_sha256: asset.content_sha256, source_frames: 30,
      gain_milli_db: -12000, attack_frames: 3, release_frames: 8,
      original_source_attestation: "I authored the fixture sound",
    };
    const changes: Record<typeof field, Change> = {
      transcript: { type: "upsert_transcript_segment", segment: {
        id: crypto.randomUUID(), voice_track_id: track.id, start: { num: "0", den: "1" },
        end: { num: "1", den: "1" }, text: "Alternate voice wording", speaker: null,
        alignment: { kind: "manual" },
      } },
      cue: { type: "upsert_audio_cue", cue: { ...seed.audio.cues[0], label: "Alternate cue" } },
      mix: { type: "set_mix_intent", mix: { ...seed.audio.mix, voice_gain_db: 3 } },
      "SFX removal": { type: "remove_semantic_sfx", cue_id: sfx.id },
      "SFX placement": { type: "upsert_semantic_sfx", cue: sfx },
    };
    if (field === "SFX removal") seed = await applyChange(seed, changes["SFX placement"]);
    const edit = changes[field];
    const fork = await applyChange(seed, { type: "create_branch", name: "Alternate audio" });
    const sourceId = fork.branches.at(-1)!.id;
    const checkout = await applyChange(fork, { type: "checkout_branch", branch_id: sourceId });
    const source = await applyChange(checkout, edit);
    const main = await applyChange(source, { type: "checkout_branch", branch_id: seed.active_branch });
    const scope = allowed ? seed.scenes[2].id : sfx.scene_id;
    const resource = field.startsWith("SFX") ? "scene:" + scope : "project:" + seed.id;
    const target = await applyChange(main, { type: "set_lock", resource, kind, note: "Reviewed audio" });
    const before = structuredClone(target);
    const merge = { type: "merge_branch", source_branch_id: sourceId } as const;
    if (allowed) {
      const directlyEdited = await applyChange(target, edit);
      const merged = await applyChange(target, merge);
      expect(merged.audio).toEqual(directlyEdited.audio);
      expect(merged.locks).toEqual(target.locks);
    } else {
      const reason = `resource is locked: ${resource} (${kind})`;
      await expect(applyChange(target, edit)).rejects.toThrow(reason);
      await expect(applyChange(target, merge).then(() => undefined)).rejects.toThrow(reason);
      expect(target).toEqual(before);
    }
  });
  it("merges independently edited scenes into one new revision", async () => {
    const { sourceId, source, target } = await editedBranches(1);
    const merged = await applyChange(target, { type: "merge_branch", source_branch_id: sourceId });
    expect(merged.scenes).toEqual([source.scenes[0], ...target.scenes.slice(1)]);
    expect(merged.revision).toBe(target.revision + 1);
    expect(merged.merges.at(-1)).toMatchObject({
      source_branch: sourceId, target_branch: target.active_branch, committed_revision: merged.revision,
    });
  });

  it("rejects divergent changes to the same scene and preserves the target", async () => {
    const { sourceId, target } = await editedBranches(0);
    const before = structuredClone(target);
    await expect(applyChange(target, { type: "merge_branch", source_branch_id: sourceId }))
      .rejects.toThrow(/semantic merge conflict in: scenes/);
    expect(target).toEqual(before);
  });

  it("honors the target's content lock even when only the source changed a scene", async () => {
    const { sourceId, target } = await editedBranches();
    const locked = await applyChange(target, {
      type: "set_lock", resource: "scene:" + target.scenes[0].id, kind: "content", note: "Approved objective",
    });
    const before = structuredClone(locked);
    await expect(applyChange(locked, { type: "merge_branch", source_branch_id: sourceId }))
      .rejects.toThrow(/resource is locked: scene:.*\(content\)/);
    expect(locked).toEqual(before);
  });

  it("keeps scene timing conflicts outside the objective-only merge", async () => {
    const { sourceId, target } = await editedBranches(1);
    const timed = await applyChange(target, {
      type: "set_scene_duration", scene_id: target.scenes[1].id, duration: { num: "8", den: "1" },
    });
    const before = structuredClone(timed);
    await expect(applyChange(timed, { type: "merge_branch", source_branch_id: sourceId }))
      .rejects.toThrow(/semantic merge conflict in: scenes/);
    expect(timed).toEqual(before);
  });
});

async function branchesWithRetimedScene() {
  const project = structuredClone(fixtureProject);
  const created = await applyChange(project, { type: "create_branch", name: "Retimed alternate" });
  const sourceId = created.branches.find(branch => branch.name === "Retimed alternate")!.id;
  const checkout = await applyChange(created, { type: "checkout_branch", branch_id: sourceId });
  const source = await applyChange(checkout, {
    type: "set_scene_duration", scene_id: project.scenes[1].id, duration: { num: "8", den: "1" },
  });
  const target = await applyChange(source, { type: "checkout_branch", branch_id: project.active_branch });
  return { sourceId, source, target };
}

describe("browser branch timing authority", () => {
  it.each(["edited scene", "rippled scene", "project"])("preserves timing locked on the %s after fork", async scope => {
    const { sourceId, target } = await branchesWithRetimedScene();
    const resource = scope === "project" ? "project:" + target.id
      : "scene:" + target.scenes[scope === "edited scene" ? 1 : 2].id;
    const locked = await applyChange(target, {
      type: "set_lock", resource, kind: "timing", note: "Approved timing",
    });
    const before = structuredClone(locked);
    const failure = await applyChange(locked, { type: "merge_branch", source_branch_id: sourceId })
      .then(() => null, (error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain(`resource is locked: ${resource} (timing)`);
    expect(locked).toEqual(before);
  });

  it("merges a retimed scene while preserving an unaffected timing lock", async () => {
    const { sourceId, source, target } = await branchesWithRetimedScene();
    const merged = await applyChange(target, { type: "merge_branch", source_branch_id: sourceId });
    expect(merged.scenes).toEqual(source.scenes);
    expect(merged.locks).toEqual(target.locks);
  });
});

it("refuses a direct or merged deletion of a locked target node", async () => {
  const project = structuredClone(fixtureProject);
  const scene = project.scenes[1], node = scene.nodes[0];
  const lock = { type: "set_node_property_lock", scene_id: scene.id, node_id: node.id, property: "text" } as const;
  const remove = { type: "remove_canvas_node", scene_id: scene.id, node_id: node.id } as const;
  const protectedProject = await applyChange(project, { ...lock, locked: true });
  const direct = await applyChange(protectedProject, remove).then(() => null, reason => String(reason));

  const fork = await applyChange(protectedProject, { type: "create_branch", name: "Cut without title" });
  const sourceId = fork.branches.find(branch => branch.name === "Cut without title")!.id;
  const source = await applyChange(fork, { type: "checkout_branch", branch_id: sourceId });
  const considered = await applyChange(await applyChange(source, { ...lock, locked: false }), remove);
  expect(considered.scenes[1].nodes.some(candidate => candidate.id === node.id)).toBe(false);
  const target = await applyChange(considered, { type: "checkout_branch", branch_id: project.active_branch });
  const before = structuredClone(target);
  const merged = await applyChange(target, { type: "merge_branch", source_branch_id: sourceId })
    .then(() => null, reason => String(reason));
  const refusal = expect.stringContaining("node:" + node.id);
  expect([direct, merged]).toEqual([refusal, refusal]);
  expect(target).toEqual(before);
});

it.each(["unlock only", "position", "position animation", "text"] as const)(
  "validates the target's node lock when the alternate edits %s",
  async field => {
    const project = structuredClone(fixtureProject);
    const scene = project.scenes[1], node = scene.nodes[0];
    const lock = { type: "set_node_property_lock", scene_id: scene.id, node_id: node.id, property: "position" } as const;
    const protectedProject = await applyChange(project, { ...lock, locked: true });
    const fork = await applyChange(protectedProject, { type: "create_branch", name: "Alternative with a protected node" });
    const sourceId = fork.branches.at(-1)!.id;
    let source = await applyChange(fork, { type: "checkout_branch", branch_id: sourceId });
    if (field !== "text") source = await applyChange(source, { ...lock, locked: false });
    if (field === "position") {
      source = await applyChange(source, {
        type: "transform_canvas_node", scene_id: scene.id, node_id: node.id,
        transform: { x: node.x + 10, y: node.y, width: node.width, height: node.height, rotation_deg: node.rotation_deg, opacity: node.opacity },
      });
    }
    if (field === "position animation") {
      source = await applyChange(source, {
        type: "set_canvas_keyframe", scene_id: scene.id, node_id: node.id,
        keyframe: { at: { num: "1", den: "1" }, property: "x", value: node.x + 10, interpolation: "linear" },
      });
    }
    if (field === "position" || field === "position animation") {
      // The resulting lock roster is identical; compare the actual channel.
      source = await applyChange(source, { ...lock, locked: true });
    }
    if (field === "text") source = await applyChange(source, {
      type: "update_canvas_text", scene_id: scene.id, node_id: node.id, text: "An allowed editorial edit",
    });
    const target = await applyChange(source, { type: "checkout_branch", branch_id: project.active_branch });
    const before = structuredClone(target), merge = { type: "merge_branch", source_branch_id: sourceId } as const;
    if (field === "text") {
      const saved = await applyChange(target, merge);
      expect(saved.scenes[1].nodes[0]).toEqual({ ...before.scenes[1].nodes[0], text: "An allowed editorial edit" });
    } else {
      const result = await applyChange(target, merge).then(() => "accepted", reason => String(reason));
      expect(result).toContain("node:" + node.id);
      expect(result).toContain("position");
    }
    expect(target).toEqual(before);
  },
);

describe("browser branch canvas authority", () => {
  it.each(["write key", "add keyed node", "remove keyed node", "static pose"] as const)(
    "checks destination timing for alternate operation %s",
    async operation => {
      let project = structuredClone(fixtureProject);
      const scene = project.scenes[1], node = scene.nodes[0];
      const subject = {scene_id: scene.id, node_id: node.id};
      const key = {at: {num: "1", den: "1"}, property: "x", value: node.x + 10, interpolation: "linear"} as const;
      if (operation === "remove keyed node" || operation === "static pose") {
        project = await applyChange(project, {type: "set_canvas_keyframe", ...subject, keyframe: key});
      }
      const fork = await applyChange(project, {type: "create_branch", name: "Alternate motion"});
      const sourceId = fork.branches.at(-1)!.id;
      const source = await applyChange(fork, {type: "checkout_branch", branch_id: sourceId});
      const edits: Record<typeof operation, Change> = {
        "write key": {type: "set_canvas_keyframe", ...subject, keyframe: key},
        "add keyed node": {type: "add_canvas_node", scene_id: scene.id,
          node: {...node, id: crypto.randomUUID(), keyframes: [key]}},
        "remove keyed node": {type: "remove_canvas_node", ...subject},
        "static pose": {type: "transform_canvas_node", ...subject, transform: {x: node.x + 20, y: node.y,
          width: node.width, height: node.height, rotation_deg: node.rotation_deg, opacity: node.opacity}},
      };
      const edited = await applyChange(source, edits[operation]);
      const target = await applyChange(edited, {type: "checkout_branch", branch_id: project.active_branch});
      const resource = "scene:" + scene.id;
      const locked = await applyChange(target, {type: "set_lock", resource, kind: "timing", note: "Keep animation timing"});
      const before = structuredClone(locked);
      const merge = {type: "merge_branch", source_branch_id: sourceId} as const;
      if (operation === "static pose") {
        const merged = await applyChange(locked, merge);
        expect(merged.scenes[1].nodes[0]).toEqual({...before.scenes[1].nodes[0], x: node.x + 20});
        expect(merged.locks).toEqual(before.locks);
      } else {
        const rejected = await applyChange(locked, merge).then(() => "", reason => String(reason));
        expect(rejected).toContain(resource + " (timing)");
      }
      expect(locked).toEqual(before);
    },
  );

  it("protects a locked canvas from alternate transforms without blocking text edits", async () => {
    const project = structuredClone(fixtureProject);
    const scene = project.scenes[1];
    const node = scene.nodes[0];
    const resource = "scene:" + scene.id;
    const branchName = "Canvas alternate";
    const created = await applyChange(project, { type: "create_branch", name: branchName });
    const sourceId = created.branches.find(branch => branch.name === branchName)!.id;
    const checkout = await applyChange(created, { type: "checkout_branch", branch_id: sourceId });
    const moved = await applyChange(checkout, {
      type: "transform_canvas_node", scene_id: scene.id, node_id: node.id,
      transform: { x: node.x + 40, y: node.y, width: node.width + 10, height: node.height,
        rotation_deg: node.rotation_deg, opacity: node.opacity },
    });
    const target = await applyChange(moved, { type: "checkout_branch", branch_id: project.active_branch });
    const locked = await applyChange(target, {
      type: "set_lock", resource, kind: "position", note: "Approved canvas geometry",
    });
    const merge = { type: "merge_branch", source_branch_id: sourceId } as const;
    const before = structuredClone(locked);
    const failure = await applyChange(locked, merge).then(() => null, (error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe("resource is locked: " + resource + " (position)");
    expect(locked).toEqual(before);

    const source = await applyChange(locked, { type: "checkout_branch", branch_id: sourceId });
    const restoredPose = await applyChange(source, {
      type: "transform_canvas_node", scene_id: scene.id, node_id: node.id, transform: node,
    });
    const text = "Revised explanatory text";
    const edited = await applyChange(restoredPose, { type: "update_canvas_text", scene_id: scene.id, node_id: node.id, text });
    const back = await applyChange(edited, { type: "checkout_branch", branch_id: project.active_branch });
    const merged = await applyChange(back, merge);
    expect(merged.scenes[1].nodes[0]).toEqual({ ...node, text });
    expect(merged.locks).toEqual(locked.locks);
  });
});

describe("browser branch renderer authority", () => {
  it("requires fidelity review when the target attached native source after the fork", async () => {
    const initial = structuredClone(fixtureProject);
    const project = await applyChange(initial, {
      type: "add_scene", name: "Empty editorial scene", objective: "Explain the title", duration_seconds: 5,
    });
    const sceneId = project.scenes.at(-1)!.id;
    const branchName = "Alternate renderer";
    const created = await applyChange(project, { type: "create_branch", name: branchName });
    const sourceId = created.branches.find(branch => branch.name === branchName)!.id;
    const checkout = await applyChange(created, { type: "checkout_branch", branch_id: sourceId });
    const renderer = "manim-community" as const;
    const switched = await applyChange(checkout, { type: "set_scene_renderer", scene_id: sceneId, renderer });
    const target = await applyChange(switched, { type: "checkout_branch", branch_id: project.active_branch });
    const merge = { type: "merge_branch", source_branch_id: sourceId } as const;
    const empty = await applyChange(target, merge);
    expect(empty.scenes.at(-1)?.renderer).toBe(renderer);

    const asset = target.assets.find(entry => entry.name === "native-demo.glb")!;
    const capsule: NativeCapsule = {
      id: crypto.randomUUID(), scene_id: sceneId, source_asset_id: asset.id, source_sha256: asset.content_sha256!,
      label: "Retained authored object", native_editor_hint: "Use the original source editor", editable_parameters: [],
      fidelity: { renderer: "blender", renderer_version: "unverified", structural: "native",
        visual: "unavailable", temporal: "unavailable", editable: "unavailable",
        losses: ["The original source contains parameters unavailable in Studio"], evidence_sha256: null },
    };
    const authored = await applyChange(target, { type: "upsert_native_capsule", capsule });
    const before = structuredClone(authored);
    const failure = await applyChange(authored, merge).then(() => null, (error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toMatch(/review the scene renderer fidelity/i);
    expect(authored).toEqual(before);

    const approved = await applyChange(authored, {
      type: "set_reviewed_scene_renderer", scene_id: sceneId, renderer, previous_renderer: "motion-canvas",
      expected: { resource: "project:" + authored.id, generation: authored.generation, revision: authored.revision },
    });
    const merged = await applyChange(approved, merge);
    expect(merged.scenes.at(-1)?.renderer).toBe(renderer);
    expect(merged.production_design?.capsules[0]).toMatchObject(capsule);
  });
});

describe("browser branch scene locks", () => {
  it.each(["content", "style", "timing"] as const)("keeps scene %s authority after a fork", async kind => {
    const project = structuredClone(fixtureProject);
    const scene = project.scenes[1], node = scene.nodes[0], beat = scene.beats[0];
    const resource = "scene:" + scene.id;
    const branchName = "Other editorial treatment";
    const created = await applyChange(project, { type: "create_branch", name: branchName });
    const sourceId = created.branches.find(branch => branch.name === branchName)!.id;
    const checkout = await applyChange(created, { type: "checkout_branch", branch_id: sourceId });
    const source = await applyChange(checkout, kind === "content"
      ? { type: "update_canvas_text", scene_id: scene.id, node_id: node.id, text: "New title" }
      : kind === "style"
        ? { type: "update_canvas_style", scene_id: scene.id, node_id: node.id, style: { ...node.style, font_size: 48 } }
        : { type: "upsert_scene_beat", scene_id: scene.id, beat: { ...beat, start: { num: "2", den: "1" } } });
    const target = await applyChange(source, { type: "checkout_branch", branch_id: project.active_branch });
    const locked = await applyChange(target, { type: "set_lock", resource, kind, note: "Approved treatment" });
    const merge = { type: "merge_branch", source_branch_id: sourceId } as const;
    const before = structuredClone(locked);
    const failure = await applyChange(locked, merge).then(() => null, (error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe("resource is locked: " + resource + " (" + kind + ")");
    expect(locked).toEqual(before);
    const merged = await applyChange(target, merge);
    expect(merged.scenes[1]).toEqual(source.scenes[1]);
  });
});
