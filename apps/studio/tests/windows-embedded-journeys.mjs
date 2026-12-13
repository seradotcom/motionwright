import { chromium, expect } from "@playwright/test";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { promisify } from "node:util";

if (process.platform !== "win32" || process.env.GITHUB_ACTIONS !== "true" || !process.env.RUNNER_TEMP) {
  throw new Error("The embedded Studio walkthrough requires the Windows Actions runner.");
}

const isStudioPage = page => /^https?:\/\/tauri\.localhost(?:\/|$)/.test(page.url());

async function connectWindow(port) {
  const endpoint = "http://127.0.0.1:" + port;
  await expect.poll(async () => {
    try {
      const response = await fetch(endpoint + "/json/version", { signal: AbortSignal.timeout(1_000) });
      return response.ok;
    } catch {
      return false;
    }
  }, { timeout: 20_000, message: "The test WebView must expose its loopback endpoint." }).toBe(true);
  return chromium.connectOverCDP(endpoint, { timeout: 10_000 });
}

async function checkSharedJournal(firstPage, binary) {
  if (!binary || !isAbsolute(binary) || !process.env.APPDATA) throw new Error("The test Desktop binary or store root is absent.");
  const database = join(process.env.APPDATA, "com.seradotcom.motionwright", "motionwright.sqlite3");
  const invokeProcess = promisify(execFile);
  const storeScript = [
    "import json, pathlib, sqlite3, sys",
    "db = pathlib.Path(sys.argv[1]).resolve(strict=True)",
    "with sqlite3.connect(db.as_uri() + '?mode=ro', uri=True, timeout=10) as conn:",
    "    [(project_id, generation, revision, document)] = conn.execute('SELECT id, generation, revision, document_json FROM projects').fetchall()",
    "    project = json.loads(document)",
    "    assert revision == 1 and project['id'] == project_id and project['generation'] == generation",
    "    scope = dict(project_id=project_id, generation=generation, revision=revision, branch_id=project['active_branch'])",
    "    print(json.dumps(scope))",
  ].join("\n");
  const processOptions = { timeout: 15_000, windowsHide: true, maxBuffer: 16_384 };
  const scope = JSON.parse((await invokeProcess("python", ["-I", "-B", "-c", storeScript, database], processOptions)).stdout);
  const secondProcess = spawn(binary, [], {
    cwd: dirname(binary), windowsHide: true, stdio: "ignore",
    env: { ...process.env, MOTIONWRIGHT_WINDOWS_SECOND_EMBEDDED_WINDOW: "1",
      WEBVIEW2_USER_DATA_FOLDER: join(process.env.RUNNER_TEMP, "studio-webview-secondary") },
  });
  // Register process errors before waiting for its CDP listener.
  const spawnResult = once(secondProcess, "spawn");
  const exited = once(secondProcess, "exit").catch(() => {});
  let secondBrowser;
  try {
    await spawnResult;
    secondBrowser = await connectWindow(19385);
    const studioPages = () => secondBrowser.contexts()
      .flatMap(context => context.pages()).filter(isStudioPage);
    // WebView2 can publish the CDP endpoint before navigating its app target.
    await expect.poll(() => studioPages().length, {
      timeout: 30_000, message: "The second process must navigate to the Studio app.",
    }).toBe(1);
    const [secondPage] = studioPages();
    await secondPage.getByRole("dialog", { name: "Project library", exact: true }).waitFor();
    const admission = (page) => page.evaluate(scope => window.__TAURI_INTERNALS__.invoke(
      "native_production_admission", { request: scope },
    ), scope);
    for (const report of await Promise.all([admission(firstPage), admission(secondPage)])) {
      expect(report).toEqual({ ...scope, blocked: null });
    }
    // Exercise the real Store writer, including its schema epoch and ordering guards.
    await invokeProcess(binary, ["--write-embedded-journal-fixture"], processOptions);
    for (const report of await Promise.all([admission(firstPage), admission(secondPage)])) {
      expect(report).toEqual({ ...scope, blocked: { deliverable_id: null, original_motion_request_id: null } });
    }
    const firstRevision = firstPage.locator(".command-bar .revision-chip");
    await expect(firstRevision).toHaveText("r1");
    console.log("windows-studio-shared-render-journal=PASS");
    await checkVisualConflict(firstPage, secondPage);
  } finally {
    try {
      await secondBrowser?.close();
    } finally {
      if (secondProcess.exitCode === null && secondProcess.signalCode === null) secondProcess.kill();
      await exited;
    }
  }
}

async function checkVisualConflict(firstPage, peerPage) {
  const check = expect.configure({ timeout: 12_000 });
  const system = page => page.getByRole("region", { name: "Visual language", exact: true });
  const field = (page, name) => system(page).getByLabel(name, { exact: true });
  const button = (within, name) => within.getByRole("button", { name, exact: true });
  const revision = page => page.locator(".command-bar .revision-chip");
  const paletteValue = "Palette tokens value 1";
  const localName = "Local visual draft";
  const peerName = "Saved peer visual system";
  const localColor = "#584165";
  const peerColor = "#315744";
  const peerRule = "Preserve editable source layers.";
  async function openVisual(page) {
    await button(page, "Canvas").press("Enter");
    if (!await system(page).isVisible()) await button(page, "Visual system").press("Enter");
    await check(system(page)).toBeVisible();
  }

  const firstCdp = await firstPage.context().newCDPSession(firstPage);
  await firstCdp.send("Emulation.setDeviceMetricsOverride", {
    width: 390, height: 844, deviceScaleFactor: 1, mobile: false,
  });
  try {
    const peerLibrary = peerPage.getByRole("dialog", { name: "Project library", exact: true });
    await peerLibrary.locator(".project-library-open").press("Enter");
    await check(peerLibrary).toBeHidden();
    await openVisual(firstPage);
    await openVisual(peerPage);
    await field(firstPage, "Visual system name").fill(localName);
    await field(firstPage, paletteValue).fill(localColor);
    await field(peerPage, "Visual system name").fill(peerName);
    await field(peerPage, paletteValue).fill(peerColor);
    const ruleCount = await system(peerPage).getByRole("textbox", { name: /^Anti-slop rule / }).count();
    await button(system(peerPage), "Add anti-slop rule").press("Enter");
    await field(peerPage, "Anti-slop rule " + (ruleCount + 1)).fill(peerRule);
    await button(system(peerPage), "Commit visual system").press("Enter");
    await check(revision(peerPage)).toHaveText("r2");

    await button(firstPage, "Open project library").press("Enter");
    const library = firstPage.getByRole("dialog", { name: "Project library", exact: true });
    await library.locator(".project-library-open").press("Enter");
    await check(library).toBeHidden();
    await check(revision(firstPage)).toHaveText("r2");
    await openVisual(firstPage);
    const nameConflict = system(firstPage).getByRole("region", { name: "Visual conflict: Visual language name", exact: true });
    const paletteConflict = system(firstPage).getByRole("region", { name: "Visual conflict: Palette", exact: true });
    await check(nameConflict).toContainText(localName);
    await check(nameConflict).toContainText(peerName);
    await check(paletteConflict).toContainText(peerColor);
    await check(paletteConflict).toContainText(localColor);
    const commit = button(system(firstPage), "Commit visual system");
    await check(commit).toBeDisabled();
    await button(nameConflict, "Use saved Visual language name").press("Enter");
    await check(paletteConflict.getByRole("heading", { name: "Palette", exact: true })).toBeFocused();
    await button(paletteConflict, "Keep my Palette").press("Enter");
    await check(field(firstPage, "Palette tokens name 1")).toBeFocused();
    await check(revision(firstPage)).toHaveText("r2");
    await commit.press("Enter");
    await check(revision(firstPage)).toHaveText("r3");

    await firstPage.reload();
    await check(revision(firstPage)).toHaveText("r3");
    await openVisual(firstPage);
    await check(field(firstPage, "Visual system name")).toHaveValue(peerName);
    await check(field(firstPage, paletteValue)).toHaveValue(localColor);
    await check(field(firstPage, "Anti-slop rule " + (ruleCount + 1))).toHaveValue(peerRule);
    console.log("windows-studio-visual-conflict-review=PASS");
  } finally {
    await firstCdp.detach();
  }
}

async function checkNarrationComparison(page, check) {
  const source = join(process.env.RUNNER_TEMP, "studio-smoke-narration.wav");
  const wavScript = [
    "import struct, sys, wave",
    "with wave.open(sys.argv[1], 'wb') as wav:",
    "    wav.setparams((1, 2, 48000, 0, 'NONE', 'not compressed'))",
    "    wav.writeframes(struct.pack('<hh', 6554, -6554) * (48000 * 4))",
  ].join("\n");
  await promisify(execFile)("python", ["-I", "-B", "-c", wavScript, source], {
    timeout: 15_000, windowsHide: true,
  });
  const button = (within, name) => within.getByRole("button", { name, exact: true });
  const revision = page.locator(".command-bar .revision-chip");
  const audio = page.getByRole("region", { name: "Audio workspace", exact: true });
  const originalText = "The original narration starts here.";
  const currentText = "The reviewed narration starts here.";
  const takeLabel = "Measured narration smoke audio";
  await button(page, "Audio").press("Enter");
  await audio.getByLabel("Voice file absolute path", { exact: true }).fill(source);
  await audio.getByLabel("Voice take label", { exact: true }).fill(takeLabel);
  await button(audio, "Import + measure").press("Enter");
  const take = button(audio, "Activate voice " + takeLabel);
  await check(take).toBeVisible();
  if (await take.getAttribute("aria-pressed") !== "true") await take.press("Enter");
  await check(take).toHaveAttribute("aria-pressed", "true");
  await check(page.locator("#studio-timeline .voice-track")).toContainText(takeLabel);

  await audio.getByLabel("New transcript start", { exact: true }).fill("0.25");
  await audio.getByLabel("New transcript end", { exact: true }).fill("1.75");
  await audio.getByLabel("New transcript text", { exact: true }).fill(originalText);
  await button(audio, "Add manual segment").press("Enter");
  const transcript = audio.locator(".audio-transcript-row");
  const input = transcript.getByRole("textbox", { name: /^Transcript / });
  const start = transcript.getByRole("textbox", { name: /^Start / });
  await check(input).toHaveValue(originalText);
  await check(page.locator("#studio-timeline .transcript-track")).toContainText(originalText);
  const referenceRevision = (await revision.innerText()).trim();
  const review = audio.locator(".audio-narration-source-review");
  await review.locator(":scope > summary").press("Enter");
  await button(review, "Review measured source").press("Enter");
  const sourceSnapshot = review.getByRole("region", { name: "Original narration source snapshot", exact: true });
  await check(sourceSnapshot).toContainText("Saved revision " + referenceRevision);
  await check(sourceSnapshot).toContainText(takeLabel);

  await input.fill(currentText);
  await start.fill("0.5");
  await button(transcript, "Save transcript segment as explicit manual alignment").press("Enter");
  const currentRevision = "r" + (Number(referenceRevision.slice(1)) + 1);
  await check(revision).toHaveText(currentRevision);
  await button(page.locator(".command-bar"), "Timeline").press("Enter");
  await button(page, "Audio").press("Enter");
  const compare = button(review, "Compare newer revision");
  await check(compare).toBeEnabled();
  await compare.press("Enter");
  const impact = review.getByRole("region", { name: "Narration edit impact", exact: true });
  await check(impact.getByRole("heading", { name: "Narration changes", exact: true })).toBeFocused();
  await check(impact.getByRole("listitem")).toHaveCount(1);
  await check(impact.getByText(originalText, { exact: true })).toBeVisible();
  await check(impact.getByText(currentText, { exact: true })).toBeVisible();
  const previousTime = (await audio.locator(".audio-playhead-chip strong").innerText()).trim();
  const openCurrent = button(impact, "Open current transcript");
  await openCurrent.press("Enter");
  await check(input).toBeFocused();
  await check(audio.locator(".audio-playhead-chip strong")).toHaveText("0.50 s");
  await button(transcript, "Back to narration changes").press("Enter");
  await check(openCurrent).toBeFocused();
  await check(audio.locator(".audio-playhead-chip strong")).toHaveText(previousTime);
  await check(revision).toHaveText(currentRevision);

  await page.reload();
  await check(revision).toHaveText(currentRevision);
  await button(page, "Audio").press("Enter");
  await check(input).toHaveValue(currentText);
  await check(start).toHaveValue("0.5");
  console.log("windows-studio-narration-comparison=PASS");

  const clock = page.getByRole("button", { name: "Go to timecode", exact: true });
  await clock.press("Enter");
  const address = page.getByRole("textbox", { name: "Go to timecode", exact: true });
  await address.fill("7.5s");
  await address.press("Enter");
  await check(audio.locator(".audio-playhead-chip strong")).toHaveText("7.50 s");
  const originalMix = audio.getByRole("region", { name: "Original three-bus native PCM audition", exact: true });
  const editMix = button(originalMix, "Edit original source mix");
  const targetsLink = button(originalMix, "Review output audio targets");
  if (await editMix.getAttribute("aria-expanded") === "false") await editMix.press("Enter");
  const profileId = await originalMix.getByLabel("Delivery language / profile", { exact: true }).inputValue();
  await targetsLink.press("Enter");
  const targets = page.getByRole("region", { name: "Delivery audio targets", exact: true });
  await check(targets).toBeFocused();
  await check(page.locator(".delivery-profile-index button[aria-pressed=true]")).toHaveAttribute("data-profile-id", profileId);
  await targets.getByLabel("Integrated loudness target (LUFS)", { exact: true }).fill("-16");
  await button(targets, "Save audio targets").press("Enter");
  const targetsRevision = "r" + (Number(currentRevision.slice(1)) + 1);
  await check(revision).toHaveText(targetsRevision);
  await button(targets, "Back to original mix").press("Enter");
  await check(targetsLink).toBeFocused();
  await check(audio.locator(".audio-playhead-chip strong")).toHaveText("7.50 s");
  await check(originalMix.getByLabel("Saved delivery audio targets", { exact: true })).toContainText("-16 LUFS");
  await page.reload();
  await check(revision).toHaveText(targetsRevision);
  await button(page, "Audio").press("Enter");
  await editMix.press("Enter");
  await check(originalMix.getByLabel("Saved delivery audio targets", { exact: true })).toContainText("-16 LUFS");
  console.log("windows-studio-audio-target-return=PASS");
}

const browser = await connectWindow(19384);
try {
  const pages = browser.contexts().flatMap(context => context.pages());
  const studioPages = pages.filter(isStudioPage);
  expect(studioPages).toHaveLength(1);
  const [page] = studioPages;
  page.setDefaultTimeout(12_000);
  const check = expect.configure({ timeout: 12_000 });
  expect(await page.evaluate(() => typeof window.__TAURI_INTERNALS__?.invoke)).toBe("function");

  const cdp = await page.context().newCDPSession(page);
  const viewport = (width, height) => cdp.send("Emulation.setDeviceMetricsOverride", {
    width, height, deviceScaleFactor: 1, mobile: false,
  });
  const button = (within, name) => within.getByRole("button", { name, exact: true });
  const projectLibrary = page.getByRole("dialog", { name: "Project library", exact: true });
  const revision = page.locator(".command-bar .revision-chip");
  const header = page.locator(".command-bar");

  await button(projectLibrary, "Create editable motion example").press("Enter");
  await check(revision).toHaveText("r0");
  await check(projectLibrary).toBeHidden();

  await viewport(320, 568);
  await button(header, "Open project library").press("Enter");
  const current = projectLibrary.locator(".project-library-item.is-current");
  await check(current.locator(".project-library-cover[data-cover-ready] svg.scene-thumbnail-image")).toBeVisible();
  const resume = button(current, "Continue editing");
  await check(resume).toBeInViewport({ ratio: 1 });
  const librarySearch = projectLibrary.getByRole("searchbox", { name: "Search saved projects", exact: true });
  await librarySearch.focus();
  const provisionalSearch = "unfinished search";
  await cdp.send("Input.imeSetComposition", {
    text: provisionalSearch, selectionStart: provisionalSearch.length, selectionEnd: provisionalSearch.length,
  });
  await check(librarySearch).toHaveValue(provisionalSearch);
  await check(current).toBeVisible();
  await cdp.send("Input.insertText", { text: "Motion study" });
  await check(librarySearch).toHaveValue("Motion study");
  await check(current).toBeVisible();
  await button(projectLibrary, "Clear search").press("Escape");
  await check(librarySearch).toBeFocused();
  await check(librarySearch).toHaveValue("");
  console.log("windows-studio-composed-library-search=PASS");
  await resume.press("Enter");
  await check(projectLibrary).toBeHidden();
  await check(revision).toHaveText("r0");
  console.log("windows-studio-library=PASS");

  await viewport(390, 844);
  const timeline = page.getByRole("region", { name: "Timeline", exact: true });
  const timelineOptions = button(timeline, "View options");
  await timelineOptions.press("Enter");
  await timeline.getByLabel("Timeline zoom", { exact: true }).selectOption("2");
  const hideEmptyTracks = button(timeline, "Hide empty tracks");
  await hideEmptyTracks.press("Enter");
  await check(hideEmptyTracks).toHaveAttribute("aria-pressed", "true");
  await check(timeline.locator(".timeline-music-track")).toHaveCount(0);
  await timelineOptions.press("Enter");
  await button(page, "Storyboard").press("Enter");
  const board = page.getByRole("group", { name: "Scenes in storyboard order" });
  await board.getByRole("button", { name: /Settle/ }).press("Enter");
  await button(page, "Canvas").press("Enter");
  const toolbar = page.locator(".canvas-toolbar");
  const tree = page.getByRole("complementary", { name: "Canvas object tree", exact: true });
  const movingCard = button(tree, "Moving card");
  const playhead = page.getByRole("slider", { name: "Motion playhead", exact: true });
  await movingCard.press("Enter");
  await check(movingCard).toHaveAttribute("aria-pressed", "true");
  await playhead.press("End");
  const pausedAt = await playhead.inputValue();
  expect(Number(pausedAt)).toBeGreaterThan(0);
  await page.reload();
  await check(revision).toHaveText("r0");
  await button(page, "Canvas").press("Enter");
  await check(toolbar).toContainText("Settle");
  await check(movingCard).toHaveAttribute("aria-pressed", "true");
  const previewLayer = page.locator(".canvas-preview-selected bdi");
  await check(previewLayer).toHaveText("Moving card");
  await check(previewLayer).toBeInViewport({ ratio: 1 });
  await check(playhead).toHaveValue(pausedAt);
  console.log("windows-studio-editor-position=PASS");

  await button(header, "Timeline").press("Enter");
  await timelineOptions.press("Enter");
  await check(timeline.getByLabel("Timeline zoom", { exact: true })).toHaveValue("2");
  await check(hideEmptyTracks).toHaveAttribute("aria-pressed", "true");
  await check(timeline.locator(".timeline-music-track")).toHaveCount(0);
  await hideEmptyTracks.press("Enter");
  await check(timeline.locator(".timeline-music-track")).toHaveCount(1);
  await hideEmptyTracks.press("Enter");
  await timelineOptions.press("Enter");
  const savedClock = timeline.getByRole("button", { name: "Go to timecode", exact: true });
  const timelineTracks = timeline.getByRole("group", { name: "Timeline navigation surface" });
  const originalTimelineTime = await savedClock.innerText();
  const foldTimeline = button(timeline, "Hide timeline");
  const showTimeline = button(timeline, "Show timeline");
  await foldTimeline.press("Enter");
  await check(showTimeline).toBeFocused();
  await check(timelineTracks).toBeHidden();
  await check(savedClock).toHaveText(originalTimelineTime);
  await showTimeline.press("Enter");
  await check(foldTimeline).toBeFocused();
  await check(timelineTracks).toBeVisible();
  await check(savedClock).toHaveText(originalTimelineTime);
  await viewport(320, 568);
  const editingActions = button(timeline, "Timeline editing actions");
  const splitFromTimeline = button(timeline, "Split scene");
  await check(editingActions).toBeVisible();
  await check(splitFromTimeline).toBeHidden();
  await editingActions.press("Enter");
  await check(editingActions).toHaveAttribute("aria-expanded", "true");
  await splitFromTimeline.focus();
  await check(splitFromTimeline).toBeInViewport({ ratio: 1 });
  await splitFromTimeline.press("Escape");
  await check(editingActions).toBeFocused();
  await check(editingActions).toHaveAttribute("aria-expanded", "false");
  await check(savedClock).toHaveText(originalTimelineTime);
  const compactProgram = page.getByRole("region", { name: "Program preview", exact: true });
  await button(timeline, "Expand timeline").press("Enter");
  await page.locator(".app-shell").evaluate(shell => { shell.scrollTop = 0; });
  await check(compactProgram.locator(".safe-frame")).toBeInViewport({ ratio: 1 });
  await check(button(compactProgram, "Play design preview")).toBeInViewport({ ratio: 1 });
  await check(compactProgram.getByRole("slider", { name: "Seek in Program", exact: true })).toBeInViewport({ ratio: 1 });
  await check(button(compactProgram, "Full screen Program")).toBeInViewport({ ratio: 1 });
  await check(savedClock).toHaveText(originalTimelineTime);
  await button(timeline, "Compact timeline").press("Enter");
  const programDetails = button(compactProgram, "Program details");
  await programDetails.hover();
  const programHelp = page.locator(".studio-control-tooltip");
  await check(programHelp).toHaveText("Program details");
  await programDetails.press("Enter");
  await check(programDetails).toHaveAttribute("aria-expanded", "true");
  await check(programHelp).toHaveCount(0);
  await programDetails.press("Escape");
  await check(programDetails).toHaveAttribute("aria-expanded", "false");
  await check(programDetails).toBeFocused();
  await viewport(390, 844);
  console.log("windows-studio-timeline-view=PASS");

  const clockBeforeFormat = await savedClock.innerText();
  const previewProfile = await timeline.getByLabel("Editor preview timebase", { exact: true }).inputValue();
  expect(previewProfile).not.toBe("");
  await savedClock.press("Enter");
  await button(timeline, "Edit output frame rate").press("Enter");
  const frameRate = page.getByRole("combobox", { name: "Frame rate", exact: true });
  await check(frameRate).toBeFocused();
  await check(page.locator(".delivery-profile-index button[aria-pressed=true]")).toHaveAttribute("data-profile-id", previewProfile);
  const profilePicker = button(page, "Profiles");
  if (await profilePicker.isVisible()) await profilePicker.press("Enter");
  const profileTools = page.getByRole("complementary", { name: "Output profiles", exact: true });
  const manageProfiles = button(profileTools, "Manage profiles");
  await manageProfiles.press("Enter");
  const createProfile = button(profileTools, "Create profile");
  await check(createProfile).toBeVisible();
  await check(profileTools.getByRole("button", { name: /^Create variant of / })).toBeVisible();
  await createProfile.press("Escape");
  await check(manageProfiles).toBeFocused();
  if (await profilePicker.isVisible()) {
    await manageProfiles.press("Escape");
    await check(profilePicker).toBeFocused();
  }
  const profileName = page.getByRole("textbox", { name: "Profile name", exact: true });
  const savedProfileName = await profileName.inputValue();
  await profileName.fill(savedProfileName + " draft");
  const compareProfile = page.getByRole("link", { name: "Review draft changes", exact: true });
  await compareProfile.press("Enter");
  const comparison = page.getByRole("region", { name: "Profile comparison", exact: true }).locator('[data-variant-basis="saved"]');
  await check(comparison.locator(":scope > summary")).toBeFocused();
  await page.keyboard.press("Tab");
  const backToProfile = button(comparison, "Back to profile changes");
  await check(backToProfile).toBeFocused();
  await backToProfile.press("Enter");
  await check(compareProfile).toBeFocused();
  await profileName.fill(savedProfileName);
  await check(compareProfile).toHaveCount(0);
  await button(page, "Back to timeline").press("Enter");
  await check(savedClock).toBeFocused();
  await check(savedClock).toHaveText(clockBeforeFormat);
  await check(revision).toHaveText("r0");
  console.log("windows-studio-output-format=PASS");

  const program = page.getByRole("region", { name: "Program preview", exact: true });
  await check(program.getByRole("heading", { name: "Program", level: 2, exact: true })).toBeVisible();
  const assistantLauncher = button(page.getByRole("navigation", { name: "Workspace tools", exact: true }), "Agent");
  await assistantLauncher.press("Enter");
  const assistant = page.getByRole("complementary", { name: "Agent", exact: true });
  await check(assistant).toBeFocused();
  await check(program).toBeInViewport();
  const programBounds = await program.boundingBox();
  const assistantBounds = await assistant.boundingBox();
  expect(assistantBounds.y + 1).toBeGreaterThanOrEqual(programBounds.y + programBounds.height);
  const seekEditorialTime = async (time) => {
    await savedClock.press("Enter");
    const field = timeline.getByRole("textbox", { name: "Go to timecode", exact: true });
    await field.fill(time);
    await field.press("Enter");
  };
  await seekEditorialTime("0s");
  const transport = program.getByRole("group", { name: "Editorial playback", exact: true });
  const programClock = program.getByRole("timer", { name: "Program timecode", exact: true });
  await button(transport, "Step forward one frame").press("Enter");
  await check(programClock).toHaveText("00:00:01");
  await check(savedClock).toHaveText("00:00:01");
  await check(timeline.getByRole("group", { name: "Editorial playback", exact: true })).toHaveCount(0);
  const programScrub = program.getByRole("slider", { name: "Seek in Program", exact: true });
  await programScrub.press("ArrowRight");
  await check(savedClock).toHaveText("00:00:02");
  const fullscreenEnabled = await page.evaluate(() => document.fullscreenEnabled);
  console.log("windows-studio-program-fullscreen-enabled=" + fullscreenEnabled);
  if (fullscreenEnabled) {
    const fullScreen = button(program, "Full screen Program");
    await fullScreen.click();
    const exitFullScreen = button(program, "Exit full screen");
    await check(exitFullScreen).toBeFocused();
    const deck = page.locator(":fullscreen");
    await check(deck).toHaveClass("program-fullscreen-surface");
    await check(button(deck, "Play design preview")).toBeVisible();
    const stepForward = button(deck, "Step forward one frame");
    const stepBack = button(deck, "Step back one frame");
    await stepForward.click();
    await check(programClock).toHaveText("00:00:03");
    await stepBack.focus();
    await check(stepBack).toBeFocused();
    await page.keyboard.press("Space");
    await check(programClock).toHaveText("00:00:02");
    await exitFullScreen.click();
    await check(fullScreen).toBeFocused();

    await fullScreen.click();
    const annotationMenu = button(deck, "Frame annotation tools");
    if (await annotationMenu.isVisible()) await annotationMenu.click();
    const commentOnFrame = button(deck, "Comment on frame");
    await commentOnFrame.hover();
    await check(deck.locator(".studio-control-tooltip")).toHaveText("Comment on frame");
    await commentOnFrame.press("Enter");
    const annotationLayer = deck.getByRole("application", { name: "Annotate displayed frame" });
    await check(annotationLayer).toBeFocused();
    await annotationLayer.press("Enter");
    const annotationNote = deck.getByRole("textbox", { name: "Annotation note" });
    await check(annotationNote).toBeFocused();
    await annotationNote.fill("Hold this frame.");
    await button(deck, "Attach to Agent").click();
    await check(deck).toHaveCount(0);
    const editor = assistant.getByRole("textbox", { name: "Editing instruction", exact: true });
    await check(editor).toBeFocused();
    await check(editor).toHaveValue("Hold this frame.");
    await check(savedClock).toHaveText("00:00:02");
    await button(assistant, "Remove reference Comment at 00:00:02").press("Enter");
    await editor.fill("");
  }
  await seekEditorialTime("1.5s");
  const instruction = assistant.getByRole("textbox", { name: "Editing instruction", exact: true });
  const editingScope = assistant.getByRole("combobox", { name: "Editing scope", exact: true });
  const scopeSummary = assistant.locator(".assistant-edit-scope > summary");
  await check(scopeSummary).toContainText("All scene objects");
  await check(editingScope).toBeHidden();
  await scopeSummary.press("Enter");
  await check(editingScope).toHaveValue("selection");
  await editingScope.press("Escape");
  await check(scopeSummary).toBeFocused();
  await check(editingScope).toBeHidden();
  await instruction.fill("Keep the opening card legible.");
  await instruction.press("Enter");
  const prepared = assistant.getByRole("list", { name: "Prepared requests", exact: true }).locator(":scope > li");
  await check(prepared.first()).toContainText("Slide in");
  await check(prepared.first()).toContainText("1.500 s");
  const attachReference = button(assistant, "Attach selection");
  await attachReference.press("Enter");
  const references = assistant.getByRole("list", { name: "Project references", exact: true });
  await check(references).toContainText("Slide in");
  await assistant.getByRole("button", { name: "Remove reference Slide in", exact: true }).press("Enter");
  await check(attachReference).toBeFocused();
  await attachReference.press("Enter");
  const nextInstruction = "Review the final pose.\nKeep the card legible.";
  await instruction.fill(nextInstruction);
  await seekEditorialTime("4.5s");
  await check(instruction).toHaveValue(nextInstruction);
  await check(prepared).toHaveCount(1);
  await check(prepared.first()).toContainText("Slide in");
  await instruction.press("Enter");
  await check(prepared).toHaveCount(2);
  await check(prepared.last()).toContainText("Settle");
  await check(prepared.last().getByRole("list", { name: "Attached project references", exact: true })).toContainText("Slide in");
  await check(references).toHaveCount(0);
  await check(prepared.last()).toContainText("4.500 s");
  const longInstruction = "  First line\n\n" + "  Keep the café sign centered in the final frame.\n".repeat(144) + "  Last line  ";
  expect(Buffer.byteLength(longInstruction, "utf8")).toBeGreaterThan(4000);
  await instruction.focus();
  await instruction.evaluate((field, value) => {
    field.setRangeText(value, 0, field.value.length, "end");
    field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste", data: value }));
  }, longInstruction);
  expect(await instruction.inputValue() === longInstruction).toBe(true);
  await instruction.press("Enter");
  await check(prepared).toHaveCount(3);
  await check(prepared.last().locator("p").first()).toHaveCSS("-webkit-line-clamp", "4");
  await check(instruction).toHaveValue("");
  const conversationHistory = button(assistant, "Conversation history");
  const conversationBrowser = assistant.getByRole("navigation", { name: "Conversations", exact: true });
  await check(conversationHistory).toHaveAttribute("aria-expanded", "false");
  await conversationHistory.press("Enter");
  await check(conversationBrowser).toBeVisible();
  await check(prepared).toHaveCount(0);
  await conversationBrowser.getByRole("button", { name: "Keep the opening card legible.", exact: true }).press("Escape");
  await check(conversationHistory).toBeFocused();
  await check(conversationBrowser).toBeHidden();
  await check(prepared).toHaveCount(3);

  const changeFilesLauncher = button(program, "Change files");
  await changeFilesLauncher.press("Enter");
  const changeFiles = page.getByRole("dialog", { name: "Change files", exact: true });
  await check(changeFiles.getByRole("heading", { name: "Change files", exact: true })).toBeFocused();
  await changeFiles.getByText("Paste change text", { exact: true }).press("Enter");
  const proposal = changeFiles.getByRole("textbox", { name: "Change file contents", exact: true });
  await proposal.fill("{");
  await button(changeFiles, "Review pasted changes").press("Enter");
  await check(proposal).toHaveAttribute("aria-invalid", "true");
  await check(proposal).toBeFocused();
  await check(proposal).toHaveValue("{");
  await proposal.press("Escape");
  await check(changeFiles).toBeHidden();
  await check(changeFilesLauncher).toBeFocused();
  await check(assistant).toBeVisible();
  await viewport(1440, 900);
  const junction = button(page, "Resize Program, Timeline and Agent");
  await check(junction).toBeVisible();
  const height = timeline.getByRole("separator", { name: "Resize timeline", exact: true });
  const initialHeight = Number(await height.getAttribute("aria-valuenow"));
  await junction.press("ArrowUp");
  await check(height).toHaveAttribute("aria-valuenow", String(initialHeight + 16));
  await junction.press("ArrowDown");
  await check(height).toHaveAttribute("aria-valuenow", String(initialHeight));

  const placement = button(assistant, "Agent position");
  const shell = page.locator(".app-shell");
  await placement.press("Enter");
  await button(assistant, "Float Agent").press("Enter");
  await check(shell).toHaveAttribute("data-assistant-placement", "floating");
  await check(placement).toBeFocused();
  const floatedX = (await placement.boundingBox()).x;
  await placement.press("ArrowLeft");
  await check.poll(async () => (await placement.boundingBox()).x).toBeLessThan(floatedX - 8);
  await conversationHistory.press("Enter");
  await check(conversationBrowser).toBeVisible();
  await check(instruction).toBeHidden();
  await conversationHistory.press("Enter");
  await placement.press("Enter");
  await button(assistant, "Dock left").press("Enter");
  await check(shell).toHaveAttribute("data-assistant-placement", "left");
  await check(placement).toBeFocused();
  await viewport(390, 844);
  const initialDraft = "Keep the existing conversation draft.";
  const separateDraft = "This belongs to a new conversation.";
  await instruction.fill(initialDraft);
  await check(assistant).toHaveAttribute("data-conversation-save", "saved");
  await conversationHistory.press("Enter");
  const pinnedTitle = "Keep the opening card legible.";
  await button(assistant, "Pin " + pinnedTitle).press("Enter");
  const pinnedConversation = button(assistant, "Unpin " + pinnedTitle);
  await check(pinnedConversation).toHaveAttribute("aria-pressed", "true");
  await check(pinnedConversation).toBeFocused();
  await conversationHistory.press("Enter");
  await button(assistant, "New conversation").press("Enter");
  await check(instruction).toBeFocused();
  await check(instruction).toHaveValue("");
  await instruction.fill(separateDraft);
  await check(assistant).toHaveAttribute("data-conversation-save", "saved");
  await page.reload();
  await check(revision).toHaveText("r0");
  await assistantLauncher.press("Enter");
  await check(instruction).toHaveValue(separateDraft);
  await conversationHistory.press("Enter");
  await check(pinnedConversation).toHaveAttribute("aria-pressed", "true");
  const recentConversations = assistant.getByRole("list", { name: "Recent conversations", exact: true });
  await button(recentConversations, "Resume recent conversation " + pinnedTitle).press("Enter");
  await check(instruction).toBeFocused();
  await check(instruction).toHaveValue(initialDraft);
  await check(prepared).toHaveCount(3);
  await assistant.press("Escape");
  await check(assistantLauncher).toBeFocused();
  await check(revision).toHaveText("r0");
  console.log("windows-studio-assistant=PASS");

  const portrait = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 80;
    canvas.height = 160;
    const context = canvas.getContext("2d");
    context.fillStyle = "#264779";
    context.fillRect(0, 0, 80, 80);
    context.fillStyle = "#c88542";
    context.fillRect(0, 80, 80, 80);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  const source = join(process.env.RUNNER_TEMP, "studio-smoke-portrait.png");
  await writeFile(source, Buffer.from(portrait, "base64"), { flag: "wx" });
  await button(page, "Media").press("Enter");
  const media = page.getByRole("region", { name: "Media library", exact: true });
  await button(media, "Import asset").press("Enter");
  await media.getByLabel("Local asset path", { exact: true }).fill(source);
  await button(media, "Import").press("Enter");
  await check(revision).toHaveText("r1");
  const importedAsset = media.getByRole("heading", { name: "studio-smoke-portrait.png", exact: true });
  await check(importedAsset).toBeFocused();
  await check(importedAsset).toBeInViewport();
  const mediaTile = media.getByRole("button", { name: /^studio-smoke-portrait\.png / });
  await check(mediaTile.getByText("PNG", { exact: true })).toBeVisible();
  const tileImage = mediaTile.locator("img");
  await check.poll(() => tileImage.evaluate(image => [image.naturalWidth, image.naturalHeight])).toEqual([80, 160]);
  const findAssets = media.getByRole("searchbox", { name: "Find assets", exact: true });
  await findAssets.fill("Absent original");
  await check(media.getByRole("status").filter({ hasText: "No matching assets." })).toBeVisible();
  await button(media, "Clear filters").press("Enter");
  await check(findAssets).toBeFocused();
  await check(findAssets).toHaveValue("");
  await findAssets.fill("studio-smoke");
  await check(timeline).toBeHidden();
  await button(header, "Show timeline").press("Enter");
  const clockBeforeComponents = await savedClock.innerText();
  const browseComponents = button(media, "Browse components");
  await browseComponents.press("Enter");
  await check(page.getByRole("heading", { name: "Components", exact: true })).toBeFocused();
  await button(page, "Back to Media").press("Enter");
  await check(browseComponents).toBeFocused();
  await check(findAssets).toHaveValue("studio-smoke");
  await check(importedAsset).toBeVisible();
  await check(savedClock).toHaveText(clockBeforeComponents);
  await check(timeline.getByLabel("Editor preview timebase", { exact: true })).toHaveValue(previewProfile);
  await check(revision).toHaveText("r1");
  console.log("windows-studio-media-filters=PASS");

  const preview = button(media, "Preview original studio-smoke-portrait.png");
  await preview.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Original imported media", exact: true });
  await check(dialog.getByText("80 × 160 pixels", { exact: true })).toBeVisible();
  await viewport(320, 420);
  await dialog.getByText("Source details", { exact: true }).press("Enter");
  await dialog.getByText("SHA-256", { exact: true }).scrollIntoViewIfNeeded();
  await check.poll(() => dialog.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  const close = button(dialog, "Close preview");
  await check(close).toBeInViewport({ ratio: 1 });
  await close.click();
  await check(dialog).toBeHidden();
  await check(preview).toBeFocused();
  await check(revision).toHaveText("r1");
  console.log("windows-studio-original-media=PASS");

  const dependencies = button(media, "View dependencies");
  await dependencies.press("Enter");
  await check(page.getByRole("heading", { name: "studio-smoke-portrait.png", exact: true })).toBeFocused();
  const integrity = page.getByRole("region", { name: "File integrity", exact: true });
  await page.keyboard.press("Tab");
  const checkFile = button(integrity, "Check this file");
  await check(checkFile).toBeFocused();
  await checkFile.press("Enter");
  await check(integrity.getByRole("status")).toContainText("Local file verified");
  await check(button(integrity, "Check again")).toBeFocused();
  await integrity.locator("summary").press("Enter");
  await check(integrity.locator("code")).toHaveText(createHash("sha256").update(Buffer.from(portrait, "base64")).digest("hex"));
  await button(page, "Back to Media").press("Enter");
  await check(dependencies).toBeFocused();
  await check(revision).toHaveText("r1");
  await viewport(390, 844);
  await assistantLauncher.press("Enter");
  const attachmentTrigger = button(assistant, "Attach references");
  await attachmentTrigger.press("Enter");
  const attachmentPicker = assistant.getByRole("group", { name: "Attach project references", exact: true });
  const mediaSearch = attachmentPicker.getByRole("searchbox", { name: "Find project media", exact: true });
  await check(mediaSearch).toBeFocused();
  await mediaSearch.press("Escape");
  await check(attachmentPicker).toBeHidden();
  await check(attachmentTrigger).toBeFocused();
  const mediaDraft = await instruction.inputValue();
  await instruction.press("Control+Home");
  await page.keyboard.insertText("@");
  await check(mediaSearch).toBeFocused();
  await mediaSearch.fill("studio-smoke");
  await mediaSearch.press("Enter");
  await check(attachmentPicker).toBeHidden();
  await check(instruction).toBeFocused();
  await check(instruction).toHaveValue(mediaDraft);
  await check(assistant.getByRole("list", { name: "Media references", exact: true })).toContainText("studio-smoke-portrait.png");
  await button(assistant, "Remove media reference studio-smoke-portrait.png").press("Enter");
  await check(revision).toHaveText("r1");
  console.log("windows-studio-selected-file-integrity=PASS");

  await button(header, "Timeline").press("Enter");
  const beforeExplorer = await savedClock.innerText();
  const projectRail = page.locator(".project-rail");
  const commands = button(header, "Open command palette");
  const commandSearch = page.getByRole("combobox", { name: "Search editor commands", exact: true });
  const projectHeading = header.getByRole("heading", { level: 1 });
  const projectTitle = await projectHeading.getAttribute("aria-label");
  expect(projectTitle).toBeTruthy();
  await commands.press("Enter");
  await commandSearch.fill(projectTitle);
  const projectMatch = page.getByRole("group", { name: "Projects", exact: true })
    .getByRole("option", { name: projectTitle + " Saved at revision 1", exact: true });
  await check(projectMatch).toHaveAttribute("aria-selected", "true");
  await commandSearch.press("Enter");
  await check(projectHeading).toBeFocused();
  await commands.press("Enter");
  await commandSearch.fill("Find in project");
  await commandSearch.press("Enter");
  const projectSearch = projectRail.getByRole("searchbox", { name: "Find in project", exact: true });
  await check(projectSearch).toBeFocused();
  await projectSearch.fill("studio-smoke-portrait");
  const portraitRow = button(projectRail, "Open studio-smoke-portrait.png in Media");
  await portraitRow.press("Enter");
  await check(importedAsset).toBeFocused();
  await check(importedAsset).toBeInViewport({ ratio: 1 });
  await button(media, "Back to project explorer").press("Enter");
  await check(portraitRow).toBeFocused();
  await check(portraitRow).toBeInViewport({ ratio: 1 });
  await check(projectSearch).toHaveValue("studio-smoke-portrait");
  await check(savedClock).toHaveText(beforeExplorer);
  await check(revision).toHaveText("r1");
  await projectSearch.press("Escape");
  await button(projectRail, "Collapse project rail").press("Enter");
  await commands.press("Enter");
  await commandSearch.fill("Open appearance settings");
  await commandSearch.press("Enter");
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await check(settings.getByRole("group", { name: "Appearance", exact: true }).getByRole("radio", { checked: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await check(settings).toHaveCount(0);
  await check(commands).toBeFocused();
  await button(header, "Options").press("Enter");
  await button(header, "Settings").press("Enter");
  const settingsSearch = settings.getByRole("searchbox", { name: "Search settings", exact: true });
  await check(settingsSearch).toBeFocused();
  await settingsSearch.fill("backups");
  await settingsSearch.press("Enter");
  await check(settings.getByRole("heading", { name: "Storage", exact: true })).toBeFocused();
  await button(settings, "Open project library").press("Enter");
  await check(projectLibrary.getByRole("heading", { name: "Project library", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await check(projectLibrary).toBeHidden();
  await check(button(header, "Options")).toBeFocused();
  await button(header, "Options").press("Enter");
  await button(header, "Settings").press("Enter");
  await settingsSearch.fill("permissions");
  await settingsSearch.press("Enter");
  await check(settings.getByRole("heading", { name: "Permissions", exact: true })).toBeFocused();
  await button(settings, "Check access").press("Enter");
  await check(settings.getByRole("status")).toHaveText(
    /Workflow reads are available for this session|Semwright workflow access is unavailable/);
  await check(button(settings, "Check access")).toBeFocused();
  await check(settings).toBeVisible();
  await settingsSearch.fill("runtime");
  await settingsSearch.press("Enter");
  await check(settings.getByRole("heading", { name: "Connections", exact: true })).toBeFocused();
  await button(settings, "Check runtime").press("Enter");
  await check(settings.getByRole("status")).toHaveText(
    /Semwright CLI is compatible|version of the Semwright CLI is incompatible|no configured Semwright connection|could not validate this connection|belongs to a different project resource|could not reach the Semwright runtime|could not confirm CLI compatibility/,
  );
  await check(button(settings, "Check runtime")).toBeFocused();
  await settingsSearch.fill("panel position");
  await settingsSearch.press("Enter");
  await check(settings.getByRole("heading", { name: "Agent", exact: true })).toBeFocused();
  await check(settings.getByRole("group", { name: "Panel position", exact: true })).toBeVisible();
  await page.mouse.click(3, 3);
  await check(settings).toBeHidden();
  await check(button(header, "Options")).toBeFocused();
  await check(savedClock).toHaveText(beforeExplorer);
  await check(revision).toHaveText("r1");
  console.log("windows-studio-explorer-file=PASS");

  const rail = page.getByRole("separator", { name: "Resize project rail", exact: true });
  await viewport(1440, 900);
  await check(rail).toHaveAttribute("aria-valuenow", "216");
  await rail.press("End");
  await check(rail).toHaveAttribute("aria-valuenow", "390");
  await check.poll(async () => (await page.locator(".project-rail").boundingBox())?.width).toBe(390);
  await viewport(1180, 720);
  await check(rail).toHaveCount(0);
  await check(button(projectRail, "Collapse project rail")).toBeFocused();
  await viewport(1440, 900);
  await rail.focus();
  await viewport(390, 844);
  await check(button(projectRail, "Open project rail")).toBeFocused();
  await button(projectRail, "Open project rail").press("Enter");
  await check(button(projectRail, "Collapse project rail")).toBeFocused();
  await button(projectRail, "Collapse project rail").press("Enter");
  await check(button(projectRail, "Open project rail")).toBeFocused();
  await viewport(1440, 900);
  await check(rail).toHaveAttribute("aria-valuenow", "390");
  await rail.press("Enter");
  await check(rail).toHaveAttribute("aria-valuenow", "216");
  await check(revision).toHaveText("r1");
  console.log("windows-studio-project-rail=PASS");

  await seekEditorialTime("2.5s");
  const productionTime = await savedClock.innerText();
  await button(page, "Production").press("Enter");
  const production = page.getByRole("region", { name: "Creative production workstation", exact: true });
  await check(production.getByRole("heading", { name: "Components", exact: true })).toBeVisible();
  await check(savedClock).toHaveText(productionTime);
  const tools = production.getByRole("navigation", { name: "Production tools", exact: true });
  await button(tools, "Sources").press("Enter");
  await button(tools, "Capture sources").press("Enter");
  const captureDraft = production.getByLabel("First-party capture claim", { exact: true });
  await captureDraft.fill("Capture review draft");
  await button(tools, "Plan").press("Enter");
  await check(button(tools, "Production plan")).toHaveAttribute("aria-current", "page");
  await button(tools, "Sources").press("Enter");
  await check(button(tools, "Capture sources")).toHaveAttribute("aria-current", "page");
  await check(captureDraft).toHaveValue("Capture review draft");
  await viewport(390, 844);
  const selectedTool = production.getByRole("combobox", { name: "Production tool", exact: true });
  await check(selectedTool).toHaveValue("captures");
  await selectedTool.selectOption({ label: "Production plan" });
  await check(selectedTool).toHaveValue("plan");
  await selectedTool.selectOption({ label: "Capture sources" });
  await check(production.getByRole("heading", { name: "First-party capture provenance", exact: true })).toBeVisible();
  await check(selectedTool).toHaveValue("captures");
  await check(captureDraft).toHaveValue("Capture review draft");
  await check(savedClock).toHaveText(productionTime);
  const returnOrigin = button(production, "Open Media to import files");
  await returnOrigin.press("Enter");
  await button(page, "Back to Capture sources").press("Enter");
  await check(returnOrigin).toBeFocused();
  await check(selectedTool).toHaveValue("captures");
  await check(captureDraft).toHaveValue("Capture review draft");
  await check(savedClock).toHaveText(productionTime);
  await button(page, "Review").press("Enter");
  await check(page.getByRole("region", { name: "New review", exact: true })).toBeVisible();
  await button(page, "Production").press("Enter");
  await check(production.getByRole("heading", { name: "First-party capture provenance", exact: true })).toBeFocused();
  await check(captureDraft).toHaveValue("Capture review draft");
  await check(selectedTool).toHaveValue("captures");
  await check(savedClock).toHaveText(productionTime);
  await check(revision).toHaveText("r1");
  console.log("windows-studio-production-areas=PASS");

  await button(page, "Deliver").press("Enter");
  const prepare = page.getByRole("link", { name: "Prepare render", exact: true });
  const outputChecks = page.getByRole("group", { name: "Output profile checks", exact: true });
  const render = page.getByRole("region", { name: "Native Motion Canvas production", exact: true });
  const preflight = button(render, "Check Film projection");
  await check(prepare).toBeVisible();
  await prepare.focus();
  await page.keyboard.press("Tab");
  await check(page.getByRole("region", { name: "Export summary", exact: true }).getByRole("link", { name: "Scenes", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await check(outputChecks.getByRole("button", { name: /^Caption check/ })).toBeFocused();
  await page.keyboard.press("Tab");
  await check(outputChecks.getByRole("button", { name: /^Audio targets/ })).toBeFocused();
  const renderDestination = await preflight.isEnabled() ? preflight : render;
  await prepare.press("Enter");
  await check(renderDestination).toBeFocused();
  await check(renderDestination).toBeInViewport();
  await check(revision).toHaveText("r1");
  console.log("windows-studio-prepare-render=PASS");

  await viewport(320, 420);
  await checkSharedJournal(page, process.argv[2]);
  await viewport(390, 844);
  await checkNarrationComparison(page, check);

  await button(page, "Deliver").press("Enter");
  const dissolve = page.getByRole("region", { name: "Scene dissolve intent", exact: true });
  const boundary = dissolve.getByRole("combobox", { name: "Dissolve boundary", exact: true });
  const nextBoundary = await boundary.locator("option").nth(1).getAttribute("value");
  expect(nextBoundary).toBeTruthy();
  await boundary.selectOption(nextBoundary);
  const frames = dissolve.getByRole("textbox", { name: "Dissolve frames", exact: true });
  await frames.fill("08");
  const dissolveRevision = await revision.innerText();
  await prepare.press("Enter");
  const reviewDissolve = button(render, "Review scene dissolve");
  await check(reviewDissolve).toBeFocused();
  await check(render.getByText("Save or resolve the scene dissolve before checking Film.", { exact: true })).toBeInViewport();
  await check(preflight).toBeDisabled();
  await reviewDissolve.press("Enter");
  await check(frames).toBeFocused();
  await check(frames).toHaveValue("08");
  await button(dissolve, "Back to Render").press("Enter");
  await check(reviewDissolve).toBeFocused();
  await check(revision).toHaveText(dissolveRevision);
  console.log("windows-studio-dissolve-review=PASS");

  await viewport(320, 568);
  await button(header, "Timeline").press("Enter");
  const readRevision = async () => Number((await revision.innerText()).slice(1));
  const beforeSavedPages = await readRevision();
  const palette = page.getByRole("dialog", { name: "Command palette", exact: true });
  await commands.press("Enter");
  await check(commandSearch).toBeFocused();
  await page.keyboard.press("Tab");
  const shortcuts = button(palette, "Keyboard shortcuts");
  await check(shortcuts).toBeFocused();
  await shortcuts.press("Enter");
  const shortcutGuide = palette.getByRole("region", { name: "Keyboard shortcut reference", exact: true });
  await check(shortcutGuide).toBeFocused();
  await button(palette, "Back to commands").press("Enter");
  await check(commandSearch).toBeFocused();
  await commandSearch.fill("Add scene");
  await commandSearch.press("Enter");
  const sceneName = page.getByRole("textbox", { name: "New scene name", exact: true });
  await check(sceneName).toBeFocused();
  await sceneName.fill("Saved hierarchy");
  await button(projectRail, "Add").press("Enter");
  await check(revision).toHaveText("r" + (beforeSavedPages + 1));

  await commands.press("Enter");
  await commandSearch.fill("Change files");
  const disabledCommand = palette.getByRole("option", { name: /^Change files/ });
  await check(disabledCommand).toBeDisabled();
  await check(disabledCommand).toContainText("Select a scene with objects to open change files");
  await check(commandSearch).not.toHaveAttribute("aria-activedescendant", /.+/);
  await commandSearch.press("Enter");
  await check(commandSearch).toBeFocused();
  await commandSearch.press("Escape");
  await check(commands).toBeFocused();
  await check(revision).toHaveText("r" + (beforeSavedPages + 1));
  console.log("windows-studio-command-palette-keyboard=PASS");

  await viewport(390, 844);
  await button(page, "Canvas").press("Enter");
  await button(tree, "group").press("Enter");
  await check(revision).toHaveText("r" + (beforeSavedPages + 2));
  const parent = button(tree, "Group 1");
  await check(parent).toHaveAttribute("aria-pressed", "true");
  const parentId = await parent.getAttribute("data-node-id");
  expect(parentId).toBeTruthy();
  await button(tree, "rectangle").press("Enter");
  const hierarchyRevision = "r" + (beforeSavedPages + 3);
  await check(revision).toHaveText(hierarchyRevision);
  await check(button(tree, "Rectangle 1")).toHaveAttribute("data-parent-id", parentId);

  await button(header, "Options").press("Enter");
  await button(header, "Saved pages").press("Enter");
  const savedPages = page.getByRole("region", { name: "Saved project pages", exact: true });
  await check(savedPages.getByText("Revision " + hierarchyRevision.slice(1), { exact: true })).toBeVisible();
  const savedScene = button(savedPages, "View nodes of Saved hierarchy");
  const savedNodeHeading = savedPages.getByRole("heading", { name: "Nodes 1–2 of 2", exact: true });
  await savedScene.press("Enter");
  await check(savedNodeHeading).toBeFocused();
  const savedChild = savedPages.getByRole("listitem").filter({
    has: page.getByText("Rectangle 1", { exact: true }),
  });
  await check(savedChild.getByText("Group 1", { exact: true })).toBeVisible();
  const identifier = savedChild.getByText(parentId, { exact: true });
  await check(identifier).toBeHidden();
  await page.keyboard.press("Tab");
  const returnToScene = button(savedPages, "Back to selected scene");
  await check(returnToScene).toBeFocused();
  await returnToScene.press("Enter");
  await check(savedScene).toBeFocused();
  await savedScene.press("Enter");
  await check(savedNodeHeading).toBeFocused();
  await savedChild.locator("summary").filter({ hasText: "Technical identifiers" }).press("Enter");
  await check(identifier).toBeVisible();
  const openSavedScene = button(savedPages, "Open scene in editor");
  await check(openSavedScene).toBeEnabled();
  await openSavedScene.press("Enter");
  await check(page.getByRole("region", { name: "Program preview", exact: true })).toBeFocused();
  await check(projectRail.locator(".tree-row.selected")).toContainText("Saved hierarchy");
  await check(revision).toHaveText(hierarchyRevision);
  console.log("windows-studio-saved-pages-references=PASS");

  const orderedScene = button(projectRail, "Saved hierarchy");
  const orderRevision = await readRevision();
  const orderBefore = await projectRail.locator("[data-project-scene-id]").evaluateAll(rows => rows.map(row => row.dataset.projectSceneId));
  const orderedId = await orderedScene.getAttribute("data-project-scene-id");
  expect(orderBefore.at(-1)).toBe(orderedId);
  await orderedScene.press("ArrowUp");
  const reordered = [...orderBefore.slice(0, -2), orderedId, orderBefore.at(-2)];
  await check.poll(() => projectRail.locator("[data-project-scene-id]").evaluateAll(rows => rows.map(row => row.dataset.projectSceneId)))
    .toEqual(reordered);
  await check(revision).toHaveText("r" + orderRevision);
  await page.reload();
  await check(revision).toHaveText("r" + orderRevision);
  if (await button(projectRail, "Open project rail").isVisible()) await button(projectRail, "Open project rail").press("Enter");
  await check.poll(() => projectRail.locator("[data-project-scene-id]").evaluateAll(rows => rows.map(row => row.dataset.projectSceneId)))
    .toEqual(reordered);
  await orderedScene.press("Enter");
  const sceneOrder = projectRail.getByRole("group", { name: "Scene order draft" });
  const previewOrder = button(sceneOrder, "Preview draft in Timeline");
  const savedBeforePreview = await savedClock.innerText();
  await previewOrder.press("Enter");
  const draftTimeline = page.getByRole("region", { name: "Draft timeline", exact: true });
  await check(draftTimeline.getByRole("heading", { name: "Draft timeline", exact: true })).toBeFocused();
  await check(revision).toHaveText("r" + orderRevision);
  await button(draftTimeline, "Show saved cut").press("Enter");
  await check(previewOrder).toBeFocused();
  await check(savedClock).toHaveText(savedBeforePreview);
  await button(sceneOrder, "Save order").press("Enter");
  await check(revision).toHaveText("r" + (orderRevision + 1));
  await check(orderedScene).toBeFocused();
  const priorProject = await header.getByRole("heading", { level: 1 }).getAttribute("aria-label");
  expect(priorProject).toBeTruthy();
  const priorRevision = await revision.innerText();
  await button(header, "Options").press("Enter");
  await button(header, "Saved pages").press("Enter");
  await check(savedPages.getByText("Revision " + (orderRevision + 1), { exact: true })).toBeVisible();
  await check(button(savedPages, "View nodes of Saved hierarchy")).toBeVisible();
  console.log("windows-studio-scene-order=PASS");

  await button(page, "Open project library").press("Enter");
  const briefTitle = "Opening brief";
  const briefObjective = "Show the assembly in one take.\nKeep the workbench visible.";
  const briefAudience = "New operators";
  await projectLibrary.getByLabel("Project title", { exact: true }).fill(briefTitle);
  await button(projectLibrary, "Start with a brief").press("Enter");
  await projectLibrary.getByLabel("Objective", { exact: true }).fill(briefObjective);
  await projectLibrary.getByLabel("Audience", { exact: true }).fill(briefAudience);
  await button(projectLibrary, "Create project").press("Enter");
  await check(projectLibrary).toBeHidden();
  const briefHeading = page.getByRole("heading", { name: "Project brief", exact: true });
  await check(briefHeading).toBeFocused();
  await check(revision).toHaveText("r0");
  const objectiveInput = page.getByLabel("Production objective", { exact: true });
  await check(objectiveInput).toHaveValue(briefObjective);
  await check(page.getByLabel("Audience", { exact: true })).toHaveValue(briefAudience);
  await page.reload();
  await check(revision).toHaveText("r0");
  await button(page, "Brief").press("Enter");
  await check(objectiveInput).toHaveValue(briefObjective);
  await check(page.getByLabel("Audience", { exact: true })).toHaveValue(briefAudience);

  await button(page, "Deliver").press("Enter");
  await page.getByRole("link", { name: "Prepare render", exact: true }).press("Enter");
  const firstRenderSection = page.getByRole("region", { name: "Native Motion Canvas production", exact: true });
  const firstScene = button(firstRenderSection, "Add a scene");
  await check(firstScene).toBeFocused();
  await check(button(firstRenderSection, "Check Film projection")).toHaveCount(0);
  await firstScene.press("Enter");
  const firstSceneName = page.getByLabel("New scene name", { exact: true });
  await check(firstSceneName).toBeFocused();
  await firstSceneName.fill("Opening shot");
  await button(page.locator(".add-scene-form"), "Add").press("Enter");
  await check(revision).toHaveText("r1");
  const firstRenderHeading = firstRenderSection.getByRole("heading", { name: "Render the cut", exact: true });
  await check(firstRenderHeading).toBeFocused();
  await button(firstRenderSection, "Open in Canvas").press("Enter");
  const firstCanvas = page.locator(".canvas-workspace");
  const firstText = button(firstCanvas, "Add text");
  await check(firstCanvas.locator(".canvas-toolbar")).toBeFocused();
  await firstText.press("Enter");
  await check(revision).toHaveText("r2");
  await check(firstCanvas.locator(".canvas-object.selected")).toHaveCount(1);
  await button(firstCanvas, "Back to Render").press("Enter");
  await check(firstRenderHeading).toBeFocused();
  console.log("windows-studio-create-with-brief=PASS");

  await viewport(390, 844);
  await button(page, "Narrative").press("Enter");
  await assistantLauncher.press("Enter");
  await check(assistantLauncher).toHaveAttribute("aria-current", "page");
  await check(page.locator(".center-stack")).toBeHidden();
  await conversationHistory.press("Enter");
  await button(assistant, "Conversations for " + priorProject).press("Enter");
  const savedConversation = "Keep the opening card legible.";
  await button(assistant, savedConversation).press("Enter");
  await check(assistant.getByRole("heading", { name: savedConversation, exact: true })).toBeFocused();
  await check(assistant.getByLabel("Saved requests", { exact: true })).toContainText(savedConversation);
  await check(header.getByRole("heading", { name: briefTitle, exact: true, level: 1 })).toBeVisible();
  await check(revision).toHaveText("r2");
  await button(assistant, "Open project and resume").press("Enter");
  await check(header.getByRole("heading", { name: priorProject, exact: true, level: 1 })).toBeVisible();
  await check(revision).toHaveText(priorRevision);
  await check(instruction).toHaveValue(initialDraft);
  await check(instruction).toBeFocused();
  await instruction.press("Escape");
  await button(page, "Open project library").press("Enter");
  await button(projectLibrary, "Open Agent for " + priorProject).press("Enter");
  await check(projectLibrary).toBeHidden();
  await check(assistant).toBeFocused();
  await check(instruction).toHaveValue(initialDraft);

  const settingsLauncher = button(page, "Open settings");
  await settingsLauncher.press("Enter");
  const agentSettings = page.getByRole("dialog", { name: "Settings", exact: true });
  await button(agentSettings, "Agent").press("Enter");
  const settingsAgentLauncher = button(agentSettings, "Open Agent");
  await settingsAgentLauncher.press("Enter");
  await check(agentSettings.getByRole("complementary", { name: "Agent", exact: true })).toBeFocused();
  await check(instruction).toHaveValue(initialDraft);
  await instruction.press("Escape");
  await check(settingsAgentLauncher).toBeFocused();
  await settingsAgentLauncher.press("Escape");
  await check(settingsLauncher).toBeFocused();
  await check(instruction).toHaveValue(initialDraft);
  await check(revision).toHaveText(priorRevision);
  console.log("windows-studio-agent-project-history=PASS");
} finally {
  await browser.close();
}
