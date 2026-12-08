// v1.3.28 每轮上限三档：5 万 / 8 万 / 10 万字（绽 2026-12-03 定）；v1.3.29 在 5 万下再加一档 3.5 万。旧的 standard 48,000 改成 5 万，adaptive（窗口一半）撤掉。
import { expect, test } from 'bun:test';
import { budgetRequest, requestTextLimit, REQUEST_TEXT_LIMIT } from '../src/wanshi/core/requestBudget';
import { KNOWN_MODEL_CONTEXT_WINDOWS, modelContextWindow, getBudgetMode, setBudgetMode, store, type ApiProfile } from '../src/wanshi/core/storage';
import { KEY } from '../src/wanshi/text/storageKeys';

const profile = (models: { id: string; enabled: boolean; contextWindow?: number }[]): ApiProfile => ({
  id: 'p1', name: '测试接口', url: 'https://example.invalid/v1', key: 'k', model: models[0]?.id ?? '',
  models, enabled: true,
});

test('四档固定值：3.5 万 / 5 万 / 8 万 / 10 万字', () => {
  expect(REQUEST_TEXT_LIMIT).toBe(50_000);
  expect(requestTextLimit('35k')).toBe(35_000);
  expect(requestTextLimit('50k')).toBe(50_000);
  expect(requestTextLimit('80k')).toBe(80_000);
  expect(requestTextLimit('100k')).toBe(100_000);
});

test('modelContextWindow：自填优先，其次已知预置表，都没有就是未知', () => {
  const p = profile([
    { id: 'glm-5.3-flash', enabled: true, contextWindow: 262_144 },
    { id: 'gemini-3.8-flash', enabled: true },
    { id: 'some-small-model', enabled: true },
  ]);
  expect(modelContextWindow(p, 'glm-5.3-flash')).toBe(262_144);
  expect(modelContextWindow(p, 'gemini-3.8-flash')).toBe(1_048_576);
  expect(modelContextWindow(p, 'some-small-model')).toBeUndefined();
  expect(modelContextWindow(undefined, 'glm-5.3-flash')).toBe(1_048_576);
  expect(modelContextWindow(undefined, 'unknown-model')).toBeUndefined();
});

test('getBudgetMode 默认 5 万，四档之间可切；旧档 standard/adaptive 都按 5 万读', () => {
  expect(getBudgetMode()).toBe('50k');
  setBudgetMode('35k');
  expect(getBudgetMode()).toBe('35k');
  setBudgetMode('80k');
  expect(getBudgetMode()).toBe('80k');
  setBudgetMode('100k');
  expect(getBudgetMode()).toBe('100k');
  setBudgetMode('50k');
  expect(getBudgetMode()).toBe('50k');
  store.set(KEY.budget, 'standard');
  expect(getBudgetMode()).toBe('50k');
  store.set(KEY.budget, 'adaptive');
  expect(getBudgetMode()).toBe('50k');
  setBudgetMode('50k');
});

test('budgetRequest 按传入的上限裁剪：大上限装得下全部历史，小上限装不下', () => {
  // 每条约 7,000 字：单条上限 8,000 字以内，12 条合计约 84,000 字，50,000 字装不下、100,000 字装得下。
  const history = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: '第' + i + '轮：' + '甲'.repeat(7000) }));
  const context = { required: {}, tiers: [] as { key: string; heading: string; lines: string[] }[] };
  const small = budgetRequest({ model: 'm' }, context, history, []);
  const big = budgetRequest({ model: 'm' }, context, history, [], 100_000);
  expect(small.total.chars).toBeLessThanOrEqual(REQUEST_TEXT_LIMIT);
  expect(big.body.messages).toHaveLength(13);
  expect(small.body.messages.length).toBeLessThan(big.body.messages.length);
});
