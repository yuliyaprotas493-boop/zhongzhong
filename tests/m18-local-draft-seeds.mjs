import assert from 'node:assert/strict';
import { normalizeCompositionSpec } from '../src/wanshi/genui/normalizeComposition.ts';
import { indexComposition } from '../src/wanshi/genui/state/scope.ts';
import { createRoomState } from '../src/wanshi/genui/isolation/rooms.ts';
import { carryDraft } from '../src/wanshi/genui/renderer/carryDraft.ts';
import { validateCompositionFrame } from '../src/wanshi/genui/renderer/validation.ts';

const read=(key)=>({type:'Text',props:{weight:'normal'},bind:{text:{expression:{ref:key}}}});
const input=(key,type='Input')=>({type,id:key+'-field',props:{name:key,label:key},bind:{value:{state:key}}});
const localButton={type:'Button',id:'reading-step',props:{label:'调整看法',action:{type:'updateLocalState',key:'pane',value:1}}};
const send={type:'Button',props:{label:'确认行动',action:{type:'submitIntent',value:'确认行动'}}};
const make=()=>({schema:'wanshi-composition',version:1,state:{pane:0,note:'原有几个字。',entry:'另有两句。'},
 root:{type:'Column',id:'draft-document',children:[read('note'),input('note'),read('entry'),input('entry','Textarea'),localButton]}});
const settle=doc=>normalizeCompositionSpec(doc,false,true);
const fresh=settle(make());
assert.equal(fresh.state.note,'原有几个字。');
assert.equal(fresh.state.entry,'另有两句。');
const idx=indexComposition(fresh), state=createRoomState(idx,{persist:false});
const normalized=validateCompositionFrame(fresh,{mode:'live'},state,idx);
assert.equal(normalized.id,'draft-document');
for (const [key,before] of Object.entries(make().state)) assert.equal(state.get(key),before);

const character=normalizeCompositionSpec(make());
assert.equal(character.state.note,'');
assert.equal(character.state.entry,'');
const forms=make();forms.root.children.push({type:'Disclosure',props:{label:'不在首屏',open:false},children:[send]});
settle(forms);
assert.equal(forms.state.note,'');
assert.equal(forms.state.entry,'');
const literal=make();literal.root.children.splice(0,1);
settle(literal);
assert.equal(literal.state.note,'');
assert.equal(literal.state.entry,'另有两句。');

const duplicate=make();duplicate.root.children.push({...input('note'),id:'another-field'});
settle(duplicate);
assert.equal(duplicate.state.note,'');
const mixed=make();mixed.root.children.push({type:'Radio',props:{name:'note',label:'方式',options:[{label:'甲',value:'甲'},{label:'乙',value:'乙'}]},bind:{value:{state:'note'}}});
settle(mixed);
assert.equal(mixed.state.note,'','a decision borrowing a draft key may not keep its authored sample');
const localOverwrite=make();localOverwrite.root.children.push({type:'Button',props:{label:'本地换字',action:{type:'updateLocalState',key:'note',value:'另一句'}}});
settle(localOverwrite);
assert.equal(localOverwrite.state.note,'');
const nested=make();nested.root.children.push({type:'Column',id:'left-room',state:{branch:'左稿'},children:[read('branch'),input('branch')]},
 {type:'Column',id:'right-room',state:{branch:'右稿'},children:[{...input('branch'),id:'right-field'}]});
settle(nested);
assert.equal(nested.root.children.at(-2).state.branch,'左稿');
assert.equal(nested.root.children.at(-1).state.branch,'');
const onlyUi=make();onlyUi.root.children.push({...input('other'),props:{name:'other',label:'other',value:'不应保留未绑定初值'},bind:undefined});
settle(onlyUi);
assert.equal(onlyUi.root.children.at(-1).props.value,'');
const forged=make();forged.root.children.push({type:'Button',props:{label:'未知',action:{type:'other',value:'x'}}});
settle(forged);
assert.equal(forged.state.note,'','uncertain outbound action fails closed');

// Persistence writes complete rooms; restore changes provenance of untouched
// fields to "draft". This must not make original prose pass as a player edit.
const memory=new Map();const storage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
const scope={saveId:'no-user-data',messageId:'1',fenceIndex:0};
const opts={scope,storage};
const b=createRoomState(idx,opts);
assert.equal(b.set('pane',1),true);
assert.equal(b.set('entry','玩家实际修改'),true);
assert.equal(b.persist().ok,true);
const c=createRoomState(idx,opts);
assert.equal(c.viewFor(fresh.root.children[1]).originOf('note'),'draft');
assert.equal(c.get('note'),'原有几个字。');
assert.equal(c.get('entry'),'玩家实际修改');

const next=make();next.root.children.push(send);
settle(next);
const nextIndex=indexComposition(next), target=createRoomState(nextIndex,{persist:false});
const events=[];
carryDraft({spec:fresh,state:c},{spec:next,state:target},{active:()=>true,remember:(path,event)=>events.push({path,value:event.value})});
assert.deepEqual(events.map(x=>x.value),['玩家实际修改']);
assert.equal(target.get('note'),'');
assert.equal(target.get('entry'),'玩家实际修改');
assert.equal(next.state.note,'');
console.log('PASS linked text seed, creation/hidden submit, independent rooms/decisions and persisted automatic-default carry');


const {parseCompositionMessage}=await import('../src/wanshi/genui/parser/index.ts');
const fence=String.fromCharCode(96).repeat(3);
const body=JSON.stringify(make());
const wrap=(text,tag='wanshi-ui')=>['','眼前的纸。',fence+tag,text,fence,''].join('\n');
const get=(text,life=true)=>parseCompositionMessage(text,true,false,life).parts.find(p=>p.kind==='composition')?.spec?.state?.note;
assert.equal(get(wrap(body)),'原有几个字。');
assert.equal(get(wrap(body),false),'');
assert.equal(get(body),'');
assert.equal(get(wrap(body,'json')),'');
assert.notEqual(get(wrap(body.replace('"pane":0,','"pane":0,,'))),'原有几个字。');
console.log('PASS complete-message entry: closed canonical life only');


const choose=(key='filter')=>({type:'Radio',id:key+'-radio',props:{name:key,label:'Browse modes',options:[{value:'all',label:'All records'},{value:'one',label:'One class'}]},bind:{value:{state:key}}});
const show=(key='filter')=>({type:'Text',props:{text:'Only observations'},when:{op:'neq',args:[{ref:key},{literal:'one'}]}});
const browse=()=>({schema:'wanshi-composition',version:1,state:{filter:'all',untouched:0},root:{type:'Column',id:'observe',children:[choose(),show()]}});
const f=browse(); settle(f);assert.equal(f.state.filter,'all','a read-only conditional view may retain its string default');
const select=browse();select.root.children[0].type='Select';settle(select);assert.equal(select.state.filter,'all');
const noRead=browse();delete noRead.root.children[1].when;settle(noRead);assert.equal(noRead.state.filter,'');
const bad=browse();bad.root.children[0].props.options[0].disabled=true;settle(bad);assert.equal(bad.state.filter,'');
const noAuthored=browse();delete noAuthored.state.filter;noAuthored.root.children[0].props.value='all';settle(noAuthored);assert.notEqual(noAuthored.state?.filter,'all');
const duplicateFilter=browse();duplicateFilter.root.children.push({...choose(),id:'reused-filter'});settle(duplicateFilter);assert.equal(duplicateFilter.state.filter,'');
const hiddenFilter=browse();hiddenFilter.root.children[0]={type:'Disclosure',props:{label:'Closed',open:false},children:[choose()]};settle(hiddenFilter);assert.equal(hiddenFilter.state.filter,'');
const withSubmit=browse();withSubmit.root.children.push({type:'Disclosure',props:{label:'Closed',open:false},children:[structuredClone(send)]});settle(withSubmit);assert.equal(withSubmit.state.filter,'');
const withOpaque=browse();withOpaque.root.children.push({type:'UnknownTestWrapper',children:[{type:'Text',props:{text:'A note'}}]});settle(withOpaque);assert.equal(withOpaque.state.filter,'');
const withMedia=browse();withMedia.root.children.push({type:'Media',props:{asset:'local-placeholder',kind:'image',alt:'Recorded image'}});settle(withMedia);assert.equal(withMedia.state.filter,'');
const otherRoom=browse();otherRoom.root.children.push({type:'Column',state:{filter:'one'},children:[choose()]});settle(otherRoom);assert.equal(otherRoom.state.filter,'all');
const childRoom=otherRoom.root.children.at(-1);
assert.notEqual(childRoom.children[0].bind.value.state,'filter');
assert.equal(childRoom.state[childRoom.children[0].bind.value.state],'');
assert.equal(normalizeCompositionSpec(browse()).state.filter,'');
const wire=(doc)=>JSON.stringify(doc);
const filterFrom=(text,life=true)=>parseCompositionMessage(text,true,false,life).parts.find(p=>p.kind==='composition')?.spec?.state?.filter;
assert.equal(filterFrom(wrap(wire(browse()))),'all');
assert.equal(filterFrom(wrap(wire(browse())),false),'');
assert.equal(filterFrom(wire(browse())),'');
assert.notEqual(filterFrom(wrap(wire(browse()).replace('"untouched":0','"untouched":0,'))),'all');
const prevIndex=indexComposition(f),filterOpts={scope:{...scope,messageId:'read-only-filter'},storage};
const oldView=createRoomState(prevIndex,filterOpts);
assert.equal(oldView.set('untouched',1),true);
assert.equal(oldView.persist().ok,true);
const restoredView=createRoomState(prevIndex,filterOpts);
assert.equal(restoredView.get('filter'),'all');
assert.equal(restoredView.viewFor(f.root.children[0]).originOf('filter'),'draft');
const submitNext=browse();submitNext.root.children.push(structuredClone(send));settle(submitNext);
const nextView=createRoomState(indexComposition(submitNext),{persist:false});
const chosenEvents=[];
carryDraft({spec:f,state:restoredView},{spec:submitNext,state:nextView},{active:()=>true,remember:(path,event)=>chosenEvents.push({path,value:event.value})});
assert.deepEqual(chosenEvents,[]);
assert.equal(nextView.get('filter'),'');
console.log('PASS closed presentation filters, original claims only, actions anywhere fail closed, and persisted authored choices do not carry into submissions.');
