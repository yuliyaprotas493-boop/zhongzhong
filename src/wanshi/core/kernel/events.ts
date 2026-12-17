// Agent 内核 Stage 1：事件日志（核心层，纯逻辑，不碰浏览器 API）
// 记录内核自己的运行过程（尝试起止、每圈起止、工具结果、预算停止、清单变化、保存确认）。
// 与游戏存档里的 eventLog.events 分开：存档那份参与游戏逻辑，内核这份只做诊断，
// 用独立存储键，不污染游戏状态。

import type { EventStore } from './adapters/browserEventStore';
import type { PublicPlanItem } from './plan';
import type { StaticReadRepeatObservation } from './budget';

export type KernelEventType =
  | 'attempt-start' | 'attempt-end'
  | 'step-start' | 'step-end'
  | 'tool-call' | 'tool-result' | 'budget-stop' | 'plan-change' | 'save'
  | 'transient-purge';

export interface KernelEvent {
  slotId: string;
  attemptId: string;
  logicalId?: string;
  seq: number;
  /** 墙钟毫秒（Date.now），只做展示与排序。 */
  at: number;
  type: KernelEventType;
  data: Record<string, unknown>;
}

export type AttemptEventInput =
  | { type: 'attempt-start'; data: { phase: string; isRetry: boolean; workflow: string; model: string; thinking: string; resumedTurnId?: string } }
  | { type: 'attempt-end'; data: { reason: string; saved: boolean; canRetry: boolean; plan: readonly PublicPlanItem[] } }
  | { type: 'step-start'; data: { step: number; phase: 'ruling' | 'request'; thinking?: string } }
  | { type: 'step-end'; data: { step: number; result: string; outcome?: string; next?: string; toolCalls: number; proseChars: number; reasoningChars: number; ms: number; repeatedStaticReads?: StaticReadRepeatObservation } }
  // v1.3.95 第 13 项：工具调用的请求/开始两段记录（DSH repair.ts 的 tool/call 对应物）——
  // requested 是流里刚采到调用项，还没开始执行；started 是开始执行。崩溃尾修复靠这两段
  // 区分 TOOL_NOT_STARTED（只 requested）与 TOOL_OUTCOME_UNKNOWN（已 started、无结果）。
  | { type: 'tool-call'; data: { step: number; name: string; callId: string; phase: 'requested' | 'started' } }
  // tool-result 的 interrupted：v1.3.95 第 14 项，玩家停工具后本批剩下没执行的调用
  // 记一条“已被停止、未执行”的回执；resumedSkipped：v1.3.95 第 15 项，挂起前已执行过的
  // 调用在恢复后跳过重调，记一条“已执行过、不再重调”的回执。两者都不产生新结算。
  | { type: 'tool-result'; data: { step: number; name: string; denied: boolean; invalidOutput: boolean; ms: number; callId: string; interrupted?: boolean; resumedSkipped?: boolean; concludesTurn?: boolean; deferredContexts?: number } }
  | { type: 'budget-stop'; data: { reason: string; step: number; detail: string } }
  // 161：空圈自动清本轮工具输出历史（0 工具 + 没正文的圈）——清掉几批、多少字、哪一圈触发，
  // 只进诊断日志，不弹界面、不进存档。
  | { type: 'transient-purge'; data: { step: number; batches: number; chars: number; reason: string } }
  | { type: 'plan-change'; data: { items: readonly PublicPlanItem[] } }
  | { type: 'save'; data: { confirmed: boolean; ms: number | null } };

/** 尝试结束原因（码）→ 短句。码进日志，短句给界面。 */
export function describeAttemptEnd(reason: string): string {
  switch (reason) {
    case 'completed': return '已完成';
    case 'budget-no-progress': return '连续多圈没有推进';
    case 'budget-tool-limit': return '本圈工具调用过多';
    case 'budget-cumulative': return '累计用量超预算';
    case 'timeout-120': return '接口 120 秒无回应';
    case 'timeout-total': return '超过 6 分钟';
    case 'cancelled': return '已停止';
    case 'invalid-choice': return '所选行动已失效';
    case 'no-api': return '未配置接口';
    default: return '未完成';
  }
}

// logicalId 是 symbol，进不了 JSON：同一 symbol 在本页内映射成稳定短码，只做关联重试用。
// 用 Map 而不用 WeakMap（TS 的 WeakMap 键只认 object）；每轮只产生一个 symbol，条目极小。
const logicalKeys = new Map<symbol, string>();
let logicalSeq = 0;
export function logicalIdKey(sym: symbol | undefined): string | undefined {
  if (!sym) return undefined;
  let key = logicalKeys.get(sym);
  if (!key) { key = 'L' + (++logicalSeq); logicalKeys.set(sym, key); }
  return key;
}

/** 一次尝试的事件日志：按 type 分的联合事件，自动补序号。写入失败只记 error，不影响游戏。 */
export class AttemptLog {
  private seq = 0;
  private pending: Promise<void>[] = [];
  private storeError: string | null = null;
  readonly slotId: string;
  readonly attemptId: string;
  readonly logicalId?: string;

  constructor(private store: EventStore, opts: { slotId: string; attemptId: string; logicalId?: symbol }) {
    this.slotId = opts.slotId;
    this.attemptId = opts.attemptId;
    this.logicalId = logicalIdKey(opts.logicalId);
    this.store.markCurrent?.(this.attemptId);
  }

  append(input: AttemptEventInput): void {
    const event: KernelEvent = {
      slotId: this.slotId,
      attemptId: this.attemptId,
      logicalId: this.logicalId,
      seq: ++this.seq,
      at: Date.now(),
      type: input.type,
      data: input.data as Record<string, unknown>,
    };
    const p = this.store.append(event).catch((err: unknown) => {
      this.storeError = String((err as Error)?.message ?? err);
    });
    this.pending.push(p);
    if (this.pending.length > 1) this.pending.splice(0, this.pending.length - 1);
  }

  /** 等待未完成的写入落盘（浏览器适配器是同步的，立即返回）。 */
  async flush(): Promise<void> {
    await Promise.all(this.pending);
  }

  /** 最近一次写入失败的原因，没有失败时为 null。 */
  get error(): string | null {
    return this.storeError ?? null;
  }

  /** 尝试结束：清掉“当前尝试”标记。 */
  end(): void {
    this.store.clearCurrent?.(this.attemptId);
  }
}

/** 从一串事件里推导一次尝试的摘要（供导演日志页展示）。 */
export function summarizeAttempt(events: readonly KernelEvent[]): {
  slotId: string;
  attemptId: string;
  startedAt: number;
  endedAt: number | null;
  status: 'running' | 'completed' | 'interrupted';
  endReason: string | null;
  steps: number;
  toolCalls: number;
  saved: boolean;
  lastPlanLabel: string | null;
} | null {
  if (!events.length) return null;
  const first = events[0];
  const end = events.find(e => e.type === 'attempt-end');
  // v1.3.104：裁决圈记 step -1（与正文圈 step 0 区分开），不计入展示的圈数——
  // 以前裁决圈记 step 0，与第 0 圈撞在同一个 Set 项里，本来就没被数进去；改 -1 后
  // 不排除会把展示数虚增 1。
  const steps = new Set(events.filter(e => e.type === 'step-start').map(e => Number((e.data as { step?: number }).step ?? -1)).filter(s => s !== -1));
  const lastPlan = [...events].reverse().find(e => e.type === 'plan-change');
  const items = (lastPlan?.data as { items?: readonly PublicPlanItem[] } | undefined)?.items ?? [];
  const active = items.find(i => i.status === 'in_progress') ?? [...items].reverse().find(i => i.status !== 'complete');
  return {
    slotId: first.slotId,
    attemptId: first.attemptId,
    startedAt: first.at,
    endedAt: end ? end.at : null,
    status: end ? (String((end.data as { reason?: string }).reason ?? '') === 'completed' ? 'completed' : 'interrupted') : 'running',
    endReason: end ? String((end.data as { reason?: string }).reason ?? '') : null,
    steps: steps.size,
    // v1.3.95 第 13 项：崩溃尾修复补的合成 tool-result 不计入已执行调用数
    //（合成结果不是一次真实执行，重读自愈不许虚增计数）。
    toolCalls: events.filter(e => e.type === 'tool-result' && (e.data as { synthetic?: boolean }).synthetic !== true).length,
    saved: end ? Boolean((end.data as { saved?: boolean }).saved) : false,
    lastPlanLabel: active ? active.label : null,
  };
}
