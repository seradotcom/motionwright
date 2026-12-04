import { ArrowUp, BookOpen, RotateCw } from "./studioIcons";
import { useEffect, useId, useRef, useState } from "react";
import { ProjectReadSupersededError } from "./projectMutation";
import {
  PROJECT_NODE_PAGE_SIZE, PROJECT_SCENE_PAGE_SIZE, readProjectionNodes, readProjectionScenes,
  type ProjectionNodeCursor, type ProjectionNodePage, type ProjectionSceneCursor, type ProjectionSceneRef, type ProjectionSceneSummary, type StudioProjectView,
} from "./projectProjection";
import type { RelationKind } from "./types";
import "./project-projection-workspace.css";

interface Props {
  view: Extract<StudioProjectView, { kind: "projection" }>;
  busy: boolean;
  libraryOpen: boolean;
  rendererLabels: Record<ProjectionSceneSummary["renderer"], string>;
  notice: string | null;
  read: <R>(load: () => Promise<R>, publish: (result: R) => void) => Promise<R>;
  returningToEditor?: boolean;
  onLibrary: () => void;
  onReload: () => Promise<void>;
  onOpenEditor: (scene?: ProjectionSceneRef) => Promise<void>;
}
const relationLabels: Record<RelationKind, string> = {
  align_left: "Aligned left to",
  align_center_x: "Horizontally centered on",
  align_right: "Aligned right to",
  align_top: "Aligned to the top of",
  align_center_y: "Vertically centered on",
  align_bottom: "Aligned to the bottom of",
  follow: "Follows",
  attach: "Attached to",
};

function range(label: string, start: number, length: number, total: number): string {
  return label + " " + (length ? start + 1 : 0) + "–" + (start + length) + " of " + total;
}

/** Bounded presentation of saved observations, never a partial editor Project. */
export default function ProjectProjectionWorkspace({ view, busy, libraryOpen, rendererLabels, notice, read, returningToEditor, onLibrary, onReload, onOpenEditor }: Props) {
  const [scenes, setScenes] = useState(view.scenes);
  const [selected, setSelected] = useState<ProjectionSceneSummary | null>(null);
  const [nodes, setNodes] = useState<ProjectionNodePage | null>(null);
  const [error, setError] = useState<{ message: string; surface: "page" | "scene" } | null>(null);
  const sceneTitleId = useId();
  const sceneOpenErrorId = useId();
  const pendingFocus = useRef<"project" | "scenes" | "nodes" | null>("project");
  const title = useRef<HTMLHeadingElement>(null);
  const sceneRange = useRef<HTMLHeadingElement>(null);
  const nodeRange = useRef<HTMLHeadingElement>(null);
  const sceneList = useRef<HTMLOListElement>(null);
  const nodeList = useRef<HTMLOListElement>(null);
  const nodePanel = useRef<HTMLElement>(null);
  const selectedScene = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    pendingFocus.current = "project";
    setScenes(view.scenes);
    setSelected(null);
    setNodes(null);
    setError(null);
  }, [view]);
  useEffect(() => {
    if (busy || libraryOpen || !pendingFocus.current) return;
    const destination = pendingFocus.current;
    const heading = destination === "scenes" ? sceneRange.current : destination === "nodes" ? nodeRange.current : title.current;
    if (!heading) return;
    pendingFocus.current = null;
    if (destination === "scenes" && sceneList.current) sceneList.current.scrollTop = 0;
    if (destination === "nodes" && nodeList.current) nodeList.current.scrollTop = 0;
    heading.focus({ preventScroll: true });
    if (destination === "nodes" && matchMedia("(max-width: 719px)").matches) {
      nodePanel.current?.scrollIntoView({ block: "start" });
    } else {
      heading.scrollIntoView({ block: "nearest" });
    }
  });
  const { head } = view;

  async function perform(operation: () => Promise<unknown>, surface: "page" | "scene" = "page"): Promise<void> {
    if (busy) return;
    setError(null);
    try { await operation(); }
    catch (reason) {
      if (reason instanceof ProjectReadSupersededError) return;
      setError({ message: reason instanceof Error ? reason.message : "This saved page could not be verified. The current view was preserved.", surface });
    }
  }
  const scenePage = (cursor: ProjectionSceneCursor | null) => perform(() => read(
    () => readProjectionScenes(head, cursor),
    page => { pendingFocus.current = "scenes"; setScenes(page); setSelected(null); setNodes(null); },
  ));
  const nodePage = (scene: ProjectionSceneSummary, cursor: ProjectionNodeCursor | null = null) => perform(() => read(
    () => readProjectionNodes(head, scene, cursor),
    page => { pendingFocus.current = "nodes"; setSelected(scene); setNodes(page); },
  ));
  const loadedNodes = new Map(nodes?.items.map(node => [node.id.toLowerCase(), node.name]) ?? []);
  const previousScenes = scenes.start_ordinal <= PROJECT_SCENE_PAGE_SIZE ? null
    : { identity: head.identity, next_ordinal: scenes.start_ordinal - PROJECT_SCENE_PAGE_SIZE };
  const previousNodes = nodes && selected && nodes.start_ordinal > PROJECT_NODE_PAGE_SIZE
    ? { identity: head.identity, scene: { ordinal: selected.ordinal, id: selected.id }, next_ordinal: nodes.start_ordinal - PROJECT_NODE_PAGE_SIZE }
    : null;

  return <section className="saved-pages" aria-label="Saved project pages">
    <header className="saved-pages-heading">
      <div>
        <p className="eyebrow">Saved pages</p>
        <h1 ref={title} tabIndex={-1}>{head.title}</h1>
        <p className="saved-pages-revision">Revision {head.identity.revision}</p>
      </div>
      <div className="saved-pages-actions">
        <button type="button" className="button" aria-disabled={busy} onClick={() => { if (!busy) onLibrary(); }}>
          <BookOpen size={15} aria-hidden="true" /> Open project library
        </button>
        <button type="button" className="button button-primary" aria-disabled={busy}
          onClick={() => void perform(onOpenEditor)}>{returningToEditor ? "Back to editor" : "Open editor"}</button>
      </div>
    </header>
    <div className="saved-pages-status">
      <button type="button" className="button saved-pages-reload" aria-disabled={busy} onClick={() => void perform(onReload)}>
        <RotateCw size={14} aria-hidden="true" /> Reload saved pages
      </button>
      {notice && <p role="status">{notice}</p>}
      {busy && <p role="status">Reading saved project…</p>}
      {error?.surface === "page" && <p className="saved-pages-error" role="alert">{error.message}</p>}
    </div>
    <div className="saved-pages-grid">
      <section className="saved-pages-panel" aria-label="Saved scenes">
        <div className="saved-pages-toolbar">
          <h2 ref={sceneRange} tabIndex={-1}>{range("Scenes", scenes.start_ordinal, scenes.items.length, scenes.total_scenes)}</h2>
          {(scenes.start_ordinal > 0 || scenes.next_cursor) && <nav className="saved-pages-actions" aria-label="Scene pages">
            <button type="button" className="button" disabled={scenes.start_ordinal === 0} aria-disabled={busy || scenes.start_ordinal === 0}
              onClick={() => void scenePage(previousScenes)}>Previous scenes</button>
            <button type="button" className="button" disabled={!scenes.next_cursor} aria-disabled={busy || !scenes.next_cursor}
              onClick={() => void scenePage(scenes.next_cursor)}>Next scenes</button>
          </nav>}
        </div>
        {!scenes.items.length ? <p className="saved-pages-empty">No saved scenes.</p> :
          <ol ref={sceneList} className="saved-pages-list" role="list" start={scenes.start_ordinal + 1} aria-label="Loaded scene summaries">
            {scenes.items.map(scene => <li key={scene.id}>
              <button type="button" className="saved-scene-row" ref={selected?.id === scene.id ? selectedScene : undefined}
                aria-label={"View nodes of " + scene.name} aria-pressed={selected?.id === scene.id} aria-disabled={busy}
                onClick={() => void nodePage(scene)}>
                <strong>{scene.name}</strong>
                <span className="saved-scene-facts">
                  <span>{rendererLabels[scene.renderer]}</span><span>{scene.status}</span>
                  <span>{scene.beat_count} {scene.beat_count === 1 ? "beat" : "beats"}</span>
                  <span>{scene.node_count} {scene.node_count === 1 ? "node" : "nodes"}</span>
                </span>
              </button>
              <details className="saved-scene-time">
                <summary>Exact timing</summary>
                <dl>
                  <div><dt>Start</dt><dd>{scene.start.num}/{scene.start.den} s</dd></div>
                  <div><dt>Duration</dt><dd>{scene.duration.num}/{scene.duration.den} s</dd></div>
                </dl>
              </details>
            </li>)}
          </ol>}
      </section>
      <section className="saved-pages-panel" aria-label="Saved nodes" ref={nodePanel}>
        {!selected || !nodes ? <div className="saved-pages-empty">
          <h2>Choose a saved scene</h2>
          <p>Its nodes will appear here.</p>
        </div> : <>
          <div className="saved-pages-toolbar">
            <div>
              <h2 id={sceneTitleId}>{selected.name}</h2>
              <h3 ref={nodeRange} tabIndex={-1}>{range("Nodes", nodes.start_ordinal, nodes.items.length, nodes.total_nodes)}</h3>
              <div className="saved-pages-actions saved-scene-open-actions">
                <button type="button" className="button saved-pages-back" onClick={() => {
                  selectedScene.current?.focus({ preventScroll: true });
                  selectedScene.current?.scrollIntoView({ block: "nearest" });
                }}><ArrowUp size={14} aria-hidden="true" /> Back to selected scene</button>
                <button type="button" className="button" aria-describedby={error?.surface === "scene" ? sceneTitleId + " " + sceneOpenErrorId : sceneTitleId} aria-disabled={busy}
                  onClick={() => void perform(() => onOpenEditor(selected), "scene")}>Open scene in editor</button>
              </div>
              {error?.surface === "scene" && <p id={sceneOpenErrorId} className="saved-pages-error saved-scene-open-error" role="alert">{error.message}</p>}
            </div>
            {(nodes.start_ordinal > 0 || nodes.next_cursor) && <nav className="saved-pages-actions" aria-label="Node pages">
              <button type="button" className="button" disabled={nodes.start_ordinal === 0} aria-disabled={busy || nodes.start_ordinal === 0}
                onClick={() => void nodePage(selected, previousNodes)}>Previous nodes</button>
              <button type="button" className="button" disabled={!nodes.next_cursor} aria-disabled={busy || !nodes.next_cursor}
                onClick={() => void nodePage(selected, nodes.next_cursor)}>Next nodes</button>
            </nav>}
          </div>
          {!nodes.items.length ? <p className="saved-pages-empty">No saved nodes in this scene.</p> :
            <ol ref={nodeList} className="saved-pages-list" role="list" start={nodes.start_ordinal + 1} aria-label="Loaded saved nodes">
              {nodes.items.map(node => {
                const relations = node.relations.slice(0, 8);
                const links = [
                  ...(node.parent_id ? [{ key: "parent", label: "Parent", id: node.parent_id }] : []),
                  ...relations.map(relation => ({
                    key: relation.id, id: relation.target_id,
                    label: Object.hasOwn(relationLabels, relation.kind) ? relationLabels[relation.kind] : "Related to",
                  })),
                ];
                return <li key={node.id} className="saved-node-row">
                  <div><strong><bdi>{node.name}</bdi></strong><span>{node.kind}</span></div>
                  {links.length > 0 && <dl className="saved-node-references">
                    {links.map(link => {
                      const id = link.id.toLowerCase();
                      const name = loadedNodes.get(id);
                      return <div key={link.key}>
                        <dt>{link.label}</dt>
                        <dd>{name === undefined ? <span>Outside this page</span> : <bdi>{name.trim() || "Unnamed node"}</bdi>}</dd>
                      </div>;
                    })}
                  </dl>}
                  {node.relations.length > 8 && <p>{node.relations.length - 8} more saved relationships in this node are not shown in this preview.</p>}
                  <details className="saved-node-id">
                    <summary>{links.length ? "Technical identifiers" : "Node ID"}</summary>
                    <code>{node.id}</code>
                    {links.length > 0 && <dl className="saved-node-references">
                      {links.map(link => <div key={link.key}>
                        <dt>{link.label}</dt><dd><code>{link.id}</code></dd>
                      </div>)}
                    </dl>}
                  </details>
                </li>;
              })}
            </ol>}
        </>}
      </section>
    </div>
  </section>;
}
