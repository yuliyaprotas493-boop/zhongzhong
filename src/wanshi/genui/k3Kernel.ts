// K3 内核本体移植（绽令 2026-12-12）：实验室 identity-stream /
// continuation-bridge / session-bridge / archive-virtual 按生产接缝移植。
// 一条正式链路：messageKernel 预览→落定共用 IdentityRegistry 身份；
// 延续/归档/虚拟窗口为宿主侧内核件，不建第二渲染器、不双跑。
// 题材无关、模型无关：只认 id/state/高度，不认任何世界概念。

/** ① 临时节点身份稳定：发出定死，确认不换，回滚退役不复用。 */
export class IdentityRegistry {
  private seq = 0;
  private live = new Map<string, string>(); // slot -> identityKey
  private retired = new Set<string>();
  private declared = new Map<string, string>(); // declaredId -> identityKey
  readonly duplicates: string[] = [];

  /** 预览/落定同一 slot 恒得同一身份；declaredId 重复只标记不信任。 */
  issue(slot: string, declaredId?: string): string {
    const existing = this.live.get(slot);
    if (existing) return existing;
    let key = `k3:${++this.seq}`;
    while (this.retired.has(key)) key = `k3:${++this.seq}`;
    this.live.set(slot, key);
    if (declaredId) {
      if (this.declared.has(declaredId) && this.declared.get(declaredId) !== key) this.duplicates.push(declaredId);
      else this.declared.set(declaredId, key);
    }
    return key;
  }
  commit(slot: string): string | undefined { return this.live.get(slot); }
  rollback(slot: string): void {
    const key = this.live.get(slot);
    if (key) { this.retired.add(key); this.live.delete(slot); }
  }
  get retiredCount(): number { return this.retired.size; }
}

/** 版本化面板 id：panel.v2 合法，panel@2 非法（实验室 REPORT-004）。 */
export function parsePanelId(id: string): { base: string; version: number } | null {
  if (!id || id.includes('@')) return null;
  const m = /^(.+)\.v(\d+)$/.exec(id);
  if (m) {
    const digits = m[2]!;
    const version = Number(digits);
    if (!/^[1-9]\d*$/.test(digits) || digits.length > 16 || !Number.isSafeInteger(version)) return null;
    return { base: m[1]!, version };
  }
  return { base: id, version: 1 };
}

/** ② 跨帧延续面板：同 id 重声明=延续请求，宿主授权才许，未授权整帧拒绝。 */
export class ContinuationRegistry {
  private panels = new Map<string, { version: number; state: Record<string, unknown> }>();
  constructor(private authorize: (base: string, version: number) => boolean) {}

  declare(id: string, state: Record<string, unknown> = {}): { ok: true; continued: boolean; state: Record<string, unknown> } | { ok: false; error: string } {
    const parsed = parsePanelId(id);
    if (!parsed) return { ok: false, error: 'invalid panel id' };
    const prev = this.panels.get(parsed.base);
    if (!prev) {
      this.panels.set(parsed.base, { version: parsed.version, state: { ...state } });
      return { ok: true, continued: false, state: { ...state } };
    }
    // 延续：必须宿主授权且版本递增，防劫持；state 同事务合并（旧键保留、新键覆盖）。
    if (!this.authorize(parsed.base, parsed.version)) return { ok: false, error: 'continuation not authorized' };
    if (parsed.version <= prev.version) return { ok: false, error: 'continuation version not increasing' };
    const merged = { ...prev.state, ...state };
    this.panels.set(parsed.base, { version: parsed.version, state: merged });
    return { ok: true, continued: true, state: { ...merged } };
  }
  snapshot(base: string): Record<string, unknown> | undefined {
    const p = this.panels.get(base);
    return p ? { ...p.state } : undefined;
  }
}

/** ③ 会话分段归档：单段节点上限滚动归档，活面板重播种，归档只读回放。 */
export class SegmentedArchive<T> {
  private segments: T[][] = [[]];
  private livePanels = new Map<string, Record<string, unknown>>();
  constructor(private cap = 800) { if (!Number.isInteger(cap) || cap < 1) throw Error('SegmentedArchive cap'); }

  append(items: readonly T[], panels?: Record<string, Record<string, unknown>>): { rolled: boolean; segment: number } {
    let rolled = false;
    for (const item of items) {
      if (this.segments[this.segments.length - 1]!.length >= this.cap) { this.segments.push([]); rolled = true; }
      this.segments[this.segments.length - 1]!.push(item);
    }
    if (panels) for (const [id, state] of Object.entries(panels)) this.livePanels.set(id, { ...state });
    return { rolled, segment: this.segments.length - 1 };
  }
  get segmentCount(): number { return this.segments.length; }
  get total(): number { return this.segments.reduce((n, s) => n + s.length, 0); }
  /** 归档段只读回放：返回副本，改它不串改归档。 */
  replaySegment(index: number): T[] { return [...(this.segments[index] ?? [])]; }
  /** 活面板重播种：新段/恢复时把活面板 state 带过去。 */
  reseedPanels(): Record<string, Record<string, unknown>> {
    return Object.fromEntries([...this.livePanels].map(([id, s]) => [id, { ...s }]));
  }
}

/** ④ 归档虚拟窗口：DOM 恒≤窗口+2 占位，高度回填只补锚点上方。 */
export function archiveVirtualWindow(heights: readonly number[], scrollTop: number, viewport: number, overscan = 4): { start: number; end: number; spacerTop: number; spacerBottom: number; domCount: number } {
  const tops: number[] = [];
  let acc = 0;
  for (const h of heights) { tops.push(acc); acc += Math.max(0, h); }
  let start = heights.findIndex((h, i) => tops[i]! + Math.max(0, h) > scrollTop);
  if (start < 0) start = heights.length;
  let end = start;
  while (end < heights.length && tops[end]! < scrollTop + viewport) end++;
  start = Math.max(0, start - overscan);
  end = Math.min(heights.length, end + overscan);
  const spacerTop = start > 0 ? tops[start]! : 0;
  const spacerBottom = end < heights.length ? acc - tops[end]! : 0;
  return { start, end, spacerTop, spacerBottom, domCount: (end - start) + 2 };
}

/** 高度回填补偿：只有锚点上方变化才产生 delta，自身/下方为 0。 */
export function heightCorrectionDelta(index: number, anchorIndex: number, oldHeight: number, newHeight: number): number {
  if (![oldHeight, newHeight].every(Number.isFinite)) return 0;
  return index < anchorIndex ? newHeight - oldHeight : 0;
}
