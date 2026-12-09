// 外部能力预留（2026-12-08，绽令）：联网搜索、读链接先占位，不接真接口。
// 引擎可切换（DeepSeek / 自研），默认未接入；工具不对主持开放；选了只记意向。
import { expect, test } from 'bun:test';
import {
  DEFAULT_EXTERNAL_PROVIDERS,
  EXTERNAL_PROVIDERS,
  externalProviderLabel,
  getExternalProviders,
  isReadLinkReady,
  isSearchReady,
  runReadLink,
  runWebSearch,
  setExternalProvider,
} from '../src/wanshi/core/externalProviders';
import { execTool, getTurnTools, searchTools } from '../src/wanshi/core/tools';
import { newGameState } from '../src/wanshi/types';

/* —— localStorage 内存 mock（须在任何存储调用前就位） —— */
const mem = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};

test('默认未接入：两项都是 none，工具没开放', () => {
  mem.clear();
  expect(getExternalProviders()).toEqual({ search: 'none', readLink: 'none', tts: 'none' });
  expect(getExternalProviders()).toEqual(DEFAULT_EXTERNAL_PROVIDERS);
  expect(isSearchReady()).toBe(false);
  expect(isReadLinkReady()).toBe(false);
});

test('引擎三档：未接入 / DeepSeek / 自研，名字对得上', () => {
  expect(EXTERNAL_PROVIDERS.map((p) => p.id)).toEqual(['none', 'deepseek', 'own']);
  expect(externalProviderLabel('none')).toBe('未接入');
  expect(externalProviderLabel('deepseek')).toBe('DeepSeek');
  expect(externalProviderLabel('own')).toBe('自研');
});

test('切换只记意向：选了 DeepSeek 还是未接入（没配好），不开放', () => {
  mem.clear();
  const next = setExternalProvider('search', 'deepseek');
  expect(next).toEqual({ search: 'deepseek', readLink: 'none', tts: 'none' });
  expect(getExternalProviders()).toEqual(next);
  expect(isSearchReady()).toBe(false);
  expect(isReadLinkReady()).toBe(false);
  setExternalProvider('readLink', 'own');
  expect(getExternalProviders()).toEqual({ search: 'deepseek', readLink: 'own', tts: 'none' });
  expect(isReadLinkReady()).toBe(false);
  setExternalProvider('search', 'none');
  expect(getExternalProviders().search).toBe('none');
});

test('存坏了就回默认：坏 JSON、坏取值都不炸', () => {
  mem.clear();
  mem.set('wanshi.external-providers.v1', 'not-json{');
  expect(getExternalProviders()).toEqual(DEFAULT_EXTERNAL_PROVIDERS);
  mem.set('wanshi.external-providers.v1', JSON.stringify({ search: 'nope', readLink: 'deepseek' }));
  expect(getExternalProviders()).toEqual({ search: 'none', readLink: 'deepseek', tts: 'none' });
});

test('没接好就明说未接入：搜和读链都不调网络、不花钱', () => {
  mem.clear();
  expect(runWebSearch('李白是哪朝人')).toContain('未接入');
  expect(runReadLink('https://example.com')).toContain('未接入');
  setExternalProvider('search', 'deepseek');
  expect(runWebSearch('李白是哪朝人')).toContain('未接入');
  expect(runWebSearch('李白是哪朝人')).toContain('DeepSeek');
  setExternalProvider('readLink', 'own');
  expect(runReadLink('https://example.com')).toContain('未接入');
  expect(runReadLink('https://example.com')).toContain('自研');
});

test('工具不对主持开放：本圈清单里没有，搜工具也搜不到', () => {
  mem.clear();
  setExternalProvider('search', 'deepseek');
  setExternalProvider('readLink', 'deepseek');
  const loaded = new Set(['web_search', 'read_link', 'read_story']);
  const { names } = getTurnTools(loaded, 'xianxia', 'life');
  expect(names.has('web_search')).toBe(false);
  expect(names.has('read_link')).toBe(false);
  expect(names.has('read_story')).toBe(true);
  expect(searchTools('搜索', new Set(), 'xianxia', 'life')).not.toContain('web_search');
  expect(searchTools('链接', new Set(), 'xianxia', 'life')).not.toContain('read_link');
});

test('万一被直接调：只回未接入，不炸、不调网络', () => {
  mem.clear();
  const st = newGameState('xianxia');
  st.phase = 'life';
  expect(execTool(st, 'web_search', { query: '李白是哪朝人' })).toContain('未接入');
  expect(execTool(st, 'read_link', { url: 'https://example.com' })).toContain('未接入');
});
