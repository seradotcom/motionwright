import { expect, test } from "./support/selectedSyntheticProject";
import { fixtureBootstrap } from "../src/fixture";

test("Dependencies shows bounded integrity results and keeps saved references distinct", async ({ page }, info) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  // More than one bounded 8-asset page.
  for (let i = 0; i < 7; i++) {
    boot.project.assets.push({
      id: "019d0000-0000-7000-8000-" + (i + 100).toString().padStart(12, "0"),
      name: "imported-extra-" + i + ".png",
      media_type: "image/png",
      content_sha256: i < 2 ? null : (i + 1).toString(16).repeat(64),
      source_revision: "fixture",
    });
  }
  boot.project.audio.voice_tracks.push({
    id: "019d0000-0000-7000-8000-000000000987",
    asset_id: boot.project.assets[0].id,
    label: "Recorded narrator",
    sample_rate_hz: 48000,
    channels: 2,
    measured_duration: { num: "1", den: "1" },
    source_sha256: boot.project.assets[0].content_sha256!,
    loudness_lufs: null,
    true_peak_dbfs: null,
  });
  const illustration = boot.project.assets[1].id;
  const scene = boot.project.scenes[1];
  boot.project.brief.claims.push({
    id: "019d0000-0000-7000-8000-000000000988",
    text: "The illustration depicts a semantic tree.",
    source: { kind: "asset", asset_id: illustration },
    context: "Source illustration",
    source_revision: null,
  });
  boot.project.production_design = {
    ...boot.project.production_design,
    heroes: [],
    capsules: [],
    plan: {
      objective: "Explain semantic controls",
      audience: "Editors",
      concept: "Compare interface structure with a screenshot",
      reference_constraints: [],
      exclusions: [],
      shots: [{
        scene_id: scene.id, purpose: "Show the semantic tree", claim_ids: [],
        asset_ids: [illustration, boot.project.assets[3].id], evidence_kind: "graphic_study",
      }],
      clock: { kind: "timeline" },
      approval: null,
    },
  };
  const readerError = "The local integrity reader closed before returning the file.";
  let finishRead: (() => void) | undefined;
  await page.exposeFunction("__FINISH_FILE_CHECK__", () => new Promise<void>(resolve => {
    finishRead = resolve;
  }));
  await page.addInitScript(({ initial, readerError }) => {
    const app = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
      __ASSET_INSPECTIONS__: Array<Record<string, unknown>>;
      __FINISH_FILE_CHECK__: () => Promise<void>;
    };
    let project = structuredClone(initial.project);
    let titleEditSubject: string | null = null;
    app.__ASSET_INSPECTIONS__ = [];
    app.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
        return window.__SYNTHETIC_PROJECT_READ__(command, args, { ...initial, project: structuredClone(project) });
      }
      if (command === "asset_preview_open") {
        const request = args?.request as { asset_id: string };
        if (![project.assets[5].id, project.assets[9].id].includes(request.asset_id)) throw new Error("Unexpected preview asset");
        throw new Error("The original imported media is unavailable at this saved project revision.");
      }
      if (command === "asset_integrity_page") {
        const request = args?.request as {
          project_id: string; generation: string; revision: number;
          offset: number | null; limit: number;
        };
        app.__ASSET_INSPECTIONS__.push(request as unknown as Record<string, unknown>);
        if (request.project_id !== project.id
          || request.generation !== project.generation
          || request.revision !== project.revision) {
          throw new Error("Project revision changed during asset verification");
        }
        const offset = request.offset ?? 0;
        if (offset === 9 && request.limit === 1) {
          const checkCount = app.__ASSET_INSPECTIONS__.filter(item => item.offset === 9 && item.limit === 1).length;
          if (checkCount === 1) throw new Error(readerError);
          await app.__FINISH_FILE_CHECK__();
        }
        const end = Math.min(project.assets.length, offset + request.limit);
        return {
          project_id: request.project_id,
          generation: request.generation,
          revision: request.revision,
          total_assets: project.assets.length,
          items: project.assets.slice(offset, end).map((asset, i) => ({
            asset_id: asset.id,
            status: !asset.content_sha256 ? "not_content_addressed"
              : offset + i === 1 ? "corrupt"
              : offset + i === 2 ? "missing"
                : "verified",
            size_bytes: 2048,
          })),
          checked_bytes: (end - offset) * 2048,
          next: end < project.assets.length ? end : null,
          complete: end === project.assets.length,
        };
      }
      if (command === "issue_effect_grant") {
        const request = args?.request as { effect: string; project_id: string; generation: string; revision: number; subject: string };
        if (request.effect !== "project_edit" || request.project_id !== project.id
            || request.generation !== project.generation || request.revision !== project.revision || !request.subject) {
          throw new Error("Unexpected fixture grant request");
        }
        titleEditSubject = request.subject;
        return { token: "fixture-title-edit" };
      }
      if (command === "apply_change") {
        const request = args?.request as {
          request_id: string; effect_grant: string; revision: number; change: { type: string; title: string };
        };
        if (request.request_id !== titleEditSubject || request.effect_grant !== "fixture-title-edit" || request.revision !== project.revision) {
          throw new Error("Unexpected fixture title edit");
        }
        titleEditSubject = null;
        if (request.change.type !== "rename_project") {
          throw new Error("Unsupported synthetic creative change: " + request.change.type);
        }
        project = { ...project, title: request.change.title, revision: project.revision + 1 };
        return structuredClone(project);
      }
      throw new Error("Unexpected synthetic operation: " + command);
    } };
  }, { initial: boot, readerError });

  await page.goto("/");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Media", exact: true }).click();
  const media = page.getByRole("region", { name: "Media library" });
  const mediaSearch = media.getByRole("searchbox", { name: "Find assets" });
  const assetType = media.getByRole("combobox", { name: "Asset type" });
  const inspectDependency = media.getByRole("button", { name: "Inspect saved dependency" });
  await mediaSearch.fill("semwright-mark");
  await expect(media.getByText("Preview unavailable for this file type.")).toBeVisible();
  await expect(inspectDependency).toHaveCount(0);
  await mediaSearch.fill("imported-extra");
  await assetType.selectOption("Image");
  const linked = media.getByRole("button", { name: /imported-extra-0\.png/ });
  await linked.press("Enter");
  await expect(media.getByText("Original file unavailable.")).toBeVisible();
  await expect(inspectDependency).toBeVisible();
  await inspectDependency.press("Enter");
  const savedAsset = page.getByRole("heading", { name: "imported-extra-0.png", exact: true });
  const focusedAudit = page.getByRole("region", { name: "File integrity", exact: true });
  const savedReferences = page.getByRole("region", { name: "Saved references", exact: true });
  await expect(savedAsset).toBeFocused();
  await expect(focusedAudit.getByRole("status")).toContainText("Not checked");
  await expect(savedAsset).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("media-saved-dependency-390.png") });
  await page.keyboard.press("Tab");
  await expect(focusedAudit.getByRole("button", { name: "Check this file", exact: true })).toBeFocused();
  const linkedScene = savedReferences.getByRole("button", { name: "Open scene " + scene.name });
  await linkedScene.press("Enter");
  const linkedProgram = page.getByRole("region", { name: "Program preview", exact: true });
  await expect(linkedProgram).toBeFocused();
  await expect(linkedProgram.locator(".timecode")).toHaveText("00:07:00");
  await linkedProgram.getByRole("button", { name: "Back to dependencies", exact: true }).press("Enter");
  await expect(linkedScene).toBeFocused();
  await page.getByRole("button", { name: "Back to Media", exact: true }).press("Enter");
  await expect(inspectDependency).toBeFocused();
  await expect(mediaSearch).toHaveValue("imported-extra");
  await expect(assetType).toHaveValue("Image");
  await expect(linked).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".timeline-header .timecode")).toHaveText("00:00:00");

  await media.getByRole("button", { name: /imported-extra-1\.png/ }).press("Enter");
  await inspectDependency.press("Enter");
  await expect(page.getByRole("heading", { name: "imported-extra-1.png", exact: true })).toBeFocused();
  await expect(savedReferences).toContainText("No saved references");
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + boot.project.revision);

  await page.getByRole("button", { name: "Back to Media", exact: true }).press("Enter");
  await media.getByRole("button", { name: /imported-extra-2\.png/ }).press("Enter");
  const preview = media.getByRole("button", { name: /^Preview original imported-extra-2\.png/ });
  await preview.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Original imported media" });
  await expect(dialog.getByRole("alert")).toContainText("original imported media is unavailable");
  await dialog.getByRole("button", { name: "Inspect saved dependency" }).press("Enter");
  const unavailable = page.getByRole("heading", { name: "imported-extra-2.png", exact: true });
  await expect(unavailable).toBeFocused();
  await expect(focusedAudit.getByRole("status")).toContainText("Not checked");
  await page.getByRole("button", { name: "Back to Media", exact: true }).press("Enter");
  await expect(preview).toBeFocused();
  await expect(dialog).toHaveCount(0);

  const lastAsset = media.getByRole("button", { name: /imported-extra-6\.png/ });
  await lastAsset.press("Enter");
  await media.getByRole("button", { name: /^Preview original imported-extra-6\.png/ }).press("Enter");
  await dialog.getByRole("button", { name: "Inspect saved dependency" }).press("Enter");
  const focusedFile = page.getByRole("heading", { name: "imported-extra-6.png", exact: true });
  await expect(focusedFile).toBeFocused();
  const checkFile = focusedAudit.getByRole("button", { name: "Check this file" });
  await expect(checkFile).toBeVisible();
  await checkFile.press("Enter");
  const warning = focusedAudit.getByRole("alert");
  await expect(warning).toContainText("Could not check this file");
  await expect(warning).toContainText("Try again to read the same saved file.");
  await expect(warning).not.toContainText(readerError);
  const retry = focusedAudit.getByRole("button", { name: "Try again", exact: true });
  await expect(retry).toBeFocused();
  const details = focusedAudit.getByText("Verification details", { exact: true });
  const diagnostic = focusedAudit.getByText(readerError, { exact: true });
  await expect(diagnostic).not.toBeVisible();
  await page.screenshot({ path: info.outputPath("focused-asset-integrity-retry-390.png") });
  await details.press("Enter");
  await expect(diagnostic).toBeVisible();
  await retry.press("Enter");
  await expect.poll(() => typeof finishRead).toBe("function");
  const checking = focusedAudit.getByRole("button", { name: "Checking…", exact: true });
  await expect(checking).toBeFocused();
  await expect(checking).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Enter");
  finishRead!();
  await expect(focusedAudit.getByRole("status")).toContainText("Local file verified");
  await expect(diagnostic).toHaveCount(0);
  await expect(focusedAudit.getByRole("status")).toContainText("Preview availability is separate");
  await expect(focusedAudit.getByRole("button", { name: "Check again" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(focusedAudit.getByRole("button", { name: "Back to Media", exact: true })).toBeFocused();
  await details.press("Enter");
  const digest = focusedAudit.getByText(boot.project.assets[9].content_sha256!, { exact: true });
  await expect(digest).not.toBeVisible();
  await details.press("Enter");
  await expect(digest).toBeVisible();
  await details.press("Enter");
  await expect(focusedAudit.getByRole("button", { name: "Check next local asset page" })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("focused-asset-integrity-390.png") });
  await page.setViewportSize({ width: 320, height: 568 });
  await expect.poll(() => page.locator(".dependencies-integrity").evaluate(
    panel => panel.scrollWidth - panel.clientWidth,
  )).toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "Back to Media", exact: true }).press("Enter");

  await page.setViewportSize({ width: 1440, height: 940 });
  await page.getByRole("button", { name: "Dependencies", exact: true }).click();
  const table = page.getByRole("table", { name: "Project asset dependencies and integrity" });
  const audit = page.getByRole("region", { name: "Local asset SHA-256 integrity" });
  await expect(audit).toContainText("Not checked");
  await expect(table.getByRole("row")).toHaveCount(11);
  const voiceRow = table.getByRole("row", { name: "Asset voiceover.wav" });
  await expect(voiceRow).toContainText("Voice");
  await expect(voiceRow).toContainText("Recorded narrator");
  await expect(table.getByRole("row", { name: "Asset native-demo.glb" })).toContainText("No saved references");
  const illustrationRow = table.getByRole("row", { name: "Asset semwright-mark.svg" });
  await expect(illustrationRow).toContainText("The illustration depicts a semantic tree.", { timeout: 5_000 });
  await expect(illustrationRow.getByRole("button", { name: "Open scene " + scene.name })).toBeVisible();
  await expect(table.getByRole("row", { name: "Asset native-demo.glb" })).not.toContainText(scene.name);
  const initialRevision = await page.locator(".revision-chip").first().innerText();
  const search = page.getByRole("searchbox", { name: "Find dependencies", exact: true });
  await search.fill("recorded narrator");
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(voiceRow).toBeVisible();
  await search.clear();

  await page.getByRole("button", { name: "Check local assets" }).click();
  await expect(audit).toContainText("8 / 10 assets inspected");
  await expect(table.getByRole("row", { name: "Asset semwright-mark.svg" })).toContainText("SHA-256 mismatch");
  await expect(table.getByRole("row", { name: "Asset native-demo.glb" })).toContainText("Missing local blob");
  await expect(page.getByRole("button", { name: "Check next local asset page" })).toBeEnabled();
  await page.getByRole("button", { name: "Check next local asset page" }).click();
  await expect(audit).toContainText("10 / 10 assets inspected");
  await expect(audit).toContainText("Check complete.");
  await expect(table.getByRole("row", { name: "Asset imported-extra-6.png" })).toContainText("SHA-256 verified");
  const issues = page.getByRole("button", { name: "Integrity issues", exact: true });
  await issues.press("Enter");
  await expect(issues).toHaveAttribute("aria-pressed", "true");
  await expect(table.getByRole("row")).toHaveCount(3);
  await expect(illustrationRow).toBeVisible();
  await expect(voiceRow).toHaveCount(0);
  await search.fill("missing-file");
  await expect(page.getByText("No matching dependencies.", { exact: true })).toBeVisible();
  await search.fill("semantic tree");
  const sceneReference = illustrationRow.getByRole("button", { name: "Open scene " + scene.name });
  await sceneReference.press("Enter");
  const program = page.getByRole("region", { name: "Program preview", exact: true });
  await expect(program).toBeFocused();
  await program.getByRole("button", { name: "Back to dependencies", exact: true }).press("Enter");
  await expect(sceneReference).toBeFocused();
  await expect(search).toHaveValue("semantic tree");
  await expect(issues).toHaveAttribute("aria-pressed", "true");
  await expect(audit).toContainText("10 / 10 assets inspected");
  await expect(page.locator(".revision-chip").first()).toHaveText(initialRevision);

  const requests = await page.evaluate(() => (
    window as unknown as { __ASSET_INSPECTIONS__: Array<Record<string, unknown>> }
  ).__ASSET_INSPECTIONS__);
  expect(requests.map(({ offset, limit }) => [offset, limit])).toEqual([[9, 1], [9, 1], [null, 8], [8, 8]]);
  expect(requests.every((request) => request.project_id === boot.project.id
    && request.generation === boot.project.generation
    && request.revision === boot.project.revision
    && !("path" in request) && !("digest" in request) && !("effect_grant" in request)
  )).toBe(true);

  await page.getByRole("button", { name: "Brief", exact: true }).click();
  await page.locator("#project-title-rich").fill("Changed after integrity readback");
  await page.getByRole("button", { name: "Save title" }).click();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + (boot.project.revision + 1));
  await page.getByRole("button", { name: "Dependencies", exact: true }).click();
  await expect(audit).toContainText("Not checked");
  await expect(table.getByRole("row", { name: "Asset voiceover.wav" })).toContainText("Not checked");
  await page.setViewportSize({ width: 390, height: 844 });
  const workspace = page.locator(".dependencies-integrity");
  await expect.poll(() => workspace.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath("dependencies-390.png") });
  await illustrationRow.getByRole("button", { name: "Open scene " + scene.name }).press("Enter");
  await expect(page.getByRole("region", { name: "Program preview", exact: true })).toBeFocused();
  await expect(page.getByRole("button", { name: "Timeline", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(program.getByRole("heading", { name: scene.name, exact: true })).toBeVisible();
  await expect.poll(() => program.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await program.getByRole("button", { name: "Back to dependencies", exact: true }).press("Enter");
  await expect(sceneReference).toBeFocused();
  await expect(audit).toContainText("Not checked");
});

test("browser demo cannot claim local CAS integrity or fabricate Graph associations", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Dependencies", exact: true }).click();
  const table = page.getByRole("table", { name: "Project asset dependencies and integrity" });
  const audit = page.getByRole("region", { name: "Local asset SHA-256 integrity" });
  await expect(page.getByRole("button", { name: "Check local assets" })).toBeDisabled();
  await expect(audit).toContainText("unavailable in browser demo mode");
  await expect(table).not.toContainText("SHA-256 verified");
  await expect(table).toContainText("No saved references");
  await expect(page.getByText("Graph status unknown")).toBeVisible();
});
