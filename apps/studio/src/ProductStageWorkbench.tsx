import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUpRight, Save } from "./studioIcons";
import type { CanvasNode, Change, Project, Scene } from "./types";
import { seconds } from "./types";
import CompositionStudy from "./CompositionStudy";
import { inheritedTextInk } from "./canvasInheritedInk";
import { mergeComponentNodes, sameValue } from "./creativeProduction";
import { lastFramingTime } from "./deliveryNavigation";
import { sampledSceneCamera } from "./cameraReframe";
import { useCaptureSourceImages } from "./useCaptureSourceImages";
import OriginalAssetPreviewButton from "./OriginalAssetPreview";
import "./product-stage-workspace.css";
import { productStageCreationIssue, rawStage, stageConfig, workbenchScope, workbenchHasWork } from "./creativeWorkbenchDraft";
import {craftAuthoringExample, type CraftDefinition} from "./craftLibrary";
import type { StageRaw, WorkbenchInput } from "./creativeWorkbenchDraft";
import { useCreativeWorkbenchDraft, WorkbenchDraftFeedback } from "./useCreativeWorkbenchDraft";
import {
  realizeProductStage,
  projectProductStageStudy,
  PRODUCT_STAGE_DISCLOSURE
} from "./productStage";
import type { ProductStageConfig } from "./productStage";
import { DisclosureChevron } from "./ui";
const aspects=[
  {label:"16:9",width:1920,height:1080},
  {label:"9:16",width:1080,height:1920},
  {label:"1:1",width:1080,height:1080},
] as const;
const previewId="00000000-0000-4000-8000-000000000005";
type StageAspect = (typeof aspects)[number];
type StageView = "saved" | "proposed" | "compare";
export type StageCanvasView = { nodeId:string; aspect:StageAspect["label"]; mode:StageView };
export type StageCanvasResume = StageCanvasView & { pattern:CraftDefinition|null };
type Props={
  project:Project;scene:Scene|null;catalogChoice?:CraftDefinition|null;displayProfile?:Project["deliverables"][number]|null;commit:(change:Change)=>Promise<Project>;
  busy:boolean;playhead:number;onSeek:(n:number)=>void;onOpenCanvas:(view:StageCanvasView)=>void;
  resume?:StageCanvasResume;onResumed?:()=>void;showsCraftContext?:boolean;desktopMode?:boolean;
};
export default function ProductStageWorkbench(props: Props) {
  return <ProductStageEditor key={workbenchScope(props.project,{kind:"stage",sceneId:props.scene?.id??null})} {...props}/>;
}
function ProductStageEditor({project,scene,commit,busy,playhead,onSeek,onOpenCanvas,displayProfile,catalogChoice,
  resume,onResumed,showsCraftContext,desktopMode}:Props){
  const stored=project.production_design?.stages?.find(stage=>stage.scene_id===scene?.id);
  const linked=project.production_design?.stage_capture_cards?.find(card=>card.stage_id===stored?.id);
  const sources=(project.production_design?.captures??[])
    .filter(c=>c.source_project_id===project.id && c.declared_scope==="first-party-synthetic-fixture-only" &&
      project.assets.some(a=>a.id===c.screenshot_asset_id &&
        a.media_type==="image/png" && a.content_sha256===c.screenshot_sha256));
  const editor=useCreativeWorkbenchDraft(project,{kind:"stage",sceneId:scene?.id??null},commit,busy);
  const input=editor.draft.input as Extract<WorkbenchInput,{kind:"stage"}>, draft=input.config;
  const selectedCapture=input.captureId, setSelectedCapture=(captureId:string)=>editor.edit({...input,captureId});
  const example=catalogChoice?craftAuthoringExample(catalogChoice):null;
  const [entry]=useState(resume);
  const [aspect,setAspect]=useState<StageAspect>(()=>aspects.find(value=>resume
    ? value.label===resume.aspect
    : displayProfile && value.width*displayProfile.height===value.height*displayProfile.width)??aspects[0]);
  const [mode,setMode]=useState<StageView>(resume?.mode??"proposed");
  const [nodeId,setNodeId]=useState(resume?.nodeId??"");
  const [preview,setPreview]=useState<CanvasNode[]>([]);
  const [savedReflow,setSavedReflow]=useState<CanvasNode[]>([]);
  const heading=useRef<HTMLHeadingElement>(null);
  const canvasLauncher=useRef<HTMLButtonElement>(null);
  const entered=useRef(false);
  const [previewError,setPreviewError]=useState<string|null>(null);
  const [loading,setLoading]=useState(false);
  const locked=project.locks.some(lock=>
    ["project:"+project.id,"scene:"+scene?.id].includes(lock.resource) &&
    ["content","position","style","timing","renderer"].includes(lock.kind));
  const valid=(()=>{
    try{stageConfig(draft);return true;}catch{return false;}
  })();
  const brandConflict=(()=>{
    const policy=project.production_design?.brand_profile;
    if(!policy || !scene)return null;
    const waived=(id:string)=>project.production_design?.brand_exceptions?.some(
      exception=>exception.scene_id===scene.id && exception.rule_id===id)??false;
    for(const rule of policy.rules){
      if(waived(rule.id))continue;
      if(rule.kind==="allowed_accents" &&
        !rule.colors.some(color=>color.toLowerCase()===draft.accent.toLowerCase()))
        return "This ProductStage accent is outside the mandatory BrandProfile palette.";
      if(rule.kind==="required_wordmark")
        return "This generic stage cannot satisfy the required wordmark; use an approved scene-scoped exception.";
      if(rule.kind==="forbidden_phrase" &&
        [draft.screen_heading,draft.screen_detail,draft.action_label].some(
          text=>text.toLowerCase().includes(rule.phrase.toLowerCase())))
        return "ProductStage copy contains a phrase forbidden by the active BrandProfile.";
    }
    return null;
  })();
  const creationIssue=productStageCreationIssue(project,scene?.id??null);
  const stageIds=new Set(stored?.baseline.map(node=>node.id));
  const savedNodes=scene?.nodes.filter(node=>stageIds.has(node.id))??[];
  const stageHeadingId=stored?.baseline.find(node=>node.name==="ProductStage / screen_heading")?.id;
  const stageCardId=stored?.baseline.find(node=>node.name==="ProductStage / card")?.id;
  const selectedNode=savedNodes.find(node=>node.id===nodeId) ??
    savedNodes.find(node=>node.id===stageHeadingId) ?? savedNodes[0];
  const linkedSource=sources.find(source=>source.id===linked?.capture_id);
  const linkedAsset=project.assets.find(asset=>asset.id===linkedSource?.screenshot_asset_id);
  const {originals,error:originalError}=useCaptureSourceImages(project,null,linkedSource?[linkedSource.id]:[]);
  const original=linkedSource ? originals[linkedSource.id] : undefined;
  useLayoutEffect(()=>{
    if(entered.current)return;
    entered.current=true;
    const target=entry && canvasLauncher.current && !canvasLauncher.current.disabled ? canvasLauncher.current : heading.current;
    target?.focus({preventScroll:true});
    const context=!entry && showsCraftContext ?
      heading.current?.closest(".production-tool-content")?.querySelector(".craft-source-bar") : undefined;
    (context??target)?.scrollIntoView({block:entry?"nearest":"start",inline:"nearest"});
    if(entry)onResumed?.();
  },[entry,onResumed,showsCraftContext]);
  const canSave=!!scene && scene.renderer==="motion-canvas" && seconds(scene.duration)>=2 &&
    valid && !brandConflict && !creationIssue && !!preview.length && !previewError && !loading && !editor.blocked && !locked;
  useEffect(()=>{
    let active=true;
    setSavedReflow([]);
    if(stored && scene && aspect!==aspects[0]){
      void projectProductStageStudy(stored.id,stored.config,stored.baseline,scene.nodes,aspect.width,aspect.height).then(
        nodes=>{if(active)setSavedReflow(nodes);},()=>{});
    }
    return ()=>{active=false;};
  },[stored,scene,aspect]);
  useEffect(()=>{
    let active=true;
    setLoading(true);setPreviewError(null);setPreview([]);
    void (async()=>{
      const config=stageConfig(draft);
      const base=await realizeProductStage(stored?.id??previewId,config);
      const current=stored && scene ? mergeComponentNodes(stored.baseline,scene.nodes,base)
        .filter(node=>base.some(item=>item.id===node.id)) : base;
      const nodes=aspect===aspects[0] ? current : await projectProductStageStudy(
        stored?.id??previewId,config,base,current,aspect.width,aspect.height,
      );
      if(active){setPreview(nodes);setLoading(false);}
    })().catch(error=>{
      if(active){setPreview([]);setPreviewError(error instanceof Error?error.message:String(error));setLoading(false);}
    });
    return ()=>{active=false;};
  },[stored,scene,draft,aspect]);
  const maxTime=scene?lastFramingTime(seconds(scene.duration)):0;
  const localTime=scene?Math.max(0,Math.min(maxTime,playhead-seconds(scene.start))):0;
  const timeStep=displayProfile?1/seconds(displayProfile.frame_rate):1/30;
  const camera=scene && aspect===aspects[0] ?
    sampledSceneCamera(scene,project.production_design?.camera_reframes,localTime).camera??undefined : undefined;
  const previewMode=stored && previewError?"saved":mode;
  const background=project.visual_language.palette.find(token=>
    ["surface","background"].includes(token.name.toLowerCase()))?.value??"#0F1216";
  async function save(){ if(canSave) await editor.send("save"); }
  async function detach(){ if(stored&&!editor.blocked&&!locked&&!linked) await editor.send("detach"); }
  async function bindSource(){ if(stored&&selectedCapture&&!editor.blocked&&!locked&&sources.some(source=>source.id===selectedCapture)) await editor.send("bind-source"); }
  async function detachSource(){ if(stored&&linked&&!editor.blocked&&!locked) await editor.send("detach-source"); }
  const patch=<K extends keyof StageRaw>(key:K,value:StageRaw[K])=>editor.edit({...input,config:{...draft,[key]:value}});
  const renderStage=(nodes:CanvasNode[],frame:ProductStageConfig["frame"],kind:"Saved"|"Proposed")=>{
    const card=nodes.find(node=>node.id===stageCardId);
    const imageSources=original && card ? {[card.id]:original} : undefined;
    return <figure className="stage-preview">
      <figcaption>{kind}</figcaption>
      <div className="stage-preview-mat" style={{aspectRatio:aspect.width+"/"+aspect.height}}>
        {nodes.length>0 ? <CompositionStudy nodes={nodes} width={aspect.width} height={aspect.height}
          background={background} time={localTime} ink={inheritedTextInk(project.visual_language.palette)}
          textOverrides={displayProfile?.text_overrides} imageSources={imageSources} camera={camera}
          label={(kind==="Saved"?"Saved ":"")+"ProductStage "+frame+" "+aspect.label+", original graphic, editorial preview"}/>
          : <p role="status">{kind==="Saved"?"Saved preview unavailable":loading?"Preparing stage preview…":
            draft.author_attestation.trim()?"Resolve the draft issue to preview.":"Declare rights to preview."}</p>}
      </div>
    </figure>;
  };
  return <section className="production-plan stage-workspace" aria-label="ProductStage authoring">
    <header className="stage-heading"><h2 ref={heading} tabIndex={-1}>ProductStage</h2>
      <p>Build an editable interface graphic for the working scene.</p>
      <label className="production-field"><span>Original-content rights</span>
        <textarea rows={2} aria-label="ProductStage rights attestation" maxLength={160}
          placeholder="How are you authorized to use this graphic?"
          value={draft.author_attestation} onChange={e=>patch("author_attestation",e.target.value)}/>
      </label>
      {!draft.author_attestation.trim() && <p className="production-help" role="status">
        Original-content rights must be explicitly declared before previewing or saving.
      </p>}
    </header>
    <div className="stage-layout">
      <section className="stage-viewer" aria-label="ProductStage editable study viewer">
        <h3>Stage preview</h3>
        <div className="stage-preview-controls">
          <div className="production-segmented" aria-label="ProductStage preview aspect">
            {aspects.map(item=><button type="button" key={item.label} aria-pressed={item===aspect} onClick={()=>setAspect(item)}>
              {item.label}</button>)}
          </div>
          {stored && <div className="production-segmented" aria-label="ProductStage preview mode">
            {(["saved","proposed","compare"] as const).map(value=><button type="button" key={value}
              aria-pressed={previewMode===value} disabled={value!=="saved" && Boolean(previewError)} onClick={()=>setMode(value)}>
              {value==="saved"?"Saved":value==="proposed"?"Proposed":"Compare"}</button>)}
          </div>}
        </div>
        <div className={"stage-previews"+(stored && previewMode==="compare"?" stage-previews-compare":"")}>
          {stored && previewMode!=="proposed" && renderStage(aspect===aspects[0]?savedNodes:savedReflow,stored.config.frame,"Saved")}
          {(!stored || previewMode!=="saved") && renderStage(preview,draft.frame,"Proposed")}
        </div>
        {stored && previewError && <p className="production-help" role="status">Showing the saved stage while the draft needs attention.</p>}
        {stored && aspect!==aspects[0] && <p className="production-help">Reflow keeps compatible Canvas adjustments.</p>}
        <label className="production-field stage-clock"><span>Scene time ({localTime.toFixed(2)} s)</span>
          <input aria-label="ProductStage playhead" type="range" min={0} max={maxTime} step={timeStep}
            value={localTime} disabled={!scene} onChange={e=>onSeek(seconds(scene!.start)+Number(e.target.value))}/>
        </label>
        {stored && preview.length>0 && <p className="production-help">
          {valid && sameValue(stageConfig(draft),stored.config)?"Settings match the saved stage.":"The preview contains changes to the saved stage."}
        </p>}
      </section>
      <section className="production-inspector stage-inspector" aria-label="ProductStage controls">
        <h3>Stage settings</h3>
        {example?.kind==="stage"&&<div className="production-notice"><p>{catalogChoice?.title} library example. Supply your own original source rights declaration before Save.</p>
          <button type="button" className="secondary-button" disabled={!scene||editor.blocked||workbenchHasWork(editor.draft)||!!stored}
            onClick={()=>editor.edit({...input,config:rawStage(example.config)})}>Load library example</button>
          {!!stored&&<p className="production-help">Choose an empty stage slot to avoid replacing an attached stage.</p>}</div>}
        <label className="production-field"><span>Neutral stage silhouette</span>
          <select aria-label="ProductStage frame" value={draft.frame} onChange={e=>
            patch("frame",e.target.value as ProductStageConfig["frame"])}>
            <option value="browser">Browser</option>
            <option value="flat_panel">Flat panel</option>
            <option value="generic_handset">Handset</option>
          </select></label>
        <label className="production-field"><span>Original screen heading</span>
          <input aria-label="ProductStage heading" maxLength={40} value={draft.screen_heading}
            onChange={e=>patch("screen_heading",e.target.value)}/></label>
        <label className="production-field"><span>Original screen detail</span>
          <textarea aria-label="ProductStage detail" rows={2} maxLength={80} value={draft.screen_detail}
            onChange={e=>patch("screen_detail",e.target.value)}/></label>
        <label className="production-field"><span>Action label</span>
          <input aria-label="ProductStage action" maxLength={20} value={draft.action_label}
            onChange={e=>patch("action_label",e.target.value)}/></label>
        <div className="production-color-fields">
          {([["screen_surface","Screen surface"],["foreground","Foreground"],["accent","Accent"]] as const)
            .map(([key,label])=><label className="production-field" key={key}><span>{label}</span>
              <input type="color" aria-label={"ProductStage "+label.toLowerCase()}
                value={draft[key]} onChange={e=>patch(key,e.target.value)}/></label>)}
        </div>
        <div className="production-plan-grid">
          <label className="production-field"><span>Focus X / 1000</span>
            <input aria-label="ProductStage focus X" type="text" inputMode="numeric"
              value={draft.focus_x_permille} onChange={e=>patch("focus_x_permille",e.target.value)}/></label>
          <label className="production-field"><span>Focus Y / 1000</span>
            <input aria-label="ProductStage focus Y" type="text" inputMode="numeric"
              value={draft.focus_y_permille} onChange={e=>patch("focus_y_permille",e.target.value)}/></label>
        </div>
        <label className="production-check"><input aria-label="Animate ProductStage focus" type="checkbox"
          checked={draft.animate_focus} onChange={e=>patch("animate_focus",e.target.checked)}/>
          Animate focus marker</label>
        <p className="production-help">{PRODUCT_STAGE_DISCLOSURE}</p>
        {locked && <p className="production-error" role="status">The project or scene is locked for stage editing.</p>}
        {creationIssue && <p role="status" aria-label="ProductStage eligibility" className="production-error">{creationIssue}</p>}
        {brandConflict && <p role="status" className="production-error">{brandConflict}</p>}
        {previewError && draft.author_attestation.trim() && <p role="alert" className="production-error">{previewError}</p>}
        <button className="primary-button" disabled={!canSave} onClick={()=>void save()}>
          <Save size={14}/>{stored?"Update ProductStage":"Add ProductStage to scene"}
        </button>
        <WorkbenchDraftFeedback editor={editor} project={project}/>
        {stored && <div className="production-button-row">
          {selectedNode && <label className="production-field"><span>Stage object</span>
            <select aria-label="ProductStage Canvas object" value={selectedNode.id} onChange={e=>setNodeId(e.target.value)}>
              {savedNodes.map(node=><option key={node.id} value={node.id}>{node.name.split(" / ").at(-1)?.replaceAll("_"," ")}</option>)}
            </select>
          </label>}
          <button ref={canvasLauncher} type="button" className="secondary-button" disabled={!selectedNode}
            onClick={()=>selectedNode&&onOpenCanvas({nodeId:selectedNode.id,aspect:aspect.label,mode})}>
            <ArrowUpRight size={14} aria-hidden="true"/> Edit stage objects</button>
          <button className="text-button" disabled={editor.blocked||locked||!!linked} onClick={()=>void detach()}>
            Detach, retain objects</button>
        </div>}
        <div className="production-section-title"><h3>First-party source tile</h3></div>
        <p className="production-help">Place an original registered Studio capture inside the stage card.</p>
        {!stored && <p role="status">Save the original ProductStage before attaching a source.</p>}
        {stored && <>
          <label className="production-field"><span>Previously registered synthetic first-party capture</span>
            <select aria-label="ProductStage first-party capture" value={selectedCapture}
              onChange={e=>setSelectedCapture(e.target.value)}>
              <option value="">Choose an immutable capture-source receipt</option>
              {sources.map(c=><option key={c.id} value={c.id}>
                Studio v{c.app_version} (r{c.source_revision}, {c.screenshot_sha256.slice(0,12)})
              </option>)}
            </select>
          </label>
          {!sources.length && <p role="status">No registered first-party source capture is available. Register one in Capture sources.</p>}
          <div className="production-button-row">
            <button className="secondary-button" onClick={()=>void bindSource()}
              disabled={editor.blocked||locked||!selectedCapture||linked?.capture_id===selectedCapture}>
              Bind source tile
            </button>
            <button className="text-button" onClick={()=>void detachSource()}
              disabled={editor.blocked||locked||!linked}>
              Detach source tile
            </button>
          </div>
          {linked && <div className="stage-source-receipt">
            <strong>{linkedAsset?.name??"Original tile unavailable"}</strong>
            {linkedSource && <details><summary><DisclosureChevron />Source receipt</summary>
              <p>Source r{linkedSource.source_revision}</p><p>{linkedSource.screenshot_sha256}</p>
            </details>}
            {originalError && <p className="production-help" role="status">{originalError}</p>}
            {linkedAsset && desktopMode && <OriginalAssetPreviewButton project={project} asset={linkedAsset} disabled={busy} showLabel/>}
          </div>}
        </>}
      </section>
    </div>
  </section>;
}
