import { describe, expect, it } from "vitest";
import { boardTargetFromRequest, readAssistantBoardProposal, readAssistantObjectiveProposal, readAssistantPlanningProposal, readAssistantProposal } from "../assistantExchange";
import { fixtureBootstrap } from "../fixture";
import { activityText } from "../settings/AgentBridgeSettings";
import type { Project } from "../types";
import { relativeTime, type InboxItem } from "./agentBridgeApi";
import { setupSnippet } from "./agentCatalog";
import { proposalCurrent, proposalRowState } from "./ProposalTray";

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
  if (scope.length) open.nodes = scope.map((item, index) => ({ ...structuredClone(first.nodes[index] ?? first.nodes[0]),
    id: item.id, name: item.name, kind: item.kind, text: item.text, ...item.transform }));
  project.scenes = [open, { ...structuredClone(second ?? first), id: "scene-close", name: "Close", objective: "Ask" }];
  return project;
}

function readWithStudio(item: Case) {
  const project = projectFor(item.request);
  const raw = JSON.stringify(item.proposal);
  const scene = project.scenes[0];
  switch (item.request.schema) {
    case "motionwright.assistant-request/1": return readAssistantProposal(raw, project, scene, null);
    case "motionwright.assistant-objective-request/1": return readAssistantObjectiveProposal(raw, project, scene);
    case "motionwright.assistant-new-scene-request/1": return readAssistantPlanningProposal(raw, project, "new-scene");
    case "motionwright.assistant-board-request/1": return readAssistantBoardProposal(raw, boardTargetFromRequest(item.request));
    default: return readAssistantPlanningProposal(raw, project, "scene-order");
  }
}

describe("shared proposal fixtures", () => {
  const files = readdirSync(fixtureDir).filter((name: string) => name.endsWith(".json"));
  it("cover every proposal kind", () => expect(files.length).toBeGreaterThanOrEqual(18));
  for (const file of files) it("reads " + file + " the same way as the bridge", () => {
    const item = JSON.parse(readFileSync(new URL(file, fixtureDir), "utf8")) as Case;
    if (item.expect === "valid") expect(() => readWithStudio(item)).not.toThrow();
    else if (item.expect === "SCHEMA") expect(() => readWithStudio(item)).toThrow();
    else expect(() => readWithStudio(item)).toThrow(item.expect);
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
