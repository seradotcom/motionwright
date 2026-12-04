import { randomUUID } from "node:crypto";
import { expect,test,type BrowserContext } from "@playwright/test";
import { ScopedChangeService } from "./support/scopedChangeService";
import { formatEditorTimecode } from "../src/timecode";
import { addTimelineTime } from "../src/timelineNavigation";
import { beatTimelineEditor,commitBeatOperation,createBeatTimelineScene,prepareBeatOperation,reopenBeatTimeline } from "./support/sceneBeatTimelineJourney";
test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN,"An exact-source StudioService binary is required.");
test.describe.configure({timeout:180_000,retries:0});
test("Beat split uses real Service authority, one SQLite history change and a conditional inverse after closing and reopening",async({page},info)=>{
  const service=await ScopedChangeService.create({databasePath:info.outputPath("service","beat-timeline.sqlite3"),desktopInvokeFixture:true});
  let finalized=false;
  try {
    const boot=await service.fixtureBootstrap();await service.attachFixturePage(page,boot.project.id);await page.goto("/");
    const context=await createBeatTimelineScene(page),base=await service.project(boot.project.id),editor=beatTimelineEditor(page);
    await editor.getByLabel("Beat operation start",{exact:true}).fill("1/");
    await page.reload();await reopenBeatTimeline(page,context.name);
    await expect(editor.getByLabel("Beat operation start",{exact:true})).toHaveValue("1/");
    await prepareBeatOperation(page,context.beatId,"split",{start:"2"},"Keep the original editable identity and split the support.");
    expect(await service.project(base.id)).toEqual(base);expect(await service.history(base.id,base.revision,8)).toEqual([]);
    await commitBeatOperation(page,base.revision);
    const saved=await service.project(base.id),scene=saved.scenes.find(scene=>scene.id===context.sceneId)!;
    expect(scene.beats).toHaveLength(2);expect(scene.beats[0].id).toBe(context.beatId);
    expect(scene.beats[0].duration).toEqual({num:"2",den:"1"});expect(scene.beats[1].duration).toEqual({num:"4",den:"1"});
    expect(scene.nodes).toEqual(base.scenes.find(scene=>scene.id===context.sceneId)!.nodes);
    const events=await service.history(base.id,base.revision,8);expect(events).toHaveLength(1);
    expect(events[0].change.type).toBe("edit_scene_beat_timeline");
    await service.close();await service.start();await page.reload();await reopenBeatTimeline(page,context.name);
    expect(await service.project(base.id)).toEqual(saved);
    await editor.getByRole("region",{name:"Saved beat timing history",exact:true}).getByRole("button",{name:"Review inverse r"+saved.revision,exact:true}).click();
    await editor.getByRole("button",{name:"Preview beat timing",exact:true}).click();
    await commitBeatOperation(page,saved.revision);
    const restored=await service.project(base.id);expect(restored.scenes).toEqual(base.scenes);
    expect((await service.history(base.id,base.revision,8)).map(event=>event.change.type)).toEqual(["edit_scene_beat_timeline","edit_scene_beat_timeline"]);
    const closure=await service.finalizeClosedStore(info.outputPath("closed-store"),restored,[],[async()=>{await page.close();}]);finalized=true;
    expect(closure.oracle?.project).toEqual(restored);expect(service.lifecycleTaints).toEqual([]);
  }finally{if(!page.isClosed())await page.close();if(!finalized)await service.close();}
});

test("a scene split keeps its exact saved cut and recovers a lost reply without another write", async ({ page }, info) => {
  const service = await ScopedChangeService.create({ databasePath: info.outputPath("service", "scene-split.sqlite3"), desktopInvokeFixture: true });
  let finalized = false;
  try {
    const boot = await service.fixtureBootstrap();
    const name = "Editable scene split";
    let base = await service.apply(boot.project, { type: "add_scene", name, objective: "Preserve editorial timing", duration_seconds: 6 });
    const scene = base.scenes.at(-1)!;
    for (const [name, opening, ending] of [["Fading label", 1, 0], ["Arriving label", 0, 1]] as const) {
      base = await service.apply(base, {
        type: "add_canvas_node", scene_id: scene.id,
        node: {
          id: randomUUID(), name, kind: "rectangle", parent_id: null,
          x: 90, y: 20, width: 300, height: 80, rotation_deg: 0, opacity: 1,
          text: null, coordinate_space: "project_pixels", z_index: 0,
          style: { fill: null, stroke: null, stroke_width: 0, font_family: null, font_size: null,
            font_weight: null, line_height: null, blend_mode: "normal" },
          relations: [], property_locks: [], keyframes: [
            { at: { num: "5", den: "2" }, property: "opacity", value: opening, interpolation: "hold" },
            { at: { num: "3", den: "1" }, property: "opacity", value: ending, interpolation: "ease_out_cubic" },
          ],
        },
      });
    }
    const invoke = service.invoke.bind(service);
    let sent = 0;
    let originalId: string | undefined;
    let observedId: string | undefined;
    service.invoke = async <T>(command: string, args: Record<string, unknown> = {}): Promise<T> => {
      const request = args.request as { request_id?: string; change?: { type?: string } } | undefined;
      if (command === "observe_scene_split_receipt") observedId = request?.request_id;
      if (command !== "apply_change" || request?.change?.type !== "split_scene") return invoke<T>(command, args);
      originalId = request.request_id;
      sent++;
      await invoke<T>(command, args);
      throw new Error("The original split reply was lost.");
    };
    await service.attachFixturePage(page, base.id);
    await page.goto("/");
    await page.locator(".tree-row").filter({ has: page.getByText(name, { exact: true }) }).click();
    const start = Number(scene.start.num) / Number(scene.start.den);
    await page.getByRole("button", { name: "Go to timecode", exact: true }).click();
    await page.getByRole("textbox", { name: "Go to timecode", exact: true }).fill(String(start + 2) + "s");
    await page.getByRole("button", { name: "Go", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Split scene", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Split scene", exact: true });
    await expect(dialog.getByRole("region", { name: "Cut preview" }).locator("dd")).toHaveText(["00:02:00", "00:04:00"]);
    const address = dialog.getByRole("textbox", { name: "Cut position", exact: true });
    await expect(address).toBeFocused();
    await expect(address).toBeInViewport({ ratio: 1 });
    for (const control of [address, dialog.getByRole("button", { name: "Preview cut", exact: true }),
      dialog.getByRole("button", { name: "Save scene split", exact: true })]) {
      await expect.poll(async () => (await control.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    await address.fill(String(start + 2.001) + "s");
    await expect(dialog.getByRole("button", { name: "Save scene split", exact: true })).toHaveCount(0);
    await address.press("Enter");
    await expect(dialog.getByRole("alert")).toContainText("editor frame");
    await address.fill(String(start) + "s");
    await address.press("Enter");
    await expect(dialog.getByRole("alert")).toContainText("strictly inside");
    const inside = formatEditorTimecode(start + 2.7, base.deliverables[0].frame_rate, "ndf");
    await address.fill(inside);
    await address.press("Enter");
    await expect(dialog.getByRole("alert")).toContainText("crosses a changing motion curve");
    await expect(address).toHaveValue(inside);
    await expect(dialog.getByRole("button", { name: "Save scene split", exact: true })).toHaveCount(0);
    const arrival = formatEditorTimecode(start + 3, base.deliverables[0].frame_rate, "ndf");
    await dialog.getByRole("button", { name: "Preview fade end at " + arrival, exact: true }).press("Enter");
    await expect(dialog.getByRole("heading", { name: "Cut preview", exact: true })).toBeFocused();
    const result = dialog.getByRole("region", { name: "Cut preview" });
    await expect(result.locator("dd")).toHaveText(["00:03:00", "00:03:00", "Hidden", "Visible"]);
    await expect(result.getByText("Continuation visibility", { exact: true })).toBeVisible();
    await expect(result.locator("dt")).toHaveText(["Before the cut", "Continuation", "Fading label", "Arriving label"]);
    expect(await service.history(base.id, base.revision, 8)).toEqual([]);
    await page.setViewportSize({ width: 390, height: 480 });
    const saveSplit = dialog.getByRole("button", { name: "Save scene split", exact: true });
    const close = dialog.getByRole("button", { name: "Close", exact: true });
    await saveSplit.focus();
    await expect(saveSplit).toBeInViewport({ ratio: 1 });
    await expect(close).toBeInViewport({ ratio: 1 });
    const saveBounds = (await saveSplit.boundingBox())!;
    const closeBounds = (await close.boundingBox())!;
    expect(Math.abs(saveBounds.y - closeBounds.y)).toBeLessThanOrEqual(1);
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();
    await dialog.screenshot({ path: info.outputPath("scene-split-preview-390.png") });
    await saveSplit.click();
    await expect(dialog).toContainText("The original split reply was lost.");
    const saved = await service.project(base.id);
    const right = saved.scenes.at(-1)!;
    expect(saved.revision).toBe(base.revision + 1);
    expect(right.name).toBe(name + " (continued)");
    expect(saved.scenes.at(-2)?.duration).toEqual({ num: "3", den: "1" });
    expect(right.duration).toEqual({ num: "3", den: "1" });
    expect(Number(right.start.num) / Number(right.start.den)).toBe(start + 3);
    expect(await service.history(base.id, base.revision, 8)).toHaveLength(1);
    await service.close();
    await service.start();
    await page.reload();
    await page.getByRole("button", { name: "Check scene split", exact: true }).click();
    await dialog.getByRole("button", { name: "Check original split", exact: true }).click();
    await expect(page.getByText("The original split was confirmed.", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: right.name + " Motion Canvas", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".timeline-seek-trigger")).toHaveText(formatEditorTimecode(start + 3, base.deliverables[0].frame_rate, "ndf"));
    expect(observedId).toBe(originalId);
    expect(sent).toBe(1);
    await page.getByRole("button", { name: "Canvas", exact: true }).click();
    const openRail = page.getByRole("button", { name: "Open project rail", exact: true });
    if (await openRail.isVisible()) await openRail.press("Enter");
    await page.locator('button[data-project-scene-id="' + scene.id + '"]').click({ timeout: 5_000 });
    await page.getByRole("button", { name: "Collapse project rail", exact: true }).press("Enter");
    await page.locator(".canvas-tree-row").filter({ hasText: "Fading label" }).click({ timeout: 5_000 });
    const motion = page.getByRole("region", { name: "Typed motion keyframes" });
    await motion.locator('[data-studio-tooltip="Select scene-end keyframe"]').click({ timeout: 5_000 });
    const visibility = motion.getByRole("combobox", { name: "Scene-end visibility", exact: true });
    await expect(visibility).toBeFocused();
    await expect(visibility).toHaveValue("0");
    await visibility.press("Tab");
    const saveKey = motion.getByRole("button", { name: "Save scene-end keyframe", exact: true });
    const backToPlayhead = motion.getByRole("button", { name: "Back to playhead", exact: true });
    await expect(saveKey).toBeFocused();
    await expect(saveKey).toBeInViewport({ ratio: 1 });
    await expect(backToPlayhead).toBeInViewport({ ratio: 1 });
    expect(Math.abs((await saveKey.boundingBox())!.y - (await backToPlayhead.boundingBox())!.y)).toBeLessThan(1);
    await backToPlayhead.click();
    await expect(visibility).toHaveCount(0);
    const closure = await service.finalizeClosedStore(info.outputPath("closed-store"), saved, [], [async () => { await page.close(); }]);
    finalized = true;
    expect(closure.oracle?.project).toEqual(saved);
  } finally {
    if (!page.isClosed()) await page.close();
    if (!finalized) await service.close();
  }
});

test("timeline trim previews the ripple and preserves absolute markers through SQLite reopen", async ({ page, browser }, info) => {
  const service = await ScopedChangeService.create({
    databasePath: info.outputPath("service", "scene-trim.sqlite3"), desktopInvokeFixture: true,
  });
  let finalized = false;
  let reopenedContext: BrowserContext | undefined;
  try {
    const boot = await service.fixtureBootstrap();
    const name = "Editable trim scene";
    const added = await service.apply(boot.project, { type: "add_scene", name, objective: "Trim the end only", duration_seconds: 6 });
    const scene = added.scenes.at(-1)!;
    const withNext = await service.apply(added, { type: "add_scene", name: "Following trim scene", objective: "Keep duration", duration_seconds: 8 });
    const following = withNext.scenes.at(-1)!;
    const exactAt = addTimelineTime(following.start, { num: "1", den: "7" });
    const marked = await service.apply(withNext, { type: "add_marker", label: "Absolute trim reference", at: exactAt });
    const base = await service.apply(marked, { type: "set_lock", resource: "scene:" + following.id, kind: "timing", note: "Protect the following scene" });
    const start = Number(scene.start.num) / Number(scene.start.den);
    await service.attachFixturePage(page, base.id);
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto("/");
    page.setDefaultTimeout(8_000);
    const timelineActions = page.getByRole("button", { name: "Timeline editing actions", exact: true });
    const trimScene = page.getByRole("button", { name: "Trim scene end", exact: true });
    const positionTrim = async () => {
      await expect(page.locator(".command-bar .revision-chip")).toBeVisible();
      const rail = page.locator(".project-rail");
      await expect(rail).toBeVisible();
      const openRail = rail.getByRole("button", { name: "Open project rail", exact: true });
      const compactRail = await openRail.isVisible();
      if (compactRail) await openRail.press("Enter");
      await page.locator(".tree-row").filter({ has: page.getByText(name, { exact: true }) }).click({ timeout: 6_000 });
      if (compactRail) {
        const closeRail = page.getByRole("button", { name: "Collapse project rail", exact: true });
        if (await closeRail.isVisible()) await closeRail.press("Enter");
      }
      await page.getByRole("button", { name: "Go to timecode", exact: true }).click();
      await page.getByRole("textbox", { name: "Go to timecode", exact: true }).fill(String(start + 4) + "s");
      await page.getByRole("button", { name: "Go", exact: true }).click();
      if (await timelineActions.isVisible()) {
        await expect(trimScene).toBeHidden();
        await timelineActions.press("Enter");
        await expect(timelineActions).toHaveAttribute("aria-expanded", "true");
        await page.keyboard.press("Tab");
        await expect(page.getByRole("button", { name: "Split scene", exact: true })).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(trimScene).toBeFocused();
        await trimScene.press("Enter");
      } else await trimScene.click({ timeout: 5_000 });
    };
    const dialog = page.getByRole("dialog", { name: "Trim scene end", exact: true });
    await positionTrim();
    await expect(dialog.getByRole("alert")).toContainText("locked");
    expect(await service.history(base.id, base.revision, 8)).toEqual([]);
    await dialog.getByRole("button", { name: "Close", exact: true }).press("Enter");
    await expect(trimScene).toBeFocused();
    await trimScene.press("Escape");
    await expect(timelineActions).toBeFocused();
    await expect(timelineActions).toHaveAttribute("aria-expanded", "false");
    await page.setViewportSize({ width: 1280, height: 900 });

    const unlocked = await service.apply(base, { type: "remove_lock", lock_id: base.locks.at(-1)!.id });
    await page.reload();
    await positionTrim();
    await expect(dialog.getByRole("region", { name: "Trim preview" }).locator("dd")).toHaveText(["00:06:00", "00:04:00"]);
    const end = dialog.getByRole("textbox", { name: "New scene end", exact: true });
    await end.fill(String(start + 5) + "s");
    await dialog.getByRole("button", { name: "Preview trim", exact: true }).click();
    await expect(dialog.getByRole("region", { name: "Trim preview" }).locator("dd")).toHaveText(["00:06:00", "00:05:00"]);
    await expect(dialog).toContainText("1 following scene moves earlier");
    await expect(dialog).toContainText("Audio and markers keep their absolute positions.");
    expect(await service.history(base.id, unlocked.revision, 8)).toEqual([]);
    await dialog.getByRole("button", { name: "Save scene trim", exact: true }).click();
    await expect(page.getByText("Scene trim saved.", { exact: true })).toBeVisible();
    const saved = await service.project(base.id);
    expect(saved.revision).toBe(unlocked.revision + 1);
    expect(saved.scenes.at(-2)?.duration).toEqual({ num: "5", den: "1" });
    const next = saved.scenes.at(-1)!;
    expect(next.id).toBe(following.id);
    expect(next.duration).toEqual(following.duration);
    expect(Number(next.start.num) / Number(next.start.den)).toBe(start + 5);
    expect(saved.markers).toEqual(unlocked.markers);
    expect(saved.audio).toEqual(unlocked.audio);
    expect((await service.history(base.id, unlocked.revision, 8)).map(event => event.change.type)).toEqual(["trim_scene_end"]);

    await service.close();
    await service.start();
    expect(await service.project(base.id)).toEqual(saved);
    const edited = await service.apply(saved, { type: "add_marker", label: "Later marker", at: following.start });
    await page.reload();
    await page.locator(".tree-row").filter({ has: page.getByText(name, { exact: true }) }).click();

    const reviewInverse = async (revision: number, action: "Undo trim" | "Redo trim") => {
      await page.getByRole("button", { name: "Scene trim history", exact: true }).click();
      const history = page.getByRole("dialog", { name: "Scene trim history", exact: true });
      const review = action === "Undo trim" ? "Review restoration" : "Preview reapplying the trim";
      await history.getByRole("button", { name: review + " at r" + revision, exact: true }).click();
      await expect(history.getByRole("heading", {
        name: action === "Undo trim" ? "Restore the previous duration" : "Reapply the trim", exact: true,
      })).toBeFocused();
      await history.getByRole("button", { name: action, exact: true }).click();
    };
    await reviewInverse(saved.revision, "Undo trim");
    await expect(page.getByText("Scene trim undone.", { exact: true })).toBeVisible();
    const restored = await service.project(base.id);
    expect(restored.scenes).toEqual(unlocked.scenes);
    expect(restored.markers).toEqual(edited.markers);

    await reviewInverse(restored.revision, "Redo trim");
    await expect(page.getByText("Scene trim redone.", { exact: true })).toBeVisible();
    const redone = await service.project(base.id);
    expect(redone.scenes).toEqual(saved.scenes);
    expect(redone.markers).toEqual(edited.markers);
    expect((await service.history(base.id, edited.revision, 8)).map(event => event.change.type))
      .toEqual(["reverse_scene_trim", "reverse_scene_trim"]);

    const ntscClock = { ...redone.deliverables[0], id: randomUUID(), name: "NTSC edit", frame_rate: { num: "30000", den: "1001" } };
    const withNtscClock = await service.apply(redone, { type: "upsert_deliverable", profile: ntscClock });
    await page.reload();
    await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + withNtscClock.revision);
    const markerName = "Marker: Absolute trim reference";
    const marker = page.getByRole("button", { name: markerName, exact: true });
    await page.getByLabel("Editor preview timebase").selectOption(ntscClock.id);
    await expect(page.getByLabel("Timecode numbering")).toHaveValue("ndf");
    await page.getByLabel("Timecode numbering").selectOption("df");
    await marker.press("Enter");
    await expect(marker).toHaveAttribute("aria-pressed", "true");
    const viewport = { width: 390, height: 844 };
    await page.setViewportSize(viewport);
    await page.getByRole("button", { name: "View options", exact: true }).press("Enter");
    await page.getByLabel("Timeline zoom").selectOption("2");
    await page.getByLabel("Timeline snapping").selectOption("cues");
    await page.getByRole("button", { name: "Expand timeline", exact: true }).press("Enter");
    const separator = page.getByRole("separator", { name: "Resize timeline" });
    await separator.press("Home");
    await separator.press("ArrowUp");
    const height = (await separator.getAttribute("aria-valuenow"))!;
    const startOfView = await page.getByLabel("Timeline pan").inputValue();
    expect(Number(startOfView)).toBeGreaterThan(0);

    const studioUrl = page.url();
    const storageState = await page.context().storageState();
    await page.close();
    await service.close(); await service.start();
    reopenedContext = await browser.newContext({ storageState, viewport });
    reopenedContext.setDefaultTimeout(8_000);
    const reopened = await reopenedContext.newPage();
    await service.attachFixturePage(reopened, base.id);
    await reopened.goto(studioUrl);
    const revision = reopened.locator(".command-bar .revision-chip");
    await expect(revision).toHaveText("r" + withNtscClock.revision);
    await expect(reopened.getByLabel("Editor preview timebase")).toHaveValue(ntscClock.id);
    await expect(reopened.getByLabel("Timecode numbering")).toHaveValue("df");
    const restoredMarker = reopened.getByRole("button", { name: markerName, exact: true });
    await expect(restoredMarker).toHaveAttribute("aria-pressed", "true");
    await expect(restoredMarker).toBeInViewport({ ratio: 1 });
    await expect(restoredMarker).not.toBeFocused();
    await expect.poll(() => restoredMarker.evaluate(marker => {
      const lanes = marker.closest(".timeline-body")!;
      const ruler = lanes.querySelector(".ruler")!;
      const bounds = marker.getBoundingClientRect();
      return bounds.top >= ruler.getBoundingClientRect().bottom && bounds.bottom <= lanes.getBoundingClientRect().bottom;
    })).toBe(true);
    await reopened.screenshot({ path: info.outputPath("timeline-marker-reopened-390.png") });
    await reopened.getByRole("button", { name: "View options", exact: true }).press("Enter");
    await expect(reopened.getByLabel("Timeline zoom")).toHaveValue("2");
    await expect(reopened.getByLabel("Timeline snapping")).toHaveValue("cues");
    await expect(reopened.getByLabel("Timeline pan")).toHaveValue(startOfView);
    await expect(reopened.getByRole("button", { name: "Compact timeline", exact: true })).toBeVisible();
    await expect(reopened.getByRole("separator", { name: "Resize timeline" })).toHaveAttribute("aria-valuenow", height);
    expect(await service.project(base.id)).toEqual(withNtscClock);
    await reopened.getByRole("button", { name: "View options", exact: true }).press("Escape");
    await reopened.getByRole("button", { name: "Marker", exact: true }).click();
    await expect(revision).toHaveText("r" + (withNtscClock.revision + 1));
    const atRestoredTime = await service.project(base.id);
    const authored = atRestoredTime.markers.find(item => !redone.markers.some(savedMarker => savedMarker.id === item.id));
    expect(authored?.at).toEqual(exactAt);
    expect((await service.history(base.id, withNtscClock.revision, 8)).map(event => event.change.type)).toEqual(["add_marker"]);

    let crowded = atRestoredTime;
    for (let index = 1; index <= 12; index++) {
      crowded = await service.apply(crowded, { type: "add_marker", label: "Nearby marker " + index, at: exactAt });
    }
    await reopened.reload();
    await expect(revision).toHaveText("r" + crowded.revision);
    const restoredGroup = reopened.locator(".timeline-point-group.selected");
    await expect(restoredGroup).toHaveAccessibleName(/^Browse \d+ cues and markers$/);
    await expect(restoredGroup).toBeInViewport({ ratio: 1 });
    await expect(restoredGroup).not.toBeFocused();

    const withoutNtscClock = await service.apply(crowded, { type: "remove_deliverable", profile_id: ntscClock.id });
    await reopened.reload();
    await expect(revision).toHaveText("r" + withoutNtscClock.revision);
    await expect(reopened.getByLabel("Editor preview timebase")).toHaveValue(withoutNtscClock.deliverables[0].id);
    await expect(reopened.getByLabel("Timecode numbering")).toHaveCount(0);
    expect(await service.project(base.id)).toEqual(withoutNtscClock);

    const closure = await service.finalizeClosedStore(info.outputPath("closed-store"), withoutNtscClock, [], [async () => { await reopenedContext?.close(); }]);
    finalized = true;
    expect(closure.oracle?.project).toEqual(withoutNtscClock);
  } finally {
    if (!page.isClosed()) await page.close();
    if (!finalized) {
      await reopenedContext?.close();
      await service.close();
    }
  }
});
