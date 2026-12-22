import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { FreeSceneAdjustment, FreeSceneTarget } from "./freeScene";
import SceneFrame, { neverAnswered, openAnyway } from "./SceneFrame";
import type { LostAdjustment, SceneBox, ScenePage, SceneProblem } from "./scenePreview";
import type { ScenePort } from "./sceneSession";
import { Button } from "../ui";
import "./free-scene.css";

type OpenPage = ScenePage & { url: string };
const canShow = (page: ScenePage | null | undefined): page is OpenPage => Boolean(page?.url);

/** A scene and what to know about its code. */
export interface StageScene { page: ScenePage; codeVersion: string; adjustments: readonly FreeSceneAdjustment[] }

/**
 * Plays scenes. The next one is loaded behind the current one, and a changed
 * scene replaces its picture only when the new one is drawn, so nothing blinks.
 */
export default function SceneStage({ scene, next, time, playing, target = null, onPort, onState, onBox, children }: {
  scene: StageScene | null;
  next?: StageScene | null;
  time: number;
  playing: boolean;
  target?: FreeSceneTarget | null;
  /** The page on screen, once it can answer. */
  onPort?: (port: ScenePort | null, sceneId: string | null) => void;
  onState?: (state: { problems: readonly SceneProblem[]; lost: readonly LostAdjustment[] }) => void;
  onBox?: (box: SceneBox | null) => void;
  /** Drawn over the picture, in its size on screen. */
  children?: (stage: { scale: number; width: number; height: number }) => ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const read = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const drawn = useRef(new Map<string, { port: ScenePort; problems: SceneProblem[]; lost: LostAdjustment[] }>());
  const lostBefore = useRef(new Map<string, LostAdjustment[]>());
  const failures = useRef(new Map<string, string>());
  const [, redraw] = useState(0);
  const again = () => redraw(value => value + 1);
  const [shown, setShown] = useState<OpenPage | null>(null);
  const order = useRef<{ page: OpenPage; codeVersion: string }[]>([]);

  const page = scene?.page ?? null;
  const url = page?.url ?? null;
  const held = page && neverAnswered(scene!.codeVersion) ? scene!.codeVersion : null;
  const wanted = [scene, next].filter((item): item is StageScene & { page: OpenPage } =>
    canShow(item?.page) && !neverAnswered(item!.codeVersion));
  const keep = shown && page && shown.scene_id === page.scene_id && !held ? shown : null;
  // Moving a frame in the document loads it again, so new ones only go last.
  order.current = [
    ...order.current.filter(entry => entry.page.url === keep?.url || wanted.some(item => item.page.url === entry.page.url)),
    ...wanted.filter(item => !order.current.some(entry => entry.page.url === item.page.url))
      .map(item => ({ page: item.page, codeVersion: item.codeVersion })),
  ];
  for (const known of [drawn.current, failures.current, lostBefore.current]) for (const address of [...known.keys()]) {
    if (!order.current.some(entry => entry.page.url === address)) known.delete(address);
  }
  const current = url && drawn.current.has(url) ? url : keep && drawn.current.has(keep.url) ? keep.url : null;
  const visible = order.current.find(entry => entry.page.url === current)?.page ?? null;

  useEffect(() => { if (canShow(page) && current === page.url) setShown(page); }, [page, current]);
  const tell = useRef({ onPort, onState });
  tell.current = { onPort, onState };
  const sceneId = page?.scene_id ?? null;
  useEffect(() => {
    tell.current.onPort?.(current ? drawn.current.get(current)?.port ?? null : null, sceneId);
  }, [current, sceneId]);
  const reportState = (address: string) => {
    const state = drawn.current.get(address);
    if (state && address === latest.current) tell.current.onState?.({ problems: state.problems, lost: state.lost });
  };
  const latest = useRef(current);
  latest.current = current;
  useEffect(() => { if (current) reportState(current); }, [current]);

  const reference = visible ?? page ?? next?.page ?? null;
  const scale = reference && size.width ? Math.min(size.width / reference.width, size.height / reference.height) : 0;
  const picture = reference ? { width: reference.width * scale, height: reference.height * scale } : { width: 0, height: 0 };
  const failure = url ? failures.current.get(url) : undefined;
  const problem = page?.problem ?? failure ?? null;
  useEffect(() => {
    if (problem) tell.current.onState?.({ problems: [{ kind: "failed", detail: problem }], lost: [] });
  }, [problem]);

  return <div className="scene-stage" ref={host}>
    <div className="scene-picture" style={{ inlineSize: picture.width, blockSize: picture.height }}>
      {scale > 0 && order.current.map(({ page: item, codeVersion }) => {
        const isScene = item.scene_id === page?.scene_id;
        const source = isScene ? scene! : next ?? scene!;
        return <SceneFrame key={item.url} page={item} openKey={codeVersion} scale={scale} shown={item.url === current}
          time={isScene ? time : 0} playing={isScene && playing} adjustments={source.adjustments}
          target={item.url === current ? target : null}
          events={{
            onReady(port, problems) {
              drawn.current.set(item.url, { port, problems, lost: lostBefore.current.get(item.url) ?? [] });
              lostBefore.current.delete(item.url);
              again();
            },
            onFailed(detail) { failures.current.set(item.url, detail); again(); },
            onProblem(found) {
              const state = drawn.current.get(item.url);
              if (state) { state.problems = [...state.problems, found]; reportState(item.url); }
            },
            onAdjusted(lost) {
              const state = drawn.current.get(item.url);
              if (state) { state.lost = lost; reportState(item.url); } else lostBefore.current.set(item.url, lost);
            },
            onBox(box) { if (item.url === latest.current) onBox?.(box); },
          }} />;
      })}
      {visible && children?.({ scale, ...picture })}
    </div>
    {!visible && (held ? <div className="scene-note" role="alert">
      <strong>This scene stopped answering last time</strong>
      <span>Correct its code first, or open it anyway.</span>
      <Button size="compact" onClick={() => { openAnyway(held); again(); }}>Open it anyway</Button>
    </div> : problem ? <div className="scene-note" role="alert">
      <strong>This scene cannot be shown</strong>
      <span>{problem}</span>
    </div> : page && <div className="scene-note scene-loading" role="status"><span>Opening the scene</span></div>)}
  </div>;
}
