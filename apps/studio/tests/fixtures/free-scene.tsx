/** Program and the scene panel, side by side. */
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { commitEdit, onChange, savedProject, step } from "./freeSceneHost";
import { freeSceneOf } from "../../src/freeScene/freeScene";
import FreeSceneInspector from "../../src/freeScene/FreeSceneInspector";
import ProgramScene from "../../src/freeScene/ProgramScene";
import { Button } from "../../src/ui";

function Fixture() {
  const [, set] = useState(0), [time, setTime] = useState(0);
  onChange(() => set(value => value + 1));
  const project = savedProject();
  const scene = project.scenes[0]!, deliverableId = project.deliverables[0]!.id;
  return <div className="app-shell" style={{ display: "grid", gridTemplateColumns: "960px 340px", gap: 24, padding: 24, inlineSize: "auto", blockSize: "auto" }}>
    <div>
      <div data-testid="picture" style={{ position: "relative", inlineSize: 960, blockSize: 540 }}>
        <ProgramScene project={project} scene={scene} deliverableId={deliverableId} time={time} playing={false} onPause={() => undefined} commitEdit={commitEdit} />
      </div>
      <Button onClick={() => step("undo")}>Undo</Button>
      <Button onClick={() => step("redo")}>Redo</Button>
      <Button onClick={() => setTime(2)}>Go to 2 seconds</Button>
    </div>
    <aside className="inspector scene-details" style={{ overflow: "auto", maxBlockSize: 880 }}>
      <FreeSceneInspector project={project} free={freeSceneOf(project, scene.id)!} deliverableId={deliverableId} sceneSeconds={4} commitEdit={commitEdit} />
    </aside>
  </div>;
}
createRoot(document.getElementById("render-root")!).render(<StrictMode><Fixture /></StrictMode>);
