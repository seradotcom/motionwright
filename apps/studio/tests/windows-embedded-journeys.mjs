import { chromium, expect } from "@playwright/test";
import { execFile, spawn } from "node:child_process";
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
  } finally {
    try {
      await secondBrowser?.close();
    } finally {
      if (secondProcess.exitCode === null && secondProcess.signalCode === null) secondProcess.kill();
      await exited;
    }
  }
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
  await timelineOptions.press("Enter");
  console.log("windows-studio-timeline-view=PASS");

  const program = page.getByRole("region", { name: "Program preview", exact: true });
  await check(program.getByRole("heading", { name: "Program", level: 2, exact: true })).toBeVisible();
  const assistantLauncher = button(program, "Assistant for Program");
  await assistantLauncher.press("Enter");
  const assistant = page.getByRole("complementary", { name: "Assistant", exact: true });
  await check(assistant).toBeFocused();
  await check(program).toBeInViewport();
  const programBounds = await program.boundingBox();
  const assistantBounds = await assistant.boundingBox();
  expect(assistantBounds.y + 1).toBeGreaterThanOrEqual(programBounds.y + programBounds.height);
  await button(assistant, "Go to proposal JSON").press("Enter");
  const proposal = assistant.getByRole("textbox", { name: "Proposal JSON", exact: true });
  await check(proposal).toBeFocused();
  await proposal.fill("{");
  await button(assistant, "Review proposal").press("Enter");
  await check(proposal).toHaveAttribute("aria-invalid", "true");
  await check(proposal).toBeFocused();
  await check(proposal).toHaveValue("{");
  await proposal.press("Escape");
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
  const findAssets = media.getByRole("searchbox", { name: "Find assets", exact: true });
  await findAssets.fill("Absent original");
  await check(media.getByRole("status").filter({ hasText: "No matching assets." })).toBeVisible();
  await button(media, "Clear filters").press("Enter");
  await check(findAssets).toBeFocused();
  await check(findAssets).toHaveValue("");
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
  await checkSharedJournal(page, process.argv[2]);
} finally {
  await browser.close();
}
