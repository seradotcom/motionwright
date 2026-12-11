import { useEffect, useState } from "react";

/**
 * Where an Agent request runs. The Studio itself runs no model: each runner
 * says honestly what happens to the request when the person sends it.
 */
export type AgentRunnerId = "request-file" | "chat-app" | "studio-server";
export type AgentRunner = {
  id: AgentRunnerId;
  label: string;
  /** Where the request goes, as the composer chip says it. */
  destination: string;
  /** The row in the chip's menu: what happens, in one line. */
  menuLabel: string;
  menuDescription: string;
  description: string;
  /** Accessible name and tooltip of the send button. */
  sendLabel: string;
  /** Status line after a request is prepared. */
  preparedNotice: (index: number) => string;
  /** Shorter label for the composer chip, when the full one does not fit. */
  chipLabel?: string;
};

export const agentRunners: readonly AgentRunner[] = [
  {
    id: "request-file", label: "Request file", destination: "To your agent",
    menuLabel: "Your agent, as a file",
    menuDescription: "Saves a request file. Open it in the agent you already use, then import its changes.",
    description: "Saves a file you run in your own agent. Import the changes when it finishes.",
    sendLabel: "Prepare request",
    preparedNotice: index => "Request " + index + " prepared locally and ready to download.",
  },
  {
    id: "chat-app", label: "Chat app", destination: "To a chat app",
    menuLabel: "A chat app, as text",
    menuDescription: "Copies the request. Paste it into any chat assistant, then paste the answer back.",
    description: "Copies the request as text for any chat assistant.",
    sendLabel: "Copy request",
    preparedNotice: index => "Request " + index + " copied. Paste it into your chat app, then paste the answer in Change files.",
  },
  {
    id: "studio-server", label: "Studio as a server", chipLabel: "Your agent", destination: "To your connected agent",
    menuLabel: "Your connected agent",
    menuDescription: "Shares the request with an agent you connected. It reads it and leaves changes for you to review.",
    description: "Share the request. Ask your agent to check Motionwright.",
    sendLabel: "Share request",
    preparedNotice: index => "Request " + index + " is ready for your agent. Ask it to check Motionwright.",
  },
];

/** What is not in this version, said once instead of a row per missing feature. */
export const agentNotYetAvailable = "Your own API key, a local model, connectors and dictation are not available yet.";

export const agentRunnerFooter = "Model: chosen in your agent. The Studio runs no model, and nothing is sent until you send it yourself.";
export const sharedRunnerFooter = "The Studio sends nothing itself. Your agent sends what it reads to its own provider.";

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
