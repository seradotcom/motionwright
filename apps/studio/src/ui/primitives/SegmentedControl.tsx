import { useLayoutEffect, useState, type ReactNode } from "react";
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

const CHOSEN_SEGMENT = ":scope > .mw-segment:is([aria-pressed=\"true\"], [aria-checked=\"true\"], :has(> input:checked))";

/**
 * Slides one pill under the chosen segment, so a new choice visibly moves
 * there. The pill is measured from the chosen segment; it only animates after
 * it was placed once, and CSS drops the motion for reduced motion.
 */
export function useSegmentThumb<T extends HTMLElement = HTMLDivElement>(value: unknown, chosenSelector = CHOSEN_SEGMENT) {
  // A callback ref, so a track that mounts after the first render (an editor
  // that opens once its project loads) is still measured.
  const [element, track] = useState<T | null>(null);
  useLayoutEffect(() => {
    if (!element) return;
    const place = () => {
      const chosen = element.querySelector<HTMLElement>(chosenSelector);
      if (!chosen) { element.removeAttribute("data-thumb"); return; }
      element.style.setProperty("--thumb-x", chosen.offsetLeft + "px");
      element.style.setProperty("--thumb-w", chosen.offsetWidth + "px");
      if (!element.hasAttribute("data-thumb")) {
        element.setAttribute("data-thumb", "placed");
        // Let the first position land before motion is allowed.
        requestAnimationFrame(() => { if (element.hasAttribute("data-thumb")) element.setAttribute("data-thumb", "ready"); });
      }
    };
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(element);
    return () => observer?.disconnect();
  }, [element, value, chosenSelector]);
  return track;
}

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
  const track = useSegmentThumb(value);
  return <div ref={track} role="group" aria-label={label} className={classNames("mw-segmented", className)} data-size={size}>
    <span className="mw-segmented-thumb" aria-hidden="true" />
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
  const track = useSegmentThumb(value);
  return <div ref={track} className={classNames("mw-segmented", className)} data-size={size} data-choice="">
    <span className="mw-segmented-thumb" aria-hidden="true" />
    {items.map(({ value: item, label: text, icon: Glyph, tooltip, disabled }) =>
      <label key={item} className="mw-segment" data-studio-tooltip={tooltip} data-disabled={disabled || undefined}>
        <input type="radio" className="sr-only" name={name} value={item} checked={item === value} disabled={disabled}
          onChange={() => onChange(item)} />
        {Glyph && <Glyph size={14} aria-hidden="true" />}<span>{text}</span>
      </label>)}
  </div>;
}
