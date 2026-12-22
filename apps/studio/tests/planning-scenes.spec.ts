import { readFile } from "node:fs/promises";
import {expect,test,type Page,type Locator} from "@playwright/test";
import type {Change} from "../src/types";
import {ScopedChangeService} from "./support/scopedChangeService";

/** With no agent connected the send button asks where to go first; these flows send the request as a file. */
async function sendAsFile(page: Page, agent: Locator) {
  const chip = agent.getByRole("button", { name: "Where this request runs: no agent connected", exact: true });
  if (await chip.count() === 0) return;
  await chip.click();
  const asFile = page.getByRole("radio", { name: /^As a file/ });
  await asFile.focus();
  await page.keyboard.press("Space");
  if (await asFile.isVisible()) await page.keyboard.press("Escape");
  await expect(agent.getByRole("button", { name: "Where this request runs: Request file", exact: true })).toBeVisible();
}

test("a populated Script and Storyboard share real blank scene authoring", async ({page},info)=>{
  test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN,"A source-built StudioService is required.");
  test.setTimeout(90000);
  await page.setViewportSize({width:390,height:700});
  const service=await ScopedChangeService.create({databasePath:info.outputPath("store","studio.sqlite3"),desktopInvokeFixture:true});
  const revision=(value:number)=>expect(page.locator(".command-bar .revision-chip")).toHaveText("r"+value);
  const button=(root:Page|Locator,name:string)=>root.getByRole("button",{name,exact:true});
  try {
    const initial=(await service.fixtureBootstrap()).project;
    const base=await service.apply(initial,{type:"add_scene",name:"Existing authored opening",objective:"This scene stays intact",duration_seconds:5});
    await service.attachFixturePage(page,base.id);
    await page.goto("/");
    await revision(base.revision);
    await button(page,"Narrative").press("Enter");
    const narrative=page.locator(".narrative-view");
    const title=narrative.getByRole("heading",{name:"Narrative",exact:true});
    const make=button(narrative,"Add blank scene");
    await expect(make).toBeVisible();
    const add=async(launcher:Locator,name:string)=>{
      await launcher.press("Enter");
      const input=page.getByLabel("New scene name",{exact:true});
      await expect(input).toBeFocused();
      await input.fill(name);
      await button(page.locator(".add-scene-form"),"Add").press("Enter");
    };
    await make.press("Enter");
    await page.getByLabel("New scene name",{exact:true}).press("Escape");
    await expect(make).toBeFocused();
    await revision(base.revision);
    await add(make,"Blank from Script");
    await revision(base.revision+1);
    await expect(title).toBeFocused();
    await expect(narrative.locator(".narrative-scene-context")).toContainText("Blank from Script");
    const storyEntry=button(narrative,"Open storyboard");
    await storyEntry.press("Enter");
    const storyboard=page.locator(".storyboard-view");
    const card=(name:string)=>storyboard.getByRole("button",{name:new RegExp(name)});
    await expect(card("Blank from Script")).toHaveAttribute("aria-pressed","true");
    await add(button(storyboard,"Add blank scene"),"Blank from Storyboard");
    await revision(base.revision+2);
    await expect(storyboard.getByRole("heading",{name:"Storyboard",exact:true})).toBeFocused();
    await expect(card("Blank from Storyboard")).toHaveAttribute("aria-pressed","true");
    const created=await service.project(base.id);
    expect(created.scenes.slice(0,base.scenes.length)).toEqual(base.scenes);
    expect(created.scenes.slice(-2).map(scene=>({name:scene.name,objective:scene.objective,nodes:scene.nodes}))).toEqual([
      {name:"Blank from Script",objective:"",nodes:[]},{name:"Blank from Storyboard",objective:"",nodes:[]}
    ]);
    const writes = service.transcript.filter(entry=>entry.direction==="request"&&"command" in entry.payload&&entry.payload.command==="apply_change")
      .map(entry=>("args" in entry.payload ? entry.payload.args : undefined) as {request:{change:Change}});
    expect(writes.filter(entry=>entry.request.change.type==="add_scene")).toHaveLength(3);

    await button(storyboard, "Edit objective").press("Enter");
    await expect(title).toBeFocused();
    await expect(narrative.locator(".narrative-scene-context")).toContainText("Blank from Storyboard");
    await narrative.getByRole("textbox", { name: "Scene objective", exact: true }).fill("Reveal the title at the end of the scene.");
    await button(narrative, "Save objective").press("Enter");
    await revision(base.revision + 3);
    const stored = await service.project(base.id);
    expect(stored.scenes.at(-1)).toMatchObject({
      id: created.scenes.at(-1)?.id, objective: "Reveal the title at the end of the scene.", nodes: [],
    });
    expect(stored.scenes.slice(0, -1)).toEqual(created.scenes.slice(0, -1));

    await button(narrative, "Open storyboard").press("Enter");
    await button(page.getByRole("navigation", { name: "Workspace tools", exact: true }), "Agent").press("Enter");
    const agent = page.getByRole("complementary", { name: "Agent", exact: true });
    await agent.getByRole("combobox", { name: "Editing scope", exact: true }).selectOption("new-scene");
    await agent.getByLabel("Editing instruction").fill("Add room for the closing card.");
    await sendAsFile(page, agent);
    await button(agent, "Prepare request").press("Enter");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      agent.getByRole("button", { name: /^Download request 1 for / }).click(),
    ]);
    const request = JSON.parse(await readFile(await download.path(), "utf8"));
    expect(request).toMatchObject({ schema: "motionwright.assistant-new-scene-request/1",
      source: { project_id: base.id, revision: stored.revision } });

    await button(agent, "More Agent actions").press("Enter");
    await button(agent, "Import or export changes").press("Enter");
    const files = page.getByRole("dialog", { name: "Change files", exact: true });
    await files.getByText("Paste change text", { exact: true }).press("Enter");
    await files.getByLabel("Change file contents").fill(JSON.stringify({
      schema: request.response_contract.schema, source: request.source,
      name: "Closing card", rationale: "Give the closing card its own beat.",
    }));
    await button(files, "Review pasted changes").press("Enter");
    const proposal = files.getByRole("region", { name: "Blank scene proposal" });
    await expect(proposal.getByRole("heading")).toBeFocused();
    await expect(proposal).toContainText("End of the project");
    await expect(files.getByLabel("Change file contents")).toBeHidden();
    await button(proposal, "Back to change files").press("Enter");
    const reviewInput = button(files, "Review pasted changes");
    await expect(reviewInput).toBeFocused();
    await expect(files.getByLabel("Change file contents")).toHaveValue(/Closing card/);
    await reviewInput.press("Enter");
    await expect(proposal.getByRole("heading")).toBeFocused();
    await page.screenshot({ path: info.outputPath("blank-scene-review.png") });
    await button(proposal, "Continue to add scene").press("Enter");
    const name = page.getByRole("textbox", { name: "New scene name", exact: true });
    await expect(name).toBeFocused();
    await expect(name).toHaveValue("Closing card");
    expect(await service.project(base.id)).toEqual(stored);

    await button(page.locator(".add-scene-form"), "Add").press("Enter");
    await revision(stored.revision + 1);
    await expect(card("Closing card")).toHaveAttribute("aria-pressed", "true");
    const expanded = await service.project(base.id);
    expect(expanded.scenes.slice(0, -1)).toEqual(stored.scenes);
    expect(expanded.scenes.at(-1)).toMatchObject({ name: "Closing card", objective: "", nodes: [] });

    await button(page.getByRole("navigation", { name: "Workspace tools", exact: true }), "Agent").press("Enter");
    await agent.getByRole("combobox", { name: "Editing scope", exact: true }).selectOption("scene-order");
    await agent.getByLabel("Editing instruction").fill("Open with the card.");
    await sendAsFile(page, agent);
    await button(agent, "Prepare request").press("Enter");
    const [orderDownload] = await Promise.all([
      page.waitForEvent("download"),
      agent.getByRole("button", { name: /^Download request 2 for / }).click(),
    ]);
    const orderRequest = JSON.parse(await readFile(await orderDownload.path(), "utf8"));
    const closing = expanded.scenes.at(-1)!;
    const sceneIds = [closing.id, ...expanded.scenes.slice(0, -1).map(scene => scene.id)];
    expect(orderRequest).toMatchObject({ schema: "motionwright.assistant-scene-order-request/1",
      source: { project_id: expanded.id, revision: expanded.revision },
      scenes: expanded.scenes.map(scene => ({ id: scene.id, name: scene.name })),
    });
    const orderFile = {
      schema: orderRequest.response_contract.schema, source: orderRequest.source,
      scene_ids: sceneIds, rationale: "Use the card as an opening title.",
    };
    await button(agent, "More Agent actions").press("Enter");
    await button(agent, "Import or export changes").press("Enter");
    await files.getByText("Paste change text", { exact: true }).press("Enter");
    const changes = files.getByLabel("Change file contents");
    await changes.fill(JSON.stringify({ ...orderFile, scene_ids: [...sceneIds.slice(0, -1), closing.id] }));
    await button(files, "Review pasted changes").press("Enter");
    await expect(files.getByRole("alert")).toContainText("List every saved scene ID once");
    await changes.fill(JSON.stringify(orderFile));
    await button(files, "Review pasted changes").press("Enter");
    const order = files.getByRole("region", { name: "Scene order proposal" });
    await expect(order.getByRole("heading")).toBeFocused();
    await expect(order.getByRole("row").nth(1).getByRole("cell").last()).toHaveText("Closing card");
    await page.screenshot({ path: info.outputPath("scene-order-review.png") });

    const previewOrder = button(page, "Preview draft in Timeline");
    await button(order, "Use as order draft").press("Enter");
    await expect(previewOrder).toBeFocused();
    expect(await service.project(base.id)).toEqual(expanded);
    await previewOrder.press("Enter");
    const timeline = page.getByRole("region", { name: "Draft timeline", exact: true });
    await expect(timeline.getByRole("heading")).toBeFocused();
    await button(timeline, "Show saved cut").press("Enter");
    await expect(previewOrder).toBeFocused();
    await button(page, "Save order").press("Enter");
    await revision(expanded.revision + 1);
    const reordered = await service.project(base.id);
    expect(reordered.scenes.map(scene => scene.id)).toEqual(sceneIds);
    expect(reordered.scenes.map(scene => scene.objective)).toEqual(["", ...expanded.scenes.slice(0, -1).map(scene => scene.objective)]);

    await service.close();
    await service.start();
    await page.reload();
    await revision(reordered.revision);
    expect(await service.project(base.id)).toEqual(reordered);
  }finally{await service.close();}
});

test("Agent reviews a blank scene objective and stages it for an explicit save", async ({ page }, info) => {
  test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN, "A source-built StudioService is required.");
  test.setTimeout(90000);
  await page.setViewportSize({ width: 390, height: 844 });
  const service = await ScopedChangeService.create({ databasePath: info.outputPath("store", "studio.sqlite3"), desktopInvokeFixture: true });
  const button = (root: Page | Locator, name: string) => root.getByRole("button", { name, exact: true });
  const revision = (value: number) => expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + value);
  const savedObjective = "Introduce the speaker.";
  const proposedObjective = "Introduce the speaker after the logo fades.";
  const instruction = "  Give the opening more time.  ";

  try {
    const initial = (await service.fixtureBootstrap()).project;
    const base = await service.apply(initial, {
      type: "add_scene", name: "Blank opening", objective: savedObjective, duration_seconds: 5,
    });
    const scene = base.scenes.at(-1)!;
    expect(scene.nodes).toEqual([]);
    await service.attachFixturePage(page, base.id);
    await page.goto("/");
    await revision(base.revision);
    await button(page, "Narrative").press("Enter");
    const narrative = page.locator(".narrative-view");
    await button(narrative, "Open storyboard").press("Enter");
    const storyboard = page.locator(".storyboard-view");
    await storyboard.getByRole("button", { name: /Blank opening/ }).press("Enter");
    await button(storyboard, "Edit objective").press("Enter");
    await expect(narrative.locator(".narrative-scene-context")).toContainText(scene.name);
    const objective = narrative.getByRole("textbox", { name: "Scene objective", exact: true });
    await objective.fill("A separate local draft.");
    const tools = page.getByRole("navigation", { name: "Workspace tools", exact: true });
    const openAgent = () => button(tools, "Agent").press("Enter");
    await openAgent();
    const agent = page.getByRole("complementary", { name: "Agent", exact: true });
    const composer = agent.getByLabel("Editing instruction", { exact: true });
    // A blank scene starts on "This scene", which draws it. Its objective is a separate choice.
    await agent.getByRole("combobox", { name: "Editing scope", exact: true }).selectOption("objective");
    await composer.fill(instruction);
    await button(tools, "Storyboard").press("Enter");
    await expect(storyboard).toBeVisible();
    await expect(agent).toBeHidden();
    await openAgent();
    await expect(composer).toHaveValue(instruction);
    await sendAsFile(page, agent);
    await button(agent, "Prepare request").click();

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      button(agent, "Download request 1 for Blank opening").click(),
    ]);
    const request = JSON.parse(await readFile(await download.path(), "utf8"));
    expect(request).toMatchObject({
      schema: "motionwright.assistant-objective-request/1",
      source: { project_id: base.id, revision: base.revision, scene_id: scene.id },
      intention: instruction,
      scene: { objective: savedObjective },
    });
    const proposal = {
      schema: request.response_contract.schema,
      source: request.source,
      objective: proposedObjective,
      rationale: "This separates the logo from the introduction.",
    };
    await button(agent, "More Agent actions").click();
    await button(agent, "Import or export changes").click();
    const files = page.getByRole("dialog", { name: "Change files", exact: true });
    await files.getByText("Paste change text", { exact: true }).click();
    const paste = files.getByLabel("Change file contents", { exact: true });
    const review = button(files, "Review pasted changes");
    await paste.fill(JSON.stringify({ ...proposal, source: { ...proposal.source, revision: base.revision - 1 } }));
    await review.click();
    await expect(files.getByRole("alert")).toContainText("different project, branch, scene or revision");
    await expect(button(files, "Use as objective draft")).toHaveCount(0);
    await paste.fill(JSON.stringify(proposal));
    await review.click();
    const comparison = files.getByRole("region", { name: "Scene objective comparison" });
    await expect(comparison.getByRole("heading")).toBeFocused();
    await expect(comparison).toContainText(savedObjective);
    await expect(comparison).toContainText(proposedObjective);
    await expect(comparison).toContainText(proposal.rationale);
    expect(await service.project(base.id)).toEqual(base);

    await button(files, "Done").click();
    await button(page, "Narrative").press("Enter");
    const savedLater = "The editor rewrote the opening after the review.";
    await objective.fill(savedLater);
    await button(narrative, "Save objective").press("Enter");
    await revision(base.revision + 1);
    const newer = await service.project(base.id);
    await objective.fill("A separate local draft.");
    await button(narrative, "Open storyboard").press("Enter");
    await openAgent();
    await button(agent, "More Agent actions").click();
    await button(agent, "Import or export changes").click();
    await expect(comparison).toContainText("Previously reviewed at r" + base.revision);
    await expect(comparison).toContainText(proposedObjective);
    await expect(button(comparison, "Use as objective draft")).toHaveCount(0);
    await button(comparison, "Review current objective").press("Enter");
    await expect(comparison.getByRole("heading")).toBeFocused();
    await expect(comparison).toContainText(savedLater);
    await page.screenshot({ path: info.outputPath("objective-review.png") });
    expect(await service.project(base.id)).toEqual(newer);

    await button(comparison, "Use as objective draft").click();
    await expect(files).toBeHidden();
    await expect(objective).toBeFocused();
    await expect(objective).toHaveValue(proposedObjective);
    await expect(narrative.getByText("Proposal staged. Your earlier objective is available in recovery.")).toBeVisible();
    const recovery = narrative.getByRole("region", { name: "Scene objective recovery", exact: true });
    await recovery.getByText("Local objective recovery copies", { exact: true }).click();
    await expect(recovery.getByText("A separate local draft.", { exact: true })).toBeVisible();
    expect(await service.project(base.id)).toEqual(newer);
    await button(narrative, "Save objective").click();
    await revision(base.revision + 2);
    const stored = await service.project(base.id);
    expect(stored.scenes.at(-1)).toMatchObject({ id: scene.id, objective: proposedObjective, nodes: [] });
    expect(stored.scenes.slice(0, -1)).toEqual(base.scenes.slice(0, -1));

    await service.close();
    await service.start();
    await page.reload();
    await revision(stored.revision);
    expect(await service.project(base.id)).toEqual(stored);
  } finally {
    await service.close();
  }
});
