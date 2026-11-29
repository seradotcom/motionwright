import { ArrowRight, ChevronRight, PanelsLeftRight } from "lucide-react";
import { useState } from "react";
import ProfileCompositionStudy from "./ProfileCompositionStudy";
import { useSceneCaptureSourceImages } from "./useCaptureSourceImages";
import { seconds, type DeliverableProfile, type Project, type Scene } from "./types";
import "./delivery-framing-comparison.css";

type Props = {
  project: Project;
  scene: Scene | null;
  active: DeliverableProfile;
  playhead: number;
  onOpenCanvas: (sceneId: string, sceneTime: number) => void;
};

export default function DeliveryFramingComparison(props: Props) {
  const { project, scene } = props;
  const [open, setOpen] = useState(false);
  if (project.deliverables.length < 2) return null;
  return <details className="delivery-framing-comparison detail-disclosure" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><ChevronRight size={14} aria-hidden="true" /><PanelsLeftRight size={15} aria-hidden="true" /> Compare framing</summary>
    {open && (scene?.renderer === "motion-canvas"
      ? <FramingStudy key={JSON.stringify([project.id, project.generation, project.active_branch, scene.id])}
        {...props} scene={scene}/>
      : <p className="production-help">Select a Canvas scene to compare its framing.</p>)}
  </details>;
}

function FramingStudy({ project, scene, active, playhead, onOpenCanvas }: Props & { scene: Scene }) {
  const duration = seconds(scene.duration);
  const limit = Math.max(0, Math.floor((duration - .001) * 1000) / 1000);
  const initial = playhead - seconds(scene.start);
  const [sceneTime, setSceneTime] = useState(() => initial >= 0 && initial < duration ? Math.round(initial * 1000) / 1000 : 0);
  const [comparisonId, setComparisonId] = useState("");
  const time = Math.min(sceneTime, limit);
  const alternatives = project.deliverables.filter(profile => profile.id !== active.id);
  const comparison = alternatives.find(profile => profile.id === comparisonId)
    ?? alternatives.find(profile => profile.id === active.parent_profile_id)
    ?? alternatives.find(profile => profile.width !== active.width || profile.height !== active.height)
    ?? alternatives[0];
  const images = useSceneCaptureSourceImages(project, scene.id);
  if (!comparison) return null;

  return <section className="delivery-framing-study" aria-label="Saved framing comparison">
    <div className="framing-toolbar">
      <div className="framing-context"><strong>{scene.name}</strong><span>Saved profiles, editorial layout</span></div>
      <button type="button" className="button compact" onClick={() => onOpenCanvas(scene.id, time)}>
        Open in Canvas <ArrowRight size={14} aria-hidden="true"/>
      </button>
    </div>
    <div className="framing-controls">
      <label>
        <span>Comparison profile</span>
        <select aria-label="Comparison profile" value={comparison.id} onChange={event => setComparisonId(event.target.value)}>
          {alternatives.map(profile => <option value={profile.id} key={profile.id}>{profile.name}</option>)}
        </select>
      </label>
      <label>
        <span>Scene time <output className="mono">{time.toFixed(2)} s</output></span>
        <input aria-label="Scene time" aria-valuetext={time.toFixed(3) + " seconds"} type="range" min={0} max={limit} step={.001} value={time}
          disabled={limit === 0} onChange={event => setSceneTime(event.target.valueAsNumber)}/>
      </label>
    </div>
    {images.status === "loading" && <p className="production-help" role="status">Loading original captures…</p>}
    {images.error && <div className="framing-images-error">
      <p className="production-error" role="status">Original captures unavailable. {images.error}</p>
      <button type="button" className="button compact" onClick={images.retry}>Retry original captures</button>
    </div>}
    {!images.error && images.status !== "loading" && <div className="framing-previews">
      {[active, comparison].map(profile => <div key={profile.id} className="framing-profile">
        <header><strong>{profile.name}</strong><span>{profile.width} × {profile.height}</span></header>
        {profile.included_scene_ids.length > 0 && !profile.included_scene_ids.includes(scene.id)
          ? <p className="production-help" role="status">Scene excluded from this profile.</p>
          : <ProfileCompositionStudy project={project} scene={scene} profile={profile} time={time}
            label={profile.name + " framing"} imageSources={images.images} compact/>}
      </div>)}
    </div>}
  </section>;
}
