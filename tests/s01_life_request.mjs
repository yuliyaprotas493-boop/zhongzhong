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
let db, fail, trace, beforeTx, casHook;
function setup(){
 db=Object.fromEntries(names.map(n=>[n,new Map()])); fail=null; trace=[]; beforeTx=null; casHook=null;
 globalThis.localStorage={getItem:()=>null,setItem:()=>{},removeItem:()=>{}};
 resetSavesForTests();
 setSavesJsonBackendForTests({supported:true,readSavesJson:async()=>db.kv.get('saves')??null,
   writeSavesJson:async s=>{db.kv.set('saves',s)}, writeSavesJsonIfChanged:async s=>{let old=db.kv.get('saves');db.kv.set('saves',s);return old!==s},deleteSavesJson:async()=>{db.kv.delete('saves')},
   compareAndSwapSavesJson:async(expected,s)=>{if(casHook)await casHook();if(fail==='kv')throw Error('injected CAS failure');if((db.kv.get('saves')??null)!==expected)return false;db.kv.set('saves',s);trace.push('legacy-cas');return true}});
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
const { commitScopedRecord, loadState } = storage;
const { resolveUncertainSettlement, intentSeedReceipts } = await load('genui/host/intentRouter.ts');
const select = s=>s.messages[0]?.compositions?.[0];
const wire = ()=>JSON.parse(db.kv.get('saves')).slots[0].state;
const rec = {id:'life-0123456789abcdef',phase:'queued',text:'去书房。',selection:JSON.stringify({'行动':'去书房'}),at:123};
const ref = {id:rec.id,messageIndex:0,fenceIndex:0};
const snapshot = {n:{'行动':'去书房'}};
async function seed(){setup();await bootSaves();const s=newGameState();s.phase='life';s.messages.push({role:'assistant',content:'原文',compositions:[{validated:true,at:100,state:snapshot,stateHash:'fixture-spec'}]});assert(await saveStateConfirmed(s));trace=[];return s}
async function reboot(){resetSavesForTests();await bootSaves();return loadState()}
if(process.argv.includes('--baseline')){
 let s=await seed();assert.equal(await commitScopedRecord(captureTurnHead(s),s,select,r=>{r.submitted=rec.selection;r.at=rec.at;return true},()=>true),'saved');
 s=await reboot();assert(select(s).submitted);assert.equal(select(s).state,undefined);assert.equal(select(s).stateHash,undefined);
 console.log('BASELINE REPRODUCED: R03 loadState drops valid component snapshot; pre-send receipt appears committed after restart without request outcome');process.exit(0);
}
const { queueLifeRequest, claimLifeRequest, settleLifeResponse, reviewLifeRequest, pendingLifeRequests, hasPendingLifeRequest, readLifeRequest }=await load('core/lifeRequest.ts');
const { sanitizeHistoricalMessages, historicalReceiptAuthorizes }=await load('protocol/legacyReadonly.ts');
const commit=(s,fn)=>commitScopedRecord(captureTurnHead(s),s,select,fn,()=>true);
const queue=s=>commit(s,r=>queueLifeRequest(r,rec));
const claim=s=>commit(s,r=>claimLifeRequest(r,rec.id));
const review=(s,decision)=>commit(s,r=>reviewLifeRequest(r,decision)&&resolveUncertainSettlement(r,decision,456));
let s=await seed();let original=wire();fail='kv';assert.equal(await queue(s),'failed');assert.deepEqual(wire(),original);assert.equal(hasPendingLifeRequest(s),false);console.log('PASS queue failure: no live/disk pending journal, no claim');
s=await seed();assert.equal(await queue(s),'saved');assert.equal(select(wire()).lifeRequest.phase,'queued');assert.equal(select(wire()).submitted,undefined);s=await reboot();assert.deepEqual(select(s).state,snapshot);assert.equal(select(s).stateHash,'fixture-spec');assert.deepEqual(pendingLifeRequests(s),[{...ref,record:rec}]);assert.equal(intentSeedReceipts(activeSlot().id,s.messages,['life'])[0].settlement,'uncertain');assert.equal(await queue(s),'unchanged');assert.equal(await review(s,'confirmed-committed'),'unchanged');assert.equal(await review(s,'confirmed-not-committed'),'saved');assert.equal(select(wire()).lifeRequest.phase,'cancelled');assert.equal(hasPendingLifeRequest(s),false);assert.equal(select(s).submitted,undefined);console.log('PASS actual loadState: queued survives reboot with room snapshot; no committed flag; explicit cancellation only');
s=await seed();assert.equal(await queue(s),'saved');original=wire();fail='kv';assert.equal(await claim(s),'failed');assert.deepEqual(wire(),original);assert.equal(select(s).lifeRequest.phase,'queued');console.log('PASS claim failure preserves queued journal');
s=await seed();assert.equal(await queue(s),'saved');assert.equal(await commit(s,r=>claimLifeRequest(r,'wrong')),'unchanged');assert.equal(await claim(s),'saved');assert.equal(await claim(s),'unchanged');s=await reboot();assert.equal(select(s).lifeRequest.phase,'claimed');assert.equal(select(s).submitted,undefined);assert(hasPendingLifeRequest(s));assert.equal(intentSeedReceipts(activeSlot().id,s.messages,['life'])[0].settlement,'uncertain');assert.equal(await review(s,'confirmed-committed'),'saved');assert.equal(select(wire()).lifeRequest.phase,'reviewed-effective');assert(select(wire()).submitted);assert.equal(hasPendingLifeRequest(s),false);console.log('PASS claim single-use, restart remains unknown, manual effective review durable');
s=await seed();await queue(s);await claim(s);s=await reboot();assert.equal(await review(s,'confirmed-not-committed'),'saved');assert.equal(select(wire()).lifeRequest.phase,'reviewed-not-effective');assert.equal(select(wire()).submitted,undefined);assert.equal(await queue(s),'saved');console.log('PASS explicit not-effective review releases for fresh authorization');
// A removed event must not resurrect. But the response still has to reach the disk,
// or report failure if the actual snapshot write cannot commit.
for (const fault of [false,true]) {
 s=await seed();await queue(s);await claim(s);const before=wire()
 const candidate=structuredClone(s)
 candidate.messages.push({role:'user',content:rec.text},{role:'assistant',content:'已清理事件的正文'})
 assert(settleLifeResponse(candidate,ref,false))
 addEvent(candidate,{summary:'撤回的事件',source:'ai',turn:3,at:123})
 candidate.eventLog.events.length=0
 fail=fault?'kv':null
 assert.equal(await saveTurnCandidate(captureTurnHead(s),s,candidate),fault?'failed':'saved')
 assert.equal(db.history_hot.size,0);assert.equal(db.tx.size,0)
 if (fault) {assert.deepEqual(wire(),before);assert.equal(select(s).lifeRequest.phase,'claimed')}
 else {assert.equal(wire().messages.at(-1).content,'已清理事件的正文');assert.equal(select(wire()).lifeRequest.phase,'response-saved')}
 fail=null;s=await reboot();assert.equal(select(s).lifeRequest.phase,fault?'claimed':'response-saved')
 console.log('PASS removed-event snapshot '+(fault?'failure rolls back':'receipt survives reload'))
}
for(const partial of [false,true]){
 s=await seed();assert.equal(await queue(s),'saved');assert.equal(await claim(s),'saved');const candidate=structuredClone(s);candidate.messages.push({role:'user',content:rec.text},{role:'assistant',content:'正文',...(partial?{silent:true}:{})});assert.equal(settleLifeResponse(candidate,{...ref,id:'wrong'},partial),false);assert(settleLifeResponse(candidate,ref,partial));assert.equal(settleLifeResponse(candidate,ref,partial),false);addEvent(candidate,{summary:'行动回应',source:'ai',turn:3,at:123});
 if(!partial){original=wire();fail='history_hot';assert.equal(await saveTurnCandidate(captureTurnHead(s),s,candidate),'failed');assert.deepEqual(wire(),original);assert.equal(select(s).lifeRequest.phase,'claimed');assert.equal(db.tx.size,0);console.log('PASS history fault: response, journal terminal state and history all roll back');fail=null;s=await reboot();assert.equal(select(s).lifeRequest.phase,'claimed');}
 assert.equal(await saveTurnCandidate(captureTurnHead(s),s,candidate),'saved');s=await reboot();assert.equal(select(s).lifeRequest.phase,partial?'partial-saved':'response-saved');assert.equal(select(s).submitted,rec.selection);assert.equal(hasPendingLifeRequest(s),false);assert.equal(s.messages.at(-1).content,'正文');assert.equal(db.history_hot.size,1);console.log('PASS atomic '+(partial?'partial':'complete')+' response + terminal journal + history');
}
s=await seed();await queue(s);const stale=captureTurnHead(s);const winner=JSON.stringify({...JSON.parse(db.kv.get('saves')),activeId:'winner'});db.kv.set('saves',winner);assert.equal(await commitScopedRecord(stale,s,select,r=>claimLifeRequest(r,rec.id),()=>true),'conflict');assert.equal(db.kv.get('saves'),winner);assert.equal(select(s).lifeRequest.phase,'queued');console.log('PASS stale claim CAS rejects cross-tab winner');
s=await seed();const imported=structuredClone(s);imported.messages[0].compositions=[null,{validated:true,at:100,lifeRequest:{...rec,phase:'claimed',capabilityGrant:{trusted:true}},submitted:'fake',state:snapshot,stateHash:'fixture-spec',allowedIntents:['life']}];const report=sanitizeHistoricalMessages(imported);const sanitized=imported.messages[0].compositions;assert.equal(sanitized.length,2);assert.equal(sanitized[0].validated,false);assert.equal(sanitized[1].lifeRequest.phase,'claimed');assert.equal(sanitized[1].submitted,undefined);assert.equal(sanitized[1].settlement,'uncertain');assert.equal(sanitized[1].lifeRequest.capabilityGrant,undefined);assert.equal(sanitized[1].allowedIntents,undefined);assert.deepEqual(sanitized[1].state,snapshot);assert.equal(historicalReceiptAuthorizes(sanitized[1],'life'),false);assert(report.quarantined.length);assert.equal(readLifeRequest({id:'bad'}),null);console.log('PASS import: no authority revival, invalid fence does not shift subsequent indexes, pending stays blocked');
setSavesJsonBackendForTests(null);setV2BackendForTests(null);
