import { projectionUuid } from "./projectMutation";
import { seconds, type CreativeReview, type Project, type Scene } from "./types";

export const canvasReviewResource = (nodeId: string) => "canvas-node:" + nodeId;
export const isCanvasReviewResource = (resource: string) => resource.startsWith("canvas-node:");

export function reviewResourceScene(project: Project, resource: string): Scene | null {
  if (resource.startsWith("scene:")) return project.scenes.find(scene => "scene:" + scene.id === resource) ?? null;
  if (!isCanvasReviewResource(resource)) return null;
  const id = resource.slice("canvas-node:".length);
  if (!projectionUuid(id)) return null;
  const scenes = project.scenes.filter(scene => scene.nodes.some(node => node.id === id));
  return scenes.length === 1 ? scenes[0] : null;
}

export function reviewAnchorClaim(project: Project, review: CreativeReview) {
  const { branch_id, resource } = review.anchor;
  if (branch_id !== project.active_branch || !resource.startsWith("claim:")) return null;
  const id = resource.slice("claim:".length);
  return projectionUuid(id) ? project.brief.claims.find(claim => claim.id === id) ?? null : null;
}

export function reviewAnchorProfile(project: Project, review: CreativeReview) {
  const { branch_id, profile_id, locale } = review.anchor;
  if (!profile_id || branch_id !== project.active_branch) return null;
  return project.deliverables.find(profile =>
    profile.id === profile_id && (locale == null || profile.language === locale)) ?? null;
}

export function reviewAnchorDestination(project: Project, review: CreativeReview) {
  const { anchor, status } = review;
  if (anchor.branch_id !== project.active_branch) return null;
  const scene = reviewResourceScene(project, anchor.resource);
  if (!scene) return null;
  const node = scene.nodes.find(candidate => canvasReviewResource(candidate.id) === anchor.resource);
  const start = seconds(scene.start);
  const time = status !== "needs_recheck" && anchor.start ? seconds(anchor.start) : start;
  return {
    scene,
    node,
    time: time >= start && time < start + seconds(scene.duration) ? time : start,
  };
}
