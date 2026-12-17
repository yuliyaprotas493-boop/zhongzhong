import { strict as A } from 'node:assert';
import { boundedSuspendedProse, buildSuspendedTurn, loadSuspendedTurn, saveSuspendedTurn } from '../src/wanshi/core/kernel/turnSuspension.ts';

const proof = { savedAt:'2026-12-16T19:03:31Z', branch:'fixture-branch', revision:5, count:11, silent:false };
const fromPage = { ...buildSuspendedTurn({ turnId:'fixture-turn',slotId:'fixture-slot',reason:'pagehide',inputText:'沿石阶回去。' }), retryHead:proof };
const preview = boundedSuspendedProse('  瓦面有一滴雨。\n檐灯还亮着。  ');
A.deepEqual(preview, { text:'瓦面有一滴雨。\n檐灯还亮着。',clipped:false });
A.equal(boundedSuspendedProse(' \n '), undefined);
A.deepEqual(boundedSuspendedProse('雨'.repeat(3999)+'🫧尾'), { text:'雨'.repeat(3999),clipped:true });
const store={ value:null, counts:0, getItem(){return this.value},setItem(_,v){this.value=v;this.counts++} };
saveSuspendedTurn({...fromPage,prosePreview:preview},store);
A.deepEqual(loadSuspendedTurn(store).prosePreview,preview);
A.deepEqual(loadSuspendedTurn(store).retryHead,proof);
A.equal(loadSuspendedTurn(store).sampledProse,'');
for (const changed of [
 {retryHead:undefined}, {executedCallIds:['opaque-tool-fixture']}, {step:1},
 {reason:'manual'}, {prosePreview:{text:'过'.repeat(4001),clipped:true}},
 {prosePreview:{text:' ',clipped:false}}, {prosePreview:{text:'显示不了',clipped:'是'}},
]) {
 saveSuspendedTurn({...fromPage,prosePreview:preview,...changed},store);
 A(!loadSuspendedTurn(store)?.prosePreview, JSON.stringify(Object.keys(changed)));
}
saveSuspendedTurn({...fromPage,sampledProse:'遗留未验证交互信息'},store);
A.equal(loadSuspendedTurn(store).prosePreview,undefined);
A.deepEqual(loadSuspendedTurn(store).retryHead,proof);
const scarce={value:null,attempts:0,getItem(){return this.value},setItem(_,v){
 this.attempts++; if(JSON.parse(v).prosePreview)throw new Error('fixture quota'); this.value=v;
}};
saveSuspendedTurn({...fromPage,prosePreview:preview},scarce);
A.equal(scarce.attempts,2);
A.deepEqual(loadSuspendedTurn(scarce).retryHead,proof);
A.equal(loadSuspendedTurn(scarce).prosePreview,undefined);
console.log('Bounded visible text, supplementary Unicode, legacy/bad/untrusted metadata, and retry-critical quota fallback verified.');
