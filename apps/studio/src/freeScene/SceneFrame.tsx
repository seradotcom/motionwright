import { useEffect, useRef } from "react";
import type { FreeSceneAdjustment, FreeSceneTarget } from "./freeScene";
import { readSceneMessage, type LostAdjustment, type SceneBox, type SceneItem, type ScenePage, type SceneProblem,
  type SceneRequest, type SceneSubject } from "./scenePreview";
import type { ScenePort } from "./sceneSession";

/* A page that never answers can take the window with it, because some systems
 * draw both together. The scenes being opened are written down until they
 * answer, so the next start does not open them again by itself. */
const openingKey = "motionwright.scenes-opening/1";
const readOpening = (): string[] => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(openingKey) ?? "[]");
    return Array.isArray(value) ? value.filter(item => typeof item === "string") : [];
  } catch { return []; }
};
const writeOpening = (keys: string[]) => {
  try {
    if (keys.length) localStorage.setItem(openingKey, JSON.stringify(keys)); else localStorage.removeItem(openingKey);
  } catch { /* without storage there is only no warning */ }
};
const unanswered = new Set(readOpening());
writeOpening([]);
export const neverAnswered = (key: string) => unanswered.has(key);
export const openAnyway = (key: string) => { unanswered.delete(key); };

export interface SceneFrameEvents {
  /** The first picture is drawn. */
  onReady(port: ScenePort, problems: SceneProblem[]): void;
  onFailed(detail: string): void;
  onProblem(problem: SceneProblem): void;
  onAdjusted(lost: LostAdjustment[]): void;
  /** Where the selected element is in this frame. */
  onBox(box: SceneBox | null): void;
}

/** One scene in a frame without an origin: it can draw, and nothing else. */
export default function SceneFrame({ page, openKey, time, playing, adjustments, target, scale, shown, events }: {
  page: ScenePage & { url: string };
  openKey: string;
  time: number;
  playing: boolean;
  adjustments: readonly FreeSceneAdjustment[];
  target: FreeSceneTarget | null;
  scale: number;
  shown: boolean;
  events: SceneFrameEvents;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const latest = useRef({ time, playing, adjustments, target, events });
  latest.current = { time, playing, adjustments, target, events };
  const answering = useRef(false);
  const send = useRef((request: SceneRequest) => {
    frame.current?.contentWindow?.postMessage({ motionwright: "studio", ...request }, "*");
  }).current;

  useEffect(() => {
    let next = 0, drawn = false, problems: SceneProblem[] = [];
    const waiting = new Map<number, (item: SceneSubject | null, items: SceneItem[]) => void>();
    const ask = <T,>(make: (id: number) => SceneRequest, read: (item: SceneSubject | null, items: SceneItem[]) => T) =>
      new Promise<T>(resolve => {
        const id = ++next;
        waiting.set(id, (item, items) => resolve(read(item, items)));
        send(make(id));
      });
    const port: ScenePort = {
      point: (x, y) => ask(id => ({ type: "point", id, x, y }), item => item),
      describe: subject => ask(id => ({ type: "describe", id, target: subject }), item => item),
      layers: () => ask(id => ({ type: "layers", id }), (_, items) => items),
    };
    const settle = () => writeOpening(readOpening().filter(key => key !== openKey));
    const listen = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const message = readSceneMessage(event.data);
      if (!message) return;
      const { events: tell, ...now } = latest.current;
      switch (message.type) {
        case "ready":
          answering.current = true;
          problems = message.problems;
          send({ type: "adjust", id: 0, adjustments: now.adjustments });
          send({ type: "select", target: now.target });
          send({ type: "clock", time: now.time, playing: now.playing });
          break;
        case "failed": settle(); tell.onFailed(message.detail); break;
        case "problem": tell.onProblem(message.problem); break;
        case "adjusted": tell.onAdjusted(message.lost); break;
        case "frame":
          if (answering.current && !drawn) { drawn = true; settle(); tell.onReady(port, problems); }
          tell.onBox(message.box);
          break;
        case "answer":
          waiting.get(message.id)?.(message.item, message.items);
          waiting.delete(message.id);
      }
    };
    window.addEventListener("message", listen);
    writeOpening([...new Set([...readOpening(), openKey])]);
    return () => {
      window.removeEventListener("message", listen);
      answering.current = false;
      waiting.forEach(answer => answer(null, []));
      settle();
    };
    // One frame is one page: another address mounts another frame.
  }, [openKey, send]);

  useEffect(() => { if (answering.current) send({ type: "clock", time, playing }); }, [time, playing, send]);
  useEffect(() => { if (answering.current) send({ type: "select", target }); }, [target, send]);
  useEffect(() => { if (answering.current) send({ type: "adjust", id: 0, adjustments }); }, [adjustments, send]);

  return <iframe ref={frame} className="scene-frame" title={page.name} src={page.url} sandbox="allow-scripts" allow=""
    referrerPolicy="no-referrer" tabIndex={-1} width={page.width} height={page.height} data-shown={shown || undefined}
    aria-hidden={!shown || undefined} style={{ transform: "scale(" + scale + ")" }} />;
}
