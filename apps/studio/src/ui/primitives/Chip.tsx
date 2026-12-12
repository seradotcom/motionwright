import type { HTMLAttributes, ReactNode } from "react";
import { X, type StudioIcon } from "../../studioIcons";
import { classNames } from "./classNames";

/** A small labelled capsule: 22px for data (branch, revision), 28px for controls (references, scope). */
export function Chip({ icon: Glyph, children, size = "data", onRemove, removeLabel, className, ...props }:
  HTMLAttributes<HTMLSpanElement> & {
    icon?: StudioIcon;
    children: ReactNode;
    size?: "data" | "control";
    onRemove?: () => void;
    removeLabel?: string;
  }) {
  return <span className={classNames("mw-chip", className)} data-size={size} {...props}>
    {Glyph && <Glyph size={size === "data" ? 12 : 14} aria-hidden="true" />}
    <span className="mw-chip-label">{children}</span>
    {onRemove && <button type="button" className="mw-chip-remove" aria-label={removeLabel} data-studio-tooltip={removeLabel}
      onClick={onRemove}><X size={12} aria-hidden="true" /></button>}
  </span>;
}
