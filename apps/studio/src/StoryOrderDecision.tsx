import { useRef, useState } from "react";
import { brandLocked } from "./brandAuthoringDraft";
import { proposalCanvasLayout } from "./canvasLayout";
import { sameValue } from "./creativeProduction";
import type { Change, Project, ProposalSet } from "./types";
import type { CreativeDecision, StoryOrderRejection } from "./brandGovernance";

type Selection = Extract<Change, { type: "select_story_order_with_reason" | "select_canvas_layout_with_reason" }>;
const textFits = (value: string, bytes: number) => value.trim() !== ""
  && new TextEncoder().encode(value).length <= bytes && !/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/u.test(value);

export function localChoiceSource(set: ProposalSet) {
  if (set.story_order_source) return { sceneId: set.story_order_source.scene_id, visual: false };
  const layout = proposalCanvasLayout(set.proposals[0]);
  return layout ? { sceneId: layout.scene_id, visual: true } : null;
}

function intentKey(project: Project, set: ProposalSet) {
  const prefix = localChoiceSource(set)?.visual ? "motionwright.visual-choice/1/" : "motionwright.story-choice/1/";
  return prefix + JSON.stringify([
    project.id, project.generation, project.active_branch, project.revision, set.id,
  ]);
}

export function localChoiceIntentPending(project: Project, set: ProposalSet): boolean {
  if (typeof window === "undefined" || !localChoiceSource(set) || set.selected) return false;
  try { return sessionStorage.getItem(intentKey(project, set)) !== null; }
  catch { return true; }
}

export default function StoryOrderDecision({ project, set, commit, onRetained }: {
  project: Project; set: ProposalSet; commit: (change: Change) => Promise<Project>; onRetained: () => void;
}) {
  const [proposalId, setProposalId] = useState("");
  const [author, setAuthor] = useState("");
  const [rationale, setRationale] = useState("");
  const [rejectedNotes, setRejectedNotes] = useState<Record<string, string>>({});
  const source = localChoiceSource(set);
  const visual = source?.visual === true;
  const sectionLabel = visual ? "Private visual decision" : "Private story decision";
  const strategyLabel = visual ? "Visual strategy" : "Story strategy";
  const [retained, setRetained] = useState(() => localChoiceIntentPending(project, set));
  const [working, setWorking] = useState(false);
  const [issue, setIssue] = useState<string | null>(null);
  const inFlight = useRef(false);
  const anchorFor = (decision?: CreativeDecision) =>
    visual ? decision?.canvas_layout_choice : decision?.story_order_choice;
  const retainedDecision = project.production_design?.project_decisions?.find(decision => {
    const anchor = anchorFor(decision);
    return anchor?.proposal_set_id === set.id && anchor.proposal_id === set.selected;
  });
  const otherProposals = set.proposals.filter(proposal => proposal.id !== proposalId);
  const rejected: StoryOrderRejection[] = otherProposals.flatMap(proposal => {
    const note = rejectedNotes[proposal.id]?.trim();
    return note ? [{ proposal_id: proposal.id, rationale: note }] : [];
  });
  const eligible = !!source && !set.selected && project.revision === set.base_revision + 1;
  const decisionLocked = brandLocked(project);
  const ready = eligible && !decisionLocked && set.proposals.some(choice => choice.id === proposalId) &&
    textFits(author, 160) && textFits(rationale, 2000) && rejected.every(choice => textFits(choice.rationale, 2000));

  async function save() {
    if (!ready || retained || inFlight.current || localChoiceIntentPending(project, set)) return;
    inFlight.current = true;
    setIssue(null);
    setWorking(true);
    const change: Selection = {
      type: visual ? "select_canvas_layout_with_reason" : "select_story_order_with_reason",
      proposal_set_id: set.id, proposal_id: proposalId,
      decision_id: crypto.randomUUID(), author: author.trim(), rationale: rationale.trim(), rejected,
    };
    try {
      // Keep only the original intent identities in session recovery.
      // Private rationale remains in the editor until the canonical save.
      sessionStorage.setItem(intentKey(project, set), JSON.stringify({
        decisionId: change.decision_id, proposalId: change.proposal_id,
      }));
    } catch {
      setIssue("The choice could not be retained. No selection was sent.");
      setWorking(false);
      inFlight.current = false;
      return;
    }
    setRetained(true);
    onRetained();
    try {
      const saved = await commit(change);
      const choice = saved.proposal_sets.find(value => value.id === set.id);
      const decision = saved.production_design?.project_decisions?.find(value => value.id === change.decision_id);
      const anchor = anchorFor(decision);
      if (saved.id !== project.id || saved.generation !== project.generation || saved.active_branch !== project.active_branch
        || saved.revision !== project.revision + 1 || choice?.selected !== proposalId
        || decision?.scene_id !== source?.sceneId || decision?.author !== change.author
        || decision?.rationale !== change.rationale || anchor?.proposal_set_id !== set.id
        || anchor?.proposal_id !== proposalId || anchor?.source_revision !== project.revision
        || !sameValue(anchor.rejected ?? [], rejected)) throw new Error("The choice was not confirmed.");
    } catch {
      setIssue("The choice outcome is unconfirmed. Reopen the project to inspect the saved decision.");
    } finally {
      setWorking(false);
      inFlight.current = false;
    }
  }

  if (retainedDecision) return <section className="production-plan" aria-label={sectionLabel}>
    <h3>Saved private decision</h3>
    <p><strong>{retainedDecision.author}</strong> · {set.proposals.find(proposal => proposal.id === set.selected)?.title}</p>
    <p>{retainedDecision.rationale}</p>
    {anchorFor(retainedDecision)?.rejected?.map(choice => <p key={choice.proposal_id}>
      <strong>Rejected · {set.proposals.find(proposal => proposal.id === choice.proposal_id)?.title ?? choice.proposal_id}</strong>
      {" "}{choice.rationale}
    </p>)}
  </section>;
  if (!eligible && !retained && !author && !rationale) return null;
  return <section className="production-plan" aria-label={sectionLabel}>
    <details open={retained || undefined}>
      <summary>Select with a private reason</summary>
      <label className="production-field">{strategyLabel}
        <select aria-label={strategyLabel} disabled={retained} value={proposalId} onChange={event => setProposalId(event.target.value)}>
          <option value="">Choose a saved strategy</option>
          {set.proposals.map(proposal => <option key={proposal.id} value={proposal.id}>{proposal.title}</option>)}
        </select>
      </label>
      <label className="production-field">Decision author
        <input aria-label="Decision author" maxLength={160} disabled={retained}
          value={author} onChange={event => setAuthor(event.target.value)} />
      </label>
      <label className="production-field">Reason for the choice
        <textarea aria-label="Reason for the choice" maxLength={2000} rows={2} disabled={retained}
          value={rationale} onChange={event => setRationale(event.target.value)} />
      </label>
      {proposalId && otherProposals.map(proposal => <label key={proposal.id} className="production-field">
        Reason to reject {proposal.title} (optional)
        <textarea aria-label={"Reason to reject " + proposal.title} maxLength={2000} rows={2} disabled={retained}
          value={rejectedNotes[proposal.id] ?? ""}
          onChange={event => setRejectedNotes({ ...rejectedNotes, [proposal.id]: event.target.value })} />
      </label>)}
      <button type="button" className="button compact" disabled={!ready || retained || working}
        onClick={() => void save()}>Save reason and select</button>
      {retained && !issue && <p role="status">{working ? "Saving the private choice…" :
        "Check the saved project before making another choice."}</p>}
      {decisionLocked && <p role="status">The project content lock protects private decisions.</p>}
      {!eligible && !retained && <p role="status">The offer changed. Your draft remains in this editor.</p>}
      {issue && <p role="alert">{issue}</p>}
    </details>
  </section>;
}
