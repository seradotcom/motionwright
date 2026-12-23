import test from 'node:test';
import assert from 'node:assert/strict';
import {validateRequest,captureArguments,complaints,environments,joinPicture,joinSound,pageProblems,place,Refusal} from '../motionwright-web-cut.mjs';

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
});
test('finished work is named by its picture and its engine',()=>assert.equal(place('/out','look',pin,pin),'/out/look-'+pin+'-'+pin.slice(0,16)));
