import { agentRunners, chooseAgentRunner, plannedAgentRunners, useAgentRunner } from "../agent/agentRunners";
import { LockKeyhole } from "../studioIcons";
import SettingsRow, { StatusDot } from "./SettingsRow";

/** Settings, Agent: where requests run, what the Agent may change, and how other agents connect. */
export function AgentRunnerSettings({ name }: { name: string }) {
  const runner = useAgentRunner();
  return <section className="settings-group" aria-labelledby={name + "-runner"}>
    <h3 id={name + "-runner"}>Where requests run</h3>
    {agentRunners.map(item => <SettingsRow key={item.id} title={item.label} consequence={item.description}
      status={<StatusDot state="ready" label="Ready" />}
      control={<label className="settings-row-radio">
        <input type="radio" name={name + "-default-runner"} checked={runner.id === item.id} onChange={() => chooseAgentRunner(item.id)} />
        <span>Default</span>
      </label>} />)}
    {plannedAgentRunners.map(item => <SettingsRow key={item.id} title={item.label} consequence={item.description}
      status={<StatusDot state="unavailable" label="Not available in this version" />} />)}
  </section>;
}

export function AgentPermissionSettings({ name }: { name: string }) {
  return <section className="settings-group" aria-labelledby={name + "-permissions"}>
    <h3 id={name + "-permissions"}>What the Agent may change</h3>
    <SettingsRow title="Review before applying" consequence="Every change waits for your review. Nothing is applied automatically."
      status={<span className="settings-row-locked"><LockKeyhole size={14} aria-hidden="true" />Always on</span>} />
    <SettingsRow title="Network" consequence="Requests stay on this computer. The Studio sends nothing on its own."
      status={<StatusDot state="off" label="Off" />} />
    <SettingsRow title="Computer use" consequence="Desktop control for agents is unavailable in Studio." />
  </section>;
}

export function AgentConnectionSettings({ name }: { name: string }) {
  return <section className="settings-group" aria-labelledby={name + "-connect"}>
    <h3 id={name + "-connect"}>Agents and connectors</h3>
    <SettingsRow title="Let local agents connect" consequence="Agents on this computer could read requests and return changes for review through a local MCP server."
      status={<StatusDot state="unavailable" label="Not available in this version" />} />
    <SettingsRow title="Connectors" consequence="Bring files and context from design, media and review tools through MCP servers."
      status={<StatusDot state="unavailable" label="Not available in this version" />} />
    <SettingsRow title="Dictation" consequence="Speak a request. Speech would be recognised on this computer."
      status={<StatusDot state="unavailable" label="Not available in this version" />} />
  </section>;
}
