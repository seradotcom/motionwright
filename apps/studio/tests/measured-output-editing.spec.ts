import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { fixtureProject } from "../src/fixture";
import { emptyProductionDesign } from "../src/creativeProduction";
import { applyMeasuredBinding, applyMeasuredTable } from "../src/measuredData";

const tableId="00000000-0000-4000-8000-000000000731",assetId="00000000-0000-4000-8000-000000000732";
const counterId="00000000-0000-4000-8000-000000000733",barId="00000000-0000-4000-8000-000000000734";
// Deliberate browser-only fixture. Real import, grants and SQLite are covered
// by creative-workbench-service.spec.ts, never claimed by this UI scenario.
test("measured output editing retains independent formats and explicit axes on the original objects",async({page},info)=>{
  const project=structuredClone(fixtureProject);project.schema_version=2;project.locks=[];project.production_design=emptyProductionDesign();
  const scene=project.scenes[0];scene.renderer="motion-canvas";scene.beats=[];
  scene.nodes=scene.nodes.slice(0,2).map((node,index)=>({...node,kind:index?"rectangle":"text",text:index?null:"Synthetic UI label",
    parent_id:null,property_locks:[],relations:[],keyframes:[],opacity:1}));
  const rows=[{key:"latency",label:"Synthetic latency",milli:12500,unit:"milliseconds" as const},
    {key:"duration",label:"Synthetic duration",milli:25000,unit:"milliseconds" as const}];
  const digest=createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  project.assets.push({id:assetId,name:"Synthetic UI fixture rows.json",media_type:"application/json",content_sha256:digest,source_revision:null});
  applyMeasuredTable(project,{schema:"motionwright.measured-table/1",id:tableId,label:"Synthetic UI fixture",version:1,source_asset_id:assetId,source_sha256:digest,rows});
  for(const [binding_id,node_id,view] of [
    [counterId,scene.nodes[0].id,{kind:"counter" as const,decimals:2}],
    [barId,scene.nodes[1].id,{kind:"bar" as const,axis_min_milli:0,axis_max_milli:100000,max_width_px:800}],
  ] as const)applyMeasuredBinding(project,{binding_id,node_id,view,scene_id:scene.id,table_id:tableId,datum_key:"latency"});
  await page.route("**/src/fixture.ts",async route=>{
    const response=await route.fetch();
    await route.fulfill({response,body:(await response.text())+"\nfixtureBootstrap.project = "+JSON.stringify(project)+";\n"});
  });
  await page.goto("/");
  await page.getByRole("button",{name:"Production",exact:true}).click();
  await page.getByLabel("Production working scene",{exact:true}).selectOption(scene.id);
  await page.getByRole("button",{name:"Measured data",exact:true}).click();
  await page.getByLabel("Measured output to edit",{exact:true}).selectOption(counterId);
  await expect(page.getByLabel("Measured Canvas node",{exact:true})).toBeDisabled();
  await page.getByLabel("Measured output kind",{exact:true}).selectOption("label");
  await page.getByLabel("Measured datum row",{exact:true}).selectOption("duration");
  await page.getByLabel("Measured decimals",{exact:true}).fill("1e");
  await expect(page.getByRole("button",{name:"Update measured output",exact:true})).toBeDisabled();
  await page.getByLabel("Measured output to edit",{exact:true}).selectOption(barId);
  await page.getByLabel("Measured axis minimum",{exact:true}).fill("-");
  await page.getByLabel("Measured axis maximum",{exact:true}).fill("50000");
  await page.getByLabel("Measured maximum bar width",{exact:true}).fill("900");
  await page.getByLabel("Measured output to edit",{exact:true}).selectOption(counterId);
  await expect(page.getByLabel("Measured decimals",{exact:true})).toHaveValue("1e");
  await page.getByLabel("Measured decimals",{exact:true}).fill("3");
  await expect(page.getByLabel("Measured output comparison",{exact:true})).toContainText("Synthetic duration · 25.000 ms");
  await page.getByRole("button",{name:"Update measured output",exact:true}).click();
  await expect(page.getByRole("button",{name:"Update measured output",exact:true})).toBeDisabled();
  await page.getByLabel("Measured output to edit",{exact:true}).selectOption(barId);
  await expect(page.getByLabel("Measured axis minimum",{exact:true})).toHaveValue("-");
  await page.getByRole("button",{name:"Production plan",exact:true}).click();
  await page.getByRole("button",{name:"Measured data",exact:true}).click();
  await expect(page.getByLabel("Measured axis minimum",{exact:true})).toHaveValue("-");
  await page.getByLabel("Measured axis minimum",{exact:true}).fill("0");
  await page.getByLabel("Measured datum row",{exact:true}).selectOption("duration");
  await expect(page.getByLabel("Measured output comparison",{exact:true})).toContainText("450 px wide");
  await expect(page.getByRole("img",{name:"Measured output before · saved Canvas",exact:true})).toBeVisible();
  await expect(page.getByRole("img",{name:"Measured output after · proposed Canvas",exact:true})).toBeVisible();
  await page.getByRole("region",{name:"Measured output editorial study",exact:true}).screenshot({path:info.outputPath("measured-output-editorial-study.png")});
  await page.getByRole("button",{name:"Update measured output",exact:true}).click();
  await expect(page.getByRole("button",{name:"Update measured output",exact:true})).toBeDisabled();
  await expect(page.getByLabel("Measured output to edit",{exact:true})).toHaveValue(barId);
  await page.getByLabel("Measured maximum bar width",{exact:true}).fill("0");
  await expect(page.getByRole("button",{name:"Update measured output",exact:true})).toBeDisabled();
  await page.getByRole("button",{name:"Use saved output",exact:true}).click();
  await expect(page.getByLabel("Measured maximum bar width",{exact:true})).toHaveValue("900");
  await page.screenshot({path:info.outputPath("measured-output-comparison.png"),fullPage:true});
  const row=page.getByRole("article",{name:"Measured binding "+barId,exact:true});
  await row.getByRole("button",{name:"Detach (keep Canvas)",exact:true}).click();
  await expect(page.getByText("This measured binding was removed.",{exact:false})).toBeVisible();
  await expect(page.getByRole("button",{name:"Update measured output",exact:true})).toBeDisabled();
  await page.getByRole("button",{name:"Discard removed output draft",exact:true}).click();
  await expect(page.getByLabel("Measured output to edit",{exact:true})).toHaveValue("");
});

test("a verified source revision previews a wider measured value before committing", async ({page}) => {
  const project = structuredClone(fixtureProject);
  project.schema_version = 2;
  project.locks = [];
  project.production_design = emptyProductionDesign();
  const scene = project.scenes[0];
  scene.renderer = "motion-canvas";
  scene.beats = [];
  const counter = {
    ...scene.nodes[0], name: "Response time", kind: "text", text: "Initial counter",
    x: 200, y: 200, width: 180, height: 80, opacity: 1, rotation_deg: 0,
    parent_id: null, relations: [], property_locks: [], keyframes: [],
    style: {...scene.nodes[0].style, font_family: "IBM Plex Mono", font_size: 32, font_weight: 400},
  };
  scene.nodes = [counter];
  const rows = [{key:"latency", label:"Synthetic latency", milli:12500, unit:"milliseconds" as const}];
  const replacement = Buffer.from(JSON.stringify([{...rows[0], milli:999999000}]));
  const firstDigest = createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  const nextDigest = createHash("sha256").update(replacement).digest("hex");
  const nextAsset = "00000000-0000-4000-8000-000000000735";
  for (const [id, name, content_sha256] of [[assetId, "metrics-v1.json", firstDigest],
                  [nextAsset, "metrics-v2.json", nextDigest]]) {
    project.assets.push({id, name, media_type:"application/json", content_sha256, source_revision:null});
  }
  applyMeasuredTable(project, {schema:"motionwright.measured-table/1", id:tableId, label:"Measured response",
    version:1, source_asset_id:assetId, source_sha256:firstDigest, rows});
  applyMeasuredBinding(project, {binding_id:counterId, node_id:counter.id, scene_id:scene.id,
    table_id:tableId, datum_key:"latency", view:{kind:"counter", decimals:2}});
  await page.route("**/src/fixture.ts", async route => {
    const response = await route.fetch();
    await route.fulfill({response, body:(await response.text())+"\nfixtureBootstrap.project = "+JSON.stringify(project)+";\n"});
  });
  await page.goto("/");
  await page.getByRole("button", {name:"Production", exact:true}).click();
  await page.getByLabel("Production working scene", {exact:true}).selectOption(scene.id);
  await page.getByRole("button", {name:"Measured data", exact:true}).click();
  await page.getByLabel("Measured table", {exact:true}).selectOption(tableId);
  await page.getByLabel("Measured source asset", {exact:true}).selectOption(nextAsset);
  const preview = page.getByRole("region", {name:"Measured source revision preview", exact:true});
  await expect(preview).toHaveCount(0);
  const rowsPreview = page.getByRole("table", {name:"Measured source rows", exact:true});
  await expect(rowsPreview).toContainText("12.5");
  await expect(rowsPreview).toContainText("milliseconds");
  const sourceFile = page.getByLabel("Measured source file verification", {exact:true});
  await sourceFile.setInputFiles({name:"wrong.json", mimeType:"application/json", buffer:Buffer.from("[]")});
  await expect(page.getByRole("alert").filter({hasText:"SHA-256 differs"})).toBeVisible();
  await expect(preview).toHaveCount(0);
  await sourceFile.setInputFiles({name:"metrics-v2.json", mimeType:"application/json", buffer:replacement});
  await expect(preview.getByRole("heading", {name:"Source revision preview", exact:true})).toBeFocused();
  await expect(preview.getByRole("img", {name:"Saved measured source Canvas"})).toContainText("12.50 ms");
  await expect(rowsPreview).toContainText("999999");
  const proposed = preview.getByRole("img", {name:"Proposed measured source Canvas"});
  await expect(proposed).toContainText("999999.00 ms");
  const glyph = proposed.locator("text").filter({hasText:"999999.00 ms"});
  expect(await glyph.evaluate(element => (element as SVGTextElement).getBBox().width)).toBeGreaterThan(180);
  const warning = preview.getByText("Response time exceeds its Canvas text box", {exact:false});
  await expect(warning).toBeVisible();
  await expect(page.getByLabel("Measured table", {exact:true}).locator("option:checked")).toHaveText(/v1/);
  const editCanvas = preview.getByRole("button", {name:"Edit in Canvas"});
  const object = page.getByLabel("Canvas object tree", {exact:true}).locator("[data-node-id]").filter({hasText:"Response time"});
  await editCanvas.click();
  await expect(object).toBeFocused();
  const back = page.getByRole("button", {name:"Back to Measured data", exact:true});
  await back.click();
  await expect(editCanvas).toBeFocused();
  await expect(proposed).toContainText("999999.00 ms");
  await editCanvas.click();
  await expect(object).toBeFocused();
  await page.getByLabel("Canvas W", {exact:true}).fill("360");
  await page.getByRole("button", {name:"Commit transform", exact:true}).click();
  await expect(page.getByRole("button", {name:"Commit transform", exact:true})).toBeDisabled();
  await back.click();
  await expect(page.getByLabel("Measured source asset", {exact:true})).toHaveValue(nextAsset);
  await expect(preview).toHaveCount(0);
  await expect(sourceFile).toBeFocused();
  await sourceFile.setInputFiles({name:"metrics-v2.json", mimeType:"application/json", buffer:replacement});
  await expect(preview.getByText("Measured text fits its Canvas boxes at this preview position.")).toBeVisible();
  await expect(warning).toHaveCount(0);
  const commit = page.getByRole("button", {name:"Save source revision", exact:true});
  await expect(commit).toBeDisabled();
  await page.getByRole("button", {name:"Keep my Measured data input", exact:true}).click();
  await expect(preview.getByText("Measured text fits its Canvas boxes at this preview position.")).toBeVisible();
  await commit.click();
  await expect(page.getByLabel("Measured table", {exact:true}).locator("option:checked")).toHaveText(/v2/);
  await expect(preview).toHaveCount(0);
  await page.getByLabel("Measured output to edit", {exact:true}).selectOption(counterId);
  await expect(page.getByLabel("Measured output comparison", {exact:true})).toContainText("999999.00 ms");
});
