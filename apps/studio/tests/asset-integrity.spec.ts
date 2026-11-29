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
      content_sha256: (i + 1).toString(16).repeat(64),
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
        asset_ids: [illustration], evidence_kind: "graphic_study",
      }],
      clock: { kind: "timeline" },
      approval: null,
    },
  };
  await page.addInitScript((initial) => {
    const app = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
      __ASSET_INSPECTIONS__: Array<Record<string, unknown>>;
    };
    let project = structuredClone(initial.project);
    let titleEditSubject: string | null = null;
    app.__ASSET_INSPECTIONS__ = [];
    app.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
        return window.__SYNTHETIC_PROJECT_READ__(command, args, { ...initial, project: structuredClone(project) });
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
        const end = Math.min(project.assets.length, offset + request.limit);
        return {
          project_id: request.project_id,
          generation: request.generation,
          revision: request.revision,
          total_assets: project.assets.length,
          items: project.assets.slice(offset, end).map((asset, i) => ({
            asset_id: asset.id,
            status: offset + i === 1 ? "corrupt"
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
  }, boot);

  await page.goto("/");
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
  expect(requests).toHaveLength(2);
  expect(requests.map((request) => request.offset)).toEqual([null, 8]);
  expect(requests.every((request) => request.project_id === boot.project.id
    && request.generation === boot.project.generation
    && request.revision === boot.project.revision
    && request.limit === 8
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
