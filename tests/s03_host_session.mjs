import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {K3HostSession} from '../src/wanshi/genui/k3Host.ts';
import {createLocalState} from '../src/wanshi/genui/state/index.ts';
import {indexComposition} from '../src/wanshi/genui/state/scope.ts';
const previous = process.env.R07_ROOT;
if (!previous) throw Error('R07_ROOT required: compare exact prior implementation');
const {syncK3Host: oracle} = await import(pathToFileURL(resolve(previous,'src/wanshi/genui/k3Host.ts')).href);
let reads=0, writes=[];
function panel(id,initial={},defaults=initial,{committed=true, observable=true}={}) {
 const values=structuredClone(defaults), listeners=new Set();
 const state={
  snapshot(){reads++;return structuredClone(values)},has:k=>Object.hasOwn(values,k),get:k=>structuredClone(values[k]),
  set(k,v){if(!Object.hasOwn(values,k)||typeof values[k]!==typeof v||Array.isArray(values[k])!==Array.isArray(v))return false;values[k]=structuredClone(v);writes.push([id,k,v]);for(const f of listeners)f();return true},
  ...(observable?{onSnapshotChange(f){listeners.add(f);return()=>listeners.delete(f)}}:{})
 };
 return {partial:{committed},spec:{root:{id},state:structuredClone(initial)},state,listenerCount:()=>listeners.size};
}
function paired(cap=3){
 const a=[],b=[], host=new K3HostSession(cap);
 function append(entries){const id=a.length;for(const groups of [a,b])groups.push({id,compositions:entries.map(args=>panel(...args))})}
 function check(label){
  writes=[];const old=oracle(a,cap),oldWrites=writes.slice();writes=[];const next=host.syncAppend(b),nextWrites=writes.slice();
  assert.deepEqual(next,old,label);assert.deepEqual(nextWrites,oldWrites,label+' seed order');
  assert.deepEqual(b.map(g=>g.compositions.map(p=>p.state.snapshot())),a.map(g=>g.compositions.map(p=>p.state.snapshot())),label+' values');
 }
 function edit(group,index,key,v){for(const g of [a,b])assert(g[group].compositions[index].state.set(key,v));}
 function reset(){host.reset();a.length=0;b.length=0;}
 return {a,b,host,append,check,edit,reset};
}
const p=paired();
p.append([['p.v1',{x:'old',arr:['a']},{x:'old',arr:['a'],flag:false}],['q.v1',{x:'q'}],['p.v2',{x:''}],['bad@2',{x:'bad'}]]);p.check('same group unauthorized / invalid ID');
p.append([['q.v2',{x:''}],['p.v3',{x:'',arr:[]},{x:'',arr:[],flag:false}],['p.v4',{x:''}],['q.v1',{x:'rejected'}]]);p.check('interleaved order / inherited keys / stale version');p.check('second pass placeholder state');p.check('stable pass');
p.edit(0,0,'x','changed draft');p.edit(1,1,'x','changed newer draft');p.append([['p.v5',{x:''}],['q.v3',{x:''}]]);p.check('cold state update plus new declarations');
p.append([['never.v1',{x:'x'},undefined,{committed:false}],['custom.v1',{x:'first'},undefined,{observable:false}]]);p.check('partial excluded / custom adapter');p.edit(3,1,'x','custom edit');p.append([['custom.v2',{x:''}]]);p.check('unobservable state refreshed');
const released=p.b[0].compositions[0];p.reset();assert.equal(released.listenerCount(),0);p.append([['p.v9',{x:''}]]);p.check('save scope reset: cannot inherit old save');
p.append([['p.v10',{x:'provisional'}]]);p.check('provisional composition seeded');p.host.reset();p.a.pop();p.b.pop();p.append([['p.v11',{x:''}]]);p.check('failed provisional turn rollback');p.host.reset();
console.log('PASS differential replay: authorization, chronological seeding, placeholders, drafts, custom adapters, branch/rollback and cleanup');
const roomSpec={schema:'wanshi-composition',version:1,state:{x:'old'},root:{type:'Column',id:'room.v1',children:[{type:'Input',props:{placeholder:'x'},bind:{value:{state:'x'}}}]}};
const room=createLocalState(roomSpec.state,undefined,undefined,{index:indexComposition(roomSpec),persist:false});
let updates=0;const release=room.onSnapshotChange(()=>updates++);const view=room.viewFor(roomSpec.root.children[0]);assert(view.set('x','new'));assert.equal(room.snapshot().x,'new');assert.equal(updates,1);assert(!view.set('x',3));assert.equal(updates,1);room.resetToInitials();assert.equal(room.snapshot().x,'old');assert.equal(updates,2);release();assert(room.set('x','after unsubscribe'));assert.equal(updates,2);
const flat=createLocalState({x:'a'});let flatChanges=0;const off=flat.onSnapshotChange(()=>flatChanges++);assert(flat.set('x','b'));assert(!flat.set('x',3));assert.equal(flatChanges,1);off();flat.set('x','c');assert.equal(flatChanges,1);
const rHost=new K3HostSession(),groups=[{id:1,compositions:[{spec:roomSpec,state:room}]}];rHost.syncAppend(groups);view.set('x','real draft');const newRoom=createLocalState({x:''},undefined,undefined,{persist:false});groups.push({id:2,compositions:[{spec:{root:{id:'room.v2'},state:{x:''}},state:newRoom}]});assert.equal(rHost.syncAppend(groups).seeded,1);assert.equal(newRoom.get('x'),'real draft');rHost.reset();
console.log('PASS actual flat and room state mutation path (plain-object Vue test adapter, not real Vue)');
// Deterministic mixed-history differential stress. Every pass compares stats,
// exact ordered seed writes and complete state; not just the last panel.
let rng=0x12345678;const random=n=>{rng=(Math.imul(rng,1664525)+1013904223)>>>0;return rng%n;};
const mixed=paired(7);
for(let step=0;step<160;step++){
 if(step&&step%31===0){const a=mixed.a.length-1;mixed.host.reset();mixed.a.splice(Math.max(0,a-1));mixed.b.splice(Math.max(0,a-1));mixed.check('rollback '+step);}
 if(mixed.a.length&&random(3)===0){const g=random(mixed.a.length),i=random(mixed.a[g].compositions.length);mixed.edit(g,i,'x','draft '+step);}
 const entries=Array.from({length:1+random(4)},()=>{const b='base'+random(9),v=1+random(28),x=random(3)?'':'text '+step;return [b+'.v'+v,{x},{x,flag:!!random(2),count:random(3)},{committed:!!random(5),observable:!!random(8)}];});
 mixed.append(entries);mixed.check('mixed '+step);if(random(4)===0)mixed.check('repeat '+step);
}
mixed.host.reset();console.log('PASS 160 deterministic mixed mutations, versions, repeated syncs and rollback; exact state/seed-order oracle');
// Shared mutable state, even across identities, is replayed in original order.
const sharedA=panel('a.v1',{x:'a'}),sharedB=panel('a.v1',{x:'a'});
const makeShared=initial=>[{id:1,compositions:[initial,panel('b.v1',{x:'b'})]},{id:2,compositions:[{...panel('b.v2',{x:''}),state:initial.state},panel('a.v2',{x:''})]}];
const sa=makeShared(sharedA),sb=makeShared(sharedB),sh=new K3HostSession();
for(let pass=0;pass<3;pass++){writes=[];const a=oracle(sa),aw=writes.slice();writes=[];const b=sh.syncAppend(sb);assert.deepEqual(a,b);assert.deepEqual(aw,writes);assert.deepEqual(sa.map(g=>g.compositions.map(e=>e.state.snapshot())),sb.map(g=>g.compositions.map(e=>e.state.snapshot())));}
sh.reset();console.log('PASS cross-identity shared state conservatively replayed');
function fixture(n){return Array.from({length:n},(_,i)=>({id:i,compositions:[panel('p'+i+'.v1',{x:'value '+i,arr:['a','b'],flag:false})]}))}
for(const n of [100,1000,3000,10000]){
 const times={old:[],next:[]};let count;
 for(let round=0;round<6;round++){
  const a=fixture(n),b=fixture(n),h=new K3HostSession();oracle(a);h.syncAppend(b);
  const aNew=Array.from({length:25},(_,i)=>({id:n+i,compositions:[panel(i===24?'p0.v2':'new'+i+'.v1',i===24?{x:''}:{x:'new'})]}));
  const bNew=Array.from({length:25},(_,i)=>({id:n+i,compositions:[panel(i===24?'p0.v2':'new'+i+'.v1',i===24?{x:''}:{x:'new'})]}));
  a[0].compositions[0].state.set('x','edited old');b[0].compositions[0].state.set('x','edited old');
  const run=(groups,tail,sync)=>{reads=0;const t=performance.now();let result;for(const g of tail){groups.push(g);result=sync(groups)}return {ms:performance.now()-t,reads,result}};
  let old,next;if(round%2===0){old=run(a,aNew,oracle);next=run(b,bNew,g=>h.syncAppend(g))}else{next=run(b,bNew,g=>h.syncAppend(g));old=run(a,aNew,oracle)}
  assert.deepEqual(next.result,old.result);assert.equal(b.at(-1).compositions[0].state.get('x'),'edited old');assert.equal(a.at(-1).compositions[0].state.get('x'),'edited old');
  assert.equal(next.reads,27);assert.equal(old.reads,25*n+325);count=[old.reads,next.reads];if(round){times.old.push(old.ms);times.next.push(next.ms)}h.reset();
 }
 const median=a=>a.sort((x,y)=>x-y)[2];console.log(JSON.stringify({history:n,appends:25,oldSnapshots:count[0],nextSnapshots:count[1],oldMs:median(times.old),nextMs:median(times.next),samples:times}));
}
// Same-base continuation stress: initial versions already contain their saved
// values. Each new version has a blank field and must inherit the prior one.
// Seed invalidation forces the last occurrence to replay on the next append.
for(const n of [100,1000,10000]){
 const times={old:[],next:[]};let count;
 for(let round=0;round<6;round++){
  const make=()=>Array.from({length:n},(_,i)=>({id:i,compositions:[panel('persistent.v'+(i+1),{x:'retained',flag:false})]}));
  const a=make(),b=make(),h=new K3HostSession();assert.deepEqual(oracle(a),h.syncAppend(b));
  const tail=()=>Array.from({length:25},(_,i)=>({id:n+i,compositions:[panel('persistent.v'+(n+i+1),{x:''})]}));
  const run=(groups,tail,sync)=>{reads=0;const t=performance.now();let result;for(const g of tail){groups.push(g);result=sync(groups);assert.equal(g.compositions[0].state.get('x'),'retained')}return {ms:performance.now()-t,reads,result}};
  const an=tail(),bn=tail();let old,next;if(round%2===0){old=run(a,an,oracle);next=run(b,bn,g=>h.syncAppend(g))}else{next=run(b,bn,g=>h.syncAppend(g));old=run(a,an,oracle)}
  assert.deepEqual(next.result,old.result);assert.equal(next.reads,49);assert.equal(old.reads,25*n+325);count=[old.reads,next.reads];if(round){times.old.push(old.ms);times.next.push(next.ms)}
  // An edit in the stable prefix must invalidate it; no stale checkpoint.
  a[0].compositions[0].state.set('x','old changed');b[0].compositions[0].state.set('x','old changed');const expected=oracle(a);reads=0;assert.deepEqual(h.syncAppend(b),expected);assert.equal(reads,n+25);h.reset();
 }
 const median=a=>a.sort((x,y)=>x-y)[2];console.log(JSON.stringify({sameBaseHistory:n,appends:25,oldSnapshots:count[0],nextSnapshots:count[1],oldMs:median(times.old),nextMs:median(times.next),samples:times}));
}
