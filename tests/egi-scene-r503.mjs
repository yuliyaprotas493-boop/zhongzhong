import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {compileSceneBatch,executeSceneBatch} from '../src/wanshi/genui/primitives/sceneBatch.ts';
import {evalSceneExpr} from '../src/wanshi/genui/primitives/sceneMath.ts';
import {evaluateSceneRelations,prepareSceneRelations} from '../src/wanshi/genui/primitives/sceneRelations.ts';
import {solveScene} from '../src/wanshi/genui/primitives/sceneSolve.ts';
import {createRustCompute,installEgiCompute} from '../src/wanshi/core/rust/backend.ts';
import {testBinary} from '../scripts/egi-rust-proof.mjs';
const native=process.argv.includes('--native')?await createRustCompute(Uint8Array.from(testBinary())):undefined;
if(native)assert.equal(typeof native.sceneBatch,'function');
const base=['x','y','z','a-b','半径'];
const formulas=new Map([['c','add($b;$z)'],['b','mul($x;$y)'],['d','min($c;$半径)']]);
const outputs=['$d','gte($c;$b)','sub($c;$z)','max($x;$y;$z)','abs($a-b)','neg($x)','div($c;2)','sqrt(abs($z))','min($x;0)','max($x;-0)','mul($x;0)'];
const p=compileSceneBatch(base,formulas,outputs);assert.ok(p);
let seed=50981;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed%2001-1000)/100;};
for(let block=0;block<24;block++){
 const rows=Float64Array.from({length:500*base.length},(_,i)=>i%17===0?-0:random());
 const out=executeSceneBatch(p,rows);assert.ok(out);
 if(native)assert.deepEqual(native.sceneBatch(p.code,p.slots,base.length,p.outputStart,rows),out);
 for(let i=0;i<500;i++){
  const vars=Object.fromEntries(base.map((n,j)=>[n,rows[i*base.length+j]]));
  const budget={remaining:8192,strict:true};const r=evaluateSceneRelations({formulas,checks:[],seeks:[],solves:[],invalid:0},vars,budget);
  const expected=outputs.map(e=>evalSceneExpr(e,r.vars,0,budget));
  assert.deepEqual(Array.from(out.subarray(i*outputs.length,(i+1)*outputs.length)),expected);
  assert.equal(8192-budget.remaining,p.cost);
 }
}
for(const e of ['if(1;1;2)','and(0;$x)','$unknown','1+2','sin($x)','div(1;0;2)'])assert.equal(compileSceneBatch(base,new Map(),[e]),undefined,e);
assert.equal(compileSceneBatch(base,new Map([['a','$b'],['b','$a']]),['$a']),undefined);
const div=compileSceneBatch(['x'],new Map(),['div(1;$x)']);assert.equal(executeSceneBatch(div,new Float64Array([1,0])),undefined);if(native)assert.equal(native.sceneBatch(div.code,div.slots,1,div.outputStart,new Float64Array([1,0])),undefined);
const fixture=JSON.parse(readFileSync(new URL('./fixtures/egi-r4/multi-grid.json',import.meta.url)));
// Native release gate must exercise actual solveScene dispatch, not just the ABI.
if(native){
 const fixtures=['multi-grid','multi-allocation','multi-workshop'].map(n=>JSON.parse(readFileSync(new URL(`./fixtures/egi-r4/${n}.json`,import.meta.url))));
 const cases=fixtures.map(p=>({p,req:prepareSceneRelations(p).plan.solves[0],input:Object.fromEntries(prepareSceneRelations(p).params.map(x=>[x.name,x.value]))}));
 const expected=cases.map(({p,req,input})=>solveScene(p,input,0,req));let calls=0;
 installEgiCompute({...native,sceneBatch(...args){calls++;return native.sceneBatch(...args);}});
 assert.deepEqual(cases.map(({p,req,input})=>solveScene(p,input,0,req)),expected);assert.ok(calls>0,'native solve dispatch not exercised');
 assert.equal(native.sceneBatch(new Float64Array([1,999,2,1]),2,1,1,new Float64Array([2])),undefined);
}
const oraclePath=process.argv.slice(2).find(x=>!x.startsWith('--'));
if(oraclePath){const old=await import(pathToFileURL(oraclePath+'/src/wanshi/genui/primitives/sceneSolve.ts').href);for(let i=0;i<60;i++){
 const pp={...fixture,input1:i%17,relations:[...fixture.relations,...(i%4===0?['let bad=div(1;sub($solar;3))']:i%4===1?['let branch=if($solar;1;0)']:i%4===2?['let overflow=mul($solar;1000000)']:[])]};
 const req=prepareSceneRelations(pp).plan.solves[0],input={solar:i%6,battery:i%5,grid:i%6};assert.deepEqual(solveScene(pp,input,0,req),old.solveScene(pp,input,0,req));
}}
console.log(`PASS: 12,000 numeric row / budget comparisons, signed zero, dependency ordering, ineligible and invalid fallback${native?', REAL WASM parity':''}${oraclePath?', 60 baseline solve comparisons':''}`);
