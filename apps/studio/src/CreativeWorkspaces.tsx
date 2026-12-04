import { LockKeyhole, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import ModelContextInspector from "./ModelContextInspector";
import LocalStoryExploration from "./LocalStoryExploration";
import LocalCanvasExploration, { VisualProposalPreview } from "./LocalCanvasExploration";
import { proposalCanvasLayout } from "./canvasLayout";
import type { OfferLocalProposalRound } from "./localProposalRound";
import StoryOrderBranchDraft from "./StoryOrderBranchDraft";
import StoryOrderDecision, { localChoiceIntentPending, localChoiceSource } from "./StoryOrderDecision";
import type { Change, Project, ProposalSet, Scene } from "./types";

type Commit = (change: Change) => Promise<void>;

export { default as RichBriefView } from "./BriefWorkspace";

export { default as RichNarrativeView } from "./NarrativeWorkspace";

export function visibleProposalSets(sets: ProposalSet[], scene: Scene | null) {
  const beatsByReference = new Map((scene?.beats ?? []).flatMap(beat => [
    ["beat:" + beat.id, beat], ["narrative-beat:" + beat.id, beat],
  ]));
  return [...sets].reverse().flatMap(set => {
    const scope = set.scope;
    if (scope.kind === "project") return [{ set, label: "Project" }];
    if (!scene) return [];
    const sceneLabel = "Scene · " + scene.name;
    if (scope.kind === "scene") {
      return scope.scene_id === scene.id ? [{ set, label: sceneLabel }] : [];
    }
    const beats = [...new Set(scope.resource_refs.flatMap(ref => {
      const beat = beatsByReference.get(ref);
      return beat ? [beat] : [];
    }))];
    if (beats.length) return [{ set, label: "Beat · " + beats[0].label + (beats.length > 1 ? " +" + (beats.length - 1) : "") }];
    return scope.resource_refs.includes("scene:" + scene.id) ? [{ set, label: sceneLabel }] : [];
  });
}

export function RichAlternativesView({ project, scene, commit, offer, offerRound }: {
  project: Project; scene: Scene | null; commit: Commit;
  offer?: (change: Change) => Promise<Project>;
  offerRound?: OfferLocalProposalRound;
}) {
  const scope = JSON.stringify([project.id, project.generation, project.active_branch, scene?.id]);
  const [choice, setChoice] = useState<{ scope: string; setId: string } | null>(null);
  const [retainedChoice, setRetainedChoice] = useState<string | null>(null);
  const savedSets = useMemo(() => visibleProposalSets(project.proposal_sets, scene), [project.proposal_sets, scene]);
  const requested = choice?.scope === scope ? savedSets.find(item => item.set.id === choice.setId) : undefined;
  const activeSet = requested ?? savedSets.find(item => item.set.scope.kind !== "project") ?? savedSets[0];

  if (!activeSet && !scene) return (
    <div className="empty-workspace">
      <Sparkles size={24} />
      <strong>No comparison target</strong>
      <span>Select a scene before comparing its structural alternatives.</span>
    </div>
  );

  const proposalSet = activeSet?.set;
  const stale = !!proposalSet && proposalSet.base_revision + 1 !== project.revision;
  const localDecision = !!offer && !!proposalSet && !!localChoiceSource(proposalSet) &&
    typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  const decisionScope = JSON.stringify([scope, proposalSet?.id, project.revision]);
  const decisionPending = !!proposalSet && localDecision &&
    (retainedChoice === decisionScope || localChoiceIntentPending(project, proposalSet));
  return (
    <div className="workspace-scroll alternatives-view">
      <header className="workspace-heading">
        <div>
          <h2>Alternatives</h2>
          <p>These are stored structural proposals with an explicit search budget and base revision.</p>
        </div>
        {proposalSet && <span className={stale ? "status-pill status-stale" : "revision-chip"}>
          {stale ? "STALE SET" : "base r" + proposalSet.base_revision}
        </span>}
      </header>
      {scene && offerRound && <LocalStoryExploration key={scope} project={project} scene={scene} offer={offerRound}
        onSaved={setId => setChoice({ scope, setId })} />}
      {scene && offerRound && <LocalCanvasExploration key={scope} project={project} scene={scene} offer={offerRound}
        onSaved={setId => setChoice({ scope, setId })} />}
      {scene && <ModelContextInspector project={project} scene={scene} />}
      {!proposalSet ? <div className="alternatives-empty-inline">
        <Sparkles size={20} />
        <strong>No proposals for this scene</strong>
        <span>Manual editing and external-agent authoring are available without a model subscription.</span>
      </div> : <>
      {savedSets.length > 1 ? <label>
        Saved proposal set
        <select value={proposalSet.id} onChange={event => setChoice({ scope, setId: event.target.value })}>
          {savedSets.map(({ set, label }) => <option key={set.id} value={set.id}>{label} · base r{set.base_revision}</option>)}
        </select>
      </label> : <p className="field-label">Scope · {activeSet?.label}</p>}
      <div className="proposal-budget">
        <span>Candidate budget <strong>{proposalSet.search_budget.candidates}</strong></span>
        <span>Model calls <strong>{proposalSet.search_budget.model_calls}</strong></span>
        <span>Token ceiling <strong>{proposalSet.search_budget.max_tokens}</strong></span>
      </div>
      <div className="alternatives-grid">
        {proposalSet.proposals.map((proposal, index) => {
          const selected = proposalSet.selected === proposal.id;
          const layout = proposalCanvasLayout(proposal);
          return (
            <article className={"alternative stored-alternative" + (selected ? " selected" : "")} key={proposal.id}>
              <div className="alternative-head">
                <span className="alternative-id">{String.fromCharCode(65 + index)}</span>
                {selected && <span className="selected-label">Selected</span>}
              </div>
              <h3>{proposal.title}</h3>
              <p className="alternative-structure">{proposal.structure.join(" → ")}</p>
              <p>{proposal.rationale}</p>
              {scene && layout && scene.id === layout.scene_id &&
                (!stale || (proposalSet.selected && project.revision === proposalSet.base_revision + 2)) &&
                <VisualProposalPreview project={project} scene={scene} layout={layout} title={proposal.title} />}
              <div className="proposal-footer">
                <span>{proposal.edits.length} typed edit{proposal.edits.length === 1 ? "" : "s"}</span>
                <button type="button" className="button compact"
                  disabled={stale || selected || decisionPending}
                  onClick={() => {
                    if (localDecision && localChoiceIntentPending(project, proposalSet)) return;
                    void commit({ type: "select_proposal", proposal_set_id: proposalSet.id, proposal_id: proposal.id });
                  }}>
                  {selected ? "Selected" : "Select for review"}
                </button>
              </div>
            </article>
          );
        })}
      </div>
      {localDecision && offer && <StoryOrderDecision key={JSON.stringify([scope, proposalSet.id])}
        project={project} set={proposalSet} commit={offer} onRetained={() => setRetainedChoice(decisionScope)} />}
      {offer && (proposalSet.story_order_source || proposalSet.proposals.some(proposalCanvasLayout)) && proposalSet.selected &&
        typeof window !== "undefined" && "__TAURI_INTERNALS__" in window &&
        <StoryOrderBranchDraft key={JSON.stringify([scope, proposalSet.id, proposalSet.selected])}
          project={project} offer={proposalSet} commit={offer} />}
      <div className="evidence-callout">
        <LockKeyhole size={18} />
        <div><strong>Selection is not execution</strong><span>Choosing a proposal records intent. Its edits still pass through normal locks, CAS and transaction checks.</span></div>
      </div>
      </>}
    </div>
  );
}
