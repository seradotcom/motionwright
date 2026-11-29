import { Film } from "lucide-react";
import { memo } from "react";
import SceneCompositionStudy from "./SceneCompositionStudy";
import { hasEditableProgramDesign } from "./ProgramDesignStudy";
import type { CameraReframe } from "./cameraReframe";
import { seconds, type Scene } from "./types";

const canvasThumbnailKinds = new Set(["text", "shape", "rectangle", "circle", "group", "clip_group"]);

export function canPreviewProjectScene(scene: Scene): boolean {
  return hasEditableProgramDesign(scene) && scene.nodes.every(node => canvasThumbnailKinds.has(node.kind));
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
