import { useDeferredValue, useMemo, useState } from "react";
import type { Scene } from "../types";
import { Button, SegmentedControl } from "../ui";
import "./scene-cut.css";

type Filter = "all" | "included" | "excluded" | "kept";
const PAGE = 100;
const EXCEPTIONS_SHOWN = 5;

/** One line that says which scenes an output uses, at any project size. */
export function sceneCutSummary(total: number, customCut: boolean, included: number, kept: number) {
  const scenes = (count: number) => count === 1 ? "1 scene" : count.toLocaleString("en-US") + " scenes";
  const base = !customCut ? (total === 1 ? "The only scene" : "All " + scenes(total))
    : included.toLocaleString("en-US") + " of " + scenes(total);
  return kept ? base + ", " + kept.toLocaleString("en-US") + " always kept" : base;
}

/**
 * The scenes of one output: a summary with the exceptions, and a searchable,
 * filterable list that only renders a page at a time, so 1,000 scenes stay usable.
 */
export function SceneCutPicker({ scenes, customCut, includedIds, protectedIds, open, onOpenChange, frames, onInclude, onKeep }: {
  scenes: readonly Scene[];
  customCut: boolean;
  includedIds: readonly string[];
  protectedIds: readonly string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  frames: (scene: Scene) => number | bigint | null;
  /** Replace the included scene ids; on a full cut this starts a custom cut. */
  onInclude: (ids: string[]) => void;
  /** Replace the always-kept scene ids. */
  onKeep: (ids: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [limit, setLimit] = useState(PAGE);
  const deferredQuery = useDeferredValue(query.trim().toLowerCase());
  const included = useMemo(() => new Set(customCut ? includedIds : scenes.map(scene => scene.id)), [customCut, includedIds, scenes]);
  const kept = useMemo(() => new Set(protectedIds), [protectedIds]);
  const shown = useMemo(() => scenes.filter(scene =>
    (filter === "all" || (filter === "included" ? included.has(scene.id) : filter === "excluded" ? !included.has(scene.id) : kept.has(scene.id)))
    && (!deferredQuery || scene.name.toLowerCase().includes(deferredQuery) || scene.objective.toLowerCase().includes(deferredQuery))),
  [scenes, filter, included, kept, deferredQuery]);
  const excluded = customCut ? scenes.filter(scene => !included.has(scene.id)) : [];
  const keptScenes = scenes.filter(scene => kept.has(scene.id));
  const exceptions = [
    ...excluded.map(scene => ({ scene, note: "Not in this output" })),
    ...keptScenes.map(scene => ({ scene, note: "Always kept" })),
  ];
  const order = (ids: Set<string>) => scenes.filter(scene => ids.has(scene.id)).map(scene => scene.id);
  const includeShown = (value: boolean) => {
    const next = new Set(included);
    for (const scene of shown) { if (value) next.add(scene.id); else next.delete(scene.id); }
    onInclude(order(next));
  };

  return <div className="scene-cut">
    <div className="scene-cut-summary">
      <span className="scene-cut-count" aria-live="polite">{sceneCutSummary(scenes.length, customCut, included.size, kept.size)}</span>
      <Button size="compact" variant="ghost" aria-expanded={open} onClick={() => onOpenChange(!open)}>
        {open ? "Done" : "Choose scenes"}
      </Button>
    </div>
    {!open && exceptions.length > 0 && <ul className="scene-cut-exceptions" aria-label="Scene exceptions">
      {exceptions.slice(0, EXCEPTIONS_SHOWN).map(({ scene, note }) => <li key={note + scene.id}>
        <span>{scene.name}</span><small>{note}</small></li>)}
      {exceptions.length > EXCEPTIONS_SHOWN && <li><Button size="compact" variant="ghost" onClick={() => { setFilter(excluded.length ? "excluded" : "kept"); onOpenChange(true); }}>
        Show all {exceptions.length.toLocaleString("en-US")}</Button></li>}
    </ul>}
    {open && <div className="scene-cut-picker">
      <div className="scene-cut-tools">
        <input type="search" aria-label="Find scenes" placeholder="Find scenes" value={query}
          onChange={event => { setQuery(event.target.value); setLimit(PAGE); }} />
        <SegmentedControl label="Show scenes" value={filter} onChange={value => { setFilter(value); setLimit(PAGE); }} items={[
          { value: "all", label: "All" },
          { value: "included", label: "Included" },
          { value: "excluded", label: "Not included" },
          { value: "kept", label: "Always kept" },
        ]} />
      </div>
      {customCut && shown.length > 1 && <div className="scene-cut-bulk" role="group" aria-label="Change every shown scene">
        <span>{shown.length.toLocaleString("en-US")} shown</span>
        <Button size="compact" variant="ghost" onClick={() => includeShown(true)}>Include shown</Button>
        <Button size="compact" variant="ghost" onClick={() => includeShown(false)}>Leave out shown</Button>
      </div>}
      <div className="variant-scene-ledger">
        {shown.slice(0, limit).map(scene => {
          const isIncluded = included.has(scene.id), isKept = kept.has(scene.id), count = frames(scene);
          const titleId = "variant-scene-" + scene.id;
          return <div className="variant-scene-row" key={scene.id} role="group" aria-labelledby={titleId}>
            <div className="variant-scene-main">
              <strong id={titleId}>{scene.name}</strong>
              {count !== null && <span className="variant-scene-frames">{count.toLocaleString("en-US")} frames</span>}
              <span className="variant-scene-objective">{scene.objective}</span>
            </div>
            <div className="caption-toggle-group">
              <label className="caption-toggle">
                <input type="checkbox" checked={isIncluded}
                  onChange={event => {
                    const next = new Set(included);
                    if (event.target.checked) next.add(scene.id); else next.delete(scene.id);
                    onInclude(order(next));
                  }} />
                Include
              </label>
              <label className="caption-toggle" data-studio-tooltip="Stays in when this output is shortened">
                <input type="checkbox" checked={isKept}
                  onChange={event => onKeep(event.target.checked ? [...protectedIds, scene.id] : protectedIds.filter(id => id !== scene.id))} />
                Always keep
              </label>
            </div>
          </div>;
        })}
        {shown.length === 0 && <p className="scene-cut-empty">No scenes match.</p>}
      </div>
      {shown.length > limit && <Button size="compact" variant="ghost" onClick={() => setLimit(value => value + PAGE)}>
        Show {Math.min(PAGE, shown.length - limit).toLocaleString("en-US")} more of {(shown.length - limit).toLocaleString("en-US")}
      </Button>}
    </div>}
  </div>;
}
