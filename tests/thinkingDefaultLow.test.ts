import { expect, test } from 'bun:test';
import { DEFAULT_CFG, DEFAULT_CFG_GEMINI } from '../src/wanshi/text/defaultCfg';
import { getApis, loadApis, normalizeThinkingStrength, store } from '../src/wanshi/core/storage';
import { KEY } from '../src/wanshi/text/storageKeys';

// v1.3.83 默认思考改低：没显式存过 medium/high 的一律归 low，显式存过的保留。
// v1.3.84 补：预置档显式存过的中/高由一次性迁移强制改低（见 presetThinkingForceLow.test.ts）；
// 迁移跑完（标记已立）之后，用户自己改回中/高要留得住——下面“保留原值”那项先立标记再验。
test('normalizeThinkingStrength：未存/非法值归 low，显式 medium/high 保留', () => {
  expect(normalizeThinkingStrength(undefined)).toBe('low');
  expect(normalizeThinkingStrength(null)).toBe('low');
  expect(normalizeThinkingStrength('')).toBe('low');
  expect(normalizeThinkingStrength('turbo')).toBe('low');
  expect(normalizeThinkingStrength('MEDIUM')).toBe('low');
  expect(normalizeThinkingStrength('low')).toBe('low');
  expect(normalizeThinkingStrength('medium')).toBe('medium');
  expect(normalizeThinkingStrength('high')).toBe('high');
});

function seedPresets(thinking: unknown) {
  const item: Record<string, unknown> = {
    id: 'api-default', name: '预置接口', url: DEFAULT_CFG.url, key: DEFAULT_CFG.key,
    model: 'glm-5.3-flash', enabled: true,
    models: [{ id: 'glm-5.3-flash', enabled: true }],
  };
  if (thinking !== undefined) item.thinking = thinking;
  store.set(KEY.apis, JSON.stringify({ items: [item], activeId: 'api-default' }));
  loadApis(DEFAULT_CFG, DEFAULT_CFG_GEMINI);
}

test('预置档刷新：没存过 thinking 就是 low', () => {
  seedPresets(undefined);
  expect(getApis().items.find(item => item.id === 'api-default')?.thinking).toBe('low');
});

test('预置档刷新：存了非法值也归 low', () => {
  seedPresets('turbo');
  expect(getApis().items.find(item => item.id === 'api-default')?.thinking).toBe('low');
});

test('预置档刷新：迁移已跑过（标记已立）时，显式 medium/high 保留原值', () => {
  // v1.3.84：标记已立 = 迁移跑完了，之后她自己改回中/高要留得住，不再强制改回。
  store.set(KEY.presetThinkingLow, '1');
  seedPresets('medium');
  expect(getApis().items.find(item => item.id === 'api-default')?.thinking).toBe('medium');
  seedPresets('high');
  expect(getApis().items.find(item => item.id === 'api-default')?.thinking).toBe('high');
});
