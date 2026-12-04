import { useMemo, useRef, useState } from "react";
import { sameValue } from "./creativeProduction";
import { previewCreativePatch } from "./api";
import { canvasLayoutObjects, layoutTemplates, previewCanvasLayout, visualRoundSummary } from "./canvasLayout";
import SceneCompositionStudy from "./SceneCompositionStudy";
import { inheritedTextInk } from "./canvasInheritedInk";
import { seconds } from "./types";
import type { CanvasLayout, CanvasLayoutTemplate, Change, Project, Proposal, ProposalSet, Scene } from "./types";

const emptyRoles: CanvasLayout["node_ids"] = ["", "", ""];
const templates = Object.keys(layoutTemplates) as CanvasLayoutTemplate[];

export function VisualProposalPreview({ project, scene, layout, title }: {
  project: Project; scene: Scene; layout: CanvasLayout; title: string;
}) {
  const prepared = useMemo(() => {
    try { return { nodes: previewCanvasLayout(scene, layout), issue: null }; }
    catch (error) { return { nodes: [], issue: error instanceof Error ? error.message : String(error) }; }
  }, [scene, layout]);
  const beat = scene.beats.find(item => item.id === layout.beat_id);
  if (prepared.issue || !beat) return <p role="status">{prepared.issue ?? "Saved beat unavailable."}</p>;
  const changedObjects = prepared.nodes.filter((node, index) => !sameValue(node, scene.nodes[index])).length;
  const palette = project.visual_language.palette;
  const background = palette.find(token => ["surface", "background"].includes(token.name.toLowerCase()))?.value ?? "#0F1216";
  return <figure>
    <figcaption>Source composition at the opening of {beat.label}</figcaption>
    <SceneCompositionStudy scene={scene} nodes={prepared.nodes} time={seconds(beat.start)} exactTime={beat.start}
      cameraReframes={project.production_design?.camera_reframes} frameRate={project.deliverables[0]?.frame_rate}
      background={background} ink={inheritedTextInk(palette)} label={title + " source composition"} />
    <dl>
      <div><dt>Beat objective</dt><dd>{beat.objective}</dd></div>
      <div><dt>Review risk</dt><dd>{layoutTemplates[layout.template].reviewRisk}</dd></div>
      <div><dt>Authoring scope</dt><dd>Motion Canvas · {layout.node_ids.length} retained objects · static composition</dd></div>
      <div><dt>Estimated work</dt><dd>{changedObjects} existing object transform changes. Finishing time is unmeasured.</dd></div>
    </dl>
  </figure>;
}

type Round = { revision: number; beatId: string; nodeIds: CanvasLayout["node_ids"]; limit: 2 | 3 };

export default function LocalCanvasExploration({ project, scene, offer, onSaved }: {
  project: Project; scene: Scene; offer: (change: Change) => Promise<Project>; onSaved: (setId: string) => void;
}) {
  const [round, setRound] = useState<Round | null>(null);
  const [status, setStatus] = useState<{ message: string; error: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const nodes = useMemo(() => canvasLayoutObjects(scene), [scene]);
  const canPrepare = scene.renderer === "motion-canvas" && scene.beats.length > 0 && nodes.length >= 3;
  const beat = scene.beats.find(item => item.id === round?.beatId);
  const ready = canPrepare && round?.revision === project.revision && !!beat && new Set(round.nodeIds).size === 3
    && round.nodeIds.every(id => nodes.some(node => node.id === id));

  async function generate() {
    if (!round || !ready || !beat || inFlight.current) return;
    inFlight.current = true;
    setRound(null);
    setSaving(true);
    setStatus(null);
    try {
      const proposals: Proposal[] = [];
      let inspected = 0;
      for (const template of templates) {
        if (proposals.length === round.limit) break;
        inspected++;
        const layout = { scene_id: scene.id, beat_id: beat.id, node_ids: round.nodeIds, template };
        const projected = previewCanvasLayout(scene, layout);
        if (sameValue(projected, scene.nodes)) continue;
        const strategy = layoutTemplates[template];
        const rationale = strategy.rationale + " Decisive beat: " + beat.label + ".";
        await previewCreativePatch(project, {
          scene_id: scene.id, base_revision: project.revision, rationale,
          edits: projected.filter(node => layout.node_ids.includes(node.id)).map(node => ({
            kind: "transform", node_id: node.id, transform: {
              x: node.x, y: node.y, width: node.width, height: node.height,
              rotation_deg: node.rotation_deg, opacity: node.opacity,
            },
          })),
        });
        proposals.push({
          id: crypto.randomUUID(), title: strategy.title,
          rationale,
          structure: round.nodeIds.map(id => nodes.find(node => node.id === id)!.name),
          edits: [{ kind: "canvas_layout", layout }],
        });
      }
      if (proposals.length < 2) throw new Error("Fewer than two different compositions fit this round.");
      const set: ProposalSet = {
        id: crypto.randomUUID(), base_revision: project.revision, scope: { kind: "scene", scene_id: scene.id },
        search_budget: { candidates: round.limit, model_calls: 0, max_tokens: 0 }, proposals, selected: null,
      };
      const saved = await offer({ type: "add_proposal_set", proposal_set: set });
      if (saved.id !== project.id || saved.generation !== project.generation || saved.active_branch !== project.active_branch
        || saved.revision !== project.revision + 1 || !sameValue(saved.proposal_sets.find(item => item.id === set.id), set))
        throw new Error("The saved visual proposals could not be confirmed.");
      onSaved(set.id);
      setStatus({ error: false, message: visualRoundSummary(round.limit, set.proposals.length, inspected) });
    } catch (reason) {
      setStatus({ error: true, message: reason instanceof Error ? reason.message : String(reason) });
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  if (!canPrepare && !round && !status) return null;
  return <section className="production-plan" aria-label="Local visual exploration">
    <h3>Explore visual composition</h3>
    {status && <p role={status.error ? "alert" : "status"}>{status.message}</p>}
    {saving ? <p role="status">Saving these compositions…</p> : round ? <>
      <p>Place three existing static objects in different compositions for the same saved beat.</p>
      <div className="production-plan-grid">
        <label className="production-field">Visual beat
          <select aria-label="Visual beat" value={round.beatId} onChange={event => setRound({ ...round, beatId: event.target.value })}>
            <option value="">Choose a saved beat</option>
            {scene.beats.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        {["Featured object", "Second object", "Supporting object"].map((label, index) => <label key={label} className="production-field">
          {label}
          <select aria-label={label} value={round.nodeIds[index]} onChange={event => {
            const nodeIds = [...round.nodeIds] as CanvasLayout["node_ids"];
            nodeIds[index] = event.target.value;
            setRound({ ...round, nodeIds });
          }}>
            <option value="">Choose an original object</option>
            {nodes.map(node => <option key={node.id} value={node.id}>{node.name}</option>)}
          </select>
        </label>)}
        <label className="production-field">Visual candidate limit
          <select aria-label="Visual candidate limit" value={round.limit}
            onChange={event => setRound({ ...round, limit: event.target.value === "2" ? 2 : 3 })}>
            <option value="2">2 candidates</option>
            <option value="3">3 candidates</option>
          </select>
        </label>
      </div>
      <p>This local round uses zero model calls and zero tokens.</p>
      {round.revision !== project.revision && <p role="status">The saved project changed. Prepare a round on its current revision.</p>}
      <div className="production-button-row">
        <button type="button" className="button compact" disabled={!ready} onClick={() => void generate()}>Generate and save visual alternatives</button>
        <button type="button" className="text-button" onClick={() => setRound(null)}>Cancel visual round</button>
      </div>
    </> : canPrepare && <button type="button" className="button compact" onClick={() => {
      setStatus(null);
      setRound({ revision: project.revision, beatId: "", nodeIds: emptyRoles, limit: 3 });
    }}>Prepare a visual round</button>}
  </section>;
}
