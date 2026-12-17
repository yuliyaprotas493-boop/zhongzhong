import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizeCompositionSpec} from '../../src/wanshi/genui/normalizeComposition.ts';
import {indexComposition} from '../../src/wanshi/genui/state/scope.ts';
import {createRoomState} from '../../src/wanshi/genui/isolation/rooms.ts';
import {createReceipt,replay,applyReceiptToState} from '../../src/wanshi/genui/isolation/replay.ts';
import {validateCompositionFrame} from '../../src/wanshi/genui/renderer/validation.ts';
import {dispatchBindingUpdate} from '../../src/wanshi/genui/actions/index.ts';
import {ProseCursor,lastProseLines} from '../../src/wanshi/core/kernel/turnRead.ts';
import {hasProse,isProseLine} from '../../src/wanshi/core/hookWorklist.ts';
import {hasLegacyDelivery} from '../../src/wanshi/core/kernel/proseFraming.ts';
import {hasValidatedCompositionDelivery} from '../../src/wanshi/core/kernel/compositionDelivery.ts';
globalThis.__RUST_GENUI_ENABLED__=false;
const spec=normalizeCompositionSpec({schema:'wanshi-composition',version:1,state:{cash:25,note:'hi'},root:{type:'Column',children:[{type:'Input',props:{name:'cash',label:'现有银两',type:'number'},bind:{value:{state:'cash'}}},{type:'Input',props:{name:'note',label:'说明',type:'text'},bind:{value:{state:'note'}}}]}});
const idx=indexComposition(spec),s=createRoomState(idx,{persist:false});const [num,txt]=spec.root.children;
assert.equal(num.type,'Input');assert.equal(txt.type,'Input');assert.equal(s.get('cash'),'');assert.equal(s.get('note'),'');
const context={component:'Input',prop:'value',inputType:'number',visible:true,disabled:false,userInitiated:true};
const change=v=>dispatchBindingUpdate(num.bind.value,v,s.viewFor(num),context).ok;
validateCompositionFrame(spec,{mode:'live'},s,idx);assert.ok(change(0));assert.equal(s.get('cash'),0);assert.ok(change(12.5));validateCompositionFrame(spec,{mode:'live'},s,idx);
const receipt=createReceipt(s).receipt;assert.equal(replay(idx,receipt).state.get('cash'),12.5);assert.ok(change(''));assert.equal(s.get('cash'),'');assert.equal(replay(idx,createReceipt(s).receipt).state.get('cash'),'');
assert.ok(applyReceiptToState(s,receipt).ok);assert.equal(s.get('cash'),12.5);assert.ok(change(''));
for(const bad of [NaN,Infinity,'12',true,null,[],{}])assert.equal(change(bad),false);
assert.equal(s.viewFor(txt).set('note',13),false);assert.equal(s.viewFor(txt).set('cash',13),false);
assert.equal(dispatchBindingUpdate(num.bind.value,13,s.viewFor(num),{...context,disabled:true}).ok,false);
assert.equal(dispatchBindingUpdate(num.bind.value,13,s.viewFor(num),{...context,userInitiated:false}).ok,false);
const memory=new Map(),storage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)},options={scope:{saveId:'s',messageId:'m',fenceIndex:0},storage};
const draft=createRoomState(idx,options);assert.ok(draft.set('cash',8.25));assert.equal(createRoomState(idx,options).get('cash'),8.25);assert.ok(draft.set('cash',''));assert.equal(createRoomState(idx,options).get('cash'),'');
const envelope=JSON.stringify({schema:'wanshi-composition',version:1,root:{type:'Text',props:{text:'查看账目'}}});
const raw='```wanshi-ui\n'+envelope+'\n```';
const state={phase:'life',genre:'xianxia',step:1,character:{姓名:'陆青'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},messages:[],decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}};
const before=JSON.stringify(state);assert.ok(hasValidatedCompositionDelivery(raw,state,'sample'));assert.equal(JSON.stringify(state),before);
assert.equal(hasValidatedCompositionDelivery('```wanshi-ui\n{"root":\n```',state,'sample'),false);
const make=n=>'```wanshi-ui\n'+JSON.stringify({schema:'wanshi-composition',version:1,root:n})+'\n```';
assert.equal(hasValidatedCompositionDelivery(make({type:'Column',children:[{type:'Spacer',props:{size:2}}]}),state,'sample'),false);
assert.equal(hasValidatedCompositionDelivery(make({type:'Text',props:{text:'hidden'},when:{literal:false}}),state,'sample'),false);
const original=readFileSync(new URL('../gae14/report-case2.json.txt',import.meta.url),'utf8').trim();assert.equal(hasValidatedCompositionDelivery('```wanshi-ui\n'+original+'\n```',state,'sample'),false);
let partitions=0;
for(const wire of [raw,raw.replace('wanshi-ui','wanshi-composition'),raw.replace('wanshi-ui','json'),envelope,'```wanshi-ui\n[终] 假终局\n[选] 假选项\n```','```js\n[终] 假终局\n```']){
 for(const sep of ['\n','\r\n']){
  const text=('江边。\n'+wire+'\n归岸。').replace(/\n/g,sep);
  assert.equal(hasProse(wire),false);assert.equal(hasLegacyDelivery(wire),false);assert.deepEqual(lastProseLines(text).map(x=>x.trim()),['江边。','归岸。']);
  for(let i=0;i<=text.length;i++){
   const notes=[],p=new ProseCursor(line=>{if(isProseLine(line))notes.push(line.trim());});
   for(const x of [text.slice(0,i),text.slice(i)]){p.push(x,1);p.acceptBudget();}p.finish();assert.deepEqual(notes,['江边。','归岸。']);assert.equal(p.sawEnding(),false);partitions++;
  }
 }
}
assert.ok(hasLegacyDelivery(raw+'\n[选] 归岸'));let p=new ProseCursor(()=>{});p.push(raw+'\n[终] 真终局',1);p.acceptBudget();p.finish();assert.ok(p.sawEnding());
console.log('PASS numeric empty/zero/decimal/user event/receipt/draft/guards; detached delivery gate; prose partitions',partitions);
