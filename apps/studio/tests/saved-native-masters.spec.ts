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

test("a saved original is discovered and decoded without an audio measurement or production request",async({page})=>{
  const source=process.env.MOTIONWRIGHT_REVIEW_MEDIA_FIXTURE;
  test.skip(!source,"Requires the existing synthetic MP4; this test never renders one.");
  const bytes=await readFile(source!);const sha=createHash("sha256").update(bytes).digest("hex");
  await page.route("http://motionwright-media.localhost/**",route=>route.fulfill({contentType:"video/mp4",body:bytes}));
  await open(page);const current=await selection(page);
  await find(page).click();await expect.poll(async()=>(await calls(page)).length).toBe(1);
  await resolve(page,1,inventory(current,sha));await choose(page).click();
  await expect.poll(async()=>(await calls(page)).length).toBe(2);
  const request=(await calls(page))[1].args!.request;
  expect(request).toEqual({project_id:current.projectId,generation:current.generation,revision:current.revision,
    deliverable_id:current.deliverableId,mux_receipt_id:receipt,expected_master_sha256:sha});
  await resolve(page,2,descriptor(current,sha,bytes.length));
  const video=page.locator("video");
  await expect.poll(()=>video.evaluate(el=>(el as HTMLVideoElement).duration)).toBe(4);
  await expect(page.getByText("Read-only recovery; export permissions from an earlier session are not restored.")).toBeVisible();
  const original=await video.elementHandle();
  await video.evaluate(async el=>{const media=el as HTMLVideoElement;media.muted=true;await media.play();});
  await expect.poll(()=>video.evaluate(el=>(el as HTMLVideoElement).currentTime)).toBeGreaterThan(.1);
  await page.evaluate(value=>window.__NATIVE_AV_AUDIO_QC__.setSelection(value),{...current,revision:current.revision+1});
  await expect(video).toHaveCount(0);
  expect(await original!.evaluate(el=>(el as HTMLVideoElement).paused)).toBe(true);
  await expect(choose(page)).toHaveCount(0);
  expect((await calls(page)).map(call=>call.command)).toEqual(["native_av_saved_master_inventory","review_native_av_master"]);
  await page.reload();await expect(find(page)).toBeVisible();
  expect(await calls(page)).toEqual([]);
  await expect(page.locator("video")).toHaveCount(0);
});

test("reads QC for the selected saved mux when another receipt has the same SHA-256", async ({page}) => {
  await open(page);
  const current = await selection(page), sha = "1".repeat(64), size = 16*1024*1024+1;
  await find(page).click();
  await expect.poll(() => calls(page)).toHaveLength(1);
  await resolve(page,1,inventory(current,sha));
  await choose(page).click();
  await expect.poll(() => calls(page)).toHaveLength(2);
  await resolve(page,2,{...descriptor(current,sha,size),schema:"motionwright.native-av-review/3",
    url:"motionwright-media://localhost/"+stream,native_window:true,
    saved_master_technical_readback:{
      schema:"motionwright.saved-master-technical-readback/1",project_id:current.projectId,generation:current.generation,
      revision:current.revision,deliverable_id:current.deliverableId,mux_receipt_id:receipt,artifact_sha256:sha,
      artifact_bytes:size,observation:{status:"unknown"},
    },
  });
  await expect(page.getByRole("button",{name:"Open original in native player",exact:true})).toBeVisible();
  const panel = page.getByRole("region",{name:"Audio QC for this saved MP4",exact:true});
  await panel.getByRole("button",{name:"Read audio QC for this master",exact:true}).click();
  await expect.poll(() => calls(page)).toHaveLength(3);
  expect((await calls(page))[2].command).toBe("native_av_audio_qc_receipt_inventory");
  const correct = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const other = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  await resolve(page,3,{kind:"inventory",inventory:{
    project_id:current.projectId,generation:current.generation,revision:current.revision,deliverable_id:current.deliverableId,
    legacy_unbound_count:0,unavailable_count:0,items:[
      {decoded_measurement_receipt_id:other,master_sha256:sha,mux_receipt_id:stream},
      {decoded_measurement_receipt_id:correct,master_sha256:sha,mux_receipt_id:receipt},
    ],
  }});
  await expect.poll(() => calls(page)).toHaveLength(4);
  expect((await calls(page))[3]).toMatchObject({command:"recover_native_av_audio_qc",args:{request:{
    project_id:current.projectId,generation:current.generation,revision:current.revision,deliverable_id:current.deliverableId,
    decoded_measurement_receipt_id:correct,expected_master_sha256:sha,expected_mux_receipt_id:receipt,
  }}});
  await resolve(page,4,{kind:"unavailable",reason:"measurement_unavailable"});
  await expect(panel.getByRole("region",{name:"Native numeric audio QC",exact:true})).toContainText("Audio QC unavailable");
  expect((await calls(page)).map(row=>row.command)).toEqual([
    "native_av_saved_master_inventory","review_native_av_master","native_av_audio_qc_receipt_inventory","recover_native_av_audio_qc",
  ]);
  await panel.getByRole("button",{name:"Read audio QC for this master",exact:true}).click();
  await expect.poll(() => calls(page)).toHaveLength(5);
  await resolve(page,5,{kind:"inventory",inventory:{
    project_id:current.projectId,generation:current.generation,revision:current.revision,deliverable_id:current.deliverableId,
    legacy_unbound_count:0,unavailable_count:0,items:[
      {decoded_measurement_receipt_id:other,master_sha256:sha,mux_receipt_id:stream},
      {decoded_measurement_receipt_id:correct,master_sha256:sha},
    ],
  }});
  await expect(panel.getByRole("status")).toContainText("A completed audio measurement for this exact mux receipt is unavailable.");
  expect(await calls(page)).toHaveLength(5);
});

test("records only the selected saved master and recovers a lost Graph acknowledgement by reading", async ({page}) => {
  await page.goto("/tests/fixtures/native-av-audio-qc.html?saved=1&graph-record=1");
  const current = await selection(page), sha = "1".repeat(64);
  const scope = {project_id:current.projectId,generation:current.generation,revision:current.revision};
  const graph = page.getByRole("region",{name:"Graph provenance for this saved MP4",exact:true});
  const record = graph.getByRole("button",{name:"Record saved MP4 in Graph",exact:true});
  const read = graph.getByRole("button",{name:"Read Graph provenance",exact:true});
  const owner = "5".repeat(64), foreign = "6".repeat(64);
  const grant = {...scope, token, effect:"reconcile_graph", one_time:true, graph_connection_identity:owner};
  const pendingKey = "motionwright.saved-master-graph/" + [current.projectId,current.generation,receipt].join("/");
  await find(page).click();
  await expect.poll(() => calls(page)).toHaveLength(1);
  await resolve(page,1,inventory(current,sha));

  await record.click();
  await expect.poll(async()=> (await calls(page)).at(-1)).toMatchObject({
    command:"issue_effect_grant",args:{request:{...scope,effect:"reconcile_graph",subject:"saved-master|"+receipt}},
  });
  await resolve(page,2,{...grant,revision:current.revision+1});
  await expect(graph.getByRole("status")).toContainText("permission did not match");
  expect(await calls(page)).toHaveLength(2);

  await record.click();
  await expect.poll(()=>calls(page)).toHaveLength(3);
  await resolve(page,3,grant);
  await expect.poll(async()=> (await calls(page)).at(-1)).toMatchObject({
    command:"reconcile_native_project_graph",args:{request:{...scope,effect_grant:token,
      saved_master:{receipt_id:receipt,source:{
        deliverable_id:current.deliverableId,source_revision:current.revision,expected_master_sha256:sha,
      }},
    }},
  });
  await resolve(page,4,{outcome:"not_recorded",message:"The selected connection did not record the master."});
  await expect(graph.getByRole("status")).toContainText("did not record");
  await expect(record).toBeEnabled();

  await record.click();
  await expect.poll(()=>calls(page)).toHaveLength(5);
  await resolve(page,5,grant);
  await expect.poll(()=>calls(page)).toHaveLength(6);
  await page.evaluate(()=>window.__NATIVE_AV_AUDIO_QC__.reject(6,"Transport closed"));
  await expect(graph.getByRole("status")).toContainText("could not be confirmed");
  await expect(record).toBeDisabled();

  await page.reload();
  await find(page).click();
  await expect.poll(()=>calls(page)).toHaveLength(1);
  await resolve(page,1,inventory(current,sha));
  await expect(record).toBeDisabled();
  await read.click();
  await expect.poll(()=>calls(page)).toHaveLength(2);
  await resolve(page,2,null);
  await expect(record).toBeDisabled();

  await read.click();
  await expect.poll(()=>calls(page)).toHaveLength(3);
  const reply = {
    ...scope,source_revision:current.revision,subject:receipt,graph_project:"prj_"+"f".repeat(32),
    connection_identity:owner,
    provenance:{
      schema:"semwright.native-graph-provenance/1",subject_generation:current.generation,
      subject_revision:String(current.revision),subject_sha256:sha,
      view:{snapshot:8,asset:{asset:{id:"asset_"+"b".repeat(32),label:"Saved MP4 master",locator:{
        kind:"native",resource:{provider:"driver:motionwright",resource:"project:"+current.projectId},
        stable_id:receipt,
      }},latest_revision:"rev_"+"d".repeat(32),knowledge:{freshness:"unknown"}},
        reasons:[{kind:"observation_required"}],unknown_frontier:true,truncated:false},
      inputs:[
        {asset:"asset_"+"a".repeat(32),label:"Original mux audio",used_revision:"rev_"+"1".repeat(32),
          observed_revision:"rev_"+"1".repeat(32),requires_reconcile:true},
        {asset:"asset_"+"e".repeat(32),label:"Original mux video",used_revision:"rev_"+"2".repeat(32),
          observed_revision:"rev_"+"2".repeat(32),requires_reconcile:true},
      ],
    },
  };
  await resolve(page,3,{
    ...reply,provenance:{...reply.provenance,view:{...reply.provenance.view,
      asset:{...reply.provenance.view.asset,latest_revision:null}}},
  });
  await expect(graph.getByRole("status")).toContainText("could not be confirmed");
  await expect(record).toBeDisabled();

  await read.click();
  await expect.poll(()=>calls(page)).toHaveLength(4);
  await resolve(page,4,{...reply,connection_identity:foreign});
  await expect(graph.getByRole("status")).toContainText("original Semwright connection");
  await expect(record).toBeDisabled();
  await expect(graph).not.toContainText("Original mux video");
  expect(await page.evaluate(key=>localStorage.getItem(key),pendingKey)).toBe(owner);

  await read.click();
  await expect.poll(()=>calls(page)).toHaveLength(5);
  await resolve(page,5,reply);
  await expect(graph).toContainText("Original mux video");
  await expect(graph).toContainText("Original mux audio");
  await expect(record).toHaveCount(0);
  expect((await calls(page)).map(call=>call.command)).toEqual([
    "native_av_saved_master_inventory","native_dependency_provenance","native_dependency_provenance",
    "native_dependency_provenance","native_dependency_provenance",
  ]);
  expect(await page.evaluate(key=>localStorage.getItem(key),pendingKey)).toBeNull();

  await page.evaluate(key=>localStorage.setItem(key,"pending"),pendingKey);
  await page.reload();
  await find(page).click();
  await expect.poll(()=>calls(page)).toHaveLength(1);
  await resolve(page,1,inventory(current,sha));
  await expect(record).toBeDisabled();
  await read.click();
  await expect.poll(()=>calls(page)).toHaveLength(2);
  await resolve(page,2,reply);
  await expect(graph).toContainText("Original mux audio");
  expect((await calls(page)).map(call=>call.command)).toEqual([
    "native_av_saved_master_inventory","native_dependency_provenance",
  ]);
  expect(await page.evaluate(key=>localStorage.getItem(key),pendingKey)).toBeNull();
});

test("opens the exact historical master for review without activating its source", async ({page}) => {
  await page.goto("/tests/fixtures/native-av-audio-qc.html?saved=1&playback=1&export=1&retired-profile=1");
  const initial = await selection(page);
  const current = {...initial, revision: initial.revision + 5};
  await page.evaluate(value => window.__NATIVE_AV_AUDIO_QC__.setSelection(value), current);
  const oldRevision = current.revision - 2;
  const sha = "1".repeat(64);
  await page.getByLabel("Earlier source revision", {exact:true}).fill(String(oldRevision));
  await find(page).click();
  const currentScope = {project_id:current.projectId, generation:current.generation, revision:current.revision,
    source_revision:oldRevision};
  await expect.poll(() => calls(page)).toEqual([expect.objectContaining({
    command:"native_av_saved_master_inventory", args:{request:currentScope},
  })]);
  const {deliverable_id,...original} = inventory({...current,revision:oldRevision},sha);
  const result = {...original,schema:"motionwright.saved-master-inventory/2",
    items:[{...original.items[0],fps_num:24,deliverable_id,profile_name:"Retired 16:9 master"}]};
  await resolve(page,1,result);
  await expect(page.getByText("Retired 16:9 master",{exact:true})).toBeVisible();
  const graph = page.getByRole("region", { name: "Graph provenance for this saved MP4", exact: true });
  const readGraph = graph.getByRole("button", { name: "Read Graph provenance", exact: true });
  const graphReply = {
    ...currentScope, subject: receipt, graph_project: "prj_" + "f".repeat(32), connection_identity: "5".repeat(64),
    provenance: {
      schema: "semwright.native-graph-provenance/1",
      subject_generation: current.generation, subject_revision: String(oldRevision), subject_sha256: sha,
      view: { snapshot: 8, asset: {
        asset: { id: "asset_" + "b".repeat(32), label: "Retained MP4", locator: {
          kind: "native", resource: { provider: "driver:motionwright", resource: "project:" + current.projectId },
          stable_id: receipt,
        } }, latest_revision: "rev_" + "d".repeat(32), knowledge: { freshness: "stale" },
      }, reasons: [{ kind: "input_changed", asset: "asset_" + "e".repeat(32) }], unknown_frontier: false, truncated: false },
      inputs: [{ asset: "asset_" + "e".repeat(32), label: "Saved project source",
        used_revision: "rev_" + "1".repeat(32), observed_revision: "rev_" + "2".repeat(32), requires_reconcile: false }],
    },
  };
  await readGraph.click();
  await expect.poll(async () => (await calls(page)).at(-1)).toMatchObject({
    command: "native_dependency_provenance", args: { request: {
      project_id: current.projectId, generation: current.generation, revision: current.revision, subject: receipt,
      saved_master: { deliverable_id, source_revision: oldRevision, expected_master_sha256: sha },
    } },
  });
  await resolve(page,2,{...graphReply, provenance: {...graphReply.provenance, subject_sha256: "2".repeat(64)}});
  await expect(graph.getByRole("status")).toContainText("does not match");
  await expect(graph).not.toContainText("Saved project source");
  await readGraph.click();
  await expect.poll(() => calls(page)).toHaveLength(3);
  await resolve(page,3,graphReply);
  await expect(graph).toContainText("The input revision changed · Saved project source");
  await expect(graph).toContainText("Source r"+oldRevision);
  await choose(page).click();
  await expect.poll(async () => (await calls(page)).at(-1)).toMatchObject({
    command:"review_native_av_master", args:{request:{...currentScope,deliverable_id:current.deliverableId,mux_receipt_id:receipt,expected_master_sha256:sha}},
  });
  const size = 16*1024*1024+1;
  const recovered = {...descriptor(current,sha,size), schema:"motionwright.native-av-review/3",
    url:"motionwright-media://localhost/"+stream, native_window:true,
    saved_master_technical_readback:{
      schema:"motionwright.saved-master-technical-readback/1",project_id:current.projectId,generation:current.generation,
      revision:oldRevision,deliverable_id:current.deliverableId,mux_receipt_id:receipt,artifact_sha256:sha,
      artifact_bytes:size,observation:{status:"unknown"},
    },
  };
  await resolve(page,4,{...recovered,saved_master_technical_readback:{...recovered.saved_master_technical_readback,
    revision:current.revision}});
  await expect(page.getByRole("button",{name:"Open original in native player"})).toHaveCount(0);
  await page.getByRole("button",{name:"Retry readback"}).click();
  await expect.poll(async () => (await calls(page)).length).toBe(5);
  await resolve(page,5,recovered);
  await expect(page.getByRole("button",{name:"Open original in native player"})).toBeVisible();
  await expect(page.getByText("Historical original master from source r"+oldRevision+".")).toBeVisible();
  await expect(page.getByRole("button",{name:/export.*original|prepare.*delivery/i})).toHaveCount(0);
  expect((await selection(page)).revision).toBe(current.revision);
  expect((await calls(page)).map(call=>call.command)).toEqual([
    "native_av_saved_master_inventory","native_dependency_provenance","native_dependency_provenance",
    "review_native_av_master","review_native_av_master",
  ]);
  await page.evaluate(value=>window.__NATIVE_AV_AUDIO_QC__.setSelection(value),{...current,revision:current.revision+1});
  await expect(page.getByRole("button",{name:"Open original in native player"})).toHaveCount(0);
});

test("a large original requires an explicit native playback gesture and closes on revision change",async({page})=>{
  await open(page);const current=await selection(page), sha="1".repeat(64);
  await find(page).click();await expect.poll(async()=>(await calls(page)).length).toBe(1);
  await resolve(page,1,inventory(current,sha));await choose(page).click();
  await expect.poll(async()=>(await calls(page)).length).toBe(2);
  await resolve(page,2,{...descriptor(current,sha,16*1024*1024+1),
    url:"motionwright-media://localhost/"+stream,native_window:true});
  const launch=page.getByRole("button",{name:"Open original in native player"});
  await expect(launch).toBeVisible();
  expect(await calls(page)).toHaveLength(2);
  await launch.click();
  await expect.poll(async()=>(await calls(page)).length).toBe(3);
  expect((await calls(page))[2]).toMatchObject({command:"open_native_av_playback",args:{
    request:{project_id:current.projectId,generation:current.generation,revision:current.revision,
      stream_token:stream,expected_master_sha256:sha}}});
  await page.evaluate(value=>window.__NATIVE_AV_AUDIO_QC__.setSelection(value),{...current,revision:current.revision+1});
  await expect.poll(async()=>(await calls(page)).length).toBe(4);
  expect((await calls(page))[3]).toMatchObject({command:"close_native_av_playback",args:{streamToken:stream}});
  await resolve(page,3,null);await resolve(page,4,null);
  await expect(launch).toHaveCount(0);
  expect(await calls(page)).toHaveLength(4);
});

test("shows observations for the selected saved master without assigning an Effect Conformance verdict", async ({page}) => {
  await page.route("http://motionwright-media.localhost/**", route => route.abort());
  await open(page);
  const current = await selection(page);
  const sha = "1".repeat(64);
  await find(page).click();
  await expect.poll(async () => (await calls(page)).length).toBe(1);
  await resolve(page, 1, inventory(current, sha));
  await choose(page).click();
  await expect.poll(async () => (await calls(page)).length).toBe(2);
  await resolve(page, 2, {
    ...descriptor(current, sha, 1000), schema: "motionwright.native-av-review/3",
    saved_master_technical_readback: {
      schema: "motionwright.saved-master-technical-readback/2",
      project_id: current.projectId, generation: current.generation, revision: current.revision,
      deliverable_id: current.deliverableId, mux_receipt_id: receipt, artifact_sha256: sha, artifact_bytes: 1000,
      observation: {
        status: "observed", method: "mlt-h264-aac-master-rec709-v1", method_version: 1,
        observation_sha256: "2".repeat(64),
        video: {width: 1920, height: 1080, fps_num: 30, fps_den: 1, first_frame: 0, end_frame_exclusive: 120, exact_clock: true},
        audio: {sample_rate: 48000, channels: 2, start_sample: 0, presented_samples: 191984, authored_samples: 192000},
        encoding: {
          video_codec: "h264", pixel_format: "yuv420p",
          color: { matrix: 1, range: 1, primaries: 1, transfer: 1 },
          decoded_all_pixels_opaque: true, audio_codec: "aac", channel_layout: "stereo",
        },
      },
    },
  });
  const readback = page.getByRole("group", {name: "Saved original technical observation"});
  await expect(readback).toContainText("1920 × 1080");
  await expect(readback).toContainText("191984 presented samples");
  await expect(readback).toContainText("192000 authored samples");
  await expect(readback).toContainText("H.264 · yuv420p · BT.709 primaries, transfer and matrix · limited range");
  await expect(readback).toContainText("Opaque decoded RGBA · AAC stereo");
  await expect(readback).toContainText("Effect Conformance · UNKNOWN");
  await page.evaluate(value => window.__NATIVE_AV_AUDIO_QC__.setSelection(value), {...current, revision: current.revision + 1});
  await expect(readback).toHaveCount(0);
  expect((await calls(page)).map(call => call.command)).toEqual(["native_av_saved_master_inventory", "review_native_av_master"]);
});

test("late and foreign saved-media discovery cannot populate a changed source",async({page})=>{
  await open(page);const current=await selection(page);
  await find(page).click();await expect.poll(async()=>(await calls(page)).length).toBe(1);
  await page.evaluate(value=>window.__NATIVE_AV_AUDIO_QC__.setSelection(value),{...current,revision:current.revision+1});
  await resolve(page,1,inventory(current));
  await expect(choose(page)).toHaveCount(0);await expect(find(page)).toBeEnabled();
  await find(page).click();await expect.poll(async()=>(await calls(page)).length).toBe(2);
  await resolve(page,2,inventory(current));
  await expect(page.getByRole("alert")).toHaveText("Saved originals are unavailable for this source and owner connection. Your project is unchanged.");
  await expect(choose(page)).toHaveCount(0);
  expect((await calls(page)).map(call=>call.command)).toEqual(["native_av_saved_master_inventory","native_av_saved_master_inventory"]);
});

test("a saved original with a mismatched returned hash stays closed without fallback or QC",async({page})=>{
  await open(page);const current=await selection(page);
  await find(page).click();await expect.poll(async()=>(await calls(page)).length).toBe(1);
  await resolve(page,1,inventory(current));await choose(page).click();
  await expect.poll(async()=>(await calls(page)).length).toBe(2);
  await resolve(page,2,descriptor(current,"2".repeat(64),1000));
  await expect(page.getByRole("alert")).toContainText("Native MP4 review unavailable");
  await expect(page.locator("video")).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Retry readback"})).toBeEnabled();
  expect((await calls(page)).map(call=>call.command)).toEqual(["native_av_saved_master_inventory","review_native_av_master"]);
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
    project_id:current.projectId,generation:current.generation,revision:current.revision,
    stream_token:stream,expected_master_sha256:smallReviewSha,
  }}});
  expect((await calls(page))[2].args!.request).not.toHaveProperty("export_token");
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
    await expect(page.getByRole("alert")).toContainText("This WebView could not decode the recovered original MP4.");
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
test("saved delivery requests fresh destination permission and copies only the selected original",async({page})=>{
  const current=await selectForExport(page);
  await page.getByRole("checkbox",{name:"Write saved MP4 integrity receipt"}).check();
  await page.getByRole("button",{name:"Export saved original MP4",exact:true}).click();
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
  await expect(page.getByRole("status",{name:"Saved MP4 delivery receipt"})).toContainText("Exported and verified");

  const button=page.getByRole("button",{name:"Export saved original MP4",exact:true});
  await page.getByRole("textbox",{name:"Saved MP4 export path",exact:true}).fill("E:\\Exports\\occupied.mp4");
  await button.click();
  await expect.poll(() => calls(page).then(rows=>rows.filter(c=>c.command==="issue_effect_grant").length)).toBe(2);
  const nextGrant=(await calls(page)).filter(c=>c.command==="issue_effect_grant").at(-1)!;
  await resolve(page,nextGrant.id,{token});
  await expect.poll(() => calls(page).then(rows=>rows.filter(c=>c.command==="export_saved_native_av_master").length)).toBe(2);
  const refusal=(await calls(page)).filter(c=>c.command==="export_saved_native_av_master").at(-1)!;
  const {effect_grant: _token,...original}=refusal.args!.request as Record<string, unknown>;
  await page.evaluate(({id,original})=>window.__NATIVE_AV_AUDIO_QC__.reject(id,{
    ...original,schema:"motionwright.saved-master-export-failure/1",certainty:"not_started",
    message:"The export destination is occupied.",
  }),{id:refusal.id,original});
  await expect(page.getByRole("region",{name:"Deliver saved original MP4"}).getByRole("alert")).toContainText("occupied");
  await expect(button).toBeEnabled();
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
  const button=page.getByRole("button",{name:"Export saved original MP4",exact:true});
  await expect(button).toBeDisabled();
  await selectForExport(page);
  await page.getByRole("textbox",{name:"Saved MP4 export path",exact:true}).fill("E:\\Exports\\other.mp4");
  await expect(button).toBeDisabled();
  expect((await calls(page)).map(call=>call.command)).toEqual([
    "native_av_saved_master_inventory","review_native_av_master",
  ]);
});

const privateDeliveryReloadCases = [
  "lost reply", "reload during commit", "declined permission",
  "confirmed pre-publication refusal", "wrong-plan refusal", "a saved edit",
] as const;

async function checkPrivateDeliveryReload(page: Page, outcome: typeof privateDeliveryReloadCases[number]) {
  await page.goto("/tests/fixtures/native-av-audio-qc.html?saved=1&private-delivery=1");
  const current = await selection(page);
  const slot = page.getByRole("region", {name: "Private delivery slot"});
  const prepare = slot.getByRole("button", {name: "Prepare private delivery"});
  const approve = slot.getByRole("button", {name: "Approve and commit privately"});
  const inspect = slot.getByRole("button", {name: "Inspect private slot"});
  const sha256 = "1".repeat(64);
  const priorCommitId = "55555555-5555-4555-8555-555555555555";
  const prepared = {
    subject: "private-delivery:" + "b".repeat(64),
    plan: {
      project_id: current.projectId, generation: current.generation, revision: current.revision,
      deliverable_id: current.deliverableId, mux_receipt_id: receipt, previous_commit_id: priorCommitId,
      artifact: {sha256, size_bytes: 1024},
    },
  };
  const manifest = {commit_id: "44444444-4444-4444-8444-444444444444", plan: prepared.plan};
  await find(page).click();
  await resolve(page, 1, inventory(current));
  await choose(page).click();
  await inspect.click();
  const priorSha256 = "2".repeat(64);
  const priorManifest = {
    commit_id: priorCommitId,
    plan: {...manifest.plan, previous_commit_id: null, artifact: {sha256: priorSha256, size_bytes: 2048}},
  };
  const inspection = (stored: typeof priorManifest | typeof manifest, revision = current.revision) => ({
    project_id: current.projectId, generation: current.generation, deliverable_id: current.deliverableId,
    revision, manifest: stored,
  });
  await resolve(page, 3, inspection(priorManifest));
  await expect(slot.getByRole("status")).toContainText(priorSha256);
  await prepare.click();
  await expect.poll(async () => (await calls(page)).at(-1)?.command).toBe("prepare_private_delivery");
  await resolve(page, 4, prepared);
  await expect(slot.getByText(`Expected slot commit ${priorCommitId}.`)).toBeVisible();
  expect((await calls(page)).map(call => call.command)).toEqual([
    "native_av_saved_master_inventory", "review_native_av_master", "inspect_private_delivery", "prepare_private_delivery",
  ]);
  await approve.click();
  await expect.poll(async () => (await calls(page)).at(-1)?.args?.request).toMatchObject({
    effect: "promote_private_delivery", subject: prepared.subject,
  });
  if (outcome === "declined permission") {
    await page.evaluate(() => window.__NATIVE_AV_AUDIO_QC__.reject(5, "Local permission was declined."));
    await expect(slot.getByRole("alert")).toHaveText("Local permission was declined.");
    await expect(slot.getByRole("status")).toContainText(priorSha256);
    await expect(prepare).toBeEnabled();
    await expect(approve).toHaveCount(0);
    expect((await calls(page)).filter(call => call.command === "commit_private_delivery")).toHaveLength(0);
    await prepare.click();
    await expect.poll(async () => (await calls(page)).at(-1)?.command).toBe("prepare_private_delivery");
    await resolve(page, 6, prepared);
    await expect(approve).toBeEnabled();
    return;
  }
  await resolve(page, 5, {token});
  await expect.poll(async () => (await calls(page)).at(-1)?.args?.request).toEqual({
    plan: prepared.plan, effect_grant: token,
  });
  if (outcome !== "reload during commit") {
    const failure = outcome === "lost reply" || outcome === "a saved edit" ? "Connection closed before acknowledgement." : {
      schema: "motionwright.private-delivery-failure/1",
      subject: outcome === "wrong-plan refusal" ? "private-delivery:" + "c".repeat(64) : prepared.subject,
      certainty: "not_started", message: "Original media read capacity is busy.",
    };
    await page.evaluate(reason => window.__NATIVE_AV_AUDIO_QC__.reject(6, reason), failure);
    if (outcome === "confirmed pre-publication refusal") {
      await expect(slot.getByRole("alert")).toHaveText("Original media read capacity is busy.");
      await expect(slot.getByRole("status")).toContainText(priorSha256);
      await expect(prepare).toBeEnabled();
      await expect(approve).toHaveCount(0);
    } else {
      await expect(slot.getByRole("alert")).toContainText("Inspect the slot");
      await expect(prepare).toBeDisabled();
      await expect(approve).toBeDisabled();
      await expect(slot.getByRole("status")).toHaveCount(0);
    }
  }
  expect((await calls(page)).filter(call => call.command === "commit_private_delivery")).toHaveLength(1);

  await page.reload();
  const reopened = outcome === "a saved edit" ? {...current, revision: current.revision + 1} : current;
  if (reopened !== current) {
    await page.evaluate(value => window.__NATIVE_AV_AUDIO_QC__.setSelection(value), reopened);
  }
  await find(page).click();
  await resolve(page, 1, inventory(reopened));
  await choose(page).click();
  if (outcome === "confirmed pre-publication refusal") {
    await expect(prepare).toBeEnabled();
    expect((await calls(page)).map(call => call.command)).toEqual([
      "native_av_saved_master_inventory", "review_native_av_master",
    ]);
    return;
  }
  await expect(prepare).toBeDisabled();
  await expect(slot.getByRole("alert")).toContainText("Inspect the slot");
  await inspect.click();
  await resolve(page, 3, inspection(priorManifest));
  await expect(slot.getByRole("status")).toContainText(priorSha256);
  await expect(slot.getByRole("alert")).toContainText("previous outcome is not yet confirmed");
  await expect(prepare).toBeDisabled();

  await inspect.click();
  await resolve(page, 4, inspection(outcome === "a saved edit" ? priorManifest : manifest, reopened.revision));
  await expect(slot.getByRole("status")).toContainText(outcome === "a saved edit" ? priorSha256 : sha256);
  await expect(approve).toHaveCount(0);
  await expect(prepare).toBeEnabled();
  expect((await calls(page)).map(call => call.command)).toEqual([
    "native_av_saved_master_inventory", "review_native_av_master", "inspect_private_delivery", "inspect_private_delivery",
  ]);
}

for (const outcome of privateDeliveryReloadCases) {
  const title = outcome === "declined permission"
    ? "private delivery permits fresh review after a declined permission"
    : "private delivery approves the exact plan across reload after " + outcome;
  test(title, ({page}) => checkPrivateDeliveryReload(page, outcome));
}
