import {useEffect,useMemo,useRef,useState} from "react";
import {AudioLines} from "lucide-react";
import {readOriginalVoiceAudition} from "./api";
import {voiceAuditionSource} from "./voiceAudition";
import {audioReviewScope, buildAudioReviewClock, type AudioReviewActions, type AudioComparisonWindow} from "./audioReviewClock";
import {useLocalAudioElement} from "./audioReviewPlayback";
import type {Project} from "./types";

/** Review any retained measured take without selecting it for the project,
 * changing its transcript, or claiming native mix / mastering evidence. */
export default function VoiceTakeAudition({project,desktopMode,audioReview,comparison}:{
  project:Project;desktopMode:boolean;audioReview?:AudioReviewActions;comparison?:AudioComparisonWindow;
}){
  const player=useLocalAudioElement();
  const [trackId,setTrackId]=useState(()=>project.audio.active_voice_track_id??project.audio.voice_tracks[0]?.id??"");
  const [attested,setAttested]=useState<string|null>(null);
  const [preview,setPreview]=useState<{scope:string;url:string;wav:Blob}|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const [expanded,setExpanded]=useState(false);
  const running=useRef(false),mounted=useRef(true),serial=useRef(0);
  const track=project.audio.voice_tracks.find(item=>item.id===trackId);
  const scope=JSON.stringify([project.id,project.generation,project.active_branch,project.revision,
    trackId,track?.source_sha256??null,comparison?.donorBranchId,comparison?.sceneId]);
  const comparisonDonor = comparison?.donorBranchId, comparisonScene = comparison?.sceneId;
  const invalidate = useRef(audioReview?.invalidate);invalidate.current = audioReview?.invalidate;
  useEffect(() => {
    if (!comparisonDonor || !comparisonScene) return;
    return () => invalidate.current?.({kind:"voice",sourceId:trackId,
      comparison:{donorBranchId:comparisonDonor,sceneId:comparisonScene}});
  }, [trackId, comparisonDonor, comparisonScene]);
  const latest=useRef(scope);latest.current=scope;
  const confirmed=attested===scope;
  const blocker=useMemo(()=>{
    if(!desktopMode)return "Original take listening requires the desktop runtime.";
    try {
      if(comparisonDonor&&comparisonScene)buildAudioReviewClock(project,{kind:"voice",sourceId:trackId,
        comparison:{donorBranchId:comparisonDonor,sceneId:comparisonScene}});
      else voiceAuditionSource(project,trackId);
      return null;
    } catch(reason){return reason instanceof Error?reason.message:String(reason);}
  },[project,trackId,desktopMode,comparisonDonor,comparisonScene]);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;serial.current++;};},[]);
  useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview.url);},[preview]);
  useEffect(()=>{
    serial.current++;setAttested(null);setPreview(null);setError(null);
  },[scope,desktopMode,expanded]);
  const load=async()=>{
    if(!expanded||blocker||!confirmed||running.current)return;
    if(comparison)audioReview?.invalidate({kind:"voice",sourceId:trackId,comparison});
    running.current=true;setBusy(true);setPreview(null);setError(null);
    const ticket=++serial.current,originalScope=scope;
    try{
      const bytes=await readOriginalVoiceAudition(project,trackId,true);
      if(!mounted.current||serial.current!==ticket||latest.current!==originalScope)return;
      const owned=new Uint8Array(bytes.length);owned.set(bytes);
      const wav=new Blob([owned.buffer],{type:"audio/wav"});
      if (comparison) {
        audioReview?.open({kind:"voice",sourceId:trackId,scope:audioReviewScope(project),
          label:track?.label??"Shared active voice",wav,comparison});
      } else {
        setPreview({scope:originalScope,url:URL.createObjectURL(wav),wav});
      }
    }catch(reason){
      if(mounted.current&&serial.current===ticket&&latest.current===originalScope)
        setError(reason instanceof Error?reason.message:String(reason));
    }finally{running.current=false;if(mounted.current)setBusy(false);}
  };
  const current=expanded&&desktopMode&&preview?.scope===scope?preview:null;
  const invalidateReview=()=>audioReview?.invalidate({kind:"voice",sourceId:trackId,comparison});
  let reviewProblem:string|null=null;
  try{if(current)buildAudioReviewClock(project,{kind:"voice",sourceId:trackId});}
  catch(reason){reviewProblem=reason instanceof Error?reason.message:String(reason);}
  return <section className="audio-editor-section" aria-label={comparison?"Shared strategy voice":"Original voice take listening"}>
    <button type="button" className="button button-secondary" aria-expanded={expanded}
      onClick={()=>{invalidateReview();serial.current++;setExpanded(v=>!v);setPreview(null);setAttested(null);}}>
      <AudioLines size={15} aria-hidden="true"/> {comparison?"Listen to the shared active voice":"Listen to an original voice take"}
    </button>
    {expanded&&<div>
      <p className="production-help">{comparison
        ? "Both studies use the same measured active take. Playback uses only complete samples in their shared scene window."
        : "Compare retained measured takes locally without making a take active. The original WAV is checked against its saved digest and measured clock. Playback does not change the project, certify timing, or approve a mix."}</p>
      {!comparison&&<label className="production-field"><span>Take to listen to</span>
        <select aria-label="Take to listen to" value={track?.id??""} onChange={event=>{
          invalidateReview();serial.current++;setTrackId(event.target.value);setAttested(null);setPreview(null);setError(null);
        }}>
          <option value="">Select a measured take</option>
          {project.audio.voice_tracks.map(item=><option key={item.id} value={item.id}>
            {item.label}{item.id===project.audio.active_voice_track_id?" (active)":""}
          </option>)}
        </select>
      </label>}
      {track&&<p className="production-help">Selected: {track.label}. {track.sample_rate_hz} Hz, {track.channels} channel{track.channels===1?"":"s"}. SHA-256 {track.source_sha256.slice(0,16)}…</p>}
      <p className="production-help">Supported local playback: original PCM16 WAV, mono or stereo, 8–96 kHz, up to 180 seconds and 16 MiB. Other source formats remain retained.</p>
      {blocker&&<p role="status" className="production-help">{blocker}</p>}
      <label className="production-check"><input type="checkbox" aria-label="Confirm original take listening rights"
        checked={confirmed} disabled={!!blocker||busy}
        onChange={event=>{invalidateReview();serial.current++;setPreview(null);setError(null);setAttested(event.target.checked?scope:null);}}/>
        I have permission to listen to this exact original take locally.
      </label>
      <button type="button" className="button button-primary" disabled={!!blocker||!confirmed||busy}
        onClick={()=>void load()}>{busy?"Reading verified take…":comparison?"Load the shared voice window":"Load original take for playback"}</button>
      {error&&<p role="alert" className="portable-message error">{error}</p>}
      {current&&<section aria-label="Verified original take playback" className="audio-narration-source-evidence">
        <strong>Exact original source WAV</strong>
        <audio aria-label="Original take playback" ref={player.bind} onPlay={player.claim} controls preload="none" src={current.url}
          onError={()=>{setPreview(null);setError("The local media decoder could not play this original WAV.");}}/>
        {audioReview&&<div>
          <button type="button" className="button button-secondary" disabled={!!reviewProblem}
            onClick={()=>{if(!current||reviewProblem)return;player.pause();audioReview.open({
              kind:"voice",sourceId:trackId,scope:audioReviewScope(project),label:track?.label??"Active voice",wav:current.wav});}}>
            Review active take on project timeline
          </button>
          {reviewProblem&&<p role="status" className="production-help">{reviewProblem}</p>}
        </div>}
        <p className="production-help">Local source playback only. No independent speech, loudness, or final audiovisual approval.</p>
      </section>}
    </div>}
  </section>;
}
