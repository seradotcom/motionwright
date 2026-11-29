import { expect, test, type Page } from "@playwright/test";

// Scheduling-only evidence for actual Integration UI/API. The IPC transport is
// explicit synthetic input; it cannot establish native chooser/runtime readiness.
type Call = { id: number; command: string; request: Record<string, unknown>; settled: boolean };
type Snapshot = { calls: Call[]; commits: number; unexpectedCommands: string[];
  projectsIntact: boolean; projectA: string; projectB: string };
type Control = { snapshot(): Snapshot; status(id: number, label: string): void;
  selection(id: number, changed: boolean): void; reject(id: number, label: string): void };
const snapshot = (page: Page) => page.evaluate(() =>
  (window as unknown as { __integrationRuntimeSchedule: Control }).__integrationRuntimeSchedule.snapshot());
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const boundary = (page: Page) => page.getByRole("region", { name: "Runtime boundaries", exact: true })
  .locator(".integration-boundary-row").filter({ hasText: "Semwright production runtime" });
const note = (page: Page) => page.getByLabel("Configure Semwright runtime", { exact: true }).getByRole("status");
async function runtimeActionsBusy(page: Page) {
  const actions = page.getByLabel("Configure Semwright runtime", { exact: true })
    .locator(".integration-runtime-actions").getByRole("button");
  await expect(actions).toHaveCount(3);
  for (let index = 0; index < 3; index++) await expect(actions.nth(index)).toBeDisabled();
}
async function count(page: Page, expected: number) {
  await expect.poll(async () => (await snapshot(page)).calls.length).toBe(expected);
}
async function settle(page: Page, id: number, kind: "status" | "selection" | "reject", value: string | boolean) {
  await page.evaluate(({ id, kind, value }) => {
    const control = (window as unknown as { __integrationRuntimeSchedule: Control }).__integrationRuntimeSchedule;
    if (kind === "status") control.status(id, String(value));
    else if (kind === "selection") control.selection(id, Boolean(value));
    else control.reject(id, String(value));
  }, { id, kind, value });
  await expect.poll(async () => (await snapshot(page)).calls[id].settled).toBe(true);
  await page.evaluate(() => new Promise<void>(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}
test.beforeEach(async ({ page }) => {
  await page.goto("/tests/fixtures/integration-runtime-authority.html");
  await expect(page.getByRole("heading", { name: "Synthetic Integration runtime scheduling fixture" })).toBeVisible();
  await count(page, 1);
  const initial = (await snapshot(page)).calls[0];
  expect(initial.command).toBe("production_runtime_status");
  expect(initial.request.project_id).toBe((await snapshot(page)).projectA);
});
test.afterEach(async ({ page }, testInfo) => {
  const observed = await snapshot(page);
  await testInfo.attach("synthetic-runtime-schedule.json", {
    body: JSON.stringify(observed, null, 2), contentType: "application/json",
  });
  expect(observed.commits).toBe(0);
  expect(observed.unexpectedCommands).toEqual([]);
  expect(observed.projectsIntact).toBe(true);
  for (const call of observed.calls.filter(item => item.command === "choose_brand_font_media_root")) {
    expect(Object.keys(call.request).sort()).toEqual(["generation", "project_id", "revision"]);
    const source = observed.calls.find(item => item.command === "production_runtime_status" &&
      item.request.project_id === call.request.project_id);
    expect(source).toBeDefined();
    expect(call.request).toEqual({ project_id: source!.request.project_id,
      generation: source!.request.expected_generation, revision: source!.request.expected_revision });
  }
});
test("late initial success cannot replace a completed owner selection and clear invalidates its current view", async ({ page }) => {
  // Initial probe 0 is still pending when the actual UI starts owner action 1.
  await button(page, "Choose Semwright connection").click(); await count(page, 2);
  expect((await snapshot(page)).calls[1].command).toBe("choose_semwright_connection");
  await settle(page, 1, "selection", true); await count(page, 3);
  await settle(page, 2, "status", "CURRENT SELECTED CONNECTION");
  await expect(boundary(page)).toContainText("CURRENT SELECTED CONNECTION");
  await settle(page, 0, "status", "OBSOLETE INITIAL PROBE");
  await expect(boundary(page)).toContainText("CURRENT SELECTED CONNECTION");
  await expect(boundary(page)).not.toContainText("OBSOLETE INITIAL PROBE");
  await expect(note(page)).toContainText("Owner-selected runtime saved");

  await button(page, "Remove saved selection").click(); await count(page, 4);
  await expect(boundary(page)).toContainText("CHECKING");
  await expect(boundary(page)).not.toContainText("CURRENT SELECTED CONNECTION");
  expect((await snapshot(page)).calls[3].command).toBe("clear_saved_semwright_connection");
  await settle(page, 3, "selection", true); await count(page, 5);
  await settle(page, 4, "status", "CURRENT CLEARED CONNECTION");
  await expect(boundary(page)).toContainText("CURRENT CLEARED CONNECTION");
  await expect(note(page)).toContainText("Saved project connection reference removed");
  await expect(button(page, "Choose Semwright connection")).toBeEnabled();

  // The native chooser result here is explicit synthetic input. Both outcomes
  // must refresh the visible runtime state without changing the project.
  await button(page, "Choose font media folder").click(); await count(page, 6);
  expect((await snapshot(page)).calls[5].command).toBe("choose_brand_font_media_root");
  await runtimeActionsBusy(page);
  await expect(boundary(page)).toContainText("CHECKING");
  await settle(page, 5, "selection", true); await count(page, 7);
  expect((await snapshot(page)).calls[6].command).toBe("production_runtime_status");
  await runtimeActionsBusy(page);
  await settle(page, 6, "status", "CURRENT FONT FOLDER SELECTION");
  await expect(boundary(page)).toContainText("CURRENT FONT FOLDER SELECTION");
  await expect(note(page)).toHaveText("Font media folder recorded for this project. Font licensing, folder access and render checks still apply.");
  await expect(button(page, "Choose font media folder")).toBeEnabled();

  await button(page, "Choose font media folder").click(); await count(page, 8);
  expect((await snapshot(page)).calls[7].command).toBe("choose_brand_font_media_root");
  await runtimeActionsBusy(page);
  await settle(page, 7, "selection", false); await count(page, 9);
  expect((await snapshot(page)).calls[8].command).toBe("production_runtime_status");
  await runtimeActionsBusy(page);
  await settle(page, 8, "status", "CURRENT RUNTIME AFTER FONT CANCELLATION");
  await expect(boundary(page)).toContainText("CURRENT RUNTIME AFTER FONT CANCELLATION");
  await expect(note(page)).toHaveText("Folder selection canceled. The previous font folder selection was preserved.");
  await expect(button(page, "Choose font media folder")).toBeEnabled();
  await expect(button(page, "Choose Semwright connection")).toBeEnabled();
  await expect(button(page, "Remove saved selection")).toBeEnabled();
});
test("late initial error cannot mark a newer clear result unavailable and current failures remain operable", async ({ page }) => {
  await button(page, "Remove saved selection").click(); await count(page, 2);
  expect((await snapshot(page)).calls[1].command).toBe("clear_saved_semwright_connection");
  await settle(page, 1, "selection", true); await count(page, 3);
  await settle(page, 2, "status", "CURRENT CLEAR RESULT");
  await expect(boundary(page)).toContainText("CURRENT CLEAR RESULT");
  await settle(page, 0, "reject", "OBSOLETE INITIAL ERROR");
  await expect(boundary(page)).toContainText("CURRENT CLEAR RESULT");
  await expect(boundary(page)).not.toContainText("UNAVAILABLE");

  await button(page, "Choose Semwright connection").click(); await count(page, 4);
  await expect(boundary(page)).toContainText("CHECKING");
  await settle(page, 3, "reject", "CURRENT OWNER SELECTION ERROR"); await count(page, 5);
  await settle(page, 4, "status", "REPROBED CURRENT CONNECTION");
  await expect(note(page)).toContainText("CURRENT OWNER SELECTION ERROR");
  await expect(boundary(page)).toContainText("REPROBED CURRENT CONNECTION");
  await expect(button(page, "Choose Semwright connection")).toBeEnabled();

  await button(page, "Choose font media folder").click(); await count(page, 6);
  expect((await snapshot(page)).calls[5].command).toBe("choose_brand_font_media_root");
  await runtimeActionsBusy(page);
  await settle(page, 5, "reject", "CURRENT FONT FOLDER SELECTION ERROR"); await count(page, 7);
  expect((await snapshot(page)).calls[6].command).toBe("production_runtime_status");
  await runtimeActionsBusy(page);
  await settle(page, 6, "status", "REPROBED RUNTIME AFTER FONT ERROR");
  await expect(note(page)).toContainText("CURRENT FONT FOLDER SELECTION ERROR");
  await expect(boundary(page)).toContainText("REPROBED RUNTIME AFTER FONT ERROR");
  await expect(button(page, "Choose font media folder")).toBeEnabled();
  await expect(button(page, "Choose Semwright connection")).toBeEnabled();
  await expect(button(page, "Remove saved selection")).toBeEnabled();
});
test("an owner action from source A cannot publish or launch its follow-up probe after source B mounts", async ({ page }) => {
  await settle(page, 0, "status", "INITIAL SOURCE A");
  await button(page, "Choose font media folder").click(); await count(page, 2);
  expect((await snapshot(page)).calls[1].command).toBe("choose_brand_font_media_root");
  await runtimeActionsBusy(page);
  await button(page, "Source B").click(); await count(page, 3);
  const before = await snapshot(page);
  expect(before.calls[2].request.project_id).toBe(before.projectB);
  await settle(page, 2, "status", "CURRENT SOURCE B");
  await expect(boundary(page)).toContainText("CURRENT SOURCE B");
  await settle(page, 1, "selection", true);
  // Baseline starts an obsolete A probe. Settle it to expose the actual stale
  // publication, then also assert that the fixed producer never starts it.
  const obsolete = (await snapshot(page)).calls.find(call => call.id > 2 &&
    call.command === "production_runtime_status" && call.request.project_id === before.projectA);
  if (obsolete) await settle(page, obsolete.id, "status", "OBSOLETE SOURCE A FOLLOW-UP");
  await expect(boundary(page)).toContainText("CURRENT SOURCE B");
  await expect(boundary(page)).not.toContainText("OBSOLETE SOURCE A FOLLOW-UP");
  await expect(note(page)).not.toContainText("Owner-selected runtime saved");
  await expect(note(page)).not.toContainText("Font media folder recorded");
  expect(obsolete).toBeUndefined();
  await expect(button(page, "Choose Semwright connection")).toBeEnabled();
  await expect(button(page, "Choose font media folder")).toBeEnabled();

  await button(page, "Remove saved selection").click(); await count(page, 4);
  expect((await snapshot(page)).calls[3].request.project_id).toBe(before.projectB);
  await expect(boundary(page)).toContainText("CHECKING");
  await settle(page, 3, "selection", false); await count(page, 5);
  await settle(page, 4, "status", "CURRENT SOURCE B AFTER CLEAR");
  await expect(boundary(page)).toContainText("CURRENT SOURCE B AFTER CLEAR");
  await expect(note(page)).toContainText("No saved project connection was present");
});

test("an edit refreshes runtime compatibility for the exact saved revision", async ({ page }) => {
  const initial = (await snapshot(page)).calls[0];
  await button(page, "Advance source revision").click();
  await count(page, 2);
  const current = (await snapshot(page)).calls[1];
  expect(current.command).toBe("production_runtime_status");
  expect(current.request).toEqual({ ...initial.request,
    expected_revision: Number(initial.request.expected_revision) + 1 });
  await settle(page, 1, "status", "CURRENT REVISION");
  await settle(page, 0, "reject", "PROJECT CHANGED DURING PROBE");
  await expect(boundary(page)).toContainText("CURRENT REVISION");
  await expect(boundary(page)).not.toContainText("UNAVAILABLE");
});

test("an edit during runtime selection waits for the original picker and checks the current revision", async ({ page }) => {
  await settle(page, 0, "status", "BEFORE EDIT");
  await button(page, "Choose Semwright connection").click();
  await count(page, 2);
  const before = (await snapshot(page)).calls[1];
  await button(page, "Advance source revision").click();
  await runtimeActionsBusy(page);
  await count(page, 2);
  await settle(page, 1, "reject", "OLD REVISION SELECTION");
  await count(page, 3);
  const current = (await snapshot(page)).calls[2];
  expect(current.command).toBe("production_runtime_status");
  expect(current.request.expected_revision).toBe(Number(before.request.revision) + 1);
  await runtimeActionsBusy(page);
  await settle(page, 2, "status", "CURRENT AFTER PICKER");
  await expect(boundary(page)).toContainText("CURRENT AFTER PICKER");
  await expect(note(page)).not.toContainText("OLD REVISION SELECTION");
  await expect(button(page, "Choose Semwright connection")).toBeEnabled();
});

test("signed evidence review sends only saved project scope and displays revocation", async ({ page }) => {
  await settle(page, 0, "status", "LOCAL");
  await button(page, "Review signed evidence").click();
  await count(page, 2);
  const [probe, review] = (await snapshot(page)).calls;
  expect(review.command).toBe("review_signed_observer_evidence");
  expect(review.request).toEqual({project_id: probe.request.project_id,
    generation: probe.request.expected_generation, revision: probe.request.expected_revision});
  await page.evaluate(() => {
    const control = (window as unknown as { __integrationRuntimeSchedule: {
      observation(id: number, eligible: boolean): void;
    }}).__integrationRuntimeSchedule;
    control.observation(1, false);
  });
  const result = page.getByLabel("Signed frame evidence").getByRole("status");
  await expect(result).toContainText("Verifier revoked");
  await expect(result).toContainText("320 × 180 pixels at frame 30");
  await expect(result).toContainText("Dimensions only.");
  await button(page, "Source B").click();
  await expect(page.getByText("Verifier revoked", {exact: true})).toHaveCount(0);
});

test("legacy evidence stays historical and a signed response belongs to one saved revision", async ({ page }) => {
  const observer = page.getByLabel("Signed frame evidence");
  const observe = async (eligible: boolean, scope: "current" | "legacy" | "foreign") => {
    const action = button(page, "Review signed evidence");
    const before = (await snapshot(page)).calls.length;
    await action.click();
    await count(page, before + 1);
    return async () => {
      await page.evaluate(({ id, eligible, scope }) => {
        const control = (window as unknown as { __integrationRuntimeSchedule: {
          observation(id: number, eligible: boolean, scope: string): void;
        }}).__integrationRuntimeSchedule;
        control.observation(id, eligible, scope);
      }, { id: before, eligible, scope });
      await expect.poll(async () => (await snapshot(page)).calls[before].settled).toBe(true);
    };
  };
  await settle(page, 0, "status", "LOCAL");
  await (await observe(false, "legacy"))();
  await expect(observer.getByRole("status")).toContainText("Historical signed observation");
  await expect(observer.getByText("Technical observation eligible")).toHaveCount(0);

  const delayed = await observe(true, "current");
  await button(page, "Advance source revision").click();
  await expect(button(page, "Review signed evidence")).toBeEnabled();
  await delayed();
  await expect(observer.getByRole("status")).toHaveCount(0);

  await (await observe(true, "current"))();
  await expect(observer.getByRole("status")).toContainText("Technical observation eligible");
  const revision = (await snapshot(page)).calls.at(-1)!.request.revision;
  await expect(observer.getByRole("status")).toContainText("Source revision " + revision);

  await (await observe(true, "foreign"))();
  await expect(observer.getByRole("alert")).toContainText("does not match this saved project revision");
  await expect(observer.getByRole("status")).toHaveCount(0);
});
