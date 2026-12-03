import { useRef, useState } from "react";
import { formatCanvasTextSelection, parseCanvasTextRuns } from "./canvasInlineText";

export default function CanvasInlineTextEditor({ text, raw, disabled, edit }: {
  text: string; raw: string; disabled: boolean; edit(value: string): void;
}) {
  const copy = useRef<HTMLTextAreaElement>(null);
  const [weight, setWeight] = useState("");
  const [color, setColor] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const apply = () => {
    if (!copy.current) return;
    try {
      const runs = formatCanvasTextSelection(text, parseCanvasTextRuns(raw ? JSON.parse(raw) : []),
        copy.current.selectionStart, copy.current.selectionEnd, weight ? Number(weight) : null, color.trim() || null);
      edit(runs.length ? JSON.stringify(runs) : "");
      setProblem(null);
    } catch (reason) { setProblem(reason instanceof Error ? reason.message : String(reason)); }
  };
  if (!raw && (/[\x00-\x1f\x7f-\x9f]/.test(text) || new TextEncoder().encode(text).length > 4096)) return null;
  return <fieldset disabled={disabled} aria-label="Inline text formatting">
    <legend>Inline text formatting</legend>
    <label><span>Select words to format</span>
      <textarea aria-label="Select words to format" ref={copy} value={text} readOnly rows={2}/>
    </label>
    <label><span>Selected text weight</span>
      <select aria-label="Selected text weight" value={weight} onChange={event => setWeight(event.target.value)}>
        <option value="">Inherit object weight</option>
        {[400, 500, 600, 700].map(value => <option key={value} value={value}>{value}</option>)}
      </select>
    </label>
    <label><span>Selected text color</span>
      <input aria-label="Selected text color" value={color} maxLength={7} placeholder="#RRGGBB"
        onChange={event => setColor(event.target.value)}/>
    </label>
    <button type="button" className="secondary-button" onClick={apply}>Format selected text</button>
    {raw && <button type="button" className="secondary-button" onClick={() => { edit(""); setProblem(null); }}>
      Clear inline formatting
    </button>}
    {problem && <p role="alert">{problem}</p>}
  </fieldset>;
}
