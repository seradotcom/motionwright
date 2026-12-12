import { useState, type Ref } from "react";
import { ArrowDown, ArrowUp } from "./studioIcons";
import { assistantPlanningMatches, type AssistantPlanningProposal } from "./assistantExchange";
import type { Project } from "./types";
import { Button, IconButton, DisclosureChevron } from "./ui";

export default function AssistantPlanningReview({ project, proposal, busy, inConversation = false, headingRef, onUse, onBack }: {
  project: Project;
  proposal: AssistantPlanningProposal;
  busy: boolean;
  inConversation?: boolean;
  headingRef: Ref<HTMLHeadingElement>;
  onUse: (proposal: AssistantPlanningProposal) => void;
  onBack: () => void;
}) {
  const [draftOrder, setDraftOrder] = useState<string[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const current = assistantPlanningMatches(project, proposal);
  const order = proposal.kind === "scene-order" ? draftOrder ?? proposal.sceneIds : null;
  const selectedIndex = selected && order ? order.indexOf(selected) : -1;
  const canEdit = inConversation && current && order !== null;
  const foldReason = inConversation && order !== null;
  const unchanged = order?.every((id, index) => id === project.scenes[index]?.id);
  const sceneNames = order ? new Map(project.scenes.map(scene => [scene.id, scene.name])) : null;
  const name = proposal.kind === "new-scene" ? proposal.name : null;

  function move(delta: number) {
    if (!canEdit || !order || selectedIndex < 0) return;
    const destination = selectedIndex + delta;
    if (destination < 0 || destination >= order.length) return;
    const next = order.slice();
    const [scene] = next.splice(selectedIndex, 1);
    next.splice(destination, 0, scene);
    setDraftOrder(next);
    setError(null);
  }

  function useDraft() {
    try {
      onUse(proposal.kind === "scene-order" && order ? { ...proposal, sceneIds: order } : proposal);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }

  return <section className="assistant-exchange-step assistant-planning-review" aria-label={order ? "Scene order proposal" : "Blank scene proposal"}>
    <h3 ref={headingRef} tabIndex={-1}>{order ? "Review scene order" : "Review new blank scene"}</h3>
    {order && <table className="assistant-scene-order-comparison">
      <thead><tr>
        <th scope="col"><span className="sr-only">Position</span></th>
        <th scope="col">Saved order</th>
        <th scope="col">Proposed order</th>
      </tr></thead>
      <tbody>{Array.from({ length: Math.max(project.scenes.length, order.length) }, (_, index) => {
        const id = order[index];
        const proposedName = id ? sceneNames?.get(id) ?? "Scene unavailable" : "No scene";
        return <tr key={index}>
          <th scope="row">{index + 1}</th>
          <td>{project.scenes[index]?.name ?? "No scene"}</td>
          <td>{canEdit && id ? <Button size="compact" className="button compact assistant-order-scene"
            aria-pressed={selected === id} onClick={() => setSelected(id)}>{proposedName}</Button> : proposedName}</td>
        </tr>;
      })}</tbody>
    </table>}
    {canEdit && <div className="assistant-order-actions" role="group" aria-label="Move selected scene">
      <IconButton icon={ArrowUp} iconSize={17} className="icon-button" label="Move selected scene up"
        aria-disabled={selectedIndex <= 0} onClick={() => move(-1)} />
      <IconButton icon={ArrowDown} iconSize={17} className="icon-button" label="Move selected scene down"
        aria-disabled={selectedIndex < 0 || selectedIndex >= order.length - 1} onClick={() => move(1)} />
      {selectedIndex >= 0 && <span role="status" className="sr-only">{sceneNames?.get(selected ?? "")} is at position {selectedIndex + 1}</span>}
    </div>}
    {!foldReason && <dl className="editor-compare-values">
      {name && <><div><dt>Scene name</dt><dd>{name}</dd></div><div><dt>Placement</dt><dd>End of the project</dd></div></>}
      <div><dt>Reason</dt><dd>{proposal.rationale}</dd></div>
    </dl>}
    {error && <p className="production-error" role="alert">{error}</p>}
    {!current && <p className="production-help">The project changed. Prepare a new request before using this proposal.</p>}
    {unchanged && current && <p className="production-help">The proposed order matches the saved cut.</p>}
    <div className="assistant-planning-actions">
      {current && <Button variant="primary" className="button button-primary" disabled={busy || unchanged} onClick={useDraft}>
        {order ? "Use as order draft" : "Continue to add scene"}</Button>}
      <Button size="compact" className="button compact" onClick={onBack}>{inConversation ? "Back to conversation" : "Back to change files"}</Button>
    </div>
    {foldReason && <details className="assistant-paste-exchange">
      <summary><DisclosureChevron />Proposal reason</summary>
      <p dir="auto">{proposal.rationale}</p>
    </details>}
  </section>;
}
