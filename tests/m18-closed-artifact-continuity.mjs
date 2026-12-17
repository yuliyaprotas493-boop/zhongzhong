import assert from 'node:assert/strict';
import { canReadClosedArtifact } from '../src/wanshi/genui/artifactSource.ts';
import { normalizeWireEnvelopeWithReason } from '../src/wanshi/genui/wireBudget.ts';
import { GenuiMessageStream } from '../src/wanshi/genui/messageKernel.ts';
import { newCtx } from '../src/wanshi/protocol/parser.ts';
import { newGameState } from '../src/wanshi/types.ts';

const text=s=>({type:'Text', props:{text:s}});
const artifact=(title,children)=>({type:'Container',props:{artifactTitle:title},children});
const env=(root,state)=>({schema:'wanshi-composition',version:1,root,...(state?{state}:{})});
const title='已闭合手记';
const good=artifact(title,[text('第一行。'),{type:'DataGrid',props:{
  columns:[{key:'数',label:'灯数'}], rows:[{数:0}],
}}]);
function passive(spec) {
  const {spec:norm}=normalizeWireEnvelopeWithReason(structuredClone(spec));
  return !!norm&&canReadClosedArtifact(norm);
}
assert.equal(passive(env(good)),true);
assert.equal(passive(env(good,{})),true);
assert.equal(passive(env(good,{ privateMemo:'内部字段' })),false);
const wrapped=(...children)=>env({type:'Column',children});
const control={type:'Input', props:{name:'临时备注',label:'临时备注'},bind:{value:{state:'临时备注'}}};
const confirmed={type:'Button',props:{label:'执行',action:{type:'submitIntent',value:'执行'}}};
const active={...wrapped(good,control,confirmed),state:{临时备注:''}};
assert.equal(passive(active),false);
assert.equal(passive(wrapped(good,{...text('隐藏'),when:{literal:false}})),false);
assert.equal(passive(env({...good,props:{...good.props,unknownMetadata:'私密数据'}})),false);
assert.equal(passive(wrapped(good,text('来源：https://story-source.invalid/'))),false);
assert.equal(passive(wrapped(good,{type:'Quote',props:{text:'引用',source:'https://story-source.invalid/'}})),false);
const malformed={type:'DataGrid',props:{columns:[{key:'数',label:'灯数'}],rows:[{数:{ref:'内部值'}}]}};
assert.equal(passive(env(artifact(title,[text('只读'),malformed]),{内部值:6})),false);
const s=newGameState('xianxia');s.phase='life';
const tick=String.fromCharCode(96).repeat(3);
const wire=(spec,close=true)=>tick+'wanshi-ui\n'+JSON.stringify(spec)+'\n'+(close?tick:'')+'\n';
const rendered=raw=>GenuiMessageStream.readStoppedStory(raw,newCtx(structuredClone(s)),true);
const interrupted='停船时，外岸尚明。\n'+wire(env(good))+wire(active)+wire(env(artifact('未完成作品',[text('不应被复制')])),false);
const result=rendered(interrupted);
assert.equal(result.withdrewPanel,true);
assert.equal(result.compositions.length,1);
const [work]=result.compositions;
assert.equal(work.stoppedArtifact,true);
assert.equal(work.spec.root.props.artifactTitle,title);
assert.equal(work.receipt,undefined);
assert.equal(work.state,undefined);
assert.equal(work.raw,'');
assert.equal(rendered(wire(env(good),false)).compositions.length,0);
assert.equal(rendered(wire(active)).compositions.length,0);
assert.equal(rendered(wire(env(good)).replace('wanshi-ui','wanshi-composition')).compositions.length,0);
assert.equal(GenuiMessageStream.readStoppedStory(wire(env(good)),newCtx(s)).compositions.length,0);
console.log('closed-artifact: passive shape, stop replay, no scope or receipt, and no unfinished work PASS');
