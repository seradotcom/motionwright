import { useMemo, useState } from "react";
import BranchCombinationEditor from "./BranchCombinationEditor";
import CreativeBranchSource from "./CreativeBranchSource";
import StoryOrderComparison from "./StoryOrderComparison";
import type { BranchCombinationCapability } from "./branchCombinationDraft";
import { ArrowLeftRight, GitCompareArrows, ShieldAlert } from "lucide-react";
import type { Change, Project, RationalTime, SourceReference } from "./types";
import { inspectCreativeAlternative, type CreativeDifference } from "./creativeAlternativeEvidence";
import { reviewHasWork, useReviewDraft } from "./reviewDraft";
import type { AudioReviewActions } from "./audioReviewClock";
import "./creative-alternatives.css";

type Commit=(change:Change)=>Promise<Project>;
const DIFFERENCES_PER_PAGE=30;
function sourceLabel(source:SourceReference|null):string {
  if(!source)return "No declared source";
  if(source.kind==="asset")return "Asset "+source.asset_id;
  if(source.kind==="project_revision")return "Project revision r"+source.revision;
  if(source.kind==="url")return "URL "+source.url;
  return "Manual note: "+source.label;
}
function BranchValueTable({ comparison }: { comparison: CreativeDifference["value_comparison"] }) {
  if (!comparison) return null;
  if (!comparison.fields.length) return <span className="mono">{comparison.subject}</span>;
  return <table className="creative-alternatives-value-diff">
    <caption>{comparison.subject}</caption>
    <thead><tr><th scope="col">Value</th><th scope="col">Current branch</th><th scope="col">Saved alternative</th></tr></thead>
    <tbody>{comparison.fields.map(field=><tr key={field.label}>
      <th scope="row">{field.label}</th>
      <td>{field.current ?? "Unset"}</td>
      <td>{field.alternative ?? "Unset"}</td>
    </tr>)}</tbody>
  </table>;
}

export default function CreativeAlternativesPanel({
  project,commit,combinationCapability,playhead,exactPlayhead,onSeek,audioReview,
}:{
  project:Project;commit:Commit;combinationCapability?:BranchCombinationCapability;playhead?:number;exactPlayhead?:RationalTime|null;onSeek?:(absoluteSeconds:number, at?:RationalTime)=>void;audioReview?:AudioReviewActions;
}) {
  const candidates=project.branches.filter(branch=>branch.id!==project.active_branch &&
    project.branch_workspaces.some(snapshot=>snapshot.branch_id===branch.id));
  const [selection,setSelection]=useState<string|null>(null);
  const [differencePage,setDifferencePage]=useState({key:"",index:0});
  const selected=candidates.some(b=>b.id===selection)?selection:candidates[0]?.id??null;
  const editor=useReviewDraft(project,{kind:"alternative",id:selected??project.active_branch},commit);
  const {direction,rationale}=editor.draft.raw;
  const working=editor.saving,error=editor.error,note=editor.notice;
  const setDirection=(value:"positive"|"negative")=>editor.edit("direction",value);
  const setRationale=(value:string)=>editor.edit("rationale",value);
  const active=project.branches.find(b=>b.id===project.active_branch);
  const alternative=candidates.find(b=>b.id===selected);
  const evaluated=useMemo(()=>{
    if(!selected)return {report:null,error:null};
    try {return {report:inspectCreativeAlternative(project,selected),error:null};}
    catch(e){return {report:null,error:e instanceof Error?e.message:"The comparison cannot be assessed."};}
  },[project,selected]);
  const report=evaluated.report;
  const comparisonKey=report?JSON.stringify([report.project_id,report.generation,report.observed_revision,
    report.active_branch_id,report.active_base_revision,report.active_head_revision,
    report.candidate_branch_id,report.candidate_base_revision,report.candidate_head_revision]):"";
  // Remember each observed context change, including A -> B -> A, so an old
  // page cannot reappear merely because a source identity is selected again.
  if(differencePage.key!==comparisonKey)setDifferencePage({key:comparisonKey,index:0});
  const pageCount=Math.max(1,Math.ceil((report?.differences.length??0)/DIFFERENCES_PER_PAGE));
  const page=differencePage.key===comparisonKey?Math.min(differencePage.index,pageCount-1):0;
  const pageStart=page*DIFFERENCES_PER_PAGE;
  const showPage=(index:number)=>{
    if(index<0 || index>=pageCount)return;
    setDifferencePage({key:comparisonKey,index});
  };
  const enabled=!!report && report.differences.length>0 && !editor.blocked &&
    rationale.trim().length>=15 && rationale.trim().length<=1200;

  const record=async()=>{
    if(!enabled || !report || !alternative)return;
    const exactKeys=Object.entries(report.count_by_kind)
      .sort(([a],[b])=>a.localeCompare(b))
      .map(([kind,n])=>kind+":"+n).join(", ");
    const text=[
      "MANUAL "+direction.toUpperCase()+" CREATIVE ALTERNATIVE REVIEW",
      "No automatic preference, source quality, native render or reusable component distillation is claimed.",
      "Observed project: "+report.project_id,
      "Generation: "+report.generation,
      "Revision: "+report.observed_revision,
      "Compared active branch: "+(active?.name??"unknown")+" ("+report.active_branch_id+")",
      "Active base/head: r"+report.active_base_revision+"/r"+report.active_head_revision,
      "Saved alternative: "+alternative.name+" ("+report.candidate_branch_id+")",
      "Alternative base/head: r"+report.candidate_base_revision+"/r"+report.candidate_head_revision,
      "Editable source differences: "+report.differences.length+" ("+exactKeys+")",
      "Human editorial reason: "+rationale.trim(),
    ].join("\n");
    await editor.submit({
      type:"add_review",kind:"creative",resource:"project:"+project.id,body:text,
      start:null,end:null,locale:null,profile_id:null,
    });
  };
  return <section className="creative-alternatives" aria-label="Creative alternatives evidence">
    <header className="creative-alternatives-heading">
      <div><GitCompareArrows size={17} aria-hidden="true"/><div>
        <h3>Compare editable alternatives</h3>
        <p>Positive/negative studies come from explicit human judgement, not automatic ranking</p>
      </div></div>
      <span className="mono">project r{project.revision}</span>
    </header>
    <p className="creative-alternatives-intro">
      Compare your current branch against an already saved alternative.
      Text, source objects, camera, keyframes, scene timing, audio and editorial plan are checked
      using stable identities. The review does not open a native renderer or determine
      which design is more effective.
    </p>
    {!candidates.length?<p className="creative-alternatives-empty" role="status">
      No saved alternative is available. Create a branch in Changes, edit its source,
      then return here to inspect its differences.
    </p>:<>
      <div className="creative-alternatives-chooser">
        <label><span className="field-label">Current branch</span>
          <strong>{active?.name??"Unknown current branch"}</strong>
          {report&&<small className="mono">Active base/head: r{report.active_base_revision}/r{report.active_head_revision}</small>}</label>
        <ArrowLeftRight size={17} aria-hidden="true"/>
        <label><span className="field-label">Compare against saved branch</span>
          <select aria-label="Creative alternative branch" value={selected??""}
            onChange={e=>{setSelection(e.target.value);setDifferencePage({key:"",index:0});}}>
            {candidates.map(b=><option value={b.id} key={b.id}>{b.name} · r{b.head_revision}</option>)}
          </select>
          {report&&<small className="mono">Alternative base/head: r{report.candidate_base_revision}/r{report.candidate_head_revision}</small>}</label>
      </div>
      {(active?.creative_origin || alternative?.creative_origin) && <div className="production-compare-grid">
        <CreativeBranchSource project={project} branch={active} label="Current strategy origin" />
        <CreativeBranchSource project={project} branch={alternative} label="Saved alternative origin" />
      </div>}
      {evaluated.error?<p className="creative-alternatives-error" role="alert">
        Alternative not assessed: {evaluated.error}
      </p>:report&&<>
        <div className="creative-alternatives-counts" aria-label="Alternative source comparison counts">
          <div><span>Source scenes</span><strong>{report.active_scene_count} / {report.candidate_scene_count}</strong></div>
          <div><span>Editable objects</span><strong>{report.active_object_count} / {report.candidate_object_count}</strong></div>
          <div><span>Authoring changes</span><strong>{report.differences.length}</strong></div>
          <div><span>Render proof</span><strong>NOT TESTED</strong></div>
        </div>
        {report.differences.length?
          <div className="creative-alternatives-diffs" aria-label="Source alternative differences">
            {report.differences.slice(pageStart,pageStart+DIFFERENCES_PER_PAGE).map((change,i)=><article key={change.kind+change.scene_id+change.node_id+(pageStart+i)}>
              <strong>{change.kind.replaceAll("_"," ")}</strong>
              <p>{change.summary}</p>
              {!change.audio_comparison && <span className="mono">{change.claim_id?"claim:"+change.claim_id:change.marker_id?
                "marker:"+change.marker_id:change.lock_id?"lock:"+change.lock_id:
                change.scene_id?"scene:"+change.scene_id.slice(0,8):"project"}
                {change.lock_id&&change.scene_id?" · scene:"+change.scene_id.slice(0,8):""}
                {change.node_id?" · node:"+change.node_id.slice(0,8):""}</span>}
              <BranchValueTable comparison={change.value_comparison ?? change.audio_comparison} />
              {change.changed_fields&&<p>Changed fields: {change.changed_fields.map(field=>field.replaceAll("_"," ")).join(", ")}.</p>}
              {change.style_comparison && <dl aria-label="Visual language comparison">
                <dt>Current style</dt><dd>v{change.style_comparison.active_version}</dd>
                <dt>Alternative style</dt><dd>v{change.style_comparison.candidate_version}</dd>
                {!!change.style_comparison.groups.length && <><dt>Changed groups</dt><dd>{change.style_comparison.groups.join(", ")}</dd></>}
              </dl>}
              {change.layout_role && <dl aria-label={"Layout role " + change.layout_role.name}>
                <dt>Role</dt><dd>{change.layout_role.name}</dd>
                <dt>Current style v{change.layout_role.active_version}</dt><dd>{change.layout_role.active ?? "Role absent"}</dd>
                <dt>Alternative style v{change.layout_role.candidate_version}</dt><dd>{change.layout_role.candidate ?? "Role absent"}</dd>
              </dl>}
              {change.source_comparison&&<dl aria-label={"Claim source comparison "+change.claim_id}>
                <dt>Current source</dt><dd>{sourceLabel(change.source_comparison.active.source)}</dd>
                <dt>Current source revision</dt><dd>{change.source_comparison.active.source_revision??"Not declared"}</dd>
                <dt>Alternative source</dt><dd>{sourceLabel(change.source_comparison.candidate.source)}</dd>
                <dt>Alternative source revision</dt><dd>{change.source_comparison.candidate.source_revision??"Not declared"}</dd>
              </dl>}
            </article>)}
            <div role="group" aria-label="Alternative differences pagination">
              <p role="status" aria-live="polite">Showing changes {pageStart+1}–{Math.min(pageStart+DIFFERENCES_PER_PAGE,report.differences.length)} of {report.differences.length}. Page {page+1} of {pageCount}.</p>
              {pageCount>1&&<>
                <button type="button" className="button compact" aria-disabled={page===0} onClick={()=>showPage(page-1)}>Previous changes</button>
                <button type="button" className="button compact" aria-disabled={page===pageCount-1} onClick={()=>showPage(page+1)}>Next changes</button>
              </>}
            </div>
          </div>:<p className="creative-alternatives-empty">
            The two saved authoring states are structurally equivalent under the bounded
            properties inspected here. This does not mean their native pixels were compared.
          </p>}
      </>}
      {report && alternative && onSeek && <StoryOrderComparison key={comparisonKey} project={project} branch={alternative}
        playhead={playhead??0} exactPlayhead={exactPlayhead??null} onSeek={onSeek} audioReview={audioReview} />}
      {report&&report.differences.length>0&&<div className="creative-alternatives-decision">
        <div className="creative-alternatives-heading">
          <div><ShieldAlert size={17} aria-hidden="true"/><div>
            <h3>Record your observation</h3>
            <p>Creates an open creative review anchored to this branch and revision, not an approved component</p>
          </div></div>
        </div>
        <div className="creative-alternatives-choice" role="group" aria-label="Manual variation direction">
          <button type="button" className={direction==="positive"?"active":""}
            aria-pressed={direction==="positive"} onClick={()=>setDirection("positive")}>
            Positive study
          </button>
          <button type="button" className={direction==="negative"?"active":""}
            aria-pressed={direction==="negative"} onClick={()=>setDirection("negative")}>
            Negative study
          </button>
        </div>
        <label className="creative-alternatives-reason"><span className="field-label">Human editorial rationale (15–1,200 characters)</span>
          <textarea aria-label="Alternative review rationale" value={rationale} maxLength={1200}
            rows={3} onChange={e=>setRationale(e.target.value)}
            placeholder="Which specific design decision works or fails, and what should be preserved?"/>
        </label>
        <button type="button" className="button button-primary" disabled={!enabled}
          onClick={()=>void record()}>
          {working?"Recording source review…":"Record manual "+direction+" observation"}
        </button>
        {editor.unknown&&<p role="status">Original alternative-review outcome UNKNOWN. The reason is retained and no request is replayed.</p>}
        {editor.unknown&&<button type="button" className="button compact" disabled={working||editor.reviewing}
          onClick={()=>void editor.readOutcome()}>Read saved alternative review and history</button>}
        {editor.outcome&&<section role="region" aria-label="Saved alternative review outcome">
          <p>Read saved revision r{editor.outcome.project.revision} and {editor.outcome.events.length} contiguous history entries.</p>
          <p>Matching authored values at revisions {editor.outcome.matchingValueRevisions.join(", ")||"none"} do not identify or acknowledge the original request.</p>
          <p>The original UNKNOWN copy remains. A later reason is kept; unchanged submitted text starts blank to prevent replay.</p>
          <button type="button" className="button compact" disabled={working||editor.reviewing}
            onClick={editor.separateIntent}>Keep original attempt and start a separate alternative review</button>
        </section>}
        {editor.storageError&&<div role="alert"><p>{editor.storageError}</p>
          <button type="button" className="button compact" onClick={editor.retryBackup}>Retry alternative recovery copy</button></div>}
        {editor.stale&&!editor.unknown&&<div role="status">
          <p>This reason was authored at r{editor.draft.baseRevision}. Compare the current alternatives before keeping it for this revision.</p>
          <button type="button" className="button compact" disabled={working||editor.unknown}
            onClick={editor.advance}>Review alternative reason on current revision</button></div>}
        {reviewHasWork(editor.draft)&&<button type="button" className="button compact"
          onClick={editor.download}>Export alternative recovery copy</button>}
        {error&&<p className="creative-alternatives-error" role="alert">{error}</p>}
        {note&&<p className="creative-alternatives-status" role="status">{note}</p>}
      </div>}
    </>}
    <BranchCombinationEditor key={JSON.stringify([project.id,project.generation,project.active_branch])}
      project={project} commit={commit} capability={combinationCapability} playhead={playhead} exactPlayhead={exactPlayhead} onSeek={onSeek} audioReview={audioReview}/>
    <p className="creative-alternatives-boundary">
      A saved positive study does not automatically distill a new component.
      Negative studies do not prohibit a branch by themselves. Source deltas
      are not native frame parity, quality evidence, user preference or rights validation.
      The canonical branch merge and Semwright Native SDK remain the only project mutation authority.
    </p>
  </section>;
}
