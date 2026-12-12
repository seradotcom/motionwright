import { useLayoutEffect, useRef, useState } from "react";
import { Ban, FileUp, FolderOpen, Plus, RefreshCw, Save } from "./studioIcons";
import type { Change, Project } from "./types";
import {
  IDENTITY_SOURCE_SCHEMA,
  identityConsentEvidence, identitySourceEvidence, identityUseReview, validateIdentityOrigin,
} from "./identityOrigin";
import type { IdentityOriginRecord, IdentityUseReview } from "./identityOrigin";
import "./production-records.css";
import { DisclosureChevron } from "./ui";

const iso=(ms:number)=>new Date(ms).toISOString().replace(/\.\d{3}Z$/,"Z");
const explain=(error:unknown)=>error instanceof Error?error.message:String(error);
const reviewLabel: Record<IdentityUseReview, string> = {
  revoked: "Revoked",
  outside_valid_period: "Outside validity period",
  outside_declared_scope: "Outside declared scope",
  human_consent_needs_independent_review: "Independent consent review required",
  fictional_source_needs_owner_approval: "Owner approval required",
};
type Provenance = ReturnType<typeof identitySourceEvidence>;
type Consent = ReturnType<typeof identityConsentEvidence>;
type VerifiedEvidence<T> = { sha256: string; declaration: T };

export interface IdentityMediaReturn {
  baseRevision: number;
  sourceId: string;
  consentId: string;
  sourceEvidence: VerifiedEvidence<Provenance> | null;
  consentEvidence: VerifiedEvidence<Consent> | null;
  selectedId: string;
  revokingId: string | null;
  reason: string;
  hadEvidenceAssets: boolean;
}

type Props = {
  project: Project;
  commit: (change: Change) => Promise<void>;
  busy: boolean;
  resume?: IdentityMediaReturn;
  onResumed?: () => void;
  onOpenMedia: (view: IdentityMediaReturn) => void;
};

async function readEvidence(file: File, digest: string): Promise<unknown> {
  if (file.size > 64 * 1024) throw new Error("Choose a declaration of 64 KiB or smaller.");
  const bytes = await file.arrayBuffer();
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    value => value.toString(16).padStart(2, "0")).join("");
  if (hash !== digest) throw new Error("The selected file differs from the imported declaration.");
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw new Error("The selected declaration must contain UTF-8 JSON."); }
}

export default function IdentityOriginWorkbench({project,commit,busy,resume,onResumed,onOpenMedia}:Props){
  const sources=project.production_design?.identity_origins??[];
  const revoked=project.production_design?.identity_revocations??[];
  const assets=project.assets.filter(a=>a.media_type==="application/json" && /^[0-9a-f]{64}$/.test(a.content_sha256??""));
  const hasDraft = resume && (resume.sourceId || resume.consentId || resume.revokingId);
  const [base,setBase]=useState(hasDraft ? resume.baseRevision : project.revision);
  const [sourceId,setSourceId]=useState(resume?.sourceId ?? "");
  const [consentId,setConsentId]=useState(resume?.consentId ?? "");
  const [sourceEvidence,setSourceEvidence]=useState(resume?.sourceEvidence ?? null);
  const [consentEvidence,setConsentEvidence]=useState(resume?.consentEvidence ?? null);
  const [fileError,setFileError]=useState<string|null>(null);
  const fileEpoch=useRef(0);
  const latestRevision=useRef(project.revision);
  latestRevision.current=project.revision;
  const sourceAsset=assets.find(asset=>asset.id===sourceId);
  const consentAsset=assets.find(asset=>asset.id===consentId);
  const provenance=sourceEvidence && sourceAsset?.content_sha256===sourceEvidence.sha256 ? sourceEvidence.declaration : null;
  const human=provenance?.origin==="human_likeness";
  const consent=human && consentEvidence && consentAsset?.content_sha256===consentEvidence.sha256
    && provenance.consent_sha256===consentEvidence.sha256 ? consentEvidence.declaration : null;
  const [selectedId,setSelectedId]=useState(resume?.selectedId ?? "");
  const [revokingId,setRevokingId]=useState(resume?.revokingId ?? null);
  const [reason,setReason]=useState(resume?.reason ?? "");
  const revealedRevocation=useRef(revokingId);
  const heading=useRef<HTMLHeadingElement>(null);
  const mediaLauncher=useRef<HTMLButtonElement>(null);
  const provenanceSelect=useRef<HTMLSelectElement>(null);
  const intakeHeading=useRef<HTMLHeadingElement>(null);
  const recordHeading=useRef<HTMLHeadingElement>(null);
  const reasonInput=useRef<HTMLTextAreaElement>(null);
  const revokeLauncher=useRef<HTMLButtonElement>(null);
  const revealRecord=useRef(false);
  const [error,setError]=useState<string|null>(null);
  const [lastAction,setLastAction]=useState<string|null>(null);
  const stale=base!==project.revision;
  const locked=project.locks.some(lock=>lock.resource==="project:"+project.id&&lock.kind==="content");

  const selected=sources.find(source=>source.id===selectedId)??sources[0];
  const revocation=selected && revoked.find(event=>event.identity_id===selected.id);
  const status=selected && identityUseReview(project,selected.id,iso(Date.now()),
    selected.allowed_modalities[0],selected.allowed_purposes[0]);

  const focusSection=(target:HTMLElement|null, block:ScrollLogicalPosition="start")=>{
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block,inline:"nearest"});
  };
  useLayoutEffect(()=>{
    if (resume) {
      const target = !resume.hadEvidenceAssets && assets.length > 0 ? provenanceSelect.current : mediaLauncher.current;
      focusSection(target, "nearest");
      onResumed?.();
    } else {
      focusSection(heading.current);
    }
    return () => { fileEpoch.current++; };
  },[]);
  useLayoutEffect(()=>{
    if(!revealRecord.current || !recordHeading.current) return;
    revealRecord.current=false;
    focusSection(recordHeading.current,"nearest");
  });
  useLayoutEffect(()=>{
    if(revokingId && revokingId!==revealedRevocation.current) focusSection(reasonInput.current,"nearest");
    revealedRevocation.current=revokingId;
  },[revokingId]);

  function selectProvenance(id:string){
    fileEpoch.current++;
    setSourceId(id);setSourceEvidence(null);setConsentEvidence(null);setConsentId("");setFileError(null);
  }
  async function verifyEvidence(file:File|undefined, role:"provenance"|"consent"){
    const token=++fileEpoch.current;
    const matches=()=>fileEpoch.current===token && latestRevision.current===project.revision;
    const asset=role==="provenance"?sourceAsset:consentAsset;
    setFileError(null);
    if(role==="provenance"){
      setSourceEvidence(null);setConsentEvidence(null);setConsentId("");
    }else{
      setConsentEvidence(null);
    }
    if(!file || !asset?.content_sha256)return;
    try{
      const input=await readEvidence(file,asset.content_sha256);
      if(!matches())return;
      if(role==="provenance"){
        const declaration=identitySourceEvidence(input,project);
        setSourceEvidence({sha256:asset.content_sha256,declaration});
      } else if(provenance){
        if(provenance.consent_sha256!==asset.content_sha256)
          throw new Error("Choose the separate consent file named by the verified provenance fingerprint.");
        setConsentEvidence({sha256:asset.content_sha256,declaration:identityConsentEvidence(input,provenance)});
      }
    } catch(e){if(matches())setFileError(explain(e));}
  }
  function draft():IdentityOriginRecord {
    if(!provenance || !sourceAsset?.content_sha256)throw new Error("Verify the imported provenance declaration.");
    if(human && (!consent || consentAsset?.content_sha256!==provenance.consent_sha256))
      throw new Error("Verify the separate consent declaration.");
    if(sources.some(source=>source.id===provenance.id || source.provenance_sha256===sourceAsset.content_sha256))
      throw new Error("This identity declaration is already registered.");
    const record:IdentityOriginRecord={
      schema:IDENTITY_SOURCE_SCHEMA,...provenance,
      provenance_asset_id:sourceId,provenance_sha256:sourceAsset.content_sha256,
      consent_asset_id:human?consentId:null,
      consent_subject_declaration:consent?.subject_declaration??null,
      consent_scope_declaration:consent?.scope_declaration??null,
    };
    validateIdentityOrigin(project,record);
    return record;
  }
  const preflight=(()=>{
    try{draft();return null;}catch(e){return explain(e);}
  })();
  async function register(){
    if(stale||busy||locked||preflight)return;
    setError(null);setLastAction(null);
    try{
      const record=draft();
      await commit({type:"register_identity_origin",record});
      revealRecord.current=true;
      setSelectedId(record.id);setRevokingId(null);setReason("");
      setBase(project.revision+1);setLastAction("Identity source registered.");
    }catch(e){setError(explain(e));}
  }
  async function revoke(id:string){
    if(stale||busy||locked||selected?.id!==id||revokingId!==id||revocation||!reason.trim())return;
    setError(null);setLastAction(null);
    try{
      await commit({type:"revoke_identity_origin",revocation:{
        id:crypto.randomUUID(),identity_id:id,revoked_at_utc:iso(Date.now()),reason:reason.trim(),
      }});
      revealRecord.current=true;
      setBase(project.revision+1);setRevokingId(null);setReason("");
      setLastAction("Revocation recorded.");
    }catch(e){setError(explain(e));}
  }
  const assetName=(id:string|null)=>assets.find(asset=>asset.id===id)?.name??"Source file unavailable";
  return <section className="production-plan production-records" aria-label="Identity sources and consent">
    <header className="production-records-heading">
      <h2 ref={heading} tabIndex={-1}>Identity and consent</h2>
      <p>Review origin records, allowed uses and consent evidence.</p>
      <div className="production-button-row">
        <button type="button" className="secondary-button" onClick={()=>focusSection(intakeHeading.current)}>
          <Plus size={14} aria-hidden="true"/> Add identity source
        </button>
        <button type="button" ref={mediaLauncher} className="secondary-button" disabled={busy} onClick={() =>
          onOpenMedia({baseRevision:base,sourceId,consentId,sourceEvidence,consentEvidence,
            selectedId:selected?.id ?? "",revokingId,reason,hadEvidenceAssets:assets.length > 0})}>
          <FolderOpen size={14} aria-hidden="true"/> Open Media
        </button>
      </div>
      {!assets.length && <p>Import a provenance JSON file in Media to register a source.</p>}
    </header>
    {stale && <div className="production-notice" role="status">
        <strong>Draft based on r{base}. Current project is r{project.revision}.</strong>
        <button className="secondary-button" onClick={()=>{setBase(project.revision);setError(null);}}>
          <RefreshCw size={14}/> Reconcile current revision
        </button>
    </div>}
    <section className="production-records-section" aria-labelledby="identity-registered-heading">
      <h3 id="identity-registered-heading">Registered identity sources</h3>
      {!selected && <p>No identity sources are registered.</p>}
      {selected && <>
        {sources.length > 1 && <label className="production-field"><span>Identity source</span>
          <select aria-label="Identity source" value={selected.id} onChange={event=>{
            setSelectedId(event.target.value);setRevokingId(null);setReason("");setError(null);
          }}>
            {sources.map(source=><option key={source.id} value={source.id}>{source.display_label}</option>)}
          </select>
        </label>}
        <article className="production-record" aria-labelledby="identity-selected-heading">
          <h4 id="identity-selected-heading" ref={recordHeading} tabIndex={-1}>{selected.display_label}</h4>
          <p>{selected.origin==="human_likeness"?"Human likeness":"Fictional original"}</p>
          {status && <p className="production-record-status">{reviewLabel[status]}</p>}
          <dl className="production-record-metadata">
            <div><dt>Provenance file</dt><dd>{assetName(selected.provenance_asset_id)}</dd></div>
            {selected.consent_asset_id && <div><dt>Consent file</dt><dd>{assetName(selected.consent_asset_id)}</dd></div>}
            <div><dt>Issued (UTC)</dt><dd><time dateTime={selected.created_at_utc}>{selected.created_at_utc}</time></dd></div>
            <div><dt>Expires (UTC)</dt><dd><time dateTime={selected.expires_at_utc}>{selected.expires_at_utc}</time></dd></div>
            <div><dt>Declared media</dt><dd>{selected.allowed_modalities.join(", ")}</dd></div>
            <div><dt>Declared uses</dt><dd>{selected.allowed_purposes.map(value=>value.replaceAll("_"," ")).join(", ")}</dd></div>
          </dl>
          <details>
            <summary><DisclosureChevron />Source evidence</summary>
            <dl className="production-record-metadata">
              <div><dt>Origin</dt><dd>{selected.origin_description}</dd></div>
              <div><dt>Rights declaration</dt><dd>{selected.created_by_declaration}</dd></div>
              <div><dt>Provenance SHA-256</dt><dd>{selected.provenance_sha256}</dd></div>
              {selected.consent_sha256 && <div><dt>Consent SHA-256</dt><dd>{selected.consent_sha256}</dd></div>}
              {selected.consent_subject_declaration && <div><dt>Consent subject</dt><dd>{selected.consent_subject_declaration}</dd></div>}
              {selected.consent_scope_declaration && <div><dt>Consent scope</dt><dd>{selected.consent_scope_declaration}</dd></div>}
              <div><dt>Disclosure</dt><dd>{selected.synthetic_disclosure}</dd></div>
            </dl>
          </details>
          {revocation ? <p>Revoked on <time dateTime={revocation.revoked_at_utc}>{revocation.revoked_at_utc}</time>. {revocation.reason}</p>
            : revokingId===selected.id ? <div className="production-record-action">
              <label className="production-field"><span>Reason to revoke {selected.display_label}</span>
                <textarea ref={reasonInput} aria-label="Identity revocation reason" maxLength={240} rows={2}
                  value={reason} onChange={event=>setReason(event.target.value)}/>
              </label>
              {error && <p role="alert" className="production-error">{error}</p>}
              <div className="production-button-row">
                <button type="button" className="secondary-button" disabled={busy} onClick={()=>{
                  setRevokingId(null);setReason("");requestAnimationFrame(()=>focusSection(revokeLauncher.current,"nearest"));
                }}>Cancel</button>
                <button type="button" className="primary-button" disabled={stale||busy||locked||!reason.trim()}
                  onClick={()=>void revoke(selected.id)}>Confirm revocation</button>
              </div>
            </div> : <div className="production-button-row">
              <button type="button" ref={revokeLauncher} className="secondary-button" disabled={stale||busy||locked}
                onClick={()=>{setError(null);setRevokingId(selected.id);}}>
                <Ban size={14} aria-hidden="true"/> Revoke this source
              </button>
            </div>}
        </article>
      </>}
    </section>
    {lastAction && <p role="status">{lastAction}</p>}
    <section className="production-records-section" aria-labelledby="identity-intake-heading">
      <h3 id="identity-intake-heading" ref={intakeHeading} tabIndex={-1}>Add identity source</h3>
      <div className="production-plan-grid">
        <label className="production-field"><span>Imported provenance</span>
          <select ref={provenanceSelect} aria-label="Identity provenance source" value={sourceId} onChange={event=>selectProvenance(event.target.value)}>
            <option value="">Select an imported JSON declaration</option>
            {assets.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <label className="production-field"><span>Confirm original file</span>
          <span className="production-record-file">
            <input type="file" accept=".json,application/json" aria-label="Verify provenance file"
              disabled={!sourceAsset || busy} onChange={event=>{
                const file=event.currentTarget.files?.[0];
                event.currentTarget.value="";
                void verifyEvidence(file,"provenance");
              }}/>
            <span aria-hidden="true"><FileUp size={14}/> {provenance?"Choose again":"Choose file"}</span>
          </span>
        </label>
      </div>
      {provenance && <article className="production-record" aria-label="Verified declaration">
        <h4>{provenance.display_label}</h4>
        <p>{human ? "Human likeness" : "Fictional original"}</p>
        <p>{provenance.origin_description}</p>
        <dl className="production-record-metadata">
          <div><dt>Issued (UTC)</dt><dd>{provenance.created_at_utc}</dd></div>
          <div><dt>Expires (UTC)</dt><dd>{provenance.expires_at_utc}</dd></div>
          <div><dt>Declared media</dt><dd>{provenance.allowed_modalities.join(", ")}</dd></div>
          <div><dt>Declared uses</dt><dd>{provenance.allowed_purposes.map(value=>value.replaceAll("_"," ")).join(", ")}</dd></div>
        </dl>
        <details><summary><DisclosureChevron />Declaration and disclosure</summary>
          <p>{provenance.created_by_declaration}</p>
          <p>{provenance.synthetic_disclosure}</p>
        </details>
      </article>}
      {human && <>
        <label className="production-field"><span>Distinct consent JSON Asset</span>
          <select aria-label="Identity consent evidence" value={consentId}
            onChange={event=>{fileEpoch.current++;setConsentId(event.target.value);setConsentEvidence(null);setFileError(null);}}>
            <option value="">Select an independently imported consent source</option>
            {assets.filter(a=>a.id!==sourceId && (!provenance || a.content_sha256===provenance.consent_sha256)).map(a=>
              <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <label className="production-field"><span>Confirm the separate consent file</span>
          <span className="production-record-file">
            <input type="file" accept=".json,application/json" aria-label="Verify consent file"
              disabled={!consentAsset || busy} onChange={event=>{
                const file=event.currentTarget.files?.[0];
                event.currentTarget.value="";
                void verifyEvidence(file,"consent");
              }}/>
            <span aria-hidden="true"><FileUp size={14}/> {consent?"Choose again":"Choose file"}</span>
          </span>
        </label>
        {consent && <dl className="production-record-metadata">
          <div><dt>Declared subject</dt><dd>{consent.subject_declaration}</dd></div>
          <div><dt>Consent scope</dt><dd>{consent.scope_declaration}</dd></div>
        </dl>}
        <p className="production-help">Human likenesses always require independent consent review.</p>
      </>}
      {!revokingId && error && <p role="alert" className="production-error">{error}</p>}
      {fileError && <p role="alert" className="production-error">{fileError}</p>}
      {preflight && !fileError && assets.length>0 && <p role="status" className="production-help">{preflight}</p>}
      <div className="production-button-row">
        <button type="button" className="primary-button" onClick={()=>void register()}
          disabled={!!preflight||stale||busy||locked}>
          <Save size={14} aria-hidden="true"/> Register declared identity source
        </button>
      </div>
    </section>
  </section>;
}
