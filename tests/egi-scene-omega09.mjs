import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {K3HostSession,sealPublishedPanels} from '../src/wanshi/genui/k3Host.ts';
import {createLocalState} from '../src/wanshi/genui/state/index.ts';
const panel=(id,x,mode='replay')=>({spec:{root:{id},state:{x}},state:createLocalState({x},undefined,undefined,{persist:false}),continuationMode:mode});
const group=(id,entries)=>({id,compositions:sealPublishedPanels(entries)});
// Identical production state behavior under the host-owned publication contract.
const h=new K3HostSession(), a=panel('room.v1','old','live');
let groups=[group(1,[a])];h.syncAppend(groups);a.state.set('x','player draft');
const b=panel('room.v2','','live');groups.push(group(2,[b]));
assert.equal(h.syncPublishedAppend(groups).seeded,1);assert.equal(b.state.get('x'),'player draft');
b.state.set('x','');const c=panel('room.v3','','live');groups.push(group(3,[c]));h.syncPublishedAppend(groups);assert.equal(c.state.get('x'),'');
// The already-counted tail can change from an empty user group into a panel.
groups.push({id:4});h.syncPublishedAppend(groups);groups.at(-1).compositions=sealPublishedPanels([panel('room.v4','tail')]);assert.equal(h.syncPublishedAppend(groups).continued,3);
// External mutations use the original full-verification API. App resets on rollback.
groups[0]=group(1,[panel('other.v1','replacement')]);assert.equal(h.syncAppend(groups).continued,2);
h.reset();groups.splice(1,3);assert.equal(h.syncPublishedAppend(groups).archived,1);h.reset();
// Mutable input, array replacement, tail substitution and truncation all fall back.
const mutable=[{id:1,compositions:[panel('a.v1','old')]}];h.syncPublishedAppend(mutable);mutable[0].compositions[0].spec.root.id='b.v1';mutable.push(group(2,[panel('b.v2','new')]));assert.equal(h.syncPublishedAppend(mutable).continued,1);h.reset();
let gs=[group(1,[panel('a.v1','old')]),group(2,[panel('a.v2','new')])];h.syncAppend(gs);gs[1]=group(2,[panel('b.v1','new')]);assert.equal(h.syncPublishedAppend(gs).continued,0);gs.pop();assert.equal(h.syncPublishedAppend(gs).archived,1);gs=[group(1,[panel('a.v1','old')]),group(2,[panel('a.v2','new')])];assert.equal(h.syncPublishedAppend(gs).continued,1);h.reset();
// Randomized app-owned lifecycle replay versus the fully checked implementation.
let seed=12345;const rand=n=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n;
const full=new K3HostSession(), fast=new K3HostSession();let left=[],right=[];
for(let i=0;i<500;i++){
 const op=rand(10);
 if(op===0&&left.length){full.reset();fast.reset();left.splice(rand(left.length));right.length=left.length;}
 else if(op===1&&left.length){const id='p'+rand(7)+'.v'+(1+rand(12));left[left.length-1]=group(i,[panel(id,'text')]);right[right.length-1]=group(i,[panel(id,'text')]);}
 else {const id='p'+rand(7)+'.v'+(1+rand(12));const x='value'+i;left.push(group(i,[panel(id,x)]));right.push(group(i,[panel(id,x)]));}
 assert.deepEqual(full.syncAppend(left),fast.syncPublishedAppend(right),'publication parity at '+i);
}
full.reset();fast.reset();
// Deterministic work count rather than timing as a correctness gate.
const N=10000, rounds=100;
function bench(useFast){let indexedReads=0,snapshots=0;const make=(i)=>{const p=panel('item'+i+'.v1','value'+i);const s=p.state;const snap=s.snapshot.bind(s);s.snapshot=()=>{snapshots++;return snap();};return group(i,[p]);};
 const arr=Array.from({length:N},(_,i)=>make(i));const observed=new Proxy(arr,{get(target,key,receiver){if(typeof key==='string'&&/^\d+$/.test(key))indexedReads++;return Reflect.get(target,key,receiver);}});const host=new K3HostSession();host.syncAppend(observed);indexedReads=snapshots=0;const t=performance.now();let result;
 for(let i=0;i<rounds;i++){arr.push(make(N+i));result=useFast?host.syncPublishedAppend(observed):host.syncAppend(observed);}
 const ms=performance.now()-t;host.reset();return {ms,indexedReads,snapshots,result};}
const base=bench(false),optimized=bench(true);assert.deepEqual(base.result,optimized.result);assert.equal(base.snapshots,rounds);assert.equal(optimized.snapshots,rounds);assert.ok(optimized.indexedReads<=rounds*5);assert.ok(base.indexedReads>=N*rounds);
console.log(JSON.stringify({history:N,appends:rounds,fullReads:base.indexedReads,appendReads:optimized.indexedReads,fullMs:base.ms,appendMs:optimized.ms,ratio:base.ms/optimized.ms,snapshots:optimized.snapshots}));
console.log('PASS Omega09: host-owned tail append, actual state seeding, full-path fallback, reset/rollback, 500 randomized publication transitions, bounded historical group access.');
