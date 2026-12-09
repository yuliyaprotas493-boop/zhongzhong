// P1-1 回归：挂起轮自动恢复必须在异步 boot 完成后按“当前槽有挂起记录”判定。
// 旧接线在 onMounted 里同步读 state.messages，bootSaves 还没回来，恒为 0，恢复永不触发。
// 这里既测判定函数（同槽才恢复、只调一次），也读 App.vue 源码锁定调用位置（boot 内、rebuildFeed 之后）。
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  SUSPENDED_TURN_VERSION,
  resumeSuspendedTurnForSlot,
  type SuspendedTurn,
} from '../src/wanshi/core/kernel/turnSuspension';

function record(slotId: string): SuspendedTurn {
  return {
    version: SUSPENDED_TURN_VERSION,
    turnId: 'turn-1',
    slotId,
    savedAt: '2026-12-09T00:00:00.000Z',
    reason: 'pagehide',
    inputText: '继续',
    sampledProse: '',
    executedCallIds: [],
    unclaimedInputs: [],
    step: 2,
  };
}

test('P1-1 同槽挂起记录：恢复恰好调用一次，带同一 state 与槽 id', () => {
  const calls: Array<{ state: unknown; slotId: string }> = [];
  const engine = { resumeSuspendedTurn: (state: unknown, slotId: string) => { calls.push({ state, slotId }); } };
  const state = { messages: [] };
  expect(resumeSuspendedTurnForSlot(engine, state, 'slot-a', record('slot-a'))).toBe(true);
  expect(calls).toEqual([{ state, slotId: 'slot-a' }]);
});

test('P1-1 槽不一致 / 没有记录 / 没有当前槽：一次都不恢复', () => {
  let count = 0;
  const engine = { resumeSuspendedTurn: () => { count++; } };
  const state = { messages: [] };
  expect(resumeSuspendedTurnForSlot(engine, state, 'slot-b', record('slot-a'))).toBe(false);
  expect(resumeSuspendedTurnForSlot(engine, state, 'slot-a', null)).toBe(false);
  expect(resumeSuspendedTurnForSlot(engine, state, undefined, record('slot-a'))).toBe(false);
  expect(count).toBe(0);
});

test('P1-1 接线位置：恢复在 boot 内、await bootSaves 与 rebuildFeed 之后，onMounted 不再同步判定', () => {
  const app = readFileSync(new URL('../src/wanshi/App.vue', import.meta.url), 'utf8');
  const bootStart = app.indexOf('async function boot()');
  expect(bootStart).toBeGreaterThan(-1);
  const bootEnd = app.indexOf('\n}\n', bootStart);
  const boot = app.slice(bootStart, bootEnd);
  const awaitAt = boot.indexOf('await bootSaves()');
  const rebuildAt = boot.indexOf('rebuildFeed()');
  const resumeAt = boot.indexOf('resumeSuspendedTurnForSlot(');
  expect(awaitAt).toBeGreaterThan(-1);
  expect(rebuildAt).toBeGreaterThan(awaitAt);
  expect(resumeAt).toBeGreaterThan(rebuildAt);
  // 启动同步路径里不许再出现恢复调用（旧缺陷位置）
  const mountedStart = app.indexOf('onMounted(() => {');
  const mounted = app.slice(mountedStart, app.indexOf('\n});', mountedStart));
  expect(mounted.includes('resumeSuspendedTurn')).toBe(false);
});
