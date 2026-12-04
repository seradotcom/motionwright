import {useCallback,useEffect,useRef,useState,type Ref} from "react";
import {CircleDashed,Image as ImageIcon,Play,TriangleAlert,X} from "./studioIcons";
import type {Asset,Project} from "./types";
import {assetPreviewSupported,closeAssetPreview,openAssetPreview,type AssetPreviewDescriptor} from "./assetPreview";
import "./original-asset-preview.css";

export default function OriginalAssetPreviewButton({project,asset,displayName=asset.name,disabled,showLabel=false,launcherRef,onInspectDependency}:{
  project:Project;asset:Asset;displayName?:string;disabled:boolean;showLabel?:boolean;
  launcherRef?:Ref<HTMLButtonElement>;onInspectDependency?:()=>void;
}){
  const [open,setOpen]=useState(false);
  if(!assetPreviewSupported(asset))return null;
  return <>
    <button type="button" ref={launcherRef} className={showLabel ? "button button-primary media-preview-launcher" : "plain-icon"}
      aria-haspopup="dialog" aria-label={"Preview original "+displayName}
      data-studio-tooltip={"Preview original "+displayName} disabled={disabled} onClick={()=>setOpen(true)}>
      {asset.media_type.startsWith("image/")?<ImageIcon size={15} aria-hidden="true"/>:<Play size={15} aria-hidden="true"/>}
      {showLabel && "Preview original"}
    </button>
    {open&&<OriginalAssetPreview project={project} asset={asset} displayName={displayName} onClose={()=>setOpen(false)} onInspectDependency={onInspectDependency}/>}
  </>;
}
function OriginalAssetPreview({project,asset,displayName,onClose,onInspectDependency}:{
  project:Project;asset:Asset;displayName:string;onClose:()=>void;onInspectDependency?:()=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null),heading=useRef<HTMLHeadingElement>(null);
  const retryButton=useRef<HTMLButtonElement>(null);
  const media=useRef<HTMLMediaElement|null>(null);
  const attachMedia=useCallback((node:HTMLMediaElement|null)=>{media.current=node;},[]);
  const [attempt,setAttempt]=useState(0),[descriptor,setDescriptor]=useState<AssetPreviewDescriptor|null>(null);
  const [error,setError]=useState<string|null>(null),[ready,setReady]=useState(false),[duration,setDuration]=useState<number|null>(null);
  const [dimensions,setDimensions]=useState<{width:number;height:number}|null>(null);
  useEffect(()=>{
    const previous=document.activeElement;
    const element=dialog.current;
    if(element&&!element.open)element.showModal();
    heading.current?.focus();
    return()=>{element?.close();if(previous instanceof HTMLElement&&previous.isConnected)previous.focus();};
  },[]);
  useEffect(()=>{
    let current=true,owned:AssetPreviewDescriptor|null=null;
    setDescriptor(null);setError(null);setReady(false);setDuration(null);setDimensions(null);
    void openAssetPreview(project,asset).then(value=>{
      if(!current){void closeAssetPreview(value.stream_token).catch(()=>undefined);return;}
      owned=value;setDescriptor(value);
    },reason=>{
      if(current)setError(reason instanceof Error&&reason.message.trim()?reason.message:"Original media is unavailable.");
    });
    return()=>{
      current=false;
      if(owned)void closeAssetPreview(owned.stream_token).catch(()=>undefined);
    };
  },[project.id,project.generation,project.revision,asset.id,asset.content_sha256,attempt]);
  useEffect(()=>{
    const element=media.current,url=descriptor?.url;
    if(!element||!url)return;
    // Own setup and teardown together. React can replay ref attachment without
    // rewriting an unchanged JSX src attribute; a ref cleanup must not erase it.
    element.setAttribute("src",url);element.load();
    return()=>{element.pause();element.removeAttribute("src");element.load();};
  },[descriptor?.url]);
  const loaded=()=>{
    const value=media.current?.duration;
    if(value!==undefined&&Number.isFinite(value)&&value>0)setDuration(value);
  };
  const failed=()=>{
    setReady(false);
    setError("Check that the saved file is intact and that Studio can play its format.");
  };
  const checking=!error&&!ready;
  const retrying=attempt>0&&checking;
  const markReady=()=>{
    if(document.activeElement===retryButton.current)heading.current?.focus({preventScroll:true});
    setReady(true);
  };
  return <dialog className="original-asset-preview" ref={dialog} aria-labelledby="original-asset-preview-title"
    onCancel={event=>{event.preventDefault();onClose();}}>
    <header>
      <div>
        <h2 id="original-asset-preview-title" ref={heading} tabIndex={-1}>Original imported media</h2>
        <p data-studio-tooltip={displayName}>{displayName}</p>
      </div>
      <button type="button" className="icon-button" aria-label="Close preview" data-studio-tooltip="Close preview" onClick={onClose}>
        <X size={18} aria-hidden="true"/>
      </button>
    </header>
    <div className="original-asset-body">
      {descriptor&&<div className="original-asset-media" hidden={Boolean(error)}>
        {descriptor.media_type==="image/png"||descriptor.media_type==="image/jpeg"?
          <img key={descriptor.stream_token} src={descriptor.url} alt={"Original image "+displayName}
            onLoad={event=>{const image=event.currentTarget;setDimensions({width:image.naturalWidth,height:image.naturalHeight});markReady();}}
            onError={failed}/>:
          descriptor.media_type==="video/mp4"?
          <video ref={attachMedia} aria-label={"Original video "+displayName} controls playsInline preload="metadata"
            onLoadedMetadata={loaded} onCanPlay={markReady} onError={failed}/>:
          <audio ref={attachMedia} aria-label={"Original audio "+displayName} controls preload="metadata"
            onLoadedMetadata={loaded} onCanPlay={markReady} onError={failed}/>}
      </div>}
      <div className="original-asset-recovery" data-retrying={retrying||undefined}>
        <p className={checking ? "original-asset-status" : "sr-only"} role="status">
          {checking ? <><CircleDashed size={16} aria-hidden="true"/> Checking the saved original…</>
            : error ? "" : "Original media ready."}
        </p>
        {(error||retrying)&&<div className="original-asset-error">
          {error&&<div role="alert">
            <TriangleAlert size={16} aria-hidden="true"/>
            <div><strong>Preview unavailable</strong><p>{error}</p></div>
          </div>}
          <div className="original-asset-error-actions">
            <button type="button" className="button" ref={retryButton} aria-busy={retrying} aria-disabled={retrying}
              onClick={()=>{
                if(!error)return;
                setDescriptor(null);
                setError(null);
                setAttempt(value=>value+1);
              }}>Reopen original media</button>
            {error&&onInspectDependency&&<button type="button" className="button" onClick={onInspectDependency}>Inspect saved dependency</button>}
          </div>
        </div>}
      </div>
      {descriptor&&<div className="original-asset-details">
        <div>
          {ready&&!error&&dimensions&&<span>{dimensions.width} × {dimensions.height} pixels</span>}
          {ready&&!error&&duration!==null&&<span>{duration.toFixed(2)} seconds</span>}
        </div>
        <details>
          <summary>Source details</summary>
          <dl>
            <dt>Revision</dt><dd>r{descriptor.revision}</dd>
            <dt>Size</dt><dd>{(descriptor.size_bytes/1024/1024).toFixed(2)} MiB</dd>
            <dt>SHA-256</dt><dd className="original-asset-digest">{descriptor.sha256}</dd>
          </dl>
        </details>
      </div>}
    </div>
  </dialog>;
}
