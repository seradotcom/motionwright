import { proposalCanvasLayout } from "./canvasLayout";
import type { Branch, Project } from "./types";

export function describeCreativeBranchSource(project: Project, branch: Branch | undefined) {
  const origin = branch?.creative_origin;
  if (!branch || !origin || branch.parent_branch === branch.id) return null;
  const parent = project.branches.find(item => item.id === branch.parent_branch);
  const source = project.branch_workspaces.find(item => item.branch_id === branch.id
    && item.base_revision === branch.base_revision)?.base_state;
  if (!parent || !source) return null;
  const base = { name: parent.name, revision: branch.base_revision };
  if (origin.kind === "combined") {
    const donor = project.branches.find(item => item.id === origin.donor_branch_id);
    if (!donor || donor.id === branch.id || donor.id === parent.id || origin.donor_head_revision > branch.base_revision
      || donor.base_revision > origin.donor_head_revision || donor.head_revision < origin.donor_head_revision) return null;
    return { kind: origin.kind, base, donor: { name: donor.name, revision: origin.donor_head_revision } };
  }
  if (origin.kind !== "selected_proposal") return null;
  const offer = source.proposal_sets.find(item => item.id === origin.proposal_set_id);
  if (!offer || offer.selected !== origin.proposal_id || offer.base_revision + 2 !== branch.base_revision) return null;
  const proposal = offer.proposals.find(item => item.id === origin.proposal_id);
  const anchor = proposalCanvasLayout(proposal) ?? offer.story_order_source;
  const beat = anchor && source.scenes.find(item => item.id === anchor.scene_id)?.beats.find(item => item.id === anchor.beat_id);
  if (!proposal || !beat) return null;
  return {
    kind: origin.kind, base, title: proposal.title, beat: beat.label, offeredAt: offer.base_revision,
    budget: offer.search_budget, generated: offer.proposals.length,
  };
}

export default function CreativeBranchSource({ project, branch, label }: {
  project: Project; branch: Branch | undefined; label: string;
}) {
  const source = describeCreativeBranchSource(project, branch);
  if (!source) return null;
  return <dl aria-label={label}>
    <div><dt>Original base</dt><dd>{source.base.name} · r{source.base.revision}</dd></div>
    {source.kind === "combined" ? <div>
      <dt>Original donor</dt><dd>{source.donor.name} · r{source.donor.revision}</dd>
    </div> : <>
      <div><dt>Original proposal</dt><dd>{source.title}</dd></div>
      <div><dt>Authored beat</dt><dd>{source.beat} · offer base r{source.offeredAt}</dd></div>
      <div><dt>Original search budget</dt><dd>{source.generated} of {source.budget.candidates} candidates · {source.budget.model_calls} model calls · {source.budget.max_tokens} tokens</dd></div>
    </>}
  </dl>;
}
