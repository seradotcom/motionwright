import type { ReactNode } from "react";

export type StatusState = "ready" | "not-connected" | "checking" | "failed" | "unavailable" | "on" | "off"
  | "waiting" | "review" | "stale" | "connected";

/** A dot and a word. Never a coloured capsule unless it failed. */
export function StatusDot({ state, label }: { state: StatusState; label: string }) {
  return <span className="status-dot" data-state={state}><i aria-hidden="true" />{label}</span>;
}

/** Title, one line of consequence, and a control or status on the right. Shared by Settings and setup. */
export default function SettingsRow({ title, consequence, control, status, icon }: {
  title: string;
  consequence?: ReactNode;
  control?: ReactNode;
  status?: ReactNode;
  icon?: ReactNode;
}) {
  return <div className="settings-row">
    {icon && <span className="settings-row-icon" aria-hidden="true">{icon}</span>}
    <div className="settings-row-copy">
      <h4>{title}</h4>
      {consequence && <p>{consequence}</p>}
    </div>
    {(status || control) && <div className="settings-row-end">{status}{control}</div>}
  </div>;
}
