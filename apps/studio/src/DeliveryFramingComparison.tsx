import { ChevronRight, PanelsLeftRight } from "./studioIcons";
import { createPortal } from "react-dom";
import { useId, useLayoutEffect, useRef, useState, type MouseEventHandler, type ReactNode, type Ref } from "react";
import { lastFramingTime, revealDeliverySection, type DeliveryFramingResume, type DeliveryFramingSelection } from "./deliveryNavigation";
import ProfileCompositionStudy from "./ProfileCompositionStudy";
import { useSceneCaptureSourceImages } from "./useCaptureSourceImages";
import { seconds, type DeliverableProfile, type Project, type Scene } from "./types";
import "./delivery-framing-comparison.css";
import { Button } from "./ui";

type Props = {
  project: Project;
  scene: Scene | null;
  active: DeliverableProfile;
  playhead: number;
  onOpenCanvas: (selection: DeliveryFramingSelection) => void;
  resume?: DeliveryFramingResume;
};

function scenePreviewTime(scene: Scene, playhead: number) {
  const time = playhead - seconds(scene.start);
  return time >= 0 && time < seconds(scene.duration) ? Math.round(time * 1000) / 1000 : 0;
}

function aspectLabel(width: number, height: number) {
  let left = width;
  let right = height;
  while (right) [left, right] = [right, left % right];
  return left ? (width / left) + ":" + (height / left) : "Unavailable";
}

export default function DeliveryFramingComparison({
  outputStatus, audioFormat, onInspectImpact, impactLauncherRef, impactBasis, previewHost, portable, profilePicker, profileSelector, ...props
}: Props & {
  outputStatus: string;
  audioFormat: string;
  previewHost?: HTMLElement | null;
  portable?: boolean;
  profilePicker?: ReactNode;
  profileSelector?: ReactNode;
  onInspectImpact?: MouseEventHandler<HTMLAnchorElement>;
  impactLauncherRef?: Ref<HTMLAnchorElement>;
  impactBasis?: "saved" | "parent";
}) {
  const { project, scene, active, playhead } = props;
  const [open, setOpen] = useState(Boolean(props.resume));
  const canCompare = project.deliverables.length > 1;
  const canvasScene = scene?.renderer === "motion-canvas" ? scene : null;
  const previewScene = canvasScene && (!active.included_scene_ids.length || active.included_scene_ids.includes(canvasScene.id))
    ? canvasScene : null;
  const images = useSceneCaptureSourceImages(project, canvasScene?.id ?? null);
  const framesPerSecond = Number(active.frame_rate.num) / Number(active.frame_rate.den);
  const frameRate = framesPerSecond.toLocaleString(undefined, { maximumFractionDigits: 3 });

  const preview = <figure className="delivery-profile-preview" aria-label={portable ? "Project reference" : "Profile preview"}>
    {previewScene && !images.error && images.status !== "loading"
      ? <ProfileCompositionStudy project={project} scene={previewScene} profile={active}
        time={scenePreviewTime(previewScene, playhead)} label={active.name + " saved framing preview"}
        imageSources={images.images} compact />
      : <p role="status">{images.status === "loading" && previewScene ? "Loading saved framing…"
        : images.error && previewScene ? "Original captures unavailable"
          : project.scenes.length === 0 ? "No scenes"
            : canvasScene ? "Scene excluded from this profile" : "Framing preview unavailable"}</p>}
    <figcaption><strong>{portable ? project.title : active.name}</strong>
      <span>{portable ? "Project reference" : "Profile preview"}</span>
    </figcaption>
    {profilePicker}
  </figure>;

  return <div className="delivery-framing-tools">
    {previewHost && createPortal(<>{preview}{profileSelector}</>, previewHost)}
    <section className="delivery-profile-overview" aria-label="Saved profile overview">
      <div className="delivery-overview-facts">
        <dl>
          <div><dt>Aspect</dt><dd>{aspectLabel(active.width, active.height)}</dd></div>
          <div><dt>Resolution</dt><dd>{active.width} × {active.height}</dd></div>
          <div><dt>Frame rate</dt><dd>{frameRate} fps</dd></div>
          <div><dt>Audio</dt><dd>{audioFormat}</dd></div>
          <div className="delivery-overview-output"><dt>Output</dt><dd>{outputStatus}</dd></div>
        </dl>
        {onInspectImpact && <div className="delivery-overview-actions">
          <a ref={impactLauncherRef} className="delivery-cut-link" href="#delivery-variant-impact"
            onClick={onInspectImpact}>{impactBasis === "parent" ? "Compare with parent profile" : "Review draft changes"}</a>
        </div>}
      </div>
      {previewHost === undefined && (!open || !canCompare) && preview}
    </section>
    {canCompare && <details className="delivery-framing-comparison detail-disclosure" open={open}
      onToggle={event => setOpen(event.currentTarget.open)}>
      <summary><ChevronRight size={14} aria-hidden="true" /><PanelsLeftRight size={15} aria-hidden="true" /> Compare output framing</summary>
      {open && (canvasScene
        ? <FramingStudy key={JSON.stringify([project.id, project.generation, project.active_branch, canvasScene.id])}
          {...props} scene={canvasScene} images={images} previewHost={previewHost}/>
        : <p className="production-help">Select a Canvas scene to compare its framing.</p>)}
    </details>}
  </div>;
}

function FramingStudy({ project, scene, active, playhead, onOpenCanvas, resume, images, previewHost }: Props & {
  scene: Scene;
  previewHost?: HTMLElement | null;
  images: ReturnType<typeof useSceneCaptureSourceImages>;
}) {
  const limit = lastFramingTime(seconds(scene.duration));
  const [sceneTime, setSceneTime] = useState(() => resume?.selection.sceneTime ?? scenePreviewTime(scene, playhead));
  const [comparisonId, setComparisonId] = useState(() => resume?.selection.comparisonProfileId ?? "");
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (!resume || previewHost === null) return;
    const frame = requestAnimationFrame(() => {
      if (heading.current && revealDeliverySection(heading.current)) resume.onResumed();
    });
    return () => cancelAnimationFrame(frame);
  }, [previewHost, resume]);
  const time = Math.min(sceneTime, limit);
  const alternatives = project.deliverables.filter(profile => profile.id !== active.id);
  const comparison = alternatives.find(profile => profile.id === comparisonId)
    ?? alternatives.find(profile => profile.id === active.parent_profile_id)
    ?? alternatives.find(profile => profile.width !== active.width || profile.height !== active.height)
    ?? alternatives[0];
  if (!comparison) return null;

  return <section className="delivery-framing-study" aria-labelledby={headingId}>
    <header className="framing-context">
      <h3 id={headingId} ref={heading} tabIndex={-1}>Saved framing comparison</h3>
      <span>Editorial previews of {scene.name} at the same moment.</span>
    </header>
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
      <Button size="compact" className="button compact" onClick={images.retry}>Retry original captures</Button>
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
    <Button className="button framing-open-canvas" onClick={() => onOpenCanvas({
      sceneId: scene.id, sceneTime: time, profileId: active.id, comparisonProfileId: comparison.id,
    })}>Open in Canvas</Button>
  </section>;
}
