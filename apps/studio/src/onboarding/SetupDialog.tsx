import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import ConnectAgentDialog from "../agent/ConnectAgentDialog";
import { bridgeAvailable } from "../agent/agentBridgeApi";
import { agentNotYetAvailable, agentRunnerFooter, chooseAgentRunner, manualRunners, useAgentRunner } from "../agent/agentRunners";
import ProjectSceneThumbnail, { canPreviewProjectScene } from "../ProjectSceneThumbnail";
import { canvasBackground, inheritedTextInk } from "../canvasInheritedInk";
import { AgentPermissionSettings } from "../settings/AgentSettings";
import { ShortcutKeys } from "../shortcuts/ShortcutSheet";
import { shortcutEntry } from "../shortcuts/registry";
import SingleKeyShortcutsSwitch from "../shortcuts/SingleKeyShortcutsSwitch";
import { AgentTerminal, Check, Moon, Sun, X } from "../studioIcons";
import type { Project } from "../types";
import { Button, IconButton, SegmentedChoice } from "../ui";

export type SetupPlacement = "left" | "right" | "floating";
const storageKey = "motionwright.onboarding";
const setupVersion = 1;

export function setupProgress(): { version: number; step: number; completed: boolean } | null {
  try {
    const raw = localStorage.getItem(storageKey);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}
function saveProgress(step: number, completed: boolean) {
  try { localStorage.setItem(storageKey, JSON.stringify({ version: setupVersion, step, completed })); } catch { /* storage unavailable */ }
}

/** Two equal capsules: tonal back, paper forward. */
export function DialogFooterPair({ back, next }: { back: { label: string; onClick: () => void }; next: { label: string; onClick: () => void } }) {
  return <footer className="dialog-footer-pair">
    <Button className="button" onClick={back.onClick}>{back.label}</Button>
    <Button variant="primary" className="button button-primary" onClick={next.onClick}>{next.label}</Button>
  </footer>;
}

/** Segments for a linear flow; visited ones are buttons. */
export function Stepper({ steps, current, onGo }: { steps: readonly string[]; current: number; onGo: (index: number) => void }) {
  return <div className="setup-stepper">
    <ol aria-label="Setup steps">
      {steps.map((title, index) => <li key={title} aria-current={index === current ? "step" : undefined} data-done={index < current || undefined}>
        {index < current ? <Button size="compact" variant="ghost" className="setup-step-button" aria-label={"Back to " + title} onClick={() => onGo(index)} /> : <span aria-hidden="true" />}
      </li>)}
    </ol>
    <span className="setup-stepper-count" aria-hidden="true">Step {current + 1} of {steps.length}</span>
  </div>;
}

/** A selectable card in a radio group. */
export function ChoiceCard({ name, checked, title, description, status, onChoose, onPress, icon }: {
  name: string; checked: boolean; title: string; description: string; status?: ReactNode; onChoose: () => void;
  /** Runs on every click, also when the card is already chosen. */
  onPress?: () => void; icon?: ReactNode;
}) {
  return <label className="choice-card" data-checked={checked || undefined}>
    <input type="radio" name={name} checked={checked} onChange={onChoose} onClick={onPress} />
    {icon && <span className="choice-card-icon" aria-hidden="true">{icon}</span>}
    <span className="choice-card-copy"><strong>{title}</strong><small>{description}</small></span>
    {status}
    <Check className="choice-card-check" size={16} aria-hidden="true" />
  </label>;
}

const steps = ["Welcome", "Look and layout", "Where requests go", "What the Agent may change", "Shortcuts and dictation", "Start"] as const;

export default function SetupDialog({ project, theme, onTheme, placement, onPlacement, onClose, onOpenLibrary }: {
  project: Project;
  theme: "dark" | "light";
  onTheme: (theme: "dark" | "light") => void;
  placement: SetupPlacement;
  onPlacement: (placement: SetupPlacement) => void;
  onClose: () => void;
  onOpenLibrary?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const name = useId();
  const [step, setStep] = useState(0);
  const runner = useAgentRunner();
  const desktop = bridgeAvailable();
  const [connecting, setConnecting] = useState(false);
  const heroScene = project.scenes.find(canPreviewProjectScene);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const previous = document.activeElement;
    element.showModal();
    return () => {
      if (element.open) element.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [step]);

  const finishLater = () => { saveProgress(step, false); onClose(); };
  const finish = () => { saveProgress(steps.length - 1, true); onClose(); };
  const go = (next: number) => { setStep(next); saveProgress(next, false); };

  const hero = (step === 0 || step === steps.length - 1) && heroScene ? <div className="setup-hero" aria-hidden="true" style={{ background: canvasBackground(project.visual_language.palette) }}>
    <ProjectSceneThumbnail scene={heroScene} visible background={canvasBackground(project.visual_language.palette)}
      ink={inheritedTextInk(project.visual_language.palette)} cameraReframes={project.production_design?.camera_reframes} />
  </div> : null;

  const body = (() => {
    switch (step) {
      case 0: return <>
        <h2 id={titleId} ref={heading} tabIndex={-1}>Welcome to Motionwright</h2>
        <p className="setup-lede">A studio for explainer films. You direct, the Agent proposes, and nothing changes until you review it.</p>
        <ul className="setup-checks">
          {[["Describe", "Say what should change in a scene."], ["Review", "See every proposed change before it lands."], ["Apply", "Keep what works. Undo the rest."]]
            .map(([title, text]) => <li key={title}><Check size={16} aria-hidden="true" /><span><strong>{title}</strong><small>{text}</small></span></li>)}
        </ul>
      </>;
      case 1: return <>
        <h2 id={titleId} ref={heading} tabIndex={-1}>Look and layout</h2>
        <p className="setup-lede">Pick how the Studio looks. You can change this at any time in Settings.</p>
        <div className="setup-choices" role="radiogroup" aria-label="Theme">
          <ChoiceCard name={name + "-theme"} checked={theme === "dark"} title="Dark" description="Quiet panels that keep the frame in focus."
            icon={<Moon size={16} />} onChoose={() => onTheme("dark")} />
          <ChoiceCard name={name + "-theme"} checked={theme === "light"} title="Light" description="Paper panels for bright rooms."
            icon={<Sun size={16} />} onChoose={() => onTheme("light")} />
        </div>
        <fieldset className="setup-segment">
          <legend>Agent panel</legend>
          <SegmentedChoice name={name + "-placement"} value={placement} onChange={onPlacement}
            items={[{ value: "left", label: "Left" }, { value: "right", label: "Right" }, { value: "floating", label: "Floating" }]} />
        </fieldset>
      </>;
      case 2: return <>
        <h2 id={titleId} ref={heading} tabIndex={-1}>Choose where the Agent's requests go</h2>
        <p className="setup-lede">You can change this at any time in Settings.</p>
        <div className="setup-choices" role="radiogroup" aria-label="Where requests go">
          {desktop && <ChoiceCard name={name + "-runner"} checked={runner.kind === "agent"}
            title={runner.kind === "agent" ? runner.label : "Connect an agent"}
            description={runner.kind === "agent" ? "Requests are shared with " + runner.label + "." : "Use the agent you already have on this computer."}
            icon={<AgentTerminal size={16} />} onChoose={() => setConnecting(true)} onPress={() => { if (runner.kind !== "agent") setConnecting(true); }} />}
          {manualRunners.map(item => <ChoiceCard key={item.id} name={name + "-runner"} checked={runner.id === item.id}
            title={item.menuLabel} description={item.description}
            onChoose={() => chooseAgentRunner(item.id)} />)}
        </div>
        {!desktop && <p className="setup-footnote">Connecting an agent needs the desktop app.</p>}
        <p className="setup-footnote">{agentRunnerFooter}</p>
        <p className="setup-footnote">{agentNotYetAvailable}</p>
        {connecting && <ConnectAgentDialog onClose={() => setConnecting(false)} />}
      </>;
      case 3: return <>
        <h2 id={titleId} ref={heading} tabIndex={-1}>What the Agent may change</h2>
        <p className="setup-lede">The Agent proposes. You decide what lands.</p>
        <AgentPermissionSettings name={name} />
      </>;
      case 4: return <>
        <h2 id={titleId} ref={heading} tabIndex={-1}>Shortcuts</h2>
        <p className="setup-lede">Work from the keyboard. Press ? at any time to see every shortcut.</p>
        <dl className="setup-shortcuts">
          {["palette", "play-pause", "step-frame", "add-marker"].map(id => {
            const entry = shortcutEntry(id)!;
            return <div key={id}><dt>{entry.label}</dt><dd><ShortcutKeys combo={entry.combos[0]} /></dd></div>;
          })}
        </dl>
        <SingleKeyShortcutsSwitch />
      </>;
      default: return <>
        <h2 id={titleId} ref={heading} tabIndex={-1}>You're set</h2>
        <p className="setup-lede">Everything here lives in Settings if you change your mind.</p>
        <ul className="setup-summary">
          <li><span>Theme</span><strong>{theme === "dark" ? "Dark" : "Light"}</strong><Button size="compact" variant="ghost" className="button compact" onClick={() => go(1)}>Change</Button></li>
          <li><span>Requests go</span><strong>{runner.chipLabel}</strong><Button size="compact" variant="ghost" className="button compact" onClick={() => go(2)}>Change</Button></li>
          <li><span>Agent panel</span><strong>{placement === "left" ? "Left" : placement === "right" ? "Right" : "Floating"}</strong><Button size="compact" variant="ghost" className="button compact" onClick={() => go(1)}>Change</Button></li>
        </ul>
        {onOpenLibrary && <Button variant="ghost" className="setup-start-card" onClick={() => { finish(); onOpenLibrary(); }}>
          <strong>Open your projects</strong><small>Create a new project or open the example.</small>
        </Button>}
      </>;
    }
  })();

  return <dialog ref={dialog} className="setup-dialog" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); finishLater(); }}
    onKeyDown={event => {
      if (event.key === "ArrowLeft" && event.altKey && step > 0) { event.preventDefault(); go(step - 1); }
    }}>
    <IconButton icon={X} iconSize={16} shape="round" className="icon-button setup-close" label="Finish setup later" onClick={finishLater} />
    {hero}
    <Stepper steps={steps} current={step} onGo={go} />
    <p className="sr-only" aria-live="polite">Step {step + 1} of {steps.length}, {steps[step]}</p>
    <div className="setup-body" key={step}>{body}</div>
    <DialogFooterPair
      back={step === 0 ? { label: "Finish later", onClick: finishLater } : { label: "Back", onClick: () => go(step - 1) }}
      next={step === steps.length - 1 ? { label: "Open the editor", onClick: finish } : { label: step === 0 ? "Get started" : "Continue", onClick: () => go(step + 1) }} />
  </dialog>;
}
