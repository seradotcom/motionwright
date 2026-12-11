import { useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { AssistantAssetReference } from "./assistantExchange";
import { normalizeEditorSearch } from "./editorCommandSearch";
import { assetKind, type AssetDescription } from "./MediaWorkspace";
import { AudioLines, Check, Film, FileText, Image, Layers, Plus, Search } from "./studioIcons";
import type { Asset } from "./types";
import { Button } from "./ui";

type AttachedAsset = Asset & { content_sha256: string };
export type AttachableMedia = AssetDescription & { asset: AttachedAsset };
/** A scene or object that can go with the next request as a reference. */
export type AttachableProjectItem = { id: string; label: string; detail?: string; attached: boolean; attach: () => void };
/** What the next request edits: one choice from a short list, shown above the attachments. */
export type AgentTargetChoice = {
  value: string;
  options: readonly { value: string; label: string; detail?: string; disabled?: boolean }[];
  onChange: (value: string) => void;
};

const visibleResultLimit = 12;

export default function AgentAttachmentPicker({ trigger, popup, media, attached, selection, scenes = [], objects = [], target, disabled, onAttach, onDismiss, onClose }: {
  trigger: RefObject<HTMLButtonElement | null>;
  popup: RefObject<HTMLDivElement | null>;
  media: readonly AttachableMedia[];
  attached: readonly AssistantAssetReference[];
  disabled: boolean;
  selection?: { label: string; attach: () => void };
  scenes?: readonly AttachableProjectItem[];
  objects?: readonly AttachableProjectItem[];
  target?: AgentTargetChoice;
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
  const matchItems = (items: readonly AttachableProjectItem[]) => open
    ? items.filter(item => terms.every(term => normalizeEditorSearch(item.label + " " + (item.detail ?? "")).includes(term))).slice(0, 6) : [];
  const visibleScenes = matchItems(scenes);
  const visibleObjects = matchItems(objects);
  const mediaIcon = (type: string) => type.startsWith("image/") ? Image : type.startsWith("audio/") ? AudioLines
    : type.startsWith("video/") ? Film : FileText;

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
      aria-label="Attach references" data-studio-tooltip="Attach scenes, objects or media" popoverTarget={popupId}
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
        <span className="sr-only">Find scenes, objects and media</span>
        <Search size={15} aria-hidden="true" />
        <input ref={search} type="search" value={query} placeholder="Find scenes, objects and media"
          onChange={event => setQuery(event.target.value)} />
      </label>
      <div className="agent-attachment-scroll">
        {target && target.options.length > 1 && !query && <fieldset className="agent-attachment-target">
          <legend>Editing</legend>
          {target.options.map(option => <label key={option.value} data-disabled={option.disabled || undefined}>
            <input type="radio" name={popupId + "-target"} value={option.value} checked={target.value === option.value}
              disabled={option.disabled} onChange={() => target.onChange(option.value)} />
            <bdi>{option.label}</bdi>{option.detail && <small>{option.detail}</small>}
          </label>)}
        </fieldset>}
        {selection && <Button size="compact" className="button compact agent-attachment-selection" aria-label="Attach selection"
          onClick={() => select(selection.attach)}>
          <Plus size={15} aria-hidden="true" />
          <span><bdi>{selection.label}</bdi><small>Editor selection</small></span>
        </Button>}
        {[["Scenes", visibleScenes, Film], ["Objects in this scene", visibleObjects, Layers]].map(([title, items, Icon]) => {
          const list = items as AttachableProjectItem[];
          const GroupIcon = Icon as typeof Film;
          return list.length > 0 && <section key={title as string} className="agent-attachment-group" aria-label={title as string}>
            <h4>{title as string}</h4>
            <ul className="agent-attachment-results">
              {list.map(item => <li key={item.id}>
                <Button size="compact" className="button compact" aria-label={"Attach " + item.label} disabled={item.attached}
                  onClick={() => select(item.attach)}>
                  <GroupIcon size={15} aria-hidden="true" />
                  <span><bdi>{item.label}</bdi>{item.detail && <small className="agent-attachment-meta"><span>{item.detail}</span></small>}</span>
                  {item.attached && <Check size={15} aria-hidden="true" />}
                </Button>
              </li>)}
            </ul>
          </section>;
        })}
        {visible.length > 0 && <h4 className="agent-attachment-heading">Media</h4>}
        {visible.length ? <ul className="agent-attachment-results" aria-label="Project media">
          {visible.map(({ asset, context, qualifier }) => {
            const alreadyAttached = attached.some(item => item.id === asset.id && item.sha256 === asset.content_sha256);
            const qualifierText = qualifier || context;
            return <li key={asset.id}>
              <Button size="compact" className="button compact" aria-label={qualifier ? asset.name + ", " + qualifier : asset.name}
                disabled={alreadyAttached} onClick={() => select(() => onAttach(asset))}>
                {(() => { const KindIcon = mediaIcon(asset.media_type); return <KindIcon size={15} aria-hidden="true" />; })()}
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
        </ul> : open && !visibleScenes.length && !visibleObjects.length && <p className="agent-attachment-note" role="status">Nothing matches.</p>}
        {matching.length > visibleResultLimit && <p className="agent-attachment-note">Refine your search to see more files.</p>}
      </div>
      <p className="agent-attachment-footer">Attachments go with your next request.</p>
    </div>
  </>;
}
