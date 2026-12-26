/** The Agent panel with proposals an agent left. */
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { answerWith, commitEdit, onChange, savedProject, step } from "./freeSceneHost";
import AgentLooks from "../../src/agent/AgentLooks";
import AssistantDock from "../../src/AssistantDock";
import { Button } from "../../src/ui";

const shared: Record<string, unknown>[] = [], reviews: Record<string, unknown>[] = [];
let looks: { look_id: string; connection_id: string; client: string }[] = [], frames = "ask";
const taken: Record<string, unknown>[] = [];
let inbox: Record<string, unknown>[] = [];
answerWith((command, args) => {
  const request = (args.request ?? {}) as Record<string, unknown>;
  switch (command) {
    case "agent_bridge_state": return { enabled: true, server_command: "motionwright-mcp", server_available: true, connections: [
      { id: "c1", client: "Codex", read_scope: "attached_items", can_draft_projects: false, frames, created_at_ms: 0, revoked_at_ms: null, last_used_ms: Date.now() }] };
    case "agent_bridge_inbox": return structuredClone(inbox);
    case "agent_bridge_share_request": shared.push(JSON.parse(request.request as string)); return { request_id: "r1" };
    case "agent_bridge_record_review": reviews.push(request); inbox = inbox.map(item => ({ ...item, state: request.state })); return null;
    case "agent_bridge_looks": return looks.filter(() => frames !== "refused").map(look => ({ ...look, asks: frames === "ask" }));
    case "agent_bridge_frame_access": frames = request.frames as string; return null;
    case "issue_effect_grant": return { token: "g1", ...request };
    case "agent_bridge_take_look": taken.push(request); looks = []; return null;
    case "agent_bridge_detect_agents": return [];
    default: return null;
  }
});
localStorage.setItem("motionwright.agent.bridge.used", "1");
localStorage.setItem("motionwright.agent.runner", "agent:c1");
(window as unknown as Record<string, unknown>).proposals = {
  ask: (id: string) => { looks = [{ look_id: id, connection_id: "c1", client: "Codex" }]; }, taken: () => taken, frames: () => frames,
  shared: () => shared, reviews: () => reviews,
  leave: (scenes: unknown[], limits?: unknown) => {
    const project = savedProject();
    inbox = [{ proposal_id: "p1", project_id: project.id, request_id: "r1", kind: "scene-code", connection_id: "c1", client: "Codex", summary: "Livelier opening",
      created_at_ms: Date.now(), state: "waiting_for_review", reviewed_at_ms: null, limits, proposal: {
        schema: "motionwright.assistant-scene-code-proposal/1", rationale: "The card is red and a new shot closes the film.", scenes,
        source: { project_id: project.id, generation: project.generation, branch_id: project.active_branch, revision: project.revision } } }];
  },
};

function Fixture() {
  const [, set] = useState(0), [files, setFiles] = useState(false);
  onChange(() => set(value => value + 1));
  const project = savedProject();
  return <div className="app-shell" style={{ display: "block", padding: 24 }}>
    <AgentLooks project={project} deliverableId={project.deliverables[0]!.id} />
    <Button onClick={() => step("undo")}>Undo</Button>
    <div style={{ inlineSize: 420, blockSize: 700, position: "relative" }}>
      <AssistantDock proposalScope="fixture" persistent={false} project={project} open scene={project.scenes[0]!} projectMedia={[]} selectedNodeId={null} playhead={0}
        busy={false} reviewing={false} filesOpen={files} onClose={() => undefined} onOpenFiles={() => setFiles(true)} onCloseFiles={() => setFiles(false)}
        onReview={() => undefined} onOpenReview={() => undefined} onUseObjective={() => undefined} onUsePlanning={() => undefined}
        onSceneEdit={commitEdit} deliverableId={project.deliverables[0]!.id} />
    </div>
  </div>;
}
createRoot(document.getElementById("render-root")!).render(<StrictMode><Fixture /></StrictMode>);
