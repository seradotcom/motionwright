import { expect, test, type Page } from "@playwright/test";
import { fixtureProject } from "../src/fixture";
import type { Project } from "../src/types";
import type { ReviewAuthorityHarness } from "./fixtures/review-authority";

// Isolated UI observations of preserved source snapshots. The existing Review
// fixture schedules replies; these tests do not claim SQLite or native evidence.
const fixture="/tests/fixtures/review-authority.html";
const panel=(page:Page)=>page.getByRole("region",{name:"Creative alternatives evidence"});
const differences=(page:Page)=>panel(page).getByLabel("Source alternative differences");
const pagination=(page:Page)=>panel(page).getByRole("group",{name:"Alternative differences pagination"});
const scenario=(count=65)=>{
  const project=structuredClone(fixtureProject);
  project.locks=[];
  const template=structuredClone(project.scenes[0]);
  project.scenes=Array.from({length:Math.max(1,count)},(_,index)=>({
    ...structuredClone(template),id:(index+1).toString(16).padStart(8,"0")+"-0000-4000-8000-000000000001",
    name:"Comparison scene "+(index+1),objective:"Original scene "+(index+1),
    start:{num:String(index),den:"1"},duration:{num:"1",den:"1"},nodes:[],beats:[],
  }));
  for(const workspace of project.branch_workspaces){
    workspace.current_state.scenes=structuredClone(project.scenes);
    workspace.current_state.locks=structuredClone(project.locks);
    if(workspace.branch_id!==project.active_branch&&count)
      workspace.current_state.scenes.forEach((scene,index)=>{scene.objective="Alternative scene "+(index+1);});
  }
  return project;
};
async function open(page:Page,project:Project){
  await page.addInitScript(value=>{
    sessionStorage.setItem("TEST-ONLY.review.synthetic-props.v1",JSON.stringify({project:value,sceneId:value.scenes[0].id}));
  },project);
  await page.goto(fixture);
  await expect(panel(page).getByRole("heading",{name:"Compare editable alternatives"})).toBeVisible();
}
const observed=(page:Page)=>page.evaluate(()=>{
  const harness=(window as Window&{__REVIEW_AUTHORITY__:ReviewAuthorityHarness}).__REVIEW_AUTHORITY__;
  return {project:harness.project(),requests:harness.requests()};
});

test("review shows saved visual versions and a named layout role without switching branches",async({page})=>{
  const source=scenario(0);
  const candidate=source.branch_workspaces.find(workspace=>workspace.branch_id!==source.active_branch)!;
  source.visual_language.layout_tokens=[{name:"safe-area-inset",value:"8%"}];
  candidate.current_state.visual_language={
    ...structuredClone(source.visual_language),
    version:source.visual_language.version+1,
    motion_grammar:[],
    layout_tokens:[{name:"safe-area-inset",value:"12%"},{name:"title gutter",value:"36 px"}],
  };
  await open(page,source);
  const before=await observed(page);
  const style=differences(page).getByLabel("Visual language comparison",{exact:true});
  await expect(style).toContainText("Motion grammar");
  const inset=differences(page).getByLabel("Layout role safe-area-inset",{exact:true});
  await expect(inset).toContainText("Current style v"+source.visual_language.version);
  await expect(inset).toContainText("Alternative style v"+candidate.current_state.visual_language.version);
  await expect(inset.getByText("8%",{exact:true})).toBeVisible();
  await expect(inset.getByText("12%",{exact:true})).toBeVisible();
  const gutter=differences(page).getByLabel("Layout role title gutter",{exact:true});
  await expect(gutter.getByText("Role absent",{exact:true})).toBeVisible();
  await expect(gutter.getByText("36 px",{exact:true})).toBeVisible();
  expect(await observed(page)).toEqual(before);
});

test("review compares the actual audio values from both saved branches",async({page})=>{
  const project=scenario(0);
  const candidate=project.branch_workspaces.find(workspace=>workspace.branch_id!==project.active_branch)!;
  candidate.current_state.audio=structuredClone(project.audio);
  project.audio.mix.voice_gain_db=-2.5;
  candidate.current_state.audio.mix.voice_gain_db=-7.5;
  const id="00000000-0000-4000-8000-000000000091";
  const cue={id,label:"Private cue label",at:{num:"1",den:"8"},source_segment_id:null,evidence:"manual" as const};
  project.audio.cues=[cue];
  candidate.current_state.audio.cues=[{...cue,at:{num:"2",den:"9"}}];
  await open(page,project);
  const before=await observed(page);
  const mix=differences(page).getByRole("table",{name:"Project mix"});
  const gain=mix.getByRole("row",{name:/Voice gain/});
  await expect(gain).toContainText("-2.5 dB");
  await expect(gain).toContainText("-7.5 dB");
  const cueDiff=differences(page).getByRole("table",{name:"Narration cue "+id});
  await expect(cueDiff.getByRole("row",{name:/Cue time/})).toContainText("1/8 s");
  await expect(cueDiff.getByRole("row",{name:/Cue time/})).toContainText("2/9 s");
  await expect(cueDiff).not.toContainText(cue.label);
  expect(await observed(page)).toEqual(before);
});

test("review shows scene and object values with an affected authored relationship",async({page})=>{
  const project=scenario(0);
  const candidate=project.branch_workspaces.find(workspace=>workspace.branch_id!==project.active_branch)!;
  const scene=project.scenes[0];
  const [target, dependent]=structuredClone(fixtureProject.scenes[0].nodes.slice(0,2));
  const relationId="00000000-0000-4000-8000-000000000092";
  target.parent_id=null;
  target.x=25;
  target.relations=[];
  target.keyframes=[{at:{num:"1",den:"8"},property:"x",value:25,interpolation:"hold"}];
  dependent.parent_id=null;
  dependent.relations=[{id:relationId,kind:"follow",target_id:target.id}];
  scene.nodes=[target,dependent];
  const alternative=structuredClone(scene);
  alternative.duration={num:"3",den:"2"};
  alternative.nodes[0].x=100;
  alternative.nodes[0].keyframes[0].value=75;
  candidate.current_state.scenes=[alternative];
  await open(page,project);
  const before=await observed(page);
  const table=(name:string)=>differences(page).getByRole("table",{name,exact:true});
  const timing=table("Scene timing "+scene.id).getByRole("row",{name:/Duration/}).getByRole("cell");
  await expect(timing.nth(0)).toHaveText("1/1 s");
  await expect(timing.nth(1)).toHaveText("3/2 s");
  const geometry=table("Object geometry "+target.id).getByRole("row",{name:/X position/}).getByRole("cell");
  await expect(geometry.nth(0)).toHaveText("25");
  await expect(geometry.nth(1)).toHaveText("100");
  const keyframe=table("Object keyframe "+target.id+" · x at 1/8 s").getByRole("row",{name:/Value/}).getByRole("cell");
  await expect(keyframe.nth(0)).toHaveText("25");
  await expect(keyframe.nth(1)).toHaveText("75");
  const edge=table("Object relationship "+relationId);
  await expect(edge.getByRole("row",{name:/Dependent object/})).toContainText(dependent.id);
  await expect(edge.getByRole("row",{name:/Referenced object/})).toContainText(target.id);
  await expect(differences(page)).toContainText("Referenced object has saved changes");
  expect(await observed(page)).toEqual(before);
});

test("every source difference is inspectable in bounded pages without losing navigation focus or mutating the project",async({page})=>{
  const source=scenario();await open(page,source);
  const before=await observed(page), identities:string[]=[];
  const next=pagination(page).getByRole("button",{name:"Next changes",exact:true});
  await expect(differences(page).locator("article")).toHaveCount(30);
  await expect(pagination(page).getByRole("status")).toHaveText("Showing changes 1\u201330 of 65. Page 1 of 3.");
  identities.push(...await differences(page).locator("article .mono").allTextContents());
  await next.focus();await next.press("Enter");
  await expect(pagination(page).getByRole("status")).toHaveText("Showing changes 31\u201360 of 65. Page 2 of 3.");
  await expect(next).toBeFocused();await expect(differences(page).locator("article")).toHaveCount(30);
  identities.push(...await differences(page).locator("article .mono").allTextContents());
  await next.press("Enter");
  await expect(pagination(page).getByRole("status")).toHaveText("Showing changes 61\u201365 of 65. Page 3 of 3.");
  await expect(next).toBeFocused();await expect(next).toHaveAttribute("aria-disabled","true");
  await expect(differences(page).locator("article")).toHaveCount(5);
  identities.push(...await differences(page).locator("article .mono").allTextContents());
  expect(identities).toEqual(source.scenes.map(scene=>"scene:"+scene.id.slice(0,8)));
  expect(new Set(identities).size).toBe(65);
  await next.press("Enter");
  await expect(differences(page).locator("article")).toHaveCount(5);
  const previous=pagination(page).getByRole("button",{name:"Previous changes",exact:true});
  await previous.click();await expect(previous).toBeFocused();
  await expect(pagination(page).getByRole("status")).toContainText("Page 2 of 3");
  expect(await observed(page)).toEqual(before);
});

test("a new observed source starts at its first page and preserves authored review context",async({page})=>{
  const source=scenario();await open(page,source);
  await panel(page).getByLabel("Alternative review rationale").fill("The authored reason remains while another source revision is inspected.");
  const record=panel(page).getByRole("button",{name:"Record manual positive observation",exact:true});
  await expect(record).toBeEnabled();
  const next=pagination(page).getByRole("button",{name:"Next changes",exact:true});
  await next.click();await next.click();
  await expect(pagination(page).getByRole("status")).toContainText("Page 3 of 3");
  await page.evaluate(async()=>{
    const harness=(window as Window&{__REVIEW_AUTHORITY__:ReviewAuthorityHarness}).__REVIEW_AUTHORITY__;
    const project=harness.project();
    await harness.externalChange({type:"update_scene_objective",scene_id:project.scenes[0].id,objective:"A newly observed source objective"});
  });
  await expect(pagination(page).getByRole("status")).toHaveText("Showing changes 1\u201330 of 65. Page 1 of 3.");
  await expect(differences(page).locator("article")).toHaveCount(30);
  await expect(panel(page).getByLabel("Alternative review rationale")).toHaveValue("The authored reason remains while another source revision is inspected.");
  await expect(record).toBeDisabled();
  await panel(page).getByRole("button",{name:"Review alternative reason on current revision",exact:true}).click();
  await expect(record).toBeEnabled();
  expect((await observed(page)).requests).toEqual([]);
});

test("returning to a prior source identity never revives its old comparison page",async({page})=>{
  const source=scenario();await open(page,source);
  const next=pagination(page).getByRole("button",{name:"Next changes",exact:true});
  await next.click();await next.click();
  await expect(pagination(page).getByRole("status")).toContainText("Page 3 of 3");
  await page.evaluate(async()=>{
    const harness=(window as Window&{__REVIEW_AUTHORITY__:ReviewAuthorityHarness}).__REVIEW_AUTHORITY__;
    await harness.setIdentity("generation","a0000001-0000-4000-8000-000000000001");
  });
  await expect(pagination(page).getByRole("status")).toHaveText("Showing changes 1\u201330 of 65. Page 1 of 3.");
  await page.evaluate(async generation=>{
    const harness=(window as Window&{__REVIEW_AUTHORITY__:ReviewAuthorityHarness}).__REVIEW_AUTHORITY__;
    await harness.setIdentity("generation",generation);
  },source.generation);
  await expect(pagination(page).getByRole("status")).toHaveText("Showing changes 1\u201330 of 65. Page 1 of 3.");
  await expect(differences(page).locator("article")).toHaveCount(30);
  const after=await observed(page);expect(after.project).toEqual(source);expect(after.requests).toEqual([]);
});

test("same-copy claim source changes remain identifiable and both branch contexts enter only an explicit open review",async({page})=>{
  const source=scenario(0),candidate=source.branches.find(branch=>branch.id!==source.active_branch)!;
  const active=source.branches.find(branch=>branch.id===source.active_branch)!;
  const claim={id:"e0000001-0000-4000-8000-000000000001",text:"Identical authored claim text",
    source:{kind:"project_revision" as const,revision:3},context:"A synthetic reference fixture",source_revision:"fixture-source-r3"};
  source.brief.claims=[structuredClone(claim)];
  for(const workspace of source.branch_workspaces)workspace.current_state.brief.claims=[structuredClone(claim)];
  const alternative=source.branch_workspaces.find(workspace=>workspace.branch_id===candidate.id)!.current_state.brief.claims[0];
  alternative.source={kind:"project_revision",revision:7};alternative.source_revision="fixture-source-r7";
  await open(page,source);
  await expect(differences(page).locator("article")).toHaveCount(1);
  await expect(differences(page)).toContainText("claim:"+claim.id);
  await expect(differences(page)).toContainText("Changed fields: source, source revision.");
  const sourceComparison=differences(page).getByLabel("Claim source comparison "+claim.id);
  await expect(sourceComparison).toContainText("Project revision r3");
  await expect(sourceComparison).toContainText("Project revision r7");
  await expect(sourceComparison).toContainText("fixture-source-r3");
  await expect(sourceComparison).toContainText("fixture-source-r7");
  await expect(panel(page)).toContainText("Active base/head: r"+active.base_revision+"/r"+active.head_revision);
  await expect(panel(page)).toContainText("Alternative base/head: r"+candidate.base_revision+"/r"+candidate.head_revision);
  expect((await observed(page)).project).toEqual(source);expect((await observed(page)).requests).toEqual([]);
  await panel(page).getByLabel("Alternative review rationale").fill("The claim source changed while the exact statement stayed the same.");
  await panel(page).getByRole("button",{name:"Record manual positive observation",exact:true}).click();
  await expect.poll(async()=>(await observed(page)).requests.length).toBe(1);
  const request=(await observed(page)).requests[0];
  expect(request.change.type).toBe("add_review");
  if(request.change.type!=="add_review")throw new Error("Unexpected mutation in the isolated review fixture.");
  expect(request.change).toMatchObject({resource:"project:"+source.id,kind:"creative",start:null,end:null,locale:null,profile_id:null});
  expect(request.change.body).toContain("Active base/head: r"+active.base_revision+"/r"+active.head_revision);
  expect(request.change.body).toContain("Alternative base/head: r"+candidate.base_revision+"/r"+candidate.head_revision);
  expect(request.change.body).not.toContain("fixture-source-r3");expect(request.change.body).not.toContain("fixture-source-r7");
  expect(request.change.body).not.toContain(claim.text);
  expect(request.change.body).toContain("No automatic preference, source quality, native render or reusable component distillation is claimed.");
  expect((await observed(page)).project).toEqual(source);
});

test("review shows a moved marker and a scene lock without copying author notes",async({page})=>{
  const source=scenario(0);
  const alternative=source.branch_workspaces.find(workspace=>workspace.branch_id!==source.active_branch)!;
  const scene=source.scenes[0];
  const marker={id:"e0000001-0000-4000-8000-000000000002",at:{num:"1",den:"8"},label:"A private marker label"};
  const lock={id:"e0000001-0000-4000-8000-000000000003",resource:"scene:"+scene.id,
    kind:"timing" as const,note:"A private lock reason"};
  source.markers=[marker];
  source.locks=[lock];
  alternative.current_state.markers=[{...marker,at:{num:"2",den:"9"}}];

  await open(page,source);
  const entries=differences(page).locator("article");
  await expect(entries).toHaveCount(2);
  await expect(entries.filter({hasText:"marker:"+marker.id})).toContainText("1/8 s to 2/9 s");
  await expect(entries.filter({hasText:"lock:"+lock.id})).toContainText("An active timing lock is absent from this alternative");
  await expect(entries.filter({hasText:"lock:"+lock.id})).toContainText("scene:"+scene.id.slice(0,8));
  await expect(differences(page)).not.toContainText(marker.label);
  await expect(differences(page)).not.toContainText(lock.note);
  expect(await observed(page)).toEqual({project:source,requests:[]});
});
