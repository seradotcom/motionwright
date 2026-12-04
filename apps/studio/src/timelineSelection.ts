import { parseBeatTime } from "./sceneBeatTiming";
import { seconds, type Project, type RationalTime } from "./types";
import type { TimelineView } from "./timelineNavigation";

export type TimelineBeatTimingTarget = { operation: "trim" } | { operation: "move"; start?: RationalTime };
export type TimelineTranscriptTimingTarget = { operation: "move" | "trim"; start?: RationalTime; revision: number };
export type TimelineSoundMoveTarget = { start?: RationalTime; revision: number };
export type TimelineObjectTimingTarget = { operation: "move" | "fit"; start?: RationalTime; revision: number };
export type TimelineClipTimingTarget =
  | { kind: "beat"; target: TimelineBeatTimingTarget }
  | { kind: "transcript"; target: TimelineTranscriptTimingTarget }
  | { kind: "sfx"; target: TimelineSoundMoveTarget }
  | { kind: "object"; target: TimelineObjectTimingTarget };

export interface TimelineEditorRequest {
  nonce: number;
  scope: string;
  selection: TimelineSelection;
  sceneId: string | null;
  beatTiming?: TimelineBeatTimingTarget;
  transcriptTiming?: TimelineTranscriptTimingTarget;
  soundMove?: TimelineSoundMoveTarget;
  objectTiming?: TimelineObjectTimingTarget;
}

export interface TimelineViewPosition {
  selection: TimelineSelection | null;
  playhead: number;
  exactTime: RationalTime | null;
  view: TimelineView;
  scrollTop: number;
  pointList?: boolean;
}

export interface TimelineReturnPosition extends TimelineViewPosition {
  selection: TimelineSelection;
}

export type TimelineResumePosition = TimelineReturnPosition | (TimelineViewPosition & { focus: "clock" });

export type TimelineSelection = {
  kind: "transcript" | "beat" | "cue" | "marker" | "object" | "camera" | "music" | "sfx" | "review";
  id: string;
  sceneId?: string;
};

/** The Timeline owns its view selection within this source, across revisions. */
export function timelineSelectionScope(project: Pick<Project, "id" | "generation" | "active_branch">): string {
  return JSON.stringify([project.id, project.generation, project.active_branch]);
}

export const timelineSelectionStorageKey = (scope: string) => "motionwright.timeline-selection.v1:" + scope;

export function readSavedTimelineTime(time: RationalTime | null | undefined): RationalTime | null {
  if (typeof time?.num !== "string" || typeof time.den !== "string") return null;
  try { return parseBeatTime(time.num + "/" + time.den); }
  catch { return null; }
}

export interface SavedTimelineSelection { target: TimelineSelection; exactTime: RationalTime | null }

export function readSavedTimelineSelection(raw: string | null, project: Project, playhead: number): SavedTimelineSelection | null {
  if (!raw) return null;
  const saved: Partial<SavedTimelineSelection> | null = JSON.parse(raw);
  if (typeof saved?.target?.kind !== "string" || typeof saved.target.id !== "string") return null;
  const at = readSavedTimelineTime(saved.exactTime);
  const { kind, id, sceneId } = saved.target;
  const resolved = resolveTimelineSelection(project, { kind, id, sceneId }, at ? seconds(at) : playhead);
  if (!resolved) return null;
  const target = kind === "music" ? { kind, id, sceneId: resolved.sceneId } : { kind, id };
  return { target, exactTime: at && seconds(at) === playhead ? at : null };
}

/** Resolve current copy and existence without retaining a second resource snapshot. */
export function resolveTimelineSelection(
  project: Project,
  selection: TimelineSelection | null,
  legacyMusicTime = 0,
): (TimelineSelection & { label: string }) | null {
  if (!selection) return null;
  switch (selection.kind) {
    case "transcript": {
      const segment = project.audio.transcript.find(item => item.id === selection.id);
      return segment ? { ...selection, label: segment.text } : null;
    }
    case "beat": {
      for (const scene of project.scenes) {
        const beat = scene.beats.find(item => item.id === selection.id);
        if (beat) return { ...selection, label: beat.label };
      }
      return null;
    }
    case "cue": {
      const cue = project.audio.cues.find(item => item.id === selection.id);
      return cue ? { ...selection, label: cue.label } : null;
    }
    case "marker": {
      const marker = project.markers.find(item => item.id === selection.id);
      return marker ? { ...selection, label: marker.label } : null;
    }
    case "object": {
      const node = project.scenes.flatMap(scene=>scene.nodes).find(item=>item.id===selection.id);
      return node ? {...selection,label:node.name} : null;
    }
    case "camera": {
      const camera=project.production_design?.camera_reframes?.find(item=>item.id===selection.id);
      const scene=project.scenes.find(item=>item.id===camera?.scene_id);
      return camera && scene ? {...selection,label:scene.name+" camera"} : null;
    }
    case "music": {
      const profile = project.deliverables.find(item => item.id === selection.id);
      const asset = project.assets.find(item => item.id === project.production_design?.delivery_recipes?.[selection.id]?.original_mix?.music_asset_id);
      if (!profile || !asset) return null;
      const included = new Set(profile.included_scene_ids);
      const scenes = included.size ? project.scenes.filter(scene => included.has(scene.id)) : project.scenes;
      const scene = selection.sceneId === undefined
        ? scenes.find(scene => seconds(scene.start) === legacyMusicTime) ?? scenes.find(scene => {
          const start = seconds(scene.start);
          return start <= legacyMusicTime && legacyMusicTime < start + seconds(scene.duration);
        }) ?? scenes[0]
        : scenes.find(scene => scene.id === selection.sceneId);
      return scene ? { ...selection, sceneId: scene.id, label: asset.name } : null;
    }
    case "sfx": {
      const cue=project.audio.sfx_cues?.find(item=>item.id===selection.id);
      return cue ? {...selection,label:cue.event.replaceAll("_"," ")} : null;
    }
    case "review": {
      const review=project.reviews.find(item=>item.id===selection.id && item.anchor.branch_id===project.active_branch);
      return review ? {...selection,label:review.body} : null;
    }
    default:
      return null;
  }
}
