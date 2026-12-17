import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {egiModelScope,selectEgiSupply,commitEgiDiagnostics,writeEgiStatus,readEgiStatus,EGI_STATUS_KEY} from '../../src/wanshi/core/experiment/egiSupply.ts';
import {scenarioTierLines} from '../../src/wanshi/core/scenarioInjection.ts';
const mem=new Map(), storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v)};
const A=egiModelScope('p1','model-a'), B=egiModelScope('p1','model-b'), C=egiModelScope('p2','model-a');
const empty={slim:false,feedback:''};
const pick=(scope,recovery=true,save='s',phase='life')=>selectEgiSupply(phase,save,recovery,storage,scope);
const commit=(scope,errors,id='1',save='s',phase='life')=>commitEgiDiagnostics(save,id,phase,errors,storage,scope);
assert.equal(egiModelScope('','x'),undefined);assert.equal(egiModelScope('p',''),undefined);assert.equal(egiModelScope('p','x'.repeat(513)),undefined);
assert.notEqual(egiModelScope('a,b','c'),egiModelScope('a','b,c'));assert.notEqual(egiModelScope('p1','Model-a'),A);
writeEgiStatus({saveId:'s',phase:'life',errors:['legacy failure']},storage);
for(const scope of [A,B,C,undefined]) assert.deepEqual(pick(scope),empty);
commit(A,['A-failure']);assert.equal(pick(A).slim,true);assert.match(pick(A).feedback,/A-failure/);assert.equal(pick(A,false).slim,false);assert.match(pick(A,false).feedback,/A-failure/);
for(const scope of [B,C,undefined]) for(const recovery of [false,true]) assert.deepEqual(pick(scope,recovery),empty);
assert.deepEqual(pick(A,true,'other'),empty);assert.deepEqual(pick(A,true,'s','character'),empty);
commit(B,['B-failure'],'2');assert.match(pick(B).feedback,/B-failure/);assert.deepEqual(pick(A),empty);
// Simulate a late A result after selecting B. It must never be attributed to B.
commit(A,['late A'],'3');assert.deepEqual(pick(B),empty);assert.match(pick(A).feedback,/late A/);
const prev=mem.get(EGI_STATUS_KEY);commit(undefined,['unknown origin'],'4');assert.equal(mem.get(EGI_STATUS_KEY),prev);
commit(A,[],'5');assert.deepEqual(pick(A),empty);assert.equal(readEgiStatus(storage).modelScope,A);
commit(C,['C-failure'],'6');assert.deepEqual(pick(A),empty);assert.match(pick(C).feedback,/C-failure/);
mem.set(EGI_STATUS_KEY,JSON.stringify({...readEgiStatus(storage),at:Date.now()-31*60*1000}));assert.deepEqual(pick(C),empty);
const source=p=>readFileSync(new URL('../../src/wanshi/'+p,import.meta.url),'utf8');
const engine=source('core/engine.ts'),prompt=source('core/prompt.ts'),app=source('App.vue');
assert.ok(engine.includes('egiModelScope(cfg.id, requestModel)'));
// Scope retains its original positional argument, with an independent host-confirmed flag appended.
assert.ok(engine.includes('opts.explicitRecovery === true, egiScope, opts.firstChapterAfterCreation === true)'));
assert.ok(app.includes('const firstChapter = turn.create ? { firstChapterAfterCreation: true, manualFirstChapter: turn.create.host === HOST_CREATION } : undefined;'));
assert.ok(prompt.includes('lifeRounds,\n    firstChapterAfterCreation,\n    hasHooks'));
const first={phase:'life',lifeRounds:0,hasHooks:false,focusText:'拍卖门前',outlineText:''};
const baseOpen=scenarioTierLines(first);
const hostOpen=scenarioTierLines({...first,firstChapterAfterCreation:true});
assert.equal(scenarioTierLines({...first,firstChapterAfterCreation:false}).join('\n'),baseOpen.join('\n'));
assert.match(baseOpen.join('\n'),/至少3–5宗门/);
assert.doesNotMatch(hostOpen.join('\n'),/至少3–5宗门/);
assert.match(hostOpen[0],/先兑现玩家已确认身份/);
assert.deepEqual(baseOpen.filter(x=>x.includes('拍卖')),hostOpen.filter(x=>x.includes('拍卖')));
for(const [phase,lifeRounds] of [['character',0],['life',1],['life',9],['ended',0]]) {
 const ordinary={...first,phase,lifeRounds};
 assert.deepEqual(scenarioTierLines({...ordinary,firstChapterAfterCreation:true}),scenarioTierLines(ordinary));
}
assert.ok(engine.includes('model: base.model, egiScope, temperature:'));
assert.ok(prompt.includes('selectEgiSupply(st.phase, egiSaveId, egiRecovery, undefined, egiScope)'));
assert.ok(app.includes('expressionDiagnostics, undefined, audit?.egiScope)'));
console.log('PASS: legacy, unknown, model/profile, phase/save, late result attribution, clean retirement, expiry and static request-to-save wiring');
