import { sameEditorialValue } from "./narrativeEditing";
import type { GraphProject } from "./semanticGraph";
import type { Brief, Change, CreativeReview, Project } from "./types";

export type ClaimRetirementChange = Extract<Change, { type: "retire_claim" }>;

export function retiredClaimResource(brief: Brief, resource: string): boolean {
  return brief.retired_claims?.some(entry => "claim:" + entry.claim.id === resource) ?? false;
}

export function claimRetirementReferences(project: Project, id: string) {
  return {
    beats: project.narrative.beats.filter(beat => beat.claim_ids.includes(id)),
    shots: (project.production_design?.plan?.shots ?? []).filter(shot => shot.claim_ids.includes(id)),
  };
}

export function reviewOfArchivedUnreferencedClaim(project: Project, review: CreativeReview): boolean {
  const { anchor } = review;
  if (review.kind !== "editorial" || anchor.branch_id !== project.active_branch
    || anchor.start !== null || anchor.end !== null || anchor.locale !== null || anchor.profile_id !== null
    || !anchor.claim_binding_sha256 || !/^[0-9a-f]{64}$/.test(anchor.claim_binding_sha256)) return false;
  const archived = project.brief.retired_claims?.find(entry => "claim:" + entry.claim.id === anchor.resource);
  if (!archived) return false;
  const id = archived.claim.id;
  const { beats, shots } = claimRetirementReferences(project, id);
  if (project.brief.claims.some(claim => claim.id === id) || beats.length || shots.length
    || project.production_design?.captures?.some(capture => capture.claim_id === id)) return false;
  return !(project as GraphProject).production_design?.semantic_graphs?.some(graph =>
    (graph.subject_ref.kind === "claim" && graph.subject_ref.claim_id === id)
    || graph.content.vertices.some(vertex => vertex.target?.kind === "claim" && vertex.target.claim_id === id)
    || (graph.content.kind === "causal_diagram" && graph.content.edges.some(edge =>
      edge.basis.kind === "claim_reference" && edge.basis.claim_id === id)));
}

export function claimRetirementBlocker(project: Project, id: string): string | null {
  const { beats, shots } = claimRetirementReferences(project, id);
  const scope = new Set(["project:" + project.id, "claim:" + id]);
  for (const beat of beats) {
    if (project.narrative.protected_sections.some(section => section.beat_id === beat.id))
      return "Release protection on the linked editorial beat before retiring its claim.";
    scope.add("narrative-beat:" + beat.id);
    scope.add("beat:" + beat.id);
  }
  for (const shot of shots) scope.add("scene:" + shot.scene_id);
  const lock = project.locks.find(entry => entry.kind === "content" && scope.has(entry.resource));
  return lock ? "Resource is locked: " + lock.resource + " (content)." : null;
}

export function projectClaimRetirement(project: Project, change: ClaimRetirementChange) {
  const blocker = claimRetirementBlocker(project, change.claim_id);
  if (blocker) throw new Error(blocker);
  const claim = project.brief.claims.find(entry => entry.id === change.claim_id);
  if (!claim) throw new Error("The claim is no longer active.");
  const { id, ...fields } = claim;
  if (!sameEditorialValue(fields, change.expected))
    throw new Error("The reviewed claim differs from the current claim.");
  if (!change.reason.trim() || new TextEncoder().encode(change.reason).length > 2_000)
    throw new Error("Give a retirement reason of up to 2,000 bytes.");
  const retired = project.brief.retired_claims ?? [];
  if (retired.length >= 512 || retired.some(entry => entry.claim.id === id))
    throw new Error("This claim cannot be added to the retirement archive.");
  const brief = { ...project.brief, claims: project.brief.claims.filter(entry => entry.id !== id),
    retired_claims: [...retired, { claim, reason: change.reason }] };
  const narrative = { ...project.narrative, beats: project.narrative.beats.map(beat => beat.claim_ids.includes(id)
    ? { ...beat, claim_ids: beat.claim_ids.filter(claimId => claimId !== id) } : beat) };
  const design = project.production_design;
  const plan = design?.plan;
  const production_design = plan?.shots.some(shot => shot.claim_ids.includes(id)) ? { ...design!, plan: {
    ...plan, approval: null, shots: plan.shots.map(shot => shot.claim_ids.includes(id)
      ? { ...shot, claim_ids: shot.claim_ids.filter(claimId => claimId !== id) } : shot),
  } } : design;
  return { brief, narrative, production_design };
}
