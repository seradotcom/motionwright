import type { ReactNode } from "react";
import type { StudioIcon } from "../../studioIcons";
import { classNames } from "./classNames";

export type SegmentedItem<T extends string> = {
  value: T;
  label: ReactNode;
  icon?: StudioIcon;
  /** Accessible name when it differs from the visible label. */
  name?: string;
  tooltip?: string;
  disabled?: boolean;
};

/** A track of pressed buttons: the selected one is an elevated pill. Sizes 28 and 32. */
export function SegmentedControl<T extends string>({ label, items, value, onChange, size = "28", className, itemClassName }: {
  label: string;
  items: readonly SegmentedItem<T>[];
  value: T | null;
  onChange: (value: T) => void;
  size?: "28" | "32";
  className?: string;
  itemClassName?: string;
}) {
  return <div role="group" aria-label={label} className={classNames("mw-segmented", className)} data-size={size}>
    {items.map(({ value: item, label: text, icon: Glyph, name, tooltip, disabled }) =>
      <button key={item} type="button" className={classNames("mw-segment", itemClassName)} aria-pressed={item === value}
        aria-label={name} data-studio-tooltip={tooltip} disabled={disabled} onClick={() => onChange(item)}>
        {Glyph && <Glyph size={14} aria-hidden="true" />}{text}
      </button>)}
  </div>;
}

/**
 * The same track for a choice that belongs to a form or fieldset: each segment
 * is a radio, so arrow keys move between them and the group reads as one choice.
 */
export function SegmentedChoice<T extends string>({ name, items, value, onChange, size = "32", className }: {
  name: string;
  items: readonly SegmentedItem<T>[];
  value: T | null;
  onChange: (value: T) => void;
  size?: "28" | "32";
  className?: string;
}) {
  return <div className={classNames("mw-segmented", className)} data-size={size} data-choice="">
    {items.map(({ value: item, label: text, icon: Glyph, tooltip, disabled }) =>
      <label key={item} className="mw-segment" data-studio-tooltip={tooltip} data-disabled={disabled || undefined}>
        <input type="radio" className="sr-only" name={name} value={item} checked={item === value} disabled={disabled}
          onChange={() => onChange(item)} />
        {Glyph && <Glyph size={14} aria-hidden="true" />}<span>{text}</span>
      </label>)}
  </div>;
}
