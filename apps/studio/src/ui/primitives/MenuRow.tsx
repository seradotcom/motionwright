import { forwardRef, useId } from "react";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";
import { Check, type StudioIcon } from "../../studioIcons";
import { classNames } from "./classNames";

export type MenuRowProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> & {
  icon?: StudioIcon;
  label: ReactNode;
  /** One plain sentence under the label; makes the row the tall size. */
  description?: ReactNode;
  /** Shows a check at the end. Pair it with aria-pressed or aria-checked when the row is a choice. */
  selected?: boolean;
  trailing?: ReactNode;
};

/** One row of a menu or popover. Two sizes: 36px for one line, 52px with a description. */
export const MenuRow = forwardRef<HTMLButtonElement, MenuRowProps>(function MenuRow({
  icon: Glyph, label, description, selected = false, trailing, className, children, ...props
}, ref) {
  // The label names the row; the description is read after it, not as part of the name.
  const id = useId();
  return <button ref={ref} type="button" className={classNames("mw-menu-row", className)}
    data-size={description ? "tall" : "single"} data-selected={selected || undefined}
    aria-labelledby={description ? id + "-label" : undefined} aria-describedby={description ? id + "-description" : undefined} {...props}>
    {Glyph && <Glyph size={16} aria-hidden="true" className="mw-menu-row-icon" />}
    <span className="mw-menu-row-copy">
      <span id={id + "-label"} className="mw-menu-row-label">{label}</span>
      {description && <small id={id + "-description"}>{description}</small>}
    </span>
    {children}
    {trailing}
    {selected && <Check size={14} aria-hidden="true" className="mw-menu-row-check" />}
  </button>;
});

export type MenuChoiceProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  icon?: StudioIcon;
  label: ReactNode;
  description?: ReactNode;
  trailing?: ReactNode;
  rowClassName?: string;
  /** "radio" shows the radio at the start; "check" hides it and marks the chosen row with a check, like a menu. */
  indicator?: "radio" | "check";
};

/** A radio choice laid out as a menu row; the whole row is the hit area. */
export const MenuChoice = forwardRef<HTMLInputElement, MenuChoiceProps>(function MenuChoice({
  icon: Glyph, label, description, trailing, rowClassName, className, disabled, indicator = "radio", ...props
}, ref) {
  return <label className={classNames("mw-menu-row", rowClassName)} data-choice={indicator} data-size={description ? "tall" : "single"}
    data-disabled={disabled || undefined}>
    <input ref={ref} type="radio" className={classNames(indicator === "check" ? "sr-only" : "mw-radio", className)} disabled={disabled} {...props} />
    {Glyph && <Glyph size={16} aria-hidden="true" className="mw-menu-row-icon" />}
    <span className="mw-menu-row-copy">
      <span className="mw-menu-row-label">{label}</span>
      {description && <small>{description}</small>}
    </span>
    {trailing}
    {indicator === "check" && (props.checked
      ? <Check size={14} aria-hidden="true" className="mw-menu-row-check" />
      : <span className="mw-menu-row-check" aria-hidden="true" />)}
  </label>;
});

/** A menu row that opens a file picker. The real file input stays inside, visually hidden. */
export const MenuFileRow = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  icon?: StudioIcon; label: ReactNode;
}>(function MenuFileRow({ icon: Glyph, label, className, disabled, ...props }, ref) {
  return <label className={classNames("mw-menu-row mw-menu-file-row", className)} data-size="single" data-disabled={disabled || undefined}>
    {Glyph && <Glyph size={16} aria-hidden="true" className="mw-menu-row-icon" />}
    <span className="mw-menu-row-copy"><span className="mw-menu-row-label">{label}</span></span>
    <input ref={ref} type="file" className="mw-file-button-input" disabled={disabled} {...props} />
  </label>;
});
