// Agent 内核借鉴落地批 C（v1.3.59）：会话日志是唯一事实来源。
// 按 DeepSeek Harness 的 session 包形状移植（MIT，见 work/dsh-harness-kernel-notes.md 的
// B8/B9/B15/B16）：append-only 事件溯源日志 + surface 派生视图 + 请求信封。
// 核心层，纯逻辑，不碰浏览器 API；落盘仍走 browserEventStore（键 wanshi.kernel-log.v1 不变）。
// 移植时只拿形状，不拿 Cordis 运行时：没有插件挂载点，没有 Node 文件系统。
// 日志是唯一事实来源；surface 是派生视图；replace 必须 cite 全部被影子节点；原日志永不截断。

import { AttemptLog, summarizeAttempt, type AttemptEventInput, type KernelEvent } from './events';
import type { AttemptSummary } from './adapters/browserEventStore';
import type { TurnTimingProfile } from './turnTiming';

/** 能产消息的事件只有这五种（DSH SurfaceEventType）；其余事件不许带 surfaceOp。 */
export const SURFACE_MESSAGE_EVENT_TYPES: ReadonlySet<string> = new Set([
  'system/message', 'developer/message', 'user/message', 'assistant/message', 'tool/result',
]);

/** 本游戏内核认识的事件类型（已知类型表）。未知类型缺省拒绝重建（B15），
 * 只有明确标为可忽略的信息性记录才可跳过。 */
export const KNOWN_SESSION_EVENT_TYPES: ReadonlySet<string> = new Set([
  // 内核诊断事件（events.ts 的 KernelEventType）
  'attempt-start', 'attempt-end', 'step-start', 'step-end',
  'tool-call', 'tool-result', 'budget-stop', 'plan-change', 'save',
  'transient-purge',
  // DSH 五种产消息事件
  'system/message', 'developer/message', 'user/message', 'assistant/message', 'tool/result',
  // 请求信封
  'request/header', 'request/context',
  // v1.3.91 思考强度 pin（Codex reasoning_effort.rs 的 ConfigurationUpdate 历史项的游戏版）：
  // 档位钉进历史记录，随窗口走；只进内存日志，不进诊断落盘。
  'request/effort-pin',
  // v1.3.92 第 5 项：世界状态差量（worldState.ts 每步的变化记录；纯记录，不带 surfaceOp）。
  'world-state/diff',
  // v1.3.92 第 7 项：轮前压缩失败时保全的未落盘新输入（preTurnCompaction.ts；纯记录，不带 surfaceOp）。
  'turn/input-preserved',
  // v1.3.94 第 9 项：轮计时画像（turnTiming.ts；纯记录，不带 surfaceOp；只进内存日志，不进诊断落盘）。
  'turn-profile',
  // v1.3.94 第 12 项：技能隐式触发（skillTrigger.ts；纯记录，不带 surfaceOp；只进内存日志，不进诊断落盘）。
  'skill/implicit-trigger',
  // 批 D（v1.3.60）：收件箱事件（inbox.ts 的 splice/claimed 记录；非产消息事件，不带 surfaceOp）。
  'agent/inbox/spliced', 'agent/inbox/claimed',
  // 批 E（v1.3.61）：压缩记账事件（compaction.ts 的 CompactionLedger；
  // 纯记录，不带 surfaceOp；只进内存日志，不进诊断落盘）。
  'compaction/start', 'compaction/summary', 'compaction/end', 'compaction/prune',
]);

/** surface 操作：追加到尾部，或替换一段已有的 surface 节点。 */
export type SurfaceOp = 'append' | { op: 'replace'; startSeq: number; endSeq: number };

/** 日志里的一条事件：信封 + 数据。seq 全局连续（= 日志长度），time 只做展示与排序。 */
export interface SessionLogEvent {
  seq: number;
  time: number;
  type: string;
  data: Record<string, unknown>;
  surfaceOp?: SurfaceOp;
  sourceEventSeqs?: readonly number[];
  ignorable?: boolean;
}

/** 由一条 surface 事件派生出的消息（共享、冻结；身份在 replace 换代前保持稳定）。 */
export interface SessionMessage {
  seq: number;
  type: string;
  message: unknown;
}

/** 请求信封的 reason（DSH RequestHeaderReason）：initial 首条；resume 恢复后首条；
 * change 与上一条不同；series 与上一条相同但开启了新的消息系列（或 surface 换代后）。 */
export type RequestHeaderReason = 'initial' | 'resume' | 'change' | 'series';

/** 请求信封（DSH EpochHeader 的游戏版）：调用配置 + 本步工具集快照。
 * 系统提示词不在信封里——它是派生历史，由 system/message 节点承载。 */
export interface RequestHeader {
  config: { model: string; temperature: number | null };
  tools?: readonly string[];
}

/** 是否为非负安全整数 seq。 */
function isEventSeq(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && !Object.is(value, -0);
}

/** 是否为五种产消息事件之一。 */
export function isSurfaceEligibleType(type: string): boolean {
  return SURFACE_MESSAGE_EVENT_TYPES.has(type);
}

/** 是否为 replace 操作的精确形状。 */
function isReplaceOp(value: unknown): value is Extract<SurfaceOp, { op: 'replace' }> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const op = value as Record<string, unknown>;
  return Object.keys(op).length === 3
    && op['op'] === 'replace'
    && isEventSeq(op['startSeq'])
    && isEventSeq(op['endSeq']);
}

/**
 * 校验一条事件的 surface 元数据（照 DSH surface.ts 的 surfaceOpOf 抄）：
 * 产消息事件必须带 surfaceOp 标记；非产消息事件不许带 surfaceOp 与 sourceEventSeqs；
 * 未知类型没有 ignorable 标记时拒绝重建。
 * @returns 校验通过的操作；日志类事件返回 undefined。
 */
export function validateSurfaceMetadata(event: SessionLogEvent): SurfaceOp | undefined {
  const raw: { surfaceOp?: unknown; sourceEventSeqs?: unknown } = event;
  if (!isSurfaceEligibleType(event.type)) {
    if (!KNOWN_SESSION_EVENT_TYPES.has(event.type) && event.ignorable !== true) {
      throw new Error(`session event "${event.type}" is not a known type and cannot be reconstructed without ignorable marker`);
    }
    if (raw.surfaceOp !== undefined) {
      throw new Error(`session event "${event.type}" is not surface-eligible and cannot carry surfaceOp`);
    }
    if (raw.sourceEventSeqs !== undefined) {
      throw new Error(`session event "${event.type}" is not surface-eligible and cannot carry sourceEventSeqs`);
    }
    return undefined;
  }
  const op = raw.surfaceOp;
  if (op === undefined) {
    throw new Error(`session event "${event.type}" is surface-eligible and requires a surfaceOp marker`);
  }
  if (op === 'append') return op;
  if (!isReplaceOp(op)) {
    throw new Error(`session event "${event.type}" carries an invalid surfaceOp`);
  }
  return op;
}

/**
 * 校验 sourceEventSeqs 对被影子节点的覆盖（照 DSH surface.ts 的 assertSourceEventReferences 抄）：
 * 必须是更早事件的、无重复的非空数组，且必须包含每一个被影子节点。
 */
function assertSourceEventReferences(event: SessionLogEvent, shadowedSeqs: readonly number[]): void {
  if (event.type === 'assistant/message' && event.sourceEventSeqs !== undefined) {
    throw new Error('assistant/message embeds its source stream and cannot carry sourceEventSeqs');
  }
  const raw = event.sourceEventSeqs;
  const sources = new Set<number>();
  if (raw !== undefined) {
    if (!Array.isArray(raw)) {
      throw new Error(`sourceEventSeqs on event at seq ${event.seq} must be an array when present`);
    }
    if (raw.length === 0) throw new Error('sourceEventSeqs must not be empty');
    for (const source of raw) {
      if (!isEventSeq(source)) {
        throw new Error(`session event "${event.type}" sourceEventSeqs must densely contain non-negative safe integers`);
      }
      sources.add(source);
      if (source >= event.seq) {
        throw new Error(`sourceEventSeqs must reference earlier events: ${source} >= current seq ${event.seq}`);
      }
    }
    if (sources.size !== raw.length) throw new Error('sourceEventSeqs must not contain duplicates');
  }
  const missing = shadowedSeqs.filter(seq => !sources.has(seq));
  if (missing.length > 0) {
    throw new Error(`surface replace: sourceEventSeqs must include every shadowed surface node; missing ${missing.join(', ')}`);
  }
}

/** 把信封规范化：空工具列表视同缺失（照 DSH request-header.ts 的 canonicalHeader 抄）。 */
export function canonicalHeader(header: RequestHeader): RequestHeader {
  return {
    config: { model: header.config.model, temperature: header.config.temperature },
    ...(header.tools !== undefined && header.tools.length > 0 ? { tools: [...header.tools] } : {}),
  };
}

/** 规范化后的信封是否逐项相等（工具按顺序比对）。 */
export function headerEquals(a: RequestHeader, b: RequestHeader): boolean {
  const left = canonicalHeader(a);
  const right = canonicalHeader(b);
  if (left.config.model !== right.config.model || left.config.temperature !== right.config.temperature) return false;
  const at = left.tools ?? [];
  const bt = right.tools ?? [];
  return at.length === bt.length && at.every((tool, i) => tool === bt[i]);
}

/** 把一批事件里的 request/header 折叠成最后生效的信封；没有信封时返回 undefined。 */
export function foldRequestHeader(events: readonly SessionLogEvent[]): RequestHeader | undefined {
  let state: RequestHeader | undefined;
  for (const event of events) {
    if (event.type === 'request/header') {
      const header = (event.data as { header?: unknown }).header as RequestHeader | undefined;
      if (header && typeof header === 'object' && header.config && typeof header.config === 'object') {
        state = canonicalHeader(header);
      }
    }
  }
  return state;
}

/** 把一条 surface 事件投影成消息；非产消息事件或空内容消息返回 null（照 DSH deriveEventMessage 抄）。 */
export function deriveEventMessage(event: SessionLogEvent): SessionMessage | null {
  if (!isSurfaceEligibleType(event.type)) return null;
  const data = event.data as { message?: unknown };
  if (event.type === 'user/message') {
    return { seq: event.seq, type: event.type, message: event.data };
  }
  const message = data.message as { content?: unknown } | undefined;
  if (message === undefined || message === null || typeof message !== 'object') return null;
  const content = (message as { content?: unknown }).content;
  if (event.type !== 'tool/result') {
    if (content === undefined || content === null) return null;
    if (typeof content === 'string' && content.length === 0) return null;
    if (Array.isArray(content) && content.length === 0) return null;
  }
  return { seq: event.seq, type: event.type, message };
}

/** 对一批数据做 JSON 快照（深拷贝，调用方改了原对象也不影响日志）；不可序列化时抛错。 */
function snapshotJson(data: Record<string, unknown>): Record<string, unknown> {
  const text = JSON.stringify(data);
  if (text === undefined) throw new Error('session event data must be JSON-serializable');
  return JSON.parse(text) as Record<string, unknown>;
}

/**
 * 事件溯源会话日志（照 DSH 的 Session + SurfaceManager 抄，只留游戏用得上的部分）：
 * append-only 日志是唯一事实来源；surface 是派生视图；deriveMessages 只追加 O(新节点)，
 * replace 换代重建。写入在追加点校验，坏事件进不了日志；日志本身永不截断原事件，
 * replace 只改 surface，不删日志。
 */
export class SessionLog {
  private log: SessionLogEvent[] = [];
  /** 当前 surface 上的事件 seq（模型可见顺序）。 */
  private nodes: number[] = [];
  /** 已提交的位置替换次数（单调）。 */
  private replaceGenerationCount = 0;
  /** 已提交的对既有模型可见内容的改动次数（单调）；deriveMessages 的缓存凭它换代。 */
  private contentGenerationCount = 0;
  /** 已投影的消息，按原始事件 seq 索引；内容不变时复用同一批冻结对象。 */
  private projectedMessages = new Map<number, SessionMessage>();
  /** deriveMessages 的缓存：已投影的 surface 位置与缓存建立时的换代。 */
  private derived: SessionMessage[] = [];
  private derivedNodes = 0;
  private derivedGeneration = 0;
  /** 最近一次非致命写入失败的原因（appendKernel / appendRequestHeader 的兜底记录）。 */
  private lastError: string | null = null;

  /** @param sink 内核诊断事件的落盘接收方（AttemptLog）；不传则只记内存日志。 */
  constructor(private sink?: AttemptLog | null) {}

  /** 当前日志长度（下一条事件的 seq）。 */
  get seq(): number {
    return this.log.length;
  }

  /** 完整的 append-only 日志（快照，调用方改不动它）。 */
  get events(): readonly SessionLogEvent[] {
    return [...this.log];
  }

  /** 当前 surface 上的事件 seq。 */
  get surfaceNodes(): readonly number[] {
    return [...this.nodes];
  }

  /** 已提交的位置替换次数。 */
  get replaceGeneration(): number {
    return this.replaceGenerationCount;
  }

  /** 已提交的对既有模型可见内容的改动次数。 */
  get contentGeneration(): number {
    return this.contentGenerationCount;
  }

  /** 最近一次非致命写入失败的原因，没有失败时为 null。 */
  get error(): string | null {
    return this.lastError;
  }

  /**
   * 追加一条事件（严格口径，照 DSH 的 Session.append 抄）：
   * 先校验 surface 元数据与 replace 区间，再提交；校验失败时日志纹丝不动。
   * 数据进日志前做 JSON 快照，事件本身冻结。
   */
  append(
    type: string,
    data: Record<string, unknown>,
    opts?: { surfaceOp?: SurfaceOp; sourceEventSeqs?: readonly number[]; ignorable?: boolean },
  ): SessionLogEvent {
    const event: SessionLogEvent = Object.freeze({
      seq: this.log.length,
      time: Date.now(),
      type,
      data: snapshotJson(data),
      ...(opts?.surfaceOp !== undefined ? { surfaceOp: opts.surfaceOp } : {}),
      ...(opts?.sourceEventSeqs !== undefined ? { sourceEventSeqs: [...opts.sourceEventSeqs] } : {}),
      ...(opts?.ignorable === true ? { ignorable: true } : {}),
    });
    const op = validateSurfaceMetadata(event);
    let shadowedSeqs: number[] = [];
    let startIdx = -1;
    let endIdx = -1;
    if (op !== undefined && op !== 'append') {
      if (op.startSeq >= event.seq || op.endSeq >= event.seq) {
        throw new Error(`surface replace at seq ${event.seq}: startSeq and endSeq must reference earlier events`);
      }
      startIdx = this.nodes.indexOf(op.startSeq);
      if (startIdx === -1) throw new Error(`surface replace: start seq ${op.startSeq} not found in surface`);
      endIdx = this.nodes.indexOf(op.endSeq);
      if (endIdx === -1) throw new Error(`surface replace: end seq ${op.endSeq} not found in surface`);
      if (startIdx > endIdx) {
        throw new Error(`surface replace: start seq ${op.startSeq} (index ${startIdx}) is after end seq ${op.endSeq} (index ${endIdx})`);
      }
      shadowedSeqs = this.nodes.slice(startIdx, endIdx + 1);
    }
    if (op !== undefined) assertSourceEventReferences(event, shadowedSeqs);
    // 校验全过才提交：先入日志，再改 surface（失败不留半截状态）。
    this.log.push(event);
    if (op === 'append') {
      this.nodes.push(event.seq);
    } else if (op !== undefined) {
      this.nodes.splice(startIdx, endIdx - startIdx + 1, event.seq);
      this.replaceGenerationCount += 1;
      this.contentGenerationCount += 1;
    }
    return event;
  }

  /**
   * 追加一条内核诊断事件（引擎用的宽松口径）：校验失败只记 error，不抛、不影响游戏；
   * 落盘永远走 AttemptLog（存下来的事件类型、顺序、内容与以前一模一样）。
   */
  appendKernel(input: AttemptEventInput): void {
    try {
      this.append(input.type, input.data as Record<string, unknown>);
    } catch (err) {
      this.lastError = String((err as Error)?.message ?? err);
    }
    this.sink?.append(input);
  }

  /**
   * 追加一条请求信封（request/header，照 DSH 的 EpochHeader 抄）：
   * 每轮记调用配置（模型、温度）与本步工具集快照；reason 按与上一条信封的关系自动定
   * （首条 initial、相同 series、不同 change）。信封只进内存日志，不进诊断落盘，
   * 诊断日志的事件类型与内容保持原样。
   */
  appendRequestHeader(
    config: { model: string; temperature: number | null },
    tools: readonly string[],
  ): SessionLogEvent | undefined {
    try {
      const header = canonicalHeader({ config, tools });
      const prev = this.foldRequestHeader();
      const reason: RequestHeaderReason = prev === undefined ? 'initial' : headerEquals(prev, header) ? 'series' : 'change';
      return this.append('request/header', { reason, header });
    } catch (err) {
      this.lastError = String((err as Error)?.message ?? err);
      return undefined;
    }
  }

  /** 当前生效的请求信封（最后一条 request/header 折叠而来）；没有信封时返回 undefined。 */
  foldRequestHeader(): RequestHeader | undefined {
    return foldRequestHeader(this.log);
  }

  /**
   * 追加一条思考强度 pin 记录（v1.3.91，Codex record_reasoning_effort_override
   * 往历史里写 harness-authored ConfigurationUpdate 的游戏版）：
   * pin 新钉 / 换模型重钉 / 压缩成功退役时各记一笔，档位随请求信封一起留在日志里；
   * 沿用 pin 时不记（日志里已有上一笔）。只进内存日志，不进诊断落盘。
   */
  appendReasoningEffortPin(
    model: string,
    effort: string | null,
    reason: 'pin' | 're-pin' | 'compacted' | 'reset',
  ): SessionLogEvent | undefined {
    try {
      return this.append('request/effort-pin', { model, effort, reason });
    } catch (err) {
      this.lastError = String((err as Error)?.message ?? err);
      return undefined;
    }
  }

  /**
   * 追加一条轮计时画像（v1.3.94 第 9 项，Codex record_terminal_turn_profile 的游戏版）：
   * 一轮结束时记一笔分段计时 + TTFT/TTFM + 关键路径。只进内存日志，不进诊断落盘。
   */
  appendTurnProfile(profile: TurnTimingProfile): SessionLogEvent | undefined {
    try {
      return this.append('turn-profile', { ...profile });
    } catch (err) {
      this.lastError = String((err as Error)?.message ?? err);
      return undefined;
    }
  }

  /**
   * 追加一条技能隐式触发记录（v1.3.94 第 12 项）：提示真正进了请求、去重已记时才记一笔。
   * 只进内存日志，不进诊断落盘。
   */
  appendSkillImplicitTrigger(step: number, skills: readonly string[]): SessionLogEvent | undefined {
    try {
      return this.append('skill/implicit-trigger', { step, skills: [...skills] });
    } catch (err) {
      this.lastError = String((err as Error)?.message ?? err);
      return undefined;
    }
  }

  /**
   * 派生 LLM 消息历史（照 DSH 的 Session.deriveMessages 抄）：
   * 纯追加只走 O(新节点)；换代（replace 或内容投影）才重建。返回的数组每次都是新快照，
   * 里面的消息对象是共享的冻结对象——内容不变时身份不变。
   */
  deriveMessages(): readonly SessionMessage[] {
    if (this.contentGenerationCount !== this.derivedGeneration) {
      this.derived = [];
      this.derivedNodes = 0;
      this.derivedGeneration = this.contentGenerationCount;
    }
    for (const seq of this.nodes.slice(this.derivedNodes)) {
      const event = this.log[seq];
      if (!event) continue;
      let message = this.projectedMessages.get(seq);
      if (!message) {
        const projected = deriveEventMessage(event);
        if (!projected) continue;
        message = Object.freeze(projected);
        this.projectedMessages.set(seq, message);
      }
      this.derived.push(message);
    }
    this.derivedNodes = this.nodes.length;
    return [...this.derived];
  }

  /** 尝试结束：清掉“当前尝试”标记（走落盘接收方）。 */
  end(): void {
    this.sink?.end();
  }

  /** 等待未完成的写入落盘。 */
  async flush(): Promise<void> {
    await this.sink?.flush();
  }

  /**
   * 从一批已存事件重建日志（回放/校验用）：逐条按追加顺序校验，seq 必须连续；
   * 坏事件直接抛错，不静默丢弃。
   */
  static fromEvents(events: readonly SessionLogEvent[]): SessionLog {
    const log = new SessionLog();
    for (const [index, event] of events.entries()) {
      if (event.seq !== index) {
        throw new Error(`session event seq ${event.seq} is not contiguous; expected ${index}`);
      }
      log.append(event.type, event.data, {
        surfaceOp: event.surfaceOp,
        sourceEventSeqs: event.sourceEventSeqs,
        ignorable: event.ignorable,
      });
    }
    return log;
  }
}

/**
 * 从一批已存内核事件折叠出尝试摘要（导演日志页的派生视图，唯一事实来源是日志本身）：
 * 按 attemptId 分组、每组一个摘要；没结束且不是当前尝试的算“中断”。
 * 与旧的 listRecent 逐项一致；listRecent 现在就是它的薄包装。
 */
/** 尝试摘要分页（REPORT-265）：shown+omitted=total，只报数不报未列内容。 */
export interface AttemptSummaryPage {
  summaries: readonly AttemptSummary[];
  total: number;
  omitted: number;
}

export function deriveAttemptSummariesPage(
  events: readonly KernelEvent[],
  currentAttemptId: string | null,
  limit: number,
): AttemptSummaryPage {
  const byAttempt = new Map<string, KernelEvent[]>();
  for (const e of events) {
    const list = byAttempt.get(e.attemptId);
    if (list) list.push(e);
    else byAttempt.set(e.attemptId, [e]);
  }
  const summaries: AttemptSummary[] = [];
  for (const list of byAttempt.values()) {
    const s = summarizeAttempt(list);
    if (!s) continue;
    summaries.push({
      ...s,
      status: s.status === 'running' && s.attemptId !== currentAttemptId ? 'interrupted' : s.status,
    });
  }
  summaries.sort((a, b) => b.startedAt - a.startedAt);
  const cap = limit === Infinity ? summaries.length : Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
  const shown = summaries.slice(0, cap);
  return { summaries: shown, total: summaries.length, omitted: summaries.length - shown.length };
}

export function deriveAttemptSummaries(
  events: readonly KernelEvent[],
  currentAttemptId: string | null,
  limit: number,
): readonly AttemptSummary[] {
  return deriveAttemptSummariesPage(events, currentAttemptId, limit).summaries;
}
