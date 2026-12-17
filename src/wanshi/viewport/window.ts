/**
 * U05 窗口化阅读引擎（纯逻辑，无 DOM 依赖，可直接测）
 *
 * 职责边界：
 *  - HeightIndex：组高前缀和 / 定位 / 窗口计划（K3 core/viewport.js 移植）
 *  - segments.ts：段（spacer / group）构建与总高守恒口径
 *  - window.ts（本文件）：把上面两样接成「渲染模型」——谁挂载、谁占位、锚点怎么算、pin 怎么定
 *
 * 渲染模型（总指挥裁决，2026-12-12）：
 *  visibleSegments = 按组序排列的段列表；
 *  段 = {type:'spacer',start,end,height} | {type:'group',index,height}；
 *  相邻未挂载区间合并为一个 spacer，spacer 段高 = 该区间各组占位之和（Σ h_i），
 *  真正落到 CSS 的高度 = 段高 - 一个组间 gap（末组后没有 gap，见 spacerCssHeight）。
 *
 * 组高口径：h_i = 组盒高 + 一个 gap。
 *  组盒高 = 组内各兄弟节点（user / assistant）高度之和 + 组内 gap；
 *  即「组占位」= 盒高 + 尾 gap，与 feed-inner 的 row-gap 同一口径。
 */

import { HeightIndex } from './heightIndex';
import { buildSegments, spacerCssHeight, resolveGroupIndex, type ViewportSegment } from './segments';

export type { ViewportSegment };

/** 短篇阈值：组数 ≤ 该值全渲染（与窗口化之前的逐像素路径等价）。 */
export const SHORT_STORY_LIMIT = 24;
/** 窗口化时同时挂载的组数上限（不含 pin 让位）。 */
export const MAX_ACTIVE = 24;
/** 上下各预留几屏。 */
export const OVERSCAN_SCREENS = 1;
/** 未实测组的估算盒高（不含尾 gap）。 */
export const ESTIMATE_HEIGHT = 360;

export interface WindowPlan {
  /** 短篇（≤ SHORT_STORY_LIMIT）：全渲染，不分 spacer。 */
  short: boolean;
  /** 挂载的组下标（升序）。 */
  active: number[];
  /** 渲染用的段序列。 */
  segments: ViewportSegment[];
  /** pin 让位导致超出上限（计数用，不静默）。 */
  pinOverflow: boolean;
  /** 计划时对应的组总数（用来判断计划是否已过期）。 */
  groupCount: number;
  /** 计划窗口的首尾组下标。 */
  start: number;
  end: number;
}

/* ────────────────────────── pin 规则 ────────────────────────── */

/** 一个组参与 pin 判定所需的最小信息。 */
export interface PinInput {
  id: number;
  /** 存在未提交草稿（draftKeep 非空）。 */
  hasDraft?: boolean;
  /** 含 composition 组件（可能有组件私有未提交状态）。 */
  hasComposition?: boolean;
  /** 含仍未决定的交互块（可点可填，组件私有状态未落盘）。 */
  hasOpenInteraction?: boolean;
}

export interface PinContext {
  /** live 组下标（末组）。 */
  liveIndex: number;
  /** 焦点所在组 id（document.activeElement 落在 feed 内时）。 */
  focusId?: string | null;
  /** IME 组字中的组 id。 */
  composingIds?: ReadonlySet<string>;
  /** 创角期：全部 pin（保守，不依赖任何组件契约）。 */
  characterPhase?: boolean;
}

/**
 * 保守 pin 规则（总指挥裁决）：live 末组 ∪ 有草稿 ∪ 焦点所在 ∪ IME 组字中 ∪ 创角期 ∪ 未决定交互块 ∪ composition。
 * 凡拿不准的组一律 pin；pin 超上限时上限让位（见 HeightIndex.plan），由调用方计数上报。
 */
export function computePins(groups: readonly PinInput[], ctx: PinContext): number[] {
  const pins: number[] = [];
  const composing = ctx.composingIds;
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i]!;
    if (ctx.characterPhase) { pins.push(i); continue; }
    if (i === ctx.liveIndex) { pins.push(i); continue; }
    if (g.hasDraft) { pins.push(i); continue; }
    if (g.hasComposition) { pins.push(i); continue; }
    if (g.hasOpenInteraction) { pins.push(i); continue; }
    if (ctx.focusId && String(g.id) === ctx.focusId) { pins.push(i); continue; }
    if (composing && composing.has(String(g.id))) { pins.push(i); continue; }
  }
  return pins;
}

/* ─────────────────────── 布局口径（总高守恒） ─────────────────────── */

/** 组在 DOM 里是若干兄弟节点（user-message + assistant-group）。 */
export interface GroupBox {
  /** 组内各兄弟节点的高度。 */
  children: number[];
}

/** 组盒高 = 子节点高之和 + 组内 gap（无子节点则 0）。索引里的组占位 = 盒高 + 尾 gap。 */
export function groupBoxHeight(box: GroupBox, gap: number): number {
  const n = box.children.length;
  if (!n) return 0;
  let sum = 0;
  for (const c of box.children) sum += c;
  return sum + (n - 1) * gap;
}

/**
 * 段序列在 flex column 里的内容总高（子节点高之和 + 子节点之间的 gap）。
 * 与浏览器一致：最后一个子节点后面没有 gap。
 *
 * 注意口径：组盒高（groupBoxHeight）已经含组内 gap，这里必须按「子节点高之和」累加，
 * 否则组内 gap 会被重复计一次（children-1 那一条已经把它算进去了）。
 */
export function segmentsLayoutHeight(
  segments: readonly ViewportSegment[],
  boxes: readonly (GroupBox | null | undefined)[],
  gap: number,
): number {
  let sum = 0;
  let children = 0;
  for (const s of segments) {
    if (s.type === 'spacer') {
      sum += spacerCssHeight(s.height, gap);
      children += 1;
      continue;
    }
    const box = boxes[s.index];
    if (!box) continue;
    for (const c of box.children) sum += c;
    children += box.children.length;
  }
  return sum + Math.max(0, children - 1) * gap;
}

/* ────────────────────────── 窗口本体 ────────────────────────── */

export interface PlanOptions {
  /** 视口顶在内容坐标上的位置（= feed.scrollTop，已换算到索引坐标）。 */
  scrollTop: number;
  /** 视口高（px）。 */
  viewportHeight: number;
  /** 滚动方向：1 向下，-1 向上，0 未知。 */
  direction?: number;
  /** 需要常驻的组下标（pin）。 */
  pins?: number[];
  maxActive?: number;
  overscan?: number;
}

/**
 * 窗口化阅读：一组「组」→ 一棵高度索引 → 一个挂载计划 → 一串渲染段。
 * 组列表变化时重建索引，但实测高按组 id 保留（换组序不丢测量）。
 */
export class ViewportWindow {
  private index: HeightIndex | null = null;
  private ids: number[] = [];
  private ordered = true;
  private gap = 0;
  /** 组 id → 实测盒高（不含尾 gap）。 */
  private measured = new Map<number, number>();
  /** 组 id → 预热估算盒高（不含尾 gap）；实测优先。 */
  private refined = new Map<number, number>();
  private prior: number[] = [];

  get count(): number { return this.ids.length; }
  get groupIds(): readonly number[] { return this.ids; }
  get gapSize(): number { return this.gap; }
  /** 索引总高（含末组后那一枚并不存在的尾 gap）。 */
  get indexTotal(): number { return this.index ? this.index.total : 0; }
  /** 内容真实总高：末组后没有 gap。 */
  get contentHeight(): number { return Math.max(0, this.indexTotal - this.gap); }
  get mounted(): readonly number[] { return this.prior; }
  /** 各组占位高（含尾 gap），供 K3 虚拟窗口守恒核对。 */
  heights(): number[] { return this.ids.map(id => this.boxHeight(id) + this.gap); }

  /**
   * 组列表 / gap 变化时重建索引；实测高按 id 继承。
   * @returns 是否重建（重建会让既有挂载计划失效）。
   */
  setGroups(ids: readonly number[], gap: number): boolean {
    const same = ids.length === this.ids.length && gap === this.gap && ids.every((v, i) => v === this.ids[i]);
    if (same) return false;
    this.ids = ids.slice();
    this.ordered = ids.every((v,i) => Number.isFinite(v) && (!i || v > ids[i-1]));
    this.gap = gap;
    this.index = new HeightIndex(this.ids.length, i => this.boxHeight(this.ids[i]!) + this.gap);
    this.prior = [];
    return true;
  }

  /** 组盒高：实测 > 预热估算 > 固定估算。 */
  private boxHeight(id: number): number {
    const m = this.measured.get(id);
    if (m !== undefined) return m;
    const r = this.refined.get(id);
    if (r !== undefined) return r;
    return ESTIMATE_HEIGHT;
  }

  /** 回填实测盒高（不含尾 gap）。@returns 高度是否真的变了。 */
  measure(index: number, boxHeight: number): boolean {
    if (!this.index || index < 0 || index >= this.ids.length) return false;
    if (!Number.isFinite(boxHeight) || boxHeight <= 0) return false;
    const id = this.ids[index]!;
    const before = this.boxHeight(id);
    this.measured.set(id, boxHeight);
    if (Math.abs(before - boxHeight) < 0.5) return false;
    return this.index.set(index, boxHeight + this.gap);
  }

  /** 预热估算盒高（不含尾 gap）；已实测的组不再被估算覆盖。 */
  refine(index: number, boxHeight: number): boolean {
    if (!this.index || index < 0 || index >= this.ids.length) return false;
    if (!Number.isFinite(boxHeight) || boxHeight <= 0) return false;
    const id = this.ids[index]!;
    if (this.measured.has(id)) return false;
    const before = this.boxHeight(id);
    this.refined.set(id, boxHeight);
    if (Math.abs(before - boxHeight) < 0.5) return false;
    return this.index.set(index, boxHeight + this.gap);
  }

  /** 组下标 → 组 id。 */
  idAt(index: number): number | undefined { return this.ids[index]; }
  /** 组 id → 组下标（找不到返回 -1）。 */
  indexOfId(id: string | number): number {
    const key = String(id);
    if (!this.ordered) return this.ids.findIndex(v => String(v) === key);
    // 生产组 id 严格递增，撤销后可以不连续；别为每次滚动从卷首找锚点。
    const n = Number(key);
    if (String(n) !== key) return -1;
    if (this.ids[n-1] === n) return n-1;
    let lo=0, hi=this.ids.length;
    while (lo<hi) {
      const mid=(lo+hi)>>>1;
      if (this.ids[mid]<n) lo=mid+1; else hi=mid;
    }
    return this.ids[lo] === n ? lo : -1;
  }

  /** 挂载计划。短篇全渲染；长篇按窗口 + pin。 */
  plan(options: PlanOptions): WindowPlan {
    const maxActive = Math.max(1, Math.min(64, Math.floor(options.maxActive ?? MAX_ACTIVE)));
    const overscan = Math.max(0, options.overscan ?? OVERSCAN_SCREENS);
    if (!this.index || !this.ids.length) {
      return { short: true, active: [], segments: [], pinOverflow: false, groupCount: 0, start: 0, end: 0 };
    }
    if (this.ids.length <= SHORT_STORY_LIMIT) {
      const active = this.ids.map((_, i) => i);
      this.prior = active;
      return {
        short: true,
        active,
        segments: buildSegments(this.index, active, this.gap),
        pinOverflow: false,
        groupCount: this.ids.length,
        start: 0,
        end: this.ids.length,
      };
    }
    const p = this.index.plan(options.scrollTop, Math.max(1, options.viewportHeight), {
      maxActive,
      overscan,
      direction: options.direction ?? 0,
      prior: this.prior,
      pinned: options.pins ?? [],
    });
    this.prior = p.active;
    return {
      short: false,
      active: p.active,
      segments: buildSegments(this.index, p.active, this.gap),
      pinOverflow: p.pinOverflow,
      groupCount: this.ids.length,
      start: p.start,
      end: p.end,
    };
  }

  /** 索引坐标上的锚点：组下标 + 组内偏移。 */
  anchorAt(scrollTop: number): { index: number; offset: number } | null {
    if (!this.index) return null;
    return this.index.anchor(scrollTop);
  }

  /** 锚点还原后的目标 scrollTop（索引坐标 = 内容坐标）。 */
  restore(anchor: { index: number; offset: number }): number {
    if (!this.index) return 0;
    return this.index.restore(anchor);
  }

  /** 用当前索引重建段序列（高度修正后 spacer 立刻跟着变）。 */
  segmentsFor(active: readonly number[]): ViewportSegment[] {
    if (!this.index) return [];
    return buildSegments(this.index, active as number[], this.gap);
  }

  /** 组的内容坐标（= 索引前缀和）。 */
  contentOffsetOf(index: number): number {
    if (!this.index) return 0;
    return this.index.prefix(Math.max(0, Math.min(this.index.count, index)));
  }

  /**
   * 旧锚降级：旧格式 id 是消息序号（每组两条兄弟节点），折半定位；定位不到就按旧锚记录的
   * 绝对位置就近落组。新格式（v=2）id 是组 id，直接命中；命中不了同样就近落组。
   */
  resolveAnchorIndex(id: string, absoluteTop: number, isGroupId: boolean): number {
    if (!this.index || !this.ids.length) return 0;
    if (isGroupId) {
      const exact = this.indexOfId(id);
      if (exact >= 0) return exact;
      return this.index.locate(Math.max(0, absoluteTop));
    }
    return resolveGroupIndex(this.ids, id, absoluteTop, this.index);
  }
}

/* ─────────────────────── 高度估算（预热用） ─────────────────────── */

/**
 * 文本高度估算器：按实测样本在线校准「每字多少像素」。
 * 只用本地已解析内容算，不调模型、不联网。
 */
export class HeightEstimator {
  private ratio = 0;
  private samples = 0;
  /** 采样：某组有 chars 个字、实测高 height。 */
  sample(chars: number, height: number): void {
    if (chars < 16 || !(height > 0)) return;
    const r = height / chars;
    this.ratio = this.samples ? (this.ratio * this.samples + r) / (this.samples + 1) : r;
    this.samples++;
  }
  /** 估算：底座（用户气泡等固定部分）+ 字数 × 每字像素。 */
  estimate(chars: number, base = 0): number {
    const per = this.ratio || 1.0;
    return Math.max(1, base + chars * per);
  }
  get calibrated(): boolean { return this.samples > 0; }
  get perChar(): number { return this.ratio; }
}
