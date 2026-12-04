import { expect,test,type Page } from "./support/selectedSyntheticProject";
import { fixtureBootstrap } from "../src/fixture";
import { reviewableOtioProject,sampleOtioPreview } from "../src/otioCutReviewTestFixtures";

const project=reviewableOtioProject();
const proposal=sampleOtioPreview(project);

async function openStation(page:Page){
  await page.goto("/");
  await page.getByRole("button",{name:"Deliver",exact:true}).click();
  await expect(page.getByRole("region",{name:"OTIO owner cut review"})).toBeVisible();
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
  await page.addInitScript(({boot,proposal})=>{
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
      if(name==="read_otio_bridge_status") return [];
      if(name==="issue_effect_grant"){
        const effect = (args?.request as {effect: string}).effect;
        if (effect === "import_local") return {token:"synthetic-otio-read-grant"};
        if (calls.filter(call=>call.name==="issue_effect_grant" &&
            (call.args?.request as {effect:string}).effect === "project_edit").length===1)
          throw new Error("Owner verification was refused before the cut was dispatched.");
        return {token:"test-only-non-authoritative-grant"};
      }
      if(name==="preview_otio_media_cut"){
        const request = args?.request as {edited_file: string; received_file: string; effect_grant: string};
        if (request.edited_file !== "edited.otio" || request.received_file !== "received.otio"
            || request.effect_grant !== "synthetic-otio-read-grant")
          throw new Error("Unexpected synthetic OTIO source");
        return {
          input_profile: "kdenlive-otio-pair", edited_otio_sha256: "a".repeat(64),
          received_otio_sha256: "b".repeat(64), source_project_sha256: proposal.source_project_sha256,
          media_refs_verified: proposal.media_refs_verified, preview: proposal,
          source_media_relinked: false, editor_launched: false, project_modified: false,
        };
      }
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
        const saved=structuredClone(snapshot);
        saved.scenes=p.proposed_scene_order.map(id=>saved.scenes.find(scene=>scene.id===id)!);
        saved.scenes.forEach((scene,index)=>{
          scene.start={num:String([0,9,16,24][index]),den:"1"};
        });
        for(const edit of p.native_change_proposals){
          if(edit.type==="set_scene_duration"){
            const scene=saved.scenes.find(scene=>scene.id===edit.scene_id)!;
            scene.duration=edit.duration!;
          }
        }
        saved.revision++;
        if(calls.filter(call=>call.name==="apply_change").length===1){
          saved.scenes[3].start={num:"25",den:"1"};
          return saved;
        }
        snapshot=saved;
        return structuredClone(snapshot);
      }
      throw new Error("Synthetic desktop did not implement "+name);
    }};
  },{boot,proposal});
  await openStation(page);
  const rev=await page.locator(".revision-chip").innerText();
  const original = page.getByLabel("OTIO imported cut preview JSON");
  const change=page.getByRole("button",{name:/Commit reviewed OTIO cut/});
  const reviewBounded = page.getByRole("button",{name:"Review bounded changes"});
  await page.getByLabel("Original OTIO media bundle folder").fill("E:/original-otio-bundle");
  await page.getByLabel("OTIO cut origin").selectOption("kdenlive");
  await page.getByRole("button",{name:"Preview edited OTIO with verified media"}).click();
  await expect(change).toBeVisible();
  await expect(original).not.toHaveValue("");
  const hashes = page.getByLabel("Inspected OTIO source files");
  await expect(hashes).toContainText("received.otio");
  await expect(hashes).toContainText("b".repeat(64));
  await expect(hashes).toContainText("edited.otio");
  await expect(hashes).toContainText("a".repeat(64));
  await expect(hashes).toContainText(proposal.source_project_sha256);
  await reviewBounded.click();
  await expect(hashes).toContainText("b".repeat(64));
  await expect(hashes).toContainText("a".repeat(64));
  await page.getByLabel("Edited OTIO filename in bundle").fill("another-cut.otio");
  await expect(hashes).toHaveCount(0);
  await expect(original).toHaveValue("");
  await expect(change).toHaveCount(0);
  await expect(reviewBounded).toBeDisabled();
  await original.fill(JSON.stringify(proposal));
  await reviewBounded.click();
  await expect(page.getByRole("region",{name:"OTIO proposed revision"})).toBeVisible();
  await expect(hashes).toHaveCount(0);
  await expect(page.getByLabel("Exact supported OTIO edits")).toContainText("End-trim");
  await expect(page.locator(".revision-chip")).toHaveText(rev);
  await expect(change).toBeDisabled();
  await page.getByLabel("OTIO reviewer declaration").fill("Owner test-only identity");
  await page.getByLabel("OTIO review rationale").fill("Accept original reordering and tail trim, never NLE media or effects");
  const acceptedLosses = page.getByLabel(/I reviewed and accept the listed property losses/);
  await expect(acceptedLosses).toBeVisible();
  expect((await acceptedLosses.boundingBox())?.width).toBeLessThanOrEqual(44);
  await acceptedLosses.check();
  await expect(change).toBeDisabled(); // Existing absolute markers and voice are still present.
  await page.getByLabel(/I acknowledge existing audio, transcript or marker timestamps/).check();
  const reviewer = page.getByLabel("OTIO reviewer declaration");
  const rationale = page.getByLabel("OTIO review rationale");
  await reviewer.fill("\u00e9".repeat(81));
  await expect(change).toBeDisabled({timeout: 2000});
  await expect(page.getByText(/reviewer declaration must fit in 160 UTF-8 bytes/)).toBeVisible();
  await reviewer.fill("\u00e9".repeat(80));
  await rationale.fill("Keep the first cut.\nReview the next source.");
  await expect(change).toBeDisabled({timeout: 2000});
  await expect(page.getByText(/review rationale must fit in 1,600 UTF-8 bytes/)).toBeVisible();
  await rationale.fill("Accept the source-bound tail trim.");
  await expect(change).toBeEnabled();
  const before=await page.evaluate(()=>(window as unknown as {__OTIO_ACCEPTANCE_CALLS__:Array<{name:string}>}).__OTIO_ACCEPTANCE_CALLS__);
  expect(before.filter(call=>call.name==="issue_effect_grant")).toHaveLength(1);
  expect(before.filter(call=>call.name==="apply_change")).toHaveLength(0);
  await page.screenshot({path:info.outputPath("otio-owner-review-dark.png"),fullPage:true});
  const confirmation = page.getByRole("status").filter({hasText:/Reviewed cut committed in saved revision/});
  await change.click();
  await expect(page.getByRole("region",{name:"OTIO owner cut review"}).getByRole("alert")
    .filter({hasText:/Owner verification was refused/})).toBeVisible();
  await expect(confirmation).toHaveCount(0);
  await expect(original).toHaveValue(JSON.stringify(proposal));
  await expect(page.locator(".revision-chip")).toHaveText(rev);

  await change.click();
  await expect(page.getByRole("region",{name:"OTIO owner cut review"}).getByRole("alert")
    .filter({hasText:/did not confirm the reviewed OTIO scene order and timing/})).toBeVisible();
  await expect(confirmation).toHaveCount(0);
  await expect(original).toHaveValue(JSON.stringify(proposal));
  await expect(page.locator(".revision-chip")).toHaveText(rev);

  await change.click();
  await expect(page.locator(".revision-chip")).not.toHaveText(rev);
  await expect(confirmation).toHaveText("Reviewed cut committed in saved revision r"+(project.revision+1)+".");
  await expect(original).toHaveValue("");
  const calls=await page.evaluate(()=>(window as unknown as {
    __OTIO_ACCEPTANCE_CALLS__:Array<{name:string;args?:Record<string,unknown>}>
  }).__OTIO_ACCEPTANCE_CALLS__);
  expect(calls.filter(call=>call.name==="apply_change")).toHaveLength(2);
  expect(calls.filter(call=>call.name==="issue_effect_grant")).toHaveLength(4);
  expect(calls.some(call=>/render|provider|payment|relink|publish/.test(call.name))).toBe(false);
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
  const boot = {...structuredClone(fixtureBootstrap), project: structuredClone(project)};
  boot.native_sdk.mode = "tauri";
  await page.addInitScript(({boot}) => {
    const runtime = window as unknown as {
      __TAURI_INTERNALS__: {invoke: (name: string, args?: Record<string, unknown>) => Promise<unknown>};
      __OTIO_INSPECTIONS__: number;
      __OTIO_FOLDER_CHOICES__: number;
      __OTIO_RUNTIME_CHECKS__: number;
      __OTIO_PREVIEW_GRANTS__: number;
      __OTIO_RELEASE_INSPECTION__?: () => void;
      __OTIO_RELEASE_GRANT__?: () => void;
    };
    const stored = sessionStorage.getItem("synthetic-otio-project");
    const snapshot = stored ? JSON.parse(stored) as typeof boot.project : structuredClone(boot.project);
    runtime.__OTIO_INSPECTIONS__ = 0;
    runtime.__OTIO_FOLDER_CHOICES__ = 0;
    runtime.__OTIO_RUNTIME_CHECKS__ = 0;
    runtime.__OTIO_PREVIEW_GRANTS__ = 0;
    runtime.__TAURI_INTERNALS__ = {invoke: async (name, args) => {
      if (name === "bootstrap" || name === "project_projection_head" || name === "open_project") {
        return window.__SYNTHETIC_PROJECT_READ__(name, args, { ...boot, project: structuredClone(snapshot) });
      }
      if (name === "apply_change") {
        const request = args?.request as {
          project_id: string; generation: string; revision: number; effect_grant: string;
          change: { type: string; profile: typeof snapshot.deliverables[number] };
        };
        if (request.project_id !== snapshot.id || request.generation !== snapshot.generation
          || request.revision !== snapshot.revision || request.change.type !== "upsert_deliverable"
          || request.effect_grant !== "synthetic-profile-edit-grant") {
          throw new Error("Synthetic fixture accepts only one saved profile on the current revision");
        }
        snapshot.deliverables.push(request.change.profile);
        snapshot.revision++;
        sessionStorage.setItem("synthetic-otio-project", JSON.stringify(snapshot));
        return structuredClone(snapshot);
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
        const request = args?.request as { effect: string };
        if (request.effect === "project_edit") return { token: "synthetic-profile-edit-grant" };
        if (request.effect !== "import_local") throw new Error("Unexpected synthetic OTIO permission");
        runtime.__OTIO_PREVIEW_GRANTS__++;
        if (sessionStorage.getItem("synthetic-hold-otio-grant")) {
          await new Promise<void>(release => { runtime.__OTIO_RELEASE_GRANT__ = release; });
        } else if (runtime.__OTIO_PREVIEW_GRANTS__ === 1) {
          throw "Local permission was declined.";
        }
        return {token: "synthetic-grant-" + runtime.__OTIO_PREVIEW_GRANTS__};
      }
      if (name === "read_otio_bridge_status") {
        const request = args?.request as {project_id: string; generation: string; revision: number};
        if (request.project_id !== snapshot.id || request.generation !== snapshot.generation ||
            request.revision !== snapshot.revision) throw new Error("Status read used another saved project");
        if (sessionStorage.getItem("synthetic-fail-otio-status")) {
          throw "The retained status could not be read.";
        }
        return JSON.parse(sessionStorage.getItem("synthetic-pending-otio") ?? "[]");
      }
      if (name === "preview_otio_media_cut") {
        runtime.__OTIO_INSPECTIONS__++;
        if (runtime.__OTIO_INSPECTIONS__ === 1) {
          throw "OTIO bridge preflight unavailable: Python 3 or ffprobe is missing.";
        }
        const request = args?.request as {revision: number; edited_file: string; effect_grant: string};
        if (request.edited_file !== "edited.otio" || request.revision !== snapshot.revision
            || request.effect_grant !== "synthetic-grant-" + runtime.__OTIO_PREVIEW_GRANTS__) {
          throw new Error("Each explicit preview must retain its file selection and use a fresh grant");
        }
        if (runtime.__OTIO_INSPECTIONS__ === 2) {
          throw "OTIO bridge preflight unavailable: The selected edited OTIO file could not be read safely. Check the name and save the file inside the original bundle.";
        }
        if (runtime.__OTIO_INSPECTIONS__ === 3) {
          throw {
            schema: "motionwright.otio-preview-rejected/1", certainty: "bridge_stopped",
            project_id: snapshot.id, generation: snapshot.generation, revision: snapshot.revision,
            attempt_id: "bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee",
          };
        }
        const original = {
          schema: "motionwright.otio-bridge-unsettled/1", certainty: "outcome_unknown",
          operation: "preview", project_id: boot.project.id, generation: boot.project.generation,
          revision: request.revision, attempt_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
          workspace_name: ".motionwright-otio-preview-original", message: "Confirmed only as unsettled.",
        };
        await new Promise<void>(release => { runtime.__OTIO_RELEASE_INSPECTION__ = release; });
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
  await page.getByText("Create the original media-bound OTIO bundle", {exact: true}).click();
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
  const error = page.locator(".otio-cut-review [role=alert]");
  await inspect.click();
  await expect(error).toContainText("Local permission was declined.");
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_PREVIEW_GRANTS__"))).toBe(1);
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_INSPECTIONS__"))).toBe(0);
  await expect(inspect).toBeEnabled();
  await inspect.click();
  await expect(error).toContainText("Python 3 or ffprobe is missing.");
  await expect(inspect).toBeEnabled();
  await inspect.click();
  await expect(error).toContainText("Check the name and save the file inside the original bundle.");
  await expect(inspect).toBeEnabled();
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_INSPECTIONS__"))).toBe(2);
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_PREVIEW_GRANTS__"))).toBe(3);
  await inspect.click();
  await expect(error).toContainText("inspect again");
  await expect(inspect).toBeEnabled();
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_INSPECTIONS__"))).toBe(3);
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_PREVIEW_GRANTS__"))).toBe(4);
  await inspect.click();
  await expect.poll(() => page.evaluate(() => typeof Reflect.get(window, "__OTIO_RELEASE_INSPECTION__"))).toBe("function");
  await page.getByRole("button", { name: "New profile", exact: true }).click();
  await expect(page.getByText((project.deliverables.length + 1) + " profiles", { exact: true })).toBeVisible();
  await page.evaluate(() => Reflect.get(window, "__OTIO_RELEASE_INSPECTION__")());
  await expect(error).toContainText(".motionwright-otio-preview-original");
  await expect(inspect).toBeDisabled();
  await folder.fill("/owner/another-bundle");
  await expect(inspect).toBeDisabled();
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_INSPECTIONS__"))).toBe(4);
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_PREVIEW_GRANTS__"))).toBe(5);

  await openStation(page);
  await expect(error).toContainText("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");
  await folder.fill("/owner/another-bundle");
  await expect(inspect).toBeDisabled();
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_PREVIEW_GRANTS__"))).toBe(0);
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_INSPECTIONS__"))).toBe(0);

  await page.evaluate(() => sessionStorage.setItem("synthetic-fail-otio-status", "once"));
  await openStation(page);
  await expect(error).toContainText("The retained status could not be read.");
  await folder.fill("/owner/another-bundle");
  await expect(inspect).toBeDisabled();
  await page.evaluate(() => sessionStorage.removeItem("synthetic-fail-otio-status"));
  await page.getByRole("button", {name: "Read retained OTIO attempts", exact: true}).click();
  await expect(error).toContainText("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");
  await expect(inspect).toBeDisabled();
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_PREVIEW_GRANTS__"))).toBe(0);
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_INSPECTIONS__"))).toBe(0);

  await page.evaluate(() => {
    sessionStorage.removeItem("synthetic-pending-otio");
    sessionStorage.setItem("synthetic-hold-otio-grant", "once");
  });
  await openStation(page);
  await folder.fill("/owner/original-bundle");
  await inspect.click();
  await expect.poll(() => page.evaluate(() => typeof Reflect.get(window, "__OTIO_RELEASE_GRANT__"))).toBe("function");
  await page.getByRole("button", {name: "Brief", exact: true}).click();
  await expect(page.getByRole("region", {name: "OTIO owner cut review"})).toHaveCount(0);
  await page.evaluate(async () => {
    Reflect.get(window, "__OTIO_RELEASE_GRANT__")();
    await new Promise(requestAnimationFrame);
  });
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_PREVIEW_GRANTS__"))).toBe(1);
  expect(await page.evaluate(() => Reflect.get(window, "__OTIO_INSPECTIONS__"))).toBe(0);
});
