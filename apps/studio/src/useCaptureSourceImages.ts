import {useEffect,useRef,useState} from "react";
import type {Project} from "./types";
import {registeredCapturePng} from "./api";
import {captureBoardNodeId} from "./captureBoard";
import {capturePngRequest,type CapturePngRequest} from "./captureSourcePreview";

export type CaptureSourceImages=Readonly<Record<string,{url:string;sha256:string}>>;
type PreviewState={key:string;images:CaptureSourceImages;originals:CaptureSourceImages;status:"loading"|"ready"|"unavailable";error:string|null};
const EMPTY:CaptureSourceImages=Object.freeze({});

function decodeOriginal(url:string,signal:AbortSignal):Promise<void>{
  return new Promise((resolve,reject)=>{
    const image=new Image();
    let settled=false;
    const finish=(error?:Error)=>{
      if(settled)return;
      settled=true;clearTimeout(timer);signal.removeEventListener("abort",cancel);
      image.onload=null;image.onerror=null;image.removeAttribute("src");
      if(error)reject(error);else resolve();
    };
    const cancel=()=>finish(new Error("Original capture read was superseded."));
    const timer=setTimeout(()=>finish(new Error("Original capture image decoding timed out.")),10_000);
    image.onload=()=>finish(image.naturalWidth===1440&&image.naturalHeight===940?undefined:
      new Error("Original capture decoded to an unexpected viewport."));
    image.onerror=()=>finish(new Error("The original PNG could not be decoded."));
    signal.addEventListener("abort",cancel,{once:true});
    if(signal.aborted)cancel();else image.src=url;
  });
}

export function useSceneCaptureSourceImages(project:Project,sceneId:string|null){
  const board=project.production_design?.capture_boards?.find(item=>item.scene_id===sceneId);
  return useCaptureSourceImages(project,board?.id??"",board?.entries.map(entry=>entry.capture_id)??[]);
}

/** Two bounded owner reads per changed source/stamp. Label, timing and aspect edits
 * reuse the same originals. A changed scope hides old images before effects run. */
export function useCaptureSourceImages(project:Project,boardId:string|null,captureIds:readonly string[]){
  const [retryVersion,setRetryVersion]=useState(0),[state,setState]=useState<PreviewState|null>(null);
  let binding:string|null=null,issue:string|null=null;
  const expectedSources=boardId===null?1:2;
  if(captureIds.length===expectedSources&&captureIds.every(Boolean)&&new Set(captureIds).size===expectedSources){
    try{
      binding=JSON.stringify({boardId,requests:captureIds.map(id=>capturePngRequest(project,id))});
    }catch(error){issue=error instanceof Error?error.message:"Registered source selection is unavailable.";}
  }
  const key=(binding??"unselected")+":"+retryVersion;
  const currentKey=useRef(key);currentKey.current=key;
  useEffect(()=>{
    if(!binding)return;
    const {boardId:selectedBoard,requests}=JSON.parse(binding) as {boardId:string|null;requests:CapturePngRequest[]};
    const controller=new AbortController(),urls=new Set<string>();
    const current=()=>!controller.signal.aborted&&currentKey.current===key;
    const release=()=>{for(const url of urls)URL.revokeObjectURL(url);urls.clear();};
    setState({key,images:EMPTY,originals:EMPTY,status:"loading",error:null});
    void (async()=>{
      try{
        const originals=await Promise.all(requests.map(request=>registeredCapturePng(request)));
        if(!current())return;
        const images:Record<string,{url:string;sha256:string}>={};
        const sourceImages:Record<string,{url:string;sha256:string}>={};
        await Promise.all(originals.map(async(bytes,index)=>{
          const request=requests[index];
          const nodeId=selectedBoard===null?null:await captureBoardNodeId(selectedBoard,"image-"+(index+1));
          if(!current())return;
          const url=URL.createObjectURL(new Blob([bytes],{type:"image/png"}));urls.add(url);
          await decodeOriginal(url,controller.signal);
          if(!current())return;
          const original={url,sha256:request.screenshot_sha256};
          sourceImages[request.capture_id]=original;
          if(nodeId)images[nodeId]=original;
        }));
        if(current())setState({key,images,originals:sourceImages,status:"ready",error:null});else release();
      }catch(error){
        // Abort every sibling decoder before releasing this attempt's URLs.
        const stillCurrent=current();controller.abort();release();
        if(stillCurrent)setState({key,images:EMPTY,originals:EMPTY,status:"unavailable",
          error:error instanceof Error?error.message:"Original capture preview is unavailable."});
      }
    })();
    return()=>{controller.abort();release();};
  },[binding,key]);
  const visible=binding&&state?.key===key?state:null;
  return {images:visible?.images??EMPTY,originals:visible?.originals??EMPTY,status:issue?"unavailable":binding?(visible?.status??"loading"):"unselected",
    error:issue??visible?.error??null,retry:()=>setRetryVersion(value=>value+1)};
}
