/** Read-only narrative coverage and source trace for a delivery cut.
 * Editing and saving variants still use the canonical Semwright Native SDK.
 */
import { inspectCaptionReadability, type CaptionReadabilityReport } from "./captionReadability";
import { isHistoricalCapture, validateRegisteredCaptureRecord, type CaptureSourceRecord } from "./captureSource";
import { protectedCutOrderIssue, protectedNarrativeCutFindings, reversedProtectedCutRelations } from "./narrativeEditing";
import { localizedVoiceConflict } from "./localizedVoice";
import { validateMeasuredData } from "./measuredData";
import type { DeliverableProfile, Project, RationalTime, Scene } from "./types";

export type ContinuitySeverity = "block" | "review";
export interface ContinuityFinding {
  code: string;
  severity: ContinuitySeverity;
  description: string;
  scene_id: string | null;
  claim_id: string | null;
}
export interface VariantContinuityReview {
  project_id: string;
  generation: string;
  revision: number;
  profile_id: string;
  verdict: "STRUCTURAL_BLOCKERS" | "EDITOR_REVIEW_REQUIRED" | "NO_AUTOMATED_FLAGS";
  selected_scene_ids: string[];
  omitted_scene_ids: string[];
  total_duration: RationalTime;
  omitted_claim_ids: string[];
  retained_claim_ids: string[];
  findings: ContinuityFinding[];
}
type Fraction = {n:bigint;d:bigint};
const integer = /^-?[0-9]+$/;
const sourceDigest = /^[a-f0-9]{64}$/;
const captionContinuityBlockers = new Set([
  "SELECT_VOICE", "NO_TRANSCRIPT", "VOICE_TRANSCRIPT_MISSING", "INVALID_TIMING",
  "UNKNOWN_ALIGNMENT", "STALE_MEASURED_SOURCE", "CROSSES_CUT", "NO_CUES_IN_CUT",
]);
function rational(value:RationalTime):Fraction {
  if(!integer.test(value.num)||!integer.test(value.den)||BigInt(value.den)<=0n)
    throw new Error("Invalid rational edit clock.");
  return {n:BigInt(value.num),d:BigInt(value.den)};
}
function add(a:Fraction,b:Fraction):Fraction {
  const n=a.n*b.d+b.n*a.d,d=a.d*b.d;
  let x=n<0n?-n:n,y=d;
  while(y){const t=y;y=x%y;x=t;}
  const g=x||1n;
  return {n:n/g,d:d/g};
}
function cmp(a:Fraction,b:Fraction):number {
  const z=a.n*b.d-b.n*a.d;
  return z<0n?-1:z>0n?1:0;
}
function keptScenes(project:Project,profile:DeliverableProfile):Scene[] {
  const included=profile.included_scene_ids;
  if(!included.length)return project.scenes;
  const selected=new Set(included);
  return project.scenes.filter(s=>selected.has(s.id));
}
function retainedMeasuredSources(project: Project, profile: DeliverableProfile, retainedIds: ReadonlySet<string>) {
  const bindings = project.production_design?.measured_bindings;
  if (!bindings?.length) return [];
  try { validateMeasuredData(project); }
  catch { return []; }
  const tables = new Map(project.production_design?.measured_tables?.map(table => [table.id, table]));
  const seen = new Set<string>();
  return bindings.flatMap(binding => {
    if (!retainedIds.has(binding.scene_id)) return [];
    const copy = profile.text_overrides[binding.node_id];
    if (copy !== undefined && binding.baseline.kind === "text" && copy !== binding.baseline.value)
      return [];
    const table = tables.get(binding.table_id);
    const datum = table?.rows.find(row => row.key === binding.datum_key);
    if (!table || !datum) return [];
    const key = JSON.stringify([binding.scene_id, table.id, datum.key]);
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ sceneId: binding.scene_id, table, datum }];
  });
}
export function inspectVariantContinuity(
  project:Project, profile:DeliverableProfile, captionReport?: CaptionReadabilityReport | null,
):VariantContinuityReview {
  if(project.scenes.length>4096 || project.brief.claims.length>1024 ||
     (project.production_design?.plan?.shots.length??0)>4096 ||
     profile.included_scene_ids.length>4096 || profile.protected_scene_ids.length>4096)
    throw new Error("Cut review input exceeds the bounded source budget.");
  const findings:ContinuityFinding[]=[];
  const flag=(code:string,severity:ContinuitySeverity,description:string,
    scene_id:string|null=null,claim_id:string|null=null)=>
    findings.push({code,severity,description,scene_id,claim_id});
  const projectIds=project.scenes.map(scene=>scene.id);
  const used=new Set<string>();
  let previous=-1;
  for(const id of profile.included_scene_ids) {
    const position=projectIds.indexOf(id);
    if(position<0)flag("UNKNOWN_SCENE","block","This cut references a scene absent from the current project.",id);
    if(used.has(id))flag("DUPLICATE_SCENE","block","The custom cut lists one scene more than once.",id);
    if(position>=0 && position<=previous)
      flag("SCENE_ORDER","block","The custom cut changes the source scene order.",id);
    used.add(id);
    if(position>=0)previous=position;
  }
  const retained=keptScenes(project,profile);
  const retainedIds=new Set(retained.map(scene=>scene.id));
  if(profile.included_scene_ids.length && !retained.length)
    flag("EMPTY_CUT","block","This custom cut has no retained source scenes.");
  for(const id of profile.protected_scene_ids) {
    if(!projectIds.includes(id))
      flag("UNKNOWN_PROTECTION","block","Protected scene no longer exists.",id);
    else if(!retainedIds.has(id))
      flag("OMITTED_PROTECTED","block","The edit omits an explicitly protected narrative scene.",id);
  }
  const parent=project.deliverables.find(p=>p.id===profile.parent_profile_id);
  if(profile.parent_profile_id && !parent)
    flag("UNKNOWN_PARENT","block","This derivative references a missing parent profile.");
  if(profile.parent_profile_id===profile.id)
    flag("CYCLIC_PARENT","block","A delivery profile cannot derive from itself.");
  const baseline=parent?keptScenes(project,parent):project.scenes;
  const omitted=baseline.filter(scene=>!retainedIds.has(scene.id)).map(scene=>scene.id);
  const plan=project.production_design?.plan;
  if(!plan)flag("PLAN_NOT_ADMITTED","review",
    "No authored production plan exists; factual coverage and creative intent cannot be fully assessed.");
  const shots=new Map(plan?.shots.map(shot=>[shot.scene_id,shot])??[]);
  const coverage=(scenes:Scene[])=>{
    const ids=new Set<string>();
    for(const scene of scenes)for(const claim of shots.get(scene.id)?.claim_ids??[])ids.add(claim);
    return ids;
  };
  const baselineClaims=coverage(baseline),keptClaims=coverage(retained);
  const lost=[...baselineClaims].filter(id=>!keptClaims.has(id)).sort();
  for(const id of lost)flag("CLAIM_LOST","review",
    "All planned scenes supporting this authored claim are absent from the cut; review the argument.",
    null,id);
  const captures = project.production_design?.captures ?? [];
  const captureAssets = new Set(captures.map(record => record.screenshot_asset_id));
  type RetainedCapture = { sceneId: string; record: CaptureSourceRecord };
  const currentCaptures = new Map<string, RetainedCapture>();
  const historicalCaptures = new Map<string, RetainedCapture>();
  for (const record of captures) {
    const sourceScene = retained.find(scene => {
      const shot = shots.get(scene.id);
      return shot && (shot.evidence_kind === "real_capture" || shot.evidence_kind === "synthetic_labeled")
        && shot.claim_ids.includes(record.claim_id) && shot.asset_ids.includes(record.screenshot_asset_id);
    });
    if (!sourceScene) continue;
    try { validateRegisteredCaptureRecord(project, record); }
    catch { continue; }
    const matches = isHistoricalCapture(project, record) ? historicalCaptures : currentCaptures;
    if (!matches.has(record.claim_id)) matches.set(record.claim_id, { sceneId: sourceScene.id, record });
  }
  const measuredSources = keptClaims.size ? retainedMeasuredSources(project, profile, retainedIds) : [];
  for(const id of [...keptClaims].sort()) {
    const claim=project.brief.claims.find(item=>item.id===id);
    if(!claim){flag("UNKNOWN_CLAIM","block","A retained shot references a missing brief claim.",null,id);continue;}
    const historicalCapture = historicalCaptures.get(id);
    if (historicalCapture) flag("CLAIM_CAPTURE_STALE", "review",
      `The retained capture from source r${historicalCapture.record.source_revision} belongs to an earlier claim version. Review or replace that capture for the current claim.`,
      historicalCapture.sceneId, id);
    const currentCapture = currentCaptures.get(id);
    if (currentCapture) flag("CLAIM_CAPTURE_FIXTURE", "review",
      `This shot retains the synthetic first-party fixture for this claim, captured at source r${currentCapture.record.source_revision} in Studio ${currentCapture.record.app_version}. Wider product behavior requires independent review.`,
      currentCapture.sceneId, id);
    if (historicalCapture || currentCapture) continue;
    const reference=claim.source;
    const claimAssetId=reference?.kind==="asset" && !captureAssets.has(reference.asset_id) ? reference.asset_id : null;
    const measured = claimAssetId ? measuredSources.filter(source => {
      const shot = shots.get(source.sceneId);
      return source.table.source_asset_id === claimAssetId
        && shot?.claim_ids.includes(id) && shot.asset_ids.includes(claimAssetId);
    }) : [];
    const firstMeasured = measured[0];
    if (firstMeasured) {
      const { sceneId, table, datum } = firstMeasured;
      const other = measured.length > 1 ? ` The cut retains ${measured.length - 1} other matching measurement references.` : "";
      flag("CLAIM_MEASURED_SOURCE", "review",
        `The retained shot uses declared data from ${table.label} v${table.version} · ${datum.label} (${datum.unit}).${other} Review whether the data supports the claim.`,
        sceneId, id);
      continue;
    }
    const trustedAsset=!!claimAssetId && project.assets.some(asset=>
      asset.id===claimAssetId && sourceDigest.test(asset.content_sha256??""));
    const sourceShot=trustedAsset && retained.some(scene=>{
      const shot=shots.get(scene.id);
      if(!shot || !shot.claim_ids.includes(id) ||
        !["real_capture","licensed_footage"].includes(shot.evidence_kind))return false;
      return shot.asset_ids.some(assetId=>project.assets.some(asset=>
        assetId===claimAssetId && asset.id===assetId &&
        sourceDigest.test(asset.content_sha256??"") &&
        (shot.evidence_kind==="real_capture"
          ?(asset.media_type.startsWith("image/")||asset.media_type.startsWith("video/"))
          :asset.media_type.startsWith("video/"))));
    });
    if(!sourceShot)
      flag("CLAIM_NOT_SOURCE_BOUND","review",
        "An authored claim lacks a matching digest-bound claim source and retained source-bearing shot. It is not verified product evidence.",
        null,id);
  }
  for(const scene of retained)if(!shots.has(scene.id))
    flag("SHOT_INTENT_UNKNOWN","review",
      "A retained scene has no associated narrative decision in the production plan.",scene.id);
  if(parent && parent.language!==profile.language){
    const textNodes=retained.flatMap(s=>s.nodes.filter(n=>n.kind==="text"));
    const missing=textNodes.filter(n=>!profile.text_overrides[n.id]?.trim());
    if(missing.length)flag("LOCALIZED_COPY_INCOMPLETE","block",
      missing.length+" text objects have no explicit localized wording. No translation is inferred.");
    const voiceConflict = localizedVoiceConflict(project, profile);
    if (voiceConflict) flag(voiceConflict.code, "block", voiceConflict.detail);
  }
  let total:Fraction={n:0n,d:1n};
  for(const scene of retained){
    const duration=rational(scene.duration);
    if(cmp(duration,{n:0n,d:1n})<=0)
      flag("SCENE_DURATION","block","A retained scene has an invalid duration.",scene.id);
    total=add(total,duration);
  }
  if (profile.captions) {
    let report = captionReport;
    if (report === undefined) {
      try { report = inspectCaptionReadability(project, profile); }
      catch { report = null; }
    }
    if (!report || report.projectId !== project.id || report.generation !== project.generation ||
        report.revision !== project.revision || report.profileId !== profile.id ||
        report.verdict === "CAPTIONS_DISABLED") {
      flag("CAPTION_BUDGET", "review", "Caption source and timing are not assessed in this cut review.");
    } else {
      for (const finding of report.findings) {
        if (captionContinuityBlockers.has(finding.code)) {
          flag("CAPTION_" + finding.code, "block", finding.detail);
        }
      }
      if (report.findingsTruncated) {
        flag("CAPTION_BUDGET", "review", "The bounded caption review omitted some findings. Review the transcript in Audio.");
      }
    }
  }
  for (const {beatId, kind} of protectedNarrativeCutFindings(project.narrative, profile.included_scene_ids)) {
    const label = project.narrative.beats.find(beat => beat.id === beatId)?.label ?? beatId;
    if (kind === "omitted") {
      flag("PROTECTED_BEAT_OMITTED", "block", `The cut omits every scene bound to protected beat “${label}”.`);
    } else if (kind === "partial") {
      flag("PROTECTED_BEAT_PARTIAL", "review", `The cut retains only some realizations of protected beat “${label}”. Review continuity.`);
    } else {
      flag("UNMAPPED_PROTECTED_BEATS", "review", `Protected beat “${label}” has no authored scene binding. Review its inclusion.`);
    }
  }
  for (const conflict of reversedProtectedCutRelations(project, profile.included_scene_ids)) {
    flag("PROTECTED_PREMISE_LATE", "block", protectedCutOrderIssue(conflict));
  }
  const verdict:VariantContinuityReview["verdict"]=
    findings.some(f=>f.severity==="block")?"STRUCTURAL_BLOCKERS":
    findings.some(f=>f.severity==="review")?"EDITOR_REVIEW_REQUIRED":"NO_AUTOMATED_FLAGS";
  return {
    project_id:project.id,generation:project.generation,revision:project.revision,
    profile_id:profile.id,verdict,selected_scene_ids:retained.map(s=>s.id),
    omitted_scene_ids:omitted,total_duration:{num:String(total.n),den:String(total.d)},
    omitted_claim_ids:lost,retained_claim_ids:[...keptClaims].sort(),findings,
  };
}
