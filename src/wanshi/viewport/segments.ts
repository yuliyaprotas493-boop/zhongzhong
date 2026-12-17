import { HeightIndex } from './heightIndex';

/** 渲染段：实组或占位段（顶替一段未挂载的组）。 */
export type ViewportSegment =
  | { type: 'group'; index: number; height: number }
  | { type: 'spacer'; start: number; end: number; height: number };

/**
 * 构建渲染段序列。
 *
 * 口径：索引里的组高 h_i = 组盒高 + 一个尾 gap（与 feed-inner 的 row-gap 同一口径）。
 *  - group 段高 = h_i（渲染时由真实 DOM 决定，段高只用于占位记账）。
 *  - spacer 段高 = 该区间各组 h_i 之和（= index.prefix(end) - index.prefix(start)）。
 * 真正写进 CSS 的 spacer 高度 = 段高 - 一个 gap：spacer 顶替了 k 个组（2k 个兄弟节点），
 *  区间内少掉的正是 (k-1) 枚组间 gap 与组内 gap 的差，扣一枚即可与实组同口径。
 * 详见 window.ts 的 segmentsLayoutHeight（总高守恒的判定口径）。
 */
export function buildSegments(index: HeightIndex, active: number[], gap: number): ViewportSegment[] {
  // 只访问挂载组和空档两端。热路径已按下标升序；兼容外部无序、越界和重复输入。
  const ordered = active.every((n,i) => Number.isInteger(n) && n >= 0 && n < index.count && (!i || active[i-1] < n))
    ? active : [...new Set(active.filter(i => Number.isInteger(i) && i >= 0 && i < index.count))].sort((a,b) => a-b);
  const result: ViewportSegment[] = [];
  let start = 0;
  const gapTo = (end: number) => {
    if (end > start) result.push({ type:'spacer', start, end, height:index.prefix(end)-index.prefix(start) });
  };
  for (const i of ordered) {
    gapTo(i);
    result.push({ type:'group', index:i, height:index.height(i) });
    start = i+1;
  }
  gapTo(index.count);
  return result;
}

/** spacer 真正占位的高度（段高扣掉一枚 gap）。 */
export function spacerCssHeight(height: number, gap: number) { return Math.max(0, height - gap); }

/**
 * 旧锚降级：旧格式的 id 是「.assistant-group/.user-message 在文档里的序号」，
 * 找不到同 id 的组时按序号折半定位；再不行就按旧锚记录的绝对位置就近落组。
 */
export function resolveGroupIndex(ids: (string | number)[], id: string, absoluteTop: number, index: HeightIndex) {
  const exact = ids.findIndex(value => String(value) === id);
  if (exact >= 0) return exact;
  // 旧数字 id 是消息序号（每组两条兄弟节点），折半得到组序号。
  if (/^\d+$/.test(id)) {
    const half = Math.floor(Number(id) / 2);
    if (half >= 0 && half < ids.length) return half;
  }
  return index.locate(Math.max(0, absoluteTop));
}
