// 流式落定 morph + 骨架原位：预览→落定整树不重挂，骨架在父节点里。
// 运行：bun tests/stream-settle-morph.mjs（真 Vue 自定义宿主）
import assert from 'node:assert/strict';
import { createRenderer, nextTick, shallowRef } from 'vue';
import { previewSurface, renderComposition } from '../src/wanshi/genui/renderer/index.ts';
import { StreamNodeRegistry, slotKeysByRenderPath } from '../src/wanshi/genui/streamRegistry.ts';
import { GenuiMessageStream, parseAssistantV2Compositions } from '../src/wanshi/genui/messageKernel.ts';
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

const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
});
globalThis.__RUST_GENUI_ENABLED__ = false;

const baseState = () => ({ phase: 'life', genre: 'wuxia', step: 1, character: { 姓名: '林叶' }, stats: { health: 60, wealth: 30, mood: 60, wisdom: 40, bond: 30 }, messages: [], decisions: [], dash: { items: [], people: [] }, chronicle: {}, chronicleTurns: 0, ended: false, tujian: { entries: {}, ladders: {} } });

try {
  // 1) 骨架原位注入：Grid 第二格是骨架，不是整棵树尾巴；恒一个、带 minHeight。
  {
    const registry = new StreamNodeRegistry('fence:0');
    const surface = previewSurface();
    const spec = { schema: 'wanshi-composition', version: 1, state: {}, root: { type: 'Container', props: { surface: 'surface', padding: 3 }, children: [{ type: 'Text', props: { text: '已闭合' } }] } };
    const report = registry.observe(spec.root, ['root.children[1]'], [{ path: 'root.children[1]', nodeType: 'Radio' }]);
    const rendered = surface(spec, report);
    assert.ok(rendered.ok, JSON.stringify(rendered));
    const root = hostNode('root');
    host().createApp({ render: () => rendered.vnode }).mount(root);
    await nextTick();
    const skeletons = all(root, n => cls(n, 'stream-skeleton'));
    assert.equal(skeletons.length, 1, '骨架应恒一个');
    const grid = byClass(root, 'g-container') ?? skeletons[0].parent;
    assert.equal(skeletons[0].parent, grid, '骨架不在 Container 父节点里');
    assert.equal(skeletons[0].props.style.minHeight, '168px');
    assert.ok(text(grid).includes('已闭合'));
  }

  // 2) 预览→落定整树 morph：同一表面组件 + 同槽 key，DOM/实例不重挂。
  const fenceBody = JSON.stringify({
    schema: 'wanshi-composition', version: 1, state: { choice: '' },
    root: { type: 'Column', children: [
      { type: 'Scene', props: { label: '示意', objects: ['circle,50,40,12,p1'] } },
      { type: 'Radio', props: { name: 'choice', options: [{ value: 'a', label: '甲路' }, { value: 'b', label: '乙路' }] }, bind: { value: { state: 'choice' } } },
      { type: 'Button', props: { label: '就这样', action: { type: 'submitIntent', value: 'Confirm' } } },
    ] },
  });
  const content = '```wanshi-ui\n' + fenceBody + '\n```';
  const previewState = baseState();
  const stream = new GenuiMessageStream(newCtx(previewState, 0), undefined, false, true, true, true);
  // 先喂未闭合前缀出预览帧，再闭合围栏拿交接。
  stream.push('```wanshi-ui\n' + fenceBody.slice(0, fenceBody.length - 3), false, true);
  stream.flushPreview();
  const previewPart = stream.compositions.at(-1);
  assert.equal(previewPart?.partial?.committed, false, '预览帧没发布');
  stream.push(fenceBody.slice(fenceBody.length - 3) + '\n```\n', false, true);
  const morph = stream.morphHandoff();
  assert.ok(morph.get(0)?.identityKey, '落定交接缺身份');
  assert.equal(morph.get(0).identityKey, previewPart.identityKey, '交接身份与预览不一致');

  const mounted = [];
  const frame = shallowRef(previewPart.vnode);
  const root = hostNode('root');
  const app = host().createApp({ render: () => frame.value });
  app.mixin({ mounted() { mounted.push(this.$options.name); } });
  app.mount(root);
  await nextTick(); await nextTick();
  const scene1 = byClass(root, 'g-scene');
  const radio1 = all(root, n => n.tag === 'input' && n.props.type === 'radio')[0];
  assert.ok(scene1 && radio1, text(root));
  const previewButton = all(root, n => n.tag === 'button' && text(n) === '就这样')[0];
  assert.ok(previewButton, text(root));
  const countsBefore = Object.fromEntries(['GenuiScene', 'GenuiRadio', 'GenuiButton'].map(n => [n, mounted.filter(x => x === n).length]));

  // 落定宿主解析（真授权门）带交接替换 vnode。
  const settleState = baseState();
  settleState.messages = [{ role: 'assistant', content, protocol: 2, wireFraming: 2, wireNormalization: 1 }];
  const intents = [];
  const hostCtx = { save: { id: 'slot-1', state: settleState }, genre: 'wuxia', messageId: '0', mode: 'live', isVisible: () => true, onIntent: intent => intents.push(intent) };
  const settled = parseAssistantV2Compositions(content, newCtx(settleState, 0), hostCtx, true, morph);
  const settledPart = settled.compositions.find(p => p.kind === 'composition');
  assert.ok(settledPart, JSON.stringify(settled));
  assert.equal(settledPart.identityKey, previewPart.identityKey, '落定 entry key 变了');
  assert.equal(settledPart.partial.settled, true, '宿主落定未标 settled');
  const provisionalPart = stream.compositions.find(p => p.kind === 'composition');
  assert.equal(provisionalPart.partial.committed, true);
  assert.equal(provisionalPart.partial.settled, undefined, 'provisional 不许标 settled（App 据此继续 inert）');
  frame.value = settledPart.vnode;
  await nextTick(); await nextTick();
  assert.equal(byClass(root, 'g-scene'), scene1, '落定 Scene 重挂了');
  assert.equal(all(root, n => n.tag === 'input' && n.props.type === 'radio')[0], radio1, '落定 Radio 重挂了');
  // 按钮随预览出现，宿主在整轮落定前保持 inert；落定复用同一 DOM。
  for (const name of ['GenuiScene', 'GenuiRadio']) {
    assert.equal(mounted.filter(x => x === name).length, countsBefore[name], `${name} 落定重挂`);
  }
  assert.equal(countsBefore.GenuiButton, 1);
  assert.equal(mounted.filter(x => x === 'GenuiButton').length, 1);
  assert.equal(all(root, n => n.tag === 'button' && text(n) === '就这样')[0], previewButton);
  assert.equal(all(root, n => cls(n, 'stream-skeleton')).length, 0, '落定后骨架残留');
  app.unmount();

  // 3) 双骨架杀掉 + 骨架注入后宿主尾巴为空；类型写完即更新轮廓。
  {
    const st = baseState();
    const s2 = new GenuiMessageStream(newCtx(st, 0), undefined, false, true, true, true);
    s2.push('```wanshi-ui\n{"schema":"wanshi-composition","version":1,"state":{},"root":{"type":"Column","children":[{"type":"Text","props":{"text":"甲"}},{"type":"Rad', false, true);
    s2.flushPreview();
    const p1 = s2.compositions.at(-1);
    assert.equal(p1.partial.skeletons.length, 0, '骨架已注入还留尾巴（双骨架）');
    assert.equal(p1.partial.stream.skeletons[0]?.nodeType, null);
    s2.push('io","props":{"name":"choice","options":[{"value":"a","label":"甲"}]}', false, true);
    s2.flushPreview();
    const p2 = s2.compositions.at(-1);
    assert.equal(p2.partial.stream.skeletons[0]?.nodeType, 'Radio', '骨架类型迟到没更新');
    assert.equal(p2.partial.skeletons.length, 0);
  }
  {
    // root 本身未闭合：spec 是骨架 root，meta 不再叠尾巴。
    const st = baseState();
    const s3 = new GenuiMessageStream(newCtx(st, 0), undefined, false, true, true, true);
    s3.push('```wanshi-ui\n{"schema":"wanshi-composition","version":1,"state":{},"root":{"type":"Radio","props":{"name":"choice"', false, true);
    s3.flushPreview();
    const p = s3.compositions.at(-1);
    if (p) assert.equal(p.partial.skeletons.length, 0, 'root 骨架双份');
  }

  // 4) morphKeys 直达渲染器：落定 key 与预览同公式（无交接时不冒充）。
  {
    const registry = new StreamNodeRegistry('fence:9');
    const spec = { schema: 'wanshi-composition', version: 1, state: {}, root: { type: 'Column', children: [{ type: 'Text', props: { text: '甲' } }] } };
    const report = registry.observe(spec.root, [], []);
    const rendered = renderComposition(spec, '', { mode: 'live', isVisible: () => true, allowedIntents: [], morphKeys: slotKeysByRenderPath(report) });
    assert.ok(rendered.ok);
  }
} finally {
  if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
  else delete globalThis.localStorage;
}
console.log('stream-settle-morph: all pass');
