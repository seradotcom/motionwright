import { useEffect, useRef, useState } from "react";
import {
  discardCodeExperiment, prepareCodeExperiment, runCodeExperiment,
  type CodeExperimentPlan, type CodeExperimentReport,
} from "./codeExperimentApi";
import type { Project, Scene } from "./types";

type Props = { project: Project; scene: Scene; busy: boolean };

const coverage = "Selected saved scene counts";
const discard = (plan: CodeExperimentPlan) => void discardCodeExperiment(plan).catch(() => {});

export default function CodeExperimentWorkbench({ project, scene, busy }: Props) {
  const [method, setMethod] = useState("");
  const [version, setVersion] = useState("1");
  const [units, setUnits] = useState("");
  const [limitations, setLimitations] = useState("");
  const [wat, setWat] = useState("");
  const [plan, setPlan] = useState<CodeExperimentPlan | null>(null);
  const [report, setReport] = useState<CodeExperimentReport | null>(null);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");
  const retained = useRef<CodeExperimentPlan | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (retained.current) discard(retained.current);
      retained.current = null;
    };
  }, []);

  function retirePlan() {
    if (retained.current) discard(retained.current);
    retained.current = null;
    setPlan(null);
    setReport(null);
    setMessage("");
  }

  const declaredVersion = Number(version);
  const limits = limitations.split("\n").map(line => line.trim()).filter(Boolean);
  const canPrepare = method.trim() && units.trim() && wat.trim() && limits.length > 0 &&
    limits.length <= 8 && limits.every(line => line.length <= 300) &&
    Number.isSafeInteger(declaredVersion) && declaredVersion > 0 && declaredVersion <= 0xffffffff;

  async function prepare() {
    retirePlan();
    setWorking(true);
    try {
      const prepared = await prepareCodeExperiment({
        project_id: project.id,
        expected: { resource: "project:" + project.id, generation: project.generation, revision: project.revision },
        scene_ids: [scene.id],
        source: { method: method.trim(), version: declaredVersion, units: units.trim(), coverage, limitations: limits, wat },
      });
      if (!mounted.current) {
        discard(prepared);
        return;
      }
      retained.current = prepared;
      setPlan(prepared);
    } catch (error) {
      if (mounted.current) setMessage(String(error));
    } finally {
      if (mounted.current) setWorking(false);
    }
  }

  async function run() {
    const prepared = retained.current;
    if (!prepared) return;
    retained.current = null;
    setPlan(null);
    setWorking(true);
    setMessage("");
    try {
      const observed = await runCodeExperiment(prepared);
      if (mounted.current) {
        setReport(observed);
        if (!observed) setMessage("Experiment cancelled.");
      }
    } catch (error) {
      if (mounted.current) setMessage(String(error));
    } finally {
      if (mounted.current) setWorking(false);
    }
  }

  return <section className="production-evidence-note" aria-label="Saved-scene code experiment">
    <h3>Saved-scene code experiment</h3>
    <p>Measure {scene.name} at revision {project.revision}. Export a Wasm function named <code>measure</code> that takes three
      <code> i64</code> values for node, visible node and keyframe counts, and returns one <code>i64</code>.</p>
    <fieldset disabled={busy || working}>
      <label className="production-field">Experiment method
        <input value={method} maxLength={100} onChange={event => { retirePlan(); setMethod(event.target.value); }} />
      </label>
      <label className="production-field">Experiment version
        <input type="number" min="1" step="1" value={version} onChange={event => { retirePlan(); setVersion(event.target.value); }} />
      </label>
      <label className="production-field">Experiment units
        <input value={units} maxLength={40} onChange={event => { retirePlan(); setUnits(event.target.value); }} />
      </label>
      <label className="production-field">Experiment limitations
        <textarea rows={2} value={limitations} maxLength={2407} onChange={event => { retirePlan(); setLimitations(event.target.value); }} />
      </label>
      <label className="production-field">WebAssembly text
        <textarea rows={6} spellCheck={false} value={wat} maxLength={16384} onChange={event => { retirePlan(); setWat(event.target.value); }} />
      </label>
      <button type="button" className="secondary-button" disabled={!canPrepare} onClick={() => void prepare()}>
        Inspect code experiment
      </button>
      {plan && <dl>
        <dt>Exact source SHA-256</dt><dd><code>{plan.source_sha256}</code></dd>
        <dt>Coverage</dt><dd>{plan.coverage}</dd>
        <dt>Permissions</dt><dd>Read the selected scene counts</dd>
        <dt>Limits</dt><dd>{plan.memory_bytes} bytes of memory and {plan.fuel_per_fixture} fuel per scene</dd>
      </dl>}
      <button type="button" className="primary-button" disabled={!plan} onClick={() => void run()}>
        Request experiment run
      </button>
    </fieldset>
    {message && <p role="status">{message}</p>}
    {report && <section aria-label="Code experiment result">
      <p>Experiment only. Installation and gate admission are pending.</p>
      <p>Source SHA-256 <code>{report.descriptor.source_sha256}</code></p>
      <ul>{report.observations.map(observation => <li key={observation.scene_id}>
        {scene.name} · {observation.stopped ? "Stopped or exceeded its execution limits" :
          observation.value + " " + report.descriptor.units} · {observation.fuel_used} fuel used
      </li>)}</ul>
    </section>}
  </section>;
}
