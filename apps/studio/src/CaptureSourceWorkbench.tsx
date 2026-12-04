import { useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, FileCheck2, FolderOpen, Info, RefreshCw, Save } from "./studioIcons";
import type { Change, Claim, Project } from "./types";
import { validateCaptureRecord } from "./captureSource";
import type { CaptureSourceRecord } from "./captureSource";
import RegisteredCapturePreview from "./CaptureImageDialog";
import OriginalAssetPreviewButton from "./OriginalAssetPreview";

function blankCaptureDraft(revision: number) {
  return { base: revision, claimText: "", claimId: "", screenshotId: "", manifestId: "", fixtureId: "",
    sourceCommit: "", version: "0.1.0", maskX: "", maskY: "", maskWidth: "", maskHeight: "" };
}

export type CaptureSourceDraft = ReturnType<typeof blankCaptureDraft>;
export type CaptureSourceDraftUpdate = (current: CaptureSourceDraft | undefined) => CaptureSourceDraft;

type Props = {
  project: Project;
  busy: boolean;
  commit: (change: Change) => Promise<Project>;
  draft?: CaptureSourceDraft;
  onDraftChange: (update: CaptureSourceDraftUpdate) => void;
  returningFromMedia?: boolean;
  onRestored?: () => void;
  onOpenMedia?: () => void;
  onReturnToBoard?: () => void;
  desktopMode?: boolean;
};
const sha=/^[0-9a-f]{64}$/;
const commitHash=/^[0-9a-f]{40}$/;
const sourceScope="first-party-synthetic-fixture-only";
const originalScenario="production-original-ui-local-v1";

function readable(error:unknown):string {
  return error instanceof Error?error.message:String(error);
}
function sourceRevision(claim:Claim|undefined):number|null {
  return claim?.source?.kind==="project_revision"?claim.source.revision:null;
}

/** First-party, claim-linked evidence admission only. Never captures the desktop,
 * reads OS credentials or interprets an imported PNG as verified product behavior.
 */
export default function CaptureSourceWorkbench({project,busy,commit,draft:retainedDraft,onDraftChange,returningFromMedia,onRestored,onOpenMedia,onReturnToBoard,desktopMode}:Props){
  const registered=project.production_design?.captures??[];
  const images=project.assets.filter(a=>a.media_type==="image/png" && sha.test(a.content_sha256??""));
  const manifests=project.assets.filter(a=>a.media_type==="application/json" && sha.test(a.content_sha256??""));
  const claims=project.brief.claims.filter(c=>{
    const revision=sourceRevision(c);
    return c.context==="synthetic-first-party-capture-validation"
      && revision!==null && revision<=project.revision;
  });
  const draft=retainedDraft??blankCaptureDraft(project.revision);
  const updateDraft=(update:(current:CaptureSourceDraft)=>CaptureSourceDraft)=>
    onDraftChange(current=>update(current??blankCaptureDraft(project.revision)));
  const {base,claimText,claimId,screenshotId,manifestId,fixtureId,sourceCommit,version,
    maskX,maskY,maskWidth,maskHeight}=draft;
  const [error,setError]=useState<string|null>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const mediaLauncher=useRef<HTMLButtonElement>(null);
  const entered=useRef(false);
  const edit = <K extends keyof CaptureSourceDraft>(field: K, value: CaptureSourceDraft[K]) => {
    updateDraft(current=>({...current,[field]:value}));
  };
  const stale=base!==project.revision;
  const locked=project.locks.some(lock=>
    lock.resource==="project:"+project.id && lock.kind==="content");
  useLayoutEffect(()=>{
    if(entered.current)return;
    entered.current=true;
    const target=returningFromMedia ? mediaLauncher.current??heading.current : heading.current;
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:returningFromMedia?"nearest":"start"});
    if(returningFromMedia)onRestored?.();
  },[returningFromMedia,onRestored]);

  const screenshot=images.find(a=>a.id===screenshotId);
  const manifest=manifests.find(a=>a.id===manifestId);
  const fixture=manifests.find(a=>a.id===fixtureId);
  const claim=claims.find(c=>c.id===claimId);
  const revision=sourceRevision(claim);
  function candidate():CaptureSourceRecord {
    if(!screenshot?.content_sha256 || !manifest?.content_sha256 ||
      !fixture?.content_sha256 || fixtureId===manifestId ||
      revision===null || !commitHash.test(sourceCommit)
      || [maskX,maskY,maskWidth,maskHeight].some(value=>value.trim()==="")){
      throw new Error("Choose the three source files and a claim. Enter the source commit and all redaction coordinates.");
    }
    const record:CaptureSourceRecord={
      schema:"motionwright.capture-source/1",
      id:crypto.randomUUID(),screenshot_asset_id:screenshot.id,
      screenshot_sha256:screenshot.content_sha256,
      manifest_asset_id:manifest.id,manifest_sha256:manifest.content_sha256,
      fixture_state_asset_id:fixture!.id,fixture_state_sha256:fixture!.content_sha256!,
      claim_id:claim!.id,
      source_project_id:project.id,source_generation:project.generation,
      source_revision:revision,
      app_id:"motionwright-studio",app_version:version,source_commit:sourceCommit,
      scenario_id:originalScenario,origin:"http://127.0.0.1:1420",route:"/",
      viewport_width:1440,viewport_height:940,device_scale_factor:1,
      screenshot_repeat_sha256:screenshot.content_sha256,
      redaction:{
        selector:".revision-chip",x:Number(maskX),y:Number(maskY),
        width:Number(maskWidth),height:Number(maskHeight),mask_color:"#0B0B0B",
      },
      external_requests:0,credential_fields:0,declared_scope:sourceScope,
    };
    validateCaptureRecord(project,record);
    return record;
  }
  const preflight=(()=>{
    try{candidate();return null;}catch(e){return readable(e);}
  })();
  const missingFiles = [
    ...(!images.length ? ["a redacted PNG"] : []),
    ...(manifests.length < 2 ? ["two separate JSON files (capture receipt and fixture state)"] : []),
  ];
  const showPreflight = Boolean(screenshotId || manifestId || fixtureId || sourceCommit || maskX || maskY || maskWidth || maskHeight);
  const canRegister=!stale && !busy && !locked && !preflight;
  async function register(){
    if(!canRegister)return;
    setError(null);
    try{
      const receipt=await commit({type:"register_capture_source",record:candidate()});
      edit("base",receipt.revision);
    }catch(e){setError(readable(e));}
  }
  async function addClaim(){
    if(stale||busy||locked||claimText.trim().length<10)return;
    setError(null);
    try{
      const receipt=await commit({type:"add_claim",text:claimText.trim(),
        source:{kind:"project_revision",revision:project.revision},
        context:"synthetic-first-party-capture-validation",
        source_revision:sourceCommit||"first-party-declared"});
      updateDraft(current=>({...current,base:receipt.revision,claimText:current.claimText===claimText?"":current.claimText}));
    }catch(e){setError(readable(e));}
  }
  return <section className="production-plan capture-source" aria-label="First-party capture provenance">
    <header className="capture-source-heading">
      <h2 ref={heading} tabIndex={-1}>First-party capture provenance</h2>
      <p>Register an existing redacted Studio capture from a synthetic fixture.</p>
    </header>
    <div className="capture-source-entry">
      {missingFiles.length > 0 && <div className="capture-source-notice" role="status">
        <Info size={17} aria-hidden="true" />
        <div>
          <strong>Capture files needed</strong>
          <p>Still needed: {missingFiles.join(" and ")}.</p>
        </div>
      </div>}
      <div className="capture-entry-actions">
      {onOpenMedia && <button type="button" ref={mediaLauncher} className="secondary-button"
        disabled={busy} onClick={onOpenMedia}>
        <FolderOpen size={15} aria-hidden="true" /> Open Media to import files
      </button>}
      {onReturnToBoard && <button type="button" className="secondary-button" disabled={busy} onClick={onReturnToBoard}>
        <ArrowLeft size={15} aria-hidden="true" /> Back to Source boards
      </button>}
      </div>
    </div>
    {stale && <div className="capture-source-notice is-stale" role="status">
      <Info size={17} aria-hidden="true" />
      <div><strong>Project revision changed</strong>
        <p>Your draft is from r{base}. Reload before registering at r{project.revision}.</p></div>
      <button type="button" className="secondary-button" onClick={()=>{edit("base",project.revision);setError(null);}}>
        <RefreshCw size={14} aria-hidden="true" /> Reload source revision
      </button>
    </div>}
    <section className="capture-source-section" aria-labelledby="capture-claim-heading">
      <h3 id="capture-claim-heading">Source claim</h3>
      <label className="production-field">
        <span>What can you see in the capture?</span>
        <textarea aria-label="First-party capture claim" rows={2} value={claimText}
          placeholder="Describe one observable detail"
          onChange={e=>edit("claimText",e.target.value)}/>
      </label>
      <button type="button" className="secondary-button" disabled={busy||stale||locked||claimText.trim().length<10}
        onClick={()=>void addClaim()}>Record source-revision claim</button>
    </section>
    <section className="capture-source-section" aria-labelledby="capture-evidence-heading">
      <h3 id="capture-evidence-heading">Capture evidence</h3>
      <div className="production-plan-grid">
        <label className="production-field"><span>Source claim</span>
          <select aria-label="Capture source claim" value={claimId} onChange={e=>edit("claimId",e.target.value)}>
            <option value="">{claims.length ? "Choose a claim" : "Record a source claim above"}</option>
            {claims.map(c=><option key={c.id} value={c.id}>
              {c.text.slice(0,64)} (r{sourceRevision(c)})</option>)}
          </select>
        </label>
        <label className="production-field"><span>Redacted PNG</span>
          <select aria-label="Capture PNG asset" value={screenshotId} onChange={e=>edit("screenshotId",e.target.value)}>
            <option value="">{images.length ? "Choose a PNG" : "Import a PNG in Assets"}</option>
            {images.map(a=><option key={a.id} value={a.id}>{a.name} ({a.content_sha256?.slice(0,12)})</option>)}
          </select>
        </label>
        <label className="production-field"><span>Capture receipt</span>
          <select aria-label="Capture JSON asset" value={manifestId} onChange={e=>edit("manifestId",e.target.value)}>
            <option value="">{manifests.length ? "Choose a receipt" : "Import a receipt JSON in Assets"}</option>
            {manifests.map(a=><option key={a.id} value={a.id} disabled={a.id===fixtureId}>{a.name} ({a.content_sha256?.slice(0,12)})</option>)}
          </select>
        </label>
        <label className="production-field"><span>Fixture state</span>
          <select aria-label="Capture fixture-state asset" value={fixtureId} onChange={e=>edit("fixtureId",e.target.value)}>
            <option value="">{manifests.length ? "Choose the fixture-state JSON" : "Import a fixture-state JSON in Assets"}</option>
            {manifests.map(a=><option key={a.id} value={a.id} disabled={a.id===manifestId}>{a.name} ({a.content_sha256?.slice(0,12)})</option>)}
          </select>
        </label>
        <label className="production-field"><span>Studio commit</span>
          <input aria-label="Capture source commit" maxLength={40} spellCheck={false}
            value={sourceCommit} onChange={e=>edit("sourceCommit",e.target.value)} placeholder="40-character Git commit"/>
        </label>
        <label className="production-field"><span>Studio version</span>
          <input aria-label="Capture Studio version" value={version} onChange={e=>edit("version",e.target.value)}/>
        </label>
      </div>
      {desktopMode && screenshot && <div>
        <OriginalAssetPreviewButton project={project} asset={screenshot} disabled={busy} showLabel />
      </div>}
    </section>
    <section className="capture-source-section" aria-labelledby="capture-redaction-heading">
      <h3 id="capture-redaction-heading">Redaction</h3>
      <p className="production-help">Copy the revision mask coordinates from the capture receipt.</p>
      <div className="capture-redaction-grid">
        {([
          ["maskX","X","Redaction X",maskX],
          ["maskY","Y","Redaction Y",maskY],
          ["maskWidth","Width","Redaction width",maskWidth],
          ["maskHeight","Height","Redaction height",maskHeight],
        ] as const).map(([key,label,name,value])=><label key={key} className="production-field">
          <span>{label} (px)</span>
          <input aria-label={name} inputMode="numeric" value={value} onChange={e=>edit(key,e.target.value)}/>
        </label>)}
      </div>
      <details className="detail-disclosure">
        <summary><ChevronRight size={15} aria-hidden="true" />Capture requirements</summary>
        <p>Use a reviewed local Studio capture at 1440 × 940 in Chromium, with no credentials or external requests. The revision mask covers <code>.revision-chip</code> in opaque <code>#0B0B0B</code>.</p>
        <p>Verify the original bundle with the independent decoded-pixel check. Registration records source metadata for human review.</p>
      </details>
      {locked && <p className="production-help" role="status">Unlock project content to register a capture.</p>}
      {showPreflight && preflight && <p role="status" className="production-help">{preflight}</p>}
      {error && <p role="alert" className="production-error">{error}</p>}
      <button type="button" className="primary-button" disabled={!canRegister} onClick={()=>void register()}>
        <Save size={15} aria-hidden="true" /> Register first-party capture source
      </button>
    </section>
    <section className="capture-source-section" aria-labelledby="capture-registered-heading">
      <h3 id="capture-registered-heading">Registered captures</h3>
      {!registered.length && <p className="production-help">No first-party evidence sources registered in this project.</p>}
      <ul className="capture-records">
        {registered.map(c=><li key={c.id}>
          <details className="detail-disclosure capture-record">
            <summary>
              <ChevronRight size={15} aria-hidden="true" />
              <FileCheck2 size={17} aria-hidden="true" />
              <span><strong>Studio capture at r{c.source_revision}</strong>
                <small>Studio {c.app_version} in {c.viewport_width} × {c.viewport_height}</small></span>
            </summary>
            {desktopMode && <div className="capture-record-preview"><RegisteredCapturePreview project={project} capture={c}/></div>}
            <dl>
              <dt>Source claim</dt><dd>{project.brief.claims.find(claim=>claim.id===c.claim_id)?.text??c.claim_id}</dd>
              <dt>PNG SHA-256</dt><dd><code>{c.screenshot_sha256}</code></dd>
              <dt>Receipt SHA-256</dt><dd><code>{c.manifest_sha256}</code></dd>
              <dt>Fixture SHA-256</dt><dd><code>{c.fixture_state_sha256}</code></dd>
              <dt>Studio commit</dt><dd><code>{c.source_commit}</code></dd>
              <dt>Scope</dt><dd>{c.declared_scope}</dd>
            </dl>
          </details>
        </li>)}
      </ul>
    </section>
  </section>;
}
