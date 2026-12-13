import { forwardRef, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AgentTerminal, AlertTriangle, ChevronDown, Download, MessageSquare, Plus } from "../studioIcons";
import { Button, MenuChoice } from "../ui";
import { bridgeAvailable, liveConnections, relativeTime, useBridgeState } from "./agentBridgeApi";
import { agentRunnersFrom, chooseAgentRunner, manualRunners, runnerFooter, type AgentRunner } from "./agentRunners";

/** Whether any agent on this computer can pick up shared requests right now. */
export function useSharedRunnerReady(): boolean {
  const { state } = useBridgeState();
  return liveConnections(state).length > 0;
}

export type RunnerChipHandle = {
  /** Opens the menu with the first choice focused, e.g. when send has nowhere to go. */
  open: () => void;
};

type Props = {
  runner: AgentRunner;
  onManage?: () => void;
  /** Opens the connect dialog. With a connection id, at its setup step. */
  onConnect?: (connectionId?: string) => void;
  compact?: boolean;
};

const manualIcons = { "request-file": Download, "chat-app": MessageSquare } as const;

/** The chip's icon: one glyph for every agent, a warning by form when it is unavailable. */
function chipIcon(runner: AgentRunner) {
  if (runner.kind === "manual") return manualIcons[runner.id as keyof typeof manualIcons];
  if (runner.status?.state === "unavailable") return AlertTriangle;
  return AgentTerminal;
}

/** The accessible name after "Where this request runs: ". */
export function chipName(runner: AgentRunner): string {
  if (runner.kind !== "agent") return runner.label;
  const status = runner.status?.state;
  if (status === "waiting") return runner.label + ", waiting for first contact";
  if (status === "unavailable") return runner.label + ", unavailable";
  return runner.model ? runner.label + ", model " + runner.model : runner.label;
}

export function chipTooltip(runner: AgentRunner): string {
  if (runner.kind === "none") return "Connect an agent, or send the request yourself.";
  if (runner.kind === "manual") return runner.id === "chat-app"
    ? "Copies the request for any chat assistant." : "Saves a request file for the agent you already use.";
  const status = runner.status;
  if (status?.state === "waiting") return runner.label + " has not contacted the Studio yet.";
  if (status?.state === "unavailable") return status.reason;
  if (status?.state === "checking") return "Checking " + runner.label + ".";
  return "Requests are shared with " + runner.label + ".";
}

/** The chip in the composer that says where a request goes, with its menu. */
const RunnerChip = forwardRef<RunnerChipHandle, Props>(function RunnerChip({ runner, onManage, onConnect, compact = false }, ref) {
  const popupId = useId();
  const titleId = useId();
  const agentsTitle = useId();
  const modelTitle = useId();
  const manualTitle = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const desktop = bridgeAvailable();
  const { state } = useBridgeState(open ? 5_000 : undefined, open);
  const agents = useMemo(() => agentRunnersFrom(state), [state]);
  const selectedAgent = runner.kind === "agent" ? agents.find(item => item.id === runner.id) ?? runner : null;
  const Icon = chipIcon(runner);
  const showSearch = agents.length + manualRunners.length > 8;
  const match = (text: string) => !query.trim() || text.toLowerCase().includes(query.trim().toLowerCase());
  const shownAgents = agents.filter(item => match(item.label));
  const shownManual = manualRunners.filter(item => match(item.menuLabel));
  const name = popupId + "-destination";

  useImperativeHandle(ref, () => ({ open: () => { popup.current?.showPopover(); } }), []);

  useLayoutEffect(() => {
    if (!open) { setQuery(""); return; }
    const panel = popup.current, button = trigger.current;
    if (!panel || !button) return;
    const anchor = button.getBoundingClientRect();
    const { width, height } = panel.getBoundingClientRect();
    const margin = 8;
    panel.style.left = Math.max(margin, Math.min(anchor.right - width, window.innerWidth - width - margin)) + "px";
    panel.style.top = Math.max(margin, anchor.top - 6 - height) + "px";
    const first = panel.querySelector<HTMLElement>("input:checked") ?? panel.querySelector<HTMLElement>(".agent-runner-connect-row")
      ?? panel.querySelector<HTMLElement>("input[type=radio]");
    // The popover finishes opening after this effect; focus lands on the next frame.
    const frame = requestAnimationFrame(() => first?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const close = () => popup.current?.hidePopover();
  const closeOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    // Enter confirms here; it must not submit the composer or press the chip again.
    event.preventDefault();
    close();
  };
  const connect = (connectionId?: string) => { close(); onConnect?.(connectionId); };

  const agentDetail = (item: AgentRunner) => {
    const status = item.status;
    const scope = agents.filter(other => other.label === item.label).length > 1 ? item.menuDescription : null;
    if (status?.state === "unavailable") return <span>{status.reason}</span>;
    if (status?.state === "waiting") return <><span>Waiting for first contact</span>{scope && <span className="agent-runner-detail">{scope}</span>}</>;
    return <><span>Connected</span><span className="agent-runner-detail">
      {scope ?? (item.lastSeenMs ? "Last seen " + relativeTime(item.lastSeenMs).toLowerCase() : null)}</span></>;
  };

  return <>
    <Button size="compact" ref={trigger} className="button compact agent-runner-chip" popoverTarget={popupId}
      aria-label={"Where this request runs: " + chipName(runner)} data-studio-tooltip={chipTooltip(runner)}
      aria-haspopup="dialog" aria-controls={popupId} aria-expanded={open} data-compact={compact || undefined}
      data-state={runner.kind === "agent" ? runner.status?.state : runner.kind}
      onKeyDown={event => { if (event.key === "ArrowUp" && !open) { event.preventDefault(); popup.current?.showPopover(); } }}>
      <Icon size={15} aria-hidden="true" className="agent-runner-chip-icon" />
      <span className="agent-runner-chip-label">{runner.chipLabel}</span>
      {runner.kind === "agent" && runner.status?.state === "waiting" && <i className="agent-runner-chip-dot" aria-hidden="true" />}
      {selectedAgent?.model && <span className="agent-runner-chip-model">{selectedAgent.model}</span>}
      <ChevronDown size={12} aria-hidden="true" />
    </Button>
    <div id={popupId} ref={popup} popover="auto" className="agent-runner-popover" role="dialog" aria-labelledby={titleId}
      onToggle={event => setOpen(event.newState === "open")}
      onKeyDown={event => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        close();
        trigger.current?.focus();
      }}>
      <h4 id={titleId}>Where this request goes</h4>
      {showSearch && <input type="search" className="agent-runner-search" aria-label="Find an agent or model" placeholder="Find an agent or model"
        value={query} onChange={event => setQuery(event.target.value)} />}
      <div className="agent-runner-rows">
        {desktop && !agents.length && onConnect && <button type="button" className="mw-menu-row agent-runner-connect-row" data-size="tall"
          onClick={() => connect()}>
          <span className="agent-runner-connect-tile" aria-hidden="true"><AgentTerminal size={16} /></span>
          <span className="mw-menu-row-copy">
            <span className="mw-menu-row-label">Connect an agent</span>
            <small>Use the agent you already have on this computer.</small>
          </span>
        </button>}
        {shownAgents.length > 0 && <div role="radiogroup" aria-labelledby={agentsTitle} className="agent-runner-group">
          <h5 id={agentsTitle}>Agents</h5>
          {shownAgents.map(item => {
            const unavailable = item.status?.state === "unavailable";
            const waiting = item.status?.state === "waiting";
            return <div key={item.id} className="agent-runner-agent" data-state={item.status?.state}>
              <MenuChoice rowClassName="agent-runner-row" indicator="check" icon={item.status?.state === "unavailable" ? AlertTriangle : AgentTerminal}
                name={name} value={item.id} checked={item.id === runner.id}
                label={item.label} description={agentDetail(item)}
                // An unavailable agent is often the chosen one: a click, not a change, sends it to Settings.
                onClick={unavailable ? event => { event.preventDefault(); close(); onManage?.(); } : undefined}
                onChange={() => { if (!unavailable) chooseAgentRunner(item.id, item.label); }}
                onKeyDown={event => {
                  if (unavailable && event.key === "Enter") { event.preventDefault(); close(); onManage?.(); return; }
                  closeOnEnter(event);
                }} />
              {waiting && onConnect && <Button size="compact" variant="ghost" className="button compact agent-runner-finish"
                onClick={() => connect(item.connectionId)}>Finish setup</Button>}
              {unavailable && onManage && <Button size="compact" variant="ghost" className="button compact agent-runner-finish"
                onClick={() => { close(); onManage(); }}>Fix in Settings</Button>}
            </div>;
          })}
        </div>}
        {selectedAgent && <div role="group" aria-labelledby={modelTitle} className="agent-runner-group agent-runner-model">
          <h5 id={modelTitle}>Model</h5>
          {selectedAgent.model
            ? <p><span className="agent-runner-model-name">{selectedAgent.model}</span><span className="agent-runner-detail">reported by {selectedAgent.label}</span>
              <small>Change it in {selectedAgent.label}.</small></p>
            : <p>Chosen in {selectedAgent.label}.</p>}
        </div>}
        {shownManual.length > 0 && <div role="radiogroup" aria-labelledby={manualTitle} className="agent-runner-group">
          <h5 id={manualTitle}>Without an agent</h5>
          {shownManual.map(item => <MenuChoice key={item.id} rowClassName="agent-runner-row" indicator="check" icon={manualIcons[item.id as keyof typeof manualIcons]}
            name={name} value={item.id} checked={item.id === runner.id}
            label={item.menuLabel} description={item.menuDescription}
            onChange={() => chooseAgentRunner(item.id)}
            onKeyDown={closeOnEnter} />)}
        </div>}
        {showSearch && !shownAgents.length && !shownManual.length && <p className="agent-runner-empty">No agent or model matches.</p>}
      </div>
      {!desktop && <p className="agent-runner-note">Connecting an agent needs the desktop app.</p>}
      <p className="agent-runner-footer">{runnerFooter(runner)}</p>
      <div className="agent-runner-actions">
        {desktop && agents.length > 0 && onConnect && <Button size="compact" className="button compact agent-runner-connect"
          onClick={() => connect()}><Plus size={14} aria-hidden="true" />Connect an agent</Button>}
        {onManage && <Button size="compact" variant="ghost" className="button compact agent-runner-manage"
          onClick={() => { close(); onManage(); }}>Manage in Settings</Button>}
      </div>
    </div>
  </>;
});

export default RunnerChip;
