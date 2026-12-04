import {useEffect,useRef,useState} from "react";
import {readHistoricalSavedNativeMasterInventory,readSavedNativeMasterInventory} from "./api";
import NativeAvReview from "./NativeAvReview";
import SavedMasterDelivery from "./SavedMasterDelivery";
import SavedMasterGraphReview from "./SavedMasterGraphReview";
import PrivateDeliverySlot from "./PrivateDeliverySlot";
import type {DeliveryProjectState} from "./deliveryProfileDraft";
import {createNativeAvReadGuard} from "./nativeAvAudioQc";
import type {HistoricalSavedMasterInventory,SavedMasterInventory} from "./savedNativeMedia";
import type {Project} from "./types";

type Discovery={kind:"idle"}|{kind:"loading"}|{kind:"error"}|{kind:"ready";inventory:SavedMasterInventory|HistoricalSavedMasterInventory};

export default function SavedNativeMasters({project,deliverableId,blocked=false,currentProjectState}:{
  project:Project;deliverableId:string;blocked?:boolean;currentProjectState?:()=>DeliveryProjectState;
}){
  const guard=useRef(createNativeAvReadGuard());
  const view=JSON.stringify([project.id,project.generation,project.active_branch,project.revision,deliverableId]);
  const [filter,setFilter]=useState<{view:string;value:string}|null>(null);
  const input=filter?.view===view?filter.value:"";
  const requested=Number(input);
  const sourceRevision=input!==""&&/^(0|[1-9][0-9]{0,15})$/.test(input)
    &&Number.isSafeInteger(requested)&&requested<project.revision?requested:undefined;
  const invalid=input!==""&&sourceRevision===undefined;
  const readKey=guard.current.viewKey(JSON.stringify([view,input]));
  const visible=useRef(readKey);visible.current=readKey;
  const active=useRef<{scope:string}|null>(null);
  const [stored,setStored]=useState<{key:string;state:Discovery}|null>(null);
  const [selected,setSelected]=useState<{key:string;receiptId:string}|null>(null);
  const state=stored?.key===readKey?stored.state:{kind:"idle" as const};
  const inventory=state.kind==="ready"?state.inventory:null;
  const hint=selected?.key===readKey
    ?inventory?.items.find(item=>item.mux_receipt_id===selected.receiptId)??null
    :null;
  const historicalProfile=hint&&"deliverable_id" in hint&&typeof hint.deliverable_id==="string"
    ?hint.deliverable_id:null;
  const reviewProfile=sourceRevision===undefined?deliverableId:historicalProfile;
  useEffect(()=>()=>{if(active.current)guard.current.cancel(active.current);},[readKey]);
  async function discover(){
    if(invalid)return;
    const ticket=guard.current.begin(readKey);active.current=ticket;
    setSelected(null);setStored({key:readKey,state:{kind:"loading"}});
    try{
      const inventory=sourceRevision!==undefined
        ? await readHistoricalSavedNativeMasterInventory(project,sourceRevision)
        : await readSavedNativeMasterInventory(project,deliverableId);
      if(guard.current.isCurrent(ticket,visible.current))setStored({key:readKey,state:{kind:"ready",inventory}});
    }catch{
      if(guard.current.isCurrent(ticket,visible.current))setStored({key:readKey,state:{kind:"error"}});
    }
  }
  return <section className="caption-export-panel" aria-label="Saved original MP4s">
    <header><div><strong>Saved original MP4s</strong>
      <span>Reopen a completed master for this project or an earlier revision.</span></div></header>
    {project.revision>0&&<label>
      Earlier source revision
      <input aria-label="Earlier source revision" type="text" inputMode="numeric" maxLength={16}
        placeholder="Current revision" value={input} aria-invalid={invalid}
        onChange={event=>setFilter({view,value:event.target.value})}/>
    </label>}
    {invalid&&<p role="status">Enter an earlier revision between 0 and {project.revision-1}.</p>}
    <button type="button" className="button compact" disabled={invalid||state.kind==="loading"} onClick={()=>void discover()}>
      Find saved MP4s
    </button>
    {state.kind==="loading"&&<p role="status">Finding completed original masters...</p>}
    {state.kind==="error"&&<p role="alert">Saved originals are unavailable for this source and owner connection. Your project is unchanged.</p>}
    {inventory&&<>
      {inventory.items.length===0&&<p role="status">{sourceRevision===undefined
        ?"No saved MP4 with recovery information is available for this profile."
        :"No saved MP4 with recovery information is available for this revision."}</p>}
      <ul>{inventory.items.map(item=><li key={item.mux_receipt_id}>
        {"profile_name" in item&&<strong>{item.profile_name}</strong>}
        <span>{(item.frame_count*item.fps_den/item.fps_num).toFixed(2)} s · <code>{item.master_sha256}</code></span>
        <button type="button" className="button compact" aria-label={"Review saved original "+item.mux_receipt_id}
          onClick={()=>setSelected({key:readKey,receiptId:item.mux_receipt_id})}>Review saved original</button>
        <SavedMasterGraphReview key={JSON.stringify([readKey,item.mux_receipt_id,item.master_sha256])}
          project={project} hint={item} blocked={blocked} sourceRevision={sourceRevision??project.revision}
          deliverableId={"deliverable_id" in item ? item.deliverable_id : deliverableId}/>
      </li>)}</ul>
      {inventory.truncated&&<p role="status">{sourceRevision===undefined
        ?"Showing the 32 most recent original masters for this profile."
        :"Showing the 32 most recent original masters for this revision."}</p>}
    </>}
    <p className="delivery-truth-note">{sourceRevision===undefined
      ? "Reopening verifies the recorded original and reads its MP4. Audio measurements are optional for review. Export uses a separate fresh destination permission and rechecks the saved profile."
      : "Review source r"+sourceRevision+" locally. The project stays at r"+project.revision+"."}</p>
    {input===""&&currentProjectState&&<PrivateDeliverySlot key={JSON.stringify([readKey,hint?.mux_receipt_id,hint?.master_sha256])}
      project={project} deliverableId={deliverableId} hint={hint} blocked={blocked} currentProjectState={currentProjectState}/>}
    {hint&&reviewProfile&&<NativeAvReview project={project} muxReceiptHint={hint} deliverableId={reviewProfile}
      masterSha256={hint.master_sha256} sourceRevision={sourceRevision} embedded
      savedDelivery={sourceRevision===undefined&&currentProjectState&&<SavedMasterDelivery key={JSON.stringify([readKey,hint.mux_receipt_id,hint.master_sha256])}
        project={project} deliverableId={deliverableId} hint={hint} blocked={blocked}
        currentProjectState={currentProjectState}/>}/>}
  </section>;
}
