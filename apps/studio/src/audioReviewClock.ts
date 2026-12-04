import { inspectBranchComparisonSource } from "./branchCombinationReview";
import type { Project, RationalTime } from "./types";
import { selectedAudioScenes } from "./audioRecipeContract";
import { measuredVoiceAuditionSource, validateOriginalVoiceWindow, voiceAuditionSource, type OriginalVoiceWindow } from "./voiceAudition";
import { deriveVoiceCut, isOriginalVoiceMontage } from "./voiceCut";
import { validateOriginalMixAuditionWindow, type OriginalMixAuditionWindow } from "./nativeMixTypes";

/** View-only mapping of verified PCM to the saved project. Exact rational
 * boundaries are accumulated before conversion to the browser's media clock. */
export type AudioComparisonWindow = { donorBranchId: string; sceneId: string };
export type AudioReviewSource = { kind: "voice" | "mix"; sourceId: string; comparison?: AudioComparisonWindow; sourceWindow?: OriginalVoiceWindow; mixWindow?: OriginalMixAuditionWindow };
export type AudioReviewRequest = AudioReviewSource & { scope: string; label: string; wav: Blob };
export type AudioReviewActions = { open: (request: AudioReviewRequest) => void; invalidate: (source: AudioReviewSource) => void };
type Fraction = { n: bigint; d: bigint };
export type AudioReviewSpan = { outputStart: Fraction; outputEnd: Fraction; projectStart: Fraction; projectEnd: Fraction };
export type VoiceReviewSlice = { startFrame: number; sourceFrames: number; channels: number };
export type AudioReviewClock = { sampleRate: number; sampleCount: number; spans: AudioReviewSpan[]; wavSlice?: VoiceReviewSlice };
const MAX = (1n << 63n) - 1n;
const ZERO: Fraction = { n: 0n, d: 1n };
const fail = (message: string): never => { throw new Error(message); };
function fraction(n: bigint, d: bigint): Fraction {
  if (n < 0n || d <= 0n) return fail("Audio review needs a nonnegative exact saved clock.");
  let a = n, b = d;
  while (b) [a, b] = [b, a % b];
  n /= a || 1n; d /= a || 1n;
  if (n > MAX || d > MAX) return fail("Audio review exceeds the saved rational clock.");
  return { n, d };
}
function read(value: RationalTime): Fraction {
  if (!/^(0|[1-9][0-9]{0,18})$/.test(value.num) || !/^[1-9][0-9]{0,18}$/.test(value.den))
    return fail("Audio review has an invalid saved timestamp.");
  const n = BigInt(value.num), d = BigInt(value.den);
  const result = fraction(n, d);
  if (result.n !== n || result.d !== d) return fail("Audio review needs canonical rational timestamps.");
  return result;
}
const add = (a: Fraction, b: Fraction) => fraction(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (a: Fraction, b: Fraction) => fraction(a.n * b.d - b.n * a.d, a.d * b.d);
const compare = (a: Fraction, b: Fraction) => a.n * b.d < b.n * a.d ? -1 : a.n * b.d > b.n * a.d ? 1 : 0;
const numeric = (value: Fraction) => Number(value.n) / Number(value.d);
const saved = (value: Fraction): RationalTime => ({ num: String(value.n), den: String(value.d) });
export const audioReviewScope = (project: Project): string =>
  JSON.stringify([project.id, project.generation, project.active_branch, project.revision]);

export function sharedVoiceSampleSpan(project: Project, comparison: AudioComparisonWindow, sampleRate: number, measuredDuration: RationalTime) {
  const { source: scene } = inspectBranchComparisonSource(project, comparison.donorBranchId, comparison.sceneId);
  const start = read(scene.start), end = add(start, read(scene.duration));
  if (compare(end, read(measuredDuration)) > 0)
    return fail("The measured take does not cover the complete shared scene window.");
  const rate = BigInt(sampleRate);
  const first = (start.n * rate + start.d - 1n) / start.d;
  const last = end.n * rate / end.d;
  if (first >= last) return fail("The shared scene window has no complete audio samples.");
  return { first: Number(first), last: Number(last) };
}

export function buildAudioReviewClock(project: Project, source: AudioReviewSource): AudioReviewClock {
  let sampleRate: number, spans: AudioReviewSpan[], duration: Fraction;
  if (source.mixWindow && source.kind !== "mix") return fail("This sample window belongs to the saved mix.");
  if (source.kind === "voice") {
    if (source.sourceId !== project.audio.active_voice_track_id)
      return fail("An alternate take can be heard independently. Select it explicitly before linking it to the project timeline.");
    const { track: voice, frames } = measuredVoiceAuditionSource(project, source.sourceId);
    if (!source.sourceWindow) voiceAuditionSource(project, source.sourceId);
    sampleRate = voice.sample_rate_hz; duration = read(voice.measured_duration);
    const exactFrameTime = (frame: number) => fraction(BigInt(frame), BigInt(sampleRate));
    const shared = source.comparison
      ? sharedVoiceSampleSpan(project, source.comparison, sampleRate, voice.measured_duration) : null;
    if (source.sourceWindow || shared) {
      const startFrame = source.sourceWindow?.start_frame ?? shared!.first;
      const count = source.sourceWindow?.frame_count ?? shared!.last - shared!.first;
      const endFrame = startFrame + count;
      if (source.sourceWindow) validateOriginalVoiceWindow(source.sourceWindow, sampleRate, frames);
      if (shared && (startFrame < shared.first || endFrame > shared.last))
        return fail("The voice window lies outside the common branch scene.");
      const end = exactFrameTime(endFrame);
      if (!shared && compare(end, projectVoiceReviewEnd(project)) > 0)
        return fail("The selected voice window extends beyond the saved project timeline. Continue independent listening.");
      return { sampleRate, sampleCount: count,
        ...(source.sourceWindow ? {} : { wavSlice: { startFrame, sourceFrames: frames, channels: voice.channels } }),
        spans: [{ outputStart: ZERO, outputEnd: exactFrameTime(count),
          projectStart: exactFrameTime(startFrame), projectEnd: end }] };
    }
    const projectEnd = projectVoiceReviewEnd(project);
    if (compare(duration, projectEnd) > 0)
      return fail("The original take extends beyond the saved project timeline. Continue independent listening or edit the timeline explicitly.");
    spans = [{ outputStart: ZERO, outputEnd: duration, projectStart: ZERO, projectEnd: duration }];
  } else {
    if (source.comparison || source.sourceWindow) return fail("The source window needs the original shared voice take.");
    const profile = project.deliverables.find(value => value.id === source.sourceId);
    if (!profile || profile.audio_sample_rate_hz !== 48000)
      return fail("The original mix needs its saved 48-kHz delivery profile.");
    if (!profile.voice_track_id)
      return fail("The saved mix must bind an explicit measured delivery voice.");
    const voice = (source.mixWindow ? measuredVoiceAuditionSource : voiceAuditionSource)(project, profile.voice_track_id).track;
    if (voice.sample_rate_hz !== 48000 || voice.channels !== 2)
      return fail("The saved original mix requires the existing stereo 48-kHz voice source.");
    const recipe = project.production_design?.delivery_recipes?.[profile.id];
    const binding = recipe?.original_mix?.voice_cut_sha256 ?? recipe?.voice_only_cut_sha256;
    if (isOriginalVoiceMontage(project, profile)) {
      if (!binding || !/^[a-f0-9]{64}$/.test(binding))
        return fail("The complete original cut is the default. Review and save an explicit voice cut binding for the montage.");
      const cut = deriveVoiceCut(project, profile);
      // Media is admitted only by the separately source-verified Native API.
      // The exact saved scope and native output length are checked by playback.
      const at = (samples: number) => fraction(BigInt(samples), 48000n);
      return clipMixClock({sampleRate: 48000, sampleCount: cut.outputFrames, spans: cut.spans.map(span => ({
        outputStart: at(span.outputStart), outputEnd: at(span.outputStart + span.sourceEnd - span.sourceStart),
        projectStart: at(span.sourceStart), projectEnd: at(span.sourceEnd),
      }))}, source.mixWindow);
    }
    if (source.mixWindow && !recipe?.original_mix)
      return fail("A sample window needs an enabled saved original mix or a reviewed voice-only cut.");
    if (binding !== undefined) return fail("Saved voice cut binding is stale; clear or review it.");
    sampleRate = 48000; duration = ZERO; spans = [];
    const scenes = selectedAudioScenes(project, profile.id);
    if (!scenes.length || scenes.length > 512) return fail("Audio review needs a bounded nonempty saved cut.");
    for (const scene of scenes) {
      const start = read(scene.start), length = read(scene.duration), end = add(start, length);
      if (!length.n) return fail("An audio review scene has no duration.");
      if (compare(start, duration) !== 0)
        return fail("The original mix cannot silently remove a gap or overlap in the saved project clock.");
      if (spans.some(span => compare(start, span.projectEnd) < 0 && compare(end, span.projectStart) > 0))
        return fail("Overlapping source scenes do not have one unambiguous review clock.");
      const next = add(duration, length);
      spans.push({ outputStart: duration, outputEnd: next, projectStart: start, projectEnd: end });
      duration = next;
    }
    if(compare(duration, read(voice.measured_duration)) !== 0)
      return fail("The decoded original mix and the saved project must have the same measured duration.");
  }
  if (!Number.isSafeInteger(sampleRate) || sampleRate < 8000 || sampleRate > 96000)
    return fail("Audio review needs its measured sample rate.");
  const scaled = duration.n * BigInt(sampleRate);
  if (scaled % duration.d) return fail("The complete audition does not end on an exact sample. No timing was rounded.");
  const samples = scaled / duration.d;
  if (samples <= 0n || samples > BigInt(sampleRate) * 180n)
    return fail("Audio review supports the existing bounded original source duration.");
  return clipMixClock({ sampleRate, sampleCount: Number(samples), spans }, source.mixWindow);
}

function clipMixClock(clock: AudioReviewClock, window?: OriginalMixAuditionWindow): AudioReviewClock {
  if (!window) return clock;
  validateOriginalMixAuditionWindow(window, clock.sampleCount);
  const at = (samples: number) => fraction(BigInt(samples), BigInt(clock.sampleRate));
  const first = at(window.start_frame), last = at(window.start_frame + window.frame_count);
  const spans = clock.spans.flatMap(span => {
    const start = compare(first, span.outputStart) > 0 ? first : span.outputStart;
    const end = compare(last, span.outputEnd) < 0 ? last : span.outputEnd;
    if (compare(start, end) >= 0) return [];
    return [{
      outputStart: sub(start, first), outputEnd: sub(end, first),
      projectStart: add(span.projectStart, sub(start, span.outputStart)),
      projectEnd: add(span.projectStart, sub(end, span.outputStart)),
    }];
  });
  return { sampleRate: clock.sampleRate, sampleCount: window.frame_count, spans };
}

function projectVoiceReviewEnd(project: Project): Fraction {
  return project.scenes.reduce((end, scene) => {
    const next = add(read(scene.start), read(scene.duration));
    return compare(next, end) > 0 ? next : end;
  }, ZERO);
}

export function audioSampleToProject(clock: AudioReviewClock, sample: number): RationalTime | null {
  if (!Number.isSafeInteger(sample) || sample < 0 || sample > clock.sampleCount) return null;
  if (sample === clock.sampleCount) return saved(clock.spans[clock.spans.length - 1].projectEnd);
  const at = fraction(BigInt(sample), BigInt(clock.sampleRate));
  const span = clock.spans.find(item => compare(at, item.outputStart) >= 0 && compare(at, item.outputEnd) < 0);
  return span ? saved(add(span.projectStart, sub(at, span.outputStart))) : null;
}
/** Quantize the observed whole media clock once, never each scene duration. */
export function audioMediaToProject(clock: AudioReviewClock, seconds: number): RationalTime | null {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > clock.sampleCount / clock.sampleRate + 1 / clock.sampleRate) return null;
  const sample = Math.min(clock.sampleCount, Math.floor(seconds * clock.sampleRate + 1e-7));
  return audioSampleToProject(clock, sample);
}
/** Source gaps or excluded scenes are explicit, never snapped to a nearby cut. */
export function projectToAudioMedia(clock: AudioReviewClock, seconds: number, exact: RationalTime | null = null): number | null {
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  const last = clock.spans[clock.spans.length - 1];
  if (exact && Number(exact.num) / Number(exact.den) === seconds) {
    try {
      const at = read(exact);
      const span = clock.spans.find(item => compare(at, item.projectStart) >= 0 && compare(at, item.projectEnd) < 0);
      if (span) {
        const delta = at.n * span.projectStart.d - span.projectStart.n * at.d;
        return numeric(span.outputStart) + Number(delta) / Number(at.d * span.projectStart.d);
      }
      return compare(at, last.projectEnd) === 0 ? clock.sampleCount / clock.sampleRate : null;
    } catch { return null; }
  }
  const span = clock.spans.find(item => seconds >= numeric(item.projectStart) && seconds < numeric(item.projectEnd));
  if (span) return numeric(span.outputStart) + seconds - numeric(span.projectStart);
  return seconds === numeric(last.projectEnd) ? clock.sampleCount / clock.sampleRate : null;
}
