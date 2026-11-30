import {expect,test,type Page} from "./support/selectedSyntheticProject";
import type {} from "./fixtures/hybrid-delivery";

// Real DeliveryProfiles + API + draft barriers, synthetic IPC responses.
// No Native render, original media playback, file copy or external grant is attested.
const panel=(page:Page)=>page.getByRole("region",{name:"Native hybrid master",exact:true});
const commands=(page:Page)=>page.evaluate(()=>window.__HYBRID_DELIVERY__.calls());
async function ready(page:Page){
  await panel(page).getByRole("button",{name:"Check hybrid sources",exact:true}).click();
  await expect(panel(page).getByRole("button",{name:"Create hybrid master",exact:true})).toBeEnabled();
}
test.beforeEach(async({page})=>{
  await page.goto("/tests/fixtures/hybrid-delivery.html");
  await expect(panel(page)).toBeVisible();
});
test("five saved hybrid scenes route through three sources and preserve the original review and delivery permissions",async({page})=>{
  await page.goto("/tests/fixtures/hybrid-delivery.html?layout=grouped-motion");
  await expect(panel(page).getByRole("button",{name:"Create hybrid master",exact:true})).toBeDisabled();
  await expect(page.getByRole("button",{name:"Render native segments",exact:true})).toBeDisabled();
  const readiness=page.getByLabel("First native production readiness", { exact: true });
  await readiness.getByRole("link",{name:"Native hybrid master"}).press("Enter");
  await expect(page).toHaveURL(/#delivery-hybrid-master$/);
  await expect(page.getByRole("navigation",{name:"Delivery sections"}).getByRole("link",{name:"Master"})).toHaveAttribute("href","#delivery-hybrid-master");
  await expect(page.getByRole("button",{name:"Assemble native AV master",exact:true})).toHaveCount(0);
  await ready(page);
  await expect(panel(page).getByRole("status")).toContainText("3 sources checked for 5.00 s");
  expect((await commands(page)).filter(call=>call.command==="issue_effect_grant")).toHaveLength(0);
  await page.evaluate(()=>window.__HYBRID_DELIVERY__.holdMaster());
  await panel(page).getByRole("button",{name:"Create hybrid master",exact:true}).click();
  await expect(panel(page).getByRole("status").filter({hasText:"The original operation is in progress"})).toBeVisible();
  await page.evaluate(()=>window.__HYBRID_DELIVERY__.remount());
  await expect(panel(page).getByRole("status").filter({hasText:"The original operation is in progress"})).toBeVisible();
  await page.evaluate(()=>window.__HYBRID_DELIVERY__.resolveMaster());
  await expect(panel(page).getByLabel("Completed original hybrid master")).toContainText("c".repeat(64));
  await expect(panel(page).getByRole("button",{name:"Create hybrid master",exact:true})).toBeDisabled();
  await panel(page).getByRole("button",{name:"Review completed hybrid original",exact:true}).click();
  await expect.poll(async()=>(await commands(page)).filter(call=>call.command==="review_native_av_master").length).toBe(1);
  const delivery=panel(page).getByRole("region",{name:"Deliver saved original MP4",exact:true});
  await delivery.getByRole("textbox",{name:"Saved MP4 export path",exact:true}).fill("/synthetic-output/hybrid.mp4");
  await delivery.getByRole("button",{name:"Export saved original MP4",exact:true}).click();
  await expect.poll(async()=>(await commands(page)).filter(call=>call.command==="export_saved_native_av_master").length).toBe(1);
  const observed=await commands(page);
  expect(observed.filter(call=>call.command==="render_native_hybrid_master")).toHaveLength(1);
  expect(observed.filter(call=>call.command==="issue_effect_grant").map(call=>call.request.effect)).toEqual(["render_local","deliver_local"]);
});
test("a two-source cut checks and creates a master with the normal render permission",async({page})=>{
  await page.goto("/tests/fixtures/hybrid-delivery.html?layout=manim-first");
  await ready(page);
  await expect(panel(page).getByRole("status")).toContainText("2 sources checked for 4.00 s");
  await panel(page).getByRole("button",{name:"Create hybrid master",exact:true}).click();
  const master=panel(page).getByLabel("Completed original hybrid master");
  await expect(master).toContainText("c".repeat(64));
  await expect(master.getByText("4.00 s",{exact:true})).toBeVisible();
  await expect(master.getByText("H.264/AAC",{exact:true})).toBeVisible();
  const observed=await commands(page);
  expect(observed.filter(call=>call.command==="render_native_hybrid_master")).toHaveLength(1);
  expect(observed.filter(call=>call.command==="issue_effect_grant").map(call=>call.request.effect)).toEqual(["render_local"]);
});
test("a shortened presentation of the original audio remains reviewable without requesting delivery",async({page})=>{
  await page.goto("/tests/fixtures/hybrid-delivery.html?layout=short-clock");
  await ready(page);
  await panel(page).getByRole("button",{name:"Create hybrid master",exact:true}).click();
  const notice=panel(page).getByRole("status").filter({hasText:"Review only."});
  await expect(notice).toContainText(/49\D?584 samples/);
  await expect(notice).toContainText(/requires 49\D?600/);
  await panel(page).getByRole("button",{name:"Review completed hybrid original",exact:true}).click();
  await expect.poll(async()=>(await commands(page)).filter(call=>call.command==="review_native_av_master").length).toBe(1);
  await expect(panel(page).getByRole("region",{name:"Deliver saved original MP4",exact:true})).toHaveCount(0);
  expect((await commands(page)).filter(call=>call.command==="issue_effect_grant").map(call=>call.request.effect)).toEqual(["render_local"]);
  await expect(panel(page).getByRole("button",{name:"Create hybrid master",exact:true})).toBeDisabled();
});
test("a project revision arriving during the normal grant dialog prevents native dispatch",async({page})=>{
  await ready(page);
  await page.evaluate(()=>window.__HYBRID_DELIVERY__.holdGrant());
  await panel(page).getByRole("button",{name:"Create hybrid master",exact:true}).click();
  await expect.poll(async()=>(await commands(page)).filter(call=>call.command==="issue_effect_grant").length).toBe(1);
  await page.evaluate(()=>window.__HYBRID_DELIVERY__.changeRevision());
  await page.evaluate(()=>window.__HYBRID_DELIVERY__.resolveGrant());
  await expect(panel(page).getByRole("button",{name:"Check hybrid sources",exact:true})).toBeEnabled();
  expect((await commands(page)).filter(call=>call.command==="render_native_hybrid_master")).toHaveLength(0);
});
test("UNKNOWN returns from Jobs and survives reopening the original profile without another render",async({page})=>{
  let unresolvedReceipt = false;
  let originalProfileId: unknown;
  await page.exposeFunction("__READ_HYBRID_RECEIPTS__", (request: Record<string, unknown>) =>
    unresolvedReceipt && request.deliverable_id === originalProfileId);
  await page.setViewportSize({width:390,height:844});
  await page.goto("/tests/fixtures/hybrid-delivery.html?workspace=studio");
  await page.getByRole("button",{name:"Deliver",exact:true}).press("Enter");
  await ready(page);
  await page.evaluate(()=>window.__HYBRID_DELIVERY__.unknownMaster());
  await panel(page).getByRole("button",{name:"Create hybrid master",exact:true}).click();
  await expect(panel(page).getByRole("alert")).toContainText("Original outcome is unknown");
  await page.evaluate(()=>window.__HYBRID_DELIVERY__.disconnectRuntime());
  await page.getByRole("button",{name:"Recheck Semwright CLI",exact:true}).click();
  await expect(panel(page)).toContainText("Connect a compatible Semwright runtime to render.");
  await expect(page.getByRole("button",{name:"Configure Semwright runtime",exact:true})).toHaveCount(0);
  await expect(panel(page).getByRole("alert")).toContainText("Original outcome is unknown");
  await panel(page).getByRole("button",{name:"Check hybrid sources",exact:true}).click();
  await expect(panel(page).getByRole("button",{name:"Check hybrid sources",exact:true})).toBeEnabled();
  await expect(panel(page).getByRole("button",{name:"Create hybrid master",exact:true})).toBeDisabled();
  await panel(page).getByRole("button",{name:"Open production jobs",exact:true}).press("Enter");
  const jobs=page.getByRole("region",{name:"Production jobs",exact:true});
  await expect(jobs.getByRole("heading",{name:"Production jobs",exact:true})).toBeFocused();
  await expect(jobs.getByRole("row").filter({hasText:"OUTCOME UNKNOWN"})).toContainText("Master 16:9");
  await page.evaluate(()=>window.__HYBRID_DELIVERY__.reconnectRuntime());
  await jobs.getByRole("button",{name:"Back to hybrid master",exact:true}).press("Enter");
  await expect(panel(page)).toBeFocused();
  await expect(panel(page).getByText("Native hybrid master",{exact:true})).toBeInViewport();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r20");
  await expect(panel(page).getByRole("alert")).toContainText("Original outcome is unknown");
  await panel(page).getByRole("button",{name:"Check hybrid sources",exact:true}).click();
  await expect(panel(page).getByRole("status")).toContainText("sources checked");
  await expect(panel(page).getByRole("button",{name:"Create hybrid master",exact:true})).toBeDisabled();
  await panel(page).getByRole("link",{name:"Saved MP4s",exact:true}).press("Enter");
  const saved=page.getByRole("region",{name:"Saved original MP4s",exact:true});
  await expect(saved).toBeFocused();
  await expect(saved.getByText("Saved original MP4s",{exact:true})).toBeInViewport();
  await saved.getByRole("button",{name:"Find saved MP4s",exact:true}).press("Enter");
  await expect(saved.getByRole("status")).toContainText("No saved MP4 with recovery information");
  const observed=await commands(page);
  expect(observed.find(call=>call.command==="native_av_saved_master_inventory")?.request).toMatchObject({
    revision:20,deliverable_id:observed.find(call=>call.command==="render_native_hybrid_master")?.request.deliverable_id,
  });
  expect(observed.filter(call=>call.command==="render_native_hybrid_master")).toHaveLength(1);
  expect((await commands(page)).filter(call=>call.command==="issue_effect_grant")).toHaveLength(1);

  originalProfileId = observed.find(call=>call.command==="render_native_hybrid_master")?.request.deliverable_id;
  unresolvedReceipt = true;
  await page.reload();
  await page.getByRole("button",{name:"Deliver",exact:true}).waitFor();
  await page.evaluate(()=>window.__HYBRID_DELIVERY__.disconnectRuntime());
  await page.getByRole("button",{name:"Deliver",exact:true}).press("Enter");
  await expect(panel(page).getByRole("alert")).toContainText("Original outcome is unknown");
  await expect(panel(page).getByRole("button",{name:"Open production jobs",exact:true})).toBeVisible();
  await expect(panel(page).getByRole("button",{name:"Create hybrid master",exact:true})).toBeDisabled();
  await page.getByRole("button",{name:/^Vertical 9:16/}).click();
  await expect(panel(page).getByRole("alert")).toHaveCount(0);
  await page.getByRole("button",{name:/^Master 16:9/}).click();
  await expect(panel(page).getByRole("alert")).toContainText("Original outcome is unknown");
  await expect(panel(page)).toContainText("Connect a compatible Semwright runtime to render.");
  await panel(page).getByRole("button",{name:"Open production jobs",exact:true}).press("Enter");
  await expect(jobs.getByRole("row").filter({hasText:"OUTCOME UNKNOWN"})).toContainText("Master 16:9");
  await jobs.getByRole("button",{name:"Back to hybrid master",exact:true}).press("Enter");
  await expect(panel(page).getByRole("alert")).toContainText("Original outcome is unknown");
  unresolvedReceipt = false;
  await panel(page).getByRole("button",{name:"Recheck original receipts",exact:true}).press("Enter");
  await expect(panel(page)).toBeFocused();
  await expect(panel(page).getByRole("alert")).toHaveCount(0);
  expect((await commands(page)).filter(call=>["issue_effect_grant","render_native_hybrid_master"].includes(call.command))).toHaveLength(0);
});
test("late completion remains with its original revision and is not adopted by the new view",async({page})=>{
  await ready(page);
  await page.evaluate(()=>window.__HYBRID_DELIVERY__.holdMaster());
  await panel(page).getByRole("button",{name:"Create hybrid master",exact:true}).click();
  await expect.poll(async()=>(await commands(page)).filter(call=>call.command==="render_native_hybrid_master").length).toBe(1);
  await page.evaluate(()=>window.__HYBRID_DELIVERY__.changeRevision());
  await page.evaluate(()=>window.__HYBRID_DELIVERY__.resolveMaster());
  await expect(page.getByText("The native action returned for its original inputs.",{exact:false})).toBeVisible();
  await expect(panel(page).getByLabel("Completed original hybrid master")).toHaveCount(0);
  expect((await commands(page)).filter(call=>call.command==="render_native_hybrid_master")).toHaveLength(1);
});
