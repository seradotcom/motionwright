import { useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../types";
import { freeSceneOf } from "./freeScene";
import { openScenes, type ScenePage } from "./scenePreview";

/**
 * The pages of some scenes at the saved revision. While a newer revision is
 * being opened the earlier pages stay, so an edit never empties the picture.
 */
export function useScenePages(project: Project, deliverableId: string | null, sceneIds: readonly (string | null | undefined)[]) {
  const ids = JSON.stringify([...new Set(sceneIds.filter(Boolean))]);
  const [state, setState] = useState<{ project: string; pages: ReadonlyMap<string, ScenePage>; error: string | null }>(
    { project: "", pages: new Map(), error: null });
  const latest = useRef(project);
  latest.current = project;
  const scope = JSON.stringify([project.id, project.generation, project.active_branch, deliverableId]);
  useEffect(() => {
    const wanted = JSON.parse(ids) as string[];
    if (!deliverableId || !wanted.length) return;
    let current = true;
    openScenes(latest.current, deliverableId, { sceneIds: wanted }).then(pages => {
      if (!current) return;
      setState(earlier => ({
        project: scope, error: null,
        pages: new Map([...(earlier.project === scope ? earlier.pages : []), ...pages.map(page => [page.scene_id, page] as const)]),
      }));
    }, (reason: unknown) => {
      if (current) setState(earlier => ({ ...earlier, project: scope, error: typeof reason === "string" ? reason
        : reason instanceof Error ? reason.message : "This scene could not be opened." }));
    });
    return () => { current = false; };
  }, [scope, project.revision, deliverableId, ids]);
  return useMemo(() => state.project === scope ? state : { ...state, pages: new Map<string, ScenePage>(), error: null }, [state, scope]);
}

/** Names the code a page was made from, whatever its address is. */
export const codeVersionOf = (project: Project, sceneId: string) =>
  sceneId + ":" + (freeSceneOf(project, sceneId)?.current.number ?? 0);
