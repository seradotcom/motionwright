import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowRightLeft, FileCheck2 } from "./studioIcons";
import { revealDeliverySection } from "./deliveryNavigation";
import { sameProjectRevision } from "./projectMutation";
import type { Change, Project, RationalTime } from "./types";
import {
  checkOtioMediaRuntime, chooseBundleExportDestination, chooseOtioMediaBundleFolder, exportPortableOtioMediaBundle,
  OtioBridgePreflightError, OtioBridgeUnsettledError, previewInstalledOtioMediaCut, readOtioBridgeStatus,
  type OtioBridgeUnsettled, type OtioOriginalMediaExportBinding,
} from "./api";
import {
  emptyOtioMediaBinding, inspectOtioCutPreview, readOtioCutProposalFile,
  otioHasAbsoluteAnchors, reconcileOtioMediaBindings,
  type OtioEditPreview, type OtioOwnerCutReview,
} from "./otioCutReview";
import { Button, DisclosureChevron } from "./ui";

type ProposalOrigin = "json" | "file" | "bundle";
type BridgeReadState = "reading" | "ready" | "unavailable";

const bridgeStatusCopy = {
  reading: "Checking saved OTIO attempts…",
  ready: "Saved OTIO attempts checked.",
  unavailable: "Saved OTIO attempts could not be checked.",
  refresh: "Read retained OTIO attempts",
  blocked: "A saved OTIO attempt needs review.",
  previewPaused: "OTIO preview is paused",
  exportPaused: "OTIO export is paused",
  closure: "The original process closure is unconfirmed.",
  revision: "Saved revision",
  details: "Attempt details",
  ownerReview: "Owner review required",
  motionwrightCut: "Motionwright metadata",
  kdenliveCut: "Kdenlive cut pair",
  attemptId: "Attempt ID",
  diagnosticFolder: "Diagnostic folder",
} as const;

const discardedMessage = "Proposal discarded.";
const exactDuration = ({num,den}:RationalTime) => den==="1" ? num+" s" : num+"/"+den+" s";

/** A review station inside the existing Deliver work surface, not an NLE or
 * an external-file executor. A source-verified Python bridge precedes it. */
export default function OtioCutReviewWorkbench({
  project, commit, busy, desktopMode,
}:{
  project:Project;commit:(change:Change)=>Promise<Project>;
  busy:boolean;desktopMode:boolean;
}){
  const branchScope=JSON.stringify([project.id,project.generation,project.active_branch]);
  const scope=JSON.stringify([branchScope,project.revision]);
  const latest=useRef(scope);latest.current=scope;
  const [raw,setRaw]=useState("");
  const [selected,setSelected]=useState<{scope:string;preview:OtioEditPreview;origin:ProposalOrigin}|null>(null);
  const [committedCut,setCommittedCut]=useState<{branchScope:string;revision:number}|null>(null);
  const proposalHeading=useRef<HTMLHeadingElement>(null);
  const commitReceipt=useRef<HTMLParagraphElement>(null);
  const jsonTrigger=useRef<HTMLButtonElement>(null);
  const proposalFile=useRef<HTMLInputElement>(null);
  const bundleFilename=useRef<HTMLInputElement>(null);
  const [discarded,setDiscarded]=useState<{scope:string;origin:ProposalOrigin}|null>(null);
  const [reviewer,setReviewer]=useState("");
  useEffect(()=>setReviewer(""),[branchScope]);
  const [rationale,setRationale]=useState("");
  const [losses,setLosses]=useState(false);
  const [anchors,setAnchors]=useState(false);
  const resetApproval=useCallback(()=>{
    setRationale("");setLosses(false);setAnchors(false);setDiscarded(null);
  },[]);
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
  const inspectedSelections=useRef(new Set<string>());
  const inspectionKey=JSON.stringify([scope,bundlePath.trim(),cutOrigin,
    cutOrigin==="kdenlive"?receivedCut.trim():null,editedCut.trim()]);
  const inspectionAttempted=inspectedSelections.current.has(inspectionKey);
  const [error,setError]=useState<string|null>(null);
  const [status,setStatus]=useState<string|null>(null);
  const [checkingRuntime,setCheckingRuntime]=useState(false);
  const [runtimeCheck,setRuntimeCheck]=useState<{ok:boolean;message:string}|null>(null);
  const bridgeReadSerial=useRef(0);
  const bridgeLauncher=useRef<HTMLButtonElement|null>(null);
  const bridgeNotice=useRef<HTMLDivElement>(null);
  const bridgeRefresh=useRef<HTMLButtonElement>(null);
  const [bridgeRead,setBridgeRead]=useState<{scope:string;state:BridgeReadState}|null>(null);
  const bridgeState=bridgeRead?.scope===scope?bridgeRead.state:"reading";
  const [retainedBridge,setRetainedBridge]=useState<OtioBridgeUnsettled[]>([]);
  const pendingBridge=retainedBridge.filter(item=>item.project_id===project.id&&item.generation===project.generation);
  const exportBlocked=pendingBridge.some(item=>item.operation==="export");
  const previewBlocked=pendingBridge.some(item=>item.operation==="preview");
  const retainBridge=(original:OtioBridgeUnsettled,launcher:HTMLButtonElement)=>{
    if(document.activeElement===launcher)bridgeLauncher.current=launcher;
    setRetainedBridge(current=>[...current.filter(item=>item.project_id===original.project_id
      &&item.generation===original.generation&&item.operation!==original.operation),original]);
  };
  const readBridge=useCallback(async()=>{
    const serial=++bridgeReadSerial.current;
    const current=()=>bridgeReadSerial.current===serial&&latest.current===scope;
    setBridgeRead({scope,state:"reading"});
    try{
      const attempts=await readOtioBridgeStatus(project);
      if(!current())return null;
      setRetainedBridge(attempts);
      setBridgeRead({scope,state:"ready"});
      return attempts;
    }catch{
      if(current())setBridgeRead({scope,state:"unavailable"});
      return null;
    }
  },[project,scope]);
  useEffect(()=>{
    if(!desktopMode)return;
    void readBridge();
    return()=>{bridgeReadSerial.current++};
  },[desktopMode,readBridge]);
  useLayoutEffect(()=>{
    const launcher=bridgeLauncher.current;
    if(!launcher||exportingBundle||bridgeInspecting||bridgeState==="reading")return;
    bridgeLauncher.current=null;
    if(document.activeElement!==launcher&&document.activeElement!==document.body)return;
    if(bridgeNotice.current&&bridgeRefresh.current)revealDeliverySection(bridgeNotice.current,bridgeRefresh.current);
  },[bridgeState,exportingBundle,bridgeInspecting]);
  const checkBridgeBeforeOperation=async(operation:OtioBridgeUnsettled["operation"],attempt:number,launcher:HTMLButtonElement)=>{
    const saved=await readBridge();
    if(latest.current!==scope||fileAttempt.current!==attempt)return false;
    if(saved&&!saved.some(item=>item.operation===operation))return true;
    if(document.activeElement===launcher)bridgeLauncher.current=launcher;
    return false;
  };
  const absolute=otioHasAbsoluteAnchors(project);
  const operationBusy=busy||working||fileLoading||bridgeInspecting||exportingBundle||pickingBundle||checkingRuntime;
  useEffect(()=>{
    fileAttempt.current++;
    setSelected(null);resetApproval();
    setStatus(null);setError(null);setWorking(false);setFileLoading(false);
    setBridgeInspecting(false);setPickingBundle(false);bridgeLauncher.current=null;
    setExportingBundle(false);
    setExportAttempted(false);setExportRights(false);
  },[scope,resetApproval]);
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
  const exportOriginalMediaBundle=async(launcher:HTMLButtonElement)=>{
    if(!desktopMode||operationBusy||bridgeState!=="ready"
      ||exportAttempted||exportBlocked||!exportDestination.trim()||!exportReviewer.trim()
      ||!mediaOwner.trim()||!mediaLicense.trim()||!exportRights
      ||!exportBindings.length)return;
    const selectedScope=scope;
    const attempt=++fileAttempt.current;
    setExportingBundle(true);
    setError(null);setStatus(null);
    try{
      if(!(await checkBridgeBeforeOperation("export",attempt,launcher)))return;
      setExportAttempted(true);setSelected(null);resetApproval();
      const receipt=await exportPortableOtioMediaBundle(project,{
        destination:exportDestination,reviewer_declaration:exportReviewer,
        media_owner:mediaOwner,media_license:mediaLicense,
        authorized:true,redistributable:true,allow_synthetic:allowSynthetic,
        bindings:exportBindings,
      });
      if(latest.current!==selectedScope||fileAttempt.current!==attempt)return;
      setBundlePath(receipt.path);
      setEditedCut("edited.otio");
      setStatus("Original verified OTIO media bundle exported to "+receipt.path+
        ". Open its timeline.otio in your trusted editor, save the edited cut as edited.otio inside that folder, then choose Preview edited OTIO with verified media. MissingReferences remain unbound. No editor was launched or publication approved.");
    }catch(reason){
      if(latest.current===selectedScope&&fileAttempt.current===attempt){
        if(reason instanceof OtioBridgeUnsettledError){
          retainBridge(reason.original,launcher);
        }else if(reason instanceof OtioBridgePreflightError){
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
    resetApproval();setError(null);setStatus(null);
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
    if(!desktopMode||operationBusy||bridgeState==="reading")return;
    void readBridge();
  };
  const changeExportDestination=(path:string)=>{
    setExportDestination(path);setExportAttempted(false);setSelected(null);
    resetApproval();setStatus(null);setError(null);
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
  const previewOwnerMediaCut=async(launcher:HTMLButtonElement)=>{
    if(!desktopMode||operationBusy||bridgeState!=="ready"
       ||!bundlePath.trim()||!editedCut.trim()
       ||(cutOrigin==="kdenlive"&&!receivedCut.trim())||inspectionAttempted||previewBlocked)return;
    const selectedScope=scope;
    const attempt=++fileAttempt.current;
    setError(null);setStatus(null);setBridgeInspecting(true);
    try{
      if(!(await checkBridgeBeforeOperation("preview",attempt,launcher)))return;
      setSelected(null);setRaw("");resetApproval();
      inspectedSelections.current.add(inspectionKey);
      const returned=await previewInstalledOtioMediaCut(project,bundlePath,editedCut,
        cutOrigin==="kdenlive"?receivedCut:undefined);
      if(latest.current!==selectedScope||fileAttempt.current!==attempt)return;
      const preview=inspectOtioCutPreview(project,JSON.stringify(returned.preview));
      setRaw(JSON.stringify(preview));
      setCommittedCut(null);
      setSelected({scope:selectedScope,preview,origin:"bundle"});
      setStatus("The installed bridge verified "+returned.media_refs_verified+
        " original media reference(s) against this saved source. Review the proposed cut and every property loss before your one explicit Save. No media or editor was imported."+
        (returned.input_profile==="kdenlive-otio-pair"
          ?" The initial and edited Kdenlive file hashes are retained in this review; editor execution and visual approval remain unverified.":""));
    }catch(reason){
      if(latest.current===selectedScope&&fileAttempt.current===attempt){
        if(reason instanceof OtioBridgePreflightError)inspectedSelections.current.delete(inspectionKey);
        if(reason instanceof OtioBridgeUnsettledError)retainBridge(reason.original,launcher);
        else setError(reason instanceof Error?reason.message:String(reason));
      }
    }finally{
      if(latest.current===selectedScope&&fileAttempt.current===attempt)setBridgeInspecting(false);
    }
  };
  const loadProposalFile=async(file:File)=>{
    if(operationBusy)return;
    const selectedScope=scope;
    const attempt=++fileAttempt.current;
    setRaw("");setSelected(null);resetApproval();
    setError(null);setStatus(null);setFileLoading(true);
    try{
      const result=await readOtioCutProposalFile(project,file);
      if(latest.current!==selectedScope||fileAttempt.current!==attempt)return;
      setRaw(result.text);
      setCommittedCut(null);
      setSelected({scope:selectedScope,preview:result.preview,origin:"file"});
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
    setError(null);setStatus(null);setSelected(null);
    resetApproval();
    try {
      const preview=inspectOtioCutPreview(project,raw);
      setCommittedCut(null);
      setSelected({scope,preview,origin:"json"});
    }catch(reason){setError(reason instanceof Error?reason.message:String(reason));}
  };
  const current=selected?.scope===scope;
  const cutSaved=committedCut?.branchScope===branchScope&&committedCut.revision===project.revision;
  useLayoutEffect(()=>{
    const target=current?proposalHeading.current:cutSaved?commitReceipt.current:null;
    if(target)revealDeliverySection(target);
    if(discarded?.scope!==scope)return;
    const source=discarded.origin==="json"?jsonTrigger.current
      :discarded.origin==="file"?proposalFile.current:bundleFilename.current;
    if(source)revealDeliverySection(source);
  },[current,selected,cutSaved,discarded,scope]);
  const discard=()=>{
    if(!selected||!current||operationBusy)return;
    setSelected(null);
    resetApproval();
    setDiscarded({scope,origin:selected.origin});
    setError(null);
    setStatus(null);
  };
  const approved=!!(current&&losses&&(!absolute||anchors)&&
    reviewer.trim()&&rationale.trim()&&desktopMode&&!operationBusy);
  const apply=async()=>{
    if(!approved || !selected || latest.current!==scope)return;
    if(!desktopMode){setError("The browser demo cannot commit external cut proposals.");return;}
    setWorking(true);setError(null);setStatus(null);
    const review:OtioOwnerCutReview={
      preview:selected.preview,reviewer_declaration:reviewer.trim(),rationale:rationale.trim(),
      acknowledges_property_losses:true,
      acknowledges_absolute_audio_marker_positions:anchors,
      confirms_single_revision_change:true,
    };
    try{
      const saved=await commit({type:"apply_otio_owner_cut_review",review});
      if(!sameProjectRevision(saved,{
        id:project.id,generation:project.generation,active_branch:project.active_branch,revision:project.revision+1,
      }))throw new Error("The cut save returned a different revision. Read the project journal before using this proposal again.");
      setCommittedCut({branchScope,revision:saved.revision});
      if(latest.current===scope){setSelected(null);resetApproval();}
    }catch(reason){
      if(latest.current===scope)setError(reason instanceof Error?reason.message:String(reason));
    }finally{
      if(latest.current===scope)setWorking(false);
    }
  };
  const originalScenes=new Map(project.scenes.map((scene,index)=>[scene.id,{scene,index}]));
  return <section id="delivery-otio-cut-review" className="portable-project otio-cut-review" tabIndex={-1} aria-label="OTIO owner cut review">
    <header className="portable-heading">
      <div>
        <h2><ArrowRightLeft size={16} aria-hidden="true"/> OTIO cut review</h2>
        <span>Accept an exact cut proposal without losing native objects or media provenance.</span>
      </div>
      <span className="status-pill">{bridgeStatusCopy.ownerReview}</span>
    </header>
    <div className="portable-operation">
    {desktopMode&&<>
      <Button className="button" disabled={operationBusy}
        onClick={()=>void checkRuntime()}>
        {checkingRuntime?"Checking OTIO runtime files…":"Check OTIO runtime files"}
      </Button>
      <div ref={bridgeNotice} className="otio-bridge-status">
        <p id="otio-bridge-readiness" role="status" className={bridgeState==="ready"&&pendingBridge.length?"sr-only":undefined}>
          {bridgeStatusCopy[bridgeState==="ready"&&pendingBridge.length?"blocked":bridgeState]}
        </p>
        {pendingBridge.map(item=><div key={item.attempt_id} role="alert" className="otio-bridge-attempt">
          <strong id={"otio-paused-"+item.operation}>
            {bridgeStatusCopy[item.operation==="preview"?"previewPaused":"exportPaused"]}
          </strong>
          <p>{bridgeStatusCopy.closure}</p>
          <p>{bridgeStatusCopy.revision} r{item.revision}</p>
          <details className="otio-bridge-details">
            <summary><DisclosureChevron />{bridgeStatusCopy.details}</summary>
            <dl>
              <div><dt>{bridgeStatusCopy.attemptId}</dt><dd><code>{item.attempt_id}</code></dd></div>
              <div><dt>{bridgeStatusCopy.diagnosticFolder}</dt><dd><code>{item.workspace_name}</code></dd></div>
            </dl>
          </details>
        </div>)}
        <Button ref={bridgeRefresh} className="button" disabled={operationBusy}
          aria-disabled={bridgeState==="reading"} aria-busy={bridgeState==="reading"}
          onClick={checkRetainedBridge}>
          {bridgeStatusCopy.refresh}
        </Button>
      </div>
      {runtimeCheck&&(runtimeCheck.ok
        ? <p role="status">{runtimeCheck.message}</p>
        : <p role="alert" className="portable-error">{runtimeCheck.message}</p>)}
    </>}
    <details className="portable-operation">
      <summary><DisclosureChevron />Create the original media-bound OTIO bundle</summary>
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
        {desktopMode&&<Button className="button" disabled={operationBusy}
          onClick={()=>void chooseBundlePath("destination")}>Choose OTIO export destination</Button>}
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
        {exportBindings.length>1&&<Button className="button"
          disabled={busy||exportingBundle||bridgeInspecting}
          onClick={()=>{setExportRights(false);setExportBindings(current=>current.filter((_,position)=>position!==index));}}>
          Remove media mapping
        </Button>}
      </fieldset>)}
      {exportBindings.length<Math.min(32,project.scenes.length)&&<Button
        className="button" disabled={busy||exportingBundle||bridgeInspecting}
        onClick={()=>{
          const next=project.scenes.find(scene=>!exportBindings.some(binding=>binding.scene_id===scene.id));
          if(next){
            setExportRights(false);
            setExportBindings(current=>[...current,emptyOtioMediaBinding(next.id)]);
          }
        }}>Bind another original scene</Button>}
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
      <Button variant="primary" className="button button-primary"
        disabled={!exportingBundle&&(!desktopMode||operationBusy||bridgeState!=="ready"||exportAttempted||exportBlocked||!exportRights
          ||!exportDestination.trim()||!exportReviewer.trim()
          ||!mediaOwner.trim()||!mediaLicense.trim()||videoAssets.length===0
          ||exportBindings.length===0||exportBindings.some(binding=>
            !project.scenes.some(scene=>scene.id===binding.scene_id)
            ||!videoAssets.some(asset=>asset.id===binding.asset_id)
            ||(binding.source_kind==="project_cas" ? binding.source_path!==undefined : !binding.source_path?.trim())))}
        aria-disabled={exportingBundle} aria-busy={exportingBundle}
        aria-describedby={exportBlocked?"otio-paused-export":bridgeState!=="ready"?"otio-bridge-readiness":undefined}
        onClick={event=>void exportOriginalMediaBundle(event.currentTarget)}>
        {exportingBundle?"Verifying and exporting original media…":"Export original media-bound OTIO bundle"}
      </Button>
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
        {desktopMode&&<Button className="button" disabled={operationBusy}
          onClick={()=>void chooseBundlePath("source")}>
          Choose OTIO bundle folder
        </Button>}
      </div>
      <label>
        <span className="field-label">How the cut was exported</span>
        <select aria-label="OTIO cut origin" value={cutOrigin}
          disabled={operationBusy}
          onChange={event=>{
            fileAttempt.current++;
            setCutOrigin(event.target.value==="kdenlive"?"kdenlive":"motionwright");
            setRaw("");setSelected(null);resetApproval();
            setError(null);setStatus(null);
          }}>
          <option value="motionwright">{bridgeStatusCopy.motionwrightCut}</option>
          <option value="kdenlive">{bridgeStatusCopy.kdenliveCut}</option>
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
              resetApproval();setError(null);setStatus(null);
            }}/>
        </label>
      </>}
      <label>
        <span className="field-label">Edited OTIO file inside that bundle</span>
        <input ref={bundleFilename} type="text" aria-label="Edited OTIO filename in bundle" value={editedCut}
          maxLength={160} autoComplete="off" spellCheck={false}
          placeholder="edited.otio" disabled={operationBusy}
          onChange={event=>{
            fileAttempt.current++;setEditedCut(event.target.value);setSelected(null);
            resetApproval();setError(null);setStatus(null);
          }}/>
      </label>
      {discarded?.scope===scope&&discarded.origin==="bundle"&&
        <p role="status" className="portable-runtime-note">{discardedMessage}</p>}
      <Button className="button"
        disabled={!bridgeInspecting&&(!desktopMode||operationBusy||bridgeState!=="ready"
          ||!bundlePath.trim()||!editedCut.trim()
          ||(cutOrigin==="kdenlive"&&!receivedCut.trim())||inspectionAttempted||previewBlocked)}
        aria-disabled={bridgeInspecting} aria-busy={bridgeInspecting}
        aria-describedby={previewBlocked?"otio-paused-preview":bridgeState!=="ready"?"otio-bridge-readiness":undefined}
        onClick={event=>void previewOwnerMediaCut(event.currentTarget)}>
        <FileCheck2 size={14} aria-hidden="true"/>
        {bridgeInspecting?"Verifying original OTIO media…":"Preview edited OTIO with verified media"}
      </Button>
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
        <input ref={proposalFile} type="file" accept=".json,application/json"
          aria-label="OTIO bridge proposal JSON file"
          disabled={operationBusy}
          onChange={event=>{
            const file=event.currentTarget.files?.[0];
            event.currentTarget.value="";
            if(file)void loadProposalFile(file);
          }}/>
      </label>
      {discarded?.scope===scope&&discarded.origin==="file"&&
        <p role="status" className="portable-runtime-note">{discardedMessage}</p>}
      <label>
        <span className="field-label">Source-bound OTIO preview JSON (manual alternative)</span>
        <textarea aria-label="OTIO imported cut preview JSON" rows={5} spellCheck={false}
          className="mono" value={raw} maxLength={128_000}
          placeholder='{"schema":"motionwright.otio-edit-preview/1", ...}'
          disabled={operationBusy} onChange={event=>{
            fileAttempt.current++;
            setRaw(event.target.value);setSelected(null);
            resetApproval();setError(null);setStatus(null);
          }}/>
      </label>
      <Button ref={jsonTrigger} className="button" disabled={!raw.trim()||operationBusy}
        onClick={inspect}><FileCheck2 size={14} aria-hidden="true"/> {fileLoading?"Reading original proposal…":"Review bounded changes"}</Button>
      {discarded?.scope===scope&&discarded.origin==="json"&&
        <p role="status" className="portable-runtime-note">{discardedMessage}</p>}
    </div>
    {!desktopMode&&<p className="portable-runtime-note" role="status">
      Browser demo: proposals can be inspected, never committed.
    </p>}
    {cutSaved&&<p role="status" tabIndex={-1} ref={commitReceipt} className="otio-commit-result">
      Reviewed cut saved as r{committedCut?.revision}.
    </p>}
    {current&&selected&&<section aria-label="OTIO proposed revision" className="portable-plan">
      <div className="portable-operation-copy">
        <h3 tabIndex={-1} ref={proposalHeading}>Proposed cut</h3>
        <p className="otio-proposal-meta">
          <span>Source r{selected.preview.expected_project_revision}</span>
          <span>{selected.preview.native_change_proposals.length} {selected.preview.native_change_proposals.length===1?"edit":"edits"}</span>
          <span>{selected.preview.media_refs_verified} bridge-declared verified {selected.preview.media_refs_verified===1?"source":"sources"}</span>
          <span>{selected.preview.missing_references_retained} missing {selected.preview.missing_references_retained===1?"reference":"references"}</span>
        </p>
        <details className="otio-source-provenance">
          <summary><DisclosureChevron />Source provenance</summary>
          <code>{selected.preview.source_project_sha256}</code>
        </details>
      </div>
      <ol className="otio-cut-order" aria-label="Proposed final scene order">
        {selected.preview.proposed_scene_order.map((id,index)=>{
          const original=originalScenes.get(id)!;
          return <li key={id}>
            <span className="otio-cut-position">{index+1}</span>
            <span>{original.scene.name}</span>
            {original.index!==index&&<span>Was {original.index+1}</span>}
          </li>;
        })}
      </ol>
      <ul aria-label="Exact supported OTIO edits" className="otio-cut-edits">
        {selected.preview.native_change_proposals.map(operation=>{
          const {scene}=originalScenes.get(operation.scene_id)!;
          return operation.type==="move_scene"
            ? <li key={`move-${scene.id}`}>Move {scene.name} to position {operation.to_index+1}</li>
            : <li key={`trim-${scene.id}`}>
                End-trim {scene.name}
                <dl className="otio-cut-durations">
                  <div><dt>Current duration</dt><dd>{exactDuration(scene.duration)}</dd></div>
                  <div><dt>Proposed duration</dt><dd>{exactDuration(operation.duration)}</dd></div>
                </dl>
              </li>;
        })}
      </ul>
      <details open className="otio-import-limits">
        <summary><DisclosureChevron />Import limits</summary>
        <p>Studio applies scene order and end trims. Original media and permissions stay with the project.</p>
        <ul className="otio-cut-losses">{selected.preview.loss_report.map((description,index)=><li key={index}>{description}</li>)}</ul>
      </details>
      <div className="otio-cut-approval" aria-label="Explicit owner cut approval">
        <label><span className="field-label">Declared reviewer</span>
          <input aria-label="OTIO reviewer declaration" value={reviewer} maxLength={160}
            disabled={busy||working} onChange={event=>setReviewer(event.target.value)}/></label>
        <label><span className="field-label">Reason for accepting this cut</span>
          <textarea aria-label="OTIO review rationale" rows={2} value={rationale} maxLength={1600}
            disabled={busy||working} onChange={event=>setRationale(event.target.value)}/></label>
        <label className="otio-cut-check">
          <input type="checkbox" checked={losses} disabled={busy||working}
            onChange={event=>setLosses(event.target.checked)}/>
          I accept the listed import limits.
        </label>
        {absolute&&<label className="otio-cut-check">
          <input type="checkbox" checked={anchors} disabled={busy||working}
            onChange={event=>setAnchors(event.target.checked)}/>
          I accept that audio, transcript and marker times stay fixed and may need adjustments.
        </label>}
        <div className="portable-actions">
          <Button variant="primary" className="button button-primary" disabled={!approved}
            onClick={()=>void apply()}>{working?"Committing…":"Commit reviewed OTIO cut"}</Button>
          <Button className="button" disabled={operationBusy}
            onClick={discard}>Discard proposal</Button>
        </div>
      </div>
    </section>}
    {error&&<p className="portable-error" role="alert">{error}</p>}
    {status&&<p role="status">{status}</p>}
  </section>;
}
