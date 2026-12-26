import { invoke } from "@tauri-apps/api/core";
import { useEffect, useSyncExternalStore } from "react";
import { bridgeAvailable } from "../agent/agentBridgeApi";

export type SceneEnginePhase = "unavailable" | "missing" | "working" | "paused" | "failed" | "ready";
/** What records the scenes. The app brings it by itself after a small install. */
export interface SceneEngine {
  phase: SceneEnginePhase;
  stage: "downloading" | "preparing" | null;
  done: number;
  total: number;
  problem: string | null;
  /** The window is still the small one of the first opening. */
  first?: boolean;
}

const NONE: SceneEngine = { phase: "unavailable", stage: null, done: 0, total: 0, problem: null };
const POLL_MS = 500;

let known: SceneEngine | null = null;
let timer: number | undefined;
let asking: Promise<void> | null = null;
const listeners = new Set<() => void>();
const pace: { at: number; done: number }[] = [];

function learn(next: SceneEngine) {
  if (next.stage !== known?.stage || next.phase !== "working") pace.length = 0;
  if (next.phase === "working") {
    pace.push({ at: performance.now(), done: next.done });
    if (pace.length > 40) pace.shift();
  }
  known = next;
  window.clearTimeout(timer);
  if (next.phase === "working") timer = window.setTimeout(() => void readSceneEngine(), POLL_MS);
  for (const listener of listeners) listener();
}

const ask = async (command: string) => {
  try { learn(await invoke<SceneEngine>(command)); } catch { if (!known) learn(NONE); }
};
/** Readers that ask at the same time share one answer. */
export const readSceneEngine = () => !bridgeAvailable() ? Promise.resolve(learn(NONE))
  : asking ??= ask("read_scene_engine").finally(() => { asking = null; });
/** Starts the download, or goes on from where it was. */
export const prepareSceneEngine = () => ask("prepare_scene_engine");
export const pauseSceneEngine = () => invoke("pause_scene_engine").then(readSceneEngine, () => undefined);

/** The first window has no title bar, so the page does its work. Entering gives the Studio its own. */
export const firstWindow = (act: "enter" | "move" | "minimize" | "close") => invoke("first_window", { act }).then(() => {}, () => {});

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
/** Null until the desktop app answers. */
export function useSceneEngine(): SceneEngine | null {
  useEffect(() => { if (!known) void readSceneEngine(); }, []);
  return useSyncExternalStore(subscribe, () => known);
}

/** Downloading is most of the wait, so putting files in place counts for the last tenth. */
export function sceneEngineProgress(engine: SceneEngine): number {
  if (engine.phase === "ready") return 1;
  const part = engine.total ? Math.min(1, engine.done / engine.total) : 0;
  return engine.stage === "preparing" ? 0.9 + part * 0.1 : part * 0.9;
}

const megabytes = (bytes: number) => Math.round(bytes / 1_000_000).toLocaleString("en-US");

export function timeLeft(samples: readonly { at: number; done: number }[], total: number): string | null {
  const [first, last] = [samples[0], samples.at(-1)];
  if (!first || !last || last.at - first.at < 3000 || last.done <= first.done) return null;
  const seconds = (total - last.done) / ((last.done - first.done) / (last.at - first.at)) / 1000;
  if (seconds < 50) return "Less than a minute left";
  const minutes = Math.round(seconds / 60);
  return minutes > 90 ? null : "About " + minutes + (minutes === 1 ? " minute left" : " minutes left");
}

export function sceneEngineStatus(engine: SceneEngine): string {
  if (engine.phase === "paused") return "Paused. It continues from where it stopped.";
  if (engine.phase === "ready") return "Ready";
  if (engine.stage === "preparing" || (engine.total && engine.done >= engine.total)) return "Putting it in place";
  if (!engine.total) return "Starting the download";
  const left = timeLeft(pace, engine.total);
  return megabytes(engine.done) + " of " + megabytes(engine.total) + " MB" + (left ? ". " + left : "");
}
