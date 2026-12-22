import { useId } from "react";
import { CornerDownRight } from "./studioIcons";
import { Button } from "./ui";

const WHOLE_SCENE = "Whole scene", THIS_SCENE = "This scene", WHOLE_FILM = "Whole film";

/** Starter prompts for an empty Agent conversation, phrased for the scope being edited. */
export function agentStarterPrompts(scopeLabel: string): string[] {
  if (scopeLabel === WHOLE_SCENE) {
    return [
      "Tighten the pacing of this scene",
      "Give the scene a calmer entrance",
      "Align every object to a clean grid",
    ];
  }
  if (scopeLabel === THIS_SCENE) {
    return [
      "Animate this scene from its objective",
      "Turn this into a 3D shot with real light",
      "Give it a stronger first second",
    ];
  }
  if (scopeLabel === WHOLE_FILM) {
    return [
      "Make a 30-second film from the brief",
      "Make every scene feel like one film",
      "Give each cut a reason to happen",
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
  const subject = scopeLabel === WHOLE_SCENE || scopeLabel === THIS_SCENE ? "the scene" : scopeLabel === WHOLE_FILM ? "the film" : scopeLabel;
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
/** The composer already names the scope, so the welcome only explains the flow. */
export default function AgentWelcome({ scopeLabel, disabled = false, onPick }: AgentWelcomeProps) {
  const titleId = useId();
  return (
    <section className="agent-welcome" aria-labelledby={titleId}>
      <h3 id={titleId} className="agent-welcome-title">What should change?</h3>
      <ol className="agent-welcome-steps" aria-label="How the Agent works">
        <li><strong>Describe</strong> the change in your own words.</li>
        <li><strong>Review</strong> the request the Agent prepares.</li>
        <li><strong>Apply</strong> it only when it looks right. Nothing changes before that.</li>
      </ol>
      <AgentSuggestions label="Starter prompts" prompts={agentStarterPrompts(scopeLabel)} disabled={disabled} onPick={onPick} />
    </section>
  );
}
