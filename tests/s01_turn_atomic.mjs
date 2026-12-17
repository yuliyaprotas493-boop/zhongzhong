// Production storage + gate integration using a transaction-faithful in-memory
// test port. NOT a browser durability test. Run on isolated plain-object data.
import assert from 'node:assert/strict';
const sourceRoot = process.env.S01_SOURCE_ROOT ? new URL('file://' + process.env.S01_SOURCE_ROOT.replace(/\/$/, '') + '/') : new URL('../', import.meta.url);
const load = path => import(new URL('src/wanshi/' + path, sourceRoot));
const storage = await load('core/storage.ts');
const { bootSaves, activeSlot, saveStateConfirmed, captureTurnHead, saveTurnCandidate, resetSavesForTests, getSaveWriteBlockReason } = storage;
const { setSavesJsonBackendForTests, setV2BackendForTests, readHistoryState } = await load('core/saveIdb.ts');
const { recordUnverifiedTimeSpan, peekPendingHistory } = await load('core/history/pending.ts');
const { newGameState } = await load('types.ts');
const { executeTurnHistory } = await load('core/transaction/index.ts');
const { HOT_EVENT_LIMIT } = await load('core/history/archive.ts');
// Real events enter the legacy log and its pending mirror together. A detached draft is
// intentionally discarded by the save guard and cannot stand in for a committed event.
const {appendEvent}=await load('core/eventLog.ts');
function addEvent(state, fields) {
 const result=appendEvent(state,{...fields,kind:'world'});
 assert.equal(result.ok,true,result.reason);
 assert.ok(!result.deduped);
}
const names=['kv','slots','tx','outbox','meta','backups','history_events','history_hot'];
let db, fail, trace, beforeTx;
function setup(){
 db=Object.fromEntries(names.map(n=>[n,new Map()])); fail=null; trace=[]; beforeTx=null;
 globalThis.localStorage={getItem:()=>null,setItem:()=>{},removeItem:()=>{}};
 resetSavesForTests();
 setSavesJsonBackendForTests({supported:true,readSavesJson:async()=>db.kv.get('saves')??null,
   writeSavesJson:async s=>{db.kv.set('saves',s)}, writeSavesJsonIfChanged:async s=>{let old=db.kv.get('saves');db.kv.set('saves',s);return old!==s},deleteSavesJson:async()=>{db.kv.delete('saves')},
   compareAndSwapSavesJson:async(expected,s)=>{if((db.kv.get('saves')??null)!==expected)return false;db.kv.set('saves',s);trace.push('legacy-cas');return true}});
 setV2BackendForTests({async runTransaction(stores,mode,fn){
   if(mode==='readwrite'&&beforeTx){const hook=beforeTx;beforeTx=null;hook()}
   const staged=structuredClone(db); const ops=[];
   const check=n=>assert(stores.includes(n),`store not in scope: ${n}`);
   await fn({get:async(n,k)=>{check(n);return structuredClone(staged[n].get(k))},getAll:async n=>{check(n);return structuredClone([...staged[n].values()])},
     put:async(n,v,k)=>{check(n);assert.equal(mode,'readwrite');const key=k??(n==='tx'||n==='outbox'?v.batchId:n==='history_events'?v.key:n==='meta'?v.key:n==='backups'?v.slotId:v.id);assert(key);ops.push('put:'+n);if(fail===n)throw new Error('injected '+n+' write failure');staged[n].set(key,structuredClone(v))},
     delete:async(n,k)=>{check(n);if(fail==='delete:'+n)throw new Error('injected '+n+' delete failure');staged[n].delete(k)}});
   if(mode==='readwrite'){if(fail==='complete')throw new Error('injected commit abort');db=staged;trace.push(ops.join(','))}
 }});
}
async function seed(){setup();await bootSaves();const s=newGameState();assert(await saveStateConfirmed(s));trace=[];return s}
function next(s, label='甲',withEvent=true){const c=structuredClone(s);c.messages.push({role:'assistant',content:label});c.updatedAt=new Date().toISOString();if(withEvent)addEvent(c,{summary:label,source:'ai',turn:c.messages.length,at:Date.now()});recordUnverifiedTimeSpan(c,{days:'2',raw:'[时]2',turn:c.messages.length,at:Date.now()});return c}
const run=async(s,c)=>{const h=captureTurnHead(s);assert(h);return saveTurnCandidate(h,s,c)};
const scope=()=>({storeId:'wanshi',slotId:activeSlot().id,branchId:'main'});
const disk=()=>db.kv.get('saves');
const assertEmpty=()=>{assert.equal(db.history_hot.size,0);assert.equal(db.history_events.size,0);assert.equal(db.tx.size,0)};
let s=await seed(), c=next(s);
if(process.argv.includes('--baseline')){
 const old=disk(); fail='history_hot'; assert.equal(await run(s,c),'saved');
 const result=await storage.flushPendingHistory(c,activeSlot().id,activeSlot().branchId);assert.equal(result.ok,false);assert.notEqual(disk(),old);assertEmpty();
 console.log('BASELINE REPRODUCED: snapshot committed, history failed, old caller had saved receipt');
 process.exit(0);
}
assert.equal(await run(s,c),'saved');assert.equal(activeSlot().state,c);assert.equal(JSON.parse(disk()).slots[0].state.messages.at(-1).content,'甲');assert.equal(db.tx.size,1);assert.equal(trace.length,1);assert.match(trace[0],/put:kv.*put:history_hot.*put:tx/);assert.equal(peekPendingHistory(c),null);
let h=await readHistoryState(scope());assert(h.ok);assert.equal(h.hot.events.length,1);assert.equal(h.pendingSpans.length,1);assert.equal(h.clock.elapsedTicks,null);
let d=next(c,'乙',false);assert.equal(await run(c,d),'saved');h=await readHistoryState(scope());assert(h.ok);assert.equal(h.hot.events.length,1);assert.equal(h.pendingSpans.length,2);assert.equal(h.clock.elapsedTicks,null);assert.equal(db.tx.size,2);
console.log('PASS event + checkpoint, previous pending spans preserved, no standalone snapshot commit');
for(const failure of ['kv','history_hot','tx','delete:outbox','complete']){
 s=await seed();c=next(s);const old=disk();fail=failure;assert.equal(await run(s,c),'failed');assert.equal(disk(),old);assertEmpty();assert.equal(activeSlot().state,s);assert(peekPendingHistory(c));assert(getSaveWriteBlockReason());assert.equal(await saveStateConfirmed(s),false);assert.equal(disk(),old);console.log('PASS rollback and fence:',failure);
}
s=await seed();c=next(s);const winner=JSON.stringify({...JSON.parse(disk()),activeId:'other-tab-won'});beforeTx=()=>db.kv.set('saves',winner);assert.equal(await run(s,c),'conflict');assert.equal(disk(),winner);assertEmpty();assert.equal(activeSlot().state,s);assert(peekPendingHistory(c));console.log('PASS stale cross-tab head aborts history and snapshot');
s=await seed();const old=disk();c=next(s);const candidate={...JSON.parse(old),activeId:'wrong'};const unauthorized=await executeTurnHistory({schemaVersion:1,rulesVersion:'24-p1',storeId:'wanshi',slotId:activeSlot().id,branchId:'main',baseRevision:0,batchId:'unauthorized',actor:'player',cause:'turn-save',commands:[],historyCheckpoint:true,historyPendingSpans:[{days:'2'}]},{expected:old,json:JSON.stringify(candidate)});assert.equal(unauthorized.status,'rejected');assert.equal(unauthorized.code,'UNAUTHORIZED');assert.equal(disk(),old);assertEmpty();console.log('PASS model/player attachment refused');
// Scope isolation: a timeline transition creates a distinct history branch;
// the old branch and its pending spans stay intact.
s=await seed();c=next(s,'主分支');assert.equal(await run(s,c),'saved');d=next(c,'第二分支');d.timeline={checkpoint:{},checkpointTurn:0,boundary:1,iteration:2,memory:[]};assert.equal(await run(c,d),'saved');let oldBranch=await readHistoryState(scope());let newBranch=await readHistoryState({...scope(),branchId:'main#2'});assert(oldBranch.ok&&newBranch.ok);assert.equal(oldBranch.hot.events[0].fact.summary,'主分支');assert.equal(newBranch.hot.events[0].fact.summary,'第二分支');assert.equal(newBranch.clock.branchId,'main#2');assert.equal(oldBranch.pendingSpans.length,1);console.log('PASS branch isolation, old history and clock preserved');
// A metadata-only/no-history turn still follows the existing CAS path.
s=await seed();c=structuredClone(s);c.messages.push({role:'assistant',content:'meta'});assert.equal(await run(s,c),'saved');assertEmpty();assert.deepEqual(trace,['legacy-cas']);console.log('PASS snapshot-only turn, no unnecessary history record');
// Full existing hot-window size, not a reduced test cap: verify overflow and
// failure after the snapshot write with a real archive event.
s=await seed();c=structuredClone(s);c.messages.push({role:'assistant',content:'长篇历史'});for(let i=0;i<HOT_EVENT_LIMIT;i++)addEvent(c,{summary:'事件 '+i,source:'ai',turn:i+1,at:i+1});
assert.equal(await run(s,c),'saved');h=await readHistoryState(scope());assert(h.ok);assert.equal(h.hot.events.length,HOT_EVENT_LIMIT);const archiveHead=disk();const priorHot=structuredClone(db.history_hot);const priorTx=db.tx.size;d=next(c,'溢出');fail='history_events';assert.equal(await run(c,d),'failed');assert.equal(disk(),archiveHead);assert.deepEqual(db.history_hot,priorHot);assert.equal(db.history_events.size,0);assert.equal(db.tx.size,priorTx);assert(peekPendingHistory(d));console.log('PASS full hot window + archive write failure rollback:',HOT_EVENT_LIMIT);
// Reload, then retry using a fresh candidate. Do not bypass the write fence.
fail=null;resetSavesForTests();await bootSaves();assert.equal(db.tx.size,priorTx+1);assert.equal([...db.tx.keys()].filter(k=>k.startsWith('archive-migrate:')).length,1);const enrolledTx=db.tx.size;s=activeSlot().state;d=next(s,'重新提交');assert.equal(await run(s,d),'saved');h=await readHistoryState(scope());assert(h.ok);assert.equal(h.hot.events.length,HOT_EVENT_LIMIT);assert.equal(h.archivedCount,1);assert.equal(db.tx.size,enrolledTx+1);assert.equal([...db.tx.keys()].filter(k=>k.startsWith('history:')).length,priorTx+1);console.log('PASS reload + archive rollover');
// Simulate an already incomplete archive. A checkpoint must not legitimize it
// by replacing the stored archivedCount with the smaller number.
db.history_events.clear();const incompleteHead=disk();const incompleteHot=structuredClone(db.history_hot);const incompleteTx=db.tx.size;c=next(d,'缺档检查',false);assert.equal(await run(d,c),'failed');assert.equal(disk(),incompleteHead);assert.deepEqual(db.history_hot,incompleteHot);assert.equal(db.tx.size,incompleteTx);console.log('PASS missing archive refuses new checkpoint instead of hiding data loss');
setSavesJsonBackendForTests(null);setV2BackendForTests(null);
