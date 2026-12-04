import { expect,test } from "@playwright/test";
import { ScopedChangeService } from "./support/scopedChangeService";
import { createArrangementScene } from "./support/canvasArrangementJourney";
import { openTimelineAnimation,leaveMotionRangeInput,applyMotionRangeProposal } from "./support/timelineMotionJourney";
import { proposalButton as button } from "./support/scopedPaintMotionJourney";

test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN,"An exact-source StudioService binary is required.");
test.describe.configure({timeout:180_000,retries:0});
test("Timeline animation timing retains incomplete inputs, commits under actual Service authority and survives SQLite restart",async({page},info)=>{
  const service=await ScopedChangeService.create({databasePath:info.outputPath("service","timeline-motion.sqlite3"),desktopInvokeFixture:true});
  let finalized=false;
  try{
    const boot=await service.fixtureBootstrap();await service.attachFixturePage(page,boot.project.id);await page.goto("/");
    const context=await createArrangementScene(page),base=await service.project(boot.project.id),nodeId=context.ids[1];
    await button(page,"Fit scene").click();await openTimelineAnimation(page,nodeId);await leaveMotionRangeInput(page);
    await page.reload();await button(page,"Canvas").click();await page.locator(".tree-row").filter({hasText:context.name}).click();
    await openTimelineAnimation(page,nodeId);await applyMotionRangeProposal(page,nodeId);
    expect(await service.project(base.id)).toEqual(base);
    expect(await service.history(base.id,base.revision,8)).toEqual([]);
    await button(page,"Apply as one revision").click();
    await expect(page.locator(".command-bar .revision-chip")).toHaveText("r"+(base.revision+1));
    const saved=await service.project(base.id),original=base.scenes.find(scene=>scene.id===context.sceneId)!.nodes.find(node=>node.id===nodeId)!;
    expect(saved.scenes.find(scene=>scene.id===context.sceneId)!.nodes.find(node=>node.id===nodeId)).toEqual({
      ...original,keyframes:original.keyframes.map(key=>({...key,at:key.at.num==="0"?key.at:{num:"3",den:"1"}}))});
    expect(saved.production_design!.camera_reframes).toEqual(base.production_design!.camera_reframes);
    await service.close();await service.start();await page.reload();
    await button(page,"Canvas").click();await page.locator(".tree-row").filter({hasText:context.name}).click();await openTimelineAnimation(page,nodeId);
    expect(await service.project(base.id)).toEqual(saved);
    await expect(page.getByLabel("Keyframe 6 time",{exact:true})).toHaveValue("3");
    const history=page.getByRole("region",{name:"Reversible scoped changes",exact:true});
    await history.getByRole("button",{name:"Preview undo",exact:true}).click();await button(page,"Apply undo as new revision").click();
    await expect(page.locator(".command-bar .revision-chip")).toHaveText("r"+(saved.revision+1));
    const final=await service.project(base.id);expect(final.scenes).toEqual(base.scenes);
    expect((await service.history(base.id,base.revision,8)).map(event=>event.change.type)).toEqual(["apply_creative_patch","undo_creative_patch"]);
    const closure=await service.finalizeClosedStore(info.outputPath("closed-store"),final,[],[async()=>{await page.close();}]);finalized=true;
    expect(closure.oracle?.project).toEqual(final);expect(service.lifecycleTaints).toEqual([]);
  }finally{if(!page.isClosed())await page.close();if(!finalized)await service.close();}
});

for (const width of [390, 1440]) {
  test("Timeline moves an object animation without overwriting its saved range at " + width, async ({ page }, info) => {
    const service = await ScopedChangeService.create({
      databasePath: info.outputPath("service", "timeline-placement.sqlite3"), desktopInvokeFixture: true,
    });
    let finalized = false;
    try {
      const boot = await service.fixtureBootstrap();
      await service.attachFixturePage(page, boot.project.id);
      await page.goto("/");
      const { ids, sceneId } = await createArrangementScene(page, { attachCamera: false });
      const base = await service.project(boot.project.id);
      const nodeId = ids[1];
      const source = base.scenes.find(scene => scene.id === sceneId)!;
      const original = source.nodes.find(node => node.id === nodeId)!;
      await button(page, "Fit scene").click();
      await openTimelineAnimation(page, nodeId);
      await leaveMotionRangeInput(page);
      await page.setViewportSize({ width, height: 900 });
      const clip = page.locator('.timeline-object-track [data-source-id="' + nodeId + '"]');
      const back = button(page, "Back to selected item");
      const start = page.getByLabel("Animation range start", { exact: true });
      await back.click();
      await expect(clip).toBeFocused();

      await clip.press("Shift+F10");
      const menu = page.getByRole("menu", { name: "Animation timing", exact: true });
      await expect(menu).toBeInViewport({ ratio: 1 });
      await expect(menu.getByRole("menuitem", { name: "Move animation", exact: true })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(clip).toBeFocused();
      await clip.click({ button: "right" });
      await menu.getByRole("menuitem", { name: "Fit animation", exact: true }).click();
      await expect(start).toBeFocused();
      await expect(start).toHaveValue("1/");
      await expect(page.getByLabel("Animation range end", { exact: true })).toHaveValue("3");
      await back.click();

      const clock = page.locator(".timeline-seek-trigger");
      const priorClock = await clock.innerText();
      const drag = async () => {
        await clip.scrollIntoViewIfNeeded();
        const box = (await clip.boundingBox())!;
        const x = box.x + box.width / 2, y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + box.width / 2, y, { steps: 5 });
      };
      expect(await clip.evaluate(element => getComputedStyle(element).cursor)).toBe("pointer");
      await drag();
      await expect(clip).toHaveAttribute("data-clip-dragging", "valid");
      await clip.press("Escape");
      await page.mouse.up();
      await expect(clip).not.toHaveAttribute("data-clip-dragging");
      await drag();
      await page.mouse.up();
      const proposal = page.getByRole("region", { name: "Animation range from Timeline", exact: true });
      await expect(proposal).toBeInViewport({ ratio: 1 });
      const accept = button(proposal, "Use proposed range");
      await expect(accept).toBeFocused();
      await expect(start).toHaveValue("1/");
      expect(await service.project(base.id)).toEqual(base);
      await accept.click();
      await expect(start).toHaveValue("0.5");
      await button(page, "Apply range to animation draft").click();
      await expect(page.getByLabel("Keyframe 6 time", { exact: true })).toHaveValue("1.5");
      await button(page, "Add to proposal").click();
      await page.getByLabel("Patch rationale", { exact: true }).fill("Move the entrance half a second while preserving its curves.");
      await button(page, "Preview scoped changes").click();
      await expect(page.getByText("Editorial diff prepared", { exact: true })).toBeVisible();
      expect(await service.project(base.id)).toEqual(base);
      await button(page, "Apply as one revision").click();
      await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + (base.revision + 1));
      const saved = await service.project(base.id);
      expect(saved.scenes.find(scene => scene.id === sceneId)!.nodes.find(node => node.id === nodeId)).toEqual({
        ...original, keyframes: original.keyframes.map(key => ({
          ...key, at: key.at.num === "0" ? { num: "1", den: "2" } : { num: "3", den: "2" },
        })),
      });
      expect(saved.production_design!.camera_reframes).toEqual(base.production_design!.camera_reframes);
      expect((await service.history(base.id, base.revision, 8)).map(event => event.change.type)).toEqual(["apply_creative_patch"]);
      await back.click();
      await expect(clip).toBeFocused();
      await expect(clock).toHaveText(priorClock);
      await service.close(); await service.start();
      expect(await service.project(base.id)).toEqual(saved);
      const closure = await service.finalizeClosedStore(info.outputPath("closed-store"), saved, [], [async () => { await page.close(); }]);
      finalized = true;
      expect(closure.oracle?.project).toEqual(saved);
    } finally {
      if (!page.isClosed()) await page.close();
      if (!finalized) await service.close();
    }
  });
}

test("Timeline keeps the saved camera when its object motion cannot move", async ({ page }, info) => {
  const service = await ScopedChangeService.create({
    databasePath: info.outputPath("service", "camera-placement.sqlite3"), desktopInvokeFixture: true,
  });
  let finalized = false;
  try {
    const boot = await service.fixtureBootstrap();
    await service.attachFixturePage(page, boot.project.id);
    await page.goto("/");
    const { ids, sceneId } = await createArrangementScene(page);
    const base = await service.project(boot.project.id);
    expect(base.production_design?.camera_reframes?.some(camera => camera.scene_id === sceneId)).toBe(true);
    await button(page, "Fit scene").click();
    const clip = page.locator('.timeline-object-track [data-source-id="' + ids[1] + '"]');
    await clip.scrollIntoViewIfNeeded();
    const box = (await clip.boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + box.width / 2, y, { steps: 5 });
    await expect(clip).toHaveAttribute("data-clip-dragging", "blocked");
    await page.mouse.up();
    await expect(page.getByText("The saved camera does not support moving the animation to this position.", { exact: true })).toBeVisible();
    expect(await service.project(base.id)).toEqual(base);
    const closure = await service.finalizeClosedStore(info.outputPath("closed-store"), base, [], [async () => { await page.close(); }]);
    finalized = true;
    expect(closure.oracle?.project).toEqual(base);
  } finally {
    if (!page.isClosed()) await page.close();
    if (!finalized) await service.close();
  }
});
