import {useEffect,useRef,useState} from 'react';
import './narration-review.css';
import {BookOpenCheck,GitCompareArrows,LockKeyhole} from 'lucide-react';
import type {Project,Change,TranscriptSegment} from './types';
import type {NarrationSourceSnapshot,NarrationReplacementImpact,NarrationTimelineReview} from './narrationReviewTypes';
import {nativeNarrationReplacementImpact,nativeNarrationSourceSnapshot} from './api';

const reason=(value:unknown)=>value instanceof Error?value.message:String(value);
const decisionOwner=(project:Project)=>JSON.stringify([project.id,project.generation,project.active_branch]);
const segmentPageSize=20;

function SegmentValue({segment}:{segment:TranscriptSegment|undefined}){
  if(!segment)return <p>Absent from this take</p>;
  return <>
    <p>{segment.text}</p>
    <p className="production-help">[{segment.start.num}/{segment.start.den}, {segment.end.num}/{segment.end.den}) s</p>
  </>;
}

function NarrationSegmentChanges({project,baseline,ids}:{
  project:Project;baseline:NarrationSourceSnapshot;ids:readonly string[];
}){
  const [page,setPage]=useState(0);
  const first=page*segmentPageSize;
  const before=new Map(baseline.transcript.map(segment=>[segment.id,segment]));
  const after=new Map(project.audio.transcript
    .filter(segment=>segment.voice_track_id===project.audio.active_voice_track_id)
    .map(segment=>[segment.id,segment]));
  return <section aria-label="Changed narration segments" className="audio-narration-source-evidence">
    <h4>Changed narration segments</h4>
    <ul>{ids.slice(first,first+segmentPageSize).map(id=><li key={id}>
      <dl>
        <dt>Saved revision {baseline.revision}</dt><dd><SegmentValue segment={before.get(id)}/></dd>
        <dt>Current revision {project.revision}</dt><dd><SegmentValue segment={after.get(id)}/></dd>
      </dl>
    </li>)}</ul>
    {ids.length>segmentPageSize&&<div className="audio-row-actions">
      <button type="button" className="button button-secondary" disabled={page===0}
        onClick={()=>setPage(page-1)}>Previous narration segments</button>
      <span>{first+1}–{Math.min(first+segmentPageSize,ids.length)} of {ids.length}</span>
      <button type="button" className="button button-secondary" disabled={first+segmentPageSize>=ids.length}
        onClick={()=>setPage(page+1)}>Next narration segments</button>
    </div>}
  </section>;
}

export default function NarrationTakeReview({
  project,desktopMode,commit
}:{
  project:Project;desktopMode:boolean;commit:(change:Change)=>Promise<Project>
}){
  const [baseline,setBaseline]=useState<NarrationSourceSnapshot|null>(null);
  const [savedRevision,setSavedRevision]=useState("");
  const [impact,setImpact]=useState<NarrationReplacementImpact|null>(null);
  const [timelineReview,setTimelineReview]=useState<NarrationTimelineReview|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null);
  const [recordableSha,setRecordableSha]=useState<string|null>(null);
  const [recordedReviewer,setRecordedReviewer]=useState('');
  const [recordedReason,setRecordedReason]=useState('');
  const [confirmed,setConfirmed]=useState(false);
  const [decision,setDecision]=useState<{owner:string;revision:number;text:string;confirmed:boolean}|null>(null);
  const owner=decisionOwner(project),latestOwner=useRef(owner);
  latestOwner.current=owner;
  const sourceScope=[project.id,project.generation,project.revision].join(':');
  const latest=useRef(sourceScope);latest.current=sourceScope;
  const serial=useRef(0);
  const locked=project.production_design?.narration_take_lock??null;
  const earlierRevision=/^(0|[1-9][0-9]*)$/.test(savedRevision)?Number(savedRevision):NaN;
  const canLoadEarlier=Number.isSafeInteger(earlierRevision)&&earlierRevision<project.revision;
  // A cross-project source must never migrate into another owner's take review.
  useEffect(()=>{
    setBaseline(null);setImpact(null);setTimelineReview(null);setError(null);setRecordableSha(null);
    serial.current++;setBusy(false);setDecision(null);
    setRecordedReviewer('');setRecordedReason('');setConfirmed(false);setSavedRevision("");
  },[project.id,project.generation]);
  useEffect(()=>{serial.current++;setBusy(false);setImpact(null);setTimelineReview(null);setError(null);setRecordableSha(null);setConfirmed(false);},[project.revision]);
  const capture=async(sourceRevision?:number)=>{
    const ticket=++serial.current;
    setBusy(true);setError(null);setImpact(null);setTimelineReview(null);setConfirmed(false);
    try{
      const result=await nativeNarrationSourceSnapshot(project,sourceRevision);
      if(ticket!==serial.current||latest.current!==sourceScope)return;
      if(result.source.project_id!==project.id||
         result.source.generation!==project.generation||
         result.project_revision!==project.revision||
         result.source.revision!==(sourceRevision??project.revision)||
         result.source.human_owner_lock_authenticated){
        throw new Error('Narration source snapshot did not match the selected editorial revision.');
      }
      setBaseline(result.source);
      setRecordableSha(result.recordable_source_verified?result.recordable_content_sha256:null);
      if(result.recorded_take?.source_content_sha256 && locked
        && result.recorded_take.source_content_sha256!==locked.source_content_sha256)
        throw new Error('Readback of persisted narration approval differs from this project snapshot.');
    }catch(failure){if(ticket===serial.current&&latest.current===sourceScope)setError(reason(failure));}
    finally{if(ticket===serial.current&&latest.current===sourceScope)setBusy(false);}
  };
  const compare=async()=>{
    if(!baseline)return;
    const ticket=++serial.current;
    setBusy(true);setError(null);setImpact(null);setTimelineReview(null);
    try{
      const next=await nativeNarrationReplacementImpact(project,baseline);
      if(ticket!==serial.current||latest.current!==sourceScope)return;
      if(next.impact.previous_source_sha256!==baseline.exact_content_sha256||
         next.impact.next_project_revision!==project.revision||
         next.applied||next.source_locked||next.media_or_captions_rendered){
        throw new Error('Narration impact preview attempted to claim unexpected edit or approval authority.');
      }
      if(next.timeline_review.project_id!==project.id||
         next.timeline_review.generation!==project.generation||
         next.timeline_review.current_revision!==project.revision||
         next.timeline_review.exact_source_sha256!==next.impact.candidate_source_sha256||
         next.timeline_review.project_mutated||next.timeline_review.media_rendered||
         next.timeline_review.human_approved){
        throw new Error('Narration placement review belongs to another source or falsely claims execution/approval.');
      }
      setTimelineReview(next.timeline_review);
      setImpact(next.impact);
    }catch(failure){if(ticket===serial.current&&latest.current===sourceScope)setError(reason(failure));}
    finally{if(ticket===serial.current&&latest.current===sourceScope)setBusy(false);}
  };
  const commitNarration=async(kind:'record'|'release')=>{
    const ticket=++serial.current;
    setBusy(true);setError(null);setDecision(null);
    try{
      if(!desktopMode||!confirmed||recordedReviewer.trim().length<2||!recordedReason.trim())
        throw new Error('An explicit local editorial review, reviewer label and reason are required.');
      const reviewer=recordedReviewer.trim();
      const rationale=recordedReason.trim();
      let change:Change;
      if(kind==='record'){
        if(locked||!baseline||!recordableSha||baseline.revision!==project.revision)
          throw new Error('Review the current eligible measured narration source before recording the decision.');
        change={type:'record_narration_take',expected_source_sha256:recordableSha,
          expected_project_revision:project.revision,reviewer,reason:rationale};
      }else{
        if(!locked)throw new Error('There is no recorded narration decision to release.');
        change={type:'release_narration_take',expected_source_sha256:locked.source_content_sha256,reviewer,reason:rationale};
      }
      setConfirmed(false);
      const saved=await commit(change);
      if(latestOwner.current!==owner||decisionOwner(saved)!==owner)return;
      const protection=saved.production_design?.narration_take_lock??null;
      const matches=kind==='release' ? protection===null
        : protection!==null && protection.source_project_revision===project.revision
          && protection.source_content_sha256===recordableSha && protection.voice_track_id===baseline?.voice_track.id
          && protection.voice_asset_id===baseline?.voice_track.asset_id
          && protection.voice_asset_sha256===baseline?.voice_track.source_sha256
          && protection.recorded_reviewer===reviewer && protection.recorded_reason===rationale;
      const confirmedResult=saved.revision===project.revision+1&&matches;
      const text=confirmedResult
        ? 'Narration source '+(kind==='record'?'protected':'released')+' at revision '+saved.revision+'.'
        : 'The returned revision did not confirm this narration source decision. Review the saved project.';
      setDecision({owner,revision:saved.revision,text,confirmed:confirmedResult});
    }catch(failure){if(ticket===serial.current&&latest.current===sourceScope)setError(reason(failure));}
    finally{if(ticket===serial.current&&latest.current===sourceScope)setBusy(false);}
  };
  return <details className="audio-narration-source-review">
    <summary><LockKeyhole size={15}/> Narration take · source and edit-dependency review</summary>
    <p className="production-help">Inspect the measured voice, transcript and cues of a saved project revision. Record source protection only after reviewing the current revision and confirming the decision below.</p>
    {!desktopMode&&<p className="production-help">The browser demo cannot invent a measured or approved source take.</p>}
    <div className="audio-row-actions">
      <button type="button" className="button button-secondary"
        disabled={!desktopMode||busy||!project.audio.active_voice_track_id}
        onClick={()=>void capture()}><BookOpenCheck size={14}/>
        {baseline?'Select current source as new baseline':'Review measured source baseline'}</button>
      <button type="button" className="button button-secondary"
        disabled={!desktopMode||busy||!baseline||
          baseline.project_id!==project.id||
          baseline.generation!==project.generation||
          baseline.revision>=project.revision}
        onClick={()=>void compare()}><GitCompareArrows size={14}/> Compare newer revision</button>
    </div>
    {desktopMode&&project.revision>0&&<div className="audio-row-actions">
      <label className="production-field"><span>Saved narration revision</span>
        <input value={savedRevision} inputMode="numeric" maxLength={16} disabled={busy}
          onChange={event=>setSavedRevision(event.target.value)}/>
      </label>
      <button type="button" className="button button-secondary" disabled={busy||!canLoadEarlier}
        onClick={()=>void capture(earlierRevision)}>Load saved narration baseline</button>
      <span className="production-help">Use an earlier revision from History with a verified saved original.</span>
    </div>}
    {locked&&<section className="audio-narration-source-evidence" aria-label="Recorded and protected narration source">
      <p><strong>Recorded source content protection</strong> · approved from revision {locked.source_project_revision}</p>
      <p>Reviewer label: {locked.recorded_reviewer} · {locked.recorded_reason}</p>
      <p className="mono">Locked source {locked.source_content_sha256.slice(0,16)}…</p>
      <p>Voice, transcript and source-linked cues are protected from edits until a separate explicit release. The mix remains editable. Reviewer identity is not independently authenticated; media quality and publication remain unapproved.</p>
    </section>}
    {desktopMode&&(baseline?.revision===project.revision||locked)&&<section className="audio-narration-source-evidence" aria-label="Record or release source content decision">
      <p><strong>{locked?'Release recorded source for new editorial changes':'Record current original narration source'}</strong></p>
      {!locked&&!recordableSha&&<p className="production-help">Cannot record: original voice asset, manual/high-confidence timing or source cues lack complete admissible evidence. Correct the native source, then review again.</p>}
      <label className="production-field"><span>Reviewer label (recorded, not identity proof)</span>
        <input value={recordedReviewer} maxLength={200} disabled={busy}
          onChange={event=>{setRecordedReviewer(event.target.value);setConfirmed(false);}}/>
      </label>
      <label className="production-field"><span>{locked?'Why release this source?':'Why preserve these exact voice words and timing?'}</span>
        <textarea value={recordedReason} rows={2} maxLength={2000} disabled={busy}
          onChange={event=>{setRecordedReason(event.target.value);setConfirmed(false);}}/>
      </label>
      <label className="production-check">
        <input type="checkbox" checked={confirmed} disabled={busy}
          onChange={event=>setConfirmed(event.target.checked)}/>
        I am recording a deliberate editorial source decision. This is not an authenticated signature or permission to publish.
      </label>
      <button type="button" className="button button-secondary"
        disabled={busy||!confirmed||!recordedReviewer.trim()||!recordedReason.trim()||
          (!locked&&(!recordableSha||!baseline||baseline.revision!==project.revision))}
        onClick={()=>void commitNarration(locked?'release':'record')}>
        <LockKeyhole size={14}/> {locked?'Release exact recorded source':'Record and protect this source revision'}
      </button>
    </section>}
    {decision?.owner===owner&&decision.revision===project.revision&&
      <p role={decision.confirmed?"status":"alert"} className="production-help">{decision.text}</p>}
    {error&&<p className="portable-message error" role="alert">{error}</p>}
    {baseline&&<section className="audio-narration-source-evidence" aria-label="Original narration source snapshot">
      <p><strong>Original source revision {baseline.revision}</strong> · {baseline.voice_track.label}</p>
      <p className="mono">Source {baseline.exact_content_sha256.slice(0,16)}… · imported audio {baseline.voice_track.source_sha256.slice(0,16)}…</p>
      <p>{baseline.transcript.length} measured/manual segments · {baseline.cues.length} related cues · {baseline.timing_review.replaceAll('_',' ').toLowerCase()}</p>
      <p>Owner lock: not authenticated · imported audio decode in this comparison: not performed</p>
    </section>}
    {impact&&<section className="audio-narration-source-impact" aria-label="Narration edit impact">
      <p><strong>Source impact: revision {impact.previous_project_revision} → {impact.next_project_revision}</strong></p>
      <p>{impact.changed_segment_ids.length} changed transcript segments · {impact.changed_cue_ids.length} affected cues · original voice file {impact.voice_media_replaced?'replaced':'unchanged'}</p>
      {baseline&&impact.changed_segment_ids.length>0&&<NarrationSegmentChanges
        key={impact.previous_source_sha256+":"+impact.candidate_source_sha256}
        project={project} baseline={baseline} ids={impact.changed_segment_ids}/>}
      <p>{impact.caption_timing_invalidation.replaceAll('_',' ')}. {impact.cuts_broll_invalidation.replaceAll('_',' ')}.</p>
      <p>{impact.sound_mix_invalidation.replaceAll('_',' ')}. Scene dependency validation: not run.</p>
      {timelineReview&&<section className="audio-narration-source-evidence" aria-label="Narration source dependency map">
        <strong>Source-bound dependency review · no edits applied</strong>
        <p>Local transcript or cue overlaps: {timelineReview.locally_overlapping_scene_ids.length?
            timelineReview.locally_overlapping_scene_ids.map(id=>
              project.scenes.find(scene=>scene.id===id)?.name??id.slice(0,8)).join(', '):
            'none demonstrated'}</p>
        <p>All {timelineReview.scene_ids_requiring_cut_review.length} scenes require a cut review; all {timelineReview.scene_ids_requiring_broll_review.length} require a B-roll continuity review because indirect temporal effects remain unknown.</p>
        <p>{timelineReview.deliverable_ids_requiring_caption_review.length} caption-enabled delivery profiles require fresh review.</p>
        <p>Changes to transitions, captions, B-roll, audio and encoder output have not been executed. Review the full project before publication.</p>
      </section>}
      <p>No replacement was committed here. Original words and cues remain available for human comparison; publication and approval are still separate decisions.</p>
    </section>}
  </details>;
}
