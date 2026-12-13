import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ConsentBody, CopyButton, SnippetBlock, versionNumber } from "../settings/AgentBridgeSettings";
import { StatusDot } from "../settings/SettingsRow";
import { AgentTerminal } from "../studioIcons";
import { Button, MenuChoice } from "../ui";
import { agentBridge, useBridgeState, type DetectedAgent, type ReadScope } from "./agentBridgeApi";
import { setupClientFor, setupClients, setupSnippet, verifyPrompt, type SetupClientId, type SetupSnippet } from "./agentCatalog";
import { chooseAgentRunner } from "./agentRunners";

const message = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const otherClient = setupClients.find(client => client.id === "other")!;

/** A path cut in the middle, so both the drive and the file name stay visible. */
export const middleCut = (text: string, max = 44) =>
  text.length <= max ? text : text.slice(0, Math.ceil((max - 1) / 2)) + "…" + text.slice(text.length - Math.floor((max - 1) / 2));

type Props = {
  /** Reopens an existing connection at its setup step. */
  connectionId?: string;
  /** Starts at "Allow" for an agent the person already picked, e.g. in Settings. */
  initialAgent?: SetupClientId;
  onClose: () => void;
};

/**
 * Connect an agent in three steps: choose it, allow it, set it up and wait for
 * its first call. Nothing exists before "Allow". The dialog copies text and
 * waits; it never writes an agent's configuration or starts it.
 */
export default function ConnectAgentDialog({ connectionId, initialAgent, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const name = useId();
  const [step, setStep] = useState<1 | 2 | 3>(connectionId ? 3 : initialAgent ? 2 : 1);
  const [agents, setAgents] = useState<DetectedAgent[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [detectError, setDetectError] = useState<string | null>(null);
  const [choice, setChoice] = useState<SetupClientId | null>(initialAgent ?? null);
  const [scope, setScope] = useState<ReadScope>("attached_items");
  const [created, setCreated] = useState<{ id: string; snippet: SetupSnippet | null } | null>(connectionId ? { id: connectionId, snippet: null } : null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { state } = useBridgeState(step === 3 ? 2_000 : undefined);

  const found = (agents ?? []).filter(agent => agent.found && setupClientFor(agent.id));
  const client = setupClients.find(item => item.id === choice) ?? otherClient;
  const connection = state?.connections.find(item => item.id === created?.id) ?? null;
  const label = connection?.client ?? client.label;
  const contacted = Boolean(connection?.last_used_ms);

  const check = () => {
    setChecking(true);
    agentBridge.detectAgents().then(list => {
      setAgents(list);
      setDetectError(null);
      setChoice(current => current ?? (list.find(agent => agent.found && setupClientFor(agent.id))?.id as SetupClientId | undefined) ?? "other");
    }, () => { setDetectError("Could not look for agents."); setChoice(current => current ?? "other"); })
      .finally(() => setChecking(false));
  };

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    if (!connectionId && !initialAgent) check();
    return () => element?.close();
    // Detection runs once when the dialog opens; "Check again" runs it on demand.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A new step moves focus to its title, so the step change is announced.
  useLayoutEffect(() => { if (step > 1) heading.current?.focus({ preventScroll: true }); }, [step]);
  useLayoutEffect(() => {
    if (step !== 1 || checking) return;
    dialog.current?.querySelector<HTMLInputElement>(".connect-agent-choices input:checked")?.focus({ preventScroll: true });
  }, [step, checking]);

  const allow = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!state?.enabled) await agentBridge.setEnabled(true);
      const next = await agentBridge.createConnection(client.label, scope, false);
      if (!next.server_command) {
        setError("The Studio server file is missing. Reinstall Motionwright.");
        await agentBridge.revoke(next.id).catch(() => undefined);
        return;
      }
      setCreated({ id: next.id, snippet: setupSnippet(client.id, next.server_command, next.key) });
      setStep(3);
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  };

  const finish = () => {
    if (created) chooseAgentRunner(("agent:" + created.id) as `agent:${string}`, label);
    onClose();
  };

  return <dialog ref={dialog} className="connect-agent" aria-labelledby={titleId}
    onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}
    onCancel={event => { event.preventDefault(); if (step === 3) finish(); else onClose(); }}>
    <p className="connect-agent-step">Step {step} of 3</p>
    {step === 1 && <>
      <h2 id={titleId} ref={heading} tabIndex={-1}>Connect an agent</h2>
      <p className="connect-agent-purpose">Motionwright works with the agent you already use. It does not start it or sign in for you.</p>
      <div className="connect-agent-choices">
        <div role="radiogroup" aria-labelledby={name + "-found"} aria-busy={checking || undefined} className="connect-agent-group">
          <div className="connect-agent-group-head">
            <h3 id={name + "-found"}>Found on this computer</h3>
            {checking ? <span className="connect-agent-checking">Checking</span>
              : <Button size="compact" variant="ghost" className="button compact" onClick={check}>Check again</Button>}
          </div>
          {detectError && <p className="connect-agent-note" role="alert">{detectError}</p>}
          {!checking && !detectError && agents && !found.length && <p className="connect-agent-note">No agents found on this computer.</p>}
          {found.map(agent => <MenuChoice key={agent.id} rowClassName="connect-agent-row" indicator="check" icon={AgentTerminal}
            name={name} value={agent.id} checked={choice === agent.id} onChange={() => setChoice(agent.id as SetupClientId)}
            label={agent.label}
            description={<span className="connect-agent-meta">
              {versionNumber(agent.version) && <span>{versionNumber(agent.version)}</span>}
              {agent.path && <code title={agent.path}>{middleCut(agent.path)}</code>}
            </span>} />)}
        </div>
        <div role="radiogroup" aria-labelledby={name + "-other"} className="connect-agent-group">
          <h3 id={name + "-other"}>Other</h3>
          <MenuChoice rowClassName="connect-agent-row" indicator="check" icon={AgentTerminal}
            name={name} value="other" checked={choice === "other"} onChange={() => setChoice("other")}
            label="Another MCP client" description="Any agent that can run a local MCP server." />
        </div>
      </div>
      <footer className="dialog-footer-pair">
        <Button className="button" onClick={onClose}>Not now</Button>
        <Button variant="primary" className="button button-primary" disabled={!choice} onClick={() => setStep(2)}>Continue</Button>
      </footer>
    </>}
    {step === 2 && <>
      <h2 id={titleId} ref={heading} tabIndex={-1}>Allow {client.id === "other" ? "your agent" : client.label} to work with Motionwright?</h2>
      <ConsentBody client={client.id === "other" ? "Your agent" : client.label} scope={scope} onScope={setScope} name={name} />
      {!state?.enabled && <p className="connect-agent-note">This turns on access for agents on this computer.</p>}
      {error && <p className="connect-agent-error" role="alert">{error}</p>}
      <footer className="dialog-footer-pair">
        <Button className="button" onClick={() => {
          setError(null);
          if (initialAgent) { onClose(); return; }
          setStep(1);
        }}>{initialAgent ? "Not now" : "Back"}</Button>
        <Button variant="primary" className="button button-primary" disabled={busy} onClick={() => { void allow(); }}>
          {error ? "Try again" : "Allow"}</Button>
      </footer>
    </>}
    {step === 3 && <>
      <h2 id={titleId} ref={heading} tabIndex={-1}>Set up {label}</h2>
      <ol className="connect-agent-setup">
        <li>
          <p>Add Motionwright to {label}.</p>
          {created?.snippet ? <SnippetBlock snippet={created.snippet} askLine={false} />
            : <p className="connect-agent-note">The setup was shown once, when you connected it. If you lost it, revoke this connection in Settings and connect again.</p>}
        </li>
        <li>
          <p>Ask {label} this:</p>
          <div className="connect-agent-prompt"><code>{verifyPrompt}</code><CopyButton value={verifyPrompt} label="Copy question" /></div>
        </li>
      </ol>
      <p className="connect-agent-status" role="status">
        {contacted ? <StatusDot state="connected" label="Connected" /> : <StatusDot state="waiting" label={"Waiting for " + label} />}
      </p>
      <footer className="dialog-footer-pair">
        <Button className="button" onClick={finish}>Finish later</Button>
        <Button variant="primary" className="button button-primary" onClick={finish}>{contacted ? "Use " + label : "Done"}</Button>
      </footer>
    </>}
  </dialog>;
}
