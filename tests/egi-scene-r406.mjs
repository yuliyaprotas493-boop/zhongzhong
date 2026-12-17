import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseSceneParams,parseSceneMotion,resolveSceneFrame,resolveSceneVars,sampleSceneMotion,sceneCueAt,sceneMotionActive,sceneTime} from '../src/wanshi/genui/primitives/sceneMath.ts';
import {renderScene} from '../src/wanshi/genui/primitives/sceneView.ts';
import {normalizeCompositionSpec} from '../src/wanshi/genui/normalizeComposition.ts';
import {validateCanonicalDocument,toCanonicalDocument} from '../src/wanshi/inpage/canonical.ts';
import {validateCompositionFrame} from '../src/wanshi/genui/renderer/validation.ts';
const all=(v,tag)=>!v||typeof v!=='object'?[]:[...(v.type===tag?[v]:[]),...(Array.isArray(v.children)?v.children.flatMap(x=>all(x,tag)):[])];
const params=parseSceneParams(['a=0:-100:100:1:A','b=20:0:40:1:B','c=1:0:100:1:C']);
const motion=parseSceneMotion(['cue=5|B','cue=0|A','cue=8|C','duration=8','clock=on','a:0=0,2=mul($input1;$b),8=0:smooth','c:0=2,8=10:hold'],params);
assert.equal(motion.invalid,0);assert.equal(sceneMotionActive(motion),true);
assert.equal(sceneTime(motion,90),8);assert.equal(sceneTime(motion,NaN),0);
assert.equal(sceneCueAt(motion,4.999).label,'A');assert.equal(sceneCueAt(motion,5).label,'B');assert.equal(sceneCueAt(motion,8).label,'C');
assert.equal(resolveSceneVars(params,motion,{},1,{input1:2}).a,20);
assert.equal(resolveSceneVars(params,motion,{b:30},1,{input1:2}).a,30);
assert.equal(resolveSceneVars(params,motion,{b:30},2,{input1:2}).a,60);
for(const t of [0,.1,1,2,3.7,7.999,8]) {const frame=resolveSceneFrame(params,motion,{},t,{input1:2});assert.equal(frame.invalidTracks,0);assert.equal(frame.vars.scene_time,t);assert.equal(frame.vars.scene_progress,t/8);assert.equal(frame.vars.c,t===8?10:2);}
for(const [ease,expected] of [['linear',.25],['smooth',.15625],['hold',0],['in',.0625],['out',.4375],['sine',(1-Math.cos(Math.PI/4))/2]]){const m=parseSceneMotion([`a:0=0,4=100:${ease}`],params);assert.ok(Math.abs(sampleSceneMotion(m,1).a-100*expected)<1e-9);assert.equal(sampleSceneMotion(m,4).a,100);}
const legacy=parseSceneMotion(['a:0=0,2=1,4=2'],params);assert.equal(legacy.clock,false);assert.equal(resolveSceneVars(params,legacy,{},1).scene_time,undefined);assert.equal(sampleSceneMotion(legacy,1).a,.5);
const conflictParams=parseSceneParams(['scene_time=7:0:10:1:T']);const conflict=parseSceneMotion(['clock=on'],conflictParams);assert.equal(conflict.invalid,1);assert.equal(resolveSceneVars(conflictParams,conflict).scene_time,7);
const bad=parseSceneMotion(['clock=on','a:0=$c,4=2','c:0=$a,4=3','cue=8|outside','cue=1|ok','cue=1|dup','unknown:0=1,4=2'],params);assert.equal(bad.invalid,3);const frame=resolveSceneFrame(params,bad,{},1);assert.equal(frame.invalidTracks,2);assert.equal(frame.vars.a,undefined);assert.equal(frame.vars.c,undefined);assert.equal(frame.vars.b,20);
const missing=parseSceneMotion(['a:0=0,4=$input2'],params);assert.equal(resolveSceneFrame(params,missing).invalidTracks,1);assert.equal(resolveSceneVars(params,missing).a,undefined);
const cueOnly=parseSceneMotion(['cue=1|ready'],[]);assert.equal(sceneMotionActive(cueOnly),true);assert.equal(sceneCueAt(cueOnly,0),undefined);
const budgetParams=parseSceneParams(Array.from({length:24},(_,i)=>`v${i}=0:0:10:1:v${i}`));const longExpr='add('+Array.from({length:20},()=> '1').join(';')+')';const crowded=parseSceneMotion(budgetParams.map(p=>`${p.name}:${Array.from({length:80},(_,i)=>`${i}=${longExpr}`).join(',')}`),budgetParams);assert.ok(resolveSceneFrame(budgetParams,crowded).invalidTracks>0);
const fixture=JSON.parse(readFileSync(new URL('./fixtures/egi-r4/tidal-cycle.json',import.meta.url)));
const spec=normalizeCompositionSpec({schema:'wanshi-composition',version:1,state:{},root:{type:'Scene',props:fixture}});validateCompositionFrame(spec,{mode:'live'});assert.equal(validateCanonicalDocument(toCanonicalDocument(spec)).count,1);
const snapshots=[];
for(const time of [0,1,2,3,5,6.5,8]){const v=renderScene(spec.root.props,{time});assert.equal(v.props['data-invalid-count'],undefined);assert.equal(v.props['data-motion-invalid-count'],undefined);assert.equal(v.props['data-motion'],'hypothesis');assert.equal(v.props['data-time'],String(time));assert.equal(all(v,'svg').length,1);snapshots.push(all(v,'g').map(x=>x.props.transform));}
assert.notDeepEqual(snapshots[0],snapshots[2]);assert.notDeepEqual(snapshots[2],snapshots[5]);
const v=renderScene(spec.root.props,{time:2});assert.deepEqual(all(v,'dd').map(n=>n.children),['24 步','2 秒','25 %']);assert.ok(all(v,'p').some(n=>n.children==='开启：水流通过'));
assert.deepEqual(all(renderScene({...spec.root.props,input1:12},{time:2}),'dd').map(n=>n.children),['12 步','2 秒','25 %']);
const invalid=renderScene({...spec.root.props,input1:undefined},{time:2});assert.equal(invalid.props['data-motion-invalid-count'],'1');assert.equal(all(invalid,'dd')[0].children,'无法计算');assert.equal(all(invalid,'svg').length,1);
const clockOnly=renderScene({objects:['circle,add(10;mul(50;$scene_progress)),40,4,p1'],tracks:['clock=on','duration=4']},{time:2});assert.equal(all(clockOnly,'circle')[0].props.cx,35);
console.log('PASS: shared clock, deterministic seek, six easing modes, parameterized keyframes, live external recomputation, stage cues, legacy parity, isolated invalid tracks, bounded work, canonical fixture and composed SVG.');
