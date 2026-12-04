import { invoke } from "@tauri-apps/api/core";
import type { EffectGrantReceipt, Project } from "./types";

const revision = /^rev_[a-f0-9]{32}$/;
const assetId = /^asset_[a-f0-9]{32}$/;
const freshness = ["current", "stale", "unknown"] as const;
const explanations = {
  observation_required: "A new source observation is required",
  coverage_incomplete: "Dependency coverage is incomplete",
  output_diverged: "The output diverged from its recorded result",
  verification_unknown: "Verification is unknown",
  verification_failed: "Verification failed",
  determinant_changed: "A production dependency changed",
  determinant_unknown: "A production dependency is unknown",
  input_changed: "The input revision changed",
  input_stale: "The input is stale",
  input_missing: "The input is missing",
  input_unknown: "The input is unobserved",
} as const;

type ReasonKind = keyof typeof explanations;
interface SourceRevision {
  asset: string;
  label: string;
  used_revision: string;
  observed_revision: string | null;
}
interface GraphReason { kind: ReasonKind; asset?: string; key?: string }
interface DependencyCauses {
  incomplete: boolean;
  paths: { inputs: SourceRevision[]; reason: GraphReason }[];
}
export interface CanonicalProvenance {
  schema: "semwright.native-graph-provenance/1";
  subject_generation?: string | null;
  subject_revision?: string | null;
  subject_sha256?: string | null;
  view: {
    snapshot: number;
    asset: {
      asset: { id: string; label: string; locator: {
        kind: "native"; resource: { provider: string; resource: string }; stable_id: string;
      } };
      latest_revision: string | null;
      knowledge: { freshness: typeof freshness[number] };
    };
    reasons: GraphReason[];
    unknown_frontier: boolean;
    truncated: boolean;
  };
  inputs: (SourceRevision & { requires_reconcile: boolean })[];
  dependency_causes?: DependencyCauses;
}

function validRevision(value: unknown): boolean {
  return value === null || typeof value === "string" && revision.test(value);
}

export function provenanceExplanation(reason: GraphReason,
  input?: SourceRevision): string {
  const source = input?.label ?? reason.asset ?? reason.key;
  const label = explanations[reason.kind];
  return source ? label + " · " + source : label;
}

interface ProjectGraphReadback {
  report: CanonicalProvenance;
  connectionIdentity: string;
}

function checkedGraphConnection(identity: unknown): string {
  if (typeof identity !== "string" || !/^[a-f0-9]{64}$/.test(identity))
    throw new Error("Graph response did not identify the selected connection.");
  return identity;
}

export async function readCanonicalProvenance(project: Project, subject: string): Promise<ProjectGraphReadback | null> {
  if (subject !== project.id && !project.assets.some(asset => asset.id === subject))
    throw new Error("Select a source in the saved project.");
  const result = await invoke<{ connection_identity?: unknown } | null>("native_dependency_provenance", { request: {
    project_id: project.id, generation: project.generation, revision: project.revision, subject,
  } });
  return result === null ? null : {
    report: parseCanonicalProvenance(project, subject, result),
    connectionIdentity: checkedGraphConnection(result?.connection_identity),
  };
}

export async function readSavedMasterGraphProvenance(
  project: Project, receiptId: string, deliverableId: string, sourceRevision: number, sha256: string,
): Promise<ProjectGraphReadback | null> {
  const result = await invoke<{ connection_identity?: unknown } | null>("native_dependency_provenance", { request: {
    project_id: project.id, generation: project.generation, revision: project.revision, subject: receiptId,
    saved_master: { deliverable_id: deliverableId, source_revision: sourceRevision, expected_master_sha256: sha256 },
  } });
  return result === null ? null : {
    report: parseCanonicalProvenance(project, receiptId, result, { sourceRevision, sha256 }),
    connectionIdentity: checkedGraphConnection(result?.connection_identity),
  };
}

async function requestGraphGrant(project: Project, subject: string, isCurrent: () => boolean) {
  const scope = { project_id: project.id, generation: project.generation, revision: project.revision };
  const grant = await invoke<EffectGrantReceipt & { graph_connection_identity?: unknown }>("issue_effect_grant", {
    request: { ...scope, effect: "reconcile_graph", subject },
  });
  if (!isCurrent()) throw new Error("The selected project changed before Graph reconciliation.");
  if (grant?.effect !== "reconcile_graph" || grant.project_id !== scope.project_id
    || grant.generation !== scope.generation || grant.revision !== scope.revision
    || grant.one_time !== true || typeof grant.token !== "string"
    || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(grant.token)) {
    throw new Error("Graph permission did not match the saved project revision.");
  }
  return {
    request: { ...scope, effect_grant: grant.token },
    connectionIdentity: grant.graph_connection_identity,
  };
}

export const projectGraphUnconfirmed =
  "Graph reconciliation could not be confirmed. Read Graph provenance before another attempt.";

export function confirmsRecordedProjectRevision(
  project: Project, report: CanonicalProvenance, revision = String(project.revision),
): boolean {
  return report.subject_generation === project.generation
    && report.subject_revision === revision
    && report.view.asset.knowledge.freshness === "current"
    && report.view.asset.latest_revision !== null;
}

export async function recordCanonicalProjectRevision(
  project: Project,
  isCurrent: () => boolean,
  beforeDispatch: (connectionIdentity: string) => void,
): Promise<ProjectGraphReadback | { outcome: "not_recorded"; message: string; connectionIdentity: string }> {
  const grant = await requestGraphGrant(project, project.id, isCurrent);
  const connectionIdentity = checkedGraphConnection(grant.connectionIdentity);
  beforeDispatch(connectionIdentity);
  try {
    const result = await invoke<{ outcome?: string; message?: unknown; connection_identity?: unknown }>(
      "reconcile_native_project_graph", { request: grant.request },
    );
    if (result?.outcome === "not_recorded" && typeof result.message === "string"
      && result.message.length > 0 && result.message.length <= 240) {
      return { outcome: "not_recorded", message: result.message, connectionIdentity };
    }
    if (result?.outcome !== undefined || result?.connection_identity !== connectionIdentity)
      throw new Error(projectGraphUnconfirmed);
    const report = parseCanonicalProvenance(project, project.id, result);
    if (!confirmsRecordedProjectRevision(project, report)) throw new Error("Missing current Graph revision.");
    return { report, connectionIdentity };
  } catch {
    throw new Error(projectGraphUnconfirmed);
  }
}

interface SavedMasterSelection {
  receiptId: string;
  deliverableId: string;
  sourceRevision: number;
  sha256: string;
}

type MasterGraphWrite =
  | { outcome: "recorded"; report: CanonicalProvenance; connectionIdentity: string }
  | { outcome: "not_recorded"; message: string; connectionIdentity: string }
  | { outcome: "unknown" };

export async function recordSavedMasterGraphProvenance(
  project: Project, master: SavedMasterSelection, isCurrent: () => boolean,
  beforeDispatch: (connectionIdentity: string) => void,
): Promise<MasterGraphWrite> {
  const grant = await requestGraphGrant(project, "saved-master|" + master.receiptId, isCurrent);
  const connectionIdentity = checkedGraphConnection(grant.connectionIdentity);
  beforeDispatch(connectionIdentity);
  try {
    const result = await invoke<{ outcome?: string; message?: string; connection_identity?: unknown }>("reconcile_native_project_graph", {
      request: {
        ...grant.request,
        saved_master: { receipt_id: master.receiptId, source: {
          deliverable_id: master.deliverableId, source_revision: master.sourceRevision,
          expected_master_sha256: master.sha256,
        } },
      },
    });
    if (result?.outcome === "recorded" && result.connection_identity === connectionIdentity) {
      const report = parseCanonicalProvenance(project, master.receiptId, result, master);
      if (report.view.asset.latest_revision !== null) return { outcome: "recorded", report, connectionIdentity };
    }
    if (result?.outcome === "not_recorded" && typeof result.message === "string"
      && result.message.length > 0 && result.message.length <= 240) {
      return { outcome: "not_recorded", message: result.message, connectionIdentity };
    }
  } catch {
    // The Desktop command may already have sent the owner-authorized write.
  }
  return { outcome: "unknown" };
}

function dependencyPathsMatch(report: CanonicalProvenance): boolean {
  const causes = report.dependency_causes;
  if (causes === undefined) return true;
  return causes !== null && typeof causes.incomplete === "boolean" && Array.isArray(causes.paths)
    && causes.paths.length <= 24 && causes.paths.every(path => {
      if (!path || !Array.isArray(path.inputs) || path.inputs.length === 0 || path.inputs.length > 8) return false;
      const seen = new Set([report.view.asset.asset.id]);
      const terminalInput = path.reason?.kind === "input_changed" || path.reason?.kind === "input_missing";
      for (const [index, hop] of path.inputs.entries()) {
        if (!hop || typeof hop.asset !== "string" || !assetId.test(hop.asset) || seen.has(hop.asset)
          || typeof hop.label !== "string" || !hop.label || typeof hop.used_revision !== "string"
          || !revision.test(hop.used_revision) || !validRevision(hop.observed_revision)
          || ((!terminalInput || index < path.inputs.length - 1)
            && hop.observed_revision !== hop.used_revision)) return false;
        seen.add(hop.asset);
      }
      const first = path.inputs[0];
      if (!report.inputs.some(input => input.asset === first.asset && input.label === first.label
        && input.used_revision === first.used_revision && input.observed_revision === first.observed_revision)
        || !report.view.reasons.some(reason => reason.kind === "input_stale" && reason.asset === first.asset))
        return false;
      switch (path.reason?.kind) {
        case "input_changed":
        case "input_missing":
          return path.inputs.length > 1 && path.inputs.at(-1)?.asset === path.reason.asset;
        case "determinant_changed":
          return typeof path.reason.key === "string";
        case "output_diverged":
        case "verification_failed":
          return true;
        default:
          return false;
      }
    });
}

function parseCanonicalProvenance(project: Project, subject: string, result: unknown,
  savedMaster?: { sourceRevision: number; sha256: string }): CanonicalProvenance {
  const response = result as { project_id?: string; generation?: string; revision?: number; subject?: string;
    graph_project?: string; source_revision?: number; provenance?: CanonicalProvenance } | null;
  const report = response?.provenance;
  const view = report?.view;
  const locator = view?.asset?.asset?.locator;
  const observedGeneration = report?.subject_generation;
  const exactGeneration = observedGeneration === project.generation
    || (observedGeneration == null && view?.asset?.latest_revision === null
      && view.asset.knowledge?.freshness === "unknown" && report?.inputs?.length === 0);
  const observedRevision = report?.subject_revision;
  const projectRevision = typeof observedRevision === "string" ? Number(observedRevision) : NaN;
  const savedProjectRevision = subject !== project.id || (observedRevision == null
    ? view?.asset?.knowledge?.freshness !== "current"
    : Number.isSafeInteger(projectRevision) && projectRevision >= 0
      && projectRevision <= project.revision && String(projectRevision) === observedRevision);
  const exactMaster = !savedMaster || (response?.source_revision === savedMaster.sourceRevision
    && report?.subject_revision === String(savedMaster.sourceRevision)
    && report?.subject_generation === project.generation && report.subject_sha256 === savedMaster.sha256);
  if (response?.project_id !== project.id || response.generation !== project.generation || !savedProjectRevision || !exactMaster
    || response.revision !== project.revision || response.subject !== subject || !exactGeneration
    || typeof response.graph_project !== "string" || !/^prj_[a-f0-9]{32}$/.test(response.graph_project)
    || report?.schema !== "semwright.native-graph-provenance/1" || !view
    || locator?.kind !== "native" || locator.resource?.provider !== "driver:motionwright"
    || locator.resource.resource !== "project:" + project.id || locator.stable_id !== subject
    || !Number.isSafeInteger(view.snapshot) || view.snapshot < 0
    || typeof view.asset.asset.id !== "string" || !assetId.test(view.asset.asset.id)
    || typeof view.asset.asset.label !== "string" || !validRevision(view.asset.latest_revision)
    || !freshness.includes(view.asset.knowledge?.freshness)
    || typeof view.unknown_frontier !== "boolean" || typeof view.truncated !== "boolean"
    || !Array.isArray(report.inputs) || !report.inputs.every(input => input && typeof input.asset === "string"
      && assetId.test(input.asset) && typeof input.label === "string" && typeof input.used_revision === "string"
      && revision.test(input.used_revision) && validRevision(input.observed_revision)
      && typeof input.requires_reconcile === "boolean")
    || !Array.isArray(view.reasons) || !view.reasons.every(reason => reason
      && Object.hasOwn(explanations, reason.kind)
      && (reason.asset === undefined || typeof reason.asset === "string" && assetId.test(reason.asset))
      && (reason.key === undefined || typeof reason.key === "string"))
    || !dependencyPathsMatch(report)) {
    throw new Error("Canonical provenance does not match the selected saved source.");
  }
  return report;
}
