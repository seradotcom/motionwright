import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ArrowLeft, ArrowUpRight, GitCompareArrows } from "./studioIcons";
import { lastFramingTime } from "./deliveryNavigation";
import SceneCompositionStudy from "./SceneCompositionStudy";
import { inheritedTextInk } from "./canvasInheritedInk";
import { seconds } from "./types";
import { BranchRecovery, useBranchDraft } from "./useBranchDraft";
import { branchUnknown } from "./branchDraft";
import { unavailableBranchCombination } from "./branchCombinationDraft";
import type { BranchCombinationCapability } from "./branchCombinationDraft";
import type { BranchCombinationField, CanvasNode, Change, Project } from "./types";
import { Button, DisclosureChevron } from "./ui";

export interface CombinationCanvasTarget {
  sceneId: string;
  nodeId: string;
  sceneTime: number;
  profileId: string;
  comparing: boolean;
  page: number;
}

export interface CombinationNavigation {
  open: (target: CombinationCanvasTarget) => void;
  resume?: CombinationCanvasTarget;
  onResumed: () => void;
}

const labels: Record<BranchCombinationField,string> = {transform:"Composition",style:"Style",motion:"Motion"};
const choices = ["transform","style","motion"] as const;
const PAGE_SIZE=12;
function FieldValue({node,field}:{node:CanvasNode|undefined;field:BranchCombinationField}) {
  if(!node)return <p>Object missing in this source. The retained choice has not been removed.</p>;
  if (field === "motion") return node.keyframes.length ? <ol className="branch-combination-keyframes">
    {node.keyframes.map((key, index) => <li key={index}>
      <strong>{key.property} at {key.at.num}/{key.at.den} s</strong>
      <span>{key.value} ({key.interpolation.replaceAll("_", " ")})</span>
    </li>)}
  </ol> : <p>No authored keyframes.</p>;
  const values=field==="style"?Object.entries(node.style):Object.entries({x:node.x,y:node.y,width:node.width,height:node.height,rotation_deg:node.rotation_deg,opacity:node.opacity});
  return <dl>{values.map(([name,value])=><div key={name}><dt>{name.replaceAll("_"," ")}</dt><dd>{value===null?"None":String(value)}</dd></div>)}</dl>;
}

export default function BranchCombinationEditor({
  project, commit, capability = unavailableBranchCombination, playhead = 0, onSeek, navigation, entryHeading,
}: {
  project: Project;
  commit: (change: Change) => Promise<Project>;
  capability?: BranchCombinationCapability;
  playhead?: number;
  onSeek?: (absoluteSeconds: number) => void;
  navigation?: CombinationNavigation;
  entryHeading?: RefObject<HTMLHeadingElement | null>;
}) {
  const resume = navigation?.resume;
  const [opening,setOpening]=useState(false),[openError,setOpenError]=useState<string|null>(null),[page,setPage]=useState(resume?.page ?? 0);
  const [localTime,setLocalTime]=useState(resume?.sceneTime ?? 0),[profileId,setProfileId]=useState(resume?.profileId ?? "");
  const [collapsed, setCollapsed] = useState(false);
  const [comparing, setComparing] = useState(resume?.comparing ?? false);
  const localHeading = useRef<HTMLHeadingElement>(null);
  const heading = entryHeading ?? localHeading;
  const savedStudy = useRef<HTMLDivElement>(null);
  const revealSavedStudy = useRef(false);
  const launcher = useRef<HTMLButtonElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const picker = useRef<HTMLFieldSetElement>(null);
  const focusAfterToggle = useRef<"heading" | "launcher" | null>(null);
  const editor=useBranchDraft(project,commit,opening,capability),draft=editor.session.draft,raw=draft.combination;
  const base=project.branches.find(branch=>branch.id===project.active_branch);
  const donors=project.branches.filter(branch=>branch.id!==project.active_branch&&project.branch_workspaces.some(w=>w.branch_id===branch.id));
  const donor=donors.find(branch=>branch.id===raw?.donorBranchId);
  const saved=project.branch_workspaces.find(w=>w.branch_id===raw?.donorBranchId)?.current_state;
  const scene=project.scenes.find(item=>item.id===raw?.sceneId),other=saved?.scenes.find(item=>item.id===raw?.sceneId);
  const count=scene?.nodes.length??0,pages=Math.max(1,Math.ceil(count/PAGE_SIZE)),safePage=Math.min(page,pages-1);
  const candidate=raw?.completed?project.branches.find(branch=>branch.id===raw.candidateId):undefined;
  const takeLocked=!!project.production_design?.narration_take_lock;
  const unavailable = capability.status === "unavailable";
  const profile=project.deliverables.find(item=>item.id===profileId)??project.deliverables[0];
  const maxTime = scene ? lastFramingTime(seconds(scene.duration)) : 0;
  const time = scene ? Math.max(0, Math.min(maxTime, onSeek ? playhead - seconds(scene.start) : localTime)) : 0;
  const surface=(palette:Project["visual_language"]["palette"])=>palette.find(token=>["surface","background"].includes(token.name.toLowerCase()))?.value??"#0F1216";
  const preview = editor.combinationPreview;
  const candidateById = useMemo(() => new Map(preview?.preview.after.map(node => [node.id, node])), [preview]);
  const candidateNodes = useMemo(() => preview && scene?.nodes.map(node => candidateById.get(node.id) ?? node), [scene, preview, candidateById]);
  const expanded = Boolean(raw) && !collapsed;

  useLayoutEffect(() => {
    if (!expanded || !resume) return;
    const exact = picker.current?.querySelector<HTMLButtonElement>(
      '[data-combination-object="' + CSS.escape(resume.nodeId) + '"]',
    );
    (exact ?? heading.current)?.focus();
    navigation?.onResumed();
  }, [expanded, navigation, resume]);

  useLayoutEffect(() => {
    const target = focusAfterToggle.current === "heading" && expanded ? heading.current
      : focusAfterToggle.current === "launcher" && !expanded ? launcher.current : null;
    if (target) {
      focusAfterToggle.current = null;
      target.focus();
    }
  }, [expanded]);

  useLayoutEffect(() => {
    if (preview) previewHeading.current?.focus();
  }, [preview]);

  useLayoutEffect(() => {
    if (!revealSavedStudy.current) return;
    revealSavedStudy.current = false;
    if (scene && other) savedStudy.current?.querySelector("figure")?.scrollIntoView({ block: "nearest" });
  }, [scene, other]);
  function toggle(nodeId:string,field:BranchCombinationField) {
    if(!raw)return;
    const selected=raw.picks.some(pick=>pick.node_id===nodeId&&pick.field===field);
    editor.editCombination({picks:selected?raw.picks.filter(pick=>!(pick.node_id===nodeId&&pick.field===field)):[...raw.picks,{node_id:nodeId,field}]});
  }
  async function openCandidate() {
    if(!candidate||opening||editor.busy||branchUnknown(draft)||takeLocked)return;
    setOpening(true);setOpenError(null);
    try {await commit({type:"checkout_branch",branch_id:candidate.id});}
    catch(reason){setOpenError(reason instanceof Error?reason.message:String(reason));}
    finally{setOpening(false);}
  }
  return <section className="branch-combination" aria-label="Combine editable alternatives">
    <header className="branch-combination-header">
      <div>
        <h3 ref={heading} tabIndex={-1}>Combine alternatives</h3>
        <p>Bring selected fields from a saved branch into a new candidate.</p>
      </div>
      {expanded ? <Button size="compact" className="button compact" onClick={() => {
        focusAfterToggle.current = "launcher";
        setCollapsed(true);
      }}><ArrowLeft size={14} aria-hidden="true" /> Back to alternatives</Button>
      : <Button size="compact" ref={launcher} className="button compact"
        disabled={!raw && (editor.busy || branchUnknown(draft) || !!editor.session.backupError)}
        onClick={() => {
          focusAfterToggle.current = "heading";
          if (raw) setCollapsed(false);
          else editor.startCombination();
        }}>{raw ? "Resume combination draft" : "Start a combination draft"}</Button>}
    </header>
    {!raw || !expanded ? <>
      {((!raw && draft.name) || editor.session.recoveryProblem || editor.session.backupError || branchUnknown(draft)) &&
        <BranchRecovery editor={editor} />}
    </> : <>
      <div className="branch-combination-controls">
        <div className="branch-combination-base"><span className="field-label">Base strategy</span><strong>{base?.name ?? "Unavailable active branch"}</strong>
          <small>Saved at r{base?.head_revision ?? project.revision}</small></div>
        <label><span className="field-label">Donor strategy</span>
          <select aria-label="Combination donor branch" value={raw.donorBranchId} onChange={event => {
            revealSavedStudy.current = Boolean(raw.sceneId);
            editor.editCombination({ donorBranchId: event.target.value });
          }}>
            <option value="">Choose a saved alternative</option>
            {raw.donorBranchId&&!donor&&<option value={raw.donorBranchId}>Retained donor unavailable ({raw.donorBranchId})</option>}
            {donors.map(branch=><option key={branch.id} value={branch.id}>{branch.name} (r{branch.head_revision})</option>)}
          </select></label>
        <label><span className="field-label">Scene to combine</span>
          <select aria-label="Combination scene" value={raw.sceneId} onChange={event => {
            const sceneId = event.target.value;
            const next = project.scenes.find(item => item.id === sceneId);
            revealSavedStudy.current = Boolean(raw.donorBranchId);
            editor.editCombination({sceneId});
            setPage(0);
            setLocalTime(0);
            if (next && (playhead < seconds(next.start) || playhead >= seconds(next.start) + seconds(next.duration))) {
              onSeek?.(seconds(next.start));
            }
          }}>
            <option value="">Choose a scene</option>
            {raw.sceneId&&!scene&&<option value={raw.sceneId}>Retained scene unavailable ({raw.sceneId})</option>}
            {project.scenes.map(item=><option key={item.id} value={item.id}>{item.name}{saved&&!saved.scenes.some(s=>s.id===item.id)?" (absent from donor)":""}</option>)}
          </select></label>
      </div>
      {scene && profile && <section className="branch-combination-stage" aria-label="Saved source studies">
        <header className="branch-combination-header">
          <div>
            <h4>Saved compositions</h4>
            <p>Authored 1920 × 1080 stage with profile text overrides. Native frames are verified separately.</p>
          </div>
          {other && <Button size="compact" className="button compact" aria-pressed={comparing}
            onClick={() => setComparing(!comparing)}><GitCompareArrows size={14} aria-hidden="true" /> Compare</Button>}
        </header>
        <div className="branch-combination-controls branch-combination-clock">
          <label><span className="field-label">Comparison profile</span>
            <select aria-label="Combination comparison profile" value={profile.id} onChange={event => setProfileId(event.target.value)}>
              {project.deliverables.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label><span className="field-label">Scene time <output>{time.toFixed(3)} s</output></span>
            <input aria-label="Combination comparison time" type="range" min="0" max={maxTime} step="0.001" value={time}
              onChange={event => {
                const value = Number(event.target.value);
                setLocalTime(value);
                onSeek?.(seconds(scene.start) + value);
              }}/>
          </label>
        </div>
        <div className="branch-combination-studies" ref={savedStudy}>
          <figure><figcaption>Current base</figcaption><SceneCompositionStudy scene={scene} frameRate={profile.frame_rate}
            cameraReframes={project.production_design?.camera_reframes} time={time} background={surface(project.visual_language.palette)}
            ink={inheritedTextInk(project.visual_language.palette)} textOverrides={profile.text_overrides} label="Combination base source study"/></figure>
          {comparing && saved && other && <figure><figcaption>Saved donor</figcaption>
            {time < seconds(other.duration) ? <SceneCompositionStudy scene={other} frameRate={profile.frame_rate}
              cameraReframes={saved.production_design?.camera_reframes} time={time} background={surface(saved.visual_language.palette)}
              ink={inheritedTextInk(saved.visual_language.palette)} textOverrides={profile.text_overrides} label="Combination donor source study"/>
              : <p className="branch-combination-no-frame">The saved donor ends at {seconds(other.duration).toFixed(3)} s.</p>}
          </figure>}
        </div>
      </section>}
      {scene && <fieldset className="branch-combination-picker" ref={picker}>
        <legend>Choose donor fields for existing objects</legend>
        <p>Unselected fields stay with the base. Choosing Motion replaces all keyframes for that object.</p>
        {scene.nodes.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE).map(node => {
          const inDonor = other?.nodes.some(item => item.id === node.id) ?? false;
          return <div className="branch-combination-object" key={node.id}>
            <div className="branch-combination-object-heading"><strong>{node.name}</strong>
              {other && !inDonor && <small>Missing from donor</small>}
              {profile && navigation && <Button size="compact" className="button compact branch-combination-inspect"
                data-combination-object={node.id} aria-label={"Open base " + node.name + " in Canvas"}
                onClick={() => navigation.open({
                  nodeId: node.id, sceneId: scene.id, sceneTime: time, profileId: profile.id, comparing, page: safePage,
                })}><ArrowUpRight size={14} aria-hidden="true" /> Base in Canvas</Button>}
            </div>
            <div className="branch-combination-field-options">
              {choices.map(field => {
                const checked = raw.picks.some(pick => pick.node_id === node.id && pick.field === field);
                return <label key={field}><input type="checkbox"
                  aria-label={"Use donor " + field + " for " + node.name} checked={checked} disabled={!checked && !inDonor}
                  onChange={() => toggle(node.id, field)}/>{labels[field]}</label>;
              })}
            </div>
          </div>;
        })}
        <p role="status">Objects {count ? safePage * PAGE_SIZE + 1 : 0}–{Math.min((safePage + 1) * PAGE_SIZE, count)} of {count}. {raw.picks.length} retained field choices.</p>
        {pages > 1 && <div className="branch-combination-actions">
          <Button size="compact" className="button compact" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Previous objects</Button>
          <Button size="compact" className="button compact" disabled={safePage === pages - 1} onClick={() => setPage(safePage + 1)}>Next objects</Button>
        </div>}
      </fieldset>}
      {!!raw.picks.length&&!preview&&<div className="branch-combination-fields" aria-label="Combination source fields">
        {raw.picks.map((pick,index)=>{
          const current=scene?.nodes.find(node=>node.id===pick.node_id),donated=other?.nodes.find(node=>node.id===pick.node_id);
          return <details key={pick.node_id+pick.field+index}><summary><DisclosureChevron />{current?.name ?? pick.node_id} ({labels[pick.field]})</summary>
            <h4>Current base</h4><FieldValue node={current} field={pick.field}/>
            <h4>Saved donor</h4><FieldValue node={donated} field={pick.field}/>
            <Button size="compact" className="button compact" onClick={()=>editor.editCombination({picks:raw.picks.filter((_,i)=>i!==index)})}>Remove this retained choice</Button>
          </details>;
        })}
      </div>}
      <div className="branch-combination-candidate-inputs">
        <label><span className="field-label">Candidate name</span>
          <input aria-label="Combination candidate name" value={draft.name} onChange={event=>editor.edit(event.target.value)}/></label>
        <label><span className="field-label">Reason for this combination</span>
          <textarea aria-label="Combination reason" rows={2} value={raw.rationale}
            onChange={event=>editor.editCombination({rationale:event.target.value})}/></label>
      </div>
      <div className="branch-combination-actions">
        <Button size="compact" className="button compact"
          disabled={editor.busy || editor.previewingCombination || !editor.combinationAvailable || branchUnknown(draft) || !!raw.completed || editor.conflict}
          onClick={()=>void editor.previewCombination()}>{editor.previewingCombination ? "Reading source preview…" : "Read canonical combination preview"}</Button>
        {unavailable && <p role="status">Canonical preview requires Desktop. Your draft is kept here.</p>}
      </div>
      {preview && <section className="branch-combination-preview" aria-label="Canonical combination preview">
        <header>
          <h4 ref={previewHeading} tabIndex={-1}>Reviewed source changes at r{preview.source.revision}</h4>
          <p>{preview.preview.after.length} {preview.preview.after.length === 1 ? "object" : "objects"} checked.</p>
        </header>
        <div className="branch-combination-preview-body">
          {scene && profile && candidateNodes && <figure>
            <figcaption>Candidate at {time.toFixed(3)} s</figcaption>
            <SceneCompositionStudy scene={scene} frameRate={profile.frame_rate} nodes={candidateNodes}
              cameraReframes={project.production_design?.camera_reframes} time={time}
              background={surface(project.visual_language.palette)} ink={inheritedTextInk(project.visual_language.palette)}
              textOverrides={profile.text_overrides} label="Combination candidate source study"/>
          </figure>}
          <div className="branch-combination-fields" aria-label="Exact field changes">
            {raw.picks.map((pick, index) => {
              const before = preview.preview.before.find(node => node.id === pick.node_id);
              const after = candidateById.get(pick.node_id);
              return <details key={pick.node_id + pick.field} open={index === 0 || undefined}>
                <summary><DisclosureChevron />{before?.name ?? pick.node_id} ({labels[pick.field]})</summary>
                <div className="branch-combination-exact-values">
                  <div><h5>Before</h5><FieldValue node={before} field={pick.field}/></div>
                  <div><h5>Candidate</h5><FieldValue node={after} field={pick.field}/></div>
                </div>
              </details>;
            })}
          </div>
        </div>
      </section>}
      <div className="branch-combination-actions">
        <Button variant="primary" className="button button-primary" disabled={!editor.canSaveCombination}
          onClick={()=>void editor.saveCombination()}>Create inactive combined candidate</Button>
      </div>
      {candidate&&<section aria-label="Saved combined candidate"><p>Saved branch: <strong>{candidate.name}</strong>. The current source branch remains active.</p>
        {takeLocked&&<p role="status">The recorded narration currently blocks branch checkout. The candidate remains saved; its source has not been activated.</p>}
        <Button size="compact" className="button compact" disabled={editor.busy||takeLocked||branchUnknown(draft)} onClick={()=>void openCandidate()}>Open saved combined candidate</Button>
        <Button size="compact" className="button compact" disabled={editor.busy||branchUnknown(draft)} onClick={() => {
          editor.startCombination();
          setPage(0);
          heading.current?.focus();
        }}>Keep this copy and start another candidate</Button>
      </section>}
      {openError&&<p role="alert">{openError}</p>}
      <BranchRecovery editor={editor}/>
    </>}
  </section>;
}
