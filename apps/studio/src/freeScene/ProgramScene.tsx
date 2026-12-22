import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TimelineEdit } from "../timelineEdits";
import { seconds, type Project, type Scene } from "../types";
import { adjustedWith, freeSceneOf } from "./freeScene";
import SceneSelection from "./SceneSelection";
import SceneStage, { type StageScene } from "./SceneStage";
import type { SceneBox } from "./scenePreview";
import { openSceneSession, refreshSceneSelection, scenePort, updateSceneSession, useSceneSession } from "./sceneSession";
import { codeVersionOf, useScenePages } from "./useScenePages";

/** Program's picture of a scene drawn by its own code, ready to be edited on it. */
export default function ProgramScene({ project, scene, deliverableId, time, playing, onPause, commitEdit }: {
  project: Project;
  /** The scene under the playhead. */
  scene: Scene | null;
  deliverableId: string;
  time: number;
  playing: boolean;
  onPause: () => void;
  commitEdit?: (edit: TimelineEdit) => Promise<void>;
}) {
  const session = useSceneSession();
  const free = freeSceneOf(project, scene?.id);
  const position = scene ? seconds(scene.start) + time : null;
  // Loaded behind the picture, so playing across a cut does not wait for it.
  const written = useMemo(() => new Set(project.production_design?.free_scenes?.map(item => item.scene_id)), [project]);
  const next = project.scenes.find(item => item.id !== scene?.id && written.has(item.id)
    && (position === null || seconds(item.start) >= position)) ?? null;
  const { pages, error } = useScenePages(project, deliverableId, [free && scene?.id, next?.id]);

  const stageScene = (item: Scene | null, draft: typeof session.draft): StageScene | null => {
    const code = item && freeSceneOf(project, item.id), page = item && pages.get(item.id);
    if (!code || !page) return null;
    return { page, codeVersion: codeVersionOf(project, item.id), adjustments: adjustedWith(code.adjustments ?? [], draft) };
  };
  const own = session.sceneId === scene?.id;
  const draft = own ? session.draft : none;
  const current = useMemo(() => free ? stageScene(scene, draft) : null, [project, scene, pages, draft]);
  const upcoming = useMemo(() => stageScene(next, none), [project, next, pages]);

  const [box, setBox] = useState<SceneBox | null>(null);
  const live = useRef(false);
  useEffect(() => () => { if (live.current) openSceneSession(null, null); }, []);
  const readLayers = useCallback(() => {
    const port = scenePort();
    void port?.layers().then(layers => { if (scenePort() === port) updateSceneSession({ layers }); });
  }, []);

  // Values in the panel follow the picture once it stops moving.
  const saved = free?.adjustments;
  useEffect(() => {
    if (!playing) void refreshSceneSelection();
  }, [playing, time, saved, draft, session.ready]);

  if (!free && !upcoming) return null;
  const editing = free && scene;
  return <div className="program-scene" role={editing ? "group" : undefined} aria-hidden={!editing || undefined}
    aria-label={editing ? "Picture of " + scene.name : undefined} data-waiting={!editing || undefined}>
    <SceneStage scene={current} next={upcoming} time={time} playing={playing} target={own ? session.subject?.target ?? null : null}
      onPort={(port, sceneId) => {
        live.current = true;
        openSceneSession(sceneId, port);
        if (port) { readLayers(); void refreshSceneSelection(); }
      }}
      onState={state => updateSceneSession(state)} onBox={setBox}>
      {stage => editing && <SceneSelection {...stage} box={own && session.subject ? box ?? session.subject.box : null}
        saved={free.adjustments ?? none} playing={playing} onPause={onPause}
        onAdjust={commitEdit && (edit => commitEdit(edit(project, scene.id)))} />}
    </SceneStage>
    {editing && !current && error && <div className="scene-note" role="alert"><strong>This scene cannot be shown</strong><span>{error}</span></div>}
  </div>;
}
const none: never[] = [];
