import {describe,expect,it} from "vitest";
import {assetPreviewSupported,parseAssetPreview,verifyAssetPlaybackBytes} from "./assetPreview";
import {fixtureProject} from "./fixture";
import type {Asset} from "./types";
const asset:Asset={id:"00000000-0000-4000-8000-000000000051",name:"Original.mp4",media_type:"video/mp4",
  content_sha256:"ab".repeat(32),source_revision:"imported"};
const project={...fixtureProject,assets:[asset]};
const token="00000000-0000-4000-8000-000000000052";
const source=()=>({schema:"motionwright.original-asset-preview/1",project_id:project.id,generation:project.generation,
  revision:project.revision,asset_id:asset.id,stream_token:token,url:"http://motionwright-asset.localhost/"+token,
  sha256:asset.content_sha256,size_bytes:32*1024*1024,max_range_bytes:4*1024*1024,media_type:"video/mp4"});
describe("imported original media descriptor",()=>{
  it("binds source identity and both native local protocol forms",()=>{
    expect(parseAssetPreview(source(),project,asset).asset_id).toBe(asset.id);
    expect(parseAssetPreview({...source(),url:"motionwright-asset://localhost/"+token},project,asset).stream_token).toBe(token);
    const wav={...asset,media_type:"audio/x-wav"};
    expect(parseAssetPreview({...source(),media_type:"audio/wav"},{...project,assets:[wav]},wav).media_type).toBe("audio/wav");
  });
  it("refuses another project, generation, revision, asset, digest or declared media",()=>{
    for(const patch of [{project_id:"foreign"},{generation:"foreign"},{revision:project.revision+1},
      {asset_id:"foreign"},{sha256:"cd".repeat(32)},{media_type:"text/html"}])
      expect(()=>parseAssetPreview({...source(),...patch},project,asset)).toThrow();
    expect(()=>parseAssetPreview(source(),{...project,assets:[]},asset)).toThrow();
  });
  it("refuses paths, remote hosts and Native master/export authority",()=>{
    for(const url of ["file:///private.mp4","https://motionwright-asset.localhost/"+token,
      "http://motionwright-asset.localhost.evil/"+token,source().url+"?path=private",
      source().url+"#media","http://motionwright-asset.localhost:80/"+token,
      "motionwright-media://localhost/"+token])
      expect(()=>parseAssetPreview({...source(),url},project,asset)).toThrow();
    for(const field of ["path","export_token","effect_grant","receipt","verified_native"])
      expect(()=>parseAssetPreview({...source(),[field]:"caller"},project,asset)).toThrow();
  });
  it("binds bounded static PNG and JPEG sources without executable image formats",()=>{
    for(const media_type of ["image/png","image/jpeg"]){
      const image={...asset,media_type};
      const saved={...project,assets:[image]};
      const descriptor={...source(),media_type,size_bytes:16*1024*1024};
      expect(assetPreviewSupported(image)).toBe(true);
      expect(parseAssetPreview(descriptor,saved,image).media_type).toBe(media_type);
      expect(()=>parseAssetPreview({...descriptor,size_bytes:16*1024*1024+1},saved,image)).toThrow();
      expect(()=>parseAssetPreview({...descriptor,media_type:"video/mp4"},saved,image)).toThrow();
    }
    for(const media_type of ["image/svg+xml","image/gif","text/html"])
      expect(assetPreviewSupported({...asset,media_type})).toBe(false);
  });
  it("binds WebKit playback Blob bytes to the same descriptor and rejects substitutions",async()=>{
    const bytes=Uint8Array.from({length:16},(_,index)=>index);
    const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),byte=>byte.toString(16).padStart(2,"0")).join("");
    const original={...asset,content_sha256:sha};
    const saved={...project,assets:[original]};
    const wire={...source(),url:"motionwright-asset://localhost/"+token,sha256:sha,
      size_bytes:bytes.length,playback_transport:"verified_blob"};
    const descriptor=parseAssetPreview(wire,saved,original);
    const verified=await verifyAssetPlaybackBytes(bytes.buffer,descriptor);
    expect(verified.type).toBe("video/mp4");
    expect(new Uint8Array(await verified.arrayBuffer())).toEqual(bytes);
    await expect(verifyAssetPlaybackBytes(new Uint8Array(bytes.length).buffer,descriptor)).rejects.toThrow(/digest/i);
    await expect(verifyAssetPlaybackBytes(new ArrayBuffer(bytes.length-1),descriptor)).rejects.toThrow(/byte count/i);
    expect(()=>parseAssetPreview({...wire,url:source().url},saved,original)).toThrow();
    expect(()=>parseAssetPreview({...wire,size_bytes:16*1024*1024+1},saved,original)).toThrow();
    expect(()=>parseAssetPreview({...wire,playback_transport:"file"},saved,original)).toThrow();
  });
  it("admits the local native player only for large audio and video",()=>{
    const wire={...source(),url:"motionwright-asset://localhost/"+token,playback_transport:"native_window"};
    expect(parseAssetPreview(wire,project,asset).playback_transport).toBe("native_window");
    expect(()=>parseAssetPreview({...wire,size_bytes:16*1024*1024},project,asset)).toThrow();
    expect(()=>parseAssetPreview({...wire,url:source().url},project,asset)).toThrow();
    const wav={...asset,media_type:"audio/wav"};
    expect(parseAssetPreview({...wire,media_type:"audio/wav"},{...project,assets:[wav]},wav).playback_transport).toBe("native_window");
    const image={...asset,media_type:"image/png"};
    expect(()=>parseAssetPreview({...wire,media_type:"image/png",size_bytes:16*1024*1024},{...project,assets:[image]},image)).toThrow();
  });
  it("preserves byte, range and supported-type bounds",()=>{
    for(const patch of [{size_bytes:0},{size_bytes:2**30+1},{size_bytes:12.5},
      {max_range_bytes:2**30},{stream_token:"../private"},{stream_token:"00000000-0000-0000-0000-000000000000"}])
      expect(()=>parseAssetPreview({...source(),...patch},project,asset)).toThrow();
    expect(assetPreviewSupported({...asset,media_type:"image/svg+xml"})).toBe(false);
    expect(assetPreviewSupported({...asset,content_sha256:null})).toBe(false);
  });
});
