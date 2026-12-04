import { useEffect, useRef, useState } from "react";
import { CircleCheck, CircleDashed, RefreshCw, TriangleAlert } from "lucide-react";
import { assetIntegrityPage } from "./api";
import GraphProvenanceEvidence from "./GraphProvenanceEvidence";
import {
  confirmsRecordedProjectRevision, projectGraphUnconfirmed, readCanonicalProvenance,
  recordCanonicalProjectRevision, type CanonicalProvenance,
} from "./canonicalProvenance";
import type {
  AssetIntegrityPage, AssetIntegrityRecord, AssetIntegrityStatus, Project,
} from "./types";

const descriptions: Record<AssetIntegrityStatus, string> = {
  verified: "SHA-256 verified",
  missing: "Missing local blob",
  corrupt: "SHA-256 mismatch",
  unsafe: "Unsafe filesystem path",
  unreadable: "Cannot read local blob",
  not_content_addressed: "Not imported / no digest",
  deferred_by_budget: "Not checked within size budget",
};

function isProblem(status: AssetIntegrityStatus): boolean {
  return ["missing", "corrupt", "unsafe", "unreadable"].includes(status);
}

/** Render actual app-owned asset/voice associations, never fabricated scene
 * or Graph edges. SHA-256 checks are explicit and read-only in desktop.
 */
function pendingGraphConnection(key: string, revision: string): string | null {
  try {
    const retained = window.localStorage.getItem(key + "/" + revision);
    if (retained !== null) return retained;
    const prefix = revision + "/";
    const legacy = window.localStorage.getItem(key);
    return legacy?.startsWith(prefix) ? legacy.slice(prefix.length) : null;
  } catch {
    return null;
  }
}

function clearGraphRecord(key: string, revision: string, connectionIdentity: string) {
  try {
    const revisionKey = key + "/" + revision;
    if (window.localStorage.getItem(revisionKey) === connectionIdentity)
      window.localStorage.removeItem(revisionKey);
    if (window.localStorage.getItem(key) === revision + "/" + connectionIdentity)
      window.localStorage.removeItem(key);
  } catch { /* The original revision can still be inspected. */ }
}

export default function DependenciesWorkspace({
  project,
  desktopMode,
}: {
  project: Project;
  desktopMode: boolean;
}) {
  const [rows, setRows] = useState<AssetIntegrityRecord[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [complete, setComplete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkedBytes, setCheckedBytes] = useState(0);
  const epochRef = useRef(0);
  const requestRef = useRef(false);
  const sourceStamp = [project.id, project.generation, project.revision].join(":");
  const graphEpoch = useRef(0);
  const graphRequest = useRef(false);
  const [graphSubject, setGraphSubject] = useState(project.id);
  const [graph, setGraph] = useState<CanonicalProvenance | null>(null);
  const [graphBusy, setGraphBusy] = useState(false);
  const [graphMessage, setGraphMessage] = useState<string | null>(null);
  const graphRecordKey = "motionwright.project-graph/" + project.id + "/" + project.generation;
  const graphRevision = String(project.revision);
  const observedProjectRevision = graphSubject === project.id ? graph?.subject_revision : null;
  const earlierGraphRevision = observedProjectRevision != null && observedProjectRevision !== graphRevision;
  const [graphPending, setGraphPending] = useState(() => pendingGraphConnection(graphRecordKey, graphRevision) !== null);

  useEffect(() => {
    // Unmount/change of project invalidates in-flight readback.
    return () => { epochRef.current++; graphEpoch.current++; };
  }, [sourceStamp]);

  const summaries = new Map(rows.map((row) => [row.asset_id, row]));
  const problems = rows.filter((row) => isProblem(row.status)).length;
  const verified = rows.filter((row) => row.status === "verified").length;

  async function inspectGraph(record = false) {
    if (!desktopMode || graphRequest.current || (record && (graphSubject !== project.id || graphPending))) return;
    const epoch = ++graphEpoch.current;
    const isCurrent = () => epoch === graphEpoch.current;
    graphRequest.current = true;
    setGraph(null);
    setGraphMessage(null);
    setGraphBusy(true);
    try {
      const result = record
        ? await recordCanonicalProjectRevision(project, isCurrent, connectionIdentity => {
          if (pendingGraphConnection(graphRecordKey, graphRevision) !== null) {
            setGraphPending(true);
            throw new Error(projectGraphUnconfirmed);
          }
          window.localStorage.setItem(graphRecordKey + "/" + graphRevision, connectionIdentity);
          setGraphPending(true);
        })
        : await readCanonicalProvenance(project, graphSubject);
      if (result && "outcome" in result) {
        clearGraphRecord(graphRecordKey, graphRevision, result.connectionIdentity);
        if (isCurrent()) {
          setGraphPending(pendingGraphConnection(graphRecordKey, graphRevision) !== null);
          setGraphMessage(result.message);
        }
        return;
      }
      const report = result?.report ?? null;
      if (graphSubject === project.id && result) {
        // A read can return an earlier recorded revision from this connection.
        // It can settle only that revision's own retained attempt.
        const observedRevision = result.report.subject_revision ?? graphRevision;
        const currentPending = pendingGraphConnection(graphRecordKey, graphRevision);
        const originalConnection = pendingGraphConnection(graphRecordKey, observedRevision) ?? currentPending;
        if (originalConnection !== null && result.connectionIdentity !== originalConnection) {
          if (isCurrent()) {
            setGraphPending(currentPending !== null);
            setGraphMessage("Select the original Semwright connection to confirm this Graph recording.");
          }
          return;
        }
        if (confirmsRecordedProjectRevision(project, result.report, observedRevision))
          clearGraphRecord(graphRecordKey, observedRevision, result.connectionIdentity);
      }
      if (!isCurrent()) return;
      setGraph(report);
      const pending = pendingGraphConnection(graphRecordKey, graphRevision) !== null;
      setGraphPending(pending);
      if (record) setGraphMessage("Saved revision recorded in Graph.");
      else if (!report && !(pending && graphSubject === project.id))
        setGraphMessage("Canonical provenance is unavailable for this source.");
    } catch (reason) {
      if (isCurrent())
        setGraphMessage(typeof reason === "string" ? reason : reason instanceof Error ? reason.message : "Canonical Graph request failed.");
    } finally {
      graphRequest.current = false;
      if (isCurrent()) setGraphBusy(false);
    }
  }

  async function inspect(cursor: number | null) {
    if (!desktopMode || requestRef.current) return;
    requestRef.current = true;
    const epoch = ++epochRef.current;
    setBusy(true);
    setError(null);
    if (cursor === null) {
      setRows([]);
      setTotal(null);
      setNext(null);
      setComplete(false);
      setCheckedBytes(0);
    }
    try {
      const limit = 8;
      const report: AssetIntegrityPage = await assetIntegrityPage(project, cursor, limit);
      if (epoch !== epochRef.current) return;
      const start = cursor ?? 0;
      const end = Math.min(start + limit, project.assets.length);
      const expectedNext = end < project.assets.length ? end : null;
      const expectedAssets = project.assets.slice(start, end);
      if (report.project_id !== project.id
        || report.generation !== project.generation
        || report.revision !== project.revision
        || report.total_assets !== project.assets.length
        || report.next !== expectedNext
        || report.complete !== (expectedNext === null)
        || !Array.isArray(report.items)
        || report.items.length !== expectedAssets.length
        || report.items.some((item, index) => item?.asset_id !== expectedAssets[index].id)
      ) {
        throw new Error("Asset integrity report did not match this project revision and requested page.");
      }
      setRows((previous) => cursor === null ? report.items : [...previous, ...report.items]);
      setTotal(report.total_assets);
      setNext(report.next);
      setComplete(report.complete);
      setCheckedBytes((bytes) => (cursor === null ? 0 : bytes) + report.checked_bytes);
    } catch (reason) {
      if (epoch === epochRef.current) {
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    } finally {
      if (epoch === epochRef.current) setBusy(false);
      requestRef.current = false;
    }
  }

  return (
    <div className="workspace-scroll table-view dependencies-integrity">
      <header className="workspace-heading">
        <div>
          <h2>Dependencies</h2>
          <p>
            Inspect saved sources and read dependency evidence from the canonical Project Graph.
          </p>
        </div>
        <span className="status-pill status-unknown">
          GRAPH · {earlierGraphRevision ? "EARLIER REVISION" : graph?.view.asset.knowledge.freshness.toUpperCase() ?? "UNKNOWN"}
        </span>
      </header>
      <section className="asset-audit" aria-label="Canonical Graph provenance">
        <div className="asset-audit-head">
          <label>Graph source
            <select value={graphSubject} disabled={graphBusy} onChange={event => {
              graphEpoch.current++;
              setGraphSubject(event.currentTarget.value);
              setGraph(null);
              setGraphBusy(false);
              setGraphMessage(null);
            }}>
              <option value={project.id}>Saved project</option>
              {project.assets.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
            </select>
          </label>
          <button type="button" className="button compact" disabled={!desktopMode || graphBusy}
            onClick={() => void inspectGraph()}>Read Graph provenance</button>
          {desktopMode && graphSubject === project.id &&
            <button type="button" className="button compact" disabled={graphBusy || graphPending}
              onClick={() => void inspectGraph(true)}>Record saved revision in Graph</button>}
        </div>
        {(graphMessage || (graphPending && graphSubject === project.id)) &&
          <p role="status">{graphMessage ?? projectGraphUnconfirmed}</p>}
        {earlierGraphRevision && <p>Recorded project r{observedProjectRevision} · Saved project r{graphRevision}</p>}
        {graph && <GraphProvenanceEvidence graph={graph} />}
      </section>
      <section className="asset-audit" aria-label="Local asset SHA-256 integrity">
        <div className="asset-audit-head">
          <div>
            <strong>Local asset integrity</strong>
            <p>Checks exact content-addressed blob bytes already referenced by r{project.revision}.
              No creative edits, renderer jobs, arbitrary filesystem paths or Graph claims.</p>
          </div>
          <button className="button compact" type="button" onClick={() => void inspect(null)}
            disabled={!desktopMode || busy}>
            <RefreshCw size={13} aria-hidden="true" />
            {busy ? "Checking…" : total === null ? "Check local assets" : "Restart integrity check"}
          </button>
        </div>
        <div className="asset-audit-summary" role="status">
          {total === null ? (
            <>
              <CircleDashed size={15} aria-hidden="true" />
              {desktopMode
                ? "Not checked · no SHA-256 result claimed"
                : "Local verification is unavailable in browser demo mode"}
            </>
          ) : (
            <>
              {problems > 0 ? <TriangleAlert size={15} aria-hidden="true" />
                : complete && rows.length > 0 && verified === rows.length
                  ? <CircleCheck size={15} aria-hidden="true" />
                  : <CircleDashed size={15} aria-hidden="true" />}
              <span>{rows.length} / {total} assets inspected · {verified} verified ·
                {" "}{problems} integrity problems · {Math.floor(checkedBytes / 1024)} KiB hashed
                {complete ? " · all references examined" : " · more references remain"}
              </span>
            </>
          )}
        </div>
        {error && (
          <div className="asset-audit-error" role="alert">
            <TriangleAlert size={16} aria-hidden="true" />
            <span>{error} Earlier results are not a complete current verification.
              Restart the check before making delivery decisions.</span>
          </div>
        )}
        {total !== null && !complete && (
          <div className="asset-audit-more">
            <span>Version-bound SHA-256 results; individual large files can remain unverified.</span>
            <button className="button compact" type="button"
              aria-label="Check next local asset page"
              disabled={busy || next === null || error !== null}
              onClick={() => void inspect(next)}>
              Check next assets
            </button>
          </div>
        )}
      </section>
      <div className="data-table" role="table" aria-label="Project asset dependencies and integrity">
        <div className="data-row dependency-row data-head" role="row">
          <span>Source asset</span><span>Recorded consumer</span>
          <span>Source revision</span><span>Local integrity</span>
        </div>
        {project.assets.map((asset) => {
          const relatedTracks = project.audio.voice_tracks
            .filter((track) => track.asset_id === asset.id);
          const info = summaries.get(asset.id);
          return (
            <div className="data-row dependency-row" role="row" key={asset.id}
              aria-label={"Asset " + asset.name}>
              <span title={asset.media_type}>{asset.name}</span>
              <span>{relatedTracks.length
                ? relatedTracks.map((track) => "Voice: " + track.label).join(", ")
                : "Not established (Graph needed)"}</span>
              <span>{asset.source_revision ?? "unspecified"}</span>
              <span className={"asset-audit-result " +
                (info && isProblem(info.status) ? "problem" : "")}>
                {info ? descriptions[info.status] : "Not checked"}
                {info?.size_bytes !== null && info?.size_bytes !== undefined
                  ? <small>{" · " + Math.ceil(info.size_bytes / 1024) + " KiB"}</small>
                  : null}
              </span>
            </div>
          );
        })}
      </div>
      {project.assets.length === 0 && (
        <p className="honesty-note">No asset references exist in this project.
          This says nothing about external Graph dependencies.</p>
      )}
      <p className="honesty-note">
        A verified SHA-256 proves only the local bytes for that saved digest at
        inspection time, not usage in a rendered scene, source rights, or Graph admission.
      </p>
    </div>
  );
}
