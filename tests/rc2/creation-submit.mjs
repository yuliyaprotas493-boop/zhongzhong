import assert from 'node:assert/strict';
import {normalizeCompositionSpec} from '../../src/wanshi/genui/normalizeComposition.ts';
import {prepareCompositionSubmission} from '../../src/wanshi/genui/submit.ts';
import {collectCreationComposition, inspectCreation,validateCreationFieldValues} from '../../src/wanshi/genui/creationContract.ts';
import {hasValidatedCompositionDelivery} from '../../src/wanshi/core/kernel/compositionDelivery.ts';
import {createRoomState} from '../../src/wanshi/genui/isolation/rooms.ts';
import {indexComposition} from '../../src/wanshi/genui/state/scope.ts';
import {newGameState} from '../../src/wanshi/types.ts';
import {readFileSync} from 'node:fs';
const button={type:'Button',props:{label:'确认人物',action:{type:'submitIntent',value:'落笔定命'}}};
const input=name=>({type:'Input',props:{name,label:name},bind:{value:{state:name}}});
const radio={type:'Radio',props:{name:'灵根',label:'灵根',options:[{value:'火灵根',label:'火灵根'},{value:'水灵根',label:'水灵根'}]},bind:{value:{state:'灵根'}}};
const doc=(keys,children)=>({schema:'wanshi-composition',version:1,state:Object.fromEntries(keys.map(k=>[k,''])),root:{type:'Column',children:[...children,button]}});
const cases=[doc(['姓名','性别','年龄','灵根'],[input('姓名'),input('性别'),input('年龄'),radio]),doc(['未寄出的信'],[input('未寄出的信')])];
const scope={saveId:'slot',messageId:'0',fenceIndex:0};
for(const wire of cases){
 const spec=normalizeCompositionSpec(wire);const state=createRoomState(indexComposition(spec),{persist:false});
 const g=newGameState('xianxia');g.messages.push({role:'assistant',protocol:2,content:'```wanshi-ui\n'+JSON.stringify(wire)+'\n```',compositions:[{validated:true,at:1}]});
 const save={id:'slot',name:'fixture',savedAt:'',state:g};
 const expected={};for(const key of Object.keys(spec.state)){const value=key==='年龄'?'22':key==='灵根'?'火灵根':key==='性别'?'女':'小满';assert.equal(state.set(key,value),true);expected[key]=value;}
 assert.equal(inspectCreation(spec,'xianxia').complete,true);
 const before=JSON.stringify(spec);
 for(const old of [false,true]){if(old)delete g.genre;
  const result=prepareCompositionSubmission(spec,state,scope,save,'xianxia','落笔定命');assert.equal(result.ok,true,result.errors.join('；'));assert.deepEqual({...result.answers},expected);assert.equal(JSON.stringify(spec),before);assert.equal(validateCreationFieldValues('xianxia',result.answers,result.context).ok,true);
 }
 g.genre='unknown';assert.equal(prepareCompositionSubmission(spec,state,scope,save,'xianxia','落笔定命').ok,false);
 g.genre='xianxia';assert.equal(prepareCompositionSubmission(spec,state,{...scope,saveId:'other'},save,'xianxia','落笔定命').ok,false);
 for(const key of Object.keys(spec.state))assert.equal(state.set(key,''),true);
 const blank=prepareCompositionSubmission(spec,state,scope,save,'xianxia','落笔定命');assert.equal(blank.ok,true,blank.errors.join('；'));assert.equal(validateCreationFieldValues('xianxia',blank.answers,blank.context).ok,true);
 assert.equal(validateCreationFieldValues('xianxia',{},undefined).ok,false);
}
assert.equal(inspectCreation(doc(['出身'],[input('出身')]),'xianxia').complete,false);
const invalid=doc(['constructor'],[input('constructor')]);assert.equal(inspectCreation(invalid,'xianxia').complete,false);
const s=newGameState();s.phase='life';delete s.genre;
const raw='```wanshi-ui\n'+JSON.stringify({schema:'wanshi-composition',version:1,root:{type:'Text',props:{text:'账目'}}})+'\n```';assert.equal(hasValidatedCompositionDelivery(raw,s,'slot'),true);s.genre='unknown';assert.equal(hasValidatedCompositionDelivery(raw,s,'slot'),false);
const app=readFileSync(new URL('../../src/wanshi/App.vue',import.meta.url),'utf8');assert.ok(app.includes('v-if="creationRecoveryVisible"'));assert.ok(app.includes('inspectCreation(entries[0].spec, genre.value.id).complete'));assert.ok(app.includes('@click="retryCreationForm"'));
console.log('PASS actual submission normal/legacy genre, custom fields, empty explicit confirmation, invalid scope/genre, detached delivery; static recovery wiring');
