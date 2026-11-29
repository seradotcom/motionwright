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
  method: string; method_version: number; units: string; coverage: string; limitations: string[];
  runtime: string; permissions: ["read_selected_scene_counts"];
  source_bytes: number; memory_bytes: number; fuel_per_fixture: number; expires_in_seconds: number;
  fixtures: Fixture[];
};
export type CodeExperimentReport = {
  descriptor: CodeExperimentPlan;
  observations: Array<{ scene_id: string; value: string | null; stopped: boolean; fuel_used: number }>;
  installed: false; gate_eligible: false;
};

const sameItems = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((item, index) => item === b[index]);
const sameStamp = (a: ExperimentStamp, b: ExperimentStamp) =>
  a.resource === b.resource && a.generation === b.generation && a.revision === b.revision;
const planId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const validCount = (value: number) => Number.isSafeInteger(value) && value >= 0;

export function discardCodeExperiment(plan: CodeExperimentPlan): Promise<void> {
  return invoke("discard_code_experiment", { planId: plan.plan_id });
}

export async function prepareCodeExperiment(request: CodeExperimentRequest): Promise<CodeExperimentPlan> {
  const plan = await invoke<CodeExperimentPlan>("prepare_code_experiment", { request });
  if (!planId.test(plan.plan_id) || !/^[a-f0-9]{64}$/.test(plan.source_sha256) ||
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

export async function runCodeExperiment(plan: CodeExperimentPlan): Promise<CodeExperimentReport | null> {
  const report = await invoke<CodeExperimentReport | null>("run_code_experiment", {
    request: { plan_id: plan.plan_id, source_sha256: plan.source_sha256 },
  });
  if (report === null) return null;
  const descriptor = report.descriptor;
  if (descriptor.plan_id !== plan.plan_id || descriptor.source_sha256 !== plan.source_sha256 ||
      descriptor.project_id !== plan.project_id || !sameStamp(descriptor.expected, plan.expected) ||
      report.installed !== false || report.gate_eligible !== false ||
      !sameItems(report.observations.map(observation => observation.scene_id), plan.fixtures.map(fixture => fixture.scene_id)) ||
      !report.observations.every(observation =>
        validCount(observation.fuel_used) && observation.fuel_used <= plan.fuel_per_fixture &&
        (observation.stopped === true ? observation.value === null :
          observation.stopped === false && typeof observation.value === "string" && /^-?\d{1,19}$/.test(observation.value)))) {
    throw new Error("The result does not match the inspected experiment.");
  }
  return report;
}
