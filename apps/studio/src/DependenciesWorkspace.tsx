import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, CircleCheck, CircleDashed, RefreshCw, Search, TriangleAlert } from "lucide-react";
import { assetIntegrityPage } from "./api";
import { assetReferences } from "./assetReferences";
import { normalizeEditorSearch } from "./editorCommandSearch";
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

export interface DependencyReferenceOrigin {
  assetId: string;
  referenceKey: string;
  query: string;
  onlyIssues: boolean;
  integrity: {
    rows: AssetIntegrityRecord[];
    next: number | null;
    total: number | null;
    complete: boolean;
    checkedBytes: number;
    error: string | null;
  };
}

export default function DependenciesWorkspace({
  project,
  desktopMode,
  onOpenScene,
  focusedAssetId,
  onReturnToMedia,
  returnView,
  onReturnViewFocused,
}: {
  project: Project;
  desktopMode: boolean;
  onOpenScene: (sceneId: string, origin: DependencyReferenceOrigin) => void;
  focusedAssetId?: string;
  onReturnToMedia?: () => void;
  returnView?: DependencyReferenceOrigin;
  onReturnViewFocused: () => void;
}) {
  const references = useMemo(() => assetReferences(project), [project]);
  const origin = useRef(returnView).current;
  const integrity = origin?.integrity;
  const [query, setQuery] = useState(origin?.query ?? "");
  const [onlyIssues, setOnlyIssues] = useState(origin?.onlyIssues ?? false);
  const heading = useRef<HTMLHeadingElement>(null);
  const restoredButton = useRef<HTMLButtonElement>(null);
  const focusedRow = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const target = restoredButton.current ?? focusedRow.current ?? heading.current;
    target?.focus({ preventScroll: true });
    if (restoredButton.current || focusedRow.current) target?.scrollIntoView({ block: "nearest" });
    if (origin) onReturnViewFocused();
  }, []);
  const [rows, setRows] = useState<AssetIntegrityRecord[]>(integrity?.rows ?? []);
  const [next, setNext] = useState<number | null>(integrity?.next ?? null);
  const [total, setTotal] = useState<number | null>(integrity?.total ?? null);
  const [complete, setComplete] = useState(integrity?.complete ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(integrity?.error ?? null);
  const [checkedBytes, setCheckedBytes] = useState(integrity?.checkedBytes ?? 0);
  const epochRef = useRef(0);
  const requestRef = useRef(false);
  const sourceStamp = JSON.stringify([project.id, project.generation, project.active_branch, project.revision]);

  useEffect(() => {
    // Unmount/change of project invalidates in-flight readback.
    return () => { epochRef.current++; };
  }, [sourceStamp]);

  const summaries = new Map(rows.map((row) => [row.asset_id, row]));
  const problems = rows.filter((row) => isProblem(row.status)).length;
  const verified = rows.filter((row) => row.status === "verified").length;
  const terms = normalizeEditorSearch(query).trim().split(/\s+/).filter(Boolean);
  const visibleAssets = project.assets.filter(asset => {
    if (focusedAssetId) return asset.id === focusedAssetId;
    const info = summaries.get(asset.id);
    if (onlyIssues && (!info || !isProblem(info.status))) return false;
    if (terms.length === 0) return true;
    const uses = references.get(asset.id) ?? [];
    const text = normalizeEditorSearch([asset.name, asset.media_type, asset.source_revision === "local-import" ? "Local file" : asset.source_revision,
      ...uses.flatMap(use => [use.role, use.label, use.scene?.name])].join(" "));
    return terms.every(term => text.includes(term));
  });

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
      const report: AssetIntegrityPage = await assetIntegrityPage(project, cursor, 8);
      if (epoch !== epochRef.current) return;
      if (report.project_id !== project.id
        || report.generation !== project.generation
        || report.revision !== project.revision
        || report.total_assets !== project.assets.length
        || report.complete !== (report.next === null)
        || (report.next !== null && report.next <= (cursor ?? 0))
        || report.items.length > 8
      ) {
        throw new Error("Asset integrity report did not match this project revision.");
      }
      setRows((previous) => cursor === null ? report.items
        : [...previous, ...report.items.filter((item) =>
          !previous.some((seen) => seen.asset_id === item.asset_id))]);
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

  const localIntegrity = (
      <section className="asset-audit" aria-label="Local asset SHA-256 integrity">
        <div className="asset-audit-head">
          <div>
            <strong>Local asset integrity</strong>
            <p>Verify local files against revision r{project.revision}.</p>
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
                ? "Not checked"
                : "Local verification is unavailable in browser demo mode"}
            </>
          ) : (
            <>
              {problems > 0 ? <TriangleAlert size={15} aria-hidden="true" />
                : complete && rows.length > 0 && verified === rows.length
                  ? <CircleCheck size={15} aria-hidden="true" />
                  : <CircleDashed size={15} aria-hidden="true" />}
              <span>{rows.length} / {total} assets inspected. {verified} verified, {problems} with
                integrity problems. {Math.floor(checkedBytes / 1024)} KiB hashed.
                {complete ? " Check complete." : " More assets remain."}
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
  );

  return (
    <div className={"workspace-scroll table-view dependencies-integrity" + (focusedAssetId ? " dependencies-focused" : "")}>
      <header className="workspace-heading">
        <div>
          <h2 ref={heading} tabIndex={-1}>Dependencies</h2>
        </div>
        {onReturnToMedia ? <button type="button" className="button compact" onClick={onReturnToMedia}>
          <ArrowLeft size={14} aria-hidden="true" /> Back to Media
        </button> : <span className="status-pill status-unknown">Graph status unknown</span>}
      </header>
      {!focusedAssetId && localIntegrity}
      {!focusedAssetId && project.assets.length > 0 && <div className="workspace-filter-row">
        <label><Search size={15} aria-hidden="true" />
          <input type="search" aria-label="Find dependencies" placeholder="Find dependencies" value={query}
            onChange={event => setQuery(event.target.value)} />
        </label>
        {(rows.length > 0 || onlyIssues) && <button type="button" className="button compact" aria-pressed={onlyIssues}
          onClick={() => setOnlyIssues(value => !value)}>Integrity issues</button>}
      </div>}
      <div className="data-table" role="table" aria-label="Project asset dependencies and integrity">
        <div className="data-row dependency-row data-head" role="row">
          <span role="columnheader">Source asset</span><span role="columnheader">Saved references</span>
          <span role="columnheader">Source revision</span><span role="columnheader">Local integrity</span>
        </div>
        {visibleAssets.map((asset) => {
          const uses = references.get(asset.id) ?? [];
          const info = summaries.get(asset.id);
          return (
            <div className="data-row dependency-row" role="row" key={asset.id}
              tabIndex={asset.id === focusedAssetId ? -1 : undefined}
              ref={asset.id === focusedAssetId ? focusedRow : undefined} aria-label={"Asset " + asset.name}>
              <span role="cell" className="dependency-source" title={asset.media_type}>{asset.name}</span>
              <div role="cell" className="dependency-uses">
                {uses.length === 0 ? "No saved references" : <ul className="asset-reference-list">
                  {uses.map(({ key, role, label, scene }) => (
                    <li key={key}>
                      <span className="asset-reference-role">{role}</span>
                      {label && <span>{label}</span>}
                      {scene && <button type="button" className="asset-reference-link"
                        ref={origin?.assetId === asset.id && origin.referenceKey === key ? restoredButton : undefined}
                        aria-label={"Open scene " + scene.name} onClick={() => onOpenScene(scene.id, {
                          assetId: asset.id, referenceKey: key, query, onlyIssues,
                          integrity: { rows, next, total, complete, checkedBytes, error },
                        })}>
                        <span>{scene.name}</span><ArrowUpRight size={12} aria-hidden="true" />
                      </button>}
                    </li>
                  ))}
                </ul>}
              </div>
              <span role="cell" className="dependency-revision">{asset.source_revision === "local-import" ? "Local file" : asset.source_revision ?? "Unspecified"}</span>
              <span role="cell" className={"asset-audit-result " +
                (info && isProblem(info.status) ? "problem" : "")}>
                {info ? descriptions[info.status] : "Not checked"}
                {info?.size_bytes !== null && info?.size_bytes !== undefined
                  ? <small>{Math.ceil(info.size_bytes / 1024)} KiB</small>
                  : null}
              </span>
            </div>
          );
        })}
      </div>
      {focusedAssetId && localIntegrity}
      {project.assets.length > 0 && visibleAssets.length === 0 && !busy && !error && <p className="honesty-note" role="status">
        {onlyIssues && terms.length === 0 ? "No integrity issues in the checked assets." : "No matching dependencies."}
      </p>}
      {project.assets.length === 0 && (
        <p className="honesty-note">Import an asset to trace it here.</p>
      )}
    </div>
  );
}
