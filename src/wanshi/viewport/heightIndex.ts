/** Fenwick height index and viewport planning, ported from K3 core/viewport.js. */
export class HeightIndex {
  private heights: number[];
  private tree: Float64Array;
  private measured = new Set<number>();
  constructor(count: number, estimate: number | ((i: number) => number)) {
    if (!Number.isInteger(count) || count < 1 || count > 1000000) throw Error('Viewport count');
    this.heights = Array.from({ length: count }, (_, i) => typeof estimate === 'function' ? estimate(i) : estimate);
    this.heights.forEach(h => this.check(h));
    this.tree = new Float64Array(count + 1);
    for (let i = 0; i < count; i++) { this.tree[i + 1] += this.heights[i]!; const j = i + 1 + ((i + 1) & -(i + 1)); if (j <= count) this.tree[j] += this.tree[i + 1]!; }
  }
  private check(h: number) { if (!Number.isFinite(h) || h < 1 || h > 1000000) throw Error('Viewport height'); }
  get count() { return this.heights.length; }
  height(i: number) { if (!Number.isInteger(i) || i < 0 || i >= this.count) throw Error('Viewport index'); return this.heights[i]!; }
  isMeasured(i: number) { this.height(i); return this.measured.has(i); }
  prefix(i: number) { if (!Number.isInteger(i) || i < 0 || i > this.count) throw Error('Viewport index'); let s = 0; for (; i; i -= i & -i) s += this.tree[i]!; return s; }
  get total() { return this.prefix(this.count); }
  set(i: number, h: number) { this.check(h); const delta = h - this.height(i); this.measured.add(i); if (!delta) return false; this.heights[i] = h; for (let j = i + 1; j < this.tree.length; j += j & -j) this.tree[j] += delta; return true; }
  append(h: number) {
    this.check(h); if (this.count >= 1000000) throw Error('Viewport count');
    const i = this.count, j = i + 1, rangeStart = j - (j & -j);
    const value = this.prefix(i) - this.prefix(rangeStart) + h;
    this.heights.push(h); const tree = new Float64Array(j + 1); tree.set(this.tree); tree[j] = value; this.tree = tree; return i;
  }
  locate(y: number) { if (!Number.isFinite(y)) throw Error('Viewport offset'); y = Math.max(0, Math.min(y, this.total)); let i = 0, remaining = y, bit = 1; while (bit * 2 <= this.count) bit *= 2; for (; bit; bit >>= 1) { const j = i + bit; if (j <= this.count && this.tree[j]! <= remaining) { i = j; remaining -= this.tree[j]!; } } return Math.min(this.count - 1, i); }
  anchor(y: number) { const index = this.locate(y); return { index, offset: Math.max(0, Math.min(this.height(index) - 1, y - this.prefix(index))) }; }
  restore(a: { index: number; offset: number }) { return this.prefix(a.index) + Math.min(Math.max(0, a.offset), this.height(a.index) - 1); }
  plan(y: number, extent: number, { overscan = 1, maxActive = 16, prior = [], direction = 0, pinned = [] }: { overscan?: number; maxActive?: number; prior?: number[]; direction?: number; pinned?: number[] } = {}) {
    if (!Number.isFinite(y) || !Number.isFinite(extent) || extent <= 0 || !Number.isFinite(overscan) || overscan < 0 || !Number.isInteger(maxActive) || maxActive < 1 || maxActive > 64) throw Error('Viewport plan');
    y = Math.max(0, Math.min(y, Math.max(0, this.total - extent)));
    const first = this.locate(y), last = this.locate(Math.max(y, y + extent - .001)); let start = first, end = last + 1;
    const lo = this.locate(y - extent * overscan), hi = this.locate(y + extent * (1 + overscan)) + 1;
    const overflow = end - start > maxActive; if (overflow) end = start + maxActive;
    else while (end - start < maxActive && (start > lo || end < hi)) { if (direction > 0 && end < hi) end++; else if (direction < 0 && start > lo) start--; else { if (start > lo) start--; if (end < hi && end - start < maxActive) end++; } }
    if (this.count <= maxActive) { start = 0; end = this.count; }
    const pins = [...new Set(pinned)].filter(i => Number.isInteger(i) && i >= 0 && i < this.count);
    const desired = [...new Set([...Array.from({ length: end - start }, (_, i) => start + i), ...pins])].sort((a, b) => a - b);
    // Pins take precedence; remove overscan first, preserving visible items wherever possible.
    while (desired.length > maxActive) { const victim = desired.findIndex(i => !pins.includes(i) && (i < first || i > last)); if (victim < 0) break; desired.splice(victim, 1); }
    const old = new Set(prior), next = new Set(desired);
    return { start, end, first, last, overflow, top: this.prefix(start), bottom: this.total - this.prefix(end), active: desired, mount: desired.filter(i => !old.has(i)), retain: desired.filter(i => old.has(i)), unmount: prior.filter(i => !next.has(i)), pinOverflow: desired.length > maxActive };
  }
}
