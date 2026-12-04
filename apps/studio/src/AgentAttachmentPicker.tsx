import { useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { AssistantAssetReference } from "./assistantExchange";
import { normalizeEditorSearch } from "./editorCommandSearch";
import { assetKind, type AssetDescription } from "./MediaWorkspace";
import { Check, FileText, Plus, Search } from "./studioIcons";
import type { Asset } from "./types";

type AttachedAsset = Asset & { content_sha256: string };
export type AttachableMedia = AssetDescription & { asset: AttachedAsset };

const visibleResultLimit = 12;

export default function AgentAttachmentPicker({ trigger, media, attached, selection, disabled, onAttach }: {
  trigger: RefObject<HTMLButtonElement | null>;
  media: readonly AttachableMedia[];
  attached: readonly AssistantAssetReference[];
  disabled: boolean;
  selection?: { label: string; attach: () => void };
  onAttach: (asset: AttachedAsset) => void;
}) {
  const popupId = useId();
  const popup = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const terms = normalizeEditorSearch(query).split(/\s+/).filter(Boolean);
  const matching = open ? media.filter(({ asset, context, qualifier }) => {
    const searchable = normalizeEditorSearch([asset.name, asset.media_type, context, qualifier].join(" "));
    return terms.every(term => searchable.includes(term));
  }) : [];
  const visible = matching.slice(0, visibleResultLimit);

  useLayoutEffect(() => {
    if (!open) return;
    const panel = popup.current;
    const button = trigger.current;
    if (!panel || !button) return;
    const align = () => {
      const anchor = button.getBoundingClientRect();
      const { width, height } = panel.getBoundingClientRect();
      const margin = 8, gap = 5;
      const above = anchor.top - height - gap;
      const below = anchor.bottom + gap;
      const top = above >= margin ? above : below;
      panel.style.left = Math.max(margin, Math.min(anchor.left, window.innerWidth - width - margin)) + "px";
      panel.style.top = Math.max(margin, Math.min(top, window.innerHeight - height - margin)) + "px";
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(panel);
    window.addEventListener("resize", align);
    window.addEventListener("scroll", align, true);
    search.current?.focus({ preventScroll: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", align);
      window.removeEventListener("scroll", align, true);
    };
  }, [open, trigger]);

  const select = (attach: () => void) => {
    popup.current?.hidePopover();
    attach();
  };

  return <>
    <button type="button" className="button compact" ref={trigger} disabled={disabled}
      aria-label="Attach references" data-studio-tooltip="Attach references" popoverTarget={popupId}
      aria-controls={popupId} aria-expanded={open}>
      <Plus size={15} aria-hidden="true" /><span>Attach</span>
    </button>
    <div id={popupId} ref={popup} popover="auto" className="agent-attachment-picker" role="group"
      aria-label="Attach project references" onToggle={event => {
        const shown = event.newState === "open";
        setOpen(shown);
        if (!shown) setQuery("");
      }} onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter" && event.target === search.current) event.preventDefault();
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        popup.current?.hidePopover();
        trigger.current?.focus({ preventScroll: true });
      }}>
      {selection && <button type="button" className="button compact agent-attachment-selection" aria-label="Attach selection"
        onClick={() => select(selection.attach)}>
        <Plus size={15} aria-hidden="true" />
        <span><bdi>{selection.label}</bdi><small>Editor selection</small></span>
      </button>}
      <label className="agent-attachment-search">
        <span className="sr-only">Find project media</span>
        <Search size={15} aria-hidden="true" />
        <input ref={search} type="search" value={query} placeholder="Find project media"
          onChange={event => setQuery(event.target.value)} />
      </label>
      {visible.length ? <ul className="agent-attachment-results" aria-label="Project media">
        {visible.map(({ asset, context, qualifier }) => {
          const alreadyAttached = attached.some(item => item.id === asset.id && item.sha256 === asset.content_sha256);
          const identity = qualifier || context || assetKind(asset.media_type);
          return <li key={asset.id}>
            <button type="button" className="button compact" aria-label={qualifier ? asset.name + ", " + qualifier : asset.name}
              disabled={alreadyAttached} onClick={() => select(() => onAttach(asset))}>
              <FileText size={15} aria-hidden="true" /><span><bdi>{asset.name}</bdi><small>{identity}</small></span>
              {alreadyAttached && <Check size={15} aria-hidden="true" />}
            </button>
          </li>;
        })}
      </ul> : open && <p className="agent-attachment-note" role="status">No matching media.</p>}
      {matching.length > visibleResultLimit && <p className="agent-attachment-note">Refine your search to see more files.</p>}
    </div>
  </>;
}
