import { useState, type Ref } from "react";
import { FolderOpen } from "./studioIcons";
import type { PaidGenerationJob } from "./paidGenerationTypes";
import type { Asset, Project } from "./types";
import { DisclosureChevron } from "./ui";

export type GenerationResultDraft = { reviewer: string; note: string; batchCap: string };
export type GenerationMediaView = { jobId: string; assetId: string | null; draft: GenerationResultDraft };

export function generationOutputAsset(project: Project, job: PaidGenerationJob): Asset | undefined {
  const prefix = job.spec.kind === "image" ? "image/" : job.spec.kind === "tts" ? "audio/" : "video/";
  if (!job.reported_output_sha256) return undefined;
  return project.assets.find(asset => asset.content_sha256 === job.reported_output_sha256 &&
    asset.media_type.startsWith(prefix) && (!job.admitted_output_asset_id || asset.id === job.admitted_output_asset_id));
}

type Props = {
  project: Project;
  job: PaidGenerationJob;
  busy: boolean;
  canReview: boolean;
  resume?: GenerationMediaView;
  mediaLauncher?: Ref<HTMLButtonElement>;
  onOpenMedia: (view: GenerationMediaView) => void;
  onReview: (job: PaidGenerationJob, draft: GenerationResultDraft) => void;
  onReviewBatch: (job: PaidGenerationJob, cap: string) => void;
};

export default function GenerationOutputReview({ project, job, busy, canReview, resume, mediaLauncher,
  onOpenMedia, onReview, onReviewBatch }: Props) {
  const [draft, setDraft] = useState<GenerationResultDraft>(() => resume?.draft ?? { reviewer:"", note:"", batchCap:"" });
  const asset = generationOutputAsset(project, job);
  const admit = job.state === "provider_reported_success";
  const approve = job.state === "output_admitted" && job.spec.scope.kind === "pilot";
  const batch = job.state === "pilot_approved" && job.spec.scope.kind === "pilot";
  return <div className="production-record-action">
    <strong>Reported output</strong>
    <p>{asset?.name ?? "Import the original file with the reported fingerprint."}</p>
    {canReview && <div className="production-button-row">
      <button type="button" ref={mediaLauncher} className="secondary-button" disabled={busy}
        onClick={() => onOpenMedia({jobId:job.spec.id,assetId:asset?.id ?? null,draft})}>
        <FolderOpen size={14} aria-hidden="true"/> {asset ? "Open original in Media" : "Import in Media"}
      </button>
    </div>}
    {canReview && asset && (admit || approve) && <>
      <label className="production-field"><span>Reviewer</span>
        <input aria-label="Reviewer" value={draft.reviewer} maxLength={200} disabled={busy}
          onChange={event => setDraft({...draft,reviewer:event.target.value})}/>
      </label>
      <label className="production-field"><span>{admit ? "Intended use" : "Approval rationale"}</span>
        <textarea aria-label={admit ? "Intended use" : "Approval rationale"} rows={2} value={draft.note} maxLength={1600} disabled={busy}
          onChange={event => setDraft({...draft,note:event.target.value})}/>
      </label>
      <div className="production-button-row">
        <button type="button" className="secondary-button"
          disabled={busy || !draft.reviewer.trim() || !draft.note.trim()}
          onClick={() => onReview(job,draft)}>{admit ? "Review output admission" : "Review pilot approval"}</button>
      </div>
    </>}
    {canReview && asset && batch && <>
      <label className="production-field"><span>New batch variant cap (USD)</span>
        <input aria-label="New batch variant cap (USD)" value={draft.batchCap} inputMode="decimal" disabled={busy}
          onChange={event => setDraft({...draft,batchCap:event.target.value})}/>
      </label>
      <div className="production-button-row">
        <button type="button" className="secondary-button" disabled={busy || !draft.batchCap.trim()}
          onClick={() => onReviewBatch(job,draft.batchCap)}>Review batch variant</button>
      </div>
    </>}
    <details>
      <summary><DisclosureChevron />Output fingerprint</summary>
      <p>{job.reported_output_sha256}</p>
    </details>
  </div>;
}
