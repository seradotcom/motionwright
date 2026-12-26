/** A stand-in for the desktop app: nothing is downloaded. */
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/ui/index.css";
import "../../src/styles.css";
import "../../src/ui/theme/shell.css";
import "../../src/ui/theme/setup.css";
import "../../src/ui/theme/states.css";
import "../../src/ui/theme/components.css";
import "../../src/ui/theme/forms.css";
import { DownloadsDock } from "../../src/downloads/DownloadsDock";
import EngineSetup from "../../src/engine/EngineSetup";
import { readSceneEngine, type SceneEngine } from "../../src/engine/sceneEngine";

const total = 228_000_000;
const calls: string[] = [];
const starting = new URLSearchParams(location.search).get("phase") as SceneEngine["phase"] | null;
let engine: SceneEngine = { phase: starting ?? "missing", stage: null, done: 0, total: 0, problem: null, first: new URLSearchParams(location.search).has("first") };

(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
  async invoke(command: string, given?: { act?: string }) {
    calls.push(command + (given?.act ? " " + given.act : ""));
    if (command === "first_window") { if (given?.act === "enter") engine = { ...engine, first: false }; return null; }
    if (command === "prepare_scene_engine" && !["ready", "unavailable"].includes(engine.phase))
      engine = { ...engine, phase: "working", stage: "downloading", total, problem: null };
    else if (command === "pause_scene_engine") { engine = { ...engine, phase: "paused" }; return null; }
    else if (command !== "read_scene_engine" && command !== "prepare_scene_engine") throw new Error("Unexpected command " + command);
    return structuredClone(engine);
  },
};
(window as unknown as Record<string, unknown>).fixture = {
  calls: () => calls,
  read: () => readSceneEngine(),
  set: (change: Partial<SceneEngine>) => { engine = { ...engine, ...change }; },
};

function Studio() {
  const [text, setText] = useState("");
  const rail = new URLSearchParams(location.search).has("rail");
  return <main style={{ padding: 24, paddingInlineStart: rail ? 80 : 24 }}>
    {rail && <nav aria-label="Rail" style={{ position: "fixed", insetBlock: 0, insetInlineStart: 0, inlineSize: 56, display: "grid", placeItems: "end center", padding: 8, overflow: "hidden" }}><DownloadsDock rail /></nav>}
    <h1>Studio</h1><input aria-label="Draft" value={text} onChange={event => setText(event.target.value)} /></main>;
}
createRoot(document.getElementById("render-root")!).render(<StrictMode><EngineSetup><Studio /></EngineSetup></StrictMode>);
