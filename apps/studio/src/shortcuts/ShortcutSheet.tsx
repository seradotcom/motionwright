import { boardShortcuts } from "../board/boardShortcuts";
import { comboKeys, isMacPlatform, shortcutGroups, shortcutRegistry, type ShortcutCombo } from "./registry";

/** Keys of one combo as separate `kbd` caps. */
export function ShortcutKeys({ combo, mac = isMacPlatform() }: { combo: ShortcutCombo; mac?: boolean }) {
  return <span className="shortcut-keys">{comboKeys(combo, mac).map((key, index) => <kbd key={index}>{key}</kbd>)}</span>;
}

/** Every shortcut, grouped. Shared by the dialog, the command palette and Settings. */
export default function ShortcutSheet({ groups = shortcutGroups, board = true }: {
  groups?: readonly (typeof shortcutGroups)[number][];
  /** Adds the Board's own keys, which work only while the board canvas has focus. */
  board?: boolean;
}) {
  const mac = isMacPlatform();
  return <div className="shortcut-sheet">
    {groups.map(group => {
      const entries = shortcutRegistry.filter(entry => entry.group === group);
      if (!entries.length) return null;
      return <section key={group} className="shortcut-sheet-group" aria-label={group}>
        <h3>{group}</h3>
        <dl>
          {entries.map(entry => <div key={entry.id}>
            <dt>{entry.label}</dt>
            <dd>{entry.combos.map((combo, index) => <ShortcutKeys key={index} combo={combo} mac={mac} />)}</dd>
          </div>)}
        </dl>
      </section>;
    })}
    {board && <section className="shortcut-sheet-group" aria-label="Board">
      <h3>Board</h3>
      <dl>
        {boardShortcuts.map(entry => <div key={entry.id}>
          <dt>{entry.label}</dt>
          <dd>{entry.combos.map((combo, index) => <ShortcutKeys key={index} combo={combo} mac={mac} />)}</dd>
        </div>)}
      </dl>
    </section>}
  </div>;
}
