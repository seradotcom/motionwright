/** Deterministic source review of two ALREADY EDITABLE creative branches.
 *
 * The report does not infer a successful native render, visual taste,
 * authenticity, rights, distillation or branch-merge safety. Manual
 * positive/negative judgements remain ordinary revision-anchored reviews.
 */
import type { AudioCue, BranchState, CanvasNode, Claim, ClaimEditableFields, DeliverableProfile, MixIntent,
  NodeRelation, Project, RationalTime, Scene, SceneBoundary, TranscriptSegment, VoiceTrack } from "./types";
import type { SemanticSfxCue } from "./semanticSfx";
import { recipeVoiceCutBinding, type DeliveryRecipe } from "./deliveryRecipe";
import { validateVisualLayoutTokens } from "./visualLayout";

interface StyleVersions {
  active_version: number;
  candidate_version: number;
}

export type CreativeDifferenceKind =
  | "scene_added" | "scene_omitted" | "scene_copy" | "scene_timing"
  | "scene_renderer" | "scene_beats" | "scene_camera"
  | "node_added" | "node_omitted" | "node_copy" | "node_geometry"
  | "node_style" | "node_motion" | "node_structure"
  | "brief" | "narrative" | "audio" | "visual_language"
  | "deliverables" | "production_design" | "markers" | "locks"
  | "claim_added" | "claim_omitted" | "claim_changed" | "dependency";
export interface CreativeDifference {
  kind: CreativeDifferenceKind;
  scene_id: string | null;
  node_id: string | null;
  summary: string;
  claim_id?: string;
  audio_comparison?: ValueComparison;
  value_comparison?: ValueComparison;
  marker_id?: string;
  lock_id?: string;
  changed_fields?: Array<keyof ClaimEditableFields>;
  style_comparison?: StyleVersions & {groups: string[]};
  layout_role?: StyleVersions & {name: string; active: string | null; candidate: string | null};
  source_comparison?: {
    active: Pick<Claim, "source" | "source_revision">;
    candidate: Pick<Claim, "source" | "source_revision">;
  };
}
export interface CreativeAlternativeReport {
  schema: "motionwright.v05-creative-alternatives/1";
  project_id: string;
  generation: string;
  observed_revision: number;
  active_branch_id: string;
  active_head_revision: number;
  active_base_revision: number;
  candidate_branch_id: string;
  candidate_head_revision: number;
  candidate_base_revision: number;
  verdict: "DIFFERENCES_PRESENT" | "NO_AUTHORED_DIFFERENCE" | "NOT_ASSESSED";
  differences: CreativeDifference[];
  count_by_kind: Partial<Record<CreativeDifferenceKind,number>>;
  active_scene_count: number;
  candidate_scene_count: number;
  active_object_count: number;
  candidate_object_count: number;
  current_brief_vs_candidate: boolean;
  observed_rendered_pixels: false;
  human_approval_recorded: false;
  native_sdk_authority_changed: false;
}
const MAX_SCENES=512,MAX_NODES=16_384,MAX_DIFFS=4_096;
const visualGroups = [
  ["name", "System name"], ["palette", "Palette"], ["type_tokens", "Type tokens"],
  ["motion_grammar", "Motion grammar"], ["anti_slop_rules", "Anti-slop rules"], ["fonts", "Fonts and rights"],
] as const;
function same(left: unknown,right: unknown):boolean {
  if(left===right)return true;
  if(left==null||right==null||typeof left!=="object"||typeof right!=="object")
    return false;
  if(Array.isArray(left)||Array.isArray(right)) {
    return Array.isArray(left)&&Array.isArray(right)&&left.length===right.length&&
      left.every((value,i)=>same(value,right[i]));
  }
  const l=left as Record<string,unknown>, r=right as Record<string,unknown>;
  const keys=Object.keys(l);
  return keys.length===Object.keys(r).length &&
    keys.every(key=>Object.hasOwn(r,key)&&same(l[key],r[key]));
}
function nodeCounts(scenes:Scene[]):number {
  return scenes.reduce((total,scene)=>total+scene.nodes.length,0);
}
function savedRecordsById<T extends {id:string}>(records: T[], kind:string): Map<string,T> {
  const byId=new Map<string,T>();
  for(const record of records) {
    if(byId.has(record.id))throw new Error("Duplicate "+kind+" identity in saved branch state.");
    byId.set(record.id,record);
  }
  return byId;
}
function markerTime(time: RationalTime): string {
  return time.num+"/"+time.den+" s";
}
type ValueFields = Readonly<Record<string, string | null>>;
type ValueComparison = {
  subject: string;
  fields: Array<{ label: string; current: string | null; alternative: string | null }>;
};
type DifferenceDetails = Omit<CreativeDifference, "kind" | "summary" | "scene_id" | "node_id">;
type AddDifference = (kind: CreativeDifferenceKind, summary: string, sceneId: string | null,
  nodeId: string | null, details?: DifferenceDetails) => void;
type AddAudioComparison = (summary: string, comparison: ValueComparison, sceneId?: string | null) => void;

function compareValues(subject: string, before: ValueFields = {}, after: ValueFields = {},
  includeUnchanged = false): ValueComparison {
  const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap(label => {
    const current = before[label] ?? null, alternative = after[label] ?? null;
    return current === alternative && !includeUnchanged ? [] : [{ label, current, alternative }];
  });
  return { subject, fields };
}

const unit = (value: number | null | undefined, suffix: string) =>
  value == null ? null : `${value} ${suffix}`;
const mixFields = (mix: MixIntent): ValueFields => ({
  "Voice gain": unit(mix.voice_gain_db, "dB"),
  "Music gain": unit(mix.music_gain_db, "dB"),
  "Loudness target": unit(mix.target_lufs, "LUFS"),
  "True peak target": unit(mix.target_true_peak_dbfs, "dBTP"),
});
const trackFields = (track: VoiceTrack): ValueFields => ({
  "Source asset": track.asset_id,
  "Source SHA-256": track.source_sha256,
  "Measured duration": markerTime(track.measured_duration),
  "Sample rate": unit(track.sample_rate_hz, "Hz"),
  "Channels": String(track.channels),
  "Recorded loudness": unit(track.loudness_lufs, "LUFS"),
  "Recorded true peak": unit(track.true_peak_dbfs, "dBTP"),
});
const transcriptFields = (segment: TranscriptSegment): ValueFields => ({
  "Voice take": segment.voice_track_id,
  "Source start": markerTime(segment.start),
  "Source end": markerTime(segment.end),
  "Timing evidence": segment.alignment.kind,
  "Measured source SHA-256": segment.alignment.kind === "measured" ? segment.alignment.source_sha256 : null,
  "Measured method": segment.alignment.kind === "measured" ? segment.alignment.engine : null,
  "Confidence out of 1,000": segment.alignment.kind === "measured" && segment.alignment.confidence_millis !== null
    ? String(segment.alignment.confidence_millis) : null,
});
const cueFields = (cue: AudioCue): ValueFields => ({
  "Cue time": markerTime(cue.at),
  "Transcript segment": cue.source_segment_id,
  "Timing evidence": cue.evidence,
});
const sfxFields = (cue: SemanticSfxCue): ValueFields => ({
  "Scene": cue.scene_id,
  "Event": cue.event.replaceAll("_", " "),
  "Anchor": cue.anchor.kind === "scene_start" ? "Scene start" : "Beat start · " + cue.anchor.beat_id,
  "Offset": unit(cue.offset_frames, "frames"),
  "Source asset": cue.source_asset_id,
  "Source SHA-256": cue.source_sha256,
  "Source length": unit(cue.source_frames, "frames"),
  "Gain": unit(cue.gain_milli_db / 1000, "dB"),
  "Attack": unit(cue.attack_frames, "frames"),
  "Release": unit(cue.release_frames, "frames"),
  "Tail": (cue.tail_policy ?? "within_scene").replaceAll("_", " "),
});

function deliveryAudioFields(profile: DeliverableProfile, recipe: DeliveryRecipe | null): ValueFields {
  const fields: Record<string, string | null> = {
    "Language": profile.language,
    "Voice take": profile.voice_track_id,
    "Sample rate": unit(profile.audio_sample_rate_hz, "Hz"),
    "Audio codec": profile.audio_codec,
    "Mix route": recipe?.original_mix ? "Original source mix" : recipe?.voice_only_cut_sha256 ? "Voice-only cut" : null,
    "Voice cut SHA-256": recipeVoiceCutBinding(recipe) ?? null,
    "Loudness target": unit(recipe?.audio_targets?.target_lufs, "LUFS"),
    "True peak target": unit(recipe?.audio_targets?.target_true_peak_dbtp, "dBTP"),
  };
  const mix = recipe?.original_mix;
  if (mix) {
    fields["Music asset"] = mix.music_asset_id;
    fields["Music source start"] = mix.music_asset_id
      ? unit(mix.music_source_start_sample, "samples") ?? "Whole original"
      : null;
    fields["SFX asset"] = mix.sfx_asset_id;
    fields["SFX gain"] = unit(mix.sfx_gain_db, "dB");
    fields["Duck attenuation"] = unit(mix.duck_attenuation_db, "dB");
    fields["Duck attack"] = unit(mix.duck_attack_samples, "samples");
    fields["Duck release"] = unit(mix.duck_release_samples, "samples");
    for (const [label, key] of [["Voice", "voice_envelope"], ["Music", "music_envelope"], ["SFX", "sfx_envelope"]] as const) {
      const envelope = mix[key];
      fields[label + " mute"] = envelope?.muted ? "Muted" : "Unmuted";
      fields[label + " fade in"] = unit(envelope?.fade_in_samples ?? 0, "samples");
      fields[label + " fade out"] = unit(envelope?.fade_out_samples ?? 0, "samples");
    }
    fields["Terminal fade"] = unit(mix.silence_release?.fade_samples, "samples");
    fields["Terminal silence"] = unit(mix.silence_release?.silence_samples, "samples");
  }
  return fields;
}

function inspectAudioDifferences(current: BranchState, candidate: BranchState, add: AddAudioComparison) {
  const left = current.audio, right = candidate.audio;
  const compare = (subject: string, before: ValueFields = {}, after: ValueFields = {},
    metadataChanged = false, sceneId: string | null = null) => {
    const values = compareValues(subject, before, after);
    if (values.fields.length || metadataChanged)
      add(values.fields.length ? "Saved audio values differ" : "Other authored details differ",
        values, sceneId);
  };
  const compareRecords = <T extends {id:string}>(name: string, before: T[], after: T[],
    describe: (item: T) => ValueFields, scene?: (item: T) => string) => {
    const original = savedRecordsById(before, name), alternative = savedRecordsById(after, name);
    for (const id of new Set([...original.keys(), ...alternative.keys()])) {
      const a = original.get(id), b = alternative.get(id);
      if (same(a, b)) continue;
      const aScene = a && scene?.(a), bScene = b && scene?.(b);
      compare(name + " " + id, a && describe(a), b && describe(b), true,
        aScene && bScene && aScene !== bScene ? null : aScene || bScene || null);
    }
  };
  compare("Project mix", mixFields(left.mix), mixFields(right.mix));
  if (left.active_voice_track_id !== right.active_voice_track_id) {
    const activeTake = (audio: BranchState["audio"]) => {
      const track = audio.voice_tracks.find(item => item.id === audio.active_voice_track_id);
      return { "Voice take": audio.active_voice_track_id, ...(track ? trackFields(track) : {}) };
    };
    compare("Active narration take", activeTake(left), activeTake(right));
  }
  compareRecords("Voice take", left.voice_tracks, right.voice_tracks, trackFields);
  compareRecords("Transcript segment", left.transcript, right.transcript, transcriptFields);
  compareRecords("Narration cue", left.cues, right.cues, cueFields);
  compareRecords("Semantic SFX", left.sfx_cues ?? [], right.sfx_cues ?? [], sfxFields, cue => cue.scene_id);

  const profiles = (state: BranchState) => savedRecordsById(state.deliverables, "delivery profile");
  const before = profiles(current), after = profiles(candidate);
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(id), b = after.get(id);
    compare("Delivery audio " + id,
      a && deliveryAudioFields(a, current.production_design?.delivery_recipes?.[id] ?? null),
      b && deliveryAudioFields(b, candidate.production_design?.delivery_recipes?.[id] ?? null));
  }
}

function sourceState(project:Project):BranchState {
  return {
    scenes:project.scenes,markers:project.markers,locks:project.locks,
    deliverables:project.deliverables,brief:project.brief,
    narrative:project.narrative,audio:project.audio,
    visual_language:project.visual_language,
    proposal_sets:project.proposal_sets,model_invocations:project.model_invocations,
    production_design:project.production_design,
  };
}
export function inspectCreativeAlternative(
  project:Project,candidateBranchId:string,
):CreativeAlternativeReport {
  const active=project.branches.find(b=>b.id===project.active_branch);
  if(!active)throw new Error("The active creative branch metadata is unavailable.");
  if(active.base_revision>project.revision || active.head_revision>project.revision)
    throw new Error("Active branch has a future revision; source cannot be trusted.");
  const candidate=project.branches.find(b=>b.id===candidateBranchId);
  if(!candidate||candidate.id===project.active_branch)
    throw new Error("Select a different saved creative branch.");
  const workspace=project.branch_workspaces.find(w=>w.branch_id===candidateBranchId);
  if(!workspace)throw new Error("The alternative branch has no preserved project state.");
  if(workspace.base_revision!==candidate.base_revision)
    throw new Error("Alternative branch metadata and saved base revision disagree.");
  if(workspace.base_revision>project.revision || candidate.head_revision>project.revision)
    throw new Error("Alternative branch has a future revision; source cannot be trusted.");
  const current=sourceState(project),other=workspace.current_state;
  if(current.scenes.length>MAX_SCENES || other.scenes.length>MAX_SCENES ||
     nodeCounts(current.scenes)>MAX_NODES || nodeCounts(other.scenes)>MAX_NODES)
    throw new Error("The creative alternative comparison exceeds its bounded source budget.");
  // BranchState is normally validated by the Rust project domain. Browser
  // preview must still fail closed for forged duplicate identities instead
  // of silently reducing a scene/object list through a Map overwrite.
  for(const state of [current,other]) {
    if(state.brief.claims.length>MAX_DIFFS)
      throw new Error("The creative claim comparison exceeds its bounded source budget.");
    const claims=new Set<string>();
    for(const claim of state.brief.claims) {
      if(claims.has(claim.id))throw new Error("Duplicate claim identity in saved branch state.");
      claims.add(claim.id);
    }
    const scenes=new Set<string>(),nodes=new Set<string>();
    for(const scene of state.scenes) {
      if(scenes.has(scene.id)) throw new Error("Duplicate scene identity in saved branch state.");
      scenes.add(scene.id);
      const localIds=new Set<string>();
      for(const node of scene.nodes) {
        if(localIds.has(node.id) || nodes.has(node.id))
          throw new Error("Duplicate editable object identity in saved branch state.");
        localIds.add(node.id);nodes.add(node.id);
      }
    }
  }
  const differences:CreativeDifference[]=[];
  const counts:Partial<Record<CreativeDifferenceKind,number>>={};
  const editedNodes = new Set<string>(), editedScenes = new Set<string>();
  const add=(kind:CreativeDifferenceKind,summary:string,scene_id:string|null=null,node_id:string|null=null,
    detail:DifferenceDetails={})=>{
    if(differences.length>=MAX_DIFFS)throw new Error("The branch edit delta exceeds the bounded review budget.");
    differences.push({kind,summary,scene_id,node_id,...detail});
    counts[kind]=(counts[kind]??0)+1;
    if (kind !== "dependency") {
      if (node_id) editedNodes.add(node_id);
      if (scene_id) editedScenes.add(scene_id);
    }
  };
  const byId=(scenes:Scene[])=>new Map(scenes.map(scene=>[scene.id,scene]));
  const sourceScenes=byId(current.scenes),candidateScenes=byId(other.scenes);
  for(const [id,scene] of sourceScenes) {
    const variant=candidateScenes.get(id);
    if(!variant){
      add("scene_omitted","Source scene absent from alternative",id,null,{
        value_comparison:compareValues("Scene "+id,sceneValues(scene)),
      });
      for (const node of scene.nodes) editedNodes.add(node.id);
      continue;
    }
    inspectScene(scene,variant,add);
    const originalNodes=new Map(scene.nodes.map(node=>[node.id,node]));
    const candidateNodes=new Map(variant.nodes.map(node=>[node.id,node]));
    for(const [nodeId,node] of originalNodes){
      const otherNode=candidateNodes.get(nodeId);
      if(!otherNode){
        add("node_omitted","An existing editable object is absent from this alternative",id,nodeId,{
          value_comparison:compareValues("Object "+nodeId,objectValues(node)),
        });
        continue;
      }
      inspectNode(id,nodeId,node,otherNode,add);
      if (!same(node.relations,otherNode.relations)) {
        editedNodes.add(nodeId);
        editedScenes.add(id);
      }
    }
    for(const [nodeId,node] of candidateNodes)
      if(!originalNodes.has(nodeId))
        add("node_added","An alternative-only editable object was created",id,nodeId,{
          value_comparison:compareValues("Object "+nodeId,{},objectValues(node)),
        });
  }
  for(const [id,scene] of candidateScenes)
    if(!sourceScenes.has(id)){
      add("scene_added","Alternative-only source scene was created",id,null,{
        value_comparison:compareValues("Scene "+id,{},sceneValues(scene)),
      });
      for (const node of scene.nodes) editedNodes.add(node.id);
    }
  inspectObjectLinks(current.scenes,other.scenes,editedNodes,add);
  inspectSceneBoundaries(current,other,editedScenes,add);
  const sourceMarkers=savedRecordsById(current.markers,"marker");
  const candidateMarkers=savedRecordsById(other.markers,"marker");
  for(const [id,marker] of sourceMarkers) {
    const variant=candidateMarkers.get(id);
    if(!variant) {
      add("markers","A saved timeline marker is absent from this alternative",null,null,{marker_id:id});
      continue;
    }
    const moved=!same(marker.at,variant.at);
    const renamed=marker.label!==variant.label;
    if(moved) {
      const summary="Timeline marker time differs from "+markerTime(marker.at)+" to "+markerTime(variant.at);
      add("markers",renamed?summary+". Marker label also differs":summary,null,null,{marker_id:id});
    } else if(renamed) {
      add("markers","Saved timeline marker label differs",null,null,{marker_id:id});
    }
  }
  for(const id of candidateMarkers.keys())
    if(!sourceMarkers.has(id))add("markers","An alternative-only timeline marker was saved",null,null,{marker_id:id});

  const sourceLocks=savedRecordsById(current.locks,"lock");
  const candidateLocks=savedRecordsById(other.locks,"lock");
  const lockScene=(resource:string)=>{
    const id=resource.startsWith("scene:")?resource.slice("scene:".length):null;
    return id&&(sourceScenes.has(id)||candidateScenes.has(id))?id:null;
  };
  for(const [id,lock] of sourceLocks) {
    const variant=candidateLocks.get(id);
    if(!variant) {
      add("locks","An active "+lock.kind+" lock is absent from this alternative",lockScene(lock.resource),null,{lock_id:id});
      continue;
    }
    const changed=[];
    if(lock.resource!==variant.resource)changed.push("scope");
    if(lock.kind!==variant.kind)changed.push("kind ("+lock.kind+" to "+variant.kind+")");
    if(lock.note!==variant.note)changed.push("recorded reason");
    if(changed.length) {
      const sceneId=lock.resource===variant.resource?lockScene(lock.resource):null;
      add("locks","Saved lock differs in "+changed.join(", "),sceneId,null,{lock_id:id});
    }
  }
  for(const [id,lock] of candidateLocks)
    if(!sourceLocks.has(id))
      add("locks","An alternative-only "+lock.kind+" lock was saved",lockScene(lock.resource),null,{lock_id:id});

  const currentClaims=new Map(current.brief.claims.map(claim=>[claim.id,claim]));
  const candidateClaims=new Map(other.brief.claims.map(claim=>[claim.id,claim]));
  const claimFields=["text","source","context","source_revision"] as const;
  for(const [id,claim] of currentClaims) {
    const alternative=candidateClaims.get(id);
    if(!alternative) {
      add("claim_omitted","An existing claim is absent from this alternative",null,null,{claim_id:id});
      continue;
    }
    const fields=claimFields.filter(field=>!same(claim[field],alternative[field]));
    if(!fields.length)continue;
    const sourceChanged=fields.includes("source")||fields.includes("source_revision");
    add("claim_changed","The identified claim has changed authored fields",null,null,{
      claim_id:id,changed_fields:fields,
      ...(sourceChanged?{source_comparison:{
        active:structuredClone({source:claim.source,source_revision:claim.source_revision}),
        candidate:structuredClone({source:alternative.source,source_revision:alternative.source_revision}),
      }}:{}),
    });
  }
  for(const [id] of candidateClaims)
    if(!currentClaims.has(id))add("claim_added","An alternative-only claim was created",null,null,{claim_id:id});
  const currentClaimOrder=current.brief.claims.filter(claim=>candidateClaims.has(claim.id)).map(claim=>claim.id);
  const candidateClaimOrder=other.brief.claims.filter(claim=>currentClaims.has(claim.id)).map(claim=>claim.id);
  if(!same(currentClaimOrder,candidateClaimOrder))
    add("brief","The order of existing claim identities differs between branches");
  const briefFields=["objective","audience","constraints","exclusions"] as const;
  if(briefFields.some(field=>!same(current.brief[field],other.brief[field])))
    add("brief","The editable brief state outside individual claims differs between branches");
  inspectAudioDifferences(current, other, (summary, audio_comparison, sceneId) => {
    add("audio", summary, sceneId ?? null, null, {audio_comparison});
  });
  if (!counts.audio && !same(current.audio, other.audio))
    add("audio", "Saved audio record order or metadata differs between branches");
  for(const field of ["narrative","deliverables","production_design"] as const)
    if(!same(current[field],other[field]))
      add(field, "The editable "+field.replaceAll("_"," ")+" state differs between branches");

  const activeStyle = current.visual_language, candidateStyle = other.visual_language;
  const versions = {active_version: activeStyle.version, candidate_version: candidateStyle.version};
  validateVisualLayoutTokens(activeStyle.layout_tokens);
  validateVisualLayoutTokens(candidateStyle.layout_tokens);
  const activeRoles = new Map((activeStyle.layout_tokens ?? []).map(role => [role.name, role.value]));
  const candidateRoles = new Map((candidateStyle.layout_tokens ?? []).map(role => [role.name, role.value]));
  const layoutDiffs = Array.from(new Set([...activeRoles.keys(), ...candidateRoles.keys()])).flatMap(name => {
    const active = activeRoles.get(name) ?? null, candidate = candidateRoles.get(name) ?? null;
    return active === candidate ? [] : [{name, active, candidate, ...versions}];
  });
  const groups: string[] = visualGroups.filter(([field]) => !same(activeStyle[field], candidateStyle[field])).map(([, label]) => label);
  const activeOrder = [...activeRoles.keys()].filter(name => candidateRoles.has(name));
  const candidateOrder = [...candidateRoles.keys()].filter(name => activeRoles.has(name));
  if (!same(activeOrder, candidateOrder)) groups.push("Layout role order");
  if (groups.length || (!layoutDiffs.length && activeStyle.version !== candidateStyle.version))
    add("visual_language", "Saved visual language differs between branches", null, null,
      {style_comparison: {...versions, groups}});
  for (const role of layoutDiffs) {
    add("visual_language", "Saved layout role differs between branches", null, null, {layout_role: role});
  }
  return {
    schema:"motionwright.v05-creative-alternatives/1",
    project_id:project.id,generation:project.generation,
    observed_revision:project.revision,
    active_branch_id:project.active_branch,candidate_branch_id: candidate.id,
    active_head_revision:active.head_revision,
    active_base_revision:active.base_revision,
    candidate_head_revision:candidate.head_revision,
    candidate_base_revision:workspace.base_revision,
    verdict:differences.length?"DIFFERENCES_PRESENT":"NO_AUTHORED_DIFFERENCE",
    differences,count_by_kind:counts,
    active_scene_count:current.scenes.length,
    candidate_scene_count:other.scenes.length,
    active_object_count:nodeCounts(current.scenes),
    candidate_object_count:nodeCounts(other.scenes),
    current_brief_vs_candidate:!same(current.brief,other.brief),
    observed_rendered_pixels:false,
    human_approval_recorded:false,
    native_sdk_authority_changed:false,
  };
}
const sceneCopy = (scene: Scene): ValueFields => ({ "Title": scene.name, "Objective": scene.objective });
const sceneTiming = (scene: Scene): ValueFields => ({
  "Start": markerTime(scene.start), "Duration": markerTime(scene.duration),
});
const sceneRenderer = (scene: Scene): ValueFields => ({ "Renderer": scene.renderer, "Review status": scene.status });
const sceneCamera = ({ camera }: Scene): ValueFields => ({
  "Center X": String(camera.center_x), "Center Y": String(camera.center_y), "Zoom": String(camera.zoom),
  "Rotation": unit(camera.rotation_deg, "°"), "Safe margin": String(camera.safe_margin),
});
const sceneValues = (scene: Scene): ValueFields => ({
  ...sceneCopy(scene), ...sceneTiming(scene), ...sceneRenderer(scene), ...sceneCamera(scene),
});
const objectCopy = (node: CanvasNode): ValueFields => ({ "Name": node.name, "Text": node.text, "Type": node.kind });
const objectGeometry = (node: CanvasNode): ValueFields => ({
  "X position": String(node.x), "Y position": String(node.y),
  "Width": String(node.width), "Height": String(node.height),
  "Rotation": unit(node.rotation_deg, "°"), "Opacity": String(node.opacity),
});
const objectStructure = (node: CanvasNode): ValueFields => ({
  "Coordinate space": node.coordinate_space, "Parent object": node.parent_id, "Layer": String(node.z_index),
  "Property locks": node.property_locks.length ? node.property_locks.join(", ") : "None",
  "Relationship order": node.relations.length ? node.relations.map(link => link.id).join(", ") : "None",
});
const objectStyle = ({ style }: CanvasNode): ValueFields => ({
  "Fill": style.fill, "Stroke": style.stroke, "Stroke width": String(style.stroke_width),
  "Font family": style.font_family, "Font size": style.font_size === null ? null : String(style.font_size),
  "Font weight": style.font_weight === null ? null : String(style.font_weight),
  "Line height": style.line_height === null ? null : String(style.line_height),
  "Blend mode": style.blend_mode,
  "Text runs": style.text_runs?.length
    ? JSON.stringify(style.text_runs.map(({text, weight, color}) => ({text, weight, color})), null, 2) : null,
});
const objectValues = (node: CanvasNode): ValueFields => ({
  ...objectCopy(node), ...objectGeometry(node), ...objectStructure(node),
});

function inspectScene(scene: Scene, other: Scene, add: AddDifference) {
  const fields = (kind: CreativeDifferenceKind, label: string, a: ValueFields, b: ValueFields) => {
    const values = compareValues(label, a, b);
    if (values.fields.length) add(kind, "Saved scene values differ", scene.id, null, { value_comparison: values });
  };
  fields("scene_copy", "Scene copy " + scene.id, sceneCopy(scene), sceneCopy(other));
  fields("scene_timing", "Scene timing " + scene.id, sceneTiming(scene), sceneTiming(other));
  fields("scene_renderer", "Scene renderer " + scene.id, sceneRenderer(scene), sceneRenderer(other));
  fields("scene_camera", "Scene camera " + scene.id, sceneCamera(scene), sceneCamera(other));
  if (same(scene.beats, other.beats)) return;
  const before = savedRecordsById(scene.beats, "beat"), after = savedRecordsById(other.beats, "beat");
  const values = (beat: Scene["beats"][number]): ValueFields => ({
    "Label": beat.label, "Objective": beat.objective, "Local start": markerTime(beat.start),
    "Duration": markerTime(beat.duration),
  });
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(id), b = after.get(id);
    fields("scene_beats", "Scene beat " + id, a ? values(a) : {}, b ? values(b) : {});
  }
  if (!same([...before.keys()], [...after.keys()]) && before.size === after.size &&
      [...before.keys()].every(id => after.has(id)))
    add("scene_beats", "Order of saved beat identities differs", scene.id, null);
}

function inspectNode(sceneId: string, nodeId: string, node: CanvasNode, other: CanvasNode, add: AddDifference) {
  const fields = (kind: CreativeDifferenceKind, label: string, a: ValueFields, b: ValueFields) => {
    const values = compareValues(label, a, b);
    if (values.fields.length) add(kind, "Saved object values differ", sceneId, nodeId, { value_comparison: values });
  };
  fields("node_copy", "Object copy " + nodeId, objectCopy(node), objectCopy(other));
  fields("node_geometry", "Object geometry " + nodeId, objectGeometry(node), objectGeometry(other));
  fields("node_style", "Object style " + nodeId, objectStyle(node), objectStyle(other));
  fields("node_structure", "Object structure " + nodeId, objectStructure(node), objectStructure(other));
  if (same(node.keyframes, other.keyframes)) return;
  const keyframes = (value: CanvasNode) => savedRecordsById(value.keyframes.map(frame => ({
    id: frame.property + " at " + markerTime(frame.at), interpolation: frame.interpolation, value: frame.value,
  })), "keyframe");
  const before = keyframes(node), after = keyframes(other);
  const values = (record: NonNullable<ReturnType<typeof before.get>>): ValueFields => ({
    "Value": String(record.value), "Interpolation": record.interpolation,
  });
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(key), b = after.get(key);
    fields("node_motion", "Object keyframe " + nodeId + " · " + key, a ? values(a) : {}, b ? values(b) : {});
  }
}


function inspectSceneBoundaries(current: BranchState, alternative: BranchState,
  editedScenes: ReadonlySet<string>, add: AddDifference) {
  const before = savedRecordsById(current.production_design?.scene_boundaries ?? [], "scene boundary");
  const after = savedRecordsById(alternative.production_design?.scene_boundaries ?? [], "scene boundary");
  const ids = [...new Set([...before.keys(), ...after.keys()])];
  const changed = new Set(ids.filter(id => !same(before.get(id), after.get(id))));
  const describe = (boundary: SceneBoundary): ValueFields => {
    const predecessor = boundary.input.kind === "predecessor" ? boundary.input : null;
    return {
      "Scene": boundary.scene_id,
      "Input": predecessor ? "Predecessor" : "Self-contained",
      "Predecessor scene": predecessor?.scene_id ?? null,
      "Predecessor boundary": predecessor?.boundary_id ?? null,
      "Predecessor exit SHA-256": predecessor?.exit_sha256 ?? null,
      "Definition": boundary.definition.kind.replaceAll("_", " "),
      "Delivery profile": boundary.definition.source?.deliverable_profile_id ?? null,
      "Source revision": boundary.definition.source ? "r" + boundary.definition.source.authored_revision : null,
      "Source dependencies SHA-256": boundary.definition.source?.dependencies_sha256 ?? null,
    };
  };
  for (const id of ids) {
    const a = before.get(id), b = after.get(id);
    const boundary = a ?? b!;
    const predecessor = boundary.input.kind === "predecessor" ? boundary.input : null;
    const sourceChanged = editedScenes.has(boundary.scene_id)
      || !!(predecessor?.scene_id && editedScenes.has(predecessor.scene_id))
      || !!(predecessor?.boundary_id && changed.has(predecessor.boundary_id));
    if (!changed.has(id) && !sourceChanged) continue;
    const values = compareValues("Scene boundary " + id, a ? describe(a) : {}, b ? describe(b) : {}, true);
    add("dependency", changed.has(id) ? "Saved scene boundary differs" : "Boundary references saved scene changes",
      boundary.scene_id, null, { value_comparison: values });
  }
}

type ObjectLink = { dependent: string; target: string; kind: NodeRelation["kind"] | "parent"; label: string };
function objectLinks(scene: Scene): Map<string, ObjectLink> {
  const links = new Map<string, ObjectLink>();
  for (const node of scene.nodes) {
    if (node.parent_id) links.set(node.id + ":parent", {
      dependent: node.id, target: node.parent_id, kind: "parent", label: "Object parent " + node.id,
    });
    for (const [relationId, relation] of savedRecordsById(node.relations, "object relationship"))
      links.set(node.id + ":relation:" + relationId, {
        dependent: node.id, target: relation.target_id, kind: relation.kind,
        label: "Object relationship " + relationId,
      });
  }
  return links;
}

function inspectObjectLinks(before: Scene[], after: Scene[], editedNodes: ReadonlySet<string>, add: AddDifference) {
  const candidate = new Map(after.map(scene => [scene.id, scene]));
  const describe = (link: ObjectLink): ValueFields => ({
    "Dependent object": link.dependent, "Referenced object": link.target, "Relationship": link.kind.replaceAll("_", " "),
  });
  for (const scene of before) {
    const sceneId = scene.id;
    const other = candidate.get(sceneId);
    if (!other) continue;
    const original = objectLinks(scene), alternative = objectLinks(other);
    for (const key of new Set([...original.keys(), ...alternative.keys()])) {
      const a = original.get(key), b = alternative.get(key);
      const link = a ?? b!;
      const linkChanged = !same(a, b);
      if (!linkChanged && !editedNodes.has(link.target)) continue;
      const values = compareValues(link.label, a ? describe(a) : {}, b ? describe(b) : {}, true);
      add("dependency", linkChanged ? "Saved object link differs" : "Referenced object has saved changes",
        sceneId, link.dependent, { value_comparison: values });
    }
  }
}
