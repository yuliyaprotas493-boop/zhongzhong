// R05 physical-record production integration. No Vue or browser claims.
// Candidate uses real saveIdb codec via only the multi-store test backend.
// Baseline uses R04's existing v1 test port for ordinary writes.
import assert from 'node:assert/strict';
const root=process.env.S01_SOURCE_ROOT ? new URL('file://'+process.env.S01_SOURCE_ROOT.replace(/\/$/,'')+'/') : new URL('../',import.meta.url);
const load=p=>import(new URL('src/wanshi/'+p,root));
const s=await load('core/storage.ts');
const dbmod=await load('core/saveIdb.ts');
const life=await load('core/lifeRequest.ts');
const {newGameState}=await load('types.ts');
const {currentSaveEnvelope}=await load('core/saveEnvelope.ts');
const baseline=process.argv.includes('--baseline');
// Real events enter the legacy log and its pending mirror together. A detached draft is
// intentionally discarded by the save guard and cannot stand in for a committed event.
const {appendEvent}=await load('core/eventLog.ts');
function addEvent(state, fields) {
 const result=appendEvent(state,{...fields,kind:'world'});
 assert.equal(result.ok,true,result.reason);
 assert.ok(!result.deduped);
}
const names=['kv','slots','tx','outbox','meta','backups','history_events','history_hot'];
const prefix='saves-record:v1:';
let db,fail,ops,beforeComplete;
const bytes=v=>Buffer.byteLength(typeof v==='string'?v:JSON.stringify(v),'utf8');
function setup(){
  db=Object.fromEntries(names.map(n=>[n,new Map()]));fail=null;ops=[];beforeComplete=null;
  globalThis.localStorage={getItem:()=>null,setItem:()=>{},removeItem:()=>{}};
  globalThis.indexedDB={}; // only capability check; ALL operations use test transaction port
  s.resetSavesForTests();
  dbmod.setSavesJsonBackendForTests(baseline?{supported:true,readSavesJson:async()=>db.kv.get('saves')??null,
    writeSavesJson:async json=>db.kv.set('saves',json),writeSavesJsonIfChanged:async json=>{const old=db.kv.get('saves');db.kv.set('saves',json);return old!==json},deleteSavesJson:async()=>db.kv.delete('saves'),
    compareAndSwapSavesJson:async(expected,json)=>{let matched=false;await dbmod.runV2Transaction(['kv'],'readwrite',async tx=>{matched=await dbmod.compareAndSwapSavesJsonInTx(tx,expected,json)});return matched}}:null);
  dbmod.setV2BackendForTests({async runTransaction(stores,mode,fn){
    const staged=structuredClone(db), log=[];
    const check=n=>assert(stores.includes(n),n);
    const maybe=(op,n,key)=>{if(fail?.(op,n,key))throw Error('injected '+op+' '+n+' '+key)};
    await fn({get:async(n,k)=>{check(n);const v=staged[n].get(k);log.push({op:'get',n,key:k,bytes:v===undefined?0:bytes(v)});maybe('get',n,k);return structuredClone(v)},
      getAll:async n=>{check(n);return structuredClone([...staged[n].values()])},
      put:async(n,v,k)=>{check(n);assert.equal(mode,'readwrite');const key=k??(n==='tx'||n==='outbox'?v.batchId:n==='history_events'?v.key:n==='meta'?v.key:n==='backups'?v.slotId:v.id);assert(key);maybe('put',n,key);log.push({op:'put',n,key,bytes:bytes(v)});staged[n].set(key,structuredClone(v))},
      delete:async(n,key)=>{check(n);assert.equal(mode,'readwrite');maybe('delete',n,key);log.push({op:'delete',n,key,bytes:0});staged[n].delete(key)}});
    if(mode==='readwrite'){maybe('complete','','');if(beforeComplete)beforeComplete();db=staged}ops.push(...log);
  }});
}
const rec={id:'life-0123456789abcdef',phase:'queued',text:'去书房。',selection:JSON.stringify({'行动':'去书房'}),at:123};
const pick=state=>state.messages.at(-1).compositions[0];
const commit=(state,fn)=>s.commitCompositionRecord ? s.commitCompositionRecord(s.captureTurnHead(state),state,state.messages.length-1,0,fn,()=>true) : s.commitScopedRecord(s.captureTurnHead(state),state,pick,fn,()=>true);
const logical=()=>dbmod.readSavesJson();
function doc(size){
 const state=newGameState();state.phase='life';state.updatedAt='2026-01-01T00:00:00.000Z';state.worldSeed='fixture-seed';
 for(let j=0;j<size;j++)state.messages.push({role:j%2?'assistant':'user',content:'同条件长篇合成历史'.repeat(40)+j});
 state.messages.push({role:'assistant',content:'原文',compositions:[{validated:true,at:100,state:{n:{'行动':'去书房'}},stateHash:'fixture-spec'}]});
 const other=newGameState();other.worldSeed='other-seed';other.messages=[{role:'assistant',content:'另一条人生'}];
 const slots=[{id:'s:main',name:'主档',state,savedAt:state.updatedAt},{id:'s:main:other',name:'其他存档',state:other,savedAt:state.updatedAt}];
 return {envelope:currentSaveEnvelope(slots,slots[0].id),slots,activeId:slots[0].id};
}
async function seed(size=100){setup();const raw=JSON.stringify(doc(size));db.kv.set('saves',raw);db.kv.set('mind-cold:other:1',{unrelated:true});assert.equal(await logical(),raw);
 await s.bootSaves();
 // Current production enrolls v2 slots on boot, not on the next save.
 const initial=JSON.parse(raw), migrated=JSON.parse(await logical())
 assert.equal(migrated.activeId,initial.activeId)
 assert.deepEqual(migrated.slots.map(x=>x.id),initial.slots.map(x=>x.id))
 if(!baseline){
  assert.deepEqual(migrated.envelope,currentSaveEnvelope(migrated.slots,migrated.activeId))
  assert.equal(db.tx.size,initial.slots.length)
  for (const [i,slot] of initial.slots.entries()){
   const live=migrated.slots[i]
   assert.deepEqual(live.state.messages,slot.state.messages)
   assert.equal(JSON.stringify(live),JSON.stringify(s.getSaves().slots[i]))
   assert.equal(JSON.stringify(live.state),JSON.stringify(db.slots.get(slot.id).state))
   assert.equal(db.backups.get(slot.id).sourceJson,JSON.stringify(slot))
  }
 }
 const state=s.activeSlot().state;
 // Keep setup and migration out of the steady-state timing.
 state.updatedAt='2026-01-02T00:00:00.000Z';assert(await s.saveStateConfirmed(state));ops=[];return state;}
const summary=()=>{const write=ops.filter(o=>o.n==='kv'&&o.op==='put');const read=ops.filter(o=>o.n==='kv'&&(o.op==='get'||o.op==='keys'));return {writes:write.length,writeBytes:write.reduce((a,o)=>a+o.bytes,0),reads:read.length,readBytes:read.reduce((a,o)=>a+o.bytes,0)}};
// Time only the first action after a real history-bearing commit, not seeding
// or the preceding turn. Same fixtures and assertions for R06 and R07.
if(process.argv.includes('--bench-after-history')){
 for(const size of [100,1000,3000,10000]){
  const times=[];let metrics;
  for(let i=0;i<6;i++){
   const current=await seed(size),candidate=structuredClone(current);
   candidate.messages.push({role:'assistant',content:'新一轮历史',compositions:[{validated:true,at:101,state:{n:{'行动':'去书房'}},stateHash:'fixture-spec'}]});
   addEvent(candidate,{summary:'新一轮历史',source:'ai',turn:size+2,at:123});
   assert.equal(await s.saveTurnCandidate(s.captureTurnHead(current),current,candidate),'saved');
   const state=s.activeSlot().state;ops=[];const t=performance.now();
   assert.equal(await commit(state,r=>life.queueLifeRequest(r,rec)),'saved');
   const ms=performance.now()-t;if(i)times.push(ms);metrics=summary();
   assert.equal(JSON.parse(await logical()).slots[0].state.messages.at(-1).compositions[0].lifeRequest.phase,'queued');assert.equal(db.history_hot.size,1);assert.equal(db.tx.size,db.backups.size+1);
  }
  times.sort((a,b)=>a-b);console.log(JSON.stringify({messages:size+2,medianMs:times[2],samplesMs:times,...metrics}));
 }process.exit(0);
}
if(process.argv.includes('--bench')){
 for(const size of [100,1000,3000,10000]){let times=[], metrics;for(let i=0;i<8;i++){const state=await seed(size);const t=performance.now();assert.equal(await commit(state,r=>life.queueLifeRequest(r,rec)),'saved');assert.equal(await commit(state,r=>life.claimLifeRequest(r,rec.id)),'saved');const ms=performance.now()-t;if(i)times.push(ms);metrics=summary();assert.equal(JSON.parse(await logical()).slots[0].state.messages.at(-1).compositions[0].lifeRequest.phase,'claimed');}times.sort((a,b)=>a-b);console.log(JSON.stringify({messages:size+1,mode:baseline?'R04':s.commitCompositionRecord?'R06':'R05',medianMs:times[3],samplesMs:times,...metrics}));}process.exit(0);
}
assert(!baseline);
let state=await seed(3000);
const old=await logical();const rootBefore=structuredClone(db.kv.get('saves'));assert.equal(rootBefore.format,'slot-message-pages-v1');assert.equal(rootBefore.slots[0].messageCount,3001);
const coldBefore=new Map([...db.kv].filter(([k])=>k.startsWith(prefix)&&k.includes('s:main:other')));
ops=[];
assert.equal(await commit(state,r=>life.queueLifeRequest(r,rec)),'saved');assert.equal(await commit(state,r=>life.claimLifeRequest(r,rec.id)),'saved');
const actionOps=ops.slice();assert.equal(JSON.parse(await logical()).slots[0].state.messages.at(-1).compositions[0].lifeRequest.phase,'claimed');
const writes=ops.filter(o=>o.n==='kv'&&o.op==='put');assert.equal(writes.filter(o=>o.key.endsWith('messages:93')).length,2);assert.equal(writes.filter(o=>o.key==='saves').length,2);assert.equal(writes.length,4);assert.equal(actionOps.filter(o=>o.op==='get'&&o.n==='kv').length,196);assert.equal(actionOps.filter(o=>o.op==='get'&&o.n==='slots').length,2);assert.equal(actionOps.filter(o=>o.op==='get').length,198);assert.deepEqual(new Map([...db.kv].filter(([k])=>k.startsWith(prefix)&&k.includes('s:main:other'))),coldBefore);assert.deepEqual(db.kv.get('mind-cold:other:1'),{unrelated:true});
const claimed=await logical();s.resetSavesForTests();await s.bootSaves();assert.equal(await logical(),claimed);assert.equal(s.loadState().messages.at(-1).compositions[0].lifeRequest.phase,'claimed');console.log('PASS legacy migration + 3001-message scoped queue/claim writes only tail page + generation, other slot intact, restart exact');
// Branch truncation and slot removal via existing CAS. No orphan page or other slot keys.
let next=JSON.parse(claimed);next.slots[0].state.messages.length=3;next.slots.pop();next.envelope=currentSaveEnvelope(next.slots,next.activeId);const truncated=JSON.stringify(next);
assert(await dbmod.compareAndSwapSavesJson(claimed,truncated));assert.equal(await logical(),truncated);assert.equal([...db.kv.keys()].filter(k=>k.startsWith(prefix)).length,2);assert.equal(await dbmod.compareAndSwapSavesJson(old,claimed),false);console.log('PASS truncate/delete obsolete records and reject stale logical head');
// All parts of the first migration are in the same transaction.
for(const failure of ['page','root','complete']){setup();const raw=JSON.stringify(doc(100));db.kv.set('saves',raw);fail=(op,n,key)=>failure==='page'?op==='put'&&key.includes('messages:'):failure==='root'?op==='put'&&key==='saves':op==='complete';await s.bootSaves();assert.equal(db.slots.size,0);assert.equal(db.tx.size,0);assert.equal(db.backups.size,0);assert.equal(db.kv.size,1);assert.equal(db.kv.get('saves'),raw);console.log('PASS migration rollback:',failure);}
// Actual history-bearing turn executes the same codec inside the existing multi-store gate.
async function historyTurn(failure){const state=await seed(100),old=await logical(),physical=structuredClone(db);const candidate=structuredClone(state);candidate.messages.push({role:'assistant',content:'分支事实'});addEvent(candidate,{summary:'分支事实',source:'ai',turn:102,at:123});fail=(op,n,key)=>failure==='page'?op==='put'&&key.includes('messages:'):failure==='hot'?op==='put'&&n==='history_hot':failure==='receipt'?op==='put'&&n==='tx':failure==='complete'?op==='complete':false;const result=await s.saveTurnCandidate(s.captureTurnHead(state),state,candidate);fail=null;if(failure){assert.equal(result,'failed');assert.deepEqual(db,physical);assert.equal(await logical(),old);assert(s.getSaveWriteBlockReason());}else{assert.equal(result,'saved');assert.equal(JSON.parse(await logical()).slots[0].state.messages.at(-1).content,'分支事实');assert.equal(db.history_hot.size,1);assert.equal(db.tx.size,db.backups.size+1);}console.log('PASS history gate '+(failure?'rollback '+failure:'combined commit'));}
await historyTurn(null);for(const f of ['page','hot','receipt','complete'])await historyTurn(f);
// Missing record must fail closed (not overwritten by a candidate containing old bytes).
state=await seed(100);const expected=await logical();db.kv.delete([...db.kv.keys()].find(k=>k.endsWith('messages:1')));const damaged=structuredClone(db);await assert.rejects(logical,/missing record/);await assert.rejects(dbmod.compareAndSwapSavesJson(expected,expected),/missing record/);assert.deepEqual(db,damaged);s.resetSavesForTests();await s.bootSaves();
assert(s.isSavesCorrupt());assert.equal(s.getSavesCorruptInfo().reason,'corrupt');
const salvaged=s.getSnapshotSalvageInfo();assert.equal(salvaged.completeSlots,1);assert.equal(salvaged.slots.find(slot=>slot.id==='s:main').complete,false);
assert.equal(await s.saveStateConfirmed(state),false);assert.deepEqual(db,damaged);console.log('PASS missing page refuses read/CAS and boot fences writes');
// Legacy noncanonical bytes survive until an intentional changed write.
setup();const raw=JSON.stringify(doc(1),null,2);db.kv.set('saves',raw);assert.equal(await logical(),raw);assert(await dbmod.compareAndSwapSavesJson(raw,raw));assert.equal(db.kv.get('saves'),raw);const canonical=JSON.stringify(JSON.parse(raw));assert(await dbmod.compareAndSwapSavesJson(raw,canonical));assert.equal(await logical(),canonical);assert.equal(db.kv.get('saves').format,'slot-message-pages-v1');await dbmod.deleteSavesJson();assert.equal(await logical(),null);assert.equal(db.kv.size,0);console.log('PASS exact noncanonical legacy read, no-op, migration, complete deletion');
// Truncation is destructive only after commit; abort after a delete restores every old page.
state=await seed(100);const before=await logical(), physical=structuredClone(db);next=JSON.parse(before);next.slots[0].state.messages.length=1;const short=JSON.stringify(next);fail=(op,n,key)=>op==='delete'&&key.endsWith('messages:2');await assert.rejects(dbmod.compareAndSwapSavesJson(before,short),/injected delete/);assert.deepEqual(db,physical);fail=null;assert.equal(await logical(),before);console.log('PASS truncation delete fault restores old pages');
const dup=JSON.parse(before);dup.slots.push(dup.slots[0]);await assert.rejects(dbmod.compareAndSwapSavesJson(before,JSON.stringify(dup)),/duplicate slot id/);assert.deepEqual(db,physical);console.log('PASS duplicate slot ID cannot alias physical records');
// R06 fast path: failure injection with real production codec, no old v1 port.
for (const point of ['page','root','complete','read']) {
 state=await seed(100);const physical=structuredClone(db);const receipt=pick(state);const nested=receipt.state;
 fail=(op,n,key)=>point==='page'?op==='put'&&key.includes('messages:'):point==='root'?op==='put'&&key==='saves':point==='read'?op==='get'&&key.endsWith('messages:0'):op==='complete';
 assert.equal(await commit(state,r=>life.queueLifeRequest(r,rec)),'failed');assert.deepEqual(db,physical);assert.equal(receipt.lifeRequest,undefined);assert.equal(receipt.state,nested);assert(s.getSaveWriteBlockReason());
 console.log('PASS page transaction rollback:',point);
}
// Stale token even when logical bytes match (ABA from a different writer).
state=await seed(100);const diskHead=await logical();const manifest=db.kv.get('saves');db.kv.set('saves',{...manifest,generation:'external-aba-generation'});const aba=structuredClone(db);
assert.equal(await commit(state,r=>life.queueLifeRequest(r,rec)),'conflict');assert.deepEqual(db,aba);assert.equal(await logical(),diskHead);assert.equal(pick(state).lifeRequest,undefined);assert(s.getSaveWriteBlockReason());console.log('PASS stale physical generation rejects logical ABA without rebase');
// Missing or corrupted pages are all detected by exact bytes.
for (const kind of ['cold-missing','target-corrupt','cold-corrupt']){
 state=await seed(100);const key=[...db.kv.keys()].find(k=>k.endsWith(kind==='target-corrupt'?'messages:3':'messages:0')&&k.includes('s:main"'));
 assert(key);if(kind==='cold-missing')db.kv.delete(key);else db.kv.set(key,'[]');const broken=structuredClone(db);
 assert.equal(await commit(state,r=>life.queueLifeRequest(r,rec)),'failed');assert.deepEqual(db,broken);assert.equal(pick(state).lifeRequest,undefined);assert(s.getSaveWriteBlockReason());console.log('PASS local page commit refuses '+kind);
}
// A pre-existing change outside the page must follow full CAS rather than drop it.
state=await seed(100);state.messages[0].content='先前尚未落盘的正文';ops=[];const target=pick(state),nested=target.state,message=state.messages.at(-1);
assert.equal(await commit(state,r=>life.queueLifeRequest(r,rec)),'saved');assert.equal(state.messages.at(-1),message);assert.equal(pick(state),target);assert.equal(target.state,nested);assert(ops.filter(o=>o.op==='get').length>2);assert.equal(JSON.parse(await logical()).slots[0].state.messages[0].content,'先前尚未落盘的正文');console.log('PASS dirty cold page triggers complete CAS, no unsaved content lost, live identities preserved');
// Edit a receipt after a database restart and full verification (claimed state remains blocked).
state=await seed(100);assert.equal(await commit(state,r=>life.queueLifeRequest(r,rec)),'saved');s.resetSavesForTests();await s.bootSaves();state=s.activeSlot().state;ops=[];assert.equal(await commit(state,r=>life.claimLifeRequest(r,rec.id)),'saved');assert.equal(ops.filter(o=>o.op==='get'&&o.n==='kv').length,8);assert.equal(ops.filter(o=>o.op==='get'&&o.n==='slots').length,1);assert.equal(ops.filter(o=>o.op==='get').length,9);assert.equal(pick(state).lifeRequest.phase,'claimed');console.log('PASS queued action restart uses verified page commit');

// Same-generation guard also applies if an unsaved change makes the page plan
// ineligible. Never fall back to byte-only CAS with a known stale proof.
state=await seed(100);state.messages[0].content='未保存修改';db.kv.set('saves',{...db.kv.get('saves'),generation:'peer-aba'});const stale=structuredClone(db);assert.equal(await commit(state,r=>life.queueLifeRequest(r,rec)),'conflict');assert.deepEqual(db,stale);assert.equal(pick(state).lifeRequest,undefined);console.log('PASS dirty-page fallback cannot rebase stale generation');
// Commit can finish after the view has changed. Durable old-scope record stays
// on disk; no live release and subsequent local saves are blocked.
state=await seed(100);let alive=true;const beforeReceipt=pick(state);beforeComplete=()=>{alive=false;beforeComplete=null;};
assert.equal(await s.commitCompositionRecord(s.captureTurnHead(state),state,state.messages.length-1,0,r=>life.queueLifeRequest(r,rec),()=>alive),'detached');assert.equal(beforeReceipt.lifeRequest,undefined);assert.equal(JSON.parse(await logical()).slots[0].state.messages.at(-1).compositions[0].lifeRequest.phase,'queued');assert(s.getSaveWriteBlockReason());console.log('PASS detached late committed page does not publish live receipt');

// Existing R05/v4 paged manifest has no generation. Read exact, then stamp
// generation on the first changed save; subsequent actions use strict page CAS.
state=await seed(100);const pre=await logical();const oldManifest={...db.kv.get('saves')};delete oldManifest.generation;db.kv.set('saves',oldManifest);s.resetSavesForTests();await s.bootSaves();state=s.activeSlot().state;assert.equal(await logical(),pre);assert.equal(await commit(state,r=>life.queueLifeRequest(r,rec)),'saved');assert(db.kv.get('saves').generation);assert.equal(await commit(state,r=>life.claimLifeRequest(r,rec.id)),'saved');assert.equal(pick(state).lifeRequest.phase,'claimed');console.log('PASS R05 paged manifest migration preserves old bytes and establishes generation');

// R07: an actual history-bearing turn must publish its new generation only
// after the entire multi-store commit, including the durable receipt.
await historyTurn(null);
state=s.activeSlot().state;
const historyIndex=state.messages.length-2;
assert(state.messages[historyIndex].compositions?.[0]);
const historyHead=await logical();
const historyPhysical=db.kv.get('saves');
db.kv.set('saves',{...historyPhysical,generation:'peer-returned-to-identical-history'});
const afterPeer=structuredClone(db);
const afterHistory=await s.commitCompositionRecord(s.captureTurnHead(state),state,historyIndex,0,r=>life.queueLifeRequest(r,rec),()=>true);
console.log('PROBE post-history ABA result:',afterHistory);
assert.equal(afterHistory,'conflict');assert.deepEqual(db,afterPeer);assert.equal(await logical(),historyHead);assert.equal(state.messages[historyIndex].compositions[0].lifeRequest,undefined);assert(s.getSaveWriteBlockReason());
console.log('PASS post-history committed generation fences logical ABA');

// A failed attached transaction cannot publish the staged head or erase the
// previously committed proof. An export read must not rebase it either.
state=await seed(100);
const prior=await logical();const changed=JSON.parse(prior);changed.slots[0].state.messages[0].content='aborted candidate';
const candidateJson=JSON.stringify(changed);
await assert.rejects(dbmod.runV2Transaction(['kv','tx'],'readwrite',async tx=>{
 assert(await dbmod.compareAndSwapSavesJsonInTx(tx,prior,candidateJson));await tx.put('tx',{batchId:'abort-proof'});throw Error('abort proof');
}),/abort proof/);
assert.equal(await logical(),prior);assert.equal(db.tx.size,db.backups.size);assert(!db.tx.has('abort-proof'));
db.kv.set('saves',{...db.kv.get('saves'),generation:'peer-after-abort'});
const afterAbort=structuredClone(db);
assert.equal(await dbmod.compareAndSwapSavesJson(prior,candidateJson),false);assert.deepEqual(db,afterAbort);
console.log('PASS aborted joint transaction preserves previous proof, export does not rebase');

// A generic transaction may still write unrelated kv data, but cannot bypass
// the snapshot codec to modify or delete any reserved root or page key.
state=await seed(100);const owned=structuredClone(db);const ownedKey=[...db.kv.keys()].find(k=>k.startsWith(prefix));
for(const [method,key] of [['put','saves'],['put',ownedKey],['delete','saves'],['delete',ownedKey]]){
 await assert.rejects(dbmod.runV2Transaction(['kv','tx'],'readwrite',async tx=>{
  await tx.put('tx',{batchId:'reserved-probe'});
  if(method==='put')await tx.put('kv','corruption',key);else await tx.delete('kv',key);
 }),/reserved snapshot key/);
 assert.deepEqual(db,owned);
}
await dbmod.runV2Transaction(['kv'],'readwrite',async tx=>{await tx.put('kv','legal','mind-cold:r07:1')});assert.equal(db.kv.get('mind-cold:r07:1'),'legal');
console.log('PASS root/page direct put/delete rejected atomically; unrelated kv permitted');
// A single transaction cannot overwrite its own staged proof with a second
// snapshot operation. Both writes roll back, even if the first was valid.
const start=await logical();const draft=JSON.parse(start);draft.slots[0].state.messages[0].content='first';const draftJson=JSON.stringify(draft);const savedPhysical=structuredClone(db);
await assert.rejects(dbmod.runV2Transaction(['kv'],'readwrite',async tx=>{assert(await dbmod.compareAndSwapSavesJsonInTx(tx,start,draftJson));await dbmod.compareAndSwapSavesJsonInTx(tx,draftJson,start)}),/one owned readwrite transaction/);
assert.deepEqual(db,savedPhysical);
console.log('PASS second snapshot mutation in one transaction rejected and rolled back');

// R09: world replacement uses fresh physical identity and durable CAS.
async function clearFixture(){const old=await seed(100);const next=structuredClone(old);next.messages.push({role:'assistant',content:'OLD_WORLD'});addEvent(next,{summary:'OLD_WORLD',source:'ai',turn:102,at:123});assert.equal(await s.saveTurnCandidate(s.captureTurnHead(old),old,next),'saved');return next;}
const replacement=(old,fresh=newGameState(),current=()=>true)=>s.replaceWorldConfirmed(s.captureTurnHead(old),old,fresh,current);
state=await clearFixture();const oldId=s.activeSlot().id,oldName=s.activeSlot().name,oldScope=s.historyScopeForState(state,oldId,s.activeSlot().branchId);const fresh=newGameState();const oldSeed=state.worldSeed;const otherBefore=JSON.parse(await logical()).slots[1];assert.equal(await replacement(state,fresh),'saved');const freshId=s.activeSlot().id;assert.notEqual(freshId,oldId);assert.equal(s.activeSlot().name,oldName);assert.notEqual(fresh.worldSeed,oldSeed);assert.equal(s.activeSlot().state,fresh);let persisted=JSON.parse(await logical());assert.equal(persisted.activeId,freshId);assert.equal(persisted.slots[0].state.messages.length,0);assert.deepEqual(persisted.slots[1],otherBefore);assert.equal([...db.kv.keys()].filter(k=>k.startsWith(prefix)&&k.includes(encodeURIComponent(oldId)+':')).length,0);
const newWorld=structuredClone(fresh);newWorld.messages.push({role:'assistant',content:'NEW_WORLD'});addEvent(newWorld,{summary:'NEW_WORLD',source:'ai',turn:1,at:234});assert.equal(await s.saveTurnCandidate(s.captureTurnHead(fresh),fresh,newWorld),'saved');const oldHistory=await dbmod.readHistoryState(oldScope), newHistory=await dbmod.readHistoryState(s.historyScopeForState(newWorld,freshId,s.activeSlot().branchId));assert(oldHistory.ok&&newHistory.ok);assert.deepEqual(oldHistory.hot.events.map(e=>e.fact.summary),['OLD_WORLD']);assert.deepEqual(newHistory.hot.events.map(e=>e.fact.summary),['NEW_WORLD']);s.resetSavesForTests();await s.bootSaves();assert.equal(s.activeSlot().id,freshId);console.log('PASS R09 clear: physical identity, old/new history isolation, other slot, reload');
for(const failure of ['root','delete','complete']){state=await clearFixture();const before=structuredClone(db);const identity=s.activeSlot().id;fail=(op,n,key)=>failure==='root'?op==='put'&&key==='saves':failure==='delete'?op==='delete'&&key.startsWith(prefix):op==='complete';assert.equal(await replacement(state),'failed');fail=null;assert.equal(s.activeSlot().state,state);assert.equal(s.activeSlot().id,identity);assert.deepEqual(db,before);assert(s.getSaveWriteBlockReason());console.log('PASS R09 clear rollback '+failure);}
state=await clearFixture();const beforeDetach=s.activeSlot().id;let current=true;beforeComplete=()=>{current=false};assert.equal(await replacement(state,newGameState(),()=>current),'detached');beforeComplete=null;assert.equal(s.activeSlot().id,beforeDetach);assert.notEqual(JSON.parse(await logical()).activeId,beforeDetach);assert(s.getSaveWriteBlockReason());console.log('PASS R09 clear late durable receipt fences stale host');
state=await clearFixture();const original=await logical();const winning=JSON.parse(original);winning.slots[1].name='other tab renamed';winning.envelope=currentSaveEnvelope(winning.slots,winning.activeId);assert(await dbmod.compareAndSwapSavesJson(original,JSON.stringify(winning)));assert.equal(await replacement(state),'conflict');assert.equal(s.activeSlot().state,state);assert.equal(await logical(),JSON.stringify(winning));console.log('PASS R09 clear competing tab wins without overwrite');
state=await clearFixture();const clearPrior=await logical();let secondSlot=s.getSaves().slots[1];beforeComplete=()=>{secondSlot.name='changed during commit'};assert.equal(await replacement(state),'detached');beforeComplete=null;assert(s.getSaveWriteBlockReason());assert.equal(secondSlot.name,'changed during commit');assert.notEqual(await logical(),clearPrior);console.log('PASS R09 clear concurrent slot metadata change fences host');

// R11: the storage-management last-slot clear keeps an empty card, not
// the old world's identity. Test real codec and durable publication.
async function lastSlotFixture(empty=false){
 setup();const one=doc(10);one.slots.pop();if(empty)one.slots[0].state=null;
 one.envelope=currentSaveEnvelope(one.slots,one.activeId);db.kv.set('saves',JSON.stringify(one));
 await s.bootSaves();const original=s.activeSlot();
 if(!empty){const current=original.state;const next=structuredClone(current);next.messages.push({role:'assistant',content:'last slot old world'});addEvent(next,{summary:'last slot old world',source:'ai',turn:12,at:345});assert.equal(await s.saveTurnCandidate(s.captureTurnHead(current),current,next),'saved');}
 return s.activeSlot();
}
for(const empty of [false,true]){
 const slot=await lastSlotFixture(empty),current=slot.state??newGameState(),identity=slot.id;
 const historyBefore=slot.state?await dbmod.readHistoryState(s.historyScopeForState(slot.state,identity,slot.branchId)):null;
 assert.equal(await s.replaceWorldConfirmed(s.captureTurnHead(current),current,null,()=>s.activeSlot()===slot),'saved');
 const fresh=s.activeSlot();assert.notEqual(fresh.id,identity);assert.equal(fresh.state,null);assert.equal(fresh.name,slot.name);assert.equal(s.getSaves().slots.length,1);
 const disk=JSON.parse(await logical());assert.equal(disk.activeId,fresh.id);assert.equal(disk.slots[0].state,null);
 if(historyBefore)assert.deepEqual(await dbmod.readHistoryState(s.historyScopeForState(slot.state,identity,slot.branchId)),historyBefore);
 s.resetSavesForTests();await s.bootSaves();assert.equal(s.activeSlot().id,fresh.id);assert.equal(s.activeSlot().state,null);
 console.log('PASS R11 last-slot identity replacement, exact empty reload, old history unchanged; empty='+empty);
}
for(const fault of ['root','complete']){
 const slot=await lastSlotFixture(),current=slot.state,physical=structuredClone(db);
 fail=(op,n,k)=>fault==='root'?op==='put'&&k==='saves':op==='complete';
 assert.equal(await s.replaceWorldConfirmed(s.captureTurnHead(current),current,null,()=>true),'failed');fail=null;
 assert.equal(s.activeSlot(),slot);assert.equal(slot.state,current);assert.deepEqual(db,physical);
 console.log('PASS R11 last-slot clear rollback '+fault);
}
state=await seed(10);assert.equal(await s.replaceWorldConfirmed(s.captureTurnHead(state),state,null,()=>true),'conflict');console.log('PASS R11 empty-last-slot operation rejects multi-slot deletion');

// One live turn can change a legacy field without writing a V2 command. A
// restart must compare against the published header, still inside the same
// transaction as the history, receipts and final save CAS.
if (!baseline) {
  const {commitTimeline}=await load('core/timeline.ts')
  const {submitSettledTurn}=await load('core/settlement.ts')
  const {readActiveHeaderInTx}=await load('core/saveSnapshotRecords.ts')
  const slotId='s:main'
  async function loopFixture() {
    setup()
    const start=doc(0)
    const st=start.slots[0].state
    st.mechanism='time-loop'
    st.messages=[{role:'user',content:'到馆'},{role:'assistant',content:'05:57，苏芮醒来。'}]
    commitTimeline(st,st.messages[1].content,1,{opening:true})
    db.kv.set('saves',JSON.stringify(start))
    await s.bootSaves()
    const initial=s.activeSlot().state
    const live=structuredClone(initial)
    live.messages.push({role:'user',content:'留张纸签'},{role:'assistant',content:'她把纸签塞进了口袋。'})
    addEvent(live,{source:'ai',turn:3,at:145,summary:'有了纸签'})
    live.chronicle.大事记='登记册有两条记录。'
    live.dash.items.push({name:'纸签',qty:1,desc:'本轮才写'})
    live.stats.health=37
    assert.equal(await s.saveTurnCandidate(s.captureTurnHead(initial),initial,live),'saved')
    assert.notEqual(db.slots.get(slotId).state.stats.health,37)
    return live
  }
  async function prepareReturn(live, prior=live) {
    const candidate=structuredClone(live)
    const raw='午夜。\n[界] {"move":"restart","reason":"午夜","memory":["登记册有两条记录"]}'
    candidate.messages.push({role:'user',content:'守到午夜'},{role:'assistant',content:raw})
    const turn=candidate.messages.length-1
    const working=structuredClone(candidate)
    const batchId='test-return-01'
    const {commands}=commitTimeline(working,raw,turn,{batchId,prior})
    await submitSettledTurn({state:candidate,working,slotId,batchId,turn,raw,plan:null,
      timelineCommands:commands,crisisCommands:[],atomicCandidate:true,submit:()=>assert.fail('must use preview')})
    return candidate
  }
  {
    const live=await loopFixture()
    const head=s.captureTurnHead(live)
    ops=[]
    await dbmod.runV2Transaction(['kv'],'readonly',async tx=>{
      const own=await readActiveHeaderInTx(tx,slotId)
      assert.equal(own.state.stats.health,37)
      assert.equal(await readActiveHeaderInTx(tx,'s:main:other'),null)
    })
    assert.ok(ops.every(o=>!o.key?.includes(':messages:')))
    const other=JSON.stringify(JSON.parse(await logical()).slots[1])
    const next=await prepareReturn(live)
    assert.equal(await s.saveTurnCandidate(head,live,next),'saved')
    s.resetSavesForTests()
    await s.bootSaves()
    const result=s.activeSlot().state
    assert.equal(result.timeline.iteration,2)
    assert.deepEqual(result.timeline.memory,['登记册有两条记录'])
    assert.equal(result.dash.items.length,0)
    assert.equal(result.stats.health,result.timeline.checkpoint.stats.health)
    assert.equal(result.chronicle.大事记,undefined)
    assert.equal(JSON.stringify(JSON.parse(await logical()).slots[1]),other)
    console.log('PASS loop reset after legacy writes; memory, fields, isolated slots and reload')
  }
  {
    const live=await loopFixture()
    const wrong=structuredClone(live)
    wrong.stats.health=9
    const untouched=await logical()
    await assert.rejects(prepareReturn(live,wrong),/CONFLICT.*reset.stats/)
    assert.equal(await logical(),untouched)
    const head=s.captureTurnHead(live)
    const next=await prepareReturn(live)
    const physical=structuredClone(db)
    const root=db.kv.get('saves')
    const hkey=[...db.kv.keys()].find(k=>k.includes('"s:main":header'))
    const header=JSON.parse(db.kv.get(hkey))
    header.state.timeline.iteration++
    db.kv.set(hkey,JSON.stringify(header))
    const competing=structuredClone(db)
    assert.notEqual(await s.saveTurnCandidate(head,live,next),'saved')
    assert.deepEqual(db,competing)
    assert.deepEqual(db.kv.get('saves'),root)
    assert.deepEqual(db.tx,physical.tx)
    console.log('PASS loop reset rejects stale prior or concurrent checkpoint change without a partial receipt')
  }
}
