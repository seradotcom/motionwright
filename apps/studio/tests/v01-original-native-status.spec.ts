import { expect, test } from "./support/selectedSyntheticProject";
import { fixtureBootstrap } from "../src/fixture";

const jobFixture = (boot: typeof fixtureBootstrap) => ({
  job_ref: "original-status-test-job",
  provider: "driver:motion-canvas",
  root_request_id: "original-start-request",
  generation: boot.project.generation,
  revision: boot.project.revision,
  state: "outcome_unknown",
  cancellation_requested: false,
  applicability: "current",
  last_command: "driver.motion-canvas.render.status",
  created_at: "2026-10-12T07:00:00Z",
  last_observed_at: "2026-10-12T07:01:00Z",
  local_observations: 2,
  provider_generation: null,
  progress: null,
  artifact_available: false,
  result_available: false,
  last_observation: "outcome_unknown",
});

test("owner explicitly observes only original native job; no render restart or forged media success", async ({page}, testInfo) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const job = { ...jobFixture(boot), root_request_id: "original-start-request:motion:0:render-start",
    last_command: "motionwright.motion-canvas.render.wait" };
  await page.addInitScript(({initial, job}) => {
    const app = window as unknown as {
      __TAURI_INTERNALS__: {invoke: (command:string,args?:Record<string,unknown>)=>Promise<unknown>};
      __OWNER_STATUS__: {reads:number;forbidden:string[];requests:Array<Record<string,unknown>>};
    };
    app.__OWNER_STATUS__={reads:0,forbidden:[],requests:[]};
    app.__TAURI_INTERNALS__={invoke:async(command,args)=>{
      if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
        return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(initial));
      }
      if(command==="production_jobs")return [structuredClone(job)];
      if(command==="read_original_native_job_status"){
        app.__OWNER_STATUS__.reads++;
        const request=args?.request as Record<string,unknown>;
        app.__OWNER_STATUS__.requests.push(request);
        if(request.job_ref!==job.job_ref || request.project_id!==initial.project.id)
          throw Error("Unknown owner job");
        await new Promise<void>(resolve => { Reflect.set(window, "__FINISH_OWNER_STATUS__", resolve); });
        return {
          schema:"motionwright.v01-owner-native-status/1",
          job_ref:job.job_ref,
          provider_state:"succeeded_unverified",
          diagnostic:"original_native_job_status_read_only",
          provider_generation_matches_original_start:true,
          source_authority_checked:true,
          broker_observed:true,
          read_only:true,
          native_result_verified:false,
          output_bytes_verified:false,
          automatic_retry_permitted:false,
        };
      }
      if (command === "read_scene_engine") return { phase: "unavailable", stage: null, done: 0, total: 0, problem: null };
      app.__OWNER_STATUS__.forbidden.push(command);
      throw Error("No mutation or other command in owner status inspection");
    }};
  }, {initial:boot,job});
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/");
  await page.getByRole("button",{name:"Activity",exact:true}).click();
  const row=page.getByRole("row").filter({hasText:job.job_ref});
  await expect(row).toContainText("Outcome unknown");
  await expect(row.getByText("Local wait ended", { exact: true })).toBeVisible();
  const receipt = row.getByRole("button", { name: "Open receipt for Motion Canvas render. Reference " + job.job_ref, exact: true });
  const reviewWait = page.getByRole("button", { name: "Review original wait", exact: true });
  await expect(reviewWait).toBeInViewport();
  expect((await reviewWait.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: testInfo.outputPath("local-wait-recovery.png") });
  const search = page.getByRole("searchbox", { name: "Find production jobs" });
  await search.fill("other material");
  await expect(row).toHaveCount(0);
  await reviewWait.press("Enter");
  await expect(search).toHaveValue("");
  await expect(row.getByRole("heading", { name: "Motion Canvas render", exact: true })).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, "__OWNER_STATUS__").reads)).toBe(0);
  await expect(row).toContainText("Source profile unavailable");
  await expect(row.locator(".job-detail")).toHaveCSS("background-color", "rgb(28, 33, 30)");
  await expect.poll(() => row.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await expect(row.getByRole("button", { name: "Open source profile" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Open original preview" })).toHaveCount(0);
  const button=row.getByRole("button",{name:"Check original native job status"});
  await expect(button).toBeFocused();
  const before=await page.locator(".revision-chip").first().innerText();
  const originalStatus=row.getByRole("status",{name:"Original native job status observation"});
  await expect(originalStatus).toHaveCount(0);
  await button.press("Enter");
  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute("aria-busy", "true");
  await button.press("Enter");
  await page.evaluate(() => Reflect.get(window, "__FINISH_OWNER_STATUS__")());
  await expect(originalStatus).toBeFocused();
  await expect(originalStatus).toContainText("Provider reports render complete");
  await expect(originalStatus).toContainText("Results and media remain unverified.");
  await page.screenshot({ path: testInfo.outputPath("expanded-receipt.png") });
  await originalStatus.press("Tab");
  const technical = row.getByText("Technical references", { exact: true });
  await expect(technical).toBeFocused();
  await technical.press("Tab");
  const back = row.getByRole("button", { name: "Back to receipts", exact: true });
  await expect(back).toBeFocused();
  await back.press("Enter");
  await expect(receipt).toBeFocused();
  await receipt.press("Enter");
  await expect(originalStatus).toContainText("Provider reports render complete");
  await expect(row).toContainText("Outcome unknown");
  await expect(page.locator(".revision-chip").first()).toHaveText(before);
  const info=await page.evaluate(()=>(
    window as unknown as {__OWNER_STATUS__:{reads:number;forbidden:string[];requests:Array<Record<string,unknown>>}}
  ).__OWNER_STATUS__);
  expect(info.reads).toBe(1);
  expect(info.forbidden).toEqual([]);
  expect(info.requests).toEqual([{
    project_id:boot.project.id,generation:boot.project.generation,
    revision:boot.project.revision,job_ref:job.job_ref,
  }]);

  await button.press("Enter");
  await expect(button).toHaveAttribute("aria-busy", "true");
  await expect(button).toBeFocused();
  await expect(originalStatus).toHaveCount(0);
  await expect(row).toContainText("Outcome unknown");
  await search.focus();
  await page.evaluate(() => Reflect.get(window, "__FINISH_OWNER_STATUS__")());
  await expect(page.getByRole("status").filter({ hasText: "Original provider status updated for" })).toHaveCount(1);
  await expect(search).toBeFocused();
});

test("foreign response with fake verified media is rejected, never becomes success",async({page})=>{
  const boot=structuredClone(fixtureBootstrap);
  boot.native_sdk.mode="tauri";
  const job=jobFixture(boot);
  await page.addInitScript(({initial,job})=>{
    const app=window as unknown as {
      __TAURI_INTERNALS__:{invoke:(command:string)=>Promise<unknown>};
    };
    app.__TAURI_INTERNALS__={invoke:async(command,args)=>{
      if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
        return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(initial));
      }
      if(command==="production_jobs")return [structuredClone(job)];
      if(command==="read_original_native_job_status")return {
        schema:"motionwright.v01-owner-native-status/1",
        job_ref:"foreign-native-job", provider_state:"succeeded_unverified",
        source_authority_checked:true, broker_observed:true, read_only:true,
        native_result_verified:true, output_bytes_verified:true,
        automatic_retry_permitted:true,
      };
      throw Error("Unknown command");
    }};
  },{initial:boot,job});
  await page.goto("/");
  await page.getByRole("button",{name:"Activity",exact:true}).click();
  await page.getByRole("button", { name: "Open receipt for Motion Canvas render. Reference " + job.job_ref, exact: true }).press("Enter");
  await page.getByRole("button",{name:"Check original native job status"}).press("Enter");
  await expect(page.getByLabel("Original native status read not confirmed")).toBeFocused();
  await expect(page.getByLabel("Original native status read not confirmed")).toContainText(
    "Original read-only status was not confirmed"
  );
  await expect(page.getByRole("table",{name:"Canonical production job receipts"})).toContainText("Outcome unknown");
  await expect(page.getByRole("status",{name:"Original native job status observation"})).toHaveCount(0);
});

test("historical, other-provider and browser-only jobs cannot trigger original status read",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:"Activity",exact:true}).click();
  await expect(page.getByRole("button",{name:"Check original native job status"})).toHaveCount(0);
});

test("MLT closure uses the original saved job and fences an unconfirmed outcome", async ({ page }) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const job = {
    ...jobFixture(boot), provider: "driver:mlt-video", job_ref: "render:original",
    root_request_id: "take:mlt:render-start",
    state: "succeeded", result_available: true, artifact_available: true, provider_generation: 7,
    mlt_closure: { disposition: null },
  };
  await page.addInitScript(({ initial, original }) => {
    const app = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
      __MLT_CLOSE__: Array<[string, unknown]>;
      __FINISH_MLT_CLOSE__?: () => void;
    };
    app.__MLT_CLOSE__ = [];
    app.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
        return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(initial));
      }
      if (command === "production_jobs") {
        return [
          { ...original, mlt_closure: { disposition: sessionStorage.getItem("fixture-retained-mlt-closure") } },
          { ...original, job_ref: "render:other", root_request_id: "other:mlt:render-start" },
        ];
      }
      if (command === "read_scene_engine") return { phase: "unavailable", stage: null, done: 0, total: 0, problem: null };
      app.__MLT_CLOSE__.push([command, args?.request]);
      if (command === "issue_effect_grant") return { token: "test-owner-grant" };
      if (command === "close_original_mlt_project") {
        await new Promise<void>((resolve) => { app.__FINISH_MLT_CLOSE__ = resolve; });
        sessionStorage.setItem("fixture-retained-mlt-closure", "outcome_unknown");
        return "outcome_unknown";
      }
      throw Error("Unexpected native action");
    } };
  }, { initial: boot, original: job });
  await page.goto("/");
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  const originalRow = page.getByRole("row").filter({ hasText: "render:original" });
  const otherRow = page.getByRole("row").filter({ hasText: "render:other" });
  const originalReceipt = originalRow.getByRole("button", { name: "Open receipt for MLT render. Reference render:original", exact: true });
  const otherReceipt = otherRow.getByRole("button", { name: "Open receipt for MLT render. Reference render:other", exact: true });
  await originalReceipt.press("Enter");
  const close = originalRow.getByRole("button", { name: "Request MLT project closure" });
  await expect(close).toBeEnabled();
  expect(await page.evaluate(() => Reflect.get(window, "__MLT_CLOSE__"))).toEqual([]);
  await close.click();
  await expect(originalRow.getByRole("status").filter({ hasText: "Semwright Broker approval console" })).toBeVisible();
  await otherReceipt.press("Enter");
  await expect(otherRow.getByRole("button", { name: "Request MLT project closure" })).toBeDisabled();
  await expect(otherRow.getByRole("status")).toHaveCount(0);
  await page.waitForFunction(() => typeof Reflect.get(window, "__FINISH_MLT_CLOSE__") === "function");
  await page.evaluate(() => Reflect.get(window, "__FINISH_MLT_CLOSE__")());
  await originalReceipt.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Closure could not be confirmed" })).toBeVisible();
  await expect(close).toBeDisabled();
  const scope = { project_id: boot.project.id, generation: boot.project.generation, revision: boot.project.revision };
  expect(await page.evaluate(() => Reflect.get(window, "__MLT_CLOSE__"))).toEqual([
    ["issue_effect_grant", { ...scope, effect: "close_mlt_project", subject: job.root_request_id }],
    ["close_original_mlt_project", { ...scope, root_request_id: job.root_request_id, effect_grant: "test-owner-grant" }],
  ]);

  await page.reload();
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  await originalReceipt.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Closure could not be confirmed" })).toBeVisible();
  await expect(close).toBeDisabled();
  expect(await page.evaluate(() => Reflect.get(window, "__MLT_CLOSE__"))).toEqual([]);
});
