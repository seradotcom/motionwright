/** Read-only source-bound Tauri transport for the original active narration.
 * Native Rust performs the full canonical digest and revision checks. */
import {invoke} from "@tauri-apps/api/core";
import type {Project} from "./types";
import type {
 NarrationSourceResponse,NarrationSourceSnapshot,NarrationReplacementResponse,
} from "./narrationReviewTypes";

const HEX=/^[0-9a-f]{64}$/;
const desktop=()=>typeof window!=="undefined"&&"__TAURI_INTERNALS__" in window;
const invalid=(reason:string):never=>{throw new Error(reason)};
const scope=(project:Project)=>({
 project_id:project.id,generation:project.generation,revision:project.revision,
});
const record=(raw:unknown,where:string):Record<string,unknown>=>{
 if(!raw||typeof raw!=="object"||Array.isArray(raw))
   return invalid(where+" must be a source-bound object.");
 return raw as Record<string,unknown>;
};
const keys=(row:Record<string,unknown>,set:string[],where:string)=>{
 if(Object.keys(row).length!==set.length||set.some(k=>!Object.hasOwn(row,k)))
   invalid(where+" contains unrecognized or missing fields.");
};
const canonical=(value:unknown):string=>{
 if(Array.isArray(value))return "["+value.map(canonical).join(",")+"]";
 if(value && typeof value==="object"){
   const row=value as Record<string,unknown>;
   return "{"+Object.keys(row).sort().map(key=>JSON.stringify(key)+":"+canonical(row[key])).join(",")+"}";
 }
 const literal=JSON.stringify(value);
 if(typeof literal!=="string")return invalid("Narration source contains an unserializable value.");
 return literal;
};
const matchesOriginalNarration=(project:Project,src:Record<string,unknown>):boolean=>{
 const track=project.audio.voice_tracks.find(v=>v.id===project.audio.active_voice_track_id);
 if(!track||canonical(src.voice_track)!==canonical(track))return false;
 const asset=project.assets.find(asset=>asset.id===track.asset_id);
 if(!asset||asset.content_sha256!==track.source_sha256||!asset.media_type.startsWith("audio/"))return false;
 const segments=project.audio.transcript.filter(s=>s.voice_track_id===track.id);
 if(!segments.length||segments.length>5000)return false;
 const segmentIds=new Set(segments.map(s=>s.id));
 const cues=project.audio.cues.filter(c=>c.source_segment_id!==null&&segmentIds.has(c.source_segment_id));
 const byId=<T extends {id:string}>(items:T[])=>[...items].sort((a,b)=>a.id.localeCompare(b.id));
 return canonical(byId(segments))===canonical(byId(src.transcript as typeof segments))&&
   canonical(byId(cues))===canonical(byId(src.cues as typeof cues));
};
const noClaims=(row:Record<string,unknown>,list:string[],where:string)=>{
 for(const key of list)if(row[key]!==false)
   invalid(where+" must not claim human authentication, publication or native execution.");
};
export function validateNarrationSourceReply(
 project:Project,value:unknown,sourceRevision=project.revision,
):NarrationSourceResponse{
 const historical = sourceRevision !== project.revision;
 if (!Number.isSafeInteger(sourceRevision) || sourceRevision < 0 || sourceRevision > project.revision)
   invalid("Narration baseline revision is outside the saved project.");
 const reply=record(value,"Narration source receipt");
 keys(reply,["schema","source","project_revision","recordable_content_sha256",
   "recordable_source_verified","recorded_take","read_only","lock_authenticated",
   "media_decoded","creative_approval"],"Narration source receipt");
 if(reply.schema!=="motionwright.narration-source-preview/1"||
    reply.project_revision!==project.revision||reply.read_only!==true||
    reply.creative_approval!=="REQUIRES_HUMAN_REVIEW")
   invalid("Original narration receipt belongs to another project revision.");
 noClaims(reply,["lock_authenticated","media_decoded"],"Narration source receipt");
 const src=record(reply.source,"Narration baseline");
 keys(src,["schema","project_id","generation","revision","voice_track",
   "transcript","cues","exact_content_sha256","source_classification",
   "timing_review","human_owner_lock_authenticated","audio_media_bytes_decoded",
   "publication_approved"],"Narration baseline");
 if(src.schema!=="motionwright.narration-source-snapshot/1"||
    src.project_id!==project.id||src.generation!==project.generation||
    src.revision!==sourceRevision||
    typeof src.exact_content_sha256!=="string"||!HEX.test(src.exact_content_sha256)||
    !["REQUIRES_MANUAL_TIMING_REVIEW","SOURCE_MANUAL_OR_MEASURED_HIGH_CONFIDENCE_ONLY"].includes(src.timing_review as string)||
    !Array.isArray(src.transcript)||!Array.isArray(src.cues)||
    src.transcript.length<1||src.transcript.length>5000||src.cues.length>5000||
     src.source_classification!=="EXISTING_PROJECT_AUDIO_NOT_IMPORTED_ASR_TRUTH" ||
     (!historical&&!matchesOriginalNarration(project,src)))
   invalid("Narration baseline source, timing or digest is invalid.");
 noClaims(src,["human_owner_lock_authenticated","audio_media_bytes_decoded","publication_approved"],"Narration baseline");
 if(typeof reply.recordable_source_verified!=="boolean"||
   !(reply.recordable_content_sha256===null ||
     typeof reply.recordable_content_sha256==="string"&&HEX.test(reply.recordable_content_sha256))||
   (reply.recordable_source_verified!== (reply.recordable_content_sha256!==null))||
   (historical&&reply.recordable_source_verified))
    invalid("Recordable narration source is inconsistent or unverifiable.");
 if (historical) {
   const track=record(src.voice_track,"Saved narration take");
   const transcript=src.transcript as NarrationSourceSnapshot["transcript"];
   const cues=src.cues as NarrationSourceSnapshot["cues"];
   const ids=new Set(transcript.map(segment=>segment?.id));
   if (typeof track.id!=="string"||typeof track.label!=="string"||
       typeof track.source_sha256!=="string"||!HEX.test(track.source_sha256)||
       ids.size!==transcript.length||
       transcript.some(segment=>typeof segment?.id!=="string"||segment.voice_track_id!==track.id)||
       cues.some(cue=>typeof cue?.id!=="string"||cue.source_segment_id===null||!ids.has(cue.source_segment_id)))
     invalid("Saved narration does not bind its transcript and cues to one original take.");
 }
 const recorded=project.production_design?.narration_take_lock??null;
 if(canonical(reply.recorded_take)!==canonical(recorded))
   invalid("Narration lock readback does not match current canonical project snapshot.");
 return reply as unknown as NarrationSourceResponse;
}
export function validateNarrationImpactReply(project:Project,original:NarrationSourceSnapshot,value:unknown):NarrationReplacementResponse{
 const reply=record(value,"Narration replacement response");
 keys(reply,["schema","impact","timeline_review","applied","source_locked",
   "owner_approval","media_or_captions_rendered"],"Narration replacement response");
 noClaims(reply,["applied","source_locked","media_or_captions_rendered"],"Narration replacement response");
 if(reply.schema!=="motionwright.narration-impact-preview/1"||reply.owner_approval!=="REQUIRED")
   invalid("Narration source preview cannot approve or execute a replacement.");
 const impact=record(reply.impact,"Narration impact");
 const timeline=record(reply.timeline_review,"Narration dependency map");
 keys(impact,["schema","previous_project_revision","next_project_revision",
   "previous_source_sha256","candidate_source_sha256","changed_segment_ids",
   "changed_cue_ids","affected_spans","voice_media_replaced","caption_timing_invalidation",
   "cuts_broll_invalidation","sound_mix_invalidation","scene_dependency_validation",
   "origin_locked_source_unchanged","candidate_committed","human_owner_approved"],"Narration impact");
 keys(timeline,["schema","project_id","generation","source_revision","current_revision",
   "exact_source_sha256","locally_overlapping_scene_ids","scene_ids_requiring_cut_review",
   "scene_ids_requiring_broll_review","deliverable_ids_requiring_caption_review",
   "source_scene_count","dependency_scope","impact_reason","original_content_preserved",
   "project_mutated","media_rendered","audio_regenerated","human_approved"],"Narration dependency map");
 noClaims(impact,["candidate_committed","human_owner_approved"],"Narration impact");
 if(impact.schema!=="motionwright.narration-impact-preview/1"||
    impact.origin_locked_source_unchanged!==true||
    impact.scene_dependency_validation!=="NOT_RUN"||
    impact.caption_timing_invalidation!=="CAPTIONS_MUST_REGENERATE_AND_HUMAN_REVIEW"||
    impact.cuts_broll_invalidation!=="CUTS_AND_BROLL_REQUIRE_REEVALUATION"||
    !["MIX_VOICE_BUS_MUST_REMEASURE",
      "MIX_MUST_REVIEW_CUE_AND_TIMING_CONSEQUENCES"].includes(impact.sound_mix_invalidation as string)||
    typeof impact.voice_media_replaced!=="boolean"||
    !Array.isArray(impact.changed_segment_ids)||!Array.isArray(impact.changed_cue_ids)||
    !Array.isArray(impact.affected_spans)||impact.affected_spans.length>10000||
    timeline.schema!=="motionwright.narration-timeline-dependency-preview/1"||
    timeline.source_scene_count!==project.scenes.length||
    timeline.dependency_scope!=="CONSERVATIVE_WHOLE_PROJECT_CUT_BROLL_REVIEW"||
    timeline.original_content_preserved!==true)
   invalid("Narration impact cannot claim verified editorial output or omit source evidence.");
 const captions=project.deliverables.filter(profile=>profile.captions||profile.burn_in_captions).map(profile=>profile.id);
 if(!Array.isArray(timeline.deliverable_ids_requiring_caption_review)||
    canonical(timeline.deliverable_ids_requiring_caption_review)!==canonical(captions)||
    !Array.isArray(timeline.locally_overlapping_scene_ids)||
    timeline.locally_overlapping_scene_ids.some((id:unknown)=>typeof id!=="string"||
      !project.scenes.some(scene=>scene.id===id))||
    new Set(timeline.locally_overlapping_scene_ids).size!==timeline.locally_overlapping_scene_ids.length)
   invalid("Narration impact omitted a caption profile or referenced a foreign scene.");
 if(impact.previous_source_sha256!==original.exact_content_sha256||
    impact.next_project_revision!==project.revision||
    impact.previous_project_revision!==original.revision||
    timeline.project_id!==project.id||timeline.generation!==project.generation||
    timeline.current_revision!==project.revision||
    timeline.source_revision!==original.revision||
    timeline.exact_source_sha256!==impact.candidate_source_sha256||
    typeof impact.candidate_source_sha256!=="string"||!HEX.test(impact.candidate_source_sha256))
   invalid("Narration replacement receipt is stale, foreign or has a changed source digest.");
 noClaims(timeline,["project_mutated","media_rendered","audio_regenerated","human_approved"],"Narration dependency map");
 if(!Array.isArray(timeline.scene_ids_requiring_cut_review) ||
   !Array.isArray(timeline.scene_ids_requiring_broll_review) ||
   JSON.stringify(timeline.scene_ids_requiring_cut_review)!==
     JSON.stringify(project.scenes.map(scene=>scene.id)) ||
   JSON.stringify(timeline.scene_ids_requiring_broll_review)!==
     JSON.stringify(project.scenes.map(scene=>scene.id)))
   invalid("Narration dependency mapping cannot omit unverified downstream scenes.");
 return reply as unknown as NarrationReplacementResponse;
}
export async function nativeNarrationSourceSnapshot(project:Project,sourceRevision?:number):Promise<NarrationSourceResponse>{
 if(!desktop())throw new Error("Narration baseline requires canonical desktop source.");
 if(sourceRevision!==undefined&&(!Number.isSafeInteger(sourceRevision)||sourceRevision<0||sourceRevision>=project.revision))
   throw new Error("Select an earlier saved project revision.");
 const request={...scope(project),...(sourceRevision===undefined?{}:{source_revision:sourceRevision})};
 const result:unknown=await invoke("native_narration_take_snapshot",{request});
 return validateNarrationSourceReply(project,result,sourceRevision);
}
export async function nativeNarrationReplacementImpact(
 project:Project,original:NarrationSourceSnapshot
):Promise<NarrationReplacementResponse>{
 if(!desktop())throw new Error("Narration impact requires canonical desktop source.");
 if(original.project_id!==project.id||original.generation!==project.generation||
   original.revision>=project.revision||!HEX.test(original.exact_content_sha256))
   throw new Error("Narration baseline is stale or belongs to another project.");
 const result:unknown=await invoke("native_narration_replacement_impact",{
   request:{...scope(project),original,expected_original_sha256:original.exact_content_sha256},
 });
 return validateNarrationImpactReply(project,original,result);
}
