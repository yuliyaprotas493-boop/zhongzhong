/**
 * 有界本地预读（read-ahead），沿用 K3 的 wanted / pending / LRU / 过期取消契约。
 *
 * 只做本地同步数据的预热（高度估算精修、内容预解析）：
 *  - 有界：同时在跑的请求数上限、缓存条数上限、字符/体积预算；
 *  - 过期取消：不再需要的条目立刻 abort；
 *  - idle 分帧：requestIdleCallback（无则 setTimeout）让出主线程；
 *  - 不加任何模型调用、不联网。
 */
export class ReadAhead<T = string> {
  cache = new Map<number, T>();
  pending = new Map<number, AbortController>();
  errors = new Map<number, string>();
  private wanted: number[] = [];
  private size = 0;
  private closed = false;
  private scheduled = false;

  constructor(
    private read: (index: number, options: { signal: AbortSignal }) => Promise<T> | T,
    private options: {
      maxPending?: number;
      maxEntries?: number;
      maxChars?: number;
      frameBudget?: number;
      /** 记录体积（默认按字符串长度；非字符串按 1 计）。 */
      sizeOf?: (value: T) => number;
      /** 预热结果就绪（失败时 value 为 undefined，错误在 errors 里）。 */
      onReady?: (index: number, value: T | undefined) => void;
    } = {},
  ) {
    const { maxPending = 4, maxEntries = 24, maxChars = 4344000 } = options;
    if (!Number.isInteger(maxPending) || maxPending < 1 || maxPending > 16) throw Error('ReadAhead config');
    if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > 128) throw Error('ReadAhead config');
    if (!Number.isInteger(maxChars) || maxChars < 181000) throw Error('ReadAhead config');
  }

  private weight(value: T): number {
    const sizeOf = this.options.sizeOf;
    if (sizeOf) return sizeOf(value);
    return typeof value === 'string' ? value.length : 1;
  }

  peek(i: number): T | undefined {
    const value = this.cache.get(i);
    if (value !== undefined) { this.cache.delete(i); this.cache.set(i, value); }
    return value;
  }

  reconcile(indices: number[]) {
    if (this.closed) return;
    const wanted = [...new Set(indices)];
    const maxEntries = this.options.maxEntries ?? 24;
    const maxChars = this.options.maxChars ?? 4344000;
    if (wanted.length > Math.min(maxEntries, Math.floor(maxChars / 181000))) throw Error('ReadAhead indices');
    if (wanted.some(i => !Number.isSafeInteger(i) || i < 0)) throw Error('ReadAhead indices');
    this.wanted = wanted;
    for (const [i, controller] of this.pending) if (!wanted.includes(i)) controller.abort();
    for (const i of this.errors.keys()) if (!wanted.includes(i)) this.errors.delete(i);
    this.schedule();
  }

  private schedule() {
    if (this.closed || this.scheduled) return;
    this.scheduled = true;
    const run = () => { this.scheduled = false; this.pump(); };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run);
    else setTimeout(run, 0);
  }

  private pump() {
    const start = performance.now();
    const maxPending = this.options.maxPending ?? 4;
    const maxEntries = this.options.maxEntries ?? 24;
    const maxChars = this.options.maxChars ?? 4344000;
    const frameBudget = this.options.frameBudget ?? 4;
    for (const i of this.wanted) {
      if (this.pending.size >= maxPending) break;
      if (this.cache.has(i) || this.pending.has(i) || this.errors.has(i)) continue;
      if (performance.now() - start > frameBudget) { this.schedule(); break; }
      const controller = new AbortController();
      this.pending.set(i, controller);
      Promise.resolve()
        .then(() => (controller.signal.aborted ? undefined : this.read(i, { signal: controller.signal })))
        .then(value => {
          if (this.closed || controller.signal.aborted || !this.wanted.includes(i) || value === undefined) return;
          const weight = this.weight(value);
          if (weight > 181000) throw Error('Record budget');
          this.cache.set(i, value);
          this.size += weight;
          while (this.cache.size > maxEntries || this.size > maxChars) {
            const victim = [...this.cache.keys()].find(k => !this.wanted.includes(k)) ?? this.cache.keys().next().value!;
            this.size -= this.weight(this.cache.get(victim)!);
            this.cache.delete(victim);
          }
          this.options.onReady?.(i, value);
        })
        .catch(e => {
          if (!this.closed && !controller.signal.aborted && this.wanted.includes(i)) {
            this.errors.set(i, String(e));
            this.options.onReady?.(i, undefined);
          }
        })
        .finally(() => {
          if (this.pending.get(i) === controller) this.pending.delete(i);
          this.schedule();
        });
    }
  }

  retry(i: number) { this.errors.delete(i); this.schedule(); }
  close() {
    this.closed = true;
    for (const controller of this.pending.values()) controller.abort();
    this.wanted = [];
    this.cache.clear();
    this.errors.clear();
    this.size = 0;
  }
}

/** 窗口移动方向上相邻的未挂载组下标。 */
export function nextIndices(start: number, end: number, count: number, direction: number, prefetch = 4) {
  const result: number[] = [];
  for (let k = 1; k <= prefetch; k++) {
    const i = direction < 0 ? start - k : end - 1 + k;
    if (i >= 0 && i < count) result.push(i);
  }
  return result;
}
