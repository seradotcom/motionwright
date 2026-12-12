import { useEffect, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import "./creative-evaluation.css";
import { FileCheck2, Save } from "./studioIcons";
import EvaluatorExperimentWorkbench from "./EvaluatorExperimentWorkbench";
import { EvaluatorDraftFeedback, useCreativeEvaluatorDraft } from "./useCreativeEvaluatorDraft";
import { seconds, type Change, type Project, type Scene } from "./types";
import { EVALUATOR_SCHEMA, validateEvaluator } from "./creativeEvaluator";
import { DisclosureChevron } from "./ui";

export type EvaluationCanvasTarget = { launcher: string; nodeId?: string; sceneTime?: number };

type Props={
  project:Project;scene:Scene|null;commit:(change:Change)=>Promise<Project>;
  busy:boolean;onOpenCanvas:(target:EvaluationCanvasTarget)=>void;
  headingRef?:Ref<HTMLHeadingElement>; resumeLauncher?:string; onResumed?:()=>void;
};
const boundedInteger=(raw:string)=>{
  const value=raw.trim();
  return value&&/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)
    &&Number.isSafeInteger(Number(value))?Number(value):Number.NaN;
};

export default function CreativeEvaluatorWorkbench({project,scene,commit,busy,onOpenCanvas,headingRef,resumeLauncher,onResumed}:Props){
  const editor=useCreativeEvaluatorDraft(project,commit,busy);
  const view=useRef<HTMLDivElement>(null);
  const authoring=useRef<HTMLHeadingElement>(null);
  const imports=useRef<HTMLHeadingElement>(null);
  const comparison=useRef<HTMLHeadingElement>(null);
  const observations=useRef<HTMLHeadingElement>(null);
  const [focusReport,setFocusReport]=useState<string|null>(null);
  useEffect(()=>{
    if(!resumeLauncher)return;
    const target=view.current?.querySelector<HTMLElement>('[data-evaluation-launcher="'+CSS.escape(resumeLauncher)+'"]');
    (target??view.current?.querySelector<HTMLElement>("h2"))?.focus();
    onResumed?.();
  },[resumeLauncher,onResumed]);
  const bundles=project.production_design?.evaluator_bundles??[];
  const reports=project.production_design?.evaluation_reports??[];
  const label=editor.raw("label"),purpose=editor.raw("purpose"),author=editor.raw("author");
  const steps=editor.raw("steps"),minimum=editor.raw("minimum"),requiredText=editor.raw("requiredText");
  const safeMargin=editor.raw("safeMargin"),humanQuestion=editor.raw("humanQuestion");
  const selected=editor.raw("selected"),importText=editor.raw("importText");
  const confirmImport=editor.raw("confirmImport")==="true";
  const [transferStatus,setTransferStatus]=useState<string|null>(null);
  const locked=project.locks.some(lock=>
    ["project:"+project.id,"scene:"+scene?.id].includes(lock.resource)&&lock.kind==="content");
  const latest=useMemo(()=>bundles.find(bundle=>bundle.id+":"+bundle.version===selected)??null,
    [bundles,selected]);
  const sceneId=scene?.id;
  const selectedReports=useMemo(()=>reports.filter(report=>report.scene_id===sceneId).slice(-8).reverse(),[reports,sceneId]);
  useLayoutEffect(()=>{
    if(!focusReport)return;
    if(selectedReports.some(report=>report.id===focusReport)) {
      observations.current?.focus({preventScroll:true});
      observations.current?.scrollIntoView({block:"start"});
    }
    setFocusReport(null);
  },[focusReport,selectedReports]);
  useEffect(()=>{setTransferStatus(null);},[project.id,project.generation,project.active_branch]);

  // Validation-only IDs never enter a submitted change. The original request
  // receives its stable IDs once, when the retained input is explicitly sent.
  const preflight=(()=>{
    try{validateEvaluator({
      schema:EVALUATOR_SCHEMA,id:"00000000-0000-4000-8000-000000000006",
      version:1,label,purpose,author_attestation:author,
      playbook:steps.split("\n").map(line=>line.trim()).filter(Boolean),
      criteria:[
        {kind:"minimum_nodes",id:"00000000-0000-4000-8000-000000000007",minimum:boundedInteger(minimum)},
        {kind:"project_pixel_safe_area",id:"00000000-0000-4000-8000-000000000008",margin_permille:boundedInteger(safeMargin)},
        {kind:"human_question",id:"00000000-0000-4000-8000-000000000009",question:humanQuestion},
        ...(requiredText.trim()?[{kind:"text_contains" as const,id:"00000000-0000-4000-8000-000000000010",phrase:requiredText}]:[]),
      ],
    });return null;}catch(reason){return reason instanceof Error?reason.message:String(reason);}
  })();
  const enabled=!editor.blocked&&!locked;
  const submit=async()=>{if(enabled&&!preflight)await editor.submit({kind:"author"});};
  const importManifest=async()=>{
    if(enabled&&confirmImport){setTransferStatus(null);await editor.submit({kind:"import"});}
  };
  const copyManifest=async()=>{
    if(!latest)return;
    setTransferStatus(null);
    try{await navigator.clipboard.writeText(JSON.stringify(latest,null,2));
      setTransferStatus("Versioned data-only JSON copied.");
    }catch(reason){editor.reportError(reason);}
  };
  const evaluate=async()=>{
    if(!enabled||!latest||!scene)return;
    const previous=new Set(reports.map(report=>report.id));
    const receipt=await editor.submit({kind:"evaluate",sceneId:scene.id});
    const report=receipt?.production_design?.evaluation_reports?.find(item=>
      item.scene_id===scene.id && item.evaluator_id===latest.id &&
      item.evaluator_version===latest.version && !previous.has(item.id));
    if(report)setFocusReport(report.id);
  };
  return <div className="production-plan creative-evaluation" ref={view} aria-label="Creative evaluation playbooks">
    <header className="creative-evaluation-header">
      <h2 ref={headingRef} tabIndex={-1}>Creative evaluation</h2>
      <p>{scene?.name ?? "Select a working scene"} <span>Project r{project.revision}</span></p>
      <nav className="production-button-row" aria-label="Evaluation actions">
        <button type="button" className="secondary-button" onClick={()=>authoring.current?.focus()}>Author recipe</button>
        <button type="button" className="secondary-button" onClick={()=>imports.current?.focus()}>Import original</button>
        {latest && <button type="button" className="secondary-button" onClick={()=>comparison.current?.focus()}>Compare versions</button>}
      </nav>
    </header>
    {(editor.session.draft.pending || editor.session.backupError || editor.session.failedSource) &&
      <EvaluatorDraftFeedback editor={editor}/>}
    <div className="creative-evaluation-stage">
      <section className="creative-evaluation-section" aria-label="Evaluation source">
    <div className="production-section-title"><h3>Evaluate current scene</h3></div>
    <label className="production-field"><span>Immutable evaluator version</span>
      <select aria-label="Evaluator source version" value={selected} disabled={!bundles.length} onChange={e=>editor.edit("selected",e.target.value)}>
        <option value="">Select registered evaluator version</option>
        {bundles.map(bundle=><option value={bundle.id+":"+bundle.version}
          key={bundle.id+":"+bundle.version}>{bundle.label} (v{bundle.version})</option>)}
      </select></label>
    {!bundles.length && <p className="production-help">Register a recipe to evaluate this scene.</p>}
    <button className="primary-button" disabled={!enabled||!scene||!latest}
      onClick={()=>void evaluate()}>
      <FileCheck2 size={14}/> Evaluate authored scene
    </button>
    <button className="secondary-button" disabled={!scene} data-evaluation-launcher="source" onClick={()=>onOpenCanvas({launcher:"source"})}>
      Inspect original Canvas objects
    </button>
      </section>
      <section className="creative-evaluation-section" aria-label="Evaluation reports">
    <div className="production-section-title"><h3 ref={observations} tabIndex={-1}>Source-bound observations</h3></div>
    {selectedReports.length?selectedReports.map(report=><article key={report.id} className="creative-evaluation-report">
      {report.source_generation!==project.generation || report.source_revision<project.revision-1 ? <p className="production-help">Earlier source revision</p> : null}
      <strong>{report.conclusion==="fail"?"Technical constraints failed":
        report.conclusion==="needs_human_review"?"Needs human creative review":
        "Technical checks passed only"}</strong>
      <p>Source revision r{report.source_revision}, evaluator v{report.evaluator_version}. Human creative approval: {report.creative_approval}</p>
      <ul>{report.observations.map(result=><li key={result.criterion_id}>
        <strong data-outcome={result.outcome}>{result.outcome==="not_assessed"?"Not assessed":
          result.outcome==="pass"?"Technical pass":"Technical fail"}</strong>
        <span>{result.explanation}</span></li>)}</ul>
      {report.style_advisories?.length? <section
        aria-label={"Source-bound style advisories r"+report.source_revision}>
        <strong>Style observations</strong>
        <ul>{report.style_advisories.map((advisory,index)=><li key={advisory.kind+":"+index}>
          <strong className="creative-evaluation-advisory-title">{advisory.kind.replaceAll("_"," ")}</strong>
          <p>Observed scene-local interval {seconds(advisory.interval_start).toLocaleString(undefined,{maximumFractionDigits:3})} to
            {" "}{seconds(advisory.interval_end).toLocaleString(undefined,{maximumFractionDigits:3})} seconds</p>
          {report.source_generation===project.generation && report.source_revision>=project.revision-1 &&
            scene?.nodes.some(node=>advisory.source_node_ids.includes(node.id)) &&
            <button type="button" className="secondary-button" data-evaluation-launcher={report.id+":"+index}
              onClick={()=>onOpenCanvas({launcher:report.id+":"+index,
                nodeId:scene.nodes.find(node=>advisory.source_node_ids.includes(node.id))?.id,
                sceneTime:seconds(advisory.interval_start)})}>Inspect source object</button>}
          <p>Observed reason: {advisory.rationale}</p>
          <p>Suggested action: {advisory.suggested_action}</p>
          <p>Human creative review required.</p>
        </li>)}</ul>
      </section>:null}
      <details>
        <summary><DisclosureChevron />Source details</summary>
        <dl>
          <dt>Scene ID</dt><dd>{report.scene_id}</dd>
          <dt>Evaluator ID</dt><dd>{report.evaluator_id}</dd>
          <dt>Evaluator SHA-256</dt><dd>{report.evaluator_sha256}</dd>
        </dl>
      </details>
    </article>):<p className="production-help">No evaluator reports for this scene.</p>}
      </section>
    </div>
    {!(editor.session.draft.pending || editor.session.backupError || editor.session.failedSource) &&
      <EvaluatorDraftFeedback editor={editor}/>}
    <section className="creative-evaluation-section" aria-label="Recipe authoring">
    <div className="production-section-title"><h3 ref={authoring} tabIndex={-1}>Author reusable criteria</h3></div>
    <div className="production-plan-grid">
      <label className="production-field"><span>Evaluator label</span>
        <input aria-label="Evaluator label" value={label} maxLength={100}
          onChange={e=>editor.edit("label",e.target.value)}/></label>
      <label className="production-field"><span>Purpose</span>
        <input aria-label="Evaluator purpose" value={purpose} maxLength={280}
          onChange={e=>editor.edit("purpose",e.target.value)}/></label>
    </div>
    <label className="production-field"><span>Owner's original-content declaration</span>
      <textarea aria-label="Evaluator author declaration" rows={2} value={author} maxLength={240}
        placeholder="State why you are authorized to publish this original checklist"
        onChange={e=>editor.edit("author",e.target.value)}/></label>
    <label className="production-field"><span>Editorial playbook (one data-only instruction per line)</span>
      <textarea aria-label="Evaluator playbook" rows={3} value={steps}
        onChange={e=>editor.edit("steps",e.target.value)}/></label>
    <div className="production-plan-grid">
      <label className="production-field"><span>Minimum editable objects</span>
        <input aria-label="Evaluator minimum nodes" type="text" inputMode="numeric"
          value={minimum} onChange={e=>editor.edit("minimum",e.target.value)}/></label>
      <label className="production-field"><span>Safe-area margin (per thousand, max 150)</span>
        <input aria-label="Evaluator safe-area margin" type="text" inputMode="numeric"
          value={safeMargin} onChange={e=>editor.edit("safeMargin",e.target.value)}/></label>
    </div>
    <label className="production-field"><span>Required visible editable text (optional)</span>
      <input aria-label="Evaluator required text" maxLength={120} value={requiredText}
        onChange={e=>editor.edit("requiredText",e.target.value)}/></label>
    <label className="production-field"><span>Question for a human creative reviewer</span>
      <textarea aria-label="Evaluator human question" maxLength={250} rows={2}
        value={humanQuestion} onChange={e=>editor.edit("humanQuestion",e.target.value)}/></label>
    {preflight && <p role="status" className="production-help">Recipe validation: {preflight}</p>}
    <button className="primary-button" disabled={!enabled||!!preflight} onClick={()=>void submit()}>
      <Save size={14}/> Register data-only evaluator
    </button>
    </section>
    <section className="creative-evaluation-section" aria-label="Recipe import">
    <div className="production-section-title"><h3 ref={imports} tabIndex={-1}>Import an original evaluator</h3></div>

    <label className="production-field"><span>Versioned evaluator JSON</span>
      <textarea aria-label="Import evaluator JSON" rows={4} value={importText}
        onChange={e=>editor.edit("importText",e.target.value)} spellCheck={false}/>
    </label>
    <label className="production-check">
      <input aria-label="Confirm evaluator source rights" type="checkbox" checked={confirmImport}
        onChange={e=>editor.edit("confirmImport",String(e.target.checked))}/>
      I have permission to use this original data-only evaluator.
    </label>
    <button className="secondary-button" disabled={!enabled||!importText.trim()||!confirmImport}
      onClick={()=>void importManifest()}>Import original evaluator JSON</button>
    <button className="secondary-button" disabled={!latest}
      onClick={()=>void copyManifest()}>Copy selected evaluator JSON</button>
    {transferStatus && <p role="status" className="production-help">{transferStatus}</p>}
    </section>
    <EvaluatorExperimentWorkbench headingRef={comparison} project={project} scene={scene} selectedEvaluator={latest}
      busy={busy||editor.working}
      registrationBlocked={!!editor.session.draft.pending||!!editor.session.backupError||!!editor.session.failedSource}
      pinBaseline={()=>{if(selected&&editor.session.draft.fields.selected?.raw!==selected)editor.edit("selected",selected);}}
      commit={commit}/>
  </div>;
}
