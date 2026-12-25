import { useEffect, useRef } from "react";
import { drawOpening, PICTURE, type Moment } from "./openingDrawing";

const INTRO = { hold: 0.55, slide: 0.95 }, ENDING = { fill: 0.5, home: 0.75, snap: 0.4, hold: 0.55 };
const clamp = (value: number) => Math.min(1, Math.max(0, value));
const smooth = (value: number) => { const part = clamp(value); return part < 0.5 ? 4 * part ** 3 : 1 - (2 - 2 * part) ** 3 / 2; };
const mix = (from: number, to: number, part: number) => from + (to - from) * part;

/** Where everything is: `age` since the picture appeared, `ended` since the download did. */
export function momentOf({ age, ended, shown, time, moving }: { age: number; ended: number | null; shown: number; time: number; moving: number }): Moment {
  const start = smooth((age - INTRO.hold) / INTRO.slide), rest = 1 - moving;
  if (ended === null) return {
    time, day: shown, line: mix(0.5, shown, start), film: Math.min(shown * start, mix(0.5, shown, start)),
    reach: start, whole: 1 - start, gap: 0, rest: rest * start,
  };
  const fill = smooth(ended / ENDING.fill), home = smooth((ended - ENDING.fill) / ENDING.home);
  const snap = clamp((ended - ENDING.fill - ENDING.home * 0.82) / ENDING.snap);
  return {
    time, day: mix(shown, 1, fill), line: mix(mix(shown, 1, fill), 0.5, home), film: mix(shown, 1, fill),
    // The halves make room for the line and close on it.
    reach: 1 - home, whole: home > 0 ? 1 : 0, gap: 5 * Math.sin(Math.PI * snap) * (1 - snap * 0.4), rest: 0,
  };
}
const ENDING_S = ENDING.fill + ENDING.home + ENDING.snap + ENDING.hold;

export function OpeningPicture({ progress, moving, ended, onEnded }: { progress: number; moving: boolean; ended: boolean; onEnded: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const now = useRef({ progress, moving, ended, onEnded });
  const wake = useRef(() => {});
  useEffect(() => { now.current = { progress, moving, ended, onEnded }; wake.current(); });
  useEffect(() => {
    const element = canvas.current, context = element?.getContext("2d");
    if (!element || !context) { if (now.current.ended) now.current.onEnded(); return; }
    const safelight = getComputedStyle(element).getPropertyValue("--mw-safelight-1").trim();
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    // A resumed download starts from where it was.
    const at = { age: 0, ended: null as number | null, shown: now.current.progress, time: 0, moving: 1 };
    let last: number | null = null, frame = 0, told = false;
    const step = (stamp: number) => {
      frame = 0;
      const wanted = now.current, passed = last === null ? 0 : Math.min(0.1, (stamp - last) / 1000);
      last = stamp;
      if (still.matches) Object.assign(at, { age: 9, shown: wanted.progress, moving: wanted.moving ? 1 : 0 });
      at.age += passed;
      at.time += still.matches ? 0 : passed * at.moving;
      if (!wanted.ended) at.shown += (wanted.progress - at.shown) * (1 - Math.exp(-passed * 2.4));
      at.moving += (Number(wanted.moving || wanted.ended) - at.moving) * (1 - Math.exp(-passed * 5));
      if (wanted.ended && at.age > INTRO.hold + INTRO.slide) at.ended = still.matches && at.ended === null ? ENDING_S - 0.9 : (at.ended ?? 0) + passed;
      const scale = Math.min(3, window.devicePixelRatio || 1), [width, height] = [PICTURE.width * scale, PICTURE.height * scale].map(Math.round) as [number, number];
      if (element.width !== width || element.height !== height) [element.width, element.height] = [width, height];
      context.setTransform(scale, 0, 0, scale, 0, 0);
      drawOpening(context, momentOf(at), safelight);
      if (at.ended !== null && at.ended >= ENDING_S && !told) { told = true; wanted.onEnded(); }
      const quiet = !wanted.moving && !wanted.ended && at.moving < 0.005 && at.age > 2;
      if (!told && !quiet && !(still.matches && !wanted.ended)) frame = requestAnimationFrame(step);
    };
    wake.current = () => { if (!frame && !told) { last = null; frame = requestAnimationFrame(step); } };
    wake.current();
    return () => { cancelAnimationFrame(frame); wake.current = () => {}; };
  }, []);
  return <canvas ref={canvas} className="opening-picture" aria-hidden="true" />;
}
