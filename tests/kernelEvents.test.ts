// Stage 1 内核：事件日志单测（内存 EventStore，不碰 localStorage）
import { expect, test } from 'bun:test';
import { AttemptLog, describeAttemptEnd, logicalIdKey, summarizeAttempt, type KernelEvent } from '../src/wanshi/core/kernel/events';
import type { EventStore } from '../src/wanshi/core/kernel/adapters/browserEventStore';
import { planItem } from '../src/wanshi/core/kernel/plan';

function memoryStore(): EventStore & { all: KernelEvent[] } {
  const all: KernelEvent[] = [];
  let current: string | null = null;
  return {
    all,
    async append(event: KernelEvent) { all.push(event); },
    async read(slotId: string, attemptId: string) {
      return all.filter(e => e.slotId === slotId && e.attemptId === attemptId);
    },
    async listRecent() { return []; },
    markCurrent(id: string) { current = id; },
    clearCurrent(id: string) { if (current === id) current = null; },
    health: () => ({ ok: true, pruned: false }),
  };
}

test('序号自动递增，尝试开始与结束能配对', async () => {
  const store = memoryStore();
  const log = new AttemptLog(store, { slotId: 'slot-1', attemptId: 'A1' });
  log.append({ type: 'attempt-start', data: { phase: 'life', isRetry: false, workflow: 'A', model: 'm', thinking: 'low' } });
  log.append({ type: 'step-start', data: { step: 0, phase: 'request', thinking: 'low' } });
  log.append({ type: 'step-end', data: { step: 0, result: 'delivered', toolCalls: 0, proseChars: 100, reasoningChars: 50, ms: 1200 } });
  log.append({ type: 'attempt-end', data: { reason: 'completed', saved: true, canRetry: false, plan: [] } });
  await log.flush();
  expect(store.all.map(e => e.seq)).toEqual([1, 2, 3, 4]);
  expect(store.all.map(e => e.type)).toEqual(['attempt-start', 'step-start', 'step-end', 'attempt-end']);
  expect(store.all[0].slotId).toBe('slot-1');
  expect(store.all[0].attemptId).toBe('A1');
  const summary = summarizeAttempt(store.all);
  expect(summary?.status).toBe('completed');
  expect(summary?.steps).toBe(1);
  expect(summary?.saved).toBe(true);
});

test('只有开始记录的尝试：摘要是 interrupted 态（上次中断，结果未知）', async () => {
  const store = memoryStore();
  const log = new AttemptLog(store, { slotId: 'slot-1', attemptId: 'A2' });
  log.append({ type: 'attempt-start', data: { phase: 'character', isRetry: false, workflow: 'A', model: 'm', thinking: 'medium' } });
  log.append({ type: 'step-start', data: { step: 0, phase: 'request' } });
  await log.flush();
  const summary = summarizeAttempt(store.all);
  expect(summary?.status).toBe('running'); // 无结束事件：原始摘要是 running，转成“中断”由 listRecent 按当前标记定
  expect(summary?.endedAt).toBeNull();
  expect(summary?.endReason).toBeNull();
  expect(describeAttemptEnd('budget-no-progress')).toBe('连续多圈没有推进');
  expect(describeAttemptEnd('completed')).toBe('已完成');
});

test('中断时最后停在的清单项能从 plan-change 里取回', async () => {
  const store = memoryStore();
  const log = new AttemptLog(store, { slotId: 'slot-1', attemptId: 'A3' });
  log.append({ type: 'attempt-start', data: { phase: 'character', isRetry: false, workflow: 'A', model: 'm', thinking: 'low' } });
  log.append({ type: 'plan-change', data: { items: [planItem('creation-check', 'complete'), planItem('creation-form', 'in_progress'), planItem('save')] } });
  await log.flush();
  const summary = summarizeAttempt(store.all);
  expect(summary?.lastPlanLabel).toBe('生成创角表单');
  expect(summary?.status).toBe('running'); // 无结束事件：原始摘要是 running，转成“中断”由 listRecent 按当前标记定
});

test('写入失败只记 error，不抛、不影响调用方', async () => {
  const failing: EventStore = {
    async append() { throw new Error('QuotaExceededError'); },
    async read() { return []; },
    async listRecent() { return []; },
    health: () => ({ ok: false, error: 'QuotaExceededError', pruned: false }),
  };
  const log = new AttemptLog(failing, { slotId: 'slot-1', attemptId: 'A4' });
  log.append({ type: 'attempt-start', data: { phase: 'life', isRetry: false, workflow: 'A', model: 'm', thinking: 'low' } });
  await log.flush();
  expect(log.error).toBe('QuotaExceededError');
});

test('logicalId：同一 symbol 映射稳定，不同 symbol 映射不同', () => {
  const s1 = Symbol();
  const s2 = Symbol();
  expect(logicalIdKey(s1)).toBe(logicalIdKey(s1));
  expect(logicalIdKey(s1)).not.toBe(logicalIdKey(s2));
  expect(logicalIdKey(undefined)).toBeUndefined();
});

test('describeAttemptEnd：各原因都有短句', () => {
  expect(describeAttemptEnd('budget-no-progress')).toBe('连续多圈没有推进');
  expect(describeAttemptEnd('budget-tool-limit')).toBe('本圈工具调用过多');
  expect(describeAttemptEnd('timeout-120')).toBe('接口 120 秒无回应');
  expect(describeAttemptEnd('timeout-total')).toBe('超过 6 分钟');
  expect(describeAttemptEnd('cancelled')).toBe('已停止');
  expect(describeAttemptEnd('invalid-choice')).toBe('所选行动已失效');
  expect(describeAttemptEnd('no-api')).toBe('未配置接口');
  expect(describeAttemptEnd('weird-code')).toBe('未完成');
});
