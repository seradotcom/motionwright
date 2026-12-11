import { ArrowUpRight, Check, ChevronDown, FileText, HardDrive, Keyboard, AssistantAI, Moon, Palette, Plug, Search, Settings2, Shapes, ShieldCheck, Sun, X } from "./studioIcons";
import { useEffect, useId, useLayoutEffect, useRef, useState, type Ref } from "react";
import { productionRuntimeCompatibility, workflowOverview } from "./api";
import type { AssistantPosition } from "./AssistantDock";
import ShortcutSheet from "./shortcuts/ShortcutSheet";
import { AgentConnectionSettings, AgentPermissionSettings, AgentRunnerSettings } from "./settings/AgentSettings";
import SingleKeyShortcutsSwitch from "./shortcuts/SingleKeyShortcutsSwitch";
import type { ProductionRuntimeStatus, Project } from "./types";
import type { ProjectProductionTool } from "./ProductionDesignWorkspace";
import { Button, IconButton } from "./ui";

const settingsSections = [
  { id: "appearance", label: "Appearance", keywords: "theme light dark colors", Icon: Sun },
  { id: "shortcuts", label: "Keyboard shortcuts", keywords: "keys hotkeys playback palette", Icon: Keyboard },
  { id: "assistant", label: "Agent", keywords: "assistant draft chat panel position docking", Icon: AssistantAI },
  { id: "permissions", label: "Permissions", keywords: "agent access workflow authorization grants computer use desktop control", Icon: ShieldCheck },
  { id: "storage", label: "Storage", keywords: "backup backups portable copy copies bundle library import export files", Icon: HardDrive },
  { id: "connections", label: "Connections", keywords: "runtime semwright integrations drivers packages", Icon: Plug },
] as const;

type SettingsSection = (typeof settingsSections)[number]["id"];
export type SettingsDestination = "Library" | "Portable project" | "Integrations";

const assistantPositions = [["left", "Left"], ["right", "Right"], ["floating", "Floating"]] as const;

const runtimeStatusMessages: Record<ProductionRuntimeStatus, string> = {
  ready: "The Semwright CLI is compatible.",
  incompatible: "This version of the Semwright CLI is incompatible.",
  unconfigured: "This project has no configured Semwright connection.",
  invalid: "Studio could not validate this connection.",
  resource_mismatch: "This connection belongs to a different project resource.",
  unavailable: "Studio could not reach the Semwright runtime. Try again.",
  browser_demo: "Open this project in Studio Desktop to check the runtime.",
};

function SettingsAccessCheck({ project, desktopRuntime, kind, onOpenIntegrations }: {
  project: Project;
  desktopRuntime: boolean;
  kind: "workflow" | "runtime";
  onOpenIntegrations?: () => void;
}) {
  const [status, setStatus] = useState("");
  const [connectionIssue, setConnectionIssue] = useState(false);
  const [reading, setReading] = useState(false);
  const inFlight = useRef(false);
  const workflow = kind === "workflow";
  const check = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setReading(true);
    setStatus("");
    setConnectionIssue(false);
    try {
      if (workflow) {
        const result = await workflowOverview(project);
        setStatus(result.status === "available" ? "Workflow reads are available for this session." : "Semwright workflow access is unavailable.");
      } else {
        const result = await productionRuntimeCompatibility(project);
        setStatus(result.status === "ready" && result.version_compatible !== true
          ? "Studio could not confirm CLI compatibility." : runtimeStatusMessages[result.status]);
        setConnectionIssue(result.status === "unconfigured" || result.status === "invalid"
          || result.status === "resource_mismatch");
      }
    } catch { setStatus("The check failed. Try again."); }
    finally { setReading(false); inFlight.current = false; }
  };
  return <div className="studio-settings-action">
    <div><h4>{workflow ? "Semwright workflow access" : "Semwright runtime"}</h4>
      {desktopRuntime ? <>
        {!reading && !status && <p>{workflow ? "Check access for this project’s current session."
          : "Check runtime compatibility for this project."}</p>}
        <p className="studio-settings-check-status" role="status">{reading ? "Checking…" : status}</p>
      </> : <p>Available in Motionwright Studio Desktop.</p>}
    </div>
    {desktopRuntime && <div className="studio-settings-action-controls">
      <Button className="button" aria-disabled={reading || undefined}
        onClick={() => void check()}>{workflow ? "Check access" : "Check runtime"}</Button>
      {connectionIssue && onOpenIntegrations && <Button className="button" onClick={onOpenIntegrations}>
        Open Integrations <ArrowUpRight size={15} aria-hidden="true" />
      </Button>}
    </div>}
  </div>;
}

const appearanceChoices = [
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
] as const;

export default function StudioOptions({
  project, projectTitle, headingRef, theme, busy, desktopRuntime, projectLibraryAvailable, onAppearance, onBrowseSaved, onOpenDestination, onOpenProjectTool,
  assistantPosition, onAssistantPositionChange, settingsRequest, onSettingsOpened, agent, onRunSetup,
}: {
  onRunSetup?: () => void;
  project: Project;
  projectTitle: string;
  assistantPosition: AssistantPosition["placement"];
  onAssistantPositionChange: (placement: AssistantPosition["placement"]) => void;
  headingRef: Ref<HTMLHeadingElement>;
  theme: "dark" | "light";
  busy: boolean;
  onAppearance: (theme: "dark" | "light") => void;
  desktopRuntime: boolean;
  projectLibraryAvailable: boolean;
  onBrowseSaved?: () => void;
  onOpenDestination: (destination: SettingsDestination) => void;
  onOpenProjectTool: (tool: ProjectProductionTool) => void;
  settingsRequest?: { origin: HTMLElement | null; entry: "search" | "appearance" | "agent" } | null;
  onSettingsOpened?: () => void;
  agent?: { open: boolean; setOpen: (open: boolean) => void; hostRef: Ref<HTMLDivElement> };
}) {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const accessKey = JSON.stringify([project.id, project.generation, project.active_branch, project.revision]);
  const appearance = useRef<HTMLInputElement>(null);
  const settingsSearch = useRef<HTMLInputElement>(null);
  const settingsHeading = useRef<HTMLHeadingElement>(null);
  const settingsAgentLauncher = useRef<HTMLButtonElement>(null);
  const wasAgentOpen = useRef(false);
  useLayoutEffect(() => {
    if (wasAgentOpen.current && !agent?.open && dialog.current?.open) settingsAgentLauncher.current?.focus();
    wasAgentOpen.current = Boolean(agent?.open);
  }, [agent?.open]);
  const settingsOrigin = useRef<HTMLElement | null>(null);
  const settingsDestination = useRef<SettingsDestination | null>(null);
  const [settingsEntry, setSettingsEntry] = useState<"search" | "appearance" | "agent" | null>(null);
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
    if (!settingsRequest) return;
    setOpen(false);
    settingsOrigin.current = settingsRequest.origin;
    setSelectedSection(settingsRequest.entry === "agent" ? "assistant" : "appearance");
    setQuery("");
    setSettingsEntry(settingsRequest.entry);
    onSettingsOpened?.();
  }, [settingsRequest, onSettingsOpened]);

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
      <button type="button" className="studio-options-trigger" ref={trigger} data-studio-tooltip={projectTitle} aria-label="Options"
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
        agent?.setOpen(false);
        if (!destination || destination === "Library") {
          (origin?.isConnected && origin.getClientRects().length ? origin : trigger.current)?.focus({ preventScroll: true });
        }
        if (destination) onOpenDestination(destination);
      }}>
      <header>
        <h2 id={settingsId}>Settings</h2>
        <IconButton className="icon-button studio-settings-close" icon={X} iconSize={18} label="Close settings"
          onClick={() => dialog.current?.close()} />
      </header>
      <div className="studio-settings-layout" data-agent-open={agent?.open || undefined}>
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
          {onRunSetup && <Button size="compact" variant="ghost" className="button compact studio-settings-setup" onClick={() => {
            dialog.current?.close();
            onRunSetup();
          }}>Run setup again</Button>}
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
          {activeSection.id === "shortcuts" && <div className="studio-settings-shortcuts">
            <SingleKeyShortcutsSwitch />
            <ShortcutSheet />
          </div>}
          {activeSection.id === "assistant" && <>
            <fieldset className="studio-settings-position">
              <legend>Panel position</legend>
              <div className="studio-settings-segment">
                {assistantPositions.map(([placement, label]) => <label key={placement}>
                  <input type="radio" className="sr-only" name={settingsId + "-assistant-position"} value={placement}
                    checked={assistantPosition === placement} onChange={() => onAssistantPositionChange(placement)} />
                  <span>{label}</span>
                </label>)}
              </div>
            </fieldset>
            {agent && <Button ref={settingsAgentLauncher} className="button"
              aria-expanded={agent.open} aria-controls={settingsId + "-agent"}
              onClick={() => agent.setOpen(!agent.open)}>
              <AssistantAI size={16} aria-hidden="true" />{agent.open ? "Hide Agent" : "Open Agent"}
            </Button>}
            <AgentRunnerSettings name={settingsId} />
            <AgentPermissionSettings name={settingsId} />
            <AgentConnectionSettings name={settingsId} />
          </>}
          {activeSection.id === "permissions" && <>
            {settingsEntry && <SettingsAccessCheck key={accessKey} project={project} desktopRuntime={desktopRuntime} kind="workflow" />}
            <div className="studio-settings-action">
              <div><h4>Agent requests</h4><p>Preparing a request gathers context from the open project. This step stays local.</p></div>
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
              {projectLibraryAvailable && <Button className="button" disabled={busy} onClick={() => openDestination("Library")}>
                Open project library <ArrowUpRight size={15} aria-hidden="true" />
              </Button>}
            </div>
            <div className="studio-settings-action">
              <div><h4>Portable copies</h4><p>Back up or restore a project with its history and original assets.</p></div>
              <Button className="button" disabled={busy} onClick={() => openDestination("Portable project")}>
                Open Portable project <ArrowUpRight size={15} aria-hidden="true" />
              </Button>
            </div>
          </>}
          {activeSection.id === "connections" && settingsEntry &&
            <SettingsAccessCheck key={accessKey} project={project} desktopRuntime={desktopRuntime} kind="runtime"
              onOpenIntegrations={() => openDestination("Integrations")} />}
        </section> : <p className="studio-settings-empty" role="status">No matching settings</p>}
        {agent && <div id={settingsId + "-agent"} className="studio-settings-agent"
          ref={agent.open ? agent.hostRef : undefined} hidden={!agent.open} />}
      </div>
    </dialog>
  </div>;
}
