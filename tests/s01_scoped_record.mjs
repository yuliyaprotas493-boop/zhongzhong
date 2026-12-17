// Production storage + gate integration using a transaction-faithful in-memory
// test port. NOT a browser durability test. Run on isolated plain-object data.
import assert from 'node:assert/strict';
const sourceRoot = process.env.S01_SOURCE_ROOT ? new URL('file://' + process.env.S01_SOURCE_ROOT.replace(/\/$/, '') + '/') : new URL('../', import.meta.url);
const load = path => import(new URL('src/wanshi/' + path, sourceRoot));
const storage = await load('core/storage.ts');
const { bootSaves, activeSlot, saveStateConfirmed, captureTurnHead, saveTurnCandidate, resetSavesForTests, getSaveWriteBlockReason } = storage;
const { setSavesJsonBackendForTests, setV2BackendForTests, readHistoryState } = await load('core/saveIdb.ts');
const { queueHistoryDraft, recordUnverifiedTimeSpan, peekPendingHistory } = await load('core/history/pending.ts');
const { newGameState } = await load('types.ts');
const { executeTurnHistory } = await load('core/transaction/index.ts');
const { HOT_EVENT_LIMIT } = await load('core/history/archive.ts');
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
const { commitScopedRecord, newSlot, switchSlot, saveState, persistSaves, getSaves } = storage;
const { resolveUncertainSettlement, intentSeedReceipts } = await load('genui/host/intentRouter.ts');
const { closePendingEntry, reopenPendingEntry } = await load('core/ledger.ts');
const select=s=>s.messages[0]?.compositions?.[0];
const release=r=>resolveUncertainSettlement(r,'confirmed-not-committed',12345);
const disk=()=>JSON.parse(db.kv.get('saves'));
const diskReceipt=id=>select(disk().slots.find(s=>s.id===id).state);
async function seed(){setup();await bootSaves();const s=newGameState();s.phase='life';s.messages.push({role:'assistant',content:'原文',compositions:[{validated:true,at:100,settlement:'uncertain',uncertainAt:100,state:{x:{a:'草稿'}}}]});s.ledger={entries:[],pending:[{id:'p',raw:'账目',reason:'待核对'}]};assert(await saveStateConfirmed(s));trace=[];return s}
function hold(){let enter,release;const entered=new Promise(r=>enter=r),blocked=new Promise(r=>release=r);casHook=async()=>{enter();await blocked};return {entered,release}}
if(process.argv.includes('--baseline')){
 const s=await seed(),id=activeSlot().id,gate=hold();
 // R02 App.vue applyResolveUncertain's real storage + resolver sequence.
 assert(release(select(s)));assert.equal(saveState(s),true);await gate.entered;
 assert.equal(select(s).settlement,undefined);assert.equal(diskReceipt(id).settlement,'uncertain');
 fail='kv';gate.release();assert.equal(await storage.flushSaves(),false);
 assert.equal(select(s).settlement,undefined);assert.equal(diskReceipt(id).settlement,'uncertain');
 console.log('BASELINE REPRODUCED: R02 synchronous save accepted, live release visible, actual write failed');
 process.exit(0);
}
let s=await seed();let id=activeSlot().id;let head=captureTurnHead(s);let receipt=select(s),message=s.messages[0],nested=receipt.state;let gate=hold();
let done=false;const write=commitScopedRecord(head,s,select,release,()=>true).then(r=>{done=true;return r});await gate.entered;
assert.equal(done,false);assert.equal(receipt.settlement,'uncertain');assert.equal(diskReceipt(id).settlement,'uncertain');assert.equal(await commitScopedRecord(head,s,select,release,()=>true),'busy');assert.equal(saveState(s),false);assert.equal(persistSaves(),false);assert.equal(await saveTurnCandidate(head,s,structuredClone(s)),'conflict');
gate.release();assert.equal(await write,'saved');assert.equal(receipt.settlement,undefined);assert.equal(receipt.uncertainResolution,'confirmed-not-committed');assert.equal(s.messages[0],message);assert.equal(select(s),receipt);assert.equal(receipt.state,nested);assert.deepEqual(diskReceipt(id),receipt);assert.equal(intentSeedReceipts(id,s.messages,['life']).length,0);console.log('PASS no early release, duplicate and competing write denied, exact receipt + live identities retained');
s=await seed();id=activeSlot().id;head=captureTurnHead(s);receipt=select(s);const old=structuredClone(disk());fail='kv';assert.equal(await commitScopedRecord(head,s,select,release,()=>true),'failed');assert.deepEqual(disk(),old);assert.equal(receipt.settlement,'uncertain');assert(getSaveWriteBlockReason());assert.equal(intentSeedReceipts(id,s.messages,['life']).length,1);console.log('PASS write failure retains uncertain block and fences writes');
s=await seed();id=activeSlot().id;head=captureTurnHead(s);const other=newSlot('other',{persist:false});const otherState=structuredClone(s);assert(await saveStateConfirmed(otherState));assert.equal(await commitScopedRecord(head,s,select,release,()=>false),'conflict');assert.equal(select(otherState).settlement,'uncertain');assert.equal(diskReceipt(id).settlement,'uncertain');assert.equal(diskReceipt(other.id).settlement,'uncertain');console.log('PASS stale confirmation after switching slot cannot affect either slot');
s=await seed();id=activeSlot().id;head=captureTurnHead(s);gate=hold();let current=true;const late=commitScopedRecord(head,s,select,release,()=>current);await gate.entered;current=false;gate.release();assert.equal(await late,'detached');assert.equal(select(s).settlement,'uncertain');assert.equal(diskReceipt(id).settlement,undefined);assert(getSaveWriteBlockReason());assert.equal(persistSaves(),false);console.log('PASS late committed receipt is detached, never overwrites new live page, subsequent writes fenced');
s=await seed();id=activeSlot().id;head=captureTurnHead(s);gate=hold();const competing=commitScopedRecord(head,s,select,release,()=>true);await gate.entered;const winner=JSON.stringify({...disk(),activeId:'other-tab'});db.kv.set('saves',winner);gate.release();assert.equal(await competing,'conflict');assert.equal(db.kv.get('saves'),winner);assert.equal(select(s).settlement,'uncertain');console.log('PASS cross-tab CAS conflict leaves original live receipt blocked');
s=await seed();id=activeSlot().id;const entry=s.ledger.pending[0];const pick=s=>s.ledger.pending[0];assert.equal(await commitScopedRecord(captureTurnHead(s),s,pick,(_,c)=>closePendingEntry(c,'p'),()=>true),'saved');assert.equal(entry.closedBy,'player');assert.equal(s.ledger.pending[0],entry);assert.equal(disk().slots[0].state.ledger.pending[0].closedBy,'player');assert.equal(await commitScopedRecord(captureTurnHead(s),s,pick,(_,c)=>reopenPendingEntry(c,'p'),()=>true),'saved');assert.equal(entry.closedBy,undefined);// Disk JSON omits optional undefined keys; compare the existing wire representation.
assert.deepEqual(disk().slots[0].state,JSON.parse(JSON.stringify(s)));assert(Object.hasOwn(s,'mechanism'));console.log('PASS ledger close/reopen durable; unrelated state preserved');
s=await seed();id=activeSlot().id;assert.equal(await commitScopedRecord(captureTurnHead(s),s,select,r=>resolveUncertainSettlement(r,'confirmed-committed',12345),()=>true),'saved');assert(select(s).submitted);assert.equal(intentSeedReceipts(id,s.messages,['life']).length,1);assert.equal(diskReceipt(id).uncertainResolution,'confirmed-committed');console.log('PASS confirmed committed remains locked on replay');
s=await seed();id=activeSlot().id;assert.equal(await commitScopedRecord(captureTurnHead(s),s,select,release,()=>true),'saved');const previous=structuredClone(select(s));assert.equal(await commitScopedRecord(captureTurnHead(s),s,select,r=>{r.submitted='{"行动":"继续"}';r.at=12346;return true},()=>true),'saved');assert(select(s).submitted);assert.equal(await commitScopedRecord(captureTurnHead(s),s,select,r=>{delete r.submitted;Object.assign(r,previous);return true},()=>true),'saved');assert.deepEqual(diskReceipt(id),previous);console.log('PASS life receipt then durable compensation');
// R10: use the actual cold-mind publication adapter through the same CAS.
const {commitColdMind}=await load('core/mind/coldCommit.ts');
async function seedMind(){const s=await seed();s.mind={version:1,turn:1000,ledger:{facts:[{id:'f',text:'old'}],beliefs:[]},sceneMissStreak:2};assert(await saveStateConfirmed(s));return s}
s=await seedMind();let originalMind=s.mind;const originalMessage=s.messages[0];let nextMind={version:1,turn:1000,ledger:{facts:[{id:'f',text:'new'}],beliefs:[]}};head=captureTurnHead(s);gate=hold();let coldCommit=commitColdMind(head,s,nextMind,()=>true);await gate.entered;assert.equal(s.mind.ledger.facts[0].text,'old');assert.equal(disk().slots[0].state.mind.ledger.facts[0].text,'old');gate.release();assert.equal(await coldCommit,'saved');assert.equal(s.mind,originalMind);assert.equal(s.messages[0],originalMessage);assert.deepEqual(s.mind,nextMind);assert.deepEqual(disk().slots[0].state.mind,nextMind);console.log('PASS cold mind publishes only after CAS, clears removed keys, retains message identity');
s=await seedMind();head=captureTurnHead(s);fail='kv';assert.equal(await commitColdMind(head,s,nextMind,()=>true),'failed');assert.equal(s.mind.ledger.facts[0].text,'old');assert.equal(disk().slots[0].state.mind.ledger.facts[0].text,'old');console.log('PASS failed cold manifest CAS retains original hot mind');
s=await seedMind();head=captureTurnHead(s);s.mind.ledger.facts[0].text='intervening edit';assert.equal(await commitColdMind(head,s,nextMind,()=>true),'conflict');assert.equal(s.mind.ledger.facts[0].text,'intervening edit');console.log('PASS in-place concurrent mind mutation rejects stale cold candidate');
s=await seedMind();head=captureTurnHead(s);gate=hold();let sameGeneration=true;coldCommit=commitColdMind(head,s,nextMind,()=>sameGeneration);await gate.entered;sameGeneration=false;gate.release();assert.equal(await coldCommit,'detached');assert.equal(s.mind.ledger.facts[0].text,'old');assert.equal(disk().slots[0].state.mind.ledger.facts[0].text,'new');assert(getSaveWriteBlockReason());console.log('PASS late durable cold receipt is detached and fences writes instead of mutating current page');
setSavesJsonBackendForTests(null);setV2BackendForTests(null);
