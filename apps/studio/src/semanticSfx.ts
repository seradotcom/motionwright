/** MW05-E08-03 — original, source-bound semantic SFX placement.
 *
 * This is a closed arrangement and provenance contract at EXACT 30 fps.
 * It never invents audio, reads a path or certifies WAV/rights/loudness.
 * The owner-local storage and native PCM mixer verify real imported bytes.
 */
import type { Project, RationalTime, Scene } from "./types";
import { selectedAudioScenes } from "./audioRecipeContract";

export const SFX_CUE_SCHEMA="motionwright.semantic-sfx/1";
export type SfxEvent="scene_reveal"|"beat_emphasis"|"ui_focus"|"confirmation"|"impact"|"transition";
export type SfxAnchor={kind:"scene_start"}|{kind:"beat_start";beat_id:string};
export interface SemanticSfxCue {
  schema:string;
  id:string;
  scene_id:string;
  event:SfxEvent;
  anchor:SfxAnchor;
  offset_frames:number;
  source_asset_id:string;
  source_sha256:string;
  source_frames:number;
  gain_milli_db:number;
  attack_frames:number;
  release_frames:number;
  tail_policy?:"within_scene"|"continue_across_cuts";
  original_source_attestation:string;
}
export interface ScheduledSfx {
  cue_id:string;
  absolute_start_frame:number;
  absolute_end_frame:number;
  first_sample:number;
  sample_count:number;
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sha=/^[0-9a-f]{64}$/;
const EVENT_KINDS=["scene_reveal","beat_emphasis","ui_focus","confirmation","impact","transition"];
const CUE_KEYS=["schema","id","scene_id","event","anchor","offset_frames","source_asset_id",
  "source_sha256","source_frames","gain_milli_db","attack_frames","release_frames","original_source_attestation"];
function invalid(message:string):never {throw new Error(message);}
function exactly(source:object, keys:string[]):void{
  const a=Object.keys(source).sort(),b=[...keys].sort();
  if(a.length!==b.length || a.some((x,i)=>x!==b[i]))invalid("Unknown or missing semantic SFX schema fields.");
}
function exactFrame(time: RationalTime): bigint {
  if(!/^-?\d+$/.test(time.num)||!/^-?\d+$/.test(time.den))
    invalid("Invalid rational SFX time.");
  const n=BigInt(time.num),d=BigInt(time.den);
  if(d<=0n||n<0n || (n*30n)%d!==0n)
    invalid("SFX timeline anchors must be exact at 30 fps; no implicit snap.");
  return n * 30n / d;
}
function frame(time: RationalTime): number {
  const index = exactFrame(time);
  if (index > 36_000n) invalid("SFX source timeline is too long.");
  return Number(index);
}
export function validateSemanticSfx(project:Project,cue:SemanticSfxCue):ScheduledSfx{
  if(!cue || typeof cue!=="object" || Array.isArray(cue))invalid("Invalid SFX cue schema.");
  exactly(cue,Object.hasOwn(cue,"tail_policy")?[...CUE_KEYS,"tail_policy"]:CUE_KEYS);
  if(Object.hasOwn(cue,"tail_policy") && !["within_scene","continue_across_cuts"].includes(cue.tail_policy!))
    invalid("Unsupported semantic SFX tail policy.");
  if(cue.schema!==SFX_CUE_SCHEMA || !uuid.test(cue.id) || !uuid.test(cue.scene_id) ||
    !EVENT_KINDS.includes(cue.event) ||
    !Number.isInteger(cue.offset_frames) || cue.offset_frames< -15 || cue.offset_frames>30 ||
    !Number.isInteger(cue.source_frames) || cue.source_frames<1 || cue.source_frames>180 ||
    !Number.isInteger(cue.gain_milli_db) || cue.gain_milli_db< -36000 || cue.gain_milli_db>0 ||
    !Number.isInteger(cue.attack_frames) || cue.attack_frames<0 || cue.attack_frames>30 ||
    !Number.isInteger(cue.release_frames) || cue.release_frames<0 || cue.release_frames>90 ||
    cue.attack_frames+cue.release_frames>=cue.source_frames ||
    !cue.original_source_attestation.trim() ||
    [...cue.original_source_attestation].length>160 ||
    /\p{Cc}/u.test(cue.original_source_attestation) || !uuid.test(cue.source_asset_id) ||
    !sha.test(cue.source_sha256))
    invalid("SFX requires bounded original WAV source, timing, energy envelope and author declaration.");
  if(!project.assets.some(a=>a.id===cue.source_asset_id && a.content_sha256===cue.source_sha256 &&
    ["audio/wav","audio/x-wav","audio/wave"].includes(a.media_type)))
    invalid("SFX references a missing or mismatched imported stereo WAV Asset.");
  const sceneIndex=project.scenes.findIndex(scene=>scene.id===cue.scene_id);
  if(sceneIndex<0)invalid("SFX source scene is missing.");
  const scene=project.scenes[sceneIndex];
  let relative=0;
  if(cue.anchor.kind==="scene_start"){
    exactly(cue.anchor,["kind"]);
  }else if(cue.anchor.kind==="beat_start"){
    exactly(cue.anchor,["kind","beat_id"]);
    const id=cue.anchor.beat_id;
    const target=scene.beats.find(b=>b.id===id);
    if(!target)invalid("SFX beat is no longer in the source scene.");
    relative=frame(target.start);
  }else{
    invalid("Unsupported SFX semantic anchor.");
  }
  const at=relative+cue.offset_frames;
  if(at<0 || at>=frame(scene.duration))invalid("SFX onset must stay inside its authored scene interval.");
  if((cue.tail_policy??"within_scene")==="within_scene" && at+cue.source_frames>frame(scene.duration))
    invalid("SFX source tail leaves its authored scene interval.");
  const begin=frame(scene.start)+at,end=begin+cue.source_frames;
  if(cue.tail_policy==="continue_across_cuts"){
    const remaining=project.scenes.reduce((total,item,index)=>{
      const duration=frame(item.duration);
      return index>=sceneIndex ? total+duration : total;
    },0);
    if(at+cue.source_frames>remaining)invalid("SFX source tail exceeds the complete project cut; no implicit trim.");
  }
  // Preserve editorial positions for source review. Saved cuts rebase them separately.
  if(end>36000)invalid("SFX placement exceeds bounded native film.");
  return {cue_id:cue.id,absolute_start_frame:begin,absolute_end_frame:end,
    first_sample:begin*1600,sample_count:cue.source_frames*1600};
}
function checkedSchedule(scheduled: ScheduledSfx[]): ScheduledSfx[] {
  scheduled.sort((a, b) => a.absolute_start_frame - b.absolute_start_frame || a.cue_id.localeCompare(b.cue_id));
  let ending: number[] = [];
  for (const item of scheduled) {
    ending = ending.filter(end => end > item.absolute_start_frame);
    if (ending.length >= 4) invalid("SFX simultaneous mix exceeds four imported sources.");
    ending.push(item.absolute_end_frame);
  }
  return scheduled;
}

function checkSfxCut(scenes: Scene[], byScene: Map<string, ScheduledSfx[]>): void {
  if (!scenes.some(scene => byScene.has(scene.id))) return;
  const total = scenes.reduce((frames, scene) => frames + exactFrame(scene.duration), 0n);
  const cut: ScheduledSfx[] = [];
  let cursor = 0n;
  for (const scene of scenes) {
    const sourceStart = exactFrame(scene.start);
    for (const placement of byScene.get(scene.id) ?? []) {
      const start = cursor + BigInt(placement.absolute_start_frame) - sourceStart;
      const end = start + BigInt(placement.absolute_end_frame - placement.absolute_start_frame);
      if (end > total || end > 36_000n) invalid("SFX tail exceeds the selected delivery cut; no implicit trim.");
      cut.push({ ...placement, absolute_start_frame: Number(start), absolute_end_frame: Number(end), first_sample: Number(start) * 1600 });
    }
    cursor += exactFrame(scene.duration);
  }
  checkedSchedule(cut);
}

export function validateSfxProject(project: Project): ScheduledSfx[] {
  const cues = project.audio.sfx_cues ?? [];
  if (cues.length > 64) invalid("SFX cue collection exceeds budget.");
  const seen = new Set<string>();
  const byScene = new Map<string, ScheduledSfx[]>();
  const source = checkedSchedule(cues.map(cue => {
    if (seen.has(cue.id)) invalid("Duplicate semantic SFX identity.");
    seen.add(cue.id);
    const placement = validateSemanticSfx(project, cue);
    const placements = byScene.get(cue.scene_id) ?? [];
    placements.push(placement);
    byScene.set(cue.scene_id, placements);
    return placement;
  }));
  // Like Domain, keep legacy scene-local admission and validate cuts when a tail opts in.
  if (cues.some(cue => cue.tail_policy === "continue_across_cuts")) {
    for (const profile of project.deliverables) checkSfxCut(selectedAudioScenes(project, profile.id), byScene);
  }
  return source;
}

export function validatedSfxCueUpsert(project: Project, cue: SemanticSfxCue): SemanticSfxCue[] {
  const old=project.audio.sfx_cues??[];
  const idx=old.findIndex(c=>c.id===cue.id);
  if(idx>=0 && old[idx].scene_id!==cue.scene_id)invalid("SFX identity cannot move scenes.");
  const next=[...old];
  if(idx>=0)next[idx]=structuredClone(cue);
  else next.push(structuredClone(cue));
  validateSfxProject({ ...project, audio: { ...project.audio, sfx_cues: next } });
  return next;
}
