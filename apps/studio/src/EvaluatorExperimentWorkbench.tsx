import "./evaluator-experiment.css";
import {GitCompareArrows,FileCheck2} from "./studioIcons";
import {useEffect,useRef,type Ref} from "react";
import type {Change,Project,Scene} from "./types";
import type {CreativeEvaluatorBundle} from "./creativeEvaluator";
import {experimentScope,experimentSelectedScenes} from "./evaluatorExperimentDraft";
import {ExperimentDraftFeedback,useEvaluatorExperimentDraft} from "./useEvaluatorExperimentDraft";
import { DisclosureChevron } from "./ui";

interface ExperimentProps {
  project:Project;scene:Scene|null;selectedEvaluator:CreativeEvaluatorBundle|null;
  commit:(change:Change)=>Promise<Project>;pinBaseline:()=>void;busy:boolean;registrationBlocked:boolean;
  headingRef?:Ref<HTMLHeadingElement>;
}
const desktop=()=>typeof window!=="undefined"&&"__TAURI_INTERNALS__" in window;
export default function EvaluatorExperimentWorkbench(props:ExperimentProps){
  if(!props.selectedEvaluator)return <section className="evaluator-experiment" aria-label="Evaluator candidate experiment">
    <h3 ref={props.headingRef} tabIndex={-1}>Experiment before admission</h3>
    <p>Register and select an original evaluator first; experiments require a real immutable baseline.</p>
  </section>;
  return <ExperimentEditor key={experimentScope(props.project,props.selectedEvaluator)}
    {...props} selectedEvaluator={props.selectedEvaluator}/>;
}
function ExperimentEditor({project,scene,selectedEvaluator,commit,pinBaseline,busy,registrationBlocked,headingRef}:Omit<ExperimentProps,"selectedEvaluator">&{selectedEvaluator:CreativeEvaluatorBundle}){
  const editor=useEvaluatorExperimentDraft(project,selectedEvaluator,scene?.id??null,commit,pinBaseline,busy,registrationBlocked);
  const raw=editor.raw("candidateText"),reviewerReason=editor.raw("reviewerReason");
  const ackRights=editor.raw("ackRights")==="true",ackLimit=editor.raw("ackLimit")==="true";
  const result=editor.comparison?.result??null,working=editor.working||editor.comparing;
  const resultHeading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{
    if(!result)return;
    resultHeading.current?.focus({preventScroll:true});
    resultHeading.current?.scrollIntoView({block:"start"});
  },[result]);
  let selectedScenes:string[]=[],selectionError:string|null=null;
  try{selectedScenes=experimentSelectedScenes(editor.raw("selectedScenes"));}
  catch(reason){selectionError=reason instanceof Error?reason.message:String(reason);}
  const missingScenes=selectedScenes.filter(id=>!project.scenes.some(value=>value.id===id));
  const rationaleValid=reviewerReason.trim().length>=12&&reviewerReason.trim().length<=400&&!/[\u0000-\u001f\u007f]/u.test(reviewerReason);
  const mayAdmit=!!(result&&desktop()&&!editor.blocked&&!editor.comparing&&ackRights&&ackLimit&&rationaleValid&&!selectionError&&!missingScenes.length);
  const clearConsent=()=>{editor.edit("ackRights","false");editor.edit("ackLimit","false");};
  const prepare=()=>{
    if(working)return;
    const next={...structuredClone(selectedEvaluator),version:selectedEvaluator.version+1};
    editor.edit("candidateText",JSON.stringify(next,null,2));clearConsent();
  };
  const toggleScene=(id:string,checked:boolean)=>{
    if(selectionError)return;
    const values=checked?selectedScenes.includes(id)?selectedScenes:selectedScenes.length>=3?selectedScenes:[...selectedScenes,id]
      :selectedScenes.filter(value=>value!==id);
    editor.edit("selectedScenes",JSON.stringify(values));clearConsent();
  };
  return <section className="evaluator-experiment" aria-label="Evaluator candidate experiment">
    <header className="production-section-title">
      <GitCompareArrows size={18} aria-hidden="true"/>
      <div>
        <h3 ref={headingRef} tabIndex={-1}>Experiment before admission</h3>
        <p>Compare a new data-only recipe against a registered version on up to three original scenes.</p>
      </div>
    </header>
    <ExperimentDraftFeedback editor={editor}/>
    {registrationBlocked&&<p role="status" className="production-help">Resolve the earlier evaluator author-input recovery before registering an experiment. Experimental input and recovery remain available.</p>}
    <>
      <div className="evaluator-experiment-scope">
        <span>Baseline, {selectedEvaluator.label}, v{selectedEvaluator.version}</span>
        <span>Project r{project.revision}, {project.generation.slice(0,8)}…</span>
      </div>
      <div className="production-button-row">
        <button className="secondary-button" type="button" disabled={working}
          onClick={prepare}>Prepare a proposed v{selectedEvaluator.version+1} manifest</button>
      </div>
      <label className="production-field">
        <span>Proposed original recipe JSON (maximum 16 KiB)</span>
        <textarea aria-label="Evaluator experimental candidate JSON" rows={6}
          maxLength={16*1024} value={raw} spellCheck={false}
          onChange={event=>{editor.edit("candidateText",event.target.value);clearConsent();}}
          placeholder='{"schema":"motionwright.creative-evaluator/1", ...}'/>
      </label>
      {(selectionError||missingScenes.length>0)&&<div role="alert">
        <p>{selectionError??"Retained scene choices include unavailable source IDs; none were silently removed."}</p>
        <button className="secondary-button" disabled={!scene}
          onClick={()=>{editor.edit("selectedScenes",JSON.stringify(scene?[scene.id]:[]));clearConsent();}}>Use current working scene</button>
      </div>}
      <fieldset className="evaluator-experiment-scenes">
        <legend>Choose up to three existing scenes to compare</legend>
        {project.scenes.map(entry=><label key={entry.id}>
          <input type="checkbox" checked={selectedScenes.includes(entry.id)}
            disabled={!!selectionError||(!selectedScenes.includes(entry.id)&&selectedScenes.length>=3)}
            onChange={event=>toggleScene(entry.id,event.target.checked)}/>
          <span>{entry.name}</span>
        </label>)}
      </fieldset>
      <div className="production-button-row">
        <button className="primary-button" type="button"
          disabled={working||!raw.trim()||!selectedScenes.length||!!selectionError||missingScenes.length>0}
          onClick={()=>void editor.compare()}><FileCheck2 size={14} aria-hidden="true"/>
          {editor.comparing?"Inspecting bounded source…":"Run disposable technical comparison"}
        </button>
        <span className="production-help">Read-only: no new project revision, provider call or skill installation.</span>
      </div>
      {result&&<section className="evaluator-experiment-results" aria-label="Source-bound evaluator experiment">
        <header>
          <h4 ref={resultHeading} tabIndex={-1}>Technical comparison</h4>
          <span>Source r{result.revision}, baseline v{result.baselineVersion}, candidate v{result.candidateVersion}</span>
        </header>
        <div className="evaluator-comparison-scenes" aria-label="Technical outcome counts by scene">
          {result.comparisons.map(row=>{
            const baselineById=new Map(row.baseline.map(observation=>[observation.criterion_id,observation]));
            const regressions=row.candidate.filter(observation=>baselineById.get(observation.criterion_id)?.outcome==="pass" && observation.outcome!=="pass");
            return <article key={row.sceneId}>
              <h4>{row.sceneName}</h4>
              <div className="evaluator-comparison-pair">
                <OutcomeCounts label="Baseline" pass={row.baselinePass} fail={row.baselineFail} abstain={row.baselineAbstain}/>
                <OutcomeCounts label="Candidate" pass={row.candidatePass} fail={row.candidateFail} abstain={row.candidateAbstain}/>
              </div>
              {regressions.length>0 && <div className="evaluator-comparison-regressions">
                <strong>Regressions</strong>
                <ul>{regressions.map(observation=><li key={observation.criterion_id}>
                  <span>{baselineById.get(observation.criterion_id)?.explanation}</span>
                  <span>{observation.outcome==="fail"?"Fail":"Not assessed"}: {observation.explanation}</span>
                </li>)}</ul>
              </div>}
            </article>;
          })}
        </div>
        <p className="production-help">{result.addedCriterionIds.length} added criteria. {result.removedCriterionIds.length} removed criteria. Human questions always remain not assessed.</p>
        <details><summary><DisclosureChevron />Recipe digests and changed criterion IDs</summary>
          <dl className="evaluator-comparison-identities">
            <div><dt>Baseline SHA-256</dt><dd>{result.baselineSha256}</dd></div>
            <div><dt>Candidate SHA-256</dt><dd>{result.candidateSha256}</dd></div>
            {result.addedCriterionIds.length>0 && <div><dt>Added</dt><dd>{result.addedCriterionIds.join(", ")}</dd></div>}
            {result.removedCriterionIds.length>0 && <div><dt>Removed</dt><dd>{result.removedCriterionIds.join(", ")}</dd></div>}
          </dl>
        </details>
      </section>}
      <div className="evaluator-experiment-approval">
          <label className="production-field"><span>Reason for choosing the candidate (local-only declaration)</span>
            <textarea rows={2} aria-label="Experiment owner review rationale"
              value={reviewerReason} maxLength={400}
              onChange={event=>editor.edit("reviewerReason",event.target.value)}/>
          </label>
          <label className="production-check"><input type="checkbox" checked={ackRights}
            onChange={event=>editor.edit("ackRights",String(event.target.checked))}/>
            I have permission to register this original, non-executable evaluator.
          </label>
          <label className="production-check"><input type="checkbox" checked={ackLimit}
            onChange={event=>editor.edit("ackLimit",String(event.target.checked))}/>
            I reviewed the per-scene technical changes, removed criteria and human abstentions.
            Registration does not approve artistic quality or external code.
          </label>
          <button className="primary-button" type="button" disabled={!mayAdmit}
            onClick={()=>void editor.submit()}>
            {editor.working?"Registering through project CAS…":`Register reviewed v${result?.candidateVersion??selectedEvaluator.version+1} via project CAS`}
          </button>
          {!desktop()&&<p className="production-help" role="status">
            Browser demo may compare local data but cannot claim a canonical desktop/Native SDK admission.
          </p>}
          <p className="production-help">
            The canonical journal stores the admitted evaluator version, not this disposable
            experiment preview or the local-only reason above. Re-run it for later source revisions.
          </p>
      </div>
    </>
  </section>;
}


function OutcomeCounts({label,pass,fail,abstain}:{label:string;pass:number;fail:number;abstain:number}){
  return <div>
    <strong>{label}</strong>
    <dl>
      <div><dt>Pass</dt><dd>{pass}</dd></div>
      <div><dt>Fail</dt><dd>{fail}</dd></div>
      <div><dt>Not assessed</dt><dd>{abstain}</dd></div>
    </dl>
  </div>;
}
