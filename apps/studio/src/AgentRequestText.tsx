import { useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./ui";

export default function AgentRequestText({ text, readMoreLabel = "Read full request" }: { text: string; readMoreLabel?: string }) {
  const id = useId();
  const body = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);

  useLayoutEffect(() => {
    const paragraph = body.current;
    if (expanded || !paragraph) return;
    const measure = () => setClipped(paragraph.scrollHeight > paragraph.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(paragraph);
    return () => observer.disconnect();
  }, [expanded, text]);

  return <div className="assistant-request-content">
    {(expanded || clipped) && <Button size="compact" className="button compact assistant-request-expand"
      aria-controls={id} aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
      {expanded ? "Show less" : readMoreLabel}
    </Button>}
    <p id={id} ref={body} className="assistant-request-text" data-expanded={expanded} dir="auto">{text}</p>
  </div>;
}
