import { useLayoutEffect, useRef } from "react";
import { PanelBottomOpen, PanelLeft, PanelRight, PanelTop } from "./studioIcons";

type PanelEdge = "left" | "right" | "top" | "bottom";
const disclosureIcons = { left: PanelLeft, right: PanelRight, top: PanelTop, bottom: PanelBottomOpen };
const disclosureFills = { left: [5.4,8,2.6,8], right: [16,8,2.6,8], top: [8,5.4,8,2.6], bottom: [8,16,8,2.6] };
const lastMountedDisclosure = new Map<string, boolean>();

export function PanelDisclosureIcon({ edge, open, motionKey }: { edge: PanelEdge; open: boolean; motionKey?: string }) {
  const glyph = useRef<SVGSVGElement>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    if (!motionKey) return;
    const prior = lastMountedDisclosure.get(motionKey);
    lastMountedDisclosure.set(motionKey, open);
    const remounted = !mounted.current;
    mounted.current = true;
    if (!remounted || prior === undefined || prior === open || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const element = glyph.current;
    const divider = element?.querySelector("path:last-of-type");
    const fill = element?.querySelector(".panel-disclosure-fill");
    if (!divider || !fill) return;
    const shift = { left: "-2px,0", right: "2px,0", top: "0,-2px", bottom: "0,2px" }[edge];
    const scale = edge === "left" || edge === "right" ? " scale(1,.55)" : " scale(.55,1)";
    const closed = "translate(" + shift + ")" + scale;
    const duration = open ? 180 : 140;
    const easing = open ? "cubic-bezier(.18,.75,.3,1)" : "cubic-bezier(.4,0,.75,.55)";
    divider.animate([{ transform: open ? closed : scale.trim() }, { transform: open ? scale.trim() : closed }], { duration, easing });
    fill.animate([{ opacity: open ? 0 : .19 }, { opacity: open ? .19 : 0 }], { duration, easing });
  }, [edge, motionKey, open]);
  const [x, y, width, height] = disclosureFills[edge];
  const Icon = disclosureIcons[edge];
  return <span className="panel-disclosure-hit" aria-hidden="true"><Icon ref={glyph} className="panel-disclosure-icon" size={16} data-edge={edge} data-open={open}>
    <rect className="panel-disclosure-fill" x={x} y={y} width={width} height={height} fill="currentColor" stroke="none" rx={.75} />
  </Icon></span>;
}
