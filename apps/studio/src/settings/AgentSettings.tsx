import { useSharedRunnerReady } from "../agent/RunnerChip";
import { agentNotYetAvailable, agentRunners, chooseAgentRunner, useAgentRunner } from "../agent/agentRunners";
import { Disclosure } from "../ui";
import { LockKeyhole } from "../studioIcons";
import { AgentsOnThisComputer, StudioServerSettings, useAgentsConnected } from "./AgentBridgeSettings";
import SettingsRow, { StatusDot } from "./SettingsRow";

/** Settings, Agent: where requests go, what the Agent may change, and how other agents connect. */
export function AgentRunnerSettings({ name }: { name: string }) {
  const runner = useAgentRunner();
  const sharedReady = useSharedRunnerReady();
  const shared = agentRunners.find(item => item.id === "studio-server");
  return <>
    <AgentsOnThisComputer name={name} />
    {shared && <section className="settings-group" aria-labelledby={name + "-own-agent"}>
      <h3 id={name + "-own-agent"}>Your own agent</h3>
      <SettingsRow title={shared.label} consequence={shared.description}
        status={sharedReady ? <StatusDot state="ready" label="Ready" /> : <StatusDot state="not-connected" label="Not connected" />}
        control={sharedReady ? <label className="settings-row-radio">
          <input type="radio" name={name + "-default-runner"} checked={runner.id === shared.id} onChange={() => chooseAgentRunner(shared.id)} />
          <span>Default</span>
        </label> : undefined} />
    </section>}
    <section className="settings-group" aria-labelledby={name + "-runner"}>
      <h3 id={name + "-runner"}>Where requests go</h3>
      {agentRunners.filter(item => item.id !== "studio-server").map(item => <SettingsRow key={item.id} title={item.label} consequence={item.description}
        control={<label className="settings-row-radio">
          <input type="radio" name={name + "-default-runner"} checked={runner.id === item.id} onChange={() => chooseAgentRunner(item.id)} />
          <span>Default</span>
        </label>} />)}
      <SettingsRow title="Model" consequence="The Studio runs no model. The agent or chat app you send requests to uses its own."
        status={<span className="settings-row-locked">Set in your agent</span>} />
    </section>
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
    <StudioServerSettings name={name} />
    <section className="settings-group settings-not-yet" aria-labelledby={name + "-connect"}>
      <Disclosure summary={<span id={name + "-connect"}>Not in this version</span>}>
        <p>{agentNotYetAvailable}</p>
      </Disclosure>
    </section>
  </>;
}
