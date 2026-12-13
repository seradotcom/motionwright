import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { filterPaletteCommands, type PaletteSearchItem } from "../editorCommandSearch";
import { MenuRow } from "../ui";
import { File as FileGlyph, MoveRight, Square, Type, type StudioIcon } from "../studioIcons";
import { BeatGlyph, EllipseGlyph, FrameGlyph, NoteGlyph } from "./boardIcons";

export type QuickInsertKind = "note" | "text" | "shape" | "ellipse" | "scene" | "beat" | "arrow" | "file";

type QuickInsertItem = PaletteSearchItem & { id: QuickInsertKind; icon: StudioIcon };

const ITEMS: readonly QuickInsertItem[] = [
  { id: "note", label: "Note", group: "Insert", description: "A 200 by 200 note", keywords: "sticky", icon: NoteGlyph },
  { id: "text", label: "Text", group: "Insert", description: "A title or explanation", keywords: "heading label", icon: Type },
  { id: "shape", label: "Rectangle", group: "Insert", description: "A rectangle to mark an area", keywords: "shape box", icon: Square },
  { id: "ellipse", label: "Ellipse", group: "Insert", description: "An ellipse to mark an area", keywords: "shape oval circle", icon: EllipseGlyph },
  { id: "scene", label: "New scene", group: "Insert", description: "A scene of the film, with a frame for its cards", keywords: "frame group", icon: FrameGlyph },
  { id: "beat", label: "Beat", group: "Insert", description: "A story beat with an objective", keywords: "story moment", icon: BeatGlyph },
  { id: "arrow", label: "Arrow", group: "Insert", description: "A transition from one scene to another", keywords: "transition link connect", icon: MoveRight },
  { id: "file", label: "File", group: "Insert", description: "Media already in this project", keywords: "image video audio media asset", icon: FileGlyph },
];

/**
 * "/" or "+" opens this short searchable list at the cursor. Enter inserts
 * the highlighted kind where the cursor was; Escape closes.
 */
export default function BoardQuickInsert({ at, fileUnavailable, shapesUnavailable = null, onPick, onClose }: {
  at: { x: number; y: number };
  /** Why shapes cannot be inserted here, or null when they can. */
  shapesUnavailable?: string | null;
  /** Why File cannot be inserted, or null when it can. */
  fileUnavailable: string | null;
  onPick: (kind: QuickInsertKind) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  const items = useMemo(() => filterPaletteCommands(ITEMS.map(item =>
    item.id === "file" && fileUnavailable ? { ...item, disabled: true, description: fileUnavailable }
      : (item.id === "shape" || item.id === "ellipse") && shapesUnavailable ? { ...item, disabled: true, description: shapesUnavailable } : item),
  search), [fileUnavailable, search, shapesUnavailable]);
  const current = Math.min(active, Math.max(0, items.length - 1));

  useEffect(() => { input.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const close = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) onClose(); };
    document.addEventListener("pointerdown", close, true);
    return () => document.removeEventListener("pointerdown", close, true);
  }, [onClose]);

  const pick = (item: QuickInsertItem | undefined) => {
    if (!item || item.disabled) return;
    onPick(item.id);
  };
  const onKeyDown = (event: ReactKeyboardEvent) => {
    event.stopPropagation();
    if (event.key === "Escape") { event.preventDefault(); onClose(); }
    else if (event.key === "ArrowDown") { event.preventDefault(); setActive((current + 1) % Math.max(1, items.length)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive((current - 1 + items.length) % Math.max(1, items.length)); }
    else if (event.key === "Enter") { event.preventDefault(); pick(items[current]); }
  };

  return <div ref={root} className="board-popover board-quick-insert" style={{ transform: "translate(" + at.x + "px, " + at.y + "px)" }}
    onKeyDown={onKeyDown} onPointerDown={event => event.stopPropagation()}>
    <input ref={input} className="board-quick-search" role="combobox" aria-expanded="true" aria-controls={listId}
      aria-activedescendant={items[current] ? listId + "-" + items[current].id : undefined} aria-label="Insert on the board"
      placeholder="Insert" value={search} onChange={event => { setSearch(event.target.value); setActive(0); }} />
    <div id={listId} role="listbox" aria-label="Kinds" className="board-quick-list">
      {items.map((item, index) => <MenuRow key={item.id} id={listId + "-" + item.id} role="option" aria-selected={index === current}
        tabIndex={-1} icon={item.icon} label={item.label} description={item.disabled ? item.description : undefined}
        data-active={index === current || undefined} disabled={item.disabled} aria-disabled={item.disabled || undefined}
        onPointerEnter={() => setActive(index)} onClick={() => pick(item)} />)}
      {items.length === 0 && <p className="board-quick-empty">No matches</p>}
    </div>
  </div>;
}
