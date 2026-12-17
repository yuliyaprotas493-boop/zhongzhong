// Run: node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/m18-decision-echo.mjs
// Synthetic, local. No remote model, server, credentials, or personal save.
import assert from 'node:assert/strict';
import { decisionEcho } from '../src/wanshi/ui/decisionEcho.ts';
import { lifeIntentText } from '../src/wanshi/genui/lifeIntent.ts';

const id='life-6927b37d6c2945ee';
function make(kind=0, enabled=false, input='false\n数：0\n备注：true') {
  const chosen={数:kind,加灯:enabled,意见:input,份数:0,行动:'保留原方案'};
  const raw=lifeIntentText(chosen), selection=JSON.stringify(chosen);
  const ticket={validated:true,at:10,state:{n:{...chosen}},stateHash:'t',
    submitted:selection,lifeRequest:{id,at:10,phase:'response-saved',text:raw,selection}};
  const field=(type,name,labels)=>({type,props:{name,options:labels.map(([value,label])=>({value,label}))},bind:{value:{state:name}}});
  const root={type:'Column',children:[
    field('Radio','数',[['0','暂不排'],['2','排两趟']]),
    field('Select','加灯',[['false','不加灯'],['true','加一盏']]),
    field('Input','意见',[]),field('Slider','份数',[]),
    {type:'Button',props:{action:{type:'submitIntent',value:chosen.行动}}}
  ]};
  const panel={fenceIndex:1,spec:{state:{...chosen},root},state:{specHash:'t'}};
  const previous={assistantIndex:0,compositions:[{...panel,fenceIndex:0,spec:{root:{type:'Text'}}},panel]};
  const messages=[{role:'assistant',compositions:[null,ticket]},{role:'user'}];
  const run=(source=1,text=raw)=>decisionEcho(text,previous,messages,source);
  return {run,raw,messages,previous,ticket,panel,root,chosen,options:root.children[0].props.options};
}
const expected='保留原方案\n数：暂不排\n加灯：不加灯\n意见：false\n数：0\n备注：true\n份数：0';
const {run,raw,previous,messages,ticket}=make();
const original=JSON.stringify({previous,messages});
assert.equal(run(),expected);
assert.equal(JSON.stringify({previous,messages}),original);
assert.equal(run(1,'引用：'+raw),undefined);
assert.equal(run(1,raw+'\n后来追加'),undefined);
assert.equal(run(2),undefined);
assert.equal(make(2,true).run(),expected.replace('暂不排','排两趟').replace('不加灯','加一盏'));
assert.equal(make('0','false').run(),expected);
for (const wrap of [v=>v, v=>[v]]) {
  const x=make(), action=x.root.children.at(-1).props.action;
  action.set=wrap({key:'行动',value:action.value});action.value='确认行动';
  assert.equal(x.run(),expected);
  action.set=[{key:'行动',value:x.chosen.行动},{key:'加灯',value:true}];
  assert.equal(x.run(),undefined);
}
const ref={id,fenceIndex:1,messageIndex:0};
assert.equal(run(ref),undefined);
ticket.lifeRequest.phase='claimed'; delete ticket.submitted; ticket.settlement='uncertain';
assert.equal(run(ref),expected);
assert.equal(run(),undefined);
assert.equal(run({...ref,fenceIndex:0}),undefined);
assert.equal(run({...ref,id:'life-0000000000000000'}),undefined);
for (const change of [
  m=>m.ticket.validated=false, m=>m.ticket.stateHash='revised', m=>m.ticket.lifeRequest.phase='cancelled',
  m=>m.ticket.submitted='{}', m=>m.ticket.lifeRequest.selection=m.ticket.submitted='not-json',
  m=>m.panel.isolatedRecovery=true,m=>m.panel.revisionOf='other',m=>m.ticket.revisionOf='previous', m=>m.panel.fenceIndex=3, m=>m.messages[0].compositions[0]=m.ticket,
  m=>m.previous.compositions.push(m.panel), m=>m.root.children.push({type:'Switcher',children:[m.root.children[0]]}),
  m=>m.root.children[0].when={literal:false}, m=>m.root.children.at(-1).props.action.set={key:'数',value:0},
  m=>m.root.children.push(m.root.children.at(-1)),m=>m.root.children.at(-1).props.action.value='另一个方案',
  m=>delete m.ticket.state,m=>delete m.ticket.lifeRequest,m=>m.messages[0].role='user',
  m=>m.ticket.state.n={数:'0',加灯:'false'},m=>m.root.children=[],
]) { const m=make();change(m);assert.equal(m.run(),undefined,String(change)); }
for (const change of [
  m=>m.options[0].disabled=true,m=>m.options[0].label='自行\n加灯：改',m=>m.options[0].label='',
  m=>m.options.push({value:'0',label:'冲突'}),m=>m.options.push({value:'3',label:'暂不排'}),
  m=>m.root.children[0].props.disabled=true,m=>m.root.children[0].bind.disabled={state:'禁用'},
  m=>m.root.children.push(m.root.children[0] && structuredClone(m.root.children[0])),
  m=>m.ticket.state.n.数='0',m=>m.options[0].value='00',m=>m.options[0].value='false',
]) { const m=make();change(m);assert.equal(m.run(),expected.replace('暂不排','0'),String(change)); }
const stacked=make();
const pair=stacked.root.children.splice(0,2);
stacked.root.children.unshift({type:'Grid',children:pair});
assert.equal(stacked.run(),expected);
stacked.root.children[0].state={数:0};
assert.equal(stacked.run(),undefined);
const multi=make(['2','0'],false,'自写'), seg=make('2',true);
multi.root.children[0].type='Checkbox';seg.root.children[0].type='Segmented';
assert.match(multi.run(),/数：排两趟、暂不排/);
assert.match(seg.run(),/数：排两趟/);
console.log('M18 decision echo: receipt ownership, replay, typed values, duplicate, malformed, labels and exact raw input passed.');
