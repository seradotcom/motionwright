import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { applyChange } from "../src/api";
import { fixtureBootstrap } from "../src/fixture";
import type { ExtensionProfile } from "../src/types";
import { seedSyntheticProjectSelection } from "./support/selectedSyntheticProject";

test("editor exposes real workspaces and browser-demo mutations", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Motionwright", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Timeline", exact: true })).toHaveAttribute("class", /active/);
  await expect(page.getByText("Reasoning is solved", { exact: true }).first()).toBeVisible();

  await page.getByRole("button", { name: "Brief", exact: true }).click();
  const title = page.getByLabel("Project title");
  await title.fill("Semwright Native Film");
  await page.getByRole("button", { name: "Save title" }).click();
  await expect(page.getByText("Semwright Native Film", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("r13", { exact: true }).first()).toBeVisible();

  await page.getByRole("button", { name: "Storyboard", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible();
  await expect(page.locator(".story-card").filter({ hasText: "Pixels are brittle" })).toBeVisible();

  await page.screenshot({ path: "test-results/motionwright-editor.png", fullPage: true });
});

test("Storyboard opens the selected scene beats, cues and objects without editing it", async ({ page }, info) => {
  await page.goto("/");
  const revision = page.locator(".command-bar .revision-chip");
  const source = await revision.textContent();
  await page.getByRole("button", {name:"Storyboard",exact:true}).click();
  const card = page.locator(".story-card").filter({hasText:"Pixels are brittle"});
  await card.focus();
  await card.press("Enter");
  const details = page.getByRole("region", {name:"Scene details for Pixels are brittle",exact:true});
  await expect(card).toHaveAttribute("aria-pressed","true");
  await expect(details.getByText("Pixel failure",{exact:true})).toBeVisible();
  await expect(details.getByText("Pixel grid",{exact:true})).toBeVisible();
  await expect(details.getByText("Problem contrast",{exact:true})).toBeVisible();
  await expect(details.getByText("Direct proof", { exact: true })).toBeVisible();
  await expect(details.getByText("Reasoning gap",{exact:true})).toHaveCount(0);
  for (const width of [1440,860]) {
    await page.setViewportSize({width,height:900});
    await details.scrollIntoViewIfNeeded();
    await expect(details).toBeVisible();
    expect(await details.evaluate(region=>region.scrollWidth<=region.clientWidth)).toBe(true);
    await page.screenshot({path:info.outputPath("storyboard-"+width+".png")});
  }
  await page.locator(".story-card").filter({hasText:"Reasoning is solved"}).click();
  await expect(details).toHaveCount(0);
  const otherDetails = page.getByRole("region", { name: "Scene details for Reasoning is solved", exact: true });
  await expect(otherDetails.getByText("Reasoning headline", { exact: true })).toBeVisible();
  await expect(otherDetails.getByText("Direct proof", { exact: true })).toHaveCount(0);
  await expect(otherDetails.getByRole("button", { name: "Inspect scene alternatives" })).toHaveCount(0);
  await card.click();
  await details.getByRole("button", { name: "Inspect scene alternatives" }).click();
  await expect(page.getByRole("heading", { name: "Alternatives", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Direct proof", exact: true })).toBeVisible();
  await expect(revision).toHaveText(source!);
});

test("Storyboard displays only a scoped saved preview with its source revision", async ({ page }) => {
  await page.goto("/");
  const {id, generation, active_branch, revision, scenes, deliverables} = fixtureBootstrap.project;
  const context = { projectId:id, generation, branchId:active_branch, profileId:deliverables[0].id };
  await page.evaluate(async ({context, revision, scenes}) => {
    const modulePath = "/src/previewRecovery.ts";
    const {PreviewRecoveryStore,captureDecodedPreview} = await import(modulePath);
    const canvas = document.createElement("canvas");
    canvas.width=2;
    canvas.height=2;
    const drawing=canvas.getContext("2d")!;
    drawing.fillStyle="#4d8af0";
    drawing.fillRect(0,0,2,2);
    const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error("Fixture PNG unavailable"))));
    const decoded={bytes:new Uint8Array(await blob.arrayBuffer()),pixelWidth:2,pixelHeight:2,frameIndex:0,frameCount:1};
    const store=new PreviewRecoveryStore();
    await store.save(captureDecodedPreview({...context,sceneId:scenes[1].id},revision-2,scenes[1].name,decoded,store.writerId));
    await store.save(captureDecodedPreview({...context,projectId:crypto.randomUUID(),sceneId:scenes[0].id},revision-1,scenes[0].name,decoded,store.writerId));
  },{context, revision, scenes:scenes.slice(0,2).map(({id,name})=>({id,name}))});
  await page.getByRole("button",{name:"Storyboard",exact:true}).click();
  const saved = page.locator(".story-card").filter({hasText:scenes[1].name});
  const foreign = page.locator(".story-card").filter({hasText:scenes[0].name});
  await expect(saved.getByRole("img",{name:"Saved preview from revision "+(revision-2),exact:true})).toBeVisible();
  await expect(saved.getByText("Preview · r"+(revision-2),{exact:true})).toBeVisible();
  await expect(foreign.getByRole("img")).toHaveCount(0);
  await saved.click();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r"+revision);
});

test("Storyboard reports reordered transitions and retains the declared shared appearance", async ({ page }, info) => {
  const { id, generation, active_branch, revision, scenes, deliverables } = fixtureBootstrap.project;
  const [previous, selected, later] = scenes;
  const boundaryId = randomUUID();
  const predecessorId = randomUUID();
  const source = {
    project_id: id, generation, branch_id: active_branch, authored_revision: revision,
    deliverable_profile_id: deliverables[0].id, dependencies_sha256: "a".repeat(64),
    film_options: { frame_rate: { num: 30, den: 1 }, font_family: "Inter", mono_font_family: "Inter", role: "hook", archetype: "statement" },
  };
  const declarations = [
    {
      version: 1, id: predecessorId, scene_id: previous.id, input: { kind: "self_contained" },
      definition: { kind: "explicit", source, entry: { nodes: previous.nodes, camera: previous.camera, assets: [] },
        exit: { nodes: previous.nodes, camera: previous.camera, assets: [] } },
    },
    {
      version: 1, id: boundaryId, scene_id: selected.id,
      input: { kind: "predecessor", scene_id: previous.id, boundary_id: predecessorId, exit_sha256: "b".repeat(64),
        appearances: [{ predecessor_node_id: previous.nodes[0].id, successor_node_id: selected.nodes[0].id }] },
      definition: { kind: "explicit", source, entry: { nodes: selected.nodes, camera: selected.camera, assets: [] },
        exit: { nodes: selected.nodes, camera: selected.camera, assets: [] } },
    },
  ];
  const initial = structuredClone(fixtureBootstrap.project);
  // The vertical keeps both mapped shots consecutive even when the storyboard
  // moves another scene between them. The square already includes that scene.
  initial.deliverables[1].included_scene_ids = [previous.id, selected.id];
  initial.deliverables[2].included_scene_ids = [previous.id, later.id, selected.id];
  const declaredBoundaries = initial.deliverables.flatMap((profile, index) => {
    const pairId = index === 0 ? predecessorId : randomUUID();
    return declarations.map((declaration, endpoint) => ({
      ...declaration,
      id: endpoint === 0 ? pairId : index === 0 ? boundaryId : randomUUID(),
      input: endpoint === 0 ? declaration.input : { ...declaration.input, boundary_id: pairId },
      definition: { ...declaration.definition, source: { ...source, deliverable_profile_id: profile.id } },
    }));
  });
  initial.locks = [];
  initial.schema_version = 2;
  await page.route("**/src/fixture.ts*", async route => {
    const response = await route.fetch(), body = await response.text();
    await route.fulfill({ response, body: body + "\nfixtureBootstrap.project = " + JSON.stringify({
      ...initial,
      production_design: { plan: null, heroes: [], capsules: [], scene_boundaries: declaredBoundaries },
    }) + ";\n" });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Storyboard", exact: true }).click();
  const card = page.locator(".story-card").filter({ hasText: selected.name });
  await card.click();
  const impact = page.getByRole("region", { name: "Scene order impact" });
  const profileFinding = (index: number) => impact.getByText(selected.name + " · " + deliverables[index].name, { exact: true });
  await expect(profileFinding(2)).toBeVisible();
  await expect(profileFinding(0)).toHaveCount(0);
  await expect(profileFinding(1)).toHaveCount(0);
  await expect(impact.getByText("Changed incoming transitions", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Move selected scene later" }).click();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + (revision + 1));
  await expect(impact).toContainText(selected.name + " · " + previous.name + " → " + later.name);
  await expect(impact).toContainText("Continuity needs review");
  await expect(profileFinding(0)).toBeVisible();
  await expect(profileFinding(1)).toHaveCount(0);
  await expect(profileFinding(2)).toBeVisible();
  await expect(impact).toContainText("Preceding scene in saved cut: " + later.name);
  await expect(impact).toContainText(previous.nodes[0].name + " → " + selected.nodes[0].name);
  await page.setViewportSize({ width: 860, height: 900 });
  expect(await impact.evaluate(region => region.scrollWidth <= region.clientWidth)).toBe(true);
  await impact.screenshot({ path: info.outputPath("storyboard-order-impact-860.png") });
  const saved = await page.evaluate(async () => {
    const path = "/src/api.ts";
    return (await (await import(path)).bootstrap()).project as import("../src/types").Project;
  });
  expect(saved.production_design?.scene_boundaries).toEqual(declaredBoundaries);
  expect(saved.deliverables.map(profile=>profile.included_scene_ids)).toEqual(initial.deliverables.map(profile=>profile.included_scene_ids));
  expect(saved.reviews.map(review => review.id)).toEqual(initial.reviews.map(review => review.id));
  expect(saved.scenes.map(scene => scene.id)).toEqual([previous.id, later.id, selected.id, ...scenes.slice(3).map(scene => scene.id)]);

  await page.unroute("**/src/fixture.ts*");
  await page.route("**/src/fixture.ts*", async route => {
    const response = await route.fetch(), body = await response.text();
    await route.fulfill({ response, body: body + "\nfixtureBootstrap.project = " + JSON.stringify(saved) + ";\n" });
  });
  await page.reload();
  await page.getByRole("button", { name: "Storyboard", exact: true }).click();
  await expect(page.getByRole("region", { name: "Scene order impact" })).toContainText("Continuity needs review");
  await expect(page.getByRole("region", { name: "Scene order impact" })).toContainText(previous.nodes[0].name + " → " + selected.nodes[0].name);
  await expect(profileFinding(0)).toBeVisible();
  await expect(profileFinding(1)).toHaveCount(0);
  await expect(profileFinding(2)).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 940 });
  await card.click();
  await page.getByRole("button", { name: "Move selected scene earlier" }).click();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + (revision + 2));
  await expect(profileFinding(0)).toHaveCount(0);
  await expect(profileFinding(1)).toHaveCount(0);
  await expect(profileFinding(2)).toBeVisible();
  await expect(impact.getByText("Changed incoming transitions", { exact: true })).toBeVisible();
});

test("project heading and revision remain visible in compact editor windows", async ({ page }, testInfo) => {
  await page.goto("/");
  const header = page.locator(".command-bar");
  const title = header.getByRole("heading", { level: 1, name: fixtureBootstrap.project.title, exact: true });
  const revision = header.getByRole("status");
  for (const width of [1440, 1024, 860]) {
    await page.setViewportSize({ width, height: 768 });
    await expect(title).toBeVisible();
    await expect(revision).toBeVisible();
    await expect(revision).toHaveText("r" + fixtureBootstrap.project.revision);
    await expect(title).toBeInViewport({ ratio: 1 });
    await expect(revision).toBeInViewport({ ratio: 1 });
    const bounds = await title.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.width).toBeGreaterThan(0);
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
  }
  await page.screenshot({ path: testInfo.outputPath("project-context-860.png") });
  await page.getByRole("button", { name: "Brief", exact: true }).click();
  await page.getByLabel("Project title").fill("Renamed compact project");
  await page.getByRole("button", { name: "Save title" }).click();
  await expect(header.getByRole("heading", { level: 1, name: "Renamed compact project", exact: true })).toBeVisible();
  await expect(revision).toHaveText("r13");
});

test("renderer and locks mutate the same visible project revision", async ({ page }) => {
  await page.goto("/");
  const renderer = page.getByLabel("Renderer", { exact: true });
  await expect(renderer).toHaveValue("motion-canvas");
  await renderer.selectOption("blender");
  await expect(page.getByText("r13", { exact: true }).first()).toBeVisible();

  await page.getByRole("button", { name: "Content", exact: true }).click();
  await expect(page.getByText("content", { exact: true })).toBeVisible();
  await expect(page.getByText("r14", { exact: true }).first()).toBeVisible();
});

test("keyboard focus is visible and workspace navigation remains operable", async ({ page }) => {
  await page.goto("/");
  // Anchor focus in a hydrated editor control before traversing with Tab.
  // A bare Tab immediately after navigation can target browser chrome before
  // React mounts; that is not an accessibility failure in the workspace.
  const timeline = page.getByRole("button", { name: "Timeline", exact: true });
  await expect(timeline).toBeVisible();
  await timeline.focus();
  await expect(timeline).toBeFocused();
  await page.keyboard.press("Tab");
  const active = page.locator(":focus");
  await expect(active).toBeVisible();
  await expect(active).not.toHaveText("Timeline");

  await page.getByRole("button", { name: "Dependencies", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Dependencies" })).toBeVisible();
  // Dependencies must never synthesize Graph admission or source-to-scene edges.
  await expect(page.getByText("GRAPH · UNKNOWN")).toBeVisible();
  await expect(page.getByRole("table", { name: "Project asset dependencies and integrity" }))
    .toContainText("Not checked");
});


test("theme preference persists without mutating the project revision", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => window.localStorage.removeItem("motionwright.theme"));
  await page.reload();

  const revision = await page.locator(".revision-chip").first().innerText();
  const html = page.locator("html");
  const initialTheme = await html.getAttribute("data-theme");
  expect(initialTheme === "dark" || initialTheme === "light").toBeTruthy();

  const targetTheme = initialTheme === "dark" ? "light" : "dark";
  await page.getByRole("button", {
    name: initialTheme === "dark" ? "Use light theme" : "Use dark theme",
  }).click();

  await expect(html).toHaveAttribute("data-theme", targetTheme);
  await expect.poll(async () => page.evaluate(() => window.localStorage.getItem("motionwright.theme"))).toBe(targetTheme);
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", targetTheme);
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
});

test("scene selection and timeline seeking share one playhead context", async ({ page }) => {
  await page.goto("/");
  const timelineTimecode = page.locator(".timeline-header .timecode");

  await page.getByRole("button", { name: "Storyboard", exact: true }).click();
  await page.locator(".story-card").filter({ hasText: "Pixels are brittle" }).click();
  await expect(timelineTimecode).toHaveText("00:07:00");

  await page.locator(".tree-row").filter({ hasText: "Semwright acts natively" }).click();
  await expect(timelineTimecode).toHaveText("00:16:00");

  const trackArea = page.locator(".track-area");
  const box = await trackArea.boundingBox();
  expect(box).not.toBeNull();
  if (!box) throw new Error("timeline track area is not measurable");
  await page.mouse.click(box.x + box.width * 0.25, box.y + 10);

  await expect(page.locator(".tree-row").filter({ hasText: "Pixels are brittle" })).toHaveClass(/selected/);
});

test("beat and cue selection share scene and playhead without mutating project state", async ({ page }) => {
  await page.goto("/");
  const timelineTimecode = page.locator(".timeline-header .timecode");
  const revision = await page.locator(".revision-chip").first().innerText();

  await page.getByRole("button", { name: "Beat: Pixel failure", exact: true }).click();
  await expect(timelineTimecode).toHaveText("00:08:00");
  await expect(page.locator(".tree-row").filter({ hasText: "Pixels are brittle" })).toHaveClass(/selected/);
  await expect(page.locator(".timeline-selection-context")).toContainText("Pixel failure");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);

  await page.getByRole("button", { name: "Cue: Broker handoff", exact: true }).click();
  await expect(timelineTimecode).toHaveText("00:18:00");
  await expect(page.locator(".tree-row").filter({ hasText: "Semwright acts natively" })).toHaveClass(/selected/);
  await expect(page.locator(".timeline-selection-context")).toContainText("Broker handoff");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);

  // Selection itself is view-only. This next explicit edit does create a
  // revision, and the already-selected beat must display its current label.
  await page.getByRole("button", { name: "Beat: Pixel failure", exact: true }).click();
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
  const selectedBeat = page.locator(".scene-beat-row").first();
  await selectedBeat.getByRole("textbox", { name: "Beat label" }).fill("Pixel failure renamed while selected");
  await selectedBeat.getByRole("button", { name: "Save beat", exact: true }).click();
  await expect(page.locator(".revision-chip").first()).not.toHaveText(revision);
  await expect(page.getByRole("button", { name: "Beat: Pixel failure renamed while selected", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".timeline-selection-context strong")).toHaveText("Pixel failure renamed while selected");
  await expect(timelineTimecode).toHaveText("00:08:00");
});

test("design preview transport steps and plays without claiming a project edit", async ({ page }) => {
  await page.goto("/");
  const timelineTimecode = page.locator(".timeline-header .timecode");
  const revision = await page.locator(".revision-chip").first().innerText();

  await page.getByRole("button", { name: "Step forward one frame", exact: true }).click();
  await expect(timelineTimecode).toHaveText("00:00:01");

  await page.getByRole("button", { name: "Play design preview", exact: true }).click();
  await expect.poll(async () => timelineTimecode.innerText()).not.toBe("00:00:01");
  await page.getByRole("button", { name: "Pause design preview", exact: true }).click();

  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
});

test("scene beat locks are enforced while unlocked beats stay synchronized with the timeline", async ({ page }) => {
  await page.goto("/");

  const lockedBeat = page.locator(".scene-beat-row").first();
  await expect(lockedBeat.getByRole("textbox", { name: "Beat label" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Fill timing gap", exact: true })).toBeDisabled();

  await page.locator(".tree-row").filter({ hasText: "Pixels are brittle" }).click();
  const revision = await page.locator(".revision-chip").first().innerText();
  const firstBeat = page.locator(".scene-beat-row").first();
  await expect(firstBeat.getByRole("textbox", { name: "Beat label" })).toBeEnabled();

  await firstBeat.getByRole("textbox", { name: "Beat label" }).fill("Pixel failure revised");
  await firstBeat.getByRole("button", { name: "Save beat", exact: true }).click();

  await expect(page.getByRole("button", { name: "Beat: Pixel failure revised", exact: true })).toBeVisible();
  await expect(page.locator(".revision-chip").first()).not.toHaveText(revision);

  const afterEdit = await page.locator(".revision-chip").first().innerText();
  await page.getByRole("button", { name: "Fill timing gap", exact: true }).click();
  await expect(page.locator(".scene-beat-row")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Beat: New beat", exact: true })).toBeVisible();
  await expect(page.locator(".revision-chip").first()).not.toHaveText(afterEdit);

  await page.getByRole("button", { name: "Remove beat New beat", exact: true }).click();
  await expect(page.locator(".scene-beat-row")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Beat: New beat", exact: true })).toHaveCount(0);
});

test("offline state is explicit while local editing remains available", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(page.getByText("OFFLINE · LOCAL", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Brief", exact: true })).toBeEnabled();

  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("OFFLINE · LOCAL", { exact: true })).toHaveCount(0);
});

test("workflow intelligence never fabricates canonical evidence in browser demo", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Workflows", exact: true }).click();

  await expect(page.getByRole("heading", { name: "Workflow intelligence" })).toBeVisible();
  await expect(page.getByText("BROWSER DEMO", { exact: true })).toBeVisible();
  await expect(page.getByText("No live workflow evidence is being presented.", { exact: true })).toBeVisible();
  await expect(page.getByText("No proposal is currently ready from the connected evidence.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /promote/i })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /replay/i })).toHaveCount(0);
});

test("model preflight exposes minimal context without dispatch or silent fallback", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Alternatives", exact: true }).click();

  await expect(page.getByRole("region", { name: "Model request boundary" })).toBeVisible();
  await expect(page.getByText("NETWORK OFF", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Inspect request boundary", exact: true }).click();

  const result = page.getByRole("region", { name: "Model request preflight result" });
  await expect(result).toBeVisible();
  await expect(result).toContainText("fallback: none");
  await expect(result).toContainText("network dispatched: no");
  await expect(result).toContainText("UNTRUSTED DATA");
  await expect(result).toContainText("exact base");
});

test("canvas edits and stored alternatives use project revisions rather than local-only UI state", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("button", { name: "Storyboard", exact: true }).click();
  await page.locator(".story-card").filter({ hasText: "Pixels are brittle" }).click();
  await page.getByRole("button", { name: "Alternatives", exact: true }).click();
  await expect(page.getByText("Candidate budget")).toBeVisible();
  await expect(page.getByText("Contrast cut", { exact: true })).toBeVisible();

  const beforeSelection = await page.locator(".revision-chip").first().innerText();
  await page.getByRole("button", { name: "Select for review" }).nth(1).click();
  await expect(page.getByRole("button", { name: "Selected", exact: true })).toBeVisible();
  await expect.poll(async () => page.locator(".revision-chip").first().innerText()).not.toBe(beforeSelection);

  const beforeTransform = await page.locator(".revision-chip").first().innerText();
  await page.getByRole("button", { name: "Canvas", exact: true }).click();
  await expect(page.getByRole("region", { name: "Semantic canvas" })).toBeVisible();

  const x = page.getByLabel("Canvas X");
  await x.fill("796");
  await page.getByRole("button", { name: "Commit transform" }).click();
  await expect.poll(async () => page.locator(".revision-chip").first().innerText()).not.toBe(beforeTransform);

  await page.getByRole("button", { name: "Changes", exact: true }).click();
  await expect(page.getByRole("table", { name: "Project event journal" })).toBeVisible();
  await expect(page.getByText("select proposal", { exact: true })).toBeVisible();
  await expect(page.getByText("transform canvas node", { exact: true })).toBeVisible();
});

test("scene duration ripple reflows the shared timeline and journals one change", async ({ page }) => {
  await page.goto("/");

  await page.locator(".tree-row").filter({ hasText: "Pixels are brittle" }).click();

  const secondClip = page.locator(".timeline-clip").nth(1);
  const before = await secondClip.getAttribute("style");

  const duration = page.getByLabel("Scene duration seconds");
  await expect(duration).toBeEnabled();
  await duration.fill("8");
  await page.getByRole("button", { name: "Ripple", exact: true }).click();

  await expect.poll(async () => secondClip.getAttribute("style")).not.toBe(before);

  await page.getByRole("button", { name: "Changes", exact: true }).click();
  await expect(page.getByText("set scene duration", { exact: true })).toBeVisible();
});

test("visual system commits a new version and project style lock is enforceable", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Canvas", exact: true }).click();

  const systemName = page.getByLabel("Visual system name");
  await expect(systemName).toHaveValue("Cut Room Ledger");
  await systemName.fill("Cut Room Ledger Review");
  await page.getByRole("button", { name: "Commit visual system", exact: true }).click();

  await expect(page.getByText("v2", { exact: true })).toBeVisible();
  await expect(systemName).toHaveValue("Cut Room Ledger Review");

  await page.getByRole("button", { name: "Protect style", exact: true }).click();
  await expect(page.getByRole("button", { name: "Unlock style", exact: true })).toBeVisible();
  await expect(systemName).toBeDisabled();

  await page.getByRole("button", { name: "Unlock style", exact: true }).click();
  await expect(page.getByRole("button", { name: "Protect style", exact: true })).toBeVisible();
  await expect(systemName).toBeEnabled();
});

test("canvas hierarchy style relations and safe removal are versioned", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Canvas", exact: true }).click();

  await page.getByRole("button", { name: "group", exact: true }).click();
  await expect(page.locator(".canvas-tree-row").filter({ hasText: "Group 1" })).toBeVisible();

  await page.getByRole("button", { name: "shape", exact: true }).click();
  await expect(page.locator(".canvas-tree-row").filter({ hasText: "Shape 2" })).toBeVisible();

  await page.getByLabel("Canvas parent").selectOption({ label: "Group 1" });
  await page.getByLabel("Canvas z order").fill("7");
  await page.getByRole("button", { name: "Commit hierarchy", exact: true }).click();

  await page.getByLabel("Canvas fill").fill("#38424d");
  await page.getByRole("button", { name: "Commit style", exact: true }).click();

  await page.getByLabel("Canvas relation target").selectOption({ label: "Group 1" });
  await page.getByRole("button", { name: "Add canvas relation", exact: true }).click();
  await expect(page.locator(".relation-row").filter({ hasText: "Group 1" })).toBeVisible();

  await page.locator(".canvas-tree-row").filter({ hasText: "Group 1" }).click();
  await page.getByRole("button", { name: "Remove object", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("children");

  const shape = page.locator(".canvas-tree-row").filter({ hasText: "Shape 2" });
  await shape.click();
  const positionLock = page.locator(".property-locks").getByRole("button", { name: "position", exact: true });
  const removal = page.getByRole("button", { name: "Remove object", exact: true });
  await positionLock.click();
  await expect(positionLock).toHaveClass(/active/);
  await expect(removal).toBeDisabled();
  await expect(page.getByText("Unlock this object's protected properties before removing it.", { exact: true })).toBeVisible();
  const revision = page.locator(".command-bar .revision-chip");
  const protectedRevision = await revision.innerText();
  await removal.focus();
  await page.keyboard.press("Enter");
  await expect(revision).toHaveText(protectedRevision);
  await expect(shape).toBeVisible();
  await positionLock.click();
  await expect(positionLock).not.toHaveClass(/active/);
  await removal.click();
  await expect(shape).toHaveCount(0);

  await page.locator(".canvas-tree-row").filter({ hasText: "Group 1" }).click();
  await page.getByRole("button", { name: "Review Canvas draft on current revision", exact: true }).click();
  await page.getByRole("button", { name: "Remove object", exact: true }).click();
  await expect(page.locator(".canvas-tree-row").filter({ hasText: "Group 1" })).toHaveCount(0);
});

test("production jobs workspace never fabricates runtime evidence in browser demo mode", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Jobs", exact: true }).click();

  await expect(page.getByRole("region", { name: "Production jobs" })).toBeVisible();
  await expect(page.getByText("No canonical render job receipts yet.", { exact: true })).toBeVisible();
  await expect(page.getByText(/Browser demo mode intentionally does not fabricate runtime jobs/)).toBeVisible();
  await expect(page.getByText(/A cancellation request stays unconfirmed until/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Refresh production receipts" })).toBeDisabled();
  await expect(page.getByText(/Local receipts read/)).toBeVisible();
});

test("portable project delivery is truthful in browser demo mode", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Import local asset" })).toBeDisabled();
  await expect(page.getByText("Local asset import is available in the desktop runtime.")).toBeVisible();

  await page.getByRole("button", { name: "Deliver", exact: true }).click();

  await expect(page.getByRole("region", { name: "Portable project" })).toBeVisible();
  await expect(page.getByLabel("Portable export path")).toBeDisabled();
  await expect(page.getByLabel("Portable import path")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Export bundle", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Inspect bundle", exact: true })).toBeDisabled();
  await expect(page.getByText(/Desktop filesystem capability is required/).last()).toBeVisible();
});


test("delivery profiles are versioned and filesystem claims remain truthful", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();

  await expect(page.getByRole("region", { name: "Delivery profiles" })).toBeVisible();
  await expect(page.getByRole("button", { name: "New profile", exact: true })).toBeVisible();
  await expect(page.getByLabel("Video codec")).toHaveValue("h264");
  await expect(page.getByLabel("Audio codec")).toHaveValue("aac");

  const before = await page.locator(".revision-chip").first().innerText();
  const name = page.getByLabel("Profile name");
  await name.fill("Master review");
  await page.getByRole("button", { name: "Save profile", exact: true }).click();
  await expect.poll(async () => page.locator(".revision-chip").first().innerText()).not.toBe(before);
  await expect(name).toHaveValue("Master review");

  await expect(page.getByLabel("Destination · absolute path")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Export sidecar", exact: true })).toBeDisabled();
  await expect(page.getByText("Desktop filesystem capability is required.").first()).toBeVisible();
});


test("delivery variants keep lineage, replan alternate aspect ratios and require explicit crop approval", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();

  await page.getByRole("button", { name: "Derive selected", exact: true }).click();
  await expect(page.locator(".delivery-truth-note").filter({ hasText: "Derived from Master 16:9" })).toBeVisible();
  await expect(page.getByLabel("Framing", { exact: true })).toHaveValue("replan");
  await expect(page.getByLabel("Frame rate", { exact: true })).toHaveValue("30/1");

  await page.getByLabel("Profile name").fill("Portrait campaign");
  await page.getByLabel("Width").fill("1080");
  await page.getByLabel("Height").fill("1920");
  await page.getByLabel("Cut label").fill("social-vertical");
  await page.getByRole("button", { name: "Save profile", exact: true }).click();

  await expect(page.locator(".delivery-profile-row").filter({ hasText: "Portrait campaign" })).toBeVisible();
  await expect(page.getByText(/original remains independently inspectable/)).toBeVisible();

  await page.getByLabel("Framing", { exact: true }).selectOption("crop");
  await expect(page.getByText("Approve crop")).toBeVisible();
  await page.getByRole("button", { name: "Save profile", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Approve the crop before saving crop framing.");

  await page.locator("label.delivery-inline-check").filter({ hasText: "Approve crop" }).locator("input").check();
  await page.getByRole("button", { name: "Save profile", exact: true }).click();
  await expect(page.getByText(/explicitly approved crop/)).toBeVisible();
});

test("audio workspace keeps measurement claims honest and versions mix intent", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Audio", exact: true }).click();

  await expect(page.getByRole("region", { name: "Audio workspace" })).toBeVisible();
  await expect(page.getByText("No measured take", { exact: true })).toBeVisible();
  await expect(page.getByText("Desktop runtime required for measured file import.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Import + measure", exact: true })).toBeDisabled();
  const waveform = page.getByRole("region", { name: "Measured sample peak waveform" });
  await expect(waveform).toContainText("No active measured take. No waveform is synthesized.");
  await expect(waveform.getByRole("img")).toHaveCount(0);

  const before = await page.locator(".revision-chip").first().innerText();
  await page.getByLabel("Voice gain dB").fill("-2");
  await page.getByLabel("Music gain dB").fill("-16");
  await page.getByRole("button", { name: "Save mix intent", exact: true }).click();
  await expect.poll(async () => page.locator(".revision-chip").first().innerText()).not.toBe(before);
  await expect(page.getByLabel("Voice gain dB")).toHaveValue("-2");
});

test("optional renderers stay closed until a reviewed project extension is explicitly enabled", async ({ page }) => {
  await page.goto("/");

  const renderer = page.getByLabel("Renderer", { exact: true });
  await expect(renderer.locator('option[value="remotion"]')).toBeDisabled();
  await expect(renderer.locator('option[value="manim-gl"]')).toBeDisabled();

  await page.getByRole("button", { name: "Integrations", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Integrations" })).toBeVisible();
  await expect(page.getByText("UPSTREAM GATE", { exact: true })).toBeVisible();
  await expect(page.getByText("CONTRACT ONLY", { exact: true })).toBeVisible();
  await expect(page.getByText("Remotion closed", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Register descriptor", exact: true }).click();
  await page.getByLabel("Extension display name").fill("Reviewed Remotion bridge");
  await page.getByLabel("Extension version").fill("1.2.3");
  await page.getByLabel("Extension license").fill("MIT");
  await page.getByLabel("Extension source").fill("https://example.invalid/remotion-bridge");
  await page.getByLabel("Extension digest").fill("ab".repeat(32));
  await page.getByLabel("Extension rights state").selectOption("cleared");
  await page.getByLabel("Explicitly enable").check();
  await page.getByRole("button", { name: "Register versioned descriptor", exact: true }).click();

  await expect(page.getByText("Remotion enabled", { exact: true })).toBeVisible();
  await expect(page.getByText("OPTED IN", { exact: true })).toBeVisible();
  await expect(renderer.locator('option[value="remotion"]')).toBeEnabled();
  await expect(renderer.locator('option[value="manim-gl"]')).toBeDisabled();

  await renderer.selectOption("remotion");
  await expect(renderer).toHaveValue("remotion");

  // The editor blocks its stale descriptor after a renderer revision, rather than
  // dispatching an unreviewed disable request. This is a stronger UI fence.
  await expect(page.getByRole("button", { name: "Disable", exact: true })).toBeDisabled();
  await expect(renderer).toHaveValue("remotion");
  await expect(page.getByText("Remotion enabled", { exact: true })).toBeVisible();

  // Preserve the original negative domain oracle: even a direct, current
  // project mutation must refuse to disable a renderer still in use.
  const extension: ExtensionProfile = {
    id: randomUUID(), name: "Reviewed Remotion bridge", kind: "remotion-renderer",
    package_version: "1.2.3", digest_sha256: "ab".repeat(32), license: "MIT",
    source: "https://example.invalid/remotion-bridge", rights_status: "cleared",
    enabled: true, permissions: [],
  };
  const registered = await applyChange(structuredClone(fixtureBootstrap.project), { type: "upsert_extension", extension });
  const used = await applyChange(registered, { type: "set_scene_renderer", scene_id: registered.scenes[0].id, renderer: "remotion" });
  const unchanged = structuredClone(used);
  await expect(applyChange(used, { type: "upsert_extension", extension: { ...extension, enabled: false } }))
    .rejects.toThrow("extension cannot be disabled while its renderer is in use");
  expect(used).toEqual(unchanged);
});

test("Launchwright handoffs use public refs and exact output digests without remote mutation claims", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Integrations", exact: true }).click();

  const section = page.getByRole("region", { name: "Launchwright public handoff bindings" });
  await expect(section.getByText("No external handoff bindings.", { exact: true })).toBeVisible();

  await section.getByLabel("External resource ID").fill("release-public-42");
  await section.getByLabel("External resource revision").fill("r9");
  await section.getByRole("button", { name: "Record binding", exact: true }).click();
  await expect(section.getByText("release-public-42", { exact: true })).toBeVisible();
  await expect(section.getByText("context input", { exact: true })).toBeVisible();

  await section.getByLabel("Handoff direction").selectOption("artifact_output");
  await section.getByLabel("External resource ID").fill("artifact-public-84");
  await expect(section.getByRole("button", { name: "Record binding", exact: true })).toBeDisabled();
  await section.getByLabel("Handoff artifact digest").fill("cd".repeat(32));
  await expect(section.getByRole("button", { name: "Record binding", exact: true })).toBeEnabled();
  await section.getByRole("button", { name: "Record binding", exact: true }).click();

  await expect(section.getByText("artifact-public-84", { exact: true })).toBeVisible();
  await expect(section.getByText("artifact output", { exact: true })).toBeVisible();
  await expect(section.getByText("No remote mutation is performed by creating this binding.", { exact: true })).toBeVisible();
});


test("OpenTimelineIO export stays filesystem-gated and never implies lossless interchange in browser mode", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Deliver", exact: true }).click();

  const section = page.getByRole("region", { name: "OpenTimelineIO export" });
  await expect(section.getByText("LOSS-AWARE", { exact: true })).toBeVisible();
  await expect(section.getByLabel("OpenTimelineIO export path")).toBeDisabled();
  await expect(section.getByRole("button", { name: "Export .otio", exact: true })).toBeDisabled();
  await expect(section.getByText(/browser demo does not fabricate an OTIO file/)).toBeVisible();
  await expect(section.getByText(/Unsupported Motionwright semantics are returned as a loss report/)).toBeVisible();
});

test("audio cue seeking and canvas share the same global editorial clock", async ({ page }) => {
  await page.goto("/");
  const timelineTimecode = page.locator(".timeline-header .timecode");
  const revision = await page.locator(".revision-chip").first().innerText();

  await page.getByRole("button", { name: "Audio", exact: true }).click();
  await page.getByRole("button", { name: "Seek to cue Broker handoff" }).click();
  await expect(timelineTimecode).toHaveText("00:18:00");
  await expect(page.getByRole("button", { name: "Seek to cue Broker handoff" }).locator("..")).toHaveAttribute("aria-current", "true");
  await expect(page.locator(".tree-row").filter({ hasText: "Semwright acts natively" })).toHaveClass(/selected/);

  await page.getByRole("button", { name: "Canvas", exact: true }).click();
  await expect(page.getByRole("slider", { name: "Motion playhead" })).toHaveValue("2");
  await expect(page.locator(".motion-playhead .mono")).toHaveText("2.00s / 12.00s");

  await page.getByRole("button", { name: "Audio", exact: true }).click();
  await page.getByRole("button", { name: "Seek to cue Problem contrast" }).click();
  await expect(timelineTimecode).toHaveText("00:08:00");

  await page.getByRole("button", { name: "Canvas", exact: true }).click();
  await expect(page.getByRole("slider", { name: "Motion playhead" })).toHaveValue("1");
  await expect(page.locator(".motion-playhead .mono")).toHaveText("1.00s / 9.00s");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
});

test("canvas scrubbing and keyframe jumps use scene-relative time without splitting the clock", async ({ page }) => {
  await page.goto("/");
  await page.locator(".tree-row").filter({ hasText: "Pixels are brittle" }).click();
  await page.getByRole("button", { name: "Canvas", exact: true }).click();

  const timelineTimecode = page.locator(".timeline-header .timecode");
  const slider = page.getByRole("slider", { name: "Motion playhead" });
  const revision = await page.locator(".revision-chip").first().innerText();

  await expect(slider).toHaveValue("0");
  await slider.focus();
  await slider.press("End");
  await expect(timelineTimecode).toHaveText("00:15:29");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);

  await page.getByRole("button", { name: "Add or replace keyframe at playhead" }).click();
  await expect(page.locator(".motion-keyframe-row").first()).toContainText("8.999");
  await expect(page.locator(".revision-chip").first()).not.toHaveText(revision);

  const afterKeyframe = await page.locator(".revision-chip").first().innerText();
  await slider.press("Home");
  await expect(timelineTimecode).toHaveText("00:07:00");
  await page.locator(".motion-keyframe-jump").first().click();
  await expect(timelineTimecode).toHaveText("00:15:29");
  await expect(page.locator(".revision-chip").first()).toHaveText(afterKeyframe);
});

test("review point anchors capture the global timeline and seek without making an edit", async ({ page }) => {
  await page.goto("/");
  const timecode = page.locator(".timeline-header .timecode");

  await page.getByRole("button", { name: "Audio", exact: true }).click();
  await page.getByRole("button", { name: "Seek to cue Broker handoff" }).click();
  await expect(timecode).toHaveText("00:18:00");

  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page.getByLabel("Review time anchor").selectOption("playhead");
  await expect(page.getByText("At 18.000s on the project clock; captured when added.")).toBeVisible();
  await page.getByLabel("Review comment").fill("Check the handoff pacing at this instant");
  await page.getByRole("button", { name: "Add anchored review" }).click();

  const review = page.locator(".critique-copy").filter({ hasText: "Check the handoff pacing at this instant" });
  await expect(review).toContainText("18.000s · point");
  const revision = await page.locator(".revision-chip").first().innerText();

  await page.locator(".tree-row").filter({ hasText: "Pixels are brittle" }).click();
  await expect(timecode).toHaveText("00:07:00");
  await review.getByRole("button", { name: "Seek to review time: Check the handoff pacing at this instant" }).click();
  await expect(timecode).toHaveText("00:18:00");
  await expect(page.locator(".tree-row").filter({ hasText: "Semwright acts natively" })).toHaveClass(/selected/);
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
});

test("review time ranges are validated and historical anchors do not imply renewed approval", async ({ page }) => {
  await page.goto("/");
  const timecode = page.locator(".timeline-header .timecode");
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page.getByLabel("Review resource scope").selectOption("project");
  await page.getByLabel("Review time anchor").selectOption("range");
  const start = page.getByLabel("Review range start");
  const end = page.getByLabel("Review range end");
  const submit = page.getByRole("button", { name: "Add anchored review" });
  await page.getByLabel("Review comment").fill("Check the full composite cut");

  await start.fill("21");
  await end.fill("20");
  await expect(submit).toBeDisabled();
  await end.fill("999999");
  await expect(submit).toBeDisabled();
  await end.fill("22.5");
  await expect(submit).toBeEnabled();
  await submit.click();

  const review = page.locator(".critique-copy").filter({ hasText: "Check the full composite cut" });
  await expect(review).toContainText("21.000s – 22.500s");
  await review.getByRole("button", { name: "Seek to review time: Check the full composite cut" }).click();
  await expect(timecode).toHaveText("00:21:00");

  await review.getByRole("textbox", { name: /Resolution for review/ }).fill("Approved only at the reviewed revision");
  await review.getByRole("button", { name: "Resolve" }).click();
  await expect(review).toContainText("RESOLVED");

  await page.getByRole("button", { name: "Brief", exact: true }).click();
  await page.locator("#project-title-rich").fill("Rethought compositing script");
  await page.getByRole("button", { name: "Save title" }).click();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page.locator(".critique-copy").filter({ hasText: "Check the full composite cut" })).toContainText(
    "Historical edit: this timestamp may no longer describe the same content.",
  );
});

test("desktop job receipts reread active jobs and preserve explicit manual refresh for terminal receipts", async ({ page }) => {
  // Synthetic Tauri bridge: this tests the UI's read cadence, not actual driver status.
  const job = {
    job_ref: "job-test-42",
    provider: "driver:motion-canvas",
    root_request_id: "request-test-42",
    generation: fixtureBootstrap.project.generation,
    revision: fixtureBootstrap.project.revision,
    state: "running",
    cancellation_requested: false,
    applicability: "current",
    last_command: "render.status",
    created_at: "2026-10-08T01:00:00Z",
    last_observed_at: "2026-10-08T01:01:00Z",
    local_observations: 2,
    provider_generation: 3,
    progress: { completed: 12, total: 60, message: null },
    artifact_available: false,
    result_available: false,
    last_observation: "observed",
  };
  const boot = {
    ...fixtureBootstrap,
    native_sdk: { ...fixtureBootstrap.native_sdk, mode: "tauri" },
  };

  await page.clock.install();
  await seedSyntheticProjectSelection(page, boot.project.id);
  await page.addInitScript(({ initialBoot, initialJob }) => {
    const mock = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: {request?: {project_id?:string|null}}) => Promise<unknown> };
      __TEST_RECEIPTS__: { calls: number; jobs: Array<Record<string, unknown>> };
    };
    mock.__TEST_RECEIPTS__ = { calls: 0, jobs: [structuredClone(initialJob)] };
    mock.__TAURI_INTERNALS__ = {
      invoke: async (command, args) => {
        if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
          return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(initialBoot));
        }
        if (command === "production_jobs") {
          mock.__TEST_RECEIPTS__.calls += 1;
          return structuredClone(mock.__TEST_RECEIPTS__.jobs);
        }
        throw new Error("Unsupported synthetic command: " + command);
      },
    };
  }, { initialBoot: boot, initialJob: job });
  await page.goto("/");
  await page.getByRole("button", { name: "Jobs", exact: true }).click();

  const ledger = page.getByRole("table", { name: "Canonical production job receipts" });
  await expect(ledger).toContainText("RUNNING");
  await expect(ledger).toContainText("Progress 12 / 60");
  await expect.poll(async () => page.evaluate(() => (
    window as unknown as { __TEST_RECEIPTS__: { calls: number } }
  ).__TEST_RECEIPTS__.calls)).toBe(1);
  const revision = await page.locator(".revision-chip").first().innerText();

  await page.evaluate(() => {
    const mock = (window as unknown as {
      __TEST_RECEIPTS__: { jobs: Array<Record<string, unknown>> };
    }).__TEST_RECEIPTS__;
    mock.jobs[0].state = "succeeded";
    mock.jobs[0].progress = { completed: 60, total: 60, message: null };
    mock.jobs[0].result_available = true;
  });
  await page.clock.fastForward(12_500);
  await expect(ledger).toContainText("SUCCEEDED");
  await expect(ledger).toContainText("Progress 60 / 60");
  await expect.poll(async () => page.evaluate(() => (
    window as unknown as { __TEST_RECEIPTS__: { calls: number } }
  ).__TEST_RECEIPTS__.calls)).toBe(2);

  await page.clock.fastForward(25_000);
  expect(await page.evaluate(() => (
    window as unknown as { __TEST_RECEIPTS__: { calls: number } }
  ).__TEST_RECEIPTS__.calls)).toBe(2);

  await page.evaluate(() => {
    (window as unknown as {
      __TEST_RECEIPTS__: { jobs: Array<Record<string, unknown>> };
    }).__TEST_RECEIPTS__.jobs[0].state = "failed";
  });
  await page.getByRole("button", { name: "Refresh production receipts" }).click();
  await expect(ledger).toContainText("FAILED");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
});
