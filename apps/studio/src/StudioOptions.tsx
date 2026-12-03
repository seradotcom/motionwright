import { ArrowUpRight, Check, ChevronDown, FileText, HardDrive, Keyboard, MessageSquare, Moon, Palette, Plug, Search, Settings2, Shapes, ShieldCheck, Sun } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type Ref } from "react";
import { studioShortcuts } from "./studioShortcuts";
import type { ProjectProductionTool } from "./ProductionDesignWorkspace";

const settingsSections = [
  { id: "appearance", label: "Appearance", keywords: "theme light dark colors", Icon: Sun },
  { id: "shortcuts", label: "Keyboard shortcuts", keywords: "keys hotkeys playback palette", Icon: Keyboard },
  { id: "assistant", label: "Assistant and jobs", keywords: "draft work activity history receipts", Icon: MessageSquare },
  { id: "permissions", label: "Permissions", keywords: "agent access workflow authorization grants computer use desktop control", Icon: ShieldCheck },
  { id: "storage", label: "Storage", keywords: "backup backups portable copy copies bundle library import export files", Icon: HardDrive },
  { id: "connections", label: "Connections", keywords: "runtime semwright integrations drivers packages", Icon: Plug },
] as const;

type SettingsSection = (typeof settingsSections)[number]["id"];
export type SettingsDestination = "Assistant" | "Jobs" | "Workflows" | "Integrations" | "Library" | "Portable project";

const appearanceChoices = [
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
] as const;

export default function StudioOptions({
  projectTitle, headingRef, theme, busy, desktopRuntime, projectLibraryAvailable, onAppearance, onBrowseSaved, onOpenDestination, onOpenProjectTool, appearanceRequest, onAppearanceOpened,
}: {
  projectTitle: string;
  headingRef: Ref<HTMLHeadingElement>;
  theme: "dark" | "light";
  busy: boolean;
  onAppearance: (theme: "dark" | "light") => void;
  desktopRuntime: boolean;
  projectLibraryAvailable: boolean;
  onBrowseSaved?: () => void;
  onOpenDestination: (destination: SettingsDestination) => void;
  onOpenProjectTool: (tool: ProjectProductionTool) => void;
  appearanceRequest?: { origin: HTMLElement | null } | null;
  onAppearanceOpened?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const appearance = useRef<HTMLInputElement>(null);
  const settingsSearch = useRef<HTMLInputElement>(null);
  const settingsHeading = useRef<HTMLHeadingElement>(null);
  const settingsOrigin = useRef<HTMLElement | null>(null);
  const settingsDestination = useRef<SettingsDestination | null>(null);
  const [settingsEntry, setSettingsEntry] = useState<"search" | "appearance" | null>(null);
  const [selectedSection, setSelectedSection] = useState<SettingsSection>("appearance");
  const [query, setQuery] = useState("");
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matchingSections = settingsSections.filter(section => {
    const searchable = (section.label + " " + section.keywords).toLowerCase();
    return terms.every(term => searchable.includes(term));
  });
  const activeSection = matchingSections.find(section => section.id === selectedSection) ?? matchingSections[0];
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
    if (!appearanceRequest) return;
    settingsOrigin.current = appearanceRequest.origin;
    setSelectedSection("appearance");
    setQuery("");
    setSettingsEntry("appearance");
    onAppearanceOpened?.();
  }, [appearanceRequest, onAppearanceOpened]);

  useLayoutEffect(() => {
    if (!settingsEntry || !dialog.current) return;
    if (!dialog.current.open) dialog.current.showModal();
    (settingsEntry === "appearance" ? appearance.current : settingsSearch.current)?.focus();
  }, [settingsEntry]);

  const openDestination = (destination: SettingsDestination) => {
    settingsDestination.current = destination;
    dialog.current?.close();
  };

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
        setSelectedSection("appearance");
        setQuery("");
        setSettingsEntry("search");
      }}>
        <Settings2 size={16} aria-hidden="true" />Settings
      </button>
      {onBrowseSaved && <button type="button" disabled={busy} onClick={() => {
        closeOptions();
        onBrowseSaved();
      }}>
        <FileText size={16} aria-hidden="true" />Saved pages
      </button>}
      <div className="studio-options-project-tools" role="group" aria-label="Project tools">
        <button type="button" disabled={busy} onClick={() => {
          closeOptions();
          onOpenProjectTool("brand");
        }}>
          <Palette size={16} aria-hidden="true" />Brand &amp; taste
        </button>
        <button type="button" disabled={busy} onClick={() => {
          closeOptions();
          onOpenProjectTool("library");
        }}>
          <Shapes size={16} aria-hidden="true" />Craft library
        </button>
      </div>
    </div>
    <dialog ref={dialog} className="studio-settings-dialog" aria-labelledby={settingsId}
      onClose={() => {
        const origin = settingsOrigin.current;
        const destination = settingsDestination.current;
        settingsOrigin.current = null;
        settingsDestination.current = null;
        setSettingsEntry(null);
        if (!destination || destination === "Library") {
          (origin?.isConnected && origin.getClientRects().length ? origin : trigger.current)?.focus({ preventScroll: true });
        }
        if (destination) onOpenDestination(destination);
      }}>
      <header>
        <h2 id={settingsId}>Settings</h2>
        <button type="button" className="button compact" onClick={() => dialog.current?.close()}>Done</button>
      </header>
      <div className="studio-settings-layout">
        <div className="studio-settings-navigation">
          <label className="studio-settings-search">
            <Search size={16} aria-hidden="true" />
            <input type="search" ref={settingsSearch} aria-label="Search settings" placeholder="Search settings"
              autoComplete="off" value={query} onChange={event => setQuery(event.target.value)}
              onKeyDown={event => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                settingsHeading.current?.focus();
              }} />
          </label>
          <nav aria-label="Settings sections">
            {matchingSections.map(({ id, label, Icon }) => <button key={id} type="button"
              aria-pressed={activeSection?.id === id} onClick={() => setSelectedSection(id)}>
              <Icon size={16} aria-hidden="true" /><span>{label}</span>
            </button>)}
          </nav>
        </div>
        {activeSection ? <section className="studio-settings-content" aria-labelledby={settingsId + "-section"}>
          <h3 id={settingsId + "-section"} ref={settingsHeading} tabIndex={-1}>{activeSection.label}</h3>
          {activeSection.id === "appearance" && <fieldset className="studio-settings-appearance">
            <legend className="sr-only">Appearance</legend>
            <div className="appearance-theme-choices">
              {appearanceChoices.map(({ value, label, Icon }) => <label key={value}>
                <input className="sr-only" type="radio" name={appearanceId} value={value}
                  ref={theme === value ? appearance : undefined} checked={theme === value}
                  onChange={() => onAppearance(value)} />
                <span className="appearance-theme-surface">
                  <span className="appearance-theme-preview" data-preview-theme={value} aria-hidden="true"><i /><i /><i /></span>
                  <span className="appearance-theme-label">
                    <Icon size={16} aria-hidden="true" />
                    <span>{label}</span>
                    <Check className="appearance-theme-selected" size={15} aria-hidden="true" />
                  </span>
                </span>
              </label>)}
            </div>
          </fieldset>}
          {activeSection.id === "shortcuts" && <dl className="studio-settings-shortcuts">
            {studioShortcuts.map(([keys, action]) => <div key={keys}><dt><kbd>{keys}</kbd></dt><dd>{action}</dd></div>)}
          </dl>}
          {activeSection.id === "assistant" && <>
            <div className="studio-settings-action">
              <div><h4>Assistant</h4><p>Prepare a request with the current project context.</p></div>
              <button type="button" className="button" onClick={() => openDestination("Assistant")}>
                Open Assistant <ArrowUpRight size={15} aria-hidden="true" />
              </button>
            </div>
            <div className="studio-settings-action">
              <div><h4>Job history</h4><p>Inspect job status, results and saved receipts.</p></div>
              <button type="button" className="button" onClick={() => openDestination("Jobs")}>
                Open Jobs <ArrowUpRight size={15} aria-hidden="true" />
              </button>
            </div>
          </>}
          {activeSection.id === "permissions" && <>
            <div className="studio-settings-action studio-settings-workflow-access">
              <div><h4>Semwright workflows</h4><p>{desktopRuntime
                ? "Workflow actions use your current Semwright session’s permissions. Open Workflows to check the connection for this project."
                : "Open Workflows to see the preview. Live actions require a Semwright connection in Desktop."}</p></div>
              <button type="button" className="button" onClick={() => openDestination("Workflows")}>
                Open Workflows <ArrowUpRight size={15} aria-hidden="true" />
              </button>
            </div>
            <div className="studio-settings-action">
              <div><h4>Assistant requests</h4><p>Preparing a request gathers context from the open project. This step stays local.</p></div>
            </div>
            <div className="studio-settings-action">
              <div><h4>Computer use</h4><p>Desktop control for agents is unavailable in Studio.</p></div>
            </div>
          </>}
          {activeSection.id === "storage" && <>
            <div className="studio-settings-action">
              <div><h4>Saved projects</h4><p>{projectLibraryAvailable
                ? "Browse, create or import projects in your local library."
                : "The local project library is available in Studio Desktop."}</p></div>
              {projectLibraryAvailable && <button type="button" className="button" disabled={busy} onClick={() => openDestination("Library")}>
                Open project library <ArrowUpRight size={15} aria-hidden="true" />
              </button>}
            </div>
            <div className="studio-settings-action">
              <div><h4>Portable copies</h4><p>Back up or restore a project with its history and original assets.</p></div>
              <button type="button" className="button" disabled={busy} onClick={() => openDestination("Portable project")}>
                Open Portable project <ArrowUpRight size={15} aria-hidden="true" />
              </button>
            </div>
          </>}
          {activeSection.id === "connections" && <div className="studio-settings-action">
            <div><h4>Semwright runtime</h4><p>{desktopRuntime
              ? "Manage runtime profiles and inspect available capabilities."
              : "Runtime connections are managed in the desktop app."}</p></div>
            <button type="button" className="button" onClick={() => openDestination("Integrations")}>
              Open Integrations <ArrowUpRight size={15} aria-hidden="true" />
            </button>
          </div>}
        </section> : <p className="studio-settings-empty" role="status">No matching settings</p>}
      </div>
    </dialog>
  </div>;
}
