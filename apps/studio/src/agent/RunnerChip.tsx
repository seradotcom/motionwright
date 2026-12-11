import { useId, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown, Download, MessageSquare } from "../studioIcons";
import { Button } from "../ui";
import { agentRunnerFooter, agentRunners, chooseAgentRunner, type AgentRunner } from "./agentRunners";

const runnerIcons = { "request-file": Download, "chat-app": MessageSquare } as const;

/** The composer chip that says where a request runs, with its popover. */
export default function RunnerChip({ runner, onManage, compact = false }: { runner: AgentRunner; onManage?: () => void; compact?: boolean }) {
  const popupId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const Icon = runnerIcons[runner.id];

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
      aria-label={"Where this request runs: " + runner.label} data-studio-tooltip="Where this request runs"
      aria-controls={popupId} aria-expanded={open} data-compact={compact || undefined}>
      <Icon size={15} aria-hidden="true" /><span>{runner.label}</span><ChevronDown size={12} aria-hidden="true" />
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
      <h4>Where this request runs</h4>
      <div role="radiogroup" aria-label="Runner">
        {agentRunners.map(item => {
          const RowIcon = runnerIcons[item.id];
          return <label key={item.id} className="agent-runner-row">
            <input type="radio" name={popupId + "-runner"} value={item.id} checked={item.id === runner.id}
              onChange={() => chooseAgentRunner(item.id)}
              onKeyDown={event => { if (event.key === "Enter") popup.current?.hidePopover(); }} />
            <RowIcon size={16} aria-hidden="true" />
            <span><strong>{item.label}</strong><small>{item.description}</small></span>
            <span className="agent-runner-state"><i aria-hidden="true" />Ready</span>
            {item.id === runner.id && <Check size={15} aria-hidden="true" className="agent-runner-check" />}
          </label>;
        })}
      </div>
      {onManage && <Button size="compact" variant="ghost" className="button compact agent-runner-manage"
        onClick={() => { popup.current?.hidePopover(); onManage(); }}>Manage runners</Button>}
      <p className="agent-runner-footer">{agentRunnerFooter}</p>
    </div>
  </>;
}
