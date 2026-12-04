import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {test,expect,type Page} from "@playwright/test";

async function openProgramOriginal(page:Page, expectedSha?:string) {
  const source=process.env.MOTIONWRIGHT_REVIEW_MEDIA_FIXTURE;
  test.skip(!source,"Requires the existing synthetic four-second H.264/AAC fixture; never renders a replacement.");
  const bytes=await readFile(source!);
  await page.addInitScript(({bytes,sha})=>{
    const app=window as unknown as {
      __PROGRAM_CLIP_SHA__:string;__PROGRAM_ORIGINAL_READS__:unknown[];
      __TAURI_INTERNALS__:{invoke:(command:string,args?:Record<string,unknown>)=>Promise<Uint8Array>};
    };
    app.__PROGRAM_CLIP_SHA__=sha;app.__PROGRAM_ORIGINAL_READS__=[];
    app.__TAURI_INTERNALS__={invoke:async(command,args)=>{
      if(command!=="review_native_av_master")throw new Error("Unexpected synthetic operation: "+command);
      app.__PROGRAM_ORIGINAL_READS__.push(args?.request);
      return Uint8Array.from(bytes);
    }};
  },{bytes:[...bytes],sha:expectedSha??createHash("sha256").update(bytes).digest("hex")});
  await page.goto("/tests/fixtures/program-multisegment.html");
  const program=page.getByRole("region",{name:"Program preview"});
  await program.getByRole("button",{name:"Review final AV"}).click();
  return program;
}

test("one original MP4 continues across Program segment handoff and releases on source change",async({page})=>{
  const program=await openProgramOriginal(page);
  const video=program.locator("video");
  await expect.poll(()=>video.evaluate(el=>(el as HTMLVideoElement).duration)).toBe(4);
  const original=await video.elementHandle();
  await video.evaluate(async el=>{const media=el as HTMLVideoElement;media.muted=true;media.currentTime=1.8;await media.play();});
  await expect(page.getByLabel("Observed source scene")).toHaveText("Second original segment");
  await expect.poll(()=>video.evaluate(el=>(el as HTMLVideoElement).currentTime)).toBeGreaterThan(2);
  expect(await original!.evaluate(node=>node===document.querySelector('[aria-label="Program preview"] video'))).toBe(true);
  await video.evaluate(el=>{(el as HTMLVideoElement).playbackRate=.125;});
  await page.getByRole("button",{name:"Seek five milliseconds ahead"}).click();
  await expect.poll(()=>video.evaluate(el=>(el as HTMLVideoElement).paused),{timeout:2000}).toBe(true);
  const nearby=Number(await page.getByLabel("Requested nearby editorial seek").innerText());
  await expect.poll(()=>video.evaluate(el=>(el as HTMLVideoElement).currentTime)).toBeCloseTo(nearby,4);
  await page.getByRole("button",{name:"Seek second original to three seconds"}).click();
  await expect.poll(()=>video.evaluate(el=>(el as HTMLVideoElement).paused)).toBe(true);
  await expect.poll(()=>video.evaluate(el=>(el as HTMLVideoElement).currentTime)).toBeCloseTo(3,4);
  await expect(page.getByLabel("Observed Program playhead")).toHaveText("3.000000");

  const observeNextFrame = () => video.evaluate(element=>{
    const player=element as HTMLVideoElement;
    delete player.dataset.presentedPts;
    player.requestVideoFrameCallback((_,frame)=>{player.dataset.presentedPts=String(frame.mediaTime);});
  });
  const presentedPts = () => video.evaluate(element=>Number((element as HTMLVideoElement).dataset.presentedPts));
  await expect.poll(()=>video.evaluate(element=>(element as HTMLVideoElement).seeking)).toBe(false);
  await observeNextFrame();
  await page.getByRole("button",{name:"Seek just before the cut",exact:true}).click();
  await expect(page.getByLabel("Observed Program playhead")).toHaveText("2.000000");
  await expect(page.getByLabel("Observed source scene")).toHaveText("First original segment");
  await expect(video).toBeVisible();
  await expect.poll(()=>video.evaluate(el=>({time:(el as HTMLVideoElement).currentTime,seeking:(el as HTMLVideoElement).seeking})))
    .toEqual({time:expect.closeTo(59.5/30,4),seeking:false});
  await expect.poll(presentedPts).toBeCloseTo(59/30,5);
  await expect(program.getByText("This exact editorial seek uses original MP4 frame 60.",{exact:true})).toBeVisible();
  expect(await original!.evaluate(node=>node===document.querySelector('[aria-label="Program preview"] video'))).toBe(true);

  await observeNextFrame();
  await page.getByRole("button",{name:"Seek to the exact cut",exact:true}).click();
  await expect(page.getByLabel("Observed source scene")).toHaveText("Second original segment");
  await expect.poll(()=>video.evaluate(el=>(el as HTMLVideoElement).currentTime)).toBeCloseTo(2,4);
  await expect.poll(presentedPts).toBeCloseTo(2,5);
  await expect(program.getByText(/This exact editorial seek uses original MP4 frame/)).toHaveCount(0);
  expect(await original!.evaluate(node=>node===document.querySelector('[aria-label="Program preview"] video'))).toBe(true);
  await video.evaluate(async el=>{const media=el as HTMLVideoElement;media.currentTime=.5;await media.play();});
  await page.getByRole("button",{name:"Change saved revision"}).click();
  await expect(video).toHaveCount(0);
  expect(await original!.evaluate(node=>(node as HTMLVideoElement).paused)).toBe(true);
  await expect(program.getByRole("button",{name:"Review final AV"})).toHaveCount(0);
  const reads=await page.evaluate(()=>(window as unknown as {__PROGRAM_ORIGINAL_READS__:unknown[]}).__PROGRAM_ORIGINAL_READS__);
  expect(reads).toHaveLength(1);
  expect(reads[0]).toMatchObject({export_token:"77777777-7777-4777-8777-777777777777",stream:true});
  expect(Object.keys(reads[0] as object).sort()).toEqual(["project_id","generation","revision","export_token","stream"].sort());
});

test("a paused MP4 cannot move the Program playhead after editorial playback takes over",async({page})=>{
  const program=await openProgramOriginal(page);
  const video=program.locator("video");
  await expect.poll(()=>video.evaluate(el=>(el as HTMLVideoElement).duration)).toBe(4);
  await video.evaluate(async node=>{
    const player=node as HTMLVideoElement;
    player.muted=true;
    player.currentTime=.5;
    await player.play();
    player.addEventListener("pause",()=>{player.dataset.pauseObserved="true";},{once:true});
  });
  await page.getByRole("button",{name:"Start editorial playback"}).click();
  await expect(video).toHaveAttribute("data-pause-observed","true");
  const start=await page.getByLabel("Editorial playback start").innerText();
  const playhead=page.getByLabel("Observed Program playhead");
  await expect(playhead).toHaveText(start);
  await video.evaluate(async node=>{
    const player=node as HTMLVideoElement;
    player.currentTime=1.5;
    await player.play();
  });
  await expect.poll(async()=>Number(await playhead.innerText())).toBeGreaterThan(1.5);
});

test("binary playback refuses an MP4 with a different digest from the selected original",async({page})=>{
  const program=await openProgramOriginal(page,"1".repeat(64));
  await expect(program.getByRole("alert")).toContainText("The original master could not be read in this session.",{timeout:2500});
  await expect(program.locator("video")).toHaveCount(0);
  const reads=await page.evaluate(()=>(window as unknown as {__PROGRAM_ORIGINAL_READS__:unknown[]}).__PROGRAM_ORIGINAL_READS__);
  expect(reads).toHaveLength(1);
});
