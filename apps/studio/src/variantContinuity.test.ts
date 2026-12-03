import { describe, expect, it } from "vitest";
import { applyChange } from "./api";
import type { MeasuredTable } from "./measuredData";
import { fixtureProject } from "./fixture";
import { inspectVariantContinuity } from "./variantContinuity";
import { emptyNarrativeEditing } from "./narrativeEditing";
import { localizedVoiceConflict } from "./localizedVoice";
import type { Project, DeliverableProfile } from "./types";
import type { ProductionPlan } from "./creativeProduction";

const SHA="a".repeat(64);
function source(): Project {
  const project=structuredClone(fixtureProject);
  project.locks=[];
  project.audio.transcript=[];
  project.narrative.protected_sections=[];
  project.brief.claims=[];
  const plan:ProductionPlan={
    objective:"An original product film",audience:"Technical reviewers",
    concept:"Show native semantic action and its evidence.",
    reference_constraints:[],exclusions:[],
    shots:project.scenes.map(scene=>({
      scene_id:scene.id,purpose:scene.objective,claim_ids:[],asset_ids:[],
      evidence_kind:"graphic_study",
    })),clock:{kind:"timeline"},approval:null,
  };
  project.production_design={
    plan,heroes:[],capsules:[],patches:[],brand_profile:null,
    taste_profile:null,brand_exceptions:[],project_decisions:[],
  };
  return project;
}
function variant(project:Project):DeliverableProfile {
  return { ...structuredClone(project.deliverables[0]), captions: false };
}
function addedClaim(project:Project,sceneIndex:number,kind:"manual"|"source"="manual") {
  const claimId=crypto.randomUUID();
  const sourceId=crypto.randomUUID();
  project.assets.push({
    id:sourceId,name:"Actual authorized capture.png",media_type:"image/png",
    content_sha256:SHA,source_revision:"synthetic-test-only",
  });
  project.brief.claims.push({
    id:claimId,text:"A user-authored product behavior claim",
    source:kind==="source"?{kind:"asset",asset_id:sourceId}:{kind:"manual_note",label:"Unverified testimony"},
    context:"not yet independently reviewed",source_revision:"test-input",
  });
  const shot=project.production_design!.plan!.shots[sceneIndex];
  shot.claim_ids.push(claimId);
  shot.asset_ids.push(sourceId);
  shot.evidence_kind=kind==="source"?"real_capture":"graphic_study";
  return {claimId,sourceId};
}

describe("MW05-E14-02 source-bound narrative variant continuity",()=>{
  it("reports a pristine exact 36-second project cut without pretending to approve its media",()=>{
    const p=source(),profile=variant(p);
    const original=structuredClone(p);
    const result=inspectVariantContinuity(p,profile);
    expect(result.verdict).toBe("NO_AUTOMATED_FLAGS");
    expect(result.selected_scene_ids).toEqual(p.scenes.map(s=>s.id));
    expect(result.total_duration).toEqual({num:"36",den:"1"});
    expect(result.omitted_scene_ids).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(p).toEqual(original);
  });
  it("abstains from claim coverage when no production plan is stored",()=>{
    const p=source();p.production_design!.plan=null;
    const result=inspectVariantContinuity(p,variant(p));
    expect(result.verdict).toBe("EDITOR_REVIEW_REQUIRED");
    expect(result.findings.map(x=>x.code)).toContain("PLAN_NOT_ADMITTED");
    expect(result.findings.map(x=>x.code)).toContain("SHOT_INTENT_UNKNOWN");
  });
  it("finds a source-scene removal that loses the only authored claim",()=>{
    const p=source();const {claimId}=addedClaim(p,3);
    const profile=variant(p);profile.included_scene_ids=p.scenes.slice(0,2).map(s=>s.id);
    const report=inspectVariantContinuity(p,profile);
    expect(report.selected_scene_ids).toHaveLength(2);
    expect(report.total_duration).toEqual({num:"16",den:"1"});
    expect(report.omitted_scene_ids).toEqual(p.scenes.slice(2).map(s=>s.id));
    expect(report.omitted_claim_ids).toEqual([claimId]);
    expect(report.findings.find(x=>x.code==="CLAIM_LOST")?.claim_id).toBe(claimId);
  });
  it("does not lose a claim when another retained scene still supports it",()=>{
    const p=source();const {claimId}=addedClaim(p,3,"source");
    p.production_design!.plan!.shots[0].claim_ids.push(claimId);
    p.production_design!.plan!.shots[0].asset_ids.push(p.brief.claims[0].source!.kind==="asset"?
      (p.brief.claims[0].source as {kind:"asset";asset_id:string}).asset_id:"");
    p.production_design!.plan!.shots[0].evidence_kind="real_capture";
    const profile=variant(p);profile.included_scene_ids=p.scenes.slice(0,2).map(s=>s.id);
    expect(inspectVariantContinuity(p,profile).omitted_claim_ids).toEqual([]);
  });
  it("rejects unrelated media even when both assets have valid hashes",()=>{
    const p=source();addedClaim(p,0,"source");
    p.production_design!.plan!.shots[0].asset_ids=[p.assets[1].id];
    const report=inspectVariantContinuity(p,variant(p));
    expect(report.findings.map(f=>f.code)).toContain("CLAIM_NOT_SOURCE_BOUND");
  });
  it("labels authored graphic studies as insufficient real-product evidence",()=>{
    const p=source();addedClaim(p,0,"manual");
    const result=inspectVariantContinuity(p,variant(p));
    expect(result.findings.map(x=>x.code)).toContain("CLAIM_NOT_SOURCE_BOUND");
    expect(result.verdict).toBe("EDITOR_REVIEW_REQUIRED");
  });
  it("preserves source identity but never independently verifies the factual claim",()=>{
    const p=source();const {claimId}=addedClaim(p,0,"source");
    const result=inspectVariantContinuity(p,variant(p));
    expect(result.retained_claim_ids).toContain(claimId);
    expect(result.findings.map(x=>x.code)).not.toContain("CLAIM_NOT_SOURCE_BOUND");
    expect(result.verdict).toBe("NO_AUTOMATED_FLAGS");
  });
  it("does not treat an audio-only source as observed image capture",()=>{
    const p=source();const {claimId,sourceId}=addedClaim(p,0,"source");
    p.assets.find(a=>a.id===sourceId)!.media_type="audio/wav";
    const result=inspectVariantContinuity(p,variant(p));
    expect(result.retained_claim_ids).toContain(claimId);
    expect(result.findings.map(x=>x.code)).toContain("CLAIM_NOT_SOURCE_BOUND");
  });
  it("traces the measured binding to the same retained shot and exact declared data source",async()=>{
    const p=source();
    p.schema_version=2; p.branch_workspaces=[]; p.reviews=[]; p.merges=[];
    const scene=p.scenes[0],node=scene.nodes.find(item=>item.kind==="text")!;
    scene.renderer="motion-canvas";
    const {claimId,sourceId}=addedClaim(p,0,"source");
    const asset=p.assets.find(item=>item.id===sourceId)!;
    asset.media_type="application/json";
    p.production_design!.plan!.shots[0].evidence_kind="graphic_study";
    const updatedAsset={...asset,id:crypto.randomUUID(),content_sha256:"c".repeat(64)};
    p.assets.push(updatedAsset);
    const table:MeasuredTable={
      schema:"motionwright.measured-table/1",id:crypto.randomUUID(),label:"Measured latency",
      version:1,source_asset_id:sourceId,source_sha256:SHA,
      rows:[{key:"duration",label:"Duration",milli:375000,unit:"milliseconds"}],
    };
    const registered=await applyChange(p,{type:"upsert_measured_table",table});
    const bound=await applyChange(registered,{type:"upsert_measured_binding",binding_id:crypto.randomUUID(),
      scene_id:scene.id,node_id:node.id,table_id:table.id,datum_key:"duration",view:{kind:"label",decimals:0}});
    const profile=variant(bound);
    const flags=(value:Project)=>inspectVariantContinuity(value,profile).findings;
    const current=inspectVariantContinuity(bound,profile);
    expect(current.verdict).toBe("EDITOR_REVIEW_REQUIRED");
    expect(current.findings).toEqual([{code:"CLAIM_MEASURED_SOURCE",severity:"review",scene_id:scene.id,claim_id:claimId,
      description:expect.stringContaining("Measured latency v1 · Duration (milliseconds)") }]);

    const wrongCopy={...profile,text_overrides:{[node.id]:"A different metric"}};
    expect(inspectVariantContinuity(bound,wrongCopy).findings.map(finding=>finding.code)).toEqual(["CLAIM_NOT_SOURCE_BOUND"]);
    const wrongShot=structuredClone(bound);
    wrongShot.production_design!.plan!.shots[0].asset_ids=[updatedAsset.id];
    expect(flags(wrongShot).map(finding=>finding.code)).toEqual(["CLAIM_NOT_SOURCE_BOUND"]);
    const stale=structuredClone(bound);
    stale.scenes[0].nodes.find(item=>item.id===node.id)!.text="Changed";
    expect(flags(stale).map(finding=>finding.code)).toEqual(["CLAIM_NOT_SOURCE_BOUND"]);
    const revised=await applyChange(bound,{type:"upsert_measured_table",table:{
      ...table,version:2,source_asset_id:updatedAsset.id,source_sha256:updatedAsset.content_sha256,
      rows:[{...table.rows[0],milli:425000}],
    }});
    expect(flags(revised).map(finding=>finding.code)).toEqual(["CLAIM_NOT_SOURCE_BOUND"]);
    expect(revised.brief.claims[0].source).toEqual({kind:"asset",asset_id:sourceId});
    const {id,...expected}=revised.brief.claims[0];
    const updated=await applyChange(revised,{type:"update_claim",claim_id:id,expected,replacement:{
      ...expected,source:{kind:"asset",asset_id:updatedAsset.id},source_revision:"declared data v2",
    }});
    expect(flags(updated).map(finding=>finding.code)).toEqual(["CLAIM_NOT_SOURCE_BOUND"]);
    const plan=structuredClone(updated.production_design!.plan!);
    plan.shots[0].asset_ids=[updatedAsset.id];
    const relinked=await applyChange(updated,{type:"set_production_plan",plan});
    expect(flags(JSON.parse(JSON.stringify(relinked)))).toEqual([{
      ...current.findings[0],description:expect.stringContaining("Measured latency v2 · Duration (milliseconds)"),
    }]);
  });
  it("rejects removing a protected scene from an authored social cut",()=>{
    const p=source(),profile=variant(p);
    profile.included_scene_ids=[p.scenes[0].id,p.scenes[3].id];
    profile.protected_scene_ids=[p.scenes[2].id];
    const result=inspectVariantContinuity(p,profile);
    expect(result.verdict).toBe("STRUCTURAL_BLOCKERS");
    expect(result.findings.map(x=>x.code)).toContain("OMITTED_PROTECTED");
  });
  it("rejects duplicated, reordered, orphaned and empty custom selections",()=>{
    const p=source(),profile=variant(p);
    profile.included_scene_ids=[p.scenes[1].id,p.scenes[0].id,p.scenes[0].id];
    let result=inspectVariantContinuity(p,profile);
    expect(result.findings.map(x=>x.code)).toContain("DUPLICATE_SCENE");
    expect(result.findings.map(x=>x.code)).toContain("SCENE_ORDER");
    profile.included_scene_ids=[crypto.randomUUID()];
    result=inspectVariantContinuity(p,profile);
    expect(result.findings.map(x=>x.code)).toEqual(expect.arrayContaining(["UNKNOWN_SCENE","EMPTY_CUT"]));
  });
  it("compares derivative claim coverage to the parent cut, not always the full original",()=>{
    const p=source();
    p.deliverables[0].included_scene_ids=[p.scenes[0].id,p.scenes[2].id];
    const {claimId}=addedClaim(p,3);
    const child=variant(p);child.id=crypto.randomUUID();
    child.parent_profile_id=p.deliverables[0].id;
    child.source_revision=p.revision;
    child.included_scene_ids=[p.scenes[0].id];
    expect(inspectVariantContinuity(p,child).omitted_claim_ids).not.toContain(claimId);
    expect(inspectVariantContinuity(p,child).omitted_scene_ids).toEqual([p.scenes[2].id]);
  });
  it("detects a missing derivative parent and unsafe self-parenting",()=>{
    const p=source(),profile=variant(p);
    profile.parent_profile_id=crypto.randomUUID();
    expect(inspectVariantContinuity(p,profile).findings.map(f=>f.code)).toContain("UNKNOWN_PARENT");
    profile.parent_profile_id=profile.id;
    expect(inspectVariantContinuity(p,profile).findings.map(f=>f.code)).toContain("CYCLIC_PARENT");
  });
  it("identifies unlocalized text and reused voice sources without faking a translation",()=>{
    const p=source(),child=structuredClone(p.deliverables[1]);
    const parent=p.deliverables[0];parent.voice_track_id=crypto.randomUUID();
    child.parent_profile_id=parent.id;
    child.language="es-MX";child.voice_track_id=parent.voice_track_id;
    child.text_overrides={};
    const report=inspectVariantContinuity(p,child);
    expect(report.verdict).toBe("STRUCTURAL_BLOCKERS");
    expect(report.findings.map(f=>f.code)).toEqual(expect.arrayContaining(["LOCALIZED_COPY_INCOMPLETE","PARENT_VOICE_REUSED"]));
  });
  it("checks locked locale timing against the exact explicit or implicit parent voice", () => {
    const project = source(), parent = project.deliverables[0], profile = variant(project);
    const tracks = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    project.audio.voice_tracks = tracks.map((id, index) => ({
      id, asset_id: project.assets[0].id, label: "Take " + index, sample_rate_hz: 48_000,
      channels: 2, measured_duration: index === 1 ? { num: "288001", den: "48000" } : { num: "6", den: "1" },
      source_sha256: SHA, loudness_lufs: null, true_peak_dbfs: null,
    }));
    Object.assign(profile, {
      id: crypto.randomUUID(), parent_profile_id: parent.id, language: "es-MX",
      voice_track_id: tracks[1], timing_locked: true,
    });
    function conflict() {
      return localizedVoiceConflict(project, profile)?.code ?? null;
    }
    parent.voice_track_id = tracks[0];
    expect(conflict()).toBe("LOCALIZED_VOICE_DURATION_CHANGED");
    profile.timing_locked = false;
    expect(conflict()).toBeNull();
    profile.timing_locked = true;
    profile.voice_track_id = tracks[2];
    expect(conflict()).toBeNull();
    parent.voice_track_id = null;
    project.audio.active_voice_track_id = tracks[0];
    profile.voice_track_id = tracks[1];
    expect(conflict()).toBe("LOCALIZED_VOICE_DURATION_CHANGED");
    project.audio.transcript = [{
      id: crypto.randomUUID(), voice_track_id: tracks[2], text: "Parent transcript",
      start: { num: "1", den: "1" }, end: { num: "2", den: "1" },
      speaker: null, alignment: { kind: "manual" },
    }];
    expect(conflict()).toBe("PARENT_VOICE_AMBIGUOUS");
    project.audio.active_voice_track_id = null;
    expect(conflict()).toBe("LOCALIZED_VOICE_DURATION_CHANGED");
    profile.voice_track_id = null;
    expect(conflict()).toBe("LOCALIZED_VOICE_REQUIRED");
  });
  it("reports a transcript that overlaps an included scene boundary without clipping it",()=>{
    const p=source(),profile=variant(p);
    profile.captions = true;
    profile.included_scene_ids=[p.scenes[0].id,p.scenes[2].id];
    p.audio.transcript=[{
      id:crypto.randomUUID(),voice_track_id:crypto.randomUUID(),
      start:{num:"6",den:"1"},end:{num:"8",den:"1"},
      text:"This sentence crosses two scenes",speaker:null,alignment:{kind:"manual"},
    }];
    const before=structuredClone(p.audio.transcript);
    const report=inspectVariantContinuity(p,profile);
    expect(report.findings.map(f=>f.code)).toContain("CAPTION_CROSSES_CUT");
    expect(p.audio.transcript).toEqual(before);
  });

  it("uses caption timing on an implicit cut that compacts an authored gap", () => {
    const p = source(), profile = variant(p);
    profile.captions = true;
    p.scenes = p.scenes.slice(0, 2);
    p.scenes[1].start = {num:"8", den:"1"};
    p.audio.transcript = [{
      id: crypto.randomUUID(), voice_track_id: crypto.randomUUID(),
      start: {num:"6", den:"1"}, end: {num:"9", den:"1"},
      text: "This authored cue crosses the gap", speaker: null, alignment: {kind:"manual"},
    }];
    const result = inspectVariantContinuity(p, profile);
    expect(result.verdict).toBe("STRUCTURAL_BLOCKERS");
    expect(result.findings.map(finding => finding.code)).toContain("CAPTION_CROSSES_CUT");
  });

  it("reports both unresolved timing and an empty caption projection without relaxing the cut", () => {
    const p = source(), profile = variant(p);
    profile.captions = true;
    profile.included_scene_ids = [p.scenes[1].id];
    const cue = {
      id: crypto.randomUUID(), voice_track_id: crypto.randomUUID(),
      start: {num:"1", den:"1"}, end: {num:"2", den:"1"}, text: "First scene only", speaker: null,
    };
    p.audio.transcript = [{...cue, alignment: {kind:"unknown"}}];
    let result = inspectVariantContinuity(p, profile);
    expect(result.verdict).toBe("STRUCTURAL_BLOCKERS");
    expect(result.findings.map(finding => finding.code)).toContain("CAPTION_UNKNOWN_ALIGNMENT");
    p.audio.transcript[0].alignment = {kind:"manual"};
    result = inspectVariantContinuity(p, profile);
    expect(result.verdict).toBe("STRUCTURAL_BLOCKERS");
    expect(result.findings.map(finding => finding.code)).toContain("CAPTION_NO_CUES_IN_CUT");
  });

  it("keeps caption analysis limits and reading guidance advisory", () => {
    const p = source(), profile = variant(p);
    profile.captions = true;
    const segment: Project["audio"]["transcript"][number] = {
      id: crypto.randomUUID(), voice_track_id: crypto.randomUUID(),
      start: {num:"1", den:"1"}, end: {num:"3", den:"2"},
      text: "Editorial reading speed is not a cut failure.", speaker: null, alignment: {kind:"manual"},
    };
    p.audio.transcript = [segment];
    expect(inspectVariantContinuity(p, profile).verdict).toBe("NO_AUTOMATED_FLAGS");
    p.audio.transcript = Array(769).fill(segment);
    const result = inspectVariantContinuity(p, profile);
    expect(result.verdict).toBe("EDITOR_REVIEW_REQUIRED");
    expect(result.findings).toContainEqual(expect.objectContaining({code:"CAPTION_BUDGET", severity:"review"}));
  });

  it("preserves rational duration exactly without floating-point scene drift",()=>{
    const p=source();p.scenes[0].duration={num:"1001",den:"30000"};
    p.scenes[1].duration={num:"1001",den:"30000"};
    const profile=variant(p);profile.included_scene_ids=p.scenes.slice(0,2).map(s=>s.id);
    expect(inspectVariantContinuity(p,profile).total_duration).toEqual({num:"1001",den:"15000"});
  });
  it("blocks only total loss of a protected beat with explicit realizations",()=>{
    const p=source(),profile=variant(p);
    const beatId=crypto.randomUUID(), unmapped=crypto.randomUUID();
    p.narrative.protected_sections=[
      {beat_id:beatId,reason:"Required premise"},
      {beat_id:unmapped,reason:"Unmapped premise"},
    ];
    p.narrative.editing={...emptyNarrativeEditing(),bindings:[
      {id:crypto.randomUUID(),beat_id:beatId,target:{kind:"scene",scene_id:p.scenes[0].id}},
      {id:crypto.randomUUID(),beat_id:beatId,target:{kind:"scene_beat",scene_id:p.scenes[1].id,scene_beat_id:crypto.randomUUID()}},
    ]};
    const cases = [
      {cut:[p.scenes[2].id], finding:"PROTECTED_BEAT_OMITTED", severity:"block"},
      {cut:[p.scenes[1].id,p.scenes[2].id], finding:"PROTECTED_BEAT_PARTIAL", severity:"review"},
    ];
    for (const {cut,finding,severity} of cases) {
      profile.included_scene_ids=cut;
      const findings=inspectVariantContinuity(p,profile).findings;
      expect(findings).toContainEqual(expect.objectContaining({code:finding,severity}));
      expect(findings.filter(f=>f.code==="UNMAPPED_PROTECTED_BEATS")).toEqual([
        expect.objectContaining({severity:"review",description:expect.stringContaining(unmapped)}),
      ]);
    }
    profile.included_scene_ids=[];
    expect(inspectVariantContinuity(p,profile).findings.map(f=>f.code)).toEqual(["UNMAPPED_PROTECTED_BEATS"]);
  });
  it("blocks a short cut whose bound conclusion ends before its protected premise starts",()=>{
    const project=source(),profile=variant(project);
    const [opening,explanation]=project.scenes;
    opening.duration={num:"16",den:"1"};
    explanation.duration={num:"14",den:"1"};
    const [premise,result]=[crypto.randomUUID(),crypto.randomUUID()];
    project.narrative.beats=[{id:premise,label:"Required premise",objective:"State the premise",
      audience_takeaway:"Understand the premise",claim_ids:[],preferred_duration:null},
      {id:result,label:"Conclusion",objective:"State the conclusion",
        audience_takeaway:"Understand the consequence",claim_ids:[],preferred_duration:null}];
    project.narrative.protected_sections=[{beat_id:premise,reason:"The conclusion requires the premise"}];
    const relation={id:crypto.randomUUID(),kind:"precedes" as const,from_beat_id:premise,to_beat_id:result,
      reason:"Explain the premise first"};
    const premiseBinding={id:crypto.randomUUID(),beat_id:premise,target:{kind:"scene" as const,scene_id:opening.id}};
    project.narrative.editing={...emptyNarrativeEditing(),relations:[relation],bindings:[
      premiseBinding,{id:crypto.randomUUID(),beat_id:result,target:{kind:"scene",scene_id:explanation.id}},
    ]};
    const hasConflict=()=>inspectVariantContinuity(project,profile).findings.some(finding=>
      finding.code==="PROTECTED_PREMISE_LATE"&&finding.severity==="block"&&finding.description.includes(relation.id));
    profile.included_scene_ids=[opening.id,explanation.id];
    expect(hasConflict()).toBe(false);
    project.scenes=[explanation,opening,...project.scenes.slice(2)];
    explanation.start={num:"0",den:"1"};
    opening.start={num:"14",den:"1"};
    profile.included_scene_ids=[explanation.id,opening.id];
    expect(inspectVariantContinuity(project,profile).total_duration).toEqual({num:"30",den:"1"});
    expect(hasConflict()).toBe(true);
    // Film compacts the ordered cut. Nonmonotonic source start stamps cannot
    // change which scene plays first in the new deliverable.
    opening.start={num:"0",den:"1"};
    explanation.start={num:"32",den:"1"};
    expect(hasConflict()).toBe(true);
    project.narrative.editing.relations=[{...relation,kind:"adjacent"}];
    expect(hasConflict()).toBe(true);
    project.narrative.editing.bindings.push({...premiseBinding,id:crypto.randomUUID(),
      target:{kind:"scene",scene_id:explanation.id}});
    expect(hasConflict()).toBe(false);
    project.narrative.editing.bindings.pop();
    project.narrative.protected_sections=[];
    expect(hasConflict()).toBe(false);
  });

  it("does not silently omit protected narrative beats without a scene mapping",()=>{
    const p=source();p.narrative.protected_sections=[{beat_id:crypto.randomUUID(),reason:"Keep the original narrative claim"}];
    const r=inspectVariantContinuity(p,variant(p));
    expect(r.findings.map(f=>f.code)).toContain("UNMAPPED_PROTECTED_BEATS");
  });
  it("abstains on oversized source sets rather than emitting a false clean report",()=>{
    const p=source();p.scenes=Array(4097).fill(p.scenes[0]);
    expect(()=>inspectVariantContinuity(p,variant(p))).toThrow("budget");
  });
});
