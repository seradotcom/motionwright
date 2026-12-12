import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {Plus,ShieldCheck} from "./studioIcons";
import type {Change,Project,Scene} from './types';
import type {
 PaidGenerationKind,PaidGenerationSpec,PaidGenerationEdit,
 PaidGenerationJournalObservation,PaidGenerationJob
} from './paidGenerationTypes';
import {
 nativePaidGenerationJournal,nativePaidGenerationPreflight,
 nativePaidGenerationReservePreflight
} from './api';
import GenerationOutputReview, { generationOutputAsset, type GenerationMediaView,
 type GenerationResultDraft } from './GenerationOutputReview';
import './production-records.css';
import { DisclosureChevron } from "./ui";

const hex=/^[0-9a-f]{64}$/;
const desktop=():boolean=>typeof window!=='undefined'&&'__TAURI_INTERNALS__'in window;
const displayMoney=(micros:number)=>{
 if(!Number.isSafeInteger(micros)||micros<0)return 'INVALID COST';
 const whole=Math.floor(micros/1_000_000);
 const fractional=String(micros%1_000_000).padStart(6,'0');
 return `$${whole}.${fractional} USD`;
};
function toMicroUsd(value:string):number{
 const found=/^(0|[1-9][0-9]{0,5})(?:\.([0-9]{1,6}))?$/.exec(value.trim());
 if(!found)throw new Error('Budget must be an exact nonnegative USD amount with at most six fractional digits.');
 const amount=BigInt(found[1])*1_000_000n+BigInt((found[2]??'').padEnd(6,'0')||'0');
 if(amount<1n||amount>100_000_000_000n)throw new Error('One generation attempt must reserve $0.000001–$100,000.');
 return Number(amount);
}
async function sourceDigest(value:string):Promise<string>{
 if(!value.trim()||value.length>12000)throw new Error('Enter a bounded source prompt; it will not be sent to a provider.');
 const bytes=new TextEncoder().encode(value);
 return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))]
   .map(n=>n.toString(16).padStart(2,'0')).join('');
}
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);
type Candidate={kind:'create'|'reserve'|'admit'|'approve'|'batch';edit:PaidGenerationEdit;baseRevision:number;sourceKey:string;
 message:string;output?:{name:string;digest:string}};
const reviewTitles:Record<Candidate["kind"],string>={
 create:"Review pilot intent",reserve:"Review budget reservation",admit:"Review output admission",
 approve:"Review pilot approval",batch:"Review batch intent",
};
export default function PaidGenerationWorkspace({
 project,scene,busy,commit,resume,onResumed,onOpenMedia
}:{project:Project;scene:Scene|null;busy:boolean;commit:(change:Change)=>Promise<void>;
 resume?:GenerationMediaView;onResumed?:()=>void;onOpenMedia:(view:GenerationMediaView)=>void}){
 const [entry]=useState(resume);
 const resumeLauncher=useRef<HTMLButtonElement>(null);
 const otherScenes=useRef<HTMLDetailsElement>(null);
 const resumed=useRef(false);
 const heading=useRef<HTMLHeadingElement>(null);
 const journalSection=useRef<HTMLElement>(null);
 const [savedJob,setSavedJob]=useState<{id:string;revision:number}|null>(null);
 const setupHeading=useRef<HTMLHeadingElement>(null);
 const reviewHeading=useRef<HTMLHeadingElement>(null);
 const [journal,setJournal]=useState<PaidGenerationJournalObservation|null>(null);
 const [loading,setLoading]=useState(false);
 const [working,setWorking]=useState(false);
 const [error,setError]=useState<string|null>(null);
 const [pending,setPending]=useState<Candidate|null>(null);
 const [draftId,setDraftId]=useState(()=>crypto.randomUUID());
 const [campaignId,setCampaignId]=useState(()=>crypto.randomUUID());
 const [kind,setKind]=useState<PaidGenerationKind>('image');
 const [provider,setProvider]=useState('original_provider');
 const [model,setModel]=useState('original_model');
 const [version,setVersion]=useState('v1');
 const [prompt,setPrompt]=useState('An original synthetic visual study with no real people or fabricated product claims.');
 const [rights,setRights]=useState('Original synthetic study; no publication or identity cloning.');
 const [visibleLabel,setVisibleLabel]=useState('SYNTHETIC ORIGINAL / NOT REAL PRODUCT EVIDENCE');
 const [capabilitySha,setCapabilitySha]=useState('');
 const [policySha,setPolicySha]=useState('');
 const [budgetUsd,setBudgetUsd]=useState('1.00');
 const native=desktop();
 const sourceKey=JSON.stringify([project.id,project.generation,project.active_branch,project.revision,scene?.id ?? null]);
 const currentReview=pending?.sourceKey===sourceKey?pending:null;
 const focusSection=(target:HTMLElement|null)=>{
  target?.focus({preventScroll:true});
  target?.scrollIntoView({block:"start",inline:"nearest"});
 };
 useLayoutEffect(()=>{focusSection(heading.current);},[]);
 useLayoutEffect(()=>{if(currentReview)focusSection(reviewHeading.current);},[currentReview]);
 const latest=useRef(sourceKey);latest.current=sourceKey;
 const mounted=useRef(true);
 const serial=useRef(0);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;serial.current++;};},[]);
 useEffect(()=>{serial.current++;setWorking(false);setPending(null);setError(null);},[sourceKey]);
 useEffect(()=>{
  let active=true;
  setJournal(null);
  if(!native)return;
  setLoading(true);
  nativePaidGenerationJournal(project).then(value=>{
   if(active)setJournal(value);
  }).catch(err=>{if(active)setError(errorText(err));}).finally(()=>{
   if(active)setLoading(false);
  });
  return()=>{active=false;};
 },[native,project.id,project.generation,project.active_branch,project.revision]);
 const preview=async(action:'create'|'reserve',jobId?:string)=>{
  const token=++serial.current;
  const current=()=>mounted.current && serial.current===token && latest.current===sourceKey;
  setWorking(true);setError(null);setPending(null);
  try{
   if(!native)throw new Error('The browser demo cannot register generation accounting or real provider balances.');
   if(action==='reserve'){
    if(!jobId)throw new Error('Select a persistent draft to preview its reservation.');
    const checked=await nativePaidGenerationReservePreflight(project,jobId);
    if(!current())return;
    if(checked.provider_called||checked.payment_charged||checked.owner_execution_grant)
     throw new Error('Unsafe paid reservation preflight response.');
    setPending({kind:'reserve',edit:checked.normalized_edit,
      baseRevision:project.revision,sourceKey,
      message:'Set aside this amount in the project ledger.'});
    return;
   }
   if(!scene)throw new Error('Select an existing saved scene before preparing a paid source request.');
   if(!hex.test(capabilitySha)||!hex.test(policySha))
    throw new Error('Provide the exact SHA-256 of the owner-reviewed provider capability and usage-policy records. They are metadata declarations, not verified API credentials.');
   const maxCharge=toMicroUsd(budgetUsd);
   const spec:PaidGenerationSpec={
    id:draftId,campaign_id:campaignId,scene_id:scene.id,variant_index:0,
    kind,scope:{kind:'pilot'},provider_id:provider,model_id:model,
    model_version:version,capability_receipt_sha256:capabilitySha,
    rights_policy_sha256:policySha,prompt_sha256:await sourceDigest(prompt),
    inputs:[],output_usage_terms:rights,
    identity:{kind:'synthetic_original',visible_synthetic_label:visibleLabel},
    max_charge_microusd:maxCharge,logical_idempotency_sha256:''
   };
   if(!current())return;
   const checked=await nativePaidGenerationPreflight(project,spec);
   if(!current())return;
   if(checked.provider_called||checked.payment_charged||checked.owner_execution_grant
     ||checked.committed||checked.provider_capability_signature_verified)
     throw new Error('Preflight tried to imply remote execution or verified provider identity.');
   setPending({kind:'create',edit:checked.normalized_edit,
    baseRevision:project.revision,sourceKey,
    message:'Record the pilot specification for later review.'});
  }catch(e){if(current())setError(errorText(e));}finally{if(current())setWorking(false);}
 };
 const recordOutput=(job:PaidGenerationJob,draft:GenerationResultDraft)=>{
  const row=observed?.rows.find(row=>row.job_id===job.spec.id);
  const asset=generationOutputAsset(project,job);
  const reviewer=draft.reviewer.trim(), note=draft.note.trim();
  if(!row || !asset?.content_sha256 || !reviewer || !note || working || busy)return;
  const digest=asset.content_sha256;
  const admitting=job.state==="provider_reported_success";
  if(!admitting && (job.state!=="output_admitted" || job.spec.scope.kind!=="pilot"))return;
  const edit:PaidGenerationEdit={kind:"append",job_id:job.spec.id,expected_history_sha256:row.history_sha256,
    event:{id:crypto.randomUUID(),kind:admitting ?
      {kind:"admit_output",asset_id:asset.id,output_sha256:digest,reviewer,rights_note:note} :
      {kind:"approve_pilot",output_sha256:digest,reviewer,rationale:note}}};
  setError(null);
  setPending({kind:admitting?"admit":"approve",edit,baseRevision:project.revision,sourceKey,
    output:{name:asset.name,digest},
    message:admitting?"Record the reviewed original and its intended use.":"Approve this pilot for a later batch review."});
 };
 const previewBatch=async(job:PaidGenerationJob,value:string)=>{
  if(!observed || busy || working || job.state!=="pilot_approved" || job.spec.scope.kind!=="pilot" ||
    !job.reported_output_sha256 || !generationOutputAsset(project,job))return;
  const token=++serial.current;
  const current=()=>mounted.current && token===serial.current && latest.current===sourceKey;
  setWorking(true);setError(null);setPending(null);
  try{
   const variant=Math.max(...jobs.filter(entry=>entry.spec.campaign_id===job.spec.campaign_id)
     .map(entry=>entry.spec.variant_index))+1;
   const spec:PaidGenerationSpec={...job.spec,id:crypto.randomUUID(),variant_index:variant,
     scope:{kind:"batch",pilot_job_id:job.spec.id,approved_pilot_sha256:job.reported_output_sha256},
     max_charge_microusd:toMicroUsd(value),logical_idempotency_sha256:""};
   const checked=await nativePaidGenerationPreflight(project,spec);
   if(!current())return;
   setPending({kind:"batch",edit:checked.normalized_edit,baseRevision:project.revision,sourceKey,
     message:"Record a new variant tied to the approved pilot."});
  }catch(e){if(current())setError(errorText(e));}finally{if(current())setWorking(false);}
 };
 const save=async()=>{
  if(!pending || pending.sourceKey!==sourceKey || latest.current!==sourceKey)return;
  const token=++serial.current;
  const current=()=>mounted.current && serial.current===token && latest.current===sourceKey;
  setWorking(true);setError(null);
  try{
   if(project.revision!==pending.baseRevision || pending.sourceKey!==sourceKey)
    throw new Error('Project revision changed since the paid-job preflight. Review the latest journal.');
   await commit({type:'edit_paid_generation',edit:pending.edit});
   if(!mounted.current)return;
   const id=pending.edit.kind==="create"?pending.edit.spec.id:pending.edit.job_id;
   setSavedJob({id,revision:pending.baseRevision+1});
   if(current())setPending(null);
  }catch(e){if(current())setError(errorText(e));}finally{if(current())setWorking(false);}
 };
 const observed=journal?.project_id===project.id && journal.generation===project.generation &&
   journal.revision===project.revision ? journal : null;
 const jobs=!native||observed ? project.paid_generation?.jobs??[] : [];
 const currentRows=scene ? jobs.filter(job=>job.spec.scene_id===scene.id) : jobs;
 const otherRows=scene ? jobs.filter(job=>job.spec.scene_id!==scene.id) : [];
 useLayoutEffect(()=>{
  if(!entry || resumed.current || !observed)return;
  resumed.current=true;
  if(otherRows.some(job=>job.spec.id===entry.jobId) && otherScenes.current) otherScenes.current.open=true;
  focusSection(resumeLauncher.current??heading.current);
  onResumed?.();
 },[entry,observed,otherRows,onResumed]);
 useLayoutEffect(()=>{
  if(!savedJob || !observed || observed.revision<savedJob.revision)return;
  if(otherRows.some(job=>job.spec.id===savedJob.id) && otherScenes.current) otherScenes.current.open=true;
  const title=journalSection.current?.querySelector<HTMLElement>('[data-generation-job="'+savedJob.id+'"] h4');
  focusSection(title??heading.current);
  setSavedJob(null);
 },[savedJob,observed,otherRows]);
 const hasSpendReport=jobs.some(job=>job.provider_reported_spend_microusd!==null);
 const budget=observed?.budget ?? (!native && project.paid_generation ? {
   project_reserved_microusd:jobs.reduce((sum,job)=>sum+job.reserved_microusd,0),
   unresolved_reserved_microusd:jobs.reduce((sum,job)=>sum+
     (job.state==="reserved"||job.state==="unknown_outcome"?job.reserved_microusd:0),0),
   provider_reported_cost_microusd:jobs.reduce((sum,job)=>sum+(job.provider_reported_spend_microusd??0),0),
 } : null);
 const cap=currentReview?.edit.kind==="create" ? currentReview.edit.spec.max_charge_microusd
   : currentReview?.edit.event.kind.kind==="reserve" ? currentReview.edit.event.kind.maximum_charge_microusd : null;
 const renderRequest=(job:PaidGenerationJob)=>(
  <article key={job.spec.id} data-generation-job={job.spec.id} className="production-record">
   <h4 tabIndex={-1}>{job.spec.kind} <span className="production-record-status">({job.state.replaceAll("_"," ")})</span></h4>
   <p>{job.spec.model_id} ({job.spec.model_version})</p>
   <dl className="production-record-metadata">
    <div><dt>Attempt cap</dt><dd>{displayMoney(job.spec.max_charge_microusd)}</dd></div>
    <div><dt>Reported spend</dt><dd>{job.provider_reported_spend_microusd===null?"Unknown":displayMoney(job.provider_reported_spend_microusd)}</dd></div>
    {job.task_id && <div><dt>Task reference</dt><dd>{job.task_id}</dd></div>}
   </dl>
   {job.state==="unknown_outcome" && <p className="production-record-status">
    Outcome unknown. The reservation stays held pending an observation of this task.
   </p>}
   {observed && job.state==="draft" && <div className="production-button-row">
    <button type="button" className="secondary-button" disabled={busy||working}
      onClick={()=>void preview("reserve",job.spec.id)}>Review reservation</button>
   </div>}
   {job.reported_output_sha256 && <GenerationOutputReview key={job.state} project={project} job={job} busy={busy||working}
    canReview={Boolean(observed)} resume={entry?.jobId===job.spec.id?entry:undefined}
    mediaLauncher={entry?.jobId===job.spec.id?resumeLauncher:undefined} onOpenMedia={onOpenMedia}
    onReview={recordOutput} onReviewBatch={(job,cap)=>void previewBatch(job,cap)}/>}
   <details>
    <summary><DisclosureChevron />Request details</summary>
    <dl className="production-record-metadata">
     <div><dt>Provider</dt><dd>{job.spec.provider_id}</dd></div>
     <div><dt>Intent fingerprint</dt><dd>{job.spec.logical_idempotency_sha256}</dd></div>
     <div><dt>Capability fingerprint</dt><dd>{job.spec.capability_receipt_sha256}</dd></div>
     <div><dt>Usage policy fingerprint</dt><dd>{job.spec.rights_policy_sha256}</dd></div>
    </dl>
   </details>
  </article>
 );
 return <section className="production-plan production-records" aria-label="Paid generation source intent and budget journal">
   <header className="production-records-heading">
    <h2 ref={heading} tabIndex={-1}>Generation budget journal</h2>
    <p>{native?"Provider connection unavailable.":"Browser preview (read-only)."}</p>
    {native && scene && <div className="production-button-row">
      <button type="button" className="secondary-button" disabled={busy||working} onClick={()=>{
        setDraftId(crypto.randomUUID());setCampaignId(crypto.randomUUID());setPending(null);setError(null);
        focusSection(setupHeading.current);
      }}>
       <Plus size={14} aria-hidden="true"/> New pilot
      </button>
    </div>}
   </header>
   <section ref={journalSection} className="production-records-section" aria-labelledby="generation-journal-requests">
    <h3 id="generation-journal-requests">{scene ? "Scene requests" : "Project requests"}</h3>
    {scene && <p>{scene.name}</p>}
    {budget && <dl className="production-record-metadata production-budget-summary" aria-label="Project budget">
     <div><dt>Project reserved</dt><dd>{displayMoney(budget.project_reserved_microusd)}</dd></div>
     <div><dt>Held for open attempts</dt><dd>{displayMoney(budget.unresolved_reserved_microusd)}</dd></div>
     <div><dt>Reported spend</dt><dd>{hasSpendReport?displayMoney(budget.provider_reported_cost_microusd):"Unknown"}</dd></div>
    </dl>}
    {loading && <p className="production-help" role="status">Reading saved requests…</p>}
    {(!native||observed) && currentRows.length===0 && <p>No saved requests for {scene ? "this scene" : "this project"}.</p>}
    {currentRows.map(renderRequest)}
    {otherRows.length>0 && <details ref={otherScenes}>
      <summary><DisclosureChevron />Requests from other scenes ({otherRows.length})</summary>
      {otherRows.map(renderRequest)}
    </details>}
   </section>
   {currentReview && <section className="production-records-section" aria-labelledby="generation-review-heading">
    <h3 id="generation-review-heading" ref={reviewHeading} tabIndex={-1}>
      {reviewTitles[currentReview.kind]}
    </h3>
    <p>{currentReview.message}</p>
    <dl className="production-record-metadata">
     <div><dt>Project revision</dt><dd>r{currentReview.baseRevision}</dd></div>
     {cap!==null && <div><dt>Attempt cap</dt><dd>{displayMoney(cap)}</dd></div>}
     {currentReview.output && <div><dt>Original file</dt><dd>{currentReview.output.name}</dd></div>}
    </dl>
    {currentReview.output && <details><summary><DisclosureChevron />Output fingerprint</summary><p>{currentReview.output.digest}</p></details>}
    <div className="production-button-row">
     <button type="button" className="primary-button" disabled={busy||working}
       onClick={()=>void save()}>Save ledger record</button>
    </div>
   </section>}
   {error && <p className="production-error" role="alert">{error}</p>}
   {native && <section className="production-records-section" aria-labelledby="generation-setup-heading">
   <h3 id="generation-setup-heading" ref={setupHeading} tabIndex={-1}>Prepare an original synthetic pilot</h3>
   <p>The pilot is the first request in a campaign.</p>
   <div className="production-plan-grid">
    <label className="production-field"><span>Original capability</span><select value={kind} disabled={working||busy}
      onChange={e=>{setKind(e.target.value as PaidGenerationKind);setPending(null);}}>
      <option value="image">Image</option><option value="video">Video</option><option value="tts">Original TTS voice</option><option value="presenter">Original synthetic presenter</option>
    </select></label>
    <label className="production-field"><span>Maximum recorded attempt USD</span>
      <input value={budgetUsd} disabled={working||busy} onChange={e=>{setBudgetUsd(e.target.value);setPending(null);}}/>
    </label>
    <label className="production-field"><span>Declared provider ID</span><input value={provider} maxLength={128}
      onChange={e=>{setProvider(e.target.value);setPending(null);}} disabled={working||busy}/></label>
    <label className="production-field"><span>Declared model ID</span><input value={model} maxLength={128}
      onChange={e=>{setModel(e.target.value);setPending(null);}} disabled={working||busy}/></label>
    <label className="production-field"><span>Model version</span><input value={version} maxLength={128}
      onChange={e=>{setVersion(e.target.value);setPending(null);}} disabled={working||busy}/></label>
    <label className="production-field"><span>Provider capability source SHA-256</span>
      <input value={capabilitySha} maxLength={64} spellCheck={false} placeholder="64 lowercase hex"
      onChange={e=>{setCapabilitySha(e.target.value.trim().toLowerCase());setPending(null);}} disabled={working||busy}/></label>
    <label className="production-field"><span>Usage policy source SHA-256</span>
      <input value={policySha} maxLength={64} spellCheck={false} placeholder="64 lowercase hex"
      onChange={e=>{setPolicySha(e.target.value.trim().toLowerCase());setPending(null);}} disabled={working||busy}/></label>
   </div>
   <label className="production-field"><span>Original creative prompt (local hash only)</span><textarea rows={3} value={prompt} maxLength={12000}
     disabled={working||busy} onChange={e=>{setPrompt(e.target.value);setPending(null);}}/></label>
   <label className="production-field"><span>Declared output rights/purpose</span><textarea rows={2} value={rights} maxLength={512}
     disabled={working||busy} onChange={e=>{setRights(e.target.value);setPending(null);}}/></label>
   <label className="production-field"><span>Visible synthetic disclosure for the resulting media</span><input value={visibleLabel} maxLength={300}
     disabled={working||busy} onChange={e=>{setVisibleLabel(e.target.value);setPending(null);}}/></label>
   <div className="production-button-row">
    <button type="button" className="secondary-button" disabled={!native||!scene||busy||working}
      onClick={()=>void preview('create')}><ShieldCheck size={14} aria-hidden="true"/> Review pilot intent</button>
   </div>
   </section>}
 </section>;
}
