import { useState } from "react";
import ConnectAgentDialog from "../agent/ConnectAgentDialog";
import type { SetupClientId } from "../agent/agentCatalog";
import { agentNotYetAvailable, chooseAgentRunner, manualRunners, useAgentRunner } from "../agent/agentRunners";
import { Disclosure } from "../ui";
import { LockKeyhole } from "../studioIcons";
import { AgentAccessSettings, AgentConnections, useAgentsConnected } from "./AgentBridgeSettings";
import SettingsRow, { StatusDot } from "./SettingsRow";

/** Settings, Agent: the agents that can receive requests, and the ways that need none. */
export function AgentRunnerSettings({ name }: { name: string }) {
  const runner = useAgentRunner();
  const [connecting, setConnecting] = useState<{ agentId?: SetupClientId } | null>(null);
  return <>
    <AgentConnections name={name} onConnect={agentId => setConnecting({ agentId })} />
    <section className="settings-group" aria-labelledby={name + "-runner"}>
      <h3 id={name + "-runner"}>Without an agent</h3>
      {manualRunners.map(item => <SettingsRow key={item.id} title={item.menuLabel} consequence={item.description}
        control={<label className="settings-row-radio">
          <input type="radio" name={name + "-default-runner"} checked={runner.id === item.id} onChange={() => chooseAgentRunner(item.id)} />
          <span>Default</span>
        </label>} />)}
      <SettingsRow title="Model" consequence={runner.kind === "agent"
        ? runner.model ? "Reported by " + runner.label + ". Change it in " + runner.label + "." : "Chosen in " + runner.label + "."
        : "The Studio runs no model. The agent or chat app you send requests to uses its own."}
        status={<span className="settings-row-locked">{runner.kind === "agent" && runner.model ? runner.model : "Set in your agent"}</span>} />
    </section>
    {connecting && <ConnectAgentDialog initialAgent={connecting.agentId} onClose={() => setConnecting(null)} />}
  </>;
}

export function AgentPermissionSettings({ name }: { name: string }) {
  const connected = useAgentsConnected();
  return <section className="settings-group" aria-labelledby={name + "-permissions"}>
    <h3 id={name + "-permissions"}>What the Agent may change</h3>
    <SettingsRow title="Review before applying" consequence="Every change waits for your review. Nothing is applied automatically."
      status={<span className="settings-row-locked"><LockKeyhole size={14} aria-hidden="true" />Always on</span>} />
    {connected ? <SettingsRow title="Network" consequence="The Studio sends nothing itself. Connected agents send what they read to their own providers."
      status={<StatusDot state="connected" label="Agents connected" />} />
      : <SettingsRow title="Network" consequence="Requests stay on this computer. The Studio sends nothing on its own."
        status={<StatusDot state="off" label="Off" />} />}
  </section>;
}

export function AgentConnectionSettings({ name }: { name: string }) {
  return <>
    <AgentAccessSettings name={name} />
    <section className="settings-group settings-not-yet" aria-labelledby={name + "-connect"}>
      <Disclosure summary={<span id={name + "-connect"}>Not in this version</span>}>
        <p>{agentNotYetAvailable}</p>
      </Disclosure>
    </section>
  </>;
}
