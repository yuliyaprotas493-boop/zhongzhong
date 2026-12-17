// Actual TypeScript reference, not Rust or browser evidence.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {mkdirSync,writeFileSync,readFileSync,readdirSync} from 'node:fs';
import {prepareExpression,prepareExpressionSet,tryEvaluateExpression as current} from '../src/wanshi/genui/binding/index.ts';
import {EXPRESSION_OPS,EXPRESSION_ARITY} from '../src/wanshi/genui/schema/composition.ts';
const l=literal=>({literal}),r=ref=>({ref}),o=(op,...args)=>({op,args});
const view=data=>({has:k=>Object.hasOwn(data,k),get:k=>data[k],set:()=>false,snapshot:()=>({...data})});
let seed=0xa018722;function rnd(n){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)%n;}
const atoms=[null,false,true,0,-0,1,-1,Number.MAX_VALUE,Number.MIN_VALUE,1e-308,1e308,'','甲','😀','\ud800','\udfff','a'.repeat(2000),'a'.repeat(2001),[],{},Infinity,NaN];
const data={x:2,y:-0,z:null,s:'甲',flag:false,bad:['a'],__proto__:null};
const leaves=[...atoms.map(l),...Object.keys(data).map(r),r('missing'),{},null,{literal:1,ref:'x'},{ref:3}];
function gen(depth){if(!depth||rnd(4)===0)return leaves[rnd(leaves.length)];const op=EXPRESSION_OPS[rnd(EXPRESSION_OPS.length)],a=EXPRESSION_ARITY[op];return o(op,...Array.from({length:(typeof a==='number'?a:a.min+rnd(4))+(rnd(8)===0?1:0)},()=>gen(depth-1)));}
let total=0,compiled=0,valid=0;
function compare(expr,values=data){const expected=current(expr,view(values)),p=prepareExpression(expr);const got=p?p.evaluate(view(values)):{ok:false};assert.deepEqual(got,expected);total++;if(p)compiled++;if(got.ok)valid++;}
for(const op of EXPRESSION_OPS){const a=EXPRESSION_ARITY[op];const n=typeof a==='number'?a:a.min;for(const x of leaves)for(const y of leaves)compare(o(op,...Array.from({length:n},(_,i)=>i===0?x:y)));}
for(let i=0;i<16000;i++)compare(gen(1+rnd(6)));
let archived=0;
for(const f of readdirSync('tests/fixtures/egi-r3').filter(x=>x.endsWith('.json'))){const e=JSON.parse(readFileSync('tests/fixtures/egi-r3/'+f));function walk(n,inherited){if(!n||typeof n!=='object')return;const d={...inherited,...n.state};if(n.when!==undefined){compare(n.when,d);archived++;}for(const b of Object.values(n.bind??{})){if(b&&Object.hasOwn(b,'expression')){compare(b.expression,d);archived++;}}for(const c of n.children??[])walk(c,d);}walk(e.root,e.state??{});}
// A plan owns the compile-time snapshot, not mutable AST or authority.
const mutable=o('add',r('x'),l(2)),p=prepareExpression(mutable);mutable.args[1].literal=100;assert.deepEqual(p.evaluate(view({x:1})),{ok:true,value:3});assert.deepEqual(p.evaluate(view({x:5})),{ok:true,value:7});assert.deepEqual(p.evaluate(view({x:[]})),{ok:false});assert.deepEqual(p.dependencies,['x']);assert.throws(()=>p.dependencies.push('evil'));
assert.equal(prepareExpression({op:'min',args:new Array(2)}),undefined);assert.equal(prepareExpression(o('sum',...Array.from({length:8192},()=>l(1)))),undefined);assert.equal(prepareExpressionSet(new Array(513).fill(l(1))),undefined);
// Negative zero, invalid/missing, accessors, graph identity, constants, scope isolation.
const es=[r('x'),o('if',r('flag'),r('y'),l(7)),l(null),o('add',r('x'),r('x'))];
const a=prepareExpressionSet(es),b=prepareExpressionSet(es);
let v=a.update({x:0,flag:false,y:2});assert.equal(v.evaluated,4);const old=v.results;
v=a.update({x:-0,flag:false,y:2});assert.equal(v.evaluated,2);assert.ok(Object.is(v.results[0].value,-0));assert.ok(Object.is(old[0].value,0));assert.equal(v.results[2],old[2]);assert.throws(()=>{v.results[0].value=123});
const before=v.results;assert.throws(()=>a.update({get x(){throw Error('never invoke')},flag:false,y:3}),/snapshot property/);assert.equal(a.update({x:-0,flag:false,y:2}).results,before);
assert.deepEqual(b.update({x:9,flag:true,y:4}).results,[{ok:true,value:9},{ok:true,value:4},{ok:true,value:null},{ok:true,value:18}]);
assert.equal(a.update({x:-0,flag:false,y:2}).evaluated,0);assert.equal(a.update({x:[],flag:false,y:2}).evaluated,2);assert.equal(a.update({flag:false,y:2}).evaluated,0);assert.equal(a.update({x:null,flag:false,y:2}).evaluated,2);
// Eager branch: even a hidden branch's invalid dependency must invalidate.
assert.equal(a.update({x:null,flag:false}).results[1].ok,false);
// 120 synthetic bindings, 24 keys, 4096 frames with mixed mutation, invalid and no-change.
const keys=Array.from({length:24},(_,i)=>'k'+i);
const exprs=Array.from({length:120},(_,i)=>o('add',o('multiply',r(keys[i%24]),l(2)),o('subtract',r(keys[(i+1)%24]),l(i))));
const graph=prepareExpressionSet(exprs),state=Object.fromEntries(keys.map((k,i)=>[k,i]));
let evaluated=0,frames=4096;
for(let i=0;i<frames;i++){if(i%7!==0){const k=keys[rnd(keys.length)];const x=[rnd(100),null,-0,[],undefined][rnd(5)];if(x===undefined)delete state[k];else state[k]=x;}const actual=graph.update(state);assert.deepEqual(actual.results,exprs.map(e=>current(e,view(state))));evaluated+=actual.evaluated;}
// Local comparative timings include graph snapshot intake + result materialization.
function benchmark(mode){const s=Object.fromEntries(keys.map((k,i)=>[k,i]));const frames=Array.from({length:128},(_,i)=>{if(mode==='one')s[keys[i%24]]=i+100;if(mode==='all')for(const k of keys)s[k]=i;return {...s};});function run(graphMode){const g=graphMode?prepareExpressionSet(exprs):null;const t=performance.now();let sum=0;for(const state of frames){const local=view(state);const got=g?g.update(state).results:exprs.map(e=>current(e,local));sum+=got.length;}assert.equal(sum,128*120);return performance.now()-t;}for(let i=0;i<5;i++){run(false);run(true);}const a=[],b=[];for(let i=0;i<21;i++){if(i%2){b.push(run(true));a.push(run(false));}else{a.push(run(false));b.push(run(true));}}a.sort((x,y)=>x-y);b.sort((x,y)=>x-y);const start=performance.now();for(let i=0;i<100;i++)prepareExpressionSet(exprs);return {mode,frames:128,recursiveP50Ms:a[10],graphP50Ms:b[10],compileMeanMs:(performance.now()-start)/100};}
const result={mode:'REAL_TS_REFERENCE_NOT_RUST',total,compiled,valid,archived,graphFrames:frames,graphExpressions:exprs.length,graphKeys:keys.length,baselineEvaluations:frames*exprs.length,incrementalEvaluations:evaluated,benchmarks:['none','one','all'].map(benchmark),modelCalls:0};
mkdirSync('release/egi-r3-evidence/rs06',{recursive:true});writeFileSync('release/egi-r3-evidence/rs06/prepared-results.json',JSON.stringify(result,null,2)+'\n');console.log(result);
