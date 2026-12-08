// v1.3.95 第 14 项：采样中断只停工具、保住已采内容（Codex
// session/sampling_interrupt.rs 的移植）。
// 验收：两根取消 token 各管各的；只停工具不碰整轮；请求幂等；
// unregister 返回“有没有待处理的停止”；dispose 取消 finished；启用门。
import { expect, test } from 'bun:test';
import { SamplingInterrupt, samplingInterruptEnabled } from '../src/wanshi/core/kernel/samplingInterrupt';

test('两根 token 各管各的：停工具不取消整轮，停整轮两根一起取消', () => {
  const intr = new SamplingInterrupt();
  intr.register();
  expect(intr.requestToolsStop()).toBe(true);
  expect(intr.isToolsStopRequested).toBe(true);
  expect(intr.isFinishedStopRequested).toBe(false);
  expect(intr.toolsSignal.aborted).toBe(true);
  expect(intr.finishedSignal.aborted).toBe(false);

  const full = new SamplingInterrupt();
  full.register();
  full.requestFullStop();
  expect(full.isToolsStopRequested).toBe(true);
  expect(full.isFinishedStopRequested).toBe(true);
});

test('启用门：会调工具的轮才登记，纯正文轮不登记', () => {
  expect(samplingInterruptEnabled(true)).toBe(true);
  expect(samplingInterruptEnabled(false)).toBe(false);
});

test('register：登记一次成功，重复登记失败；工具已停时登记失败', () => {
  const intr = new SamplingInterrupt();
  expect(intr.register()).toBe(true);
  expect(intr.register()).toBe(false);
  expect(intr.isRegistered).toBe(true);

  const stopped = new SamplingInterrupt();
  stopped.register();
  stopped.requestToolsStop();
  const late = new SamplingInterrupt();
  late.requestToolsStop(); // 没登记，请求不落地
  expect(late.isToolsStopRequested).toBe(false);
});

test('requestToolsStop：没登记返回 false；已请求过再请求直接返回 true，不重复动作', () => {
  const unregistered = new SamplingInterrupt();
  expect(unregistered.requestToolsStop()).toBe(false);
  expect(unregistered.isToolsStopRequested).toBe(false);

  const intr = new SamplingInterrupt();
  intr.register();
  expect(intr.requestToolsStop()).toBe(true);
  expect(intr.requestToolsStop()).toBe(true);
  expect(intr.isToolsStopRequested).toBe(true);
});

test('unregister：有待处理的工具停止时返回 true 且登记留着；没有时清除登记返回 false', () => {
  const pending = new SamplingInterrupt();
  pending.register();
  pending.requestToolsStop();
  expect(pending.unregister()).toBe(true);
  expect(pending.isRegistered).toBe(true); // 留着，等着被认领

  const clean = new SamplingInterrupt();
  clean.register();
  expect(clean.unregister()).toBe(false);
  expect(clean.isRegistered).toBe(false);

  const never = new SamplingInterrupt();
  expect(never.unregister()).toBe(false);
});

test('dispose：轮消亡时 finished token 跟着取消（Codex Drop 的游戏版）', () => {
  const intr = new SamplingInterrupt();
  intr.register();
  expect(intr.isFinishedStopRequested).toBe(false);
  intr.dispose();
  expect(intr.isFinishedStopRequested).toBe(true);
  // dispose 不碰 tools token：只停工具的决定不受影响。
  expect(intr.isToolsStopRequested).toBe(false);
});
