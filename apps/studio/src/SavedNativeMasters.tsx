import {useEffect,useId,useLayoutEffect,useRef,useState} from "react";
import {readHistoricalSavedNativeMasterInventory,readSavedNativeMasterInventory} from "./api";
import NativeAvReview from "./NativeAvReview";
import SavedMasterDelivery from "./SavedMasterDelivery";
import type {DeliveryProjectState} from "./deliveryProfileDraft";
import {revealDeliverySection} from "./deliveryNavigation";
import {createNativeAvReadGuard} from "./nativeAvAudioQc";
import type {HistoricalSavedMasterHint,HistoricalSavedMasterInventory,SavedMasterHint,SavedMasterInventory} from "./savedNativeMedia";
import type {Project} from "./types";
import { Button, DisclosureChevron } from "./ui";

const savedMasterCopyEn = {
  results: (count:number) => count === 1 ? "1 saved MP4" : count + " saved MP4s",
  review: "Review saved MP4",
  close: "Close MP4 review",
  outputProfile: "Output profile",
  projectRevision: "Project revision",
} as const;

function revealControl(target: HTMLElement | null) {
  if (!target || revealDeliverySection(target)) return;
  target.focus({preventScroll:true});
  target.scrollIntoView({block:"start",inline:"nearest"});
}

type Discovery={kind:"idle"}|{kind:"loading"}|{kind:"error"}|{kind:"ready";inventory:SavedMasterInventory|HistoricalSavedMasterInventory};

export default function SavedNativeMasters({project,deliverableId,blocked=false,currentProjectState,sectionId}:{
  project:Project;deliverableId:string;blocked?:boolean;currentProjectState?:()=>DeliveryProjectState;sectionId?:string;
}){
  const guard=useRef(createNativeAvReadGuard());
  const sourceKey=JSON.stringify([project.id,project.generation,project.active_branch,project.revision,deliverableId]);
  const [revisionFilter,setRevisionFilter]=useState<{key:string;value:string}|null>(null);
  const revisionText=revisionFilter?.key===sourceKey?revisionFilter.value:"";
  const revisionNumber=Number(revisionText);
  const sourceRevision=/^(0|[1-9][0-9]*)$/.test(revisionText)&&Number.isSafeInteger(revisionNumber)
    &&revisionNumber<project.revision?revisionNumber:undefined;
  const invalidRevision=revisionText!==""&&sourceRevision===undefined;
  const revisionHelp=useId();
  const readKey=guard.current.viewKey(JSON.stringify([sourceKey,revisionText]));
  const visible=useRef(readKey);visible.current=readKey;
  const active=useRef<{scope:string}|null>(null);
  const findButton=useRef<HTMLButtonElement>(null);
  const resultHeading=useRef<HTMLHeadingElement>(null);
  const resultStatus=useRef<HTMLParagraphElement>(null);
  const reviewHeading=useRef<HTMLHeadingElement>(null);
  const reviewOpener=useRef<HTMLButtonElement|null>(null);
  const revealResults=useRef(false);
  const revealReview=useRef(false);
  const [stored,setStored]=useState<{key:string;state:Discovery}|null>(null);
  const [selected,setSelected]=useState<{key:string;receiptId:string}|null>(null);
  const state=stored?.key===readKey?stored.state:{kind:"idle" as const};
  const inventory=state.kind==="ready"?state.inventory:null;
  const hint=selected?.key===readKey?inventory?.items.find(item=>item.mux_receipt_id===selected.receiptId):undefined;
  const historicalHint=hint&&"deliverable_id" in hint?hint as HistoricalSavedMasterHint:undefined;
  const reviewProfile=historicalHint?.deliverable_id??deliverableId;
  const profile=project.deliverables.find(item=>item.id===deliverableId);
  useEffect(()=>()=>{
    if(active.current?.scope===readKey){
      guard.current.cancel(active.current);
      active.current=null;
    }
  },[readKey]);
  useLayoutEffect(()=>{
    if(!revealResults.current)return;
    revealResults.current=false;
    if(document.activeElement===findButton.current)revealControl(resultHeading.current??resultStatus.current);
  },[stored]);
  useLayoutEffect(()=>{
    if(!revealReview.current || !hint)return;
    revealReview.current=false;
    revealControl(reviewHeading.current);
  },[hint]);

  async function discover(){
    if(invalidRevision||active.current?.scope===readKey)return;
    const ticket=guard.current.begin(readKey);active.current=ticket;
    reviewOpener.current=null;
    setSelected(null);setStored({key:readKey,state:{kind:"loading"}});
    const show=(result:Discovery)=>{
      if(!guard.current.isCurrent(ticket,visible.current))return;
      revealResults.current=true;
      setStored({key:readKey,state:result});
    };
    try{
      const inventory=sourceRevision===undefined
        ?await readSavedNativeMasterInventory(project,deliverableId)
        :await readHistoricalSavedNativeMasterInventory(project,sourceRevision);
      show({kind:"ready",inventory});
    }catch{
      show({kind:"error"});
    }finally{
      if(active.current===ticket)active.current=null;
    }
  }
  function openReview(opener: HTMLButtonElement, item:SavedMasterHint) {
    reviewOpener.current=opener;
    if(hint===item) { revealControl(reviewHeading.current);return; }
    revealReview.current=true;
    setSelected({key:readKey,receiptId:item.mux_receipt_id});
  }
  function closeReview(){
    const opener=reviewOpener.current;
    reviewOpener.current=null;
    setSelected(null);
    if(opener?.isConnected)revealControl(opener);
  }
  return <section id={sectionId} tabIndex={-1} className="caption-export-panel delivery-artifact" aria-label="Saved original MP4s">
    <header>
      <div><strong>Saved original MP4s</strong><span>Review original MP4s from this project.</span></div>
      <Button ref={findButton} className="button" aria-disabled={invalidRevision||state.kind==="loading"}
        aria-busy={state.kind==="loading"} onClick={()=>void discover()}>
        Find saved MP4s
      </Button>
    </header>
    {project.revision>0&&<details className="saved-master-file-details saved-master-revision-filter">
      <summary><DisclosureChevron />Earlier revisions</summary>
      <div className="delivery-field-grid">
        <label>
          <span className="field-label">Source revision</span>
          <input type="text" inputMode="numeric" maxLength={16} placeholder={"Current revision (r"+project.revision+")"}
            value={revisionText} aria-invalid={invalidRevision}
            aria-describedby={invalidRevision?revisionHelp:undefined}
            onChange={event=>setRevisionFilter({key:sourceKey,value:event.target.value})} />
        </label>
      </div>
      {invalidRevision&&<p id={revisionHelp} role="status">Enter a revision from 0 to {project.revision-1}.</p>}
    </details>}
    {state.kind==="loading"&&<p role="status">Finding completed original masters...</p>}
    {state.kind==="error"&&<p ref={resultStatus} tabIndex={-1} role="alert">Saved originals are unavailable for this source and owner connection. Your project is unchanged.</p>}
    {inventory&&<>
      {inventory.items.length===0&&<p ref={resultStatus} tabIndex={-1} role="status">{
        inventory.schema==="motionwright.saved-master-inventory/2"?"No saved MP4 is available for this revision.":"No saved MP4 with recovery information is available for this profile."
      }</p>}
      {inventory.items.length>0 && <h4 ref={resultHeading} tabIndex={-1} className="saved-master-result">
        {savedMasterCopyEn.results(inventory.items.length)}
      </h4>}
      {inventory.items.length>0 && <ul className="saved-master-list" role="list">{inventory.items.map(item=>{
        const duration=(item.frame_count*item.fps_den/item.fps_num).toFixed(2)+" s";
        return <li key={item.mux_receipt_id}>
          <div>
            {"profile_name" in item && typeof item.profile_name==="string"
              ? <><strong><bdi>{item.profile_name}</bdi></strong><span>{duration}</span></>
              : <strong>{duration}</strong>}
            {inventory.items.length>1 && <span>Receipt {item.mux_receipt_id.slice(-8)}</span>}
          </div>
          <Button size="compact" className="button compact" aria-label={"Review saved original "+item.mux_receipt_id}
            onClick={event=>openReview(event.currentTarget,item)}>Review saved original</Button>
          <details className="saved-master-file-details">
            <summary><DisclosureChevron />Original identity</summary>
            <dl>
              <div><dt>Receipt</dt><dd><code>{item.mux_receipt_id}</code></dd></div>
              <div><dt>SHA-256</dt><dd><code>{item.master_sha256}</code></dd></div>
            </dl>
          </details>
        </li>;
      })}</ul>}
      {inventory.truncated&&<p role="status">Showing the 32 most recent saved MP4s.</p>}
    </>}
    {hint&&<section className="saved-master-review-panel" aria-label={savedMasterCopyEn.review}>
      <div className="saved-master-review-heading">
        <h4 ref={reviewHeading} tabIndex={-1}>{savedMasterCopyEn.review}</h4>
        <Button size="compact" className="button compact" onClick={closeReview}>{savedMasterCopyEn.close}</Button>
      </div>
      <dl className="saved-master-review-scope">
        {historicalHint
          ? <div><dt>Original output profile</dt><dd><bdi>{historicalHint.profile_name}</bdi></dd></div>
          : profile&&<div><dt>{savedMasterCopyEn.outputProfile}</dt><dd><bdi>{profile.name}</bdi></dd></div>}
        <div><dt>{sourceRevision===undefined?savedMasterCopyEn.projectRevision:"Source revision"}</dt>
          <dd>r{sourceRevision??project.revision}</dd></div>
      </dl>
      <NativeAvReview project={project} muxReceiptHint={hint} deliverableId={reviewProfile}
        masterSha256={hint.master_sha256} sourceRevision={sourceRevision}
        savedDelivery={sourceRevision===undefined&&currentProjectState&&<SavedMasterDelivery key={JSON.stringify([readKey,hint.mux_receipt_id,hint.master_sha256])}
          project={project} deliverableId={deliverableId} hint={hint} blocked={blocked}
          currentProjectState={currentProjectState}/>}/>
    </section>}
  </section>;
}
