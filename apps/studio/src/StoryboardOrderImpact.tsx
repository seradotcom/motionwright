import { useId } from "react";
import { deliveryCutPredecessor } from "./boundaryAppearanceReview";
import type { Project } from "./types";

type SceneOrder = readonly { id: string }[];

export interface SceneOrderChange {
  sceneId: string;
  before: string | null;
  after: string | null;
}

function precedingScenes(scenes: SceneOrder): Map<string, string | null> {
  return new Map(scenes.map((scene, index) => [scene.id, scenes[index - 1]?.id ?? null]));
}

export function sceneOrderChanges(before: SceneOrder, after: SceneOrder): SceneOrderChange[] {
  const previous = precedingScenes(before);
  const current = precedingScenes(after);
  const changes: SceneOrderChange[] = [];
  for (const [sceneId, afterId] of current) {
    const beforeId = previous.get(sceneId);
    if (beforeId !== undefined && beforeId !== afterId) changes.push({ sceneId, before: beforeId, after: afterId });
  }
  return changes;
}

export function StoryboardOrderImpact({ project, changes }: { project: Project; changes: readonly SceneOrderChange[] }) {
  const headingId = useId();
  const scenesById = new Map(project.scenes.map(scene => [scene.id, scene]));
  const profilesById = new Map(project.deliverables.map(profile => [profile.id, profile]));
  const conflicts = (project.production_design?.scene_boundaries ?? []).flatMap(boundary => {
    const { input, definition } = boundary;
    if (definition.kind !== "explicit" || input.kind !== "predecessor" || !input.scene_id || !input.boundary_id
        || input.scene_id === boundary.scene_id || !scenesById.has(boundary.scene_id)) return [];
    const profile = profilesById.get(definition.source.deliverable_profile_id);
    const before = profile ? deliveryCutPredecessor(project, profile, boundary.scene_id) : undefined;
    if (profile && (before === undefined || before === input.scene_id)) return [];
    return [{
      id: boundary.id,
      profile: profile?.name ?? "Unavailable profile",
      before,
      previous: input.scene_id,
      scene: boundary.scene_id,
      appearances: input.appearances,
    }];
  });
  if (!changes.length && !conflicts.length) return null;
  const name = (id: string | null) => id === null ? "Start of storyboard" : scenesById.get(id)?.name ?? "Unavailable scene";
  const objectName = (sceneId: string, nodeId: string) =>
    scenesById.get(sceneId)?.nodes.find(node => node.id === nodeId)?.name ?? nodeId;

  return <section className="story-scene-details storyboard-order-impact" aria-labelledby={headingId}>
    <h3 id={headingId}>Scene order impact</h3>
    {changes.length > 0 && <div>
      <h4>Changed incoming transitions</h4>
      <ul>{changes.map(({ sceneId, before, after }) =>
        <li key={sceneId}><strong>{name(sceneId)}</strong> · {name(before)} → {name(after)}</li>)}</ul>
    </div>}
    {conflicts.length > 0 && <div>
      <h4>Continuity needs review</h4>
      <ul>{conflicts.map(({ id, profile, before, previous, scene, appearances }) => <li key={id}>
        <strong>{name(scene)} · {profile}</strong>
        <p>Declared source: {name(previous)}. {before === undefined ? "Saved delivery cut is unavailable."
          : "Preceding scene in saved cut: " + (before === null ? "Start of delivery cut" : name(before)) + "."}</p>
        {appearances.map(({ predecessor_node_id, successor_node_id }) =>
          <p key={predecessor_node_id + ":" + successor_node_id}>
            {objectName(previous, predecessor_node_id)} → {objectName(scene, successor_node_id)}
          </p>)}
      </li>)}</ul>
    </div>}
  </section>;
}
