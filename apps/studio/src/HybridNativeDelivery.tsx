import { useRef, useState } from "react";
import { ChevronRight, CircleCheck, Play } from "./studioIcons";
import NativeAvReview from "./NativeAvReview";
import SavedMasterDelivery from "./SavedMasterDelivery";
import type {DeliveryProjectState} from "./deliveryProfileDraft";
import { jumpToDeliverySection, revealDeliverySection } from "./deliveryNavigation";
import { streamClockIssue, type HybridDeliveryAttempt, type HybridReceiptReview, type HybridSourcePreflight } from "./hybridNative";
import type {Project} from "./types";
import { Button } from "./ui";

export const hybridMasterSectionId = "delivery-hybrid-master";

export default function HybridNativeDelivery({
  project,deliverableId,canCheck,canRender,checking,attempt,source,
  runtimeIssue,blocked,currentProjectState,onCheck,onRender,onOpenAudio,onReviewVoice,onInspectJobs,savedMastersSectionId,
  receiptReview,onRecheckReceipts,onConfigureRuntime,
}:{
  project:Project;deliverableId:string;canCheck:boolean;canRender:boolean;checking:boolean;
  attempt:HybridDeliveryAttempt|null;source:HybridSourcePreflight|null;
  runtimeIssue:string|null;blocked:boolean;currentProjectState:()=>DeliveryProjectState;
  onCheck:()=>void;onRender:()=>void;onOpenAudio:()=>void;onReviewVoice?:()=>void;onInspectJobs?:()=>void;
  savedMastersSectionId?:string;
  receiptReview:HybridReceiptReview|null;onRecheckReceipts:()=>void;onConfigureRuntime?:()=>void;
}){
  const [reviewKey,setReviewKey]=useState<string|null>(null);
  const section = useRef<HTMLElement>(null);
  const result=attempt?.status==="completed"?attempt.result:null;
  const unresolvedReceipt = receiptReview === "unresolved" && !attempt;
  const unavailableReceipt = receiptReview === "unavailable" && !attempt;
  const hint=result?.saved_master??null;
  const clockIssue=streamClockIssue(result?.stream_clock);
  const key=hint?JSON.stringify([project.id,project.generation,project.revision,deliverableId,
    hint.mux_receipt_id,hint.master_sha256]):null;
  const reviewing=Boolean(key&&reviewKey===key);
  return <section ref={section} className="caption-export-panel" id={hybridMasterSectionId} tabIndex={-1} aria-label="Native hybrid master">
    <header><div><strong>Native hybrid master</strong>
      <span>Combine Motion Canvas and Manim with the original voice track in one MP4.</span></div></header>
    <details className="delivery-recovery">
      <summary><ChevronRight size={14} aria-hidden="true" /> Hybrid output requirements</summary>
      <p>Use one Manim scene next to one or more Motion Canvas scenes. Keep the scenes contiguous and
        frame-aligned, with a total duration of 1–6 seconds at 1920 × 1080 and 30 fps. The original stereo
        48 kHz WAV must match the cut length. Save the scene intent and profile before checking sources.</p>
    </details>
    <div className="delivery-editor-actions">
      <Button size="compact" className="button compact" disabled={!canCheck} onClick={onCheck}>
        {checking?"Checking hybrid sources...":"Check hybrid sources"}
      </Button>
      <Button variant="primary" className="button button-primary" disabled={!canRender} onClick={onRender}>
        <Play size={14}/>{attempt?.status==="dispatching"?"Creating hybrid master...":"Create hybrid master"}
      </Button>
      {onReviewVoice ? (
        <Button size="compact" className="button compact" disabled={blocked} onClick={onReviewVoice}>
          Review original voice
        </Button>
      ) : project.audio.voice_tracks.length > 0 ? (
        <a className="button compact" href="#delivery-voice-take" onClick={jumpToDeliverySection}>Choose original voice</a>
      ) : (
        <Button size="compact" className="button compact" onClick={onOpenAudio}>Open Audio</Button>
      )}
      {savedMastersSectionId && <a className="button compact" href={"#" + savedMastersSectionId}
        onClick={jumpToDeliverySection}>Saved MP4s</a>}
    </div>
    {source&&<p role="status"><CircleCheck size={14} aria-hidden="true"/>
      {" "}{source.source_count} sources checked for {(source.frame_count/source.fps_num).toFixed(2)} s of video. Creating the master requires your render permission.
    </p>}
    {runtimeIssue && <>
      <p className="delivery-truth-note">{runtimeIssue}</p>
      {onConfigureRuntime && <div className="delivery-editor-actions">
        <Button size="compact" className="button compact" onClick={onConfigureRuntime}>
          Configure Semwright runtime
        </Button>
      </div>}
    </>}
    {attempt?.status==="dispatching"&&<p role="status">
      The original operation is in progress. Its result will remain in Jobs and saved masters.
    </p>}
    {receiptReview === "checking" && !attempt && <p role="status">Checking original receipts…</p>}
    {unresolvedReceipt && <div className="portable-message error" role="alert">
      <strong>Original outcome is unknown.</strong>
    </div>}
    {unavailableReceipt && <p className="delivery-truth-note warning" role="alert">Studio could not read the local production receipts.</p>}
    {attempt?.status === "stopped" && <>
      <div className="portable-message error" role="alert">
        <strong>{attempt.failure.status === "unknown" ? "Original outcome is unknown." : "The original operation stopped."}</strong>
      </div>
      <details className="delivery-recovery">
        <summary><ChevronRight size={14} aria-hidden="true" /> Operation details</summary>
        <p>{attempt.failure.message}</p>
      </details>
    </>}
    {(unresolvedReceipt || unavailableReceipt || (onInspectJobs && (attempt?.status === "dispatching" || attempt?.status === "stopped"))) && (
      <div className="delivery-editor-actions">
        {onInspectJobs && !unavailableReceipt && <Button size="compact" className="button compact"
          onClick={onInspectJobs}>Open production jobs</Button>}
        {(unresolvedReceipt || unavailableReceipt) && <Button size="compact" className="button compact"
          onClick={() => {
            if (section.current) revealDeliverySection(section.current);
            onRecheckReceipts();
          }}>Recheck original receipts</Button>}
      </div>
    )}
    {result&&<>
      <div className="portable-plan" aria-label="Completed original hybrid master" role="status">
        <div><span>Saved source</span><strong>r{result.revision}</strong></div>
        <div><span>Duration</span><strong>{(result.frame_count/result.fps_num).toFixed(2)} s</strong></div>
        <div><span>Video and audio</span><strong>H.264/AAC</strong></div>
        <div><span>Original SHA-256</span><code>{result.master_sha256}</code></div>
      </div>
      {result.review_warning&&<p role="status">{result.review_warning}</p>}
      {hint&&<Button size="compact" className="button compact" onClick={()=>setReviewKey(reviewing?null:key)}>
        {reviewing?"Close hybrid original review":"Review completed hybrid original"}
      </Button>}

      {clockIssue
        ? !reviewing && <p className="delivery-truth-note" role="status"><strong>Review only.</strong> {clockIssue}</p>
        : <p className="delivery-truth-note">Review the picture and sound before delivery. Export requires a separate destination permission.</p>}
    </>}
    {reviewing&&hint&&<>
      <NativeAvReview project={project} muxReceiptHint={hint} deliverableId={deliverableId}
        masterSha256={hint.master_sha256} initialHybridClock={result?.stream_clock}
        savedDelivery={<SavedMasterDelivery key={key!} project={project} deliverableId={deliverableId} hint={hint}
          blocked={blocked} currentProjectState={currentProjectState}/>}/>
    </>}
  </section>;
}
