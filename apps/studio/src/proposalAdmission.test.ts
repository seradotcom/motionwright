import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RichAlternativesView } from "./CreativeWorkspaces";
import { describe, expect, it } from "vitest";
import { applyChange } from "./api";
import { fixtureProject } from "./fixture";
import type { Proposal, ProposalSet } from "./types";

function fixture() {
  const project = structuredClone(fixtureProject);
  const sceneId = project.scenes[0].id;
  function proposal(objective: string): Proposal {
    return {
      id: crypto.randomUUID(), title: objective, rationale: "",
      structure: [objective],
      edits: [{ kind: "scene_objective", scene_id: sceneId, objective }],
    };
  }
  const set: ProposalSet = {
    id: crypto.randomUUID(), base_revision: project.revision,
    scope: { kind: "scene", scene_id: sceneId },
    search_budget: { candidates: 2, model_calls: 0, max_tokens: 0 },
    selected: null,
    proposals: [proposal("Trace a branching tree"), proposal("Compare two wavefronts")],
  };
  return { project, set, proposal };
}

describe("new proposal sets", () => {
  it("rejects an over-budget write and saves alternatives within budget", async () => {
    const { project, set, proposal } = fixture();
    const originalSets = structuredClone(project.proposal_sets);
    await expect(applyChange(project, {
      type: "add_proposal_set",
      proposal_set: { ...set, proposals: [...set.proposals, proposal("Start from a counterexample")] },
    })).rejects.toThrow("candidate budget");
    expect(project.proposal_sets).toEqual(originalSets);
    const saved = await applyChange(project, { type: "add_proposal_set", proposal_set: set });
    expect(saved.proposal_sets.at(-1)).toEqual(set);
  });

  it("rejects relabelled copies even when their edit keys are ordered differently", async () => {
    const { project, set } = fixture();
    const [first, second] = set.proposals;
    set.proposals[1] = {
      ...first, id: second.id, title: second.title, rationale: "A different label for the same approach",
      edits: [{ objective: first.title, scene_id: project.scenes[0].id, kind: "scene_objective" }],
    };
    await expect(applyChange(project, {
      type: "add_proposal_set", proposal_set: set,
    })).rejects.toThrow("same structure and edits");
  });
});


describe("proposal scopes in Alternatives", () => {
  it("shows the project set without a scene and preserves the default scene set", () => {
    const { project, set } = fixture();
    const sceneSet = {
      ...set,
      proposals: set.proposals.map(proposal => ({ ...proposal, title: "Scene strategy · " + proposal.title })),
    };
    const projectSet: ProposalSet = {
      ...set, id: crypto.randomUUID(), scope: { kind: "project" },
      proposals: set.proposals.map(proposal => ({ ...proposal, title: "Project strategy · " + proposal.title })),
    };
    project.revision += 1;
    project.proposal_sets = [sceneSet, projectSet];
    const render = (scene: typeof project.scenes[number] | null) =>
      renderToStaticMarkup(createElement(RichAlternativesView, { project, scene, commit: async () => {} }));

    const withoutScene = render(null);
    expect(withoutScene).toContain("Scope · Project");
    expect(withoutScene).toContain(projectSet.proposals[0].title);
    expect(withoutScene).not.toContain(sceneSet.proposals[0].title);

    const withOwner = render(project.scenes[0]);
    expect(withOwner).toContain(sceneSet.proposals[0].title);
    expect(withOwner).not.toContain(projectSet.proposals[0].title);
    expect(withOwner).toContain('value="' + projectSet.id + '"');

    const withOtherScene = render(project.scenes[1]);
    expect(withOtherScene).toContain(projectSet.proposals[0].title);
    expect(withOtherScene).not.toContain(sceneSet.proposals[0].title);
  });
});
