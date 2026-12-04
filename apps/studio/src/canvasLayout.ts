import type { CanvasLayout, CanvasLayoutTemplate, CanvasNode, Proposal, Scene } from "./types";

export const layoutTemplates = {
  comparison: {
    title: "Parallel comparison",
    rationale: "Give the first two objects equal prominence and place supporting context below.",
    reviewRisk: "Check whether equal visual weight could be read as equal measured value.",
  },
  sequence: {
    title: "Three-part sequence",
    rationale: "Read the three objects from left to right in distinct stages.",
    reviewRisk: "Check whether the reading order implies timing or causality beyond the authored beat.",
  },
  focus: {
    title: "Focal object with context",
    rationale: "Give the first object the main field and stack two supporting objects beside it.",
    reviewRisk: "Check whether the supporting objects remain legible beside the main one.",
  },
} satisfies Record<CanvasLayoutTemplate, { title: string; rationale: string; reviewRisk: string }>;

export function visualRoundSummary(limit: number, saved: number, inspected: number): string {
  const parts = [`${saved} of ${limit} visual candidate slots used. This round is closed.`];
  const limited = Object.keys(layoutTemplates).length - inspected;
  const unchanged = inspected - saved;
  if (limited > 0) parts.push(limited === 1
    ? "1 strategy was left out by the chosen candidate limit."
    : `${limited} strategies were left out by the chosen candidate limit.`);
  if (unchanged > 0) parts.push(unchanged === 1
    ? "1 strategy already matched the saved composition."
    : `${unchanged} strategies already matched the saved composition.`);
  return parts.join(" ");
}

const slots = {
  comparison: [[100, 100, 780, 640], [1040, 100, 780, 640], [630, 800, 660, 180]],
  sequence: [[100, 280, 480, 500], [720, 280, 480, 500], [1340, 280, 480, 500]],
  focus: [[100, 120, 1100, 840], [1300, 120, 500, 360], [1300, 600, 500, 360]],
} as const;

export function proposalCanvasLayout(proposal: Proposal | undefined) {
  if (proposal?.edits.length !== 1) return null;
  const edit = proposal.edits[0];
  return edit.kind === "canvas_layout" ? edit.layout : null;
}

export function canvasLayoutObjects(scene: Scene): CanvasNode[] {
  const linked = new Set(scene.nodes.flatMap(node => node.relations.map(relation => relation.target_id)));
  return scene.nodes.filter(node => node.parent_id === null && node.coordinate_space === "project_pixels"
    && ["shape", "rectangle", "circle"].includes(node.kind) && !node.keyframes.length && !node.relations.length
    && !linked.has(node.id) && node.rotation_deg === 0 && node.opacity > 0 && node.width >= 1 && node.height >= 1);
}

export function previewCanvasLayout(scene: Scene, layout: CanvasLayout): CanvasNode[] {
  if (scene.renderer !== "motion-canvas" || scene.id !== layout.scene_id ||
    !scene.beats.some(beat => beat.id === layout.beat_id) || new Set(layout.node_ids).size !== 3)
    throw new Error("This visual proposal no longer has its exact authored beat and objects.");
  const nodes = canvasLayoutObjects(scene);
  const placements = new Map(layout.node_ids.map((id, index) => {
    const node = nodes.find(item => item.id === id);
    if (!node) throw new Error("A visual proposal object is missing or no longer independent.");
    const [x, y, width, height] = slots[layout.template][index];
    const scale = Math.min(width / node.width, height / node.height);
    const fittedWidth = node.width * scale, fittedHeight = node.height * scale;
    return [id, { x: x + (width - fittedWidth) / 2, y: y + (height - fittedHeight) / 2,
      width: fittedWidth, height: fittedHeight }] as const;
  }));
  return scene.nodes.map(node => placements.has(node.id) ? { ...node, ...placements.get(node.id) } : node);
}
