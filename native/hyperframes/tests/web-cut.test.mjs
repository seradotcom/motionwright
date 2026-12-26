import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {WINDOWS_CHILD_PRELOAD} from '../semwright-hyperframes-runner.mjs';
import {validateRequest,captureArguments,complaints,environments,graphOption,joinPicture,joinSound,pageProblems,place,Refusal} from '../motionwright-web-cut.mjs';

const pin='0'.repeat(64);
const request=kind=>({schema:'motionwright.web-'+kind+'-request/1',fingerprint:pin,manifest_sha256:pin,runtime_lock_sha256:pin,attempt_id:kind+'-1'});
const graph=()=>({inputs:[],steps:[],count:0,input(...argv){this.inputs.push(...argv);return this.count++;},step(text){this.steps.push(text);}});
const plan={fps_num:30,fps_den:1,frames:60,width:1920,height:1080,audio_sample_rate_hz:48000,sounds:[],ducking:null,target_true_peak_dbfs:null};
const clip={frames:30,width:1920,height:1080,dissolve_frames:0,picture:'/clips/one.mp4',sound:null};

test('each request does one known thing and carries nothing else',()=>{
  for(const kind of ['scene','cut','look'])assert.equal(validateRequest(request(kind)),kind);
  for(const wrong of [{...request('scene'),command:'sh'},{...request('scene'),schema:'motionwright.web-shell-request/1'},
    {...request('scene'),fingerprint:'../x'},{...request('scene'),attempt_id:'../x'},null])assert.throws(()=>validateRequest(wrong),Refusal);
});
test('a scene is recorded with fixed options and only its size and rate',()=>{
  const argv=captureArguments('/cli.mjs',{folder:'/work/source',width:1920,height:1080,density:2,fps_num:30000,fps_den:1001},'/work/out.mp4');
  assert.deepEqual(argv.slice(0,3),['/cli.mjs','render','/work/source']);
  assert.equal(argv[argv.indexOf('--fps')+1],'30000/1001');
  assert.equal(argv[argv.indexOf('--resolution')+1],'landscape-4k');
  assert.deepEqual(argv.slice(-2),['--output','/work/out.mp4']);
});
test('clips join frame by frame, and a dissolve holds the last picture of the scene before',()=>{
  const cut=graph();
  joinPicture(cut,plan,[clip,{...clip,dissolve_frames:12}],'/work/clips.txt');
  assert.ok(cut.inputs.includes('/work/clips.txt')&&cut.inputs.includes('/clips/one.mp4'));
  assert.ok(cut.steps.some(step=>step.includes('loop=loop=11:size=1')));
  assert.ok(cut.steps.at(-1).endsWith('[picture]'));
});
test('a video without sounds has no sound, and music yields to the voice',()=>{
  assert.equal(joinSound(graph(),plan,[clip],()=>null,null),false);
  const sound=role=>({role,sha256:role,at:0,source_start:0,duration:null,gain_db:0,fade_in:0,fade_out:0}),mix=graph();
  assert.equal(joinSound(mix,{...plan,sounds:[sound('voice'),sound('music')],ducking:{threshold_db:-40,attenuation_db:12,attack:0.02,release:0.3}},
    [clip],({role})=>({path:'/sounds/'+role,duration:2}),null),true);
  assert.ok(mix.steps.some(step=>step.includes('sidechaincompress')));
});
test('a long filter graph is read from a file by any FFmpeg, development builds included',()=>{
  const version=library=>'ffmpeg version N-92722-gf22fcd4483\nlibavutil      56. 24.101 / 56. 24.101\nlibavfilter    '+library+' / '+library+'\n';
  assert.deepEqual([' 7. 46.101',' 9. 12.100'].map(found=>graphOption(version(found))),['-filter_complex_script','-filter_complex_script']);
  assert.deepEqual(['10.  4.100','12.  1.102'].map(found=>graphOption(version(found))),['-/filter_complex','-/filter_complex']);
  assert.equal(graphOption(''),'-/filter_complex');
});
test('what a page reported is told once, in one line each',()=>{
  assert.deepEqual(pageProblems({errors:[{text:'title is\n not defined',line:3},{text:'title is not defined',line:3},{text:'404 loading media/a.jpg'},{}]}),
    ['title is not defined (line 3)','404 loading media/a.jpg']);
  assert.deepEqual(pageProblems(null),[]);
});
test('on Windows only the CLI gets the sandbox flags, and nothing gets the settings of its owner',()=>{
  const roles={browser:'/run/browser',ffmpeg:'/run/tools/ffmpeg',ffprobe:'/run/tools/ffprobe'};
  const owner={HOME:'/home/owner',SystemRoot:'C:/Windows',NODE_OPTIONS:'--inspect',API_TOKEN:'secret'};
  const plain=environments(roles,'/work',{windows:false,owner}),windows=environments(roles,'/work',{windows:true,owner});
  assert.equal(plain.cli_env,plain.env);
  for(const env of [plain.env,windows.env])assert.ok(!('NODE_OPTIONS' in env)&&!('API_TOKEN' in env));
  assert.equal(windows.env.TEMP,windows.env.TMPDIR);
  assert.match(windows.cli_env.NODE_OPTIONS,/^--preserve-symlinks --preserve-symlinks-main --import=data:/);
});
test('a scene that fails is explained by its own words before those of the browser',()=>{
  const noise='[0101/1:ERROR:gpu.cc(1)] context\nhyperframes-child=failed; role=cli; exit=1';
  assert.deepEqual(complaints(noise+'\nError: title is not defined\nall fine'),['Error: title is not defined']);
  assert.equal(complaints(noise).length,2);
  assert.deepEqual(complaints('Error: one\nError: frame lost\nhyperframes-browser=crashed; code=0x80000003',1),
    ['The browser stopped: code=0x80000003','Error: frame lost']);
});
test('finished work is named by its picture and its engine',()=>assert.equal(place('/out','look',pin,pin),'/out/look-'+pin+'-'+pin.slice(0,16)));

// The Windows preload, made to act on this system, in a Node of its own.
function insidePreload(before,script,env={}) {
  const folder=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'preload-')));
  const module=text=>'--import=data:text/javascript;base64,'+Buffer.from(text).toString('base64');
  try {
    const main=path.join(folder,'main.mjs');fs.writeFileSync(main,script);
    const ran=spawnSync(process.execPath,[module(before),module(WINDOWS_CHILD_PRELOAD.replaceAll("process.platform==='win32'",'true')),main],
      {cwd:folder,encoding:'utf8',timeout:30_000,env:{PATH:process.env.PATH,HYPERFRAMES_BROWSER_PATH:process.execPath,...env}});
    assert.equal(ran.status,0,ran.stderr.replace(/base64,[^:)]*/g,''));
    return JSON.parse(ran.stdout);
  } finally {fs.rmSync(folder,{recursive:true,force:true});}
}

test('on Windows the CLI resolves its own folders without the refused system call',{skip:process.platform==='win32'},()=>{
  const refused=`import fs from 'node:fs';import {syncBuiltinESMExports} from 'node:module';
    const no=()=>{throw Object.assign(new Error('EPERM'),{code:'EPERM'});};
    fs.realpathSync=Object.assign(no,{native:no});fs.promises.realpath=no;syncBuiltinESMExports();`;
  const seen=insidePreload(refused,`import fs,{realpathSync} from 'node:fs';import {realpath} from 'node:fs/promises';import path from 'node:path';
    const here=process.cwd();fs.mkdirSync('real');fs.writeFileSync('real/index.html','');fs.symlinkSync('real','link');fs.symlinkSync('loop','loop');
    const code=value=>{try {return realpathSync(value);} catch(error) {return error.code;}};
    const called=await new Promise((done,fail)=>fs.realpath('link',(error,found)=>error?fail(error):done(found)));
    console.log(JSON.stringify([realpathSync.native('link/index.html'),realpathSync(new URL('link',import.meta.url)),await realpath('link'),called]
      .map(found=>path.relative(here,found)).concat(code('missing'),code('loop'))));`);
  assert.deepEqual(seen,['real/index.html','real','real','real','ENOENT','ELOOP']);
});

test('on Windows pages open without live audio, and the CLI answers the frames of a video itself',{skip:process.platform==='win32'},()=>{
  // A browser that opens the CLI's own session and then pauses one video frame on it.
  const browser=`const fs=require('node:fs');const say=m=>fs.writeSync(4,JSON.stringify(m)+String.fromCharCode(0));
    say({method:'Target.attachedToTarget',params:{sessionId:'frames',targetInfo:{type:'page'}}});let read='';const got=[];
    const from=fs.createReadStream(null,{fd:3});from.on('data',part=>{read+=part;
      for(let at;(at=read.indexOf(String.fromCharCode(0)))>=0;read=read.slice(at+1)){const m=JSON.parse(read.slice(0,at));got.push(m.method);
        if(m.params?.source?.includes('delete globalThis.AudioContext'))got.push('silent');
        if(m.id===1)say({method:'Fetch.requestPaused',sessionId:'frames',params:{got,requestId:'r',request:{url:'http://127.0.0.1:50001/__hyperframes_video_frames__/a/0'}}});
        if(m.method==='Fetch.continueRequest')say({method:'answered elsewhere'});}});`;
  const seen=insidePreload('',`import {spawn} from 'node:child_process';
    const child=spawn(process.execPath,['-e',${JSON.stringify(browser)},'--'],{stdio:['ignore','ignore','ignore','pipe','pipe']});let read='';
    child.stdio[4].on('data',part=>{read+=part;for(let at;(at=read.indexOf(String.fromCharCode(0)))>=0;read=read.slice(at+1)){
      const {method,params}=JSON.parse(read.slice(0,at));
      if(method==='Target.attachedToTarget')child.stdio[3].write(JSON.stringify({id:1,sessionId:'frames',method:'Fetch.enable',params:{}})+String.fromCharCode(0));
      else {console.log(JSON.stringify([method,params?.got]));child.kill('SIGKILL');process.exitCode=0;}}});`);
  assert.deepEqual(seen,['Fetch.requestPaused',['Page.addScriptToEvaluateOnNewDocument','silent','Fetch.enable','Fetch.enable']]);
});
