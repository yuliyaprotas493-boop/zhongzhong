import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {readFileSync} from 'node:fs';
import {SceneIncremental} from '../src/wanshi/genui/primitives/sceneIncremental.ts';
import {evalSceneExpr} from '../src/wanshi/genui/primitives/sceneMath.ts';
import {parseSceneRelations,evaluateSceneRelations,prepareSceneRelations,sceneRelationFrame} from '../src/wanshi/genui/primitives/sceneRelations.ts';
import {solveScene} from '../src/wanshi/genui/primitives/sceneSolve.ts';
import {renderScene} from '../src/wanshi/genui/primitives/sceneView.ts';
const cache=new SceneIncremental();
const long=e=>`add(${e};${Array(25).fill('1').join(';')})`;
const cases=[long('$a-b'),long('if($x;$y;$missing)'),long('div(1;$x)'),long('$半径'),long('if(1;$x;$unknown)'),long('mul($x;1000000)'),long('$a-2'),long('and(0;$missing)'),long('if(0;div(1;0);$x)'),long('1')];
let seed=8171;const rnd=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed>>>8)%n};
for(let i=0;i<12000;i++){
 const expr=cases[rnd(cases.length)],v={a:rnd(4),x:rnd(4),y:rnd(4),'半径':rnd(5),...(rnd(2)?{'a-b':rnd(6)}:{})};
 if(rnd(5)===0)delete v.x;
 const a={remaining:rnd(3)?256:rnd(45),strict:!!rnd(2)},b={...a};
 assert.equal(cache.evaluate(expr,v,b),evalSceneExpr(expr,v,0,a),expr);assert.deepEqual(b,a,expr);
}
const stable=long('$x');for(let i=0;i<50;i++)assert.equal(cache.evaluate(stable,{x:1,y:i},{remaining:256}),26);assert.ok(cache.stats().hits>0);
for(let i=0;i<600;i++)cache.evaluate(long(String(i)),{},{remaining:256});assert.ok(cache.stats().entries<=256);
const plan=parseSceneRelations([`let a=${long('$z')}`,`let b=${long('$input1')}`,`let c=${long('if($x;$a;$b)')}`,`let z=${long('$x')}`,`check|c|${long('$c')}`,`let bad=${long('if($x;$bad;1)')}`]);
const session=new SceneIncremental();
for(let i=0;i<1000;i++){
 const v={x:i%3,input1:10,...(i%7===0?{z:5}:{})};if(i%13===0)delete v.input1;
 const a={remaining:i%4===0?i%200:8192,strict:true},b={...a};
 assert.deepEqual(evaluateSceneRelations(plan,v,b,session),evaluateSceneRelations(plan,v,a));assert.deepEqual(b,a);
}
const fixture=JSON.parse(readFileSync(new URL('./fixtures/egi-r4/multi-grid.json',import.meta.url)));
const p={...fixture,relations:[...fixture.relations,`let stable=${long('$input1')}`],readouts:[...fixture.readouts,`固定项|$stable`]},prepared=prepareSceneRelations(p),live=new SceneIncremental();
for(let i=0;i<40;i++){
 const env={params:{solar:i%6,battery:i%5,grid:i%6},time:i/10,resourcePrefix:'fixed',preparedRelations:prepared};
 assert.deepEqual(sceneRelationFrame(p,env.params,env.time,prepared,live),sceneRelationFrame(p,env.params,env.time,prepared));
 assert.deepEqual(renderScene(p,{...env,incremental:live}),renderScene(p,env));
}
assert.ok(live.stats().hits>0);
// Original baseline oracle, including search completeness and budget boundaries.
if(process.argv[2]){
 const base=await import(pathToFileURL(process.argv[2]+'/src/wanshi/genui/primitives/sceneSolve.ts').href);
 for(let i=0;i<30;i++){
  const pp={...p,input1:i%16,relations:[...p.relations,...Array.from({length:i%12},(_,j)=>`let extra${j}=${long('$input1')}`)]};
  const req=prepareSceneRelations(pp).plan.solves[0],input={solar:i%6,battery:i%5,grid:i%6};
  assert.deepEqual(solveScene(pp,input,i/10,req),base.solveScene(pp,input,i/10,req));
 }
}
console.log('PASS: 12000 arithmetic/budget comparisons; 1000 graph comparisons; 40 rendered frame comparisons; bounded cache, missing names, hyphens, cycles, short circuit, budget and scope isolation; optional original solve oracle.');
