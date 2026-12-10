import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, ChevronRight, CircleCheck, CircleDashed, FileText, RefreshCw, Search, TriangleAlert } from "./studioIcons";
import { assetIntegrityPage } from "./api";
import { assetReferences } from "./assetReferences";
import { normalizeEditorSearch } from "./editorCommandSearch";
import type {
  AssetIntegrityPage, AssetIntegrityRecord, AssetIntegrityStatus, Project,
} from "./types";
import { Button } from "./ui";

const descriptions: Record<AssetIntegrityStatus, string> = {
  verified: "SHA-256 verified",
  missing: "Missing local blob",
  corrupt: "SHA-256 mismatch",
  unsafe: "Unsafe filesystem path",
  unreadable: "Cannot read local blob",
  not_content_addressed: "Not imported / no digest",
  deferred_by_budget: "Not checked within size budget",
};

const fileVerificationCopy = {
  fileUnavailable: "Saved file unavailable",
  localFile: "Local file",
  unspecifiedSource: "Source unspecified",
  title: "File integrity",
  revision: (revision: number) => "Saved revision r" + revision,
  check: "Check this file",
  checking: "Checking…",
  again: "Check again",
  retry: "Try again",
  pending: { title: "Checking file", note: "Reading the local copy for this saved revision." },
  idle: { title: "Not checked", note: "Check the local copy against the saved file." },
  browser: { title: "Desktop check required", note: "Open Studio Desktop to verify this local file." },
  error: "Could not check this file",
  errorNote: "Try again to read the same saved file.",
  diagnostic: "Reader error",
  details: "Verification details",
  digest: "Saved SHA-256",
  type: "File type",
  size: "Local size",
  bytes: (size: number) => new Intl.NumberFormat("en").format(size) + " bytes",
  references: "Saved references",
  noReferences: "No saved references",
  results: {
    verified: { title: "Local file verified", note: "The local bytes match the saved file. Preview availability is separate." },
    missing: { title: "Local file missing", note: "Studio found no local copy for the saved SHA-256." },
    corrupt: { title: "Local file does not match", note: "The local bytes differ from the saved SHA-256." },
    unsafe: { title: "Local path could not be verified", note: "The local path failed the storage safety check." },
    unreadable: { title: "Local file could not be read", note: "Studio could not read the bytes to verify this file." },
    not_content_addressed: { title: "No saved digest", note: "This revision has no SHA-256 to verify the file against." },
    deferred_by_budget: { title: "Size limit reached", note: "The integrity reader reached its size limit before verifying this file." },
  } satisfies Record<AssetIntegrityStatus, { title: string; note: string }>,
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
  focusedAssetQualifier,
  onReturnToMedia,
  returnView,
  onReturnViewFocused,
}: {
  project: Project;
  desktopMode: boolean;
  onOpenScene: (sceneId: string, origin: DependencyReferenceOrigin) => void;
  focusedAssetId?: string;
  focusedAssetQualifier?: string;
  onReturnToMedia?: () => void;
  returnView?: DependencyReferenceOrigin;
  onReturnViewFocused: () => void;
}) {
  const references = useMemo(() => assetReferences(project), [project]);
  const focusedIndex = focusedAssetId ? project.assets.findIndex(asset => asset.id === focusedAssetId) : -1;
  const focusedAsset = project.assets[focusedIndex];
  const origin = useRef(returnView).current;
  const integrity = origin?.integrity;
  const [query, setQuery] = useState(origin?.query ?? "");
  const [onlyIssues, setOnlyIssues] = useState(origin?.onlyIssues ?? false);
  const heading = useRef<HTMLHeadingElement>(null);
  const restoredButton = useRef<HTMLButtonElement>(null);
  const focusedFile = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const target = restoredButton.current ?? focusedFile.current ?? heading.current;
    target?.focus({ preventScroll: true });
    if (restoredButton.current || focusedFile.current) target?.scrollIntoView({ block: "nearest" });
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
  async function inspect(cursor: number | null) {
    if (!desktopMode || requestRef.current || (focusedAssetId && focusedIndex < 0)) return;
    // The integrity reader uses the exact saved asset order. A one-item
    // page leaves the entire byte budget for the file the editor opened.
    const offset = focusedAssetId ? (focusedIndex > 0 ? focusedIndex : null) : cursor;
    const limit = focusedAssetId ? 1 : 8;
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
      const report: AssetIntegrityPage = await assetIntegrityPage(project, offset, limit);
      if (epoch !== epochRef.current) return;
      if (report.project_id !== project.id
        || report.generation !== project.generation
        || report.revision !== project.revision
        || report.total_assets !== project.assets.length
        || report.complete !== (report.next === null)
        || (report.next !== null && report.next <= (offset ?? 0))
        || report.items.length > limit
        || (focusedAssetId && report.items[0]?.asset_id !== focusedAssetId)
      ) {
        throw new Error("Asset integrity report did not match this project revision.");
      }
      setRows((previous) => cursor === null ? report.items
        : [...previous, ...report.items.filter((item) =>
          !previous.some((seen) => seen.asset_id === item.asset_id))]);
      setTotal(focusedAssetId ? 1 : report.total_assets);
      setNext(focusedAssetId ? null : report.next);
      setComplete(Boolean(focusedAssetId) || report.complete);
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

  function savedReferences(assetId: string) {
    const uses = references.get(assetId) ?? [];
    return uses.length === 0 ? fileVerificationCopy.noReferences : <ul className="asset-reference-list">
      {uses.map(({ key, role, label, scene }) => (
        <li key={key}>
          <span className="asset-reference-role">{role}</span>
          {label && <span>{label}</span>}
          {scene && <button type="button" className="asset-reference-link"
            ref={origin?.assetId === assetId && origin.referenceKey === key ? restoredButton : undefined}
            aria-label={"Open scene " + scene.name} onClick={() => onOpenScene(scene.id, {
              assetId, referenceKey: key, query, onlyIssues,
              integrity: { rows, next, total, complete, checkedBytes, error },
            })}>
            <span>{scene.name}</span><ArrowUpRight size={12} aria-hidden="true" />
          </button>}
        </li>
      ))}
    </ul>;
  }

  const backToMedia = onReturnToMedia ? <Button className="button dependency-file-back" onClick={onReturnToMedia}>
    <ArrowLeft size={14} aria-hidden="true" /> Back to Media
  </Button> : null;
  const header = <header className="workspace-heading">
    <div><h2 ref={heading} tabIndex={-1}>Dependencies</h2></div>
    {!focusedAsset && (backToMedia ?? <span className="status-pill status-unknown">Graph status unknown</span>)}
  </header>;

  if (focusedAssetId) {
    const copy = fileVerificationCopy;
    const result = summaries.get(focusedAssetId);
    const state = busy ? copy.pending : result ? copy.results[result.status] :
      desktopMode ? copy.idle : copy.browser;
    const tone = result?.status === "verified" ? "verified" :
      result && isProblem(result.status) ? "problem" : "neutral";
    const StatusIcon = tone === "verified" ? CircleCheck : tone === "problem" ? TriangleAlert : CircleDashed;
    return <div className="workspace-scroll table-view dependencies-integrity dependencies-focused">
      {header}
      {focusedAsset ? <>
        <section className="dependency-file-heading" aria-labelledby="dependency-file-name">
          <span className="dependency-file-icon"><FileText size={19} aria-hidden="true" /></span>
          <div>
            <h3 id="dependency-file-name" ref={focusedFile} tabIndex={-1}
              aria-describedby={focusedAssetQualifier ? "dependency-file-qualifier" : undefined}><bdi>{focusedAsset.name}</bdi></h3>
            {focusedAssetQualifier && <p id="dependency-file-qualifier" className="dependency-file-qualifier">{focusedAssetQualifier}</p>}
            <p>{focusedAsset.source_revision === "local-import" ? copy.localFile : focusedAsset.source_revision ?? copy.unspecifiedSource}</p>
          </div>
        </section>
        <section className="dependency-file-audit" aria-labelledby="dependency-file-audit-title">
          <header>
            <h4 id="dependency-file-audit-title">{copy.title}</h4>
            <p>{copy.revision(project.revision)}</p>
          </header>
          {error ? <div className="dependency-file-result" data-tone="problem" role="alert">
            <TriangleAlert size={17} aria-hidden="true" />
            <div><strong>{copy.error}</strong><p>{copy.errorNote}</p></div>
          </div> : <div className="dependency-file-result" data-tone={tone} role="status" aria-atomic="true">
            <StatusIcon size={17} aria-hidden="true" />
            <div><strong>{state.title}</strong><p>{state.note}</p></div>
          </div>}
          <div className="dependency-file-actions">
            <Button className="button dependency-file-check"
              onClick={() => void inspect(null)} disabled={!desktopMode} aria-disabled={busy || undefined}>
              <RefreshCw size={13} aria-hidden="true" />
              {busy ? copy.checking : error ? copy.retry : result ? copy.again : copy.check}
            </Button>
            {backToMedia}
          </div>
          <details className="dependency-file-details">
            <summary><ChevronRight size={14} aria-hidden="true" />{copy.details}</summary>
            <dl>
              <div><dt>{copy.type}</dt><dd>{focusedAsset.media_type}</dd></div>
              {result?.size_bytes != null && <div><dt>{copy.size}</dt><dd>{copy.bytes(result.size_bytes)}</dd></div>}
              {focusedAsset.content_sha256 && <div><dt>{copy.digest}</dt><dd><code>{focusedAsset.content_sha256}</code></dd></div>}
              {error && <div><dt>{copy.diagnostic}</dt><dd>{error}</dd></div>}
            </dl>
          </details>
        </section>
        <section className="dependency-file-references" aria-labelledby="dependency-file-references-title">
          <h4 id="dependency-file-references-title">{copy.references}</h4>
          {savedReferences(focusedAsset.id)}
        </section>
      </> : <p className="honesty-note" role="status">{copy.fileUnavailable}</p>}
    </div>;
  }

  const terms = normalizeEditorSearch(query).trim().split(/\s+/).filter(Boolean);
  const visibleAssets = project.assets.filter(asset => {
    const info = summaries.get(asset.id);
    if (onlyIssues && (!info || !isProblem(info.status))) return false;
    if (terms.length === 0) return true;
    const uses = references.get(asset.id) ?? [];
    const text = normalizeEditorSearch([asset.name, asset.media_type, asset.source_revision === "local-import" ? "Local file" : asset.source_revision,
      ...uses.flatMap(use => [use.role, use.label, use.scene?.name])].join(" "));
    return terms.every(term => text.includes(term));
  });

  const localIntegrity = (
    <section className="asset-audit" aria-label="Local asset SHA-256 integrity">
      <div className="asset-audit-head">
        <div><strong>Local asset integrity</strong><p>Verify local files against revision r{project.revision}.</p></div>
        <Button size="compact" className="button compact" onClick={() => void inspect(null)}
          disabled={!desktopMode} aria-disabled={busy || undefined}>
          <RefreshCw size={13} aria-hidden="true" />
          {busy ? "Checking…" : total === null ? "Check local assets" : "Restart integrity check"}
        </Button>
      </div>
      <div className="asset-audit-summary" role="status">
        {total === null ? <>
          <CircleDashed size={15} aria-hidden="true" />
          {desktopMode ? "Not checked" : "Local verification is unavailable in browser demo mode"}
        </> : <>
          {problems > 0 ? <TriangleAlert size={15} aria-hidden="true" />
            : complete && rows.length > 0 && verified === rows.length
              ? <CircleCheck size={15} aria-hidden="true" />
              : <CircleDashed size={15} aria-hidden="true" />}
          <span>{rows.length} / {total} assets inspected. {verified} verified, {problems} with
            integrity problems. {Math.floor(checkedBytes / 1024)} KiB hashed.
            {complete ? " Check complete." : " More assets remain."}
          </span>
        </>}
      </div>
      {error && <div className="asset-audit-error" role="alert">
        <TriangleAlert size={16} aria-hidden="true" />
        <span>{error} Earlier results are incomplete. Restart the check before delivery.</span>
      </div>}
      {total !== null && !complete && <div className="asset-audit-more">
        <span>Version-bound SHA-256 results; individual large files can remain unverified.</span>
        <Button size="compact" className="button compact" aria-label="Check next local asset page"
          disabled={busy || next === null || error !== null} onClick={() => void inspect(next)}>Check next assets</Button>
      </div>}
    </section>
  );

  return (
    <div className="workspace-scroll table-view dependencies-integrity">
      {header}
      {localIntegrity}
      {project.assets.length > 0 && <div className="workspace-filter-row">
        <label><Search size={15} aria-hidden="true" />
          <input type="search" aria-label="Find dependencies" placeholder="Find dependencies" value={query}
            onChange={event => setQuery(event.target.value)} />
        </label>
        {(rows.length > 0 || onlyIssues) && <Button size="compact" className="button compact" aria-pressed={onlyIssues}
          onClick={() => setOnlyIssues(value => !value)}>Integrity issues</Button>}
      </div>}
      <div className="data-table" role="table" aria-label="Project asset dependencies and integrity">
        <div className="data-row dependency-row data-head" role="row">
          <span role="columnheader">Source asset</span><span role="columnheader">Saved references</span>
          <span role="columnheader">Source revision</span>
          <span role="columnheader">Local integrity</span>
        </div>
        {visibleAssets.map((asset) => {
          const info = summaries.get(asset.id);
          return (
            <div className="data-row dependency-row" role="row" key={asset.id} aria-label={"Asset " + asset.name}>
              <span role="cell" className="dependency-source" data-studio-tooltip={asset.media_type}>{asset.name}</span>
              <div role="cell" className="dependency-uses">{savedReferences(asset.id)}</div>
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
      {project.assets.length > 0 && visibleAssets.length === 0 && !busy && !error && <p className="honesty-note" role="status">
        {onlyIssues && terms.length === 0 ? "No integrity issues in the checked assets." : "No matching dependencies."}
      </p>}
      {project.assets.length === 0 && (
        <p className="honesty-note">Import an asset to trace it here.</p>
      )}
    </div>
  );
}
