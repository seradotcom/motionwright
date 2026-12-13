import { ArrowLeft } from "./studioIcons";
import { useEffect, useId, useLayoutEffect, useRef, useState, type Ref } from "react";
import type { Change, Claim, CreativeReview, Project } from "./types";
import { claimFields, claimRaw, claimScope } from "./claimSourceDraft";
import type { ClaimRaw, ClaimSourceChange } from "./claimSourceDraft";
import { useClaimSourceDraft } from "./useClaimSourceDraft";
import { useReviewDraft } from "./reviewDraft";
import { ReviewRecoveryStatus, ReviewResolution } from "./ReviewWorkspace";
import "./claim-source-editor.css";
import { Button, DisclosureChevron, FileButton } from "./ui";

type Commit = (change: Change | ClaimSourceChange) => Promise<Project>;
export type ClaimReviewEntry = {
  claimId: string;
  note: CreativeReview;
  onReturn: () => void;
  onOpenSavedAsset?: (assetId: string) => void;
  restoreAssetId?: string;
};

function revealHeading(heading: HTMLElement | null | undefined) {
  heading?.focus({ preventScroll: true });
  heading?.scrollIntoView({ block: "center" });
}
const sourceNames: Record<ClaimRaw["sourceKind"], string> = {
  none: "No source", asset: "Project asset", url: "URL", project_revision: "Project revision", manual_note: "Manual note",
};
const sourceValue = (raw: ClaimRaw) => raw.sourceKind === "asset" ? raw.assetId
  : raw.sourceKind === "url" ? raw.url : raw.sourceKind === "project_revision" ? raw.projectRevision
    : raw.sourceKind === "manual_note" ? raw.note : "No source attached";
function Comparison({ title, raw }: { title: string; raw: ClaimRaw }) {
  return <section className="claim-comparison"><h4>{title}</h4><dl>
    <dt>Claim text</dt><dd>{raw.text || "(empty)"}</dd>
    <dt>Context</dt><dd>{raw.context || "(empty)"}</dd>
    <dt>{sourceNames[raw.sourceKind]}</dt><dd>{sourceValue(raw) || "(empty)"}</dd>
    <dt>Source version</dt><dd>{raw.pinEnabled ? raw.pin || "(empty value)" : "Not specified"}</dd>
  </dl></section>;
}
export default function ClaimSourceEditor({ project, commit, headingRef, reviewEntry }: {
  project: Project;
  commit: Commit;
  headingRef: Ref<HTMLHeadingElement>;
  reviewEntry?: ClaimReviewEntry;
}) {
  const owner = JSON.stringify([project.id, project.generation, project.active_branch]);
  const [selections, setSelections] = useState<Record<string, string>>(() => ({
    [owner]: reviewEntry?.claimId ?? project.brief.claims[0]?.id ?? "new",
  }));
  const workbench = useRef<HTMLElement>(null);
  const pendingEditorFocus = useRef<string | null>(null);
  const originNoteId = reviewEntry?.note.id;
  const restoreAssetId = reviewEntry?.restoreAssetId;
  useLayoutEffect(() => {
    if (!originNoteId) return;
    const editor = workbench.current;
    const savedAssetAction = restoreAssetId
      ? editor?.querySelector<HTMLElement>('[data-claim-open-saved-asset="' + CSS.escape(restoreAssetId) + '"]') : null;
    revealHeading(savedAssetAction ?? editor?.querySelector("[data-claim-editorial-heading]")
      ?? editor?.querySelector("[data-claims-heading]"));
  }, [originNoteId, restoreAssetId]);
  const firstClaim = project.brief.claims[0]?.id ?? "new";
  useEffect(() => {
    setSelections(previous => Object.hasOwn(previous, owner) ? previous : { ...previous, [owner]: firstClaim });
  }, [owner, firstClaim]);
  const target = selections[owner] ?? firstClaim;
  useLayoutEffect(() => {
    if (pendingEditorFocus.current !== target) return;
    pendingEditorFocus.current = null;
    revealHeading(workbench.current?.querySelector("[data-claim-edit-heading]"));
  }, [target]);
  const chooseClaim = (value: string) => {
    if (window.matchMedia("(max-width: 900px)").matches) {
      if (value === target) revealHeading(workbench.current?.querySelector("[data-claim-edit-heading]"));
      else pendingEditorFocus.current = value;
    }
    if (value !== target) setSelections(previous => ({ ...previous, [owner]: value }));
  };
  const missing = target !== "new" && !project.brief.claims.some(claim => claim.id === target);
  const currentEntry = reviewEntry?.claimId === target && !missing ? reviewEntry : undefined;
  const recheck = new Set(project.reviews.filter(review =>
    review.anchor.branch_id === project.active_branch && review.status === "needs_recheck"
  ).map(review => review.anchor.resource));
  return <section ref={workbench} className="claims-workbench" aria-label="Claims and sources">
    <div className="section-title-row">
      <h3 ref={headingRef} tabIndex={-1} data-claims-heading>Claims and sources</h3>
      {reviewEntry && !currentEntry && <Button size="compact" className="button compact"
        onClick={reviewEntry.onReturn}><ArrowLeft size={14} aria-hidden="true" /> Back to Review</Button>}
    </div>
    <div className="claim-editor-layout">
      <nav className="claim-list" aria-label="Claim selection">
        <Button size="compact" className="button compact" aria-pressed={target === "new"} onClick={() => chooseClaim("new")}>New claim</Button>
        {project.brief.claims.map((claim, index) => <button className="claim-choice" type="button" key={claim.id}
          aria-pressed={target === claim.id} aria-label={"Edit claim " + (index + 1) + ": " + claim.text}
          onClick={() => chooseClaim(claim.id)}>
          <strong>{claim.text}</strong>
          <span className="claim-choice-meta">
            <span>{sourceNames[claim.source?.kind ?? "none"]}</span>
            {recheck.has("claim:" + claim.id) && <span className="claim-recheck">Review needs recheck</span>}
          </span>
        </button>)}
        {missing && <button className="claim-choice" type="button" aria-pressed="true" onClick={() => chooseClaim(target)}>
          <strong>Unavailable selected claim</strong><span>Its local draft remains accessible</span></button>}
        {!project.brief.claims.length && <p>No claims recorded. Add one with the context you want to preserve.</p>}
      </nav>
      <ClaimEditForm key={claimScope(project, target)} project={project} target={target} commit={commit}
        reviewEntry={currentEntry} needsRecheck={recheck.has("claim:" + target)} />
    </div>
  </section>;
}
function ClaimEditForm({ project, target, commit, reviewEntry, needsRecheck }: {
  project: Project;
  target: string;
  commit: Commit;
  reviewEntry?: ClaimReviewEntry;
  needsRecheck: boolean;
}) {
  const editor = useClaimSourceDraft(project, target, commit), { draft, session } = editor, raw = draft.raw;
  const saved = project.brief.claims.find(claim => claim.id === target);
  const captures = (project.production_design?.captures ?? []).filter(capture => capture.claim_id === target);
  return <div className="claim-editor" data-claim-id={target}>
    <header className="claim-edit-header">
      <div className="section-title-row claim-edit-title">
        <h4 tabIndex={-1} data-claim-edit-heading>{target === "new" ? "New claim" : "Edit claim"}</h4>
        <span>Editing from r{draft.baseRevision}</span>
      </div>
      <div role="status">{needsRecheck && <span className="status-pill status-stale">Review needs recheck</span>}</div>
    </header>
    {saved && <details className="claim-identity"><summary><DisclosureChevron />Claim identity</summary><code>{saved.id}</code></details>}
    {!saved && target !== "new" && <p role="status">This claim is absent from the current saved branch.
      Its local input remains here for recovery or export; another claim has not replaced the selected draft.</p>}
    <label><span className="field-label">Claim text</span>
      <textarea aria-label="Claim text" rows={3} value={raw.text} onChange={event => editor.edit("text", event.target.value)} /></label>
    <label><span className="field-label">Claim context</span>
      <textarea aria-label="Claim context" rows={3} value={raw.context} onChange={event => editor.edit("context", event.target.value)} /></label>
    <label><span className="field-label">Source type</span>
      <select aria-label="Claim source type" value={raw.sourceKind}
        onChange={event => editor.edit("sourceKind", event.target.value as ClaimRaw["sourceKind"])}>
        {Object.entries(sourceNames).map(([kind, name]) => <option key={kind} value={kind}>{name}</option>)}
      </select></label>
    {raw.sourceKind === "asset" && <label><span className="field-label">Source asset</span>
      <select aria-label="Claim source asset" value={raw.assetId} onChange={event => editor.edit("assetId", event.target.value)}>
        <option value="">Choose an asset</option>
        {raw.assetId && !project.assets.some(asset => asset.id === raw.assetId) && <option value={raw.assetId}>Unavailable asset: {raw.assetId}</option>}
        {project.assets.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
      </select></label>}
    {raw.sourceKind === "url" && <label><span className="field-label">Source URL</span>
      <input aria-label="Claim source URL" type="text" value={raw.url} onChange={event => editor.edit("url", event.target.value)} /></label>}
    {raw.sourceKind === "project_revision" && <label><span className="field-label">Source revision</span>
      <input aria-label="Claim source revision" type="text" inputMode="numeric" value={raw.projectRevision}
        onChange={event => editor.edit("projectRevision", event.target.value)} />
      <span className="claim-help">The revision cited by this source. Changing the edit base does not change this citation.</span></label>}
    {raw.sourceKind === "manual_note" && <label><span className="field-label">Source note</span>
      <textarea aria-label="Claim source note" rows={2} value={raw.note} onChange={event => editor.edit("note", event.target.value)} /></label>}
    <label className="claim-version-toggle"><input type="checkbox" checked={raw.pinEnabled}
      onChange={event => editor.edit("pinEnabled", event.target.checked)} />Record a source version</label>
    {raw.pinEnabled && <label><span className="field-label">Source version</span>
      <input aria-label="Claim source version" value={raw.pin} onChange={event => editor.edit("pin", event.target.value)} /></label>}
    {captures.length > 0 && <p className="claim-help">This claim is linked to {captures.length} saved capture record(s).
      Its context and source revision must keep those original links. Other edits remain subject to the saved project rules.</p>}
    {editor.locked && <p role="status">Claim content is locked. Keep drafting here; saving requires the existing content lock to be released.</p>}
    {(draft.intent || editor.conflict) && <div className="claim-comparisons" aria-label="Claim source comparison">
      {editor.conflict && draft.base && <Comparison title="Draft started from" raw={claimRaw(draft.base)} />}
      <Comparison title={"Saved now, r" + project.revision} raw={claimRaw(saved ? claimFields(saved) : null)} />
      <Comparison title="Your proposal" raw={raw} />
    </div>}
    {editor.conflict && <div role="status"><p>The saved project changed. Compare the current claim before choosing this draft's next base.</p>
      <div className="sheet-actions">
        <Button size="compact" className="button compact" disabled={editor.saving || editor.unknown} onClick={() => editor.choose("saved")}>Keep saved claim</Button>
        <Button size="compact" className="button compact" disabled={editor.saving || editor.unknown} onClick={() => editor.choose("draft")}>Use current claim as edit base</Button>
      </div></div>}
    {editor.unknown && <section role="status" aria-label="Unconfirmed claim save">
      <p>Original claim outcome UNKNOWN. {editor.saving ? "Waiting for its original response." : "The attempt and your input are retained; nothing will be resent automatically."}</p>
      <Button size="compact" className="button compact" disabled={editor.saving || editor.reviewing} onClick={() => void editor.readOutcome()}>Read saved claim and history</Button>
      {editor.outcome && <div><p>Read r{editor.outcome.project.revision} and {editor.outcome.events.length} complete history entries.
        Matching values at revisions {editor.outcome.matchingValueRevisions.join(", ") || "none"} do not acknowledge the original request.</p>
        {editor.outcome.project.revision <= draft.pending!.revision && <p>The original request could still commit on this base. Keep it unconfirmed until a later saved revision makes the earlier base obsolete.</p>}
        <Button size="compact" className="button compact" disabled={editor.saving || editor.outcome.project.revision <= draft.pending!.revision}
          onClick={editor.separateIntent}>Keep original attempt and start a separate edit</Button>
      </div>}
    </section>}
    {draft.pending?.outcome === "NOT_SENT" && <div role="status"><p>This attempt was not sent because its local copy could not be confirmed.</p>
      <Button size="compact" className="button compact" disabled={editor.saving || !!session.storageError}
        onClick={() => editor.choose("draft")}>Keep draft for an explicit new save</Button></div>}
    {session.storageError && <div role="alert"><p>{session.storageError}</p>
      <div className="sheet-actions"><Button size="compact" className="button compact" disabled={editor.saving} onClick={editor.retryBackup}>Retry claim recovery copy</Button>
        <Button size="compact" className="button compact" disabled={editor.saving} onClick={editor.freshCopy}>Keep input in a new local copy</Button></div></div>}
    {session.error && <p role="alert">{session.error}</p>}
    {session.notice && <p role="status">{session.notice}</p>}
    {draft.intent && editor.validation && !editor.unknown && <p className="claim-help" role="status">{editor.validation}</p>}
    <div className="sheet-actions">
      <span>{session.custody.expectedRaw && !session.storageError ? "Recoverable in this browser" : "Local input"}
        {". "}Saving makes resolved reviews on this branch need a recheck.</span>
      <Button variant="primary" className="button button-primary" disabled={editor.blocked} onClick={() => void editor.save()}>
        {target === "new" ? "Add claim" : "Save claim changes"}</Button>
    </div>
    <details className="claim-recovery"><summary data-studio-tooltip="Copies of unsaved input kept on this computer. Restoring one never saves by itself."><DisclosureChevron />Recovery <span className="claim-recovery-count">{session.copies.length}</span></summary>
      <p>Copies keep your raw input. They cannot change the project by themselves.</p>
      <div className="sheet-actions"><Button size="compact" className="button compact" onClick={() => editor.download()}>Export claim draft</Button>
        <FileButton accept="application/json,.json"
          disabled={editor.saving || !!draft.pending} onChange={event => { const file = event.target.files?.[0]; if (file) void editor.importCopy(file); event.currentTarget.value = ""; }}>Import claim draft</FileButton>
        <Button size="compact" className="button compact" onClick={editor.refresh}>Refresh claim copies</Button></div>
      {session.limited && <p role="alert">Only the first 4096 storage keys could be inspected. No hidden copy was removed.</p>}
      {session.copies.map(copy => <article className="claim-copy" key={copy.key}>
        <span>{copy.value ? copy.value.draft.pending ? "Unconfirmed attempt" : "Raw author input" : "Unreadable original copy"}, {copy.writerId.slice(0, 8)}</span>
        {copy.error && <p>{copy.error}</p>}
        <div className="sheet-actions"><Button size="compact" className="button compact" disabled={editor.saving || !!draft.pending || !copy.value}
          onClick={() => editor.restore(copy)}>Restore claim copy</Button>
          <Button size="compact" className="button compact" onClick={() => editor.download(copy.raw)}>Export original copy</Button>
          <Button size="compact" className="button compact" disabled={editor.saving || copy.writerId === session.custody.writerId}
            onClick={() => editor.discard(copy)}>Remove this local copy</Button></div>
      </article>)}
    </details>
    {saved && <ClaimReviews project={project} claim={saved} commit={commit} disabled={editor.saving} reviewEntry={reviewEntry} />}
  </div>;
}
function ClaimReviews({ project, claim, commit, disabled, reviewEntry }: {
  project: Project;
  claim: Claim;
  commit: Commit;
  disabled: boolean;
  reviewEntry?: ClaimReviewEntry;
}) {
  const resource = "claim:" + claim.id, editor = useReviewDraft(project, { kind: "comment", id: resource }, commit);
  const reviews = project.reviews.filter(review => review.anchor.resource === resource);
  return <section className="claim-reviews" aria-label="Claim reviews">
    <div className="section-title-row claim-editorial-heading">
      <h4 tabIndex={-1} data-claim-editorial-heading>Review this claim</h4>
      {reviewEntry && <Button size="compact" className="button compact" onClick={reviewEntry.onReturn}>
        <ArrowLeft size={14} aria-hidden="true" /> Back to Review
      </Button>}
    </div>
    {reviewEntry && <ClaimReviewSource project={project} claim={claim} note={reviewEntry.note}
      onOpenSavedAsset={reviewEntry.onOpenSavedAsset} />}
    <p>A comment records a review at its saved revision.</p>
    <ReviewRecoveryStatus editor={editor} />
    <label><span className="field-label">Claim review comment</span><textarea aria-label="Claim review comment" rows={3}
      value={editor.draft.raw.body} onChange={event => editor.edit("body", event.target.value)} /></label>
    <Button size="compact" className="button compact" disabled={disabled || editor.blocked || !editor.draft.raw.body.trim()}
      onClick={() => void editor.submit({ type: "add_review", kind: editor.draft.raw.kind, resource,
        body: editor.draft.raw.body.trim(), start: null, end: null, locale: null, profile_id: null })}>Add claim review at r{project.revision}</Button>
    {reviews.map(review => <article className="claim-review" key={review.id} data-review-id={review.id}>
      <div className="section-title-row"><strong>{review.status.replaceAll("_", " ").toUpperCase()}</strong><span>Anchored at r{review.anchor.revision}</span></div>
      <p>{review.body}</p>{review.resolution && <p>Resolution: {review.resolution}</p>}
      {review.anchor.branch_id === project.active_branch ? <ReviewResolution project={project} review={review} commit={commit} />
        : <p>Historical review from another branch. Open its original branch to continue it.</p>}
    </article>)}
  </section>;
}

function ClaimReviewSource({ project, claim, note, onOpenSavedAsset }: {
  project: Project;
  claim: Claim;
  note: CreativeReview;
  onOpenSavedAsset?: (assetId: string) => void;
}) {
  const sourceId = useId();
  const raw = claimRaw(claimFields(claim));
  const asset = raw.sourceKind === "asset" ? project.assets.find(asset => asset.id === raw.assetId) : undefined;
  const value = raw.sourceKind === "asset"
    ? asset?.name ?? "Project asset is unavailable"
    : raw.sourceKind === "project_revision" ? "r" + raw.projectRevision
    : raw.sourceKind === "none" ? null : sourceValue(raw);
  return <section className="claim-review-source" aria-label="Current saved source">
    <h5>Current saved source</h5>
    <dl>
      <div><dt>Claim</dt><dd dir="auto">{claim.text}</dd></div>
      <div><dt>{raw.sourceKind === "none" ? "Source" : sourceNames[raw.sourceKind]}</dt><dd id={sourceId} dir="auto">{value ?? "No source attached"}</dd></div>
      {claim.source_revision && <div><dt>Source version</dt><dd>{claim.source_revision}</dd></div>}
    </dl>
    {asset && onOpenSavedAsset && <Button className="button claim-saved-source-action"
      data-claim-open-saved-asset={asset.id} aria-describedby={sourceId} onClick={() => onOpenSavedAsset(asset.id)}>
      Open saved source in Media
    </Button>}
    <details className="claim-origin-note" onToggle={event => {
      const disclosure = event.currentTarget;
      const summary = disclosure.firstElementChild;
      if (disclosure.open && summary && summary === disclosure.ownerDocument.activeElement) {
        summary.scrollIntoView({ block: "center" });
      }
    }}>
      <summary><DisclosureChevron />Note from Review <span className="num">r{note.anchor.revision}</span></summary>
      <p dir="auto">{note.body}</p>
    </details>
    {note.anchor.revision !== project.revision && <p>The source at the note’s revision is unavailable here.</p>}
  </section>;
}
