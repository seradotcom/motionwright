import { Folder, Play, Square } from "./studioIcons";
import { useEffect, useMemo, useRef, useState } from "react";
import SceneCompositionStudy from "./SceneCompositionStudy";
import { canvasBackground, inheritedTextInk } from "./canvasInheritedInk";
import { keyframeFitsSceneDuration, motionProperties } from "./canvasMotion";
import { CAMERA_REFRAME_FPS, sampledSceneCamera, type CameraReframe } from "./cameraReframe";
import { seconds, type Project, type Scene } from "./types";

const SAMPLE_EDGE = 192;
const EXCERPT_SECONDS = 2.4;
const EXCERPT_FPS = 24;

function motionExcerpt(scene: Scene, cameraMoves: readonly CameraReframe[] | undefined) {
  const duration = seconds(scene.duration);
  let start = Infinity;
  for (const node of scene.nodes) {
    if (node.opacity === 0 && !node.keyframes.some(key => key.property === "opacity" && key.value > 0)) continue;
    for (const property of motionProperties) {
      const keys = node.keyframes.filter(key => key.property === property).sort((a, b) => seconds(a.at) - seconds(b.at));
      let previousTime = 0, previousValue = node[property];
      for (const key of keys) {
        const time = seconds(key.at);
        if (!keyframeFitsSceneDuration(key, scene.duration)) continue;
        if (time > previousTime && key.value !== previousValue) {
          const sampleStart = key.interpolation === "hold" ? Math.max(previousTime, time - .6)
            : previousTime + Math.max(0, (time - previousTime - EXCERPT_SECONDS) / 2);
          start = Math.min(start, sampleStart);
          break;
        }
        previousTime = time;
        previousValue = key.value;
      }
    }
  }
  const cameraMove = cameraMoves?.find(move => move.scene_id === scene.id);
  if (cameraMove) {
    const detail = cameraMove.detail_return;
    const motionTime = detail ? detail.approach_frames / CAMERA_REFRAME_FPS : EXCERPT_SECONDS;
    const from = sampledSceneCamera(scene, cameraMoves, 0).camera;
    const to = sampledSceneCamera(scene, cameraMoves, Math.min(duration, EXCERPT_SECONDS, motionTime)).camera;
    if (from && to && (from.center_x !== to.center_x || from.center_y !== to.center_y || from.zoom !== to.zoom)) start = 0;
  }
  return start < duration ? { start, end: Math.min(duration, start + EXCERPT_SECONDS) } : null;
}

/** Read the painted source rather than treating a mounted SVG as a usable cover.
 * The study contains only local vector elements and no external media. */
async function hasCoverContent(svg: SVGSVGElement): Promise<boolean> {
  const view = svg.viewBox.baseVal;
  if (!(view.width > 0 && view.height > 0)) return false;
  const scale = SAMPLE_EDGE / Math.max(view.width, view.height);
  const width = Math.max(1, Math.round(view.width * scale));
  const height = Math.max(1, Math.round(view.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  const fill = svg.querySelector(":scope > rect")?.getAttribute("fill");
  if (!context || !fill) return false;

  context.fillStyle = fill;
  context.fillRect(0, 0, width, height);
  const matte = context.getImageData(0, 0, 1, 1).data;
  context.clearRect(0, 0, width, height);

  const source = svg.cloneNode(true) as SVGSVGElement;
  source.setAttribute("width", String(width));
  source.setAttribute("height", String(height));
  const documentSource = new XMLSerializer().serializeToString(source);
  const url = URL.createObjectURL(new Blob([documentSource], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    context.drawImage(image, 0, 0, width, height);
    return context.getImageData(0, 0, width, height).data.some((value, index) => value !== matte[index % 4]);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function ProjectLibraryCover({ project, candidates, disabled }: {
  project: Project; candidates: readonly Scene[]; disabled: boolean;
}) {
  const [sample, setSample] = useState({ index: 0, ready: false });
  const frame = useRef<HTMLDivElement>(null);
  const scene = candidates[sample.index];
  const coverTime = scene ? seconds(scene.duration) / 2 : 0;
  const cameraMoves = project.production_design?.camera_reframes;
  const excerpt = useMemo(() => sample.ready && scene ? motionExcerpt(scene, cameraMoves) : null,
    [sample.ready, scene, cameraMoves]);
  const [playback, setPlayback] = useState<"hover" | "explicit" | null>(null);
  const [previewTime, setPreviewTime] = useState<number | null>(null);
  const playing = Boolean(excerpt && playback && !disabled);
  const time = playing && excerpt ? previewTime ?? excerpt.start : coverTime;

  useEffect(() => {
    if (!playing || !excerpt) return;
    let frame: number;
    let previousFrame = -1;
    const started = performance.now();
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const stop = () => { setPlayback(null); setPreviewTime(null); };
    const visibility = () => { if (document.hidden) stop(); };
    const preference = () => { if (playback === "hover" && reduceMotion.matches) stop(); };
    const tick = (now: number) => {
      const frameNumber = Math.floor(Math.max(0, now - started) * EXCERPT_FPS / 1000);
      const next = excerpt.start + frameNumber / EXCERPT_FPS;
      if (next >= excerpt.end) { stop(); return; }
      if (frameNumber !== previousFrame) {
        previousFrame = frameNumber;
        setPreviewTime(next);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    document.addEventListener("visibilitychange", visibility);
    reduceMotion.addEventListener("change", preference);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", visibility);
      reduceMotion.removeEventListener("change", preference);
    };
  }, [excerpt, playback, playing]);
  useEffect(() => {
    if (disabled) { setPlayback(null); setPreviewTime(null); }
  }, [disabled]);

  useEffect(() => {
    if (!scene || sample.ready) return;
    let active = true;
    const pending = requestAnimationFrame(() => {
      const svg = frame.current?.querySelector("svg.scene-thumbnail-image");
      const check = svg instanceof SVGSVGElement ? hasCoverContent(svg).catch(() => false) : Promise.resolve(false);
      void check.then(visible => {
        if (active) setSample(visible ? { index: sample.index, ready: true } : { index: sample.index + 1, ready: false });
      });
    });
    return () => {
      active = false;
      cancelAnimationFrame(pending);
    };
  }, [scene, sample]);

  return <figure className="project-library-cover" data-cover-ready={sample.ready || undefined} aria-hidden={!sample.ready}>
    <div className="project-library-cover-stage"
      onPointerEnter={event => {
        if (event.pointerType === "mouse" && excerpt && !disabled && !playback
          && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPlayback("hover");
      }} onPointerLeave={() => {
        if (playback === "hover") { setPlayback(null); setPreviewTime(null); }
      }}>
      {!sample.ready && <Folder size={20} aria-hidden="true" />}
      {scene && <div className="project-library-cover-sample" ref={frame} data-pending={!sample.ready} aria-hidden="true">
        <SceneCompositionStudy scene={scene} time={time}
          background={canvasBackground(project.visual_language.palette)}
          ink={inheritedTextInk(project.visual_language.palette)}
          cameraReframes={cameraMoves}
          label="Saved scene cover" thumbnail />
      </div>}
      {excerpt && <button type="button" className="project-library-motion" disabled={disabled}
        aria-label={playback === "explicit" ? "Stop motion preview" : "Play motion preview"}
        onClick={() => { setPreviewTime(null); setPlayback(playback === "explicit" ? null : "explicit"); }}>
        {playback === "explicit" ? <Square size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}
      </button>}
    </div>
    {sample.ready && scene && <figcaption><span>{scene.name}</span><span>{coverTime.toFixed(2)} s</span></figcaption>}
  </figure>;
}
