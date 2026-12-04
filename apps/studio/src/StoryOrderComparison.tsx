import { useEffect, useMemo, useRef } from "react";
import SceneCompositionStudy from "./SceneCompositionStudy";
import VoiceTakeAudition from "./VoiceTakeAudition";
import { sameValue } from "./creativeProduction";
import { inheritedTextInk } from "./canvasInheritedInk";
import { addTimelineTime, compareTimelineTime } from "./sceneBeatTiming";
import { scenePreviewClock, timelineSceneAt } from "./timelineNavigation";
import { rationalSeconds, seconds } from "./types";
import type { Branch, BranchState, Project, RationalTime } from "./types";
import type { AudioReviewActions, AudioReviewSource } from "./audioReviewClock";

type StorySource = Pick<BranchState, "scenes" | "production_design" | "visual_language" | "deliverables">;
type Seek = (time: number, exact?: RationalTime) => void;

function savedStoryWindow(project: Project, branch: Branch) {
  const other = project.branch_workspaces.find(workspace =>
    workspace.branch_id === branch.id && workspace.base_revision === branch.base_revision)?.current_state;
  if (!other || other.scenes.length !== project.scenes.length || !project.scenes.length
    || other.scenes.every((scene, index) => scene.id === project.scenes[index].id)) return null;
  const otherScenes = new Map(other.scenes.map(scene => [scene.id, scene]));
  let firstChange: RationalTime | null = null;
  for (const scene of project.scenes) {
    const candidate = otherScenes.get(scene.id);
    if (!candidate || compareTimelineTime(scene.duration, candidate.duration) !== 0) return null;
    const order = compareTimelineTime(scene.start, candidate.start);
    if (order) {
      const first = order < 0 ? scene.start : candidate.start;
      if (!firstChange || compareTimelineTime(first, firstChange) < 0) firstChange = first;
    }
  }
  if (!firstChange) return null;
  const a = project.scenes.at(-1)!, b = other.scenes.at(-1)!;
  const aEnd = addTimelineTime(a.start, a.duration), bEnd = addTimelineTime(b.start, b.duration);
  if (compareTimelineTime(aEnd, bEnd) !== 0) return null;
  const sharedVoice = sameValue(project.audio, other.audio) &&
    sameValue(project.production_design?.narration_take_lock, other.production_design?.narration_take_lock)
    ? project.audio.active_voice_track_id : null;
  return { other, firstChange, end: aEnd, sharedVoice };
}

function StoryFrame({ source, label, time, exactTime }: {
  source: StorySource; label: string; time: number; exactTime: RationalTime | null;
}) {
  const scene = timelineSceneAt(source, time, exactTime);
  if (!scene) return <figure><figcaption>{label}</figcaption><p>No scene at this program time.</p></figure>;
  const clock = scenePreviewClock(scene, time, exactTime);
  const palette = source.visual_language.palette;
  const background = palette.find(token => ["surface", "background"].includes(token.name.toLowerCase()))?.value ?? "#0F1216";
  return <figure>
    <figcaption>{label} · {scene.name} · {clock.value.toFixed(3)} s in scene</figcaption>
    {clock.issue && <p className="production-error" role="status">{clock.issue}</p>}
    <SceneCompositionStudy scene={scene} frameRate={source.deliverables[0]?.frame_rate}
      cameraReframes={source.production_design?.camera_reframes}
      time={clock.value} exactTime={clock.at} background={background} ink={inheritedTextInk(palette)} label={label} />
  </figure>;
}

export default function StoryOrderComparison({ project, branch, playhead, exactPlayhead, onSeek, audioReview }: {
  project: Project; branch: Branch; playhead: number; exactPlayhead: RationalTime | null;
  onSeek: Seek; audioReview?: AudioReviewActions;
}) {
  const source = useMemo(() => {
    try { return savedStoryWindow(project, branch); }
    catch { return null; }
  }, [project, branch]);
  const opened = useRef<AudioReviewSource | null>(null);
  const liveAudioReview = useRef(audioReview);
  liveAudioReview.current = audioReview;
  useEffect(() => () => {
    if (opened.current) liveAudioReview.current?.invalidate(opened.current);
  }, []);
  if (!source) return null;
  const voice = project.audio.voice_tracks.find(track => track.id === source.sharedVoice);
  const comparisonAudio: AudioReviewActions | undefined = audioReview && voice ? {
    open(request) {
      if (request.kind !== "voice" || request.sourceId !== voice.id || request.comparison) return;
      opened.current = request;
      audioReview.open(request);
    },
    invalidate(request) {
      if (opened.current?.kind !== request.kind || opened.current?.sourceId !== request.sourceId) return;
      audioReview.invalidate(request);
      opened.current = null;
    },
  } : undefined;
  const end = seconds(source.end);
  return <section className="creative-alternatives-decision" aria-label="Story order on the program clock">
    <h4>Compare two story orders</h4>
    <p>Both source studies use the same program time. Each shows the scene present in its own saved order.</p>
    <button type="button" className="button compact" onClick={() => onSeek(seconds(source.firstChange), source.firstChange)}>
      Go to first changed cut
    </button>
    <label className="production-field">Program time · {playhead.toFixed(3)} s
      <input type="range" min="0" max={end} step="0.001" value={Math.max(0, Math.min(end, playhead))}
        aria-label="Story comparison program time" onChange={event => {
          const value = Number(event.currentTarget.value);
          onSeek(value, rationalSeconds(value));
        }} />
    </label>
    <div className="production-compare-grid">
      <StoryFrame source={project} label="Current story source" time={playhead} exactTime={exactPlayhead} />
      <StoryFrame source={source.other} label="Alternative story source" time={playhead} exactTime={exactPlayhead} />
    </div>
    <p>Editorial source preview. Imported media and native output need their own review.</p>
    {voice && <p>Shared active take · {voice.label}</p>}
    {comparisonAudio && voice && <VoiceTakeAudition project={project} desktopMode audioReview={comparisonAudio} fixedTrackId={voice.id} />}
  </section>;
}
