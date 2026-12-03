import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {test,expect,type Page} from "@playwright/test";
import type {AudioQcFixtureSelection} from "./fixtures/native-av-audio-qc";

// Real components and decoder with explicit synthetic IPC. SQLite reopening is
// verified separately by Native tests; this fixture grants no production proof.
const receipt="11111111-1111-4111-8111-111111111111";
const stream="22222222-2222-4222-8222-222222222222";
const token="33333333-3333-4333-8333-333333333333";
const calls=(page:Page)=>page.evaluate(()=>window.__NATIVE_AV_AUDIO_QC__.calls());
const selection=(page:Page)=>page.evaluate(()=>window.__NATIVE_AV_AUDIO_QC__.selection());
const find=(page:Page)=>page.getByRole("button",{name:"Find saved MP4s",exact:true});
const choose=(page:Page)=>page.getByRole("button",{name:"Review saved original "+receipt,exact:true});
async function resolve(page:Page,id:number,value:unknown){
  await page.evaluate(({id,value})=>window.__NATIVE_AV_AUDIO_QC__.resolve(id,value),{id,value});
}
function inventory(source:AudioQcFixtureSelection,sha="1".repeat(64)){
  return {schema:"motionwright.saved-master-inventory/1",project_id:source.projectId,generation:source.generation,
    revision:source.revision,deliverable_id:source.deliverableId,truncated:false,
    items:[{mux_receipt_id:receipt,master_sha256:sha,frame_count:120,fps_num:30,fps_den:1}]};
}
function descriptor(source:AudioQcFixtureSelection,sha:string,size:number){
  return {schema:"motionwright.native-av-review/1",project_id:source.projectId,generation:source.generation,
    revision:source.revision,deliverable_id:source.deliverableId,export_token:token,stream_token:stream,
    url:"http://motionwright-media.localhost/"+stream,sha256:sha,size_bytes:size,max_range_bytes:4*1024*1024,media_type:"video/mp4"};
}
async function open(page:Page){
  await page.goto("/tests/fixtures/native-av-audio-qc.html?saved=1&playback=1");
  await expect(page.getByRole("region",{name:"Saved original MP4s",exact:true})).toBeVisible();
  expect(await calls(page)).toEqual([]);
}

test("a saved original is discovered and decoded without an audio measurement or production request",async({page},info)=>{
  const source=process.env.MOTIONWRIGHT_REVIEW_MEDIA_FIXTURE;
  test.skip(!source,"Requires the existing synthetic MP4; this test never renders one.");
  const bytes=await readFile(source!);const sha=createHash("sha256").update(bytes).digest("hex");
  await page.route("http://motionwright-media.localhost/**",route=>route.fulfill({contentType:"video/mp4",body:bytes}));
  await page.setViewportSize({width:390,height:844});
  await open(page);const current=await selection(page);
  await find(page).press("Enter");
  await expect(find(page)).toBeFocused();
  await expect.poll(async()=>(await calls(page)).length).toBe(1);
  const available=inventory(current,sha);
  for (let index = 1; index <= 11; index++) {
    const itemReceipt = "22222222-2222-4222-8222-" + String(index).padStart(12, "0");
    available.items.push({ ...available.items[0], mux_receipt_id: itemReceipt });
  }
  await resolve(page,1,available);
  await expect(page.getByRole("heading",{name:"12 saved MP4s",exact:true})).toBeFocused();
  await choose(page).press("Enter");
  const review=page.getByRole("region",{name:"Review saved MP4",exact:true});
  const reviewHeading=review.getByRole("heading",{name:"Review saved MP4",exact:true});
  await expect(reviewHeading).toBeFocused();
  await expect(reviewHeading).toBeInViewport({ratio:1});
  await expect.poll(async()=>(await calls(page)).length).toBe(2);
  const request=(await calls(page))[1].args!.request;
  expect(request).toEqual({project_id:current.projectId,generation:current.generation,revision:current.revision,
    deliverable_id:current.deliverableId,mux_receipt_id:receipt,expected_master_sha256:sha});
  const player = review.getByRole("region",{name:"Native master playback review",exact:true});
  await expect(review.getByText("Project revision",{exact:true})).toHaveCount(1);
  await expect(player.getByText("H.264/AAC",{exact:true})).toBeVisible();
  await expect(player.getByText(/Original master from source/)).toHaveCount(0);
  await expect(player.getByText(/Recovered for review/)).toHaveCount(0);
  const retry = player.getByRole("button",{name:"Retry readback",exact:true});
  await resolve(page,2,descriptor(current,"f".repeat(64),bytes.length));
  await expect(player.getByRole("alert")).toContainText("Native MP4 review unavailable");
  await expect(player.getByText(/Recovered for review/)).toHaveCount(0);
  await retry.press("Enter");
  await expect(retry).toBeFocused();
  await expect(retry).toHaveAttribute("aria-disabled","true");
  await expect(retry).toBeInViewport({ratio:1});
  await page.screenshot({path:info.outputPath("saved-mp4-retrying-390.png")});
  await expect(player.getByRole("status",{name:"Original MP4 readback"})).toContainText("Checking the original master");
  await retry.press("Enter");
  await expect.poll(async()=>(await calls(page)).length).toBe(3);
  expect((await calls(page))[2].args!.request).toEqual(request);
  await resolve(page,3,descriptor(current,sha,bytes.length));
  const video=page.locator("video");
  await expect.poll(()=>video.evaluate(el=>(el as HTMLVideoElement).duration)).toBe(4);
  await expect(video).toBeFocused();
  await expect(retry).toHaveCount(0);
  await expect(page.getByText("Recovered for review. Export requires fresh permission.",{exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath("saved-mp4-review-390.png")});
  const original=await video.elementHandle();
  await video.evaluate(async el=>{const media=el as HTMLVideoElement;media.muted=true;await media.play();});
  await expect.poll(()=>video.evaluate(el=>(el as HTMLVideoElement).currentTime)).toBeGreaterThan(.1);
  await review.getByRole("button",{name:"Close MP4 review",exact:true}).press("Enter");
  await expect(video).toHaveCount(0);
  expect(await original!.evaluate(el=>(el as HTMLVideoElement).paused)).toBe(true);
  await expect(choose(page)).toBeFocused();
  await expect(choose(page)).toBeInViewport({ratio:1});
  await choose(page).press("Enter");
  await expect(reviewHeading).toBeFocused();
  await expect.poll(async()=>(await calls(page)).length).toBe(4);
  await resolve(page,4,descriptor(current,"f".repeat(64),bytes.length));
  await expect(retry).toBeEnabled();
  await retry.press("Enter");
  await expect(retry).toBeFocused();
  await reviewHeading.focus();
  await expect.poll(async()=>(await calls(page)).length).toBe(5);
  await resolve(page,5,descriptor(current,sha,bytes.length));
  await expect.poll(()=>video.evaluate(el=>(el as HTMLVideoElement).duration)).toBe(4);
  await expect(reviewHeading).toBeFocused();
  await expect(retry).toHaveCount(0);
  await page.evaluate(value=>window.__NATIVE_AV_AUDIO_QC__.setSelection(value),{...current,revision:current.revision+1});
  await expect(video).toHaveCount(0);
  expect(await original!.evaluate(el=>(el as HTMLVideoElement).paused)).toBe(true);
  await expect(choose(page)).toHaveCount(0);
  expect((await calls(page)).map(call=>call.command)).toEqual(["native_av_saved_master_inventory",...Array(4).fill("review_native_av_master")]);
  await page.reload();await expect(find(page)).toBeVisible();
  expect(await calls(page)).toEqual([]);
  await expect(page.locator("video")).toHaveCount(0);
});

test("late and foreign saved-media discovery cannot populate a changed source",async({page})=>{
  await open(page);const current=await selection(page);
  await find(page).click();await expect.poll(async()=>(await calls(page)).length).toBe(1);
  await page.evaluate(value=>window.__NATIVE_AV_AUDIO_QC__.setSelection(value),{...current,revision:current.revision+1});
  await resolve(page,1,inventory(current));
  await expect(choose(page)).toHaveCount(0);await expect(find(page)).toBeEnabled();
  await find(page).click();await expect.poll(async()=>(await calls(page)).length).toBe(2);
  await resolve(page,2,inventory(current));
  const error=page.getByRole("alert");
  await expect(error).toHaveText("Saved originals are unavailable for this source and owner connection. Your project is unchanged.");
  await expect(error).toBeFocused();
  await expect(choose(page)).toHaveCount(0);
  await find(page).press("Enter");
  await expect.poll(async()=>(await calls(page)).length).toBe(3);
  const section=page.getByRole("region",{name:"Saved original MP4s",exact:true});
  await section.focus();
  const latest=await selection(page);
  await resolve(page,3,{...inventory(latest),items:[]});
  await expect(section.getByRole("status")).toContainText("No saved MP4");
  await expect(section).toBeFocused();
  expect((await calls(page)).map(call=>call.command)).toEqual([
    "native_av_saved_master_inventory","native_av_saved_master_inventory","native_av_saved_master_inventory",
  ]);
});

test("an earlier original keeps its removed profile and cannot start delivery",async({page},info)=>{
  const sha="1".repeat(64);
  let releaseMedia!:()=>void;
  const holdMedia=new Promise<void>(resolve=>{releaseMedia=resolve;});
  await page.route("http://motionwright-media.localhost/**",async route=>{
    await holdMedia;
    await route.abort();
  });
  try{
    await page.setViewportSize({width:390,height:844});
    await page.goto("/tests/fixtures/native-av-audio-qc.html?saved=1&export=1&playback=1");
    const current=await selection(page), earlier=current.revision-1;
    const originalProfile="44444444-4444-4444-8444-444444444444";
    const filter=page.getByLabel("Source revision",{exact:true});
    await expect(filter).toBeHidden();
    await page.getByText("Earlier revisions",{exact:true}).press("Enter");
    await filter.fill(String(current.revision));
    await expect(filter).toHaveAttribute("aria-invalid","true");
    await expect(find(page)).toBeDisabled();
    expect(await calls(page)).toEqual([]);
    await filter.fill(String(earlier));
    await find(page).press("Enter");
    await expect.poll(async()=>(await calls(page)).length).toBe(1);
    const head={project_id:current.projectId,generation:current.generation,revision:current.revision,source_revision:earlier};
    expect((await calls(page))[0].args!.request).toEqual(head);
    await resolve(page,1,{schema:"motionwright.saved-master-inventory/2",project_id:current.projectId,
      generation:current.generation,revision:earlier,truncated:false,items:[
        {mux_receipt_id:receipt,master_sha256:sha,frame_count:120,fps_num:24,fps_den:1,
          deliverable_id:originalProfile,profile_name:"Original portrait"},
      ]});
    await expect(page.getByRole("heading",{name:"1 saved MP4",exact:true})).toBeFocused();
    await choose(page).press("Enter");
    const review=page.getByRole("region",{name:"Review saved MP4",exact:true});
    await expect(review.getByText("r"+earlier,{exact:true})).toBeVisible();
    await expect(review.getByText("Original portrait",{exact:true})).toBeVisible();
    await expect(review.getByText("Earlier revision, review only.",{exact:true})).toBeVisible();
    await expect.poll(async()=>(await calls(page)).length).toBe(2);
    expect((await calls(page))[1].args!.request).toEqual({...head,deliverable_id:originalProfile,mux_receipt_id:receipt,expected_master_sha256:sha});
    const original=descriptor({...current,deliverableId:originalProfile},sha,1000);
    await resolve(page,2,{...original,source_revision:earlier-1});
    await expect(review.getByRole("alert")).toContainText("Native MP4 review unavailable");
    await expect(review.locator("video")).toHaveCount(0);
    await review.getByRole("button",{name:"Retry readback",exact:true}).press("Enter");
    await expect.poll(async()=>(await calls(page)).length).toBe(3);
    await resolve(page,3,{...original,source_revision:earlier});
    const video=review.locator("video");
    await expect(video).toHaveAttribute("src",original.url);
    await expect(review.getByRole("button",{name:/export|destination/i})).toHaveCount(0);
    await page.screenshot({path:info.outputPath("saved-master-earlier-revision-390.png")});
    await page.evaluate(value=>window.__NATIVE_AV_AUDIO_QC__.setSelection(value),{...current,revision:current.revision+1});
    await expect(review).toHaveCount(0);
    await expect(filter).toHaveValue("");
    expect((await calls(page)).map(call=>call.command)).toEqual([
      "native_av_saved_master_inventory","review_native_av_master","review_native_av_master",
    ]);
  }finally{releaseMedia();}
});

test("a saved original with a mismatched returned hash stays closed without fallback or QC",async({page})=>{
  await open(page);const current=await selection(page);
  await find(page).click();await expect.poll(async()=>(await calls(page)).length).toBe(1);
  await resolve(page,1,inventory(current));await choose(page).click();
  await expect.poll(async()=>(await calls(page)).length).toBe(2);
  await resolve(page,2,descriptor(current,"2".repeat(64),1000));
  await expect(page.getByRole("alert")).toContainText("Native MP4 review unavailable");
  await expect(page.locator("video")).toHaveCount(0);
  const retry=page.getByRole("button",{name:"Retry readback",exact:true});
  await expect(retry).toBeEnabled();
  await retry.press("Enter");
  await expect(retry).toBeFocused();
  await expect(retry).toHaveAttribute("aria-disabled","true");
  await expect.poll(async()=>(await calls(page)).length).toBe(3);
  await resolve(page,3,descriptor(current,"3".repeat(64),1000));
  await expect(retry).toBeEnabled();
  await expect(retry).toBeFocused();
  await expect(page.getByRole("alert")).toContainText("Native MP4 review unavailable");
  expect((await calls(page)).map(call=>call.command)).toEqual([
    "native_av_saved_master_inventory","review_native_av_master","review_native_av_master",
  ]);
});


test("reopening after reload shows the original audio timing without another render or a delivery grant",async({page})=>{
  await page.route("http://motionwright-media.localhost/**",route=>route.abort());
  await page.goto("/tests/fixtures/native-av-audio-qc.html?saved=1&export=1&playback=1");
  await page.reload();
  const current=await selection(page), sha="1".repeat(64);
  await find(page).click();await expect.poll(async()=>(await calls(page)).length).toBe(1);
  const available=inventory(current,sha);
  available.items[0].frame_count=31;
  await resolve(page,1,available);
  await choose(page).click();
  await expect.poll(async()=>(await calls(page)).length).toBe(2);
  const delivery=page.getByRole("region",{name:"Deliver saved original MP4",exact:true});
  await expect(delivery).toHaveCount(0);
  await resolve(page,2,{...descriptor(current,sha,1000),schema:"motionwright.native-av-review/2",
    saved_hybrid_timing:{status:"observed",clock:{exact_video_clock:true,audio_start_sample:0,
      presented_audio_samples:49_584,authored_audio_samples:49_600}}});
  const review=page.getByRole("region",{name:"Native master playback review",exact:true});
  const notice=review.getByRole("status").filter({hasText:"Review only."});
  await expect(notice).toContainText(/49\D?584 samples/);
  await expect(notice).toContainText(/requires 49\D?600/);
  await expect(review.getByRole("alert")).toContainText("This WebView could not decode the recovered original MP4.");
  await expect(page.getByRole("region",{name:"Deliver saved original MP4",exact:true})).toHaveCount(0);
  await review.getByRole("button",{name:"Retry readback",exact:true}).click();
  await expect.poll(async()=>(await calls(page)).length).toBe(3);
  await expect(notice).toContainText(/requires 49\D?600/);
  await expect(page.getByRole("region",{name:"Deliver saved original MP4",exact:true})).toHaveCount(0);
  expect((await calls(page)).map(call=>call.command)).toEqual([
    "native_av_saved_master_inventory","review_native_av_master","review_native_av_master",
  ]);
});

const smallReviewBytes=[0,0,0,24,102,116,121,112,105,115,111,109];
const smallReviewSha=createHash("sha256").update(Uint8Array.from(smallReviewBytes)).digest("hex");

async function selectCustomStream(page:Page,size:number){
  await open(page);
  const current=await selection(page);
  await find(page).click();
  await expect.poll(async()=>(await calls(page)).length).toBe(1);
  const available=inventory(current,smallReviewSha);
  available.items[0].frame_count=31;
  await resolve(page,1,available);
  await choose(page).click();
  await expect.poll(async()=>(await calls(page)).length).toBe(2);
  await resolve(page,2,{
    ...descriptor(current,smallReviewSha,size),
    url:"motionwright-media://localhost/"+stream,
    schema:"motionwright.native-av-review/2",
    saved_hybrid_timing:{status:"observed",clock:{exact_video_clock:true,audio_start_sample:0,
      presented_audio_samples:49_584,authored_audio_samples:49_600}},
  });
  return current;
}

test("a failed private media scheme reads one exact small saved master through bounded IPC",async({page})=>{
  await page.addInitScript(()=>{
    const create=URL.createObjectURL;
    const state={created:[] as [string,number][],revoked:0};
    Object.assign(window,{__reviewBlobs:state});
    URL.createObjectURL=(value)=>{
      if(value instanceof Blob&&value.type==="video/mp4") state.created.push([value.type,value.size]);
      return create.call(URL,value);
    };
    const revoke=URL.revokeObjectURL;
    URL.revokeObjectURL=(url)=>{ state.revoked++;revoke.call(URL,url); };
  });
  const current=await selectCustomStream(page,smallReviewBytes.length);
  await expect.poll(async()=>(await calls(page)).length).toBe(3);
  expect((await calls(page))[2]).toMatchObject({command:"review_native_av_master",args:{request:{
    project_id:current.projectId,generation:current.generation,revision:current.revision,export_token:token,
  }}});
  expect((await calls(page))[2].args!.request).not.toHaveProperty("mux_receipt_id");
  await resolve(page,3,smallReviewBytes);
  const blobs=()=>page.evaluate(()=>Object.getOwnPropertyDescriptor(window,"__reviewBlobs")?.value);
  await expect.poll(async()=>(await blobs()).created).toEqual([["video/mp4",smallReviewBytes.length]]);
  await expect(page.getByRole("status").filter({hasText:"Review only."})).toContainText(/49\D?584 samples/);
  await expect.poll(async()=>(await calls(page)).length).toBe(3);
  await page.evaluate(value=>window.__NATIVE_AV_AUDIO_QC__.setSelection(value),{...current,revision:current.revision+1});
  await expect.poll(async()=>(await blobs()).revoked).toBe(1);
});

for(const [name,bytes] of [
  ["wrong digest",[...smallReviewBytes.slice(0,-1),0]],
  ["wrong length",[...smallReviewBytes,0]],
] as const){
  test(`saved master fallback rejects ${name} before creating a player`,async({page})=>{
    await selectCustomStream(page,smallReviewBytes.length);
    await expect.poll(async()=>(await calls(page)).length).toBe(3);
    await resolve(page,3,bytes);
    await expect(page.getByRole("alert")).toContainText("The original MP4 could not be verified for playback in this WebView.");
    await expect(page.locator("video")).toHaveCount(0);
    expect(await calls(page)).toHaveLength(3);
  });
}

test("a late saved master fallback stays closed after the project changes",async({page})=>{
  const current=await selectCustomStream(page,smallReviewBytes.length);
  await expect.poll(async()=>(await calls(page)).length).toBe(3);
  await page.evaluate(value=>window.__NATIVE_AV_AUDIO_QC__.setSelection(value),{...current,revision:current.revision+1});
  await resolve(page,3,smallReviewBytes);
  await expect(choose(page)).toHaveCount(0);
  await expect(page.locator("video")).toHaveCount(0);
  expect(await calls(page)).toHaveLength(3);
});

test("a large saved master with a failed scheme keeps the range limit",async({page})=>{
  await selectCustomStream(page,16*1024*1024+1);
  await expect(page.getByRole("alert")).toContainText("This WebView could not decode the recovered original MP4.");
  expect(await calls(page)).toHaveLength(2);
});

async function selectForExport(page:Page){
  await page.route("http://motionwright-media.localhost/**",route=>route.abort());
  await page.goto("/tests/fixtures/native-av-audio-qc.html?saved=1&export=1&playback=1");
  const current=await selection(page);
  await find(page).click();await expect.poll(async()=>(await calls(page)).length).toBe(1);
  await resolve(page,1,inventory(current));await choose(page).click();
  await expect.poll(async()=>(await calls(page)).length).toBe(2);
  await resolve(page,2,descriptor(current,"1".repeat(64),1024));
  await expect(page.getByRole("region",{name:"Deliver saved original MP4",exact:true})).toBeVisible();
  await page.getByRole("textbox",{name:"Saved MP4 export path",exact:true}).fill("E:\\Exports\\original.mp4");
  return current;
}
test("saved delivery requests fresh destination permission and copies only the selected original",async({page},info)=>{
  await page.setViewportSize({width:390,height:844});
  const current=await selectForExport(page);
  const originals = page.getByRole("region",{name:"Saved original MP4s",exact:true});
  const originalDigest = originals.getByText("1".repeat(64),{exact:true});
  await expect(originalDigest).toBeHidden();
  await originals.getByText("Original identity",{exact:true}).press("Enter");
  await expect(originalDigest).toBeVisible();
  await originals.getByText("Original identity",{exact:true}).press("Enter");
  await page.getByRole("checkbox",{name:"Write saved MP4 integrity receipt"}).check();
  await page.getByRole("button",{name:"Export saved original MP4",exact:true}).press("Enter");
  await expect.poll(async()=>(await calls(page)).filter(c=>c.command==="issue_effect_grant").length).toBe(1);
  const grant=(await calls(page)).find(c=>c.command==="issue_effect_grant")!;
  expect(grant.args!.request).toEqual({effect:"deliver_local",project_id:current.projectId,
    generation:current.generation,revision:current.revision,subject:"E:\\Exports\\original.mp4"});
  await resolve(page,grant.id,{token});
  await expect.poll(async()=>(await calls(page)).filter(c=>c.command==="export_saved_native_av_master").length).toBe(1);
  const copy=(await calls(page)).find(c=>c.command==="export_saved_native_av_master")!;
  expect(copy.args!.request).toEqual({project_id:current.projectId,generation:current.generation,revision:current.revision,
    deliverable_id:current.deliverableId,mux_receipt_id:receipt,expected_master_sha256:"1".repeat(64),
    effect_grant:token,destination:"E:\\Exports\\original.mp4",include_integrity_manifest:true});
  await resolve(page,copy.id,{destination:"E:\\Exports\\original.mp4",size_bytes:104557,sha256:"1".repeat(64),
    revision:current.revision,deliverable_id:current.deliverableId,source_current:true,
    integrity_manifest_path:"E:\\Exports\\original.mp4.motionwright-integrity.json"});
  const delivery = page.getByRole("status",{name:"Saved MP4 delivery receipt"});
  const heading = delivery.getByRole("heading",{name:"Exported and verified",exact:true});
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(delivery.getByText("original.mp4",{exact:true})).toBeVisible();
  await expect(delivery.getByText("Verified at r"+current.revision,{exact:true})).toBeVisible();
  await expect(delivery.getByText("1".repeat(64),{exact:true})).toBeHidden();
  await page.screenshot({path:info.outputPath("saved-mp4-receipt-390.png")});
  await delivery.getByText("File details",{exact:true}).press("Enter");
  await expect(delivery.getByText("1".repeat(64),{exact:true})).toBeVisible();
  await expect(delivery).toContainText(/original\.mp4\.motionwright-integrity\.json/);
  expect((await calls(page)).some(c=>/assemble|render|measure/.test(c.command))).toBe(false);
});
test("saved delivery stops before copying when project identity changes during permission",async({page})=>{
  const current=await selectForExport(page);
  await page.getByRole("button",{name:"Export saved original MP4",exact:true}).click();
  await expect.poll(async()=>(await calls(page)).filter(c=>c.command==="issue_effect_grant").length).toBe(1);
  const grant=(await calls(page)).find(c=>c.command==="issue_effect_grant")!;
  await page.evaluate(value=>window.__NATIVE_AV_AUDIO_QC__.setSelection(value),{...current,revision:current.revision+1});
  await resolve(page,grant.id,{token});
  expect((await calls(page)).filter(c=>c.command==="export_saved_native_av_master")).toHaveLength(0);
  await expect(page.getByRole("region",{name:"Deliver saved original MP4",exact:true})).toHaveCount(0);
});
test("saved delivery rejects destination ABA while a fresh permission is pending",async({page})=>{
  await selectForExport(page);
  await page.getByRole("button",{name:"Export saved original MP4",exact:true}).click();
  await expect.poll(async()=>(await calls(page)).filter(c=>c.command==="issue_effect_grant").length).toBe(1);
  const grant=(await calls(page)).find(c=>c.command==="issue_effect_grant")!;
  const input=page.getByRole("textbox",{name:"Saved MP4 export path",exact:true});
  await input.fill("E:\\Exports\\other.mp4");await input.fill("E:\\Exports\\original.mp4");
  await resolve(page,grant.id,{token});
  expect((await calls(page)).filter(c=>c.command==="export_saved_native_av_master")).toHaveLength(0);
  await expect(page.getByRole("button",{name:"Export saved original MP4",exact:true})).toBeEnabled();
});
test("an unresolved saved delivery is shown once and is never retried automatically",async({page})=>{
  await selectForExport(page);
  await page.getByRole("button",{name:"Export saved original MP4",exact:true}).click();
  await expect.poll(async()=>(await calls(page)).filter(c=>c.command==="issue_effect_grant").length).toBe(1);
  const grant=(await calls(page)).find(c=>c.command==="issue_effect_grant")!;
  await resolve(page,grant.id,{token});
  await expect.poll(async()=>(await calls(page)).filter(c=>c.command==="export_saved_native_av_master").length).toBe(1);
  const copy=(await calls(page)).find(c=>c.command==="export_saved_native_av_master")!;
  await page.evaluate(id=>window.__NATIVE_AV_AUDIO_QC__.reject(id,"Original delivery unavailable; inspect the destination."),copy.id);
  await expect(page.getByRole("region",{name:"Deliver saved original MP4"}).getByRole("alert")).toContainText("inspect the destination");
  await expect(page.getByRole("status",{name:"Saved MP4 delivery receipt"})).toHaveCount(0);
  await page.evaluate(()=>window.__NATIVE_AV_AUDIO_QC__.settle());
  expect((await calls(page)).filter(c=>c.command==="export_saved_native_av_master")).toHaveLength(1);
});
