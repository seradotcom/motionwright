import { useEffect, useId, useRef, useState } from "react";
import {
  agentBridge, bridgeAvailable, liveConnections, relativeTime, useBridgeState,
  type ActivityEntry, type BridgeConnection, type DetectedAgent, type ReadScope,
} from "../agent/agentBridgeApi";
import { headlessPrompt, setupClients, setupSnippet, type SetupClientId, type SetupSnippet } from "../agent/agentCatalog";
import { Check, Copy, LockKeyhole } from "../studioIcons";
import { Button, Select } from "../ui";
import SettingsRow, { StatusDot } from "./SettingsRow";

const message = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
/** "2.4.1 (Claude Code)" and "codex-cli 1.2.0" both read as their number. */
export const versionNumber = (version: string | null) => version?.match(/\d+(?:\.\d+)+/)?.[0] ?? null;

/** Agents found on this computer. Connecting them from the Studio comes later; today they work through Studio as a server. */
export function AgentsOnThisComputer({ name }: { name: string }) {
  const [agents, setAgents] = useState<DetectedAgent[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const desktop = bridgeAvailable();
  const check = () => {
    if (!desktop) return;
    setChecking(true);
    agentBridge.detectAgents().then(found => { setAgents(found); setError(null); }, reason => setError(message(reason)))
      .finally(() => setChecking(false));
  };
  // Detection runs when this section opens, never at startup.
  useEffect(check, [desktop]);
  const found = agents?.filter(agent => agent.found) ?? [];
  const missing = agents?.filter(agent => !agent.found) ?? [];
  return <section className="settings-group" aria-labelledby={name + "-agents"} aria-busy={checking || undefined}>
    <div className="settings-group-head">
      <h3 id={name + "-agents"}>Agents on this computer</h3>
      {checking && <StatusDot state="checking" label="Checking" />}
      {desktop && <Button size="compact" variant="ghost" className="button compact" disabled={checking} onClick={check}>Check again</Button>}
    </div>
    {!desktop && <p className="settings-group-note">Agent detection needs the desktop app.</p>}
    {error && <p className="production-error" role="alert">{error}</p>}
    {desktop && agents && !found.length && <p className="settings-group-note">No agents found on this computer.</p>}
    {found.map(agent => <SettingsRow key={agent.id} title={agent.label}
      consequence={<>
        Found. Connecting from the Studio comes in a later version. You can use it now through Studio as a server.
        <span className="agent-detected-meta">
          {versionNumber(agent.version) && <span>{versionNumber(agent.version)}</span>}
          {agent.path && <code>{agent.path}</code>}
        </span>
      </>}
      status={<StatusDot state="unavailable" label="Not available in this version" />} />)}
    {missing.length > 0 && <p className="settings-group-note">Not found: {missing.map(agent => agent.label).join(", ")}.</p>}
  </section>;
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
    <ul className="agent-consent-points">
      <li><Check size={14} aria-hidden="true" />Read the requests you share and what you attach.</li>
      <li><Check size={14} aria-hidden="true" />Leave proposals for you to review.</li>
      <li><LockKeyhole size={14} aria-hidden="true" />It cannot change a project. Nothing lands until you apply it.</li>
    </ul>
    <fieldset className="agent-consent-scope">
      <legend>Project access</legend>
      <div className="studio-settings-segment" data-count="2">
        {([["attached_items", "Attached items only"], ["whole_project", "Whole project"]] as const).map(([value, label]) => <label key={value}>
          <input type="radio" className="sr-only" name={titleId + "-scope"} checked={scope === value} onChange={() => setScope(value)} />
          <span>{label}</span>
        </label>)}
      </div>
      <p>{scope === "whole_project"
        ? "Scenes, objects, text, brand and media names. No images, audio or source files. The Studio keeps a copy of the saved project for the agent to read."
        : "Only the requests you share, with what you attach to them."}</p>
    </fieldset>
    <p className="agent-consent-egress">{client} sends what it reads to its own provider. The Studio sends nothing itself.</p>
    <footer className="dialog-footer-pair">
      <Button className="button" onClick={onCancel}>Not now</Button>
      <Button variant="primary" className="button button-primary" onClick={() => onAllow(scope)}>Allow</Button>
    </footer>
  </dialog>;
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return <Button size="compact" className="button compact" aria-label={label}
    onClick={() => { void navigator.clipboard?.writeText(value).then(() => setCopied(true)); }}>
    <Copy size={14} aria-hidden="true" />{copied ? "Copied" : "Copy"}
  </Button>;
}

function SnippetBlock({ snippet }: { snippet: SetupSnippet }) {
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
    <p className="agent-setup-snippet-note">Then ask your agent: “{headlessPrompt}”</p>
  </div>;
}

const accessLabel = (connection: BridgeConnection) =>
  connection.read_scope === "whole_project" ? "Whole project" : "Attached items only";

function ConnectionRow({ connection }: { connection: BridgeConnection }) {
  const [confirming, setConfirming] = useState(false);
  const [widening, setWidening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const other: ReadScope = connection.read_scope === "whole_project" ? "attached_items" : "whole_project";
  return <SettingsRow title={connection.client}
    consequence={<>{accessLabel(connection)}{confirming && <span className="agent-connection-confirm">
      Revoke {connection.client}? It will stop reading and proposing. Proposals already received stay for review.</span>}
      {error && <span className="production-error" role="alert">{error}</span>}</>}
    status={connection.last_used_ms ? <StatusDot state="ready" label={"Last used " + relativeTime(connection.last_used_ms).toLowerCase()} />
      : <StatusDot state="waiting" label="Waiting for an agent" />}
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
  submit_proposal: "Submitted a proposal",
  get_proposal_status: "Checked a proposal",
  withdraw_proposal: "Withdrew a proposal",
};
const refusalLabels: Record<string, string> = {
  InvalidProposal: "proposal did not match the format",
  SourceMismatch: "proposal did not match the request",
  StaleSource: "proposal out of date",
  NotConnected: "unknown or revoked connection",
  ServerOff: "Studio as a server was off",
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

/** Settings, Agent: let agents on this computer read shared requests and leave proposals for review. */
export function StudioServerSettings({ name }: { name: string }) {
  const { state, error: stateError } = useBridgeState();
  const [client, setClient] = useState<SetupClientId>("claude-code");
  const [consent, setConsent] = useState(false);
  const [snippet, setSnippet] = useState<SetupSnippet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const desktop = bridgeAvailable();
  const clientLabel = setupClients.find(item => item.id === client)?.label ?? "Your agent";
  const connections = state?.connections.filter(connection => connection.revoked_at_ms === null) ?? [];

  if (!desktop) return <section className="settings-group" aria-labelledby={name + "-server"}>
    <h3 id={name + "-server"}>Studio as a server</h3>
    <p className="settings-group-note">Connecting agents needs the desktop app.</p>
  </section>;

  const allow = (scope: ReadScope) => {
    setConsent(false);
    agentBridge.createConnection(clientLabel, scope, false).then(created => {
      setError(null);
      setSnippet(created.server_command ? setupSnippet(client, created.server_command, created.key) : null);
      if (!created.server_command) setError("The Studio server file is missing. Reinstall Motionwright.");
    }, reason => setError(message(reason)));
  };

  return <section className="settings-group" aria-labelledby={name + "-server"}>
    <h3 id={name + "-server"}>Studio as a server</h3>
    <SettingsRow title="Let local agents connect to the Studio"
      consequence="Agents you set up can read what you allow and leave proposals for review. They never change a project."
      control={<input type="checkbox" role="switch" aria-label="Let local agents connect to the Studio"
        checked={state?.enabled ?? false} disabled={!state}
        onChange={event => { agentBridge.setEnabled(event.target.checked).catch(reason => setError(message(reason))); }} />} />
    {state?.enabled && !state.server_available && <StatusDot state="failed" label="The Studio server file is missing. Reinstall Motionwright." />}
    {(error || stateError) && <p className="production-error" role="alert">{error ?? stateError}</p>}
    {state?.enabled && <>
      <SettingsRow title="Set up for" consequence="Creates a connection for one agent and shows its setup."
        control={<>
          <Select aria-label="Agent to set up" value={client} onChange={event => { setClient(event.target.value as SetupClientId); setSnippet(null); }}>
            {setupClients.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </Select>
          <Button size="compact" className="button compact" onClick={() => setConsent(true)}>Create connection</Button>
        </>} />
      {snippet && <SnippetBlock snippet={snippet} />}
      <section className="settings-subgroup" aria-labelledby={name + "-connections"}>
        <h4 id={name + "-connections"}>Connections</h4>
        {connections.length ? connections.map(connection => <ConnectionRow key={connection.id} connection={connection} />)
          : <p className="settings-group-note">No connections yet. Create one to use Motionwright from your agent.</p>}
      </section>
      <RecentActivity name={name} />
    </>}
    {consent && <ConsentDialog client={clientLabel} onAllow={allow} onCancel={() => setConsent(false)} />}
  </section>;
}

/** The Network row, honest about what connected agents do with what they read. */
export function useAgentsConnected(): boolean {
  const { state } = useBridgeState();
  return liveConnections(state).length > 0;
}
