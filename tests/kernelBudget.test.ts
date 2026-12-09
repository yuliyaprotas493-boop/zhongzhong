// Stage 1 内核：单圈预算单测（模拟时钟，不碰真时间）
import { expect, test } from 'bun:test';
import { AttemptBudget, BudgetStopError, BUDGET_REASON_TEXT, DEFAULT_BUDGET_CONFIG } from '../src/wanshi/core/kernel/budget';

test('Codex 标准：单圈没有思考超时——只收 reasoning 很久也不停', () => {
  const b = new AttemptBudget();
  expect(b.beginStep(0, 0)).toEqual({ action: 'continue' });
  expect(b.observe({ kind: 'reasoning', chars: 5000 }, 60_000)).toEqual({ action: 'continue' });
  expect(b.observe({ kind: 'reasoning', chars: 5000 }, 89_000)).toEqual({ action: 'continue' });
  expect(b.observe({ kind: 'reasoning', chars: 5000 }, 300_000)).toEqual({ action: 'continue' });
  expect(b.observe({ kind: 'reasoning', chars: 5000 }, 900_000)).toEqual({ action: 'continue' });
  expect('step-timeout' in BUDGET_REASON_TEXT).toBe(false);
});

test('首段正文一到就记产出：很久后仍在流式出正文也不拦', () => {
  const b = new AttemptBudget();
  b.beginStep(0, 0);
  b.observe({ kind: 'reasoning', chars: 100 }, 50_000);
  expect(b.observe({ kind: 'prose', chars: 20 }, 60_000)).toEqual({ action: 'continue' });
  expect(b.observe({ kind: 'prose', chars: 20 }, 300_000)).toEqual({ action: 'continue' });
  expect(b.snapshot.produced).toBe(true);
});

test('工具调用也算产出：先出工具调用再慢慢想', () => {
  const b = new AttemptBudget();
  b.beginStep(0, 0);
  expect(b.observe({ kind: 'tool-call' }, 10_000)).toEqual({ action: 'continue' });
  expect(b.observe({ kind: 'reasoning', chars: 100 }, 200_000)).toEqual({ action: 'continue' });
});

test('工具批不设次数上限并照常记数', () => {
  const b = new AttemptBudget();
  b.beginStep(0, 0);
  expect(b.reserveTools(10, 1000)).toEqual({ action: 'continue' });
  expect(b.reserveTools(11, 1000)).toEqual({ action: 'continue' });
  expect(b.reserveTools(1000, 1000)).toEqual({ action: 'continue' });
  expect(b.snapshot.toolCallsTotal).toBe(1021);
});

test('连续 3 圈无进展熔断，第 3 圈 endStep 即停', () => {
  const b = new AttemptBudget();
  for (let step = 0; step < 2; step++) {
    b.beginStep(step, step * 1000);
    expect(b.endStep('no-progress', step * 1000 + 500)).toEqual({ action: 'continue' });
  }
  b.beginStep(2, 2000);
  expect(b.endStep('no-progress', 2500)).toEqual({ action: 'stop', reason: 'no-progress' });
  // 熔断后下一圈直接拒绝开始
  expect(b.beginStep(3, 3000)).toEqual({ action: 'stop', reason: 'no-progress' });
});

test('有效推进清零计数：无进展、无进展、推进、无进展、无进展，不熔断', () => {
  const b = new AttemptBudget();
  const run = (step: number, result: 'no-progress' | 'progress') => {
    b.beginStep(step, step * 1000);
    return b.endStep(result, step * 1000 + 500);
  };
  expect(run(0, 'no-progress')).toEqual({ action: 'continue' });
  expect(run(1, 'no-progress')).toEqual({ action: 'continue' });
  expect(run(2, 'progress')).toEqual({ action: 'continue' });
  expect(run(3, 'no-progress')).toEqual({ action: 'continue' });
  expect(run(4, 'no-progress')).toEqual({ action: 'continue' });
  expect(b.snapshot.noProgressStreak).toBe(2);
});

test('协议降级不动计数：降级既不清零也不累计', () => {
  const b = new AttemptBudget();
  b.beginStep(0, 0);
  expect(b.endStep('no-progress', 500)).toEqual({ action: 'continue' });
  b.beginStep(1, 1000);
  expect(b.endStep('downgrade', 1500)).toEqual({ action: 'continue' });
  expect(b.snapshot.noProgressStreak).toBe(1);
  b.beginStep(2, 2000);
  expect(b.endStep('no-progress', 2500)).toEqual({ action: 'continue' });
  expect(b.snapshot.noProgressStreak).toBe(2);
});

test('重复查询不算推进：同一工具同参数同结果连来两圈，第二圈记无进展', () => {
  const b = new AttemptBudget();
  b.beginStep(0, 0);
  b.observe({ kind: 'tool-result', name: 'read_story', args: '{}', result: '故事正文' }, 100);
  expect(b.endStep('progress', 200)).toEqual({ action: 'continue' });
  expect(b.snapshot.noProgressStreak).toBe(0);
  b.beginStep(1, 1000);
  b.observe({ kind: 'tool-result', name: 'read_story', args: '{}', result: '故事正文' }, 1100);
  expect(b.endStep('progress', 1200)).toEqual({ action: 'continue' });
  expect(b.snapshot.noProgressStreak).toBe(1); // 重复，算无进展
});

test('换参数或换结果就算推进：同工具不同参数不是重复', () => {
  const b = new AttemptBudget();
  b.beginStep(0, 0);
  b.observe({ kind: 'tool-result', name: 'read_story', args: '{"q":"a"}', result: '甲' }, 100);
  expect(b.endStep('progress', 200)).toEqual({ action: 'continue' });
  b.beginStep(1, 1000);
  b.observe({ kind: 'tool-result', name: 'read_story', args: '{"q":"b"}', result: '乙' }, 1100);
  expect(b.endStep('progress', 1200)).toEqual({ action: 'continue' });
  expect(b.snapshot.noProgressStreak).toBe(0);
});

test('BudgetStopError 带原因', () => {
  const err = new BudgetStopError('no-progress');
  expect(err.name).toBe('BudgetStopError');
  expect(err.reason).toBe('no-progress');
  expect(err instanceof Error).toBe(true);
});

test('默认阈值：工具不限次数、3 圈熔断', () => {
  // P2-1：maxToolCallsPerStep 是死配置，已删——默认里不再有该字段，即工具不限次数。
  expect('maxToolCallsPerStep' in DEFAULT_BUDGET_CONFIG).toBe(false);
  expect(DEFAULT_BUDGET_CONFIG.maxNoProgressSteps).toBe(3);
  expect('stepWallMs' in DEFAULT_BUDGET_CONFIG).toBe(false);
});
