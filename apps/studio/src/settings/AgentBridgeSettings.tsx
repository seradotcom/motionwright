import { useEffect, useId, useRef, useState } from "react";
import {
  agentBridge, bridgeAvailable, liveConnections, relativeTime, useBridgeState,
  type ActivityEntry, type BridgeConnection, type BridgeState, type DetectedAgent, type ReadScope,
} from "../agent/agentBridgeApi";
import { headlessPrompt, setupClientFor, type SetupClientId, type SetupSnippet } from "../agent/agentCatalog";
import { connectionStatus, modelLabel } from "../agent/agentRunners";
import { Check, Copy, LockKeyhole } from "../studioIcons";
import { Button, SegmentedChoice } from "../ui";
import SettingsRow, { StatusDot } from "./SettingsRow";

const message = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
/** "2.4.1 (Claude Code)" and "codex-cli 1.2.0" both read as their number. */
export const versionNumber = (version: string | null) => version?.match(/\d+(?:\.\d+)+/)?.[0] ?? null;

/**
 * Settings, Agent, "Agents": every connection with its truthful status, then
 * agents found on this computer that are not connected yet. Connecting opens
 * the same dialog as the composer.
 */
export function AgentConnections({ name, onConnect }: { name: string; onConnect: (agentId?: SetupClientId) => void }) {
  const { state, error: stateError } = useBridgeState(10_000, true);
  const [agents, setAgents] = useState<DetectedAgent[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const desktop = bridgeAvailable();
  const check = () => {
    if (!desktop) return;
    setChecking(true);
    agentBridge.detectAgents().then(found => { setAgents(found); setError(null); }, () => setError("Could not look for agents."))
      .finally(() => setChecking(false));
  };
  // Detection runs when this section opens, never at startup.
  useEffect(check, [desktop]);
  const connections = state?.connections.filter(connection => connection.revoked_at_ms === null) ?? [];
  const connectedLabels = new Set(connections.map(connection => connection.client.toLowerCase()));
  const found = agents?.filter(agent => agent.found && setupClientFor(agent.id) && !connectedLabels.has(agent.label.toLowerCase())) ?? [];
  const missing = agents?.filter(agent => !agent.found) ?? [];
  return <section className="settings-group" aria-labelledby={name + "-agents"} aria-busy={checking || undefined}>
    <div className="settings-group-head">
      <h3 id={name + "-agents"}>Agents</h3>
      {checking && <StatusDot state="checking" label="Checking" />}
      {desktop && <Button size="compact" variant="ghost" className="button compact" disabled={checking} onClick={check}>Check again</Button>}
    </div>
    {!desktop && <p className="settings-group-note">Connecting an agent needs the desktop app.</p>}
    {(error || stateError) && <p className="production-error" role="alert">{error ?? stateError}</p>}
    {state && connections.map(connection => <ConnectionRow key={connection.id} state={state} connection={connection} detected={agents} />)}
    {found.map(agent => <SettingsRow key={agent.id} title={agent.label}
      consequence={<span className="agent-detected-meta">
        <span>Found on this computer</span>
        {versionNumber(agent.version) && <span>{versionNumber(agent.version)}</span>}
        {agent.path && <code title={agent.path}>{agent.path}</code>}
      </span>}
      control={<Button size="compact" className="button compact" onClick={() => onConnect(agent.id as SetupClientId)}>Connect</Button>} />)}
    {desktop && <SettingsRow title="Another MCP client" consequence="Any agent that can run a local MCP server."
      control={<Button size="compact" className="button compact" onClick={() => onConnect("other")}>Connect</Button>} />}
    {missing.length > 0 && <p className="settings-group-note">Not found: {missing.map(agent => agent.label).join(", ")}.</p>}
  </section>;
}

/** What allowing an agent means, and how much of the project it may read. Shared by the connect dialog and access changes. */
export function ConsentBody({ client, scope, onScope, name }: {
  client: string; scope: ReadScope; onScope: (scope: ReadScope) => void; name: string;
}) {
  return <>
    <ul className="agent-consent-points">
      <li><Check size={14} aria-hidden="true" />Read the requests you share and what you attach.</li>
      <li><Check size={14} aria-hidden="true" />Leave proposals for you to review.</li>
      <li><LockKeyhole size={14} aria-hidden="true" />It cannot change a project. Nothing lands until you apply it.</li>
    </ul>
    <fieldset className="agent-consent-scope">
      <legend>Project access</legend>
      <SegmentedChoice name={name + "-scope"} value={scope} onChange={onScope}
        items={[{ value: "attached_items", label: "Attached items only" }, { value: "whole_project", label: "Whole project" }]} />
      <p>{scope === "whole_project"
        ? "Scenes, objects, text, brand and media names. No images, audio or source files, unless you also let it see still frames of its scenes. The Studio keeps a copy of the saved project for the agent to read."
        : "Only the requests you share, with what you attach to them."}</p>
    </fieldset>
    <p className="agent-consent-egress">{client} sends what it reads to its own provider. The Studio sends nothing itself.</p>
  </>;
}

function ConsentDialog({ client, initialScope = "whole_project", onAllow, onCancel }: {
  client: string; initialScope?: ReadScope; onAllow: (scope: ReadScope) => void; onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [scope, setScope] = useState<ReadScope>(initialScope);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="agent-consent" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onCancel(); }}>
    <h2 id={titleId}>Allow {client} to work with Motionwright?</h2>
    <ConsentBody client={client} scope={scope} onScope={setScope} name={titleId} />
    <footer className="dialog-footer-pair">
      <Button className="button" onClick={onCancel}>Not now</Button>
      <Button variant="primary" className="button button-primary" onClick={() => onAllow(scope)}>Allow</Button>
    </footer>
  </dialog>;
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return <Button size="compact" className="button compact" aria-label={label}
    onClick={() => { void navigator.clipboard?.writeText(value).then(() => setCopied(true)); }}>
    <Copy size={14} aria-hidden="true" />{copied ? "Copied" : "Copy"}
  </Button>;
}

export function SnippetBlock({ snippet, askLine = true }: { snippet: SetupSnippet; askLine?: boolean }) {
  return <div className="agent-setup-snippet">
    <div className="agent-setup-snippet-head">
      <p>{snippet.where}</p>
      {!snippet.fields && <CopyButton value={snippet.text} label="Copy setup" />}
    </div>
    {snippet.fields ? <dl className="agent-setup-fields">
      {snippet.fields.map(field => <div key={field.label}>
        <dt>{field.label}</dt>
        <dd><code>{field.value}</code><CopyButton value={field.value} label={"Copy " + field.label.toLowerCase()} /></dd>
      </div>)}
    </dl> : <pre><code>{snippet.text}</code></pre>}
    <p className="agent-setup-snippet-note">Shown once. Create a new connection if you lose it.</p>
    {askLine && <p className="agent-setup-snippet-note">Then ask your agent: “{headlessPrompt}”</p>}
  </div>;
}

const accessLabel = (connection: BridgeConnection) =>
  connection.read_scope === "whole_project" ? "Whole project" : "Attached items only";

function ConnectionRow({ state, connection, detected }: { state: BridgeState; connection: BridgeConnection; detected: DetectedAgent[] | null }) {
  const [confirming, setConfirming] = useState(false);
  const [widening, setWidening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const other: ReadScope = connection.read_scope === "whole_project" ? "attached_items" : "whole_project";
  const status = connectionStatus(state, connection, detected);
  const model = modelLabel(connection.reported_model);
  return <SettingsRow title={connection.client}
    consequence={<>{accessLabel(connection)}{connection.frames === "allowed" && ", sees frames of its scenes"}{model && <span className="agent-connection-model">{model}</span>}
      {confirming && <span className="agent-connection-confirm">
        Revoke {connection.client}? It will stop reading and proposing. Proposals already received stay for review.</span>}
      {error && <span className="production-error" role="alert">{error}</span>}</>}
    status={status.state === "unavailable" ? <StatusDot state="unavailable" label={status.reason} />
      : status.state === "waiting" ? <StatusDot state="waiting" label="Waiting for first contact" />
      : <StatusDot state="connected" label={connection.last_used_ms ? "Last seen " + relativeTime(connection.last_used_ms).toLowerCase() : "Connected"} />}
    control={confirming ? <>
      <Button size="compact" className="button compact" onClick={() => setConfirming(false)}>Keep</Button>
      <Button size="compact" variant="danger" className="button compact" onClick={() => {
        agentBridge.revoke(connection.id).catch(reason => setError(message(reason)));
      }}>Revoke</Button>
    </> : <>
      <Button size="compact" variant="ghost" className="button compact" onClick={() => {
        // Widening access asks again; narrowing it never needs to.
        if (other === "whole_project") { setWidening(true); return; }
        agentBridge.changeAccess(connection.id, other, connection.can_draft_projects).catch(reason => setError(message(reason)));
      }}>{other === "whole_project" ? "Allow whole project" : "Limit to attached items"}</Button>
      {connection.frames && connection.frames !== "ask" && <Button size="compact" variant="ghost" className="button compact" onClick={() => {
        agentBridge.setFrameAccess(connection.id, connection.frames === "allowed" ? "refused" : "allowed").catch(reason => setError(message(reason)));
      }}>{connection.frames === "allowed" ? "Stop showing frames" : "Let it see frames"}</Button>}
      <Button size="compact" className="button compact" onClick={() => setConfirming(true)}>Revoke</Button>
      {widening && <ConsentDialog client={connection.client} initialScope="whole_project" onCancel={() => setWidening(false)}
        onAllow={scope => {
          setWidening(false);
          agentBridge.changeAccess(connection.id, scope, connection.can_draft_projects).catch(reason => setError(message(reason)));
        }} />}
    </>} />;
}

const activityLabels: Record<string, string> = {
  get_studio_info: "Checked the connection",
  list_projects: "Listed projects",
  list_requests: "Listed requests",
  get_request: "Read a request",
  get_project_context: "Read project context",
  get_proposal_contract: "Read the proposal format",
  look_at_scenes: "Looked at its scenes",
  submit_proposal: "Submitted a proposal",
  get_proposal_status: "Checked a proposal",
  withdraw_proposal: "Withdrew a proposal",
};
const refusalLabels: Record<string, string> = {
  InvalidProposal: "proposal did not match the format",
  SourceMismatch: "proposal did not match the request",
  StaleSource: "proposal out of date",
  NotConnected: "unknown or revoked connection",
  ServerOff: "access for agents was off",
  NotAllowed: "not allowed for this connection",
  TooManyPending: "too many proposals waiting",
  RateLimited: "too many calls",
};

export function activityText(entry: ActivityEntry): string {
  if (entry.outcome === "ok") return activityLabels[entry.action] ?? entry.action;
  return "Refused: " + (refusalLabels[entry.detail ?? ""] ?? "request could not be completed");
}

function RecentActivity({ name }: { name: string }) {
  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  useEffect(() => {
    const load = () => { agentBridge.activity(50).then(setEntries, () => setEntries([])); };
    load();
    const timer = window.setInterval(load, 5000);
    return () => window.clearInterval(timer);
  }, []);
  return <section className="settings-subgroup" aria-labelledby={name + "-activity"}>
    <div className="settings-group-head">
      <h4 id={name + "-activity"}>Recent activity</h4>
      {entries.length > 0 && <Button size="compact" variant="ghost" className="button compact"
        onClick={() => { void agentBridge.clearActivity().then(() => setEntries([])); }}>Clear</Button>}
    </div>
    {entries.length ? <ul className="agent-activity-list">
      {entries.map((entry, index) => <li key={entry.at_ms + "-" + index} data-outcome={entry.outcome}>
        <time dateTime={new Date(entry.at_ms).toISOString()}>{relativeTime(entry.at_ms)}</time>
        <span>{entry.client ?? "Unknown agent"}</span>
        <span>{activityText(entry)}</span>
      </li>)}
    </ul> : <p className="settings-group-note">Nothing yet.</p>}
  </section>;
}

/** Settings, Agent, "Access for agents": the master switch and what agents did. */
export function AgentAccessSettings({ name }: { name: string }) {
  const { state, error: stateError } = useBridgeState(undefined, true);
  const [error, setError] = useState<string | null>(null);
  if (!bridgeAvailable()) return null;
  return <section className="settings-group" aria-labelledby={name + "-access"}>
    <h3 id={name + "-access"}>Access for agents</h3>
    <SettingsRow title="Let agents on this computer connect"
      consequence="Agents you set up read what you allow and leave proposals for review. They never change a project."
      control={<input type="checkbox" role="switch" aria-label="Let agents on this computer connect"
        checked={state?.enabled ?? false} disabled={!state}
        onChange={event => { agentBridge.setEnabled(event.target.checked).catch(reason => setError(message(reason))); }} />} />
    {state?.enabled && !state.server_available && <StatusDot state="failed" label="The Studio server file is missing. Reinstall Motionwright." />}
    {(error || stateError) && <p className="production-error" role="alert">{error ?? stateError}</p>}
    {state?.enabled && <RecentActivity name={name} />}
  </section>;
}

/** The Network row, honest about what connected agents do with what they read. */
export function useAgentsConnected(): boolean {
  const { state } = useBridgeState();
  return liveConnections(state).length > 0;
}
