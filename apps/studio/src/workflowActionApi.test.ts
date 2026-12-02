import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fixtureProject } from "./fixture";
import { workflowAction } from "./api";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

const connection = "a".repeat(64);
const requestId = "original-workflow-action";
const args = { name: "Example", capture_values: false };
const grant = {
  token: "01900000-0000-7000-8000-000000000123",
  effect: "workflow_mutation",
  project_id: fixtureProject.id,
  generation: fixtureProject.generation,
  revision: fixtureProject.revision,
  one_time: true,
  expires_in_seconds: 30,
};

beforeEach(() => {
  invokeMock.mockReset();
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
});
afterEach(() => vi.unstubAllGlobals());

test("binds a workflow mutation grant to the connection presented for the action", async () => {
  invokeMock.mockResolvedValueOnce(grant).mockRejectedValueOnce(new Error("fixture dispatch"));
  await expect(workflowAction(fixtureProject, "record_start", args, requestId, () => {}, connection))
    .rejects.toThrow("fixture dispatch");
  expect(invokeMock.mock.calls[0]).toEqual(["issue_effect_grant", { request: {
    project_id: fixtureProject.id,
    generation: fixtureProject.generation,
    revision: fixtureProject.revision,
    effect: "workflow_mutation",
    subject: "workflow.record.start:" + connection,
  } }]);
  expect(invokeMock.mock.calls[1][1].request).toEqual({
    project_id: fixtureProject.id, generation: fixtureProject.generation, revision: fixtureProject.revision,
    request_id: requestId, action: "record_start", args, effect_grant: grant.token,
  });
});

test("refuses a workflow mutation without the identity of the presented connection", async () => {
  for (const identity of [null, "", "X".repeat(64), "a".repeat(65), connection + "\n"]) {
    await expect(workflowAction(fixtureProject, "record_start", args, requestId, () => {}, identity))
      .rejects.toThrow("Refresh the workflow connection");
  }
  expect(invokeMock).not.toHaveBeenCalled();
});

test("keeps workflow proposal planning read-only", async () => {
  invokeMock.mockRejectedValueOnce(new Error("fixture dispatch"));
  const inputs = { proposal_id: "example-proposal" };
  await expect(workflowAction(fixtureProject, "proposal_plan", inputs, requestId, () => {}, null))
    .rejects.toThrow("fixture dispatch");
  expect(invokeMock.mock.calls).toEqual([["workflow_action", { request: {
    project_id: fixtureProject.id, generation: fixtureProject.generation, revision: fixtureProject.revision,
    request_id: requestId, action: "proposal_plan", args: inputs, effect_grant: null,
  } }]]);
});
