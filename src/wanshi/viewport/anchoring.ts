/**
 * 组锚（group anchor）：data-group-id + 组内偏移。
 *
 * 为什么不只用元素锚：窗口化之后同一组可能是两个兄弟节点（user-message + assistant-group），
 * 元素级锚点会随卸载消失；组锚只要组 id 在，就能换段之后重新落回原位。
 *
 * 旧格式（v 缺省）里 id 是「.assistant-group/.user-message 在文档里的序号」，
 * positionStorage 仍可读；新锚点写 v:2 表示 id 是组 id，两者不混。
 */

// 仅附着于本次阅读：Symbol 不进入 JSON，旧锚、换段卸载仍按组降级。
const linePin = Symbol('reading-line');

// A single text node and offset for a live reflow only. Never copy the
// chapter to find a word or hold a live Range open between frames.
interface GlyphPin { text: Text; offset: number; y: number }
function glyphTop(pin: GlyphPin, para: HTMLElement) {
  const { text, offset } = pin;
  if (!text.isConnected || !para.contains(text) || offset < 0 || offset >= text.length) return;
  const r = text.ownerDocument.createRange();
  r.setStart(text, offset);
  const units = (text.data.codePointAt(offset) ?? 0) > 0xffff ? 2 : 1;
  r.setEnd(text, Math.min(text.length, offset + units));
  const rect = r.getBoundingClientRect();
  if (rect.height > 0 && rect.width > 0) return rect.top;
}
function pinGlyph(para: HTMLElement, view: DOMRect, group: HTMLElement) {
  if (!para.matches('.prose-para')) return;
  const box = para.getBoundingClientRect();
  const doc = para.ownerDocument;
  const x=Math.min(box.right-2,Math.max(view.left, box.left)+20);
  // Bias toward the first word free of the page edge, not a fixed scroll ratio.
  // A long passage is split into neighbouring DOM paragraphs. Its clipped
  // tail above the first visible word need not be the owner of that word.
  for (const y of [24, 36, 48, 68, 88]) {
    if (view.top+y>=view.bottom) break;
    const p = doc.caretPositionFromPoint?.(x,view.top+y);
    const alt = p ? null : doc.caretRangeFromPoint?.(x,view.top+y);
    const n = p?.offsetNode ?? alt?.startContainer;
    if (!n || n.nodeType!==3) continue;
    const owner=n.parentElement?.closest<HTMLElement>('.prose-para');
    if (!owner || !group.contains(owner)) continue;
    const pin = { text:n as Text, offset:p?.offset ?? alt!.startOffset, y:0 };
    const top = glyphTop(pin,owner);
    if (top===undefined || top<view.top || top>view.top+96) continue;
    pin.y=top-view.top;
    return { node:owner, offset:owner.getBoundingClientRect().top-view.top, glyph:pin };
  }
}

export interface ScrollAnchor {
  [linePin]?: { node: HTMLElement; offset: number; glyph?: GlyphPin };
  /** 组 id（新格式）或消息序号（旧格式）。 */
  id: string;
  /** 锚点内容坐标（相对 feed 内容顶部）。 */
  absoluteTop: number;
  /** 锚点相对视口顶的偏移（通常 ≤ 0）。 */
  viewportOffset: number;
  /** 锚点在组内的偏移（相对组第一个兄弟节点）。 */
  groupOffset?: number;
  /** 组下标（稳定身份：组 id 是会话序号，刷新重建后会错位，下标不会）。 */
  groupIndex?: number;
  /** 锚点格式版本：2 = id 是组 id；缺省 = 旧格式（消息序号）。 */
  v?: number;
}

export const ANCHOR_FORMAT = 3;

/** 组都在 feed-inner 的直接子级；不可在新增每个流式片段时遍历整本书的正文后代。 */
export function mountedGroups(inner: HTMLElement) {
  return Array.from(inner.children).filter((el): el is HTMLElement => el instanceof HTMLElement && el.hasAttribute('data-group-id'));
}

/** 同轮上方组件增高与下方内容收缩可能互相抵消。只额外观察阅读块前相邻的组件。 */
export function readingBoundary(anchor: ScrollAnchor | null) {
  const prev = anchor?.[linePin]?.node.closest('[data-block-id]')?.previousElementSibling;
  return prev instanceof HTMLElement && prev.classList.contains('story-composition') ? prev : null;
}

/** 组节点（组内第一个带 data-group-id 的兄弟节点）。 */
export function groupElement(feed: HTMLElement, id: string): HTMLElement | null {
  if (!id) return null;
  const inner = feed.querySelector<HTMLElement>('.feed-inner') ?? feed;
  for (const el of inner.children) if (el instanceof HTMLElement && el.dataset.groupId === id) return el;
  return null;
}

/**
 * 找视口顶所在的组节点。
 * 只在已挂载节点里找：命中测试 + 二分定位，rect 读取是 O(log n)，不做全量逐个量。
 */
export function findAnchorElement(feed: HTMLElement): HTMLElement | null {
  const rect = feed.getBoundingClientRect();
  const x = Math.min(rect.right - 1, Math.max(rect.left + 1, rect.left + rect.width / 2));
  const y = Math.min(rect.bottom - 1, rect.top + 1);
  const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-group-id]');
  if (hit && feed.contains(hit)) return hit;
  // 已挂载节点按文档序即视觉序，二分找第一个「底边越过视口顶」的节点。
  // 空回复在排版中不占位，rect.bottom 却是 0，混入二分会打破位置有序性。
  const nodes = mountedGroups(feed.querySelector<HTMLElement>('.feed-inner') ?? feed)
    .filter(node => !node.matches('.user-message + .assistant-group:empty'));
  if (!nodes.length) return null;
  let lo = 0, hi = nodes.length;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (nodes[mid]!.getBoundingClientRect().bottom <= rect.top) lo = mid + 1; else hi = mid; }
  return nodes[Math.min(lo, nodes.length - 1)] ?? null;
}

/** 仅在捕获时探测有限个点，避免顶部留白、遮罩和段间距。更新期直接读命中元素。 */
function readingLine(group: HTMLElement, view: DOMRect, precise: boolean) {
  if (!group.classList.contains('assistant-group')) return;
  const x = view.left + view.width / 2;
  for (const y of [12, 44, 76, 108]) {
    const node = document.elementFromPoint(x, view.top + y)?.closest<HTMLElement>('.prose-para, .report-line, .story-composition');
    if (!node || !group.contains(node)) continue;
    // 正在阅读长段时先找第一行完整字，下一整段只是找不到原字的降级。
    const word = precise ? pinGlyph(node, view, group) : undefined;
    if (word) return word;
    const next = node.nextElementSibling;
    let target = node, offset = node.getBoundingClientRect().top - view.top;
    if (offset < 8 && next instanceof HTMLElement && next.matches('.prose-para, .report-line')) {
      const top = next.getBoundingClientRect().top - view.top;
      if (top < view.height / 2) { target = next; offset = top; }
    }
    return { node: target, offset };
  }
}

/** 捕获组锚：组 id + 组内偏移 + 视口偏移。 */
export function captureAnchor(feed: HTMLElement, precise = false, controlPanel?: HTMLElement): ScrollAnchor | null {
  const panel = controlPanel?.classList.contains('story-composition') && feed.contains(controlPanel) ? controlPanel : undefined;
  const panelGroup = panel?.closest<HTMLElement>('[data-group-id]');
  const el = panelGroup ?? findAnchorElement(feed);
  if (!el) return null;
  const id = el.dataset.groupId;
  if (!id) return null;
  const feedRect = feed.getBoundingClientRect();
  const elRect = el.getBoundingClientRect();
  const groupEl = groupElement(feed, id) ?? el;
  const groupOffset = elRect.top - groupEl.getBoundingClientRect().top;
  const viewportOffset = elRect.top - feedRect.top;
  const gi = Number(el.dataset.groupIndex);
  return {
    [linePin]: panel && panelGroup ? { node:panel, offset:panel.getBoundingClientRect().top-feedRect.top }
      : readingLine(el, feedRect, precise),
    id, absoluteTop: feed.scrollTop + viewportOffset, viewportOffset, groupOffset,
    groupIndex: Number.isInteger(gi) && gi >= 0 ? gi : undefined, v: ANCHOR_FORMAT,
  };
}

/** A pending width change must not promote an unmounted paragraph to a
 * navigation target. The regular group fallback is reserved for other restores. */
export function hasLiveGlyph(feed: HTMLElement, anchor: ScrollAnchor): boolean {
  const line = anchor[linePin];
  return !!line?.glyph && feed.contains(line.node) && line.node.contains(line.glyph.text)
    && line.node.closest<HTMLElement>('[data-group-id]')?.dataset.groupId === anchor.id;
}

// Reflow and native inertia can be delivered in the same frame. Keep the
// observed displacement; restore only the component due to the line wrapping.
// A jump or a detached group is not a continuation of the current reading.
export function rebaseWidthAnchor(feed: HTMLElement, anchor: ScrollAnchor): boolean {
  const pin = anchor[linePin];
  if (!pin?.glyph || !hasLiveGlyph(feed, anchor)) return false;
  const movement = feed.scrollTop - anchorExpectedTop(anchor);
  if (Math.abs(movement) > Math.min(feed.clientHeight / 2, 128)) return false;
  pin.glyph.y -= movement;
  pin.offset -= movement;
  anchor.viewportOffset -= movement;
  return true;
}

/**
 * 按组锚恢复滚动位置。
 * 换段之后组节点的高度/位置变了，用「组节点当前位置 + 组内偏移」反推目标 scrollTop，
 * 顺带把锚点上方的高度变化一并补回来（补偿量即上方高度差）。
 * @returns 是否真的恢复了（组没挂载时返回 false，调用方需降级）。
 */
export function restoreAnchor(feed: HTMLElement, anchor: ScrollAnchor | null, smooth = false): boolean {
  if (!anchor) return false;
  const groupEl = groupElement(feed, anchor.id);
  if (!groupEl) return false;
  const feedRect = feed.getBoundingClientRect();
  const groupOffset = anchor.groupOffset ?? 0;
  const current = groupEl.getBoundingClientRect().top - feedRect.top + groupOffset;
  const pin = anchor[linePin];
  const live = pin && feed.contains(pin.node) && pin.node.closest<HTMLElement>('[data-group-id]')?.dataset.groupId === anchor.id;
  const glyphY = live && pin.glyph ? glyphTop(pin.glyph,pin.node) : undefined;
  const delta = !live ? current - anchor.viewportOffset :
    glyphY !== undefined && pin.glyph ? glyphY - feedRect.top - pin.glyph.y :
      pin.node.getBoundingClientRect().top - feedRect.top - pin.offset;
  const start = feed.scrollTop;
  const target = start + delta;
  // D1：目标与当前位置一致就不写——同值写 scrollTop 也会取消浏览器正在跑的
  // 平滑滚动动画（程序 scrollTo smooth / 键盘翻页起步帧），且是无谓的布局写。
  if (Math.abs(delta) <= 0.5) return true;
  const previous = feed.style.scrollBehavior;
  if (!smooth) feed.style.scrollBehavior = 'auto';
  feed.scrollTop = Math.max(0, target);
  if (!smooth) feed.style.scrollBehavior = previous;
  if (live) {
    // 重基准：自写补偿不是用户滚动。持久化仍为原有组坐标；亚像素残差由原行锚吸收。
    anchor.absoluteTop = start + current;
    anchor.viewportOffset = anchor.absoluteTop - feed.scrollTop;
  }
  return true;
}

export function isSameAnchor(a: ScrollAnchor | null, b: ScrollAnchor | null) { return !!a && !!b && a.id === b.id; }

/** 锚点捕获时 feed 的 scrollTop（锚点内容坐标 - 视口偏移）。 */
export function anchorExpectedTop(anchor: ScrollAnchor): number {
  return anchor.absoluteTop - anchor.viewportOffset;
}

/**
 * 锚点是否已过期：当前位置已离开锚点预期位置超容差，说明捕获之后用户又
 * 滚动过（典型：桌面滚轮平滑滚动尾段 scroll 事件被判自写、锚点停在中途）。
 * 过期锚点绝不能拿来恢复——那会把视图拉回捕获时的旧位置（真机：等回复时
 * 滚轮上翻 540px 被拉回底部）；必须按当前位置重捕获。尺寸补偿只在位置仍
 * 停在锚点附近时才成立。
 */
export function isAnchorStale(scrollTop: number, anchor: ScrollAnchor | null, tolerance = 2): boolean {
  return !!anchor && Math.abs(scrollTop - anchorExpectedTop(anchor)) > tolerance;
}
