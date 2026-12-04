import { useRef, useState } from "react";
import { preflightSceneReorderDissolves } from "./api";
import { applyGeneralSceneTiming } from "./sceneTimingAuthority";
import { sameValue } from "./creativeProduction";
import type { Change, Project, Proposal, ProposalSet, Scene } from "./types";

interface Round {
  revision: number;
  beatId: string;
  contextId: string;
  evidenceId: string;
  limit: 2 | 3;
}

function localStoryRound(project: Project, focus: Scene, round: Round) {
  if (round.revision !== project.revision) throw new Error("The project changed. Confirm a new round on the current revision.");
  const beat = focus.beats.find(item => item.id === round.beatId);
  const others = project.scenes.filter(item => item.id !== focus.id);
  const contextIndex = others.findIndex(item => item.id === round.contextId);
  const evidenceIndex = others.findIndex(item => item.id === round.evidenceId);
  if (!beat || contextIndex < 0 || evidenceIndex <= contextIndex)
    throw new Error("Choose a saved beat and two distinct scenes in context-then-evidence order.");
  const from = project.scenes.findIndex(item => item.id === focus.id);
  const context = others[contextIndex], evidence = others[evidenceIndex];
  const options = [
    { to: contextIndex, title: "Finding first", purpose: "Open with the decisive beat, then establish its context and demonstrate the evidence." },
    { to: evidenceIndex, title: "Context then finding", purpose: "Establish context before the decisive beat, then let the evidence answer the question it raises." },
    { to: evidenceIndex + 1, title: "Evidence then reveal", purpose: "Show context and evidence first, then use the decisive beat to explain what the evidence means." },
  ];
  const proposals: Proposal[] = [], exclusions: string[] = [];
  const subjects = new Set([focus.id, context.id, evidence.id]);
  for (const option of options) {
    if (proposals.length === round.limit) break;
    if (option.to === from) {
      exclusions.push(option.title + " already matches the saved order.");
      continue;
    }
    const change = { type: "move_scene", scene_id: focus.id, to_index: option.to } as const;
    const projected = { ...project };
    try {
      applyGeneralSceneTiming(projected, change);
      preflightSceneReorderDissolves(project, change);
    } catch (reason) {
      exclusions.push(option.title + ": " + (reason instanceof Error ? reason.message : String(reason)));
      continue;
    }
    proposals.push({
      id: crypto.randomUUID(),
      title: option.title,
      rationale: option.purpose + " Decisive beat: " + beat.label + ".",
      structure: projected.scenes.filter(scene => subjects.has(scene.id)).map(scene => scene.name),
      edits: [{ kind: "scene_order", scene_ids: projected.scenes.map(scene => scene.id) }],
    });
  }
  if (proposals.length < 2)
    throw new Error(["Fewer than two admissible orders fit this round.", ...exclusions].join(" "));
  const set: ProposalSet = {
    id: crypto.randomUUID(), base_revision: project.revision, scope: { kind: "project" },
    search_budget: { candidates: round.limit, model_calls: 0, max_tokens: 0 },
    proposals, selected: null,
    story_order_source: { scene_id: focus.id, beat_id: beat.id, context_scene_id: context.id, evidence_scene_id: evidence.id },
  };
  return { set, exclusions };
}

type Offer = (change: Extract<Change, { type: "add_proposal_set" }>) => Promise<Project>;

export default function LocalStoryExploration({ project, scene, offer, onSaved }: {
  project: Project; scene: Scene; offer: Offer; onSaved: (setId: string) => void;
}) {
  const [round, setRound] = useState<Round | null>(null);
  const [report, setReport] = useState<{ message: string; error: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const sources = project.scenes.filter(item => item.id !== scene.id);
  const canPrepare = scene.beats.length > 0 && sources.length >= 2;
  if (!canPrepare && !round && !report) return null;
  const stale = !!round && round.revision !== project.revision;
  const contextIndex = sources.findIndex(item => item.id === round?.contextId);
  const evidenceIndex = sources.findIndex(item => item.id === round?.evidenceId);
  const ordered = contextIndex >= 0 && evidenceIndex > contextIndex;
  const ready = !!round && !stale && ordered && scene.beats.some(item => item.id === round.beatId);
  const start = () => {
    setReport(null);
    setRound({ revision: project.revision, beatId: "", contextId: "", evidenceId: "", limit: 3 });
  };

  async function generate() {
    if (!round || !ready || inFlight.current) return;
    inFlight.current = true;
    setRound(null);
    setReport(null);
    setSaving(true);
    let planned = false;
    try {
      const { set, exclusions } = localStoryRound(project, scene, round);
      planned = true;
      const saved = await offer({ type: "add_proposal_set", proposal_set: set });
      const observed = saved.proposal_sets.find(item => item.id === set.id);
      if (saved.id !== project.id || saved.generation !== project.generation || saved.active_branch !== project.active_branch
        || saved.revision !== project.revision + 1 || !sameValue(observed, set))
        throw new Error("The saved proposal set could not be confirmed.");
      onSaved(set.id);
      setReport({ error: false, message: [
        set.proposals.length + " of " + round.limit + " candidate slots used. This round is closed.",
        ...exclusions,
      ].join(" ") });
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      setReport({ error: true, message: planned ? message + " Check saved proposals before preparing another round." : message });
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return <section className="production-plan" aria-label="Local story exploration">
    <h3>Explore story order</h3>
    {report && <p role={report.error ? "alert" : "status"}>{report.message}</p>}
    {saving ? <p role="status">Saving this round…</p> : round ? <>
      <p>Choose the beat and two saved scenes. Each strategy moves the beat's whole scene and keeps the other scenes in their relative order.</p>
      <div className="production-plan-grid">
        <label className="production-field">Decisive beat
          <select aria-label="Decisive beat" value={round.beatId} onChange={event => setRound({ ...round, beatId: event.target.value })}>
            <option value="">Choose a saved beat</option>
            {scene.beats.map(beat => <option key={beat.id} value={beat.id}>{beat.label}</option>)}
          </select>
        </label>
        <label className="production-field">Context scene
          <select aria-label="Context scene" value={round.contextId} onChange={event => setRound({ ...round, contextId: event.target.value })}>
            <option value="">Choose a scene</option>
            {sources.map(source => <option key={source.id} value={source.id}>{source.name}</option>)}
          </select>
        </label>
        <label className="production-field">Evidence scene
          <select aria-label="Evidence scene" value={round.evidenceId} onChange={event => setRound({ ...round, evidenceId: event.target.value })}>
            <option value="">Choose a scene</option>
            {sources.map(source => <option key={source.id} value={source.id}>{source.name}</option>)}
          </select>
        </label>
        <label className="production-field">Candidate limit
          <select aria-label="Candidate limit" value={round.limit} onChange={event => setRound({ ...round, limit: event.target.value === "2" ? 2 : 3 })}>
            <option value="2">2 candidates</option>
            <option value="3">3 candidates</option>
          </select>
        </label>
      </div>
      <p>This local round uses zero model calls and zero tokens.</p>
      {stale && <p role="status">The saved project changed. Prepare a round on the current revision.</p>}
      {!stale && round.contextId && round.evidenceId && !ordered &&
        <p role="status">Choose two different scenes with context before evidence in the saved order.</p>}
      <div className="production-button-row">
        <button type="button" className="button compact" disabled={!ready} onClick={() => void generate()}>Generate and save one round</button>
        <button type="button" className="text-button" onClick={() => setRound(null)}>Cancel local round</button>
      </div>
    </> : canPrepare && <button type="button" className="button compact" onClick={start}>Prepare a local round</button>}
  </section>;
}
