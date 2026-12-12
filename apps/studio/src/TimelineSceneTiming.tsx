import { Scissors } from "./studioIcons";
import { useEffect, useRef, useState } from "react";
import { observeSceneTimingReceipt, previewSceneSplit, previewSceneTrim, previewSceneTrimReverse, projectHistoryRecent } from "./api";
import type { SceneSplitPreview, SceneTrimPreview, SceneTrimReversePreview } from "./api";
import { formatBeatTime, parseBeatTime } from "./sceneBeatTiming";
import { finishSceneTiming, readSceneTimingAttempts, retainSceneTiming, sameSceneTime } from "./sceneTimingDraft";
import type { SceneTimingAttempt } from "./sceneTimingDraft";
import { formatEditorTimecode, formatFrameTimecode, parseEditorSeekTime, projectFrameIndex } from "./timecode";
import type { TimecodeMode } from "./timecode";
import { timelineSelectionScope } from "./timelineSelection";
import { validateSemanticSfx } from "./semanticSfx";
import { seconds } from "./types";
import type { Project, ProjectEvent, RationalTime, Scene, SceneTimingChange, SceneTrimReverseChange } from "./types";
import { Button, DisclosureChevron } from "./ui";

export interface SavedSceneTiming {
  scope: string;
  revision: number;
  sceneId: string;
  cutAt?: RationalTime;
}

interface Props {
  project: Project;
  sceneId: string | null;
  playhead: number;
  rate: RationalTime;
  mode: TimecodeMode;
  commit: (project: Project, change: SceneTimingChange, requestId: string) => Promise<Project>;
  refresh: (project: Project) => Promise<Project>;
  onSaved: (destination: SavedSceneTiming) => void;
}

type Operation = "split" | "trim" | "history";
type Preview =
  | ({ operation: "split" } & SceneSplitPreview)
  | ({ operation: "trim" } & SceneTrimPreview)
  | ({ operation: "history" } & SceneTrimReversePreview);

const timingPreviewText = {
  split: "Cut preview",
  trim: "Trim preview",
  beforeCut: "Before the cut",
  continuation: "Continuation",
  currentDuration: "Current duration",
  newDuration: "New duration",
  soundEffects: "Sound effects",
  soundOne: "1 sound effect moves to the continuation. Its project start stays the same.",
  soundMany: (count: number) => `${count} sound effects move to the continuation. Their project starts stay the same.`,
  cueStartTimes: "Sound effect start times",
  continuationVisibility: "Continuation visibility",
};

const message = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const operationFor = (change: SceneTimingChange): Operation => change.type === "split_scene" ? "split"
  : change.type === "trim_scene_end" ? "trim" : "history";
const labelFor = (operation: Operation) => operation === "history" ? "trim reversal" : operation;
const grows = (before: RationalTime, after: RationalTime) =>
  BigInt(after.num) * BigInt(before.den) > BigInt(before.num) * BigInt(after.den);

function motionArrivalFrame(scene: Scene, position: RationalTime, rate: RationalTime): number | null {
  const zero = { num: "0", den: "1" };
  const startUnit = BigInt(scene.start.den);
  const elapsed = BigInt(position.num) * startUnit - BigInt(scene.start.num) * BigInt(position.den);
  const elapsedUnit = BigInt(position.den) * startUnit;
  const offsetFrom = (time: RationalTime) => elapsed * BigInt(time.den) - BigInt(time.num) * elapsedUnit;
  let arrival: RationalTime | null = null;
  for (const node of scene.nodes) {
    if (node.opacity !== 1) continue;
    const keys = node.keyframes.filter(key => key.property === "opacity")
      .sort((a, b) => grows(a.at, b.at) ? -1 : grows(b.at, a.at) ? 1 : 0);
    const index = keys.findIndex(key => offsetFrom(key.at) < 0n);
    const next = keys[index];
    const previous = keys[index - 1];
    const priorValue = previous?.value ?? node.opacity;
    if (!next || next.interpolation === "hold" || !grows(next.at, scene.duration)
      || (next.value !== 0 && next.value !== 1) || priorValue !== 1 - next.value
      || offsetFrom(previous?.at ?? zero) <= 0n) continue;
    if (!arrival || grows(arrival, next.at)) arrival = next.at;
  }
  if (!arrival) return null;
  const arrivalUnit = BigInt(arrival.den);
  const numerator = (BigInt(scene.start.num) * arrivalUnit + BigInt(arrival.num) * startUnit) * BigInt(rate.num);
  const denominator = startUnit * arrivalUnit * BigInt(rate.den);
  if (denominator <= 0n || numerator % denominator !== 0n) return null;
  const frame = Number(numerator / denominator);
  return Number.isSafeInteger(frame) && frame >= 0 ? frame : null;
}

function formatTimingDuration(duration: RationalTime, rate: RationalTime, mode: TimecodeMode): string {
  const numerator = BigInt(duration.num) * BigInt(rate.num);
  const denominator = BigInt(duration.den) * BigInt(rate.den);
  if (denominator <= 0n) return formatBeatTime(duration) + " s";
  const frames = Number(numerator / denominator);
  return numerator % denominator === 0n && Number.isSafeInteger(frames) && frames >= 0
    ? formatFrameTimecode(frames, rate, mode)
    : formatBeatTime(duration) + " s";
}

function previewSoundStarts(project: Project, preview: SceneSplitPreview) {
  if (preview.revision !== project.revision || preview.moved_sound_effects === 0) return [];
  try {
    const position = BigInt(preview.at.num) * 30n;
    const unit = BigInt(preview.at.den);
    if (unit <= 0n || position % unit !== 0n) return [];
    const cutFrame = position / unit;
    // The accepted split owns the move count. The saved 30 fps schedule
    // gives the starts only when the whole affected set can be resolved.
    const starts = (project.audio.sfx_cues ?? [])
      .filter(cue => cue.scene_id === preview.scene_id)
      .map(cue => {
        const onset = validateSemanticSfx(project, cue).absolute_start_frame;
        const name = project.assets.find(asset => asset.id === cue.source_asset_id)?.name;
        return { id: cue.id, name, onset };
      })
      .filter(cue => BigInt(cue.onset) >= cutFrame);
    if (starts.length !== preview.moved_sound_effects || starts.some(cue => !cue.name?.trim())
        || new Set(starts.map(cue => cue.id)).size !== starts.length) return [];
    return starts.sort((a, b) => a.onset - b.onset);
  } catch {
    return [];
  }
}

function trimHistoryAction(event: ProjectEvent): string {
  if (event.change.type === "trim_scene_end") return "Review restoration";
  const { duration, source } = event.change as Partial<SceneTrimReverseChange>;
  if (duration && source?.duration) {
    try {
      formatBeatTime(duration);
      formatBeatTime(source.duration);
      return grows(source.duration, duration) ? "Preview reapplying the trim" : "Review restoration";
    } catch {
      return "Review saved trim";
    }
  }
  return "Review saved trim";
}

function confirmEdit(next: Project, preview: Preview): string | null {
  const index = next.scenes.findIndex(item => item.id === preview.scene_id);
  if (index < 0) return null;
  const scene = next.scenes[index];
  if (preview.operation !== "split") {
    return sameSceneTime(scene.duration, preview.new_duration) ? scene.id : null;
  }
  const right = next.scenes[index + 1];
  return right?.id === preview.right_scene_id && sameSceneTime(right.start, preview.at)
    && sameSceneTime(scene.duration, preview.left_duration) && sameSceneTime(right.duration, preview.right_duration)
    ? right.id : null;
}

export default function TimelineSceneTiming({ project, sceneId, playhead, rate, mode, commit, refresh, onSaved }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const positionField = useRef<HTMLInputElement>(null);
  const positionSubmit = useRef<HTMLButtonElement>(null);
  const manualPreview = useRef(false);
  const positionRead = useRef<symbol | null>(null);
  const [positionFault, setPositionFault] = useState<{
    message: string;
    arrival?: { frame: number; sceneId: string; revision: number; rate: RationalTime };
  } | null>(null);
  const trimHistorySource = useRef<HTMLButtonElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const trimPreviewFailure = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState("");
  const running = useRef(false);
  const scope = timelineSelectionScope(project);
  const [operation, setOperation] = useState<Operation>("split");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [history, setHistory] = useState<ProjectEvent[] | null>(null);
  const [historyFault, setHistoryFault] = useState<{ revision: number; message: string } | null>(null);
  const [attempts, setAttempts] = useState<SceneTimingAttempt[]>([]);
  const [fault, setFault] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [positionBusy, setPositionBusy] = useState(false);
  const busy = actionBusy || positionBusy;
  const [canSeparate, setCanSeparate] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const scene = project.scenes.find(item => item.id === sceneId);
  const current = preview && preview.revision === project.revision && scene?.id === preview.scene_id;
  const soundStarts = current && preview.operation === "split" ? previewSoundStarts(project, preview) : [];
  const continuationVisibility = current && preview.operation === "split" ? preview.continuation_visibility : undefined;
  const arrival = positionFault?.arrival;
  const arrivalFrame = arrival?.revision === project.revision && arrival.sceneId === scene?.id
    && sameSceneTime(arrival.rate, rate) ? arrival.frame : undefined;
  const title = operation === "split" ? "Split scene" : operation === "trim" ? "Trim scene end" : "Scene trim history";
  const extendsScene = preview && preview.operation !== "split" && grows(preview.old_duration, preview.new_duration);
  const confirmLabel = preview?.operation === "history" ? (extendsScene ? "Undo trim" : "Redo trim")
    : "Save scene " + preview?.operation;

  const load = () => {
    try {
      const records = readSceneTimingAttempts(window.localStorage, project);
      setAttempts(records);
      return records;
    } catch (reason) {
      setFault(message(reason));
      return null;
    }
  };

  useEffect(() => {
    load();
    const changed = () => load();
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
    // The timeline remounts on project, generation or branch changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  useEffect(() => {
    if (!dialog.current?.open) return;
    if (historyFault) trimPreviewFailure.current?.focus();
    else if (preview?.operation === "history") previewHeading.current?.focus();
    else if (current && manualPreview.current && document.activeElement === positionField.current) {
      previewHeading.current?.focus();
    }
    if (preview || positionFault) manualPreview.current = false;
  }, [current, preview, historyFault, positionFault]);

  const perform = async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setActionBusy(true);
    setFault(null);
    try { await action(); }
    catch (reason) { setFault(message(reason)); }
    finally {
      running.current = false;
      setActionBusy(false);
      load();
    }
  };

  const closePositionRead = () => {
    positionRead.current = null;
    manualPreview.current = false;
    setPositionBusy(false);
  };

  const previewPosition = async (requested: "split" | "trim", address: string) => {
    if (!scene || positionRead.current) return;
    const read = Symbol();
    positionRead.current = read;
    setPositionBusy(true);
    setFault(null);
    setPreview(null);
    setPositionFault(null);
    let at: RationalTime | undefined;
    try {
      at = parseEditorSeekTime(address, rate, mode);
      const frames = BigInt(at.num) * BigInt(rate.num);
      const frameUnit = BigInt(at.den) * BigInt(rate.den);
      if (frames % frameUnit !== 0n) throw new Error("Enter a position on an editor frame.");
      let next: Preview;
      if (requested === "split") {
        const change = { type: "split_scene", scene_id: scene.id, right_scene_id: crypto.randomUUID(), at } as const;
        next = { operation: requested, ...await previewSceneSplit(project, change) };
      } else {
        const change = { type: "trim_scene_end", scene_id: scene.id, at } as const;
        next = { operation: requested, ...await previewSceneTrim(project, change) };
      }
      if (positionRead.current === read && dialog.current?.open) setPreview(next);
    } catch (reason) {
      if (positionRead.current === read && dialog.current?.open) {
        const error = message(reason);
        const curveStart = error.indexOf("The cut crosses a changing motion curve on ");
        const arrival = requested === "split" && at && curveStart >= 0 ? motionArrivalFrame(scene, at, rate) : null;
        const guidanceStart = error.lastIndexOf(". Choose a cut at a supported keyframe");
        setPositionFault(arrival === null ? { message: error } : {
          message: guidanceStart > curveStart ? error.slice(curveStart, guidanceStart + 1) : error,
          arrival: { frame: arrival, sceneId: scene.id, revision: project.revision, rate },
        });
      }
    } finally {
      if (positionRead.current === read) {
        positionRead.current = null;
        setPositionBusy(false);
      }
    }
  };

  const open = (requested: Operation) => {
    if (running.current) return;
    setPreview(null);
    manualPreview.current = false;
    setHistory(null);
    setHistoryFault(null);
    trimHistorySource.current = null;
    setCanSeparate(null);
    setFault(null);
    setNotice("");
    const records = load();
    setPositionFault(null);
    setOperation(records?.length ? operationFor(records[0].change) : requested);
    dialog.current?.showModal();
    if (!scene || !records || records.length) return;
    if (requested === "history") {
      void perform(async () => {
        const recent = await projectHistoryRecent(project, project.revision, 64);
        setHistory(recent.filter(event => event.change.scene_id === scene.id && event.change.source
          && (event.change.type === "trim_scene_end" || event.change.type === "reverse_scene_trim")));
      });
      return;
    }
    const frameIndex = projectFrameIndex(playhead, rate);
    const start = seconds(scene.start);
    const previewAtPlayhead = frameIndex > projectFrameIndex(start, rate) && playhead < start + seconds(scene.duration);
    const frameAddress = frameIndex + "f";
    setPosition(previewAtPlayhead ? formatEditorTimecode(playhead, rate, mode) : "");
    requestAnimationFrame(() => {
      if (dialog.current?.open) positionField.current?.focus();
    });
    if (previewAtPlayhead) void previewPosition(requested, frameAddress);
  };

  const inspectTrim = (event: ProjectEvent, source: HTMLButtonElement) => {
    if (!scene || scene.id !== event.change.scene_id) return;
    void perform(async () => {
      trimHistorySource.current = source;
      setPreview(null);
      setHistoryFault(null);
      try {
        setPreview({ operation: "history", ...await previewSceneTrimReverse(project, scene.id, event.revision, crypto.randomUUID()) });
      } catch (reason) {
        setHistoryFault({ revision: event.revision, message: message(reason) });
      }
    });
  };

  const returnToHistory = () => {
    setPreview(null);
    requestAnimationFrame(() => {
      if (dialog.current?.open) trimHistorySource.current?.focus();
    });
  };

  const save = () => {
    if (!preview || !current || attempts.length) return;
    void perform(async () => {
      const requestId = preview.operation === "history" ? preview.change.source.request_id : crypto.randomUUID();
      const change: SceneTimingChange = preview.operation === "split"
        ? { type: "split_scene", scene_id: preview.scene_id, right_scene_id: preview.right_scene_id, at: preview.at }
        : preview.operation === "trim"
          ? { type: "trim_scene_end", scene_id: preview.scene_id, at: preview.at, source: { request_id: requestId, duration: preview.old_duration } }
          : preview.change;
      const attempt = { requestId, revision: project.revision, change };
      retainSceneTiming(window.localStorage, project, attempt);
      setAttempts([attempt]);
      const next = await commit(project, change, attempt.requestId);
      const selected = confirmEdit(next, preview);
      if (timelineSelectionScope(next) !== scope || next.revision !== attempt.revision + 1 || !selected) {
        throw new Error("The original " + labelFor(preview.operation) + " response could not be confirmed. Check its saved receipt.");
      }
      finishSceneTiming(window.localStorage, project, attempt);
      setNotice(preview.operation === "split" ? "Scene split saved."
        : preview.operation === "trim" ? "Scene trim saved."
          : extendsScene ? "Scene trim undone." : "Scene trim redone.");
      dialog.current?.close();
      onSaved({ scope, revision: next.revision, sceneId: selected,
        cutAt: preview.operation === "split" ? preview.at : undefined });
    });
  };

  const check = (attempt: SceneTimingAttempt, keepOriginal = false) => {
    setCanSeparate(null);
    void perform(async () => {
      const original = labelFor(operationFor(attempt.change));
      const observe = () => observeSceneTimingReceipt(project, attempt.change, attempt.revision, attempt.requestId);
      let known = await observe();
      const saved = await refresh(project);
      if (timelineSelectionScope(saved) !== scope) throw new Error("Open the original project and branch to finish recovery.");
      const advanced = saved.revision > attempt.revision;
      if (!known && advanced) known = await observe();
      if (known) {
        if (!advanced) throw new Error("Refresh the saved project before using the original " + original + " receipt.");
        finishSceneTiming(window.localStorage, project, attempt);
        const change = attempt.change;
        const sceneId = change.type === "split_scene" ? change.right_scene_id : change.scene_id;
        const selected = saved.scenes.find(item => item.id === sceneId);
        setNotice("The original " + original + " was confirmed.");
        setPreview(null);
        dialog.current?.close();
        onSaved({ scope, revision: saved.revision, sceneId,
          cutAt: change.type === "split_scene" ? selected?.start : undefined });
      } else if (keepOriginal && advanced) {
        finishSceneTiming(window.localStorage, project, attempt, true);
        setPreview(null);
        setNotice("The original request was retained. You can prepare a " + original + " on the newer revision.");
        dialog.current?.close();
      } else {
        if (advanced) setCanSeparate(attempt.requestId);
        setFault("The original request has no verified " + original + " receipt.");
      }
    });
  };

  const showingPreview = preview !== null && attempts.length === 0;
  const closeButton = <Button size="compact" className="button compact scene-timing-close" disabled={actionBusy} onClick={() => {
    closePositionRead();
    dialog.current?.close();
  }}>Close</Button>;

  return <>
    {attempts.length > 0 ? <Button size="compact" data-film-timing-entry className="button compact" onClick={() => open(operationFor(attempts[0].change))}>
      Check scene {labelFor(operationFor(attempts[0].change))}
    </Button> : scene && <>
      <Button size="compact" className="button compact" onClick={() => open("split")}>
        <Scissors size={13} aria-hidden="true" /> Split scene
      </Button>
      <Button size="compact" data-film-timing-entry className="button compact" onClick={() => open("trim")}>Trim scene end</Button>
      <Button size="compact" className="button compact" onClick={() => open("history")}>Scene trim history</Button>
    </>}
    {notice && <span className="timeline-view-warning" role="status">{notice}</span>}
    <dialog ref={dialog} className="timeline-marker-dialog scene-timing-dialog" aria-labelledby="timeline-scene-timing-title"
      onCancel={event => {
        if (running.current) event.preventDefault();
        else closePositionRead();
      }}>
      <h2 id="timeline-scene-timing-title">{title}</h2>
      {scene && operation !== "history" && attempts.length === 0 && (
        <form className="scene-timing-address" onSubmit={event => {
          event.preventDefault();
          if (running.current || positionRead.current || !position.trim()) return;
          if (document.activeElement === positionSubmit.current) positionField.current?.focus();
          manualPreview.current = document.activeElement === positionField.current;
          void previewPosition(operation, position);
        }}>
          <label>
            {operation === "split" ? "Cut position" : "New scene end"}
            <input ref={positionField} value={position} maxLength={96} readOnly={busy}
              aria-invalid={positionFault ? true : undefined}
              aria-describedby={positionFault ? "scene-timing-position-fault" : undefined}
              onChange={event => {
                setPosition(event.target.value);
                setPreview(null);
                setPositionFault(null);
                setFault(null);
              }} />
          </label>
          <Button size="compact" ref={positionSubmit} type="submit" className="button compact" aria-disabled={busy || !position.trim()}>
            {operation === "split" ? "Preview cut" : "Preview trim"}
          </Button>
        </form>
      )}
      {positionFault && <div className="scene-timing-position-advice">
        <p id="scene-timing-position-fault" className="scene-timing-position-fault" role="alert">{positionFault.message}</p>
        {arrivalFrame !== undefined && <Button size="compact" className="button compact" disabled={busy}
          onClick={() => {
            const address = formatFrameTimecode(arrivalFrame, rate, mode);
            setPosition(address);
            positionField.current?.focus();
            manualPreview.current = true;
            void previewPosition("split", address);
          }}>Preview fade end at {formatFrameTimecode(arrivalFrame, rate, mode)}</Button>}
      </div>}
      {busy && <p role="status">Checking the saved scene…</p>}
      {fault && <p id="scene-timing-fault" role="alert">{fault}</p>}
      {attempts.map(attempt => <div key={attempt.requestId} className="marker-recovery-list">
        <span>Original scene {labelFor(operationFor(attempt.change))} from revision {attempt.revision}</span>
        <Button size="compact" className="button compact" disabled={busy}
          onClick={() => check(attempt)}>Check original {labelFor(operationFor(attempt.change))}</Button>
        {canSeparate === attempt.requestId && <Button size="compact" className="button compact" disabled={busy}
          onClick={() => check(attempt, true)}>Keep original and close</Button>}
      </div>)}
      {operation === "history" && history && attempts.length === 0 && <div hidden={preview?.operation === "history"}>
        <div className="marker-recovery-list">
          {history.length === 0 && <p>No reversible trim was found in the last 64 revisions.</p>}
          {history.slice(0, 8).map(event => {
            const action = trimHistoryAction(event);
            return <div className="scene-trim-history-row" key={event.revision}>
              <Button size="compact" className="button compact" aria-label={`${action} at r${event.revision}`}
                disabled={busy} onClick={click => inspectTrim(event, click.currentTarget)}>
                <span>{action}</span><span className="scene-trim-revision">r{event.revision}</span>
              </Button>
              {historyFault?.revision === event.revision && <div className="scene-trim-preview-failure"
                role="group" aria-labelledby="trim-preview-unavailable" aria-describedby="trim-preview-reason"
                ref={trimPreviewFailure} tabIndex={-1}>
                <strong id="trim-preview-unavailable">Trim preview unavailable</strong>
                <p id="trim-preview-reason">{historyFault.message}</p>
              </div>}
            </div>;
          })}
        </div>
      </div>}
      {showingPreview && <section className="scene-timing-result" aria-labelledby="scene-timing-result-title">
        <header>
          <h3 id="scene-timing-result-title" className="scene-trim-preview-heading"
            tabIndex={-1} ref={previewHeading}>
            {preview.operation === "history"
              ? extendsScene ? "Restore the previous duration" : "Reapply the trim"
              : timingPreviewText[preview.operation]}
          </h3>
          <p><span>{scene?.name}</span><span>{formatEditorTimecode(seconds(preview.at), rate, mode)}</span></p>
        </header>
        {preview.operation === "split" ? <>
          <dl className="scene-timing-durations">
            <div><dt>{timingPreviewText.beforeCut}</dt><dd>{formatTimingDuration(preview.left_duration, rate, mode)}</dd></div>
            <div><dt>{timingPreviewText.continuation}</dt><dd>{formatTimingDuration(preview.right_duration, rate, mode)}</dd></div>
          </dl>
          {preview.moved_sound_effects > 0 && <div className="scene-timing-sound">
            <strong>{timingPreviewText.soundEffects}</strong>
            <p>{preview.moved_sound_effects === 1 ? timingPreviewText.soundOne : timingPreviewText.soundMany(preview.moved_sound_effects)}</p>
            {soundStarts.length > 0 && <details className="scene-timing-sound-starts">
              <summary><DisclosureChevron />{timingPreviewText.cueStartTimes}</summary>
              <ul>
                {soundStarts.map(cue => <li key={cue.id}>
                  <span>{cue.name}</span>
                  <span>{formatTimingDuration(parseBeatTime(cue.onset + "/30"), rate, mode)}</span>
                </li>)}
              </ul>
            </details>}
          </div>}
          {continuationVisibility?.length ? <div className="scene-timing-visibility">
            <strong>{timingPreviewText.continuationVisibility}</strong>
            <dl className="scene-timing-durations">
              {continuationVisibility.map(({ node_id, visible }) => <div key={node_id}>
                <dt>{scene?.nodes.find(node => node.id === node_id)?.name}</dt>
                <dd>{visible ? "Visible" : "Hidden"}</dd>
              </div>)}
            </dl>
          </div> : preview.animated_objects > 0 && <p>The continuation starts with the pose at the cut.</p>}
          <p>Objects stay editable. Beats keep their timing.</p>
        </> : <>
          <dl className="scene-timing-durations">
            <div><dt>{timingPreviewText.currentDuration}</dt><dd>{formatTimingDuration(preview.old_duration, rate, mode)}</dd></div>
            <div><dt>{timingPreviewText.newDuration}</dt><dd>{formatTimingDuration(preview.new_duration, rate, mode)}</dd></div>
          </dl>
          <p>{preview.shifted_scenes === 1 ? "1 following scene moves " + (extendsScene ? "later" : "earlier")
            : preview.shifted_scenes > 1 ? preview.shifted_scenes + " following scenes move " + (extendsScene ? "later" : "earlier")
            : "The scene sequence ends here."}</p>
          {Boolean(preview.animated_objects) && <p>{extendsScene ? "Restores the saved motion for " : "Trims motion for "}
            {preview.animated_objects} {preview.animated_objects === 1 ? "object" : "objects"}.</p>}
          {preview.operation === "history" && Boolean(preview.animated_objects) && <p>Edits to other properties stay as saved.</p>}
          <p>Audio and markers keep their absolute positions.</p>
        </>}
        {!current && <p role="alert">The saved scene changed. Open a new preview to continue.</p>}
        <div className="scene-trim-preview-actions">
          <Button variant="primary" size="compact" className="button button-primary compact" disabled={busy || !current}
            onClick={save}>{confirmLabel}</Button>
          {preview.operation === "history" && <Button size="compact" className="button compact" disabled={busy}
            onClick={returnToHistory}>Back to history</Button>}
          {closeButton}
        </div>
      </section>}
      {!showingPreview && closeButton}
    </dialog>
  </>;
}
