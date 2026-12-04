import { provenanceExplanation, type CanonicalProvenance } from "./canonicalProvenance";

export default function GraphProvenanceEvidence({ graph }: { graph: CanonicalProvenance }) {
  return <>
    <p>Graph snapshot {graph.view.snapshot} · {graph.view.asset.asset.label}
      {graph.view.asset.latest_revision && <> · {graph.view.asset.latest_revision}</>}</p>
    {graph.inputs.length > 0 && <ul aria-label="Recorded source revisions">
      {graph.inputs.map((input, index) => <li key={input.asset + ":" + index}>
        <strong>{input.label}</strong> · Used {input.used_revision}
        {input.observed_revision && <> · Observed {input.observed_revision}</>}
        {input.requires_reconcile && <> · Source observation required</>}
      </li>)}
    </ul>}
    {graph.view.reasons.length > 0 && <ul aria-label="Graph reasons">
      {graph.view.reasons.map((reason, index) => <li key={reason.kind + ":" + index}>
        {provenanceExplanation(reason, graph.inputs.find(input => input.asset === reason.asset))}
      </li>)}
    </ul>}
    {!!graph.dependency_causes?.paths.length && <section aria-label="Dependency causes">
      {graph.dependency_causes.paths.map((path, index) => <div key={index}>
        <ol aria-label={"Dependency path " + (index + 1)}>
          {path.inputs.map(input => <li key={input.asset}>
            <strong>{input.label}</strong> · Used {input.used_revision}
            {input.observed_revision && <> · Observed {input.observed_revision}</>}
          </li>)}
        </ol>
        <p>{provenanceExplanation(path.reason, path.inputs.find(input => input.asset === path.reason.asset))}</p>
      </div>)}
    </section>}
    {(graph.view.unknown_frontier || graph.dependency_causes?.incomplete)
      && <p>Some dependency evidence is unavailable within this scope.</p>}
    {graph.view.truncated && <p>The result reached the derivative limit.</p>}
  </>;
}
