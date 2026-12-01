import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {expect,test} from "./support/selectedSyntheticProject";
import {fixtureBootstrap} from "../src/fixture";

// Component lifecycle coverage using synthetic media and a fixture transport.
// The separate Service journey proves SQLite/CAS; this does not attest Desktop.
test("original preview retains its source through React setup and isolates modal keyboard playback",async({page})=>{
  const path=process.env.MOTIONWRIGHT_REVIEW_MEDIA_FIXTURE;
  test.skip(!path,"An explicitly synthetic H.264/AAC fixture is required.");
  const bytes=await readFile(path!);
  const digest=createHash("sha256").update(bytes).digest("hex");
  const boot=structuredClone(fixtureBootstrap);
  boot.native_sdk.mode="tauri";
  const asset={id:"b530778e-e494-4521-967f-ef5b8032139e",name:"Component source.mp4",
    media_type:"video/mp4",content_sha256:digest,source_revision:"synthetic fixture"};
  boot.project.assets.push(asset);
  const ranges:number[]=[];
  await page.route("http://motionwright-asset.localhost/**",async route=>{
    const raw=route.request().headers()["range"];
    const selected=raw?.match(/^bytes=(\d+)-(\d*)$/);
    const start=selected?Number(selected[1]):0;
    const end=selected&&selected[2]?Math.min(Number(selected[2]),bytes.length-1):bytes.length-1;
    const body=bytes.subarray(start,end+1);
    ranges.push(body.length);
    const headers:Record<string,string>={"content-type":"video/mp4","content-length":String(body.length),
      "accept-ranges":"bytes","cache-control":"no-store"};
    if(selected)headers["content-range"]="bytes "+start+"-"+end+"/"+bytes.length;
    await route.fulfill({status:selected?206:200,headers,body});
  });
  await page.addInitScript(({boot,asset,size})=>{
    const runtime=window as unknown as {__TAURI_INTERNALS__:{invoke:(command:string,args?:Record<string,unknown>)=>Promise<unknown>};
      __assetOpens:string[];__assetCloses:string[];__holdAssetOpen:boolean;
      __pendingAssetOpens:Array<{token:string;finish:(ok:boolean)=>void}>};
    runtime.__assetOpens=[];runtime.__assetCloses=[];runtime.__holdAssetOpen=false;runtime.__pendingAssetOpens=[];
    runtime.__TAURI_INTERNALS__={invoke:async(command,args)=>{
      if(command==="bootstrap"||command==="project_projection_head"||command==="open_project")
        return window.__SYNTHETIC_PROJECT_READ__(command,args,boot);
      if(command==="asset_preview_close"){
        runtime.__assetCloses.push((args?.request as {stream_token:string}).stream_token);return null;
      }
      if(command==="asset_preview_open"){
        const token="22222222-2222-4222-8222-"+String(runtime.__assetOpens.length+1).padStart(12,"0");
        runtime.__assetOpens.push(token);
        if(!runtime.__holdAssetOpen)throw new Error("The saved original is unavailable.");
        const descriptor={schema:"motionwright.original-asset-preview/1",project_id:boot.project.id,generation:boot.project.generation,
          revision:boot.project.revision,asset_id:asset.id,stream_token:token,url:"http://motionwright-asset.localhost/"+token,
          sha256:asset.content_sha256,size_bytes:size,max_range_bytes:4194304,media_type:"video/mp4"};
        return new Promise((resolve,reject)=>runtime.__pendingAssetOpens.push({
          token,finish:ok=>ok?resolve(descriptor):reject(new Error("The saved original is unavailable.")),
        }));
      }
      throw new Error("Unexpected component fixture command: "+command);
    }};
  },{boot,asset,size:bytes.length});
  await page.setViewportSize({width:390,height:844});
  await page.goto("/");
  await page.getByRole("button",{name:"Media",exact:true}).press("Enter");
  const media=page.getByRole("region",{name:"Media library",exact:true});
  const search=media.getByRole("searchbox",{name:"Find assets",exact:true});
  const type=media.getByRole("combobox",{name:"Asset type",exact:true});
  await search.fill(asset.name);
  await type.selectOption({label:"Audio"});
  await expect(media.getByRole("status")).toHaveText("No matching assets.");
  const clear=media.getByRole("button",{name:"Clear filters",exact:true});
  await clear.press("Enter");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await expect(type).toHaveValue("");
  await search.fill(asset.name);
  const launcher=media.getByRole("button",{name:"Preview original "+asset.name,exact:true});
  const dialog=page.getByRole("dialog",{name:"Original imported media",exact:true});
  const retry=dialog.getByRole("button",{name:"Reopen original media",exact:true});
  const status=dialog.getByRole("status");
  const hold=(value:boolean)=>page.evaluate(value=>{
    (window as unknown as {__holdAssetOpen:boolean}).__holdAssetOpen=value;
  },value);
  const pendingCount=()=>page.evaluate(()=>(window as unknown as {__pendingAssetOpens:unknown[]}).__pendingAssetOpens.length);
  const finish=(ok:boolean)=>page.evaluate(ok=>{
    const queue=(window as unknown as {__pendingAssetOpens:Array<{token:string;finish:(ok:boolean)=>void}>}).__pendingAssetOpens;
    const item=queue.shift();
    if(!item)throw new Error("No pending preview open");
    item.finish(ok);
    return item.token;
  },ok);

  await launcher.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("The saved original is unavailable.");
  await hold(true);
  await retry.press("Enter");
  await expect(retry).toBeFocused();
  await expect(retry).toHaveAttribute("aria-disabled","true");
  await expect(retry).toHaveAttribute("aria-busy","true");
  await expect(status).toHaveText("Checking the saved original…");
  await retry.press("Enter");
  await expect.poll(pendingCount).toBe(1);
  await finish(false);
  await expect(dialog.getByRole("alert")).toContainText("The saved original is unavailable.");
  await expect(retry).toBeFocused();
  await expect(retry).toHaveAttribute("aria-disabled","false");

  await retry.press("Enter");
  await expect(retry).toBeFocused();
  await expect.poll(pendingCount).toBe(1);
  await finish(true);
  const video=dialog.locator("video");
  try {
    await expect.poll(()=>video.evaluate(v=>(v as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(2);
  } catch(error) {
    console.log("ORIGINAL_MEDIA_COMPONENT",await video.evaluate(v=>({src:v.getAttribute("src"),current:(v as HTMLVideoElement).currentSrc,
      error:(v as HTMLVideoElement).error?.message,ready:(v as HTMLVideoElement).readyState})),ranges);
    throw error;
  }
  await expect(status).toHaveText("Original media ready.");
  await expect(dialog.getByRole("heading",{name:"Original imported media"})).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.getByRole("button",{name:"Pause design preview",exact:true})).toHaveCount(0);
  await video.evaluate(async node=>{const v=node as HTMLVideoElement;v.muted=true;await v.play();});
  await expect.poll(()=>video.evaluate(v=>(v as HTMLVideoElement).currentTime)).toBeGreaterThan(.1);
  const handle=await video.elementHandle();
  const selected=new URL((await video.getAttribute("src"))!).pathname.slice(1);
  await dialog.getByRole("button",{name:"Close preview",exact:true}).click();
  await expect(dialog).toHaveCount(0);
  expect(await handle!.evaluate(v=>(v as HTMLVideoElement).paused)).toBe(true);
  await expect.poll(()=>page.evaluate(token=>(window as unknown as {__assetCloses:string[]}).__assetCloses.includes(token),selected)).toBe(true);
  expect(ranges.length).toBeGreaterThan(0);

  await hold(false);
  await launcher.press("Enter");
  await expect(retry).toBeVisible();
  await hold(true);
  await retry.press("Enter");
  await expect(retry).toBeFocused();
  await expect.poll(pendingCount).toBe(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(launcher).toBeFocused();
  const late=await finish(true);
  await expect.poll(()=>page.evaluate(token=>(window as unknown as {__assetCloses:string[]}).__assetCloses.includes(token),late)).toBe(true);
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + boot.project.revision);
});
