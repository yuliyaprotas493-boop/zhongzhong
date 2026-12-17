// 流式预览槽位稳定化：已闭合节点跨帧保 DOM/组件实例，只挂新尾巴。
// 运行：bun tests/stream-preview-morph.mjs（真 Vue 自定义宿主，同 egi-rs11 口径）
import assert from 'node:assert/strict';
import { createRenderer, nextTick, shallowRef } from 'vue';
import { previewSurface } from '../src/wanshi/genui/renderer/index.ts';
import { StreamNodeRegistry, slotKeysByRenderPath } from '../src/wanshi/genui/streamRegistry.ts';
import { GenuiMessageStream } from '../src/wanshi/genui/messageKernel.ts';
import { newCtx } from '../src/wanshi/protocol/parser.ts';

const hostNode = (tag, text = '') => ({ tag, text, props: {}, children: [], parent: null, dataset: {}, style: {}, closest: () => null, querySelector: () => null });
const detach = n => { if (n.parent) { const i = n.parent.children.indexOf(n); assert.ok(i >= 0); n.parent.children.splice(i, 1); n.parent = null; } };
function host() {
  return createRenderer({
    createElement: tag => hostNode(tag), createText: t => hostNode('#text', t), createComment: t => hostNode('#comment', t),
    setText: (n, t) => { n.text = t; },
    setElementText: (n, t) => { for (const c of n.children) c.parent = null; n.children = []; n.text = t; },
    parentNode: n => n.parent, nextSibling: n => n.parent?.children[n.parent.children.indexOf(n) + 1] ?? null,
    insert(n, p, a = null) { detach(n); const i = a === null ? p.children.length : p.children.indexOf(a); assert.ok(i >= 0); p.children.splice(i, 0, n); n.parent = p; },
    remove: detach,
    patchProp(n, k, old, v) { if (v == null) delete n.props[k]; else n.props[k] = v; },
    setScopeId(n, id) { n.props[id] = ''; },
  });
}
const all = (n, p) => [...(p(n) ? [n] : []), ...n.children.flatMap(c => all(c, p))];
const text = n => n.tag === '#comment' ? '' : n.text + n.children.map(text).join('');
const cls = (n, c) => String(n.props.class ?? '').split(/\s+/).includes(c);
const byClass = (root, c) => all(root, n => cls(n, c))[0];

// 预览零存储写入：按钮/控件 handler 即使被程序化触发也只碰预览本地状态。
let storageWrites = 0;
const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: { getItem: () => null, setItem: () => { storageWrites++; }, removeItem: () => { storageWrites++; } },
});

const spec = (x, switchIndex, tail) => ({
  schema: 'wanshi-composition', version: 1, state: { x, choice: '' },
  root: { type: 'Column', children: [
    { type: 'Scene', props: { label: '示意', objects: ['circle,50,40,12,p1'] } },
    { type: 'FChart', props: { kind: 'stack', label: '物资', labels: ['甲'], data: [{ label: '存量', values: [x] }] } },
    { type: 'Radio', props: { name: 'choice', options: [{ value: 'a', label: '甲路' }, { value: 'b', label: '乙路' }] }, bind: { value: { state: 'choice' } } },
    { type: 'Button', props: { label: '就这样', action: { type: 'submitIntent', value: 'Confirm' } } },
    { type: 'Metric', props: { label: '余量' }, bind: { value: { state: 'x' } } },
    { type: 'Switcher', props: { labels: ['简', '详'], index: switchIndex }, children: [
      { type: 'Text', props: { text: '简面' } }, { type: 'Text', props: { text: '详面' } },
    ] },
    ...(tail ? [{ type: 'Text', props: { text: '新尾巴' } }] : []),
  ] },
});

try {
  const registry = new StreamNodeRegistry('fence:0');
  const surface = previewSurface();
  const frame = shallowRef(null);
  const mounted = [];
  const root = hostNode('root');
  const app = host().createApp({ render: () => frame.value });
  app.mixin({ mounted() { mounted.push(this.$options.name); } });
  app.mount(root);
  const count = name => mounted.filter(n => n === name).length;
  const publish = async value => {
    const report = registry.observe(value.root, [], []);
    const rendered = surface(value, report);
    assert.ok(rendered.ok, JSON.stringify(rendered));
    frame.value = rendered.vnode;
    await nextTick(); await nextTick();
    return report;
  };

  // 槽位路径映射：registry 路径 -> renderer 路径。
  const report1 = await publish(spec(3, 0, false));
  const keys = slotKeysByRenderPath(report1);
  assert.equal(keys.get('root'), 'fence:0:root');
  assert.equal(keys.get('root/0'), 'fence:0:root.children[0]');
  assert.equal(keys.get('root/5/1'), 'fence:0:root.children[5].children[1]');

  const scene1 = byClass(root, 'g-scene');
  const chart1 = byClass(root, 'g-fchart');
  const radio1 = all(root, n => n.tag === 'input' && n.props.type === 'radio')[0];
  const button1 = all(root, n => n.tag === 'button' && text(n).includes('就这样'))[0];
  const metric1 = byClass(root, 'g-metric-value');
  const switcher1 = byClass(root, 'g-switcher');
  assert.ok(scene1 && chart1 && radio1 && button1 && metric1 && switcher1, text(root));
  assert.equal(text(metric1), '3');
  const before = Object.fromEntries(['GenuiScene', 'GenuiFChart', 'GenuiRadio', 'GenuiButton', 'GenuiMetric', 'GenuiSwitcher', 'GenuiText'].map(n => [n, count(n)]));

  // 第二帧：尾部追加 + 已有节点 props/state 变化。旧节点不重挂，只 patch。
  const report2 = await publish(spec(5, 0, true));
  assert.ok(report2.changed.some(e => e.path === 'root.children[6]'));
  assert.equal(byClass(root, 'g-scene'), scene1, 'Scene 跨帧重挂了');
  assert.equal(byClass(root, 'g-fchart'), chart1, 'FChart 跨帧重挂了');
  assert.equal(all(root, n => n.tag === 'input' && n.props.type === 'radio')[0], radio1, 'Radio 跨帧重挂了');
  assert.equal(all(root, n => n.tag === 'button' && text(n).includes('就这样'))[0], button1, 'Button 跨帧重挂了');
  assert.equal(byClass(root, 'g-metric-value'), metric1, '绑定 Metric 跨帧重挂了');
  assert.equal(byClass(root, 'g-switcher'), switcher1, 'Switcher 跨帧重挂了');
  assert.equal(text(metric1), '5', '绑定值应 patch 到新帧');
  assert.ok(text(root).includes('新尾巴'));
  for (const name of ['GenuiScene', 'GenuiFChart', 'GenuiRadio', 'GenuiButton', 'GenuiMetric', 'GenuiSwitcher']) {
    assert.equal(count(name), before[name], `${name} 挂载计数增加了`);
  }
  assert.equal(count('GenuiText'), before.GenuiText + 1, '新尾巴只挂一次');

  // 预览授权门不变：程序化点击不写存储、不触达宿主（PREVIEW 无 onIntent/白名单为空）。
  button1.props.onClick?.();
  await nextTick();
  assert.equal(storageWrites, 0);

  // 本地初值变化必须重挂：Switcher index 0->1 显示详面。
  await publish(spec(5, 1, true));
  assert.equal(count('GenuiSwitcher'), before.GenuiSwitcher + 1, 'Switcher 初值变化应重挂');
  assert.ok(text(root).includes('详面'));

  // 同槽换类型必须重挂且不串槽：Scene 位置换成 Text。
  const swapped = spec(5, 1, true);
  swapped.root.children[0] = { type: 'Text', props: { text: '换掉的槽位' } };
  const textBefore = count('GenuiText');
  await publish(swapped);
  assert.equal(byClass(root, 'g-scene'), undefined);
  assert.ok(text(root).includes('换掉的槽位'));
  assert.ok(count('GenuiText') > textBefore);
  assert.equal(byClass(root, 'g-fchart'), chart1, '换类型不应波及兄弟槽位');

  app.unmount();

  // 真流式集成：逐帧喂围栏，changed 与已发布帧对齐，槽位跨帧不变。
  globalThis.__RUST_GENUI_ENABLED__ = false;
  const state = { phase: 'life', genre: 'wuxia', step: 1, character: { 姓名: '林叶' }, stats: { health: 60, wealth: 30, mood: 60, wisdom: 40, bond: 30 }, messages: [], decisions: [], dash: { items: [], people: [] }, chronicle: {}, chronicleTurns: 0, ended: false, tujian: { entries: {}, ladders: {} } };
  const stream = new GenuiMessageStream(newCtx(state, 0), undefined, false, true, true, true);
  stream.push('```wanshi-ui\n{"schema":"wanshi-composition","version":1,"state":{},"root":{"type":"Column","children":[{"type":"Scene","props":{"label":"示意","objects":["circle,50,40,12,p1"]}}', false, true);
  assert.equal(stream.flushPreview(), true);
  const part1 = stream.compositions.at(-1);
  assert.equal(part1.partial.committed, false);
  const sceneSlot = part1.partial.stream.entries.find(e => e.path === 'root.children[0]')?.slotId;
  assert.ok(sceneSlot);
  assert.ok(part1.partial.stream.changed.some(e => e.path === 'root.children[0]'));
  stream.push(',{"type":"Text","props":{"text":"尾巴"}}]}}', false, true);
  assert.equal(stream.flushPreview(), true);
  const part2 = stream.compositions.at(-1);
  assert.equal(part2.partial.stream.entries.find(e => e.path === 'root.children[0]')?.slotId, sceneSlot, '真流式槽位跨帧变了');
  assert.ok(part2.partial.stream.changed.some(e => e.path === 'root.children[1]'), '新闭合尾巴没进 changed');
  assert.ok(!part2.partial.stream.changed.some(e => e.path === 'root.children[0]'), '未迁移槽位不应重复报 changed');

  // 登记表 checkpoint/restore：发布失败回滚后，changed 不被吞。
  const reg2 = new StreamNodeRegistry('fence:1');
  reg2.observe({ type: 'Column', children: [] }, [], []);
  const checkpoint = reg2.checkpoint();
  const failed = reg2.observe({ type: 'Column', children: [{ type: 'Text', props: { text: '甲' } }] }, [], []);
  assert.ok(failed.changed.some(e => e.path === 'root.children[0]'));
  reg2.restore(checkpoint);
  const retried = reg2.observe({ type: 'Column', children: [{ type: 'Text', props: { text: '甲' } }] }, [], []);
  assert.ok(retried.changed.some(e => e.path === 'root.children[0]'), '回滚后 changed 被吞了');
  assert.equal(retried.frame, failed.frame);
} finally {
  if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
  else delete globalThis.localStorage;
}
console.log('stream-preview-morph: all pass');
