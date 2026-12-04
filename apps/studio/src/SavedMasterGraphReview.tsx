import { useLayoutEffect, useRef, useState } from "react";
import { readSavedMasterGraphProvenance, recordSavedMasterGraphProvenance,
  type CanonicalProvenance } from "./canonicalProvenance";
import GraphProvenanceEvidence from "./GraphProvenanceEvidence";
import type { SavedMasterHint } from "./savedNativeMedia";
import type { Project } from "./types";

const unknownMessage = "Graph recording could not be confirmed. Read Graph provenance for the original attempt.";

function retainedRecording(key: string): boolean {
  try { return window.localStorage.getItem(key) === "pending"; }
  catch { return false; }
}

function clearRecording(key: string) {
  try { window.localStorage.removeItem(key); } catch { /* Readback remains available. */ }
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
  const [pending, setPending] = useState(() => retainedRecording(key));
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<CanonicalProvenance | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function read() {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setReport(null);
    setMessage(null);
    try {
      const result = await readSavedMasterGraphProvenance(
        project, hint.mux_receipt_id, deliverableId, sourceRevision, hint.master_sha256,
      );
      if (result) clearRecording(key);
      if (!current.current) return;
      setReport(result);
      if (result) setPending(false);
      else setMessage(pending ? unknownMessage : "Canonical Graph evidence is unavailable for this saved MP4.");
    } catch (reason) {
      if (current.current) setMessage(typeof reason === "string" ? reason
        : reason instanceof Error ? reason.message : "The Graph read failed.");
    } finally {
      active.current = false;
      if (current.current) setBusy(false);
    }
  }

  async function record() {
    if (active.current || pending || !canWrite.current || report) return;
    active.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const result = await recordSavedMasterGraphProvenance(project, {
        receiptId: hint.mux_receipt_id, deliverableId, sourceRevision, sha256: hint.master_sha256,
      }, () => current.current && canWrite.current, () => {
        if (retainedRecording(key)) {
          setPending(true);
          throw new Error(unknownMessage);
        }
        window.localStorage.setItem(key, "pending");
        setPending(true);
      });
      if (result.outcome !== "unknown") clearRecording(key);
      if (!current.current) return;
      if (result.outcome === "recorded") setReport(result.report);
      else setMessage(result.outcome === "not_recorded" ? result.message : unknownMessage);
      setPending(result.outcome === "unknown");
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
    {!report && "__TAURI_INTERNALS__" in window && <button type="button" className="button compact"
      disabled={busy || blocked || pending} onClick={() => void record()}>Record saved MP4 in Graph</button>}
    {(message || pending) && <p role="status">{message ?? unknownMessage}</p>}
    {report && <>
      <p>Source r{sourceRevision} · Graph {report.view.asset.knowledge.freshness.toUpperCase()}</p>
      <GraphProvenanceEvidence graph={report} />
    </>}
  </section>;
}
