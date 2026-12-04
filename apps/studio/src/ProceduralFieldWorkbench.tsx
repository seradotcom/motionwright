import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, ExternalLink, Save, Unlink } from "./studioIcons";
import type { CameraState, CanvasNode, Change, Project, Scene } from "./types";
import { seconds } from "./types";
import SceneCompositionStudy from "./SceneCompositionStudy";
import ProfileCompositionStudy from "./ProfileCompositionStudy";
import { inheritedTextInk } from "./canvasInheritedInk";
import { applyProceduralChange, proceduralGridDimensions, proceduralScopeLocks } from "./proceduralField";
import type { ProceduralConfig } from "./proceduralField";
import { proceduralConfig, rawProcedural, rawProceduralInfluence, rawProceduralPath, workbenchScope, workbenchHasWork } from "./creativeWorkbenchDraft";
import {craftAuthoringExample, type CraftDefinition} from "./craftLibrary";
import type { InfluenceRaw, ProceduralRaw, WorkbenchInput } from "./creativeWorkbenchDraft";
import { useCreativeWorkbenchDraft, WorkbenchDraftFeedback } from "./useCreativeWorkbenchDraft";

import { projectWorldPoint } from "./canvasCamera";
import { previewTransform } from "./canvasMotion";
import { sampledSceneCamera } from "./cameraReframe";
import { useSceneCaptureSourceImages } from "./useCaptureSourceImages";
import "./procedural-field-workspace.css";

export type ProceduralCanvasView = { nodeId: string | null; fullStage: boolean };
export type ProceduralCanvasResume = ProceduralCanvasView & { pattern: CraftDefinition | null };
type Preview = { project: Project; draft: ProceduralRaw; result: Project | null; error?: string; summary?: string };
type StageView = readonly [number, number, number, number];
const fullView: StageView = [0, 0, 1920, 1080];

function fittedField(camera: CameraState, nodes: CanvasNode[], time: number): StageView {
  const points = nodes.flatMap(node => {
    const pose = previewTransform(node, time);
    const center = projectWorldPoint(camera, pose.x + pose.width / 2, pose.y + pose.height / 2);
    if (!center) return [];
    const radius = Math.hypot(pose.width, pose.height) * camera.zoom / 2;
    return [{ x: center.x - radius, y: center.y - radius }, { x: center.x + radius, y: center.y + radius }];
  });
  if (!points.length) return fullView;
  const left = Math.min(...points.map(point => point.x)), right = Math.max(...points.map(point => point.x));
  const top = Math.min(...points.map(point => point.y)), bottom = Math.max(...points.map(point => point.y));
  const width = Math.min(1920, Math.ceil(Math.max(360, right - left, (bottom - top) * 16 / 9) * 1.16));
  const height = width * 9 / 16;
  return [
    Math.round(Math.max(0, Math.min(1920 - width, (left + right - width) / 2))),
    Math.round(Math.max(0, Math.min(1080 - height, (top + bottom - height) / 2))),
    width, height,
  ];
}

const previewIdentity="00000000-0000-4000-8000-000000000095";
type Props={project:Project;scene:Scene|null;catalogChoice?:CraftDefinition|null;displayProfile?:Project["deliverables"][number]|null;commit:(change:Change)=>Promise<Project>;busy:boolean;playhead:number;onSeek:(time:number)=>void;
  onOpenCanvas:(view:ProceduralCanvasView)=>void;resume?:ProceduralCanvasResume;onResumed?:()=>void;showsCraftContext?:boolean};
const dimensions=[
  ["seed","Integer seed",0,4294967295],
  ["count","Number of objects",1,64],
  ["columns","Columns",1,16],
  ["origin_x","Stage X",0,1920],
  ["origin_y","Stage Y",0,1080],
  ["area_width","Field width",1,1920],
  ["area_height","Field height",1,1080],
  ["size","Object size",4,128],
  ["opacity_percent","Opacity (%)",1,100],
  ["reveal_step_frames","Entrance interval (frames; 0 disables)",0,10],
  ["reveal_duration_frames","Entrance fade length (frames)",1,60],
] as const;
const influenceDimensions = [
  ["center_x", "Influence center X"], ["center_y", "Influence center Y"], ["radius", "Influence radius (px)"],
  ["offset_x", "Influence offset X"], ["offset_y", "Influence offset Y"], ["scale_percent", "Influence center scale (%)"],
  ["rotation_deg", "Influence static orientation (degrees)"],
] as const;
export default function ProceduralFieldWorkbench(props: Props) {
  return <ProceduralEditor key={workbenchScope(props.project,{kind:"procedural",sceneId:props.scene?.id??null})} {...props}/>;
}
function ProceduralEditor({project,scene,commit,busy,onOpenCanvas,displayProfile,catalogChoice,playhead,onSeek,resume,onResumed,showsCraftContext}:Props){
  const stored=project.production_design?.procedural_fields?.find(field=>field.scene_id===scene?.id);
  const editor=useCreativeWorkbenchDraft(project,{kind:"procedural",sceneId:scene?.id??null},commit,busy);
  const input=editor.draft.input as Extract<WorkbenchInput,{kind:"procedural"}>, draft=input.config;
  const setDraft=(update:(value:ProceduralRaw)=>ProceduralRaw)=>editor.edit({...input,config:update(draft)});
  const example=catalogChoice?craftAuthoringExample(catalogChoice):null;
  const influence = draft.influence ?? rawProceduralInfluence();
  const patchInfluence = (patch: Partial<Omit<InfluenceRaw, "enabled">>) =>
    setDraft(value => ({ ...value, influence: { ...(value.influence ?? rawProceduralInfluence()), ...patch } }));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [fullStage, setFullStage] = useState(resume?.fullStage ?? false);
  const [objectId, setObjectId] = useState(resume?.nodeId ?? "");
  const [outputOpen, setOutputOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const comparisonHeading = useRef<HTMLHeadingElement>(null);
  const canvasLauncher = useRef<HTMLButtonElement>(null);
  const [entry] = useState(resume);
  const entered = useRef(false);
  useLayoutEffect(() => {
    if (entered.current) return;
    entered.current = true;
    const target = entry ? canvasLauncher.current ?? heading.current : heading.current;
    target?.focus({ preventScroll: true });
    const context = !entry && showsCraftContext
      ? heading.current?.closest(".production-tool-content")?.querySelector(".craft-source-bar") : undefined;
    (context ?? target)?.scrollIntoView({ block: entry ? "nearest" : "start" });
    if (entry) onResumed?.();
  }, [entry, onResumed, showsCraftContext]);

  const locks = scene ? proceduralScopeLocks(project, scene.id, "save") : [];
  const lockLabels = [...new Set(locks.map(lock =>
    (lock.resource === "project:" + project.id ? "Project " : "Scene ") + lock.kind))];
  const authoringBlocked = Boolean(locks.length || scene?.renderer !== "motion-canvas");
  const images = useSceneCaptureSourceImages(project, scene?.id ?? null).images;
  const path = draft.path ?? rawProceduralPath();
  const patchPathPoint = (index: number, key: "x_percent" | "y_percent", value: string) =>
    setDraft(config => ({ ...config, path: { ...(config.path ?? rawProceduralPath()),
      points: (config.path ?? rawProceduralPath()).points.map((point, position) => position === index ? { ...point, [key]: value } : point) } }));
  const movePathPoint = (index: number, delta: number) => setDraft(config => {
    const path = config.path ?? rawProceduralPath(), points = [...path.points];
    [points[index], points[index + delta]] = [points[index + delta], points[index]];
    return { ...config, path: { ...path, points } };
  });
  useEffect(() => {
    if (!scene || authoringBlocked) return;
    let active = true;
    void Promise.resolve().then(async () => {
      const config = proceduralConfig(draft), proposed = structuredClone(project);
      await applyProceduralChange(proposed, { type: "upsert_procedural_field",
        instance_id: stored?.id ?? previewIdentity, scene_id: scene.id, config });
      const grid = proceduralGridDimensions(config);
      const summary = config.distribution === "adaptive_grid"
        ? String(grid.columns) + " columns × " + grid.rows + " rows, chosen from count and field size."
        : config.distribution === "path" ? config.path!.points.length + " control points" : undefined;
      if (active) setPreview({ project, draft, result: proposed, summary });
    }).catch((error: unknown) => {
      if (active) setPreview({ project, draft, result: null, error: error instanceof Error ? error.message : String(error) });
    });
    return () => { active = false; };
  }, [authoringBlocked, draft, project, scene, stored?.id]);

  const current = !authoringBlocked && preview?.project === project && preview.draft === draft ? preview : null;
  const proposedScene = current?.result?.scenes.find(value => value.id === scene?.id);
  const proposedField = current?.result?.production_design?.procedural_fields?.find(field => field.scene_id === scene?.id);
  const start = scene ? seconds(scene.start) : 0;
  const frame = displayProfile ? Number(displayProfile.frame_rate.den) / Number(displayProfile.frame_rate.num) : 1 / 30;
  const previewMax = scene ? Math.max(0, seconds(scene.duration) - frame) : 0;
  const time = Math.min(previewMax, Math.max(0, playhead - start));
  const objects = useMemo(() => stored && scene ? scene.nodes.filter(node => stored.baseline.some(item => item.id === node.id)) : [],
    [scene, stored]);
  const selectedObject = objects.find(node => node.id === objectId) ?? objects[0];
  const proposedIds = new Set(proposedField?.baseline.map(node => node.id));
  const camera = scene ? sampledSceneCamera(scene, project.production_design?.camera_reframes, time).camera : null;
  const view = !fullStage && camera ? fittedField(camera,
    [...objects, ...(proposedScene?.nodes.filter(node => proposedIds.has(node.id)) ?? [])], time) : fullView;
  const ink = inheritedTextInk(project.visual_language.palette);
  const background = "#0C1723";
  const studyProps = { frameRate: displayProfile?.frame_rate, cameraReframes: project.production_design?.camera_reframes,
    time, background, ink, imageSources: images, textOverrides: displayProfile?.text_overrides, viewBox: view };
  const canDetach = Boolean(scene && stored && !editor.blocked && !proceduralScopeLocks(project, scene.id, "detach").length);

  return <section className="production-plan procedural-workspace" aria-label="Procedural field designer">
    <header className="procedural-heading">
      <h2 ref={heading} tabIndex={-1}>Procedural field</h2>
      {!showsCraftContext && <p>{scene?.name ?? "Choose a working scene"}{displayProfile && <span>{displayProfile.name}</span>}</p>}
    </header>
    {lockLabels.length > 0 && <p className="procedural-lock" role="status">Field locked for editing. {lockLabels.join(", ")}.</p>}
    {scene && scene.renderer !== "motion-canvas" && <p role="status">Field generation requires a Motion Canvas scene.</p>}
    {example?.kind === "procedural" && (authoringBlocked || !workbenchHasWork(editor.draft)) && <div className="procedural-pattern">
      {!showsCraftContext && <strong>{catalogChoice?.title}</strong>}
      {stored ? <p className="production-help">Choose an empty field slot to load this pattern.</p> :
        <button type="button" className="secondary-button" disabled={authoringBlocked || editor.blocked}
          onClick={() => {
            setDraft(() => rawProcedural(example.config));
            comparisonHeading.current?.focus({ preventScroll: true });
          }}>Load library example</button>}
    </div>}
    <section className="procedural-comparison" aria-label="Procedural editorial preview">
      <div className="procedural-toolbar">
        <h3 ref={comparisonHeading} tabIndex={-1}>Editorial comparison</h3>
        <button type="button" className="secondary-button" onClick={() => setFullStage(value => !value)}>
          {fullStage ? "Fit field" : "Full stage"}
        </button>
      </div>
      <div className="procedural-previews">
        <figure><figcaption>Saved scene</figcaption><div className="procedural-stage">
          {scene ? <SceneCompositionStudy {...studyProps} scene={scene} label="Saved procedural scene"/> : <p>Choose a scene.</p>}
          {scene && scene.nodes.length === 0 && <p className="procedural-stage-empty">No saved objects</p>}
        </div></figure>
        <figure><figcaption>Proposed scene</figcaption><div className="procedural-stage">
          {proposedScene ? <SceneCompositionStudy {...studyProps} scene={proposedScene}
            label={"Procedural editorial preview, " + draft.distribution + " distribution, " + draft.count + " editable objects"}/>
          : <p role="status">{authoringBlocked ? "Preview unavailable for this scene." :
              current?.error ? "Resolve the field settings to preview the proposal." : "Checking field settings…"}</p>}
        </div></figure>
      </div>
      <label className="production-field procedural-clock"><span>Scene time {time.toFixed(2)} s</span>
        <input aria-label="Procedural preview playhead" type="range" min={0} max={previewMax}
          step={frame} value={time} disabled={!scene || !previewMax}
          onChange={event => onSeek(start + Number(event.target.value))}/>
      </label>
      {current?.summary && <p className="production-help" role="status">{current.summary}</p>}
      {current?.error && <p className="production-error" role="alert">{current.error}</p>}
      <div className="production-button-row">
        <button className="primary-button" disabled={editor.blocked || !proposedScene}
          onClick={() => void editor.send("save")}><Save size={14} aria-hidden="true"/>{stored?"Update procedural field":"Add procedural field"}</button>
        {objects.length > 1 && <select className="procedural-object-select" aria-label="Saved field object"
          value={selectedObject?.id ?? ""} onChange={event => setObjectId(event.target.value)}>
          {objects.map(node => <option key={node.id} value={node.id}>{node.name}</option>)}
        </select>}
        <button className="secondary-button" ref={canvasLauncher} disabled={!scene?.nodes.length}
          onClick={() => onOpenCanvas({ nodeId: selectedObject?.id ?? scene?.nodes[0]?.id ?? null, fullStage })}>
          <ExternalLink size={14} aria-hidden="true"/> Edit individual objects
        </button>
      </div>
    </section>
    <WorkbenchDraftFeedback editor={editor} project={project}/>
    {displayProfile && scene && <details className="detail-disclosure procedural-details" open={outputOpen}
      onToggle={event => setOutputOpen(event.currentTarget.open)}>
      <summary><ChevronRight size={14} aria-hidden="true"/> Output layout</summary>
      {outputOpen && <section aria-label="Procedural output layout">
        <p className="production-help">Editorial preview for {displayProfile.name}. Native preview provides rendered pixels.</p>
        {current?.result && proposedScene && <ProfileCompositionStudy project={current.result} scene={proposedScene}
          profile={displayProfile} time={time} label="Procedural output profile study"/>}
      </section>}
    </details>}
    <fieldset className="procedural-settings" aria-label="Field settings" disabled={authoringBlocked}>
    <div className="production-plan-grid">
      <label className="production-field"><span>Distribution</span>
        <select aria-label="Procedural distribution" value={draft.distribution}
          onChange={e=>setDraft(v=>({...v,distribution:e.target.value as ProceduralConfig["distribution"],
            ...(e.target.value === "path" ? { path: v.path ?? rawProceduralPath() } : {})}))}>
          <option value="grid">Grid</option>
          <option value="adaptive_grid">Adaptive grid</option>
          <option value="path">Path</option>
          <option value="staggered">Staggered</option>
          <option value="scatter">Scatter</option>
          <option value="radial">Radial</option>
          <option value="spiral">Spiral</option>
        </select>
      </label>
      <label className="production-field"><span>Primitive</span>
        <select aria-label="Procedural primitive" value={draft.shape??"square"}
          onChange={e=>setDraft(v=>({...v,shape:e.target.value as NonNullable<ProceduralConfig["shape"]>}))}>
          <option value="square">Square</option>
          <option value="circle">Circle</option>
        </select>
      </label>
      {dimensions.filter(([key]) => key === "count" || key === "size").map(([key,label])=>
        <label className="production-field" key={key}><span>{label}</span>
          <input aria-label={label} type="text" inputMode="numeric" value={draft[key]}
            onChange={event => setDraft(value => ({...value,[key]:event.target.value}))}/>
        </label>)}
    </div>
    <details className="detail-disclosure procedural-details"><summary><ChevronRight size={14} aria-hidden="true"/> Placement</summary>
      <div className="production-plan-grid">
        <label className="production-field"><span>Fill (#RRGGBB)</span>
          <input aria-label="Procedural fill" value={draft.fill} maxLength={7}
            onChange={event => setDraft(value => ({...value,fill:event.target.value}))}/>
        </label>
        {dimensions.filter(([key]) => !["count","size","reveal_step_frames","reveal_duration_frames"].includes(key)).map(([key,label])=>
          <label className="production-field" key={key}><span>{label}</span>
            <input aria-label={label} type="text" inputMode="numeric" value={draft[key]}
              onChange={event => setDraft(value => ({...value,[key]:event.target.value}))}/>
          </label>)}
      </div>
      {draft.opacity_percent !== "100" && <p className="production-help">Native Film requires 100% base opacity.</p>}
    </details>
    <details className="detail-disclosure procedural-details"><summary><ChevronRight size={14} aria-hidden="true"/> Entrance</summary>
      <div className="production-plan-grid">
        {dimensions.filter(([key]) => key === "reveal_step_frames" || key === "reveal_duration_frames").map(([key,label])=>
          <label className="production-field" key={key}><span>{label}</span>
            <input aria-label={label} type="text" inputMode="numeric" value={draft[key]}
              onChange={event => setDraft(value => ({...value,[key]:event.target.value}))}/>
          </label>)}
      </div>
    </details>
    {draft.distribution === "adaptive_grid" && <p className="production-help">Rows and columns adapt together to the number of objects and the field width and height.
      Replan delivery profiles also choose the row and column rhythm for their output aspect. Crop profiles retain the source arrangement.
      The manual Columns value is retained for Grid, Staggered and Scatter. An arrangement that cannot fit the requested object size is refused.</p>}
    {draft.path && <section className="procedural-property-section" aria-label="Procedural editable path">
      <h3>Editable path</h3>
      <p className="production-help">Place 2–16 control points using whole percentages of the field. Objects are spaced along straight segments;
        their centers stay inside the field with room for the object size. This profile authors polylines, with whole-pixel object positions.</p>
      <label className="production-check"><input type="checkbox" aria-label="Closed procedural path"
        checked={path.closed} disabled={draft.distribution !== "path"}
        onChange={event => setDraft(config => ({ ...config, path: { ...(config.path ?? rawProceduralPath()), closed: event.target.checked } }))}/>
        Close the path (at least three points)</label>
      <div className="production-plan-grid">
        {path.points.map((point, index) => <fieldset className="production-approval" key={index} disabled={draft.distribution !== "path"}>
          <legend>Point {index + 1}</legend>
          {(["x_percent", "y_percent"] as const).map(key => <label className="production-field" key={key}>
            <span>{key === "x_percent" ? "X" : "Y"} (%)</span>
            <input aria-label={`Path point ${index + 1} ${key === "x_percent" ? "X" : "Y"} (%)`}
              type="text" inputMode="numeric" maxLength={128} value={point[key]}
              onChange={event => patchPathPoint(index, key, event.target.value)}/>
          </label>)}
          <div className="production-button-row">
            <button className="secondary-button" aria-label={`Move path point ${index + 1} earlier`} disabled={index === 0}
              onClick={() => movePathPoint(index, -1)}>Earlier</button>
            <button className="secondary-button" aria-label={`Move path point ${index + 1} later`} disabled={index === path.points.length - 1}
              onClick={() => movePathPoint(index, 1)}>Later</button>
            <button className="secondary-button" aria-label={`Remove path point ${index + 1}`}
              disabled={path.points.length <= (path.closed ? 3 : 2)}
              onClick={() => setDraft(config => ({ ...config, path: { ...(config.path ?? rawProceduralPath()),
                points: (config.path ?? rawProceduralPath()).points.filter((_, position) => position !== index) } }))}>Remove</button>
          </div>
        </fieldset>)}
      </div>
      <button className="secondary-button" disabled={draft.distribution !== "path" || path.points.length >= 16}
        onClick={() => setDraft(config => ({ ...config, path: { ...(config.path ?? rawProceduralPath()),
          points: [...(config.path ?? rawProceduralPath()).points, { x_percent: "50", y_percent: "100" }] } }))}>Add path point</button>
      {draft.distribution !== "path" && <>
        <p role="status" className="production-help">The inactive path remains in this local draft. Saving another distribution does not save or erase these control points.</p>
        <button className="secondary-button" onClick={() => setDraft(config => {
          const { path: _path, ...other } = config; return other;
        })}>Discard inactive path draft</button>
      </>}
    </section>}
    <section className="procedural-property-section" aria-label="Procedural influence field">
      <h3>Influence field</h3>
      <p className="production-help">Shape a bounded region of the original object centers. Move, resize, orient and tint the affected objects together;
        objects outside the region keep their generated values. Existing individual edits are checked before updating.</p>
      <label className="production-check"><input type="checkbox" aria-label="Enable influence field" checked={draft.influence?.enabled ?? false}
        onChange={event => setDraft(value => ({ ...value, influence: { ...(value.influence ?? rawProceduralInfluence()), enabled: event.target.checked } }))}/>
        Apply an influence field</label>
      {draft.influence && <>
        <div className="production-plan-grid">
          <label className="production-field"><span>Influence shape</span>
            <select aria-label="Influence shape" value={influence.shape} disabled={!influence.enabled}
              onChange={event => patchInfluence({ shape: event.target.value as InfluenceRaw["shape"] })}>
              <option value="radial">Radial region</option><option value="horizontal">Horizontal distance from center</option><option value="vertical">Vertical distance from center</option>
            </select>
          </label>
          <label className="production-field"><span>Influence falloff</span>
            <select aria-label="Influence falloff" value={influence.falloff} disabled={!influence.enabled}
              onChange={event => patchInfluence({ falloff: event.target.value as InfluenceRaw["falloff"] })}>
              <option value="linear">Linear falloff</option><option value="smoothstep">Smooth falloff</option>
            </select>
          </label>
          {influenceDimensions.map(([key, label]) => <label className="production-field" key={key}><span>{label}</span>
            <input aria-label={label} type="text" inputMode="numeric" maxLength={128} disabled={!influence.enabled} value={influence[key]}
              onChange={event => patchInfluence({ [key]: event.target.value })}/>
          </label>)}
          <label className="production-field"><span>Influence center fill</span><input aria-label="Influence center fill" value={influence.fill} maxLength={7}
            disabled={!influence.enabled} onChange={event => patchInfluence({ fill: event.target.value })}/></label>
        </div>
        <p className="production-help">Center values fade toward the unchanged field at the radius. Objects must remain between 4 and 128 pixels and fit the authored stage.
          Each object keeps its orientation throughout its entrance.</p>
        {!influence.enabled && <p className="production-help" role="status">Disabled influence values remain in this local draft. Saving removes the influence from the generator while preserving those fields for further editing.</p>}
      </>}
    </section>
    </fieldset>
    {stored && <div className="procedural-detach">
      <button className="secondary-button" disabled={!canDetach} onClick={() => void editor.send("detach")}>
        <Unlink size={14} aria-hidden="true"/> Detach generator (keep objects)
      </button>
    </div>}
  </section>;
}
