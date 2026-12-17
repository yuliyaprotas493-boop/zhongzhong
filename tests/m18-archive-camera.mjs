import assert from 'node:assert/strict';
import { renderToString } from 'vue/server-renderer';
import { parseAssistantV2Compositions } from '../src/wanshi/genui/messageKernel.ts';
import { newCtx } from '../src/wanshi/protocol/parser.ts';
import { newGameState } from '../src/wanshi/types.ts';
globalThis.__RUST_GENUI_ENABLED__=false;
const scene={type:'Scene',props:{label:'小窗',objects:['rect,0,0,100,80,#123456','circle,32,20,8,#ffffcc'],lens:true}};
const fence=String.fromCharCode(96).repeat(3);
const body=node=>[fence+'wanshi-ui',JSON.stringify({schema:'wanshi-composition',version:1,root:node}),fence].join('\n');
const world=newGameState();Object.assign(world,{phase:'life',genre:'xianxia',step:2});
const save={id:'offline',state:world};
const message={role:'assistant',content:body(scene),protocol:2,wireFraming:2};
world.messages=[message];
const actor={save,genre:'xianxia',messageId:'0',mode:'live',isVisible:()=>true,onIntent:()=>assert.fail('reading cannot send')};
function read(host){
 const r=parseAssistantV2Compositions(message.content,newCtx(world),host);
 assert.ok(!r.failed && r.compositions.length===1);
 return r.compositions[0];
}

const archived={...actor,mode:'replay',reopening:true,isVisible:()=>false};
const verify=async (node,allowed,mutate=()=>{},host=archived) => {
 message.content=body(node);
 delete message.compositions;
 const live=read(actor);
 message.compositions=[{...live.receipt,validated:true}];
 mutate(message.compositions[0]);
 const before=JSON.stringify(save);
 const page=await renderToString(read(host).vnode);
 assert.equal(page.includes('class="g-ink-tools g-lens-tools"'),allowed,page.slice(0,240));
 assert.equal(page.includes('data-near="true"'),false);
 assert.equal(JSON.stringify(save),before);
};
await verify(scene,true);
await verify({type:'Column',children:[{type:'Text',props:{text:'旧卷'}},scene]},true);
await verify(scene,false,r=>{r.stateHash='different';});
await verify(scene,false,r=>{r.submitted='signed result';});
await verify(scene,false,r=>{delete r.state;});
await verify(scene,false,()=>{},{...archived,reopening:false});
await verify({...scene,props:{...scene.props,lens:false}},false);
await verify({...scene,props:{...scene.props,ink:true}},false);
console.log('Archived camera: original static/nested illustrations may be inspected, no restored action or saved view.');
