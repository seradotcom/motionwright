import { useEffect, useId, useMemo, useRef, useState } from "react";
import { freeSceneOf } from "../freeScene/freeScene";
import { codeEdit } from "../freeScene/freeSceneEdits";
import SceneStage, { type StageScene } from "../freeScene/SceneStage";
import { openScenes, type LostAdjustment, type ScenePage, type SceneProblem } from "../freeScene/scenePreview";
import { Pause, Play, X } from "../studioIcons";
import type { TimelineEdit } from "../timelineEdits";
import { seconds, type Project } from "../types";
import { Button, IconButton, ScrubSlider, SegmentedControl } from "../ui";
import { readSceneCodeProposal, type SceneLimits } from "./sceneCode";

const text = (reason: unknown) => typeof reason === "string" ? reason : reason instanceof Error ? reason.message : String(reason);
const clock = (value: number) => Math.floor(value / 60) + ":" + String(Math.floor(value % 60)).padStart(2, "0");
type Notes = { problems: readonly SceneProblem[]; lost: readonly LostAdjustment[] };
type Opened = { key: string; after: ScenePage[]; before: Map<string, ScenePage>; error: string | null };
const none: never[] = [];

/** What an agent wrote, playing, before any of it is saved. */
export default function SceneCodeReview({ project: saved, deliverableId, raw, limits, from, onApply, onDecline, onClose }: {
  project: Project;
  deliverableId: string | null;
  raw: string;
  limits?: SceneLimits;
  /** Who sent it. */
  from: string;
  onApply: (edit: TimelineEdit) => Promise<void>;
  onDecline?: () => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), title = useId();
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open && typeof element.showModal === "function") element.showModal();
    return () => element?.close?.();
  }, []);

  const [applying, setApplying] = useState(false);
  // While it is being saved, the proposal stays as it was reviewed.
  const reviewed = useRef(saved);
  if (!applying) reviewed.current = saved;
  const project = reviewed.current;

  const { proposal, refusal } = useMemo(() => {
    try { return { proposal: readSceneCodeProposal(raw, project, limits), refusal: null }; }
    catch (reason) { return { proposal: null, refusal: text(reason) }; }
  }, [raw, project, limits]);

  const key = project.id + ":" + project.generation + ":" + project.revision + ":" + deliverableId;
  const [opened, setOpened] = useState<Opened>({ key: "", after: [], before: new Map(), error: null });
  useEffect(() => {
    if (!proposal?.scenes.length || !deliverableId) return;
    let current = true;
    const earlier = proposal.scenes.flatMap(edit => edit.scene_id && freeSceneOf(project, edit.scene_id) ? [edit.scene_id] : []);
    Promise.all([
      openScenes(project, deliverableId, { changes: proposal.scenes }),
      earlier.length ? openScenes(project, deliverableId, { sceneIds: earlier }) : [],
    ]).then(([after, before]) => {
      if (current) setOpened({ key, after: after.filter(page => page.touched), before: new Map(before.map(page => [page.scene_id, page])), error: null });
    }, (reason: unknown) => { if (current) setOpened({ key, after: [], before: new Map(), error: text(reason) }); });
    return () => { current = false; };
  }, [proposal, deliverableId, key]); // eslint-disable-line react-hooks/exhaustive-deps

  const pages = proposal ? opened.after : none as ScenePage[], length = pages.reduce((total, page) => total + page.seconds, 0);
  const starts = pages.map((_, index) => pages.slice(0, index).reduce((total, page) => total + page.seconds, 0));
  const [time, setTime] = useState(0), [playing, setPlaying] = useState(false), [side, setSide] = useState<"after" | "before">("after");
  const [notes, setNotes] = useState<Record<string, Notes>>({});
  const at = Math.min(time, Math.max(0, length - 0.001));
  const index = Math.max(0, starts.filter(start => start <= at).length - 1);
  const page = pages[index] ?? null, local = page ? at - starts[index]! : 0;
  useEffect(() => {
    if (!playing || !length) return;
    let frame = 0, last = performance.now();
    const step = (now: number) => {
      const passed = (now - last) / 1000;
      last = now;
      setTime(value => {
        if (value + passed < length) return value + passed;
        setPlaying(false);
        return length;
      });
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [playing, length]);

  const before = page ? opened.before.get(page.scene_id) : undefined;
  const showsBefore = side === "before" && before;
  const stage = (item: ScenePage | null | undefined, version: string): StageScene | null => item ? {
    page: item, codeVersion: item.scene_id + ":" + version, adjustments: freeSceneOf(project, item.scene_id)?.adjustments ?? none,
  } : null;
  const editOf = (item: ScenePage) => proposal!.scenes[item.touched!.index];
  const describe = (item: ScenePage) => {
    const scene = project.scenes.find(own => own.id === item.scene_id), length = scene ? seconds(scene.duration) : null;
    return item.touched!.is_new ? "New, " + clock(item.seconds) : length !== null && Math.abs(length - item.seconds) > 0.001
      ? "Changed, from " + clock(length) + " to " + clock(item.seconds) : opened.before.has(item.scene_id) ? "Changed" : "First version";
  };
  const seek = (value: number) => { setPlaying(false); setTime(value); };
  const ready = opened.key === key && pages.length > 0 && !opened.error;

  return <dialog ref={dialog} className="scene-code-dialog scene-review" aria-labelledby={title}
    onCancel={event => { event.preventDefault(); onClose(); }} onKeyDown={event => event.stopPropagation()}>
    <header>
      <h2 id={title}>{from}</h2>
      {before && <SegmentedControl label="Show" value={side} onChange={setSide}
        items={[{ value: "before", label: "Now" }, { value: "after", label: "Proposed" }]} />}
      <IconButton icon={X} label="Close" onClick={onClose} />
    </header>
    <div className="scene-versions">
      <ul aria-label="Scenes in this proposal">{pages.map((item, position) => {
        const found = notes[item.scene_id], lost = [...(found?.lost ?? []).map(entry => entry.label), ...item.touched!.lost_controls];
        return <li key={item.scene_id}>
          <Button size="compact" variant="ghost" aria-current={position === index || undefined} onClick={() => seek(starts[position]!)}>
            <span><strong>{item.name}</strong><small>{describe(item)}</small>
              {editOf(item)?.note && <small>{editOf(item)!.note}</small>}
              {item.problem && <small className="scene-review-warning">Cannot be shown</small>}
              {lost.length > 0 && <small className="scene-review-warning">Your changes to {[...new Set(lost)].join(", ")} no longer fit</small>}</span>
          </Button>
        </li>;
      })}</ul>
      <section aria-label="Result">
        {proposal && <p className="scene-review-reason">{proposal.rationale}</p>}
        {proposal && proposal.refused.length > 0 && <div className="scene-review-refused" role="status">
          <strong>{proposal.refused.length === 1 ? "One part is outside your limits and will not be applied" : proposal.refused.length + " parts are outside your limits and will not be applied"}</strong>
          <ul>{proposal.refused.map((item, position) => <li key={position}>{item.name}: {item.why}</li>)}</ul>
        </div>}
        {refusal || opened.error ? <p role="alert">{refusal ?? opened.error}</p>
          : !deliverableId ? <p role="alert">Add a video format in Deliver to see these scenes.</p>
            : <div className="scene-player">
              <div className="scene-player-pictures"><figure><div style={{ aspectRatio: page ? page.width + " / " + page.height : "16 / 9" }}>
                <SceneStage scene={showsBefore ? stage(before, "now") : stage(page, "proposed")} next={stage(pages[index + 1], "proposed")}
                  time={Math.min(local, (showsBefore ? before : page)?.seconds ?? 0)} playing={playing}
                  onState={state => { if (page && !showsBefore) setNotes(known => ({ ...known, [page.scene_id]: state })); }} />
              </div></figure></div>
              <div className="scene-player-clock">
                <IconButton icon={playing ? Pause : Play} label={playing ? "Pause" : "Play"} disabled={!length}
                  onClick={() => { if (!playing && time >= length) setTime(0); setPlaying(!playing); }} />
                <ScrubSlider aria-label="Time in the proposal" min={0} max={length || 1} step={0.01} value={at} reading={clock(at) + " / " + clock(length)}
                  disabled={!length} onChange={event => seek(Number(event.target.value))} />
              </div>
              {page && !showsBefore && (notes[page.scene_id]?.problems.length ?? 0) > 0 && <ul className="scene-code-problems" aria-label="Problems">
                {notes[page.scene_id]!.problems.slice(0, 10).map((problem, position) => <li key={position}>{problem.detail}</li>)}</ul>}
            </div>}
      </section>
      <footer>
        {onDecline && <Button variant="ghost" disabled={applying} onClick={onDecline}>Decline</Button>}
        <Button variant="primary" disabled={!ready || applying} onClick={() => {
          setApplying(true);
          onApply(codeEdit(project, "Apply the Agent's scenes", "agent", proposal!.scenes))
            .then(onClose, () => setApplying(false)); // The app already says why it was not saved.
        }}>{pages.length > 1 ? "Apply " + pages.length + " scenes" : "Apply"}</Button>
      </footer>
    </div>
  </dialog>;
}
