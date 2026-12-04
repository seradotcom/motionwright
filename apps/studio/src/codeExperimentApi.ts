import { invoke } from "@tauri-apps/api/core";

type ExperimentStamp = { resource: string; generation: string; revision: number };
type CodeSource = {
  method: string; version: number; units: string; coverage: string; limitations: string[]; wat: string;
};
export type CodeExperimentRequest = {
  project_id: string; expected: ExperimentStamp; scene_ids: string[]; source: CodeSource;
};
type Fixture = { scene_id: string; node_count: number; visible_node_count: number; keyframe_count: number };
export type CodeExperimentPlan = {
  plan_id: string; project_id: string; expected: ExperimentStamp; source_sha256: string;
  source_installation_id?: string;
  method: string; method_version: number; units: string; coverage: string; limitations: string[];
  runtime: string; permissions: ["read_selected_scene_counts"];
  source_bytes: number; memory_bytes: number; fuel_per_fixture: number; expires_in_seconds: number;
  fixtures: Fixture[];
};
export type CodeExperimentReport = {
  descriptor: CodeExperimentPlan;
  observations: Array<{ scene_id: string; value: string | null; stopped: boolean; fuel_used: number }>;
  installed: false; gate_eligible: false;
  installation_candidate: { result_sha256: string } | null;
};

export type CodeInstallationReceipt = {
  installation_id: string; project_id: string; generation: string; revision: number;
  plan_id: string; source_sha256: string; result_sha256: string;
  method: string; version: number; units: string; coverage: string; limitations: string[];
  revoked?: boolean;
};

const sameItems = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((item, index) => item === b[index]);
const sameStamp = (a: ExperimentStamp, b: ExperimentStamp) =>
  a.resource === b.resource && a.generation === b.generation && a.revision === b.revision;
const planId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sha256 = /^[a-f0-9]{64}$/;
export const isCodeInstallationId = (value: string) => planId.test(value);
const validCount = (value: number) => Number.isSafeInteger(value) && value >= 0;

export function discardCodeExperiment(plan: CodeExperimentPlan): Promise<void> {
  return invoke("discard_code_experiment", { planId: plan.plan_id });
}

export async function prepareCodeExperiment(request: CodeExperimentRequest): Promise<CodeExperimentPlan> {
  const plan = await invoke<CodeExperimentPlan>("prepare_code_experiment", { request });
  if (!planId.test(plan.plan_id) || !sha256.test(plan.source_sha256) || plan.source_installation_id !== undefined ||
      plan.project_id !== request.project_id || !sameStamp(plan.expected, request.expected) ||
      plan.method !== request.source.method || plan.method_version !== request.source.version ||
      plan.units !== request.source.units || plan.coverage !== request.source.coverage ||
      !sameItems(plan.limitations, request.source.limitations) ||
      !sameItems(plan.permissions, ["read_selected_scene_counts"]) ||
      plan.source_bytes !== new TextEncoder().encode(request.source.wat).length ||
      !sameItems(plan.fixtures.map(fixture => fixture.scene_id), request.scene_ids) ||
      !plan.fixtures.every(fixture => validCount(fixture.node_count) && validCount(fixture.visible_node_count) &&
        fixture.visible_node_count <= fixture.node_count && validCount(fixture.keyframe_count))) {
    if (planId.test(plan.plan_id)) await discardCodeExperiment(plan).catch(() => {});
    throw new Error("The inspected experiment does not match the saved scene and source.");
  }
  return plan;
}

export async function prepareInstalledCodeExperiment(
  projectId: string, expected: ExperimentStamp, sceneId: string, installed: CodeInstallationReceipt,
): Promise<CodeExperimentPlan> {
  const plan = await invoke<CodeExperimentPlan>("prepare_installed_code_experiment", {
    request: { project_id: projectId, expected, scene_ids: [sceneId], installation_id: installed.installation_id },
  });
  if (!planId.test(plan.plan_id) || plan.source_installation_id !== installed.installation_id ||
      plan.plan_id === installed.plan_id || plan.source_sha256 !== installed.source_sha256 ||
      plan.project_id !== projectId || !sameStamp(plan.expected, expected) ||
      plan.method !== installed.method || plan.method_version !== installed.version ||
      plan.units !== installed.units || plan.coverage !== installed.coverage ||
      !sameItems(plan.limitations, installed.limitations) ||
      !sameItems(plan.permissions, ["read_selected_scene_counts"]) ||
      !sameItems(plan.fixtures.map(item => item.scene_id), [sceneId])) {
    if (planId.test(plan.plan_id)) await discardCodeExperiment(plan).catch(() => {});
    throw new Error("The inspected version does not match the saved installation.");
  }
  return plan;
}

export async function runCodeExperiment(plan: CodeExperimentPlan): Promise<CodeExperimentReport | null> {
  const report = await invoke<CodeExperimentReport | null>("run_code_experiment", {
    request: { plan_id: plan.plan_id, source_sha256: plan.source_sha256 },
  });
  if (report === null) return null;
  const descriptor = report.descriptor;
  if (descriptor.plan_id !== plan.plan_id || descriptor.source_sha256 !== plan.source_sha256 ||
      descriptor.source_installation_id !== plan.source_installation_id ||
      descriptor.project_id !== plan.project_id || !sameStamp(descriptor.expected, plan.expected) ||
      report.installed !== false || report.gate_eligible !== false ||
      !sameItems(report.observations.map(observation => observation.scene_id), plan.fixtures.map(fixture => fixture.scene_id)) ||
      !report.observations.every(observation =>
        validCount(observation.fuel_used) && observation.fuel_used <= plan.fuel_per_fixture &&
        (observation.stopped === true ? observation.value === null :
          observation.stopped === false && typeof observation.value === "string" && /^-?\d{1,19}$/.test(observation.value)))) {
    throw new Error("The result does not match the inspected experiment.");
  }
  if (report.installation_candidate !== null &&
      (plan.source_installation_id !== undefined || !sha256.test(report.installation_candidate.result_sha256) ||
       report.observations.some(item => item.stopped))) {
    throw new Error("The experiment report cannot be admitted for installation.");
  }
  return { ...report, descriptor: plan };
}


function matchesInstallationScope(receipt: CodeInstallationReceipt, id: string, expected: ExperimentStamp) {
  return receipt.installation_id === id && receipt.plan_id === id && expected.resource === "project:" + receipt.project_id &&
    receipt.generation === expected.generation && validCount(receipt.revision) && receipt.revision <= expected.revision &&
    sha256.test(receipt.source_sha256) && sha256.test(receipt.result_sha256);
}

export async function installCodeExperiment(report: CodeExperimentReport): Promise<CodeInstallationReceipt | null> {
  const candidate = report.installation_candidate;
  if (!candidate) throw new Error("The experiment has no reviewed result to install.");
  const plan = report.descriptor;
  const receipt = await invoke<CodeInstallationReceipt | null>("install_code_experiment", {
    request: { plan_id: plan.plan_id, source_sha256: plan.source_sha256, result_sha256: candidate.result_sha256 },
  });
  if (receipt === null) return null;
  if (!receipt || receipt.revoked !== false || !matchesInstallationScope(receipt, plan.plan_id, plan.expected) ||
      receipt.revision !== plan.expected.revision || receipt.source_sha256 !== plan.source_sha256 ||
      receipt.result_sha256 !== candidate.result_sha256 || receipt.method !== plan.method ||
      receipt.version !== plan.method_version || receipt.units !== plan.units ||
      receipt.coverage !== plan.coverage || !sameItems(receipt.limitations, plan.limitations)) {
    throw new Error("The returned installation receipt does not match the reviewed experiment.");
  }
  return receipt;
}

export async function readCodeInstallation(
  projectId: string, expected: ExperimentStamp, id: string,
): Promise<CodeInstallationReceipt | null> {
  if (!isCodeInstallationId(id)) throw new Error("Enter the exact installation receipt ID.");
  const receipt = await invoke<CodeInstallationReceipt | null>("read_code_installation", {
    request: { project_id: projectId, expected, installation_id: id },
  });
  if (receipt && (typeof receipt.revoked !== "boolean" || !matchesInstallationScope(receipt, id, expected))) {
    throw new Error("The saved installation receipt does not match this project.");
  }
  return receipt;
}

export async function revokeCodeInstallation(
  projectId: string, expected: ExperimentStamp, installed: CodeInstallationReceipt,
): Promise<CodeInstallationReceipt | null> {
  const receipt = await invoke<CodeInstallationReceipt | null>("revoke_code_installation", {
    request: { project_id: projectId, expected, installation_id: installed.installation_id },
  });
  if (receipt && (receipt.revoked !== true || !matchesInstallationScope(receipt, installed.installation_id, expected) ||
      receipt.source_sha256 !== installed.source_sha256 || receipt.result_sha256 !== installed.result_sha256 ||
      receipt.method !== installed.method || receipt.version !== installed.version)) {
    throw new Error("The revoked receipt does not match the selected installation.");
  }
  return receipt;
}
