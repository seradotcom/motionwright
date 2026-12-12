import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, Search } from "./studioIcons";
import CompositionStudy from "./CompositionStudy";
import {
  CRAFT_LIBRARY, CRAFT_FAMILIES, realizeCraftExample, craftAuthoringExample,
  type CraftDefinition, type CraftFamily, type CraftRoute,
} from "./craftLibrary";
import type { CanvasNode } from "./types";
import "./craft-library.css";
import { DisclosureChevron } from "./ui";

const formats = [
  { label: "16:9", width: 1920, height: 1080 },
  { label: "1:1", width: 1080, height: 1080 },
  { label: "9:16", width: 1080, height: 1920 },
] as const;
type Study = { key: string; nodes: CanvasNode[]; width: number; height: number; error?: string };
export type CraftLibrarySelection = {
  family: CraftFamily | "all";
  query: string;
  selected: string;
  format: typeof formats[number]["label"];
  time: number;
};
const defaultSelection: CraftLibrarySelection = {
  family: "all", query: "", selected: CRAFT_LIBRARY[0].id, format: "16:9", time: 2,
};
const coverageLabel = {
  editable_candidate: "Editable candidate", bounded_partial: "Bounded implementation", spec_only: "Specification only",
};
const editorNames: Record<CraftRoute, string> = {
  component: "Components", stage: "ProductStage", procedural: "Procedural", patch: "Creative changes",
  boundary: "Scene boundaries", camera: "Camera", data: "Measured data", canvas: "Canvas",
  graph: "Semantic Graph", source_board: "Source boards", sources: "Native sources", audio: "Audio",
};

export default function CraftLibraryWorkbench({ onOpen, restored, onRestored }: {
  onOpen: (route: CraftRoute, definition: CraftDefinition, selection: CraftLibrarySelection) => void;
  restored?: CraftLibrarySelection;
  onRestored?: () => void;
}) {
  const [selection, setSelection] = useState(restored ?? defaultSelection);
  const [listOpen, setListOpen] = useState(false);
  const [study, setStudy] = useState<Study | null>(null);
  const [studyAttempt, setStudyAttempt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const selectedHeading = useRef<HTMLHeadingElement>(null);
  const editorButton = useRef<HTMLButtonElement>(null);
  const disclosure = useRef<HTMLButtonElement>(null);
  const selectStudyFocus = useRef(false);
  const { family, query, selected, format, time } = selection;
  const aspect = formats.find(item => item.label === format) ?? formats[0];
  const search = query.trim().toLowerCase();
  const filtered = CRAFT_LIBRARY.filter(item => (family === "all" || item.family === family) &&
    (item.title + " " + item.id + " " + item.detail).toLowerCase().includes(search));
  const definition = filtered.find(item => item.id === selected) ?? filtered[0];
  const key = definition ? definition.id + "/" + format + "/" + studyAttempt : "";

  useLayoutEffect(() => {
    const target = restored ? editorButton.current ?? heading.current : heading.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: restored ? "nearest" : "start" });
    if (restored) onRestored?.();
    // Initial entry restores the launcher captured when the editor opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => {
    if (!selectStudyFocus.current) return;
    selectStudyFocus.current = false;
    if (disclosure.current?.getClientRects().length) selectedHeading.current?.focus();
  });
  useEffect(() => {
    if (!definition?.example) return;
    let active = true;
    realizeCraftExample(definition, aspect.width, aspect.height).then(result => {
      if (active) setStudy({ ...result, key });
    }).catch(reason => {
      if (active) setStudy({ key, nodes: [], width: aspect.width, height: aspect.height,
        error: reason instanceof Error ? reason.message : String(reason) });
    });
    return () => { active = false; };
  }, [definition, aspect, key]);

  const current = study?.key === key ? study : null;
  const chooseDefinition = (id: string) => {
    selectStudyFocus.current = true;
    setSelection(value => ({ ...value, selected: id, time: 2 }));
    setListOpen(false);
  };
  return <section className="craft-library" aria-label="Craft component library">
    <header>
      <h2 ref={heading} tabIndex={-1}>Craft library</h2>
    </header>
    <div className="craft-library-controls">
      <label className="production-field"><span>Family</span>
        <select aria-label="Craft family" value={family} onChange={event => {
          const value = event.target.value as CraftLibrarySelection["family"];
          setSelection(item => ({ ...item, family: value }));
          setListOpen(true);
        }}>
          <option value="all">All families</option>
          {CRAFT_FAMILIES.map(item => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <label className="production-field"><span>Search components</span>
        <div className="craft-library-search">
          <Search size={15} aria-hidden="true" />
          <input type="search" aria-label="Search craft components" value={query} onChange={event => {
            const value = event.target.value;
            setSelection(item => ({ ...item, query: value }));
            setListOpen(true);
          }} />
        </div>
      </label>
    </div>
    <div className="craft-library-body">
      {filtered.length > 0 && <div className="craft-library-results">
        <button ref={disclosure} type="button" className="secondary-button craft-library-disclosure"
          aria-expanded={listOpen} aria-controls="craft-library-results" onClick={() => setListOpen(value => !value)}>
          <ChevronDown size={15} aria-hidden="true" /> Browse definitions ({filtered.length})
        </button>
        <nav id="craft-library-results" aria-label="Craft definitions" className="craft-library-list" data-expanded={listOpen}>
          {filtered.map(item => <button type="button" key={item.id} aria-pressed={definition?.id === item.id}
            onClick={() => chooseDefinition(item.id)}><strong>{item.title}</strong><small>{coverageLabel[item.coverage]}</small></button>)}
        </nav>
      </div>}
      {definition ? <article className="craft-library-detail" aria-label="Selected craft definition">
        <header className="craft-library-title">
          <div>
            <h3 ref={selectedHeading} tabIndex={-1}>{definition.title}</h3>
            <p>{coverageLabel[definition.coverage]}. Draft v{definition.version}.</p>
          </div>
          {definition.route && <button type="button" ref={editorButton} className="primary-button"
            onClick={() => definition.route && onOpen(definition.route, definition, { ...selection, selected: definition.id })}>
            Open authoring editor
          </button>}
        </header>
        {definition.example ? <>
          <div className="craft-library-study-toolbar">
            <strong>Editable source study</strong>
            {definition.example.kind !== "procedural" && <div className="production-segmented" aria-label="Craft preview aspect">
              {formats.map(item => <button type="button" key={item.label} aria-pressed={item.label === format}
                onClick={() => setSelection(value => ({ ...value, format: item.label }))}>{item.label}</button>)}
            </div>}
          </div>
          {current?.error ? <div className="craft-library-error" role="alert">
            <p>{current.error}</p>
            <button type="button" className="secondary-button" onClick={() => setStudyAttempt(value => value + 1)}>Retry study</button>
          </div> : current ? <div className="production-preview-mat craft-library-preview">
            <CompositionStudy nodes={current.nodes} width={current.width} height={current.height}
              time={time} background="#101820" ink="#F2F4F3" label={definition.title + " library source study"} />
          </div> : <p className="craft-library-preparing" role="status">Preparing source study…</p>}
          <label className="production-field craft-library-time"><span>Study time ({time.toFixed(2)} s)</span>
            <input aria-label="Craft preview time" type="range" min="0" max="2" step="0.0333333333"
              value={time} onChange={event => {
                const value = Number(event.target.value);
                setSelection(item => ({ ...item, time: value }));
              }} />
          </label>
          <p>{definition.detail}</p>
        </> : <section className="craft-library-prerequisite">
          <h4>{definition.route ? editorNames[definition.route] : "Specification"}</h4>
          <p>{definition.detail}</p>
          {definition.route && <p>Open the source editor and select real project inputs to inspect this pattern.</p>}
          <p>{definition.limits}</p>
        </section>}
        <details>
          <summary><DisclosureChevron />{definition.example ? "Source details and example parameters" : "Source details"}</summary>
          <p>{definition.id}</p>
          {definition.example && <>
            <p>{definition.limits}</p>
            <pre>{JSON.stringify(craftAuthoringExample(definition)?.config, null, 2)}</pre>
          </>}
        </details>
      </article> : <div className="craft-library-empty">
        <p role="status">No definitions match this search.</p>
        <button type="button" className="secondary-button" onClick={() => {
          setSelection(value => ({ ...value, family: "all", query: "" }));
          setListOpen(false);
        }}>Clear filters</button>
      </div>}
    </div>
  </section>;
}
