import { useEffect, useId, useRef, useState } from "react";
import type { StudioIcon } from "./studioIcons";
import { Ellipsis } from "./studioIcons";
import { Button, IconButton } from "./ui";

export type AgentAction = {
  label: string;
  /** One plain sentence that tells a first-time user what the action is for. */
  description: string;
  icon: StudioIcon;
  disabled?: boolean;
  onSelect: (launcher: HTMLButtonElement) => void;
};

/**
 * Less frequent Agent actions live behind one "More" button in the Agent header,
 * so the composer stays the obvious place to start. Each entry says what it is for.
 */
export default function AgentActionsMenu({ actions }: { actions: AgentAction[] }) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menu.current?.contains(target) || toggle.current?.contains(target)) return;
      setOpen(false);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);

  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [open]);

  if (actions.length === 0) return null;
  return <div className="agent-actions" onKeyDown={event => {
    if (event.key !== "Escape" || !open) return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
    toggle.current?.focus();
  }}>
    <IconButton ref={toggle} icon={Ellipsis} className="icon-button agent-actions-toggle" label="More Agent actions"
      aria-expanded={open} aria-controls={menuId} onClick={() => setOpen(value => !value)} />
    <div id={menuId} ref={menu} className="agent-actions-menu" role="group" aria-label="Agent actions" hidden={!open}>
      {open && actions.map(({ label, description, icon, disabled, onSelect }) =>
        <Button key={label} variant="ghost" className="agent-action" icon={icon} disabled={disabled} aria-label={label}
          onClick={() => {
            setOpen(false);
            const launcher = toggle.current;
            if (launcher) onSelect(launcher);
          }}>
          <span className="agent-action-copy"><strong>{label}</strong><small>{description}</small></span>
        </Button>)}
    </div>
  </div>;
}
