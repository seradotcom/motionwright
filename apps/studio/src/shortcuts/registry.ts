/**
 * One list of keyboard shortcuts. Handlers, tooltip hints, the command
 * palette and the shortcut sheet all read from here, so a key changes in one
 * place.
 */
/**
 * "workspaces" holds the workspace switches, kept apart from the playback and
 * timeline keys in "editor" so a workspace can turn those off and keep these.
 */
export type ShortcutScope = "global" | "editor" | "workspaces" | "timeline-surface" | "palette";
export type ShortcutGroup = "General" | "Playback" | "Navigate" | "Timeline view" | "Timeline edit" | "Workspaces" | "Command palette";
export type ShortcutCombo = { key: string; mod?: boolean; shift?: boolean };
export type ShortcutEntry = {
  id: string;
  group: ShortcutGroup;
  label: string;
  combos: readonly ShortcutCombo[];
  scope: ShortcutScope;
  /** Accepts key repeat while held. */
  repeat?: boolean;
  /** A letter, digit or symbol with no modifier; can be switched off. */
  singleKey?: boolean;
};

export const shortcutRegistry: readonly ShortcutEntry[] = [
  { id: "palette", group: "General", label: "Open command palette", scope: "global",
    combos: [{ key: "k", mod: true }, { key: "p", mod: true, shift: true }] },
  { id: "shortcuts", group: "General", label: "Show keyboard shortcuts", scope: "editor", combos: [{ key: "?" }], singleKey: true },
  { id: "play-pause", group: "Playback", label: "Play or pause", scope: "editor", combos: [{ key: " " }] },
  { id: "pause", group: "Playback", label: "Pause", scope: "editor", combos: [{ key: "k" }], singleKey: true },
  { id: "play", group: "Playback", label: "Play", scope: "editor", combos: [{ key: "l" }], singleKey: true },
  { id: "step-frame", group: "Navigate", label: "Move the playhead one frame", scope: "editor", repeat: true,
    combos: [{ key: "ArrowLeft" }, { key: "ArrowRight" }] },
  { id: "step-second", group: "Navigate", label: "Move the playhead one second", scope: "editor", repeat: true,
    combos: [{ key: "ArrowLeft", shift: true }, { key: "ArrowRight", shift: true }] },
  { id: "scene-step", group: "Navigate", label: "Go to the previous or next scene", scope: "editor",
    combos: [{ key: "ArrowUp" }, { key: "ArrowDown" }] },
  { id: "toggle-loop", group: "Playback", label: "Loop the current scene", scope: "editor", combos: [{ key: "l", shift: true }] },
  { id: "go-ends", group: "Navigate", label: "Go to the first or last frame", scope: "editor", combos: [{ key: "Home" }, { key: "End" }] },
  { id: "go-timecode", group: "Navigate", label: "Go to a timecode", scope: "editor", combos: [{ key: "g" }], singleKey: true },
  { id: "add-marker", group: "Timeline view", label: "Add a marker at the playhead", scope: "editor", combos: [{ key: "m" }], singleKey: true },
  { id: "zoom", group: "Timeline view", label: "Zoom the timeline in or out", scope: "editor", repeat: true,
    combos: [{ key: "+" }, { key: "-" }], singleKey: true },
  { id: "fit-project", group: "Timeline view", label: "Fit the project", scope: "editor", combos: [{ key: "z" }], singleKey: true },
  { id: "fit-scene", group: "Timeline view", label: "Fit the selected scene", scope: "editor", combos: [{ key: "z", shift: true }], singleKey: true },
  { id: "cycle-snap", group: "Timeline view", label: "Change snapping", scope: "editor", combos: [{ key: "n" }], singleKey: true },
  { id: "toggle-timeline-size", group: "Timeline view", label: "Expand or compact the timeline", scope: "editor", combos: [{ key: "t" }], singleKey: true },
  { id: "pan-timeline", group: "Timeline view", label: "Scroll the timeline half a window", scope: "timeline-surface", repeat: true,
    combos: [{ key: "PageUp" }, { key: "PageDown" }] },
  { id: "timeline-undo", group: "Timeline edit", label: "Undo the last timeline edit", scope: "editor", combos: [{ key: "z", mod: true }], repeat: true },
  { id: "timeline-redo", group: "Timeline edit", label: "Redo a timeline edit", scope: "editor", combos: [{ key: "z", mod: true, shift: true }, { key: "y", mod: true }], repeat: true },
  { id: "split-at-playhead", group: "Timeline edit", label: "Split the beat at the playhead", scope: "editor", combos: [{ key: "s" }], singleKey: true },
  { id: "timeline-copy", group: "Timeline edit", label: "Copy the selected beat", scope: "editor", combos: [{ key: "c", mod: true }] },
  { id: "timeline-paste", group: "Timeline edit", label: "Paste at the playhead", scope: "editor", combos: [{ key: "v", mod: true }] },
  { id: "timeline-delete", group: "Timeline edit", label: "Delete the selected beat", scope: "editor", combos: [{ key: "Delete" }, { key: "Backspace" }] },
  { id: "workspace-narrative", group: "Workspaces", label: "Narrative", scope: "workspaces", combos: [{ key: "1" }], singleKey: true },
  { id: "workspace-timeline", group: "Workspaces", label: "Timeline", scope: "workspaces", combos: [{ key: "2" }], singleKey: true },
  { id: "workspace-review", group: "Workspaces", label: "Review", scope: "workspaces", combos: [{ key: "3" }], singleKey: true },
  { id: "workspace-board", group: "Workspaces", label: "Board", scope: "workspaces", combos: [{ key: "4" }], singleKey: true },
  { id: "palette-move", group: "Command palette", label: "Move through available commands", scope: "palette", combos: [{ key: "ArrowUp" }, { key: "ArrowDown" }] },
  { id: "palette-run", group: "Command palette", label: "Run the selected command", scope: "palette", combos: [{ key: "Enter" }] },
  { id: "palette-close", group: "Command palette", label: "Close the command palette or a menu", scope: "palette", combos: [{ key: "Escape" }] },
];

export const shortcutGroups: readonly ShortcutGroup[] = ["General", "Playback", "Navigate", "Timeline view", "Timeline edit", "Workspaces", "Command palette"];

const singleKeyStorage = "motionwright.shortcuts.singleKey";
export function singleKeyShortcutsEnabled(): boolean {
  try { return localStorage.getItem(singleKeyStorage) !== "off"; } catch { return true; }
}
export function setSingleKeyShortcuts(enabled: boolean) {
  try { localStorage.setItem(singleKeyStorage, enabled ? "on" : "off"); } catch { /* storage unavailable */ }
  window.dispatchEvent(new Event("motionwright:shortcut-settings"));
}

export function isMacPlatform(): boolean {
  const nav = typeof navigator === "undefined" ? null : navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav?.userAgentData?.platform || nav?.platform || "";
  return /mac|iphone|ipad/i.test(platform);
}

const keyNames: Record<string, [mac: string, other: string]> = {
  " ": ["Space", "Space"], ArrowLeft: ["←", "←"], ArrowRight: ["→", "→"], ArrowUp: ["↑", "↑"], ArrowDown: ["↓", "↓"],
  Escape: ["Esc", "Esc"], Enter: ["Enter", "Enter"], PageUp: ["Page Up", "Page Up"], PageDown: ["Page Down", "Page Down"],
  Home: ["Home", "Home"], End: ["End", "End"],
};

/** Keys of one combo, in display order, for a `kbd` list. */
export function comboKeys(combo: ShortcutCombo, mac = isMacPlatform()): string[] {
  const keys: string[] = [];
  if (combo.mod) keys.push(mac ? "⌘" : "Ctrl");
  if (combo.shift) keys.push(mac ? "⇧" : "Shift");
  const named = keyNames[combo.key];
  keys.push(named ? named[mac ? 0 : 1] : combo.key.length === 1 ? combo.key.toUpperCase() : combo.key);
  return keys;
}

export function shortcutEntry(id: string): ShortcutEntry | undefined {
  return shortcutRegistry.find(entry => entry.id === id);
}

/** Plain text for aria-keyshortcuts, e.g. "Control+K Shift+Z". */
export function ariaKeyShortcuts(id: string, mac = isMacPlatform()): string | undefined {
  const entry = shortcutEntry(id);
  if (!entry) return undefined;
  return entry.combos.map(combo => [combo.mod ? (mac ? "Meta" : "Control") : null, combo.shift ? "Shift" : null,
    combo.key === " " ? "Space" : combo.key.length === 1 ? combo.key.toUpperCase() : combo.key].filter(Boolean).join("+")).join(" ");
}

/** First combo of a shortcut as display text, e.g. "⇧ Z" or "Ctrl K". */
export function shortcutHint(id: string, mac = isMacPlatform()): string | undefined {
  const combo = shortcutEntry(id)?.combos[0];
  return combo ? comboKeys(combo, mac).join(" ") : undefined;
}

export function comboMatches(combo: ShortcutCombo, event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">): boolean {
  if (event.altKey) return false;
  const mod = event.ctrlKey || event.metaKey;
  if (Boolean(combo.mod) !== mod) return false;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (combo.key === "+" && (key === "+" || key === "=")) return true;
  if (combo.key === "?" ) return key === "?";
  // A symbol key's Shift is part of the character; letters and named keys compare Shift exactly.
  if (/^[a-z0-9]$/.test(combo.key) || combo.key.length > 1) {
    if (Boolean(combo.shift) !== event.shiftKey) return false;
  }
  return key === combo.key;
}

/** The entry a key press resolves to in a scope, or null. */
export function matchShortcut(event: KeyboardEvent, scopes: readonly ShortcutScope[], singleKeys = singleKeyShortcutsEnabled()): ShortcutEntry | null {
  for (const entry of shortcutRegistry) {
    if (!scopes.includes(entry.scope)) continue;
    if (entry.singleKey && !singleKeys) continue;
    if (event.repeat && !entry.repeat) continue;
    if (entry.combos.some(combo => comboMatches(combo, event))) return entry;
  }
  return null;
}

/** Focus targets that own typing; no unmodified shortcut fires there. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT"
    || target.closest("select") !== null
    || target.closest("[role='textbox'], [role='combobox'], [role='searchbox']") !== null;
}

/** Widgets that use arrows, Home, End and Page keys for themselves. */
export function ownsNavigationKeys(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.closest("select, [role='tablist'], [role='menu'], [role='menubar'], [role='listbox'], [role='tree'], [role='radiogroup'], [role='slider'], [role='separator'], [role='grid'], [role='spinbutton'], input[type='range']") !== null;
}

const shortcutEvent = "motionwright:shortcut";
/** Ask the part of the Studio that owns a shortcut to run it. */
export function dispatchShortcut(id: string, detail: { direction?: -1 | 1 } = {}) {
  window.dispatchEvent(new CustomEvent(shortcutEvent, { detail: { id, ...detail } }));
}
export function onShortcut(handler: (id: string, direction?: -1 | 1) => boolean | void) {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<{ id: string; direction?: -1 | 1 }>).detail;
    handler(detail.id, detail.direction);
  };
  window.addEventListener(shortcutEvent, listener);
  return () => window.removeEventListener(shortcutEvent, listener);
}
