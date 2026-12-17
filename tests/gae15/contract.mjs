import assert from 'node:assert/strict';
import {CORE_CONTRACT} from '../../src/wanshi/text/coreContract.ts';
import {CORE_CONTRACT_FINAL_VIEW,OPENING_CONTRACT,BARE_RETRY_CONTRACT,FALLBACK_PROMPT,selectLifeContractView} from '../../src/wanshi/text/fallbackPrompt.ts';
import {coreRulesFor,P0_SETTLEMENT_SENTENCE} from '../../src/wanshi/core/ablation.ts';
import {withTransactionRules} from '../../src/wanshi/text/transactionRules.ts';
import {egiProtocolFor,egiSlimProtocolFor} from '../../src/wanshi/text/egiProtocol.ts';
import {shrinkPromptRequired,dedupeContractFinal} from '../../src/wanshi/core/experiment/promptShrink.ts';
import {assertGenerationPayload,GENERATION_REQUIRED_KEYS} from '../../src/wanshi/core/generationContract.ts';
import {budgetRequest} from '../../src/wanshi/core/requestBudget.ts';
import {COMPONENTS_BOOK} from '../../src/wanshi/text/componentsBook.ts';
import {STORY_BOOK} from '../../src/wanshi/text/storyBook.ts';
import {creationRequestContract,assertCreationPayload} from '../../src/wanshi/core/creationRequestContract.ts';
const base={model:'offline-fixture',stream:true};const history=[{role:'user',content:'希望直观地调整计划，先比较再决定。'}];
let count=0,blocked=0,maxMust=0;
for(const [route,source] of Object.entries({normal:CORE_CONTRACT,opening:OPENING_CONTRACT,retry:BARE_RETRY_CONTRACT,noTools:FALLBACK_PROMPT}))for(const planLines of [false,true])for(const settlement of [false,true])for(const factAnchor of [false,true])for(const enabled of [false,true])for(const signal of [false,true]){
 const ablation={layers130:true,planLines,settlement,factAnchor};const final=coreRulesFor(ablation,CORE_CONTRACT_FINAL_VIEW);
 let core=coreRulesFor(ablation,source);if(!settlement)core=withTransactionRules(core,signal);if(!factAnchor)core=core.replace(P0_SETTLEMENT_SENTENCE,'');
 const req=shrinkPromptRequired({contract:dedupeContractFinal(core,final),contractFinal:final,genui:route==='retry'?egiSlimProtocolFor():egiProtocolFor('life'),settlement:settlement?'v2 fixture currency whitelist':'' ,authGuard:'局部观察不执行世界行动',ruling:'本轮测试裁决约束',adaptation:'旧档参考资料'.repeat(3000)},'life',{enabled,singleCopyFinal:true,gateBySignal:true,compressRedundancy:true,transferProgrammable:true,shrinkToolGuide:true},{adaptationMissing:signal,riskSignal:signal,transactionSignal:signal});
 const text=req.contract+'\n'+req.contractFinal;
 assert.ok(text.includes('实际请求')||text.includes('本轮请求'),route);
 assert.ok(text.includes('danger=ordinary|grave|lethal'),route);
 assert.ok(text.includes('局部观察'),route);
 assert.ok(!text.includes('以适配表为准'),route);
 if(settlement){assert.ok(text.includes('[报]\n决定|'),route);assert.ok(!text.includes('[状] 身体:+n'),route);assert.ok(!text.includes('[卷宗] 册名 ::'),route);assert.ok(!text.includes('[账] @操作号'),route);assert.ok(text.includes('wanshi-ui'),route);}
 else{assert.ok(text.includes('[状] 身体:+n'),route);assert.ok(text.includes('[卷宗]` 册名 ::'),route);assert.ok(text.includes('摘要字段固定'),route);}
 if(!planLines){assert.ok(!text.includes('通常顺序：四行 [计]'),route);assert.ok(!text.includes('[计][章][险][果][终] 照常'),route);assert.ok(!text.includes('正文前四行'),route);}
 for(const limit of [35000,50000]){
  let result;try{result=budgetRequest(base,{required:req,tiers:[]},history,[],limit);}catch(e){assert.match(String(e),/预算/);blocked++;continue;}
  assertGenerationPayload(JSON.stringify(result.body),req);maxMust=Math.max(maxMust,GENERATION_REQUIRED_KEYS.reduce((n,k)=>n+(req[k]?.length??0),0));count++;
  for(const key of GENERATION_REQUIRED_KEYS){const x=req[key];if(x){const broken=structuredClone(result.body);broken.messages[0].content=broken.messages[0].content.split(x).join('');assert.throws(()=>assertGenerationPayload(JSON.stringify(broken),req),/丢失必需段/);}}
 }
}
let routeCases=0;
for(const phase of ['life','character'])for(const useTools of [false,true])for(const opening of [false,true])for(const retry of [false,true])for(const minimal of [false,true])for(const mind of [false,true])for(const airp of [false,true])for(const strategy of [false,true])for(const settlement of [false,true])for(const planLines of [false,true]){
 const ablation={layers130:true,planLines,settlement,factAnchor:true},route={phase,useTools,opening,retry,minimal,mind,airp,strategy,txSignal:false};
 const original='完整请求合同及启用模块';const view=selectLifeContractView(original,ablation,route);
 if(phase!=='life'||!useTools||mind||airp||strategy||!(opening||retry||minimal)) assert.equal(view,original);
 else {assert.ok(view.includes('[章] 章号'));assert.equal(view.includes('[报]\n决定|'),settlement);assert.equal(view.includes('通常顺序：四行 [计]'),planLines);}
 routeCases++;
}
console.log('Engine route selector cases',routeCases);
const cr=creationRequestContract({genre:'xianxia',identityDraw:'散修'});for(const limit of [35000,50000]){const res=budgetRequest(base,{required:cr,tiers:[]},history,[],limit);assertGenerationPayload(JSON.stringify(res.body),cr);assertCreationPayload(JSON.stringify(res.body),cr);count++;}
assert.ok(!COMPONENTS_BOOK['输出协议'].includes('[状] 身体:'));assert.ok(!COMPONENTS_BOOK['输出协议'].includes('顺序：四行'));assert.ok(!STORY_BOOK['行动选择'].includes('5—7'));assert.ok(!STORY_BOOK['授权与暂停'].includes('以性别为准'));assert.ok(count>0);
console.log(JSON.stringify({assembledCases:count,explicitBudgetRejections:blocked,maxMandatoryChars:maxMust}));
console.log('PASS GAE15 contract view + shrink + budget serialized boundary matrix; no real Engine/network/browser claim');
