import { openProductionTool } from "./support/productionTools";
import { expect, test, type Page } from "./support/selectedSyntheticProject";
import { fixtureBootstrap } from "../src/fixture";
import type { PaidGenerationJob, PaidGenerationSpec } from "../src/paidGenerationTypes";

const outputId="55555555-5555-4555-8555-555555555555";
const outputHash="f".repeat(64);
const pilotId="66666666-6666-4666-8666-666666666666";

async function installSyntheticDesktop(page: Page, delayed = false, withResult = false) {
  await page.addInitScript(({ boot, hold, output, generation }) => {
    // Explicit test transport, NOT a paid provider, financial receipt, or real SDK host.
    let project=structuredClone(boot.project);
    project.paid_generation={jobs:[]};
    if(output){
      project.assets.push({id:output.id,name:"Reported original.mp4",media_type:"video/mp4",
        content_sha256:output.digest,source_revision:"local-import"});
      project.paid_generation.jobs.push({
        spec:{id:generation,campaign_id:"77777777-7777-4777-8777-777777777777",scene_id:project.scenes[0].id,
          variant_index:0,kind:"video",scope:{kind:"pilot"},provider_id:"original_provider",model_id:"original_video",
          model_version:"v1",capability_receipt_sha256:"a".repeat(64),rights_policy_sha256:"b".repeat(64),
          prompt_sha256:"c".repeat(64),inputs:[],output_usage_terms:"Original synthetic review",
          identity:{kind:"synthetic_original",visible_synthetic_label:"ORIGINAL SYNTHETIC VIDEO"},
          max_charge_microusd:2000000,logical_idempotency_sha256:"8".repeat(64)},
        events:[],state:"provider_reported_success",reserved_microusd:2000000,provider_reported_spend_microusd:500000,
        task_id:"reported.task",reported_output_sha256:output.digest,admitted_output_asset_id:null,
      });
    }
    const calls:string[]=[];
    const runtime=window as unknown as {
      __TAURI_INTERNALS__: {invoke:(name:string,args?:Record<string,unknown>)=>Promise<unknown>};
      __GENERATION_TEST_CALLS__:string[];
      __RELEASE_GENERATION_TEST__?:()=>void;
    };
    runtime.__GENERATION_TEST_CALLS__=calls;
    const source=()=>({project_id:project.id,generation:project.generation,revision:project.revision});
    const budget=(extra=0)=>({schema:"motionwright.paid-generation-budget-preview/1",project_reserved_microusd:project.paid_generation!.jobs.reduce((n,j)=>n+j.reserved_microusd,extra),provider_reported_cost_microusd:project.paid_generation!.jobs.reduce((n,j)=>n+(j.provider_reported_spend_microusd??0),0),unresolved_reserved_microusd:project.paid_generation!.jobs.reduce((n,j)=>n+(j.state==="reserved"||j.state==="unknown_outcome"?j.reserved_microusd:0),extra),currency:"USD_micro",cost_reports_are_provider_verified:false,actual_payment_settled:false,may_retry_paid_submission:false});
    const journal=()=>({schema:"motionwright.paid-generation-ledger-observation/1",...source(),budget:budget(),read_only:true,remote_api_called:false,execution_authority:"NONE_GRANTED",rows:project.paid_generation!.jobs.map(job=>({job_id:job.spec.id,kind:job.spec.kind,scope:job.spec.scope,state:job.state,history_sha256:"e".repeat(64),provider_id:job.spec.provider_id,model_id:job.spec.model_id,model_version:job.spec.model_version,variant_index:job.spec.variant_index,max_charge_microusd:job.spec.max_charge_microusd,source_sha256:job.spec.logical_idempotency_sha256,known_task_id:job.task_id,reconciliation_query:null,reported_spend_microusd:job.provider_reported_spend_microusd,owner_approval_is_authenticated:false,provider_success_is_authenticated:false}))});
    runtime.__TAURI_INTERNALS__={invoke:async(name,args)=>{
      calls.push(name);
      const request=args?.request as Record<string,unknown> | undefined;
      if (name === "bootstrap" || name === "project_projection_head" || name === "open_project") {
        return window.__SYNTHETIC_PROJECT_READ__(name, args, {...boot,project:structuredClone(project),native_sdk:{...boot.native_sdk,mode:"tauri"}});
      }
      if(name==="native_paid_generation_journal")return structuredClone(journal());
      if(name==="native_paid_generation_preflight") {
        const requestSpec=request!.specification as PaidGenerationSpec;
        const spec={...requestSpec,logical_idempotency_sha256:(requestSpec.scope.kind==="batch"?"9":"d").repeat(64)};
        const reply={schema:"motionwright.paid-generation-draft-preview/1",...source(),specification:spec,normalized_edit:{kind:"create",spec},budget:budget(),provider_capability_signature_verified:false,owner_execution_grant:false,provider_called:false,payment_charged:false,committed:false};
        if(hold)await new Promise<void>(resolve=>{runtime.__RELEASE_GENERATION_TEST__=resolve;});
        return structuredClone(reply);
      }
      if(name==="native_paid_generation_reserve_preflight") {
        const job=project.paid_generation!.jobs.find(j=>j.spec.id===request!.job_id)!;
        return {schema:"motionwright.paid-generation-budget-preflight/1",...source(),normalized_edit:{kind:"append",job_id:job.spec.id,expected_history_sha256:"e".repeat(64),event:{id:"33333333-3333-4333-8333-333333333333",kind:{kind:"reserve",maximum_charge_microusd:job.spec.max_charge_microusd}}},budget:budget(job.spec.max_charge_microusd),committed:false,provider_called:false,payment_charged:false,owner_execution_grant:false};
      }
      if(name==="issue_effect_grant")return {token:"44444444-4444-4444-8444-444444444444"};
      if(name==="apply_change") {
        if(request!.project_id!==project.id || request!.generation!==project.generation || request!.revision!==project.revision)throw new Error("Synthetic stale mutation");
        const change=request!.change as {type:string;edit:{kind:string;spec?:PaidGenerationSpec;job_id?:string;event?:PaidGenerationJob['events'][number]}};
        if(change.type!=="edit_paid_generation")throw new Error("Unexpected synthetic project edit");
        if(change.edit.kind==="create") {
          project.paid_generation!.jobs.push({spec:change.edit.spec!,events:[],state:"draft",reserved_microusd:0,provider_reported_spend_microusd:null,task_id:null,reported_output_sha256:null,admitted_output_asset_id:null});
        } else {
          const job=project.paid_generation!.jobs.find(j=>j.spec.id===change.edit.job_id)!;
          const event=change.edit.event!;
          job.events.push(event);
          if(event.kind.kind==="reserve"){
            job.state="reserved";job.reserved_microusd=job.spec.max_charge_microusd;
          }else if(event.kind.kind==="admit_output" && output && event.kind.output_sha256===output.digest &&
            event.kind.asset_id===output.id && job.state==="provider_reported_success"){
            job.state="output_admitted";job.admitted_output_asset_id=output.id;
          }else if(event.kind.kind==="approve_pilot" && event.kind.output_sha256===output?.digest && job.state==="output_admitted"){
            job.state="pilot_approved";
          }else{
            throw new Error("Unexpected result review event");
          }
        }
        project.revision++;
        return structuredClone(project);
      }
      if(name==="project_history" || name==="project_history_recent")return [];
      throw new Error("Unimplemented synthetic desktop operation: "+name);
    }};
  },{boot:structuredClone(fixtureBootstrap),hold:delayed,
    output:withResult?{id:outputId,digest:outputHash}:null,generation:pilotId});
}
async function openJournal(page:Page) {
  await page.goto("/");
  await page.getByRole("button",{name:"Production",exact:true}).click();
  await openProductionTool(page, "Generation journal");
  await expect(page.getByRole("heading",{name:"Generation budget journal",exact:true})).toBeFocused();
}
async function fillSource(page:Page) {
  await page.getByLabel("Provider capability source SHA-256").fill("a".repeat(64));
  await page.getByLabel("Usage policy source SHA-256").fill("b".repeat(64));
  await page.getByLabel("Maximum recorded attempt USD").fill("1.500001");
}

test("desktop preflight, intent commit, and exact reservation are separate user actions",async({page},info)=>{
  await installSyntheticDesktop(page);
  await openJournal(page);
  await fillSource(page);
  const revision=await page.locator(".revision-chip").innerText();
  await page.getByRole("button",{name:"Review pilot intent",exact:true}).click();
  const confirm=page.getByRole("button",{name:"Save ledger record",exact:true});
  const review=page.getByRole("heading",{name:"Review pilot intent",exact:true});
  await expect(review).toBeFocused();
  await expect(page.getByRole("region",{name:"Review pilot intent"}).getByText("$1.500001 USD",{exact:true})).toBeVisible();
  await expect(confirm).toBeVisible();
  await expect(page.locator(".revision-chip")).toHaveText(revision);
  expect(await page.evaluate(()=>(window as unknown as {__GENERATION_TEST_CALLS__:string[]}).__GENERATION_TEST_CALLS__.filter(n=>n==="apply_change").length)).toBe(0);
  await confirm.click();
  await expect(page.getByRole("button",{name:"Review reservation",exact:true})).toBeVisible();
  const after=await page.locator(".revision-chip").innerText();
  await page.getByRole("button",{name:"Review reservation",exact:true}).click();
  await expect(confirm).toBeVisible();
  await expect(page.locator(".revision-chip")).toHaveText(after);
  await confirm.click();
  await expect(page.getByRole("button",{name:"Review reservation",exact:true})).toHaveCount(0);
  await expect(page.getByRole("heading",{name:"image (reserved)",exact:true})).toBeVisible();
  await expect(page.getByLabel("Project budget").getByText("$1.500001 USD",{exact:true}).first()).toBeVisible();
  await expect(page.getByLabel("Project budget").getByText("Unknown",{exact:true})).toBeVisible();
  const calls=await page.evaluate(()=>(window as unknown as {__GENERATION_TEST_CALLS__:string[]}).__GENERATION_TEST_CALLS__);
  expect(calls.filter(n=>n==="apply_change")).toHaveLength(2);
  expect(calls.filter(n=>n==="issue_effect_grant")).toHaveLength(2);
  expect(calls.some(n=>/charge|submit|retry|render_motion_canvas/.test(n))).toBe(false);
  await page.screenshot({path:info.outputPath("generation-budget-desktop-dark.png"),fullPage:true});
});

test("late preflight cannot become a confirmation for another working scene",async({page})=>{
  await installSyntheticDesktop(page,true);
  await openJournal(page);await fillSource(page);
  await page.getByRole("button",{name:"Review pilot intent",exact:true}).click();
  await page.waitForFunction(()=>typeof (window as unknown as {__RELEASE_GENERATION_TEST__?:()=>void}).__RELEASE_GENERATION_TEST__==="function");
  await page.getByLabel("Production working scene").selectOption(fixtureBootstrap.project.scenes[1].id);
  await page.evaluate(()=>(window as unknown as {__RELEASE_GENERATION_TEST__:()=>void}).__RELEASE_GENERATION_TEST__());
  await expect(page.getByRole("button",{name:"Save ledger record",exact:true})).toHaveCount(0);
  expect(await page.evaluate(()=>(window as unknown as {__GENERATION_TEST_CALLS__:string[]}).__GENERATION_TEST_CALLS__.includes("apply_change"))).toBe(false);
});

test("browser demo never simulates provider jobs or spending",async({page})=>{
  await openJournal(page);
  await expect(page.getByText("Browser preview (read-only).")).toBeVisible();
  await expect(page.getByRole("button",{name:"Review pilot intent",exact:true})).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Save ledger record",exact:true})).toHaveCount(0);
});

test("reported original opens in Media and admission, pilot approval and batch intent stay separate", async ({page},info) => {
  await installSyntheticDesktop(page,false,true);
  await openJournal(page);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  const revision=page.locator(".revision-chip");
  const initial=await revision.innerText();
  await page.getByLabel("Reviewer",{exact:true}).fill("Project reviewer");
  await page.getByLabel("Intended use",{exact:true}).fill("Original synthetic study");
  await button("Open original in Media").click();
  await expect(page.getByRole("heading",{name:"Reported original.mp4",exact:true})).toBeFocused();
  await button("Back to Generation journal").click();
  await expect(button("Open original in Media")).toBeFocused();
  await expect(page.getByLabel("Reviewer",{exact:true})).toHaveValue("Project reviewer");
  await expect(page.getByLabel("Intended use",{exact:true})).toHaveValue("Original synthetic study");
  await expect(revision).toHaveText(initial);
  await button("Review output admission").click();
  await expect(page.getByRole("heading",{name:"Review output admission",exact:true})).toBeFocused();
  await expect(page.getByRole("region",{name:"Review output admission"})).toContainText("Reported original.mp4");
  await expect(revision).toHaveText(initial);
  await button("Save ledger record").click();
  await expect(page.getByRole("heading",{name:"video (output admitted)",exact:true})).toBeFocused();
  await page.setViewportSize({width:390,height:940});
  await page.getByLabel("Reviewer",{exact:true}).fill("Pilot reviewer");
  await page.getByLabel("Approval rationale",{exact:true}).fill("Approved the original for more variants");
  await button("Review pilot approval").click();
  await expect(page.getByRole("heading",{name:"Review pilot approval",exact:true})).toBeFocused();
  await button("Save ledger record").click();
  await expect(page.getByRole("heading",{name:"video (pilot approved)",exact:true})).toBeFocused();
  await page.screenshot({path:info.outputPath("approved-original-390.png")});
  await expect(button("Review batch variant")).toBeDisabled();
  await page.getByLabel("New batch variant cap (USD)",{exact:true}).fill("0.750001");
  await button("Review batch variant").click();
  const review=page.getByRole("region",{name:"Review batch intent",exact:true});
  await expect(review.getByRole("heading")).toBeFocused();
  await expect(review).toContainText("$0.750001 USD");
  await button("Save ledger record").click();
  await expect(page.getByRole("heading",{name:"video (draft)",exact:true})).toBeVisible();
  await expect(button("Review reservation")).toBeVisible();
  await expect(page.getByLabel("Project budget").getByText("$2.000000 USD",{exact:true})).toBeVisible();
});
