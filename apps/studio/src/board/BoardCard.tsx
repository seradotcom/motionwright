import { memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import MediaPoster from "../MediaPoster";
import { File as FileGlyph, Film, GitBranch, Image as ImageGlyph, Volume2 } from "../studioIcons";
import type { Asset, Project } from "../types";
import type { BoardItem } from "./planningBoardContract";
import { BeatGlyph } from "./boardIcons";

/** A linked frame shows its scene's number and live name; a Draft has neither; a missing scene keeps the last name. */
export type BoardFrameInfo = { state: "linked" | "draft" | "missing"; number: number | null; count: number; sceneName: string | null };

export function frameTitle(item: BoardItem, frame?: BoardFrameInfo): string {
  return (frame?.state === "linked" ? frame.sceneName : null) || item.text || "Untitled scene";
}

export type BoardEditPatch = { text?: string; detail?: string };

const KIND_NAMES: Record<BoardItem["kind"], string> = {
  image: "Image", video: "Video", audio: "Audio", note: "Note", text: "Text", shape: "Shape", scene_frame: "Scene", beat: "Beat",
};

export function plural(count: number, word: string) {
  return count + " " + word + (count === 1 ? "" : "s");
}

/** What a screen reader hears for a card: its kind and its words. */
export function boardItemName(item: BoardItem, asset: Asset | undefined, frame?: BoardFrameInfo): string {
  if (item.kind === "scene_frame") {
    const prefix = frame?.state === "linked" ? "Scene " + frame.number + ": " : frame?.state === "draft" ? "Draft scene: " : "Scene: ";
    return prefix + frameTitle(item, frame) + ", " + plural(frame?.count ?? 0, "item") + (frame?.state === "missing" ? ", not in this branch" : "");
  }
  if (item.kind === "shape") return (item.shape === "ellipse" ? "Ellipse" : "Rectangle") + (item.text ? ": " + item.text : "");
  if (item.kind === "image" || item.kind === "video" || item.kind === "audio") {
    const label = item.text || asset?.name || "File not in this project";
    return KIND_NAMES[item.kind] + ": " + label;
  }
  if (item.kind === "beat") return "Beat: " + (item.text || "Untitled beat") + (item.detail ? ", " + item.detail : "");
  return KIND_NAMES[item.kind] + ": " + (item.text || "Empty");
}

export function InlineText({ value, multiline, placeholder, label, onCommit, onCancel, className, maxLength }: {
  value: string; multiline: boolean; placeholder: string; label: string; className?: string; maxLength?: number;
  onCommit: (value: string) => void; onCancel: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const field = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    const element = field.current;
    if (!element) return;
    element.focus({ preventScroll: true });
    element.select();
  }, []);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save) onCommit(draft); else onCancel();
  };
  const onKeyDown = (event: ReactKeyboardEvent) => {
    event.stopPropagation();
    if (event.key === "Escape") { event.preventDefault(); finish(false); }
    if (event.key === "Enter" && (!multiline || !event.shiftKey)) { event.preventDefault(); finish(true); }
  };
  const common = {
    ref: field, value: draft, placeholder, "aria-label": label, maxLength, className: "board-inline-field " + (className ?? ""),
    onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
    onKeyDown, onBlur: () => finish(true), onPointerDown: (event: { stopPropagation(): void }) => event.stopPropagation(),
  };
  return multiline ? <textarea {...common} /> : <input {...common} />;
}

function BeatEditor({ item, onCommit, onCancel }: { item: BoardItem; onCommit: (patch: BoardEditPatch) => void; onCancel: () => void }) {
  const [text, setText] = useState(item.text);
  const [detail, setDetail] = useState(item.detail);
  const form = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  useEffect(() => { form.current?.querySelector("input")?.focus({ preventScroll: true }); }, []);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save) onCommit({ text, detail }); else onCancel();
  };
  const onKeyDown = (event: ReactKeyboardEvent) => {
    event.stopPropagation();
    if (event.key === "Escape") { event.preventDefault(); finish(false); }
    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); finish(true); }
  };
  return <div ref={form} className="board-beat-editor" onKeyDown={onKeyDown} onPointerDown={event => event.stopPropagation()}
    onBlur={event => { if (!form.current?.contains(event.relatedTarget as Node | null)) finish(true); }}>
    <input className="board-inline-field board-beat-label" aria-label="Beat label" placeholder="Label" value={text} onChange={event => setText(event.target.value)} />
    <textarea className="board-inline-field board-beat-objective" aria-label="Beat objective" placeholder="Objective" value={detail}
      onChange={event => setDetail(event.target.value)} />
  </div>;
}

function MediaBody({ item, asset, project, desktop, audioWell = false }: {
  item: BoardItem; asset: Asset | undefined; project: Project; desktop: boolean; audioWell?: boolean;
}) {
  const Glyph = !asset ? FileGlyph : item.kind === "video" ? Film : item.kind === "audio" ? Volume2 : ImageGlyph;
  // A description, when there is one, says more than the file name.
  const caption = item.text || asset?.name || "File not in this project";
  if (item.kind === "audio" && audioWell) {
    // Among video and images, audio takes the same anatomy: a well with its glyph, the name below.
    return <>
      <span className="board-poster" data-audio="" aria-hidden="true"><span className="board-poster-placeholder"><Glyph size={18} aria-hidden="true" /></span></span>
      <span className="board-media-caption" data-missing={!asset || undefined}><span className="board-media-name">{caption}</span></span>
    </>;
  }
  if (item.kind === "audio") {
    const second = item.text && asset ? asset.name : null;
    return <div className="board-audio" data-missing={!asset || undefined}>
      <Glyph size={16} aria-hidden="true" className="board-audio-glyph" />
      <span className="board-audio-copy">
        <span className="board-audio-title">{caption}</span>
        {second && <span className="board-card-caption">{second}</span>}
      </span>
    </div>;
  }
  const placeholder = <span className="board-poster-placeholder"><Glyph size={20} aria-hidden="true" /></span>;
  return <>
    {asset
      ? <MediaPoster className="board-poster" asset={asset} project={project} enabled={desktop}>{placeholder}</MediaPoster>
      : <span className="board-poster" data-missing="" aria-hidden="true">{placeholder}</span>}
    <span className="board-media-caption" data-missing={!asset || undefined}>
      {item.kind === "video" && asset && <Film size={12} aria-hidden="true" className="board-media-kind" />}
      <span className="board-media-name">{caption}</span>
    </span>
  </>;
}

export type BoardCardProps = {
  item: BoardItem;
  asset: Asset | undefined;
  project: Project;
  desktop: boolean;
  selected: boolean;
  editing: boolean;
  block: boolean;
  frame?: BoardFrameInfo;
  /** A frame whose header actions show (selected or under the pointer). */
  actions?: boolean;
  /** The frame an arrow being drawn starts from or would join. */
  ring?: boolean;
  /** Being dragged to another scene in Structured. */
  lifted?: boolean;
  /** Audio drawn with a well, like video, in "All media". */
  audioWell?: boolean;
  onCommitEdit: (id: string, patch: BoardEditPatch) => void;
  onCancelEdit: () => void;
};

/** One card on the board. Pointer gestures are handled by the canvas; the card only draws and edits. */
export const BoardCard = memo(function BoardCard({
  item, asset, project, desktop, selected, editing, block, frame, actions = false, ring = false, lifted = false, audioWell = false, onCommitEdit, onCancelEdit,
}: BoardCardProps) {
  // Position through `translate`, so a lift's `scale` grows the card about its own centre.
  const style = { translate: item.rect.x + "px " + item.rect.y + "px", width: item.rect.w, height: item.rect.h };
  const common = {
    "data-board-item": item.id,
    "data-kind": item.kind,
    "data-selected": selected || undefined,
    "data-tone": item.kind === "note" ? item.tone : undefined,
    "data-shape": item.shape ?? undefined,
    "data-lifted": lifted || undefined,
    "data-editing": editing || undefined,
    role: "button",
    "aria-pressed": selected,
    "aria-label": boardItemName(item, asset, frame) + (item.made_by === "agent" ? ", added by the Agent" : ""),
    "data-made-by": item.made_by ?? undefined,
    tabIndex: 0,
    style,
  };
  if (block) {
    // Far away a frame keeps its number and name; everything else is a plain block of its kind.
    if (item.kind !== "scene_frame") return <div {...common} className="board-card" data-block="" data-poster={item.asset_id && asset ? "" : undefined} />;
    return <div {...common} className="board-card board-frame" data-block="" data-draft={frame?.state === "draft" || undefined}
      data-missing={frame?.state === "missing" || undefined}>
      <div className="board-frame-header" data-board-frame-header="">
        {frame?.state === "linked" && <span className="board-frame-number num">{frame.number}</span>}
        {frame?.state === "draft" && <span className="board-frame-draft">Draft</span>}
        <span className="board-frame-name">{frameTitle(item, frame)}</span>
      </div>
    </div>;
  }
  const commitText = (text: string) => onCommitEdit(item.id, { text });
  // The Agent's mark: a plain word, no colour or icon of its own, gone once the person edits the item.
  const mark = item.made_by === "agent" && !editing ? <span className="board-made-by" aria-hidden="true">Agent</span> : null;

  if (item.kind === "scene_frame") {
    const count = frame?.count ?? 0;
    return <div {...common} className="board-card board-frame" data-linked={frame?.state === "linked" || undefined}
      data-draft={frame?.state === "draft" || undefined} data-missing={frame?.state === "missing" || undefined}
      data-empty={count === 0 || undefined} data-actions={actions || undefined}
      data-ring={ring || undefined}>
      <div className="board-frame-header" data-board-frame-header="">
        {frame?.state === "linked" && <span className="board-frame-number num">{frame.number}</span>}
        {frame?.state === "draft" && <span className="board-frame-draft">Draft</span>}
        {editing
          ? <InlineText value={frameTitle(item, frame)} multiline={false} placeholder="Scene name" label="Scene name" className="board-inline-field board-frame-name-field"
            onCommit={commitText} onCancel={onCancelEdit} />
          : <span className="board-frame-name" data-board-edit-name="">{frameTitle(item, frame)}</span>}
        {frame?.state === "missing"
          ? <span className="board-frame-missing"><GitBranch size={12} aria-hidden="true" />Not in this branch</span>
          : count > 0 && <span className="board-frame-count num" aria-hidden="true">{plural(count, "item")}</span>}
      </div>
      {count === 0 && frame?.state !== "missing" && !editing && <span className="board-frame-hint" aria-hidden="true">Drop media or notes here</span>}
      {mark}
    </div>;
  }

  if (item.kind === "image" || item.kind === "video" || item.kind === "audio") {
    return <div {...common} className="board-card board-media"><MediaBody item={item} asset={asset} project={project} desktop={desktop} audioWell={audioWell} /></div>;
  }

  if (item.kind === "beat") {
    return <div {...common} className="board-card board-beat">
      {editing ? <BeatEditor item={item} onCommit={patch => onCommitEdit(item.id, patch)} onCancel={onCancelEdit} /> : <>
        <span className="board-beat-kicker"><BeatGlyph size={12} aria-hidden="true" />Beat</span>
        <span className="board-card-title">{item.text || "Untitled beat"}</span>
        {item.detail && <span className="board-beat-detail">{item.detail}</span>}
      </>}
      {mark}
    </div>;
  }

  if (item.kind === "shape") {
    return <div {...common} className="board-card board-shape">
      <svg className="board-shape-outline" aria-hidden="true" width="100%" height="100%">
        {item.shape === "ellipse"
          ? <ellipse cx="50%" cy="50%" rx={Math.max(0, item.rect.w / 2 - 1)} ry={Math.max(0, item.rect.h / 2 - 1)} />
          : <rect x="0.5" y="0.5" width={Math.max(0, item.rect.w - 1)} height={Math.max(0, item.rect.h - 1)} className="board-shape-rect" />}
      </svg>
      {editing
        ? <InlineText value={item.text} multiline placeholder="Label" label="Shape label" onCommit={commitText} onCancel={onCancelEdit} />
        : item.text && <span className="board-shape-label">{item.text}</span>}
    </div>;
  }

  if (item.kind === "note") {
    return <div {...common} className="board-card board-note" data-text-size={item.text_size ?? "fit"}>
      {editing
        ? <InlineText value={item.text} multiline placeholder="Write a note" label="Note text" onCommit={commitText} onCancel={onCancelEdit} />
        : <NoteBody text={item.text} size={item.text_size ?? null} width={item.rect.w} height={item.rect.h} />}
      {mark}
    </div>;
  }

  return <div {...common} className="board-card board-text">
    {editing
      ? <InlineText value={item.text} multiline placeholder="Text" label="Text" onCommit={commitText} onCancel={onCancelEdit} />
      : <span className={item.text ? "board-card-body" : "board-card-body board-card-empty"}>{item.text || "Text"}</span>}
    {mark}
  </div>;
});

/** Fitted note text shrinks from the regular size down to this, then scrolls. Board units. */
export const NOTE_FIT_SIZES = [14, 13, 12, 11, 10, 9] as const;

/**
 * A note's words. With no chosen size they shrink step by step until they fit;
 * whatever still does not fit scrolls inside the note.
 */
function NoteBody({ text, size, width, height }: { text: string; size: string | null; width: number; height: number }) {
  const body = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState<number | null>(null);
  const [overflow, setOverflow] = useState(false);
  useLayoutEffect(() => {
    const element = body.current;
    if (!element) return;
    const fits = () => element.scrollHeight <= element.clientHeight + 1;
    if (size === null && text) {
      let chosen: number = NOTE_FIT_SIZES[NOTE_FIT_SIZES.length - 1];
      for (const step of NOTE_FIT_SIZES) {
        element.style.fontSize = step + "px";
        if (fits()) { chosen = step; break; }
      }
      element.style.fontSize = "";
      setFit(chosen);
      element.style.fontSize = chosen + "px";
    } else {
      element.style.fontSize = "";
      setFit(null);
    }
    setOverflow(!fits());
  }, [text, size, width, height]);
  return <span ref={body} className={text ? "board-card-body board-note-body" : "board-card-body board-note-body board-card-empty"}
    data-overflow={overflow || undefined} style={fit ? { fontSize: fit } : undefined}>{text || "Write a note"}</span>;
}
