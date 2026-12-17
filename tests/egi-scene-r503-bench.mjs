import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import {solveScene} from '../src/wanshi/genui/primitives/sceneSolve.ts';
import {prepareSceneRelations} from '../src/wanshi/genui/primitives/sceneRelations.ts';
const old=await import(pathToFileURL(process.argv[2]+'/src/wanshi/genui/primitives/sceneSolve.ts').href);
const fixture=JSON.parse(readFileSync(new URL('./fixtures/egi-r4/multi-grid.json',import.meta.url)));
function timed(fn){const t=performance.now();for(let j=0;j<80;j++)fn();return (performance.now()-t)/80;}
for(const [name,p] of [['grid',fixture],['dense',{...fixture,relations:[...fixture.relations,...Array.from({length:15},(_,i)=>`let extra${i}=add(mul($solar;${i+1});mul($battery;2);mul($grid;3);$input1)`)]}],['branch',{...fixture,relations:[...fixture.relations,'let branch=if($solar;1;0)']} ]]){
 const req=prepareSceneRelations(p).plan.solves[0],input={solar:3,battery:2,grid:3};const a=()=>old.solveScene(p,input,0,req),b=()=>solveScene(p,input,0,req);assert.deepEqual(a(),b());
 for(let i=0;i<60;i++){a();b();}const aa=[],bb=[];for(let i=0;i<7;i++){if(i%2){bb.push(timed(b));aa.push(timed(a));}else{aa.push(timed(a));bb.push(timed(b));}}aa.sort((x,y)=>x-y);bb.sort((x,y)=>x-y);console.log(name,JSON.stringify({old_ms:aa[3],new_ms:bb[3],ratio:aa[3]/bb[3]}));
}
