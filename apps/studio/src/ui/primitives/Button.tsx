import { forwardRef } from "react";
import type { ButtonHTMLAttributes } from "react";
import type { StudioIcon } from "../../studioIcons";
import { classNames } from "./classNames";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "md" | "compact";

export type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Decorative glyph; the button text stays the accessible name. */
  icon?: StudioIcon;
  iconPosition?: "start" | "end";
  fullWidth?: boolean;
  /** Disables the button and marks it busy while an action runs. */
  pending?: boolean;
  type?: "button" | "submit" | "reset";
};

const ICON_SIZE = { md: 15, compact: 13 } as const;

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({
  variant = "secondary", size = "md", icon: Glyph, iconPosition = "start", fullWidth = false, pending = false,
  type = "button", className, disabled, children, ...props
}, ref) {
  const glyph = Glyph && <Glyph size={ICON_SIZE[size]} aria-hidden="true" />;
  return (
    <button ref={ref} type={type} className={classNames("mw-button", className)} data-variant={variant} data-size={size}
      data-full-width={fullWidth || undefined} disabled={disabled || pending} aria-busy={pending || undefined} {...props}>
      {iconPosition === "start" && glyph}
      {children}
      {iconPosition === "end" && glyph}
    </button>
  );
});
