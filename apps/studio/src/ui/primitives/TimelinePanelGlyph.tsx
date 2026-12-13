import type { SVGProps } from "react";

/**
 * Show or hide the timeline: a window whose bottom band holds two clips.
 * The same glyph open and closed; aria-expanded and the label carry the state.
 */
export function TimelinePanelGlyph({ size = 18, ...props }: SVGProps<SVGSVGElement> & { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
    <path d="M4 6a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2z" />
    <path d="M4 14h16" />
    <path d="M7 17h4" />
    <path d="M13 17h4" />
  </svg>;
}
