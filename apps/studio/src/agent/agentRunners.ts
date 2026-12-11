import { useEffect, useState } from "react";

/**
 * Where an Agent request runs. The Studio itself runs no model: each runner
 * says honestly what happens to the request when the person sends it.
 */
export type AgentRunnerId = "request-file" | "chat-app";
export type AgentRunner = {
  id: AgentRunnerId;
  label: string;
  description: string;
  /** Accessible name and tooltip of the send button. */
  sendLabel: string;
  /** Status line after a request is prepared. */
  preparedNotice: (index: number) => string;
};

export const agentRunners: readonly AgentRunner[] = [
  {
    id: "request-file", label: "Request file",
    description: "Saves a file you run in your own agent. Import the changes when it finishes.",
    sendLabel: "Prepare request",
    preparedNotice: index => "Request " + index + " prepared locally and ready to download.",
  },
  {
    id: "chat-app", label: "Chat app",
    description: "Copies the request as text for any chat assistant.",
    sendLabel: "Copy request",
    preparedNotice: index => "Request " + index + " copied. Paste it into your chat app, then paste the answer in Change files.",
  },
];

/** Runners that exist but are not built yet. Shown in Settings only. */
export const plannedAgentRunners = [
  { id: "local-agent", label: "Local agent", description: "Lets an agent on this computer read requests and return changes." },
  { id: "api-key", label: "API key", description: "Use your own key with a model provider. Requests would leave this computer." },
  { id: "local-model", label: "Local model", description: "Use a model running on this computer." },
] as const;

export const agentRunnerFooter = "The Studio does not run a model. Nothing is sent until you send it yourself.";

const storageKey = "motionwright.agent.runner";
const changeEvent = "motionwright:agent-runner";

export function readAgentRunner(): AgentRunner {
  let stored: string | null = null;
  try { stored = localStorage.getItem(storageKey); } catch { /* storage unavailable */ }
  return agentRunners.find(runner => runner.id === stored) ?? agentRunners[0];
}

export function chooseAgentRunner(id: AgentRunnerId) {
  try { localStorage.setItem(storageKey, id); } catch { /* storage unavailable */ }
  window.dispatchEvent(new Event(changeEvent));
}

/** The chosen runner, shared by every Agent surface and Settings. */
export function useAgentRunner(): AgentRunner {
  const [runner, setRunner] = useState(readAgentRunner);
  useEffect(() => {
    const update = () => setRunner(readAgentRunner());
    window.addEventListener(changeEvent, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(changeEvent, update);
      window.removeEventListener("storage", update);
    };
  }, []);
  return runner;
}

/** The text a chat assistant receives: a short brief, then the request itself. */
export function chatAppRequestText(raw: string): string {
  return [
    "This is a Motionwright editing request. Read the JSON below and answer with JSON only,",
    "following its response_contract schema exactly. Do not add commentary.",
    "",
    raw,
  ].join("\n");
}
