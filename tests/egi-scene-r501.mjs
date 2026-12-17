import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {evalSceneExpr} from '../src/wanshi/genui/primitives/sceneMath.ts';
import {prepareSceneRelations,sceneRelationFrame} from '../src/wanshi/genui/primitives/sceneRelations.ts';
import {prepareSceneObjects,expandSceneObjects,composeSceneObjects} from '../src/wanshi/genui/primitives/sceneComposition.ts';
import {renderScene} from '../src/wanshi/genui/primitives/sceneView.ts';
// The optional argument is an untouched R4.08 sceneMath.ts; use it as differential oracle.
const oracle=process.argv[2]? (await import(pathToFileURL(process.argv[2]).href)).evalSceneExpr:undefined;
let seed=4731;const rnd=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n};
const atoms=['0','-0','1','-2','1e-2','1e+4','1e999','1e6','1000001','.3','NaN','$x','$a-b','$unknown','$半径','$__proto__','',')','foo','  3 '];
const ops=['add','sub','mul','div','sin','sqrt','mod','clamp','if','and','or','gt','neg','floor','unknown'];
const expr=d=>!d||rnd(3)===0?atoms[rnd(atoms.length)]:rnd(3)===0?expr(d-1)+(rnd(2)?'+':'-')+expr(d-1):ops[rnd(ops.length)]+'('+Array.from({length:rnd(5)},()=>expr(d-1)).join(';')+')';
if(oracle){for(let i=0;i<20000;i++){const e=expr(4),v=Object.assign(Object.create(null),{x:rnd(40)-20,'半径':rnd(50),...(rnd(2)?{'a-b':3}:{a:6})});const a={remaining:rnd(256),strict:!!rnd(2)},b={...a};assert.deepEqual(evalSceneExpr(e,v,0,b),oracle(e,v,0,a),e);assert.deepEqual(b,a,e);}console.log('PASS: 20,000 differential cases including exact remaining budgets');}
let reads=0;const vars={get x(){reads++;return reads},get bad(){throw Error('unselected branch')}};
for(let i=1;i<=20;i++){const budget={remaining:3};assert.equal(evalSceneExpr('if(1;$x;$bad)',vars,0,budget),i);assert.equal(budget.remaining,0);}
assert.equal(evalSceneExpr('$a-b',{'a-b':9}),9);assert.equal(evalSceneExpr('$a-2',{a:5}),3);
assert.equal(evalSceneExpr('1000001',{}),1000000);assert.equal(evalSceneExpr('1000001',{},0,{remaining:1,strict:true}),null);
assert.equal(evalSceneExpr('add(1;2)',{},0,{remaining:2}),null);
// Churn bounded syntax cache: values and budgets cannot be reused across scopes.
for(let i=0;i<5000;i++)assert.equal(evalSceneExpr(`add($x;${i})`,{x:2}),i+2);
assert.equal(evalSceneExpr('add($x;0)',{x:17}),17);
const p=JSON.parse(readFileSync(new URL('./fixtures/egi-r4/multi-grid.json',import.meta.url)));
const preparedRelations=prepareSceneRelations(p),preparedObjects=prepareSceneObjects(p.objects);
for(let i=0;i<20;i++){
 const input={solar:i%6,battery:i%5,grid:i%6};
 assert.deepEqual(sceneRelationFrame(p,input,i,preparedRelations),sceneRelationFrame(p,input,i));
 const v=sceneRelationFrame(p,input,i).vars;
 assert.deepEqual(expandSceneObjects(preparedObjects,v),composeSceneObjects(p.objects,v));
 assert.deepEqual(renderScene(p,{resourcePrefix:'test',params:input,time:i,preparedRelations,preparedObjects}),renderScene(p,{resourcePrefix:'test',params:input,time:i}));
}
const broken=prepareSceneObjects(['group,0,0,1,1,0','circle,1,2,3,p0']);const b=expandSceneObjects(broken,{});assert.deepEqual(expandSceneObjects(broken,{}),b);
console.log('PASS: fresh variable/getter reads, short-circuit and budget parity, cache churn, repeated prepared frame/render parity');
