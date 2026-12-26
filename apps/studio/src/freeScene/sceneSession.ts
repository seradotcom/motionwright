import { useSyncExternalStore } from "react";
import { sameTarget, type FreeSceneAdjustment, type FreeSceneTarget } from "./freeScene";
import type { LostAdjustment, SceneItem, SceneProblem, SceneSubject } from "./scenePreview";

/** What the open page answers about its own picture. */
export interface ScenePort {
  point(x: number, y: number): Promise<SceneSubject | null>;
  describe(target: FreeSceneTarget): Promise<SceneSubject | null>;
  layers(): Promise<SceneItem[]>;
}

/** What is selected in the scene on screen. The picture and the panel share it. */
export interface SceneSession {
  sceneId: string | null;
  subject: SceneSubject | null;
  /** Changes in progress, shown on the picture before they are saved. */
  draft: readonly FreeSceneAdjustment[];
  layers: readonly SceneItem[];
  /** Saved adjustments that match nothing in the code. */
  lost: readonly LostAdjustment[];
  problems: readonly SceneProblem[];
  ready: boolean;
}

const closed: SceneSession = { sceneId: null, subject: null, draft: [], layers: [], lost: [], problems: [], ready: false };
let session = closed;
let port: ScenePort | null = null;
let asked = 0;
const listeners = new Set<() => void>();

export const sceneSession = () => session;
export function updateSceneSession(patch: Partial<SceneSession>) {
  session = { ...session, ...patch };
  listeners.forEach(listener => listener());
}
export const useSceneSession = () => useSyncExternalStore(listener => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}, sceneSession);

/** A page is on screen, or none is. Another scene starts without a selection. */
export function openSceneSession(sceneId: string | null, next: ScenePort | null) {
  port = next;
  if (session.sceneId !== sceneId) {
    asked += 1;
    updateSceneSession({ ...closed, sceneId });
  } else updateSceneSession({ ready: next !== null });
}
export const scenePort = () => port;

export async function selectInScene(target: FreeSceneTarget | null) {
  const turn = ++asked, page = port;
  if (!target) { updateSceneSession({ subject: null, draft: [] }); return; }
  const subject = await page?.describe(target);
  if (turn === asked && subject) updateSceneSession({ subject, draft: sameTarget(session.subject?.target, target) ? session.draft : [] });
}
/** Reads the selection again after the picture changed under it. */
export async function refreshSceneSelection() {
  const target = session.subject?.target;
  if (!target || !port) return;
  const turn = asked, page = port, subject = await page.describe(target);
  // A page that was replaced while it answered knows nothing any more.
  if (page === port && turn === asked && sameTarget(session.subject?.target, target)) updateSceneSession({ subject: subject ?? null });
}
