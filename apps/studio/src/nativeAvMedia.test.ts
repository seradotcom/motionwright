import {describe,expect,it} from "vitest";
import {nativeAvMasterContract,parseNativeAvPlayback,verifiedNativeReviewBytes} from "./nativeAvMedia";
import {fixtureProject} from "./fixture";

const scope={project:{id:"source-project",generation:"source-generation",revision:7},exportToken:"original-session",
  deliverableId:"profile",masterSha256:"a".repeat(64)};
const token="00000000-0000-4000-8000-000000000001";
const descriptor=()=>({schema:"motionwright.native-av-review/1",project_id:scope.project.id,generation:scope.project.generation,
  revision:7,deliverable_id:"profile",export_token:scope.exportToken,stream_token:token,
  url:"http://motionwright-media.localhost/"+token,sha256:"a".repeat(64),size_bytes:32*1024*1024,
  max_range_bytes:4*1024*1024,media_type:"video/mp4"});

describe("original Native media playback",()=>{
  it("admits bounded local range playback above the old IPC cap",()=>{
    expect(parseNativeAvPlayback(descriptor(),scope)).toEqual({kind:"stream",url:descriptor().url,
      sizeBytes:32*1024*1024,sha256:scope.masterSha256});
    expect(parseNativeAvPlayback({...descriptor(),url:"motionwright-media://localhost/"+token},scope).kind).toBe("stream");
  });
  it("admits a native window only for a bounded large original on the private Linux URI",()=>{
    const native={...descriptor(),url:"motionwright-media://localhost/"+token,native_window:true};
    expect(parseNativeAvPlayback(native,scope)).toMatchObject({kind:"stream",nativeWindow:{streamToken:token}});
    for(const invalid of [
      {...native,url:descriptor().url},{...native,size_bytes:16*1024*1024},
      {...native,native_window:false},{...native,revision:8},{...native,path:"/private/master.mp4"},
    ]) expect(()=>parseNativeAvPlayback(invalid,scope)).toThrow();
  });
  it("rejects foreign project, revision, delivery and master without a source fallback",()=>{
    for(const patch of [{project_id:"other"},{generation:"other"},{revision:8},{export_token:"other"},
      {deliverable_id:"other"},{sha256:"b".repeat(64)}]){
      expect(()=>parseNativeAvPlayback({...descriptor(),...patch},scope)).toThrow();
    }
  });
  it("never accepts file paths, remote URLs, query parameters or expanded source capabilities",()=>{
    for(const url of ["file:///private/master.mp4","https://motionwright-media.localhost/"+token,
      "http://motionwright-media.localhost.evil/"+token,descriptor().url+"?path=/private",
      descriptor().url+"#fragment","http://motionwright-media.localhost:99/"+token,
      "motionwright-media://foreign/"+token,"http://motionwright-media.localhost/%2e%2e/"+token]){
      expect(()=>parseNativeAvPlayback({...descriptor(),url},scope)).toThrow();
    }
    expect(()=>parseNativeAvPlayback({...descriptor(),path:"private"},scope)).toThrow();
    expect(()=>parseNativeAvPlayback({...descriptor(),export_allowed:true},scope)).toThrow();
  });
  it("enforces media, source and response resource bounds",()=>{
    for(const patch of [{size_bytes:0},{size_bytes:2**30+1},{size_bytes:12.5},{max_range_bytes:2**30},
      {stream_token:"../private"},{media_type:"text/html"},{sha256:"A".repeat(64)},{schema:"other"}]){
      expect(()=>parseNativeAvPlayback({...descriptor(),...patch},scope)).toThrow();
    }
  });
  it("retains validated small binary replies without accepting arbitrary arrays or containers",()=>{
    const bytes=Uint8Array.from([0,0,0,24,102,116,121,112,105,115,111,109]);
    expect(parseNativeAvPlayback(bytes,scope)).toEqual({kind:"bytes",bytes});
    expect(verifiedNativeReviewBytes([...bytes])).toEqual(bytes);
    expect(verifiedNativeReviewBytes(bytes.buffer)).toEqual(bytes);
    for(const value of [[...bytes,NaN],[...bytes,256],[...bytes,-1],[...bytes,"1"],new Uint8Array(16*1024*1024+1),{},null])
      expect(()=>verifiedNativeReviewBytes(value)).toThrow();
  });
  it("admits timing only on the selected saved mux and checks its authored sample count",()=>{
    const recovered={...scope,exportToken:null,savedHybridFrameCount:31};
    const clock={exact_video_clock:true,audio_start_sample:0,presented_audio_samples:49_584,
      authored_audio_samples:49_600};
    const source={...descriptor(),schema:"motionwright.native-av-review/2",export_token:token,
      saved_hybrid_timing:{status:"observed",clock}};
    expect(parseNativeAvPlayback(source,recovered)).toMatchObject({kind:"stream",savedHybridTiming:{status:"observed",clock}});
    expect(parseNativeAvPlayback({...source,saved_hybrid_timing:{status:"unavailable"}},recovered))
      .toMatchObject({kind:"stream",savedHybridTiming:{status:"unavailable"}});
    expect(()=>parseNativeAvPlayback(source,{...scope,exportToken:null})).toThrow();
    expect(()=>parseNativeAvPlayback(source,{...recovered,savedHybridFrameCount:32})).toThrow();
    expect(()=>parseNativeAvPlayback({...source,saved_hybrid_timing:{status:"unavailable",clock}},recovered)).toThrow();
    expect(()=>parseNativeAvPlayback({...source,schema:"motionwright.native-av-review/1"},recovered)).toThrow();
  });
  it("binds technical observations to the exact saved mux and keeps incomplete coverage unknown", () => {
    const hint = {mux_receipt_id: token, master_sha256: scope.masterSha256, frame_count: 31, fps_num: 30, fps_den: 1};
    const recovered = {...scope, exportToken: null, savedMaster: hint, savedHybridFrameCount: 31};
    const observation = {
      status: "observed", method: "mlt-h264-aac-master-rec709-v1", method_version: 1,
      observation_sha256: "b".repeat(64),
      video: {width: 1920, height: 1080, fps_num: 30, fps_den: 1, first_frame: 0, end_frame_exclusive: 31, exact_clock: false},
      audio: {sample_rate: 48000, channels: 2, start_sample: -8, presented_samples: 49584, authored_samples: 49600},
    };
    const technical = {
      schema: "motionwright.saved-master-technical-readback/1", project_id: scope.project.id,
      generation: scope.project.generation, revision: 7, deliverable_id: scope.deliverableId,
      mux_receipt_id: token, artifact_sha256: hint.master_sha256, artifact_bytes: descriptor().size_bytes,
      observation,
    };
    const source = {
      ...descriptor(), schema: "motionwright.native-av-review/3", export_token: token,
      saved_master_technical_readback: technical,
      saved_hybrid_timing: {status: "observed", clock: {exact_video_clock: false, audio_start_sample: -8,
        presented_audio_samples: 49584, authored_audio_samples: 49600}},
    };
    expect(parseNativeAvPlayback(source, recovered)).toMatchObject({kind: "stream", savedMasterObservation: observation});
    const reply = (patch: Record<string, unknown>) => ({
      ...source, saved_master_technical_readback: {...technical, ...patch},
    });
    expect(parseNativeAvPlayback(reply({observation: {status: "unknown"}}), recovered))
      .toMatchObject({savedMasterObservation: {status: "unknown"}});
    const version2 = "motionwright.saved-master-technical-readback/2";
    const encoding = {
      video_codec: "h264", pixel_format: "yuv420p",
      color: { matrix: 1, range: 1, primaries: 1, transfer: 1 },
      decoded_all_pixels_opaque: true, audio_codec: "aac", channel_layout: "stereo",
    };
    const encoded = {...observation, encoding};
    const readback = (value: unknown) => parseNativeAvPlayback(reply({schema: version2, observation: value}), recovered);
    expect(readback(encoded)).toMatchObject({savedMasterObservation: encoded});
    expect(readback({status: "unknown"})).toMatchObject({savedMasterObservation: {status: "unknown"}});
    expect(() => readback(observation)).toThrow();
    expect(() => parseNativeAvPlayback(reply({observation: encoded}), recovered)).toThrow();
    for (const invalidEncoding of [
      {...encoding, video_codec: "hevc"},
      {...encoding, color: {...encoding.color, transfer: 16}},
      {...encoding, decoded_all_pixels_opaque: false},
      {...encoding, channel_layout: "mono"},
      {...encoding, captions_verified: true},
    ]) expect(() => readback({...observation, encoding: invalidEncoding})).toThrow();
    const equivalentRate = {...observation, video: {...observation.video, fps_num: 60, fps_den: 2}};
    expect(parseNativeAvPlayback(reply({observation: equivalentRate}), recovered))
      .toMatchObject({savedMasterObservation: equivalentRate});
    for (const patch of [
      {project_id: "foreign"}, {generation: "foreign"}, {revision: 6}, {deliverable_id: "foreign"},
      {mux_receipt_id: "foreign"}, {artifact_sha256: "c".repeat(64)}, {artifact_bytes: 45},
      {observation: {...observation, verdict: "PASS"}}, {observation: {status: "unknown", video: observation.video}},
      {observation: {...observation, video: {...observation.video, end_frame_exclusive: 30}}},
      {observation: {...observation, audio: {...observation.audio, start_sample: null}}},
    ]) expect(() => parseNativeAvPlayback(reply(patch), recovered)).toThrow();
    expect(() => parseNativeAvPlayback(source, {...recovered, savedMaster: undefined})).toThrow();
    expect(() => parseNativeAvPlayback(source, scope)).toThrow();
  });
  it("recovers an ordinary saved mux observation at a fractional profile rate", () => {
    const savedMaster = {mux_receipt_id: token, master_sha256: scope.masterSha256,
      frame_count: 300, fps_num: 30000, fps_den: 1001};
    const recovered = {...scope, exportToken: null, savedMaster};
    const observation = {
      status: "observed", method: "mlt-h264-aac-master-rec709-v1", method_version: 1,
      observation_sha256: "b".repeat(64),
      video: {width: 1280, height: 720, fps_num: 30000, fps_den: 1001,
        first_frame: 0, end_frame_exclusive: 300, exact_clock: true},
      audio: {sample_rate: 48000, channels: 2, start_sample: 0,
        presented_samples: 480479, authored_samples: 480480},
      encoding: {
        video_codec: "h264", pixel_format: "yuv420p",
        color: {matrix: 1, range: 1, primaries: 1, transfer: 1},
        decoded_all_pixels_opaque: true, audio_codec: "aac", channel_layout: "stereo",
      },
    };
    const reply = (measured: unknown) => ({
      ...descriptor(), schema: "motionwright.native-av-review/3", export_token: token,
      saved_master_technical_readback: {
        schema: "motionwright.saved-master-technical-readback/2", project_id: scope.project.id,
        generation: scope.project.generation, revision: 7, deliverable_id: scope.deliverableId,
        mux_receipt_id: token, artifact_sha256: savedMaster.master_sha256,
        artifact_bytes: descriptor().size_bytes, observation: measured,
      },
    });
    expect(parseNativeAvPlayback(reply(observation), recovered)).toMatchObject({savedMasterObservation: observation});
    for (const invalid of [
      {...observation, video: {...observation.video, fps_num: 30, fps_den: 1}},
      {...observation, video: {...observation.video, width: 4097}},
      {...observation, audio: {...observation.audio, authored_samples: 480000}},
    ]) expect(() => parseNativeAvPlayback(reply(invalid), recovered)).toThrow();
  });
  it("requires a source-bound streamed reader for saved receipts and retains no prior export token",()=>{
    const recovered={...scope,exportToken:null};
    const source={...descriptor(),export_token:"00000000-0000-4000-8000-000000000002"};
    expect(parseNativeAvPlayback(source,recovered).kind).toBe("stream");
    for(const patch of [{export_token:scope.exportToken},{sha256:"b".repeat(64)},
      {deliverable_id:"foreign"},{revision:8},{export_allowed:true}])
      expect(()=>parseNativeAvPlayback({...source,...patch},recovered)).toThrow();
    const bytes=Uint8Array.from([0,0,0,24,102,116,121,112,105,115,111,109]);
    expect(()=>parseNativeAvPlayback(bytes,recovered)).toThrow();
  });

});

describe("the saved Native master profile", () => {
  it("retains rational cadence and exposes the prescribed final color and alpha encoding", () => {
    const profile = { ...fixtureProject.deliverables[0], frame_rate: { num: "30000", den: "1001" },
      color_space: "rec709", video_codec: "h264", audio_codec: "aac", audio_sample_rate_hz: 48000, container: "mp4",
      captions: true, burn_in_captions: false, caption_format: "web_vtt" } as const;
    expect(nativeAvMasterContract(profile)).toMatchObject({
      container: "MP4", video: { codec: "H.264", frameRate: "30000/1001", pixelFormat: "yuv420p",
        primaries: "BT.709", transfer: "BT.709", matrix: "BT.709", range: "limited", alpha: "opaque" },
      audio: { codec: "AAC", sampleRateHz: 48000, channels: 2 }, captions: "Separate WebVTT sidecar",
    });
    expect(nativeAvMasterContract({ ...profile, caption_format: "srt" })?.captions).toBe("Separate SRT sidecar");
    expect(nativeAvMasterContract({ ...profile, burn_in_captions: true })?.captions).toBe("Burn-in on supported routes");
    expect(nativeAvMasterContract({ ...profile, captions: false })?.captions).toBe("None");
    expect(nativeAvMasterContract({ ...profile, captions: false, burn_in_captions: true })?.captions).toBe("Burn-in requires enabled captions");
    expect(nativeAvMasterContract({ ...profile, color_space: "display_p3" })).toBeNull();
    expect(nativeAvMasterContract({ ...profile, audio_sample_rate_hz: 44100 })).toBeNull();
  });
});
