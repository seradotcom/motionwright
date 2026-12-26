import { useEffect, useState, type ReactNode } from "react";
import { DownloadsDock } from "../downloads/DownloadsDock";
import { useDownload } from "../downloads/downloads";
import { preferredTheme } from "../settings/preferredTheme";
import { Minus, X } from "../studioIcons";
import { Button, IconButton } from "../ui";
import { OpeningPicture } from "./OpeningPicture";
import {
  firstWindow, pauseSceneEngine, prepareSceneEngine, sceneEngineProgress, sceneEngineStatus, useSceneEngine, type SceneEngine,
} from "./sceneEngine";
import "./engine-setup.css";

const STOPPED = "The download stopped.";

/** What the person can do with the download now. */
function useControl(engine: SceneEngine | null) {
  const [pausing, setPausing] = useState(false);
  const phase = engine?.phase;
  useEffect(() => { if (phase !== "working") setPausing(false); }, [phase]);
  if (phase === "working") return { label: "Pause", disabled: pausing || engine?.stage === "preparing", run: () => { setPausing(true); void pauseSceneEngine(); } };
  return { label: phase === "failed" ? "Try again" : "Continue", run: () => void prepareSceneEngine() };
}

/** The first time the app opens, in its own small window: what it is bringing, and a way in meanwhile. */
function FirstScreen({ engine, onEnter }: { engine: SceneEngine; onEnter: () => void }) {
  const control = useControl(engine), progress = sceneEngineProgress(engine);
  const ready = engine.phase === "ready", failed = engine.phase === "failed";
  useEffect(() => { document.documentElement.dataset.theme = preferredTheme(); }, []);
  return <main className="first-screen">
    <section aria-labelledby="first-screen-title" data-phase={engine.phase}>
      <div className="first-picture" onPointerDown={event => { if (event.button === 0) firstWindow("move"); }}>
        <OpeningPicture progress={progress} moving={engine.phase === "working" || engine.phase === "missing"} ended={ready} onEnded={onEnter} />
      </div>
      <div className="first-controls">
        <IconButton icon={Minus} label="Minimize" size="sm" shape="round" onClick={() => firstWindow("minimize")} />
        <IconButton icon={X} label="Close" size="sm" shape="round" onClick={() => firstWindow("close")} />
      </div>
      <div className="first-text" key={ready ? "ready" : "waiting"}>
        <h1 id="first-screen-title">{ready ? "Motionwright is ready" : "Getting Motionwright ready"}</h1>
        <p>{ready ? "Opening the Studio." : "It is downloading what it needs to make videos, only this once. You can start working while it finishes."}</p>
      </div>
      <progress className="first-progress" max={1} value={progress} aria-label="Download progress" />
      {!ready && <>
        <div className="first-status">
          {failed ? <p role="alert">{engine.problem ?? STOPPED}</p> : <><span role="status">{sceneEngineStatus(engine)}</span><span>{Math.floor(progress * 100)}%</span></>}
        </div>
        <div className="first-actions">
          <Button onClick={control.run} disabled={control.disabled}>{control.label}</Button>
          <Button variant="primary" onClick={onEnter}>Start working</Button>
        </div>
      </>}
    </section>
  </main>;
}

/**
 * The installer is small, so the app brings the rest the first time it opens.
 * The Studio waits behind this screen only until the person wants in.
 */
export default function EngineSetup({ children }: { children: ReactNode }) {
  const engine = useSceneEngine(), control = useControl(engine);
  const [entered, setEntered] = useState(false);
  const phase = engine?.phase;
  useEffect(() => { if (phase === "missing") void prepareSceneEngine(); }, [phase]);
  const inside = entered || (engine !== null && !engine.first);
  useDownload(!inside || !engine || engine.phase === "unavailable" || engine.phase === "missing" ? null : {
    id: "scenes", name: "Make video", progress: sceneEngineProgress(engine),
    state: engine.phase, action: engine.phase === "ready" ? undefined : control,
    status: engine.phase === "ready" ? "You can make videos now." : engine.phase === "failed" ? engine.problem ?? STOPPED : sceneEngineStatus(engine),
  });
  if (!engine) return null;
  // The window takes its size before the Studio is in it. Nothing closes it again.
  if (!inside) return <FirstScreen engine={engine} onEnter={() => void firstWindow("enter").finally(() => setEntered(true))} />;
  return <>{children}<DownloadsDock /></>;
}
