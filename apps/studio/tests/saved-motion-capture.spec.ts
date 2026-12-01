import {expect,test,type Page} from "@playwright/test";
import type {SavedMotionHarness} from "./fixtures/saved-motion-capture";
declare global {interface Window {__SAVED_MOTION__:SavedMotionHarness}}
const receipt="11111111-1111-4111-8111-111111111111";
async function source(page:Page){
  return page.evaluate(()=>{
    const project=window.__SAVED_MOTION__.project(),profile=project.deliverables[0];
    const hint={receipt_id:"11111111-1111-4111-8111-111111111111",capture_sha256:"a".repeat(64),
      segment_count:1,frame_count:60,fps_num:Number(profile.frame_rate.num),fps_den:Number(profile.frame_rate.den)};
    const segment={segment_id:"synthetic-original-segment",scene_ids:[project.scenes[0].id],frame_count:60};
    return {inventory:{schema:"motionwright.saved-motion-inventory/1",project_id:project.id,generation:project.generation,
      revision:project.revision,deliverable_id:profile.id,capture:hint},
      result:{receipt_id:hint.receipt_id,capture_sha256:hint.capture_sha256,
        project_resource:"project:"+project.id,generation:project.generation,revision:project.revision,
        deliverable_id:profile.id,frame_rate:{num:hint.fps_num,den:hint.fps_den},
        segments:[{...segment,plan_ref:"synthetic-plan",fingerprint:"b".repeat(64),job_ref:"synthetic-job",
          artifact:{frame_count:60,manifest_sha256:"c".repeat(64)},verification:{}}],
        preview:[{...segment,token:"22222222-2222-4222-8222-222222222222"}]}};
  });
}
async function last(page:Page,command:string){
  await expect.poll(()=>page.evaluate(command=>window.__SAVED_MOTION__.calls().filter(call=>call.command===command).length,command)).toBeGreaterThan(0);
  return page.evaluate(command=>window.__SAVED_MOTION__.calls().filter(call=>call.command===command).at(-1)!,command);
}
async function discover(page:Page){
  await page.goto("/tests/fixtures/saved-motion-capture.html");
  await expect(page.getByRole("button",{name:"Find saved capture",exact:true})).toBeEnabled();
  const original=await source(page);
  await page.getByRole("button",{name:"Find saved capture",exact:true}).click();
  const request=await last(page,"saved_motion_capture_inventory");
  await page.evaluate(({id,value})=>window.__SAVED_MOTION__.resolve(id,value),{id:request.id,value:original.inventory});
  return original;
}
test("Deliver recovers original preview handles without rendering or requesting an effect grant",async({page})=>{
  const original=await discover(page);
  const panel = page.getByRole("region", { name: "Saved Motion Canvas capture" });
  const found = panel.getByRole("status").filter({ hasText: "60 frames" });
  await expect(found).toBeFocused();
  await page.getByRole("button",{name:"Reopen saved capture",exact:true}).click();
  const request=await last(page,"recover_saved_motion_capture");
  expect(request.args).toEqual({request:{project_id:original.inventory.project_id,generation:original.inventory.generation,
    revision:original.inventory.revision,deliverable_id:original.inventory.deliverable_id,receipt_id:receipt}});
  await page.evaluate(({id,value})=>window.__SAVED_MOTION__.resolve(id,value),{id:request.id,value:original.result});
  await expect.poll(()=>page.evaluate(()=>window.__SAVED_MOTION__.adopted().length)).toBe(1);
  await expect(panel.getByRole("status").filter({ hasText: "Saved native capture reopened:" })).toBeFocused();
  const commands=await page.evaluate(()=>window.__SAVED_MOTION__.calls().map(call=>call.command));
  expect(commands).not.toContain("issue_effect_grant");
  expect(commands).not.toContain("render_motion_canvas");
  expect(commands).not.toContain("assemble_av_master");
});
test("a late recovered capture cannot replace a changed project view",async({page})=>{
  const original=await discover(page);
  await page.getByRole("button",{name:"Reopen saved capture",exact:true}).click();
  const request=await last(page,"recover_saved_motion_capture");
  await page.evaluate(()=>window.__SAVED_MOTION__.scope({generation:"33333333-3333-4333-8333-333333333333"}));
  await page.evaluate(({id,value})=>window.__SAVED_MOTION__.resolve(id,value),{id:request.id,value:original.result});
  expect(await page.evaluate(()=>window.__SAVED_MOTION__.adopted())).toEqual([]);
  await expect(page.getByText("Saved native capture reopened:",{exact:false})).toHaveCount(0);
});
test("leaving and returning to a source cannot revive its pending inventory",async({page})=>{
  await page.goto("/tests/fixtures/saved-motion-capture.html");
  const original=await source(page);
  await page.getByRole("button",{name:"Find saved capture",exact:true}).click();
  const request=await last(page,"saved_motion_capture_inventory");
  await page.evaluate(()=>window.__SAVED_MOTION__.scope({generation:"33333333-3333-4333-8333-333333333333"}));
  await page.evaluate(generation=>window.__SAVED_MOTION__.scope({generation}),original.inventory.generation);
  await page.evaluate(({id,value})=>window.__SAVED_MOTION__.resolve(id,value),{id:request.id,value:original.inventory});
  await expect(page.getByRole("button",{name:"Reopen saved capture",exact:true})).toHaveCount(0);
  expect(await page.evaluate(()=>window.__SAVED_MOTION__.adopted())).toEqual([]);
});


test("a prepared capture opens only the identified blocking render", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/tests/fixtures/saved-motion-capture.html");
  const original = await source(page);
  const requestId = "44444444-4444-4444-8444-444444444444";
  const blockingRequest = "77777777-7777-4777-8777-777777777777";
  const blockingProfile = await page.evaluate(requestId => {
    const fixture = window.__SAVED_MOTION__;
    const profileId = fixture.project().deliverables[1].id;
    fixture.setBlocker({ deliverable_id: profileId, original_motion_request_id: requestId });
    return profileId;
  }, blockingRequest);
  await page.reload();
  await page.getByRole("button", { name: "Find saved capture", exact: true }).press("Enter");
  const inventory = await last(page, "saved_motion_capture_inventory");
  await page.evaluate(({ id, value }) => window.__SAVED_MOTION__.resolve(id, value), {
    id: inventory.id,
    value: { ...original.inventory, capture: null,
      continuation: { receipt_id: receipt, request_id: requestId, completed_segments: 0, segment_count: 2 } },
  });
  const panel = page.getByRole("region", { name: "Saved Motion Canvas capture" });
  const openBlocker = panel.getByRole("button", { name: "Open blocking render job", exact: true });
  const resume = panel.getByRole("button", { name: "Continue render", exact: true });
  await expect(openBlocker).toBeVisible();
  await expect(resume).toHaveCount(0);
  await openBlocker.press("Enter");
  expect(await page.evaluate(() => window.__SAVED_MOTION__.inspected())).toEqual([
    { profileId: blockingProfile, requestId: blockingRequest, returnProfileId: original.inventory.deliverable_id },
  ]);

  const recheck = page.getByRole("button", { name: "Recheck saved attempt", exact: true });
  await page.evaluate(requestId => window.__SAVED_MOTION__.setBlocker({
    deliverable_id: "88888888-8888-4888-8888-888888888888", original_motion_request_id: requestId,
  }), blockingRequest);
  await recheck.press("Enter");
  await expect(page.getByText("Saved source profile unavailable.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open original render jobs", exact: true })).toHaveCount(0);
  await expect(openBlocker).toHaveCount(0);
  await expect(resume).toBeDisabled();

  await page.evaluate(() => window.__SAVED_MOTION__.setBlocker({ deliverable_id: null, original_motion_request_id: null }));
  await recheck.press("Enter");
  await expect(page.getByText("Job reference unavailable.", { exact: true })).toBeVisible();
  await page.evaluate(id => window.__SAVED_MOTION__.setWait(id), blockingRequest);
  await expect(openBlocker).toHaveCount(0);
  await expect(resume).toBeDisabled();
  const effects = await page.evaluate(() => window.__SAVED_MOTION__.calls().filter(
    call => ["issue_effect_grant", "render_motion_canvas"].includes(call.command),
  ));
  expect(effects).toEqual([]);
});

for (const segmentCount of [1, 2]) test(`Continuing a prepared ${segmentCount}-segment render uses its original request`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/tests/fixtures/saved-motion-capture.html");
  const original = await source(page);
  const requestId = "44444444-4444-4444-8444-444444444444";
  const otherRequestId = "77777777-7777-4777-8777-777777777777";
  await page.evaluate(id => window.__SAVED_MOTION__.setWait(id), otherRequestId);
  await page.reload();
  await expect.poll(() => page.evaluate(() => window.__SAVED_MOTION__.readWait())).toBe(otherRequestId);
  await page.getByRole("button", { name: "Find saved capture", exact: true }).press("Enter");
  const inventory = await last(page, "saved_motion_capture_inventory");
  await page.evaluate(({ id, value }) => window.__SAVED_MOTION__.resolve(id, value), {
    id: inventory.id,
    value: {
      ...original.inventory, capture: null,
      continuation: { receipt_id: receipt, request_id: requestId, completed_segments: 0, segment_count: segmentCount },
    },
  });
  const panel = page.getByRole("region", { name: "Saved Motion Canvas capture" });
  await expect(panel.getByRole("status")).toHaveText("Check the other unconfirmed render before continuing this one.");
  const resume = panel.getByRole("button", { name: "Continue render", exact: true });
  await expect(panel.getByRole("button", { name: "Open blocking render job", exact: true })).toBeVisible();
  await expect(resume).toHaveCount(0);
  await page.evaluate(id => window.__SAVED_MOTION__.setWait(id), requestId);
  await expect(panel.getByRole("status")).toHaveText("The first segment is prepared.");
  await expect(resume).toBeEnabled();
  expect(await page.evaluate(() => window.__SAVED_MOTION__.calls().some(call => call.command === "issue_effect_grant"))).toBe(false);
  await resume.press("Enter");
  const grant = await last(page, "issue_effect_grant");
  expect(grant.args?.request).toMatchObject({ effect: "render_local", subject: "continue-motion:" + receipt + ":" + requestId });
  const running = panel.getByRole("button", { name: "Continuing render…" });
  await expect(running).toBeFocused();
  await expect(running).toHaveAttribute("aria-busy", "true");
  await page.evaluate(id => window.__SAVED_MOTION__.resolve(id, { token: "55555555-5555-4555-8555-555555555555" }), grant.id);
  const run = await last(page, "render_motion_canvas");
  expect(run.args?.request).toMatchObject({
    project_id: original.inventory.project_id, generation: original.inventory.generation, revision: original.inventory.revision,
    deliverable_id: original.inventory.deliverable_id, request_id: requestId, resume_receipt_id: receipt,
    effect_grant: "55555555-5555-4555-8555-555555555555",
  });
  const { receipt_id, capture_sha256, ...native } = original.result;
  if (segmentCount === 2) {
    native.segments.push({ ...native.segments[0], segment_id: "second-segment", job_ref: "second-job" });
    native.preview.push({ ...native.preview[0], segment_id: "second-segment", token: "66666666-6666-4666-8666-666666666666" });
  }
  await page.evaluate(({ id, value }) => window.__SAVED_MOTION__.resolve(id, value), { id: run.id, value: native });
  await expect.poll(() => page.evaluate(() => window.__SAVED_MOTION__.adopted()[0]?.segments.length)).toBe(segmentCount);
  expect(await page.evaluate(() => window.__SAVED_MOTION__.readWait())).toBeNull();
  await expect(resume).toHaveCount(0);
  const destination = segmentCount === 1
    ? page.getByRole("region", { name: "Native render evidence", exact: true })
    : page.getByRole("button", { name: "Check native multi-segment sources" });
  await expect(destination).toBeFocused();
  await expect(destination).toBeInViewport();
});
