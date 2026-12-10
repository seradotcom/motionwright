import { useId, useLayoutEffect, useRef, useState, type Ref } from "react";
import { ChevronRight, RefreshCw } from "./studioIcons";
import BlenderExecutionPanel from "./BlenderExecutionPanel";
import {
  readBlenderSource, readBlenderAttempt,
  type BlenderRecipe, type BlenderAttemptSummary, type BlenderLineage,
  type BlenderSourceSnapshot, type BlenderAttemptProjection,
} from "./blenderSourceApi";
import type { Project } from "./types";
import { Button } from "./ui";

interface Props { project: Project; sceneId: string; capsuleId: string; busy: boolean;
  refreshProject?: () => Promise<Project>; executionBlocked?: boolean; }
const states = {
  completed: "Completed in the original journal",
  failed_known: "Original attempt failed with a known outcome",
  outcome_unknown: "Original attempt outcome unknown",
};
const unavailable: Record<string, string> = {
  original_attempt_has_no_completed_lineage: "This original attempt has no completed source lineage.",
  current_source_cas_or_lineage_unavailable: "The current source bytes or their lineage could not be verified.",
  original_attempt_generation_changed: "The recorded attempt belongs to an earlier project generation.",
  current_source_binding_changed: "The current capsule references a different source.",
};

function Recipe({ value }: { value: BlenderRecipe }) {
  return <section className="blender-source-evidence" aria-label="Saved Blender recipe">
    <h5>Saved product scene</h5>
    <dl className="blender-source-facts">
      <div><dt>Scene</dt><dd>{value.namespace}</dd></div>
      <div><dt>Annotation</dt><dd className="blender-annotation">{value.annotation}</dd></div>
    </dl>
    <details className="source-relink-identity">
      <summary><ChevronRight size={16} aria-hidden="true"/> Recipe settings</summary>
      <dl className="blender-source-facts">
        <div><dt>Coating</dt><dd>{value.coating}</dd></div>
        <div><dt>Roughness</dt><dd>{value.roughness}</dd></div>
        <div><dt>Metallic</dt><dd>{value.metallic}</dd></div>
        <div><dt>Samples</dt><dd>{value.samples}</dd></div>
        <div><dt>Camera curve</dt><dd>{value.camera_curve === "linear" ? "Linear" : "Bezier auto clamped"}</dd></div>
        {value.camera_motion && <>
          <div><dt>Native camera path</dt><dd>Linear</dd></div>
          <div><dt>Camera arc</dt><dd>{value.camera_motion.arc_degrees == null ? "Legacy" : value.camera_motion.arc_degrees + "°"}</dd></div>
          <div><dt>Camera dolly</dt><dd>{value.camera_motion.dolly_percent == null ? "Legacy" : value.camera_motion.dolly_percent + "%"}</dd></div>
        </>}
      </dl>
    </details>
  </section>;
}

function Attempt({ value, headingRef }: { value: BlenderAttemptSummary; headingRef?: Ref<HTMLHeadingElement> }) {
  return <section className="blender-source-evidence" aria-label="Original Blender attempt status">
    <h5 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>{states[value.state]}</h5>
    {value.state === "outcome_unknown" && <p>Reconcile this original attempt with its owner before starting another operation.</p>}
    <dl className="blender-source-facts">
      <div><dt>Request ID</dt><dd><code>{value.original_request_id}</code></dd></div>
      <div><dt>Source revision</dt><dd>r{value.expected_before.revision}</dd></div>
      {value.error_code && <div><dt>Recorded failure</dt><dd>{value.error_code}</dd></div>}
    </dl>
  </section>;
}

function Lineage({ project, value }: { project: Project; value: BlenderLineage }) {
  const name = (id: string) => project.assets.find(asset => asset.id === id)?.name ?? "Historical source asset";
  return <section className="blender-source-evidence" aria-label="Original Blender source versions">
    <h5>Preserved source versions</h5>
    <dl className="blender-source-facts">
      <div><dt>Original file</dt><dd>{name(value.original.asset_id)}</dd><dd>{value.original.bytes} bytes</dd></div>
      <div><dt>Edited file</dt><dd>{name(value.edited.asset_id)}</dd><dd>{value.edited.bytes} bytes</dd></div>
      <div><dt>Original annotation</dt><dd className="blender-annotation">{value.annotation.before}</dd></div>
      <div><dt>Edited annotation</dt><dd className="blender-annotation">{value.annotation.after}</dd></div>
    </dl>
    <details className="source-relink-identity">
      <summary><ChevronRight size={16} aria-hidden="true"/> Source digests</summary>
      <dl className="blender-source-facts">
        <div className="blender-source-digest"><dt>Original SHA-256</dt><dd><code>{value.original.sha256}</code></dd></div>
        <div className="blender-source-digest"><dt>Edited SHA-256</dt><dd><code>{value.edited.sha256}</code></dd></div>
      </dl>
    </details>
  </section>;
}

/** Mount with the complete saved source key. A late reply cannot replace a new selection. */
export default function BlenderSourceInspector({ project, sceneId, capsuleId, busy, refreshProject, executionBlocked = false }: Props) {
  const id = useId();
  const active = useRef(false), epoch = useRef(0);
  const readLauncher = useRef<HTMLButtonElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const readError = useRef<HTMLParagraphElement>(null);
  const [reading, setReading] = useState<"source" | "attempt" | null>(null);
  const [source, setSource] = useState<BlenderSourceSnapshot | null>(null);
  const [observation, setObservation] = useState<BlenderAttemptProjection | null>(null);
  const [requestId, setRequestId] = useState(""), [receiptId, setReceiptId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const desktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  const pending = busy || reading !== null;
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; epoch.current++; };
  }, []);

  useLayoutEffect(() => {
    if (reading) return;
    const launcher = readLauncher.current;
    readLauncher.current = null;
    if (launcher && document.activeElement === launcher) {
      (error ? readError.current : resultHeading.current)?.focus();
    }
  }, [reading, error]);

  const inspect = async (kind: "source" | "attempt", launcher: HTMLButtonElement) => {
    if (!desktop || pending || !active.current) return;
    readLauncher.current = launcher;
    const turn = ++epoch.current;
    const current = () => active.current && epoch.current === turn;
    setReading(kind); setError(null);
    setSource(null); setObservation(null);
    try {
      if (kind === "source") {
        const result = await readBlenderSource(project, sceneId, capsuleId);
        if (!current()) return;
        setSource(result);
        const original = result.attempt?.original_request_id;
        if (original) setRequestId(previous => previous || original);
      } else {
        const result = await readBlenderAttempt(project, sceneId, capsuleId, requestId.trim(), receiptId.trim() || null);
        if (!current()) return;
        setObservation(result);
      }
    } catch (reason) {
      if (current()) setError(reason instanceof Error ? reason.message : "The saved Blender read could not be completed.");
    } finally {
      if (current()) setReading(null);
    }
  };

  const sourceFile = source && project.assets.find(asset => asset.id === source.current_source.asset_id)?.name;
  return <section className="production-shot blender-source-inspector" aria-label="Saved Blender source inspector">
    <div className="production-section-title"><RefreshCw size={18} aria-hidden="true"/><div>
      <h4>Saved Blender source</h4>
    </div></div>
    {!desktop && <p className="production-help">Open this project in Desktop to inspect its saved Blender source.</p>}
    <Button className="button" disabled={!desktop || busy || reading === "attempt"}
      aria-busy={reading === "source"} aria-disabled={reading === "source"}
      onClick={event => void inspect("source", event.currentTarget)}>Read saved Blender source</Button>
    {reading && <p role="status">Reading {reading === "source" ? "saved Blender source" : "original Blender attempt"}…</p>}
    {error && <p ref={readError} tabIndex={-1} role="alert" className="production-error">{error}</p>}
    {source && <section className="blender-source-result" aria-label="Verified saved Blender source">
      <header className="blender-source-evidence">
        <h5 tabIndex={-1} ref={resultHeading}>{sourceFile ?? "Saved Blender source"}</h5>
        <p>Source bytes verified</p>
        <details className="source-relink-identity">
          <summary><ChevronRight size={16} aria-hidden="true"/> File identity</summary>
          <dl className="blender-source-facts">
            <div><dt>Source type</dt><dd>{source.source_kind === "authored_recipe" ? "Authored recipe" : "Edited Blender source"}</dd></div>
            <div className="blender-source-digest"><dt>SHA-256</dt><dd><code>{source.current_source.sha256}</code></dd></div>
          </dl>
        </details>
      </header>
      <Recipe value={source.effective_recipe}/>
      {source.attempt ? <Attempt value={source.attempt}/> :
        <p className="production-help">No original attempt saved.</p>}
      {source.lineage && <Lineage project={project} value={source.lineage}/>}
      {refreshProject && <BlenderExecutionPanel mode="cycle" project={project} sceneId={sceneId}
        source={source} busy={pending || executionBlocked} refreshProject={refreshProject}/>}
    </section>}
    <fieldset disabled={!desktop || busy || reading === "source"} className="production-notice" aria-label="Read an original Blender attempt">
      <legend>Original attempt</legend>
      <label className="production-field" htmlFor={id + "-request"}><span>Original request ID</span>
        <input id={id + "-request"} value={requestId} maxLength={48} autoComplete="off" spellCheck={false} disabled={reading === "attempt"}
          onChange={event => { setRequestId(event.target.value); setObservation(null); }}/></label>
      <label className="production-field" htmlFor={id + "-receipt"}><span>Receipt ID (optional)</span>
        <input id={id + "-receipt"} value={receiptId} maxLength={36} autoComplete="off" spellCheck={false} disabled={reading === "attempt"}
          onChange={event => { setReceiptId(event.target.value); setObservation(null); }}/></label>
      <Button className="button" disabled={!/^[A-Za-z0-9_-]{1,48}$/.test(requestId.trim())}
        aria-busy={reading === "attempt"} aria-disabled={reading === "attempt"}
        onClick={event => void inspect("attempt", event.currentTarget)}>Read original Blender attempt</Button>
    </fieldset>
    {observation && <section className="blender-source-result" aria-label="Observed original Blender attempt">
      <Attempt value={observation.attempt} headingRef={resultHeading}/>
      {observation.source_cas_verified && observation.effective_recipe ? <>
        <p className="production-help">The current capsule retains the verified source from this completed attempt.</p>
        <Recipe value={observation.effective_recipe}/>
      </> : <p className="production-help">{unavailable[observation.source_unavailable_reason ?? ""] ?? "No current source verification was returned."}</p>}
      {observation.lineage && <Lineage project={project} value={observation.lineage}/>}
    </section>}
  </section>;
}
