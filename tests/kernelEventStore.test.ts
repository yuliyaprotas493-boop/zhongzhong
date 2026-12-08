// Stage 1 内核：浏览器事件日志适配器单测（内存 Storage，不碰真 localStorage）
import { expect, test } from 'bun:test';
import { createBrowserEventStore, type StorageLike } from '../src/wanshi/core/kernel/adapters/browserEventStore';
import { KERNEL_LOG_KEY } from '../src/wanshi/text/storageKeys';
import type { KernelEvent } from '../src/wanshi/core/kernel/events';

function memStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
  };
}

function ev(attemptId: string, seq: number, type: KernelEvent['type'], slotId = 'slot-1', at?: number): KernelEvent {
  const base = attemptId === 'A1' ? 1000 : attemptId === 'A2' ? 2000 : 3000;
  return { slotId, attemptId, seq, at: at ?? base + seq, type, data: {} };
}

test('append/read：同一尝试的事件按 seq 读回，与游戏存档键分开', async () => {
  const storage = memStorage();
  const store = createBrowserEventStore(storage);
  await store.append(ev('A1', 1, 'attempt-start'));
  await store.append(ev('A1', 2, 'step-start'));
  await store.append(ev('A2', 1, 'attempt-start', 'slot-2'));
  const read = await store.read('slot-1', 'A1');
  expect(read.map(e => e.seq)).toEqual([1, 2]);
  expect(storage.map.has(KERNEL_LOG_KEY)).toBe(true);
  expect(KERNEL_LOG_KEY).toBe('wanshi.kernel-log.v1');
  expect(KERNEL_LOG_KEY).not.toBe('wanshi.saves.v1');
});

test('listRecent：完成/中断/进行中分得清，中断的带最后清单项', async () => {
  const storage = memStorage();
  const store = createBrowserEventStore(storage);
  // A1 完成且保存
  await store.append(ev('A1', 1, 'attempt-start'));
  await store.append({ ...ev('A1', 2, 'attempt-end'), data: { reason: 'completed', saved: true, canRetry: false, plan: [] } });
  // A2 只有开始（中断）
  await store.append(ev('A2', 1, 'attempt-start'));
  await store.append({ ...ev('A2', 2, 'plan-change'), data: { items: [{ id: 'prose', label: '生成正文', status: 'in_progress' }] } });
  const recent = await store.listRecent(10);
  expect(recent.length).toBe(2);
  expect(recent[0].attemptId).toBe('A2'); // 最新的在前
  expect(recent[0].status).toBe('interrupted');
  expect(recent[0].lastPlanLabel).toBe('生成正文');
  expect(recent[1].attemptId).toBe('A1');
  expect(recent[1].status).toBe('completed');
  expect(recent[1].saved).toBe(true);
});

test('markCurrent：正在跑的尝试显示 running，刷新后（重建 store）变 interrupted', async () => {
  const storage = memStorage();
  const store = createBrowserEventStore(storage);
  store.markCurrent?.('A9');
  await store.append(ev('A9', 1, 'attempt-start'));
  const live = await store.listRecent(10);
  expect(live[0].status).toBe('running');
  // 模拟刷新：重建 store（localStorage 里还留着 current 标记，但没有 end 事件）
  const reloaded = createBrowserEventStore(storage);
  const after = await reloaded.listRecent(10);
  expect(after[0].status).toBe('interrupted');
});

test('写满 localStorage：append 不抛，health 记 error，游戏不受影响', async () => {
  const failing: StorageLike = {
    getItem: () => null,
    setItem: () => { throw new Error('QuotaExceededError'); },
    removeItem: () => {},
  };
  const store = createBrowserEventStore(failing);
  await store.append(ev('A1', 1, 'attempt-start')); // 不抛
  expect(store.health().ok).toBe(false);
  expect(store.health().error).toContain('QuotaExceededError');
  // 内存里仍可读（本会话内诊断不丢）
  expect((await store.read('slot-1', 'A1')).length).toBe(1);
});

test('坏盘：localStorage 里是非法 JSON，从空开始并记 error', async () => {
  const storage = memStorage();
  storage.map.set(KERNEL_LOG_KEY, '{not json');
  const store = createBrowserEventStore(storage);
  expect(store.health().ok).toBe(false);
  expect((await store.listRecent(10)).length).toBe(0);
  await store.append(ev('A1', 1, 'attempt-start'));
  expect((await store.read('slot-1', 'A1')).length).toBe(1);
});
