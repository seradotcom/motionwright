import {createHash} from "node:crypto";
import {copyFile,mkdir,readFile,unlink,writeFile} from "node:fs/promises";
import {expect,test} from "@playwright/test";
import {ScopedChangeService} from "./support/scopedChangeService";

test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN||!process.env.MOTIONWRIGHT_ASSET_PREVIEW_MP4,
  "An exact-source StudioService and a real synthetic MP4 fixture are required.");
test.describe.configure({timeout:120_000,retries:0});
const sha=(bytes:Buffer)=>createHash("sha256").update(bytes).digest("hex");
function wav():Buffer {
  const rate=48_000,data=Buffer.alloc(44+rate*2);
  data.write("RIFF",0);data.writeUInt32LE(data.length-8,4);data.write("WAVEfmt ",8);
  data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);
  data.writeUInt32LE(rate,24);data.writeUInt32LE(rate*2,28);data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);
  data.write("data",36);data.writeUInt32LE(rate*2,40);
  for(let sample=0;sample<rate;sample++)data.writeInt16LE(Math.round(Math.sin(sample*2*Math.PI*440/rate)*4000),44+sample*2);
  return data;
}

test("Assets plays original MP4 and WAV from real CAS after input deletion and Store restart, then closes private readers",async({page},info)=>{
  const service=await ScopedChangeService.create({databasePath:info.outputPath("service","assets.sqlite3"),desktopInvokeFixture:true});
  let finalized=false;
  try{
    let project=(await service.fixtureBootstrap()).project;
    await mkdir(info.outputPath("originals"),{recursive:true});
    const videoPath=info.outputPath("originals","original.mp4"),audioPath=info.outputPath("originals","original.wav");
    await copyFile(process.env.MOTIONWRIGHT_ASSET_PREVIEW_MP4!,videoPath);
    const video=await readFile(videoPath),audio=wav();
    await writeFile(audioPath,audio,{flag:"wx"});
    project=await service.importAsset(project,videoPath,"Editorial source.mp4","video/mp4");
    project=await service.importAsset(project,audioPath,"Voice source.wav","audio/wav");
    await unlink(videoPath);await unlink(audioPath);
    const saved=project;
    // Transport adapter only: the shared Rust registry resolves every range
    // from the real retained SQLite/CAS source. No response media is mocked.
    await page.route("http://motionwright-asset.localhost/**",async route=>{
      const request=route.request(),token=new URL(request.url()).pathname.slice(1);
      const response=await service.invoke<{status:number;media_type:string;content_length:number;content_range:string|null;body:number[]}>(
        "asset_preview_test_range",{request:{stream_token:token,method:request.method(),range:request.headers()["range"]??null}});
      const headers:Record<string,string>={"content-type":response.media_type,"content-length":String(response.content_length),
        "accept-ranges":"bytes","cache-control":"no-store","x-content-type-options":"nosniff"};
      if(response.content_range)headers["content-range"]=response.content_range;
      await route.fulfill({status:response.status,headers,body:Buffer.from(response.body)});
    });
    await service.attachFixturePage(page,project.id);await page.goto("/");
    await page.getByRole("button",{name:"Show media list",exact:true}).click();
    const inspect=async(name:string,kind:"video"|"audio",original:Buffer,duration:number)=>{
      await page.getByRole("button",{name:"Preview original "+name,exact:true}).click();
      const dialog=page.getByRole("dialog",{name:"Original imported media",exact:true});
      await expect(dialog).toBeVisible();
      const player=dialog.locator(kind);
      await expect.poll(()=>player.evaluate((element:HTMLMediaElement)=>element.readyState)).toBeGreaterThanOrEqual(2);
      await expect.poll(()=>player.evaluate((element:HTMLMediaElement)=>element.duration)).toBeCloseTo(duration,1);
      if(kind==="video")expect(await player.evaluate((element:HTMLVideoElement)=>element.videoWidth>0&&element.videoHeight>0)).toBe(true);
      await player.evaluate(async(element:HTMLMediaElement)=>{element.muted=true;await element.play();});
      await expect.poll(()=>player.evaluate((element:HTMLMediaElement)=>element.currentTime)).toBeGreaterThan(0.1);
      await player.evaluate((element:HTMLMediaElement)=>{element.pause();element.currentTime=element.duration*.7;});
      await expect.poll(()=>player.evaluate((element:HTMLMediaElement)=>element.currentTime)).toBeCloseTo(duration*.7,1);
      await expect.poll(()=>player.evaluate((element:HTMLMediaElement)=>!element.seeking&&element.readyState>=2)).toBe(true);
      const token=new URL((await player.getAttribute("src"))!).pathname.slice(1);
      const originalReply=await service.invoke<{status:number;body:number[]}>("asset_preview_test_range",
        {request:{stream_token:token,method:"GET",range:null}});
      expect(originalReply.status).toBe(200);expect(sha(Buffer.from(originalReply.body))).toBe(sha(original));
      await dialog.getByRole("button",{name:"Close preview",exact:true}).click();
      await expect(dialog).toBeHidden();
      await expect.poll(async()=> (await service.invoke<{status:number}>("asset_preview_test_range",
        {request:{stream_token:token,method:"HEAD",range:null}})).status).toBe(410);
    };
    await inspect("Editorial source.mp4","video",video,4);
    await inspect("Voice source.wav","audio",audio,1);
    expect(await service.project(project.id)).toEqual(saved);
    await service.close();await service.start();await page.reload();
    await inspect("Editorial source.mp4","video",video,4);
    expect(await service.project(project.id)).toEqual(saved);
    const closed=await service.finalizeClosedStore(info.outputPath("closed-store"),saved,[],[async()=>{await page.close();}]);
    finalized=true;expect(closed.oracle?.project).toEqual(saved);expect(service.lifecycleTaints).toEqual([]);
  }finally{
    if(!page.isClosed())await page.close();
    if(!finalized)await service.close();
  }
});


test("Assets decodes original PNG and JPEG from reopened CAS with exact bytes and private-reader cleanup",async({page},info)=>{
  // Genuine static fixtures encoded by Chromium before import. No image response
  // is fabricated; the displayed bytes subsequently come from the Rust CAS reader.
  const encoded=await page.evaluate(()=>{
    const canvas=document.createElement("canvas");canvas.width=16;canvas.height=32;
    const context=canvas.getContext("2d")!;
    context.fillStyle="#ed4b30";context.fillRect(0,0,16,16);
    context.fillStyle="#196fd6";context.fillRect(0,16,16,16);
    const portrait = canvas.toDataURL("image/png").split(",")[1];
    canvas.width=32;canvas.height=16;
    context.fillStyle="#ed4b30";context.fillRect(0,0,16,16);
    context.fillStyle="#196fd6";context.fillRect(16,0,16,16);
    return [portrait,canvas.toDataURL("image/jpeg",.9).split(",")[1]];
  });
  const originals=[
    {name:"Brand original.png",mime:"image/png",width:16,height:32,bytes:Buffer.from(encoded[0],"base64")},
    {name:"Product original.jpg",mime:"image/jpeg",width:32,height:16,bytes:Buffer.from(encoded[1],"base64")},
  ];
  const service=await ScopedChangeService.create({databasePath:info.outputPath("service","images.sqlite3"),desktopInvokeFixture:true});
  let finalized=false;
  try{
    let project=(await service.fixtureBootstrap()).project;
    await mkdir(info.outputPath("image-originals"),{recursive:true});
    for(const item of originals){
      const path=info.outputPath("image-originals",item.name.replaceAll(" ","-"));
      await writeFile(path,item.bytes,{flag:"wx"});
      project=await service.importAsset(project,path,item.name,item.mime);
      await unlink(path);
    }
    const saved=project;
    await service.close();await service.start();
    await page.route("http://motionwright-asset.localhost/**",async route=>{
      const request=route.request(),token=new URL(request.url()).pathname.slice(1);
      const response=await service.invoke<{status:number;media_type:string;content_length:number;content_range:string|null;body:number[]}>(
        "asset_preview_test_range",{request:{stream_token:token,method:request.method(),range:request.headers()["range"]??null}});
      const headers:Record<string,string>={"content-type":response.media_type,"content-length":String(response.content_length),
        "cache-control":"no-store","x-content-type-options":"nosniff"};
      if(response.content_range)headers["content-range"]=response.content_range;
      await route.fulfill({status:response.status,headers,body:Buffer.from(response.body)});
    });
    await service.attachFixturePage(page,project.id);await page.goto("/");
    await page.getByRole("button", { name: "Media", exact: true }).press("Enter");
    const media = page.getByRole("region", { name: "Media library", exact: true });
    await expect(media.getByRole("heading", { name: "Media", exact: true })).toBeFocused();
    await page.setViewportSize({ width: 390, height: 850 });
    const filter = media.getByRole("searchbox", { name: "Find assets", exact: true });
    for(const item of originals){
      await filter.fill(item.name);
      const assets = media.getByRole("list", { name: "Saved assets" });
      const asset = assets.getByRole("button").filter({ hasText: item.name });
      const format = item.name.slice(item.name.lastIndexOf(".") + 1).toUpperCase();
      await expect(asset.getByText(format, { exact: true })).toBeVisible();
      await asset.press("Enter");
      await expect(asset).toHaveAttribute("aria-pressed", "true");
      const detail = media.getByRole("heading", { name: item.name, exact: true });
      await expect(detail).toBeFocused();
      await expect(detail).toBeInViewport();
      await media.getByRole("button", { name: "Back to selected file", exact: true }).press("Enter");
      await expect(asset).toBeFocused();
      await expect(media.getByRole("region", { name: "Selected asset" })).toContainText("Local file");
      await expect.poll(() => media.evaluate(panel => panel.scrollWidth - panel.clientWidth)).toBeLessThanOrEqual(1);
      const preview = media.getByRole("button", { name: "Preview original " + item.name, exact: true });
      if (item.mime === "image/png") await page.screenshot({ path: info.outputPath("media-390.png") });
      await preview.press("Enter");
      const dialog=page.getByRole("dialog",{name:"Original imported media",exact:true});
      const image=dialog.getByRole("img",{name:"Original image "+item.name,exact:true});
      await expect(image).toBeVisible();
      await expect.poll(()=>image.evaluate(
        (node:HTMLImageElement)=>[node.naturalWidth,node.naturalHeight]
      )).toEqual([item.width,item.height]);
      await expect(dialog.getByText(item.width + " \u00d7 " + item.height + " pixels",{exact:true})).toBeVisible();
      await expect(dialog.locator("audio,video")).toHaveCount(0);
      const token=new URL((await image.getAttribute("src"))!).pathname.slice(1);
      const actual=await service.invoke<{status:number;media_type:string;body:number[]}>("asset_preview_test_range",
        {request:{stream_token:token,method:"GET",range:null}});
      expect(actual.status).toBe(200);expect(actual.media_type).toBe(item.mime);
      expect(sha(Buffer.from(actual.body))).toBe(sha(item.bytes));
      const close = dialog.getByRole("button",{name:"Close preview",exact:true});
      if (item.mime === "image/png") {
        await page.setViewportSize({ width: 320, height: 420 });
        await dialog.getByText("Source details", { exact: true }).press("Enter");
        await dialog.getByText("SHA-256", { exact: true }).scrollIntoViewIfNeeded();
        await expect.poll(() => dialog.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
        await expect(close).toBeInViewport({ ratio: 1 });
        await page.screenshot({ path: info.outputPath("original-portrait-details-320.png") });
      }
      await close.click();
      await expect(dialog).toHaveCount(0);
      await page.setViewportSize({ width: 390, height: 850 });
      await expect(preview).toBeFocused();
      await expect.poll(async()=> (await service.invoke<{status:number}>("asset_preview_test_range",
        {request:{stream_token:token,method:"HEAD",range:null}})).status).toBe(410);
    }
    expect(await service.project(project.id)).toEqual(saved);
    const closed=await service.finalizeClosedStore(info.outputPath("closed-store"),saved,[],[async()=>{await page.close();}]);
    finalized=true;expect(closed.oracle?.project).toEqual(saved);expect(service.lifecycleTaints).toEqual([]);
  }finally{
    if(!page.isClosed())await page.close();
    if(!finalized)await service.close();
  }
});
