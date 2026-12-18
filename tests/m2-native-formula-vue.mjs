// Native M2 calculation gate: production message → runtime → real Vue scheduler
// and primitive event handlers. No browser layout, network, or model evidence.
import assert from 'node:assert/strict';
import { createRenderer, h, nextTick } from 'vue';
import { GenuiMessageStream, parseAssistantV2Compositions } from '../src/wanshi/genui/messageKernel.ts';
import { newCtx } from '../src/wanshi/protocol/parser.ts';
import { COMPOSITION_LIMITS } from '../src/wanshi/genui/schema/composition.ts';

const el = (tag, text = '') => ({ tag, text, props: {}, children: [], parent: null });
function remove(n) {
 if (!n.parent) return;
 const i = n.parent.children.indexOf(n); assert.ok(i >= 0);
 n.parent.children.splice(i, 1); n.parent = null;
}
const vue = createRenderer({
 createElement: tag => ({ ...el(tag), ownerDocument: { defaultView: null }, addEventListener() {}, removeEventListener() {} }), createText: t => el('#text', t), createComment: t => el('#comment', t),
 setText: (n, t) => { n.text = t; },
 setElementText: (n, t) => { for (const c of n.children) c.parent = null; n.children = []; n.text = t; },
 patchProp: (n, k, _, v) => { n.props[k] = v; },
 insert: (n, p, anchor) => {
  remove(n); const i = anchor ? p.children.indexOf(anchor) : p.children.length; assert.ok(i >= 0);
  p.children.splice(i, 0, n); n.parent = p;
 },
 remove, parentNode: n => n.parent, nextSibling: n => n.parent?.children[n.parent.children.indexOf(n) + 1] ?? null,
});
const all = (n, filter) => [...(filter(n) ? [n] : []), ...n.children.flatMap(c => all(c, filter))];
const only = (n, filter, clue = 'host element') => { const nodes = all(n, filter); assert.equal(nodes.length, 1, clue); return nodes[0]; };
const text = n => n.tag === '#comment' ? '' : n.text + n.children.map(text).join('');
const cls = (n, c) => (Array.isArray(n.props.class) ? n.props.class : String(n.props.class ?? '').split(/\s+/)).includes(c);
const tagged = (n, tag) => all(n, v => v.tag === tag);
const styled = (n, klass) => all(n, v => cls(v, klass));
const input = (n, label) => only(n, v => v.tag === 'input' && v.props['aria-label'] === label, label);
const write = async (n, label, value, numeric = true) => {
 const control = input(n, label);
 control.props.onInput({ target: { value: String(value), valueAsNumber: numeric ? Number(value) : NaN, validity: { badInput: false } } });
 await nextTick();
};
const rowText = n => tagged(n, 'tbody').flatMap(t => tagged(t, 'tr').map(r => r.children.map(text)));
const readings = n => styled(n, 'g-metric-value').map(text);
const chart = (n, label) => only(n, v => v.tag === 'figure' && v.children.some(c => cls(c, 'g-fchart-caption') && text(c) === label), label);
const points = n => styled(n, 'g-fchart-value').map(text);
const slice = n => styled(n, 'g-fchart-slice-frame').map(text);
const ref = ref => ({ ref }), lit = literal => ({ literal }), op = (op, ...args) => ({ op, args });
const copy = text => ({ type: 'Text', props: { text } });
const metric = (label, expression) => ({ type: 'Metric', props: { label }, bind: { value: { expression } } });
const slider = (name, key) => ({ type: 'Slider', props: { name, min: 0, max: 12, step: 1 }, bind: { value: { state: key } } });
const table = (rows, columns = ['batch', 'ref', 'quality']) => ({ type: 'DataGrid', props: { caption: '对照表', columns, rows } });
const figure = (label, data, rest = {}) => ({ type: 'FChart', props: { kind: 'units', label, data, ...rest } });
const group = (state, ...children) => ({ type: 'Column', state, children });
const doc = (state, ...children) => ({ schema: 'wanshi-composition', version: 1, state, root: { type: 'Column', children } });
const series = (label, ...values) => ({ label, values });

const storage = () => {
 const cache = new Map();
 return { getItem: k => cache.get(k) ?? null, setItem: (k, v) => cache.set(k, String(v)), removeItem: k => cache.delete(k) };
};
function compile(value, id, options = {}) {
 const content = ['\x60\x60\x60wanshi-ui', JSON.stringify(value), '\x60\x60\x60', ''].join('\n');
 const state = { phase: 'life', genre: 'wuxia', step: 1, character: {}, stats: {}, messages: [
  { role: 'assistant', protocol: 2, wireFraming: 2, wireNormalization: 1, content, compositions: [{ validated: true, at: 1 }] },
 ], decisions: [], dash: { items: [], people: [] }, chronicle: {}, chronicleTurns: 0, ended: false, tujian: { entries: {}, ladders: {} } };
 const before = JSON.stringify(state), ctx = newCtx(state, 0), intents = [];
 const host = { save: { id, state }, genre: 'wuxia', messageId: '0', mode: options.mode ?? 'live',
  storage: storage(), isVisible: () => true, onIntent: intent => intents.push(intent) };
 let parsed;
 if (options.stream) {
  const parser = new GenuiMessageStream(ctx, host);
  for (let i = 0; i < content.length; i += 29) parser.push(content.slice(i, i + 29));
  parser.push('', true); parsed = { failed: parser.fenceFailed, compositions: parser.compositions };
 } else parsed = parseAssistantV2Compositions(content, ctx, host);
 assert.equal(parsed.failed, false, JSON.stringify(parsed.compositions.map(p => p.errors)));
 assert.equal(parsed.compositions.length, 1);
 const part = parsed.compositions[0]; assert.equal(part.kind, 'composition');
 return { part, clean() { assert.deepEqual(intents, []); assert.equal(JSON.stringify(state), before); } };
}
function mount(...cases) {
 const root = el('root');
 const v = vue.createApp({ render: () => h('main', cases.map(({ part }, key) => h('article', { key }, [part.vnode]))) });
 v.mount(root); return { root, close() { v.unmount(); for (const c of cases) c.clean(); } };
}

const mean = op('divide', ref('count'), ref('days'));
const panel = doc({ count: 12, days: 0, remark: '' },
 copy('旁边的原文保持阅读。'), slider('观测天数', 'days'),
 metric('日均', mean), metric('未填备注', ref('remark')), metric('真实的零', ref('days')), metric('总量', ref('count')),
 table([{ batch: '北区', ref: mean, quality: op('gte', ref('days'), lit(3)) }, { batch: '南区', ref: ref('count'), quality: '待复核' }]),
 figure('日均图', [series('北区', mean), series('南区', ref('count'))]),
 figure('总量图', [series('总量', ref('count'))]));
for (const stream of [false, true]) {
 const c = compile(panel, 'native-formula-'+stream, { stream }), v = mount(c);
 const { root } = v;
 const verify = (days, avg) => {
  assert.deepEqual(readings(root), [avg, '—', String(days), '12']);
  assert.deepEqual(rowText(root), [['北区', avg, days >= 3 ? '是' : '否'], ['南区', '12', '待复核']]);
  assert.deepEqual(points(chart(root, '日均图')), days ? [avg, '12'] : []);
  assert.equal(styled(chart(root, '日均图'), 'g-fchart-empty').length, days ? 0 : 1);
  assert.deepEqual(points(chart(root, '总量图')), ['12']);
  assert.match(text(root), /旁边的原文保持阅读/);
 };
 verify(0, '—');
 await write(root, '观测天数', 3); verify(3, '4');
 await write(root, '观测天数', 0); verify(0, '—');
 await write(root, '观测天数', 13); verify(0, '—'); // Outside the native track's bound.
 await write(root, '观测天数', 4); verify(4, '3');
 v.close();
}

// Only explicitly authored display literals can supply a string-valued
// cell. The state string is private even when nested inside a conditional.
for (const stream of [false, true]) {
 const secret = '仅供状态使用的文字', shown = '当日办结';
 const c = compile(doc({ note:secret, ok:true }, table([
  {batch:'一',ref:ref('note'),quality:op('if',ref('ok'),ref('note'),lit('可见'))},
  {batch:'二',ref:op('if',ref('ok'),lit(shown),lit('稍后')),quality:lit('补记')},
  {batch:'三',ref:op('if',op('eq',ref('note'),lit(secret)),ref('note'),lit('未录入')),quality:true},
 ])), 'native-table-privacy-' + stream, {stream}), v = mount(c);
 assert.deepEqual(rowText(v.root), [['一','—','—'],['二',shown,'补记'],['三','—','是']]);
 assert.ok(!text(v.root).includes(secret));
 v.close();
}

// Same key in two sibling rooms must not leak or update the adjacent room.
const local = (name, factor) => group({ sample: 0 },
 slider(name, 'sample'), table([{ sample: op('multiply', ref('sample'), lit(factor)) }], ['sample']),
 figure(name+'图', [series('当前', ref('sample'))]));
{
 const c = compile(doc({}, local('一号机', 2), local('二号机', 5)), 'native-room-isolation'), v = mount(c);
 await write(v.root, '一号机', 3);
 assert.deepEqual(rowText(v.root), [['6'], ['0']]);
 await write(v.root, '二号机', 5);
 assert.deepEqual(rowText(v.root), [['6'], ['25']]);
 assert.deepEqual(points(chart(v.root, '一号机图')), ['3']);
 assert.deepEqual(points(chart(v.root, '二号机图')), ['5']);
 assert.equal(c.part.state.has('sample'), false);
 v.close();
}

// Same group links selectors to their own slice, not to a separate mounted fence.
const selection = doc({ n: 4 }, figure('批次', [series('甲', ref('n')), series('乙', 2)], { group: 'batch' }),
 figure('明细', [series('静态', 1)], { slice: { group: 'batch', frames: [
  { id: '乙', label: '乙明细', rows: [series('样本', 2)] }, { id: '甲', label: '甲明细', rows: [series('样本', 1)] },
 ] } }));
{
 const a = compile(selection, 'native-select-live'), b = compile(selection, 'native-select-archive', { mode: 'replay' }), v = mount(a, b);
 const [hostA, hostB] = tagged(v.root, 'article');
 const choose = (n, value) => only(n, v => cls(v, 'g-fchart-group-select'), 'chart select').props.onChange({ target: { value } });
 const before = JSON.stringify(a.part.state.snapshot());
 assert.equal(only(hostA, v => cls(v, 'g-fchart-group-select'), 'unselected chart control').props.value,'');
 assert.deepEqual(slice(hostA), ['乙明细']); assert.deepEqual(slice(hostB), ['乙明细']);
 choose(hostA, '甲'); await nextTick();
 assert.deepEqual(slice(hostA), ['甲明细']); assert.deepEqual(slice(hostB), ['乙明细']);
 choose(hostA, '不在图中的标签'); await nextTick();
 assert.deepEqual(slice(hostA), ['甲明细']); assert.equal(JSON.stringify(a.part.state.snapshot()), before);
 v.close();
}

// Invalid cell expressions are not cells, don't synthesize fields or publish
// authority, and leave verifiable adjacent prose intact.
const tooDeep = Array.from({ length: COMPOSITION_LIMITS.maxExpressionDepth }, () => 0).reduce(a => op('add', a, lit(1)), ref('count'));
const problems = [
 ['unknown local ref', table([{ secret: ref('notDeclared') }], ['secret'])],
 ['sibling room ref', table([{ secret: ref('insideSibling') }], ['secret'])],
 ['wrong arity', figure('损坏图', [series('损坏', op('divide', ref('count')))])],
 ['invalid columns with legal formula', table([{ batch: ref('count') }], [])],
 ['unsupported operator', table([{ bad: op('combine', ref('count')) }], ['bad'])],
 ['non-scalar input', figure('列表不是点', [series('损坏', ref('items'))])],
 ['over depth', table([{ bad: tooDeep }], ['bad'])],
 ['wrong reference form', figure('这里只读键', [series('主图', { data: 'stats.wealth' })])],
 ['cell isn’t a state mutation', table([{ bad: { action: 'updateLocalState', key: 'count', value: 999 } }], ['bad'])],
];
for (const [name, bad] of problems) {
 const c = compile(doc({ count: 3, items: ['一'] }, copy('有效前文'), group({ insideSibling: 2 }, copy('相邻房间')), bad, copy('有效后文')), 'native-invalid-'+name);
 const v = mount(c);
 assert.equal(tagged(v.root, 'table').length, 0, name);
 assert.equal(styled(v.root, 'g-fchart').length, 0, name);
 assert.equal(tagged(v.root, 'button').length, 0, name);
 assert.equal(tagged(v.root, 'input').length, 0, name);
 assert.equal(c.part.state.has('notDeclared'), false);
 assert.equal(c.part.state.get('count'), 3);
 assert.match(text(v.root), /有效前文[\s\S]*有效后文/);
 // Wire fragments/expressions are not user-visible fallback data.
 assert.doesNotMatch(text(v.root), /"(?:ref|op|args|data|action)"\s*:/, name);
 v.close();
}
// The existing wire caps truncate surplus points, not recompute or shift the valid prefix.
{
 const n = COMPOSITION_LIMITS.maxOptions;
 const value = doc({ count: 3 }, figure('有界图', [series('一组', ...Array(n).fill(ref('count')), ref('outsideBound'))]));
 const c = compile(value, 'native-point-bound'), v = mount(c);
 assert.equal(c.part.spec.root.children[0].props.data[0].values.length, n);
 assert.deepEqual(points(chart(v.root, '有界图')), ['3']);
 assert.equal(c.part.state.has('outsideBound'), false);
 v.close();
}
console.log('PASS native M2: real Vue message/stream + plan/grid/chart readouts, zero & recovery, scoped rooms/selections, 9 rejects, no host mutation/intents.');

