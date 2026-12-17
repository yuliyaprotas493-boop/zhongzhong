import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {newGameState} from '../../src/wanshi/types.ts';
import {currentCreationReceipt,prepareCompositionSubmission} from '../../src/wanshi/genui/submit.ts';
import {canRequestCreationRecovery,creationBlocker} from '../../src/wanshi/interactionGuards.ts';
import {normalizeCompositionSpec} from '../../src/wanshi/genui/normalizeComposition.ts';
import {createRoomState} from '../../src/wanshi/genui/isolation/rooms.ts';
import {indexComposition} from '../../src/wanshi/genui/state/scope.ts';
import {creationRequest,CREATION_PHASE_CONTRACT} from '../../src/wanshi/text/creationRequest.ts';
import {creationRequestContract} from '../../src/wanshi/core/creationRequestContract.ts';
import {CREATION_RULES} from '../../src/wanshi/text/creationRules.ts';
const wire={schema:'wanshi-composition',version:1,state:{姓名:''},root:{type:'Column',children:[{type:'Input',props:{name:'姓名',label:'姓名'},bind:{value:{state:'姓名'}}},{type:'Button',props:{label:'确认',action:{type:'submitIntent',value:'落笔定命'}}}]}};
const spec=normalizeCompositionSpec(wire);const local=createRoomState(indexComposition(spec),{persist:false});local.set('姓名','小满');
const msg={role:'assistant',protocol:2,content:'```wanshi-ui\n'+JSON.stringify(wire)+'\n```',compositions:[{validated:true,at:1}]};
const fresh=()=>{const state=newGameState('xianxia');state.messages=[structuredClone(msg)];return state;};
const scope={saveId:'one',messageId:'0',fenceIndex:0};
function check(g,expected,reason){assert.equal(!!currentCreationReceipt(g,0,0,'xianxia'),expected,reason);assert.equal(prepareCompositionSubmission(spec,local,scope,{id:'one',name:'test',savedAt:'',state:g},'xianxia','落笔定命').ok,expected,reason);}
check(fresh(),true,'valid');const old=fresh();delete old.genre;check(old,true,'legacy genre');
for(const [reason,mutate] of Object.entries({missing:g=>delete g.messages[0].compositions,unvalidated:g=>g.messages[0].compositions[0].validated=false,silent:g=>g.messages[0].silent=true,planning:g=>g.messages[0].planning=true,meta:g=>g.messages[0].turnKind='meta',user:g=>g.messages[0].role='user',historical:g=>g.messages.push({role:'assistant',content:'继续讨论'}),submitted:g=>g.messages[0].compositions[0].submitted='{}',uncertain:g=>g.messages[0].compositions[0].settlement='uncertain',ended:g=>g.ended=true,life:g=>g.phase='life',unknown:g=>g.genre='unknown'})){const g=fresh();mutate(g);check(g,false,reason);}
// A later fresh panel must not bypass a prior committed or unresolved creation.
for (const lock of [{submitted:'done'},{settlement:'uncertain'}]) {
 const game=fresh(), old=game.messages[0];
 old.compositions=[{validated:true,at:1,...lock}];
 game.messages.push(structuredClone(msg));
 assert.deepEqual(creationBlocker(game.messages),{index:0,fenceIndex:0,status:lock.submitted?'submitted':'uncertain'});
 assert.equal(currentCreationReceipt(game,1,0,'xianxia'),undefined);
 assert.equal(prepareCompositionSubmission(spec,local,{...scope,messageId:'1'},{id:'one',name:'test',savedAt:'',state:game},'xianxia','落笔定命').ok,false);
 // Confirmed restarts replace the world; prior receipts have no cross-save authority.
 const replacement=newGameState('xianxia');
 assert.equal(creationBlocker(replacement.messages),undefined);
 replacement.messages.push(structuredClone(msg));
 check(replacement,true,'new world does not inherit the previous receipt');
}
const base={phase:'character',ended:false,idle:true,hasPanel:false,messages:[]};
for(const messages of [[],[{role:'assistant',content:'1. 姓名'}],[{role:'assistant',silent:true,content:'中断'}],[{role:'assistant',turnKind:'meta',content:'场外'}],[{role:'user',content:'待补充'}],[{role:'assistant',interactive:[{done:false}],content:'旧菜单'}]])assert.equal(canRequestCreationRecovery({...base,messages}),true);
for(const mutation of [{idle:false},{hasPanel:true},{phase:'life'},{ended:true},{messages:[{compositions:[{submitted:'{}'}]}]},{messages:[{compositions:[{settlement:'uncertain'}]}]}])assert.equal(canRequestCreationRecovery({...base,...mutation}),false);
assert.equal(creationRequestContract({genre:'xianxia'}).contract,CREATION_PHASE_CONTRACT);assert.match(creationRequest(),/可以填写、选择并最后确认/);assert.match(CREATION_RULES,/首次进入创角、重建界面.*直接交付/);
const app=readFileSync(new URL('../../src/wanshi/App.vue',import.meta.url),'utf8');
assert.match(app,/const partial = !turn\.create && !complete/);
assert.match(app,/!currentCreationReceipt\(candidate, selected\.messageIndex, selected\.fenceIndex, candidateGenre\)/);
assert.equal((app.match(/creationSubmitting\.value = false; finishCreationIntent\(\);/g)||[]).length,2);
console.log('PASS current receipt + actual submission rejects stale/unvalidated/partial/meta/uncertain; recovery predicate + contract + App wiring');
