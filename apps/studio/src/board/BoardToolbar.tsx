import { Fragment } from "react";
import { Button, IconButton } from "../ui";
import { File as FileGlyph, MousePointer2, MoveRight, Plus, Square, Type, type StudioIcon } from "../studioIcons";
import { BeatGlyph, EllipseGlyph, FrameGlyph, HandGlyph, LassoGlyph, NoteGlyph } from "./boardIcons";
import { boardShortcutHint, type BoardShortcutId } from "./boardShortcuts";

export type BoardTool = "select" | "hand" | "lasso" | "note" | "text" | "rect" | "ellipse" | "scene" | "beat" | "arrow";

const TOOLS: readonly { tool: BoardTool; label: string; icon: StudioIcon; shortcut: BoardShortcutId; hint?: string }[] = [
  { tool: "select", label: "Select", icon: MousePointer2, shortcut: "board-select" },
  { tool: "hand", label: "Hand", icon: HandGlyph, shortcut: "board-hand" },
  { tool: "lasso", label: "Lasso", icon: LassoGlyph, shortcut: "board-lasso" },
  { tool: "scene", label: "New scene", icon: FrameGlyph, shortcut: "board-scene", hint: "New scene, added to the film" },
  { tool: "note", label: "Note", icon: NoteGlyph, shortcut: "board-note" },
  { tool: "text", label: "Text", icon: Type, shortcut: "board-text" },
  { tool: "rect", label: "Rectangle", icon: Square, shortcut: "board-rect" },
  { tool: "ellipse", label: "Ellipse", icon: EllipseGlyph, shortcut: "board-ellipse" },
  { tool: "beat", label: "Beat", icon: BeatGlyph, shortcut: "board-beat" },
  { tool: "arrow", label: "Arrow", icon: MoveRight, shortcut: "board-arrow" },
];

/** The floating tool island at the bottom of the board. */
export default function BoardToolbar({ tool, onTool, fileUnavailable, onAddFile, onQuickInsert, unavailable, onReadBoard, readUnavailable = null }: {
  tool: BoardTool;
  /** Tools that cannot be used here, with the reason shown as their tooltip. */
  unavailable?: Partial<Record<BoardTool, string>>;
  onTool: (tool: BoardTool) => void;
  /** Why files cannot be added here, or null when they can. */
  fileUnavailable: string | null;
  onAddFile: () => void;
  onQuickInsert: () => void;
  /** Ask the Agent about the whole board: it answers or changes the board. Omitted where no agent can be asked. */
  onReadBoard?: () => void;
  /** Why the whole board cannot be read now, or null. */
  readUnavailable?: string | null;
}) {
  return <div className="board-toolbar" role="toolbar" aria-label="Board tools" onPointerDown={event => event.stopPropagation()}>
    {TOOLS.map(({ tool: value, label, icon, shortcut, hint }, index) => {
      const reason = unavailable?.[value];
      // Three groups: pick and move, make, bring in.
      return <Fragment key={value}>{index === 3 && <span className="board-toolbar-rule" aria-hidden="true" />}<IconButton icon={icon} label={label} pressed={tool === value} aria-disabled={reason ? true : undefined}
        data-studio-tooltip={reason ?? (hint ?? label) + " (" + boardShortcutHint(shortcut) + ")"}
        aria-keyshortcuts={boardShortcutHint(shortcut).replace(" ", "+")} onClick={() => { if (!reason) onTool(value); }} /></Fragment>;
    })}
    <span className="board-toolbar-rule" aria-hidden="true" />
    <IconButton icon={FileGlyph} label="Add file" aria-disabled={fileUnavailable ? true : undefined}
      data-studio-tooltip={fileUnavailable ?? "Add file (" + boardShortcutHint("board-file") + ")"}
      onClick={() => { if (!fileUnavailable) onAddFile(); }} />
    <IconButton icon={Plus} label="Quick insert" data-studio-tooltip={"Quick insert (" + boardShortcutHint("board-quick-insert") + ")"}
      onClick={onQuickInsert} />
    {onReadBoard && <>
      <span className="board-toolbar-rule" aria-hidden="true" />
      <Button variant="ghost" size="compact" className="board-toolbar-read" aria-disabled={readUnavailable ? true : undefined}
        data-studio-tooltip={readUnavailable ?? "Ask about the board, or ask for changes to it (Ctrl Enter)"}
        onClick={() => { if (!readUnavailable) onReadBoard(); }}>Ask the Agent</Button>
    </>}
  </div>;
}
