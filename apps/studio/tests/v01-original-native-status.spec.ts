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
  original_provider_observation_available: true,
  provider_generation: null,
  progress: null,
  artifact_available: false,
  result_available: false,
  last_observation: "outcome_unknown",
});

test("owner explicitly observes only original native job; no render restart or forged media success", async ({page}) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const job = jobFixture(boot);
  await page.addInitScript(({initial, job}) => {
    const app = window as unknown as {
      __TAURI_INTERNALS__: {invoke: (command:string,args?:Record<string,unknown>)=>Promise<unknown>};
      __OWNER_STATUS__: {reads:number;forbidden:string[];requests:Array<Record<string,unknown>>;observations:number};
      __FINISH_OWNER_STATUS__?: (error?: string) => void;
    };
    app.__OWNER_STATUS__={reads:0,forbidden:[],requests:[],observations:job.local_observations};
    app.__TAURI_INTERNALS__={invoke:async(command,args)=>{
      if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
        return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(initial));
      }
      if(command==="production_jobs")return [{...job, local_observations: app.__OWNER_STATUS__.observations}];
      if(command==="read_original_native_job_status"){
        app.__OWNER_STATUS__.reads++;
        const request=args?.request as Record<string,unknown>;
        app.__OWNER_STATUS__.requests.push(request);
        if(request.job_ref!==job.job_ref || request.project_id!==initial.project.id)
          throw Error("Unknown owner job");
        if(app.__OWNER_STATUS__.reads > 1) {
          await new Promise<void>((resolve, reject) => {
            app.__FINISH_OWNER_STATUS__ = (error) => {
              delete app.__FINISH_OWNER_STATUS__;
              if(error) reject(Error(error));
              else resolve();
            };
          });
        }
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
      app.__OWNER_STATUS__.forbidden.push(command);
      throw Error("No mutation or other command in owner status inspection");
    }};
  }, {initial:boot,job});
  await page.goto("/");
  await page.getByRole("button",{name:"Jobs",exact:true}).click();
  const row=page.getByRole("row").filter({hasText:job.job_ref});
  await expect(row).toContainText("OUTCOME UNKNOWN");
  const button=row.getByRole("button",{name:"Check original native job status"});
  await expect(button).toBeEnabled();
  const before=await page.locator(".revision-chip").first().innerText();
  const originalStatus=row.getByRole("status",{name:"Original native job status observation"});
  await expect(originalStatus).toHaveCount(0);
  await button.click();
  await expect(originalStatus).toContainText("succeeded unverified");
  await expect(originalStatus).toContainText("no result, verified pixels");
  await expect(row).toContainText("OUTCOME UNKNOWN");
  await expect(page.locator(".revision-chip").first()).toHaveText(before);
  const refresh = page.getByRole("button", {name:"Refresh production receipts"});
  await refresh.click();
  await expect(refresh).toBeEnabled();
  await expect(originalStatus).toContainText("succeeded unverified");

  await page.evaluate(() => { Reflect.get(window, "__OWNER_STATUS__").observations = 3; });
  await refresh.click();
  await expect(row).toContainText("3 observations");
  await expect(originalStatus).toHaveCount(0);
  await expect(row).toContainText("OUTCOME UNKNOWN");

  for (const [observations, error] of [[4, undefined], [5, "status unavailable"]] as const) {
    await button.click();
    await page.waitForFunction(() => typeof Reflect.get(window, "__FINISH_OWNER_STATUS__") === "function");
    await page.evaluate((count) => { Reflect.get(window, "__OWNER_STATUS__").observations = count; }, observations);
    await refresh.click();
    await expect(row).toContainText(observations + " observations");
    await page.evaluate((failure) => Reflect.get(window, "__FINISH_OWNER_STATUS__")(failure), error);
    await expect(button).toBeEnabled();
    await expect(originalStatus).toHaveCount(0);
    await expect(page.getByLabel("Original native status read not confirmed")).toHaveCount(0);
  }

  const info=await page.evaluate(()=>(
    window as unknown as {__OWNER_STATUS__:{reads:number;forbidden:string[];requests:Array<Record<string,unknown>>}}
  ).__OWNER_STATUS__);
  expect(info.reads).toBe(3);
  expect(info.forbidden).toEqual([]);
  const expected = {
    project_id:boot.project.id,generation:boot.project.generation,
    revision:boot.project.revision,job_ref:job.job_ref,
  };
  expect(info.requests).toEqual([expected, expected, expected]);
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
  await page.getByRole("button",{name:"Jobs",exact:true}).click();
  await page.getByRole("button",{name:"Check original native job status"}).click();
  await expect(page.getByLabel("Original native status read not confirmed")).toContainText(
    "Original read-only status was not confirmed"
  );
  await expect(page.getByRole("table",{name:"Canonical production job receipts"})).toContainText("OUTCOME UNKNOWN");
  await expect(page.getByRole("status",{name:"Original native job status observation"})).toHaveCount(0);
});

test("historical, other-provider and browser-only jobs cannot trigger original status read",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:"Jobs",exact:true}).click();
  await expect(page.getByRole("button",{name:"Check original native job status"})).toHaveCount(0);
});

test("Jobs retains current cold receipts when provider observation has no admission", async ({ page }) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const job = { ...jobFixture(boot), provider_generation: 7, original_provider_observation_available: undefined };
  await page.addInitScript(({ initial, original }) => {
    const app = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
    };
    app.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      if (command === "bootstrap" || command === "project_projection_head" || command === "open_project")
        return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(initial));
      if (command === "production_jobs") return [
        original,
        { ...original, provider: "driver:manim-community", job_ref: "cold-manim-original", root_request_id: "cold-manim-start" },
      ];
      sessionStorage.setItem("cold-unexpected-command", command);
      throw Error("Unexpected command");
    }};
  }, { initial: boot, original: job });

  await page.goto("/");
  await page.getByRole("button", { name: "Jobs", exact: true }).click();
  const ledger = page.getByRole("table", { name: "Canonical production job receipts" });
  await expect(ledger.getByTitle(job.job_ref, { exact: true })).toBeVisible();
  await expect(ledger.getByTitle("cold-manim-original", { exact: true })).toBeVisible();
  await expect(ledger.getByRole("button", { name: "Check original native job status" })).toHaveCount(0);
  await page.getByRole("button", { name: "Refresh production receipts" }).click();
  await expect(ledger).toContainText("OUTCOME UNKNOWN");
  expect(await page.evaluate(() => sessionStorage.getItem("cold-unexpected-command"))).toBe(null);
});

for (const result of ["requested", "lost", "declined"] as const) {
  test(`original Motion Canvas cancellation preserves ${result} without restarting the renderer`, async ({ page }) => {
    const boot = structuredClone(fixtureBootstrap);
    boot.native_sdk.mode = "tauri";
    const job = { ...jobFixture(boot), state: "running", provider_generation: 7 };
    await page.addInitScript(({ initial, original, result }) => {
      const app = window as unknown as {
        __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
      };
      app.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
        if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
          return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(initial));
        }
        if (command === "production_jobs") {
          const state = sessionStorage.getItem("fixture-runtime-state");
          return [{ ...original, ...(state ? {
            state, motion_cancellation_attempted: true, cancellation_requested: state === "cancel_requested",
          } : {}) }];
        }
        if (command === "cancel_original_motion_job") {
          const request = args?.request as Record<string, unknown>;
          const prior = JSON.parse(sessionStorage.getItem("fixture-cancel-invokes") ?? "[]") as unknown[];
          sessionStorage.setItem("fixture-cancel-invokes", JSON.stringify([...prior, request]));
          const retainedKey = "motionwright:motion-cancel:v1:" + JSON.stringify([
            request.project_id, request.generation, request.revision, request.root_request_id,
          ]);
          if (localStorage.getItem(retainedKey) !== request.attempt_id) throw Error("Dispatch was not fenced.");
          if (result === "declined") throw {
            ...request, kind: "motion_cancel_not_dispatched", message: "The cancellation was declined before dispatch.",
          };
          if (result === "lost") throw Error("IPC disconnected without an acknowledgement.");
          sessionStorage.setItem("fixture-runtime-state", "cancel_requested");
          return "requested";
        }
        if (command === "read_original_native_job_status") {
          sessionStorage.setItem("fixture-status-invokes",
            String(Number(sessionStorage.getItem("fixture-status-invokes") ?? "0") + 1));
          return {
            schema: "motionwright.v01-owner-native-status/1", job_ref: original.job_ref,
            provider_state: sessionStorage.getItem("fixture-original-provider-state") ?? "rendering",
            diagnostic: "original_native_job_status_read_only",
            provider_generation_matches_original_start: sessionStorage.getItem("fixture-foreign-provider-generation") !== "true",
            source_authority_checked: true,
            broker_observed: true, read_only: true,
            native_result_verified: false, output_bytes_verified: false, automatic_retry_permitted: false,
          };
        }
        sessionStorage.setItem("fixture-unexpected-command", command);
        throw Error("Unexpected command");
      }};
    }, { initial: boot, original: job, result });
    const openJobs = () => page.getByRole("button", { name: "Jobs", exact: true }).click();
    const row = page.getByRole("row").filter({ hasText: job.job_ref });
    const cancel = row.getByRole("button", { name: "Request render cancellation" });
    await page.goto("/");
    await openJobs();
    await cancel.click();
    if (result === "requested") {
      await expect(row).toContainText("CANCEL REQUESTED");
      await expect(row).not.toContainText("CANCELLED");
      await expect(cancel).toHaveCount(0);
      await expect(row).toContainText("The original renderer has not confirmed termination.");
      await page.evaluate(() => {
        sessionStorage.setItem("fixture-original-provider-state", "cancelled_unverified");
        sessionStorage.setItem("fixture-foreign-provider-generation", "true");
      });
      const checkStatus = row.getByRole("button", { name: "Check original native job status" });
      const observation = row.getByRole("status", { name: "Original native job status observation" });
      await checkStatus.click();
      await expect(observation).toContainText("Broker observation: unknown.");
      await expect(row).toContainText("The original renderer has not confirmed termination.");
      await page.evaluate(() => sessionStorage.removeItem("fixture-foreign-provider-generation"));
      await checkStatus.click();
      await expect(observation).toContainText("cancelled unverified");
      await expect(row).toContainText("Saved receipt · CANCEL REQUESTED");
      await expect(row).not.toContainText("The original renderer has not confirmed termination.");
      await expect(row).not.toContainText("Cancellation is not confirmed");
      await expect(cancel).toHaveCount(0);
      await page.evaluate(() => sessionStorage.setItem("fixture-runtime-state", "cancelled"));
      await page.getByRole("button", { name: "Refresh production receipts" }).click();
      await expect(row).toContainText("CANCELLED");
    } else if (result === "lost") {
      await expect(row).toContainText("Cancellation outcome is unknown");
      await page.reload();
      await openJobs();
      await expect(cancel).toBeDisabled();
      await page.evaluate(() => sessionStorage.setItem("fixture-runtime-state", "outcome_unknown"));
      await page.getByRole("button", { name: "Refresh production receipts" }).click();
      await row.getByRole("button", { name: "Check original native job status" }).click();
      await expect(row.getByRole("status", { name: "Original native job status observation" })).toContainText("rendering");
      await expect(row).toContainText("OUTCOME UNKNOWN");
      await expect(cancel).toHaveCount(0);
      expect(await page.evaluate(() => sessionStorage.getItem("fixture-status-invokes"))).toBe("1");
    } else {
      await expect(page.getByRole("alert")).toContainText("The cancellation was declined before dispatch.");
      await expect(cancel).toBeEnabled();
      await page.reload();
      await openJobs();
      await expect(cancel).toBeEnabled();
    }
    const calls = await page.evaluate(() => ({
      cancel: JSON.parse(sessionStorage.getItem("fixture-cancel-invokes") ?? "[]"),
      unexpected: sessionStorage.getItem("fixture-unexpected-command"),
    }));
    expect(calls.cancel).toEqual([{
      project_id: boot.project.id, generation: boot.project.generation, revision: boot.project.revision,
      root_request_id: job.root_request_id, job_ref: job.job_ref, attempt_id: expect.any(String),
    }]);
    expect(calls.unexpected).toBe(null);
  });
}

test("Manim cancellation handles a lost reply and accepts only the original terminal receipt", async ({ page }) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const job = {
    ...jobFixture(boot), state: "running", provider_generation: 7,
    provider: "driver:manim-community", job_ref: "manim-0123456789abcdef0123456789abcdef",
    root_request_id: "hybrid-manim:start",
  };
  await page.addInitScript(({ initial, original }) => {
    const app = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
    };
    app.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
        return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(initial));
      }
      if (command === "production_jobs") {
        const state = sessionStorage.getItem("manim-fixture-state");
        return [
          { ...original, ...(state ? {
            state, manim_cancellation_attempted: true, cancellation_requested: state === "cancel_requested",
          } : {}) },
          { ...original, job_ref: "manim-historical", root_request_id: "historical:start", applicability: "stale" },
        ];
      }
      if (command === "cancel_original_manim_job") {
        const request = args?.request as Record<string, unknown>;
        const retainedKey = "motionwright:manim-cancel:v1:" + JSON.stringify([
          request.project_id, request.generation, request.revision, request.root_request_id,
        ]);
        if (localStorage.getItem(retainedKey) !== request.attempt_id) throw Error("Manim dispatch was not fenced.");
        const requests = JSON.parse(sessionStorage.getItem("manim-fixture-calls") ?? "[]") as unknown[];
        sessionStorage.setItem("manim-fixture-calls", JSON.stringify([...requests, request]));
        throw Error("IPC disconnected without an acknowledgement.");
      }
      if (command === "read_original_native_job_status") {
        const request = args?.request as Record<string, unknown>;
        sessionStorage.setItem("manim-fixture-status", JSON.stringify(request));
        return {
          schema: "motionwright.v01-owner-native-status/1", job_ref: original.job_ref,
          provider_state: "cancelled_unverified", diagnostic: "original_native_job_status_read_only",
          provider_generation_matches_original_start: request.renderer === "manim_community",
          source_authority_checked: true, broker_observed: true, read_only: true,
          native_result_verified: false, output_bytes_verified: false, automatic_retry_permitted: false,
        };
      }
      sessionStorage.setItem("manim-unexpected-command", command);
      throw Error("Unexpected command");
    }};
  }, { initial: boot, original: job });

  const openJobs = () => page.getByRole("button", { name: "Jobs", exact: true }).click();
  const row = page.getByRole("row").filter({ has: page.getByTitle(job.job_ref, { exact: true }) });
  const cancel = page.getByRole("button", { name: "Request render cancellation" });
  await page.goto("/");
  await openJobs();
  await expect(cancel).toHaveCount(1);
  await cancel.click();
  await expect(row).toContainText("Cancellation outcome is unknown");
  await page.reload();
  await openJobs();
  await expect(cancel).toBeDisabled();
  const refresh = page.getByRole("button", { name: "Refresh production receipts" });
  await page.evaluate(() => sessionStorage.setItem("manim-fixture-state", "cancel_requested"));
  await refresh.click();
  await expect(row).toContainText("CANCEL REQUESTED");
  await expect(row).not.toContainText("CANCELLED");
  await expect(cancel).toHaveCount(0);
  await row.getByRole("button", { name: "Check original native job status" }).click();
  await expect(row.getByRole("status", { name: "Original native job status observation" })).toContainText("cancelled unverified");
  await expect(row).toContainText("Saved receipt · CANCEL REQUESTED");
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("manim-fixture-status") ?? "null"))).toEqual({
    project_id: boot.project.id, generation: boot.project.generation, revision: boot.project.revision,
    job_ref: job.job_ref, renderer: "manim_community",
  });
  await page.evaluate(() => sessionStorage.setItem("manim-fixture-state", "cancelled"));
  await refresh.click();
  await expect(row).toContainText("CANCELLED");
  await expect(row).toContainText("The original renderer confirmed cancellation.");
  await expect(cancel).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("manim-fixture-calls") ?? "[]"))).toEqual([{
    project_id: boot.project.id, generation: boot.project.generation, revision: boot.project.revision,
    root_request_id: job.root_request_id, job_ref: job.job_ref, attempt_id: expect.any(String),
  }]);
  expect(await page.evaluate(() => sessionStorage.getItem("manim-unexpected-command"))).toBe(null);
});

test("MLT cancellation uses only an eligible original and fences a lost reply through reload", async ({ page }) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const job = {
    ...jobFixture(boot), provider: "driver:mlt-video", job_ref: "render:original",
    root_request_id: "take:mlt:render-start", state: "running", provider_generation: 7,
    mlt_cancellation_eligible: true,
  };
  await page.addInitScript(({ initial, original }) => {
    const app = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
    };
    app.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      if (command === "bootstrap" || command === "project_projection_head" || command === "open_project")
        return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(initial));
      if (command === "production_jobs") {
        const state = sessionStorage.getItem("mlt-render-fixture-state");
        return [
          { ...original, ...(state ? {
            state, mlt_cancellation_eligible: false, mlt_cancellation_attempted: true,
            cancellation_requested: state === "cancel_requested",
          } : {}) },
          { ...original, job_ref: "render:legacy", root_request_id: "legacy:render-start", mlt_cancellation_eligible: false },
          { ...original, job_ref: "render:historical", root_request_id: "older:render-start", applicability: "stale" },
        ];
      }
      if (command === "cancel_original_mlt_render_job") {
        const request = args?.request as Record<string, unknown>;
        const key = "motionwright:mlt-cancel:v1:" + JSON.stringify([
          request.project_id, request.generation, request.revision, request.root_request_id,
        ]);
        if (localStorage.getItem(key) !== request.attempt_id) throw Error("MLT dispatch was not fenced.");
        const requests = JSON.parse(sessionStorage.getItem("mlt-render-fixture-calls") ?? "[]") as unknown[];
        sessionStorage.setItem("mlt-render-fixture-calls", JSON.stringify([...requests, request]));
        throw Error("IPC disconnected without an acknowledgement.");
      }
      sessionStorage.setItem("mlt-render-unexpected-command", command);
      throw Error("Unexpected command");
    }};
  }, { initial: boot, original: job });

  const openJobs = () => page.getByRole("button", { name: "Jobs", exact: true }).click();
  const row = page.getByRole("row").filter({ has: page.getByTitle(job.job_ref, { exact: true }) });
  const cancel = page.getByRole("button", { name: "Request render cancellation", exact: true });
  const refresh = page.getByRole("button", { name: "Refresh production receipts" });
  await page.goto("/");
  await openJobs();
  await expect(cancel).toHaveCount(1);
  await row.getByRole("button", { name: "Request render cancellation", exact: true }).click();
  await expect(row.getByRole("status")).toContainText("Cancellation outcome is unknown");
  await page.reload();
  await openJobs();
  await expect(cancel).toBeDisabled();

  await page.evaluate(() => sessionStorage.setItem("mlt-render-fixture-state", "cancel_requested"));
  await refresh.click();
  await expect(row).toContainText("CANCEL REQUESTED");
  await expect(row).not.toContainText("CANCELLED");
  await expect(cancel).toHaveCount(0);

  await page.evaluate(() => sessionStorage.setItem("mlt-render-fixture-state", "cancelled"));
  await refresh.click();
  await expect(row).toContainText("The original renderer confirmed cancellation.");
  await expect(cancel).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("mlt-render-fixture-calls") ?? "[]"))).toEqual([{
    project_id: boot.project.id, generation: boot.project.generation, revision: boot.project.revision,
    root_request_id: job.root_request_id, job_ref: job.job_ref, attempt_id: expect.any(String),
  }]);
  expect(await page.evaluate(() => sessionStorage.getItem("mlt-render-unexpected-command"))).toBe(null);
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
  await page.getByRole("button", { name: "Jobs", exact: true }).click();
  const originalRow = page.getByRole("row").filter({ hasText: "render:original" });
  const otherRow = page.getByRole("row").filter({ hasText: "render:other" });
  const close = originalRow.getByRole("button", { name: "Request MLT project closure" });
  await expect(close).toBeEnabled();
  expect(await page.evaluate(() => Reflect.get(window, "__MLT_CLOSE__"))).toEqual([]);
  await close.click();
  await expect(originalRow.getByRole("status").filter({ hasText: "Semwright Broker approval console" })).toBeVisible();
  await expect(otherRow.getByRole("button", { name: "Request MLT project closure" })).toBeDisabled();
  await expect(otherRow.getByRole("status")).toHaveCount(0);
  await page.waitForFunction(() => typeof Reflect.get(window, "__FINISH_MLT_CLOSE__") === "function");
  await page.evaluate(() => Reflect.get(window, "__FINISH_MLT_CLOSE__")());
  await expect(page.getByRole("status").filter({ hasText: "Closure could not be confirmed" })).toBeVisible();
  await expect(close).toBeDisabled();
  const scope = { project_id: boot.project.id, generation: boot.project.generation, revision: boot.project.revision };
  expect(await page.evaluate(() => Reflect.get(window, "__MLT_CLOSE__"))).toEqual([
    ["issue_effect_grant", { ...scope, effect: "close_mlt_project", subject: job.root_request_id }],
    ["close_original_mlt_project", { ...scope, root_request_id: job.root_request_id,
      effect_grant: "test-owner-grant", attempt_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
    }],
  ]);

  await page.reload();
  await page.getByRole("button", { name: "Jobs", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Closure could not be confirmed" })).toBeVisible();
  await expect(close).toBeDisabled();
  expect(await page.evaluate(() => Reflect.get(window, "__MLT_CLOSE__"))).toEqual([]);
});


for (const replyLoss of ["IPC rejection", "reload before acknowledgement"]) {
  test("MLT closure stays fenced after " + replyLoss + " while allowing a known pre-dispatch rejection", async ({ page }) => {
    const boot = structuredClone(fixtureBootstrap);
    boot.native_sdk.mode = "tauri";
    const job = {
      ...jobFixture(boot), provider: "driver:mlt-video", job_ref: "render:original",
      root_request_id: "take:mlt:render-start",
      state: "succeeded", result_available: true, artifact_available: true, provider_generation: 7,
    };
    await page.addInitScript(({ initial, original }) => {
      const app = window as unknown as {
        __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
        __CLOSURE_CALLS__: string[];
        __LOSE_REPLY__?: () => void;
      };
      app.__CLOSURE_CALLS__ = [];
      let dispatches = 0;
      app.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
        if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
          return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(initial));
        }
        if (command === "production_jobs") {
          return [{ ...original, mlt_closure: {
            disposition: sessionStorage.getItem("fixture-close-receipt") ?? "confirmation_unavailable",
            retryable_attempt_id: sessionStorage.getItem("fixture-close-terminal-attempt") ?? "old-attempt",
          } }];
        }
        app.__CLOSURE_CALLS__.push(command);
        if (command === "issue_effect_grant") return { token: "test-owner-grant" };
        if (command === "close_original_mlt_project") {
          dispatches += 1;
          const request = args?.request as { attempt_id: string };
          if (dispatches === 1) throw {
            kind: "mlt_close_not_dispatched",
            attempt_id: request.attempt_id,
            project_id: initial.project.id,
            generation: original.generation,
            revision: original.revision,
            root_request_id: original.root_request_id,
            message: "Select the original Semwright production connection first.",
          };
          sessionStorage.setItem("fixture-close-sent-attempt", request.attempt_id ?? "not-sent");
          await new Promise<void>((_, reject) => { app.__LOSE_REPLY__ = () => reject(new Error("IPC reply lost")); });
        }
        throw Error("Unexpected native action");
      } };
    }, { initial: boot, original: job });

    await page.goto("/");
    const jobs = page.getByRole("button", { name: "Jobs", exact: true });
    await jobs.click();
    const close = page.getByRole("button", { name: "Request MLT project closure" });
    await close.click();
    await expect(page.getByText("Select the original Semwright production connection first.")).toBeVisible();
    await expect(close).toBeEnabled();
    await close.click();
    await page.waitForFunction(() => typeof Reflect.get(window, "__LOSE_REPLY__") === "function");
    if (replyLoss === "IPC rejection") {
      await page.evaluate(() => Reflect.get(window, "__LOSE_REPLY__")());
      await expect(page.getByText(/Closure could not be confirmed/)).toBeVisible({ timeout: 4_000 });
      await expect(close).toBeDisabled();
    }
    expect(await page.evaluate(() => Reflect.get(window, "__CLOSURE_CALLS__"))).toEqual([
      "issue_effect_grant", "close_original_mlt_project",
      "issue_effect_grant", "close_original_mlt_project",
    ]);

    await page.reload();
    await jobs.click();
    await expect(page.getByText(/Closure could not be confirmed/)).toBeVisible();
    await expect(close).toBeDisabled();
    expect(await page.evaluate(() => Reflect.get(window, "__CLOSURE_CALLS__"))).toEqual([]);

    const refresh = page.getByRole("button", { name: "Refresh production receipts" });
    if (replyLoss === "IPC rejection") {
      // A receipt that proves this exact attempt never reached the provider
      // permits another explicit request even though its IPC reply was lost.
      await page.evaluate(() => sessionStorage.setItem(
        "fixture-close-terminal-attempt", sessionStorage.getItem("fixture-close-sent-attempt") ?? "missing",
      ));
      await refresh.click();
      await expect(page.getByText(/Broker confirmation was unavailable/)).toBeVisible({ timeout: 4_000 });
      await expect(close).toBeEnabled();
    } else {
      await page.evaluate(() => sessionStorage.setItem("fixture-close-receipt", "closed"));
      await refresh.click();
      await expect(page.getByText("Native project closed. The rendered media is retained.")).toBeVisible();
      await expect(close).toBeDisabled();
    }
    expect(await page.evaluate(() => Reflect.get(window, "__CLOSURE_CALLS__"))).toEqual([]);
  });
}

test("an old Jobs permission cannot open Broker confirmation after leaving and returning", async ({ page }) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const job = {
    ...jobFixture(boot), provider: "driver:mlt-video", job_ref: "render:original",
    root_request_id: "take:mlt:render-start", mlt_closure: { disposition: null },
    state: "succeeded", result_available: true, artifact_available: true, provider_generation: 7,
  };
  await page.addInitScript(({ initial, original }) => {
    const calls: string[] = [];
    Reflect.set(window, "__MLT_CLOSE_GRANT_CALLS__", calls);
    Reflect.set(window, "__TAURI_INTERNALS__", { invoke: async (command: string, args: Record<string, unknown>) => {
      if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
        return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(initial));
      }
      if (command === "production_jobs") return [original];
      if (command === "issue_effect_grant") {
        calls.push(command);
        if (calls.length === 1) await new Promise<void>(resolve => Reflect.set(window, "__RELEASE_MLT_CLOSE_GRANT__", resolve));
        return { token: calls.length === 1 ? "old-grant" : "current-grant" };
      }
      if (command === "close_original_mlt_project") {
        const request = args.request as { effect_grant: string };
        calls.push(request.effect_grant);
        return "closed";
      }
      throw Error("Unexpected native action");
    } });
  }, { initial: boot, original: job });
  await page.goto("/");
  const jobs = page.getByRole("button", { name: "Jobs", exact: true });
  const close = page.getByRole("button", { name: "Request MLT project closure" });
  await jobs.click();
  await close.click();
  await page.waitForFunction(() => typeof Reflect.get(window, "__RELEASE_MLT_CLOSE_GRANT__") === "function");
  await page.getByRole("button", { name: "Canvas", exact: true }).click();
  await jobs.click();
  await expect(close).toBeEnabled();
  await page.evaluate(() => Reflect.get(window, "__RELEASE_MLT_CLOSE_GRANT__")());
  const calls = () => page.evaluate(() => Reflect.get(window, "__MLT_CLOSE_GRANT_CALLS__"));
  expect(await calls()).toEqual(["issue_effect_grant"]);
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith("motionwright:mlt-close:v1:")))).toEqual([]);

  await close.click();
  await expect(page.getByText("Native project closed. The rendered media is retained.")).toBeVisible();
  expect(await calls()).toEqual(["issue_effect_grant", "issue_effect_grant", "current-grant"]);
});
