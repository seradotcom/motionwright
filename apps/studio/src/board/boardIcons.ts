// Geometry from Tabler Icons v3.55.0 (MIT). See public/licenses/tabler-icons.txt.
import { createElement, forwardRef } from "react";
import type { ComponentPropsWithoutRef } from "react";
import type { StudioIcon } from "../studioIcons";

type IconProps = ComponentPropsWithoutRef<"svg"> & { size?: string | number };

type GlyphPath = string | { d: string; dash: string };

/** Board-only glyphs drawn like the studio set: 24px grid, round 1.75 strokes. A path may be dashed. */
function boardIcon(name: string, paths: readonly GlyphPath[]): StudioIcon {
  const component = forwardRef<SVGSVGElement, IconProps>(function BoardGlyph(
    { size = 24, color = "currentColor", strokeWidth = 1.75, ...props }, ref,
  ) {
    const hasName = !!(props["aria-label"] || props["aria-labelledby"] || props.role);
    return createElement("svg", {
      width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: color, strokeWidth,
      strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": hasName ? undefined : true, "data-tabler-icon": name,
      ...props, ref,
    }, paths.map((path, index) => typeof path === "string"
      ? createElement("path", { d: path, key: index })
      : createElement("path", { d: path.d, strokeDasharray: path.dash, key: index })));
  });
  component.displayName = "BoardIcon(" + name + ")";
  return component;
}

export const HandGlyph = boardIcon("hand-stop", [
  "M8 13v-7.5a1.5 1.5 0 0 1 3 0v6.5",
  "M11 5.5v-2a1.5 1.5 0 1 1 3 0v8.5",
  "M14 5.5a1.5 1.5 0 0 1 3 0v6.5",
  "M17 7.5a1.5 1.5 0 0 1 3 0v8.5a6 6 0 0 1 -6 6h-2h.208a6 6 0 0 1 -5.012 -2.7a69.74 69.74 0 0 1 -.196 -.3c-.312 -.479 -1.407 -2.388 -3.286 -5.728a1.5 1.5 0 0 1 .536 -2.022a1.867 1.867 0 0 1 2.28 .28l1.47 1.47",
]);

export const NoteGlyph = boardIcon("note", [
  "M13 20l7 -7",
  "M13 20v-6a1 1 0 0 1 1 -1h6v-7a2 2 0 0 0 -2 -2h-12a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h7",
]);

export const FrameGlyph = boardIcon("frame", ["M4 7l16 0", "M4 17l16 0", "M7 4l0 16", "M17 4l0 16"]);

export const EllipseGlyph = boardIcon("oval", ["M12 4c4.97 0 9 3.582 9 8s-4.03 8 -9 8s-9 -3.582 -9 -8s4.03 -8 9 -8"]);

export const BeatGlyph = boardIcon("flag-2", ["M5 14h14l-4.5 -4.5l4.5 -4.5h-14v16"]);

/** A free, dashed selection loop (marching ants) closed by a knot with a short tail: not an ellipse, not a speech bubble. */
export const LassoGlyph = boardIcon("lasso-free", [
  { d: "M5 11.5c-1.2 -3.6 1.6 -7 6.2 -7.4c4.8 -.4 8.8 2 8.8 5.6c0 3 -2.6 4.6 -5.6 4.9c-1.6 .2 -2.4 1 -3.9 1.5c-2.3 .7 -4.7 -1.9 -5.5 -4.6", dash: "2.6 2.9" },
  "M9 17.7a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0",
  "M10.6 19.3c0 .8 .3 1.6 .9 2.2",
]);

/** Straighten a bent arrow: a straight line between two end points. */
export const StraightenGlyph = boardIcon("line-straight", [
  "M7.5 12h9",
  "M3 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0",
  "M17 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0",
]);
