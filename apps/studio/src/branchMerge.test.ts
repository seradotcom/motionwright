import { describe, expect, it } from "vitest";
import { applyChange } from "./api";
import { fixtureProject } from "./fixture";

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

describe("browser branch merge", () => {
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

describe("browser branch canvas authority", () => {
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
