import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AudioLines, ChevronRight } from "./studioIcons";
import {readOriginalVoiceAudition} from "./api";
import {voiceAuditionSource} from "./voiceAudition";
import {audioReviewScope, buildAudioReviewClock, type AudioReviewActions} from "./audioReviewClock";
import {useLocalAudioElement} from "./audioReviewPlayback";
import type {Project} from "./types";
import { Button } from "./ui";

/** Review any retained measured take without selecting it for the project,
 * changing its transcript, or claiming native mix / mastering evidence. */
export default function VoiceTakeAudition({ project, desktopMode, audioReview, reviewTakeId }: {
  project: Project;
  desktopMode: boolean;
  audioReview?: AudioReviewActions;
  reviewTakeId?: string;
}) {
  const player=useLocalAudioElement();
  const [trackId,setTrackId]=useState(()=>reviewTakeId??project.audio.active_voice_track_id??project.audio.voice_tracks[0]?.id??"");
  const [attested,setAttested]=useState<string|null>(null);
  const [preview,setPreview]=useState<{scope:string;url:string;wav:Blob}|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const [expanded,setExpanded]=useState(Boolean(reviewTakeId));
  const toggle = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!reviewTakeId) return;
    toggle.current?.scrollIntoView({ block: "start", inline: "nearest" });
    toggle.current?.focus({ preventScroll: true });
  }, [reviewTakeId]);
  const running=useRef(false),mounted=useRef(true),serial=useRef(0);
  const track=project.audio.voice_tracks.find(item=>item.id===trackId);
  const scope=JSON.stringify([project.id,project.generation,project.active_branch,project.revision,
    trackId,track?.source_sha256??null]);
  const latest=useRef(scope);latest.current=scope;
  const confirmed=attested===scope;
  let blocker:string|null=null;
  if(!desktopMode)blocker="Original take listening requires the desktop runtime.";
  else try{voiceAuditionSource(project,trackId);}
  catch(reason){blocker=reason instanceof Error?reason.message:String(reason);}
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;serial.current++;};},[]);
  useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview.url);},[preview]);
  useEffect(()=>{
    serial.current++;setAttested(null);setPreview(null);setError(null);
  },[scope,desktopMode,expanded]);
  const load=async()=>{
    if(!expanded||blocker||!confirmed||running.current)return;
    running.current=true;setBusy(true);setPreview(null);setError(null);
    const ticket=++serial.current,originalScope=scope;
    try{
      const bytes=await readOriginalVoiceAudition(project,trackId,true);
      if(!mounted.current||serial.current!==ticket||latest.current!==originalScope)return;
      const owned=new Uint8Array(bytes.length);owned.set(bytes);
      const wav=new Blob([owned.buffer],{type:"audio/wav"});
      setPreview({scope:originalScope,url:URL.createObjectURL(wav),wav});
    }catch(reason){
      if(mounted.current&&serial.current===ticket&&latest.current===originalScope)
        setError(reason instanceof Error?reason.message:String(reason));
    }finally{running.current=false;if(mounted.current)setBusy(false);}
  };
  const current=expanded&&desktopMode&&preview?.scope===scope?preview:null;
  const linked = audioReview?.active?.kind === "voice" && audioReview.active.sourceId === trackId;
  const invalidateReview=()=>audioReview?.invalidate({kind:"voice",sourceId:trackId});
  let reviewProblem:string|null=null;
  try{buildAudioReviewClock(project,{kind:"voice",sourceId:trackId});}
  catch(reason){reviewProblem=reason instanceof Error?reason.message:String(reason);}
  return <section className="audio-editor-section voice-take-audition" aria-label="Original voice take listening">
    <Button ref={toggle} className="button button-secondary" aria-expanded={expanded}
      onClick={()=>{invalidateReview();serial.current++;setExpanded(v=>!v);setPreview(null);setAttested(null);}}>
      <AudioLines size={15} aria-hidden="true"/> Listen to an original voice take
    </Button>
    {expanded&&<div className="voice-take-audition-options">
      <label className="production-field"><span>Take to listen to</span>
        <select aria-label="Take to listen to" value={track?.id??""} onChange={event=>{
          invalidateReview();serial.current++;setTrackId(event.target.value);setAttested(null);setPreview(null);setError(null);
        }}>
          <option value="">Select a measured take</option>
          {project.audio.voice_tracks.map(item=><option key={item.id} value={item.id}>
            {item.label}{item.id===project.audio.active_voice_track_id?" (active)":""}
          </option>)}
        </select>
      </label>
      <details className="detail-disclosure">
        <summary><ChevronRight size={14} aria-hidden="true" /> Source details</summary>
        {track && <p className="production-help">{track.sample_rate_hz.toLocaleString("en-US")} Hz,
          {" "}{track.channels} {track.channels === 1 ? "channel" : "channels"}. SHA-256 {track.source_sha256.slice(0,16)}…</p>}
        <p className="production-help">Local playback supports PCM16 WAV, mono or stereo, 8–96 kHz, up to 180 seconds and 16 MiB.</p>
      </details>
      {blocker&&<p role="status" className="production-help">{blocker}</p>}
      <label className="production-check"><input type="checkbox" aria-label="Confirm original take listening rights"
        checked={confirmed} disabled={!!blocker||busy}
        onChange={event=>{invalidateReview();serial.current++;setPreview(null);setError(null);setAttested(event.target.checked?scope:null);}}/>
        I have permission to listen to this take locally.
      </label>
      <Button variant="primary" className="button button-primary" disabled={!!blocker||!confirmed||busy}
        onClick={()=>void load()}>{busy?"Reading verified take…":"Load original take for playback"}</Button>
      {error&&<p role="alert" className="portable-message error">{error}</p>}
      {current&&<section aria-label="Verified original take playback" className="audio-narration-source-evidence">
        <strong>Exact original source WAV</strong>
        {!linked && <audio aria-label="Original take playback" ref={player.bind} onPlay={player.claim} controls preload="none" src={current.url}
          onError={()=>{setPreview(null);setError("The local media decoder could not play this original WAV.");}}/>}
        {audioReview&&<div>
          <Button className="button button-secondary audio-linked-review-action" disabled={!linked && !!reviewProblem}
            onClick={event => {
              if (linked) { audioReview.focus?.(); return; }
              if (!current || reviewProblem) return;
              player.pause();
              audioReview.open({ kind: "voice", sourceId: trackId, scope: audioReviewScope(project),
                label: track?.label ?? "Active voice", wav: current.wav }, event.currentTarget);
            }}>
            {linked ? "Go to timeline audio review" : "Review active take on project timeline"}
          </Button>
          {reviewProblem&&<p role="status" className="production-help">{reviewProblem}</p>}
        </div>}
        <p className="production-help">Local source playback only. No independent speech, loudness, or final audiovisual approval.</p>
      </section>}
    </div>}
  </section>;
}
