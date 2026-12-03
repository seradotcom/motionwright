import type {DeliverableProfile, Project} from "./types";
import type {SavedMasterHint} from "./savedNativeMedia";
import {parseHybridMasterStreamClock,type HybridMasterStreamClock} from "./hybridNative";

/** Expected output for the supported Native MLT mux. Actual media
 * measurements remain attached to the original rendered artifact. */
export function nativeAvMasterContract(profile: DeliverableProfile | null | undefined) {
  if (!profile || profile.video_codec !== "h264" || profile.audio_codec !== "aac"
    || profile.audio_sample_rate_hz !== 48_000 || profile.color_space !== "rec709" || profile.container !== "mp4")
    return null;
  return {
    video: { codec: "H.264", frameRate: profile.frame_rate.num + "/" + profile.frame_rate.den,
      pixelFormat: "yuv420p", primaries: "BT.709", transfer: "BT.709", matrix: "BT.709", range: "limited", alpha: "opaque" },
    audio: { codec: "AAC", sampleRateHz: 48_000, channels: 2 },
    container: "MP4",
    captions: profile.burn_in_captions
      ? (profile.captions ? "Burn-in on supported routes" : "Burn-in requires enabled captions")
      : !profile.captions ? "None"
      : profile.caption_format === "web_vtt" ? "Separate WebVTT sidecar" : "Separate SRT sidecar",
  } as const;
}

export type SavedHybridTiming =
  | {status:"observed";clock:HybridMasterStreamClock}
  | {status:"unavailable"};

interface SavedMasterEncoding {
  video_codec: "h264";
  pixel_format: "yuv420p";
  color: { matrix: 1; range: 1; primaries: 1; transfer: 1 };
  decoded_all_pixels_opaque: true;
  audio_codec: "aac";
  channel_layout: "stereo";
}

export type SavedMasterObservation =
  | {status: "unknown"}
  | {
      status: "observed";
      method: "mlt-h264-aac-master-rec709-v1";
      method_version: 1;
      observation_sha256: string;
      video: {
        width: number; height: number; fps_num: number; fps_den: number;
        first_frame: number; end_frame_exclusive: number; exact_clock: boolean;
      };
      audio: {
        sample_rate: number; channels: number; start_sample: number;
        presented_samples: number; authored_samples: number;
      };
      encoding?: SavedMasterEncoding;
    };

export type NativeAvPlayback =
  | {kind:"bytes";bytes:Uint8Array}
  | {kind:"stream";url:string;sizeBytes:number;sha256:string;savedHybridTiming?:SavedHybridTiming;
      savedMasterObservation?:SavedMasterObservation;
      readSmallSavedMaster?:()=>Promise<Uint8Array>;nativeWindow?:{streamToken:string}};

export interface NativeAvPlaybackScope {
  project:Pick<Project,"id"|"generation"|"revision">;
  exportToken:string|null;
  deliverableId?:string|null;
  masterSha256?:string|null;
  savedHybridFrameCount?:number;
  savedMaster?:SavedMasterHint;
  sourceRevision?:number;
}

export const MAX_BINARY_REVIEW_BYTES=16*1024*1024;

export function verifiedNativeReviewBytes(data:unknown):Uint8Array {
  const maximum=MAX_BINARY_REVIEW_BYTES;
  let bytes:Uint8Array;
  if(data instanceof Uint8Array&&data.byteLength<=maximum)bytes=data;
  else if(data instanceof ArrayBuffer&&data.byteLength<=maximum)bytes=new Uint8Array(data);
  else if(Array.isArray(data)&&data.length<=maximum&&data.every(value=>Number.isInteger(value)&&value>=0&&value<=255))
    bytes=Uint8Array.from(data);
  else throw new Error("Native media returned an invalid or unbounded binary response.");
  if(bytes.length<12||bytes[4]!==102||bytes[5]!==116||bytes[6]!==121||bytes[7]!==112)
    throw new Error("Native media returned an invalid MP4 signature.");
  return bytes;
}

function parseSavedHybridTiming(value:unknown,frames:number):SavedHybridTiming {
  if(value&&typeof value==="object"&&"status" in value){
    if(value.status==="unavailable"&&Object.keys(value).length===1) return {status:"unavailable"};
    if(value.status==="observed"&&Object.keys(value).length===2&&Object.hasOwn(value,"clock")&&"clock" in value)
      return {status:"observed",clock:parseHybridMasterStreamClock(value.clock,frames)};
  }
  throw new Error("The saved hybrid stream measurement is invalid.");
}

function observationRecord(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))) {
    throw new Error("The saved master technical observation is invalid.");
  }
  return value as Record<string, unknown>;
}

function validateSavedMasterEncoding(value: unknown): void {
  const encoding = observationRecord(value,
    ["video_codec", "pixel_format", "color", "decoded_all_pixels_opaque", "audio_codec", "channel_layout"]);
  const color = observationRecord(encoding.color, ["matrix", "range", "primaries", "transfer"]);
  if (encoding.video_codec !== "h264" || encoding.pixel_format !== "yuv420p" ||
      encoding.decoded_all_pixels_opaque !== true || encoding.audio_codec !== "aac" ||
      encoding.channel_layout !== "stereo" || Object.values(color).some(code => code !== 1)) {
    throw new Error("The saved master encoding observation is invalid.");
  }
}

function positiveObservationInteger(value: unknown, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= max;
}

function parseSavedMasterObservation(
  value: unknown, scope: NativeAvPlaybackScope, bytes: number, hybrid: boolean,
): SavedMasterObservation {
  const data = observationRecord(value, ["schema", "project_id", "generation", "revision",
    "deliverable_id", "mux_receipt_id", "artifact_sha256", "artifact_bytes", "observation"]);
  const hint = scope.savedMaster;
  const hasEncoding = data.schema === "motionwright.saved-master-technical-readback/2";
  if (!hint || !scope.deliverableId || scope.exportToken !== null ||
      (!hasEncoding && data.schema !== "motionwright.saved-master-technical-readback/1") ||
      data.project_id !== scope.project.id || data.generation !== scope.project.generation ||
      data.revision !== (scope.sourceRevision ?? scope.project.revision) || data.deliverable_id !== scope.deliverableId ||
      data.mux_receipt_id !== hint.mux_receipt_id || data.artifact_sha256 !== hint.master_sha256 ||
      data.artifact_sha256 !== scope.masterSha256 || data.artifact_bytes !== bytes) {
    throw new Error("The technical observation belongs to another saved master.");
  }
  const observation = data.observation;
  if (observation && typeof observation === "object" && "status" in observation && observation.status === "unknown") {
    observationRecord(observation, ["status"]);
    return {status: "unknown"};
  }
  const fields = ["status", "method", "method_version", "observation_sha256", "video", "audio"];
  if (hasEncoding) fields.push("encoding");
  const measured = observationRecord(observation, fields);
  if (hasEncoding) validateSavedMasterEncoding(measured.encoding);
  const video = observationRecord(measured.video,
    ["width", "height", "fps_num", "fps_den", "first_frame", "end_frame_exclusive", "exact_clock"]);
  const audio = observationRecord(measured.audio,
    ["sample_rate", "channels", "start_sample", "presented_samples", "authored_samples"]);
  if (measured.status !== "observed" || measured.method !== "mlt-h264-aac-master-rec709-v1" ||
      measured.method_version !== 1 || typeof measured.observation_sha256 !== "string" ||
      !/^[0-9a-f]{64}$/.test(measured.observation_sha256) ||
      !positiveObservationInteger(hint.frame_count, 36_000) ||
      !positiveObservationInteger(hint.fps_num, 0xffffffff) || !positiveObservationInteger(hint.fps_den, 0xffffffff) ||
      !positiveObservationInteger(video.fps_num) || !positiveObservationInteger(video.fps_den) ||
      BigInt(video.fps_num) * BigInt(hint.fps_den) !== BigInt(hint.fps_num) * BigInt(video.fps_den) ||
      !positiveObservationInteger(video.width, 4096) || !positiveObservationInteger(video.height, 4096) ||
      video.width * video.height > 8_847_360 ||
      ((!hasEncoding || hybrid) && (hint.fps_num !== 30 || hint.fps_den !== 1 ||
        hint.frame_count < 30 || hint.frame_count > 180 || video.width !== 1920 || video.height !== 1080)) ||
      video.first_frame !== 0 || video.end_frame_exclusive !== hint.frame_count ||
      typeof video.exact_clock !== "boolean" || audio.sample_rate !== 48000 || audio.channels !== 2 ||
      !positiveObservationInteger(audio.authored_samples, 28_800_000) ||
      BigInt(audio.authored_samples) !== BigInt(hint.frame_count) * 48000n * BigInt(hint.fps_den) / BigInt(hint.fps_num) ||
      !Number.isSafeInteger(audio.start_sample) || !positiveObservationInteger(audio.presented_samples)) {
    throw new Error("The saved master technical observation is invalid.");
  }
  return measured as unknown as SavedMasterObservation;
}

/** This parses only the admitted backend response. A URL, digest or token
 * supplied by a project, receipt hint or imported asset cannot create a reader.
 * A legacy small-file binary reply retains its existing bounded IPC contract. */
export function parseNativeAvPlayback(data:unknown,scope:NativeAvPlaybackScope):NativeAvPlayback {
  if(data instanceof Uint8Array||data instanceof ArrayBuffer||Array.isArray(data)){
    if(scope.exportToken===null)throw new Error("Saved master recovery requires an exact original stream descriptor.");
    return {kind:"bytes",bytes:verifiedNativeReviewBytes(data)};
  }
  if(!data||typeof data!=="object")throw new Error("Native media playback is unavailable.");
  const value=data as Record<string,unknown>;
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const version2=value.schema==="motionwright.native-av-review/2";
  const version3=value.schema==="motionwright.native-av-review/3";
  const timing=version2||(version3&&Object.hasOwn(value,"saved_hybrid_timing"));
  const frameCount=scope.savedHybridFrameCount;
  const allowed=new Set(["schema","project_id","generation","revision","deliverable_id","export_token",
    "stream_token","url","sha256","size_bytes","max_range_bytes","media_type"]);
  if(timing) allowed.add("saved_hybrid_timing");
  if(version3) allowed.add("saved_master_technical_readback");
  const nativeWindow=Object.hasOwn(value,"native_window");
  if(nativeWindow) allowed.add("native_window");
  if(Object.keys(value).some(key=>!allowed.has(key))||Object.keys(value).length!==allowed.size||
    (!version2&&!version3&&value.schema!=="motionwright.native-av-review/1")||
    (scope.sourceRevision!==undefined&&(!version3||!Number.isSafeInteger(scope.sourceRevision)
      ||scope.sourceRevision<0||scope.sourceRevision>=scope.project.revision))||
    (timing&&(scope.exportToken!==null||frameCount===undefined||!Number.isSafeInteger(frameCount)||frameCount<30||frameCount>180))||
    value.project_id!==scope.project.id||
    value.generation!==scope.project.generation||value.revision!==scope.project.revision||
    (scope.exportToken!==null&&value.export_token!==scope.exportToken)||
    (scope.exportToken===null&&(typeof value.export_token!=="string"||!uuid.test(value.export_token)))||
    typeof value.deliverable_id!=="string"||
    (scope.deliverableId!=null&&value.deliverable_id!==scope.deliverableId)||
    typeof value.stream_token!=="string"||!uuid.test(value.stream_token)||
    typeof value.sha256!=="string"||!/^[0-9a-f]{64}$/.test(value.sha256)||
    (scope.masterSha256!=null&&value.sha256!==scope.masterSha256)||
    !Number.isSafeInteger(value.size_bytes)||(value.size_bytes as number)<12||
    (value.size_bytes as number)>1024*1024*1024||value.max_range_bytes!==4*1024*1024||
    value.media_type!=="video/mp4"||
    (nativeWindow&&(value.native_window!==true||(value.size_bytes as number)<=MAX_BINARY_REVIEW_BYTES
      ||value.url!=="motionwright-media://localhost/"+value.stream_token))||
    (value.url!=="motionwright-media://localhost/"+value.stream_token&&
      value.url!=="http://motionwright-media.localhost/"+value.stream_token))
    throw new Error("Native media playback does not match the selected original source.");
  return {kind:"stream",url:value.url as string,sizeBytes:value.size_bytes as number,sha256:value.sha256,
    ...(nativeWindow ? {nativeWindow:{streamToken:value.stream_token as string}} : {}),
    ...(timing&&frameCount!==undefined
      ? {savedHybridTiming:parseSavedHybridTiming(value.saved_hybrid_timing,frameCount)} : {}),
    ...(version3 ? {savedMasterObservation:parseSavedMasterObservation(
      value.saved_master_technical_readback, scope, value.size_bytes as number, timing,
    )} : {})};
}
