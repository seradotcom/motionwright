import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";
import type { Project } from "../types";
import type { SceneLimits } from "./sceneCode";

/**
 * The Studio side of the local agent bridge. Agents on this computer read what
 * the person shares and leave proposals through `motionwright-mcp`; these calls
 * only exist in the desktop app.
 */
export type ReadScope = "attached_items" | "whole_project";
export type ReviewState = "waiting_for_review" | "applied" | "declined" | "stale" | "withdrawn";
export type ProposalKind = "objects" | "objective" | "new-scene" | "scene-order" | "board" | "scene-code";

/** Whether an agent may see still frames of the film. The Studio asks the first time. */
export type FrameAccess = "ask" | "allowed" | "refused";
/** Scenes an agent wants to see before it proposes them. */
export type AgentLook = { look_id: string; connection_id: string; client: string; asks: boolean };

export type BridgeConnection = {
  id: string;
  client: string;
  read_scope: ReadScope;
  can_draft_projects: boolean;
  frames?: FrameAccess;
  created_at_ms: number;
  revoked_at_ms: number | null;
  last_used_ms: number | null;
  /** The model the agent last reported. Untrusted plain text. */
  reported_model?: string | null;
};
export type BridgeState = {
  enabled: boolean;
  server_command: string | null;
  server_available: boolean;
  connections: BridgeConnection[];
};
export type CreatedConnection = { id: string; key: string; server_command: string | null };
export type InboxItem = {
  proposal_id: string;
  project_id: string;
  request_id: string | null;
  kind: ProposalKind;
  connection_id: string;
  client: string;
  summary: string;
  created_at_ms: number;
  proposal: Record<string, unknown>;
  /** What the request it answers asked to leave alone. */
  limits?: SceneLimits;
  state: ReviewState;
  reviewed_at_ms: number | null;
};
export type ActivityEntry = {
  at_ms: number;
  connection_id: string | null;
  client: string | null;
  action: string;
  project_id: string | null;
  outcome: "ok" | "refused";
  detail: string | null;
  model?: string | null;
};
export type DetectedAgent = {
  id: string;
  label: string;
  found: boolean;
  path: string | null;
  version: string | null;
  acp_ready: boolean;
  adapter_package: string | null;
  adapter_install_command: string | null;
};

export const bridgeAvailable = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const changeEvent = "motionwright:agent-bridge";
const announce = () => window.dispatchEvent(new Event(changeEvent));

export const agentBridge = {
  state: () => invoke<BridgeState>("agent_bridge_state"),
  setEnabled: async (enabled: boolean) => {
    const state = await invoke<BridgeState>("agent_bridge_set_enabled", { request: { enabled } });
    announce();
    return state;
  },
  createConnection: async (client: string, readScope: ReadScope, canDraftProjects: boolean) => {
    const created = await invoke<CreatedConnection>("agent_bridge_create_connection",
      { request: { client, read_scope: readScope, can_draft_projects: canDraftProjects } });
    announce();
    return created;
  },
  changeAccess: async (id: string, readScope: ReadScope, canDraftProjects: boolean) => {
    const state = await invoke<BridgeState>("agent_bridge_change_access",
      { request: { id, read_scope: readScope, can_draft_projects: canDraftProjects } });
    announce();
    return state;
  },
  revoke: async (id: string) => {
    const state = await invoke<BridgeState>("agent_bridge_revoke_connection", { request: { id } });
    announce();
    return state;
  },
  setFrameAccess: async (id: string, frames: FrameAccess) => {
    const state = await invoke<BridgeState>("agent_bridge_frame_access", { request: { id, frames } });
    announce();
    return state;
  },
  looks: (projectId: string) => invoke<AgentLook[]>("agent_bridge_looks", { projectId }),
  /** Draws the scenes and leaves the pictures for the agent. */
  takeLook: (project: Pick<Project, "id" | "generation" | "revision">, deliverableId: string, lookId: string, grant: string) =>
    invoke<void>("agent_bridge_take_look", { request: {
      project_id: project.id, generation: project.generation, revision: project.revision,
      deliverable_id: deliverableId, look_id: lookId, effect_grant: grant,
    } }),
  /** Shares a prepared request. With a connection, only that agent sees it. */
  shareRequest: (projectId: string, request: string, forConnection?: string) =>
    invoke<{ request_id: string }>("agent_bridge_share_request",
      { request: { project_id: projectId, request, for_connection: forConnection ?? null } }),
  publishContext: (projectId: string) =>
    invoke<boolean>("agent_bridge_publish_context", { request: { project_id: projectId, include_brand: true, include_media: true } }),
  inbox: (projectId?: string) => invoke<InboxItem[]>("agent_bridge_inbox", { request: { project_id: projectId ?? null } }),
  recordReview: async (proposalId: string, state: "applied" | "declined" | "stale", note?: string, appliedRevision?: number) => {
    await invoke("agent_bridge_record_review",
      { request: { proposal_id: proposalId, state, note: note ?? null, applied_revision: appliedRevision ?? null } });
    announce();
  },
  closeStaleRequests: (projectId: string, revision: number) =>
    invoke<number>("agent_bridge_close_stale_requests", { request: { project_id: projectId, revision } }),
  activity: (limit = 50) => invoke<ActivityEntry[]>("agent_bridge_activity", { request: { limit } }),
  clearActivity: async () => {
    await invoke("agent_bridge_clear_activity");
    announce();
  },
  detectAgents: () => invoke<DetectedAgent[]>("agent_bridge_detect_agents"),
};

/**
 * The inbox proposal the person is reviewing right now, if it came from the
 * Proposals tray. Applying or using it records "Applied" for the agent.
 */
let reviewingFromInbox: { proposalId: string; projectId: string } | null = null;
export const inboxReview = {
  start: (proposalId: string, projectId: string) => { reviewingFromInbox = { proposalId, projectId }; },
  clear: () => { reviewingFromInbox = null; },
  current: () => reviewingFromInbox,
  /** The person applied (or took into the editor) the proposal under review. */
  settle: (projectId: string, appliedRevision?: number, note?: string) => {
    const pending = reviewingFromInbox;
    reviewingFromInbox = null;
    if (!pending || pending.projectId !== projectId || !bridgeAvailable()) return;
    void agentBridge.recordReview(pending.proposalId, "applied", note, appliedRevision).catch(() => { /* the tray still offers Dismiss */ });
  },
};

export const liveConnections = (state: BridgeState | null) =>
  state?.enabled ? state.connections.filter(connection => connection.revoked_at_ms === null) : [];

/**
 * Whether this computer has ever used the bridge. Until it has, nothing reads
 * the bridge at startup; the destination menu, Settings and the connect
 * dialog read it when they open.
 */
const usedKey = "motionwright.agent.bridge.used";
const bridgeUsed = () => { try { return localStorage.getItem(usedKey) === "1"; } catch { return false; } };
const markBridgeUsed = () => { try { localStorage.setItem(usedKey, "1"); } catch { /* storage unavailable */ } };

/** One shared copy of the bridge state: every surface reads the same answer, and a refresh is one call. */
const store = {
  state: null as BridgeState | null,
  error: null as string | null,
  inflight: null as Promise<void> | null,
  listeners: new Set<() => void>(),
};
function readBridgeState(): Promise<void> {
  if (!bridgeAvailable()) return Promise.resolve();
  store.inflight ??= agentBridge.state().then(next => {
    store.state = next;
    store.error = null;
    if (next.enabled || next.connections.length) markBridgeUsed();
  }, reason => { store.error = reason instanceof Error ? reason.message : String(reason); })
    .finally(() => { store.inflight = null; store.listeners.forEach(listener => listener()); });
  return store.inflight;
}

/**
 * Bridge state shared by Settings, the runner chip and the proposal tray.
 * Agents act outside the Studio, so a caller waiting for one can ask to look
 * again every `pollMs`; the state is also read again when the window regains
 * focus. `active` reads it even on a computer that never used the bridge.
 */
export function useBridgeState(pollMs?: number, active = false): { state: BridgeState | null; error: string | null; refresh: () => void } {
  const [, rerender] = useState(0);
  const reading = active || bridgeUsed() || store.state !== null;
  const refresh = useCallback(() => { void readBridgeState(); }, []);
  useEffect(() => {
    const update = () => rerender(value => value + 1);
    store.listeners.add(update);
    return () => { store.listeners.delete(update); };
  }, []);
  useEffect(() => {
    if (!reading) return;
    if (store.state === null || active) refresh();
    const onChange = () => { markBridgeUsed(); refresh(); };
    window.addEventListener(changeEvent, onChange);
    window.addEventListener("focus", refresh);
    const timer = pollMs && bridgeAvailable() ? window.setInterval(refresh, pollMs) : undefined;
    return () => {
      window.removeEventListener(changeEvent, onChange);
      window.removeEventListener("focus", refresh);
      window.clearInterval(timer);
    };
  }, [refresh, pollMs, reading, active]);
  return { state: store.state, error: store.error, refresh };
}

/** Relative time for activity and inbox rows, in plain words. */
export function relativeTime(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return minutes === 1 ? "1 minute ago" : minutes + " minutes ago";
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour ago" : hours + " hours ago";
  const days = Math.round(hours / 24);
  return days === 1 ? "Yesterday" : days + " days ago";
}
