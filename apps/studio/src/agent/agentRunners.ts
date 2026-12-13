import { useEffect, useMemo, useState } from "react";
import { bridgeAvailable, useBridgeState, type BridgeConnection, type BridgeState, type DetectedAgent } from "./agentBridgeApi";

/**
 * Where an Agent request goes. The Studio itself runs no model: each runner
 * says honestly what happens to the request when the person sends it.
 *
 * - `none`: nothing chosen yet. The desktop app starts here and offers to
 *   connect an agent.
 * - `request-file`, `chat-app`: the person carries the request themselves.
 * - `agent:<connection id>`: an agent on this computer that reads the
 *   requests shared with it through the local bridge.
 */
export type ManualRunnerId = "request-file" | "chat-app";
export type AgentRunnerId = "none" | ManualRunnerId | `agent:${string}`;

/**
 * What the Studio can truthfully say about a connection. "Connected" means it
 * was set up, access is on, and the agent contacted the Studio at least once;
 * it does not mean the agent is running now.
 */
export type ConnectionStatus =
  | { state: "connected" }
  | { state: "waiting" }
  | { state: "checking" }
  | { state: "unavailable"; reason: string };

export type AgentRunner = {
  id: AgentRunnerId;
  kind: "none" | "manual" | "agent";
  /** Accessible name of the destination, after "Where this request runs: ". */
  label: string;
  /** What the composer chip shows. */
  chipLabel: string;
  /** The row in the chip's menu and in Settings. */
  menuLabel: string;
  menuDescription: string;
  description: string;
  /** Accessible name and tooltip of the send button. */
  sendLabel: string;
  /** Status line after a request is prepared. */
  preparedNotice: (index: number) => string;
  connectionId?: string;
  status?: ConnectionStatus;
  /** The model the agent reported. Untrusted plain text. */
  model?: string | null;
  lastSeenMs?: number | null;
  readScope?: BridgeConnection["read_scope"];
};

export const manualRunners: readonly AgentRunner[] = [
  {
    id: "request-file", kind: "manual", label: "Request file", chipLabel: "As a file",
    menuLabel: "As a file",
    menuDescription: "Saves a request file. Open it in the agent you already use, then import its changes.",
    description: "Saves a file you run in your own agent. Import the changes when it finishes.",
    sendLabel: "Prepare request",
    preparedNotice: index => "Request " + index + " prepared locally and ready to download.",
  },
  {
    id: "chat-app", kind: "manual", label: "Chat app", chipLabel: "As text",
    menuLabel: "As text",
    menuDescription: "Copies the request. Paste it into any chat assistant, then paste the answer back.",
    description: "Copies the request as text for any chat assistant.",
    sendLabel: "Copy request",
    preparedNotice: index => "Request " + index + " copied. Paste it into your chat app, then paste the answer in Change files.",
  },
];
/** Kept for Settings and onboarding, which list the ways that need no connection. */
export const agentRunners = manualRunners;

export const noAgentRunner: AgentRunner = {
  id: "none", kind: "none", label: "no agent connected", chipLabel: "Connect an agent",
  menuLabel: "Connect an agent", menuDescription: "Use the agent you already have on this computer.",
  description: "Connect an agent, or send the request yourself.",
  sendLabel: "Choose where to send",
  preparedNotice: () => "",
};

/** What is not in this version, said once instead of a row per missing feature. */
export const agentNotYetAvailable = "Sending from the Studio to an agent, your own API key, a local model, connectors and dictation are not available yet.";

export const agentRunnerFooter = "The Studio runs no model, and nothing is sent until you send it yourself.";
export const noAgentFooter = "Connect an agent, or send the request yourself as a file or as text.";
export const connectedFooter = (client: string) =>
  client + " reads the requests you share and sends what it reads to its own provider. Nothing changes until you review it.";
export const waitingFooter = (client: string) =>
  client + " has not contacted the Studio yet. Finish its setup, then ask it to check Motionwright.";

export const unavailableFooter = (client: string, reason: string) =>
  client + " cannot receive requests now: " + reason.charAt(0).toLowerCase() + reason.slice(1).replace(/\.$/, "")
  + ". Fix it in Settings, or send the request as a file or as text.";

/** The footer line under the destination menu: what the current choice means. */
export function runnerFooter(runner: AgentRunner): string {
  if (runner.kind === "none") return noAgentFooter;
  if (runner.kind === "manual") return agentRunnerFooter;
  const client = runner.label;
  const status = runner.status;
  if (status?.state === "unavailable") return unavailableFooter(client, status.reason);
  return status?.state === "waiting" ? waitingFooter(client) : connectedFooter(client);
}

/** Catalogue agents by the label a connection was created with. */
const sameAgent = (connection: BridgeConnection, agent: DetectedAgent) =>
  agent.label.toLowerCase() === connection.client.toLowerCase();

export function connectionStatus(state: BridgeState, connection: BridgeConnection, detected?: readonly DetectedAgent[] | null): ConnectionStatus {
  if (connection.revoked_at_ms !== null) return { state: "unavailable", reason: "Disconnected" };
  if (!state.enabled) return { state: "unavailable", reason: "Access is off" };
  if (!state.server_available) return { state: "unavailable", reason: "The Studio server file is missing. Reinstall Motionwright." };
  const known = detected?.find(agent => sameAgent(connection, agent));
  if (known && !known.found) return { state: "unavailable", reason: "Not found on this computer" };
  return connection.last_used_ms === null ? { state: "waiting" } : { state: "connected" };
}

/** Model names come from the agent: one short line of plain text. */
export const modelLabel = (model: string | null | undefined): string | null => {
  const text = model?.replace(/\s+/g, " ").trim().slice(0, 80);
  return text ? text : null;
};

export function agentRunner(connection: BridgeConnection, status: ConnectionStatus): AgentRunner {
  const client = connection.client;
  return {
    id: ("agent:" + connection.id) as AgentRunnerId, kind: "agent", label: client, chipLabel: client,
    menuLabel: client, menuDescription: connection.read_scope === "whole_project" ? "Whole project" : "Attached items only",
    description: "Shares the request with " + client + ". It reads it and leaves changes for you to review.",
    sendLabel: "Share request",
    preparedNotice: index => status.state === "waiting"
      ? "Request " + index + " is shared. " + client + " has not contacted the Studio yet."
      : "Request " + index + " is shared with " + client + ". Ask it to check Motionwright.",
    connectionId: connection.id, status, model: modelLabel(connection.reported_model),
    lastSeenMs: connection.last_used_ms, readScope: connection.read_scope,
  };
}

/** Every connection that is not revoked, most recently seen first. */
export function agentRunnersFrom(state: BridgeState | null, detected?: readonly DetectedAgent[] | null): AgentRunner[] {
  if (!state) return [];
  return state.connections
    .filter(connection => connection.revoked_at_ms === null)
    .sort((a, b) => (b.last_used_ms ?? b.created_at_ms) - (a.last_used_ms ?? a.created_at_ms))
    .map(connection => agentRunner(connection, connectionStatus(state, connection, detected)));
}

export const defaultRunnerId = (desktop: boolean): AgentRunnerId => desktop ? "none" : "request-file";

/**
 * The runner for a stored choice. A stored agent that is gone falls back to
 * "none"; while the bridge state is loading it keeps its stored name.
 */
export function resolveRunner(stored: string | null, storedLabel: string | null, state: BridgeState | null, desktop: boolean): AgentRunner {
  const id = stored ?? defaultRunnerId(desktop);
  const manual = manualRunners.find(runner => runner.id === id);
  if (manual) return manual;
  if (!id.startsWith("agent:") || !desktop) return desktop ? noAgentRunner : manualRunners[0];
  const connectionId = id.slice("agent:".length);
  if (!state) {
    const label = storedLabel ?? "Your agent";
    return { ...noAgentRunner, id: id as AgentRunnerId, kind: "agent", label, chipLabel: label, menuLabel: label,
      sendLabel: "Share request", connectionId, status: { state: "checking" } };
  }
  return agentRunnersFrom(state).find(runner => runner.connectionId === connectionId) ?? noAgentRunner;
}

const storageKey = "motionwright.agent.runner";
const labelKey = "motionwright.agent.runner.label";
const changeEvent = "motionwright:agent-runner";
export const disconnectedEvent = "motionwright:agent-disconnected";
const announced = new Set<string>();

const read = (key: string) => {
  try { return localStorage.getItem(key); } catch { return null; }
};

export function chooseAgentRunner(id: AgentRunnerId, label?: string) {
  try {
    localStorage.setItem(storageKey, id);
    if (label) localStorage.setItem(labelKey, label);
    else localStorage.removeItem(labelKey);
  } catch { /* storage unavailable */ }
  window.dispatchEvent(new Event(changeEvent));
}

/** The chosen destination, shared by every Agent surface and Settings. */
export function useAgentRunner(): AgentRunner {
  const desktop = bridgeAvailable();
  const [stored, setStored] = useState(() => ({ id: read(storageKey), label: read(labelKey) }));
  useEffect(() => {
    const update = () => setStored({ id: read(storageKey), label: read(labelKey) });
    window.addEventListener(changeEvent, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(changeEvent, update);
      window.removeEventListener("storage", update);
    };
  }, []);
  // An agent's first contact happens outside the Studio, so a waiting choice looks again now and then.
  const waiting = stored.id?.startsWith("agent:") ?? false;
  const { state } = useBridgeState(waiting ? 10_000 : undefined, waiting);
  const runner = useMemo(() => resolveRunner(stored.id, stored.label, state, desktop), [stored, state, desktop]);
  // A chosen agent that was revoked falls back once, and says so once.
  useEffect(() => {
    if (!state || !stored.id?.startsWith("agent:") || runner.kind === "agent" || announced.has(stored.id)) return;
    announced.add(stored.id);
    chooseAgentRunner("none");
    window.dispatchEvent(new CustomEvent(disconnectedEvent, { detail: stored.label ?? "Your agent" }));
  }, [state, stored, runner.kind]);
  return runner;
}

/** The text a chat assistant receives: a short brief, then the request itself. */
export function chatAppRequestText(raw: string): string {
  return [
    "This is a Motionwright editing request. Read the JSON below and answer with JSON only,",
    "following its response_contract schema exactly. Do not add commentary.",
    "",
    raw,
  ].join("\n");
}
