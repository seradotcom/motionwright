import { expect,test,type Page } from "./support/selectedSyntheticProject";
import { setStudioAppearance } from "./support/studioAppearance";
import { fixtureBootstrap } from "../src/fixture";
import { reviewableOtioProject,sampleOtioPreview } from "../src/otioCutReviewTestFixtures";

const project=reviewableOtioProject();
const proposal=sampleOtioPreview(project);

async function openStation(page:Page){
  await page.goto("/");
  await page.getByRole("button",{name:"Deliver",exact:true}).click();
  await expect(page.getByRole("region",{name:"OTIO owner cut review"})).toBeVisible();
  await page.getByText("Use a proposal file instead",{exact:true}).click();
}

test("browser demo cannot admit a forged cut or mutate the active project",async({page})=>{
  await openStation(page);
  const source=page.getByLabel("OTIO imported cut preview JSON");
  await source.fill(JSON.stringify(proposal));
  await page.getByRole("button",{name:"Review bounded changes"}).click();
  await expect(page.locator(".otio-cut-review [role=alert]")).toContainText("Resolve existing creative review");
  await expect(page.getByRole("button",{name:/Commit reviewed OTIO cut/})).toHaveCount(0);
  await expect(page.getByText(/Browser demo: proposals can be inspected, never committed/)).toBeVisible();
});

test("owner reviews explicit native changes and accepts one project transaction",async({page},info)=>{
  const boot=structuredClone(fixtureBootstrap);
  boot.project=structuredClone(project);
  boot.native_sdk.mode="tauri";
  await page.addInitScript(({boot})=>{
    const runtime=window as unknown as {
      __TAURI_INTERNALS__:{invoke:(name:string,args?:Record<string,unknown>)=>Promise<unknown>};
      __OTIO_ACCEPTANCE_CALLS__:Array<{name:string;args?:Record<string,unknown>}>;
    };
    let snapshot=structuredClone(boot.project);
    const calls:Array<{name:string;args?:Record<string,unknown>}>=[];
    runtime.__OTIO_ACCEPTANCE_CALLS__=calls;
    runtime.__TAURI_INTERNALS__={invoke:async(name,args)=>{
      calls.push({name,args});
      if (name === "bootstrap" || name === "project_projection_head" || name === "open_project") {
        return window.__SYNTHETIC_PROJECT_READ__(name, args, {...boot,project:structuredClone(snapshot)});
      }
      if(name==="issue_effect_grant")return {token:"test-only-non-authoritative-grant"};
      if(name==="apply_change"){
        const request=args?.request as {
          project_id:string;generation:string;revision:number;
          change:{type:string;review:{preview:{
            proposed_scene_order:string[];
            native_change_proposals:Array<{type:string;scene_id:string;duration?:{num:string;den:string}}>;
          }}}
        };
        if(request.project_id!==snapshot.id ||
           request.generation!==snapshot.generation || request.revision!==snapshot.revision)
          throw new Error("Synthetic source revision changed");
        if(request.change.type!=="apply_otio_owner_cut_review")
          throw new Error("Unadmitted change type");
        const p=request.change.review.preview;
        snapshot.scenes=p.proposed_scene_order.map(id=>snapshot.scenes.find(scene=>scene.id===id)!);
        for(const edit of p.native_change_proposals){
          if(edit.type==="set_scene_duration"){
            const scene=snapshot.scenes.find(scene=>scene.id===edit.scene_id)!;
            scene.duration=edit.duration!;
          }
        }
        snapshot.revision++;
        return structuredClone(snapshot);
      }
      throw new Error("Synthetic desktop did not implement "+name);
    }};
  },{boot});
  await page.setViewportSize({width:390,height:844});
  await openStation(page);
  const station=page.getByRole("region",{name:"OTIO owner cut review"});
  await page.getByRole("link",{name:"OTIO cut review",exact:true}).press("Enter");
  await expect(station).toBeFocused();
  await expect(station.getByRole("heading",{name:"OTIO cut review",exact:true})).toBeInViewport();
  const rev=await page.locator(".revision-chip").innerText();
  await page.getByLabel("OTIO imported cut preview JSON").fill(JSON.stringify(proposal));
  const change=page.getByRole("button",{name:/Commit reviewed OTIO cut/});
  await expect(change).toHaveCount(0);
  await page.getByRole("button",{name:"Review bounded changes"}).click();
  const preview=page.getByRole("region",{name:"OTIO proposed revision"});
  const heading=preview.getByRole("heading",{name:"Proposed cut",exact:true});
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(page.getByLabel("Exact supported OTIO edits")).toContainText("End-trim");
  await expect(page.locator(".revision-chip")).toHaveText(rev);
  await expect(change).toBeDisabled();
  await page.getByLabel("OTIO reviewer declaration").fill("Owner test-only identity");
  await page.getByLabel("OTIO review rationale").fill("Accept original reordering and tail trim, never NLE media or effects");
  const originalSource = page.getByLabel("OTIO imported cut preview JSON");
  const inspect = station.getByRole("button", {name:"Review bounded changes"});
  await preview.getByRole("button", {name:"Discard proposal"}).press("Enter");
  await expect(inspect).toBeFocused();
  await expect(inspect).toBeInViewport();
  await expect(station.getByRole("status").filter({hasText:"Proposal discarded."})).toBeInViewport();
  await expect(originalSource).toHaveValue(JSON.stringify(proposal));
  await expect(page.locator(".revision-chip")).toHaveText(rev);
  await inspect.press("Enter");
  await expect(heading).toBeFocused();
  await expect(page.getByLabel("OTIO reviewer declaration")).toHaveValue("Owner test-only identity");
  await expect(page.getByLabel("OTIO review rationale")).toHaveValue("");

  const alternate = structuredClone(proposal);
  const trim = alternate.native_change_proposals.find(operation=>operation.type==="set_scene_duration");
  if (!trim || trim.type!=="set_scene_duration") throw new Error("Expected a source trim");
  trim.duration = {num:"7",den:"1"};
  await page.getByLabel("OTIO review rationale").fill("This reason belongs to the earlier cut");
  await station.getByLabel("OTIO bridge proposal JSON file").setInputFiles({
    name:"alternate-otio.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(alternate)),
  });
  await expect(heading).toBeFocused();
  await expect(page.getByLabel("OTIO review rationale")).toHaveValue("");
  await preview.getByRole("button", {name:"Discard proposal"}).press("Enter");
  await expect(station.getByLabel("OTIO bridge proposal JSON file")).toBeFocused();
  await expect(originalSource).toHaveValue(JSON.stringify(alternate));
  await originalSource.fill(JSON.stringify(proposal));
  await inspect.click();
  await page.getByLabel("OTIO review rationale").fill("Accept the reordered scenes and final trim");

  const acceptedLosses = page.getByLabel("I accept the listed import limits.", { exact: true });
  await expect(acceptedLosses).toBeVisible();
  expect((await acceptedLosses.boundingBox())?.width).toBeLessThanOrEqual(44);
  await acceptedLosses.check();
  await expect(change).toBeDisabled(); // Existing absolute markers and voice are still present.
  await page.getByLabel(/^I accept that audio, transcript and marker times stay fixed/).check();
  await expect(change).toBeEnabled();
  const before=await page.evaluate(()=>(window as unknown as {__OTIO_ACCEPTANCE_CALLS__:Array<{name:string}>}).__OTIO_ACCEPTANCE_CALLS__);
  expect(before.filter(call=>call.name==="apply_change")).toHaveLength(0);
  await page.screenshot({path:info.outputPath("otio-owner-review-light.png"),fullPage:true});
  await setStudioAppearance(page, "dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({path:info.outputPath("otio-owner-review-dark.png"),fullPage:true});
  await change.click();
  await expect(page.locator(".revision-chip")).not.toHaveText(rev);
  const receipt=station.getByText("Reviewed cut saved as r"+(project.revision+1)+".",{exact:true});
  await expect(receipt).toBeFocused();
  await expect(receipt).toBeInViewport();
  const calls=await page.evaluate(()=>(window as unknown as {
    __OTIO_ACCEPTANCE_CALLS__:Array<{name:string;args?:Record<string,unknown>}>
  }).__OTIO_ACCEPTANCE_CALLS__);
  expect(calls.filter(call=>call.name==="apply_change")).toHaveLength(1);
  expect(calls.filter(call=>call.name==="issue_effect_grant")).toHaveLength(1);
  expect(calls.some(call => call.name !== "hyperframes_render_admission"
    && /render|provider|payment|relink|publish/.test(call.name))).toBe(false);
});

test("explicit loss confirmation does not permit a tampered OTIO scene extension",async({page})=>{
  await openStation(page);
  const forged={...proposal,native_change_proposals:[
    proposal.native_change_proposals[0],
    {type:"set_scene_duration",scene_id:project.scenes[2].id,duration:{num:"20",den:"1"}},
  ]};
  await page.getByLabel("OTIO imported cut preview JSON").fill(JSON.stringify(forged));
  await page.getByRole("button",{name:"Review bounded changes"}).click();
  await expect(page.locator(".otio-cut-review [role=alert]")).toBeVisible();
  await expect(page.getByRole("button",{name:/Commit reviewed OTIO cut/})).toHaveCount(0);
});

test("runtime checks and folder choices preserve the scoped OTIO inspection rules", async ({page}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const boot = {...structuredClone(fixtureBootstrap), project: structuredClone(project)};
  boot.native_sdk.mode = "tauri";
  await page.addInitScript(({boot}) => {
    const runtime = window as unknown as {
      __TAURI_INTERNALS__: {invoke: (name: string, args?: Record<string, unknown>) => Promise<unknown>};
      __OTIO_INSPECTIONS__: number;
      __OTIO_FOLDER_CHOICES__: number;
      __OTIO_RUNTIME_CHECKS__: number;
      __OTIO_PREVIEW_GRANTS__: number;
    };
    runtime.__OTIO_INSPECTIONS__ = 0;
    runtime.__OTIO_FOLDER_CHOICES__ = 0;
    runtime.__OTIO_RUNTIME_CHECKS__ = 0;
    runtime.__OTIO_PREVIEW_GRANTS__ = 0;
    runtime.__TAURI_INTERNALS__ = {invoke: async (name, args) => {
      if (name === "bootstrap" || name === "project_projection_head" || name === "open_project") {
        return window.__SYNTHETIC_PROJECT_READ__(name, args, boot);
      }
      if (name === "check_otio_media_runtime") {
        runtime.__OTIO_RUNTIME_CHECKS__++;
        if (runtime.__OTIO_RUNTIME_CHECKS__ === 1) {
          throw "OTIO bridge preflight unavailable: Install protected Python and ffprobe.";
        }
        return null;
      }
      if (name === "choose_bundle_export_destination") {
        const request = args?.request as {project_id: string; generation: string; revision: number};
        if (args?.kind !== "otio_media" || request.project_id !== boot.project.id
            || request.generation !== boot.project.generation || request.revision !== boot.project.revision) {
          throw new Error("Expected the current project and OTIO destination mode");
        }
        return "/Users/owner/Documents/Edición final.otio-bundle";
      }
      if (name === "choose_otio_media_bundle_folder") {
        const request = args?.request as {project_id: string; generation: string; revision: number};
        if (request.project_id !== boot.project.id || request.generation !== boot.project.generation
            || request.revision !== boot.project.revision) {
          throw new Error("Folder choice used a different project revision");
        }
        runtime.__OTIO_FOLDER_CHOICES__++;
        return runtime.__OTIO_FOLDER_CHOICES__ === 1 ? null : "E:/Original cuts/Edición final";
      }
      if (name === "issue_effect_grant") {
        return {token: "synthetic-grant-" + ++runtime.__OTIO_PREVIEW_GRANTS__};
      }
      if (name === "read_otio_bridge_status") {
        const request = args?.request as {project_id: string; generation: string; revision: number};
        if (request.project_id !== boot.project.id || request.generation !== boot.project.generation ||
            request.revision !== boot.project.revision) throw new Error("Status read used another saved project");
        if (sessionStorage.getItem("synthetic-otio-read-unavailable")) throw new Error("Status read unavailable");
        return JSON.parse(sessionStorage.getItem("synthetic-pending-otio") ?? "[]");
      }
      if (name === "preview_otio_media_cut") {
        runtime.__OTIO_INSPECTIONS__++;
        if (runtime.__OTIO_INSPECTIONS__ === 1) {
          throw "OTIO bridge preflight unavailable: Python 3 or ffprobe is missing.";
        }
        const request = args?.request as {edited_file: string; effect_grant: string};
        if (request.edited_file !== "edited.otio"
            || request.effect_grant !== "synthetic-grant-" + runtime.__OTIO_INSPECTIONS__) {
          throw new Error("Each explicit preview must retain its file selection and use a fresh grant");
        }
        if (runtime.__OTIO_INSPECTIONS__ === 2) {
          throw "OTIO bridge preflight unavailable: The selected edited OTIO file could not be read safely. Check the name and save the file inside the original bundle.";
        }
        const original = {
          schema: "motionwright.otio-bridge-unsettled/1", certainty: "outcome_unknown",
          operation: "preview", project_id: boot.project.id, generation: boot.project.generation,
          revision: boot.project.revision, attempt_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
          workspace_name: ".motionwright-otio-preview-original", message: "Confirmed only as unsettled.",
        };
        sessionStorage.setItem("synthetic-pending-otio", JSON.stringify([original]));
        throw original;
      }
      throw new Error("Synthetic desktop did not implement " + name);
    }};
  }, {boot});
  await openStation(page);
  const check = page.getByRole("button", {name: "Check OTIO runtime files"});
  await check.click();
  await expect(page.getByRole("alert").filter({hasText: "Install protected Python and ffprobe."})).toBeVisible();
  await check.click();
  await expect(page.getByText("Protected Python and ffprobe files passed the runtime check.")).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_INSPECTIONS__"))).toBe(0);
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_PREVIEW_GRANTS__"))).toBe(0);
  await page.getByText("Export a bundle for another editor", {exact: true}).click();
  await page.getByRole("button", {name: "Choose OTIO export destination", exact: true}).click();
  await expect(page.getByLabel("New OTIO media bundle destination")).toHaveValue("/Users/owner/Documents/Edición final.otio-bundle");
  await expect(page.getByRole("button", {name: "Export original media-bound OTIO bundle"})).toBeDisabled();
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_PREVIEW_GRANTS__"))).toBe(0);
  const folder = page.getByLabel("Original OTIO media bundle folder");
  await folder.fill("/owner/original-bundle");
  const chooser = page.getByRole("button", {name: "Choose OTIO bundle folder"});
  await chooser.click();
  await expect(chooser).toBeEnabled();
  await expect(folder).toHaveValue("/owner/original-bundle");
  await chooser.click();
  await expect(folder).toHaveValue("E:/Original cuts/Edición final");
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_PREVIEW_GRANTS__"))).toBe(0);
  const inspect = page.getByRole("button", {name: "Preview edited OTIO with verified media"});
  const selectedFolder = await folder.inputValue();
  const error = page.locator(".otio-cut-review [role=alert]");
  const readAttempts = page.getByRole("button", { name: "Read retained OTIO attempts", exact: true });
  const lateAttempt = {
    schema: "motionwright.otio-bridge-unsettled/1", certainty: "outcome_unknown",
    operation: "preview", project_id: boot.project.id, generation: boot.project.generation,
    revision: boot.project.revision, attempt_id: "22222222-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    workspace_name: ".motionwright-otio-preview-retained", message: "The original process closure is unconfirmed.",
  };
  await expect(inspect).toBeEnabled();
  await page.evaluate(attempt => sessionStorage.setItem("synthetic-pending-otio", JSON.stringify([attempt])), lateAttempt);
  await inspect.press("Enter");
  await expect(error).toContainText("OTIO preview is paused");
  await expect(readAttempts).toBeFocused();
  await expect(folder).toHaveValue(selectedFolder);
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_PREVIEW_GRANTS__"))).toBe(0);
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_INSPECTIONS__"))).toBe(0);

  await page.evaluate(() => {
    sessionStorage.removeItem("synthetic-pending-otio");
    sessionStorage.setItem("synthetic-otio-read-unavailable", "1");
  });
  await readAttempts.press("Enter");
  await expect(page.getByText("Saved OTIO attempts could not be checked.", { exact: true })).toBeVisible();
  await expect(inspect).toBeDisabled();
  await page.evaluate(() => sessionStorage.removeItem("synthetic-otio-read-unavailable"));
  await readAttempts.press("Enter");
  await expect(inspect).toBeEnabled();

  await inspect.click();
  await expect(error).toContainText("Python 3 or ffprobe is missing.");
  await expect(inspect).toBeEnabled();
  await inspect.click();
  await expect(error).toContainText("Check the name and save the file inside the original bundle.");
  await expect(inspect).toBeEnabled();
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_INSPECTIONS__"))).toBe(2);
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_PREVIEW_GRANTS__"))).toBe(2);
  await inspect.click();
  await expect(error).toContainText("OTIO preview is paused");
  await expect(readAttempts).toBeFocused();
  const diagnosticFolder = error.getByText(".motionwright-otio-preview-original", { exact: true });
  await expect(diagnosticFolder).toBeHidden();
  await error.getByText("Attempt details", { exact: true }).press("Enter");
  await expect(diagnosticFolder).toBeVisible();
  await expect(inspect).toBeDisabled();
  await folder.fill("/owner/another-bundle");
  await expect(inspect).toBeDisabled();
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_INSPECTIONS__"))).toBe(3);

  await page.setViewportSize({ width: 320, height: 568 });
  await openStation(page);
  const heading = page.getByRole("region", { name: "OTIO owner cut review" }).locator(".portable-heading").first();
  expect(await heading.evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(
    await heading.evaluate(element => element.clientWidth));
  await expect(error).toContainText("OTIO preview is paused");
  await error.getByText("Attempt details", { exact: true }).press("Enter");
  await expect(error.getByText("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", { exact: true })).toBeVisible();
  await expect(error).toBeInViewport();
  await folder.fill("/owner/another-bundle");
  await expect(inspect).toBeDisabled();
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_PREVIEW_GRANTS__"))).toBe(0);
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_INSPECTIONS__"))).toBe(0);
});
