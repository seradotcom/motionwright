import { openProductionTool } from "./support/productionTools";
import {expect,test,type Page} from "./support/selectedSyntheticProject";
import {fixtureBootstrap} from "../src/fixture";
import {defaultHeroConfig,emptyProductionDesign,mergeComponentNodes,realizeProductHero} from "../src/creativeProduction";
import {previewBrandCampaign,type BrandCampaignRollout} from "../src/brandCampaign";
import type {Project} from "../src/types";

/** Synthetic browser transport only, not StudioService, SQLite or native evidence.
 * Build the response from its source and rollout through existing editorial
 * helpers; never copy the live authoring proof or an expected receipt. */
async function syntheticCampaignCommit(source:Project,rollout:BrandCampaignRollout):Promise<Project>{
  const preview=await previewBrandCampaign(source,rollout),project=structuredClone(source);
  const design=project.production_design;
  if(!design)throw new Error("Missing synthetic production design");
  for(const row of preview.rows.filter(value=>value.changed)){
    const heroIndex=design.heroes.findIndex(value=>value.id===row.hero_id);
    const hero=design.heroes[heroIndex],scene=project.scenes.find(value=>value.id===row.scene_id);
    if(!hero||!scene||hero.scene_id!==scene.id)throw new Error("Unbound original scene");
    const config={...hero.config,accent:row.to_accent,wordmark:row.to_wordmark};
    const baseline=await realizeProductHero(hero.id,config);
    scene.nodes=mergeComponentNodes(hero.baseline,scene.nodes,baseline);scene.status="draft";
    design.heroes[heroIndex]={id:hero.id,scene_id:hero.scene_id,component_version:1,config,baseline};
    design.project_decisions!.push({
      id:crypto.randomUUID(),scene_id:row.scene_id,author:rollout.reviewer_declaration,
      decision:"Campaign "+rollout.campaign+": brand accent "+row.from_accent+" to "+row.to_accent
        +", wordmark "+row.from_wordmark+" to "+row.to_wordmark+"; policy SHA-256 "+rollout.brand_sha256,
      rationale:rollout.rationale,
    });
  }
  project.revision++;project.updated_at=new Date().toISOString();
  if(project.schema_version===1)project.schema_version=2;
  for(const branch of project.branches)if(branch.id===project.active_branch)branch.head_revision=project.revision;
  for(const review of project.reviews)if(review.status==="resolved"
      &&review.anchor.branch_id===project.active_branch&&review.anchor.revision<project.revision){
    review.status="needs_recheck";review.resolution=null;review.resolved_at=null;
  }
  return project;
}

async function syntheticBrand(page:Page,failSecond=false){
  const boot=structuredClone(fixtureBootstrap);
  boot.native_sdk.mode="tauri";
  const project=boot.project;
  project.production_design=emptyProductionDesign();
  project.locks=[];project.reviews=[];project.scenes.forEach(s=>s.status="draft");
  project.production_design.heroes=await Promise.all(project.scenes.slice(0,2).map(async(scene,index)=>{
    const id="00000000-0000-4000-8000-00000000007"+index,config=defaultHeroConfig();
    const baseline=await realizeProductHero(id,config);
    scene.nodes.push(...structuredClone(baseline));
    return {id,scene_id:scene.id,component_version:1,baseline,config};
  }));
  project.production_design.brand_profile={
    id:"00000000-0000-4000-8000-000000000070",
    label:"Original product campaign",version:1,rules:[
      {kind:"allowed_accents",id:"00000000-0000-4000-8000-000000000071",colors:["#A5C8DF","#F5B84A"]},
      {kind:"required_wordmark",id:"00000000-0000-4000-8000-000000000072",text:"Mw"},
    ]
  };
  await page.exposeFunction("__SYNTHETIC_BRAND_CAMPAIGN__",syntheticCampaignCommit);
  await page.addInitScript(({boot,fail})=>{
    const rt=window as unknown as {
      __TAURI_INTERNALS__:{invoke:(n:string,a?:Record<string,unknown>)=>Promise<unknown>};
      __BRAND_CALLS__:Array<{name:string;kind?:string}>;
      __SYNTHETIC_BRAND_CAMPAIGN__:(source:Project,rollout:BrandCampaignRollout)=>Promise<Project>;
    };
    let project=structuredClone(boot.project);
    const calls:Array<{name:string;kind?:string}>=[];
    rt.__BRAND_CALLS__=calls;
    rt.__TAURI_INTERNALS__={invoke:async(name,args)=>{
      const request=args?.request as Record<string,unknown> | undefined;
      if (name === "bootstrap" || name === "project_projection_head" || name === "open_project") {
        return window.__SYNTHETIC_PROJECT_READ__(name, args, {...boot,project:structuredClone(project)});
      }
      if(name==="production_runtime_status")return {
        status:"ready",reason:null,expected_version:"1.0.0",observed_version:"1.0.0",
        version_compatible:true,executable_sha256:"a".repeat(64),
        connection_identity:"b".repeat(64),pinned_revision:"c".repeat(40),
      };
      if(name==="issue_effect_grant")return {token:"synthetic-only-test-effect-grant"};
      if(name==="apply_change"){
        const source=request as {project_id:string;generation:string;revision:number;
          change:{type:string;rollout:BrandCampaignRollout}};
        calls.push({name,kind:source.change.type});
        if(source.project_id!==project.id||source.generation!==project.generation||
          source.revision!==project.revision)throw new Error("Synthetic CAS refused stale brand source");
        if(source.change.type!=="apply_brand_campaign")throw new Error("Unexpected synthetic mutation");
        if(fail)throw new Error("Synthetic late style-lock failure: no partial project update");
        const saved=await rt.__SYNTHETIC_BRAND_CAMPAIGN__(structuredClone(project),source.change.rollout);
        project=structuredClone(saved);
        return structuredClone(project);
      }
      calls.push({name});
      throw new Error("Unexpected synthetic desktop operation: "+name);
    }};
  },{boot,fail:failSecond});
  return boot;
}
async function openBrand(page:Page){
  await page.goto("/");
  await page.getByRole("button",{name:"Production",exact:true}).click();
  await openProductionTool(page, "Brand & taste");
  await expect(page.getByRole("region",{name:"Campaign brand rollout review"})).toBeVisible();
}
async function fillOwnerReview(page:Page){
  await page.getByLabel("Brand rollout campaign").fill("Original launch batch");
  await page.getByLabel("Brand rollout owner").fill("I authored the original campaign");
  await page.getByLabel("Brand rollout accent").selectOption("#F5B84A");
  await page.getByLabel("Brand rollout rationale").fill("Original semantic components receive the saved palette accent");
  await page.getByLabel(/I understand existing Hero components will be rebuilt/).check();
  await page.getByRole("group",{name:"Select up to eight existing editable scenes"})
    .locator('input[type="checkbox"]').first().check();
  await page.getByRole("group",{name:"Select up to eight existing editable scenes"})
    .locator('input[type="checkbox"]').nth(1).check();
}
test("browser with no canonical BrandProfile cannot claim campaign admission",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:"Production",exact:true}).click();
  await openProductionTool(page, "Brand & taste");
  await expect(page.getByText(/Save a versioned BrandProfile above/)).toBeVisible();
  await expect(page.getByRole("button",{name:"Apply owner-reviewed campaign via project CAS"})).toHaveCount(0);
});
test("two-scene source-bound brand rollout is reviewed before one canonical mutation",async({page})=>{
  const boot=await syntheticBrand(page);
  await openBrand(page);
  const revision=await page.locator(".revision-chip").innerText();
  await fillOwnerReview(page);
  await page.getByRole("button",{name:"Review per-scene brand changes"}).click();
  const region=page.getByRole("region",{name:"Proposed brand campaign changes"});
  await expect(region).toContainText("2 component(s) would change");
  await expect(region).toContainText("#A5C8DF");
  await expect(region).toContainText("#F5B84A");
  await expect(page.locator(".revision-chip")).toHaveText(revision);
  const button=page.getByRole("button",{name:"Apply owner-reviewed campaign via project CAS"});
  await expect(button).toBeDisabled();
  await page.getByLabel(/I reviewed the exact rows, campaign, brand digest/).check();
  await expect(button).toBeEnabled();
  const before=await page.evaluate(()=>(window as unknown as {__BRAND_CALLS__:Array<{name:string}>}).__BRAND_CALLS__);
  expect(before.filter(call=>call.name==="apply_change")).toHaveLength(0);
  await button.click();
  await expect(page.locator(".revision-chip")).not.toHaveText(revision);
  const after=await page.evaluate(()=>(window as unknown as {__BRAND_CALLS__:Array<{name:string;kind?:string}>}).__BRAND_CALLS__);
  expect(after.filter(call=>call.name==="apply_change")).toHaveLength(1);
  expect(after.filter(call=>call.kind==="apply_brand_campaign")).toHaveLength(1);
  expect(after.some(call=>/render|provider|payment|delete|cleanup/.test(call.name))).toBe(false);
  expect(boot.project.production_design?.heroes).toHaveLength(2);
});
test("failed synthetic late CAS never claims a successful campaign revision",async({page})=>{
  await syntheticBrand(page,true);
  await openBrand(page);
  await fillOwnerReview(page);
  await page.getByRole("button",{name:"Review per-scene brand changes"}).click();
  await page.getByLabel(/I reviewed the exact rows, campaign, brand digest/).check();
  const revision=await page.locator(".revision-chip").innerText();
  await page.getByRole("button",{name:"Apply owner-reviewed campaign via project CAS"}).click();
  await expect(page.locator(".revision-chip")).toHaveText(revision);
  const recovery=page.getByRole("region",{name:"campaign draft recovery",exact:true});
  await expect(recovery.getByRole("alert")).toContainText("Synthetic late style-lock failure: no partial project update");
  await expect(recovery.getByRole("region",{name:"campaign uncertain outcome",exact:true})).toContainText("UNKNOWN");
  await expect(page.getByLabel("Brand rollout campaign")).toHaveValue("Original launch batch");
  await expect(page.getByRole("region",{name:"Proposed brand campaign changes"})).toContainText("2 component(s) would change");
  await expect(page.getByRole("button",{name:"Apply owner-reviewed campaign via project CAS"})).toBeDisabled();
  await expect(page.getByText(/Owner rollout requested\. Confirm a new project revision/)).toHaveCount(0);
  await expect(recovery.getByText(/Saved campaign at r/)).toHaveCount(0);
  const calls=await page.evaluate(()=>(window as unknown as {__BRAND_CALLS__:Array<{name:string}>}).__BRAND_CALLS__);
  expect(calls.filter(call=>call.name==="apply_change")).toHaveLength(1);
});
