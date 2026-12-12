import { describe, expect, it } from "vitest";
import { createAssistantPlanningRequest, createAssistantRequest } from "./assistantExchange";
import { fixtureProject } from "./fixture";
import type { Project } from "./types";

function withBrief(brief: Partial<Project["brief"]>): Project {
  return { ...fixtureProject, brief: { ...fixtureProject.brief, ...brief } };
}

describe("Agent requests carry the project brief", () => {
  it("sends objective, audience, constraints and exclusions with scene requests", () => {
    const project = withBrief({ objective: "Show the craft", audience: "Editors", constraints: ["Under 40 s"], exclusions: ["No stock footage"] });
    const scene = project.scenes[0]!;
    const request = JSON.parse(createAssistantRequest(project, scene, null, 0, "Tighten the title"));
    expect(request.brief).toEqual({ objective: "Show the craft", audience: "Editors", constraints: ["Under 40 s"], exclusions: ["No stock footage"] });
    expect(request.scene.objective).toBe(scene.objective);
  });

  it("sends the brief with planning requests and leaves empty fields out", () => {
    const project = withBrief({ objective: "Show the craft", audience: " ", constraints: [], exclusions: [] });
    const request = JSON.parse(createAssistantPlanningRequest(project, 0, "Add a closing scene", [], "new-scene"));
    expect(request.brief).toEqual({ objective: "Show the craft" });
  });

  it("omits the brief when it is empty", () => {
    const project = withBrief({ objective: "", audience: "", constraints: [], exclusions: [] });
    const request = JSON.parse(createAssistantPlanningRequest(project, 0, "Add a closing scene", [], "new-scene"));
    expect(request).not.toHaveProperty("brief");
  });
});
