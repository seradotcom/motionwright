import { useCallback, useEffect, useRef, useState } from "react";
import { applyBoardOps, BoardConflictError } from "./boardModel";
import { BoardUndoStack, diffBoards, opsToRestore, type BoardUndoEntry } from "./boardUndo";
import type { BoardOp, PlanningBoardDocument } from "./planningBoardContract";
import type { PlanningBoardStore } from "./planningBoardStore";

export const BOARD_CONFLICT_NOTICE = "Board changed elsewhere. Reloaded.";
export const BOARD_SAVE_FAILED_NOTICE = "Couldn't save the last change, so it was undone.";

type Pending = { ops: BoardOp[]; entry: BoardUndoEntry | null; onSaved?: (saved: boolean) => void };

export type BoardCommit = (ops: BoardOp[], label: string) => BoardUndoEntry | null | false;

function fold(base: PlanningBoardDocument, pending: readonly Pending[]): { doc: PlanningBoardDocument; kept: Pending[] } {
  let doc = base;
  const kept: Pending[] = [];
  for (const change of pending) {
    try {
      doc = applyBoardOps(doc, { project_id: doc.project_id, expected_board_revision: doc.board_revision, ops: change.ops });
      kept.push(change);
    } catch { /* a change that no longer fits is dropped with the failed one */ }
  }
  return { doc, kept };
}

/**
 * The board as the person sees it: saved changes plus the ones still on
 * their way. Each gesture is applied at once, saved as one batch in order,
 * and rolled back if the store refuses it.
 */
export type BoardRestoreGuard = (ops: BoardOp[], current: PlanningBoardDocument) => BoardOp[];

export function useBoardDocument(store: PlanningBoardStore, projectId: string, guardRestore?: BoardRestoreGuard) {
  const guard = useRef(guardRestore);
  guard.current = guardRestore;
  const restore = useCallback((current: PlanningBoardDocument, entry: BoardUndoEntry, side: "before" | "after") => {
    const ops = opsToRestore(current, entry, side);
    return guard.current ? guard.current(ops, current) : ops;
  }, []);
  const [doc, setDoc] = useState<PlanningBoardDocument | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const confirmed = useRef<PlanningBoardDocument | null>(null);
  const display = useRef<PlanningBoardDocument | null>(null);
  const pending = useRef<Pending[]>([]);
  const inFlight = useRef(false);
  const generation = useRef(0);
  const history = useRef(new BoardUndoStack());

  const show = useCallback((next: PlanningBoardDocument | null) => {
    display.current = next;
    setDoc(next);
  }, []);
  const touchHistory = useCallback(() => setHistoryVersion(version => version + 1), []);

  const reload = useCallback(async () => {
    const current = ++generation.current;
    setLoadError(null);
    try {
      const loaded = await store.load(projectId);
      if (current !== generation.current) return;
      confirmed.current = loaded;
      pending.current = [];
      inFlight.current = false;
      show(loaded);
    } catch (error) {
      if (current !== generation.current) return;
      setLoadError(error instanceof Error ? error.message : String(error));
    }
  }, [projectId, show, store]);

  useEffect(() => {
    history.current.clear();
    show(null);
    void reload();
    return () => {
      generation.current += 1;
      // Changes not yet sent are dropped with the board; whoever waits on them hears so.
      const unsent = pending.current.slice(inFlight.current ? 1 : 0);
      for (const lost of unsent) { lost.onSaved?.(false); lost.onSaved = undefined; }
    };
  }, [reload, show]);

  const pump = useCallback(async () => {
    if (inFlight.current) return;
    const current = generation.current;
    while (pending.current.length > 0 && confirmed.current) {
      inFlight.current = true;
      const change = pending.current[0];
      const base = confirmed.current;
      try {
        const saved = await store.apply({ project_id: base.project_id, expected_board_revision: base.board_revision, ops: change.ops });
        // Told even when the board closed meanwhile: the store has it.
        change.onSaved?.(true);
        if (current !== generation.current) return;
        confirmed.current = saved;
        pending.current = pending.current.slice(1);
        const { doc: next, kept } = fold(saved, pending.current);
        pending.current = kept;
        show(next);
      } catch (error) {
        if (current !== generation.current) { change.onSaved?.(false); return; }
        inFlight.current = false;
        if (error instanceof BoardConflictError) {
          for (const lost of pending.current) lost.onSaved?.(false);
          setNotice(BOARD_CONFLICT_NOTICE);
          await reload();
          return;
        }
        change.onSaved?.(false);
        if (change.entry) history.current.remove(change.entry);
        touchHistory();
        const { doc: next, kept } = fold(base, pending.current.slice(1));
        pending.current = kept;
        show(next);
        setNotice(BOARD_SAVE_FAILED_NOTICE);
      }
    }
    inFlight.current = false;
  }, [reload, show, store, touchHistory]);

  /**
   * Applies one gesture now and queues it for saving. Returns its undo entry
   * (null when nothing changed), or false when the board refused it.
   */
  const applyChange = useCallback((ops: BoardOp[], label: string, record: boolean, onSaved?: (saved: boolean) => void): BoardUndoEntry | null | false => {
    const before = display.current;
    if (!before || ops.length === 0) return null;
    let next: PlanningBoardDocument;
    try {
      next = applyBoardOps(before, { project_id: before.project_id, expected_board_revision: before.board_revision, ops });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
      return false;
    }
    const entry = diffBoards(before, next, label);
    // The layout is not part of undo, but it is still saved.
    const layoutChanged = before.layout_mode !== next.layout_mode || before.structured_view !== next.structured_view;
    if (!entry && !layoutChanged) return null;
    if (record && entry) { history.current.push(entry); touchHistory(); }
    pending.current = [...pending.current, { ops, entry: record ? entry : null, onSaved }];
    show(next);
    setNotice(null);
    void pump();
    return entry;
  }, [pump, show, touchHistory]);

  const commit: BoardCommit = useCallback((ops, label) => applyChange(ops, label, true), [applyChange]);
  /** Like `commit`, and tells `onSaved` whether the store kept it. */
  const commitSaved = useCallback((ops: BoardOp[], label: string, onSaved: (saved: boolean) => void) => applyChange(ops, label, true, onSaved), [applyChange]);
  /** A change the person did not make by hand (scene sync, linking): saved, never undone. */
  const commitQuiet = useCallback((ops: BoardOp[], label: string) => applyChange(ops, label, false), [applyChange]);

  const undo = useCallback(() => {
    const entry = history.current.peekUndo();
    const current = display.current;
    if (!entry || !current) return false;
    const result = applyChange(restore(current, entry, "before"), "Undo " + entry.label, false);
    if (result === false) { history.current.remove(entry); touchHistory(); return false; }
    history.current.takeUndo();
    touchHistory();
    return true;
  }, [applyChange, restore, touchHistory]);

  const redo = useCallback(() => {
    const entry = history.current.peekRedo();
    const current = display.current;
    if (!entry || !current) return false;
    const result = applyChange(restore(current, entry, "after"), "Redo " + entry.label, false);
    if (result === false) { history.current.remove(entry); touchHistory(); return false; }
    history.current.takeRedo();
    touchHistory();
    return true;
  }, [applyChange, restore, touchHistory]);

  /** Undoes one specific entry (the toast's Undo), even if newer ones followed. */
  const undoEntry = useCallback((entry: BoardUndoEntry) => {
    if (history.current.peekUndo() === entry) return undo();
    const current = display.current;
    if (!current) return false;
    history.current.remove(entry);
    touchHistory();
    return applyChange(restore(current, entry, "before"), "Undo " + entry.label, false) !== false;
  }, [applyChange, restore, touchHistory, undo]);

  /** The board as shown right now, for async work that outlives a render. */
  const current = useCallback(() => display.current, []);

  return {
    current, doc, loadError, notice, setNotice, reload, commit, commitSaved, commitQuiet, undo, redo, undoEntry,
    /** The entry the next undo takes back, or null. */
    peekUndo: () => history.current.peekUndo(),
    canUndo: history.current.canUndo, canRedo: history.current.canRedo, historyVersion,
  };
}
