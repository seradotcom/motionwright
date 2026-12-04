import { describe, expect, it } from "vitest";
import { applyChange, modelRequestPreflight, productionRuntimeCompatibility, workflowAction, workflowOverview } from "./api";
import { fixtureProject } from "./fixture";
import { rationalSeconds, seconds, type ModelRequestDraft } from "./types";

it("shows only the exact selected Canvas object or scene beat in a local context read", async () => {
  const source = structuredClone(fixtureProject);
  const scene = source.scenes[0];
  const node = scene.nodes[0];
  node.text = "Selected saved text";
  source.scenes[1].nodes[0].text = "Unrelated saved text";
  scene.beats = [{
    id: "saved-beat", label: "Selected saved beat", objective: "Selected objective",
    start: { num: "0", den: "1" }, duration: { num: "1", den: "1" },
  }];
  const draft: ModelRequestDraft = {
    provider_kind: "external_agent", provider: "local-agent", model: "author-selected",
    resource_refs: ["node:" + node.id], data_classes: ["text", "metadata"],
    budget: { max_calls: 1, max_tokens: 128, max_cost_microunits: null },
  };
  const object = await modelRequestPreflight(source, draft);
  expect(object.disclosures.map(row => [row.resource_ref, row.preview]))
    .toEqual([["node:" + node.id, null], ["node:" + node.id, "Selected saved text"]]);
  const beat = await modelRequestPreflight(source, { ...draft, resource_refs: ["beat:saved-beat"] });
  expect(beat.disclosures.map(row => [row.resource_ref, row.preview]))
    .toEqual([["beat:saved-beat", null], ["beat:saved-beat", "Selected saved beat\nSelected objective"]]);
  expect(object.network_dispatched).toBe(false);
  expect(beat.network_dispatched).toBe(false);

  source.narrative.beats.push({ id: "saved-beat", label: "Unrelated narrative", objective: "Other content",
    audience_takeaway: "Unused", claim_ids: [], preferred_duration: null });
  await expect(modelRequestPreflight(source, { ...draft, resource_refs: ["beat:saved-beat"] })).rejects.toThrow("ambiguous");
  source.scenes[1].nodes[0].id = node.id;
  await expect(modelRequestPreflight(source, draft)).rejects.toThrow("ambiguous");
});

function unlockedMotionFixture() {
  const source = structuredClone(fixtureProject);
  const resource = "scene:" + source.scenes[0].id;
  source.locks = source.locks.filter(lock => lock.resource !== resource || lock.kind !== "timing");
  return source;
}

describe("creative project fixture", () => {
  it("uses stable unique scene identities and monotonic timeline positions", () => {
    const ids = new Set(fixtureProject.scenes.map((scene) => scene.id));
    expect(ids.size).toBe(fixtureProject.scenes.length);
    for (let index = 1; index < fixtureProject.scenes.length; index += 1) {
      const previous = fixtureProject.scenes[index - 1];
      const current = fixtureProject.scenes[index];
      expect(seconds(current.start)).toBe(seconds(previous.start) + seconds(previous.duration));
    }
  });

  it("declares portable deliverable aspect ratios", () => {
    expect(fixtureProject.deliverables.map((profile) => profile.name)).toEqual([
      "Master 16:9",
      "Vertical 9:16",
      "Square 1:1",
    ]);
    expect(fixtureProject.deliverables.every((profile) => profile.width > 0 && profile.height > 0)).toBe(true);
    expect(fixtureProject.deliverables.every((profile) => profile.framing_strategy === "replan")).toBe(true);
    expect(fixtureProject.deliverables.every((profile) => profile.frame_rate.num === "30" && profile.frame_rate.den === "1")).toBe(true);
    expect(fixtureProject.deliverables.every((profile) => profile.container === "mp4" && profile.color_space === "rec709")).toBe(true);
  });

  it("commits paired X/Y auto-keys as one semantic revision without changing base pose", async () => {
    const source = unlockedMotionFixture();
    const scene = source.scenes[0];
    const node = scene.nodes[0];
    const initialRevision = source.revision;
    const original = { x: node.x, y: node.y };
    const keyed = await applyChange(source, {
      type: "set_canvas_position_keyframe",
      scene_id: scene.id,
      node_id: node.id,
      at: rationalSeconds(2),
      x: original.x + 75,
      y: original.y + 55,
      interpolation: "ease_in_out",
    });
    expect(keyed.revision).toBe(initialRevision + 1);
    const result = keyed.scenes[0].nodes[0];
    expect({ x: result.x, y: result.y }).toEqual(original);
    const axes = result.keyframes.filter((key) =>
      ["x", "y"].includes(key.property) && seconds(key.at) === 2,
    );
    expect(axes.map((key) => [key.property, key.value])).toEqual([
      ["x", original.x + 75],
      ["y", original.y + 55],
    ]);
    const changed = await applyChange(keyed, {
      type: "set_canvas_position_keyframe",
      scene_id: scene.id,
      node_id: node.id,
      at: rationalSeconds(2),
      x: original.x + 125,
      y: original.y + 70,
      interpolation: "hold",
    });
    expect(changed.revision).toBe(initialRevision + 2);
    expect(changed.scenes[0].nodes[0].keyframes.filter((key) => seconds(key.at) === 2)).toHaveLength(2);
    await expect(applyChange(changed, {
      type: "set_canvas_position_keyframe",
      scene_id: scene.id,
      node_id: node.id,
      at: scene.duration,
      x: 15,
      y: 25,
      interpolation: "hold",
    })).rejects.toThrow("out of bounds");
    const locked = await applyChange(changed, {
      type: "set_node_property_lock",
      scene_id: scene.id,
      node_id: node.id,
      property: "position",
      locked: true,
    });
    await expect(applyChange(locked, {
      type: "set_canvas_position_keyframe",
      scene_id: scene.id,
      node_id: node.id,
      at: rationalSeconds(2.5),
      x: 140,
      y: 120,
      interpolation: "linear",
    })).rejects.toThrow("locked");
  });

  it("admits single and paired Canvas keys one exact tick before the exclusive end", async () => {
    const source = unlockedMotionFixture();
    const scene = source.scenes[0], node = scene.nodes[0];
    scene.beats = [];
    scene.duration = { num: "1", den: "1" };
    node.keyframes = [];
    const at = { num: "36028797018963968", den: "36028797018963969" };
    const target = { scene_id: scene.id, node_id: node.id };
    const key = { at, property: "opacity", value: 0.5, interpolation: "hold" } as const;
    const single = await applyChange(source, { type: "set_canvas_keyframe", ...target, keyframe: key });
    const pair = await applyChange(single, {
      type: "set_canvas_position_keyframe", ...target, at, x: 10, y: 20, interpolation: "hold",
    });
    expect(pair.scenes[0].nodes[0].keyframes.map(({ at, property }) => [at, property])).toEqual([
      [at, "x"], [at, "y"], [at, "opacity"],
    ]);
    await expect(applyChange(pair, { type: "set_canvas_keyframe", ...target, keyframe: { ...key, at: scene.duration } }))
      .rejects.toThrow("out of bounds");
    await expect(applyChange(pair, {
      type: "set_canvas_position_keyframe", ...target, at: scene.duration, x: 1, y: 2, interpolation: "hold",
    })).rejects.toThrow("out of bounds");
  });

  it("orders Canvas keys by their exact times even when Number gives both the same value", async () => {
    const source = unlockedMotionFixture();
    const scene = source.scenes[0], node = scene.nodes[0];
    const earlier = { num: "1", den: "1" };
    const later = { num: "36028797018963970", den: "36028797018963969" };
    node.keyframes = [{ at: later, property: "opacity", value: 0.5, interpolation: "hold" }];
    const saved = await applyChange(source, {
      type: "set_canvas_position_keyframe", scene_id: scene.id, node_id: node.id,
      at: earlier, x: 10, y: 20, interpolation: "hold",
    });
    expect(saved.scenes[0].nodes[0].keyframes.map(key => key.at)).toEqual([earlier, earlier, later]);
  });

  it("authors exactly four native-linear X/Y source keys in one revision from a saved FPS", async () => {
    const source = unlockedMotionFixture();
    const scene = source.scenes[0];
    scene.beats = [];
    const node = scene.nodes[0];
    const original = { x: node.x, y: node.y, revision: source.revision };
    const profile = source.deliverables[0];
    const authored = await applyChange(source, {
      type: "set_canvas_linear_position_motion",
      scene_id: scene.id,
      node_id: node.id,
      deliverable_id: profile.id,
      start_x: node.x - 80,
      start_y: node.y + 25,
      end_frame: 30,
    });
    expect(authored.revision).toBe(original.revision + 1);
    const result = authored.scenes[0].nodes[0];
    expect(result.x).toBe(original.x);
    expect(result.y).toBe(original.y);
    expect(result.keyframes).toEqual([
      { at: { num: "0", den: "1" }, property: "x", value: original.x - 80, interpolation: "linear" },
      { at: { num: "0", den: "1" }, property: "y", value: original.y + 25, interpolation: "linear" },
      { at: { num: "1", den: "1" }, property: "x", value: original.x, interpolation: "linear" },
      { at: { num: "1", den: "1" }, property: "y", value: original.y, interpolation: "linear" },
    ]);
    await expect(applyChange(authored, {
      type: "set_canvas_linear_position_motion",
      scene_id: scene.id, node_id: node.id, deliverable_id: profile.id,
      start_x: node.x - 40, start_y: node.y, end_frame: 30,
    })).rejects.toThrow("never overwrites existing keyframes");

    await expect(applyChange(source, {
      type: "set_canvas_linear_position_motion",
      scene_id: scene.id, node_id: node.id, deliverable_id: profile.id,
      start_x: node.x, start_y: node.y, end_frame: 30,
    })).rejects.toThrow("invalid native linear position");
    await expect(applyChange(source, {
      type: "set_canvas_linear_position_motion",
      scene_id: scene.id, node_id: node.id, deliverable_id: profile.id,
      start_x: node.x - 10, start_y: node.y, end_frame: 500,
    })).rejects.toThrow("endpoint must stay inside");

    const locked = await applyChange(source, {
      type: "set_node_property_lock", scene_id: scene.id, node_id: node.id,
      property: "position", locked: true,
    });
    await expect(applyChange(locked, {
      type: "set_canvas_linear_position_motion",
      scene_id: scene.id, node_id: node.id, deliverable_id: profile.id,
      start_x: node.x - 10, start_y: node.y, end_frame: 30,
    })).rejects.toThrow("locked");
  });

  it("never represents project truth only as color", () => {
    expect(["current", "stale", "unknown"]).toContain(fixtureProject.state);
    expect(fixtureProject.locks[0].kind).toBe("timing");
  });

  it("keeps semantic canvas and stored alternatives in the same versioned project model", () => {
    const first = fixtureProject.scenes[0];
    expect(first.camera.zoom).toBeGreaterThan(0);
    expect(first.nodes[0].coordinate_space).toBe("project_pixels");
    expect(first.nodes[0].property_locks).toEqual([]);

    const proposalSet = fixtureProject.proposal_sets[0];
    expect(proposalSet.proposals).toHaveLength(3);
    expect(new Set(proposalSet.proposals.map((proposal) => proposal.structure.join(" > "))).size).toBe(3);
    expect(proposalSet.base_revision + 1).toBe(fixtureProject.revision);
  });

  it("does not fake measured audio in the browser fixture", () => {
    expect(fixtureProject.audio.voice_tracks).toEqual([]);
    expect(fixtureProject.audio.transcript).toEqual([]);
    expect(fixtureProject.audio.cues.length).toBeGreaterThan(0);
    expect(fixtureProject.audio.cues.every((cue) =>
      cue.evidence === "manual" && cue.source_segment_id === null
    )).toBe(true);
  });

  it("reduces UI time values before they cross the application boundary", () => {
    expect(rationalSeconds(8)).toEqual({ num: "8", den: "1" });
    expect(rationalSeconds(1.5)).toEqual({ num: "3", den: "2" });
    expect(rationalSeconds(0)).toEqual({ num: "0", den: "1" });
    expect(() => rationalSeconds(Number.NaN)).toThrow("time must be finite");
  });

  it("keeps visual language policy explicit and versioned", () => {
    expect(fixtureProject.visual_language.version).toBe(1);
    expect(fixtureProject.visual_language.anti_slop_rules).toContain("No glassmorphism");
    expect(fixtureProject.visual_language.motion_grammar[0].reduced_motion).toBe("static_equivalent");
  });

  it("persists typed canvas keyframes with deterministic replacement and bounds", async () => {
    const project = structuredClone(fixtureProject);
    project.locks = [];
    const scene = project.scenes[0];
    const node = scene.nodes[0];

    const first = await applyChange(project, {
      type: "set_canvas_keyframe",
      scene_id: scene.id,
      node_id: node.id,
      keyframe: {
        at: rationalSeconds(0.5),
        property: "opacity",
        value: 0.6,
        interpolation: "ease_in_out",
      },
    });
    expect(first.scenes[0].nodes[0].keyframes).toEqual([
      {
        at: { num: "1", den: "2" },
        property: "opacity",
        value: 0.6,
        interpolation: "ease_in_out",
      },
    ]);

    const replaced = await applyChange(first, {
      type: "set_canvas_keyframe",
      scene_id: scene.id,
      node_id: node.id,
      keyframe: {
        at: rationalSeconds(0.5),
        property: "opacity",
        value: 0.35,
        interpolation: "hold",
      },
    });
    expect(replaced.scenes[0].nodes[0].keyframes).toHaveLength(1);
    expect(replaced.scenes[0].nodes[0].keyframes[0].value).toBe(0.35);
    expect(replaced.scenes[0].nodes[0].keyframes[0].interpolation).toBe("hold");

    await expect(applyChange(replaced, {
      type: "set_scene_duration",
      scene_id: scene.id,
      duration: rationalSeconds(0.5),
    })).rejects.toThrow("strand an authored keyframe");

    const removed = await applyChange(replaced, {
      type: "remove_canvas_keyframe",
      scene_id: scene.id,
      node_id: node.id,
      at: rationalSeconds(0.5),
      property: "opacity",
    });
    expect(removed.scenes[0].nodes[0].keyframes).toEqual([]);
  });

  it("does not fabricate Semwright runtime compatibility in browser mode", async () => {
    const runtime = await productionRuntimeCompatibility(fixtureProject);
    expect(runtime.status).toBe("browser_demo");
    expect(runtime.observed_version).toBeNull();
    expect(runtime.version_compatible).toBeNull();
    expect(runtime.connection_identity).toBeNull();
    expect(runtime.executable_sha256).toBeNull();
    expect(runtime.pinned_revision).toMatch(/^[0-9a-f]{40}$/);
  });

  it("does not fabricate canonical workflow evidence in browser mode", async () => {
    const overview = await workflowOverview(fixtureProject);
    expect(overview.status).toBe("browser_demo");
    expect(overview.connection_identity).toBeNull();
    expect(overview.traces).toEqual({ traces: [] });
    expect(overview.candidates).toEqual({ candidates: [] });
    expect(overview.patterns).toEqual({ patterns: [] });
    expect(overview.suggestions).toEqual({ suggestions: [] });
    expect(overview.proposals).toEqual({ proposals: [] });
    expect(overview.promotions).toEqual({ promotions: [] });
    await expect(
      workflowAction(fixtureProject, "promote", {
        candidate_id: "candidate-not-live",
        slug: "not-live",
      }),
    ).rejects.toThrow("desktop runtime");
  });

});
