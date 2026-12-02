import {
  isReferenceAnalysisAsset, MAX_REFERENCE_ANALYSES,
  type ReferenceAnalysis, type ReferenceUseBasis,
} from "./creativeProduction";
import type { Project } from "./types";

export default function ReferenceAnalysisFields({
  project, analyses, onChange,
}: {
  project: Project;
  analyses: ReferenceAnalysis[];
  onChange: (analyses: ReferenceAnalysis[]) => void;
}) {
  const candidates = project.assets.filter(isReferenceAnalysisAsset);
  const available = candidates.filter(asset => !analyses.some(analysis => analysis.asset_id === asset.id));

  function addSource(assetId: string) {
    const asset = available.find(candidate => candidate.id === assetId);
    if (!asset || analyses.length >= MAX_REFERENCE_ANALYSES) return;
    const moving = asset.media_type.startsWith("video/");
    onChange([...analyses, {
      asset_id: asset.id, source_sha256: asset.content_sha256, permission_basis: null,
      permission_note: "", hierarchy: "", framing: "", transition: moving ? "" : null,
      rhythm: moving ? "" : null, constraint: "",
    }]);
  }

  function edit(assetId: string, patch: Partial<ReferenceAnalysis>) {
    onChange(analyses.map(analysis => analysis.asset_id === assetId ? { ...analysis, ...patch } : analysis));
  }

  return (
    <section aria-label="Reference analysis" className="production-shot-list">
      <h3>Reference analysis</h3>
      <p>Record observations from sources you can use, then state how they inform your own design.
        Claim evidence and usage rights require their own review.</p>
      <label className="production-field">
        <span>Add reference source</span>
        <select value="" disabled={!available.length || analyses.length >= MAX_REFERENCE_ANALYSES}
          onChange={event => addSource(event.target.value)}>
          <option value="">Choose an imported image or video</option>
          {available.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
        </select>
      </label>
      {analyses.map(analysis => {
        const asset = candidates.find(candidate => candidate.id === analysis.asset_id
          && candidate.content_sha256 === analysis.source_sha256);
        const name = asset?.name ?? "Original reference source is unavailable";
        const fields = [
          ["hierarchy", "Hierarchy"],
          ["framing", "Framing"],
          ...(asset?.media_type.startsWith("video/") ? [
            ["transition", "Transitions"], ["rhythm", "Rhythm"],
          ] as const : []),
          ["constraint", "Constraint for the original design"],
        ] as const;
        return (
          <fieldset key={analysis.asset_id} className="production-shot">
            <legend>{name}</legend>
            <code title={analysis.source_sha256}>{analysis.source_sha256.slice(0, 16)}…</code>
            {!asset && <p role="alert">Remove this annotation and choose the exact source again before saving.</p>}
            {asset && (
              <>
                <label className="production-field">
                  <span>Reference use basis</span>
                  <select value={analysis.permission_basis ?? ""} onChange={event => edit(analysis.asset_id, {
                    permission_basis: (event.target.value || null) as ReferenceUseBasis | null,
                  })}>
                    <option value="">Choose a basis</option>
                    <option value="owner_original">I own this source</option>
                    <option value="permission_confirmed">I have permission to use this source</option>
                  </select>
                </label>
                <label className="production-field">
                  <span>Reference permission note</span>
                  <textarea rows={2} value={analysis.permission_note}
                    onChange={event => edit(analysis.asset_id, { permission_note: event.target.value })} />
                </label>
                {fields.map(([key, label]) => (
                  <label key={key} className="production-field">
                    <span>{label}</span>
                    <textarea rows={2} value={analysis[key] ?? ""}
                      onChange={event => edit(analysis.asset_id, { [key]: event.target.value })} />
                  </label>
                ))}
                {asset.media_type.startsWith("image/") && <p>Transition and rhythm are unobserved for this still.</p>}
              </>
            )}
            <button type="button" className="secondary-button"
              aria-label={"Remove reference analysis for " + name}
              onClick={() => onChange(analyses.filter(item => item.asset_id !== analysis.asset_id))}>
              Remove analysis
            </button>
          </fieldset>
        );
      })}
    </section>
  );
}
