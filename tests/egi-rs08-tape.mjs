// Reference only. No Rust or production renderer claims.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {mkdirSync,writeFileSync,readFileSync,readdirSync} from 'node:fs';
import {prepareSharedExpressionSet as shared,tryEvaluateExpression as current} from '../src/wanshi/genui/binding/index.ts';
import {prepareSharedExpressionSet as old} from './fixtures/egi-rs08-rs07-binding.ts';
import {EXPRESSION_OPS,EXPRESSION_ARITY} from '../src/wanshi/genui/schema/composition.ts';
const l=literal=>({literal}),r=ref=>({ref}),o=(op,...args)=>({op,args});
const view=data=>({has:k=>Object.hasOwn(data,k),get:k=>data[k],set:()=>false,snapshot:()=>({...data})});
let seed=0x8a39197;function rnd(n){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return(seed>>>0)%n;}
let checks=0,graphFrames=0;
function testGraph(exprs,frames){const a=old(exprs),b=shared(exprs);assert.ok(a&&b);let ops=0,changes=0,oldEvaluated=0;for(const s of frames){const x=a.update(s),y=b.update(s);assert.deepEqual(y.results,x.results);assert.deepEqual(y.results,exprs.map(e=>current(e,view(s))));assert.equal(y.changed,x.changed);checks+=exprs.length;graphFrames++;ops+=y.operatorsExecuted;changes+=y.outputChanges;oldEvaluated+=x.operatorsExecuted;}return {instructions:b.instructions,nodes:b.nodes,oldEvaluated,operatorsExecuted:ops,outputChanges:changes};}
const atoms=[null,false,true,0,-0,1,-1,Number.MAX_VALUE,Number.MIN_VALUE,1e-308,1e308,'','甲','😀','\ud800','\udfff','a'.repeat(2000)];
const values=[...atoms,[],{},undefined,NaN,Infinity,'b'.repeat(2001)];
const keys=Array.from({length:24},(_,i)=>'k'+i);
const leaves=[...atoms.map(l),...keys.map(r),r('missing'),r('__proto__'),r('constructor')];
function gen(depth){if(!depth||rnd(4)===0)return leaves[rnd(leaves.length)];const op=EXPRESSION_OPS[rnd(EXPRESSION_OPS.length)],a=EXPRESSION_ARITY[op];return o(op,...Array.from({length:typeof a==='number'?a:a.min+rnd(4)},()=>gen(depth-1)));}
for(let i=0;i<160;i++){const pool=Array.from({length:12},()=>gen(1+rnd(4)));const es=[...pool,...pool.map(x=>o('if',r('k0'),x,pool[rnd(pool.length)])),...pool.slice(0,4)];const s=Object.create(null);for(const k of [...keys,'__proto__','constructor'])s[k]=values[rnd(values.length)];const frames=Array.from({length:32},()=>{for(let k=0;k<3;k++){const key=[...keys,'__proto__','constructor'][rnd(26)];const v=values[rnd(values.length)];if(v===undefined)delete s[key];else s[key]=v;}return {...s};});testGraph(es,frames);}
let archived=0;
for(const f of readdirSync('tests/fixtures/egi-r3').filter(x=>x.endsWith('.json'))){const e=JSON.parse(readFileSync('tests/fixtures/egi-r3/'+f));function walk(n,inherited){if(!n||typeof n!=='object')return;const d={...inherited,...n.state},expr=[];if(n.when!==undefined)expr.push(n.when);for(const b of Object.values(n.bind??{}))if(b&&Object.hasOwn(b,'expression'))expr.push(b.expression);if(expr.length){testGraph(expr,[d]);archived+=expr.length;}for(const c of n.children??[])walk(c,d);}walk(e.root,e.state??{});}
// Alias and state lifetime; negative zero and eager invalid branches.
const e=o('multiply',r('x'),l(-0));const es=[e,e,o('multiply',r('x'),l(0)),o('if',l(false),r('bad'),l(3)),o('min',r('x'),l(10)),o('add',o('min',r('x'),l(10)),l(2))];
const a=shared(es),b=shared(es);let first=a.update({x:15,bad:null});assert.ok(Object.is(first.results[0].value,-0));assert.ok(Object.is(first.results[2].value,0));assert.equal(first.results[0],first.results[1]);assert.equal(first.results[3].value,3);assert.equal(first.results[5].value,12);assert.throws(()=>{first.results[0].value=99});
let second=a.update({x:16,bad:null});assert.equal(second.results,first.results);assert.equal(second.operatorsExecuted,3);assert.equal(second.outputChanges,0);assert.equal(a.update({x:16,bad:null}).operatorsExecuted,0);assert.equal(a.update({x:16,bad:null}).results,first.results);
assert.throws(()=>a.update({x:20,get bad(){throw Error('never')} }),/snapshot property/);assert.equal(a.update({x:16,bad:null}).results,first.results);
assert.equal(a.update({x:16}).results[3].ok,false);assert.equal(b.update({x:-2,bad:null}).results[5].value,0);assert.equal(first.results[5].value,12);
const ast=o('add',r('x'),l(1));const detached=shared([ast]);ast.args[1].literal=99;assert.deepEqual(detached.update({x:2}).results,[{ok:true,value:3}]);
assert.equal(shared([o('add',l(1))]),undefined);assert.equal(shared(new Array(513).fill(l(1))),undefined);assert.equal(shared([{op:'min',args:new Array(2)}]),undefined);assert.deepEqual(shared([]).update({}).results,[]);
// Explicit operation order and typed identity cannot be erased by interning.
testGraph([o('add',l(1e308),l(-1e308),l(1)),o('add',l(1),l(1e308),l(-1e308)),o('eq',l('1'),l(1)),o('lt',l('\ud800'),l('\udfff')),o('multiply',l(-0),l(1)),o('multiply',l(0),l(1))],[{}]);
const exprs=Array.from({length:120},(_,i)=>o('add',o('multiply',r(keys[i%24]),l(2)),o('subtract',r(keys[(i+1)%24]),l(i))));
const state=Object.fromEntries(keys.map((k,i)=>[k,i]));const trace=Array.from({length:4096},(_,i)=>{if(i%7!==0){const k=keys[rnd(keys.length)];const v=[rnd(100),null,-0,[],undefined][rnd(5)];if(v===undefined)delete state[k];else state[k]=v;}return {...state};});const pressure=testGraph(exprs,trace);
// Direct RS06/RS07 benchmark same frames, all result checks performed before timing.
const unique=Array.from({length:120},(_,i)=>o('add',o('multiply',r(keys[i%24]),l(i+1)),o('subtract',r(keys[(i+1)%24]),l(i+1000))));
const duplicate=Array.from({length:120},(_,i)=>exprs[i%6]);
function benchmark(label,exprs,mode){const s=Object.fromEntries(keys.map((k,i)=>[k,i]));const frames=Array.from({length:128},(_,i)=>{if(mode==='one')s[keys[i%24]]=i+100;if(mode==='all')for(const k of keys)s[k]=i;return {...s};});testGraph(exprs,frames);function run(impl){const g=impl(exprs);const t=performance.now();let sum=0;for(const s of frames){const got=g.update(s).results;sum+=got.length;}assert.equal(sum,128*120);return performance.now()-t;}for(let i=0;i<12;i++){run(old);run(shared);}const a=[],b=[];for(let i=0;i<31;i++){if(i%2){b.push(run(shared));a.push(run(old));}else{a.push(run(old));b.push(run(shared));}}a.sort((x,y)=>x-y);b.sort((x,y)=>x-y);function compile(impl){const t=performance.now();for(let i=0;i<100;i++)impl(exprs);return(performance.now()-t)/100;}return {label,mode,frames:128,rs07P50Ms:a[15],rs08P50Ms:b[15],speedup:a[15]/b[15],rs07CompileMeanMs:compile(old),rs08CompileMeanMs:compile(shared),nodes:shared(exprs).nodes,instructions:shared(exprs).instructions};}
const benchmarks=[];for(const [label,e] of [['rs06',exprs],['unique',unique],['duplicate',duplicate]])for(const mode of ['none','one','all'])benchmarks.push(benchmark(label,e,mode));
const result={mode:'REAL_TS_REFERENCE_NOT_RUST',checks,graphFrames,archived,pressure,benchmarks,modelCalls:0};mkdirSync('release/egi-r3-evidence/rs08',{recursive:true});writeFileSync('release/egi-r3-evidence/rs08/results.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
