import a from 'node:assert/strict';
import {indexComposition} from '../src/wanshi/genui/state/scope.ts';
import {createRoomState} from '../src/wanshi/genui/isolation/rooms.ts';
const store = new Map();
const storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
const input=(key,type)=>({type:'Input',id:key,props:{type,name:key,label:key},bind:{value:{state:key}}});
const cell=(f,lab,qty)=>({type:'Column',id:lab+'row',props:{draftRowFields:[lab,qty]},when:{ref:f},
 children:[input(lab,'text'),input(qty,'number'),{type:'Button',id:f+'del',props:{label:'删除',action:{type:'updateLocalState',key:f,value:false}}}]});
const add=f=>({type:'Button',id:f+'add',props:{label:'新增',action:{type:'updateLocalState',key:f,value:true}}});
const left=cell('left','a','aq'),right=cell('right','b','bq'),aL=add('left'),aR=add('right');
const doc={state:{left:true,right:true,a:'',aq:'',b:'',bq:''},root:{type:'Column',children:[left,aL,right,aR]}};
const idx=indexComposition(doc),opts={storage,scope:{saveId:'only',messageId:'1',fenceIndex:0},liveDraftRows:true};
const s=createRoomState(idx,opts);
a.equal(s.set('left',false),false);
a.equal(s.viewFor(aL).set('right',false),false);
a.equal(s.viewFor(aL).set('left',false),false);
a.equal(s.viewFor(left.children[2]).set('left',true),false);
a.equal(s.viewFor(left.children[0]).set('a','first'),true);
a.equal(s.viewFor(left.children[1]).set('aq',0),true);
a.equal(s.viewFor(right.children[0]).set('b','neighbor'),true);
a.equal(s.viewFor(right.children[1]).set('bq',2),true);
const old=s.liveDraftLease(left.children[0]), next=s.liveDraftLease(right.children[0]);
a.equal(old(),true);a.equal(next(),true);
a.equal(s.viewFor(left.children[2]).set('left',false),true);
a.equal(old(),false);a.equal(next(),true);
a.equal(s.get('a'),'');a.equal(s.get('aq'),'');a.equal(s.get('b'),'neighbor');
const s2=createRoomState(idx,opts);a.equal(s2.get('left'),false);a.equal(s2.get('bq'),2);a.equal(s2.get('a'),'');
a.equal(s2.viewFor(aL).set('left',true),true);a.equal(s2.get('a'),'');
a.equal(s2.viewFor(left.children[1]).set('aq',4),true);
a.equal(s2.viewFor(aL).set('left',true),true);a.equal(s2.get('aq'),4);
const replay=createRoomState(idx,{...opts,liveDraftRows:false});a.equal(replay.viewFor(left.children[2]).set('left',false),false);
const sealed=createRoomState(idx,{restore:s2.snapshotRooms(),restoreHash:s2.specHash,liveDraftRows:false,persist:false});
a.equal(sealed.hasDraftRows,true);
a.equal(sealed.restoreReport.receipt,'applied');
a.equal(sealed.get('aq'),4);a.equal(sealed.get('b'),'neighbor');
a.equal(sealed.viewFor(left.children[2]).set('left',false),false);
const foreignReceipt=createRoomState(idx,{restore:s2.snapshotRooms(),restoreHash:'different',liveDraftRows:false,persist:false});
a.equal(foreignReceipt.restoreReport.receipt,'spec-mismatch');a.equal(foreignReceipt.get('aq'),'');

for (const corrupt of [
 c=>c.root.children[0].props.draftRowFields.push('b'),
 c=>c.root.children.push({type:'Button',id:'rogue',props:{action:{type:'updateLocalState',key:'bq',value:''}}}),
 c=>c.root.children[1].props.action.value=false,
 c=>c.root.children[0].children.push({...input('other','text'),bind:{value:{state:'a'}}}),
 c=>c.root.children[0].props.draftRowFields.push('a'),
 c=>c.root.children.push({type:'Button',id:'commit',props:{action:{type:'submitIntent',value:'确认',set:[{key:'a',value:'覆盖'}]}}}),
]) { const v=structuredClone(doc);corrupt(v);a.throws(()=>indexComposition(v)); }
console.log('PASS marked row owner toggle, atomic clears, clocked old lease, neighbor, stored zero, reopen and replay denied; unsafe scope/input mutations rejected.');
