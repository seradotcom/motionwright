import SceneCompositionStudy from "./SceneCompositionStudy";
import { sampleProgramCaption } from "./programCaption";
import "./program-caption.css";
import { canvasBackground, inheritedTextInk } from "./canvasInheritedInk";
import { deliveryTextSourceConflict } from "./deliveryTextSources";
import { scenePreviewClock } from "./timelineNavigation";
import type { DeliverableProfile, Project, RationalTime, Scene } from "./types";

/** This is a bounded source-Canvas representation, never a substitute for
 * the separately verified native PNG or AV review stages. */
export function hasEditableProgramDesign(scene: Scene | null): boolean {
  return scene !== null && scene.renderer === "motion-canvas"
    && scene.nodes.some(node => ["text", "shape", "rectangle", "circle"].includes(node.kind));
}

/** The same cut inclusion rule as Film: an empty scene list means the
 * complete saved sequence; a nonempty list is an explicit output subset.
 * Source editorial inspection is still allowed for excluded scenes. */
export function programSceneCutScope(
  scene: Scene, profile: DeliverableProfile | null,
): "unselected" | "full" | "included" | "excluded" {
  if (!profile) return "unselected";
  if (profile.included_scene_ids.length === 0) return "full";
  return profile.included_scene_ids.includes(scene.id) ? "included" : "excluded";
}

export default function ProgramDesignStudy({
  project, scene, playhead, exactPlayhead = null, profile,
}: {
  project: Project; scene: Scene; playhead: number; exactPlayhead?: RationalTime | null;
  profile: DeliverableProfile | null;
}) {
  const surface = canvasBackground(project.visual_language.palette);
  const ink = inheritedTextInk(project.visual_language.palette);
  const cutScope = programSceneCutScope(scene, profile);
  const clock = scenePreviewClock(scene, playhead, exactPlayhead);
  const time = clock.value;
  const caption = sampleProgramCaption(project, scene, playhead, profile, exactPlayhead);
  const sourceConflict = profile && cutScope!=="excluded" ? deliveryTextSourceConflict(project,profile,scene) : null;
  return <div className="program-design-study" aria-label="Saved Canvas editorial design monitor"
    data-source-revision={project.revision} data-selected-profile-id={profile?.id ?? ""}
    data-output-cut-scope={cutScope}>
    {clock.issue && <p className="production-error" role="status">{clock.issue} Source preview is approximate.</p>}
    {sourceConflict ? <p className="production-error" role="alert">Delivery source layout unavailable: {sourceConflict}</p>
      : <SceneCompositionStudy scene={scene} frameRate={profile?.frame_rate} cameraReframes={project.production_design?.camera_reframes} time={time} exactTime={clock.at}
        background={surface} ink={ink} textOverrides={cutScope === "excluded" ? undefined : profile?.text_overrides}
        textRunOverrides={cutScope === "excluded" ? undefined : profile?.text_run_overrides}
        label="Program Canvas editorial study: not native output"/>}
    {caption && <div className="program-caption-study" aria-label="Program caption source study" data-source-revision={project.revision}
      data-caption-id={caption.cue?.id ?? ""} data-caption-voice-id={caption.cue?.voice_track_id ?? ""}>
      <small>Caption source · {profile?.burn_in_captions ? "burn-in" : "sidecar"} · shared playhead</small>
      {caption.issue ? <p role="status">{caption.issue}</p> : caption.cue ? <p className="program-caption-text">
        {caption.runs.map((run, index) => run.emphasis ? <strong key={index}>{run.text}</strong> : <span key={index}>{run.text}</span>)}
      </p> : <p className="program-caption-empty">No cue at this source time.</p>}
      {caption.cue && <small>Source style · final font layout and placement follow the native preview</small>}
    </div>}
    <p className="program-design-disclosure">
      DESIGN_PREVIEW · EDITORIAL SOURCE CANVAS · {profile ? profile.name : "No selected output profile"}
      {project.production_design?.capture_boards?.some(board=>board.scene_id===scene.id)&&
        <strong role="status">{" "}Source board geometry only. Review the bound original PNGs in Native output.</strong>}
      {cutScope === "excluded" &&
        <strong role="status"> · SCENE EXCLUDED FROM SELECTED OUTPUT CUT ·
          This editable source scene will not be exported in this profile.</strong>}
      {cutScope === "included" && " · Scene included in selected cut"}
      {cutScope === "full" && " · Complete saved sequence"}
      {" · "}Saved scene camera sampled at {time.toFixed(3)} s. Native frames, crop, fonts and final AV require separate verification.
    </p>
  </div>;
}
