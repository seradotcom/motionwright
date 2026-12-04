import {describe,expect,it} from "vitest";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import OtioCutReviewWorkbench from "./OtioCutReviewWorkbench";
import { applyChange } from "./api";
import { claimFields } from "./claimSourceDraft";
import {
  inspectOtioCutPreview, otioHasAbsoluteAnchors, readOtioCutProposalFile,
  reconcileOtioMediaBindings,
} from "./otioCutReview";
import {reviewableOtioProject,sampleOtioPreview} from "./otioCutReviewTestFixtures";

it("offers the native bundle folder picker only in Desktop", () => {
  const project = reviewableOtioProject();
  const props = {project, commit: async () => project, busy: false};
  expect(renderToStaticMarkup(createElement(OtioCutReviewWorkbench, {...props, desktopMode: true})))
    .toContain("Choose OTIO bundle folder");
  expect(renderToStaticMarkup(createElement(OtioCutReviewWorkbench, {...props, desktopMode: false})))
    .not.toContain("Choose OTIO bundle folder");
});

describe("OTIO original media selection follows the saved project", () => {
  it("keeps valid bindings and clears the source of an asset removed from the project", () => {
    const {scenes} = reviewableOtioProject();
    const [first, second, removed] = scenes;
    const available = {id: "saved-mp4"};
    const retained = {scene_id: first.id, asset_id: available.id, source_kind: "project_cas" as const,
      source_start_frame: 24};
    const unavailable = {scene_id: second.id, asset_id: "removed-mp4", source_kind: "owner_file" as const,
      source_path: "/owner/removed.mp4", source_start_frame: 48};
    const oldScene = {...retained, scene_id: removed.id};
    expect(reconcileOtioMediaBindings([first, second], [available], [retained, unavailable, oldScene]))
      .toEqual([retained, {scene_id: second.id, asset_id: "", source_kind: "owner_file",
        source_start_frame: 0}]);
    expect(reconcileOtioMediaBindings([second], [available], [oldScene])).toEqual([
      {scene_id: second.id, asset_id: "", source_kind: "project_cas", source_start_frame: 0},
    ]);
    expect(reconcileOtioMediaBindings([], [available], [retained])).toEqual([]);
  });
});

describe("source-bound OTIO cut review is a non-executable proposal",()=>{

  it("allows an explicit current replacement to clear only its matching obsolete claim review", async () => {
    let project = reviewableOtioProject();
    project = await applyChange(project, { type: "add_claim", text: "Documented feature",
      source: { kind: "manual_note", label: "First manual" }, context: "Original documentation", source_revision: "v1" });
    const claim = project.brief.claims.at(-1)!;
    const anchor = { type: "add_review", kind: "technical", resource: "claim:" + claim.id,
      body: "Verify the documentation", start: null, end: null, locale: null, profile_id: null } as const;
    project = await applyChange(project, anchor);
    const previousId = project.reviews.at(-1)!.id;
    project = await applyChange(project, { type: "resolve_review", review_id: previousId, resolution: "Original source checked" });
    const original = claimFields(claim);
    project = await applyChange(project, { type: "update_claim", claim_id: claim.id, expected: original,
      replacement: { ...original, source_revision: "v2" } });
    project = await applyChange(project, { ...anchor, body: "Verify the replacement documentation" });
    const replacementId = project.reviews.at(-1)!.id;
    const supersede = { type: "supersede_claim_review", review_id: previousId, replacement_review_id: replacementId } as const;
    const inspect = (input: typeof project) => inspectOtioCutPreview(input, JSON.stringify(sampleOtioPreview(input)));
    expect(() => inspect(project)).toThrow(/resolve existing creative review/i);
    await expect(applyChange(project, supersede)).rejects.toThrow(/same review scope/i);
    project = await applyChange(project, { type: "resolve_review", review_id: replacementId, resolution: "Current source checked" });
    const wrongScope = structuredClone(project);
    wrongScope.reviews.at(-1)!.anchor.locale = "es-MX";
    await expect(applyChange(wrongScope, supersede)).rejects.toThrow(/same review scope/i);
    expect(() => inspect(project)).toThrow(/resolve existing creative review/i);
    const previous = project.reviews.find(review => review.id === previousId)!;
    const replacement = project.reviews.find(review => review.id === replacementId)!;
    const after = await applyChange(project, supersede);
    expect(after.reviews.find(review => review.id === previousId)).toEqual({
      ...previous, status: "dismissed", superseded_by: replacementId,
    });
    expect(after.reviews.find(review => review.id === replacementId)).toEqual(replacement);
    await expect(applyChange(after, { type: "reopen_review", review_id: previousId })).rejects.toThrow(/superseded claim review/i);
    expect(inspect(after).edit_imported).toBe(false);
  });
  it("keeps active reviews blocking and exempts only an unscoped editorial review of a retired claim", async () => {
    let project = reviewableOtioProject();
    project = await applyChange(project, { type: "add_claim", text: "A now obsolete feature",
      source: { kind: "manual_note", label: "Earlier manual" }, context: "Original feature documentation", source_revision: "v1" });
    const claim = project.brief.claims.at(-1)!;
    project = await applyChange(project, { type: "add_review", kind: "editorial",
      resource: "claim:" + claim.id, body: "Review the original feature",
      start: null, end: null, locale: null, profile_id: null });
    const inspect = (input: typeof project) => inspectOtioCutPreview(input, JSON.stringify(sampleOtioPreview(input)));
    expect(() => inspect(project)).toThrow(/resolve existing creative review/i);
    const retire = { type: "retire_claim", claim_id: claim.id,
      expected: claimFields(claim), reason: "The feature is no longer present" } as const;
    const scoped = structuredClone(project);
    scoped.reviews.at(-1)!.kind = "technical";
    await expect(applyChange(scoped, retire)).rejects.toThrow(/resolve the pending claim review before retiring/i);
    const resolved = await applyChange(scoped, { type: "resolve_review",
      review_id: scoped.reviews.at(-1)!.id, resolution: "The original technical note was resolved" });
    expect((await applyChange(resolved, retire)).reviews.at(-1)).toEqual(resolved.reviews.at(-1));
    const retired = await applyChange(project, retire);
    const originalReview = retired.reviews.at(-1)!;
    expect(originalReview.status).toBe("open");
    expect(inspect(retired).edit_imported).toBe(false);
    expect(retired.reviews.at(-1)).toEqual(originalReview);

    for (const mutate of [
      (input: typeof retired) => { input.reviews.at(-1)!.kind = "technical"; },
      (input: typeof retired) => { input.reviews.at(-1)!.anchor.locale = "es-MX"; },
      (input: typeof retired) => { input.reviews.at(-1)!.anchor.claim_binding_sha256 = undefined; },
      (input: typeof retired) => { input.brief.retired_claims = []; },
      (input: typeof retired) => { input.narrative.beats.push({ id: crypto.randomUUID(), label: "Live",
        objective: "Keep an active claim", audience_takeaway: "", claim_ids: [claim.id], preferred_duration: null }); },
    ]) {
      const invalid = structuredClone(retired);
      mutate(invalid);
      expect(() => inspect(invalid)).toThrow(/resolve existing creative review/i);
    }
    const withOther = await applyChange(retired, { type: "add_review", kind: "creative",
      resource: "project:" + retired.id, body: "Unresolved release note",
      start: null, end: null, locale: null, profile_id: null });
    expect(() => inspect(withOther)).toThrow(/resolve existing creative review/i);
  });
  it("admits only an exact reviewed reordering and end trim, never marks imported",()=>{
    const project=reviewableOtioProject();
    const original=structuredClone(project);
    const data=sampleOtioPreview(project);
    const parsed=inspectOtioCutPreview(project,JSON.stringify(data));
    expect(parsed).toEqual(data);
    expect(parsed.edit_imported).toBe(false);
    expect(parsed.rendering_performed).toBe(false);
    expect(otioHasAbsoluteAnchors(project)).toBe(true);
    expect(project).toEqual(original);
  });
  it("accepts the original bridge JSON member order while preserving the exact edit sequence",()=>{
    const project=reviewableOtioProject(),data=sampleOtioPreview(project);
    const bridgeJson=(value:unknown)=>JSON.stringify(value,(_key,entry:unknown)=>
      entry && typeof entry==="object" && !Array.isArray(entry)
        ? Object.fromEntries(Object.keys(entry).sort().map(key=>[
          key,(entry as Record<string,unknown>)[key],
        ]))
        : entry);
    expect(bridgeJson(data)).not.toBe(JSON.stringify(data));
    const parsed=inspectOtioCutPreview(project,bridgeJson(data));
    expect(parsed.native_change_proposals).toEqual(data.native_change_proposals);
    expect(parsed).toEqual(data);
    expect(()=>inspectOtioCutPreview(project,bridgeJson({
      ...data,native_change_proposals:[...data.native_change_proposals].reverse(),
    }))).toThrow(/reordered, nonminimal, duplicated or changed/i);
  });
  it.each(["project_id","generation","expected_project_revision","source_project_sha256"])(
    "rejects a stale, unrelated or malformed %s",key=>{
      const project=reviewableOtioProject(),data=sampleOtioPreview(project);
      const forged={...data,[key]:key==="expected_project_revision"?project.revision+1:"different"};
      expect(()=>inspectOtioCutPreview(project,JSON.stringify(forged))).toThrow();
    }
  );
  it.each([
    "edit_imported","source_media_relinked","rendering_performed","publication_approved",
  ])("never trusts a claim that %s is completed",key=>{
    const project=reviewableOtioProject(),data=sampleOtioPreview(project);
    expect(()=>inspectOtioCutPreview(project,JSON.stringify({...data,[key]:true}))).toThrow();
  });
  it("rejects media cardinality mismatch and forged unknown fields",()=>{
    const project=reviewableOtioProject(),data=sampleOtioPreview(project);
    expect(()=>inspectOtioCutPreview(project,JSON.stringify({...data,media_refs_verified:1}))).toThrow();
    expect(()=>inspectOtioCutPreview(project,JSON.stringify({...data,launch_new_provider:true}))).toThrow();
    const stripped={...data};delete (stripped as Partial<typeof data>).property_fidelity;
    expect(()=>inspectOtioCutPreview(project,JSON.stringify(stripped))).toThrow();
  });
  it("rejects a changed fidelity status or missing acknowledged property",()=>{
    const project=reviewableOtioProject(),data=sampleOtioPreview(project);
    data.property_fidelity[0].status="authentic_media";
    expect(()=>inspectOtioCutPreview(project,JSON.stringify(data))).toThrow();
    const noLoss=sampleOtioPreview(project);noLoss.loss_report=[];
    expect(()=>inspectOtioCutPreview(project,JSON.stringify(noLoss))).toThrow();
  });
  it("cannot add, delete, duplicate or invent original scenes",()=>{
    const project=reviewableOtioProject(),data=sampleOtioPreview(project);
    const forged=[...data.proposed_scene_order];forged[2]=forged[0];
    expect(()=>inspectOtioCutPreview(project,JSON.stringify({...data,proposed_scene_order:forged}))).toThrow();
    expect(()=>inspectOtioCutPreview(project,JSON.stringify({...data,proposed_scene_order:[...data.proposed_scene_order,"new"]}))).toThrow();
  });
  it("blocks nonminimal, duplicated, reordered or unsafe native edit claims",()=>{
    const project=reviewableOtioProject(),data=sampleOtioPreview(project);
    expect(()=>inspectOtioCutPreview(project,JSON.stringify({
      ...data,native_change_proposals:[...data.native_change_proposals].reverse(),
    }))).toThrow();
    expect(()=>inspectOtioCutPreview(project,JSON.stringify({
      ...data,native_change_proposals:[...data.native_change_proposals,...data.native_change_proposals],
    }))).toThrow();
    expect(()=>inspectOtioCutPreview(project,JSON.stringify({
      ...data,native_change_proposals:[],
    }))).toThrow();
    expect(()=>inspectOtioCutPreview(project,JSON.stringify({
      ...data,native_change_proposals:[{type:"download_source",uri:"http://invalid.example"}],
    }))).toThrow();
  });
  it("cannot convert external NLE clip extension into a Motionwright end trim",()=>{
    const project=reviewableOtioProject(),data=sampleOtioPreview(project);
    const duration={num:"13",den:"1"};
    data.native_change_proposals[1]={type:"set_scene_duration",scene_id:project.scenes[2].id,duration};
    expect(()=>inspectOtioCutPreview(project,JSON.stringify(data))).toThrow(/cannot extend/i);
  });
  it("requires an end trim that a supported OTIO source rate can express",()=>{
    const project=reviewableOtioProject(),data=sampleOtioPreview(project);
    const scene_id=project.scenes[2].id;
    data.native_change_proposals[1]={type:"set_scene_duration",scene_id,duration:{num:"297",den:"37"}};
    expect(()=>inspectOtioCutPreview(project,JSON.stringify(data))).toThrow(/whole number of frames/i);

    data.native_change_proposals[1]={type:"set_scene_duration",scene_id,duration:{num:"201",den:"25"}};
    expect(()=>inspectOtioCutPreview(project,JSON.stringify(data))).toThrow(/whole number of frames/i);

    data.media_refs_verified=1;
    data.missing_references_retained--;
    data.property_fidelity[4].missing_count=data.missing_references_retained;
    for(const den of ["24","25","30","60"]){
      data.native_change_proposals[1]={type:"set_scene_duration",scene_id,duration:{num:String(8*Number(den)+1),den}};
      expect(inspectOtioCutPreview(project,JSON.stringify(data)).native_change_proposals[1])
        .toEqual(data.native_change_proposals[1]);
    }
  });
  it("honors existing project and scene content locks plus human approval",()=>{
    const project=reviewableOtioProject(),data=sampleOtioPreview(project);
    project.scenes[0].status="approved";
    expect(()=>inspectOtioCutPreview(project,JSON.stringify(data))).toThrow(/review/i);
    project.scenes[0].status="draft";
    project.locks.push({id:"test-lock",resource:"scene:"+project.scenes[2].id,kind:"timing",note:"source lock"});
    expect(()=>inspectOtioCutPreview(project,JSON.stringify(data))).toThrow(/locked/i);
  });
  it("blocks an indirectly retimed scene while preserving unrelated locks and the source",()=> {
    const project=reviewableOtioProject();
    const proposal=sampleOtioPreview(project);
    const shifted=project.scenes[0].id;
    const scope="scene:"+shifted;
    expect(proposal.native_change_proposals.some(edit=>edit.scene_id===shifted)).toBe(false);
    project.locks.push({id:"ripple-lock",resource:scope,kind:"timing",note:"Keep the first scene's start"});
    const before=structuredClone(project);
    expect(()=>inspectOtioCutPreview(project,JSON.stringify(proposal))).toThrow(new RegExp("locked: "+scope));
    expect(project).toEqual(before);

    project.locks[0].kind="style";
    const revised=structuredClone(project);
    expect(inspectOtioCutPreview(project,JSON.stringify(proposal))).toEqual(proposal);
    expect(project).toEqual(revised);
  });

  it("refuses invalid pasted JSON and over-budget input",()=>{
    const project=reviewableOtioProject();
    expect(()=>inspectOtioCutPreview(project,"not json")).toThrow();
    expect(()=>inspectOtioCutPreview(project," ".repeat(130000))).toThrow();
    const proposal = sampleOtioPreview(project);
    proposal.loss_report = Array.from({length:64}, () => "\u5207".repeat(530));
    const oversized = " ".repeat(30_000) + JSON.stringify(proposal);
    expect(oversized.length).toBeLessThan(128_000);
    expect(new TextEncoder().encode(oversized).length).toBeGreaterThan(128_000);
    expect(()=>inspectOtioCutPreview(project,oversized)).toThrow(/128,000 UTF-8 bytes/);
    proposal.loss_report = ["Source \u0086 report"];
    expect(()=>inspectOtioCutPreview(project,JSON.stringify(proposal))).toThrow(/loss descriptions/);
  });
  it("exposes the source-bound file chooser in the actual owner review screen",()=>{
    const project=reviewableOtioProject();
    const markup=renderToStaticMarkup(createElement(OtioCutReviewWorkbench,{
      project,commit:async()=>{throw new Error("no owner action during display");},
      busy:false,desktopMode:true,
    }));
    expect(markup).toContain('aria-label="OTIO bridge proposal JSON file"');
    expect(markup).toContain('type="file"');
    expect(markup).toContain('accept=".json,application/json"');
    expect(markup).toContain('aria-label="OTIO imported cut preview JSON"');
    expect(markup).toContain('Create the original media-bound OTIO bundle');
    expect(markup).toContain('aria-label="New OTIO media bundle destination"');
    expect(markup).toContain('aria-label="Original OTIO video asset 1"');
    expect(markup).toContain('aria-label="Original OTIO media source 1"');
    expect(markup).toContain("Saved Project original (CAS)");
    expect(markup).not.toContain('aria-label="Original OTIO MP4 file path 1"');
    expect(markup).toContain('Export original media-bound OTIO bundle');
    expect(markup).toContain('Preview edited OTIO with verified media');
    expect(markup).not.toContain("Commit reviewed OTIO cut");
  });
  it("reads a real bridge proposal file into the existing review without mutating the project",async()=>{
    const project=reviewableOtioProject();
    const original=structuredClone(project);
    const preview=sampleOtioPreview(project);
    const content=JSON.stringify(preview);
    const file=new Blob([content],{type:"application/json"});
    const selected=await readOtioCutProposalFile(project,{
      name:"original-preview.json",size:file.size,arrayBuffer:()=>file.arrayBuffer(),
    });
    expect(selected.text).toBe(content);
    expect(selected.preview).toEqual(preview);
    expect(selected.preview.edit_imported).toBe(false);
    expect(selected.preview.publication_approved).toBe(false);
    expect(project).toEqual(original);
  });
  it("refuses oversized, wrong-extension or changed proposal files before any review",async()=>{
    const project=reviewableOtioProject();
    const bytes=new Blob([JSON.stringify(sampleOtioPreview(project))]);
    const read=()=>bytes.arrayBuffer();
    await expect(readOtioCutProposalFile(project,{
      name:"edited.otio",size:bytes.size,arrayBuffer:read,
    })).rejects.toThrow(/JSON proposal/);
    await expect(readOtioCutProposalFile(project,{
      name:"preview.json",size:128001,arrayBuffer:read,
    })).rejects.toThrow(/128,000/);
    await expect(readOtioCutProposalFile(project,{
      name:"preview.json",size:bytes.size+1,arrayBuffer:read,
    })).rejects.toThrow(/changed while reading/);
  });
  it("refuses invalid UTF-8 and proposals for an earlier saved revision",async()=>{
    const project=reviewableOtioProject();
    const bad=new Blob([new Uint8Array([0xff,0xfe])]);
    await expect(readOtioCutProposalFile(project,{
      name:"preview.json",size:bad.size,arrayBuffer:()=>bad.arrayBuffer(),
    })).rejects.toThrow(/UTF-8/);
    const stale={...sampleOtioPreview(project),
      expected_project_revision:project.revision+1};
    const staleBlob=new Blob([JSON.stringify(stale)]);
    await expect(readOtioCutProposalFile(project,{
      name:"preview.json",size:staleBlob.size,
      arrayBuffer:()=>staleBlob.arrayBuffer(),
    })).rejects.toThrow(/stale, foreign/);
  });
});
