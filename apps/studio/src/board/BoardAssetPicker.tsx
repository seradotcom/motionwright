import { useEffect, useMemo, useRef, useState } from "react";
import { MenuRow } from "../ui";
import { Film, FolderOpen, Image as ImageGlyph, Volume2 } from "../studioIcons";
import type { Asset } from "../types";

export type BoardMediaKind = "image" | "video" | "audio";

/** The card kind an asset becomes on the board, or null for files the board cannot show. */
export function boardKindForAsset(asset: Pick<Asset, "media_type">): BoardMediaKind | null {
  const type = asset.media_type.toLowerCase();
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  return null;
}

export function boardAssets(assets: readonly Asset[]): Asset[] {
  return assets.filter(asset => boardKindForAsset(asset) !== null);
}

const GLYPH = { image: ImageGlyph, video: Film, audio: Volume2 } as const;

/** A small list of the project's media; picking one places it on the board. */
export default function BoardAssetPicker({ assets, at, onPick, onClose, onFromComputer }: {
  assets: readonly Asset[];
  /** Opens the computer's file picker. Omitted where files cannot be imported. */
  onFromComputer?: () => void;
  at: { x: number; y: number };
  onPick: (asset: Asset) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => {
    const query = search.trim().toLowerCase();
    return boardAssets(assets).filter(asset => !query || asset.name.toLowerCase().includes(query));
  }, [assets, search]);
  useEffect(() => {
    root.current?.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true });
    const close = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) onClose(); };
    document.addEventListener("pointerdown", close, true);
    return () => document.removeEventListener("pointerdown", close, true);
  }, [onClose]);
  return <div ref={root} className="board-popover board-asset-picker" role="dialog" aria-label="Add file"
    style={{ transform: "translate(" + at.x + "px, " + at.y + "px)" }}
    onPointerDown={event => event.stopPropagation()}
    onKeyDown={event => { event.stopPropagation(); if (event.key === "Escape") { event.preventDefault(); onClose(); } }}>
    {assets.length > 6 && <input className="board-quick-search" aria-label="Find a file" placeholder="Find a file" value={search}
      onChange={event => setSearch(event.target.value)} />}
    <div className="board-quick-list">
      {shown.map(asset => {
        const kind = boardKindForAsset(asset)!;
        return <MenuRow key={asset.id} icon={GLYPH[kind]} label={asset.name} onClick={() => onPick(asset)} />;
      })}
      {shown.length === 0 && <p className="board-quick-empty">No files match.</p>}
    </div>
    {onFromComputer && <div className="board-quick-list board-asset-picker-more">
      <MenuRow icon={FolderOpen} label="From your computer…" onClick={onFromComputer} />
    </div>}
  </div>;
}
