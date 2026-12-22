import { Download, LockKeyhole, Settings2 } from "./studioIcons";
import SceneBeatEditor from "./SceneBeatEditor";
import "./scene-details.css";
import { useRef, useState } from "react";
import type { Ref } from "react";
import { seconds, type Change, type Project, type RationalTime, type RendererKind, type Scene } from "./types";
import type { TimecodeMode } from "./timecode";
import { inspectorChange, useInspectorDraft, type InspectorChange, type InspectorField } from "./sceneInspectorDraft";
import FreeSceneInspector from "./freeScene/FreeSceneInspector";
import { freeSceneOf } from "./freeScene/freeScene";
import type { TimelineEdit } from "./timelineEdits";
import { Button, Disclosure, MenuRow, OverflowMenu, Switch } from "./ui";

const rendererAvailable = (project: Project, renderer: RendererKind) => {
  if (renderer === "remotion") {
    return project.extensions.some((extension) => extension.kind === "remotion-renderer" && extension.enabled && extension.rights_status === "cleared");
  }
  if (renderer === "manim-gl") {
    return project.extensions.some((extension) => extension.kind === "manim-gl-renderer" && extension.enabled && extension.rights_status === "cleared");
  }
  return true;
};

interface SceneInspectorProps {
  project: Project; scene: Scene | null;
  panelRef?: Ref<HTMLElement>;
  commit: (change: Change) => Promise<void>;
  commitScene: (change: Change) => Promise<Project>;
  commitBeat: (change: Change) => Promise<Project>;
  commitSceneEdit?: (edit: TimelineEdit) => Promise<void>;
  /** The format the picture is shown in. */
  deliverableId?: string | null;
  rate: RationalTime; mode: TimecodeMode; rendererLabels: Record<RendererKind, string>;
}
export default function SceneInspector(props: SceneInspectorProps) {
  if (!props.scene) return <aside ref={props.panelRef} tabIndex={-1} className="inspector scene-details" aria-label="Scene details">
    <div className="empty-workspace"><Settings2 size={24} /><strong>Nothing selected</strong>
      <span>Select a scene to see and change its details.</span></div>
  </aside>;
  return <SelectedSceneInspector {...props} scene={props.scene} />;
}
function SelectedSceneInspector({ project, scene, commit, commitScene, commitBeat, commitSceneEdit, deliverableId, rate, mode, rendererLabels, panelRef }:
  SceneInspectorProps & { scene: Scene }) {
  const editor = useInspectorDraft(project, scene.id, commitScene);
  const candidate = (field: InspectorField): { change: InspectorChange | null; error: string | null } => {
    if (!editor.draft.dirty[field]) return { change: null, error: null };
    try { return { change: inspectorChange(editor.draft, project, field), error: null }; }
    catch (reason) { return { change: null, error: reason instanceof Error ? reason.message : String(reason) }; }
  };
  const objective = candidate("objective"), duration = candidate("duration");

  const free = freeSceneOf(project, scene.id);
  const resource = "scene:" + scene.id;
  const locks = project.locks.filter((lock) => lock.resource === resource);
  const timingLocked = locks.some((lock) => lock.kind === "timing");
  const contentLocked = locks.some((lock) => lock.kind === "content");
  const positionLocked = locks.some((lock) => lock.kind === "position");
  const rendererLocked = locks.some(lock => lock.kind === "renderer");
  const rendererSource = JSON.stringify([project.id, project.generation, project.active_branch, project.revision, scene.id]);
  const [rendererChoice, setRendererChoice] = useState<{ source: string; value: RendererKind } | null>(null);
  const [savingRenderer, setSavingRenderer] = useState(false);
  const rendererSelect = useRef<HTMLSelectElement>(null);
  const proposedRenderer = rendererChoice?.source === rendererSource && !rendererLocked
    && rendererAvailable(project, rendererChoice.value) ? rendererChoice.value : null;

  const applyRendererChange = async () => {
    if (!proposedRenderer || savingRenderer) return;
    setSavingRenderer(true);
    setRendererChoice(null);
    try {
      await commit({ type: "set_scene_renderer", scene_id: scene.id, renderer: proposedRenderer });
    } finally {
      setSavingRenderer(false);
    }
  };
  const moreNeeded = rendererLocked || proposedRenderer !== null;
  const [moreChoice, setMoreChoice] = useState<boolean | null>(null);
  const moreOpen = moreChoice ?? moreNeeded;
  const setMoreOpen = (value: boolean) => { if (value !== moreOpen) setMoreChoice(value); };
  const recoveryNeeded = Boolean(editor.storageError || editor.error || editor.notice || editor.saving
    || editor.stale || editor.unknown);

  const anyLock = locks.length > 0;
  const lockedParts = [contentLocked && "content", timingLocked && "timing", positionLocked && "position", rendererLocked && "renderer"]
    .filter((part): part is string => Boolean(part));
  const lockLine = lockedParts.length === 0 ? null
    : sentenceCase(joinWords(lockedParts)) + (lockedParts.length === 1 ? " is" : " are") + " locked.";
  const lockKinds = [
    { kind: "content", label: "Content", detail: "Objective, beats and objects stay as they are.", note: "Protected from content edits" },
    { kind: "timing", label: "Timing", detail: "Duration and beats stay as they are.", note: "Protected timing" },
    { kind: "position", label: "Position", detail: "The scene keeps its place in the sequence.", note: "Protected position" },
  ] as const;

  return (
    <aside ref={panelRef} tabIndex={-1} className="inspector scene-details" aria-label="Scene details">
      <header className="scene-details-head">
        <span className="scene-details-eyebrow">Scene</span>
        <h2 className="scene-details-name" data-studio-tooltip={scene.name}><span>{scene.name}</span>
          {anyLock && <LockKeyhole size={13} className="scene-details-lock" aria-label={lockLine ?? "Locked"} role="img" />}</h2>
        <select
          id="scene-status"
          className="scene-details-status"
          aria-label="Scene status"
          data-studio-tooltip="Review state. Approved scenes can be delivered."
          data-status={scene.status}
          value={scene.status}
          onChange={(event) => commit({
            type: "set_scene_status",
            scene_id: scene.id,
            status: event.target.value as Scene["status"],
          })}
        >
          <option value="draft">Draft</option>
          <option value="review">Review</option>
          <option value="approved">Approved</option>
          <option value="needs_work">Needs work</option>
        </select>
        <OverflowMenu label="Scene details actions">
          <MenuRow icon={Download} label="Export scene details" onClick={editor.download} />
        </OverflowMenu>
      </header>
      {lockLine && <p className="scene-details-lockline" id="scene-timing-lock">{lockLine}</p>}

      {recoveryNeeded && <section className="scene-details-notice" role="region" aria-label="Unsaved scene details">
        {editor.storageError && <p role="alert">{editor.storageError}</p>}
        {editor.error && <p role="alert">{editor.error}</p>}
        {editor.notice && <p role="status">{editor.notice}</p>}
        {editor.saving && <p role="status">Saving. You can keep typing; nothing you type is lost.</p>}
        {editor.stale && !editor.unknown && <div>
          <p>This scene changed while you were typing. Your text is kept.</p>
          <Button size="compact" variant="secondary" disabled={editor.busy || !!editor.storageError}
            onClick={editor.advance}>Keep my text on the new version</Button>
        </div>}
        {editor.unknown && <div role="region" aria-label="Unconfirmed save">
          <p>This change may not have been saved. Check the saved scene before trying again. Nothing is sent twice.</p>
          <Button size="compact" variant="secondary" disabled={editor.busy || editor.reviewing}
            onClick={() => void editor.readOutcome()}>Check the saved scene</Button>
          {editor.outcome && <div role="region" aria-label="Saved scene check">
            <p>Checked the saved scene at r{editor.outcome.project.revision}.
              Matching values alone do not identify or acknowledge the original request.</p>
            <p>Versions with the same values: {editor.outcome.matchingValueRevisions.map(value => "r" + value).join(", ") || "none"}.</p>
            <Button size="compact" variant="secondary" disabled={editor.busy || !!editor.storageError}
              onClick={editor.separateIntent}>Keep my attempt and start a new edit</Button>
          </div>}
        </div>}
        {editor.storageError && <Button size="compact" variant="secondary" onClick={editor.retryBackup}>Save a recovery copy again</Button>}
      </section>}

      {free && <FreeSceneInspector key={free.scene_id} project={project} free={free} deliverableId={deliverableId ?? null}
        sceneSeconds={seconds(scene.duration)} commitEdit={contentLocked ? undefined : commitSceneEdit} />}

      <section className="inspector-section scene-details-objective">
        <label className="inspector-section-title" htmlFor="scene-objective">Objective</label>
        <textarea id="scene-objective" aria-label="Scene details objective" placeholder="What this scene must achieve"
          value={editor.draft.raw.objective} onChange={(event) => editor.edit("objective", event.target.value)} rows={3} disabled={contentLocked} />
        <div className="scene-details-row-end">
          {objective.error && <p role="status">{objective.error}</p>}
          <Button size="compact"
            disabled={editor.blocked || contentLocked || !objective.change}
            onClick={() => { if (objective.change) void editor.submit(objective.change); }}
          >
            Save objective
          </Button>
        </div>
      </section>

      <section className="inspector-section scene-details-duration">
        <label className="inspector-section-title" htmlFor="scene-duration">Duration</label>
        <div className="inline-save-field compact-inline">
          <input
            id="scene-duration"
            aria-label="Scene duration seconds"
            aria-describedby={timingLocked ? "scene-timing-lock" : "scene-duration-help"}
            type="text"
            inputMode="decimal"
            value={editor.draft.raw.duration}
            disabled={timingLocked}
            onChange={(event) => editor.edit("duration", event.target.value)}
          />
          <Button size="compact" aria-label="Apply duration"
            data-studio-tooltip="Change the length. Later scenes move with it and voice timing is kept."
            disabled={editor.blocked || timingLocked || !duration.change}
            onClick={() => { if (duration.change) void editor.submit(duration.change); }}
          >
            Apply
          </Button>
        </div>
        {duration.error && <p role="status">{duration.error}</p>}
        <p className={"renderer-note inspector-duration-help" + (editor.draft.dirty.duration ? " is-editing" : "")}
          id="scene-duration-help">
          Seconds or a fraction. Later scenes move with it.
        </p>
      </section>

      <section className="inspector-section scene-details-beats">
        <SceneBeatEditor
          project={project}
          scene={scene}
          contentLocked={contentLocked}
          timingLocked={timingLocked}
          commit={commitBeat}
          rate={rate}
          mode={mode}
        />
      </section>

      <Disclosure className="inspector-section scene-details-more" aria-label="More scene settings"
        open={moreOpen} onToggle={event => setMoreOpen(event.currentTarget.open)} summary="More">
        {!free && <div className="scene-details-field">
          <label className="field-label" htmlFor="renderer">Renderer</label>
          <select
            id="renderer"
            ref={rendererSelect}
            value={proposedRenderer ?? scene.renderer}
            disabled={rendererLocked || savingRenderer}
            onChange={event => {
              const value = event.target.value as RendererKind;
              setMoreChoice(true);
              setRendererChoice(value === scene.renderer ? null : { source: rendererSource, value });
            }}
          >
            {Object.entries(rendererLabels).filter(([value]) => value !== "web").map(([value, label]) => {
              const renderer = value as RendererKind;
              const available = rendererAvailable(project, renderer);
              return (
                <option key={value} value={value} disabled={!available}>
                  {label}{available ? "" : " (turn it on in Settings)"}
                </option>
              );
            })}
          </select>
          <p className="renderer-note">The engine that draws this scene.</p>
        </div>}
        {proposedRenderer && <section className="renderer-change-review" aria-label="Review renderer change">
          <strong>{rendererLabels[scene.renderer]} to {rendererLabels[proposedRenderer]}</strong>
          <p>Canvas objects and timing stay editable. Review the new renderer's output before using it in a cut.</p>
          {proposedRenderer === "blender" && scene.nodes.some(node => node.kind === "text") &&
            <p>Canvas text needs a separate realization for Blender.</p>}
          <div className="renderer-change-actions">
            <Button size="compact" onClick={() => void applyRendererChange()}>Apply renderer change</Button>
            <Button size="compact" variant="ghost" onClick={() => {
              setRendererChoice(null);
              rendererSelect.current?.focus();
            }}>Cancel renderer change</Button>
          </div>
        </section>}
        <fieldset className="scene-details-locks">
          <legend className="field-label">Locks</legend>
          {lockKinds.map(({ kind, label, detail, note }) => {
            const lock = locks.find(item => item.kind === kind);
            return <label className="scene-details-lock-row" key={kind} data-studio-tooltip={lock?.note || undefined}>
              <span><strong>{label}</strong><small>{detail}</small></span>
              <Switch aria-label={"Lock " + kind} checked={Boolean(lock)}
                onChange={() => void commit(lock ? { type: "remove_lock", lock_id: lock.id } : { type: "set_lock", resource, kind, note })} />
            </label>;
          })}
          {rendererLocked && <p className="renderer-note"><LockKeyhole size={13} aria-hidden="true"/>The renderer is locked.</p>}
        </fieldset>
      </Disclosure>
    </aside>
  );
}

function joinWords(words: string[]) {
  return words.length < 2 ? words.join("") : words.slice(0, -1).join(", ") + " and " + words[words.length - 1];
}
function sentenceCase(text: string) { return text.charAt(0).toUpperCase() + text.slice(1); }
