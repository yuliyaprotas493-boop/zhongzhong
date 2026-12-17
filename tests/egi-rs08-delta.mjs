import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {mkdirSync,writeFileSync} from 'node:fs';
import {prepareSharedExpressionSet as next} from '../src/wanshi/genui/binding/index.ts';
import {prepareSharedExpressionSet as previous} from './fixtures/egi-rs08-rs07-binding.ts';
const ref=ref=>({ref}),lit=literal=>({literal}),op=(op,...args)=>({op,args});
let checks=0,frames=0,rejections=0;
const make=(count,keys)=>Array.from({length:count},(_,i)=>op('add',op('multiply',ref(keys[i%keys.length]),lit(2)),op('subtract',ref(keys[(i+1)%keys.length]),lit(i))));
const k24=Array.from({length:24},(_,i)=>'k'+i),k120=Array.from({length:120},(_,i)=>'k'+i);
function trace(keys,count,mode){const initial=Object.fromEntries(keys.map((k,i)=>[k,i]));const s={...initial},rows=[];for(let i=0;i<count;i++){let patch={};if(mode==='one')patch[keys[i%keys.length]]=i+1000;if(mode==='all')for(const k of keys)patch[k]=i+1000;if(mode==='invalid')patch[keys[i%keys.length]]=Math.floor(i/keys.length)%2===0?'坏值':i+1000;if(mode==='mixed'){const k=keys[i%keys.length];patch[k]=[undefined,null,-0,{},'😀',Infinity,12][i%7];}for(const [k,v] of Object.entries(patch)){if(v===undefined)delete s[k];else s[k]=v;}rows.push({snapshot:{...s},patch});}return {initial,rows};}
function compare(es,t){const a=previous(es),b=next(es),c=next(es);assert.deepEqual(b.update(t.initial),a.update(t.initial));assert.deepEqual(c.update(t.initial).results,a.update(t.initial).results);for(const {snapshot,patch} of t.rows){const x=a.update(snapshot),y=b.updatePatch(b.revision(),patch),z=c.update(snapshot);assert.deepEqual(y,x);assert.deepEqual(y,z);checks+=es.length;frames++;}}
for(const ks of [k24,k120])for(const mode of ['none','one','all','invalid','mixed'])compare(make(120,ks),trace(ks,1024,mode));
const g=next([ref('x'),ref('__proto__'),op('if',lit(false),ref('z'),lit(3))]);
function reject(fn){const rev=g.revision();assert.throws(fn);assert.equal(g.revision(),rev);rejections++;}
reject(()=>g.updatePatch(0,{x:1}));const init=g.update({x:2,z:null});
reject(()=>g.updatePatch(0,{x:3}));reject(()=>g.updatePatch(1,{x:3,unknown:9}));reject(()=>g.updatePatch(1,{x:3,get z(){throw Error('accessor read')}}));reject(()=>g.updatePatch(1,{[Symbol('x')]:1}));reject(()=>g.updatePatch(1,[]));
assert.equal(g.updatePatch(1,{}).results,init.results);const proto=Object.create(null);proto.__proto__='safe';assert.equal(g.updatePatch(2,proto).results[1].value,'safe');assert.equal(g.updatePatch(3,{z:undefined}).results[2].ok,false);assert.equal(init.results[0].value,2);assert.equal(init.results[1].ok,false);
// Disposal releases the graph even while the public handle remains reachable.
const hold=g.updatePatch(4,{x:9});g.dispose();g.dispose();assert.equal(hold.results[0].value,9);reject(()=>g.update({x:10}));reject(()=>g.updatePatch(5,{x:10}));
// Dispose and nested updates are rejected during input inspection.
const h=next([ref('x')]);h.update({x:1});const prox=new Proxy({x:2},{getOwnPropertyDescriptor(t,k){assert.throws(()=>h.dispose(),/Reentrant/);assert.throws(()=>h.update({x:3}),/Reentrant/);return Reflect.getOwnPropertyDescriptor(t,k);}});assert.equal(h.update(prox).results[0].value,2);
const boundary=[];for(const n of [8191,8192]){const es=[op('sum',...Array(n).fill(lit(1)))];const a=previous(es),b=next(es);assert.equal(!!a,!!b);boundary.push({args:n,accepted:!!b});if(b)assert.deepEqual(b.update({}),a.update({}));}for(const n of [8,9]){const es=Array(n).fill(op('sum',...Array(8191).fill(lit(1))));assert.equal(!!previous(es),!!next(es));boundary.push({roots:n,accepted:!!next(es)});}
function bench(label,es,keys,mode){const t=trace(keys,256,mode);function run(impl,delta){const g=impl(es);g.update(t.initial);const start=performance.now();let count=0;for(const {snapshot,patch} of t.rows){const f=delta?g.updatePatch(g.revision(),patch):g.update(snapshot);count+=f.results.length;}assert.equal(count,es.length*t.rows.length);return performance.now()-start;}for(let i=0;i<12;i++){run(previous,false);run(next,false);run(next,true);}const a=[],b=[],c=[];for(let i=0;i<31;i++){if(i%2){c.push(run(next,true));b.push(run(next,false));a.push(run(previous,false));}else{a.push(run(previous,false));b.push(run(next,false));c.push(run(next,true));}}for(const x of [a,b,c])x.sort((a,b)=>a-b);return {label,mode,frames:t.rows.length,dependencies:keys.length,rs07FullMs:a[15],rs08FullMs:b[15],rs08PatchMs:c[15],fullSpeedup:a[15]/b[15],patchSpeedup:a[15]/c[15]};}
const benchmarks=[];for(const ks of [k24,k120])for(const mode of ['none','one','all','invalid'])benchmarks.push(bench('keys'+ks.length,make(120,ks),ks,mode));
const data={mode:'TS_CANDIDATE_NOT_RUST',checks,frames,rejections,boundary,benchmarks};mkdirSync('release/egi-r3-evidence/rs08',{recursive:true});writeFileSync('release/egi-r3-evidence/rs08/delta-results.json',JSON.stringify(data,null,2)+'\n');console.log(JSON.stringify(data,null,2));
