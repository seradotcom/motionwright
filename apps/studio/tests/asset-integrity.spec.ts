import { expect, test } from "./support/selectedSyntheticProject";
import { fixtureBootstrap } from "../src/fixture";

test("Dependencies audits real CAS identities in pages without inventing scene consumers", async ({ page }) => {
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
  await page.addInitScript((initial) => {
    const app = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
      __ASSET_INSPECTIONS__: Array<Record<string, unknown>>;
      __GRAPH_INSPECTIONS__: Array<Record<string, unknown>>;
      __GRAPH_EFFECTS__: Array<{ command: string; request: Record<string, unknown> }>;
    };
    const saved = sessionStorage.getItem("fixture.graph.saved-project");
    let project = saved ? JSON.parse(saved) as typeof initial.project : structuredClone(initial.project);
    let truncateTerminalPage = true;
    app.__ASSET_INSPECTIONS__ = [];
    app.__GRAPH_INSPECTIONS__ = JSON.parse(sessionStorage.getItem("fixture.graph.inspections") ?? "[]");
    app.__GRAPH_EFFECTS__ = JSON.parse(sessionStorage.getItem("fixture.graph.effects") ?? "[]");
    app.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
        return window.__SYNTHETIC_PROJECT_READ__(command, args, { ...initial, project: structuredClone(project) });
      }
      if (command === "issue_effect_grant" || command === "reconcile_native_project_graph") {
        const request = args?.request as Record<string, unknown>;
        app.__GRAPH_EFFECTS__.push({ command, request });
        sessionStorage.setItem("fixture.graph.effects", JSON.stringify(app.__GRAPH_EFFECTS__));
        if (command === "issue_effect_grant") return {
          token: "019d9999-0000-7000-8000-000000000002",
          effect: request.effect,
          project_id: project.id,
          generation: project.generation,
          revision: app.__GRAPH_EFFECTS__.length === 1 ? project.revision + 1 : project.revision,
          one_time: true,
          graph_connection_identity: (sessionStorage.getItem("fixture.graph.connection") ?? "a").repeat(64),
        };
        if (sessionStorage.getItem("fixture.graph.lost-response")) throw new Error("Synthetic Graph acknowledgement lost.");
        if (app.__GRAPH_EFFECTS__.length === 5) return {
          outcome: "not_recorded", message: "The local Semwright connection could not authorize a Graph mount.",
        };
        return {
          project_id: project.id, generation: project.generation, revision: project.revision, subject: project.id,
          graph_project: "prj_" + "f".repeat(32), connection_identity: "a".repeat(64),
          provenance: {
            schema: "semwright.native-graph-provenance/1", subject_generation: project.generation,
            subject_revision: String(app.__GRAPH_EFFECTS__.length === 3 ? project.revision + 1 : project.revision),
            view: { snapshot: 8, asset: {
              asset: { id: "asset_" + "b".repeat(32), label: "Motionwright project", locator: {
                kind: "native", resource: { provider: "driver:motionwright", resource: "project:" + project.id },
                stable_id: project.id,
              } },
              latest_revision: "rev_" + "d".repeat(32), knowledge: { freshness: "current" },
            }, reasons: [], unknown_frontier: false, truncated: false }, inputs: [],
          },
        };
      }
      if (command === "native_dependency_provenance") {
        const request = args?.request as { project_id: string; generation: string; revision: number; subject: string };
        app.__GRAPH_INSPECTIONS__.push(request);
        sessionStorage.setItem("fixture.graph.inspections", JSON.stringify(app.__GRAPH_INSPECTIONS__));
        const input = "asset_" + "a".repeat(32);
        const ancestor = "asset_" + "e".repeat(32);
        const read = app.__GRAPH_INSPECTIONS__.length;
        const observed = sessionStorage.getItem("fixture.graph.observed-revision");
        const source = { asset: input, label: "Original production source", used_revision: "rev_" + "1".repeat(32),
          observed_revision: "rev_" + (read === 1 ? "1" : "2").repeat(32), requires_reconcile: false };
        return {
          ...request, graph_project: "prj_" + "f".repeat(32),
          connection_identity: (sessionStorage.getItem("fixture.graph.connection") ?? (read === 7 ? "b" : "a")).repeat(64),
          provenance: {
            schema: "semwright.native-graph-provenance/1",
            subject_generation: read === 2
              ? "019d9999-0000-7000-8000-000000000001" : project.generation,
            subject_revision: observed ?? String(read === 3 || read === 6
              ? (request.revision > 0 ? request.revision - 1 : 1) : request.revision),
            view: { snapshot: read === 7 ? 9 : 7, asset: {
              asset: { id: "asset_" + "b".repeat(32), label: "Retained native original", locator: {
                kind: "native", resource: { provider: "driver:motionwright", resource: "project:" + project.id },
                stable_id: project.id,
              } },
              latest_revision: "rev_" + "c".repeat(32),
              knowledge: { freshness: read >= 3 ? "current" : "stale" },
            }, reasons: [{ kind: read === 1 ? "input_stale" : "input_changed", asset: input }],
            unknown_frontier: true, truncated: false },
            inputs: [source],
            ...(read === 1 ? { dependency_causes: { incomplete: false, paths: [{
              inputs: [{ asset: source.asset, label: source.label, used_revision: source.used_revision,
                observed_revision: source.observed_revision },
                { asset: ancestor, label: "Captured source footage", used_revision: "rev_" + "3".repeat(32),
                  observed_revision: "rev_" + "4".repeat(32) }],
              reason: { kind: "input_changed", asset: ancestor },
            }] } } : {}),
          },
        };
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
        const truncated = truncateTerminalPage && offset > 0 && end === project.assets.length;
        if (truncated) truncateTerminalPage = false;
        const itemEnd = truncated ? end - 1 : end;
        return {
          project_id: request.project_id,
          generation: request.generation,
          revision: request.revision,
          total_assets: project.assets.length,
          items: project.assets.slice(offset, itemEnd).map((asset, i) => ({
            asset_id: asset.id,
            status: offset + i === 1 ? "corrupt"
              : offset + i === 2 ? "missing"
                : "verified",
            size_bytes: 2048,
          })),
          checked_bytes: (itemEnd - offset) * 2048,
          next: end < project.assets.length ? end : null,
          complete: end === project.assets.length,
        };
      }
      if (command === "apply_change") {
        const request = args?.request as {
          change: { type: string; title: string };
        };
        if (request.change.type !== "rename_project") {
          throw new Error("Unsupported synthetic creative change: " + request.change.type);
        }
        project = { ...project, title: request.change.title, revision: project.revision + 1 };
        sessionStorage.setItem("fixture.graph.saved-project", JSON.stringify(project));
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
  await expect(table.getByRole("row", { name: "Asset voiceover.wav" })).toContainText("Voice: Recorded narrator");
  await expect(table.getByRole("row", { name: "Asset native-demo.glb" })).toContainText("Not established (Graph needed)");
  await expect(table).not.toContainText("Scene One");
  const initialRevision = await page.locator(".revision-chip").first().innerText();

  await page.getByRole("button", { name: "Check local assets" }).click();
  await expect(audit).toContainText("8 / 10 assets inspected");
  await expect(table.getByRole("row", { name: "Asset semwright-mark.svg" })).toContainText("SHA-256 mismatch");
  await expect(table.getByRole("row", { name: "Asset native-demo.glb" })).toContainText("Missing local blob");
  await expect(page.getByRole("button", { name: "Check next local asset page" })).toBeEnabled();
  await page.getByRole("button", { name: "Check next local asset page" }).click();
  await expect(audit.getByRole("alert")).toContainText("Asset integrity report did not match this project revision and requested page.");
  await expect(audit).toContainText("8 / 10 assets inspected");
  await expect(audit).not.toContainText("all references examined");
  await expect(table.getByRole("row", { name: "Asset imported-extra-5.png" })).toContainText("Not checked");

  await page.getByRole("button", { name: "Restart integrity check" }).click();
  await expect(audit).toContainText("8 / 10 assets inspected");
  await page.getByRole("button", { name: "Check next local asset page" }).click();
  await expect(audit).toContainText("10 / 10 assets inspected");
  await expect(audit).toContainText("all references examined");
  await expect(table.getByRole("row", { name: "Asset imported-extra-6.png" })).toContainText("SHA-256 verified");
  await expect(page.locator(".revision-chip").first()).toHaveText(initialRevision);

  const requests = await page.evaluate(() => (
    window as unknown as { __ASSET_INSPECTIONS__: Array<Record<string, unknown>> }
  ).__ASSET_INSPECTIONS__);
  expect(requests.map((request) => request.offset)).toEqual([null, 8, null, 8]);
  expect(requests.every((request) => request.project_id === boot.project.id
    && request.generation === boot.project.generation
    && request.revision === boot.project.revision
    && request.limit === 8
    && !("path" in request) && !("digest" in request) && !("effect_grant" in request)
  )).toBe(true);

  const provenance = page.getByRole("region", { name: "Canonical Graph provenance" });
  await provenance.getByRole("button", { name: "Read Graph provenance" }).click();
  await expect(page.getByText("GRAPH · STALE")).toBeVisible();
  await expect(provenance).toContainText("Graph snapshot 7");
  await expect(provenance.getByRole("list", { name: "Recorded source revisions" }))
    .toContainText("Original production source · Used rev_" + "1".repeat(32) + " · Observed rev_" + "1".repeat(32));
  await expect(provenance.getByRole("list", { name: "Graph reasons" }))
    .toContainText("The input is stale · Original production source");
  const path = provenance.getByRole("list", { name: "Dependency path 1", exact: true });
  await expect(path.getByRole("listitem")).toHaveCount(2);
  await expect(path.getByRole("listitem").first()).toContainText("Original production source");
  await expect(path.getByRole("listitem").last()).toContainText(
    "Captured source footage · Used rev_" + "3".repeat(32) + " · Observed rev_" + "4".repeat(32),
  );
  await expect(provenance).toContainText("The input revision changed · Captured source footage");
  await provenance.getByRole("button", { name: "Read Graph provenance" }).click();
  await expect(provenance.getByRole("status")).toHaveText("Canonical provenance does not match the selected saved source.");
  await expect(page.getByText("GRAPH · UNKNOWN")).toBeVisible();
  await expect(provenance).not.toContainText("Retained native original");
  await provenance.getByRole("button", { name: "Read Graph provenance" }).click();
  await expect(page.getByText("GRAPH · EARLIER REVISION")).toBeVisible();
  await expect(provenance).toContainText(
    `Recorded project r${boot.project.revision - 1} · Saved project r${boot.project.revision}`,
  );
  await expect(provenance).toContainText("Retained native original");
  await provenance.getByRole("button", { name: "Read Graph provenance" }).click();
  await expect(page.getByText("GRAPH · CURRENT")).toBeVisible();
  const selected = boot.project.assets[0].id;
  await provenance.getByRole("combobox", { name: "Graph source" }).selectOption(selected);
  await expect(page.getByText("GRAPH · UNKNOWN")).toBeVisible();
  await provenance.getByRole("button", { name: "Read Graph provenance" }).click();
  await expect(provenance.getByRole("status")).toHaveText("Canonical provenance does not match the selected saved source.");
  await expect(provenance).not.toContainText("Retained native original");
  const graphRequests = await page.evaluate(() => (window as unknown as { __GRAPH_INSPECTIONS__: unknown[] }).__GRAPH_INSPECTIONS__);
  expect(graphRequests).toEqual([boot.project.id, boot.project.id, boot.project.id, boot.project.id, selected].map(subject => ({
    project_id: boot.project.id, generation: boot.project.generation, revision: boot.project.revision, subject,
  })));
  await expect(page.locator(".revision-chip").first()).toHaveText(initialRevision);

  const graphEffects = () => page.evaluate(() => (
    window as unknown as { __GRAPH_EFFECTS__: unknown[] }
  ).__GRAPH_EFFECTS__);
  expect(await graphEffects()).toEqual([]);
  await expect(provenance.getByRole("button", { name: "Record saved revision in Graph" })).toHaveCount(0);
  await provenance.getByRole("combobox", { name: "Graph source" }).selectOption(boot.project.id);
  const record = provenance.getByRole("button", { name: "Record saved revision in Graph" });
  await record.click();
  await expect(provenance.getByRole("status")).toHaveText("Graph permission did not match the saved project revision.");
  expect(await graphEffects()).toHaveLength(1);
  await record.click();
  await expect(provenance.getByRole("status")).toHaveText(
    "Graph reconciliation could not be confirmed. Read Graph provenance before another attempt.",
  );
  await expect(page.getByText("GRAPH · UNKNOWN")).toBeVisible();
  expect(await graphEffects()).toHaveLength(3);
  await expect(record).toBeDisabled();
  const pendingKey = "motionwright.project-graph/" + boot.project.id + "/" + boot.project.generation;
  const scopedKey = pendingKey + "/" + boot.project.revision;
  expect(await page.evaluate(key => localStorage.getItem(key), scopedKey)).toBe("a".repeat(64));
  // Reopening also accepts the original single-slot format from previous builds.
  await page.evaluate(({key, scoped, revision}) => {
    localStorage.setItem(key, revision + "/" + localStorage.getItem(scoped));
    localStorage.removeItem(scoped);
  }, {key: pendingKey, scoped: scopedKey, revision: boot.project.revision});
  await page.reload();
  await page.getByRole("button", { name: "Dependencies", exact: true }).click();
  await expect(record).toBeDisabled();
  await expect(provenance.getByRole("status")).toHaveText(
    "Graph reconciliation could not be confirmed. Read Graph provenance before another attempt.",
  );
  await provenance.getByRole("button", { name: "Read Graph provenance" }).click();
  await expect(provenance).toContainText("Graph snapshot 7");
  await expect(page.getByText("GRAPH · EARLIER REVISION")).toBeVisible();
  await expect(provenance).toContainText(
    `Recorded project r${boot.project.revision - 1} · Saved project r${boot.project.revision}`,
  );
  await expect(record).toBeDisabled();
  expect(await graphEffects()).toHaveLength(3);
  await provenance.getByRole("button", { name: "Read Graph provenance" }).click();
  await expect(provenance.getByRole("status")).toHaveText(
    "Select the original Semwright connection to confirm this Graph recording.",
  );
  await expect(page.getByText("GRAPH · UNKNOWN")).toBeVisible();
  await expect(provenance).not.toContainText("Graph snapshot 9");
  await expect(record).toBeDisabled();
  expect(await page.evaluate(key => localStorage.getItem(key), pendingKey))
    .toBe(boot.project.revision + "/" + "a".repeat(64));
  expect(await graphEffects()).toHaveLength(3);
  await provenance.getByRole("button", { name: "Read Graph provenance" }).click();
  await expect(provenance).toContainText("Graph snapshot 7");
  await expect(record).toBeEnabled();
  expect(await page.evaluate(key => localStorage.getItem(key), pendingKey)).toBeNull();
  expect(await graphEffects()).toHaveLength(3);
  await record.click();
  await expect(provenance.getByRole("status")).toHaveText(
    "The local Semwright connection could not authorize a Graph mount.",
  );
  await expect(record).toBeEnabled();
  expect(await graphEffects()).toHaveLength(5);
  await record.click();
  await expect(provenance).toContainText("Graph snapshot 8");
  await expect(provenance.getByRole("status")).toHaveText("Saved revision recorded in Graph.");
  const scope = { project_id: boot.project.id, generation: boot.project.generation, revision: boot.project.revision };
  const grant = { command: "issue_effect_grant", request: { ...scope, effect: "reconcile_graph", subject: boot.project.id } };
  const write = { command: "reconcile_native_project_graph", request: { ...scope, effect_grant: "019d9999-0000-7000-8000-000000000002" } };
  expect(await graphEffects()).toEqual([grant, grant, write, grant, write, grant, write]);
  await expect(page.locator(".revision-chip").first()).toHaveText(initialRevision);

  await page.getByRole("button", { name: "Brief", exact: true }).click();
  await page.locator("#project-title-rich").fill("Changed after integrity readback");
  await page.getByRole("button", { name: "Save title" }).click();
  await page.getByRole("button", { name: "Dependencies", exact: true }).click();
  await expect(audit).toContainText("Not checked");
  await expect(table.getByRole("row", { name: "Asset voiceover.wav" })).toContainText("Not checked");

  const older = boot.project.revision + 1;
  const latest = older + 1;
  await page.evaluate(() => sessionStorage.setItem("fixture.graph.lost-response", "1"));
  await record.click();
  await expect(record).toBeDisabled();
  await expect(provenance.getByRole("status")).toContainText("could not be confirmed");

  await page.getByRole("button", { name: "Brief", exact: true }).click();
  await page.locator("#project-title-rich").fill("A later revision after the first Graph attempt");
  await page.getByRole("button", { name: "Save title" }).click();
  await page.evaluate(() => sessionStorage.setItem("fixture.graph.connection", "b"));
  await page.getByRole("button", { name: "Dependencies", exact: true }).click();
  await expect(record).toBeEnabled();
  await record.click();
  await expect(record).toBeDisabled();
  await expect(provenance.getByRole("status")).toContainText("could not be confirmed");

  await page.reload();
  await page.getByRole("button", { name: "Dependencies", exact: true }).click();
  await expect(record).toBeDisabled();
  const retained = async (version: number) => page.evaluate(({key, version}) =>
    localStorage.getItem(key + "/" + version), {key: pendingKey, version});
  expect(await retained(older)).toBe("a".repeat(64));
  expect(await retained(latest)).toBe("b".repeat(64));
  const numberOfGraphCalls = (await graphEffects()).length;

  const readGraph = provenance.getByRole("button", { name: "Read Graph provenance" });
  await page.evaluate(revision => sessionStorage.setItem("fixture.graph.observed-revision", String(revision)), older);
  await readGraph.click();
  await expect(provenance.getByRole("status")).toContainText("original Semwright connection");
  expect(await retained(older)).toBe("a".repeat(64));
  expect(await retained(latest)).toBe("b".repeat(64));

  await page.evaluate(() => sessionStorage.setItem("fixture.graph.connection", "a"));
  await readGraph.click();
  await expect(provenance).toContainText("Recorded project r" + older + " · Saved project r" + latest);
  expect(await retained(older)).toBeNull();
  expect(await retained(latest)).toBe("b".repeat(64));
  await expect(record).toBeDisabled();

  await page.evaluate(() => {
    sessionStorage.setItem("fixture.graph.connection", "b");
    sessionStorage.removeItem("fixture.graph.observed-revision");
  });
  await readGraph.click();
  await expect(record).toBeEnabled();
  expect(await retained(latest)).toBeNull();
  expect(await graphEffects()).toHaveLength(numberOfGraphCalls);
});

test("browser demo cannot claim local CAS integrity or fabricate Graph associations", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Dependencies", exact: true }).click();
  const table = page.getByRole("table", { name: "Project asset dependencies and integrity" });
  const audit = page.getByRole("region", { name: "Local asset SHA-256 integrity" });
  await expect(page.getByRole("button", { name: "Check local assets" })).toBeDisabled();
  await expect(audit).toContainText("unavailable in browser demo mode");
  await expect(table).not.toContainText("SHA-256 verified");
  await expect(table).toContainText("Not established (Graph needed)");
  await expect(page.getByText("GRAPH · UNKNOWN")).toBeVisible();
});
