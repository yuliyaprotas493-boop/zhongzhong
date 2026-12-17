// 运行：node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/stream-registry.mjs
// 流式注册表单源 + 逐帧登记实测（node 直跑 TS）
import assert from 'node:assert';
import { COMPONENT_REGISTRY } from '../src/wanshi/genui/schema/registry.ts';
import { STREAM_COMPONENTS, StreamNodeRegistry, hasUnknownNodeType, skeletonProfileFor, skeletonPresentationFor, isWritableType, isReadonlyType, purposeOfType } from '../src/wanshi/genui/streamRegistry.ts';
import { incrementalCompile, skeletonForType } from '../src/wanshi/genui/incrementalCompiler.ts';

// 1. 全覆盖：静态目录每个类型都有流式元数据，新增原语不漏
assert.equal(STREAM_COMPONENTS.size, COMPONENT_REGISTRY.length);
for (const e of COMPONENT_REGISTRY) {
  const d = STREAM_COMPONENTS.get(e.type);
  assert.ok(d, e.type);
  assert.equal(d.category, e.category);
  assert.equal(d.children, e.children);
  assert.ok(Object.isFrozen(d));
}
assert.equal(STREAM_COMPONENTS.get('Text').textLeaf, true);
assert.equal(STREAM_COMPONENTS.get('Button').interactive, true);
assert.equal(STREAM_COMPONENTS.get('Column').interactive, false);

// 2. 骨架轮廓单源：旧 switch 形状保持，新类型自动有轮廓
assert.equal(skeletonProfileFor('Slider'), 'field');
assert.equal(skeletonProfileFor('Textarea'), 'field');
assert.equal(skeletonProfileFor('Select'), 'choice');
assert.equal(skeletonProfileFor('Scene'), 'chart');
assert.equal(skeletonProfileFor('Switcher'), 'layout');
assert.equal(skeletonForType('Radio', 'k').children.length, 3);
assert.equal(skeletonForType('DataGrid', 'k').children.length, 3);
assert.equal(skeletonForType('FChart', 'k').props.padding, 4);
assert.equal(skeletonForType('Container', 'k').props.surface, 'surface');
assert.equal(skeletonForType(null, 'k').children.length, 2);

// 3. 未知类型判定与目录同源；action.type 不是组件
assert.equal(hasUnknownNodeType({ type: 'Column', children: [{ type: 'Nope' }] }), true);
assert.equal(hasUnknownNodeType({ type: 'Button', props: { action: { type: 'submitIntent' } } }), false);

// 4. 逐帧登记：骨架槽位→真节点同 slotId 迁移，消失修剪，重复帧幂等
const reg = new StreamNodeRegistry('fence:0');
let r = reg.observe(null, ['root'], [{ path: 'root', nodeType: 'Column' }]);
assert.equal(r.pendingCount, 1);
const slot = r.entries[0].slotId;
r = reg.observe({ type: 'Column', children: [{ type: 'Text', props: { text: '甲' } }] }, ['root.children[0]'], []);
assert.equal(r.entries.find(e => e.path === 'root').slotId, slot);
assert.equal(r.entries.find(e => e.path === 'root').status, 'closed');
assert.equal(r.entries.find(e => e.path === 'root').transitioned, true);
assert.equal(r.pendingCount, 1);
const frame = r.frame;
r = reg.observe({ type: 'Column', children: [{ type: 'Text', props: { text: '甲' } }] }, ['root.children[0]'], []);
assert.equal(r.frame, frame); // 幂等不虚增
assert.equal(r.changed.length, 0);
r = reg.observe({ type: 'Column', children: [] }, [], []);
assert.deepEqual(r.pruned, ['root.children[0]']);
assert.equal(reg.size, 1);
r = reg.observe({ type: 'Column', children: [{ type: 'Nope' }] }, [], []);
assert.equal(r.unknownCount, 1); // 未知只登记不毒化
assert.equal(r.closedCount, 1);
reg.reset();
assert.equal(reg.size, 0);

// 5. 增量编译缓存修剪：槽位消失后陈旧子树释放
const cache = {}; const ids = { issue: s => s };
const big = { schema: 'wanshi-composition', version: 1, root: { type: 'Column', children: [{ type: 'Text', props: { text: 'a' } }, { type: 'Text', props: { text: 'b' } }] } };
incrementalCompile(big, [], cache, ids);
assert.equal(cache.nodes.size, 3);
incrementalCompile({ ...big, root: { type: 'Column', children: [{ type: 'Text', props: { text: 'a' } }] } }, [], cache, ids);
assert.equal(cache.stats.pruned, 1);
assert.equal(cache.nodes.size, 2);

// 6. 宿主 morph 单源：可写/只读/用途/骨架呈现全由注册表派生
assert.deepEqual([...STREAM_COMPONENTS.values()].filter(d=>d.writable).map(d=>d.type).sort(),
  ['Checkbox','Input','Radio','Segmented','Select','Slider','Textarea']);
assert.equal(isWritableType('Button'), false);
assert.equal(isWritableType('Nope'), false);
assert.equal(isReadonlyType('DataGrid'), true);
assert.equal(isReadonlyType('Input'), false);
assert.equal(isReadonlyType('Nope'), false);
assert.equal(purposeOfType('Button'), 'input');
assert.equal(purposeOfType('DataGrid'), 'comparison');
assert.equal(purposeOfType('Gauge'), 'progress');
assert.equal(purposeOfType('Card'), 'group');
assert.equal(purposeOfType('Text'), 'reading');
assert.equal(purposeOfType('Nope'), 'reading');
// 此前 App switch 漏网类型自动有正确轮廓
assert.deepEqual(skeletonPresentationFor('Textarea'), { cls: 'sk-track', rows: 1, minHeight: 48 });
assert.deepEqual(skeletonPresentationFor('Segmented'), { cls: 'sk-rows', rows: 3, minHeight: 168 });
assert.deepEqual(skeletonPresentationFor('Scene'), { cls: 'sk-chart', rows: 1, minHeight: 192 });
assert.deepEqual(skeletonPresentationFor('Overlay'), { cls: 'sk-card', rows: 2, minHeight: 96 });
assert.deepEqual(skeletonPresentationFor(null), { cls: 'sk-rows', rows: 2, minHeight: 64 });
// 每型都有呈现映射，不退化
for (const d of STREAM_COMPONENTS.values()) assert.ok(skeletonPresentationFor(d.type).cls.startsWith('sk-'), d.type);

console.log('stream-registry: all pass, types=', STREAM_COMPONENTS.size);
