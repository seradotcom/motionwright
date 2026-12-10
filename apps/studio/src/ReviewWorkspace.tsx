import { ArrowRight, Clock3, MessageSquareText, ShieldCheck } from "./studioIcons";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import CreativeAlternativesPanel from "./CreativeAlternativesPanel";
import type { CombinationNavigation } from "./BranchCombinationEditor";
import type { BranchCombinationCapability } from "./branchCombinationDraft";
import { reviewHasWork, reviewProfileAnchor, reviewTimes, useReviewDraft } from "./reviewDraft";
import type { Change, CreativeReview, Project, RationalTime, ReviewKind, ReviewStatus, Scene } from "./types";
import { seconds } from "./types";
import { graphReviewAnchor, isGraphReviewResource } from "./semanticGraph";
import { canvasReviewResource, isCanvasReviewResource, reviewAnchorClaim, reviewAnchorDestination, reviewAnchorProfile, reviewResourceScene } from "./reviewResource";
import { Button } from "./ui";

const reviewLabel: Record<ReviewStatus, string> = {
  open: "OPEN", resolved: "RESOLVED", dismissed: "DISMISSED", needs_recheck: "NEEDS RECHECK",
};

export type ReviewAnchorScope = "selection" | "project" | "graph" | "object";

export default function ReviewWorkspace({
  project,
  scene,
  commit,
  playhead,
  onSeek,
  onOpenAnchor,
  onSeekAnchor,
  onOpenDelivery,
  deliveryReturnScope,
  focusReview,
  combinationNavigation,
  externalResource = null,
  combinationCapability,
}: {
  project: Project;
  combinationCapability?: BranchCombinationCapability;
  externalResource?: string | null;
  scene: Scene | null;
  commit: (change: Change) => Promise<Project>;
  playhead: number;
  onSeek: (absoluteSeconds: number) => void;
  onOpenAnchor: (review: CreativeReview) => void;
  onSeekAnchor: (review: CreativeReview) => void;
  onOpenDelivery: (scope: ReviewAnchorScope) => void;
  deliveryReturnScope?: ReviewAnchorScope;
  focusReview?: { reviewId: string };
  combinationNavigation?: CombinationNavigation;
}) {
  const externalGraph = externalResource && isGraphReviewResource(externalResource) ? externalResource : null;
  const heading = useRef<HTMLHeadingElement>(null);
  const commentField = useRef<HTMLTextAreaElement>(null);
  const alternativesHeading = useRef<HTMLHeadingElement>(null);
  const combinationHeading = useRef<HTMLHeadingElement>(null);
  const returningFromCombination = useRef(Boolean(combinationNavigation?.resume));
  const history = useRef<HTMLElement>(null);
  const deliveryLauncher = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (deliveryReturnScope) deliveryLauncher.current?.focus();
  }, [deliveryReturnScope]);
  useEffect(() => {
    if (deliveryReturnScope && !focusReview) return;
    if (returningFromCombination.current &&
        alternativesHeading.current?.closest("section")?.contains(document.activeElement)) return;
    const note = focusReview ? history.current?.querySelector<HTMLElement>(
      '[data-review-id="' + CSS.escape(focusReview.reviewId) + '"]',
    ) : null;
    const target = note?.querySelector<HTMLElement>("[data-review-open]") ?? note
      ?? (externalResource && !externalGraph ? commentField.current : heading.current);
    if (note && target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "center" });
    } else target?.focus();
  }, [externalGraph, externalResource, focusReview, deliveryReturnScope]);
  const externalObject = externalResource && isCanvasReviewResource(externalResource) ? externalResource : null;
  const [anchorScope, setAnchorScope] = useState<ReviewAnchorScope>(
    deliveryReturnScope ?? (externalGraph ? "graph" : externalObject ? "object" : "selection"),
  );
  const resource = (anchorScope === "graph" ? externalGraph : anchorScope === "object" ? externalObject : null)
    ?? (anchorScope === "project" || !scene ? "project:" + project.id : "scene:" + scene.id);
  const graphAnchor = anchorScope === "graph" && externalGraph ? graphReviewAnchor(project, resource) : null;
  const graphUnavailable = anchorScope === "graph" && !graphAnchor;
  const anchorScene = reviewResourceScene(project, resource);
  const anchorNode = externalObject && anchorScope === "object"
    ? anchorScene?.nodes.find(node => resource === canvasReviewResource(node.id)) : null;
  const objectUnavailable = anchorScope === "object" && !anchorNode;
  const editor = useReviewDraft(project, { kind: "comment", id: resource }, commit);
  const { kind, timeMode, rangeStart, rangeEnd, body, profileId = "" } = editor.draft.raw;
  const setKind = (value: ReviewKind) => editor.edit("kind", value);
  const setTimeMode = (value: "resource" | "playhead" | "range") => editor.edit("timeMode", value);
  const setRangeStart = (value: string) => editor.edit("rangeStart", value);
  const setRangeEnd = (value: string) => editor.edit("rangeEnd", value);
  const setBody = (value: string) => editor.edit("body", value);
  const sortedReviews = useMemo(
    () => [...project.reviews].sort((left, right) => right.created_at.localeCompare(left.created_at)),
    [project.reviews],
  );
  const resourceLocks = project.locks.filter(lock => lock.resource === resource);
  const projectDuration = Math.max(
    1,
    ...project.scenes.map((item) => seconds(item.start) + seconds(item.duration)),
    ...project.audio.voice_tracks.map((track) => seconds(track.measured_duration)),
    ...project.audio.transcript.map((segment) => seconds(segment.end)),
    ...project.audio.cues.map((cue) => seconds(cue.at)),
    ...project.markers.map((marker) => seconds(marker.at)),
  );
  const boundsStart = graphAnchor?.start ? seconds(graphAnchor.start) : anchorScene ? seconds(anchorScene.start) : 0;
  const boundsEnd = graphAnchor?.end ? seconds(graphAnchor.end) : anchorScene
    ? seconds(anchorScene.start) + seconds(anchorScene.duration) : projectDuration;
  let times: { start: RationalTime | null; end: RationalTime | null } | null = null;
  try { times = reviewTimes(project, resource, editor.draft.raw, playhead); } catch { /* Keep incomplete author input unchanged. */ }
  let profileAnchor: ReturnType<typeof reviewProfileAnchor> | null = null, profileError: string | null = null;
  try { profileAnchor = reviewProfileAnchor(project, resource, editor.draft.raw); }
  catch (reason) { profileError = reason instanceof Error ? reason.message : String(reason); }
  const selectedProfileMissing = !!profileId && !project.deliverables.some(profile => profile.id === profileId);
  const pointValid = timeMode !== "playhead" || times !== null;
  const rangeValid = timeMode !== "range" || times !== null;

  return (
    <div className="workspace-scroll review-view">
      <header className="workspace-heading">
        <div>
          <h2 ref={heading} tabIndex={-1}>Review</h2>
        </div>
        <div className="review-heading-actions">
          <Button size="compact" className="button compact review-delivery-launcher" ref={deliveryLauncher}
            onClick={() => onOpenDelivery(anchorScope)}>
            {project.deliverables.length ? "Open Export" : "Open delivery profiles"} <ArrowRight size={14} aria-hidden="true" />
          </Button>
        </div>
      </header>

      <div className="review-columns">
        <section className="review-composer" aria-label="New review">
          <h3>New review</h3>
          <div className="narrative-sheet">
            <ReviewRecoveryStatus editor={editor} />
            <label className="review-comment-field">
              <span className="field-label">Comment</span>
              <textarea
                ref={commentField}
                aria-label="Review comment"
                maxLength={8000}
                rows={3}
                value={body}
                placeholder={anchorNode || anchorScene
                  ? "Review " + (anchorNode?.name ?? anchorScene?.name) + " at the current revision…"
                  : "Review the current project revision…"}
                onChange={(event) => setBody(event.target.value)}
              />
            </label>
            <div className="two-column-fields">
              <label>
                <span className="field-label">Channel</span>
                <select aria-label="Review kind" value={kind} onChange={(event) => setKind(event.target.value as ReviewKind)}>
                  <option value="technical">Technical</option>
                  <option value="creative">Creative</option>
                  <option value="editorial">Editorial</option>
                </select>
              </label>
              <label>
                <span className="field-label">Anchor scope</span>
                <select aria-label="Review resource scope" value={anchorScope}
                  onChange={(event) => setAnchorScope(event.target.value as typeof anchorScope)}>
                  <option value="selection">{scene ? "Selected scene" : "Current project"}</option>
                  <option value="project">Whole project</option>
                  {externalGraph && <option value="graph">Saved Graph identity and profile</option>}
                  {externalObject && <option value="object">Selected object</option>}
                </select>
                <span className="review-resource-name" data-studio-tooltip={resource}>{anchorNode?.name ?? anchorScene?.name ?? project.title}</span>
              </label>
            </div>
            {graphUnavailable && <p role="alert">This saved Graph identity or profile is unavailable. Your review input is retained.</p>}
            {objectUnavailable && <p role="alert">This object is unavailable on the saved branch. Your review input is retained.</p>}
            {anchorScope === "graph" ? <p className="review-time-hint">
              Saved Graph deliverable: <span className="mono">{graphAnchor?.profile_id ?? "unavailable"}</span>
              {". Language: "}{graphAnchor?.locale ?? "unavailable"}.
            </p> : <label>
              <span className="field-label">Deliverable and language</span>
              <select aria-label="Review deliverable" value={profileId}
                onChange={event => editor.edit("profileId", event.target.value)}>
                <option value="">No deliverable</option>
                {selectedProfileMissing && <option value={profileId}>Unavailable deliverable ({profileId})</option>}
                {project.deliverables.map(profile => <option key={profile.id} value={profile.id}>
                  {profile.name} ({profile.language})
                </option>)}
              </select>
              {profileAnchor?.profile_id && <span className="review-time-hint">Language: {profileAnchor.locale}</span>}
            </label>}
            {profileError && !graphUnavailable && <p role="alert">{profileError}</p>}
            <div className="review-time-form">
              <label>
                <span className="field-label">Time anchor</span>
                <select
                  aria-label="Review time anchor"
                  value={timeMode}
                  onChange={(event) => setTimeMode(event.target.value as typeof timeMode)}
                >
                  <option value="resource">{graphAnchor ? "Whole saved Graph interval" : "Resource only"}</option>
                  <option value="playhead">Current playhead (project time)</option>
                  <option value="range">Explicit project time range</option>
                </select>
              </label>
              {timeMode === "playhead" && (
                <div className={"review-time-hint" + (!pointValid ? " invalid" : "")}>
                  <Clock3 size={13} aria-hidden="true" />
                  {pointValid
                    ? "At " + playhead.toFixed(3) + "s on the project clock; captured when added."
                    : "Playhead is outside the selected scene. Choose project scope or seek within the scene."}
                </div>
              )}
              {timeMode === "range" && (
                <>
                  <div className="review-time-fields">
                    <label>
                      <span className="field-label">Start (project seconds)</span>
                      <input
                        aria-label="Review range start"
                        inputMode="decimal"
                        value={rangeStart}
                        onChange={(event) => setRangeStart(event.target.value)}
                      />
                    </label>
                    <label>
                      <span className="field-label">End (project seconds)</span>
                      <input
                        aria-label="Review range end"
                        inputMode="decimal"
                        value={rangeEnd}
                        onChange={(event) => setRangeEnd(event.target.value)}
                      />
                    </label>
                  </div>
                  <div className={"review-time-hint" + (!rangeValid ? " invalid" : "")}>
                    Allowed {boundsStart.toFixed(3)}–{boundsEnd.toFixed(3)}s on the project clock.
                    End must not precede start; choose project scope for cross-scene reviews.
                    Switching time anchors keeps these inputs.
                  </div>
                </>
              )}
            </div>

            <div className="sheet-actions">
              <span className="review-anchor-meta">
                <span>{project.branches.find(branch => branch.id === project.active_branch)?.name ?? "Unknown branch"}</span>
                <span>r{project.revision}</span>
              </span>
              <Button variant="primary"
                className="button button-primary"
                disabled={editor.blocked || graphUnavailable || objectUnavailable || !profileAnchor || !times || !body.trim() || (timeMode === "range" && !rangeValid) || (timeMode === "playhead" && !pointValid)}
                onClick={() => {
                  if (!times || !profileAnchor) return;
                  void editor.submit({
                    type: "add_review", kind, resource, body: body.trim(),
                    start: times.start, end: times.end, locale: profileAnchor.locale, profile_id: profileAnchor.profile_id,
                  });
                }}
              >
                <MessageSquareText size={13} /> Add anchored review
              </Button>
            </div>
          </div>

          {resourceLocks.length > 0 && (
            <p className="review-lock-note"><ShieldCheck size={15} aria-hidden="true" />
              {" "}{resourceLocks.map(lock => lock.kind).join(", ")} locked
            </p>
          )}
        </section>

        <section ref={history} className="review-history" aria-label="Review history">
          <div className="review-history-heading">
            <h3>History</h3>
            <div className="review-history-tools">
              {project.reviews.length > 0 && <span className="review-count">{project.reviews.length} {project.reviews.length === 1 ? "review" : "reviews"}</span>}
              {project.branch_workspaces.some(snapshot => snapshot.branch_id !== project.active_branch) && <>
                <Button size="compact" className="button compact"
                  onClick={() => alternativesHeading.current?.focus()}>Creative alternatives</Button>
                <Button size="compact" className="button compact" onClick={() => combinationHeading.current?.focus()}>
                  Combine alternatives <ArrowRight size={14} aria-hidden="true"/>
                </Button>
              </>}
            </div>
          </div>
          {sortedReviews.map((review) => {
            const branch = project.branches.find((candidate) => candidate.id === review.anchor.branch_id);
            const sameBranch = review.anchor.branch_id === project.active_branch;
            const isHistorical = review.status === "needs_recheck" || !sameBranch;
            const destination = reviewAnchorDestination(project, review);
            const sceneResource = review.anchor.resource.startsWith("scene:");
            const targetKind = isCanvasReviewResource(review.anchor.resource) ? "object" : sceneResource ? "scene" : null;
            const destinationId = "review-destination-" + review.id;
            const opensAtSceneStart = destination && review.anchor.start && destination.time !== seconds(review.anchor.start);
            const claimAnchor = review.anchor.resource.startsWith("claim:");
            const claim = reviewAnchorClaim(project, review);
            const claimContextId = claim ? "review-claim-" + review.id : undefined;
            const profile = reviewAnchorProfile(project, review);
            return (
              <article className="critique-copy" key={review.id} data-review-id={review.id} tabIndex={-1}>
                <div className="section-title-row">
                  <strong>{review.kind.toUpperCase()}</strong>
                  <span className={"status-pill status-" + (review.status === "needs_recheck" ? "stale" : review.status === "resolved" ? "current" : "unknown")}>
                    {reviewLabel[review.status]}
                  </span>
                </div>
                <p>{review.body}</p>
                <div className="story-meta review-anchor-meta">
                  <span>{branch?.name ?? review.anchor.branch_id.slice(0, 8)}</span>
                  <span>r{review.anchor.revision}</span>
                  {profile && <span>{profile.name}</span>}
                </div>
                {sameBranch && review.anchor.profile_id && !profile && (
                  <p className="review-history-note">The original deliverable or language is unavailable on this branch.</p>
                )}
                <details className="review-anchor-details">
                  <summary>Anchor details</summary>
                  <p className="mono">{review.anchor.resource}</p>
                  <p className="review-history-note" aria-label="Stored review deliverable and language">
                    Stored deliverable: <span className="mono">{review.anchor.profile_id ?? "none"}</span>
                    {", stored language: "}{review.anchor.locale ?? "none"}.
                    {" Recorded at r"}{review.anchor.revision}.
                  </p>
                </details>
                {claim && <p id={claimContextId} className="review-claim-context">
                  <span>Saved claim</span><bdi>{claim.text}</bdi>
                </p>}
                {claimAnchor && !claim && <p className="review-history-note">{sameBranch
                  ? "This claim is unavailable on the current branch."
                  : "Open the original branch to view this claim."}</p>}
                {destination && <div className="review-target-context" role="group" aria-label="Editor destination">
                  <span id={destinationId}>{destination.node ? "Canvas" : "Program"}</span>
                  <bdi>{destination.node?.name ?? destination.scene.name}</bdi>
                  {destination.node && <span id={destinationId + "-scene"}>Scene <bdi>{destination.scene.name}</bdi></span>}
                  {opensAtSceneStart && <span id={destinationId + "-time"}>Opens at the start of this scene.</span>}
                </div>}
                {targetKind && !destination && <p className="review-target-notice">{sameBranch
                  ? "This " + targetKind + " is unavailable on the current branch."
                  : branch ? "Open the original branch to view this " + targetKind + "."
                    : "The original branch for this " + targetKind + " is unavailable."}</p>}
                {(claim || destination || review.anchor.start) && (
                  <div className="review-time-actions">
                    {claim && <Button size="compact" className="button compact review-open-claim" data-review-open
                      aria-describedby={claimContextId} onClick={() => onOpenAnchor(review)}>
                      Open claim in Brief
                    </Button>}
                    {destination && (
                      <Button size="compact" className="button compact" data-review-open
                        aria-label={destination.node ? "Open object " + destination.node.name : "Open scene " + destination.scene.name}
                        aria-describedby={[destinationId, destination.node && destinationId + "-scene",
                          opensAtSceneStart && destinationId + "-time"].filter(Boolean).join(" ")}
                        onClick={() => onOpenAnchor(review)}>
                        {destination.node ? "Open object" : "Open scene"}
                      </Button>
                    )}
                    {review.anchor.start && <>
                      <span className="mono">
                        {seconds(review.anchor.start).toFixed(3)}s
                        {review.anchor.end ? " – " + seconds(review.anchor.end).toFixed(3) + "s" : ""}
                      </span>
                      <Button size="compact"
                        className="button compact"
                        aria-label={"Jump to time: " + review.body.slice(0, 60)}
                        disabled={!sameBranch}
                        data-studio-tooltip={sameBranch
                          ? "Seek to stored project timestamp. This does not revalidate the historical content."
                          : "Select the review's original branch before seeking."}
                        onClick={() => onSeekAnchor(review)}
                      >
                        <Clock3 size={13} aria-hidden="true" /> Jump to time
                      </Button>
                    </>}
                  </div>
                )}
                {isHistorical && review.anchor.start && (
                  <p className="review-history-note">
                    {sameBranch
                      ? "Historical edit: this timestamp may no longer describe the same content."
                      : "Other branch: select the original branch before navigating to the stored time."}
                  </p>
                )}
                {review.resolution ? <p><strong>Resolution:</strong> {review.resolution}</p> : null}
                <ReviewResolution project={project} review={review} commit={commit} />
              </article>
            );
          })}
          {sortedReviews.length === 0 ? (
            <div className="empty-workspace">
              <MessageSquareText size={24} />
              <strong>No reviews yet</strong>
            </div>
          ) : null}
        </section>
      </div>
      <CreativeAlternativesPanel project={project} commit={commit} playhead={playhead} onSeek={onSeek}
        heading={alternativesHeading} combinationHeading={combinationHeading} combinationNavigation={combinationNavigation}
        combinationCapability={combinationCapability} />

    </div>
  );
}

export function ReviewRecoveryStatus({ editor }: { editor: ReturnType<typeof useReviewDraft> }) {
  return <div role="group" aria-label="Review draft recovery">
    {editor.unknown && <p role="status">Original review outcome UNKNOWN. {editor.saving
      ? "Waiting for the original response." : "The input was retained and this request will not be replayed."}</p>}
    {editor.unknown && <Button size="compact" className="button compact" disabled={editor.saving || editor.reviewing}
      onClick={() => void editor.readOutcome()}>Read saved review and history</Button>}
    {editor.outcome && <section role="region" aria-label="Saved review outcome">
      <p>Read saved revision r{editor.outcome.project.revision} and {editor.outcome.events.length} contiguous history entries.</p>
      <p>Matching authored values at revisions {editor.outcome.matchingValueRevisions.join(", ") || "none"} do not identify or acknowledge the original request.</p>
      <p>The original UNKNOWN copy will remain. Later author input is kept; unchanged submitted text starts blank to prevent replay.</p>
      {editor.outcome.project.revision <= editor.outcome.pending.revision && <p role="status">
        The original request can still commit on this revision. Keep it UNKNOWN and inspect again after the saved revision advances.
      </p>}
      <Button size="compact" className="button compact" disabled={editor.saving || editor.reviewing
        || editor.outcome.project.revision <= editor.outcome.pending.revision}
        onClick={editor.separateIntent}>Keep original attempt and start a separate review</Button>
    </section>}
    {editor.storageError && <div role="alert"><p>{editor.storageError}</p>
      <Button size="compact" className="button compact" onClick={editor.retryBackup}>Retry review recovery copy</Button></div>}
    {editor.stale && !editor.unknown && <div role="status">
      <p>This draft was authored at r{editor.draft.baseRevision}. Compare the current source before keeping it for this revision.</p>
      <Button size="compact" className="button compact" disabled={editor.saving || editor.unknown}
        onClick={editor.advance}>Review draft on current revision</Button>
    </div>}
    {editor.error && <p role="alert">{editor.error}</p>}
    {editor.notice && <p role="status">{editor.notice}</p>}
    {reviewHasWork(editor.draft) && <Button size="compact" className="button compact"
      onClick={editor.download}>Export review recovery copy</Button>}
  </div>;
}
export function ReviewResolution({ project, review, commit }: {
  project: Project; review: CreativeReview; commit: (change: Change) => Promise<Project>;
}) {
  const editor = useReviewDraft(project, { kind: "resolution", id: review.id }, commit);
  const resolution = editor.draft.raw.resolution;
  return <div>
    <ReviewRecoveryStatus editor={editor} />
    {(review.status !== "resolved" || resolution.length > 0) && <div className="inline-save-field">
      <input aria-label={"Resolution for review " + review.id} maxLength={4000}
        placeholder="Resolution notes" value={resolution}
        onChange={event => editor.edit("resolution", event.target.value)} />
      <Button size="compact" className="button compact"
        disabled={editor.blocked || review.status === "resolved" || !resolution.trim()}
        onClick={() => void editor.submit({ type: "resolve_review", review_id: review.id, resolution: resolution.trim() })}>
        Resolve
      </Button>
    </div>}
    {review.status === "resolved" && <Button size="compact" className="button compact" disabled={editor.blocked}
      onClick={() => void editor.submit({ type: "reopen_review", review_id: review.id })}>Reopen for recheck</Button>}
  </div>;
}
