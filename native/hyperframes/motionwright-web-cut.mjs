/** Records web scenes as clips and joins clips and sounds into one video.
 *
 * Runs inside the Driver Host sandbox, without network and with only the
 * runtime and the output folder in reach. One call does one thing, a scene,
 * the whole cut or a few still pictures, and a finished one is kept.
 */
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {sha,requireValue,strict,regular,realpath,validateLock,nodeExecutable,actualNodeIdentity,WINDOWS_CHILD_PRELOAD} from './semwright-hyperframes-runner.mjs';

const REQUESTS={scene:'motionwright.web-scene-request/1',cut:'motionwright.web-cut-request/1',look:'motionwright.web-look-request/1'};
const MANIFESTS={scene:'motionwright-scene.json',cut:'motionwright-cut.json',look:'motionwright-look.json'};
const RECEIPTS={scene:'motionwright.web-clip-receipt/1',cut:'motionwright.web-video-receipt/1',look:'motionwright.web-look-receipt/1'};
export const RECEIPT='receipt.json';
/** Inside the output folder: what the application prepared and what this makes. */
const FOLDERS=[['web','sources'],['web','results']];
const PROGRESS='progress.json';
const LOG_TAIL=65536;
const WINDOWS=process.platform==='win32';
/** Finished stretches of a scene are kept, so stopping a long one never starts it over. */
const STRETCH_FRAMES=240;
/** How long a work folder counts as in use after its last sign of life. */
const IN_USE_MS=8000;
/** A path that stays inside its folder on every system. */
const inside=value=>typeof value==='string'&&value.length>0&&value.length<=1024&&!/[\\\x00-\x1f]/.test(value)
  &&value.split('/').every(part=>part!==''&&part!=='.'&&part!=='..');
const digest=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
const count=value=>Number.isSafeInteger(value)&&value>0;
const json=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');

/** Finished work is found by what it shows and by the engine that recorded it. */
export const place=(output,kind,fingerprint,lock)=>path.join(output,kind+'-'+fingerprint+'-'+lock.slice(0,16));

/** What a person can act on. Everything else is reported by its code. */
export class Refusal extends Error {
  constructor(code,detail='') {super(code);this.code=code;this.detail=String(detail).slice(0,600);}
}
const demand=(value,code,detail)=>{if(!value)throw new Refusal(code,detail);};

export function validateRequest(request) {
  demand(request!==null&&typeof request==='object'&&!Array.isArray(request),'request');
  const kind=Object.keys(REQUESTS).find(key=>REQUESTS[key]===request.schema);
  demand(kind&&Object.keys(request).sort().join()==='attempt_id,fingerprint,manifest_sha256,runtime_lock_sha256,schema'
    &&digest(request.fingerprint)&&digest(request.manifest_sha256)&&digest(request.runtime_lock_sha256)
    &&typeof request.attempt_id==='string'&&/^[a-z0-9-]{1,96}$/.test(request.attempt_id),'request');
  return kind;
}

async function fileDigest(file) {
  const hash=createHash('sha256');
  let bytes=0;
  for await(const chunk of createReadStream(file)) {hash.update(chunk);bytes+=chunk.length;}
  return {sha256:hash.digest('hex'),bytes};
}

async function names(root,dir='') {
  const found=[];
  for(const entry of await fs.readdir(path.join(root,dir),{withFileTypes:true})) {
    const name=dir?dir+'/'+entry.name:entry.name;
    if(entry.isDirectory())found.push(...await names(root,name));
    else {demand(entry.isFile(),'unexpected_entry',name);found.push(name);}
  }
  return found;
}

/** The same closure the shape renderer checks: every file, and no other. */
async function openRuntime(root,expected,executable) {
  const bytes=await regular(path.join(root,'runtime-lock.json'),8*1024*1024);
  demand(sha(bytes)===expected,'runtime_changed');
  const lock=strict(bytes),roles=validateLock(lock);
  const listed=new Set(lock.files.map(file=>file.path));
  for(const name of await names(root))demand(name==='runtime-lock.json'||listed.has(name),'runtime_changed',name);
  for(const file of lock.files) {
    const found=await fileDigest(path.join(root,file.path));
    demand(found.sha256===file.sha256&&found.bytes===file.bytes,'runtime_changed',file.path);
  }
  const node=await actualNodeIdentity(executable);
  demand(node.sha256===lock.node_sha256&&node.version===lock.node_version,'runtime_changed','node');
  return {node:executable,...Object.fromEntries([...roles].map(([role,file])=>[role,path.join(root,file.path)]))};
}

/** What the programs of this job may see. The owner's environment never reaches
 *  them. On Windows the CLI, and each Node it starts, also needs the fixed flags
 *  that let it work inside the sandbox. */
export function environments(roles,work,{windows=WINDOWS,owner=process.env}={}) {
  const temp=path.join(work,'t');
  const env={PATH:path.dirname(roles.ffmpeg),LANG:'C.UTF-8',LC_ALL:'C.UTF-8',CI:'true',NO_COLOR:'1',
    HYPERFRAMES_NO_TELEMETRY:'1',DO_NOT_TRACK:'1',HYPERFRAMES_BROWSER_PATH:roles.browser,HYPERFRAMES_FFMPEG_PATH:roles.ffmpeg,
    HYPERFRAMES_FFPROBE_PATH:roles.ffprobe,HYPERFRAMES_EXTRACT_CACHE_DIR:'disabled',
    HOME:owner.HOME??path.join(work,'home'),XDG_CACHE_HOME:path.join(work,'cache'),TMPDIR:temp};
  if(!windows)return {env,cli_env:env};
  for(const key of ['SystemRoot','USERPROFILE','APPDATA','LOCALAPPDATA'])if(owner[key])env[key]=owner[key];
  if(env.SystemRoot)env.PATH+=path.delimiter+path.join(env.SystemRoot,'System32');
  env.TEMP=temp;env.TMP=temp;
  return {env,cli_env:{...env,NODE_OPTIONS:['--preserve-symlinks','--preserve-symlinks-main',
    '--import=data:text/javascript;base64,'+Buffer.from(WINDOWS_CHILD_PRELOAD).toString('base64')].join(' ')}};
}

/** Windows refuses to move or delete what another program, such as a virus
 *  scanner, is still reading. That passes on its own. */
const REMOVE={recursive:true,force:true,maxRetries:5,retryDelay:200};
async function move(from,to) {
  for(let left=WINDOWS?10:0;;left--) {
    try {return await fs.rename(from,to);}
    catch(error) {if(left===0||!['EPERM','EACCES','EBUSY'].includes(error?.code))throw error;}
    await wait(200);
  }
}

/** Reads a prepared folder and copies it where only this job can touch it. */
async function openFolder(root,kind,request,destination) {
  const folder=path.join(root,kind+'-'+request.fingerprint);
  const bytes=await regular(path.join(folder,MANIFESTS[kind]),8*1024*1024);
  demand(sha(bytes)===request.manifest_sha256,'source_changed');
  const manifest=JSON.parse(bytes.toString('utf8'));
  demand(Array.isArray(manifest.files)&&manifest.files.length<=4096,'source_changed');
  for(const file of manifest.files) {
    demand(inside(file.path)&&digest(file.sha256)&&Number.isSafeInteger(file.bytes),'source_changed',file.path);
    const source=path.join(folder,file.path),copy=path.join(destination,file.path);
    const stat=await fs.lstat(source);
    demand(stat.isFile()&&stat.nlink===1,'source_changed',file.path);
    await fs.mkdir(path.dirname(copy),{recursive:true});
    await fs.copyFile(source,copy);
    const found=await fileDigest(copy);
    demand(found.sha256===file.sha256&&found.bytes===file.bytes,'source_changed',file.path);
  }
  return manifest;
}

/** Runs one program and returns the end of what it said. */
async function run(executable,argv,{env,cwd,line=()=>{},limit=LOG_TAIL}) {
  let out='',err='',pending='';
  const {code,signal}=await new Promise((resolve,reject)=>{
    // The Windows sandbox cannot open NUL, so there an empty pipe takes its place.
    const child=spawn(executable,argv,{env,cwd,stdio:[WINDOWS?'pipe':'ignore','pipe','pipe'],windowsHide:true});
    child.stdin?.on('error',()=>{}).end();
    child.stdout.setEncoding('utf8').on('data',chunk=>{
      out=(out+chunk).slice(-limit);
      const lines=(pending+chunk).split('\n');
      pending=lines.pop().slice(-LOG_TAIL);
      lines.forEach(line);
    });
    child.stderr.setEncoding('utf8').on('data',chunk=>{err=(err+chunk).slice(-LOG_TAIL);});
    child.once('error',reject);
    child.once('close',(code,signal)=>resolve({code,signal}));
  });
  return {ok:code===0&&signal===null,out,err};
}

export function captureArguments(cli,scene,output) {
  const argv=[cli,'render',scene.folder,'--composition','.','--format','mp4',
    '--fps',scene.fps_den===1?String(scene.fps_num):scene.fps_num+'/'+scene.fps_den,
    '--crf','10','--no-browser-gpu','--no-best-effort','--sdr','--video-frame-format','png','--resume','--keep-segments'];
  if(scene.density===2) {
    const shape=scene.width>scene.height?'landscape-4k':scene.width<scene.height?'portrait-4k':'square-4k';
    argv.push('--resolution',shape);
  }
  return [...argv,'--output',output];
}

export async function probe(tools,file) {
  const {ok,out,err}=await run(tools.ffprobe,['-v','error','-count_packets','-show_entries',
    'stream=codec_type,codec_name,pix_fmt,width,height,r_frame_rate,nb_read_packets,sample_rate,channels,duration:format=duration','-of','json',file],
    {env:tools.env,cwd:tools.work,limit:1024*1024});
  demand(ok,'video_unreadable',err);
  const value=JSON.parse(out),streams=value.streams??[];
  return {video:streams.filter(stream=>stream.codec_type==='video'),audio:streams.filter(stream=>stream.codec_type==='audio'),
    duration:Number(value.format?.duration)};
}

async function confirmPicture(tools,file,{width,height,frames,fps_num,fps_den}) {
  const found=await probe(tools,file);
  demand(found.video.length===1,'video_streams');
  const [video]=found.video,[num,den]=String(video.r_frame_rate).split('/').map(Number);
  demand(video.width===width&&video.height===height,'video_size',video.width+'x'+video.height);
  demand(num*fps_den===fps_num*den,'video_rate',video.r_frame_rate);
  demand(Number(video.nb_read_packets)===frames,'video_frames',video.nb_read_packets+' of '+frames);
  return found;
}

/** The lines that say what went wrong, after a browser that stopped by itself.
 *  Other lines of the browser and of the sandbox adapter only count when there is
 *  nothing better. */
export function complaints(text,most=Infinity) {
  const said=text.split('\n').map(line=>line.trim()).filter(line=>/error|failed|timed? ?out/i.test(line)&&!line.startsWith('@hf-progress'));
  const clear=said.filter(line=>!/^(\[\d+[:/]|hyperframes-(child|browser)=)/.test(line));
  const stopped=[...text.matchAll(/^hyperframes-browser=crashed; (.*)$/gm)].map(([,how])=>'The browser stopped: '+how);
  return [...stopped.slice(-1),...(clear.length?clear:said).slice(-most)];
}

async function scene(tools,manifest,progress) {
  const {work,env,cli_env}=tools;
  const expected={width:manifest.width*manifest.density,height:manifest.height*manifest.density,
    frames:manifest.frames,fps_num:manifest.fps_num,fps_den:manifest.fps_den};
  demand([expected.width,expected.height,expected.frames,expected.fps_num,expected.fps_den].every(count),'source_changed');
  const captured=path.join(work,'captured.mp4');
  const folder=path.join(work,'source');
  const {ok,out,err}=await run(tools.node,captureArguments(tools['hyperframes-cli'],{...manifest,folder},captured),
    {env:{...cli_env,HF_SEGMENTED_CAPTURE:'true',HF_SEGMENT_FRAMES:String(STRETCH_FRAMES)},cwd:folder,line:text=>{
      if(!text.startsWith('@hf-progress '))return;
      try {
        const step=JSON.parse(text.slice(13));
        if(step.code==='capture'&&count(step.done))progress(Math.min(step.done,manifest.frames),manifest.frames);
      } catch {/* A cut line only skips one update. */}
    }});
  if(!ok)throw new Refusal('scene_did_not_render',complaints(out+'\n'+err,4).join('\n')||err.slice(-600));
  const found=await confirmPicture(tools,captured,expected);
  const split=async(argv,name)=>{
    const {ok,err}=await run(tools.ffmpeg,['-v','error','-nostdin','-i',captured,...argv,path.join(tools.result,name)],{env,cwd:work});
    demand(ok,'clip_not_saved',err);
  };
  await split(['-map','0:v:0','-c','copy'],'picture.mp4');
  if(found.audio.length)await split(['-map','0:a:0','-c','copy'],'sound.m4a');
  return {width:expected.width,height:expected.height,frames:expected.frames,fps_num:expected.fps_num,fps_den:expected.fps_den,
    has_sound:found.audio.length>0};
}

/** The longer side of a still. Enough to read small text, light to send. */
const STILL_SIZE=1280;
const PROBLEM_LIMIT=12;

/** What the page itself said went wrong, in words its author can act on. */
export function pageProblems(report) {
  const found=(Array.isArray(report?.errors)?report.errors:[]).map(error=>{
    const text=String(error?.text??'').replace(/\s+/g,' ').trim().slice(0,400);
    return text&&count(error?.line)?text+' (line '+error.line+')':text;
  });
  return [...new Set(found.filter(Boolean))].slice(0,PROBLEM_LIMIT);
}

/** Opens a scene, listens to what it reports and takes its picture at a few moments. */
async function look(tools,manifest,progress) {
  const {work,env,cli_env}=tools,folder=path.join(work,'source'),moments=manifest.seconds;
  demand(manifest.schema==='motionwright.web-look/1'&&count(manifest.width)&&count(manifest.height)&&count(manifest.fps_num)&&count(manifest.fps_den)
    &&Array.isArray(moments)&&moments.length>0&&moments.length<=24&&moments.every(at=>Number.isFinite(at)&&at>=0),'source_changed');
  const call=(...argv)=>run(tools.node,[tools['hyperframes-cli'],...argv],{env:cli_env,cwd:folder,limit:4*1024*1024});
  const taken=path.join(work,'taken');
  const [checked,{ok,out,err}]=await Promise.all([call('validate',folder,'--json','--no-contrast'),
    call('snapshot',folder,'--at',moments.join(','),'--no-end','--keep','--no-browser-gpu','--describe','false','--output',taken)]);
  let report=null;
  // The report follows whatever else was printed.
  try {report=JSON.parse(checked.out.slice(checked.out.search(/^\{/m)));} catch {/* The pictures still tell most of it. */}
  if(!ok)throw new Refusal('scene_did_not_open',[...pageProblems(report),...complaints(out+'\n'+err,3)].join('\n'));
  let size=null;
  for(const [index,at] of moments.entries()) {
    const name='still-'+String(index+1).padStart(2,'0')+'.jpg',file=path.join(tools.result,name);
    const saved=await run(tools.ffmpeg,['-v','error','-nostdin','-i',path.join(taken,'at-'+at+'s.png'),
      '-vf',"scale='min("+STILL_SIZE+",iw)':'min("+STILL_SIZE+",ih)':force_original_aspect_ratio=decrease",'-frames:v','1','-q:v','3',file],{env,cwd:work});
    demand(saved.ok,'picture_not_saved',saved.err);
    size??=(await probe(tools,file)).video[0];
    progress(index+1,moments.length);
  }
  return {width:size.width,height:size.height,frames:moments.length,fps_num:manifest.fps_num,fps_den:manifest.fps_den,has_sound:false,
    problems:pageProblems(report)};
}

const seconds=value=>String(Number(Number(value).toFixed(6)));
const encoders={
  h264:['-c:v','libx264','-preset','medium','-crf','17','-pix_fmt','yuv420p'],
  vp9:['-c:v','libvpx-vp9','-b:v','0','-crf','24','-row-mt','1','-pix_fmt','yuv420p'],
  aac:['-c:a','aac','-b:a','256k'],
  opus:['-c:a','libopus','-b:a','192k'],
};

/** FFmpeg 7 replaced the option that reads a filter graph from a file. Development
 *  builds do not say which release they are, but all name their filter library. */
export function graphOption(version) {
  return Number(/^libavfilter\s+(\d+)\./m.exec(version)?.[1])<10?'-filter_complex_script':'-/filter_complex';
}

/** FFmpeg inputs and the filters that read them. */
class Graph {
  constructor() {this.inputs=[];this.steps=[];this.count=0;}
  input(...argv) {this.inputs.push(...argv);this.count+=1;return this.count-1;}
  step(text) {this.steps.push(text);}
}

/** Clips are read one after another, so a longer video does not need more memory. */
export function joinPicture(graph,plan,clips,list) {
  const {fps_num,fps_den}=plan,at=frame=>'('+frame+')*'+fps_den+'/('+fps_num+'*TB)';
  const same=clips[0].width===plan.width&&clips[0].height===plan.height;
  const size=(same?'':',scale='+plan.width+':'+plan.height+':flags=lanczos')+',setsar=1';
  graph.step('['+graph.input('-f','concat','-safe','0','-i',list)+':v]setpts='+at('N')+size+'[p0]');
  let picture='p0',start=0;
  clips.forEach((clip,index)=>{
    if(clip.dissolve_frames>0&&index>0) {
      // The last picture of the previous scene, held and faded over the new one.
      const before=clips[index-1];
      const held=graph.input('-ss',seconds(Math.max(0,before.frames-1.5)*fps_den/fps_num),'-threads','1','-i',before.picture);
      graph.step('['+held+':v]trim=end_frame=1,loop=loop='+(clip.dissolve_frames-1)+':size=1,setpts='+at('N+'+start)+size
        +',format=yuva420p,fade=t=out:start_frame=0:nb_frames='+(clip.dissolve_frames+1)+':alpha=1[h'+index+']');
      graph.step('['+picture+'][h'+index+']overlay=eof_action=pass:format=yuv420[p'+index+']');
      picture='p'+index;
    }
    start+=clip.frames;
  });
  // Counting frames, instead of comparing times, never repeats or drops one.
  graph.step('['+picture+']settb='+fps_den+'/'+fps_num+',setpts=N,format=yuv420p[picture]');
}

/** Mixes every sound at its place. Returns false when the video has none.
 *  `level` is 'measure' to listen to the mix, the measurement to set its level,
 *  or null to leave it as it is. */
export function joinSound(graph,plan,clips,files,level) {
  const rate=plan.audio_sample_rate_hz,frame=plan.fps_den/plan.fps_num,layers={voice:[],music:[],effect:[]};
  const layer=(role,source,{at,source_start,duration,gain_db,fade_in,fade_out})=>{
    const steps=['aresample='+rate,'aformat=sample_fmts=fltp:channel_layouts=stereo',
      'atrim=start='+seconds(source_start)+':duration='+seconds(duration),'asetpts=PTS-STARTPTS'];
    if(gain_db)steps.push('volume='+gain_db+'dB');
    if(fade_in>0)steps.push('afade=t=in:d='+seconds(fade_in));
    if(fade_out>0)steps.push('afade=t=out:st='+seconds(Math.max(0,duration-fade_out))+':d='+seconds(fade_out));
    if(at>0)steps.push('adelay=delays='+Math.round(at*rate)+'S:all=1');
    const label=role+'_'+layers[role].length;
    graph.step('['+source+':a]'+steps.join(',')+'['+label+']');
    layers[role].push(label);
  };
  for(const sound of plan.sounds) {
    const {path:file,duration}=files(sound);
    const left=duration-sound.source_start;
    if(left>0)layer(sound.role,graph.input('-i',file),{...sound,duration:Math.min(sound.duration??left,left)});
  }
  let offset=0;
  for(const clip of clips) {
    if(clip.sound)layer('effect',graph.input('-i',clip.sound),{at:offset*frame,source_start:0,duration:clip.frames*frame,gain_db:0,fade_in:0,fade_out:0});
    offset+=clip.frames;
  }
  const mix=labels=>labels.map(label=>'['+label+']').join('')+(labels.length>1?'amix=inputs='+labels.length+':normalize=0:duration=longest':'anull');
  const bus=role=>{if(layers[role].length===0)return null;graph.step(mix(layers[role])+'['+role+']');return role;};
  let voice=bus('voice'),music=bus('music');
  const effect=bus('effect');
  if(voice&&music&&plan.ducking) {
    const {threshold_db,attenuation_db,attack,release}=plan.ducking;
    // The ratio that lowers the music by the chosen amount under speech at -20 dBFS.
    const over=-20-threshold_db,ratio=attenuation_db>=over*0.95?20:1/(1-attenuation_db/over);
    graph.step('[voice]asplit=2[said][key]');
    graph.step('[key]apad[keyed]');
    graph.step('[music][keyed]sidechaincompress=threshold='+Math.pow(10,threshold_db/20).toFixed(6)+':ratio='+ratio.toFixed(4)
      +':attack='+Math.max(0.01,attack*1000).toFixed(3)+':release='+Math.max(0.01,release*1000).toFixed(3)+':makeup=1:knee=1:detection=rms[ducked]');
    voice='said';music='ducked';
  }
  const mixed=[voice,music,effect].filter(Boolean);
  if(mixed.length===0)return false;
  const peak=plan.target_true_peak_dbfs??-1,finish=['apad','atrim=duration='+seconds(plan.frames*frame)];
  if(level) {
    const target='loudnorm=I='+plan.target_lufs+':TP='+peak+':LRA=11:print_format=json';
    finish.push(level==='measure'?target:target+':measured_I='+level.input_i+':measured_TP='+level.input_tp+':measured_LRA='+level.input_lra
      +':measured_thresh='+level.input_thresh+':offset='+level.target_offset+':linear=true','aresample='+rate);
  }
  finish.push('alimiter=limit='+Math.pow(10,peak/20).toFixed(6)+':level=false');
  graph.step(mix(mixed)+','+finish.join(',')+'[sound]');
  return true;
}

async function readClip(tools,clip,plan) {
  const folder=place(tools.output,'scene',clip.fingerprint,tools.lock);
  const receipt=await finished(folder);
  demand(receipt,'clip_missing',clip.scene_id);
  demand(receipt.schema===RECEIPTS.scene&&receipt.fingerprint===clip.fingerprint&&receipt.frames===clip.frames
    &&receipt.fps_num*plan.fps_den===plan.fps_num*receipt.fps_den,'clip_differs',clip.scene_id);
  for(const file of receipt.files) {
    const found=await fileDigest(path.join(folder,file.path));
    demand(found.sha256===file.sha256,'clip_differs',clip.scene_id);
  }
  return {...clip,width:receipt.width,height:receipt.height,picture:path.join(folder,'picture.mp4'),
    sound:receipt.has_sound?path.join(folder,'sound.m4a'):null};
}

async function cut(tools,manifest,progress) {
  const {plan}=manifest,{work,env}=tools;
  demand(plan?.schema==='motionwright.web-cut/1'&&Array.isArray(plan.clips)&&plan.clips.length>0&&count(plan.frames)
    &&plan.clips.reduce((total,clip)=>total+clip.frames,0)===plan.frames&&encoders[plan.video_codec]&&encoders[plan.audio_codec],'source_changed');
  const clips=[];
  for(const clip of plan.clips)clips.push(await readClip(tools,clip,plan));
  demand(clips.every(clip=>clip.width===clips[0].width&&clip.height===clips[0].height),'clip_differs');
  const list=path.join(work,'clips.txt');
  await fs.writeFile(list,'ffconcat version 1.0\n'+clips.map(clip=>"file '"+clip.picture.replaceAll("'","'\\''")+"'\n").join(''));
  const known=new Map();
  for(const {sha256} of plan.sounds)if(!known.has(sha256)) {
    const file=path.join(work,'source','sounds',sha256),found=await probe(tools,file);
    demand(found.audio.length>0&&found.duration>0,'sound_unreadable');
    known.set(sha256,{path:file,duration:found.duration});
  }
  const files=sound=>known.get(sound.sha256);
  const read=graphOption((await run(tools.ffmpeg,['-version'],{env,cwd:work})).out);
  const ffmpeg=async(graph,tail,line)=>{
    const script=path.join(work,'graph.txt');
    await fs.writeFile(script,graph.steps.join(';\n'));
    return run(tools.ffmpeg,['-hide_banner','-nostdin','-nostats',...graph.inputs,read,script,...tail],{env,cwd:work,line});
  };
  let level=null;
  if(typeof plan.target_lufs==='number') {
    // Listen to the whole mix first, then set its level once and evenly.
    const graph=new Graph();
    if(joinSound(graph,plan,clips,files,'measure')) {
      const {ok,err}=await ffmpeg(graph,['-map','[sound]','-f','null','-']);
      const measured=/\{[^{}]*"input_i"[^{}]*\}/.exec(err);
      demand(ok&&measured,'sound_not_measured',err.slice(-600));
      const value=JSON.parse(measured[0]);
      if(Number.isFinite(Number(value.input_i)))level=value;   // Silence has no level to set.
    }
  }
  const graph=new Graph(),name='video.'+plan.container;
  joinPicture(graph,plan,clips,list);
  const sound=joinSound(graph,plan,clips,files,level);
  const {ok,err}=await ffmpeg(graph,['-progress','pipe:1','-map','[picture]',...(sound?['-map','[sound]']:[]),
    ...encoders[plan.video_codec],'-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709','-color_range','tv',
    '-r',plan.fps_num+'/'+plan.fps_den,'-frames:v',String(plan.frames),
    ...(sound?[...encoders[plan.audio_codec],'-ar',String(plan.audio_sample_rate_hz)]:[]),
    ...(plan.container==='mp4'?['-movflags','+faststart']:[]),path.join(tools.result,name)],text=>{
    const step=/^frame=\s*(\d+)/.exec(text);
    if(step)progress(Math.min(Number(step[1]),plan.frames),plan.frames);
  });
  demand(ok,'video_not_joined',err.slice(-600));
  const found=await confirmPicture(tools,path.join(tools.result,name),plan);
  demand(found.audio.length===(sound?1:0),'video_streams');
  return {width:plan.width,height:plan.height,frames:plan.frames,fps_num:plan.fps_num,fps_den:plan.fps_den,has_sound:sound};
}

async function finished(folder) {
  try {return JSON.parse((await regular(path.join(folder,RECEIPT),1024*1024)).toString('utf8'));} catch {return null;}
}

/** Lets one attempt at a time use the shared work folder. An attempt that was
 *  stopped leaves its mark behind, but no longer refreshes it. */
async function claim(work,attempt,done) {
  const mark=path.join(work,'in-use');
  const holder=async()=>{
    try {return Date.now()-(await fs.stat(mark)).mtimeMs<IN_USE_MS?await fs.readFile(mark,'utf8'):null;} catch {return null;}
  };
  await fs.mkdir(work,{recursive:true,mode:0o700});
  for(;;) {
    const current=await holder();
    if(current===attempt)break;
    if(current===null) {await fs.writeFile(mark,attempt);await wait(250);continue;}
    if(await done())return null;
    await wait(1000);
  }
  const timer=setInterval(()=>{fs.utimes(mark,new Date(),new Date()).catch(()=>{});},1000);
  return ()=>clearInterval(timer);
}

/** Does one request and returns its receipt. A finished one is returned as it is. */
export async function perform(kind,request,{runtime,project,output,node}) {
  const target=place(output,kind,request.fingerprint,request.runtime_lock_sha256);
  const done=await finished(target);
  if(done)return done;
  const attempt=path.join(output,'attempt-'+request.attempt_id),result=path.join(attempt,'result');
  // The next attempt at the same work continues here. The name is short because
  // the browser opens a socket below it, and Linux allows 107 bytes for its path.
  const work=path.join(output,'w'+request.fingerprint.slice(0,10)+request.runtime_lock_sha256.slice(0,6));
  await fs.mkdir(attempt,{mode:0o700});
  let written=Promise.resolve(),last=0;
  const report=(value,force)=>{
    if(!force&&Date.now()-last<500)return written;
    last=Date.now();
    written=written.then(async()=>{
      const draft=path.join(attempt,PROGRESS+'.part');
      await fs.writeFile(draft,json(value));
      await move(draft,path.join(attempt,PROGRESS));
    }).catch(()=>{});
    return written;
  };
  let release=()=>{};
  try {
    await report({state:'preparing',done:0,total:0},true);
    release=await claim(work,request.attempt_id,()=>finished(target));
    const other=await finished(target);
    if(other) {release?.();return other;}
    await fs.rm(path.join(work,'t'),REMOVE);
    for(const dir of [result,...['source','t','cache','home'].map(name=>path.join(work,name))])await fs.mkdir(dir,{recursive:true,mode:0o700});
    const manifest=await openFolder(project,kind,request,path.join(work,'source'));
    const roles=await openRuntime(runtime,request.runtime_lock_sha256,node);
    const tools={...roles,...environments(roles,work),output,lock:request.runtime_lock_sha256,result,work};
    const measured=await {scene,cut,look}[kind](tools,manifest,(done,total)=>{void report({state:'rendering',done,total});});
    const files=[];
    for(const name of (await names(result)).sort())files.push({path:name,...await fileDigest(path.join(result,name))});
    const receipt={schema:RECEIPTS[kind],fingerprint:request.fingerprint,manifest_sha256:request.manifest_sha256,
      runtime_lock_sha256:request.runtime_lock_sha256,...measured,files};
    await fs.writeFile(path.join(result,RECEIPT),json(receipt),{flag:'wx'});
    await report({state:'completed',done:measured.frames,total:measured.frames},true);
    try {await move(result,target);}
    catch(error) {if(!await finished(target))throw error;}   // Another attempt finished first.
    // Only this job's own copies and temporary files.
    release();
    await fs.rm(work,REMOVE).catch(()=>{});
    return receipt;
  } catch(error) {
    const code=error instanceof Refusal?error.code:/^[a-z_]{1,64}$/.test(error?.message??'')?error.message:'internal';
    await report({state:'failed',done:0,total:0,code,detail:error instanceof Refusal?error.detail:''},true);
    if(release) {release();await fs.rm(work,REMOVE).catch(()=>{});}
    throw error;
  }
}

export async function main() {
  try {
    // A Windows Host tool can neither read nor start its own file, so the Host also
    // hands over a sealed copy of the same Node.
    requireValue(process.argv.length===(WINDOWS?4:3),'arguments');
    const [runtime,shared,copy]=process.argv.slice(1),node=WINDOWS?copy:nodeExecutable(),[project,output]=FOLDERS.map(name=>path.join(shared,...name));
    for(const root of [runtime,project,output])requireValue(path.isAbsolute(root)&&await realpath(root)===root,'mount');
    requireValue(path.isAbsolute(node)&&(!WINDOWS||path.extname(node).toLowerCase()==='.exe'),'node');
    let text='';
    for await(const chunk of process.stdin.setEncoding('utf8')) {text+=chunk;requireValue(text.length<=65536,'request');}
    const request=JSON.parse(text),kind=validateRequest(request);
    const receipt=await perform(kind,request,{runtime,project,output,node});
    process.stdout.write(JSON.stringify({schema:'motionwright.web-cut-result/1',kind,fingerprint:receipt.fingerprint,frames:receipt.frames})+'\n');
  } catch(error) {
    process.stderr.write('web-cut: '+(error instanceof Refusal?error.code:'internal')+'\n');
    process.exitCode=1;
  }
}
