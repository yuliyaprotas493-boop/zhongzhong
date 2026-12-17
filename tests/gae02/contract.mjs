// Offline checks using real contracts, submission validator and budgeter. Not a model evaluation.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {egiProtocolFor,egiSlimProtocolFor} from '../../src/wanshi/text/egiProtocol.ts';
import {EXPRESSION_AUTHORITY,EXPRESSION_COMPOSITION} from '../../src/wanshi/text/expressionIntent.ts';
import {CORE_CONTRACT} from '../../src/wanshi/text/coreContract.ts';
import {OPENING_CONTRACT,BARE_RETRY_CONTRACT,FALLBACK_PROMPT,CORE_CONTRACT_FINAL_VIEW} from '../../src/wanshi/text/fallbackPrompt.ts';
import {creationRequestContract,assertCreationPayload} from '../../src/wanshi/core/creationRequestContract.ts';
import {creationKeys,collectCreationComposition,inspectCreation} from '../../src/wanshi/genui/creationContract.ts';
import {GENRE_ORDER} from '../../src/wanshi/text/genres.ts';
import {budgetRequest} from '../../src/wanshi/core/requestBudget.ts';
import {needsSlimLifeSupply,egiErrorFeedback,writeEgiStatus,clearEgiErrors,EGI_STATUS_KEY} from '../../src/wanshi/core/experiment/egiSupply.ts';
import {parseCompositionMessage} from '../../src/wanshi/genui/parser/index.ts';
import {normalizeCompositionSpec} from '../../src/wanshi/genui/normalizeComposition.ts';
const life=egiProtocolFor('life'), character=egiProtocolFor('character'), slim=egiSlimProtocolFor();
for(const p of [life,character,slim]){assert.ok(p.includes(EXPRESSION_AUTHORITY));assert.ok(p.includes(EXPRESSION_COMPOSITION));}
const base={model:'offline-fixture',stream:true,max_tokens:4096};
const history=[{role:'user',content:'继续'}];
const budget=(required,limit=35000)=>budgetRequest(base,{required,tiers:[]},history,[],limit);
for(const [name,contract] of Object.entries({normal:CORE_CONTRACT,opening:OPENING_CONTRACT,retry:BARE_RETRY_CONTRACT,fallback:FALLBACK_PROMPT})){
 for(const p of [life,slim]){
  assert.ok(contract.includes(EXPRESSION_AUTHORITY),name);
  const required={contract,genui:p,contractFinal:CORE_CONTRACT_FINAL_VIEW,bookIndex:'次要资料。'.repeat(15000)};
  const {body,systemText}=budget(required,50000);
  assert.ok(body.messages[0].content.includes(p));assert.ok(systemText.endsWith(CORE_CONTRACT_FINAL_VIEW));
  assert.ok(JSON.stringify(body).length<=50000);
 }
 console.log('PASS budget and contract',name);
}
for(const genre of GENRE_ORDER){
 const required=creationRequestContract({genre});
 assert.ok(required.genui.includes(creationKeys(genre).join('、')));
 const {body}=budget(required);assertCreationPayload(JSON.stringify(body),required);
 const doc=JSON.parse(character.match(/：({"schema":"wanshi-composition".*?})。节点/)[1]);
 assert.ok(inspectCreation(normalizeCompositionSpec(doc),genre).complete,genre);
 const custom=structuredClone(doc);custom.state={未寄出的信:''};custom.root.children[0].props.name='未寄出的信';custom.root.children[0].bind.value.state='未寄出的信';
 const result=collectCreationComposition(normalizeCompositionSpec(custom),{未寄出的信:'给故乡的妹妹'},genre);
 assert.equal(result.ok,true,`${genre}: ${result.errors.join('；')}`);
}
console.log('PASS creation known/custom keys',GENRE_ORDER.length);
const store=new Map();const storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)};
writeEgiStatus({saveId:'A',noInteraction:true},storage);assert.equal(needsSlimLifeSupply('A',storage),false);
writeEgiStatus({saveId:'A',errors:['invalid field']},storage);assert.ok(needsSlimLifeSupply('A',storage));assert.ok(!needsSlimLifeSupply('B',storage));assert.ok(!needsSlimLifeSupply(undefined,storage));assert.ok(egiErrorFeedback('A',storage).includes('invalid field'));
writeEgiStatus({saveId:'B',noInteraction:true},storage);assert.ok(!needsSlimLifeSupply('B',storage));
writeEgiStatus({saveId:'B',errors:['invalid field']},storage);clearEgiErrors('B',storage);assert.ok(!needsSlimLifeSupply('B',storage));
writeEgiStatus({saveId:'B',errors:['invalid field']},storage);store.set(EGI_STATUS_KEY,JSON.stringify({...JSON.parse(store.get(EGI_STATUS_KEY)),at:Date.now()-31*60000}));assert.ok(!needsSlimLifeSupply('B',storage));
console.log('PASS diagnostic isolation and expiry');
const prose='她在桥头站定。\n“你还记得我吗？”\n他迟疑了片刻。';
const parsed=parseCompositionMessage(prose,true);assert.equal(parsed.failed,false);assert.ok(parsed.parts.every(x=>x.kind==='text'));
const engine=readFileSync(new URL('../../src/wanshi/core/engine.ts',import.meta.url),'utf8');assert.ok(!engine.includes('missingLifeInteraction'));assert.ok(!engine.includes('上文已停在抉择点却没有交还交互'));
console.log('PASS plain prose + removal of heuristic supplement (static engine check)');
