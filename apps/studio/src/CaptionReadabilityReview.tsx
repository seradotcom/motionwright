import { AlertTriangle, BookOpenText, CircleHelp, FileText, ShieldAlert } from "./studioIcons";
import { useLayoutEffect, useMemo, useState, type RefObject } from "react";
import { captionReadingVerdict, type CaptionReadabilityReport } from "./captionReadability";
import { deliveryCaptionCue, revealDeliverySection, sameDeliveryCaptionCue, type DeliveryCaptionTarget, type DeliveryCaptionResume } from "./deliveryNavigation";
import type { DeliverableProfile, Project, TranscriptSegment } from "./types";
import "./caption-readability.css";
import { Button } from "./ui";

const LABEL:Record<string,string>={
  SELECT_VOICE:"Select voice", NO_TRANSCRIPT:"Transcript needed",
  VOICE_TRANSCRIPT_MISSING:"Voice transcript missing",
  VOICE_SOURCE_NOT_ADMITTED:"Voice source not found",
  UNKNOWN_CUT_SCENE:"Missing cut scene", DUPLICATE_CUT_SCENE:"Duplicate scene",
  REORDERED_CUT:"Cut order", EMPTY_CUT:"Empty cut",
  INVALID_TIMING:"Invalid time", CROSSES_CUT:"Cut boundary",
  OUTSIDE_SCENES:"Outside scene", EMPTY_CAPTION:"Empty caption",
  UNKNOWN_ALIGNMENT:"Unknown alignment", STALE_MEASURED_SOURCE:"Voice source changed",
  BRIEF_DISPLAY:"Brief exposure", LONG_DISPLAY:"Long exposure",
  MANY_LINES:"Too many lines", LONG_LINE:"Long line",
  FAST_READING:"Fast reading", OVERLAPPING_CAPTIONS:"Caption overlap",
  BURN_IN_NOT_REVIEWED:"Native burn-in needed",
  EMPHASIS_FORMAT_UNSUPPORTED:"Caption style format", EMPHASIS_SOURCE_CONFLICT:"Caption emphasis source",
};

export default function CaptionReadabilityReview({
  project, profile, saved, report, sectionRef, onOpenAudio, resume,
}: {
  project: Project; profile: DeliverableProfile;
  saved: DeliverableProfile | null; report: CaptionReadabilityReport | null;
  sectionRef: RefObject<HTMLElement | null>;
  onOpenAudio: (target: DeliveryCaptionTarget) => void;
  resume?: DeliveryCaptionResume;
}) {
  const visibleFindings = report?.findings.slice(0, 18) ?? [];
  const segments = useMemo(() => new Map(project.audio.transcript.map(segment => [segment.id, segment])),
    [project.audio.transcript]);
  const firstCue = resume?.firstCue;
  const returnTarget = firstCue && firstCue.profileId === profile.id && report?.verdict !== "CAPTIONS_DISABLED"
    && report?.voiceTrackId === firstCue.takeId && segments.get(firstCue.segmentId)?.voice_track_id === firstCue.takeId
    ? firstCue : resume?.target;
  const [reviewed, setReviewed] = useState(returnTarget?.kind === "cue" ? returnTarget : undefined);
  const reviewedProfileMissing = reviewed && !project.deliverables.some(savedProfile => savedProfile.id === reviewed.profileId);
  const reviewedForProfile = reviewed?.profileId === profile.id ? reviewed : undefined;
  const reviewedCue = reviewedForProfile && segments.get(reviewedForProfile.segmentId);
  const reviewedInTake = reviewedCue && reviewedCue.voice_track_id === reviewed?.takeId;
  const reviewedSourceChanged = reviewed && reviewedCue && !sameDeliveryCaptionCue(reviewedCue, reviewed);
  const stillFlagged = reviewedCue && visibleFindings.some(finding => finding.segmentId === reviewedCue.id);
  useLayoutEffect(() => {
    const section = sectionRef.current;
    const details = section?.querySelector("details");
    const target = returnTarget;
    if (!resume || !target || !section || !details) return;
    details.open = true;
    let action = null;
    if (target.kind === "cue") {
      setReviewed(target);
      if (target.profileId === profile.id) {
        const cue = CSS.escape(target.segmentId);
        const code = CSS.escape(target.code);
        action = section.querySelector<HTMLElement>(`[data-caption-cue="${cue}"][data-caption-code="${code}"]`)
          ?? section.querySelector<HTMLElement>(`[data-caption-cue="${cue}"]`);
      }
    } else if (target.profileId === profile.id) {
      action = section.querySelector<HTMLElement>("[data-caption-transcript]");
    }
    revealDeliverySection(action ?? section);
    resume.onResumed();
  }, [resume, returnTarget, sectionRef, profile.id]);
  const openCue = (segment: TranscriptSegment, code: string) => onOpenAudio(deliveryCaptionCue(profile.id, segment, code));
  const dirty=!!saved && JSON.stringify(profile)!==JSON.stringify(saved);
  const verdict = captionReadingVerdict(report);
  const takeId = report?.voiceTrackId ?? (report?.findings.some(finding => finding.code === "NO_TRANSCRIPT")
    ? project.audio.active_voice_track_id : null);
  const take = project.audio.voice_tracks.find(track => track.id === takeId);
  return <section ref={sectionRef} tabIndex={-1} className="caption-reading-preflight" aria-label="Caption reading preflight">
    <details>
      <summary>
        <BookOpenText size={15} aria-hidden="true"/>
        <strong>Caption reading review</strong>
        <span className="caption-reading-result">{verdict}</span>
      </summary>
      <div className="caption-reading-body">
        <div className="caption-reading-provenance">
          <span>{profile.name}</span>
          <span>{dirty ? "Unsaved profile draft" : "Saved profile"} at r{project.revision}</span>
        </div>
        {reviewedProfileMissing && <p className="caption-reading-empty" role="status">
          The original output profile is unavailable. This check shows the selected profile.
        </p>}
        {!reviewedProfileMissing && reviewedForProfile && !reviewedCue && <p className="caption-reading-empty" role="status">
          The selected cue is no longer saved.
        </p>}
        {reviewedSourceChanged && <p className="caption-reading-empty" role="status">
          The cue has changed. This check shows the current saved source.
        </p>}
        {reviewedInTake && !stillFlagged && <div className="caption-reading-finding">
          <strong>Reviewed cue</strong>
          <p>{reviewedCue.text}</p>
          <Button size="compact" className="button compact"
            data-caption-cue={reviewedCue.id} data-caption-code={reviewed?.code}
            onClick={() => openCue(reviewedCue, reviewed?.code ?? "")}>Edit cue in Audio</Button>
        </div>}
        {report===null ? <>
          <div className="caption-reading-empty" role="status">
            Source time or data exceeded a bounded analysis; no caption assessment was made.
          </div>
        </> : <>
          {report.verdict === "CAPTIONS_DISABLED" && <p className="caption-reading-intro">This profile has captions disabled.</p>}
          {report.verdict!=="CAPTIONS_DISABLED" && <>
            <div className="caption-reading-metrics">
              <span><strong>{report.selectedSegments}</strong> {report.selectedSegments === 1 ? "cue" : "cues"}</span>
              {report.inspectedSegments !== report.selectedSegments && <span><strong>{report.inspectedSegments}</strong> inspected</span>}
              {report.blocks > 0 && <span><strong>{report.blocks}</strong> structural</span>}
              {report.reviews > 0 && <span><strong>{report.reviews}</strong> editorial</span>}
            </div>
            <div className="caption-reading-findings" aria-label="Caption findings">
              {visibleFindings.length > 0 && <ol>
                {visibleFindings.map((finding,i) => {
                  const Icon = finding.severity === "block" ? AlertTriangle : CircleHelp;
                  const segment = finding.segmentId ? segments.get(finding.segmentId) : undefined;
                  return <li key={finding.code+"-"+finding.segmentId+"-"+i}
                    className={"caption-reading-finding "+finding.severity}>
                    <div className="caption-reading-finding-header">
                      <Icon size={13} aria-hidden="true"/>
                      <strong>{LABEL[finding.code]??finding.code.replaceAll("_"," ")}</strong>
                      <span>{finding.severity==="block"?"Correction":"Review"}</span>
                    </div>
                    <p>{finding.detail}</p>
                    {finding.excerpt && <blockquote>{finding.excerpt}</blockquote>}
                    {finding.sourceStartMs!==null &&
                      <small className="mono">Source {Math.floor(finding.sourceStartMs/1000)}.{String(finding.sourceStartMs%1000).padStart(3,"0")}s</small>}
                    {segment && <Button size="compact" className="button compact"
                      data-caption-cue={segment.id} data-caption-code={finding.code}
                      aria-label={"Edit cue in Audio: " + (finding.excerpt ?? segment.text.slice(0, 100))}
                      onClick={() => openCue(segment, finding.code)}>Edit cue in Audio</Button>}
                  </li>;
                })}
              </ol>}
              {report.findings.length>18 && <p className="caption-reading-more">
                {report.findings.length-18} more findings in the current bounded report.
              </p>}
              {report.findingsTruncated && <p className="caption-reading-more">
                Additional source findings exceed the display budget; review the transcript in Audio.
              </p>}
            </div>
          </>}
          {!reviewedInTake && <div className="caption-reading-foot">
            <Button className="button" data-caption-transcript onClick={() =>
              onOpenAudio({ kind: "transcript", profileId: profile.id, takeId: take?.id ?? null })}>
              <FileText size={13} aria-hidden="true"/> Review transcript in Audio
            </Button>
          </div>}
          {report.verdict !== "CAPTIONS_DISABLED" && <div className="caption-reading-truth">
            <ShieldAlert size={15} aria-hidden="true"/>
            <p>Native placement and readability require separate review.</p>
          </div>}
        </>}
      </div>
    </details>
  </section>;
}
