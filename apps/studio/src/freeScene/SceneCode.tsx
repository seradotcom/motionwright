import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { TimelineEdit } from "../timelineEdits";
import type { Project } from "../types";
import { Button, Field, IconButton, ScrubSlider, SegmentedControl, TextInput } from "../ui";
import { Pause, Play, Plus, Trash2, X } from "../studioIcons";
import { versionAuthor, versionTitle, type FreeScene, type FreeSceneCodeEdit, type FreeSceneVersion } from "./freeScene";
import { codeEdit, versionEdit } from "./freeSceneEdits";
import SceneStage, { type StageScene } from "./SceneStage";
import { canOpenScenes, openScenes, type ScenePage, type SceneProblem } from "./scenePreview";
import { codeVersionOf } from "./useScenePages";

/** Files being written, kept while the Studio is open so closing the window loses nothing. */
interface CodeDraft { base: number; files: Record<string, string | null> }
const drafts = new Map<string, CodeDraft>();

const reasonText = (reason: unknown) => typeof reason === "string" ? reason
  : reason instanceof Error ? reason.message : "This scene could not be opened.";
const isPath = (path: string) => /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/.test(path);

export const draftChange = (version: FreeSceneVersion, files: CodeDraft["files"]): FreeSceneCodeEdit | null => {
  const saved = new Map(version.source.files.map(file => [file.path, file.text]));
  const written = Object.entries(files).flatMap(([path, text]) => text !== null && saved.get(path) !== text ? [{ path, text }] : []);
  const removed = Object.entries(files).flatMap(([path, text]) => text === null && saved.has(path) ? [path] : []);
  return written.length || removed.length
    ? { ...(written.length ? { files: written } : {}), ...(removed.length ? { remove_files: removed } : {}) } : null;
};

export default function SceneCode({ project, free, deliverableId, commitEdit }: {
  project: Project; free: FreeScene; deliverableId: string | null; commitEdit?: (edit: TimelineEdit) => Promise<void>;
}) {
  const [view, setView] = useState<"code" | "versions" | null>(null);
  const waiting = draftChange(free.current, drafts.get(project.id + free.scene_id)?.files ?? {}) !== null;
  return <div className="scene-code-actions">
    <Button size="compact" onClick={() => setView("code")}>{waiting ? "Continue editing" : "Edit code"}</Button>
    <Button size="compact" variant="ghost" disabled={!free.previous?.length} onClick={() => setView("versions")}>Versions</Button>
    {view && <SceneCodeDialog project={project} free={free} deliverableId={deliverableId} commitEdit={commitEdit}
      view={view} onView={setView} onClose={() => setView(null)} />}
  </div>;
}

function SceneCodeDialog({ project, free, deliverableId, commitEdit, view, onView, onClose }: {
  project: Project; free: FreeScene; deliverableId: string | null; commitEdit?: (edit: TimelineEdit) => Promise<void>;
  view: "code" | "versions"; onView: (view: "code" | "versions") => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), title = useId();
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open && typeof element.showModal === "function") element.showModal();
    return () => element?.close?.();
  }, []);
  const name = project.scenes.find(scene => scene.id === free.scene_id)?.name ?? "Scene";
  return <dialog ref={dialog} className="scene-code-dialog" aria-labelledby={title}
    onCancel={event => { event.preventDefault(); onClose(); }} onKeyDown={event => event.stopPropagation()}
    onPointerDown={event => event.stopPropagation()}>
    <header>
      <h2 id={title}>{name}</h2>
      <SegmentedControl label="Show" value={view} onChange={onView}
        items={[{ value: "code", label: "Code" }, { value: "versions", label: "Versions" }]} />
      <IconButton icon={X} label="Close" onClick={onClose} />
    </header>
    {view === "code" ? <CodeEditor project={project} free={free} deliverableId={deliverableId} commitEdit={commitEdit} />
      : <Versions project={project} free={free} deliverableId={deliverableId} commitEdit={commitEdit} />}
  </dialog>;
}

interface PartProps { project: Project; free: FreeScene; deliverableId: string | null; commitEdit?: (edit: TimelineEdit) => Promise<void> }

function CodeEditor({ project, free, deliverableId, commitEdit }: PartProps) {
  const key = project.id + free.scene_id;
  const [draft, setDraft] = useState<CodeDraft>(() => drafts.get(key) ?? { base: free.current.number, files: {} });
  const [path, setPath] = useState(free.current.source.entry);
  const [adding, setAdding] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const update = (files: CodeDraft["files"]) => {
    const next = { base: draft.base, files };
    drafts.set(key, next);
    setDraft(next);
  };
  const discard = () => { drafts.delete(key); setDraft({ base: free.current.number, files: {} }); };

  const source = free.current.source;
  const saved = new Map(source.files.map(file => [file.path, file.text]));
  const paths = [...new Set([...saved.keys(), ...Object.keys(draft.files)])].filter(item => draft.files[item] !== null).sort();
  const open = paths.includes(path) ? path : source.entry;
  const text = draft.files[open] ?? saved.get(open) ?? "";
  const change = useMemo(() => draftChange(free.current, draft.files), [free, draft]);
  const newPath = adding?.trim() ?? "";
  const addable = isPath(newPath) && !paths.includes(newPath);

  const [page, setPage] = useState<ScenePage | null>(null), [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<readonly SceneProblem[]>([]);
  useEffect(() => {
    if (!deliverableId || !canOpenScenes()) return;
    let current = true;
    const timer = window.setTimeout(() => {
      openScenes(project, deliverableId, {
        sceneIds: [free.scene_id],
        changes: change ? [{ scene_id: free.scene_id, version: free.current.number, code: change }] : [],
      }).then(pages => {
        if (!current) return;
        setError(null);
        setPage(pages.find(item => item.scene_id === free.scene_id) ?? null);
      }, (reason: unknown) => { if (current) setError(reasonText(reason)); });
    }, change ? 600 : 0);
    return () => { current = false; window.clearTimeout(timer); };
  }, [project, deliverableId, free, change]);

  const save = async () => {
    if (!change || !commitEdit) return;
    setSaving(true);
    try {
      await commitEdit(codeEdit(project, "Edit the code", "person",
        [{ scene_id: free.scene_id, version: free.current.number, note: note.trim() || "Edited by hand", code: change }]));
      drafts.delete(key);
      setNote("");
      setDraft({ base: free.current.number + 1, files: {} });
    } catch { /* the app already says why it was not saved, and the draft stays */ }
    finally { setSaving(false); }
  };

  return <div className="scene-code-editor">
    <nav aria-label="Files">
      {paths.map(item => <div key={item} className="scene-file">
        <Button size="compact" variant="ghost" aria-current={item === open || undefined} onClick={() => setPath(item)}>
          {item}{draft.files[item] !== undefined && draft.files[item] !== saved.get(item) ? " (edited)" : ""}</Button>
        {item !== source.entry && <IconButton icon={Trash2} size="sm" label={"Remove " + item} onClick={() => {
          const { [item]: _, ...rest } = draft.files;
          update(saved.has(item) ? { ...rest, [item]: null } : rest);
        }} />}
      </div>)}
      {adding === null ? <Button size="compact" variant="ghost" onClick={() => setAdding("")}><Plus size={14} aria-hidden="true" />New file</Button>
        : <form onSubmit={event => {
          event.preventDefault();
          if (!addable) return;
          update({ ...draft.files, [newPath]: "" });
          setPath(newPath);
          setAdding(null);
        }}>
          <Field label="File name"><TextInput autoFocus value={adding} placeholder="style.css" spellCheck={false}
            onChange={event => setAdding(event.target.value)} /></Field>
          <Button size="compact" type="submit" disabled={!addable}>Add</Button>
          <Button size="compact" variant="ghost" onClick={() => setAdding(null)}>Cancel</Button>
        </form>}
    </nav>
    <textarea className="scene-code-text" aria-label={"Code of " + open} value={text} spellCheck={false} wrap="off" autoCapitalize="off"
      onChange={event => update({ ...draft.files, [open]: event.target.value })}
      onKeyDown={event => {
        // Shift+Tab still leaves the editor.
        if (event.key === "Tab" && !event.shiftKey) { event.preventDefault(); document.execCommand("insertText", false, "  "); }
        if (event.key.toLowerCase() === "s" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void save(); }
      }} />
    <section aria-label="Result">
      <Player scenes={[page && { page, codeVersion: change ? free.scene_id + ":draft" : codeVersionOf(project, free.scene_id),
        adjustments: free.adjustments ?? [] }]} labels={[]} onProblems={setProblems} />
      {error && <p role="alert">{error}</p>}
      {problems.length > 0 && <ul className="scene-code-problems" aria-label="Problems">
        {problems.slice(0, 20).map((problem, index) => <li key={index}>{problem.detail}</li>)}</ul>}
    </section>
    <footer>
      {change && draft.base !== free.current.number && <p role="status">This scene changed after you started.
        Saving puts the files you edited over version {free.current.number}.</p>}
      <TextInput aria-label="What changed" placeholder="What changed" value={note} maxLength={200} onChange={event => setNote(event.target.value)} />
      <Button variant="ghost" disabled={!change || saving} onClick={discard}>Discard changes</Button>
      <Button variant="primary" disabled={!change || saving || !commitEdit} onClick={() => void save()}>Save version</Button>
    </footer>
  </div>;
}

function Versions({ project, free, deliverableId, commitEdit }: PartProps) {
  const earlier = [...free.previous ?? []].reverse();
  const [chosen, setChosen] = useState(earlier[0]?.number ?? null);
  const version = earlier.find(item => item.number === chosen) ?? earlier[0] ?? null;
  const [state, setState] = useState<{ number: number; pages: (ScenePage | null)[]; error: string | null }>({ number: 0, pages: [], error: null });
  const [saving, setSaving] = useState(false);
  const number = version?.number ?? null;
  useEffect(() => {
    if (!deliverableId || number === null || !canOpenScenes()) return;
    let current = true;
    const read = (version?: number) => openScenes(project, deliverableId, { sceneIds: [free.scene_id], version })
      .then(pages => pages.find(item => item.scene_id === free.scene_id) ?? null);
    Promise.all([read(number), read()]).then(pages => { if (current) setState({ number, pages, error: null }); },
      (reason: unknown) => { if (current) setState({ number, pages: [], error: reasonText(reason) }); });
    return () => { current = false; };
  }, [project, deliverableId, free, number]);
  if (!version) return <div className="scene-versions"><p>This scene has only one version.</p></div>;
  const stage = (page: ScenePage | null | undefined, number: number): StageScene | null =>
    page ? { page, codeVersion: free.scene_id + ":" + number, adjustments: free.adjustments ?? [] } : null;
  const pages = state.number === version.number ? state.pages : [];
  return <div className="scene-versions">
    <ul aria-label="Earlier versions">{earlier.map(item => <li key={item.number}>
      <Button size="compact" variant="ghost" aria-pressed={item.number === version.number} onClick={() => setChosen(item.number)}>
        <span><strong>{versionTitle(item)}</strong><small>Version {item.number}, {versionAuthor(item)}</small></span></Button>
    </li>)}</ul>
    <section aria-label="Comparison">
      <Player scenes={[stage(pages[0], version.number), stage(pages[1], free.current.number)]}
        labels={["Version " + version.number, "Now, version " + free.current.number]} />
      {state.error && <p role="alert">{state.error}</p>}
    </section>
    <footer>
      <Button variant="primary" disabled={!commitEdit || saving} onClick={() => {
        setSaving(true);
        commitEdit?.(versionEdit(project, free.scene_id, version.number)).catch(() => undefined).finally(() => setSaving(false));
      }}>Bring back version {version.number}</Button>
    </footer>
  </div>;
}

/** Plays one scene, or two at the same moment. */
export function Player({ scenes, labels, onProblems }: {
  scenes: readonly (StageScene | null)[]; labels: readonly string[]; onProblems?: (problems: readonly SceneProblem[]) => void;
}) {
  const [time, setTime] = useState(0), [playing, setPlaying] = useState(false);
  const length = Math.max(0, ...scenes.map(scene => scene?.page.seconds ?? 0));
  const shown = Math.min(time, length);
  const ratio = scenes.find(Boolean)?.page;
  useEffect(() => {
    if (!playing || !length) return;
    let frame = 0, before = performance.now();
    const step = (now: number) => {
      const passed = (now - before) / 1000;
      before = now;
      setTime(value => (value + passed) % length);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [playing, length]);
  return <div className="scene-player">
    <div className="scene-player-pictures">{scenes.map((scene, index) => <figure key={index}>
      {labels[index] && <figcaption>{labels[index]}</figcaption>}
      <div style={{ aspectRatio: ratio ? ratio.width + " / " + ratio.height : "16 / 9" }}>
        <SceneStage scene={scene} time={Math.min(shown, scene?.page.seconds ?? 0)} playing={playing && shown < (scene?.page.seconds ?? 0)}
          onState={index === 0 && onProblems ? state => onProblems(state.problems) : undefined} />
      </div>
    </figure>)}</div>
    <div className="scene-player-clock">
      <IconButton icon={playing ? Pause : Play} label={playing ? "Pause" : "Play"} disabled={!length} onClick={() => setPlaying(!playing)} />
      <ScrubSlider aria-label="Time in the scene" min={0} max={length || 1} step={0.01} value={shown} reading={shown.toFixed(1) + " s"} disabled={!length}
        onChange={event => { setPlaying(false); setTime(Number(event.target.value)); }} />
    </div>
  </div>;
}
