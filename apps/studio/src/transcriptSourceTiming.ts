import { compareTimelineTime } from "./sceneBeatTiming";
import { seconds, type RationalTime, type TranscriptSegment, type VoiceTrack } from "./types";

const zero: RationalTime = { num: "0", den: "1" };

export function transcriptSourceTimingIssue(segment: TranscriptSegment, voice: VoiceTrack | null): string | null {
  if (segment.alignment.kind === "unknown") return "This cue has no manual or measured timing.";
  if (voice?.id !== segment.voice_track_id) return "The transcript voice source is unavailable.";
  if (segment.alignment.kind === "measured" && segment.alignment.source_sha256 !== voice.source_sha256)
    return "The caption alignment refers to a different voice source.";
  try {
    if (compareTimelineTime(segment.start, zero) < 0 || compareTimelineTime(segment.end, segment.start) <= 0)
      return "Correct the caption source intervals before playback.";
    if (compareTimelineTime(segment.end, voice.measured_duration) > 0)
      return "The caption ends after the measured voice source.";
  } catch {
    return "Correct the caption source intervals before playback.";
  }
  return null;
}

export function transcriptContainsTime(segment: TranscriptSegment, playhead: number, exact: RationalTime | null): boolean {
  if (exact && seconds(exact) === playhead)
    return compareTimelineTime(segment.start, exact) <= 0 && compareTimelineTime(exact, segment.end) < 0;
  return seconds(segment.start) <= playhead && playhead < seconds(segment.end);
}
