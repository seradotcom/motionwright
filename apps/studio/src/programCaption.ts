import { captionTextRuns, type CaptionTextRun } from "./transcriptEmphasis";
import { timelineSceneAt, timelineSceneEnd } from "./timelineNavigation";
import { compareTimelineTime } from "./sceneBeatTiming";
import { seconds, type DeliverableProfile, type Project, type RationalTime, type Scene, type TranscriptSegment } from "./types";

export interface ProgramCaptionSample { cue: TranscriptSegment | null; runs: CaptionTextRun[]; issue: string | null }
/** Read-only source-clock caption study, outside the scene camera. This neither
 * claims native glyph placement nor invents per-word timing or a voice choice. */
export function sampleProgramCaption(project: Project, scene: Scene, playhead: number, profile: DeliverableProfile | null,
  exactPlayhead: RationalTime | null = null,
): ProgramCaptionSample | null {
  if (!profile?.captions || (profile.included_scene_ids.length && !profile.included_scene_ids.includes(scene.id))) return null;
  const blocked = (issue: string): ProgramCaptionSample => ({ cue: null, runs: [], issue });
  const empty: ProgramCaptionSample = { cue: null, runs: [], issue: null };
  const sceneStart = seconds(scene.start), sceneEnd = timelineSceneEnd(scene);
  if (![playhead, sceneStart, sceneEnd].every(Number.isFinite)) return blocked("The caption source clock is invalid.");
  const exact = exactPlayhead && seconds(exactPlayhead) === playhead ? exactPlayhead : null;
  try {
    if (exact ? !timelineSceneAt({ scenes: [scene] }, playhead, exact) : playhead < sceneStart || playhead >= sceneEnd)
      return empty;
  } catch { return blocked("The caption source clock is invalid."); }
  const tracks = new Set(project.audio.transcript.map(cue => cue.voice_track_id));
  if (!profile.voice_track_id && (tracks.size > 1 || profile.burn_in_captions))
    return blocked("Select the output voice take to inspect its captions.");
  const voiceId = profile.voice_track_id ?? [...tracks][0];
  if (!voiceId) return empty;
  const voice = project.audio.voice_tracks.find(track => track.id === voiceId);
  if (!voice) return blocked("The caption voice source is no longer available.");
  const selected = project.audio.transcript.filter(cue => cue.voice_track_id === voiceId);
  if (selected.length > 768) return blocked("The caption source exceeds the bounded review budget.");
  let active: TranscriptSegment[];
  try {
    if (selected.some(cue => exact
      ? compareTimelineTime(cue.start, { num: "0", den: "1" }) < 0 || compareTimelineTime(cue.end, cue.start) <= 0
      : !Number.isFinite(seconds(cue.start)) || !Number.isFinite(seconds(cue.end))
        || seconds(cue.start) < 0 || seconds(cue.end) <= seconds(cue.start)))
      return blocked("Correct the caption source intervals before playback.");
    active = selected.filter(cue => exact
      ? compareTimelineTime(cue.start, exact) <= 0 && compareTimelineTime(exact, cue.end) < 0
      : seconds(cue.start) <= playhead && playhead < seconds(cue.end));
  } catch { return blocked("Correct the caption source intervals before playback."); }
  if (active.length > 1) return blocked("Caption cues overlap at this source time. Review their timing in Audio.");
  const cue = active[0];
  if (!cue) return empty;
  if (cue.alignment.kind === "unknown") return blocked("This cue has no manual or measured timing.");
  if (cue.alignment.kind === "measured" && cue.alignment.source_sha256 !== voice.source_sha256)
    return blocked("The caption alignment refers to a different voice source.");
  if (seconds(cue.end) > seconds(voice.measured_duration)) return blocked("The caption ends after the measured voice source.");
  if (profile.burn_in_captions && (seconds(cue.start) < sceneStart || seconds(cue.end) > sceneEnd))
    return blocked("This burn-in cue crosses a native scene boundary.");
  if (typeof cue.text !== "string" || Array.from(cue.text).length > 8000 || !cue.text.trim())
    return blocked("Correct the caption text before playback.");
  try { return { cue, runs: captionTextRuns(cue.text, cue.emphasis), issue: null }; }
  catch (error) { return blocked(error instanceof Error ? error.message : String(error)); }
}
