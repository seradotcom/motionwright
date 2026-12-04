import { expect, test, type Page } from "./support/selectedSyntheticProject";
import { fixtureBootstrap } from "../src/fixture";

async function experimentInstall(page: Page, outcome: "installed" | "lost" | "malformed" | "cancelled") {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  await page.addInitScript(({ initial, outcome }) => {
    const runtime = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
    };
    const first = initial.project.scenes[0];
    const sha = "a".repeat(64);
    const resultSha = "b".repeat(64);
    const receiptKey = "fixture.code-installation";
    let stored: Record<string, unknown> | null = JSON.parse(sessionStorage.getItem(receiptKey) ?? "null");

    const plan = "00000000-0000-4000-8000-0000000000e3";
    const rerunPlan = "00000000-0000-4000-8000-0000000000e4";
    const previousId = "00000000-0000-4000-8000-0000000000e2";
    const locatorKey = "motionwright.code-installation.locator.v1:" + initial.project.id + ":" + initial.project.generation;
    const previous = {installation_id: previousId, source_sha256: "d".repeat(64), result_sha256: "e".repeat(64)};
    if (outcome === "cancelled" && sessionStorage.getItem("fixture.prior-installed") === null) {
      localStorage.setItem(locatorKey, JSON.stringify(previous));
      sessionStorage.setItem("fixture.prior-installed", "1");
    }
    if (outcome === "cancelled") {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (this === localStorage && key === locatorKey && sessionStorage.getItem("fixture.no-custody")) {
          throw new Error("Original installation storage is unavailable");
        }
        return set.call(this, key, value);
      };
    }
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
      if (command === "prepare_installed_code_experiment") {
        if (!stored || request?.installation_id !== plan || request?.project_id !== initial.project.id ||
            JSON.stringify(request?.expected) !== JSON.stringify(expected) ||
            JSON.stringify(request?.scene_ids) !== JSON.stringify([first.id]) || "source" in request) {
          throw new Error("Installed prepare requires the original receipt without replacement source.");
        }
        return { ...descriptor, plan_id: rerunPlan, source_installation_id: plan };
      }
      if (command === "run_code_experiment" && request?.plan_id === rerunPlan) {
        if (request?.source_sha256 !== sha || "source" in request) throw new Error("Installed source differs.");
        return {
          descriptor: { ...descriptor, plan_id: rerunPlan, source_installation_id: plan },
          installed: false, gate_eligible: false, installation_candidate: null,
          observations: [{ scene_id: first.id, value: "2", stopped: false, fuel_used: 2 }],
        };
      }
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
          descriptor, installed: false, gate_eligible: false, installation_candidate: { result_sha256: resultSha },
          observations: [{ scene_id: first.id, value: "2", stopped: false, fuel_used: 2 }],
        };
      }
      if (command === "install_code_experiment") {
        if (request?.plan_id !== plan || request?.source_sha256 !== sha || request?.result_sha256 !== resultSha ||
            "source" in request) {
          throw new Error("Installation requires the retained result and original source.");
        }
        const calls = Number(sessionStorage.getItem("fixture.install.calls") ?? 0);
        sessionStorage.setItem("fixture.install.calls", String(calls + 1));
        if (outcome === "cancelled") return null;
        if (stored) throw new Error("Unexpected duplicate installation");
        stored = {
          installation_id: plan, project_id: initial.project.id, generation: expected.generation,
          revision: expected.revision, plan_id: plan, source_sha256: sha, result_sha256: resultSha,
          method: descriptor.method, version: descriptor.method_version, units: descriptor.units,
          coverage: descriptor.coverage, limitations: descriptor.limitations, revoked: false,
        };
        sessionStorage.setItem(receiptKey, JSON.stringify(stored));
        if (outcome === "lost") throw new Error("Installation response lost after commit");
        if (outcome === "malformed") return false;
        return stored;
      }
      if (command === "revoke_code_installation") {
        if (!stored || request?.installation_id !== plan || request?.project_id !== initial.project.id ||
            JSON.stringify(request?.expected) !== JSON.stringify(expected)) throw new Error("Revocation requires the exact installation.");
        stored = { ...stored, revoked: true };
        return stored;
      }
      if (command === "read_code_installation") {
        if (outcome === "cancelled" && request?.installation_id === previousId &&
            request?.project_id === initial.project.id && JSON.stringify(request?.expected) === JSON.stringify(expected)) {
          return { ...previous, project_id: initial.project.id, generation: expected.generation, revision: expected.revision,
            plan_id: previousId, method: "Previous installed version", version: 1, units: descriptor.units,
            coverage: descriptor.coverage, limitations: descriptor.limitations, revoked: false };
        }
        if (request?.installation_id !== plan || request?.project_id !== initial.project.id ||
            JSON.stringify(request?.expected) !== JSON.stringify(expected)) {
          throw new Error("Read requires the exact installation receipt and current revision.");
        }
        if (stored && sessionStorage.getItem("fixture.corrupt-result")) {
          return { ...stored, result_sha256: "c".repeat(64) };
        }
        return stored;
      }
      if (command === "discard_code_experiment") return null;
      throw new Error("Unexpected synthetic command " + command);
    }};
  }, { initial: boot, outcome });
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
  await expect(report.getByText("b".repeat(64), { exact: true })).toBeVisible();
  const install = report.getByRole("button", { name: "Request versioned installation" });
  if (outcome === "cancelled") {
    const previous = "00000000-0000-4000-8000-0000000000e2";
    const calls = () => page.evaluate(() => Number(sessionStorage.getItem("fixture.install.calls") ?? 0));
    await expect(page.getByLabel("Installation receipt ID")).toHaveValue(previous);
    await page.evaluate(() => sessionStorage.setItem("fixture.no-custody", "1"));
    await install.click();
    await expect(page.getByText("Could not retain the original installation request.", { exact: false })).toBeVisible();
    expect(await calls()).toBe(0);
    await expect(install).toBeEnabled();
    await page.evaluate(() => sessionStorage.removeItem("fixture.no-custody"));
    await install.click();
    await expect(page.getByText("Installation cancelled.", { exact: true })).toBeVisible();
    expect(await calls()).toBe(1);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Production", exact: true }).click();
    await page.getByRole("button", { name: "Evaluators", exact: true }).click();
    await expect(page.getByLabel("Installation receipt ID")).toHaveValue(previous);
    await page.getByRole("button", { name: "Read installation receipt" }).click();
    await expect(page.getByRole("region", { name: "Read a local code installation" })).toContainText("Previous installed version");
    expect(await calls()).toBe(1);
    return;
  }
  await install.click();
  if (outcome === "lost" || outcome === "malformed") {
    await expect(page.getByText("Installation outcome unconfirmed.", { exact: false })).toBeVisible();
    await expect(install).toBeDisabled();
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Production", exact: true }).click();
    await page.getByRole("button", { name: "Evaluators", exact: true }).click();
    await expect(page.getByLabel("Installation receipt ID")).toHaveValue("00000000-0000-4000-8000-0000000000e3");
    const read = page.getByRole("button", { name: "Read installation receipt" });
    await page.evaluate(() => sessionStorage.setItem("fixture.corrupt-result", "true"));
    await read.click();
    await expect(page.getByText("The saved receipt does not match the reviewed experiment.", { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: "Inspect installed version" })).toHaveCount(0);
    await page.evaluate(() => sessionStorage.removeItem("fixture.corrupt-result"));
    await read.click();
    const recovered = page.getByRole("region", { name: "Read a local code installation" });
    await expect(recovered).toContainText("Visible node count v1");
    await expect(recovered.getByText("b".repeat(64), { exact: true })).toBeVisible();
    await expect(install).toHaveCount(0);
    await expect(run).toBeDisabled();
    return;
  }
  await expect(report).toContainText("Installed Visible node count v1");
  await expect(install).toBeDisabled();
  await expect(run).toBeDisabled();
  {
    await page.getByRole("button", { name: "Inspect installed version" }).click();
    await expect(page.getByLabel("Inspected code experiment").getByText("a".repeat(64), { exact: true })).toBeVisible();
    await expect(run).toBeEnabled();
    await run.click();
    await expect(report).toContainText("Installed source Visible node count v1");
    await expect(report).toContainText("2 nodes");
    await expect(install).toHaveCount(0);
    await page.getByRole("button", { name: "Revoke installed version" }).click();
    await expect(page.getByText("Revoked local version", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Inspect installed version" })).toHaveCount(0);
    await page.getByRole("button", { name: "Read installation receipt" }).click();
    await expect(page.getByText("Revoked local version", { exact: true })).toBeVisible();
    await expect(page.getByText("b".repeat(64), { exact: true })).toBeVisible();
  }
}

test("only the second approval request installs the exact inspected version", async ({ page }) => {
  await experimentInstall(page, "installed");
});

test("a lost installation response recovers the original version without enabling replay", async ({ page }) => {
  test.setTimeout(60_000);
  await experimentInstall(page, "lost");
});

test("a malformed installation acknowledgement preserves the original for recovery", async ({ page }) => {
  test.setTimeout(60_000);
  await experimentInstall(page, "malformed");
});

test("a cancelled installation preserves the previous receipt and requires durable custody before sending", async ({ page }) => {
  test.setTimeout(60_000);
  await experimentInstall(page, "cancelled");
});
