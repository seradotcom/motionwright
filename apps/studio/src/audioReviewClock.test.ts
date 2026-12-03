import { describe, expect, it } from "vitest";
import { fixtureBootstrap } from "./fixture";
import { audioMediaToProject, audioReviewScope, audioSampleToProject, buildAudioReviewClock, projectToAudioMedia } from "./audioReviewClock";
import type { Project } from "./types";
import { sliceVoiceReviewWav } from "./voiceAudition";
import { defaultOriginalMix } from "./deliveryRecipe";
import { emptyProductionDesign } from "./creativeProduction";

function fixture(duration = { num: "4", den: "1" }): Project {
  const project = structuredClone(fixtureBootstrap.project), id = "11111111-1111-4111-8111-111111111111";
  const assetId = "22222222-2222-4222-8222-222222222222", digest = "a".repeat(64);
  project.assets.push({ id: assetId, name: "original.wav", media_type: "audio/wav", content_sha256: digest, source_revision: null });
  project.audio.voice_tracks = [{ id, asset_id: assetId, label: "Measured voice", source_sha256: digest,
    sample_rate_hz: 48000, channels: 2, measured_duration: duration, loudness_lufs: null, true_peak_dbfs: null }];
  project.audio.active_voice_track_id = id;
  project.scenes = [{ ...structuredClone(project.scenes[0]), start: { num: "0", den: "1" }, duration }];
  project.deliverables[0].voice_track_id = id;
  project.deliverables[0].audio_sample_rate_hz = 48000;
  project.deliverables[0].included_scene_ids = [];
  return project;
}
const voice = (project: Project) => ({ kind: "voice" as const, sourceId: project.audio.active_voice_track_id! });
const mix = (project: Project) => ({ kind: "mix" as const, sourceId: project.deliverables[0].id });
describe("verified audio review on the saved project clock", () => {
  it("maps one measured source at exact samples without changing saved data", () => {
    const project = fixture(), before = structuredClone(project), clock = buildAudioReviewClock(project, voice(project));
    expect(audioSampleToProject(clock, 1)).toEqual({ num: "1", den: "48000" });
    expect(audioSampleToProject(clock, 48001)).toEqual({ num: "48001", den: "48000" });
    expect(audioSampleToProject(clock, clock.sampleCount)).toEqual({ num: "4", den: "1" });
    expect(audioMediaToProject(clock, 1.5)).toEqual({ num: "3", den: "2" });
    expect(projectToAudioMedia(clock, 1.5)).toBe(1.5);
    expect(project).toEqual(before);
  });
  it("maps a preverified window of a long take back to its exact original samples", () => {
    const p = fixture({ num: "282", den: "1" });
    const window = { start_frame: 720_001, frame_count: 777 };
    const clock = buildAudioReviewClock(p, { ...voice(p), sourceWindow: window });
    expect(audioSampleToProject(clock, 0)).toEqual({ num: "720001", den: "48000" });
    expect(audioSampleToProject(clock, 777)).toEqual({ num: "360389", den: "24000" });
    expect(clock.wavSlice).toBeUndefined();
    // Each pair of exact inputs shares one approximate double at a real window edge.
    const edge = buildAudioReviewClock(p, { ...voice(p), sourceWindow: { start_frame: 720_000, frame_count: 48_000 } });
    expect(projectToAudioMedia(edge, 15, { num: "540431955284459519", den: "36028797018963968" })).toBeNull();
    expect(projectToAudioMedia(edge, 15, { num: "15", den: "1" })).toBe(0);
    expect(projectToAudioMedia(edge, 16, { num: "16", den: "1" })).toBe(1);
    expect(projectToAudioMedia(edge, 16, { num: "576460752303423489", den: "36028797018963968" })).toBeNull();
    expect(() => buildAudioReviewClock(p, { ...voice(p), sourceWindow: { ...window, frame_count: 720_001 } }))
      .toThrow(/up to 15 seconds/);
    p.scenes[0].duration = { num: "15", den: "1" };
    expect(() => buildAudioReviewClock(p, { ...voice(p), sourceWindow: window })).toThrow(/extends beyond/);
  });
  it("retains the source jump inside a bounded window of a long saved mix", () => {
    const p = fixture({ num: "120", den: "1" });
    const scene = p.scenes[0], profile = p.deliverables[0];
    p.scenes = [0, 40, 80].map((at, index) => ({
      ...scene, id: "00000000-0000-4000-8000-00000000000" + (index + 1),
      start: { num: String(at), den: "1" }, duration: { num: "40", den: "1" },
    }));
    profile.included_scene_ids = [p.scenes[0].id, p.scenes[2].id];
    p.production_design = { ...emptyProductionDesign(), delivery_recipes: {
      [profile.id]: { schema: "motionwright.delivery-recipe/1", scene_intents: [],
        original_mix: { ...defaultOriginalMix(), voice_cut_sha256: "a".repeat(64) } },
    } };
    const before = structuredClone(p);
    const clock = buildAudioReviewClock(p, {
      ...mix(p), mixWindow: { start_frame: 40 * 48_000 - 1, frame_count: 3 },
    });
    expect(clock.sampleCount).toBe(3);
    expect(audioSampleToProject(clock, 0)).toEqual({ num: "1919999", den: "48000" });
    expect(audioSampleToProject(clock, 1)).toEqual({ num: "80", den: "1" });
    expect(audioSampleToProject(clock, 3)).toEqual({ num: "1920001", den: "24000" });
    expect(projectToAudioMedia(clock, 50)).toBeNull();
    expect(projectToAudioMedia(clock, 80, { num: "80", den: "1" })).toBe(1 / 48_000);
    expect(p).toEqual(before);
  });
  it("retains mono and non-48-kHz original clocks for active source review", () => {
    const p = fixture({ num: "1", den: "1" });
    p.audio.voice_tracks[0].sample_rate_hz = 44100; p.audio.voice_tracks[0].channels = 1;
    const clock = buildAudioReviewClock(p, voice(p));
    expect(clock.sampleCount).toBe(44100);
    expect(audioSampleToProject(clock, 1)).toEqual({ num: "1", den: "44100" });
    expect(() => buildAudioReviewClock(p, mix(p))).toThrow(/stereo 48-kHz/);
  });
  it("keeps alternate takes independent until a real active-track selection", () => {
    const p = fixture(); p.audio.voice_tracks.push({ ...p.audio.voice_tracks[0], id: "other" });
    expect(() => buildAudioReviewClock(p, { kind: "voice", sourceId: "other" })).toThrow(/Select it explicitly/);
  });
  it("resolves a saved delivery voice independently of the active editorial take", () => {
    const p = fixture(), original = p.audio.voice_tracks[0], other = {
      ...original, id: "other", asset_id: "other-asset", source_sha256: "b".repeat(64),
    };
    p.assets.push({ id: other.asset_id, name: "other.wav", media_type: "audio/wav",
      content_sha256: other.source_sha256, source_revision: null });
    p.audio.voice_tracks.push(other);
    p.deliverables[0].voice_track_id = other.id;
    const before = structuredClone(p), clock = buildAudioReviewClock(p, mix(p));
    expect(clock.sampleCount).toBe(192000);
    expect(p).toEqual(before);
    expect(() => buildAudioReviewClock(p, { kind: "voice", sourceId: other.id })).toThrow(/Select it explicitly/);
    p.audio.active_voice_track_id = null;
    expect(buildAudioReviewClock(p, mix(p))).toEqual(clock);
    p.deliverables[0].voice_track_id = null;
    expect(() => buildAudioReviewClock(p, mix(p))).toThrow();
  });
  it("refuses a source beyond the saved visual timeline instead of clipping it", () => {
    const p = fixture(); p.scenes[0].duration = { num: "3", den: "1" };
    expect(() => buildAudioReviewClock(p, voice(p))).toThrow(/extends beyond/);
    expect(() => buildAudioReviewClock(p, mix(p))).toThrow(/same measured duration/);
  });
  it("accumulates 30 fractional scene boundaries without per-scene sample rounding", () => {
    const p = fixture({ num: "1001", den: "1000" }), seed = p.scenes[0];
    const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a;
    p.scenes = Array.from({ length: 30 }, (_, i) => {
      const divisor = gcd(i * 1001, 30000);
      return { ...structuredClone(seed), id: "scene-" + i,
        start: { num: String(i * 1001 / divisor), den: String(30000 / divisor) }, duration: { num: "1001", den: "30000" } };
    });
    const before = structuredClone(p), clock = buildAudioReviewClock(p, mix(p));
    expect(clock.sampleCount).toBe(48048);
    expect(clock.spans).toHaveLength(30);
    expect(audioSampleToProject(clock, 1601)).toEqual({ num: "1601", den: "48000" });
    expect(audioSampleToProject(clock, 1602)).toEqual({ num: "267", den: "8000" });
    expect(audioSampleToProject(clock, 48048)).toEqual({ num: "1001", den: "1000" });
    expect(p).toEqual(before);
  });
  it("follows the current Native contract for partial or reordered original mixes", () => {
    const p = fixture(), seed = p.scenes[0];
    p.scenes = [ { ...seed, duration: { num: "2", den: "1" } },
      { ...structuredClone(seed), id: "second", start: { num: "2", den: "1" }, duration: { num: "2", den: "1" } } ];
    p.deliverables[0].included_scene_ids = [seed.id];
    expect(() => buildAudioReviewClock(p, mix(p))).toThrow(/complete original cut/);
    p.deliverables[0].included_scene_ids = ["second", seed.id];
    expect(() => buildAudioReviewClock(p, mix(p))).toThrow(/complete original cut/);
    p.deliverables[0].included_scene_ids = [seed.id, "second"];
    expect(buildAudioReviewClock(p, mix(p)).sampleCount).toBe(192000);
  });
  it("rejects gaps, overlaps, malformed clocks and source-digest drift", () => {
    for (const mutate of [
      (p: Project) => { p.scenes[0].start = { num: "1", den: "1" }; },
      (p: Project) => { p.scenes[0].duration = { num: "4", den: "0" }; },
      (p: Project) => { p.scenes[0].duration = { num: "8", den: "2" }; },
      (p: Project) => { p.audio.voice_tracks[0].source_sha256 = "b".repeat(64); },
      (p: Project) => { p.deliverables[0].voice_track_id = "other"; },
    ]) {
      const p = fixture(); mutate(p); expect(() => buildAudioReviewClock(p, mix(p))).toThrow();
    }
  });
  it("leaves unavailable project times and invalid media observations unmapped", () => {
    const p = fixture(), clock = buildAudioReviewClock(p, voice(p));
    for (const value of [-1, NaN, Infinity, 4.1]) {
      expect(projectToAudioMedia(clock, value)).toBeNull();
      expect(audioMediaToProject(clock, value)).toBeNull();
    }
    expect(audioSampleToProject(clock, .5)).toBeNull();
    expect(audioSampleToProject(clock, clock.sampleCount + 1)).toBeNull();
    expect(projectToAudioMedia(clock, 4)).toBe(4);
  });
  it("bounds one verified active take to the exact common A/B scene without changing either branch", () => {
    const p = fixture(), part = structuredClone(p.scenes[0]);
    part.id = "another-scene";
    part.start = { num: "1", den: "8" };
    part.duration = { num: "1001", den: "30000" };
    p.scenes.push(part);
    const donor = p.branch_workspaces.find(workspace => workspace.branch_id !== p.active_branch)!;
    Object.assign(donor.current_state, structuredClone({
      scenes: p.scenes, audio: p.audio, brief: p.brief, deliverables: p.deliverables,
      locks: p.locks, production_design: p.production_design,
    }));
    const source = { ...voice(p), comparison: { donorBranchId: donor.branch_id, sceneId: part.id } };
    const before = structuredClone(p), clock = buildAudioReviewClock(p, source);
    expect(clock.sampleCount).toBe(1601);
    expect(clock.wavSlice).toEqual({ startFrame: 6000, sourceFrames: 192000, channels: 2 });
    expect(audioSampleToProject(clock, 0)).toEqual(part.start);
    expect(audioSampleToProject(clock, 1601)).toEqual({ num: "7601", den: "48000" });
    expect(projectToAudioMedia(clock, .124)).toBeNull();
    const window = buildAudioReviewClock(p, { ...source, sourceWindow: { start_frame: 6001, frame_count: 1600 } });
    expect(audioSampleToProject(window, 0)).toEqual({ num: "6001", den: "48000" });
    expect(audioSampleToProject(window, 1600)).toEqual({ num: "7601", den: "48000" });
    expect(window.wavSlice).toBeUndefined();
    expect(() => buildAudioReviewClock(p, { ...source, sourceWindow: { start_frame: 6001, frame_count: 1601 } }))
      .toThrow(/outside the common branch scene/);
    expect(p).toEqual(before);
    donor.current_state.scenes[1].duration = { num: "1", den: "30" };
    expect(() => buildAudioReviewClock(p, source)).toThrow(/same scene window/);
  });
  it("keeps only approved original PCM frames even when metadata precedes the data chunk", async () => {
    const source = new Uint8Array(62), view = new DataView(source.buffer), ascii = new TextEncoder();
    for (const [offset, marker] of [[0,"RIFF"],[8,"WAVEfmt "],[36,"JUNK"],[46,"data"]] as const)
      source.set(ascii.encode(marker), offset);
    for (const [offset, value] of [[4,54],[16,16],[24,8000],[28,16000],[40,1],[50,8]])
      view.setUint32(offset, value, true);
    for (const [offset, value] of [[20,1],[22,1],[32,2],[34,16],[54,10],[56,20],[58,30],[60,40]])
      view.setUint16(offset, value, true);
    source[44] = 111;
    const wav = new Blob([source], { type: "audio/wav" });
    const clock = { sampleRate:8000, sampleCount:2, spans:[],
      wavSlice:{startFrame:1,sourceFrames:4,channels:1} };
    const clip = await sliceVoiceReviewWav(wav, clock);
    expect(clip.size).toBe(48); expect(wav.size).toBe(62);
    const sliced = new DataView(await clip.arrayBuffer());
    expect(sliced.getUint32(40, true)).toBe(4);
    expect([sliced.getInt16(44,true),sliced.getInt16(46,true)]).toEqual([20,30]);
    await expect(sliceVoiceReviewWav(wav,{...clock,sampleCount:4})).rejects.toThrow(/comparison clock/);
  });
  it("invalidates every project, generation, branch or revision identity change", () => {
    const p = fixture(), original = audioReviewScope(p);
    for (const key of ["id", "generation", "active_branch"] as const) {
      const changed = structuredClone(p); changed[key] = "different";
      expect(audioReviewScope(changed)).not.toBe(original);
    }
    p.revision++; expect(audioReviewScope(p)).not.toBe(original);
  });
});
