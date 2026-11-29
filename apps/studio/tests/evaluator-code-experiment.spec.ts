import { expect, test } from "./support/selectedSyntheticProject";
import { fixtureBootstrap } from "../src/fixture";

test("the code experiment runs the exact inspected plan and reports it as uninstalled", async ({ page }) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  await page.addInitScript((initial) => {
    const runtime = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
    };
    const first = initial.project.scenes[0];
    const sha = "a".repeat(64);
    const plan = "00000000-0000-4000-8000-0000000000e3";
    const expected = { resource: "project:" + initial.project.id, generation: initial.project.generation, revision: initial.project.revision };
    const descriptor = {
      plan_id: plan, project_id: initial.project.id, expected, source_sha256: sha,
      method: "Visible node count", method_version: 1, units: "nodes",
      coverage: "Selected saved scene counts", limitations: ["Scene counts only."],
      runtime: "wasmi-2.0.3/motionwright-scalar/1",
      permissions: ["read_selected_scene_counts"],
      source_bytes: 79, memory_bytes: 1048576, fuel_per_fixture: 100000, expires_in_seconds: 900,
      fixtures: [{ scene_id: first.id, node_count: 3, visible_node_count: 2, keyframe_count: 1 }],
    };
    runtime.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      if (["bootstrap", "project_projection_head", "open_project"].includes(command)) {
        return window.__SYNTHETIC_PROJECT_READ__(command, args, initial);
      }
      const request = args?.request as Record<string, unknown> | undefined;
      if (command === "prepare_code_experiment") {
        if (request?.project_id !== initial.project.id ||
            JSON.stringify(request?.expected) !== JSON.stringify(expected) ||
            JSON.stringify(request?.scene_ids) !== JSON.stringify([first.id])) {
          throw new Error("Prepare requires the exact selected saved scene.");
        }
        return descriptor;
      }
      if (command === "run_code_experiment") {
        if (request?.plan_id !== plan || request?.source_sha256 !== sha || "source" in request) {
          throw new Error("Run requires only the retained plan and source digest.");
        }
        return {
          descriptor, installed: false, gate_eligible: false,
          observations: [{ scene_id: first.id, value: "2", stopped: false, fuel_used: 2 }],
        };
      }
      if (command === "discard_code_experiment") return null;
      throw new Error("Unexpected synthetic command " + command);
    }};
  }, boot);
  await page.goto("/");
  await page.getByRole("button", { name: "Production", exact: true }).click();
  await page.getByRole("button", { name: "Evaluators", exact: true }).click();
  const run = page.getByRole("button", { name: "Request experiment run" });
  await expect(run).toBeDisabled();
  await page.getByLabel("Experiment method").fill("Visible node count");
  await page.getByLabel("Experiment units").fill("nodes");
  await page.getByLabel("Experiment limitations").fill("Scene counts only.");
  await page.getByLabel("WebAssembly text").fill('(module (func (export "measure") (param i64 i64 i64) (result i64) local.get 1))');
  await page.getByRole("button", { name: "Inspect code experiment" }).click();
  await expect(page.getByText("a".repeat(64), { exact: true })).toBeVisible();
  await run.click();
  const report = page.getByRole("region", { name: "Code experiment result" });
  await expect(report).toContainText("2 nodes");
  await expect(report).toContainText("Experiment only. Installation and gate admission are pending.");
  await expect(run).toBeDisabled();
});
