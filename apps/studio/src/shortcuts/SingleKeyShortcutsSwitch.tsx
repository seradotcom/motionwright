import { useState } from "react";
import { Switch } from "../ui";
import { setSingleKeyShortcuts, singleKeyShortcutsEnabled } from "./registry";

/** Turns letter and digit shortcuts on or off (WCAG 2.1.4). */
export default function SingleKeyShortcutsSwitch() {
  const [enabled, setEnabled] = useState(singleKeyShortcutsEnabled);
  return <label className="settings-switch-row">
    <span>
      <strong>Single-key shortcuts</strong>
      <small>Letters and numbers such as M, Z or 1. Shortcuts with Ctrl or ⌘, arrows and Space stay on.</small>
    </span>
    <Switch checked={enabled} onChange={event => {
      setEnabled(event.target.checked);
      setSingleKeyShortcuts(event.target.checked);
    }} />
  </label>;
}
