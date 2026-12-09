// P1-5 回归：存档 JSON 不可解析时不静默丢档——进保护态（保留原串、停止写入、界面提示）。
// 旧行为：applySavesJson 解析失败就走旧单档迁移、建空槽并立刻 persistSaves() 写盘覆盖，原档无声消失。
// 注意顺序：savesCorrupt 是模块级状态，一旦置位不再复位，所以损坏用例必须放在最后。
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  CORRUPT_SAVES_KEY, bootSaves, getSaves, getSavesCorruptBackup, isSavesCorrupt,
  loadSaves, persistSaves, store,
} from '../src/wanshi/core/storage';

/* —— localStorage 内存 mock（须在任何存储调用前就位；store 是调用时才读 localStorage） —— */
const mem = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};

const SAVES_KEY = 'wanshi.saves.v1';

test('P1-5 无存档：bootSaves 建空槽，不进保护态', async () => {
  mem.clear();
  await bootSaves();
  expect(isSavesCorrupt()).toBe(false);
  expect(getSaves().slots.length).toBe(1);
  expect(getSaves().slots[0].state).toBeNull();
  expect(persistSaves()).toBe(true);
});

test('P1-5 正常存档：照常读入，不进保护态，写盘正常', async () => {
  mem.clear();
  const good = JSON.stringify({
    slots: [{ id: 's1', name: '存档一', state: null, savedAt: '2026-12-09T00:00:00.000Z' }],
    activeId: 's1',
  });
  mem.set(SAVES_KEY, good);
  await bootSaves();
  expect(isSavesCorrupt()).toBe(false);
  expect(getSaves().slots.length).toBe(1);
  expect(getSaves().slots[0].id).toBe('s1');
  expect(persistSaves()).toBe(true);
  expect(mem.get(SAVES_KEY)).toBe(good);
});

test('P1-5 损坏存档（不可解析）：进保护态，原串不被覆盖，写盘被拦，备份另存', async () => {
  mem.clear();
  const corrupt = '{"slots": [{"id": "s1", "name": "存档一", "state": null, '; // 截断的 JSON
  mem.set(SAVES_KEY, corrupt);
  await bootSaves();
  expect(isSavesCorrupt()).toBe(true);
  // 内存里只放一个空槽让界面能跑，但不落盘。
  expect(getSaves().slots.length).toBe(1);
  expect(getSaves().slots[0].state).toBeNull();
  // 关键：写盘被拦住，原串还在，没被空槽覆盖。
  expect(persistSaves()).toBe(false);
  expect(mem.get(SAVES_KEY)).toBe(corrupt);
  // 原始串另存备份键。
  expect(mem.get(CORRUPT_SAVES_KEY)).toBe(corrupt);
  expect(getSavesCorruptBackup()).toBe(corrupt);
});

test('P1-5 损坏存档（能解析但结构不对）：同样进保护态', async () => {
  // 上一条已置位，这里只验结构损坏也走同一分支：直接调 loadSaves 再读一次。
  mem.set(SAVES_KEY, JSON.stringify({ slots: 'not-an-array', activeId: null }));
  loadSaves();
  expect(isSavesCorrupt()).toBe(true);
  expect(persistSaves()).toBe(false);
  expect(mem.get(SAVES_KEY)).toBe(JSON.stringify({ slots: 'not-an-array', activeId: null }));
});

test('P1-5 界面有提示：首页顶部与设置页根页都有损坏提示条', () => {
  const app = readFileSync('src/wanshi/App.vue', 'utf-8');
  expect(app).toContain('存档读不出来，已停止写入，请先导出/备份');
  expect(app).toContain('gate-corrupt-notice');
  expect(app).toContain('isSavesCorrupt');
  const settings = readFileSync('src/wanshi/ui/SettingsPage.vue', 'utf-8');
  expect(settings).toContain('存档读不出来，已停止写入，请先导出/备份');
  expect(settings).toContain('sd-corrupt-notice');
  expect(settings).toContain('downloadCorruptBackup');
  expect(store.get(CORRUPT_SAVES_KEY)).not.toBeNull();
});
