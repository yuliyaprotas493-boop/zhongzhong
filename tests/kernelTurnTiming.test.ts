// v1.3.94 第 9 项：轮计时画像（Codex turn_timing.rs 的移植）。
// 验收：各阶段分段记（采样前/采样/压缩/工具阻塞/采样间空闲/采样后空闲）、
// 首 token 与首条正文各记一次、关键路径标出（最耗时的那段）、
// 采样请求数与重试数、complete 幂等、守卫 end 幂等、没开始时是空操作。
import { expect, test } from 'bun:test';
import { TurnTiming, TURN_PROFILE_PHASE_LABELS } from '../src/wanshi/core/kernel/turnTiming';

test('分段计时：采样前/采样/工具阻塞/采样后空闲各记各的段，总数对得上', () => {
  const timing = new TurnTiming();
  timing.markTurnStarted(0);
  const sampling = timing.beginSampling(100);
  expect(sampling.active).toBe(true);
  sampling.end(300);
  const tools = timing.beginToolBlocking(300);
  tools.end(500);
  const profile = timing.complete(600);
  expect(profile.beforeFirstSamplingMs).toBe(100);
  expect(profile.samplingMs).toBe(200);
  expect(profile.compactionMs).toBe(0);
  expect(profile.toolBlockingMs).toBe(200);
  expect(profile.afterLastSamplingMs).toBe(100);
  expect(profile.totalMs).toBe(600);
  expect(profile.samplingRequestCount).toBe(1);
});

test('采样间空闲：两次采样之间的空闲进 between，最后一采之后的空闲进 after', () => {
  const timing = new TurnTiming();
  timing.markTurnStarted(0);
  timing.beginSampling(0).end(100);
  // 100→150 空闲：下一轮采样开始时转进采样间空闲。
  const second = timing.beginSampling(150);
  expect(second.active).toBe(true);
  second.end(250);
  const profile = timing.complete(300);
  expect(profile.samplingMs).toBe(200);
  expect(profile.betweenSamplingOverheadMs).toBe(50);
  expect(profile.afterLastSamplingMs).toBe(50);
  expect(profile.samplingRequestCount).toBe(2);
});

test('压缩段：首轮采样前的压缩进压缩段，不算采样前', () => {
  const timing = new TurnTiming();
  timing.markTurnStarted(0);
  const compaction = timing.beginCompaction(10);
  compaction.end(60);
  const profile = timing.complete(60);
  expect(profile.beforeFirstSamplingMs).toBe(10);
  expect(profile.compactionMs).toBe(50);
  expect(profile.criticalPath).toEqual({ phase: 'compaction', ms: 50 });
});

test('首 token 与首条正文各记一次：第二次调返回 null，不覆盖', () => {
  const timing = new TurnTiming();
  timing.markTurnStarted(1000);
  expect(timing.recordFirstToken(1120)).toBe(120);
  expect(timing.recordFirstToken(1200)).toBeNull();
  expect(timing.recordFirstMessage(1150)).toBe(150);
  expect(timing.recordFirstMessage(1300)).toBeNull();
  const profile = timing.complete(2000);
  expect(profile.ttftMs).toBe(120);
  expect(profile.ttfmMs).toBe(150);
});

test('没出过 token/正文时 TTFT/TTFM 是 null', () => {
  const timing = new TurnTiming();
  timing.markTurnStarted(0);
  timing.beginSampling(0).end(50);
  const profile = timing.complete(50);
  expect(profile.ttftMs).toBeNull();
  expect(profile.ttfmMs).toBeNull();
});

test('关键路径是最耗时的那段；并列取轮内先到的那段', () => {
  const timing = new TurnTiming();
  timing.markTurnStarted(0);
  timing.beginSampling(0).end(200);
  timing.beginToolBlocking(200).end(400);
  const profile = timing.complete(400);
  // 采样与工具阻塞并列 200ms，先到的采样是关键路径。
  expect(profile.criticalPath).toEqual({ phase: 'sampling', ms: 200 });
  expect(TURN_PROFILE_PHASE_LABELS[profile.criticalPath!.phase]).toBe('采样');
});

test('采样请求数与重试数：每次 begin 记一次请求，重试另计', () => {
  const timing = new TurnTiming();
  timing.markTurnStarted(0);
  timing.beginSampling(0).end(10);
  timing.beginSampling(10).end(20);
  timing.recordSamplingRetry();
  timing.recordSamplingRetries(2);
  const profile = timing.complete(20);
  expect(profile.samplingRequestCount).toBe(2);
  expect(profile.samplingRetryCount).toBe(3);
});

test('complete 幂等：第二次调返回同一份画像，不改时间窗', () => {
  const timing = new TurnTiming();
  timing.markTurnStarted(0);
  timing.beginSampling(0).end(100);
  const first = timing.complete(500);
  const second = timing.complete(900);
  expect(second).toEqual(first);
  expect(second.totalMs).toBe(500);
});

test('守卫 end 幂等：end 两次只记一次；已有活跃段时新 begin 是不活跃守卫', () => {
  const timing = new TurnTiming();
  timing.markTurnStarted(0);
  const sampling = timing.beginSampling(0);
  const overlap = timing.beginToolBlocking(50);
  expect(overlap.active).toBe(false);
  overlap.end(60);
  sampling.end(100);
  sampling.end(200);
  const profile = timing.complete(100);
  expect(profile.samplingMs).toBe(100);
  expect(profile.toolBlockingMs).toBe(0);
});

test('没开始时是空操作：begin 不活跃、TTFT/TTFM 记不上、complete 是零画像', () => {
  const timing = new TurnTiming();
  expect(timing.beginSampling(0).active).toBe(false);
  expect(timing.recordFirstToken(10)).toBeNull();
  expect(timing.recordFirstMessage(10)).toBeNull();
  const profile = timing.complete(10);
  expect(profile.totalMs).toBe(0);
  expect(profile.criticalPath).toBeNull();
});
