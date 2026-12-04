import { expect, test, type Page } from "@playwright/test";
import { readStudioProject, proposalButton as button } from "./support/scopedPaintMotionJourney";
import { fixtureBootstrap } from "../src/fixture";
import { emptyDeliveryRecipe } from "../src/deliveryRecipe";
import { applyChange as applySyntheticFixtureChange } from "../src/api";
import { deriveVoiceCut } from "../src/voiceCut";
import { createHash } from "node:crypto";
import { seedSyntheticProjectSelection } from "./support/selectedSyntheticProject";

// Authoring-only browser fixture. The original sources are synthetic metadata;
// no native dispatch, generated media, or real Store proof is supplied.
async function reviewVoiceCut(page: Page, fullWithGap: boolean) {
  const seed = structuredClone(fixtureBootstrap.project);
  const trackId = "00000000-0000-4000-8000-000000000801";
  const assetId = "00000000-0000-4000-8000-000000000802";
  const digest = "a".repeat(64);
  seed.assets.push({id:assetId,name:"Synthetic voice metadata",media_type:"audio/wav",content_sha256:digest,source_revision:null});
  seed.audio.voice_tracks = [{id:trackId,asset_id:assetId,label:"Synthetic voice",source_sha256:digest,
    sample_rate_hz:48000,channels:2,measured_duration:{num:fullWithGap?"37":"36",den:"1"},loudness_lufs:null,true_peak_dbfs:null}];
  const profile = seed.deliverables[0];
  profile.voice_track_id = trackId;
  profile.included_scene_ids = fullWithGap ? [] : [seed.scenes[0].id,seed.scenes[3].id];
  if(fullWithGap){
    for(const scene of seed.scenes.slice(1)){
      scene.start={num:String(BigInt(scene.start.num)+BigInt(scene.start.den)),den:scene.start.den};
    }
  }
  const cut = deriveVoiceCut(seed,profile);
  const binding = createHash("sha256").update(cut.wire).digest("hex");
  const music = seed.assets.find(a=>a.id!==assetId && a.media_type==="audio/wav")!;
  // Supply only the fixture data to Vite's ordinary browser-demo module.
  await page.route(/\/src\/fixture\.ts(?:\?|$)/,async route=>{
    const response=await route.fetch();
    expect(response.ok()).toBeTruthy();
    await route.fulfill({response,body:(await response.text())+"\nObject.assign(fixtureBootstrap.project,"+JSON.stringify(seed)+");\n"});
  });
  await page.goto("/");
  const before = await readStudioProject(page);
  expect(before.deliverables[0].included_scene_ids).toEqual(profile.included_scene_ids);
  const panel=page.getByRole("region",{name:"Original three-bus native PCM audition",exact:true});
  const open=async()=>{
    await button(page,"Audio").click();
    const expand=panel.getByRole("button",{name:/original source mix/});
    if(await expand.getAttribute("aria-expanded")!=="true")await expand.click();
    await panel.getByLabel("Delivery language / profile",{exact:true}).selectOption(profile.id);
  };
  await open();
  await panel.getByLabel("Enable original mix recipe",{exact:true}).check();
  await panel.getByLabel("Original music asset",{exact:true}).selectOption(music.id);
  const review=panel.getByRole("region",{name:"Original voice cut review",exact:true});
  await expect(review).toContainText("Review required");
  await expect(review.locator("tbody tr")).toHaveCount(cut.spans.length);
  await expect(review.locator("tbody tr").first()).toContainText(seed.scenes[0].name);
  await review.getByRole("button",{name:"Bind reviewed original voice cut",exact:true}).click();
  await expect(review).toContainText("Exact cut binding selected.");
  const save=panel.getByRole("button",{name:"Save original mix recipe",exact:true});
  await expect(save).toBeEnabled();await save.click();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r"+(before.revision+1));
  const after=await readStudioProject(page);
  expect(after.production_design?.delivery_recipes?.[profile.id]?.original_mix?.voice_cut_sha256).toBe(binding);
  expect(after.assets).toEqual(before.assets);expect(after.audio).toEqual(before.audio);expect(after.scenes).toEqual(before.scenes);
  await button(page,"Canvas").click();await open();
  await expect(review).toContainText("Exact cut binding selected.");
  await expect(panel.getByRole("button",{name:"Create local original PCM audition",exact:true})).toBeDisabled();
  await review.getByRole("button",{name:"Clear original voice cut binding",exact:true}).click();
  await save.click();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r"+(after.revision+1));
  const cleared=await readStudioProject(page);
  expect(cleared.production_design?.delivery_recipes?.[profile.id]?.original_mix?.voice_cut_sha256).toBeUndefined();
  expect(cleared.assets).toEqual(before.assets);
  await panel.getByLabel("Enable original mix recipe",{exact:true}).uncheck();
  await review.getByRole("button",{name:"Bind reviewed original voice cut",exact:true}).click();
  await expect(panel.getByLabel("Enable original mix recipe",{exact:true})).not.toBeChecked();
  await save.click();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r"+(cleared.revision+1));
  const voiceOnly=await readStudioProject(page);
  expect(voiceOnly.production_design?.delivery_recipes?.[profile.id]?.original_mix).toBeNull();
  expect(voiceOnly.production_design?.delivery_recipes?.[profile.id]?.voice_only_cut_sha256).toBe(binding);
  expect(voiceOnly.assets).toEqual(before.assets);expect(voiceOnly.audio).toEqual(before.audio);
  await button(page,"Canvas").click();await open();
  await expect(review).toContainText("Exact cut binding selected.");
  await expect(panel.getByLabel("Enable original mix recipe",{exact:true})).not.toBeChecked();
}

test("review and save a noncontiguous original voice cut without replacing source assets", ({page}) =>
  reviewVoiceCut(page, false));

test("review and save the full original voice cut across an editorial gap", ({page}) =>
  reviewVoiceCut(page, true));

test("auditions an exact output window of a long saved voice-only cut", async ({page}) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const project = boot.project;
  const trackId = "00000000-0000-4000-8000-000000000803";
  const assetId = "00000000-0000-4000-8000-000000000804";
  const digest = "d".repeat(64);
  project.assets.push({id:assetId,name:"Synthetic original WAV",media_type:"audio/wav",content_sha256:digest,source_revision:null});
  project.audio.voice_tracks = [{id:trackId,asset_id:assetId,label:"Original voice",source_sha256:digest,
    sample_rate_hz:48000,channels:2,measured_duration:{num:"37",den:"1"},loudness_lufs:null,true_peak_dbfs:null}];
  project.audio.active_voice_track_id = trackId;
  project.audio.transcript = [];
  project.audio.sfx_cues = [];
  const profile = project.deliverables[0];
  profile.voice_track_id = trackId;
  profile.included_scene_ids = [];
  for (const scene of project.scenes.slice(1))
    scene.start = {num:String(BigInt(scene.start.num) + BigInt(scene.start.den)),den:scene.start.den};
  const cut = deriveVoiceCut(project, profile);
  const binding = createHash("sha256").update(cut.wire).digest("hex");
  boot.project = await applySyntheticFixtureChange(project, {
    type:"set_delivery_recipe",deliverable_profile_id:profile.id,
    recipe:{...emptyDeliveryRecipe(),voice_only_cut_sha256:binding},
  });
  await seedSyntheticProjectSelection(page, project.id);
  await page.addInitScript(({boot,profileId,trackId,digest}) => {
    const runtime = window as unknown as {
      __TAURI_INTERNALS__: {invoke:(command:string,args?:Record<string,unknown>)=>Promise<unknown>};
      voiceCutCalls: string[];
    };
    runtime.voiceCutCalls = [];
    runtime.__TAURI_INTERNALS__ = {invoke:async (command,args) => {
      if (["bootstrap","project_projection_head","open_project"].includes(command))
        return window.__SYNTHETIC_PROJECT_READ__(command,args,structuredClone(boot));
      if (["production_runtime_status","waveform_page"].includes(command)) throw new Error("Unavailable in this fixture.");
      runtime.voiceCutCalls.push(command);
      if (command !== "read_original_voice_audition") throw new Error("Unexpected operation.");
      const request = args?.request as Record<string,unknown> | undefined;
      if (request?.project_id !== boot.project.id || request.generation !== boot.project.generation
        || request.revision !== boot.project.revision || request.track_id !== trackId || request.source_sha256 !== digest
        || request.owner_attests_preview_rights !== true || request.deliverable_profile_id !== profileId
        || request.source_window !== undefined
        || JSON.stringify(request.output_window) !== JSON.stringify({start_frame:1_440_000,frame_count:288_000}))
        throw new Error("Unexpected voice cut window identity or clock.");
      const pcmBytes = 288_000 * 4;
      const wav = new Uint8Array(44 + pcmBytes);
      const header = new DataView(wav.buffer);
      for (const [at, tag] of [[0,"RIFF"],[8,"WAVEfmt "],[36,"data"]] as const)
        wav.set(Array.from(tag, char => char.charCodeAt(0)),at);
      for (const [at, value] of [[4,36 + pcmBytes],[16,16],[24,48000],[28,192000],[40,pcmBytes]])
        header.setUint32(at,value,true);
      for (const [at, value] of [[20,1],[22,2],[32,4],[34,16]]) header.setUint16(at,value,true);
      return wav;
    }};
  },{boot,profileId:profile.id,trackId,digest});

  await page.goto("/");
  await button(page,"Audio").click();
  const panel = page.getByRole("region",{name:"Original three-bus native PCM audition",exact:true});
  await panel.getByRole("button",{name:/original source mix/}).click();
  const permission = panel.getByLabel(/I confirm I have permission to use these exact original sources/);
  await expect(permission).toBeEnabled();
  const range = panel.getByRole("group",{name:"Original mix sample window"});
  const next = range.getByRole("button",{name:"Next mix window"});
  await expect(range).toContainText("0–719999");
  await next.click();
  await next.click();
  await expect(range).toContainText("1440000–1727999");
  await expect(next).toBeDisabled();
  const audition = panel.getByRole("button",{name:"Create local original PCM audition",exact:true});
  await expect(audition).toBeDisabled();
  await permission.check();
  await audition.click();
  await panel.getByRole("button",{name:"Review saved voice cut on project timeline"}).click();
  await button(page,"Timeline").click();
  const player = page.getByLabel("Timeline audio playback",{exact:true});
  await expect.poll(() => player.evaluate(element => (element as HTMLAudioElement).duration)).toBe(6);
  await page.getByRole("button",{name:"Seek reviewed audio start",exact:true}).click();
  await expect(page.locator(".timeline-header .timecode")).toHaveText("00:31:00");
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r"+boot.project.revision);
  expect(await page.evaluate(() => (window as unknown as {voiceCutCalls:string[]}).voiceCutCalls))
    .toEqual(["read_original_voice_audition"]);
});
