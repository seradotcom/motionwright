import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import CompositionStudy from "./CompositionStudy";
import type { CanvasNode } from "./types";

/** The browser's modal focus boundary is used without changing document authority. */
export default function ExpandedStudy({nodes,width,height,time,duration,background,ink,textOverrides,description,onSeek,onClose}: {
  nodes:CanvasNode[];width:number;height:number;time:number;duration:number;background:string;ink?:string|null; textOverrides?:Readonly<Record<string,string>>;
  description?:string;onSeek:(time:number)=>void;onClose:()=>void;
}) {
  return <ExpandedStudyDialog heading={"Composition study · " + width + " × " + height}
    description={description ?? "Editorial parameters · system font fallback may differ from native render"}
    onClose={onClose}
    footer={<><span className="mono">{time.toFixed(3)} s</span><input type="range" aria-label="Expanded study playhead" min={0} max={duration} step={1/30} value={time} onChange={event=>onSeek(Number(event.target.value))}/><span>Shared project playhead · Escape to close</span></>}>
    <CompositionStudy nodes={nodes} width={width} height={height} time={time} background={background} ink={ink} textOverrides={textOverrides} label="Expanded editorial composition study"/>
  </ExpandedStudyDialog>;
}

export function ExpandedStudyDialog({ heading, description, onClose, children, footer }: {
  heading: string; description: string; onClose: () => void; children: ReactNode; footer?: ReactNode;
}) {
  const titleId = useId();
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const element=dialog.current;
    if (!element) return;
    const previous=document.activeElement;
    element.showModal();
    return()=>{
      if(element.open)element.close();
      if(previous instanceof HTMLElement && previous.isConnected)previous.focus();
    };
  },[]);
  return <dialog className="production-expanded-study" ref={dialog} aria-labelledby={titleId} onCancel={event=>{event.preventDefault();onClose();}}>
    <header><div><h2 id={titleId}>{heading}</h2><p>{description}</p></div>
      <button className="secondary-button" autoFocus onClick={onClose} aria-label="Close expanded study"><X size={16}/> Close</button></header>
    <div className="production-expanded-mat">{children}</div>
    {footer && <footer>{footer}</footer>}
  </dialog>;
}
