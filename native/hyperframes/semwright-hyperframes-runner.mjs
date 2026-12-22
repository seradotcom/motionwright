/** Native CLI adapter only. Driver Host owns supervision, isolation and jobs.
 * No downloader, Broker, capability registry, retries or arbitrary-code surface.
 */
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';

export const VERSION='0.8.181';
export const COMMIT='ae02e5aceff4742e5d72c20f0859eb3e6b449035';
export const NPM_METADATA_SHA256='d3f1dd614e50191bd08391108fb17e521aded5c9a9aa0f30947672f8667ea673';
export const NPM_INTEGRITY='sha512-rBShZnCVW5xLe+6VViIv+SEAjYQ1Z9z8mt5M+XTCHoRj/eGRg5Z/yyvVNsWZZeuipoba5yhNfodOnwn94n4PPw==';
const SOURCE_LIMIT=262144,MAX_LOG=4*1024*1024;
const WINDOWS=process.platform==='win32';
// Inside the Windows AppContainer the native realpath cannot ask the mount manager for the
// drive-letter form, and ancestors above the granted folders cannot even be lstat'ed. Windows
// therefore walks the path itself: every component it can inspect is resolved if it is a link
// or junction; a component the sandbox is denied (EPERM/EACCES) lies above the granted
// folders, which sandboxed code cannot change, and is kept as spelled.
async function windowsRealpath(value){
  let pending=path.resolve(String(value)).split(path.sep).filter(Boolean);let current=pending.shift()+path.sep;
  for(let hops=0;pending.length;){
    const next=path.join(current,pending.shift());let stat=null;
    try{stat=await fs.lstat(next);}catch(error){if(error?.code!=='EPERM'&&error?.code!=='EACCES')throw error;}
    if(stat?.isSymbolicLink()){requireValue(++hops<=32,'path_link_depth');const link=await fs.readlink(next);
      pending=[...path.resolve(current,link).split(path.sep).filter(Boolean),...pending];current=pending.shift()+path.sep;}
    else current=next;
  }
  return current;
}
export const realpath=WINDOWS?windowsRealpath:fs.realpath;
// The Windows AppContainer cannot open the NUL device, and libuv opens NUL for every
// 'ignore' stdio slot of a child. The native CLI is preloaded with this fixed module, which
// replaces those slots with pipes that are closed (stdin) or drained, and gives the pinned
// browser the switches it needs without the global named pipes the sandbox denies.
export const WINDOWS_CHILD_PRELOAD=`import childProcess from 'node:child_process';
import {createRequire,syncBuiltinESMExports} from 'node:module';
import {pathToFileURL} from 'node:url';
import {writeSync} from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import {Duplex,Readable,Writable} from 'node:stream';
// A nonzero exit leaves one fixed line: error classes, codes, short plain messages and
// function names only. Paths never leave, because no field that can hold one is printed.
const plain=/^[A-Za-z0-9 .,'_-]{1,80}$/,ident=/^[A-Za-z0-9_$.<>]{1,64}$/;
const describe=(e,depth=0)=>{if(e===null||typeof e!=='object'||depth>3)return typeof e;
  const parts=[ident.test(String(e.constructor?.name))?e.constructor.name:'Object'];
  if(typeof e.code==='string'&&ident.test(e.code))parts.push('code='+e.code);if(typeof e.syscall==='string'&&ident.test(e.syscall))parts.push('syscall='+e.syscall);
  if(plain.test(String(e.message)))parts.push('message='+e.message);
  const frames=String(e.stack??'').split('\\n').map(l=>/^\\s+at (?:async )?([A-Za-z0-9_$.<>]{1,64})(?: \\[as [A-Za-z0-9_$]{1,64}\\])? \\(/.exec(l)?.[1]).filter(Boolean).slice(0,6);
  if(frames.length)parts.push('frames='+frames.join('>'));
  return parts.join(' ')+(e.cause?' cause=['+describe(e.cause,depth+1)+']':'');};
let lastFailure=null;const note=(kind)=>(e)=>{lastFailure=kind+' '+describe(e);};
process.on('uncaughtExceptionMonitor',note('uncaught'));process.on('unhandledRejection',note('rejection'));
const exit=process.exit;process.exit=function(code){if(code&&!lastFailure)lastFailure='exit-call '+describe(new Error('exit'));return exit.call(this,code);};
process.on('exit',(code)=>{if(!code)return;try{writeSync(2,'hyperframes-child=failed; role='
  +(process.argv.length>2&&/render-setup/i.test(String(process.argv[1]))?'setup-worker':'cli')+'; exit='+code+'; '+(lastFailure??'no-failure-seen')+'\\n');}catch{}});
const browser=process.env.HYPERFRAMES_BROWSER_PATH;
// The Driver Host sandbox is the isolation boundary; Chromium's own sandbox needs process
// tokens the AppContainer cannot create.
// The CLI mixes sound with FFmpeg, so the browser never opens an audio device.
const browserArgs=['--no-sandbox','--disable-audio-output','--disable-gpu-compositing','--disable-crashpad-for-testing','--disable-crash-reporter',
  '--no-first-run','--disable-background-networking','--enable-logging=stderr','--log-level=2'];
// After a browser or page crash, the CLI's own retry loads pages without live audio contexts.
// The HyperFrames runtime then plays through media elements, which a render never does.
let browserCrashed=false;const withoutLiveAudio='delete globalThis.AudioContext;delete globalThis.webkitAudioContext;';
// Chromium reads only the last --enable-features switch, so the feature joins the existing list.
const withFeature=(args,feature)=>{const at=args.findLastIndex(a=>typeof a==='string'&&a.startsWith('--enable-features='));
  if(at<0)return [...args,'--enable-features='+feature];const copy=[...args];copy[at]+=','+feature;return copy;};
const options=(args)=>{const index=args.findIndex((v,i)=>i>0&&v!==null&&typeof v==='object'&&!Array.isArray(v));return index;};
const slots=(stdio)=>stdio==='ignore'?['ignore','ignore','ignore']:Array.isArray(stdio)?stdio:null;
function adapt(args,asynchronous){
  if(browser&&args[0]===browser&&Array.isArray(args[1]))args[1]=[...withFeature(args[1],'NetworkServiceInProcess2'),...browserArgs];
  const at=options(args);if(at<0)return null;const original=slots(args[at].stdio);
  if(!original||!original.includes('ignore'))return null;
  args[at]={...args[at],stdio:original.map(slot=>slot==='ignore'?'pipe':slot)};return asynchronous?original:null;
}
function settle(child,original){
  if(!original||!child?.stdio)return child;
  original.forEach((slot,index)=>{if(slot!=='ignore')return;const stream=child.stdio[index];if(!stream)return;
    if(index===0)stream.end();else stream.resume();stream.on('error',()=>{});});
  return child;
}
// The AppContainer has no network, so a loopback HTTP server cannot listen. Such a server
// gets a fixed in-process address instead. The pinned browser's requests to it are answered
// through the browser's own DevTools pipe, and this process's own requests through an
// in-memory socket (which Node uses only when no agent is given), so nothing opens a socket.
const inProcessLoopback=process.platform==='win32';
const loopbackServers=new Map();let loopbackPort=0;
const loopbackHost=(host)=>host==='127.0.0.1'||host==='localhost';
const NUL=Buffer.from([0]);
// The CLI's browser speaks DevTools over its own pipe, never a listening port.
if(inProcessLoopback&&typeof process.argv[1]==='string'){try{
  const core=await import(pathToFileURL(createRequire(process.argv[1]).resolve('puppeteer-core')).href);
  // The instance binds its own launch at construction, so that bound method is the one replaced.
  const puppeteer=core.default;if(puppeteer&&typeof puppeteer.launch==='function'){const launch=puppeteer.launch;
    puppeteer.launch=(options={})=>launch({...options,pipe:true});}}catch{}}
function socketPair(){const sides=[];const side=(other)=>new Duplex({read(){},
  write(chunk,encoding,done){other().push(chunk);done();},final(done){other().push(null);done();}});
  sides.push(side(()=>sides[1]),side(()=>sides[0]));return sides;}
const connectTo=(server)=>()=>{const [client,served]=socketPair();server.emit('connection',served);return client;};
const loopbackTarget=(url)=>{try{const u=new URL(url);if(u.protocol!=='http:'||!loopbackHost(u.hostname))return null;
  const server=loopbackServers.get(Number(u.port));return server?{server,path:u.pathname+u.search}:null;}catch{return null;}};
if(inProcessLoopback){const listen=net.Server.prototype.listen;
  net.Server.prototype.listen=function(...args){const first=args[0];
    const options=first!==null&&typeof first==='object'?first:{port:first,host:typeof args[1]==='string'?args[1]:undefined};
    if(!(this instanceof http.Server)||!loopbackHost(options.host))return listen.apply(this,args);
    const done=args.find(a=>typeof a==='function');if(done)this.once('listening',done);
    const port=50000+(++loopbackPort),address={address:'127.0.0.1',family:'IPv4',port};
    loopbackServers.set(port,this);this.address=()=>address;
    this.close=function(callback){loopbackServers.delete(port);this.address=()=>null;
      process.nextTick(()=>{this.emit('close');if(callback)callback();});return this;};
    process.nextTick(()=>this.emit('listening'));return this;};
  for(const name of ['request','get']){const original=http[name];
    http[name]=function(...args){const url=typeof args[0]==='string'||args[0] instanceof URL?String(args[0]):null;
      const options=url===null?args[0]:(args[1]!==null&&typeof args[1]==='object'?args[1]:{});
      const target=url?loopbackTarget(url):(options&&loopbackHost(options.hostname??options.host)
        ?loopbackTarget('http://127.0.0.1:'+Number(options.port)+'/'):null);
      if(target&&!options?.createConnection){const routed={...options,agent:undefined,createConnection:connectTo(target.server)};
        if(url===null)args[0]=routed;else if(args[1]!==null&&typeof args[1]==='object')args[1]=routed;else args.splice(1,0,routed);}
      return original.apply(this,args);};}}
function answerInProcess(server,request){return new Promise((resolve,reject)=>{
  const req=http.request({method:request.method,path:request.path,headers:{...request.headers,connection:'close'},
    createConnection:connectTo(server)},(res)=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('error',reject);
    res.on('end',()=>{const headers=[];for(const [name,value] of Object.entries(res.headers)){
        if(value===undefined||name==='connection'||name==='transfer-encoding')continue;
        for(const v of Array.isArray(value)?value:[value])headers.push({name,value:String(v)});}
      resolve({status:res.statusCode??500,headers,body:Buffer.concat(chunks)});});});
  req.on('error',reject);if(request.body)req.write(request.body);req.end();});}
function frames(onFrame){let pending=Buffer.alloc(0);return (chunk)=>{pending=Buffer.concat([pending,Buffer.from(chunk)]);
  for(let at=pending.indexOf(0);at>=0;at=pending.indexOf(0)){const frame=pending.subarray(0,at);pending=pending.subarray(at+1);onFrame(frame);}};}
// Only sessions this module enabled are answered here; the CLI's own interception sessions
// (such as its video frame transport) keep their requests.
function interposeDevtools(child){const toBrowser=child.stdio?.[3],fromBrowser=child.stdio?.[4];
  if(!inProcessLoopback||!toBrowser||!fromBrowser)return;let nextId=2000000000;const own=new Set(),sessions=new Set(),liveAudio=!browserCrashed;
  // Diagnostic lines carry only protocol method names, short lowercase reasons and numeric codes.
  let traced=0;const trace=(fields)=>{if(traced>=48)return;traced++;
    try{writeSync(2,'hyperframes-devtools='+fields.join('; ')+String.fromCharCode(10));}catch{}};
  child.on('exit',(code,signal)=>{const crashed=Number.isInteger(code)&&(code<0||code>255);if(crashed)browserCrashed=true;
    try{writeSync(2,'hyperframes-browser=exited; code='+(Number.isInteger(code)?'0x'+(code>>>0).toString(16):'none')
      +'; signal='+(/^SIG[A-Z]{1,8}$/.test(String(signal))?signal:'none')+'; live-audio='+(liveAudio?'on':'off')+String.fromCharCode(10));}catch{}});
  const word=(v)=>/^[A-Za-z_ -]{1,40}$/.test(String(v))?String(v):'other';
  const ownMethods=new Map();
  const send=(message)=>{const id=++nextId;own.add(id);ownMethods.set(id,message.method);toBrowser.write(Buffer.concat([Buffer.from(JSON.stringify({id,...message})),NUL]));};
  const patterns=[{urlPattern:'http://127.0.0.1:*',requestStage:'Request'},{urlPattern:'http://localhost:*',requestStage:'Request'}];
  const answer=async(event,sessionId)=>{const target=loopbackTarget(event.request.url);
    if(!target||target.path.startsWith('/__hyperframes_video_frames__/')){
      send({sessionId,method:'Fetch.continueRequest',params:{requestId:event.requestId}});return;}
    try{const response=await answerInProcess(target.server,{method:event.request.method,path:target.path,
        headers:event.request.headers??{},body:event.request.postData});
      trace(['served','status='+response.status,'bytes='+response.body.length]);
      send({sessionId,method:'Fetch.fulfillRequest',params:{requestId:event.requestId,responseCode:response.status,
        responseHeaders:response.headers,body:response.body.toString('base64')}});}
    catch{trace(['serve-failed']);send({sessionId,method:'Fetch.failRequest',params:{requestId:event.requestId,errorReason:'Failed'}});}};
  const toPuppeteer=new Readable({read(){}});
  fromBrowser.on('data',frames((frame)=>{let message=null;try{message=JSON.parse(frame.toString('utf8'));}catch{}
    if(message&&own.has(message.id)){own.delete(message.id);const method=ownMethods.get(message.id);ownMethods.delete(message.id);
      if(message.error)trace(['own-error',word(method),'code='+(Number.isInteger(message.error.code)?message.error.code:'unknown')]);return;}
    if(message&&Number.isInteger(message.id)&&message.error)trace(['reply-error','code='+(Number.isInteger(message.error.code)?message.error.code:'unknown')]);
    if(message?.method==='Inspector.detached')trace(['inspector-detached','reason='+word(message.params?.reason)]);
    if(message?.method==='Page.frameDetached')trace(['frame-detached','reason='+word(message.params?.reason)]);
    if(message?.method==='Target.detachedFromTarget')trace(['target-detached']);
    if(message?.method==='Target.targetDestroyed')trace(['target-destroyed']);
    if(message?.method==='Target.attachedToTarget')trace(['target-attached','type='+word(message.params?.targetInfo?.type)]);
    if(message?.method==='Page.frameNavigated'&&!message.params?.frame?.parentId)trace(['main-frame-navigated',
      'scheme='+word(String(message.params?.frame?.url??'').split(':')[0])]);
    if(message?.method==='Fetch.requestPaused'&&sessions.has(message.sessionId))trace(['paused','type='+word(message.params?.resourceType)]);
    if(message?.method==='Fetch.requestPaused'&&sessions.has(message.sessionId)){void answer(message.params,message.sessionId);return;}
    if(message?.method==='Target.attachedToTarget'&&['page','iframe'].includes(message.params?.targetInfo?.type)){
      sessions.add(message.params.sessionId);
      if(!liveAudio)send({sessionId:message.params.sessionId,method:'Page.addScriptToEvaluateOnNewDocument',params:{source:withoutLiveAudio}});
      send({sessionId:message.params.sessionId,method:'Fetch.enable',params:{patterns}});}
    if(message?.method==='Target.detachedFromTarget')sessions.delete(message.params?.sessionId);
    if(message?.method==='Target.targetCrashed'||message?.method==='Inspector.targetCrashed'){const p=message.params??{};browserCrashed=true;
      try{writeSync(2,'hyperframes-browser=crashed; status='+(/^[a-z]{1,32}$/.test(String(p.status))?p.status:'unknown')
        +'; code='+(Number.isInteger(p.errorCode)?p.errorCode:'unknown')+String.fromCharCode(10));}catch{}}
    toPuppeteer.push(Buffer.concat([frame,NUL]));}));
  fromBrowser.on('end',()=>{trace(['pipe-ended']);toPuppeteer.push(null);});fromBrowser.on('error',(e)=>toPuppeteer.destroy(e));
  const forward=frames((frame)=>toBrowser.write(Buffer.concat([frame,NUL])));
  const toBrowserProxy=new Writable({write(chunk,encoding,done){forward(chunk);done();},final(done){toBrowser.end();done();}});
  toBrowser.on('error',(e)=>toBrowserProxy.destroy(e));child.stdio[3]=toBrowserProxy;child.stdio[4]=toPuppeteer;
  // The browser logs only errors (--log-level=2); the first 16 KiB reach the CLI's stderr.
  let logged=0;child.stderr?.on('data',(chunk)=>{if(logged>=16384)return;const part=Buffer.from(chunk).subarray(0,16384-logged);
    logged+=part.length;try{writeSync(2,part);}catch{}});}
for(const name of ['spawn','execFile']){const original=childProcess[name];
  childProcess[name]=function(...args){const launchesBrowser=Boolean(browser)&&args[0]===browser;const slotsBefore=adapt(args,true);
    const child=settle(original.apply(this,args),slotsBefore);if(launchesBrowser)interposeDevtools(child);return child;};}
for(const name of ['spawnSync','execFileSync']){const original=childProcess[name];
  childProcess[name]=function(...args){adapt(args,false);return original.apply(this,args);};}
syncBuiltinESMExports();
`;
export const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export function requireValue(value,code){if(!value)throw new Error(code);}
// Only fixed identifiers leave the adapter: the runner's own refusal code, or a
// system error class and syscall name. Messages and paths never do.
// A failure line names only fixed identifiers: our own refusal code, or a system
// errno and syscall plus which fixed area (by name, never by path) it touched.
export function failureClass(error,areas=[]){const own=/^[a-z][a-z0-9_]{0,63}$/,sys=/^E[A-Z]{1,15}$/,call=/^[a-z]{1,32}$/;
  if(error instanceof Error&&own.test(error.message))return 'code='+error.message+'; ';
  if(error&&sys.test(String(error.code))){
    const target=typeof error.path==='string'?error.path:null;
    const area=target===null?null:areas.find(([,root])=>typeof root==='string'&&root.length>0
      &&(target===root||target.startsWith(root.endsWith(path.sep)?root:root+path.sep)));
    return 'system='+error.code+(call.test(String(error.syscall))?'/'+error.syscall:'')+(area?'@'+area[0]:'')+'; ';}
  return '';}
const digest=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
const slug=value=>typeof value==='string'&&/^[a-z0-9-]{1,96}$/.test(value);
export function exactKeys(value,keys,code){requireValue(value!==null&&typeof value==='object'&&!Array.isArray(value)
  &&Object.keys(value).sort().join('\n')===[...keys].sort().join('\n'),code);}
export function relative(value){return typeof value==='string'&&value.length>0&&value.length<=1024&&!value.startsWith('/')
  &&!value.includes('\\')&&value.split('/').every((p,i,all)=>/^[A-Za-z0-9._@+-]+$/.test(p)&&!['.','..','.env','.npmrc','.netrc','.git','credentials','secrets'].includes(p)
    // Outside node_modules a config entry may hold credentials; inside it is locked package code (css-tree).
    &&!(p==='config'&&!all.slice(0,i).includes('node_modules'))&&!['.session','.pem','.key'].some(s=>p.endsWith(s)));}
export function strict(bytes){requireValue(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=8*1024*1024,'json_budget');
  const value=JSON.parse(bytes.toString('utf8'));
  // Canonical private intake JSON also rejects duplicate keys and nonfinite or
  // precision-losing numbers, rather than trusting JSON.parse last-key wins.
  requireValue(Buffer.from(JSON.stringify(value,null,2)+'\n').equals(bytes),'noncanonical_json');return value;}
export async function regular(file,limit){
  requireValue(path.isAbsolute(file)&&await realpath(file)===file,'noncanonical_file');
  const before=await fs.lstat(file);requireValue(before.isFile()&&!before.isSymbolicLink()&&before.nlink===1&&before.size<=limit,'file_kind_or_budget');
  const handle=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
  try {const bytes=await handle.readFile();const after=await handle.stat(),named=await fs.lstat(file);
    const key=s=>[s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs,s.nlink].join(':');
    requireValue(bytes.length===before.size&&bytes.length<=limit&&key(before)===key(after)&&key(before)===key(named),'file_changed');return bytes;
  } finally {await handle.close();}
}
export function nodeExecutable(){
  // Linux: this fixed kernel link always names this process's executable, including a
  // Host-sealed memfd. Windows: the Host starts the sealed tool from its own private,
  // hash-verified copy, which is the image this process runs. No caller path or other
  // process may select the identity.
  requireValue(process.platform==='linux'||WINDOWS,'native_profile_platform_required');
  return WINDOWS?process.execPath:'/proc/self/exe';
}
export async function actualNodeIdentity(file=nodeExecutable()){
  const handle=await fs.open(file,constants.O_RDONLY);
  try{
    const before=await handle.stat();requireValue(before.isFile()&&before.size>0&&before.size<=256*1024*1024,'node_fd_kind_or_budget');
    const hash=createHash('sha256');let offset=0;const buffer=Buffer.alloc(65536);
    while(offset<=before.size){const {bytesRead}=await handle.read(buffer,0,Math.min(buffer.length,before.size+1-offset),offset);
      if(bytesRead===0)break;offset+=bytesRead;requireValue(offset<=before.size,'node_fd_growth');hash.update(buffer.subarray(0,bytesRead));}
    const after=await handle.stat();const key=x=>[x.dev,x.ino,x.size,x.mtimeMs,x.ctimeMs,x.nlink].join(':');
    requireValue(offset===before.size&&key(before)===key(after),'node_fd_changed');
    return {sha256:hash.digest('hex'),bytes:offset,version:process.version,identity_source:WINDOWS?'windows-sealed-child-node-copy':'linux-self-executable-fd'};
  }finally{await handle.close();}
}
async function fresh(file,bytes){const handle=await fs.open(file,'wx',0o600);try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}}
const jsonBytes=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
export function validateLock(lock){
  exactKeys(lock,['schema','hyperframes_version','hyperframes_commit','node_version','node_sha256','browser_version','ffmpeg_version','ffprobe_version','files'],'runtime_lock_shape');
  requireValue(lock.schema==='semwright.hyperframes.runtime-lock/1'&&lock.hyperframes_version===VERSION&&lock.hyperframes_commit===COMMIT
    &&/^v(?:2[2-9]|[3-9][0-9])\.\d+\.\d+$/.test(lock.node_version)&&digest(lock.node_sha256),'runtime_identity');
  for(const key of ['browser_version','ffmpeg_version','ffprobe_version'])requireValue(typeof lock[key]==='string'&&lock[key].length>0&&lock[key].length<=512&&!/[\x00-\x1f\x7f]/.test(lock[key]),'runtime_version');
  requireValue(Array.isArray(lock.files)&&lock.files.length>0&&lock.files.length<=30000,'runtime_roster');
  const names=new Set(),roles=new Map();let total=0;
  for(const file of lock.files){exactKeys(file,['path','sha256','bytes','role'],'runtime_file_shape');
    requireValue(relative(file.path)&&file.path!=='runtime-lock.json'&&!names.has(file.path)&&digest(file.sha256)
      &&Number.isSafeInteger(file.bytes)&&(file.bytes>0||file.role==='dependency')&&file.bytes>=0&&file.bytes<=512*1024*1024
      &&['runner','hyperframes-cli','package-lock','browser','ffmpeg','ffprobe','dependency'].includes(file.role),'runtime_file_identity');
    names.add(file.path);total+=file.bytes;if(file.role!=='dependency'){requireValue(!roles.has(file.role),'runtime_role_duplicate');roles.set(file.role,file);}
  }
  requireValue(total<=2*1024*1024*1024&&roles.size===6,'runtime_closure_budget');
  requireValue(roles.get('runner').path==='semwright-hyperframes-runner.mjs'
    &&roles.get('hyperframes-cli').path==='node_modules/hyperframes/bin/hyperframes.mjs'
    &&roles.get('package-lock').path==='package-lock.json'
    &&lock.files.some(f=>f.path==='origin/hyperframes-0.8.181.json'&&f.sha256===NPM_METADATA_SHA256&&f.bytes===3553&&f.role==='dependency')
    &&lock.files.some(f=>f.path==='node_modules/hyperframes/package.json'&&f.bytes<=1024*1024&&f.role==='dependency'),'runtime_entrypoint');return roles;
}
export function deepEqual(a,b){
  if(a===null||b===null||typeof a!=='object'||typeof b!=='object')return Object.is(a,b);
  if(Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a).sort(),other=Object.keys(b).sort();
  return keys.length===other.length&&keys.every((k,i)=>k===other[i]&&deepEqual(a[k],b[k]));
}
export function validateRequest(request){
  exactKeys(request,['schema','fingerprint','runtime_lock_sha256','attempt_id','source'],'render_request_shape');
  requireValue(request.schema==='semwright.hyperframes.render-request/1'&&digest(request.fingerprint)&&digest(request.runtime_lock_sha256)
    &&slug(request.attempt_id),'render_request_identity');
  const source=request.source;
  exactKeys(source,['fingerprint','source_sha256','source_bytes','html_sha256','html_bytes','compiler','hyperframes_version','hyperframes_commit','composition'],'render_source_shape');
  requireValue(source.fingerprint===request.fingerprint&&digest(source.source_sha256)&&digest(source.html_sha256)
    &&Number.isSafeInteger(source.source_bytes)&&source.source_bytes>0&&source.source_bytes<=SOURCE_LIMIT
    &&Number.isSafeInteger(source.html_bytes)&&source.html_bytes>0&&source.html_bytes<=SOURCE_LIMIT
    &&source.compiler==='semwright-hyperframes-rect-clips-v3'&&source.hyperframes_version===VERSION&&source.hyperframes_commit===COMMIT,'render_source_identity');
  const c=source.composition;
  exactKeys(c,['schema','binding','width','height','fps','frame_count','background','clips'],'composition_shape');
  requireValue(c&&c.schema==='semwright.hyperframes.composition/1'&&c.fps===30&&Number.isSafeInteger(c.frame_count)&&c.frame_count>0&&c.frame_count<=300
    &&c.frame_count%30===0&&Number.isSafeInteger(c.width)&&c.width>=16&&c.width<=1920&&c.width%2===0
    &&Number.isSafeInteger(c.height)&&c.height>=16&&c.height<=1080&&c.height%2===0,'render_clock');return source;
}
export function nativeArguments(cli,bundle,output){return [cli,'render',bundle,'--composition','.',
  '--format','png-sequence','--fps','30','--workers','1','--no-browser-gpu','--no-best-effort','--sdr','--strict','--quiet','--output',output];}
async function verifyNamespace(root,files){
  const names=new Set(files.map(f=>f.path)),dirs=new Set(['']);
  for(const name of names){let parent=path.posix.dirname(name);while(parent!=='.'){dirs.add(parent);parent=path.posix.dirname(parent);}}
  for(const dir of dirs){const full=path.join(root,...dir.split('/').filter(Boolean));requireValue(await realpath(full)===full,'runtime_directory_redirect');
    const entries=await fs.readdir(full);requireValue(entries.length<=30001,'runtime_namespace_budget');
    for(const name of entries){const rel=dir?dir+'/'+name:name;
      requireValue(rel==='runtime-lock.json'||names.has(rel)||dirs.has(rel),'unlisted_runtime_entry');
    }
  }
}
async function runProcess(executable,argv,env,cwd,prefix){
  // Exactly one child per call. No polling by relaunch and no command fallback.
  let out=[],err=[],outSize=0,errSize=0,over=false;
  const result=await new Promise((resolve,reject)=>{
    // Windows: the sandbox cannot open NUL, so stdin is an empty pipe there.
    const child=spawn(executable,argv,{env,cwd,stdio:[WINDOWS?'pipe':'ignore','pipe','pipe'],windowsHide:true});
    if(WINDOWS){child.stdin.on('error',()=>{});child.stdin.end();}
    const capture=(target,chunk,isOut)=>{if(isOut)outSize+=chunk.length;else errSize+=chunk.length;
      if(outSize>MAX_LOG||errSize>MAX_LOG){over=true;child.kill('SIGTERM');return;}target.push(chunk);};
    child.stdout.on('data',b=>capture(out,b,true));child.stderr.on('data',b=>capture(err,b,false));
    child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}));
  });
  const stdout=Buffer.concat(out),stderr=Buffer.concat(err);
  await fresh(prefix+'.stdout',stdout);await fresh(prefix+'.stderr',stderr);
  const record={argv_sha256:sha(jsonBytes([executable,...argv])),exit_code:result.code,signal:result.signal,
    stdout_sha256:sha(stdout),stdout_bytes:stdout.length,stderr_sha256:sha(stderr),stderr_bytes:stderr.length,
    capture_complete:!over,automatic_retry:false};
  await fresh(prefix+'.json',jsonBytes(record));requireValue(!over,'native_log_budget');return {record,stdout,stderr};
}
export function pngDimensions(bytes){requireValue(bytes.length>=33&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
  &&bytes.readUInt32BE(8)===13&&bytes.subarray(12,16).toString('ascii')==='IHDR','native_png_header');
  return {width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)};}
export function frameNames(names,count){
  requireValue(Array.isArray(names)&&names.length===count,'native_frame_count');
  // hyperframes ae02e5 encodeStage + formatExportFrameName: export starts at frame_000001.png.
  // The original CLI namespace is retained without renaming or fallback.
  const sorted=[...names].sort();
  for(let i=0;i<sorted.length;i++){
    requireValue(sorted[i]==='frame_'+String(i+1).padStart(6,'0')+'.png','native_frame_sequence');
  }return sorted;
}
export async function main(){
  let output=null,areas=[['node',process.execPath]];
  try{
    // Windows adds the Host-sealed copy of the pinned Node that starts the CLI child.
    requireValue(process.argv.length===(WINDOWS?5:4),'closed_adapter_arguments');
    const [runtimeRoot,projectRoot,outputRoot,childNode]=process.argv.slice(1);
    areas=[['node',process.execPath],['runtime',runtimeRoot],['project',projectRoot],['output',outputRoot],['node-child',childNode]];
    for(const root of [runtimeRoot,projectRoot,outputRoot])requireValue(path.isAbsolute(root)&&await realpath(root)===root,'canonical_mount');
    if(WINDOWS)requireValue(path.isAbsolute(childNode)&&path.extname(childNode).toLowerCase()==='.exe','windows_child_node');
    const runtimePath=relativePath=>path.join(runtimeRoot,...relativePath.split('/'));
    let chunks=[],length=0;for await(const chunk of process.stdin){length+=chunk.length;requireValue(length<=1024*1024,'stdin_budget');chunks.push(chunk);}
    const request=JSON.parse(Buffer.concat(chunks).toString('utf8'));const source=validateRequest(request);
    const lockBytes=await regular(path.join(runtimeRoot,'runtime-lock.json'),8*1024*1024);
    requireValue(sha(lockBytes)===request.runtime_lock_sha256,'runtime_lock_pin');const lock=strict(lockBytes);const roles=validateLock(lock);
    await verifyNamespace(runtimeRoot,lock.files);
    for(const file of lock.files){const bytes=await regular(runtimePath(file.path),file.bytes);
      requireValue(bytes.length===file.bytes&&sha(bytes)===file.sha256,'runtime_file_pin');}
    const packageLock=JSON.parse((await regular(path.join(runtimeRoot,'package-lock.json'),8*1024*1024)).toString('utf8'));
    const published=packageLock.packages?.['node_modules/hyperframes'];
    requireValue(published?.version===VERSION&&published?.resolved==='https://registry.npmjs.org/hyperframes/-/hyperframes-0.8.181.tgz'
      &&published?.integrity===NPM_INTEGRITY,'public_distribution_lock');
    // Hash the exact Node image that will run the CLI: this process's own image on
    // Linux; on Windows, where a Host tool can neither read nor start its own image,
    // the Host-sealed copy of the same pinned Node handed over as the last argument.
    const executable=WINDOWS?childNode:nodeExecutable();
    const node=await actualNodeIdentity(executable);
    requireValue(node.sha256===lock.node_sha256&&node.version===lock.node_version,'actual_node_identity');
    const packageJson=JSON.parse((await regular(runtimePath('node_modules/hyperframes/package.json'),SOURCE_LIMIT)).toString('utf8'));
    requireValue(packageJson.name==='hyperframes'&&packageJson.version===VERSION,'actual_cli_package_version');
    const bundle=path.join(projectRoot,'source-'+request.fingerprint);
    const savedSource=await regular(path.join(bundle,'semwright-hyperframes.json'),SOURCE_LIMIT),html=await regular(path.join(bundle,'index.html'),SOURCE_LIMIT);
    requireValue(savedSource.length===source.source_bytes&&sha(savedSource)===source.source_sha256
      &&html.length===source.html_bytes&&sha(html)===source.html_sha256,'original_native_source_binding');
    // JSON property order is not a source identity: exact bytes were pinned above.
    const sourceValue=JSON.parse(savedSource.toString('utf8'));
    requireValue(deepEqual(sourceValue,source.composition),'source_composition_differs');
    output=path.join(outputRoot,'render-'+request.attempt_id);await fs.mkdir(output,{mode:0o700});
    const cache=path.join(output,'private-cache'),temp=path.join(output,'private-temp');await fs.mkdir(cache,{mode:0o700});await fs.mkdir(temp,{mode:0o700});
    const absolute=role=>runtimePath(roles.get(role).path);
    const env={PATH:path.dirname(absolute('ffmpeg')),LANG:'C.UTF-8',LC_ALL:'C.UTF-8',
      CI:'true',NO_COLOR:'1',HYPERFRAMES_NO_TELEMETRY:'1',DO_NOT_TRACK:'1',
      HYPERFRAMES_BROWSER_PATH:absolute('browser'),HYPERFRAMES_FFMPEG_PATH:absolute('ffmpeg'),HYPERFRAMES_FFPROBE_PATH:absolute('ffprobe'),
      XDG_CACHE_HOME:cache,TMPDIR:temp,HYPERFRAMES_EXTRACT_CACHE_DIR:'disabled'};
    // Retain Host's existing owner home. Never repurpose HOME or forward the
    // owner environment, credentials, NODE_OPTIONS or unpinned browser paths.
    if(process.env.HOME)env.HOME=process.env.HOME;
    if(WINDOWS){
      // Windows has no HOME: keep the Host's private profile folders and system root, and
      // point the temporary folders at this attempt's private temp.
      for(const key of ['SystemRoot','USERPROFILE','APPDATA','LOCALAPPDATA'])if(process.env[key])env[key]=process.env[key];
      if(env.SystemRoot)env.PATH+=path.delimiter+path.join(env.SystemRoot,'System32');
      env.TEMP=temp;env.TMP=temp;
    }
    const versions={node:process.version,hyperframes:packageJson.version};
    for(const role of ['browser','ffmpeg','ffprobe']){
      const flag=role==='browser'?'--version':'-version';
      const measured=await runProcess(absolute(role),[flag],env,output,path.join(output,'preflight-'+role));
      const first=measured.stdout.toString('utf8').trim().split(/\r?\n/)[0];
      requireValue(measured.record.exit_code===0&&measured.record.signal===null&&first===lock[role+'_version'],'actual_dependency_version');versions[role]=first;
    }
    const native_argv=nativeArguments(absolute('hyperframes-cli'),bundle,path.join(output,'frames'));
    const argv=native_argv,nativeEnv={...env};
    // Windows: the CLI starts further Node children of its own (the render setup worker).
    // Every one of them needs the same fixed flags and spawn preload, so they go in a
    // NODE_OPTIONS this runner sets; the owner's NODE_OPTIONS is never forwarded.
    if(WINDOWS)nativeEnv.NODE_OPTIONS=['--preserve-symlinks','--preserve-symlinks-main',
      '--import=data:text/javascript;base64,'+Buffer.from(WINDOWS_CHILD_PRELOAD).toString('base64')].join(' ');
    await fresh(path.join(output,'native-command.intent.json'),jsonBytes({schema:'semwright.hyperframes.native-command/1',
      argv:[executable,...argv],source_fingerprint:source.fingerprint,runtime_lock_sha256:request.runtime_lock_sha256,automatic_retry:false}));
    const native=await runProcess(executable,argv,nativeEnv,bundle,path.join(output,'native-command'));
    requireValue(native.record.exit_code===0&&native.record.signal===null,'native_cli_not_completed');
    requireValue((await regular(path.join(bundle,'semwright-hyperframes.json'),SOURCE_LIMIT)).equals(savedSource)
      &&(await regular(path.join(bundle,'index.html'),SOURCE_LIMIT)).equals(html),'native_source_changed_during_render');
    const names=frameNames(await fs.readdir(path.join(output,'frames')),source.composition.frame_count),frames=[];
    for(let i=0;i<names.length;i++){
      const bytes=await regular(path.join(output,'frames',names[i]),16*1024*1024);const dimensions=pngDimensions(bytes);
      requireValue(dimensions.width===source.composition.width&&dimensions.height===source.composition.height,'native_png_dimensions');
      frames.push({index:i,file:'frames/'+names[i],bytes:bytes.length,sha256:sha(bytes),...dimensions});
    }
    const receipt={schema:'semwright.hyperframes.native-render/1',status:'completed',attempt_id:request.attempt_id,
      fingerprint:source.fingerprint,source_sha256:source.source_sha256,html_sha256:source.html_sha256,
      runtime_lock_sha256:request.runtime_lock_sha256,hyperframes_version:VERSION,hyperframes_commit:COMMIT,
      frame_count:frames.length,fps:30,frames,native_command:native.record,versions,source_unchanged:true,
      pixel_decoding_performed:false,automatic_retry:false};
    await fresh(path.join(output,'native-render-receipt.json'),jsonBytes(receipt));
    process.stdout.write(JSON.stringify({schema:'semwright.hyperframes.adapter-result/1',status:'completed',
      attempt_id:request.attempt_id,fingerprint:source.fingerprint,frames:frames.length,automatic_retry:false})+'\n');
  }catch(error){
    if(output){try{await fresh(path.join(output,'native-render.failure.json'),jsonBytes({schema:'semwright.hyperframes.native-failure/1',
      status:'NOT_VERIFIED',error_type:error?.constructor?.name??'Error',automatic_retry:false,originals_retained:true}));}catch{}}
    process.stderr.write('hyperframes-adapter=NOT_VERIFIED; '+failureClass(error,areas)+'automatic_retry=false\n');process.exitCode=1;
  }
}
