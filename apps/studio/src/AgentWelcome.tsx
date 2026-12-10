import { useId } from "react";
import { AssistantAI, CornerDownRight } from "./studioIcons";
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

/** Follow-ups offered under the latest prepared request; each one only fills the composer. */
export function agentFollowUps(scopeLabel: string): string[] {
  const subject = scopeLabel === WHOLE_SCENE ? "the scene" : scopeLabel;
  return [
    `Make the change to ${subject} subtler`,
    `Try a bolder version for ${subject}`,
    "Keep the timing, change only the easing",
  ];
}

type AgentSuggestionsProps = {
  label: string;
  prompts: string[];
  disabled?: boolean;
  onPick: (prompt: string) => void;
};

/** One row per suggestion. Picking a row fills the composer; nothing runs until the user sends it. */
export function AgentSuggestions({ label, prompts, disabled = false, onPick }: AgentSuggestionsProps) {
  return (
    <ul className="agent-suggestions" aria-label={label}>
      {prompts.map(prompt => <li key={prompt}>
        <Button variant="ghost" className="agent-suggestion" disabled={disabled} onClick={() => onPick(prompt)}
          icon={CornerDownRight} iconPosition="start">{prompt}</Button>
      </li>)}
    </ul>
  );
}

type AgentWelcomeProps = {
  sceneName: string;
  scopeLabel: string;
  revision: number;
  disabled?: boolean;
  /** Fills the composer with the prompt; nothing is prepared until the user sends it. */
  onPick: (prompt: string) => void;
};

/** Empty-conversation state, anchored above the composer: what the Agent will touch, and a few ways to start. */
export default function AgentWelcome({ sceneName, scopeLabel, revision, disabled = false, onPick }: AgentWelcomeProps) {
  const titleId = useId();
  return (
    <section className="agent-welcome" aria-labelledby={titleId}>
      <p className="agent-welcome-context">
        <AssistantAI size={16} aria-hidden="true" />
        <span>Editing <bdi>{scopeLabel}</bdi> in <bdi>{sceneName}</bdi></span>
        <span className="agent-welcome-revision">r{revision}</span>
      </p>
      <h3 id={titleId} className="agent-welcome-title">What should change?</h3>
      <p className="agent-welcome-hint">The Agent prepares a request you review before anything in the project changes.</p>
      <AgentSuggestions label="Starter prompts" prompts={agentStarterPrompts(scopeLabel)} disabled={disabled} onPick={onPick} />
    </section>
  );
}
