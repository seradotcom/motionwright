import { useCallback, useEffect, useRef, useState } from "react";
import { prepareVerifiedNativeAvReview, readVerifiedNativeAvReview } from "../api";
import { prepareSceneEngine, readSceneEngine, sceneEngineProgress, sceneEngineStatus, useSceneEngine } from "../engine/sceneEngine";
import { MAX_BINARY_REVIEW_BYTES } from "../nativeAvMedia";
import type { Project } from "../types";
import { Button, DisclosureChevron } from "../ui";
import {
  isWebVideoActive, readWebVideo, saveWebVideo, startWebVideo, stopWebVideo, webVideoDuration, webVideoProblemText,
  webVideoProgress, webVideoSize, webVideoStatus, type WebVideo,
} from "./webVideo";
import "./make-video.css";

const message = (reason: unknown) => typeof reason === "string" ? reason : reason instanceof Error ? reason.message : "Something went wrong. Try again.";

/** One button from the saved project to a finished video, at any length. */
export default function MakeVideo({ project, deliverableId, blocked, desktopMode, onOpenScene, onConfigureRuntime }: {
  project: Project;
  deliverableId: string;
  /** Why it cannot start now, in words for the person. */
  blocked: string | null;
  desktopMode: boolean;
  onOpenScene?: (sceneId: string) => void;
  onConfigureRuntime?: () => void;
}) {
  const [latest, setLatest] = useState<WebVideo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"start" | "save" | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [player, setPlayer] = useState<{ token: string; url: string; bytes: number; copied?: true; failed?: true } | null>(null);
  const project_id = project.id;
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const read = useCallback(async () => {
    try {
      const video = await readWebVideo(project_id);
      if (alive.current) setLatest(video);
    } catch { /* The next look says it. */ }
  }, [project_id]);
  // A new version of the project needs a new handle to play and save.
  useEffect(() => { if (desktopMode) void read(); }, [desktopMode, read, project.generation, project.revision]);
  const active = isWebVideoActive(latest);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void read(), 1000);
    return () => clearInterval(timer);
  }, [active, read]);

  const shown = latest?.deliverable_id === deliverableId ? latest : null;
  const elsewhere = active && !shown;
  const video = shown?.phase === "ready" ? shown.video : null;
  const token = video?.export_token ?? null;
  useEffect(() => {
    if (!token) { setPlayer(null); return; }
    let current = true;
    prepareVerifiedNativeAvReview(project, token, deliverableId).then(source => {
      if (current && source.kind === "stream") setPlayer({ token, url: source.url, bytes: source.sizeBytes });
    }).catch(() => { if (current) setPlayer(null); });
    return () => { current = false; };
  // The token already names the project version.
  }, [token, deliverableId]);

  const copied = player?.copied ? player.url : null;
  useEffect(() => copied ? () => URL.revokeObjectURL(copied) : undefined, [copied]);
  // Some systems cannot play from the app's own address. A small video is read whole instead.
  const playCopy = async () => {
    if (!player || player.failed) return;
    const refused = player;
    const settle = (next: typeof player) => setPlayer(now => now === refused ? next : now);
    if (refused.copied || refused.bytes > MAX_BINARY_REVIEW_BYTES) { settle({ ...refused, failed: true }); return; }
    try {
      const bytes = Uint8Array.from(await readVerifiedNativeAvReview(project, refused.token));
      if (!alive.current) return;
      settle({ ...refused, copied: true, url: URL.createObjectURL(new Blob([bytes.buffer], { type: "video/mp4" })) });
    } catch { if (alive.current) settle({ ...refused, failed: true }); }
  };

  const run = async (kind: "start" | "save", work: () => Promise<void>) => {
    if (busy) return;
    setBusy(kind);
    setError(null);
    try { await work(); } catch (reason) { if (alive.current) setError(message(reason)); }
    // Starting also finds out whether the engine lost a file.
    void readSceneEngine();
    if (alive.current) setBusy(null);
  };
  const start = () => run("start", async () => {
    setSaved(null);
    const video = await startWebVideo(project, deliverableId);
    if (alive.current) setLatest(video);
  });
  const stop = async () => {
    if (!latest) return;
    try { setLatest(await stopWebVideo(project.id, latest.request_id)); } catch (reason) { setError(message(reason)); }
  };
  const save = () => run("save", async () => {
    if (!token) return;
    const path = await saveWebVideo(project, token);
    if (path && alive.current) setSaved(path);
  });

  const sceneName = (id: string | null) => project.scenes.find(scene => scene.id === id)?.name ?? null;
  const problem = shown?.phase === "failed" && shown.problem ? shown.problem : null;
  const problemText = problem && webVideoProblemText(problem, sceneName(problem.scene_id));
  const progress = shown && isWebVideoActive(shown) ? webVideoProgress(shown) : null;
  const engine = useSceneEngine();
  const waiting = desktopMode && engine && engine.phase !== "ready" && engine.phase !== "unavailable" ? engine : null;
  const reason = !desktopMode ? "Open the desktop app to make it."
    : !project.scenes.length ? "Add a scene to make the video."
    : waiting ? "You can make it when the download finishes." : blocked;
  const upToDate = video?.current === true;

  return <section className="make-video" aria-label="Video">
    <header className="make-video-head">
      <div>
        <h4>{video ? "Your video" : "Make the video"}</h4>
        <p>{video
          ? webVideoDuration(video) + ", " + video.width + " × " + video.height + ", " + webVideoSize(video.bytes) + (video.has_sound ? "" : ", no sound")
          : reason && progress === null ? reason : "All your scenes in one MP4."}</p>
      </div>
      <div className="make-video-actions">
        {progress !== null
          ? <Button className="button" onClick={() => void stop()} disabled={shown?.phase === "stopping"}>Stop</Button>
          : <>
            {token && <Button variant={upToDate ? "primary" : undefined} className={"button" + (upToDate ? " button-primary" : "")}
              onClick={save} disabled={busy !== null}>{busy === "save" ? "Saving" : "Save video"}</Button>}
            {!upToDate && <Button variant="primary" className="button button-primary" onClick={start}
              disabled={reason !== null || busy !== null || elsewhere}>
              {busy === "start" ? "Starting" : video ? "Update video" : problem || shown?.phase === "stopped" ? "Make it again" : "Make video"}</Button>}
          </>}
      </div>
    </header>

    {waiting && project.scenes.length > 0 && <div className="make-video-progress">
      <div className="make-video-status"><span role="status">{waiting.phase === "failed" ? waiting.problem : sceneEngineStatus(waiting)}</span>
        {waiting.phase === "working" && <span>{Math.floor(sceneEngineProgress(waiting) * 100)}%</span>}</div>
      {waiting.phase === "working" ? <progress max={1} value={sceneEngineProgress(waiting)} aria-label="Download progress" />
        : <div className="make-video-actions"><Button size="compact" className="button compact" onClick={() => void prepareSceneEngine()}>
          {waiting.phase === "failed" ? "Try again" : "Continue the download"}</Button></div>}
    </div>}
    {elsewhere && <p className="make-video-note">Another format of this project is being made now.</p>}
    {video && !upToDate && <p className="make-video-note">The project changed after this video. Updating records only the scenes that changed.</p>}

    {shown && progress !== null && <div className="make-video-progress">
      <div className="make-video-status"><span role="status">{webVideoStatus(shown)}</span><span>{Math.floor(progress * 100)}%</span></div>
      <progress max={1} value={progress} aria-label="Video progress" />
      <ol>{shown.clips.map(clip => <li key={clip.scene_id} data-state={clip.state}>
        <span>{sceneName(clip.scene_id) ?? "Removed scene"}</span>
        <span>{clip.state === "ready" ? "Ready" : clip.state === "waiting" ? "Waiting" : Math.floor(100 * clip.done / Math.max(1, clip.total)) + "%"}</span>
      </li>)}</ol>
      <p className="make-video-note">You can keep working. The video uses the project as it was when you started it.</p>
    </div>}
    {shown?.phase === "stopped" && <p className="make-video-note" role="status">{webVideoStatus(shown)}</p>}

    {player && token === player.token && (player.failed
      ? <p className="make-video-note">This video cannot play here. Save it to watch it.</p>
      : <video key={player.url} className="make-video-player" src={player.url} controls playsInline preload="metadata"
        onError={() => void playCopy()} />)}
    {saved && <p className="make-video-note" role="status">Saved in {saved}</p>}

    {problem && problemText && <div className="make-video-problem" role="alert">
      <strong>{problemText.title}</strong>
      <p>{problem.code === "not_prepared" ? problem.detail : problemText.advice}</p>
      <div className="make-video-actions">
        {problem.scene_id && onOpenScene && sceneName(problem.scene_id)
          && <Button size="compact" className="button compact" onClick={() => onOpenScene(problem.scene_id!)}>Open the scene</Button>}
        {problem.code.startsWith("engine_") && onConfigureRuntime
          && <Button size="compact" className="button compact" onClick={onConfigureRuntime}>Open Integrations</Button>}
      </div>
      {problem.detail && problem.code !== "not_prepared" && <details className="detail-disclosure">
        <summary><DisclosureChevron /> What the scene reported</summary>
        <pre>{problem.detail}</pre>
      </details>}
    </div>}
    {error && <p className="make-video-problem" role="alert">{error}</p>}
  </section>;
}
