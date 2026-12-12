import { useEffect, useState } from "react";
import { classNames } from "./classNames";

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * A colour control: the swatch opens the system picker, the hex value can be
 * typed, and the project palette is one click away.
 */
export function ColorField({ label, name, value, onChange, palette = [], disabled, className }: {
  /** Visible label. */
  label: string;
  /** Accessible name of the swatch; tests and screen readers use it. */
  name: string;
  value: string;
  onChange: (value: string) => void;
  palette?: readonly { name: string; value: string }[];
  disabled?: boolean;
  className?: string;
}) {
  const [hex, setHex] = useState(value);
  useEffect(() => setHex(value), [value]);
  const swatches = palette.filter(token => HEX.test(token.value));
  return <div className={classNames("mw-field mw-color-field", className)}>
    <span className="mw-field-label">{label}</span>
    <div className="mw-color-control">
      <input type="color" className="mw-color-swatch" aria-label={name} value={value} disabled={disabled}
        onChange={event => onChange(event.target.value)} />
      <input type="text" className="mw-text-input mw-color-hex" aria-label={label + " hex value"} value={hex} disabled={disabled}
        spellCheck={false} autoComplete="off" maxLength={7} aria-invalid={!HEX.test(hex) || undefined}
        onChange={event => {
          const next = event.target.value.startsWith("#") ? event.target.value : "#" + event.target.value;
          setHex(next);
          if (HEX.test(next)) onChange(next.toLowerCase());
        }}
        onBlur={() => setHex(value)} />
    </div>
    {swatches.length > 0 && <div className="mw-color-palette" role="group" aria-label={label + " from the project palette"}>
      {swatches.map(token => <button key={token.name} type="button" className="mw-color-chip" disabled={disabled}
        aria-label={"Use " + token.name + " for " + label} data-studio-tooltip={token.name}
        aria-pressed={token.value.toLowerCase() === value.toLowerCase()}
        style={{ "--mw-chip-colour": token.value } as React.CSSProperties}
        onClick={() => onChange(token.value.toLowerCase())} />)}
    </div>}
  </div>;
}
