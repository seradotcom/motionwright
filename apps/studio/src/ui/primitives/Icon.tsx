import type { CSSProperties } from "react";
import type { StudioIcon } from "../../studioIcons";

export type IconSize = "sm" | "md" | "lg";

export type IconProps = {
  icon: StudioIcon;
  size?: IconSize;
  className?: string;
};

/** A decorative glyph centered in a fixed box sized by `--icon-size-*`. */
export function Icon({ icon: Glyph, size = "md", className }: IconProps) {
  const box = { "--mw-icon-box": "var(--icon-size-" + size + ")" } as CSSProperties;
  return (
    <span className={className ? "mw-icon " + className : "mw-icon"} data-size={size} style={box} aria-hidden="true">
      <Glyph size="100%" />
    </span>
  );
}
