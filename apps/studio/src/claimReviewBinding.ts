import type { Project } from "./types";

export function claimReviewBindingInput(project: Project, resource: string): string | null {
  if (!resource.startsWith("claim:")) return null;
  const claim = project.brief.claims.find(item => "claim:" + item.id === resource);
  if (!claim) return null;
  const original = claim.source;
  const source = !original ? null
    : original.kind === "asset" ? { kind: original.kind, asset_id: original.asset_id }
    : original.kind === "url" ? { kind: original.kind, url: original.url }
    : original.kind === "project_revision" ? { kind: original.kind, revision: original.revision }
    : { kind: original.kind, label: original.label };
  const asset = source?.kind === "asset" ? project.assets.find(item => item.id === source.asset_id) : undefined;
  // Match the Rust declaration order, including nulls used by historical claims.
  return JSON.stringify(["motionwright.claim-review/1", project.generation, {
    id: claim.id, text: claim.text, source, context: claim.context,
    source_revision: claim.source_revision ?? null,
  }, asset ? [asset.content_sha256, asset.source_revision] : null]);
}

export async function claimReviewBindingDigest(input: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}
