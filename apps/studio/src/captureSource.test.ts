import { describe, expect, it } from "vitest";
import { applyChange } from "./api";
import { emptyProductionDesign } from "./creativeProduction";
import { fixtureProject } from "./fixture";
import { isHistoricalCapture, validateCaptureRecord, validateCaptureRecords } from "./captureSource";
import type { CaptureSourceRecord } from "./captureSource";
import { capturePngRequest } from "./captureSourcePreview";
import { inspectVariantContinuity } from "./variantContinuity";
import type { Project } from "./types";

const SCREEN="a".repeat(64),MANIFEST="b".repeat(64);
const captureId="00000000-0000-4000-8000-0000000000f1";
const screenshotId="00000000-0000-4000-8000-0000000000f2";
const manifestId="00000000-0000-4000-8000-0000000000f3";
const fixtureId="00000000-0000-4000-8000-0000000000f5";
const claimId="00000000-0000-4000-8000-0000000000f4";
function source():{project:Project,record:CaptureSourceRecord}{
  const project=structuredClone(fixtureProject);
  project.schema_version=2;
  project.revision=7;
  project.locks=[];
  project.branch_workspaces=[];
  project.production_design=emptyProductionDesign();
  project.assets=[
    {id:screenshotId,name:"Approved image.png",media_type:"image/png",
      content_sha256:SCREEN,source_revision:"local-import"},
    {id:manifestId,name:"Capture manifest.json",media_type:"application/json",
      content_sha256:MANIFEST,source_revision:"local-import"},
    {id:fixtureId,name:"Capture data state.json",media_type:"application/json",
      content_sha256:"f".repeat(64),source_revision:"local-import"},
  ];
  project.brief.claims=[{
    id:claimId,
    text:"A local first-party Studio screen is visible in this synthetic source",
    context:"synthetic-first-party-capture-validation",
    source:{kind:"project_revision",revision:project.revision},
    source_revision:"fixture-7",
  }];
  const record:CaptureSourceRecord={
    schema:"motionwright.capture-source/1",id:captureId,
    screenshot_asset_id:screenshotId,screenshot_sha256:SCREEN,
    manifest_asset_id:manifestId,manifest_sha256:MANIFEST,
    fixture_state_asset_id:fixtureId,fixture_state_sha256:"f".repeat(64),
    claim_id:claimId,source_project_id:project.id,
    source_generation:project.generation,source_revision:7,
    app_id:"motionwright-studio",app_version:"0.1.0",source_commit:"c".repeat(40),
    scenario_id:"production-original-ui-local-v1",
    origin:"http://127.0.0.1:1420",route:"/",
    viewport_width:1440,viewport_height:940,device_scale_factor:1,
    screenshot_repeat_sha256:SCREEN,redaction:{
      selector:".revision-chip",x:100,y:64,width:80,height:28,mask_color:"#0B0B0B",
    },
    external_requests:0,credential_fields:0,
    declared_scope:"first-party-synthetic-fixture-only",
  };
  return {project,record};
}

describe("first-party capture source registry",()=>{
  it("authors an actual project-revision claim before registering its source evidence",async()=>{
    const {project,record}=source();
    project.brief.claims=[];
    const withClaim=await applyChange(project,{
      type:"add_claim",
      text:"The isolated local Studio Production workstation is visible in this fixture.",
      source:{kind:"project_revision",revision:project.revision},
      context:"synthetic-first-party-capture-validation",
      source_revision:"fixture-7",
    });
    expect(withClaim.brief.claims).toHaveLength(1);
    expect(withClaim.brief.claims[0].source).toEqual({kind:"project_revision",revision:7});
    const admitted=await applyChange(withClaim,{
      type:"register_capture_source",
      record:{...record,claim_id:withClaim.brief.claims[0].id},
    });
    expect(admitted.production_design?.captures).toHaveLength(1);
    await expect(applyChange(project,{
      type:"add_claim",text:"  ",source:null,context:"",source_revision:null,
    })).rejects.toThrow(/Invalid/);
    await expect(applyChange(project,{
      type:"add_claim",text:"Future claim",source:{kind:"project_revision",revision:19},
      context:"synthetic-first-party-capture-validation",source_revision:null,
    })).rejects.toThrow(/source revision/);
  });
  it("stores a content-bound capture receipt without modifying its imported source assets or claim",async()=>{
    const {project,record}=source();
    const beforeAssets=structuredClone(project.assets);
    const beforeClaim=structuredClone(project.brief.claims);
    const admitted=await applyChange(project,{type:"register_capture_source",record});
    expect(admitted.production_design?.captures).toEqual([record]);
    expect(admitted.assets).toEqual(beforeAssets);
    expect(admitted.brief.claims).toEqual(beforeClaim);
    expect(admitted.revision).toBe(project.revision+1);
    expect(project.production_design?.captures).toEqual([]);
    await expect(applyChange(admitted,{type:"register_capture_source",record}))
      .rejects.toThrow(/already registered/);
    await expect(applyChange(admitted,{type:"remove_asset",asset_id:screenshotId}))
      .rejects.toThrow(/capture provenance/);
    await expect(applyChange(admitted,{type:"remove_asset",asset_id:manifestId}))
      .rejects.toThrow(/capture provenance/);
    await expect(applyChange(admitted,{type:"remove_asset",asset_id:fixtureId}))
      .rejects.toThrow(/capture provenance/);
  });
  it("links exact retained captures in the delivery cut and flags historical claim versions", async () => {
    const {project,record}=source();
    const admitted=await applyChange(project,{type:"register_capture_source",record});
    const sceneId=admitted.scenes[0].id;
    const planned=await applyChange(admitted,{type:"set_production_plan",plan:{
      objective:"Show the fixture interface",audience:"Reviewers",concept:"Ground the demonstration in the captured interface",
      reference_constraints:[],exclusions:[],clock:{kind:"timeline"},approval:null,
      shots:admitted.scenes.map(scene=>({
        scene_id:scene.id,purpose:scene.objective,
        claim_ids:scene.id===sceneId?[record.claim_id]:[],
        asset_ids:scene.id===sceneId?[record.screenshot_asset_id]:[],
        evidence_kind:scene.id===sceneId?"real_capture":"graphic_study",
      })),
    }});
    const profile={...planned.deliverables[0],captions:false,included_scene_ids:[sceneId]};
    const codes=(subject:Project)=>inspectVariantContinuity(subject,profile).findings.map(finding=>finding.code);
    const before=structuredClone(planned);
    const current=inspectVariantContinuity(planned,profile);
    expect(current.verdict).toBe("EDITOR_REVIEW_REQUIRED");
    expect(current.findings).toEqual([{
      code:"CLAIM_CAPTURE_FIXTURE",severity:"review",scene_id:sceneId,claim_id:record.claim_id,
      description:expect.stringContaining("source r7 in Studio 0.1.0"),
    }]);
    expect(planned).toEqual(before);

    const otherShot=structuredClone(planned);
    otherShot.production_design!.plan!.shots[0].asset_ids=[record.manifest_asset_id];
    expect(codes(otherShot)).toEqual(["CLAIM_NOT_SOURCE_BOUND"]);
    const metaphor=structuredClone(planned);
    metaphor.production_design!.plan!.shots[0].evidence_kind="graphic_study";
    expect(codes(metaphor)).toEqual(["CLAIM_NOT_SOURCE_BOUND"]);
    const withoutSource={...profile,included_scene_ids:[planned.scenes[1].id]};
    expect(inspectVariantContinuity(planned,withoutSource).findings.map(finding=>finding.code)).toEqual(["CLAIM_LOST"]);
    const forged=structuredClone(planned);
    forged.production_design!.captures![0].source_project_id=crypto.randomUUID();
    expect(codes(forged)).toEqual(["CLAIM_NOT_SOURCE_BOUND"]);

    const {id,...expected}=planned.brief.claims[0];
    const updated=await applyChange(planned,{type:"update_claim",claim_id:id,expected,replacement:{
      ...expected,source_revision:"fixture-8",
    }});
    expect(codes(JSON.parse(JSON.stringify(updated)))).toEqual(["CLAIM_CAPTURE_STALE"]);
    const relabeled=await applyChange(planned,{type:"update_claim",claim_id:id,expected,replacement:{
      ...expected,source:{kind:"asset",asset_id:record.screenshot_asset_id},source_revision:"fixture-8",
    }});
    expect(codes(relabeled)).toEqual(["CLAIM_CAPTURE_STALE"]);
  });
  it("updates a captured claim without reassigning its earlier capture to the new source", async () => {
    const {project,record}=source();
    const admitted=await applyChange(project,{type:"register_capture_source",record});
    const original=admitted.brief.claims[0];
    const {id,...expected}=original;
    expect(isHistoricalCapture(admitted,record)).toBe(false);
    const nextSourceRevision=admitted.revision;
    // Legacy projects keep their exact capture and have no saved claim preimage.
    delete admitted.production_design!.capture_claim_bindings;
    const updated=await applyChange(admitted,{
      type:"update_claim",claim_id:id,expected,replacement:{
        ...expected,source:{kind:"project_revision",revision:nextSourceRevision},
        source_revision:`fixture-${nextSourceRevision}`,
      },
    });
    expect(updated.brief.claims[0]).toMatchObject({id,source:{revision:nextSourceRevision}});
    expect(updated.production_design?.captures).toEqual([record]);
    expect(updated.production_design?.capture_claim_bindings).toEqual({[record.id]:original});
    expect(isHistoricalCapture(updated,record)).toBe(true);
    const reopened: Project=JSON.parse(JSON.stringify(updated));
    expect(()=>validateCaptureRecords(reopened)).not.toThrow();
    expect(isHistoricalCapture(reopened,record)).toBe(true);
    expect(capturePngRequest(reopened,record.id)).toMatchObject({
      revision:reopened.revision,capture_id:record.id,screenshot_sha256:record.screenshot_sha256,
    });
    const nextCapture={...record,id:crypto.randomUUID(),source_revision:nextSourceRevision};
    const refreshed=await applyChange(reopened,{type:"register_capture_source",record:nextCapture});
    expect(isHistoricalCapture(refreshed,nextCapture)).toBe(false);
    expect(isHistoricalCapture(refreshed,record)).toBe(true);
    await expect(applyChange(updated,{
      type:"register_capture_source",record:{...record,id:crypto.randomUUID()},
    })).rejects.toThrow(/claim.*revision/i);
  });
  it("rejects cross-project source ID, mismatched source generation and future project revision",async()=>{
    const {project,record}=source();
    for(const bad of [
      {...record,source_project_id:crypto.randomUUID()},
      {...record,source_generation:crypto.randomUUID()},
      {...record,source_generation:"00000000-0000-0000-0000-000000000000"},
      {...record,source_revision:project.revision+1},
    ]) {
      await expect(applyChange(project,{type:"register_capture_source",record:bad}))
        .rejects.toThrow(/source|generation|Capture/);
    }
    expect(project.production_design?.captures).toEqual([]);
  });
  it("rejects unauthorized sources, foreign origin, hidden input, redaction removal and forged proof",async()=>{
    const {project,record}=source();
    const variants=[
      {...record,screenshot_sha256:"c".repeat(64),screenshot_repeat_sha256:"c".repeat(64)},
      {...record,manifest_asset_id:crypto.randomUUID()},
      {...record,fixture_state_asset_id:crypto.randomUUID()},
      {...record,fixture_state_sha256:"e".repeat(64)},
      {...record,claim_id:crypto.randomUUID()},
      {...record,origin:"https://example.org"},
      {...record,external_requests:1},
      {...record,credential_fields:1},
      {...record,redaction:{...record.redaction,selector:""}},
      {...record,redaction:{...record.redaction,width:1380,height:900}},
      {...record,screenshot_repeat_sha256:"d".repeat(64)},
    ];
    for(const forged of variants){
      await expect(applyChange(project,{type:"register_capture_source",record:forged}))
        .rejects.toThrow();
    }
  });
  it("rejects arbitrary source metadata fields rather than claiming independent verification",()=>{
    const {project,record}=source();
    expect(()=>validateCaptureRecord(project,{
      ...record,verified_product_behavior:true,
    } as unknown as CaptureSourceRecord)).toThrow(/Unrecognized/);
    expect(()=>validateCaptureRecord(project,{
      ...record,redaction:{...record.redaction,hidden_passwords_cleared:true},
    } as unknown as CaptureSourceRecord)).toThrow(/Unrecognized/);
  });
});
