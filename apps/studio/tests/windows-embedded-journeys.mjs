import { chromium, expect } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

if (process.platform !== "win32" || process.env.GITHUB_ACTIONS !== "true" || !process.env.RUNNER_TEMP) {
  throw new Error("The embedded Studio walkthrough requires the Windows Actions runner.");
}

const endpoint = "http://127.0.0.1:19384";
await expect.poll(async () => {
  try {
    const response = await fetch(endpoint + "/json/version", { signal: AbortSignal.timeout(1_000) });
    return response.ok;
  } catch {
    return false;
  }
}, { timeout: 20_000, message: "The test WebView must expose its loopback endpoint." }).toBe(true);
const browser = await chromium.connectOverCDP(endpoint, { timeout: 10_000 });
try {
  const pages = browser.contexts().flatMap(context => context.pages());
  const studioPages = pages.filter(page => /^https?:\/\/tauri\.localhost(?:\/|$)/.test(page.url()));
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
  await resume.press("Enter");
  await check(projectLibrary).toBeHidden();
  await check(revision).toHaveText("r0");
  console.log("windows-studio-library=PASS");

  await viewport(390, 844);
  await button(header, "Timeline").press("Enter");
  const program = page.getByRole("region", { name: "Program preview", exact: true });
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
} finally {
  await browser.close();
}
