import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { BridgeConnection, BridgeState, DetectedAgent } from "./agentBridgeApi";
import { middleCut } from "./ConnectAgentDialog";
import RunnerChip, { chipName, chipTooltip } from "./RunnerChip";
import {
  agentRunner, agentRunnersFrom, connectionStatus, defaultRunnerId, manualRunners, modelLabel, noAgentRunner, resolveRunner, runnerFooter,
} from "./agentRunners";

const connection = (over: Partial<BridgeConnection> = {}): BridgeConnection => ({
  id: "c1", client: "Claude Code", read_scope: "attached_items", can_draft_projects: false,
  created_at_ms: 1, revoked_at_ms: null, last_used_ms: 50, reported_model: null, ...over,
});
const state = (connections: BridgeConnection[], over: Partial<BridgeState> = {}): BridgeState => ({
  enabled: true, server_command: "/app/motionwright-mcp", server_available: true, connections, ...over,
});
const detected = (over: Partial<DetectedAgent>): DetectedAgent => ({
  id: "claude-code", label: "Claude Code", found: true, path: "/bin/claude", version: "1.0.0",
  acp_ready: false, adapter_package: null, adapter_install_command: null, ...over,
});

describe("where a request goes", () => {
  it("starts with no agent in the desktop app and as a file in the browser preview", () => {
    expect(defaultRunnerId(true)).toBe("none");
    expect(defaultRunnerId(false)).toBe("request-file");
    expect(resolveRunner(null, null, null, true)).toBe(noAgentRunner);
    expect(resolveRunner(null, null, null, false).id).toBe("request-file");
  });

  it("keeps a manual choice made before agents existed", () => {
    expect(resolveRunner("chat-app", null, state([]), true).id).toBe("chat-app");
    expect(resolveRunner("studio-server", null, state([]), true)).toBe(noAgentRunner);
  });

  it("keeps a chosen agent's name while the bridge is read, then falls back once it is gone", () => {
    const checking = resolveRunner("agent:c1", "Codex", null, true);
    expect(checking.kind).toBe("agent");
    expect(checking.chipLabel).toBe("Codex");
    expect(checking.status).toEqual({ state: "checking" });
    expect(resolveRunner("agent:c1", "Codex", state([connection()]), true).connectionId).toBe("c1");
    expect(resolveRunner("agent:c1", "Codex", state([connection({ revoked_at_ms: 9 })]), true)).toBe(noAgentRunner);
    expect(resolveRunner("agent:c1", "Codex", state([connection()]), false).id).toBe("request-file");
  });

  it("says connected only after first contact and names every reason it is unavailable", () => {
    expect(connectionStatus(state([]), connection())).toEqual({ state: "connected" });
    expect(connectionStatus(state([]), connection({ last_used_ms: null }))).toEqual({ state: "waiting" });
    expect(connectionStatus(state([], { enabled: false }), connection())).toEqual({ state: "unavailable", reason: "Access is off" });
    expect(connectionStatus(state([], { server_available: false }), connection()))
      .toEqual({ state: "unavailable", reason: "The Studio server file is missing. Reinstall Motionwright." });
    expect(connectionStatus(state([]), connection(), [detected({ found: false })]))
      .toEqual({ state: "unavailable", reason: "Not found on this computer" });
    expect(connectionStatus(state([]), connection({ revoked_at_ms: 3 }))).toEqual({ state: "unavailable", reason: "Disconnected" });
  });

  it("lists live agents most recently seen first", () => {
    const list = agentRunnersFrom(state([
      connection({ id: "old", last_used_ms: 10 }),
      connection({ id: "gone", revoked_at_ms: 5 }),
      connection({ id: "new", client: "Codex", last_used_ms: 90 }),
    ]));
    expect(list.map(item => item.connectionId)).toEqual(["new", "old"]);
    expect(agentRunnersFrom(null)).toEqual([]);
  });

  it("keeps a reported model as one short line of text", () => {
    expect(modelLabel("  Sonnet\n 5.5 ")).toBe("Sonnet 5.5");
    expect(modelLabel("   ")).toBeNull();
    expect(modelLabel("x".repeat(200))?.length).toBe(80);
  });

  it("shares with a connected agent and says when it has not been in contact yet", () => {
    const waiting = agentRunner(connection({ last_used_ms: null }), { state: "waiting" });
    expect(waiting.sendLabel).toBe("Share request");
    expect(waiting.preparedNotice(3)).toBe("Request 3 is shared. Claude Code has not contacted the Studio yet.");
    expect(runnerFooter(waiting)).toContain("has not contacted the Studio yet");
    expect(noAgentRunner.sendLabel).toBe("Choose where to send");
    expect(runnerFooter(noAgentRunner)).toBe("Connect an agent, or send the request yourself as a file or as text.");
  });
});

describe("the destination chip", () => {
  const html = (runner = noAgentRunner) => renderToStaticMarkup(<RunnerChip runner={runner} />);

  it("offers to connect an agent when none is chosen", () => {
    const markup = html();
    expect(markup).toContain("Where this request runs: no agent connected");
    expect(markup).toContain("Connect an agent");
    expect(markup).toContain('data-state="none"');
  });

  it("names each state for assistive technology and in its tooltip", () => {
    const connected = agentRunner(connection({ reported_model: "Sonnet 5.5" }), { state: "connected" });
    expect(chipName(connected)).toBe("Claude Code, model Sonnet 5.5");
    expect(chipName(agentRunner(connection(), { state: "waiting" }))).toBe("Claude Code, waiting for first contact");
    const off = agentRunner(connection(), { state: "unavailable", reason: "Access is off" });
    expect(chipName(off)).toBe("Claude Code, unavailable");
    expect(chipTooltip(off)).toBe("Access is off");
    expect(chipName(manualRunners[0])).toBe("Request file");
    expect(html(manualRunners[1])).toContain("As text");
  });

  it("draws a model the agent reported as text, never as markup", () => {
    const markup = html(agentRunner(connection({ reported_model: "<b>Opus</b>" }), { state: "connected" }));
    expect(markup).toContain("&lt;b&gt;Opus&lt;/b&gt;");
    expect(markup).not.toContain("<b>Opus</b>");
  });

  it("never claims a plan, a send or a readiness it cannot know", () => {
    for (const runner of [noAgentRunner, ...manualRunners, agentRunner(connection(), { state: "connected" })]) {
      const markup = html(runner);
      expect(markup).not.toMatch(/\bReady\b|>Send</);
    }
  });
});

describe("connect dialog details", () => {
  it("cuts a long path in the middle so both ends stay visible", () => {
    const cut = middleCut("C:/Users/someone/AppData/Roaming/npm/node_modules/agent/bin/agent.exe", 30);
    expect(cut).toHaveLength(30);
    expect(cut.startsWith("C:/Users")).toBe(true);
    expect(cut.endsWith("agent.exe")).toBe(true);
    expect(middleCut("short")).toBe("short");
  });
});
