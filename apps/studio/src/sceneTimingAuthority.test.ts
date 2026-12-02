import { describe, expect, it } from "vitest";
import { applyChange } from "./api";
import { fixtureProject } from "./fixture";
import type { Change, Project } from "./types";

// The browser implementation is only a parity layer. These assertions are
// paired with domain + real StudioService close/reopen tests in this proposal.
const original = () => {
  const project = structuredClone(fixtureProject);
  project.locks = [];
  return project;
};
const changes = ["duration", "reorder"] as const;
function timingChange(project: Project, kind: typeof changes[number]): Change {
  return kind === "duration"
    ? { type: "set_scene_duration", scene_id: project.scenes[0].id, duration: { num: "8", den: "1" } }
    : { type: "move_scene", scene_id: project.scenes[0].id, to_index: 1 };
}

describe("general scene timing respects affected resource authority", () => {
  for (const kind of changes) for (const resource of ["project", "downstream"] as const) {
    it(`${kind} cannot move ${resource} locked timing and leaves the source exact`, async () => {
      const source = original();
      const locked = await applyChange(source, {
        type: "set_lock", resource: resource === "project" ? "project:" + source.id : "scene:" + source.scenes[1].id,
        kind: "timing", note: "Keep this approved timing exact",
      });
      const before = structuredClone(locked);
      await expect(applyChange(locked, timingChange(locked, kind))).rejects.toThrow("resource is locked");
      expect(locked).toEqual(before);
    });
  }

  it("a lock on an unchanged prefix does not prohibit an unlocked later duration", async () => {
    const source = original();
    const locked = await applyChange(source, { type: "set_lock", resource: "scene:" + source.scenes[0].id, kind: "timing", note: "Prefix" });
    const before = structuredClone(locked);
    const saved = await applyChange(locked, { type: "set_scene_duration", scene_id: locked.scenes[1].id, duration: { num: "10", den: "1" } });
    expect(saved.scenes[0]).toEqual(before.scenes[0]);
    expect(saved.scenes[1].duration).toEqual({ num: "10", den: "1" });
    expect(saved.scenes[2].start).toEqual({ num: "17", den: "1" });
    expect(locked).toEqual(before);
  });

  it("resizes on the saved clock while keeping gaps and an unchanged locked prefix", async () => {
    const project = original();
    project.scenes[0].start = { num: "1", den: "2" };
    project.scenes[1].start = { num: "9", den: "1" };
    project.scenes[2].start = { num: "20", den: "1" };
    project.scenes[3].start = { num: "34", den: "1" };
    const locked = await applyChange(project, {
      type: "set_lock", resource: "scene:" + project.scenes[0].id, kind: "timing", note: "Keep the lead-in",
    });
    const before = structuredClone(locked), duration = { num: "19", den: "2" };
    const saved = await applyChange(locked, { type: "set_scene_duration", scene_id: locked.scenes[1].id, duration });
    expect(saved.scenes[0]).toEqual(before.scenes[0]);
    expect(saved.scenes[1]).toEqual({ ...before.scenes[1], duration });
    expect(saved.scenes.slice(2).map(scene => scene.start)).toEqual([
      { num: "41", den: "2" }, { num: "69", den: "2" },
    ]);
    expect(saved.audio).toEqual(before.audio);
    expect(saved.locks).toEqual(before.locks);
    expect(locked).toEqual(before);
  });

  it("reorders only the affected slots and preserves gaps on the saved clock", async () => {
    let project = original();
    const [prefix, left, right, suffix] = project.scenes;
    prefix.start = {num:"1",den:"2"};
    left.start = {num:"9",den:"1"};
    right.start = {num:"41",den:"2"};
    suffix.start = {num:"34",den:"1"};
    for (const id of [prefix.id,suffix.id]) {
      project = await applyChange(project,{type:"set_lock",resource:"scene:"+id,kind:"timing",note:"Keep adjacent scope"});
    }
    const before = structuredClone(project);
    const saved = await applyChange(project,{type:"move_scene",scene_id:left.id,to_index:2});
    expect(saved.scenes).toEqual([
      before.scenes[0],
      {...before.scenes[2],start:{num:"9",den:"1"}},
      {...before.scenes[1],start:{num:"47",den:"2"}},
      before.scenes[3],
    ]);
    expect(saved.locks).toEqual(before.locks);
    expect(project).toEqual(before);
    const restored = await applyChange(saved,{type:"move_scene",scene_id:left.id,to_index:1});
    expect(restored.scenes).toEqual(before.scenes);
  });

  it("appends a scene at the exact saved end after a fractional gap", async () => {
    const project = original();
    const last = project.scenes.at(-1)!;
    last.start = { num: "143", den: "3" };
    last.duration = { num: "8", den: "1" };
    const before = structuredClone(project);
    const saved = await applyChange(project, {
      type: "add_scene", name: "Closing", objective: "Close on the saved clock", duration_seconds: 2,
    });
    expect(saved.scenes.slice(0, -1)).toEqual(before.scenes);
    expect(saved.scenes.at(-1)?.start).toEqual({ num: "167", den: "3" });
    expect(project).toEqual(before);
  });

  it.each(["9223372036854775807", "9223372036854775806"])(
    "refuses an append outside the saved rational range from %s", async start => {
      const project = original();
      const last = project.scenes.at(-1)!;
      last.start = { num: start, den: "1" };
      last.duration = { num: "1", den: "1" };
      const before = structuredClone(project);
      const verdict = await applyChange(project, {
        type: "add_scene", name: "Closing", objective: "No wrap", duration_seconds: 1,
      }).then(() => "accepted", (error: unknown) => String(error));
      expect(verdict).toMatch(/exact input range/);
      expect(project).toEqual(before);
    },
  );

  it("a lock on an unchanged suffix does not prohibit reordering earlier scenes", async () => {
    const source = original();
    const locked = await applyChange(source, { type: "set_lock", resource: "scene:" + source.scenes[2].id, kind: "timing", note: "Suffix" });
    const before = structuredClone(locked);
    const saved = await applyChange(locked, timingChange(locked, "reorder"));
    expect(saved.scenes.map(scene => scene.id)).toEqual([before.scenes[1].id, before.scenes[0].id, ...before.scenes.slice(2).map(scene => scene.id)]);
    expect(saved.scenes[2]).toEqual(before.scenes[2]);
    expect(locked).toEqual(before);
  });

  it("fractional duration and reorder keep reduced rational starts exact", async () => {
    const source = original(), before = structuredClone(source);
    const timed = await applyChange(source, { type: "set_scene_duration", scene_id: source.scenes[0].id, duration: { num: "22", den: "3" } });
    expect(timed.scenes[1].start).toEqual({ num: "22", den: "3" });
    expect(timed.scenes[2].start).toEqual({ num: "49", den: "3" });
    const reordered = await applyChange(timed, timingChange(timed, "reorder"));
    expect(reordered.scenes[1].start).toEqual({ num: "9", den: "1" });
    expect(reordered.scenes[2].start).toEqual({ num: "49", den: "3" });
    expect(source).toEqual(before);
  });
});
