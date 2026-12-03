import type {AudioReviewClock} from "./audioReviewClock";
import type {Project} from "./types";

export const MAX_VOICE_AUDITION_BYTES=16*1024*1024;
export const VOICE_WINDOW_SECONDS = 15;
const MAX_ORIGINAL_WAV_BYTES = 1024n * 1024n * 1024n;
export type OriginalVoiceWindow = { start_frame: number; frame_count: number };
const wavTypes=["audio/wav","audio/x-wav","audio/wave"];
const sha=/^[0-9a-f]{64}$/;

export function measuredVoiceAuditionSource(project:Project,trackId:string){
  const track=project.audio.voice_tracks.find(track=>track.id===trackId);
  const asset=track&&project.assets.find(asset=>asset.id===track.asset_id);
  if(!track||!asset||!sha.test(track.source_sha256)||asset.content_sha256!==track.source_sha256
    ||!wavTypes.includes(asset.media_type))
    throw new Error("Select an exact imported measured WAV take.");
  const rate=track.sample_rate_hz,channels=track.channels;
  if(!Number.isInteger(rate)||rate<8000||rate>96000||![1,2].includes(channels))
    throw new Error("Original take listening supports mono/stereo PCM16 WAV at 8–96 kHz.");
  const {num,den}=track.measured_duration;
  if(!/^\d{1,19}$/.test(num)||!/^\d{1,19}$/.test(den))
    throw new Error("Measured take duration is invalid.");
  const n=BigInt(num),d=BigInt(den);
  if(d<=0n||n<=0n||(n*BigInt(rate))%d!==0n)
    throw new Error("The measured take must have an exact sample clock.");
  const frames=n*BigInt(rate)/d;
  const bytes=44n+frames*BigInt(channels)*2n;
  if(bytes>MAX_ORIGINAL_WAV_BYTES) throw new Error("The take exceeds the verified original WAV size limit.");
  return {track,asset,frames:Number(frames),bytes:Number(bytes)};
}

export function voiceAuditionSource(project:Project,trackId:string){
  const {track,asset,frames,bytes}=measuredVoiceAuditionSource(project,trackId);
  if(frames>track.sample_rate_hz*180)
    throw new Error("The measured take must last no more than 180 seconds for whole-file playback.");
  if(bytes>MAX_VOICE_AUDITION_BYTES)
    throw new Error("Original take exceeds the 16 MiB local listening limit.");
  return {track,asset};
}

export function originalVoiceWindowRequest(project:Project,trackId:string,confirmed:boolean,window:OriginalVoiceWindow){
  if(!confirmed)throw new Error("Confirm permission to listen to this exact original take locally.");
  const {track,frames}=measuredVoiceAuditionSource(project,trackId);
  validateOriginalVoiceWindow(window,track.sample_rate_hz,frames);
  return {project_id:project.id,generation:project.generation,revision:project.revision,
    track_id:track.id,source_sha256:track.source_sha256,owner_attests_preview_rights:true as const,
    source_window:{start_frame:window.start_frame,frame_count:window.frame_count}};
}

export function validateOriginalVoiceWindow(window:OriginalVoiceWindow,rate:number,frames:number){
  if(!Number.isSafeInteger(window.start_frame)||window.start_frame<0||
     !Number.isSafeInteger(window.frame_count)||window.frame_count<1||window.frame_count>rate*VOICE_WINDOW_SECONDS||
     window.start_frame>frames-window.frame_count)
    throw new Error("Choose a complete original voice window of up to 15 seconds within the measured take.");
}

/** Trust the owner-side source match only after checking the exact response clock and representation. */
export function verifyOriginalVoiceWindowBytes(value:unknown,rate:number,channels:number,frames:number):Uint8Array{
  const align=channels*2,size=44+frames*align;
  if(![1,2].includes(channels)||!Number.isInteger(rate)||rate<8000||rate>96000||
     !Number.isSafeInteger(frames)||frames<1||frames>rate*VOICE_WINDOW_SECONDS)
    throw new Error("Original voice window has an invalid measured clock.");
  let bytes:Uint8Array;
  if(value instanceof Uint8Array)bytes=value;
  else if(value instanceof ArrayBuffer)bytes=new Uint8Array(value);
  else if(Array.isArray(value)&&value.length===size&&value.every(v=>typeof v==="number"&&Number.isInteger(v)&&v>=0&&v<=255))
    bytes=Uint8Array.from(value);
  else throw new Error("Original voice window did not return bounded PCM.");
  if(bytes.length!==size)throw new Error("Original voice window sample count changed.");
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const marker=(at:number,n:number)=>String.fromCharCode(...bytes.subarray(at,at+n));
  if(marker(0,4)!=="RIFF"||marker(8,8)!=="WAVEfmt "||marker(36,4)!=="data"||
     view.getUint32(4,true)!==size-8||view.getUint32(16,true)!==16||view.getUint16(20,true)!==1||
     view.getUint16(22,true)!==channels||view.getUint32(24,true)!==rate||view.getUint32(28,true)!==rate*align||
     view.getUint16(32,true)!==align||view.getUint16(34,true)!==16||view.getUint32(40,true)!==size-44)
    throw new Error("Original voice window format differs from the measured take.");
  return bytes;
}

export function originalVoiceAuditionRequest(project:Project,trackId:string,confirmed:boolean){
  if(!confirmed)throw new Error("Confirm permission to listen to this exact original take locally.");
  const {track}=voiceAuditionSource(project,trackId);
  return {project_id:project.id,generation:project.generation,revision:project.revision,
    track_id:track.id,source_sha256:track.source_sha256,owner_attests_preview_rights:true as const};
}

/** The owner command independently validates the full RIFF index and clock.
 * The WebView accepts only an exact bounded original-container digest. */
export async function verifyOriginalVoiceAuditionBytes(value:unknown,expectedSha:string):Promise<Uint8Array>{
  let bytes:Uint8Array;
  if(value instanceof Uint8Array)bytes=value;
  else if(value instanceof ArrayBuffer)bytes=new Uint8Array(value);
  else if(Array.isArray(value)&&value.length<=MAX_VOICE_AUDITION_BYTES
    &&value.every(v=>typeof v==="number"&&Number.isInteger(v)&&v>=0&&v<=255))bytes=Uint8Array.from(value);
  else throw new Error("Original take read did not return bounded binary WAV bytes.");
  if(bytes.length<44||bytes.length>MAX_VOICE_AUDITION_BYTES||!sha.test(expectedSha)
    ||String.fromCharCode(...bytes.subarray(0,4))!=="RIFF"
    ||String.fromCharCode(...bytes.subarray(8,12))!=="WAVE")
    throw new Error("Original take read did not return a valid bounded RIFF/WAVE.");
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(view.getUint32(4,true)+8!==bytes.length)
    throw new Error("Original take WAV size differs from its container header.");
  const owned=new Uint8Array(bytes.length);owned.set(bytes);
  if(!crypto.subtle)throw new Error("Local source SHA-256 verification is unavailable; no playback was admitted.");
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",owned.buffer)))
    .map(byte=>byte.toString(16).padStart(2,"0")).join("");
  if(hash!==expectedSha)throw new Error("Original take WAV digest differs from the measured source.");
  return owned;
}

/** An audition window is ephemeral. The caller supplies the exact original
 * already admitted by the owner command and verified against its saved SHA. */
export async function sliceVoiceReviewWav(original: Blob, clock: AudioReviewClock): Promise<Blob> {
  const slice = clock.wavSlice;
  if (!slice) return original;
  const reject = () => { throw new Error("The verified WAV does not match the saved comparison clock."); };
  if (original.size < 44 || original.size > MAX_VOICE_AUDITION_BYTES) return reject();
  const wav = new DataView(await original.arrayBuffer());
  const marker = (at: number) => String.fromCharCode(...new Uint8Array(wav.buffer, at, 4));
  if (marker(0) !== "RIFF" || marker(8) !== "WAVE" || wav.getUint32(4, true) + 8 !== wav.byteLength)
    return reject();
  const align = slice.channels * 2, rate = clock.sampleRate;
  let pos = 12, format = false, dataOffset = 0;
  for (let chunks = 0; pos < wav.byteLength && chunks < 256; chunks++) {
    if (pos + 8 > wav.byteLength) return reject();
    const name = marker(pos), size = wav.getUint32(pos + 4, true), at = pos + 8;
    pos = at + size + size % 2;
    if (pos > wav.byteLength) return reject();
    if (name === "fmt ") {
      if (format || size < 16 || wav.getUint16(at, true) !== 1 || wav.getUint16(at + 2, true) !== slice.channels
        || wav.getUint32(at + 4, true) !== rate || wav.getUint32(at + 8, true) !== align * rate
        || wav.getUint16(at + 12, true) !== align || wav.getUint16(at + 14, true) !== 16) return reject();
      format = true;
    } else if (name === "data") {
      if (dataOffset || size !== slice.sourceFrames * align) return reject();
      dataOffset = at;
    }
  }
  if (!format || !dataOffset || pos !== wav.byteLength || slice.startFrame + clock.sampleCount > slice.sourceFrames)
    return reject();
  const first = dataOffset + slice.startFrame * align, bytes = clock.sampleCount * align;
  const header = new Uint8Array(44);
  header.set(new TextEncoder().encode("RIFF"), 0);
  header.set(new TextEncoder().encode("WAVEfmt "), 8);
  header.set(new TextEncoder().encode("data"), 36);
  const output = new DataView(header.buffer);
  output.setUint32(4, 36 + bytes, true);
  output.setUint32(16, 16, true);
  output.setUint16(20, 1, true);
  output.setUint16(22, slice.channels, true);
  output.setUint32(24, rate, true);
  output.setUint32(28, rate * align, true);
  output.setUint16(32, align, true);
  output.setUint16(34, 16, true);
  output.setUint32(40, bytes, true);
  return new Blob([header, original.slice(first, first + bytes)], { type: "audio/wav" });
}

/** A derivative has a different digest than the original. The owner command
 * verifies full original CAS bytes and the saved binding; WebView verifies the
 * closed PCM16 response shape and exact output sample count before playback. */
export function verifyVoiceCutAuditionBytes(value: unknown, frames: number): Uint8Array {
  if (!Number.isSafeInteger(frames) || frames < 48000 || frames > 720000)
    throw new Error("Voice-only audition has an invalid reviewed sample count.");
  const size = 44 + frames * 4;
  let bytes: Uint8Array;
  if (value instanceof Uint8Array) bytes = value;
  else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value);
  else if (Array.isArray(value) && value.length === size &&
    value.every(v=>typeof v==="number"&&Number.isInteger(v)&&v>=0&&v<=255)) bytes=Uint8Array.from(value);
  else throw new Error("Voice-only audition did not return exact bounded PCM bytes.");
  if (bytes.length !== size) throw new Error("Voice-only audition differs from the reviewed output duration.");
  const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const marker=(at:number,n:number)=>String.fromCharCode(...bytes.subarray(at,at+n));
  if (marker(0,4)!=="RIFF" || marker(8,8)!=="WAVEfmt " || marker(36,4)!=="data"
    || view.getUint32(4,true)!==size-8 || view.getUint32(16,true)!==16
    || view.getUint16(20,true)!==1 || view.getUint16(22,true)!==2
    || view.getUint32(24,true)!==48000 || view.getUint32(28,true)!==192000
    || view.getUint16(32,true)!==4 || view.getUint16(34,true)!==16
    || view.getUint32(40,true)!==frames*4)
    throw new Error("Voice-only audition is not the exact canonical stereo PCM16 output.");
  return new Uint8Array(bytes);
}
