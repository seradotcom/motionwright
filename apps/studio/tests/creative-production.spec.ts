import { openProductionTool } from "./support/productionTools";
import { readFile } from "node:fs/promises";
import { expect, test, type Locator } from "@playwright/test";

test("creative workstation adds an editable component and commits a scoped proposal once",async({page},testInfo)=>{
  await page.goto("/");
  await page.getByRole("button",{name:"Add scene",exact:true}).click();
  await page.getByLabel("New scene name").fill("Hero design study");
  await page.getByRole("button",{name:"Add",exact:true}).click();
  await expect(page.locator(".tree-row")).toHaveCount(5);
  await page.getByRole("button",{name:"Production",exact:true}).click();
  await page.getByLabel("Production working scene").selectOption({label:"Hero design study"});
  await expect(page.getByRole("heading",{name:"ProductHeroReveal",exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Add to scene",exact:true})).toBeEnabled();
  await page.getByRole("button",{name:"Add to scene",exact:true}).click();
  await expect(page.getByRole("button",{name:"Update component",exact:true})).toBeVisible();
  await expect(page.getByRole("img",{name:/ProductHeroReveal 16:9/})).toBeVisible();
  await page.screenshot({path:testInfo.outputPath("production-hero-landscape.png"),fullPage:true});
  const expand=page.getByRole("button",{name:"Enlarge study",exact:true});
  await expand.click();
  await expect(page.getByRole("dialog",{name:"Composition study · 1920 × 1080"})).toBeVisible();
  await expect(page.getByRole("button",{name:"Close expanded study"})).toBeFocused();
  const enlarged=page.getByRole("img",{name:"Expanded editorial composition study"});
  expect((await enlarged.boundingBox())!.width).toBeGreaterThan(800);
  await page.screenshot({path:testInfo.outputPath("production-hero-expanded.png"),fullPage:true});
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(expand).toBeFocused();
  await page.getByRole("button",{name:"9:16",exact:true}).click();
  await expect(page.getByRole("img",{name:/ProductHeroReveal 9:16/})).toBeVisible();
  await page.screenshot({path:testInfo.outputPath("production-hero-portrait.png"),fullPage:true});
  await openProductionTool(page, "Scoped changes", "keyboard");
  await expect(page.getByRole("heading",{name:"Scoped changes",exact:true})).toBeFocused();
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".production-patch")))).toBe(true);
  await page.getByLabel("Patch target object").selectOption({label:"ProductHeroReveal / body"});
  await page.getByLabel("Patch replacement text").fill("A deliberate human editorial decision.");
  await page.getByRole("button",{name:"Add to proposal",exact:true}).click();
  await page.getByLabel("Patch rationale").fill("Keep this line while exploring a different brand accent.");
  await page.getByRole("button",{name:"Preview scoped changes",exact:true}).click();
  await expect(page.getByText("Editorial diff prepared",{exact:true})).toBeVisible();
  await page.screenshot({path:testInfo.outputPath("production-scoped-diff.png"),fullPage:true});
  await page.setViewportSize({width:390,height:940});
  const comparison = page.getByRole("region",{name:"Scoped comparison",exact:true});
  const savedFrame = comparison.getByRole("img",{name:"Before scoped changes",exact:true});
  const proposedFrame = comparison.getByRole("img",{name:"After scoped changes",exact:true});
  const savedBounds = await savedFrame.boundingBox(), proposedBounds = await proposedFrame.boundingBox();
  expect(savedBounds).not.toBeNull();
  expect(proposedBounds).not.toBeNull();
  expect(Math.abs(savedBounds!.y - proposedBounds!.y)).toBeLessThan(1);
  expect(Math.abs(savedBounds!.width / savedBounds!.height - 16 / 9)).toBeLessThan(0.02);
  await expect(comparison.getByRole("list",{name:"Before and after values"})).toContainText("A deliberate human editorial decision.");
  await comparison.getByText("Enlarge comparison",{exact:true}).click();
  const enlargedProposal = comparison.getByRole("img",{name:"Expanded proposed composition"});
  await expect(enlargedProposal).toBeVisible();
  expect((await enlargedProposal.boundingBox())!.width).toBeGreaterThan(proposedBounds!.width);
  await comparison.getByLabel("Comparison frame",{exact:true}).selectOption("before");
  await expect(comparison.getByRole("img",{name:"Expanded saved composition"})).toBeVisible();
  await page.setViewportSize({width:1440,height:940});
  const before=await page.locator(".command-bar .revision-chip").innerText();
  const revision=Number(before.match(/^r(\d+)$/)?.[1]);
  expect(Number.isFinite(revision)).toBeTruthy();
  await page.getByRole("button",{name:"Apply as one revision",exact:true}).click();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText(`r${revision+1}`);
  await expect(page.getByRole("button",{name:"Apply as one revision",exact:true})).toBeDisabled();
  await openProductionTool(page, "Components");
  await page.getByLabel("Hero accent").fill("#D9A46E");
  await page.getByRole("button",{name:"Update component",exact:true}).click();
  await page.getByRole("button",{name:"Edit objects",exact:true}).click();
  await expect(page.getByRole("button",{name:"Canvas object ProductHeroReveal / body",exact:true})).toContainText("A deliberate human editorial decision.");
});

test("invalid component copy cannot be committed or leave an old preview displayed",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:"Production",exact:true}).click();
  await page.getByLabel("Headline",{exact:true}).fill("X".repeat(65));
  await expect(page.locator(".production-inspector [role=alert]")).toContainText("layout budget");
  await expect(page.getByRole("button",{name:"Add to scene",exact:true})).toBeDisabled();
  await expect(page.locator(".production-study text")).toHaveCount(0);
});

test("native inspection never substitutes editorial thumbnails for missing native evidence",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:"Production",exact:true}).click();
  const timebase = page.getByLabel("Editor preview timebase", {exact:true});
  await timebase.selectOption({index:1});
  const profileId = await timebase.inputValue();
  const profile = (await timebase.locator("option:checked").innerText()).split(" (")[0];
  const workingScene = page.getByLabel("Production working scene",{exact:true});
  const sceneId = await workingScene.inputValue();
  const clock = page.getByTitle("Go to timecode");
  const timecode = await clock.innerText();
  const revision = page.locator(".command-bar .revision-chip");
  const currentRevision = await revision.innerText();

  await openProductionTool(page, "Native inspection", "keyboard");
  const inspection = page.getByRole("heading",{name:"Native frame inspection",exact:true});
  await expect(inspection).toBeFocused();
  const openRender = page.getByRole("button",{name:"Open Deliver and render preview",exact:true});
  await page.keyboard.press("Tab");
  await expect(openRender).toBeFocused();
  await expect(page.getByRole("heading",{name:"No current native frame grant",exact:true})).toBeVisible();
  await expect(page.locator(".native-inspection-grid img")).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Inspect current native frames",exact:true})).toHaveCount(0);

  const finding = page.getByLabel("Proposed localized repair",{exact:true});
  await finding.fill("Review the composition when its source frame is available.");
  await openRender.click();
  await expect(page.locator("#delivery-render")).toBeFocused();
  await expect(page.getByRole("complementary",{name:"Output profiles"}).locator('button[aria-pressed="true"]')).toContainText(profile);
  await page.getByRole("button",{name:"Back to Native inspection",exact:true}).click();
  await expect(inspection).toBeFocused();
  await expect(finding).toHaveValue("Review the composition when its source frame is available.");
  await expect(workingScene).toHaveValue(sceneId);
  await expect(timebase).toHaveValue(profileId);
  await expect(clock).toHaveText(timecode);
  await expect(revision).toHaveText(currentRevision);
  await expect(page.getByRole("button",{name:"Draft scoped repair",exact:true})).toBeDisabled();
});

test("applied scoped changes can be inspected and undone without rewinding the project",async({page},testInfo)=>{
  await page.goto("/");
  await page.getByRole("button",{name:"Add scene",exact:true}).click();
  await page.getByLabel("New scene name").fill("Undo study");
  await page.getByRole("button",{name:"Add",exact:true}).click();
  await page.getByRole("button",{name:"Production",exact:true}).click();
  await page.getByLabel("Production working scene").selectOption({label:"Undo study"});
  await page.getByRole("button",{name:"Add to scene",exact:true}).click();
  await expect(page.getByRole("button",{name:"Update component",exact:true})).toBeVisible();
  await openProductionTool(page, "Scoped changes");
  await page.getByLabel("Patch target object").selectOption({label:"ProductHeroReveal / body"});
  const original=await page.getByLabel("Patch replacement text").inputValue();
  await page.getByLabel("Patch replacement text").fill("A reversible editorial line.");
  await page.getByRole("button",{name:"Add to proposal",exact:true}).click();
  await page.getByLabel("Patch rationale").fill("Try the shorter copy, preserving the previous line.");
  await page.getByRole("button",{name:"Preview scoped changes",exact:true}).click();
  await page.getByRole("button",{name:"Apply as one revision",exact:true}).click();
  const history=page.getByRole("region",{name:"Reversible scoped changes"});
  await expect(history.getByRole("button",{name:"Preview undo",exact:true})).toBeEnabled();
  const header=page.locator(".command-bar .revision-chip");
  const revision=Number((await header.innerText()).match(/^r(\d+)$/)![1]);
  await history.getByRole("button",{name:"Preview undo",exact:true}).click();
  await expect(header).toHaveText(`r${revision}`);
  await expect(page.getByRole("img",{name:"After scoped changes",exact:true})).toContainText(original.split("\n")[0]);
  await page.screenshot({path:testInfo.outputPath("production-undo-preview.png"),fullPage:true});
  await page.getByRole("button",{name:"Apply undo as new revision",exact:true}).click();
  await expect(header).toHaveText(`r${revision+1}`);
  await expect(history.getByRole("button",{name:"Preview redo",exact:true})).toBeEnabled();
  await expect(page.getByRole("img",{name:"Before scoped changes",exact:true})).toContainText(original.split("\n")[0]);
});

test("assistant reviews only current scoped edits and keeps draft replacement explicit", async ({ page }, info) => {
  test.setTimeout(60_000);
  const desktopViewport = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: desktopViewport.height });
  await page.goto("/");
  const programAssistant = page.getByRole("region", { name: "Program preview", exact: true })
    .getByRole("button", { name: "Assistant for Program", exact: true });
  const coldDock = page.getByRole("complementary", { name: "Assistant", exact: true });
  const programFiles = page.getByRole("region", { name: "Program preview", exact: true })
    .getByRole("button", { name: "Change files", exact: true });
  const files = page.getByRole("dialog", { name: "Change files", exact: true });
  const paste = files.getByRole("textbox", { name: "Change file contents", exact: true });
  const requestReview = files.getByRole("button", { name: "Review pasted changes", exact: true });
  const openPaste = async (launcher: Locator) => {
    await launcher.press("Enter");
    await expect(files.getByRole("heading", { name: "Change files", exact: true })).toBeFocused();
    if (!await paste.isVisible()) await files.getByText("Paste change text", { exact: true }).press("Enter");
  };
  const coldRevision = await page.locator(".command-bar .revision-chip").innerText();
  await programFiles.press("Enter");
  await expect(files).toBeVisible();
  await files.getByRole("button", { name: "Done", exact: true }).press("Enter");
  await expect(programFiles).toBeFocused();
  await expect(coldDock).toBeHidden();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: width === 320 ? 720 : 844 });
    await expect(programAssistant).toBeInViewport({ ratio: 1 });
    await expect(programAssistant).toHaveText("Assistant");
    const renderEvidence = page.locator(".preview-footer .preview-evidence");
    await expect(renderEvidence).toHaveCSS("white-space", "normal");
    await expect.poll(() => renderEvidence.evaluate(evidence => evidence.scrollWidth <= evidence.clientWidth + 1))
      .toBe(true);
    if (width === 320) await page.screenshot({ path: info.outputPath("program-assistant-320.png") });
    await programAssistant.press("Enter");
    await expect(coldDock).toBeFocused();
    const program = page.getByRole("region", { name: "Program preview", exact: true });
    await expect(program).toBeInViewport();
    const programBounds = (await program.boundingBox())!;
    const dockBounds = (await coldDock.boundingBox())!;
    expect(dockBounds.y + 1).toBeGreaterThanOrEqual(programBounds.y + programBounds.height);
    await openPaste(programFiles);
    const done = files.getByRole("button", { name: "Done", exact: true });
    await expect(done).toBeInViewport({ ratio: 1 });
    expect((await done.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await expect(paste).toBeInViewport({ ratio: 1 });
    await expect(requestReview).toBeInViewport({ ratio: 1 });
    if (width === 320) await page.screenshot({ path: info.outputPath("assistant-change-files-320.png") });
    if (width === 320) await paste.fill("{");
    else await expect(paste).toHaveValue("{");
    await paste.press("Escape");
    await expect(programFiles).toBeFocused();
    await expect(coldDock).toBeVisible();
    await coldDock.press("Escape");
    await expect(programAssistant).toBeFocused();
  }
  await programAssistant.press("Enter");
  await expect(page.locator(".command-bar .revision-chip")).toHaveText(coldRevision);
  const coldInstruction = coldDock.getByLabel("Editing instruction");
  await coldInstruction.fill("Make the existing statement shorter.");
  await coldInstruction.press("Enter");
  const [coldDownload] = await Promise.all([
    page.waitForEvent("download"),
    coldDock.getByRole("button", { name: "Download context", exact: true }).click(),
  ]);
  const coldPath = await coldDownload.path();
  if (!coldPath) throw new Error("Missing compact Assistant context download");
  const coldRequest = JSON.parse(await readFile(coldPath, "utf8"));
  const statement = coldRequest.scope.find((node: { kind: string }) => node.kind === "text");
  expect(statement).toBeDefined();
  await openPaste(programFiles);
  await paste.fill(JSON.stringify({
    schema: "motionwright.assistant-proposal/1", source: coldRequest.source, rationale: "Review a shorter statement.",
    edits: [{ kind: "text", node_id: statement.id, text: "A short statement." }],
  }));
  await requestReview.press("Enter");
  const coldReview = page.getByRole("region", { name: "Proposal review", exact: true });
  await coldReview.getByRole("button", { name: "Return to editor", exact: true }).press("Enter");
  await expect(programFiles).toBeFocused();
  await expect(coldDock).toBeVisible();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText(coldRevision);
  await openPaste(programFiles);
  await expect(paste).toHaveValue(/A short statement\./);
  await requestReview.press("Enter");
  await page.getByRole("button", { name: "Preview scoped changes", exact: true }).click();
  const coldComposition = page.getByRole("img", { name: "After scoped changes", exact: true });
  await expect(coldComposition).toBeVisible();
  expect((await coldComposition.boundingBox())!.width).toBeGreaterThanOrEqual(250);
  await page.getByRole("region", { name: "Scoped comparison", exact: true }).screenshot({ path: info.outputPath("assistant-cold-390.png") });
  await page.setViewportSize(desktopViewport);
  await page.reload();
  await page.getByRole("button", { name: "Add scene", exact: true }).click();
  await page.getByLabel("New scene name").fill("Assistant study");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("button", { name: "Production", exact: true }).click();
  await page.getByLabel("Production working scene").selectOption({ label: "Assistant study" });
  await page.getByRole("button", { name: "Add to scene", exact: true }).click();
  await expect(page.getByRole("button", { name: "Update component", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit objects", exact: true }).click();

  const body = page.getByRole("button", { name: "Canvas object ProductHeroReveal / body", exact: true });
  const original = (await body.innerText()).trim();
  await body.click();
  await page.getByLabel("Motion playhead", { exact: true }).fill("1.25");
  const assistant = page.getByRole("button", { name: "Assistant", exact: true });
  const panels = page.getByRole("tablist", { name: "Inspector panels", exact: true });
  const inspectorTab = panels.getByRole("tab", { name: "Inspector", exact: true });
  const assistantTab = panels.getByRole("tab", { name: "Assistant", exact: true });
  await expect(inspectorTab).toHaveAttribute("aria-selected", "true");
  await inspectorTab.press("ArrowRight");
  await expect(assistantTab).toBeFocused();
  await expect(assistantTab).toHaveAttribute("aria-selected", "true");
  const dock = page.getByRole("complementary", { name: "Assistant", exact: true });
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Close assistant", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect.poll(() => dock.evaluate(panel => panel.contains(document.activeElement))).toBe(true);
  await expect(dock.getByLabel("Editing scope")).toHaveValue("selection");
  const instruction = dock.getByLabel("Editing instruction");
  await instruction.fill("Shorten the body copy.");
  await instruction.press("End");
  await instruction.press("Shift+Enter");
  await expect(instruction).toHaveValue("Shorten the body copy.\n");
  await instruction.press("Enter");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    dock.getByRole("button", { name: "Download context", exact: true }).last().click(),
  ]);
  const path = await download.path();
  if (!path) throw new Error("Missing assistant context download");
  const request = JSON.parse(await readFile(path, "utf8"));
  expect(request.schema).toBe("motionwright.assistant-request/1");
  expect(request.scope).toHaveLength(1);
  expect(request.scope[0].name).toBe("ProductHeroReveal / body");
  expect(request.playhead_seconds).toBeGreaterThanOrEqual(1.25);
  const target = request.scope[0];
  const proposal = {
    schema: "motionwright.assistant-proposal/1",
    source: request.source,
    rationale: "Tighten the body copy and try a slight offset.",
    edits: [
      { kind: "text", node_id: target.id, text: "An approved assistant edit." },
      { kind: "transform", node_id: target.id, transform: { ...target.transform, x: target.transform.x + 10 } },
    ],
  };
  const dockFiles = dock.getByRole("button", { name: "Change files", exact: true });
  await openPaste(dockFiles);
  const revisionBeforeDismissal = await page.locator(".command-bar .revision-chip").innerText();
  const retainedPaste = JSON.stringify(proposal);
  await paste.fill(retainedPaste);
  await paste.press("Escape");
  await expect(dockFiles).toBeFocused();
  await dock.press("Escape");
  await expect(inspectorTab).toBeFocused();
  await expect(inspectorTab).toHaveAttribute("aria-selected", "true");
  await expect(dock).toBeHidden();
  await page.screenshot({ path: info.outputPath("assistant-return-to-inspector.png") });
  await inspectorTab.press("ArrowRight");
  await openPaste(dockFiles);
  await expect(paste).toHaveValue(retainedPaste);
  await files.getByRole("button", { name: "Done", exact: true }).press("Enter");
  await page.getByRole("button", { name: "Close assistant", exact: true }).press("Enter");
  await expect(inspectorTab).toBeFocused();
  await inspectorTab.press("ArrowRight");
  await openPaste(dockFiles);
  await expect(paste).toHaveValue(retainedPaste);
  await expect(page.locator(".command-bar .revision-chip")).toHaveText(revisionBeforeDismissal);
  await paste.fill(JSON.stringify({ ...proposal, source: { ...request.source, revision: request.source.revision - 1 } }));
  await requestReview.click();
  await expect(files.getByRole("group", { name: "Pasted proposal" }).getByRole("alert"))
    .toContainText("different project, branch, scene or revision");
  await expect(paste).toHaveAttribute("aria-invalid", "true");
  await expect(paste).toHaveAccessibleDescription(/different project, branch, scene or revision/);
  await paste.fill(retainedPaste);
  const openFile = files.getByRole("button", { name: "Open change file", exact: true });
  const [fileChooser] = await Promise.all([page.waitForEvent("filechooser"), openFile.press("Enter")]);
  const staleFile = JSON.stringify({ ...proposal, source: { ...request.source, revision: request.source.revision - 1 } });
  await fileChooser.setFiles({ name: "older-proposal.json", mimeType: "application/json", buffer: Buffer.from(staleFile) });
  await expect(files.getByRole("group", { name: "Change file" }).getByRole("alert"))
    .toContainText("different project, branch, scene or revision");
  await expect(openFile).toBeFocused();
  await expect(paste).toHaveValue(retainedPaste);
  await expect(paste).not.toHaveAttribute("aria-invalid");
  await paste.fill(JSON.stringify({ ...proposal, edits: [{ ...proposal.edits[0], node_id: "other-object" }] }));
  await requestReview.click();
  await expect(files.getByRole("group", { name: "Pasted proposal", exact: true }).getByRole("alert"))
    .toContainText("outside the selected scope");
  await files.getByRole("button", { name: "Done", exact: true }).press("Enter");

  const review = page.getByRole("region", { name: "Proposal review", exact: true });
  await dock.getByRole("button", { name: "Open scoped changes", exact: true }).click();
  await review.getByLabel("Patch rationale").fill("Keep this recovered manual draft.");
  await review.getByRole("button", { name: "Return to editor", exact: true }).click();
  await expect(inspectorTab).toBeFocused();
  const rawProposal = JSON.stringify(proposal);
  const returnToEditor = review.getByRole("button", { name: "Return to editor", exact: true });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: desktopViewport.height });
    if (await page.getByRole("button", { name: "Show inspector", exact: true }).isVisible()) {
      await page.getByRole("button", { name: "Show inspector", exact: true }).click();
    }
    await inspectorTab.press("ArrowRight");
    await openPaste(dockFiles);
    await paste.fill(rawProposal);
    await requestReview.press("Enter");
    await expect(review.getByRole("heading", { name: "Proposal review", exact: true })).toBeFocused();
    if (width === 390) await expect(inspectorTab).toBeHidden();
    await returnToEditor.press("Enter");
    await expect(dockFiles).toBeFocused();
    await expect(assistantTab).toHaveAttribute("aria-selected", "true");
    await openPaste(dockFiles);
    await expect(paste).toHaveValue(rawProposal);
    await paste.press("Escape");
    await expect(dockFiles).toBeFocused();
    await dock.press("Escape");
    await expect(inspectorTab).toBeFocused();
  }
  await assistant.click();
  await openPaste(dockFiles);
  await expect(paste).toHaveValue(rawProposal);
  await requestReview.press("Enter");
  await returnToEditor.press("Enter");
  await expect(dockFiles).toBeFocused();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText(revisionBeforeDismissal);
  await openPaste(dockFiles);
  await expect(paste).toHaveValue(rawProposal);
  await requestReview.click();
  await expect(review.getByRole("heading", { name: "Proposal review", exact: true })).toBeFocused();
  const reviewSource = review.getByRole("region", { name: "Assistant review source" });
  await expect(reviewSource).toContainText("ProductHeroReveal / body");
  await expect(reviewSource).toContainText("1.250 s");
  await review.getByLabel("Comparison playhead").press("Home");
  await review.getByRole("button", { name: "Back to Change files", exact: true }).click();
  await expect(requestReview).toBeFocused();
  await expect(paste).toHaveValue(rawProposal);
  await expect(dock.getByLabel("Editing scope")).toHaveValue("selection");
  await expect(dock.getByText("1.250 s", { exact: false })).toBeVisible();
  await requestReview.press("Enter");
  await expect(review.getByLabel("Patch rationale")).toHaveValue("Keep this recovered manual draft.");
  await review.getByRole("button", { name: "Replace draft with assistant proposal", exact: true }).click();
  const queue = review.getByRole("region", { name: "Proposed edits", exact: true });
  const preview = queue.getByRole("button", { name: "Preview scoped changes", exact: true });
  const apply = review.getByRole("button", { name: "Apply as one revision", exact: true });
  await expect(queue).toContainText("ProductHeroReveal / body / transform");
  await expect(apply).toBeDisabled();
  await preview.click();
  await expect(apply).toBeEnabled();
  await queue.getByRole("button", { name: "Remove proposed edit 2", exact: true }).click();
  await expect(apply).toBeDisabled();
  await preview.click();
  await expect(review.getByRole("img", { name: "Before scoped changes", exact: true })).toContainText(target.text.split("\n")[0]);
  await expect(review.getByRole("img", { name: "After scoped changes", exact: true })).toContainText("An approved assistant edit.");
  const comparison = review.getByRole("region", { name: "Scoped comparison", exact: true });
  await expect(comparison).toBeFocused();
  await expect(review.getByRole("img", { name: "Before scoped changes", exact: true })).toBeInViewport({ ratio: 0.65 });
  await expect(review.getByRole("img", { name: "After scoped changes", exact: true })).toBeInViewport({ ratio: 0.65 });
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: viewport.height });
  const proposed = comparison.getByRole("img", { name: "After scoped changes", exact: true });
  const saved = comparison.getByRole("img", { name: "Before scoped changes", exact: true });
  await expect(proposed).toBeVisible();
  await expect(saved).toBeHidden();
  await expect(comparison.getByRole("button", { name: "Proposed", exact: true })).toHaveAttribute("aria-pressed", "true");
  expect((await proposed.boundingBox())!.width).toBeGreaterThanOrEqual(250);
  await comparison.screenshot({ path: info.outputPath("assistant-proposed-390.png") });
  await comparison.getByRole("button", { name: "Saved", exact: true }).click();
  await expect(saved).toBeVisible();
  await expect(proposed).toBeHidden();
  await comparison.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(saved).toBeVisible();
  await expect(proposed).toBeVisible();
  for (const width of [768, 1024, 1440]) {
    await page.setViewportSize({ width, height: viewport.height });
    await expect(saved).toBeVisible();
    await expect(proposed).toBeVisible();
    const fits = await comparison.evaluate(element => element.scrollWidth <= element.clientWidth + 1);
    expect(fits).toBe(true);
  }
  await page.setViewportSize(viewport);
  await comparison.screenshot({ path: info.outputPath("assistant-compare.png") });
  await review.getByText("Exact changed object values", { exact: true }).click();
  const diff = JSON.parse((await review.locator("details pre").last().innerText()));
  expect(diff[0].before.text).toBe(target.text);
  expect(diff[0].after.x).toBe(diff[0].before.x);
  await apply.click();
  await expect(review.getByRole("button", { name: "Preview undo", exact: true })).toBeEnabled();
  await expect(apply).toBeDisabled();

  await review.getByRole("button", { name: "Preview undo", exact: true }).click();
  await expect(review.getByRole("img", { name: "After scoped changes", exact: true })).toContainText(target.text.split("\n")[0]);
  await review.getByRole("button", { name: "Apply undo as new revision", exact: true }).click();
  await expect(review.getByRole("button", { name: "Preview redo", exact: true })).toBeEnabled();
  await review.getByRole("button", { name: "Return to editor", exact: true }).click();
  await expect(body).toContainText(original);

  await page.getByLabel("Motion playhead", { exact: true }).fill("1.5");
  const savedRevision = await page.locator(".command-bar .revision-chip").innerText();
  if (!await dock.isVisible()) await assistant.click();
  await dock.getByLabel("Editing scope").selectOption("object:" + target.id);
  await dock.getByRole("button", { name: "Review comments", exact: true }).click();
  await expect(page.getByLabel("Review resource scope")).toHaveValue("object");
  await expect(page.locator(".narrative-sheet").getByText("ProductHeroReveal / body", { exact: true })).toBeVisible();
  const comment = page.getByLabel("Review comment", { exact: true });
  await expect(comment).toBeFocused();
  await comment.fill("Check this body copy at its saved object anchor.");
  const timebase = page.getByLabel("Editor preview timebase", { exact: true });
  const priorProfile = await timebase.inputValue();
  const reviewProfile = page.getByLabel("Review deliverable", { exact: true });
  const savedProfile = (await reviewProfile.selectOption({ label: "Vertical 9:16 (en)" }))[0];
  expect(savedProfile).not.toBe(priorProfile);
  await page.getByLabel("Review time anchor", { exact: true }).selectOption("playhead");
  await page.getByRole("button", { name: "Add anchored review", exact: true }).click();
  const note = page.locator("[data-review-id]").filter({ hasText: "Check this body copy at its saved object anchor." });
  await expect(note).toContainText("canvas-node:" + target.id);
  await expect(note).toContainText(savedRevision);
  const currentRevision = await page.locator(".command-bar .revision-chip").innerText();
  const openObject = note.getByRole("button", { name: "Open object ProductHeroReveal / body", exact: true });
  await expect(openObject).toBeVisible();
  await page.locator(".review-view").screenshot({ path: info.outputPath("anchored-object-review.png") });
  await page.locator(".tree-row").first().click();
  await openObject.press("Enter");
  await expect(page.locator(".canvas-tree-row.selected .canvas-tree-name")).toHaveText("ProductHeroReveal / body");
  await expect(page.getByLabel("Motion playhead", { exact: true })).toHaveValue("1.5");
  await expect(timebase).toHaveValue(savedProfile);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Back to review", exact: true }).press("Enter");
  await expect(openObject).toBeFocused();
  await expect(openObject).toBeInViewport();
  await expect(timebase).toHaveValue(priorProfile);
  await expect(page.locator(".command-bar .revision-chip")).toHaveText(currentRevision);
});
