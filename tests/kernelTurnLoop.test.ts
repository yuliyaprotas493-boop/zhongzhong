// 批 D（v1.3.60）：TurnLoop 的 DSH 硬规则（照 dsh-harness-kernel-notes.md 的 B12 抄）。
// pre-step 拒绝 → blocked；首步 enter 被改写为空 → completed 且不调模型；
// max-tokens 粘性；状态只有 idle | running（与 NextStep 的 request/complete 对齐）。
import { expect, test } from 'bun:test';
import { TurnLoop } from '../src/wanshi/core/kernel/loop';
import { newGameState } from '../src/wanshi/types';
import type { InboxInput } from '../src/wanshi/core/kernel/inbox';

function input(id: string, text: string): InboxInput {
  return { id, state: newGameState(), text, opts: {} };
}

test('loop pre-step 拒绝 → turn 以 blocked 结束（state complete，status idle，先结束的说了算）', () => {
  const loop = new TurnLoop();
  expect(loop.status).toBe('running');
  const next = loop.decidePreStep({ kind: 'reject', reason: 'interface-disabled' });
  expect(next).toBe('complete');
  expect(loop.state).toBe('complete');
  expect(loop.turnEndKind).toBe('blocked');
  expect(loop.status).toBe('idle');
  // 已经结束的 turn 再调 finish 不会翻回去。
  expect(loop.finish('delivered')).toBe('complete');
  expect(loop.turnEndKind).toBe('blocked');
});

test('loop 首步 enter 被改写为空 → turn 以 completed 结束，不调模型', () => {
  const loop = new TurnLoop();
  const next = loop.decidePreStep({ kind: 'enter', messages: [] });
  expect(next).toBe('complete');
  expect(loop.turnEndKind).toBe('completed');
  expect(loop.status).toBe('idle');
});

test('loop 首步 enter 非空时继续；非首步的空 enter 不触发 completed', () => {
  const loop = new TurnLoop();
  expect(loop.decidePreStep({ kind: 'enter', messages: [input('t1', '玩家输入')] })).toBe('request');
  expect(loop.state).toBe('request');
  expect(loop.turnEndKind).toBeNull();
  loop.finish('tool-results');
  expect(loop.round).toBe(1);
  // 第 1 圈的空 enter 不算首步改写为空，继续。
  expect(loop.decidePreStep({ kind: 'enter', messages: [] })).toBe('request');
});

test('loop max-tokens 粘性：撞过上限的轮次，后续正常完成也不许降级为 completed', () => {
  const loop = new TurnLoop();
  loop.noteMaxTokens();
  expect(loop.hitMaxTokens).toBe(true);
  loop.finish('tool-results');
  expect(loop.finish('delivered')).toBe('complete');
  expect(loop.turnEndKind).toBe('max-tokens');
});

test('loop 没撞过上限时 delivered 就是 completed；v1.3.70 起无圈数上限，20 圈后仍能继续', () => {
  const loop = new TurnLoop();
  expect(loop.finish('delivered')).toBe('complete');
  expect(loop.turnEndKind).toBe('completed');
  expect(loop.status).toBe('idle');
  const loop2 = new TurnLoop();
  for (let i = 0; i < 20; i++) {
    expect(loop2.finish('tool-results')).toBe('request');
    expect(loop2.state).toBe('request');
  }
  expect(loop2.round).toBe(20);
  expect(loop2.turnEndKind).toBeNull();
  expect(loop2.status).toBe('running');
  expect(loop2.finish('delivered')).toBe('complete');
  expect(loop2.turnEndKind).toBe('completed');
});
