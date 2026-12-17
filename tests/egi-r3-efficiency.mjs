// Offline, synthetic traces through the actual production AttemptBudget.
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { openAttemptClosers, repairKernelEvents } from '../src/wanshi/core/kernel/crashTailRepair.ts';
import { AttemptBudget, isStaticBookRead } from '../src/wanshi/core/kernel/budget.ts';
import { canonicalizeToolArgs, RepeatToolReminder } from '../src/wanshi/core/kernel/repeatToolReminder.ts';
const scope='["fixture","life"]';
const A={name:'read_components',args:'{"section":"A"}',result:'book A',staticEvidenceScope:scope};
const B={...A,name:'read_world_logic',args:'{"section":"B"}',result:'book B'};
const C={...A,args:'{"section":"C"}',result:'book C'};
const trace=(b,steps)=>steps.map((entry,i)=>{
  const {calls,prose=0,kind='progress',requested=calls.length,index=i}=Array.isArray(entry)?{calls:entry}:entry;
  assert.equal(b.beginStep(index,i).action,'continue');
  b.reserveTools(requested,i);
  if(prose)b.observe({kind:'prose',chars:prose},i);
  for(const c of calls)b.observe({kind:'tool-result',...c},i);
  const decision=b.endStep(kind,i);
  return {decision,streak:b.snapshot.noProgressStreak,observation:b.staticReadObservation??null};
});
const runTrace=steps=>trace(new AttemptBudget(),steps);
const noObservations=rows=>assert.ok(rows.every(r=>r.observation===null));
const cases=[];const run=(name,fn)=>{fn();cases.push(name);console.log('PASS',name);};
run('exact collision counterexample does not falsely stop',()=>{
  const hash=s=>Array.from(s).reduce((h,c)=>(Math.imul(h,33)+c.charCodeAt(0))|0,5381);
  const values=['AaAa','AaB@','B@Aa','B@B@'];
  assert.equal(new Set(values).size,4);assert.equal(new Set(values.map(hash)).size,1);
  const rows=runTrace(values.map(result=>[{...A,result}]));
  assert.ok(rows.every(r=>r.decision.action==='continue'&&r.streak===0));noObservations(rows);
});
run('legacy identical adjacent receipts still stop on fourth batch',()=>{
  const r=runTrace([[A],[A],[A],[A]]);
  assert.deepEqual(r.map(x=>x.streak),[0,1,2,3]);assert.equal(r[3].decision.reason,'no-progress');
});
run('alternating ABAB: diagnostic on fourth, no stop',()=>{
  const r=runTrace([[A],[B],[A],[B]]);noObservations(r.slice(0,3));
  assert.deepEqual(r[3].observation,{consecutiveBatches:2,calls:1,receiptChars:B.result.length});
  assert.ok(r.every(x=>x.decision.action==='continue'&&x.streak===0));
});
run('ABCAB: diagnostic on fifth, no stop',()=>{
  const r=runTrace([[A],[B],[C],[A],[B]]);noObservations(r.slice(0,4));assert.equal(r[4].observation.consecutiveBatches,2);assert.equal(r[4].decision.action,'continue');
});
run('reordered JSON keys only affect advisory equality',()=>{
  const a={...A,args:'{"section":"A","extra":{"z":1,"a":2}}'};
  const a2={...a,args:'{"extra":{"a":2,"z":1},"section":"A"}'};
  const r=runTrace([[a],[B],[a2],[B]]);assert.equal(r[3].observation.consecutiveBatches,2);
});
run('scope changes reset history',()=>noObservations(runTrace([[A],[B],[{...A,staticEvidenceScope:'next'}],[{...B,staticEvidenceScope:'next'}]])));
run('new receipt resets repeated streak',()=>noObservations(runTrace([[A],[B],[A],[{...B,result:'new'}],[A]])));
run('new prose clears evidence history',()=>noObservations(runTrace([[A],[B],{calls:[A],prose:1},[B],[A]])));
run('unknown scope, nonstatic reads and writes are excluded',()=>{
  for(const c of [{...A,staticEvidenceScope:undefined},{...A,name:'get_context_remaining'},{...A,name:'tj_upsert_entry'}])noObservations(runTrace([[A],[B],[c],[B],[A]]));
});
run('skipped or interrupted calls clear history',()=>noObservations(runTrace([[A],[B],{calls:[A],requested:2},[B],[A]])));
run('empty, failed or downgrade batch clears history',()=>{
  for(const entry of [{calls:[],kind:'no-progress'},{calls:[A],kind:'failed'},{calls:[A],kind:'downgrade'}])noObservations(runTrace([[A],[B],entry,[B],[A]]));
});
run('step discontinuity clears history',()=>noObservations(runTrace([[A],[B],{calls:[A],index:5},{calls:[B],index:6}])));
run('mixed parallel batch with new evidence does not count as repeat',()=>noObservations(runTrace([[A],[B],[A],[B,C],[A]])));
run('malformed and overflowing arguments excluded',()=>{
  for(const args of ['{','null','[]','{"n":1e999}','{"n":"'+ 'x'.repeat(2048)+'"}'])noObservations(runTrace([[A],[B],[{...A,args}],[B],[A]]));
});
run('bounded history resets on oversized receipt or record limit',()=>{
  noObservations(runTrace([[A],[B],[{...A,result:'x'.repeat(16385)}],[B],[A]]));
  const keys=Array.from({length:33},(_,i)=>({...A,args:JSON.stringify({section:String(i)})}));
  noObservations(runTrace([...keys.map(x=>[x]),[keys[0]],[keys[1]]]));
  const huge=Array.from({length:5},(_,i)=>({...A,args:JSON.stringify({section:i}),result:'x'.repeat(16000)}));
  noObservations(runTrace([...huge.map(x=>[x]),[huge[0]],[huge[1]]]));
});
run('batch duplicate observations preserve counts, never alter requests',()=>{
  const r=runTrace([[A],[B],[A,A],[B,B]]);assert.deepEqual(r[3].observation,{consecutiveBatches:2,calls:2,receiptChars:2*B.result.length});
});
run('prototype key is ordinary data, not a setter or dropped field',()=>{
  const a=JSON.parse('{"__proto__":{"x":1},"section":"A"}');
  const b={section:'A'};
  assert.notEqual(canonicalizeToolArgs(a),canonicalizeToolArgs(b));
  assert.deepEqual(JSON.parse(canonicalizeToolArgs(a)),a);assert.equal({}.x,undefined);
  const reminder=new RepeatToolReminder({thresholds:[2]});assert.equal(reminder.observe('read_components',a),null);assert.equal(reminder.observe('read_components',b),null);assert.ok(reminder.observe('read_components',b));
});
run('advisory metadata contains no arguments, text or scope',()=>{
  const r=runTrace([[A],[B],[A],[B]]);assert.deepEqual(Object.keys(r[3].observation).sort(),['calls','consecutiveBatches','receiptChars']);
  assert.equal(isStaticBookRead('read_components'),true);assert.equal(isStaticBookRead('read_skill'),false);assert.equal(isStaticBookRead('tool_search'),false);
});
run('completed call with identity is not recovered as outcome unknown',()=>{
  const events=[];const add=(type,data)=>events.push({attemptId:'a',slotId:'s',seq:events.length+1,at:0,type,data});
  add('attempt-start',{});add('step-start',{step:0});
  for(const id of ['done','unknown','notStarted'])add('tool-call',{step:0,name:'read_components',callId:id,phase:'requested'});
  for(const id of ['done','unknown'])add('tool-call',{step:0,name:'read_components',callId:id,phase:'started'});
  add('tool-result',{step:0,name:'read_components',callId:'done',denied:false,invalidOutput:false,ms:1});
  const closed=openAttemptClosers(events).filter(e=>e.type==='tool-result');
  assert.deepEqual(closed.map(e=>[e.data.callId,e.data.error.code]),[['unknown','TOOL_OUTCOME_UNKNOWN'],['notStarted','TOOL_NOT_STARTED']]);
  const repaired=repairKernelEvents(events);assert.deepEqual(repairKernelEvents(repaired),repaired);
  // Old logs without IDs stay conservative; never guess a completion from a name.
  const old=structuredClone(events);delete old.at(-1).data.callId;
  assert.equal(openAttemptClosers(old).filter(e=>e.type==='tool-result').length,3);
  // Static source wiring check, not an executed full engine or storage replay.
  const engine=readFileSync(new URL('../src/wanshi/core/engine.ts',import.meta.url),'utf8');
  assert.match(engine,/type: 'tool-result', data: \{ step: round, name: c\.name, callId: c\.id, denied, invalidOutput,/);
});
mkdirSync('release/egi-r3-evidence',{recursive:true});
writeFileSync('release/egi-r3-evidence/a02-efficiency-test.json',JSON.stringify({passed:cases.length,cases,synthetic:true,modelCalls:0},null,2)+'\n');
