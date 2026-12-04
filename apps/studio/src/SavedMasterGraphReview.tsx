import { useLayoutEffect, useRef, useState } from "react";
import { readSavedMasterGraphProvenance, recordSavedMasterGraphProvenance,
  type CanonicalProvenance } from "./canonicalProvenance";
import GraphProvenanceEvidence from "./GraphProvenanceEvidence";
import type { SavedMasterHint } from "./savedNativeMedia";
import type { Project } from "./types";

const unknownMessage = "Graph recording could not be confirmed. Read Graph provenance for the original attempt.";

function retainedRecording(key: string): string | null | undefined {
  try { return window.localStorage.getItem(key); }
  catch { return undefined; }
}

function clearRecording(key: string, original: string) {
  try {
    if (window.localStorage.getItem(key) === original) window.localStorage.removeItem(key);
  } catch { /* Readback remains available. */ }
}

export default function SavedMasterGraphReview({ project, hint, deliverableId, sourceRevision, blocked = false }: {
  project: Project;
  hint: SavedMasterHint;
  deliverableId: string;
  sourceRevision: number;
  blocked?: boolean;
}) {
  const key = "motionwright.saved-master-graph/" + [project.id, project.generation, hint.mux_receipt_id].join("/");
  const current = useRef(false);
  const canWrite = useRef(!blocked);
  canWrite.current = !blocked;
  useLayoutEffect(() => {
    current.current = true;
    return () => { current.current = false; };
  }, [key, project.revision, deliverableId, sourceRevision, hint.master_sha256]);
  const active = useRef(false);
  const [pending, setPending] = useState(() => retainedRecording(key) !== null);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<CanonicalProvenance | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function read() {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setReport(null);
    setMessage(null);
    const original = retainedRecording(key);
    try {
      const result = await readSavedMasterGraphProvenance(
        project, hint.mux_receipt_id, deliverableId, sourceRevision, hint.master_sha256,
      );
      if (!current.current) return;
      // Older markers have no connection. Desktop still verifies the original mux owner for those reads.
      if (result && typeof original === "string" && original !== "pending" && result.connectionIdentity !== original) {
        setMessage("Select the original Semwright connection to confirm this Graph recording.");
        return;
      }
      const evidence = result?.report ?? null;
      if (evidence && evidence.view.asset.latest_revision !== null && typeof original === "string") {
        clearRecording(key, original);
      }
      setReport(evidence);
      const remainsPending = retainedRecording(key) !== null;
      setPending(remainsPending);
      if (remainsPending) setMessage(unknownMessage);
      else if (!evidence) setMessage("Canonical Graph evidence is unavailable for this saved MP4.");
    } catch (reason) {
      if (current.current) setMessage(typeof reason === "string" ? reason
        : reason instanceof Error ? reason.message : "The Graph read failed.");
    } finally {
      active.current = false;
      if (current.current) setBusy(false);
    }
  }

  async function record() {
    if (active.current || pending || !canWrite.current || report?.view.asset.latest_revision) return;
    active.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const result = await recordSavedMasterGraphProvenance(project, {
        receiptId: hint.mux_receipt_id, deliverableId, sourceRevision, sha256: hint.master_sha256,
      }, () => current.current && canWrite.current, connectionIdentity => {
        if (retainedRecording(key) !== null) {
          setPending(true);
          throw new Error(unknownMessage);
        }
        window.localStorage.setItem(key, connectionIdentity);
        setPending(true);
      });
      if (result.outcome !== "unknown") clearRecording(key, result.connectionIdentity);
      if (!current.current) return;
      if (result.outcome === "recorded") setReport(result.report);
      else setMessage(result.outcome === "not_recorded" ? result.message : unknownMessage);
      setPending(retainedRecording(key) !== null);
    } catch (reason) {
      if (current.current) setMessage(typeof reason === "string" ? reason
        : reason instanceof Error ? reason.message : "The Graph recording could not start.");
    } finally {
      active.current = false;
      if (current.current) setBusy(false);
    }
  }

  return <section aria-label="Graph provenance for this saved MP4">
    <button type="button" className="button compact" disabled={busy}
      onClick={() => void read()}>Read Graph provenance</button>
    {!report?.view.asset.latest_revision && "__TAURI_INTERNALS__" in window && <button type="button" className="button compact"
      disabled={busy || blocked || pending} onClick={() => void record()}>Record saved MP4 in Graph</button>}
    {(message || pending) && <p role="status">{message ?? unknownMessage}</p>}
    {report && <>
      <p>Source r{sourceRevision} · Graph {report.view.asset.knowledge.freshness.toUpperCase()}</p>
      <GraphProvenanceEvidence graph={report} />
    </>}
  </section>;
}
