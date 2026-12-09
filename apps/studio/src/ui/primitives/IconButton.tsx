import { forwardRef } from "react";
import type { ButtonHTMLAttributes } from "react";
import type { StudioIcon } from "../../studioIcons";
import { classNames } from "./classNames";

export type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "children" | "aria-label"> & {
  icon: StudioIcon;
  /** Required accessible name, also shown as the tooltip. */
  label: string;
  shape?: "square" | "round";
  size?: "sm" | "md";
  /** Toggle state; omit for plain actions. */
  pressed?: boolean;
  /** Glyph size in px when a migrated control must keep its existing glyph. */
  iconSize?: number;
  type?: "button" | "submit" | "reset";
};

const GLYPH_SIZE = { sm: 14, md: 16 } as const;

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({
  icon: Glyph, label, shape = "square", size = "md", pressed, iconSize, type = "button", className, ...props
}, ref) {
  return (
    <button ref={ref} type={type} className={classNames("mw-icon-button", className)} aria-label={label}
      data-studio-tooltip={label} data-shape={shape} data-size={size} aria-pressed={pressed} {...props}>
      <Glyph size={iconSize ?? GLYPH_SIZE[size]} aria-hidden="true" />
    </button>
  );
});
