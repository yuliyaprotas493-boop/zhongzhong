import { expect, test } from 'bun:test';
import { activeApi, getApis, loadApis, modelDisplayName, saveApiProfile, store } from '../src/wanshi/core/storage';
import { KEY } from '../src/wanshi/text/storageKeys';

test('切换叙事模型后，活动接口与设置列表读取同一持久化预设', () => {
  const profile = saveApiProfile({
    name: '测试接口', url: 'https://api.example.test', key: 'test-key', model: 'first', model2: 'first', thinking: 'high',
    models: [{ id: 'first', enabled: true }, { id: 'next', enabled: true }, { id: 'disabled', enabled: false }],
  });

  saveApiProfile({ ...profile, model: 'next' }, profile.id);

  expect(activeApi()).toEqual({ ...profile, model: 'next' });
  expect(getApis().items.find(item => item.id === getApis().activeId)).toBe(activeApi());
  // 重载时传入的应是当前状态（构建预设），不是切换前的旧快照：同地址的档会按传入的预设同步。
  loadApis({ ...profile, model: 'next' });
  expect(activeApi()).toEqual({ ...profile, model: 'next' });
  expect(getApis().items.find(item => item.id === profile.id)?.model).toBe('next');
});

test('两路预设换了模型，只刷预置档；同地址的自加档与别的地址不动，gemini 预置档自动补上', () => {
  store.set(KEY.apis, JSON.stringify({
    items: [
      { id: 'api-default', name: '预置接口', url: 'https://ys666.site/v1', key: 'old-key', model: 'gemini-3.8-flash', enabled: true,
        models: [{ id: 'gemini-3.8-flash', enabled: true }, { id: 'gpt-6.1-terra', enabled: true }] },
      { id: 'aCustom', name: '我的接口', url: 'https://ys666.site/v1', key: 'old-key', model: 'gpt-6.1-sol', enabled: true,
        models: [{ id: 'gpt-6.1-terra', enabled: true }, { id: 'gpt-6.1-sol', enabled: true }] },
      { id: 'aOther', name: '别的接口', url: 'https://other.example/v1', key: 'other-key', model: 'other-model', enabled: true,
        models: [{ id: 'other-model', enabled: true }] },
    ],
    activeId: 'aCustom',
  }));
  loadApis(
    { url: 'https://ys666.site/v1', key: 'new-key', model: 'glm-5.3-flash' },
    { url: 'https://ys666.site/v1', key: 'old-key', model: 'gemini-3.8-flash' },
  );
  const active = activeApi();
  expect(active?.id).toBe('aCustom');
  expect(active?.model).toBe('gpt-6.1-sol');
  expect(active?.key).toBe('old-key');
  expect(active?.models.map(m => m.id)).toEqual(['gpt-6.1-terra', 'gpt-6.1-sol']);
  const main = getApis().items.find(item => item.id === 'api-default');
  expect(main?.model).toBe('glm-5.3-flash');
  expect(main?.key).toBe('new-key');
  expect(main?.models.map(m => m.id)).toEqual(['glm-5.3-flash']);
  const gem = getApis().items.find(item => item.id === 'api-default-gemini');
  expect(gem?.name).toBe('预置接口 · 备用');
  expect(gem?.model).toBe('gemini-3.8-flash');
  expect(gem?.key).toBe('old-key');
  expect(gem?.models.map(m => m.id)).toEqual(['gemini-3.8-flash']);
  const other = getApis().items.find(item => item.id === 'aOther');
  expect(other?.model).toBe('other-model');
  expect(other?.key).toBe('other-key');
});

test('两路预置互不刷掉对方：重载后两档与模型列表都不串', () => {
  const glmCfg = { url: 'https://ys666.site/v1', key: 'new-key', model: 'glm-5.3-flash' };
  const gemCfg = { url: 'https://ys666.site/v1', key: 'old-key', model: 'gemini-3.8-flash' };
  store.set(KEY.apis, JSON.stringify({
    items: [
      { id: 'api-default', name: '预置接口', url: 'https://ys666.site/v1', key: 'new-key', model: 'glm-5.3-flash', enabled: true,
        models: [{ id: 'glm-5.3-flash', enabled: true }, { id: 'gemini-3.8-flash', enabled: true }] },
      { id: 'api-default-gemini', name: '预置接口 · Gemini', url: 'https://ys666.site/v1', key: 'old-key', model: 'gemini-3.8-flash', enabled: true,
        models: [{ id: 'gemini-3.8-flash', enabled: true }, { id: 'glm-5.3-flash', enabled: true }] },
    ],
    activeId: 'api-default',
  }));
  loadApis(glmCfg, gemCfg);
  loadApis(glmCfg, gemCfg);
  const items = getApis().items;
  expect(items.find(item => item.id === 'api-default')?.models.map(m => m.id)).toEqual(['glm-5.3-flash']);
  expect(items.find(item => item.id === 'api-default-gemini')?.models.map(m => m.id)).toEqual(['gemini-3.8-flash']);
  expect(items.find(item => item.id === 'api-default')?.key).toBe('new-key');
  expect(items.find(item => item.id === 'api-default-gemini')?.key).toBe('old-key');
  expect(getApis().activeId).toBe('api-default');
});

test('模型显示名：预置的两个模型显示厂商产品名，不认识的 id 显示 id 本身', () => {
  expect(modelDisplayName('glm-5.3-flash')).toBe('GLM 5.3 Flash');
  expect(modelDisplayName('gemini-3.8-flash')).toBe('Gemini 3.8 Flash');
  expect(modelDisplayName('gpt-6.2-sol')).toBe('gpt-6.2-sol');
});

test('旧名「预置接口 · Gemini」的档重载后改名「预置接口 · 备用」，接口名里不再带模型名', () => {
  store.set(KEY.apis, JSON.stringify({
    items: [
      { id: 'api-default', name: '预置接口', url: 'https://ys666.site/v1', key: 'new-key', model: 'glm-5.3-flash', enabled: true,
        models: [{ id: 'glm-5.3-flash', enabled: true }] },
      { id: 'api-default-gemini', name: '预置接口 · Gemini', url: 'https://ys666.site/v1', key: 'old-key', model: 'gemini-3.8-flash', enabled: true,
        models: [{ id: 'gemini-3.8-flash', enabled: true }] },
    ],
    activeId: 'api-default',
  }));
  loadApis(
    { url: 'https://ys666.site/v1', key: 'new-key', model: 'glm-5.3-flash' },
    { url: 'https://ys666.site/v1', key: 'old-key', model: 'gemini-3.8-flash' },
  );
  expect(getApis().items.find(item => item.id === 'api-default-gemini')?.name).toBe('预置接口 · 备用');
  expect(getApis().items.find(item => item.id === 'api-default-gemini')?.model).toBe('gemini-3.8-flash');
  expect(getApis().activeId).toBe('api-default');
});
