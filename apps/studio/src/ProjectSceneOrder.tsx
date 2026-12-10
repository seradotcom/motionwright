import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { observeSceneTimingReceipt } from "./api";
import { narrativeEditingSource } from "./narrativeEditing";
import { applyGeneralSceneTiming } from "./sceneTimingAuthority";
import {
  clearMatchedSceneOrderDraft, finishSceneOrderAttempt, readSceneOrderAttempt, readSceneOrderDraft, retainSceneOrderAttempt,
  sameSceneOrder, sameSceneOrderDraft, sceneOrderAttemptKey, writeSceneOrderDraft, type SceneOrderAttempt,
} from "./sceneOrderDraft";
import { rulerTime } from "./timecode";
import { timelineSelectionScope } from "./timelineSelection";
import { seconds, type Project, type Scene, type SceneOrderChange } from "./types";
import { Button } from "./ui";

type OrderDrag = { pointerId: number; sceneId: string; x: number; y: number; original: string[] };
type Lift = { sceneId: string; x: number; y: number; width: number; order: string[]; draggingOverComposer: boolean };

export function useProjectSceneOrder({
  project, list, selected, editable, desktop, commit, refresh, composerDrop, onPreview, onDraftChange,
}: {
  project: Project;
  list: RefObject<HTMLDivElement | null>;
  selected: string | null;
  editable: boolean;
  desktop: boolean;
  commit: (project: Project, change: SceneOrderChange, requestId: string) => Promise<Project>;
  refresh: (project: Project) => Promise<Project>;
  composerDrop: (sceneId: string, x: number, y: number, attach: boolean) => boolean;
  onPreview: (change: SceneOrderChange, origin: HTMLButtonElement) => void;
  onDraftChange: (change: SceneOrderChange | null) => void;
}) {
  const scope = timelineSelectionScope(project);
  const saved = useMemo(() => project.scenes.map(scene => scene.id), [project.scenes]);
  const original = useRef<OrderDrag | null>(null);
  const liveScope = useRef(scope);
  liveScope.current = scope;
  const lift = useRef<Lift | null>(null);
  const suppressClick = useRef<string | null>(null);
  const pending = useRef(false);
  const controlsRef = useRef<HTMLDivElement>(null);
  const restoreControls = useRef<HTMLElement | null>(null);
  const [drag, setDrag] = useState<Lift | null>(null);
  const [draftState, setDraft] = useState<SceneOrderChange | null>(null);
  const [recovery, setRecovery] = useState<{ scope: string; attempt: SceneOrderAttempt | null; error?: string } | null>(null);
  const [reviewSaved, setReviewSaved] = useState(false);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");
  const [issue, setIssue] = useState("");
  const [draftStorageIssue, setDraftStorageIssue] = useState("");
  const [mayArchive, setMayArchive] = useState(false);
  const orderKey = draftState ? JSON.stringify([draftState.expected.project_id, draftState.expected.generation, draftState.expected.branch_id]) : null;
  const localDraft = orderKey === scope ? draftState : null;
  const attempt = recovery?.scope === scope ? recovery.attempt : null;
  const draft = attempt?.change ?? localDraft;
  const stale = Boolean(draft && project.revision !== draft.expected.base_revision);
  const complete = Boolean(draft && draft.scene_ids.length === saved.length && draft.scene_ids.every(id => saved.includes(id)));
  const disabled = !editable || saved.length < 2 || working || Boolean(attempt) || stale;
  const displayedOrder = drag?.order ?? (draft && !reviewSaved ? draft.scene_ids : saved);
  const hasAbsoluteReferences = project.markers.length > 0 || project.audio.cues.length > 0 || project.audio.transcript.length > 0
    || project.reviews.some(review => review.anchor.branch_id === project.active_branch && (review.anchor.start || review.anchor.end));
  const blocked = useMemo(() => {
    if (!draft || stale) return "";
    try {
      applyGeneralSceneTiming({ ...project }, draft);
      return "";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, [draft, project, stale]);

  function setLift(next: Lift | null) {
    lift.current = next;
    setDrag(next);
  }

  function focusScene(sceneId: string | null) {
    if (!sceneId) return;
    requestAnimationFrame(() => {
      const row = list.current?.querySelector<HTMLButtonElement>('[data-project-scene-id="' + CSS.escape(sceneId) + '"]');
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }

  function updateDraft(next: SceneOrderChange | null) {
    setDraft(next);
    try {
      writeSceneOrderDraft(window.sessionStorage, project, next);
      setDraftStorageIssue("");
    } catch {
      setDraftStorageIssue(next ? "This draft is available while this window stays open."
        : "The editor cleared this draft. Its recovery copy could not be removed.");
    }
  }

  function stageOrder(sceneIds: string[]) {
    if (pending.current || working || recovery?.error || (desktop && readSceneOrderAttempt(window.localStorage, project))) {
      throw new Error("Resolve the earlier scene order attempt before using this proposal.");
    }
    if (localDraft || readSceneOrderDraft(window.sessionStorage, project)) {
      throw new Error("Save or discard the existing scene order draft before using this proposal.");
    }
    const next: SceneOrderChange = { type: "reorder_scenes", expected: narrativeEditingSource(project), scene_ids: sceneIds };
    applyGeneralSceneTiming({ ...project }, next);
    setReviewSaved(false);
    updateDraft(next);
    setIssue("");
    setMessage("Proposed scene order ready to review.");
    requestAnimationFrame(() => {
      if (liveScope.current === scope) controlsRef.current?.querySelector<HTMLButtonElement>("[data-scene-order-preview-trigger]")?.focus();
    });
  }

  function clearConfirmedDraft(confirmed: SceneOrderChange) {
    if (liveScope.current === scope) {
      setDraft(current => sameSceneOrderDraft(current, confirmed) ? null : current);
    }
    try {
      clearMatchedSceneOrderDraft(window.sessionStorage, project, confirmed);
    } catch {
      if (liveScope.current === scope) setDraftStorageIssue("The order is saved. Its draft recovery copy could not be removed.");
    }
  }

  useLayoutEffect(() => {
    original.current = null;
    setLift(null);
    setReviewSaved(false);
    restoreControls.current = null;
    setIssue("");
    setMessage("");
    setMayArchive(false);
    setDraftStorageIssue("");
    try {
      setDraft(readSceneOrderDraft(window.sessionStorage, project));
    } catch {
      setDraft(null);
      setDraftStorageIssue("The local scene order draft could not be restored.");
    }
    try {
      const attempt = readSceneOrderAttempt(window.localStorage, project);
      setRecovery({ scope, attempt });
    } catch (error) {
      setRecovery({ scope, attempt: null, error: error instanceof Error ? error.message : String(error) });
    }
  }, [scope]);

  useEffect(() => {
    const synchronize = (event: StorageEvent) => {
      if (event.key !== sceneOrderAttemptKey(project)) return;
      try {
        const attempt = readSceneOrderAttempt(window.localStorage, project);
        setRecovery({ scope, attempt });
      } catch (error) {
        setRecovery({ scope, attempt: null, error: error instanceof Error ? error.message : String(error) });
      }
    };
    window.addEventListener("storage", synchronize);
    return () => window.removeEventListener("storage", synchronize);
  }, [project, scope]);

  useEffect(() => {
    if (!drag) return;
    const cancel = (event: globalThis.KeyboardEvent) => {
      const gesture = original.current;
      if (event.key !== "Escape" || !gesture) return;
      event.preventDefault();
      event.stopPropagation();
      original.current = null;
      setLift(null);
      if (list.current?.hasPointerCapture(gesture.pointerId)) list.current.releasePointerCapture(gesture.pointerId);
      focusScene(gesture.sceneId);
    };
    window.addEventListener("keydown", cancel, true);
    return () => window.removeEventListener("keydown", cancel, true);
  }, [drag?.sceneId, list]);

  useEffect(() => {
    if (!disabled && !reviewSaved) return;
    const gesture = original.current;
    original.current = null;
    setLift(null);
    if (gesture && list.current?.hasPointerCapture(gesture.pointerId)) list.current.releasePointerCapture(gesture.pointerId);
  }, [disabled, reviewSaved, list]);

  useEffect(() => { onDraftChange(draft); }, [draft, onDraftChange]);

  function setOrder(next: string[], focused: string) {
    const change = sameSceneOrder(next, saved) ? null : {
      type: "reorder_scenes" as const, expected: draft?.expected ?? narrativeEditingSource(project), scene_ids: next,
    };
    updateDraft(change);
    setMessage("Scene moved to position " + (next.indexOf(focused) + 1) + " of " + next.length + ".");
    setIssue("");
  }

  function begin(scene: Scene, event: PointerEvent<HTMLButtonElement>) {
    if (disabled || !event.isPrimary || event.button !== 0) return;
    suppressClick.current = null;
    original.current = { pointerId: event.pointerId, sceneId: scene.id, x: event.clientX, y: event.clientY, original: [...displayedOrder] };
  }

  function update(event: PointerEvent<HTMLDivElement>) {
    const gesture = original.current;
    if (!gesture || gesture.pointerId !== event.pointerId || disabled) return;
    const { clientX: x, clientY: y, currentTarget } = event;
    if (!lift.current && Math.hypot(x - gesture.x, y - gesture.y) < 7) return;
    if (!currentTarget.hasPointerCapture(gesture.pointerId)) currentTarget.setPointerCapture(gesture.pointerId);
    suppressClick.current = gesture.sceneId;
    const sceneRow = currentTarget.querySelector<HTMLButtonElement>('[data-project-scene-id="' + CSS.escape(gesture.sceneId) + '"]');
    const bounds = currentTarget.getBoundingClientRect();
    const overComposer = composerDrop(gesture.sceneId, x, y, false);
    let order = gesture.original;
    if (!overComposer && x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom) {
      const others = [...currentTarget.querySelectorAll<HTMLButtonElement>("[data-project-scene-id]")]
        .filter(row => row.dataset.projectSceneId !== gesture.sceneId);
      const after = others.findIndex(row => {
        const rect = row.getBoundingClientRect();
        return y < rect.top + rect.height / 2;
      });
      order = others.map(row => row.dataset.projectSceneId!);
      order.splice(after < 0 ? order.length : after, 0, gesture.sceneId);
    }
    setLift({ sceneId: gesture.sceneId, x, y, width: sceneRow?.getBoundingClientRect().width ?? 160,
      order, draggingOverComposer: overComposer });
  }

  function end(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const gesture = original.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    original.current = null;
    const moved = lift.current;
    if (!moved) return;
    setLift(null);
    const box = event.currentTarget.getBoundingClientRect();
    if (!cancelled && !composerDrop(gesture.sceneId, event.clientX, event.clientY, true)
        && event.clientX >= box.left && event.clientX <= box.right
        && event.clientY >= box.top && event.clientY <= box.bottom
        && !sameSceneOrder(moved.order, gesture.original)) setOrder(moved.order, gesture.sceneId);
    focusScene(gesture.sceneId);
  }

  function keyDown(sceneId: string, event: KeyboardEvent<HTMLButtonElement>) {
    const direction = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (!direction || disabled || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    const index = displayedOrder.indexOf(sceneId);
    if (index < 0 || index + direction < 0 || index + direction >= displayedOrder.length) return;
    const next = [...displayedOrder];
    next.splice(index, 1);
    next.splice(index + direction, 0, sceneId);
    setOrder(next, sceneId);
    focusScene(sceneId);
  }

  function wasDragged(sceneId: string): boolean {
    if (suppressClick.current !== sceneId) return false;
    suppressClick.current = null;
    return true;
  }

  useLayoutEffect(() => {
    const launcher = restoreControls.current;
    if (working || !launcher) return;
    restoreControls.current = null;
    const controls = controlsRef.current;
    if (!controls || (document.activeElement !== document.body && document.activeElement !== launcher)) return;
    const next = controls.querySelector<HTMLButtonElement>("[data-scene-order-next]:not(:disabled)");
    const alert = controls.querySelector<HTMLElement>('[role="alert"]');
    (next ?? alert)?.focus({ preventScroll: true });
    (alert ?? next)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [working, issue, attempt, reviewSaved]);

  async function perform(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    const current = document.activeElement;
    restoreControls.current = current instanceof HTMLElement && controlsRef.current?.contains(current) ? current : null;
    setWorking(true);
    setIssue("");
    try {
      await action();
    } catch (error) {
      if (liveScope.current === scope) setIssue(error instanceof Error ? error.message : String(error));
    } finally {
      pending.current = false;
      setWorking(false);
    }
  }

  function save() {
    if (!draft || stale || blocked || attempt) return;
    void perform(async () => {
      const attempt = { requestId: crypto.randomUUID(), change: draft };
      if (desktop) {
        retainSceneOrderAttempt(window.localStorage, project, attempt);
        setRecovery({ scope, attempt });
      }
      const next = await commit(project, draft, attempt.requestId);
      if (timelineSelectionScope(next) !== scope || next.revision !== project.revision + 1
          || !sameSceneOrder(draft.scene_ids, next.scenes.map(scene => scene.id))) {
        throw new Error("The original scene order could not be confirmed. Check the saved attempt.");
      }
      if (desktop) finishSceneOrderAttempt(window.localStorage, project, attempt);
      clearConfirmedDraft(draft);
      if (liveScope.current !== scope) return;
      setRecovery({ scope, attempt: null });
      setMessage("Scene order saved.");
      focusScene(selected);
    });
  }

  function check() {
    if (!attempt) return;
    const revision = attempt.change.expected.base_revision;
    void perform(async () => {
      const observe = () => observeSceneTimingReceipt(project, attempt.change, revision, attempt.requestId);
      let known = await observe();
      const next = await refresh(project);
      const advanced = next.revision > revision;
      if (!known && advanced) known = await observe();
      if (liveScope.current !== scope) return;
      if (!known || !advanced) {
        setMayArchive(advanced);
        setMessage("The scene order is still unconfirmed. The original attempt is available.");
        return;
      }
      finishSceneOrderAttempt(window.localStorage, project, attempt);
      clearConfirmedDraft(attempt.change);
      setRecovery({ scope, attempt: null });
      setMessage("The original scene order was confirmed.");
      focusScene(selected);
    });
  }

  function archive() {
    if (!attempt || !mayArchive) return;
    void perform(async () => {
      finishSceneOrderAttempt(window.localStorage, project, attempt, true);
      if (!localDraft) updateDraft(attempt.change);
      setRecovery({ scope, attempt: null });
      setMayArchive(false);
      setReviewSaved(true);
    });
  }

  function discard() {
    setReviewSaved(false);
    updateDraft(null);
    setIssue("");
    setMessage("Scene order draft discarded.");
    focusScene(selected);
  }

  const controls = (draft || attempt || issue || recovery?.error || draftStorageIssue) && <div className="scene-order-controls" ref={controlsRef} role="group" aria-label="Scene order draft">
    {attempt ? <>
      <p>Check the saved result before applying another order.</p>
      <Button size="compact" className="button compact" disabled={working} data-scene-order-next={!mayArchive || undefined} onClick={check}>Check saved attempt</Button>
      {mayArchive && <Button size="compact" className="button compact" disabled={working} data-scene-order-next onClick={archive}>Keep attempt and review saved order</Button>}
    </> : draft && <>
      {!stale && hasAbsoluteReferences && <p>Markers, reviews, and audio with absolute times keep their saved positions.</p>}
      {stale ? <>
        <p>The saved cut changed after this draft.</p>
        {!reviewSaved && <Button size="compact" className="button compact" data-scene-order-next onClick={event => {
          restoreControls.current = event.currentTarget;
          setReviewSaved(true);
        }}>Review saved order</Button>}
        {reviewSaved && complete && <Button size="compact" className="button compact" data-scene-order-next onClick={event => {
          restoreControls.current = event.currentTarget;
          updateDraft({ ...draft, expected: narrativeEditingSource(project) });
          setReviewSaved(false);
        }}>Keep draft order</Button>}
      </> : <>
        <Button variant="primary" size="compact" className="button button-primary compact" data-scene-order-next disabled={working || Boolean(blocked)} onClick={save}>Save order</Button>
        {complete && <Button size="compact" className="button compact" data-scene-order-preview-trigger disabled={working}
          onClick={event => onPreview(draft, event.currentTarget)}>Preview draft in Timeline</Button>}
      </>}
      <Button size="compact" className="button compact" data-scene-order-next={reviewSaved && !complete || undefined} disabled={working} onClick={discard}>Discard draft</Button>
    </>}
    {(issue || blocked || recovery?.error) && <p role="alert" tabIndex={-1}>{issue || blocked || recovery?.error}</p>}
    {draftStorageIssue && <p role="status">{draftStorageIssue}</p>}
  </div>;

  return { displayedOrder, hasDraft: Boolean(draft), reviewingSavedOrder: reviewSaved, disabled, controls, message, drag, begin, update, end, keyDown, wasDragged, stageOrder };
}

export function SceneOrderLift({ scene, drag, thumbnail }: {
  scene: Scene; drag: Lift; thumbnail?: ReactNode;
}) {
  const left = Math.max(8, Math.min(drag.x - drag.width * 0.28, window.innerWidth - drag.width - 8));
  const top = Math.max(26, Math.min(drag.y, window.innerHeight - 26));
  return createPortal(<div className="scene-order-lift" aria-hidden="true" data-composer={drag.draggingOverComposer || undefined}
    style={{ left, top, width: drag.width }}>
    {thumbnail}
    <span className="scene-order-lift-copy">
      <strong>{scene.name}</strong>
      <time>{rulerTime(seconds(scene.start))}</time>
    </span>
  </div>, document.body);
}
