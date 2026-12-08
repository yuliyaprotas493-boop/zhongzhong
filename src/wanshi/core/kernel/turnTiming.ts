// 轮计时画像（v1.3.94，第 9 项）：按 Codex turn_timing.rs 的机制搬。
//
// 每轮按阶段分段计时：采样前 / 采样 / 压缩 / 工具阻塞 / 采样后空闲；
// 首 token 时间（TTFT）与首条正文时间（TTFM）各记一次；
// 关键路径是最耗时的那段（并列时取轮内先到的那段），标出来。
// 背景：思考诊断只有每轮总数，分不清时间花在哪一段；下一回想五六分钟，
// 要知道卡在哪一段。
//
// 口径照 Codex 的 TurnProfileState 抄：
// - advance()：上次转场到现在的时间，记进当前活跃段；没有活跃段时，
//   首轮采样前记采样前，采样后记采样后空闲（pending）；
// - beginSampling（非首轮）时，采样后空闲的 pending 转进采样间空闲；
// - complete() 时，采样后空闲的 pending 转进采样后空闲；
//   各段毫秒数加起来与总数有零头时，零头归最后的活跃段（Codex 的 rounding 口径）；
// - TTFT 只记第一次有内容的流事件（正文/思考增量、工具调用项都算，
//   Codex response_event_records_turn_ttft 的口径）；
//   TTFM 只记第一条正文消息（Codex TurnItem::AgentMessage 的口径）。
// - 守卫（TurnProfileTimingGuard）照 Codex 的 Drop 口径：end() 幂等，
//   阶段不对、已完成、没开始时都是空操作，不抛错。
//
// 纯逻辑，不碰浏览器 API；时间由调用方传 performance.now()（测试传假时钟）。

export type TurnProfilePhase =
  | 'beforeFirstSampling'
  | 'sampling'
  | 'compaction'
  | 'betweenSamplingOverhead'
  | 'toolBlocking'
  | 'afterLastSampling';

/** 轮内阶段顺序（关键路径并列时，取先到的那段）。 */
export const TURN_PROFILE_PHASE_ORDER: readonly TurnProfilePhase[] = [
  'beforeFirstSampling',
  'sampling',
  'compaction',
  'betweenSamplingOverhead',
  'toolBlocking',
  'afterLastSampling',
];

export const TURN_PROFILE_PHASE_LABELS: Record<TurnProfilePhase, string> = {
  beforeFirstSampling: '采样前',
  sampling: '采样',
  compaction: '压缩',
  betweenSamplingOverhead: '采样间空闲',
  toolBlocking: '工具阻塞',
  afterLastSampling: '采样后空闲',
};

/** 一轮的计时画像（Codex TurnProfile 的游戏版；单位全是毫秒）。 */
export interface TurnTimingProfile {
  beforeFirstSamplingMs: number;
  samplingMs: number;
  compactionMs: number;
  betweenSamplingOverheadMs: number;
  toolBlockingMs: number;
  afterLastSamplingMs: number;
  samplingRequestCount: number;
  samplingRetryCount: number;
  /** 首 token 时间（TTFT）：从轮开始到第一次有内容的流事件；没有则 null。 */
  ttftMs: number | null;
  /** 首条正文时间（TTFM）：从轮开始到第一段正文；没有则 null。 */
  ttfmMs: number | null;
  totalMs: number;
  /** 关键路径：最耗时的那段；一轮零耗时时为 null。 */
  criticalPath: { phase: TurnProfilePhase; ms: number } | null;
}

type ActivePhase = 'sampling' | 'compaction' | 'toolBlocking';

/** 阶段守卫：照 Codex 的 TurnProfileTimingGuard 抄，end() 幂等。 */
export class TurnProfileTimingGuard {
  readonly active: boolean;
  private ended = false;
  constructor(
    private timing: TurnTiming,
    private phase: ActivePhase,
    active: boolean,
  ) {
    this.active = active;
  }
  end(nowMs: number): void {
    if (!this.active || this.ended) return;
    this.ended = true;
    this.timing.endPhase(nowMs, this.phase);
  }
}

export class TurnTiming {
  private startedAt: number | null = null;
  private lastTransitionAt: number | null = null;
  private activePhase: ActivePhase | null = null;
  private seenSampling = false;
  private beforeFirstSamplingMs = 0;
  private samplingMs = 0;
  private compactionMs = 0;
  private betweenSamplingOverheadMs = 0;
  private toolBlockingMs = 0;
  private pendingIdleAfterSamplingMs = 0;
  private samplingRequestCount = 0;
  private samplingRetryCount = 0;
  private firstTokenAt: number | null = null;
  private firstMessageAt: number | null = null;
  private completedProfile: TurnTimingProfile | null = null;

  /** 一轮开始：状态清零，从此时计时（Codex mark_turn_started 的口径）。 */
  markTurnStarted(nowMs: number): void {
    this.startedAt = nowMs;
    this.lastTransitionAt = nowMs;
    this.activePhase = null;
    this.seenSampling = false;
    this.beforeFirstSamplingMs = 0;
    this.samplingMs = 0;
    this.compactionMs = 0;
    this.betweenSamplingOverheadMs = 0;
    this.toolBlockingMs = 0;
    this.pendingIdleAfterSamplingMs = 0;
    this.samplingRequestCount = 0;
    this.samplingRetryCount = 0;
    this.firstTokenAt = null;
    this.firstMessageAt = null;
    this.completedProfile = null;
  }

  /** 开始一段采样（Codex begin_sampling 的口径）：没开始、已完成、已有活跃段时返回不活跃守卫。 */
  beginSampling(nowMs: number): TurnProfileTimingGuard {
    if (this.completedProfile !== null || this.startedAt === null || this.activePhase !== null) {
      return new TurnProfileTimingGuard(this, 'sampling', false);
    }
    this.advance(nowMs);
    if (this.seenSampling) {
      // 非首轮采样：上一段采样后空闲转进采样间空闲。
      this.betweenSamplingOverheadMs += this.pendingIdleAfterSamplingMs;
      this.pendingIdleAfterSamplingMs = 0;
    }
    this.seenSampling = true;
    this.activePhase = 'sampling';
    this.samplingRequestCount += 1;
    return new TurnProfileTimingGuard(this, 'sampling', true);
  }

  /** 开始一段压缩（Codex begin_compaction 的口径）。 */
  beginCompaction(nowMs: number): TurnProfileTimingGuard {
    if (this.completedProfile !== null || this.startedAt === null || this.activePhase !== null) {
      return new TurnProfileTimingGuard(this, 'compaction', false);
    }
    this.advance(nowMs);
    this.activePhase = 'compaction';
    return new TurnProfileTimingGuard(this, 'compaction', true);
  }

  /** 开始一段工具阻塞（Codex begin_tool_blocking 的口径）。 */
  beginToolBlocking(nowMs: number): TurnProfileTimingGuard {
    if (this.completedProfile !== null || this.startedAt === null || this.activePhase !== null) {
      return new TurnProfileTimingGuard(this, 'toolBlocking', false);
    }
    this.advance(nowMs);
    this.activePhase = 'toolBlocking';
    return new TurnProfileTimingGuard(this, 'toolBlocking', true);
  }

  /** 结束一段活跃阶段（只给守卫调；阶段不对、已完成时是空操作）。 */
  endPhase(nowMs: number, phase: ActivePhase): void {
    if (this.completedProfile !== null || this.activePhase !== phase) return;
    this.advance(nowMs);
    this.activePhase = null;
  }

  /**
   * 首 token（TTFT）：第一次有内容的流事件才记，之后再调返回 null。
   * 返回从轮开始到该事件的毫秒数；轮没开始时返回 null。
   */
  recordFirstToken(nowMs: number): number | null {
    if (this.firstTokenAt !== null || this.startedAt === null) return null;
    this.firstTokenAt = nowMs;
    return nowMs - this.startedAt;
  }

  /**
   * 首条正文（TTFM）：第一段正文才记，之后再调返回 null。
   * 返回从轮开始到该段正文的毫秒数；轮没开始时返回 null。
   */
  recordFirstMessage(nowMs: number): number | null {
    if (this.firstMessageAt !== null || this.startedAt === null) return null;
    this.firstMessageAt = nowMs;
    return nowMs - this.startedAt;
  }

  /** 记一次采样重试（Codex record_sampling_retry 的口径）。 */
  recordSamplingRetry(): void {
    if (this.completedProfile === null && this.startedAt !== null) {
      this.samplingRetryCount += 1;
    }
  }

  /** 记 N 次采样重试（一次重发带回的 retries 计数直接加）。 */
  recordSamplingRetries(count: number): void {
    if (this.completedProfile === null && this.startedAt !== null && count > 0) {
      this.samplingRetryCount += count;
    }
  }

  /**
   * 一轮结束，交出画像（Codex complete() 的口径）：第二次调返回同一份画像，
   * 不改时间窗；各段毫秒数与总数的零头归最后的活跃段。
   */
  complete(nowMs: number): TurnTimingProfile {
    if (this.completedProfile !== null) return this.completedProfile;
    const finalPhase = this.activePhase;
    this.advance(nowMs);
    const afterLastSamplingMs = this.seenSampling ? this.pendingIdleAfterSamplingMs : 0;
    const profile: TurnTimingProfile = {
      beforeFirstSamplingMs: this.beforeFirstSamplingMs,
      samplingMs: this.samplingMs,
      compactionMs: this.compactionMs,
      betweenSamplingOverheadMs: this.betweenSamplingOverheadMs,
      toolBlockingMs: this.toolBlockingMs,
      afterLastSamplingMs,
      samplingRequestCount: this.samplingRequestCount,
      samplingRetryCount: this.samplingRetryCount,
      ttftMs: this.firstTokenAt !== null && this.startedAt !== null ? this.firstTokenAt - this.startedAt : null,
      ttfmMs: this.firstMessageAt !== null && this.startedAt !== null ? this.firstMessageAt - this.startedAt : null,
      totalMs: this.startedAt !== null ? Math.max(0, nowMs - this.startedAt) : 0,
      criticalPath: null,
    };
    const classifiedMs = profile.beforeFirstSamplingMs
      + profile.samplingMs
      + profile.compactionMs
      + profile.betweenSamplingOverheadMs
      + profile.toolBlockingMs
      + profile.afterLastSamplingMs;
    const roundingMs = profile.totalMs - classifiedMs;
    if (roundingMs > 0) {
      // 零头归最后的活跃段；没有活跃段时按采样后/采样前归（Codex complete() 的 match 口径）。
      if (finalPhase === 'sampling') profile.samplingMs += roundingMs;
      else if (finalPhase === 'compaction') profile.compactionMs += roundingMs;
      else if (finalPhase === 'toolBlocking') profile.toolBlockingMs += roundingMs;
      else if (this.seenSampling) profile.afterLastSamplingMs += roundingMs;
      else profile.beforeFirstSamplingMs += roundingMs;
    }
    this.activePhase = null;
    if (profile.totalMs > 0) {
      const buckets: [TurnProfilePhase, number][] = [
        ['beforeFirstSampling', profile.beforeFirstSamplingMs],
        ['sampling', profile.samplingMs],
        ['compaction', profile.compactionMs],
        ['betweenSamplingOverhead', profile.betweenSamplingOverheadMs],
        ['toolBlocking', profile.toolBlockingMs],
        ['afterLastSampling', profile.afterLastSamplingMs],
      ];
      // 最耗时的那段；并列取轮内先到的那段（buckets 已按轮内顺序排）。
      let best = buckets[0];
      for (const bucket of buckets.slice(1)) {
        if (bucket[1] > best[1]) best = bucket;
      }
      profile.criticalPath = { phase: best[0], ms: best[1] };
    }
    this.completedProfile = profile;
    return profile;
  }

  /** 上次转场到现在的时间，记进当前活跃段（Codex advance() 的口径）。 */
  private advance(nowMs: number): void {
    if (this.lastTransitionAt === null) return;
    const elapsed = Math.max(0, nowMs - this.lastTransitionAt);
    this.lastTransitionAt = nowMs;
    switch (this.activePhase) {
      case 'sampling': this.samplingMs += elapsed; break;
      case 'compaction': this.compactionMs += elapsed; break;
      case 'toolBlocking': this.toolBlockingMs += elapsed; break;
      case null:
        if (this.seenSampling) this.pendingIdleAfterSamplingMs += elapsed;
        else this.beforeFirstSamplingMs += elapsed;
        break;
    }
  }
}
