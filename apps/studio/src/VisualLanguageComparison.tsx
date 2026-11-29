import type { Ref } from "react";
import CompositionStudy from "./CompositionStudy";
import { canvasBackground, inheritedTextInk } from "./canvasInheritedInk";
import { sampledSceneCamera } from "./cameraReframe";
import { srgbContrastRatio } from "./nativePixelContrast";
import type { Project, Scene, VisualToken } from "./types";
import type { useSceneCaptureSourceImages } from "./useCaptureSourceImages";

export const TITLE_FAMILY_TOKEN = "title-family";
export const titleTypefaces = new Map([
  ["Instrument Sans", '"Instrument Sans UI", "Segoe UI", sans-serif'],
  ["Georgia", "Georgia, serif"],
  ["IBM Plex Mono", '"IBM Plex Mono UI", ui-monospace, monospace'],
]);

export function titleFamilyIndex(tokens: readonly VisualToken[]) {
  return tokens.findIndex(token => token.name.trim().toLowerCase() === TITLE_FAMILY_TOKEN);
}

function opaqueRgb(value: string): [number, number, number] | null {
  if (!/^#[0-9a-f]{6}(ff)?$/i.test(value)) return null;
  return [1, 3, 5].map(start => Number.parseInt(value.slice(start, start + 2), 16)) as [number, number, number];
}

type VisualReference = Pick<Project["visual_language"], "palette" | "type_tokens">;

export interface VisualLanguageReferenceProps {
  scene: Scene | null;
  sceneTime: number;
  selectedNodeId: string | null;
  captureSources: ReturnType<typeof useSceneCaptureSourceImages>;
}

export default function VisualLanguageComparison({ project, scene, sceneTime, selectedNodeId, captureSources, draft, dirty, headingRef }: VisualLanguageReferenceProps & {
  project: Project;
  draft: VisualReference;
  dirty: boolean;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  const title = scene?.nodes.find(node => node.id === selectedNodeId && node.kind === "text" && node.text)
    ?? scene?.nodes.find(node => node.kind === "text" && node.text);
  const camera = scene ? sampledSceneCamera(scene, project.production_design?.camera_reframes, sceneTime).camera : null;
  const board = project.production_design?.capture_boards?.find(item => item.scene_id === scene?.id);
  const missingSource = board && captureSources.status !== "ready";
  const unavailable = !scene ? "Select a scene in Canvas to compare a frame."
    : !camera ? "This scene’s camera preview is unavailable."
    : missingSource ? captureSources.status === "loading" ? "Loading the source images…" : "Source images are unavailable."
    : scene.nodes.length === 0 ? "This scene has no editable layers to preview." : null;

  function frame(label: string, variant: VisualReference, working: boolean) {
    const ink = inheritedTextInk(variant.palette) ?? "#F2F4F3";
    const background = canvasBackground(variant.palette);
    const fg = opaqueRgb(ink), bg = opaqueRgb(background);
    const contrast = fg && bg ? srgbContrastRatio(fg, bg) : null;
    const family = titleTypefaces.get(variant.type_tokens[titleFamilyIndex(variant.type_tokens)]?.value ?? "");
    return <figure className="visual-comparison-frame">
      <figcaption><strong className={working && dirty ? "visual-draft-indicator" : undefined}>{working && dirty ? "Draft" : label}</strong></figcaption>
      <div className="visual-comparison-viewport">
        {unavailable || !scene || !camera ? <p>{unavailable}</p> : <CompositionStudy nodes={scene.nodes} time={sceneTime}
          camera={camera} imageSources={captureSources.images} background={background} ink={ink}
          label={working ? "Working composition" : "Saved composition"}
          relationClock={{ duration: scene.duration, continuous: true }}
          titleSpecimen={title && family ? { nodeId: title.id, fontFamily: family } : undefined} />}
      </div>
      <div className="visual-comparison-contrast" data-low={contrast !== null && contrast < 4.5 || undefined}>
        <span>Palette contrast</span>
        <strong>{contrast === null ? "Requires opaque hex colors" : (Math.floor(contrast * 100) / 100).toFixed(2) + ":1"}</strong>
        {contrast !== null && contrast < 4.5 && <span>Low contrast</span>}
      </div>
    </figure>;
  }

  return <section className="visual-comparison" aria-label="Visual system comparison">
    <div className="visual-comparison-meta">
      <div>
        <h3 tabIndex={-1} ref={headingRef}>Compare styles</h3>
        <p>Browser preview. Palette contrast target 4.5:1.</p>
      </div>
      {scene && <div className="visual-comparison-time"><span>{scene.name}</span><time>{sceneTime.toFixed(2)} s</time></div>}
    </div>
    <div className="visual-comparison-frames">
      {frame("Saved", project.visual_language, false)}
      {frame("Working copy", draft, true)}
    </div>
  </section>;
}
