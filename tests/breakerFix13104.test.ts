// v1.3.104：熔断修法 + 校验器按轮次区分（绽 2026-12-05 15:02 令“不管，只要结果”）。
// 熔断根子是 2026-12-05 01:10 排查结论：0 工具、无正文的圈在熔断眼里透明，
// 思考时长/字数根本不进判定，第 9 轮 4 圈流重试一次也没触发熔断。
// 引擎级两项（流重试回退、推理上限）在 tests/kernelEngine.test.ts；
// roundKind 跳过用例在 tests/directorCompliance.test.ts。
import { expect, test } from 'bun:test';
import { APP_VERSION } from '../src/wanshi/text/versionNotes';
import { MAX_REASONING_CHARS_PER_STEP, resolveStepResult } from '../src/wanshi/core/kernel/budget';
import { AttemptLog, summarizeAttempt, type KernelEvent } from '../src/wanshi/core/kernel/events';
import type { EventStore } from '../src/wanshi/core/kernel/adapters/browserEventStore';

test('版本号是 1.3.121（APP_VERSION）', () => {
  expect(APP_VERSION).toBe('1.3.133');
});

test('单圈思考字数上限是 10000（v1.3.118：6000→10000；绽 2026-12-05 定 6000 字以上算异常是针对卡住空转的思考，第 9 轮 12005、第 10 轮 6254；2026-12-05 23:12 武侠新局第 1 章正文轮思考 6014 字是实打实干活——阎家抬棺开场、主债拆分、章末钩子都想明白了，首章要从零立世界，本来就想得多，10000 仍拦得住第 9 轮那种 12005 的空转）', () => {
  expect(MAX_REASONING_CHARS_PER_STEP).toBe(10000);
});

// 1. resolveStepResult 回退判定矩阵：'delivered' / 'progress' 原样过；
// outcome 是 'protocol-downgrade' 排除（接口问题不算模型空想）；其余 0 工具
// 且没写出正文行就记 'no-progress'。
test.each([
  // [result, outcome, toolCalls, hasProseLine, expected]
  ['delivered', 'delivered', 0, false, 'delivered'],
  ['progress', 'tool-results', 0, false, 'progress'],
  ['downgrade', 'protocol-downgrade', 0, false, 'downgrade'],
  ['failed', 'stream-retry', 0, false, 'no-progress'],
  ['failed', 'thrown', 0, false, 'no-progress'],
  ['failed', 'repair-options', 0, false, 'no-progress'],
  ['failed', 'stream-retry', 0, true, 'failed'],
  ['failed', 'stream-retry', 2, false, 'failed'],
  ['failed', 'repair-options', 0, true, 'failed'],
  ['no-progress', 'tool-results', 1, false, 'no-progress'],
] as const)('回退判定：%s / %s / %i 工具 / 正文行 %s → %s', (result, outcome, toolCalls, hasProseLine, expected) => {
  expect(resolveStepResult({ result, outcome, toolCalls, hasProseLine })).toBe(expected);
});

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

test('裁决圈记 step -1，不计入展示的圈数（以前记 step 0，与第 0 圈撞在同一个 Set 项里，本来就没被数进去）', async () => {
  const store = memoryStore();
  const log = new AttemptLog(store, { slotId: 'slot-1', attemptId: 'A1' });
  log.append({ type: 'attempt-start', data: { phase: 'life', isRetry: false, workflow: 'A', model: 'm', thinking: 'low' } });
  log.append({ type: 'step-start', data: { step: -1, phase: 'ruling' } });
  log.append({ type: 'step-end', data: { step: -1, result: 'delivered', toolCalls: 0, proseChars: 0, reasoningChars: 0, ms: 10 } });
  log.append({ type: 'step-start', data: { step: 0, phase: 'request', thinking: 'low' } });
  log.append({ type: 'step-end', data: { step: 0, result: 'delivered', toolCalls: 0, proseChars: 100, reasoningChars: 50, ms: 1200 } });
  log.append({ type: 'attempt-end', data: { reason: 'completed', saved: true, canRetry: false, plan: [] } });
  await log.flush();
  expect(summarizeAttempt(store.all)?.steps).toBe(1);
});

test('没有裁决圈时圈数照常数（step 0、1 → 2 圈）', async () => {
  const store = memoryStore();
  const log = new AttemptLog(store, { slotId: 'slot-1', attemptId: 'A2' });
  log.append({ type: 'attempt-start', data: { phase: 'life', isRetry: false, workflow: 'A', model: 'm', thinking: 'low' } });
  log.append({ type: 'step-start', data: { step: 0, phase: 'request', thinking: 'low' } });
  log.append({ type: 'step-end', data: { step: 0, result: 'progress', toolCalls: 1, proseChars: 0, reasoningChars: 0, ms: 100 } });
  log.append({ type: 'step-start', data: { step: 1, phase: 'request', thinking: 'low' } });
  log.append({ type: 'step-end', data: { step: 1, result: 'delivered', toolCalls: 0, proseChars: 100, reasoningChars: 0, ms: 100 } });
  log.append({ type: 'attempt-end', data: { reason: 'completed', saved: true, canRetry: false, plan: [] } });
  await log.flush();
  expect(summarizeAttempt(store.all)?.steps).toBe(2);
});
