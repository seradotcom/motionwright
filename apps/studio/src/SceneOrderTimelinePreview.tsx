import { useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode } from "react";
import { Film } from "./studioIcons";
import { addTimelineTime, projectTimelineDuration, sceneAtTimelineTime, subtractTimelineTime } from "./timelineNavigation";
import { formatEditorTimecode, type TimecodeMode } from "./timecode";
import { seconds, type Project, type RationalTime, type Scene, type SceneOrderChange } from "./types";
import { Button } from "./ui";

type DraftScene = { scene: Scene; start: RationalTime };

function reflow(project: Project, order: SceneOrderChange): DraftScene[] {
  const byId = new Map(project.scenes.map(scene => [scene.id, scene]));
  let start: RationalTime = { num: "0", den: "1" };
  return order.scene_ids.map(id => {
    const scene = byId.get(id)!;
    const item = { scene, start };
    start = addTimelineTime(start, scene.duration);
    return item;
  });
}

export default function SceneOrderTimelinePreview({
  project, draft, selectedSceneId, playhead, exactPlayhead, rate, mode, onSelectScene, onClose, onCanvas,
}: {
  project: Project;
  draft: SceneOrderChange;
  selectedSceneId: string | null;
  playhead: number;
  exactPlayhead: RationalTime | null;
  rate: RationalTime;
  mode: TimecodeMode;
  onSelectScene: (id: string) => void;
  onClose: () => void;
  onCanvas: (() => void) | null;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const planned = useMemo(() => {
    try { return reflow(project, draft); } catch { return null; }
  }, [draft, project]);
  const duration = useMemo(() => projectTimelineDuration(project), [project]);
  const currentScene = sceneAtTimelineTime(project, playhead, undefined, exactPlayhead);
  const draftScene = planned?.find(({ scene }) => scene.id === currentScene?.id);
  let exact: RationalTime | null = null;
  let time = playhead;
  if (draftScene) {
    time = seconds(draftScene.start) + (playhead - seconds(draftScene.scene.start));
    try {
      if (exactPlayhead) exact = addTimelineTime(draftScene.start, subtractTimelineTime(exactPlayhead, draftScene.scene.start));
    } catch { /* Use the display clock if its exact value exceeds the saved range. */ }
  }
  const activeVoice = project.audio.voice_tracks.find(track => track.id === project.audio.active_voice_track_id);
  const transcript = project.audio.transcript.filter(segment => !activeVoice || segment.voice_track_id === activeVoice.id);
  const cues = [...project.markers, ...project.audio.cues];
  const position = (at: number, length = 0): CSSProperties => ({
    insetInlineStart: 100 * at / duration + "%",
    inlineSize: length ? 100 * length / duration + "%" : undefined,
  });
  const track = (name: string, content: ReactNode) => <div className="scene-order-track">
    <span>{name}</span><div className="scene-order-track-content">{content}</div>
  </div>;
  const clock = (value: number, at?: RationalTime | null) => formatEditorTimecode(value, rate, mode, at);

  return <section className="timeline-panel scene-order-preview" aria-label="Draft timeline"
    onKeyDown={event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }}>
    <header className="scene-order-preview-header">
      <h2 ref={heading} tabIndex={-1}><Film size={16} aria-hidden="true" /> Draft timeline</h2>
      <output role="timer" aria-label="Draft timecode">{clock(time, exact)}</output>
      <div>
        {onCanvas && <Button size="compact" className="button compact" onClick={onCanvas}>Open in Canvas</Button>}
        <Button size="compact" className="button compact" onClick={onClose}>Show saved cut</Button>
      </div>
    </header>
    {!planned ? <p role="alert">The draft timeline could not be displayed at its exact saved times.</p> : <>
      <div className="scene-order-preview-scroll" tabIndex={0} aria-label="Draft tracks"
        onKeyDown={event => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") event.stopPropagation(); }}>
        <div className="scene-order-preview-tracks">
          {track("Time", <>
            {[0, 0.25, 0.5, 0.75, 1].map(fraction => <span key={fraction} className="scene-order-tick"
              style={position(duration * fraction)}>{clock(duration * fraction)}</span>)}
            <span className="scene-order-preview-head" style={position(time)} aria-hidden="true" />
          </>)}
          {track("Scenes", planned.map(({ scene, start }) => <button key={scene.id} type="button" className="scene-order-clip scene"
            aria-pressed={selectedSceneId === scene.id} onClick={() => onSelectScene(scene.id)}
            style={position(seconds(start), seconds(scene.duration))} data-studio-tooltip={scene.name}>{scene.name}</button>))}
          {track("Objects", planned.map(({ scene, start }) => scene.nodes.length > 0 && <span key={scene.id}
            className="scene-order-clip object" style={position(seconds(start), seconds(scene.duration))}>
            {scene.nodes.length} {scene.nodes.length === 1 ? "object" : "objects"}
          </span>))}
          {track("Voice", activeVoice ? <span className="scene-order-clip voice" style={position(0, seconds(activeVoice.measured_duration))}>
            {activeVoice.label}
          </span> : <span className="scene-order-track-empty">No active voice track</span>)}
          {track("Transcript", transcript.map(segment => <span key={segment.id} className="scene-order-clip transcript"
            style={position(seconds(segment.start), seconds(segment.end) - seconds(segment.start))} data-studio-tooltip={segment.text}>{segment.text}</span>))}
          {cues.length > 0 && track("Cues", cues.map(cue => <span key={cue.id} className="scene-order-cue"
            style={position(seconds(cue.at))} data-studio-tooltip={cue.label}><span className="sr-only">{cue.label} at {clock(seconds(cue.at), cue.at)}</span></span>))}
        </div>
      </div>
      {(activeVoice || transcript.length > 0 || cues.length > 0) &&
        <p className="scene-order-preview-note">Absolute cues and audio keep their saved times.</p>}
    </>}
  </section>;
}
