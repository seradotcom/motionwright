import { describe, expect, it } from "vitest";
import { boardTargetFromRequest, readAssistantBoardProposal, readAssistantObjectiveProposal, readAssistantPlanningProposal, readAssistantProposal } from "../assistantExchange";
import { fixtureBootstrap } from "../fixture";
import { activityText } from "../settings/AgentBridgeSettings";
import type { Project } from "../types";
import { relativeTime, type InboxItem } from "./agentBridgeApi";
import { setupSnippet } from "./agentCatalog";
import { proposalCurrent, proposalRowState } from "./ProposalTray";
import { createSceneCodeRequest, readSceneCodeProposal, sceneLimits } from "./sceneCode";

type NodeFs = { readdirSync(path: URL): string[]; readFileSync(path: URL, encoding: "utf8"): string };
const fsModule = "node:fs";
const { readdirSync, readFileSync } = await import(/* @vite-ignore */ fsModule) as NodeFs;
const fixtureDir = new URL("../../../../crates/agent-bridge/fixtures/proposals/", import.meta.url);
type Case = { request: Record<string, any>; proposal: unknown; expect: string };

/** A project shaped like the fixtures' requests, built from the Studio's own fixture. */
function projectFor(request: Record<string, any>): Project {
  const project = structuredClone(fixtureBootstrap.project);
  const { source } = request;
  Object.assign(project, { id: source.project_id, generation: source.generation, active_branch: source.branch_id, revision: source.revision });
  const [first, second] = project.scenes;
  const open = { ...structuredClone(first), id: "scene-open", name: "Opening", objective: "Hook the viewer" };
  const scope: any[] = Array.isArray(request.scope) ? request.scope : [];
  if (Array.isArray(request.scenes) && request.scenes.some(item => item.code)) {
    project.scenes = request.scenes.map(item => ({ ...structuredClone(first), id: item.id, name: item.name, objective: item.objective, nodes: [] }));
    project.production_design = { ...project.production_design!, free_scenes: request.scenes.filter(item => item.code).map(({ id, code }) => ({
      scene_id: id, current: { number: code.version, author: "agent" as const, note: code.note,
        source: { engine: code.engine, entry: code.entry, files: code.files, controls: code.controls } } })) };
    return project;
  }
  if (scope.length) open.nodes = scope.map((item, index) => ({ ...structuredClone(first.nodes[index] ?? first.nodes[0]),
    id: item.id, name: item.name, kind: item.kind, text: item.text, ...item.transform }));
  project.scenes = [open, { ...structuredClone(second ?? first), id: "scene-close", name: "Close", objective: "Ask" }];
  return project;
}

/** The Studio leaves those parts out and says why in its own words; the bridge refuses them. */
const outsideLimits: Record<string, string> = {
  "You did not ask to change this scene.": "not one of the scenes that may change",
  "You asked to keep its length.": "keeps its length",
  "It would move the voice of the scenes after it.": "only go at the end",
};

function readWithStudio(item: Case) {
  const project = projectFor(item.request);
  const raw = JSON.stringify(item.proposal);
  const scene = project.scenes[0];
  switch (item.request.schema) {
    case "motionwright.assistant-request/1": return readAssistantProposal(raw, project, scene, null);
    case "motionwright.assistant-objective-request/1": return readAssistantObjectiveProposal(raw, project, scene);
    case "motionwright.assistant-new-scene-request/1": return readAssistantPlanningProposal(raw, project, "new-scene");
    case "motionwright.assistant-board-request/1": return readAssistantBoardProposal(raw, boardTargetFromRequest(item.request));
    case "motionwright.assistant-scene-code-request/1": {
      const { refused } = readSceneCodeProposal(raw, project, item.request.limits);
      if (refused.length) throw new Error(outsideLimits[refused[0]!.why]);
      return;
    }
    default: return readAssistantPlanningProposal(raw, project, "scene-order");
  }
}

/** Read here without an objection: the app answers these when the scenes open, before anything is applied. */
const saidOnOpening = ["was not shared", "appears 0 times", "not a usable file name", "how many seconds", "not in the project"];

describe("shared proposal fixtures", () => {
  const files = readdirSync(fixtureDir).filter((name: string) => name.endsWith(".json"));
  it("cover every proposal kind", () => expect(files.length).toBeGreaterThanOrEqual(18));
  for (const file of files) it("reads " + file + " the same way as the bridge", () => {
    const item = JSON.parse(readFileSync(new URL(file, fixtureDir), "utf8")) as Case;
    const sceneCode = item.request.schema === "motionwright.assistant-scene-code-request/1";
    if (item.expect === "valid" || (sceneCode && saidOnOpening.includes(item.expect))) expect(() => readWithStudio(item)).not.toThrow();
    else if (item.expect === "SCHEMA") expect(() => readWithStudio(item)).toThrow();
    else expect(() => readWithStudio(item)).toThrow(item.expect);
  });
});

describe("scene code requests", () => {
  const project = structuredClone(fixtureBootstrap.project);
  const [scene] = project.scenes;
  project.production_design = { ...project.production_design!, free_scenes: [{ scene_id: scene!.id, current: { number: 2, author: "person", note: "Mine",
    source: { engine: "html", entry: "index.html", files: [{ path: "index.html", text: "<h1>Hi</h1>" }] } },
    adjustments: [{ target: { kind: "element", selector: "h1" }, label: "Title", property: "x", value: 20 }] }] };
  it("give the agent the code it has to continue from, with what was changed by hand", () => {
    const request = JSON.parse(createSceneCodeRequest(project, [scene!.id], 1, "Make it faster"));
    expect(request.scenes).toHaveLength(1);
    expect(request.scenes[0].code).toMatchObject({ version: 2, files: [{ path: "index.html", text: "<h1>Hi</h1>" }], adjustments: [{ property: "x", value: 20 }] });
    expect(request.film.formats[0]).toMatchObject({ width: 1920, height: 1080 });
    expect(request.guide).toContain("# Writing a scene");
    expect(JSON.parse(createSceneCodeRequest(project, null, 1, "All of it")).scenes).toHaveLength(project.scenes.length);
  });
  it("name only the media that was attached", () => {
    const names = project.assets.map(asset => asset.name);
    const raw = createSceneCodeRequest(project, null, 0, "Go");
    expect(names.some(name => raw.includes(JSON.stringify(name)))).toBe(false);
  });
});

describe("limits of a request", () => {
  const project = { ...structuredClone(fixtureBootstrap.project), locks: [] } as Project, [first, second] = project.scenes;
  const proposal = (scenes: object[]) => JSON.stringify({ schema: "motionwright.assistant-scene-code-proposal/1", rationale: "Livelier", scenes,
    source: { project_id: project.id, generation: project.generation, branch_id: project.active_branch, revision: project.revision } });
  const code = { files: [{ path: "index.html", text: "<h1>Hi</h1>" }] };
  it("are not sent when none were set", () => {
    expect(sceneLimits(project, null, [])).toBeUndefined();
    expect(JSON.parse(createSceneCodeRequest(project, null, 0, "Go"))).not.toHaveProperty("limits");
  });
  it("leave out what is outside and keep the rest", () => {
    const read = readSceneCodeProposal(proposal([{ scene_id: first!.id, note: "", code }, { scene_id: second!.id, note: "", code },
      { new: { name: "Extra" }, seconds: 2, note: "", code }]), project, sceneLimits(project, [first!.id], []));
    expect(read.scenes.map(scene => scene.scene_id)).toEqual([first!.id]);
    expect(read.refused.map(item => item.name)).toEqual([second!.name, "Extra"]);
  });
  it("keep the length of the film", () => {
    const limits = sceneLimits(project, null, ["length"]);
    expect(limits).toMatchObject({ fixed_seconds: project.scenes.map(scene => scene.id), new_scenes: "none" });
    const read = readSceneCodeProposal(proposal([{ scene_id: first!.id, seconds: 9, note: "", code }, { scene_id: second!.id, note: "", code }]), project, limits);
    expect(read.scenes.map(scene => scene.scene_id)).toEqual([second!.id]);
  });
  it("respect a locked scene without being asked", () => {
    const locked = { ...project, locks: [{ id: "lock", resource: "scene:" + first!.id, kind: "content" as const, note: "" }] } as Project;
    expect(readSceneCodeProposal(proposal([{ scene_id: first!.id, note: "", code }]), locked).refused[0]!.why).toBe("You locked this scene.");
  });
});

describe("setup snippets", () => {
  const command = "C:\\Program Files\\Motionwright\\motionwright-mcp.exe";
  it("keep Windows paths with spaces intact in every format", () => {
    expect(setupSnippet("claude-code", command, "mwc_k").text)
      .toBe("claude mcp add --scope user --env MOTIONWRIGHT_CONNECTION=mwc_k motionwright -- \"C:\\Program Files\\Motionwright\\motionwright-mcp.exe\"");
    expect(setupSnippet("codex", command, "mwc_k").text).toContain("command = 'C:\\Program Files\\Motionwright\\motionwright-mcp.exe'");
    expect(JSON.parse(setupSnippet("gemini-cli", command, "mwc_k").text).motionwright).toEqual({ command, env: { MOTIONWRIGHT_CONNECTION: "mwc_k" } });
    expect(JSON.parse(setupSnippet("opencode", command, "mwc_k").text).motionwright.command).toEqual([command]);
  });
  it("say where each snippet goes", () => {
    expect(setupSnippet("codex", "/usr/bin/motionwright-mcp", "k").where).toBe("Add this to ~/.codex/config.toml.");
    expect(setupSnippet("other", "/usr/bin/motionwright-mcp", "k").text).toContain("Environment variable: MOTIONWRIGHT_CONNECTION");
  });
});

describe("proposal tray states", () => {
  const project = fixtureBootstrap.project;
  const item = (state: InboxItem["state"], revision = project.revision): InboxItem => ({
    proposal_id: "p", project_id: project.id, request_id: null, kind: "objects", connection_id: "c", client: "Codex", summary: "s",
    created_at_ms: 0, state, reviewed_at_ms: null,
    proposal: { source: { project_id: project.id, generation: project.generation, branch_id: project.active_branch, revision } },
  });
  it("only a proposal on the open revision waits for review", () => {
    expect(proposalCurrent(item("waiting_for_review"), project)).toBe(true);
    expect(proposalRowState(item("waiting_for_review"), true).label).toBe("Waiting for review");
    expect(proposalCurrent(item("waiting_for_review", project.revision - 1), project)).toBe(false);
    expect(proposalRowState(item("waiting_for_review", 0), false).label).toBe("Out of date");
    expect(proposalRowState(item("withdrawn"), true).label).toBe("Withdrawn by the agent");
  });
});

describe("activity and time", () => {
  it("names refusals plainly", () => {
    expect(activityText({ at_ms: 0, connection_id: null, client: null, action: "submit_proposal", project_id: null, outcome: "refused", detail: "StaleSource" }))
      .toBe("Refused: proposal out of date");
    expect(activityText({ at_ms: 0, connection_id: null, client: null, action: "get_request", project_id: null, outcome: "ok", detail: null }))
      .toBe("Read a request");
  });
  it("uses words, not timestamps", () => {
    expect(relativeTime(0, 30_000)).toBe("Just now");
    expect(relativeTime(0, 2 * 3_600_000)).toBe("2 hours ago");
  });
});
