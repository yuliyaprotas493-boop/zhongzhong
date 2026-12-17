// Module36-P1：离线回放适配器——用录制的响应重放模型，不调真实模型。
// 与真实模型共享同一事件形状（StreamEvent）；模块内绝不 import fetch。
// 失败模式只有一个：样本缺失时明确抛错，绝不自动回退真实模型（任务书 §7 负向测试）。
import { ToolCallAccumulator, type StreamEvent } from '../kernel/stream';
import { decodeChatPacket, checkChatCompletion } from '../kernel/chatWire';
import type { ReplayFixture } from './fixture';

export class ReplaySampleMissingError extends Error {
  readonly fixtureId: string;
  constructor(fixtureId: string, detail: string) {
    super(`回放样本缺失（fixture ${fixtureId}）：${detail}。未调用真实模型。`);
    this.name = 'ReplaySampleMissingError';
    this.fixtureId = fixtureId;
  }
}

export interface ReplayModel {
  /** 逐个产出录制的流式事件；signal 取消时停止。 */
  generate(signal?: AbortSignal): AsyncIterable<StreamEvent>;
}

/** R0 帧（SSE data: 行）→ R1 事件的最小映射（与引擎 SSE 循环的映射口径一致，P1 只覆盖创角用到的事件）。 */
function eventsFromR0Frames(frames: string[]): StreamEvent[] {
  const events: StreamEvent[] = [];
  let wrote = false, reason: string | null = null, done = false, invalid = false;
  const calls = new ToolCallAccumulator();
  for (const line of frames) {
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload) continue;
    if (payload === '[DONE]') { done = true; break; }
    try {
      const decoded = decodeChatPacket(JSON.parse(payload));
      if (reason && (decoded.events.length || decoded.finishReason && decoded.finishReason !== reason)) { invalid = true; break; }
      for (const ev of decoded.events) {
        if (ev.kind === 'reasoning-delta' && wrote) continue;
        if (ev.kind === 'text-delta') wrote = true;
        if (ev.kind === 'tool-arg-delta') calls.add(ev);
        events.push(ev);
      }
      if (!reason && decoded.finishReason) {
        reason = decoded.finishReason;
      }
    } catch { invalid = true; break; } // Do not splice data after an invalid frame into a replay.
  }
  if (!invalid) {
    try { checkChatCompletion(reason ?? '', done, calls.hasCalls); events.push(...calls.finish()); events.push({ kind: 'completed', endTurn: reason === 'stop', finishReason: reason }); }
    catch { /* Partial R0 replay must not claim completion. */ }
  }
  return events;
}

/**
 * 建一个离线模型：generate() 只产录制的事件。
 * 优先用 R1（分发过的统一事件，最贴近下游实际消费）；R1 为空时用 R0 帧推导。
 * R0/R1/R2 均为空时立即抛 ReplaySampleMissingError（同步抛，不等 generate() 被调用）。
 */
export function createReplayModel(fixture: ReplayFixture, opts?: { allowPartial?: boolean }): ReplayModel {
  const g = fixture.generation;
  // 失败闭合：截断样本/失败封存样本不许静默产出半截事件冒充完整回放；
  // 要回放半截必须显式 allowPartial（故障复现场景自担）。
  if (!opts?.allowPartial) {
    if (g.r0Truncated || g.r1Truncated) {
      throw new ReplaySampleMissingError(fixture.fixtureId, '录制被截断（r0/r1 超帽），样本不完整；显式 allowPartial 才可回放半截');
    }
    if (g.outcome && g.outcome !== 'ok') {
      throw new ReplaySampleMissingError(fixture.fixtureId, `样本是失败封存（outcome=${g.outcome}），不是完整响应；显式 allowPartial 才可回放`);
    }
  }
  const hasResponse = (g.r1Events && g.r1Events.length > 0)
    || (g.r0Frames && g.r0Frames.length > 0)
    || (g.rawText && g.rawText.length > 0);
  if (!hasResponse) {
    throw new ReplaySampleMissingError(fixture.fixtureId, '没有录制的模型响应（R0 帧、R1 事件、R2 原文均为空）');
  }
  const events: StreamEvent[] = g.r1Events && g.r1Events.length > 0
    ? g.r1Events.map((ev) => ({ ...ev }))
    : eventsFromR0Frames(g.r0Frames);
  if (events.length === 0) {
    throw new ReplaySampleMissingError(fixture.fixtureId, '录制的响应无法还原成流式事件（R0 帧里没有可识别的 delta）');
  }
  if (!opts?.allowPartial && !events.some((ev) => ev.kind === 'completed')) {
    throw new ReplaySampleMissingError(fixture.fixtureId, '录制的响应没有 completed 事件（半截流），拒绝冒充完整回放；显式 allowPartial 才可回放半截');
  }
  return {
    async *generate(signal?: AbortSignal): AsyncIterable<StreamEvent> {
      for (const ev of events) {
        if (signal?.aborted) return;
        yield { ...ev };
      }
    },
  };
}

/** R1 事件里的 text-delta 按序拼成字符串分块（供 replayStream 做解析比对；reasoning 不进 raw，不参与）。 */
export function replayEventsToChunks(events: readonly StreamEvent[]): string[] {
  const chunks: string[] = [];
  for (const ev of events) {
    if (ev.kind === 'text-delta' && ev.text) chunks.push(ev.text);
  }
  return chunks;
}

/** 夹具 → replayStream 输入：优先 R1 text-delta，R1 为空时退到 R0 帧推导。 */
export function replayFixtureChunks(fixture: ReplayFixture, opts?: { allowPartial?: boolean }): string[] {
  const g = fixture.generation;
  if (!opts?.allowPartial && (g.r0Truncated || g.r1Truncated || (g.outcome && g.outcome !== 'ok'))) {
    throw new ReplaySampleMissingError(fixture.fixtureId, '样本截断或失败封存，拒绝静默产出半截分块；显式 allowPartial 才可');
  }
  const events = g.r1Events && g.r1Events.length > 0 ? g.r1Events : eventsFromR0Frames(g.r0Frames ?? []);
  if (!opts?.allowPartial && !events.some(ev => ev.kind === 'completed')) {
    throw new ReplaySampleMissingError(fixture.fixtureId, '录制的响应没有 completed 事件（半截流），拒绝冒充完整回放');
  }
  const chunks = replayEventsToChunks(events);
  if (!chunks.length && !opts?.allowPartial) {
    throw new ReplaySampleMissingError(fixture.fixtureId, '没有录制的模型响应（R0 帧、R1 事件均无文本），未调用真实模型');
  }
  return chunks;
}
