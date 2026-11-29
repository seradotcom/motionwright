import { inspectComponentRevision } from "./componentRevisionPreview";
import { sameValue } from "./creativeProduction";
import { reflowSceneForProfile } from "./profileComposition";
import type { HeroConfig } from "./creativeProduction";
import type { DeliverableProfile, Project, Scene } from "./types";

export interface ComponentSceneStudy { project: Project; scene: Scene; profile: DeliverableProfile }
function studyProfile(project: Project, width: number, height: number, displayProfile: DeliverableProfile | null): DeliverableProfile {
  if (displayProfile && !project.deliverables.some(value => sameValue(value, displayProfile)))
    throw new Error("The selected delivery profile does not belong to this source revision.");
  const source = displayProfile ?? project.deliverables.find(value => value.width === width && value.height === height) ?? project.deliverables[0];
  if (!source) throw new Error("Choose a saved delivery profile before inspecting a complete component scene.");
  return { ...structuredClone(source), width, height, framing_strategy: "replan" };
}

export async function buildSavedComponentSceneStudy(project: Project, scene: Scene, width: number, height: number,
  displayProfile: DeliverableProfile | null): Promise<ComponentSceneStudy> {
  const profile = studyProfile(project, width, height, displayProfile);
  return { project, scene: await reflowSceneForProfile(project, scene, profile), profile };
}

/** Full proposed source scene for the component's existing aspect study. The
 * temporary dimensions are preview parameters, never a saved delivery profile. */
export async function buildComponentSceneStudy(project: Project, sceneId: string, instanceId: string,
  config: HeroConfig, sequence: number, width: number, height: number, displayProfile: DeliverableProfile | null = null, requestedVersion?: number): Promise<ComponentSceneStudy> {
  const profile = studyProfile(project, width, height, displayProfile);
  const review = await inspectComponentRevision(project, sceneId, instanceId, config, sequence, requestedVersion);
  const proposed = structuredClone(review.source);
  const scene = proposed.scenes.find(value => value.id === sceneId)!;
  scene.nodes = structuredClone(review.after);
  proposed.production_design!.heroes = proposed.production_design!.heroes.map(value =>
    value.id === instanceId ? structuredClone(review.afterInstance) : value);
  return { project: proposed, scene: await reflowSceneForProfile(proposed, scene, profile), profile };
}
