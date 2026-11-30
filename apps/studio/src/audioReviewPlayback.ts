import { useCallback, useRef } from "react";
let owner: HTMLMediaElement | null = null;
let ownerClock: symbol | null = null;
/** One audible local reviewer per Studio document. This is media UI only. */
export function claimLocalMedia(element: HTMLMediaElement | null): void {
  if (!element) return;
  if (owner !== element) {
    owner?.pause();
    owner = element;
    ownerClock = Symbol();
  }
}
function release(element: HTMLMediaElement | null): void {
  if (!element) return;
  element.pause();
  if (owner === element) {
    owner = null;
    ownerClock = null;
  }
}
export function useLocalMediaElement<T extends HTMLMediaElement>() {
  const element = useRef<T | null>(null);
  const bind = useCallback((next: T | null) => {
    if (element.current !== next) release(element.current);
    element.current = next;
  }, []);
  return { element, bind, claim: () => claimLocalMedia(element.current), pause: () => release(element.current),
    ownsPlayback: () => element.current !== null && owner === element.current,
    clock: () => element.current !== null && owner === element.current ? ownerClock : null };
}

/** Mirror the current peer clock only while this player has no pending local action. */
export function shouldMirrorLocalMediaClock(
  source: symbol | null | undefined, element: HTMLMediaElement, mirroringSeek: boolean,
): boolean {
  return !source || (source === ownerClock && element !== owner && element.paused && (!element.seeking || mirroringSeek));
}

export function useLocalAudioElement() {
  return useLocalMediaElement<HTMLAudioElement>();
}
