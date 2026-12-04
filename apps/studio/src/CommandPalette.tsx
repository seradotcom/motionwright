import { FolderOpen, Keyboard, Search, X } from "./studioIcons";
import type { StudioIcon } from "./studioIcons";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { filterPaletteCommands, normalizeEditorSearch, type PaletteSearchItem } from "./editorCommandSearch";
import { studioShortcuts } from "./studioShortcuts";
import type { ListProjectsRequest, ProjectLibraryPage, ProjectLibrarySummary } from "./projectLibrary";
import "./command-palette.css";

export interface EditorCommand extends PaletteSearchItem {
  icon: StudioIcon;
  shortcut?: string;
  movesFocus?: boolean;
  run: (origin: HTMLElement | null) => void;
}

interface Props {
  commands: readonly EditorCommand[];
  onClose: () => void;
  listProjects?: (request: ListProjectsRequest) => Promise<ProjectLibraryPage>;
  projectBusy: boolean;
  onOpenProject: (id: string, origin: HTMLElement | null) => void;
}

const COMMAND_GROUPS = ["Navigate", "Transport", "View"] as const;
const GROUPS = ["Projects", ...COMMAND_GROUPS] as const;


export default function CommandPalette({ commands, onClose, listProjects, projectBusy, onOpenProject }: Props) {
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const composing = useRef(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [projectResult, setProjectResult] = useState<{ query: string; rows: ProjectLibrarySummary[]; failed: boolean } | null>(null);
  const queryKey = submittedQuery.trim();
  const updateProjectQuery = (value: string) => {
    if (value.trim() === queryKey) return;
    setProjectResult(null);
    setSubmittedQuery(value);
  };
  useEffect(() => {
    if (!listProjects) return;
    let current = true;
    const delay = window.setTimeout(() => {
      void listProjects({ cursor: null, limit: 6, ...(queryKey ? { query: queryKey } : {}) })
        .then(page => { if (current) setProjectResult({ query: queryKey, rows: page.items, failed: false }); })
        .catch(() => { if (current) setProjectResult({ query: queryKey, rows: [], failed: true }); });
    }, queryKey ? 150 : 0);
    return () => { current = false; window.clearTimeout(delay); };
  }, [listProjects, queryKey]);
  const projectsCurrent = Boolean(listProjects && query.trim() === queryKey && projectResult?.query === queryKey);
  const projectCommands: EditorCommand[] = projectsCurrent && projectResult
    ? projectResult.rows.map(row => ({
      id: "open-project-" + row.id, group: "Projects", label: row.title,
      description: "Saved at revision " + row.revision, icon: FolderOpen, movesFocus: true, disabled: projectBusy,
      run: origin => onOpenProject(row.id, origin),
    })) : [];
  const [showGuide, setShowGuide] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const guideRef = useRef<HTMLDivElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  const restoreOrigin = useRef(true);
  const labelId = useId();
  const listId = useId();
  const matches = useMemo(() => filterPaletteCommands(commands, query), [commands, query]);
  // Keyboard selection must follow the same visual group order as the listbox.
  // Preserve relevance-ranked results *within* each group, not across groups.
  const filtered = useMemo(
    () => COMMAND_GROUPS.flatMap(group => matches.filter(command => command.group === group)),
    [matches],
  );
  const results = [...projectCommands, ...filtered];
  const selectedIndex = results.findIndex(command => command.id === selectedId && !command.disabled);
  const enteredQuery = normalizeEditorSearch(query).trim();
  const exactCommandIndex = results.findIndex(command =>
    !command.disabled && command.group !== "Projects" && normalizeEditorSearch(command.label) === enteredQuery);
  const defaultIndex = exactCommandIndex >= 0 ? exactCommandIndex : results.findIndex(command => !command.disabled);
  const currentIndex = selectedIndex >= 0 ? selectedIndex : defaultIndex;
  const activeCommand = results[currentIndex];
  const optionId = (id: string) => listId + "-" + id;

  useEffect(() => {
    const focused = document.activeElement;
    const previous = focused instanceof HTMLElement && focused !== document.body ? focused : null;
    origin.current = previous;
    inputRef.current?.focus();
    return () => {
      if (restoreOrigin.current) previous?.focus();
    };
  }, []);

  useEffect(() => {
    (showGuide ? guideRef.current : inputRef.current)?.focus();
  }, [showGuide]);

  function run(command: EditorCommand | undefined) {
    if (!command || command.disabled) return;
    restoreOrigin.current = !command.movesFocus;
    onClose();
    command.run(origin.current);
  }

  function moveSelection(direction: 1 | -1) {
    if (currentIndex < 0) return;
    let index = currentIndex;
    for (let offset = 0; offset < results.length; offset += 1) {
      index = (index + direction + results.length) % results.length;
      if (!results[index].disabled) {
        setSelectedId(results[index].id);
        dialogRef.current?.ownerDocument.getElementById(optionId(results[index].id))
          ?.scrollIntoView({ block: "nearest", inline: "nearest" });
        return;
      }
    }
  }

  function onSearchKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveSelection(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      run(activeCommand);
    }
  }

  function onDialogKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
    if (event.key !== "Tab" || !dialogRef.current) return;
    const candidates = [...dialogRef.current.querySelectorAll<HTMLElement>("input, button:not(:disabled), [tabindex=\"0\"]")]
      .filter((element) => element.tabIndex >= 0);
    const first = candidates[0];
    const last = candidates[candidates.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div
      className="command-palette-scrim"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <section
        className="command-palette-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelId}
        ref={dialogRef}
        onKeyDown={onDialogKeyDown}
      >
        <header className="command-palette-header">
          <div>
            <h2 id={labelId}>Command palette</h2>
          </div>
          <button className="command-palette-close" type="button" aria-label="Close command palette" onClick={onClose}>
            <X size={17} aria-hidden="true" />
          </button>
        </header>

        {showGuide ? (
          <div className="command-palette-guide" role="region" aria-label="Keyboard shortcut reference" ref={guideRef} tabIndex={0}>
            <p>Shortcuts operate on the current editor view. They never approve a render or commit a creative revision.</p>
            <dl>
              {studioShortcuts.map(([hotkey, meaning]) => (
                <div key={hotkey}><dt><kbd>{hotkey}</kbd></dt><dd>{meaning}</dd></div>
              ))}
            </dl>
            <p className="command-palette-caption">Transport keys pause while focus is in a text field or this palette.</p>
          </div>
        ) : (
          <>
            <div className="command-palette-search">
              <Search size={18} aria-hidden="true" />
              <input
                ref={inputRef}
                type="search"
                role="combobox"
                aria-label="Search editor commands"
                aria-autocomplete="list"
                aria-controls={listId}
                aria-expanded="true"
                aria-activedescendant={activeCommand ? optionId(activeCommand.id) : undefined}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  if (!composing.current) updateProjectQuery(event.target.value);
                  setSelectedId(null);
                  if (resultsRef.current) resultsRef.current.scrollTop = 0;
                }}
                onCompositionStart={() => { composing.current = true; }}
                onCompositionEnd={event => {
                  composing.current = false;
                  setQuery(event.currentTarget.value);
                  updateProjectQuery(event.currentTarget.value);
                  setSelectedId(null);
                }}
                onKeyDown={onSearchKeyDown}
                placeholder={listProjects ? "Search project, workspace or action…" : "Search workspace or action…"}
                autoComplete="off"
                spellCheck={false}
              />
              <span className="command-palette-count">{results.length === 1 ? "1 result" : results.length + " results"}</span>
            </div>
            {projectsCurrent && projectResult?.failed && <p className="command-palette-unavailable" role="status">
              Saved projects could not be searched. Try the project library.
            </p>}
            {results.length > 0 && !activeCommand && <p className="command-palette-unavailable" role="status">
              Matching commands are unavailable in this view.
            </p>}
            <div className="command-palette-results" ref={resultsRef} id={listId} role="listbox" aria-label="Editor commands" tabIndex={-1}>
              {results.length === 0 ? (
                <div className="command-palette-empty" role="status">
                  <Search size={20} aria-hidden="true" />
                  <strong>{listProjects ? projectsCurrent ? "No matching result" : "Searching saved projects…" : "No matching command"}</strong>
                  <span>Try “canvas”, “play”, “deliver”, or “review”.</span>
                </div>
              ) : GROUPS.map((group) => {
                const grouped = results.filter(command => command.group === group);
                if (grouped.length === 0) return null;
                return (
                  <div key={group} role="group" aria-label={group} className="command-palette-group">
                    <div className="command-palette-group-label" aria-hidden="true">{group}</div>
                    {grouped.map((command) => {
                      const index = results.indexOf(command);
                      const Icon = command.icon;
                      return (
                        <button
                          key={command.id}
                          id={optionId(command.id)}
                          type="button"
                          role="option"
                          tabIndex={-1}
                          aria-selected={index === currentIndex}
                          disabled={command.disabled}
                          data-active={index === currentIndex ? "true" : undefined}
                          className="command-palette-option"
                          onMouseMove={() => { if (!command.disabled && index !== currentIndex) setSelectedId(command.id); }}
                          onClick={() => run(command)}
                        >
                          <Icon size={16} aria-hidden="true" />
                          <span className="command-palette-option-copy">
                            <strong>{command.label}</strong>
                            <small>{command.description}</small>
                          </span>
                          {command.shortcut && <kbd>{command.shortcut}</kbd>}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </>
        )}
        <footer className="command-palette-footer">
          <div className="command-palette-hint">
            <kbd>↑↓</kbd> select <kbd>↵</kbd> run <kbd>esc</kbd> close
          </div>
          <button type="button" className="command-palette-guide-toggle" aria-pressed={showGuide} onClick={() => setShowGuide((value) => !value)}>
            <Keyboard size={15} aria-hidden="true" />
            {showGuide ? "Back to commands" : "Keyboard shortcuts"}
          </button>
        </footer>
      </section>
    </div>
  );
}
