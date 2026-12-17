import {prepareCompositionSubmission} from '../src/wanshi/genui/submit.ts';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseCompositionMessage} from '../src/wanshi/genui/parser/index.ts';
import {countEnvelopeFences,hasMixedBareWork} from '../src/wanshi/genui/fenceAlias.ts';
import {GenuiMessageStream,parseAssistantV2Compositions,stampProtocol} from '../src/wanshi/genui/messageKernel.ts';
import {newCtx,readNarrativeBlocks} from '../src/wanshi/protocol/parser.ts';
import {dispatchBindingUpdate} from '../src/wanshi/genui/actions/index.ts';
import {lifeIntentText} from '../src/wanshi/genui/lifeIntent.ts';
import {recoverLifeChoiceBinding} from '../src/wanshi/genui/recoverLifeChoice.ts';
import {normalizeCompositionSpec} from '../src/wanshi/genui/normalizeComposition.ts';
globalThis.__RUST_GENUI_ENABLED__=false;
const spec=(root)=>({schema:'wanshi-composition',version:1,root});
const bare=JSON.stringify(spec({type:'Text',props:{text:'图形说明 🌱'}}));
const fence='```wanshi-ui\n'+bare+'\n```';
const fixture=JSON.parse(readFileSync(new URL('./fixtures/egi-r704/glm-bare.json',import.meta.url),'utf8'));
const source='前文。\n'+fixture.body+'\n后文。';
const makeState=(raw,phase='life',version=2)=>({phase,genre:'wuxia',step:1,character:{姓名:'林叶'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},messages:[{role:'assistant',protocol:2,wireFraming:version,content:raw}],decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}});
const mount=(raw,phase='life',version=2,mode='live')=>{const state=makeState(raw,phase,version); if(mode==='replay')state.messages[0].compositions=Array.from({length:countEnvelopeFences(raw)},()=>({validated:true,at:1}));return parseAssistantV2Compositions(raw,newCtx(state,0),{save:{id:'r704',state},genre:'wuxia',messageId:'0',mode,storage:{getItem:()=>null,setItem:()=>{},removeItem:()=>{}},isVisible:()=>true})};
const compositions=x=>x.parts.filter(p=>p.kind==='composition');
const mounted=x=>x.compositions.filter(p=>p.kind==='composition');
assert.equal(compositions(parseCompositionMessage(source,true)).length,1);
assert.equal(mounted(mount(source)).length,1);assert.equal(mount(source).failed,false);
const recovered=mounted(mount(source))[0]; const radio=recovered.spec.root.children.find(n=>n.type==='Radio');
assert.deepEqual(radio.bind,{value:{state:'行动'}});
assert.equal(lifeIntentText(recovered.state.snapshot()),'');
const radioContext={component:'Radio',prop:'value',visible:true,disabled:false,userInitiated:true,options:radio.props.options};
assert.equal(dispatchBindingUpdate(radio.bind.value,'伪造行动',recovered.state.viewFor(radio),radioContext).ok,false);
assert.equal(dispatchBindingUpdate(radio.bind.value,'绕路',recovered.state.viewFor(radio),radioContext).ok,true);
assert.ok(lifeIntentText(recovered.state.snapshot()).startsWith('绕路'));
const ambiguous=structuredClone(compositions(parseCompositionMessage(source,true))[0].spec);ambiguous.root.children.push(structuredClone(radio));assert.equal(recoverLifeChoiceBinding(ambiguous),false);
const old=mounted(mount(source,'life',1))[0];assert.equal(old.spec.root.children.find(n=>n.type==='Radio').bind,undefined);

assert.deepEqual(readNarrativeBlocks(source).map(x=>x.text),['前文。','后文。']);
assert.equal(countEnvelopeFences(source),1);assert.equal(hasMixedBareWork(source),true);
assert.equal(compositions(parseCompositionMessage(source,false)).length,0);
// 节点级修剪新语义：character 阶段展示树可挂载，但交互节点全部降级——
// 不许出现可点 Button、可拖 Slider 或任何可写 bind（创角严格性不放松）。
const walk=(n,out=[])=>{if(!n||typeof n!=='object')return out;out.push(n);for(const c of n.children??[])walk(c,out);return out;};
const character=mount(source,'character');
assert.equal(mounted(character).length,1);assert.equal(character.failed,false);
const characterNodes=walk(mounted(character)[0].spec.root);
assert.equal(characterNodes.filter(n=>n.type==='Button'&&n.props?.disabled!==true).length,0,'character mounted clickable Button');
assert.equal(characterNodes.filter(n=>n.type==='Slider').length,0,'character mounted Slider');
assert.ok(characterNodes.every(n=>n.bind===undefined),'character mounted writable binding');
assert.ok(characterNodes.some(n=>n.type==='Caption'&&n.props?.text?.includes('暂不可用')),'character interactive nodes not visibly degraded');
assert.ok(JSON.stringify(mounted(character)[0].spec).includes('雨亭'),'character lost display text');
assert.equal(mounted(mount(source,'life',1,'replay')).length,0);
assert.equal(mounted(mount(source,'life',2,'replay')).length,1);
// 只有无写入目标的假控件需要降级；模型自拟的合法字段应可操作、可提交，但旧回执不得复用。
{
 const control = (name, target) => ({type:'Slider',props:{name,min:0,max:10,step:2},bind:{value:{state:target}}});
 const doc = {...spec({type:'Column',children:[
  control('行囊','行囊'), control('走错房间','行囊'),
  {type:'Button',props:{label:'落笔',action:{type:'submitIntent',value:'落笔定命'}}},
 ]}), state:{行囊:0}};
 const raw = JSON.stringify(doc);
 const panel = mounted(mount(raw, 'character'))[0];
 const fields = walk(panel.spec.root).filter(n=>n.type==='Slider');
 assert.deepEqual(fields.map(n=>n.props.name), ['行囊']);
 const field = fields[0];
 const slide = value => dispatchBindingUpdate(field.bind.value, value, panel.state.viewFor(field), {
   component:'Slider',prop:'value',visible:true,disabled:false,userInitiated:true,min:0,max:10,step:2,
 });
 assert.equal(slide(7).ok,false);
 assert.equal(slide(8).ok,true);
 const save={id:'r704',state:makeState(raw,'character')};
 const receipt={validated:true,at:1};
 save.state.messages[0].compositions=[receipt];
 const submit = () => prepareCompositionSubmission(panel.spec,panel.state,{saveId:'r704',messageId:'0',fenceIndex:0},save,'wuxia','落笔定命');
 const submitted=submit();
 assert.equal(submitted.ok,true,JSON.stringify(submitted.errors));
 assert.deepEqual({...submitted.answers},{行囊:'8'});
 receipt.submitted=true;
 assert.equal(submit().ok,false);
}
const mixed='前文。\n'+bare+'\n中间。\n'+fence+'\n末尾。\n'+bare;
assert.equal(countEnvelopeFences(mixed),3);assert.equal(mounted(mount(mixed)).length,3);
assert.deepEqual(readNarrativeBlocks(mixed).map(x=>x.text),['前文。','中间。','末尾。']);
const inline='前文。\n'+bare+' 尾部正文。\n'+fence;
const i=parseCompositionMessage(inline,true);assert.equal(i.failed,true);assert.equal(compositions(i).length,1);assert.ok(i.parts.some(x=>x.kind==='text'&&!x.errors&&x.text.includes('尾部正文。')));assert.deepEqual(readNarrativeBlocks(inline).map(x=>x.text),['前文。','尾部正文。']);
const broken='前文。\n{"schema":"wanshi-composition",\n'+fence+'\n后文。';assert.equal(countEnvelopeFences(broken),2);assert.equal(mounted(mount(broken)).length,1);assert.equal(mount(broken).failed,true);
const ordinary='正文。\n```js\nconst example = '+bare+'\n```\n尾部。';assert.equal(countEnvelopeFences(ordinary),0);assert.equal(compositions(parseCompositionMessage(ordinary,true)).length,0);
const ordinaryJson='前文。\n{"schema":"other","value":7}\n后文。';assert.equal(countEnvelopeFences(ordinaryJson),0);
const action=a=>spec({type:'Button',props:{label:'确认',action:a}});
assert.deepEqual(normalizeCompositionSpec(action({type:'submitIntent',intent:'确认行动',value:'确认行动'})).root.props.action,{type:'submitIntent',value:'确认行动'});
// intent 别名与 value 冲突时别名被丢弃，只保留 value 的已授权意图；
// 缺 value 的动作整节点降级占位，不挂 Button；多余 state 键丢弃不结算。
for(const a of [{type:'submitIntent',intent:'另一行动',value:'确认行动'},{type:'submitIntent',intent:'确认行动',value:'确认行动',state:{行动:'A'}}]){
 const normalized=normalizeCompositionSpec(action(structuredClone(a)));
 assert.deepEqual(normalized.root.props.action,{type:'submitIntent',value:'确认行动'});
 assert.ok(!JSON.stringify(normalized).includes('另一行动'),'conflicting intent alias leaked');
}
const noValue=normalizeCompositionSpec(action({type:'submitIntent',intent:'确认行动'}));
assert.equal(noValue.root.type,'Caption');assert.ok(noValue.root.props.text.includes('暂不可用'));
const conditional=spec({type:'Button',when:{field:'x',op:'unknown',value:1},props:{label:'确认',action:{type:'submitIntent',value:'确认行动'}}});
// 坏 when 整支 fail-closed 剪掉：按钮不以任何形态挂载，空树本身不再陪葬。
const conditionalNormalized=normalizeCompositionSpec(structuredClone(conditional));
assert.equal(walk(conditionalNormalized.root).filter(n=>n.type==='Button').length,0,'invalid condition Button survived normalize');
const conditionalMounted=mount('```wanshi-ui\n'+JSON.stringify(conditional)+'\n```');
assert.equal(conditionalMounted.failed,false);
assert.equal(mounted(conditionalMounted).length,1);
assert.equal(walk(mounted(conditionalMounted)[0].spec.root).filter(n=>n.type==='Button').length,0,'invalid condition mounted Button');
let splits=0;
for(const raw of [source,mixed,inline,broken,ordinary,ordinaryJson]){
 const run=(chunks)=>{const ctx=newCtx(makeState(raw),0);const s=new GenuiMessageStream(ctx,undefined,false,true,false,true);for(const ch of chunks)s.push(ch);s.push('',true);return {deferred:s.deferredComposition,failed:s.fenceFailed,blocks:ctx.blocks.map(x=>[x.type,x.text])}};
 const ref=run([raw]);for(let k=0;k<=raw.length;k++){assert.deepEqual(run([raw.slice(0,k),raw.slice(k)]),ref,`split ${k}`);splits++;}
}
console.log(`PASS R7.04: historical GLM envelope restored through live host (mock Vue), ${splits} stream splits, preserved prose, strict creation (interactive nodes degraded, no clickable Button/writable bind), old receipt isolation, safe redundant intent and invalid condition branch pruned.`);
