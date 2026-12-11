import { useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, Download, MessageSquare, Plug } from "../studioIcons";
import { Button, MenuChoice } from "../ui";
import { liveConnections, useBridgeState } from "./agentBridgeApi";
import { agentRunnerFooter, agentRunners, chooseAgentRunner, sharedRunnerFooter, type AgentRunner } from "./agentRunners";

const runnerIcons = { "request-file": Download, "chat-app": MessageSquare, "studio-server": Plug } as const;

/** Whether the person's own agent can pick up shared requests right now. */
export function useSharedRunnerReady(): boolean {
  const { state } = useBridgeState();
  return liveConnections(state).length > 0;
}

/** The composer chip that says where a request runs, with its popover. */
export default function RunnerChip({ runner, onManage, compact = false }: { runner: AgentRunner; onManage?: () => void; compact?: boolean }) {
  const popupId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const Icon = runnerIcons[runner.id];
  const sharedReady = useSharedRunnerReady();
  const groups = [
    { label: "Your own agent", runners: agentRunners.filter(item => item.id === "studio-server") },
    { label: "Without a connection", runners: agentRunners.filter(item => item.id !== "studio-server") },
  ];

  useLayoutEffect(() => {
    if (!open) return;
    const panel = popup.current, button = trigger.current;
    if (!panel || !button) return;
    const anchor = button.getBoundingClientRect();
    const { width, height } = panel.getBoundingClientRect();
    const margin = 8;
    panel.style.left = Math.max(margin, Math.min(anchor.right - width, window.innerWidth - width - margin)) + "px";
    panel.style.top = Math.max(margin, anchor.top - 6 - height) + "px";
    panel.querySelector<HTMLInputElement>("input:checked")?.focus({ preventScroll: true });
  }, [open]);

  return <>
    <Button size="compact" ref={trigger} className="button compact agent-runner-chip" popoverTarget={popupId}
      aria-label={"Where this request runs: " + runner.label} data-studio-tooltip="Where this request goes when you send it."
      aria-controls={popupId} aria-expanded={open} data-compact={compact || undefined}>
      <Icon size={15} aria-hidden="true" /><span>{runner.destination}</span><ChevronDown size={12} aria-hidden="true" />
    </Button>
    <div id={popupId} ref={popup} popover="auto" className="agent-runner-popover" role="group" aria-label="Where this request runs"
      onToggle={event => setOpen(event.newState === "open")}
      onKeyDown={event => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        popup.current?.hidePopover();
        trigger.current?.focus();
      }}>
      <h4>Where this request goes</h4>
      {groups.map(group => <div key={group.label} role="radiogroup" aria-label={group.label} className="agent-runner-group">
        <h5>{group.label}</h5>
        {group.runners.map(item => {
          const ready = item.id !== "studio-server" || sharedReady;
          return <MenuChoice key={item.id} rowClassName="agent-runner-row" indicator="check" icon={runnerIcons[item.id]}
            name={popupId + "-runner"} value={item.id} checked={item.id === runner.id}
            label={item.menuLabel} description={ready ? item.menuDescription : "Not connected. Connect an agent in Settings first."}
            onChange={() => {
              if (ready) chooseAgentRunner(item.id);
              else { popup.current?.hidePopover(); onManage?.(); }
            }}
            onKeyDown={event => { if (event.key === "Enter") popup.current?.hidePopover(); }} />;
        })}
      </div>)}
      <p className="agent-runner-footer">{runner.id === "studio-server" ? sharedRunnerFooter : agentRunnerFooter}</p>
      {onManage && <Button size="compact" variant="ghost" className="button compact agent-runner-manage"
        onClick={() => { popup.current?.hidePopover(); onManage(); }}>Manage in Settings</Button>}
    </div>
  </>;
}
