import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { K3HostSession, sealPublishedPanels } from '../src/wanshi/genui/k3Host.ts';
import { renderComposition } from '../src/wanshi/genui/renderer/index.ts';
import { createLocalState } from '../src/wanshi/genui/state/index.ts';
import { createReceipt } from '../src/wanshi/genui/isolation/replay.ts';
globalThis.__RUST_GENUI_ENABLED__=false;
const envelope=(id,x)=>({schema:'wanshi-composition',version:1,state:{x},root:{type:'Column',id,children:[{type:'Slider',props:{name:'x',min:0,max:10,step:1},bind:{value:{state:'x'}}},{type:'Metric',props:{label:'结果'},bind:{value:{expression:{op:'multiply',args:[{ref:'x'},{literal:2}]}}}}]}});
const group=(id,entries,sealed=true)=>({id,compositions:sealed?sealPublishedPanels(entries):entries});
const panel=(id,x,mode='live')=>{const spec=envelope(id,x),result=renderComposition(spec,'error',{mode:'live',allowedIntents:[],isVisible:()=>true});assert.ok(result.ok,JSON.stringify(result));return {spec,state:result.state,vnode:result.vnode,continuationMode:mode};};
const find=(n,name)=>{if(!n||typeof n!=='object')return;if(n.type?.name===`Genui${name}`)return n;for(const c of (Array.isArray(n.children)?n.children:n.children?.default?.()??[])){const v=find(c,name);if(v)return v;}};
const p=panel('room.v1',3), groups=[group(1,[p])], host=new K3HostSession();
assert.equal(Object.isFrozen(groups[0].compositions),true);
assert.throws(()=>p.spec.root.id='other.v1',TypeError);assert.throws(()=>p.spec.state.x=9,TypeError);assert.throws(()=>p.state=undefined,TypeError);assert.throws(()=>groups[0].compositions.push(p),TypeError);
assert.equal(host.syncAppend(groups).livePanels,1);
const draw=p.vnode.type.setup();assert.equal(find(draw(),'Metric').props.value,6);
find(draw(),'Slider').props.onAction({component:'Slider',prop:'value',value:5,userInitiated:true});
assert.equal(find(draw(),'Metric').props.value,10);assert.equal(p.state.get('x'),5);assert.equal(p.spec.state.x,3);
assert.ok(Object.values(createReceipt(p.state).receipt.state).some(room=>room.x===5));
// No recovery metadata may become a cross-turn continuation source, even if
// a future recovery implementation supplies a model-authored root id.
const recovery={...panel('room.v2',9),isolatedRecovery:true};groups.push(group(2,[recovery]));
assert.equal(host.syncAppend(groups).continued,0);
const p3=panel('room.v3',0);groups.push(group(3,[p3]));
// Numeric zero is not the empty placeholder, so use an explicit empty string
// for the continuation proof below instead of changing numeric semantics.
assert.equal(host.syncAppend(groups).continued,1);assert.equal(p3.state.get('x'),0);host.reset();
const textPanel=(id,x,mode='live')=>({spec:{root:{id},state:{x}},state:createLocalState({x},undefined,undefined,{persist:false}),continuationMode:mode});
const live=textPanel('story.v1','初值'), history=[group(1,[live])];const k=new K3HostSession();k.syncAppend(history);live.state.set('x','玩家草稿');
history.push(group(2,[{...textPanel('story.v2','伪造'),isolatedRecovery:true}]));assert.equal(k.syncAppend(history).continued,0);
const next=textPanel('story.v3','');history.push(group(3,[next]));assert.equal(k.syncAppend(history).seeded,1);assert.equal(next.state.get('x'),'玩家草稿');
next.state.set('x','');const after=textPanel('story.v4','');history.push(group(4,[after]));k.syncAppend(history);assert.equal(after.state.get('x'),'');
// Replacing or removing a sealed historical collection invalidates the
// complete chain; reset does not preserve any old subscription authority.
history[0].compositions=sealPublishedPanels([textPanel('other.v1','changed','replay')]);assert.equal(k.syncAppend(history).livePanels,2);history.splice(1,3);assert.equal(k.syncAppend(history).livePanels,1);k.reset();
const arrays={spec:{root:{id:'array.v1'},state:{x:['a']}},state:createLocalState({x:['a']},undefined,undefined,{persist:false})};sealPublishedPanels([arrays]);assert.throws(()=>arrays.spec.state.x.push('b'),TypeError);assert.ok(arrays.state.set('x',['b']));assert.deepEqual(arrays.spec.state.x,['a']);
// Unknown mutable callers still detect in-place changes and are compared to
// a fresh registry, not silently treated as immutable by array identity.
const mutable=new K3HostSession();const a=textPanel('a.v1','old','replay'), b=textPanel('a.v2','','replay');const mg=[group(1,[a],false),group(2,[b],false)];assert.equal(mutable.syncAppend(mg).continued,1);b.committed=false;assert.equal(mutable.syncAppend(mg).continued,0);b.committed=true;assert.equal(mutable.syncAppend(mg).continued,1);a.spec.root.id='other.v1';assert.equal(mutable.syncAppend(mg).continued,0);mutable.reset();
// Compare the same structural sync path on sealed vs mutable inputs. Counts
// and real snapshot reads must agree; timing is diagnostic, not a flaky gate.
let reads=0;
const N=10000, rounds=30;
const make=(i)=>{const initial=Object.fromEntries(Array.from({length:12},(_,j)=>['v'+j,'字'.repeat(20)+i]));return {spec:{root:{id:'p'+i+'.v1'},state:initial},state:{snapshot(){reads++;return {...initial}},get:k=>initial[k],has:k=>Object.hasOwn(initial,k),set:()=>false,onSnapshotChange:()=>()=>{}},continuationMode:'replay'};};
function bench(sealed){const h=new K3HostSession(), gs=Array.from({length:N},(_,i)=>group(i,[make(i)],sealed));h.syncAppend(gs);reads=0;const start=performance.now();let result;for(let i=0;i<rounds;i++){gs.push(group(N+i,[make(N+i)],sealed));result=h.syncAppend(gs);}const ms=performance.now()-start;const count=reads;h.reset();return {ms,count,result};}
const base=bench(false),fast=bench(true);assert.deepEqual(base.result,fast.result);assert.equal(base.count,rounds);assert.equal(fast.count,rounds);
console.log(JSON.stringify({history:N,appends:rounds,mutableMs:base.ms,sealedMs:fast.ms,ratio:base.ms/fast.ms,snapshotReads:fast.count}));
console.log('PASS Omega08: sealed declarations, actual renderer local update, recovery continuation exclusion, live draft propagation, mutable structural invalidation, reset, historical parity.');
