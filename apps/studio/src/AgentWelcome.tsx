import { useId } from "react";
import { AssistantAI, MoveRight } from "./studioIcons";
import { Button } from "./ui";

const WHOLE_SCENE = "All scene objects";

/** Starter prompts for an empty Agent conversation, phrased for the scope being edited. */
export function agentStarterPrompts(scopeLabel: string): string[] {
  if (scopeLabel === WHOLE_SCENE) {
    return [
      "Tighten the pacing of this scene",
      "Give the scene a calmer entrance",
      "Align every object to a clean grid",
    ];
  }
  return [
    `Make ${scopeLabel} easier to read`,
    `Ease ${scopeLabel} in more slowly`,
    `Give ${scopeLabel} more space around it`,
  ];
}

type AgentWelcomeProps = {
  sceneName: string;
  scopeLabel: string;
  revision: number;
  disabled?: boolean;
  /** Fills the composer with the prompt; nothing is prepared until the user sends it. */
  onPick: (prompt: string) => void;
};

/** Empty-conversation state: what the Agent will touch, and a few ways to start. */
export default function AgentWelcome({ sceneName, scopeLabel, revision, disabled = false, onPick }: AgentWelcomeProps) {
  const prompts = agentStarterPrompts(scopeLabel);
  const titleId = useId();
  return (
    <section className="agent-welcome" aria-labelledby={titleId}>
      <span className="agent-welcome-mark" aria-hidden="true"><AssistantAI size={18} /></span>
      <h3 id={titleId} className="agent-welcome-title">What should change?</h3>
      <p className="agent-welcome-scope">
        Editing <bdi>{scopeLabel}</bdi> in <bdi>{sceneName}</bdi> <span className="agent-welcome-revision">r{revision}</span>
      </p>
      <p className="agent-welcome-hint">The Agent prepares a request you review before anything in the project changes.</p>
      <ul className="agent-welcome-prompts" aria-label="Starter prompts">
        {prompts.map(prompt => <li key={prompt}>
          <Button variant="ghost" className="agent-welcome-prompt" disabled={disabled} onClick={() => onPick(prompt)}
            icon={MoveRight} iconPosition="start">{prompt}</Button>
        </li>)}
      </ul>
    </section>
  );
}
