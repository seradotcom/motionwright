import { useEffect, useRef, useState, type ReactNode } from "react";
import { ColorField, Field, IconButton, NumberInput, Textarea } from "../ui";
import { Undo2 } from "../studioIcons";

/** `#rrggbb` for the picker, from whatever the page reports. */
export function hexColor(value: string | number | undefined): string | null {
  const text = String(value ?? "").trim();
  if (/^#[0-9a-f]{6}$/i.test(text)) return text.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(text)) return "#" + [...text.slice(1)].map(digit => digit + digit).join("").toLowerCase();
  const channels = /^(?:rgba?\(|color\(srgb )([^)]+)\)$/.exec(text);
  if (!channels) return null;
  const numbers = channels[1]!.split(/[\s,/]+/).map(Number), unit = text.startsWith("color") ? 255 : 1;
  if (numbers.length < 3 || numbers.slice(0, 3).some(number => !Number.isFinite(number)) || numbers[3] === 0) return null;
  return "#" + numbers.slice(0, 3).map(number => Math.round(Math.min(255, Math.max(0, number * unit))).toString(16).padStart(2, "0")).join("");
}

export function FieldRow({ adjusted, name, onReset, children }: { adjusted?: boolean; name: string; onReset?: () => void; children: ReactNode }) {
  return <div className="scene-field" data-adjusted={adjusted || undefined}>
    {children}
    {adjusted && onReset && <IconButton icon={Undo2} size="sm" label={"Reset " + name.toLowerCase()} onClick={onReset} />}
  </div>;
}

/** A number that shows while it is typed and saves once, on Enter or on leaving. */
export function AmountField({ label, value, unit, step = 1, min, max, disabled, onPreview, onSave }: {
  label: string; value: number; unit?: string; step?: number; min?: number; max?: number; disabled?: boolean;
  onPreview: (value: number) => void; onSave: (value: number) => void;
}) {
  const [raw, setRaw] = useState<string | null>(null);
  const shown = String(Math.round(value * 1000) / 1000);
  const read = (text: string) => {
    const number = Number(text.replace(",", "."));
    return text.trim() && Number.isFinite(number) ? Math.min(max ?? Infinity, Math.max(min ?? -Infinity, number)) : null;
  };
  const save = () => {
    if (raw === null) return;
    const next = read(raw);
    setRaw(null);
    if (next !== null && String(next) !== started.current) onSave(next);
  };
  const started = useRef(shown);
  return <Field label={label}>
    <NumberInput unit={unit} step={step} min={min} max={max} disabled={disabled} value={raw ?? shown}
      onFocus={() => { started.current = shown; }}
      onChange={event => {
        if (raw === null) started.current = shown;
        setRaw(event.target.value);
        const next = read(event.target.value);
        if (next !== null) onPreview(next);
      }}
      onBlur={save} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); save(); } }} />
  </Field>;
}

/** Words that save on leaving the field, or with Ctrl+Enter. */
export function WordsField({ label, value, disabled, onPreview, onSave }: {
  label: string; value: string; disabled?: boolean; onPreview?: (value: string) => void; onSave: (value: string) => void;
}) {
  const [raw, setRaw] = useState<string | null>(null);
  const started = useRef(value);
  const save = () => {
    if (raw === null) return;
    setRaw(null);
    if (raw !== started.current) onSave(raw);
  };
  return <Field label={label}>
    <Textarea className="mw-textarea-short" rows={1} value={raw ?? value} disabled={disabled}
      onChange={event => {
        if (raw === null) started.current = value;
        setRaw(event.target.value);
        onPreview?.(event.target.value);
      }}
      onBlur={save} onKeyDown={event => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); save(); } }} />
  </Field>;
}

/** A color that shows while it is picked and saves when the picking stops. */
export function PaintField({ label, value, palette, disabled, onPreview, onSave }: {
  label: string; value: string; palette?: readonly { name: string; value: string }[]; disabled?: boolean;
  onPreview?: (value: string) => void; onSave: (value: string) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const latest = useRef(onSave);
  latest.current = onSave;
  useEffect(() => {
    if (picked === null) return;
    const timer = window.setTimeout(() => { setPicked(null); latest.current(picked); }, 450);
    return () => window.clearTimeout(timer);
  }, [picked]);
  return <ColorField label={label} name={label + " color"} value={picked ?? value} palette={palette} disabled={disabled}
    onChange={next => { setPicked(next); onPreview?.(next); }} />;
}
