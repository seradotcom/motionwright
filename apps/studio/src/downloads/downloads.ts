import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";

/** Something the app is bringing while the person works. */
export interface Download {
  id: string;
  /** What the person gets from it, such as "Make video". */
  name: string;
  state: "working" | "paused" | "failed" | "ready";
  /** From 0 to 1, or null while it is not known. */
  progress: number | null;
  /** One line on how it is going, or what went wrong. */
  status: string;
  /** What its button does now. Without one it just goes on. */
  action?: { label: string; disabled?: boolean; run: () => void };
}

const READY_MS = 6000;
let all: readonly Download[] = [];
const listeners = new Set<() => void>();
const leaving = new Map<string, number>();

function change(next: readonly Download[]) {
  all = next;
  for (const listener of listeners) listener();
}
const remove = (id: string) => {
  window.clearTimeout(leaving.get(id));
  leaving.delete(id);
  if (all.some(one => one.id === id)) change(all.filter(one => one.id !== id));
};

/** Shows a download in the one place where all of them are. It leaves a moment after it is ready. */
export function showDownload(download: Download) {
  const known = all.some(one => one.id === download.id);
  // What was already here when the app opened is not news.
  if (!known && download.state === "ready") return;
  change(known ? all.map(one => one.id === download.id ? download : one) : [...all, download]);
  window.clearTimeout(leaving.get(download.id));
  leaving.delete(download.id);
  if (download.state === "ready") leaving.set(download.id, window.setTimeout(() => remove(download.id), READY_MS));
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useDownloads = () => useSyncExternalStore(subscribe, () => all);

let rails = 0;
/** Whether a rail shows the downloads, so the corner leaves them to it. */
export const useRail = () => useSyncExternalStore(subscribe, () => rails > 0);
export function useAsRail(active: boolean) {
  useLayoutEffect(() => {
    if (!active) return;
    rails += 1; change(all);
    return () => { rails -= 1; change(all); };
  }, [active]);
}

/** The same, from a component. Nothing is shown while there is no download. */
export function useDownload(download: Download | null) {
  useEffect(() => { if (download) showDownload(download); });
}
