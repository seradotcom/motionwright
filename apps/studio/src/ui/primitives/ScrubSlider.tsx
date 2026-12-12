import { forwardRef } from "react";
import type { InputHTMLAttributes, ReactNode } from "react";
import { classNames } from "./classNames";

/** A range with the travelled part filled in and its reading beside it. */
export const ScrubSlider = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "min" | "max"> & {
  value: number;
  min: number;
  max: number;
  /** Text shown at the end of the track, for example "2.00 s". */
  reading?: ReactNode;
}>(function ScrubSlider({ value, min, max, reading, className, style, ...props }, ref) {
  const fill = max > min ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0;
  return <span className={classNames("mw-scrub", className)}>
    <input ref={ref} type="range" className="mw-range" min={min} max={max} value={value}
      style={{ ...style, "--mw-range-fill": fill + "%" } as React.CSSProperties} {...props} />
    {reading !== undefined && <span className="mw-scrub-reading num" aria-hidden="true">{reading}</span>}
  </span>;
});
