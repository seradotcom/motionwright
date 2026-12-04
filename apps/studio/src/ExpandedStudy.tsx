import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from "react";
import { X } from "./studioIcons";
import CompositionStudy from "./CompositionStudy";
import type { CanvasNode } from "./types";

/** The browser's modal focus boundary is used without changing document authority. */
export default function ExpandedStudy({nodes,width,height,time,duration,background,ink,textOverrides,description,onSeek,onClose}: {
  nodes:CanvasNode[];width:number;height:number;time:number;duration:number;background:string;ink?:string|null; textOverrides?:Readonly<Record<string,string>>;
  description?:string;onSeek:(time:number)=>void;onClose:()=>void;
}) {
  return <ExpandedStudyDialog heading="Composition study"
    description={description ?? `${width} × ${height} editorial preview`}
    aspectRatio={width / height} onClose={onClose}
    footer={<label className="production-study-clock">
      <span>Scene time</span>
      <output>{time.toFixed(3)} s</output>
      <input type="range" aria-label="Expanded study playhead" aria-valuetext={time.toFixed(3) + " seconds"}
        min={0} max={duration} step={1 / 30} value={time} onChange={event => onSeek(event.target.valueAsNumber)}/>
    </label>}>
    <CompositionStudy nodes={nodes} width={width} height={height} time={time} background={background} ink={ink} textOverrides={textOverrides} label="Expanded editorial composition study"/>
  </ExpandedStudyDialog>;
}

export function ExpandedStudyDialog({ heading, description, aspectRatio, onClose, children, footer }: {
  heading: string; description: string; aspectRatio?: number; onClose: () => void; children: ReactNode; footer?: ReactNode;
}) {
  const titleId = useId();
  const descriptionId = useId();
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
  return <dialog className="production-expanded-study" ref={dialog} aria-labelledby={titleId}
    data-sized-study={aspectRatio ? "" : undefined}
    style={aspectRatio ? { "--study-aspect": aspectRatio } as CSSProperties : undefined}
    aria-describedby={descriptionId} onCancel={event => { event.preventDefault(); onClose(); }}>
    <header>
      <div><h2 id={titleId}>{heading}</h2><p id={descriptionId}>{description}</p></div>
      <button type="button" className="icon-button" autoFocus onClick={onClose} aria-label="Close expanded study">
        <X size={18} aria-hidden="true"/>
      </button>
    </header>
    <div className="production-expanded-mat">{children}</div>
    {footer && <footer>{footer}</footer>}
  </dialog>;
}
