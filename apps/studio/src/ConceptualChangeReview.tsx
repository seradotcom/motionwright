export interface ConceptualFieldChange {
  field: string;
  saved: string;
  proposed: string;
}

export interface ConceptualReference { id: string; label: string; }

export default function ConceptualChangeReview({ label, subject, revision, changes, references }: {
  label: string; subject: string; revision: number;
  changes: ConceptualFieldChange[]; references: ConceptualReference[];
}) {
  return <section className="production-notice" aria-label={label + " change review"}>
    <strong>{subject} · r{revision}</strong>
    <table aria-label="Proposed fields">
      <thead><tr><th scope="col">Field</th><th scope="col">Saved</th><th scope="col">Proposed</th></tr></thead>
      <tbody>{changes.map(change => <tr key={change.field}>
        <th scope="row">{change.field}</th>
        <td data-testid="concept-edit-saved" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{change.saved || "(empty)"}</td>
        <td data-testid="concept-edit-proposed" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{change.proposed || "(empty)"}</td>
      </tr>)}</tbody>
    </table>
    {references.length > 0 && <ul aria-label="Saved references">{references.map(reference =>
      <li key={reference.id}>{reference.label}</li>)}</ul>}
  </section>;
}
