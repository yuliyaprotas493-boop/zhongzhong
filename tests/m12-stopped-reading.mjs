import assert from 'node:assert/strict';
import { GenuiMessageStream } from '../src/wanshi/genui/messageKernel.ts';
import { newCtx } from '../src/wanshi/protocol/parser.ts';

// A stopped reply is never reissued a host. Both display paths project the same
// immutable wire with ordinary text intact, not a fabricated failure line.
let calls=0;
globalThis.fetch=()=>{calls++;throw Error('stop projection may not send');};
const fence='\x60'.repeat(3), lost='界面内容无法显示。';
const raw=(value,tag='wanshi-ui')=>fence+tag+'\n'+(typeof value==='string'?value:JSON.stringify(value))+'\n'+fence+'\n';
const editor={schema:'wanshi-composition',version:1,state:{备注:''},root:{type:'Column',children:[{type:'Input',props:{name:'备注',label:'随记'},bind:{value:{state:'备注'}}}]}};
const frame=raw(editor);
const project=(content,phase='life')=>{
 const state={phase,genre:'wuxia',step:1,character:{姓名:'陆青'},stats:{health:50,wealth:25},
  messages:[{role:'assistant',protocol:2,wireFraming:2,wireNormalization:1,content,silent:true}],
  decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}};
 const before=JSON.stringify(state), turns=[];
 for(const i of [undefined,0]){
  const ctx=newCtx(state,i), {blocks,withdrewPanel}=GenuiMessageStream.readStoppedStory(content,ctx);
  assert.equal(JSON.stringify(state),before);
  assert.ok(blocks.every(b=>b.type==='prose'));
  turns.push({withdrewPanel,lines:blocks.map(b=>b.text.trim())});
 }
 assert.deepEqual(turns[0],turns[1]);
 return turns[0];
};
const badRoot=raw({...editor,root:{type:'NotAnElement'}});
const between=x=>'天将明。\n\n'+x+'\n灯还亮着。';
const decision=project(between(frame));
assert.deepEqual(decision,{withdrewPanel:true,lines:['天将明。','灯还亮着。']});
assert.deepEqual(project(lost+'\n\n'+frame+'\n'+lost),{withdrewPanel:true,lines:[lost,lost]});
assert.deepEqual(project(between(frame+frame)),decision);
const quarantined=raw({...editor,root:{type:'Column',children:[{type:'Value',props:{value:3}}]}});
for(const text of [badRoot,quarantined,raw(editor,'genui'),frame.replace('"version":1','"version":1,"version":1'),frame.replace('}\n'+fence,',}\n'+fence)]){
 const result=project(between(text));
 assert.equal(result.withdrewPanel,false,text);
 assert.ok(result.lines.includes(lost),text);
}
assert.deepEqual(project(between(frame+badRoot)),{withdrewPanel:true,lines:['天将明。',lost,'灯还亮着。']});
const cut=project('天将明。\n\n'+frame.slice(0,-7));
assert.equal(cut.withdrewPanel,false);
assert.equal(cut.lines[0],'天将明。');
assert.ok(cut.lines.length>1 && !cut.lines.join('').includes('wanshi-composition'));
assert.equal(project(frame,'character').withdrewPanel,false);
assert.equal(calls,0);
console.log('M12: stop and replay keep prose, no host writes; malformed, incomplete and noncanonical frames retain failure handling.');
