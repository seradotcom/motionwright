import { describe, expect, it } from "vitest";
import { addFrameOffset, nativeFindingBody, planNativeInspection, readStoredNativeFinding } from "./nativeInspection";
import { createNativeReviewRepairDraft, nativeRepairDraftIsCurrent } from "./nativeReviewRepair";
import type { ManualCreativeFinding } from "./nativeInspection";
import { fixtureProject } from "./fixture";
import type { CreativeReview, MotionCanvasRenderEvidence } from "./types";

function fixture() {
  const project=structuredClone(fixtureProject),scene=project.scenes[0],profile=project.deliverables[0];
  const evidence:MotionCanvasRenderEvidence={project_resource:"project:"+project.id,generation:project.generation,revision:project.revision,deliverable_id:profile.id,
    frame_rate:{num:30,den:1},segments:[{segment_id:"native-inspection",scene_ids:project.scenes.slice(0,2).map(s=>s.id),frame_count:480,plan_ref:"plan",fingerprint:"fingerprint",job_ref:"job",artifact:{},verification:{}}],
    preview:[{token:"owned-native-frame-grant",segment_id:"native-inspection",scene_ids:project.scenes.slice(0,2).map(s=>s.id),frame_count:480}]};
  return {project,scene,profile,evidence};
}

describe("native inspection is a bounded source-granted read plan",()=>{
  it("samples at most eight frames and never leaks into the next scene",()=>{
    const {project,scene,profile,evidence}=fixture();
    const plan=planNativeInspection(project,scene,profile,evidence)!;
    expect(plan.samples.length).toBeLessThanOrEqual(8);
    expect(plan.samples.length).toBeGreaterThanOrEqual(3);
    expect(plan.samples[0].frameIndex).toBe(0);
    expect(plan.samples.at(-1)?.frameIndex).toBe(209);
    expect(plan.samples.map(s=>s.frameIndex)).toContain(104);
    expect(new Set(plan.samples.map(s=>s.frameIndex)).size).toBe(plan.samples.length);
    expect(plan.samples.every(s=>s.token==="owned-native-frame-grant")).toBe(true);
  });
  it("uses the same exact preceding frame as Program for a key just before a boundary",()=>{
    const {project,scene,profile,evidence}=fixture();
    const at={num:"3899999999",den:"3000000000"};
    scene.nodes[0].keyframes=[{at,property:"x",value:60,interpolation:"linear"}];
    const plan=planNativeInspection(project,scene,profile,evidence)!;
    expect(plan.samples).toContainEqual(expect.objectContaining({frameIndex:38,timelineTime:{num:"19",den:"15"}}));
    expect(plan.samples.map(sample=>sample.frameIndex)).not.toContain(39);
  });
  it("samples an off-frame scene at the exact time of its own rendered frame",()=>{
    const {project,profile,evidence}=fixture();
    const [first,next]=project.scenes;
    first.duration={num:"1001",den:"20000"};
    next.start=first.duration;
    next.duration=first.duration;
    evidence.frame_rate={num:30000,den:1001};
    evidence.segments[0].frame_count=3;
    evidence.preview![0].frame_count=3;
    expect(planNativeInspection(project,next,profile,evidence)?.samples)
      .toMatchObject([{frameIndex:2,timelineTime:{num:"1001",den:"15000"}}]);
  });
  it("refuses stale revisions, wrong output profiles, missing grants and unbounded decodes",()=>{
    const {project,scene,profile,evidence}=fixture();
    expect(planNativeInspection(project,scene,profile,null)).toBeNull();
    expect(planNativeInspection({...project,revision:project.revision+1},scene,profile,evidence)).toBeNull();
    expect(planNativeInspection(project,scene,project.deliverables[1],evidence)).toBeNull();
    expect(planNativeInspection(project,scene,profile,{...evidence,preview:[]})).toBeNull();
    expect(planNativeInspection(project,scene,{...profile,width:16384,height:16384},evidence)).toBeNull();
  });
  it("preserves NTSC rational frame time instead of rounding it to UI milliseconds",()=>{
    expect(addFrameOffset({num:"7",den:"1"},1,{num:30000,den:1001})).toEqual({num:"211001",den:"30000"});
    expect(addFrameOffset({num:"0",den:"1"},30,{num:30000,den:1001})).toEqual({num:"1001",den:"1000"});
    expect(()=>addFrameOffset({num:"0",den:"1"},1,{num:0,den:1})).toThrow("bounded");
    expect(()=>addFrameOffset({num:"0",den:"1"},1.5,{num:30,den:1})).toThrow("bounded");
  });
  it("reads a persisted finding only against its anchored scene, profile, revision and time", () => {
    const { project, scene, profile, evidence } = fixture();
    const legacy = planNativeInspection(project, scene, profile, evidence)!;
    evidence.segments[0].artifact.manifest_sha256 = "cd".repeat(32);
    const plan = planNativeInspection(project, scene, profile, evidence)!;
    const sample = { ...plan.samples[0], pngSha256: "ab".repeat(32), width: plan.width, height: plan.height };
    const finding: ManualCreativeFinding = { severity: "important", confidence: "uncertain",
      violatedConstraint: "Maintain contrast", observation: "The wordmark overlaps the heading.",
      proposedRepair: "Move the heading ten pixels.", nodeId: null };
    const review: CreativeReview = {
      id: "fixture", kind: "creative", status: "open", resolution: null, created_at: "", resolved_at: null,
      anchor: { resource: "scene:" + scene.id, branch_id: project.active_branch, revision: project.revision,
        profile_id: profile.id, locale: null, start: sample.timelineTime, end: addFrameOffset(sample.timelineTime, 1, plan.frameRate) },
      body: nativeFindingBody(plan, sample, finding),
    };
    expect(readStoredNativeFinding(project.id, review)).toMatchObject({
      ...finding, frameIndex: sample.frameIndex, pngSha256: sample.pngSha256,
      render: { provider: "driver:motion-canvas", segment_id: "native-inspection", manifest_sha256: "cd".repeat(32) },
    });
    expect(review.body).not.toContain("owned-native-frame-grant");
    expect(readStoredNativeFinding(project.id, { ...review, body: nativeFindingBody(legacy, sample, finding) })).not.toHaveProperty("render");
    for (const anchor of [
      { ...review.anchor, resource: "scene:" + project.scenes[1].id },
      { ...review.anchor, revision: review.anchor.revision + 1 },
      { ...review.anchor, profile_id: null },
      { ...review.anchor, start: { num: "1", den: "1" } },
    ]) expect(readStoredNativeFinding(project.id, { ...review, anchor })).toBeNull();
    expect(readStoredNativeFinding(project.id, { ...review, body: review.body.replace("driver:motion-canvas", "driver:manim") })).toBeNull();
    const extra = { ...JSON.parse(review.body), extraNote: "Keep this unfamiliar body as authored" };
    expect(readStoredNativeFinding(project.id, { ...review, body: JSON.stringify(extra) })).toBeNull();
    evidence.segments.push({ ...evidence.segments[0] });
    expect(planNativeInspection(project, scene, profile, evidence)).not.toHaveProperty("render");
  });

  it("records a human finding with exact source evidence but never serializes its runtime grant",()=>{
    const {project,scene,profile,evidence}=fixture();
    const plan=planNativeInspection(project,scene,profile,evidence)!;
    const sample={frameIndex:plan.samples[0].frameIndex,timelineTime:plan.samples[0].timelineTime,pngSha256:"ab".repeat(32),width:plan.width,height:plan.height};
    const finding:ManualCreativeFinding={severity:"important",confidence:"probable",violatedConstraint:"Legible type during the entrance",observation:"The heading crosses the wordmark during this frame.",proposedRepair:"Move the heading's entrance origin without changing the final layout.",nodeId:null};
    const body=nativeFindingBody(plan,sample,finding),data=JSON.parse(body);
    expect(data.source.revision).toBe(project.revision);
    expect(data.source.png_sha256).toBe(sample.pngSha256);
    expect(data.interpretation).toBe("manual_review_not_automated_critic_verdict");
    expect(body).not.toContain("owned-native-frame-grant");
    expect(body).not.toContain('"PASS"');
    expect(()=>nativeFindingBody(plan,{...sample,frameIndex:999},finding)).toThrow("outside");
    expect(()=>nativeFindingBody(plan,{...sample,timelineTime:{num:"999",den:"1"}},finding)).toThrow("outside");
    expect(()=>nativeFindingBody(plan,sample,{...finding,observation:""})).toThrow("empty");
  });
});


describe("native review -> scoped repair handoff is never an automatic project edit",()=>{
  const checked=()=>{
    const {project,scene,profile,evidence}=fixture();
    const plan=planNativeInspection(project,scene,profile,evidence)!;
    const point=plan.samples[0];
    const sample={frameIndex:point.frameIndex,timelineTime:point.timelineTime,
      pngSha256:"ab".repeat(32),width:plan.width,height:plan.height};
    const target=scene.nodes.find(node=>node.kind==="text") ?? scene.nodes[0];
    const finding:ManualCreativeFinding={
      severity:"important",confidence:"probable",violatedConstraint:"Keep text clear at the native entrance",
      observation:"The selected frame has insufficient type separation.",
      proposedRepair:"Review this object's placement and manually choose a corrected value.",
      nodeId:target.id,
    };
    return {project,scene,plan,sample,finding,target};
  };
  it("transfers exact source context and selected object without editing a revision",()=>{
    const {project,scene,plan,sample,finding,target}=checked();
    const before=structuredClone(project);
    const draft=createNativeReviewRepairDraft(project,scene,plan,sample,finding);
    expect(draft).toMatchObject({schema:"motionwright.native-review-repair-draft/1",
      projectId:project.id,generation:project.generation,revision:project.revision,
      sceneId:scene.id,profileId:plan.profileId,frameIndex:sample.frameIndex,
      frameSha256:sample.pngSha256,targetNodeId:target.id,
      editKind:target.kind==="text"?"text":"transform"});
    expect(draft.rationale).toContain("repair NOT verified");
    expect(draft.rationale).toContain(sample.pngSha256);
    expect(draft.rationale).toContain("generation " + plan.generation);
    expect(draft.rationale).toContain("profile " + plan.profileId);
    expect(draft.rationale).toContain("Target object " + target.id);
    expect(draft.rationale).toContain("severity " + finding.severity);
    expect(draft.rationale).toContain("revision " + plan.revision);
    expect(draft.rationale).toContain(finding.proposedRepair);
    expect(draft.rationale).not.toContain("owned-native-frame-grant");
    expect(nativeRepairDraftIsCurrent(project,scene,draft,plan.profileId)).toBe(true);
    expect(project).toEqual(before);
  });
  it("keeps the exact rational sample clock and rejects repair times outside the scene", () => {
    const { project, scene, plan, sample, finding } = checked();
    const timelineTime = { num: "1001", den: "30000" };
    const render = { provider: "driver:motion-canvas" as const, segment_id: "segment-0", manifest_sha256: "a".repeat(64) };
    plan.samples[0].timelineTime = timelineTime;
    const draft = createNativeReviewRepairDraft(project, scene, { ...plan, render }, { ...sample, timelineTime }, finding);
    expect(draft.timelineTime).toEqual(timelineTime);
    expect(draft.render).toEqual(render);
    expect(draft.rationale).toContain("manifest SHA-256 " + render.manifest_sha256);
    expect(nativeRepairDraftIsCurrent(project, scene, draft, plan.profileId)).toBe(true);
    expect(nativeRepairDraftIsCurrent(project, scene, { ...draft, timelineTime: scene.duration }, plan.profileId)).toBe(false);
    expect(nativeRepairDraftIsCurrent(project, scene, { ...draft, timelineTime: undefined }, plan.profileId)).toBe(true);
  });

  it("refuses stale project generations, wrong sources and unselected objects",()=>{
    const {project,scene,plan,sample,finding}=checked();
    const create=(p=project,s=scene,selection=sample,note=finding)=>
      createNativeReviewRepairDraft(p,s,plan,selection,note);
    expect(()=>create(project,scene,sample,{...finding,nodeId:null})).toThrow("Select");
    expect(()=>create({...project,revision:project.revision+1})).toThrow("stale");
    expect(()=>create({...project,generation:crypto.randomUUID()})).toThrow("stale");
    expect(()=>createNativeReviewRepairDraft(project,scene,{...plan,profileId:crypto.randomUUID()},sample,finding)).toThrow("stale");
    expect(()=>createNativeReviewRepairDraft(project,scene,{...plan,width:plan.width+1},sample,finding)).toThrow("stale");
    expect(()=>create(project,scene,{...sample,pngSha256:"not-a-sha"})).toThrow("outside");
    expect(()=>create(project,scene,{...sample,frameIndex:999})).toThrow("outside");
    expect(()=>create(project,scene,sample,{...finding,nodeId:crypto.randomUUID()})).toThrow("outside");
    expect(()=>create(project,scene,sample,{...finding,proposedRepair:""})).toThrow("empty");
  });
  it("invalidates a source-bound draft after a commit, switch, or missing object",()=>{
    const {project,scene,plan,sample,finding}=checked();
    const draft=createNativeReviewRepairDraft(project,scene,plan,sample,finding);
    expect(nativeRepairDraftIsCurrent({...project,revision:project.revision+1},scene,draft,plan.profileId)).toBe(false);
    expect(nativeRepairDraftIsCurrent({...project,generation:crypto.randomUUID()},scene,draft,plan.profileId)).toBe(false);
    expect(nativeRepairDraftIsCurrent({...project,id:crypto.randomUUID()},scene,draft,plan.profileId)).toBe(false);
    expect(nativeRepairDraftIsCurrent(project,null,draft,plan.profileId)).toBe(false);
    expect(nativeRepairDraftIsCurrent(project,scene,draft,null)).toBe(false);
    expect(nativeRepairDraftIsCurrent(project,scene,draft,crypto.randomUUID())).toBe(false);
    expect(nativeRepairDraftIsCurrent(project,{...scene,nodes:[]},draft,plan.profileId)).toBe(false);
    expect(nativeRepairDraftIsCurrent(project,scene,{...draft,frameSha256:"corrupt"},plan.profileId)).toBe(false);
  });
});
