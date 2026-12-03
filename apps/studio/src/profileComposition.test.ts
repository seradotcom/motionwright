import { describe, expect, it } from "vitest";
import { applyChange } from "./api";
import { fixtureProject } from "./fixture";
import { defaultHeroConfig, emptyProductionDesign } from "./creativeProduction";
import { defaultProceduralConfig, proceduralGridDimensionsForOutput, realizeProceduralField, realizeProceduralFieldForOutput } from "./proceduralField";
import { reflowSceneForProfile, sampleProfileLayout } from "./profileComposition";
import { rationalSeconds } from "./types";
import type { DeliverableProfile, Project } from "./types";

const ID = "00000000-0000-4000-8000-000000000095";
function base(): Project {
  const p = structuredClone(fixtureProject);
  p.locks = []; p.reviews = []; p.branch_workspaces = []; p.production_design = emptyProductionDesign();
  p.scenes = [{ ...p.scenes[0], nodes: [], beats: [], start: rationalSeconds(0), duration: rationalSeconds(6),
    camera: { ...p.scenes[0].camera, center_x: 960, center_y: 540, zoom: 1, rotation_deg: 0 }, renderer: "motion-canvas", status: "draft" }];
  return p;
}
const config = () => ({ ...defaultProceduralConfig(), distribution: "adaptive_grid" as const, count: 24 });
const profile = (p: Project, width = 1080, height = 1920): DeliverableProfile => ({
  ...p.deliverables[0], width, height, framing_strategy: "replan",
});
async function saved(p = base(), sequence = false) {
  return applyChange(p, { type: "upsert_procedural_field", scene_id: p.scenes[0].id, instance_id: ID,
    config: { ...config(), reveal_step_frames: sequence ? 3 : 0 } });
}

describe("responsive procedural composition in the existing profile path", () => {
  it("reflows 24 original objects across wide, square and portrait without changing their identities or source", async () => {
    const c = config(), source = structuredClone(c), original = await realizeProceduralField(ID, c);
    for (const [width, height, columns, rows] of [[1920, 1080, 6, 4], [1080, 1080, 5, 5], [1080, 1920, 4, 6]]) {
      expect(proceduralGridDimensionsForOutput(c, width, height)).toEqual({ columns, rows });
      const nodes = await realizeProceduralFieldForOutput(ID, c, width, height);
      expect(nodes.map(node => node.id)).toEqual(original.map(node => node.id));
      expect(nodes.every(node => node.width === c.size && node.height === c.size)).toBe(true);
      expect(new Set(nodes.map(node => node.x)).size).toBe(columns);
      expect(new Set(nodes.map(node => node.y)).size).toBe(rows);
      if (width === 1920) expect(nodes).toEqual(original);
    }
    expect(c).toEqual(source);
  });
  it("retains manual distributions and Crop source layout instead of implying a different authoring choice", async () => {
    for (const distribution of ["grid", "staggered", "scatter", "radial", "spiral"] as const) {
      const c = { ...config(), distribution };
      expect(await realizeProceduralFieldForOutput(ID, c, 1080, 1920)).toEqual(await realizeProceduralField(ID, c));
    }
    const p = await saved(), target = { ...profile(p), framing_strategy: "crop" as const, crop_approved: true };
    expect(await reflowSceneForProfile(p, p.scenes[0], target)).toEqual(p.scenes[0]);
  });
  it("preserves individual paint, entrance timing and the saved baseline through reflow and serialization", async () => {
    let p = await saved(base(), true);
    const first = p.scenes[0].nodes[0];
    p = await applyChange(p, { type: "update_canvas_style", scene_id: p.scenes[0].id, node_id: first.id,
      style: { ...first.style, fill: "#FFAA22" } });
    const source = structuredClone(p), target = profile(p);
    const output = await reflowSceneForProfile(p, p.scenes[0], target);
    expect(output.nodes[0].style.fill).toBe("#FFAA22");
    expect(output.nodes.map(node => node.id)).toEqual(p.scenes[0].nodes.map(node => node.id));
    for (const node of output.nodes) {
      const original = p.scenes[0].nodes.find(value => value.id === node.id)!;
      expect(node.keyframes.map(key => [key.at, key.property, key.interpolation])).toEqual(original.keyframes.map(key => [key.at, key.property, key.interpolation]));
    }
    expect(output.nodes[0].x).not.toBe(p.scenes[0].nodes[0].x);
    expect(p).toEqual(source);
    const reopened: Project = JSON.parse(JSON.stringify(p));
    expect(await reflowSceneForProfile(reopened, reopened.scenes[0], target)).toEqual(output);
  });
  it("refuses an ambiguous human position override without rewriting it", async () => {
    const p = await saved(), first = p.scenes[0].nodes[0];
    first.x += 5;
    const original = structuredClone(p);
    await expect(reflowSceneForProfile(p, p.scenes[0], profile(p))).rejects.toThrow(/override conflict/);
    expect(p).toEqual(original);
  });
  it("reflows a Hero and the adaptive field together while preserving other scene objects", async () => {
    let p = base();
    p = await applyChange(p, { type: "upsert_product_hero", scene_id: p.scenes[0].id,
      instance_id: "00000000-0000-4000-8000-000000000005", config: { ...defaultHeroConfig(), motion: false } });
    p = await saved(p);
    const output = await reflowSceneForProfile(p, p.scenes[0], profile(p));
    const heroIds = new Set(p.production_design!.heroes[0].baseline.map(node => node.id));
    expect(output.nodes).toHaveLength(p.scenes[0].nodes.length);
    expect(output.nodes.filter(node => heroIds.has(node.id))).toHaveLength(heroIds.size);
    expect(output.nodes.map(node => node.id).sort()).toEqual(p.scenes[0].nodes.map(node => node.id).sort());
    expect(new Set(output.nodes.filter(node => !heroIds.has(node.id)).map(node => node.x)).size).toBe(4);
  });
  it("samples the same saved pan and full delayed entrances before exact output projection", async () => {
    const p = await saved(base(), true), scene = p.scenes[0], target = profile(p);
    scene.camera.center_x = 980;
    p.production_design!.camera_reframes = [{ id: "00000000-0000-4000-8000-000000000072", scene_id: scene.id,
      component_version: 1, start_center_x: 960, start_center_y: 540, end_center_x: 980, end_center_y: 540, duration_frames: 60 }];
    const output = await reflowSceneForProfile(p, scene, target), sampled = sampleProfileLayout(p, output, target, 1);
    expect(sampled.nodes[0]).toMatchObject({ x: 149.625, y: 375, width: 18, height: 18, opacity: 1 });
    expect(sampled.nodes.at(-1)?.opacity).toBe(0);
    expect(sampled.nodes.every(node => !node.keyframes.length && !node.relations.length)).toBe(true);
    expect(sampled.boundaryIssues).toEqual([]);
  });
  it("exposes unavailable camera and safe-area conflicts without clamping source coordinates", async () => {
    const p = await saved(), target = profile(p);
    p.scenes[0].camera.zoom = 2;
    expect(() => sampleProfileLayout(p, p.scenes[0], target, 0)).toThrow("planar camera");
    p.scenes[0].camera.zoom = 1;
    p.scenes[0].nodes[0].x = -20;
    const source = structuredClone(p);
    const sample = sampleProfileLayout(p, p.scenes[0], target, 0);
    expect(sample.boundaryIssues.some(issue => issue.startsWith(p.scenes[0].nodes[0].name))).toBe(true);
    expect(sample.nodes[0].x).toBeLessThan(0);
    expect(p).toEqual(source);
  });
  it("uses the saved visual layout inset across output aspects without changing geometry", () => {
    const project = base(), scene = project.scenes[0];
    const original = fixtureProject.scenes.flatMap(candidate => candidate.nodes).find(node => node.kind === "text")!;
    const node = { ...structuredClone(original), x: 120, y: 260, width: 220, height: 200,
      parent_id: null, opacity: 1, rotation_deg: 0, relations: [], keyframes: [] };
    scene.nodes = [node];
    for (const [width, height] of [[1920, 1080], [1080, 1080], [1080, 1920]]) {
      const target = profile(project, width, height);
      const original = sampleProfileLayout(project, scene, target, 0);
      const saved = { ...project, visual_language: { ...project.visual_language,
        layout_tokens: [{ name: "safe-area-inset", value: "12%" }] } };
      const study = sampleProfileLayout(saved, scene, target, 0);
      expect(original.boundaryIssues).toEqual([]);
      expect(study.boundaryIssues).toEqual([node.name + ": sampled geometry crosses the saved 12% layout inset."]);
      expect(study.nodes).toEqual(original.nodes);
    }
    expect(node.x).toBe(120);
  });
  it("projects the saved local inline formatting without changing the source", async () => {
    const p = base(), scene = p.scenes[0];
    const node = structuredClone(fixtureProject.scenes.flatMap(scene => scene.nodes).find(node => node.kind === "text")!);
    node.parent_id = null;
    node.text = "Original copy";
    node.style.text_runs = [{ text: node.text, weight: 700, color: null }];
    scene.nodes = [node];
    const localized = "Texte français";
    const runs = [{ text: "Texte ", weight: null, color: null }, { text: "français", weight: 600, color: "#336699" }];
    const target = {
      ...profile(p, 1920, 1080), language: "fr-FR",
      text_overrides: { [node.id]: localized }, text_run_overrides: { [node.id]: runs },
    };
    const projected = await reflowSceneForProfile(p, scene, target);
    expect(projected.nodes[0].text).toBe(localized);
    expect(projected.nodes[0].style.text_runs).toEqual(runs);
    expect(node.style.text_runs).toEqual([{ text: "Original copy", weight: 700, color: null }]);
  });

  it("reports authored localized line height overflow inside the safe area and admits the exact edge", async () => {
    const p = base(), scene = p.scenes[0];
    const original = fixtureProject.scenes.flatMap(candidate => candidate.nodes).find(node => node.kind === "text")!;
    const node = { ...structuredClone(original), x: 710, y: 510, width: 500, height: 64,
      parent_id: null, opacity: 1, rotation_deg: 0, text: "Original source", relations: [], keyframes: [],
      style: { ...original.style, font_size: 25, line_height: 1.2 } };
    scene.nodes = [node];
    const localized = "Première idée\nDeuxième idée";
    const target = { ...profile(p), language: "fr-FR", text_overrides: { [node.id]: localized } };
    expect(sampleProfileLayout(p, scene, target, 0).boundaryIssues).toEqual([]);
    await expect(reflowSceneForProfile(p, scene, target)).rejects.toThrow(/exceed the output text box/i);
    expect(node.text).toBe("Original source");
    node.height = 65;
    expect((await reflowSceneForProfile(p, scene, target)).nodes[0].text).toBe(localized);

    target.text_overrides[node.id] += "\n";
    node.height = 89;
    await expect(reflowSceneForProfile(p, scene, target)).rejects.toThrow(/exceed the output text box/i);
    node.height = 90;
    expect((await reflowSceneForProfile(p, scene, target)).nodes[0].text).toBe(localized + "\n");
  });

  it("checks profile and generation budgets before realization", async () => {
    for (const [width, height] of [[319, 1080], [1080, 7681], [NaN, 1080], [1080.5, 1920]])
      await expect(realizeProceduralFieldForOutput(ID, config(), width, height)).rejects.toThrow("dimensions");
    await expect(realizeProceduralFieldForOutput(ID, { ...config(), count: 65 }, 1080, 1920)).rejects.toThrow("budget");
  });
});

it("validates retained group motion before profile sampling can erase its tracks", () => {
  const p=base(),scene=p.scenes[0];
  const node=structuredClone(fixtureProject.scenes[0].nodes[0]);
  Object.assign(node,{kind:"group",parent_id:null,keyframes:[{at:{num:"1",den:"1"},property:"x",value:25,interpolation:"linear"}],
    relations:[],rotation_deg:0,opacity:1});
  scene.nodes=[node];
  const original=structuredClone(scene);
  expect(()=>sampleProfileLayout(p,scene,profile(p),0)).toThrow("hierarchy is unresolved");
  expect(scene).toEqual(original);
});

describe("delivery-local Hero copy is realized before the output layout",()=>{
  async function heroSource(headline = "An original idea"){
    const p=base();
    return applyChange(p,{type:"upsert_product_hero",scene_id:p.scenes[0].id,
      instance_id:"00000000-0000-4000-8000-000000000005",
      config:{...defaultHeroConfig(),motion:false,headline,body:"The supporting source."}});
  }
  it("retains all authored words and local copy after three aspect-specific line layouts",async()=>{
    let p=await heroSource();
    const heading=p.scenes[0].nodes.find(node=>node.name.endsWith(" / headline"))!;
    p=await applyChange(p,{type:"update_canvas_style",scene_id:p.scenes[0].id,node_id:heading.id,
      style:{...heading.style,fill:"#FFAA22"}});
    const source=structuredClone(p);
    for(const [width,height,copy] of [[1920,1080,"A clear idea for all"],[1080,1080,"Ideas claras para todos"],
      [1080,1920,"Klare Ideen f\u00fcr alle"]] as const){
      const target={...profile(p,width,height),text_overrides:{[heading.id]:copy}};
      const projected=await reflowSceneForProfile(p,p.scenes[0],target);
      const result=projected.nodes.find(node=>node.id===heading.id)!;
      expect(result.text?.replaceAll("\n"," ")).toBe(copy);
      expect(result.style.fill).toBe("#FFAA22");
      expect(result.id).toBe(heading.id);
      expect(target.text_overrides[heading.id]).toBe(copy);
      expect(projected.nodes.map(node=>node.id)).toEqual(p.scenes[0].nodes.map(node=>node.id));
      if(height>width)expect(result.text).toBe("Klare Ideen f\u00fcr\nalle");
      expect(p).toEqual(source);
    }
  });
  it("preserves inherited Hero styles when only the aspect layout wraps the heading", async () => {
    const p=await heroSource("Ideas claras y datos");
    const scene=p.scenes[0], heading=scene.nodes.find(node=>node.name.endsWith(" / headline"))!;
    expect(heading.text).toBe("Ideas claras y datos");
    const styled=await applyChange(p,{type:"update_canvas_style",scene_id:scene.id,node_id:heading.id,
      style:{...heading.style,text_runs:[
        {text:"Ideas claras ",weight:null,color:null},
        {text:"y datos",weight:600,color:"#336699"},
      ]}});
    const target=profile(styled,1080,1920);
    const reflowed=await reflowSceneForProfile(styled,styled.scenes[0],target);
    const projected=reflowed.nodes.find(node=>node.id===heading.id)!;
    expect(projected.text).toBe("Ideas claras y\ndatos");
    expect(projected.style.text_runs?.at(-1)).toEqual({text:"y\ndatos",weight:600,color:"#336699"});
    expect(styled.scenes[0].nodes.find(node=>node.id===heading.id)?.style.text_runs?.at(-1)?.text).toBe("y datos");
  });

  it("uses a saved local exception over source copy, then reopens without changing either",async()=>{
    let p=await heroSource();
    const heading=p.scenes[0].nodes.find(node=>node.name.endsWith(" / headline"))!;
    const target={...profile(p,1080,1920),text_overrides:{[heading.id]:"Ideas claras para todos"}};
    p=await applyChange(p,{type:"upsert_deliverable",profile:target});
    const saved=structuredClone(p);
    const stored=p.deliverables.find(item=>item.id===target.id)!;
    const result=await reflowSceneForProfile(p,p.scenes[0],stored);
    expect(result.nodes.find(node=>node.id===heading.id)?.text).toBe("Ideas claras para\ntodos");
    const reopened:Project=JSON.parse(JSON.stringify(p));
    expect(await reflowSceneForProfile(reopened,reopened.scenes[0],reopened.deliverables.find(item=>item.id===target.id)!)).toEqual(result);
    const styled = { ...stored, text_run_overrides: { [heading.id]: [
      { text: "Ideas claras ", weight: null, color: null },
      { text: "para todos", weight: 600, color: "#336699" },
    ] } };
    const savedStyled=await applyChange(p,{type:"upsert_deliverable",profile:styled});
    const restored:Project=JSON.parse(JSON.stringify(savedStyled));
    const localProfile=restored.deliverables.find(item=>item.id===styled.id)!;
    const reflowed=await reflowSceneForProfile(restored,restored.scenes[0],localProfile);
    const localHeading=reflowed.nodes.find(node=>node.id===heading.id)!;
    expect(localHeading.text).toBe("Ideas claras para\ntodos");
    expect(localHeading.style.text_runs).toEqual([
      { text: "Ideas claras ", weight: null, color: null },
      { text: "para\ntodos", weight: 600, color: "#336699" },
    ]);
    expect(localProfile).toEqual(styled);
    expect(restored.scenes).toEqual(savedStyled.scenes);
    expect(await reflowSceneForProfile(p, p.scenes[0], {
      ...styled, text_run_overrides: { [heading.id]: [] },
    })).toEqual({
      ...result,
      nodes: result.nodes.map(node => node.id === heading.id ? { ...node, style: { ...node.style, text_runs: [] } } : node),
    });
    expect(p).toEqual(saved);
    expect(heading.text).toBe("An original idea");
  });
  it("reports overlong, whitespace-changing and manually conflicting variants without replacing source",async()=>{
    const p=await heroSource(),heading=p.scenes[0].nodes.find(node=>node.name.endsWith(" / headline"))!;
    for(const copy of ["A".repeat(60),"Ideas  claras","Un texto\n\nOtro texto"]){
      const target={...profile(p),text_overrides:{[heading.id]:copy}};
      await expect(reflowSceneForProfile(p,p.scenes[0],target)).rejects.toThrow();
    }
    heading.x+=5;
    const before=structuredClone(p);
    await expect(reflowSceneForProfile(p,p.scenes[0],{...profile(p),text_overrides:{[heading.id]:"Ideas claras para todos"}}))
      .rejects.toThrow(/override conflict/);
    expect(p).toEqual(before);
  });
  it("keeps Crop and ordinary noncomponent overrides literal, without a second wrapping pass",async()=>{
    const p=await heroSource(),heading=p.scenes[0].nodes.find(node=>node.name.endsWith(" / headline"))!;
    const raw="  Literal\ncopy  ";
    const target={...profile(p),framing_strategy:"crop" as const,text_overrides:{[heading.id]:raw}};
    expect((await reflowSceneForProfile(p,p.scenes[0],target)).nodes.find(node=>node.id===heading.id)?.text).toBe(raw);
    p.production_design=emptyProductionDesign();
    expect((await reflowSceneForProfile(p,p.scenes[0],{...target,framing_strategy:"replan"})).nodes.find(node=>node.id===heading.id)?.text).toBe(raw);
  });
});

describe("specialized delivery copy and protected source semantics",()=>{
  async function source(layout:"metric_evidence"|"step_sequence"){
    const p=base();
    return applyChange(p,{type:"upsert_product_hero",scene_id:p.scenes[0].id,
      instance_id:"00000000-0000-4000-8000-000000000005",
      config:{...defaultHeroConfig(),layout,motion:false,headline:layout==="metric_evidence"?"42% growth":"Inspect",
        body:"Retain the original source.",wordmark:layout==="metric_evidence"?"DATA":"02 / 04"}});
  }
  it("reflows both specialized titles and body without replacing the step index or evidence disclaimer",async()=>{
    for(const layout of ["metric_evidence","step_sequence"] as const){
      const p=await source(layout),scene=p.scenes[0],before=structuredClone(p);
      const headline=scene.nodes[1],body=scene.nodes[2],wordmark=scene.nodes[3],notice=scene.nodes[5];
      for(const [width,height] of [[1920,1080],[1080,1080],[1080,1920]]){
        const title=layout==="metric_evidence"?"42% en total":"Revisa la fuente";
        const explanation="Conserva el origen y revisa cada detalle del material.";
        const target={...profile(p,width,height),text_overrides:{[headline.id]:title,[body.id]:explanation,
          [notice.id]:notice.text!,[wordmark.id]:wordmark.text!}};
        const out=await reflowSceneForProfile(p,scene,target);
        expect(out.nodes[1].text?.replaceAll("\n"," ")).toBe(title);
        expect(out.nodes[2].text?.replaceAll("\n"," ")).toBe(explanation);
        expect(out.nodes[2].text).toContain("\n");
        expect(out.nodes[3].text).toBe(wordmark.text);
        expect(out.nodes[5].text).toBe(notice.text);
        expect(out.nodes.map(node=>node.id)).toEqual(scene.nodes.map(node=>node.id));
        expect(p).toEqual(before);
      }
    }
  });
  it("rejects changed disclosure and sequence label at Save and at output projection",async()=>{
    for(const layout of ["metric_evidence","step_sequence"] as const){
      let p=await source(layout);
      const scene=p.scenes[0],notice=scene.nodes[5],wordmark=scene.nodes[3],before=structuredClone(p);
      for(const targetId of layout==="step_sequence"?[notice.id,wordmark.id]:[notice.id]){
        const target={...profile(p),text_overrides:{[targetId]:"Verified 99"}};
        await expect(applyChange(p,{type:"upsert_deliverable",profile:target})).rejects.toThrow(/disclosure|Step index/);
        await expect(reflowSceneForProfile(p,scene,target)).rejects.toThrow(/disclosure|Step index/);
      }
      expect(p).toEqual(before);
      const exact={...profile(p),text_overrides:{[notice.id]:notice.text!,[wordmark.id]:wordmark.text!}};
      p=await applyChange(p,{type:"upsert_deliverable",profile:exact});
      expect(p.deliverables.find(item=>item.id===exact.id)?.text_overrides).toEqual(exact.text_overrides);
      const reopened:Project=JSON.parse(JSON.stringify(p));
      const output=await reflowSceneForProfile(reopened,reopened.scenes[0],reopened.deliverables.find(item=>item.id===exact.id)!);
      expect(output.nodes[5].text).toBe(notice.text);
    }
  });
  it("rejects a historical StepSequence with missing or altered original disclosure without rewriting it",async()=>{
    const p=await source("step_sequence");
    const scene=p.scenes[0];
    scene.nodes[5].opacity=0;
    const before=structuredClone(p);
    await expect(reflowSceneForProfile(p,scene,profile(p))).rejects.toThrow(/disclosure differs/);
    scene.nodes.pop();
    await expect(reflowSceneForProfile(p,scene,profile(p))).rejects.toThrow(/disclosure differs/);
    expect(p.scenes[0].nodes).toEqual(before.scenes[0].nodes.slice(0,-1));
  });
});
