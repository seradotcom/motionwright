import type {Page} from "@playwright/test";
import {createHash} from "node:crypto";
import {test,expect} from "./support/selectedSyntheticProject";
import {fixtureBootstrap} from "../src/fixture";

function originalWav(rate:number,channels:number,level:number,duration=1){
  const data=rate*channels*2*duration,bytes=Buffer.alloc(44+data);
  bytes.write("RIFF",0);bytes.writeUInt32LE(36+data,4);bytes.write("WAVEfmt ",8);
  bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(channels,22);
  bytes.writeUInt32LE(rate,24);bytes.writeUInt32LE(rate*channels*2,28);
  bytes.writeUInt16LE(channels*2,32);bytes.writeUInt16LE(16,34);bytes.write("data",36);
  bytes.writeUInt32LE(data,40);
  for(let at=44;at<bytes.length;at+=2)bytes.writeInt16LE(level+(at%19),at);
  return Array.from(bytes);
}
async function attachVoiceFixture(page:Page,boot:typeof fixtureBootstrap,waves:number[][],ids:string[]){
  await page.addInitScript(({boot,waves,ids})=>{
    const runtime=window as unknown as {__TAURI_INTERNALS__:{invoke:(command:string,args?:Record<string,unknown>)=>Promise<unknown>};
      __VOICE_TAKE_CALLS__:unknown[];__VOICE_TAKE_TAMPER__:boolean};
    runtime.__VOICE_TAKE_CALLS__=[];runtime.__VOICE_TAKE_TAMPER__=false;
    runtime.__TAURI_INTERNALS__={invoke:async(command,args)=>{
      if(command==="bootstrap"||command==="project_projection_head"||command==="open_project")
        return window.__SYNTHETIC_PROJECT_READ__(command,args,structuredClone(boot));
      if(command==="production_runtime_status")return{status:"ready",reason:null,expected_version:"1.0.0",observed_version:"1.0.0",version_compatible:true,
        executable_sha256:"a".repeat(64),connection_identity:"b".repeat(64),pinned_revision:"c".repeat(40)};
      if(command==="read_original_voice_audition"){
        const request=args?.request as Record<string,unknown>;
        const index=ids.indexOf(request.track_id as string);
        if(index<0||request.project_id!==boot.project.id||request.generation!==boot.project.generation||
           request.revision!==boot.project.revision||request.source_sha256!==boot.project.audio.voice_tracks[index].source_sha256||
           request.owner_attests_preview_rights!==true)throw new Error("Wrong synthetic original source scope");
        runtime.__VOICE_TAKE_CALLS__.push(request);
        const bytes=waves[index].slice();if(runtime.__VOICE_TAKE_TAMPER__)bytes[bytes.length-1]^=1;
        return bytes;
      }
      if(command==="waveform_page")throw new Error("Synthetic fixture has no native waveform evidence");
      throw new Error("Unexpected command in original take fixture: "+command);
    }};
  },{boot,waves,ids});
}

test("review either retained original voice take, verify its bytes and never change the active take",async({page})=>{
  // Synthetic transport only: the native test independently covers actual CAS.
  const boot=structuredClone(fixtureBootstrap);boot.native_sdk.mode="tauri";
  const p=boot.project;
  const waves=[originalWav(8000,1,1000),originalWav(48000,2,-1500)];
  const ids=["11111111-1111-4111-8111-111111111111","22222222-2222-4222-8222-222222222222"];
  const assetIds=["33333333-3333-4333-8333-333333333333","44444444-4444-4444-8444-444444444444"];
  p.audio.voice_tracks=waves.map((bytes,i)=>{
    const digest=createHash("sha256").update(Buffer.from(bytes)).digest("hex");
    p.assets.push({id:assetIds[i],name:"Synthetic original "+i+".wav",media_type:"audio/wav",
      content_sha256:digest,source_revision:null});
    return {id:ids[i],asset_id:assetIds[i],label:i===0?"Original active mono":"Alternate stereo take",
      source_sha256:digest,sample_rate_hz:i===0?8000:48000,channels:i===0?1:2,
      measured_duration:{num:"1",den:"1"},loudness_lufs:null,true_peak_dbfs:null};
  });
  p.audio.active_voice_track_id=ids[0];p.audio.transcript=[];p.audio.cues=[];
  await attachVoiceFixture(page,boot,waves,ids);
  await page.goto("/");
  await page.getByRole("button",{name:"Audio",exact:true}).click();
  const panel=page.getByRole("region",{name:"Original voice take listening",exact:true});
  await panel.getByRole("button",{name:"Listen to an original voice take"}).click();
  const select=panel.getByRole("combobox",{name:"Take to listen to",exact:true});
  const rights=panel.getByRole("checkbox",{name:"Confirm original take listening rights"});
  const load=panel.getByRole("button",{name:"Load original take for playback"});
  const revision=await page.locator(".command-bar .revision-chip").innerText();
  await expect(select).toHaveValue(ids[0]);await expect(load).toBeDisabled();
  await rights.check();await load.click();
  const audio=panel.getByLabel("Original take playback",{exact:true});
  await expect(audio).toHaveCount(1);
  await expect(audio).toHaveAttribute("src",/^blob:/);
  await audio.evaluate(node=>{const el=node as HTMLAudioElement;el.preload="metadata";el.load();});
  await expect.poll(()=>audio.evaluate(node=>(node as HTMLAudioElement).duration)).toBe(1);
  await panel.getByRole("button",{name:"Review active take on project timeline"}).click();
  const linked=page.getByLabel("Timeline audio playback",{exact:true});
  await expect.poll(()=>linked.evaluate(node=>(node as HTMLAudioElement).duration)).toBe(1);
  const linkedUrl=await linked.getAttribute("src");
  await linked.evaluate(async node=>{const el=node as HTMLAudioElement;el.muted=true;el.currentTime=.4;await el.play();});
  await expect(page.locator(".timeline-transport .timecode")).not.toHaveText("00:00:00");
  await page.getByRole("button",{name:"Canvas",exact:true}).click();
  await expect(linked).toHaveAttribute("src",linkedUrl!);
  await expect.poll(()=>linked.evaluate(node=>(node as HTMLAudioElement).currentTime)).toBeGreaterThan(.4);
  await page.getByRole("button",{name:"Audio",exact:true}).click();
  await panel.getByRole("button",{name:"Listen to an original voice take"}).click();
  // Reopening the local source controls never silently approves another read.
  await expect(rights).not.toBeChecked();
  await select.selectOption(ids[1]);
  await expect(linked).toHaveCount(0);
  await expect(audio).toHaveCount(0);await expect(rights).not.toBeChecked();await expect(load).toBeDisabled();
  await rights.check();await load.click();await expect(audio).toHaveCount(1);
  await audio.evaluate(node=>{const el=node as HTMLAudioElement;el.preload="metadata";el.load();});
  await expect.poll(()=>audio.evaluate(node=>(node as HTMLAudioElement).duration)).toBe(1);
  await expect(page.locator(".command-bar .revision-chip")).toHaveText(revision);
  await expect(page.getByRole("region",{name:"Audio measurements"})).toContainText("Original active mono");
  await page.evaluate(()=>{(window as unknown as {__VOICE_TAKE_TAMPER__:boolean}).__VOICE_TAKE_TAMPER__=true;});
  await load.click();
  await expect(panel.getByRole("alert")).toContainText("digest differs");
  await expect(audio).toHaveCount(0);
  expect(await page.evaluate(()=>(window as unknown as {__VOICE_TAKE_CALLS__:unknown[]}).__VOICE_TAKE_CALLS__.length)).toBe(3);
  await expect(page.locator(".command-bar .revision-chip")).toHaveText(revision);
});

test("play a bounded original PCM window from a long measured take without switching the active take", async ({ page }) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const project = boot.project;
  const trackId = "11111111-1111-4111-8111-111111111111";
  const assetId = "33333333-3333-4333-8333-333333333333";
  // Synthetic transport. Native coverage independently checks the complete source digest and PCM bytes.
  const sourceDigest = "a1".repeat(32);
  const bytes = originalWav(48_000, 1, 900, 15);
  project.assets.push({ id: assetId, name: "Synthetic long take.wav", media_type: "audio/wav",
    content_sha256: sourceDigest, source_revision: null });
  project.audio = { ...project.audio, active_voice_track_id: trackId, cues: [], transcript: [], voice_tracks: [{
    id: trackId, asset_id: assetId, label: "Measured long take", sample_rate_hz: 48_000, channels: 1,
    measured_duration: { num: "282", den: "1" }, source_sha256: sourceDigest, loudness_lufs: null, true_peak_dbfs: null,
  }] };
  const beforeWindow = { num: "540431955284459519", den: "36028797018963968" };
  expect(Number(beforeWindow.num) / Number(beforeWindow.den)).toBe(15);
  project.markers.push(
    { id: "55555555-5555-4555-8555-555555555555", label: "Before the verified voice window", at: beforeWindow },
    { id: "66666666-6666-4666-8666-666666666666", label: "At the verified voice window", at: { num: "15", den: "1" } },
  );
  await attachVoiceFixture(page, boot, [bytes], [trackId]);
  await page.goto("/");
  await page.getByRole("button", { name: "Audio", exact: true }).click();
  const panel = page.getByRole("region", { name: "Original voice take listening" });
  await panel.getByRole("button", { name: "Listen to an original voice take", exact: true }).click();

  const revision = page.locator(".command-bar .revision-chip"), before = await revision.innerText();
  const rights = panel.getByRole("checkbox", { name: "Confirm original take listening rights" });
  const load = panel.getByRole("button", { name: "Load original take window", exact: true });
  const calls = () => page.evaluate(() => (window as unknown as { __VOICE_TAKE_CALLS__: unknown[] }).__VOICE_TAKE_CALLS__);
  await expect(rights).toBeEnabled();
  await expect(load).toBeDisabled();
  await panel.getByRole("button", { name: "Next listening window", exact: true }).click();
  expect(await calls()).toEqual([]);
  await rights.check();
  await load.click();
  const audio = panel.getByLabel("Original take playback", { exact: true });
  await expect(audio).toHaveAttribute("src", /^blob:/);
  await audio.evaluate(node => {const element = node as HTMLAudioElement; element.preload = "metadata"; element.load();});
  await expect.poll(() => audio.evaluate(node => (node as HTMLAudioElement).duration)).toBe(15);
  expect(await calls()).toEqual([{
    project_id: project.id, generation: project.generation, revision: project.revision, track_id: trackId,
    source_sha256: sourceDigest, owner_attests_preview_rights: true,
    source_window: { start_frame: 720_000, frame_count: 720_000 },
  }]);
  await panel.getByRole("button", { name: "Review active take on project timeline", exact: true }).click();
  const linked = page.getByLabel("Timeline audio playback", { exact: true });
  await expect(linked).toBeVisible();
  await expect(page.locator(".timeline-header .timecode")).toHaveText("00:15:00");
  const transport = page.getByRole("region", { name: "Timeline audio review", exact: true });
  await page.getByRole("button", { name: "Marker: Before the verified voice window", exact: true }).press("Enter");
  await expect(transport.getByRole("status")).toContainText("outside this reviewed audio range");
  await page.getByRole("button", { name: "Marker: At the verified voice window", exact: true }).press("Enter");
  await expect(transport.getByRole("status")).toHaveCount(0);
  await panel.getByRole("button", { name: "Next listening window", exact: true }).click();
  await expect(audio).toHaveCount(0);
  await expect(linked).toHaveCount(0);
  await expect(rights).not.toBeChecked();
  await expect(revision).toHaveText(before);
});

test("seeking a decoded voice sample keeps the outgoing scene at a fractionally later cut", async ({ page }) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const project = boot.project;
  const trackId = "11111111-1111-4111-8111-111111111111";
  const assetId = "33333333-3333-4333-8333-333333333333";
  const wav = originalWav(8000, 1, 900);
  const digest = createHash("sha256").update(Buffer.from(wav)).digest("hex");
  project.assets.push({ id: assetId, name: "Synthetic sample clock.wav", media_type: "audio/wav",
    content_sha256: digest, source_revision: null });
  project.audio = { ...project.audio, active_voice_track_id: trackId, cues: [], transcript: [], voice_tracks: [{
    id: trackId, asset_id: assetId, label: "Synthetic sample clock", sample_rate_hz: 8000, channels: 1,
    measured_duration: { num: "1", den: "1" }, source_sha256: digest, loudness_lufs: null, true_peak_dbfs: null,
  }] };
  const cut = { num: "18014398509481985", den: "36028797018963968" };
  expect(Number(cut.num) / Number(cut.den)).toBe(0.5);
  project.scenes[0].duration = cut;
  project.scenes[0].beats = [];
  project.scenes[1].start = cut;
  await attachVoiceFixture(page, boot, [wav], [trackId]);
  await page.goto("/");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Audio").click();
  await button("Listen to an original voice take").click();
  await page.getByRole("checkbox", { name: "Confirm original take listening rights" }).check();
  await button("Load original take for playback").click();
  await button("Review active take on project timeline").click();
  await button("Timeline").click();
  const player = page.getByLabel("Timeline audio playback", { exact: true });
  await expect.poll(() => player.evaluate(node => (node as HTMLAudioElement).duration)).toBe(1);
  const scene = page.locator(".preview-stage .frame-meta span").first();
  const revision = page.locator(".command-bar .revision-chip"), before = await revision.innerText();
  await player.evaluate(node => { (node as HTMLAudioElement).currentTime = .5; });
  await expect(page.locator(".timeline-header .timecode")).toHaveText("00:00:15");
  await expect(scene).toHaveText(project.scenes[0].name);
  await player.evaluate(node => { (node as HTMLAudioElement).currentTime = 4001 / 8000; });
  await expect(scene).toHaveText(project.scenes[1].name);
  await expect(revision).toHaveText(before);
});

test("editable A/B studies use one verified voice and no samples outside their shared scene",async({page})=>{
  const boot=structuredClone(fixtureBootstrap);boot.native_sdk.mode="tauri";
  const project=boot.project,scene=project.scenes[0],donor=project.branch_workspaces.find(row=>row.branch_id!==project.active_branch)!;
  const bytes=originalWav(8000,1,1700,2);
  const digest=createHash("sha256").update(Buffer.from(bytes)).digest("hex");
  const trackId="11111111-1111-4111-8111-111111111111",assetId="33333333-3333-4333-8333-333333333333";
  project.assets.push({id:assetId,name:"Shared original.wav",media_type:"audio/wav",content_sha256:digest,source_revision:null});
  project.audio={...project.audio,active_voice_track_id:trackId,transcript:[],cues:[],voice_tracks:[{
    id:trackId,asset_id:assetId,label:"Shared measured voice",source_sha256:digest,sample_rate_hz:8000,channels:1,
    measured_duration:{num:"2",den:"1"},loudness_lufs:null,true_peak_dbfs:null,
  }]};
  scene.start={num:"1",den:"4"};scene.duration={num:"1",den:"1"};
  donor.current_state.scenes[0]=structuredClone(scene);donor.current_state.audio=structuredClone(project.audio);
  await attachVoiceFixture(page,boot,[bytes],[trackId]);
  await page.goto("/");
  await page.getByRole("button",{name:"Review",exact:true}).click();
  await page.getByRole("button",{name:"Start a combination draft",exact:true}).click();
  const sceneSelect=page.getByLabel("Combination scene",{exact:true});
  await page.getByLabel("Combination donor branch",{exact:true}).selectOption(donor.branch_id);
  await sceneSelect.selectOption(scene.id);
  const panel=page.getByRole("region",{name:"Editable strategy source studies",exact:true});
  await expect(panel.getByRole("img")).toHaveCount(2);
  await panel.getByRole("button",{name:"Listen to the shared active voice",exact:true}).click();
  const load=panel.getByRole("button",{name:"Load the shared voice window",exact:true});
  const rights=panel.getByRole("checkbox",{name:"Confirm original take listening rights"});
  const calls=()=>page.evaluate(()=>(window as unknown as {__VOICE_TAKE_CALLS__:unknown[]}).__VOICE_TAKE_CALLS__.length);
  await expect(load).toBeDisabled();expect(await calls()).toBe(0);
  await rights.check();await load.click();
  const player=page.getByLabel("Timeline audio playback",{exact:true});
  await expect.poll(()=>player.evaluate(node=>(node as HTMLAudioElement).duration)).toBe(1);
  const time=panel.getByLabel("Combination comparison time",{exact:true});
  await expect(time).toHaveValue("0");
  const originalUrl=await player.getAttribute("src");
  await player.evaluate(async node=>{const media=node as HTMLAudioElement;media.muted=true;await media.play();});
  await expect.poll(async()=>Number(await time.inputValue())).toBeGreaterThan(.1);
  await expect.poll(()=>player.evaluate(node=>(node as HTMLAudioElement).ended)).toBe(true);
  await expect(time).toHaveValue("1");
  await expect(player).toHaveAttribute("src",originalUrl!);
  expect(await calls()).toBe(1);
  await sceneSelect.selectOption("");
  await expect(player).toHaveCount(0);
  expect(await calls()).toBe(1);
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r"+project.revision);
});
