// v1.3.95 第 13 项：崩溃尾修复（DSH session/repair.ts 的移植）。
// 验收：未闭合 turn 补合成结果（TOOL_NOT_STARTED / TOOL_OUTCOME_UNKNOWN）+
// step/turn 结束；重读自愈不卡死；补合成不重复结算（synthetic 不计调用数、
// 修复幂等）；已闭合的日志不动；挂起中的轮跳过修复。
import { expect, test } from 'bun:test';
import {
  openAttemptClosers, repairKernelEvents, ToolCallRecovery,
  TOOL_NOT_STARTED, TOOL_OUTCOME_UNKNOWN,
  RECOVERY_GUIDANCE_NOT_STARTED, RECOVERY_GUIDANCE_STARTED,
} from '../src/wanshi/core/kernel/crashTailRepair';
import { summarizeAttempt, type KernelEvent } from '../src/wanshi/core/kernel/events';
import { createBrowserEventStore, type StorageLike } from '../src/wanshi/core/kernel/adapters/browserEventStore';
import { KERNEL_LOG_KEY } from '../src/wanshi/text/storageKeys';
import { saveSuspendedTurn, buildSuspendedTurn } from '../src/wanshi/core/kernel/turnSuspension';

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: string) => { map.set(String(k), String(v)); },
    removeItem: (k: string) => { map.delete(String(k)); },
  };
}

let seq = 0;
function ev(attemptId: string, type: KernelEvent['type'], data: Record<string, unknown>, at = 1000): KernelEvent {
  return { slotId: 's1', attemptId, seq: seq++, at, type, data };
}

test('已开始、无结果的调用补 TOOL_OUTCOME_UNKNOWN，未开始的补 TOOL_NOT_STARTED', () => {
  seq = 0;
  const events = [
    ev('a1', 'attempt-start', { phase: 'life' }),
    ev('a1', 'step-start', { step: 0 }),
    ev('a1', 'tool-call', { step: 0, name: 'read_story', callId: 'c1', phase: 'requested' }),
    ev('a1', 'tool-call', { step: 0, name: 'read_story', callId: 'c1', phase: 'started' }),
    ev('a1', 'tool-call', { step: 0, name: 'tj_upsert_entry', callId: 'c2', phase: 'requested' }),
  ];
  const closers = openAttemptClosers(events);
  const results = closers.filter(e => e.type === 'tool-result');
  expect(results.length).toBe(2);
  expect((results[0]?.data as { error?: { code?: string } }).error?.code).toBe(TOOL_OUTCOME_UNKNOWN);
  expect((results[1]?.data as { error?: { code?: string } }).error?.code).toBe(TOOL_NOT_STARTED);
  expect((results[0]?.data as { guidance?: string }).guidance).toBe(RECOVERY_GUIDANCE_STARTED);
  expect((results[1]?.data as { guidance?: string }).guidance).toBe(RECOVERY_GUIDANCE_NOT_STARTED);
  // 顺序：合成结果在前，step-end 居中，attempt-end 收尾；seq 续接、时间复用最后一条。
  expect(closers.map(e => e.type)).toEqual(['tool-result', 'tool-result', 'step-end', 'attempt-end']);
  expect(closers.map(e => e.seq)).toEqual([5, 6, 7, 8]);
  expect(closers.every(e => e.at === 1000)).toBe(true);
  expect((closers[3]?.data as { reason?: string }).reason).toBe('interrupted');
  expect((closers[3]?.data as { saved?: boolean }).saved).toBe(false);
  expect(closers.every(e => (e.data as { synthetic?: boolean }).synthetic === true)).toBe(true);
});

test('已有结果的调用不补；已闭合的日志返回空', () => {
  seq = 0;
  const events = [
    ev('a1', 'attempt-start', { phase: 'life' }),
    ev('a1', 'step-start', { step: 0 }),
    ev('a1', 'tool-call', { step: 0, name: 'read_story', callId: 'c1', phase: 'requested' }),
    ev('a1', 'tool-call', { step: 0, name: 'read_story', callId: 'c1', phase: 'started' }),
    ev('a1', 'tool-result', { step: 0, name: 'read_story', callId: 'c1', denied: false, invalidOutput: false, ms: 5 }),
    ev('a1', 'step-end', { step: 0, result: 'delivered', toolCalls: 1, proseChars: 10, reasoningChars: 0, ms: 5 }),
    ev('a1', 'attempt-end', { reason: 'completed', saved: true, canRetry: false, plan: [] }),
  ];
  expect(openAttemptClosers(events)).toEqual([]);
  expect(openAttemptClosers([])).toEqual([]);
});

test('ToolCallRecovery：step-end/attempt-end 清掉待定调用；results 不改跟踪状态', () => {
  seq = 0;
  const recovery = new ToolCallRecovery();
  recovery.observe(ev('a1', 'attempt-start', { phase: 'life' }));
  recovery.observe(ev('a1', 'tool-call', { step: 0, name: 'read_story', callId: 'c1', phase: 'requested' }));
  expect(recovery.pendingCount).toBe(1);
  expect(recovery.results().length).toBe(1);
  expect(recovery.pendingCount).toBe(1); // 再算一次还是 1 条，不改状态
  recovery.observe(ev('a1', 'step-end', { step: 0, result: 'failed', toolCalls: 0, proseChars: 0, reasoningChars: 0, ms: 0 }));
  expect(recovery.pendingCount).toBe(0);
  expect(recovery.results()).toEqual([]);
});

test('repairKernelEvents：多尝试各补各的；跑两次幂等，不重复补', () => {
  seq = 0;
  const events = [
    ev('a1', 'attempt-start', { phase: 'life' }),
    ev('a1', 'step-start', { step: 0 }),
    ev('a1', 'tool-call', { step: 0, name: 'read_story', callId: 'c1', phase: 'started' }),
    ev('a2', 'attempt-start', { phase: 'life' }),
    ev('a2', 'attempt-end', { reason: 'completed', saved: true, canRetry: false, plan: [] }),
  ];
  const once = repairKernelEvents(events);
  expect(once.filter(e => e.attemptId === 'a1' && e.type === 'attempt-end').length).toBe(1);
  expect(once.filter(e => e.attemptId === 'a2').length).toBe(2); // 已闭合的不动
  const twice = repairKernelEvents(once);
  expect(twice.length).toBe(once.length);
});

test('补合成不重复结算：合成 tool-result 不计调用数，step-end 工具数为合成数', () => {
  seq = 0;
  const events = [
    ev('a1', 'attempt-start', { phase: 'life' }),
    ev('a1', 'step-start', { step: 0 }),
    ev('a1', 'tool-call', { step: 0, name: 'read_story', callId: 'c1', phase: 'started' }),
  ];
  const repaired = repairKernelEvents(events);
  const summary = summarizeAttempt(repaired.filter(e => e.attemptId === 'a1'));
  expect(summary?.toolCalls).toBe(0); // 合成的不算一次真实执行
  expect(summary?.status).toBe('interrupted');
  const stepEnd = repaired.find(e => e.type === 'step-end');
  expect((stepEnd?.data as { toolCalls?: number }).toolCalls).toBe(1);
  expect((stepEnd?.data as { result?: string }).result).toBe('interrupted');
});

test('重读自愈：带未闭合尝试的落盘日志，重建 store 时自动补收尾并落盘', async () => {
  const storage = memoryStorage();
  const seed = {
    version: 1,
    currentAttemptId: 'a9',
    events: [
      { slotId: 's1', attemptId: 'a9', seq: 1, at: 1000, type: 'attempt-start', data: { phase: 'life' } },
      { slotId: 's1', attemptId: 'a9', seq: 2, at: 1000, type: 'step-start', data: { step: 0 } },
      { slotId: 's1', attemptId: 'a9', seq: 3, at: 1000, type: 'tool-call', data: { step: 0, name: 'read_story', callId: 'c1', phase: 'started' } },
    ],
  };
  storage.setItem(KERNEL_LOG_KEY, JSON.stringify(seed));
  const store = createBrowserEventStore(storage);
  const all = await store.readAll();
  expect(all.filter(e => e.attemptId === 'a9').map(e => e.type)).toEqual(
    ['attempt-start', 'step-start', 'tool-call', 'tool-result', 'step-end', 'attempt-end'],
  );
  // 已落盘：再建一个 store 重读，不再多补。
  const reloaded = createBrowserEventStore(storage);
  expect((await reloaded.readAll()).length).toBe(all.length);
  expect(store.currentAttemptId()).toBe(null);
});

test('挂起中的轮跳过修复：有挂起记录时不给它补 attempt-end', async () => {
  const storage = memoryStorage();
  saveSuspendedTurn(buildSuspendedTurn({
    turnId: 'a9', slotId: 's1', reason: 'pagehide', inputText: '往灯城去',
  }), storage);
  const seed = {
    version: 1,
    currentAttemptId: 'a9',
    events: [
      { slotId: 's1', attemptId: 'a9', seq: 1, at: 1000, type: 'attempt-start', data: { phase: 'life' } },
      { slotId: 's1', attemptId: 'a9', seq: 2, at: 1000, type: 'step-start', data: { step: 0 } },
    ],
  };
  storage.setItem(KERNEL_LOG_KEY, JSON.stringify(seed));
  const store = createBrowserEventStore(storage);
  const all = await store.readAll();
  expect(all.filter(e => e.attemptId === 'a9').map(e => e.type)).toEqual(['attempt-start', 'step-start']);
});

test('forked 成因：attempt-end reason 是 forked，错误码与 interrupted 共用', () => {
  seq = 0;
  const events = [
    ev('a1', 'attempt-start', { phase: 'life' }),
    ev('a1', 'tool-call', { step: 0, name: 'read_story', callId: 'c1', phase: 'started' }),
  ];
  const closers = openAttemptClosers(events, { kind: 'forked' });
  expect((closers.at(-1)?.data as { reason?: string }).reason).toBe('forked');
  expect((closers[0]?.data as { error?: { code?: string } }).error?.code).toBe(TOOL_OUTCOME_UNKNOWN);
});
