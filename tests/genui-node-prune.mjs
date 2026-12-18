// 节点级修剪回归（2026-12-15 通宵 P0）：审计报告 17 例坏法逐例回归。
// 口径：normalize → indexComposition → validateCompositionFrame（live），
// 每例至少保留完好兄弟节点，且 pruned 诊断指出坏在哪。
// 运行：node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/genui-node-prune.mjs
import assert from 'node:assert/strict';
import { normalizeCompositionSpec } from '../src/wanshi/genui/normalizeComposition.ts';
import { pruneCompositionSpec, prunedOf } from '../src/wanshi/genui/pruneComposition.ts';
import { indexComposition } from '../src/wanshi/genui/state/scope.ts';
import { createRoomState } from '../src/wanshi/genui/isolation/rooms.ts';
import { validateCompositionFrame } from '../src/wanshi/genui/renderer/validation.ts';
import { renderComposition } from '../src/wanshi/genui/renderer/index.ts';
import { checkComposition } from '../src/wanshi/genui/validation/index.ts';
import { parseCompositionMessage } from '../src/wanshi/genui/parser/index.ts';
import { recoverIslandEnvelope } from '../src/wanshi/genui/fallback/recoverIslands.ts';
import { egiProtocolFor, egiSlimProtocolFor, renderEgiSignatures } from '../src/wanshi/text/egiProtocol.ts';
import { presentationOf, viewingOnly } from '../src/wanshi/genui/storyPresentation.ts';

const good = { type: 'Text', props: { text: '完好兄弟' } };
const env = (children, state = {}) => ({ schema: 'wanshi-composition', version: 1, state, root: { type: 'Column', children } });
const texts = (node, out = []) => {
  if (!node || typeof node !== 'object') return out;
  if (typeof node.props?.text === 'string') out.push(node.props.text);
  if (typeof node.props?.label === 'string') out.push(node.props.label);
  (node.children ?? []).forEach(c => texts(c, out));
  return out;
};
function run(name, doc, expectDiag) {
  normalizeCompositionSpec(doc);
  const ix = indexComposition(doc);
  const st = createRoomState(ix, { persist: false });
  validateCompositionFrame(doc, { mode: 'live' }, st, ix);
  const pruned = prunedOf(doc);
  assert.ok(texts(doc.root).some(t => t.includes('完好兄弟')), `${name}: 完好兄弟丢失 ${JSON.stringify(texts(doc.root))}`);
  assert.ok(pruned.length > 0, `${name}: 无 pruned 诊断`);
  if (expectDiag) assert.ok(pruned.some(p => expectDiag.test(`${p.path} ${p.type} ${p.reason} ${p.action}`)),
    `${name}: 诊断未命中 ${expectDiag}，实际 ${JSON.stringify(pruned)}`);
  console.log(name, 'OK', JSON.stringify(pruned.map(p => `${p.path}:${p.type}:${p.action}`)));
  return doc;
}

// 1 未知 type 子节点
run('01-unknown-type', env([good, { type: 'SparkleCard', props: { text: '闪光' } }]), /unknown type/);
// Preserve readable material without inheriting any scope or confirmation
// from an unregistered shell. A valid sibling does not share that downgrade.
{
  const local = {type:'Slider',props:{name:'内部草稿',label:'未知壳里的调整',min:0,max:5},bind:{value:{state:'内部草稿'}}};
  const action = label => ({type:'Button',props:{label,action:{type:'submitIntent',value:'确认行动'}}});
  const doc = env([good,
    {type:'ReservedUnrecognizedLayout',state:{内部草稿:2},children:[
      {type:'Column',children:[{type:'Text',props:{text:'可独立阅读的字'}}, local, action('未知壳里的确认')]},
      {type:'SecondUnrecognizedLayout',children:[action('双层未知壳里的确认')]},
    ]},
    {type:'Column',children:[action('正常确认')]},
  ]);
  normalizeCompositionSpec(doc);
  const labels = texts(doc.root);
  assert.ok(labels.includes('可独立阅读的字') && labels.includes('正常确认'));
  assert.ok(!labels.some(x=>x.includes('壳里的')) && !JSON.stringify(doc).includes('内部草稿'));
  assert.ok(prunedOf(doc).some(x=>x.type==='Button'&&x.action==='pruned'));
  console.log('unknown-wrapper-display-only OK');
}

// 2 Metric 缺 value → 定量降级占位
run('02-metric-missing-value', env([good, { type: 'Metric', props: { label: '灵石' } }]), /Metric.*degraded|missing required/);
// 3 Text 带 children → 提升为兄弟
run('03-leaf-children', env([{ type: 'Text', props: { text: '完好兄弟' }, children: [{ type: 'Caption', props: { text: '子注' } }] }]), /leaf children/);
// 4a 超放开限额 600 节点 → 截断尾部（2026-12-15 放开后旧 121 期望过期）
run('04a-over-open-node-budget', env([good, ...Array.from({ length: 620 }, (_, i) => ({ type: 'Text', props: { text: `t${i}` } }))]), /node budget/);
// 4b 深度 11 → 拍平
{
  let deep = { type: 'Text', props: { text: '深处' } };
  for (let i = 0; i < 26; i++) deep = { type: 'Column', children: [deep] };
  run('04b-depth-over-open', env([good, deep]), /depth/);
}
// 5 missing visibility guard: fail closed in both modes
run('05-when-unknown-ref', env([good, { type: 'Text', props: { text: '隐藏' }, when: { op: 'gt', args: [{ ref: '不存在' }, { literal: 1 }] } }]), /invalid when/);
// 6 bind 引不存在的键
run('06-bind-unknown-ref', env([good, { type: 'Metric', props: { label: '量' }, bind: { value: { state: '不存在' } } }]), /unknown reference/);
// 7 表达式除零（静态可求）
run('07-expression-div-zero', env([good, { type: 'Metric', props: { label: '量' }, bind: { value: { expression: { op: 'divide', args: [{ literal: 10 }, { literal: 0 }] } } } }]), /expression/);
// 8 Image live 隔离 → alt 占位
run('08-image-live', env([good, { type: 'Image', props: { src: 'x.png', alt: '山门图' } }]), /Image/);
// 9a Radio 超放开限额 200 个选项 → 截断
run('09a-radio-over-open-options', env([good, { type: 'Radio', props: { name: 'pick', options: Array.from({ length: 220 }, (_, i) => ({ value: `v${i}`, label: `项${i}` })) }, bind: { value: { state: 'pick' } } }], { pick: '' }), /truncated options/);
// 9b Text 超放开限额 16000 字 → 截断
run('09b-text-over-open', env([good, { type: 'Text', props: { text: '长'.repeat(17000) } }]), /truncated text/);
// 10 id 带空格 → 清洗
run('10-id-space', env([good, { type: 'Text', id: 'my card', props: { text: '带空格' } }]), /id/);
// 11a Slider min>max → 只禁用该控件
run('11a-slider-min-gt-max', env([good, { type: 'Slider', props: { name: 'n', label: '量', min: 10, max: 1, step: 1 }, bind: { value: { state: 'n' } } }], { n: 5 }), /Slider.*disabled|invalid slider/);
// 11b Radio 全禁用 → 只禁用该控件
run('11b-radio-all-disabled', env([good, { type: 'Radio', props: { name: 'pick', options: [{ value: 'a', label: '甲', disabled: true }] }, bind: { value: { state: 'pick' } } }], { pick: '' }), /Radio.*disabled|no enabled/);
// 12a children 写成字符串
run('12a-children-string', { schema: 'wanshi-composition', version: 1, state: {}, root: { type: 'Column', children: [{ type: 'Text', props: { text: '完好兄弟' } }, { type: 'Column', children: '一段话' }] } }, /children is scalar/);
// 12b root 写成数组
run('12b-root-array', { schema: 'wanshi-composition', version: 1, state: {}, root: [good, { type: 'Nope' }] }, /root is array/);

// 收集式校验：未授权分类过滤、未授权意图禁用、事实冲突降级，整树不陪葬
{
  const doc = env([
    good,
    { type: 'Radio', props: { name: 'pick', options: [{ value: 'a', label: '甲' }, { value: 'evil', label: '乙' }] }, bind: { value: { state: 'pick' } } },
    { type: 'Button', props: { label: '去', action: { type: 'submitIntent', value: '未授权意图' } } },
    { type: 'Metric', id: 'm1', props: { label: '灵石', value: 999 } },
  ], { pick: '' });
  normalizeCompositionSpec(doc);
  const checked = checkComposition(doc, { categories: { pick: ['a'] }, facts: { m1: { value: 10 } }, allowedIntents: ['确认行动'] },
    { mode: 'live', allowedIntents: ['确认行动'], isVisible: () => true }, { submission: false });
  assert.ok(checked.ok, `collecting check failed: ${JSON.stringify(checked)}`);
  assert.ok(checked.pruned.length >= 2, `collecting pruned: ${JSON.stringify(checked.pruned)}`); // Button 自拟意图已被 normalize 归一为确认行动
  assert.ok(texts(doc.root).some(t => t.includes('完好兄弟')));
  console.log('collecting-validation OK', JSON.stringify(checked.pruned.map(p => p.reason)));
}

{
  // 真未授权意图（宿主白名单外）：只禁用该按钮，兄弟保留
  const doc = env([good, { type: 'Button', props: { label: '定命', action: { type: 'submitIntent', value: '落笔定命' } } }]);
  const checked = checkComposition(doc, { allowedIntents: ['确认行动'] },
    { mode: 'live', allowedIntents: ['确认行动'], isVisible: () => true }, { submission: false });
  assert.ok(checked.ok && checked.pruned.some(p => p.action === 'disabled'), `unauthorized intent: ${JSON.stringify(checked)}`);
  assert.ok(texts(doc.root).some(t => t.includes('完好兄弟')));
  console.log('unauthorized-intent-disabled OK');
}

// 创角放开 JSON 修复：坏 JSON + 疑似信封围栏在 repair 口径接住
{
  const body = '{"schema":"wanshi-composition","version":1,"state":{},"root":{"type":"Column","children":[{"type":"Text","props":{"text":"创角"}},]}}';
  const parsed = parseCompositionMessage('```json\n' + body + '\n```', true);
  assert.ok(parsed.parts.some(p => p.kind === 'composition'), `creation repair: ${JSON.stringify(parsed.errors)}`);
  console.log('creation-json-repair OK');
}

// 岛屿恢复救展示树：纯展示子树（标题+指标）可独立恢复
{
  const value = { schema: 'wanshi-composition', version: 1, state: {}, root: { type: 'Column', children: [
    { type: 'Column', children: [{ type: 'Title', props: { text: '账目' } }, { type: 'Metric', props: { label: '灵石', value: 42 } }] },
    { type: 'Button', props: { label: '坏按钮', action: { type: 'submitIntent', value: '未授权' } } },
  ] } };
  const islands = recoverIslandEnvelope(value, {}, () => true, 'live');
  assert.ok(islands && islands.count >= 1, 'island display tree not recovered');
  console.log('island-display-tree OK count=' + islands.count);
}

// 设计供给：唯一内核签名带枚举+短描述、协议无 Table、默认 gap/padding
// （旧目录渲染器已删，签名行是唯一模型可见目录。）
{
  const signatures = renderEgiSignatures();
  assert.ok(/Row\+\(gap:\{0\|1\|2\|3\|4\},align:\{start\|center\|end\|baseline\}/.test(signatures), 'signature enum missing');
  assert.ok(signatures.split('\n').every(l => l.includes(' — ')), 'signature short description missing');
  assert.ok(!egiProtocolFor('life').includes('Table(') && egiProtocolFor('life').includes('DataGrid('), 'protocol Table not removed');
  assert.ok(egiSlimProtocolFor().includes('Radio('), 'slim signature rows missing');
  const doc = env([{ type: 'Container', props: { surface: 'surface' }, children: [good] }]);
  normalizeCompositionSpec(doc);
  assert.equal(doc.root.props.gap, 2, 'default gap');
  assert.equal(doc.root.children[0].props.padding, 3, 'default padding');
  console.log('design-supply OK');
}

// 重渲染失败保留上一帧好树：拖动让表达式除零，界面不退原文
{
  const doc = env([
    { type: 'Metric', props: { label: '量' }, bind: { value: { expression: { op: 'divide', args: [{ literal: 10 }, { ref: 'n' }] } } } },
  ], { n: 2 });
  normalizeCompositionSpec(doc);
  const rendered = renderComposition(doc, 'RAW', { mode: 'live', allowedIntents: [], isVisible: () => true });
  assert.ok(rendered.ok, `render failed ${JSON.stringify(rendered)}`);
  const draw = rendered.vnode.type.setup();
  const first = draw();
  assert.notEqual(first, 'RAW');
  rendered.state.set('n', 0);
  const second = draw();
  assert.equal(second, first, 'last-good frame not retained');
  console.log('last-good-frame OK');
}

// prune 直调（renderer 入口同口径）：坏兄弟不杀好兄弟
{
  const doc = env([good, { type: 'Bogus' }]);
  const { pruned } = pruneCompositionSpec(doc);
  assert.ok(pruned.length && texts(doc.root).includes('完好兄弟'));
  console.log('prune-direct OK');
}

// metadata 复活 / ref 泄漏回归（2026-12-15 核心架构）
{
  // prunedOf 给拷贝：改返回数组不写回 spec；重复检查诊断不丢失不翻倍
  const doc = env([good, { type: 'Bogus' }]);
  normalizeCompositionSpec(doc);
  const leaked = prunedOf(doc);
  leaked.push({ path: 'x', type: 'X', reason: 'injected', action: 'pruned' });
  assert.ok(!prunedOf(doc).some(d => d.reason === 'injected'), 'prunedOf ref leak');
  const rt = { mode: 'live', allowedIntents: [], isVisible: () => true };
  const c1 = checkComposition(doc, { allowedIntents: [] }, rt, { submission: false });
  const c2 = checkComposition(doc, { allowedIntents: [] }, rt, { submission: false });
  assert.equal(c1.pruned.length, 1); assert.equal(c2.pruned.length, 1);
  assert.equal(prunedOf(doc).length, 1, 'metadata resurrect/loss on recheck');
  // replay 处置不写回元数据
  const doc2 = env([good, { type: 'Radio', props: { name: 'pick', options: [{ value: 'a', label: '甲' }, { value: 'evil', label: '乙' }] }, bind: { value: { state: 'pick' } } }], { pick: '' });
  normalizeCompositionSpec(doc2);
  const before = prunedOf(doc2).length;
  checkComposition(doc2, { categories: { pick: ['a'] }, allowedIntents: [] }, { mode: 'replay', allowedIntents: [], isVisible: () => true }, { submission: false });
  assert.equal(prunedOf(doc2).length, before, 'replay disposition leaked into metadata');
  // 呈现元数据不按引用缓存：树原地长出 Button 后用途/只读立刻更新
  const root = { type: 'Column', children: [{ type: 'Text', props: { text: 'x' } }] };
  assert.equal(presentationOf(root), 'reading'); assert.equal(viewingOnly(root), true);
  root.children.push({ type: 'Button', props: { label: '去', action: { type: 'submitIntent', value: 'go' } } });
  assert.equal(presentationOf(root), 'input'); assert.equal(viewingOnly(root), false);
  // 岛屿 metadata 与原树零共享引用
  const value = { schema: 'wanshi-composition', version: 1, state: {}, root: { type: 'Column', children: [
    { type: 'Column', children: [{ type: 'Title', props: { text: '账目' } }, { type: 'Metric', props: { label: '灵石', value: 42 } }] },
    { type: 'Button', props: { label: '坏', action: { type: 'submitIntent', value: '未授权' } } },
  ] } };
  const isl = recoverIslandEnvelope(value, {}, () => true, 'live');
  const recoveredMetric = (function find(n){return n.type==='Metric'?n:(n.children??[]).map(find).find(Boolean)})(isl.spec.root);
  assert.ok(recoveredMetric); recoveredMetric.props.value = 999;
  assert.equal(value.root.children[0].children[1].props.value, 42, 'island metadata ref leak');
  // 共享子树引用克隆保留，不当环剪掉
  const shared = { type: 'Text', props: { text: '共享' } };
  const doc3 = env([shared, shared]);
  pruneCompositionSpec(doc3);
  assert.equal(doc3.root.children.length, 2, 'shared ref pruned');
  doc3.root.children[0].props.text = '改';
  assert.equal(doc3.root.children[1].props.text, '共享', 'shared ref not cloned');
  // 提升子节点带走父 state 声明，引用不悬空
  const doc4 = env([{ type: 'Text', props: { text: '叶子' }, state: { n: 7 }, children: [{ type: 'Metric', props: { label: '量' }, bind: { value: { state: 'n' } } }] }]);
  normalizeCompositionSpec(doc4);
  const chk = checkComposition(doc4, { allowedIntents: [] }, rt, { submission: false });
  assert.ok(chk.ok && !chk.pruned.some(d => /unknown reference/.test(d.reason)), `lifted ref dangling: ${JSON.stringify(chk.pruned)}`);
  console.log('metadata-ref-leak OK');
}

console.log('genui-node-prune: all OK');
