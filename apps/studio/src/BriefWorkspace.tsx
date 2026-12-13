import ClaimSourceEditor, { type ClaimReviewEntry } from "./ClaimSourceEditor";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Change, Project } from "./types";
import { bootstrap, projectHistory } from "./api";
import { ProjectMutationNotStartedError } from "./projectMutation";
import {
  acknowledgeBriefSubmission, BRIEF_DRAFT_STORAGE_PREFIX, BRIEF_FIELD_LABELS, BRIEF_FIELDS, briefDraftConflicts, briefDraftHasWork,
  briefDraftScope, briefDraftStorageKey, briefFieldHasInput, briefGroupFields, briefGroupHasChanges, briefSubmissionMatches,
  createBriefDraft, decodeBriefRecovery, editBriefField, fieldText, prepareBriefSubmission, readBriefRecoveries,
  reconcileBriefDraft, resolveBriefField, releaseBriefUnconfirmed, stageBriefSubmission,
  writeBriefRecovery, writeBriefSessionPointer, briefHasUnconfirmedSubmission,
  briefPendingMatches, markBriefNotSent, retainBriefUncertainReply,
  inspectBriefOutcome, briefOutcomeReviewMatches, retainReviewedBriefIntent,
} from "./briefDraft";
import type { BriefDraft, BriefField, BriefGroup, BriefRecoveryEntry, BriefSubmission, BriefOutcomeReview, UnreadableBriefRecovery } from "./briefDraft";
import { Button, DisclosureChevron } from "./ui";
import type { ProjectState } from "./types";

const briefStateLabel: Record<ProjectState, string> = { current: "Up to date", stale: "Out of date", unknown: "Not checked" };
const briefStateHelp: Record<ProjectState, string> = {
  current: "The brief matches the saved project.",
  stale: "The saved project changed since this view loaded. Reload it before saving.",
  unknown: "The Studio could not confirm this brief against the saved project.",
};

// The existing mutation coordinator must reject a failed or uncertain call.
// A nonthrowing error-display callback cannot establish the original reply.
type Props = {
  project: Project;
  commit: (change: Change) => Promise<void>;
  commitClaim?: (change: Change) => Promise<Project>;
  onAddScene?: () => void;
  claimReview?: ClaimReviewEntry;
};
const SESSION_POINTER_PREFIX = "motionwright.brief-session.v1:";
// Keeps inputs available across workspace navigation, including a storage outage.
// These are editor buffers; Project and its service remain the only saved state.
type OriginalBriefReply = { submission: BriefSubmission; sessionId: string; intentId: string };
const liveDrafts = new Map<string, {
  draft: BriefDraft; sessionId: string; originalReply?: OriginalBriefReply;
  recoveryError?: string; notify?: () => void;
}>();
const fieldId = (field: BriefField) => field === "title" ? "project-title-rich" : "brief-" + field;

function readRecovery(project: Project) {
  const scope = briefDraftScope(project);
  let entries: BriefRecoveryEntry[] = [], unreadable: UnreadableBriefRecovery[] = [];
  let limited = false;
  let backupError: string | null = null, previousSession: string | null = null;
  try { ({ entries, unreadable, limited } = readBriefRecoveries(window.localStorage, scope)); }
  catch (reason) { backupError = reason instanceof Error ? reason.message : "Local brief recovery is unavailable."; }
  try { previousSession = window.sessionStorage.getItem(SESSION_POINTER_PREFIX + scope); } catch { /* Local copies remain usable. */ }
  const cached = liveDrafts.get(scope);
  // Prefer this tab's own copy over another tab's newer clean checkpoint.
  const ownCopyUnreadable = unreadable.some(copy => copy.sessionId === previousSession);
  // A missing writer pointer must not silently import another tab's "most
  // recent" draft. A durable copy is still visible for deliberate Restore.
  const restored = previousSession && !ownCopyUnreadable
    ? entries.find(entry => entry.value.sessionId === previousSession) : undefined;
  const previous = cached?.draft ?? restored?.value.draft ?? createBriefDraft(project);
  const reply = cached?.originalReply;
  const draft = reply && cached?.sessionId === reply.sessionId && previous.pending?.intentId === reply.intentId
    && briefPendingMatches(previous.pending, reply.submission) && briefSubmissionMatches(project, reply.submission)
    ? acknowledgeBriefSubmission(previous, project, reply.submission, true)
    : reconcileBriefDraft(previous, project);
  return { draft, sessionId: cached?.sessionId ?? crypto.randomUUID(), entries, unreadable, limited,
    backupError: cached?.recoveryError ?? backupError, originalReply: cached?.originalReply,
    notice: cached && briefDraftHasWork(draft) ? "Your uncommitted brief inputs are still available."
      : !cached && restored?.value.draft ? "Recovered this tab's brief draft. Compare it with the current project before saving."
      : !cached && entries.some(entry => entry.value.draft !== null)
        ? "Local brief copies are available. Choose Restore explicitly; no other window's draft was adopted."
        : null };
}

export default function BriefWorkspace(props: Props) {
  return <BriefEditor key={briefDraftScope(props.project)} {...props}/>;
}

function BriefEditor({ project, commit, commitClaim, onAddScene, claimReview }: Props) {
  const scope = briefDraftScope(project);
  const heading = useRef<HTMLHeadingElement>(null);
  const claimsHeading = useRef<HTMLHeadingElement>(null);
  const outcomeHeading = useRef<HTMLHeadingElement>(null);
  const outcomeLauncher = useRef<HTMLButtonElement | null>(null);
  const resumeFieldId = useRef<string | null>(null);
  const [initial] = useState(() => readRecovery(project));
  const [draft, setDraft] = useState(initial.draft);
  const draftRef = useRef(draft), projectRef = useRef(project), sessionId = useRef(initial.sessionId);
  projectRef.current = project;
  const [entries, setEntries] = useState(initial.entries);
  const [unreadable, setUnreadable] = useState(initial.unreadable);
  const [copiesLimited, setCopiesLimited] = useState(initial.limited);
  const [backupError, setBackupError] = useState(initial.backupError);
  const [notice, setNotice] = useState(initial.notice);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [outcomeReview, setOutcomeReview] = useState<BriefOutcomeReview | null>(null);
  const [reviewingOutcome, setReviewingOutcome] = useState(false);
  const backupFailure = useRef<string | null>(null);
  const originalReply = useRef<OriginalBriefReply | null>(initial.originalReply ?? null);
  const inFlight = useRef(false), mounted = useRef(true);
  const submitted = useRef<BriefSubmission | null>(null);
  const conflicts = briefDraftConflicts(draft, project);
  const contentLocked = project.locks.some(lock => lock.resource === "project:" + project.id && lock.kind === "content");

  useLayoutEffect(() => {
    if (resumeFieldId.current) {
      const target = document.getElementById(resumeFieldId.current);
      resumeFieldId.current = null;
      target?.focus();
      return;
    }
    if (outcomeReview && outcomeLauncher.current) {
      const launcher = outcomeLauncher.current;
      outcomeLauncher.current = null;
      if (document.activeElement === launcher || document.activeElement === document.body) outcomeHeading.current?.focus();
    }
  }, [draft, outcomeReview]);

  function refreshCopies() {
    try {
      const copies = readBriefRecoveries(window.localStorage, scope);
      setEntries(copies.entries); setUnreadable(copies.unreadable); setCopiesLimited(copies.limited);
    } catch (reason) { setBackupError(reason instanceof Error ? reason.message : "Local brief recovery is unavailable."); }
  }
  function remember(next: BriefDraft) {
    draftRef.current = next;
    liveDrafts.set(scope, { ...liveDrafts.get(scope), draft: next, sessionId: sessionId.current });
  }
  function backup(next: BriefDraft): boolean {
    try {
      const hasWork = briefDraftHasWork(next);
      const previous = window.localStorage.getItem(briefDraftStorageKey(scope, sessionId.current));
      if (hasWork && previous !== null && decodeBriefRecovery(previous, scope, sessionId.current).draft === null) {
        // A completed checkpoint stays immutable so another tab can safely
        // compact redundant clean copies. New input gets its own writer.
        sessionId.current = crypto.randomUUID();
        liveDrafts.set(scope, { ...liveDrafts.get(scope), draft: next, sessionId: sessionId.current });
      }
      writeBriefRecovery(window.localStorage, { schema: "motionwright.brief-recovery/1", scope,
        sessionId: sessionId.current, updatedAt: Date.now(), draft: hasWork ? next : null });
      // The copy alone is NOT automatic reload recovery: its session pointer
      // must be both written and read back before permitting Project writes.
      // A failed pointer still leaves original bytes for explicit Restore.
      writeBriefSessionPointer(window.sessionStorage, SESSION_POINTER_PREFIX + scope, sessionId.current);
      backupFailure.current = null;
      const cached = liveDrafts.get(scope);
      if (cached) delete cached.recoveryError;
      setBackupError(null);
      return true;
    } catch (reason) {
      backupFailure.current = (reason instanceof Error ? reason.message : "Local storage is unavailable.")
        + " Your current input remains in this editor. The recovery copy or writer pointer is unconfirmed; restore a durable copy explicitly if needed. Unreadable copies were kept.";
      const cached = liveDrafts.get(scope);
      if (cached) cached.recoveryError = backupFailure.current;
      setBackupError(backupFailure.current);
      return false;
    }
  }
  function replace(next: BriefDraft, persist = true): boolean {
    // A former clean key may already have been compacted by another tab. Never
    // reuse it for input, even when that old checkpoint is no longer in storage.
    if (briefDraftHasWork(next) && !briefDraftHasWork(draftRef.current)) sessionId.current = crypto.randomUUID();
    remember(next); setDraft(next);
    return persist ? backup(next) : true;
  }
  function edit(field: BriefField, raw: string) {
    const preserveIntent = inFlight.current || Boolean(submitted.current?.fields.includes(field))
      || Boolean(briefHasUnconfirmedSubmission(draftRef.current) && draftRef.current.pending?.fields.includes(field));
    if (!inFlight.current) submitted.current = null;
    setError(null); setNotice(null);
    replace(editBriefField(draftRef.current, field, raw, preserveIntent));
  }
  function observe(current: Project) {
    const reply = originalReply.current, attempt = reply?.submission;
    const matches = reply !== null && attempt !== undefined && sessionId.current === reply.sessionId
      && draftRef.current.pending?.intentId === reply.intentId && briefSubmissionMatches(current, attempt)
      && briefPendingMatches(draftRef.current.pending, attempt);
    const next = matches ? acknowledgeBriefSubmission(draftRef.current, current, attempt!, true)
      : reconcileBriefDraft(draftRef.current, current);
    if (matches) {
      submitted.current = null; originalReply.current = null; setError(null);
      const cached = liveDrafts.get(scope);
      if (cached) delete cached.originalReply;
      setNotice("The original save reply and saved revision r" + current.revision
        + " agree." + (briefDraftHasWork(next) ? " Your other uncommitted inputs are still available." : ""));
    }
    if (JSON.stringify(next) !== JSON.stringify(draftRef.current)) replace(next);
    return matches;
  }
  function publishReply(attempt: BriefSubmission, writerId: string, intentId: string,
    failure?: { diagnostic: string; notSent: boolean }) {
    const cached = liveDrafts.get(scope);
    if (!cached || cached.sessionId !== writerId || cached.draft.pending?.intentId !== intentId
      || !briefPendingMatches(cached.draft.pending, attempt)) return;
    if (!failure) {
      // This in-memory fact came from the original throwing coordinator call.
      // It is not serialized into recovery and is never replay authority.
      cached.originalReply = { submission: attempt, sessionId: writerId, intentId };
    } else {
      delete cached.originalReply;
      cached.draft = failure.notSent ? markBriefNotSent(cached.draft, attempt, failure.diagnostic)
        : retainBriefUncertainReply(cached.draft, attempt, failure.diagnostic);
      try {
        writeBriefRecovery(window.localStorage, {
          schema: "motionwright.brief-recovery/1", scope, sessionId: cached.sessionId,
          updatedAt: Date.now(), draft: cached.draft,
        });
      } catch (reason) {
        cached.recoveryError = (reason instanceof Error ? reason.message : String(reason))
          + " Your inputs remain in this editor. The earlier recovery copy could not be updated.";
      }
    }
    liveDrafts.set(scope, cached);
    cached.notify?.();
  }

  useEffect(() => {
    if (!claimReview) heading.current?.focus();
    mounted.current = true;
    remember(draftRef.current);
    const receiveOutcome = () => {
      const cached = liveDrafts.get(scope);
      if (!cached) return;
      sessionId.current = cached.sessionId;
      draftRef.current = cached.draft; setDraft(cached.draft);
      originalReply.current = cached.originalReply ?? null;
      if (cached.recoveryError) setBackupError(cached.recoveryError);
      if (cached.draft.pending?.diagnostic && !cached.originalReply) {
        const { diagnostic, outcome } = cached.draft.pending;
        setError(outcome === "NOT_SENT" ? diagnostic
          : diagnostic + " The Brief outcome remains unconfirmed; inspect the saved state before a separate intent.");
      }
      observe(projectRef.current);
    };
    liveDrafts.get(scope)!.notify = receiveOutcome;
    return () => {
      mounted.current = false;
      const cached = liveDrafts.get(scope);
      if (cached?.notify === receiveOutcome) delete cached.notify;
    };
    // A scope owns this editor instance. Canonical revisions do not remount it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    observe(project);
    // An observed document reconciles fields; it never resets the whole form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project]);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(BRIEF_DRAFT_STORAGE_PREFIX)) refreshCopies();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  async function save(group: BriefGroup) {
    if (inFlight.current || contentLocked || briefHasUnconfirmedSubmission(draftRef.current)) {
      if (briefHasUnconfirmedSubmission(draftRef.current)) setError("Review the saved outcome of the earlier brief submission first.");
      return;
    }
    let attempt: BriefSubmission, staged: BriefDraft;
    try {
      attempt = prepareBriefSubmission(draftRef.current, projectRef.current, group);
      staged = stageBriefSubmission(draftRef.current, projectRef.current, attempt);
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); return; }
    submitted.current = attempt; originalReply.current = null;
    const previous = liveDrafts.get(scope);
    if (previous) delete previous.originalReply;
    inFlight.current = true; setPending(true); setError(null); setNotice(null); setOutcomeReview(null);
    if (!replace(staged)) {
      // This branch has not invoked commit, obtained a grant or sent a request.
      // Retrying local backup does not acquire an uncertain dispatched attempt.
      replace(markBriefNotSent(draftRef.current, attempt,
        backupFailure.current ?? "The Brief recovery record or pointer was not confirmed."), false);
      submitted.current = null; inFlight.current = false; setPending(false);
      setError("NOT_SENT: the Brief recovery record or its writer pointer was not confirmed. No Project change was sent. Retry backup before saving.");
      return;
    }
    const writerId = sessionId.current, intentId = draftRef.current.pending!.intentId!;
    try {
      await commit(attempt.change);
      publishReply(attempt, writerId, intentId);
    } catch (reason) {
      // Only a coordinator admission failure proves the operation was never called.
      const notSent = reason instanceof ProjectMutationNotStartedError;
      if (notSent) submitted.current = null;
      publishReply(attempt, writerId, intentId, {
        diagnostic: reason instanceof Error ? reason.message : String(reason), notSent,
      });
    } finally {
      inFlight.current = false;
      if (mounted.current) setPending(false);
    }
  }
  async function inspectOutcome(launcher: HTMLButtonElement) {
    if (inFlight.current || reviewingOutcome || !briefHasUnconfirmedSubmission(draftRef.current)) return;
    const startedWithFocus = document.activeElement === launcher;
    setReviewingOutcome(true); setOutcomeReview(null); setError(null);
    try {
      const review = await inspectBriefOutcome(draftRef.current, projectRef.current, {
        readProject: async id => {
          const saved = await bootstrap(id);
          if (!saved.project || saved.project_selection.status !== "selected")
            throw new Error("The selected saved Project is unavailable.");
          return saved.project;
        },
        readHistory: projectHistory,
      });
      if (!mounted.current) return;
      if (!briefOutcomeReviewMatches(draftRef.current, projectRef.current, review))
        throw new Error("The Brief attempt or selected Project changed during inspection. Inspect the current state again.");
      if (startedWithFocus) outcomeLauncher.current = launcher;
      setOutcomeReview(review);
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (mounted.current) setReviewingOutcome(false);
    }
  }
  function continueAfterReview() {
    if (inFlight.current || !outcomeReview) return;
    try {
      const before = draftRef.current;
      const next = releaseBriefUnconfirmed(before, projectRef.current, outcomeReview);
      // Keep the old UNKNOWN record, verify the new writer while it still
      // contains that pending snapshot, then retain the reviewed new draft.
      const retained = retainReviewedBriefIntent(window.localStorage, window.sessionStorage,
        SESSION_POINTER_PREFIX + scope,
        { schema: "motionwright.brief-recovery/1", scope, sessionId: sessionId.current,
          updatedAt: Date.now(), draft: before }, next, crypto.randomUUID());
      sessionId.current = retained.sessionId;
      submitted.current = null; originalReply.current = null;
      const cached = liveDrafts.get(scope);
      if (cached) { delete cached.originalReply; delete cached.recoveryError; }
      const submittedFields = before.pending?.fields ?? [];
      const conflict = briefDraftConflicts(next, projectRef.current).find(item => submittedFields.includes(item.field));
      const field = conflict?.field ?? submittedFields[0];
      if (field) resumeFieldId.current = fieldId(field) + (conflict ? "-conflict" : "");
      replace(next, false); setBackupError(null); backupFailure.current = null;
      setOutcomeReview(null); refreshCopies(); setError(null);
      setNotice("The earlier unconfirmed attempt remains in a separate recovery copy. Your current input is available for a new explicit save; nothing was retried or acknowledged.");
    } catch (reason) {
      const diagnostic = reason instanceof Error ? reason.message : String(reason);
      setBackupError(diagnostic); setError(diagnostic + " The unconfirmed attempt is still retained; no new Project change was sent.");
    }
  }
  function resolve(field: BriefField, choice: "saved" | "draft") {
    submitted.current = null; setError(null);
    replace(resolveBriefField(draftRef.current, projectRef.current, field, choice));
    setNotice(choice === "saved" ? "Kept the saved " + BRIEF_FIELD_LABELS[field].toLowerCase() + ". Other inputs are unchanged."
      : "Kept your " + BRIEF_FIELD_LABELS[field].toLowerCase() + " draft against revision r" + project.revision + ". Save explicitly to apply it.");
    document.getElementById(fieldId(field))?.focus();
  }
  function restore(entry: BriefRecoveryEntry) {
    if (inFlight.current || briefHasUnconfirmedSubmission(draftRef.current) || !entry.value.draft) return;
    // Fork before replacing this editor's inputs; its previous dirty copy stays recoverable.
    if (briefDraftHasWork(draftRef.current) && !backup(draftRef.current)) {
      setError("Keep the current brief open until its recovery copy can be written before restoring another draft."); return;
    }
    sessionId.current = crypto.randomUUID(); submitted.current = null; originalReply.current = null; setError(null);
    const cached = liveDrafts.get(scope);
    if (cached) delete cached.originalReply;
    replace(reconcileBriefDraft(entry.value.draft, projectRef.current));
    setNotice("Restored this local copy as a separate brief draft. It has not been committed to the project.");
    refreshCopies();
  }
  function discardUnreadable(key: string) {
    try { window.localStorage.removeItem(key); refreshCopies(); }
    catch (reason) { setBackupError(reason instanceof Error ? reason.message : "The unreadable copy could not be removed."); }
  }
  const groupBlocked = (group: BriefGroup) => pending || contentLocked || backupError !== null || briefHasUnconfirmedSubmission(draft)
    || conflicts.some(conflict => briefGroupFields(group).includes(conflict.field))
    || !briefGroupHasChanges(draft, project, group)
    || (group === "title" && !draft.fields.title.raw.trim());
  const textField = (field: Exclude<BriefField, "title">, rows: number) => <label>
    <span className="field-label">{BRIEF_FIELD_LABELS[field]}{field === "constraints" || field === "exclusions" ? " (one per line)" : ""}</span>
    <textarea id={fieldId(field)} aria-label={BRIEF_FIELD_LABELS[field]} rows={rows} value={draft.fields[field].raw}
      aria-invalid={conflicts.some(conflict => conflict.field === field)} onChange={event => edit(field, event.target.value)}/>
  </label>;
  const earlierCopies = entries.filter(entry => entry.value.sessionId !== sessionId.current);
  const pendingBrief = draft.pending;
  const reviewedFields = pendingBrief && outcomeReview ? pendingBrief.fields.map(field => {
    const sent = pendingBrief.values[field]!;
    const saved = field === "title" ? outcomeReview.project.title : outcomeReview.project.brief[field];
    return {
      field, sent: fieldText(sent), saved: fieldText(saved),
      highlight: JSON.stringify(sent) !== JSON.stringify(saved) || draft.fields[field].intent === true,
    };
  }) : [];
  const otherReviewedFields = reviewedFields.filter(field => !field.highlight);
  const renderReviewedField = ({ field, sent, saved }: (typeof reviewedFields)[number]) => (
    <div className="brief-outcome-field" key={field}>
      <h4>{BRIEF_FIELD_LABELS[field]}</h4>
      <dl className="editor-compare-values">
        <div><dt>Submitted</dt><dd>{sent || "(empty)"}</dd></div>
        <div><dt>Saved now</dt><dd>{saved || "(empty)"}</dd></div>
      </dl>
    </div>
  );

  return <div className="workspace-scroll document-view brief-workspace" onKeyDown={event => {
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (event.code === "Space" && !event.ctrlKey && !event.metaKey && !event.altKey && target?.closest("button, summary")) {
      // Preserve native button/summary activation without leaking Space to App transport.
      event.stopPropagation();
    }
  }}>
    <header className="workspace-heading brief-heading"><div className="brief-heading-copy"><div className="brief-heading-title"><h2 ref={heading} tabIndex={-1} data-scene-form-saved>Project brief</h2></div>
      <p className="inspector-purpose">The intent behind the film.</p></div>
      <div className="brief-heading-actions">
        {onAddScene && !claimReview && project.scenes.length === 0 && (
          <Button variant="primary" size="compact" className="button button-primary compact" data-scene-form-launcher
            disabled={pending} onClick={onAddScene}>Add a scene</Button>
        )}
        {commitClaim && <Button size="compact" className="button compact" onClick={() => {
          claimsHeading.current?.focus({ preventScroll: true });
          claimsHeading.current?.scrollIntoView({ block: "start" });
        }}>Claims and sources</Button>}
        <span className={"brief-state brief-state-" + project.state} tabIndex={0}
          data-studio-tooltip={briefStateHelp[project.state]}>{briefStateLabel[project.state]}</span>
      </div>
    </header>
    {notice && <p className="production-notice" role="status">{notice}</p>}
    {error && <p className="production-error" role="alert">{error}</p>}
    {draft.pending?.outcome === "NOT_SENT" && <p role="status" aria-label="Brief change not sent">
      {backupError ? "The last change was not sent. Retry local backup before saving." : "The last change was not sent."}
    </p>}
    {briefHasUnconfirmedSubmission(draft) && draft.pending && <section className="production-notice brief-unconfirmed" role="region" aria-label="Unconfirmed brief submission">
      <strong>Unconfirmed Brief change from r{draft.pending.revision}</strong>
      <p>Read the saved Brief before sending another change. The submitted values and your later draft remain available.</p>
      {draft.pending.diagnostic && <p role="status">{draft.pending.diagnostic}</p>}
      <div className="editor-review-actions">
        <Button size="compact" className="button compact" disabled={pending} aria-disabled={reviewingOutcome}
          onClick={event => void inspectOutcome(event.currentTarget)}>
          {reviewingOutcome ? "Reading saved Brief…" : "Read saved Brief and history"}
        </Button>
        <Button size="compact" className="button compact" disabled={pending || reviewingOutcome}
          onClick={() => window.location.reload()}>Reload to inspect saved Brief revision</Button>
      </div>
      {outcomeReview && <section className="editor-outcome-review" aria-label="Saved Brief outcome review">
        <h3 ref={outcomeHeading} tabIndex={-1}>Saved Brief outcome review</h3>
        <p>Read saved revision r{outcomeReview.project.revision} and {outcomeReview.events.length} consecutive history {outcomeReview.events.length === 1 ? "record" : "records"}.</p>
        <p>{outcomeReview.matchingValueRevisions.length
          ? "History contains matching values at " + outcomeReview.matchingValueRevisions.map(value => "r" + value).join(", ") + "."
          : "No matching change values occur in the inspected history."}
          {" "}This observation does not identify or acknowledge the earlier request.</p>
        {reviewedFields.filter(field => field.highlight).map(renderReviewedField)}
        {otherReviewedFields.length > 0 && <details className="editor-outcome-history">
          <summary><DisclosureChevron />{otherReviewedFields.length === reviewedFields.length ? "Submitted fields" : "Other submitted fields"}</summary>
          {otherReviewedFields.map(renderReviewedField)}
        </details>}
        <details className="editor-outcome-history"><summary><DisclosureChevron />Inspected revision history</summary>
          <ol role="list">{outcomeReview.events.map(event => <li key={event.revision}>
            <strong>r{event.revision}</strong>
            <span>{event.change.type.replaceAll("_", " ")}</span>
            <time dateTime={event.created_at}>{new Date(event.created_at).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}</time>
          </li>)}</ol>
        </details>
        {!briefOutcomeReviewMatches(draft, project, outcomeReview) && <p role="status">The selected state changed. Read its current history again.</p>}
        <Button size="compact" className="button compact"
          disabled={pending || reviewingOutcome || !briefOutcomeReviewMatches(draft, project, outcomeReview)}
          onClick={continueAfterReview}>Keep earlier attempt and continue editing</Button>
      </section>}
    </section>}
    {backupError && <section className="production-notice" role="alert" aria-label="Brief draft backup warning">
      <strong>Local recovery needs attention.</strong><span>{backupError}</span>
      <Button size="compact" className="button compact" onClick={() => { backup(draftRef.current); refreshCopies(); }}>Retry brief draft backup</Button>
    </section>}
    {(earlierCopies.length > 0 || unreadable.length > 0 || copiesLimited) && <section className="production-notice" role="region" aria-label="Brief draft recovery">
      <strong>Local brief recovery</strong><span>Readable copies belong to this project generation and branch. Restoring a copy never commits it.</span>
      {copiesLimited && <p role="status">More than 64 recovery copies are stored for this scope. Only the first 64 were inspected. Discard copies you no longer need to inspect the remaining copies; nothing was removed automatically.</p>}
      {unreadable.map(copy => <div key={copy.key}>
        <p role="status">{copy.unscoped ? "A stored brief copy has an unreadable project identity." : "A brief recovery copy could not be read."} Its original contents were left untouched.</p>
        <Button size="compact" className="button compact" aria-label={"Discard unreadable brief draft " + copy.sessionId}
          onClick={() => discardUnreadable(copy.key)}>Discard unreadable copy</Button>
      </div>)}
      {earlierCopies.length > 0 && <details><summary><DisclosureChevron />{earlierCopies.length} earlier brief recovery {earlierCopies.length === 1 ? "copy" : "copies"}</summary>
        {earlierCopies.map(entry => <div key={entry.key} className="sheet-actions">
          <div className="brief-recovery-copy">
            <strong>{entry.value.draft ? "Local draft" : "Clean checkpoint"}</strong>
            <span>{new Date(entry.value.updatedAt).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}</span>
          </div>
          {entry.value.draft && <Button size="compact" className="button compact" disabled={pending || briefHasUnconfirmedSubmission(draft)} aria-label={"Restore brief draft " + entry.value.sessionId}
            onClick={() => restore(entry)}>Restore copy</Button>}
          <Button size="compact" className="button compact" disabled={pending} aria-label={"Discard brief draft " + entry.value.sessionId}
            onClick={() => discardUnreadable(entry.key)}>Discard copy</Button>
        </div>)}
      </details>}
    </section>}
    {conflicts.length > 0 && <section className="production-notice" role="region" aria-label="Brief conflicts">
      <strong>Review overlapping brief changes</strong><p>Your input has been kept. Resolve only the affected fields; nothing here commits a change.</p>
      {conflicts.map(conflict => <section className="brief-conflict-field" key={conflict.field} aria-label={BRIEF_FIELD_LABELS[conflict.field] + " conflict"}>
        <h3 id={fieldId(conflict.field) + "-conflict"} tabIndex={-1}>{BRIEF_FIELD_LABELS[conflict.field]}</h3>
        {conflict.futureRevision && <p>This recovered field came from a later revision. Check the current project before choosing its new base.</p>}
        <dl className="editor-compare-values">
          <div><dt>Draft started from</dt><dd>{fieldText(conflict.before) || "(empty)"}</dd></div>
          <div><dt>Saved at r{project.revision}</dt><dd>{fieldText(conflict.current) || "(empty)"}</dd></div>
          <div><dt>Your draft</dt><dd>{draft.fields[conflict.field].raw || "(empty)"}</dd></div>
        </dl>
        <div className="sheet-actions">
          <Button size="compact" className="button compact" disabled={pending} onClick={() => resolve(conflict.field, "saved")}>Keep saved {BRIEF_FIELD_LABELS[conflict.field]}</Button>
          <Button size="compact" className="button compact" disabled={pending} onClick={() => resolve(conflict.field, "draft")}>Keep my draft {BRIEF_FIELD_LABELS[conflict.field]}</Button>
        </div>
      </section>)}
    </section>}
    <div className="document-grid"><section className="document-main">
      <label className="field-label" htmlFor="project-title-rich">Project title</label>
      <div className="inline-save-field"><input id="project-title-rich" value={draft.fields.title.raw}
        aria-invalid={conflicts.some(conflict => conflict.field === "title")} onChange={event => edit("title", event.target.value)}/>
        <Button className="button" disabled={groupBlocked("title")} onClick={() => void save("title")}>Save title</Button></div>
      <div className="form-stack">{textField("objective", 5)}{textField("audience", 3)}
        <div className="two-column-fields">{textField("constraints", 6)}{textField("exclusions", 6)}</div>
        <div className="sheet-actions">
          <Button variant="primary" className="button button-primary" disabled={groupBlocked("brief")} onClick={() => void save("brief")}>Commit brief</Button></div>
      </div>
    </section><aside className="document-side"><h3>Project details</h3>
      <div className="brief-facts vertical"><div><span>Revision</span><strong>r{project.revision}</strong></div>
        <div><span>Claims</span><strong>{project.brief.claims.length}</strong></div>
        <div><span data-studio-tooltip="Records of generated content used in this project." tabIndex={0}>Model receipts</span><strong>{project.model_invocations.length}</strong></div></div>
      <p>{BRIEF_FIELDS.filter(field => briefFieldHasInput(draft.fields[field])).length} fields with local input.</p>
      <details className="brief-recovery-limits"><summary data-studio-tooltip="How much unsaved input this browser keeps for the brief."><DisclosureChevron />Local recovery limits</summary><p>Up to 1 MiB per copy and 4 MiB across 64 copies. Studio preserves unsaved input and may remove redundant clean copies.</p></details>
      {contentLocked && <p role="status">Project content is locked. You can keep drafting; saving requires the existing project lock to be released.</p>}
      <Button size="compact" className="button compact" disabled={pending || briefHasUnconfirmedSubmission(draft) || !briefDraftHasWork(draft)} onClick={() => {
        submitted.current = null; setError(null); replace(createBriefDraft(projectRef.current));
        setNotice("Discarded this local brief draft. The saved project is unchanged.");
      }}>Discard this brief draft</Button>
    </aside></div>
    {commitClaim && <ClaimSourceEditor project={project} commit={commitClaim} headingRef={claimsHeading} reviewEntry={claimReview} />}
  </div>;
}
