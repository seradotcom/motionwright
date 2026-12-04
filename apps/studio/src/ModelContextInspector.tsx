import { Eye, ShieldCheck } from "lucide-react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { modelRequestPreflight } from "./api";
import { savedSceneModelSubjects } from "./modelPreflight";
import type {
  DataClass,
  ModelProviderKind,
  ModelRequestPreflight,
  Project,
  Scene,
} from "./types";

const classLabels: Record<DataClass, string> = {
  metadata: "Metadata",
  text: "Text",
  frame: "Frame / image source",
  audio: "Audio source",
  source_code: "Source code",
};

export default function ModelContextInspector({
  project,
  scene,
}: {
  project: Project;
  scene: Scene;
}) {
  const [providerKind, setProviderKind] = useState<ModelProviderKind>("external_agent");
  const [provider, setProvider] = useState("external-agent");
  const [model, setModel] = useState("client-selected");
  const [resourceRef, setResourceRef] = useState("scene:" + scene.id);
  const [classes, setClasses] = useState<DataClass[]>(["metadata", "text"]);
  const [plan, setPlan] = useState<ModelRequestPreflight | null>(null);
  const [preflightError, setPreflightError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);

  const requestAttempt = useRef(0);
  const invalidateInspection = useCallback(() => {
    requestAttempt.current += 1;
    setPlan(null);
    setPreflightError(null);
    setReading(false);
  }, []);

  const contextOwner = JSON.stringify([project.id, project.generation, project.active_branch, scene.id]);
  const previousOwner = useRef(contextOwner);
  const sceneResource = "scene:" + scene.id;
  const resourceOptions = useMemo(() => [
    { value: sceneResource, label: "Scene · " + scene.name },
    ...Array.from(savedSceneModelSubjects(project)).flatMap(([value, subject]) => {
      if (subject?.sceneId !== scene.id) return [];
      return [{ value, label: subject.kind === "object" ? "Canvas object · " + subject.node.name : "Scene beat · " + subject.beat.label }];
    }),
    { value: "project:" + project.id, label: "Project · brief + narrative" },
    ...project.assets.map((asset) => ({
      value: "asset:" + asset.id,
      label: "Asset · " + asset.name + " · " + asset.media_type,
    })),
    ...project.audio.voice_tracks.map((track) => ({
      value: "voice-track:" + track.id,
      label: "Voice · " + track.label,
    })),
    ...project.audio.transcript.map((segment, index) => ({
      value: "transcript:" + segment.id,
      label: "Transcript · " + (segment.speaker ?? "segment " + (index + 1)),
    })),
  ], [project, scene.id, scene.name, sceneResource]);
  const resourceAvailable = resourceOptions.some(option => option.value === resourceRef);

  useLayoutEffect(() => {
    invalidateInspection();
    const sameOwner = previousOwner.current === contextOwner;
    previousOwner.current = contextOwner;
    // A new revision revokes the previous plan. If its selected object was
    // removed, leave the scope unset until the author chooses a new resource.
    setResourceRef(current => sameOwner
      ? (resourceOptions.some(option => option.value === current) ? current : "")
      : sceneResource);
    return () => {
      requestAttempt.current += 1;
    };
  }, [contextOwner, project.revision, resourceOptions, sceneResource, invalidateInspection]);

  const toggleClass = (dataClass: DataClass) => {
    invalidateInspection();
    setClasses((current) =>
      current.includes(dataClass)
        ? current.filter((candidate) => candidate !== dataClass)
        : [...current, dataClass],
    );
  };

  const inspect = async () => {
    if (!resourceAvailable || !classes.length) return;
    const attempt = ++requestAttempt.current;
    const ownsInspection = () => requestAttempt.current === attempt;
    const expectedProject = {
      id: project.id, generation: project.generation, revision: project.revision,
    };
    setReading(true);
    setPreflightError(null);
    setPlan(null);
    try {
      const next = await modelRequestPreflight(project, {
        provider_kind: providerKind,
        provider: provider.trim() || "external-agent",
        model: model.trim() || "client-selected",
        resource_refs: [resourceRef],
        data_classes: classes,
        budget: {
          max_calls: 1,
          max_tokens: 8_000,
          max_cost_microunits: providerKind === "remote" ? 100_000 : null,
        },
      });
      if (!ownsInspection()) return;
      if (next.project_id !== expectedProject.id
        || next.generation !== expectedProject.generation
        || next.base_revision !== expectedProject.revision) {
        throw new Error(
          "The preflight belongs to a different project snapshot. Refresh the project and inspect again.",
        );
      }
      setPlan(next);
    } catch (reason) {
      if (ownsInspection()) {
        setPreflightError(reason instanceof Error ? reason.message : String(reason));
      }
    } finally {
      if (ownsInspection()) setReading(false);
    }
  };

  return (
    <section className="model-context-panel" aria-label="Model request boundary">
      <header>
        <div>
          <h3>Model context boundary</h3>
          <p>
            Inspect the exact local scope before any provider transport. This action never
            dispatches network data.
          </p>
        </div>
        <span className="model-network-state">NETWORK OFF</span>
      </header>

      <div className="model-context-controls">
        <label>
          <span>Mode</span>
          <select
            aria-label="Model provider mode"
            value={providerKind}
            onChange={(event) => {
              invalidateInspection();
              setProviderKind(event.target.value as ModelProviderKind);
            }}
          >
            <option value="manual">Manual</option>
            <option value="external_agent">External agent</option>
            <option value="local">Local provider</option>
            <option value="remote">Authorized remote</option>
          </select>
        </label>
        <label>
          <span>Provider</span>
          <input
            aria-label="Model provider"
            value={provider}
            onChange={(event) => {
              invalidateInspection();
              setProvider(event.target.value);
            }}
          />
        </label>
        <label>
          <span>Model</span>
          <input
            aria-label="Model identifier"
            value={model}
            onChange={(event) => {
              invalidateInspection();
              setModel(event.target.value);
            }}
          />
        </label>
        <label className="model-resource-field">
          <span>Exact resource</span>
          <select
            aria-label="Model context resource"
            value={resourceRef}
            onChange={(event) => {
              invalidateInspection();
              setResourceRef(event.target.value);
            }}
          >
            <option value="">Choose a saved resource</option>
            {resourceOptions.map((option) => (
              <option value={option.value} key={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="model-data-classes" aria-label="Outbound data classes">
        {(Object.keys(classLabels) as DataClass[]).map((dataClass) => (
          <label key={dataClass}>
            <input
              type="checkbox"
              checked={classes.includes(dataClass)}
              onChange={() => toggleClass(dataClass)}
            />
            <span>{classLabels[dataClass]}</span>
          </label>
        ))}
      </div>

      <div className="model-preflight-action">
        <div>
          <strong>One provider only.</strong>
          <span>
            No silent fallback. Source data requires its own explicit consent before a future
            remote dispatch.
          </span>
        </div>
        <button
          type="button"
          className="button compact"
          disabled={reading || !resourceAvailable || classes.length === 0}
          onClick={inspect}
        >
          <Eye size={13} />
          {reading ? "Inspecting…" : "Inspect request boundary"}
        </button>
      </div>

      {preflightError && (
        <div className="model-preflight-error" role="alert">
          {preflightError}
        </div>
      )}

      {plan && (
        <div className="model-preflight-result" role="region" aria-label="Model request preflight result">
          <div className="model-preflight-summary">
            <span>
              <strong>{plan.disclosures.length}</strong> disclosed row
              {plan.disclosures.length === 1 ? "" : "s"}
            </span>
            <span>
              <strong>{plan.estimated_total_bytes.toLocaleString()}</strong> estimated bytes
            </span>
            <span>
              <strong>r{plan.base_revision}</strong> exact base
            </span>
            <span
              className={
                plan.explicit_source_consent_required
                  ? "consent-required"
                  : "consent-not-required"
              }
            >
              {plan.explicit_source_consent_required
                ? "SOURCE CONSENT REQUIRED"
                : "NO SOURCE UPLOAD IMPLIED"}
            </span>
          </div>

          <p aria-label="Requested model budget">
            Budget · {plan.budget.max_calls} {plan.budget.max_calls === 1 ? "call" : "calls"} ·{" "}
            {plan.budget.max_tokens.toLocaleString()} tokens
            {plan.budget.max_cost_microunits !== null &&
              " · " + plan.budget.max_cost_microunits.toLocaleString() + " microunits"}
          </p>

          <div className="model-disclosure-list">
            {plan.disclosures.map((row) => (
              <div
                className="model-disclosure-row"
                key={row.resource_ref + ":" + row.data_class}
              >
                <ShieldCheck size={13} aria-hidden="true" />
                <div>
                  <strong>{row.label}</strong>
                  <span>
                    {classLabels[row.data_class]} · {row.estimated_bytes.toLocaleString()} bytes
                    {row.media_type ? " · " + row.media_type : ""}
                  </span>
                  {row.preview && (
                    <code>
                      {row.preview}
                      {row.preview_truncated ? "…" : ""}
                    </code>
                  )}
                </div>
                <span className="untrusted-data-label">UNTRUSTED DATA</span>
              </div>
            ))}
          </div>

          <footer>
            <span className="mono" title={plan.fingerprint_sha256}>
              plan {plan.fingerprint_sha256.slice(0, 12)}…
            </span>
            <span>fallback: {plan.fallback_provider ?? "none"}</span>
            <span>network dispatched: {plan.network_dispatched ? "yes" : "no"}</span>
          </footer>
        </div>
      )}
    </section>
  );
}
