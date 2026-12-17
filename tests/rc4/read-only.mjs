import assert from 'node:assert/strict';
import { isolateOrphanSubmit } from '../../src/wanshi/genui/recoverLifeChoice.ts';
import { pruneCompositionSpec, prunedOf } from '../../src/wanshi/genui/pruneComposition.ts';
import { setOpenOutputOverride } from '../../src/wanshi/core/openOutputConfig.ts';
import { ReadOnlyReply, readOnlyReplyText } from '../../src/wanshi/protocol/readOnlyReply.ts';

const doc = (...children) => ({ schema: 'wanshi-composition', version: 1, root: { type: 'Column', children } });
const item = (type, text) => ({ type, props: { text } });
const native = item('Text', '保持显式原文：WAIT_3');
const panel = doc(native, item('FogPanel', 'MALFORMED_ENTRY_842'), item('Mist', '一行普通文字。'), item('FogPanel', '{"state":{"who":"甲"}}'));
const ticks = '\x60\x60\x60';
for (const open of [true, false]) {
  setOpenOutputOverride(open);
  try {
    const input = structuredClone(panel);
    pruneCompositionSpec(input);
    assert.ok(!input.state);
    const result = JSON.stringify(input);
    assert.ok(!/MALFORMED_ENTRY|FogPanel|who/.test(result));
    assert.match(result, /一行普通文字。/);
    assert.match(result, /保持显式原文：WAIT_3/);
    assert.ok(prunedOf(input).some(n => n.type === 'FogPanel'));
    const prose = '她在写信。'.repeat(60);
    const child = item('Text', '有效的内部文字。');
    const env = doc({type:'Unregistered',props:{label:'INTERNAL_CODE_50',text:prose}}, {type:'Foreign',children:[child]}, {...item('Any','条件隐藏'),when:{literal:false}});
    pruneCompositionSpec(env);
    assert.ok(JSON.stringify(env).includes(prose));
    assert.ok(JSON.stringify(env).includes(child.props.text));
    assert.ok(!/INTERNAL_CODE|条件隐藏/.test(JSON.stringify(env)));
  } finally { setOpenOutputOverride(null); }
}
const explicit = doc(item('Text', '已知叶子保留。'), { type:'Input',props:{name:'不应可写'} }, { ...item('Text','条件隐藏'),when:{literal:false} });
const asJson = JSON.stringify(explicit);
const variants = ['wanshi-ui','WANSHI-COMPOSITION','genui','json',''].map(tag=>ticks+tag+'\n'+asJson+'\n'+ticks);
variants.push(asJson, ticks+'wanshi-ui\n'+asJson+ticks);
let splits=0;
for (const frame of variants) {
  const wire='第一行。\n'+frame+'\n[密]\n\n不可泄露\n结尾。\n';
  const expected=readOnlyReplyText(wire);
  for (const ok of ['第一行。','已知叶子保留。','结尾。']) assert.ok(expected.includes(ok), expected);
  const forbidden = /wanshi|schema|不可泄露|条件隐藏|不应可写|["{}]|[^\n]*\x60/iu;
  assert.doesNotMatch(expected,forbidden);
  for(let k=0;k<=wire.length;k++){
    const stream=new ReadOnlyReply();
    assert.doesNotMatch(stream.push(wire.slice(0,k)),forbidden);
    assert.doesNotMatch(stream.push(wire.slice(k)),forbidden);
    assert.equal(stream.finish(),expected);
    splits++;
  }
  const stream=new ReadOnlyReply();
  for(const c of wire)assert.doesNotMatch(stream.push(c),forbidden);
  assert.equal(stream.finish(),expected);
}
const interrupted='前文。\n'+ticks+'wanshi-ui\n{"schema":"wanshi-comp';
assert.doesNotMatch(readOnlyReplyText(interrupted), /schema|wanshi/);
const code = '# 示例\n'+ticks+'js\nconst n = { name: "hello" };\n'+ticks+'\n1. 完整正文。';
assert.equal(readOnlyReplyText(code),code);
const fly = new ReadOnlyReply();
assert.equal(fly.push('初'),'初');
assert.equal(fly.push('春的雨。'),'初春的雨。');
assert.equal(fly.push('[密]不公开'),'初春的雨。');
assert.equal(fly.finish(),'初春的雨。');
console.log('PASS read-only protocol projection, unknown labels, safe siblings and '+splits+' stream split positions');


// Disable nothing if a declaration, a writable branch, a guard or an explicit
// action could be relevant. Never activate local controls in a live form by mistake.
const confirm=()=>({type:'Button',props:{label:'无方向',action:{type:'submitIntent',value:'确认行动'}}});
assert.equal(isolateOrphanSubmit(doc(item('Text','不含本地操作'),confirm())),false);
const plain=()=>doc(item('Text','本地说明'),confirm(),{type:'ScrollArea',children:[item('Text','可滚动')]});
const picture=plain();
assert.ok(isolateOrphanSubmit(picture));
assert.equal(picture.root.children[0].props.text,'本地说明');
assert.equal(picture.root.children[1].type,'Caption');
assert.ok(!JSON.stringify(picture).includes('submitIntent'));
for(const alter of [
  x=>x.state={行动:'既定方向'}, x=>x.root.state={私有:1},
  x=>x.root.children[1].props.disabled=true, x=>x.root.children.push({type:'Slider'}), x=>x.root.children[1].when={literal:false},
  x=>x.root.children[1].props.action.set={key:'行动',value:'选择方向'},
  x=>x.root.children[1].props.action.value='自行决定',
  x=>x.root.children.push({...confirm(),bind:{disabled:{state:'锁'}}}),
]){
  const x=plain();alter(x);const old=structuredClone(x);
  assert.equal(isolateOrphanSubmit(x),false);assert.deepEqual(x,old);
}
