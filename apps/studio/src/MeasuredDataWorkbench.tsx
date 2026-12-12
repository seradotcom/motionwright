import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ExternalLink, FileUp, FolderOpen, Save, Unlink } from "./studioIcons";
import type { Change, Project, Scene } from "./types";
import { seconds } from "./types";
import SceneCompositionStudy from "./SceneCompositionStudy";
import MeasuredSourcePreview from "./MeasuredSourcePreview";
import { inheritedTextInk } from "./canvasInheritedInk";
import { sameValue } from "./creativeProduction";
import { applyMeasuredBinding, applyMeasuredTable, parseMeasuredSource } from "./measuredData";
import type { MeasuredOutput, MeasuredView } from "./measuredData";
import { discardMeasuredPresentation, editMeasuredPresentation, measuredBindingProposal, measuredPresentation, measuredProofMatches, measuredRaw, measuredTable, selectMeasuredBinding, selectMeasuredTable, workbenchScope } from "./creativeWorkbenchDraft";
import type { MeasuredByteProof, MeasuredPresentationRaw, MeasuredRaw, WorkbenchInput } from "./creativeWorkbenchDraft";
import { useCreativeWorkbenchDraft, WorkbenchDraftFeedback } from "./useCreativeWorkbenchDraft";

import type { CraftDefinition } from "./craftLibrary";
import { lastFramingTime } from "./deliveryNavigation";
import "./measured-data-workspace.css";
import { DisclosureChevron } from "./ui";

type MeasuredViewOrigin = {
  action: "media" | "output" | "revision";
  revision: Project["revision"];
  previewSceneId: string;
  previewNodeId: string;
  proof: MeasuredByteProof | null;
};
export type MeasuredReturnView = MeasuredViewOrigin & { pattern: CraftDefinition | null };
export type MeasuredCanvasTarget = { sceneId: string; nodeId: string; sceneTime: number };
type Props = {
  project: Project;
  scene: Scene | null;
  busy: boolean;
  commit: (change: Change) => Promise<Project>;
  playhead: number;
  onSeek: (time: number) => void;
  displayProfile: Project["deliverables"][number] | null;
  onOpenMedia: (view: MeasuredViewOrigin) => void;
  onOpenCanvas: (target: MeasuredCanvasTarget, view: MeasuredViewOrigin) => void;
  resume?: MeasuredReturnView;
  onResumed?: () => void;
  showsCraftContext?: boolean;
};
const hash=/^[0-9a-f]{64}$/;
const errorMessage=(reason:unknown)=>reason instanceof Error?reason.message:String(reason);
const outputLabel=(output:MeasuredOutput)=>output.kind==="text"?output.value:output.width_px+" px wide";
export default function MeasuredDataWorkbench(props:Props){
  return <MeasuredEditor key={workbenchScope(props.project,{kind:"measured",sceneId:props.scene?.id??null})} {...props}/>;
}
/** Readonly source preview remains derived from locally reselected exact bytes.
 * Preserved rows are editable-work custody, never recovered byte verification. */
function revealMeasured(target: HTMLElement | null, block: ScrollLogicalPosition = "nearest") {
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block, inline: "nearest" });
}

function MeasuredEditor({project,scene,busy,commit,playhead,onSeek,displayProfile,onOpenMedia,onOpenCanvas,resume,onResumed,showsCraftContext}:Props){
  const editor=useCreativeWorkbenchDraft(project,{kind:"measured",sceneId:scene?.id??null},commit,busy);
  const input=editor.draft.input as Extract<WorkbenchInput,{kind:"measured"}>, raw=measuredRaw(input);
  const {label,assetId,rowsText}=raw;
  const {selectedNode,selectedKey,view,decimals,axisMin,axisMax,maxWidth}=measuredPresentation(input);
  const selectedTable=input.selectedTable, selectedBinding=input.selectedBinding??"";
  const patch=(next:Partial<MeasuredRaw>)=>editor.edit({...input,tables:{...input.tables,[selectedTable]:{...raw,...next}}});
  const patchPresentation=(next:Partial<MeasuredPresentationRaw>)=>editor.edit(editMeasuredPresentation(input,next));
  const [previewBindingId]=useState(()=>crypto.randomUUID());
  const [entry] = useState(resume);
  const entered = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const sourceHeading = useRef<HTMLHeadingElement>(null);
  const outputHeading = useRef<HTMLHeadingElement>(null);
  const revisionHeading = useRef<HTMLHeadingElement>(null);
  const mediaLauncher = useRef<HTMLButtonElement>(null);
  const outputLauncher = useRef<HTMLButtonElement>(null);
  const revisionLauncher = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const revealRevision = useRef(false);
  const frameRate = displayProfile?.frame_rate ?? project.deliverables[0]?.frame_rate;
  const frameStep = frameRate ? 1 / seconds(frameRate) : 1 / 30;
  const elapsed = scene ? Math.max(0, playhead - seconds(scene.start)) : 0;
  const previewMax = scene ? lastFramingTime(seconds(scene.duration)) : 0;
  const renderedTime = Math.min(elapsed, previewMax);
  const tables=project.production_design?.measured_tables??[], bindings=project.production_design?.measured_bindings??[];
  const stored=tables.find(table=>table.id===raw.draftId);
  const assets=project.assets.filter(asset=>["application/json","text/csv"].includes(asset.media_type)&&!!asset.content_sha256&&hash.test(asset.content_sha256));
  const currentAsset=assets.find(asset=>asset.id===assetId), sourceValid=!!currentAsset?.content_sha256;
  const [verified,setVerified]=useState<MeasuredByteProof|null>(() => entry?.revision === project.revision ? entry.proof : null);
  const [fileError,setFileError]=useState<string|null>(null);
  const fileEpoch=useRef(0);
  const sourceBytesMatch=measuredProofMatches(editor.draft,project,verified);
  useEffect(()=>{ if(verified&&!measuredProofMatches(editor.draft,project,verified)) setVerified(null); },[verified,editor.draft,project]);
  function selectTable(key:string){
    setVerified(null);setFileError(null);fileEpoch.current++;
    try{editor.edit(selectMeasuredTable(input,key,project));}catch(reason){setFileError(errorMessage(reason));}
  }
  const [tableError,table]=useMemo(()=>{
    try{return [null,measuredTable(raw,project)] as const;}catch(reason){return [errorMessage(reason),null] as const;}
  },[raw,project]);
  const [previewSceneId, setPreviewSceneId] = useState(entry?.previewSceneId ?? "");
  const [previewNodeId, setPreviewNodeId] = useState(entry?.previewNodeId ?? "");
  const [revisionError, revisionPreview] = useMemo(() => {
    if (!sourceBytesMatch || !stored || !table) return [null, null] as const;
    try {
      const candidate = structuredClone(project);
      applyMeasuredTable(candidate, table);
      const impact = candidate.production_design!.last_measured_impact!;
      return [null, {impact,
        affected: candidate.scenes.filter(item => impact.scene_ids.includes(item.id)),
        bindings: candidate.production_design!.measured_bindings ?? []}] as const;
    } catch (reason) {
      return [errorMessage(reason), null] as const;
    }
  }, [project, sourceBytesMatch, stored, table]);
  const proposedScene = revisionPreview?.affected.find(item => item.id === previewSceneId)
    ?? revisionPreview?.affected.find(item => item.id === scene?.id)
    ?? revisionPreview?.affected[0];
  const savedScene = proposedScene && project.scenes.find(item => item.id === proposedScene.id);
  const affectedBindings = useMemo(() => bindings.filter(binding => binding.table_id === table?.id &&
    binding.scene_id === proposedScene?.id && revisionPreview?.impact.changed_keys.includes(binding.datum_key) &&
    proposedScene?.nodes.some(node => node.id === binding.node_id)), [bindings, proposedScene, revisionPreview, table?.id]);
  const affectedBinding = affectedBindings.find(binding => binding.node_id === (previewNodeId || selectedNode)) ?? affectedBindings[0];
  const affectedNodeId = affectedBinding?.node_id;
  const revisedBinding = revisionPreview?.bindings.find(binding => binding.id === affectedBinding?.id);
  const boundTextNodes = useMemo(() => new Set(affectedBindings.filter(binding => binding.view.kind !== "bar")
    .map(binding => binding.node_id)), [affectedBindings]);
  const affectedTime = proposedScene ? Math.min(elapsed, lastFramingTime(seconds(proposedScene.duration))) : 0;
  const returnView = (action: MeasuredViewOrigin["action"]): MeasuredViewOrigin => ({
    action, revision: project.revision, previewSceneId: proposedScene?.id ?? previewSceneId,
    previewNodeId: affectedNodeId ?? previewNodeId, proof: sourceBytesMatch ? verified : null,
  });
  useLayoutEffect(() => {
    if (entered.current) return;
    entered.current = true;
    const target = entry?.action === "media" ? mediaLauncher.current
      : entry?.action === "revision" ? revisionLauncher.current ??
        (fileInput.current?.disabled ? sourceHeading.current : fileInput.current)
      : entry?.action === "output" ? (outputLauncher.current?.disabled ? outputHeading.current : outputLauncher.current) : null;
    if (target) {
      revealMeasured(target);
    } else {
      heading.current?.focus({ preventScroll: true });
      const context = showsCraftContext && heading.current?.closest(".production-tool-content")?.querySelector(".craft-source-bar");
      (context || heading.current)?.scrollIntoView({ block: "start", inline: "nearest" });
    }
    if (entry) onResumed?.();
  }, [entry, onResumed, showsCraftContext]);
  useLayoutEffect(() => {
    if (!revealRevision.current || !sourceBytesMatch) return;
    revealRevision.current = false;
    revealMeasured(revisionHeading.current, "start");
  }, [revisionPreview, sourceBytesMatch]);
  async function verifyLocalFile(file:File|undefined){
    const token=editor.authorToken(), started=++fileEpoch.current, source=currentAsset;
    setVerified(null);setFileError(null);
    revealRevision.current = false;
    if(!file)return;
    const current=()=>started===fileEpoch.current&&editor.tokenCurrent(token);
    try{
      if(!source?.content_sha256)throw new Error("Choose an imported JSON/CSV source asset first.");
      if(file.size>64*1024)throw new Error("Measured source exceeds 64 KiB.");
      const bytes=new Uint8Array(await file.arrayBuffer());
      if(!current())return;
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),value=>value.toString(16).padStart(2,"0")).join("");
      if(!current())return;
      if(digest!==source.content_sha256)throw new Error("Selected file SHA-256 differs from imported asset. No data is admitted.");
      const rows=parseMeasuredSource(new TextDecoder("utf-8",{fatal:true}).decode(bytes)), rowsText=JSON.stringify(rows,null,2);
      measuredTable({...raw,rowsText},token.project);
      if(!current())return;
      editor.edit({...input,tables:{...input.tables,[selectedTable]:{...raw,rowsText}}});
      revealRevision.current = Boolean(stored);
      setVerified({scope:token.scope,tableKey:selectedTable,assetId:source.id,digest,rowsText});
    }catch(reason){if(current())setFileError(errorMessage(reason));}
  }
  const matchingNodes=scene?.nodes.filter(node=>view==="bar"?node.kind==="rectangle":node.kind==="text")??[];
  const sceneBindings=bindings.filter(binding=>binding.scene_id===scene?.id);
  const availableTable=tables.find(table=>table.id===(selectedBinding?input.bindings![selectedBinding].tableId:raw.draftId));
  const chosenData=availableTable?.rows.find(row=>row.key===selectedKey);
  const currentBinding=sceneBindings.find(binding=>binding.id===selectedBinding);
  const currentNode=scene?.nodes.find(node=>node.id===selectedNode);
  const [bindError,bindingStudy]=useMemo(()=>{
    try{
      if(!scene||!selectedNode||!chosenData)throw new Error("Select a scene, metric row and matching Canvas node.");
      const change=measuredBindingProposal(input,project,scene.id,previewBindingId),candidate=structuredClone(project);
      applyMeasuredBinding(candidate,change);
      const proposed=candidate.production_design!.measured_bindings!.find(binding=>binding.id===change.binding_id)!;
      const before=project.production_design?.measured_bindings?.find(binding=>binding.id===change.binding_id);
      return [null,{scene:candidate.scenes.find(item=>item.id===scene.id)!,binding:proposed,
        changed:!before||!sameValue(before.view,proposed.view)||before.datum_key!==proposed.datum_key}] as const;
    }catch(reason){return [errorMessage(reason),null] as const;}
  },[scene,selectedNode,chosenData,input,project,previewBindingId]);
  const selectOutput=(id:string)=>{
    try{
      const next=selectMeasuredBinding(input,id,project,scene?.id??null);
      if(next.selectedTable!==input.selectedTable){setVerified(null);fileEpoch.current++;}
      editor.edit(next);setFileError(null);
    }catch(reason){setFileError(errorMessage(reason));}
  };
  const sourceTable = sourceBytesMatch ? table : stored;
  const sourceAsset = sourceTable ? assets.find(asset => asset.id === sourceTable.source_asset_id) : null;
  const submitTable=async()=>{if(table&&sourceBytesMatch&&!revisionError&&!editor.blocked)await editor.send("table",verified);};
  const submitBinding=async()=>{if(bindingStudy?.changed&&!bindError&&!editor.blocked)await editor.send("binding");};
  const detach=async(id:string)=>{if(!editor.blocked)await editor.send({detachBinding:id});};
  const saveSource = <button type="button" className="primary-button"
    disabled={!table || !sourceBytesMatch || !!revisionError || editor.blocked} onClick={submitTable}>
    <Save size={14} aria-hidden="true"/>{stored?"Save source revision":"Register measured source"}</button>;
  return <section className="production-plan measured-workspace" aria-label="Measured data and units">
    <header className="measured-heading">
      <h2 ref={heading} tabIndex={-1}>Measured data</h2>
      <p>Bind values from a saved CSV or JSON source to Canvas objects.</p>
      {!assets.length && <p role="status">Import a CSV or JSON file to add your first source.</p>}
      <div className="production-button-row">
        <button ref={mediaLauncher} type="button" className={assets.length ? "secondary-button" : "primary-button"}
          onClick={() => onOpenMedia(returnView("media"))}><FolderOpen size={14} aria-hidden="true"/> Open Media</button>
        {assets.length > 0 && <button type="button" className="secondary-button"
          onClick={() => revealMeasured(sourceHeading.current, "start")}><ArrowDown size={14} aria-hidden="true"/> Source table</button>}
        {sceneBindings.length > 0 && <button type="button" className="secondary-button" onClick={() => {
          if (!selectedBinding) selectOutput(sceneBindings[0].id);
          revealMeasured(outputHeading.current, "start");
        }}><ArrowDown size={14} aria-hidden="true"/> Current output</button>}
      </div>
    </header>
    <WorkbenchDraftFeedback editor={editor} project={project}/>
    <section className="measured-section" aria-labelledby="measured-source-heading">
      <div className="production-section-title"><h3 id="measured-source-heading" ref={sourceHeading} tabIndex={-1}>Source table</h3></div>
      <div className="production-plan-grid">
        <label className="production-field"><span>Table to update</span>
          <select aria-label="Measured table" value={selectedTable} onChange={e=>selectTable(e.target.value)}><option value="new">New measured table</option>{tables.map(t=>
            <option key={t.id} value={t.id}>{t.label} (v{t.version})</option>)}</select>
        </label>
        <label className="production-field"><span>Imported source asset</span>
          <select aria-label="Measured source asset" value={assetId} onChange={e=>{setVerified(null);setFileError(null);fileEpoch.current++;patch({assetId:e.target.value});}}>
            <option value="">Choose an imported JSON/CSV asset</option>
            {assets.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <label className="production-field"><span>Dataset label</span>
          <input aria-label="Measured dataset label" value={label} maxLength={160} onChange={e=>patch({label:e.target.value})}
            placeholder="Descriptive name of actual source"/></label>
      </div>
      <label className="production-field"><span>Confirm the imported file</span>
        <span className="measured-file">
          <input ref={fileInput} aria-label="Measured source file verification" type="file" accept=".json,.csv,application/json,text/csv"
            disabled={!sourceValid} onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              void verifyLocalFile(file);
            }}/>
          <span aria-hidden="true"><FileUp size={14}/> {sourceBytesMatch ? "Choose again" : "Choose file"}</span>
        </span>
        <small>Choose the original file to verify its fingerprint. Review the source file's measurements separately.</small>
      </label>
      {fileError && <p className="production-error" role="alert">{fileError}</p>}
      {sourceBytesMatch && <p className="measured-verified" role="status">File verified. Storage verifies the original again on save.</p>}
      {sourceTable && <div className="measured-rows">
        <dl className="measured-provenance">
          <div><dt>Source</dt><dd>{sourceAsset?.name ?? sourceTable.label}</dd></div>
          <div><dt>{sourceBytesMatch ? "Verified version" : "Saved version"}</dt><dd>v{sourceTable.version}</dd></div>
        </dl>
        <table aria-label="Measured source rows">
          <thead><tr><th scope="col">Metric</th><th scope="col">Value</th><th scope="col">Unit</th></tr></thead>
          <tbody>{sourceTable.rows.map(row => <tr key={row.key}>
            <th scope="row">{row.label}</th><td>{row.milli / 1000}</td><td>{row.unit}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      <details className="measured-details">
        <summary><DisclosureChevron />Source details</summary>
        {sourceValid && <p className="measured-fingerprint"><strong>SHA-256</strong> {currentAsset.content_sha256}</p>}
        <label className="production-field"><span>Draft numeric rows (read-only)</span>
          <textarea aria-label="Measured numeric rows JSON" rows={5} value={rowsText} readOnly spellCheck={false}/>
        </label>
      </details>
      {tableError && sourceValid && Boolean(label.trim()) && <p className="production-help" role="status">{tableError}</p>}
      {revisionError && <p className="production-error" role="alert">Source revision cannot be applied: {revisionError}</p>}
    </section>
    {revisionPreview && <section className="measured-section measured-comparison" aria-label="Measured source revision preview">
      <h3 ref={revisionHeading} tabIndex={-1}>Source revision preview</h3>
      <p>Version {stored?.version} to {table?.version}. Affected scenes: {revisionPreview.affected.length}.{" "}
        Output profiles: {revisionPreview.impact.deliverable_ids.length}.</p>
      {proposedScene && <p>{proposedScene.name} at {affectedTime.toFixed(2)} s
        {displayProfile ? " (" + displayProfile.name + ")" : ""}</p>}
      {revisionPreview.affected.length > 1 && <label className="production-field">
        <span>Affected scene</span>
        <select aria-label="Measured revision preview scene" value={proposedScene?.id ?? ""}
          onChange={event => setPreviewSceneId(event.target.value)}>
          {revisionPreview.affected.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>}
      {affectedBindings.length > 1 && <label className="production-field">
        <span>Affected Canvas object</span>
        <select aria-label="Measured revision preview object" value={affectedNodeId ?? ""}
          onChange={event => setPreviewNodeId(event.target.value)}>
          {affectedBindings.map(binding => <option key={binding.id} value={binding.node_id}>
            {proposedScene?.nodes.find(node => node.id === binding.node_id)?.name}
          </option>)}
        </select>
      </label>}
      {savedScene && proposedScene && <MeasuredSourcePreview
        key={JSON.stringify([project.revision, proposedScene.id, table?.source_sha256])}
        before={savedScene} after={proposedScene} boundTextNodes={boundTextNodes}
        frameRate={frameRate} cameraReframes={project.production_design?.camera_reframes}
        ink={inheritedTextInk(project.visual_language.palette)} time={affectedTime}
        savedValue={affectedBinding && outputLabel(affectedBinding.baseline)}
        proposedValue={revisedBinding && outputLabel(revisedBinding.baseline)}/>}
      {proposedScene && affectedNodeId && <div className="production-button-row">
        <button type="button" ref={revisionLauncher} className="secondary-button"
          onClick={() => onOpenCanvas({sceneId:proposedScene.id,nodeId:affectedNodeId,sceneTime:affectedTime}, returnView("revision"))}>
          <ExternalLink size={14} aria-hidden="true"/> Edit in Canvas
        </button>
      </div>}
      <div className="production-button-row">{saveSource}</div>
    </section>}
    {!revisionPreview && <div className="production-button-row">{saveSource}</div>}
    <section className="measured-section" aria-labelledby="measured-output-heading">
      <div className="production-section-title"><h3 id="measured-output-heading" ref={outputHeading} tabIndex={-1}>Measured output</h3></div>
      <label className="production-field"><span>Output to edit</span>
        <select aria-label="Measured output to edit" value={selectedBinding} onChange={event=>selectOutput(event.target.value)}>
          <option value="">Bind a new output</option>
          {sceneBindings.map(binding=><option key={binding.id} value={binding.id}>
            {scene?.nodes.find(node=>node.id===binding.node_id)?.name??"Missing object"} ({binding.datum_key}, {binding.view.kind})
          </option>)}
          {Object.keys(input.bindings??{}).filter(id=>!sceneBindings.some(binding=>binding.id===id)).map(id=>
            <option key={id} value={id}>Retained draft ({id.slice(0,8)})</option>)}
        </select>
      </label>
      {selectedBinding&&<p className="production-help" role="status">
        {availableTable ? availableTable.label + " (v" + availableTable.version + ")" : "Saved source unavailable"}
      </p>}
      {!scene && <p role="status">Choose a working Motion Canvas scene to bind an existing node.</p>}
      <div className="production-plan-grid">
        <label className="production-field"><span>Typed row</span>
          <select aria-label="Measured datum row" value={selectedKey} onChange={e=>patchPresentation({selectedKey:e.target.value})}>
            <option value="">Select an imported datum</option>
            {(availableTable?.rows??[]).map(row=><option key={row.key} value={row.key}>
              {row.label} ({row.unit})</option>)}
          </select></label>
        <label className="production-field"><span>Output</span>
          <select aria-label="Measured output kind" value={view} onChange={e=>{
            patchPresentation({view:e.target.value as MeasuredView["kind"]});
          }}>
            <option value="counter" disabled={!!selectedBinding&&currentNode?.kind!=="text"}>Counter (value and unit)</option>
            <option value="label" disabled={!!selectedBinding&&currentNode?.kind!=="text"}>Label (name and value)</option>
            <option value="bar" disabled={!!selectedBinding&&currentNode?.kind!=="rectangle"}>Bar (axis and maximum width)</option>
          </select></label>
        <label className="production-field"><span>Canvas object</span>
          <select aria-label="Measured Canvas node" value={selectedNode} disabled={!!selectedBinding} onChange={e=>patchPresentation({selectedNode:e.target.value})}>
            <option value="">Choose an existing {view==="bar"?"rectangle":"text"} node</option>
            {selectedNode&&!matchingNodes.some(node=>node.id===selectedNode)&&<option value={selectedNode}>Select a matching object</option>}
            {matchingNodes.map(node=><option key={node.id} value={node.id}>{node.name}</option>)}
          </select></label>
        {view!=="bar"?<label className="production-field"><span>Decimal places (0–3)</span>
          <input type="text" inputMode="numeric" aria-label="Measured decimals" value={decimals}
            onChange={e=>patchPresentation({decimals:e.target.value})}/></label>:<>
          <label className="production-field"><span>Explicit axis minimum (milli)</span>
            <input aria-label="Measured axis minimum" inputMode="numeric" value={axisMin} onChange={e=>patchPresentation({axisMin:e.target.value})}/></label>
          <label className="production-field"><span>Explicit axis maximum (milli)</span>
            <input aria-label="Measured axis maximum" inputMode="numeric" value={axisMax} onChange={e=>patchPresentation({axisMax:e.target.value})}/></label>
          <label className="production-field"><span>Maximum bar width (px)</span>
            <input aria-label="Measured maximum bar width" inputMode="numeric" value={maxWidth} onChange={e=>patchPresentation({maxWidth:e.target.value})}/></label>
        </>}
      </div>
      {chosenData&&<p className="production-help">{chosenData.label}: {chosenData.milli/1000} {chosenData.unit}.
        {view==="bar"&&" Enter the axis limits in thousandths of this unit."}</p>}
      {bindingStudy&&<div className="production-plan-grid" aria-label="Measured output comparison">
        <div><strong>Saved output</strong><p className="measured-value">{currentBinding?outputLabel(currentBinding.baseline):
          currentNode?.kind==="text"?currentNode.text:currentNode?currentNode.width+" px":"No object selected"}</p></div>
        <div><strong>Proposed output</strong><p className="measured-value">{outputLabel(bindingStudy.binding.baseline)}</p></div>
      </div>}
      {bindError && <p className="production-help" role="status">{bindError}</p>}
      {bindingStudy&&!bindingStudy.changed&&<p className="production-help" role="status">This output matches its saved source and presentation.</p>}
      <div className="production-button-row">
        <button className="primary-button" disabled={!!bindError || !bindingStudy?.changed || editor.blocked}
          onClick={submitBinding}><Save size={14}/> {selectedBinding?"Update measured output":"Bind measured output"}</button>
        <button className="secondary-button" disabled={editor.blocked}
          onClick={()=>editor.edit(discardMeasuredPresentation(input,project,scene?.id??null))}>
          {selectedBinding?(currentBinding?"Use saved output":"Discard removed output draft"):"Clear new output draft"}
        </button>
        <button ref={outputLauncher} className="secondary-button" disabled={!scene || !currentNode}
          onClick={() => scene && currentNode && onOpenCanvas(
            {sceneId:scene.id,nodeId:currentNode.id,sceneTime:renderedTime}, returnView("output"))}>
          <ExternalLink size={14} aria-hidden="true"/> Edit Canvas objects</button>
      </div>
      {scene&&bindingStudy&&<section className="measured-section measured-comparison" aria-label="Measured output editorial study">
        <h4>Canvas comparison</h4>
        <label className="production-field"><span>Scene time ({renderedTime.toFixed(2)} s)</span>
          <input aria-label="Measured preview playhead" type="range" min={0} max={previewMax} step={frameStep}
            value={renderedTime} onChange={event=>onSeek(seconds(scene.start)+Number(event.target.value))}/></label>
        <div className="measured-previews">
          <figure><figcaption>Saved</figcaption>
            <SceneCompositionStudy scene={scene} frameRate={frameRate} cameraReframes={project.production_design?.camera_reframes} time={renderedTime} background="#0C1723" ink={inheritedTextInk(project.visual_language.palette)}
              label="Measured output before, saved Canvas"/>
          </figure>
          <figure><figcaption>Proposed</figcaption>
            <SceneCompositionStudy scene={bindingStudy.scene} frameRate={frameRate} cameraReframes={project.production_design?.camera_reframes} time={renderedTime} background="#0C1723" ink={inheritedTextInk(project.visual_language.palette)}
              label="Measured output after, proposed Canvas"/>
          </figure>
        </div>
      </section>}
      {sceneBindings.length>0 && <div className="production-capsule-list">
        {sceneBindings.map(binding=><article key={binding.id} aria-label={"Measured binding "+binding.id}>
          <header><strong>{scene?.nodes.find(node=>node.id===binding.node_id)?.name} ({binding.datum_key}, {binding.view.kind})</strong>
            <div className="production-button-row">
              <button className="secondary-button" onClick={()=>selectOutput(binding.id)}>Edit output</button>
              <button className="secondary-button" disabled={editor.blocked} onClick={()=>detach(binding.id)}>
                <Unlink size={14}/> Detach (keep Canvas)</button>
            </div></header>
          <p>{outputLabel(binding.baseline)} from {tables.find(table=>table.id===binding.table_id)?.label??"an unavailable source"}</p>
        </article>)}
      </div>}
    </section>
    {project.production_design?.last_measured_impact &&
      <p className="production-help" role="status">Latest revision changed {project.production_design.last_measured_impact.changed_keys.length} values.
        {" "}{project.production_design.last_measured_impact.scene_ids.length} scenes and{" "}
        {project.production_design.last_measured_impact.deliverable_ids.length} output profiles need review.</p>}
  </section>;
}
