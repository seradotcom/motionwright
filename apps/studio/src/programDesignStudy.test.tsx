import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { fixtureProject } from "./fixture";
import { seconds, type DeliverableProfile } from "./types";
import ProgramDesignStudy, { hasEditableProgramDesign } from "./ProgramDesignStudy";

function source() {
  const project = structuredClone(fixtureProject);
  const scene = project.scenes.find(item => hasEditableProgramDesign(item));
  if (!scene) throw new Error("A source Canvas scene is required.");
  const text = scene.nodes.find(item => item.kind === "text");
  if (!text) throw new Error("A saved text object is required.");
  return { project, scene, text };
}
const render = (p: ReturnType<typeof source>, profile: DeliverableProfile | null = p.project.deliverables[0]) =>
  renderToStaticMarkup(<ProgramDesignStudy project={p.project} scene={p.scene} playhead={seconds(p.scene.start)} profile={profile}/>);

describe("saved source Canvas is the Timeline Program editorial representation", () => {
  it("samples the Hold at the exact scene-local boundary even when both source times have the same float", () => {
    const p = source();
    p.scene.start = { num: "1", den: "10" };
    p.text.opacity = 0.25;
    p.text.keyframes = [{ at: { num: "1", den: "5" }, property: "opacity", value: 1, interpolation: "hold" }];
    const earlier = { num: "299999999999999999", den: "1000000000000000000" };
    const boundary = { num: "3", den: "10" };
    expect(seconds(earlier)).toBe(seconds(boundary));
    const at = (exactPlayhead: typeof boundary) => renderToStaticMarkup(
      <ProgramDesignStudy project={p.project} scene={p.scene} playhead={seconds(exactPlayhead)}
        profile={null} exactPlayhead={exactPlayhead}/>,
    ).match(new RegExp('data-canvas-node-id="' + p.text.id + '"[^>]*opacity="([^"]+)"'))?.[1];
    expect(at(earlier)).toBe("0.25");
    expect(at(boundary)).toBe("1");
  });

  it("shows actual authored object identity, text and source revision, not a generic diagram", () => {
    const p = source();
    const html = render(p);
    expect(html).toContain(p.text.text!);
    expect(html).toContain('data-canvas-node-id="' + p.text.id + '"');
    expect(html).toContain('data-source-revision="' + p.project.revision + '"');
    expect(html).toContain('aria-label="Program Canvas editorial study: not native output"');
    expect(html).toContain("DESIGN_PREVIEW");
    expect(html).toContain("EDITORIAL SOURCE CANVAS");
    expect(html).toContain("Native frames, crop, fonts and final AV require separate verification");
  });

  it("honors the saved ink palette and an explicit object fill with original IDs intact", () => {
    const p = source();
    p.project.visual_language.palette = [{name: "INK", value: "#F7EAD7"}];
    p.text.style.fill = null;
    expect(render(p)).toContain('fill="#F7EAD7"');
    p.text.style.fill = "#C17A3E";
    const html = render(p);
    expect(html).toContain('fill="#C17A3E"');
    expect(html).toContain('data-canvas-node-id="' + p.text.id + '"');
  });

  it("renders selected output text overrides without modifying original Project text", () => {
    const p = source(), original = p.text.text;
    const profile = structuredClone(p.project.deliverables[0]);
    profile.text_overrides[p.text.id] = "Localized editorial Program";
    const html = render(p,profile);
    expect(html).toContain("Localized editorial Program");
    expect(html).not.toContain(">" + original + "<");
    expect(html).toContain('data-text-origin="profile"');
    expect(html).toContain('data-selected-profile-id="' + profile.id + '"');
    expect(p.text.text).toEqual(original);
  });

  it("does not resurrect original source text when a profile explicitly contains an empty string", () => {
    const p = source(); p.text.text = "Protected source phrase";
    const profile = structuredClone(p.project.deliverables[0]);
    profile.text_overrides[p.text.id] = "";
    const html = render(p,profile);
    expect(html).not.toContain("Protected source phrase");
    expect(html).toContain('data-text-origin="profile"');
  });

  it("admits only drawable Motion Canvas sources, not unsupported engines or groups", () => {
    const p = source();
    expect(hasEditableProgramDesign(p.scene)).toBe(true);
    const otherEngine = {...p.scene, renderer:"blender" as typeof p.scene.renderer};
    expect(hasEditableProgramDesign(otherEngine)).toBe(false);
    expect(hasEditableProgramDesign({...p.scene,nodes:p.scene.nodes.map(node=>({...node,kind:"group"}))})).toBe(false);
    expect(hasEditableProgramDesign({...p.scene,nodes:[]})).toBe(false);
    expect(hasEditableProgramDesign(null)).toBe(false);
  });

  it("does not reclassify a source Canvas SVG as verified Film/AV media", () => {
    const p = source();
    const html = render(p,null);
    expect(html).toContain("not native output");
    expect(html).not.toContain("Verified native PNG");
    expect(html).not.toContain("Verified H.264/AAC master");
    expect(p.project.revision).toEqual(fixtureProject.revision);
  });
});

describe("Program design never presents an excluded source scene as part of the selected output", () => {
  it("distinguishes a missing selected profile from an admitted export cut", async () => {
    const { programSceneCutScope } = await import("./ProgramDesignStudy");
    const p = source();
    expect(programSceneCutScope(p.scene, null)).toBe("unselected");
    expect(render(p, null)).toContain('data-output-cut-scope="unselected"');
    expect(render(p, null)).not.toContain("SCENE EXCLUDED FROM SELECTED OUTPUT CUT");
  });

  it("uses Film's contract that an empty included_scene_ids list means the full sequence", async () => {
    const { programSceneCutScope } = await import("./ProgramDesignStudy");
    const p = source();
    const profile = structuredClone(p.project.deliverables[0]);
    profile.included_scene_ids = [];
    expect(programSceneCutScope(p.scene, profile)).toBe("full");
    const html = render(p, profile);
    expect(html).toContain('data-output-cut-scope="full"');
    expect(html).not.toContain("SCENE EXCLUDED FROM SELECTED OUTPUT CUT");
  });

  it("shows a saved scene included in a partial cut without suppressing the original creative content", async () => {
    const { programSceneCutScope } = await import("./ProgramDesignStudy");
    const p = source();
    const profile = structuredClone(p.project.deliverables[0]);
    profile.included_scene_ids = [p.scene.id];
    expect(programSceneCutScope(p.scene, profile)).toBe("included");
    const html = render(p, profile);
    expect(html).toContain('data-output-cut-scope="included"');
    expect(html).toContain(p.text.text!);
    expect(html).not.toContain("SCENE EXCLUDED FROM SELECTED OUTPUT CUT");
  });

  it("clearly warns about a real output cut excluding the selected editable scene", async () => {
    const { programSceneCutScope } = await import("./ProgramDesignStudy");
    const p = source();
    const profile = structuredClone(p.project.deliverables[0]);
    profile.included_scene_ids = ["018f0000-0000-7000-8000-0000000002a1"];
    expect(programSceneCutScope(p.scene, profile)).toBe("excluded");
    const html = render(p, profile);
    expect(html).toContain('data-output-cut-scope="excluded"');
    expect(html).toContain("SCENE EXCLUDED FROM SELECTED OUTPUT CUT");
    expect(html).toContain("This editable source scene will not be exported in this profile");
    expect(html).toContain('role="status"');
    expect(html).toContain('data-canvas-node-id="' + p.text.id + '"');
  });

  it("profile switching changes the source-only disclosure without mutating Project revision or source text", async () => {
    const p = source(), original = structuredClone(p.project);
    const excluded = structuredClone(p.project.deliverables[0]);
    excluded.included_scene_ids = ["018f0000-0000-7000-8000-0000000002a1"];
    const included = {...excluded, included_scene_ids: [p.scene.id]};
    const red = render(p, excluded), green = render(p, included), full = render(p);
    expect(red).toContain('data-output-cut-scope="excluded"');
    expect(green).toContain('data-output-cut-scope="included"');
    expect(full).toContain('data-output-cut-scope="full"');
    expect(p.project).toEqual(original);
  });
});

describe("excluded-scene source text remains authentic despite leftover localized profile fields", () => {
  it("renders the original saved node text, not a stale override for a scene omitted from the selected cut", () => {
    const p = source();
    p.text.text = "Original author copy outside the deliverable";
    const profile = structuredClone(p.project.deliverables[0]);
    profile.included_scene_ids = ["018f0000-0000-7000-8000-0000000002a1"];
    profile.text_overrides[p.text.id] = "Localized words that must not appear";
    const html = render(p, profile);
    expect(html).toContain('data-output-cut-scope="excluded"');
    expect(html).toContain("Original author copy outside the deliverable");
    expect(html).not.toContain("Localized words that must not appear");
    expect(html).toContain('data-text-origin="source"');
  });
});
