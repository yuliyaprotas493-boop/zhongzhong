// 瘦身供给 / 限额披露 / 纹理接通（2026-12-15 核心架构续刀）。
// 此前：瘦身签名用未定义的 s/n、s[]、Column/DataRow，示例 Button 缺必填
// label 却塞子 Text（照抄会双文案）；set≤8、state 键字符集、maxOptions
// 三条硬上限没告诉模型；Inspect/Swatch 的 texture 是死供给（渲染写死
// undefined）；注册表 Scene/FChart 长描述与真供给双轨。
// 运行：node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/slim-limits-texture.mjs
import assert from 'node:assert/strict';
import { egiProtocolFor, egiSlimProtocolFor } from '../src/wanshi/text/egiProtocol.ts';
import {
  COMPOSITION_LIMITS, MAX_SUBMIT_INTENT_SET_ITEMS, RESERVED_STATE_KEYS,
  STATE_KEY_MAX_LENGTH, STATE_KEY_PATTERN,
} from '../src/wanshi/genui/schema/composition.ts';
import { COMPONENT_REGISTRY } from '../src/wanshi/genui/schema/registry.ts';
import { validField } from '../src/wanshi/genui/fieldValidation.ts';
import { dispatchAction } from '../src/wanshi/genui/actions/index.ts';
import { parseInspectViews, renderInspect } from '../src/wanshi/genui/primitives/inspectMedia.ts';
import { renderSwatch } from '../src/wanshi/genui/primitives/materialView.ts';
import { SURFACE_TEXTURE_NAMES, surfaceTextureCss, surfaceTextureName } from '../src/wanshi/genui/primitives/surfaceTexture.ts';

const life = egiProtocolFor('life');
const character = egiProtocolFor('character');
const slim = egiSlimProtocolFor();

// 瘦身指南：签名里出现的每个缩写/复合型都有定义，限额从生产常量派生
for (const needle of [
  's/n=字符串或数', 's[]=字符串数组', 'Option={value:s,label:s,disabled?:b}',
  'Column={key:s,label:s', 'DataRow=短标量字段对象',
  `Option[]/string[] 每组≤${COMPOSITION_LIMITS.maxOptions}`,
  `表列≤${COMPOSITION_LIMITS.maxColumns}、行≤${COMPOSITION_LIMITS.maxRows}`,
  'Button 文案只写 props.label',
]) assert.ok(slim.includes(needle), `瘦身供给缺：${needle}`);
assert.ok(slim.length < life.length / 2, '瘦身仍须显著小于全量');

// 瘦身示例本身合法：Button 有必填 label、无子 Text 重复文案
const exampleJson = slim.match(/canonical JSON：(\{.*?\})。节点 type/)[1];
const example = JSON.parse(exampleJson);
// Life examples must not force the shape of a business flow or a submit action.
// Check the required button label in the actual interactive contract instead.
assert.deepEqual(example.root, {type:'Text',props:{text:'示意文字'}});
const creation = JSON.parse(character.match(/canonical JSON：(\{.*?\})。节点 type/)[1]);
const exampleButton = creation.root.children.find(n => n.type === 'Button');
assert.ok(typeof exampleButton.props.label === 'string' && exampleButton.props.label.trim().length > 0);
assert.equal(exampleButton.children, undefined, '示例 Button 不得再塞子 Text 双文案');

// 限额披露：set 上限（含宿主补「行动」占一项）、state 键规则、maxOptions
for (const text of [life, slim]) {
  assert.ok(text.includes(`set（单项或数组，最多 ${MAX_SUBMIT_INTENT_SET_ITEMS} 项）`), 'set 上限未披露');
  assert.ok(text.includes(`自带 set 最多 ${MAX_SUBMIT_INTENT_SET_ITEMS - 1} 项`), '宿主补行动占一项未披露');
  assert.ok(text.includes(`state 键 1–${STATE_KEY_MAX_LENGTH} 字`), 'state 键长度未披露');
  assert.ok(text.includes(RESERVED_STATE_KEYS.join('/')), 'state 保留字未披露');
  assert.ok(text.includes(`每组≤${COMPOSITION_LIMITS.maxOptions}`), 'maxOptions 未披露');
}
assert.ok(character.includes(`state 键 1–${STATE_KEY_MAX_LENGTH} 字`), '创角 state 键规则未披露');
assert.ok(character.includes(`每组≤${COMPOSITION_LIMITS.maxOptions}`), '创角 maxOptions 未披露');

// state 键规则与生产正则一致
const keyRe = new RegExp(STATE_KEY_PATTERN);
assert.ok(keyRe.test('行动') && keyRe.test('a1') && keyRe.test('船-资_2'));
assert.ok(!keyRe.test('1abc') && !keyRe.test('_abc') && !keyRe.test('a b') && !keyRe.test(''));
assert.ok(keyRe.test('a'.repeat(STATE_KEY_MAX_LENGTH)));
assert.ok(!keyRe.test('a'.repeat(STATE_KEY_MAX_LENGTH + 1)));

// set 上限三处同源：字段校验与点击派发都在同一边界翻转
const record = v => !!v && typeof v === 'object' && !Array.isArray(v);
const sets = n => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, value: i }));
assert.equal(validField('Action', { type: 'submitIntent', value: '去', set: sets(MAX_SUBMIT_INTENT_SET_ITEMS) }, record), true);
assert.equal(validField('Action', { type: 'submitIntent', value: '去', set: sets(MAX_SUBMIT_INTENT_SET_ITEMS + 1) }, record), false);
const dispatch = n => dispatchAction(
  { type: 'submitIntent', value: '去', set: sets(n) },
  { set: () => true },
  { component: 'Button', visible: true, disabled: false, userInitiated: true, allowedIntents: ['去'] },
);
assert.equal(dispatch(MAX_SUBMIT_INTENT_SET_ITEMS).ok, true);
assert.equal(dispatch(MAX_SUBMIT_INTENT_SET_ITEMS + 1).ok, false);

// 纹理枚举单源：注册表 Inspect/Swatch 与渲染表逐一相等
for (const type of ['Inspect', 'Swatch']) {
  const entry = COMPONENT_REGISTRY.find(e => e.type === type);
  assert.deepEqual(entry.props.texture, [...SURFACE_TEXTURE_NAMES], `${type} texture 枚举漂移`);
}
assert.equal(surfaceTextureName('plain'), 'plain');
assert.equal(surfaceTextureName('silk'), undefined);
assert.ok(surfaceTextureCss('weave').includes('repeating-linear-gradient'));
assert.equal(surfaceTextureCss('plain'), undefined);

// Inspect：视图纹理真渲染（同形 pattern 覆盖），plain 覆盖顶层，未知不画
const collect = (node, out = []) => {
  if (!node || typeof node !== 'object') return out;
  out.push(node);
  const kids = Array.isArray(node.children) ? node.children : [];
  for (const kid of kids) collect(kid, out);
  return out;
};
const propsOf = vnode => collect(vnode).map(n => n.props ?? {});
const woven = renderInspect({ label: '布', color: '#a33b2e', texture: 'weave', shape: 'tile' });
const patternId = collect(woven).find(n => n.type === 'pattern')?.props?.id;
assert.ok(patternId, 'Inspect 纹理 pattern 缺失');
assert.ok(propsOf(woven).some(p => p['data-texture'] === 'weave' && p.fill === `url(#${patternId})`), 'Inspect 纹理覆盖未渲染');
const secondWoven = renderInspect({ label: '布', color: '#a33b2e', texture: 'weave', shape: 'tile' });
assert.notEqual(collect(secondWoven).find(n => n.type === 'pattern')?.props?.id, patternId, 'Inspect SVG ID 不得跨实例碰撞');
const inherited = renderInspect({ label: '布', texture: 'linen', views: ['正面|#a33b2e|disc'] });
assert.ok(propsOf(inherited).some(p => p['data-texture'] === 'linen'), '视图应继承顶层 texture');
const plainOverride = renderInspect({ label: '布', texture: 'linen', views: ['正面|#a33b2e|disc|plain'] });
assert.ok(!collect(plainOverride).some(n => n.type === 'pattern'), 'plain 应覆盖顶层纹理');
assert.equal(parseInspectViews({ views: ['正面|#a33b2e|disc|plain'] })[0].texture, 'plain');
assert.equal(parseInspectViews({ views: ['正面|#a33b2e|disc|silk'] })[0].texture, undefined, '未知纹理不保留');
const unknown = renderInspect({ label: '布', texture: 'silk' });
assert.ok(!propsOf(unknown).some(p => p['data-texture']), '未知纹理不得冒充渲染');

// Swatch：纹理进色片背景，plain 无背景图
const swatch = renderSwatch({ label: '布', color: '#a33b2e', texture: 'crackle' });
assert.ok(propsOf(swatch).some(p => p['data-texture'] === 'crackle'));
assert.ok(propsOf(swatch).some(p => String(p.style?.backgroundImage ?? '').includes('repeating-linear-gradient')), 'Swatch 纹理未渲染');
const plainSwatch = renderSwatch({ label: '布', color: '#a33b2e', texture: 'plain' });
assert.ok(!propsOf(plainSwatch).some(p => p.style?.backgroundImage), 'plain 色片不得有纹理背景');

// 注册表 Scene/FChart 只留短用途，细节只认编译供给一份
for (const type of ['Scene', 'FChart']) {
  const entry = COMPONENT_REGISTRY.find(e => e.type === type);
  assert.ok(entry.description.length <= 60, `${type} 注册表长描述回潮：${entry.description.length} 字`);
}
assert.ok(life.includes('props.objects 字符串') && life.includes('FChart 结构细节'), '编译供给细节仍在');

console.log('slim-limits-texture PASS', { life: life.length, character: character.length, slim: slim.length });
