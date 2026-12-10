import { useRef, useState } from "react";
import { Pin } from "./studioIcons";
import { IconButton } from "./ui";

export default function AgentConversationPin({ title, pinned, onPin }: {
  title: string;
  pinned: boolean;
  onPin: (pinned: boolean) => Promise<boolean>;
}) {
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  return <>
    <IconButton icon={Pin} className="icon-button assistant-conversation-pin"
      label={(pinned ? "Unpin " : "Pin ") + title} data-studio-tooltip={pinned ? "Unpin conversation" : "Pin conversation"}
      aria-pressed={pinned} aria-disabled={saving || undefined} onClick={async event => {
        if (inFlight.current) return;
        const button = event.currentTarget;
        const ownedFocus = document.activeElement === button;
        inFlight.current = true;
        setSaving(true);
        setFailed(false);
        try {
          if (!await onPin(!pinned)) setFailed(true);
        } catch {
          setFailed(true);
        } finally {
          inFlight.current = false;
          setSaving(false);
          requestAnimationFrame(() => {
            if (ownedFocus && button.isConnected && document.activeElement === document.body) button.focus({ preventScroll: true });
          });
        }
      }} />
    {failed && <p className="assistant-conversation-pin-error" role="alert">Could not save the pin. Try again.</p>}
  </>;
}
