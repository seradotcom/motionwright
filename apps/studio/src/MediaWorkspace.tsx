import { ArrowLeft, ArrowUp, ArrowUpRight, AssistantAI, AudioLines, Box, ChevronRight, File, FileText, Film, FolderOpen, Image, Play, Plus, Search, Shapes, X } from "./studioIcons";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { assetPosterSupported, assetPreviewSupported } from "./assetPreview";
import MediaPoster from "./MediaPoster";
import { normalizeEditorSearch } from "./editorCommandSearch";
import OriginalAssetPreviewButton from "./OriginalAssetPreview";
import type { Asset, Project } from "./types";
import "./media-workspace.css";

type MediaFileSelection = { query: string; assetType: string; assetId: string };
export type MediaBrowseState = Omit<MediaFileSelection, "assetId"> & { assetId: string | null };
export type MediaAssetSelection = MediaFileSelection & { capsuleId: string };
export type MediaDependencySelection = MediaFileSelection & { launcher: "details" | "preview" };
export type ImportedMedia = { name: string; mediaType: string; assetId: string | null };

export interface AssetDescription {
  asset: Asset;
  context: string;
  qualifier: string;
}

const mediaResultsCopyEn = { empty: "No matching assets.", reset: "Clear filters" };

const mediaKindOrder = ["Image", "Video", "Audio", "Model", "Document", "File"] as const;
const mediaGroupLabel = {Image: "Images", Video: "Video", Audio: "Audio", Model: "3D models", Document: "Documents", File: "Other files"};

const assetKinds = {
  Image: Image, Video: Film, Audio: AudioLines, Model: Box, Document: FileText, File,
};

export function assetKind(mediaType: string): keyof typeof assetKinds {
  const format = mediaType.split("/", 1)[0];
  if (format === "image") return "Image";
  if (format === "video") return "Video";
  if (format === "audio") return "Audio";
  if (format === "model") return "Model";
  if (format === "text" || mediaType === "application/json" || mediaType === "application/pdf") return "Document";
  return "File";
}

export function assetDisplayFormat(name: string, mediaType: string) {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1];
  const subtype = mediaType.split(";", 1)[0].split("/")[1];
  return extension?.toUpperCase()
    ?? (!subtype || subtype === "octet-stream" ? "File" : subtype.replace(/^x-/, "").toUpperCase());
}

const fileNameSegmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter() : null;

function mediaFileNameParts(name: string) {
  const characters = fileNameSegmenter
    ? Array.from(fileNameSegmenter.segment(name), ({ segment }) => segment)
    : Array.from(name);
  if (characters.length <= 12) return { head: name, tail: "" };
  const start = characters.length - 12;
  const ending = characters.slice(start).join("");
  const tail = /\s/u.test(characters[start - 1]) ? ending : ending.replace(/^\S+\s+(?=\S)/u, "");
  return { head: name.slice(0, name.length - tail.length), tail };
}

export default function MediaWorkspace({ project, assets, busy, desktopMode, renderImport, explorerSelection, onReturnToExplorer, onReturnToCapture, returnToOrigin, openImporter, originalAssetId, onOpenNativeSource, onAttachToAgent, restoredSource, onRestoredSource, onInspectDependency, restoredDependency, onRestoredDependency, onBrowseComponents, restoredBrowse, onBrowseRestored }: {
  project: Project;
  assets: readonly AssetDescription[];
  busy: boolean;
  desktopMode: boolean;
  renderImport: (close: (asset: ImportedMedia | undefined) => void) => ReactNode;
  explorerSelection?: { assetId: string };
  onReturnToExplorer?: () => void;
  onReturnToCapture?: () => void;
  returnToOrigin?: {label: string; action: (lastImported?: ImportedMedia) => void};
  openImporter?: boolean;
  originalAssetId?: string | null;
  onOpenNativeSource?: (selection: MediaAssetSelection) => void;
  onAttachToAgent?: (asset: Asset, launcher: HTMLButtonElement) => void;
  restoredSource?: MediaAssetSelection;
  onRestoredSource?: () => void;
  onInspectDependency: (selection: MediaDependencySelection) => void;
  restoredDependency?: MediaDependencySelection;
  onRestoredDependency: () => void;
  onBrowseComponents?: (view: MediaBrowseState) => void;
  restoredBrowse?: MediaBrowseState;
  onBrowseRestored?: () => void;
}) {
  const restoredSelection = restoredDependency ?? restoredSource ?? restoredBrowse;
  const entryAssetId = explorerSelection?.assetId ?? originalAssetId;
  const lastExplorerSelection = useRef(explorerSelection);
  const [query, setQuery] = useState(restoredSelection?.query ?? "");
  const [type, setType] = useState(restoredSelection?.assetType ?? "");
  const [selectedId, setSelectedId] = useState<string | null>(restoredSelection ? restoredSelection.assetId : entryAssetId ?? null);
  const restoredDependencyId = useRef(restoredDependency?.assetId).current;
  const returnedFileMissing = restoredDependencyId !== undefined && selectedId === restoredDependencyId
    && !assets.some(({ asset }) => asset.id === restoredDependencyId);
  const [importOpen, setImportOpen] = useState(desktopMode && (openImporter || originalAssetId === null) && !restoredSelection);
  const importer = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const importLauncher = useRef<HTMLButtonElement>(null);
  const restoreImportLauncher = useRef(false);
  const returnLauncher = useRef<HTMLButtonElement>(null);
  const componentsLauncher = useRef<HTMLButtonElement>(null);
  const focusAfterImport = useRef(false);
  const lastImported = useRef<ImportedMedia | undefined>(undefined);
  const restoredLauncher = useRef<HTMLButtonElement>(null);
  const dependencyLauncher = useRef<HTMLButtonElement>(null);
  const previewLauncher = useRef<HTMLButtonElement>(null);
  const entered = useRef(false);
  const layout = useRef<HTMLDivElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const selectedRow = useRef<HTMLButtonElement>(null);
  const revealDetail = useRef(false);
  const focusDetail = () => {
    detailHeading.current?.focus({ preventScroll: true });
    detailHeading.current?.scrollIntoView({ block: "start", inline: "nearest" });
  };
  useLayoutEffect(() => {
    if (entered.current) return;
    entered.current = true;
    const launcher = restoredDependency?.launcher === "details" ? dependencyLauncher.current
      : restoredDependency?.launcher === "preview" ? previewLauncher.current : restoredLauncher.current;
    const target = returnedFileMissing ? searchInput.current ?? heading.current
      : restoredBrowse && restoredSelection === restoredBrowse ? componentsLauncher.current ?? heading.current
      : restoredSelection ? launcher ?? selectedRow.current ?? heading.current
      : openImporter ? importer.current?.querySelector("input") ?? heading.current
      : entryAssetId && assets.some(({ asset }) => asset.id === entryAssetId) ? detailHeading.current : heading.current;
    if (target && target === detailHeading.current) {
      focusDetail();
    } else {
      target?.focus({ preventScroll: true });
      if (openImporter || entryAssetId || restoredSelection) target?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    if (restoredDependency) onRestoredDependency();
    else if (restoredSource) onRestoredSource?.();
    else if (restoredBrowse) onBrowseRestored?.();
  }, [openImporter, entryAssetId, assets, restoredSelection, restoredDependency, restoredSource, restoredBrowse,
    onRestoredSource, onRestoredDependency, onBrowseRestored, returnedFileMissing]);
  useLayoutEffect(() => {
    if (!revealDetail.current) return;
    revealDetail.current = false;
    focusDetail();
  });
  const groups = useMemo(() => mediaKindOrder.filter(kind => assets.some(({ asset }) => assetKind(asset.media_type) === kind)), [assets]);
  const currentType = groups.find(kind => kind === type) ?? "";
  const visible = useMemo(() => {
    const terms = normalizeEditorSearch(query).trim().split(/\s+/).filter(Boolean);
    return assets.filter(({ asset, context, qualifier }) => {
      if (currentType && assetKind(asset.media_type) !== currentType) return false;
      const text = normalizeEditorSearch([asset.name, asset.media_type, context, qualifier].join(" "));
      return terms.every(term => text.includes(term));
    });
  }, [assets, currentType, query]);
  const explorerAssetMissing = explorerSelection && !assets.some(({ asset }) => asset.id === explorerSelection.assetId);
  const selected = visible.find(item => item.asset.id === selectedId)
    ?? (returnedFileMissing || (explorerAssetMissing && selectedId === explorerSelection?.assetId) ? undefined : visible[0]);
  useLayoutEffect(() => {
    if (explorerSelection === lastExplorerSelection.current) return;
    lastExplorerSelection.current = explorerSelection;
    if (!explorerSelection || explorerAssetMissing) return;
    const { assetId } = explorerSelection;
    const visibleAsset = visible.some(({ asset }) => asset.id === assetId);
    if (visibleAsset && selected?.asset.id === assetId) {
      setSelectedId(assetId);
      focusDetail();
      return;
    }
    if (!visibleAsset) {
      setQuery("");
      setType("");
    }
    setSelectedId(assetId);
    revealDetail.current = true;
  }, [explorerAssetMissing, explorerSelection, selected, visible]);
  useLayoutEffect(() => {
    if (busy || importOpen || !focusAfterImport.current) return;
    const id = lastImported.current?.assetId;
    if (id && assets.some(item => item.asset.id === id)) {
      const hiddenByFilters = !visible.some(item => item.asset.id === id);
      if (hiddenByFilters || selectedId !== id) {
        if (hiddenByFilters) {
          setQuery("");
          setType("");
        }
        setSelectedId(id);
        return;
      }
    }
    focusAfterImport.current = false;
    if (returnLauncher.current) returnLauncher.current.focus();
    else if (id && selected?.asset.id === id) focusDetail();
    else importLauncher.current?.focus();
  }, [assets, busy, importOpen, selected, selectedId, visible]);
  useLayoutEffect(() => {
    if (importOpen || !restoreImportLauncher.current) return;
    restoreImportLauncher.current = false;
    importLauncher.current?.focus();
  }, [importOpen]);

  const importButton = <button type="button" className={"button" + (importOpen ? "" : " button-primary")}
    ref={importLauncher} disabled={busy} aria-expanded={importOpen} onClick={() => {
      restoreImportLauncher.current = importOpen;
      setImportOpen(!importOpen);
    }}>
    {importOpen ? <><X size={15} aria-hidden="true" /> Close import</>
      : <><Plus size={15} aria-hidden="true" /> Import asset</>}
  </button>;
  const showHeaderImport = desktopMode && (assets.length > 0 || importOpen);
  const inspectSelectedDependencies = (launcher: MediaDependencySelection["launcher"]) => {
    if (selected) onInspectDependency({ query, assetType: currentType, assetId: selected.asset.id, launcher });
  };
  const previewable = selected ? assetPreviewSupported(selected.asset) : false;
  const SelectedGlyph = selected ? assetKinds[assetKind(selected.asset.media_type)] : null;
  const sourceCapsules = selected && onOpenNativeSource ? project.production_design?.capsules.filter(capsule =>
    capsule.source_asset_id === selected.asset.id && capsule.source_sha256 === selected.asset.content_sha256 &&
    project.scenes.some(scene => scene.id === capsule.scene_id)) ?? [] : [];

  return <section className="workspace-scroll media-workspace" aria-label="Media library">
    <header className="workspace-section-heading">
      <h2 ref={heading} tabIndex={-1}>
        <span className="workspace-heading-icon" aria-hidden="true"><Image size={18} /></span>{"Media"}
      </h2>
      {(showHeaderImport || onReturnToExplorer || onReturnToCapture || returnToOrigin || onBrowseComponents) && <div className="media-header-actions">
        {onReturnToExplorer && <button type="button" className="button" onClick={onReturnToExplorer}>
          <ArrowLeft size={15} aria-hidden="true" /> Back to project explorer
        </button>}
        {onBrowseComponents && <button type="button" ref={componentsLauncher} className="button media-components-action"
          disabled={busy || importOpen} onClick={() => onBrowseComponents({ query, assetType: currentType, assetId: selected?.asset.id ?? selectedId })}>
          <Shapes size={16} aria-hidden="true" /> Browse components
        </button>}
        {showHeaderImport && importButton}
        {returnToOrigin && <button type="button" className="button media-origin-return" ref={returnLauncher} disabled={busy}
          onClick={() => returnToOrigin.action(lastImported.current)}>
          <ArrowLeft size={15} aria-hidden="true" /> {returnToOrigin.label}
        </button>}
        {onReturnToCapture && <button type="button" className="button" disabled={busy} onClick={onReturnToCapture}>
          <ArrowLeft size={15} aria-hidden="true" /> Back to Capture sources
        </button>}
      </div>}
    </header>
    {desktopMode && importOpen && <div ref={importer} className="media-import">
      {renderImport(asset => {
        lastImported.current = asset;
        focusAfterImport.current = true;
        setImportOpen(false);
      })}
    </div>}
    {!desktopMode && <p className="media-note">Open the desktop app to import or preview original files.</p>}
    {(explorerAssetMissing || returnedFileMissing) && <p className="media-note" role="status">This project file is no longer available.</p>}
    {assets.length === 0 ? <div className="media-empty-results">
      <p className="media-note">No assets saved in this project.</p>
      {desktopMode && !importOpen && importButton}
    </div> : <>
      <div className="media-filters">
        <label className="media-search"><Search size={16} aria-hidden="true" />
          <input ref={searchInput} type="search" aria-label="Find assets" placeholder="Find assets" value={query}
            onChange={event => setQuery(event.target.value)} />
        </label>
        {groups.length > 1 && <select aria-label="Asset type" value={currentType} onChange={event => setType(event.target.value)}>
          <option value="">All file types</option>
          {groups.map(kind => <option key={kind}>{kind}</option>)}
        </select>}
      </div>
      {visible.length === 0 ? <div className="media-empty-results">
        <p className="media-note" role="status">{mediaResultsCopyEn.empty}</p>
        <button type="button" className="button" onClick={() => {
          setQuery("");
          setType("");
          searchInput.current?.focus();
        }}>{mediaResultsCopyEn.reset}</button>
      </div> :
        <div className="media-layout" ref={layout}>
          <ul className="media-assets" role="list" aria-label="Saved assets">
            {groups.map(kind => {
              const items = visible.filter(({ asset }) => assetKind(asset.media_type) === kind);
              if (!items.length) return null;
              const visual = kind === "Image" || kind === "Video";
              const Glyph = assetKinds[kind];
              return <li key={kind} className="media-asset-group" data-media-kind={kind}>
                <h3>{mediaGroupLabel[kind]}</h3>
                <ul className={visual ? "media-contact-sheet" : "media-typed-rows"} aria-label={mediaGroupLabel[kind]}>
                {items.map(({ asset, context, qualifier }) => {
                  const { head, tail } = mediaFileNameParts(asset.name);
                  const identity = qualifier || context || kind;
                  const format = assetDisplayFormat(asset.name, asset.media_type);
                  const caption = qualifier || (!visual && context !== kind ? context : "");
                  return <li key={asset.id}>
                    <button type="button" className={"media-asset-row" + (visual ? " media-asset-tile" : "")} aria-pressed={selected?.asset.id === asset.id}
                      aria-label={asset.name + " " + identity}
                      ref={selected?.asset.id === asset.id ? selectedRow : undefined}
                      onClick={() => {
                        const stacked = layout.current && getComputedStyle(layout.current).getPropertyValue("--media-stacked").trim() === "1";
                        if (stacked && selected?.asset.id === asset.id) focusDetail();
                        else revealDetail.current = Boolean(stacked);
                        setSelectedId(asset.id);
                      }}>
                      {visual ? <span className="media-asset-cover" aria-hidden="true">
                        <MediaPoster className="media-asset-thumbnail" asset={asset} project={project} enabled={desktopMode}>
                          <Glyph size={20} />
                        </MediaPoster>
                        {kind === "Video" && <span className="media-video-indicator"><Play size={13} /></span>}
                      </span> : <span className="media-asset-icon" aria-hidden="true"><Glyph size={17} /></span>}
                      <span className="media-asset-label">
                        <strong className="media-asset-filename" dir="auto" data-studio-tooltip={asset.name}>
                          <span className="media-file-head">{head}</span>{tail && <span className="media-file-tail">{tail}</span>}
                        </strong>
                        <span className="media-asset-meta">
                          <span>{format}</span>{caption && <bdi>{caption}</bdi>}
                        </span>
                      </span>
                    </button>
                  </li>;
                })}
                </ul>
              </li>;
            })}
          </ul>
          {selected && <section className="media-detail" aria-label="Selected asset">
            <div className="media-detail-title">
              <span className="media-asset-icon" aria-hidden="true">{SelectedGlyph && <SelectedGlyph size={17} />}</span>
              <div>
                <h3 tabIndex={-1} ref={detailHeading}>{selected.asset.name}</h3>
                {(selected.qualifier || selected.context) && <p className="media-note">{selected.qualifier || selected.context}</p>}
              </div>
            </div>
            {desktopMode && assetPosterSupported(selected.asset) && <MediaPoster className="media-asset-thumbnail media-detail-poster"
              asset={selected.asset} project={project} enabled>
              {SelectedGlyph && <SelectedGlyph size={26} />}
            </MediaPoster>}
            <dl>
              <div><dt>File type</dt><dd className="media-file-type">{selected.asset.media_type}</dd></div>
              {selected.asset.source_revision === "local-import" ? <div><dt>Source</dt><dd>Local file</dd></div>
                : selected.asset.source_revision && <div><dt>Source revision</dt><dd>{selected.asset.source_revision}</dd></div>}
            </dl>
            {previewable && desktopMode && <OriginalAssetPreviewButton key={selected.asset.id}
              project={project} asset={selected.asset} disabled={busy}
              displayName={[selected.asset.name, selected.qualifier].filter(Boolean).join(" ")} showLabel
              launcherRef={previewLauncher}
              onInspectDependency={() => inspectSelectedDependencies("preview")} />}
            {!previewable && (selected.asset.content_sha256
              ? <p className="media-note">Preview unavailable for this file type.</p>
              : <div className="media-missing-original">
                <p className="media-note">Original file unavailable.</p>
                <button type="button" className="button" ref={dependencyLauncher}
                  onClick={() => inspectSelectedDependencies("details")}>
                  Inspect saved dependency <ArrowUpRight size={14} aria-hidden="true" />
                </button>
              </div>)}
            {selected.asset.content_sha256 && <button type="button" className="button media-dependency-launcher"
              ref={dependencyLauncher} disabled={busy} onClick={() => inspectSelectedDependencies("details")}>
              View dependencies <ArrowUpRight size={14} aria-hidden="true" />
            </button>}
            {onAttachToAgent && selected.asset.content_sha256 && <button type="button" className="button"
              disabled={busy} onClick={event => onAttachToAgent(selected.asset, event.currentTarget)}>
              <AssistantAI size={15} aria-hidden="true" /> Add to Agent
            </button>}
            {sourceCapsules.length > 0 && <div className="media-source-links" aria-label="Editable sources">
              {sourceCapsules.map(capsule => <button type="button" key={capsule.id} className="button"
                ref={capsule.id === restoredSource?.capsuleId ? restoredLauncher : undefined}
                aria-label={"Open native source " + capsule.label} disabled={busy}
                onClick={() => onOpenNativeSource?.({ query, assetType: currentType, assetId: selected.asset.id, capsuleId: capsule.id })}>
                <FolderOpen size={15} aria-hidden="true"/> {sourceCapsules.length === 1 ? "Open native source" : capsule.label}
              </button>)}
            </div>}
            <button type="button" className="button media-back" onClick={() => {
              selectedRow.current?.focus({ preventScroll: true });
              selectedRow.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
            }}><ArrowUp size={14} aria-hidden="true" /> Back to selected file</button>
            {selected.asset.content_sha256 && <details className="detail-disclosure media-digest">
              <summary><ChevronRight size={14} aria-hidden="true" /> Source digest</summary>
              <code>{selected.asset.content_sha256}</code>
            </details>}
          </section>}
        </div>}
    </>}
  </section>;
}
