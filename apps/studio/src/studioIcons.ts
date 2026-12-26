// Geometry from Tabler Icons v3.55.0 (MIT). See public/licenses/tabler-icons.txt.
import { createElement, forwardRef } from "react";
import type { ComponentPropsWithoutRef, ForwardRefExoticComponent, RefAttributes } from "react";

type IconProps = ComponentPropsWithoutRef<"svg"> & { size?: string | number };
type GlyphNode = readonly [element: string, attributes: Readonly<Record<string, string | number>>];
export type StudioIcon = ForwardRefExoticComponent<IconProps & RefAttributes<SVGSVGElement>>;

function icon(name: string, glyph: readonly GlyphNode[], filled = false): StudioIcon {
  const component = forwardRef<SVGSVGElement, IconProps>(function StudioGlyph(
    { size = 24, color = "currentColor", strokeWidth = 1.75, children, ...props },
    ref,
  ) {
    const hasName = !!(props["aria-label"] || props["aria-labelledby"] || props.role);
    return createElement("svg", {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: filled ? color : "none",
      stroke: filled ? "none" : color,
      strokeWidth,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": hasName ? undefined : true,
      "data-tabler-icon": name,
      ...props,
      ref,
    }, glyph.map(([element, attributes], index) => createElement(element, { ...attributes, key: index })), children);
  });
  component.displayName = "StudioIcon(" + name + ")";
  return component;
}

export const Activity = /* @__PURE__ */ icon("activity", [
  ["path",{"d":"M3 12h4l3 8l4 -16l3 8h4"}],
]);

export const AlertTriangle = /* @__PURE__ */ icon("alert-triangle", [
  ["path",{"d":"M12 9v4"}],
  ["path",{"d":"M10.363 3.591l-8.106 13.534a1.914 1.914 0 0 0 1.636 2.871h16.214a1.914 1.914 0 0 0 1.636 -2.87l-8.106 -13.536a1.914 1.914 0 0 0 -3.274 0"}],
  ["path",{"d":"M12 16h.01"}],
]);

export const AlignLeft = /* @__PURE__ */ icon("align-left", [
  ["path",{"d":"M4 6l16 0"}],
  ["path",{"d":"M4 12l10 0"}],
  ["path",{"d":"M4 18l14 0"}],
]);

export const ArchiveRestore = /* @__PURE__ */ icon("archive-restore", [
  ["path",{"d":"M3 6a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2"}],
  ["path",{"d":"M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-10"}],
  ["path",{"d":"M12 16v-4"}],
  ["path",{"d":"M10 14l2 -2l2 2"}],
]);

export const ArrowDown = /* @__PURE__ */ icon("arrow-down", [
  ["path",{"d":"M12 5l0 14"}],
  ["path",{"d":"M18 13l-6 6"}],
  ["path",{"d":"M6 13l6 6"}],
]);

export const ArrowLeft = /* @__PURE__ */ icon("arrow-left", [
  ["path",{"d":"M5 12l14 0"}],
  ["path",{"d":"M5 12l6 6"}],
  ["path",{"d":"M5 12l6 -6"}],
]);

export const ArrowLeftRight = /* @__PURE__ */ icon("arrows-left-right", [
  ["path",{"d":"M21 17l-18 0"}],
  ["path",{"d":"M6 10l-3 -3l3 -3"}],
  ["path",{"d":"M3 7l18 0"}],
  ["path",{"d":"M18 20l3 -3l-3 -3"}],
]);

export const ArrowRight = /* @__PURE__ */ icon("arrow-right", [
  ["path",{"d":"M5 12l14 0"}],
  ["path",{"d":"M13 18l6 -6"}],
  ["path",{"d":"M13 6l6 6"}],
]);

export const ArrowRightLeft = /* @__PURE__ */ icon("arrows-right-left", [
  ["path",{"d":"M21 7l-18 0"}],
  ["path",{"d":"M18 10l3 -3l-3 -3"}],
  ["path",{"d":"M6 20l-3 -3l3 -3"}],
  ["path",{"d":"M3 17l18 0"}],
]);

export const ArrowUp = /* @__PURE__ */ icon("arrow-up", [
  ["path",{"d":"M12 5l0 14"}],
  ["path",{"d":"M18 11l-6 -6"}],
  ["path",{"d":"M6 11l6 -6"}],
]);

export const ArrowUpRight = /* @__PURE__ */ icon("arrow-up-right", [
  ["path",{"d":"M17 7l-10 10"}],
  ["path",{"d":"M8 7l9 0l0 9"}],
]);

/** The Agent mark: a focus reticle, read as "aim at what should change". */
export const AssistantAI = /* @__PURE__ */ icon("focus-2", [
  ["path",{"d":"M11.5 12a.5 .5 0 1 0 1 0a.5 .5 0 1 0 -1 0"}],
  ["path",{"d":"M5 12a7 7 0 1 0 14 0a7 7 0 1 0 -14 0"}],
  ["path",{"d":"M12 3l0 2"}],
  ["path",{"d":"M3 12l2 0"}],
  ["path",{"d":"M12 19l0 2"}],
  ["path",{"d":"M19 12l2 0"}],
]);

export const AudioLines = /* @__PURE__ */ icon("waveform", [
  ["path",{"d":"M4 10.5v3"}],
  ["path",{"d":"M8 7v10"}],
  ["path",{"d":"M12 8v8"}],
  ["path",{"d":"M16 4v16"}],
  ["path",{"d":"M20 10v4"}],
]);

export const AudioWaveform = AudioLines;

export const Ban = /* @__PURE__ */ icon("ban", [
  ["path",{"d":"M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"}],
  ["path",{"d":"M5.7 5.7l12.6 12.6"}],
]);

export const BookOpen = /* @__PURE__ */ icon("book", [
  ["path",{"d":"M3 19a9 9 0 0 1 9 0a9 9 0 0 1 9 0"}],
  ["path",{"d":"M3 6a9 9 0 0 1 9 0a9 9 0 0 1 9 0"}],
  ["path",{"d":"M3 6l0 13"}],
  ["path",{"d":"M12 6l0 13"}],
  ["path",{"d":"M21 6l0 13"}],
]);

export const BookOpenCheck = /* @__PURE__ */ icon("bookmark-check", [
  ["path",{"d":"M11.313 17.458l-5.313 3.542v-14c0 -2.209 1.791 -4 4 -4h4c2.209 0 4 1.791 4 4v7.344"}],
  ["path",{"d":"M15 19l2 2l4 -4"}],
]);

export const BookOpenText = /* @__PURE__ */ icon("book-2", [
  ["path",{"d":"M19 4v16h-12a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2h12"}],
  ["path",{"d":"M19 16h-12a2 2 0 0 0 -2 2"}],
  ["path",{"d":"M9 8h6"}],
]);

export const Box = /* @__PURE__ */ icon("cube", [
  ["path",{"d":"M21 16.008v-8.018a1.98 1.98 0 0 0 -1 -1.717l-7 -4.008a2.016 2.016 0 0 0 -2 0l-7 4.008c-.619 .355 -1 1.01 -1 1.718v8.018c0 .709 .381 1.363 1 1.717l7 4.008a2.016 2.016 0 0 0 2 0l7 -4.008c.619 -.355 1 -1.01 1 -1.718"}],
  ["path",{"d":"M12 22v-10"}],
  ["path",{"d":"M12 12l8.73 -5.04"}],
  ["path",{"d":"M3.27 6.96l8.73 5.04"}],
]);

export const Boxes = /* @__PURE__ */ icon("cube-3d-sphere", [
  ["path",{"d":"M6 17.6l-2 -1.1v-2.5"}],
  ["path",{"d":"M4 10v-2.5l2 -1.1"}],
  ["path",{"d":"M10 4.1l2 -1.1l2 1.1"}],
  ["path",{"d":"M18 6.4l2 1.1v2.5"}],
  ["path",{"d":"M20 14v2.5l-2 1.12"}],
  ["path",{"d":"M14 19.9l-2 1.1l-2 -1.1"}],
  ["path",{"d":"M12 12l2 -1.1"}],
  ["path",{"d":"M18 8.6l2 -1.1"}],
  ["path",{"d":"M12 12l0 2.5"}],
  ["path",{"d":"M12 18.5l0 2.5"}],
  ["path",{"d":"M12 12l-2 -1.12"}],
  ["path",{"d":"M6 8.6l-2 -1.1"}],
]);

export const Braces = /* @__PURE__ */ icon("braces", [
  ["path",{"d":"M7 4a2 2 0 0 0 -2 2v3a2 3 0 0 1 -2 3a2 3 0 0 1 2 3v3a2 2 0 0 0 2 2"}],
  ["path",{"d":"M17 4a2 2 0 0 1 2 2v3a2 3 0 0 0 2 3a2 3 0 0 0 -2 3v3a2 2 0 0 1 -2 2"}],
]);

export const Camera = /* @__PURE__ */ icon("camera", [
  ["path",{"d":"M5 7h1a2 2 0 0 0 2 -2a1 1 0 0 1 1 -1h6a1 1 0 0 1 1 1a2 2 0 0 0 2 2h1a2 2 0 0 1 2 2v9a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-9a2 2 0 0 1 2 -2"}],
  ["path",{"d":"M9 13a3 3 0 1 0 6 0a3 3 0 0 0 -6 0"}],
]);

export const Check = /* @__PURE__ */ icon("check", [
  ["path",{"d":"M5 12l5 5l10 -10"}],
]);

export const ChevronDown = /* @__PURE__ */ icon("chevron-down", [
  ["path",{"d":"M6 9l6 6l6 -6"}],
]);

export const ChevronLeft = /* @__PURE__ */ icon("chevron-left", [
  ["path",{"d":"M15 6l-6 6l6 6"}],
]);

export const ChevronRight = /* @__PURE__ */ icon("chevron-right", [
  ["path",{"d":"M9 6l6 6l-6 6"}],
]);

export const ChevronUp = /* @__PURE__ */ icon("chevron-up", [
  ["path",{"d":"M6 15l6 -6l6 6"}],
]);

export const Circle = /* @__PURE__ */ icon("circle", [
  ["path",{"d":"M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"}],
]);

export const CircleCheck = /* @__PURE__ */ icon("circle-check", [
  ["path",{"d":"M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"}],
  ["path",{"d":"M9 12l2 2l4 -4"}],
]);

export const CircleDashed = /* @__PURE__ */ icon("circle-dashed", [
  ["path",{"d":"M8.56 3.69a9 9 0 0 0 -2.92 1.95"}],
  ["path",{"d":"M3.69 8.56a9 9 0 0 0 -.69 3.44"}],
  ["path",{"d":"M3.69 15.44a9 9 0 0 0 1.95 2.92"}],
  ["path",{"d":"M8.56 20.31a9 9 0 0 0 3.44 .69"}],
  ["path",{"d":"M15.44 20.31a9 9 0 0 0 2.92 -1.95"}],
  ["path",{"d":"M20.31 15.44a9 9 0 0 0 .69 -3.44"}],
  ["path",{"d":"M20.31 8.56a9 9 0 0 0 -1.95 -2.92"}],
  ["path",{"d":"M15.44 3.69a9 9 0 0 0 -3.44 -.69"}],
]);

export const CircleHelp = /* @__PURE__ */ icon("help-circle", [
  ["path",{"d":"M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0"}],
  ["path",{"d":"M12 16v.01"}],
  ["path",{"d":"M12 13a2 2 0 0 0 .914 -3.782a1.98 1.98 0 0 0 -2.414 .483"}],
]);

export const ClipboardCopy = /* @__PURE__ */ icon("clipboard-copy", [
  ["path",{"d":"M9 5h-2a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h3m9 -9v-5a2 2 0 0 0 -2 -2h-2"}],
  ["path",{"d":"M13 17v-1a1 1 0 0 1 1 -1h1m3 0h1a1 1 0 0 1 1 1v1m0 3v1a1 1 0 0 1 -1 1h-1m-3 0h-1a1 1 0 0 1 -1 -1v-1"}],
  ["path",{"d":"M9 5a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2"}],
]);

export const Clock3 = /* @__PURE__ */ icon("clock", [
  ["path",{"d":"M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0"}],
  ["path",{"d":"M12 7v5l3 3"}],
]);

export const Columns3 = /* @__PURE__ */ icon("columns-3", [
  ["path",{"d":"M3 4a1 1 0 0 1 1 -1h16a1 1 0 0 1 1 1v16a1 1 0 0 1 -1 1h-16a1 1 0 0 1 -1 -1v-16"}],
  ["path",{"d":"M9 3v18"}],
  ["path",{"d":"M15 3v18"}],
]);

export const ClipboardPaste = /* @__PURE__ */ icon("clipboard", [
  ["path",{"d":"M9 5h-2a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-12a2 2 0 0 0 -2 -2h-2"}],
  ["path",{"d":"M9 5a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2"}],
]);

export const Copy = /* @__PURE__ */ icon("copy", [
  ["path",{"d":"M7 9.667a2.667 2.667 0 0 1 2.667 -2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1 -2.667 2.667h-8.666a2.667 2.667 0 0 1 -2.667 -2.667l0 -8.666"}],
  ["path",{"d":"M4.012 16.737a2.005 2.005 0 0 1 -1.012 -1.737v-10c0 -1.1 .9 -2 2 -2h10c.75 0 1.158 .385 1.5 1"}],
]);

export const Diamond = /* @__PURE__ */ icon("diamond", [
  ["path",{"d":"M6 5h12l3 5l-8.5 9.5a.7 .7 0 0 1 -1 0l-8.5 -9.5l3 -5"}],
  ["path",{"d":"M10 12l-2 -2.2l.6 -1"}],
]);

export const Download = /* @__PURE__ */ icon("download", [
  ["path",{"d":"M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-2"}],
  ["path",{"d":"M7 11l5 5l5 -5"}],
  ["path",{"d":"M12 4l0 12"}],
]);

export const Ellipsis = /* @__PURE__ */ icon("dots", [
  ["path",{"d":"M4 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"}],
  ["path",{"d":"M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"}],
  ["path",{"d":"M18 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"}],
]);

export const ExternalLink = /* @__PURE__ */ icon("external-link", [
  ["path",{"d":"M12 6h-6a2 2 0 0 0 -2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-6"}],
  ["path",{"d":"M11 13l9 -9"}],
  ["path",{"d":"M15 4h5v5"}],
]);

export const Eye = /* @__PURE__ */ icon("eye", [
  ["path",{"d":"M10 12a2 2 0 1 0 4 0a2 2 0 0 0 -4 0"}],
  ["path",{"d":"M21 12c-2.4 4 -5.4 6 -9 6c-3.6 0 -6.6 -2 -9 -6c2.4 -4 5.4 -6 9 -6c3.6 0 6.6 2 9 6"}],
]);

export const File = /* @__PURE__ */ icon("file", [
  ["path",{"d":"M14 3v4a1 1 0 0 0 1 1h4"}],
  ["path",{"d":"M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2"}],
]);

export const FileArchive = /* @__PURE__ */ icon("file-zip", [
  ["path",{"d":"M6 20.735a2 2 0 0 1 -1 -1.735v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2h-1"}],
  ["path",{"d":"M11 17a2 2 0 0 1 2 2v2a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1v-2a2 2 0 0 1 2 -2"}],
  ["path",{"d":"M11 5l-1 0"}],
  ["path",{"d":"M13 7l-1 0"}],
  ["path",{"d":"M11 9l-1 0"}],
  ["path",{"d":"M13 11l-1 0"}],
  ["path",{"d":"M11 13l-1 0"}],
  ["path",{"d":"M13 15l-1 0"}],
]);

export const FileBox = /* @__PURE__ */ icon("file-description", [
  ["path",{"d":"M14 3v4a1 1 0 0 0 1 1h4"}],
  ["path",{"d":"M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2"}],
  ["path",{"d":"M9 17h6"}],
  ["path",{"d":"M9 13h6"}],
]);

export const FileCheck2 = /* @__PURE__ */ icon("file-check", [
  ["path",{"d":"M14 3v4a1 1 0 0 0 1 1h4"}],
  ["path",{"d":"M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2"}],
  ["path",{"d":"M9 15l2 2l4 -4"}],
]);

export const FileCode2 = /* @__PURE__ */ icon("file-code", [
  ["path",{"d":"M14 3v4a1 1 0 0 0 1 1h4"}],
  ["path",{"d":"M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2"}],
  ["path",{"d":"M10 13l-1 2l1 2"}],
  ["path",{"d":"M14 13l1 2l-1 2"}],
]);

export const FileDiff = /* @__PURE__ */ icon("file-diff", [
  ["path",{"d":"M14 3v4a1 1 0 0 0 1 1h4"}],
  ["path",{"d":"M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2"}],
  ["path",{"d":"M12 10l0 4"}],
  ["path",{"d":"M10 12l4 0"}],
  ["path",{"d":"M10 17l4 0"}],
]);

export const FileOutput = /* @__PURE__ */ icon("file-export", [
  ["path",{"d":"M14 3v4a1 1 0 0 0 1 1h4"}],
  ["path",{"d":"M11.5 21h-4.5a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v5m-5 6h7m-3 -3l3 3l-3 3"}],
]);

export const FileText = /* @__PURE__ */ icon("file-text", [
  ["path",{"d":"M14 3v4a1 1 0 0 0 1 1h4"}],
  ["path",{"d":"M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2"}],
  ["path",{"d":"M9 9l1 0"}],
  ["path",{"d":"M9 13l6 0"}],
  ["path",{"d":"M9 17l6 0"}],
]);

export const FileUp = /* @__PURE__ */ icon("file-upload", [
  ["path",{"d":"M14 3v4a1 1 0 0 0 1 1h4"}],
  ["path",{"d":"M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2"}],
  ["path",{"d":"M12 11v6"}],
  ["path",{"d":"M9.5 13.5l2.5 -2.5l2.5 2.5"}],
]);

export const Film = /* @__PURE__ */ icon("movie", [
  ["path",{"d":"M4 6a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2l0 -12"}],
  ["path",{"d":"M8 4l0 16"}],
  ["path",{"d":"M16 4l0 16"}],
  ["path",{"d":"M4 8l4 0"}],
  ["path",{"d":"M4 16l4 0"}],
  ["path",{"d":"M4 12l16 0"}],
  ["path",{"d":"M16 8l4 0"}],
  ["path",{"d":"M16 16l4 0"}],
]);

export const Flag = /* @__PURE__ */ icon("flag", [
  ["path",{"d":"M5 5a5 5 0 0 1 7 0a5 5 0 0 0 7 0v9a5 5 0 0 1 -7 0a5 5 0 0 0 -7 0v-9"}],
  ["path",{"d":"M5 21v-7"}],
]);

export const Folder = /* @__PURE__ */ icon("folder", [
  ["path",{"d":"M5 4h4l3 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-11a2 2 0 0 1 2 -2"}],
]);

export const FolderOpen = /* @__PURE__ */ icon("folder-open", [
  ["path",{"d":"M5 19l2.757 -7.351a1 1 0 0 1 .936 -.649h12.307a1 1 0 0 1 .986 1.164l-.996 5.211a2 2 0 0 1 -1.964 1.625h-14.026a2 2 0 0 1 -2 -2v-11a2 2 0 0 1 2 -2h4l3 3h7a2 2 0 0 1 2 2v2"}],
]);

export const GitBranch = /* @__PURE__ */ icon("git-branch", [
  ["path",{"d":"M5 18a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"}],
  ["path",{"d":"M5 6a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"}],
  ["path",{"d":"M15 6a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"}],
  ["path",{"d":"M7 8l0 8"}],
  ["path",{"d":"M9 18h6a2 2 0 0 0 2 -2v-5"}],
  ["path",{"d":"M14 14l3 -3l3 3"}],
]);

export const GitCompareArrows = /* @__PURE__ */ icon("git-compare", [
  ["path",{"d":"M4 6a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"}],
  ["path",{"d":"M16 18a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"}],
  ["path",{"d":"M11 6h5a2 2 0 0 1 2 2v8"}],
  ["path",{"d":"M14 9l-3 -3l3 -3"}],
  ["path",{"d":"M13 18h-5a2 2 0 0 1 -2 -2v-8"}],
  ["path",{"d":"M10 15l3 3l-3 3"}],
]);

export const HardDrive = /* @__PURE__ */ icon("database", [
  ["path",{"d":"M4 6a8 3 0 1 0 16 0a8 3 0 1 0 -16 0"}],
  ["path",{"d":"M4 6v6a8 3 0 0 0 16 0v-6"}],
  ["path",{"d":"M4 12v6a8 3 0 0 0 16 0v-6"}],
]);

export const Image = /* @__PURE__ */ icon("photo", [
  ["path",{"d":"M15 8h.01"}],
  ["path",{"d":"M3 6a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v12a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3v-12"}],
  ["path",{"d":"M3 16l5 -5c.928 -.893 2.072 -.893 3 0l5 5"}],
  ["path",{"d":"M14 14l1 -1c.928 -.893 2.072 -.893 3 0l3 3"}],
]);

export const Info = /* @__PURE__ */ icon("info-circle", [
  ["path",{"d":"M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0"}],
  ["path",{"d":"M12 9h.01"}],
  ["path",{"d":"M11 12h1v4h1"}],
]);

export const Keyboard = /* @__PURE__ */ icon("keyboard", [
  ["path",{"d":"M2 8a2 2 0 0 1 2 -2h16a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-16a2 2 0 0 1 -2 -2l0 -8"}],
  ["path",{"d":"M6 10l0 .01"}],
  ["path",{"d":"M10 10l0 .01"}],
  ["path",{"d":"M14 10l0 .01"}],
  ["path",{"d":"M18 10l0 .01"}],
  ["path",{"d":"M6 14l0 .01"}],
  ["path",{"d":"M18 14l0 .01"}],
  ["path",{"d":"M10 14l4 .01"}],
]);

/** The planning board: one wide column beside two stacked panels. */
export const LayoutBoard = /* @__PURE__ */ icon("layout-board", [
  ["path",{"d":"M4 6a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2l0 -12"}],
  ["path",{"d":"M4 9h8"}],
  ["path",{"d":"M12 15h8"}],
  ["path",{"d":"M12 4v16"}],
]);

export const Layers = /* @__PURE__ */ icon("stack", [
  ["path",{"d":"M12 6l-8 4l8 4l8 -4l-8 -4"}],
  ["path",{"d":"M4 14l8 4l8 -4"}],
]);

export const Layers3 = /* @__PURE__ */ icon("stack-2", [
  ["path",{"d":"M12 4l-8 4l8 4l8 -4l-8 -4"}],
  ["path",{"d":"M4 12l8 4l8 -4"}],
  ["path",{"d":"M4 16l8 4l8 -4"}],
]);

export const Link2 = /* @__PURE__ */ icon("link", [
  ["path",{"d":"M9 15l6 -6"}],
  ["path",{"d":"M11 6l.463 -.536a5 5 0 0 1 7.071 7.072l-.534 .464"}],
  ["path",{"d":"M13 18l-.397 .534a5.068 5.068 0 0 1 -7.127 0a4.972 4.972 0 0 1 0 -7.071l.524 -.463"}],
]);

export const List = /* @__PURE__ */ icon("list", [
  ["path",{"d":"M9 6l11 0"}],
  ["path",{"d":"M9 12l11 0"}],
  ["path",{"d":"M9 18l11 0"}],
  ["path",{"d":"M5 6l0 .01"}],
  ["path",{"d":"M5 12l0 .01"}],
  ["path",{"d":"M5 18l0 .01"}],
]);

export const ListChecks = /* @__PURE__ */ icon("list-check", [
  ["path",{"d":"M3.5 5.5l1.5 1.5l2.5 -2.5"}],
  ["path",{"d":"M3.5 11.5l1.5 1.5l2.5 -2.5"}],
  ["path",{"d":"M3.5 17.5l1.5 1.5l2.5 -2.5"}],
  ["path",{"d":"M11 6l9 0"}],
  ["path",{"d":"M11 12l9 0"}],
  ["path",{"d":"M11 18l9 0"}],
]);

export const LocateFixed = /* @__PURE__ */ icon("current-location", [
  ["path",{"d":"M9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"}],
  ["path",{"d":"M4 12a8 8 0 1 0 16 0a8 8 0 1 0 -16 0"}],
  ["path",{"d":"M12 2l0 2"}],
  ["path",{"d":"M12 20l0 2"}],
  ["path",{"d":"M20 12l2 0"}],
  ["path",{"d":"M2 12l2 0"}],
]);

export const LockKeyhole = /* @__PURE__ */ icon("lock-key", [
  ["path",{"d":"M10 21h-3c-1.105 0 -2 -.895 -2 -2v-6c0 -1.105 .895 -2 2 -2h10c.398 0 .769 .116 1.081 .317"}],
  ["path",{"d":"M11 16a1 1 0 1 0 2 0a1 1 0 0 0 -2 0"}],
  ["path",{"d":"M8 11v-4a4 4 0 1 1 8 0v4"}],
  ["path",{"d":"M17 20l-1 -1"}],
  ["path",{"d":"M18.586 18.414a2 2 0 0 0 2.828 -2.828a2 2 0 1 0 -2.828 2.828"}],
  ["path",{"d":"M14 21l1 1l3.5 -3.5"}],
]);

export const Maximize = /* @__PURE__ */ icon("maximize", [
  ["path",{"d":"M4 8v-2a2 2 0 0 1 2 -2h2"}],
  ["path",{"d":"M4 16v2a2 2 0 0 0 2 2h2"}],
  ["path",{"d":"M16 4h2a2 2 0 0 1 2 2v2"}],
  ["path",{"d":"M16 20h2a2 2 0 0 0 2 -2v-2"}],
]);

export const Maximize2 = /* @__PURE__ */ icon("arrows-diagonal", [
  ["path",{"d":"M16 4l4 0l0 4"}],
  ["path",{"d":"M14 10l6 -6"}],
  ["path",{"d":"M8 20l-4 0l0 -4"}],
  ["path",{"d":"M4 20l6 -6"}],
]);

export const MessageCheck = /* @__PURE__ */ icon("message-check", [
  ["path",{"d":"M8 9h8"}],
  ["path",{"d":"M8 13h6"}],
  ["path",{"d":"M10.99 19.206l-2.99 1.794v-3h-2a3 3 0 0 1 -3 -3v-8a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v6"}],
  ["path",{"d":"M15 19l2 2l4 -4"}],
]);

export const MessageSquare = /* @__PURE__ */ icon("message-2", [
  ["path",{"d":"M8 9h8"}],
  ["path",{"d":"M8 13h6"}],
  ["path",{"d":"M9 18h-3a3 3 0 0 1 -3 -3v-8a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v8a3 3 0 0 1 -3 3h-3l-3 3l-3 -3"}],
]);

export const MessageSquarePlus = /* @__PURE__ */ icon("message-circle-plus", [
  ["path",{"d":"M12.007 19.98a9.869 9.869 0 0 1 -4.307 -.98l-4.7 1l1.3 -3.9c-2.324 -3.437 -1.426 -7.872 2.1 -10.374c3.526 -2.501 8.59 -2.296 11.845 .48c1.992 1.7 2.93 4.04 2.747 6.34"}],
  ["path",{"d":"M16 19h6"}],
  ["path",{"d":"M19 16v6"}],
]);

export const MessageSquareText = MessageSquare;

export const Mic = /* @__PURE__ */ icon("microphone", [
  ["path",{"d":"M9 5a3 3 0 0 1 3 -3a3 3 0 0 1 3 3v5a3 3 0 0 1 -3 3a3 3 0 0 1 -3 -3l0 -5"}],
  ["path",{"d":"M5 10a7 7 0 0 0 14 0"}],
  ["path",{"d":"M8 21l8 0"}],
  ["path",{"d":"M12 17l0 4"}],
]);

export const Minimize = /* @__PURE__ */ icon("minimize", [
  ["path",{"d":"M15 19v-2a2 2 0 0 1 2 -2h2"}],
  ["path",{"d":"M15 5v2a2 2 0 0 0 2 2h2"}],
  ["path",{"d":"M5 15h2a2 2 0 0 1 2 2v2"}],
  ["path",{"d":"M5 9h2a2 2 0 0 0 2 -2v-2"}],
]);

export const Minus = /* @__PURE__ */ icon("minus", [
  ["path",{"d":"M5 12l14 0"}],
]);

export const Moon = /* @__PURE__ */ icon("moon", [
  ["path",{"d":"M12 3c.132 0 .263 0 .393 0a7.5 7.5 0 0 0 7.92 12.446a9 9 0 1 1 -8.313 -12.454l0 .008"}],
]);

export const MousePointer2 = /* @__PURE__ */ icon("pointer", [
  ["path",{"d":"M7.904 17.563a1.2 1.2 0 0 0 2.228 .308l2.09 -3.093l4.907 4.907a1.067 1.067 0 0 0 1.509 0l1.047 -1.047a1.067 1.067 0 0 0 0 -1.509l-4.907 -4.907l3.113 -2.09a1.2 1.2 0 0 0 -.309 -2.228l-13.582 -3.904l3.904 13.563"}],
]);

export const Move = /* @__PURE__ */ icon("arrows-move", [
  ["path",{"d":"M18 9l3 3l-3 3"}],
  ["path",{"d":"M15 12h6"}],
  ["path",{"d":"M6 9l-3 3l3 3"}],
  ["path",{"d":"M3 12h6"}],
  ["path",{"d":"M9 18l3 3l3 -3"}],
  ["path",{"d":"M12 15v6"}],
  ["path",{"d":"M15 6l-3 -3l-3 3"}],
  ["path",{"d":"M12 3v6"}],
]);

export const MoveRight = /* @__PURE__ */ icon("arrow-narrow-right", [
  ["path",{"d":"M5 12l14 0"}],
  ["path",{"d":"M15 16l4 -4"}],
  ["path",{"d":"M15 8l4 4"}],
]);

export const CornerDownRight = /* @__PURE__ */ icon("corner-down-right", [
  ["path",{"d":"M6 6v6a3 3 0 0 0 3 3h10l-4 -4m0 8l4 -4"}],
]);

export const Package = /* @__PURE__ */ icon("package", [
  ["path",{"d":"M12 3l8 4.5l0 9l-8 4.5l-8 -4.5l0 -9l8 -4.5"}],
  ["path",{"d":"M12 12l8 -4.5"}],
  ["path",{"d":"M12 12l0 9"}],
  ["path",{"d":"M12 12l-8 -4.5"}],
  ["path",{"d":"M16 5.25l-8 4.5"}],
]);

export const PackageCheck = Package;

export const Palette = /* @__PURE__ */ icon("palette", [
  ["path",{"d":"M12 21a9 9 0 0 1 0 -18c4.97 0 9 3.582 9 8c0 1.06 -.474 2.078 -1.318 2.828c-.844 .75 -1.989 1.172 -3.182 1.172h-2.5a2 2 0 0 0 -1 3.75a1.3 1.3 0 0 1 -1 2.25"}],
  ["path",{"d":"M7.5 10.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"}],
  ["path",{"d":"M11.5 7.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"}],
  ["path",{"d":"M15.5 10.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"}],
]);

export const PanelBottomClose = /* @__PURE__ */ icon("layout-bottombar", [
  ["path",{"d":"M4 6a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2l0 -12"}],
  ["path",{"d":"M4 15l16 0"}],
]);

export const PanelBottomOpen = PanelBottomClose;

export const PanelLeft = /* @__PURE__ */ icon("layout-sidebar", [
  ["path",{"d":"M4 6a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2l0 -12"}],
  ["path",{"d":"M9 4l0 16"}],
]);

export const PanelLeftClose = PanelLeft;

export const PanelLeftOpen = PanelLeft;

export const PanelRight = /* @__PURE__ */ icon("layout-sidebar-right", [
  ["path",{"d":"M4 6a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2l0 -12"}],
  ["path",{"d":"M15 4l0 16"}],
]);

export const PanelRightClose = PanelRight;

export const PanelRightOpen = PanelRight;

export const PanelsLeftRight = /* @__PURE__ */ icon("layout-columns", [
  ["path",{"d":"M4 6a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2l0 -12"}],
  ["path",{"d":"M12 4l0 16"}],
]);

export const PanelsTopLeft = /* @__PURE__ */ icon("picture-in-picture", [
  ["path",{"d":"M11 19h-6a2 2 0 0 1 -2 -2v-10a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v4"}],
  ["path",{"d":"M14 15a1 1 0 0 1 1 -1h5a1 1 0 0 1 1 1v3a1 1 0 0 1 -1 1h-5a1 1 0 0 1 -1 -1l0 -3"}],
]);

export const PanelTop = /* @__PURE__ */ icon("layout-navbar", [
  ["path",{"d":"M4 6a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2l0 -12"}],
  ["path",{"d":"M4 9l16 0"}],
]);

export const Pause = /* @__PURE__ */ icon("player-pause", [
  ["path",{"d":"M6 6a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v12a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1l0 -12"}],
  ["path",{"d":"M14 6a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v12a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1l0 -12"}],
], true);

export const Pin = /* @__PURE__ */ icon("pin", [
  ["path", { d: "M15 4.5l-4 4l-4 1.5l-1.5 1.5l7 7l1.5 -1.5l1.5 -4l4 -4" }],
  ["path", { d: "M9 15l-4.5 4.5" }],
  ["path", { d: "M14.5 4l5.5 5.5" }],
]);

/** Frame area selection: a dashed marquee, since the tool selects a region rather than pointing. */
export const Marquee = /* @__PURE__ */ icon("marquee-2", [
  ["path",{"d":"M4 6v-1a1 1 0 0 1 1 -1h1m5 0h2m5 0h1a1 1 0 0 1 1 1v1m0 5v2m0 5v1a1 1 0 0 1 -1 1h-1m-5 0h-2m-5 0h-1a1 1 0 0 1 -1 -1v-1m0 -5v-2"}],
]);

export const Pencil = /* @__PURE__ */ icon("pencil", [
  ["path",{"d":"M4 20h4l10.5 -10.5a2.828 2.828 0 1 0 -4 -4l-10.5 10.5v4"}],
  ["path",{"d":"M13.5 6.5l4 4"}],
]);

export const SquarePen = /* @__PURE__ */ icon("edit", [
  ["path",{"d":"M7 7h-1a2 2 0 0 0 -2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2 -2v-1"}],
  ["path",{"d":"M20.385 6.585a2.1 2.1 0 0 0 -2.97 -2.97l-8.415 8.385v3h3l8.385 -8.415z"}],
  ["path",{"d":"M16 5l3 3"}],
]);

/** Studio-drawn on the same grid: clips on three tracks and the playhead with its head. */
export const TimelineTracks = /* @__PURE__ */ icon("timeline-tracks", [
  ["path",{"d":"M4 7h7"}],
  ["path",{"d":"M8 12h4"}],
  ["path",{"d":"M19 12h1"}],
  ["path",{"d":"M4 17h8"}],
  ["path",{"d":"M15.5 6v15"}],
  ["path",{"d":"M13.5 3h4v1.5l-2 1.5l-2 -1.5z"}],
]);

export const Play = /* @__PURE__ */ icon("player-play", [
  ["path",{"d":"M6 4v16a1 1 0 0 0 1.524 .852l13 -8a1 1 0 0 0 0 -1.704l-13 -8a1 1 0 0 0 -1.524 .852z"}],
], true);

export const Plug = /* @__PURE__ */ icon("plug", [
  ["path",{"d":"M9.785 6l8.215 8.215l-2.054 2.054a5.81 5.81 0 1 1 -8.215 -8.215l2.054 -2.054"}],
  ["path",{"d":"M4 20l3.5 -3.5"}],
  ["path",{"d":"M15 4l-3.5 3.5"}],
  ["path",{"d":"M20 9l-3.5 3.5"}],
]);

export const Plus = /* @__PURE__ */ icon("plus", [
  ["path",{"d":"M12 5l0 14"}],
  ["path",{"d":"M5 12l14 0"}],
]);

export const RefreshCw = /* @__PURE__ */ icon("refresh", [
  ["path",{"d":"M20 11a8.1 8.1 0 0 0 -15.5 -2m-.5 -4v4h4"}],
  ["path",{"d":"M4 13a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4"}],
]);

export const RotateCw = /* @__PURE__ */ icon("rotate-clockwise", [
  ["path",{"d":"M4.05 11a8 8 0 1 1 .5 4m-.5 5v-5h5"}],
]);

export const Save = /* @__PURE__ */ icon("device-floppy", [
  ["path",{"d":"M6 4h10l4 4v10a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2"}],
  ["path",{"d":"M10 14a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"}],
  ["path",{"d":"M14 4l0 4l-6 0l0 -4"}],
]);

export const Scan = /* @__PURE__ */ icon("scan", [
  ["path",{"d":"M5 12h14"}],
  ["path",{"d":"M3 7v-2a2 2 0 0 1 2 -2h2"}],
  ["path",{"d":"M3 17v2a2 2 0 0 0 2 2h2"}],
  ["path",{"d":"M17 3h2a2 2 0 0 1 2 2v2"}],
  ["path",{"d":"M17 21h2a2 2 0 0 0 2 -2v-2"}],
]);

export const ScanEye = /* @__PURE__ */ icon("scan-eye", [
  ["path",{"d":"M7 12q 5 -7 10 0"}],
  ["path",{"d":"M7 12q 5 7 10 0"}],
  ["path",{"d":"M12 12h-.01"}],
  ["path",{"d":"M3 7v-2a2 2 0 0 1 2 -2h2"}],
  ["path",{"d":"M3 17v2a2 2 0 0 0 2 2h2"}],
  ["path",{"d":"M17 3h2a2 2 0 0 1 2 2v2"}],
  ["path",{"d":"M17 21h2a2 2 0 0 0 2 -2v-2"}],
]);

export const ScanLine = Scan;

export const ScanSearch = /* @__PURE__ */ icon("zoom-scan", [
  ["path",{"d":"M8 11a3 3 0 1 0 6 0a3 3 0 0 0 -6 0"}],
  ["path",{"d":"M16 16l-2.5 -2.5"}],
  ["path",{"d":"M3 7v-2a2 2 0 0 1 2 -2h2"}],
  ["path",{"d":"M3 17v2a2 2 0 0 0 2 2h2"}],
  ["path",{"d":"M17 3h2a2 2 0 0 1 2 2v2"}],
  ["path",{"d":"M17 21h2a2 2 0 0 0 2 -2v-2"}],
]);

export const Scissors = /* @__PURE__ */ icon("scissors", [
  ["path",{"d":"M3 7a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"}],
  ["path",{"d":"M3 17a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"}],
  ["path",{"d":"M8.6 8.6l10.4 10.4"}],
  ["path",{"d":"M8.6 15.4l10.4 -10.4"}],
]);

export const Search = /* @__PURE__ */ icon("search", [
  ["path",{"d":"M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0"}],
  ["path",{"d":"M21 21l-6 -6"}],
]);

export const Settings2 = /* @__PURE__ */ icon("settings", [
  ["path",{"d":"M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065"}],
  ["path",{"d":"M9 12a3 3 0 1 0 6 0a3 3 0 0 0 -6 0"}],
]);

export const Shapes = /* @__PURE__ */ icon("category", [
  ["path",{"d":"M4 4h6v6h-6l0 -6"}],
  ["path",{"d":"M14 4h6v6h-6l0 -6"}],
  ["path",{"d":"M4 14h6v6h-6l0 -6"}],
  ["path",{"d":"M14 17a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"}],
]);

export const ShieldAlert = /* @__PURE__ */ icon("shield-exclamation", [
  ["path",{"d":"M15.04 19.745c-.942 .551 -1.964 .976 -3.04 1.255a12 12 0 0 1 -8.5 -15a12 12 0 0 0 8.5 -3a12 12 0 0 0 8.5 3a12 12 0 0 1 .195 6.015"}],
  ["path",{"d":"M19 16v3"}],
  ["path",{"d":"M19 22v.01"}],
]);

export const ShieldCheck = /* @__PURE__ */ icon("shield-check", [
  ["path",{"d":"M11.46 20.846a12 12 0 0 1 -7.96 -14.846a12 12 0 0 0 8.5 -3a12 12 0 0 0 8.5 3a12 12 0 0 1 -.09 7.06"}],
  ["path",{"d":"M15 19l2 2l4 -4"}],
]);

export const SkipBack = /* @__PURE__ */ icon("player-skip-back", [
  ["path",{"d":"M19.496 4.136l-12 7a1 1 0 0 0 0 1.728l12 7a1 1 0 0 0 1.504 -.864v-14a1 1 0 0 0 -1.504 -.864z"}],
  ["path",{"d":"M4 4a1 1 0 0 1 .993 .883l.007 .117v14a1 1 0 0 1 -1.993 .117l-.007 -.117v-14a1 1 0 0 1 1 -1z"}],
], true);

export const SkipForward = /* @__PURE__ */ icon("player-skip-forward", [
  ["path",{"d":"M3 5v14a1 1 0 0 0 1.504 .864l12 -7a1 1 0 0 0 0 -1.728l-12 -7a1 1 0 0 0 -1.504 .864z"}],
  ["path",{"d":"M20 4a1 1 0 0 1 .993 .883l.007 .117v14a1 1 0 0 1 -1.993 .117l-.007 -.117v-14a1 1 0 0 1 1 -1z"}],
], true);

// One frame: a small arrow with a bar after it, distinct from the scene skip (bar before the arrow).
export const StepBack = /* @__PURE__ */ icon("step-back", [
  ["path",{"d":"M13 6.8v10.4a.8 .8 0 0 1 -1.25 .66l-7.5 -5.2a.8 .8 0 0 1 0 -1.32l7.5 -5.2a.8 .8 0 0 1 1.25 .66z"}],
  ["path",{"d":"M17 7a1 1 0 0 1 2 0v10a1 1 0 0 1 -2 0z"}],
], true);

export const StepForward = /* @__PURE__ */ icon("step-forward", [
  ["path",{"d":"M11 6.8v10.4a.8 .8 0 0 0 1.25 .66l7.5 -5.2a.8 .8 0 0 0 0 -1.32l-7.5 -5.2a.8 .8 0 0 0 -1.25 .66z"}],
  ["path",{"d":"M5 7a1 1 0 0 1 2 0v10a1 1 0 0 1 -2 0z"}],
], true);

export const Repeat = /* @__PURE__ */ icon("repeat", [
  ["path",{"d":"M4 12v-3a3 3 0 0 1 3 -3h13m-3 -3l3 3l-3 3"}],
  ["path",{"d":"M20 12v3a3 3 0 0 1 -3 3h-13m3 3l-3 -3l3 -3"}],
]);

export const SlidersHorizontal = /* @__PURE__ */ icon("adjustments-horizontal", [
  ["path",{"d":"M12 6a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"}],
  ["path",{"d":"M4 6l8 0"}],
  ["path",{"d":"M16 6l4 0"}],
  ["path",{"d":"M6 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"}],
  ["path",{"d":"M4 12l2 0"}],
  ["path",{"d":"M10 12l10 0"}],
  ["path",{"d":"M15 18a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"}],
  ["path",{"d":"M4 18l11 0"}],
  ["path",{"d":"M19 18l1 0"}],
]);

export const Sparkles = /* @__PURE__ */ icon("sparkles", [
  ["path",{"d":"M16 18a2 2 0 0 1 2 2a2 2 0 0 1 2 -2a2 2 0 0 1 -2 -2a2 2 0 0 1 -2 2m0 -12a2 2 0 0 1 2 2a2 2 0 0 1 2 -2a2 2 0 0 1 -2 -2a2 2 0 0 1 -2 2m-7 12a6 6 0 0 1 6 -6a6 6 0 0 1 -6 -6a6 6 0 0 1 -6 6a6 6 0 0 1 6 6"}],
]);

export const Square = /* @__PURE__ */ icon("square", [
  ["path",{"d":"M3 5a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14"}],
]);

export const Sun = /* @__PURE__ */ icon("sun", [
  ["path",{"d":"M8 12a4 4 0 1 0 8 0a4 4 0 1 0 -8 0"}],
  ["path",{"d":"M3 12h1m8 -9v1m8 8h1m-9 8v1m-6.4 -15.4l.7 .7m12.1 -.7l-.7 .7m0 11.4l.7 .7m-12.1 -.7l-.7 .7"}],
]);

export const Tags = /* @__PURE__ */ icon("tags", [
  ["path",{"d":"M3 8v4.172a2 2 0 0 0 .586 1.414l5.71 5.71a2.41 2.41 0 0 0 3.408 0l3.592 -3.592a2.41 2.41 0 0 0 0 -3.408l-5.71 -5.71a2 2 0 0 0 -1.414 -.586h-4.172a2 2 0 0 0 -2 2"}],
  ["path",{"d":"M18 19l1.592 -1.592a4.82 4.82 0 0 0 0 -6.816l-4.592 -4.592"}],
  ["path",{"d":"M7 10h-.01"}],
]);

/** A local agent: a terminal in a box. One glyph for every agent; no third-party logos. */
export const AgentTerminal = /* @__PURE__ */ icon("terminal-2", [
  ["path",{"d":"M8 9l3 3l-3 3"}],
  ["path",{"d":"M13 15l3 0"}],
  ["path",{"d":"M3 6a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2z"}],
]);

export const Trash2 = /* @__PURE__ */ icon("trash", [
  ["path",{"d":"M4 7l16 0"}],
  ["path",{"d":"M10 11l0 6"}],
  ["path",{"d":"M14 11l0 6"}],
  ["path",{"d":"M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12"}],
  ["path",{"d":"M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3"}],
]);

export const TriangleAlert = AlertTriangle;

export const Type = /* @__PURE__ */ icon("typography", [
  ["path",{"d":"M4 20l3 0"}],
  ["path",{"d":"M14 20l7 0"}],
  ["path",{"d":"M6.9 15l6.9 0"}],
  ["path",{"d":"M10.2 6.3l5.8 13.7"}],
  ["path",{"d":"M5 20l6 -16l2 0l7 16"}],
]);

export const Undo2 = /* @__PURE__ */ icon("arrow-back-up", [
  ["path",{"d":"M9 14l-4 -4l4 -4"}],
  ["path",{"d":"M5 10h11a4 4 0 1 1 0 8h-1"}],
]);

export const Unlink = /* @__PURE__ */ icon("unlink", [
  ["path",{"d":"M17 22v-2"}],
  ["path",{"d":"M11 6l.463 -.536a5 5 0 0 1 7.071 7.072l-.534 .464"}],
  ["path",{"d":"M13 18l-.397 .534a5.068 5.068 0 0 1 -7.127 0a4.972 4.972 0 0 1 0 -7.071l.524 -.463"}],
  ["path",{"d":"M20 17h2"}],
  ["path",{"d":"M2 7h2"}],
  ["path",{"d":"M7 2v2"}],
]);

export const Unlock = /* @__PURE__ */ icon("lock-open", [
  ["path",{"d":"M5 13a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v6a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2l0 -6"}],
  ["path",{"d":"M11 16a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"}],
  ["path",{"d":"M8 11v-5a4 4 0 0 1 8 0"}],
]);

export const Volume2 = /* @__PURE__ */ icon("volume", [
  ["path",{"d":"M15 8a5 5 0 0 1 0 8"}],
  ["path",{"d":"M17.7 5a9 9 0 0 1 0 14"}],
  ["path",{"d":"M6 15h-2a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1h2l3.5 -4.5a.8 .8 0 0 1 1.5 .5v14a.8 .8 0 0 1 -1.5 .5l-3.5 -4.5"}],
]);

export const Magnet = /* @__PURE__ */ icon("magnet", [
  ["path",{"d":"M4 13v-8a2 2 0 0 1 2 -2h1a2 2 0 0 1 2 2v8a2 2 0 0 0 6 0v-8a2 2 0 0 1 2 -2h1a2 2 0 0 1 2 2v8a8 8 0 0 1 -16 0"}],
  ["path",{"d":"M4 8l5 0"}],
  ["path",{"d":"M15 8l4 0"}],
]);
export const Route = /* @__PURE__ */ icon("route", [
  ["path",{"d":"M3 19a2 2 0 1 0 4 0a2 2 0 0 0 -4 0"}],
  ["path",{"d":"M19 7a2 2 0 1 0 0 -4a2 2 0 0 0 0 4z"}],
  ["path",{"d":"M11 19h5.5a3.5 3.5 0 0 0 0 -7h-8a3.5 3.5 0 0 1 0 -7h4.5"}],
]);
export const Wand2 = /* @__PURE__ */ icon("wand", [
  ["path",{"d":"M6 21l15 -15l-3 -3l-15 15l3 3"}],
  ["path",{"d":"M15 6l3 3"}],
  ["path",{"d":"M9 3a2 2 0 0 0 2 2a2 2 0 0 0 -2 2a2 2 0 0 0 -2 -2a2 2 0 0 0 2 -2"}],
  ["path",{"d":"M19 13a2 2 0 0 0 2 2a2 2 0 0 0 -2 2a2 2 0 0 0 -2 -2a2 2 0 0 0 2 -2"}],
]);

export const WifiOff = /* @__PURE__ */ icon("wifi-off", [
  ["path",{"d":"M12 18l.01 0"}],
  ["path",{"d":"M9.172 15.172a4 4 0 0 1 5.656 0"}],
  ["path",{"d":"M6.343 12.343a7.963 7.963 0 0 1 3.864 -2.14m4.163 .155a7.965 7.965 0 0 1 3.287 2"}],
  ["path",{"d":"M3.515 9.515a12 12 0 0 1 3.544 -2.455m3.101 -.92a12 12 0 0 1 10.325 3.374"}],
  ["path",{"d":"M3 3l18 18"}],
]);

export const Workflow = /* @__PURE__ */ icon("sitemap", [
  ["path",{"d":"M3 17a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v2a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2l0 -2"}],
  ["path",{"d":"M15 17a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v2a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2l0 -2"}],
  ["path",{"d":"M9 5a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v2a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2l0 -2"}],
  ["path",{"d":"M6 15v-1a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v1"}],
  ["path",{"d":"M12 9l0 3"}],
]);

export const X = /* @__PURE__ */ icon("x", [
  ["path",{"d":"M18 6l-12 12"}],
  ["path",{"d":"M6 6l12 12"}],
]);
