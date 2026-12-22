import { useEffect, useRef, useState } from "react";
import { issueRenderGrant } from "../api";
import type { Project } from "../types";
import { Button } from "../ui";
import "../freeScene/free-scene.css";
import { agentBridge, bridgeAvailable, liveConnections, useBridgeState, type AgentLook } from "./agentBridgeApi";

const POLL_MS = 1500;

/**
 * Agents can ask to see still pictures of the scenes they are writing. The
 * first time, the person decides here whether that agent may see frames; after
 * that the pictures are taken without interrupting.
 */
export default function AgentLooks({ project, deliverableId }: { project: Project; deliverableId?: string }) {
  const { state } = useBridgeState();
  const listening = bridgeAvailable() && liveConnections(state).length > 0;
  const [looks, setLooks] = useState<AgentLook[]>([]);
  const [problem, setProblem] = useState("");
  const taking = useRef(new Set<string>());
  const [working, setWorking] = useState("");
  const latest = useRef({ project, deliverableId });
  latest.current = { project, deliverableId };

  useEffect(() => {
    if (!listening) { setLooks([]); return; }
    let open = true;
    const take = async (look: AgentLook) => {
      const { project, deliverableId } = latest.current;
      if (!deliverableId || taking.current.has(look.look_id)) return;
      taking.current.add(look.look_id);
      setWorking(look.client);
      try {
        const grant = await issueRenderGrant(project, "scene-look:" + look.look_id);
        await agentBridge.takeLook(project, deliverableId, look.look_id, grant.token);
      } catch {
        // The project may have been saved meanwhile. The next look tries again.
        window.setTimeout(() => taking.current.delete(look.look_id), POLL_MS * 2);
      } finally { setWorking(""); }
    };
    const read = () => agentBridge.looks(project.id).then(next => {
      if (!open) return;
      setLooks(next);
      // One at a time: each one opens a browser.
      const ready = next.find(look => !look.asks);
      if (ready && taking.current.size === 0) void take(ready);
      const waiting = new Set(next.map(look => look.look_id));
      for (const id of taking.current) if (!waiting.has(id)) taking.current.delete(id);
    }, () => { if (open) setLooks([]); });
    void read();
    const timer = window.setInterval(() => void read(), POLL_MS);
    return () => { open = false; window.clearInterval(timer); };
  }, [listening, project.id]);

  const asking = looks.find(look => look.asks);
  const decide = (look: AgentLook, frames: "allowed" | "refused") => {
    setProblem("");
    agentBridge.setFrameAccess(look.connection_id, frames).then(
      () => setLooks(current => current.filter(other => other.connection_id !== look.connection_id)),
      reason => setProblem(reason instanceof Error ? reason.message : String(reason)));
  };
  if (asking) return <section className="agent-look" role="alertdialog" aria-label={asking.client + " wants to see its scenes"}>
    <h2>Let {asking.client} see its scenes?</h2>
    <p>It gets still pictures of the scenes it works on, so it can correct them before you review them. They can show your photos and footage, and {asking.client} sends what it sees to its own provider.</p>
    {problem && <p className="production-error" role="alert">{problem}</p>}
    <footer>
      <Button className="button" onClick={() => decide(asking, "refused")}>Do not show</Button>
      <Button variant="primary" className="button button-primary" onClick={() => decide(asking, "allowed")}>Let it see</Button>
    </footer>
  </section>;
  return working ? <p className="agent-look agent-look-working" role="status">{working} is looking at its scenes</p> : null;
}
