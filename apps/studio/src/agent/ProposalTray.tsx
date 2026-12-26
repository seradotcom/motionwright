import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { StatusDot, type StatusState } from "../settings/SettingsRow";
import { ListChecks, Plug } from "../studioIcons";
import type { Project, Scene } from "../types";
import { boardActivity } from "../board/boardActivity";
import { Button, IconButton } from "../ui";
import { agentBridge, bridgeAvailable, relativeTime, useBridgeState, type InboxItem, type ProposalKind } from "./agentBridgeApi";
import type { SceneLimits } from "./sceneCode";

const POLL_MS = 4000;

/** Proposals agents left for this project, refreshed while the bridge is on. */
export function useProposalInbox(projectId: string): { items: InboxItem[]; refresh: () => void } {
  const { state } = useBridgeState();
  const [items, setItems] = useState<InboxItem[]>([]);
  const enabled = Boolean(state?.enabled);
  const refresh = () => {
    if (!bridgeAvailable()) return;
    agentBridge.inbox(projectId).then(setItems, () => setItems([]));
  };
  useEffect(() => {
    if (!enabled) { setItems([]); return; }
    refresh();
    const timer = window.setInterval(refresh, POLL_MS);
    return () => window.clearInterval(timer);
  }, [projectId, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return { items, refresh };
}

/** How many proposals wait for review on the open revision, for entries outside the Agent. */
export function ProposalsWaiting({ project, children }: { project: Project; children: (waiting: number) => ReactNode }) {
  const { items } = useProposalInbox(project.id);
  return <>{children(items.filter(item => item.state === "waiting_for_review" && proposalCurrent(item, project)).length)}</>;
}

type Source = { project_id?: unknown; generation?: unknown; branch_id?: unknown; revision?: unknown; scene_id?: unknown };
const sourceOf = (item: InboxItem): Source => (item.proposal.source && typeof item.proposal.source === "object" ? item.proposal.source : {}) as Source;

/** Whether the proposal was made against the saved project the person has open now. */
export function proposalCurrent(item: InboxItem, project: Pick<Project, "id" | "generation" | "active_branch" | "revision">) {
  const source = sourceOf(item);
  // A board proposal only adds to the board, and scenes written as code name the
  // version of each scene, so a newer project revision leaves both current.
  return source.project_id === project.id && source.generation === project.generation
    && source.branch_id === project.active_branch && (item.kind === "board" || item.kind === "scene-code" || source.revision === project.revision);
}

type RowState = { state: StatusState; label: string };
export function proposalRowState(item: InboxItem, current: boolean): RowState {
  switch (item.state) {
    case "applied": return { state: "ready", label: "Applied" };
    case "declined": return { state: "unavailable", label: "Declined" };
    case "withdrawn": return { state: "unavailable", label: "Withdrawn by the agent" };
    case "stale": return { state: "stale", label: "Out of date" };
    default: return current ? { state: "review", label: "Waiting for review" } : { state: "stale", label: "Out of date" };
  }
}

export type ProposalReviewTarget = { kind: ProposalKind; raw: string; name: string; proposalId: string; limits?: SceneLimits };

/**
 * The inbox button in the Agent header. "Review" hands the proposal to the
 * same review flow as an imported change file; nothing is applied from here.
 */
export default function ProposalTray({ project, scene, canReviewObjective, canReviewPlanning, boardOpen = false, onReview, onImport }: {
  project: Project;
  /** Whether the Board is open: it places board proposals itself. */
  boardOpen?: boolean;
  scene: Scene | null;
  canReviewObjective: boolean;
  canReviewPlanning: boolean;
  onReview: (target: ProposalReviewTarget, launcher: HTMLButtonElement) => void;
  onImport: (launcher: HTMLButtonElement) => void;
}) {
  const { items, refresh } = useProposalInbox(project.id);
  const popupId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const waiting = items.filter(item => item.state === "waiting_for_review" && proposalCurrent(item, project));
  const earlier = items.filter(item => !waiting.includes(item)).slice(0, 20);

  useLayoutEffect(() => {
    if (!open) return;
    const panel = popup.current, button = trigger.current;
    if (!panel || !button) return;
    const anchor = button.getBoundingClientRect();
    const { width } = panel.getBoundingClientRect();
    panel.style.left = Math.max(8, Math.min(anchor.right - width, window.innerWidth - width - 8)) + "px";
    panel.style.top = anchor.bottom + 6 + "px";
  }, [open]);

  if (!bridgeAvailable()) return null;

  const blocked = (item: InboxItem): string | null => {
    const sceneId = sourceOf(item).scene_id;
    if (item.kind === "board") {
      const turn = boardActivity(project.id).find(entry => entry.proposalId === item.proposal_id);
      if (turn?.review?.some(change => change.state === "pending")) return "Some changes wait for your review in the Board's Activity.";
      return "Placing it on the Board.";
    }
    if (item.kind === "objective" && !canReviewObjective) return "Open Narrative to review objective proposals.";
    if ((item.kind === "new-scene" || item.kind === "scene-order") && !canReviewPlanning) return "Open Narrative or Storyboard to review story proposals.";
    if ((item.kind === "objects" || item.kind === "objective") && sceneId !== scene?.id) {
      const target = project.scenes.find(candidate => candidate.id === sceneId);
      return target ? "Open the scene " + target.name + " to review this." : "Its scene is no longer in the project.";
    }
    return null;
  };
  const sceneName = (item: InboxItem) => {
    const sceneId = sourceOf(item).scene_id;
    return project.scenes.find(candidate => candidate.id === sceneId)?.name;
  };
  const review = (item: InboxItem, launcher: HTMLButtonElement) => {
    popup.current?.hidePopover();
    onReview({ kind: item.kind, raw: JSON.stringify(item.proposal), name: "Proposal from " + item.client, proposalId: item.proposal_id, limits: item.limits }, launcher);
  };
  const record = (item: InboxItem, state: "declined" | "stale") => {
    agentBridge.recordReview(item.proposal_id, state).then(refresh, reason => setNotice(reason instanceof Error ? reason.message : String(reason)));
  };
  const row = (item: InboxItem) => {
    const current = proposalCurrent(item, project);
    const status = proposalRowState(item, current);
    const target = sceneName(item);
    const waitingNow = item.state === "waiting_for_review" && current;
    const reason = current ? blocked(item) : null;
    const reviewable = current && (item.state === "waiting_for_review" || item.state === "declined");
    return <li key={item.proposal_id} className="proposal-row" data-waiting={waitingNow || undefined}>
      <Plug size={16} aria-hidden="true" className="proposal-row-icon" />
      <div className="proposal-row-copy">
        <strong title={item.summary}>{item.summary}</strong>
        <small><span>From {item.client}{target ? ", " + target : ""}</span><time dateTime={new Date(item.created_at_ms).toISOString()}>{relativeTime(item.created_at_ms)}</time></small>
      </div>
      {!waitingNow && <StatusDot state={status.state} label={status.label} />}
      {reviewable && <div className="proposal-row-actions">
        {reason ? <p className="proposal-row-blocked">{reason}</p>
          : <Button size="compact" variant={waitingNow ? "secondary" : "ghost"} className="button compact"
            onClick={event => review(item, event.currentTarget)}>{waitingNow ? "Review" : "Review again"}</Button>}
        {waitingNow && <Button size="compact" variant="ghost" className="button compact" onClick={() => record(item, "declined")}>Decline</Button>}
      </div>}
      {item.state === "waiting_for_review" && !current && <div className="proposal-row-actions">
        <Button size="compact" variant="ghost" className="button compact" onClick={() => record(item, "stale")}>Dismiss</Button>
      </div>}
    </li>;
  };

  const label = waiting.length ? "Proposals, " + waiting.length + " waiting" : "Proposals";
  return <>
    <IconButton icon={ListChecks} ref={trigger} className="icon-button proposal-tray-trigger" label={label}
      data-studio-tooltip="Proposals" popoverTarget={popupId} aria-expanded={open} aria-controls={popupId}
      data-waiting={waiting.length > 0 || undefined} />
    <div id={popupId} ref={popup} popover="auto" className="proposal-tray" role="dialog" aria-label="Proposals"
      onToggle={event => { setOpen(event.newState === "open"); if (event.newState === "open") { setNotice(null); refresh(); } }}>
      <h4>Proposals</h4>
      {notice && <p className="proposal-tray-notice" role="status">{notice}</p>}
      {items.length === 0 ? <div className="proposal-tray-empty">
        <p>No proposals yet.</p>
        <small>Changes from your agent wait here until you review them.</small>
      </div> : <>
        {waiting.length > 0 && <section aria-label="Waiting for review"><h5>Waiting for review</h5><ul>{waiting.map(row)}</ul></section>}
        {earlier.length > 0 && <section aria-label="Earlier"><h5>Earlier</h5><ul>{earlier.map(row)}</ul></section>}
      </>}
      <Button size="compact" variant="ghost" className="button compact proposal-tray-import"
        onClick={event => { popup.current?.hidePopover(); onImport(event.currentTarget); }}>Import a change file</Button>
    </div>
  </>;
}
