import type { DeliverableProfile, Project } from "./types";

type LocalizationConflict = { code: string; detail: string };

export function localizedVoiceConflict(
  project: Pick<Project, "audio" | "deliverables">, profile: DeliverableProfile,
): LocalizationConflict | null {
  const parent = project.deliverables.find(candidate => candidate.id === profile.parent_profile_id);
  if (!parent || parent.language === profile.language) return null;

  const { active_voice_track_id: activeVoice, transcript, voice_tracks: tracks } = project.audio;
  const firstTranscriptVoice = transcript[0]?.voice_track_id;
  const soleTranscriptVoice = firstTranscriptVoice && transcript.every(cue => cue.voice_track_id === firstTranscriptVoice)
    ? firstTranscriptVoice : null;
  const parentVoice = parent.voice_track_id ?? activeVoice ?? soleTranscriptVoice;
  const localeVoice = profile.voice_track_id;
  if (!localeVoice && (parentVoice || transcript.length)) {
    return { code: "LOCALIZED_VOICE_REQUIRED", detail: "The localized deliverable requires an explicit locale voice track." };
  }
  if (!parent.voice_track_id && activeVoice && soleTranscriptVoice && activeVoice !== soleTranscriptVoice) {
    return { code: "PARENT_VOICE_AMBIGUOUS", detail: "The localized deliverable requires an explicit parent voice selection when source audio and captions differ." };
  }
  if (parentVoice && localeVoice === parentVoice) {
    return { code: "PARENT_VOICE_REUSED", detail: "The localized deliverable cannot reuse the parent language voice track." };
  }
  if (!profile.timing_locked || !localeVoice) return null;
  if (!parentVoice) {
    return transcript.length
      ? { code: "PARENT_VOICE_REQUIRED", detail: "The localized deliverable with locked timing requires an explicit parent voice selection." }
      : null;
  }

  const parentDuration = tracks.find(track => track.id === parentVoice)?.measured_duration;
  const localeDuration = tracks.find(track => track.id === localeVoice)?.measured_duration;
  if (!parentDuration || !localeDuration) {
    return { code: "LOCALIZED_VOICE_UNAVAILABLE", detail: "The deliverable voice track does not exist." };
  }
  // Domain requires reduced rational pairs on the wire. Compare both fields exactly.
  if (parentDuration.num !== localeDuration.num || parentDuration.den !== localeDuration.den) {
    return {
      code: "LOCALIZED_VOICE_DURATION_CHANGED",
      detail: "The localized deliverable cannot keep source timing when measured voice duration changes. Re-time the variant or disable timing lock.",
    };
  }
  return null;
}
