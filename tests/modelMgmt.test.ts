import { expect, test } from 'bun:test';
import { displayNameOf, getApis, isChatModelId, loadApis, modelDisplayName, saveApiProfile, store, type ApiModel } from '../src/wanshi/core/storage';
import { modelsEndpoint } from '../src/wanshi/core/prompt';
import { KEY } from '../src/wanshi/text/storageKeys';

test('显示名优先级：填了显示名就用它，否则厂商映射，否则 id 本身', () => {
  expect(displayNameOf({ id: 'glm-5.3-flash', enabled: true, displayName: '主力' })).toBe('主力');
  expect(displayNameOf({ id: 'glm-5.3-flash', enabled: true })).toBe('GLM 5.3 Flash');
  expect(displayNameOf({ id: 'gemini-3.8-flash', enabled: true })).toBe('Gemini 3.8 Flash');
  expect(displayNameOf({ id: 'some-other-model', enabled: true })).toBe('some-other-model');
  expect(modelDisplayName('glm-5.3-flash', '  ')).toBe('GLM 5.3 Flash');
});

test('存档往返保留模型参数字段：显示名、分组、上下文窗口、三项能力', () => {
  const profile = saveApiProfile({
    name: '参数测试接口', url: 'https://params.example/v1', key: 'k', model: 'm1',
    models: [
      { id: 'm1', enabled: true, displayName: '主力', group: '主力组', contextWindow: 128000, vision: true, toolUse: true, reasoning: false } as ApiModel,
      { id: 'm2', enabled: true },
    ],
  });
  const kept = getApis().items.find(item => item.id === profile.id)?.models.find(model => model.id === 'm1');
  expect(kept?.displayName).toBe('主力');
  expect(kept?.group).toBe('主力组');
  expect(kept?.contextWindow).toBe(128000);
  expect(kept?.vision).toBe(true);
  expect(kept?.toolUse).toBe(true);
  expect(kept?.reasoning).toBeUndefined();
  const plain = getApis().items.find(item => item.id === profile.id)?.models.find(model => model.id === 'm2');
  expect(plain?.displayName).toBeUndefined();
  expect(plain?.contextWindow).toBeUndefined();
});

test('非法参数字段不进档：空显示名、0 或负数上下文窗口被丢掉', () => {
  store.set(KEY.apis, JSON.stringify({
    items: [{
      id: 'aDirty', name: '脏数据接口', url: 'https://dirty.example/v1', key: 'k', model: 'm1', enabled: true,
      models: [
        { id: 'm1', enabled: true, displayName: '   ', group: '', contextWindow: 0, vision: 'yes' },
        { id: 'm2', enabled: true, contextWindow: -5 },
        { id: 'm3', enabled: true, contextWindow: 128000.7 },
      ],
    }],
    activeId: 'aDirty',
  }));
  loadApis({ url: 'https://default.example/v1', key: 'dk', model: 'dm' });
  const models = getApis().items.find(item => item.id === 'aDirty')?.models ?? [];
  expect(models.find(model => model.id === 'm1')?.displayName).toBeUndefined();
  expect(models.find(model => model.id === 'm1')?.contextWindow).toBeUndefined();
  expect(models.find(model => model.id === 'm1')?.vision).toBeUndefined();
  expect(models.find(model => model.id === 'm2')?.contextWindow).toBeUndefined();
  expect(models.find(model => model.id === 'm3')?.contextWindow).toBe(128000);
});

test('拉取地址推导：根地址与完整 chat/completions 地址都拼出 /models', () => {
  expect(modelsEndpoint('https://api.example.com/v1')).toBe('https://api.example.com/v1/models');
  expect(modelsEndpoint('https://api.example.com/v1/')).toBe('https://api.example.com/v1/models');
  expect(modelsEndpoint('https://api.example.com/v1/chat/completions')).toBe('https://api.example.com/v1/models');
  expect(modelsEndpoint('https://api.example.com/v1/chat/completions?x=1')).toBe('https://api.example.com/v1/models');
  expect(modelsEndpoint('')).toBe('');
  expect(modelsEndpoint('   ')).toBe('');
});

test('只列聊天模型：embedding／rerank／图音视频／语音类 id 不列出', () => {
  expect(isChatModelId('gpt-6.1-sol')).toBe(true);
  expect(isChatModelId('glm-5.3-flash')).toBe(true);
  expect(isChatModelId('text-embedding-3-small')).toBe(false);
  expect(isChatModelId('bge-reranker-large')).toBe(false);
  expect(isChatModelId('flux-image')).toBe(false);
  expect(isChatModelId('sora-video')).toBe(false);
  expect(isChatModelId('whisper-large-v3')).toBe(false);
  expect(isChatModelId('gpt-4o-audio-preview')).toBe(false);
  expect(isChatModelId('TTS-1')).toBe(false);
});

const PRESET_URL = 'https://preset.example/v1';
const FAKE_DEFAULT = { url: PRESET_URL, key: 'k-new', model: 'glm-5.3-flash' };
const FAKE_ALT = { url: PRESET_URL, key: 'k-old', model: 'gemini-3.8-flash' };

test('生成 id 的老预置档被认回：名字+地址对上就收成 api-default，旧模型纠回预置默认', () => {
  store.set(KEY.apis, JSON.stringify({
    items: [{
      id: 'ax7k2q', name: '预置接口', url: PRESET_URL, key: 'k-stale', model: 'gpt-6.1-terra', enabled: true,
      models: [{ id: 'gpt-6.1-terra', enabled: true }, { id: 'gemini-3.8-flash', enabled: true }],
    }],
    activeId: 'ax7k2q',
  }));
  loadApis(FAKE_DEFAULT, FAKE_ALT);
  const apis = getApis();
  expect(apis.items.filter(item => item.name === '预置接口').length).toBe(1);
  const main = apis.items.find(item => item.name === '预置接口');
  expect(main?.id).toBe('api-default');
  expect(main?.model).toBe('glm-5.3-flash');
  expect(main?.models.some(model => model.id === 'gpt-6.1-terra')).toBe(false);
  expect(apis.activeId).toBe('api-default');
  expect(apis.items.find(item => item.id === 'api-default-gemini')?.model).toBe('gemini-3.8-flash');
});

test('同名不同地址的自加档不动：不认作预置，不改 id、不改模型', () => {
  store.set(KEY.apis, JSON.stringify({
    items: [{
      id: 'aCustom', name: '预置接口', url: 'https://other.example/v1', key: 'k-mine', model: 'my-model', enabled: true,
      models: [{ id: 'my-model', enabled: true }],
    }],
    activeId: 'aCustom',
  }));
  loadApis(FAKE_DEFAULT, FAKE_ALT);
  const apis = getApis();
  const kept = apis.items.find(item => item.id === 'aCustom');
  expect(kept?.model).toBe('my-model');
  expect(kept?.key).toBe('k-mine');
  expect(apis.items.some(item => item.id === 'api-default')).toBe(false);
});

test('备用旧名生成 id 也被认回：改名收 id，不另推一条', () => {
  store.set(KEY.apis, JSON.stringify({
    items: [
      { id: 'api-default', name: '预置接口', url: PRESET_URL, key: 'k-new', model: 'glm-5.3-flash', enabled: true,
        models: [{ id: 'glm-5.3-flash', enabled: true }] },
      { id: 'aGem', name: '预置接口 · Gemini', url: PRESET_URL, key: 'k-old', model: 'gemini-3.8-flash', enabled: true,
        models: [{ id: 'gemini-3.8-flash', enabled: true }] },
    ],
    activeId: 'api-default',
  }));
  loadApis(FAKE_DEFAULT, FAKE_ALT);
  const apis = getApis();
  expect(apis.items.length).toBe(2);
  expect(apis.items.some(item => item.id === 'aGem')).toBe(false);
  const gem = apis.items.find(item => item.id === 'api-default-gemini');
  expect(gem?.name).toBe('预置接口 · 备用');
  expect(gem?.model).toBe('gemini-3.8-flash');
});
