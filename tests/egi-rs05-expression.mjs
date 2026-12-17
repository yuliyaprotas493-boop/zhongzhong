// Frozen RS04 arithmetic semantics vs the single-evaluation RS05 API.
// No Vue, fake Rust, or model calls required. JSON-compatible expression input.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,mkdirSync,writeFileSync} from 'node:fs';
import {evaluateExpression as old,readBinding as oldBinding} from './fixtures/egi-rs05/rs04-binding.ts';
import {tryEvaluateExpression, evaluateExpression,readBinding} from '../src/wanshi/genui/binding/index.ts';
import {EXPRESSION_OPS,EXPRESSION_ARITY} from '../src/wanshi/genui/schema/composition.ts';
const sentinel='__invalid_expression_fallback__';
const values={n:2,zero:0,negative:-0,s:'甲',null:null,b:false,arr:['a','b'],sentinel};
function local(data=values){let reads=0,hasCalls=0;return {has(k){hasCalls++;return Object.hasOwn(data,k)},get(k){reads++;return data[k]},set(){throw Error('read-only')},snapshot(){throw Error('no snapshot needed')},counts:()=>({reads,hasCalls})}}
const l=literal=>({literal}),r=ref=>({ref}),o=(op,...args)=>({op,args});
let seed=0x9a17cc3;const rnd=n=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n;
const literals=[null,false,true,0,-0,1,-1,Number.MAX_VALUE,Number.MIN_VALUE,1e-308,1e308,'','甲','😀','\ud800','\udfff',sentinel,'__invalid_when_fallback__','a'.repeat(2000),'a'.repeat(2001),[],{},Infinity,NaN];
const leaves=[...literals.map(l),...Object.keys(values).map(r),r('missing'),{},null,{literal:1,ref:'n'}, {ref:3}];
function gen(depth){if(!depth||rnd(4)===0)return leaves[rnd(leaves.length)];const op=EXPRESSION_OPS[rnd(EXPRESSION_OPS.length)],a=EXPRESSION_ARITY[op];const arity=typeof a==='number'?a:a.min+rnd(4);return o(op,...Array.from({length:arity+(rnd(8)===0?1:0)},()=>gen(depth-1)))}
const golden=[
 [l(null),{ok:true,value:null}], [l(sentinel),{ok:true,value:sentinel}], [r('missing'),{ok:false}], [r('arr'),{ok:false}],
 [o('if',l(true),l(7),o('divide',l(1),l(0))),{ok:false}], // eager branch semantics retained
 [o('and',l(false),r('missing')),{ok:false}], [o('or',l(true),r('missing')),{ok:false}],
 [o('if',l('x'),l(null),l('y')),{ok:true,value:null}], [o('clamp',l(4),l(6),l(2)),{ok:true,value:2}],
 [o('eq',l(0),l(false)),{ok:true,value:false}], [o('eq',l(-0),l(0)),{ok:true,value:true}],
 [o('lt',l('😀'),l('\uffff')),{ok:true,value:true}], // UTF-16, not UTF-8 ordering
 [o('divide',l(1),l(-0)),{ok:false}], [o('add',l(1e308),l(1e308)),{ok:false}],
 [o('min',l(0),l(-0)),{ok:true,value:-0}], [o('max',l(-0),l(0)),{ok:true,value:0}],
 [o('sum',l(1e16),l(1),l(-1e16)),{ok:true,value:0}], // left fold, no algebraic reassociation
 [o('multiply',l(1e308),l(1e308),l(0)),{ok:false}], [o('not',l(null)),{ok:true,value:true}]
];
for(const [expr,expect] of golden)assert.deepEqual(tryEvaluateExpression(expr,local()),expect);
// Strict result API also rejects non-JSON sparse operands yielding NaN/undefined.
assert.deepEqual(tryEvaluateExpression({op:'min',args:new Array(2)},local()),{ok:false});
assert.deepEqual(tryEvaluateExpression({op:'if',args:[l(true),,l(2)]},local()),{ok:false});

const cases=[...golden.map(x=>x[0]),...leaves];
for(const op of EXPRESSION_OPS){const a=EXPRESSION_ARITY[op];const n=typeof a==='number'?a:a.min;for(const x of leaves)for(const y of leaves){cases.push(o(op,...Array.from({length:n},(_,i)=>i===0?x:y)));}}
for(let i=0;i<10000;i++)cases.push(gen(1+rnd(6)));
let deep=l(true);for(let i=0;i<15;i++){deep=o('not',deep);cases.push(deep)}
let valid=0,invalid=0,oldReads=0,newReads=0;
function compare(expr,data=values){const a=local(data),b=local(data);const x=old(expr,a,null),y=old(expr,a,sentinel),got=tryEvaluateExpression(expr,b);const expected=x===y?{ok:true,value:x}:{ok:false};assert.deepEqual(got,expected);assert.deepEqual(evaluateExpression(expr,local(data),sentinel),y);assert.deepEqual(readBinding({expression:expr},local(data),null),oldBinding({expression:expr},local(data),null));if(got.ok)valid++;else invalid++;oldReads+=a.counts().reads;newReads+=b.counts().reads;}
for(const e of cases)compare(e);
// Historical compositions: collect expression bindings and when, with the
// ancestor-room state values used by the frozen evaluator (not render tests).
let archiveExpressions=0;
for(const file of readdirSync('tests/fixtures/egi-r3').filter(f=>f.endsWith('.json'))){const env=JSON.parse(readFileSync('tests/fixtures/egi-r3/'+file,'utf8'));function visit(node,inherited){if(!node||typeof node!=='object')return;const data={...inherited,...node.state};if(node.when!==undefined){compare(node.when,data);archiveExpressions++}for(const b of Object.values(node.bind??{})){if(b&&Object.hasOwn(b,'expression')){compare(b.expression,data);archiveExpressions++}}for(const c of node.children??[])visit(c,data)}visit(env.root,env.state??{})}
assert.equal(oldReads,2*newReads);assert.ok(newReads>0);
const result={mode:'REAL_TYPESCRIPT_EVALUATOR_NO_VUE',golden:golden.length,operators:EXPRESSION_OPS.length,cases:cases.length,archiveExpressions,valid,invalid,oldReads,newReads,modelCalls:0};
mkdirSync('release/egi-r3-evidence/rs05',{recursive:true});writeFileSync('release/egi-r3-evidence/rs05/expression-results.json',JSON.stringify(result,null,2)+'\n');console.log(result);
