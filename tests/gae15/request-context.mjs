import assert from 'node:assert/strict';
import {requestContext} from '../../src/wanshi/core/prompt.ts';
import {newGameState} from '../../src/wanshi/types.ts';
import {selectLifeContractView} from '../../src/wanshi/text/fallbackPrompt.ts';
import {dedupeContractFinal} from '../../src/wanshi/core/experiment/promptShrink.ts';
import {budgetRequest} from '../../src/wanshi/core/requestBudget.ts';
import {assertGenerationPayload} from '../../src/wanshi/core/generationContract.ts';
let count=0;
for(const phase of ['character','life'])for(const full of [false,true])for(const retry of [false,true])for(const minimal of [false,true])for(const settlement of [false,true])for(const planLines of [false,true])for(const shrink of [false,true]){
 const st=newGameState('xianxia');st.phase=phase;const text='请让我了解此地，并直观调整安排。';
 const ablation={layers130:true,factAnchor:true,planLines,settlement};const ctx=requestContext(st,full,'A',text,'',[],undefined,new Set(),[],[],'off',ablation,text,null,{enabled:shrink},'gae15-test',retry,'offline');
 ctx.required.contract=selectLifeContractView(ctx.required.contract,ablation,{phase,useTools:!full,opening:true,retry,minimal,mind:false,airp:ctx.airpSignalHit,strategy:ctx.strategySignalHit,txSignal:ctx.txSignalHit});
 ctx.required.contract=dedupeContractFinal(ctx.required.contract,ctx.required.contractFinal??'');
 const request=budgetRequest({model:'offline',stream:true},ctx,[{role:'user',content:text}],[],50000);assertGenerationPayload(JSON.stringify(request.body),ctx.required);
 const prompt=request.systemText;assert.ok(prompt.includes('wanshi-ui'));if(phase==='life') {assert.equal(prompt.includes('## v2 结算传输层'),settlement);assert.ok(!prompt.includes('通常顺序：四行 [计]')||planLines);}
 count++;
}
console.log('PASS actual requestContext + route + budget',count);
