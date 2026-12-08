// 思考强度「应用」按钮（v1.3.84）：芯片只改草稿 form.thinking，不点「保存到该接口」就不落盘，
// 她点了「低」以为生效了就退出来，结果没存上。按钮只把思考强度写盘（拿已存档的原样，
// 只改 thinking，草稿里别的字段不动），不用等整张表单填完就能点。
// 没有组件挂载环境：写盘逻辑走 storage 的 applyThinkingStrength 直接测，
// 模板接线（按钮只在编辑已有叙事接口时显示、点它调 applyThinking、状态显示已应用）
// 照 settingsAudit.test.ts 的先例读 SettingsPage.vue 源码断言。
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { DEFAULT_CFG } from '../src/wanshi/text/defaultCfg';
import { applyThinkingStrength, getApis, loadApis, store } from '../src/wanshi/core/storage';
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

function seedPreset(thinking: string) {
  // 标记已立 = force-low 迁移跑完了，免得载入时把 medium 又改回 low，挡住本轮的断言。
  store.set(KEY.presetThinkingLow, '1');
  store.set(KEY.apis, JSON.stringify({ items: [{
    id: 'api-default', name: '预置接口', url: DEFAULT_CFG.url, key: DEFAULT_CFG.key,
    model: 'glm-5.3-flash', enabled: true, models: [{ id: 'glm-5.3-flash', enabled: true }], thinking,
  }], activeId: 'api-default' }));
  loadApis(DEFAULT_CFG);
}

function storedThinking(id: string): string | undefined {
  const saved = JSON.parse(store.get(KEY.apis) as string) as { items: { id: string; thinking?: string }[] };
  return saved.items.find(item => item.id === id)?.thinking;
}

test('点「应用」：落盘的 thinking 变 low，其余字段原样', () => {
  seedPreset('medium');
  const p = applyThinkingStrength('api-default', 'low');
  expect(p?.thinking).toBe('low');
  expect(storedThinking('api-default')).toBe('low');
  expect(getApis().items.find(item => item.id === 'api-default')?.thinking).toBe('low');
  const saved = JSON.parse(store.get(KEY.apis) as string) as { items: { id: string; name: string; url: string; key: string; model: string }[] };
  const item = saved.items.find(item => item.id === 'api-default');
  expect(item?.name).toBe('预置接口');
  expect(item?.url).toBe(DEFAULT_CFG.url);
  expect(item?.key).toBe(DEFAULT_CFG.key);
  expect(item?.model).toBe('qwen4-35b-a3b');
});

test('点「应用」：改成 medium 也照样写盘', () => {
  seedPreset('low');
  applyThinkingStrength('api-default', 'medium');
  expect(storedThinking('api-default')).toBe('medium');
});

test('不点「应用」只退出来：落盘的 thinking 不变', () => {
  seedPreset('medium');
  expect(storedThinking('api-default')).toBe('medium');
  expect(getApis().items.find(item => item.id === 'api-default')?.thinking).toBe('medium');
});

test('点「应用」：不存在的接口返回 null，不动存档', () => {
  seedPreset('medium');
  expect(applyThinkingStrength('no-such-id', 'low')).toBeNull();
  expect(storedThinking('api-default')).toBe('medium');
});

test('设置页模板：思考强度下面有「应用」按钮，只在编辑已有叙事接口时显示，点它调 applyThinking', async () => {
  const src = await Bun.file(new URL('../src/wanshi/ui/SettingsPage.vue', import.meta.url)).text();
  // 按钮在思考强度芯片组下面（先出现“思考强度”，后出现应用按钮）。
  expect(src.indexOf('思考强度')).toBeGreaterThan(-1);
  expect(src.indexOf('@click="applyThinking"')).toBeGreaterThan(src.indexOf('思考强度'));
  expect(src).toContain('<button v-if="!editingImage && editingApiId" type="button" class="sd-row" @click="applyThinking"><span class="sd-name">应用</span>');
  // applyThinking 只把思考强度写盘：拿已存档的原样调 applyThinkingStrength，不走整表 save；点完状态明着显示已应用。
  expect(src).toContain('const p = applyThinkingStrength(profile.id, form.thinking);');
  expect(src).toContain('思考强度已应用：');
  // 生图接口不显示（editingImage 时直接返回），新增接口（editingApiId 为空）也不显示。
  expect(src).toMatch(/function applyThinking\(\) \{\s+const profile = editingApi\.value;\s+if \(!profile \|\| editingImage\.value\) return;/);
});
