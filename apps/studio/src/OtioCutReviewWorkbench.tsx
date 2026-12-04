import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowRightLeft, FileCheck2, ShieldAlert } from "lucide-react";
import type { Change, Project } from "./types";
import {
  checkOtioMediaRuntime, chooseBundleExportDestination, chooseOtioMediaBundleFolder, exportPortableOtioMediaBundle,
  OtioBridgePreflightError, OtioBridgeUnsettledError, OtioPreviewRejectedError,
  previewInstalledOtioMediaCut, readOtioBridgeStatus,
  type OtioBridgeUnsettled, type OtioOriginalMediaExportBinding,
} from "./api";
import {
  emptyOtioMediaBinding, inspectOtioCutPreview, readOtioCutProposalFile,
  otioHasAbsoluteAnchors, otioOwnerReviewTextError, reconcileOtioMediaBindings,
  type OtioEditPreview, type OtioOwnerCutReview,
} from "./otioCutReview";

function retainBridgeAttempt(current: OtioBridgeUnsettled[], original: OtioBridgeUnsettled) {
  const sameOperation = (item: OtioBridgeUnsettled) => item.project_id === original.project_id
    && item.generation === original.generation && item.operation === original.operation;
  if (current.some(item => sameOperation(item) && item.revision > original.revision)) return current;
  return [...current.filter(item => !sameOperation(item)), original];
}

interface InspectedCutFiles {
  edited: { name: string; sha256: string };
  initial?: { name: string; sha256: string };
}

/** A review station inside the existing Deliver work surface, not an NLE or
 * an external-file executor. A source-verified Python bridge precedes it. */
export default function OtioCutReviewWorkbench({
  project, commit, busy, desktopMode,
}:{
  project:Project;commit:(change:Change)=>Promise<Project>;
  busy:boolean;desktopMode:boolean;
}){
  const scope=[project.id,project.generation,project.revision].join(":");
  const latest=useRef(scope);latest.current=scope;
  const [raw,setRaw]=useState("");
  const [confirmedCut, setConfirmedCut] = useState<{ scope: string; revision: number } | null>(null);
  const [selected,setSelected]=useState<{
    scope: string; preview: OtioEditPreview; inspectedFiles?: InspectedCutFiles;
  }|null>(null);
  const [reviewer,setReviewer]=useState("");
  const [rationale,setRationale]=useState("");
  const [losses,setLosses]=useState(false);
  const [anchors,setAnchors]=useState(false);
  const [working,setWorking]=useState(false);
  const [fileLoading,setFileLoading]=useState(false);
  const [bridgeInspecting,setBridgeInspecting]=useState(false);
  const [bundlePath,setBundlePath]=useState("");
  const [pickingBundle,setPickingBundle]=useState(false);
  const [editedCut,setEditedCut]=useState("edited.otio");
  const [cutOrigin,setCutOrigin]=useState<"motionwright"|"kdenlive">("motionwright");
  const [receivedCut,setReceivedCut]=useState("received.otio");
  const [exportDestination,setExportDestination]=useState("");
  const [exportReviewer,setExportReviewer]=useState("");
  const [mediaOwner,setMediaOwner]=useState("");
  const [mediaLicense,setMediaLicense]=useState("");
  const [exportRights,setExportRights]=useState(false);
  const [allowSynthetic,setAllowSynthetic]=useState(false);
  const [exportingBundle,setExportingBundle]=useState(false);
  const [exportAttempted,setExportAttempted]=useState(false);
  const [exportBindings,setExportBindings]=useState<OtioOriginalMediaExportBinding[]>(()=>project.scenes.length
    ?[emptyOtioMediaBinding(project.scenes[0].id)]
    :[]);
  const fileAttempt=useRef(0);
  useLayoutEffect(()=>()=>{fileAttempt.current++;},[]);
  const requireCurrentBridgeSelection=(selectedScope:string,attempt:number)=>{
    if(latest.current!==selectedScope||fileAttempt.current!==attempt){
      throw new OtioBridgePreflightError("The original OTIO selection changed before the bridge started.");
    }
  };
  const inspectedSelections=useRef(new Set<string>());
  const inspectionKey=JSON.stringify([scope,bundlePath.trim(),cutOrigin,
    cutOrigin==="kdenlive"?receivedCut.trim():null,editedCut.trim()]);
  const inspectionAttempted=inspectedSelections.current.has(inspectionKey);
  const [error,setError]=useState<string|null>(null);
  const [status,setStatus]=useState<string|null>(null);
  const [checkingRuntime,setCheckingRuntime]=useState(false);
  const [runtimeCheck,setRuntimeCheck]=useState<{ok:boolean;message:string}|null>(null);
  const [bridgeReadRequest,setBridgeReadRequest]=useState(0);
  const [bridgeRead,setBridgeRead]=useState<{key:string;error:string|null}|null>(null);
  const [retainedBridge,setRetainedBridge]=useState<OtioBridgeUnsettled[]>([]);
  const bridgeNoticeVersion=useRef(0);
  const bridgeReadKey=JSON.stringify([project.id,project.generation,bridgeReadRequest]);
  const currentBridgeRead=bridgeRead?.key===bridgeReadKey?bridgeRead:null;
  const checkingBridgeStatus=desktopMode&&currentBridgeRead===null;
  const bridgeStatusReady=currentBridgeRead!==null&&currentBridgeRead.error===null;
  const pendingBridge=retainedBridge.filter(item=>item.project_id===project.id&&item.generation===project.generation);
  const exportBlocked=pendingBridge.some(item=>item.operation==="export");
  const previewBlocked=pendingBridge.some(item=>item.operation==="preview");
  const retainBridge=(original:OtioBridgeUnsettled)=>{
    bridgeNoticeVersion.current++;
    setRetainedBridge(current=>retainBridgeAttempt(current,original));
  };
  useEffect(()=>{
    if(!checkingBridgeStatus)return;
    let current=true;
    const observedNotice=bridgeNoticeVersion.current;
    // SQLite is the authority for previous attempts when this view opens.
    void readOtioBridgeStatus(project).then(original=>{
      if(!current||latest.current!==scope)return;
      const hasNewNotice=bridgeNoticeVersion.current!==observedNotice;
      setRetainedBridge(existing=>hasNewNotice?existing.reduce(retainBridgeAttempt,original):original);
      setBridgeRead({key:bridgeReadKey,error:null});
      if(bridgeReadRequest>0&&original.length===0&&!hasNewNotice){
        setStatus("There are no unsettled OTIO attempts for this project.");
      }
    },reason=>{
      if(!current||latest.current!==scope)return;
      setBridgeRead({key:bridgeReadKey,error:reason instanceof Error?reason.message:String(reason)});
    });
    return()=>{current=false;};
  },[bridgeReadKey,bridgeReadRequest,checkingBridgeStatus,project,scope]);
  const absolute=otioHasAbsoluteAnchors(project);
  const operationBusy=busy||working||fileLoading||bridgeInspecting||exportingBundle||pickingBundle||checkingRuntime||checkingBridgeStatus;
  useEffect(()=>{
    fileAttempt.current++;
    setSelected(null);setLosses(false);setAnchors(false);
    setStatus(null);setError(null);setWorking(false);setFileLoading(false);
    setBridgeInspecting(false);setPickingBundle(false);
    setExportingBundle(false);
    setExportAttempted(false);setExportRights(false);
  },[scope]);
  const videoAssets=useMemo(()=>project.assets.filter(asset=>
    asset.media_type==="video/mp4"&&/^[0-9a-f]{64}$/.test(asset.content_sha256??"")),[project.assets]);
  useEffect(()=>{
    setExportBindings(previous=>reconcileOtioMediaBindings(project.scenes,videoAssets,previous));
  },[project.scenes,videoAssets]);
  const updateExportBinding=(index:number,change:Partial<OtioOriginalMediaExportBinding>)=>{
    setExportRights(false);
    setExportBindings(previous=>previous.map((binding,position)=>
      position===index?{...binding,...change}:binding));
  };
  const exportOriginalMediaBundle=async()=>{
    if(!desktopMode||operationBusy||!bridgeStatusReady
      ||exportAttempted||exportBlocked||!exportDestination.trim()||!exportReviewer.trim()
      ||!mediaOwner.trim()||!mediaLicense.trim()||!exportRights
      ||!exportBindings.length)return;
    const selectedScope=scope;
    const attempt=++fileAttempt.current;
    setExportingBundle(true);setExportAttempted(true);
    setError(null);setStatus(null);setSelected(null);
    setLosses(false);setAnchors(false);
    try{
      const receipt=await exportPortableOtioMediaBundle(project,{
        destination:exportDestination,reviewer_declaration:exportReviewer,
        media_owner:mediaOwner,media_license:mediaLicense,
        authorized:true,redistributable:true,allow_synthetic:allowSynthetic,
        bindings:exportBindings,
      },()=>requireCurrentBridgeSelection(selectedScope,attempt));
      if(latest.current!==selectedScope||fileAttempt.current!==attempt)return;
      setBundlePath(receipt.path);
      setEditedCut("edited.otio");
      setStatus("Original verified OTIO media bundle exported to "+receipt.path+
        ". Open its timeline.otio in your trusted editor, save the edited cut as edited.otio inside that folder, then choose Preview edited OTIO with verified media. MissingReferences remain unbound. No editor was launched or publication approved.");
    }catch(reason){
      // An unresolved bridge can still affect its project generation after a save.
      if(reason instanceof OtioBridgeUnsettledError){
        retainBridge(reason.original);
      }else if(latest.current===selectedScope&&fileAttempt.current===attempt){
        if(reason instanceof OtioBridgePreflightError){
          setExportAttempted(false);
          setError(reason.message);
        }else{
          setError((reason instanceof Error?reason.message:String(reason))+
            " Check whether the destination already exists before choosing any new export. No automatic retry was made.");
        }
      }
    }finally{
      if(latest.current===selectedScope&&fileAttempt.current===attempt)
        setExportingBundle(false);
    }
  };
  const changeBundlePath=(path:string)=>{
    setBundlePath(path);setRaw("");setSelected(null);
    setLosses(false);setAnchors(false);setError(null);setStatus(null);
  };
  const checkRuntime=async()=>{
    if(!desktopMode||operationBusy)return;
    setCheckingRuntime(true);setRuntimeCheck(null);
    try{
      await checkOtioMediaRuntime();
      setRuntimeCheck({ok:true,message:"Protected Python and ffprobe files passed the runtime check."});
    }catch(reason){
      setRuntimeCheck({ok:false,message:reason instanceof Error?reason.message:String(reason)});
    }finally{
      setCheckingRuntime(false);
    }
  };
  const checkRetainedBridge=()=>{
    if(!desktopMode||operationBusy)return;
    setError(null);setStatus(null);
    setBridgeReadRequest(request=>request+1);
  };
  const changeExportDestination=(path:string)=>{
    setExportDestination(path);setExportAttempted(false);setSelected(null);setStatus(null);setError(null);
  };
  const chooseBundlePath=async(kind:"source"|"destination")=>{
    if(!desktopMode||operationBusy)return;
    const selectedScope=scope;
    const attempt=++fileAttempt.current;
    setPickingBundle(true);
    try{
      const path=kind==="source"
        ? await chooseOtioMediaBundleFolder(project)
        : await chooseBundleExportDestination(project,"otio_media");
      if(latest.current!==selectedScope||fileAttempt.current!==attempt||path===null)return;
      if(kind==="source"&&path!==bundlePath)changeBundlePath(path);
      if(kind==="destination"&&path!==exportDestination)changeExportDestination(path);
    }catch(reason){
      if(latest.current===selectedScope&&fileAttempt.current===attempt)
        setError(reason instanceof Error?reason.message:String(reason));
    }finally{
      if(latest.current===selectedScope&&fileAttempt.current===attempt)setPickingBundle(false);
    }
  };
  const previewOwnerMediaCut=async()=>{
    if(!desktopMode||operationBusy||!bridgeStatusReady
       ||!bundlePath.trim()||!editedCut.trim()
       ||(cutOrigin==="kdenlive"&&!receivedCut.trim())||inspectionAttempted||previewBlocked)return;
    const selectedScope=scope;
    const attempt=++fileAttempt.current;
    setSelected(null);setRaw("");setLosses(false);setAnchors(false);
    inspectedSelections.current.add(inspectionKey);
    setError(null);setStatus(null);setBridgeInspecting(true);
    try{
      const returned=await previewInstalledOtioMediaCut(project,bundlePath,editedCut,
        cutOrigin==="kdenlive"?receivedCut:undefined,()=>requireCurrentBridgeSelection(selectedScope,attempt));
      if(latest.current!==selectedScope||fileAttempt.current!==attempt)return;
      const preview=inspectOtioCutPreview(project,JSON.stringify(returned.preview));
      const inspectedFiles: InspectedCutFiles = {
        edited: {name: editedCut.trim(), sha256: returned.edited_otio_sha256},
        ...(returned.received_otio_sha256 === null ? {} : {
          initial: {name: receivedCut.trim(), sha256: returned.received_otio_sha256},
        }),
      };
      setRaw(JSON.stringify(preview));
      setSelected({scope:selectedScope,preview,inspectedFiles});
      setStatus("The installed bridge verified "+returned.media_refs_verified+
        " original media reference(s) against this saved source. Review the proposed cut and property losses before saving.");
    }catch(reason){
      if(reason instanceof OtioBridgeUnsettledError){
        retainBridge(reason.original);
      }else if(latest.current===selectedScope&&fileAttempt.current===attempt){
        if (reason instanceof OtioBridgePreflightError || reason instanceof OtioPreviewRejectedError) {
          inspectedSelections.current.delete(inspectionKey);
        }
        setError(reason instanceof Error?reason.message:String(reason));
      }
    }finally{
      if(latest.current===selectedScope&&fileAttempt.current===attempt)setBridgeInspecting(false);
    }
  };
  const loadProposalFile=async(file:File)=>{
    if(operationBusy)return;
    const selectedScope=scope;
    const attempt=++fileAttempt.current;
    setRaw("");setSelected(null);setLosses(false);setAnchors(false);
    setError(null);setStatus(null);setFileLoading(true);
    try{
      const result=await readOtioCutProposalFile(project,file);
      if(latest.current!==selectedScope||fileAttempt.current!==attempt)return;
      setRaw(result.text);
      setSelected({scope:selectedScope,preview:result.preview});
      setStatus("Loaded "+file.name+" as a bounded review proposal. Confirm losses and the requested cut before committing. No source media, editor or effect was imported.");
    }catch(reason){
      if(latest.current===selectedScope&&fileAttempt.current===attempt)
        setError(reason instanceof Error?reason.message:String(reason));
    }finally{
      if(latest.current===selectedScope&&fileAttempt.current===attempt)setFileLoading(false);
    }
  };
  const inspect=()=>{
    if(operationBusy)return;
    fileAttempt.current++;
    const inspectedFiles=selected?.scope===scope && raw===JSON.stringify(selected.preview)
      ? selected.inspectedFiles : undefined;
    setError(null);setStatus(null);setSelected(null);
    try {
      const preview=inspectOtioCutPreview(project,raw);
      setSelected({scope,preview,inspectedFiles});
      setLosses(false);setAnchors(false);
    }catch(reason){setError(reason instanceof Error?reason.message:String(reason));}
  };
  const current=selected?.scope===scope;
  const reviewerText = reviewer.trim();
  const rationaleText = rationale.trim();
  const reviewTextError = otioOwnerReviewTextError(reviewerText, rationaleText);
  const reviewTextErrorId = useId();
  const approved=!!(current&&losses&&(!absolute||anchors)&&
    reviewerText&&rationaleText&&!reviewTextError&&desktopMode&&!operationBusy);
  const apply=async()=>{
    if(!approved || !selected || latest.current!==scope)return;
    if(!desktopMode){setError("The browser demo cannot commit external cut proposals.");return;}
    setWorking(true);setError(null);setStatus(null);setConfirmedCut(null);
    const review:OtioOwnerCutReview={
      preview:selected.preview,reviewer_declaration:reviewerText,rationale:rationaleText,
      acknowledges_property_losses:true,
      acknowledges_absolute_audio_marker_positions:anchors,
      confirms_single_revision_change:true,
    };
    try{
      const saved = await commit({type:"apply_otio_owner_cut_review",review});
      const savedScope = [saved.id, saved.generation, saved.revision].join(":");
      if (latest.current === scope || latest.current === savedScope) {
        setConfirmedCut({ scope: savedScope, revision: saved.revision });
        setSelected(null);
        setRaw("");
      }
    }catch(reason){
      if(latest.current===scope)setError(reason instanceof Error?reason.message:String(reason));
    }finally{
      if(latest.current===scope)setWorking(false);
    }
  };
  const names=new Map(project.scenes.map(scene=>[scene.id,scene.name]));
  return <section className="portable-project otio-cut-review" aria-label="OTIO owner cut review">
    <header className="portable-heading">
      <div>
        <strong><ArrowRightLeft size={16} aria-hidden="true"/> OTIO cut review</strong>
        <span>Accept an exact cut proposal without losing native objects or media provenance.</span>
      </div>
      <span className="status-pill">OWNER REVIEW REQUIRED</span>
    </header>
    <div className="portable-operation">
    {desktopMode&&<>
      <button type="button" className="button" disabled={operationBusy}
        onClick={()=>void checkRuntime()}>
        {checkingRuntime?"Checking OTIO runtime files…":"Check OTIO runtime files"}
      </button>
      <button type="button" className="button" disabled={operationBusy}
        onClick={checkRetainedBridge}>
        {checkingBridgeStatus?"Reading retained OTIO attempts…":"Read retained OTIO attempts"}
      </button>
      {currentBridgeRead?.error&&<p role="alert" className="portable-error">{currentBridgeRead.error}</p>}
      {pendingBridge.map(item=><p key={item.attempt_id} role="alert" className="portable-error">
        {item.operation==="preview"?"OTIO preview":"OTIO export"} is paused. The original process closure is unconfirmed.
        {" "}Attempt <code>{item.attempt_id}</code> from saved r{item.revision}.
        {" "}Its diagnostic folder is <code>{item.workspace_name}</code> in the original working location.
      </p>)}
      {runtimeCheck&&(runtimeCheck.ok
        ? <p role="status">{runtimeCheck.message}</p>
        : <p role="alert" className="portable-error">{runtimeCheck.message}</p>)}
    </>}
    <details className="portable-operation">
      <summary>Create the original media-bound OTIO bundle</summary>
      <p className="portable-runtime-note">
        Start with saved Motionwright MP4 assets and the same original files you own.
        Export creates a new folder containing a source-bound OTIO timeline, original
        media, provenance and property losses. Rights are your declarations, not
        independent authorization; no NLE or publication is launched.
      </p>
      <div className="otio-bundle-folder">
        <label>
          <span className="field-label">New OTIO media bundle destination</span>
          <input aria-label="New OTIO media bundle destination" value={exportDestination}
            maxLength={1800} autoComplete="off" spellCheck={false}
            placeholder="Absolute path to a new export folder"
            disabled={operationBusy}
            onChange={event=>{fileAttempt.current++;changeExportDestination(event.target.value);}}/>
        </label>
        {desktopMode&&<button type="button" className="button" disabled={operationBusy}
          onClick={()=>void chooseBundlePath("destination")}>Choose OTIO export destination</button>}
      </div>
      <label>
        <span className="field-label">Original source reviewer declaration</span>
        <input aria-label="Original OTIO source reviewer" maxLength={200}
          value={exportReviewer} disabled={busy||exportingBundle||bridgeInspecting}
          onChange={event=>setExportReviewer(event.target.value)}/>
      </label>
      <label>
        <span className="field-label">Original media rights holder</span>
        <input aria-label="Original OTIO media owner" maxLength={250}
          value={mediaOwner} disabled={busy||exportingBundle||bridgeInspecting}
          onChange={event=>setMediaOwner(event.target.value)}/>
      </label>
      <label>
        <span className="field-label">Original media license</span>
        <input aria-label="Original OTIO media license" maxLength={250}
          value={mediaLicense} disabled={busy||exportingBundle||bridgeInspecting}
          onChange={event=>setMediaLicense(event.target.value)}/>
      </label>
      {exportBindings.map((binding,index)=><fieldset key={index} className="portable-operation">
        <legend>Original source media mapping {index+1}</legend>
        <label>
          <span className="field-label">Source scene</span>
          <select aria-label={"Original OTIO source scene "+(index+1)}
            value={binding.scene_id} disabled={busy||exportingBundle||bridgeInspecting}
            onChange={event=>updateExportBinding(index,{scene_id:event.target.value})}>
            <option value="">Choose saved scene</option>
            {project.scenes.map(scene=><option key={scene.id} value={scene.id}>{scene.name}</option>)}
          </select>
        </label>
        <label>
          <span className="field-label">Saved original video asset</span>
          <select aria-label={"Original OTIO video asset "+(index+1)}
            value={binding.asset_id} disabled={busy||exportingBundle||bridgeInspecting}
            onChange={event=>updateExportBinding(index,{asset_id:event.target.value})}>
            <option value="">Choose saved MP4 asset</option>
            {videoAssets.map(asset=><option key={asset.id} value={asset.id}>{asset.name}</option>)}
          </select>
        </label>
        <label>
          <span className="field-label">Original media source</span>
          <select aria-label={"Original OTIO media source "+(index+1)}
            value={binding.source_kind ?? "owner_file"} disabled={busy||exportingBundle||bridgeInspecting}
            onChange={event=>updateExportBinding(index,event.target.value==="project_cas"
              ? {source_kind:"project_cas",source_path:undefined}
              : {source_kind:"owner_file",source_path:""})}>
            <option value="project_cas">Saved Project original (CAS)</option>
            <option value="owner_file">External original file (verify exact hash)</option>
          </select>
        </label>
        {binding.source_kind==="project_cas"
          ? <p className="portable-runtime-note">Uses the immutable imported MP4 bytes in this saved Project. A missing or changed source blocks export; it does not fall back to an external file.</p>
          : <label>
            <span className="field-label">Original MP4 file matching the saved asset hash</span>
            <input aria-label={"Original OTIO MP4 file path "+(index+1)}
              value={binding.source_path??""} maxLength={1800} spellCheck={false}
              autoComplete="off" disabled={busy||exportingBundle||bridgeInspecting}
              placeholder="Absolute path to the original MP4 bytes"
              onChange={event=>updateExportBinding(index,{source_path:event.target.value})}/>
          </label>}
        <label>
          <span className="field-label">Original source start frame</span>
          <input aria-label={"Original OTIO source start frame "+(index+1)}
            type="number" min={0} max={216000} step={1}
            value={binding.source_start_frame} disabled={busy||exportingBundle||bridgeInspecting}
            onChange={event=>updateExportBinding(index,{
              source_start_frame:Number(event.target.value),
            })}/>
        </label>
        {exportBindings.length>1&&<button type="button" className="button"
          disabled={busy||exportingBundle||bridgeInspecting}
          onClick={()=>{setExportRights(false);setExportBindings(current=>current.filter((_,position)=>position!==index));}}>
          Remove media mapping
        </button>}
      </fieldset>)}
      {exportBindings.length<Math.min(32,project.scenes.length)&&<button type="button"
        className="button" disabled={busy||exportingBundle||bridgeInspecting}
        onClick={()=>{
          const next=project.scenes.find(scene=>!exportBindings.some(binding=>binding.scene_id===scene.id));
          if(next){
            setExportRights(false);
            setExportBindings(current=>[...current,emptyOtioMediaBinding(next.id)]);
          }
        }}>Bind another original scene</button>}
      <label className="otio-cut-check">
        <input type="checkbox" checked={exportRights}
          disabled={busy||exportingBundle||bridgeInspecting}
          onChange={event=>setExportRights(event.target.checked)}/>
        I confirm I have permission to use, copy and redistribute each selected
        original MP4 in this local portable editorial bundle.
      </label>
      <label className="otio-cut-check">
        <input type="checkbox" checked={allowSynthetic}
          disabled={busy||exportingBundle||bridgeInspecting}
          onChange={event=>setAllowSynthetic(event.target.checked)}/>
        Explicitly permit synthetic or test-origin video inputs.
      </label>
      <button type="button" className="button button-primary"
        disabled={!desktopMode||operationBusy||!bridgeStatusReady||exportAttempted||exportBlocked||!exportRights
          ||!exportDestination.trim()||!exportReviewer.trim()
          ||!mediaOwner.trim()||!mediaLicense.trim()||videoAssets.length===0
          ||exportBindings.length===0||exportBindings.some(binding=>
            !project.scenes.some(scene=>scene.id===binding.scene_id)
            ||!videoAssets.some(asset=>asset.id===binding.asset_id)
            ||(binding.source_kind==="project_cas" ? binding.source_path!==undefined : !binding.source_path?.trim()))}
        onClick={()=>void exportOriginalMediaBundle()}>
        {exportingBundle?"Verifying and exporting original media…":"Export original media-bound OTIO bundle"}
      </button>
      {exportAttempted&&!exportingBundle&&<p className="portable-runtime-note">
        This destination has already had one export attempt. Inspect the folder before
        choosing a new destination; this operation is never retried automatically.
      </p>}
    </details>
      <div className="portable-operation-copy">
        <strong>Review an edited OTIO cut against its original media</strong>
        <span>
          Choose the complete original portable media bundle containing its first-party manifest,
          source-project.json and original media, plus the edited .otio file inside that folder.
          Motionwright verifies source identity and media through the embedded bridge; missing
          protected Python or ffprobe runtimes refuse inspection. Nothing is saved by Preview.
        </span>
      </div>
      <div className="otio-bundle-folder">
        <label>
          <span className="field-label">Original portable OTIO media bundle folder</span>
          <input type="text" aria-label="Original OTIO media bundle folder"
            value={bundlePath} maxLength={1800} autoComplete="off" spellCheck={false}
            placeholder="Absolute path to the first-party exported media bundle"
            disabled={operationBusy}
            onChange={event=>{fileAttempt.current++;changeBundlePath(event.target.value);}}/>
        </label>
        {desktopMode&&<button type="button" className="button" disabled={operationBusy}
          onClick={()=>void chooseBundlePath("source")}>
          Choose OTIO bundle folder
        </button>}
      </div>
      <label>
        <span className="field-label">How the cut was exported</span>
        <select aria-label="OTIO cut origin" value={cutOrigin}
          disabled={operationBusy}
          onChange={event=>{
            fileAttempt.current++;
            setCutOrigin(event.target.value==="kdenlive"?"kdenlive":"motionwright");
            setRaw("");setSelected(null);setLosses(false);setAnchors(false);
            setError(null);setStatus(null);
          }}>
          <option value="motionwright">OTIO preserving Motionwright metadata</option>
          <option value="kdenlive">Original and edited Kdenlive OTIO exports</option>
        </select>
      </label>
      {cutOrigin==="kdenlive"&&<>
        <p className="portable-runtime-note">
          After importing timeline.otio in Kdenlive, export the unchanged cut as received.otio.
          Then edit and export edited.otio. Keep both exports and all original media in this
          bundle. Every scene needs its original media; additional tracks, effects, changed
          in-points and missing sources are refused. Review supports scene order and end trims.
        </p>
        <label>
          <span className="field-label">Initial Kdenlive OTIO export before editing</span>
          <input type="text" aria-label="Initial Kdenlive OTIO filename in bundle"
            value={receivedCut} maxLength={160} autoComplete="off" spellCheck={false}
            placeholder="received.otio"
            disabled={operationBusy}
            onChange={event=>{
              fileAttempt.current++;setReceivedCut(event.target.value);setRaw("");setSelected(null);
              setLosses(false);setAnchors(false);setError(null);setStatus(null);
            }}/>
        </label>
      </>}
      <label>
        <span className="field-label">Edited OTIO file inside that bundle</span>
        <input type="text" aria-label="Edited OTIO filename in bundle" value={editedCut}
          maxLength={160} autoComplete="off" spellCheck={false}
          placeholder="edited.otio" disabled={operationBusy}
          onChange={event=>{
            fileAttempt.current++;setEditedCut(event.target.value);setRaw("");setSelected(null);
            setLosses(false);setAnchors(false);setError(null);setStatus(null);
          }}/>
      </label>
      <button type="button" className="button"
        disabled={!desktopMode||operationBusy||!bridgeStatusReady
          ||!bundlePath.trim()||!editedCut.trim()
          ||(cutOrigin==="kdenlive"&&!receivedCut.trim())||inspectionAttempted||previewBlocked}
        onClick={()=>void previewOwnerMediaCut()}>
        <FileCheck2 size={14} aria-hidden="true"/>
        {bridgeInspecting?"Verifying original OTIO media…":"Preview edited OTIO with verified media"}
      </button>
      {inspectionAttempted&&!bridgeInspecting&&<p className="portable-runtime-note">
        This source selection has already had one inspection attempt and will not be dispatched
        again. Check its original outcome before selecting a different cut for a new inspection.
      </p>}
      <div className="portable-operation-copy">
        <strong>Review an existing bridge proposal</strong>
        <span>Select its bounded <code>motionwright.otio-edit-preview/1</code> JSON file
          or paste it below. A pasted declaration cannot authenticate the external media
          independently; both paths still require the owner's explicit review and Save.</span>
      </div>
      <label>
        <span className="field-label">Select the generated OTIO bridge proposal</span>
        <input type="file" accept=".json,application/json"
          aria-label="OTIO bridge proposal JSON file"
          disabled={operationBusy}
          onChange={event=>{
            const file=event.currentTarget.files?.[0];
            event.currentTarget.value="";
            if(file)void loadProposalFile(file);
          }}/>
      </label>
      <label>
        <span className="field-label">Source-bound OTIO preview JSON (manual alternative)</span>
        <textarea aria-label="OTIO imported cut preview JSON" rows={5} spellCheck={false}
          className="mono" value={raw} maxLength={128_000}
          placeholder='{"schema":"motionwright.otio-edit-preview/1", ...}'
          disabled={operationBusy} onChange={event=>{
            fileAttempt.current++;
            setRaw(event.target.value);setSelected(null);
            setLosses(false);setAnchors(false);setError(null);setStatus(null);
          }}/>
      </label>
      <button type="button" className="button" disabled={!raw.trim()||operationBusy}
        onClick={inspect}><FileCheck2 size={14} aria-hidden="true"/> {fileLoading?"Reading original proposal…":"Review bounded changes"}</button>
    </div>
    {!desktopMode&&<p className="portable-runtime-note" role="status">
      Browser demo: proposals can be inspected, never committed.
    </p>}
    {current&&selected&&<section aria-label="OTIO proposed revision" className="portable-plan">
      <div className="portable-operation-copy">
        <strong>Proposed single revision · {selected.preview.native_change_proposals.length} edit(s)</strong>
        <span>Source r{selected.preview.expected_project_revision} · {selected.preview.source_project_sha256.slice(0,14)}… ·
          {selected.preview.media_refs_verified} bridge-declared verified source(s) and
          {selected.preview.missing_references_retained} missing reference(s). Media bytes are not imported here.
        </span>
      </div>
      {selected.inspectedFiles&&<dl className="otio-cut-source-files" aria-label="Inspected OTIO source files">
        <dt>Source project file SHA-256</dt>
        <dd><code>{selected.preview.source_project_sha256}</code></dd>
        {selected.inspectedFiles.initial&&<>
          <dt>Initial Kdenlive export · {selected.inspectedFiles.initial.name} · SHA-256</dt>
          <dd><code>{selected.inspectedFiles.initial.sha256}</code></dd>
        </>}
        <dt>Edited OTIO export · {selected.inspectedFiles.edited.name} · SHA-256</dt>
        <dd><code>{selected.inspectedFiles.edited.sha256}</code></dd>
      </dl>}
      <ol className="otio-cut-order" aria-label="Proposed final scene order">
        {selected.preview.proposed_scene_order.map((id,index)=><li key={id}>
          <span className="mono">{String(index+1).padStart(2,"0")}</span>
          <span>{names.get(id)??"Unknown original scene"}</span>
          <span className="field-label">was {project.scenes.findIndex(scene=>scene.id===id)+1}</span>
        </li>)}
      </ol>
      <ul aria-label="Exact supported OTIO edits" className="otio-cut-edits">
        {selected.preview.native_change_proposals.map((operation,index)=><li key={index}>
          {operation.type==="move_scene"
            ? `Move ${names.get(operation.scene_id)} to position ${operation.to_index+1}`
            : `End-trim ${names.get(operation.scene_id)} to ${operation.duration.num}/${operation.duration.den} seconds`}
        </li>)}
      </ul>
      <details open>
        <summary>Property losses and unsupported NLE features · {selected.preview.property_fidelity.length} classifications</summary>
        <ul className="otio-cut-losses">{selected.preview.loss_report.map((description,index)=><li key={index}>{description}</li>)}</ul>
        <p className="portable-runtime-note"><ShieldAlert size={14} aria-hidden="true"/>
          Native camera, typography, audio, captions, locks, source in-points, renderer effects,
          external identity and publishing rights are not copied from OTIO.</p>
      </details>
      <div className="otio-cut-approval" aria-label="Explicit owner cut approval">
        <label><span className="field-label">Reviewer's declared identity (not independently authenticated)</span>
          <input aria-label="OTIO reviewer declaration" value={reviewer} maxLength={160}
            aria-describedby={reviewTextError ? reviewTextErrorId : undefined}
            disabled={busy||working} onChange={event=>setReviewer(event.target.value)}/></label>
        <label><span className="field-label">Reason for accepting exactly these changes</span>
          <textarea aria-label="OTIO review rationale" rows={2} value={rationale} maxLength={1600}
            aria-describedby={reviewTextError ? reviewTextErrorId : undefined}
            disabled={busy||working} onChange={event=>setRationale(event.target.value)}/></label>
        {reviewTextError && <p id={reviewTextErrorId} role="status">{reviewTextError}</p>}
        <label className="otio-cut-check">
          <input type="checkbox" checked={losses} disabled={busy||working}
            onChange={event=>setLosses(event.target.checked)}/>
          I reviewed and accept the listed property losses. No external media, effects or permissions are imported.
        </label>
        {absolute&&<label className="otio-cut-check">
          <input type="checkbox" checked={anchors} disabled={busy||working}
            onChange={event=>setAnchors(event.target.checked)}/>
          I acknowledge existing audio, transcript or marker timestamps remain absolute and may need manual reconforming.
        </label>}
        <div className="portable-actions">
          <button className="button button-primary" type="button" disabled={!approved}
            onClick={()=>void apply()}>{working?"Committing…":"Commit reviewed OTIO cut · one revision"}</button>
          <button className="button" type="button" disabled={busy||working}
            onClick={()=>{setSelected(null);setLosses(false);setAnchors(false);}}>Discard proposal</button>
        </div>
      </div>
    </section>}
    {error&&<p className="portable-error" role="alert">{error}</p>}
    {confirmedCut?.scope === scope &&
      <p role="status">Reviewed cut committed in saved revision r{confirmedCut.revision}.</p>}
    {status&&<p role="status">{status}</p>}
  </section>;
}
