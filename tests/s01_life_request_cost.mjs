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
const { commitScopedRecord, loadState } = storage;
const { resolveUncertainSettlement, intentSeedReceipts } = await load('genui/host/intentRouter.ts');
const select = s=>s.messages[0]?.compositions?.[0];
const wire = ()=>JSON.parse(db.kv.get('saves')).slots[0].state;
const rec = {id:'life-0123456789abcdef',phase:'queued',text:'去书房。',selection:JSON.stringify({'行动':'去书房'}),at:123};
const ref = {id:rec.id,messageIndex:0,fenceIndex:0};
const snapshot = {n:{'行动':'去书房'}};
async function seed(){setup();await bootSaves();const s=newGameState();s.phase='life';s.messages.push({role:'assistant',content:'原文',compositions:[{validated:true,at:100,state:snapshot,stateHash:'fixture-spec'}]});assert(await saveStateConfirmed(s));trace=[];return s}
async function reboot(){resetSavesForTests();await bootSaves();return loadState()}
const old=process.argv.includes('--r03');const helpers=old?null:await load('core/lifeRequest.ts');
const sizes=[100,1000,3000];
for(const size of sizes){const times=[];for(let i=0;i<8;i++){const s=await seed();const msg=s.messages.pop();for(let j=0;j<size;j++)s.messages.push({role:j%2?'assistant':'user',content:'同条件长篇合成历史'.repeat(40)+j});s.messages.push(msg);assert(await saveStateConfirmed(s));const pick=s=>s.messages.at(-1).compositions[0];const commit=fn=>commitScopedRecord(captureTurnHead(s),s,pick,fn,()=>true);const t=performance.now();if(old){assert.equal(await commit(r=>{r.submitted=rec.selection;r.at=rec.at;return true}),'saved');}else{assert.equal(await commit(r=>helpers.queueLifeRequest(r,rec)),'saved');assert.equal(await commit(r=>helpers.claimLifeRequest(r,rec.id)),'saved');}const ms=performance.now()-t;if(i>0)times.push(ms);}times.sort((a,b)=>a-b);console.log(JSON.stringify({messages:size+1,mode:old?'R03-one-commit':'R04-queue-and-claim',medianMs:times[3],samplesMs:times}));}
setSavesJsonBackendForTests(null);setV2BackendForTests(null);
