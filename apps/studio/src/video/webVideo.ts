import { invoke } from "@tauri-apps/api/core";
import type { Project } from "../types";
import { exportVerifiedNativeMaster, issueRenderGrant } from "../api";

export type WebVideoPhase = "working" | "stopping" | "ready" | "failed" | "stopped";
export interface WebVideoClip {
  scene_id: string;
  state: "waiting" | "recording" | "ready";
  done: number;
  total: number;
}
export interface WebVideoProblem {
  scene_id: string | null;
  code: string;
  detail: string;
}
export interface FinishedWebVideo {
  export_token: string | null;
  current: boolean;
  bytes: number;
  width: number;
  height: number;
  frames: number;
  fps_num: number;
  fps_den: number;
  has_sound: boolean;
}
/** The last video of a project in this session, as the desktop app reports it. */
export interface WebVideo {
  request_id: string;
  deliverable_id: string;
  revision: number;
  phase: WebVideoPhase;
  clips: WebVideoClip[];
  joined: number;
  total: number;
  problem: WebVideoProblem | null;
  video: FinishedWebVideo | null;
}

export const isWebVideoActive = (video: WebVideo | null) => video?.phase === "working" || video?.phase === "stopping";

/** Recording is most of the work, so joining counts for the last tenth. */
export function webVideoProgress(video: WebVideo): number {
  const total = video.clips.reduce((sum, clip) => sum + clip.total, 0);
  if (video.phase === "ready") return 1;
  if (!total) return 0;
  const recorded = video.clips.reduce((sum, clip) => sum + Math.min(clip.done, clip.total), 0) / total;
  return recorded * 0.9 + (video.total ? Math.min(1, video.joined / video.total) : 0) * 0.1;
}

export function webVideoStatus(video: WebVideo): string {
  if (video.phase === "stopping") return "Stopping";
  if (video.phase === "stopped") return "Stopped. The finished scenes are kept for the next time.";
  const waiting = video.clips.filter(clip => clip.state !== "ready").length;
  if (!waiting) return "Joining the scenes and the sound";
  const ready = video.clips.length - waiting;
  return ready ? ready + " of " + video.clips.length + " scenes ready" : "Recording the scenes";
}

export function webVideoDuration(video: FinishedWebVideo): string {
  const seconds = Math.round(video.frames * video.fps_den / video.fps_num);
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60;
  const two = (value: number) => String(value).padStart(2, "0");
  return hours ? hours + ":" + two(minutes) + ":" + two(seconds % 60) : minutes + ":" + two(seconds % 60);
}

export function webVideoSize(bytes: number): string {
  if (bytes >= 1e9) return (bytes / 1e9).toFixed(1) + " GB";
  return bytes >= 1e6 ? (bytes / 1e6).toFixed(1) + " MB" : Math.max(1, Math.round(bytes / 1e3)) + " KB";
}

export function webVideoProblemText(problem: WebVideoProblem, sceneName: string | null): { title: string; advice: string } {
  const scene = sceneName ? "“" + sceneName + "”" : "One scene";
  switch (problem.code) {
    case "engine_missing":
      return { title: "This computer does not have the video engine yet", advice: "Install it in Integrations, then make the video again." };
    case "engine_unavailable":
      return { title: "The video engine is not answering", advice: "Check it in Integrations and make the video again. The finished scenes are kept." };
    case "not_prepared":
      return { title: "The scenes could not be prepared", advice: "Correct what is below and make the video again." };
    case "scene_did_not_render":
      return { title: scene + " could not be recorded", advice: "Correct the scene and make the video again. The other scenes are kept." };
    case "sound_unreadable":
    case "sound_not_measured":
      return { title: "The sound could not be read", advice: "Replace the audio file in Audio and make the video again." };
    case "stopped":
      return { title: sceneName ? scene + " stopped several times" : "The video stopped several times", advice: "Close other heavy apps and make the video again. It continues where it stopped." };
    default:
      return { title: sceneName ? scene + " could not be recorded" : "The video could not be finished", advice: "Make the video again. The finished scenes are kept." };
  }
}

export const readWebVideo = (projectId: string) => invoke<WebVideo | null>("read_web_video", { projectId });

export async function startWebVideo(project: Project, deliverableId: string): Promise<WebVideo> {
  const requestId = crypto.randomUUID();
  const grant = await issueRenderGrant(project, "web-video:" + deliverableId + ":" + requestId);
  return invoke<WebVideo>("start_web_video", {
    request: {
      project_id: project.id,
      generation: project.generation,
      revision: project.revision,
      deliverable_id: deliverableId,
      request_id: requestId,
      effect_grant: grant.token,
    },
  });
}

export const stopWebVideo = (projectId: string, requestId: string) =>
  invoke<WebVideo>("stop_web_video", { projectId, requestId });

/** Asks where to save and copies the video there. Returns null when nothing was chosen. */
export async function saveWebVideo(project: Project, exportToken: string): Promise<string | null> {
  const destination = await invoke<string | null>("choose_video_destination", { name: project.title });
  if (!destination) return null;
  return (await exportVerifiedNativeMaster(project, exportToken, destination)).destination;
}
