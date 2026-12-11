import { describe, expect, it } from "vitest";
import { comboKeys, comboMatches, matchShortcut, shortcutRegistry } from "./registry";

const press = (key: string, extra: Partial<KeyboardEvent> = {}) =>
  ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, ...extra }) as KeyboardEvent;

describe("shortcut registry", () => {
  it("never gives one key two actions in the same scope", () => {
    const seen = new Map<string, string>();
    for (const entry of shortcutRegistry) for (const combo of entry.combos) {
      const id = [entry.scope, combo.mod ? "mod" : "", combo.shift ? "shift" : "", combo.key.toLowerCase()].join(":");
      expect(seen.get(id), id).toBeUndefined();
      seen.set(id, entry.id);
    }
  });
  it("matches letters, shifted letters and symbols", () => {
    expect(matchShortcut(press("m"), ["editor"], true)?.id).toBe("add-marker");
    expect(matchShortcut(press("Z", { shiftKey: true }), ["editor"], true)?.id).toBe("fit-scene");
    expect(matchShortcut(press("z"), ["editor"], true)?.id).toBe("fit-project");
    expect(matchShortcut(press("?", { shiftKey: true }), ["editor"], true)?.id).toBe("shortcuts");
    expect(matchShortcut(press("=",), ["editor"], true)?.id).toBe("zoom");
    expect(matchShortcut(press("ArrowLeft", { shiftKey: true }), ["editor"], true)?.id).toBe("step-second");
    expect(matchShortcut(press("k", { ctrlKey: true }), ["global"], true)?.id).toBe("palette");
  });
  it("switches single-key shortcuts off without touching modified ones", () => {
    expect(matchShortcut(press("m"), ["editor"], false)).toBeNull();
    expect(matchShortcut(press(" "), ["editor"], false)?.id).toBe("play-pause");
  });
  it("ignores held keys for actions that should not repeat", () => {
    expect(matchShortcut(press("m", { repeat: true }), ["editor"], true)).toBeNull();
    expect(matchShortcut(press("ArrowRight", { repeat: true }), ["editor"], true)?.id).toBe("step-frame");
  });
  it("shows platform keys", () => {
    expect(comboKeys({ key: "k", mod: true }, true)).toEqual(["⌘", "K"]);
    expect(comboKeys({ key: "k", mod: true }, false)).toEqual(["Ctrl", "K"]);
    expect(comboMatches({ key: "k" }, press("k", { altKey: true }))).toBe(false);
  });
});
