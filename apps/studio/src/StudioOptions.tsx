import { Check, ChevronDown, FileText, Moon, Settings2, Sun } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type Ref } from "react";

const appearanceChoices = [
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
] as const;

export default function StudioOptions({ projectTitle, headingRef, theme, busy, onAppearance, onBrowseSaved, appearanceRequest, onAppearanceOpened }: {
  projectTitle: string;
  headingRef: Ref<HTMLHeadingElement>;
  theme: "dark" | "light";
  busy: boolean;
  onAppearance: (theme: "dark" | "light") => void;
  onBrowseSaved?: () => void;
  appearanceRequest?: { origin: HTMLElement | null } | null;
  onAppearanceOpened?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const appearance = useRef<HTMLInputElement>(null);
  const settingsOrigin = useRef<HTMLElement | null>(null);
  const optionsId = useId();
  const settingsId = useId();
  const appearanceId = useId();

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  useLayoutEffect(() => {
    const element = panel.current;
    if (!open || !element) return;
    const alignPanel = () => {
      element.style.removeProperty("--options-panel-shift");
      const bounds = element.getBoundingClientRect();
      const margin = 12;
      const shift = bounds.left < margin ? margin - bounds.left
        : Math.min(0, window.innerWidth - margin - bounds.right);
      element.style.setProperty("--options-panel-shift", shift + "px");
    };
    alignPanel();
    window.addEventListener("resize", alignPanel);
    return () => window.removeEventListener("resize", alignPanel);
  }, [open]);

  useLayoutEffect(() => {
    if (!appearanceRequest || !dialog.current) return;
    settingsOrigin.current = appearanceRequest.origin;
    if (!dialog.current.open) dialog.current.showModal();
    appearance.current?.focus();
    onAppearanceOpened?.();
  }, [appearanceRequest, onAppearanceOpened]);

  const closeOptions = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };

  return <div className="studio-options" ref={container}
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}
    onKeyDown={event => {
      if (open && event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        closeOptions();
      }
    }}>
    <h1 className="studio-project-heading" ref={headingRef} tabIndex={-1} aria-label={projectTitle}>
      <button type="button" className="studio-options-trigger" ref={trigger} title={projectTitle} aria-label="Options"
        aria-controls={optionsId} aria-expanded={open} onClick={() => setOpen(value => !value)}>
        <span className="brand-copy">
          <strong>Motionwright</strong>
          <span className="project-title">{projectTitle}</span>
        </span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
    </h1>
    <div id={optionsId} ref={panel} className="studio-options-panel" hidden={!open}>
      <button type="button" onClick={() => {
        setOpen(false);
        settingsOrigin.current = trigger.current;
        dialog.current?.showModal();
        appearance.current?.focus();
      }}>
        <Settings2 size={16} aria-hidden="true" />Settings
      </button>
      {onBrowseSaved && <button type="button" disabled={busy} onClick={() => {
        closeOptions();
        onBrowseSaved();
      }}>
        <FileText size={16} aria-hidden="true" />Saved pages
      </button>}
    </div>
    <dialog ref={dialog} className="studio-settings-dialog" aria-labelledby={settingsId}
      onClose={() => {
        const origin = settingsOrigin.current;
        settingsOrigin.current = null;
        (origin?.isConnected && origin.getClientRects().length ? origin : trigger.current)?.focus({ preventScroll: true });
      }}>
      <header>
        <h2 id={settingsId}>Settings</h2>
        <button type="button" className="button compact" onClick={() => dialog.current?.close()}>Done</button>
      </header>
      <fieldset className="studio-settings-appearance">
        <legend>Appearance</legend>
        <div className="appearance-theme-choices">
          {appearanceChoices.map(({ value, label, Icon }) => <label key={value}>
            <input className="sr-only" type="radio" name={appearanceId} value={value}
              ref={theme === value ? appearance : undefined} checked={theme === value}
              onChange={() => onAppearance(value)} />
            <span className="appearance-theme-surface">
              <Icon size={16} aria-hidden="true" />
              <span>{label}</span>
              <Check className="appearance-theme-selected" size={15} aria-hidden="true" />
            </span>
          </label>)}
        </div>
      </fieldset>
    </dialog>
  </div>;
}
