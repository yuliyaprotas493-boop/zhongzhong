/* 流式显字呈现层：单时钟（MotionClock）+ grapheme-safe 逐字淡入的纯逻辑。
   参考 goat PR #5857：全部帧工作跑一个 rAF 循环；20 秒无动静停帧、不再请求帧；
   页面 hidden / prefers-reduced-motion 同样停；淡入永不始于字形簇内部
   （组合符 / 变体选择符 / ZWJ / 肤色修饰符不与基字拆开）。
   本文件只管呈现节奏，不碰提示词 / 协议 / 解析语义。 */

export const REVEAL_MIN_RATE = 55; // 定版：水位自适应速率下限（字/秒），积压少也慢慢吐、不吐空
export const REVEAL_MAX_RATE = 360; // 定版：水位自适应速率上限（字/秒）
export const REVEAL_SETTLE_MS = 1400; // 定版：流光 1.4 秒沉实渐变回墨色
export const REVEAL_FADE_MS = REVEAL_SETTLE_MS;
export const REVEAL_TAIL_GRAPHEMES = 44; // 定版：尾巴上限约 44 字，尾巴外合并普通文本
export const MOTION_IDLE_STOP_MS = 20_000; // 20 秒无动静停帧

/* —— grapheme 切分 —— */

type SegmenterLike = { segment(text: string): Iterable<{ segment: string; index: number }> };
let segmenter: SegmenterLike | null | undefined;
function getSegmenter(): SegmenterLike | null {
  if (segmenter !== undefined) return segmenter;
  const ctor = (globalThis as { Intl?: { Segmenter?: new (locale: string, opts: { granularity: string }) => SegmenterLike } }).Intl?.Segmenter;
  segmenter = ctor ? new ctor('zh', { granularity: 'grapheme' }) : null;
  return segmenter;
}

/* 无 Intl.Segmenter 时的兜底：按码点走，组合记号 / 变体选择符 / 肤色 /
   ZWJ 链 / 区域指示符对 / 键帽 一律并入前一个字形簇，绝不从簇内部切开。 */
const JOINER = /[\p{M}\uFE0E\uFE0F\u{1F3FB}-\u{1F3FF}\u20E3]/u;
export function graphemeBoundariesFallback(text: string): number[] {
  const ends: number[] = [];
  let i = 0;
  let regional = 0; // 连续区域指示符计数，两个成一簇（旗帜）
  while (i < text.length) {
    const cp = text.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    const width = ch.length;
    const isRegional = cp >= 0x1f1e6 && cp <= 0x1f1ff;
    const joinsPrev = ends.length > 0 && (
      JOINER.test(ch) ||
      (cp === 0x0a && text.charCodeAt(i - 1) === 0x0d) || // CRLF 一簇
      cp === 0x200d || // ZWJ 本身并入前簇
      text.codePointAt(i - (text.charCodeAt(i - 1) >= 0xdc00 && text.charCodeAt(i - 1) <= 0xdfff ? 2 : 1)) === 0x200d || // ZWJ 后的字并入
      (isRegional && regional % 2 === 1)
    );
    regional = isRegional ? regional + 1 : 0;
    i += width;
    if (joinsPrev) ends[ends.length - 1] = i;
    else ends.push(i);
  }
  return ends;
}

/** 每个字形簇的结束偏移（UTF-16 code unit），升序；空串返回 []。 */
export function graphemeBoundaries(text: string): number[] {
  if (!text) return [];
  const seg = getSegmenter();
  if (!seg) return graphemeBoundariesFallback(text);
  const ends: number[] = [];
  for (const part of seg.segment(text)) ends.push(part.index + part.segment.length);
  return ends;
}

export function countGraphemes(text: string): number {
  return graphemeBoundaries(text).length;
}

/** 取第 [from, to) 个字形簇的文本（to 省略到末尾）；边界永不落在簇内部。 */
export function sliceGraphemes(text: string, boundaries: readonly number[], from: number, to?: number): string {
  const start = from <= 0 ? 0 : boundaries[from - 1] ?? text.length;
  const end = to === undefined || to >= boundaries.length ? text.length : to <= 0 ? 0 : boundaries[to - 1] ?? text.length;
  return text.slice(start, Math.max(start, end));
}

/* —— 显字节奏 —— */

/**
 * 缓冲平滑显字（定版）：到达与显字解耦，token 先进缓冲池，
 * 屏幕按水位自适应速率取字——目标速率 clamp(积压/0.55, 55, 360) 字/秒，
 * 实际速率向目标指数平滑（时间常数 180ms），连续累积不跳帧，
 * 治模型阵发带来的快一下慢一下。流结束时放宽上限、约 0.35 秒排空，
 * 不让玩家等动画。
 */
export function revealTargetRate(backlog: number, finishing: boolean): number {
  if (backlog <= 0) return 0;
  if (finishing) return Math.max(REVEAL_MAX_RATE, backlog / 0.35);
  return Math.min(REVEAL_MAX_RATE, Math.max(REVEAL_MIN_RATE, backlog / 0.55));
}

/** 速率指数平滑：rate += (target-rate) * min(1, dt/180)。 */
export function smoothRevealRate(rate: number, target: number, dtMs: number): number {
  return rate + (target - rate) * Math.min(1, Math.max(0, dtMs) / 180);
}

/* 心之钢流光定版色：深钢蓝 → 粉 → 青 → 紫，颜色本身在字里流动。 */
export const STREAM_GLOW_COLORS = ['#2e3340', '#e0509a', '#4fc3e8', '#a06ae0'] as const;

/**
 * 流光渐变融合样式（定版）：ageMs 为字显出后的年龄，index 为尾巴内字序，
 * now 为当前时钟。沉实进度 p = age/1400（钳制 0..1）：
 * 透明度 0.5→1（幂 0.9）；流光色与墨色 color-mix 混合，
 * 墨色占比 18%→100%（18 + p²·82）随沉实渐变，与普通文字衔接不突兀；
 * 渐变 background-clip:text、backgroundSize 240%，位置随时间+字序流动
 * ((now/12 + index·26) % 240)。p>=1 返回空样式（已沉实，合并普通文本）。
 * 只对尾巴约 44 字逐帧算，尾巴外零逐帧成本。
 */
export function streamGlowStyle(ageMs: number, index: number, now: number): Record<string, string> {
  const p = Math.min(1, Math.max(0, ageMs / REVEAL_SETTLE_MS));
  if (p >= 1) return {};
  const mix = Math.round(18 + p * p * 82);
  const stops = STREAM_GLOW_COLORS
    .map((c, i) => `color-mix(in oklab, currentColor ${mix}%, ${c}) ${Math.round(i / (STREAM_GLOW_COLORS.length - 1) * 100)}%`)
    .join(',');
  return {
    opacity: String(0.5 + 0.5 * Math.pow(p, 0.9)),
    background: `linear-gradient(100deg,${stops})`,
    backgroundSize: '240% 100%',
    backgroundPosition: `${((now / 12) + index * 26) % 240}% 0`,
    WebkitBackgroundClip: 'text',
    backgroundClip: 'text',
    WebkitTextFillColor: 'transparent',
  };
}

/* —— 单时钟 —— */

/** 帧回调：返回 true 表示还要继续跑帧；false 表示本订阅者暂时没活了。 */
export type FrameFn = (now: number) => boolean;

export interface MotionClockEnv {
  now(): number;
  raf(cb: (now: number) => void): number;
  cancel(id: number): void;
  isHidden(): boolean;
}

function browserEnv(): MotionClockEnv {
  return {
    now: () => performance.now(),
    raf: cb => requestAnimationFrame(cb),
    cancel: id => cancelAnimationFrame(id),
    isHidden: () => typeof document !== 'undefined' && document.hidden,
  };
}

/**
 * 全部流式呈现动画共用一个 rAF 循环：
 * - 任一订阅者 wake() 后才请求帧；所有订阅者都返回 false 立即停帧。
 * - 距上次 wake 超过 20 秒（无新字、无新动静）静默停帧，不再请求帧；
 *   订阅保留，下次 wake 自动重启。
 * - 页面 hidden 立即取消已请求的帧；回到 visible 且有订阅者时重启。
 */
export class MotionClock {
  private subs = new Set<FrameFn>();
  private idleHooks = new Set<() => void>();
  private rafId = 0;
  private lastActivity = 0;
  private env: MotionClockEnv;
  readonly idleStopMs: number;

  constructor(env?: MotionClockEnv, idleStopMs = MOTION_IDLE_STOP_MS) {
    this.env = env ?? browserEnv();
    this.idleStopMs = idleStopMs;
    if (!env && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) this.stopLoop();
        else if (this.subs.size) this.wake();
      });
    }
  }

  get running(): boolean { return this.rafId !== 0; }
  get subscribers(): number { return this.subs.size; }

  subscribe(fn: FrameFn): () => void {
    this.subs.add(fn);
    this.wake();
    return () => { this.subs.delete(fn); if (!this.subs.size) this.stopLoop(); };
  }

  /** 停帧时（空闲超时 / 无订阅者）回调一次，供把 CSS 变量复位到静止值。 */
  onIdle(hook: () => void): () => void {
    this.idleHooks.add(hook);
    return () => this.idleHooks.delete(hook);
  }

  /** 有新动静（新字到达、流开始等）：刷新空闲计时并确保循环在跑。 */
  wake(): void {
    this.lastActivity = this.env.now();
    if (!this.rafId && this.subs.size && !this.env.isHidden()) {
      this.rafId = this.env.raf(this.loop);
    }
  }

  private stopLoop(): void {
    if (this.rafId) { this.env.cancel(this.rafId); this.rafId = 0; }
    for (const hook of this.idleHooks) hook();
  }

  private loop = (now: number): void => {
    this.rafId = 0;
    if (this.env.isHidden() || !this.subs.size) { this.stopLoop(); return; }
    let keep = false;
    for (const fn of [...this.subs]) keep = fn(now) || keep;
    if (!keep) { this.stopLoop(); return; }
    if (now - this.lastActivity >= this.idleStopMs) { this.stopLoop(); return; } // 静默停帧，等下次 wake
    this.rafId = this.env.raf(this.loop);
  };
}

/** 全站唯一的流式呈现时钟。 */
export const motionClock = new MotionClock();

/* 显字进度交接：尾行提交时渲染组件会换人（pendingLine → 已提交块），
   旧组件卸载时记下已显字数，新组件流式开始时从那里接着往下显，
   不因换组件把新到的字一把全显。只在 500ms 内有效，过期作废（返回 -1）。 */
let handoff: { shown: number; at: number } | null = null;
export function recordRevealHandoff(shown: number): void {
  handoff = { shown, at: performance.now() };
}
/* 新组件可能先于旧组件卸载而挂载，故同时维护活组件注册表：
   流式开始时取「其他活组件已显字数 / 刚卸载组件交接」中的最大者为基线。 */
const liveReveals = new Map<symbol, number>();
export function registerReveal(id: symbol, shown: number): void { liveReveals.set(id, shown); }
export function unregisterReveal(id: symbol): void { liveReveals.delete(id); }
export function revealBaseline(exclude: symbol): number {
  let best = handoff && performance.now() - handoff.at < 500 ? handoff.shown : -1;
  handoff = null;
  for (const [id, shown] of liveReveals) if (id !== exclude) best = Math.max(best, shown);
  return best;
}

export function prefersReducedMotion(): boolean {
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}
