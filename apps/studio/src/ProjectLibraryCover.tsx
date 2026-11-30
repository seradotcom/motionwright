import { Folder } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import SceneCompositionStudy from "./SceneCompositionStudy";
import { canvasBackground, inheritedTextInk } from "./canvasInheritedInk";
import { seconds, type Project, type Scene } from "./types";

const SAMPLE_EDGE = 192;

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

export default function ProjectLibraryCover({ project, candidates }: { project: Project; candidates: readonly Scene[] }) {
  const [sample, setSample] = useState({ index: 0, ready: false });
  const frame = useRef<HTMLDivElement>(null);
  const scene = candidates[sample.index];
  const time = scene ? seconds(scene.duration) / 2 : 0;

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
    <div className="project-library-cover-stage" aria-hidden="true">
      {!sample.ready && <Folder size={20} />}
      {scene && <div className="project-library-cover-sample" ref={frame} data-pending={!sample.ready}>
        <SceneCompositionStudy scene={scene} time={time}
          background={canvasBackground(project.visual_language.palette)}
          ink={inheritedTextInk(project.visual_language.palette)}
          cameraReframes={project.production_design?.camera_reframes}
          label="Saved scene cover" thumbnail />
      </div>}
    </div>
    {sample.ready && scene && <figcaption><span>{scene.name}</span><span>{time.toFixed(2)} s</span></figcaption>}
  </figure>;
}
