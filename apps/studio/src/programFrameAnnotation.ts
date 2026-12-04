import { exactFramePosition, formatEditorTimecode, projectFrameIndex, validEditorRate, type TimecodeMode } from "./timecode";
import { sceneAtTimelineTime } from "./timelineNavigation";
import { graphFrameTime } from "./semanticGraph";
import { parseBeatTime } from "./sceneBeatTiming";
import { seconds, type Project, type RationalTime, type Scene } from "./types";

export type FramePoint = readonly [x: number, y: number];
export type FrameAnnotationKind = "selection" | "drawing" | "comment";

export interface FrameAnnotationAnchor {
  at: RationalTime;
  rate: RationalTime;
  frame: number;
  timecode: string;
  source: {
    project_id: string;
    generation: string;
    branch_id: string;
    revision: number;
    scene_id: string;
    profile_id: string | null;
  };
}

export interface FrameAnnotation extends FrameAnnotationAnchor {
  id: string;
  kind: FrameAnnotationKind;
  points: readonly FramePoint[];
  note: string;
}

export const MAX_FRAME_ANNOTATION_POINTS = 96;

const kinds: Record<FrameAnnotationKind, string> = {
  selection: "Selection", drawing: "Drawing", comment: "Comment",
};

export function frameAnnotationLabel(annotation: FrameAnnotation) {
  return kinds[annotation.kind] + " at " + annotation.timecode;
}

export function frameAnnotationAnchor(project: Project, scene: Scene, profileId: string | null,
  playhead: number, exact: RationalTime | null | undefined, rate: RationalTime, mode: TimecodeMode): FrameAnnotationAnchor {
  const frame = exact ? Number(exactFramePosition(exact, rate).index) : projectFrameIndex(playhead, rate);
  const sample = parseBeatTime(exact ? exact.num + "/" + exact.den : Math.max(0, playhead).toFixed(9));
  const at = exactFramePosition(sample, rate).index === BigInt(frame) ? sample : graphFrameTime(frame, rate);
  return {
    at, rate, frame,
    timecode: formatEditorTimecode(playhead, rate, mode, at),
    source: {
      project_id: project.id, generation: project.generation, branch_id: project.active_branch,
      revision: project.revision, scene_id: scene.id, profile_id: profileId,
    },
  };
}

export function frameAnnotationAnchorKey(anchor: FrameAnnotationAnchor) {
  const { source, frame, rate } = anchor;
  return JSON.stringify([source.project_id, source.generation, source.branch_id, source.revision,
    source.scene_id, source.profile_id, frame, rate.num, rate.den]);
}

export function isCurrentFrameAnnotation(project: Project, annotation: FrameAnnotation) {
  const { source, frame, at, rate, kind, points } = annotation;
  if (source.project_id !== project.id || source.generation !== project.generation ||
      source.branch_id !== project.active_branch || source.revision !== project.revision ||
      (source.profile_id !== null && !project.deliverables.some(profile => profile.id === source.profile_id))) return false;
  if (!validEditorRate(rate) || !/^\d{1,20}$/.test(at.num) || !/^[1-9]\d{0,19}$/.test(at.den) ||
      !Number.isSafeInteger(frame) || frame < 0 || exactFramePosition(at, rate).index !== BigInt(frame) ||
      sceneAtTimelineTime(project, seconds(at), undefined, at)?.id !== source.scene_id) return false;
  if (!annotation.id || !Object.hasOwn(kinds, kind) || typeof annotation.note !== "string" ||
      (kind === "comment" && !annotation.note.trim()) || !Array.isArray(points)) return false;
  if (kind === "comment" ? points.length !== 1 : kind === "selection" ? points.length !== 2
      : points.length < 2 || points.length > MAX_FRAME_ANNOTATION_POINTS) return false;
  if (!points.every(point => Array.isArray(point) && point.length === 2 &&
      point.every(value => Number.isFinite(value) && value >= 0 && value <= 1))) return false;
  return kind !== "selection" || (points[0][0] !== points[1][0] && points[0][1] !== points[1][1]);
}
