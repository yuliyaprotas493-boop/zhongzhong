// 预置接口思考一次性强制改低（v1.3.84，根子修法）：诊断实锤 23:35 那轮想了 18712 字、318 秒，
// 根子是预置档里早已显式存了中/高，v1.3.83 只改“没存过值时默认低”碰不到它。
// 迁移只跑一次（标记 wanshi.preset-thinking-low.v1），跑完她自己改回中/高要留得住。
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { DEFAULT_CFG, DEFAULT_CFG_GEMINI } from '../src/wanshi/text/defaultCfg';
import { getApis, loadApis, store } from '../src/wanshi/core/storage';
import { KEY } from '../src/wanshi/text/storageKeys';

let disk: Map<string, string>;
let originals: { storage: PropertyDescriptor | undefined };
beforeEach(() => {
  originals = { storage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage') };
  disk = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, writable: true, value: {
      getItem: (key: string) => disk.get(key) ?? null,
      setItem: (key: string, value: string) => { disk.set(key, value); },
      removeItem: (key: string) => { disk.delete(key); },
    },
  });
});
afterEach(() => {
  if (originals.storage) Object.defineProperty(globalThis, 'localStorage', originals.storage);
});

function presetItem(id: string, url: string, key: string, model: string, thinking?: unknown): Record<string, unknown> {
  const item: Record<string, unknown> = {
    id, name: id === 'api-default' ? '预置接口' : '预置接口 · 备用',
    url, key, model, enabled: true, models: [{ id: model, enabled: true }],
  };
  if (thinking !== undefined) item.thinking = thinking;
  return item;
}

function seed(items: Record<string, unknown>[], migrated: boolean) {
  if (migrated) store.set(KEY.presetThinkingLow, '1');
  else store.del(KEY.presetThinkingLow);
  store.set(KEY.apis, JSON.stringify({ items, activeId: items[0]?.id ?? '' }));
  loadApis(DEFAULT_CFG, DEFAULT_CFG_GEMINI);
}

test('首次载入：预置档存了 medium，变 low 且标记已立', () => {
  seed([presetItem('api-default', DEFAULT_CFG.url, DEFAULT_CFG.key, 'glm-5.3-flash', 'medium')], false);
  expect(getApis().items.find(item => item.id === 'api-default')?.thinking).toBe('low');
  expect(store.get(KEY.presetThinkingLow)).toBe('1');
});

test('首次载入：预置档存了 high，变 low', () => {
  seed([presetItem('api-default', DEFAULT_CFG.url, DEFAULT_CFG.key, 'glm-5.3-flash', 'high')], false);
  expect(getApis().items.find(item => item.id === 'api-default')?.thinking).toBe('low');
});

test('首次载入：预置档没存 thinking，也是 low 且标记已立', () => {
  seed([presetItem('api-default', DEFAULT_CFG.url, DEFAULT_CFG.key, 'glm-5.3-flash')], false);
  expect(getApis().items.find(item => item.id === 'api-default')?.thinking).toBe('low');
  expect(store.get(KEY.presetThinkingLow)).toBe('1');
});

test('首次载入：备用预置档（gemini）存了 medium，也变 low', () => {
  seed([
    presetItem('api-default', DEFAULT_CFG.url, DEFAULT_CFG.key, 'glm-5.3-flash', 'low'),
    presetItem('api-default-gemini', DEFAULT_CFG_GEMINI.url, DEFAULT_CFG_GEMINI.key, 'gemini-3.8-flash', 'medium'),
  ], false);
  expect(getApis().items.find(item => item.id === 'api-default-gemini')?.thinking).toBe('low');
});

test('标记已立：再把 thinking 改成 medium，载入后仍是 medium（不强制改回）', () => {
  seed([presetItem('api-default', DEFAULT_CFG.url, DEFAULT_CFG.key, 'glm-5.3-flash', 'medium')], true);
  expect(getApis().items.find(item => item.id === 'api-default')?.thinking).toBe('medium');
});

test('首次载入：非预置接口存了 medium，不受影响', () => {
  seed([
    presetItem('api-default', DEFAULT_CFG.url, DEFAULT_CFG.key, 'glm-5.3-flash', 'medium'),
    { id: 'my-api', name: '我的接口', url: 'https://api.other/v1', key: 'other-key', model: 'other-model', enabled: true, models: [{ id: 'other-model', enabled: true }], thinking: 'medium' },
  ], false);
  expect(getApis().items.find(item => item.id === 'my-api')?.thinking).toBe('medium');
  expect(getApis().items.find(item => item.id === 'api-default')?.thinking).toBe('low');
});

test('迁移落盘：载入后存档里的预置档 thinking 已是 low', () => {
  seed([presetItem('api-default', DEFAULT_CFG.url, DEFAULT_CFG.key, 'glm-5.3-flash', 'medium')], false);
  const saved = JSON.parse(store.get(KEY.apis) as string) as { items: { id: string; thinking?: string }[] };
  expect(saved.items.find(item => item.id === 'api-default')?.thinking).toBe('low');
});
