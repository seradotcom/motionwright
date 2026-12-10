import { useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { AssistantAssetReference } from "./assistantExchange";
import { normalizeEditorSearch } from "./editorCommandSearch";
import { assetKind, type AssetDescription } from "./MediaWorkspace";
import { Check, FileText, Plus, Search } from "./studioIcons";
import type { Asset } from "./types";
import { Button } from "./ui";

type AttachedAsset = Asset & { content_sha256: string };
export type AttachableMedia = AssetDescription & { asset: AttachedAsset };

const visibleResultLimit = 12;

export default function AgentAttachmentPicker({ trigger, popup, media, attached, selection, disabled, onAttach, onDismiss, onClose }: {
  trigger: RefObject<HTMLButtonElement | null>;
  popup: RefObject<HTMLDivElement | null>;
  media: readonly AttachableMedia[];
  attached: readonly AssistantAssetReference[];
  disabled: boolean;
  selection?: { label: string; attach: () => void };
  onAttach: (asset: AttachedAsset) => void;
  onDismiss: () => void;
  onClose: () => void;
}) {
  const popupId = useId();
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
      const margin = 8, gap = 5;
      const above = Math.max(0, anchor.top - gap - margin);
      const below = Math.max(0, window.innerHeight - anchor.bottom - gap - margin);
      const opensAbove = above >= 276 || above >= below;
      panel.style.setProperty("--attachment-picker-space", (opensAbove ? above : below) + "px");
      const { width, height } = panel.getBoundingClientRect();
      panel.style.left = Math.max(margin, Math.min(anchor.left, window.innerWidth - width - margin)) + "px";
      panel.style.top = (opensAbove ? anchor.top - gap - height : anchor.bottom + gap) + "px";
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
  }, [open, popup, trigger]);

  const select = (attach: () => void) => {
    popup.current?.hidePopover();
    attach();
  };

  return <>
    <Button size="compact" className="button compact" ref={trigger} disabled={disabled}
      aria-label="Attach references" data-studio-tooltip="Attach references" popoverTarget={popupId}
      aria-controls={popupId} aria-expanded={open}>
      <Plus size={15} aria-hidden="true" /><span>Attach</span>
    </Button>
    <div id={popupId} ref={popup} popover="auto" className="agent-attachment-picker" role="group"
      aria-label="Attach project references" onToggle={event => {
        const shown = event.newState === "open";
        setOpen(shown);
        if (!shown) {
          setQuery("");
          onClose();
        }
      }} onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          popup.current?.hidePopover();
          onDismiss();
          return;
        }
        const fromSearch = event.target === search.current;
        const arrow = event.key === "ArrowDown" || event.key === "ArrowUp";
        if (!(arrow || (fromSearch && event.key === "Enter"))) return;
        const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(".agent-attachment-results button:not(:disabled)")];
        const current = buttons.findIndex(button => button === event.target);
        if (!fromSearch && current < 0) return;
        event.preventDefault();
        if (!buttons.length) return;
        if (!arrow && matching.length === visible.length && buttons.length === 1) {
          buttons[0].click();
          return;
        }
        const next = event.key === "ArrowUp"
          ? (current <= 0 ? buttons.length - 1 : current - 1)
          : (current + 1) % buttons.length;
        buttons[next].focus();
      }}>
      <label className="agent-attachment-search">
        <span className="sr-only">Find project media</span>
        <Search size={15} aria-hidden="true" />
        <input ref={search} type="search" value={query} placeholder="Find project media"
          onChange={event => setQuery(event.target.value)} />
      </label>
      <div className="agent-attachment-scroll">
        {selection && <Button size="compact" className="button compact agent-attachment-selection" aria-label="Attach selection"
          onClick={() => select(selection.attach)}>
          <Plus size={15} aria-hidden="true" />
          <span><bdi>{selection.label}</bdi><small>Editor selection</small></span>
        </Button>}
        {visible.length ? <ul className="agent-attachment-results" aria-label="Project media">
          {visible.map(({ asset, context, qualifier }) => {
            const alreadyAttached = attached.some(item => item.id === asset.id && item.sha256 === asset.content_sha256);
            const qualifierText = qualifier || context;
            return <li key={asset.id}>
              <Button size="compact" className="button compact" aria-label={qualifier ? asset.name + ", " + qualifier : asset.name}
                disabled={alreadyAttached} onClick={() => select(() => onAttach(asset))}>
                <FileText size={15} aria-hidden="true" />
                <span>
                  <bdi>{asset.name}</bdi>
                  <small className="agent-attachment-meta">
                    <span>{assetKind(asset.media_type)}</span>{qualifierText && <bdi>{qualifierText}</bdi>}
                  </small>
                </span>
                {alreadyAttached && <Check size={15} aria-hidden="true" />}
              </Button>
            </li>;
          })}
        </ul> : open && <p className="agent-attachment-note" role="status">No matching media.</p>}
        {matching.length > visibleResultLimit && <p className="agent-attachment-note">Refine your search to see more files.</p>}
      </div>
    </div>
  </>;
}
