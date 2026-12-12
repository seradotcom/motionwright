import { useEffect, useState } from "react";
import type { DeliverableProfile, Project, Scene } from "./types";
import CompositionStudy from "./CompositionStudy";
import { canvasBackground, inheritedTextInk } from "./canvasInheritedInk";
import { reflowSceneForProfile, resolvedProfileTextOverrides, sampleProfileLayout } from "./profileComposition";
import { proceduralGridDimensions, proceduralGridDimensionsForOutput } from "./proceduralField";
import type { CaptureSourceImages } from "./useCaptureSourceImages";
import { DisclosureChevron } from "./ui";

type Props = { project: Project; scene: Scene; profile: DeliverableProfile; time: number; label: string;
  imageSources?: CaptureSourceImages; compact?: boolean };
type Result = { project: Project; scene: Scene; profile: DeliverableProfile; output: Scene | null; issue: string | null };
export default function ProfileCompositionStudy({ project, scene, profile, time, label, imageSources, compact = false }: Props) {
  const [result, setResult] = useState<Result | null>(null);
  useEffect(() => {
    let active = true;
    reflowSceneForProfile(project, scene, profile).then(output => {
      if (active) setResult({ project, scene, profile, output, issue: null });
    }).catch(reason => {
      if (active) setResult({ project, scene, profile, output: null,
        issue: reason instanceof Error ? reason.message : String(reason) });
    });
    return () => { active = false; };
  }, [project, scene, profile]);
  if (!result || result.project !== project || result.scene !== scene || result.profile !== profile)
    return <p role="status">Evaluating output layout…</p>;
  if (!result.output) return <p className="production-error" role="alert" aria-label={label + " unavailable"}>{result.issue}</p>;
  try {
    const sampled = sampleProfileLayout(project, result.output, profile, time);
    const field = compact ? undefined : project.production_design?.procedural_fields?.find(value => value.scene_id === scene.id);
    const grid = field?.config.distribution === "adaptive_grid"
      ? profile.framing_strategy === "replan"
        ? proceduralGridDimensionsForOutput(field.config, profile.width, profile.height) : proceduralGridDimensions(field.config)
      : null;
    return <div aria-label={label + " source layout"} data-source-revision={project.revision} data-profile-id={profile.id}>
      {!compact && <div className="profile-study-caption">
        <strong>{profile.name}</strong>
        <span>{profile.width} × {profile.height}</span>
        <span>{profile.framing_strategy === "replan" ? "Replan" : "Crop"}</span>
        {grid && <span>{grid.columns} columns × {grid.rows} rows</span>}
      </div>}
      <div className={compact ? "framing-preview-mat" : "production-preview-mat profile-study-mat"}>
        <CompositionStudy nodes={sampled.nodes} width={profile.width} height={profile.height} time={0}
          background={canvasBackground(project.visual_language.palette)} ink={inheritedTextInk(project.visual_language.palette)}
          textOverrides={resolvedProfileTextOverrides(sampled.nodes,profile)} label={label} imageSources={imageSources}/>
      </div>
      {sampled.boundaryIssues.length > 0 && <details className="profile-study-warnings" aria-label={label + " boundary warnings"}>
        <summary><DisclosureChevron />{sampled.boundaryIssues.length} {sampled.boundaryIssues.length === 1 ? "object needs" : "objects need"} a bounds review</summary>
        <ul>{sampled.boundaryIssues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>
      </details>}
      {!compact && <p className="production-help profile-study-note">Layout at {time.toFixed(3)} s. Use Native preview to check rendered pixels.</p>}
    </div>;
  } catch (reason) {
    return <p className="production-error" role="alert" aria-label={label + " unavailable"}>{reason instanceof Error ? reason.message : String(reason)}</p>;
  }
}
