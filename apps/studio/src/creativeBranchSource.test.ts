import { describe, expect, it } from "vitest";
import { describeCreativeBranchSource } from "./CreativeBranchSource";
import { fixtureProject } from "./fixture";
import type { Branch, BranchState, ProposalSet } from "./types";

function savedStrategies() {
  const project = structuredClone(fixtureProject);
  const root = project.branches[0];
  root.head_revision = 8;
  const scene = project.scenes[0];
  const beat = { id: "original-beat", label: "Original propagation beat", objective: "Explain propagation",
    start: { num: "0", den: "1" }, duration: { num: "1", den: "1" } };
  const offer: ProposalSet = {
    id: "set", base_revision: 2, scope: { kind: "scene", scene_id: scene.id }, selected: "focal",
    search_budget: { candidates: 2, model_calls: 0, max_tokens: 0 },
    proposals: [{
      id: "focal", title: "Saved focal strategy", rationale: "Original structure", structure: ["first", "second", "third"],
      edits: [{ kind: "canvas_layout", layout: { scene_id: scene.id, beat_id: beat.id,
        node_ids: ["first", "second", "third"], template: "focus" } }],
    }],
  };
  const base: BranchState = {
    scenes: [{ ...scene, beats: [beat] }], markers: project.markers, locks: project.locks,
    deliverables: project.deliverables, brief: project.brief, narrative: project.narrative,
    audio: project.audio, visual_language: project.visual_language, proposal_sets: [offer], model_invocations: [],
  };
  const selected: Branch = { ...root, id: "proposal", name: "Proposal branch", parent_branch: root.id,
    base_revision: 4, head_revision: 12, creative_origin: { kind: "selected_proposal", proposal_set_id: "set", proposal_id: "focal" } };
  const combined: Branch = { ...root, id: "combined", name: "Combined branch", parent_branch: root.id,
    base_revision: 8, head_revision: 9, creative_origin: { kind: "combined", donor_branch_id: selected.id, donor_head_revision: 5 } };
  project.branches = [root, selected, combined];
  project.revision = 12;
  project.proposal_sets = [];
  const current = { ...base, proposal_sets: [], scenes: [{ ...scene, beats: [] }] };
  project.branch_workspaces = [
    { branch_id: selected.id, base_revision: selected.base_revision, base_state: base, current_state: current },
    { branch_id: combined.id, base_revision: combined.base_revision, base_state: current, current_state: current },
  ];
  return { project, root, selected, combined };
}

describe("creative branch source", () => {
  it("reads the selected proposal from the retained base after later changes removed it from the current branch", () => {
    const { project, root, selected } = savedStrategies();
    expect(describeCreativeBranchSource(project, selected)).toEqual({
      kind: "selected_proposal", base: { name: root.name, revision: 4 }, title: "Saved focal strategy",
      beat: "Original propagation beat", offeredAt: 2, generated: 1,
      budget: { candidates: 2, model_calls: 0, max_tokens: 0 },
    });
    expect(describeCreativeBranchSource(project, root)).toBeNull();
    expect(describeCreativeBranchSource(project, { ...selected, creative_origin: {
      kind: "selected_proposal", proposal_set_id: "set", proposal_id: "other",
    } })).toBeNull();
  });

  it("shows the original donor revision independently of its newer live head and rejects a mismatching origin", () => {
    const { project, root, selected, combined } = savedStrategies();
    expect(describeCreativeBranchSource(project, combined)).toEqual({
      kind: "combined", base: { name: root.name, revision: 8 }, donor: { name: selected.name, revision: 5 },
    });
    expect(describeCreativeBranchSource(project, { ...combined, creative_origin: {
      kind: "combined", donor_branch_id: selected.id, donor_head_revision: 12,
    } })).toBeNull();
  });
});
