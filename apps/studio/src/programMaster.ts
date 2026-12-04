import { resolveSceneRenderReceipt } from "./renderReceipt";
import { addTimelineTime, scenePreviewClock, timelineSceneEnd } from "./timelineNavigation";
import { nativeFrameIndexAtExactTime } from "./nativeFrameSelection";
import type {
  MltAvMasterEvidence,
  NativeMultisegmentAvMasterEvidence,
  MotionCanvasRenderEvidence,
  Project,
  RationalTime,
  Scene,
} from "./types";
import { seconds } from "./types";

/** Current original master metadata, with every represented source scene on
 * one cut clock. The opaque owner token remains the media read authority.
 */
export interface ProgramMasterSelection {
  exportToken: string;
  segmentId: string;
  sceneIds: string[];
  mediaTimeSeconds: number;
  /** Decoder seek moved inside this frame because seconds rounded over its boundary. */
  adjustedMediaFrameIndex?: number;
  mediaDurationSeconds: number;
  profileId: string;
  reviewOnly: boolean;
  masterSha256: string | null;
}

export type ProgramAvEvidence = MltAvMasterEvidence | NativeMultisegmentAvMasterEvidence;

function finitePositive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

const cutOrigin: RationalTime = { num: "0", den: "1" };

function appendSceneDuration(start: RationalTime, scene: Scene): RationalTime | null {
  if (!finitePositive(seconds(scene.duration))) return null;
  try {
    return addTimelineTime(start, scene.duration);
  } catch {
    return null;
  }
}

function sameProfileRate(profile: Project["deliverables"][number], rate: {num:number;den:number}): boolean {
  if (!Number.isSafeInteger(rate.num) || !Number.isSafeInteger(rate.den)
    || rate.num <= 0 || rate.den <= 0) return false;
  try {
    const num = BigInt(profile.frame_rate.num), den = BigInt(profile.frame_rate.den);
    return num > 0n && den > 0n && num * BigInt(rate.den) === den * BigInt(rate.num);
  } catch { return false; }
}

function exactMasterSeek(
  cutStart: RationalTime, sourceOffset: RationalTime, rate: MotionCanvasRenderEvidence["frame_rate"], frameCount: number,
): Pick<ProgramMasterSelection, "mediaTimeSeconds" | "adjustedMediaFrameIndex"> | null {
  try {
    const cutTime = addTimelineTime(cutStart, sourceOffset);
    const frameIndex = nativeFrameIndexAtExactTime(cutTime, rate);
    if (!Number.isSafeInteger(frameIndex) || frameIndex < 0 || frameIndex >= frameCount) return null;
    const mediaTimeSeconds = seconds(cutTime);
    const frameStart = frameIndex * rate.den / rate.num;
    const frameEnd = (frameIndex + 1) * rate.den / rate.num;
    if (mediaTimeSeconds >= frameStart && mediaTimeSeconds < frameEnd) return { mediaTimeSeconds };
    // Ask the decoder for an interior time of the intended frame. The
    // editor retains the exact rational cursor independently of this seek.
    return { mediaTimeSeconds: (frameStart + frameEnd) / 2, adjustedMediaFrameIndex: frameIndex };
  } catch {
    return null;
  }
}

export function programMasterAtPlayhead(
  project: Project,
  scene: Scene | null,
  displayProfile: Project["deliverables"][number] | null,
  visual: MotionCanvasRenderEvidence | null,
  master: ProgramAvEvidence | null,
  playhead: number,
  exactPlayhead: RationalTime | null = null,
): ProgramMasterSelection | null {
  if (!scene || !visual || !master || !displayProfile
    || !Number.isFinite(playhead) || typeof master.export_token !== "string"
    || !master.export_token
    || master.project_resource !== "project:" + project.id
    || master.generation !== project.generation
    || master.revision !== project.revision
    || master.deliverable_id !== displayProfile.id
    || visual.deliverable_id !== displayProfile.id
    || !sameProfileRate(displayProfile, visual.frame_rate)
  ) return null;
  const receipt = resolveSceneRenderReceipt(project, scene, displayProfile, visual);
  if (receipt?.kind !== "current") return null;
  const segment = receipt.segment;
  const fps = visual.frame_rate.num / visual.frame_rate.den;
  if (!finitePositive(fps) || fps > 120 || !Number.isSafeInteger(master.frame_count)
    || master.frame_count <= 0 || master.frame_count > 36_000
  ) return null;

  let sceneIds: string[];
  let reviewOnly = false;
  let masterSha256: string | null = null;
  if ("video_segments" in master) {
    const expectedScope = master.review_only
      ? "native-captioned-multisegment-av-review-only-not-decoded-pixel-approved"
      : "native-multisegment-av-verified-technical-output-not-human-approved";
    if (typeof master.review_only !== "boolean"
      || master.evidence_scope !== expectedScope
      || !Number.isSafeInteger(master.video_segments) || master.video_segments < 2
      || master.video_segments !== visual.segments.length
      || master.video_codec !== "h264" || master.audio_codec !== "aac"
      || master.audio_sample_rate !== 48_000 || master.audio_channels !== 2
      || !/^[0-9a-f]{64}$/.test(master.master_sha256)
      || new Set(visual.segments.map(item => item.segment_id)).size !== visual.segments.length
    ) return null;
    let totalFrames = 0;
    for (const part of visual.segments) {
      if (!part.segment_id || !part.job_ref || !part.scene_ids.length
        || !Number.isSafeInteger(part.frame_count) || part.frame_count <= 0) return null;
      const duration = part.scene_ids.reduce((sum, id) => {
        const source = project.scenes.find(item => item.id === id);
        return sum + (source ? seconds(source.duration) : Number.NaN);
      }, 0);
      if (!finitePositive(duration)
        || Math.abs(part.frame_count / fps - duration) > 1 / fps + 1e-7) return null;
      totalFrames += part.frame_count;
      if (!Number.isSafeInteger(totalFrames) || totalFrames > 36_000) return null;
    }
    if (totalFrames !== master.frame_count) return null;
    sceneIds = visual.segments.flatMap(part => part.scene_ids);
    reviewOnly = master.review_only;
    masterSha256 = master.master_sha256;
  } else {
    if (master.master?.profile !== "h264-aac-mp4" || visual.segments.length !== 1
      || segment.segment_id !== master.motion_segment_id
      || segment.frame_count !== master.frame_count
      || master.frame_rate.num !== visual.frame_rate.num
      || master.frame_rate.den !== visual.frame_rate.den
    ) return null;
    sceneIds = segment.scene_ids;
    const artifact = master.master.artifact as {sha256?:unknown} | undefined;
    if (typeof artifact?.sha256 === "string" && /^[0-9a-f]{64}$/.test(artifact.sha256)) {
      masterSha256 = artifact.sha256;
    }
  }
  if (sceneIds.length === 0 || !sceneIds.includes(scene.id)
    || new Set(sceneIds).size !== sceneIds.length
    || (displayProfile.included_scene_ids.length > 0
      && sceneIds.some(id => !displayProfile.included_scene_ids.includes(id)))) return null;

  let cutStart: RationalTime | null = null;
  let cutEnd = cutOrigin;
  let priorProjectIndex = -1;
  for (const id of sceneIds) {
    const index = project.scenes.findIndex((candidate) => candidate.id === id);
    if (index <= priorProjectIndex || index < 0) return null;
    priorProjectIndex = index;
    const current = project.scenes[index];
    if (current.renderer !== "motion-canvas") return null;
    const end = appendSceneDuration(cutEnd, current);
    if (!end) return null;
    if (id === scene.id) cutStart = cutEnd;
    cutEnd = end;
  }
  const totalDuration = seconds(cutEnd);
  if (!cutStart || !finitePositive(totalDuration)) return null;
  const nativeDuration = master.frame_count / fps;
  if (!finitePositive(nativeDuration)
    || Math.abs(nativeDuration - totalDuration) > 1 / fps + 1e-7) return null;

  let seek: Pick<ProgramMasterSelection, "mediaTimeSeconds" | "adjustedMediaFrameIndex">;
  if (exactPlayhead && seconds(exactPlayhead) === playhead) {
    const { at } = scenePreviewClock(scene, playhead, exactPlayhead);
    if (!at) return null;
    const exact = exactMasterSeek(cutStart, at, visual.frame_rate, master.frame_count);
    if (!exact) return null;
    seek = exact;
  } else {
    const sceneStart = seconds(scene.start);
    const sceneEnd = timelineSceneEnd(scene);
    if (!Number.isFinite(sceneStart) || !Number.isFinite(sceneEnd)
      || playhead < sceneStart || playhead >= sceneEnd) return null;
    const inScene = Math.max(0, Math.min(seconds(scene.duration), playhead - sceneStart));
    seek = { mediaTimeSeconds: Math.max(0, Math.min(nativeDuration, seconds(cutStart) + inScene)) };
  }
  return {
    exportToken: master.export_token,
    segmentId: segment.segment_id,
    sceneIds,
    ...seek,
    mediaDurationSeconds: nativeDuration,
    profileId: displayProfile.id,
    reviewOnly,
    masterSha256,
  };
}

/** Reverse-map current decoded media time to the actual authored scene clock.
 * Selected source scenes need not be contiguous in the project: Film compacts
 * an explicit included cut, while editorial scene positions stay untouched.
 */
export function editorialTimeForMasterMedia(
  project: Project,
  selection: ProgramMasterSelection,
  mediaTime: number,
): number | null {
  if (!Number.isFinite(mediaTime) || mediaTime < 0
    || mediaTime > selection.mediaDurationSeconds + 1e-3) return null;
  let cutEnd = cutOrigin;
  let last: Scene | null = null;
  for (const id of selection.sceneIds) {
    const scene = project.scenes.find((candidate) => candidate.id === id);
    if (!scene) return null;
    last = scene;
    const end = appendSceneDuration(cutEnd, scene);
    if (!end) return null;
    if (mediaTime < seconds(end)) return seconds(scene.start) + (mediaTime - seconds(cutEnd));
    cutEnd = end;
  }
  return last ? seconds(last.start) + Math.max(0, seconds(last.duration) - 1e-3) : null;
}
