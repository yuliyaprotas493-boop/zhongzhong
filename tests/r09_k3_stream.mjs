// Actual K3, room-state, receipt and stream modules. Plain-object Vue loader only.
import assert from 'node:assert/strict';
import {K3HostSession} from '../src/wanshi/genui/k3Host.ts';
import {parsePanelId} from '../src/wanshi/genui/k3Kernel.ts';
import {createLocalState,validComponentId} from '../src/wanshi/genui/state/index.ts';
import {indexComposition} from '../src/wanshi/genui/state/scope.ts';
import {createReceipt,replay} from '../src/wanshi/genui/isolation/replay.ts';
import {ToolCallAccumulator} from '../src/wanshi/core/kernel/stream.ts';
import {ROOT_ADDR} from '../src/wanshi/genui/state/keys.ts';
const spec=(id,x)=>({schema:'wanshi-composition',version:1,state:{x},root:{type:'Column',id,children:[{type:'Input',props:{name:'x'},bind:{value:{state:'x'}}}]}});
const mk=(s,opts={})=>createLocalState(s.state,undefined,undefined,{index:indexComposition(s),persist:false,...opts});
const panel=(id,x,mode='live')=>{const s=spec(id,x);return {spec:s,state:mk(s),continuationMode:mode}};
let h=new K3HostSession(), a=panel('a.v1','old'), b=panel('a.v2','');b.committed=false;
let groups=[{id:1,compositions:[a]},{id:2,compositions:[b]}];
assert.equal(h.syncAppend(groups).continued,0);b.committed=true;assert.equal(h.syncAppend(groups).continued,1);assert.equal(b.state.get('x'),'old');h.reset();
console.log('PASS in-place commit automatically invalidates');
h=new K3HostSession();a=panel('a.v1','old');groups=[{id:1,compositions:[]},{id:2,compositions:[]}];h.syncAppend(groups);groups[0].compositions.push(a);b=panel('a.v2','');groups[1].compositions.push(b);assert.equal(h.syncAppend(groups).continued,1);assert.equal(b.state.get('x'),'old');h.reset();
console.log('PASS historical-group insertion automatically invalidates');
h=new K3HostSession();a=panel('a.v1','old');b=panel('a.v2','','replay');const before=createReceipt(b.state).receipt;groups=[{id:1,compositions:[a]},{id:2,compositions:[b]}];h.syncAppend(groups);assert.equal(b.state.get('x'),'');assert.deepEqual(createReceipt(b.state).receipt,before);let c=panel('a.v3','');groups.push({id:3,compositions:[c]});h.syncAppend(groups);assert.equal(c.state.get('x'),'');h.reset();
console.log('PASS replay empty value immutable and authoritative for next continuation');
h=new K3HostSession();a=panel('a.v1','old');b=panel('a.v2','');groups=[{id:1,compositions:[a]},{id:2,compositions:[b]}];h.syncAppend(groups);assert.equal(b.state.get('x'),'old');const receipt=createReceipt(b.state).receipt;assert.equal(receipt.state[ROOT_ADDR].x,'old');assert.deepEqual(replay(indexComposition(b.spec),receipt).state.snapshotRooms(),b.state.snapshotRooms());b.state.set('x','');c=panel('a.v3','');groups.push({id:3,compositions:[c]});h.syncAppend(groups);assert.equal(b.state.get('x'),'');assert.equal(c.state.get('x'),'');h.reset();
console.log('PASS post-seed receipt replay and deliberate clear preserved');
h=new K3HostSession();a=panel('a.v1','old');b=panel('a.v2','default');b.state.set('x','');h.syncAppend([{id:1,compositions:[a]},{id:2,compositions:[b]}]);assert.equal(b.state.get('x'),'');h.reset();console.log('PASS explicit local blank before first synchronization');
// Stored receipt as a live base, actual draft wins (including an empty draft).
const s=spec('p.v2','default'), idx=indexComposition(s), st=mk(s);st.set('x','stored');const saved=createReceipt(st).receipt;
const data=new Map(), storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)},scope={saveId:'s',messageId:'2',fenceIndex:0};
const reopen=()=>createLocalState(s.state,scope,storage,{index:idx,restore:saved.state,restoreHash:saved.stateHash,preferDraft:true});
let live=reopen();assert.equal(live.get('x'),'stored');live.set('x','');assert.equal(reopen().get('x'),'');console.log('PASS live reopen receipt fallback and explicit empty draft priority');
for(const id of ['a.v0','a.v01','a.v9007199254740992','a.v'+'9'.repeat(400),'a@2']){assert.equal(parsePanelId(id),null);assert.equal(validComponentId(id),false)}
for(const id of ['a','a.v1','a.v9007199254740991']){assert(parsePanelId(id));assert(validComponentId(id))}console.log('PASS bounded canonical version validation');
// Exhaustively merge the fragments of two tools, preserving each tool's own order.
const aa=[{index:0,id:'a',name:'qu',args:'{"id":'},{index:0,name:'ery',args:'1'},{index:0,args:'}'}],bb=[{index:1,id:'b',name:'query',args:'{'},{index:1,args:'}'}];let cases=0;
function interleave(a,b,prefix=[]){if(!a.length&&!b.length){const x=new ToolCallAccumulator();for(const d of prefix)assert.deepEqual(x.add(d),[]);assert.deepEqual(x.finish().map(c=>[c.id,c.name,c.args]),[['a','query','{"id":1}'],['b','query','{}']]);assert.deepEqual(x.finish(),[]);assert.throws(()=>x.add({index:0,args:'x'}),/after finish/);cases++;return}if(a.length)interleave(a.slice(1),b,[...prefix,a[0]]);if(b.length)interleave(a,b.slice(1),[...prefix,b[0]])}interleave(aa,bb);console.log('PASS '+cases+' legal interleavings, no premature done');
const malformed=new ToolCallAccumulator();assert.throws(()=>malformed.add({index:-1}),/index/);malformed.add({index:0,id:'a',name:'q'});assert.throws(()=>malformed.add({index:0,id:'b'}),/changed/);malformed.add({index:1,id:'a',name:'q'});assert.throws(()=>malformed.finish(),/duplicate/);const unnamed=new ToolCallAccumulator();unnamed.add({index:0,args:'{}'});assert.throws(()=>unnamed.finish(),/name missing/);console.log('PASS malformed indices, changed and duplicate IDs, missing name, late delta');
// Structural change randomized oracle: all replay-only; compare counts with fresh registry.
let rng=0x8452;const rnd=n=>(rng=(Math.imul(rng,1664525)+1013904223)>>>0)%n;
h=new K3HostSession();groups=[];for(let i=0;i<180;i++){if(!groups.length||rnd(4)===0)groups.push({id:i,compositions:[panel('p'+rnd(7)+'.v'+(1+rnd(19)),'','replay')]});else{const g=groups[rnd(groups.length)];if(!g.compositions.length||rnd(3)===0)g.compositions.push(panel('p'+rnd(7)+'.v'+(1+rnd(19)),'','replay'));else if(rnd(2))g.compositions[rnd(g.compositions.length)].committed=!!rnd(2);else g.compositions.splice(rnd(g.compositions.length),1)}const oracle=new K3HostSession();assert.deepEqual(h.syncAppend(groups),oracle.syncAppend(groups));oracle.reset()}h.reset();console.log('PASS 180 deterministic randomized structural mutations vs fresh registry');
// Stable-history measurement: count real state snapshot reads, not whole-system latency.
let reads=0;const make=(id,x)=>{let vals={x};const ls=new Set();return {spec:{root:{id},state:{x}},state:{snapshot(){reads++;return {...vals}},has:k=>Object.hasOwn(vals,k),get:k=>vals[k],set(k,v){vals[k]=v;for(const l of ls)l();return true},onSnapshotChange(l){ls.add(l);return ()=>ls.delete(l)}}}};
h=new K3HostSession();groups=Array.from({length:10000},(_,i)=>({id:i,compositions:[make('p'+i+'.v1','old')]}));h.syncAppend(groups);groups[0].compositions[0].state.set('x','edited old');reads=0;let t=performance.now();for(let i=0;i<25;i++){groups.push({id:10000+i,compositions:[make(i===24?'p0.v2':'q'+i+'.v1',i===24?'':'new')]});h.syncAppend(groups)}assert.equal(groups.at(-1).compositions[0].state.get('x'),'edited old');assert.equal(reads,27);console.log(JSON.stringify({history:10000,appends:25,snapshotReads:reads,ms:performance.now()-t,structuralScan:'O(N)'}));h.reset();
