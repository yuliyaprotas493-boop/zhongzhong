// v1.3.92 第 5 项：世界状态差量渲染（按 Codex session/world_state.rs + context/world_state/mod.rs 搬）。
// 验收：首步整量渲染；不变的 section 不重列为变化；变化的 section 列出来；
// 压缩只重置易变 section（稳定段基线留着）；新窗口整量渲染。
import { expect, test } from 'bun:test';
import {
  WorldStateTracker,
  isVolatileWorldStateSection,
  WORLD_STATE_STABLE_SECTIONS,
} from '../src/wanshi/core/kernel/worldState';

const sections = (contract: string, anchor: string) => [
  { name: 'contract', order: 0, text: contract },
  { name: 'anchor', order: 1, text: anchor },
];

test('首步整量渲染：全部 section 都算变化', () => {
  const tracker = new WorldStateTracker();
  const diff = tracker.render(sections('合同甲', '锚点甲'));
  expect(diff.full).toBe(true);
  expect(diff.changed.map(section => section.name)).toEqual(['contract', 'anchor']);
  expect(diff.unchanged).toEqual([]);
});

test('不变的 section 不重列为变化，变化的列出来', () => {
  const tracker = new WorldStateTracker();
  tracker.render(sections('合同甲', '锚点甲'));
  const diff = tracker.render(sections('合同甲', '锚点乙'));
  expect(diff.full).toBe(false);
  expect(diff.changed.map(section => section.name)).toEqual(['anchor']);
  expect(diff.unchanged.map(section => section.name)).toEqual(['contract']);
  // 全都不变时一个都不列。
  const still = tracker.render(sections('合同甲', '锚点乙'));
  expect(still.changed).toEqual([]);
  expect(still.unchanged.map(section => section.name)).toEqual(['contract', 'anchor']);
});

test('压缩只重置易变 section：稳定段基线留着，易变段下次重发', () => {
  const tracker = new WorldStateTracker();
  tracker.render(sections('合同甲', '锚点甲'));
  const reset = tracker.resetVolatileSections();
  expect(reset).toEqual(['anchor']);
  // 稳定段还在基线里，易变段已被删掉。
  expect([...tracker.snapshot().keys()]).toEqual(['contract']);
  const diff = tracker.render(sections('合同甲', '锚点甲'));
  expect(diff.full).toBe(false);
  expect(diff.changed.map(section => section.name)).toEqual(['anchor']);
  expect(diff.unchanged.map(section => section.name)).toEqual(['contract']);
});

test('新窗口整量渲染：beginWindow 后全部 section 都算变化', () => {
  const tracker = new WorldStateTracker();
  tracker.render(sections('合同甲', '锚点甲'));
  tracker.render(sections('合同甲', '锚点甲'));
  tracker.beginWindow();
  const diff = tracker.render(sections('合同甲', '锚点甲'));
  expect(diff.full).toBe(true);
  expect(diff.changed.map(section => section.name)).toEqual(['contract', 'anchor']);
});

test('易变/稳定分类：合同类稳定，本轮事实易变', () => {
  for (const name of WORLD_STATE_STABLE_SECTIONS) expect(isVolatileWorldStateSection(name)).toBe(false);
  for (const name of ['historySummary', 'openItems', 'anchor', 'chronicle', 'modelPlan', 'toolGuide']) {
    expect(isVolatileWorldStateSection(name)).toBe(true);
  }
});
