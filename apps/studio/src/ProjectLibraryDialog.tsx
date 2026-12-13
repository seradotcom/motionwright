import { AssistantAI, ChevronDown, Folder, FolderOpen, MoveRight, Play, Plus, Search, X } from "./studioIcons";
import { checkedBundlePlan, type BundleImportCopy } from "./projectBundleImport";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  appendProjectLibraryItems,
  DEFAULT_PROJECT_PAGE_SIZE,
  type ListProjectsRequest,
  type ProjectLibraryCursor,
  type ProjectLibraryPage,
  type ProjectLibrarySummary,
  type ProjectCreationCopy,
  type InitialProjectBrief,
  type ProjectTemplate,
} from "./projectLibrary";
import type { Project, PortableBundlePlan } from "./types";
import ProjectLibraryCover from "./ProjectLibraryCover";
import { canPreviewProjectScene } from "./ProjectSceneThumbnail";
import type { PortableProjectSourceKind } from "./api";
import "./project-library.css";
import { BrandMark, DisclosureChevron } from "./ui";

export interface ProjectLibraryDialogProps {
  open: boolean;
  currentProjectId: string | null;
  currentProject?: Project | null;
  onClose: (createdProjectId?: string, openBrief?: boolean) => void;
  onList: (request: ListProjectsRequest) => Promise<ProjectLibraryPage>;
  /** Resolve only after the existing App coordinator has admitted this identity. */
  onOpen: (projectId: string) => Promise<Pick<Project, "id">>;
  onBrowse?: (projectId: string) => Promise<Pick<Project, "id">>;
  onOpenAgent?: (item: ProjectLibrarySummary) => Promise<Pick<Project, "id">>;
  /** Omit until creation is supported by the reviewed desktop authority. */
  onCreate?: (title: string, template?: ProjectTemplate, brief?: InitialProjectBrief) => Promise<Project>;
  creationCopies?: ProjectCreationCopy[];
  creationLimited?: boolean;
  creationError?: string | null;
  onRecoverCreation?: (copy: ProjectCreationCopy) => Promise<Project | null>;
  onDiscardCreation?: (copy: ProjectCreationCopy) => void;
  onRefreshCreations?: () => void;
  notice?: string | null;
  onChooseBundleSource?: (kind: PortableProjectSourceKind) => Promise<string | null>;
  onInspectBundle?: (path: string) => Promise<PortableBundlePlan>;
  onImportBundle?: (path: string, plan: PortableBundlePlan) => Promise<Pick<Project, "id">>;
  bundleCopies?: BundleImportCopy[];
  bundleLimited?: boolean;
  bundleError?: string | null;
  onRecoverBundle?: (copy: BundleImportCopy) => Promise<Pick<Project, "id"> | null>;
  onDiscardBundle?: (copy: BundleImportCopy) => void;
  onRefreshBundles?: () => void;
  focusRetainedImports?: boolean;
}

type BundleAction = "inspect" | "import" | "recover" | PortableProjectSourceKind;
type SavedOpenMode = "auto" | "pages" | "agent";
type SavedOpenFailure = { projectId: string; mode: SavedOpenMode; title: string; message: string };
type Opening = { kind: "open"; projectId: string; mode: SavedOpenMode } | { kind: "create" } | { kind: "recover"; title: string }
  | { kind: "bundle"; action: BundleAction; title: string; recoveryKey?: string };
type PageFailure = { message: string; cursor: ProjectLibraryCursor | null; append: boolean };

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

const projectLibraryCopy = {
  importRecoveryHelp: "Check whether Studio saved the original import. If it did, the project opens at its latest saved revision.",
  importRecoverySearching: "Checking original import…",
  importRecoveryUnconfirmed: "No saved result was found. The import remains unconfirmed.",
  importRecoveryError: "Could not check the original import. ",
  importCopyDetails: "Copy details",
  locale: "en",
  details: "Project details",
  projectId: "Project ID",
  search: "Search saved projects",
  clearSearch: "Clear search",
  updated: (date: string) => "Updated " + date,
} as const;

function updatedLabel(value: string): string {
  const at = Date.parse(value);
  const date = Number.isFinite(at) ? new Date(at).toLocaleString(projectLibraryCopy.locale) : value;
  return projectLibraryCopy.updated(date);
}

/**
 * Presentation over injected real list/open commands. Keep this component
 * mounted when closing it to retain an unsubmitted new-project title.
 * It never publishes a Project or writes a remembered selection. The parent
 * owns canonical admission, effect grants, and the outcome of an operation
 * whose response arrives after the parent has unmounted this dialog.
 */
export function ProjectLibraryDialog({
  open, currentProjectId, currentProject, onClose, onList, onOpen, onBrowse, onOpenAgent, onCreate, notice,
  creationCopies = [], creationLimited = false, creationError = null,
  onRecoverCreation, onDiscardCreation, onRefreshCreations,
  onChooseBundleSource, onInspectBundle, onImportBundle, bundleCopies = [], bundleLimited = false, bundleError = null,
  onRecoverBundle, onDiscardBundle, onRefreshBundles, focusRetainedImports,
}: ProjectLibraryDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const createId = useId();
  const createHintId = useId();
  const createBriefId = useId();
  const savedOpenErrorId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const projectTitleRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const composingSearch = useRef(false);
  const portableSourceRef = useRef<HTMLInputElement>(null);
  const bundleInspectButton = useRef<HTMLButtonElement>(null);
  const bundleInspectionHeading = useRef<HTMLHeadingElement>(null);
  const bundleInspectionAlert = useRef<HTMLDivElement>(null);
  const pendingInspectionFocus = useRef(false);
  const savedOpenError = useRef<HTMLParagraphElement>(null);
  const savedOpenOrigin = useRef<HTMLButtonElement | null>(null);
  const retainedImportsRef = useRef<HTMLElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const visibleRef = useRef(open);
  const callbacks = useRef({ onClose, onList, onOpen, onBrowse, onOpenAgent, onCreate });
  visibleRef.current = open;
  callbacks.current = { onClose, onList, onOpen, onBrowse, onOpenAgent, onCreate };

  const session = useRef(0);
  const pageRequest = useRef(0);
  const operationRequest = useRef(0);
  const operationRef = useRef<Opening | null>(null);
  const [items, setItems] = useState<ProjectLibrarySummary[]>([]);
  const [search, setSearch] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [resultQuery, setResultQuery] = useState("");
  const [hasSavedProjects, setHasSavedProjects] = useState(false);
  const visibleItems = resultQuery === searchTerm ? items : [];
  const currentItem = visibleItems.find(item => item.id === currentProjectId?.toLowerCase());
  const orderedItems = currentItem
    ? [currentItem, ...visibleItems.filter(item => item !== currentItem)] : visibleItems;
  const coverCandidates = useMemo(() => {
    if (!open || !currentProject || currentItem?.id !== currentProject.id.toLowerCase()
      || currentItem.generation !== currentProject.generation.toLowerCase()
      || currentItem.revision !== String(currentProject.revision)) return null;
    const captureScenes = new Set(currentProject.production_design?.capture_boards?.map(board => board.scene_id));
    const candidates: Project["scenes"] = [];
    for (const scene of currentProject.scenes) {
      if (captureScenes.has(scene.id) || !canPreviewProjectScene(scene)) continue;
      candidates.push(scene);
      if (candidates.length === 3) break;
    }
    return candidates;
  }, [open, currentItem, currentProject]);
  const [nextCursor, setNextCursor] = useState<ProjectLibraryCursor | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState<"refresh" | "more" | null>(null);
  const [pageFailure, setPageFailure] = useState<PageFailure | null>(null);
  const [opening, setOpening] = useState<Opening | null>(null);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [savedOpenFailure, setSavedOpenFailure] = useState<SavedOpenFailure | null>(null);
  const [closeNotice, setCloseNotice] = useState<string | null>(null);
  const [bundleRecoveryResults, setBundleRecoveryResults] = useState<Record<string, { message: string; error?: true }>>({});
  const [newTitle, setNewTitle] = useState("");
  const [briefOpen, setBriefOpen] = useState(false);
  const [creationBrief, setCreationBrief] = useState<InitialProjectBrief>({ objective: "", audience: "" });
  const briefInputVersion = useRef(0);
  const hasBrief = Boolean(creationBrief.objective.trim() || creationBrief.audience.trim());
  const editCreationBrief = (field: keyof InitialProjectBrief, value: string) => {
    briefInputVersion.current++;
    setCreationBrief(current => ({ ...current, [field]: value }));
  };
  const [bundlePath, setBundlePath] = useState("");
  const [bundleInspectionError, setBundleInspectionError] = useState<string | null>(null);
  const [inspectedBundle, setInspectedBundle] = useState<{ path: string; plan: PortableBundlePlan } | null>(null);
  const unresolvedBundle = bundleLimited || Boolean(bundleError) || bundleCopies.length > 0;
  const bundlePlan = inspectedBundle?.path === bundlePath.trim() ? inspectedBundle.plan : null;
  const titleInputVersion = useRef(0);
  const busy = opening !== null;
  const inspectingBundle = opening?.kind === "bundle" && opening.action === "inspect";
  const unresolvedCreation = creationLimited || Boolean(creationError)
    || creationCopies.some(copy => !copy.value || copy.value.phase === "unconfirmed");

  const updateSearch = (value: string) => {
    const next = value.trim();
    if (next !== searchTerm) {
      pageRequest.current++;
      setLoading("refresh");
      setPageFailure(null);
      setSavedOpenFailure(null);
      setSearchTerm(next);
    }
    setSearch(value);
  };

  const clearSearch = () => {
    updateSearch("");
    searchRef.current?.focus({ preventScroll: true });
  };

  const readPage = useCallback(async (after: ProjectLibraryCursor | null, append: boolean, query: string) => {
    const startedSession = session.current;
    const request = ++pageRequest.current;
    setLoading(append ? "more" : "refresh");
    setPageFailure(null);
    const current = () => visibleRef.current && session.current === startedSession
      && pageRequest.current === request;
    try {
      const page = await callbacks.current.onList({
        cursor: after, limit: DEFAULT_PROJECT_PAGE_SIZE, ...(query ? { query } : {}),
      });
      if (!current()) return;
      setItems(previous => append ? appendProjectLibraryItems(previous, page.items) : page.items);
      if (!query && !append) setHasSavedProjects(page.items.length > 0);
      setResultQuery(query);
      setNextCursor(page.next_cursor);
      setLoaded(true);
    } catch (reason) {
      if (current()) setPageFailure({ message: errorMessage(reason), cursor: after, append });
    } finally {
      if (current()) setLoading(null);
    }
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    session.current++;
    // Parent-forced closure invalidates only this dialog's presentation. It
    // must not be described as cancellation of a submitted store operation.
    pendingInspectionFocus.current = false;
    operationRef.current = null;
    setOpening(null);
    setCloseNotice(null);
    if (!open) {
      if (composingSearch.current) setSearch(searchTerm);
      composingSearch.current = false;
      if (dialog.open) dialog.close();
      return;
    }
    returnFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement : null;
    setOperationError(null);
    setSavedOpenFailure(null);
    savedOpenOrigin.current = null;
    setBundleInspectionError(null);
    setBundleRecoveryResults({});
    if (!dialog.open) dialog.showModal();
    headingRef.current?.focus();
    return () => {
      session.current++;
      pageRequest.current++;
      operationRequest.current++;
      if (dialog.open) dialog.close();
      const previous = returnFocusRef.current;
      if (previous?.isConnected && !dialog.contains(previous)) previous.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => void readPage(null, false, searchTerm), searchTerm ? 180 : 0);
    return () => window.clearTimeout(timer);
  }, [open, readPage, searchTerm]);

  useEffect(() => {
    if (open && focusRetainedImports) retainedImportsRef.current?.focus();
  }, [open, focusRetainedImports]);

  useLayoutEffect(() => {
    if (!open || inspectingBundle || !pendingInspectionFocus.current) return;
    pendingInspectionFocus.current = false;
    if (document.activeElement !== bundleInspectButton.current) return;
    const feedback = bundlePlan ? bundleInspectionHeading.current : bundleInspectionAlert.current;
    feedback?.focus();
  }, [open, inspectingBundle, bundlePlan, bundleInspectionError]);

  const requestClose = useCallback(() => {
    if (operationRef.current) {
      setCloseNotice("Wait for the project operation to finish. Its result has not been confirmed yet.");
      return;
    }
    callbacks.current.onClose();
  }, []);

  useLayoutEffect(() => {
    if (savedOpenFailure && document.activeElement === savedOpenOrigin.current) {
      savedOpenError.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [savedOpenFailure]);

  async function openSaved(item: ProjectLibrarySummary, mode: SavedOpenMode, origin: HTMLButtonElement) {
    const { onOpen, onBrowse, onOpenAgent } = callbacks.current;
    const open = mode === "pages" ? onBrowse?.bind(null, item.id)
      : mode === "agent" ? onOpenAgent?.bind(null, item) : onOpen.bind(null, item.id);
    if (!open || operationRef.current) return;
    const startedSession = session.current;
    const request = ++operationRequest.current;
    const operation: Opening = { kind: "open", projectId: item.id, mode };
    operationRef.current = operation;
    savedOpenOrigin.current = origin;
    setOpening(operation);
    setOperationError(null);
    setSavedOpenFailure(null);
    setCloseNotice(null);
    const current = () => visibleRef.current && session.current === startedSession
      && operationRequest.current === request;
    let accepted = false;
    try {
      const project = await open();
      if (!current()) return;
      if (project.id.toLowerCase() !== item.id.toLowerCase()) {
        throw new Error("The accepted project does not match the requested identity. Refresh the library to reconcile the result.");
      }
      accepted = true;
    } catch (reason) {
      if (current()) setSavedOpenFailure({ projectId: item.id, mode, title: item.title, message: errorMessage(reason) });
    } finally {
      if (current()) {
        operationRef.current = null;
        setOpening(null);
        setCloseNotice(null);
      }
    }
    // Closing is not part of service error handling: a parent callback error
    // must not be reported as a failed project open after canonical admission.
    if (accepted && current()) callbacks.current.onClose();
  }

  async function createProject(event?: FormEvent<HTMLFormElement>, example = false) {
    event?.preventDefault();
    const create = callbacks.current.onCreate;
    if (!create || operationRef.current) return;
    const submittedTitle = example && !newTitle.trim() ? "Motion study" : newTitle;
    const submittedInputVersion = titleInputVersion.current;
    const submittedBriefVersion = briefInputVersion.current;
    const submittedBrief = !example && hasBrief ? creationBrief : undefined;
    if (!submittedTitle.trim() || new TextEncoder().encode(submittedTitle).length > 200) {
      setOperationError(!submittedTitle.trim()
        ? "Enter a project title."
        : "This project title is too long. Try a shorter title.");
      return;
    }
    const startedSession = session.current;
    const request = ++operationRequest.current;
    operationRef.current = { kind: "create" };
    setOpening({ kind: "create" });
    setOperationError(null);
    setCloseNotice(null);
    const current = () => visibleRef.current && session.current === startedSession
      && operationRequest.current === request;
    let createdProjectId: string | null = null;
    try {
      const project = await create(submittedTitle, example ? "motion-study-v1" : undefined, submittedBrief);
      if (!current()) return;
      if (!project.id) {
        throw new Error("The accepted project has no identity. Recover the original request; no automatic retry was made.");
      }
      createdProjectId = project.id;
      if (titleInputVersion.current === submittedInputVersion) setNewTitle(value => value === submittedTitle ? "" : value);
      if (submittedBrief && briefInputVersion.current === submittedBriefVersion) {
        setCreationBrief({ objective: "", audience: "" });
        setBriefOpen(false);
      }
    } catch (reason) {
      if (current()) setOperationError(`Couldn’t create the project. ${errorMessage(reason)}`);
    } finally {
      if (current()) {
        operationRef.current = null;
        setOpening(null);
        setCloseNotice(null);
      }
    }
    if (createdProjectId && current()) callbacks.current.onClose(createdProjectId, Boolean(submittedBrief));
  }

  async function recoverCreation(copy: ProjectCreationCopy) {
    if (!onRecoverCreation || !copy.value || operationRef.current) return;
    const startedSession = session.current;
    const request = ++operationRequest.current;
    const recoveredIntent = copy.value.intent;
    const submittedTitleVersion = titleInputVersion.current;
    const submittedBriefVersion = briefInputVersion.current;
    operationRef.current = { kind: "recover", title: recoveredIntent.title };
    setOpening(operationRef.current); setOperationError(null); setCloseNotice(null);
    const current = () => visibleRef.current && session.current === startedSession && operationRequest.current === request;
    let recovered: Project | null = null;
    try { recovered = await onRecoverCreation(copy); }
    catch (reason) { if (current()) setOperationError("The original creation could not be reconciled. " + errorMessage(reason)); }
    finally { if (current()) { operationRef.current = null; setOpening(null); } }
    if (recovered && current()) {
      const brief = recoveredIntent.initial_brief;
      if (!brief) {
        callbacks.current.onClose();
        return;
      }
      if (titleInputVersion.current === submittedTitleVersion && newTitle === recoveredIntent.title) setNewTitle("");
      if (briefInputVersion.current === submittedBriefVersion
          && creationBrief.objective === brief.objective && creationBrief.audience === brief.audience) {
        setCreationBrief({ objective: "", audience: "" });
        setBriefOpen(false);
      }
      callbacks.current.onClose(recovered.id, true);
    }
  }

  async function bundleOperation(kind: BundleAction, copy?: BundleImportCopy) {
    if (operationRef.current) return;
    const path = bundlePath.trim();
    const choosing = kind === "folder" || kind === "archive";
    if (choosing && !onChooseBundleSource) return;
    if (kind === "inspect" && (!path || !onInspectBundle || unresolvedBundle)) return;
    if (kind === "import" && (!bundlePlan || !onImportBundle || unresolvedBundle)) return;
    if (kind === "recover" && (!copy?.value || !onRecoverBundle)) return;
    const startedSession = session.current, request = ++operationRequest.current;
    const titles = { folder: "Choosing a project folder", archive: "Choosing a project archive",
      inspect: "Inspecting the portable project", import: "Importing the portable project",
      recover: "Checking the original import" };
    const recoveryKey = kind === "recover" ? copy?.key : undefined;
    const operation: Opening = { kind: "bundle", action: kind, title: titles[kind], recoveryKey };
    operationRef.current = operation; setOpening(operation); setOperationError(null); setCloseNotice(null);
    if (recoveryKey) setBundleRecoveryResults(results => {
      const next = { ...results };
      delete next[recoveryKey];
      return next;
    });
    const current = () => visibleRef.current && session.current === startedSession && operationRequest.current === request;
    let accepted = false;
    try {
      if (choosing) {
        const selected = await onChooseBundleSource!(kind);
        if (current() && selected !== null && selected !== path) {
          setBundlePath(selected);
          setInspectedBundle(null);
          setBundleInspectionError(null);
        }
      } else if (kind === "inspect") {
        pendingInspectionFocus.current = true;
        setBundleInspectionError(null);
        setInspectedBundle(null);
        const plan = checkedBundlePlan(await onInspectBundle!(path));
        if (current()) setInspectedBundle({ path, plan });
      } else {
        const opened = kind === "import" ? await onImportBundle!(path, bundlePlan!)
          : await onRecoverBundle!(copy!);
        if (!current()) return;
        const expected = kind === "import" ? bundlePlan!.project_id : copy!.value!.plan.project_id;
        if (opened && opened.id !== expected) throw new Error("The opened project does not match the portable import.");
        accepted = opened !== null;
        if (accepted) setInspectedBundle(null);
        else if (recoveryKey) setBundleRecoveryResults(results => ({ ...results,
          [recoveryKey]: { message: projectLibraryCopy.importRecoveryUnconfirmed },
        }));
      }
    } catch (reason) {
      if (current() && recoveryKey) setBundleRecoveryResults(results => ({ ...results,
        [recoveryKey]: { message: projectLibraryCopy.importRecoveryError + errorMessage(reason), error: true },
      }));
      else if (current()) {
        if (kind === "inspect") setBundleInspectionError(errorMessage(reason));
        else setOperationError(errorMessage(reason));
      }
    } finally { if (current()) { operationRef.current = null; setOpening(null); setCloseNotice(null); } }
    if (accepted && current()) callbacks.current.onClose();
  }
  function removeBundleCopy(copy: BundleImportCopy) {
    if (!onDiscardBundle || operationRef.current) return;
    if (!window.confirm("Remove only this local import copy? This does not undo an import or prove that repeating it is safe. Download the copy first if you need to keep it.")) return;
    try { onDiscardBundle(copy); } catch (reason) { setOperationError(errorMessage(reason)); }
  }

  function discardCreation(copy: ProjectCreationCopy) {
    if (!onDiscardCreation || operationRef.current) return;
    try { onDiscardCreation(copy); setOperationError(null); }
    catch (reason) { setOperationError(errorMessage(reason)); }
  }

  const pageReady = loaded && resultQuery === searchTerm;
  const emptyLibrary = pageReady && !searchTerm && !visibleItems.length && !loading && !pageFailure;
  const emptySearch = pageReady && Boolean(searchTerm) && !visibleItems.length && !loading && !pageFailure;
  const listStatus = loading === "refresh" ? searchTerm ? "Searching saved projects…" : "Refreshing saved projects…"
    : loading === "more" ? "Loading more projects…"
      : pageFailure ? "The project index could not be loaded."
        : emptySearch ? "No projects match your search."
          : !pageReady ? "Loading saved projects…"
            : visibleItems.length
              ? `${visibleItems.length} ${visibleItems.length === 1 ? "project" : "projects"} shown${nextCursor ? ", more available" : ""}.`
              : null;
  const createExample = onCreate && <button type="button" className="project-library-button project-library-example"
    disabled={busy || unresolvedCreation} onClick={() => void createProject(undefined, true)}>
    <Play size={14} aria-hidden="true" /> Create editable motion example
  </button>;

  return (
    <dialog
      ref={dialogRef}
      className="project-library-dialog"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={event => {
        event.preventDefault();
        if (!composingSearch.current) requestClose();
      }}
      onKeyDown={event => {
        if (event.key !== "Tab") return;
        const stops = [...event.currentTarget.querySelectorAll<HTMLElement>(
          "button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex]",
        )].filter(element => element.tabIndex >= 0 && element.getClientRects().length > 0);
        const active = document.activeElement;
        const index = active instanceof HTMLElement ? stops.indexOf(active) : -1;
        if (stops.length === 0) {
          event.preventDefault();
          headingRef.current?.focus();
        } else if (active === headingRef.current) {
          event.preventDefault();
          const firstTask = stops.find(control => !control.closest(".project-library-header"));
          (event.shiftKey ? stops[0] : firstTask ?? stops[0]).focus();
        } else if (index < 0) {
          event.preventDefault();
          const direction = event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
          const orderedStops = event.shiftKey ? [...stops].reverse() : stops;
          const next = active && orderedStops.find(stop => active.compareDocumentPosition(stop) & direction);
          (next || orderedStops[0]).focus();
        } else if (event.shiftKey && index === 0) {
          event.preventDefault();
          stops.at(-1)?.focus();
        } else if (!event.shiftKey && index === stops.length - 1) {
          event.preventDefault();
          stops[0].focus();
        }
      }}
    >
      <header className="project-library-header">
        <div className="project-library-header-inner">
          <div className="project-library-brand"><span className="brand-mark" aria-hidden="true"><BrandMark size={18} /></span><strong>Motionwright</strong></div>
          <button type="button" className="project-library-close" onClick={requestClose}
            disabled={busy} aria-label="Close project library"><X size={18} aria-hidden="true" /></button>
        </div>
      </header>
      <div className="project-library-content">
        <div className="project-library-page-intro">
          <div>
            <h2 ref={headingRef} id={titleId} tabIndex={-1}>Project library</h2>
            <p id={descriptionId} className="project-library-description">Projects are saved on this device.</p>
          </div>
          {(onCreate || (onInspectBundle && onImportBundle)) && (
            <nav className="project-library-actions" aria-label="Project library actions">
              {onCreate && <button type="button" className="project-library-button project-library-primary"
                disabled={busy} onClick={() => projectTitleRef.current?.focus()}>
                <Plus size={15} aria-hidden="true" />New project
              </button>}
              {onInspectBundle && onImportBundle && <button type="button" className="project-library-button"
                disabled={busy} onClick={() => portableSourceRef.current?.focus()}>
                <FolderOpen size={15} aria-hidden="true" />Import project
              </button>}
            </nav>
          )}
        </div>
        {notice && <p className="project-library-notice" role="status">{notice}</p>}
        <div className="project-library-list-heading">
          <h3>Saved projects</h3>
          <button type="button" className="project-library-button" onClick={() => void readPage(null, false, searchTerm)}
            disabled={busy || loading !== null}>Refresh</button>
        </div>
        {hasSavedProjects && <div className="project-library-search" onKeyDown={event => {
          if (event.key !== "Escape" || !search || composingSearch.current || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          clearSearch();
        }}>
          <Search size={15} aria-hidden="true" />
          <input ref={searchRef} type="search" aria-label={projectLibraryCopy.search} placeholder={projectLibraryCopy.search}
            maxLength={160} autoComplete="off" value={search} disabled={busy}
            onCompositionStart={() => { composingSearch.current = true; }}
            onCompositionEnd={event => {
              composingSearch.current = false;
              updateSearch(event.currentTarget.value);
            }}
            onChange={event => {
              const value = event.currentTarget.value;
              if (composingSearch.current) setSearch(value);
              else updateSearch(value);
            }} />
          {search && <button type="button" className="project-library-clear-search"
            aria-label={projectLibraryCopy.clearSearch} data-studio-tooltip={projectLibraryCopy.clearSearch} disabled={busy}
            onClick={clearSearch}><X size={16} aria-hidden="true" /></button>}
        </div>}
        <p className="project-library-list-status" role="status" aria-live="polite"
          aria-label={listStatus ?? undefined}>{listStatus}</p>
        {pageFailure && (
          <section className="project-library-error" role="alert">
            <strong>Couldn’t load {pageFailure.append ? "the next page" : "saved projects"}</strong>
            <p>{pageFailure.message}</p>
            <button type="button" className="project-library-button"
              disabled={busy || loading !== null}
              onClick={() => void readPage(pageFailure.cursor, pageFailure.append, searchTerm)}>Retry loading projects</button>
          </section>
        )}
        {emptyLibrary && (
          <div className="project-library-empty">
            <strong>No saved projects</strong>
            <p>{onCreate ? "Try a six-second motion study with two editable scenes." : "Refresh to check for saved projects."}</p>
            {createExample}
          </div>
        )}
        {visibleItems.length > 0 && (
          <ul className="project-library-list" aria-label="Saved projects" aria-busy={loading !== null}>
            {orderedItems.map(item => {
              const selected = item.id === currentProjectId?.toLowerCase();
              const pending = opening?.kind === "open" && opening.projectId === item.id ? opening.mode : null;
              const failure = savedOpenFailure?.projectId === item.id ? savedOpenFailure : null;
              const updated = updatedLabel(item.updated_at);
              return (
                <li key={item.id} className={"project-library-item" + (selected ? " is-current" : "")}>
                  {selected && currentProject
                    ? <ProjectLibraryCover key={JSON.stringify([currentProject.id, currentProject.generation, currentProject.revision, Boolean(coverCandidates)])}
                      project={currentProject} candidates={coverCandidates ?? []} disabled={busy} />
                    : <div className="project-library-cover" aria-hidden="true"><Folder size={20} /></div>}
                  <div className="project-library-item-copy">
                    <div className="project-library-item-title">
                      <strong>{item.title || "Untitled stored project"}</strong>
                      {selected && <span className="project-library-current">Current</span>}
                    </div>
                    <p className="project-library-row-details">
                      <span>Revision {item.revision}</span>
                      <time dateTime={item.updated_at}>{updated}</time>
                    </p>
                    <details className="project-library-identity">
                      <summary><DisclosureChevron />{selected ? projectLibraryCopy.details : projectLibraryCopy.projectId}</summary>
                      <code className="project-library-id">{item.id}</code>
                      {selected && <time className="project-library-compact-updated" dateTime={item.updated_at}>
                        {updated}
                      </time>}
                    </details>
                  </div>
                  <div className="project-library-item-actions">
                    {selected && currentProject && <button type="button" className="project-library-button project-library-primary"
                      disabled={busy} onClick={requestClose}>
                      Continue editing <MoveRight size={14} aria-hidden="true" />
                    </button>}
                    <button type="button" className="project-library-button project-library-open"
                      disabled={busy && pending !== "auto"} aria-disabled={pending === "auto" || undefined}
                      aria-label={`${selected ? "Reopen" : "Open"} ${item.title}`}
                      aria-describedby={failure?.mode === "auto" ? savedOpenErrorId : undefined}
                      onClick={event => void openSaved(item, "auto", event.currentTarget)}>
                      {pending === "auto" ? "Opening…" : selected ? "Reopen" : "Open"}
                    </button>
                    {onBrowse && <button type="button" className="project-library-button"
                      disabled={busy && pending !== "pages"} aria-disabled={pending === "pages" || undefined}
                      aria-label={"Browse pages of " + item.title}
                      aria-describedby={failure?.mode === "pages" ? savedOpenErrorId : undefined}
                      onClick={event => void openSaved(item, "pages", event.currentTarget)}>
                      {pending === "pages" ? "Opening pages…" : "Browse pages"}
                    </button>}
                    {onOpenAgent && <button type="button" className="project-library-button"
                      disabled={busy && pending !== "agent"} aria-disabled={pending === "agent" || undefined}
                      aria-label={"Open Agent for " + item.title}
                      aria-describedby={failure?.mode === "agent" ? savedOpenErrorId : undefined}
                      onClick={event => void openSaved(item, "agent", event.currentTarget)}>
                      <AssistantAI size={15} aria-hidden="true" />{pending === "agent" ? "Opening…" : "Agent"}
                    </button>}
                    <span className="sr-only" role="status">
                      {pending === "pages" ? "Opening saved pages…" : pending === "agent" ? "Opening Agent…"
                        : pending === "auto" ? "Opening project…" : ""}
                    </span>
                    {failure && <p id={savedOpenErrorId} ref={savedOpenError} className="project-library-error project-library-open-error" role="alert">
                      {failure.mode === "pages" ? "Couldn’t open saved pages. "
                        : failure.mode === "agent" ? "Couldn’t open Agent. " : "Couldn’t open the project. "}{failure.message}
                    </p>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {pageReady && nextCursor && !pageFailure && (
          <button type="button" className="project-library-button project-library-more"
            disabled={busy || loading !== null} onClick={() => void readPage(nextCursor, true, searchTerm)}>
            {loading === "more" ? "Loading…" : "Load more projects"}
          </button>
        )}
        {onInspectBundle && onImportBundle && <section className="project-library-create" aria-label="Import portable project">
          <h3>Import a portable project</h3>
          <p>Choose a Motionwright project folder or a Sequencewright archive (.json).</p>
          <label htmlFor={createId + "-bundle"}>Project folder or archive path</label>
          <input ref={portableSourceRef} id={createId + "-bundle"} value={bundlePath} autoComplete="off"
            disabled={busy} onChange={event => {
              setBundlePath(event.target.value);
              setInspectedBundle(null);
              setBundleInspectionError(null);
            }} />
          {onChooseBundleSource && <div className="portable-actions">
            <button type="button" className="project-library-button" disabled={busy}
              onClick={() => void bundleOperation("folder")}>Choose project folder</button>
            <button type="button" className="project-library-button" disabled={busy}
              onClick={() => void bundleOperation("archive")}>Choose project archive</button>
          </div>}
          <button ref={bundleInspectButton} type="button" className="project-library-button"
            disabled={!inspectingBundle && (busy || !bundlePath.trim() || unresolvedBundle)}
            aria-disabled={inspectingBundle || undefined} onClick={() => void bundleOperation("inspect")}>
            {inspectingBundle ? "Inspecting…" : "Inspect portable project"}
          </button>
          {bundleInspectionError && <>
            <div ref={bundleInspectionAlert} className="project-library-error project-library-inspection-feedback" role="alert" tabIndex={-1}>
              <strong>Could not inspect this project</strong>
              <p>{bundleInspectionError}</p>
            </div>
            <button type="button" className="project-library-button" disabled={busy}
              onClick={() => portableSourceRef.current?.focus()}>Change source</button>
          </>}
          {bundlePlan && <section className="project-library-bundle-plan" aria-label="Portable project inspection">
            <h4 ref={bundleInspectionHeading} className="project-library-inspection-feedback" tabIndex={-1}>Bundle inspected</h4>
            <strong>{bundlePlan.title}</strong>
            <p>{bundlePlan.migration_notes ? "New editable snapshot" : "Saved revision " + bundlePlan.revision}</p>
            <dl className="project-library-inspection-details">
              <div><dt>Changes</dt><dd>{bundlePlan.event_count.toLocaleString()}</dd></div>
              <div><dt>Original assets</dt><dd>{bundlePlan.blob_count.toLocaleString()}</dd></div>
              <div><dt>Asset size</dt><dd>{bundlePlan.total_blob_bytes.toLocaleString()} bytes</dd></div>
            </dl>
            {bundlePlan.migration_notes ? <>
              <p>Migration creates a new local project and never overwrites an existing project. Review what stays in the archive before importing.</p>
              <ul>{bundlePlan.migration_notes.map((note) => <li key={note}>{note}</li>)}</ul>
            </> : <p>Import preserves the project identity and creates a fresh execution generation. An existing project is never overwritten.</p>}
            <button type="button" className="project-library-button project-library-primary" disabled={busy || unresolvedBundle}
              onClick={() => void bundleOperation("import")}>Import inspected project</button>
          </section>}
          {unresolvedBundle && <p role="status">Check the retained import below before importing another project. Existing saved projects remain available.</p>}
        </section>}
        {(bundleCopies.length > 0 || bundleError || bundleLimited) && <section ref={retainedImportsRef} tabIndex={-1}
          className="project-library-creations project-library-import-recovery" aria-label="Retained portable imports">
          <h3>Retained portable imports</h3>
          <p>{projectLibraryCopy.importRecoveryHelp}</p>
          {bundleError && <p className="project-library-error" role="alert">{bundleError}</p>}
          {bundleLimited && <p role="status">The retained import list exceeded its reading limit. Its original copies were kept.</p>}
          {bundleCopies.map((copy, index) => {
            const checking = opening?.kind === "bundle" && opening.recoveryKey === copy.key;
            const result = bundleRecoveryResults[copy.key];
            return <article key={copy.key} aria-label={"Retained portable import " + (index + 1)}>
              <div className="project-library-import-summary">
                <h4>{copy.value?.plan.title ?? "Unreadable portable import"}</h4>
                {!result && <p>{copy.value ? "Result unconfirmed" : "The original local copy is available to download."}</p>}
              </div>
              {copy.value && onRecoverBundle && <button type="button" className="project-library-button project-library-primary"
                disabled={busy && !checking} aria-disabled={checking || undefined}
                onClick={() => void bundleOperation("recover", copy)}>
                {checking ? projectLibraryCopy.importRecoverySearching : "Check original import"}
              </button>}
              <p className="project-library-import-status" role="status" aria-atomic="true">
                {checking ? closeNotice : result && !result.error ? result.message : ""}
              </p>
              {result?.error && <p className="project-library-error" role="alert">{result.message}</p>}
              <details className="project-library-import-details">
                <summary><DisclosureChevron />{projectLibraryCopy.importCopyDetails}</summary>
                {copy.value && <code className="project-library-retained-path"><bdi>{copy.value.path}</bdi></code>}
                {copy.error && <p className="project-library-error">{copy.error}</p>}
                <div className="project-library-creation-actions">
                  <button type="button" className="project-library-button" disabled={busy} onClick={() => {
                    const url = URL.createObjectURL(new Blob([copy.raw], { type: "application/json" }));
                    const anchor = document.createElement("a"); anchor.href = url; anchor.download = "motionwright-portable-import.json";
                    anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                  }}>Download import copy</button>
                  {onDiscardBundle && <button type="button" className="project-library-button" disabled={busy}
                    onClick={() => removeBundleCopy(copy)}>Remove local import copy</button>}
                </div>
              </details>
            </article>;
          })}
          {onRefreshBundles && <button type="button" className="project-library-button" disabled={busy}
            onClick={onRefreshBundles}>Refresh portable imports</button>}
        </section>}
        {onCreate && (
          <form className="project-library-create" onSubmit={event => void createProject(event)}>
            <h3>Create a project</h3>
            <label htmlFor={createId}>Project title</label>
            <input ref={projectTitleRef} id={createId} value={newTitle} autoComplete="off"
              aria-describedby={createHintId} onChange={event => { titleInputVersion.current++; setNewTitle(event.target.value); }} />
            <p id={createHintId}>Choose a short name you can recognize later.</p>
            <button type="button" className="project-library-brief-toggle" aria-expanded={briefOpen} aria-controls={createBriefId}
              onClick={() => setBriefOpen(value => !value)}>
              <ChevronDown size={15} aria-hidden="true" /> {hasBrief ? "Initial brief" : "Start with a brief"}
            </button>
            <div id={createBriefId} className="project-library-brief" hidden={!open || !briefOpen}>
              {open && briefOpen && <>
                <label htmlFor={createBriefId + "-objective"}>Objective</label>
                <textarea id={createBriefId + "-objective"} rows={3} value={creationBrief.objective}
                  onChange={event => editCreationBrief("objective", event.target.value)} />
                <label htmlFor={createBriefId + "-audience"}>Audience</label>
                <input id={createBriefId + "-audience"} value={creationBrief.audience}
                  onChange={event => editCreationBrief("audience", event.target.value)} />
              </>}
            </div>
            <button type="submit" className="project-library-button project-library-primary"
              disabled={busy || unresolvedCreation || !newTitle.trim()}>{opening?.kind === "create" ? "Creating…" : "Create project"}</button>
            {!emptyLibrary && createExample}
            {unresolvedCreation && <p role="status">Review the retained creation request below before creating another project. You can still open and edit saved projects.</p>}
          </form>
        )}
        {(creationCopies.length > 0 || creationError || creationLimited) && <section className="project-library-creations" aria-label="Retained project creations">
          <div className="project-library-list-heading"><h3>Retained creation requests</h3>
            {onRefreshCreations && <button type="button" className="project-library-button" disabled={busy} onClick={onRefreshCreations}>Refresh requests</button>}
          </div>
          <p>Check the original request after a missing response. Finding it opens the current project, including later edits.</p>
          {creationError && <p className="project-library-error" role="alert">{creationError}</p>}
          {creationLimited && <p role="status">The local request list exceeded its inspection limit. No copies were removed automatically.</p>}
          {creationCopies.map((copy, index) => <article key={copy.key} aria-label={"Retained creation " + (index + 1)}>
            <h4>{copy.value?.intent.title ?? "Unreadable creation request"}</h4>
            {copy.value?.intent.template && <p>Editable motion example (<code>motion-study-v1</code>)</p>}
            {copy.value?.intent.initial_brief && <p>Includes an initial brief</p>}
            {copy.value ? <p className="project-library-row-details">
              <span>{copy.value.phase === "observed" ? "Creation receipt observed" : "Result unconfirmed"}</span>
              <time dateTime={new Date(copy.value.createdAt).toJSON() ?? undefined}>{new Date(copy.value.createdAt).toLocaleString()}</time>
            </p> : <p>The original local bytes were preserved. Download this copy before removing it if you need to inspect it.</p>}
            {copy.error && <p className="project-library-error">{copy.error}</p>}
            <div className="project-library-creation-actions">
              {copy.value && onRecoverCreation && <button type="button" className="project-library-button" disabled={busy}
                onClick={() => void recoverCreation(copy)}>Check creation result</button>}
              <button type="button" className="project-library-button" disabled={busy} onClick={() => {
                const url = URL.createObjectURL(new Blob([copy.raw], { type: "application/json" }));
                const anchor = document.createElement("a"); anchor.href = url; anchor.download = "motionwright-creation-request.json";
                anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
              }}>Download request</button>
              {onDiscardCreation && <button type="button" className="project-library-button" disabled={busy}
                onClick={() => discardCreation(copy)}>Remove local request</button>}
            </div>
            <p className="project-library-copy-note">Removing this local request does not cancel creation or delete a saved project.</p>
          </article>)}
        </section>}
        {savedOpenFailure && !visibleItems.some(item => item.id === savedOpenFailure.projectId) && (
          <p className="project-library-error" role="alert">Couldn’t open “{savedOpenFailure.title}”. {savedOpenFailure.message}</p>
        )}
        {operationError && <p className="project-library-error" role="alert">{operationError}</p>}
        {(closeNotice || (opening && opening.kind !== "open")) && !(opening?.kind === "bundle" && opening.recoveryKey) && (
          <p className="project-library-operation-status" role="status" aria-live="polite">
            {closeNotice ?? (opening?.kind === "bundle" ? opening.title + "…" : opening?.kind === "recover" ? "Checking the original creation request…" : opening?.kind === "create" ? "Creating the new project…" : null)}
          </p>
        )}
      </div>
      <footer className="project-library-footer">
        <button type="button" className="project-library-button" disabled={busy} onClick={requestClose}>Close</button>
      </footer>
    </dialog>
  );
}
