import { PanelBottom, PanelLeft, PanelRight } from "lucide-react";

const panels = {
  left: { Icon: PanelLeft, x: 4, y: 4, width: 5, height: 16 },
  right: { Icon: PanelRight, x: 15, y: 4, width: 5, height: 16 },
  bottom: { Icon: PanelBottom, x: 4, y: 15, width: 16, height: 5 },
};

export function PanelDisclosureIcon({ edge, open }: { edge: keyof typeof panels; open: boolean }) {
  const { Icon, x, y, width, height } = panels[edge];
  return <Icon className="panel-disclosure-icon" size={16} strokeWidth={1.7} aria-hidden="true"
    data-edge={edge} data-open={open}>
    <rect className="panel-disclosure-fill" x={x} y={y} width={width} height={height}
      fill="currentColor" stroke="none" rx={1} />
  </Icon>;
}