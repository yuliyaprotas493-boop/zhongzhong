// v1.3.95 第 13 项：崩溃尾修复（DSH session/repair.ts 的移植）。
// 存档在工具调用中途崩了，重读时自愈而不是卡死：对未闭合的尝试补合成
// tool/result（TOOL_NOT_STARTED / TOOL_OUTCOME_UNKNOWN）+ step/turn 结束，
// 并给模型一段“只读/幂等才重试、有副作用先核对”指导语。
// 按 DSH 的机制搬：openTurnClosers 扫出未闭合的 turn，ToolCallRecovery 跟踪
// 未答复的工具请求；合成事件 seq 续接日志、时间复用最后一条真实事件，
// 不发明“未来”时间；已闭合的日志返回空，不动。
// 映射到我们的形状：DSH 的 turn/start、step/start、assistant/message（tool-call
// 块）、tool/call、tool/result 对应内核诊断日志的 attempt-start、step-start、
// tool-call（phase requested/started）、tool-result；DSH 的 turn/end 对应
// attempt-end。合成的 tool-result 标 synthetic，不进结算、不计 toolCalls
// （summarizeAttempt 跳过 synthetic），重读自愈不重复结算；
// 修复本身幂等：跑过一次的日志第二次返回空。

import type { KernelEvent } from './events';

export const TOOL_NOT_STARTED = 'TOOL_NOT_STARTED';
export const TOOL_OUTCOME_UNKNOWN = 'TOOL_OUTCOME_UNKNOWN';

/** 合成 tool-result 里给模型的指导语（DSH CLOSER_TEXT.interrupted 的中文版，
 * 口径与 DSH 一致：只读/幂等才重试，有副作用先核对再动，不许盲重试）。 */
export const RECOVERY_GUIDANCE_STARTED =
  '这次工具调用在记录之后被中断，没有留下可靠的结果，结果未知。按工具本身的语义决定是否重试：只读或幂等的才重试；可能有副作用的，先核对外部状态或问玩家再动，不要盲目重试。';
export const RECOVERY_GUIDANCE_NOT_STARTED =
  '这次工具调用在被记录为已开始之前就中断了。如果还需要，重新调一次。';

/** 未闭合尾巴的成因：interrupted 是崩溃恢复；forked 是分叉种子切在源日志的
 * 未闭合 turn 里（DSH OpenTurnCloseCause）。成因只决定 attempt-end 的
 * reason 与合成结果的文案前缀，错误码两者共用。 */
export type OpenTurnCloseCause = { readonly kind: 'interrupted' } | { readonly kind: 'forked' };

interface PendingCall {
  attemptId: string;
  slotId: string;
  step: number;
  name: string;
  started: boolean;
  callSeq?: number;
}

/**
 * 跟踪未答复的工具请求（DSH ToolCallRecovery 的游戏版）：
 * 只记待定调用的身份，不存事件历史。observe 按顺序消费同一尝试的已提交事件；
 * results 在不改跟踪状态的前提下，为待定调用拼合成的错误结果。
 */
export class ToolCallRecovery {
  private readonly pending = new Map<string, PendingCall>();
  private last: Pick<KernelEvent, 'seq' | 'at'> | undefined;

  /** @param cause 默认 interrupted（崩溃恢复）；分叉种子传 forked。 */
  constructor(private readonly cause: OpenTurnCloseCause = { kind: 'interrupted' }) {}

  /** 消费下一条已提交事件；已闭合的步与尝试边界丢弃待定请求。 */
  observe(event: KernelEvent): void {
    this.last = { seq: event.seq, at: event.at };
    const data = event.data as Record<string, unknown>;
    switch (event.type) {
      case 'attempt-start':
      case 'attempt-end':
      case 'step-end':
        this.pending.clear();
        break;
      case 'tool-call': {
        const callId = typeof data['callId'] === 'string' ? data['callId'] : '';
        if (!callId) break;
        const phase = data['phase'];
        const existing = this.pending.get(callId);
        if (phase === 'started') {
          if (existing) {
            existing.started = true;
            existing.callSeq = event.seq;
          } else {
            this.pending.set(callId, {
              attemptId: event.attemptId,
              slotId: event.slotId,
              step: typeof data['step'] === 'number' ? data['step'] : -1,
              name: typeof data['name'] === 'string' ? data['name'] : '',
              started: true,
              callSeq: event.seq,
            });
          }
        } else {
          // requested（或缺 phase 的旧事件）：只在没记过时登记，不覆盖已开始的记录。
          if (!existing) {
            this.pending.set(callId, {
              attemptId: event.attemptId,
              slotId: event.slotId,
              step: typeof data['step'] === 'number' ? data['step'] : -1,
              name: typeof data['name'] === 'string' ? data['name'] : '',
              started: false,
            });
          }
        }
        break;
      }
      case 'tool-result': {
        const callId = typeof data['callId'] === 'string' ? data['callId'] : '';
        if (callId && data['synthetic'] !== true) this.pending.delete(callId);
        break;
      }
      default:
        break;
    }
  }

  /** 待定调用数（只做诊断用）。 */
  get pendingCount(): number {
    return this.pending.size;
  }

  /**
   * 为待定调用拼合成的错误结果（按登记顺序，不改跟踪状态）。
   * seq 续接最后一条已观察事件，时间复用它的时间；已开始的记
   * TOOL_OUTCOME_UNKNOWN，未开始的记 TOOL_NOT_STARTED。
   */
  results(): KernelEvent[] {
    if (this.last === undefined) return [];
    let seq = this.last.seq + 1;
    const at = this.last.at;
    const out: KernelEvent[] = [];
    for (const [callId, call] of this.pending) {
      const started = call.started;
      out.push({
        slotId: call.slotId,
        attemptId: call.attemptId,
        seq: seq++,
        at,
        type: 'tool-result',
        data: {
          step: call.step,
          name: call.name,
          callId,
          denied: false,
          invalidOutput: false,
          ms: 0,
          synthetic: true,
          error: {
            name: started ? 'ToolOutcomeUnknownError' : 'ToolNotStartedError',
            code: started ? TOOL_OUTCOME_UNKNOWN : TOOL_NOT_STARTED,
          },
          guidance: started ? RECOVERY_GUIDANCE_STARTED : RECOVERY_GUIDANCE_NOT_STARTED,
        },
      });
    }
    return out;
  }
}

/**
 * 返回补合一条未闭合尾巴所需的合成事件（DSH openTurnClosers 的游戏版）：
 * 待定调用的合成 tool/result 在前，未闭合的 step-end 居中，attempt-end 收尾。
 * seq 在同一尝试内续接（KernelEvent.seq 是每尝试自增），时间复用最后一条
 * 真实事件。日志已闭合或为空时返回空数组。
 */
export function openAttemptClosers(
  events: readonly KernelEvent[],
  cause: OpenTurnCloseCause = { kind: 'interrupted' },
): KernelEvent[] {
  let openAttemptId: string | null = null;
  let openSlotId = '';
  let openStep: number | null = null;
  let lastSeq = -1;
  let lastAt = 0;
  const recovery = new ToolCallRecovery(cause);
  for (const event of events) {
    recovery.observe(event);
    lastSeq = event.seq;
    lastAt = event.at;
    const data = event.data as Record<string, unknown>;
    switch (event.type) {
      case 'attempt-start':
        openAttemptId = event.attemptId;
        openSlotId = event.slotId;
        openStep = null;
        break;
      case 'attempt-end':
        openAttemptId = null;
        openStep = null;
        break;
      case 'step-start':
        openStep = typeof data['step'] === 'number' ? data['step'] : -1;
        break;
      case 'step-end':
        openStep = null;
        break;
      default:
        break;
    }
  }

  // 已闭合（没有未闭合的尝试）或空日志：什么都不补。
  if (openAttemptId === null || events.length === 0) return [];

  const closers: KernelEvent[] = recovery.results();
  // 合成 tool-result 已占掉 lastSeq+1 起的 seq，step/attempt 收尾从其后继续
  //（DSH 口径：seq = last.seq + closers.length + 1）。
  let seq = lastSeq + closers.length + 1;
  const at = lastAt;
  if (openStep !== null) {
    closers.push({
      slotId: openSlotId,
      attemptId: openAttemptId,
      seq: seq++,
      at,
      type: 'step-end',
      data: {
        step: openStep,
        result: 'interrupted',
        outcome: 'interrupted',
        next: 'attempt-end',
        toolCalls: closers.length,
        proseChars: 0,
        reasoningChars: 0,
        ms: 0,
        synthetic: true,
      },
    });
  }
  closers.push({
    slotId: openSlotId,
    attemptId: openAttemptId,
    seq: seq++,
    at,
    type: 'attempt-end',
    data: {
      reason: cause.kind,
      saved: false,
      canRetry: true,
      plan: [],
      synthetic: true,
    },
  });
  return closers;
}

/**
 * 崩溃恢复入口（DSH interruptedTurnClosers 的游戏版）：对一批已存的内核日志，
 * 为每一个未闭合的尝试补合成收尾事件；已闭合的尝试原样不动。
 * @param skipAttemptIds 正被挂起的尝试（第 15 项的挂起记录在世时）跳过——
 * 挂起的轮不发终结事件，留给新 worker 按同一 turnId 恢复；记录被恢复接手
 * 清掉后，下一次重读才会把它当中断收尾。
 * @returns 补合后的完整事件列（原事件在前，合成事件按尝试顺序追加）。
 */
export function repairKernelEvents(
  events: readonly KernelEvent[],
  opts?: { skipAttemptIds?: readonly string[] },
): KernelEvent[] {
  const skipped = new Set(opts?.skipAttemptIds ?? []);
  const repaired: KernelEvent[] = [...events];
  // 一次只可能有一个未闭合的尾巴（append-only 单写者），但按尝试分组逐个补，
  // 旧日志里万一有多个也都收尾。
  const openIds: string[] = [];
  const ended = new Set<string>();
  for (const event of events) {
    if (event.type === 'attempt-start' && !openIds.includes(event.attemptId)) openIds.push(event.attemptId);
    if (event.type === 'attempt-end') ended.add(event.attemptId);
  }
  for (const attemptId of openIds) {
    if (ended.has(attemptId)) continue;
    if (skipped.has(attemptId)) continue;
    const attemptEvents = repaired.filter(e => e.attemptId === attemptId);
    repaired.push(...openAttemptClosers(attemptEvents, { kind: 'interrupted' }));
  }
  return repaired;
}
