import { sameEditorialValue } from "./narrativeEditing";
import type { Brief, Change, Project } from "./types";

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
