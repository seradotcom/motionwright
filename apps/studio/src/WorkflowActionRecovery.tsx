import { useEffect, useRef, useState } from "react";
import { adoptWorkflowDraft, closeKnownWorkflowAttempt, exportWorkflowDraft, importWorkflowDraft, persistWorkflowSession,
  readWorkflowPayload, restoreWorkflowCopy, retryWorkflowCustody, workflowCommand, workflowCopies, workflowDiagnostic } from "./workflowActionDraft";
import type { WorkflowSession, WorkflowStore, WorkflowPointers } from "./workflowActionDraft";
import { Button, DisclosureChevron, FileButton } from "./ui";

type Props = {
  session: WorkflowSession; storage: WorkflowStore; pointers: WorkflowPointers; inFlight: boolean; backupError: string | null;
  onOperation(operation: () => void): void;
  onReadStoredCompletion(): void;
};
function download(raw: string, filename: string) {
  const url = URL.createObjectURL(new Blob([raw], { type: "application/json" }));
  const link = document.createElement("a"); link.href = url; link.download = filename; link.click(); URL.revokeObjectURL(url);
}
export default function WorkflowActionRecovery({ session, storage, pointers, inFlight, backupError, onOperation, onReadStoredCompletion }: Props) {
  const [copies, setCopies] = useState(() => workflowCopies(session.draft.scope, storage));
  const [selectedCopy, setSelectedCopy] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);
  const [reading, setReading] = useState(false), reader = useRef(0);
  useEffect(() => () => { reader.current++; }, [session]);
  const pending = session.draft.pending;
  const request = pending ? readWorkflowPayload(JSON.parse(pending.requestJson)) : null;
  const chosen = copies.entries.find(copy => copy.key === selectedCopy);
  const refresh = () => { setCopies(workflowCopies(session.draft.scope, storage)); setSelectedCopy(""); };
  async function readFile(file?: File) {
    if (!file || inFlight) return;
    const ticket = ++reader.current, scope = session.draft.scope;
    setReading(true); setFileError(null);
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error("The workflow input file exceeds 8 MiB. Its original text is not truncated.");
      const raw = await file.text(); if (ticket !== reader.current || scope !== session.draft.scope) return;
      const imported = importWorkflowDraft(raw, scope);
      onOperation(() => adoptWorkflowDraft(session, imported, storage, pointers)); refresh();
    } catch (error) { if (ticket === reader.current) setFileError(workflowDiagnostic(error)); }
    finally { if (ticket === reader.current) setReading(false); }
  }
  return <section className="workflow-control-panel" aria-label="Workflow author recovery">
    <header><strong>Workflow drafts and recovery</strong></header>
    <p>Restore recording details and candidate edits for the current branch.</p>
    {backupError && <div className="jobs-inline-error" role="alert"><div><strong>Workflow backup needs attention.</strong><span>{backupError}</span></div></div>}
    {session.failedSource && <p role="alert">The original selected copy is unreadable or unavailable. It may contain an unconfirmed action. Keep its bytes and repair that copy before sending anything.</p>}
    {pending && request && <section className="workflow-receipt" aria-label="Retained original workflow action">
      <header><div><span className="section-label">{pending.outcome}</span><strong>{workflowCommand(request.action)}</strong></div></header>
      <p role={pending.outcome === "UNKNOWN" ? "alert" : "status"}>{pending.outcome === "UNKNOWN"
        ? "UNKNOWN: the original action has no confirmed result in this editor. Its identity and arguments are retained; sending another action is blocked."
        : pending.outcome === "NOT_SENT" ? "This attempt did not invoke the workflow action. Keep or acknowledge its original input explicitly."
        : "The original live invocation returned a known failure. Review its details before acknowledging the failure."}</p>
      {pending.diagnostic && <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{pending.diagnostic}</p>}
      <dl><dt>Original request</dt><dd className="mono" style={{ overflowWrap: "anywhere" }}>{request.request_id}</dd>
        <dt>Original source</dt><dd>Project {request.project_id}; generation {request.generation}; revision {request.revision}.</dd></dl>
      <details><summary><DisclosureChevron />Original action and arguments</summary><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{pending.requestJson}</pre></details>
      {pending.failure && <details><summary><DisclosureChevron />Reported failure and receipt observation</summary>
        <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify(pending.failure, null, 2)}</pre></details>}
      {pending.outcome === "UNKNOWN" ? <div>
        <p>Refresh reads current workflow evidence. Read the original stored result to recover a complete response already saved by Native. Missing, incomplete or uncertain records keep this action blocked.</p>
        <Button size="compact" className="button compact" disabled={inFlight || !!backupError || !!session.failedSource}
          onClick={onReadStoredCompletion}>Read original stored result</Button>
        <p>This reads the original local receipt without executing Core, requesting permission or sending the action again. It does not observe whether recording is active now.</p>
      </div>
        : <Button size="compact" className="button compact" disabled={inFlight || !!backupError} onClick={() => onOperation(() => {
          closeKnownWorkflowAttempt(session, storage, pointers); persistWorkflowSession(session, storage, pointers);
        })}>Acknowledge known outcome and keep drafting</Button>}
    </section>}
    <div className="workflow-form-actions">
      <Button size="compact" className="button compact" onClick={() => download(exportWorkflowDraft(session.draft), "workflow-author-input.json")}>Export workflow author input</Button>
      <Button size="compact" className="button compact" disabled={inFlight} onClick={() => onOperation(() => retryWorkflowCustody(session, storage, pointers))}>Confirm workflow backup again</Button>
      {session.failedSource?.raw !== null && session.failedSource?.raw !== undefined && <Button size="compact" className="button compact"
        onClick={() => download(session.failedSource!.raw!, "workflow-original-unreadable-copy.json")}>Export original unreadable copy</Button>}
    </div>
    <div className="workflow-form"><FileButton accept="application/json,.json" aria-label="Import workflow author input"
      disabled={inFlight || reading} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; void readFile(file); }}>Import author input</FileButton></div>
    {reading && <p role="status">Reading author input…</p>}{fileError && <p role="alert">{fileError}</p>}
    <details><summary><DisclosureChevron />Independent local recovery copies</summary>
      <p>Each writer keeps its own copy. Restoring merges input into a new writer and preserves any later input already in this editor.</p>
      <div className="workflow-form"><label><span>Workflow recovery copy</span><select value={selectedCopy} onChange={event => setSelectedCopy(event.target.value)}>
        <option value="">Choose an exact copy</option>{copies.entries.map(copy => <option key={copy.key} value={copy.key}>{copy.writer} — {copy.error ? "unreadable; export available" : copy.draft?.pending ? "original action retained" : "author input"}</option>)}
      </select></label></div>
      <div className="workflow-form-actions">
        <Button size="compact" className="button compact" onClick={refresh}>Refresh workflow copies</Button>
        <Button size="compact" className="button compact" disabled={!chosen} onClick={() => chosen && download(chosen.raw, "workflow-original-copy.json")}>Export selected original copy</Button>
        <Button size="compact" className="button compact" disabled={!chosen?.draft || inFlight || !!backupError} onClick={() => chosen && onOperation(() => {
          restoreWorkflowCopy(session, chosen, storage, pointers); refresh();
        })}>Restore selected workflow input</Button>
      </div>
      {copies.error && <p role="alert">{copies.error}</p>}{copies.limited && <p role="alert">The copy list is incomplete. No missing entry is treated as evidence that an action was not sent.</p>}
      {chosen?.error && <p role="alert">{chosen.error}</p>}
    </details>
    {session.draft.lastOutcome && <details><summary><DisclosureChevron />Retained response from an earlier action</summary>
      <p>This is the saved response associated with that original invocation. It does not observe the current backend state or resolve a different unconfirmed action.</p>
      <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify(session.draft.lastOutcome, null, 2)}</pre>
    </details>}
  </section>;
}
