/**
 * Board shortcuts. They apply only while the board canvas has focus and
 * never inside a text field, so the same letters keep their editor meaning
 * everywhere else. Shaped like the shared registry entries so the shortcut
 * sheet can list them as their own group.
 */
export type BoardShortcutCombo = {
  /** Display key, compared with `event.key` (letters case-insensitively). */
  key: string;
  /** Physical key, compared with `event.code` when set: Shift+1 types "!" on most layouts. */
  code?: string;
  mod?: boolean;
  shift?: boolean;
};

export type BoardShortcutId =
  | "board-select" | "board-hand" | "board-lasso" | "board-note" | "board-text" | "board-rect" | "board-ellipse" | "board-scene"
  | "board-beat" | "board-arrow" | "board-file" | "board-quick-insert" | "board-group" | "board-ask" | "board-duplicate" | "board-delete"
  | "board-undo" | "board-redo" | "board-select-all" | "board-nudge" | "board-nudge-fine" | "board-edit"
  | "board-reverse" | "board-note-colour" | "board-note-colour-back"
  | "board-escape" | "board-layout" | "board-fit-all" | "board-fit-selection" | "board-zoom-in" | "board-zoom-out" | "board-pan";

export type BoardShortcutEntry = {
  id: BoardShortcutId;
  group: "Board";
  label: string;
  combos: readonly BoardShortcutCombo[];
  scope: "board";
  repeat?: boolean;
  singleKey?: boolean;
};

const entry = (id: BoardShortcutId, label: string, combos: BoardShortcutCombo[], extra: Partial<BoardShortcutEntry> = {}): BoardShortcutEntry =>
  ({ id, group: "Board", label, combos, scope: "board", ...extra });

export const boardShortcuts: readonly BoardShortcutEntry[] = [
  entry("board-select", "Select", [{ key: "v" }], { singleKey: true }),
  entry("board-hand", "Hand", [{ key: "h" }], { singleKey: true }),
  entry("board-lasso", "Lasso", [{ key: "l" }], { singleKey: true }),
  entry("board-pan", "Pan while held", [{ key: " " }], { repeat: true }),
  entry("board-note", "Note", [{ key: "n" }], { singleKey: true }),
  entry("board-text", "Text", [{ key: "t" }], { singleKey: true }),
  entry("board-rect", "Rectangle", [{ key: "r" }], { singleKey: true }),
  entry("board-ellipse", "Ellipse", [{ key: "o" }], { singleKey: true }),
  entry("board-scene", "Scene", [{ key: "s" }], { singleKey: true }),
  entry("board-beat", "Beat", [{ key: "b" }], { singleKey: true }),
  entry("board-arrow", "Arrow between scenes", [{ key: "a" }], { singleKey: true }),
  entry("board-file", "Add file", [{ key: "i" }], { singleKey: true }),
  entry("board-quick-insert", "Quick insert", [{ key: "/" }], { singleKey: true }),
  entry("board-group", "Group as scene", [{ key: "g", mod: true }]),
  entry("board-ask", "Ask the Agent about the selection or the board", [{ key: "Enter", mod: true }]),
  entry("board-duplicate", "Duplicate", [{ key: "d", mod: true }]),
  entry("board-delete", "Delete", [{ key: "Delete" }, { key: "Backspace" }]),
  entry("board-undo", "Undo", [{ key: "z", mod: true }], { repeat: true }),
  entry("board-redo", "Redo", [{ key: "z", mod: true, shift: true }, { key: "y", mod: true }], { repeat: true }),
  entry("board-select-all", "Select all", [{ key: "a", mod: true }]),
  entry("board-nudge", "Move the selection 8 px", [{ key: "ArrowLeft" }, { key: "ArrowRight" }, { key: "ArrowUp" }, { key: "ArrowDown" }], { repeat: true }),
  entry("board-nudge-fine", "Move the selection 1 px", [
    { key: "ArrowLeft", shift: true }, { key: "ArrowRight", shift: true }, { key: "ArrowUp", shift: true }, { key: "ArrowDown", shift: true },
  ], { repeat: true }),
  entry("board-edit", "Edit text", [{ key: "Enter" }]),
  entry("board-reverse", "Reverse direction", [{ key: "r", shift: true }], { singleKey: true }),
  entry("board-note-colour", "Next note colour", [{ key: "c" }], { singleKey: true }),
  entry("board-note-colour-back", "Previous note colour", [{ key: "c", shift: true }], { singleKey: true }),
  entry("board-escape", "Stop editing or clear the selection", [{ key: "Escape" }]),
  entry("board-layout", "Switch between Freeform and Structured", [{ key: "a", shift: true }], { singleKey: true }),
  entry("board-fit-all", "Show everything", [{ key: "1", code: "Digit1", shift: true }]),
  entry("board-fit-selection", "Show the selection", [{ key: "2", code: "Digit2", shift: true }]),
  entry("board-zoom-in", "Zoom in", [{ key: "+" }], { repeat: true, singleKey: true }),
  entry("board-zoom-out", "Zoom out", [{ key: "-" }], { repeat: true, singleKey: true }),
];

type KeyEventLike = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">;

export function boardComboMatches(combo: BoardShortcutCombo, event: KeyEventLike): boolean {
  if (event.altKey) return false;
  if (Boolean(combo.mod) !== (event.ctrlKey || event.metaKey)) return false;
  if (combo.code) return event.code === combo.code && Boolean(combo.shift) === event.shiftKey;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (combo.key === "+") return key === "+" || key === "=" || event.code === "NumpadAdd";
  if (combo.key === "-") return key === "-" || key === "_" || event.code === "NumpadSubtract";
  // A symbol carries its own Shift on many layouts; letters and named keys compare Shift exactly.
  if (/^[a-z0-9]$/.test(combo.key) || combo.key.length > 1 || combo.key === " ") {
    if (Boolean(combo.shift) !== event.shiftKey) return false;
  }
  return key === combo.key;
}

/** The board shortcut a key press resolves to, or null. */
export function matchBoardShortcut(event: KeyEventLike & { repeat?: boolean }, singleKeys = true): BoardShortcutEntry | null {
  for (const shortcut of boardShortcuts) {
    if (shortcut.singleKey && !singleKeys) continue;
    if (event.repeat && !shortcut.repeat) continue;
    if (shortcut.combos.some(combo => boardComboMatches(combo, event))) return shortcut;
  }
  return null;
}

export function boardShortcutHint(id: BoardShortcutId, mac = false): string {
  const combo = boardShortcuts.find(item => item.id === id)?.combos[0];
  if (!combo) return "";
  const keys: string[] = [];
  if (combo.mod) keys.push(mac ? "⌘" : "Ctrl");
  if (combo.shift) keys.push(mac ? "⇧" : "Shift");
  keys.push(combo.key === " " ? "Space" : combo.key.length === 1 ? combo.key.toUpperCase() : combo.key);
  return keys.join(" ");
}
