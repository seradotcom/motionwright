import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, BookOpenCheck, ChevronRight, GitCompareArrows, LockKeyhole } from "./studioIcons";
import { nativeNarrationReplacementImpact, nativeNarrationSourceSnapshot } from "./api";
import type { NarrationReplacementResponse, NarrationReviewBaseline } from "./narrationReviewTypes";
import { projectTimelineDuration } from "./timelineNavigation";
import { formatBeatTime } from "./sceneBeatTiming";
import { seconds, type Change, type Project, type TranscriptSegment } from "./types";
import "./narration-review.css";

type Props = {
  project: Project;
  desktopMode: boolean;
  commit: (change: Change) => Promise<void>;
  savedBaseline: NarrationReviewBaseline | null;
  onBaseline: (baseline: NarrationReviewBaseline) => void;
  onOpenTranscript: (segment: TranscriptSegment, trigger: HTMLButtonElement) => void;
  onClearTranscriptReturn: () => void;
};

const segmentBatchSize = 24;

export const narrationComparisonCopy = {
  heading: "Narration changes",
  savedRevisions: (reference: number, current: number) => "Saved revisions r" + reference + " to r" + current,
  affected: "Affected transcript segments",
  reference: (revision: number) => "Reference r" + revision,
  current: (revision: number) => "Current r" + revision,
  noReference: "No reference transcript",
  noCurrent: "No current transcript",
  added: "Segment added",
  removed: "Segment removed",
  wording: "Wording changed",
  timing: "Timing changed",
  wordingAndTiming: "Wording and timing changed",
  affectedSegment: "Segment affected",
  range: (start: string, end: string) => start + " to " + end + " s",
  openTranscript: "Open current transcript",
  backToChanges: "Back to narration changes",
  more: "Show more segments",
};

function segmentComparison(
  before: TranscriptSegment | undefined,
  after: TranscriptSegment | undefined,
) {
  function range(segment: TranscriptSegment | undefined) {
    return segment && [formatBeatTime(segment.start), formatBeatTime(segment.end)] as const;
  }
  const referenceRange = range(before), currentRange = range(after);
  const wording = before?.text !== after?.text;
  const timing = referenceRange?.[0] !== currentRange?.[0] || referenceRange?.[1] !== currentRange?.[1];
  const copy = narrationComparisonCopy;
  const title = !before ? copy.added : !after ? copy.removed :
    wording && timing ? copy.wordingAndTiming : wording ? copy.wording : timing ? copy.timing : copy.affectedSegment;
  return { title, referenceRange, currentRange, sharedText: before && after && !wording ? after.text : null };
}

export default function NarrationTakeReview({
  project, desktopMode, commit, savedBaseline, onBaseline, onOpenTranscript, onClearTranscriptReturn,
}: Props) {
  const [comparison, setComparison] = useState<NarrationReplacementResponse | null>(null);
  const [visibleSegments, setVisibleSegments] = useState(segmentBatchSize);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reviewer, setReviewer] = useState("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const sourceScope = JSON.stringify([project.id, project.generation, project.active_branch, project.revision]);
  const serial = useRef(0);
  const compareOrigin = useRef<HTMLButtonElement | null>(null);
  const comparisonHeading = useRef<HTMLHeadingElement>(null);
  const copy = narrationComparisonCopy;
  const selection = desktopMode && savedBaseline?.branchId === project.active_branch
    && savedBaseline.source.project_id === project.id && savedBaseline.source.generation === project.generation
    && savedBaseline.source.revision <= project.revision ? savedBaseline : null;
  const baseline = selection?.source;
  const recordableSha = selection?.source.revision === project.revision ? selection.recordableSha256 : null;
  const locked = project.production_design?.narration_take_lock ?? null;
  const canCompare = desktopMode && !busy && baseline !== undefined && baseline.revision < project.revision;
  const canRecord = desktopMode && !busy && Boolean(locked || recordableSha)
    && confirmed && reviewer.trim().length >= 2 && reason.trim().length > 0;

  useLayoutEffect(() => {
    compareOrigin.current = null;
    setBusy(false);
    setComparison(null);
    setVisibleSegments(segmentBatchSize);
    setError(null);
    setNotice(null);
    setConfirmed(false);
    // Retire any read on revision change or when this workspace closes.
    return () => { serial.current++; };
  }, [sourceScope]);

  useLayoutEffect(() => {
    const origin = compareOrigin.current;
    if (!origin || busy) return;
    compareOrigin.current = null;
    const heading = comparisonHeading.current;
    if (comparison && heading && document.activeElement === origin) {
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: "start", inline: "nearest" });
    }
  }, [busy, comparison]);

  async function readSource() {
    if (!desktopMode || busy || !project.audio.active_voice_track_id) return;
    const request = ++serial.current;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await nativeNarrationSourceSnapshot(project);
      if (serial.current !== request) return;
      onBaseline({
        branchId: project.active_branch,
        source: result.source,
        recordableSha256: result.recordable_content_sha256,
      });
      onClearTranscriptReturn();
      setComparison(null);
    } catch (failure) {
      if (serial.current === request) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (serial.current === request) setBusy(false);
    }
  }

  async function compare(trigger: HTMLButtonElement) {
    if (!canCompare || !baseline) return;
    const request = ++serial.current;
    compareOrigin.current = trigger;
    onClearTranscriptReturn();
    setBusy(true);
    setError(null);
    setNotice(null);
    setComparison(null);
    setVisibleSegments(segmentBatchSize);
    try {
      const result = await nativeNarrationReplacementImpact(project, baseline);
      if (serial.current === request) setComparison(result);
    } catch (failure) {
      if (serial.current === request) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (serial.current === request) setBusy(false);
    }
  }

  async function saveDecision() {
    if (!canRecord) return;
    const request = ++serial.current;
    const author = reviewer.trim(), explanation = reason.trim();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (locked) {
        await commit({
          type: "release_narration_take", expected_source_sha256: locked.source_content_sha256,
          reviewer: author, reason: explanation,
        });
      } else if (recordableSha) {
        await commit({
          type: "record_narration_take", expected_source_sha256: recordableSha,
          expected_project_revision: project.revision, reviewer: author, reason: explanation,
        });
      }
      if (serial.current === request) {
        setConfirmed(false);
        setNotice("Decision submitted. The saved source status reflects the project’s recorded decision.");
      }
    } catch (failure) {
      if (serial.current === request) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (serial.current === request) setBusy(false);
    }
  }

  const impact = comparison?.impact;
  const timeline = comparison?.timeline_review;
  const presentation = useMemo(() => comparison ? {
    projectEnd: projectTimelineDuration(project),
    segmentIds: [...new Set(comparison.impact.affected_spans.map(span => span.source_segment_id))],
    sceneNames: new Map(project.scenes.map(scene => [scene.id, scene.name])),
    profileNames: new Map(project.deliverables.map(profile => [profile.id, profile.name])),
    oldSegments: new Map(baseline?.transcript.map(segment => [segment.id, segment])),
    newSegments: new Map(project.audio.transcript.filter(segment =>
      segment.voice_track_id === project.audio.active_voice_track_id).map(segment => [segment.id, segment])),
  } : null, [comparison, project, baseline]);

  return <details className="audio-narration-source-review" open={baseline ? true : undefined}>
    <summary><ChevronRight size={15} aria-hidden="true" /> Narration source review</summary>
    <p className="narration-review-help">
      {desktopMode
        ? "Keep a measured take as a reference and compare it with a newer saved revision."
        : "Open the project in Studio Desktop to review its original narration."}
    </p>
    {desktopMode && !project.audio.active_voice_track_id && <p className="narration-review-help">Select a measured voice take to start.</p>}
    <div className="audio-row-actions">
      <button type="button" className="button"
        disabled={!desktopMode || busy || !project.audio.active_voice_track_id} onClick={() => void readSource()}>
        <BookOpenCheck size={14} aria-hidden="true" />
        {baseline ? "Use current source as reference" : "Review measured source"}
      </button>
      <button type="button" className="button" disabled={!desktopMode || !baseline || baseline.revision >= project.revision}
        aria-disabled={busy || undefined} onClick={event => void compare(event.currentTarget)}>
        <GitCompareArrows size={14} aria-hidden="true" /> Compare newer revision
      </button>
    </div>
    {busy && <p role="status" className="narration-review-help">Checking the saved narration…</p>}
    {notice && <p role="status" className="narration-review-help">{notice}</p>}
    {error && <p role="alert" className="portable-message error">{error}</p>}
    {baseline && <section className="audio-narration-source-evidence" aria-label="Original narration source snapshot">
      <header><h4>Comparison reference</h4><p>Saved revision r{baseline.revision}</p></header>
      <dl className="narration-review-values">
        <div><dt>Voice take</dt><dd>{baseline.voice_track.label}</dd></div>
        <div><dt>Transcript segments</dt><dd>{baseline.transcript.length}</dd></div>
        <div><dt>Linked cues</dt><dd>{baseline.cues.length}</dd></div>
        <div><dt>Alignment</dt><dd>{baseline.timing_review === "REQUIRES_MANUAL_TIMING_REVIEW"
          ? "Needs timing review" : "Manual or high-confidence measured timing"}</dd></div>
      </dl>
      <details className="narration-review-details">
        <summary><ChevronRight size={14} aria-hidden="true" /> Source identity</summary>
        <dl className="narration-review-identities">
          <div><dt>Source SHA-256</dt><dd><code>{baseline.exact_content_sha256}</code></dd></div>
          <div><dt>Imported audio SHA-256</dt><dd><code>{baseline.voice_track.source_sha256}</code></dd></div>
        </dl>
      </details>
    </section>}
    {impact && timeline && presentation && <section className="audio-narration-source-impact" aria-label="Narration edit impact">
      <header>
        <h4 ref={comparisonHeading} tabIndex={-1}>{copy.heading}</h4>
        <p>{copy.savedRevisions(impact.previous_project_revision, impact.next_project_revision)}</p>
      </header>
      <dl className="narration-review-values">
        <div><dt>Changed segments</dt><dd>{impact.changed_segment_ids.length}</dd></div>
        <div><dt>Affected cues</dt><dd>{impact.changed_cue_ids.length}</dd></div>
        <div><dt>Voice file</dt><dd>{impact.voice_media_replaced ? "Replaced" : "Unchanged"}</dd></div>
      </dl>
      {presentation.segmentIds.length > 0 && <>
        <h5>{copy.affected}</h5>
        <ul className="narration-review-segments" role="list">
          {presentation.segmentIds.slice(0, visibleSegments).map(id => {
            const before = presentation.oldSegments.get(id);
            const after = presentation.newSegments.get(id);
            const { title, referenceRange, currentRange, sharedText } = segmentComparison(before, after);
            const start = after ? seconds(after.start) : null;
            return <li key={id}>
              <strong>{title}</strong>
              <dl className="narration-review-versions">
                <div>
                  <dt>{copy.reference(impact.previous_project_revision)}</dt>
                  <dd>{referenceRange
                    ? <><span className="narration-review-time">{copy.range(...referenceRange)}</span>
                        {sharedText === null && <span>{before?.text}</span>}</>
                    : <span className="narration-review-missing">{copy.noReference}</span>}</dd>
                </div>
                <div className={currentRange ? "narration-review-current" : undefined}>
                  <dt>{copy.current(impact.next_project_revision)}</dt>
                  <dd>{currentRange
                    ? <><span className="narration-review-time">{copy.range(...currentRange)}</span>
                        {sharedText === null && <span>{after?.text}</span>}</>
                    : <span className="narration-review-missing">{copy.noCurrent}</span>}</dd>
                </div>
              </dl>
              {sharedText !== null && <p className="narration-review-shared-text">{sharedText}</p>}
              {after && start !== null && start >= 0 && start <= presentation.projectEnd &&
                <button type="button" className="button" onClick={event => onOpenTranscript(after, event.currentTarget)}>
                  {copy.openTranscript}<ArrowRight size={14} aria-hidden="true" />
                </button>}
            </li>;
          })}
        </ul>
        {visibleSegments < presentation.segmentIds.length && <button type="button" className="button compact"
          onClick={() => setVisibleSegments(value => value + segmentBatchSize)}>{copy.more}</button>}
      </>}
      <details className="narration-review-details" aria-label="Narration source dependency map">
        <summary><ChevronRight size={14} aria-hidden="true" /> Downstream review</summary>
        <dl className="narration-review-identities">
          <div><dt>Local overlaps</dt><dd>{timeline.locally_overlapping_scene_ids.length
            ? timeline.locally_overlapping_scene_ids.map(id => presentation.sceneNames.get(id) ?? id).join(", ")
            : "None found"}</dd></div>
          <div><dt>Cut and B-roll</dt><dd>Review all {timeline.scene_ids_requiring_cut_review.length} scenes.</dd></div>
          {timeline.deliverable_ids_requiring_caption_review.length > 0 && <div>
            <dt>Caption profiles</dt>
            <dd>{timeline.deliverable_ids_requiring_caption_review.map(id => presentation.profileNames.get(id) ?? id).join(", ")}</dd>
          </div>}
          <div><dt>Sound mix</dt><dd>{impact.voice_media_replaced
            ? "Measure the replacement voice bus again." : "Review cues and timing against the mix."}</dd></div>
        </dl>
        <p className="narration-review-help">This comparison leaves the saved cut and rendered media intact.</p>
      </details>
    </section>}
    {desktopMode && (baseline || locked) && <details className="narration-review-protection">
      <summary><LockKeyhole size={14} aria-hidden="true" /> {locked ? "Source protected" : "Source protection"}</summary>
      <section className="narration-protection-form" aria-label="Record or release source content decision">
        {locked && <dl className="narration-review-identities">
          <div><dt>Protected revision</dt><dd>r{locked.source_project_revision}</dd></div>
          <div><dt>Reviewer label</dt><dd>{locked.recorded_reviewer}</dd></div>
          <div><dt>Recorded reason</dt><dd>{locked.recorded_reason}</dd></div>
          <div><dt>Source SHA-256</dt><dd><code>{locked.source_content_sha256}</code></dd></div>
        </dl>}
        <p className="narration-review-help">Protection covers the voice, transcript and linked cues. The mix stays editable.</p>
        {locked || recordableSha ? <>
          <label className="production-field"><span>Reviewer label</span>
            <input value={reviewer} maxLength={200} disabled={busy}
              onChange={event => { setReviewer(event.target.value); setConfirmed(false); }} />
          </label>
          <label className="production-field"><span>{locked ? "Reason for release" : "Reason for protection"}</span>
            <textarea value={reason} rows={2} maxLength={2000} disabled={busy}
              onChange={event => { setReason(event.target.value); setConfirmed(false); }} />
          </label>
          <label className="production-check">
            <input type="checkbox" checked={confirmed} disabled={busy}
              onChange={event => setConfirmed(event.target.checked)} />
            I confirm this editorial decision.
          </label>
          <button type="button" className="button" disabled={!canRecord} onClick={() => void saveDecision()}>
            {locked ? "Release exact recorded source" : "Record and protect this source revision"}
          </button>
          <p className="narration-review-help">The project records a reviewer label. Publication requires separate approval.</p>
        </> : <p className="narration-review-help">{baseline?.revision === project.revision
          ? "Review the original asset, transcript alignment and linked cues before protecting this revision."
          : "Review the current measured source to protect this revision."}</p>}
      </section>
    </details>}
  </details>;
}
