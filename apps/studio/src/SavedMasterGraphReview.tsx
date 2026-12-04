import { useRef, useState } from "react";
import { readSavedMasterGraphProvenance, type CanonicalProvenance } from "./canonicalProvenance";
import GraphProvenanceEvidence from "./GraphProvenanceEvidence";
import type { SavedMasterHint } from "./savedNativeMedia";
import type { Project } from "./types";

export default function SavedMasterGraphReview({ project, hint, deliverableId, sourceRevision }: {
  project: Project;
  hint: SavedMasterHint;
  deliverableId: string;
  sourceRevision: number;
}) {
  const active = useRef(false);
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
      setReport(result);
      if (!result) setMessage("Canonical Graph evidence is unavailable for this saved MP4.");
    } catch (reason) {
      setMessage(typeof reason === "string" ? reason
        : reason instanceof Error ? reason.message : "The Graph read failed.");
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  return <section aria-label="Graph provenance for this saved MP4">
    <button type="button" className="button compact" disabled={busy}
      onClick={() => void read()}>Read Graph provenance</button>
    {message && <p role="status">{message}</p>}
    {report && <>
      <p>Source r{sourceRevision} · Graph {report.view.asset.knowledge.freshness.toUpperCase()}</p>
      <GraphProvenanceEvidence graph={report} />
    </>}
  </section>;
}
