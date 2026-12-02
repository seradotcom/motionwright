import { describe,expect,it } from "vitest";
import { applyChange } from "./api";
import { fixtureProject } from "./fixture";
import { validateSemanticSfx,validateSfxProject,SFX_CUE_SCHEMA } from "./semanticSfx";
import type { SemanticSfxCue } from "./semanticSfx";
import type { Project } from "./types";

const SHA="a".repeat(64);
const sceneId="00000000-0000-4000-8000-0000000000f0";
const assetId="00000000-0000-4000-8000-0000000000f1";
const cueId="00000000-0000-4000-8000-0000000000f2";
function ready():Project{
  const p=structuredClone(fixtureProject);
  p.schema_version=2;p.locks=[];p.branch_workspaces=[];p.reviews=[];
  p.scenes=p.scenes.slice(0,1);
  p.scenes[0].id=sceneId;
  p.scenes[0].start={num:"0",den:"1"};
  p.scenes[0].duration={num:"6",den:"1"};
  p.scenes[0].beats=[];
  p.assets.push({id:assetId,name:"Original source",media_type:"audio/wav",
    content_sha256:SHA,source_revision:"fixture-only"});
  p.audio.sfx_cues=[];
  return p;
}
function cue():SemanticSfxCue{
  return {
    schema:SFX_CUE_SCHEMA,id:cueId,scene_id:sceneId,event:"ui_focus",
    anchor:{kind:"scene_start"},offset_frames:5,
    source_asset_id:assetId,source_sha256:SHA,source_frames:30,
    gain_milli_db:-12000,attack_frames:3,release_frames:8,
    original_source_attestation:"I authored this original stereo WAV",
  };
}
describe("source-bound semantic SFX choreography at 30 fps / 48 kHz",()=>{
  it("calculates exact scene-anchored frames and actual 48 kHz PCM sample regions",async()=>{
    const p=ready(),placed=cue();
    expect(validateSemanticSfx(p,placed)).toEqual({
      cue_id:cueId,absolute_start_frame:5,absolute_end_frame:35,
      first_sample:8000,sample_count:48000,
    });
    const added=await applyChange(p,{type:"upsert_semantic_sfx",cue:placed});
    expect(added.audio.sfx_cues).toEqual([placed]);
    expect(added.scenes[0].status).toBe("draft");
    expect(added.assets).toEqual(p.assets);
    expect(added.revision).toBe(p.revision+1);
    await expect(applyChange(added,{type:"remove_asset",asset_id:assetId}))
      .rejects.toThrow(/SFX cue/);
    const removed=await applyChange(added,{type:"remove_semantic_sfx",cue_id:cueId});
    expect(removed.audio.sfx_cues).toEqual([]);
    const cleared=await applyChange(removed,{type:"remove_asset",asset_id:assetId});
    expect(cleared.assets.some(a=>a.id===assetId)).toBe(false);
  });
  it("retains WAV sources used by another saved branch",async()=>{
    const project=ready();
    const main=project.active_branch;
    const fork=await applyChange(project,{type:"create_branch",name:"Sound alternate"});
    const alternative=fork.branches.find(branch=>branch.name==="Sound alternate")!.id;
    const checked=await applyChange(fork,{type:"checkout_branch",branch_id:alternative});
    const authored=await applyChange(checked,{type:"upsert_semantic_sfx",cue:cue()});
    const inactive=await applyChange(authored,{type:"checkout_branch",branch_id:main});
    const deletion={type:"remove_asset",asset_id:assetId} as const;
    const before=structuredClone(inactive);
    await expect(applyChange(inactive,deletion)).rejects.toThrow(/SFX cue/);
    expect(inactive).toEqual(before);
    const reopened=await applyChange(inactive,{type:"checkout_branch",branch_id:alternative});
    expect(reopened.audio.sfx_cues).toEqual([cue()]);
    const cleared=await applyChange(reopened,{type:"remove_semantic_sfx",cue_id:cueId});
    const result=await applyChange(cleared,deletion);
    expect(result.assets.some(asset=>asset.id===assetId)).toBe(false);
  });
  it("anchors to explicitly authored beats without inferred clock/time stretch",()=>{
    const p=ready();
    p.scenes[0].beats=[{id:"00000000-0000-4000-8000-0000000000f3",
      label:"UI focus",objective:"Original semantic cue",
      start:{num:"4",den:"5"},duration:{num:"2",den:"5"}}];
    const anchored={...cue(),anchor:{kind:"beat_start" as const,
      beat_id:p.scenes[0].beats[0].id},offset_frames:-4};
    expect(validateSemanticSfx(p,anchored).first_sample).toBe(32000);
    const stale={...anchored,anchor:{kind:"beat_start" as const,
      beat_id:crypto.randomUUID()}};
    expect(()=>validateSemanticSfx(p,stale)).toThrow(/no longer/);
    p.scenes[0].beats[0].start={num:"1",den:"43"};
    expect(()=>validateSemanticSfx(p,anchored)).toThrow(/exact at 30/);
  });
  it("preserves authored tail positions after a gap when they fit the compacted cut", async () => {
    const p = ready();
    p.scenes[0].start = { num: "9", den: "1" };
    p.scenes[0].duration = { num: "1", den: "1" };
    p.scenes.push({
      ...p.scenes[0], id: crypto.randomUUID(), start: { num: "10", den: "1" },
    });
    const source = { ...cue(), offset_frames: 15, tail_policy: "continue_across_cuts" as const };
    expect(validateSemanticSfx(p, source)).toMatchObject({
      absolute_start_frame: 285, absolute_end_frame: 315, first_sample: 456_000, sample_count: 48_000,
    });
    const saved = await applyChange(p, { type: "upsert_semantic_sfx", cue: source });
    expect(saved.audio.sfx_cues).toEqual([source]);
    saved.scenes.pop();
    expect(() => validateSemanticSfx(saved, source)).toThrow(/complete project cut/);
  });

  it("keeps a continued tail inside every saved cut that includes its scene", async () => {
    const p = ready(), first = p.scenes[0];
    first.duration = { num: "1", den: "1" };
    const second = { ...first, id: crypto.randomUUID(), start: { num: "2", den: "1" } };
    p.scenes.push(second);
    const profile = p.deliverables[1];
    profile.included_scene_ids = [first.id];
    const source = { ...cue(), offset_frames: 25, source_frames: 16, tail_policy: "continue_across_cuts" as const };
    expect(validateSemanticSfx(p, source).absolute_end_frame).toBe(41);
    await expect(applyChange(p, { type: "upsert_semantic_sfx", cue: source })).rejects.toThrow(/selected delivery cut/);
    expect(p.audio.sfx_cues).toEqual([]);
    profile.included_scene_ids = [second.id, first.id];
    await expect(applyChange(p, { type: "upsert_semantic_sfx", cue: source })).rejects.toThrow(/selected delivery cut/);
    profile.included_scene_ids = [first.id, second.id];
    const saved = await applyChange(p, { type: "upsert_semantic_sfx", cue: source });
    expect(saved.audio.sfx_cues).toEqual([source]);
    await expect(applyChange(saved, {
      type: "upsert_deliverable", profile: { ...profile, included_scene_ids: [first.id] },
    })).rejects.toThrow(/selected delivery cut/);
    profile.included_scene_ids = [second.id];
    expect((await applyChange(p, { type: "upsert_semantic_sfx", cue: source })).audio.sfx_cues).toEqual([source]);
  });

  it("rechecks simultaneous sources when a saved cut removes an editorial gap", () => {
    const p = ready(), first = p.scenes[0];
    first.duration = { num: "1", den: "1" };
    const second = { ...first, id: crypto.randomUUID(), start: { num: "2", den: "1" } };
    p.scenes.push(second);
    const tail = { ...cue(), offset_frames: 25, source_frames: 16, tail_policy: "continue_across_cuts" as const };
    p.audio.sfx_cues = Array.from({ length: 4 }, () => ({ ...tail, id: crypto.randomUUID() }));
    p.audio.sfx_cues.push({ ...cue(), id: crypto.randomUUID(), scene_id: second.id, offset_frames: 10, source_frames: 16 });
    expect(() => validateSfxProject(p)).toThrow(/simultaneous mix/);
    p.audio.sfx_cues[4].offset_frames = 11;
    expect(validateSfxProject(p).map(placement => placement.absolute_start_frame)).toEqual([25, 25, 25, 25, 71]);
  });

  it("rejects invented WAV rights, unknown schema, overrun and source digest mismatch",()=>{
    const p=ready(),c=cue();
    const bad=[
      {...c,source_sha256:"b".repeat(64)},
      {...c,source_asset_id:crypto.randomUUID()},
      {...c,original_source_attestation:""},
      {...c,offset_frames:-10},
      {...c,source_frames:0},
      {...c,release_frames:30},
      {...c,gain_milli_db:1},
      {...c,source_frames:200},
      {...c,external_audio_url:"https://example.org/track.wav"} as unknown as SemanticSfxCue,
      {...c,anchor:{kind:"scene_start" as const,arbitrary_script:"bad"}} as unknown as SemanticSfxCue,
    ];
    for(const source of bad)expect(()=>validateSemanticSfx(p,source)).toThrow();
  });
  it("forbids five overlapping sources and duplicate identities without mutating source",async()=>{
    let p=ready();
    for(let n=0;n<4;n++){
      p=await applyChange(p,{type:"upsert_semantic_sfx",
        cue:{...cue(),id:crypto.randomUUID()}});
    }
    const original=structuredClone(p);
    await expect(applyChange(p,{type:"upsert_semantic_sfx",
      cue:{...cue(),id:crypto.randomUUID()}})).rejects.toThrow(/simultaneous/);
    expect(p).toEqual(original);
    p.audio.sfx_cues!.push(p.audio.sfx_cues![0]);
    expect(()=>validateSfxProject(p)).toThrow(/Duplicate/);
  });
  it("loads legacy projects without a synthesized or approved SFX mix",()=>{
    const p=ready();
    delete p.audio.sfx_cues;
    expect(validateSfxProject(JSON.parse(JSON.stringify(p)))).toEqual([]);
  });
});
