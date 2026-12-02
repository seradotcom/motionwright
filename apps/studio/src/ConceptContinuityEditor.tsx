import { ChevronRight } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { conceptContinuity } from "./narrativeEditing";
import type { ConceptAppearance, ConceptContinuity, Project } from "./types";

interface Props {
  project: Project;
  blocked: boolean;
  value: (key: string, fallback?: string) => string;
  authored: (key: string, text: string) => void;
  input: (label: string, key: string, fallback?: string) => ReactNode;
  conflict: (key: string) => ReactNode;
  save: (continuity: ConceptContinuity, fields: string[]) => void;
}

function validText(text: string, maximum: number): boolean {
  return !!text.trim() && new TextEncoder().encode(text).length <= maximum && !/\p{Cc}/u.test(text);
}

export default function ConceptContinuityEditor({ project, blocked, value, authored, input, conflict, save }: Props) {
  const saved = conceptContinuity(project);
  const [conceptId, setConcept] = useState("");
  const [sceneId, setScene] = useState("");
  const [appearanceId, setAppearance] = useState("");
  const [linkVisit, setLinkVisit] = useState<{ appearanceId: string; launcher: HTMLButtonElement } | null>(null);
  const focusOpenedLink = useRef(false);
  const linksSummary = useRef<HTMLElement>(null);
  const appearanceHeading = useRef<HTMLLegendElement>(null);
  const representationSelect = useRef<HTMLSelectElement>(null);
  const concept = saved.concepts.find(entry => entry.id === conceptId) ?? saved.concepts[0];
  const scene = project.scenes.find(entry => entry.id === sceneId) ?? project.scenes[0];
  const representations = saved.representations.filter(entry => entry.concept_id === concept?.id);
  const appearances = saved.appearances.filter(entry => entry.concept_id === concept?.id);
  const sceneAppearances = appearances.filter(entry => entry.scene_id === scene?.id);
  const appearance = sceneAppearances.find(entry => entry.id === appearanceId);
  const locked = (id: string) => project.locks.some(lock => lock.kind === "content" && lock.resource === "scene:" + id);
  const projectLocked = project.locks.some(lock => lock.kind === "content" && lock.resource === "project:" + project.id);
  const sceneLocked = !!scene && locked(scene.id);
  const appearanceLocked = projectLocked || sceneLocked;
  const meaningKey = concept ? "concept:" + concept.id + ":meaning" : "";
  const newRepresentationKey = concept ? "concept:" + concept.id + ":new-representation" : "";
  const newMeaning = value("concept.new.meaning").trim();
  const revisedMeaning = concept ? value(meaningKey, concept.meaning).trim() : "";
  const newRepresentation = concept ? value(newRepresentationKey).trim() : "";
  const identity = appearance ? "concept-appearance:" + appearance.id
    : "concept-new-appearance:" + (scene?.id ?? "") + ":" + (concept?.id ?? "");
  const representationKey = identity + ":representation", nodeKey = identity + ":node";
  const representationId = scene && concept ? value(representationKey, appearance?.representation_id) : "";
  const nodeId = scene && concept ? value(nodeKey, appearance?.node_id) : "";
  const linkedNodeIds = new Set(saved.appearances.filter(entry =>
    entry.scene_id === scene?.id && entry.id !== appearance?.id).map(entry => entry.node_id));
  const availableNodes = scene?.nodes.filter(node => !linkedNodeIds.has(node.id)) ?? [];
  const canSaveAppearance = !!scene && !!concept && !appearanceLocked
    && representations.some(entry => entry.id === representationId)
    && availableNodes.some(node => node.id === nodeId)
    && (appearance?.representation_id !== representationId || appearance?.node_id !== nodeId);

  useLayoutEffect(() => {
    if (!focusOpenedLink.current || !linkVisit || linkVisit.appearanceId !== appearance?.id) return;
    focusOpenedLink.current = false;
    const target = appearanceLocked ? appearanceHeading.current : representationSelect.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [linkVisit, appearance?.id, appearanceLocked]);

  function returnToSavedLinks() {
    const launcher = linkVisit?.launcher;
    const target = launcher?.isConnected && launcher.getClientRects().length ? launcher : linksSummary.current;
    setLinkVisit(null);
    target?.focus({ preventScroll: true });
    const row = target?.closest(".concept-appearances > li");
    (row ?? target)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function saveAppearance() {
    if (blocked || !canSaveAppearance || !concept || !scene) return;
    const next: ConceptAppearance = {
      id: appearance?.id ?? crypto.randomUUID(),
      concept_id: concept.id, representation_id: representationId, scene_id: scene.id, node_id: nodeId,
    };
    const nextAppearances = appearance ? saved.appearances.map(entry => entry.id === appearance.id ? next : entry)
      : [...saved.appearances, next];
    setAppearance(next.id);
    save({ ...saved, appearances: nextAppearances }, [representationKey, nodeKey]);
  }

  return <fieldset className="concept-editor" aria-label="Concepts and representations">
    <legend>Concepts and representations</legend>
    <p>Link the same idea to different Canvas objects across scenes.</p>
    {input("New concept meaning", "concept.new.meaning")}
    <button type="button" className="button compact" disabled={blocked || !validText(newMeaning, 1024)} onClick={() => {
      const next = { id: crypto.randomUUID(), meaning: newMeaning };
      setConcept(next.id);
      setLinkVisit(null);
      save({ ...saved, concepts: [...saved.concepts, next] }, ["concept.new.meaning"]);
    }}>Add concept</button>
    {concept && <>
      <label>Saved concept<select aria-label="Saved concept" value={concept.id} onChange={event => {
        setConcept(event.target.value);
        setAppearance("");
        setLinkVisit(null);
      }}>
        {saved.concepts.map(entry => <option key={entry.id} value={entry.id}>{entry.meaning}</option>)}
      </select></label>
      <details className="concept-details">
        <summary><ChevronRight size={15} aria-hidden="true" />Concept ID</summary>
        <code>{concept.id}</code>
      </details>
      {input("Concept meaning", meaningKey, concept.meaning)}
      <button type="button" className="button compact" disabled={blocked || !validText(revisedMeaning, 1024) || revisedMeaning === concept.meaning
        || appearances.some(entry => locked(entry.scene_id))} onClick={() => {
          save({ ...saved, concepts: saved.concepts.map(entry => entry.id === concept.id
            ? { ...entry, meaning: revisedMeaning } : entry) }, [meaningKey]);
        }}>Save concept meaning</button>
      {input("New representation label", newRepresentationKey)}
      <button type="button" className="button compact" disabled={blocked || !validText(newRepresentation, 256)} onClick={() => {
        const next = { id: crypto.randomUUID(), concept_id: concept.id, label: newRepresentation };
        save({ ...saved, representations: [...saved.representations, next] }, [newRepresentationKey]);
      }}>Add representation</button>
      {representations.length > 0 && <details className="concept-details">
        <summary ref={linksSummary}><ChevronRight size={15} aria-hidden="true" />Saved concept appearances</summary>
        {appearances.length > 0 ? <ul className="concept-appearances" aria-label="Saved concept appearances">
          {appearances.map(entry => {
            const owner = project.scenes.find(candidate => candidate.id === entry.scene_id);
            const name = owner?.nodes.find(node => node.id === entry.node_id)?.name ?? "Unavailable object";
            const label = representations.find(rep => rep.id === entry.representation_id)?.label ?? "Unavailable representation";
            const action = projectLocked || (owner && locked(owner.id)) ? "Inspect link" : "Edit link";
            return <li key={entry.id} data-active={appearanceId === entry.id || undefined}>
              <strong dir="auto">{owner?.name ?? "Unavailable scene"}</strong>
              <dl>
                <div><dt>Representation</dt><dd dir="auto">{label}</dd></div>
                <div><dt>Canvas object</dt><dd dir="auto">{name}</dd></div>
              </dl>
              <button type="button" className="button compact" disabled={!owner}
                aria-label={action + " in " + (owner?.name ?? "unavailable scene") + " for " + name}
                onClick={event => {
                  focusOpenedLink.current = true;
                  setScene(entry.scene_id);
                  setAppearance(entry.id);
                  setLinkVisit({ appearanceId: entry.id, launcher: event.currentTarget });
                }}>{action}</button>
            </li>;
          })}
        </ul> : <p>No saved links.</p>}
      </details>}
      {scene && representations.length > 0 && <fieldset className="concept-appearance-form">
        <legend ref={appearanceHeading} tabIndex={-1}>Scene appearance</legend>
        {linkVisit && <button type="button" className="button compact" onClick={returnToSavedLinks}>Back to saved links</button>}
        <label>Appearance scene<select aria-label="Appearance scene" value={scene.id} onChange={event => {
          setScene(event.target.value);
          setAppearance("");
          setLinkVisit(null);
        }}>
          {project.scenes.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select></label>
        <label>Saved appearance<select aria-label="Saved appearance" value={appearance?.id ?? ""}
          onChange={event => { setAppearance(event.target.value); setLinkVisit(null); }}>
          <option value="">New appearance</option>
          {sceneAppearances.map(entry => <option key={entry.id} value={entry.id}>
            {scene.nodes.find(node => node.id === entry.node_id)?.name ?? "Unavailable object"}
          </option>)}
        </select></label>
        <label>Appearance representation<select ref={representationSelect} aria-label="Appearance representation" value={representationId} disabled={appearanceLocked}
          onChange={event => authored(representationKey, event.target.value)}>
          <option value="">Choose a representation</option>
          {representations.map(entry => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
        </select></label>
        {conflict(representationKey)}
        <label>Appearance Canvas object<select aria-label="Appearance Canvas object" value={nodeId} disabled={appearanceLocked}
          onChange={event => authored(nodeKey, event.target.value)}>
          <option value="">Choose a Canvas object</option>
          {availableNodes.map(node => <option key={node.id} value={node.id}>{node.name}</option>)}
        </select></label>
        {conflict(nodeKey)}
        {availableNodes.length === 0 && <p>{scene.nodes.length === 0
          ? "Add a Canvas object before linking this scene."
          : "All Canvas objects in this scene are linked."}</p>}
        {sceneLocked && <p>This scene has a content lock.</p>}
        <button type="button" className="button compact" disabled={blocked || !canSaveAppearance} onClick={saveAppearance}>
          {appearance ? "Save appearance representation" : "Add scene appearance"}
        </button>
        {appearance && <button type="button" className="button compact" disabled={blocked || appearanceLocked} onClick={() => {
          save({ ...saved, appearances: saved.appearances.filter(entry => entry.id !== appearance.id) }, [representationKey, nodeKey]);
        }}>Remove scene appearance</button>}
      </fieldset>}
      {representations.length > 0 && <details className="concept-details">
        <summary><ChevronRight size={15} aria-hidden="true" />Saved representations</summary>
        <ul aria-label="Saved representations">
          {representations.map(entry => <li key={entry.id}>{entry.label}</li>)}
        </ul>
      </details>}
    </>}
  </fieldset>;
}
