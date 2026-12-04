import { useRef, useState } from "react";
import type { Change, Project, ProposalSet } from "./types";
import { sameValue } from "./creativeProduction";
import { previewCanvasLayout, proposalCanvasLayout } from "./canvasLayout";

type Attempt = { branchId: string; revision: number; name: string };
type Draft = { name: string; attempt: Attempt | null };
type Commit = (change: Change) => Promise<Project>;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const asciiLower = (name: string) => name.replace(/[A-Z]/g, letter => letter.toLowerCase());
const validName = (name: string) => name.trim() !== "" && new TextEncoder().encode(name).length <= 120
  && !/[\u0000-\u001f\u007f-\u009f]/u.test(name);

function readDraft(key: string): Draft {
  const raw = localStorage.getItem(key);
  if (raw === null) return { name: "", attempt: null };
  if (raw.length > 2048) throw new Error("The story branch recovery copy is too large.");
  const draft: Draft = JSON.parse(raw);
  if (!draft || typeof draft.name !== "string" || draft.name.length > 120
    || (draft.attempt !== null && (!draft.attempt || !uuid.test(draft.attempt.branchId)
      || !Number.isSafeInteger(draft.attempt.revision) || draft.attempt.revision < 0 || !validName(draft.attempt.name))))
    throw new Error("The story branch recovery copy could not be read.");
  return draft;
}

export default function StoryOrderBranchDraft({ project, offer, commit }: {
  project: Project; offer: ProposalSet; commit: Commit;
}) {
  const key = "motionwright.story-branch/1/" +
    JSON.stringify([project.id, project.generation, project.active_branch, offer.id, offer.selected]);
  const [initial] = useState(() => {
    try { return { draft: readDraft(key), error: null }; }
    catch { return { draft: { name: "", attempt: null }, error: "The recovery copy is unavailable. It was left untouched." }; }
  });
  const [draft, setDraft] = useState<Draft>(initial.draft);
  const [error, setError] = useState<string | null>(initial.error);
  const [storageBlocked, setStorageBlocked] = useState(!!initial.error);
  const [working, setWorking] = useState(false);
  const inFlight = useRef(false);
  const proposal = offer.proposals.find(candidate => candidate.id === offer.selected);
  const order = proposal?.edits.length === 1 && proposal.edits[0].kind === "scene_order"
    ? proposal.edits[0].scene_ids : null;
  const layout = proposalCanvasLayout(proposal);
  const eligible = (!!layout || (!!offer.story_order_source && !!order)) && project.revision === offer.base_revision + 2;
  const kind = layout ? "layout" : "story";
  const nameLabel = layout ? "Layout branch name" : "Story branch name";
  const nameTaken = project.branches.some(branch => asciiLower(branch.name) === asciiLower(draft.name.trim()));

  function observedBranch(head: Project, attempt: Attempt) {
    if ((!order && !layout) || head.id !== project.id || head.generation !== project.generation
      || head.active_branch !== project.active_branch || head.revision <= attempt.revision) return undefined;
    const branch = head.branches.find(item => item.id === attempt.branchId
      && item.parent_branch === project.active_branch && item.name === attempt.name
      && item.base_revision === attempt.revision && item.head_revision > attempt.revision && !item.protected);
    const workspace = branch && head.branch_workspaces.find(item =>
      item.branch_id === branch.id && item.base_revision === attempt.revision);
    if (!workspace || !sameValue(workspace.base_state.audio, workspace.current_state.audio)) return undefined;
    if (layout) {
      const base = workspace.base_state.scenes.find(scene => scene.id === layout.scene_id);
      const candidate = workspace.current_state.scenes.find(scene => scene.id === layout.scene_id);
      try {
        if (base && candidate && sameValue(candidate.nodes, previewCanvasLayout(base, layout))) return branch;
      } catch { return undefined; }
      return undefined;
    }
    return sameValue(workspace.current_state.scenes.map(scene => scene.id), order) ? branch : undefined;
  }
  const saved = draft.attempt && observedBranch(project, draft.attempt);

  function retain(next: Draft) {
    try {
      const retained = readDraft(key);
      if (retained.attempt) {
        setDraft(retained);
        return false;
      }
      localStorage.setItem(key, JSON.stringify(next));
      setDraft(next);
      setStorageBlocked(false);
      return true;
    } catch {
      if (!next.attempt) setDraft(next);
      setStorageBlocked(true);
      setError("The branch draft could not be retained. No create request was sent.");
      return false;
    }
  }

  async function create() {
    if (!eligible || !proposal || !validName(draft.name) || nameTaken || initial.error || storageBlocked || draft.attempt || inFlight.current) return;
    inFlight.current = true;
    setError(null);
    setWorking(true);
    try {
      const attempt = { branchId: crypto.randomUUID(), revision: project.revision, name: draft.name.trim() };
      if (!retain({ ...draft, attempt })) return;
      const receipt = await commit({
        type: layout ? "materialize_canvas_layout" : "materialize_story_order",
        proposal_set_id: offer.id, proposal_id: proposal.id,
        candidate_branch_id: attempt.branchId, candidate_name: attempt.name,
      });
      if (receipt.revision !== attempt.revision + 1 || !observedBranch(receipt, attempt))
        throw new Error("The branch acknowledgement could not be verified.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      inFlight.current = false;
      setWorking(false);
    }
  }

  if (!eligible && !draft.attempt && !draft.name && !error) return null;
  return <section className="production-plan" aria-label={"Selected " + kind + " branch"}>
    <h3>Create an editable {kind} branch</h3>
    {saved ? <p role="status">Saved inactive branch {saved.name}. Compare it from Review.</p> : <>
      <p>{layout ? "The selected composition changes only the chosen objects on a separate branch."
        : "The selected order is realized on a separate branch with the same voice and source objects."}</p>
      <label className="production-field">{nameLabel}
        <input aria-label={nameLabel} maxLength={120} value={draft.name}
          disabled={working || !!draft.attempt || !!initial.error}
          onChange={event => { setError(null); retain({ name: event.target.value, attempt: null }); }} />
      </label>
      {draft.attempt ? <p role="status">{working ? "Creating the branch…" :
        "The branch outcome is unconfirmed. Reopen the project to read the saved branch before taking another action."}</p>
        : <button type="button" className="button compact"
          disabled={!eligible || !validName(draft.name) || nameTaken || storageBlocked || working}
          onClick={() => void create()}>Create inactive {kind} branch</button>}
      {nameTaken && !draft.attempt && <p role="status">Choose a branch name that is not already in use.</p>}
      {!eligible && !draft.attempt && <p role="status">The chosen proposal is no longer current. The branch name is retained.</p>}
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
