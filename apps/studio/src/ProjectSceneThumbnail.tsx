import { Film } from "./studioIcons";
import { memo, useEffect, useState, type RefObject } from "react";
import SceneCompositionStudy from "./SceneCompositionStudy";
import { hasEditableProgramDesign } from "./ProgramDesignStudy";
import type { CameraReframe } from "./cameraReframe";
import { seconds, type Scene } from "./types";

const canvasThumbnailKinds = new Set(["text", "shape", "rectangle", "circle", "group", "clip_group"]);

export function canPreviewProjectScene(scene: Scene): boolean {
  return hasEditableProgramDesign(scene) && scene.nodes.every(node => canvasThumbnailKinds.has(node.kind));
}

export function useVisibleSceneThumbnails(
  viewport: RefObject<HTMLElement | null>,
  rows: RefObject<HTMLElement | null>,
  sceneRows: readonly { scene: Scene; canPreview: boolean }[] | null,
) {
  const [visible, setVisible] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (!sceneRows || !viewport.current || !rows.current || typeof IntersectionObserver === "undefined") return;
    const observed = new Set<string>();
    let active = true;
    const observer = new IntersectionObserver(entries => {
      if (!active) return;
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.scenePreviewId;
        if (!id) continue;
        if (entry.isIntersecting) observed.add(id);
        else observed.delete(id);
      }
      setVisible(new Set(observed));
    }, { root: viewport.current });
    rows.current.querySelectorAll("[data-scene-preview-id]").forEach(row => observer.observe(row));
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [viewport, rows, sceneRows]);
  return visible;
}

export default memo(function ProjectSceneThumbnail({ scene, visible, background, ink, cameraReframes }: {
  scene: Scene;
  visible: boolean;
  background: string;
  ink: string | null;
  cameraReframes?: readonly CameraReframe[];
}) {
  return (
    <span className="scene-thumbnail" aria-hidden="true">
      {visible && (
        <SceneCompositionStudy scene={scene} time={seconds(scene.duration) / 2}
          background={background} ink={ink} cameraReframes={cameraReframes}
          label="Canvas scene thumbnail" thumbnail />
      )}
      <Film className="scene-thumbnail-placeholder" size={15} />
    </span>
  );
});
