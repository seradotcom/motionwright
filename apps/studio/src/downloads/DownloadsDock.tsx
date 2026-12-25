import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Download as Arrow, AlertTriangle } from "../studioIcons";
import { Button, IconButton } from "../ui";
import { useAsRail, useDownloads, useRail, type Download } from "./downloads";
import "./downloads.css";

const percent = (progress: number) => Math.floor(progress * 100) + "%";

function Row({ download }: { download: Download }) {
  const { name, state, progress, status, action } = download;
  return <li data-state={state}>
    <div><strong>{name}</strong>{progress !== null && state !== "ready" && state !== "failed" && <span>{percent(progress)}</span>}</div>
    {state !== "ready" && state !== "failed" && <progress className="download-bar" max={1} value={progress ?? undefined} aria-label={"Download of " + name} />}
    <div>
      <p role={state === "failed" ? "alert" : "status"}>{status}</p>
      {action && <Button size="compact" onClick={action.run} disabled={action.disabled}>{action.label}</Button>}
    </div>
  </li>;
}

function summary(downloads: readonly Download[]) {
  if (downloads.some(one => one.state === "failed")) return "A download stopped";
  const moving = downloads.filter(one => one.state === "working"), known = moving.filter(one => one.progress !== null);
  if (!moving.length) return downloads.some(one => one.state === "paused") ? "Download paused" : "Ready";
  const what = moving.length > 1 ? moving.length + " downloads" : "Downloading";
  return known.length === moving.length ? what + " " + percent(known.reduce((sum, one) => sum + one.progress!, 0) / known.length) : what;
}

/**
 * Every download in one place. It stays out of the way as a small button, and
 * opens to see each one, until they finish. The button lives in the corner, or
 * in a rail of the app when one has this with `rail`.
 */
export function DownloadsDock({ rail = false }: { rail?: boolean }) {
  const downloads = useDownloads(), elsewhere = useRail() && !rail;
  useAsRail(rail);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const failed = downloads.filter(one => one.state === "failed").map(one => one.id).join(" ");
  // A download that stopped needs the person, so it does not stay behind the button.
  useEffect(() => { if (failed) setOpen(true); }, [failed]);
  if (!downloads.length || elsewhere) return null;
  const text = summary(downloads), stopped = !!failed, ready = downloads.every(one => one.state === "ready");
  const known = downloads.filter(one => one.progress !== null);
  const all = ready ? 1 : known.length ? known.reduce((sum, one) => sum + one.progress!, 0) / known.length : 0;
  const Glyph = stopped ? AlertTriangle : ready ? Check : Arrow;
  const close = () => { setOpen(false); requestAnimationFrame(() => button.current?.focus({ preventScroll: true })); };
  const escape = (event: KeyboardEvent) => { if (open && event.key === "Escape") { event.stopPropagation(); close(); } };
  const trigger = <Button ref={button} className="downloads-button" data-rail={rail || undefined} title={rail ? text : undefined}
    aria-label={text + ". Show downloads"} aria-expanded={open} onClick={() => setOpen(!open)} onKeyDown={escape}>
    <span className="downloads-ring" aria-hidden="true">
      <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10.5" /><circle cx="12" cy="12" r="10.5" pathLength={1} strokeDasharray={all + " 1"} /></svg>
      <Glyph size={12} strokeWidth={2.25} />
    </span>
    {!rail && text}
  </Button>;
  if (!open) return trigger;
  const card = <aside className="downloads" aria-label="Downloads" data-rail={rail || undefined} style={rail ? beside(button.current) : undefined}
    onKeyDown={escape}>
    <header><h2>Downloads</h2><IconButton icon={ChevronDown} label="Minimize downloads" size="sm" shape="round" onClick={close} /></header>
    <ul>{downloads.map(one => <Row key={one.id} download={one} />)}</ul>
  </aside>;
  return rail ? <>{trigger}{createPortal(card, document.body)}</> : card;
}

/** Next to its button, and never below the end of the window. */
function beside(button: HTMLElement | null): CSSProperties {
  const at = button?.getBoundingClientRect();
  return at ? { insetInlineStart: at.right + 12, insetBlockEnd: Math.max(16, window.innerHeight - at.bottom) } : {};
}
