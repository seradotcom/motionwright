import { nativeSceneFrameCoverage } from "./nativeFrameSelection";
import type { NativeFrameSelection } from "./nativeFrameSelection";
import { graphAddTime, graphFraction } from "./semanticGraph";
import type { CreativeReview, DeliverableProfile, MotionCanvasRenderEvidence, Project, RationalTime, Scene } from "./types";
import { seconds } from "./types";

export interface NativeInspectionSample extends NativeFrameSelection {
  localFrame: number;
  timelineTime: RationalTime;
}
export interface NativeInspectionPlan {
  projectId: string; generation: string; revision: number; sceneId: string; profileId: string;
  width: number; height: number; frameRate: {num:number;den:number}; samples: NativeInspectionSample[];
  render?: NativeFindingRenderReference;
}
export interface NativeFindingRenderReference {
  provider: "driver:motion-canvas";
  segment_id: string;
  manifest_sha256: string;
}
const digest = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const uuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

export function isNativeFindingRenderReference(value: unknown): value is NativeFindingRenderReference {
  return record(value) && Object.keys(value).length === 3 && value.provider === "driver:motion-canvas"
    && typeof value.segment_id === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value.segment_id)
    && digest(value.manifest_sha256);
}

const MAX_SAMPLES=8;
const MAX_DECODE_PIXELS=16_777_216;
export function addFrameOffset(start:RationalTime, frames:number, rate:{num:number;den:number}):RationalTime {
  if(!Number.isSafeInteger(frames) || frames<0 || frames>1_000_000 || !Number.isSafeInteger(rate.num) || !Number.isSafeInteger(rate.den) || rate.num<=0 || rate.den<=0 || rate.num/rate.den<1 || rate.num/rate.den>120 || BigInt(start.den)<=0n || BigInt(start.num)<0n) throw new Error("Invalid bounded native frame time.");
  let numerator=BigInt(start.num)*BigInt(rate.num)+BigInt(frames)*BigInt(rate.den)*BigInt(start.den);
  let denominator=BigInt(start.den)*BigInt(rate.num);
  let a=numerator<0n?-numerator:numerator,b=denominator;
  while(b!==0n){const r=a%b;a=b;b=r;}
  numerator/=a||1n;denominator/=a||1n;
  return {num:String(numerator),den:String(denominator)};
}
/** A bounded read plan, not a render or a grant. Every read still goes through desktop authority. */
export function planNativeInspection(project:Project,scene:Scene|null,profile:DeliverableProfile|null,evidence:MotionCanvasRenderEvidence|null):NativeInspectionPlan|null {
  if(!scene || !profile || !evidence || profile.width*profile.height>MAX_DECODE_PIXELS) return null;
  const coverage=nativeSceneFrameCoverage(project,scene,profile,evidence);
  if(!coverage) return null;
  const {startFrame,endFrame,startInSegment,token,segmentId,frameCount}=coverage;
  const fps=evidence.frame_rate.num/evidence.frame_rate.den;
  const count=endFrame-startFrame;
  if(endFrame>1_000_000) return null;
  const last=endFrame-1;
  const authored=new Set<number>([startFrame,last]);
  for(const node of scene.nodes) for(const key of node.keyframes) {
    const index=Math.floor((seconds(startInSegment)+seconds(key.at))*fps+1e-7);
    if(index>=startFrame && index<=last) authored.add(index);
  }
  const ordered=[...authored].sort((a,b)=>a-b);
  const chosen=new Set<number>();
  if(ordered.length<=MAX_SAMPLES) ordered.forEach(i=>chosen.add(i));
  else for(let i=0;i<MAX_SAMPLES;i++) chosen.add(ordered[Math.round(i*(ordered.length-1)/(MAX_SAMPLES-1))]);
  // Include interior frames even when a static scene has no authored key boundaries.
  for(const fraction of [.5,.25,.75,.125,.375,.625,.875,.0625,.9375]) {
    if(chosen.size>=MAX_SAMPLES || chosen.size>=count) break;
    chosen.add(startFrame+Math.floor((last-startFrame)*fraction));
  }
  try {
    const beforeScene={num:(-BigInt(startInSegment.num)).toString(),den:startInSegment.den};
    const samples=[...chosen].sort((a,b)=>a-b).map(frameIndex=>({
      token,segmentId,frameCount,frameIndex,localFrame:frameIndex-startFrame,
      timelineTime:graphAddTime(scene.start,graphAddTime(
        addFrameOffset({num:"0",den:"1"},frameIndex,evidence.frame_rate),beforeScene)),
    }));
    const segments = evidence.segments.filter(segment => segment.segment_id === segmentId);
    const render = { provider: "driver:motion-canvas" as const, segment_id: segmentId,
      manifest_sha256: segments.length === 1 ? segments[0].artifact?.manifest_sha256 : undefined };
    return {projectId:project.id,generation:project.generation,revision:project.revision,sceneId:scene.id,profileId:profile.id,
      width:profile.width,height:profile.height,frameRate:evidence.frame_rate,samples,
      ...(isNativeFindingRenderReference(render) ? { render } : {})};
  } catch {
    return null;
  }
}
export interface NativeSampleEvidence { frameIndex:number; timelineTime:RationalTime; pngSha256:string; width:number; height:number; }
export interface ManualCreativeFinding {
  severity:"blocking"|"important"|"suggestion";
  confidence:"certain"|"probable"|"uncertain";
  violatedConstraint:string; observation:string; proposedRepair:string; nodeId:string|null;
}
function findingText(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && value.length <= 800
    && !/[\u0000-\u0009\u000b-\u001f\u007f]/u.test(value);
}

/** Evidence references are included; a person's interpretation never becomes an automatic quality PASS. */
export function nativeFindingBody(plan:NativeInspectionPlan,sample:NativeSampleEvidence,finding:ManualCreativeFinding):string {
  if (![finding.violatedConstraint, finding.observation, finding.proposedRepair].every(findingText))
    throw new Error("Finding text is empty, contains control characters or exceeds its budget.");
  if (plan.render !== undefined && !isNativeFindingRenderReference(plan.render))
    throw new Error("Finding render reference is malformed.");
  if(!plan.samples.some(s=>s.frameIndex===sample.frameIndex && s.timelineTime.num===sample.timelineTime.num && s.timelineTime.den===sample.timelineTime.den) || !/^[a-f0-9]{64}$/.test(sample.pngSha256)
    || sample.width!==plan.width || sample.height!==plan.height) throw new Error("Finding evidence is outside this native inspection.");
  return JSON.stringify({schema:"motionwright.manual-native-frame-finding/1",source:{project_id:plan.projectId,generation:plan.generation,revision:plan.revision,
    scene_id:plan.sceneId,profile_id:plan.profileId,frame_index:sample.frameIndex,time:sample.timelineTime,png_sha256:sample.pngSha256,
    ...(plan.render ? { render: plan.render } : {})},
    interpretation:"manual_review_not_automated_critic_verdict",...finding});
}

interface StoredNativeFinding extends ManualCreativeFinding {
  render?: NativeFindingRenderReference;
  frameIndex: number;
  pngSha256: string;
}

/** Project review bodies are author input. Recognizing the saved frame format
 * exposes only the reference scoped to the existing review anchor. */
export function readStoredNativeFinding(projectId: string, review: CreativeReview): StoredNativeFinding | null {
  if (review.kind !== "creative" || !review.anchor.start || !review.anchor.end || review.body.length > 8192) return null;
  try {
    const note: unknown = JSON.parse(review.body);
    if (!record(note) || Object.keys(note).length !== 9 || note.schema !== "motionwright.manual-native-frame-finding/1"
      || note.interpretation !== "manual_review_not_automated_critic_verdict" || !record(note.source)
      || !findingText(note.observation) || !findingText(note.violatedConstraint) || !findingText(note.proposedRepair)
      || (note.nodeId !== null && !uuid(note.nodeId))
      || (note.severity !== "blocking" && note.severity !== "important" && note.severity !== "suggestion")
      || (note.confidence !== "certain" && note.confidence !== "probable" && note.confidence !== "uncertain")) return null;
    const source = note.source;
    if (Object.keys(source).length !== (Object.hasOwn(source, "render") ? 9 : 8)
      || source.project_id !== projectId || !uuid(source.generation) || !uuid(source.scene_id)
      || review.anchor.resource !== "scene:" + source.scene_id || !uuid(source.profile_id)
      || source.profile_id !== review.anchor.profile_id || source.revision !== review.anchor.revision
      || typeof source.frame_index !== "number" || !Number.isSafeInteger(source.frame_index)
      || source.frame_index < 0 || source.frame_index >= 1_000_000 || !digest(source.png_sha256)
      || (Object.hasOwn(source, "render") && !isNativeFindingRenderReference(source.render))) return null;
    const time = graphFraction(source.time), start = graphFraction(review.anchor.start);
    if (time.num !== start.num || time.den !== start.den) return null;
    return {
      observation: note.observation, violatedConstraint: note.violatedConstraint, proposedRepair: note.proposedRepair,
      severity: note.severity, confidence: note.confidence, nodeId: note.nodeId,
      frameIndex: source.frame_index, pngSha256: source.png_sha256,
      ...(isNativeFindingRenderReference(source.render) ? { render: source.render } : {}),
    };
  } catch {
    return null;
  }
}
