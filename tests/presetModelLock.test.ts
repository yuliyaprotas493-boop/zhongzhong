import { expect, test } from 'bun:test';
import { DEFAULT_CFG, DEFAULT_CFG_GEMINI } from '../src/wanshi/text/defaultCfg';
import { getApis, loadApis, presetProfileForModel, resolveRequestModel, saveApiProfile, store, type ApiProfile } from '../src/wanshi/core/storage';
import { KEY } from '../src/wanshi/text/storageKeys';

// 已存设置被改成别的模型：主档配了 kimi-k3 与 gemini-4-neon，备用档配了 gemini-4-neon。
function seedPollutedPresets() {
  store.set(KEY.apis, JSON.stringify({
    items: [
      { id: 'api-default', name: '预置接口', url: DEFAULT_CFG.url, key: DEFAULT_CFG.key, model: 'kimi-k3', enabled: true,
        models: [{ id: 'kimi-k3', enabled: true }, { id: 'qwen4-35b-a3b', enabled: true }, { id: 'gemini-4-neon', enabled: true }] },
      { id: 'api-default-gemini', name: '预置接口 · 备用', url: DEFAULT_CFG_GEMINI.url, key: DEFAULT_CFG_GEMINI.key, model: 'gemini-4-neon', enabled: true,
        models: [{ id: 'gemini-4-neon', enabled: true }, { id: 'gemini-3.8-flash', enabled: true }] },
    ],
    activeId: 'api-default',
  }));
  loadApis(DEFAULT_CFG, DEFAULT_CFG_GEMINI);
}

test('载入时纠回：已存的预置档配了别的模型，重载后只剩预置那个', () => {
  seedPollutedPresets();
  const main = getApis().items.find(item => item.id === 'api-default');
  expect(main?.model).toBe('qwen4-35b-a3b');
  expect(main?.models.map(m => m.id)).toEqual(['qwen4-35b-a3b']);
  const gem = getApis().items.find(item => item.id === 'api-default-gemini');
  expect(gem?.model).toBe('gemini-3.8-flash');
  expect(gem?.models.map(m => m.id)).toEqual(['gemini-3.8-flash']);
});

test('发请求时强制：预置档里配了别的模型，实际用的还是预置那个；自加与 mock 不动', () => {
  const preset = { id: 'api-default', name: '预置接口', url: DEFAULT_CFG.url, key: DEFAULT_CFG.key, model: 'kimi-k3', enabled: true,
    models: [{ id: 'kimi-k3', enabled: true }] } as ApiProfile;
  expect(resolveRequestModel(preset)).toBe('qwen4-35b-a3b');
  const gemPreset = { id: 'api-default-gemini', name: '预置接口 · 备用', url: DEFAULT_CFG_GEMINI.url, key: DEFAULT_CFG_GEMINI.key, model: 'gemini-4-neon', enabled: true,
    models: [{ id: 'gemini-4-neon', enabled: true }] } as ApiProfile;
  expect(resolveRequestModel(gemPreset)).toBe('gemini-3.8-flash');
  const mock = { id: 'api-default', name: '我的接口', url: 'https://chat.example.invalid/v1', key: 'test', model: 'version-audit-model', enabled: true,
    models: [{ id: 'version-audit-model', enabled: true }] } as ApiProfile;
  expect(resolveRequestModel(mock)).toBe('version-audit-model');
  const custom = { id: 'aCustom', name: '我的接口', url: DEFAULT_CFG.url, key: DEFAULT_CFG.key, model: 'gpt-6.1-sol', enabled: true,
    models: [{ id: 'gpt-6.1-sol', enabled: true }] } as ApiProfile;
  expect(resolveRequestModel(custom)).toBe('gpt-6.1-sol');
  expect(resolveRequestModel(null)).toBe('');
});

test('落盘时丢掉：往预置档里存别的模型，存完只剩预置那个', () => {
  seedPollutedPresets();
  const saved = saveApiProfile({ name: '预置接口', url: DEFAULT_CFG.url, key: DEFAULT_CFG.key, model: 'kimi-k3',
    models: [{ id: 'kimi-k3', enabled: true }, { id: 'qwen4-35b-a3b', enabled: true }] }, 'api-default');
  expect(saved.model).toBe('qwen4-35b-a3b');
  expect(saved.models.map(m => m.id)).toEqual(['qwen4-35b-a3b']);
  expect(getApis().items.find(item => item.id === 'api-default')?.models.map(m => m.id)).toEqual(['qwen4-35b-a3b']);
});

test('按模型找预置接口：两个预置模型各回各的档，别的模型找不到', () => {
  seedPollutedPresets();
  expect(presetProfileForModel('qwen4-35b-a3b')?.id).toBe('api-default');
  expect(presetProfileForModel('gemini-3.8-flash')?.id).toBe('api-default-gemini');
  expect(presetProfileForModel('kimi-k3')).toBeUndefined();
  expect(presetProfileForModel('gemini-4-neon')).toBeUndefined();
});
