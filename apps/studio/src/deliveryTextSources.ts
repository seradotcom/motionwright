import type { DeliverableProfile, Project, Scene } from "./types";
import { sameValue } from "./creativeProduction";
import { canvasInlineTextIssue } from "./canvasInlineText";

export interface ProtectedDeliveryText { value: string; reason: string }

/** Read-only exact source rules. Mirror Rust, without certifying the content. */
export function protectedDeliveryText(project: Project, scene: Scene, nodeId: string): ProtectedDeliveryText | null {
  if(project.production_design?.capture_boards?.some(board=>board.scene_id===scene.id)){
    const node=scene.nodes.find(node=>node.id===nodeId&&node.kind==="text");
    if(typeof node?.text==="string")return {value:node.text,reason:"Capture board source labels and synthetic disclosure must retain exact wording"};
  }
  const hero=project.production_design?.heroes.find(item=>item.scene_id===scene.id);
  const family = ({metric_evidence:"MetricEvidence",step_sequence:"StepSequence",contrast_comparison:"ContrastComparison",
    editorial_quote:"EditorialQuote"} as Record<string,string>)[hero?.config.layout ?? ""];
  const disclosure = family && hero?.baseline.find(node=>node.name===family+" / disclosure");
  if (disclosure && disclosure.id===nodeId && disclosure.text!==null)
    return {value:disclosure.text,reason:"Attached component evidence disclosure must retain its original wording"};
  const binding = project.production_design?.measured_bindings?.find(item=>item.scene_id===scene.id && item.node_id===nodeId);
  if (binding?.baseline.kind === "text")
    return {value:binding.baseline.value,reason:"Measured text must retain its bound value and units"};
  if (hero?.config.layout==="step_sequence" && hero.baseline.some(node=>node.id===nodeId && node.name==="StepSequence / wordmark")) {
    const value=scene.nodes.find(node=>node.id===nodeId)?.text;
    if (typeof value==="string") return {value,reason:"Step index must retain the current authored sequence label"};
  }
  return null;
}

export function deliveryInlineFormattingConflict(profile: DeliverableProfile): string | null {
  const overrides = profile.text_run_overrides;
  if (overrides === undefined) return null;
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides))
    return "Delivery inline formatting must be keyed by text object.";
  for (const [id, runs] of Object.entries(overrides)) {
    const copy = profile.text_overrides[id];
    if (typeof copy !== "string") return "Delivery inline formatting requires explicit local text.";
    const issue = canvasInlineTextIssue("text", copy, runs);
    if (issue) return issue;
  }
  return null;
}

export function deliveryTextSourceConflict(project: Project, profile: DeliverableProfile, scene?: Scene): string | null {
  const formattingConflict = deliveryInlineFormattingConflict(profile);
  if (formattingConflict) return formattingConflict;
  if (profile.text_run_overrides && project.scenes.some(source =>
    source.nodes.some(node => Object.hasOwn(profile.text_run_overrides!, node.id)
      && protectedDeliveryText(project, source, node.id))))
    return "Delivery inline formatting cannot replace protected source formatting.";
  const scenes = scene ? [scene] : project.scenes.filter(item=>!profile.included_scene_ids.length || profile.included_scene_ids.includes(item.id));
  for (const source of scenes) {
    const hero=project.production_design?.heroes.find(item=>item.scene_id===source.id);
    const family=({metric_evidence:"MetricEvidence",step_sequence:"StepSequence",contrast_comparison:"ContrastComparison",
      editorial_quote:"EditorialQuote"} as Record<string,string>)[hero?.config.layout??""];
    if (family && hero) {
      const base=hero.baseline.find(node=>node.name===family+" / disclosure");
      const actual=source.nodes.find(node=>node.id===base?.id);
      if(!base || !actual || base.kind!=="text" || !sameValue({...actual,property_locks:base.property_locks},base))
        return "Attached component evidence disclosure differs from its original source; restore it or explicitly detach before output";
    }
    for (const node of source.nodes) {
      if (source.renderer !== "motion-canvas" && profile.text_run_overrides?.[node.id]?.length)
        return "Delivery inline formatting requires Motion Canvas: " + node.name;
      const retained=protectedDeliveryText(project,source,node.id);
      if (retained && Object.hasOwn(profile.text_overrides,node.id) && profile.text_overrides[node.id]!==retained.value)
        return retained.reason+": "+node.name+". Restore the exact source wording or detach the binding before authoring a replacement.";
    }
  }
  return null;
}
