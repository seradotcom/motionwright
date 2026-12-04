import { useState, type ReactNode } from "react";
import ConceptualChangeReview, { type ConceptualFieldChange } from "./ConceptualChangeReview";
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

function changedReference(field: string, saved: { id: string; label: string }, proposed: { id: string; label: string }): ConceptualFieldChange[] {
  if (saved.id === proposed.id) return [];
  const duplicateName = saved.label === proposed.label;
  return [{
    field,
    saved: duplicateName ? saved.label + " · " + saved.id : saved.label,
    proposed: duplicateName ? proposed.label + " · " + proposed.id : proposed.label,
  }];
}

export default function ConceptContinuityEditor({ project, blocked, value, authored, input, conflict, save }: Props) {
  const saved = conceptContinuity(project);
  const [conceptId, setConcept] = useState("");
  const [sceneId, setScene] = useState("");
  const [appearanceId, setAppearance] = useState("");
  const concept = saved.concepts.find(entry => entry.id === conceptId) ?? saved.concepts[0];
  const scene = project.scenes.find(entry => entry.id === sceneId) ?? project.scenes[0];
  const representations = saved.representations.filter(entry => entry.concept_id === concept?.id);
  const appearances = saved.appearances.filter(entry => entry.concept_id === concept?.id);
  const sceneAppearances = appearances.filter(entry => entry.scene_id === scene?.id);
  const appearance = sceneAppearances.find(entry => entry.id === appearanceId);
  const locked = (id: string) => project.locks.some(lock => lock.kind === "content" && lock.resource === "scene:" + id);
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
  const availableNodes = scene?.nodes.filter(node => !saved.appearances.some(entry =>
    entry.scene_id === scene.id && entry.node_id === node.id && entry.id !== appearance?.id)) ?? [];
  const chosenRepresentation = representations.find(entry => entry.id === representationId);
  const chosenObject = availableNodes.find(node => node.id === nodeId);
  const previousRepresentation = representations.find(entry => entry.id === appearance?.representation_id);
  const previousObject = scene?.nodes.find(node => node.id === appearance?.node_id);
  const canSaveAppearance = !!scene && !!concept && !locked(scene.id) && !!chosenRepresentation && !!chosenObject
    && (appearance?.representation_id !== representationId || appearance?.node_id !== nodeId);
  const appearanceChanges = [
    ...(previousRepresentation && chosenRepresentation
      ? changedReference("Representation", previousRepresentation, chosenRepresentation) : []),
    ...(previousObject && chosenObject ? changedReference("Canvas object",
      { id: previousObject.id, label: previousObject.name }, { id: chosenObject.id, label: chosenObject.name }) : []),
  ];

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

  return <fieldset aria-label="Concepts and representations">
    <legend>Concepts and representations</legend>
    <p>Reuse a concept across scenes. Each appearance links its selected representation to an editable Canvas object.</p>
    {input("New concept meaning", "concept.new.meaning")}
    <button type="button" disabled={blocked || !validText(newMeaning, 1024)} onClick={() => {
      const next = { id: crypto.randomUUID(), meaning: newMeaning };
      save({ ...saved, concepts: [...saved.concepts, next] }, ["concept.new.meaning"]);
    }}>Add concept</button>
    {concept && <>
      <label>Saved concept<select aria-label="Saved concept" value={concept.id} onChange={event => {
        setConcept(event.target.value);
        setAppearance("");
      }}>
        {saved.concepts.map(entry => <option key={entry.id} value={entry.id}>{entry.meaning}</option>)}
      </select></label>
      <p>Concept ID <code>{concept.id}</code></p>
      {input("Concept meaning", meaningKey, concept.meaning)}
      {revisedMeaning !== concept.meaning && <ConceptualChangeReview
        label="Concept meaning" subject={concept.meaning} revision={project.revision}
        changes={[{ field: "Meaning", saved: concept.meaning, proposed: revisedMeaning }]}
        references={appearances.flatMap(entry => {
          const owner = project.scenes.find(candidate => candidate.id === entry.scene_id);
          const node = owner?.nodes.find(candidate => candidate.id === entry.node_id);
          return owner && node ? [{ id: entry.id, label: "Appearance · " + owner.name + " · " + node.name }] : [];
        })} />}
      <button type="button" disabled={blocked || !validText(revisedMeaning, 1024) || revisedMeaning === concept.meaning
        || appearances.some(entry => locked(entry.scene_id))} onClick={() => {
          save({ ...saved, concepts: saved.concepts.map(entry => entry.id === concept.id
            ? { ...entry, meaning: revisedMeaning } : entry) }, [meaningKey]);
        }}>Save concept meaning</button>
      {input("New representation label", newRepresentationKey)}
      <button type="button" disabled={blocked || !validText(newRepresentation, 256)} onClick={() => {
        const next = { id: crypto.randomUUID(), concept_id: concept.id, label: newRepresentation };
        save({ ...saved, representations: [...saved.representations, next] }, [newRepresentationKey]);
      }}>Add representation</button>
      {representations.length > 0 && <ul aria-label="Saved representations">
        {representations.map(entry => <li key={entry.id}>{entry.label}</li>)}
      </ul>}
      {appearances.length > 0 && <ul aria-label="Saved concept appearances">
        {appearances.map(entry => {
          const owner = project.scenes.find(candidate => candidate.id === entry.scene_id);
          return <li key={entry.id}>{owner?.name} · {representations.find(rep => rep.id === entry.representation_id)?.label}
            {" · "}{owner?.nodes.find(node => node.id === entry.node_id)?.name}</li>;
        })}
      </ul>}
      {scene && representations.length > 0 && <fieldset>
        <legend>Scene appearance</legend>
        <label>Appearance scene<select aria-label="Appearance scene" value={scene.id} onChange={event => {
          setScene(event.target.value);
          setAppearance("");
        }}>
          {project.scenes.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select></label>
        <label>Saved appearance<select aria-label="Saved appearance" value={appearance?.id ?? ""}
          onChange={event => setAppearance(event.target.value)}>
          <option value="">New appearance</option>
          {sceneAppearances.map(entry => <option key={entry.id} value={entry.id}>
            {scene.nodes.find(node => node.id === entry.node_id)?.name ?? entry.id}
          </option>)}
        </select></label>
        <label>Appearance representation<select aria-label="Appearance representation" value={representationId}
          onChange={event => authored(representationKey, event.target.value)}>
          <option value="">Choose a representation</option>
          {representations.map(entry => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
        </select></label>
        {conflict(representationKey)}
        <label>Appearance Canvas object<select aria-label="Appearance Canvas object" value={nodeId}
          onChange={event => authored(nodeKey, event.target.value)}>
          <option value="">Choose a Canvas object</option>
          {availableNodes.map(node => <option key={node.id} value={node.id}>{node.name}</option>)}
        </select></label>
        {conflict(nodeKey)}
        {appearance && appearanceChanges.length > 0 && <ConceptualChangeReview
          label="Scene appearance" subject={scene.name + " · " + concept.meaning} revision={project.revision}
          changes={appearanceChanges} references={[{
            id: appearance.id, label: "Scene appearance · " + appearance.id,
          }]} />}
        {availableNodes.length === 0 && <p>Add a Canvas object to this scene before linking an appearance.</p>}
        {locked(scene.id) && <p>This scene has a content lock.</p>}
        <button type="button" disabled={blocked || !canSaveAppearance} onClick={saveAppearance}>
          {appearance ? "Save appearance representation" : "Add scene appearance"}
        </button>
        {appearance && <button type="button" disabled={blocked || locked(scene.id)} onClick={() => {
          save({ ...saved, appearances: saved.appearances.filter(entry => entry.id !== appearance.id) }, [representationKey, nodeKey]);
        }}>Remove scene appearance</button>}
      </fieldset>}
    </>}
  </fieldset>;
}
