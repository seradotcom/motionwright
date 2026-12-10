import { ArrowRight, LockKeyhole, Sparkles } from "./studioIcons";
import { useEffect, useMemo, useRef, type ComponentProps } from "react";
import CreativeAlternativesPanel from "./CreativeAlternativesPanel";
import ModelContextInspector from "./ModelContextInspector";
import type { Change, Project, Scene } from "./types";
import { Button } from "./ui";

type Commit = (change: Change) => Promise<void>;

export { default as RichBriefView } from "./BriefWorkspace";

export { default as RichNarrativeView } from "./NarrativeWorkspace";

export function RichAlternativesView({ project, scene, commit, savedAlternatives }: {
  project: Project;
  scene: Scene | null;
  commit: Commit;
  savedAlternatives: ComponentProps<typeof CreativeAlternativesPanel>;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const savedHeading = useRef<HTMLHeadingElement>(null);
  const combinationHeading = useRef<HTMLHeadingElement>(null);
  const returning = useRef(Boolean(savedAlternatives.combinationNavigation?.resume));
  useEffect(() => {
    if (!returning.current) heading.current?.focus();
  }, []);
  const proposalSet = useMemo(() => {
    if (!scene) return null;
    return [...project.proposal_sets].reverse().find((set) => set.scope.kind === "scene" && set.scope.scene_id === scene.id) ?? null;
  }, [project.proposal_sets, scene]);

  const stale = proposalSet !== null && proposalSet.base_revision + 1 !== project.revision;
  return (
    <div className="workspace-scroll alternatives-view">
      <header className="workspace-heading">
        <div>
          <h2 ref={heading} tabIndex={-1}>Alternatives</h2>
        </div>
        <div className="review-heading-actions">
          {proposalSet && <span className={stale ? "status-pill status-stale" : "revision-chip"}>
            {stale ? "STALE SET" : "base r" + proposalSet.base_revision}
          </span>}
          {project.branch_workspaces.some(snapshot => snapshot.branch_id !== project.active_branch) && <>
            <Button size="compact" className="button compact" onClick={() => savedHeading.current?.focus()}>Saved alternatives</Button>
            <Button size="compact" className="button compact" onClick={() => combinationHeading.current?.focus()}>
              Combine alternatives <ArrowRight size={14} aria-hidden="true"/>
            </Button>
          </>}
        </div>
      </header>
      {scene && <ModelContextInspector project={project} scene={scene} />}
      {proposalSet ? <>
      <div className="proposal-budget">
        <span>Candidate budget <strong>{proposalSet.search_budget.candidates}</strong></span>
        <span>Model calls <strong>{proposalSet.search_budget.model_calls}</strong></span>
        <span>Token ceiling <strong>{proposalSet.search_budget.max_tokens}</strong></span>
      </div>
      <div className="alternatives-grid">
        {proposalSet.proposals.map((proposal) => {
          const selected = proposalSet.selected === proposal.id;
          return (
            <article className={"alternative stored-alternative" + (selected ? " selected" : "")} key={proposal.id}>
              {selected && <span className="selected-label">Selected</span>}
              <h3>{proposal.title}</h3>
              <p className="alternative-structure">{proposal.structure.join(" → ")}</p>
              <p>{proposal.rationale}</p>
              <div className="proposal-footer">
                <span>{proposal.edits.length} typed edit{proposal.edits.length === 1 ? "" : "s"}</span>
                <Button size="compact" className="button compact"
                  disabled={stale || selected}
                  onClick={() => commit({ type: "select_proposal", proposal_set_id: proposalSet.id, proposal_id: proposal.id })}>
                  {selected ? "Selected" : "Select for review"}
                </Button>
              </div>
            </article>
          );
        })}
      </div>
      <div className="evidence-callout">
        <LockKeyhole size={18} />
        <div><strong>Proposal selection</strong><span>Selected proposals are ready for review. Applying edits requires a separate action.</span></div>
      </div>
      </> : <div className="alternatives-empty-inline">
        <Sparkles size={20} aria-hidden="true" />
        <strong>{scene ? "No proposals for this scene" : "Select a scene to review proposals"}</strong>
      </div>}
      <CreativeAlternativesPanel {...savedAlternatives} heading={savedHeading} combinationHeading={combinationHeading}/>
    </div>
  );
}
