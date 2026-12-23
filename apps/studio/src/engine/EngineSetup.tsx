import { useEffect, useState, type ReactNode } from "react";
import { BrandMark, Button } from "../ui";
import {
  pauseSceneEngine, prepareSceneEngine, sceneEngineProgress, sceneEngineStatus, useSceneEngine, type SceneEngine,
} from "./sceneEngine";
import { preferredTheme } from "../settings/preferredTheme";
import "./engine-setup.css";

const ENTERED = "motionwright.engine-setup";
const READY_MS = 6000;
const entered = () => { try { return localStorage.getItem(ENTERED) !== null; } catch { return true; } };
const isPending = (engine: SceneEngine) => ["missing", "working", "paused", "failed"].includes(engine.phase);

function Progress({ engine }: { engine: SceneEngine }) {
  const progress = sceneEngineProgress(engine);
  return <div className="engine-progress">
    <progress max={1} value={progress} aria-label="Download progress" />
    <div><span role="status">{sceneEngineStatus(engine)}</span><span>{Math.floor(progress * 100)}%</span></div>
  </div>;
}

function Control({ engine }: { engine: SceneEngine }) {
  const [pausing, setPausing] = useState(false);
  useEffect(() => { if (engine.phase !== "working") setPausing(false); }, [engine.phase]);
  if (engine.phase === "working") return <Button className="button" disabled={pausing || engine.stage === "preparing"}
    onClick={() => { setPausing(true); void pauseSceneEngine(); }}>Pause</Button>;
  return <Button className="button" onClick={() => void prepareSceneEngine()}>{engine.phase === "failed" ? "Try again" : "Continue"}</Button>;
}

/** The first time the app opens: what it is bringing, and a way in meanwhile. */
function EngineScreen({ engine, onEnter }: { engine: SceneEngine; onEnter: () => void }) {
  useEffect(() => { document.documentElement.dataset.theme = preferredTheme(); }, []);
  return <main className="engine-screen">
    <section aria-labelledby="engine-screen-title">
      <BrandMark size={56} />
      <h1 id="engine-screen-title">Getting Motionwright ready</h1>
      <p>It is downloading what it needs to record your scenes as video. This happens only once.</p>
      {engine.phase === "failed" ? <p className="engine-problem" role="alert">{engine.problem ?? "The download stopped."}</p> : <Progress engine={engine} />}
      <div className="engine-actions">
        <Control engine={engine} />
        <Button variant="primary" className="button button-primary" onClick={onEnter}>Start working</Button>
      </div>
      <p className="engine-note">You can write, design and edit while it finishes.</p>
    </section>
  </main>;
}

/** The same download once the person is working. */
function EngineCard({ engine, onHide }: { engine: SceneEngine; onHide: () => void }) {
  const ready = engine.phase === "ready";
  return <aside className="engine-card" aria-label="Video setup">
    <strong>{ready ? "You can make videos now" : engine.phase === "failed" ? "The download stopped" : "Getting ready to make videos"}</strong>
    {engine.phase === "failed" ? <p role="alert">{engine.problem}</p> : !ready && <Progress engine={engine} />}
    <div className="engine-actions">
      {!ready && <Control engine={engine} />}
      <Button variant="ghost" className="button" onClick={onHide}>Hide</Button>
    </div>
  </aside>;
}

/**
 * The installer is small, so the app brings the rest the first time it opens.
 * The Studio waits behind this screen only until the person wants in.
 */
export default function EngineSetup({ children }: { children: ReactNode }) {
  const engine = useSceneEngine();
  const [inside, setInside] = useState(entered);
  const [hidden, setHidden] = useState(false);
  const [brought, setBrought] = useState(false);
  const phase = engine?.phase;
  useEffect(() => {
    if (phase === "missing") void prepareSceneEngine();
    if (phase === "working") setBrought(true);
    if (phase === "failed") setHidden(false);
    if (phase !== "ready") return;
    const timer = window.setTimeout(() => setBrought(false), READY_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);
  // Once the Studio is open, nothing closes it again, not even a new download.
  const enter = () => {
    try { localStorage.setItem(ENTERED, "1"); } catch { /* The screen only shows again next time. */ }
    setInside(true);
  };
  const settled = engine !== null && !isPending(engine);
  useEffect(() => { if (settled) setInside(true); }, [settled]);
  if (!inside && !engine) return null;
  if (!inside && engine && isPending(engine)) return <EngineScreen engine={engine} onEnter={enter} />;
  return <>
    {children}
    {engine && !hidden && (isPending(engine) || (phase === "ready" && brought)) && <EngineCard engine={engine} onHide={() => setHidden(true)} />}
  </>;
}
