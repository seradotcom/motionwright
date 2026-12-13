// Geometry from Tabler Icons v3.55.0 (MIT). See public/licenses/tabler-icons.txt.
import { createElement, forwardRef } from "react";
import type { ComponentPropsWithoutRef } from "react";
import type { StudioIcon } from "../studioIcons";

type IconProps = ComponentPropsWithoutRef<"svg"> & { size?: string | number };

/** Board-only glyphs drawn like the studio set: 24px grid, round 1.75 strokes. */
function boardIcon(name: string, paths: readonly string[]): StudioIcon {
  const component = forwardRef<SVGSVGElement, IconProps>(function BoardGlyph(
    { size = 24, color = "currentColor", strokeWidth = 1.75, ...props }, ref,
  ) {
    const hasName = !!(props["aria-label"] || props["aria-labelledby"] || props.role);
    return createElement("svg", {
      width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: color, strokeWidth,
      strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": hasName ? undefined : true, "data-tabler-icon": name,
      ...props, ref,
    }, paths.map((d, index) => createElement("path", { d, key: index })));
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

export const LassoGlyph = boardIcon("lasso", [
  "M4.028 13.252c-.657 -.972 -1.028 -2.078 -1.028 -3.252c0 -3.866 4.03 -7 9 -7s9 3.134 9 7s-4.03 7 -9 7c-1.913 0 -3.686 -.464 -5.144 -1.255",
  "M3 15a2 2 0 1 0 4 0a2 2 0 1 0 -4 0",
  "M5 17c0 1.42 .316 2.805 1 4",
]);
